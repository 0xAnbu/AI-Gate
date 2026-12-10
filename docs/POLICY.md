# POLICY — Motor de políticas y aplicación en el namespace del agente de AIGate

> Contrato del motor de reglas, la simulación y las revisiones (`src/aigate/policy/`) y de su
> aplicación en el namespace del agente (`src/aigate/enforcement/`, §10).
> Decisiones: D-039 y D-041…D-046 (`docs/DECISIONS.md`); propuestas del laboratorio de red P-26…P-31.
> MONITOR, SIMULATE y guardar una revisión **no** tocan la red: `enforcement.state` de cada decisión
> sigue siendo `not_applied`. Solo `apply`/`rollback`/`cleanup` del helper del laboratorio de red
> instalan o retiran la tabla propia, y lo efectivo se consulta con `status` (§10).

## 1. Módulos

| Módulo | Responsabilidad |
|---|---|
| `rules.py` | `Rule`, `Match`, `parse_rule`, `validate_rules` (errores por campo y advertencias de solapamiento), coincidencia de dominio |
| `events.py` | `Event`, `ScopeEvidence`, `MLEvidence`; `load_events` (JSON/JSONL/YAML), `replay_session` (Zeek), `attach_features`, `score_events` (contrato del clasificador ML) |
| `engine.py` | `match_rule`, `evaluate_event`, `monitor` (MONITOR), `simulate` (SIMULATE), `assess_revision` (traducibilidad para el laboratorio de red), `SELECTOR_TABLE` |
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
`http_host`, categoría, ámbito y, opcionalmente, las 11 features del artefacto de features.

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
Solo el laboratorio de red, comprobando en vivo perímetro y pertenencia, podrá hacerlo. Un score ML tampoco acredita el
ámbito.

**ML** (`score_events`, contrato del clasificador ML): `load_bundle()` + `predict()` con índice = `event_id`.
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
 "impediments": ["el motor de políticas no aplica cambios de red: …", "ámbito pendiente de acreditar en vivo …",
                 "evento histórico (synthetic): no se bloquea retroactivamente; …"]}
```

«Decisión BLOCK» ≠ «regla instalada» ≠ «conexión bloqueada»: el motor de políticas solo produce la primera.

## 5. Traducibilidad de la revisión completa (para el laboratorio de red, D-044)

`assess_revision(rules)` / `plan` evalúa **todas** las reglas habilitadas con su precedencia:

| Estado | Significado |
|---|---|
| `translatable` | Traducción fiel a nftables en la tabla AIGate del namespace del agente. `conditions` lista exactamente lo que el laboratorio de red puede instalar. **Revisión traducible al filtro de red, pendiente de acreditar el ámbito en vivo**: no autoriza a aplicar |
| `translatable_dns` | BLOCK de **nombre y nada más** (`match.domain` sin destino, puerto, protocolo, categoría ni ML, agente concreto, dirección `outbound` o sin dirección): lo hace cumplir el **resolutor del perímetro**, que responde NXDOMAIN. `conditions` = `{agent, domains}`; no entra en `install_order` porque el kernel no ve el nombre. Ver §5.1 |
| `monitor_only` | Sin traducción fiel: selector no representable (dominio, categoría, ML, dirección distinta de `outbound`), `scope: any`, acción ALERT/REVIEW, o **conflicto** |
| `not_required` | ALLOW traducible que no exceptúa ningún bloqueo traducible (coincide con el valor por defecto) |

`summary` resume `translatable` (en orden de instalación), `translatable_dns` (reglas de nombre),
`monitor_only` (con el motivo de cada regla) y `not_required`.

### 5.1 Bloqueo por nombre: qué hace y qué no (D-087)

El namespace no resuelve por su cuenta: su `resolv.conf` apunta al **resolutor del perímetro**
(`10.203.7.1:53`, `aigate.enforcement.dnsguard`), que reenvía las consultas y responde `NXDOMAIN` a
los nombres bloqueados por la revisión efectiva. `aigate_policy` solo permite DNS hacia ese resolutor
y descarta el resto de DNS y DoT (`53`/`853`) **después** de las reglas del operador, así que un
`ALLOW` explícito sigue ganando y abrir una excepción de DNS es una decisión visible.

**Solo se traduce una regla cuyo único selector sea el nombre.** Con puerto, destino o protocolo, el
resolutor bloquearía el nombre en todos los puertos y protocolos: eso es ampliar el efecto, y el
plan lo deja en `monitor_only` con ese motivo. Para bloquear un nombre, la regla es
`blacklist BLOCK domain=<nombre>` sin nada más.

| Límite | Consecuencia |
|---|---|
| Se bloquea la **resolución**, no la conexión | `curl --resolve google.com:443:142.250.x.y`, una IP a pelo o una caché de DNS previa al `apply` siguen funcionando |
| DoH con IP fija (`https://1.1.1.1/dns-query`) | No se corta: es TLS a una dirección, sin nombre que bloquear (DoT `:853` sí se descarta) |
| Sin resolución no hay nombre que registrar | El intento bloqueado queda en el diario del resolutor (`/run/aigate-e7/dns.log`), no como flujo del kernel |
| Fallo cerrado | Si el resolutor no está, el namespace no resuelve nombres: `lab_setup.sh status` lo dice |

