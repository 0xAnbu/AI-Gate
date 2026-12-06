# POLICY — Motor de políticas (E6) y aplicación en el namespace del agente (E7) de AIGate

> Contrato del motor de reglas, la simulación y las revisiones (`src/aigate/policy/`) y de su
> aplicación en el namespace del agente (`src/aigate/enforcement/`, §10).
> Decisiones: D-039 y D-041…D-046 (`docs/DECISIONS.md`); propuestas de E7 P-26…P-31.
> MONITOR, SIMULATE y guardar una revisión **no** tocan la red: `enforcement.state` de cada decisión
> sigue siendo `not_applied`. Solo `apply`/`rollback`/`cleanup` del helper de E7 instalan o retiran la
> tabla propia, y lo efectivo se consulta con `status` (§10).

## 1. Módulos

| Módulo | Responsabilidad |
|---|---|
| `rules.py` | `Rule`, `Match`, `parse_rule`, `validate_rules` (errores por campo y advertencias de solapamiento), coincidencia de dominio |
| `events.py` | `Event`, `ScopeEvidence`, `MLEvidence`; `load_events` (JSON/JSONL/YAML), `replay_session` (Zeek), `attach_features`, `score_events` (contrato E5) |
| `engine.py` | `match_rule`, `evaluate_event`, `monitor` (MONITOR), `simulate` (SIMULATE), `assess_revision` (traducibilidad para E7), `SELECTOR_TABLE` |
| `store.py` | `PolicyStore`: borrador, CRUD, revisiones, historial, `diff`, restauración lógica, conflictos; `SaveResult` |
| `api.py` | Fachada común de CLI y futura consola: `load_source`, `run_monitor`, `run_simulate`, `run_plan`, `run_validate` |
| `__main__.py` | CLI fina `python -m aigate.policy` |

## 2. Regla

```yaml
id: wl-lab-8443            # estable, [a-z0-9][a-z0-9._-]{0,63}, único en la revisión
kind: whitelist            # whitelist | blacklist | deterministic | ml
action: ALLOW              # implícita en whitelist/blacklist; obligatoria en deterministic/ml
priority: 100              # 0-10000; menor gana DENTRO del nivel
enabled: true
reason: "motivo visible"   # obligatorio
scope: agent:lab-agent     # agent:<nombre> | any (explícito, sin valor por defecto)
match:                     # dimensiones con AND; listas con OR; ausente = no restringe
  dst_net: [192.0.2.10/32] # CIDR estricto (sin bits de host); IP sola = /32 o /128
  dst_port: [8443, "9000-9010"]   # 1-65535; implica tcp/udp
  protocol: [tcp]          # tcp | udp | icmp
  direction: [outbound]    # outbound | inbound | internal | external
  domain: [permitido.example]     # nombre observado (TLS SNI o HTTP Host)
  category: [PROVIDER_API] # PROVIDER_API | PROVIDER_AUX | TOOL_LOCAL | UNKNOWN_IN_SESSION
  ml_score_min: 0.8        # solo kind: ml
```

| Nivel (`kind`) | Acciones admitidas |
|---|---|
| `whitelist` | `ALLOW` |
| `blacklist` | `BLOCK` |
| `deterministic` | `BLOCK`, `ALERT`, `REVIEW` |
| `ml` | `ALERT`, `REVIEW` (D-039). `BLOCK`/`ALLOW` con `ml_score_min` → error `ml_action_forbidden` |

**Normalización.** Dominios en minúsculas y sin punto final; protocolos, direcciones y categorías
deduplicados y ordenados; puertos fusionados en intervalos; redes ordenadas. Campos o selectores
desconocidos y selectores vacíos son errores (nada se ignora en silencio).

**Dominio (D-046).** Coincidencia exacta. `*.base` cubre subdominios a cualquier profundidad y excluye
el apex, respetando límites de etiqueta: `*.permitido.example` coincide con `sub.permitido.example` y
`a.b.permitido.example`, no con `permitido.example`, `falso-permitido.example` ni
`permitido.example.otro`.

