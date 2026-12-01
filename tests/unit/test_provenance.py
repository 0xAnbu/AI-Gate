"""Procedencia de flujo por reglas de destino.

Cubre los puntos 32 a 35 de §21: exhaustividad, categorías demostrables y la
garantía de que la red observable no reescribe el proveedor del modelo.
"""

from __future__ import annotations

from collections import Counter

import pytest

from aigate.capture.provenance import (
    CATEGORIES,
    ProvenanceError,
    as_counts_dict,
    assert_exhaustive,
    classify_flow,
    classify_session,
    load_rules,
)

RULES = load_rules()


def test_provider_api_is_identified_by_sni() -> None:
    assert (
        classify_flow(resp_host="93.184.216.34", sni="api.anthropic.com", rules=RULES)
        == "PROVIDER_API"
    )


def test_provider_aux_is_identified_by_sni() -> None:
    assert (
        classify_flow(resp_host="93.184.216.34", sni="ab.chatgpt.com", rules=RULES)
        == "PROVIDER_AUX"
    )


def test_local_fixture_traffic_is_tool_local() -> None:
    assert classify_flow(resp_host="10.203.1.1", sni=None, rules=RULES) == "TOOL_LOCAL"


def test_dns_alone_is_unknown_in_session() -> None:
    assert (
        classify_flow(resp_host="1.1.1.1", sni=None, route_id="openai_codex", rules=RULES)
        == "UNKNOWN_IN_SESSION"
    )


def test_opencode_gateway_is_api_on_go_and_aux_on_direct() -> None:
    on_go = classify_flow(
        resp_host="93.184.216.34", sni="opencode.ai", route_id="deepseek_opencode_go", rules=RULES
    )
    on_direct = classify_flow(
        resp_host="93.184.216.34", sni="opencode.ai", route_id="deepseek_direct", rules=RULES
    )

    assert on_go == "PROVIDER_API"
    assert on_direct == "PROVIDER_AUX"


def test_process_categories_are_never_assigned_without_evidence() -> None:
    session = classify_session(
        [
            {"uid": "C1", "id.resp_h": "93.184.216.34"},
            {"uid": "C2", "id.resp_h": "10.203.1.1"},
            {"uid": "C3", "id.resp_h": "203.0.113.9"},
        ],
        [{"uid": "C1", "server_name": "api.deepseek.com"}],
        route_id="deepseek_direct",
        rules=RULES,
    )

    assert "AGENT_TOOL_MCP" not in session
    assert "AGENT_RUNTIME" not in session


def test_provenance_is_exhaustive_over_conn_rows() -> None:
    conn_rows = [
        {"uid": "C1", "id.resp_h": "93.184.216.34"},
        {"uid": "C2", "id.resp_h": "10.203.1.1"},
        {"uid": "C3", "id.resp_h": "203.0.113.9"},
        {"uid": "C4", "id.resp_h": "198.51.100.7"},
    ]
    ssl_rows = [
        {"uid": "C1", "server_name": "chatgpt.com"},
        {"uid": "C4", "server_name": "unknown.example"},
    ]

    counts = classify_session(conn_rows, ssl_rows, route_id="openai_codex", rules=RULES)

    assert sum(counts.values()) == len(conn_rows)
    assert counts == Counter({"PROVIDER_API": 1, "TOOL_LOCAL": 1, "UNKNOWN_IN_SESSION": 2})
    assert_exhaustive(counts, len(conn_rows))


def test_exhaustiveness_fails_when_a_flow_is_missing() -> None:
    with pytest.raises(ProvenanceError):
        assert_exhaustive({"PROVIDER_API": 1}, 2)


def test_counts_dict_keeps_known_categories_only() -> None:
    counts = as_counts_dict(Counter({"PROVIDER_API": 2, "UNKNOWN_IN_SESSION": 1}))

    assert counts == {"PROVIDER_API": 2, "UNKNOWN_IN_SESSION": 1}
    assert set(counts).issubset(set(CATEGORIES))


def test_counts_dict_rejects_unknown_category() -> None:
    with pytest.raises(ProvenanceError):
        as_counts_dict(Counter({"PROVIDER_API": 1, "SOMETHING_ELSE": 1}))


def test_invalid_address_raises() -> None:
    with pytest.raises(ProvenanceError):
        classify_flow(resp_host="not-an-address", sni=None, rules=RULES)


def test_rules_are_versioned_and_declare_no_process_attribution() -> None:
    assert RULES["version"] == 1
    assert RULES["process_attribution_available"] is False
    assert set(RULES["routes"]) == {
        "openai_codex",
        "anthropic_claude_code",
        "deepseek_direct",
        "deepseek_opencode_go",
    }
