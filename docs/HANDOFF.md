# HANDOFF — AIGate

> Punto exacto de reanudación tras implementar la Entrega 8 (consola web operativa).
>
> Actualizado: 2026-12-06
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`, rama `entrega-8-consola-web` creada desde
> `origin/main` `aebd615` (merge del PR #7 = correctivo E7.1 `845d705`; contenido idéntico a `845d705`).
> El trabajo de E8 está en un commit local de esa rama (sin push; el SHA lo da `git log -1`).

---

## ENTREGA ACTUAL

**E8 — Consola web operativa con identidad visual «Abrigo burdeos».**
Estado: **`E8_DONE`** (validación técnica cerrada; revisión y merge pendientes).

| Plano | Estado |
|---|---|
| Implementación | Completa: vistas Tráfico y Reglas, correctivos C02–C07 |
| Tests sintéticos | `make check` 334 passed (26 nuevos) |
| Datos privados | Replay + modelo E5 cargan en la consola (sesión con 32 flujos, ML `ok` 32/32) |
| Kernel real en namespace de usuario | `scripts/e8_userns_lab.py walkthrough` 20/20; E7.1 repetido 19/19 |
| Navegador real | Recorrido H.1 completo por clics en Chromium contra la consola en el laboratorio userns |
| Validación visual | V01–V18 con evidencias (`docs/DESIGN_SYSTEM.md` §11) |
| **Validación privilegiada (helper vía sudo)** | **Superada** (C01, evidencias abajo) |
| CI | No existe hasta el push |
| Integración | Pendiente de revisión y merge por el usuario |

No se declara E7.1 completamente validada ni E8 DONE: falta la prueba con el helper instalado vía
sudo y el namespace real `aigate-e7`. No se ha empezado E9.

## QUÉ HACE E8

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
| C01 | **Pendiente (sudo)**. Bloque actualizado abajo, con `pipefail` y códigos de salida conservados |
| C02 | Reproducido (`restore` con el HEAD visto borraba la edición pendiente de otra pestaña) y corregido: `PolicyStore.restore(..., expected_version)` dentro del mismo `flock`; CLI `restore --expect-version`; test `test_restore_from_an_old_tab…`. La web pasa siempre revisión y versión del borrador |
| C03 | `operations.Journal`: confirmación persistida con la petición exacta (`request_id = e8-<id>`), consumo atómico, operación en disco antes del envío, `flock` por envío, bloqueo de nuevas confirmaciones con una operación sin resolver, reenvío idéntico. Probado: doble clic, rerun, recarga, dos procesos, reinicio, timeout antes y después, envío en curso |
| C04 | Solo `Consultar estado`, previsualizar, el estado posterior a una operación y la verificación llaman al helper; `reconciled` se muestra y se registra en «Recuperaciones» |
| C05 | Correlación por id + digest + huella del plan del agente; externa/discrepante/no reconciliada → APPLY deshabilitado y no se ofrece como base |
| C06 | Sondas fijas del laboratorio E7 + token estable + contadores + control externo + línea base; `connection_verified` no se usa |
| C07 | Estado documental actualizado: E7.1 integrado en `aebd615`; P-26…P-34 y P-35…P-40 siguen **propuestas** |

### Archivos

```text
src/aigate/dashboard/{__init__,__main__,app,traffic,rules,services,operations,verification,theme,state}.py
src/aigate/dashboard/{aigate.css,assets.json,static/{cloth,rose,metric-cloth}.webp}
.streamlit/config.toml  Makefile (dashboard, dashboard-lab)  pyproject.toml (package-data)
scripts/e8_userns_lab.py  scripts/extract_abrigo_assets.py  fixtures/policy/events-lab-e7.json
src/aigate/policy/store.py (C02)  src/aigate/policy/__main__.py (--expect-version)
src/aigate/enforcement/demo.py (counters/start_servers públicos; el helper instalado no cambia)
tests/unit/test_dashboard_{operations,services,ui,userns}.py  tests/unit/test_policy_store.py
docs/{DASHBOARD,DESIGN_SYSTEM}.md (nuevos)  docs/{POLICY,DECISIONS,PROJECT_STATUS,PROJECT_CONTEXT,HANDOFF}.md  README.md
docs/evidence/e8/ (capturas sanitizadas y web-security.txt)
```

`HELPER_VERSION` sigue siendo `e4bb55d55e63d4c1` (huella de `nft.py`, `scope.py`, `helper.py`, sin
cambios en E8).

## COMANDOS Y RESULTADOS (este ciclo)

| Comando | Procedencia | Resultado |
|---|---|---|
| `make check` en `aebd615` | base | 308 passed |
| `unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py --out /tmp/e8-e71-userns.json` + `e7_demo.py extract` | kernel real, sin sudo | 19/19, escenarios conformes, `helper_version` `e4bb55d55e63d4c1` |
| `pytest -q tests/unit/test_policy_*.py` | unitarias | 54 passed |
| `pytest -q tests/unit/test_dashboard_*.py` | unitarias, AppTest, userns | 25 passed |
| `make check` | todo | Ruff y formato correctos, **334 passed** |
| `unshare -rnm --fork .venv/bin/python scripts/e8_userns_lab.py walkthrough --out /tmp/e8-userns-walkthrough.json` | kernel real, sin sudo | **E8 recorrido: PASS (20/20)** |
| `scripts/extract_abrigo_assets.py AIGate-Abrigo-v3.html --check` | HTML del usuario | `ASSETS_OK` |
| Chromium contra `make dashboard-lab` (puente 127.0.0.1:8599) | navegador real, kernel real en userns | H.1 completo: línea base → reglas → simulación → guardar → previsualizar → aplicar → excepción y bloqueo verificados + control externo → rollback → recuperación; capturas `docs/evidence/e8/01`–`16` |
| `make dashboard` (sin helper) + sondas `curl` | usuario `kali`, loopback | `docs/evidence/e8/web-security.txt`: 101 mismo origen; 403 Host/Origin ajenos; API de agentes 403; `make dashboard --address 0.0.0.0` rechazado |
| `pre-commit run --all-files` (con los ficheros nuevos marcados), `git diff --check` | hooks | Todos los hooks Passed (ruff, formato, yaml/json/toml, EOF, espacios, claves privadas, ficheros grandes, pytest 334 passed); sin errores de espacios |

## VALIDACIÓN PRIVILEGIADA (C01)

**A1, K2 y A3 superados (2026-12-07).** A1 instaló la versión `e4bb55d55e63d4c1`
para `kali`, verificó la configuración de sudoers y capturó la tabla testigo (7 líneas) y el
ruleset vacío del host, ambos con `EXIT=0`. `DIRTY=1`; el instalador registró
`enforcement_dirty_files=0` y verificó la copia instalada.
K2: `PREFLIGHT OK`; E7.1 pasó 19/19 tras corregir la comprobación que asumía un historial
vacío (el helper conservaba historial de un ensayo anterior). En Chromium, la revisión `r0001`
mostró excepción verificada TCP/18080 y bloqueo verificado TCP/18443, con control externo
conectado. Después de revertir, ambos puertos mostraron conectividad verificada; la revisión
guardada persistió al recargar. A3 confirmó `FOREIGN_OK`, `HOST_OK`, `IPFWD_OK`,
`OWN_TABLE_ABSENT`, `NETNS_GONE`, `VETH_GONE`, `RUNDIR_GONE` y `HOST_OK_AFTER_CLEANUP`.
La tabla testigo conservó sus 7 líneas; el ruleset del host permaneció vacío con todas
las capturas en `EXIT=0`. El helper quedó instalado; A3 no incluyó el `uninstall` opcional.

- K2/K4: `/tmp/e8-priv-user.tgz`, SHA-256 `b3bb97fb9c6613fded5c2ef72bcb2b601ca84b8a8da3a4ac66f4e100912fe539`.
- A1/A3 (entregado por el operador): `/tmp/e8-priv-admin.tgz`, SHA-256 `662b5cd89622f60a44064e109e013187da87ea0d6123cc5fbff6fe890dea0f2a`.

**Intento del 2026-12-07 (12:28Z)**: no válido, sin efectos. `kali` (uid 1001, propietario del
checkout, ejecuta la consola) **no tiene sudo**; `gh0st.byt3` (uid 1000, grupo sudo) **no puede leer
`/home/kali`**. El procedimiento anterior suponía que quien invoca sudo es también el usuario de la
consola: el instalador rechazó `gh0st.byt3` (nombre con punto), `e7_lab.sh` buscó `/run/user/1000`,
los `tee` de `gh0st.byt3` no podían escribir en `/tmp/e8-priv` (0700 de `kali`) y, en zsh sin
`pipefail`, los `| tee` imprimieron `EXIT=0` sobre fallos. Comprobado después como `kali`: no existen
`/etc/aigate`, `/usr/local/libexec/aigate-enforcer`, `/etc/sudoers.d/aigate-enforcer`,
`/var/lib/aigate-enforcer`, el namespace `aigate-e7` ni `veth-h-e7`. La huella `e3b0c442…b855` de
aquel intento es la de una entrada vacía: no prueba nada sobre el ruleset del host.

**Intento del 2026-12-07 (13:05Z)**: no válido, sin efectos (comprobado como `kali` después: sin
`/etc/aigate`, helper, estado, namespace ni veth). K0 correcto (`BASE_OK`, `dirty=0`,
`RUNTIME_DIR_OK`, head `7e95d0f`). K2 se ejecutó **antes** de A1 (helper ausente: esperado). A1 se
ejecutó desde una **shell de root**: sin `SUDO_UID`, los scripts exigían «sudo desde un usuario
ordinario» y no hicieron nada. `COLLISION_RUNDIR` era real: `e7_demo.py preflight` creaba
`/run/user/1001/aigate-e7/preflight-store` (defecto: corregido; ahora usa un temporal y el resto se
retiró). En A3, `FOREIGN_OK` comparó dos ficheros vacíos de comandos fallidos: el bloque nuevo solo
compara capturas con `EXIT=0` (y la de la tabla testigo no vacía). Dato real: `nft -s list ruleset`
del host con `EXIT=0` y 0 líneas → el host no tiene reglas nftables.

**Corrección** (`enforcer_install.sh install --user NOMBRE`, `e7_lab.sh … --user NOMBRE`): el
administrador autoriza y prepara el laboratorio para **otro** usuario local, que debe existir, no ser
root y ser el propietario del checkout. Vale con `sudo` desde `gh0st.byt3` o desde una shell de root;
en esta, `--user` es obligatorio. `check` prueba la regla como el usuario autorizado de la
configuración instalada. Rechazos comprobados (namespace de usuario): `--user root`, usuario
inexistente, `gh0st.byt3`, argumento desconocido, shell de root sin `--user`.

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
cd /tmp; R=/home/kali/Development/Firewall/AI-Gate; A=/tmp/e8-priv-admin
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
# Se ejecutarán como root scripts y código de un checkout que kali puede escribir:
# comprobar justo antes que HEAD es el revisado y que no hay cambios sin commitear.
sudo -u kali git -C "$R" log -1 --format='HEAD=%H %s'; echo "DIRTY=$(sudo -u kali git -C "$R" status --porcelain | wc -l)"
cap_host host-before
sudo "$R/scripts/enforcer_install.sh" install --user kali > "$A/install.log" 2>&1; echo "install EXIT=$?"; cat "$A/install.log"
sudo "$R/scripts/e7_lab.sh" up --user kali > "$A/lab-up.log" 2>&1; echo "lab-up EXIT=$?"; cat "$A/lab-up.log"
cap_foreign foreign-before
sudo "$R/scripts/enforcer_install.sh" check > "$A/check.log" 2>&1; echo "check EXIT=$?"; cat "$A/check.log"
# Criterio: ningún COLLISION_*, DIRTY=0, host-before EXIT=0, install/lab-up/check EXIT=0,
# foreign-before EXIT=0 con líneas > 0, «respuesta del helper como kali (uid 1001)» y «sudo rechaza
# argumentos … correcto». Si algo falla, PARA aquí y devuelve la salida. Si todo pasa → avisa
# «laboratorio listo» (el agente hace K2 como kali).

# === K2 (kali, SIN sudo; SudoTransport + helper root) — solo después de A1 ======
cd /home/kali/Development/Firewall/AI-Gate; U=/tmp/e8-priv
.venv/bin/python scripts/e7_demo.py preflight > "$U/preflight.log" 2>&1; echo "preflight EXIT=$?"; tail -3 "$U/preflight.log"
.venv/bin/python scripts/e7_demo.py run --out "$U/e7-privileged.json" > "$U/run.log" 2>&1; echo "run EXIT=$?"; tail -25 "$U/run.log"
.venv/bin/python scripts/e7_demo.py extract "$U/e7-privileged.json" > "$U/extract.json"; echo "extract EXIT=$?"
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
sudo "$R/scripts/e7_lab.sh" status --user kali > "$A/lab-status.txt" 2>&1; echo "status EXIT=$?"
# Si after.txt dice OWN_TABLE_PRESENT: antes de bajar el laboratorio, kali retira el filtro desde la
# consola (Reglas → Aplicación → «Retirar filtro AIGate») y se repite el bloque de after.txt.
sudo "$R/scripts/e7_lab.sh" down --user kali > "$A/lab-down.log" 2>&1; echo "lab-down EXIT=$?"; cat "$A/lab-down.log"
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

**Reanudación**: con esa salida, el agente registra la validación privilegiada en
`PROJECT_STATUS.md` §4 y, si todo pasa, declara `E8_DONE`. Con «laboratorio listo» tras A1, el agente
ejecuta K2 (incluido el recorrido web con capturas) como `kali`.

## CONTRATO PARA E9

- Consola: `make dashboard` (`python -m aigate.dashboard`), `services.Console` como fachada
  probada sin Streamlit; `operations.Journal` para cualquier operación de red nueva;
  `verification.run` como verificación de conectividad (evidencias en `$AIGATE_CONSOLE_DIR/evidence`).
- Fuentes: `services.available_sources`/`load_traffic` (fixture, fichero E6, replay del
  inventario) y `services.monitor`/`simulate` = `api.run_*`. La ingesta PCAP/PCAPNG → Zeek →
  inventario para una demo reproducible es de E9.
- Laboratorio sin sudo reproducible: `scripts/e8_userns_lab.py walkthrough|serve`.
- Sistema de diseño reutilizable: `theme.py` + `aigate.css` (`docs/DESIGN_SYSTEM.md`).

## DECISIONES

P-26…P-31 (E7), P-32…P-34 (E7.1) y **P-35…P-40** (E8) son **propuestas pendientes de aprobación**
(`docs/DECISIONS.md`). Se preservan D-039 y D-041…D-046. La integración del código no aprueba las
propuestas.

## PROBLEMAS Y LÍMITES CONOCIDOS

| # | Límite | Impacto |
|---|---|---|
| 1 | Validación con el helper vía sudo no ejecutada (el agente no tiene sudo) | E7.1 y E8 no se cierran |
| 2 | El recorrido web con kernel real usa `LocalTransport` en un namespace de usuario | Mismo núcleo `Enforcer`; no prueba sudoers ni la configuración de root |
| 3 | El filtro afecta a todo proceso del namespace (también el `sleep` que lo mantiene en el laboratorio userns) | Enumerado en cada estado y en la confirmación |
| 4 | Selectores CSS fijados a `streamlit==1.67.0` | Estilo, no función; repetir el recorrido visual al actualizar |
| 5 | Derechos de distribución de las texturas sin confirmar | Antes de publicar (E10) |
| 6 | La consola arranca el fixture HTTP del laboratorio (sin privilegios) al verificar si no responde | Se termina al salir la consola |
| 7 | Ventana de deduplicación de `request_id` del helper: 500 peticiones mutantes | Heredado de E7.1 |

## HORAS DE ESTE CICLO

Agente: ≈ 2026-12-06 17:20Z → 18:30Z (≈ 1,2 h de reloj). Humano: no medido. Horas efectivas
acumuladas del proyecto: no registradas; saldo desconocido. Coste 0 €. Estimación restante para
cerrar E8: la validación privilegiada (≈ 0,3 h del operador + ≈ 0,3 h del agente).

## SIGUIENTE ENTREGA

**E9 — Validación y demo**, tras la validación privilegiada, la revisión y el merge de E8.

## PRIMERA ACCIÓN RECOMENDADA (revisor)

```bash
cd /home/kali/Development/Firewall/AI-Gate
git switch entrega-8-consola-web && git status --short && git log --oneline -3
make check
unshare -rnm --fork .venv/bin/python scripts/e8_userns_lab.py walkthrough --out /tmp/e8.json | tail -3
make dashboard-lab     # abrir http://127.0.0.1:8599 y seguir docs/DASHBOARD.md §10
# después, el bloque «VALIDACIÓN PRIVILEGIADA PENDIENTE»
```

---

## Historia

- E7.1 integrada en `aebd615` (PR #7; implementación `845d705`).
- E7 (enforcement) integrada en `0534bde` (PR #6; implementación `b57e3a6`).
- E6 en `08fc74b` (PR #5), correctivo en `cb7a816`. E5 en `db94b0c`; E4 en `aeac639`.

## Recuperación del entorno

```bash
git switch entrega-8-consola-web
git status --short --branch
make check
ip netns list                        # vacío salvo aigate-e7 durante el ensayo
sysctl net.ipv4.ip_forward           # 0 (E7/E8 no lo cambian)
pgrep -fa 'e8_userns_lab|streamlit run'   # laboratorio userns: kill <pid de "serve"> lo limpia todo
```

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales; no publicar PCAP, logs, artefactos, `var/policy/` ni
  `var/console/`.
- No editar `/etc/aigate/*`, `/var/lib/aigate-enforcer` ni la copia instalada a mano: reinstalar.
- No ampliar la regla sudoers ni dar argumentos al helper; no exponer `scripts/e7_lab.sh` a la web.
- No usar `AIGATE_ENFORCER_TRANSPORT=userns-lab` fuera del laboratorio en namespace de usuario (la
  consola lo rechaza).
- No borrar `inet aigate_policy` a mano sin comprobar su comentario `aigate-enforcer agent=…`.
- No permitir que el ML produzca `BLOCK`/`ALLOW` (D-039) ni traducir reglas `monitor_only`.
- No registrar en `DECISIONS.md` como aprobado nada que no lo esté.
