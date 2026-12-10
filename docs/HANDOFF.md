# HANDOFF — AIGate

> Punto exacto de reanudación tras implementar el **orquestador administrativo** (un único punto de
> entrada `linux-aigate.sh` para todo el ciclo de vida del producto). La entrega anterior —E9:
> validación integral, demo reproducible, instalación de un comando y cgroups v2— se conserva como
> histórico más abajo.
>
> Actualizado: 2026-12-10. Repositorio: `/home/kali/Development/Firewall/AI-Gate`.
> Base: `main` en `6a802419ae73b41b0d76db0d55c3cc4132996404`. Rama de trabajo:
> `feature/orquestador-administrativo` (sin push ni merge al escribir esto; el SHA de la entrega lo
> da `git log -1`).

---

## ENTREGA ACTUAL

**Orquestador administrativo: un único punto de entrada (`linux-aigate.sh`).** Interfaz pública
`up|down|update|shell|status|verify`; el ciclo de vida completo —copia protegida de root en `/opt`,
checkout ordinario, entorno Python, artefacto del frontend, helper de enforcement, laboratorio E7,
consola en segundo plano y verificaciones— se coordina desde ahí, reutilizando los mecanismos
existentes. Arquitectura interna en `src/aigate/admin/` (biblioteca estándar, ejecutada con
`/usr/bin/python3 -IB` desde la copia de root). Detalle, estados, privilegios y modificaciones de
decisiones anteriores en [`docs/OPERATIONS.md`](OPERATIONS.md) y en las decisiones D-081…D-084 de
[`docs/DECISIONS.md`](DECISIONS.md).

| Plano | Estado |
|---|---|
| Implementación | Completa: seis órdenes, orquestador por módulos, estados, recuperación y vuelta atrás |
| Verificación sin privilegios | `make check` en verde; 26 pruebas nuevas del orquestador (estado, lock, revisiones, confianza, flujos, puerta de entrada) |
| Verificación funcional real de `verify` | **Ejecutada**: los seis flujos E7 con helper instalado y kernel real (ver «Verificación del orquestador») |
| Verificación privilegiada de `up`/`down`/`update`/`shell` | **No ejecutada en este puesto**: la cuenta `kali` no tiene `sudo` y el bootstrap exige root. Queda pendiente en un entorno administrado |
| Modos de invocación | Soportados los dos: `sudo ./linux-aigate.sh …` (operador con sudo) y `./linux-aigate.sh …` desde una shell de root, donde `up --user NOMBRE` es obligatorio la primera vez |
| Raíz del repositorio | Solo los scripts que lanza el operador: `linux-aigate.sh` y `windows-launcher.ps1`. El launcher interno se movió a `scripts/linux-launcher.sh` |
| Integración | Rama `feature/orquestador-administrativo`; PR al final del ciclo |

### Defectos encontrados en la primera ejecución real con root (2026-12-10)

| Síntoma | Causa | Corrección |
|---|---|---|
| `up` abortaba con «la copia clonada … no es apta» | `origin/main` (`1be96b2`) todavía no publica el orquestador: la frontera de confianza hizo su trabajo | Mensaje explícito (una rama publicada no es origen de instalación y la primera instalación es desde `main`) y retirada de los directorios vacíos que dejó el bootstrap fallido. `up` funciona en cuanto el cambio esté en `main` |
| El prompt de `shell` no llevaba el marcador | `PS1`/`PROMPT` por entorno no sobreviven a un rc que los redefine (zsh de Kali con tema propio) | Fichero de arranque por shell (`--init-file` en bash, `ZDOTDIR` en zsh) que carga la configuración del usuario y antepone `(aigate-e7)`; dos pruebas ejecutan bash y zsh de verdad y comprueban marcador **y** que la configuración propia se conserva |
| El laboratorio no tenía salida a Internet ni ICMP utilizable | D-051 lo decidió así («sin NAT ni ip_forward»), pero deja el producto sin poder probar un agente real | **D-085** (decisión del operador): ruta por defecto, DNS propio del namespace, `ping` sin privilegios e NAT acotado en el host (`inet aigate_e7`); sin reenvío a direcciones privadas; `down` revierte tabla, `ip_forward`, `/etc/netns` y el estado host-side |
| `update` habría abortado con la política `r0001` aplicada | La regla era más estricta que el requisito: se exigía «sin política efectiva» siempre | Ahora solo se aborta cuando la continuidad **no** se puede garantizar (el enforcer cambia, hay recuperación pendiente o el vínculo es otro namespace); con el enforcer igual y el mismo namespace la actualización sigue y **verifica** al final que la revisión efectiva es la misma |
| `curl`/`ping` fallaban dentro de `shell` | `curl`: sin NAT no hay egreso y sin `resolv.conf` no hay DNS (D-051). `ping`: **no era falta de capacidades** — un netns nuevo **reinicia** `net.ipv4.ping_group_range` a `65534 65534`, así que iputils caía a `SOCK_RAW` y fallaba con `EPERM` (medido: el host tiene `0 2147483647` y un netns nuevo `65534 65534`) | **D-085**: el laboratorio fija `ping_group_range` al gid del agente dentro del namespace, añade ruta por defecto, DNS propio y NAT acotado. `shell` informa el egreso y ejecuta una sonda ICMP real antes de abrir la terminal |

### Verificación del orquestador (2026-12-10)

| Comprobación | Procedencia | Resultado |
|---|---|---|
| `ruff check` + `ruff format --check` sobre `src tests scripts fixtures` | árbol de trabajo | Sin hallazgos; 19 ficheros nuevos formateados |
| `pytest` (suite completa) | árbol de trabajo | En verde tras reparar dos condiciones previas del puesto (ver abajo) |
| `pytest tests/unit/test_admin_lifecycle.py tests/unit/test_admin_entrypoint.py` | unitarias | 26 passed |
| `bash linux-aigate.sh --help` | no privilegiada | exit 0; enumera las seis órdenes y `LAB_ONLY` |
| `bash linux-aigate.sh status` / `update --ref main` / sin comando | no privilegiada | exit 1 con «necesita sudo», «falta el comando»; ningún código del checkout se ejecuta |
| Sondas reales de `status` sobre el checkout | usuario `kali` | Entorno `Python 3.14.8`, dependencias conformes, artefacto íntegro y vigente (6 ficheros), kernel `CONSISTENT`, conectividad `LAB_ONLY`, `node v24.11.0` |
| `scripts/lab_demo.py verify --out …` (**el mismo camino que `linux-aigate.sh verify`**) | helper instalado + namespace real, sin sudo | **`VERIFY OK`**: 6/6 flujos conformes (agente, hijo y control externo contra `10.203.7.1:18080` y `:18443`), token estable, `kernel_consistent: true`, evidencia `36b40639cffa4433b34b` |
| `scripts/lab_demo.py preflight` | helper instalado | `PREFLIGHT FALLA`: helper instalado `11728f1903e6c501` (de `223bac1`) ≠ checkout `1c681d59cfbcc853`. Es el caso de *version mismatch* que `up`/`update` detectan y resuelven reinstalando |
| `aigate.admin.enforcer.observe` sobre la instalación real | usuario `kali` | Detecta el desajuste de versión y que no puede leer sudoers sin privilegios: la comprobación completa se ejecuta como root |

