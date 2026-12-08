"""Vista **Reglas**: borrador, whitelist/blacklist, revisiones, simulación, aplicación e historial.

La lógica no vive aquí: :class:`~aigate.application.services.rules.RuleService` es la autoridad
sobre el almacén (validación, reconocimiento de regla sin selectores, versión del borrador y
revisión que vio el operador) y :mod:`aigate.application.services.simulation` la de SIMULATE.
Este módulo es presentación y estado de widgets: lee lo que decide el servicio, lo dibuja y
reenvía las acciones. Toda operación de red pasa por ``Console.prepare`` → confirmación
persistida → ``Console.confirm`` (una sola petición por confirmación, reenviable sin segunda
transición).
"""

from __future__ import annotations

import re
from typing import Any

import streamlit as st

from aigate.application.services import simulation
from aigate.application.services.rules import RuleService
from aigate.policy.rules import RuleValidationError
from aigate.policy.store import RevisionConflict, StoreError

from . import operations, services, state, theme, verification
from .services import Console, ConsoleError

KIND_LABELS = {
    "whitelist": "Whitelist (ALLOW)",
    "blacklist": "Blacklist (BLOCK)",
    "deterministic": "Determinista",
    "ml": "ML (solo ALERT/REVIEW)",
}
ACTIONS_BY_KIND = {
    "whitelist": ("ALLOW",),
    "blacklist": ("BLOCK",),
    "deterministic": ("BLOCK", "ALERT", "REVIEW"),
    "ml": ("ALERT", "REVIEW"),
}
SELECTOR_HELP = {
    "dst_net": "IP o red CIDR de destino (IP sola = /32). Traducible a nftables.",
    "dst_port": "Puertos o intervalos a-b de destino; exige protocolo tcp/udp. Traducible.",
    "protocol": "tcp, udp o icmp. Traducible.",
    "direction": "Dirección respecto al perímetro; solo outbound es aplicable en el namespace.",
    "domain": "Nombre observado (TLS SNI o HTTP Host). Exacto o *.base (subdominios, sin el "
    "apex). Solo monitorización: nftables no ve el SNI.",
    "category": "Categoría de servicio (provenance-rules-v1). Solo monitorización.",
    "ml_score_min": "Umbral del score E5 para esta regla (no calibrado). Solo ALERT/REVIEW.",
}
FIELDS = ("id", "kind", "action", "scope", "priority", "enabled", "reason", *SELECTOR_HELP)


# --- utilidades -------------------------------------------------------------------------------


def _short(digest: str | None) -> str:
    return digest[:8] if digest else "—"


def _selectors(match: dict[str, Any]) -> str:
    if not match:
        return theme.badge("sin selectores: todo el ámbito", "warn")
    parts = []
    for key, value in match.items():
        shown = ", ".join(str(v) for v in value) if isinstance(value, list) else str(value)
        parts.append(f"{theme.esc(key)}=<code>{theme.esc(shown)}</code>")
    return "<br>".join(parts)


def _split(text: str) -> list[str]:
    return [p.strip() for p in re.split(r"[,\s]+", text or "") if p.strip()]


def _ports(text: str) -> list[int | str]:
    return [int(p) if p.isdigit() else p for p in _split(text)]


def _field_of(issue_field: str) -> str:
    """``match.dst_net[0]`` → ``dst_net``; unknown paths → general error."""
    name = re.sub(r"\[\d+\]$", "", issue_field).removeprefix("match.")
    return name if name in FIELDS else "_general"


def _service(cons: Console) -> RuleService:
    """El almacén con sus garantías; la vista no muta el ``PolicyStore`` por su cuenta."""
    return RuleService(cons.store)


def _status_bits(cons: Console) -> dict[str, Any]:
    service = _service(cons)
    return {"draft": service.draft(), "status": service.status(), "view": cons.status_view()}


def _network_disabled() -> bool:
    return bool(st.session_state.get("network_ops_disabled"))


# --- editor -----------------------------------------------------------------------------------


def _load_editor(rule: dict[str, Any] | None, version: int) -> None:
    """Prepare widget state for a new or existing rule (only when the editor opens)."""
    rule = rule or {}
    match = rule.get("match", {})
    scope = rule.get("scope", "agent:lab-agent")
    st.session_state.update(
        ed_mode="update" if rule else "add",
        ed_version=version,
        ed_errors={},
        ed_id=rule.get("id", ""),
        ed_kind=rule.get("kind", "blacklist"),
        ed_action=rule.get("action"),
        ed_scope_mode=scope if scope in ("agent:lab-agent", "any") else "otro",
        ed_scope_other=scope.removeprefix("agent:") if scope.startswith("agent:") else "",
        ed_priority=int(rule.get("priority", 100)),
        ed_enabled=bool(rule.get("enabled", True)),
        ed_reason=rule.get("reason", ""),
        ed_dst_net=", ".join(match.get("dst_net", [])),
        ed_dst_port=", ".join(str(p) for p in match.get("dst_port", [])),
        ed_protocol=list(match.get("protocol", [])),
        ed_direction=list(match.get("direction", [])),
        ed_domain=", ".join(match.get("domain", [])),
        ed_category=list(match.get("category", [])),
        ed_ml=float(match.get("ml_score_min", 0.8)),
        ed_ack_all=False,
    )


def _editor_data() -> dict[str, Any]:
    s = st.session_state
    kind = s["ed_kind"]
    scope = (
        s["ed_scope_mode"]
        if s["ed_scope_mode"] != "otro"
        else f"agent:{s['ed_scope_other'].strip()}"
    )
    match: dict[str, Any] = {}
    for key, value in (
        ("dst_net", _split(s["ed_dst_net"])),
        ("dst_port", _ports(s["ed_dst_port"])),
        ("protocol", s["ed_protocol"]),
        ("direction", s["ed_direction"]),
        ("domain", _split(s["ed_domain"])),
        ("category", s["ed_category"]),
    ):
        if value:
            match[key] = value
    if kind == "ml":
        match["ml_score_min"] = float(s["ed_ml"])
    data: dict[str, Any] = {
        "id": s["ed_id"].strip(),
        "kind": kind,
        "priority": int(s["ed_priority"]),
        "enabled": bool(s["ed_enabled"]),
        "reason": s["ed_reason"].strip(),
        "scope": scope,
        "match": match,
    }
    if kind in ("deterministic", "ml"):
        data["action"] = s.get("ed_action") or ACTIONS_BY_KIND[kind][0]
    return data


def _field_error(name: str) -> None:
    for message in st.session_state.get("ed_errors", {}).get(name, []):
        theme.html_block(theme.callout(theme.esc(message), "fail"))


def _submit_rule(cons: Console) -> None:
    data = _editor_data()
    mode, version = st.session_state["ed_mode"], st.session_state["ed_version"]
    acknowledge = bool(st.session_state.get("ed_ack_all"))
    errors: dict[str, list[str]] = {}
    st.session_state["ed_errors"] = errors
    try:
        if mode == "add":
            _service(cons).create(
                data, expected_version=version, acknowledge_empty_selector=acknowledge
            )
        else:
            _service(cons).update(
                data["id"], data, expected_version=version, acknowledge_empty_selector=acknowledge
            )
    except RevisionConflict as error:
        st.session_state["conflict"] = {
            "op": mode,
            "rule": data,
            "seen_version": version,
            "message": str(error),
        }
        state.flash("warning", "Otro escritor cambió el borrador: tu regla se conserva abajo.")
        st.rerun()
    except (RuleValidationError, StoreError) as error:
        issues = getattr(error, "issues", None) or []
        for issue in issues:
            errors.setdefault(_field_of(issue.field), []).append(f"{issue.code}: {issue.message}")
        if not issues:
            errors.setdefault("_general", []).append(str(error))
        st.session_state["ed_errors"] = errors
        return
    state.flash("success", f"Regla {data['id']} guardada en el borrador (sin efecto de red).")
    st.session_state.pop("editor_open", None)
    st.rerun()


