"""Reglas de política: tipos, normalización, validación por campo y solapamientos.

Una regla tiene identidad estable (``id``), tipo (``kind``) y acción, prioridad dentro
de su nivel, estado habilitado, motivo, ámbito y selectores (``match``). Contrato
completo en ``docs/POLICY.md``; resumen:

* Niveles, en orden de precedencia: ``whitelist`` (ALLOW) → ``blacklist`` (BLOCK) →
  ``deterministic`` (BLOCK/ALERT/REVIEW) → ``ml`` (ALERT/REVIEW, D-039).
* Dentro de un nivel gana la menor ``priority``; el empate se resuelve por ``id``
  ascendente (orden de entrada irrelevante).
* Dimensiones de ``match`` combinadas con AND; dentro de una dimensión, lista = OR.
  Una dimensión ausente no restringe.
* Dominio: nombre exacto en minúsculas sin punto final. ``*.ejemplo.org`` admite
  **solo** subdominios estrictos y respeta los límites de etiqueta DNS.
* Ámbito: ``agent:<nombre>`` (perímetro del agente local) o ``any`` (todo lo
  observado; sin punto de aplicación, solo monitorización).

La validación devuelve :class:`Issue` con ``rule_id``, ruta de ``field``, ``code`` y
mensaje, reutilizables por la CLI y la futura consola.
"""

from __future__ import annotations

import ipaddress
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, Final

from aigate.capture.provenance import CATEGORIES as PROVENANCE_CATEGORIES
from aigate.features.direction import EXTERNAL, INBOUND, INTERNAL, OUTBOUND

KINDS: Final[tuple[str, ...]] = ("whitelist", "blacklist", "deterministic", "ml")
LEVEL: Final[dict[str, int]] = {kind: index for index, kind in enumerate(KINDS)}
ACTIONS: Final[tuple[str, ...]] = ("ALLOW", "ALERT", "BLOCK", "REVIEW")
ALLOWED_ACTIONS: Final[dict[str, tuple[str, ...]]] = {
    "whitelist": ("ALLOW",),
    "blacklist": ("BLOCK",),
    "deterministic": ("BLOCK", "ALERT", "REVIEW"),
    "ml": ("ALERT", "REVIEW"),
}
DEFAULT_PRIORITY: Final = 100
PROTOCOLS: Final[tuple[str, ...]] = ("tcp", "udp", "icmp")
PORT_PROTOCOLS: Final[frozenset[str]] = frozenset({"tcp", "udp"})
RULE_DIRECTIONS: Final[tuple[str, ...]] = (OUTBOUND, INBOUND, INTERNAL, EXTERNAL)
#: Categoría de servicio observada (reglas de procedencia v1), nunca inventada.
CATEGORIES: Final[tuple[str, ...]] = tuple(
    c for c in PROVENANCE_CATEGORIES if c not in ("AGENT_TOOL_MCP", "AGENT_RUNTIME")
)
SCOPE_ANY: Final = "any"
SCOPE_AGENT_PREFIX: Final = "agent:"
MATCH_KEYS: Final[tuple[str, ...]] = (
    "dst_net",
    "dst_port",
    "protocol",
    "direction",
    "domain",
    "category",
    "ml_score_min",
)
RULE_KEYS: Final[frozenset[str]] = frozenset(
    {"id", "kind", "action", "priority", "enabled", "reason", "scope", "match"}
)

_ID_RE: Final = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
_AGENT_RE: Final = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
_LABEL_RE: Final = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)$")

Network = ipaddress.IPv4Network | ipaddress.IPv6Network


@dataclass(frozen=True)
class Issue:
    """Error o advertencia asociado a un campo de una regla (o de la revisión)."""

    rule_id: str | None
    field: str
    code: str
    message: str
    related: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "rule_id": self.rule_id,
            "field": self.field,
            "code": self.code,
            "message": self.message,
            "related": list(self.related),
        }


