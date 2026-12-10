# DATA PROCESS — AIGate

> Pasos reproducibles a mano desde el final de `docs/DATA_CAPTURE.md` (capturas hechas y revisadas,
> §16) hasta el artefacto de features (`data/processed/features/`) y el modelo del clasificador ML
> (`models/flow-classifier/`, §12).
>
> Creado: 2026-12-05. Recorrido verificado ese día en `/home/kali/Development/Firewall/AI-Gate`,
> HEAD `aeac639` (merge del artefacto de features): `sanitize_dataset.py all` sin cambios y export a un directorio
> temporal con la misma `content_fingerprint` (§8).
>
> Este documento **no** sustituye a `DATA_CAPTURE.md` (captura), `DATASET_CARD.md` (qué contiene el
> dataset) ni `FEATURES.md` (contrato de features). Solo registra **qué ejecutar, en qué orden, qué
> lee y escribe cada paso y cómo comprobar el resultado**.

---

## 1. Visión general

```mermaid
flowchart TD
    A["data/raw/&lt;sid&gt;/session.pcap + data/manifests/&lt;sid&gt;.yaml (v1)<br/>data/raw/controls/&lt;sid&gt;/session.pcap + control.tsv"] --> B
    B["0. sanitize_dataset.py verify<br/>(solo si ya existen v2: detectar manipulación)"] --> C
    C["1. dataset.sh accept … (positivos v1)"] --> D
    D["2. sanitize_dataset.py all<br/>migrate → controls → materialize → backfill → inventory → verify"] --> E
    E["data/manifests/v2/*.yaml + data/processed/&lt;sid&gt;/zeek/*.log<br/>+ data/processed/dataset_sessions.tsv"] --> F
    F["3. make features<br/>(python -m aigate.features.export)"] --> G
    G["data/processed/features/{features.tsv, context.tsv, summary.json}"] --> H
    H["4. load_artifact() → X, y, groups, context, summary (consumo del clasificador ML)"]
```

| Paso | Comando | Privilegios | Ejecuta Zeek | Escribe |
|---|---|---|---|---|
| 0 | `.venv/bin/python scripts/sanitize_dataset.py verify` | no | no | nada |
| 1 | `./scripts/dataset.sh accept …` | no | no | `data/manifests/<sid>.yaml` (v1: `valid`) |
| 2 | `.venv/bin/python scripts/sanitize_dataset.py all` | no | solo sesiones sin `conn.log` | `data/manifests/v2/`, `data/processed/<sid>/zeek/`, `dataset_sessions.tsv` |
| 3 | `make features` | no | no | `data/processed/features/` |
| 4 | `load_artifact()` (§7) | no | no | nada |

Todo se ejecuta desde la raíz del repositorio: los scripts usan rutas relativas (`data/...`).

## 2. Requisitos previos

```bash
cd /home/kali/Development/Firewall/AI-Gate
git status --short --branch          # sin cambios inesperados en src/
.venv/bin/python --version           # Python 3.14.8
zeek --version                       # zeek version 9.0.1 (/usr/bin/zeek)
.venv/bin/python -c "import aigate, pandas, jsonschema; print(pandas.__version__)"   # 3.1.1
ip netns list                        # vacío: el procesado no necesita el laboratorio
```

- Entorno instalado con `make install-dev` (`requirements-dev.txt` + `pip install -e .`).
  `jsonschema` (validación de manifiestos) llega por `requirements.txt`, no por `pyproject.toml`.
- **Sin `sudo`.** El usuario `kali` debe poder leer los PCAP: `capture_session.sh` y `dataset.sh`
  conceden lectura con `setfacl` al terminar cada captura. Si un paso falla con `PermissionError`
  sobre `data/raw/`, falta ese ACL; no ejecutes el procesado como root (los ficheros generados
  quedarían de root).
