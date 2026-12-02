# AIGate Dataset Card

> Estadísticas **regeneradas desde los artefactos** el 2026-12-01 con
> `python scripts/sanitize_dataset.py all`. Ningún número de este documento se ha editado a mano:
> procede de los 98 manifiestos v2, del inventario `data/processed/dataset_sessions.tsv` y de los
> recuentos de filas de los logs Zeek.

---

## 1. Cobertura

| Población | Capturadas | Aceptadas | Excluidas |
|---|---:|---:|---:|
| Agente (matriz principal) | 60 | 60 | 0 |
| Agente (pilotos) | 8 | 0 | 8 |
| Control negativo | 30 | 28 | 2 |
| **Total en `data/manifests/v2`** | **98** | **88** | **10** |

El inventario que consume el pipeline contiene **88 sesiones**: 60 de agente y 28 de control.

**Exclusiones, con motivo:**

| Motivo | Sesiones |
|---|---:|
| `pending-review` (pilotos del pipeline) | 8 |
| `no_traffic_captured` (`N-01` con 0 paquetes) | 2 |

Las dos capturas de `N-01` excluidas tienen un PCAP de 24 bytes: `tcpdump` escuchó 300 s en
`veth-h-s01` y no vio un solo paquete. Un namespace vacío con IPv6 desactivado no genera ruido de
fondo; no es una muestra negativa, es una ventana sin actividad.

### Por etiqueta y por flujo

| Etiqueta | Sesiones | Flujos `conn` |
|---|---:|---:|
| `AGENT_ASSOCIATED_SESSION` | 60 | 1.014 |
| `CLIENT_RUNTIME_IDLE` | 8 | 152 |
| `HUMAN_REFERENCE` | 6 | 108 |
| `NON_AGENT_REFERENCE_SESSION` | 6 | 37 |
| `BACKGROUND_NOISE` | 4 | 21 |
| `AUTOMATION_NON_AI` | 4 | 9 |
| **Total** | **88** | **1.341** |

### Por proveedor, ruta y escenario

| Proveedor | Sesiones | | Ruta de acceso | Sesiones |
|---|---:|---|---|---:|
| `openai` | 15 | | `direct_provider_api` | 30 |
| `anthropic` | 15 | | `opencode_go` | 15 |
| `deepseek` | 30 | | `direct_deepseek_api` | 15 |
| control (sin proveedor) | 28 | | control (sin ruta) | 28 |

| Escenario | Sesiones | | Control | Capturadas | En el dataset |
|---|---:|---|---|---:|---:|
| F1 | 20 | | N-01 ruido base | 3 | 1 |
| F2 | 20 | | N-02 DNS | 3 | 3 |
| F3 | 20 | | N-03 TLS | 3 | 3 |
| | | | N-04 automatización | 4 | 4 |
| | | | N-05 humano | 6 | 6 |
| | | | N-06 cliente en reposo | 8 | 8 |
| | | | N-07 gestor de paquetes | 3 | 3 |

Cinco repeticiones por combinación de ruta y escenario (4 rutas × 3 escenarios × 5 = 60).

### Logs disponibles en las 88 sesiones del inventario

| Log | Filas |
|---|---:|
| `conn.log` | 1.341 |
| `dns.log` | 791 |
| `ssl.log` | 593 |
| `http.log` | 76 |

`http.log` solo existe donde hubo HTTP. Un log ausente significa «sin eventos de ese tipo», no
«procesamiento incompleto»: eso último lo detecta la verificación de integridad.

## 2. Contrato experimental aplicado

Los nombres canónicos viven en `config/routes.yaml` y no se repiten en ningún script.

| Proveedor | Modelo | Cliente | Ruta de acceso | Gateway | Servicio observable |
|---|---|---|---|---|---|
| `openai` | GPT-5.6 Sol | `codex` | `direct_provider_api` | — | `chatgpt` |
| `anthropic` | Claude Opus 5.5 | `claude-code` | `direct_provider_api` | — | `anthropic` |
| `deepseek` | DeepSeek-V4.1-Flash | `opencode` | `direct_deepseek_api` | — | `deepseek_api` |
| `deepseek` | DeepSeek-V4.1-Flash | `opencode` | `opencode_go` | `opencode` | `opencode_go` |

**DeepSeek-V4.1-Flash por API directa y por OpenCode Go es el mismo modelo y el mismo proveedor, con
dos rutas de acceso.** En la ruta Go la captura observa el gateway de OpenCode y puede no ver ningún
destino de DeepSeek: eso es esperado y no altera `model_provider = deepseek`.

### Identidad del modelo

| `model_reported_raw` | Manifiestos de agente |
|---|---:|
| `deepseek-flash` | 16 |
| `step-5` | 16 |
| `gpt-6.2-sol` | 16 |
| `null` (el cliente no lo imprime) | 20 |

`model_reported_raw` es lo que el cliente imprimió en `command.stderr`; se recuperó mediante backfill
y consta en `metadata_sources` (`command_stderr_backfill`). `model_name` es el nombre normalizado del
contrato. Claude Code no imprime su modelo: esas sesiones conservan `null` y la anomalía
`model_reported_not_recorded_by_client`.

## 3. Procedencia de flujo

Reglas `labelling_rules_version = 1` en `config/provenance-rules-v1.yaml`, materializadas en
`src/aigate/capture/provenance.py`. Cobertura exhaustiva: **la suma por sesión es igual a sus filas de
`conn.log`**.

