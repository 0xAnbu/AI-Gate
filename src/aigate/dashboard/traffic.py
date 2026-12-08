"""Vista **Tráfico**: qué se observó, con qué fuente y revisión, y por qué se decidió así.

MONITOR sobre la revisión guardada elegida (``api.run_monitor`` vía ``services``) y replay de
la fuente histórica. Nada de esta vista toca la red: las decisiones BLOCK son decisiones de
política, no bloqueos efectivos, y un evento histórico nunca se asocia a un filtro instalado
después.
"""

from __future__ import annotations

import time
from datetime import UTC, datetime
from typing import Any

import streamlit as st

from ..application.config import ConsoleError
from ..application.services import traffic
from ..application.services.sources import LoadedSource, store_upload
from . import state, theme
from .services import Console

PAGE_SIZE = 25
SPEEDS = {"1×": 1.0, "5×": 5.0, "20×": 20.0, "100×": 100.0}
KIND_CHIP = {
    "fixture": "FIXTURE SINTÉTICO",
    "upload": "FICHERO CARGADO",
    "replay": "REPLAY HISTÓRICO",
}
#: Estados del contexto de ejecución (B.7 de E9) con el tono visual de cada uno.
EXECUTION_TONE = {
    "VERIFIED": "ok",
    "NOT_RUNNING": "",
    "MISMATCH": "fail",
    "UNAVAILABLE": "warn",
    "STALE": "warn",
    "UNSUPPORTED": "",
}
EXECUTION_MEANING = {
    "VERIFIED": "pertenencia al cgroup y al namespace comprobada en el instante indicado",
    "NOT_RUNNING": "la ejecución terminó o no existe",
    "MISMATCH": "la pertenencia observada no es la registrada",
    "UNAVAILABLE": "no se pudo leer la evidencia",
    "STALE": "comprobación anterior: su vigencia no puede garantizarse ahora",
    "UNSUPPORTED": "este entorno no ofrece cgroups v2 con gestor de usuario",
}


def _when(ts: float | None) -> str:
    if ts is None:
        return "sin dato"
    return datetime.fromtimestamp(ts, UTC).strftime("%Y-%m-%d %H:%M:%S")


def _rev(label: str | None) -> str:
    return "vacía (sin reglas)" if label in (None, "empty") else label


def _endpoint(host: str | None, port: int | None) -> str:
    if host is None:
        return theme.ABSENT
    return theme.esc(host) + (f'<div class="sub">:{port}</div>' if port is not None else "")


def _name(decision: dict[str, Any]) -> str:
    observed = decision["observed"]
    if observed["domain_conflict"]:
        return theme.badge("SNI≠Host", "warn", title="nombres discrepantes: dominio desconocido")
    return theme.cell(observed["domain"])


def _scope(decision: dict[str, Any]) -> str:
    scope = decision["scope"]
    kind = {"historical": "info", "external": "allow", "declared": "warn"}.get(
        scope["provenance"], "warn"
    )
    return (
        theme.cell(scope["agent"])
        + f'<div class="sub">{theme.badge(scope["provenance"], kind)}</div>'
    )


def _score(decision: dict[str, Any]) -> str:
    ml = decision["ml"]
    if ml["status"] != "ok":
        return f'<span class="absent">{theme.esc(ml["status"])}</span>'
    return f"{ml['score']:.3f}"


def _row(decision: dict[str, Any]) -> list[str]:
    flow = decision["flow"]
    return [
        theme.esc(_when(decision["ts"])),
        _endpoint(flow["orig_h"], flow["orig_p"]),
        _endpoint(flow["resp_h"], flow["resp_p"]),
        theme.cell(flow["proto"]),
        theme.action_badge(decision["action"]),
        theme.cell(decision["rule_id"] or "por defecto"),
        _scope(decision),
        _name(decision),
        theme.cell(decision["observed"]["category"]),
        _score(decision),
        theme.cell(flow["direction"]),
        theme.cell(_rev(decision["revision"])),
    ]