@st.dialog("Regla del borrador", width="large")
def rule_editor() -> None:
    cons = state.console()
    selector_schema = _service(cons).schema()
    adding = st.session_state["ed_mode"] == "add"
    theme.html_block(
        '<p class="muted">Los selectores se combinan con <b>Y</b> entre dimensiones y con '
        "<b>O</b> dentro de una lista; un selector vacío no restringe. Guardar aquí solo cambia "
        "el borrador: no instala nada en la red.</p>"
    )
    st.selectbox(
        "Tipo (nivel de precedencia)",
        list(KIND_LABELS),
        key="ed_kind",
        format_func=KIND_LABELS.get,
        help="Precedencia: whitelist → blacklist → determinista → ML → política por defecto. "
        "El nivel manda sobre la prioridad (D-041).",
    )
    _field_error("kind")
    kind = st.session_state["ed_kind"]
    with st.form("rule_form", border=False):
        c1, c2 = st.columns(2)
        c1.text_input(
            "Identificador estable",
            key="ed_id",
            disabled=not adding,
            help="[a-z0-9][a-z0-9._-]{0,63}; único en la revisión.",
        )
        with c1:
            _field_error("id")
        actions = ACTIONS_BY_KIND[kind]
        if len(actions) == 1:
            c2.text_input("Acción", value=actions[0], disabled=True, key=f"ed_fixed_{kind}")
        else:
            if st.session_state.get("ed_action") not in actions:
                st.session_state["ed_action"] = actions[0]
            c2.selectbox(
                "Acción",
                actions,
                key="ed_action",
                help="Las reglas ML solo pueden producir ALERT o REVIEW (D-039).",
            )
        with c2:
            _field_error("action")
        c1, c2, c3 = st.columns([1.4, 1, 1])
        c1.radio(
            "Ámbito",
            ["agent:lab-agent", "any", "otro"],
            key="ed_scope_mode",
            horizontal=True,
            help="agent:<nombre> se aplica en el namespace acreditado de ese agente; any solo "
            "monitoriza (sin punto de aplicación).",
        )
        c1.text_input("Otro agente (si «otro»)", key="ed_scope_other")
        with c1:
            _field_error("scope")
        c2.number_input("Prioridad (menor gana dentro del nivel)", 0, 10000, key="ed_priority")
        with c2:
            _field_error("priority")
        c3.toggle("Habilitada", key="ed_enabled")
        st.text_input("Motivo (obligatorio, visible en cada decisión)", key="ed_reason")
        _field_error("reason")
        theme.html_block('<div class="section-title">Selectores</div>')
        c1, c2 = st.columns(2)
        c1.text_input(
            "Destino IP/CIDR",
            key="ed_dst_net",
            help=SELECTOR_HELP["dst_net"],
            placeholder="10.203.7.1, 192.0.2.0/24",
        )
        with c1:
            _field_error("dst_net")
        c2.text_input(
            "Puertos de destino",
            key="ed_dst_port",
            help=SELECTOR_HELP["dst_port"],
            placeholder="18080, 9000-9010",
        )
        with c2:
            _field_error("dst_port")
        c1.multiselect(
            "Protocolo",
            selector_schema["protocols"],
            key="ed_protocol",
            help=SELECTOR_HELP["protocol"],
            placeholder="cualquiera",
        )
        with c1:
            _field_error("protocol")
        c2.multiselect(
            "Dirección",
            selector_schema["directions"],
            key="ed_direction",
            help=SELECTOR_HELP["direction"],
            placeholder="cualquiera",
        )
        with c2:
            _field_error("direction")
        c1.text_input(
            "Dominio (SNI o HTTP Host)",
            key="ed_domain",
            help=SELECTOR_HELP["domain"],
            placeholder="api.example.com, *.example.org",
        )
        with c1:
            _field_error("domain")
        c2.multiselect(
            "Categoría",
            selector_schema["categories"],
            key="ed_category",
            help=SELECTOR_HELP["category"],
            placeholder="cualquiera",
        )
        with c2:
            _field_error("category")
        if kind == "ml":
            st.number_input(
                "Umbral ML de la regla (score ≥)",
                0.0,
                1.0,
                key="ed_ml",
                step=0.05,
                help=SELECTOR_HELP["ml_score_min"],
            )
            _field_error("ml_score_min")
        st.checkbox(
            "Confirmo que, si dejo todos los selectores vacíos, la regla cubre todo su ámbito",
            key="ed_ack_all",
        )
        _field_error("_general")
        submitted = st.form_submit_button(
            "Añadir al borrador" if adding else "Guardar cambios en el borrador",
            type="primary",
            key="ed_submit",
        )
    if submitted:
        _submit_rule(cons)
        st.rerun(scope="fragment")


@st.dialog("Eliminar regla")
def delete_dialog(rule_id: str, version: int) -> None:
    cons = state.console()
    theme.html_block(
        theme.callout(
            theme.esc(
                f"Se quitará {rule_id} del borrador (versión {version}). La revisión "
                "guardada y la red no cambian hasta guardar y aplicar."
            ),
            "warn",
        )
    )
    if st.button("Eliminar del borrador", type="primary", key="del_confirm"):
        try:
            _service(cons).delete(rule_id, expected_version=version)
        except RevisionConflict as error:
            st.session_state["conflict"] = {
                "op": "delete",
                "rule": {"id": rule_id},
                "seen_version": version,
                "message": str(error),
            }
        except StoreError as error:
            state.flash("error", str(error))
        else:
            state.flash("success", f"Regla {rule_id} eliminada del borrador.")
        st.rerun()


@st.dialog("Guardar revisión")
def save_dialog(base: str | None, version: int) -> None:
    cons = state.console()
    diff = _service(cons).diff("head", "draft")
    theme.html_block(
        theme.kv(
            [
                ("Base del borrador", theme.cell(base or "vacía")),
                ("Versión vista", theme.esc(version)),
                (
                    "Cambios",
                    theme.esc(
                        f"+{len(diff['added'])} · −{len(diff['removed'])} · ~{len(diff['changed'])}"
                    ),
                ),
                ("Efecto de red", theme.esc("ninguno: guardar no aplica")),
            ]
        )
    )
    message = st.text_input(
        "Mensaje de la revisión",
        key="save_msg",
        placeholder="p. ej. blacklist 10.203.7.1 con excepción TCP/18080",
    )
    if st.button(
        "Guardar revisión", type="primary", key="save_confirm", disabled=not message.strip()
    ):
        try:
            result = _service(cons).save(
                message.strip(), expected_head=base, expected_version=version
            )
        except RevisionConflict as error:
            st.session_state["conflict"] = {
                "op": "save",
                "rule": None,
                "seen_version": version,
                "message": str(error),
            }
            state.flash("warning", "No se guardó: otro escritor cambió el borrador o el HEAD.")
        except RuleValidationError as error:
            state.flash(
                "error",
                "Borrador inválido: "
                + "; ".join(f"{i.rule_id}: {i.code} {i.message}" for i in error.issues),
            )
        else:
            summary = result["revision"]
            if result["created"]:
                state.flash(
                    "success",
                    f"Revisión {summary['id']} guardada (digest "
                    f"{summary['digest']}); sin efecto de red.",
                )
            else:
                state.flash("info", f"Sin cambios: {summary['id']} sigue vigente.")
        st.rerun()