class RuleValidationError(ValueError):
    """Una o varias reglas no cumplen el contrato; ``issues`` lleva el detalle por campo."""

    def __init__(self, issues: Iterable[Issue]):
        self.issues = tuple(issues)
        super().__init__("; ".join(f"{i.rule_id}:{i.field}: {i.message}" for i in self.issues))


@dataclass(frozen=True)
class Match:
    dst_net: tuple[Network, ...] = ()
    dst_port: tuple[tuple[int, int], ...] = ()
    protocol: tuple[str, ...] = ()
    direction: tuple[str, ...] = ()
    domain: tuple[str, ...] = ()
    category: tuple[str, ...] = ()
    ml_score_min: float | None = None

    def is_empty(self) -> bool:
        return not any(getattr(self, key) for key in MATCH_KEYS if key != "ml_score_min")

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        if self.dst_net:
            out["dst_net"] = [str(n) for n in self.dst_net]
        if self.dst_port:
            out["dst_port"] = [lo if lo == hi else f"{lo}-{hi}" for lo, hi in self.dst_port]
        for key in ("protocol", "direction", "domain", "category"):
            if getattr(self, key):
                out[key] = list(getattr(self, key))
        if self.ml_score_min is not None:
            out["ml_score_min"] = self.ml_score_min
        return out


@dataclass(frozen=True)
class Rule:
    id: str
    kind: str
    action: str
    priority: int
    enabled: bool
    reason: str
    scope: str
    match: Match = field(default_factory=Match)

    @property
    def agent(self) -> str | None:
        return self.scope.removeprefix(SCOPE_AGENT_PREFIX) if self.scope != SCOPE_ANY else None

    def sort_key(self) -> tuple[int, int, str]:
        """Orden de precedencia: nivel, prioridad, id (desempate documentado)."""
        return (LEVEL[self.kind], self.priority, self.id)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "action": self.action,
            "priority": self.priority,
            "enabled": self.enabled,
            "reason": self.reason,
            "scope": self.scope,
            "match": self.match.to_dict(),
        }


def normalize_domain(value: str, *, allow_wildcard: bool) -> str:
    """Minúsculas, sin punto final; valida etiquetas DNS. Lanza ``ValueError``."""
    name = value.strip().lower().removesuffix(".")
    wildcard = name.startswith("*.")
    if wildcard and not allow_wildcard:
        raise ValueError("comodín no admitido")
    base = name[2:] if wildcard else name
    labels = base.split(".")
    if not base or len(base) > 253 or not all(_LABEL_RE.match(label) for label in labels):
        raise ValueError(f"nombre DNS inválido {value!r}")
    if wildcard and len(labels) < 2:
        raise ValueError("el comodín necesita un dominio base con al menos dos etiquetas")
    return name


def domain_matches(pattern: str, name: str) -> bool:
    """Exacto, o subdominio estricto si ``pattern`` es ``*.base`` (límite de etiqueta)."""
    if pattern.startswith("*."):
        return name.endswith("." + pattern[2:])
    return name == pattern


def _domains_overlap(a: str, b: str) -> bool:
    if a.startswith("*.") and b.startswith("*."):
        return domain_matches(a, b[2:]) or domain_matches(b, a[2:]) or a == b
    if a.startswith("*."):
        return domain_matches(a, b)
    if b.startswith("*."):
        return domain_matches(b, a)
    return a == b


def _as_list(value: Any) -> list[Any]:
    return list(value) if isinstance(value, list | tuple) else [value]


def _parse_ports(raw: Any, rid: str | None, issues: list[Issue]) -> tuple[tuple[int, int], ...]:
    intervals: list[tuple[int, int]] = []
    for index, item in enumerate(_as_list(raw)):
        path = f"match.dst_port[{index}]"
        try:
            if isinstance(item, bool):
                raise ValueError
            if isinstance(item, int):
                lo = hi = item
            elif isinstance(item, str) and re.fullmatch(r"\d{1,5}(-\d{1,5})?", item.strip()):
                parts = item.strip().split("-")
                lo, hi = int(parts[0]), int(parts[-1])
            else:
                raise ValueError
        except ValueError:
            issues.append(Issue(rid, path, "invalid_port", f"puerto {item!r}: entero o 'a-b'"))
            continue
        if not (1 <= lo <= 65535 and 1 <= hi <= 65535) or lo > hi:
            issues.append(
                Issue(rid, path, "port_out_of_range", f"puerto {item!r} fuera de 1-65535")
            )
            continue
        intervals.append((lo, hi))
    intervals.sort()
    merged: list[tuple[int, int]] = []
    for lo, hi in intervals:
        if merged and lo <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(hi, merged[-1][1]))
        else:
            merged.append((lo, hi))
    return tuple(merged)