**Validación de la revisión** (`validate_rules`): `Issue(rule_id, field, code, message, related)`.
Errores: `duplicate_id`, `invalid_cidr`, `port_out_of_range`, `invalid_port`, `invalid_scope`,
`missing_reason`, `ml_action_forbidden`, `missing_threshold`, `unknown_field`, `unknown_selector`…
Advertencias: `equivalent` (mismos selectores y acción con otro id), `shadowed` (mismos selectores,
acción distinta: la posterior nunca gana), `overlap_exception` (acciones distintas con tráfico común:
indica cuál precede), `overlap` (misma acción, solapamiento parcial), `no_selectors`. Las reglas
deshabilitadas no generan advertencias, no se evalúan y aparecen en `excluded` del plan.

## 3. Evento y evidencia

Un evento es un **flujo completado**: `event_id`, origen (`replay`/`synthetic`/`file` + fuente),
`ts`, endpoints, `proto`, `direction`, `service` (servicios identificados por Zeek), `sni`,
`http_host`, categoría, ámbito y, opcionalmente, las 11 features E4.

**Nombres observados (D-046).** TLS SNI y HTTP Host se conservan por separado (`observed.sni`,
`observed.http_host`), normalizados igual que las reglas; el Host pierde el puerto y un literal IP no
cuenta como nombre. `observed.domain` es el único nombre observado, o `null` si falta o si las dos
fuentes discrepan (`domain_conflict: true`). Nunca se infiere nombre desde DNS ni desde la IP.

**Replay** (`replay_session`): tupla de red y `service` desde la fila de `conn.log`; SNI de `ssl.log`
y Host de `http.log` unidos por `uid`; features de `session_observations` unidas por
`(session_id, flow_index)` y **comprobadas por `uid`** (`attach_features`). Clave del evento:
`<session_id>:<flow_index>:<uid>`. Un timestamp no se usa para unir. No se leen etiquetas
experimentales. La categoría sale de `config/provenance-rules-v1.yaml`; sin nombre ni IP de
laboratorio es `null` (evidencia ausente).

**Ámbito (D-043)** (`ScopeEvidence.provenance`):

| Procedencia | Origen | Efecto en reglas `agent:X` |
|---|---|---|
| `historical` | Manifiesto v2 **de la misma sesión** con `veth_host`, `source_namespace` y `ns_ip`, y fila coherente con ese perímetro (`outbound`/`inbound`) | Coincide si el agente es X (MONITOR/SIMULATE) |
| `declared` | Nombre afirmado por el cliente o el usuario sin manifiesto utilizable | Evidencia ausente (`scope (declared)`) |
| `external` | Referencia fuera del perímetro (proceso del host, proxy externo) | No coincide |
| `unknown` | Sin evidencia, o fila contradictoria/indeterminada (`internal`, `external`, `unknown`) | Evidencia ausente |

Un manifiesto de otra sesión es un error (`EvidenceError`). Ninguna procedencia acredita pertenencia
actual (`credits_current_membership: false`); un fichero de eventos no puede declarar `verified`.
Solo E7, comprobando en vivo perímetro y pertenencia, podrá hacerlo. Un score ML tampoco acredita el
ámbito.

**ML** (`score_events`, contrato E5): `load_bundle()` + `predict()` con índice = `event_id`.
Estados: `ok`, `absent`, `incompatible`, `invalid_input` (por fila, con columna y motivo),
`no_features`, `disabled` (sin `--model`). Fuera de `ok` no hay score; las reglas ML se omiten
(`ml_rules_skipped`) y la evaluación determinista sigue igual. La explicación separa el umbral de la
regla (`score >= ml_score_min`) del umbral y la clase del modelo.

## 4. Evaluación (MONITOR)

**Precedencia (D-041):** ámbito de aplicación → `whitelist` → `blacklist` → `deterministic` → `ml` →
por defecto `ALLOW` con registro. Dentro de un nivel: `priority` ascendente y, a igual prioridad, `id`
ascendente (el orden de entrada no influye). **El nivel manda sobre la prioridad:** una blacklist con
`priority: 1` pierde frente a una whitelist coincidente con `priority: 100`. La decisión lista en
`overridden` las reglas que también coincidían y perdieron (`lost_to`):

```json
{"action": "ALLOW", "rule_id": "wl-ip",
 "overridden": [{"rule_id": "bl-ip", "kind": "blacklist", "action": "BLOCK", "priority": 1, "lost_to": "wl-ip"}]}
```

