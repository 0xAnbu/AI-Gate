"""Construcción de ``X``, ``y`` y ``groups`` desde el inventario del dataset.

El punto de entrada es ``dataset_sessions.tsv``. Nunca se descubre una muestra
recorriendo ``data/processed/``: ese directorio contiene pilotos no
reproducibles y directorios huérfanos que no forman parte del experimento.

Unidad de aprendizaje: un flujo de ``conn.log`` más sus agregados
retrospectivos. ``session_id`` viaja solo en ``groups``.
"""

from __future__ import annotations

import csv
from collections.abc import Iterable
from pathlib import Path
from typing import Any, Final

import pandas as pd

from aigate.features import schema as feature_schema
from aigate.features.direction import UNKNOWN, Perimeter, classify_direction
from aigate.features.windows import WINDOW_SECONDS, retrospective_counts
from aigate.features.zeek import ZeekLog, ZeekLogError, parse_log, require_fields

INVENTORY_COLUMNS = (
    "session_id",
    "label",
    "provider",
    "scenario",
    "route",
    "conn",
    "dns",
    "tls",
    "http",
)
INVENTORY_PATH = Path("data/processed/dataset_sessions.tsv")
PROCESSED_ROOT = Path("data/processed")
AGENT_LABEL = "AGENT_ASSOCIATED_SESSION"


#: Campos de ``conn.log`` sin los que no hay observación, con sus tipos Zeek.
CONN_REQUIRED_FIELDS: Final[dict[str, tuple[str, ...]]] = {
    "ts": ("time",),
    "uid": ("string",),
    "id.orig_h": ("addr",),
    "id.resp_h": ("addr",),
    "id.orig_p": ("port",),
    "id.resp_p": ("port",),
    "duration": ("interval",),
    "orig_bytes": ("count",),
    "resp_bytes": ("count",),
    "orig_pkts": ("count",),
    "resp_pkts": ("count",),
}

#: Medidas directas cuyo ``unset`` se convierte en cero por contrato.
UNSET_AS_ZERO_FIELDS: Final[tuple[str, ...]] = (
    "duration",
    "orig_bytes",
    "resp_bytes",
    "orig_pkts",
    "resp_pkts",
)

#: Columnas de contexto que acompañan a cada fila y nunca entran en ``X``.
CONTEXT_COLUMNS: Final[tuple[str, ...]] = (
    "session_id",
    "flow_index",
    "uid",
    "label",
    "target",
    "provider",
    "scenario",
    "route",
    "direction",
    "unset_raw",
)


class DatasetError(ValueError):
    """Raised when the dataset cannot be built consistently."""


def load_inventory(path: str | Path = INVENTORY_PATH) -> list[dict[str, str]]:
    """Load the session inventory written by the selection step.

    Raises:
        DatasetError: if a row lacks the expected columns or repeats a session.
    """
    source = Path(path)
    if not source.is_file():
        raise DatasetError(f"No existe el inventario: {source}")
    rows: list[dict[str, str]] = []
    seen: set[str] = set()
    with source.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        missing = set(INVENTORY_COLUMNS) - set(reader.fieldnames or ())
        if missing:
            raise DatasetError(f"{source}: faltan columnas {sorted(missing)}")
        for row in reader:
            session_id = row["session_id"]
            if not session_id:
                raise DatasetError(f"{source}: fila sin session_id")
            if session_id in seen:
                raise DatasetError(f"{source}: sesión duplicada {session_id}")
            seen.add(session_id)
            rows.append(row)
    return rows


TARGET_BY_LABEL: Final[dict[str, int]] = {
    AGENT_LABEL: 1,
    "NON_AGENT_REFERENCE_SESSION": 0,
    "AUTOMATION_NON_AI": 0,
    "HUMAN_REFERENCE": 0,
    "BACKGROUND_NOISE": 0,
    "CLIENT_RUNTIME_IDLE": 0,
}


