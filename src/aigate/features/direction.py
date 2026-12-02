"""Dirección de un flujo respecto a un perímetro monitorizado.

Metadato de QA y de políticas: nunca entra en ``X``. Los roles originador y
respondedor son los de Zeek (quién inició la conexión), no «subida» y
«bajada» universales.

El perímetro es explícito. En el laboratorio de AIGate la captura se hace en
``veth-h-s01`` (lado host del enlace) y el agente vive en el namespace
``aigate-s01`` con ``10.203.1.2/30``; el host y el fixture usan ``10.203.1.1``.
Con el perímetro ``10.203.1.2/32`` (el agente) un flujo al fixture es
``outbound``; con ``10.203.1.0/30`` (todo el enlace) sería ``internal``.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final

OUTBOUND: Final = "outbound"
INBOUND: Final = "inbound"
INTERNAL: Final = "internal"
EXTERNAL: Final = "external"
UNKNOWN: Final = "unknown"
DIRECTIONS: Final[tuple[str, ...]] = (OUTBOUND, INBOUND, INTERNAL, EXTERNAL, UNKNOWN)

#: Perímetro por defecto: el namespace del agente creado por ``lab_session.sh``
#: con ``subnet_index`` 1 (``ns_ip`` de los manifiestos de agente).
DEFAULT_MONITORED_NETWORKS: Final[tuple[str, ...]] = ("10.203.1.2/32",)

Network = ipaddress.IPv4Network | ipaddress.IPv6Network


@dataclass(frozen=True)
class Perimeter:
    """Set of monitored networks, IPv4 and/or IPv6."""

    networks: tuple[Network, ...]

    @classmethod
    def parse(cls, specs: Iterable[str]) -> Perimeter:
        """Build a perimeter from CIDR strings; a bare address is a /32 or /128.

        Raises:
            ValueError: if no network is given or one is not a valid CIDR.
        """
        networks = tuple(ipaddress.ip_network(spec.strip(), strict=True) for spec in specs)
        if not networks:
            raise ValueError("El perímetro necesita al menos una red")
        return cls(networks)

    def contains(self, address: str | None) -> bool | None:
        """Return membership, or ``None`` when the address is absent or invalid."""
        if not address:
            return None
        try:
            parsed = ipaddress.ip_address(address.split("%", 1)[0])
        except ValueError:
            return None
        return any(parsed in network for network in self.networks)

    def describe(self) -> list[str]:
        return [str(network) for network in self.networks]


def classify_direction(orig_h: str | None, resp_h: str | None, perimeter: Perimeter) -> str:
    """Classify a flow by where originator and responder sit relative to ``perimeter``."""
    orig_inside = perimeter.contains(orig_h)
    resp_inside = perimeter.contains(resp_h)
    if orig_inside is None or resp_inside is None:
        return UNKNOWN
    if orig_inside and resp_inside:
        return INTERNAL
    if orig_inside:
        return OUTBOUND
    if resp_inside:
        return INBOUND
    return EXTERNAL
