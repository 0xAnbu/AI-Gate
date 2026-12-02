"""Dirección como metadato de QA respecto a un perímetro explícito."""

from __future__ import annotations

import pytest

from aigate.features.direction import Perimeter, classify_direction

AGENT = Perimeter.parse(["10.203.1.2/32"])
LINK = Perimeter.parse(["10.203.1.0/30"])


@pytest.mark.parametrize(
    ("orig", "resp", "expected"),
    [
        ("10.203.1.2", "203.0.113.9", "outbound"),
        ("203.0.113.9", "10.203.1.2", "inbound"),
        ("10.203.1.2", "10.203.1.2", "internal"),
        ("10.203.1.1", "203.0.113.9", "external"),
        (None, "203.0.113.9", "unknown"),
        ("10.203.1.2", "not-an-ip", "unknown"),
    ],
)
def test_direction_relative_to_the_agent(orig, resp, expected) -> None:
    assert classify_direction(orig, resp, AGENT) == expected


def test_fixture_flow_depends_on_the_chosen_perimeter() -> None:
    # Agente → fixture en el host: saliente para el agente, interno para el enlace.
    assert classify_direction("10.203.1.2", "10.203.1.1", AGENT) == "outbound"
    assert classify_direction("10.203.1.2", "10.203.1.1", LINK) == "internal"


def test_ipv6_both_orientations_and_mixed_families() -> None:
    perimeter = Perimeter.parse(["2001:db8:1::/64", "10.203.1.2/32"])

    assert classify_direction("2001:db8:1::5", "2001:db8:2::1", perimeter) == "outbound"
    assert classify_direction("2001:db8:2::1", "2001:db8:1::5", perimeter) == "inbound"
    assert classify_direction("fe80::1%veth0", "ff02::2", perimeter) == "external"


def test_invalid_or_empty_perimeter_is_rejected() -> None:
    with pytest.raises(ValueError):
        Perimeter.parse([])
    with pytest.raises(ValueError):
        Perimeter.parse(["10.203.1.1/30"])  # host bits set: ambiguo