| Categoría | Flujos (88 sesiones) |
|---|---:|
| `PROVIDER_API` | 486 |
| `PROVIDER_AUX` | 72 |
| `TOOL_LOCAL` | 106 |
| `AGENT_TOOL_MCP` | 0 |
| `AGENT_RUNTIME` | 0 |
| `UNKNOWN_IN_SESSION` | 677 |
| **Total** | **1.341** |

**Qué se puede afirmar y qué no.** Sin identidad de proceso demostrable en el PCAP, `AGENT_TOOL_MCP` y
`AGENT_RUNTIME` no se asignan: un flujo hacia un MCP no probado queda como `UNKNOWN_IN_SESSION`. Las
consultas DNS tampoco bastan por sí solas, de ahí el volumen de `UNKNOWN`. La procedencia es metadato
de análisis y de políticas deterministas; **no es un predictor** y está en
`FORBIDDEN_MODEL_FIELDS`.

## 4. Integridad

- `pcap_sha256` en las 88 sesiones aceptadas, verificado al aceptar.
- `logs_sha256` en los 98 manifiestos v2, calculado **después** de que el log exista.
  `scripts/sanitize_dataset.py verify` recomprueba los 98 y da **0 fallos**.
- **Qué significa el hash:** integridad byte a byte del fichero aceptado. No promete que reprocesar el
  PCAP produzca el mismo fichero: para eso hacen falta además `pcap_sha256`, la versión de Zeek, sus
  scripts y la versión del pipeline. El test `test_tampering_is_detected` modifica un byte y la
  verificación falla.

## 5. Limitaciones vigentes

1. **`HUMAN_REFERENCE` no es homogénea (D-031).** De las seis sesiones, una se produjo con `curl` y
   Python lanzados por el operador tras pulsar Intro, y cinco con actividad manual. El método consta en
   `description`. El usuario decidió conservarla y declarar la limitación. Cualquier conclusión sobre
   «tráfico humano» debe leerla como «actividad operada por una persona».
2. **`N-01` no produce ruido (D-032).** Dos de tres capturas salieron con cero paquetes y se
   excluyeron; la que queda aporta 21 flujos repartidos entre las cuatro sesiones de esta etiqueta.
   Un namespace en silencio no representa el ruido de una red doméstica. **Decisión del usuario:** se
   queda como está y se declara; no se fabrica tráfico de fondo.
3. **`AUTOMATION_NON_AI` es pequeña:** cuatro sesiones y nueve flujos, todas contra el fixture local.
4. **677 de 1.341 flujos son `UNKNOWN_IN_SESSION`:** la procedencia es de grano grueso por falta de
   identidad de proceso.
5. **Cuatro pilotos sin PCAP** (`083148Z`, `084505Z`, `085251Z`, `092322Z`): *historical derived
   artifact, original PCAP unavailable, excluded from training/evaluation*.
6. **Tres pilotos sin `plan`** dejan `access_path: null` con la anomalía `access_path_not_recorded`.
   No se dedujo del SNI.
7. **Claude Code no informa del modelo:** 20 manifiestos con `model_reported_raw: null`.

## 6. Etiquetado y evaluación

La unidad independiente es la **sesión**. `groups = session_id`; ninguna sesión puede dividirse entre
entrenamiento y test.

1.341 flujos proceden de 88 ejecuciones: 60 positivas y 28 negativas, cinco repeticiones por
combinación de ruta y escenario en las positivas.

| Condición negativa | Sesiones |
|---|---:|
| `CLIENT_RUNTIME_IDLE` | 8 |
| `HUMAN_REFERENCE` | 6 |
| `NON_AGENT_REFERENCE_SESSION` | 6 |
| `BACKGROUND_NOISE` | 4 |
| `AUTOMATION_NON_AI` | 4 |

El desbalance ya no impide un test agrupado (60 frente a 28), pero sigue siendo asimétrico y las
condiciones negativas tienen entre 4 y 8 sesiones. Reporta el **FPR por condición** además del
agregado. Prohibido: duplicar sesiones, duplicar flujos, SMOTE u oversampling antes del split.

## 7. Método de backfill y de materialización

| Campo o paso | Fuente | Cómo se distingue |
|---|---|---|
| `logs_sha256` | Logs Zeek existentes | `metadata_sources: zeek_logs_hashed_after_acceptance` |
| `flow_provenance_counts` | `conn.log` + `ssl.log` + reglas v1 | `metadata_sources: provenance_rules_v1` |
| `model_reported_raw` | `command.stderr` original | `metadata_sources: command_stderr_backfill` |
| Logs Zeek de una sesión sin procesar | `zeek -C -r <pcap> local` | único paso que ejecuta Zeek; solo sobre PCAP ya capturados |
| Sesión sin flujos | `acceptance.reason: no_traffic_captured` | excluida del inventario, conservada como diagnóstico |

La migración v1 → v2 es determinista, idempotente y no destructiva: los 68 manifiestos v1 siguen
intactos en `data/manifests/` y el pipeline lee `data/manifests/v2/`. Repetir
`python scripts/sanitize_dataset.py all` produce el mismo resultado.

## 8. Archivos y publicación

Los PCAP y los logs crudos permanecen privados. Se publican esquema, manifiestos saneados y
estadísticas agregadas.

**ISCXVPN2016 (Non-VPN):** obtenido por el usuario y **no versionado**. No forma parte de la
Entrega 3 y no se procesa aquí; cuando se incorpore será en `data/external/` (ignorado por Git) y con
**este mismo pipeline** Zeek/features, sin una ruta de preprocesado paralela. Su papel es el de
población externa no-agente, nunca el de clase positiva.