Condiciones previas del puesto reparadas para obtener una línea base verde (no introducidas por esta
entrega): el artefacto `frontend/dist` era **obsoleto** respecto de `25db22d` (se recompiló con
`npm run build`: `bundle: ok`) y `models/flow-classifier` era **escribible por grupo** (umask 002 del
puesto; se corrigió con `chmod -R go-w models`).

Estado del sistema encontrado y **no modificado** (es de la validación privilegiada anterior): clon
manual `/opt/aigate-reviewed` en `223bac1`, helper instalado para `kali` con regla de sudoers propia,
namespace `aigate-e7` (`5:4026532733`) con `veth-h-e7` y el fixture del agente vivo desde las 05:06.
El orquestador se niega a tocar un namespace cuya propiedad no puede acreditar: sin privilegios,
`lab.namespace()` informa `checked=False` («no verificable», no «ajeno»).

## ENTREGA ANTERIOR (E9, sin integrar)

**E9 — Validación integral, demo pública, instalación y cgroups v2.** Estados, sin contradicción:

| Plano | Estado |
|---|---|
| Implementación | Completa para E9 y E9.1 (`E9_IMPLEMENTED`) |
| Tests sintéticos | `make check` en verde (suite completa; ver «COMANDOS Y RESULTADOS (ciclo E9)») |
| Demo pública desde captura real | `LAB_DEMO`: 1 sesión, 4 flujos, 11 features, ML `ok` con el bundle instalado, idempotente |
| Instalación y arranque (E9.1) | `E9.1_DONE` en clon limpio sobre host con dependencias de sistema; consola 200 en loopback |
| cgroups v2 | `CGROUPS_DONE`: CG01–CG05, CG09, CG10 en kernel real; CG06–CG08, CG11, CG12, CG14 en árbol falso/consola; CG13 = recorrido E8 20/20 |
| Regresión del enforcement | `unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough` → `PASS 20/20`, helper `e4bb55d55e63d4c1` |
| Corpus privado | Íntegro: `sanitize_dataset.py verify` → 98 manifiestos, 0 fallos |
| **Cliente de IA real (bloque F)** | **No validado**: el laboratorio userns no tiene egreso (D-051), no hay `sudo` sin contraseña y hacen falta credenciales de proveedor. Requiere decisión de alcance |
| `E9_DONE` completo | **No declarado**: depende del punto anterior (`docs/VALIDATION.md` §6) |
| Integración | Sin push ni merge; pendiente del flujo del usuario |

## ENTREGA ANTERIOR (E8, integrada)

`E8_DONE` sobre `59fdffe`/`4f54606` en `main`, con CI verde (run 47844257373): vistas Tráfico y
Reglas, correctivos C02–C07, 334 pruebas sintéticas, recorrido H.1 por clics en Chromium y
validación privilegiada C01 con el helper `e4bb55d55e63d4c1`. El detalle histórico de ese cierre se
conserva en las secciones siguientes y en `docs/PROJECT_STATUS.md`.

## QUÉ HACE E9 (este ciclo)

| Bloque | Resultado | Archivos |
|---|---|---|
| A — Base y correctivos | Base E8 resuelta (`4f54606`, CI verde) y contrastada con el helper instalado (`HELPER_VERSION` = `e4bb55d55e63d4c1` en ambos). A.2 comprobado sin cambios: `verification.is_current` ya distingue evidencia vigente de histórica (`rules.py`, badge «histórica: el estado cambió o no se ha consultado») | `docs/HANDOFF.md`, `docs/VALIDATION.md` |
| B — cgroups v2 (obligatorio) | Contrato `schema_version: 1`, detección, lanzamiento en scope transitorio de systemd de usuario y observación actual por `/proc`; CLI y panel en la consola | `src/aigate/execution/`, `scripts/…` no, CLI `python -m aigate.execution`, `tests/unit/test_execution_identity.py`, `tests/unit/test_dashboard_execution.py`, `docs/PROCESS_IDENTITY.md` |
| C — Corpus y errores | Integridad verificada (98/0) y análisis FP/FN por condición con denominadores | `scripts/model_error_report.py`, `docs/evidence/e9/model-errors.json`, `docs/VALIDATION.md` §5 |
| D — Demo pública | Captura real en namespace de usuario (veth + servidores propios) → Zeek → manifiesto v2 + inventario → 11 features → ML opcional → eventos E6 → consola; `clean` solo de lo propio | `scripts/demo_walkthrough.py`, `tests/integration/test_demo_walkthrough.py`, `docs/DEMO.md` |
| E — Integración web | Demo visible con chip `LAB_DEMO · LABORATORIO`, panel «Contexto de ejecución» con chip de estado; navegador real (Chromium/CDP) y regresión del recorrido E8 20/20 | `src/aigate/dashboard/{services,traffic}.py`, `docs/evidence/e9/*.webp` |
| G — E9.1 | `bash scripts/linux-launcher.sh` (`make up`): dependencias, `.venv`, almacenes, demo y consola en loopback como usuario ordinario; idempotente | `scripts/linux-launcher.sh`, `Makefile`, `README.md` |
| H — Evidencias | Sanitizadas, sin PCAP privados, credenciales ni líneas de comandos sensibles | `docs/evidence/e9/` |

## QUÉ HACE E8 (integrado; histórico)

Consola Streamlit (`make dashboard`, 127.0.0.1:8501, usuario ordinario) con dos vistas:

- **Tráfico**: fuentes listadas por el servidor (fixtures, ficheros E6 validados, replay del
  inventario, modelo E5 fijo), tres tarjetas reales, filtros, tabla, detalle explicable con regla
  ganadora, desplazadas, evidencia ausente, traducibilidad e impedimentos, y replay con timestamps.
- **Reglas**: editor por formulario con errores por campo, whitelist/blacklist, revisiones con
  precondiciones, simulación ligada a fuente/base/borrador/modelo (obsoleta si cambian), plan de
  enforcement, aplicación confirmada, verificación independiente, rollback/cleanup/rebind e historial.

Detalle funcional: `docs/DASHBOARD.md`. Diseño: `docs/DESIGN_SYSTEM.md`.

### Correctivos heredados

