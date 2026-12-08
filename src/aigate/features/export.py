"""Materializa el dataset de features como artefacto privado releíble.

Uso desde la raíz del repositorio::

    make features
    python -m aigate.features.export [--monitored-network CIDR ...] [--output DIR]

Secuencia: manifiestos v2 → selección derivada en memoria ↔ snapshot
``dataset_sessions.tsv`` → integridad de logs → ``conn.log`` validados →
features + ventanas de 60 s → comprobaciones → escritura en un directorio
temporal → relectura verificada → publicación por renombrado. Si algo falla, el
artefacto anterior queda intacto.

Artefacto (``data/processed/features/`` por defecto, ignorado por Git):

* ``features.tsv``: ``row_id``, las once ``MODEL_FEATURES``, ``target`` y
  ``group`` (= ``session_id``). Basta para reconstruir ``X``, ``y``, ``groups``.
* ``context.tsv``: ``row_id`` y ``CONTEXT_COLUMNS`` (etiqueta original,
  condición, ruta, dirección, ``uid``, posición en ``conn.log``, unset). QA y
  trazabilidad privada; nunca predictores.
* ``summary.json``: contrato, parámetros, huellas de entradas y salidas y QA
  agregada. ``run`` contiene lo que varía entre ejecuciones (fecha, versión de
  código); ``content_fingerprint`` cubre todo lo demás.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

import numpy as np
import pandas as pd

import aigate
from aigate.capture.inventory import build_inventory
from aigate.features import schema as feature_schema
from aigate.features.dataset import (
    CONTEXT_COLUMNS,
    INVENTORY_PATH,
    PROCESSED_ROOT,
    TARGET_BY_LABEL,
    DatasetError,
    build_frame,
    load_inventory,
)
from aigate.features.direction import DEFAULT_MONITORED_NETWORKS, Perimeter
from aigate.features.quality import (
    QualityError,
    check_conn_counts,
    check_integrity,
    check_perimeter,
    check_ranges,
    check_selection,
    describe,
    duplicate_report,
    load_manifests,
    manifest_overview,
)
from aigate.features.windows import WINDOW_SECONDS
from aigate.platform import enable_utf8_stdio

ARTIFACT_VERSION: Final = 1
MANIFEST_DIR: Final = Path("data/manifests/v2")
OUTPUT_DIR: Final = PROCESSED_ROOT / "features"
FEATURES_FILE: Final = "features.tsv"
CONTEXT_FILE: Final = "context.tsv"
SUMMARY_FILE: Final = "summary.json"
FEATURE_FILE_COLUMNS: Final = ("row_id", *feature_schema.MODEL_FEATURES, "target", "group")
CONTEXT_FILE_COLUMNS: Final = ("row_id", *CONTEXT_COLUMNS)
ROW_ORDER: Final = (
    "inventario (session_id ascendente) y, dentro de cada sesión, orden físico de conn.log"
)


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def content_fingerprint(summary: dict[str, Any]) -> str:
    """Hash of everything in the summary except ``run`` and the fingerprint itself."""
    stable = {k: v for k, v in summary.items() if k not in ("run", "content_fingerprint")}
    return _sha256_bytes(_canonical(stable))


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


def _to_tsv(frame: pd.DataFrame) -> bytes:
    # repr de float: ida y vuelta exacta y salida determinista.
    return frame.to_csv(sep="\t", index=False, lineterminator="\n").encode("utf-8")


def collect(
    manifest_dir: str | Path = MANIFEST_DIR,
    processed_root: str | Path = PROCESSED_ROOT,
    inventory_path: str | Path = INVENTORY_PATH,
    perimeter: Perimeter | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Validate the inputs and build the observation table plus its summary.

    Raises:
        QualityError: si la selección, la integridad, los recuentos, el
            perímetro, los rangos o los duplicados bloqueantes no cuadran.
    """
    perimeter = perimeter or Perimeter.parse(DEFAULT_MONITORED_NETWORKS)
    inventory = load_inventory(inventory_path)
    if not inventory:
        raise QualityError(f"Inventario vacío: {inventory_path}")
    manifests = load_manifests(manifest_dir)

    problems = check_selection(inventory, build_inventory(manifest_dir, processed_root))
    problems += check_integrity(inventory, manifests, processed_root)
    problems += check_perimeter(inventory, manifests, perimeter)
    if problems:
        raise QualityError("Entradas no reconciliadas:\n  " + "\n  ".join(problems))

    frame = build_frame(inventory, processed_root, WINDOW_SECONDS, perimeter)
    duplicates, blocking = duplicate_report(frame, manifests)
    problems = check_conn_counts(frame, inventory) + check_ranges(frame) + blocking
    if problems:
        raise QualityError("Dataset no válido:\n  " + "\n  ".join(problems))

    inventory_bytes = Path(inventory_path).read_bytes()
    selected_logs = {s["session_id"]: manifests[s["session_id"]]["logs_sha256"] for s in inventory}
    summary: dict[str, Any] = {
        "artifact_version": ARTIFACT_VERSION,
        "schema": {
            "model_features": list(feature_schema.MODEL_FEATURES),
            "dtypes": dict(feature_schema.DTYPES),
            "feature_file_columns": list(FEATURE_FILE_COLUMNS),
            "context_file_columns": list(CONTEXT_FILE_COLUMNS),
            "target_by_label": dict(TARGET_BY_LABEL),
        },
        "parameters": {
            "window_seconds": WINDOW_SECONDS,
            "window_interval": "cerrado [t-60 s, t], misma sesión, ts en microsegundos",
            "monitored_networks": perimeter.describe(),
            "capture_point": "veth-h-s01 (lado host del enlace del namespace aigate-s01)",
            "row_order": ROW_ORDER,
            "unset_policy": "unset → 0 en duration, bytes y paquetes; registrado en unset_raw",
        },
        "inputs": {
            "inventory_sha256": _sha256_bytes(inventory_bytes),
            "selected_logs_sha256": _sha256_bytes(_canonical(selected_logs)),
            "sessions": len(inventory),
        },
        "selection": manifest_overview(manifests),
        "quality": describe(frame, manifests),
        "duplicates": duplicates,
    }
    return frame, summary