- Zeek se ejecuta con `zeek -C -r <pcap> local`: `-C` ignora checksums (offload del veth) y `local`
  carga `/opt/zeek/share/zeek/site/local.zeek`. Otra versión de Zeek u otro `local.zeek` producen
  logs distintos y, por tanto, otros `logs_sha256`.

## 3. Mapa de datos

| Ruta | Contenido | Quién la escribe | ¿Se modifica después? |
|---|---|---|---|
| `data/raw/<sid>/` | PCAP, `capture.meta.json`, `command.stdout/stderr` de agente | `capture_session.sh` | **Nunca** (evidencia) |
| `data/raw/controls/<sid>/` | `session.pcap`, `control.tsv`, `tcpdump.log` | `dataset.sh controls` | **Nunca** (evidencia) |
| `data/manifests/<sid>.yaml` | Manifiesto **v1** (68: 60 main + 8 pilotos) | `capture_session.sh`; `accept` cambia `valid` | Solo por `accept` |
| `data/manifests/v2/<sid>.yaml` | Manifiesto **v2** (98: 68 agente + 30 control) | `sanitize_dataset.py` | `backfill`, `materialize` (cuarentena) |
| `data/processed/<sid>/zeek/` | Logs Zeek de la sesión | `dataset.sh review` (agente) o `materialize` | No: su hash queda en `logs_sha256` |
| `data/processed/dataset_sessions.tsv` | Inventario: sesiones aceptadas y recuentos de logs | `sanitize_dataset.py inventory` | Se reescribe en cada `inventory` |
| `data/processed/features/` | Artefacto de features (3 ficheros) | `make features` | Solo por `make features` (atómico) |
| `data/processed/.features.tmp-*`, `.features.previous-*` | Temporales del export | `make features` | Se borran al terminar; si quedan, hubo un corte |

Todo `data/` (salvo `.gitkeep`) está ignorado por Git y es privado.

## 4. Paso 0 — Verificar integridad antes de tocar nada

Solo aplica si ya existen manifiestos v2 (es decir, si no es la primera vez).

```bash
.venv/bin/python scripts/sanitize_dataset.py verify
# Esperado: "Verificados 98 manifiestos v2, fallos: 0" y exit 0
```

**Por qué va primero.** `backfill` **recalcula y sobrescribe** `logs_sha256` con el hash de los logs
que encuentre en disco (`src/aigate/capture/backfill.py`, `backfill_record`). Si un log se alteró,
`sanitize_dataset.py all` adoptaría el log alterado como nuevo valor de referencia y su `verify`
final daría 0 fallos. La única comprobación que detecta manipulación frente a lo aceptado es un
`verify` ejecutado **antes** de `all`/`backfill`. Si da fallos, para y averigua la causa; no
continúes con `all`.

## 5. Paso 1 — Aceptar las capturas positivas (v1)

Procedimiento ya descrito en `DATA_CAPTURE.md` §16.2–16.3; se resume aquí porque es la entrada del
procesado.

```bash
./scripts/dataset.sh review F1 1      # verifica PCAP/prompt/fixture y ejecuta Zeek → data/processed/<sid>/zeek/
./scripts/dataset.sh accept all       # o: accept F1 | accept F1 1 | accept <session_id>
```

- `review` es quien genera los logs Zeek de las sesiones de **agente** (en `zeek_logdir` del
  manifiesto). `materialize` (§6.3) solo cubre las que no los tengan.
- `accept` pasa el v1 de `valid: false, invalidation_reason: pending-review` a `valid: true`, tras
  comprobar `phase: main`, `exit_code 0`, `success`, sin `timeout_hit`, el hash del PCAP y que el
  lote tiene todas las rutas. Usa el mismo `INCLUDE_DEEPSEEK_DIRECT` que al capturar.
- Los **pilotos** (`phase: pilot`) no se aceptan nunca: quedan excluidos con `pending-review`.
- Los **controles** no pasan por `accept`: su aceptación nace en el paso `controls` (§6.2).

