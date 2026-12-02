"""Contrato experimental: rutas, modelos y clientes canónicos.

El experimento tiene cuatro rutas y tres modelos. Los nombres canónicos viven
en ``config/routes.yaml``; este módulo los carga, los valida y traduce los
manifiestos v1 históricos a las rutas v2.

Regla de diseño: la ruta observada en red no decide el proveedor del modelo.
``deepseek_opencode_go`` describe un gateway de OpenCode y sigue siendo
``model_provider = deepseek``. Cualquier código que deduzca el proveedor del
SNI o del destino está mal y ``assert_route_consistent`` lo rechaza.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

ROUTES_PATH = Path(__file__).resolve().parents[3] / "config" / "routes.yaml"

REQUIRED_ROUTE_FIELDS = (
    "model_provider",
    "model_name",
    "agent_client",
    "access_path",
    "gateway_provider",
    "network_service",
)

CANONICAL_MODEL_NAMES = {
    "openai": "GPT-5.6 Sol",
    "anthropic": "Claude Opus 5.5",
    "deepseek": "DeepSeek-V4.1-Flash",
}


class RouteContractError(ValueError):
    """Raised when the experimental contract is inconsistent."""


def load_contract(path: str | Path | None = None) -> dict[str, Any]:
    """Load and validate ``routes.yaml``."""
    source = Path(path) if path is not None else ROUTES_PATH
    with source.open(encoding="utf-8") as handle:
        contract = yaml.safe_load(handle)
    if not isinstance(contract, dict) or "routes" not in contract:
        raise RouteContractError(f"{source}: falta la clave 'routes'")
    routes = contract["routes"]
    if not isinstance(routes, dict) or not routes:
        raise RouteContractError(f"{source}: 'routes' debe ser un mapa no vacío")

    for route_id, route in routes.items():
        missing = [field for field in REQUIRED_ROUTE_FIELDS if field not in route]
        if missing:
            raise RouteContractError(f"{route_id}: faltan campos {missing}")
        provider = route["model_provider"]
        expected = CANONICAL_MODEL_NAMES.get(provider)
        if expected is None:
            raise RouteContractError(f"{route_id}: proveedor desconocido {provider!r}")
        if route["model_name"] != expected:
            raise RouteContractError(
                f"{route_id}: model_name {route['model_name']!r} no es el canónico {expected!r}"
            )
    return contract


@lru_cache(maxsize=1)
def _cached_contract() -> dict[str, Any]:
    return load_contract()


def routes() -> dict[str, dict[str, Any]]:
    """Return the route table keyed by ``route_id``."""
    return _cached_contract()["routes"]


def get_route(route_id: str) -> dict[str, Any]:
    """Return one route, raising if it is not part of the contract."""
    try:
        return routes()[route_id]
    except KeyError as error:
        raise RouteContractError(f"Ruta desconocida: {route_id!r}") from error


def route_id_for(agent_provider: str, plan: str | None = None) -> str:
    """Map a legacy v1 (agent_provider, plan) pair to a v2 route id."""
    contract = _cached_contract()
    if agent_provider in contract["legacy_agent_provider"]:
        return contract["legacy_agent_provider"][agent_provider]
    if agent_provider == "deepseek":
        if plan is None:
            raise RouteContractError("deepseek requiere 'plan' para resolver la ruta")
        try:
            return contract["legacy_plan"][plan]
        except KeyError as error:
            raise RouteContractError(f"Plan de DeepSeek desconocido: {plan!r}") from error
    raise RouteContractError(f"Proveedor desconocido: {agent_provider!r}")


def canonical_agent_client(agent_client: str) -> str:
    """Normalize a legacy client name to its canonical form."""
    mapping = _cached_contract()["legacy_agent_client"]
    try:
        return mapping[agent_client]
    except KeyError as error:
        raise RouteContractError(f"Cliente desconocido: {agent_client!r}") from error


def assert_route_consistent(record: dict[str, Any]) -> None:
    """Check that a manifest-v2 record matches its declared route.

    Fails when the provider has been derived from the observable network
    service, which is the mistake this contract exists to prevent.
    """
    route_id = record.get("route_id")
    if route_id is None:
        return
    route = get_route(route_id)
    for field in ("model_provider", "model_name", "agent_client", "access_path"):
        declared = record.get(field)
        expected = route[field]
        if declared is not None and declared != expected:
            raise RouteContractError(
                f"{record.get('session_id')}: {field}={declared!r} no coincide con "
                f"la ruta {route_id} ({expected!r})"
            )
    gateway = record.get("gateway_provider")
    if gateway != route["gateway_provider"] and gateway is not None:
        raise RouteContractError(
            f"{record.get('session_id')}: gateway_provider={gateway!r} no coincide con "
            f"la ruta {route_id} ({route['gateway_provider']!r})"
        )
