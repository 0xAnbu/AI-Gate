"""Procedencia de flujo por reglas de destino versionadas.

Este módulo materializa D-017: cada conexión de ``conn.log`` cae en exactamente
una categoría de procedencia. La procedencia sirve para análisis, trazabilidad,
análisis de errores y políticas deterministas; **nunca** como predictor del
clasificador estadístico.

Límite explícito: sin identidad de proceso demostrable, ``AGENT_TOOL_MCP`` y
``AGENT_RUNTIME`` no se asignan. Un flujo hacia un MCP que no se puede probar
queda como ``UNKNOWN_IN_SESSION``, que es información, no un hueco.
"""

from __future__ import annotations

import ipaddress
from collections import Counter
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

RULES_PATH = Path(__file__).resolve().parents[3] / "config" / "provenance-rules-v1.yaml"

CATEGORIES = (
    "PROVIDER_API",
    "PROVIDER_AUX",
    "TOOL_LOCAL",
    "AGENT_TOOL_MCP",
    "AGENT_RUNTIME",
    "UNKNOWN_IN_SESSION",
)


class ProvenanceError(ValueError):
    """Raised when provenance cannot be computed consistently."""


def load_rules(path: str | Path | None = None) -> dict[str, Any]:
    """Load and validate ``provenance-rules-v1.yaml``."""
    source = Path(path) if path is not None else RULES_PATH
    with source.open(encoding="utf-8") as handle:
        rules = yaml.safe_load(handle)
    if not isinstance(rules, dict):
        raise ProvenanceError(f"{source}: las reglas deben ser un mapa YAML")
    for field in ("version", "lab_prefix", "routes"):
        if field not in rules:
            raise ProvenanceError(f"{source}: falta '{field}'")
    return rules


@lru_cache(maxsize=1)
def _cached_rules() -> dict[str, Any]:
    return load_rules()


def _host_sets(rules: dict[str, Any], route_id: str | None) -> tuple[set[str], set[str]]:
    routes = rules["routes"]
    if route_id in routes:
        selected = [routes[route_id]]
    else:
        selected = list(routes.values())
    api = {host.lower() for route in selected for host in route.get("provider_api", [])}
    aux = {host.lower() for route in selected for host in route.get("provider_aux", [])}
    return api, aux


def classify_flow(
    *,
    resp_host: str | None,
    sni: str | None,
    route_id: str | None = None,
    rules: dict[str, Any] | None = None,
) -> str:
    """Return the provenance category of a single flow."""
    active = rules if rules is not None else _cached_rules()
    lab_prefix = ipaddress.ip_network(active["lab_prefix"])

    if resp_host:
        try:
            if ipaddress.ip_address(resp_host) in lab_prefix:
                return "TOOL_LOCAL"
        except ValueError as error:
            raise ProvenanceError(f"Dirección de destino inválida: {resp_host!r}") from error

    if sni:
        host = sni.lower()
        api, aux = _host_sets(active, route_id)
        if host in api:
            return "PROVIDER_API"
        if host in aux:
            return "PROVIDER_AUX"

    return "UNKNOWN_IN_SESSION"


def classify_session(
    conn_rows: Iterable[dict[str, Any]],
    ssl_rows: Iterable[dict[str, Any]] = (),
    *,
    route_id: str | None = None,
    rules: dict[str, Any] | None = None,
) -> Counter[str]:
    """Classify every connection of a session by uid ↔ SNI join."""
    active = rules if rules is not None else _cached_rules()
    sni_by_uid = {row["uid"]: row.get("server_name") for row in ssl_rows if row.get("uid")}

    counts: Counter[str] = Counter()
    for row in conn_rows:
        category = classify_flow(
            resp_host=row.get("id.resp_h"),
            sni=sni_by_uid.get(row.get("uid")),
            route_id=route_id,
            rules=active,
        )
        counts[category] += 1
    return counts


def as_counts_dict(counts: Counter[str]) -> dict[str, int]:
    """Return the counter as a plain dict restricted to known categories."""
    unknown = set(counts) - set(CATEGORIES)
    if unknown:
        raise ProvenanceError(f"Categorías de procedencia desconocidas: {sorted(unknown)}")
    return {category: counts[category] for category in CATEGORIES if counts[category]}


def assert_exhaustive(counts: Counter[str] | dict[str, int], conn_rows: int) -> None:
    """Fail unless every connection is accounted for exactly once."""
    total = sum(counts.values())
    if total != conn_rows:
        raise ProvenanceError(
            f"Procedencia incompleta: {total} flujos clasificados de {conn_rows} conexiones"
        )
