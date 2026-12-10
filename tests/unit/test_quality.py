"""QA del artefacto de features: duplicados por tipo y rangos sobre la tabla construida."""

from __future__ import annotations

import numpy as np

from aigate.features import schema as feature_schema
from aigate.features.dataset import build_frame, load_inventory
from aigate.features.direction import DEFAULT_MONITORED_NETWORKS, Perimeter
from aigate.features.quality import check_ranges, duplicate_report, load_manifests
from tests.unit.test_export import make_lab


def lab_frame(tmp_path):
    processed, manifests, inventory = make_lab(tmp_path)
    perimeter = Perimeter.parse(DEFAULT_MONITORED_NETWORKS)
    frame = build_frame(load_inventory(inventory), processed, 60, perimeter)
    return frame, load_manifests(manifests)


def test_clean_lab_has_no_blocking_duplicates_or_ranges(tmp_path) -> None:
    frame, manifests = lab_frame(tmp_path)

    report, problems = duplicate_report(frame, manifests)

    assert problems == [] and check_ranges(frame) == []
    assert report["repeated_flow_uid_rows"] == 0
    assert report["sessions_sharing_capture"] == {"pcap_sha256": 0, "conn_log_sha256": 0}


def test_repeated_uid_inside_a_session_is_blocking(tmp_path) -> None:
    frame, manifests = lab_frame(tmp_path)
    frame.loc[1, "uid"] = frame.loc[0, "uid"]

    report, problems = duplicate_report(frame, manifests)

    assert report["repeated_flow_uid_rows"] == 2
    assert any("uid repetido" in problem for problem in problems)


def test_identical_x_across_classes_is_counted_not_blocking(tmp_path) -> None:
    frame, manifests = lab_frame(tmp_path)
    # El control D1 recibe exactamente el vector del flujo C100 del agente.
    features = list(feature_schema.MODEL_FEATURES)
    frame.loc[3, features] = frame.loc[1, features].to_numpy()

    report, problems = duplicate_report(frame, manifests)

    assert problems == []
    assert report["identical_x_rows"]["vectors_across_classes"] == 1
    assert report["identical_x_rows"]["rows_in_vectors_across_classes"] == 2


def test_ranges_reject_non_finite_negative_and_ratio_above_one(tmp_path) -> None:
    frame, _ = lab_frame(tmp_path)
    frame["duration"] = frame["duration"].astype("float64")
    frame.loc[0, "duration"] = np.inf
    frame.loc[1, "bytes_ratio"] = 1.5
    frame.loc[2, "orig_bytes"] = -1

    problems = check_ranges(frame)

    assert "duration: valores nulos o no finitos" in problems
    assert "bytes_ratio: valores mayores que 1" in problems
    assert "orig_bytes: valores negativos" in problems
