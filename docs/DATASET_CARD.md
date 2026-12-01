# AIGate Dataset Card

> Estadísticas **regeneradas desde los artefactos** el 2026-12-01 con
> `python scripts/sanitize_dataset.py all`. Ningún número de este documento se ha editado a mano:
> procede de los manifiestos v2, del inventario `data/processed/dataset_sessions.tsv` y de los
> recuentos de filas de los logs Zeek.

---

## 1. Cobertura

| Población | Sesiones | Aceptadas | Excluidas |
|---|---:|---:|---:|
| Agente (matriz principal) | 36 | 36 | 0 |
| Agente (pilotos) | 8 | 0 | 8 |
| Control negativo | 8 | 8 | 0 |
| **Total en `data/manifests/v2`** | **52** | **44** | **8** |

El inventario que consume el pipeline contiene **44 sesiones**: 36 de agente y 8 de control. Los 8
pilotos conservan sus artefactos pero quedan fuera de entrenamiento y evaluación.

### Por etiqueta y por flujo

| Etiqueta | Sesiones | Flujos `conn` |
|---|---:|---:|
| `AGENT_ASSOCIATED_SESSION` | 36 | 636 |
| `CLIENT_RUNTIME_IDLE` | 3 | 71 |
| `NON_AGENT_REFERENCE_SESSION` | 2 | 13 |
| `BACKGROUND_NOISE` | 1 | 3 |
| `AUTOMATION_NON_AI` | 1 | 2 |
| `HUMAN_REFERENCE` | 1 | 2 |
| **Total** | **44** | **727** |

### Por proveedor, ruta y escenario

| Proveedor | Sesiones | | Ruta de acceso | Sesiones | Flujos |
|---|---:|---|---|---:|---:|
| `openai` | 9 | | `direct_provider_api` | 18 | 466 |
| `anthropic` | 9 | | `opencode_go` | 9 | 80 |
| `deepseek` | 18 | | `direct_deepseek_api` | 9 | 90 |
| control (sin proveedor) | 8 | | control (sin ruta) | 8 | 91 |

| Escenario | Sesiones | | Control | Sesiones |
|---|---:|---|---|---:|
| F1 | 12 | | N-01 reposo | 1 |
| F2 | 12 | | N-02 DNS | 1 |
| F3 | 12 | | N-03 TLS | 1 |
| | | | N-04 automatización | 1 |
| | | | N-05 humano | 1 |
| | | | N-06 cliente inactivo | 3 |

### Logs disponibles en las 44 sesiones del inventario

| Log | Filas |
|---|---:|
| `conn.log` | 727 |
| `dns.log` | 442 |
| `ssl.log` | 352 |
| `http.log` | 18 |

`http.log` solo existe donde hubo HTTP; un log ausente significa «sin eventos de ese tipo», no
«procesamiento incompleto». Eso último lo detecta la verificación de integridad.

## 2. Contrato experimental aplicado

Los nombres canónicos viven en `config/routes.yaml` y no se repiten en ningún script.

| Proveedor | Modelo | Cliente | Ruta de acceso | Gateway | Servicio observable |
|---|---|---|---|---|---|
| `openai` | GPT-5.6 Sol | `codex` | `direct_provider_api` | — | `chatgpt` |
| `anthropic` | Claude Opus 5.5 | `claude-code` | `direct_provider_api` | — | `anthropic` |
| `deepseek` | DeepSeek-V4.1-Flash | `opencode` | `direct_deepseek_api` | — | `deepseek_api` |
| `deepseek` | DeepSeek-V4.1-Flash | `opencode` | `opencode_go` | `opencode` | `opencode_go` |

**DeepSeek-V4.1-Flash por API directa y por OpenCode Go es el mismo modelo y el mismo proveedor, con
dos rutas de acceso.** No son dos proveedores. En la ruta Go la captura observa el gateway de
OpenCode y puede no ver ningún destino de DeepSeek: eso es esperado y no altera
`model_provider = deepseek`.

### Identidad del modelo

| `model_reported_raw` | Manifiestos |
|---|---:|
| `deepseek-flash` | 10 |
| `step-5` | 10 |
| `gpt-6.2-sol` | 10 |
| `null` (no reportado por el cliente) | 14 |

`model_reported_raw` es lo que el cliente imprimió en `command.stderr`; se recuperó mediante
backfill y así queda registrado en `metadata_sources` (`command_stderr_backfill`). `model_name` es
el nombre normalizado del contrato. Claude Code no imprime su modelo: esas sesiones conservan
`null` y la anomalía `model_reported_not_recorded_by_client`.

## 3. Procedencia de flujo

