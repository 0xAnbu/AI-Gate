# HANDOFF — AIGate

> Punto exacto de reanudación tras la ampliación de la Entrega 3.
>
> Actualizado: 2026-12-01
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`

---

## ENTREGA ACTUAL

**Entrega 3 — Dataset y exploración: cerrada**, salvo la muestra externa (3.3).

- 3.1 diseño: aprobada.
- 3.2 laboratorio, recogida y exploración: completada.
- Cierre correctivo y ampliación: **completados** (manifiesto v2, procedencia, integridad, features,
  24 positivos nuevos y 22 controles nuevos).
- 3.3 ISCXVPN2016: **pendiente de decisión**.

Rama `entrega-3-recogida-de-datos`, HEAD `4a7ab4a data handling`, PR **#2 «Entrega 3»** abierto.
Sin commitear: `docs/DATASET_CARD.md`, `docs/DECISIONS.md`, `docs/PROJECT_STATUS.md`,
`docs/HANDOFF.md`, `scripts/dataset.sh`, `scripts/sanitize_dataset.py`,
`src/aigate/capture/backfill.py`.

## ESTADO

**Dataset completo para la Entrega 4; entrenamiento no iniciado.**

- 98 manifiestos v2: 68 de agente (60 aceptadas + 8 pilotos) y 30 de control (28 aceptadas + 2
  excluidas sin tráfico).
- 88 sesiones en el inventario y **1.341 flujos** `conn`.
- Cinco repeticiones por combinación de ruta y escenario: 4 × 3 × 5 = 60 positivos.
- Procedencia exhaustiva: la suma por sesión iguala sus filas de `conn.log`.
- `logs_sha256` en los 98 manifiestos; `verify` con 0 fallos.
- Pipeline de features completo: `X` (1.341, 11), `y` 1.014/327, 88 grupos.
- 107 tests en verde.

## FUNCIONALIDADES COMPLETADAS

1. Contrato experimental único en `config/routes.yaml`.
2. Manifiesto v2 para agentes, controles y pilotos, con migración no destructiva e idempotente.
3. Backfill trazable de `logs_sha256`, `flow_provenance_counts` y `model_reported_raw`.
4. Materialización de logs Zeek separada del inventario, con cuarentena de capturas sin tráfico.
5. Reglas de procedencia v1 ejecutables y exhaustivas.
6. Integridad de logs con detección de manipulación.
7. Inventario de solo lectura como único punto de entrada.
8. Aceptación de manifiestos por parseo estructurado y escritura atómica.
9. Contrato de features con allowlist, ventanas retrospectivas y anti-leakage.
10. Guard del fixture antes de capturar `N-04`, `N-05`, `N-07` y los lotes `F3`.
11. `N-05` manual por defecto y `N-06-manual` para el reposo con ruta elegida a mano.
12. Repeticiones 1–9 en scripts y esquemas.

## ARCHIVOS CREADOS

```text
config/routes.yaml, config/provenance-rules-v1.yaml
docs/FEATURES.md, docs/CAPTURE_PLAN.md
scripts/sanitize_dataset.py
src/aigate/capture/{backfill,integrity,inventory,migrate,provenance,routes}.py
src/aigate/capture/manifest-v2.schema.json
src/aigate/features/{dataset,schema,windows,zeek}.py
tests/unit/synthetic.py
tests/unit/test_{backfill,dataset_features,integrity,inventory,manifest_v2,provenance,routes,windows,zeek_parser}.py
```

## ARCHIVOS MODIFICADOS

```text
docs/{DATASET_CARD,DECISIONS,PROJECT_STATUS,HANDOFF,DATA_CAPTURE}.md
scripts/{dataset.sh,_dataset_review.py,capture_session.sh}
src/aigate/capture/{backfill.py,manifest-v1.schema.json,manifest-v2.schema.json}
```

**Artefactos privados regenerados (ignorados por Git):** `data/manifests/v2/*.yaml` (98) y
`data/processed/dataset_sessions.tsv` (88 filas).

## TESTS EJECUTADOS

```bash
cd /home/kali/Development/Firewall/AI-Gate
make check
python scripts/sanitize_dataset.py all      # dos veces: la segunda debe dar 0 cambios
python scripts/sanitize_dataset.py verify
```

## RESULTADOS

| Comprobación | Resultado real |
|---|---|
| `make check` | Ruff y formato correctos, **107 passed** |
| `sanitize_dataset.py all` (2.ª pasada) | 0 migrados, 0 controles, 0 materializadas, 0 backfill, inventario idéntico |
| `verify` | **98 manifiestos, 0 fallos** |
| `build_dataset()` | `X` (1.341, 11), `y` 1.014/327, 88 grupos |
| Procedencia | 486 / 72 / 106 / 677 = 1.341 |
| Cuarentenas | 2 `N-01` vacías, estables |

## PROBLEMAS CONOCIDOS

| # | Problema | Impacto |
|---|---|---|
| 1 | `HUMAN_REFERENCE` no es homogénea: 1 de 6 sesiones es automatización con decisión del operador | Declarado en D-031; leerla como «actividad operada por una persona» |
| 2 | `N-01` produce cero paquetes en 2 de 3 capturas | **Declarado (D-032)**: se queda como está, sin fabricar ruido |
| 3 | `AUTOMATION_NON_AI`: 4 sesiones, 9 flujos | Condición negativa pequeña |
| 4 | 677 de 1.341 flujos `UNKNOWN_IN_SESSION` | Procedencia de grano grueso |
| 5 | 20 manifiestos sin `model_reported_raw` | Claude Code no imprime el modelo |
| 6 | 4 pilotos sin PCAP, 3 sin `plan` | No reproducibles / ruta desconocida |
| 7 | ISCXVPN2016 sin descargar | Falta la referencia externa no-agente |
| 8 | 7 ficheros sin commitear | Fuera de Git y del PR #2 |
| 9 | `ip_forward = 1` en el host | Estado del laboratorio sin restaurar |

## DECISIONES PENDIENTES

1. ISCXVPN2016: **obtenido y no versionado**. No hace falta en la Entrega 3; entra cuando el pipeline
   de features esté validado, en `data/external/` y con este mismo pipeline.
2. `sample_weight ∝ 1/rows_in_session` para la Entrega 5.

Resueltas: `HUMAN_REFERENCE` (D-031) y `BACKGROUND_NOISE` (D-032).

## INTERVENCIONES HUMANAS PENDIENTES

Ninguna captura. Solo dos acciones tuyas:

1. Commit de los 7 ficheros y decisión de si amplían el PR #2 o van en uno nuevo.
2. `sudo ./scripts/lab_session.sh down s01` para restaurar el host, y comprobar que
   `sysctl net.ipv4.ip_forward` vuelve a `0`.

## SIGUIENTE ENTREGA

**Entrega 4 — Feature engineering.** Infraestructura lista: lo que queda es medir el sesgo por sesión,
decidir el peso y cerrar el esquema con el usuario antes de la Entrega 5.

## PRIMERA ACCIÓN RECOMENDADA

```bash
cd /home/kali/Development/Firewall/AI-Gate
source .venv/bin/activate
make check
python scripts/sanitize_dataset.py verify
python -c "import sys; sys.path.insert(0,'src'); \
from collections import Counter; \
from aigate.features.dataset import build_dataset, load_inventory; \
X, y, g = build_dataset(load_inventory()); print(X.shape, dict(Counter(y.tolist())), g.nunique())"
```

Debe imprimir `(1341, 11) {1: 1014, 0: 327} 88`.

---

## Recuperación del entorno

```bash
git switch entrega-3-recogida-de-datos
git status --short --branch
make check
ip netns list                       # esperado: vacío
sysctl net.ipv4.ip_forward          # esperado: 0
awk -F'\t' 'NR>1{print $2}' data/processed/dataset_sessions.tsv | sort | uniq -c
```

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
- No dejar `ip_forward=1` ni la tabla `inet aigate_lab` tras una captura.