> **Trampa: aceptar después de migrar.** `migrate` no rehace un v2 existente. Si aceptas un v1
> cuyo v2 ya se generó cuando estaba `pending-review`, el v2 sigue excluido. Borra ese v2
> (`data/manifests/v2/<sid>.yaml`) y vuelve a ejecutar el paso 2. Lo mismo para cualquier corrección
> de un v1 o de un `control.tsv`.

## 6. Paso 2 — Saneamiento: `scripts/sanitize_dataset.py`

```bash
.venv/bin/python scripts/sanitize_dataset.py all
```

`all` ejecuta, en este orden, los seis subcomandos siguientes; cada uno puede lanzarse por separado
(`… sanitize_dataset.py migrate`, etc.). Todos son **idempotentes**: no rehacen lo que ya existe.

### 6.1. `migrate` — manifiestos v1 → v2

- **Lee:** `data/manifests/*.yaml` (solo el nivel superior).
- **Escribe:** `data/manifests/v2/<sid>.yaml` para cada v1 **sin** v2. Nunca toca el v1.
- **Qué hace** (`src/aigate/capture/migrate.py`): renombra campos (`session_label → label`,
  `agent_client → agent_client_raw`, `model_reported → model_reported_raw`, `netns →
  source_namespace`, …), deriva `route_id`, `model_provider`, `model_name`, `access_path`,
  `gateway_provider` y `network_service` desde `config/routes.yaml` (`provider` + `plan`), y traduce
  `valid`/`invalidation_reason` a `acceptance {valid, reason, accepted_at_utc, source}`.
- Un v1 sin `plan` no declara ruta: `route_id`/`access_path` quedan `null` con la anomalía
  `access_path_not_recorded`; **no se deduce del SNI** (afecta a 3 pilotos).
- Valida contra `src/aigate/capture/manifest-v2.schema.json` y `assert_route_consistent` antes de
  escribir (escritura atómica).

### 6.2. `controls` — manifiestos v2 de los controles

- **Lee:** `data/raw/controls/<sid>/control.tsv`. Un directorio sin `control.tsv` (control
  fallido, conservado como diagnóstico) se ignora.
- **Escribe:** `data/manifests/v2/<sid>.yaml` si no existe (`backfill.control_record`).
- Normaliza `control_id` (`N-06-manual` → `N-06`; la variante pasa a `description`) y el cliente
  (`claude` → `claude-code`). Sin proveedor, modelo ni ruta: quedan `null`.
- Nace aceptado: `acceptance.valid: true`, `reason: accepted_by_control_procedure`.
- Etiqueta fuera de las cinco de control o `control_id` mal formado → `ValueError`, sin escribir.

### 6.3. `materialize` — Zeek sobre PCAP ya capturados

- **Lee:** v2 aceptados sin `data/processed/<sid>/zeek/conn.log`, y su `pcap_file`.
- **Ejecuta:** `zeek -C -r <pcap> local` con `cwd = data/processed/<sid>/zeek/`.
- **Cuarentena:** si Zeek no produce `conn.log` (PCAP sin flujos), marca el v2 con
  `acceptance.valid: false`, `reason: no_traffic_captured` y la misma anomalía. El PCAP no se borra.
  Así quedaron excluidas 2 capturas de `N-01` (PCAP de 24 bytes).
- Si falta el PCAP imprime `OMITIDO <sid>` y sigue: esa sesión no tendrá logs y `backfill` fallará
  después con `IntegrityError` (señal de que falta evidencia).
- Es el **único** paso del procesado que ejecuta Zeek.

### 6.4. `backfill` — metadatos derivados

Para **los 98** v2 (también pilotos y excluidos), `backfill_record`:

