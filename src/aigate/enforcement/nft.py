"""Traducción tipada de un plan del motor de políticas a una transacción nftables y
verificación del resultado.

Solo biblioteca estándar: este módulo se instala también en el lado privilegiado
(``/usr/local/lib/aigate-enforcer``) y no puede depender del entorno del usuario.

Contrato de entrada (una entrada por regla ``translatable`` del plan, en ``install_order``)::

    {"rule_id": "wl-lab-18080", "verdict": "accept", "agent": "lab-agent",
     "dst_net": ["10.203.7.1/32"], "protocol": ["tcp"], "dst_port": [18080],
     "exceptions": []}                     # en un drop: ids de los accept que lo preceden

Salida: un único fichero ``nft -f`` que sustituye atómicamente la tabla propia
``inet aigate_policy`` dentro del namespace del agente. La cadena ``egress`` cuelga de
``output`` y solo actúa sobre **conexiones nuevas que salen por la interfaz del
perímetro** (``oifname`` del veth del namespace): loopback y tráfico interno quedan
fuera aunque la regla lógica no fije dirección. Cada regla lleva ``counter`` y un
comentario ``aigate:rule=<id>#<n>`` para correlacionar intentos con la regla efectiva.
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final

TABLE_FAMILY: Final = "inet"
TABLE_NAME: Final = "aigate_policy"
CHAIN_NAME: Final = "egress"
OWNER_TAG: Final = "aigate-enforcer"
GUARD_PERIMETER: Final = "aigate:guard-perimeter"
GUARD_NEW: Final = "aigate:guard-new"
#: Guardas de DNS del perímetro. Se emiten **al final** del plan: solo actúan si ninguna regla
#: del operador casó antes, así que un ``accept`` explícito sigue ganando y abrir una excepción
#: de DNS es una decisión visible en la revisión, no un efecto colateral de estas guardas.
DNS_RESOLVER_ID: Final = "aigate-dns-resolver"
DNS_GUARD_ID: Final = "aigate-dns-guard"
DNS_PORT: Final = 53
DOT_PORT: Final = 853
RULE_TAG: Final = "aigate:rule="
VERDICTS: Final = ("accept", "drop")
PROTOCOLS: Final = ("tcp", "udp", "icmp")
PORT_PROTOCOLS: Final = ("tcp", "udp")
MAX_ENTRIES: Final = 128
#: Nombres bloqueados que admite una revisión (límite del plan, no del motor).
MAX_DOMAINS: Final = 512
MAX_VALUES: Final = 64

_ID_RE: Final = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
_LABEL_RE: Final = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)$")
_AGENT_RE: Final = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
_IFACE_RE: Final = re.compile(r"^[A-Za-z0-9_.-]{1,15}$")
_TOKEN_RE: Final = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
_ENTRY_KEYS: Final = frozenset(
    {"rule_id", "verdict", "agent", "dst_net", "protocol", "dst_port", "exceptions"}
)


class PlanError(ValueError):
    """El plan no es representable fielmente; ``code`` y ``rule_id`` lo identifican."""

    def __init__(self, code: str, message: str, rule_id: str | None = None):
        self.code = code
        self.rule_id = rule_id
        super().__init__(f"{rule_id}: {message}" if rule_id else message)


@dataclass(frozen=True)
class Entry:
    rule_id: str
    verdict: str
    agent: str
    dst_net: tuple[str, ...]
    protocol: tuple[str, ...]
    dst_port: tuple[tuple[int, int], ...]
    exceptions: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "rule_id": self.rule_id,
            "verdict": self.verdict,
            "agent": self.agent,
            "dst_net": list(self.dst_net),
            "protocol": list(self.protocol),
            "dst_port": [lo if lo == hi else f"{lo}-{hi}" for lo, hi in self.dst_port],
            "exceptions": list(self.exceptions),
        }


def _list(value: Any, key: str, rule_id: str) -> list[Any]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_VALUES:
        raise PlanError("invalid_field", f"{key} debe ser una lista de ≤{MAX_VALUES}", rule_id)
    return value


def _ports(values: list[Any], rule_id: str) -> tuple[tuple[int, int], ...]:
    out = []
    for item in values:
        if isinstance(item, bool):
            raise PlanError("invalid_port", f"puerto {item!r}", rule_id)
        if isinstance(item, int):
            lo = hi = item
        elif isinstance(item, str) and re.fullmatch(r"\d{1,5}-\d{1,5}", item):
            lo, hi = (int(p) for p in item.split("-"))
        else:
            raise PlanError("invalid_port", f"puerto {item!r}", rule_id)
        if not (1 <= lo <= hi <= 65535):
            raise PlanError("invalid_port", f"puerto {item!r} fuera de 1-65535", rule_id)
        out.append((lo, hi))
    return tuple(sorted(set(out)))


def parse_entry(raw: Any, agent: str) -> Entry:
    """Validate one typed plan entry. Nothing is coerced silently."""
    if not isinstance(raw, dict):
        raise PlanError("invalid_entry", "cada entrada debe ser un objeto")
    rule_id = raw.get("rule_id")
    if not isinstance(rule_id, str) or not _ID_RE.match(rule_id):
        raise PlanError("invalid_rule_id", f"rule_id inválido {rule_id!r}")
    unknown = set(raw) - _ENTRY_KEYS
    if unknown:
        raise PlanError("unknown_field", f"campos no admitidos {sorted(unknown)}", rule_id)
    if raw.get("agent") != agent:
        raise PlanError(
            "agent_mismatch", f"agente {raw.get('agent')!r} ≠ agente autorizado {agent!r}", rule_id
        )
    verdict = raw.get("verdict")
    if verdict not in VERDICTS:
        raise PlanError("invalid_verdict", f"verdict {verdict!r} ∉ {VERDICTS}", rule_id)
    nets = []
    for item in _list(raw.get("dst_net"), "dst_net", rule_id):
        try:
            nets.append(ipaddress.ip_network(str(item), strict=True))
        except ValueError as error:
            raise PlanError("invalid_cidr", f"{item!r}: {error}", rule_id) from error
    protocols = _list(raw.get("protocol"), "protocol", rule_id)
    if any(p not in PROTOCOLS for p in protocols) or len(set(protocols)) != len(protocols):
        raise PlanError("invalid_protocol", f"protocolos {protocols!r}", rule_id)
    ports = _ports(_list(raw.get("dst_port"), "dst_port", rule_id), rule_id)
    if ports and protocols and not set(protocols) <= set(PORT_PROTOCOLS):
        raise PlanError(
            "port_without_l4", "un puerto solo se representa con tcp/udp; no con icmp", rule_id
        )
    exceptions = _list(raw.get("exceptions"), "exceptions", rule_id)
    if any(not isinstance(x, str) or not _ID_RE.match(x) for x in exceptions):
        raise PlanError("invalid_exception", f"excepciones {exceptions!r}", rule_id)
    if exceptions and verdict != "drop":
        raise PlanError("invalid_exception", "solo un drop declara excepciones", rule_id)
    return Entry(
        rule_id=rule_id,
        verdict=verdict,
        agent=agent,
        dst_net=tuple(
            str(n)
            for n in sorted(nets, key=lambda n: (n.version, int(n.network_address), n.prefixlen))
        ),
        protocol=tuple(sorted(protocols)),
        dst_port=ports,
        exceptions=tuple(exceptions),
    )


def parse_entries(raw: Any, agent: str) -> list[Entry]:
    """Validate a full ordered plan: unique ids, accepts before drops, exceptions precede."""
    if not isinstance(raw, list) or len(raw) > MAX_ENTRIES:
        raise PlanError("invalid_plan", f"el plan debe ser una lista de ≤{MAX_ENTRIES} entradas")
    entries = [parse_entry(item, agent) for item in raw]
    seen: dict[str, Entry] = {}
    drop_seen = False
    for entry in entries:
        if entry.rule_id in seen:
            raise PlanError("duplicate_rule", "rule_id repetido", entry.rule_id)
        if entry.verdict == "accept" and drop_seen:
            raise PlanError(
                "order", "un accept tras un drop no protegería su tráfico", entry.rule_id
            )
        if entry.verdict == "drop":
            drop_seen = True
            for exception in entry.exceptions:
                previous = seen.get(exception)
                if previous is None or previous.verdict != "accept":
                    raise PlanError(
                        "missing_exception",
                        f"la excepción {exception} no figura como accept previo",
                        entry.rule_id,
                    )
        seen[entry.rule_id] = entry
    return entries


def canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def plan_digest(entries: list[Entry], domains: Sequence[str] = ()) -> str:
    """Huella del plan completo: entradas del kernel y nombres bloqueados en el resolutor."""
    payload = canonical([e.to_dict() for e in entries])
    if domains:
        payload += b"\0dns\0" + canonical(sorted(domains))
    return hashlib.sha256(payload).hexdigest()[:16]


def parse_domains(raw: Any) -> tuple[str, ...]:
    """Valida y normaliza los nombres bloqueados del plan: ``nombre`` o ``*.base``.

    Es la comprobación del lado privilegiado, independiente del parser de la consola: el helper
    no ejecuta ni publica nada que no haya validado él mismo. La regla de etiquetas es la misma
    que la de la consola (``policy.rules.normalize_domain``) y un test de consistencia impide que
    las dos se separen.
    """
    if raw is None:
        return ()
    if not isinstance(raw, list) or len(raw) > MAX_DOMAINS:
        raise PlanError("invalid_domain", f"domains debe ser una lista de ≤{MAX_DOMAINS}")
    out: set[str] = set()
    for index, item in enumerate(raw):
        if not isinstance(item, str):
            raise PlanError("invalid_domain", f"domains[{index}] no es un nombre")
        name = item.strip().lower().removesuffix(".")
        wildcard = name.startswith("*.")
        base = name[2:] if wildcard else name
        labels = base.split(".")
        if not base or len(base) > 253 or not all(_LABEL_RE.match(label) for label in labels):
            raise PlanError("invalid_domain", f"nombre DNS inválido {item!r}")
        if wildcard and len(labels) < 2:
            raise PlanError("invalid_domain", f"el comodín exige un dominio base {item!r}")
        out.add(name)
    return tuple(sorted(out))


def dns_guards(agent: str, resolver: str) -> list[Entry]:
    """Guardas que confinan el DNS del namespace al resolutor del perímetro.

    ``resolver`` es la dirección del lado host del veth (donde escucha el resolutor de AIGate):
    se permite DNS hacia ella y se descarta el resto de DNS y DoT, de modo que el nombre no se
    pueda resolver saltándose la lista de bloqueo. IPv6 está deshabilitado en el laboratorio, así
    que solo se emite la familia IPv4 y una dirección de otra familia es un error del plan.
    """
    try:
        address = ipaddress.ip_address(resolver)
    except ValueError as error:
        raise PlanError("invalid_resolver", f"resolutor del perímetro {resolver!r}") from error
    if address.version != 4:
        raise PlanError("invalid_resolver", f"resolutor del perímetro {resolver!r}: solo IPv4")
    net = str(ipaddress.ip_network(f"{address}/32", strict=False))
    return [
        Entry(
            rule_id=DNS_RESOLVER_ID,
            verdict="accept",
            agent=agent,
            dst_net=(net,),
            protocol=PORT_PROTOCOLS,
            dst_port=((DNS_PORT, DNS_PORT),),
            exceptions=(),
        ),
        Entry(
            rule_id=DNS_GUARD_ID,
            verdict="drop",
            agent=agent,
            dst_net=(),
            protocol=PORT_PROTOCOLS,
            dst_port=((DNS_PORT, DNS_PORT), (DOT_PORT, DOT_PORT)),
            exceptions=(),
        ),
    ]


# --- Renderizado -------------------------------------------------------------------------


def _family_parts(entry: Entry) -> list[tuple[str | None, list[str]]]:
    """(familia, redes) a emitir: una regla nft por familia; sin redes, una sin familia."""
    if not entry.dst_net:
        return [(None, [])]
    by_family: dict[str, list[str]] = {}
    for net in entry.dst_net:
        family = "ip" if ipaddress.ip_network(net).version == 4 else "ip6"
        by_family.setdefault(family, []).append(net)
    return sorted(by_family.items())


def _protocols_for(entry: Entry, family: str | None) -> list[str]:
    protocols = list(entry.protocol) or (list(PORT_PROTOCOLS) if entry.dst_port else [])
    if family == "ip6":
        return ["ipv6-icmp" if p == "icmp" else p for p in protocols]
    if family is None and "icmp" in protocols:
        # Sin destino la familia es libre: icmp de ambas familias.
        return sorted({*protocols, "ipv6-icmp"})
    return protocols


def _set(values: list[str]) -> str:
    return "{ " + ", ".join(values) + " }"


def render_rules(entry: Entry) -> list[str]:
    lines = []
    for index, (family, nets) in enumerate(_family_parts(entry)):
        parts = []
        if family == "ip":
            parts += ["meta nfproto ipv4", f"ip daddr {_set(nets)}"]
        elif family == "ip6":
            parts += ["meta nfproto ipv6", f"ip6 daddr {_set(nets)}"]
        protocols = _protocols_for(entry, family)
        if protocols:
            parts.append(f"meta l4proto {_set(protocols)}")
        if entry.dst_port:
            ports = [str(lo) if lo == hi else f"{lo}-{hi}" for lo, hi in entry.dst_port]
            parts.append(f"th dport {_set(ports)}")
        parts += ["counter", entry.verdict, f'comment "{RULE_TAG}{entry.rule_id}#{index}"']
        lines.append(" ".join(parts))
    return lines


@dataclass(frozen=True)
class Header:
    agent: str
    revision: str
    digest: str
    plan: str
    op_id: str

    def comment(self) -> str:
        return (
            f"{OWNER_TAG} agent={self.agent} revision={self.revision} digest={self.digest} "
            f"plan={self.plan} op={self.op_id}"
        )


def _check_token(value: str, name: str) -> str:
    if not isinstance(value, str) or not _TOKEN_RE.match(value):
        raise PlanError("invalid_header", f"{name} inválido {value!r}")
    return value


def render(entries: list[Entry], iface: str, header: Header, resolver: str | None = None) -> str:
    """Atomic replacement script: create-if-absent, delete, recreate the own table."""
    if not _IFACE_RE.match(iface):
        raise PlanError("invalid_iface", f"interfaz de perímetro inválida {iface!r}")
    if not _AGENT_RE.match(header.agent):
        raise PlanError("invalid_header", f"agente inválido {header.agent!r}")
    for name in ("revision", "digest", "plan", "op_id"):
        _check_token(getattr(header, name), name)
    ordered = list(entries) + ([] if resolver is None else dns_guards(header.agent, resolver))
    rules = [line for entry in ordered for line in render_rules(entry)]
    body = "\n".join(f"    {line}" for line in rules)
    return (
        f"add table {TABLE_FAMILY} {TABLE_NAME}\n"
        f"delete table {TABLE_FAMILY} {TABLE_NAME}\n"
        f"table {TABLE_FAMILY} {TABLE_NAME} {{\n"
        f'  comment "{header.comment()}"\n'
        f"  chain {CHAIN_NAME} {{\n"
        f"    type filter hook output priority filter; policy accept;\n"
        f'    oifname != "{iface}" return comment "{GUARD_PERIMETER}"\n'
        f'    ct state != new return comment "{GUARD_NEW}"\n'
        + (body + "\n" if body else "")
        + "  }\n}\n"
    )


def render_delete() -> str:
    return f"add table {TABLE_FAMILY} {TABLE_NAME}\ndelete table {TABLE_FAMILY} {TABLE_NAME}\n"


# --- Lectura y verificación ---------------------------------------------------------------


def parse_header(comment: str | None) -> dict[str, str] | None:
    """Fields of an owner comment, or None if the table is not ours."""
    if not comment or not comment.startswith(OWNER_TAG + " "):
        return None
    fields = {}
    for token in comment[len(OWNER_TAG) + 1 :].split(" "):
        key, sep, value = token.partition("=")
        if not sep:
            return None
        fields[key] = value
    return fields if {"agent", "revision", "digest", "plan", "op"} <= set(fields) else None


def _right_values(right: Any) -> list[Any]:
    if isinstance(right, dict) and "set" in right:
        return list(right["set"])
    return [right]


def _net(value: Any) -> str:
    if isinstance(value, dict) and "prefix" in value:
        return str(ipaddress.ip_network(f"{value['prefix']['addr']}/{value['prefix']['len']}"))
    return str(ipaddress.ip_network(str(value)))


def _port(value: Any) -> tuple[int, int]:
    if isinstance(value, dict) and "range" in value:
        lo, hi = value["range"]
        return int(lo), int(hi)
    return int(value), int(value)


@dataclass(frozen=True)
class ObservedRule:
    comment: str | None
    verdict: str | None
    oifname_not: str | None
    ct_not_new: bool
    daddr: tuple[str, ...]
    protocol: tuple[str, ...]
    dport: tuple[tuple[int, int], ...]
    packets: int | None
    bytes: int | None
    handle: int | None


def _observe(rule: dict[str, Any]) -> ObservedRule:
    verdict = oif = None
    ct_not_new = False
    daddr: list[str] = []
    protos: set[str] = set()
    dport: list[tuple[int, int]] = []
    packets = size = None
    for expr in rule.get("expr", []):
        if "counter" in expr:
            packets = expr["counter"].get("packets")
            size = expr["counter"].get("bytes")
        for key in ("accept", "drop", "return"):
            if key in expr:
                verdict = key
        match = expr.get("match")
        if not match:
            continue
        left, right, op = match.get("left", {}), match.get("right"), match.get("op")
        if left.get("meta", {}).get("key") == "oifname" and op == "!=":
            oif = right
        elif "ct" in left and left["ct"].get("key") == "state" and op == "!=":
            ct_not_new = _right_values(right) == ["new"] or right == "new"
        elif "payload" in left and left["payload"].get("field") == "daddr":
            daddr += [_net(v) for v in _right_values(right)]
        elif left.get("meta", {}).get("key") == "l4proto":
            protos |= {str(v) for v in _right_values(right)}
        elif "payload" in left and left["payload"].get("field") == "dport":
            protocol = left["payload"].get("protocol")
            if protocol in PORT_PROTOCOLS:
                protos.add(protocol)
            dport += [_port(v) for v in _right_values(right)]
    return ObservedRule(
        comment=rule.get("comment"),
        verdict=verdict,
        oifname_not=oif,
        ct_not_new=ct_not_new,
        daddr=tuple(sorted(daddr)),
        protocol=tuple(sorted(protos)),
        dport=tuple(sorted(dport)),
        packets=packets,
        bytes=size,
        handle=rule.get("handle"),
    )


@dataclass(frozen=True)
class TableState:
    exists: bool
    comment: str | None
    header: dict[str, str] | None
    chains: tuple[dict[str, Any], ...]
    rules: tuple[ObservedRule, ...]

    @property
    def owned(self) -> bool:
        return self.header is not None

    def counters(self) -> list[dict[str, Any]]:
        return [
            {"comment": r.comment, "verdict": r.verdict, "packets": r.packets, "bytes": r.bytes}
            for r in self.rules
            if r.comment and r.comment.startswith(RULE_TAG)
        ]


ABSENT: Final = TableState(False, None, None, (), ())


def parse_table(text: str) -> TableState:
    """Parse ``nft -j list table inet aigate_policy`` output."""
    data = json.loads(text)
    table = None
    chains, rules = [], []
    for item in data.get("nftables", []):
        if "table" in item:
            table = item["table"]
        elif "chain" in item:
            chains.append(item["chain"])
        elif "rule" in item:
            rules.append(_observe(item["rule"]))
    if table is None:
        return ABSENT
    comment = table.get("comment")
    return TableState(True, comment, parse_header(comment), tuple(chains), tuple(rules))


def _expected_rule(entry: Entry, index: int, family: str | None, nets: list[str]) -> ObservedRule:
    return ObservedRule(
        comment=f"{RULE_TAG}{entry.rule_id}#{index}",
        verdict=entry.verdict,
        oifname_not=None,
        ct_not_new=False,
        daddr=tuple(sorted(str(ipaddress.ip_network(n)) for n in nets)),
        protocol=tuple(sorted(_protocols_for(entry, family))),
        dport=entry.dst_port,
        packets=None,
        bytes=None,
        handle=None,
    )


def expected_rules(
    entries: list[Entry], resolver: str | None = None, agent: str = ""
) -> list[ObservedRule]:
    ordered = list(entries) + ([] if resolver is None else dns_guards(agent, resolver))
    out = []
    for entry in ordered:
        for index, (family, nets) in enumerate(_family_parts(entry)):
            out.append(_expected_rule(entry, index, family, nets))
    return out


def _semantic(rule: ObservedRule) -> tuple[Any, ...]:
    return (rule.comment, rule.verdict, rule.daddr, rule.protocol, rule.dport)


def verify(
    state: TableState,
    entries: list[Entry],
    iface: str,
    header: Header,
    resolver: str | None = None,
) -> list[str]:
    """Problems between the kernel table and the intended plan; empty list = verified."""
    problems = []
    if not state.exists:
        return ["la tabla propia no existe"]
    if state.header != {
        "agent": header.agent,
        "revision": header.revision,
        "digest": header.digest,
        "plan": header.plan,
        "op": header.op_id,
    }:
        problems.append(f"cabecera distinta: {state.comment!r}")
    if len(state.chains) != 1:
        problems.append(f"se esperaba una cadena y hay {len(state.chains)}")
    else:
        chain = state.chains[0]
        shape = (chain.get("name"), chain.get("type"), chain.get("hook"), chain.get("policy"))
        if shape != (CHAIN_NAME, "filter", "output", "accept"):
            problems.append(f"cadena inesperada {shape}")
    rules = list(state.rules)
    if len(rules) < 2:
        return problems + ["faltan las guardas de perímetro y de conexión nueva"]
    guard_perimeter, guard_new, *body = rules
    if (
        guard_perimeter.comment != GUARD_PERIMETER
        or guard_perimeter.oifname_not != iface
        or guard_perimeter.verdict != "return"
    ):
        problems.append("guarda de perímetro ausente o distinta")
    if guard_new.comment != GUARD_NEW or not guard_new.ct_not_new or guard_new.verdict != "return":
        problems.append("guarda de conexión nueva ausente o distinta")
    expected = [_semantic(r) for r in expected_rules(entries, resolver, header.agent)]
    observed = [_semantic(r) for r in body]
    if observed != expected:
        problems.append(f"reglas instaladas {observed} ≠ esperadas {expected}")
    if any(r.packets is None for r in body):
        problems.append("regla sin contador")
    return problems
