# HANDOFF — AIGate

> Punto exacto de reanudación tras el correctivo E7.1.
>
> Actualizado: 2026-12-06
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`, rama `entrega-7-correctivo` sobre `main`
> `0534bde` (E7 integrada, PR #6; CI de `main` verde, run 47659710760).

---

## ENTREGA ACTUAL

**E7.1 — Correctivo de seguridad, concurrencia y recuperación de E7.**
Estado: **`CORRECTIVO_IMPLEMENTADO_VALIDACION_PRIVILEGIADA_PENDIENTE`.** Los hallazgos C01–C06 se
reprodujeron sobre `0534bde` y están corregidos, con pruebas de regresión. El recorrido y los
escenarios adversos pasan con kernel y nftables reales en un namespace de usuario. Falta repetirlo
con el helper instalado vía sudo (bloque más abajo). Todo **sin commitear**. No se ha empezado E8.

## QUÉ CAMBIA E7.1

| Hallazgo | Corrección |
|---|---|
| C01 recuperación en otro namespace, en el host o sobre una tabla ajena | Un `NsPin` (descriptor + `dev:ino`) por petición; host rechazado en **todas** las operaciones; `binding.netns_id` persistido y `netns_id` en cada `pending` → `netns_changed` sin escribir; tabla sin propiedad → `foreign_table` sin tocarla; `rebind` explícito |
| C02 ABA del token | Token `{epoch, generation, revision, digest}`; `generation` +1 solo por transición confirmada |
| C03 `request_id` reutilizado con otro contenido | Huella de la petición; `request_id_conflict`; resultado ligado al id en la **misma escritura** que la transición; respuestas históricas marcadas + bloque `current` |
| C04 `already_effective` sin acreditar | `apply` acredita siempre antes del atajo |
| C05 laboratorio | root no crea, escribe ni borra en `/run/user/<uid>`; `down` solo con la tabla testigo; no borra interfaces del host por nombre; deshacer también si el fixture no arranca |
| C06 instalación | `check` exige stdout vacío con argumentos (el helper no llegó a ejecutarse); `enforcer.version` + `helper_version` en cada respuesta; comparación instalada ↔ checkout; `e7_demo.py` se niega a validar con otra versión; `extract` |

Además: restauración no verificable → `failed_unverified` + `restore_unverified` (no bloquea; se
conserva aunque el namespace cambie y vuelva); estado de E7 (formato 1) migrado; errores de lanzar
`nft` y excepciones inesperadas → JSON explícito, nunca éxito. Contrato completo: `docs/POLICY.md` §10.

### Archivos modificados

```text
src/aigate/enforcement/helper.py   # estado formato 2, NsPin/Ctx, binding, token, fingerprint, rebind, _done, HELPER_VERSION
src/aigate/enforcement/client.py   # EnforcementUnavailable(code), expected_effective → current.token, send/prepare_apply/rebind/status(process)
src/aigate/enforcement/demo.py     # recorrido con generación, ABA, conflicto de id, already_effective acreditado, traza E6
scripts/e7_userns_lab.py           # 11 escenarios adversos (T05–T11, T25, T29, M1, fallo tras confirmar)
scripts/e7_lab.sh  scripts/enforcer_install.sh  scripts/e7_demo.py
tests/unit/test_enforcement_contract.py  tests/unit/test_enforcement_userns.py
docs/{POLICY,DECISIONS,PROJECT_STATUS,PROJECT_CONTEXT,HANDOFF}.md  README.md
```

## COMANDOS Y RESULTADOS (este ciclo)

| Comando | Resultado |
|---|---|
| `unshare -rnm --fork … /tmp/e7c_repro.py` sobre `0534bde` | C01a/b/c, C02, C03, C04 reproducidos (desechable, fuera del repo) |
| `pytest -q tests/unit/test_policy_*.py` | 53 passed |
| `pytest -q tests/unit/test_enforcement_*.py` | 55 passed (incluye 4 tests de kernel en userns) |
| `make check` | 308 passed, 0 skipped |
| `make pre-commit` | todos los hooks Passed |
| `git diff --check`, `bash -n scripts/e7_lab.sh scripts/enforcer_install.sh` | OK |
| `unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py --out /tmp/e7-corrective-userns.json` | recorrido 19/19; 11 escenarios conformes; tabla ajena y ruleset del host simulado intactos; `helper_version` `e4bb55d55e63d4c1` |
| Copia instalada simulada (`/usr/bin/python3 -IB`, `aigate_enforcer/`) | `HELPER_VERSION` igual al checkout |
| Revisión independiente (subagente) | 1 mayor + 3 menores encontrados, corregidos y re-verificados |
| Validación con sudo | **pendiente** (operador) |

## VALIDACIÓN PRIVILEGIADA PENDIENTE (bloque para el operador)

Máquina: este Kali (kernel 7.1.5, nftables 1.1.7, iproute2 7.2.0, `/usr/bin/python3` 3.14.8). Directorio
`/home/kali/Development/Firewall/AI-Gate`, rama `entrega-7-correctivo` (base `0534bde`). Sin red
externa, credenciales, PCAP ni modelo. Las evidencias quedan en `/tmp/e71-priv` **antes** de limpiar.

```bash
# === E7.1 — validación privilegiada (operador, Kali local) ===================
# Pega bloque a bloque. Si alguna línea imprime COLLISION_* o *_FAIL, detente y devuelve la salida.
# No toca el firewall del host ni ip_forward; root nunca escribe en /run/user/<uid>.