COLUMNS = (
    "Momento (UTC)",
    "Origen",
    "Destino",
    "Proto",
    "Decisión",
    "Regla",
    "Agente / ámbito",
    "Nombre observado",
    "Categoría",
    "Score ML",
    "Dirección",
    "Revisión",
)


def _source_panel(cons: Console, loaded: LoadedSource | None, error: str | None) -> None:
    cfg = cons.cfg
    with st.container(key="panel-side-source"):
        theme.panel_head("Fuente y modo", "Qué datos se evalúan y con qué revisión")
        options = {s.id: s for s in state.sources(cfg)}
        if not options:
            theme.empty("No hay fuentes disponibles: ni fixtures ni inventario privado.")
            return
        st.selectbox(
            "Fuente de tráfico",
            list(options),
            key="src_id",
            format_func=lambda k: options[k].label,
            help="Solo fuentes listadas por el servidor: fixtures públicos, ficheros cargados "
            "aquí y sesiones del inventario privado (replay).",
        )
        if options[st.session_state["src_id"]].kind == "replay":
            st.toggle(
                "Nombrar el perímetro registrado como lab-agent",
                key="manifest_agent",
                value=True,
                help="Como la CLI documentada (--agent lab-agent). Desactivado: nombre del netns.",
            )
        available = cfg.model_dir.is_dir()
        st.toggle(
            "Evidencia ML (modelo E5)",
            key="use_model",
            disabled=not available,
            help="Score estadístico complementario: no acredita identidad ni bloquea (D-039)."
            if available
            else "No hay bundle E5 en models/flow-classifier: MONITOR sigue siendo determinista.",
        )
        history = [h["id"] for h in cons.store.history()]
        refs = ["head", *history]
        st.selectbox(
            "Revisión evaluada (MONITOR)",
            refs,
            key="monitor_ref",
            # Etiqueta constante: Streamlit no reetiqueta opciones de un widget con key.
            format_func=lambda r: "HEAD guardado" if r == "head" else r,
            help="MONITOR usa revisiones guardadas; el borrador se evalúa en Reglas → Simulación.",
        )
        upload = st.file_uploader(
            "Cargar eventos E6 (JSON, JSONL o YAML, máx. 5 MiB)",
            type=["json", "jsonl", "yaml", "yml"],
            key="upload",
        )
        if upload is not None and st.session_state.get("_uploaded") != upload.file_id:
            st.session_state["_uploaded"] = upload.file_id
            try:
                source = store_upload(cfg, upload.name, upload.getvalue())
            except ConsoleError as exc:
                theme.html_block(theme.callout(theme.esc(str(exc)), "fail"))
            else:
                st.session_state["src_id"] = source.id
                state.flash("success", f"Fichero validado y cargado como {source.key}")
                st.rerun()
        if error:
            theme.html_block(theme.callout(theme.esc(error), "fail"))
        if loaded:
            interval = loaded.interval
            items = [
                ("Origen", theme.esc(KIND_CHIP[loaded.source.kind].lower())),
                ("Detalle", theme.esc(loaded.source.detail)),
                *(
                    [
                        (
                            "Procedencia",
                            theme.esc(
                                f"{(loaded.provenance or {}).get('kind')} · "
                                f"{(loaded.provenance or {}).get('session_id') or 'sin sesión'}"
                            ),
                        )
                    ]
                    if loaded.provenance and loaded.provenance.get("kind")
                    else []
                ),
                (
                    "Intervalo",
                    theme.esc(f"{_when(interval[0])} → {_when(interval[1])}")
                    if interval
                    else theme.ABSENT,
                ),
                ("Cargada", theme.esc(loaded.loaded_at)),
                ("Huella", f"<code>{theme.esc(loaded.fingerprint)}</code>"),
            ]
            if loaded.session:
                items.append(
                    ("Etiqueta experimental", theme.esc(f"{loaded.session['label']} (sesión)"))
                )
            theme.html_block(theme.kv(items))
            for note in loaded.notes:
                theme.html_block(theme.callout(theme.esc(note), "warn"))