class UnsafeOutputError(DatasetError):
    """Destino de salida que no se puede escribir sin riesgo para datos ajenos."""


ARTIFACT_FILES: Final = frozenset({FEATURES_FILE, CONTEXT_FILE, SUMMARY_FILE})


def is_own_artifact(path: Path) -> bool:
    """Return True only for a real directory that this module demonstrably wrote.

    Exige exactamente los tres ficheros, regulares y sin enlaces, y un
    ``summary.json`` cuya ``content_fingerprint`` cuadre: la prueba de
    propiedad. Cualquier otra cosa se considera ajena.
    """
    if path.is_symlink() or not path.is_dir():
        return False
    entries = list(path.iterdir())
    if {entry.name for entry in entries} != ARTIFACT_FILES:
        return False
    if any(entry.is_symlink() or not entry.is_file() for entry in entries):
        return False
    try:
        summary = json.loads((path / SUMMARY_FILE).read_text(encoding="utf-8"))
    except OSError, UnicodeDecodeError, ValueError:
        return False
    return (
        isinstance(summary, dict)
        and isinstance(summary.get("artifact_version"), int)
        and summary.get("content_fingerprint") == content_fingerprint(summary)
    )


def _within(path: Path, root: Path) -> bool:
    return path == root or root in path.parents


def check_output_path(
    output_dir: str | Path,
    input_dirs: Iterable[str | Path],
    input_files: Iterable[str | Path] = (),
    containers: Iterable[str | Path] = (),
) -> Path:
    """Validate the destination on resolved paths before anything is moved or deleted.

    Se admite: un destino inexistente, un directorio vacío o un artefacto propio
    (:func:`is_own_artifact`). Se rechaza: un enlace simbólico como destino; un
    destino que sea una entrada o la contenga (ancestro); un destino dentro de
    ``input_dirs`` (no dentro de ``containers``, como ``data/processed``, donde
    vive la salida normal); y cualquier contenido ajeno. Se comparan rutas ya
    resueltas, así que un enlace en un ancestro no sirve para colarse.

    Raises:
        UnsafeOutputError: con el motivo.
    """
    destination = Path(output_dir)
    if destination.is_symlink():
        raise UnsafeOutputError(f"{destination}: el destino es un enlace simbólico")
    resolved = destination.parent.resolve() / destination.name
    for item in input_dirs:
        root = Path(item).resolve()
        if _within(root, resolved):
            raise UnsafeOutputError(f"{destination}: es o contiene la entrada {root}")
        if _within(resolved, root):
            raise UnsafeOutputError(f"{destination}: está dentro de la entrada {root}")
    for item in (*input_files, *containers):
        source = Path(item).resolve()
        if _within(source, resolved):
            raise UnsafeOutputError(f"{destination}: es o contiene la entrada {source}")
    if destination.exists():
        if not destination.is_dir():
            raise UnsafeOutputError(f"{destination}: existe y no es un directorio")
        if any(destination.iterdir()) and not is_own_artifact(destination):
            raise UnsafeOutputError(
                f"{destination}: contiene ficheros que no son un artefacto propio reconocido"
            )
    return resolved