# --- 0) Identidad y versión (SIN sudo) ----------------------------------------
cd /home/kali/Development/Firewall/AI-Gate
E=/tmp/e71-priv
mkdir -m 0700 "$E" && echo EVIDENCE_DIR_OK || echo "COLLISION_EVIDENCE_DIR: $E ya existe (muévelo)"
{
  echo "host=$(hostname) user=$(id -un) uid=$(id -u) date=$(date -u +%FT%TZ)"
  echo "pwd=$(pwd) branch=$(git rev-parse --abbrev-ref HEAD) head=$(git rev-parse HEAD)"
  git merge-base --is-ancestor 0534bdefeb7b55a217703cee8298c3b989c5b68e HEAD && echo BASE_OK || echo BASE_FAIL
  echo "dirty_enforcement=$(git status --porcelain -- src/aigate/enforcement scripts | wc -l)"
  .venv/bin/python -c 'from aigate.enforcement.helper import HELPER_VERSION as v; print("checkout_helper_version=" + v)'
  echo "ip_forward=$(sysctl -n net.ipv4.ip_forward)"
} | tee "$E/identity.txt"

# --- 1) Colisiones con un laboratorio existente (solo lectura) ----------------
{
  ip netns list | awk '{print $1}' | grep -qx aigate-e7 && echo COLLISION_NETNS
  ip link show veth-h-e7 >/dev/null 2>&1 && echo COLLISION_VETH_HOST
  ip link show veth-n-e7 >/dev/null 2>&1 && echo COLLISION_VETH_NS
  ip -4 addr | grep -q '10\.203\.7\.' && echo COLLISION_ADDR
  ss -Hltn | awk '{print $4}' | grep -Eq ':(18080|18443)$' && echo COLLISION_PORT
  [ -e "/run/user/$(id -u)/aigate-e7" ] && echo COLLISION_RUNDIR
  [ -e /usr/local/libexec/aigate-enforcer ] && echo "PREEXISTING_HELPER (se reinstalará)"
  sudo test -e /var/lib/aigate-enforcer && echo "PREEXISTING_STATE (no se borrará)" && touch "$E/state.preexisting"
  echo COLLISION_CHECK_DONE
} | tee "$E/collisions.txt"

# --- 2) Huella del firewall del host ANTES (sudo, solo lectura) ---------------
sudo nft -s list ruleset | sha256sum | tee "$E/host-before.sha"