def _summary_panel(result: dict[str, Any], shown: int) -> None:
    with st.container(key="panel-policy-summary"):
        theme.panel_head("Resumen de decisiones", "MONITOR: sin efecto de red")
        actions = result["actions"]
        rows = [
            [theme.action_badge(a), theme.esc(actions.get(a, 0))]
            for a in ("ALLOW", "ALERT", "REVIEW", "BLOCK")
        ]
        theme.html_block(theme.table(("Decisión", "Eventos"), rows, caption="Decisiones"))
        categories = traffic.category_counts(result["decisions"])
        theme.html_block(
            theme.table(
                ("Categoría", "Eventos"),
                [[theme.esc(k), theme.esc(v)] for k, v in categories.items()],
                caption="Categorías",
            )
        )
        ml = result["ml"]
        theme.html_block(
            theme.kv(
                [
                    ("Unidad", theme.esc(result["unit"])),
                    ("Total / filtrado", theme.esc(f"{result['events']} / {shown}")),
                    ("Revisión", theme.esc(_rev(result["revision"]))),
                    (
                        "Estado ML",
                        theme.esc(", ".join(f"{k}: {v}" for k, v in ml["states"].items())),
                    ),
                    ("Efecto de red", theme.esc("ninguno (not_applied)")),
                ]
            )
        )
        for reason in ml["reasons"]:
            theme.html_block(theme.callout(theme.esc(reason), "warn"))


def _filters(decisions: list[dict[str, Any]], loaded: LoadedSource) -> list[dict[str, Any]]:
    options = traffic.facet_options(decisions)
    labels = {
        "scope": "Agente / ámbito",
        "category": "Categoría",
        "action": "Decisión",
        "rule": "Regla",
        "protocol": "Protocolo",
        "direction": "Dirección",
    }
    cols = st.columns(3)
    selected = {}
    for index, key in enumerate(traffic.FILTER_KEYS):
        widget_key = f"f_{key}"
        if widget_key in st.session_state:  # descarta valores que esta fuente no tiene
            st.session_state[widget_key] = [
                v for v in st.session_state[widget_key] if v in options[key]
            ]
        with cols[index % 3]:
            selected[key] = st.multiselect(
                labels[key], options[key], key=widget_key, placeholder="Todos"
            )
    time_range = None
    interval = loaded.interval
    if interval and interval[1] > interval[0]:
        span = st.slider(
            "Intervalo (segundos desde el primer flujo)",
            0.0,
            float(interval[1] - interval[0]),
            (0.0, float(interval[1] - interval[0])),
            key=f"f_time_{loaded.fingerprint}",
        )
        if span != (0.0, float(interval[1] - interval[0])):
            time_range = (interval[0] + span[0], interval[0] + span[1])
    return traffic.filter_decisions(decisions, selected, time_range)


