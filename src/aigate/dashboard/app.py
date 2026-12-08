"""Consola web de AIGate (E8): configuración, navegación y marco común de las dos vistas.

Arranque: ``make dashboard`` (o ``python -m aigate.dashboard``), como usuario ordinario y en
127.0.0.1. Vistas: **Tráfico** (``traffic.py``) y **Reglas** (``rules.py``).
"""

from __future__ import annotations

import streamlit as st

from aigate.dashboard import rules, services, state, theme, tour, traffic

st.set_page_config(
    page_title="AIGate — Consola",
    page_icon=":material/shield:",
    layout="wide",
    initial_sidebar_state="expanded",
)
theme.inject()
tour.render()


def _lab_node(cons: services.Console) -> str:
    """Bottom sidebar card: only facts from the last real helper status, with its time."""
    record = cons.journal.last_status()
    response = (record or {}).get("response") or {}
    if record is None:
        dot, title, lines = "", "Helper sin consultar", ["Estado del laboratorio desconocido"]
    elif not response.get("ok"):
        error = record.get("error") or (response.get("error") or {}).get("code")
        dot, title, lines = "fail", "Helper no disponible", [str(error).split(":")[0]]
    else:
        effective = (response.get("current") or {}).get("effective")
        dot = "ok" if response.get("kernel_consistent") else "warn"
        title = "Namespace acreditado" if response.get("scope_verified") else "Helper responde"
        lines = [
            f"Agente {cons.cfg.agent}",
            f"Efectiva: {effective['revision'] if effective else 'ninguna'}",
        ]
    lines.append(f"Consulta: {(record or {}).get('at') or '—'}")
    body = "<br>".join(theme.esc(line) for line in lines)
    return (
        f'<div class="node texture"><div class="node-title"><span class="dot {dot}"></span>'
        f"<span>{theme.esc(title)}</span></div><p>{body}</p></div>"
    )


def _platform_node(cons: services.Console) -> str:
    """Bottom sidebar card: backend activo de cada responsabilidad dependiente del sistema."""
    caps = services.capabilities(cons.cfg)
    rows = [
        f"Plataforma {caps['platform']} · transporte {caps['transport']}",
        f"Ejecución: {caps['execution']}",
        f"Enforcement: {caps['enforcement']}",
        f"Ámbito: {caps['scope']}",
    ]
    body = "<br>".join(theme.esc(row) for row in rows)
    return (
        '<div class="node texture"><div class="node-title">'
        f"<span>Backend activo</span></div><p>{body}</p></div>"
    )


def main() -> None:
    try:
        cons = state.console()
    except services.ConsoleError as error:
        theme.html_block(theme.callout(theme.esc(f"Configuración inválida: {error}"), "fail"))
        st.stop()
    pages = [
        st.Page(traffic.render, title="Tráfico", icon=":material/monitoring:", url_path="trafico"),
        st.Page(rules.render, title="Reglas", icon=":material/rule:", url_path="reglas"),
    ]
    current = st.navigation(pages, position="hidden")
    with st.sidebar:
        theme.html_block(
            '<div class="brand"><div class="brandmark texture">'
            f'{theme.icon("shield", 28)}</div><div class="brand-text">'
            '<div class="brandname textcloth">AI<span style="font-weight:500">Gate</span></div>'
            "<small>NETWORK SECURITY</small></div></div>"
            '<div class="nav-label">Operaciones</div>'
        )
        for page in pages:
            active = "active" if page.url_path == current.url_path else "idle"
            with st.container(key=f"nav-{active}-{page.url_path}"):
                st.page_link(page, label=page.title, icon=page.icon)
        with st.container(key="sidebar-bottom"):
            theme.html_block(_lab_node(cons))
            theme.html_block(_platform_node(cons))
            theme.html_block('<div class="version">AIGATE · E8 · LABORATORIO LOCAL</div>')
    if st.get_option("server.address") not in ("127.0.0.1", "localhost", "::1"):
        theme.html_block(
            theme.callout(
                "La consola debe escuchar solo en loopback: arranca con <code>make dashboard"
                "</code>. Las operaciones de red quedan deshabilitadas.",
                "fail",
            )
        )
        st.session_state["network_ops_disabled"] = True
    if not st.get_option("server.enableStaticServing"):
        theme.html_block(
            theme.callout(
                "Sin <code>server.enableStaticServing</code> no se sirven las texturas del "
                "abrigo: arranca con <code>make dashboard</code>.",
                "warn",
            )
        )
    current.run()


main()
