# DASHBOARD — Consola web operativa de AIGate (E8)

> Código: `src/aigate/dashboard/`. Diseño visual: `docs/DESIGN_SYSTEM.md`. Contrato de políticas y
> de aplicación consumido: `docs/POLICY.md` (§1–§8 motor E6, §10 helper E7.1). Evidencias del
> recorrido: `docs/evidence/e8/`.


> **Estado (refactor #11).** La consola React es la interfaz de referencia: tokens en
> `frontend/src/styles/` y mapa en `docs/FRONTEND_GUIDE.md`. Este documento describe la
> capa Streamlit, que se conserva como adaptador de compatibilidad mientras dure la
> transición. Los valores de diseño son los mismos: si cambias un token aquí y no allí,
> las dos interfaces divergen y el ticket #28 no podrá cerrarse.
## 1. Qué hace y qué no

Desde el navegador, el operador consulta el tráfico observado y por qué se decidió así (vista
**Tráfico**), crea y edita whitelist/blacklist, simula el borrador, guarda revisiones, las aplica al
namespace del agente de laboratorio, verifica el efecto con conexiones nuevas independientes, consulta
el historial y revierte (vista **Reglas**). Una vez preparado el laboratorio no hace falta terminal
ni editar ficheros.

No es administración remota ni multiusuario: escucha solo en loopback, como el usuario ordinario.
No inventa tráfico en directo: las fuentes son fixtures, ficheros E6 o sesiones históricas (replay).
No reimplementa políticas ni enforcement: cada decisión sale de E6 y cada cambio de red del helper
de E7.1.

## 2. Arranque

| Comando | Para qué |
|---|---|
| `make dashboard` (`python -m aigate.dashboard [--port N]`) | Consola real en `http://127.0.0.1:8501`. Sin helper, modelo ni corpus privado: MONITOR y SIMULATE funcionan; APPLY muestra por qué no está disponible |
| `make dashboard-lab` (`scripts/e8_userns_lab.py serve --port 8599`) | Consola **dentro** del laboratorio en namespace de usuario (kernel y nftables reales, sin sudo) accesible en `http://127.0.0.1:8599` por un puente local. Prueba del recorrido completo sin privilegios; no sustituye a la validación con sudo |
| `unshare -rnm --fork .venv/bin/python scripts/e8_userns_lab.py walkthrough --out F.json` | El mismo recorrido sin navegador, más los escenarios adversos (F17–F37) |

El lanzador (`src/aigate/dashboard/__main__.py`) ejecuta `streamlit run` con la raíz del checkout
como directorio de trabajo, de modo que `.streamlit/config.toml` se aplica venga de donde venga la
invocación. Rechaza direcciones que no sean de loopback y la ejecución como root fuera de un
namespace de usuario.

Configuración del servidor (nunca del navegador):

| Variable | Valor por defecto | Uso |
|---|---|---|
| `AIGATE_POLICY_STORE` | `var/policy` del checkout | Almacén de revisiones E6 (ruta absoluta) |
| `AIGATE_CONSOLE_DIR` | `var/console` del checkout | Registro de confirmaciones, operaciones y evidencias (0700) |
| `AIGATE_ENFORCER_TRANSPORT` | `sudo` | `sudo` = helper instalado (`SudoTransport`); `pipe` = helper Windows por Named Pipe (`PipeTransport`, alias corto `AIGATE_TRANSPORT`, el que fija `scripts/windows/run.ps1`); `userns-lab` = núcleo en proceso, **solo** dentro de un namespace de usuario (lo comprueba) |
| `AIGATE_ENFORCER_LAB_CONFIG` | — | Configuración del núcleo para `userns-lab`; en Windows, `enforcer.json` del que sale `pipe_name` |
| `AIGATE_LAB_RUN_DIR` | `/run/user/<uid>/aigate-e7` (Linux) · `<console>/run` (Windows) | `agent.json`/`agent.sock` del FIXTURE del agente |

## 3. Arquitectura

```text
Navegador (127.0.0.1)
   │  WebSocket de Streamlit (XSRF, CORS, hosts permitidos)
   ▼
app.py ── traffic.py ── rules.py          presentación (sin lógica de negocio)
   │            │            │
   └──── state.py (cachés y selecciones de sesión)
                 ▼
services.py  Console ──────────────┬─ aigate.policy.api (load_source, run_monitor,
   │   fuentes, correlación,       │     run_simulate, run_plan, run_validate) + PolicyStore
   │   preparación/confirmación    ├─ aigate.policy.events.score_events (E5, bundle fijo)
   │                               └─ aigate.enforcement.client.EnforcementClient
operations.py  Journal (disco)              │ SudoTransport → sudo -n aigate-enforcer (root)
verification.py sondas fijas                │ PipeTransport → Named Pipe del helper (Windows)
                                            │ LocalTransport → Enforcer (solo userns-lab)
                                            ▼
                    ámbito del agente · estado propio · nftables (Linux) | WFP (Windows)
```

| Módulo | Responsabilidad |
|---|---|
| `app.py` | Página, navegación (Tráfico / Reglas), menú lateral, comprobaciones de arranque |
| `traffic.py` | Fuentes, resumen, filtros, tabla, detalle de evento, replay |
| `rules.py` | Editor, borrador, revisiones, simulación, plan, aplicación, verificación, historial |
| `services.py` | Única integración con E5/E6/E7.1; `Console` (estado, preparar, confirmar, despachar) |
| `operations.py` | Registro persistente: confirmación → operación → envío idempotente (C03/C04) |
| `verification.py` | Sondas del laboratorio con destinos fijos y veredicto correlacionado (C06) |
| `theme.py`, `aigate.css`, `static/` | Sistema de diseño Abrigo; escapado de todo valor de datos |
| `state.py` | Pegamento Streamlit: consola única por proceso, fuente activa, cachés de MONITOR |

Todo `services`/`operations`/`verification` se prueba sin Streamlit.

## 4. Vista Tráfico

**Fuentes** (`services.available_sources`), solo las que lista el servidor:

| Fuente | Origen | Notas |
|---|---|---|
| Fixture sintético | `fixtures/policy/events-*.json` | `events-lab-e7.json` reproduce la topología del laboratorio (FIXTURE) |
| Fichero cargado | subida JSON/JSONL/YAML ≤ 5 MiB | Se valida con `load_events` y se guarda con nombre por contenido en `var/console/uploads/`; nunca Joblib ni código |
| Replay | `data/processed/dataset_sessions.tsv` (inventario, D-029) | Privado; con manifiesto v2 el ámbito es `historical` (D-043); sin él, `unknown`/`declared` |
| Modelo E5 | `models/flow-classifier` | Solo ese directorio y con su contrato de confianza; ausente o incompatible → MONITOR determinista |

La clave elegida en la web se revalida contra esa lista (una ruta forjada → error).

**Resumen.** Tres tarjetas: flujos observados (total y filtrado; unidad = flujo completado),
**decisiones** BLOCK («decisión de política, no bloqueo efectivo») y REVIEW/ALERT. Paneles con
distribución por decisión y categoría, revisión evaluada, estado ML, intervalo y huella de la fuente.
La revisión evaluada es siempre una revisión **guardada** (el borrador se evalúa en Simulación).

**Filtros**: ámbito/agente, categoría, decisión, regla, protocolo, dirección (Y entre dimensiones,
O dentro de una) e intervalo relativo. Un valor ausente es un valor explícito («sin evidencia»,
«sin dato»); con intervalo, un evento sin timestamp queda fuera. Los filtros se conservan al abrir
el detalle.

**Detalle de evento**: identificador, fuente, evidencia determinista (tupla, SNI/Host, servicio
Zeek, categoría, ámbito y su procedencia), evidencia ML, clasificación de la evidencia (servicio de
IA, contexto de agente histórico, agent-like estadístico, etiqueta experimental de la sesión,
desconocido — cada una con su base), decisión, regla ganadora, reglas desplazadas por precedencia,
evidencia ausente, traducibilidad, impedimentos y traza. «Resultado de aplicación»: un evento
histórico **no** se correlaciona con un filtro instalado después.

**Replay** (`services.replay_frame`): orden e intervalos relativos de los timestamps, iniciar /
pausar / reiniciar / velocidad, con `st.fragment(run_every=1 s)` (sin bucles bloqueantes). Muestra
origen histórico, estado, tiempo reproducido y modo; nunca instala reglas.

**Procedencia de la fuente (E9).** Si el documento de eventos declara `provenance.kind`, la vista lo
muestra en «Fuente y modo» (campo «Procedencia») y añade un chip cuando es `LAB_DEMO`
(`LAB_DEMO · LABORATORIO`): la demo pública nunca se presenta como tráfico de un agente LLM.

**Contexto de ejecución (E9, cgroups v2).** Chip en la barra superior (`CONTEXTO <estado>`) y bloque
desplegable al final de la vista con agente configurado, `execution_id`, estado observado ahora,
estado registrado en el lanzamiento, cgroup, namespace (nombre e identidad), proceso principal
(pid y `start_time`), número de procesos observados y hora de la última comprobación, además de las
limitaciones de atribución. Procede de `Console.execution_view()`: **solo lectura**, sin privilegios,
leyendo el registro `0600` de `$AIGATE_EXECUTION_RECORD` (por defecto `var/console/execution.json`).
Estados: `VERIFIED`, `NOT_RUNNING`, `MISMATCH`, `UNAVAILABLE`, `STALE`, `UNSUPPORTED`. Sin cgroups
la vista sigue operativa y lo dice (`docs/PROCESS_IDENTITY.md`).

## 5. Vista Reglas

**Borrador y reglas.** Tabla con tipo/acción, ámbito, prioridad, selectores, estado y avisos de
validación; editar, habilitar/deshabilitar y eliminar (con confirmación). El editor es un formulario
(no YAML): los campos dependen del tipo (whitelist ALLOW, blacklist BLOCK, determinista
BLOCK/ALERT/REVIEW, ML ALERT/REVIEW — D-039), cada selector explica su semántica y su
traducibilidad, y los errores de `parse_rule` aparecen junto al campo (`port_out_of_range`,
`invalid_cidr`, `ml_action_forbidden`…). Una regla sin selectores exige marcar que cubre todo su
ámbito. Solo existe `domain` (SNI o Host), como en el contrato.

**Revisiones.** HEAD guardado, base y versión del borrador, cambios pendientes HEAD→borrador,
borrador obsoleto, revisión evaluada en Tráfico, revisión efectiva y su correlación, coherencia del
kernel. Toda escritura lleva la versión del borrador que vio el operador
(`add/update/delete_rule`, `set_enabled`, `save_draft(expected_head, expected_version)`,
`restore(rev, expected_head, expected_version)`). Ante `RevisionConflict` el cambio del operador se
conserva, se muestra junto a la versión actual y solo se reaplica con un clic explícito.
Guardar una revisión no toca la red.

**Simulación.** `api.run_simulate` (mismo código que la CLI; `test_web_simulation_equals_cli…`)
del borrador frente a HEAD, vacía o una revisión histórica sobre la fuente elegida, más
`api.run_plan(draft)`: instalables en orden, excluidas con motivo (`monitor_only`, conflictos,
deshabilitadas) y advertencias. El resultado queda ligado a fuente, base, versión/huella del
borrador y modelo, y se marca **obsoleto** si cambia cualquiera. Sin fuente se muestra solo el plan.
La revisión efectiva solo se ofrece como base si está reconciliada.

**Historial.** Revisiones (HEAD, efectiva reconciliada), diferencias entre dos referencias,
restauración lógica (crea una revisión nueva; con precondición de HEAD **y** versión del borrador),
operaciones de red del registro, recuperaciones observadas y evidencias (vigente/histórica).

## 6. Aplicación (APPLY, rollback, cleanup, rebind)

### 6.1. Disponibilidad (G.1)

`Consultar estado del helper` es la única lectura privilegiada que dispara la web por sí misma, y
solo a petición (más la previsualización, el estado posterior a una operación y las dos lecturas de
cada verificación). Puede reconciliar una operación pendiente del helper (C04): si la respuesta trae
`reconciled`, se muestra y se registra.

| Comprobación | apply | rollback | cleanup | rebind |
|---|---|---|---|---|
| helper responde | ✓ | ✓ | ✓ | ✓ |
| `helper_version` = checkout | ✓ | ✓ | ✓ | ✓ |
| agente acreditado (pid + starttime, namespace) | ✓ | ✓ | — | ✓ |
| namespace ≠ host | ✓ | ✓ | ✓ | — |
| sin recuperación bloqueante (`netns_changed`, `legacy_unbound`, `foreign_table`) | ✓ | ✓ | ✓ | — |
| sin `pending` en el helper | ✓ | ✓ | ✓ | ✓ |
| revisión efectiva identificada (ninguna o reconciliada) | ✓ | — | — | — |

`restore_unverified` no bloquea: aplicar o retirar el filtro es cómo se resuelve. Las comprobaciones
se repiten en el servidor (`Console.prepare`), no solo deshabilitando botones.

### 6.2. Recorrido y confirmación

Editar → validar → simular → guardar → **Previsualizar** (`client.preview`, sin mutar) →
confirmación → persistir → enviar → estado efectivo → verificar.

`Console.prepare(kind, rev)` construye la petición **exacta** con el token del estado que vio el
operador (`expected_effective(status)`, sin renovarlo), el proceso acreditado y
`request_id = e8-<id de confirmación>`, y la guarda con su contexto. El diálogo de confirmación
muestra agente, namespace, proceso, revisión, digest y huella del plan, reglas a instalar y a
retirar, excepciones, excluidas, estado actual (revisión, generación, época), momento de la consulta
y limitaciones (todo proceso del namespace comparte el filtro). Una revisión que retira todas las
reglas instaladas exige marcar «Entiendo que se retiran…» (también comprobado en el servidor).

Al confirmar (`Console.confirm`) se revalida el contexto: el último estado consultado conserva el
token, el agente es el mismo proceso, la revisión y su plan no cambiaron. Si algo cambió, la
confirmación queda **invalidada** con el motivo y hay que prepararla de nuevo; nunca se sustituye
por otra revisión ni se renueva el token en silencio.

### 6.3. Registro persistente e idempotencia (C03)

`operations.Journal` en `AIGATE_CONSOLE_DIR` (0700, ficheros 0600, escritura atómica, `flock` solo
en secciones cortas, nunca durante una espera humana):

1. `consume(conf)` convierte la confirmación en **una** operación (mismo id) en una sección crítica:
   un segundo `consume` —doble clic, rerun, recarga, otra pestaña u otro proceso— devuelve la misma.
2. La operación existe en disco con la petición exacta **antes** del primer envío; `dispatch` marca
   `sending` y toma un `flock` no bloqueante por operación (`OperationInFlight` si otro la envía).
3. Mientras una operación del agente no esté resuelta (`persisted`, `sending`, `unknown`,
   `not_delivered`), no se puede consumir otra confirmación.
4. Resolver = reenviar **la misma** petición con el mismo `request_id`: el helper devuelve la
   respuesta registrada (`replayed`), reconcilia la pendiente o la ejecuta una sola vez (POLICY §10.6).

| Estado | Significado |
|---|---|
| `success` | Aplicación exitosa (transición confirmada) |
| `already` | Ya aplicada / ya limpia, sin transición |
| `rejected` | Rechazada (`stale_request`, `scope_*`, `recovery_required`…) con su acción recomendada |
| `failed_restored` / `failed_unverified` / `failed` | Fallida con restauración verificada / sin verificar / estado anterior conservado |
| `unknown` | Timeout o respuesta ilegible: resultado desconocido, se resuelve reenviando |
| `not_delivered` | El helper no llegó a ejecutarse (ausente, sudo denegado) |
| respuesta `historical` | Respuesta registrada de un envío anterior; el estado actual se lee aparte (`status`) |

### 6.4. Operaciones distintas

| Operación | Efecto |
|---|---|
| Restaurar reglas (Historial) | Crea una revisión lógica; sin efecto de red |
| Revertir aplicación | `rollback`: reinstala la revisión efectiva anterior del helper |
| Retirar filtro AIGate | `cleanup`: borra solo `inet aigate_policy` del namespace |
| Vincular namespace | `rebind`: solo con `netns_changed`/`legacy_unbound`; no instala nada |

Todas usan el mismo mecanismo de confirmación, token e idempotencia.

### 6.5. Correlación de la revisión efectiva (C05)

`services.correlate` exige, además del id `rNNNN`, el **digest** de la revisión guardada y la
**huella del plan** recalculada para el mismo agente; muestra época, generación, vínculo de namespace
y namespace fijado. Estados: ninguna, reconciliada, externa (id inexistente en este almacén),
discrepancia (mismo id, otro digest — p. ej. almacén recreado), plan distinto, desconocida (sin
consulta). Solo «ninguna» o «reconciliada» habilitan APPLY o sirven de base de simulación.

## 7. Verificación independiente (C06)

`verification.run` reutiliza las sondas del laboratorio E7: el FIXTURE `agent_probe.py` dentro del
namespace (agente **y** su hijo hacen conexiones nuevas) y un control externo desde el proceso de la
consola en el namespace del host, siempre a `10.203.7.1` TCP/18080 (excepción) y TCP/18443
(bloqueado), fijados en `ConsoleConfig.lab()`. La web no elige host, puerto ni proceso. Arranca el
fixture HTTP sin privilegios si no responde y lee `status` antes y después (contadores y token); no
muta el filtro.

| Veredicto | Condiciones (todas) |
|---|---|
| **bloqueo verificado** | revisión efectiva reconciliada y **estable** (mismo token antes y después), kernel coherente, agente e hijo con `timeout`, control externo conectado al mismo destino, contador del `drop` de la regla ganadora creciendo con los intentos y una **línea base** previa con ese destino alcanzable desde el agente |
| **excepción verificada** | lo anterior aplicable + agente e hijo conectan (HTTP 200) + contador del `accept` crece |
| **conectividad verificada** | sin filtro AIGate: agente, hijo y externo conectan (línea base o recuperación tras rollback) |
| **control externo conserva conectividad** | el proceso fuera del perímetro alcanza el destino bloqueado |

Si el token cambia durante la sonda, la evidencia es **inconclusa** (F37). Cada evidencia se guarda
con tokens, revisión, digest, plan, namespace, contadores antes/después, sondas y veredictos, y se
muestra como «vigente» solo mientras el token del último estado coincide. `connection_verified` del
helper no se usa (siempre `false`). Los procesos del laboratorio son FIXTURES, no agentes LLM.

## 8. Superficie web

`.streamlit/config.toml`: `server.address = 127.0.0.1`, XSRF y CORS activos, `allowedHosts =
[127.0.0.1, localhost]` (DNS rebinding), `enableAgentApi = false`, `enableStaticServing = true`
(texturas locales), sin estadísticas de uso, `maxUploadSize = 5`. Comprobado en
`docs/evidence/e8/web-security.txt`: WebSocket aceptado desde el propio origen (101), rechazado con
Host u Origin ajenos (403), API de agentes 403, escucha solo en 127.0.0.1, proceso del usuario
`kali`; el navegador no hizo peticiones a otros hosts durante el recorrido.

El navegador no decide comandos, ejecutables, argumentos privilegiados, rutas, tablas, namespaces,
destinos de sonda ni procesos: todo eso sale de la configuración del servidor o de root. Todo valor
de datos que entra en HTML pasa por `theme.esc`.

## 9. Pruebas y evidencias

| Prueba | Qué cubre |
|---|---|
| `tests/unit/test_dashboard_operations.py` (8) | F17 doble confirmación, F18 consumo concurrente entre procesos, F19 reinicio, F20/F21 timeout antes/después, envío en curso, caducidad/invalidación/ids forjados, permisos |
| `tests/unit/test_dashboard_services.py` (12) | Fuentes y rutas forjadas, subida, F05 evidencia ausente, F04 filtros, F12 web = CLI y F13 obsolescencia, F10 IP compartida, F11 ML BLOCK y F06 modelo incompatible, F24 sin helper, C05 correlación, F35 replay, escapado HTML, configuración |
| `tests/unit/test_dashboard_ui.py` (3, `AppTest`) | F01 arranque sin helper ni modelo, sin acciones de red disponibles, texturas originales con hashes y sin URLs externas |
| `tests/unit/test_dashboard_userns.py` (2) | `scripts/e8_userns_lab.py walkthrough` con kernel real: 20 comprobaciones (H.1, F14, F17–F23, F25, F26, F28–F33, F37, C03, C05) |
| `tests/unit/test_policy_store.py::test_restore_from_an_old_tab…` | C02 |
| Navegador real (Chromium, `docs/evidence/e8/`) | Recorrido H.1 completo desde la web en el laboratorio userns (§10) |

## 10. Recorrido en navegador (reproducible)

1. `make dashboard-lab` y abrir `http://127.0.0.1:8599`.
2. Reglas → Aplicación → «Consultar estado del helper» → «Verificar conectividad»: línea base
   (`03-linea-base`).
3. Borrador y reglas → «Nueva regla»: blacklist `bl-lab-host` 10.203.7.1 tcp outbound; whitelist
   `wl-lab-18080` 10.203.7.1 tcp/18080 outbound (`04`–`06`).
4. Simulación → «Simular borrador» (`07`); «Guardar revisión» (`08`); la simulación queda obsoleta
   (`09`).
5. Aplicación → «Consultar estado» → «Previsualizar aplicación» → confirmar (`10`).
6. «Verificar conectividad»: excepción verificada, bloqueo verificado, control externo (`11`).
7. Tráfico → detalle de un evento con la revisión aplicada (`12`).
8. «Revertir aplicación» → confirmar (`13`) → «Verificar conectividad»: recuperación (`14`).
9. Historial (`15`); recargar la página: el estado persiste (`16`).

## 11. Limitaciones

- C01 validó el helper vía sudo con el namespace real `aigate-e7`; el recorrido userns es una
  alternativa de laboratorio, no una prueba de sudoers (`docs/HANDOFF.md`).
- Administración local de un operador confiable. Loopback, CORS y XSRF no autentican ni aíslan
  otros procesos locales. El diario operativo no es un registro forense (D-055 y D-058).
- El filtro afecta a todos los procesos del namespace del agente; «solo mi agente» = solo el
  namespace acreditado (POLICY §10.3).
- `request_id` se deduplica en una ventana de 500 peticiones mutantes. Operación antigua sin
  resolver: consultar y correlacionar antes de considerar un reenvío (D-053, POLICY §10.6).
- Los selectores CSS dependen de `streamlit==1.67.0` (DESIGN_SYSTEM §8).
- El replay reproduce MONITOR sobre eventos ya evaluados; la ingesta PCAP/PCAPNG completa es de E9.
- Las texturas Abrigo se aprueban para uso local; no distribuir texturas o derivados sin derechos
  confirmados (D-059 y DESIGN_SYSTEM §2).
