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
```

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

**1. `duration`** — duración del flujo en segundos según Zeek. Fórmula: `conn.duration`. Un flujo
sin cierre tiene duración nula y se trata como `0.0`, lo que subestima su intensidad.

**2. `orig_pkts`** — paquetes enviados por el origen. No distingue retransmisiones.

**3. `resp_pkts`** — paquetes enviados por el destino. Un flujo sin respuesta queda a cero.

**4. `orig_bytes`** — bytes de subida. TLS cifra la carga: mide volumen, no contenido.

**5. `resp_bytes`** — bytes de bajada, con la misma limitación.

**6. `bytes_ratio`** — `orig_bytes / (orig_bytes + resp_bytes)` si el total es mayor que cero; si no,
`0.0`. Rango `[0, 1]`. Sesga hacia 0 cuando Zeek no cuenta bytes.

**7. `packets_ratio`** — `orig_pkts / (orig_pkts + resp_pkts)` con la misma regla. Los flujos
unidireccionales se saturan en `1.0`.

**8. `packets_per_second`** — `(orig_pkts + resp_pkts) / duration` si `duration > 0`; si no, `0.0`.
Los flujos muy cortos producen valores extremos.

**9. `flows_per_60s`** — número de flujos de la sesión con `ts` en `[t-60 s, t]`, incluido el actual.
Solo ve una sesión: no mide concurrencia entre sesiones.

**10. `unique_destinations_60s`** — cardinalidad de `id.resp_h` en la ventana. Usa la IP para contar,
pero **la IP no entra en `X`**: lo que entra es el recuento agregado.

**11. `unique_ports_60s`** — cardinalidad de `id.resp_p` en la ventana. La mayoría del tráfico usa
443, así que la señal se satura con facilidad.

### 3.2. Garantía de no-futuro

Las tres ventanas miran solo `[t-60 s, t]`. El test
`test_no_future_leakage_when_rows_are_appended` calcula las features de los flujos de una sesión,
añade tráfico posterior y comprueba que las features anteriores son idénticas.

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

## 8. Estado actual del pipeline

| Elemento | Estado |
|---|---|
| `features/schema.py` | `MODEL_FEATURES`, `FORBIDDEN_MODEL_FIELDS`, `DTYPES`, definiciones |
| `features/zeek.py` | Lector de `conn.log`, `dns.log`, `ssl.log`, `http.log` con `#fields`/`#types` |
| `features/windows.py` | Ventanas retrospectivas de 60 s |
| `features/dataset.py` | `load_inventory()` y `build_dataset()` → `X`, `y`, `groups` |
| Entrenamiento | **No iniciado**: pertenece a la Entrega 5 |
