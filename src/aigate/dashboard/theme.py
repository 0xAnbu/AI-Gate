"""Sistema de diseño «Abrigo burdeos»: CSS centralizado, iconos lineales y fragmentos HTML.

Las tres texturas originales se sirven localmente desde ``static/`` (Streamlit
``server.enableStaticServing``) y el CSS las referencia por URL: ningún componente incrusta
Base64. Todo valor que procede de datos (eventos, reglas, respuestas del helper) pasa por
:func:`esc` antes de entrar en HTML.
"""

from __future__ import annotations

import html
from collections.abc import Iterable, Sequence
from functools import cache
from pathlib import Path
from typing import Any, Final
from urllib.parse import quote

import streamlit as st

HERE: Final = Path(__file__).resolve().parent
STATIC: Final = HERE / "static"
CSS: Final = HERE / "aigate.css"
#: Iconos lineales del prototipo (``<symbol>`` de AIGate-Abrigo-v3.html). ``st.html`` elimina
#: ``<svg>``, así que se dibujan como máscaras CSS (``mask-image`` con el SVG original) sobre
#: ``currentColor``: mismo trazo de 1,55 px, color del estado y sin peticiones externas.
ICONS: Final[dict[str, str]] = {
    "shield": '<path d="M12 2.5 21 6v6c0 5-4 8-9 10-5-2-9-5-9-10V6z"/><path d="m8 12 3 3 5-6"/>',
    "grid": '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" '
    'height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" '
    'width="7" height="7" rx="1"/>',
    "rules": '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/>'
    '<circle cx="15" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>',
    "activity": '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
    "alert": '<path d="M12 3 2 20h20zM12 9v5m0 3h.01"/>',
    "log": '<path d="M6 3h9l4 4v14H5V3zm8 0v5h5M8 12h8m-8 4h8"/>',
    "network": '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/>'
    '<circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v5M5 16.5v-4h14v4"/>',
    "ban": '<circle cx="12" cy="12" r="9"/><path d="m6 6 12 12"/>',
    "check": '<path d="m5 12 4 4 10-10"/>',
    "chevron": '<path d="m9 6 6 6-6 6"/>',
    "refresh": '<path d="M20 11a8 8 0 1 0-2 6m2-12v6h-6"/>',
    "search": '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
}
ACTION_KIND: Final = {"ALLOW": "allow", "BLOCK": "block", "ALERT": "alert", "REVIEW": "review"}
ABSENT: Final = '<span class="absent">sin dato</span>'


@cache
def _css() -> str:
    return CSS.read_text(encoding="utf-8") + _icon_css()


def _icon_css() -> str:
    rules = []
    for name, body in ICONS.items():
        svg = (
            "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' "
            "stroke='black' stroke-width='1.55' stroke-linecap='round' stroke-linejoin='round'>"
            + body.replace('"', "'")
            + "</svg>"
        )
        uri = "data:image/svg+xml;utf8," + quote(svg, safe="/:=' ")
        rules.append(f'.ic-{name}{{-webkit-mask-image:url("{uri}");mask-image:url("{uri}")}}')
    return "\n".join(rules)


def inject() -> None:
    """Global stylesheet; emitted on every run so it survives reruns and page changes.

    ``st.markdown(..., unsafe_allow_html=True)`` y no ``st.html``: el saneado de ``st.html``
    descarta la hoja completa cuando el CSS contiene construcciones que su analizador no admite
    (comprobado: el nodo ``<style>`` llega vacío y la consola queda sin estilos). El markdown con
    HTML no fiable se emite tal cual y el CSS es contenido propio y versionado.
    """
    st.markdown(f"<style>{_css()}</style>", unsafe_allow_html=True)


