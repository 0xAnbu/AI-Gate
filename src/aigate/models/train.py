"""Entrenamiento y evaluación del clasificador ML desde el artefacto de features.

Uso desde la raíz del repositorio::

    make train
    python -m aigate.models.train [--features DIR] [--output DIR] [--splits TSV]

Secuencia (un único protocolo, :class:`~aigate.models.evaluation.Protocol`):

1. ``load_artifact`` + validación de entrada + auditoría de duplicados (D-035).
2. Asignación congelada por sesión (o reutilizada con ``--splits``).
3. Desarrollo: scores fuera de fold para prior, LR y RF × pesos uniformes/por sesión;
   umbral y selección solo con esos scores. **El ganador se registra antes del test.**
4. D-036 (flujos de enlace) y proveedor no visto, ambos solo en desarrollo.
5. Cada candidato se ajusta sobre todo desarrollo y se evalúa una vez en test; se
   exporta exactamente el candidato elegido con su umbral.
6. Bundle privado en ``models/`` publicado de forma atómica: se valida en un
   directorio temporal propio y solo entonces sustituye al anterior.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.inspection import permutation_importance

import aigate
from aigate.features import schema as feature_schema
from aigate.features.dataset import DatasetError
from aigate.features.export import OUTPUT_DIR as FEATURES_DIR
from aigate.features.export import load_artifact
from aigate.models import evaluation as ev
from aigate.models.inference import (
    BUNDLE_FILES,
    BUNDLE_FORMAT,
    DEFAULT_BUNDLE,
    EVALUATION_FILE,
    METADATA_FILE,
    MODEL_FILE,
    PRODUCER,
    SCORE_SEMANTICS,
    SPLITS_FILE,
    estimator_scores,
    input_contract,
    library_versions,
    load_bundle,
    self_check_frame,
    sha256_file,
)
from aigate.platform import enable_utf8_stdio

PROCESSED_ROOT = Path("data/processed")
MANIFEST_DIR = Path("data/manifests/v2")


class UnsafeBundleDestinationError(DatasetError):
    """El destino del bundle contiene algo que no es un bundle propio."""


def _code_version() -> dict[str, Any]:
    root = Path(__file__).resolve().parents[3]

    def git(*args: str) -> str | None:
        try:
            result = subprocess.run(
                ["git", "-C", str(root), *args], capture_output=True, text=True, check=True
            )
        except OSError, subprocess.CalledProcessError:
            return None
        return result.stdout.strip()

    status = git("status", "--porcelain", "--", "src")
    return {
        "package": aigate.__version__,
        "git_head": git("rev-parse", "HEAD"),
        "src_modified": None if status is None else bool(status),
    }


def _counts(table: pd.DataFrame) -> dict[str, Any]:
    return {
        "sessions": int(len(table)),
        "flows": int(table["flows"].sum()),
        "positive_sessions": int((table["target"] == 1).sum()),
        "negative_sessions": int((table["target"] == 0).sum()),
        "positive_flows": int(table.loc[table["target"] == 1, "flows"].sum()),
        "negative_flows": int(table.loc[table["target"] == 0, "flows"].sum()),
    }


def split_report(sessions: pd.DataFrame, assignment: pd.DataFrame) -> dict[str, Any]:
    joined = sessions.join(assignment)
    by_condition: dict[str, dict[str, Any]] = {}
    for (label, scenario), part in joined.groupby(["label", "scenario"]):
        key = f"{label}|{scenario}"
        by_condition[key] = {
            split: {
                "sessions": int((part["split"] == split).sum()),
                "flows": int(part.loc[part["split"] == split, "flows"].sum()),
            }
            for split in ("dev", "test")
        }
        by_condition[key]["only_in"] = (
            None
            if (part["split"] == "dev").any() and (part["split"] == "test").any()
            else str(part["split"].iloc[0])
        )
    dev = joined[joined["split"] == "dev"]
    return {
        "dev": _counts(dev),
        "test": _counts(joined[joined["split"] == "test"]),
        "dev_folds": {str(fold): _counts(part) for fold, part in dev.groupby("fold", sort=True)},
        "by_condition": by_condition,
    }


def _audit_artifact(summary: dict[str, Any]) -> dict[str, Any]:
    duplicates = summary["duplicates"]
    blocking = (
        duplicates["repeated_sessions"]
        or duplicates["repeated_flow_uid_rows"]
        or any(duplicates["sessions_sharing_capture"].values())
    )
    if blocking:
        raise ev.ProtocolError(f"Duplicados bloqueantes en el artefacto de features: {duplicates}")
    return {
        "content_fingerprint": summary["content_fingerprint"],
        "features_sha256": summary["outputs"]["features.tsv"]["sha256"],
        "context_sha256": summary["outputs"]["context.tsv"]["sha256"],
        "selection": summary["selection"],
        "duplicates": duplicates,
    }


def _sessions_emptied(groups: np.ndarray, keep: np.ndarray, context: pd.DataFrame) -> list[dict]:
    present = set(groups[keep])
    emptied = sorted(set(groups) - present)
    labels = dict(zip(groups, context["label"].astype(str), strict=True))
    return [{"session_id": sid, "label": labels[sid]} for sid in emptied]


def link_sensitivity(
    X: pd.DataFrame,
    y: np.ndarray,
    groups: np.ndarray,
    folds: np.ndarray,
    context: pd.DataFrame,
    a: np.ndarray,
    b: np.ndarray,
    specs: dict[str, dict[str, Any]],
    protocol: ev.Protocol,
) -> dict[str, Any]:
    """D-036 en desarrollo: mismas sesiones y folds; filtra filas en ajuste y evaluación."""
    masks = ev.variant_masks(a, b)
    common = masks["without_A_B"]
    out: dict[str, Any] = {}
    for spec_name, spec in specs.items():
        variants = {}
        for variant, keep in masks.items():
            scores, audits, _ = ev.out_of_fold(
                spec["model"],
                spec["weighting"],
                X[keep],
                y[keep],
                groups[keep],
                folds[keep],
                protocol,
            )
            threshold = spec["threshold"]
            full = np.full(len(X), np.nan)
            full[keep] = scores
            variants[variant] = {
                "rows": int(keep.sum()),
                "sessions": int(len(set(groups[keep]))),
                "sessions_emptied": _sessions_emptied(groups, keep, context),
                "metrics": ev.binary_metrics(y[keep], scores, threshold, groups[keep]),
                "metrics_on_common_rows": ev.binary_metrics(
                    y[common], full[common], threshold, groups[common]
                ),
                "conditions": ev.condition_report(
                    y[keep], scores, threshold, groups[keep], context[keep].reset_index(drop=True)
                ),
            }
        out[spec_name] = {"threshold": spec["threshold"], "variants": variants}
    return out


def _importance(
    estimator: Any, X: pd.DataFrame, y: np.ndarray, groups: np.ndarray, protocol: ev.Protocol
) -> dict[str, dict[str, float]]:
    result = permutation_importance(
        estimator,
        X,
        y,
        scoring="average_precision",
        n_repeats=protocol.permutation_repeats,
        random_state=protocol.seed,
        sample_weight=ev.session_contribution(groups),
    )
    return {
        name: {"mean": float(mean), "std": float(std)}
        for name, mean, std in zip(
            feature_schema.MODEL_FEATURES,
            result.importances_mean,
            result.importances_std,
            strict=True,
        )
    }


def _dev_importance(
    models: list[Any],
    X: pd.DataFrame,
    y: np.ndarray,
    groups: np.ndarray,
    folds: np.ndarray,
    protocol: ev.Protocol,
) -> dict[str, dict[str, float]]:
    per_fold = []
    for fold, model in zip(sorted(np.unique(folds)), models, strict=True):
        rows = folds == fold
        if len(np.unique(y[rows])) < 2:
            continue
        per_fold.append(_importance(model, X[rows], y[rows], groups[rows], protocol))
    return {
        name: {
            "mean_over_folds": float(np.mean([f[name]["mean"] for f in per_fold])),
            "std_over_folds": float(np.std([f[name]["mean"] for f in per_fold])),
            "folds": len(per_fold),
        }
        for name in feature_schema.MODEL_FEATURES
    }


def _correlations(X: pd.DataFrame, limit: float = 0.8) -> list[dict[str, Any]]:
    matrix = X.astype("float64").corr(method="spearman")
    names = list(matrix.columns)
    pairs = []
    for i, left in enumerate(names):
        for right in names[i + 1 :]:
            rho = matrix.loc[left, right]
            if pd.notna(rho) and abs(rho) >= limit:
                pairs.append({"a": left, "b": right, "spearman": float(rho)})
    return sorted(pairs, key=lambda p: -abs(p["spearman"]))


def _logs_available(context: pd.DataFrame, processed_root: Path) -> bool:
    return all(
        (processed_root / str(sid) / "zeek" / "conn.log").is_file()
        for sid in context["session_id"].unique()
    )


def train(
    features_dir: str | Path = FEATURES_DIR,
    processed_root: str | Path = PROCESSED_ROOT,
    manifest_dir: str | Path = MANIFEST_DIR,
    splits_path: str | Path | None = None,
    protocol: ev.Protocol | None = None,
    log: Callable[[str], None] = print,
) -> tuple[Any, float, dict[str, Any], bytes]:
    """Run the full protocol. Return (estimator, threshold, report, splits_tsv)."""
    protocol = protocol or ev.Protocol()
    X, y_series, groups_series, context, summary = load_artifact(features_dir)
    ev.validate_training_input(X, y_series, groups_series, context)
    data = _audit_artifact(summary)
    sessions = ev.session_table(y_series, groups_series, context)
    if splits_path is None:
        assignment = ev.assign_splits(sessions, protocol)
        source = "generated"
    else:
        assignment = ev.read_assignment(splits_path, sessions, protocol)
        source = f"reused:{Path(splits_path).name}"
    splits_tsv = ev.assignment_tsv(assignment)
    fingerprint = ev.assignment_fingerprint(assignment)

    y = y_series.to_numpy(dtype="int64")
    groups = groups_series.astype(str).to_numpy(dtype=object)
    row_split = pd.Series(groups).map(assignment["split"]).to_numpy()
    row_fold = pd.Series(groups).map(assignment["fold"]).to_numpy(dtype="int64")
    dev, test = row_split == "dev", row_split == "test"
    if not (dev ^ test).all():
        raise ev.ProtocolError("Alguna fila no pertenece a exactamente un conjunto")
    ev.assert_disjoint(groups, dev, test)

    Xd, yd, gd, fd = X[dev].reset_index(drop=True), y[dev], groups[dev], row_fold[dev]
    Xt, yt, gt = X[test].reset_index(drop=True), y[test], groups[test]
    cd, ct = context[dev].reset_index(drop=True), context[test].reset_index(drop=True)
    log(
        f"Datos de features {data['content_fingerprint'][:16]}… | "
        f"asignación {fingerprint[:16]}… ({source}) "
        f"| dev {int(dev.sum())} filas/{len(set(gd))} sesiones, "
        f"test {int(test.sum())} filas/{len(set(gt))} sesiones"
    )

    dev_shared = ev.cross_fold_shared_mask(Xd, fd)

    # 3. Desarrollo: candidatos, umbral y selección (el test no interviene).
    candidates: list[dict[str, Any]] = []
    fold_models: dict[str, list[Any]] = {}
    oof_scores: dict[str, np.ndarray] = {}
    for name in protocol.candidates:
        for weighting in protocol.weightings:
            scores, audits, models = ev.out_of_fold(name, weighting, Xd, yd, gd, fd, protocol)
            threshold, metrics = ev.choose_threshold(yd, scores, gd, protocol)
            key = f"{name}/{weighting}"
            fold_models[key] = models
            oof_scores[key] = scores
            candidates.append(
                {
                    "key": key,
                    "model": name,
                    "weighting": weighting,
                    "threshold": threshold,
                    "dev_metrics": metrics,
                    "dev_metrics_at_reference": ev.binary_metrics(
                        yd, scores, protocol.reference_threshold, gd
                    ),
                    "dev_conditions": ev.condition_report(yd, scores, threshold, gd, cd),
                    "dev_metrics_without_shared_vectors": ev.binary_metrics(
                        yd[~dev_shared], scores[~dev_shared], threshold, gd[~dev_shared]
                    ),
                    "folds": [
                        {
                            "fold": a.fold,
                            "fit_rows": a.fit_rows,
                            "eval_rows": a.eval_rows,
                            "fit_sessions": len(a.fit_sessions),
                            "eval_sessions": len(a.eval_sessions),
                        }
                        for a in audits
                    ],
                }
            )
            weighted = metrics["session_weighted"]
            log(
                f"  dev {key:32s} umbral {threshold:.2f}  F1w {weighted['f1']}  "
                f"FPRw {weighted['fpr']}  AUCw {weighted['roc_auc']}"
            )
    selected = min(candidates, key=ev.selection_key)
    selection = {
        "key": selected["key"],
        "model": selected["model"],
        "weighting": selected["weighting"],
        "threshold": selected["threshold"],
        "recorded_at_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "rule": protocol.describe()["rules"]["selection"],
    }
    log(f"Seleccionado ANTES de abrir el test: {selected['key']} umbral {selected['threshold']}")

    # 4a. D-036 en desarrollo.
    processed = Path(processed_root)
    if _logs_available(context, processed):
        a_all, b_all, evidence = ev.link_flow_masks(context, processed)
        masks_all = ev.variant_masks(a_all, b_all)
        weighting = selected["weighting"] if selected["model"] != "prior" else "uniform"
        specs = {
            c["key"]: c for c in candidates if c["model"] != "prior" and c["weighting"] == weighting
        }
        d036 = {
            "status": "done",
            "evidence": evidence,
            "corpus_rows": {k: int(m.sum()) for k, m in masks_all.items()},
            "dev_rows": {k: int(m[dev].sum()) for k, m in masks_all.items()},
            "test_rows": {k: int(m[test].sum()) for k, m in masks_all.items()},
            "note": (
                "retirar filas no recalcula las ventanas del artefacto de features: mide la "
                "sensibilidad a incluir esos flujos como ejemplos, no el efecto de quitar el "
                "tráfico antes de agregar"
            ),
            "results": link_sensitivity(
                Xd, yd, gd, fd, cd, a_all[dev], b_all[dev], specs, protocol
            ),
        }
        log(f"D-036: A={evidence['A']} B={evidence['B']} filas {d036['corpus_rows']}")
    else:
        d036 = {"status": "pending", "reason": f"faltan conn.log bajo {processed}"}
        log(f"D-036 PENDIENTE: {d036['reason']}")

    # 4b. Proveedor no visto en desarrollo.
    dev_sessions = sessions.loc[sorted(set(gd))]
    manifests = Path(manifest_dir)
    if manifests.is_dir() and any(manifests.glob("*.yaml")):
        links = ev.control_links(manifests, dev_sessions.index)
        links_source = str(manifests)
    else:
        links, links_source = {}, "unavailable"
    holdout = {
        "control_links_source": links_source,
        "control_links": {
            provider: sorted(
                f"{links[s]['client']}({links[s]['source']})"
                for s in links
                if links[s]["provider"] == provider
            )
            for provider in ev.PROVIDERS
        },
        "rounds": ev.provider_holdout(Xd, yd, gd, dev_sessions, links, protocol),
    }
    for round_ in holdout["rounds"]:
        if not round_["feasible"]:
            log(f"  proveedor no visto {round_['provider']}: inviable {round_['reasons']}")
            continue
        result = round_["results"][selected["key"]]["at_inner_threshold"]
        log(
            f"  proveedor no visto {round_['provider']}: recall {result['flow']['recall']} "
            f"FPR {result['flow']['fpr']} AUC {result['flow']['roc_auc']}"
        )

    # 5. Test congelado: cada candidato ajustado sobre todo desarrollo, una evaluación.
    test_results: dict[str, Any] = {}
    test_without_shared: dict[str, Any] = {}
    test_conditions: dict[str, Any] = {}
    final_models: dict[str, Any] = {}
    shared = ev.shared_vector_mask(
        pd.concat([Xd, Xt], ignore_index=True),
        np.r_[np.ones(len(Xd), bool), np.zeros(len(Xt), bool)],
        np.r_[np.zeros(len(Xd), bool), np.ones(len(Xt), bool)],
    )[len(Xd) :]
    for candidate in candidates:
        key, cut = candidate["key"], candidate["threshold"]
        model = ev.fit_estimator(
            candidate["model"],
            protocol,
            Xd,
            yd,
            ev.training_weights(gd, candidate["weighting"]),
        )
        final_models[key] = model
        scores = ev.positive_scores(model, Xt)
        test_results[key] = ev.binary_metrics(yt, scores, cut, gt)
        test_without_shared[key] = ev.binary_metrics(yt[~shared], scores[~shared], cut, gt[~shared])
        test_conditions[key] = ev.condition_report(yt, scores, cut, gt, ct)
    estimator = final_models[selected["key"]]
    threshold = float(selected["threshold"])
    test_scores = ev.positive_scores(estimator, Xt)
    selected_test = test_results[selected["key"]]
    report = {
        "protocol": protocol.describe(),
        "data": data,
        "assignment": {
            "fingerprint": fingerprint,
            "source": source,
            **split_report(sessions, assignment),
        },
        "vector_overlap": {
            "test_rows_with_vector_in_dev": int(shared.sum()),
            "test_rows": int(len(Xt)),
            "dev_rows_with_vector_in_other_fold": int(dev_shared.sum()),
            "dev_rows": int(len(Xd)),
            "test_metrics_without_shared_vectors": test_without_shared[selected["key"]],
            "test_candidates_without_shared_vectors": test_without_shared,
        },
        "development": {"candidates": candidates},
        "selection": selection,
        "d036": d036,
        "provider_holdout": holdout,
        "test": {
            "candidates": test_results,
            "selected": selected_test,
            "conditions": test_conditions[selected["key"]],
            "candidate_conditions": test_conditions,
            "error_concentration": ev.error_concentration(yt, test_scores, threshold, gt),
            "dev_error_concentration": ev.error_concentration(
                yd, oof_scores[selected["key"]], threshold, gd
            ),
        },
        "importance": {
            "metric": "average_precision con igual contribución por sesión",
            "test_final_model": _importance(estimator, Xt, yt, gt, protocol),
            "dev_fold_models": _dev_importance(
                fold_models[selected["key"]], Xd, yd, gd, fd, protocol
            ),
            "spearman_pairs_abs_ge_0_8_dev": _correlations(Xd),
        },
    }
    flow = selected_test["flow"]
    log(
        f"Test {selected['key']}: TN {flow['tn']} FP {flow['fp']} FN {flow['fn']} TP {flow['tp']} "
        f"| FPR {flow['fpr']} FNR {flow['fnr']} | F1w {selected_test['session_weighted']['f1']}"
    )
    return estimator, threshold, report, splits_tsv


def _is_own_bundle(path: Path) -> bool:
    if path.is_symlink() or not path.is_dir():
        return False
    if {entry.name for entry in path.iterdir()} != BUNDLE_FILES:
        return False
    try:
        metadata = json.loads((path / METADATA_FILE).read_text(encoding="utf-8"))
    except OSError, UnicodeDecodeError, ValueError:
        return False
    return isinstance(metadata, dict) and metadata.get("producer") == PRODUCER


def _check_destination(destination: Path) -> None:
    if destination.is_symlink():
        raise UnsafeBundleDestinationError(f"{destination}: el destino es un enlace simbólico")
    if destination.exists():
        if not destination.is_dir():
            raise UnsafeBundleDestinationError(f"{destination}: existe y no es un directorio")
        if any(destination.iterdir()) and not _is_own_bundle(destination):
            raise UnsafeBundleDestinationError(
                f"{destination}: contiene ficheros que no son un bundle AIGate"
            )


def _write_private(path: Path, data: bytes) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as stream:
        stream.write(data)


def publish_bundle(
    estimator: Any,
    threshold: float,
    report: dict[str, Any],
    splits_tsv: bytes,
    output_dir: str | Path = DEFAULT_BUNDLE,
    validate: Callable[[Path], Any] = load_bundle,
) -> dict[str, Any]:
    """Write, validate in a private staging directory, then replace the previous bundle."""
    destination = Path(output_dir)
    _check_destination(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{destination.name}.tmp-", dir=destination.parent))
    holder: Path | None = None
    aside: Path | None = None
    try:
        os.chmod(staging, 0o700)
        joblib.dump(
            {
                "estimator": estimator,
                "threshold": float(threshold),
                "contract_id": input_contract()["contract_id"],
            },
            staging / MODEL_FILE,
        )
        os.chmod(staging / MODEL_FILE, 0o600)
        evaluation_bytes = (
            json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
        ).encode("utf-8")
        _write_private(staging / EVALUATION_FILE, evaluation_bytes)
        _write_private(staging / SPLITS_FILE, splits_tsv)
        files = {
            name: sha256_file(staging / name) for name in (MODEL_FILE, EVALUATION_FILE, SPLITS_FILE)
        }
        selection = report["selection"]
        metadata = {
            "bundle_format": BUNDLE_FORMAT,
            "producer": PRODUCER,
            "model_version": files[MODEL_FILE][:16],
            "created_at_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "estimator": selection["model"],
            "weighting": selection["weighting"],
            "estimator_params": ev.describe_estimator(estimator),
            "threshold": float(threshold),
            "positive_class": 1,
            "classes": [int(c) for c in estimator.classes_],
            "decision_rule": "clase 1 si score >= threshold",
            "score_semantics": SCORE_SEMANTICS,
            "input_contract": input_contract(),
            "training": {
                "e4_content_fingerprint": report["data"]["content_fingerprint"],
                "e4_features_sha256": report["data"]["features_sha256"],
                "assignment_fingerprint": report["assignment"]["fingerprint"],
                "protocol_version": report["protocol"]["version"],
                "seed": report["protocol"]["seed"],
                "fit_on": "todas las sesiones de desarrollo",
                "dev_sessions": report["assignment"]["dev"]["sessions"],
                "dev_flows": report["assignment"]["dev"]["flows"],
            },
            "libraries": library_versions(),
            "code_version": _code_version(),
            "files": files,
            "self_check": {
                "rows": "aigate.models.inference.SELF_CHECK_ROWS",
                "scores": [float(s) for s in estimator_scores(estimator, self_check_frame())],
            },
        }
        _write_private(
            staging / METADATA_FILE,
            (json.dumps(metadata, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode(),
        )
        validate(staging)
        _check_destination(destination)
        if destination.exists():
            holder = Path(
                tempfile.mkdtemp(prefix=f".{destination.name}.previous-", dir=destination.parent)
            )
            aside = holder / "bundle"
            os.rename(destination, aside)
        os.rename(staging, destination)
    except BaseException:
        if aside is not None and aside.exists() and not destination.exists():
            os.rename(aside, destination)
        if holder is not None and not (aside is not None and aside.exists()):
            holder.rmdir()
        shutil.rmtree(staging, ignore_errors=True)
        raise
    if holder is not None:
        shutil.rmtree(holder)
    return metadata


def main(argv: list[str] | None = None) -> int:
    enable_utf8_stdio()
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--features", default=str(FEATURES_DIR), help="Artefacto de features")
    parser.add_argument("--output", default=str(DEFAULT_BUNDLE), help="Directorio del bundle")
    parser.add_argument(
        "--processed", default=str(PROCESSED_ROOT), help="Raíz de logs Zeek (D-036)"
    )
    parser.add_argument(
        "--manifests", default=str(MANIFEST_DIR), help="Manifiestos v2 (controles vinculados)"
    )
    parser.add_argument(
        "--splits", default=None, help="Reutilizar una asignación congelada (splits.tsv)"
    )
    args = parser.parse_args(argv)
    try:
        estimator, threshold, report, splits_tsv = train(
            args.features, args.processed, args.manifests, args.splits
        )
        metadata = publish_bundle(estimator, threshold, report, splits_tsv, args.output)
    except DatasetError as error:
        print(f"ERROR: {error}\nNo se ha publicado ningún modelo.", file=sys.stderr)
        return 1
    print(
        f"Bundle: {args.output}  model_version {metadata['model_version']}  "
        f"contract {metadata['input_contract']['contract_id']}  umbral {threshold}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
