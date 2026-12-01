# HANDOFF — AIGate

> Punto exacto de reanudación tras el cierre correctivo de la Entrega 3.
>
> Actualizado: 2026-12-01
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`

---

## ENTREGA ACTUAL

**Entrega 3 — Dataset y exploración de datos: saneada y cerrada**, salvo la muestra externa.

- 3.1 diseño: aprobada.
- 3.2 laboratorio, recogida y exploración: completada.
- Cierre correctivo (manifiesto v2, procedencia, integridad, features): **completado en esta tarea**.
- 3.3 muestra externa ISCXVPN2016: **pendiente de decisión del usuario**.

Rama `entrega-3-recogida-de-datos`, HEAD `0de833b feat data capture`, PR **#2 «Entrega 3»** abierto.
El trabajo de cierre correctivo está **sin commitear**: 3 ficheros modificados y 25 nuevos.

## ESTADO

**Entrega 3 trazable; Entrega 4 preparada; entrenamiento no iniciado.**

- 52 manifiestos v2 (36 de matriz principal, 8 pilotos, 8 controles). Los 44 v1 siguen intactos.
- Inventario de 44 sesiones y 727 flujos `conn`.
- Procedencia exhaustiva: la suma por sesión iguala sus filas de `conn.log`.
- `logs_sha256` en los 52 manifiestos y `verify` con 0 fallos.
- Pipeline de features completo: contrato, parser Zeek, ventanas de 60 s y `X`/`y`/`groups`.
- 107 tests en verde; `make check` limpio.

## FUNCIONALIDADES COMPLETADAS

1. Contrato experimental único en `config/routes.yaml` con los nombres canónicos.
2. Manifiesto v2 para agentes, controles y pilotos, con migración determinista e idempotente.
3. Backfill trazable de `logs_sha256`, `flow_provenance_counts` y `model_reported_raw`.
4. Reglas de procedencia v1 ejecutables y exhaustivas.
5. Integridad de logs con detección de manipulación.
6. Inventario de solo lectura como único punto de entrada.
7. Aceptación de manifiestos por parseo estructurado y escritura atómica.
8. Contrato de features con allowlist, ventanas retrospectivas y anti-leakage.
9. `N-05` ya no se automatiza: es actividad manual del operador.

## ARCHIVOS CREADOS

```text
config/routes.yaml
config/provenance-rules-v1.yaml
docs/FEATURES.md
scripts/sanitize_dataset.py
src/aigate/capture/backfill.py
src/aigate/capture/integrity.py
src/aigate/capture/inventory.py
src/aigate/capture/manifest-v2.schema.json
src/aigate/capture/migrate.py
src/aigate/capture/provenance.py
src/aigate/capture/routes.py
src/aigate/features/dataset.py
src/aigate/features/schema.py
src/aigate/features/windows.py
src/aigate/features/zeek.py
tests/unit/synthetic.py
tests/unit/test_backfill.py
tests/unit/test_dataset_features.py
tests/unit/test_integrity.py
tests/unit/test_inventory.py
tests/unit/test_manifest_v2.py
tests/unit/test_provenance.py
tests/unit/test_routes.py
tests/unit/test_windows.py
tests/unit/test_zeek_parser.py
```

## ARCHIVOS MODIFICADOS

```text
docs/DATASET_CARD.md      estadísticas regeneradas desde artefactos
docs/DECISIONS.md         D-022…D-030 y lista de pendientes actualizada
docs/PROJECT_STATUS.md    auditoría, estado y criterios DONE
docs/HANDOFF.md           este documento
scripts/_dataset_review.py  aceptación estructurada + inventario read-only
scripts/dataset.sh        N-04 automatizado y N-05 manual
```

**Artefactos privados regenerados (ignorados por Git):** `data/manifests/v2/*.yaml` (52) y
`data/processed/dataset_sessions.tsv` (44 filas).

## TESTS EJECUTADOS

```bash
cd /home/kali/Development/Firewall/AI-Gate
make check
python scripts/sanitize_dataset.py all
bash -n scripts/dataset.sh
```

## RESULTADOS

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff y formato correctos, **107 passed** |
| `sanitize_dataset.py all` | 44 migrados, 8 controles, 52 backfilled, inventario 44, verify 0 fallos |
| `build_dataset()` | `X` (727, 11), `y` 636/91, 44 grupos, columnas = `MODEL_FEATURES` |
| Procedencia | 343 `PROVIDER_API`, 48 `PROVIDER_AUX`, 18 `TOOL_LOCAL`, 511 `UNKNOWN_IN_SESSION` (= 920 filas `conn`) |
| `bash -n scripts/dataset.sh` | Sintaxis correcta |
| Evidencia original | `data/manifests/*.yaml`, `data/raw/`, `command.stdout/stderr` sin tocar |

## PROBLEMAS CONOCIDOS

| # | Problema | Impacto |
|---|---|---|
| 1 | 36 sesiones positivas frente a 8 negativas; `HUMAN_REFERENCE` y `AUTOMATION_NON_AI` con 1 sesión y 2 flujos | El test agrupado queda con 2–3 sesiones negativas |
| 2 | La `N-05` ya capturada se generó con `curl` y Python accionados por el operador, no con actividad manual | Su etiqueta `HUMAN_REFERENCE` **no está respaldada** por la procedencia; ver intervención pendiente |
| 3 | 511 de 920 flujos quedan `UNKNOWN_IN_SESSION` | Procedencia de grano grueso; consecuencia de no inventar atribución |
| 4 | Claude Code no imprime el modelo: 12 sesiones sin `model_reported_raw` | Anomalía declarada en el manifiesto |
| 5 | Cuatro pilotos sin PCAP | No reproducibles; excluidos y documentados |
| 6 | ISCXVPN2016 sin descargar | Falta la referencia externa no-agente |
| 7 | Trabajo de cierre sin commitear | No versionado hasta el commit del usuario |

## DECISIONES PENDIENTES

1. Re-capturar `N-05` con actividad humana real (y decidir si la actual se re-etiqueta o se mantiene con la limitación declarada).
2. Ampliar `HUMAN_REFERENCE`, `AUTOMATION_NON_AI`, `CLIENT_RUNTIME_IDLE` y `BACKGROUND_NOISE` hasta ≥3 sesiones independientes.
3. ISCXVPN2016: solicitar la muestra o cerrar la Entrega 3 sin dataset externo.
4. `sample_weight ∝ 1/rows_in_session` para la Entrega 5.

## INTERVENCIONES HUMANAS PENDIENTES

Plan completo de ampliación en **[`docs/CAPTURE_PLAN.md`](CAPTURE_PLAN.md)**: 24 positivos nuevos
(repeticiones 4 y 5) y 21 negativos nuevos, con comandos exactos, validación y criterios de repliegue.

| Control | Ahora | Objetivo | Nuevas |
|---|---:|---:|---:|
| `N-01` ruido base | 1 | 3 | 2 |
| `N-02` DNS | 1 | 3 | 2 |
| `N-03` TLS | 1 | 3 | 2 |
| `N-04` automatización | 1 | 4 | 3 |
| `N-05` humano real | 1 (no válida) | 4 | 4 |
| `N-06` reposo, 2 por ruta | 3 | 8 | 5 |
| `N-07` gestor de paquetes | 0 | 3 | 3 |

Abajo queda el procedimiento detallado de `N-05`, que sigue siendo válido para sus cuatro
repeticiones.

## INTERVENCIÓN — N-05 / repetición 1 (actividad humana real)

### Motivo

`HUMAN_REFERENCE` debe contener actividad realizada por una persona. El script no puede generarla y
la sesión actual se produjo con `curl` y Python accionados por el operador, así que no sirve como
referencia humana.

### Riesgo

Requiere `sudo` para crear el namespace, capturar con `tcpdump` y aplicar NAT temporal. No toca las
reglas globales del host más allá de `ip_forward` y la tabla `aigate_lab`, que se restauran al
terminar.

### Comando exacto

```bash
cd /home/kali/Development/Firewall/AI-Gate
source .venv/bin/activate

# 1. Comprobar estado limpio
ip netns list; sysctl net.ipv4.ip_forward; sudo nft list tables

# 2. Crear el laboratorio
sudo ./scripts/lab_session.sh up s01 1

# 3. Abrir la captura de control (300 s) — deja esta terminal esperando
sudo ./scripts/dataset.sh controls N-05
```

### Qué debe hacer el usuario

En **otra terminal**, trabajar a mano dentro del namespace, escribiendo las órdenes uno mismo:

```bash
sudo ./scripts/lab_session.sh exec s01 -- bash
# dentro del namespace, por ejemplo:
curl -sS http://10.203.1.1:8080/data        # necesita el fixture levantado
dig api.deepseek.com A
openssl s_client -connect api.anthropic.com:443 -servername api.anthropic.com -brief </dev/null
```

Sin scripts, sin `for`, sin ficheros de comandos: el objetivo es tráfico generado por una persona.

### Resultado esperado

- Un directorio nuevo en `data/raw/controls/<timestamp>-N-05-XXXXXX/` con `session.pcap`,
  `control.tsv` y `tcpdump.log`.
- `control.tsv` con `label = HUMAN_REFERENCE` y `method = actividad manual del operador dentro del namespace`.

### Cómo verificarlo

```bash
ls -la data/raw/controls | tail -3
cat data/raw/controls/*N-05*/control.tsv
sudo ./scripts/lab_session.sh down s01
ip netns list; sysctl net.ipv4.ip_forward   # esperado: sin ns, 0
```

Después, para incorporarla al dataset:

```bash
.venv/bin/python scripts/sanitize_dataset.py all
```

### Devuélveme

La salida de `cat` del `control.tsv`, el recuento de paquetes (`tcpdump` lo imprime en `tcpdump.log`)
y el resultado de `sanitize_dataset.py all`.

---

## SIGUIENTE ENTREGA

**Entrega 4 — Feature engineering.** La infraestructura ya existe y está probada; lo que falta es
validar el pipeline contra las sesiones reales y cerrar el esquema de datos con el usuario.

## PRIMERA ACCIÓN RECOMENDADA

```bash
cd /home/kali/Development/Firewall/AI-Gate
source .venv/bin/activate
make check
python scripts/sanitize_dataset.py all
python -c "import sys; sys.path.insert(0,'src'); \
from aigate.features.dataset import build_dataset, load_inventory; \
X, y, groups = build_dataset(load_inventory()); print(X.shape, y.value_counts().to_dict(), groups.nunique())"
```

Debe imprimir `(727, 11) {1: 636, 0: 91} 44`. Si no coincide, el inventario y los manifiestos v2 se
han desincronizado: vuelve a ejecutar `sanitize_dataset.py all` y revisa `verify`.

---

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales.
- No modificar `data/manifests/*.yaml` (v1), `data/raw/` ni `command.stdout/stderr`: son evidencia.
- No publicar PCAP ni logs crudos.
- No descubrir muestras con `glob` sobre `data/processed/`: usar `dataset_sessions.tsv`.
- No añadir features sin declararlas en `MODEL_FEATURES` y en `docs/FEATURES.md`.
- No usar IP, puerto, SNI, dominio, `session_id` ni timestamps como predictores.
- No dividir una sesión entre entrenamiento y test.
- No arreglar el desbalance duplicando sesiones ni con SMOTE.
- No registrar en `DECISIONS.md` nada que no esté aprobado.
- No automatizar `HUMAN_REFERENCE`.
- No dejar `ip_forward=1` ni la tabla `inet aigate_lab` tras una captura.
