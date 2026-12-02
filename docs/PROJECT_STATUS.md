# PROJECT STATUS — AIGate

> Estado real del repositorio tras ejecutar la Entrega 4.
>
> Verificación: 2026-12-02
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`
> Rama `entrega-4-ingeniria-de-caracteristicas`, HEAD `eabed09 entrega 4` (publicado en `origin`).
> Endurecimiento previo al merge **sin commitear** (lista en `docs/HANDOFF.md`).

---

## 1. Auditoría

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
| 4 — Feature engineering | **Ejecutada y aprobada** (D-033…D-036), pendiente de merge: ventanas corregidas, entradas validadas, QA y artefacto reproducible con destinos protegidos. Sin escalado, splits ni modelos |
| 5–10 | Pendientes |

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
| 8 | Endurecimiento previo al merge sin commitear sobre `eabed09` | No está en la rama remota | Commit del usuario antes del merge |
| 10 | 21 flujos de enlace (ICMPv6 RA, ICMP inalcanzable) dentro de `X` | Ruido del enlace del laboratorio en ambas clases | Conservados (D-036); sensibilidad separada en E5 |
| 11 | Desequilibrio 3,1× en filas y sesiones de 2 a 49 flujos | Sin ponderar, sesgo hacia sesiones grandes | Decisión de E5 (peso por sesión) |
| 9 | `net.ipv4.ip_forward = 1` en el host | Estado del laboratorio sin restaurar | Requiere `sudo` del usuario |

## 6. Decisiones

D-001…D-031 en `docs/DECISIONS.md`. Nuevas del cierre y la ampliación: D-022 manifiesto v2,
D-023 identidad de modelo frente a servicio de red, D-024 ruta dual de DeepSeek, D-025 frontera de
features, D-026 unidad de aprendizaje, D-027 independencia por sesión, D-028 procedencia no
predictiva, D-029 inventario único, D-030 controles por sesiones nuevas, D-031 `HUMAN_REFERENCE`
admite automatización decidida por el operador.

Pendientes: ISCXVPN2016, peso por sesión en la Entrega 5, actividad que genera ruido base y
`agent_client` en los controles que no lo declaran.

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
| E4: ventanas alineadas, parser endurecido, reconciliación, integridad, duplicados, QA, artefacto reproducible | **Cumplido y aprobado** (D-033…D-036); pendiente de merge |
| Entrenamiento | **No ejecutado, por diseño** |