@st.dialog("Restaurar revisión")
def restore_dialog(revision: str, head: str | None, version: int, pending: bool) -> None:
    cons = state.console()
    diff = _service(cons).diff("draft", revision)
    theme.html_block(
        theme.callout(
            theme.esc(
                f"Restaurar publica una revisión NUEVA con las reglas de {revision} y "
                "sustituye el borrador. No toca la red (eso es «Revertir aplicación»)."
            ),
            "info",
        )
    )
    if pending:
        theme.html_block(
            theme.callout(
                theme.esc("El borrador tiene cambios sin guardar que se perderán."), "warn"
            )
        )
    theme.html_block(
        theme.kv(
            [
                (
                    "Borrador → restaurada",
                    theme.esc(
                        f"+{len(diff['added'])} · −{len(diff['removed'])} · ~{len(diff['changed'])}"
                    ),
                ),
                ("HEAD visto", theme.cell(head)),
                ("Versión del borrador vista", theme.esc(version)),
            ]
        )
    )
    if st.button(f"Restaurar {revision} como revisión nueva", type="primary", key="rs_confirm"):
        try:
            new = _service(cons).restore(revision, expected_head=head, expected_version=version)
        except RevisionConflict as error:
            st.session_state["conflict"] = {
                "op": "restore",
                "rule": None,
                "seen_version": version,
                "message": str(error),
            }
            state.flash("warning", "No se restauró: el HEAD o el borrador cambiaron.")
        except StoreError as error:
            state.flash("error", str(error))
        else:
            published = new["revision"]["id"]
            state.flash("success", f"{published} publicada con las reglas de {revision}.")
        st.rerun()


# --- confirmación de operaciones de red -------------------------------------------------------


def _any(values: list[Any] | None) -> str:
    """Empty selector in an installable entry means «any», not missing evidence."""
    return theme.esc(", ".join(str(v) for v in values) if values else "cualquiera")


def _entries_table(entries: list[dict[str, Any]], title: str) -> str:
    if not entries:
        return f'<p class="muted">{theme.esc(title)}: ninguna</p>'
    rows = [
        [
            theme.esc(e["rule_id"]),
            theme.badge(e["verdict"], "allow" if e["verdict"] == "accept" else "block"),
            _any(e.get("dst_net")),
            _any(e.get("protocol")),
            _any(e.get("dst_port")),
            theme.esc(", ".join(e.get("exceptions") or []) or "—"),
        ]
        for e in entries
    ]
    return theme.table(
        ("Regla", "Veredicto nft", "Destino", "Proto", "Puertos", "Excepciones"),
        rows,
        caption=title,
    )


@st.dialog("Confirmar operación de red", width="large")
def confirm_dialog(conf_id: str) -> None:
    cons = state.console()
    conf = cons.journal.confirmation(conf_id)
    context = conf["context"]
    kind = conf["kind"]
    namespace = context.get("namespace") or {}
    scope_label = services.scope_label(namespace)
    before = context.get("effective_before")
    theme.html_block(
        theme.callout(
            theme.esc(
                f"{operations.KIND_LABELS[kind]} en el ámbito del agente "
                f"({scope_label.lower()}). Cambia el filtro de AIGate "
                f"({services.capabilities(cons.cfg)['enforcement']}); reglas ajenas y firewall "
                "del host no se tocan."
            ),
            "warn",
        )
    )
    items = [
        ("Agente", theme.esc(context["agent"])),
        (
            scope_label,
            theme.esc(f"{namespace.get('scope_id')} (host {namespace.get('host_scope_id')})"),
        ),
        (
            "Proceso acreditado",
            theme.esc(
                f"pid {context['process']['pid']} · starttime {context['process']['starttime']}"
            ),
        ),
        (
            "Estado actual",
            theme.esc(
                f"{before['revision'] if before else 'sin revisión'} · "
                f"generación {context['token']['generation']} · época "
                f"{context['token']['epoch']}"
            ),
        ),
        ("Estado consultado", theme.esc(context["status_at"])),
        ("Petición", f"<code>{theme.esc(conf['request']['request_id'])}</code>"),
    ]
    if kind == "apply":
        items[3:3] = [
            ("Revisión", theme.esc(context["revision"])),
            (
                "Digest / plan",
                f"<code>{theme.esc(context['digest'])}</code> / "
                f"<code>{theme.esc(context['plan_digest'])}</code>",
            ),
        ]
    elif kind == "rollback":
        items.append(("Revisión que volverá", theme.cell(context.get("target") or "sin tabla")))
    theme.html_block(theme.kv(items))
    if kind == "apply":
        changes = (context.get("preview") or {}).get("changes") or {}
        theme.html_block('<div class="section-title">Se instalarán</div>')
        theme.html_block(_entries_table(changes.get("install", []), "Reglas a instalar"))
        theme.html_block('<div class="section-title">Se retirarán</div>')
        theme.html_block(_entries_table(changes.get("remove", []), "Reglas a retirar"))
        exceptions = [e for e in context["entries"] if e["verdict"] == "accept"]
        theme.html_block('<div class="section-title">Excepciones (accept antes del drop)</div>')
        theme.html_block(_entries_table(exceptions, "Excepciones"))
        excluded = context.get("excluded") or []
        theme.html_block('<div class="section-title">Excluidas (solo monitorización)</div>')
        theme.html_block(
            theme.table(
                ("Regla", "Estado", "Motivo"),
                [
                    [theme.esc(x["rule_id"]), theme.esc(x["status"]), theme.esc(x["reason"])]
                    for x in excluded
                ],
            )
            if excluded
            else '<p class="muted">Ninguna</p>'
        )
        scope = (context.get("preview") or {}).get("scope") or {}
        members = scope.get("sharing_filter") or []
        theme.html_block(
            theme.callout(
                theme.esc(
                    "Limitaciones: el filtro actúa sobre conexiones nuevas salientes por "
                    f"veth-n-e7 de todos los procesos del namespace ({len(members)} "
                    "acreditados en la previsualización); no afecta a loopback ni a "
                    "conexiones ya establecidas."
                ),
                "info",
            )
        )
        if (context.get("preview") or {}).get("already_effective"):
            theme.html_block(
                theme.callout("La revisión ya es la efectiva: no habrá transición.", "info")
            )
    ack = False
    if context.get("removes_all"):
        theme.html_block(
            theme.callout(
                "Esta revisión no instala reglas y <b>retira todos los bloqueos y excepciones "
                "instalados</b> para el agente.",
                "fail",
            )
        )
        ack = st.checkbox("Entiendo que se retiran todas las reglas instaladas", key="ack_rm")
    c1, c2 = st.columns(2)
    with c1, st.container(key="net-confirm"):
        go = st.button(
            f"{operations.KIND_LABELS[kind]} · confirmar",
            type="primary",
            key=f"go_{conf_id}",
            disabled=bool(_network_disabled() or (context.get("removes_all") and not ack)),
            icon=":material/shield:",
        )
    if c2.button("Cancelar", key=f"cancel_{conf_id}"):
        cons.journal.invalidate(conf_id, ["cancelada por el operador"])
        st.session_state.pop("confirm_id", None)
        st.rerun()
    if go:
        try:
            operation = cons.confirm(conf_id, acknowledged_removal=ack)
        except (ConsoleError, operations.ConfirmationError) as error:
            state.flash("error", str(error))
        except operations.OperationInFlight as error:
            state.flash("info", f"{error}: espera su resultado")
        else:
            st.session_state["last_op"] = operation["id"]
            summary = operations.describe_operation(operation)
            state.flash(
                "success" if summary["state"] in ("success", "already") else "warning",
                f"{summary['kind']}: {summary['label']}",
            )
        st.session_state.pop("confirm_id", None)
        st.rerun()


def _open_confirmation(cons: Console, kind: str, ref: str | None = None) -> None:
    try:
        with st.spinner("Consultando al helper (previsualización sin cambios)…"):
            conf = cons.prepare(kind, ref)
    except ConsoleError as error:
        state.flash("error", str(error))
        st.rerun()
    except Exception as error:  # noqa: BLE001 - error del helper/transporte, visible
        state.flash("error", f"{type(error).__name__}: {error}")
        st.rerun()
    st.session_state["confirm_id"] = conf["id"]
    confirm_dialog(conf["id"])


# --- pestañas -----------------------------------------------------------------------------------