def _parse_nets(raw: Any, rid: str | None, issues: list[Issue]) -> tuple[Network, ...]:
    nets: set[Network] = set()
    for index, item in enumerate(_as_list(raw)):
        try:
            nets.add(ipaddress.ip_network(str(item).strip(), strict=True))
        except ValueError as error:
            issues.append(
                Issue(rid, f"match.dst_net[{index}]", "invalid_cidr", f"{item!r}: {error}")
            )
    return tuple(sorted(nets, key=lambda n: (n.version, n.network_address, n.prefixlen)))


def _parse_enum(
    raw: Any,
    allowed: tuple[str, ...],
    key: str,
    rid: str | None,
    issues: list[Issue],
    *,
    lower=True,
) -> tuple[str, ...]:
    values: set[str] = set()
    for index, item in enumerate(_as_list(raw)):
        text = str(item).strip()
        text = text.lower() if lower else text.upper()
        if text not in allowed:
            issues.append(
                Issue(rid, f"match.{key}[{index}]", f"invalid_{key}", f"{item!r} ∉ {allowed}")
            )
        else:
            values.add(text)
    return tuple(sorted(values))


def _parse_match(raw: Any, rid: str | None, issues: list[Issue]) -> Match:
    if raw is None:
        raw = {}
    if not isinstance(raw, Mapping):
        issues.append(Issue(rid, "match", "invalid_match", "match debe ser un mapa"))
        return Match()
    for key in raw:
        if key not in MATCH_KEYS:
            issues.append(Issue(rid, f"match.{key}", "unknown_selector", f"selector {key!r}"))
    empty = [k for k in MATCH_KEYS if k in raw and raw[k] in ([], (), "", None)]
    for key in empty:
        issues.append(Issue(rid, f"match.{key}", "empty_selector", "selector vacío; omítelo"))
    domains: set[str] = set()
    for index, item in enumerate(_as_list(raw.get("domain") or [])):
        try:
            domains.add(normalize_domain(str(item), allow_wildcard=True))
        except ValueError as error:
            issues.append(Issue(rid, f"match.domain[{index}]", "invalid_domain", str(error)))
    ml_min = raw.get("ml_score_min")
    if ml_min is not None and (
        isinstance(ml_min, bool) or not isinstance(ml_min, int | float) or not 0 <= ml_min <= 1
    ):
        issues.append(
            Issue(rid, "match.ml_score_min", "invalid_threshold", "umbral de regla en [0, 1]")
        )
        ml_min = None
    match = Match(
        dst_net=_parse_nets(raw["dst_net"], rid, issues) if raw.get("dst_net") else (),
        dst_port=_parse_ports(raw["dst_port"], rid, issues) if raw.get("dst_port") else (),
        protocol=_parse_enum(raw.get("protocol") or [], PROTOCOLS, "protocol", rid, issues),
        direction=_parse_enum(
            raw.get("direction") or [], RULE_DIRECTIONS, "direction", rid, issues
        ),
        domain=tuple(sorted(domains)),
        category=_parse_enum(
            raw.get("category") or [], CATEGORIES, "category", rid, issues, lower=False
        ),
        ml_score_min=None if ml_min is None else float(ml_min),
    )
    if match.dst_port and match.protocol and not set(match.protocol) & PORT_PROTOCOLS:
        issues.append(
            Issue(rid, "match.dst_port", "port_without_l4", "un puerto exige protocolo tcp/udp")
        )
    return match