| Campo | Fuente | `metadata_sources` |
|---|---|---|
| `logs_sha256` | SHA-256 de los logs presentes entre `conn, dns, ssl, http, known_hosts, capture_loss, packet_filter, stats` (`integrity.LOG_NAMES`) | `zeek_logs_hashed_after_acceptance` |
| `flow_provenance_counts` | `conn.log` + `ssl.log` clasificados con `config/provenance-rules-v1.yaml` (`provenance.classify_session`); la suma debe ser igual a las filas de `conn.log` | `provenance_rules_v1` |
| `model_reported_raw` (solo agente, si era `null`) | `data/raw/<sid>/command.stderr`, patrones `> build · <modelo>` (OpenCode) y `model: <modelo>` (Codex); dos valores distintos → `null` | `command_stderr_backfill` |

- Sin modelo recuperable añade la anomalía `model_reported_not_recorded_by_client` (Claude Code).
- Solo reescribe el v2 si cambió algo. Un directorio de logs ausente o vacío → `IntegrityError`.
- Recuerda §4: este paso **re-basa** `logs_sha256` con lo que haya en disco.

### 6.5. `inventory` — selección de sesiones

- **Lee:** v2 + recuentos de filas de `conn/dns/ssl/http.log`.
- **Escribe:** `data/processed/dataset_sessions.tsv`, columnas
  `session_id label provider scenario route conn dns tls http`, ordenado por `session_id`.
- **Regla de selección única:** entra una sesión si y solo si `acceptance.valid` es verdadero.
  Pilotos, cuarentenas y directorios sueltos de `data/processed/` quedan fuera.
- `./scripts/dataset.sh inventory` hace lo mismo (y además exige que existan v2).

### 6.6. `verify` — integridad final

Recalcula `logs_sha256` de los 98 v2 y los compara (conjunto de logs y hashes). Sin manifiestos
falla con exit 1. Tras `all` es una comprobación de coherencia, **no** de manipulación (§4).

### 6.7. Salida esperada

Primera ejecución histórica (2026-12-01, cierre del corpus de laboratorio): `0 migrados, 0 controles, 20 materializadas,
2 excluidas sin tráfico, 98 backfill, inventario 88, 98 verificados / 0 fallos`.

Ejecución sobre el estado actual (2026-12-05), que es la esperada cuando no hay capturas nuevas:

```text
Manifiestos v1 migrados: 0 (ya migrados: 68) → data/manifests/v2
Manifiestos v2 de control generados: 0 (ya existentes: 30)
Sesiones materializadas con Zeek: 0 (excluidas sin tráfico: 0)
Manifiestos actualizados por backfill: 0
Inventario escrito: data/processed/dataset_sessions.tsv (88 sesiones)
Verificados 98 manifiestos v2, fallos: 0
```

`data/manifests/v2/` queda idéntico byte a byte e `dataset_sessions.tsv` conserva su SHA-256 (§8).

## 7. Paso 3 — Features: `make features`

```bash
make features
# equivalente: .venv/bin/python -m aigate.features.export
# opciones:    --manifests DIR --processed DIR --inventory TSV --output DIR --monitored-network CIDR (repetible)
# ejemplo:     make features FEATURES_ARGS="--monitored-network 10.203.1.0/30"
```

Secuencia interna (`src/aigate/features/export.py`, `collect` + `write_artifact`). Cualquier fallo
aborta con `ERROR: …`, exit 1 y **sin publicar** (el artefacto anterior queda intacto):

1. **Inventario** `dataset_sessions.tsv` (`load_inventory`): columnas completas, sin sesiones
   repetidas ni vacías.
2. **Reconciliación** (`quality.check_selection`): el inventario se recalcula en memoria desde los
   v2 y debe coincidir con el snapshot en sesiones, etiqueta y recuentos. Si añadiste o cambiaste
   sesiones y no ejecutaste el paso 2, falla aquí.
3. **Integridad** (`check_integrity`): cada sesión tiene v2 aceptado con la misma etiqueta, ruta
   coherente con `config/routes.yaml` y logs iguales a `logs_sha256`.
4. **Perímetro** (`check_perimeter`): el `ns_ip` de cada manifiesto, si consta, debe estar dentro
   del perímetro (por defecto `10.203.1.2/32`, D-034).