def _conflict_banner(cons: Console) -> None:
    conflict = st.session_state.get("conflict")
    if not conflict:
        return
    service = _service(cons)
    draft = service.draft()
    with st.container(key="panel-policy-conflict"):
        theme.panel_head("Conflicto de edición", "Tu cambio se conserva; nada se sobrescribió")
        theme.html_block(
            theme.callout(
                theme.esc(
                    f"{conflict['message']}. Viste la versión {conflict['seen_version']} del "
                    f"borrador; ahora es la {draft['version']} (base {draft['base'] or 'vacía'})."
                ),
                "warn",
            )
        )
        if conflict.get("rule") and conflict["op"] in ("add", "update"):
            current = next((r for r in draft["rules"] if r["id"] == conflict["rule"]["id"]), None)
            c1, c2 = st.columns(2)
            with c1:
                st.caption("Tu cambio (no aplicado)")
                st.json(conflict["rule"], expanded=False)
            with c2:
                st.caption("Versión actual en el borrador")
                st.json(
                    current or {"estado": "la regla no existe en el borrador actual"},
                    expanded=False,
                )
            if st.button(
                f"Aplicar mi cambio sobre la versión {draft['version']}",
                key="conflict_apply",
                type="primary",
            ):
                try:
                    if current is None:
                        # El operador ya reconoció el payload al crearlo: se reaplica tal
                        # cual sobre la versión vigente, sin volver a pedir el reconocimiento.
                        service.create(
                            conflict["rule"],
                            expected_version=draft["version"],
                            acknowledge_empty_selector=True,
                        )
                    else:
                        service.update(
                            conflict["rule"]["id"],
                            conflict["rule"],
                            expected_version=draft["version"],
                            acknowledge_empty_selector=True,
                        )
                except (RevisionConflict, RuleValidationError, StoreError) as error:
                    state.flash("error", str(error))
                else:
                    st.session_state.pop("conflict")
                    state.flash(
                        "success", "Cambio aplicado conscientemente sobre la versión actual."
                    )
                st.rerun()
        if st.button("Descartar mi cambio y seguir con la versión actual", key="conflict_drop"):
            st.session_state.pop("conflict")
            st.rerun()


def _draft_tab(cons: Console, bits: dict[str, Any]) -> None:
    service = _service(cons)
    draft, status = bits["draft"], bits["status"]
    validation = service.validate_draft()
    left, right = st.columns([1.9, 1])
    with left, st.container(key="panel-rules"):
        theme.panel_head(
            "Reglas del borrador",
            "Precedencia: whitelist → blacklist → determinista → ML → por defecto",
        )
        rules = draft["rules"]
        c1, c2 = st.columns([2, 1.3])
        query = c1.text_input(
            "Buscar regla, destino o motivo", key="r_query", placeholder="id, IP, puerto, dominio…"
        )
        kinds = c2.multiselect(
            "Tipo",
            list(KIND_LABELS),
            key="r_kinds",
            format_func=KIND_LABELS.get,
            placeholder="Todos",
        )
        shown = [
            r
            for r in rules
            if (not kinds or r["kind"] in kinds) and (not query or query.lower() in str(r).lower())
        ]
        issues: dict[str, int] = {}
        for item in validation["errors"] + validation["warnings"]:
            issues[item["rule_id"]] = issues.get(item["rule_id"], 0) + 1
        if not rules:
            theme.empty("El borrador no tiene reglas. Crea una whitelist o una blacklist.")
        elif not shown:
            theme.empty("Ninguna regla coincide con la búsqueda.")
        else:
            rows = [
                [
                    f'<div class="name">{theme.esc(r["id"])}</div>'
                    f'<div class="sub">{theme.esc(r["reason"])}</div>',
                    '<div class="stack">'
                    + theme.badge(r["kind"], f"kind-{r['kind']}")
                    + theme.action_badge(r["action"])
                    + "</div>",
                    f"{theme.esc(r['scope'])}"
                    f'<div class="sub">prioridad {theme.esc(r["priority"])}</div>',
                    _selectors(r.get("match", {})),
                    '<div class="stack">'
                    + (
                        theme.badge("habilitada", "ok")
                        if r.get("enabled", True)
                        else theme.badge("deshabilitada", "info")
                    )
                    + (
                        theme.badge(f"{issues[r['id']]} aviso(s)", "warn")
                        if r["id"] in issues
                        else theme.badge("válida", "ok")
                    )
                    + "</div>",
                ]
                for r in shown
            ]
            theme.html_block(
                theme.table(
                    (
                        "Regla y motivo",
                        "Tipo · acción",
                        "Ámbito",
                        "Selectores (Y entre filas)",
                        "Estado",
                    ),
                    rows,
                    caption="Reglas del borrador",
                    wrap=True,
                )
            )
            ids = [r["id"] for r in shown]
            c1, c2, c3, c4 = st.columns([1.6, 1, 1, 1], vertical_alignment="bottom")
            chosen = c1.selectbox("Regla seleccionada", ids, key="r_selected")
            rule = next(r for r in rules if r["id"] == chosen)
            if c2.button("Editar", key="r_edit", icon=":material/edit:", use_container_width=True):
                _load_editor(rule, draft["version"])
                rule_editor()
            enabled = rule.get("enabled", True)
            if c3.button(
                "Deshabilitar" if enabled else "Habilitar", key="r_toggle", use_container_width=True
            ):
                try:
                    service.set_enabled(chosen, not enabled, expected_version=draft["version"])
                except RevisionConflict as error:
                    st.session_state["conflict"] = {
                        "op": "enable",
                        "rule": None,
                        "seen_version": draft["version"],
                        "message": str(error),
                    }
                st.rerun()
            if c4.button(
                "Eliminar", key="r_delete", icon=":material/delete:", use_container_width=True
            ):
                delete_dialog(chosen, draft["version"])
    with right:
        with st.container(key="panel-side-revisions"):
            theme.panel_head("Revisiones", "Guardada, borrador y efectiva")
            view = bits["view"]
            record = view["record"] or {}
            response = record.get("response") or {}
            effective = (response.get("current") or {}).get("effective")
            correlation = view["correlation"]
            theme.html_block(
                theme.kv(
                    [
                        ("HEAD guardado", theme.cell(status["saved_revision"] or "vacía")),
                        ("Base del borrador", theme.cell(draft["base"] or "vacía")),
                        ("Versión del borrador", theme.esc(draft["version"])),
                        (
                            "Cambios pendientes",
                            theme.badge(
                                "sí" if status["draft"]["pending_changes"] else "no",
                                "warn" if status["draft"]["pending_changes"] else "ok",
                            ),
                        ),
                        (
                            "Borrador obsoleto",
                            theme.badge(
                                "sí" if status["draft"]["stale"] else "no",
                                "fail" if status["draft"]["stale"] else "ok",
                            ),
                        ),
                        (
                            "Evaluada en Tráfico",
                            theme.esc(st.session_state.get("monitor_ref", "head")),
                        ),
                        (
                            "Efectiva (helper)",
                            theme.cell(
                                effective["revision"]
                                if effective
                                else ("ninguna" if response.get("ok") else None)
                            ),
                        ),
                        ("Correlación", theme.esc(correlation["label"])),
                        (
                            "Kernel coherente",
                            theme.cell(
                                None
                                if not response
                                else ("sí" if response.get("kernel_consistent") else "no")
                            ),
                        ),
                        ("Consultado", theme.cell(record.get("at"))),
                    ]
                )
            )
        with st.container(key="panel-policy-validation"):
            theme.panel_head("Validación", "Errores por campo y solapamientos")
            rows = [
                [
                    theme.badge("error", "fail"),
                    theme.cell(i["rule_id"]),
                    theme.esc(i["code"]),
                    theme.esc(i["message"]),
                ]
                for i in validation["errors"]
            ] + [
                [
                    theme.badge("aviso", "warn"),
                    theme.cell(i["rule_id"]),
                    theme.esc(i["code"]),
                    theme.esc(i["message"]),
                ]
                for i in validation["warnings"]
            ]
            if rows:
                theme.html_block(
                    theme.table(("Nivel", "Regla", "Código", "Detalle"), rows, wrap=True)
                )
            else:
                theme.empty("Sin errores ni advertencias de solapamiento.")
            diff = service.diff("head", "draft")
            pending = (
                [[theme.badge("+", "ok"), theme.esc(r["id"])] for r in diff["added"]]
                + [[theme.badge("−", "fail"), theme.esc(r["id"])] for r in diff["removed"]]
                + [
                    [
                        theme.badge("~", "warn"),
                        theme.esc(f"{c['rule_id']}: {', '.join(c['fields'])}"),
                    ]
                    for c in diff["changed"]
                ]
            )
            theme.html_block('<div class="section-title">Cambios HEAD → borrador</div>')
            theme.html_block(
                theme.table(("", "Regla"), pending)
                if pending
                else '<p class="muted">Sin cambios pendientes</p>'
            )