def _detail(decision: dict[str, Any], loaded: LoadedSource) -> None:
    flow, observed, scope, ml = (
        decision["flow"],
        decision["observed"],
        decision["scope"],
        decision["ml"],
    )
    enforcement = decision["enforcement"]
    left, right = st.columns(2)
    with left:
        theme.html_block('<div class="section-title">Evidencia determinista</div>')
        theme.html_block(
            theme.kv(
                [
                    ("Evento", f"<code>{theme.esc(decision['event_id'])}</code>"),
                    (
                        "Fuente",
                        theme.esc(f"{decision['origin']['kind']}: {decision['origin']['source']}"),
                    ),
                    ("Momento", theme.esc(_when(decision["ts"]))),
                    (
                        "Origen",
                        theme.cell(
                            f"{flow['orig_h']}:{flow['orig_p']}" if flow["orig_h"] else None
                        ),
                    ),
                    (
                        "Destino",
                        theme.cell(
                            f"{flow['resp_h']}:{flow['resp_p']}" if flow["resp_h"] else None
                        ),
                    ),
                    ("Transporte", theme.cell(flow["proto"])),
                    ("Dirección", theme.cell(flow["direction"])),
                    (
                        "SNI / Host",
                        theme.esc(f"{observed['sni'] or '—'} / {observed['http_host'] or '—'}"),
                    ),
                    ("Servicio Zeek", theme.cell(observed["service"])),
                    ("Categoría", theme.cell(observed["category"])),
                    (
                        "Ámbito",
                        theme.esc(f"{scope['agent'] or 'sin agente'} · {scope['provenance']}"),
                    ),
                    ("Evidencia de ámbito", theme.esc(scope["evidence"])),
                    (
                        "Sesión / flujo / uid",
                        theme.cell(
                            " · ".join(
                                str(x)
                                for x in (flow["session_id"], flow["flow_index"], flow["uid"])
                                if x is not None
                            )
                            or None
                        ),
                    ),
                ]
            )
        )
        theme.html_block('<div class="section-title">Evidencia ML</div>')
        theme.html_block(
            theme.kv(
                [
                    ("Estado", theme.esc(ml["status"])),
                    ("Score", theme.cell(None if ml["score"] is None else f"{ml['score']:.4f}")),
                    (
                        "Clase / umbral",
                        theme.cell(
                            None
                            if ml["predicted_class"] is None
                            else f"{ml['predicted_class']} / {ml['model_threshold']:.3f}"
                        ),
                    ),
                    ("Modelo", theme.cell(ml["model_version"])),
                    ("Motivo", theme.cell(ml["reason"])),
                ]
            )
        )
        theme.html_block('<div class="section-title">Clasificación de la evidencia</div>')
        rows = [
            [theme.esc(c["class"]), theme.esc(c["basis"])]
            for c in traffic.evidence_classes(decision, loaded.session)
        ]
        theme.html_block(theme.table(("Distinción", "Procedencia"), rows, wrap=True))
    with right:
        theme.html_block('<div class="section-title">Decisión</div>')
        theme.html_block(
            theme.kv(
                [
                    ("Decisión", theme.action_badge(decision["action"])),
                    ("Base", theme.esc(decision["basis"])),
                    ("Regla ganadora", theme.cell(decision["rule_id"])),
                    ("Revisión", theme.cell(_rev(decision["revision"]))),
                    ("Motivo", theme.esc(decision["reason"])),
                    (
                        "Sería sin la duda",
                        theme.cell(
                            None
                            if not decision["would_be"]
                            else f"{decision['would_be']['action']} "
                            f"({decision['would_be']['rule_id'] or 'por defecto'})"
                        ),
                    ),
                ]
            )
        )
        if decision["overridden"]:
            theme.html_block('<div class="section-title">Desplazadas por precedencia</div>')
            theme.html_block(
                theme.table(
                    ("Regla", "Tipo", "Acción", "Prioridad", "Perdió frente a"),
                    [
                        [
                            theme.esc(o["rule_id"]),
                            theme.esc(o["kind"]),
                            theme.action_badge(o["action"]),
                            theme.esc(o["priority"]),
                            theme.esc(o["lost_to"]),
                        ]
                        for o in decision["overridden"]
                    ],
                )
            )
        if decision["missing_evidence"]:
            theme.html_block('<div class="section-title">Evidencia ausente</div>')
            theme.html_block(
                theme.table(
                    ("Regla", "Campos", "Cambia la acción", "Exige REVIEW"),
                    [
                        [
                            theme.esc(m["rule_id"]),
                            theme.esc(", ".join(m["fields"])),
                            theme.esc("sí" if m["changes_action"] else "no"),
                            theme.esc("sí" if m["requires_review"] else "no"),
                        ]
                        for m in decision["missing_evidence"]
                    ],
                )
            )
        theme.html_block('<div class="section-title">Traducibilidad y aplicación</div>')
        theme.html_block(
            theme.kv(
                [
                    (
                        "Traducible",
                        theme.badge(
                            "sí" if enforcement["translatable"] else "no",
                            "info" if enforcement["translatable"] else "warn",
                        ),
                    ),
                    ("Significado", theme.esc(enforcement["meaning"])),
                    ("Estado", theme.esc(f"{enforcement['state']} (sin efecto de red)")),
                    (
                        "Resultado de aplicación",
                        theme.esc(
                            "no correlacionable: evento histórico observado antes de cualquier "
                            "filtro; la aplicación solo afecta a conexiones nuevas posteriores"
                        ),
                    ),
                ]
            )
        )
        rows = [[theme.esc(i)] for i in enforcement["impediments"]]
        theme.html_block(theme.table(("Impedimentos y limitaciones",), rows, wrap=True))
    with st.expander("Traza de evaluación (resultado por regla hasta la ganadora)", key="trace"):
        st.json(decision["trace"], expanded=False)