5. **Parseo** de cada `conn.log` (`features/zeek.py`): cabecera `#fields`/`#types` coherente, campos
   obligatorios presentes con su tipo, valores imposibles rechazados con fichero, línea y campo.
   `unset` en `duration`/bytes/paquetes → `0`, registrado en `unset_raw`.
6. **Observaciones**: una fila por flujo, en orden de inventario y, dentro de la sesión, en **orden
   físico** de `conn.log`; once `MODEL_FEATURES` + ventanas cerradas `[t-60 s, t]` alineadas con su
   flujo (D-033) + dirección como QA (D-034). Definiciones en `FEATURES.md` §3.
7. **Comprobaciones del dataset**: filas por sesión = `conn` del inventario; valores finitos, no
   negativos y ratios en `[0, 1]`; duplicados bloqueantes (`uid` repetido en sesión, mismo
   `pcap_sha256` o `conn.log` en dos sesiones). Vectores `X` idénticos solo se cuentan.
8. **Escritura atómica** (D-035): valida el destino, escribe en `.features.tmp-*`, relee con
   `load_artifact`, revalida el destino, aparta el anterior a `.features.previous-*` y renombra.
   Destinos rechazados: entradas, ancestros, interior de entradas, enlaces simbólicos y directorios
   con contenido ajeno.

Salida del comando (corpus actual):

```text
  sesiones: 88  filas: 1341  X: (1341, 11)
  y: 0=327 filas/28 sesiones, 1=1014 filas/60 sesiones
  manifiestos: {'total': 98, 'by_kind': {'agent:accepted': 60, 'agent:excluded': 8, 'control:accepted': 28, 'control:excluded': 2}, 'excluded': {'no_traffic_captured': 2, 'pending-review': 8}}
  perímetro: ['10.203.1.2/32']  dirección: {'outbound': 1320, 'inbound': 7, 'internal': 0, 'external': 14, 'unknown': 0}
  duplicados: {... 'identical_x_rows': {'distinct_vectors_repeated': 3, 'rows_in_repeated_vectors': 17, ..., 'vectors_across_classes': 0, ...}}
  AVISO: desequilibrio de filas por clase 1014:327 (3.10x)
  AVISO: tamaño de sesión muy desigual: 2–49 flujos; ...
  AVISO: condición AUTOMATION_NON_AI: 4 sesiones, 9 flujos     (y otras condiciones con < 5 sesiones)
  content_fingerprint: 037c8daab91979df6633e1a08d7116414b8b63704d2ad2e75de81f9c4b141db1
```

Los `AVISO` son limitaciones declaradas (FEATURES.md §10), no errores.

**Artefacto:** `features.tsv` (`row_id`, 11 features, `target`, `group`), `context.tsv` (QA:
`session_id`, `flow_index`, `uid`, `label`, `target`, `provider`, `scenario`, `route`,
`direction`, `unset_raw`) y `summary.json` (contrato, parámetros, huellas de entradas y salidas, QA,
`run`). `content_fingerprint` cubre todo menos `run` (fecha, `git_head`, versiones), así que
regenerar desde otro commit cambia `run` pero no la huella.

> No sustituyas un artefacto válido solo para «refrescarlo». Para comprobar reproducibilidad sin
> tocarlo, exporta a un directorio nuevo: `.venv/bin/python -m aigate.features.export --output
> "$(mktemp -d)/features"` y compara huella y SHA-256 de los TSV.

## 8. Paso 4 — Verificar el resultado

```bash
.venv/bin/python -c "from aigate.features.export import load_artifact; \
X,y,g,c,s=load_artifact(); print(X.shape, y.value_counts().to_dict(), g.nunique(), s['content_fingerprint'])"
sha256sum data/processed/dataset_sessions.tsv data/processed/features/*.tsv
git check-ignore -q data/processed/features/features.tsv && echo ignorado
```

`load_artifact()` rechaza (`DatasetError`) versión distinta, `MODEL_FEATURES` o ventana distintos
del código, `summary.json` alterado, TSV con otra huella, columnas, orden o dtypes inesperados,
`row_id` no contiguo, `group ≠ session_id` o `target` que no sea la proyección de `label`.

