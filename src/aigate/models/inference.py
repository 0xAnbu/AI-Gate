"""Contrato de inferencia de E5: carga verificada del bundle y score por flujo completado.

Uso desde la raíz del repositorio::

    python -m aigate.models.inference --input flows.tsv            # TSV con MODEL_FEATURES
    python -m aigate.models.inference --describe                    # versión, umbral, métricas

Una fila de entrada es un **flujo completado** de ``conn.log`` con sus ventanas
retrospectivas de 60 s (contrato E4, ``docs/FEATURES.md``). Por fila se devuelve:

* ``score``: ``predict_proba`` de la clase 1 del estimador, en ``[0, 1]``. Describe
  parecido con flujos de sesiones de agente de este experimento; **no** es una
  probabilidad calibrada ni identifica proceso, proveedor o autor;
* ``predicted_class``: 1 si ``score >= threshold`` (el empate es clase 1), si no 0;
* ``threshold``, ``model_version`` y ``contract_id``.

Errores, para que el consumidor decida (E5 no tiene efectos de red):

* :class:`ModelNotFoundError`: no hay bundle en la ruta (exit 2 en la CLI);
* :class:`IncompatibleModelError`: bundle no confiable, alterado, de otro contrato o
  de otro entorno de librerías (exit 3);
* :class:`InvalidInputError`: lote que no cumple el contrato de entrada (exit 4).

**Seguridad.** ``model.joblib`` es un pickle: deserializarlo ejecuta código. Solo
se cargan bundles locales propios (propietario = usuario actual, sin escritura de
grupo/otros, sin enlaces) cuyo hash, contrato y versiones cuadran **antes** de
deserializar. El hash comprueba integridad, no procedencia: no cargues bundles
recibidos de terceros.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import stat
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import joblib
import numpy as np
import pandas as pd
import scipy
import sklearn

from aigate.features import schema as feature_schema
from aigate.features.export import ARTIFACT_VERSION
from aigate.features.windows import WINDOW_SECONDS

BUNDLE_FORMAT: Final = 1
PRODUCER: Final = "aigate.models.train"
DEFAULT_BUNDLE: Final = Path("models/flow-classifier")
MODEL_FILE: Final = "model.joblib"
METADATA_FILE: Final = "metadata.json"
EVALUATION_FILE: Final = "evaluation.json"
SPLITS_FILE: Final = "splits.tsv"
BUNDLE_FILES: Final = frozenset({MODEL_FILE, METADATA_FILE, EVALUATION_FILE, SPLITS_FILE})
POSITIVE_CLASS: Final = 1
SELF_CHECK_TOLERANCE: Final = 1e-12
UNSET_POLICY: Final = "unset → 0 en duration, bytes y paquetes; registrado en unset_raw"
SCORE_SEMANTICS: Final = (
    "predict_proba de la clase 1 (AGENT_ASSOCIATED_SESSION heredada por flujo) del estimador; "
    "sin calibrar; mide parecido con flujos de sesiones de agente del experimento E3, no "
    "identifica proceso, proveedor ni autor; clase 1 si score >= threshold"
)
EXIT_NOT_FOUND, EXIT_INCOMPATIBLE, EXIT_INVALID_INPUT = 2, 3, 4

#: Filas sintéticas fijas: su score se guarda al entrenar y se recompara al cargar.
SELF_CHECK_ROWS: Final[tuple[dict[str, float | int], ...]] = (
    {
        "duration": 0.25,
        "orig_pkts": 12,
        "resp_pkts": 10,
        "orig_bytes": 1800,
        "resp_bytes": 5200,
        "bytes_ratio": 1800 / 7000,
        "packets_ratio": 12 / 22,
        "packets_per_second": 88.0,
        "flows_per_60s": 9,
        "unique_destinations_60s": 3,
        "unique_ports_60s": 2,
    },
    {
        "duration": 0.0,
        "orig_pkts": 1,
        "resp_pkts": 0,
        "orig_bytes": 0,
        "resp_bytes": 0,
        "bytes_ratio": 0.0,
        "packets_ratio": 1.0,
        "packets_per_second": 0.0,
        "flows_per_60s": 1,
        "unique_destinations_60s": 1,
        "unique_ports_60s": 1,
    },
    {
        "duration": 45.0,
        "orig_pkts": 300,
        "resp_pkts": 420,
        "orig_bytes": 90000,
        "resp_bytes": 300000,
        "bytes_ratio": 90000 / 390000,
        "packets_ratio": 300 / 720,
        "packets_per_second": 16.0,
        "flows_per_60s": 30,
        "unique_destinations_60s": 4,
        "unique_ports_60s": 3,
    },
)


class ModelError(Exception):
    """Base de los errores de inferencia."""


class ModelNotFoundError(ModelError):
    """No existe un bundle en la ruta indicada."""


class IncompatibleModelError(ModelError):
    """El bundle no es confiable, está alterado o no corresponde a este contrato/entorno."""


class InvalidInputError(ModelError, ValueError):
    """El lote de entrada no cumple el contrato de features."""


def _canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def sha256_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def input_contract() -> dict[str, Any]:
    """Lo que una fila debe cumplir para ser puntuable (independiente del entrenamiento)."""
    body = {
        "artifact_version": ARTIFACT_VERSION,
        "model_features": list(feature_schema.MODEL_FEATURES),
        "dtypes": dict(feature_schema.DTYPES),
        "window_seconds": WINDOW_SECONDS,
        "unset_policy": UNSET_POLICY,
        "row_unit": "flujo completado de conn.log con ventanas retrospectivas de su sesión",
    }
    return {**body, "contract_id": hashlib.sha256(_canonical(body)).hexdigest()[:16]}


def library_versions() -> dict[str, str]:
    return {
        "python": platform.python_version(),
        "scikit-learn": sklearn.__version__,
        "numpy": np.__version__,
        "pandas": pd.__version__,
        "scipy": scipy.__version__,
        "joblib": joblib.__version__,
    }


def _minor(version: str) -> str:
    return ".".join(version.split(".")[:2])


def _check_compatible_versions(recorded: dict[str, str]) -> None:
    current = library_versions()
    problems = []
    if recorded.get("scikit-learn") != current["scikit-learn"]:
        problems.append(f"scikit-learn {recorded.get('scikit-learn')} ≠ {current['scikit-learn']}")
    for name in ("python", "numpy"):
        if _minor(str(recorded.get(name))) != _minor(current[name]):
            problems.append(f"{name} {recorded.get(name)} ≠ {current[name]}")
    if problems:
        raise IncompatibleModelError(
            "Bundle entrenado con otro entorno (" + "; ".join(problems) + "). "
            "Reentrena en este entorno con: make train"
        )


def _check_trusted(path: Path) -> None:
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode):
        raise IncompatibleModelError(f"{path}: enlace simbólico; no se sigue")
    if info.st_uid != os.getuid():
        raise IncompatibleModelError(f"{path}: pertenece a otro usuario; bundle no confiable")
    if info.st_mode & (stat.S_IWGRP | stat.S_IWOTH):
        raise IncompatibleModelError(f"{path}: escribible por grupo u otros; bundle no confiable")


def self_check_frame() -> pd.DataFrame:
    frame = pd.DataFrame(list(SELF_CHECK_ROWS), columns=list(feature_schema.MODEL_FEATURES))
    return frame.astype(feature_schema.DTYPES)


def estimator_scores(estimator: Any, frame: pd.DataFrame) -> np.ndarray:
    classes = list(estimator.classes_)
    return estimator.predict_proba(frame)[:, classes.index(POSITIVE_CLASS)]


@dataclass(frozen=True)
class Bundle:
    path: Path
    estimator: Any
    threshold: float
    metadata: dict[str, Any]

    @property
    def model_version(self) -> str:
        return str(self.metadata["model_version"])

    @property
    def contract_id(self) -> str:
        return str(self.metadata["input_contract"]["contract_id"])


def load_bundle(path: str | Path = DEFAULT_BUNDLE) -> Bundle:
    """Verify trust, contract, versions and hashes, and only then deserialize.

    Raises:
        ModelNotFoundError: no existe la ruta.
        IncompatibleModelError: cualquier otra discrepancia.
    """
    directory = Path(path)
    if not directory.exists() and not directory.is_symlink():
        raise ModelNotFoundError(f"No hay modelo en {directory}. Entrena con: make train")
    _check_trusted(directory)
    if not directory.is_dir():
        raise IncompatibleModelError(f"{directory}: no es un directorio de bundle")
    entries = {entry.name: entry for entry in directory.iterdir()}
    if set(entries) != BUNDLE_FILES:
        raise IncompatibleModelError(
            f"{directory}: ficheros {sorted(entries)}; se esperaban {sorted(BUNDLE_FILES)}"
        )
    for entry in entries.values():
        _check_trusted(entry)
        if not entry.is_file():
            raise IncompatibleModelError(f"{entry}: no es un fichero regular")
    try:
        metadata = json.loads((directory / METADATA_FILE).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError) as error:
        raise IncompatibleModelError(f"{directory}: metadata.json ilegible: {error}") from error
    if not isinstance(metadata, dict):
        raise IncompatibleModelError(f"{directory}: metadata.json no es un objeto")
    if metadata.get("bundle_format") != BUNDLE_FORMAT or metadata.get("producer") != PRODUCER:
        raise IncompatibleModelError(f"{directory}: formato o productor de bundle desconocido")
    if metadata.get("input_contract") != input_contract():
        raise IncompatibleModelError(
            f"{directory}: contrato de entrada distinto del código actual "
            f"({(metadata.get('input_contract') or {}).get('contract_id')} ≠ "
            f"{input_contract()['contract_id']}). Reentrena con: make train"
        )
    _check_compatible_versions(metadata.get("libraries") or {})
    files = metadata.get("files") or {}
    if set(files) != BUNDLE_FILES - {METADATA_FILE}:
        raise IncompatibleModelError(f"{directory}: lista de huellas incompleta")
    for name, digest in files.items():
        if sha256_file(directory / name) != digest:
            raise IncompatibleModelError(f"{directory}: {name} no coincide con su huella")
    if metadata.get("model_version") != files[MODEL_FILE][:16]:
        raise IncompatibleModelError(f"{directory}: model_version no corresponde a model.joblib")

    payload = joblib.load(directory / MODEL_FILE)
    if not isinstance(payload, dict) or set(payload) != {"estimator", "threshold", "contract_id"}:
        raise IncompatibleModelError(f"{directory}: contenido de model.joblib inesperado")
    estimator, threshold = payload["estimator"], payload["threshold"]
    if (
        threshold != metadata.get("threshold")
        or payload["contract_id"] != input_contract()["contract_id"]
    ):
        raise IncompatibleModelError(f"{directory}: umbral o contrato distinto entre ficheros")
    if not (isinstance(threshold, float) and 0.0 <= threshold <= 1.0):
        raise IncompatibleModelError(f"{directory}: umbral inválido {threshold!r}")
    if not hasattr(estimator, "predict_proba") or set(getattr(estimator, "classes_", ())) != {
        0,
        1,
    }:
        raise IncompatibleModelError(f"{directory}: el estimador no es un clasificador binario 0/1")
    names = getattr(estimator, "feature_names_in_", None)
    if names is None or tuple(names) != feature_schema.MODEL_FEATURES:
        raise IncompatibleModelError(f"{directory}: el estimador se ajustó con otras columnas")
    expected = np.asarray((metadata.get("self_check") or {}).get("scores", []), dtype="float64")
    actual = estimator_scores(estimator, self_check_frame())
    if expected.shape != actual.shape or not np.allclose(
        actual, expected, rtol=0.0, atol=SELF_CHECK_TOLERANCE
    ):
        raise IncompatibleModelError(
            f"{directory}: la autocomprobación no reproduce los scores de entrenamiento"
        )
    return Bundle(directory, estimator, threshold, metadata)


def _bad_rows(mask: pd.Series) -> str:
    rows = list(np.flatnonzero(mask.to_numpy()))
    return ", ".join(str(r) for r in rows[:5]) + (" …" if len(rows) > 5 else "")


def validate_features(frame: pd.DataFrame) -> pd.DataFrame:
    """Return a typed copy that satisfies the input contract, or raise.

    Nada se corrige en silencio: columnas ausentes, extra, duplicadas o
    desordenadas, tipos no numéricos (o decimales en una columna entera), NaN,
    infinito, negativos, ratios fuera de ``[0, 1]`` y ventanas incoherentes se
    rechazan. Solo se ensancha un entero a ``float64`` en columnas reales.

    Raises:
        InvalidInputError: con columna y posiciones de fila (desde 0).
    """
    if not isinstance(frame, pd.DataFrame):
        raise InvalidInputError("La entrada debe ser un DataFrame con MODEL_FEATURES")
    columns = [str(c) for c in frame.columns]
    expected = list(feature_schema.MODEL_FEATURES)
    duplicated = sorted({c for c in columns if columns.count(c) > 1})
    if duplicated:
        raise InvalidInputError(f"Columnas duplicadas: {duplicated}")
    if columns != expected:
        missing = [c for c in expected if c not in columns]
        extra = [c for c in columns if c not in expected]
        if missing or extra:
            raise InvalidInputError(f"Columnas ausentes {missing}; columnas no admitidas {extra}")
        raise InvalidInputError(f"Columnas desordenadas: se esperaba el orden {expected}")
    typed = {}
    for name, dtype in feature_schema.DTYPES.items():
        column = frame[name]
        kind = column.dtype.kind
        if dtype == "int64" and kind not in "iu":
            raise InvalidInputError(f"{name}: tipo {column.dtype}; se esperaba entero")
        if dtype == "float64" and kind not in "fiu":
            raise InvalidInputError(f"{name}: tipo {column.dtype}; se esperaba numérico")
        if kind == "f" and not np.isfinite(column.to_numpy()).all():
            raise InvalidInputError(
                f"{name}: NaN o infinito en filas {_bad_rows(~np.isfinite(column))}"
            )
        typed[name] = column.astype(dtype)
    out = pd.DataFrame(typed, index=frame.index)
    for name in expected:
        if (out[name] < 0).any():
            raise InvalidInputError(
                f"{name}: valores negativos en filas {_bad_rows(out[name] < 0)}"
            )
    for name in ("bytes_ratio", "packets_ratio"):
        if (out[name] > 1).any():
            raise InvalidInputError(f"{name}: valores > 1 en filas {_bad_rows(out[name] > 1)}")
    flows = out["flows_per_60s"]
    if (flows < 1).any():
        raise InvalidInputError(f"flows_per_60s < 1 en filas {_bad_rows(flows < 1)}")
    for name in ("unique_destinations_60s", "unique_ports_60s"):
        bad = (out[name] < 1) | (out[name] > flows)
        if bad.any():
            raise InvalidInputError(f"{name} fuera de [1, flows_per_60s] en filas {_bad_rows(bad)}")
    return out


def predict(bundle: Bundle, frame: pd.DataFrame) -> pd.DataFrame:
    """Score and class per row, in input order and with the input index."""
    features = validate_features(frame)
    if features.empty:
        scores = np.empty(0)
    else:
        scores = estimator_scores(bundle.estimator, features)
    if not (np.isfinite(scores).all() and ((scores >= 0) & (scores <= 1)).all()):
        raise ModelError("El estimador produjo scores fuera de [0, 1]")
    return pd.DataFrame(
        {
            "score": scores,
            "predicted_class": (scores >= bundle.threshold).astype("int64"),
            "threshold": bundle.threshold,
            "model_version": bundle.model_version,
            "contract_id": bundle.contract_id,
        },
        index=frame.index,
    )


def describe(bundle: Bundle) -> dict[str, Any]:
    evaluation = json.loads((bundle.path / EVALUATION_FILE).read_text(encoding="utf-8"))
    selected = evaluation["test"]["selected"]
    return {
        "model_version": bundle.model_version,
        "contract_id": bundle.contract_id,
        "estimator": bundle.metadata["estimator"],
        "weighting": bundle.metadata["weighting"],
        "threshold": bundle.threshold,
        "score_semantics": bundle.metadata["score_semantics"],
        "training": bundle.metadata["training"],
        "test_flow": {k: selected["flow"][k] for k in ("tn", "fp", "fn", "tp", "fpr", "fnr")},
        "test_session_weighted_f1": selected["session_weighted"]["f1"],
        "test_support": selected["support"],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--bundle", default=str(DEFAULT_BUNDLE))
    parser.add_argument("--input", help="TSV con cabecera = MODEL_FEATURES ('-' = stdin)")
    parser.add_argument("--output", default="-", help="TSV de salida ('-' = stdout)")
    parser.add_argument("--describe", action="store_true", help="Resumen del modelo cargado")
    args = parser.parse_args(argv)
    if not args.describe and not args.input:
        parser.error("indica --input o --describe")
    try:
        bundle = load_bundle(args.bundle)
        if args.describe:
            print(json.dumps(describe(bundle), indent=2, ensure_ascii=False))
            return 0
        source = sys.stdin if args.input == "-" else args.input
        try:
            frame = pd.read_csv(source, sep="\t")
        except (OSError, ValueError) as error:
            raise InvalidInputError(f"No se puede leer la entrada: {error}") from error
        result = predict(bundle, frame)
    except ModelNotFoundError as error:
        print(f"ERROR (modelo ausente): {error}", file=sys.stderr)
        return EXIT_NOT_FOUND
    except IncompatibleModelError as error:
        print(f"ERROR (modelo incompatible): {error}", file=sys.stderr)
        return EXIT_INCOMPATIBLE
    except InvalidInputError as error:
        print(f"ERROR (entrada inválida): {error}", file=sys.stderr)
        return EXIT_INVALID_INPUT
    result.insert(0, "row", np.arange(len(result), dtype="int64"))
    text = result.to_csv(sep="\t", index=False, lineterminator="\n")
    if args.output == "-":
        sys.stdout.write(text)
    else:
        Path(args.output).write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