# --- 3) Instalar el helper (sudo) y comprobar la regla -------------------------
sudo scripts/enforcer_install.sh install 2>&1 | tee "$E/install.log"

# --- 4) Laboratorio (sudo) ------------------------------------------------------
sudo scripts/e7_lab.sh up 2>&1 | tee "$E/lab-up.log"
sudo ip netns exec aigate-e7 nft -s list table inet lab_foreign | sha256sum | tee "$E/foreign-before.sha"
sudo scripts/enforcer_install.sh check 2>&1 | tee "$E/check.log"

# --- 5) Recorrido como usuario ordinario (SIN sudo; SudoTransport + helper root) -
.venv/bin/python scripts/e7_demo.py preflight 2>&1 | tee "$E/preflight.log"
.venv/bin/python scripts/e7_demo.py run --out "$E/e7-corrective-privileged.json" 2>&1 | tee "$E/run.log"
.venv/bin/python scripts/e7_demo.py extract "$E/e7-corrective-privileged.json" | tee "$E/extract.json"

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
# 7a) Solo si el paso 6 imprimió OWN_TABLE_PRESENT: retirarla A TRAVÉS del helper (comprueba propiedad).
#     .venv/bin/python -c 'from aigate.enforcement.client import *; from aigate.policy.store import PolicyStore; c=EnforcementClient(PolicyStore(), "lab-agent", SudoTransport()); print(c.cleanup(expected_effective(c.status())))'
# 7b) Servidores del fixture que hubieran quedado (solo los del laboratorio, solo de tu usuario).
pgrep -u "$(id -u)" -f 'fixtures/fixture_server.py --host 10.203.7.1' && pkill -u "$(id -u)" -f 'fixtures/fixture_server.py --host 10.203.7.1'
# 7c) Laboratorio: solo se borra si contiene la tabla testigo inet lab_foreign; no borra interfaces por nombre.
sudo scripts/e7_lab.sh down 2>&1 | tee "$E/lab-down.log"
# 7d) Opcional (si no se va a empezar E8 en esta máquina): retirar el helper; conserva el estado.
#     sudo scripts/enforcer_install.sh uninstall
#     y solo si NO existe "$E/state.preexisting":  sudo rm -rf /var/lib/aigate-enforcer
{
  ip netns list | awk '{print $1}' | grep -qx aigate-e7 && echo NETNS_STILL_PRESENT || echo NETNS_GONE
  ip link show veth-h-e7 >/dev/null 2>&1 && echo VETH_STILL_PRESENT || echo VETH_GONE
  [ -e "/run/user/$(id -u)/aigate-e7" ] && echo RUNDIR_STILL_PRESENT || echo RUNDIR_GONE
  sudo nft -s list ruleset | sha256sum | diff -q - "$E/host-before.sha" >/dev/null && echo HOST_OK_AFTER_CLEANUP || echo HOST_FAIL_AFTER_CLEANUP
} | tee "$E/final.txt"