def to_target(label: str) -> int:
    """Map an original session label to the binary target.

    ``AGENT_ASSOCIATED_SESSION`` es la clase positiva. Las cinco condiciones
    negativas siguen siendo distinguibles en su etiqueta original para el
    análisis por condición; aquí solo se proyectan al objetivo binario. Una
    etiqueta desconocida falla: no se convierte en negativa por descuido.
    """
    try:
        return TARGET_BY_LABEL[label]
    except KeyError as error:
        raise DatasetError(f"Etiqueta sin proyección binaria: {label!r}") from error


def _safe_ratio(numerator: float, denominator: float) -> float:
    return numerator / denominator if denominator > 0 else 0.0


def _flow_features(row: dict[str, Any], window: dict[str, int]) -> dict[str, Any]:
    duration = float(row.get("duration") or 0.0)
    orig_pkts = int(row.get("orig_pkts") or 0)
    resp_pkts = int(row.get("resp_pkts") or 0)
    orig_bytes = int(row.get("orig_bytes") or 0)
    resp_bytes = int(row.get("resp_bytes") or 0)
    return {
        "duration": duration,
        "orig_pkts": orig_pkts,
        "resp_pkts": resp_pkts,
        "orig_bytes": orig_bytes,
        "resp_bytes": resp_bytes,
        "bytes_ratio": _safe_ratio(orig_bytes, orig_bytes + resp_bytes),
        "packets_ratio": _safe_ratio(orig_pkts, orig_pkts + resp_pkts),
        "packets_per_second": _safe_ratio(orig_pkts + resp_pkts, duration),
        "flows_per_60s": int(window["flows_per_60s"]),
        "unique_destinations_60s": int(window["unique_destinations_60s"]),
        "unique_ports_60s": int(window["unique_ports_60s"]),
    }


def read_conn(session_id: str, processed_root: str | Path = PROCESSED_ROOT) -> ZeekLog:
    """Read and validate the mandatory ``conn.log`` of a session.

    Raises:
        DatasetError: fichero ausente, sin filas, cabecera sin un campo
            imprescindible, valor mal formado, ``ts`` unset o duración negativa.
    """
    path = Path(processed_root) / session_id / "zeek" / "conn.log"
    if not path.is_file():
        raise DatasetError(f"{session_id}: falta conn.log obligatorio ({path})")
    try:
        conn = parse_log(path)
        require_fields(conn, CONN_REQUIRED_FIELDS)
    except ZeekLogError as error:
        raise DatasetError(f"{session_id}: {error}") from error
    if not conn.rows:
        raise DatasetError(f"{session_id}: conn.log sin filas ({path})")
    for index, row in enumerate(conn.rows):
        if row["ts"] is None:
            raise DatasetError(f"{session_id}: flujo {index} sin ts")
        if row["duration"] is not None and row["duration"] < 0:
            raise DatasetError(f"{session_id}: flujo {index} con duración negativa")
    return conn


def session_observations(
    session: dict[str, str],
    processed_root: str | Path = PROCESSED_ROOT,
    window_seconds: int = WINDOW_SECONDS,
    perimeter: Perimeter | None = None,
) -> list[dict[str, Any]]:
    """Return one observation per ``conn.log`` flow of a session.

    Orden de salida: el físico de ``conn.log`` (``flow_index`` = posición de la
    fila de datos, desde 0). Cada observación lleva las ventanas de su propio
    flujo; ``uid`` y ``flow_index`` permiten comprobarlo.
    """
    session_id = session["session_id"]
    conn = read_conn(session_id, processed_root)
    windows = retrospective_counts(conn.rows, window_seconds)
    observations = []
    for index, (row, window) in enumerate(zip(conn.rows, windows, strict=True)):
        observation = _flow_features(row, window)
        observation["session_id"] = session_id
        observation["flow_index"] = index
        observation["uid"] = row["uid"] or ""
        observation["label"] = session["label"]
        observation["provider"] = session.get("provider") or ""
        observation["scenario"] = session.get("scenario") or ""
        observation["route"] = session.get("route") or ""
        observation["direction"] = (
            classify_direction(row["id.orig_h"], row["id.resp_h"], perimeter)
            if perimeter is not None
            else UNKNOWN
        )
        observation["unset_raw"] = ";".join(
            name for name in UNSET_AS_ZERO_FIELDS if row[name] is None
        )
        observations.append(observation)
    return observations