def _execution_panel(execution: dict[str, Any]) -> None:
    """Contexto de ejecución del agente (cgroups v2): registrado frente a observado ahora.

    Solo evidencia: la pertenencia al cgroup no atribuye flujos ni amplía el perímetro de
    enforcement, que sigue siendo el network namespace.
    """
    status = execution["status"]
    with st.expander(f"Contexto de ejecución · {status}", expanded=False, key="exec-context"):
        record = execution.get("record") or {}
        observation = execution.get("observation") or {}
        process = record.get("process") or {}
        cgroup = record.get("cgroup") or {}
        namespace = record.get("network_namespace") or {}
        recorded = record.get("verification") or {}
        agent = record.get("agent") or {}
        rows = [
            ["Agente configurado", theme.cell(agent.get("name") or "—")],
            ["Identificador de ejecución", theme.cell(str(record.get("execution_id") or "—"))],
            [
                "Estado observado ahora",
                theme.cell(f"{status} · {execution['reason']}"),
            ],
            [
                "Registrado en el lanzamiento",
                theme.cell(
                    f"{recorded.get('status') or '—'} · {recorded.get('observed_at') or '—'}"
                ),
            ],
            ["Cgroup (v2)", theme.cell(str(cgroup.get("path") or "—"))],
            [
                "Namespace de red",
                theme.cell(f"{namespace.get('name') or '—'} · {namespace.get('identity') or '—'}"),
            ],
            [
                "Proceso principal",
                theme.cell(
                    f"pid {process.get('pid', '—')} · start {process.get('start_time_ticks', '—')}"
                ),
            ],
            ["Procesos observados", theme.cell(str(observation.get("processes", "—")))],
            ["Última comprobación", theme.cell(str(observation.get("observed_at") or "—"))],
        ]
        theme.html_block(theme.table(("Campo", "Valor"), rows, caption="Contexto de ejecución"))
        theme.html_block(
            '<p class="hint">'
            + theme.esc(EXECUTION_MEANING.get(status, ""))
            + ". La pertenencia al cgroup acredita el contexto, no la conexión: el enforcement "
            "sigue aplicándose al network namespace, y dos procesos del mismo namespace "
            "comparten perímetro.</p>"
        )