def esc(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def cell(value: Any) -> str:
    """Escaped table value; ``None``/empty shown explicitly as missing evidence."""
    if value is None or value == "" or value == []:
        return ABSENT
    if isinstance(value, list | tuple):
        value = ", ".join(str(v) for v in value)
    return esc(value)


def icon(name: str, size: int = 19) -> str:
    if name not in ICONS:
        raise KeyError(name)
    return (
        f'<span class="ic ic-{name}" style="width:{size}px;height:{size}px" '
        'aria-hidden="true"></span>'
    )


def badge(text: Any, kind: str = "info", icon_name: str | None = None, title: str = "") -> str:
    inner = (icon(icon_name, 11) if icon_name else "") + esc(text)
    classes = f"badge {kind}" + (" has-icon" if icon_name else "")
    return f'<span class="{classes}" title="{esc(title)}">{inner}</span>'


def action_badge(action: str | None) -> str:
    """Decision badge (E6). Not an installed rule nor a verified connection."""
    if not action:
        return ABSENT
    return badge(action, ACTION_KIND.get(action, "info"), title=f"decisión {action}")


def callout(text: str, kind: str = "info", icon_name: str = "alert") -> str:
    """``text`` must already be escaped/trusted markup."""
    return f'<div class="callout {kind}">{icon(icon_name, 16)}<div>{text}</div></div>'


def html_block(markup: str) -> None:
    st.html(markup)


def topbar(view: str, chips: Iterable[str]) -> None:
    html_block(
        '<div class="topbar"><div class="crumb">Consola '
        f"{icon('chevron', 13)}<strong>{esc(view)}</strong></div>"
        f'<div class="top-actions">{"".join(chips)}</div></div>'
    )


def chip(text: str, dot: str | None = None) -> str:
    marker = f'<span class="dot {dot}"></span>' if dot else ""
    return f'<span class="chip">{marker}{esc(text)}</span>'


def hero_text(eyebrow: str, title: str, subtitle: str) -> str:
    return (
        f'<div class="eyebrow">{esc(eyebrow)}</div>'
        f'<div class="hero-title textcloth" role="heading" aria-level="1">{esc(title)}</div>'
        f'<p class="hero-sub">{esc(subtitle)}</p>'
    )


def metrics(cards: Sequence[dict[str, str]], target: Any = None) -> None:
    """The three main cards: same original red PNG texture, different crop/scale/flip.

    ``target``: contenedor reservado antes (para mostrarlas bajo la cabecera aunque sus
    cifras se calculen después de los filtros).
    """
    articles = []
    for card in cards:
        trend = f'<span class="trend">{esc(card["trend"])}</span>' if card.get("trend") else ""
        articles.append(
            '<article class="metric">'
            f'<div class="metric-top">{esc(card["label"])}'
            f'<div class="metric-icon">{icon(card["icon"])}</div></div>'
            f'<div class="metric-bottom"><span class="number textcloth">{esc(card["value"])}'
            f"</span>{trend}</div>"
            f'<div class="metric-note">{esc(card["note"])}</div></article>'
        )
    markup = f'<section class="metrics" aria-label="Resumen">{"".join(articles)}</section>'
    (target or st).html(markup)


def panel_head(title: str, subtitle: str = "", tools: str = "") -> None:
    html_block(
        f'<div class="panel-head"><div><h2 class="textcloth">{esc(title)}</h2>'
        + (f"<p>{esc(subtitle)}</p>" if subtitle else "")
        + f'</div><div class="tools">{tools}</div></div>'
    )


def kv(items: Iterable[tuple[str, str]]) -> str:
    """Definition list; values must already be escaped markup."""
    rows = "".join(f"<dt>{esc(k)}</dt><dd>{v}</dd>" for k, v in items)
    return f'<dl class="kv">{rows}</dl>'


def table(
    columns: Sequence[str],
    rows: Iterable[Sequence[str]],
    selected: int | None = None,
    caption: str = "",
    wrap: bool = False,
) -> str:
    """Prototype table; cells must already be escaped markup (use :func:`cell`)."""
    head = "".join(f'<th scope="col">{esc(c)}</th>' for c in columns)
    body = "".join(
        f"<tr{' class=selected' if i == selected else ''}>"
        + "".join(f"<td>{c}</td>" for c in row)
        + "</tr>"
        for i, row in enumerate(rows)
    )
    label = f' aria-label="{esc(caption)}"' if caption else ""
    label += ' class="wrap"' if wrap else ""
    return (
        f'<div class="tablewrap"><table{label}><thead><tr>{head}</tr></thead>'
        f"<tbody>{body}</tbody></table></div>"
    )


def empty(text: str) -> None:
    html_block(f'<div class="empty">{esc(text)}</div>')


def footer(left: str, right: str) -> None:
    html_block(f'<div class="footer"><span>{esc(left)}</span><span>{esc(right)}</span></div>')
