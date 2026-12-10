"""Validación de entradas y QA descriptiva del dataset de features.

Reutiliza la cadena de la Entrega 3 sin duplicarla:
``manifiestos v2 → build_inventory (en memoria) → dataset_sessions.tsv → logs``.

Las funciones ``check_*`` devuelven una lista de problemas: cualquier problema
impide publicar el artefacto. ``describe`` y ``duplicate_report`` devuelven
recuentos agregados en estructuras serializables a JSON; ninguna devuelve filas,
IPs ni nombres de dominio.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import pandas as pd

from aigate.capture.integrity import IntegrityError, verify_logs
from aigate.capture.inventory import INVENTORY_COLUMNS
from aigate.capture.migrate import load_manifest_v2
from aigate.capture.routes import RouteContractError, assert_route_consistent
from aigate.features import schema as feature_schema
from aigate.features.dataset import UNSET_AS_ZERO_FIELDS, DatasetError
from aigate.features.direction import DIRECTIONS, Perimeter

#: Condiciones con limitaciones declaradas (D-031, D-032, traspaso del corpus de laboratorio).
KNOWN_LIMITATIONS = (
    "N-01 / BACKGROUND_NOISE: 2 de 3 capturas sin tráfico, excluidas (D-032).",
    "AUTOMATION_NON_AI: condición negativa pequeña.",
    "HUMAN_REFERENCE: incluye automatización decidida por el operador (D-031).",
    "UNKNOWN_IN_SESSION: procedencia de grano grueso; hereda el target débil de la sesión.",
    "Una fila es un flujo, no un experimento: la unidad independiente es la sesión.",
)
MIN_SESSIONS_PER_CONDITION = 5


class QualityError(DatasetError):
    """Raised when inputs do not reconcile and the artefact must not be published."""


def load_manifests(manifest_dir: str | Path) -> dict[str, dict[str, Any]]:
    """Load every v2 manifest keyed by ``session_id``.

    Raises:
        QualityError: if the directory has no manifests or a session repeats.
    """
    manifests: dict[str, dict[str, Any]] = {}
    for path in sorted(Path(manifest_dir).glob("*.yaml")):
        record = load_manifest_v2(path)
        if record["session_id"] in manifests:
            raise QualityError(f"session_id repetido en manifiestos: {record['session_id']}")
        manifests[record["session_id"]] = record
    if not manifests:
        raise QualityError(f"Sin manifiestos v2 en {manifest_dir}: nada que verificar")
    return manifests


def manifest_overview(manifests: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Count manifests by kind and acceptance; pilots and quarantines stay visible."""
    excluded: Counter[str] = Counter()
    kinds: Counter[str] = Counter()
    for record in manifests.values():
        acceptance = record["acceptance"]
        kinds[f"{record['capture_kind']}:{'accepted' if acceptance['valid'] else 'excluded'}"] += 1
        if not acceptance["valid"]:
            excluded[str(acceptance.get("reason"))] += 1
    return {
        "total": len(manifests),
        "by_kind": dict(sorted(kinds.items())),
        "excluded": dict(sorted(excluded.items())),
    }


def check_selection(snapshot: list[dict[str, str]], derived: list[dict[str, Any]]) -> list[str]:
    """Compare the inventory snapshot with the selection derived from manifests now."""
    problems: list[str] = []
    snap = {row["session_id"]: row for row in snapshot}
    live = {str(row["session_id"]): row for row in derived}
    for session_id in sorted(set(live) - set(snap)):
        problems.append(f"{session_id}: aceptada en manifiestos y ausente del snapshot")
    for session_id in sorted(set(snap) - set(live)):
        problems.append(f"{session_id}: en el snapshot pero no aceptada en manifiestos")
    for session_id in sorted(set(snap) & set(live)):
        for column in INVENTORY_COLUMNS:
            if str(snap[session_id].get(column, "")) != str(live[session_id][column]):
                problems.append(
                    f"{session_id}: {column} snapshot={snap[session_id].get(column)!r} "
                    f"derivado={live[session_id][column]!r}"
                )
    return problems


def check_integrity(
    inventory: Iterable[dict[str, str]],
    manifests: dict[str, dict[str, Any]],
    processed_root: str | Path,
) -> list[str]:
    """Verify each selected session against its manifest, route and log hashes.

    El conjunto de logs debe coincidir con el aceptado: un log opcional ausente
    que se hasheó al aceptar es un fichero perdido, no «cero eventos».
    """
    problems: list[str] = []
    for session in inventory:
        session_id = session["session_id"]
        record = manifests.get(session_id)
        if record is None:
            problems.append(f"{session_id}: sin manifiesto v2")
            continue
        if not record["acceptance"]["valid"]:
            problems.append(f"{session_id}: manifiesto no aceptado")
        if record.get("label") != session["label"]:
            problems.append(f"{session_id}: etiqueta distinta entre manifiesto e inventario")
        try:
            assert_route_consistent(record)
        except RouteContractError as error:
            problems.append(str(error))
        expected = record.get("logs_sha256")
        if not expected:
            problems.append(f"{session_id}: sin logs_sha256")
            continue
        try:
            verify_logs(Path(processed_root) / session_id / "zeek", expected)
        except IntegrityError as error:
            problems.append(f"{session_id}: {error}")
    return problems