def _replay(loaded: LoadedSource, decisions: list[dict[str, Any]]) -> None:
    if st.session_state.get("rp_source") != loaded.fingerprint:
        st.session_state.update(
            rp_source=loaded.fingerprint, rp_started=None, rp_offset=0.0, rp_playing=False
        )
    with st.container(key="panel-events-replay"):
        theme.panel_head(
            "Replay histórico",
            "Reproduce el orden e intervalos de los timestamps; alimenta MONITOR, nunca APPLY",
        )
        # Una sola fila como el prototipo (.row): botones con su ancho natural y el campo de
        # velocidad creciendo a la derecha, alineados por la base.
        with st.container(horizontal=True, key="replay-row", vertical_alignment="bottom"):
            playing = st.session_state["rp_playing"]
            # La velocidad se lee del estado del widget (que se pinta al final, como en el
            # prototipo) para poder calcular la posición antes de los botones.
            speed = SPEEDS[st.session_state.get("rp_speed_label", "5×")]
            position = traffic.replay_position(
                st.session_state["rp_started"], st.session_state["rp_offset"], speed
            )
            if st.button(
                "Iniciar",
                key="rp_start",
                disabled=playing,
                icon=":material/play_arrow:",
            ):
                st.session_state.update(rp_playing=True, rp_started=time.monotonic())
                st.rerun()
            if st.button(
                "Pausar",
                key="rp_pause",
                disabled=not playing,
                icon=":material/pause:",
            ):
                st.session_state.update(rp_playing=False, rp_offset=position, rp_started=None)
                st.rerun()
            if st.button("Reiniciar", key="rp_reset", icon=":material/replay:"):
                st.session_state.update(rp_playing=False, rp_offset=0.0, rp_started=None)
                st.rerun()
            st.selectbox("Velocidad", list(SPEEDS), key="rp_speed_label", index=1)

        def frame() -> None:
            now = traffic.replay_position(
                st.session_state["rp_started"], st.session_state["rp_offset"], speed
            )
            view = traffic.replay_frame(decisions, now)
            if view["done"] and st.session_state["rp_playing"]:
                st.session_state.update(
                    rp_playing=False, rp_offset=view["duration"], rp_started=None
                )
            playing = st.session_state["rp_playing"]
            status = "reproduciendo" if playing else ("terminado" if view["done"] else "en pausa")
            revealed = view["revealed"]
            theme.html_block(
                theme.kv(
                    [
                        ("Origen", theme.esc(f"histórico · {loaded.source.label}")),
                        ("Estado", theme.badge(status, "ok" if playing else "info")),
                        (
                            "Tiempo reproducido",
                            theme.esc(
                                f"{min(now, view['duration']):.1f} s de {view['duration']:.1f} s "
                                f"(velocidad {st.session_state.get('rp_speed_label', '5×')})"
                            ),
                        ),
                        (
                            "Flujos reproducidos",
                            theme.esc(
                                f"{len(revealed)} de {len(decisions) - view['untimed']}"
                                + (f" · {view['untimed']} sin timestamp" if view["untimed"] else "")
                            ),
                        ),
                        ("Modo", theme.esc("MONITOR sobre replay: sin cambios en el firewall")),
                    ]
                )
            )
            if revealed:
                theme.html_block(
                    theme.table(
                        COLUMNS,
                        [_row(d) for d in revealed[-8:][::-1]],
                        caption="Últimos flujos reproducidos",
                    )
                )
            else:
                theme.empty("Replay en el instante 0: pulsa Iniciar para reproducir la fuente.")

        st.fragment(frame, run_every=1.0 if st.session_state["rp_playing"] else None)()