def write_artifact(
    frame: pd.DataFrame,
    summary: dict[str, Any],
    output_dir: str | Path = OUTPUT_DIR,
    *,
    manifest_dir: str | Path = MANIFEST_DIR,
    processed_root: str | Path = PROCESSED_ROOT,
    inventory_path: str | Path = INVENTORY_PATH,
) -> dict[str, Any]:
    """Write the artefact atomically and return the final summary.

    Antes de crear nada valida el destino con :func:`check_output_path` frente a
    las entradas reales (manifiestos, ``processed_root``, sesiones e
    inventario). Escribe en un directorio temporal hermano, lo relee con
    :func:`load_artifact` y solo entonces sustituye al anterior. El anterior se
    aparta a un directorio de respaldo **nuevo y propio**; nunca se reutiliza ni
    se borra un respaldo preexistente, cuya propiedad no se puede verificar.
    """
    processed = Path(processed_root)
    sessions = [processed / session_id for session_id in dict.fromkeys(frame["session_id"])]
    destination = Path(output_dir)
    guards = {
        "input_dirs": (Path(manifest_dir), *sessions),
        "input_files": (Path(inventory_path),),
        "containers": (processed,),
    }
    check_output_path(destination, **guards)

    features = frame.loc[:, list(feature_schema.MODEL_FEATURES) + ["target", "session_id"]]
    features = features.rename(columns={"session_id": "group"})
    features.insert(0, "row_id", np.arange(len(frame), dtype="int64"))
    context = frame.loc[:, list(CONTEXT_COLUMNS)].copy()
    context.insert(0, "row_id", np.arange(len(frame), dtype="int64"))
    blobs = {FEATURES_FILE: _to_tsv(features), CONTEXT_FILE: _to_tsv(context)}

    final = dict(summary)
    final["outputs"] = {
        name: {"sha256": _sha256_bytes(blob), "rows": len(frame)} for name, blob in blobs.items()
    }
    final["content_fingerprint"] = content_fingerprint(final)
    final["run"] = {
        "generated_at_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "code_version": _code_version(),
        "python": platform.python_version(),
        "pandas": pd.__version__,
        "numpy": np.__version__,
    }

    destination.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{destination.name}.tmp-", dir=destination.parent))
    holder: Path | None = None
    aside: Path | None = None
    try:
        for name, blob in blobs.items():
            (staging / name).write_bytes(blob)
        (staging / SUMMARY_FILE).write_text(
            json.dumps(final, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        load_artifact(staging)
        # Segunda comprobación justo antes de mover: el destino pudo cambiar.
        check_output_path(destination, **guards)
        if destination.exists():
            holder = Path(
                tempfile.mkdtemp(prefix=f".{destination.name}.previous-", dir=destination.parent)
            )
            aside = holder / "artifact"
            os.rename(destination, aside)
        os.rename(staging, destination)
    except BaseException:
        # El artefacto anterior vuelve a su sitio si llegó a apartarse.
        if aside is not None and aside.exists() and not destination.exists():
            os.rename(aside, destination)
        if holder is not None and not (aside is not None and aside.exists()):
            holder.rmdir()
        shutil.rmtree(staging, ignore_errors=True)
        raise
    if holder is not None:
        shutil.rmtree(holder)
    return final


def load_artifact(
    directory: str | Path = OUTPUT_DIR,
) -> tuple[pd.DataFrame, pd.Series, pd.Series, pd.DataFrame, dict[str, Any]]:
    """Read ``X``, ``y``, ``groups``, the QA context and the summary.

    Comprueba versión, huellas, columnas y orden, dtypes, ``row_id`` contiguo y
    común a ambos ficheros, y que ``y`` sea la proyección de la etiqueta.

    Raises:
        DatasetError: ante cualquier discrepancia.
    """
    source = Path(directory)
    summary = json.loads((source / SUMMARY_FILE).read_text(encoding="utf-8"))
    if summary.get("artifact_version") != ARTIFACT_VERSION:
        raise DatasetError(f"{source}: versión de artefacto {summary.get('artifact_version')!r}")
    if summary["schema"]["model_features"] != list(feature_schema.MODEL_FEATURES):
        raise DatasetError(f"{source}: MODEL_FEATURES distinto del código actual")
    if summary["parameters"]["window_seconds"] != WINDOW_SECONDS:
        raise DatasetError(f"{source}: columnas *_60s generadas con otra ventana")
    if content_fingerprint(summary) != summary.get("content_fingerprint"):
        raise DatasetError(f"{source}: summary.json alterado")
    for name in (FEATURES_FILE, CONTEXT_FILE):
        digest = _sha256_bytes((source / name).read_bytes())
        if digest != summary["outputs"][name]["sha256"]:
            raise DatasetError(f"{source}: {name} no coincide con su huella")

    feature_dtypes = {
        "row_id": "int64",
        **feature_schema.DTYPES,
        "target": "int64",
        "group": "string",
    }
    features = pd.read_csv(
        source / FEATURES_FILE, sep="\t", dtype=feature_dtypes, keep_default_na=False
    )
    context_dtypes = {c: "string" for c in CONTEXT_FILE_COLUMNS} | {
        "row_id": "int64",
        "flow_index": "int64",
        "target": "int64",
    }
    context = pd.read_csv(
        source / CONTEXT_FILE, sep="\t", dtype=context_dtypes, keep_default_na=False
    )
    if tuple(features.columns) != FEATURE_FILE_COLUMNS:
        raise DatasetError(f"{source}: columnas de {FEATURES_FILE} inesperadas")
    if tuple(context.columns) != CONTEXT_FILE_COLUMNS:
        raise DatasetError(f"{source}: columnas de {CONTEXT_FILE} inesperadas")
    expected_ids = np.arange(len(features), dtype="int64")
    if not (
        len(features) == len(context) == summary["outputs"][FEATURES_FILE]["rows"]
        and np.array_equal(features["row_id"].to_numpy(), expected_ids)
        and np.array_equal(context["row_id"].to_numpy(), expected_ids)
    ):
        raise DatasetError(f"{source}: row_id no contiguo o distinto entre ficheros")
    if not (features["group"] == context["session_id"]).all():
        raise DatasetError(f"{source}: group no coincide con session_id del contexto")
    if not (features["target"] == context["label"].map(TARGET_BY_LABEL)).all():
        raise DatasetError(f"{source}: target no es la proyección de la etiqueta")

    X = features.loc[:, list(feature_schema.MODEL_FEATURES)]
    y = features["target"].rename(None)
    groups = features["group"].rename(None)
    return X, y, groups, context.drop(columns="row_id"), summary


def main(argv: list[str] | None = None) -> int:
    enable_utf8_stdio()
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--manifests", default=str(MANIFEST_DIR))
    parser.add_argument("--processed", default=str(PROCESSED_ROOT))
    parser.add_argument("--inventory", default=str(INVENTORY_PATH))
    parser.add_argument("--output", default=str(OUTPUT_DIR))
    parser.add_argument(
        "--monitored-network",
        action="append",
        dest="networks",
        help=f"CIDR del perímetro (repetible). Por defecto {', '.join(DEFAULT_MONITORED_NETWORKS)}",
    )
    args = parser.parse_args(argv)
    perimeter = Perimeter.parse(args.networks or DEFAULT_MONITORED_NETWORKS)
    try:
        frame, summary = collect(args.manifests, args.processed, args.inventory, perimeter)
        final = write_artifact(
            frame,
            summary,
            args.output,
            manifest_dir=args.manifests,
            processed_root=args.processed,
            inventory_path=args.inventory,
        )
    except DatasetError as error:
        print(
            f"ERROR: {error}\nNo se ha publicado nada; el artefacto anterior sigue intacto.",
            file=sys.stderr,
        )
        return 1

    quality = final["quality"]
    print(f"Artefacto: {args.output}")
    print(
        f"  sesiones: {quality['units']['independent_sessions']}  "
        f"filas: {quality['units']['flow_rows']}  "
        f"X: ({quality['units']['flow_rows']}, {len(feature_schema.MODEL_FEATURES)})"
    )
    print(
        "  y: "
        + ", ".join(
            f"{k}={v['rows']} filas/{v['sessions']} sesiones"
            for k, v in quality["by_target"].items()
        )
    )
    print(f"  manifiestos: {final['selection']}")
    print(f"  perímetro: {perimeter.describe()}  dirección: {quality['direction']}")
    print(f"  duplicados: {final['duplicates']}")
    for warning in quality["warnings"]:
        print(f"  AVISO: {warning}")
    print(f"  content_fingerprint: {final['content_fingerprint']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