**Arreglo previsto en versiones futuras:** (1) inspección SNI sin MITM (eBPF o NFQUEUE con veredicto
por flujo, reservado a v2 por D-066) para que el nombre se aplique a la conexión y no solo a la
resolución; (2) egreso por lista blanca de nombres resueltos (sets dinámicos con TTL) para cerrar IP
literal, DoH y caché; (3) `domain` con puerto/protocolo cuando (1) exista, porque entonces sí es un
selector representable.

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

Efecto visible para el operador (fixture de puerto con variantes, corrección del motor de políticas):

| Revisión | MONITOR (8443 / 443 / referencia) | Plan |
|---|---|---|
| Original: whitelist 8443 + blacklist | ALLOW / BLOCK / ALLOW por defecto | `install_order [wl-lab-8443 (accept), bl-lab-dst (drop)]`, ambos `lab-agent` |
| A: 8443 `deterministic REVIEW` (o `ALERT`) prioridad 1 + `deterministic BLOCK` prioridad 100 | REVIEW (o ALERT) / BLOCK / ALLOW | `bl-lab-dst` `monitor_only`, conflicto con `wl-lab-8443` por su acción; `install_order []` |
| B: whitelist 8443 con `scope: any` | ALLOW / BLOCK / ALLOW | ambas `monitor_only`, conflicto por `scope any`; ninguna condición con agente nulo; `install_order []` |

En A y B la decisión lógica de 443 sigue siendo BLOCK, pero `enforcement.translatable` es `false` y
los impedimentos nombran la regla conflictiva; la vista `--format text monitor` lo muestra en la línea
«filtro de red».

Regla BLOCK sin `direction`: queda `translatable` con la limitación explícita de que el laboratorio de red solo hará
cumplir conexiones nuevas salientes; un evento con otra dirección muestra `translatable: false`.

**Tres estados que la UI debe distinguir:** revisión guardada (`store.status().saved_revision`, motor de políticas),
plan instalado (`installed_revision`, siempre `null` en el motor de políticas; lo registrará el laboratorio de red) y conectividad verificada
(prueba de conexión independiente, del laboratorio de red).

### Tabla selector → decisión → mecanismo → limitación

`python -m aigate.policy --format text selectors` imprime `engine.SELECTOR_TABLE`:

| Selector observado | Decisión posible | Mecanismo aplicable por el laboratorio de red | Limitación |
|---|---|---|---|
| `scope agent:<nombre>` | Condición previa de toda regla de agente | el laboratorio de red verifica en vivo namespace/cgroup del agente y descendientes | historical/declared/external no acreditan pertenencia actual |
| `scope any` | ALLOW/ALERT/BLOCK/REVIEW en la decisión | Ninguno (monitorización) | Sin punto de aplicación; firewall del host fuera de alcance |
| `dst_net` | ALLOW/BLOCK/ALERT/REVIEW | nftables `ip/ip6 daddr` en la tabla AIGate del namespace | Una IP compartida afecta a todos sus servicios; no distingue SNI |
| `dst_port` | ALLOW/BLOCK/ALERT/REVIEW | nftables `th dport` | Solo tcp/udp |
| `protocol` | ALLOW/BLOCK/ALERT/REVIEW | nftables `meta l4proto` | tcp, udp, icmp |
| `direction` | ALLOW/BLOCK/ALERT/REVIEW | `outbound`: hook output, `ct state new` | Resto: monitorización |
| `domain` (SNI/Host) | ALLOW/BLOCK/ALERT/REVIEW; incompatible sin nombre posible, desconocido si falta o discrepa | BLOCK con el nombre como **único** selector: resolutor del perímetro responde NXDOMAIN (§5.1). Cualquier otro caso: ninguno | nftables no ve el SNI y resolver a IP ampliaría el efecto; el resolutor bloquea el nombre entero (todos los puertos) y no cubre IP literal, DoH por IP ni DNS ya cacheado |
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
- **Restaurar:** `restore(rev, expected_head, message="", expected_version=None)` publica una revisión
  nueva con `restored_from` y sustituye el borrador. `expected_version` (versión del borrador que vio
  el operador) se comprueba en el mismo bloqueo que `expected_head`: una pestaña antigua no descarta
  cambios pendientes de otra aunque el HEAD no haya cambiado (corrección de la consola web; la consola la pasa
  siempre).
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
  show REF | diff OLD NEW | restore REV [--expect-head R] [--expect-version N] [-m MSG]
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
- Las condiciones de `translatable` son el contrato que traduce el laboratorio de red (§10); el motor de políticas no genera nft.
- El almacén es local y de un único host; `flock` no protege sistemas de ficheros de red.

## 10. Aplicación en el namespace del agente (laboratorio de red y corrección de aislamiento de /run/user)

Código en `src/aigate/enforcement/`. Decisiones D-047…D-054 en `docs/DECISIONS.md`.
MONITOR, SIMULATE y guardar un borrador siguen sin efectos de red; solo `apply`, `rollback`,
`cleanup`, `rebind` y la reconciliación del helper tocan nftables, dentro del namespace autorizado
y fijado. El helper delimita la autoridad de red; no reevalúa toda la semántica del motor de políticas.

### 10.1. Piezas

| Pieza | Privilegio | Responsabilidad |
|---|---|---|
| `client.py` (`EnforcementClient`, `SudoTransport`, `LocalTransport`, `EnforcementUnavailable`, `agent_process`, `expected_effective`) | usuario | Fachada de la consola web. Construye la petición desde una revisión **guardada** y su plan del motor de políticas; rechaza `draft`/`empty` y planes no representables antes de llamar al helper |
| `nft.py` | ambos (stdlib) | Valida entradas tipadas, calcula `plan_digest`, renderiza la transacción y verifica la tabla leída con `nft -j` |
| `scope.py` | root (stdlib) | Abre y fija el namespace; acredita el proceso del agente (§10.3) |
| `helper.py` (`Enforcer`, `main`, `HELPER_VERSION`) | root (stdlib) | Valida cliente y petición, serializa por agente, vincula el namespace, reconcilia, aplica, verifica y registra |
| `demo.py` | usuario | Recorrido del laboratorio de red completo sobre la fachada (lo usan `scripts/lab_demo.py` y el laboratorio sin sudo) |
| `scripts/enforcer_install.sh` | root desde clon revisado y protegido | Copia de root, configuración, sudoers sin argumentos, huellas y `enforcer.version`; `check` compara la instalada con la revisada y prueba la regla como la cuenta autorizada. Véase D-047 en `docs/HANDOFF.md`. |
| `scripts/lab_setup.sh` | root desde el mismo clon | Namespace `aigate-e7`, veth local, tabla testigo `inet lab_foreign`, egreso acotado (ruta por defecto, DNS del namespace, ICMP sin privilegios, NAT propio `inet aigate_e7` y `ip_forward`, D-085) y fixture ejecutado como usuario ordinario (`--user`). Root no escribe en `/run/user/<uid>`; `down` revierte también el egreso y el valor previo de `ip_forward`. |

### 10.2. Protocolo (una petición JSON por stdin, una respuesta por stdout)