def check_conn_counts(frame: pd.DataFrame, inventory: Iterable[dict[str, str]]) -> list[str]:
    """Each session must yield exactly the ``conn`` rows recorded in the inventory."""
    produced = frame.groupby("session_id", sort=False).size().to_dict()
    problems = []
    for session in inventory:
        expected = int(session["conn"])
        got = int(produced.get(session["session_id"], 0))
        if got != expected:
            problems.append(
                f"{session['session_id']}: {got} flujos procesados, inventario {expected}"
            )
    return problems


def check_perimeter(
    inventory: Iterable[dict[str, str]],
    manifests: dict[str, dict[str, Any]],
    perimeter: Perimeter,
) -> list[str]:
    """The namespace address declared by a manifest must be inside the perimeter."""
    problems = []
    for session in inventory:
        ns_ip = (manifests.get(session["session_id"]) or {}).get("ns_ip")
        if ns_ip and not perimeter.contains(str(ns_ip).split("/", 1)[0]):
            problems.append(
                f"{session['session_id']}: ns_ip {ns_ip} fuera del perímetro {perimeter.describe()}"
            )
    return problems


def duplicate_report(
    frame: pd.DataFrame,
    manifests: dict[str, dict[str, Any]],
) -> tuple[dict[str, Any], list[str]]:
    """Separate the four kinds of duplicate and return (counts, blocking problems).

    * sesión repetida: la rechaza ``load_inventory``;
    * flujo de entrada duplicado: ``uid`` repetido dentro de una sesión;
    * misma captura aceptada con otro ID: ``pcap_sha256`` o hash de ``conn.log``
      compartido entre sesiones seleccionadas;
    * filas ``X`` idénticas: frecuentes y legítimas, solo se cuentan.
    """
    problems: list[str] = []
    sessions = list(dict.fromkeys(frame["session_id"]))

    keyed = frame[frame["uid"] != ""]
    repeated_uid = keyed.duplicated(["session_id", "uid"], keep=False)
    if repeated_uid.any():
        affected = sorted(set(keyed.loc[repeated_uid, "session_id"]))
        problems.append(f"uid repetido dentro de sesión en {len(affected)} sesiones: {affected}")

    shared: dict[str, int] = {}
    for name, key in (
        ("pcap_sha256", lambda r: r.get("pcap_sha256")),
        ("conn_log_sha256", lambda r: (r.get("logs_sha256") or {}).get("conn.log")),
    ):
        owners: dict[str, list[str]] = {}
        for session_id in sessions:
            digest = key(manifests.get(session_id) or {})
            if digest:
                owners.setdefault(digest, []).append(session_id)
        clashes = [ids for ids in owners.values() if len(ids) > 1]
        shared[name] = sum(len(ids) for ids in clashes)
        for ids in clashes:
            problems.append(
                f"misma captura aceptada con varios ID ({name}): {ids}; "
                "compromete la independencia por sesión, decide cuál se conserva"
            )

    features = list(feature_schema.MODEL_FEATURES)
    groups = frame.groupby(features, sort=False, dropna=False)
    sizes = groups.size()
    repeated = sizes[sizes > 1]
    span_sessions = groups["session_id"].nunique()[sizes > 1]
    span_targets = groups["target"].nunique()[sizes > 1]
    report = {
        "repeated_sessions": 0,
        "repeated_flow_uid_rows": int(repeated_uid.sum()),
        "flows_without_uid": int((frame["uid"] == "").sum()),
        "sessions_sharing_capture": shared,
        "identical_x_rows": {
            "distinct_vectors_repeated": int(len(repeated)),
            "rows_in_repeated_vectors": int(repeated.sum()),
            "vectors_across_sessions": int((span_sessions > 1).sum()),
            "vectors_across_classes": int((span_targets > 1).sum()),
            "rows_in_vectors_across_classes": int(repeated[span_targets > 1].sum()),
        },
    }
    return report, problems


