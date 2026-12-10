"""Clasificador ML: partición por sesión, ajustes fuera de fold, pesos y métricas (fixtures
sintéticos)."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from aigate.features.export import load_artifact
from aigate.models import evaluation as ev
from tests.unit.model_fixtures import make_corpus

FAST = ev.Protocol(rf_trees=20, permutation_repeats=2)


@pytest.fixture(scope="module")
def corpus(tmp_path_factory):
    root = tmp_path_factory.mktemp("corpus")
    paths = make_corpus(root)
    X, y, groups, context, _ = load_artifact(paths["features"])
    return X, y, groups, context


def test_assignment_is_session_level_disjoint_stratified_and_frozen(corpus) -> None:
    _, y, groups, context = corpus
    sessions = ev.session_table(y, groups, context)

    first = ev.assign_splits(sessions, FAST)
    second = ev.assign_splits(sessions, FAST)

    pd.testing.assert_frame_equal(first, second)
    assert set(first.index) == set(sessions.index) and not first.index.duplicated().any()
    for target in (0, 1):
        members = sessions["target"] == target
        expected = int(np.floor(members.sum() * FAST.test_fraction + 0.5))
        assert (first.loc[members, "split"] == "test").sum() == expected
    dev = first[first["split"] == "dev"].join(sessions)
    assert set(dev["fold"]) == set(range(FAST.dev_folds))
    for _, part in dev.groupby("fold"):
        assert set(part["target"]) == {0, 1}
    # La condición de una sola sesión (N-01) aparece en un único conjunto.
    n01 = sessions.index[sessions["scenario"] == "N-01"]
    assert len(n01) == 1 and first.loc[n01[0], "split"] in {"dev", "test"}


def test_reused_assignment_is_validated(tmp_path, corpus) -> None:
    _, y, groups, context = corpus
    sessions = ev.session_table(y, groups, context)
    assignment = ev.assign_splits(sessions, FAST)
    path = tmp_path / "splits.tsv"
    path.write_bytes(ev.assignment_tsv(assignment))
    pd.testing.assert_frame_equal(
        ev.read_assignment(path, sessions, FAST).sort_index(),
        assignment.sort_index(),
        check_names=False,
    )
    lines = path.read_text().splitlines()
    path.write_text("\n".join(lines[:-1]) + "\n")  # una sesión sin asignar
    with pytest.raises(ev.ProtocolError, match="no cubre"):
        ev.read_assignment(path, sessions, FAST)


def test_out_of_fold_scores_every_dev_row_once_without_session_leakage(corpus) -> None:
    X, y, groups, context = corpus
    sessions = ev.session_table(y, groups, context)
    assignment = ev.assign_splits(sessions, FAST)
    g = groups.astype(str).to_numpy(dtype=object)
    dev = pd.Series(g).map(assignment["split"]).to_numpy() == "dev"
    folds = pd.Series(g[dev]).map(assignment["fold"]).to_numpy()
    Xd, yd, gd = X[dev].reset_index(drop=True), y.to_numpy()[dev], g[dev]

    scores, audits, models = ev.out_of_fold(
        "logistic_regression", "uniform", Xd, yd, gd, folds, FAST
    )

    assert np.isfinite(scores).all() and len(scores) == len(Xd)
    assert sum(a.eval_rows for a in audits) == len(Xd)
    for audit, model in zip(audits, models, strict=True):
        assert not audit.fit_sessions & audit.eval_sessions
        assert audit.fit_sessions | audit.eval_sessions == set(gd)
        # El escalado se ajustó solo con las filas de entrenamiento de su fold.
        assert model.named_steps["scale"].n_samples_seen_ == audit.fit_rows
    assert set().union(*(a.eval_sessions for a in audits)) == set(gd)
    assert not set(gd) & set(g[~dev])


def test_injected_session_overlap_fails(corpus) -> None:
    X, y, groups, _ = corpus
    g = groups.astype(str).to_numpy(dtype=object)
    folds = pd.Series(g).map({sid: i % 3 for i, sid in enumerate(sorted(set(g)))}).to_numpy()
    folds = folds.copy()
    leaked = g[0]
    rows = np.flatnonzero(g == leaked)
    folds[rows[0]] = (folds[rows[0]] + 1) % 3  # una sesión partida entre dos folds

    with pytest.raises(ev.ProtocolError, match="Sesiones compartidas"):
        ev.out_of_fold("prior", "uniform", X, y.to_numpy(), g, folds, FAST)


def test_validate_training_input_rejects_misaligned_or_inconsistent(corpus) -> None:
    X, y, groups, context = corpus
    ev.validate_training_input(X, y, groups, context)
    bad_target = context.copy()
    bad_target.loc[0, "target"] = 1 - bad_target.loc[0, "target"]
    with pytest.raises(ev.ProtocolError, match="context.target"):
        ev.validate_training_input(X, y, groups, bad_target)
    bad_x = X.copy()
    bad_x.loc[3, "duration"] = np.inf
    with pytest.raises(ev.ProtocolError, match="no finitos"):
        ev.validate_training_input(bad_x, y, groups, context)
    with pytest.raises(ev.ProtocolError, match="alineado"):
        ev.validate_training_input(X, y.iloc[::-1], groups, context)


def test_weights_normalisation() -> None:
    groups = np.array(["a", "a", "a", "b"], dtype=object)
    session = ev.training_weights(groups, "session")
    assert session.mean() == pytest.approx(1.0)
    assert session[:3].sum() == pytest.approx(session[3])
    contribution = ev.session_contribution(groups)
    assert contribution[:3].sum() == pytest.approx(1.0) and contribution[3] == 1.0
    assert (ev.training_weights(groups, "uniform") == 1).all()


def test_metrics_miniature_by_hand() -> None:
    # s1 positiva (3 flujos), s2 positiva (1), s3 negativa (2). 0.5 es empate → clase 1.
    y = [1, 1, 1, 1, 0, 0]
    scores = [0.9, 0.5, 0.2, 0.4, 0.5, 0.1]
    groups = ["s1", "s1", "s1", "s2", "s3", "s3"]

    metrics = ev.binary_metrics(y, scores, 0.5, groups)

    flow, weighted = metrics["flow"], metrics["session_weighted"]
    assert (flow["tn"], flow["fp"], flow["fn"], flow["tp"]) == (1, 1, 2, 2)
    assert flow["precision"] == pytest.approx(2 / 3)
    assert flow["recall"] == pytest.approx(0.5)
    assert flow["f1"] == pytest.approx(4 / 7)
    assert flow["fpr"] == pytest.approx(0.5) and flow["fnr"] == pytest.approx(0.5)
    assert weighted["tp"] == pytest.approx(2 / 3) and weighted["fn"] == pytest.approx(4 / 3)
    assert weighted["fp"] == pytest.approx(0.5) and weighted["tn"] == pytest.approx(0.5)
    assert weighted["precision"] == pytest.approx(4 / 7)
    assert weighted["recall"] == pytest.approx(1 / 3)
    assert weighted["f1"] == pytest.approx(8 / 19)
    assert weighted["fnr"] == pytest.approx(2 / 3)
    assert metrics["support"]["sessions"] == 3 and metrics["support"]["negative_flows"] == 2


def test_single_class_condition_reports_undefined_metrics() -> None:
    metrics = ev.binary_metrics([0, 0, 0], [0.1, 0.2, 0.3], 0.5, ["n1", "n1", "n2"])
    flow = metrics["flow"]
    assert flow["fpr"] == 0.0
    for name in ("precision", "recall", "fnr", "roc_auc", "average_precision"):
        assert flow[name] is None and name in flow["undefined"]


def test_threshold_rule_prefers_lower_fpr_then_closest_to_reference() -> None:
    protocol = ev.Protocol(threshold_grid=(0.3, 0.4, 0.7))
    y = np.array([1, 1, 0, 0])
    groups = np.array(["a", "b", "c", "d"], dtype=object)
    scores = np.array([0.9, 0.8, 0.35, 0.2])
    # 0.3 → FP en c; 0.4 y 0.7 → F1 = 1 y FPR = 0: gana el más cercano a 0.5.
    threshold, metrics = ev.choose_threshold(y, scores, groups, protocol)
    assert threshold == 0.4 and metrics["session_weighted"]["f1"] == 1.0


def test_condition_report_and_error_concentration() -> None:
    y = np.array([1, 1, 0, 0, 0])
    scores = np.array([0.9, 0.1, 0.8, 0.7, 0.1])
    groups = np.array(["p", "p", "n1", "n1", "n2"], dtype=object)
    context = pd.DataFrame(
        {
            "label": ["AGENT", "AGENT", "HUMAN_REFERENCE", "HUMAN_REFERENCE", "BACKGROUND_NOISE"],
            "scenario": ["F1", "F1", "N-05", "N-05", "N-01"],
            "provider": ["openai", "openai", "", "", ""],
            "route": ["direct_provider_api"] * 2 + [""] * 3,
        }
    )
    report = ev.condition_report(y, scores, 0.5, groups, context)
    assert report["negatives_by_condition"]["N-05"]["errors"] == 2
    assert report["negatives_by_condition"]["N-01"]["errors"] == 0
    assert report["positives_by_provider"]["openai"]["error_rate"] == 0.5
    concentration = ev.error_concentration(y, scores, 0.5, groups)
    assert concentration["total_errors"] == 3 and concentration["sessions_with_errors"] == 2
    assert concentration["top_sessions"][0]["session_id"] == "n1"


def test_cross_fold_shared_mask_flags_only_vectors_seen_in_other_folds() -> None:
    X = pd.DataFrame([[1.0, 2], [1.0, 2], [3.0, 4], [3.0, 4], [5.0, 6]], columns=["a", "b"])
    folds = np.array([0, 1, 0, 0, 1])
    # [1,2] cruza folds; [3,4] se repite solo dentro del fold 0; [5,6] es único.
    assert list(ev.cross_fold_shared_mask(X, folds)) == [True, True, False, False, False]


def test_protocol_records_exact_hyperparameters() -> None:
    estimators = FAST.describe()["estimators"]
    rf = estimators["random_forest"]
    assert rf["class"] == "RandomForestClassifier"
    assert rf["params"]["n_estimators"] == FAST.rf_trees
    assert rf["params"]["max_depth"] == FAST.rf_max_depth
    assert rf["params"]["random_state"] == FAST.seed
    lr = estimators["logistic_regression"]["params"]
    assert lr["clf__C"] == FAST.lr_c and lr["clf__max_iter"] == 5000
    assert "log1p" in lr["log1p__func"]
    assert estimators["prior"]["params"]["strategy"] == "prior"
