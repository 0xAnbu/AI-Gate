"""Clasificador ML: CLI pública de entrenamiento e inferencia, bundle, entradas inválidas y
recuperación.

El entrenamiento de la CLI usa el protocolo por defecto sobre un corpus sintético
pequeño; la inferencia se ejecuta en procesos nuevos.
"""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from aigate.features import schema as feature_schema
from aigate.models import evaluation as ev
from aigate.models import inference as inf
from aigate.models import train as tr
from aigate.platform import WINDOWS
from tests.unit.model_fixtures import make_corpus, write_frame_artifact

ROOT = Path(__file__).resolve().parents[2]
FEATURES = list(feature_schema.MODEL_FEATURES)
TOLERANCE = 1e-12
FAST = ev.Protocol(rf_trees=20, permutation_repeats=2)


def _cli(module: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", module, *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONPATH": str(ROOT / "src") + os.pathsep + str(ROOT)},
    )


@pytest.fixture(scope="module")
def trained(tmp_path_factory):
    root = tmp_path_factory.mktemp("cli")
    paths = make_corpus(root, repetitions=1)
    bundle = root / "models" / "flow-classifier"
    result = _cli(
        "aigate.models.train",
        "--features",
        str(paths["features"]),
        "--processed",
        str(paths["processed"]),
        "--manifests",
        str(paths["manifests"]),
        "--output",
        str(bundle),
    )
    assert result.returncode == 0, result.stderr
    assert "Seleccionado ANTES de abrir el test" in result.stdout
    return {**paths, "bundle": bundle, "root": root}


def _batch(frame: pd.DataFrame) -> pd.DataFrame:
    rows = frame.loc[:, FEATURES].iloc[[0, 7, 3, 12, 5]].reset_index(drop=True)
    new = pd.DataFrame([inf.SELF_CHECK_ROWS[0]], columns=FEATURES).astype(feature_schema.DTYPES)
    return pd.concat([rows, new], ignore_index=True)


def test_new_process_reproduces_scores_classes_and_order(trained, tmp_path) -> None:
    batch = _batch(trained["frame"])
    source = tmp_path / "flows.tsv"
    batch.to_csv(source, sep="\t", index=False)

    result = _cli(
        "aigate.models.inference", "--bundle", str(trained["bundle"]), "--input", str(source)
    )

    assert result.returncode == 0, result.stderr
    cli = pd.read_csv(io.StringIO(result.stdout), sep="\t")
    expected = inf.predict(inf.load_bundle(trained["bundle"]), batch)
    assert list(cli["row"]) == list(range(len(batch)))
    np.testing.assert_allclose(cli["score"], expected["score"], rtol=0, atol=TOLERANCE)
    assert list(cli["predicted_class"]) == list(expected["predicted_class"])
    assert ((cli["score"] >= cli["threshold"]) == (cli["predicted_class"] == 1)).all()
    assert cli["score"].between(0, 1).all()
    assert cli["model_version"].nunique() == 1


def test_describe_reports_version_threshold_and_test_counts(trained) -> None:
    result = _cli("aigate.models.inference", "--bundle", str(trained["bundle"]), "--describe")
    assert result.returncode == 0, result.stderr
    described = json.loads(result.stdout)
    assert 0 <= described["threshold"] <= 1
    assert set(described["test_flow"]) == {"tn", "fp", "fn", "tp", "fpr", "fnr"}


def _variants(batch: pd.DataFrame) -> dict[str, pd.DataFrame]:
    swapped = batch[[FEATURES[1], FEATURES[0], *FEATURES[2:]]]
    extra = batch.assign(uid="C1")
    nan = batch.copy()
    nan.loc[1, "bytes_ratio"] = np.nan
    infinite = batch.copy()
    infinite.loc[2, "packets_per_second"] = np.inf
    negative = batch.copy()
    negative.loc[0, "orig_bytes"] = -1
    ratio = batch.copy()
    ratio.loc[0, "packets_ratio"] = 1.5
    decimal = batch.copy()
    decimal["orig_pkts"] = decimal["orig_pkts"].astype("float64") + 0.5
    text = batch.copy()
    text["duration"] = text["duration"].astype(object)
    text.loc[0, "duration"] = "abc"
    duplicated = pd.concat([batch, batch[["duration"]]], axis=1)
    missing = batch.drop(columns="unique_ports_60s")
    window = batch.copy()
    window.loc[0, "unique_destinations_60s"] = window.loc[0, "flows_per_60s"] + 1
    return {
        "columna intercambiada": swapped,
        "columna cruda extra": extra,
        "NaN": nan,
        "infinito": infinite,
        "negativo": negative,
        "ratio > 1": ratio,
        "decimal en entero": decimal,
        "texto": text,
        "duplicada": duplicated,
        "ausente": missing,
        "ventana incoherente": window,
    }


