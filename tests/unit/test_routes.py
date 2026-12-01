"""Contrato experimental: rutas, modelos, clientes y gateway.

Cubre los puntos 6 a 9 y 23 de §21 y la garantía de §23/§24 de que la ruta de
red observable no reescribe el proveedor del modelo.
"""

from __future__ import annotations

import pytest

from aigate.capture.routes import (
    CANONICAL_MODEL_NAMES,
    RouteContractError,
    assert_route_consistent,
    canonical_agent_client,
    get_route,
    load_contract,
    route_id_for,
    routes,
)


def test_contract_declares_four_routes() -> None:
    assert set(routes()) == {
        "openai_codex",
        "anthropic_claude_code",
        "deepseek_direct",
        "deepseek_opencode_go",
    }


def test_provider_model_and_client_per_route() -> None:
    openai = get_route("openai_codex")
    anthropic = get_route("anthropic_claude_code")
    direct = get_route("deepseek_direct")
    gateway = get_route("deepseek_opencode_go")

    assert (openai["model_provider"], openai["model_name"], openai["agent_client"]) == (
        "openai",
        "GPT-5.6 Sol",
        "codex",
    )
    assert (
        anthropic["model_provider"],
        anthropic["model_name"],
        anthropic["agent_client"],
    ) == ("anthropic", "Claude Opus 5.5", "claude-code")
    assert direct["access_path"] == "direct_deepseek_api"
    assert gateway["access_path"] == "opencode_go"


def test_deepseek_direct_and_go_share_provider_and_model() -> None:
    direct = get_route("deepseek_direct")
    gateway = get_route("deepseek_opencode_go")

    assert direct["model_provider"] == gateway["model_provider"] == "deepseek"
    assert direct["model_name"] == gateway["model_name"] == "DeepSeek-V4.1-Flash"
    assert direct["gateway_provider"] is None
    assert gateway["gateway_provider"] == "opencode"


def test_opencode_go_network_service_does_not_replace_provider() -> None:
    gateway = get_route("deepseek_opencode_go")
    record = {
        "session_id": "synthetic-go",
        "route_id": "deepseek_opencode_go",
        "model_provider": "deepseek",
        "model_name": "DeepSeek-V4.1-Flash",
        "agent_client": "opencode",
        "access_path": "opencode_go",
        "gateway_provider": "opencode",
        "network_service": gateway["network_service"],
    }

    assert record["network_service"] == "opencode_go"
    assert_route_consistent(record)

    wrong = dict(record, model_provider="opencode")
    with pytest.raises(RouteContractError):
        assert_route_consistent(wrong)


def test_route_consistency_rejects_wrong_gateway() -> None:
    record = {
        "session_id": "synthetic-direct",
        "route_id": "deepseek_direct",
        "model_provider": "deepseek",
        "gateway_provider": "opencode",
    }
    with pytest.raises(RouteContractError):
        assert_route_consistent(record)


def test_legacy_provider_and_plan_map_to_routes() -> None:
    assert route_id_for("openai") == "openai_codex"
    assert route_id_for("anthropic") == "anthropic_claude_code"
    assert route_id_for("deepseek", "deepseek-direct") == "deepseek_direct"
    assert route_id_for("deepseek", "opencode-go") == "deepseek_opencode_go"
    with pytest.raises(RouteContractError):
        route_id_for("deepseek")
    with pytest.raises(RouteContractError):
        route_id_for("deepseek", "unknown-plan")


def test_legacy_client_names_are_normalized() -> None:
    assert canonical_agent_client("codex-cli") == "codex"
    assert canonical_agent_client("claude-code") == "claude-code"
    assert canonical_agent_client("opencode") == "opencode"
    with pytest.raises(RouteContractError):
        canonical_agent_client("unknown-client")


def test_canonical_model_names_are_the_three_declared() -> None:
    assert CANONICAL_MODEL_NAMES == {
        "openai": "GPT-5.6 Sol",
        "anthropic": "Claude Opus 5.5",
        "deepseek": "DeepSeek-V4.1-Flash",
    }


def test_contract_rejects_non_canonical_model_name(tmp_path) -> None:
    bad = tmp_path / "routes.yaml"
    bad.write_text(
        "routes:\n"
        "  openai_codex:\n"
        "    model_provider: openai\n"
        "    model_name: gpt-6.2-sol\n"
        "    agent_client: codex\n"
        "    access_path: direct_provider_api\n"
        "    gateway_provider: null\n"
        "    network_service: chatgpt\n",
        encoding="utf-8",
    )
    with pytest.raises(RouteContractError):
        load_contract(bad)