| ID | Resultado |
|---|---|
| C01 | **Superado (sudo)** para el código identificado en «Validación privilegiada» |
| C02 | Reproducido (`restore` con el HEAD visto borraba la edición pendiente de otra pestaña) y corregido: `PolicyStore.restore(..., expected_version)` dentro del mismo `flock`; CLI `restore --expect-version`; test `test_restore_from_an_old_tab…`. La web pasa siempre revisión y versión del borrador |
| C03 | `operations.Journal`: confirmación persistida con la petición exacta (`request_id = e8-<id>`), consumo atómico, operación en disco antes del envío, `flock` por envío, bloqueo de nuevas confirmaciones con una operación sin resolver, reenvío idéntico. Probado: doble clic, rerun, recarga, dos procesos, reinicio, timeout antes y después, envío en curso |
| C04 | Solo `Consultar estado`, previsualizar, el estado posterior a una operación y la verificación llaman al helper; `reconciled` se muestra y se registra en «Recuperaciones» |
| C05 | Correlación por id + digest + huella del plan del agente; externa/discrepante/no reconciliada → APPLY deshabilitado y no se ofrece como base |
| C06 | Sondas fijas del laboratorio E7 + token estable + contadores + control externo + línea base; `connection_verified` no se usa |
| C07 | Resoluciones D-047…D-060; P-30 sustituida y P-41 fuera de E9 (`docs/DECISIONS.md`) |

## Instalación y actualización bajo custodia del administrador (D-047)

> **Automatizado.** `sudo ./linux-aigate.sh up` y `sudo ./linux-aigate.sh update` hacen esto mismo
> sin intervención manual: resuelven `origin/main` una vez, clonan la revisión en
> `/opt/aigate/releases/<sha>` con `umask 022`, verifican propiedad, permisos, `HEAD`, limpieza y
> sintaxis, activan un puntero (`/opt/aigate/state/active`) y ejecutan **solo** esa copia. El
> procedimiento manual que sigue se conserva como recuperación (instalación tocada, máquina
> reconstruida, revisión concreta que hay que auditar a mano).

No ejecutar `sudo` sobre scripts del checkout del operador o del agente. Una comprobación de
`git status` en ese checkout no evita que se modifiquen los archivos entre revisión y ejecución.
En una shell del administrador, usar un **clon independiente propiedad de root**, sin permisos de
escritura para grupo u otros, bajo `/opt` o un padre igualmente protegido. El fixture del laboratorio
necesita lectura y recorrido por el usuario ordinario (directorios `0755`, ficheros `0644` o `0755`).
Clonar desde el origen aprobado, no desde un checkout local modificable ni una copia con enlaces.

```bash
# Como root; definir REV con el SHA completo previamente revisado y usar un directorio nuevo.
(
  set -eu
  umask 022
  R=/opt/aigate-reviewed
  git clone -- https://github.com/0xAnbu/AI-Gate.git "$R"
  git -C "$R" switch --detach "${REV:?falta el SHA completo revisado}"
  test "$(git -C "$R" rev-parse HEAD)" = "$REV"
  status="$(git -C "$R" status --porcelain --untracked-files=all)"
  test -z "$status"
  "$R/scripts/enforcer_install.sh" install --user kali
  "$R/scripts/enforcer_install.sh" check
)
```

En cada actualización, preparar y revisar otro clon protegido en un directorio nuevo; no reinstalar
durante una mutación ni con una operación sin resolver. Registrar SHA, `helper_version`, verificación
de huellas instaladas y resultado de la comprobación sudoers. `check` sin laboratorio puede devolver
`scope_netns_missing`: eso no sustituye la acreditación del agente. El instalador comprueba el origen
una vez ya ejecutado; esa comprobación no hace seguro invocar un script no confiable como root.


### Archivos

```text
src/aigate/dashboard/{__init__,__main__,app,traffic,rules,services,operations,verification,theme,state}.py
src/aigate/dashboard/{aigate.css,assets.json,static/{cloth,rose,metric-cloth}.webp}
Makefile (dashboard, dashboard-comp|at, dashboard-lab)  pyproject.toml (package-data)
scripts/userns_lab.py  scripts/extract_abrigo_assets.py  fixtures/policy/events-lab-e7.json
src/aigate/policy/store.py (C02)  src/aigate/policy/__main__.py (--expect-version)
src/aigate/enforcement/demo.py (counters/start_servers públicos; el helper instalado no cambia)
tests/unit/test_dashboard_{operations,services,ui,userns}.py  tests/unit/test_policy_store.py
docs/{DASHBOARD,DESIGN_SYSTEM}.md (nuevos)  docs/{POLICY,DECISIONS,PROJECT_STATUS,PROJECT_CONTEXT,HANDOFF}.md  README.md
docs/evidence/e8/ (capturas sanitizadas y web-security.txt)
```

`HELPER_VERSION` sigue siendo `e4bb55d55e63d4c1` (huella de `nft.py`, `scope.py`, `helper.py`, sin
cambios en E8).

## COMANDOS Y RESULTADOS (ciclo E8, histórico)

| Comando | Procedencia | Resultado |
|---|---|---|
| `make check` en `aebd615` | base | 308 passed |
| `unshare -rnm --fork .venv/bin/python scripts/lab_userns.py --out /tmp/e8-e71-userns.json` + `lab_demo.py extract` | kernel real, sin sudo | 19/19, escenarios conformes, `helper_version` `e4bb55d55e63d4c1` |
| `pytest -q tests/unit/test_policy_*.py` | unitarias | 54 passed |
| `pytest -q tests/unit/test_dashboard_*.py` | unitarias, AppTest, userns | 25 passed |
| `make check` | todo | Ruff y formato correctos, **334 passed** |
| `unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough --out /tmp/e8-userns-walkthrough.json` | kernel real, sin sudo | **E8 recorrido: PASS (20/20)** |
| `scripts/extract_abrigo_assets.py AIGate-Abrigo-v3.html --check` | HTML del usuario | `ASSETS_OK` |
| Chromium contra `make dashboard-lab` (puente 127.0.0.1:8599) | navegador real, kernel real en userns | H.1 completo: línea base → reglas → simulación → guardar → previsualizar → aplicar → excepción y bloqueo verificados + control externo → rollback → recuperación; capturas `docs/evidence/e8/01`–`16` |
| `make dashboard` (sin helper) + sondas `curl` | usuario `kali`, loopback | `docs/evidence/e8/web-security.txt`: 101 mismo origen; 403 Host/Origin ajenos; API de agentes 403; `make dashboard --address 0.0.0.0` rechazado |
| `pre-commit run --all-files` (con los ficheros nuevos marcados), `git diff --check` | hooks | Todos los hooks Passed (ruff, formato, yaml/json/toml, EOF, espacios, claves privadas, ficheros grandes, pytest 334 passed); sin errores de espacios |

## CICLO ACTUAL: TUTORIALES INTERACTIVOS (post-E9)