Reglas `labelling_rules_version = 1` en `config/provenance-rules-v1.yaml`, materializadas en
`src/aigate/capture/provenance.py`. Cobertura exhaustiva: **la suma por sesión es igual a sus filas
de `conn.log`**.

| Categoría | Flujos (44 sesiones) | Flujos (52 sesiones) |
|---|---:|---:|
| `PROVIDER_API` | 290 | 343 |
| `PROVIDER_AUX` | 44 | 48 |
| `TOOL_LOCAL` | 18 | 18 |
| `AGENT_TOOL_MCP` | 0 | 0 |
| `AGENT_RUNTIME` | 0 | 0 |
| `UNKNOWN_IN_SESSION` | 375 | 511 |
| **Total** | **727** | **920** |

**Qué se puede afirmar y qué no.** Sin identidad de proceso demostrable en el PCAP, `AGENT_TOOL_MCP`
y `AGENT_RUNTIME` no se asignan: un flujo hacia un MCP no probado queda como
`UNKNOWN_IN_SESSION`. Las consultas DNS por sí solas tampoco bastan, de ahí el volumen de
`UNKNOWN`.

La procedencia es metadato de análisis y de políticas deterministas. **No es un predictor**: está en
`FORBIDDEN_MODEL_FIELDS`.

## 4. Integridad

- `pcap_sha256` en los 44 manifiestos aceptados, verificado al aceptar cada sesión.
- `logs_sha256` en los 52 manifiestos v2: hash del artefacto Zeek aceptado, calculado **después** de
  que el log exista. `scripts/sanitize_dataset.py verify` recomprueba los 52 y hoy da 0 fallos.
- **Qué significa el hash:** integridad byte a byte del fichero aceptado. No promete que reprocesar
  el PCAP produzca el mismo fichero: para eso hacen falta además `pcap_sha256`, la versión de Zeek,
  sus scripts y la versión del pipeline. El test `test_tampering_is_detected` modifica un byte y la
  verificación falla.

## 5. Exclusiones y pilotos

- Los 8 pilotos tienen `acceptance.valid = false` y no entran en el inventario.
- **Cuatro pilotos conservan logs Zeek pero no PCAP**: `20261201T083148Z-openai-codex-f2-r1`,
  `20261201T084505Z-anthropic-claude-f2-r1`, `20261201T085251Z-deepseek-opencode-f2-r1`,
  `20261201T092322Z-openai-codex-f2-r1`. Son *historical derived artifact, original PCAP
  unavailable, excluded from training/evaluation*.
- Tres manifiestos de piloto no declaraban `plan`, así que su `access_path` es `null` con la anomalía
  `access_path_not_recorded`. No se dedujo del SNI.

## 6. Etiquetado y evaluación

La unidad independiente es la **sesión**. `groups = session_id`; ninguna sesión puede dividirse entre
entrenamiento y test.

Los 727 flujos proceden de 44 ejecuciones. Tres repeticiones por combinación de ruta y escenario,
siete condiciones negativas en ocho sesiones.

**Limitación de desbalance:** 36 sesiones positivas frente a 8 negativas, y
`AUTOMATION_NON_AI`/`HUMAN_REFERENCE` con una sesión y dos flujos cada una. Un `GroupKFold` deja
dos o tres sesiones negativas en test. Reporta el **FPR por condición** además del agregado, y
declara la escasez al interpretar. Prohibido: duplicar sesiones, duplicar flujos, SMOTE u
oversampling antes del split.

Excluye de los predictores IP, puertos, SNI, dominios, `session_id` y timestamps absolutos: la lista
efectiva es `FORBIDDEN_MODEL_FIELDS` en `src/aigate/features/schema.py`.

## 7. Método de backfill

Tres campos no existen en el instante de la captura y se rellenaron después:

| Campo | Fuente | Cómo se distingue |
|---|---|---|
| `logs_sha256` | Logs Zeek existentes | `metadata_sources: zeek_logs_hashed_after_acceptance` |
| `flow_provenance_counts` | `conn.log` + `ssl.log` + reglas v1 | `metadata_sources: provenance_rules_v1` |
| `model_reported_raw` | `command.stderr` original | `metadata_sources: command_stderr_backfill` |

La migración v1 → v2 es determinista, idempotente y no destructiva: los manifiestos v1 siguen
intactos en `data/manifests/` y el pipeline lee `data/manifests/v2/`. Repetir
`python scripts/sanitize_dataset.py all` produce el mismo resultado.

## 8. Archivos y publicación

Los PCAP y los logs crudos permanecen privados. Se publican esquema, manifiestos saneados y
estadísticas agregadas. `data/external/` sigue vacío: **ISCXVPN2016 no se ha incorporado en esta
fase**; cuando entre, usará este mismo pipeline Zeek/features, no una ruta paralela.