def test_invalid_batches_fail_before_predicting(trained, tmp_path, monkeypatch) -> None:
    bundle = inf.load_bundle(trained["bundle"])
    batch = _batch(trained["frame"])

    def forbidden(*_args, **_kwargs):
        raise AssertionError("no debe llegar a predecir")

    monkeypatch.setattr(inf, "estimator_scores", forbidden)
    for name, variant in _variants(batch).items():
        with pytest.raises(inf.InvalidInputError):
            inf.predict(bundle, variant)
        if name == "duplicada":
            continue  # un TSV no puede expresar dos columnas con el mismo nombre
        path = tmp_path / "bad.tsv"
        variant.to_csv(path, sep="\t", index=False)
        result = _cli(
            "aigate.models.inference", "--bundle", str(trained["bundle"]), "--input", str(path)
        )
        assert result.returncode == inf.EXIT_INVALID_INPUT, (name, result.stderr)


def _copy(trained, tmp_path) -> Path:
    target = tmp_path / "bundle"
    shutil.copytree(trained["bundle"], target)
    return target


def test_corrupt_bundle_is_rejected_before_deserializing(trained, tmp_path, monkeypatch) -> None:
    bundle = _copy(trained, tmp_path)
    data = bytearray((bundle / inf.MODEL_FILE).read_bytes())
    data[len(data) // 2] ^= 0xFF
    (bundle / inf.MODEL_FILE).write_bytes(bytes(data))

    def forbidden(*_args, **_kwargs):
        raise AssertionError("joblib.load no debe ejecutarse sobre un bundle alterado")

    monkeypatch.setattr(inf.joblib, "load", forbidden)
    with pytest.raises(inf.IncompatibleModelError, match="huella"):
        inf.load_bundle(bundle)
    result = _cli("aigate.models.inference", "--bundle", str(bundle), "--describe")
    assert result.returncode == inf.EXIT_INCOMPATIBLE


@pytest.mark.parametrize(
    "mutation",
    ["threshold", "contract", "sklearn", "group_writable", "extra_file"],
)
def test_incompatible_or_untrusted_bundles(trained, tmp_path, mutation) -> None:
    bundle = _copy(trained, tmp_path)
    metadata_path = bundle / inf.METADATA_FILE
    metadata = json.loads(metadata_path.read_text())
    if mutation == "threshold":
        metadata["threshold"] = 0.01
    elif mutation == "contract":
        metadata["input_contract"]["window_seconds"] = 30
    elif mutation == "sklearn":
        metadata["libraries"]["scikit-learn"] = "0.0.1"
    elif mutation == "group_writable":
        os.chmod(bundle / inf.MODEL_FILE, 0o664)
    elif mutation == "extra_file":
        (bundle / "notes.txt").write_text("x")
    metadata_path.write_text(json.dumps(metadata))
    with pytest.raises(inf.IncompatibleModelError):
        inf.load_bundle(bundle)


def test_missing_bundle_is_distinguished(tmp_path) -> None:
    with pytest.raises(inf.ModelNotFoundError):
        inf.load_bundle(tmp_path / "nothing")
    result = _cli("aigate.models.inference", "--bundle", str(tmp_path / "nothing"), "--describe")
    assert result.returncode == inf.EXIT_NOT_FOUND and "make train" in result.stderr


def test_failed_publication_keeps_previous_bundle(trained, tmp_path) -> None:
    bundle = _copy(trained, tmp_path)
    previous = inf.load_bundle(bundle).model_version
    loaded = inf.load_bundle(bundle)

    def failing_validation(path):
        raise inf.IncompatibleModelError("validación simulada fallida")

    report = json.loads((bundle / inf.EVALUATION_FILE).read_text())
    with pytest.raises(inf.IncompatibleModelError):
        tr.publish_bundle(
            loaded.estimator, 0.9, report, b"x\n", bundle, validate=failing_validation
        )
    assert inf.load_bundle(bundle).model_version == previous
    assert sorted(p.name for p in tmp_path.iterdir()) == ["bundle"]


def test_foreign_destination_is_refused(trained, tmp_path) -> None:
    loaded = inf.load_bundle(trained["bundle"])
    report = json.loads((trained["bundle"] / inf.EVALUATION_FILE).read_text())
    foreign = tmp_path / "foreign"
    foreign.mkdir()
    (foreign / "keep.txt").write_text("ajeno")
    with pytest.raises(tr.UnsafeBundleDestinationError):
        tr.publish_bundle(loaded.estimator, loaded.threshold, report, b"x\n", foreign)
    assert (foreign / "keep.txt").read_text() == "ajeno"


def test_changing_test_data_after_freezing_does_not_change_selection(tmp_path) -> None:
    paths = make_corpus(tmp_path / "a", repetitions=1)
    estimator, threshold, report, splits = tr.train(
        paths["features"], paths["processed"], paths["manifests"], protocol=FAST, log=lambda _: None
    )
    splits_path = tmp_path / "splits.tsv"
    splits_path.write_bytes(splits)
    assignment = pd.read_csv(splits_path, sep="\t").set_index("session_id")["split"]

    frame = paths["frame"].copy()
    test_rows = frame["session_id"].astype(str).map(assignment).to_numpy() == "test"
    frame.loc[test_rows, "orig_bytes"] = frame.loc[test_rows, "orig_bytes"] * 50 + 7
    frame.loc[test_rows, "resp_bytes"] = 1
    frame.loc[test_rows, "bytes_ratio"] = frame.loc[test_rows, "orig_bytes"] / (
        frame.loc[test_rows, "orig_bytes"] + 1
    )
    flipped = frame.loc[test_rows & (frame["target"] == 1), "session_id"].iloc[0]
    frame.loc[frame["session_id"] == flipped, ["label", "target", "provider", "route"]] = [
        "HUMAN_REFERENCE",
        0,
        "",
        "",
    ]
    changed = write_frame_artifact(tmp_path / "b", frame)

    estimator_b, threshold_b, report_b, splits_b = tr.train(
        changed,
        paths["processed"],
        paths["manifests"],
        splits_path=splits_path,
        protocol=FAST,
        log=lambda _: None,
    )

    assert splits_b == splits
    assert report_b["selection"]["key"] == report["selection"]["key"]
    assert threshold_b == threshold
    for before, after in zip(
        report["development"]["candidates"], report_b["development"]["candidates"], strict=True
    ):
        assert before["dev_metrics"] == after["dev_metrics"]
    reference = inf.self_check_frame()
    np.testing.assert_array_equal(
        inf.estimator_scores(estimator, reference), inf.estimator_scores(estimator_b, reference)
    )
    assert report_b["test"]["selected"] != report["test"]["selected"]


def test_default_model_bundle_is_versioned_and_other_products_are_ignored() -> None:
    """El bundle por defecto viaja en el repositorio; el resto de artefactos, no.

    El clasificador entrenado es el modelo por defecto del proyecto: una instalación limpia tiene
    que poder usarlo sin entrenar ni configurar nada. Los reentrenamientos y el corpus siguen fuera
    del historial.
    """
    shipped = [
        "models/flow-classifier/model.joblib",
        "models/flow-classifier/metadata.json",
        "models/flow-classifier/evaluation.json",
        "models/flow-classifier/splits.tsv",
    ]
    private = [
        "data/processed/features/features.tsv",
        "models/work-in-progress/model.joblib",
    ]
    for path in shipped:
        assert (ROOT / path).is_file(), f"falta el bundle versionado: {path}"
    ignored = subprocess.run(
        ["git", "-C", str(ROOT), "check-ignore", "--no-index", *private],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    published = subprocess.run(
        ["git", "-C", str(ROOT), "check-ignore", "--no-index", *shipped],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if ignored.returncode == 128 or published.returncode == 128:
        pytest.skip("sin repositorio git")
    assert sorted(ignored.stdout.split()) == sorted(private)
    assert published.stdout.split() == []


def test_default_model_bundle_loads_without_training() -> None:
    """Carga verificada y score real del bundle publicado, sin corpus ni `make train`."""
    if WINDOWS:  # pragma: no cover - solo en Windows
        # En Linux el checkout basta: git deja el fichero sin escritura de grupo ni otros, que es
        # lo que exige el contrato de confianza. En Windows el ACL heredado de `D:\a\...` concede
        # escritura a «usuarios autenticados» y el motor rechaza el bundle a propósito; endurecerlo
        # es un paso de instalación, no del árbol de trabajo.
        pytest.skip("el contrato de confianza exige un ACL endurecido, que el checkout no trae")
    bundle = inf.load_bundle(ROOT / "models" / "flow-classifier")
    assert bundle.threshold == pytest.approx(0.5)
    assert bundle.contract_id == inf.input_contract()["contract_id"]
    recorded = np.asarray(bundle.metadata["self_check"]["scores"], dtype="float64")
    scores = inf.estimator_scores(bundle.estimator, inf.self_check_frame())
    # Las filas de autocomprobación se puntúan igual que cuando se entrenó: el bundle no se ha
    # alterado y el entorno de librerías es el que declara.
    assert np.allclose(scores, recorded, rtol=0.0, atol=inf.SELF_CHECK_TOLERANCE)