Entrega independiente sobre `c6eb0e1` que **no** modifica la lógica de E9: añade onboarding guiado.

| Plano | Estado |
|---|---|
| Contenido | 10 tutoriales / 88 pasos / 87 funcionalidades del inventario, todas cubiertas |
| Motor | `tour.py` + `tour_runtime.js`; validación de ids, selectores seguros y cobertura |
| Consola | `tour.render()` monta el runtime; botón «?» y centro de ayuda; estilos en `aigate.css` |
| Navegador real | `scripts/tour_browser_check.py` → **24/24** (`docs/evidence/tour/browser-check.json` + capturas) |
| Pruebas | `tests/unit/test_dashboard_tour.py` (14) + suite completa sin regresiones |
| Datos | El tutorial no escribe nada: `var/policy` y `var/console` intactos (comprobado por huella) |

Decisiones: D-067 (motor propio, sin Driver.js/Shepherd/Joyride), D-068 (contenido declarativo
separado), D-069 (runtime en iframe same-origin oculto tras descartar `st.html` y componentes
v1/v2), D-070 (identificadores estables y `key=` añadidas a 5 desplegables y al envío del editor),
D-071 (progreso en `localStorage`, nunca se repite un tutorial omitido/completado).

Defectos reales encontrados y corregidos durante la implementación: el saneado de `st.html`
descartaba el `<script>` grande (configuración perdida); tras cambiar de vista el contexto JS del
iframe se destruía y el tutorial quedaba con manejadores muertos (ahora se retoma el paso y se
reconstruye la interfaz); el foco no entraba en la tarjeta porque la comprobación de modales no
miraba la visibilidad y los reruns lo devolvían al `body` (foco síncrono + reintentos + guarda);
las pestañas podían no estar pintadas al pedir el cambio (espera activa).

Primera acción recomendada para revisar este ciclo:

```bash
make check && .venv/bin/python -m pytest -q tests/unit/test_dashboard_tour.py
.venv/bin/python scripts/tour_matrix.py --check
.venv/bin/python scripts/tour_browser_check.py    # 24/24 y capturas en docs/evidence/tour/
```

## CORRECCIÓN VISUAL RESPECTO A LA DEMO (2026-12-07)

La consola se había separado de la maqueta `docs/demo/AIGate-e8-interactive.html`: las reglas de
campos de E8 usaban selectores **BaseWeb** que Streamlit 1.67 ya no emite (pinta react-aria),
así que los controles volvían a los tamaños por defecto (16 px de base, campos de 68 px, botones
de 42 px y a todo el ancho) y la fila del replay quedaba en columnas en vez de una sola línea.

Corregido: base tipográfica 14 px; campos de 40 px con el degradado y el radio del prototipo sobre
`[role=group]` / `stNumberInputContainer`; botones de 38 px con 13 px de texto; etiquetas de 12,5 px;
replay en una fila (`st.container(horizontal=True)`) con los botones primero y «Velocidad» al final;
paginador oculto cuando hay una sola página; alto de fila de tabla 58 px y `th` 32 px; interlineados
de chips, insignias y cabeceras de panel; `.st-key-tour-host` pasa a `position: fixed` (el
desplazamiento negativo ampliaba el área desplazable del documento).

Comprobado: medidas en Chromium equivalentes a la demo (campo 40, botón 38, chip 27, `td` 59,
`panel-head` 70) y **tutorial 25/25** en `scripts/tour_browser_check.py`; suite completa 377 passed.

## AJUSTES DE PARIDAD CON LA DEMO (segunda pasada, 2026-12-07)

Tras la primera corrección quedaban dos desviaciones visibles respecto a
`docs/demo/AIGate-e8-interactive.html`:

| Síntoma | Causa | Corrección |
|---|---|---|
| El multiselect mostraba una **caja fantasma** dentro del campo y las etiquetas no eran chips del prototipo | el selector de campo `[data-testid="stMultiSelect"] [role="group"]` también alcanzaba el `span[role=group]` interno (contenedor de etiquetas), y las etiquetas reales son `span[data-tag]`, no `stMultiSelectTag` | selector de caja restringido a `> div > [role=group]`; el grupo interno se disuelve con `display: contents`; chips sobre `span[data-tag]` (`.tag`), caret de 8 px propio y panel/opciones con el aspecto de `.ms-pop` |
| El **paginador** aparecía con una sola página y la fila de velocidad no coincidía | columnas de Streamlit frente a `.row` del prototipo | `st.container(horizontal=True)` con botones naturales y «Velocidad» al final; paginador oculto si `pages == 1` |
| Percepción de **cifras recortadas** en las tarjetas | `line-height: 1.1` con tinta de 43 px para 37 px de fuente (la tinta sobresalía de su caja) y la tarjeta recortaba con `overflow: hidden` | `line-height: 1.2`, `z-index` del bloque de cifras y `overflow: visible` en `.metric` con la textura `::before` tomando `border-radius: inherit` |

Medido en Chromium: tinta del número 328–371 dentro de su caja 328–372; sin recorte a 1500×1,
1366×1, 1920×1,25 y 1280×1, y a 6 aumentos. El tutorial se mantiene en **25/25** y la suite en
**377 passed**.

## COMANDOS Y RESULTADOS (ciclo E9)

| Comando | Procedencia | Resultado |
|---|---|---|
| `.venv/bin/python -m pytest -q` (`make check`) | unitario/integración | Ruff y formato correctos; suite completa en verde (incluye 16 pruebas nuevas de identidad/ejecución y 5 de integración de la demo) |
| `python scripts/demo_walkthrough.py prepare` (×2) y `clean` | captura real de laboratorio | `{"ok": true, "events": 4, "sessions": 1, "flows": 4, "features": true, "ml": "ok"}`; segunda ejecución reutiliza sin recapturar |
| `unshare -rnm --fork bash docs/evidence/e9/cgroups-identity.sh` | kernel real, sin sudo | dos scopes `VERIFIED` en el mismo namespace con miembros disjuntos, proceso ajeno excluido, `NOT_RUNNING` al terminar |
| `unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough --out /tmp/e9-e8-userns.json` | kernel real + nft real | `PASS 20/20`; `helper_version` `e4bb55d55e63d4c1` |
| `.venv/bin/python scripts/sanitize_dataset.py verify` | corpus privado (agregado) | 98 manifiestos v2, 0 fallos |
| `bash scripts/linux-launcher.sh` en `git clone` local sin `.venv`/`var/` | checkout limpio | consola `200` en `127.0.0.1:8501`; segunda pasada idempotente (1 solo proceso `aigate.api`) |
| Chromium headless vía CDP contra la consola arrancada | navegador real | vista Tráfico, chip `CONTEXTO VERIFIED`, bloque de contexto abierto; capturas `docs/evidence/e9/{traffic,execution-context}.webp` |
| `.venv/bin/python scripts/model_error_report.py` | artefacto E5 | tabla por condición con denominadores (`docs/VALIDATION.md` §5) |