def render() -> None:
    cons = state.console()
    cfg = cons.cfg
    state.show_flash()
    loaded, error = state.loaded_source(cfg)
    execution = cons.execution_view()
    ref = st.session_state.get("monitor_ref", "head")
    if ref != "head" and ref not in {h["id"] for h in cons.store.history()}:
        ref = st.session_state["monitor_ref"] = "head"
    result = state.monitor(cons, loaded, ref) if loaded else None
    source_chip = KIND_CHIP[loaded.source.kind] if loaded else "SIN FUENTE"
    theme.topbar(
        "Tráfico",
        [
            theme.chip("MODO MONITOR", "ok"),
            theme.chip(source_chip),
            *(
                [theme.chip("LAB_DEMO · LABORATORIO", "warn")]
                if (loaded and (loaded.provenance or {}).get("kind") == "LAB_DEMO")
                else []
            ),
            theme.chip(
                f"CONTEXTO {execution['status']}", EXECUTION_TONE.get(execution["status"]) or None
            ),
            theme.chip("LOOPBACK · SIN PRIVILEGIOS"),
        ],
    )
    with st.container(key="hero-traffic"):
        left, right = st.columns([3, 1])
        left.html(
            theme.hero_text(
                "Observación del perímetro",
                "Tráfico observado",
                "Flujos completados de la fuente elegida, evaluados por el motor E6 sobre una "
                "revisión guardada. Decisión ≠ regla instalada ≠ conexión bloqueada.",
            )
        )
        with right:
            if st.button("Recargar fuente", icon=":material/refresh:", key="reload"):
                state._load.clear()
                st.rerun()
    decisions = result["decisions"] if result else []
    shown = decisions
    metrics_slot = st.container(key="metrics-traffic")
    left, right = st.columns([1.9, 1])
    with left:
        with st.container(key="panel-traffic"):
            theme.panel_head(
                "Conexiones analizadas",
                "Unidad: eventos = flujos completados · totales del conjunto completo y filtrado",
            )
            if loaded is None:
                theme.empty(error or "Elige una fuente de tráfico.")
            elif not decisions:
                theme.empty("La fuente no contiene eventos.")
            else:
                shown = _filters(decisions, loaded)
                if not shown:
                    theme.empty("Ningún evento coincide con los filtros.")
                else:
                    pages = max(1, -(-len(shown) // PAGE_SIZE))
                    page = int(st.session_state.get("t_page", 1))
                    page = min(max(page, 1), pages)
                    rows = shown[(page - 1) * PAGE_SIZE : page * PAGE_SIZE]
                    ids = [d["event_id"] for d in rows]
                    selected = st.session_state.get("detail_event")
                    theme.html_block(
                        theme.table(
                            COLUMNS,
                            [_row(d) for d in rows],
                            selected=ids.index(selected) if selected in ids else None,
                            caption="Eventos y decisiones",
                        )
                    )
                    theme.html_block(
                        f'<div class="tablefoot"><span>{len(shown)} de {len(decisions)} '
                        f"eventos (filtrados / total)</span><span>Página {page} de {pages}"
                        "</span></div>"
                    )
                    # Como el prototipo: si todo cabe en una página no hay paginador que mostrar.
                    pager, inspector = (
                        st.columns([1, 3], vertical_alignment="bottom")
                        if pages > 1
                        else (None, st.container())
                    )
                    if pager is not None:
                        with pager:
                            st.number_input("Página", 1, pages, key="t_page")
                    by_id = {d["event_id"]: d for d in shown}
                    inspector.selectbox(
                        "Inspeccionar evento",
                        [None, *ids],
                        key="detail_event",
                        format_func=lambda e: (
                            "— ninguno —"
                            if e is None
                            else f"{_when(by_id[e]['ts'])} · {by_id[e]['flow']['resp_h']}:"
                            f"{by_id[e]['flow']['resp_p']} · {by_id[e]['action']}"
                        ),
                    )
    with right:
        _source_panel(cons, loaded, error)
        if result:
            _summary_panel(result, len(shown))
    if result:
        counts = result["actions"]
        interval = loaded.interval
        span = f"{interval[1] - interval[0]:.0f} s de capturas" if interval else "sin timestamps"
        theme.metrics(
            target=metrics_slot,
            cards=[
                {
                    "label": "FLUJOS OBSERVADOS",
                    "icon": "activity",
                    "value": f"{result['events']}",
                    "trend": f"{len(shown)} filtrados",
                    "note": f"flujos completados · {span}",
                },
                {
                    "label": "DECISIONES BLOCK",
                    "icon": "ban",
                    "value": f"{counts.get('BLOCK', 0)}",
                    "trend": f"{counts.get('ALLOW', 0)} ALLOW",
                    "note": "decisión de política, no bloqueo efectivo",
                },
                {
                    "label": "REVIEW / ALERT",
                    "icon": "alert",
                    "value": f"{counts.get('REVIEW', 0)} / {counts.get('ALERT', 0)}",
                    "trend": f"revisión {_rev(result['revision'])}",
                    "note": "requieren atención del operador",
                },
            ],
        )
    detail = st.session_state.get("detail_event")
    by_id = {d["event_id"]: d for d in decisions}
    if detail in by_id and loaded:
        with st.container(key="panel-events-detail"):
            theme.panel_head("Detalle del evento", "Evidencia, regla, revisión y motivo")
            _detail(by_id[detail], loaded)
    if loaded and decisions:
        _replay(loaded, decisions)
    _execution_panel(execution)
    theme.footer(
        "AIGate · AI-aware Network Security Gateway",
        f"Fuente {loaded.source.label if loaded else '—'} · actualizado "
        f"{loaded.loaded_at if loaded else '—'}",
    )