**Selectores (D-042).** Cada selector es **coincidente**, **incompatible** o **desconocido** (falta el
dato). Un selector incompatible descarta la regla y se sigue evaluando. Uno desconocido deja la regla
como candidata si los demás son compatibles. Para `domain`:

| Flujo | Resultado del selector |
|---|---|
| Nombre observado que coincide / no coincide | coincidente / incompatible |
| ICMP, o servicio Zeek sin nombre (p. ej. `dns`) | incompatible (`domain: flujo dns sin SNI ni Host`) |
| TLS/HTTP o servicio no identificado sin nombre | desconocido (`domain`) |
| SNI y Host discrepan y el selector coincide solo con uno | desconocido (`domain (sni≠http_host)`) |

**Condición de REVIEW (D-042).** Se examinan las candidatas que preceden a la decisión respaldada por
la evidencia disponible. La decisión es `REVIEW` (`basis: missing_evidence`, con `would_be` y la regla
candidata) si resolver el dato ausente podría cambiar entre bloquear y dejar pasar, o podría activar
una regla explícita que exige `REVIEW`. Si la diferencia posible es solo entre ALLOW y ALERT, se
conserva la decisión respaldada (incluida la alerta) y la duda queda en `missing_evidence` con
`requires_review: false`. Casos de aceptación (tests `test_d042_*`):

| Caso | Decisión |
|---|---|
| DNS con whitelist por nombre (incompatible) y alerta ML | `ALERT`, sin `missing_evidence` |
| TLS sin SNI con whitelist por nombre que podría evitar un BLOCK | `REVIEW` |
| TLS sin SNI con whitelist por nombre frente a alerta ML válida | `ALERT`, duda registrada |
| Regla determinista `REVIEW` por nombre que podría ganar | `REVIEW` con el campo pendiente |

Cada decisión lleva: evento y origen, `ts`, `flow` (endpoints, transporte, dirección, sesión, índice,
uid), `observed`, `scope` con procedencia, `ml`, `revision`, `action`, `basis`
(`rule`/`default`/`missing_evidence`), `rule_id`, `reason`, `would_be`, `overridden`,
`missing_evidence`, `ml_rules_skipped`, `trace` (resultado por regla hasta la ganadora) y
`enforcement`:

```json
{"state": "not_applied", "network_effect": false, "translatable": true,
 "meaning": "traducible al filtro de red, pendiente de acreditar el ámbito en vivo; no autoriza a aplicar",
 "conditions": {"agent": "lab-agent", "verdict": "drop", "dst_net": ["192.0.2.10/32"], "...": "..."},
 "impediments": ["E6 no aplica cambios de red: …", "ámbito pendiente de acreditar en vivo …",
                 "evento histórico (synthetic): no se bloquea retroactivamente; …"]}
```

«Decisión BLOCK» ≠ «regla instalada» ≠ «conexión bloqueada»: E6 solo produce la primera.

## 5. Traducibilidad de la revisión completa (para E7, D-044)

`assess_revision(rules)` / `plan` evalúa **todas** las reglas habilitadas con su precedencia:

| Estado | Significado |
|---|---|
| `translatable` | Traducción fiel a nftables en la tabla AIGate del namespace del agente. `conditions` lista exactamente lo que E7 puede instalar. **Revisión traducible al filtro de red, pendiente de acreditar el ámbito en vivo**: no autoriza a aplicar |
| `monitor_only` | Sin traducción fiel: selector no representable (dominio, categoría, ML, dirección distinta de `outbound`), `scope: any`, acción ALERT/REVIEW, o **conflicto** |
| `not_required` | ALLOW traducible que no exceptúa ningún bloqueo traducible (coincide con el valor por defecto) |

`summary` resume `translatable` (en orden de instalación), `monitor_only` (con el motivo de cada regla)
y `not_required`.

**Conflicto.** Para cada BLOCK traducible se examinan, en orden de precedencia, las reglas no-BLOCK
habilitadas que lo preceden y solapan con él. Una regla previa solo es una **excepción representable**
si cumple a la vez las tres condiciones de D-044:

| Condición | Si falla (`conflicts[].obstacles`) |
|---|---|
| Acción `ALLOW` | `acción REVIEW/ALERT: solo monitorización, no se instala como accept` |
| Ámbito `agent:<nombre>` igual al del bloqueo | `scope any: sin punto de aplicación en el namespace` / `ámbito … distinto de …` |
| Selectores traducibles | límites de dominio, categoría, ML o dirección |

