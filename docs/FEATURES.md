# FEATURES — AIGate

> Contrato de las variables del clasificador. La fuente ejecutable es
> `src/aigate/features/schema.py`; este documento la explica. Si discrepan, manda el código y
> el documento se corrige.

---

## 1. Frontera del contrato

```text
Zeek raw  →  representación interna  →  derivación de features  →  MODEL_FEATURES  →  X
```

- **Allowlist, no denylist.** `X` se construye con `MODEL_FEATURES` en ese orden exacto. Una columna
  nueva en un log de Zeek no entra al modelo por existir.
- **Prohibido** `dataframe.drop(...)` como selector: elimina lo que alguien recordó eliminar, no lo
  que el contrato permite.
- La aserción central de los tests es `tuple(X.columns) == MODEL_FEATURES`, acompañada de
  `set(X.columns).isdisjoint(FORBIDDEN_MODEL_FIELDS)`.

## 2. Unidad de aprendizaje

Un flujo de `conn.log` más sus agregados retrospectivos. `session_id` **no** entra en `X`: viaja
únicamente en `groups`, para que ninguna sesión se divida entre entrenamiento y test.

```python
X, y, groups = build_dataset(load_inventory("data/processed/dataset_sessions.tsv"))
# o, desde el artefacto materializado y verificado (§9):
X, y, groups, context, summary = load_artifact("data/processed/features")
```

Orden de filas: inventario (`session_id` ascendente) y, dentro de cada sesión, **orden físico de
`conn.log`**. Ese orden no es cronológico (§3.2), pero cada fila lleva sus propias ventanas.

---

## 3. Las once features

| # | Feature | dtype | Log origen | Campos raw | Agregación | Null | Div/0 | Leakage | En `X` |
|---:|---|---|---|---|---|---|---|---|---|
| 1 | `duration` | float64 | `conn.log` | `duration` | por flujo | `unset → 0.0` | no aplica | bajo | sí |
| 2 | `orig_pkts` | int64 | `conn.log` | `orig_pkts` | por flujo | `unset → 0` | no aplica | bajo | sí |
| 3 | `resp_pkts` | int64 | `conn.log` | `resp_pkts` | por flujo | `unset → 0` | no aplica | bajo | sí |
| 4 | `orig_bytes` | int64 | `conn.log` | `orig_bytes` | por flujo | `unset → 0` | no aplica | bajo | sí |
| 5 | `resp_bytes` | int64 | `conn.log` | `resp_bytes` | por flujo | `unset → 0` | no aplica | bajo | sí |
| 6 | `bytes_ratio` | float64 | `conn.log` | `orig_bytes`, `resp_bytes` | por flujo | `unset → 0` | total 0 → `0.0` | bajo | sí |
| 7 | `packets_ratio` | float64 | `conn.log` | `orig_pkts`, `resp_pkts` | por flujo | `unset → 0` | total 0 → `0.0` | bajo | sí |
| 8 | `packets_per_second` | float64 | `conn.log` | `orig_pkts`, `resp_pkts`, `duration` | por flujo | `unset → 0` | `duration 0 → 0.0` | bajo | sí |
| 9 | `flows_per_60s` | int64 | `conn.log` | `ts` | ventana `[t-60 s, t]` | `ts` obligatorio | no aplica | medio | sí |
| 10 | `unique_destinations_60s` | int64 | `conn.log` | `ts`, `id.resp_h` | ventana `[t-60 s, t]` | `ts` obligatorio | no aplica | medio | sí |
| 11 | `unique_ports_60s` | int64 | `conn.log` | `ts`, `id.resp_p` | ventana `[t-60 s, t]` | `ts` obligatorio | no aplica | medio | sí |

### 3.1. Definiciones, fórmulas y límites

**Roles.** «orig» es el **originador** de Zeek (quien inició la conexión) y «resp» el
**respondedor**. No son «subida» y «bajada» universales: en un flujo `inbound` el originador está
fuera del perímetro. La orientación respecto al perímetro es un metadato aparte (§8.2).

