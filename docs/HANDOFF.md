# HANDOFF — AIGate

> Punto exacto de reanudación tras ejecutar la Entrega 7.
>
> Actualizado: 2026-12-06
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`, rama `entrega-7-preparar-conexion-web`.

---

## ENTREGA ACTUAL

**Entrega 7 — Aplicación verificable de políticas en el namespace del agente.**
Estado exacto: **implementación lista; validación privilegiada pendiente.** El recorrido completo
ha pasado con kernel y nftables reales en un namespace de usuario (sin sudo); falta que el operador
lo repita con el helper instalado vía sudo sobre el namespace real `aigate-e7` (bloque copiable más
abajo). No se ha empezado E8.

Base: `main` = `cb7a816` (E6 + correctivo, PR integrado; CI verde según el revisor). Todo **sin
commitear** (commit, push, PR y merge corresponden al usuario).

## QUÉ ENTREGA E7

Una fachada sin privilegios (`aigate.enforcement.client.EnforcementClient`) con `status`, `preview`,
`apply`, `rollback` y `cleanup`, que habla con un helper privilegiado mínimo por una regla sudo fija.
El helper traduce el plan E6 de una revisión guardada a una tabla nftables propia dentro del
namespace del agente, acredita en vivo el ámbito, verifica lo instalado, registra y reconcilia.

```mermaid
flowchart LR
    E8["E8 / e7_demo.py (usuario)"] -->|EnforcementClient| P["PolicyStore rNNNN + plan E6"]
    E8 -->|"sudo -n /usr/local/libexec/aigate-enforcer (JSON stdin)"| H["helper (root, stdlib)"]
    H -->|"SUDO_UID, config root"| V["valida cliente, op, revisión, expected_effective"]
    H -->|"/proc + pidfd + fd del netns"| S["acredita agente y namespace"]
    H -->|"setns(fd) + nft -c / nft -f"| K["inet aigate_policy en aigate-e7"]
    H -->|"nft -j + recheck"| R["verifica y registra /var/lib/aigate-enforcer"]