Si alguna regla previa falla, el BLOCK queda `monitor_only`, sin `conditions` ni `exceptions`, con la
regla en `conflicts` (`rule_id`, `action`, `obstacles`, `reason`) y fuera de `install_order`: instalar
el drop alcanzaría tráfico que la política resuelve con otra acción. Si todas son representables,
cada una pasa a `translatable` con verdict `accept`, el mismo agente y `before: [<drop>]`, y
`install_order` pone los accept antes que los drop. Los bloqueos independientes (sin solapamiento) no
se ven afectados, y una regla deshabilitada no causa conflicto. El plan depende de la revisión, no de
los eventos: un replay sin ejemplos de la excepción (solo `otro.example`) sigue mostrando el
impedimento. `assess_revision` comprueba estos invariantes antes de devolver el plan.

Efecto visible para el operador (fixture de puerto con variantes, correctivo E6):

| Revisión | MONITOR (8443 / 443 / referencia) | Plan |
|---|---|---|
| Original: whitelist 8443 + blacklist | ALLOW / BLOCK / ALLOW por defecto | `install_order [wl-lab-8443 (accept), bl-lab-dst (drop)]`, ambos `lab-agent` |
| A: 8443 `deterministic REVIEW` (o `ALERT`) prioridad 1 + `deterministic BLOCK` prioridad 100 | REVIEW (o ALERT) / BLOCK / ALLOW | `bl-lab-dst` `monitor_only`, conflicto con `wl-lab-8443` por su acción; `install_order []` |
| B: whitelist 8443 con `scope: any` | ALLOW / BLOCK / ALLOW | ambas `monitor_only`, conflicto por `scope any`; ninguna condición con agente nulo; `install_order []` |

En A y B la decisión lógica de 443 sigue siendo BLOCK, pero `enforcement.translatable` es `false` y
los impedimentos nombran la regla conflictiva; la vista `--format text monitor` lo muestra en la línea
«filtro de red».

Regla BLOCK sin `direction`: queda `translatable` con la limitación explícita de que E7 solo hará
cumplir conexiones nuevas salientes; un evento con otra dirección muestra `translatable: false`.

**Tres estados que la UI debe distinguir:** revisión guardada (`store.status().saved_revision`, E6),
plan instalado (`installed_revision`, siempre `null` en E6; lo registrará E7) y conectividad verificada
(prueba de conexión independiente, E7).

### Tabla selector → decisión → mecanismo → limitación

`python -m aigate.policy --format text selectors` imprime `engine.SELECTOR_TABLE`:

| Selector observado | Decisión posible | Mecanismo aplicable por E7 | Limitación |
|---|---|---|---|
| `scope agent:<nombre>` | Condición previa de toda regla de agente | E7 verifica en vivo namespace/cgroup del agente y descendientes | historical/declared/external no acreditan pertenencia actual |
| `scope any` | ALLOW/ALERT/BLOCK/REVIEW en la decisión | Ninguno (monitorización) | Sin punto de aplicación; firewall del host fuera de alcance |
| `dst_net` | ALLOW/BLOCK/ALERT/REVIEW | nftables `ip/ip6 daddr` en la tabla AIGate del namespace | Una IP compartida afecta a todos sus servicios; no distingue SNI |
| `dst_port` | ALLOW/BLOCK/ALERT/REVIEW | nftables `th dport` | Solo tcp/udp |
| `protocol` | ALLOW/BLOCK/ALERT/REVIEW | nftables `meta l4proto` | tcp, udp, icmp |
| `direction` | ALLOW/BLOCK/ALERT/REVIEW | `outbound`: hook output, `ct state new` | Resto: monitorización |
| `domain` (SNI/Host) | ALLOW/BLOCK/ALERT/REVIEW; incompatible sin nombre posible, desconocido si falta o discrepa | Ninguno | nftables no ve el SNI; resolver a IP ampliaría el efecto |
| `category` | ALLOW/BLOCK/ALERT/REVIEW | Ninguno | Derivada de dominio/IP con provenance-rules-v1 |
| `ml_score_min` | Solo ALERT/REVIEW (D-039) | Ninguno | Score sin calibrar; sin modelo → regla omitida |

## 6. Simulación (SIMULATE)