def _simulation_tab(cons: Console, bits: dict[str, Any]) -> None:
    cfg = cons.cfg
    loaded, error = state.loaded_source(cfg)
    view = bits["view"]
    correlation = view["correlation"]
    # Etiquetas constantes (Streamlit no reetiqueta opciones de un widget con key); la
    # revisión efectiva reconciliada se indica aparte, nunca se sustituye en silencio.
    bases = {"head": "HEAD guardado", "empty": "Vacía (sin reglas)"}
    bases |= {h["id"]: h["id"] for h in _service(cons).revisions()}
    effective = correlation.get("effective") or {}
    with st.container(key="panel-sim"):
        theme.panel_head(
            "Simulación del borrador", "SIMULATE: mismas funciones que la CLI; sin efecto de red"
        )
        c1, c2, c3 = st.columns([1.4, 1.4, 1], vertical_alignment="bottom")
        options = {s.id: s for s in state.sources(cfg)}
        if options:
            c1.selectbox(
                "Fuente de datos",
                list(options),
                key="src_id",
                format_func=lambda k: options[k].label,
            )
        c2.selectbox("Revisión base", list(bases), key="sim_base", format_func=bases.get)
        if correlation["state"] == "reconciled":
            c2.caption(f"Revisión efectiva reconciliada: {effective['revision']}")
        if correlation["state"] not in ("reconciled", "none", "unknown"):
            theme.html_block(
                theme.callout(
                    theme.esc(
                        f"Revisión efectiva no reconciliada ({correlation['label']}): no se "
                        "ofrece como base; elige una referencia explícita."
                    ),
                    "warn",
                )
            )
        base = st.session_state.get("sim_base", "head")
        model_dir = state.model(cfg)
        with c3:
            run = st.button(
                "Simular borrador",
                type="primary",
                key="sim_run",
                icon=":material/science:",
                use_container_width=True,
            )
        if run:
            try:
                st.session_state["sim"] = simulation.simulate(cons.store, base, loaded, model_dir)
            except (StoreError, ValueError, RuleValidationError) as exc:
                state.flash("error", f"No se pudo simular: {exc}")
                st.rerun()
        if error:
            theme.html_block(theme.callout(theme.esc(error), "fail"))
        sim = st.session_state.get("sim")
        if not sim:
            theme.empty("Pulsa «Simular borrador» para comparar el borrador con la revisión base.")
            return
        current = simulation.simulation_key(cons.store, base, loaded, model_dir)
        stale = simulation.stale_reasons(sim, current)
        if stale:
            theme.html_block(
                theme.callout(
                    theme.esc(
                        "Resultado OBSOLETO: cambió " + ", ".join(stale) + ". Vuelve a simular."
                    ),
                    "warn",
                )
            )
        key = sim["key"]
        theme.html_block(
            theme.kv(
                [
                    ("Simulado", theme.esc(sim["at"])),
                    ("Fuente (huella)", theme.cell(key["source"])),
                    ("Base", theme.esc(f"{key['base']['ref']} · {_short(key['base']['digest'])}")),
                    (
                        "Borrador",
                        theme.esc(
                            f"v{key['candidate']['version']} · {_short(key['candidate']['digest'])}"
                        ),
                    ),
                    ("Modelo ML", theme.cell(key["model"] or "desactivado")),
                ]
            )
        )
    impact, plan = sim["impact"], sim["plan"]
    left, right = st.columns([1.5, 1])
    with left, st.container(key="panel-sim-impact"):
        theme.panel_head("Impacto observado sobre los datos", "Decisiones antes → después")
        if impact is None:
            theme.empty("Sin fuente de datos: el plan es válido pero no hay impacto empírico.")
        else:
            totals = impact["totals"]
            theme.html_block(
                theme.kv(
                    [
                        ("Eventos", theme.esc(f"{totals['events']} ({impact['unit']})")),
                        ("Cambian de decisión", theme.esc(totals["action_changed"])),
                        ("Cambian de explicación", theme.esc(totals["explanation_changed"])),
                        ("Sin cambios", theme.esc(totals["unchanged"])),
                        (
                            "Transiciones",
                            theme.cell(
                                ", ".join(f"{k}: {v}" for k, v in impact["transitions"].items())
                                or None
                            ),
                        ),
                        (
                            "Reglas responsables",
                            theme.cell(
                                ", ".join(
                                    f"{k}: {v}" for k, v in impact["responsible_rules"].items()
                                )
                                or None
                            ),
                        ),
                    ]
                )
            )
            examples = impact["examples"]["action"] + impact["examples"]["explanation"]
            if examples:
                rows = [
                    [
                        theme.esc(c["event_id"]),
                        theme.esc(f"{c['flow']['resp_h']}:{c['flow']['resp_p']}"),
                        theme.action_badge(c["before"]["action"])
                        + " "
                        + theme.esc(c["before"]["rule_id"] or "defecto"),
                        theme.action_badge(c["after"]["action"])
                        + " "
                        + theme.esc(c["after"]["rule_id"] or "defecto"),
                        theme.esc(c["change"]),
                    ]
                    for c in examples
                ]
                theme.html_block(
                    theme.table(
                        ("Evento", "Destino", "Antes", "Después", "Cambio"),
                        rows,
                        caption="Ejemplos",
                    )
                )
            for item in impact["limitations"]:
                theme.html_block(theme.callout(theme.esc(item), "info"))
    with right, st.container(key="panel-side-plan"):
        theme.panel_head("Plan de enforcement", "Traducibilidad de la revisión completa (E7)")
        by_id = {e["rule_id"]: e for e in plan["rules"]}
        install = [
            [
                theme.esc(i + 1),
                theme.esc(r),
                theme.badge(
                    "accept" if by_id[r]["action"] == "ALLOW" else "drop",
                    "allow" if by_id[r]["action"] == "ALLOW" else "block",
                ),
                theme.esc(", ".join(by_id[r]["exceptions"]) or "—"),
            ]
            for i, r in enumerate(plan["install_order"])
        ]
        theme.html_block('<div class="section-title">Instalables (orden previsto)</div>')
        theme.html_block(
            theme.table(("#", "Regla", "Veredicto", "Excepciones"), install)
            if install
            else '<p class="muted">Ninguna regla instalable</p>'
        )
        excluded = [
            [
                theme.esc(e["rule_id"]),
                theme.badge(e["status"], "warn" if e["status"] == "monitor_only" else "info"),
                theme.esc(
                    "; ".join(e["limitations"] + [c["reason"] for c in e["conflicts"]])
                    or e["mechanism"]
                ),
            ]
            for e in plan["rules"]
            if e["status"] != "translatable"
        ] + [
            [theme.esc(x["rule_id"]), theme.badge("deshabilitada", "info"), theme.esc(x["reason"])]
            for x in plan["excluded"]
        ]
        theme.html_block('<div class="section-title">Excluidas y motivos</div>')
        theme.html_block(
            theme.table(("Regla", "Estado", "Motivo"), excluded)
            if excluded
            else '<p class="muted">Ninguna</p>'
        )
        warnings = sim["validation"]["warnings"]
        if warnings:
            theme.html_block('<div class="section-title">Advertencias</div>')
            for w in warnings:
                theme.html_block(
                    theme.callout(theme.esc(f"{w['rule_id']}: {w['message']}"), "warn")
                )
        theme.html_block(theme.callout(theme.esc(plan["summary"]["meaning"]), "info"))
    with st.expander("Tabla selector → decisión → mecanismo → limitación", key="plan-table"):
        rows = [[theme.esc(r[k]) for k in r] for r in plan["selector_table"]]
        theme.html_block(theme.table(tuple(plan["selector_table"][0]), rows))