Fallos corregidos en el ciclo (detalle en `docs/VALIDATION.md` §4): expansión de variables de
`systemd-run` que corrompía el argv (`--expand-environment=no` obligatorio), UID real frente a
`unshare -r` (`uid_map`), colisión de `dest` en argparse, `stop` no idempotente y traza al observar
un proceso que ya había muerto.

## VALIDACIÓN PRIVILEGIADA (C01)

**A1, K2 y A3 superados (2026-12-07).** A1 instaló la versión `e4bb55d55e63d4c1`
para `kali`, verificó la configuración de sudoers y capturó la tabla testigo (7 líneas) y el
ruleset vacío del host, ambos con `EXIT=0`. El instalador registró `enforcement_dirty_files=0`
y verificó byte a byte los módulos copiados. `DIRTY=1` se reconstruye como el HTML sin seguimiento
`docs/AIGate-e8-interactive.html`: era el único `??` registrado tras `8aac275`, y K0 acotó su
`dirty=0` a `src scripts`. A1 conservó el recuento, no la lista de rutas; la atribución es una
reconstrucción, no una captura directa de A1. No intervino en el helper ni en la consola Streamlit.
El blob del HTML anterior conservado en el commit local descartado `fd2037d2` coincide con la
copia previa a la edición (`4dd75b1f797b9a8ec8e88ff9bb11b364340b4444218432ab879ff80dab404e33`).

K2: `PREFLIGHT OK`; E7.1 pasó 19/19 tras corregir únicamente el criterio de verificación del
historial persistido. El primer JSON (`enforcement_dirty=false`) registra el fallo de ese criterio;
el segundo (`enforcement_dirty=true`) registra el cambio en `src/aigate/enforcement/demo.py:349`,
incluido en `59fdffeca8f38d8e2a565da3a6bf95249c0a9f79`. Entre `8aac275` y `59fdffe` no cambiaron
el helper, la consola, el cliente ni los scripts privilegiados: solo ese criterio, documentación y
la demo autónoma. Ambos JSON, el manifiesto A3 y las operaciones web coinciden en la versión
`e4bb55d55e63d4c1`. Los cambios posteriores del procedimiento de instalación no están cubiertos
por la ejecución privilegiada histórica; no cambian los módulos ni la semántica validada.
En Chromium, la revisión `r0001`
mostró excepción verificada TCP/18080 y bloqueo verificado TCP/18443, con control externo
conectado. Después de revertir, ambos puertos mostraron conectividad verificada; la revisión
guardada persistió al recargar. A3 confirmó `FOREIGN_OK`, `HOST_OK`, `IPFWD_OK`,
`OWN_TABLE_ABSENT`, `NETNS_GONE`, `VETH_GONE`, `RUNDIR_GONE` y `HOST_OK_AFTER_CLEANUP`.
La tabla testigo conservó sus 7 líneas; el ruleset del host permaneció vacío con todas
las capturas en `EXIT=0`. El helper quedó instalado; A3 no incluyó el `uninstall` opcional.

- K2/K4: `/tmp/e8-priv-user.tgz`, SHA-256 `b3bb97fb9c6613fded5c2ef72bcb2b601ca84b8a8da3a4ac66f4e100912fe539`.
- A1/A3 (entregado por el operador): `/tmp/e8-priv-admin.tgz`, SHA-256 `662b5cd89622f60a44064e109e013187da87ea0d6123cc5fbff6fe890dea0f2a`.
Se verificaron ambas huellas y se compararon las capturas archivadas: cada par de reglas testigo
coincide byte a byte; las tres capturas del host están vacías con código de salida cero.

**Intento del 2026-12-07 (12:28Z)**: no válido, sin efectos. `kali` (uid 1001, propietario del
checkout, ejecuta la consola) **no tiene sudo**; `gh0st.byt3` (uid 1000, grupo sudo) **no puede leer
`/home/kali`**. El procedimiento anterior suponía que quien invoca sudo es también el usuario de la
consola: el instalador rechazó `gh0st.byt3` (nombre con punto), `lab_setup.sh` buscó `/run/user/1000`,
los `tee` de `gh0st.byt3` no podían escribir en `/tmp/e8-priv` (0700 de `kali`) y, en zsh sin
`pipefail`, los `| tee` imprimieron `EXIT=0` sobre fallos. Comprobado después como `kali`: no existen
`/etc/aigate`, `/usr/local/libexec/aigate-enforcer`, `/etc/sudoers.d/aigate-enforcer`,
`/var/lib/aigate-enforcer`, el namespace `aigate-e7` ni `veth-h-e7`. La huella `e3b0c442…b855` de
aquel intento es la de una entrada vacía: no prueba nada sobre el ruleset del host.

**Intento del 2026-12-07 (13:05Z)**: no válido, sin efectos (comprobado como `kali` después: sin
`/etc/aigate`, helper, estado, namespace ni veth). K0 correcto (`BASE_OK`, `dirty=0`,
`RUNTIME_DIR_OK`, head `7e95d0f`). K2 se ejecutó **antes** de A1 (helper ausente: esperado). A1 se
ejecutó desde una **shell de root**: sin `SUDO_UID`, los scripts exigían «sudo desde un usuario
ordinario» y no hicieron nada. `COLLISION_RUNDIR` era real: `lab_demo.py preflight` creaba
`/run/user/1001/aigate-e7/preflight-store` (defecto: corregido; ahora usa un temporal y el resto se
retiró). En A3, `FOREIGN_OK` comparó dos ficheros vacíos de comandos fallidos: el bloque nuevo solo
compara capturas con `EXIT=0` (y la de la tabla testigo no vacía). Dato real: `nft -s list ruleset`
del host con `EXIT=0` y 0 líneas → el host no tiene reglas nftables.

**Reproducción futura:** usar el procedimiento D-047 de arriba para preparar `R`. El registro
histórico se conserva como evidencia, no como permiso para reinstalar desde el checkout de `kali`.

**Reparto y orden**: K0 → **A1** → K2 → A3 → K4. ADMIN (`gh0st.byt3` o root) solo hace lo que
necesita privilegios, desde `/tmp`, con rutas absolutas y en `/tmp/e8-priv-admin`; `kali` escribe en
`/tmp/e8-priv`. Sin pipes en los pasos con código de salida (vale en bash y zsh).