| `op` | Campos | Efecto |
|---|---|---|
| `status` | (`agent_process` opcional) | Lee el kernel del namespace fijado. Puede **reconciliar** una operación pendiente (única escritura posible). Con `agent_process`, además acredita el ámbito |
| `preview` | `revision`, `agent_process` | Acredita el ámbito, valida con `nft -c` y devuelve `changes` (`install`/`remove`/`keep`), `excluded` con motivo y `already_effective`. No muta (salvo reconciliación previa). Con una recuperación bloqueante: `blocked_by_recovery` |
| `apply` | `revision`, `agent_process`, `expected_effective` | Acredita **siempre** el ámbito (también si la revisión ya es efectiva) y sustituye atómicamente la tabla propia |
| `rollback` | `agent_process`, `expected_effective` | Reinstala la revisión efectiva anterior (cima del historial del helper; `null` = sin tabla) |
| `cleanup` | `expected_effective` | Borra solo la tabla propia; repetirlo devuelve `already_clean` |
| `rebind` | `agent_process`, `expected_effective` | Solo con recuperación `netns_changed` o `legacy_unbound`: adopta el namespace actual (§10.7) |

Todas llevan `agent` (de la configuración de root) y `request_id`. `revision = {id, digest,
plan_digest, entries[], excluded[]}`; cada entrada es `{rule_id, verdict: accept|drop, agent,
dst_net[], protocol[], dst_port[], exceptions[]}` en `install_order`. `agent_process = {pid,
starttime}`. `expected_effective` es el **token** de §10.5, copiado tal cual de `current.token`.

Respuesta: `ok`, `result` (`status`, `preview`, `applied`, `already_effective`, `rolled_back`,
`cleaned`, `already_clean`, `rebound`, `rejected`, `failed`, `failed_restored`, `failed_unverified`),
`op_id`, `at`, `helper_version`, `namespace {netns_id, host_netns_id, not_host}`,
`kernel_consistent` (`true`/`false`/`null` si no se pudo leer), `scope_verified`,
`connection_verified` (**siempre `false`**: el helper verifica reglas, no conexiones), `scope`,
`changes`, `excluded`, `installed`, `verification`, `preservation` (huellas del host y de lo ajeno),
`reconciled`, `replayed`, `historical`, `error {code, message, action}` y el bloque **`current`**:
`{token, effective, generation, binding, pending, recovery {code, detail, action}, history}`.

### 10.3. «Solo mi agente»: alcance e identidad del namespace

- El filtro vive en `inet aigate_policy` del namespace del agente y solo actúa sobre conexiones
  **nuevas** que **salen por `veth-n-e7`**. Loopback y tráfico interno no pasan por las reglas.
- Afecta a **todos los procesos del namespace** (agente, descendientes y cualquier otro); la respuesta
  los enumera en `scope`.
- **Una fijación por petición:** el helper abre `netns_path` una vez (`NsPin`: descriptor +
  `dev:ino`), rechaza el namespace del host en **todas** las operaciones (`scope_host_netns`, también
  `status` y la reconciliación) y ejecuta cada `nft` con `setns` sobre ese descriptor. La acreditación
  del proceso debe referirse a ese mismo namespace (`scope_netns_changed` si no).
- **Vínculo persistente:** el estado guarda `binding.netns_id` (namespace donde se instaló la última
  transición) y cada `pending` lleva su `netns_id`. Si la ruta apunta ahora a otro namespace (laboratorio
  recreado, sustitución), el helper **no** restaura ni borra nada allí: marca `recovery.code =
  netns_changed` y bloquea las mutaciones hasta un `rebind` explícito.
- Tras aplicar comprueba proceso y namespace; si cambiaron, restaura la revisión anterior en el
  namespace fijado y devuelve `failed_restored`.

### 10.4. Tres estados distintos

| Estado | Dónde se ve | Qué significa |
|---|---|---|
| Decisión BLOCK | MONITOR (`action`) | La política deniega ese tráfico (motor de políticas) |
| Regla instalada | `kernel_consistent`, `current.effective`, `kernel.header`, `installed` | La tabla del kernel coincide regla a regla con el plan de esa revisión |
| Conexión nueva denegada y verificada | `scripts/lab_demo.py`: sonda con `timeout` **y** contador del `drop` creciendo **y** control externo alcanzando la misma IP y puerto | El fallo se atribuye al filtro. El helper nunca lo afirma (`connection_verified: false`) |

### 10.5. Concurrencia: token de generación (aislamiento de /run/user)