def build_frame(
    inventory: list[dict[str, str]] | None = None,
    processed_root: str | Path = PROCESSED_ROOT,
    window_seconds: int = WINDOW_SECONDS,
    perimeter: Perimeter | None = None,
) -> pd.DataFrame:
    """Return one row per flow: ``MODEL_FEATURES`` followed by ``CONTEXT_COLUMNS``.

    Es la tabla de la que salen ``X``, ``y``, ``groups`` y el contexto de QA:
    al venir de la misma fila no pueden desalinearse.
    """
    sessions = inventory if inventory is not None else load_inventory()
    observations: list[dict[str, Any]] = []
    for session in sessions:
        observations.extend(
            session_observations(session, processed_root, window_seconds, perimeter)
        )
    if not observations:
        raise DatasetError("El inventario no produjo ninguna observación")

    frame = pd.DataFrame.from_records(observations)
    frame["target"] = frame["label"].map(to_target).astype("int64")
    features = frame.loc[:, list(feature_schema.MODEL_FEATURES)].astype(feature_schema.DTYPES)
    context = frame.loc[:, list(CONTEXT_COLUMNS)].astype(
        {column: "string" for column in CONTEXT_COLUMNS if column not in ("flow_index", "target")}
        | {"flow_index": "int64", "target": "int64"}
    )
    return pd.concat([features, context], axis=1)


def log_indicators(session_id: str, processed_root: str | Path = PROCESSED_ROOT) -> dict[str, int]:
    """Return log availability indicators. QA/EDA only, never in ``X``."""
    logdir = Path(processed_root) / session_id / "zeek"
    return {
        "has_dns": int((logdir / "dns.log").is_file()),
        "has_http": int((logdir / "http.log").is_file()),
        "has_ssl": int((logdir / "ssl.log").is_file()),
    }


def assert_feature_contract(columns: Iterable[str]) -> None:
    """Fail unless the columns are exactly ``MODEL_FEATURES``."""
    actual = tuple(columns)
    if actual != feature_schema.MODEL_FEATURES:
        raise DatasetError(
            f"Columnas de X distintas de MODEL_FEATURES: {actual} != "
            f"{feature_schema.MODEL_FEATURES}"
        )
    forbidden = set(actual) & feature_schema.FORBIDDEN_MODEL_FIELDS
    if forbidden:
        raise DatasetError(f"Columnas prohibidas en X: {sorted(forbidden)}")


def split_frame(frame: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series, pd.Series]:
    """Split a :func:`build_frame` table into ``X``, ``y`` and ``groups``."""
    X = frame.loc[:, list(feature_schema.MODEL_FEATURES)].astype(feature_schema.DTYPES)
    assert_feature_contract(X.columns)
    y = frame["target"].astype("int64").rename(None)
    groups = frame["session_id"].astype("string").rename(None)
    if len(X) != len(y) or len(X) != len(groups):
        raise DatasetError("X, y y groups tienen longitudes distintas")
    return X, y, groups


def build_dataset(
    inventory: list[dict[str, str]] | None = None,
    processed_root: str | Path = PROCESSED_ROOT,
    window_seconds: int = WINDOW_SECONDS,
) -> tuple[pd.DataFrame, pd.Series, pd.Series]:
    """Build ``X``, ``y`` and ``groups`` from the inventory.

    ``groups`` contiene ``session_id`` y es lo único que viaja fuera de ``X``.
    Las filas siguen el orden del inventario y, dentro de cada sesión, el orden
    físico de ``conn.log``.
    """
    return split_frame(build_frame(inventory, processed_root, window_seconds))