```bash
# === K0 (kali) — preparar evidencias y comprobar el checkout ==================
[ -e /tmp/e8-priv ] && mv /tmp/e8-priv "/tmp/e8-priv.intento-$(date +%H%M%S)"
cd /home/kali/Development/Firewall/AI-Gate && git switch entrega-8-consola-web
U=/tmp/e8-priv; mkdir -m 0700 "$U" && echo EVIDENCE_DIR_OK
{
  echo "host=$(hostname) user=$(id -un) uid=$(id -u) date=$(date -u +%FT%TZ)"
  echo "branch=$(git rev-parse --abbrev-ref HEAD) head=$(git rev-parse HEAD)"
  git merge-base --is-ancestor aebd615db52bc3f068aaffe1b736888bc8b029fe HEAD && echo BASE_OK || echo BASE_FAIL
  echo "dirty=$(git status --porcelain -- src scripts | wc -l)"
  .venv/bin/python -c 'from aigate.enforcement.helper import HELPER_VERSION as v; print("checkout_helper_version=" + v)'
  echo "ip_forward=$(sysctl -n net.ipv4.ip_forward)"
  [ -d "/run/user/$(id -u)" ] && echo RUNTIME_DIR_OK || echo RUNTIME_DIR_FAIL
  [ -e "/run/user/$(id -u)/aigate-e7" ] && echo RUNDIR_PRESENT_FAIL || echo RUNDIR_ABSENT_OK
} > "$U/identity.txt"; cat "$U/identity.txt"

# === A0 (ADMIN) — pegar en CADA shell de administrador antes de A1/A3 =========
cd /tmp; R=/opt/aigate-reviewed; A=/tmp/e8-priv-admin
cap_host() { sudo nft -s list ruleset > "$A/$1.nft" 2>"$A/$1.err"; echo $? > "$A/$1.exit"; echo "$1 EXIT=$(cat "$A/$1.exit") lines=$(wc -l < "$A/$1.nft")"; }
cap_foreign() { sudo ip netns exec aigate-e7 nft -s list table inet lab_foreign > "$A/$1.nft" 2>"$A/$1.err"; echo $? > "$A/$1.exit"; echo "$1 EXIT=$(cat "$A/$1.exit") lines=$(wc -l < "$A/$1.nft")"; }
same() { [ "$(cat "$A/$1.exit" 2>/dev/null)" = 0 ] && [ "$(cat "$A/$2.exit" 2>/dev/null)" = 0 ] && cmp -s "$A/$1.nft" "$A/$2.nft"; }

# === A1 (ADMIN) — colisiones, huella del host, instalar y levantar =============
[ -e "$A" ] && mv "$A" "$A.intento-$(date +%H%M%S)"
mkdir -m 0700 "$A" && echo ADMIN_DIR_OK
{
  ip netns list | awk '{print $1}' | grep -qx aigate-e7 && echo COLLISION_NETNS
  ip link show veth-h-e7 >/dev/null 2>&1 && echo COLLISION_VETH_HOST
  ip link show veth-n-e7 >/dev/null 2>&1 && echo COLLISION_VETH_NS
  ip -4 addr | grep -q '10\.203\.7\.' && echo COLLISION_ADDR
  ss -Hltn | awk '{print $4}' | grep -Eq ':(18080|18443|8501)$' && echo COLLISION_PORT
  sudo test -e /run/user/1001/aigate-e7 && echo COLLISION_RUNDIR
  sudo test -e /usr/local/libexec/aigate-enforcer && echo "PREEXISTING_HELPER (se reinstalará)"
  sudo test -e /var/lib/aigate-enforcer && echo "PREEXISTING_STATE (no se borrará)" && touch "$A/state.preexisting"
  echo COLLISION_CHECK_DONE
} > "$A/collisions.txt"; cat "$A/collisions.txt"
# R apunta a un clon protegido de root (D-047), no al checkout de kali. Comprobar antes de continuar:
sudo git -C "$R" log -1 --format='HEAD=%H %s'
sudo git -C "$R" status --porcelain --untracked-files=all
cap_host host-before
sudo "$R/scripts/enforcer_install.sh" install --user kali > "$A/install.log" 2>&1; echo "install EXIT=$?"; cat "$A/install.log"
sudo "$R/scripts/lab_setup.sh" up --user kali > "$A/lab-up.log" 2>&1; echo "lab-up EXIT=$?"; cat "$A/lab-up.log"
cap_foreign foreign-before
sudo "$R/scripts/enforcer_install.sh" check > "$A/check.log" 2>&1; echo "check EXIT=$?"; cat "$A/check.log"
# Criterio: ningún COLLISION_*, SHA revisado, estado Git vacío y capturas/comandos con EXIT=0;
# foreign-before EXIT=0 con líneas > 0, «respuesta del helper como kali (uid 1001)» y «sudo rechaza
# argumentos … correcto». Si algo falla, PARA aquí y devuelve la salida. Si todo pasa → avisa
# «laboratorio listo» (el agente hace K2 como kali).

# === K2 (kali, SIN sudo; SudoTransport + helper root) — solo después de A1 ======
cd /home/kali/Development/Firewall/AI-Gate; U=/tmp/e8-priv
.venv/bin/python scripts/lab_demo.py preflight > "$U/preflight.log" 2>&1; echo "preflight EXIT=$?"; tail -3 "$U/preflight.log"
.venv/bin/python scripts/lab_demo.py run --out "$U/e7-privileged.json" > "$U/run.log" 2>&1; echo "run EXIT=$?"; tail -25 "$U/run.log"
.venv/bin/python scripts/lab_demo.py extract "$U/e7-privileged.json" > "$U/extract.json"; echo "extract EXIT=$?"
# E8 en el navegador, con almacén y registro propios del ensayo:
AIGATE_POLICY_STORE="$U/policy" AIGATE_CONSOLE_DIR="$U/console" make dashboard
#   http://127.0.0.1:8501 → docs/DASHBOARD.md §10, pasos 2–9; Ctrl-C al terminar.

# === A3 (ADMIN; antes, A0 en esta shell) — evidencia después, limpieza, final ===
cap_foreign foreign-after; cap_host host-after
{
  [ -s "$A/foreign-before.nft" ] && same foreign-before foreign-after && echo FOREIGN_OK || echo FOREIGN_FAIL
  same host-before host-after && echo HOST_OK || echo HOST_FAIL
  [ "$(sysctl -n net.ipv4.ip_forward)" = 0 ] && echo IPFWD_OK || echo IPFWD_FAIL
  if sudo ip netns exec aigate-e7 nft list table inet aigate_policy >/dev/null 2>&1; then echo OWN_TABLE_PRESENT; else echo OWN_TABLE_ABSENT; fi
} > "$A/after.txt"; cat "$A/after.txt"
sudo cat /etc/aigate/enforcer.version > "$A/enforcer.version"; echo "version EXIT=$?"; cat "$A/enforcer.version"
sudo cat /var/lib/aigate-enforcer/lab-agent.json > "$A/helper-state.json"; echo "state EXIT=$?"
sudo "$R/scripts/lab_setup.sh" status --user kali > "$A/lab-status.txt" 2>&1; echo "status EXIT=$?"
# Si after.txt dice OWN_TABLE_PRESENT: antes de bajar el laboratorio, kali retira el filtro desde la
# consola (Reglas → Aplicación → «Retirar filtro AIGate») y se repite el bloque de after.txt.
sudo "$R/scripts/lab_setup.sh" down --user kali > "$A/lab-down.log" 2>&1; echo "lab-down EXIT=$?"; cat "$A/lab-down.log"
cap_host host-final
{
  ip netns list | awk '{print $1}' | grep -qx aigate-e7 && echo NETNS_STILL_PRESENT || echo NETNS_GONE
  ip link show veth-h-e7 >/dev/null 2>&1 && echo VETH_STILL_PRESENT || echo VETH_GONE
  sudo test -e /run/user/1001/aigate-e7 && echo RUNDIR_STILL_PRESENT || echo RUNDIR_GONE
  same host-before host-final && echo HOST_OK_AFTER_CLEANUP || echo HOST_FAIL_AFTER_CLEANUP
} > "$A/final.txt"; cat "$A/final.txt"
# Opcional, si no se va a seguir usando: sudo "$R/scripts/enforcer_install.sh" uninstall
tar -C /tmp -czf /tmp/e8-priv-admin.tgz e8-priv-admin && sha256sum /tmp/e8-priv-admin.tgz

# === K4 (kali) ===============================================================
tar -C /tmp -czf /tmp/e8-priv-user.tgz e8-priv && sha256sum /tmp/e8-priv-user.tgz
```