**1. `duration`** — duración del flujo en segundos según Zeek. Fórmula: `conn.duration`. Un flujo
sin cierre tiene `duration` unset y se trata como `0.0`, lo que subestima su intensidad. El unset
queda registrado en `context.tsv` (`unset_raw`) y contado en `summary.json`.

**2. `orig_pkts`** — paquetes IP enviados por el originador. No distingue retransmisiones.

**3. `resp_pkts`** — paquetes IP enviados por el respondedor. Un flujo sin respuesta queda a cero.

**4. `orig_bytes`** — bytes de **carga útil** enviados por el originador según Zeek: en TCP se
derivan de los números de secuencia, en UDP es la carga del datagrama. **No** son bytes IP (esos
son `orig_ip_bytes`, fuera del contrato) y no incluyen cabeceras. Con pérdida de captura en TCP
pueden sobreestimarse (`missed_bytes`). TLS cifra la carga: mide volumen, no contenido.

**5. `resp_bytes`** — lo mismo para el respondedor.

**6. `bytes_ratio`** — `orig_bytes / (orig_bytes + resp_bytes)` si el total es mayor que cero; si no,
`0.0`. Rango `[0, 1]`. Sesga hacia 0 cuando Zeek no cuenta bytes.

**7. `packets_ratio`** — `orig_pkts / (orig_pkts + resp_pkts)` con la misma regla. Los flujos
unidireccionales se saturan en `1.0`.

**8. `packets_per_second`** — `(orig_pkts + resp_pkts) / duration` si `duration > 0`; si no, `0.0`.
Los flujos muy cortos producen valores extremos. **No se recortan**: el export del artefacto los audita
(`summary.json` → `packets_per_second_audit`) y deja el tratamiento (escala, log, robustez) al clasificador ML.
Corpus actual: p50 ≈ 114, p99 ≈ 18 918, máx ≈ 90 909; 73 flujos duran menos de 1 ms.

**9. `flows_per_60s`** — número de flujos de la sesión con `ts` en `[t-60 s, t]`, incluido el actual.
Solo ve una sesión: no mide concurrencia entre sesiones.

**10. `unique_destinations_60s`** — cardinalidad de `id.resp_h` en la ventana. Usa la IP para contar,
pero **la IP no entra en `X`**: lo que entra es el recuento agregado.

**11. `unique_ports_60s`** — cardinalidad de `id.resp_p` en la ventana. La mayoría del tráfico usa
443, así que la señal se satura con facilidad.

### 3.2. Ventanas: semántica exacta y alineación

- **Intervalo cerrado `[t-60 s, t]`** sobre `ts` (inicio del flujo) de la **misma sesión**,
  comparado en microsegundos enteros. Un flujo con `ts = t-60 s` exacto entra; uno 1 µs antes, no.
- **Empates.** Los flujos con el mismo `ts` se cuentan mutuamente: todos están en `t`. Así el
  resultado no depende del orden de entrada.
- **Alineación.** La salida `i` de `retrospective_counts` corresponde a la fila `i` de la entrada.
  Zeek escribe `conn.log` al **cerrar** cada flujo, así que el orden físico no es el de `ts`.
  Hasta la corrección de alineación las ventanas se calculaban ordenadas por `ts` y se emparejaban con el orden físico:
  cada fila recibía las ventanas de otro flujo.
- **Garantía de no-futuro.** Un flujo con `ts` estrictamente posterior nunca cambia las ventanas
  de uno anterior. Lo comprueban `test_no_future_leakage_when_rows_are_appended` y
  `test_strictly_later_traffic_never_changes_earlier_rows`.
- `WINDOW_SECONDS = 60` y el artefacto registra `window_seconds`: `load_artifact` rechaza un
  artefacto con otra ventana.

