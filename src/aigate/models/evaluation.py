"""Protocolo experimental de la Entrega 5: partición, pesos, métricas y ajustes fuera de fold.

Un único protocolo, congelado en :class:`Protocol` antes de mirar resultados:

* la unidad independiente es la **sesión**: primero se divide una tabla de
  sesiones y después se proyectan los índices a filas;
* ~25 % de sesiones van a un test final estratificado (clase y condición), con
  semilla fija; el resto (desarrollo) se reparte en folds por sesiones completas;
* cada ajuste (escalado, pesos, modelo, umbral) ve solo filas de entrenamiento de
  su fold; cada fila de validación recibe exactamente un score fuera de fold;
* la selección de modelo y umbral usa solo esos scores de desarrollo.

Las comprobaciones de independencia son aserciones que lanzan
:class:`ProtocolError`; nunca se corrigen en silencio.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable, Mapping
from dataclasses import asdict, dataclass
from ipaddress import ip_address
from pathlib import Path
from typing import Any, Final

import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, StandardScaler

from aigate.capture.migrate import load_manifest_v2
from aigate.capture.routes import routes
from aigate.features import schema as feature_schema
from aigate.features.dataset import TARGET_BY_LABEL, DatasetError
from aigate.features.direction import EXTERNAL, INBOUND
from aigate.features.zeek import ZeekLogError, parse_log, require_fields

PROTOCOL_VERSION: Final = 1
PROVIDERS: Final[tuple[str, ...]] = ("openai", "anthropic", "deepseek")
CANDIDATE_RANK: Final[dict[str, int]] = {
    "prior": 0,
    "logistic_regression": 1,
    "random_forest": 2,
}
WEIGHTING_RANK: Final[dict[str, int]] = {"uniform": 0, "session": 1}
VARIANTS: Final[tuple[str, ...]] = ("all", "without_A", "without_B", "without_A_B")


class ProtocolError(DatasetError):
    """El protocolo experimental no se cumple: la evaluación no sería válida."""


@dataclass(frozen=True)
class Protocol:
    """Diseño congelado. La CLI no permite cambiar la semilla ni la rejilla."""

    version: int = PROTOCOL_VERSION
    seed: int = 20261205
    test_fraction: float = 0.25
    dev_folds: int = 5
    holdout_control_blocks: int = 3
    holdout_inner_folds: int = 3
    threshold_grid: tuple[float, ...] = tuple(round(0.05 * i, 2) for i in range(1, 20))
    reference_threshold: float = 0.5
    candidates: tuple[str, ...] = ("prior", "logistic_regression", "random_forest")
    weightings: tuple[str, ...] = ("uniform", "session")
    lr_c: float = 1.0
    rf_trees: int = 300
    rf_max_depth: int = 8
    rf_min_samples_leaf: int = 3
    permutation_repeats: int = 10

    def describe(self) -> dict[str, Any]:
        rules = {
            "split": (
                "tabla de sesiones; test ≈ test_fraction por clase, cuota por estrato "
                "(positivos: ruta|escenario; negativos: etiqueta|condición) con resto mayor "
                "y desempate aleatorio con semilla; desarrollo en dev_folds folds por sesión, "
                "reparto cíclico dentro de cada estrato"
            ),
            "weights": (
                "uniform = 1 por fila; session = 1/flujos de la sesión, normalizado a media 1 "
                "en las filas de entrenamiento; se pasa al escalado y al estimador"
            ),
            "threshold": (
                "rejilla fija; máximo F1 con igual contribución por sesión sobre scores "
                "fuera de fold de desarrollo; desempate: menor FPR ponderada, más cercano a "
                "reference_threshold, menor umbral"
            ),
            "selection": (
                "máximo F1 ponderado por sesión en desarrollo al umbral elegido; desempate: "
                "menor FPR ponderada, modelo más sencillo (prior < LR < RF), pesos uniformes"
            ),
            "decision": "clase 1 si score >= umbral",
            "lr_pipeline": "log1p → StandardScaler → LogisticRegression",
            "rf_prediction": "ajuste con n_jobs=-1; después n_jobs=1 (predicción determinista)",
            "seeds": (
                "seed: partición, desempates de cuota y random_state del RF; seed+1: bloques de "
                "controles del proveedor no visto; seed+2: folds internos de cada ronda; "
                "seed: permutation importance"
            ),
            "vector_overlap": (
                "comprobación secundaria: métricas sin las filas de evaluación cuyo vector X "
                "idéntico aparece en el ajuste (otro fold en desarrollo, desarrollo en test)"
            ),
        }
        estimators = {
            name: describe_estimator(make_estimator(name, self)) for name in self.candidates
        }
        return {**asdict(self), "rules": rules, "estimators": estimators}


# --------------------------------------------------------------------------- entrada


def validate_training_input(
    X: pd.DataFrame, y: pd.Series, groups: pd.Series, context: pd.DataFrame
) -> None:
    """Comprueba alineación, contrato, finitud, rangos y etiqueta constante por sesión.

    Raises:
        ProtocolError: con la primera discrepancia encontrada.
    """
    n = len(X)
    if not (len(y) == len(groups) == len(context) == n) or n == 0:
        raise ProtocolError("X, y, groups y context no tienen la misma longitud (o están vacíos)")
    for name, part in (("y", y), ("groups", groups), ("context", context)):
        if not part.index.equals(X.index):
            raise ProtocolError(f"{name} no está alineado con X (índices distintos)")
    if tuple(X.columns) != feature_schema.MODEL_FEATURES:
        raise ProtocolError("Columnas de X distintas de MODEL_FEATURES")
    values = X.to_numpy(dtype="float64")
    if not np.isfinite(values).all():
        raise ProtocolError("X contiene valores nulos o no finitos")
    if (values < 0).any():
        raise ProtocolError("X contiene valores negativos")
    if (X[["bytes_ratio", "packets_ratio"]] > 1).any().any():
        raise ProtocolError("Ratios fuera de [0, 1]")
    if not set(np.unique(y)) <= {0, 1}:
        raise ProtocolError("y contiene clases distintas de 0/1")
    if not (y.to_numpy() == context["target"].to_numpy()).all():
        raise ProtocolError("y no coincide con context.target")
    if not (groups.astype(str).to_numpy() == context["session_id"].astype(str).to_numpy()).all():
        raise ProtocolError("groups no coincide con context.session_id")
    projected = context["label"].map(TARGET_BY_LABEL)
    if projected.isna().any() or not (projected.to_numpy() == y.to_numpy()).all():
        raise ProtocolError("y no es la proyección de la etiqueta original")
    per_group = pd.DataFrame({"g": groups.to_numpy(), "y": y.to_numpy(), "l": context["label"]})
    if (per_group.groupby("g")[["y", "l"]].nunique() > 1).any().any():
        raise ProtocolError("Una sesión tiene más de una etiqueta o target")


def session_table(y: pd.Series, groups: pd.Series, context: pd.DataFrame) -> pd.DataFrame:
    """One row per session with its target, original label, condition and size."""
    frame = pd.DataFrame(
        {
            "session_id": groups.astype(str).to_numpy(),
            "target": y.to_numpy(),
            "label": context["label"].astype(str).to_numpy(),
            "scenario": context["scenario"].astype(str).to_numpy(),
            "provider": context["provider"].astype(str).to_numpy(),
            "route": context["route"].astype(str).to_numpy(),
        }
    )
    table = frame.groupby("session_id", sort=True).agg(
        target=("target", "first"),
        label=("label", "first"),
        scenario=("scenario", "first"),
        provider=("provider", "first"),
        route=("route", "first"),
        flows=("target", "size"),
    )
    table.index = table.index.astype(object)
    table["stratum"] = np.where(
        table["target"] == 1,
        "pos|" + table["route"] + "|" + table["scenario"],
        "neg|" + table["label"] + "|" + table["scenario"],
    )
    return table


# ------------------------------------------------------------------------- partición


def _largest_remainder(
    sizes: Mapping[str, int], fraction: float, rng: np.random.Generator
) -> dict[str, int]:
    total = int(np.floor(sum(sizes.values()) * fraction + 0.5))
    ideal = {name: size * fraction for name, size in sizes.items()}
    quotas = {name: int(np.floor(value)) for name, value in ideal.items()}
    names = sorted(sizes)
    tie_break = dict(zip(names, rng.permutation(len(names)), strict=True))
    order = sorted(names, key=lambda name: (-(ideal[name] - quotas[name]), tie_break[name]))
    for name in order[: max(0, total - sum(quotas.values()))]:
        quotas[name] += 1
    return quotas


def stratified_blocks(table: pd.DataFrame, k: int, rng: np.random.Generator) -> pd.Series:
    """Assign each session (row of ``table``) to one of ``k`` blocks, cycling within strata."""
    blocks = pd.Series(-1, index=table.index, dtype="int64")
    for target in sorted(table["target"].unique()):
        counter = 0
        part = table[table["target"] == target]
        for stratum in sorted(part["stratum"].unique()):
            members = sorted(part.index[part["stratum"] == stratum])
            for session_id in rng.permutation(np.array(members, dtype=object)):
                blocks[session_id] = counter % k
                counter += 1
    return blocks


def assign_splits(sessions: pd.DataFrame, protocol: Protocol) -> pd.DataFrame:
    """Freeze the session-level assignment: ``split`` (dev/test) and dev ``fold``."""
    rng = np.random.default_rng(protocol.seed)
    split = pd.Series("dev", index=sessions.index, dtype="object")
    for target in (0, 1):
        part = sessions[sessions["target"] == target]
        strata = sorted(part["stratum"].unique())
        members = {
            s: list(rng.permutation(np.array(sorted(part.index[part["stratum"] == s]), object)))
            for s in strata
        }
        quotas = _largest_remainder(
            {s: len(members[s]) for s in strata}, protocol.test_fraction, rng
        )
        for stratum in strata:
            split[members[stratum][: quotas[stratum]]] = "test"
    dev = sessions[split == "dev"]
    folds = stratified_blocks(dev, protocol.dev_folds, rng)
    assignment = pd.DataFrame({"split": split, "fold": -1}, index=sessions.index)
    assignment.loc[folds.index, "fold"] = folds
    assignment.index.name = "session_id"
    check_assignment(assignment, sessions, protocol)
    return assignment


def check_assignment(assignment: pd.DataFrame, sessions: pd.DataFrame, protocol: Protocol) -> None:
    """Disjunción, cobertura y folds con ambas clases cuando el soporte lo permite."""
    if set(assignment.index) != set(sessions.index) or assignment.index.duplicated().any():
        raise ProtocolError("La asignación no cubre exactamente las sesiones del artefacto")
    if not set(assignment["split"]) <= {"dev", "test"}:
        raise ProtocolError("split solo admite dev/test")
    dev = assignment["split"] == "dev"
    if not assignment.loc[dev, "fold"].between(0, protocol.dev_folds - 1).all():
        raise ProtocolError("Sesión de desarrollo sin fold válido")
    if (assignment.loc[~dev, "fold"] != -1).any():
        raise ProtocolError("Sesión de test con fold de desarrollo")
    targets = sessions.loc[assignment.index[dev], "target"]
    folds = assignment.loc[dev, "fold"]
    for target in (0, 1):
        if (targets == target).sum() >= protocol.dev_folds:
            present = set(folds[targets == target])
            if present != set(range(protocol.dev_folds)):
                raise ProtocolError(f"Algún fold de desarrollo carece de la clase {target}")


def assignment_tsv(assignment: pd.DataFrame) -> bytes:
    ordered = assignment.sort_index()
    lines = ["session_id\tsplit\tfold"]
    lines += [f"{sid}\t{row.split}\t{int(row.fold)}" for sid, row in ordered.iterrows()]
    return ("\n".join(lines) + "\n").encode("utf-8")


def assignment_fingerprint(assignment: pd.DataFrame) -> str:
    return hashlib.sha256(assignment_tsv(assignment)).hexdigest()


def read_assignment(path: str | Path, sessions: pd.DataFrame, protocol: Protocol) -> pd.DataFrame:
    """Reuse a frozen assignment instead of recomputing it (prueba de fuga por selección)."""
    frame = pd.read_csv(path, sep="\t", dtype={"session_id": str, "split": str, "fold": "int64"})
    if tuple(frame.columns) != ("session_id", "split", "fold"):
        raise ProtocolError(f"{path}: columnas inesperadas")
    assignment = frame.set_index("session_id").astype({"split": object, "fold": "int64"})
    assignment.index = assignment.index.astype(object)
    check_assignment(assignment, sessions, protocol)
    return assignment


def assert_disjoint(groups: np.ndarray, fit: np.ndarray, evaluate: np.ndarray) -> None:
    """Ninguna sesión puede aparecer a la vez en ajuste y evaluación."""
    shared = set(groups[fit]) & set(groups[evaluate])
    if shared:
        raise ProtocolError(f"Sesiones compartidas entre ajuste y evaluación: {sorted(shared)}")
    if (fit & evaluate).any():
        raise ProtocolError("Filas compartidas entre ajuste y evaluación")


# --------------------------------------------------------------------- pesos/modelos


def training_weights(groups: np.ndarray, weighting: str) -> np.ndarray:
    """Pesos de entrenamiento: uniformes o inversos al tamaño de sesión con media 1."""
    if weighting == "uniform":
        return np.ones(len(groups))
    if weighting == "session":
        sizes = pd.Series(groups).map(pd.Series(groups).value_counts()).to_numpy(dtype="float64")
        weights = 1.0 / sizes
        return weights * len(weights) / weights.sum()
    raise ProtocolError(f"Ponderación desconocida: {weighting!r}")


def session_contribution(groups: np.ndarray) -> np.ndarray:
    """Pesos de evaluación: cada sesión aporta 1 en total (1/flujos por fila)."""
    series = pd.Series(groups)
    return 1.0 / series.map(series.value_counts()).to_numpy(dtype="float64")


def make_estimator(name: str, protocol: Protocol) -> Any:
    if name == "prior":
        return DummyClassifier(strategy="prior")
    if name == "logistic_regression":
        return Pipeline(
            [
                ("log1p", FunctionTransformer(np.log1p, feature_names_out="one-to-one")),
                ("scale", StandardScaler()),
                ("clf", LogisticRegression(C=protocol.lr_c, max_iter=5000)),
            ]
        )
    if name == "random_forest":
        return RandomForestClassifier(
            n_estimators=protocol.rf_trees,
            max_depth=protocol.rf_max_depth,
            min_samples_leaf=protocol.rf_min_samples_leaf,
            random_state=protocol.seed,
            n_jobs=-1,
        )
    raise ProtocolError(f"Candidato desconocido: {name!r}")


def fit_estimator(
    name: str, protocol: Protocol, X: pd.DataFrame, y: np.ndarray, weights: np.ndarray
) -> Any:
    """Fit a fresh estimator; the weights reach every step that accepts them."""
    if len(np.unique(y)) < 2:
        raise ProtocolError("El conjunto de ajuste solo contiene una clase")
    estimator = make_estimator(name, protocol)
    if isinstance(estimator, Pipeline):
        estimator.fit(X, y, scale__sample_weight=weights, clf__sample_weight=weights)
    else:
        estimator.fit(X, y, sample_weight=weights)
    if isinstance(estimator, RandomForestClassifier):
        # Ajuste en paralelo (determinista por random_state); predicción secuencial:
        # sumar árboles en hilos cambia el último bit según el orden de llegada.
        estimator.n_jobs = 1
    return estimator


def positive_scores(estimator: Any, X: pd.DataFrame) -> np.ndarray:
    """Probability column of class 1, located in ``classes_``."""
    classes = list(estimator.classes_)
    if 1 not in classes:
        raise ProtocolError("El estimador no conoce la clase 1")
    return estimator.predict_proba(X)[:, classes.index(1)]


@dataclass(frozen=True)
class FoldAudit:
    fold: int
    fit_sessions: frozenset[str]
    eval_sessions: frozenset[str]
    fit_rows: int
    eval_rows: int


def out_of_fold(
    name: str,
    weighting: str,
    X: pd.DataFrame,
    y: np.ndarray,
    groups: np.ndarray,
    folds: np.ndarray,
    protocol: Protocol,
) -> tuple[np.ndarray, list[FoldAudit], list[Any]]:
    """Scores fuera de fold: cada fila exactamente una vez, por un modelo que no vio su sesión."""
    scores = np.full(len(X), np.nan)
    seen = np.zeros(len(X), dtype="int64")
    audits: list[FoldAudit] = []
    models: list[Any] = []
    for fold in sorted(np.unique(folds)):
        evaluate = folds == fold
        fit = ~evaluate
        assert_disjoint(groups, fit, evaluate)
        estimator = fit_estimator(
            name, protocol, X[fit], y[fit], training_weights(groups[fit], weighting)
        )
        scores[evaluate] = positive_scores(estimator, X[evaluate])
        seen[evaluate] += 1
        audits.append(
            FoldAudit(
                int(fold),
                frozenset(groups[fit]),
                frozenset(groups[evaluate]),
                int(fit.sum()),
                int(evaluate.sum()),
            )
        )
        models.append(estimator)
    if not (seen == 1).all() or not np.isfinite(scores).all():
        raise ProtocolError("Alguna fila no recibió exactamente un score fuera de fold")
    return scores, audits, models


# ------------------------------------------------------------------------- métricas


def _block(y: np.ndarray, scores: np.ndarray, pred: np.ndarray, w: np.ndarray) -> dict[str, Any]:
    tp = float(w[(pred == 1) & (y == 1)].sum())
    fp = float(w[(pred == 1) & (y == 0)].sum())
    fn = float(w[(pred == 0) & (y == 1)].sum())
    tn = float(w[(pred == 0) & (y == 0)].sum())
    undefined: dict[str, str] = {}

    def ratio(name: str, num: float, den: float, reason: str) -> float | None:
        if den > 0:
            return num / den
        undefined[name] = reason
        return None

    block: dict[str, Any] = {"tn": tn, "fp": fp, "fn": fn, "tp": tp}
    block["precision"] = ratio("precision", tp, tp + fp, "sin predicciones positivas")
    block["recall"] = ratio("recall", tp, tp + fn, "sin positivos")
    block["f1"] = ratio("f1", 2 * tp, 2 * tp + fp + fn, "sin positivos ni predicciones positivas")
    block["fpr"] = ratio("fpr", fp, fp + tn, "sin negativos")
    block["fnr"] = ratio("fnr", fn, fn + tp, "sin positivos")
    block["prevalence"] = ratio("prevalence", tp + fn, tp + fp + fn + tn, "sin filas")
    has_both = (y == 1).any() and (y == 0).any()
    if has_both:
        block["roc_auc"] = float(roc_auc_score(y, scores, sample_weight=w))
    else:
        block["roc_auc"] = None
        undefined["roc_auc"] = "una sola clase presente"
    if (y == 1).any():
        block["average_precision"] = float(average_precision_score(y, scores, sample_weight=w))
    else:
        block["average_precision"] = None
        undefined["average_precision"] = "sin positivos"
    block["brier"] = float(np.average((scores - y) ** 2, weights=w)) if len(y) else None
    block["undefined"] = undefined
    return block


def binary_metrics(
    y_true: Iterable[int], scores: Iterable[float], threshold: float, groups: Iterable[str]
) -> dict[str, Any]:
    """Métricas por flujo (recuentos enteros) y con igual contribución por sesión.

    Decisión: clase 1 si ``score >= threshold``. AUC y AP usan los scores.
    """
    y = np.asarray(list(y_true), dtype="int64")
    s = np.asarray(list(scores), dtype="float64")
    g = np.asarray(list(groups), dtype=object)
    pred = (s >= threshold).astype("int64")
    flow = _block(y, s, pred, np.ones(len(y)))
    for key in ("tn", "fp", "fn", "tp"):
        flow[key] = int(flow[key])
    return {
        "threshold": float(threshold),
        "support": {
            "flows": int(len(y)),
            "sessions": int(len(set(g))),
            "positive_flows": int((y == 1).sum()),
            "negative_flows": int((y == 0).sum()),
            "positive_sessions": int(len(set(g[y == 1]))),
            "negative_sessions": int(len(set(g[y == 0]))),
        },
        "flow": flow,
        "session_weighted": _block(y, s, pred, session_contribution(g)),
    }


def _rank_value(value: float | None, missing: float) -> float:
    return missing if value is None else value


def choose_threshold(
    y: np.ndarray, scores: np.ndarray, groups: np.ndarray, protocol: Protocol
) -> tuple[float, dict[str, Any]]:
    """Umbral de la rejilla con máximo F1 ponderado por sesión (desempates en Protocol)."""
    best: tuple[tuple[float, ...], float, dict[str, Any]] | None = None
    for threshold in protocol.threshold_grid:
        metrics = binary_metrics(y, scores, threshold, groups)
        weighted = metrics["session_weighted"]
        key = (
            -_rank_value(weighted["f1"], -1.0),
            _rank_value(weighted["fpr"], 2.0),
            abs(threshold - protocol.reference_threshold),
            threshold,
        )
        if best is None or key < best[0]:
            best = (key, threshold, metrics)
    assert best is not None
    return best[1], best[2]


def selection_key(entry: Mapping[str, Any]) -> tuple[float, ...]:
    weighted = entry["dev_metrics"]["session_weighted"]
    return (
        -_rank_value(weighted["f1"], -1.0),
        _rank_value(weighted["fpr"], 2.0),
        CANDIDATE_RANK[entry["model"]],
        WEIGHTING_RANK[entry["weighting"]],
    )


def condition_report(
    y: np.ndarray,
    scores: np.ndarray,
    threshold: float,
    groups: np.ndarray,
    context: pd.DataFrame,
) -> dict[str, dict[str, Any]]:
    """FP de negativos por etiqueta/condición; FN de positivos por proveedor/ruta/escenario."""
    pred = (scores >= threshold).astype("int64")
    report: dict[str, dict[str, Any]] = {}
    views = (
        ("negatives_by_label", 0, "label"),
        ("negatives_by_condition", 0, "scenario"),
        ("positives_by_provider", 1, "provider"),
        ("positives_by_route", 1, "route"),
        ("positives_by_scenario", 1, "scenario"),
    )
    for name, target, column in views:
        rows = y == target
        values = context[column].astype(str).to_numpy()
        section: dict[str, Any] = {}
        for value in sorted(set(values[rows])):
            mask = rows & (values == value)
            errors = pred[mask] != target
            weights = session_contribution(groups[mask])
            section[value] = {
                "sessions": int(len(set(groups[mask]))),
                "flows": int(mask.sum()),
                "errors": int(errors.sum()),
                "error_rate": float(errors.mean()),
                "session_weighted_error_rate": float((weights * errors).sum() / weights.sum()),
                "sessions_with_errors": int(len(set(groups[mask][errors]))),
                "error_kind": "FP" if target == 0 else "FN",
            }
        report[name] = section
    return report


def error_concentration(
    y: np.ndarray, scores: np.ndarray, threshold: float, groups: np.ndarray, top: int = 5
) -> dict[str, Any]:
    pred = (scores >= threshold).astype("int64")
    frame = pd.DataFrame({"session_id": groups, "y": y, "error": pred != y})
    per = frame.groupby("session_id").agg(
        target=("y", "first"), flows=("y", "size"), errors=("error", "sum")
    )
    per = per.sort_values(["errors", "flows"], ascending=[False, True])
    total = int(per["errors"].sum())
    head = per.head(top)
    return {
        "total_errors": total,
        "sessions": int(len(per)),
        "sessions_with_errors": int((per["errors"] > 0).sum()),
        "share_top3": float(per["errors"].head(3).sum() / total) if total else None,
        "top_sessions": [
            {
                "session_id": str(sid),
                "target": int(row.target),
                "flows": int(row.flows),
                "errors": int(row.errors),
            }
            for sid, row in head.iterrows()
            if row.errors > 0
        ],
    }


def vector_keys(X: pd.DataFrame) -> np.ndarray:
    return pd.util.hash_pandas_object(X, index=False).to_numpy()


def shared_vector_mask(X: pd.DataFrame, fit: np.ndarray, evaluate: np.ndarray) -> np.ndarray:
    """Filas de evaluación cuyo vector X idéntico existe también en ajuste."""
    keys = vector_keys(X)
    return evaluate & np.isin(keys, keys[fit])


def cross_fold_shared_mask(X: pd.DataFrame, folds: np.ndarray) -> np.ndarray:
    """Filas cuyo vector X idéntico aparece en otro fold (y, por tanto, en su ajuste)."""
    keys = vector_keys(X)
    mask = np.zeros(len(X), dtype=bool)
    for fold in np.unique(folds):
        inside = folds == fold
        mask[inside] = np.isin(keys[inside], keys[~inside])
    return mask


def describe_estimator(estimator: Any) -> dict[str, Any]:
    """Clase e hiperparámetros exactos (``get_params(deep=True)``) en forma serializable."""
    params: dict[str, Any] = {}
    for key, value in sorted(estimator.get_params(deep=True).items()):
        if value is None or isinstance(value, bool | int | float | str):
            params[key] = value
        elif callable(value) and not hasattr(value, "get_params"):
            params[key] = repr(value)
        else:
            params[key] = type(value).__name__
    return {"class": type(estimator).__name__, "params": params}


# --------------------------------------------------------------------------- D-036

#: Campos de conn.log necesarios para reconocer los flujos de enlace.
LINK_REQUIRED_FIELDS: Final[dict[str, tuple[str, ...]]] = {
    "uid": ("string",),
    "proto": ("enum",),
    "id.orig_h": ("addr",),
    "id.resp_h": ("addr",),
    "id.orig_p": ("port",),
    "id.resp_p": ("port",),
}
LINK_GROUPS: Final[dict[str, str]] = {
    "A": (
        "ICMPv6 de descubrimiento de router (tipo 133 RS o 134 RA en id.orig_p) "
        "link-local → multicast, direction external"
    ),
    "B": "ICMPv4 destino inalcanzable (tipo 3 en id.orig_p), direction inbound",
}


def link_flow_masks(
    context: pd.DataFrame, processed_root: str | Path
) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    """Identify D-036 groups A and B by joining each row with its own conn.log flow.

    Zeek representa ICMP con el tipo del primer mensaje del originador en
    ``id.orig_p`` y, en ``id.resp_p``, el tipo contraparte o el código. La unión
    exige ``session_id``, ``flow_index`` y ``uid`` coincidentes; la dirección por
    sí sola nunca decide el grupo.

    Raises:
        ProtocolError: log ausente, campo ausente o fila que no corresponde.
    """
    a = np.zeros(len(context), dtype=bool)
    b = np.zeros(len(context), dtype=bool)
    observed: dict[str, int] = {}
    context = context.reset_index(drop=True)
    for session_id, rows in context.groupby("session_id", sort=False):
        path = Path(processed_root) / str(session_id) / "zeek" / "conn.log"
        try:
            log = parse_log(path)
            require_fields(log, LINK_REQUIRED_FIELDS)
        except (OSError, ZeekLogError) as error:
            raise ProtocolError(f"D-036: no se puede leer {path}: {error}") from error
        for position, flow_index, uid, direction in zip(
            rows.index.to_numpy(),
            rows["flow_index"].to_numpy(),
            rows["uid"].astype(str).to_numpy(),
            rows["direction"].astype(str).to_numpy(),
            strict=True,
        ):
            if not 0 <= int(flow_index) < len(log.rows):
                raise ProtocolError(f"D-036: {session_id} sin flujo {flow_index} en conn.log")
            flow = log.rows[int(flow_index)]
            if flow["uid"] != uid:
                raise ProtocolError(f"D-036: {session_id}:{flow_index} uid distinto en conn.log")
            if flow["proto"] != "icmp":
                continue
            orig, resp = ip_address(flow["id.orig_h"]), ip_address(flow["id.resp_h"])
            kind = f"icmp/v{orig.version}/{flow['id.orig_p']}/{flow['id.resp_p']}/{direction}"
            observed[kind] = observed.get(kind, 0) + 1
            if (
                orig.version == 6
                and orig.is_link_local
                and resp.is_multicast
                and flow["id.orig_p"] in (133, 134)
                and direction == EXTERNAL
            ):
                a[position] = True
            elif orig.version == 4 and flow["id.orig_p"] == 3 and direction == INBOUND:
                b[position] = True
    if (a & b).any():
        raise ProtocolError("D-036: los grupos A y B no son disjuntos")
    evidence = {
        "A": int(a.sum()),
        "B": int(b.sum()),
        "icmp_observed": dict(sorted(observed.items())),
        "definitions": dict(LINK_GROUPS),
    }
    return a, b, evidence


def variant_masks(a: np.ndarray, b: np.ndarray) -> dict[str, np.ndarray]:
    keep = np.ones(len(a), dtype=bool)
    return {"all": keep, "without_A": ~a, "without_B": ~b, "without_A_B": ~(a | b)}


# ----------------------------------------------------------------- proveedor no visto

CLIENT_ALIASES: Final[dict[str, str]] = {"claude": "claude-code", "codex-cli": "codex"}
_DESCRIPTION_CLIENT = re.compile(r"^(codex|claude|opencode)\b")


def client_provider(client: str | None) -> str | None:
    """Proveedor de modelo único asociado a un cliente según config/routes.yaml."""
    if not client:
        return None
    canonical = CLIENT_ALIASES.get(client, client)
    providers = {r["model_provider"] for r in routes().values() if r["agent_client"] == canonical}
    return providers.pop() if len(providers) == 1 else None


def control_links(
    manifest_dir: str | Path, session_ids: Iterable[str]
) -> dict[str, dict[str, str]]:
    """Controles vinculados a un proveedor: ``agent_client`` o el método documentado.

    Solo ``CLIENT_RUNTIME_IDLE`` declara un cliente. Si falta el campo
    estructurado, el método escrito por ``dataset.sh`` (``<cliente> abierto en
    terminal…``) es la evidencia; se registra la fuente.
    """
    wanted = set(session_ids)
    links: dict[str, dict[str, str]] = {}
    for path in sorted(Path(manifest_dir).glob("*.yaml")):
        record = load_manifest_v2(path)
        if record["session_id"] not in wanted or record.get("capture_kind") != "control":
            continue
        client, source = record.get("agent_client"), "agent_client"
        if not client:
            match = _DESCRIPTION_CLIENT.match(str(record.get("description") or ""))
            client, source = (match.group(1), "description") if match else (None, "")
        provider = client_provider(client)
        if provider:
            links[record["session_id"]] = {"provider": provider, "client": client, "source": source}
    return links


def provider_holdout(
    X: pd.DataFrame,
    y: np.ndarray,
    groups: np.ndarray,
    dev_sessions: pd.DataFrame,
    links: Mapping[str, Mapping[str, str]],
    protocol: Protocol,
) -> list[dict[str, Any]]:
    """Una ronda por proveedor, solo con desarrollo; el test final no interviene.

    En cada ronda se retiran del ajuste las sesiones positivas del proveedor (las
    dos rutas DeepSeek juntas), un bloque de controles asignado de antemano y los
    controles vinculados a ese proveedor. Umbral elegido con folds internos del
    train de la ronda; también se informa el umbral de referencia.
    """
    rng = np.random.default_rng(protocol.seed + 1)
    negatives = dev_sessions[dev_sessions["target"] == 0]
    blocks = stratified_blocks(negatives, protocol.holdout_control_blocks, rng)
    rounds = []
    for index, provider in enumerate(PROVIDERS):
        linked = {sid for sid in negatives.index if links.get(sid, {}).get("provider") == provider}
        test_neg = set(blocks.index[blocks == index % protocol.holdout_control_blocks]) | linked
        test_pos = set(
            dev_sessions.index[
                (dev_sessions["target"] == 1) & (dev_sessions["provider"] == provider)
            ]
        )
        train_ids = set(dev_sessions.index) - test_pos - test_neg
        train_table = dev_sessions.loc[sorted(train_ids)]
        entry: dict[str, Any] = {
            "provider": provider,
            "coverage": {
                "test_positive_sessions": len(test_pos),
                "test_negative_sessions": len(test_neg),
                "linked_controls_excluded_from_train": len(linked),
                "train_positive_sessions": int((train_table["target"] == 1).sum()),
                "train_negative_sessions": int((train_table["target"] == 0).sum()),
                "train_providers": sorted(
                    set(train_table.loc[train_table["target"] == 1, "provider"])
                ),
                "test_negative_conditions": sorted(set(dev_sessions.loc[list(test_neg), "label"]))
                if test_neg
                else [],
                "train_sessions": sorted(train_ids),
                "test_sessions": sorted(test_pos | test_neg),
                "linked_controls": sorted(linked),
            },
        }
        reasons = []
        if not test_pos:
            reasons.append("sin sesiones positivas del proveedor en desarrollo")
        if not test_neg:
            reasons.append("sin controles de prueba")
        if train_table["target"].nunique() < 2:
            reasons.append("el entrenamiento carece de una clase")
        if provider in entry["coverage"]["train_providers"] or linked & train_ids:
            raise ProtocolError(f"Ronda {provider}: el proveedor retenido sigue en el ajuste")
        if reasons:
            entry["feasible"] = False
            entry["reasons"] = reasons
            rounds.append(entry)
            continue
        entry["feasible"] = True
        fit = np.isin(groups, sorted(train_ids))
        evaluate = np.isin(groups, sorted(test_pos | test_neg))
        assert_disjoint(groups, fit, evaluate)
        inner = stratified_blocks(
            train_table, protocol.holdout_inner_folds, np.random.default_rng(protocol.seed + 2)
        )
        inner_rows = pd.Series(groups[fit]).map(inner).to_numpy()
        results = {}
        for name in protocol.candidates:
            for weighting in protocol.weightings:
                oof, _, _ = out_of_fold(
                    name, weighting, X[fit], y[fit], groups[fit], inner_rows, protocol
                )
                threshold, _ = choose_threshold(y[fit], oof, groups[fit], protocol)
                model = fit_estimator(
                    name, protocol, X[fit], y[fit], training_weights(groups[fit], weighting)
                )
                scores = positive_scores(model, X[evaluate])
                results[f"{name}/{weighting}"] = {
                    "inner_threshold": threshold,
                    "at_inner_threshold": binary_metrics(
                        y[evaluate], scores, threshold, groups[evaluate]
                    ),
                    "at_reference_threshold": binary_metrics(
                        y[evaluate], scores, protocol.reference_threshold, groups[evaluate]
                    ),
                }
        entry["fit_rows"] = int(fit.sum())
        entry["eval_rows"] = int(evaluate.sum())
        entry["results"] = results
        rounds.append(entry)
    return rounds