`simulate(base, candidate, events)` evalúa ambas revisiones sobre los mismos eventos y devuelve
`totals` (`events`, `action_changed`, `explanation_changed`, `unchanged`; unidad «eventos (flujos
completados)»), `transitions` (`ALLOW→BLOCK`…), `responsible_rules`, `examples`, `changes`,
`limitations` (reglas `monitor_only` del candidato y carácter histórico) y resumen ML. Es pura:
no toca el almacén, el borrador ni la revisión guardada.

## 7. Almacén de revisiones (D-045)

**Ubicación:** `--store` / `PolicyStore(root)`; si no se indica, `$AIGATE_POLICY_STORE` (ruta absoluta,
persistente, independiente del directorio de arranque; una ruta relativa es un error); si no,
`var/policy/` en la raíz del checkout (valor de desarrollo, ignorado por Git). `state.json` (head,
secuencia, borrador con `base` y `version`, `applied`) + `revisions/rNNNN.json` inmutables con huella.

- **Borrador:** `add_rule`, `update_rule`, `delete_rule`, `set_enabled`, `replace_draft`; cada
  operación admite `expected_version`.
- **Guardar:** `save_draft(message, expected_head=<base del borrador>)` valida y publica `r(N+1)` →
  `SaveResult(revision, created=True)`. Un borrador idéntico a la revisión vigente es un resultado
  normal: `created=False`, `outcome: "unchanged"`, sin revisión nueva (doble clic o rerun inocuos).
  `save_rules(items, message, expected_head)` publica un conjunto completo en una sola operación.
- **Restaurar:** `restore(rev, expected_head)` publica una revisión nueva con `restored_from`.
- **Consultar:** `status` (`saved_revision`, `installed_revision`, `effective_state`, borrador
  pendiente u obsoleto), `history` (con `saved`/`applied`), `revision`, `diff(a, b)`,
  `rules_for("head"|"draft"|"empty"|"rNNNN")`.
- **Concurrencia y fallos:** `flock` exclusivo; la revisión esperada se comprueba dentro del bloqueo →
  `RevisionConflict`. Escritura atómica (temporal + `fsync` + `os.replace`); `state.json` es el punto
  de publicación. Si falla antes, los lectores siguen viendo la última revisión válida.

## 8. CLI

```text
python -m aigate.policy [--store DIR] [--format json|text] <orden>
  init | status | draft | history | selectors
  rule add|update (--file F | --json S) [--expect-version N]
  rule rm|enable|disable ID [--expect-version N]
  import FILE [--expect-version N]          # sustituye el borrador por un conjunto validado
  validate [--ref draft]
  save -m MSG [--expect-head rNNNN|none]
  show REF | diff OLD NEW | restore REV [--expect-head R] [-m MSG]
  plan [--ref head]
  monitor  [--ref head]                       (--events F | --replay SID [--processed DIR]
  simulate [--base head] [--candidate draft]   [--manifest M] [--agent NAME]) [--model DIR]
```

Salida JSON = lo que devuelven las funciones de `api.py` y `PolicyStore` (lo comprueba
`test_cli_matches_api_and_simulation_does_not_touch_the_store`). Códigos de salida:

| Código | Significado |
|---|---|
| 0 | Correcto |
| 1 | Reglas inválidas (JSON de `issues` en stderr) |
| 2 | Almacén o referencia; **también `save` sin cambios**: stdout lleva igualmente el resultado con `"created": false` y stderr «sin cambios» |
| 3 | Conflicto de revisión o versión |
| 4 | Evidencia o entrada inválida |

### Recorrido de referencia (datos sintéticos, sin privilegios ni modelo)

Desde un checkout limpio con el entorno de `README.md` (`make install-dev`):

```bash
S=$(mktemp -d)/policy
P=".venv/bin/python -m aigate.policy --store $S"
$P init
$P import fixtures/policy/port-exception.yaml          # blacklist 192.0.2.10 + excepción TCP/8443
$P validate
$P --format text simulate --base empty --candidate draft --events fixtures/policy/events-port.json
$P save -m "blacklist 192.0.2.10 con excepción TCP/8443"
$P --format text monitor --events fixtures/policy/events-port.json
$P --format text plan
$P import fixtures/policy/sni-exception.yaml           # IP compartida + excepción por SNI
$P --format text simulate --base head --candidate draft --events fixtures/policy/events-sni.json
$P --format text plan --ref draft
$P save -m "IP compartida con excepción por SNI"
$P restore r0001 -m "vuelve a la excepción por puerto"
$P history
$P save -m "rerun"                                      # sin cambios: created=false, código 2
```

