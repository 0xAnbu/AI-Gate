"""Clasificador ML: D-036 (flujos de enlace) y proveedor no visto, con fixtures sintéticos."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from aigate.features.export import load_artifact
from aigate.models import evaluation as ev
from aigate.models import train as tr
from tests.unit.model_fixtures import (
    DECOY_EXTERNAL,
    DECOY_INBOUND,
    DECOY_UDP_INBOUND,
    LINK_A,
    LINK_B,
    make_corpus,
)

FAST = ev.Protocol(rf_trees=20, permutation_repeats=2)
LINKS = {
    "pos-openai-direct_provider_api-F1-r1": [LINK_A, DECOY_EXTERNAL],
    "neg-N-06-00": [LINK_A, LINK_A],
    "neg-N-05-04": [LINK_B, DECOY_INBOUND, DECOY_UDP_INBOUND],
    "neg-N-05-05": [LINK_B],
}


def _expected(kind: str) -> int:
    return sum(1 for rows in LINKS.values() for row in rows if row[0] == kind)


@pytest.fixture(scope="module")
def corpus(tmp_path_factory):
    root = tmp_path_factory.mktemp("links")
    paths = make_corpus(root, links=LINKS)
    return paths, load_artifact(paths["features"])


def test_link_masks_join_conn_log_and_ignore_same_direction_decoys(corpus) -> None:
    paths, (X, _, _, context, _) = corpus

    a, b, evidence = ev.link_flow_masks(context, paths["processed"])

    assert (a.sum(), b.sum()) == (_expected("A"), _expected("B"))
    assert not (a & b).any()
    # Los señuelos comparten dirección con A/B y no se cuentan.
    assert (context["direction"] == "external").sum() > a.sum()
    assert (context["direction"] == "inbound").sum() > b.sum()
    sizes = {name: int(mask.sum()) for name, mask in ev.variant_masks(a, b).items()}
    total = len(X)
    assert sizes == {
        "all": total,
        "without_A": total - _expected("A"),
        "without_B": total - _expected("B"),
        "without_A_B": total - _expected("A") - _expected("B"),
    }
    assert evidence["icmp_observed"]


def test_link_masks_reject_rows_that_do_not_match_their_flow(corpus) -> None:
    paths, (_, _, _, context, _) = corpus
    tampered = context.copy()
    tampered.loc[0, "uid"] = "Cotro"
    with pytest.raises(ev.ProtocolError, match="uid distinto"):
        ev.link_flow_masks(tampered, paths["processed"])


def test_link_sensitivity_keeps_session_folds(corpus) -> None:
    paths, (X, y, groups, context, _) = corpus
    a, b, _ = ev.link_flow_masks(context, paths["processed"])
    g = groups.astype(str).to_numpy(dtype=object)
    folds = pd.Series(g).map({s: i % 3 for i, s in enumerate(sorted(set(g)))}).to_numpy()
    spec = {"model": "logistic_regression", "weighting": "session", "threshold": 0.5}

    result = tr.link_sensitivity(X, y.to_numpy(), g, folds, context, a, b, {"lr": spec}, FAST)[
        "lr"
    ]["variants"]

    assert result["without_A_B"]["rows"] == len(X) - int(a.sum() + b.sum())
    common = result["all"]["metrics_on_common_rows"]["support"]["flows"]
    assert common == result["without_A_B"]["rows"]
    # Ninguna sesión del fixture queda vacía al quitar sus flujos de enlace.
    assert all(not v["sessions_emptied"] for v in result.values())


def test_control_links_use_structured_client_or_documented_method(corpus) -> None:
    paths, (_, _, groups, _, _) = corpus
    links = ev.control_links(paths["manifests"], set(groups))
    assert links["neg-N-06-00"] == {
        "provider": "openai",
        "client": "codex",
        "source": "agent_client",
    }
    assert links["neg-N-06-01"]["provider"] == "anthropic"
    assert links["neg-N-06-01"]["source"] == "description"
    assert links["neg-N-06-02"]["provider"] == "deepseek"
    assert "neg-N-05-04" not in links


def test_provider_holdout_fits_exclude_the_held_out_provider(corpus) -> None:
    paths, (X, y, groups, context, _) = corpus
    sessions = ev.session_table(y, groups, context)
    links = ev.control_links(paths["manifests"], sessions.index)
    g = groups.astype(str).to_numpy(dtype=object)

    rounds = ev.provider_holdout(X, y.to_numpy(), g, sessions, links, FAST)

    assert [r["provider"] for r in rounds] == list(ev.PROVIDERS)
    blocks = []
    for round_ in rounds:
        coverage = round_["coverage"]
        train, test = set(coverage["train_sessions"]), set(coverage["test_sessions"])
        assert not train & test
        held = sessions[(sessions["target"] == 1) & (sessions["provider"] == round_["provider"])]
        assert set(held.index) <= test and not set(held.index) & train
        # DeepSeek: ambas rutas salen juntas del ajuste.
        assert round_["provider"] not in set(sessions.loc[list(train), "provider"])
        linked = {s for s, link in links.items() if link["provider"] == round_["provider"]}
        assert linked <= test and not linked & train
        assert round_["feasible"]
        assert round_["eval_rows"] == int(np.isin(g, sorted(test)).sum())
        blocks.append(test - set(held.index) - linked)
    # Los bloques de controles de prueba son disjuntos entre rondas.
    assert not (blocks[0] & blocks[1] or blocks[0] & blocks[2] or blocks[1] & blocks[2])
    if any(r["provider"] == "deepseek" for r in rounds):
        routes = set(sessions.loc[sessions["provider"] == "deepseek", "route"])
        assert routes == {"direct_deepseek_api", "opencode_go"}