**Esto no permite decidir en el primer paquete.** La fila de un flujo usa su `duration`, sus bytes
y sus paquetes, que solo se conocen cuando el flujo **termina** (o cuando Zeek lo da por expirado).
Las ventanas no ven el futuro respecto a `ts`, pero la fila completa existe solo al cierre del flujo.
El clasificador ML clasifica flujos terminados, no conexiones en curso. Un modo en línea necesitaría
features parciales distintas, y eso queda fuera de este contrato.

**Ejemplo de tres flujos (la corrección en miniatura).** Una sesión cuyo `conn.log` contiene, en
orden físico de cierre:

| orden físico | `uid` | `ts` | `duration` |
|---:|---|---:|---:|
| 0 | C170 | 170 | 7.0 |
| 1 | C100 | 100 | 1.0 |
| 2 | C130 | 130 | 3.0 |

Correcto: C100 → `flows_per_60s = 1` (solo él); C130 → 2 (100 y 130); C170 → 2 (130 y 170; el de
100 queda a 70 s). Antes de la corrección, las ventanas en orden de `ts` (`[1, 2, 2]`) se pegaban al orden
físico: C170 recibía 1 y C100 recibía 2, combinando la `duration` de un flujo con la ventana de
otro. Lo fija `tests/unit/test_alignment.py`.

**Impacto medido en el corpus real:** 83 de 88 sesiones tienen `conn.log` no ordenado por `ts`, 7
tienen empates de `ts`. Cambian las ventanas de **1 193 de 1 341 filas** (1 190 en
`flows_per_60s`, 560 en `unique_destinations_60s`, 389 en `unique_ports_60s`): 1 193 por la
desalineación, y 7 de ellas además por la semántica de empates. Las ocho features directas no
cambian. `X` sigue siendo `(1341, 11)` e `y`, `groups` idénticos.

---

## 4. Campos transitorios

Estos campos se usan para unir, orientar, agregar o contar, y **nunca** llegan a `X`:

```text
ts   uid   id.orig_h   id.resp_h   id.orig_p   id.resp_p
```

## 5. Campos prohibidos

`FORBIDDEN_MODEL_FIELDS` incluye, como mínimo:

- sesión y procedencia: `session_id`, `capture_id`, `label`, `scenario*`, `control_id`, `route_id`,
  `flow_provenance_counts`, `labelling_rules_version`;
- identidad del modelo y del cliente: `model_provider`, `model_name`, `model_reported_raw`,
  `model_requested`, `agent_client`, `access_path`, `gateway_provider`, `network_service`;
- red observable: IPs, puertos, `domain`, `query`, `server_name`, `sni`, `host`;
- tiempo absoluto: `ts`, timestamps de sesión.

Un destino conocido identifica al agente: usarlo como predictor convierte el clasificador en una
consulta a la tabla de hosts, no en un detector.

## 6. Indicadores de logs

`has_dns`, `has_http` y `has_ssl` existen para QA, EDA y diagnóstico. **No** forman parte de
`MODEL_FEATURES`. Distinguen dos cosas que parecen iguales en los datos:

- **cero eventos observados**: el log existe y no hay filas de ese tipo;
- **log no procesado**: el fichero no existe, y eso lo detecta la verificación de integridad
  (`logs_sha256`), no el lector de features.

## 7. Target

```python
TARGET_BY_LABEL = {
    "AGENT_ASSOCIATED_SESSION": 1,
    "NON_AGENT_REFERENCE_SESSION": 0,
    "AUTOMATION_NON_AI": 0,
    "HUMAN_REFERENCE": 0,
    "BACKGROUND_NOISE": 0,
    "CLIENT_RUNTIME_IDLE": 0,
}
```

La etiqueta original se conserva intacta para el análisis por condición. Una etiqueta desconocida
lanza `DatasetError`: no se convierte en negativa por descuido.

## 8. Validación de entradas

### 8.1. Parser de Zeek

- Cabecera obligatoria: `#separator`, `#fields` y `#types` coherentes; nombres de campo únicos y
  no vacíos. Las columnas **extra** se aceptan y se ignoran (la allowlist decide).
