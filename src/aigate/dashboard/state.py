"""Pegamento Streamlit compartido por las dos vistas: consola, fuente activa y cachés.

Nada de aquí garantiza seguridad ni idempotencia (eso vive en ``services``/``operations``):
solo evita recalcular MONITOR/SIMULATE en cada rerun y conserva selecciones de la sesión.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import streamlit as st

from . import services, theme
from .services import Console, ConsoleConfig, LoadedSource, Source


@st.cache_resource(show_spinner=False)
def console() -> Console:
    """One application facade per server process (file locks make it multi-session safe)."""
    return Console(ConsoleConfig.from_env())


@st.cache_data(show_spinner=False, max_entries=8)
def _load(_cfg: ConsoleConfig, source: Source, manifest_agent: bool, version: str) -> LoadedSource:
    return services.load_traffic(_cfg, source, manifest_agent)


def sources(cfg: ConsoleConfig) -> list[Source]:
    return services.available_sources(cfg)


def selected_source(cfg: ConsoleConfig) -> Source | None:
    options = {s.id: s for s in sources(cfg)}
    chosen = st.session_state.get("src_id")
    if chosen not in options:
        chosen = next((k for k in options if k == "fixture:events-lab-e7.json"), None)
        chosen = chosen or next(iter(options), None)
        st.session_state["src_id"] = chosen
    return options.get(chosen) if chosen else None


def loaded_source(cfg: ConsoleConfig) -> tuple[LoadedSource | None, str | None]:
    """Active source (cached by id + file version); ``(None, error)`` if it cannot load."""
    source = selected_source(cfg)
    if source is None:
        return None, None
    manifest_agent = st.session_state.get("manifest_agent", True)
    try:
        return _load(cfg, source, manifest_agent, _version(cfg, source)), None
    except services.ConsoleError as error:
        return None, str(error)


def _version(cfg: ConsoleConfig, source: Source) -> str:
    """Cache key that changes when the underlying file changes."""
    path = {
        "fixture": cfg.fixtures_dir / source.key,
        "upload": cfg.uploads_dir / source.key,
        "replay": cfg.processed_root / source.key / "zeek" / "conn.log",
    }[source.kind]
    try:
        stat = path.stat()
    except OSError:
        return "absent"
    return f"{stat.st_mtime_ns}:{stat.st_size}"


def use_model() -> bool:
    return bool(st.session_state.get("use_model", False))


def model(cfg: ConsoleConfig) -> Path | None:
    return services.model_path(cfg, use_model())


@st.cache_data(show_spinner=False, max_entries=16)
def _monitor(
    _console: Console, _loaded: LoadedSource, ref: str, key: str, model: str | None
) -> dict[str, Any]:
    return services.monitor(_console.store, ref, _loaded, Path(model) if model else None)


def monitor(cons: Console, loaded: LoadedSource, ref: str) -> dict[str, Any]:
    """MONITOR cached by source fingerprint, resolved revision identity and model."""
    model_dir = model(cons.cfg)
    identity = services.ref_identity(cons.store, ref)
    key = json.dumps([loaded.fingerprint, identity], sort_keys=True)
    return _monitor(cons, loaded, ref, key, str(model_dir) if model_dir else None)


def flash(kind: str, text: str) -> None:
    """Message shown once on the next run (survives ``st.rerun``)."""
    st.session_state.setdefault("_flash", []).append((kind, text))


def show_flash() -> None:
    """Render pending messages as escaped callouts (never Markdown: they may carry data)."""
    kinds = {"success": "ok", "info": "info", "warning": "warn", "error": "fail"}
    for kind, text in st.session_state.pop("_flash", []):
        theme.html_block(theme.callout(theme.esc(text), kinds.get(kind, "info")))