`current.token = {epoch, generation, revision, digest}`. `epoch` identifica el fichero de estado;
`generation` sube **exactamente una vez** por transición confirmada (apply, rollback o cleanup con
éxito, reconciliación que confirma una operación pendiente, rebind) y **no** sube con
`already_effective`, `already_clean`, rechazos ni fallos restaurados. `apply`, `rollback`, `cleanup` y
`rebind` exigen el token completo vigente; cualquier diferencia (incluida la falta de `generation` o
un token del formato del laboratorio) → `stale_request`. Así, un token de «r1» anterior a A→B→A o el de «sin
revisión» anterior a un apply + cleanup quedan obsoletos aunque el contenido coincida.

### 10.6. Idempotencia y resultados históricos

- Cada `request_id` mutante queda ligado a la **huella** de la petición (operación, agente, revisión,
  proceso y token; no el propio id). Se registra como `accepted` junto con `pending` **antes** de tocar
  el kernel y pasa a `done` con su respuesta.
- Mismo id + misma huella → la respuesta registrada con `replayed: true, historical: true`, más el
  bloque `current` del momento. **El resultado histórico no es el estado actual**: la consola web muestra
  `current`.
- Mismo id + contenido distinto → `request_id_conflict` (nunca se ignora en silencio la segunda).
- Si la reconciliación demuestra que una operación pendiente no tuvo efecto, su id se libera y un
  reintento idéntico se ejecuta de nuevo.
- Ventana: últimas 500 peticiones mutantes (las `accepted` no se descartan); diario 200 eventos;
  historial de rollback 20 revisiones.
- Si una operación antigua sigue sin resolver y se desconoce si su id permanece en la ventana,
  **no pulsar Resolver a ciegas**. Guardar la petición original, consultar `status` y recuperación,
  y contrastar el token, estado efectivo y evidencias. Si no puede determinarse el resultado,
  conservarlo como indeterminado y no enviar otra mutación desde la consola. No cambiar el
  `request_id` ni reemplazar el token para hacer pasar el reenvío. Véase D-053.

### 10.7. Recuperación segura

Al recibir cualquier petición, con el namespace ya fijado y validado:

| Situación | Qué hace el helper | Efecto de red |
|---|---|---|
| `pending` y mismo namespace; kernel = operación nueva | La confirma (`generation`+1, id `done`) | Ninguno |
| `pending` y mismo namespace; kernel = anterior | La descarta y libera el id | Ninguno |
| `pending` y mismo namespace; tabla propia con otro contenido o ausente | Restaura la última revisión buena y lo verifica | Sí, solo en la tabla propia |
| Tabla `inet aigate_policy` sin comentario de propiedad | **No la toca**: `recovery = foreign_table`; mutaciones rechazadas; se reevalúa en cada petición | Ninguno |
| `pending` o vínculo de otro namespace | **No escribe**: `recovery = netns_changed` | Ninguno |
| Restauración no verificable | `failed_unverified`, `recovery = restore_unverified`, `kernel_consistent: false`; no bloquea: un apply/cleanup posterior lo resuelve | Intentado |
| Estado del laboratorio (formato 1) | Se migra sin perder efectiva, historial ni diario; con tabla propia cuya cabecera coincide → vínculo `kernel_header`; con `pending` o sin evidencia → `legacy_unbound` | Ninguno |

`rebind` (solo `netns_changed`/`legacy_unbound`): acredita al agente **en el namespace actual**, borra
allí únicamente una tabla propia si existiera, abandona el `pending`, pasa la efectiva al historial,
deja `effective = null`, `generation`+1 y vincula el namespace (`binding.source = rebind`). No
instala nada: aplicar la revisión deseada es una acción posterior del operador. Lo que quedara en el
namespace antiguo se informa (`kernel_consistent: false`) si la ruta vuelve a él y se retira con
`cleanup`.

| Operación | Qué hace | Efecto de red |
|---|---|---|
| `PolicyStore.restore(rev)` | Publica una revisión **guardada** nueva con las reglas de `rev` (motor de políticas) | Ninguno |
| `rollback` | Reinstala la revisión **efectiva** anterior que guarda el helper | Sí, verificado |
| `cleanup` | Borra la tabla propia; las reglas ajenas y el host quedan intactos | Sí, verificado |
| Manual (último recurso) | Solo si `nft list table inet aigate_policy` muestra un comentario `aigate-enforcer agent=lab-agent …`: borrar esa tabla; después `sudo scripts/lab_setup.sh down` | Borra objetos propios |