- **Campo ausente ≠ valor unset.** Si falta en `#fields` un campo imprescindible de `conn.log`
  (`ts`, `uid`, `id.*`, `duration`, bytes, paquetes) o su tipo no es el esperado, el log se
  rechaza. Un valor `-` (unset) en un campo presente se convierte en `None` y, para
  `duration`/bytes/paquetes, en `0` con registro en `unset_raw`.
- Valores imposibles rechazados con fichero, línea y campo: `time`/`interval` no finitos, `count`
  negativo o no entero, `bool` distinto de `T`/`F`, `duration` negativa, `ts` unset.
- Corpus actual: 887/887 logs parsean; unset → 0 en 55 `duration`, 55 `orig_bytes`, 55
  `resp_bytes`, 0 paquetes.

### 8.2. Dirección (metadato de QA, nunca en `X`)

`classify_direction(orig_h, resp_h, perimeter)` → `outbound`, `inbound`, `internal`, `external` o
`unknown` respecto a un **perímetro explícito** (CIDR IPv4 y/o IPv6). Por defecto `10.203.1.2/32`,
el `ns_ip` del namespace del agente, capturado en `veth-h-s01`. Con `10.203.1.0/30` (todo el enlace)
los flujos al fixture `10.203.1.1` pasan a `internal`. Cambiarlo:
`make features FEATURES_ARGS="--monitored-network 10.203.1.0/30"`. El artefacto rechaza un `ns_ip` de
manifiesto fuera del perímetro.

Perímetro aprobado en D-034. Corpus actual (perímetro por defecto): 1 320 `outbound`, 7 `inbound` (ICMP tipo 3 del host al
namespace, en `HUMAN_REFERENCE`), 14 `external` (solicitudes de router ICMPv6 tipo 133 de link-local a
multicast, en 2 sesiones de agente y 12 de control; D-040), 0 `internal`, 0 `unknown`. Esos 21 flujos
de enlace **siguen en `X`** (D-036); la sensibilidad del clasificador ML no mostró efecto apreciable (D-038).

### 8.3. Duplicados: cuatro tipos distintos

| Tipo | Detección | Tratamiento | Corpus |
|---|---|---|---|
| Sesión repetida | `session_id` repetido en inventario o manifiestos | bloquea | 0 |
| Flujo de entrada duplicado | `uid` repetido dentro de una sesión | bloquea | 0 |
| Misma captura con otro ID | `pcap_sha256` o hash de `conn.log` compartido entre sesiones | bloquea | 0 |
| Filas `X` idénticas | mismo vector de 11 features | **solo se cuenta**: es legítimo | 3 vectores, 17 filas, 0 entre clases |

### 8.4. Reconciliación e integridad

Antes de construir `X`, `aigate.features.export` comprueba:

1. que el snapshot `dataset_sessions.tsv` coincide con la selección derivada de nuevo desde los
   manifiestos v2 (`build_inventory`), en sesiones, etiqueta y recuentos;
2. que cada sesión tiene un manifiesto aceptado con la misma etiqueta y una ruta coherente;
3. que los logs coinciden con `logs_sha256` (`verify_logs`);
4. que el número de filas de `conn.log` coincide con el inventario.

Cualquier discrepancia aborta sin publicar. Además, `sanitize_dataset.py verify` ahora falla si no
encuentra ningún manifiesto, en vez de dar por buena una verificación vacía.

## 9. Artefacto materializado

```bash
make features                                     # → data/processed/features/
python -m aigate.features.export --help
```

| Fichero | Contenido |
|---|---|
| `features.tsv` | `row_id`, las 11 `MODEL_FEATURES`, `target`, `group` (= `session_id`) |
| `context.tsv` | `row_id`, `session_id`, `flow_index`, `uid`, `label`, `target`, `provider`, `scenario`, `route`, `direction`, `unset_raw`. Solo QA, nunca predictores |
| `summary.json` | versión de artefacto, esquema, parámetros (ventana, perímetro, orden, política unset), huellas de entradas (inventario y `logs_sha256` seleccionados) y salidas, QA descriptiva, duplicados, avisos y limitaciones; `run` con fecha y versión de código |

