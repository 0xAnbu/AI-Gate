# PROJECT STATUS — AIGate

> Estado real del repositorio tras el cierre correctivo de la Entrega 3.
>
> Verificación: 2026-12-01
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`
> Rama: `entrega-3-recogida-de-datos`, HEAD `0de833b feat data capture` más el trabajo de cierre
> correctivo **sin commitear** (el commit lo hace el usuario).
> `main`: `3ae9f4f Merge PR: entrega-2-entorno-y-estructura`. PR **#2 «Entrega 3»** abierto.

---

## 1. Auditoría inicial (§6 del prompt de ejecución final)

```text
BRANCH:              entrega-3-recogida-de-datos
HEAD:                0de833b feat data capture
WORKTREE:            limpio al empezar; el cierre correctivo añade 3 modificados y 25 nuevos
MANIFEST_VERSION(S): solo 1 al empezar (0 ficheros con schema_version) → ahora 52 v2
AGENT_SESSIONS:      44 manifiestos (36 matriz principal + 8 pilotos)
CONTROL_SESSIONS:    8, registrados solo en control.tsv al empezar
PILOT_SESSIONS:      8 procesados, 4 con PCAP
INVENTORY_SESSIONS:  44 (36 agente + 8 control)
CONN_ROWS:           920 en las 52 sesiones procesadas; 727 en las 44 del inventario
```

**Problemas confirmados al empezar**

| # | Problema | Evidencia |
|---|---|---|
| 1 | Los controles no tenían manifiesto y el esquema v1 no podía representarlos | `phase` enum `design\|pilot\|main`; `agent_provider` y `scenario_family` cerrados |
| 2 | `flow_provenance_counts` vacío en los 44 manifiestos | `_write_capture_manifest.py` lo escribía como constante |
| 3 | `logs_sha256` nulo en los 44 | Se escribía antes de que Zeek generara los logs |
| 4 | `model_reported` nulo en los 36 positivos | `dataset.sh` nunca pasaba `--model-reported` |
| 5 | Aceptación con `str.replace` sobre YAML | `_dataset_review.py:102-103` |
| 6 | `inventory()` ejecutaba Zeek y escribía logs | `_dataset_review.py:188` |
| 7 | `features/` y `config/` vacíos | Solo `__init__.py` |

**Discrepancias documentales corregidas:** `DATA_CAPTURE.md` afirmaba «3.2 en curso» y «pendiente la
recogida de controles»; la comparativa §3.3 conservaba `0.170.0` / `2.1.327` y una fila duplicada de
Node.js; `HANDOFF.md` daba por inexistente `DATASET_CARD.md`.

## 2. Estado de las entregas

| Entrega | Estado |
|---|---|
| 1 — Diseño y planificación | Completada (sin artefactos en `docs/`; contexto en `MASTER-PROMPT.md`) |
| 2 — Entorno y estructura | **Completada**, integrada en `3ae9f4f` |
| 3 — Dataset y exploración | **Saneada y cerrada** salvo la muestra externa: 44 sesiones aceptadas, manifiesto v2, procedencia exhaustiva e integridad verificada |
| 3.3 — Muestra externa ISCXVPN2016 | **Pendiente de decisión**; no se incorpora hasta validar el pipeline con datos propios |
| 4 — Feature engineering | **Infraestructura lista**, sin entrenamiento: contrato, parser, ventanas, loader y tests |
| 5 — Entrenamiento y evaluación | Pendiente |
| 6–10 | Pendientes |

## 3. Estado por componente

### 3.1. Captura y contrato de datos

| Componente | Estado | Evidencia |
|---|---|---|
| `config/routes.yaml` | Nuevo | Cuatro rutas con nombres canónicos; ninguna cadena duplicada en scripts |
| `src/aigate/capture/routes.py` | Nuevo | Carga, valida y traduce v1→ruta; `assert_route_consistent` |
| `src/aigate/capture/manifest-v2.schema.json` | Nuevo | Contrato único agent/control/pilot/main; `null` permitido en campos ausentes |
| `src/aigate/capture/migrate.py` | Nuevo | v1→v2 determinista, idempotente y no destructiva |
| `src/aigate/capture/backfill.py` | Nuevo | `logs_sha256`, `flow_provenance_counts` y `model_reported_raw` con fuente registrada |
| `src/aigate/capture/provenance.py` + `config/provenance-rules-v1.yaml` | Nuevos | Seis categorías, cobertura exhaustiva, sin atribución de proceso inventada |
| `src/aigate/capture/integrity.py` | Nuevo | Hash y verificación de logs con detección de manipulación |
| `src/aigate/capture/inventory.py` | Nuevo | Construcción de inventario de solo lectura |
| `src/aigate/capture/manifest.py` + `manifest-v1.schema.json` | Congelados | v1 sigue legible y validable; los ficheros originales no se tocan |
| `scripts/sanitize_dataset.py` | Nuevo | `migrate`, `controls`, `backfill`, `inventory`, `verify`, `all` |
| `scripts/_dataset_review.py` | Refactorizado | Aceptación estructurada y atómica; inventario sin ejecutar Zeek |

### 3.2. Features

| Componente | Estado |
|---|---|
| `docs/FEATURES.md` | Nuevo: once features con los trece atributos por fila |
| `features/schema.py` | `MODEL_FEATURES`, `FORBIDDEN_MODEL_FIELDS`, `DTYPES`, definiciones |
| `features/zeek.py` | Lector con `#fields`/`#types`, `unset`/`empty` y tipado |
| `features/windows.py` | Ventanas retrospectivas `[t-60 s, t]` |
| `features/dataset.py` | `load_inventory()`, `session_observations()`, `build_dataset()` → `X`, `y`, `groups` |
| `models/`, `policy/`, `enforcement/` | Sin implementación (entregas 5–8) |