def _status_panel(cons: Console, view: dict[str, Any]) -> None:
    record = view["record"]
    with st.container(key="panel-apply-status"):
        theme.panel_head("Helper y namespace", "Lectura privilegiada solo cuando la pides")
        if st.button("Consultar estado del helper", key="ap_status", icon=":material/sync:"):
            with st.spinner("Consultando al helper…"):
                cons.refresh_status()
            st.rerun()
        if record is None:
            theme.empty("Sin consultas todavía: MONITOR y SIMULATE no lo necesitan; APPLY sí.")
            return
        response = record.get("response") or {}
        current = response.get("current") or {}
        effective = current.get("effective")
        correlation = view["correlation"]
        identity = record.get("identity") or {}
        items = [
            ("Consultado", theme.esc(record["at"])),
            (
                "Helper",
                theme.badge("responde", "ok")
                if response.get("ok")
                else theme.badge("no disponible", "fail", "ban")
                + " "
                + theme.esc(
                    record.get("error") or (response.get("error") or {}).get("message") or ""
                ),
            ),
            (
                "Versión",
                theme.esc(
                    f"{response.get('helper_version') or '—'} (checkout {services.HELPER_VERSION})"
                ),
            ),
            (
                services.scope_label(response.get("namespace")),
                theme.cell((response.get("namespace") or {}).get("scope_id")),
            ),
            (
                "Agente",
                theme.esc(
                    f"{cons.cfg.agent} · pid {(identity.get('process') or {}).get('pid', '—')}"
                )
                if identity.get("ok")
                else theme.esc(identity.get("problem")),
            ),
            (
                "Ámbito acreditado",
                theme.badge("sí", "ok")
                if response.get("scope_verified")
                else theme.badge("no", "fail"),
            ),
            (
                "Revisión efectiva",
                theme.esc(
                    f"{effective['revision']} · {_short(effective['digest'])} · plan "
                    f"{_short(effective['plan'])}"
                )
                if effective
                else (theme.esc("ninguna") if response.get("ok") else theme.ABSENT),
            ),
            (
                "Correlación",
                theme.badge(
                    correlation["label"],
                    "ok" if correlation["state"] in ("reconciled", "none") else "fail",
                ),
            ),
            (
                "Token",
                theme.esc(f"época {current['token']['epoch']} · generación {current['generation']}")
                if current
                else theme.ABSENT,
            ),
            (
                "Regla instalada (kernel)",
                theme.badge(
                    "coherente con la revisión"
                    if response.get("kernel_consistent")
                    else "no coherente",
                    "info" if response.get("kernel_consistent") else "fail",
                    icon_name="shield",
                )
                if response
                else theme.ABSENT,
            ),
        ]
        theme.html_block(theme.kv(items))
        recovery = current.get("recovery")
        if recovery:
            theme.html_block(
                theme.callout(
                    theme.esc(
                        f"Recuperación {recovery['code']}: {recovery.get('detail')} → "
                        f"{recovery.get('action')}"
                    ),
                    "fail",
                )
            )
        if response.get("reconciled"):
            theme.html_block(
                theme.callout(
                    theme.esc(
                        f"El helper reconcilió una operación pendiente al consultar: "
                        f"{response['reconciled']}"
                    ),
                    "warn",
                )
            )
        members = (response.get("scope") or {}).get("sharing_filter") or []
        if members:
            theme.html_block('<div class="section-title">Procesos que comparten el filtro</div>')
            theme.html_block(
                theme.table(
                    ("PID", "Descendiente", "Comando"),
                    [
                        [
                            theme.esc(m.get("pid")),
                            theme.esc("sí" if m.get("descendant") else "no"),
                            theme.cell(m.get("comm") or m.get("cmdline")),
                        ]
                        for m in members
                    ],
                )
            )
        theme.html_block('<div class="section-title">Comprobaciones previas (G.1)</div>')
        theme.html_block(
            theme.table(
                ("Comprobación", "Resultado", "Detalle"),
                [
                    [
                        theme.esc(c["check"]),
                        theme.badge("ok", "ok", "check")
                        if c["ok"]
                        else theme.badge("falla", "fail", "ban"),
                        theme.cell(c["detail"]),
                    ]
                    for c in view["checks"]
                ],
                wrap=True,
            )
        )


def _operations_panel(cons: Console, view: dict[str, Any]) -> None:
    disabled = _network_disabled()
    with st.container(key="panel-apply-ops"):
        theme.panel_head("Aplicación al namespace", "Previsualizar → confirmar → verificar")
        for op in view["unresolved"]:
            summary = operations.describe_operation(op)
            in_flight = cons.journal.in_flight(op["id"])
            theme.html_block(
                theme.callout(
                    theme.esc(
                        f"{summary['kind']} {summary['id']} · {summary['label']}"
                        + (" (envío en curso)" if in_flight else "")
                        + f" · request_id {summary['request_id']} · intentos {summary['attempts']}"
                    ),
                    "warn",
                )
            )
            with st.container(key=f"net-resolve-{op['id']}"):
                if st.button(
                    "Resolver: reenviar la MISMA petición",
                    key=f"resolve_{op['id']}",
                    disabled=in_flight or disabled,
                    type="primary",
                ):
                    try:
                        result = cons.dispatch(op["id"])
                    except operations.OperationInFlight as error:
                        state.flash("info", str(error))
                    except Exception as error:  # noqa: BLE001 - visible al operador
                        state.flash("error", f"{type(error).__name__}: {error}")
                    else:
                        st.session_state["last_op"] = result["id"]
                        state.flash("info", operations.describe_operation(result)["label"])
                    st.rerun()
        history = [h["id"] for h in _service(cons).revisions()]
        if not history:
            theme.empty("No hay revisiones guardadas: guarda el borrador antes de aplicar.")
        else:
            c1, c2 = st.columns([1.3, 1])
            target = c1.selectbox(
                "Revisión guardada a aplicar",
                history,
                key="ap_rev",
                help="Solo revisiones guardadas rNNNN; una histórica se aplica "
                "únicamente si la eliges aquí.",
            )
            blockers = services.blocking(view["checks"], "apply")
            with c2, st.container(key="net-preview"):
                if st.button(
                    "Previsualizar aplicación",
                    key="ap_preview",
                    type="primary",
                    disabled=disabled or not view["apply_ready"],
                    icon=":material/visibility:",
                    use_container_width=True,
                ):
                    _open_confirmation(cons, "apply", target)
            if blockers or view["unresolved"] or view["record"] is None:
                reasons = [f"{c['check']}: {c['detail']}" for c in blockers]
                if view["record"] is None:
                    reasons = ["consulta el estado del helper"]
                if view["unresolved"]:
                    reasons.append("operación sin resolver")
                theme.html_block(
                    theme.callout(theme.esc("APPLY no disponible: " + "; ".join(reasons)), "warn")
                )
        current = (((view["record"] or {}).get("response") or {}).get("current")) or {}
        c1, c2, c3 = st.columns(3)
        with c1, st.container(key="net-rollback"):
            if st.button(
                "Revertir aplicación",
                key="ap_rollback",
                icon=":material/undo:",
                disabled=disabled
                or not current.get("history")
                or bool(services.blocking(view["checks"], "rollback")),
                use_container_width=True,
                help="Reinstala la revisión efectiva anterior del helper.",
            ):
                _open_confirmation(cons, "rollback")
        with c2, st.container(key="net-cleanup"):
            if st.button(
                "Retirar filtro AIGate",
                key="ap_cleanup",
                icon=":material/delete:",
                disabled=disabled or bool(services.blocking(view["checks"], "cleanup")),
                use_container_width=True,
                help="Borra solo la tabla propia inet aigate_policy del namespace.",
            ):
                _open_confirmation(cons, "cleanup")
        recovery = (current.get("recovery") or {}).get("code")
        if recovery in ("netns_changed", "legacy_unbound"):
            with c3, st.container(key="net-rebind"):
                if st.button(
                    "Vincular namespace recreado",
                    key="ap_rebind",
                    disabled=disabled,
                    use_container_width=True,
                ):
                    _open_confirmation(cons, "rebind")
        theme.html_block(
            theme.table(
                ("Operación", "Efecto"),
                [
                    [
                        theme.esc("Restaurar reglas (Historial)"),
                        theme.esc("crea una revisión lógica; sin efecto de red"),
                    ],
                    [
                        theme.esc("Revertir aplicación"),
                        theme.esc("recupera la revisión efectiva anterior en el namespace"),
                    ],
                    [
                        theme.esc("Retirar filtro AIGate"),
                        theme.esc("elimina solo los objetos propios"),
                    ],
                    [
                        theme.esc("Vincular namespace"),
                        theme.esc(
                            "solo con recuperación netns_changed/legacy_unbound; no instala nada"
                        ),
                    ],
                ],
            )
        )
    last = st.session_state.get("last_op")
    if last:
        try:
            op = cons.journal.operation(last)
        except operations.ConfirmationError:
            return
        summary = operations.describe_operation(op)
        response = op.get("response") or {}
        with st.container(key="panel-events-lastop"):
            theme.panel_head(
                "Resultado de la última operación",
                "Respuesta registrada y estado actual, por separado",
            )
            theme.html_block(
                theme.kv(
                    [
                        ("Operación", theme.esc(f"{summary['kind']} · {summary['id']}")),
                        (
                            "Resultado",
                            theme.badge(
                                summary["label"],
                                "ok" if summary["state"] in ("success", "already") else "warn",
                            ),
                        ),
                        (
                            "Respuesta",
                            theme.badge("histórica (replayed)", "warn")
                            if summary["historical"]
                            else theme.esc("de este envío"),
                        ),
                        ("Helper op_id", theme.cell(summary["helper_op_id"])),
                        (
                            "Error",
                            theme.cell(
                                (summary["error"] or {}).get("message")
                                if summary["error"]
                                else None
                            ),
                        ),
                        (
                            "Acción recomendada",
                            theme.cell(
                                (summary["error"] or {}).get("action") if summary["error"] else None
                            ),
                        ),
                        ("Estado actual", theme.esc("ver «Helper y namespace» (status posterior)")),
                    ]
                )
            )
            with st.expander("Petición y respuesta exactas", key="last-op"):
                st.json({"request": op["request"], "response": response}, expanded=False)