### 10.8. Errores y acción recomendada

Cada `error` y cada `recovery` llevan `action` (texto para el operador).

| `error.code` | La consola web debe |
|---|---|
| `stale_request` | Refrescar `status`, mostrar el cambio y pedir de nuevo la confirmación (nuevo `request_id`) |
| `request_id_conflict` | Error de programación de la consola web: generar un id nuevo para la acción distinta |
| `recovery_required` | Mostrar `current.recovery` y su `action`; ofrecer `rebind` solo si el código lo admite |
| `foreign_table` | Pedir al operador que retire o renombre la tabla ajena fuera de AIGate |
| `scope_*` | El agente no está donde se cree: refrescar su pid/starttime; `scope_host_netns` es un error de configuración |
| `no_history`, `rebind_not_needed` | Informar; no reintentar |
| `plan_*`, `invalid_revision`, `plan_digest_mismatch` | No aplicable: la revisión debe corregirse en el motor de políticas |
| `nft_error`, `verification_failed` | Mostrar el mensaje; la revisión anterior sigue efectiva; consultar `status` |
| `unauthorized`, `unknown_agent`, `invalid_request`, `untrusted_config` | Error de instalación/configuración |

Fallos del transporte (`EnforcementUnavailable.code`): `helper_missing`, `sudo_denied`,
`transport_timeout`, `invalid_response`. La consola web debe seguir ofreciendo MONITOR y SIMULATE sin helper.
Tras `transport_timeout` el resultado es desconocido: reenviar **la misma** petición (mismo id y
token) devuelve el resultado registrado o la ejecuta una vez.

### 10.9. Flujo de la consola web (referencia)

```python
client = EnforcementClient(PolicyStore(), "lab-agent", SudoTransport())
```

1. `status = client.status(process)`; mostrar `current` (efectiva, generación, recuperación) y `kernel_consistent`.
2. Si `current.recovery` existe: mostrar su `action` y detenerse (o `rebind` si procede).
3. El operador elige una revisión **guardada** `rNNNN`.
4. `preview = client.preview(ref, process)`; mostrar `changes`, `excluded` y `scope`.
5. Guardar `token = expected_effective(status)` **tal como se mostró**; no recalcularlo tras confirmar.
6. El operador confirma.
7. `request = client.prepare_apply(ref, token, process, request_id)` con un id nuevo por confirmación; persistirla.
8. `result = client.send(request)`.
9. Ante `transport_timeout` o un rerun de Streamlit: reenviar `request` sin cambios (paso 8).
10. `stale_request` → volver a 1 con la nueva información; nunca reenviar con un token recalculado sin nueva confirmación.
11. Mostrar `result` y, por separado, `current` (si `replayed`, el resultado es histórico).
12. Regla instalada ≠ conexión denegada: la verificación de conectividad es aparte (§10.4).
13. `rollback`/`cleanup` siguen el mismo patrón (token mostrado + id por confirmación).

Compatibilidad: `expected_effective(response)` devuelve ahora `response["current"]["token"]`
(cambio incompatible con el cliente del laboratorio de red, intencionado: los tokens `{revision, digest}` se rechazan).

## 11. Consumo desde la consola web

La consola (`src/aigate/dashboard/`, `docs/DASHBOARD.md`) implementa el flujo de §10.9 sin lógica
propia de políticas ni de enforcement:

- MONITOR/SIMULATE/plan/validación = `api.run_monitor/run_simulate/run_plan/run_validate` (salida
  idéntica a la CLI, comprobado por test).
- Cada confirmación persiste **una** petición con `request_id = e8-<id de confirmación>` y el token
  del estado mostrado; se consume una sola vez y se reenvía sin cambios tras un timeout o reinicio
  (`operations.Journal`). Con una operación sin resolver no se acepta otra confirmación.
- La revisión efectiva se correlaciona por id **y** digest **y** huella del plan; lo demás aparece
  como externo, discrepante o no reconciliado y no habilita APPLY.
- La verificación de conectividad usa las sondas fijas del laboratorio y exige token estable,
  contadores, control externo y línea base (`docs/DASHBOARD.md` §7); nunca `connection_verified`.