def _feature_summary(series: pd.Series) -> dict[str, Any]:
    numeric = series.astype("float64")
    finite = numeric.map(lambda value: pd.notna(value) and abs(value) != float("inf"))
    return {
        "min": float(numeric.min()),
        "median": float(numeric.median()),
        "max": float(numeric.max()),
        "nulls": int(numeric.isna().sum()),
        "all_finite": bool(finite.all()),
        "zeros": int((numeric == 0).sum()),
        "constant": bool(numeric.nunique(dropna=False) <= 1),
    }


def _counts(frame: pd.DataFrame, column: str) -> dict[str, dict[str, int]]:
    grouped = frame.groupby(column, sort=True)
    return {
        str(key): {"sessions": int(part["session_id"].nunique()), "rows": int(len(part))}
        for key, part in grouped
    }


def check_ranges(frame: pd.DataFrame) -> list[str]:
    """Reject non-finite values, negative measures and ratios outside ``[0, 1]``."""
    problems = []
    for name in feature_schema.MODEL_FEATURES:
        column = frame[name].astype("float64")
        if not column.map(lambda v: pd.notna(v) and abs(v) != float("inf")).all():
            problems.append(f"{name}: valores nulos o no finitos")
        if (column < 0).any():
            problems.append(f"{name}: valores negativos")
    for name in ("bytes_ratio", "packets_ratio"):
        if (frame[name] > 1).any():
            problems.append(f"{name}: valores mayores que 1")
    return problems


def describe(frame: pd.DataFrame, manifests: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Descriptive QA with explicit units; no classification metrics."""
    sizes = frame.groupby("session_id", sort=False).size()
    unset = Counter(name for value in frame["unset_raw"] if value for name in str(value).split(";"))
    duration = frame["duration"]
    pps = frame["packets_per_second"]
    positive_pps = pps[duration > 0]
    provenance: Counter[str] = Counter()
    for session_id in sizes.index:
        provenance.update((manifests.get(session_id) or {}).get("flow_provenance_counts") or {})

    by_target = _counts(frame, "target")
    by_label = _counts(frame, "label")
    by_scenario = _counts(frame, "scenario")
    warnings = []
    positives = by_target.get("1", {"rows": 0})["rows"]
    negatives = by_target.get("0", {"rows": 0})["rows"]
    if positives and negatives:
        ratio = max(positives, negatives) / min(positives, negatives)
        if ratio > 1.5:
            warnings.append(
                f"desequilibrio de filas por clase {positives}:{negatives} ({ratio:.2f}x)"
            )
    if sizes.min() > 0 and sizes.max() / sizes.min() > 10:
        warnings.append(
            f"tamaño de sesión muy desigual: {int(sizes.min())}–{int(sizes.max())} flujos; "
            "una sesión grande pesa más que una pequeña sin ponderación (clasificador ML)"
        )
    for name, counts in {**by_label, **by_scenario}.items():
        if name != "AGENT_ASSOCIATED_SESSION" and counts["sessions"] < MIN_SESSIONS_PER_CONDITION:
            warnings.append(
                f"condición {name}: {counts['sessions']} sesiones, {counts['rows']} flujos"
            )

    return {
        "units": {"independent_sessions": int(len(sizes)), "flow_rows": int(len(frame))},
        "by_target": by_target,
        "by_label": by_label,
        "by_route": _counts(frame, "route"),
        "by_scenario": by_scenario,
        "session_size_flows": {
            "min": int(sizes.min()),
            "median": float(sizes.median()),
            "max": int(sizes.max()),
        },
        "direction": {name: int((frame["direction"] == name).sum()) for name in DIRECTIONS},
        "unset_before_zero": {name: int(unset.get(name, 0)) for name in UNSET_AS_ZERO_FIELDS},
        "zero_denominators": {
            "bytes_total_zero": int(((frame["orig_bytes"] + frame["resp_bytes"]) == 0).sum()),
            "packets_total_zero": int(((frame["orig_pkts"] + frame["resp_pkts"]) == 0).sum()),
            "duration_zero": int((duration == 0).sum()),
            "duration_zero_from_unset": int(unset.get("duration", 0)),
        },
        "packets_per_second_audit": {
            "flows_with_duration": int(len(positive_pps)),
            "p50": float(positive_pps.quantile(0.5)) if len(positive_pps) else 0.0,
            "p99": float(positive_pps.quantile(0.99)) if len(positive_pps) else 0.0,
            "max": float(positive_pps.max()) if len(positive_pps) else 0.0,
            "flows_shorter_than_1ms": int(((duration > 0) & (duration < 0.001)).sum()),
            "clipped": 0,
        },
        "features": {name: _feature_summary(frame[name]) for name in feature_schema.MODEL_FEATURES},
        "flow_provenance_counts": dict(sorted(provenance.items())),
        "warnings": warnings,
        "limitations": list(KNOWN_LIMITATIONS),
    }