def _evidence_panel(cons: Console, view: dict[str, Any]) -> None:
    lab = cons.cfg.lab()
    with st.container(key="panel-side-verify"):
        theme.panel_head(
            "Verificación de conectividad", "Sondas fijas: agente, hijo y control externo"
        )
        theme.html_block(
            theme.kv(
                [
                    ("Destino", theme.esc(lab.host_ip)),
                    ("Excepción", theme.esc(f"TCP/{lab.allowed_port}")),
                    ("Bloqueado", theme.esc(f"TCP/{lab.blocked_port}")),
                    ("Procesos", theme.esc("FIXTURE agent_probe.py + hijo (no son agentes LLM)")),
                ]
            )
        )
        if st.button(
            "Verificar conectividad",
            key="vf_run",
            icon=":material/network_check:",
            use_container_width=True,
        ):
            with st.spinner("Sondas de laboratorio en curso (sin cambios en el filtro)…"):
                try:
                    evidence = verification.run(cons)
                except Exception as error:  # noqa: BLE001 - visible al operador
                    state.flash("error", f"Verificación no disponible: {error}")
                else:
                    st.session_state["evidence_id"] = evidence["id"]
            st.rerun()
        evidences = cons.journal.evidences(1)
        if not evidences:
            theme.empty("Sin verificaciones. Haz una línea base antes de aplicar.")
            return
        evidence = evidences[0]
        current = verification.is_current(evidence, (view["record"] or {}).get("response"))
        theme.html_block(
            theme.kv(
                [
                    ("Evidencia", theme.esc(f"{evidence['id']} · {evidence['created_at']}")),
                    (
                        "Vigencia",
                        theme.badge("vigente (mismo token)", "ok")
                        if current
                        else theme.badge(
                            "histórica: el estado cambió o no se ha consultado", "warn"
                        ),
                    ),
                    (
                        "Revisión efectiva",
                        theme.cell((evidence.get("effective") or {}).get("revision") or "ninguna"),
                    ),
                    (
                        "Estable durante la sonda",
                        theme.badge("sí", "ok")
                        if evidence["stable"]
                        else theme.badge("no: inconclusa", "fail"),
                    ),
                ]
            )
        )
        kinds = {"block": "fail", "exception": "ok", "reachable": "ok", "external_control": "ok"}
        for item in evidence["verdicts"]:
            kind = kinds[item["kind"]] if item["verified"] else "warn"
            icon_name = "ban" if item["kind"] == "block" else "check"
            detail = "; ".join(item.get("missing") or [])
            port = evidence["endpoints"][f"{item['port']}_port"]
            theme.html_block(
                f"<div>{theme.badge(item['verdict'], kind + ' solid', icon_name)} "
                f'<span class="muted">TCP/{theme.esc(port)}'
                + (f" · regla {theme.esc(item['rule_id'])}" if item.get("rule_id") else "")
                + (f" · falta: {theme.esc(detail)}" if detail else "")
                + "</span></div>"
            )
        probes = evidence["probes"]
        rows = []
        for who, label in (("agent", "Agente"), ("child", "Hijo"), ("external", "Externo")):
            for port in ("allowed", "blocked"):
                p = probes[f"{who}_{port}"]
                ok = bool(p.get("ok"))
                rows.append(
                    [
                        theme.esc(label),
                        theme.esc(port),
                        theme.badge(p.get("outcome"), "ok" if ok else "fail"),
                        theme.cell(p.get("http_status")),
                        theme.cell(p.get("elapsed_ms")),
                    ]
                )
        theme.html_block(
            theme.table(("Quién", "Puerto", "Resultado", "HTTP", "ms"), rows, caption="Sondas")
        )
        delta = evidence["counter_delta"]
        theme.html_block(
            theme.table(
                ("Regla", "Antes", "Después", "Δ paquetes"),
                [
                    [
                        theme.esc(k),
                        theme.esc(evidence["counters_before"].get(k, 0)),
                        theme.esc(evidence["counters_after"].get(k, 0)),
                        theme.esc(v),
                    ]
                    for k, v in delta.items()
                ],
            )
            if delta
            else '<p class="muted">Sin contadores AIGate (no hay tabla propia instalada)</p>'
        )
        with st.expander("Evidencia completa (JSON)", key="evidence-json"):
            st.json(evidence, expanded=False)


def _apply_tab(cons: Console, bits: dict[str, Any]) -> None:
    view = bits["view"]
    left, right = st.columns([1.5, 1])
    with left:
        _operations_panel(cons, view)
        _status_panel(cons, view)
    with right:
        _evidence_panel(cons, view)


