# HANDOFF — AIGate

> Punto exacto de reanudación tras el correctivo de E6 (plan para E7 y excepciones).
>
> Actualizado: 2026-12-06
> Repositorio: worktree `/home/kali/Development/Firewall/AI-Gate-e6c` (rama
> `correctivo-e6-plan-excepciones`). El checkout principal `/home/kali/Development/Firewall/AI-Gate`
> cambió de rama a `main` (`db94b0c`, detrás de `origin/main`) por otro proceso durante el ciclo; no se
> tocó su contenido.

---

## ENTREGA ACTUAL — CORRECTIVO E6

**Correctivo E6 — respetar las excepciones al generar el plan para E7: ejecutado, pendiente de
revisión.** No se ha empezado la Entrega 7.

Base: `main` = `08fc74b` (merge del PR #5, E6 = `b1147c1`, mismo árbol). **Todo sin commitear**
(commit, push, PR y merge corresponden al usuario).

### Defecto

`engine.assess_revision()` decidía si una regla previa solapada era excepción mirando solo los límites
de selectores. Una regla previa `REVIEW`/`ALERT` o con `scope: any` pasaba como excepción: el plan
instalaba el `drop` sin `accept` (caso A) o con un `accept` de `agent: None` (caso B).

### Cambio

- `engine._exception_obstacles(higher, block, limits)`: una regla previa solo es excepción
  representable si es `ALLOW`, con `agent:<nombre>` igual al del bloqueo y selectores traducibles
  (D-044). Si no, el `drop` queda `monitor_only`, sin `conditions` ni `exceptions`, con
  `conflicts[] = {rule_id, action, obstacles, reason}`, fuera de `install_order`.
- `engine._conditions` rechaza un agente nulo; `engine._check_plan` valida los invariantes del plan
  (orden, excepciones previas del mismo agente, `summary` = `install_order`) antes de devolverlo.
- Los impedimentos por evento incluyen el motivo del conflicto; `--format text monitor` muestra una
  línea «filtro de red» que separa la decisión lógica de su traducibilidad.
- `docs/POLICY.md` §5: condiciones de excepción, conflictos y tabla con el efecto visible.

### Antes / después (CLI, almacén temporal, misma revisión guardada, `events-port.json`)

| Caso | MONITOR 8443 / 443 / ref. | Plan antes | Plan después |
|---|---|---|---|
| Nominal | ALLOW / BLOCK / ALLOW | `[wl-lab-8443 accept, bl-lab-dst drop]` | igual, ambos `lab-agent` |
| A (REVIEW y ALERT) | REVIEW·ALERT / BLOCK / ALLOW | `[bl-lab-dst drop]` (excepción fantasma) | `[]`; `bl-lab-dst` `monitor_only`, conflicto `wl-lab-8443` (`acción REVIEW/ALERT`) |
| B (`scope: any`) | ALLOW / BLOCK / ALLOW | `[wl-lab-8443 accept agent=None, bl-lab-dst drop]` | `[]`; conflicto `scope any`; sin condiciones |
| Disjunto + A | REVIEW / BLOCK / ALLOW | — | `[bl-otro-destino drop]` |
| Disjunto + A con la excepción deshabilitada | BLOCK / BLOCK / ALLOW | — | `[bl-otro-destino drop, bl-lab-dst drop]` |
| SNI + `events-sni-otro.json` | BLOCK | `[]` | `[]` (sin cambios) |

En A la traza de 8443 es: evento sintético → ámbito `historical`/`lab-agent` + selectores →
`wl-lab-8443` en `r0001` → REVIEW → `bl-lab-dst` excluido con motivo → `not_applied`. 443 sigue
siendo BLOCK como decisión lógica, con `enforcement.translatable: false`.

### Archivos

```text
src/aigate/policy/engine.py        # _exception_obstacles, _check_plan, _conditions, impedimentos
src/aigate/policy/__main__.py      # línea «filtro de red» en --format text monitor
tests/unit/test_policy_engine.py   # 5 tests nuevos (A ×2, B, disjunto/deshabilitado, nominal)
tests/unit/test_policy_store.py    # 1 test nuevo por la CLI (caso A sobre revisión guardada)
docs/{POLICY,PROJECT_CONTEXT,PROJECT_STATUS,HANDOFF}.md, README.md (línea de estado de E6)
```

### Comandos y resultados

```bash
.venv/bin/python -m pytest -q tests/unit/test_policy_*.py      # 53 passed
make check                                                     # 253 passed, 0 skipped; Ruff OK
pre-commit (hooks del repo sobre los archivos modificados)     # Passed
git diff --check                                               # sin errores
# Nuevos tests contra el src de la base (git archive origin/main src): 4 failed, 1 passed (nominal)
# §7 del prompt por variante: init, import, validate, save, monitor, plan, simulate → exit 0
```

CI: la del merge base `08fc74b` la reporta el revisor como verde; la del correctivo no existe hasta
el push. Ninguna prueba necesitó corpus privado, modelo real, Zeek, navegador, sudo ni namespace.

### Horas de este ciclo

Ejecución del agente medida con el reloj del sistema: 2026-12-06 04:53:38Z → 05:03Z, **≈0,16 h**.
No equivale a horas humanas. Consumo histórico de E1–E6: no registrado; el saldo sobre las 24 h sigue
pendiente. Coste: 0 €.

### Contrato para E7 (amplía «CONTRATO PARA E7» más abajo)

- Un `drop` solo figura en `install_order` si toda regla previa no-BLOCK que solapa con él es un
  `accept` instalable: `ALLOW`, mismo `agent:<nombre>`, selectores traducibles, y aparece antes en
  `install_order`. Si no, el bloqueo es `monitor_only` y `conflicts[]` dice por qué.
- Ninguna `conditions` instalable tiene `agent` nulo; `summary.translatable == install_order`.
- `assess_revision` lanza `RuntimeError` si estos invariantes fallan (defecto del motor).

---

## ENTREGA 6 — RELEVO ORIGINAL (histórico, previo al merge en `08fc74b`)

Base de entonces: `main` en `db94b0c` (merge del PR #4; E5 = `6045ed3`). Rama
`entrega-6-motor-de-politicas`; integrada después por el PR #5.

## ESTADO

- Motor común para CLI y futura consola en `src/aigate/policy/`; contrato en `docs/POLICY.md`.
- Revisión del usuario de P-20…P-25 incorporada: registradas como **D-041…D-046** con sus ajustes
  (D-042 con la redacción del usuario y sus cuatro casos de aceptación).
- Ninguna operación produce efectos de red: decisiones con `enforcement.state = not_applied` y
  revisiones guardadas con `installed_revision = null`.
- 247 tests en verde (47 de E6, todos sintéticos); pre-commit y `git diff --check` limpios.
- Validación privada con una sesión real y el bundle real de E5 (sin escribir en `data/` ni `models/`).

## FUNCIONALIDADES COMPLETADAS (E6)

1. Reglas con id estable, nivel/acción, prioridad, habilitación, motivo, ámbito y selectores
   (IP/CIDR, puerto, protocolo, dirección, dominio/SNI, categoría, umbral ML); errores por campo y
   advertencias de equivalencia, sombra y solapamiento (`rules.py`).
2. Eventos desde fixtures o replay Zeek (`conn.log` + `ssl.log`/`http.log` por `uid` + features E4 por
   `(session_id, flow_index)` comprobadas por `uid`); scores E5 indexados por `event_id` (`events.py`).
3. Evaluador con precedencia por nivel (D-041, con `overridden`), selectores
   coincidente/incompatible/desconocido, condición explícita de REVIEW (D-042), D-039 y explicación
   completa (`engine.evaluate_event`, `monitor`). SNI y Host como evidencias distintas (D-046).
4. Traducibilidad de la revisión completa para E7 con exclusión de bloqueos en conflicto con
   excepciones no representables, `summary` y tabla selector → decisión → mecanismo → limitación
   (`engine.assess_revision`, `SELECTOR_TABLE`, D-044).
5. SIMULATE entre revisiones con totales, transiciones, reglas responsables y limitaciones; puro.
6. Almacén local con borrador, CRUD, revisiones inmutables, historial, `diff`, restauración lógica,
   conflictos de revisión/versión, escritura atómica, ruta `--store`/`$AIGATE_POLICY_STORE`/
   `var/policy` y guardado sin cambios como resultado `unchanged` (`store.py`, D-045).
7. CLI fina `python -m aigate.policy` sobre `api.py`; misma salida que la API.

## ARCHIVOS CREADOS

```text
src/aigate/policy/{rules,events,engine,store,api,__main__}.py
tests/unit/test_policy_{engine,ml_events,store}.py
fixtures/policy/{port-exception,sni-exception}.yaml
fixtures/policy/events-{port,sni,sni-otro}.json      # SINTÉTICOS, IPs RFC 5737
docs/POLICY.md
```

## ARCHIVOS MODIFICADOS

```text
README.md
docs/{PROJECT_CONTEXT,PROJECT_STATUS,HANDOFF,DECISIONS}.md
docs/MODEL_CARD.md   # solo autoformato de ruff-format (hook de pre-commit) en el bloque Python §contrato
```

**Producto local (ignorado por Git):** almacén por defecto `var/policy/` del checkout (cubierto por
`var/` en `.gitignore`), o `$AIGATE_POLICY_STORE`; los recorridos de validación usaron directorios
temporales.

## TESTS EJECUTADOS

```bash
make check                      # 247 passed (Ruff y formato correctos)
.venv/bin/pre-commit run --files $(git ls-files -m -o --exclude-standard)   # todos Passed
git diff --check                # sin errores
.venv/bin/python -m pytest -q tests/unit/test_policy_*.py      # 47 passed
# Recorrido de docs/POLICY.md §8, cada orden en su proceso (resultados en PROJECT_STATUS §4)
# Replay privado con modelo real:
.venv/bin/python -m aigate.policy --store "$S" monitor --ref empty \
  --replay 20261201T100245Z-anthropic-claude-f1-r1 \
  --manifest data/manifests/v2/20261201T100245Z-anthropic-claude-f1-r1.yaml \
  --agent lab-agent --model models/flow-classifier
```

CI remota: configurada (`.github/workflows/tests.yml`), **no ejecutada** para estos cambios (no hay
push). Los tests de E6 no necesitan datos privados, Zeek, navegador ni privilegios.

## RESULTADOS

| Criterio | Evidencia | Resultado | Pendiente |
|---|---|---|---|
| Precedencia y excepción exacta | `test_port_exception_precedence_and_external_reference`, `test_two_ports_same_ip_…` | 8443 ALLOW `wl-lab-8443`, 443 BLOCK `bl-lab-dst`, referencia externa ALLOW por defecto; revisión traducible al filtro de red, pendiente de acreditar el ámbito en vivo | Acreditación en vivo: E7 |
| Nivel sobre prioridad (D-041) | `test_level_beats_priority_and_the_loser_is_reported` | Blacklist `priority 1` pierde ante whitelist `priority 100`; `overridden` la muestra | — |
| IP compartida con excepción SNI | `test_sni_exception_on_shared_ip_is_monitor_only` (con y sin `permitido.example` en el replay) | ALLOW / BLOCK / REVIEW; `bl-shared-ip` excluido del plan (`monitor_only`) por conflicto | — |
| Evidencia ausente vs selector incompatible | `test_missing_evidence_versus_excluding_selector`, 4 × `test_d042_*`, `test_sni_and_host_…` | 443 descartada → ALLOW; 8443 → REVIEW; DNS incompatible conserva ALERT; TLS sin SNI frente a BLOCK → REVIEW; frente a ALERT → ALERT con duda registrada; regla REVIEW posible → REVIEW; SNI≠Host → desconocido | — |
| Validación y orden | `test_validation_errors_are_per_field`, `test_equivalent_…`, `test_disabled_…`, `test_same_level_tie_break_…` | Errores por campo; equivalencia/solapamiento; deshabilitada fuera; desempate por id | — |
| Nombres (D-046) | `test_domain_matching_respects_label_boundaries` (exacto y `*.` a cualquier profundidad) | Solo el exacto activa la excepción; `*.` cubre `a.b.` y excluye el apex | — |
| Autoridad del ámbito (D-043) | `test_scope_provenance_…`, `test_scope_verified_cannot_be_claimed…`, `test_replay_builds_events…`, `test_replay_rejects_a_manifest_from_another_session` | unknown/declared → REVIEW, external → no coincide; fila `internal`/`external` → unknown; manifiesto sin `veth_host` → unknown; manifiesto ajeno → error | Acreditación en vivo: E7 |
| ML opcional y D-039 | `test_ml_rules_with_block_or_allow_are_rejected`, `test_rule_threshold_boundary…`, `test_real_predict_with_synthetic_bundle…`, `test_absent_incompatible_and_invalid…` | `>=` inclusivo; umbral de regla ≠ modelo; ausente/incompatible/fila inválida sin score; blacklist gana | — |
| Identidad y alineación | `test_replay_builds_events…`, `test_scores_follow_the_event_key…`, `test_incoherent_uid_and_duplicate_keys…` | Mismo ts y endpoints distintos; reordenado conserva score; uid incoherente y clave duplicada rechazados | — |
| Simulación | `test_simulation_empty_versus_port_exception`, `test_cli_matches_api_and_simulation_does_not_touch_the_store` | 1 acción, 1 explicación, 1 igual; reproducible; almacén intacto byte a byte | — |
| Revisiones, concurrencia, fallo (D-045) | `test_save_reopen_restore_and_history`, `test_concurrent_writers…`, `test_failure_before_publication…`, `test_stale_draft…`, `test_store_location_…` | Reapertura en otro proceso; restauración `r0003 ← r0001`; una escritura gana y otra da conflicto; el fallo deja la última válida; guardar sin cambios → `unchanged` (CLI: 2); ruta independiente del cwd | — |
| CLI = API | `test_cli_matches_api…` + recorrido manual | Idénticos | — |
| Validación privada | Replay real §TESTS | 18/18 historical, scores con diferencia 0,0 respecto al artefacto E4; DNS UDP/53 ahora incompatible con selectores de nombre (4 ALLOW, 2 ALERT, 0 REVIEW) | — |
| Integración / CI | — | — | Commit, push, PR, CI y merge (usuario) |

Esfuerzo consumido: no registrado.

## PROBLEMAS CONOCIDOS

| # | Problema | Impacto |
|---|---|---|
| 1 | Una IP real sirve `api.anthropic.com` y `mcp-proxy.anthropic.com` | Bloqueo por IP + excepción por nombre se excluye del plan; E7 no puede aplicarlo fielmente |
| 2 | El ámbito `historical` sale del manifiesto y del perímetro registrado, no de identidad de proceso | E7 debe acreditar perímetro y pertenencia en vivo antes de cualquier efecto |
| 3 | El nombre solo procede de SNI/Host; DNS no se usa para inferir nombre | Flujos TLS sin SNI frente a una regla por nombre que pueda cambiar bloquear↔dejar pasar → REVIEW |
| 4 | `make pre-commit` en la base reformatea `docs/MODEL_CARD.md` | Hunk de formato incluido en esta rama; revisar al hacer commit |
| 5 | Heredados de E5: FPR 29/88 y recall ante proveedor no visto (`ip_forward` comprobado a 0 el 2026-12-06) | Sin cambios en E6 |

## DECISIONES

Revisadas por el usuario el 2026-12-06 y registradas en `docs/DECISIONS.md`: **D-041** precedencia por
nivel y `overridden`; **D-042** condición explícita de REVIEW (redacción del usuario, cuatro casos de
aceptación); **D-043** ámbito histórico coherente con punto de observación y perímetro; **D-044**
traducción parcial sobre la revisión completa y criterio obligatorio para E7; **D-045** almacén y ruta
configurable, guardado sin cambios; **D-046** semántica de dominios y procedencia SNI/Host.

## INTERVENCIONES HUMANAS PENDIENTES

1. Revisar, commitear, publicar la rama y abrir PR (no realizado por el agente).
2. Confirmar en la revisión que la implementación de D-042 coincide con la redacción aprobada.
3. Heredada de E5, no ejecutada en E6: `make train` tras el commit de E5 para registrar el SHA y
   comprobar `model_version 7642d40f828abe3a`.

## CONTRATO PARA E7

```python
from aigate.policy.store import PolicyStore, RevisionConflict
from aigate.policy import api, engine

store = PolicyStore()  # --store, $AIGATE_POLICY_STORE (absoluta) o var/policy del checkout
plan = api.run_plan(store, "head")  # == engine.assess_revision(rules, revision_id)
plan["install_order"]  # accept (excepciones) antes que drop
plan["summary"]  # translatable / monitor_only (con motivo) / not_required
plan["rules"][i]["status"]  # translatable | monitor_only | not_required
plan["rules"][i]["conditions"]  # agent, verdict, dst_net, protocol, dst_port, hook
plan["requires_live_scope_check"]  # ["agent:lab-agent"]
decision["enforcement"]  # state, network_effect, translatable, meaning, conditions, impediments
store.status()  # saved_revision, installed_revision (None en E6), effective_state
```

- **Criterio obligatorio (D-044):** E7 instala **solo** reglas `translatable` y en `install_order`;
  nunca reglas `monitor_only`. `translatable` significa «revisión traducible al filtro de red,
  pendiente de acreditar el ámbito en vivo»: no autoriza a aplicar.
- Autoridad a verificar en vivo antes de aplicar: identidad del perímetro y pertenencia al ámbito del
  agente nombrado en `scope agent:<nombre>` y sus descendientes (namespace/cgroup); la revisión
  aplicada debe ser la `saved_revision` esperada.
- Mecanismo previsto: tabla propia AIGate en el namespace, hook output, `ct state new`,
  conexiones salientes; la dirección `outbound` es la única traducible.
- E7 registrará el plan instalado (`installed_revision`) y la conectividad verificada por separado de
  la revisión guardada; la UI (E8) mostrará los tres estados.
- Reproducir: recorrido de `docs/POLICY.md` §8 (excepción por puerto → revisión traducible; conflicto
  SNI → bloqueo excluido del plan).

## SIGUIENTE ENTREGA

**Entrega 7 — Enforcement**, tras el merge de E6.

## PRIMERA ACCIÓN RECOMENDADA (revisor)

```bash
cd /home/kali/Development/Firewall/AI-Gate
git switch entrega-6-motor-de-politicas && git status --short
make check
.venv/bin/python -m pytest -q tests/unit/test_policy_*.py
# Recorrido sintético completo: docs/POLICY.md §8
```

---

## Recuperación del entorno

```bash
git switch entrega-6-motor-de-politicas
git status --short --branch
make check
ip netns list                       # esperado: vacío
sysctl net.ipv4.ip_forward          # esperado: 0 (comprobado 0 el 2026-12-06)
```

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales.
- No modificar `data/manifests/*.yaml` (v1), `data/raw/` ni `command.stdout/stderr`: son evidencia.
- No publicar PCAP, logs, artefactos de features, bundles de `models/` ni almacenes `var/policy/`.
- No escribir el artefacto ni el bundle a mano: solo `make features` y `make train`.
- No editar `var/policy/state.json` ni `revisions/` a mano: usar la CLI o `PolicyStore`.
- No permitir que el ML produzca `BLOCK`/`ALLOW` (D-039) ni traducir reglas `monitor_only` a nftables.
- No usar IP, puerto, SNI, dominio, `session_id` ni timestamps como predictores.
- No registrar en `DECISIONS.md` como aprobado nada que no lo esté.