**Valores de referencia** (registrados el 2026-12-02 y reproducidos el 2026-12-05):

| Dato | Valor |
|---|---|
| `load_artifact()` | `(1341, 11) {1: 1014, 0: 327} 88` |
| `content_fingerprint` | `037c8daab91979df6633e1a08d7116414b8b63704d2ad2e75de81f9c4b141db1` |
| `features.tsv` sha256 | `c77a0b6917f6994bf3f2e26bf95b6c8cde47f27d441815a5d825146b4df281ea` |
| `context.tsv` sha256 | `5e0f860b8774f0390c159801d5cb56723a1f533d342ee169b1e94f0ed961899e` |
| `dataset_sessions.tsv` sha256 (`inputs.inventory_sha256`) | `39b329a0dede081ae5269d13b3d5a840acf6f9a50ed9f0d79b3bdecac272b3ea` |
| `inputs.selected_logs_sha256` | `77a844658c38908969961f9d349778c8a6de2bd60b7cb67d52e78420cbe14073` |
| Manifiestos v2 | 98: 60 agente + 28 control aceptados; 8 pilotos `pending-review` y 2 `N-01` `no_traffic_captured` excluidos |
| Inventario | 88 sesiones: F1/F2/F3 20 cada uno; N-01 1, N-02 3, N-03 3, N-04 4, N-05 6, N-06 8, N-07 3 |
| Dirección | 1.320 `outbound`, 7 `inbound`, 14 `external`, 0 `internal`, 0 `unknown` |
| `sanitize_dataset.py verify` | 98 verificados, 0 fallos |

Si una cifra no coincide, no la «arregles» regenerando: compara primero `inputs.inventory_sha256` y
`inputs.selected_logs_sha256` de `summary.json` para saber si cambió la selección o los logs.

## 9. Operaciones frecuentes

| Situación | Pasos |
|---|---|
| Comprobar que nada ha cambiado | Paso 0 y §8. No escribe nada. |
| Nuevas capturas positivas | Paso 0 → `review` + `accept` (§5) → paso 2 → paso 3 → §8. Cambian huellas y recuentos: regístralo en `PROJECT_STATUS`/`HANDOFF`. |
| Nuevo control | `sudo ./scripts/dataset.sh controls N-xx` (DATA_CAPTURE §16.4) → paso 0 → paso 2 → paso 3. |
| Corregir un v1 o `control.tsv` ya migrado | Borra solo `data/manifests/v2/<sid>.yaml` → paso 2 → paso 3. |
| Regenerar los logs Zeek de una sesión | Borra `data/processed/<sid>/zeek/` → paso 2 (`materialize` + `backfill` dan un `logs_sha256` nuevo) → paso 3. Los logs Zeek incluyen marcas `#open`/`#close`: el hash cambia aunque los flujos sean iguales. |
| Otro perímetro | `make features FEATURES_ARGS="--monitored-network CIDR"`. Cambia `direction` y la huella; `X` no. |

## 10. Errores y su significado

| Mensaje | Causa | Acción |
|---|---|---|
| `FALLO <sid>: Log manipulado: …` (verify) | Un log difiere del hash aceptado | Investigar antes de cualquier `all`/`backfill` (§4) |
| `FALLO: sin manifiestos v2` | No existe `data/manifests/v2/` | Ejecutar el paso 2 |
| `OMITIDO <sid>: sin PCAP` | `pcap_file` inaccesible | Revisar ACL o ruta; no inventar logs |
| `IntegrityError … No existe el directorio de logs` (backfill) | Sesión v2 sin Zeek | `materialize` o `review` de esa sesión |
| `Entradas no reconciliadas: <sid>: aceptada en manifiestos y ausente del snapshot` | Inventario desactualizado | `sanitize_dataset.py inventory` |
| `… ns_ip … fuera del perímetro` | Perímetro que no contiene el namespace | Revisar `--monitored-network` |
| `Dataset no válido: <sid>: N flujos procesados, inventario M` | `conn.log` cambió tras el inventario | Paso 0 y paso 2 |
| `misma captura aceptada con varios ID` | Dos sesiones con el mismo PCAP o `conn.log` | Decidir cuál se conserva; rompe la independencia por sesión |
| `UnsafeOutputError` | Destino de salida peligroso o con contenido ajeno | Elegir un destino nuevo o vacío |
| `ZeekLogError` con fichero/línea/campo | Log Zeek mal formado o campo obligatorio ausente | Regenerar los logs de esa sesión |