```

### Archivos creados

```text
src/aigate/enforcement/nft.py       # Entry, parse_entries, plan_digest, render, parse_table, verify
src/aigate/enforcement/scope.py     # accredit, recheck, PinnedScope, starttime_of
src/aigate/enforcement/helper.py    # Enforcer (status/preview/apply/rollback/cleanup), NftRunner, main
src/aigate/enforcement/client.py    # EnforcementClient, SudoTransport, LocalTransport, agent_process
src/aigate/enforcement/demo.py      # recorrido E7 común (sudo y namespace de usuario)
fixtures/agent_probe.py             # FIXTURE del agente con un hijo persistente
fixtures/enforcement/nft-nominal.json   # salida real de nft -j (sintética) para tests puros
scripts/enforcer_install.sh         # sudo, una vez: helper root + config + sudoers + huellas
scripts/e7_lab.sh                   # sudo: namespace aigate-e7, veth, tabla ajena, fixture del agente
scripts/e7_demo.py                  # usuario: preflight y recorrido contra el helper instalado
scripts/e7_userns_lab.py            # sin sudo: mismo recorrido con kernel real en unshare -rnm
tests/unit/test_enforcement_nft.py        # 24 tests puros del adaptador
tests/unit/test_enforcement_contract.py   # 16 tests del contrato sin kernel
tests/unit/test_enforcement_userns.py     # 3 tests sobre el laboratorio con kernel real
```

### Archivos modificados

```text
docs/{POLICY,PROJECT_CONTEXT,PROJECT_STATUS,HANDOFF,DECISIONS}.md, README.md
```

## COMANDOS Y RESULTADOS (este ciclo)

| Comando | Procedencia | Resultado |
|---|---|---|
| `.venv/bin/python -m pytest -q tests/unit/test_policy_*.py` | unitarias | 53 passed |
| `.venv/bin/python -m pytest -q tests/unit/test_enforcement_*.py` | unitarias + kernel en userns | 43 passed |
| `make check` | unitarias + kernel en userns | Ruff y formato OK; **296 passed, 0 skipped** |
| `unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py --out /tmp/e7-userns.json` | conectividad real sin sudo | 16/16 comprobaciones del recorrido + 6 escenarios (abajo) |
| Copia instalada simulada (`/usr/bin/python3 -IB` + `aigate_enforcer/*`) | sin root | importa solo stdlib y sus 3 módulos; sin root → `not_root`; con argumentos → `invalid_request` |
| `bash -n scripts/e7_lab.sh scripts/enforcer_install.sh` | sintaxis | OK (shellcheck no instalado) |
| `sudo scripts/enforcer_install.sh install`, `sudo scripts/e7_lab.sh up`, `scripts/e7_demo.py run` | **privilegiada** | **pendiente** (operador) |
| CI del SHA de E7 | — | no existe hasta el push |

Recorrido en namespace de usuario (kernel 7.1.5, nftables 1.1.7; IP 10.203.7.1, puertos 18080 permitido y
18443 bloqueado):

| Comprobación | Resultado |
|---|---|
| Línea base: agente, hijo y externo alcanzan ambos puertos | ok |
| Preview: instala `wl-lab-allowed` (accept) antes que `bl-lab-host` (drop), ámbito `verified`, sin mutar | ok |
| Un descendiente del agente comparte el namespace | ok |
| Apply verificado; huellas del ruleset del host simulado y de la tabla ajena iguales antes y después | ok |
| Agente e hijo alcanzan 18080 y dan `timeout` en 18443; el externo alcanza ambos | ok |
| Contadores: `bl-lab-host` y `wl-lab-allowed` crecen con los intentos (≥2 cada uno) | ok |
| Mismo `request_id` → `replayed`; nueva petición igual → `already_effective`; historial `[null]` | ok |
| Obsoleta, `starttime` falso, proceso fuera del namespace, agente desconocido, `plan_digest` alterado → rechazo sin mutar | ok |
| Preview de la revisión con conflicto (REVIEW): retira accept y drop y explica exclusiones | ok |
| Sustitución: el drop anterior deja de operar; nueva revisión efectiva verificada | ok |
| Rollback a la nominal: el bloqueo vuelve a operar | ok |
| Cliente reabierto: estado comunicado = kernel | ok |
| Cleanup: solo objetos propios, repetible (`already_clean`), conectividad recuperada | ok |

Escenarios con control de la configuración (solo en el laboratorio sin sudo):

| Escenario | Resultado |
|---|---|
| Fallo entre kernel y registro | Al reabrir: reconciliado como aplicado, `consistent`, reintento con el mismo `request_id` → `replayed` |
| Kernel desconocido (regla intrusa + fallo) | Restaurada la última revisión buena; intruso eliminado; `consistent` |
| Namespace sustituido entre validar y aplicar | `failed_restored`; efectiva la anterior; kernel del namespace original restaurado |
| Namespace configurado = host | `scope_host_netns` |
| uid no autorizado | `unauthorized` |
| Tabla `aigate_policy` ajena (sin comentario de propiedad) | `foreign_table`; intacta |

## VALIDACIÓN PRIVILEGIADA PENDIENTE (bloque para el operador)

Máquina: este laboratorio Kali. Directorio: `/home/kali/Development/Firewall/AI-Gate`, rama
`entrega-7-preparar-conexion-web`. Requisitos comprobados: nftables 1.1.7, iproute2 7.2.0,
`/usr/bin/python3` 3.14.8 con `os.setns`/`os.pidfd_open`, `setpriv`, `visudo`. No usa red externa,
credenciales, PCAP ni el modelo.

```bash
cd /home/kali/Development/Firewall/AI-Gate

# 1) [sudo] Huella del firewall del host ANTES (solo lectura)
sudo nft -s list ruleset | sha256sum > /tmp/e7-host-before.sha

# 2) [sudo, una vez] Instala el helper: copia root en /usr/local/lib/aigate-enforcer,
#    /usr/local/libexec/aigate-enforcer, /etc/aigate/enforcer.json, /etc/sudoers.d/aigate-enforcer
#    (solo ese ejecutable, sin argumentos) y comprueba la regla como tu usuario.
sudo scripts/enforcer_install.sh install

# 3) [sudo] Laboratorio: namespace aigate-e7, veth-h-e7 10.203.7.1/30 <-> veth-n-e7 10.203.7.2/30,
#    tabla ajena inet lab_foreign y el FIXTURE del agente como tu usuario. Sin NAT ni ip_forward.
sudo scripts/e7_lab.sh up
sudo ip netns exec aigate-e7 nft -s list table inet lab_foreign | sha256sum > /tmp/e7-foreign-before.sha

# 4) [SIN sudo] Recorrido como usuario ordinario a través de la fachada de E8
.venv/bin/python scripts/e7_demo.py preflight
.venv/bin/python scripts/e7_demo.py run --out /tmp/e7-evidence.json

# 5) [sudo] Comprobaciones DESPUÉS (solo lectura)
sudo ip netns exec aigate-e7 nft -s list table inet lab_foreign | sha256sum | diff - /tmp/e7-foreign-before.sha && echo FOREIGN_OK
sudo nft -s list ruleset | sha256sum | diff - /tmp/e7-host-before.sha && echo HOST_OK

# 6) [sudo] Limpieza
sudo scripts/e7_lab.sh down
sudo scripts/enforcer_install.sh uninstall   # opcional; conserva /var/lib/aigate-enforcer
```

Si algo falla a mitad, limpia así (idempotente):

```bash
pkill -u "$USER" -f 'fixtures/fixture_server.py --host 10.203.7.1' || true
sudo ip netns exec aigate-e7 nft delete table inet aigate_policy 2>/dev/null || true
sudo scripts/e7_lab.sh down
sudo scripts/enforcer_install.sh uninstall
```

Qué devolver (agregado, sin datos privados):

```bash
.venv/bin/python scripts/e7_demo.py run --out /tmp/e7-evidence.json   # su salida PASS/FAIL por línea
.venv/bin/python -c "import json;d=json.load(open('/tmp/e7-evidence.json'));t={s['step']:s['data'] for s in d['timeline']};print(d['passed']);print(json.dumps({'delta':t['counter_delta:nominal'],'scope':{k:t['apply:nominal']['scope'][k] for k in ('netns_path','netns_id','host_netns_id','agent_process','verified_at')},'preservation':t['apply:nominal']['preservation']},indent=1))"
# y las líneas FOREIGN_OK / HOST_OK y la salida de 'sudo scripts/enforcer_install.sh install'
```

Reanudación: con esa salida, registrar el resultado en `PROJECT_STATUS.md` §4 (procedencia
«laboratorio privilegiado») y cambiar el estado a «validada». Si falla una comprobación, la salida
indica cuál; el estado de E7 sigue siendo «validación privilegiada pendiente».

## CONTRATO PARA E8

```python
from aigate.enforcement.client import (
    EnforcementClient,
    SudoTransport,
    agent_process,
    expected_effective,
)
from aigate.policy.store import PolicyStore

client = EnforcementClient(PolicyStore(), "lab-agent", SudoTransport())
status = client.status()  # effective, consistent, kernel.counters, history, pending
process = agent_process(pid)  # pid del agente (p. ej. /run/user/<uid>/aigate-e7/agent.json)
preview = client.preview("r0002", process)  # changes.install/remove/keep, excluded, scope
result = client.apply("r0002", expected_effective(status), process, request_id)
# result["result"]: applied | already_effective | rejected | failed_restored | failed_unverified
back = client.rollback(expected_effective(client.status()), process)
client.cleanup(expected_effective(client.status()))
```

- E8 debe generar un `request_id` por acción del operador y reutilizarlo en los reintentos (rerun de
  Streamlit, doble clic): la segunda llamada devuelve la respuesta registrada (`replayed`).
- `expected_effective` sale del último `status` mostrado; si otra pestaña cambió el estado, el helper
  responde `stale_request` y E8 debe refrescar.
- Mostrar por separado: revisión guardada (`PolicyStore.status()`), regla instalada
  (`status.effective` + `consistent` + `kernel.header`) y conexión verificada (sonda + contador).
- Los errores tienen `error.code` estable: `unauthorized`, `unknown_agent`, `invalid_request`,
  `invalid_revision`, `plan_*`, `plan_digest_mismatch`, `stale_request`, `scope_*`, `foreign_table`,
  `no_history`, `nft_error`, `verification_failed`.

## DECISIONES

Propuestas **P-26…P-31** (`docs/DECISIONS.md`), implementadas y **pendientes de aprobación**:
mecanismo sudo sin argumentos y helper root solo con stdlib; reparto cliente/helper; acreditación por
fd del namespace + pid/starttime/pidfd; tabla propia con guardas de perímetro y conexión nueva y
contadores; estado, idempotencia, reconciliación, rollback y cleanup; topología del laboratorio.

## PROBLEMAS Y LÍMITES CONOCIDOS

| # | Límite | Impacto |
|---|---|---|
| 1 | Validación privilegiada no ejecutada por el agente (sin sudo) | E7 no puede declararse cerrada hasta el bloque anterior |
| 2 | El filtro afecta a todo proceso del namespace, no solo al agente | Documentado y enumerado en `scope.sharing_filter` |
| 3 | Solo conexiones nuevas salientes por el veth del namespace; IPv6 desactivado en el laboratorio | Reglas `inbound`/`internal` siguen en monitorización (D-044) |
| 4 | El helper confía en el plan que construye el cliente autorizado (P-27) | La frontera es el alcance; un plan alterado solo afecta a la política del propio operador en su agente |
| 5 | Los escenarios de sustitución de namespace, fallo inyectado y tabla ajena se prueban en el laboratorio sin sudo, no en el privilegiado | El código es el mismo; cambia la configuración, que en real es de root |
| 6 | En CI con AppArmor restrictivo los 3 tests de kernel se omiten con motivo | Las pruebas puras siguen ejecutándose |

## HORAS DE ESTE CICLO

Ejecución del agente medida con el reloj del sistema: 2026-12-06 09:48Z → 10:17Z (≈0,5 h). No
equivale a horas humanas. Consumo histórico de E1–E6: no registrado; saldo sobre las 24 h pendiente.
Coste: 0 €.

## SIGUIENTE ENTREGA

**Entrega 8 — Consola Streamlit**, tras la validación privilegiada y el merge de E7.

## PRIMERA ACCIÓN RECOMENDADA (revisor)

```bash
cd /home/kali/Development/Firewall/AI-Gate
git switch entrega-7-preparar-conexion-web && git status --short
make check
unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py --out /tmp/e7-userns.json >/dev/null && echo USERNS_OK
# después, el bloque «VALIDACIÓN PRIVILEGIADA PENDIENTE»
```

---

## Historia

- E6 (motor de políticas) integrada en `08fc74b` (PR #5); correctivo del plan para E7 integrado en
  `cb7a816`. El relevo detallado de ambos está en el historial de Git de este fichero.
- E5 (modelo) en `db94b0c` (PR #4); E4 en `aeac639` (PR #3).

## Recuperación del entorno

```bash
git switch entrega-7-preparar-conexion-web
git status --short --branch
make check
ip netns list                        # vacío salvo aigate-e7 durante el ensayo
sysctl net.ipv4.ip_forward           # 0 (E7 no lo cambia)
sudo scripts/e7_lab.sh status        # si hay laboratorio
```

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales; no publicar PCAP, logs, artefactos, bundles ni
  almacenes `var/policy/`.
- No editar `/etc/aigate/enforcer.json`, `/var/lib/aigate-enforcer` ni la copia instalada a mano:
  reinstalar con `scripts/enforcer_install.sh`.
- No ampliar la regla sudoers ni dar argumentos al helper; no exponer `scripts/e7_lab.sh` a la web.
- No permitir que el ML produzca `BLOCK`/`ALLOW` (D-039) ni traducir reglas `monitor_only`.
- No registrar en `DECISIONS.md` como aprobado nada que no lo esté.
