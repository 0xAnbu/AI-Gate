"""Laboratorio de red: adaptador nftables puro — validación del plan, renderizado y
verificación de la tabla.

La salida de ``nft -j`` usada aquí es real (nftables 1.1.7) y está fijada como fixture
sintético en ``fixtures/enforcement/nft-nominal.json``. No necesita kernel ni privilegios.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from aigate.enforcement import nft

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = json.loads((ROOT / "fixtures/enforcement/nft-nominal.json").read_text(encoding="utf-8"))
AGENT = "lab-agent"


def entry(rule_id="bl", verdict="drop", **extra):
    return {
        "rule_id": rule_id,
        "verdict": verdict,
        "agent": AGENT,
        "dst_net": ["10.203.7.1/32"],
        "protocol": ["tcp"],
        "dst_port": [],
        "exceptions": [],
    } | extra


def sample():
    entries = nft.parse_entries(SAMPLE["plan"], AGENT)
    return entries, nft.Header(**SAMPLE["header"]), nft.parse_table(json.dumps(SAMPLE["nft"]))


@pytest.mark.parametrize(
    ("raw", "code"),
    [
        ([entry(agent="otro")], "agent_mismatch"),
        ([entry(dst_port=[65536])], "invalid_port"),
        ([entry(dst_port=["20-10"])], "invalid_port"),
        ([entry(protocol=["icmp"], dst_port=[80])], "port_without_l4"),
        ([entry(dst_net=["10.203.7.1/24"])], "invalid_cidr"),
        ([entry(verdict="reject")], "invalid_verdict"),
        ([entry(extra_field=1)], "unknown_field"),
        ([entry("a"), entry("a")], "duplicate_rule"),
        ([entry("bl"), entry("wl", "accept")], "order"),
        ([entry(exceptions=["wl"])], "missing_exception"),
        ([entry("wl", "accept", exceptions=["x"])], "invalid_exception"),
        ([entry(rule_id='x" ; flush ruleset ; "')], "invalid_rule_id"),
    ],
)
def test_unrepresentable_plans_are_rejected_with_a_code(raw, code) -> None:
    with pytest.raises(nft.PlanError) as caught:
        nft.parse_entries(raw, AGENT)
    assert caught.value.code == code


def test_render_limits_to_new_outbound_connections_on_the_perimeter() -> None:
    entries, header, _ = sample()
    script = nft.render(entries, "veth-n-e7", header)
    lines = [line.strip() for line in script.splitlines()]
    assert lines[:3] == [
        "add table inet aigate_policy",
        "delete table inet aigate_policy",
        "table inet aigate_policy {",
    ]
    assert "type filter hook output priority filter; policy accept;" in lines
    guards = [i for i, line in enumerate(lines) if "aigate:guard" in line]
    rules = [i for i, line in enumerate(lines) if "aigate:rule=" in line]
    assert lines[guards[0]] == 'oifname != "veth-n-e7" return comment "aigate:guard-perimeter"'
    assert lines[guards[1]] == 'ct state != new return comment "aigate:guard-new"'
    assert max(guards) < min(rules)
    assert "accept" in lines[rules[0]] and "drop" in lines[rules[1]]
    assert "th dport { 18080 }" in lines[rules[0]] and "dport" not in lines[rules[1]]


@pytest.mark.parametrize("iface", ["lo; flush ruleset", "x" * 16, ""])
def test_render_rejects_unsafe_interface_and_header_tokens(iface) -> None:
    entries, header, _ = sample()
    with pytest.raises(nft.PlanError):
        nft.render(entries, iface, header)
    with pytest.raises(nft.PlanError):
        nft.render(entries, "veth-n-e7", nft.Header(AGENT, 'r1" x', "d", "p", "o"))


def test_mixed_families_render_one_nft_rule_per_family() -> None:
    raw = [entry(dst_net=["192.0.2.0/24", "2001:db8::/32"], protocol=["icmp"])]
    rules = nft.render_rules(nft.parse_entries(raw, AGENT)[0])
    assert len(rules) == 2
    assert "ip daddr { 192.0.2.0/24 }" in rules[0] and "meta l4proto { icmp }" in rules[0]
    assert "ip6 daddr { 2001:db8::/32 }" in rules[1] and "ipv6-icmp" in rules[1]


def test_real_nft_output_verifies_and_exposes_counters() -> None:
    entries, header, table = sample()
    assert table.owned and table.header["revision"] == "r0001"
    assert nft.verify(table, entries, "veth-n-e7", header) == []
    assert [c["comment"] for c in table.counters()] == [
        "aigate:rule=wl-lab-allowed#0",
        "aigate:rule=bl-lab-host#0",
    ]
    assert all(c["packets"] == 0 for c in table.counters())


@pytest.mark.parametrize(
    "tamper",
    ["extra_rule", "header", "guard", "port", "foreign"],
)
def test_verification_detects_divergence(tamper) -> None:
    entries, header, _ = sample()
    data = copy.deepcopy(SAMPLE["nft"])
    items = data["nftables"]
    rules = [i for i in items if "rule" in i]
    if tamper == "extra_rule":
        items.append(copy.deepcopy(rules[-1]))
    elif tamper == "header":
        next(i for i in items if "table" in i)["table"]["comment"] += "x"
    elif tamper == "guard":
        items.remove(rules[0])
    elif tamper == "port":
        for expr in rules[2]["rule"]["expr"]:
            if "match" in expr and expr["match"]["left"].get("payload", {}).get("field") == "dport":
                expr["match"]["right"] = 18081
    else:
        next(i for i in items if "table" in i)["table"]["comment"] = "otra herramienta"
    table = nft.parse_table(json.dumps(data))
    if tamper == "foreign":
        assert not table.owned
    assert nft.verify(table, entries, "veth-n-e7", header) != []


def test_plan_digest_binds_the_exact_entries() -> None:
    entries = nft.parse_entries(SAMPLE["plan"], AGENT)
    changed = nft.parse_entries([SAMPLE["plan"][0], entry("bl-lab-host", exceptions=[])], AGENT)
    assert nft.plan_digest(entries) == SAMPLE["header"]["plan"]
    assert nft.plan_digest(changed) != nft.plan_digest(entries)