Resultado esperado: la simulación vacía → excepción da 1 de 3 eventos con cambio de acción
(`ALLOW→BLOCK` en TCP/443 del agente), 1 solo de explicación (TCP/8443: defecto → `wl-lab-8443`) y
1 sin cambios (referencia externa); el plan marca ambas reglas `translatable` —revisión traducible al
filtro de red, pendiente de acreditar el ámbito en vivo— con `install_order [wl-lab-8443, bl-lab-dst]`.
En el caso SNI: `ALLOW` / `BLOCK` / `REVIEW` para `permitido.example` / `otro.example` / TLS sin SNI, y
`bl-shared-ip` en `monitor_only` por conflicto con `wl-permitido`. La restauración publica `r0003` con
`restored_from: r0001`; el último `save` no crea revisión.

Replay de una sesión capturada (datos privados): `--replay <session_id> --manifest
data/manifests/v2/<session_id>.yaml --agent lab-agent [--model models/flow-classifier]`.

## 9. Límites conocidos

- La categoría solo distingue lo que `provenance-rules-v1` ya define; DNS y resolución IP→nombre no se
  usan para inferir dominio (una IP compartida no identifica servicio).
- `historical` procede del manifiesto y del perímetro registrado, no de identidad de proceso; atribuye
  todo el tráfico coherente del namespace al agente, incluidos sus descendientes y herramientas.
- Las condiciones de `translatable` son el contrato que E7 traduce (§10); el motor de E6 no genera nft.
- El almacén es local y de un único host; `flock` no protege sistemas de ficheros de red.

## 10. Aplicación en el namespace del agente (E7)

Código en `src/aigate/enforcement/`. Propuestas P-26…P-31 (`docs/DECISIONS.md`), pendientes de
aprobación. MONITOR, SIMULATE y guardar un borrador siguen sin efectos de red; solo `apply`,
`rollback` y `cleanup` del helper tocan nftables, y solo dentro del namespace autorizado.

### 10.1. Piezas

| Pieza | Privilegio | Responsabilidad |
|---|---|---|
| `client.py` (`EnforcementClient`, `SudoTransport`, `LocalTransport`, `agent_process`, `expected_effective`) | usuario | Fachada de E8. Construye la petición desde una revisión **guardada** y su plan E6; rechaza `draft`/`empty` y planes no representables antes de llamar al helper |
| `nft.py` | ambos (stdlib) | Valida entradas tipadas, calcula `plan_digest`, renderiza la transacción y verifica la tabla leída con `nft -j` |
| `scope.py` | root (stdlib) | Acredita namespace y proceso del agente (§10.3) |
| `helper.py` (`Enforcer`, `main`) | root (stdlib) | Valida cliente y petición, serializa, aplica, verifica, registra y reconcilia |
| `demo.py` | usuario | Recorrido E7 completo sobre la fachada (lo usan `scripts/e7_demo.py` y el laboratorio sin sudo) |
| `scripts/enforcer_install.sh` | sudo, una vez | Copia de root en `/usr/local/lib/aigate-enforcer`, `/usr/local/libexec/aigate-enforcer`, `/etc/aigate/enforcer.json`, regla sudoers sin argumentos, huellas |
| `scripts/e7_lab.sh` | sudo | Namespace `aigate-e7`, veth local, tabla ajena `inet lab_foreign` y FIXTURE del agente como usuario |

### 10.2. Protocolo (una petición JSON por stdin, una respuesta por stdout)

| `op` | Campos | Efecto |
|---|---|---|
| `status` | — | Lee el kernel: revisión efectiva registrada, cabecera y contadores de la tabla propia, `consistent`, `history`, `pending`, huella de las reglas ajenas del namespace |
| `preview` | `revision`, `agent_process` | Acredita el ámbito, valida la transacción con `nft -c` y devuelve `changes` (`install`/`remove`/`keep`), `excluded` con motivo y `already_effective`. No muta |
| `apply` | `revision`, `agent_process`, `expected_effective` | Sustituye atómicamente la tabla propia por la revisión pedida |
| `rollback` | `agent_process`, `expected_effective` | Reinstala la revisión efectiva anterior (cima del historial del helper; `null` = sin tabla) |
| `cleanup` | `expected_effective` | Borra solo la tabla propia; repetirlo devuelve `already_clean` |

