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
Estado: **`E8_IMPLEMENTADA_VALIDACION_TECNICA_PENDIENTE`**.

| Plano | Estado |
|---|---|
| Implementación | Completa: vistas Tráfico y Reglas, correctivos C02–C07 |
| Tests sintéticos | `make check` 334 passed (26 nuevos) |
| Datos privados | Replay + modelo E5 cargan en la consola (sesión con 32 flujos, ML `ok` 32/32) |
| Kernel real en namespace de usuario | `scripts/e8_userns_lab.py walkthrough` 20/20; E7.1 repetido 19/19 |
| Navegador real | Recorrido H.1 completo por clics en Chromium contra la consola en el laboratorio userns |
| Validación visual | V01–V18 con evidencias (`docs/DESIGN_SYSTEM.md` §11) |
| **Validación privilegiada (helper vía sudo)** | **Pendiente del operador** (C01, bloque abajo) |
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

## VALIDACIÓN PRIVILEGIADA PENDIENTE (operador)

Máquina: este Kali (kernel 7.1.5, nftables 1.1.7, `/usr/bin/python3` 3.14.8), usuario `kali` (uid
1001). Directorio `/home/kali/Development/Firewall/AI-Gate`, rama `entrega-8-consola-web`. Sin red
externa, credenciales, PCAP ni modelo. Evidencias en `/tmp/e8-priv` antes de limpiar. No toca el
firewall del host ni `ip_forward`; root nunca escribe en `/run/user/<uid>`.

**Reparto mínimo**: el operador ejecuta los pasos con `sudo` (0–4 y, al final, 6–8). El paso 5
(recorrido E7.1 y recorrido web E8) no necesita sudo: puede hacerlo el operador o devolverle el
control al agente con el laboratorio levantado («laboratorio listo») para que el agente lo ejecute
y capture las evidencias del navegador.