- **Privado.** Vive bajo `data/processed/`, ignorado por Git (`git check-ignore` lo confirma). La
  consola solo muestra agregados.
- **Lectura tipada.** `load_artifact()` verifica versión, `MODEL_FEATURES`, ventana, huellas
  sha256, columnas y orden, dtypes de `DTYPES`, `row_id` contiguo y común, `group = session_id` y
  `target = TARGET_BY_LABEL[label]`. Cualquier alteración lanza `DatasetError`.
- **Reproducible.** `content_fingerprint` cubre todo menos `run`. Dos ejecuciones sobre las mismas
  entradas dan ficheros TSV idénticos byte a byte y la misma huella.
- **Relectura exacta.** `X`, `y` y `groups` releídos son idénticos bit a bit a los construidos en
  memoria (`assert_frame_equal(..., check_exact=True)`, incluido `1/6`), con pandas 3.1.1 y su lector
  por defecto.
- **Atómico.** Se escribe en un directorio temporal hermano, se relee, y solo entonces sustituye al
  anterior por renombrado. Si algo falla, el artefacto anterior queda intacto.
- **Destinos protegidos (D-035).** Antes de mover o borrar nada se valida el destino sobre rutas
  resueltas. Se admite un destino nuevo, un directorio vacío o un artefacto propio reconocido
  (exactamente los tres ficheros y `content_fingerprint` coherente). Se rechazan los directorios de
  entrada (manifiestos, sesiones), el inventario, `data/processed` y cualquier ancestro, el interior
  de una entrada, un destino que sea enlace simbólico y un directorio con contenido ajeno. El
  anterior se aparta a un respaldo nuevo propio (`.features.previous-*`); un respaldo preexistente
  nunca se borra ni se reutiliza.
- **No se lee a sí mismo.** La selección sale del inventario, no de listar `data/processed/`.

## 10. Limitaciones visibles (no corregidas en el artefacto de features)

- **Desequilibrio**: 1 014 filas positivas frente a 327 negativas (3,1×); 60 sesiones frente a 28.
- **Tamaño de sesión**: de 2 a 49 flujos (mediana 10,5). Sin ponderar, una sesión grande pesa más.
- **Condiciones con menos de 5 sesiones**: `AUTOMATION_NON_AI` (4), `BACKGROUND_NOISE` (4), N-01 (1),
  N-02 (3), N-03 (3), N-04 (4), N-07 (3). Las métricas por condición tendrán varianza alta.
- **Flujos de enlace** (ICMPv6 RS, ICMP inalcanzable) dentro de `X` (§8.2, D-036, D-038).
- **Procedencia**: 677 de 1 341 flujos son `UNKNOWN_IN_SESSION` (dato de manifiestos, no de `X`).
- `duration`/bytes a 0 por unset en 55 flujos: no se distinguen de un 0 real dentro de `X`.

Todo esto se repite en `summary.json` y se decide en el clasificador ML (pesos, agregación, métricas por condición).

## 11. Estado actual del pipeline

| Elemento | Estado |
|---|---|
| `features/schema.py` | `MODEL_FEATURES`, `FORBIDDEN_MODEL_FIELDS`, `DTYPES`, definiciones |
| `features/zeek.py` | Lector endurecido con `#fields`/`#types`, `require_fields`, `ZeekLogError` |
| `features/windows.py` | Ventanas cerradas de 60 s alineadas con el orden de entrada |
| `features/direction.py` | `Perimeter` y `classify_direction` (QA) |
| `features/dataset.py` | `load_inventory()`, `build_frame()`, `build_dataset()` → `X`, `y`, `groups` |
| `features/quality.py` | Reconciliación, integridad, duplicados, rangos y QA descriptiva |
| `features/export.py` | `make features`, artefacto atómico y `load_artifact()` |
| Escalado, splits, modelos | **No iniciados aquí**: pertenecen al clasificador ML |