Todas llevan `agent` (definido en la configuración de root) y `request_id` (idempotencia).
`revision = {id: "rNNNN", digest, plan_digest, entries[], excluded[]}`; cada entrada es
`{rule_id, verdict: accept|drop, agent, dst_net[], protocol[], dst_port[], exceptions[]}` en
`install_order`. `agent_process = {pid, starttime}`. `expected_effective = {revision, digest}` o
`null`. Respuesta: `ok`, `result` (`applied`, `already_effective`, `rolled_back`, `cleaned`,
`already_clean`, `preview`, `status`, `rejected`, `failed_restored`, `failed_unverified`), `op_id`,
`at`, `requested`, `effective_before`, `effective` (después), `changes`, `excluded`, `scope`
(evidencia acreditada), `installed` (contadores por regla), `verification`, `preservation`
(huellas del ruleset del host y de las reglas ajenas antes/después), `error {code, message}`,
`replayed`, `reconciled`.

### 10.3. «Solo mi agente»: alcance real

- El filtro vive en la tabla `inet aigate_policy` del namespace `aigate-e7` y solo actúa sobre
  conexiones **nuevas** que **salen por `veth-n-e7`**. Loopback y tráfico interno del namespace no
  pasan por las reglas; el namespace del host y sus reglas no se tocan.
- Afecta a **todos los procesos del namespace**: el agente, sus descendientes y cualquier otro proceso
  que el operador haya lanzado allí. La respuesta los enumera (`scope.sharing_filter`, descendientes
  marcados). Un navegador o proxy fuera del namespace queda fuera del filtro.
- El helper acredita antes de mutar: namespace configurado abierto y fijado por descriptor, distinto
  del host; proceso por `pid` + `starttime` (fijado con `pidfd`), uid esperado y mismo namespace.
  Tras aplicar comprueba que proceso y namespace siguen siendo los mismos; si no, restaura la revisión
  anterior y devuelve `failed_restored`. La procedencia del ámbito pasa a ser `verified`, con fecha.

### 10.4. Tres estados distintos

| Estado | Dónde se ve | Qué significa |
|---|---|---|
| Decisión BLOCK | MONITOR (`action`) | La política deniega ese tráfico (E6) |
| Regla instalada | `apply`/`status`: `verification.verified`, `kernel.header`, `installed` | La tabla del kernel coincide regla a regla con el plan de esa revisión |
| Conexión nueva denegada y verificada | `scripts/e7_demo.py`: sonda con `timeout` **y** contador del `drop` creciendo **y** control externo alcanzando la misma IP y puerto | El fallo se atribuye al filtro, no a la red ni al servicio |

### 10.5. Sustituir una revisión

`apply` de otra revisión reemplaza la tabla completa en una transacción: lo que no figure en el plan
nuevo deja de operar en el mismo instante en que entra lo nuevo. `preview.changes.remove` dice qué se
retira. Una revisión cuyo plan excluye un `drop` anterior (p. ej. por conflicto con una regla REVIEW o
SNI) deja la tabla sin ese `drop`; la nueva revisión solo se declara efectiva tras verificar el kernel.
Si la verificación falla se reinstala la anterior y esta sigue figurando como efectiva.

### 10.6. Recuperación

| Operación | Qué hace | Efecto de red |
|---|---|---|
| `PolicyStore.restore(rev)` | Publica una revisión **guardada** nueva con las reglas de `rev` (E6) | Ninguno |
| `rollback` | Reinstala la revisión **efectiva** anterior que guarda el helper | Sí, verificado |
| `cleanup` | Borra la tabla propia; las reglas ajenas y el host quedan intactos | Sí, verificado |
| Reconciliación | Al recibir cualquier petición con un `pending` de un fallo previo: kernel = operación nueva → se registra; = anterior → se descarta; otro → se restaura la última buena | Solo si hay que restaurar |
| Manual (último recurso) | `sudo ip netns exec aigate-e7 nft delete table inet aigate_policy` y `sudo scripts/e7_lab.sh down` | Borra objetos propios |