def parse_rule(data: Any) -> tuple[Rule | None, list[Issue]]:
    """Normalize one rule mapping. Returns ``(rule, [])`` or ``(None, issues)``."""
    if not isinstance(data, Mapping):
        return None, [Issue(None, "", "invalid_rule", "una regla debe ser un mapa")]
    raw_id = data.get("id")
    rid = raw_id if isinstance(raw_id, str) else None
    issues: list[Issue] = []
    for key in data:
        if key not in RULE_KEYS:
            issues.append(Issue(rid, str(key), "unknown_field", f"campo {key!r} no admitido"))
    if not (isinstance(raw_id, str) and _ID_RE.match(raw_id)):
        issues.append(Issue(rid, "id", "invalid_id", "id: [a-z0-9][a-z0-9._-]{0,63}"))
    kind = data.get("kind")
    if kind not in KINDS:
        issues.append(Issue(rid, "kind", "invalid_kind", f"kind {kind!r} ∉ {KINDS}"))
    raw_action = data.get("action")
    action = str(raw_action).upper() if raw_action is not None else None
    match = _parse_match(data.get("match"), rid, issues)
    if kind in KINDS:
        allowed = ALLOWED_ACTIONS[kind]
        if action is None and len(allowed) == 1:
            action = allowed[0]
        ml_dependent = kind == "ml" or match.ml_score_min is not None
        if ml_dependent and action in ("ALLOW", "BLOCK"):
            issues.append(
                Issue(
                    rid,
                    "action",
                    "ml_action_forbidden",
                    "D-039: una regla dependiente de ML solo puede dar ALERT o REVIEW",
                )
            )
        elif action not in allowed:
            issues.append(
                Issue(
                    rid, "action", "invalid_action", f"{kind} admite {allowed}, no {raw_action!r}"
                )
            )
        if kind == "ml" and match.ml_score_min is None:
            issues.append(
                Issue(rid, "match.ml_score_min", "missing_threshold", "regla ml sin umbral")
            )
        if kind != "ml" and match.ml_score_min is not None and action not in ("ALLOW", "BLOCK"):
            issues.append(
                Issue(rid, "kind", "ml_selector_kind", "ml_score_min solo en reglas kind: ml")
            )
    priority = data.get("priority", DEFAULT_PRIORITY)
    if isinstance(priority, bool) or not isinstance(priority, int) or not 0 <= priority <= 10_000:
        issues.append(Issue(rid, "priority", "invalid_priority", "prioridad entera 0-10000"))
    enabled = data.get("enabled", True)
    if not isinstance(enabled, bool):
        issues.append(Issue(rid, "enabled", "invalid_enabled", "enabled: true/false"))
    reason = data.get("reason")
    if not (isinstance(reason, str) and reason.strip()):
        issues.append(Issue(rid, "reason", "missing_reason", "toda regla necesita un motivo"))
    scope = data.get("scope")
    if not (
        scope == SCOPE_ANY
        or (
            isinstance(scope, str)
            and scope.startswith(SCOPE_AGENT_PREFIX)
            and _AGENT_RE.match(scope.removeprefix(SCOPE_AGENT_PREFIX))
        )
    ):
        issues.append(
            Issue(rid, "scope", "invalid_scope", "ámbito 'agent:<nombre>' o 'any' (explícito)")
        )
    if issues:
        return None, issues
    return (
        Rule(
            id=raw_id,
            kind=kind,
            action=action,
            priority=priority,
            enabled=enabled,
            reason=reason.strip(),
            scope=scope,
            match=match,
        ),
        [],
    )


def require_rule(data: Any) -> Rule:
    rule, issues = parse_rule(data)
    if rule is None:
        raise RuleValidationError(issues)
    return rule


def _ports_overlap(a: Match, b: Match) -> bool:
    if not a.dst_port or not b.dst_port:
        return True
    return any(alo <= bhi and blo <= ahi for alo, ahi in a.dst_port for blo, bhi in b.dst_port)


def _effective_protocols(m: Match) -> set[str] | None:
    protocols = set(m.protocol) if m.protocol else None
    if m.dst_port:
        protocols = (protocols or set(PORT_PROTOCOLS)) & PORT_PROTOCOLS
    return protocols