### 3.3. Datos

| Componente | Estado |
|---|---|
| `data/manifests/` (v1) | 44 ficheros originales intactos |
| `data/manifests/v2/` | 52 manifiestos: 36 matriz principal, 8 pilotos, 8 controles |
| `data/processed/dataset_sessions.tsv` | 44 sesiones, 727 flujos `conn` |
| `data/processed/<session>/zeek/` | 52 directorios con logs; hashes verificados |
| `data/external/` | Vacío: ISCXVPN2016 no incorporado |
| `data/raw/` | 40 capturas propias + 8 controles; sin modificar |

## 4. Validaciones ejecutadas

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff correcto, formato correcto, **107 passed** |
| `ruff check src tests scripts fixtures` | `All checks passed!` |
| `python scripts/sanitize_dataset.py all` | 44 migrados, 8 controles, 52 backfilled, inventario 44, `verify` 0 fallos |
| `build_dataset(load_inventory())` | `X` (727, 11), `y` 636/91, 44 grupos, columnas idénticas a `MODEL_FEATURES` |
| Procedencia agregada (52 sesiones) | 343 `PROVIDER_API`, 48 `PROVIDER_AUX`, 18 `TOOL_LOCAL`, 511 `UNKNOWN_IN_SESSION`, suma 920 = filas `conn` |
| `logs_sha256` | 52 de 52 presentes; manipulación de un byte detectada por test |
| `model_reported_raw` | 30 de 44 recuperados de `command.stderr`; 14 con anomalía declarada |
| Evidencia histórica | `data/manifests/*.yaml`, `data/raw/`, `command.stdout/stderr` sin modificar |

## 5. Problemas conocidos

| # | Problema | Impacto | Estado |
|---|---|---|---|
| 1 | 36 sesiones positivas frente a 8 negativas; dos condiciones con 1 sesión y 2 flujos | El test agrupado tiene pocas sesiones negativas | Documentado; ampliación pendiente de intervención humana |
| 2 | 511 de 920 flujos `UNKNOWN_IN_SESSION` | La procedencia es de grano grueso | Consecuencia de no inventar atribución; documentado |
| 3 | Claude Code no imprime su modelo | 12 sesiones sin `model_reported_raw` | Anomalía `model_reported_not_recorded_by_client` |
| 4 | Cuatro pilotos sin PCAP | No son reproducibles | Marcados como artefacto histórico y excluidos |
| 5 | ISCXVPN2016 no descargado | Falta la referencia externa no-agente | Decisión del usuario pendiente |
| 6 | `config/` solo contiene rutas y reglas de procedencia | El gateway no está configurado | Entrega 6 |
| 7 | Trabajo de cierre correctivo sin commitear | 3 modificados y 25 nuevos fuera de Git | Commit del usuario |
| 8 | Códigos de salida anómalos en pilotos (`143`, `1`, `130`) e `idle_timeout` | Pilotos excluidos | Registrados en `anomalies`, no ocultados |

## 6. Estado de las decisiones

D-001…D-030 en `docs/DECISIONS.md`. Nuevas en este cierre: D-022 manifiesto v2, D-023 identidad de
modelo frente a servicio de red, D-024 ruta dual de DeepSeek, D-025 frontera de features, D-026 unidad
de aprendizaje, D-027 independencia por sesión, D-028 procedencia no predictiva, D-029 inventario como
único punto de entrada, D-030 controles por sesiones nuevas.

Pendientes de aprobación: ampliación de controles, peso por sesión en la Entrega 5, ISCXVPN2016 y
`agent_client` estructurado en controles re-capturados.

## 7. Criterios DONE

| Criterio | Estado |
|---|---|
| Dataset: manifiestos coherentes, controles representados, inventario único, pilotos excluidos, evidencia intacta | **Cumplido** |
| Model metadata: nombres canónicos y ruta dual de DeepSeek | **Cumplido**, con raw separado y 14 sesiones marcadas |
| Integrity: hashes de PCAP y de logs, detección de manipulación | **Cumplido** |
| Provenance: reglas versionadas, cobertura exhaustiva, `UNKNOWN` cuando falta evidencia, exclusión de `X` | **Cumplido** |
| Features: `FEATURES.md`, esquema ejecutable, parser, ventanas, loader, `X`/`y`/`groups`, tests | **Cumplido** |
| Independencia experimental: `groups = session_id` sin fuga entre sesiones | **Cumplido** |
| Controles suficientes o limitación explícita | **Limitación explícita**; ampliación planificada |
| Quality: Ruff, formato, pytest, `make check` | **Cumplido** (107 tests) |
| Documentation consistente con Git | **Cumplido** |
| Entrenamiento | **No ejecutado, por diseño** |