# --- 8) Qué devolver ------------------------------------------------------------
tar -C /tmp -czf /tmp/e71-priv-evidence.tgz e71-priv && sha256sum /tmp/e71-priv-evidence.tgz
cat "$E/identity.txt" "$E/collisions.txt" "$E/after.txt" "$E/final.txt"; tail -n 25 "$E/run.log"
```

Devolver: la salida de los pasos 0, 1, 6 y 7 (`identity.txt`, `collisions.txt`, `after.txt`,
`final.txt`), las últimas líneas de `run.log` (PASS/FAIL por comprobación), `extract.json` y
`/tmp/e71-priv-evidence.tgz` con su sha256. Criterio: `BASE_OK`, ningún `COLLISION_*`,
`PREFLIGHT OK`, `E7 recorrido: PASS`, `FOREIGN_OK`, `HOST_OK`, `IPFWD_OK`, `OWN_TABLE_ABSENT`,
`NETNS_GONE`, `VETH_GONE`, `RUNDIR_GONE`, `HOST_OK_AFTER_CLEANUP`. `HOST_OK` puede fallar si otro
software modifica el firewall del host durante el ensayo: indicarlo.

## CONTRATO PARA E8

Ver `docs/POLICY.md` §10.5–10.9 (token, idempotencia, recuperación, errores y flujo en 13 pasos).
Resumen: token copiado de `current.token` tal como se mostró; un `request_id` por confirmación,
reenviado sin cambios tras timeout o rerun; `stale_request` → refrescar y reconfirmar;
`replayed` = resultado histórico, el estado es `current`; `EnforcementUnavailable` no debe impedir
MONITOR/SIMULATE; `connection_verified` es siempre `false` en el helper.

## DECISIONES

P-26…P-31 (E7) y **P-32…P-34** (E7.1) son **propuestas pendientes de aprobación**
(`docs/DECISIONS.md`). Se preservan D-039 y D-041…D-046.

## PROBLEMAS Y LÍMITES CONOCIDOS

| # | Límite | Impacto |
|---|---|---|
| 1 | Validación privilegiada no ejecutada (el agente no tiene sudo) | E7 no puede cerrarse |
| 2 | Escenarios adversos (fallos inyectados, namespace sustituido, tabla ajena, estado legado) solo en userns | El código es el mismo; la configuración real es de root |
| 3 | El filtro afecta a todo proceso del namespace | Enumerado en `scope` |
| 4 | Dedupe de `request_id` limitada a 500 peticiones mutantes | Un id más antiguo se ejecutaría de nuevo (con token obsoleto → `stale_request`) |
| 5 | La regla sudo de AIGate no limita otros permisos sudo del usuario | Independientes; no los gestiona el instalador |
| 6 | `expected_effective` cambia de formato (incompatible con el cliente de E7) | Intencionado; no hay consumidores fuera del repo |

## HORAS DE ESTE CICLO

Agente: 2026-12-06 14:24Z → ≈14:58Z (≈0,6 h de reloj, sin contar el contexto previo resumido).
Humano: no medido. Horas efectivas conocidas: no registradas; saldo acumulado desconocido. Coste 0 €.

## SIGUIENTE ENTREGA

**Entrega 8 — Consola Streamlit**, tras la validación privilegiada, revisión y merge de E7.1.

## PRIMERA ACCIÓN RECOMENDADA (revisor)

```bash
cd /home/kali/Development/Firewall/AI-Gate
git switch entrega-7-correctivo && git status --short
make check
unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py --out /tmp/e7-corrective-userns.json >/dev/null && echo USERNS_OK
.venv/bin/python scripts/e7_demo.py extract /tmp/e7-corrective-userns.json
# después, el bloque «VALIDACIÓN PRIVILEGIADA PENDIENTE»
```

---

## Historia

- E7 (enforcement) integrada en `0534bde` (PR #6; implementación `b57e3a6`).
- E6 en `08fc74b` (PR #5), correctivo en `cb7a816`. E5 en `db94b0c`; E4 en `aeac639`.

## Recuperación del entorno

```bash
git switch entrega-7-correctivo
git status --short --branch
make check
ip netns list                        # vacío salvo aigate-e7 durante el ensayo
sysctl net.ipv4.ip_forward           # 0 (E7 no lo cambia)
sudo scripts/e7_lab.sh status        # si hay laboratorio
```

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales; no publicar PCAP, logs, artefactos ni `var/policy/`.
- No editar `/etc/aigate/*`, `/var/lib/aigate-enforcer` ni la copia instalada a mano: reinstalar.
- No ampliar la regla sudoers ni dar argumentos al helper; no exponer `scripts/e7_lab.sh` a la web.
- No borrar `inet aigate_policy` a mano sin comprobar su comentario `aigate-enforcer agent=…`.
- No permitir que el ML produzca `BLOCK`/`ALLOW` (D-039) ni traducir reglas `monitor_only`.
- No registrar en `DECISIONS.md` como aprobado nada que no lo esté.
