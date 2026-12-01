# PROJECT STATUS — AIGate

> Estado real del repositorio, no el estado deseado. Cada fila se apoya en una comprobación ejecutada sobre el árbol actual.
>
> Última verificación: 2026-12-01T12:19Z
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`
> Rama de trabajo: `entrega-3-recogida-de-datos`, en `a7e4bab feat(e3): add config for delivery n3`, sincronizada con `origin` (0 delante, 0 detrás).
> `main` apunta a `3ae9f4f Merge PR: entrega-2-entorno-y-estructura`.
> Pull request: **#2 «Entrega 3», abierto**, con CI en verde; solo contiene hasta `a7e4bab`.
> Árbol: **6 ficheros modificados y 5 nuevos sin commitear** (ver §4, pendiente 13).

---

## 1. Estado de las entregas

| Entrega | Estado | Observaciones |
|---|---|---|
| 1 — Diseño y planificación | Completada | No hay artefactos de planificación en `docs/`; el contexto disponible es `context/MASTER-PROMPT.md`. |
| 2 — Entorno y estructura | **Completada** | Entorno, dependencias separadas, paquete editable, estructura, Makefile, pre-commit, CI, tests de infraestructura y documentación. Integrada en `3ae9f4f`. |
| 3 — Dataset y exploración | **3.1 y 3.2 completadas; 3.3 pendiente** | Diseño, laboratorio, recogida y exploración hechos: 36 positivos y 8 controles, 727 flujos Zeek, inventario por sesión y `DATASET_CARD.md`. Falta decidir la muestra externa y cerrar tres huecos de metadatos (§4, pendientes 14–16). |
| 4 — Feature engineering | Pendiente | No iniciada. `src/aigate/features/` solo contiene `__init__.py`. |
| 5 — Entrenamiento y evaluación | Pendiente | No iniciada. |
| 6 — Motor de detección y decisiones | Pendiente | No iniciada. |
| 7 — Firewall y filtrado | Pendiente | No iniciada. |
| 8 — Dashboard y monitorización | Pendiente | No iniciada. |
| 9 — Testing y demostración | Pendiente | No iniciada. |
| 10 — Documentación y presentación | Pendiente | No iniciada. |

## 2. Estado por componente

### 2.1. Entorno y herramientas

| Componente | Estado | Evidencia / límite |
|---|---|---|
| Kali Linux Rolling | Comprobado | Kernel `7.1.5+kali-amd64`. |
| Python | Comprobado | `3.14.8` en el sistema y en `.venv`. |
| Entorno virtual `.venv` | Completado | `.venv/pyvenv.cfg`: `include-system-site-packages = false`. |
| Dependencias de ejecución | Completado | `requirements.txt` solo runtime y transitivas. |
| Dependencias de desarrollo | Completado | `requirements-dev.txt` incluye `-r requirements.txt` y pytest, Ruff, pre-commit, setuptools. |
| Paquete `aigate` | Completado | Instalado en modo editable desde `src/aigate`, versión `0.1.0`. |
| Zeek | Operativo | `zeek version 9.0.1`. |
| tcpdump | Operativo | `4.99.6`, libpcap `1.11.0`. |
| nftables | Operativo | `v1.1.7`. |
| iproute2 | Operativo | `iproute2-7.2.0`. |
| Git | Operativo | `2.53.0`. |
| Codex CLI | Instalado | `codex-cli 0.172.0` (el manifiesto registra `0.172.0`). |
| Claude Code | Instalado | `2.1.333` (el manifiesto registra `2.1.333`). |
| OpenCode | Instalado | `2.1.4`. |
| GitHub Actions | Configurada y en verde | `tests` en el push de `a7e4bab` (`44299388247`, 40 s) y en el PR #2 (`44299432012`, 46 s), ambos `success`. |

### 2.2. Código y automatización

| Componente | Estado | Evidencia / límite |
|---|---|---|
| `src/aigate/__init__.py` | Completado | `__version__ = "0.1.0"`. |
| `src/aigate/capture/manifest.py` | Implementado | Carga y valida manifiestos contra el esquema; 12 tests en `tests/unit/test_manifest.py`. |
| `src/aigate/capture/manifest-v1.schema.json` | Implementado | Draft 2020-12, `additionalProperties: false`; se empaqueta como `package-data`. |
| `src/aigate/features/` | Paquete importable, sin implementación | Solo `__init__.py` con docstring. **Bloquea la Entrega 4.** |
| `src/aigate/models/`, `policy/`, `enforcement/` | Paquete importable, sin implementación | Solo docstrings; entregas 5–8. |
| `config/` | Vacío | Sin `gateway.yaml` ni `policies.yaml`; Entrega 6. |
| `scripts/lab_session.sh` | Implementado y usado | `up`, `down`, `status`, `exec`, `DRY_RUN`, rollback con `trap`. |
| `scripts/capture_session.sh` | Implementado y usado | tcpdump, límites de duración/inactividad/tamaño, hashes, `capture.meta.json` y manifiesto. |
| `scripts/_write_capture_manifest.py` | Implementado | Escribe el manifiesto v1 desde la sesión capturada. |
| `scripts/dataset.sh` | Implementado | Orquesta `capture`, `review`, `inventory`, `control` y `matrix`. |
| `scripts/_dataset_review.py` | Implementado | Revisión, aceptación de manifiestos e inventario `data/processed/dataset_sessions.tsv`. |
| `scripts/_isolate_capture_data.sh`, `scripts/_session_user.sh` | Implementado | Aislamiento de datos de captura y ejecución del cliente como usuario de sesión. |
| `fixtures/` | Implementado | Prompts F1–F3, workspace inicial, `fixture_server.py`; 3 tests. |
| `tests/` | 25 tests | 10 de infraestructura + 12 de manifiesto + 3 del fixture. |
| Ruff | Operativo | `ruff check` y `ruff format --check` sobre `src`, `tests`, `scripts`, `fixtures`: 18 archivos. |
| pre-commit | Configurado y funcionando | Hook instalado; hooks de Ruff, formato, YAML/TOML/JSON, secretos, tamaño y pytest. |
| Makefile | Operativo | `install`, `install-dev`, `lint`, `format`, `format-check`, `test`, `check`, `pre-commit-install`, `pre-commit`, `clean`. |

### 2.3. Datos

| Componente | Estado | Evidencia / límite |
|---|---|---|
| `data/raw/` | 40 capturas propias + `controls/` | 36 positivos y 4 pilotos con `session.pcap`, `command.stdout`, `command.stderr`, `tcpdump.log`, `capture.meta.json`; `data/raw/controls/` reúne las 8 capturas de control. Directorios propiedad de `root`. |
| `data/processed/` | 52 sesiones con Zeek | 36 positivos + 8 pilotos + 8 controles; `conn.log` en las 52 e `http.log` en 14. Generado por Zeek 9.0.1 con `-C`. |
| `data/manifests/` | 44 manifiestos v1 | 36 válidos de la matriz principal y 8 de piloto con `valid: false`. **Los 8 controles no tienen manifiesto v1**, solo `control.tsv`. |
| `data/processed/dataset_sessions.tsv` | Inventario por sesión | 44 filas: 36 positivos y 8 controles; 727 flujos `conn` (636 positivos + 91 controles). |
| `data/external/` | Vacío | Solo `.gitkeep`; ISCXVPN2016 Non-VPN no descargado. |
| `data/interim/`, `data/work/`, `models/` | Sin artefactos de producto | `.gitkeep` y workdirs de sesión; ignorados por Git. |
| Dataset propio | 36 positivos aceptados | 4 rutas × 3 escenarios × 3 repeticiones; SHA-256 del PCAP verificado en los 36. |
| Controles negativos | 8 sesiones ejecutadas | Seis condiciones: N-01…N-06, con N-06 repetido por cliente. N-07 opcional no ejecutado. |
| Etiquetado | Nivel de sesión | 6 etiquetas en uso; mapeo a la taxonomía del prompt maestro documentado en la Dataset Card. |
| Procedencia por flujo | **Incompleta** | `flow_provenance_counts: {}` en los 44 manifiestos: las reglas de D-017 no se materializaron en la captura. |
| Integridad de logs | **Parcial** | `pcap_sha256` presente en los 44; `logs_sha256: null` en los 44. |
| `model_version` | **No registrado** | `model_reported: null` en los 36 positivos. La identidad del modelo solo aparece en `command.stderr` (`deepseek-flash`, `step-5`, `gpt-6.2-sol`). |
| `docs/DATASET_CARD.md` | Creada | Cobertura, calidad, exclusiones, controles, etiquetado y reglas de publicación. |
| Modelo ML | No iniciado | No hay entrenamiento ni artefacto. |
| Motor de políticas | No iniciado | No hay configuración ni código. |
| Enforcement nftables | No iniciado | No hay código ni laboratorio. |
| Dashboard | No iniciado | No hay aplicación Streamlit. |

## 3. Validaciones ejecutadas

### 3.1. Entrega 2 (2026-11-15)

Ejecutadas en una copia del repositorio en `/home/kali/Opencode/repos/aigate`; el repositorio actual está en `/home/kali/Development/Firewall/AI-Gate`.

| Comando | Resultado real | Código |
|---|---|---|
| `python --version` | `Python 3.14.8` | 0 |
| `python -m pip check` | `No broken requirements found.` | 0 |
| `python -m pip show aigate` | `aigate 0.1.0`, editable en `src/aigate` | 0 |
| `make check` | Ruff correcto, `10 passed` | 0 |
| Instalación limpia en `/tmp` + `pip check` + pytest + Ruff | Reproducible: `No broken requirements found`, `10 passed`, `All checks passed!` | 0 |
| `zeek --version` | `zeek version 9.0.1` | 0 |
| `tcpdump --version` | `tcpdump version 4.99.6`, libpcap 1.11.0 | 0 |
| `nft --version` | `nftables v1.1.7` | 0 |
| `ip -V` | `iproute2-7.2.0` | 0 |
| `dpkg-query -W zeek` | `zeek 9.0.1-0 install ok installed` | 0 |

### 3.2. Fase de diseño y laboratorio (2026-11-18)

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff correcto, `25 passed`, exit 0 |
| `codex --version` | `0.170.0` (versión de esa fecha) |
| `claude --version` | `2.1.327` (versión de esa fecha) |
| `opencode --version` | `2.1.4` |
| `command -v bwrap socat jq unshare nsenter` | Presentes; Node.js y npm ausentes |
| `python -m pip show jsonschema` | `4.26.0`, ya fijado en `requirements.txt` |
| Piloto de conectividad | `aigate-s01`, 32 paquetes en `veth-h-s01`, `401` de `api.deepseek.com` |
| Limpieza del piloto | `ip_forward=0`, sin tabla nftables, sin namespace ni veth |

### 3.3. Verificación del estado actual (2026-12-01)

| Comprobación | Resultado real |
|---|---|
| `make check` | `All checks passed!`, `18 files already formatted`, `25 passed in 0.65s`, exit 0 |
| `python3 --version` / `.venv/bin/python --version` | `3.14.8` en ambos |
| `zeek --version` | `zeek version 9.0.1` |
| `codex --version` | `codex-cli 0.172.0` |
| `claude --version` | `2.1.333 (Claude Code)` |
| `opencode --version` | `opencode v2.1.4` |
| `uname -r` | `7.1.5+kali-amd64` |
| `git rev-list --left-right --count origin/entrega-3-recogida-de-datos...HEAD` | `0 0` (rama sincronizada en `a7e4bab`) |
| Recuento de `data/raw` | 40 directorios propios + `controls/` |
| Recuento de `data/processed` | 52 directorios, todos con `zeek/conn.log`; `http.log` en 14 |
| Recuento de `data/manifests` | 44 YAML: 36 con `valid: true`, 8 con `valid: false` |
| `dataset_sessions.tsv` | 44 filas; 36 `AGENT_ASSOCIATED_SESSION` y 8 de control |
| Suma de `conn` de las 44 sesiones del inventario | **727**, idéntico a la Dataset Card |
| Suma de `conn` de las 52 sesiones procesadas | 920 (incluye los 8 pilotos, que no están en el inventario) |
| Manifiestos con `flow_provenance_counts` no vacío | 0 de 44 |
| Manifiestos con `logs_sha256` no nulo | 0 de 44 |
| Manifiestos con `model_reported` | `null` en los 36 positivos |
| Manifiestos sin PCAP en `data/raw` | 4 pilotos: `083148Z`, `084505Z`, `085251Z`, `092322Z` (conservan logs Zeek) |

## 4. Pendientes y problemas conocidos

| # | Pendiente | Impacto | Propuesta |
|---|---|---|---|
| 9 | Decidir ISCXVPN2016 Non-VPN: solicitar la muestra o cerrar la Entrega 3 sin dataset externo. | D-019 queda sin materializar y la comparación con tráfico no-AGENTE se limita a los 8 controles propios. | Decisión explícita del usuario; el formulario de descarga lo completa él. |
| 10 | `config/` sigue vacío. | No hay configuración del gateway. | Entrega 6. |
| 11 | `features/`, `models/`, `policy/` y `enforcement/` sin implementación. | Solo son paquetes importables. | Entregas 4–8. |
| 13 | 11 ficheros sin commitear: `docs/DATA_CAPTURE.md`, `docs/DECISIONS.md`, `docs/HANDOFF.md`, `docs/PROJECT_STATUS.md`, `scripts/capture_session.sh`, `scripts/lab_session.sh` modificados; `docs/DATASET_CARD.md`, `scripts/_dataset_review.py`, `scripts/_isolate_capture_data.sh`, `scripts/_session_user.sh`, `scripts/dataset.sh` nuevos. | El trabajo de la recogida no está versionado y el PR #2 no lo contiene. | Commit manual del usuario tras `make check`; decidir si entra en el PR #2 o en uno nuevo. |
| 14 | Los 8 controles no tienen manifiesto v1 ni `capture.meta.json`: solo `control.tsv` con `control_id`, `label`, timestamps, hash del PCAP y método. | El criterio «manifiestos completos» del prompt maestro se cumple para 36 de 44 sesiones; el pipeline de la Entrega 4 no puede leer metadatos homogéneos. | Decidir entre regenerar los controles con `capture_session.sh` o generar manifiestos v1 desde `control.tsv`; ambas cambian el esquema o el dato, así que requieren aprobación. |
| 15 | `flow_provenance_counts` vacío en los 44 manifiestos. | D-017 existe en el papel: no hay recuentos por flujo ni distinción `AGENT_TOOL_MCP` materializada, así que la Entrega 4 no puede usar procedencia de flujo como variable. | Documentar como limitación y construir las features solo con Zeek, o definir las reglas de destino y recalcular desde los PCAP. |
| 16 | `logs_sha256: null` en los 44 manifiestos. | Los logs Zeek no están atados criptográficamente a la captura; un reprocesado no es detectable. | Rellenar el campo al regenerar logs; `manifest.py` ya admite el campo. |
| 17 | `model_reported: null` en los 36 positivos. | `model_version` —campo exigido por la distinción metodológica— no es consultable sin leer `command.stderr`. | Extraer la versión reportada al escribir el manifiesto; es un cambio de `_write_capture_manifest.py`. |
| 18 | 4 pilotos conservan logs Zeek sin PCAP en `data/raw`. | Un pipeline que recorra `data/processed/` a ciegas incluiría sesiones no reproducibles. | Filtrar siempre por `dataset_sessions.tsv`, nunca por glob de directorios. |
| 19 | Desbalance de clases: 36 sesiones positivas frente a 8 de control; `AUTOMATION_NON_AI` y `HUMAN_REFERENCE` tienen 1 sesión y 2 flujos cada una. | La Entrega 5 no puede sostener un test agrupado por sesión con negativos suficientes. | Ampliar controles (repeticiones de N-02…N-06) antes de entrenar, o declarar la limitación y evaluar con `leave-one-session-out`. |

No quedan problemas de configuración de la Entrega 2: Makefile, pre-commit, CI, tests, empaquetado y separación de dependencias están resueltos y validados.

## 5. Criterios DONE

### 5.1. Entrega 2

| Criterio | Estado |
|---|---|
| Entorno instalado | Cumplido |
| Repositorio organizado | Cumplido |
| Dependencias funcionales | Cumplido |
| Zeek operativo | Cumplido |
| Makefile operativo | Cumplido |
| Ruff operativo | Cumplido |
| Pytest operativo | Cumplido (25 tests hoy) |
| Pre-commit funcionando | Cumplido |
| CI configurada | Cumplido, en verde en el push de `a7e4bab` y en el PR #2 |
| Documentación inicial creada | Cumplido |
| Primeros tests de infraestructura | Cumplido |
| Commit de la entrega | Cumplido en `3ae9f4f` |

### 5.2. Entrega 3 — criterios del prompt maestro

| Criterio | Estado |
|---|---|
| Capturas reproducibles | **Cumplido**: `lab_session.sh` + `capture_session.sh` + `dataset.sh` generaron 36 positivos y 8 controles. |
| Manifiestos completos | **Parcial**: 36 válidos; 8 controles sin manifiesto; `model_reported` y `flow_provenance_counts` vacíos; `logs_sha256` nulo. |
| Etiquetas justificadas | **Cumplido**: etiqueta de sesión con seis valores en uso y mapeo a la taxonomía del prompt maestro. |
| Controles negativos | **Cumplido con reservas**: 6 condiciones y 8 sesiones; N-07 opcional no ejecutado; 91 flujos frente a 636 positivos. |
| Dataset organizado | **Cumplido**: `raw`, `processed`, `manifests`, `controls` e inventario por sesión. |
| Exploración documentada | **Cumplido**: DNS, TLS, HTTP y recuentos por ruta y escenario en la Dataset Card. |
| Limitaciones identificadas | **Cumplido**: atribución por sesión, TLS cifrado, gateway compartido y escasez de controles. |
| Dataset Card creada | **Cumplido**: `docs/DATASET_CARD.md`. |
| Muestra externa | **Pendiente**: ISCXVPN2016 Non-VPN no obtenido (pendiente 9). |

## 6. Preparación de la Entrega 4 (feature engineering)

Lo que ya existe y sirve de entrada:

- 52 sesiones con logs Zeek 9.0.1 en `data/processed/<session_id>/zeek/`; `conn.log` en todas.
- Inventario por sesión en `data/processed/dataset_sessions.tsv` con `session_id`, `label`, `provider`, `scenario`, `route` y recuentos por log.
- Manifiestos v1 válidos para las 36 sesiones positivas, con hash de PCAP, fixture, prompt y versión de cliente.
- Etiquetas de sesión ya asignadas; el grupo natural de partición es `session_id`.

Lo que falta para empezar:

1. **Módulo de parsing**: `src/aigate/features/` solo tiene `__init__.py`. Falta leer `conn.log`, `dns.log`, `ssl.log` y `http.log` y agregarlos por sesión.
2. **Esquema de datos**: no hay documento de variables ni tipos; el criterio DONE pide «esquema de datos definido».
3. **Tratamiento de logs ausentes**: `http.log` existe en 14 de 52 sesiones; `dns.log` no aparece en sesiones sin consultas. El pipeline debe tratar la ausencia como cero explícito, no como error.
4. **Exclusión de leakage**: la Dataset Card prohíbe IP, puertos, SNI, dominios, `session_id` y timestamps absolutos como predictores. Hay que codificar esa lista en el código, no solo en la documentación.
5. **Tests del pipeline**: no existe ninguno de `features/`; los 25 actuales cubren infraestructura, manifiestos y el fixture local.
6. **Filtro de inventario**: leer siempre `dataset_sessions.tsv`; `data/processed/` contiene 8 pilotos no reproducibles (pendiente 18).

Orden propuesto, sin ejecutarlo todavía:

1. Commit del trabajo pendiente (pendiente 13) y decisión sobre la muestra externa (pendiente 9).
2. Resolver pendientes 14 y 17 con una decisión registrada, porque cambian el manifiesto que consumirá la Entrega 4.
3. Crear `docs/FEATURES.md` con el esquema de variables y la lista de exclusiones.
4. Implementar `features/` con tests sobre sesiones reales del inventario.
5. Generar el dataset procesado y verificar que se reconstruye desde `raw/` sin leer los pilotos.