```bash
# === E7.1 + E8 — validación privilegiada (operador, Kali local) ==============
# Pega bloque a bloque. Si alguna línea imprime COLLISION_* o *_FAIL, detente y devuelve la salida.
set -o pipefail   # «cmd | tee» devuelve el código de cmd; cada paso imprime EXIT=<código>

# --- 0) Identidad y versión (SIN sudo) ----------------------------------------
cd /home/kali/Development/Firewall/AI-Gate
E=/tmp/e8-priv
mkdir -m 0700 "$E" && echo EVIDENCE_DIR_OK || echo "COLLISION_EVIDENCE_DIR: $E ya existe (muévelo)"
{
  echo "host=$(hostname) user=$(id -un) uid=$(id -u) date=$(date -u +%FT%TZ)"
  echo "pwd=$(pwd) branch=$(git rev-parse --abbrev-ref HEAD) head=$(git rev-parse HEAD)"
  git merge-base --is-ancestor aebd615db52bc3f068aaffe1b736888bc8b029fe HEAD && echo BASE_OK || echo BASE_FAIL
  echo "dirty=$(git status --porcelain -- src scripts | wc -l)"
  .venv/bin/python -c 'from aigate.enforcement.helper import HELPER_VERSION as v; print("checkout_helper_version=" + v)'
  echo "ip_forward=$(sysctl -n net.ipv4.ip_forward)"
} | tee "$E/identity.txt"; echo "EXIT=$?"

# --- 1) Colisiones con un laboratorio existente (solo lectura) ----------------
{
  ip netns list | awk '{print $1}' | grep -qx aigate-e7 && echo COLLISION_NETNS
  ip link show veth-h-e7 >/dev/null 2>&1 && echo COLLISION_VETH_HOST
  ip link show veth-n-e7 >/dev/null 2>&1 && echo COLLISION_VETH_NS
  ip -4 addr | grep -q '10\.203\.7\.' && echo COLLISION_ADDR
  ss -Hltn | awk '{print $4}' | grep -Eq ':(18080|18443|8501)$' && echo COLLISION_PORT
  [ -e "/run/user/$(id -u)/aigate-e7" ] && echo COLLISION_RUNDIR
  [ -e /usr/local/libexec/aigate-enforcer ] && echo "PREEXISTING_HELPER (se reinstalará)"
  sudo test -e /var/lib/aigate-enforcer && echo "PREEXISTING_STATE (no se borrará)" && touch "$E/state.preexisting"
  echo COLLISION_CHECK_DONE
} | tee "$E/collisions.txt"

# --- 2) Huella del firewall del host ANTES (sudo, solo lectura) ---------------
sudo nft -s list ruleset | sha256sum | tee "$E/host-before.sha"; echo "EXIT=$?"

# --- 3) Instalar el helper (sudo) ----------------------------------------------
sudo scripts/enforcer_install.sh install 2>&1 | tee "$E/install.log"; echo "EXIT=$?"

# --- 4) Laboratorio (sudo) y comprobación --------------------------------------
sudo scripts/e7_lab.sh up 2>&1 | tee "$E/lab-up.log"; echo "EXIT=$?"
sudo ip netns exec aigate-e7 nft -s list table inet lab_foreign | sha256sum | tee "$E/foreign-before.sha"
sudo scripts/enforcer_install.sh check 2>&1 | tee "$E/check.log"; echo "EXIT=$?"
# → «laboratorio listo»: si el agente hace el paso 5, avisa aquí y espera.

# --- 5a) E7.1 como usuario ordinario (SIN sudo; SudoTransport + helper root) ---
.venv/bin/python scripts/e7_demo.py preflight 2>&1 | tee "$E/preflight.log"; echo "EXIT=$?"
.venv/bin/python scripts/e7_demo.py run --out "$E/e7-privileged.json" 2>&1 | tee "$E/run.log"; echo "EXIT=$?"
.venv/bin/python scripts/e7_demo.py extract "$E/e7-privileged.json" | tee "$E/extract.json"; echo "EXIT=$?"

# --- 5b) E8 en el navegador (SIN sudo; transporte sudo por defecto) ------------
# Almacén y registro propios del ensayo para no mezclar con var/:
export AIGATE_POLICY_STORE="$E/policy" AIGATE_CONSOLE_DIR="$E/console"
make dashboard          # en otra terminal; abrir http://127.0.0.1:8501 y seguir docs/DASHBOARD.md §10
#                         pasos 2–9 (en vez de 8599). Cerrar con Ctrl-C al terminar.
cp -r "$E/console/evidence" "$E/e8-evidence" 2>/dev/null; ls "$E/e8-evidence" | wc -l

# --- 6) Evidencia DESPUÉS, antes de limpiar (sudo, solo lectura) --------------
{
  sudo ip netns exec aigate-e7 nft -s list table inet lab_foreign | sha256sum | diff -q - "$E/foreign-before.sha" >/dev/null && echo FOREIGN_OK || echo FOREIGN_FAIL
  sudo nft -s list ruleset | sha256sum | diff -q - "$E/host-before.sha" >/dev/null && echo HOST_OK || echo HOST_FAIL
  [ "$(sysctl -n net.ipv4.ip_forward)" = "$(sed -n 's/^ip_forward=//p' "$E/identity.txt")" ] && echo IPFWD_OK || echo IPFWD_FAIL
  if sudo ip netns exec aigate-e7 nft list table inet aigate_policy >/dev/null 2>&1; then echo OWN_TABLE_PRESENT; else echo OWN_TABLE_ABSENT; fi
} | tee "$E/after.txt"
sudo cat /etc/aigate/enforcer.version | tee "$E/enforcer.version"
sudo cat /var/lib/aigate-enforcer/lab-agent.json > "$E/helper-state.json"
sudo scripts/e7_lab.sh status > "$E/lab-status.txt" 2>&1

# --- 7) Limpieza condicionada a propiedad ---------------------------------------
# 7a) Si el paso 6 imprimió OWN_TABLE_PRESENT: desde la consola, Reglas → Aplicación →
#     «Retirar filtro AIGate» (cleanup a través del helper; comprueba la propiedad).
# 7b) Servidores del fixture que hubieran quedado (solo los del laboratorio, solo de tu usuario).
pgrep -u "$(id -u)" -f 'fixtures/fixture_server.py --host 10.203.7.1' && pkill -u "$(id -u)" -f 'fixtures/fixture_server.py --host 10.203.7.1'
# 7c) Laboratorio: solo se borra si contiene la tabla testigo inet lab_foreign.
sudo scripts/e7_lab.sh down 2>&1 | tee "$E/lab-down.log"; echo "EXIT=$?"
# 7d) Opcional (si no se va a seguir usando el helper): sudo scripts/enforcer_install.sh uninstall
#     y solo si NO existe "$E/state.preexisting":  sudo rm -rf /var/lib/aigate-enforcer
{
  ip netns list | awk '{print $1}' | grep -qx aigate-e7 && echo NETNS_STILL_PRESENT || echo NETNS_GONE
  ip link show veth-h-e7 >/dev/null 2>&1 && echo VETH_STILL_PRESENT || echo VETH_GONE
  [ -e "/run/user/$(id -u)/aigate-e7" ] && echo RUNDIR_STILL_PRESENT || echo RUNDIR_GONE
  sudo nft -s list ruleset | sha256sum | diff -q - "$E/host-before.sha" >/dev/null && echo HOST_OK_AFTER_CLEANUP || echo HOST_FAIL_AFTER_CLEANUP
} | tee "$E/final.txt"

# --- 8) Qué devolver ------------------------------------------------------------
tar -C /tmp -czf /tmp/e8-priv-evidence.tgz e8-priv && sha256sum /tmp/e8-priv-evidence.tgz
cat "$E/identity.txt" "$E/collisions.txt" "$E/after.txt" "$E/final.txt"; tail -n 25 "$E/run.log"
```

Devolver: salida de los pasos 0, 1, 6 y 7, cada `EXIT=`, las últimas líneas de `run.log`,
`extract.json` y `/tmp/e8-priv-evidence.tgz` con su sha256. Criterio: `BASE_OK`, ningún
`COLLISION_*`, `PREFLIGHT OK`, `E7 recorrido: PASS`, en la consola «bloqueo verificado» +
«excepción verificada» + «control externo conserva conectividad» y, tras revertir, «conectividad
verificada»; `FOREIGN_OK`, `HOST_OK`, `IPFWD_OK`, `OWN_TABLE_ABSENT`, `NETNS_GONE`, `VETH_GONE`,
`RUNDIR_GONE`, `HOST_OK_AFTER_CLEANUP`. `HOST_OK` puede fallar si otro software modifica el
firewall del host durante el ensayo: indicarlo.

**Reanudación**: con esa salida, el agente registra la validación privilegiada en
`PROJECT_STATUS.md` §4, sustituye las capturas del laboratorio userns por las del namespace real si
el operador las aporta (o las toma él con «laboratorio listo») y, si todo pasa, declara `E8_DONE`.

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