def scopes_overlap(a: str, b: str) -> bool:
    return a == SCOPE_ANY or b == SCOPE_ANY or a == b


def matches_overlap(a: Match, b: Match) -> bool:
    """True if some flow could satisfy both selector sets (ML threshold ignored)."""
    if a.dst_net and b.dst_net:
        if not any(x.version == y.version and x.overlaps(y) for x in a.dst_net for y in b.dst_net):
            return False
    if not _ports_overlap(a, b):
        return False
    pa, pb = _effective_protocols(a), _effective_protocols(b)
    if pa is not None and pb is not None and not pa & pb:
        return False
    for key in ("direction", "category"):
        va, vb = getattr(a, key), getattr(b, key)
        if va and vb and not set(va) & set(vb):
            return False
    if a.domain and b.domain:
        if not any(_domains_overlap(x, y) for x in a.domain for y in b.domain):
            return False
    return True


def rules_overlap(a: Rule, b: Rule) -> bool:
    return scopes_overlap(a.scope, b.scope) and matches_overlap(a.match, b.match)


@dataclass(frozen=True)
class ValidationReport:
    rules: tuple[Rule, ...]
    errors: tuple[Issue, ...]
    warnings: tuple[Issue, ...]

    @property
    def ok(self) -> bool:
        return not self.errors

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "errors": [i.to_dict() for i in self.errors],
            "warnings": [i.to_dict() for i in self.warnings],
        }


def overlap_warnings(rules: Iterable[Rule]) -> list[Issue]:
    """Equivalencias, sombras y solapamientos entre reglas habilitadas, en orden estable."""
    enabled = sorted((r for r in rules if r.enabled), key=Rule.sort_key)
    warnings: list[Issue] = []
    for i, a in enumerate(enabled):
        if a.match.is_empty() and a.match.ml_score_min is None:
            warnings.append(
                Issue(a.id, "match", "no_selectors", f"sin selectores: cubre todo {a.scope}")
            )
        for b in enabled[i + 1 :]:
            if not rules_overlap(a, b):
                continue
            same = a.scope == b.scope and a.match == b.match
            if same and a.action == b.action:
                code, text = "equivalent", f"{b.id} es equivalente a {a.id} (misma acción)"
            elif same:
                code, text = (
                    "shadowed",
                    f"{b.id} ({b.action}) tiene los mismos selectores que {a.id} ({a.action}) "
                    f"y nunca gana: precede {a.id}",
                )
            elif a.action != b.action:
                code, text = (
                    "overlap_exception",
                    f"{a.id} ({a.action}) precede a {b.id} ({b.action}) en el tráfico común",
                )
            else:
                code, text = "overlap", f"{a.id} y {b.id} se solapan parcialmente"
            warnings.append(Issue(b.id, "match", code, text, (a.id,)))
    return warnings


def validate_rules(items: Iterable[Any]) -> ValidationReport:
    """Validate a full rule set: per-field errors, repeated IDs and overlap warnings."""
    rules: list[Rule] = []
    errors: list[Issue] = []
    seen: dict[str, int] = {}
    for index, item in enumerate(items):
        rule, issues = parse_rule(item)
        errors.extend(issues)
        raw_id = item.get("id") if isinstance(item, Mapping) else None
        if isinstance(raw_id, str):
            if raw_id in seen:
                errors.append(
                    Issue(
                        raw_id,
                        "id",
                        "duplicate_id",
                        f"id repetido en las posiciones {seen[raw_id]} y {index}",
                    )
                )
            else:
                seen[raw_id] = index
        if rule is not None:
            rules.append(rule)
    if errors:
        return ValidationReport((), tuple(errors), ())
    ordered = tuple(sorted(rules, key=Rule.sort_key))
    return ValidationReport(ordered, (), tuple(overlap_warnings(ordered)))


def require_valid(items: Iterable[Any]) -> ValidationReport:
    report = validate_rules(items)
    if not report.ok:
        raise RuleValidationError(report.errors)
    return report