Devolver: lo que imprime cada bloque (incluidos todos los `EXIT=`) y los dos `.tgz` con su sha256.
Criterio: `BASE_OK`, `RUNTIME_DIR_OK`, `RUNDIR_ABSENT_OK`, ningún `COLLISION_*`, `DIRTY=0`,
install/lab-up/check `EXIT=0`, regla probada «como kali (uid 1001)», sudo que deniega argumentos,
`PREFLIGHT OK`, `E7 recorrido: PASS`; en la consola «excepción verificada», «bloqueo verificado»,
«control externo conserva conectividad» y, tras revertir, «conectividad verificada»; `FOREIGN_OK`,
`HOST_OK`, `IPFWD_OK`, `OWN_TABLE_ABSENT`, `NETNS_GONE`, `VETH_GONE`, `RUNDIR_GONE`,
`HOST_OK_AFTER_CLEANUP`. `HOST_OK` puede fallar si otro software modifica el firewall del host
durante el ensayo: indicarlo.

Este bloque sirve para reproducir el recorrido en otro laboratorio; no repetir K2 ni A3 para este cierre.

## CONTRATO PARA E10

Instalación y arranque (E9.1):

- Comando **único** publicado: `bash scripts/linux-launcher.sh` (equivale a `make up`). Es el que
  debe figurar en README y en cualquier guion de publicación; no crear otro instalador.
- Opciones estables: `--port N`, `--no-demo`, `--force-demo`. Sin sudo, sin reglas de red, sin
  abrir la consola fuera de loopback. La preparación privilegiada sigue siendo el paso aparte de
  D-047 (sección «Instalación y actualización bajo custodia del administrador»).
- Estado que el instalador no debe destruir: `.venv`, `var/policy`, `var/console`, `var/demo`.

Demo y datos:

- `python scripts/demo_walkthrough.py prepare|clean`: escribe solo `var/demo/` y la copia de eventos en
  `var/console/uploads`; procedencia `LAB_DEMO`; `ml` opcional. `docs/DEMO.md` es el runbook.
- El corpus privado (`data/raw`, `data/processed`, `data/manifests`, `models/`) sigue sin
  versionarse; `sanitize_dataset.py verify` es la comprobación de integridad.

Identidad de ejecución:

- `python -m aigate.execution {launch,verify,show,stop}` con `--record` (por defecto
  `var/console/execution.json`, o `$AIGATE_EXECUTION_RECORD`) y contrato `schema_version: 1`
  (`docs/PROCESS_IDENTITY.md`). `Console.execution_view()` es la única superficie de consola.
- cgroups identifica el grupo de procesos: **no** atribuye conexiones ni autoriza selectores de
  política por PID/cgroup. El perímetro y el enforcement siguen siendo namespace + nftables.

Fronteras que E10 no debe cruzar: eBPF, atribución individual de flujos, selectores por cgroup/PID,
administración remota o multiusuario y publicación de recursos gráficos sin derechos confirmados
(D-059).

## DECISIONES

P-26…P-40 resueltas en D-047…D-060; P-30 sustituida. **E9 añade D-061–D-066**: E9.1 dentro de E9 y
E10 como siguiente ciclo (D-061), cgroups v2 obligatorio con su mecanismo y `--expand-environment=no`
(D-062), namespaces y nftables como frontera y mecanismo con cgroups como identidad (D-063), demo
pública separada del corpus y sin ML obligatorio (D-064), instalador de un comando separado de la
preparación privilegiada (D-065) y ML complementario con eBPF reservado para AIGate v2 (D-066).
P-41 sigue como propuesta fuera de E9. La validación no equivale a aprobación de arquitectura ni a
autorización para distribuir recursos gráficos.

## PROBLEMAS Y LÍMITES CONOCIDOS

| # | Límite | Impacto |
|---|---|---|
| 1 | C01 validó el helper desde el procedimiento anterior | La instalación futura exige copia protegida (D-047) |
| 2 | El laboratorio userns usa `LocalTransport` | El ensayo C01 separado sí probó sudoers y la configuración de root |
| 3 | El filtro afecta a todo proceso del namespace (también el `sleep` que lo mantiene en el laboratorio userns) | Enumerado en cada estado y en la confirmación |
| 4 | Selectores CSS del baseline fijados a la versión del motor retirado | Estilo, no función; repetir el recorrido visual al actualizar |
| 5 | Texturas sin derechos confirmados ya alcanzables públicamente desde `main` y `entrega-8-consola-web` (`59fdffe`) | No republicar; separar recursos para cualquier distribución (D-059) |
| 6 | La consola arranca el fixture HTTP del laboratorio (sin privilegios) al verificar si no responde | Se termina al salir la consola |
| 7 | Ventana de deduplicación de `request_id` del helper: 500 peticiones mutantes | Heredado de E7.1 |
| 8 | Cliente de IA real no validado dentro del perímetro en E9 | Sin egreso en el laboratorio userns y sin credenciales; requiere decisión de alcance |
| 9 | cgroups no atribuye conexiones ni permite reglas por proceso | La regla nftables cubre todo el namespace; la consola lo dice |
| 10 | La demo pública es tráfico de laboratorio, no de un agente LLM | Marcada `LAB_DEMO` en datos, chip y documentación |
| 11 | Instalación validada en clon limpio sobre host con dependencias de sistema | No prueba un SO limpio; el launcher informa de lo que falta |