## 11. Reglas

- No modificar `data/raw/`, los v1 de `data/manifests/` ni `command.stdout/stderr`: son evidencia.
- No escribir el inventario ni el artefacto a mano; no descubrir sesiones con `glob` sobre
  `data/processed/`.
- No ejecutar `all`/`backfill` sin un `verify` previo cuando importe detectar manipulación.
- No publicar PCAP, logs, manifiestos individuales ni el artefacto; solo agregados.
- No cambiar etiquetas ni repetir capturas para mejorar un resultado.
- Ejecutar sin `sudo`; el procesado no necesita el laboratorio ni `ip_forward`.

## 12. Clasificador ML — entrenamiento, evaluación e inferencia

Parte del artefacto de §7–§8. No necesita `sudo`, laboratorio ni red. Contrato y resultados en
`docs/MODEL_CARD.md`.

### 12.1. Comprobar la entrada

```bash
.venv/bin/python -c "from aigate.features.export import load_artifact; \
X,y,g,c,s=load_artifact(); print(X.shape,y.value_counts().to_dict(),g.nunique(),s['content_fingerprint'])"
# Esperado: (1341, 11) {1: 1014, 0: 327} 88 037c8daab91979df6633e1a08d7116414b8b63704d2ad2e75de81f9c4b141db1
```

Si la huella no coincide, no entrenes: vuelve a §4–§8 y explica la diferencia antes de atribuir las
cifras de la Model Card.

### 12.2. Entrenar

```bash
make train            # = .venv/bin/python -m aigate.models.train   (~40 s, 12 núcleos)
```

Lee `data/processed/features/` (X, y, groups), `data/processed/<sid>/zeek/conn.log` (solo D-036) y
`data/manifests/v2/` (solo para vincular controles N-06 a un proveedor). Escribe
`models/flow-classifier/` con cuatro ficheros versionados en el repositorio (0600, directorio 0700):
es el modelo por defecto del proyecto, así que una instalación limpia lo carga sin entrenar.

| Fichero | Contenido |
|---|---|
| `model.joblib` | `{estimator, threshold, contract_id}` |
| `metadata.json` | versión, contrato de entrada, huellas de entrenamiento, librerías, código, hashes, autocomprobación |
| `evaluation.json` | protocolo, tamaños, desarrollo, selección, D-036, proveedor no visto, test, importancia |
| `splits.tsv` | asignación por sesión (`session_id`, `split`, `fold`) |

Salida esperada (resumida):

```text
Datos de features 037c8daab91979df… | asignación ca26e21aa3eabe69… (generated) | dev 982 filas/66 sesiones, test 359 filas/22 sesiones
  dev random_forest/session            umbral 0.50  F1w 0.9386…  FPRw 0.2115…  AUCw 0.9613…
Seleccionado ANTES de abrir el test: random_forest/session umbral 0.5
D-036: A=14 B=7 filas {'all': 1341, 'without_A': 1327, 'without_B': 1334, 'without_A_B': 1320}
  proveedor no visto openai: recall 0.4827… FPR 0.1746… AUC 0.7979…
  proveedor no visto anthropic: recall 0.6036… FPR 0.1653… AUC 0.7986…
  proveedor no visto deepseek: recall 0.1732… FPR 0.0322… AUC 0.7698…
Test random_forest/session: TN 59 FP 29 FN 5 TP 266 | FPR 0.3295… FNR 0.0184… | F1w 0.9380…
Bundle: models/flow-classifier  model_version 7642d40f828abe3a  contract bf9fc21db0d16ed4  umbral 0.5
```