def _history_tab(cons: Console, bits: dict[str, Any]) -> None:
    service = _service(cons)
    history = service.revisions()
    draft, status = bits["draft"], bits["status"]
    correlation = bits["view"]["correlation"]
    effective = (correlation.get("effective") or {}).get("revision")
    with st.container(key="panel-history"):
        theme.panel_head("Historial de revisiones", "Guardadas ≠ aplicadas")
        if not history:
            theme.empty("Aún no hay revisiones guardadas.")
        else:
            rows = [
                [
                    f'<div class="name">{theme.esc(h["id"])}</div>'
                    f'<div class="sub">{theme.esc(h["created_at"])}</div>',
                    theme.esc(h["message"]),
                    theme.esc(f"{h['enabled']}/{h['rules']}"),
                    f"<code>{theme.esc(h['digest'])}</code>",
                    theme.esc(h["restored_from"] or "—"),
                    (theme.badge("HEAD", "info") if h["is_head"] else "")
                    + (
                        " " + theme.badge("efectiva", "info", "shield")
                        if h["id"] == effective and correlation["state"] == "reconciled"
                        else ""
                    ),
                ]
                for h in history
            ]
            theme.html_block(
                theme.table(
                    ("Revisión", "Mensaje", "Habilitadas", "Digest", "Restaurada de", "Estado"),
                    rows,
                    caption="Revisiones",
                )
            )
            ids = [h["id"] for h in history]
            c1, c2, c3 = st.columns(3)
            old = c1.selectbox(
                "Comparar desde", ["empty", *ids], key="d_old", index=min(1, len(ids))
            )
            new = c2.selectbox("hasta", ["draft", *ids], key="d_new")
            diff = service.diff(old, new)
            rows = (
                [
                    [theme.badge("+", "ok"), theme.esc(r["id"]), _selectors(r.get("match", {}))]
                    for r in diff["added"]
                ]
                + [
                    [theme.badge("−", "fail"), theme.esc(r["id"]), _selectors(r.get("match", {}))]
                    for r in diff["removed"]
                ]
                + [
                    [
                        theme.badge("~", "warn"),
                        theme.esc(c["rule_id"]),
                        theme.esc(", ".join(c["fields"])),
                    ]
                    for c in diff["changed"]
                ]
            )
            theme.html_block(
                theme.table(("", "Regla", "Detalle"), rows)
                if rows
                else '<p class="muted">Sin diferencias</p>'
            )
            rev = c3.selectbox("Restaurar reglas de", ids, key="rs_rev")
            if c3.button(
                "Restaurar como revisión nueva",
                key="rs_open",
                icon=":material/history:",
                use_container_width=True,
            ):
                restore_dialog(
                    rev,
                    status["saved_revision"],
                    draft["version"],
                    status["draft"]["pending_changes"],
                )
    left, right = st.columns([1.5, 1])
    with left, st.container(key="panel-history-ops"):
        theme.panel_head("Historial de operaciones de red", "Registro persistente de la consola")
        ops = cons.journal.operations(30)
        if not ops:
            theme.empty("Ninguna operación de red registrada.")
        else:
            rows = []
            for op in ops:
                s = operations.describe_operation(op)
                kind = (
                    "ok"
                    if s["state"] == "success"
                    else "info"
                    if s["state"] == "already"
                    else "warn"
                    if not s["resolved"]
                    else "fail"
                )
                rows.append(
                    [
                        theme.esc(s["created_at"]),
                        theme.esc(s["kind"]),
                        theme.esc(s["revision"] or "—"),
                        theme.badge(s["label"], kind),
                        theme.badge("histórica", "warn") if s["historical"] else "",
                        f"<code>{theme.esc(s['request_id'])}</code>",
                        theme.esc(s["attempts"]),
                    ]
                )
            theme.html_block(
                theme.table(
                    ("Momento", "Operación", "Revisión", "Resultado", "", "request_id", "Intentos"),
                    rows,
                    caption="Operaciones",
                    wrap=True,
                )
            )
    with right:
        with st.container(key="panel-side-recoveries"):
            theme.panel_head("Recuperaciones y errores", "Reconciliaciones observadas")
            recoveries = cons.journal.recoveries()[:20]
            if not recoveries:
                theme.empty("Sin recuperaciones registradas.")
            else:
                theme.html_block(
                    theme.table(
                        ("Momento", "Origen", "Reconciliado"),
                        [
                            [theme.esc(r["at"]), theme.esc(r["source"]), theme.esc(r["reconciled"])]
                            for r in recoveries
                        ],
                        wrap=True,
                    )
                )
        with st.container(key="panel-events-evidence"):
            theme.panel_head("Evidencias de conectividad", "Históricas ≠ vigentes")
            response = (bits["view"]["record"] or {}).get("response")
            items = cons.journal.evidences(15)
            if not items:
                theme.empty("Sin evidencias.")
            else:
                theme.html_block(
                    theme.table(
                        ("Momento", "Efectiva", "Veredictos", "Vigencia"),
                        [
                            [
                                theme.esc(e["created_at"]),
                                theme.cell((e.get("effective") or {}).get("revision") or "ninguna"),
                                theme.esc(
                                    ", ".join(
                                        v["verdict"]
                                        for v in e["verdicts"]
                                        if v["kind"] != "external_control"
                                    )
                                ),
                                theme.badge("vigente", "ok")
                                if verification.is_current(e, response)
                                else theme.badge("histórica", "info"),
                            ]
                            for e in items
                        ],
                        wrap=True,
                    )
                )


TABS = {
    "Borrador y reglas": _draft_tab,
    "Simulación": _simulation_tab,
    "Aplicación": _apply_tab,
    "Historial": _history_tab,
}


def render() -> None:
    cons = state.console()
    state.show_flash()
    bits = _status_bits(cons)
    draft, status, view = bits["draft"], bits["status"], bits["view"]
    record = view["record"] or {}
    response = record.get("response") or {}
    effective = (response.get("current") or {}).get("effective")
    theme.topbar(
        "Reglas",
        [
            theme.chip(
                f"BORRADOR v{draft['version']}",
                "warn" if status["draft"]["pending_changes"] else None,
            ),
            theme.chip(f"HEAD {status['saved_revision'] or '—'}"),
            theme.chip(
                f"EFECTIVA {effective['revision'] if effective else '—'}",
                "ok" if view["correlation"]["state"] == "reconciled" else None,
            ),
        ],
    )
    with st.container(key="hero-rules"):
        left, right = st.columns([2.6, 1.4])
        left.html(
            theme.hero_text(
                "Control del perímetro",
                "Reglas y revisiones",
                "Whitelist y blacklist del agente aislado. Guardar crea una revisión sin efecto de "
                "red; aplicarla al namespace exige previsualizar y confirmar.",
            )
        )
        with right:
            c1, c2 = st.columns(2)
            if c1.button(
                "Nueva regla",
                type="primary",
                key="new_rule",
                icon=":material/add:",
                use_container_width=True,
            ):
                _load_editor(None, draft["version"])
                rule_editor()
            if c2.button(
                "Guardar revisión",
                key="save_rev",
                icon=":material/save:",
                use_container_width=True,
                disabled=not status["draft"]["pending_changes"],
            ):
                save_dialog(draft["base"], draft["version"])
    enabled = [r for r in draft["rules"] if r.get("enabled", True)]
    counts = {k: sum(1 for r in enabled if r["kind"] == k) for k in KIND_LABELS}
    head = status["saved_revision"]
    head_digest = _service(cons).revision(head)["digest"] if head else None
    correlation = view["correlation"]
    theme.metrics(
        [
            {
                "label": "REGLAS EN EL BORRADOR",
                "icon": "rules",
                "value": f"{len(enabled)}/{len(draft['rules'])}",
                "trend": f"{counts['whitelist']} whitelist · {counts['blacklist']} blacklist",
                "note": f"versión {draft['version']} · "
                + (
                    "cambios sin guardar"
                    if status["draft"]["pending_changes"]
                    else "sin cambios pendientes"
                ),
            },
            {
                "label": "REVISIÓN GUARDADA",
                "icon": "log",
                "value": head or "—",
                "trend": f"digest {_short(head_digest)}",
                "note": "guardar no aplica cambios de red",
            },
            {
                "label": "REVISIÓN EFECTIVA",
                "icon": "shield",
                "value": effective["revision"]
                if effective
                else ("ninguna" if response.get("ok") else "?"),
                "trend": correlation["label"].split(":")[0],
                "note": f"helper consultado {record['at']}" if record else "helper sin consultar",
            },
        ]
    )
    _conflict_banner(cons)
    # Pestaña con estado (sobrevive a reruns y recargas vía ?tab=…); solo se ejecuta la abierta.
    tabs = st.tabs(list(TABS), key="tab", on_change="rerun", bind="query-params")
    for tab, render_tab in zip(tabs, TABS.values(), strict=True):
        if tab.open:
            with tab:
                render_tab(cons, bits)
    theme.footer(
        "AIGate · AI-aware Network Security Gateway",
        f"Almacén {cons.store.root.name} · laboratorio local",
    )