## ESTADO DE LOS CORRECTIVOS DE E9

| ID | Estado | Evidencia |
|---|---|---|
| E9-C01 | Resuelto | README/PROJECT_STATUS/PROJECT_CONTEXT/HANDOFF/DECISIONS coherentes; base `4f54606` y CI run 47844257373 citados |
| E9-C02 | Resuelto | `HELPER_VERSION` del checkout = `/etc/aigate/enforcer.version` = `e4bb55d55e63d4c1`; el helper instalado no depende del checkout mutable (D-047) |
| E9-C03 | Resuelto | Procedimiento administrativo separado (D-047) y launcher sin sudo; el clon revisado de root es el único origen |
| E9-C04 | Resuelto | Evidencias históricas (C01, E7.1 19/19) etiquetadas como tales; nada histórico se presenta como bloqueo actual |
| E9-C05 | Parcial | Demo y consola acreditan el mecanismo con tráfico real de laboratorio; el cliente LLM real sigue pendiente (decisión de egreso) |
| E9-C06 | Resuelto | `sanitize_dataset.py verify` → 98/0; nada se reprocesó ni se renombró |
| E9-C07 | Resuelto | `scripts/demo_walkthrough.py` desde PCAP real, PCAPNG demostrado con `editcap` y reproceso |
| E9-C08 | Registrado | D-059: derechos de las texturas no confirmados; se mantiene local y se documenta como bloqueo de publicación para E10 |
| E9-C09 | Resuelto | P-26–P-40 resueltas (D-047–D-060), P-30 sustituida, P-41 fuera de E9; D-061–D-066 solo para lo aprobado en el prompt de E9 |

## MATRIZ DE ACEPTACIÓN (resumen)

| Grupo | Casos | Resultado |
|---|---|---|
| V01–V28 | Integración, corpus, PCAP/PCAPNG, proveedores, ámbito, simulación vs aplicación, bloqueo/excepción/control externo, rollback, namespace incorrecto, doble confirmación, evidencia histórica, helper ausente, reinicio, limpieza | Verificados en el ciclo o heredados de la evidencia E7/E8 aplicable; V26 (cliente real) **pendiente** |
| CG01–CG14 | cgroups v2 | CG01–CG05, CG09, CG10 kernel real; CG06–CG08, CG11 árbol falso; CG12 consola (`AppTest` + captura); CG13 recorrido E8 20/20; CG14 sin cambios en eventos Zeek (no se escribe PID) |
| I01–I14 | E9.1 | I01–I12 e I14 verificados en clon limpio; I13 (cgroups no impide el modo ordinario) verificado por `UNSUPPORTED`/`STALE` explícitos |

## HORAS DE ESTE CICLO

Ciclo E9: agente ≈ 2026-12-07 16:35Z → 17:55Z (≈ 1,3 h de reloj, con slices en paralelo).
Humano: ninguna intervención solicitada ni ejecutada en este ciclo (no hubo acceso a `sudo`).
Horas efectivas acumuladas del proyecto: **no registradas**; saldo desconocido; no se inventan.
Coste 0 €. La estimación del prompt (5,75–8 h para E9 obligatorio + 2–4 h de cgroups) no se puede
contrastar con horas acreditadas.

## DECISIONES PENDIENTES (para el usuario)

1. **Cliente de IA real (bloque F)**: habilitar egreso acotado a los dominios del proveedor dentro
   del laboratorio (y asumir la actualización de las garantías de aislamiento), o aceptar la
   evidencia histórica de E3–E5 como acreditación de clientes reales. Sin esto no se declara
   `E9_DONE`.
2. **Derechos de distribución de los recursos visuales (E9-C08)**: confirmar derechos o autorizar
   recursos originales equivalentes antes de publicar en E10 (D-059).
3. **P-41** (separar autoridad de operador y agente) sigue fuera de alcance; no se ha aprobado.
4. **Presupuesto acreditado**: no hay horas registradas; E10 debería fijar el saldo real.

## SIGUIENTE ENTREGA

**E10 — Publicación y defensa.** No debe tener que completar funcionalidad esencial de E9: el
contrato está arriba. Queda fuera: eBPF, correlación eBPF–Zeek, atribución individual y cualquier
cambio de arquitectura de enforcement.

## PRIMERA ACCIÓN RECOMENDADA (revisor)

```bash
cd /home/kali/Development/Firewall/AI-Gate
git status --short --branch && git log --oneline -3
make check
bash scripts/linux-launcher.sh          # consola 200 en http://127.0.0.1:8501 (Ctrl-C al terminar)
python scripts/demo_walkthrough.py prepare && python scripts/demo_walkthrough.py clean
unshare -rnm --fork .venv/bin/python scripts/userns_lab.py walkthrough --out /tmp/e9-e8.json | tail -3
unshare -rnm --fork bash docs/evidence/e9/cgroups-identity.sh
python -m aigate.execution verify --record var/console/execution.json   # 0 acreditado, 1 no, 3 sin soporte
.venv/bin/python scripts/sanitize_dataset.py verify
```

---

## Historia

- E8 integrada: `59fdffe` (consola) y `4f54606` (cierre de C01), merge en `main`; CI verde.
- E7.1 integrada en `aebd615` (PR #7; implementación `845d705`).
- E7 (enforcement) integrada en `0534bde` (PR #6; implementación `b57e3a6`).
- E6 en `08fc74b` (PR #5), correctivo en `cb7a816`. E5 en `db94b0c`; E4 en `aeac639`.

## Recuperación del entorno

```bash
git switch entrega-9-validacion-demo
git status --short --branch
make check
ip netns list                        # vacío salvo aigate-e7 durante el ensayo
sysctl net.ipv4.ip_forward           # 0 (E7/E8 no lo cambian)
pgrep -fa 'userns_lab|aigate.api'   # laboratorio userns: kill <pid de "serve"> lo limpia todo
```

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales; no publicar PCAP, logs, artefactos, `var/policy/` ni
  `var/console/`.
- No editar `/etc/aigate/*`, `/var/lib/aigate-enforcer` ni la copia instalada a mano: reinstalar.
- No ampliar la regla sudoers ni dar argumentos al helper; no exponer `scripts/lab_setup.sh` a la web.
- No usar `AIGATE_ENFORCER_TRANSPORT=userns-lab` fuera del laboratorio en namespace de usuario (la
  consola lo rechaza).
- No borrar `inet aigate_policy` a mano sin comprobar su comentario `aigate-enforcer agent=…`.
- No permitir que el ML produzca `BLOCK`/`ALLOW` (D-039) ni traducir reglas `monitor_only`.
- No registrar en `DECISIONS.md` como aprobado nada que no lo esté.