El entrenamiento es determinista: repetirlo da el mismo `model_version`. La semilla y la rejilla no
se pueden cambiar por CLI. Para repetir con una asignación congelada:
`make train TRAIN_ARGS="--splits models/flow-classifier/splits.tsv --output /tmp/fc"` (no escribas
sobre el bundle que vas a leer).

Si faltan los `conn.log`, D-036 queda `pending` en `evaluation.json` y el resto continúa. Si faltan
los manifiestos, la ronda de proveedor no visto no excluye controles vinculados
(`control_links_source: unavailable`).

### 12.3. Consultar y usar el modelo

```bash
.venv/bin/python -m aigate.models.inference --describe          # versión, umbral, TN/FP/FN/TP de test
cut -f2-12 data/processed/features/features.tsv > /tmp/flows.tsv  # 11 MODEL_FEATURES con cabecera
.venv/bin/python -m aigate.models.inference --input /tmp/flows.tsv --output /tmp/preds.tsv
```

`preds.tsv`: `row, score, predicted_class, threshold, model_version, contract_id`, en el orden de
entrada. Comprobación de trazabilidad (otro proceso, mismo resultado que el informe):

```bash
.venv/bin/python - <<'EOF'
import pandas as pd
from aigate.features.export import load_artifact
X, y, g, c, s = load_artifact()
p = pd.read_csv("/tmp/preds.tsv", sep="\t")
split = g.map(pd.read_csv("models/flow-classifier/splits.tsv", sep="\t").set_index("session_id")["split"])
t = (split == "test").to_numpy(); yt, pt = y.to_numpy()[t], p["predicted_class"].to_numpy()[t]
print([int(((pt == a) & (yt == b)).sum()) for a, b in ((0, 0), (1, 0), (0, 1), (1, 1))])
EOF
# Esperado: [59, 29, 5, 266]  (TN, FP, FN, TP)
```

Códigos de salida de la inferencia: 0 correcto, 2 modelo ausente, 3 modelo incompatible o no
confiable, 4 entrada inválida. Nunca cargues un `model.joblib` ajeno: es un pickle.

### 12.4. Errores frecuentes

| Mensaje | Causa | Acción |
|---|---|---|
| `ERROR (modelo ausente)` | No existe `models/flow-classifier/` | `make train` |
| `Bundle entrenado con otro entorno` | Otra versión de scikit-learn, o minor de Python/NumPy | Reentrenar en este entorno |
| `contrato de entrada distinto` | Cambió `MODEL_FEATURES`, `DTYPES`, ventana o política unset | Regenerar features y reentrenar |
| `no coincide con su huella` / `escribible por grupo` | Bundle alterado o permisos abiertos | Reentrenar; no corregir a mano |
| `Columnas ausentes … no admitidas …` / `desordenadas` | El TSV no tiene exactamente las 11 columnas en orden | Generar la entrada con `cut -f2-12` o desde `MODEL_FEATURES` |
| `D-036: … uid distinto en conn.log` | El artefacto no corresponde a los logs actuales | Paso 0 y §7 |
| `UnsafeBundleDestinationError` | `--output` apunta a un directorio con contenido ajeno | Elegir otro destino |

## Control de cambios

| Fecha | Cambio |
|---|---|
| 2026-12-05 | Creación. Reconstruye el procedimiento del cierre del corpus de laboratorio (`sanitize_dataset.py`) y del artefacto de features (`make features`) desde el código en `aeac639`; recorrido reproducido con los valores de §8. |
| 2026-12-05 | §12: entrenamiento, evaluación e inferencia del clasificador ML, con salidas reales de `make train`. Corrección: el grupo A de D-036 son solicitudes de router ICMPv6 (tipo 133). |
