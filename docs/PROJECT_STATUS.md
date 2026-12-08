# PROJECT STATUS — AIGate

> Estado real del repositorio tras implementar la Entrega 9 (validación, demo, instalación y
> cgroups v2) sobre E8 integrada.
>
> Verificación: 2026-12-07
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`
> Base: `main` en `4f5460695ef4c4e62d986fad499e6c83dd7053be` (merge de E8; CI verde, run 47844257373).
> Rama de trabajo: `entrega-9-validacion-demo` (sin push ni merge).
> Estados: **`E9_IMPLEMENTED`**, **`E9_VALIDATED`** en lo que no depende de datos/egreso privados,
> **`E9.1_DONE`** (checkout limpio en host con dependencias de sistema), **`CGROUPS_DONE`**.
> Lo que falta para `E9_DONE` completo está en `docs/VALIDATION.md` §6 y `docs/HANDOFF.md`.
> Distribución de Abrigo no autorizada (D-059).

---

## 1. Auditoría histórica de recogida de datos (E3)

```text
BRANCH:              entrega-3-recogida-de-datos
HEAD:                4a7ab4a data handling (sobre 5eb92d9 cierre correctivo)
WORKTREE:            5 ficheros modificados, 0 nuevos
MANIFEST_VERSION(S): 68 v1 congelados + 98 v2
AGENT_SESSIONS:      68 manifiestos de agente (60 aceptadas + 8 pilotos)
CONTROL_SESSIONS:    30 capturadas, 28 aceptadas, 2 excluidas sin tráfico
PILOT_SESSIONS:      8 procesados, 4 con PCAP
INVENTORY_SESSIONS:  88 (60 agente + 28 control)
CONN_ROWS:           1.341 en las 88 sesiones del inventario
```

## 2. Estado de las entregas

| Entrega | Estado |
|---|---|
| 1 — Diseño y planificación | Completada |
| 2 — Entorno y estructura | **Completada**, integrada en `3ae9f4f` |
| 3 — Dataset y exploración | **Cerrada** salvo la muestra externa: 88 sesiones, manifiesto v2, procedencia exhaustiva, integridad verificada y cinco repeticiones por combinación |
| 3.3 — ISCXVPN2016 | **Pendiente de decisión**; no entra hasta validar el pipeline con datos propios |
| 4 — Feature engineering | **Integrada** en `aeac639` (PR #3): ventanas corregidas, entradas validadas, QA y artefacto reproducible con destinos protegidos |
| 5 — Modelo | **Integrada** en `db94b0c` (PR #4): protocolo por sesión, LR/RF/prior × pesos, D-036, proveedor no visto, bundle verificado e inferencia por CLI (`docs/MODEL_CARD.md`) |
| 6 — Motor de políticas | **Integrada** en `08fc74b` (PR #5); correctivo del plan integrado en `cb7a816` |
| 7 — Enforcement | **Integrada en `0534bde` (PR #6); E7.1 integrada en `aebd615` (PR #7), validación privilegiada 19/19** con helper vía sudo |
| 8 — Consola web | **Integrada en `main`** (`59fdffe`, cierre en `4f54606`; `E8_DONE`): recorrido H.1 en Chromium con helper instalado vía sudo, más evidencia de preservación y limpieza (C01; `docs/HANDOFF.md`) |
| 9 — Validación integral, demo, instalación y cgroups v2 | **Implementada y validada en `entrega-9-validacion-demo`**: instalación con un comando (E9.1), demo pública desde captura real, análisis de errores del modelo e identidad de ejecución por cgroups v2 (`docs/VALIDATION.md`). Pendiente para `E9_DONE`: validación con cliente de IA real (requiere decisión de egreso) |
| 10 — Publicación y defensa | Pendiente (siguiente ciclo) |
| 11 — Portabilidad a Windows | **Implementada en `feature/windows-portability`**: Job Objects, WFP, Pktmon/ETW, helper por Named Pipe, consola y scripts PowerShell. Suite en verde en Linux (542) y en el runner de Windows del CI (476); las operaciones privilegiadas siguen sin acreditar (§3.2i, `docs/WINDOWS_HANDOFF.md`) |

## 3. Estado por componente

### 3.1. Captura y contrato de datos

| Componente | Estado |
|---|---|
| `config/routes.yaml` + `capture/routes.py` | Contrato de cuatro rutas; `assert_route_consistent` |
| `capture/manifest-v2.schema.json` | Contrato único agent/control/pilot/main; `null` en campos ausentes |
| `capture/migrate.py` | v1→v2 determinista e idempotente, no destructiva |
| `capture/backfill.py` | `logs_sha256`, `flow_provenance_counts`, `model_reported_raw`; normaliza `control_id` (`N-06-manual` → `N-06`) |
| `capture/provenance.py` + `config/provenance-rules-v1.yaml` | Seis categorías, exhaustiva, sin atribución de proceso inventada |
| `capture/integrity.py` | Hash y verificación de logs, detección de manipulación |
| `capture/inventory.py` | Inventario de solo lectura |
| `scripts/sanitize_dataset.py` | `migrate`, `controls`, `materialize`, `backfill`, `inventory`, `verify`, `all` |
| `scripts/_dataset_review.py` | Aceptación estructurada y atómica; inventario sin ejecutar Zeek |
| `scripts/dataset.sh` | `capture`, `review`, `accept`, `controls` (N-01…N-07, `N-06-manual`), fixture verificado antes de capturar |

**Idempotencia:** `migrate` y `controls` no rehacen lo que ya existe; una segunda pasada de
`all` informa `0 migrados / 0 controles / 0 materializadas / 0 backfill` y deja el inventario
idéntico. Para regenerar un manifiesto v2 se borra y se vuelve a ejecutar.

**Cuarentena:** `materialize` ejecuta Zeek solo sobre PCAP ya capturados. Si una captura no produce
`conn.log`, la sesión se marca `acceptance.valid: false` con `reason: no_traffic_captured` y la
anomalía correspondiente, y queda fuera del inventario sin borrar el PCAP.

### 3.2. Features

`docs/FEATURES.md`, `features/{schema,zeek,windows,direction,dataset,quality,export}.py`. Once
variables, allowlist, ventanas cerradas de 60 s alineadas con su flujo, `groups = session_id`,
dirección como QA, reconciliación con E3 e integridad, y artefacto `data/processed/features/`
(`make features`), privado, atómico y releíble con `load_artifact()`.

### 3.2b. Modelo (E5)

`src/aigate/models/{evaluation,train,inference}.py`, `make train`, `docs/MODEL_CARD.md`. Partición
congelada por sesión (test ≈25 %, 5 folds de desarrollo), prior/LR/RF × pesos uniformes/por sesión,
umbral y selección solo con scores fuera de fold, D-036 y proveedor no visto en desarrollo, test
evaluado una vez. Bundle privado `models/flow-classifier/` (joblib + metadata + evaluación +
asignación) verificado (propietario/permisos, contrato, versiones, hashes, autocomprobación) antes de
deserializar; `predict()` y CLI con errores distintos para modelo ausente, incompatible y entrada
inválida.

### 3.2c. Motor de políticas (E6)

`src/aigate/policy/{rules,events,engine,store,api,__main__}.py`, `docs/POLICY.md`, fixtures sintéticos
`fixtures/policy/`. Precedencia por nivel whitelist → blacklist → determinista → ML → ALLOW por defecto,
con desempate por prioridad e `id` dentro del nivel y `overridden` (D-041); selectores
coincidente/incompatible/desconocido y REVIEW solo si la duda cambia bloquear↔dejar pasar o puede
activar una regla REVIEW (D-042); ámbito `historical` solo con manifiesto de la sesión y fila coherente
con el perímetro (D-043); SNI y Host separados (D-046); scores E5 unidos por `event_id`
(`session_id:flow_index:uid`) y comprobados por `uid`; traducibilidad de la revisión completa con
exclusión de bloqueos en conflicto (D-044); almacén atómico con `flock`, ruta configurable y guardado
sin cambios como `unchanged` (D-045).

### 3.2d. Enforcement (E7)

`src/aigate/enforcement/{nft,scope,helper,client,demo}.py`, `scripts/{enforcer_install.sh,e7_lab.sh,
e7_demo.py,e7_userns_lab.py}`, `fixtures/agent_probe.py`. Helper root solo con stdlib invocado por una
regla sudo sin argumentos; plan tipado de una revisión guardada → tabla `inet aigate_policy` en el
namespace del agente (guardas de perímetro y conexión nueva, contadores, accept antes de drop);
acreditación por fd del namespace + `pid`/`starttime`/`pidfd`; `expected_effective`, `request_id`,
`pending` + reconciliación, rollback desde historial y cleanup de objetos propios (P-26…P-31).
Correctivo E7.1 (P-32…P-34): una fijación del namespace por petición y rechazo del host en todas
las operaciones; vínculo `binding.netns_id` (cambio → `netns_changed`, sin escribir; `rebind`
explícito); tabla ajena → `foreign_table` sin tocarla; token `{epoch, generation, revision,
digest}`; `request_id` ligado a la huella (`request_id_conflict`, respuestas históricas marcadas +
bloque `current`); `failed_unverified` + `restore_unverified`; estado de E7 migrado; `helper_version`.

### 3.2e. Consola web (E8)

`src/aigate/dashboard/{app,traffic,rules,services,operations,verification,theme,state,__main__}.py`,
`aigate.css`, `static/` (texturas originales), `.streamlit/config.toml`, `scripts/{e8_userns_lab,
extract_abrigo_assets}.py`, `fixtures/policy/events-lab-e7.json` (FIXTURE). MONITOR/SIMULATE/plan con
`aigate.policy.api`; borrador y revisiones con `PolicyStore` y precondiciones de versión (incluida
`restore`, C02); APPLY/rollback/cleanup/rebind por confirmación persistida → operación única →
envío idempotente (`operations.Journal`, C03), reconciliación visible (C04), revisión efectiva
correlacionada por id + digest + plan (C05) y verificación con sondas fijas, token estable, contadores,
control externo y línea base (C06). Decisiones definitivas D-055…D-060.

### 3.2f. Identidad del contexto de ejecución (E9, cgroups v2)

`src/aigate/execution/{__init__,cgroup,identity,__main__}.py` (nuevo): detección de soporte,
contrato versionado `schema_version: 1`, observación actual por `/proc` y CLI
`python -m aigate.execution {launch,verify,show,stop}`. Lanzamiento con unidades transitorias del
gestor de usuario (`systemd-run --user --scope --collect --expand-environment=no`; systemd ≥ 254),
sin privilegios nuevos y sin tocar `/sys/fs/cgroup`. Estados `VERIFIED`, `NOT_RUNNING`, `MISMATCH`,
`UNAVAILABLE`, `STALE`, `UNSUPPORTED`. Integración de solo lectura en la consola
(`Console.execution_view()`, chip y bloque «Contexto de ejecución», `AIGATE_EXECUTION_RECORD`).
Diseño y límites: `docs/PROCESS_IDENTITY.md` (D-062, D-063).

### 3.2g. Demo pública e instalación (E9/E9.1)

`scripts/e9_demo.py` (`prepare`/`clean`) captura tráfico local real en un namespace de usuario con
veth y servidores propios, lo procesa con Zeek y reutiliza los contratos de manifiesto, inventario,
features, eventos E6 y consola; procedencia `LAB_DEMO`, sin ML obligatorio y separada del corpus
(`var/demo/`, ignorado por Git). `linux-launcher.sh` (`make up`) instala y arranca la
consola como usuario ordinario en loopback. `scripts/e9_model_errors.py` resume los errores del
modelo por condición con denominadores. Documentos: `docs/DEMO.md`, `docs/VALIDATION.md` (D-064,
D-065).

### 3.2h. Tutoriales interactivos (E10)

`src/aigate/dashboard/tour_content.py` (inventario de 87 funcionalidades, registro de selectores,
clics permitidos y 10 tutoriales con 88 pasos), `tour.py` (validación, serialización y montaje),
`tour_runtime.js` (overlay, spotlight, tarjeta, teclado, accesibilidad y persistencia en
`localStorage`), estilos en `aigate.css` y `tour.render()` en `app.py`. Tres niveles
(introducción, sección, flujos) con centro de ayuda y botón contextual. Matriz en
`docs/TOUR_COVERAGE.md`, guía en `docs/TOURS.md` (D-067…D-071).

### 3.2i. Portabilidad a Windows (E11)

Rama `feature/windows-portability` (base `e14ac1b`). Núcleo compartido intacto; solo se sustituyen
los componentes dependientes del sistema a través de dos contratos: `aigate.platform` (primitivas) y
`aigate.enforcement.engine.Engine` (motor de enforcement). Detalle, decisiones y procedimiento de
primera prueba en [`docs/WINDOWS_HANDOFF.md`](WINDOWS_HANDOFF.md); decisiones D-072…D-080.

| Componente | Estado |
|---|---|
| `platform/` (capacidades, rutas, confianza, bloqueos `fcntl`/`msvcrt`, instante de creación) | Implementado; probado en Linux |
| `platform/winproc.py` (procesos, tokens, SID, ACL por `ctypes`) | Implementado; sin validar en Windows |
| `platform/winjob.py` (Job Objects, lanzamiento suspendido y bajo identidad dedicada) | Implementado; probado con dobles |
| `enforcement/engine.py` + `engine_nft.py` (contrato de motor y motor Linux extraído del helper) | Implementado; probado contra kernel real en netns |
| `enforcement/wfp.py` (WFP: provider/sublayer, filtros ALE, transacciones, verificación, huella ajena) | Implementado; probado con dobles; sin validar en Windows |
| `enforcement/winpipe.py` + `winhelper.py` (Named Pipe con DACL, SID re-comprobado, helper privilegiado) | Implementado; probado con dobles; sin validar en Windows |
| `execution/winidentity.py` (identidad de ejecución: job + pid + instante + SID) | Implementado; sin validar en Windows |
| `capture/winobs.py`, `wincapture.py`, `pcap2conn.py` (conexiones + ETW, Pktmon, PCAP→`conn.log`) | Implementado; `pcap2conn` probado en Linux; Pktmon/ETW sin validar |
| `windows-launcher.ps1` (comando único: instala lo que falte y arranca) y `scripts/windows/*.ps1` (instalar, arrancar, helper, laboratorio, desinstalar, smoke) | Implementado; el launcher se ejercita en el CI de Windows con `-WhatIf`; los scripts de instalación solo se parsean |
| Consola, persistencia y bloqueos adaptados (`services`, `operations`, `store`, `inference`) | Implementado; probado en Linux |
| CI con runners Linux y Windows | Añadido; el job de Windows quedará demostrado en el primer push autorizado |

### 3.3. Datos

| Componente | Estado |
|---|---|
| `data/manifests/` (v1) | 68 ficheros originales intactos |
| `data/manifests/v2/` | 98 manifiestos (68 agente + 30 control) |
| `data/processed/dataset_sessions.tsv` | 88 sesiones, 1.341 flujos `conn` |
| `data/external/` | Vacío: ISCXVPN2016 no incorporado |
| `data/raw/` | 64 capturas propias + 30 controles; sin modificar |

## 4. Validaciones ejecutadas

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff y formato correctos, **107 passed** |
| `sanitize_dataset.py all` (1.ª pasada) | 0 migrados, 0 controles, 20 materializadas, 2 excluidas sin tráfico, 98 backfill, inventario 88 |
| `sanitize_dataset.py all` (2.ª pasada) | **0 / 0 / 0 / 0**, inventario idéntico |
| `sanitize_dataset.py verify` | **98 verificados, 0 fallos** |
| `build_dataset()` | `X` (1.341, 11), `y` 1.014/327, **88 grupos** |
| Procedencia | 486 `PROVIDER_API`, 72 `PROVIDER_AUX`, 106 `TOOL_LOCAL`, 677 `UNKNOWN_IN_SESSION` = 1.341 |
| Cuarentenas | 2 `N-01` con `no_traffic_captured`, estables entre pasadas |

**Entrega 4 (2026-12-02):**

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff y formato correctos, **169 passed** |
| `make features` ×2 | 98 manifiestos, 88 sesiones (60/28), `X` (1341, 11), `y` 1014/327, 88 grupos; TSV idénticos byte a byte, misma `content_fingerprint` |
| `load_artifact()` | Relectura tipada con huellas verificadas: `X`, `y`, `groups` **exactamente** iguales (`check_exact=True`), en sintético con 1/6 y en el corpus real |
| Destinos de salida | 17 tests con testigos: entradas, ancestros, interior, enlaces, contenido ajeno y respaldos preexistentes intactos |
| Alineación | 83/88 sesiones con `conn.log` no ordenado, 7 con empates; cambian las ventanas de 1.193/1.341 filas, ninguna feature directa |
| Parser | 887/887 logs Zeek reales aceptados por el parser endurecido |
| Duplicados | 0 sesiones, 0 `uid`, 0 capturas compartidas; 3 vectores `X` repetidos (17 filas), 0 entre clases |
| Privacidad | `git check-ignore` confirma `data/processed/features/*` ignorado |
| `sanitize_dataset.py verify` | 98 verificados, 0 fallos; con 0 manifiestos ahora falla (exit 1) |

**Entrega 5 (2026-12-05):**

| Comprobación | Resultado real |
|---|---|
| Entrada | `load_artifact()` → `(1341, 11) {1: 1014, 0: 327} 88`, huella `037c8daa…41db1`; `sanitize_dataset.py verify` 98/0 |
| `make check` | Ruff y formato correctos, **200 passed** (31 nuevos de E5, sintéticos) |
| `make pre-commit` / `git diff --check` | Todos los hooks en verde / sin errores |
| `make train` (datos privados) | Asignación `ca26e21a…`; dev 66 sesiones/982 flujos, test 22/359; elegido RF/session umbral 0,5 antes del test |
| Test congelado | TN 59, FP 29, FN 5, TP 266; FPR 0,330, FNR 0,018, ROC-AUC 0,963; F1 ponderado por sesión 0,938 |
| D-036 | A = 14 (RS ICMPv6 tipo 133), B = 7; filas 1.341/1.327/1.334/1.320; efecto ≤ 0,02 en FPR ponderada |
| Proveedor no visto (dev) | RF/session recall 0,48 / 0,60 / 0,17 (openai/anthropic/deepseek), AUC 0,77–0,80 |
| Recarga en otro proceso | CLI sobre 1.341 flujos: diferencia máxima de score 0,0 frente a `predict()` en proceso; test reproduce 59/29/5/266 |
| Determinismo | Segundo `make train` con la misma asignación: mismo `model_version` `7642d40f828abe3a` |
| Privacidad | `git check-ignore` confirma `models/flow-classifier/*` ignorado |

**Entrega 6 (2026-12-06):**

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff y formato correctos, **247 passed** (47 de E6, sintéticos: `test_policy_{engine,ml_events,store}.py`) |
| `pre-commit run --files` (cambiados y nuevos) / `git diff --check` | Hooks en verde (el autoformato de `ruff-format` sobre el bloque Python de `docs/MODEL_CARD.md` era preexistente en la base y queda incluido) / sin errores |
| Recorrido CLI (`docs/POLICY.md` §8) | Procesos separados: 1/3 cambia de acción, 1/3 de explicación, 1/3 igual; plan `translatable` `[wl-lab-8443, bl-lab-dst]` (revisión traducible al filtro de red, pendiente de acreditar el ámbito en vivo); SNI `ALLOW/BLOCK/REVIEW` y `bl-shared-ip` excluido del plan; `restore` → `r0003`; guardado sin cambios → `created: false`, exit 2; `status` con `$AIGATE_POLICY_STORE` desde `/` |
| CLI = API | `monitor`, `simulate`, `plan` en subproceso idénticos a `api.run_*` (test) |
| Replay privado + modelo real | Sesión `20261201T100245Z-anthropic-claude-f1-r1`: 18 flujos, ámbito `historical` 18/18 (filas coherentes con `veth-h-s01`/`10.203.1.2`), ML `ok` 18/18 (`7642d40f828abe3a`), diferencia máxima de score 0,0 frente a `predict()` sobre el artefacto E4 y mismo orden de `uid` |
| Simulación privada | `empty` → whitelist `api.anthropic.com` + blacklist `160.79.104.10/32` + ML ALERT ≥ 0,9: 4/18 cambian de acción (`ALLOW→ALERT` 3, `ALLOW→BLOCK` 1: `mcp-proxy.anthropic.com` en la misma IP), 10 de explicación, 4 sin cambios; blacklist excluida del plan por conflicto con la excepción por SNI. Los 6 flujos DNS UDP/53: selector de nombre incompatible (4 ALLOW, 2 ALERT, 0 REVIEW); en los 10 flujos a `api.anthropic.com`, `overridden` muestra la blacklist y la regla ML perdedoras |

**Correctivo E6 (2026-12-06), sobre `08fc74b`, sintético:**

| Comprobación | Resultado real |
|---|---|
| Reproducción antes (CLI, almacén temporal, misma revisión guardada) | Caso A REVIEW/ALERT: `install_order ['bl-lab-dst']`, el `drop` listaba `wl-lab-8443` como excepción sin instalarla. Caso B `scope any`: `accept` con `agent=None` antes del `drop` |
| Nuevos tests contra el motor de la base | 4 fallan (A ×2, B, control disjunto/deshabilitado); el control nominal pasa |
| Después (§7 del prompt: init, import, validate, save, monitor, plan, simulate; todos exit 0) | Nominal: `[wl-lab-8443 accept, bl-lab-dst drop]`, ambos `lab-agent`. A: 8443 REVIEW/ALERT, 443 BLOCK con `translatable: false`, `bl-lab-dst` `monitor_only` con conflicto `wl-lab-8443`, `install_order []`. B: 8443 ALLOW, ambas `monitor_only`, sin condiciones. Disjunto: `[bl-otro-destino]`. Excepción deshabilitada: `[bl-otro-destino, bl-lab-dst]`. SNI con `events-sni-otro.json`: `install_order []`. `effective_state` `not_applied` en todos |
| `pytest tests/unit/test_policy_*.py` | **53 passed** (6 nuevos) |
| `make check` | Ruff y formato correctos, **253 passed**, 0 skipped |
| CI | La del merge base (`08fc74b`) la reporta el revisor como verde; la del correctivo no existe hasta el push |

**Entrega 7 (2026-12-06):**

| Comprobación | Procedencia | Resultado real |
|---|---|---|
| `pytest tests/unit/test_policy_*.py` | unitarias | 53 passed |
| `pytest tests/unit/test_enforcement_*.py` | unitarias (40) + kernel en namespace de usuario (3) | 43 passed |
| `make check` | todo | Ruff y formato correctos, **296 passed, 0 skipped** |
| `unshare -rnm --fork … scripts/e7_userns_lab.py` | kernel 7.1.5 y nftables 1.1.7 reales, sin sudo | Recorrido 16/16: línea base; apply verificado; agente e hijo alcanzan 18080 y `timeout` en 18443; externo alcanza ambos; contadores drop/accept ≥2; reintento `replayed` y `already_effective`; 5 rechazos sin mutar; sustitución por revisión con conflicto retira el drop; rollback; reapertura coherente; cleanup repetible; huellas de host simulado y tabla ajena intactas. Escenarios: fallo kernel→registro reconciliado, kernel desconocido restaurado, namespace sustituido → `failed_restored`, namespace = host, uid no autorizado y tabla ajena rechazados |
| Copia instalada simulada (`/usr/bin/python3 -IB`) | sin root | Solo stdlib + 3 módulos propios; `not_root` y rechazo de argumentos |
| Recorrido con sudo (`enforcer_install.sh`, `e7_lab.sh`, `e7_demo.py run`) | **laboratorio privilegiado** | **19/19**, helper `e4bb55d55e63d4c1` instalado desde `8aac275`; criterio del historial incluido en `59fdffe` |
| CI | — | La de `cb7a816` la reporta el revisor como verde; la de E7 no existe hasta el push |

**Entrega 8 (2026-12-06), rama `entrega-8-consola-web` sobre `aebd615`:**

| Comprobación | Procedencia | Resultado real |
|---|---|---|
| Base: `make check`, `unshare -rnm … e7_userns_lab.py` + `extract` | referencia antes de cambiar nada | 308 passed; recorrido E7.1 19/19, escenarios conformes, `helper_version` `e4bb55d55e63d4c1` |
| C02 reproducido en `PolicyStore` antes de corregir | sintético | `restore` con el HEAD visto descartaba la edición pendiente de otra pestaña (`EDICION_DE_A_PERDIDA`); el test nuevo fallaba (`TypeError` sin `expected_version`) |
| `pytest tests/unit/test_policy_*.py` | unitarias | 54 passed |
| `pytest tests/unit/test_dashboard_*.py` | unitarias + `AppTest` + kernel en userns | 25 passed (8 operaciones, 12 servicios, 3 UI, 2 userns) |
| `make check` | todo | Ruff y formato correctos, **334 passed** |
| `unshare -rnm --fork … scripts/e8_userns_lab.py walkthrough` | kernel 7.1.5 y nftables 1.1.7 reales, sin sudo | **20/20**: línea base, simulación, guardar sin efecto de red, doble confirmación (una transición), correlación, excepción, bloqueo verificado, control externo, F28, rollback y recuperación, reinicio (F19), timeout antes/después (F20/F21/F23), confirmación concurrente entre procesos (F18), ABA (F22), revisión vacía (F29), cambio durante la sonda (F37), namespace = host (F25), tabla ajena y host simulado intactos (F26) |
| Navegador real (Chromium) contra `make dashboard-lab` | kernel real en userns, sin sudo | Recorrido H.1 completo por clics (capturas `docs/evidence/e8/01`–`16`); 0 peticiones a hosts externos |
| `make dashboard` sin helper | usuario `kali`, loopback | Arranca; MONITOR/SIMULATE operativos; APPLY no disponible con motivo (`helper_missing`); WebSocket con Host/Origin ajenos → 403; API de agentes → 403 (`docs/evidence/e8/web-security.txt`) |
| Datos privados (replay + modelo E5) | corpus local | Sesión `20261201T100224Z-openai-codex-f1-r1`: 32 flujos, ML `ok` 32/32 (`7642d40f828abe3a`), etiqueta experimental de la sesión mostrada aparte |
| Validación con helper instalado vía sudo (C01) | **laboratorio privilegiado** | Recorrido web con excepción, bloqueo y control externo verificados; rollback recuperó ambos puertos; A3 preservó host y tabla testigo y retiró el laboratorio (`docs/HANDOFF.md`). No se repitieron K2 ni A3 para el cierre documental. |
| CI | — | No comprobada en el cierre de resoluciones |
| Cierre de resoluciones: `bash -n` de ambos scripts y `make check` | Sin sudo | Ruff y formato correctos; **334 passed**. La prueba UI de helper ausente ya no depende de la instalación real del host. El rechazo del checkout no protegido se observó con `unshare -r`; no se ejecutó una instalación real con el nuevo procedimiento. |

## 5. Problemas conocidos

| # | Problema | Impacto | Estado |
|---|---|---|---|
| 1 | `HUMAN_REFERENCE` no es homogénea: una de seis sesiones es automatización con decisión del operador | Las conclusiones sobre tráfico humano deben leerla como «actividad operada por una persona» | **Aceptado como limitación (D-031)** |
| 2 | `N-01` no produce ruido: dos de tres capturas salieron vacías | Solo queda 1 sesión de ruido base, con 21 flujos entre cuatro sesiones de la etiqueta | Excluidas con `no_traffic_captured`; decisión de qué actividad genera ruido, pendiente |
| 3 | `AUTOMATION_NON_AI` con 4 sesiones y 9 flujos | Condición negativa pequeña | Documentado; ampliable |
| 4 | 677 de 1.341 flujos `UNKNOWN_IN_SESSION` | Procedencia de grano grueso | Consecuencia de no inventar atribución |
| 5 | Claude Code no imprime el modelo: 20 manifiestos con `model_reported_raw: null` | Sin `model_version` para esas sesiones | Anomalía declarada |
| 6 | 4 pilotos sin PCAP y 3 sin `plan` | No reproducibles / ruta desconocida | Marcados y excluidos |
| 7 | ISCXVPN2016 sin descargar | Falta la referencia externa no-agente | Decisión del usuario |
| 8 | Endurecimiento previo al merge de E4 | Integrado en `21fa1a1` y en `main` (`aeac639`) | Resuelto |
| 10 | 21 flujos de enlace (ICMPv6 RS, ICMP inalcanzable) dentro de `X` | Ruido del enlace del laboratorio en ambas clases | Conservados sin filtro (D-036, D-038); tipo corregido (D-040) |
| 11 | Desequilibrio 3,1× en filas y sesiones de 2 a 49 flujos | Sin ponderar, sesgo hacia sesiones grandes | Pesos por sesión en el modelo canónico (D-037) |
| 9 | `net.ipv4.ip_forward = 1` en el host (E3–E5) | Estado del laboratorio sin restaurar | **Resuelto**: `sysctl -n net.ipv4.ip_forward` → 0 y sin namespaces activos, comprobado el 2026-12-06 |
| 12 | FPR de test 29/88 por flujo; 21/46 en `CLIENT_RUNTIME_IDLE` | El score confunde clientes de IA en reposo con agentes trabajando | Valorado como deficiente; uso limitado a `ALERT`/`REVIEW` (D-039) |
| 13 | Recall 0,17–0,60 ante un proveedor no visto | No generaliza fuera de los proveedores y tareas medidos | Documentado en la Model Card |
| 14 | Una IP real (`160.79.104.10`) sirve `api.anthropic.com` y `mcp-proxy.anthropic.com` | Un bloqueo por IP con excepción por nombre no es aplicable fielmente con nftables | Se excluye del plan por conflicto (D-044) |
| 15 | El ámbito `historical` procede del manifiesto y del perímetro registrado, no de identidad de proceso | Atribuye el tráfico coherente del namespace al agente; E6 no acredita pertenencia actual | E7 debe acreditar perímetro y pertenencia en vivo (D-043) |
| 16 | Validación privilegiada de E7.1 y E8 | — | **Cerrada**: E7.1 19/19, recorrido web, tabla testigo y host preservados, laboratorio retirado (`docs/HANDOFF.md`) |
| 17 | El filtro de E7 afecta a todos los procesos del namespace del agente | «Solo mi agente» = solo el namespace acreditado | Documentado (`POLICY.md` §10.3) y enumerado en cada respuesta |
| 18 | ~~Los selectores CSS de la consola dependen de Streamlit 1.67.0~~ | **Resuelto**: los tutoriales y el estilo viven en React con `data-tour-id` propios y tokens CSS | Cierra la deuda D-060 |
| 19 | Texturas del prototipo y HTML que las incrusta ya publicados, sin derechos confirmados | No autoriza distribución nueva; mantener Abrigo local y separar los recursos privados de cualquier distribución | D-059 y `docs/HANDOFF.md` |
| 20 | Validación con un cliente de IA real dentro del perímetro no ejecutada en E9 | El bloqueo se acredita con fixture de laboratorio y con procesos reales, no con un cliente LLM | Laboratorio sin egreso (D-051) y sin `sudo` sin contraseña; requiere decisión de alcance (`docs/VALIDATION.md` §6) |
| 21 | Un cgroup no permite reglas nftables por proceso; la regla cubre todo el namespace | No se crean selectores de política por cgroup/PID ni se rellena el PID de los eventos Zeek | Documentado y probado (D-063, CG14) |
| 22 | La demo pública es tráfico de laboratorio (servicio local), no de un agente LLM | No sirve como evidencia de detección de agentes reales | Marcada como `LAB_DEMO` en datos y consola (D-064) |
| 23 | La instalación se validó en un clon limpio sobre un host que ya tenía `zeek`, `nft`, `ip` y `tcpdump` | No acredita un sistema operativo limpio | Declarado; la falta de dependencia se reporta con instrucción accionable |
| 24 | El progreso de los tutoriales vive en el navegador (`localStorage`) | No se sincroniza entre equipos ni perfiles | Decisión D-071; se reinicia desde el centro de ayuda |
| 25 | ~~Los tutoriales dependen de `streamlit==1.67.0` para sus selectores~~ | **Resuelto**: motor React con objetivos `data-tour-id` y contenido declarativo en JSON | Cierra la deuda D-061 |

## 6. Decisiones

D-001…D-060 en `docs/DECISIONS.md`. Decisiones de recogida y ampliación: D-022 manifiesto v2,
D-023 identidad de modelo frente a servicio de red, D-024 ruta dual de DeepSeek, D-025 frontera de
features, D-026 unidad de aprendizaje, D-027 independencia por sesión, D-028 procedencia no
predictiva, D-029 inventario único, D-030 controles por sesiones nuevas, D-031 `HUMAN_REFERENCE`
admite automatización decidida por el operador.

E5 (aprobadas el 2026-12-06): D-037 pesos por sesión, D-038 D-036 sin filtrado, D-039 ML solo para
`ALERT`/`REVIEW`, D-040 corrección RS/RA. Valoración del modelo en `MODEL_CARD.md` §12b.

E6 (revisadas por el usuario el 2026-12-06): D-041 precedencia por nivel, D-042 condición de REVIEW,
D-043 ámbito histórico coherente, D-044 traducción parcial y criterio para E7, D-045 almacén y ruta,
D-046 dominios y procedencia SNI/Host.

E7–E8: D-047…D-060 resuelven P-26…P-40 con las condiciones registradas; P-30 queda sustituida.
P-41 (autoridad de operador separada de la del agente) queda pendiente y fuera de E9.

Pendientes: ISCXVPN2016, actividad que genera ruido base y `agent_client` en los controles que no lo
declaran.

## 7. Criterios DONE

| Criterio | Estado |
|---|---|
| Dataset: manifiestos coherentes, controles representados, inventario único, pilotos excluidos, evidencia intacta | **Cumplido** |
| Model metadata: nombres canónicos y ruta dual de DeepSeek | **Cumplido**, con `raw` separado y 20 sesiones marcadas |
| Integrity: hashes de PCAP y logs, detección de manipulación | **Cumplido** (98/98, 0 fallos) |
| Provenance: reglas versionadas, cobertura exhaustiva, `UNKNOWN` cuando falta evidencia, exclusión de `X` | **Cumplido** |
| Features: `FEATURES.md`, esquema, parser, ventanas, loader, `X`/`y`/`groups`, tests | **Cumplido** |
| Independencia experimental: `groups = session_id` | **Cumplido** (88 grupos) |
| Controles suficientes o limitación explícita | **Cumplido**: 28 sesiones negativas, cinco por condición relevante salvo `N-01` y `AUTOMATION_NON_AI`, declaradas |
| Quality: Ruff, formato, pytest, `make check` | **Cumplido** (107 tests) |
| Documentation consistente con Git | **Cumplido** tras esta actualización |
| E4: ventanas alineadas, parser endurecido, reconciliación, integridad, duplicados, QA, artefacto reproducible | **Cumplido, aprobado (D-033…D-036) e integrado** en `aeac639` |
| E5: partición por sesión, comparación justa, D-036, proveedor no visto, bundle e inferencia verificados | **Cumplido e integrado** en `db94b0c` (PR #4) |
| E6: motor común CLI/API, precedencia, evidencia ausente, D-039, traducibilidad de la revisión, simulación, revisiones resistentes a reinicio, fallo y concurrencia | **Cumplido e integrado** en `08fc74b` (PR #5) |
| Correctivo E6: plan sin `drop` que alcance tráfico protegido por una regla previa no representable; excepciones con agente concreto y antes del `drop` | **Cumplido e integrado** en `cb7a816` |
| E7: aplicar, verificar, rechazar antes de mutar, reintentos, fallo y reinicio, rollback, cleanup, host y reglas ajenas preservados, desde la fachada de E8 | **Integrada; recorrido privilegiado 19/19 y C01 superado**, además de los escenarios comprobados en userns |
| E8: consola web operativa (Tráfico/Reglas), concurrencia, idempotencia persistente, verificación independiente, identidad visual Abrigo (V01–V18) | **Implementada y validada en navegador con kernel real, incluido el helper instalado vía sudo** |
| E9: instalación con un comando (E9.1), demo pública desde captura real, análisis de errores, identidad de ejecución y ausencia de regresiones | **Cumplido** en lo verificado: clon limpio con consola 200 en loopback, demo `events=4/flows=4/features/ml` idempotente, 98 manifiestos íntegros, recorrido E8 20/20, CG01–CG05/CG09/CG10 en kernel real |
| E9: validación con cliente de IA real | **Pendiente** de decisión de egreso; no se declara `E9_DONE` sustituyéndolo por un fixture |
| Tutoriales (E10): cobertura completa de la UI, tres niveles, ayuda contextual, persistencia y navegación entre vistas, pestañas y modales | **Cumplido**: 87/87 funcionalidades cubiertas, 14 pruebas de contenido y **24/24 comprobaciones en Chromium real** (`docs/evidence/tour/browser-check.json`), sin cambios en los datos del operador |

---

## Refactorización arquitectónica (spec #11, PR #29)

| Criterio | Estado |
|---|---|
| Capa de aplicación independiente de cualquier interfaz (`config`, `ports`, `facade`, 9 servicios) | **Cumplido**: los adaptadores de reexportación se retiraron con Streamlit; las pruebas de comportamiento apuntan a `aigate.application` |
| API `/api/v1` versionada, tipada y documentada | **Cumplido**: 30 rutas, OpenAPI servido, tipos TypeScript derivados con prueba de deriva |
| Garantías de reglas en el backend | **Cumplido**: `no_selectors` → 422, conflicto de versión → 409, confirmaciones obligatorias fuera de la vista |
| Lectura ≠ mutación en enforcement | **Cumplido**: el refresco del helper es un `POST` explícito; consultar no reconcilia |
| Servidor único con el frontend compilado | **Cumplido**: mismo origen, manifiesto de integridad verificado y SPA fallback que no intercepta `/api/` |
| Fronteras de dependencia automatizadas | **Cumplido**: `tests/unit/test_architecture_boundaries.py` falla si el dominio importa frameworks web o una ruta contiene lógica de negocio |
| Launchers y `make` sobre el servidor nuevo, sin Node.js ni privilegios | **Cumplido**: salud migrada a `/api/v1/system/health`; exigen `frontend/dist/aigate-build.json` |
| CI (calidad, contrato, artefacto, arranque Linux y Windows) | **Declarado**; pendiente de su primera ejecución en GitHub |
| Pantallas React de funcionalidades | **En curso** (#21 tráfico, #22 reglas/revisiones/simulación, #23 enforcement/verificación/historial) |
| Modo mock MSW | **En curso** (#25) |
| Tutoriales migrados a React | **Pendiente** (#24) |
| Retirada de Streamlit | **Cumplida** (#28): dependencia eliminada de `requirements.txt`/`pyproject.toml`, capa de presentación borrada, `python -m aigate.dashboard` es un alias que delega en el servidor único |
| Windows en máquina real | **No acreditado** en esta entrega: solo CI declarado |
