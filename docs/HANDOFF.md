# HANDOFF — AIGate

> Punto exacto de reanudación. Este documento debe bastar para continuar sin depender del historial de la conversación.
>
> Última actualización: 2026-12-01T12:19Z
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`

---

## ENTREGA ACTUAL

**Entrega 3 — Dataset y exploración de datos.**

- Sub-entrega **3.1 (investigación y diseño): aprobada.**
- Sub-entrega **3.2 (laboratorio y piloto): completada.**
- Recogida principal: **36 positivos aceptados y explorados con Zeek**; **8 controles** ejecutados.
- Sub-entrega **3.3 (muestra externa): pendiente de decisión.**

Rama de trabajo: `entrega-3-recogida-de-datos`, en `a7e4bab feat(e3): add config for delivery n3`, sincronizada con `origin`.
`main` en `3ae9f4f Merge PR: entrega-2-entorno-y-estructura`.
Pull request **#2 «Entrega 3» abierto**, con CI en verde; solo incluye hasta `a7e4bab`, no la recogida.
Estado del árbol: **11 ficheros sin commitear** (6 modificados, 5 nuevos).

## ESTADO

**Datos propios completos; metadatos incompletos; Entrega 4 no iniciada.**

Existe:

- Diseño experimental en `docs/DATA_CAPTURE.md` y decisiones D-013…D-021 en `docs/DECISIONS.md`.
- `docs/DATASET_CARD.md`: cobertura, calidad, exclusiones, controles y reglas de publicación.
- `scripts/lab_session.sh` (`up`, `down`, `status`, `exec`, `DRY_RUN`, rollback), `scripts/capture_session.sh` (tcpdump, límites, hashes, manifiesto) y `scripts/dataset.sh` (`capture`, `review`, `inventory`, `control`, `matrix`).
- `src/aigate/capture/manifest.py` y `manifest-v1.schema.json`, con 12 tests.
- 40 capturas propias en `data/raw/` (36 positivos + 4 pilotos) y 8 en `data/raw/controls/`.
- 52 directorios con logs Zeek en `data/processed/`; `conn.log` en todos, `http.log` en 14.
- 44 manifiestos v1 en `data/manifests/`: 36 `valid: true` y 8 piloto `valid: false`.
- Inventario `data/processed/dataset_sessions.tsv`: 44 filas, 727 flujos `conn` (636 positivos, 91 controles).
- `make check` en verde: Ruff sobre 18 archivos y `25 passed`.

No existe:

- Ningún módulo de features, modelo, política ni enforcement (solo `__init__.py`).
- Ningún esquema de variables ni dataset procesado para el modelo.
- Ningún dataset externo: `data/external/` solo tiene `.gitkeep`.
- Ningún manifiesto v1 para los 8 controles (solo `control.tsv`).
- Ningún `logs_sha256` calculado ni `model_reported` relleno.

## HECHO

### 3.1 — Diseño

1. Comparativa de Codex CLI, Claude Code y OpenCode/DeepSeek con fuentes oficiales.
2. Análisis económico, de autenticación, credenciales y 12 puntos de fuga.
3. Arquitectura netns + veth + tcpdump + Zeek + nftables, con limpieza y rollback.
4. 27 sesiones planificadas + rutas OpenCode Go y API directa de DeepSeek; 7 controles.
5. Etiquetado de sesión y procedencia de flujo, sin atribución por paquete.
6. Esquema de manifiesto v1 y evaluación de datasets externos.
7. Viabilidad temporal y plan de repliegue.
8. Registro de D-013…D-020 en `DECISIONS.md`.

### 3.2 — Laboratorio, recogida y exploración

1. Instalación y verificación de los tres clientes.
2. Implementación de `lab_session.sh`, `capture_session.sh`, `_write_capture_manifest.py` y `dataset.sh`.
3. Esquema de manifiesto v1, validador e inventario por sesión.
4. Fixtures: prompts F1–F3, workspace inicial y servidor local con 3 tests.
5. Recogida principal: 36 positivos (4 rutas × 3 escenarios × 3 repeticiones).
6. Controles N-01…N-06, con N-06 repetido por cliente: 8 sesiones.
7. Exploración Zeek (DNS, TLS, HTTP) y redacción de `DATASET_CARD.md`.
8. 8 manifiestos de piloto marcados `valid: false` y excluidos de la matriz.

## ARCHIVOS CREADOS SIN COMMITEAR

- `docs/DATASET_CARD.md`
- `scripts/dataset.sh`
- `scripts/_dataset_review.py`
- `scripts/_isolate_capture_data.sh`
- `scripts/_session_user.sh`

## ARCHIVOS MODIFICADOS SIN COMMITEAR

- `docs/DATA_CAPTURE.md` — §15–16: recogida, validación y exploración.
- `docs/DECISIONS.md` — D-021.
- `docs/PROJECT_STATUS.md` — estado verificado del 2026-12-01.
- `docs/HANDOFF.md` — este documento.
- `scripts/capture_session.sh`, `scripts/lab_session.sh` — aislamiento de datos y usuario de sesión.

**Ya versionados en `a7e4bab`:** diseño 3.1, manifiesto v1, fixtures, Makefile, CI, `.gitignore`, `README.md`, `docs/CONFIG.md`.

**Ignorados por Git, por diseño:** `data/raw/`, `data/processed/`, `data/manifests/`, `data/work/`, `models/`, `.venv/`.

## COMPROBACIONES EJECUTADAS

```bash
cd /home/kali/Development/Firewall/AI-Gate
source .venv/bin/activate
make check
git rev-list --left-right --count origin/entrega-3-recogida-de-datos...HEAD
python3 --version
zeek --version
codex --version
claude --version
opencode --version
```

| Comprobación | Resultado |
|---|---|
| `make check` | `All checks passed!`, `18 files already formatted`, `25 passed in 0.65s` |
| Rama frente a `origin` | `0 0`: sincronizada en `a7e4bab` |
| Python | `3.14.8` (sistema y `.venv`) |
| Zeek | `9.0.1` |
| Codex | `codex-cli 0.172.0` |
| Claude Code | `2.1.333` |
| OpenCode | `2.1.4` |
| `data/processed` | 52 directorios, todos con `zeek/conn.log` |
| `data/manifests` | 44 YAML: 36 válidos, 8 piloto inválidos |
| Suma `conn` de las 44 sesiones del inventario | `727`, coincide con la Dataset Card |

## BLOQUEOS

| # | Bloqueo | Necesita |
|---|---|---|
| B-01 | ISCXVPN2016 exige un formulario con datos personales y no está descargado. | Decisión del usuario: solicitarlo o cerrar la Entrega 3 sin muestra externa. |
| B-02 | No hay commit de la recogida (11 ficheros); el PR #2 solo llega a `a7e4bab`. | Revisión y commit manual del usuario tras `make check`, y decisión de si amplía el PR #2. |
| B-03 | Los 8 controles no tienen manifiesto v1. | Decisión: regenerar las capturas o generar manifiestos desde `control.tsv`. |
| B-04 | `model_reported` y `flow_provenance_counts` vacíos en los 36 positivos. | Decidir si se rellenan al vuelo leyendo `command.stderr` o se declaran limitación. |
| B-05 | 8 sesiones de control frente a 36 positivas. | Decidir si se amplían los controles antes de la Entrega 5. |

Los bloqueos económicos están resueltos: el usuario confirmó el uso sin límites de los tres clientes.

## DECISIONES ACEPTADAS

| ID | Decisión |
|---|---|
| D-013 | Codex CLI, Claude Code y OpenCode/DeepSeek; uso confirmado. |
| D-014 | Un netns + veth por sesión; captura en el extremo host. |
| D-015 | DNS público por namespace; IPv6 desactivado dentro del ns. |
| D-016 | 27 sesiones + 7 controles; etiqueta `CLIENT_RUNTIME_IDLE`. |
| D-017 | Etiquetado de sesión y flujo; MCP del agente = `AGENT_TOOL_MCP`. |
| D-018 | Manifiesto YAML v1 validado con JSON Schema y `jsonschema`. |
| D-019 | ISCXVPN2016 Non-VPN como dataset externo de referencia. |
| D-020 | PCAP privado; solo agregados y manifiestos saneados. |
| D-021 | OpenCode Go y API directa de DeepSeek como rutas separadas. |

D-017 no está materializada en los manifiestos (`flow_provenance_counts` vacío): la decisión sigue vigente, su implementación no.

## SIGUIENTE PASO

Tres acciones, en este orden, antes de abrir la Entrega 4:

1. **Commit de la recogida** (B-02).
2. **Decisión sobre la muestra externa** (B-01): solicitar ISCXVPN2016 Non-VPN o cerrar la Entrega 3 sin dataset externo, dejándolo escrito.
3. **Decisión sobre metadatos de control y de modelo** (B-03, B-04). Son cambios en el manifiesto v1 o en las capturas, y la Entrega 4 consumirá ese manifiesto; resolverlo después obliga a reprocesar.

Después, la Entrega 4 empieza por el esquema de variables, no por el código: `docs/FEATURES.md` con el nombre, tipo y origen Zeek de cada variable, más la lista de campos excluidos por leakage (IP, puertos, SNI, dominios, `session_id`, timestamps absolutos).

---

## Recuperación del entorno

### 1. Repositorio y rama

```bash
cd /home/kali/Development/Firewall/AI-Gate
git switch entrega-3-recogida-de-datos
git status --short --branch
git log --oneline -3
```

Base esperada: `a7e4bab` con 11 ficheros sucios hasta que se commiteen.

### 2. Entorno virtual

```bash
source .venv/bin/activate
python --version          # 3.14.8
python -m pip check       # No broken requirements found.
```

### 3. Calidad

```bash
make check                # Ruff sobre 18 archivos + formato + 25 tests
```

### 4. Clientes

```bash
codex --version           # 0.172.0
claude --version          # 2.1.333
opencode --version        # 2.1.4
```

La versión instalada puede haber avanzado respecto a la registrada en los manifiestos; no se actualiza durante el proyecto sin registrarlo.

### 5. Laboratorio limpio

```bash
ip netns list
sysctl net.ipv4.ip_forward
ip -br link | grep veth || echo "sin veth"
sudo nft list tables
pgrep -af 'codex|claude|opencode' || echo "sin clientes en ejecución"
```

Esperado: sin netns, `0`, sin veth, sin tabla `aigate_lab`, sin procesos.

### 6. Inventario del dataset

```bash
awk -F'\t' 'NR>1{print $2}' data/processed/dataset_sessions.tsv | sort | uniq -c
wc -l data/processed/dataset_sessions.tsv   # 45 líneas: 1 cabecera + 44 sesiones
ls data/manifests | wc -l                   # 44
ls -d data/processed/*/ | wc -l             # 52 (44 del inventario + 8 pilotos)
```

Si los números no coinciden, `./scripts/dataset.sh inventory` reconstruye el TSV desde los manifiestos.

### 7. Script de laboratorio

```bash
./scripts/lab_session.sh --help
DRY_RUN=1 ./scripts/lab_session.sh up s01 1
sudo ./scripts/lab_session.sh up s01 1
sudo ./scripts/lab_session.sh status s01
sudo ./scripts/lab_session.sh down s01
```

`down` se niega a borrar un namespace con procesos vivos; usar `--force` solo si se ha comprobado que son los del experimento.

---

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales.
- No publicar PCAP, logs crudos ni datos personales.
- No dejar `ip_forward=1` ni la tabla `inet aigate_lab`.
- No recorrer `data/processed/` con un glob: contiene 8 pilotos no reproducibles. Usar siempre `dataset_sessions.tsv`.
- No reescribir `data/raw/`: es inmutable; un reprocesado va a `data/interim/` o `data/processed/`.
- No registrar en `DECISIONS.md` nada que no esté aprobado.
- No mezclar `data/external/` con `data/raw/`.
- No cambiar `labelling_rules_version` sin registrar el motivo: los manifiestos ya escritos quedarían desalineados.
