# HANDOFF — AIGate

> Punto exacto de reanudación tras ejecutar la Entrega 5.
>
> Actualizado: 2026-12-05
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`

---

## ENTREGA ACTUAL

**Entrega 5 — Modelo experimental y contrato de inferencia: ejecutada, pendiente de revisión.**
No se ha empezado la Entrega 6.

Base: `main` en `aeac639` (merge del PR #3; E4 = `eabed09` + `21fa1a1`), comprobada con
`git merge-base --is-ancestor`. Rama `entrega-5-modelo-experimental-y-contrato-de-inferencia`,
**todo sin commitear** (commit, push, PR y merge corresponden al usuario).

## ESTADO

- `make train` entrena desde el artefacto E4 y publica `models/flow-classifier/` (privado).
- Modelo exportado: RF con pesos por sesión, umbral 0,5, `model_version 7642d40f828abe3a`,
  `contract_id bf9fc21db0d16ed4`, asignación `ca26e21a…`, datos E4 `037c8daa…41db1`.
- Test congelado (359 flujos / 22 sesiones): TN 59, FP 29, FN 5, TP 266; FPR 0,330, FNR 0,018,
  ROC-AUC 0,963.
- `python -m aigate.models.inference` reproduce en otro proceso los scores exactos (diferencia 0,0
  en 1.341 flujos) y los recuentos de test.
- 200 tests en verde; pre-commit y `git diff --check` limpios.

## FUNCIONALIDADES COMPLETADAS (E5)

1. Validación de entrada (alineación, finitud, rangos, etiqueta constante por sesión, `y` =
   `context.target`) y auditoría de duplicados del artefacto.
2. Partición congelada por sesión (test ≈25 % estratificado, 5 folds), reutilizable con `--splits`.
3. Comparación prior / LR (log1p + escalado) / RF × pesos uniformes / por sesión con scores fuera de
   fold; umbral y selección solo en desarrollo, registrados antes del test.
4. Métricas por flujo y con igual peso por sesión, N/D con motivo, desglose por condición,
   concentración de errores, solapamiento de vectores, permutation importance y correlación.
5. D-036: máscaras A/B por unión con `conn.log` y sensibilidad con los mismos folds.
6. Proveedor no visto en desarrollo, con controles vinculados (N-06) fuera del ajuste.
7. Bundle privado verificado antes de deserializar y publicación atómica; inferencia importable y CLI.

## ARCHIVOS CREADOS

```text
src/aigate/models/{evaluation,train,inference}.py
tests/unit/{model_fixtures,test_model_evaluation,test_model_links_providers,test_model_inference}.py
docs/MODEL_CARD.md
docs/DATA_PROCESS.md            # procedimiento manual E3→E4 y §12 para E5
```

## ARCHIVOS MODIFICADOS

```text
Makefile (target train), README.md
docs/{PROJECT_CONTEXT,PROJECT_STATUS,HANDOFF,DECISIONS}.md
```

**Producto privado (ignorado por Git):** `models/flow-classifier/{model.joblib,metadata.json,evaluation.json,splits.tsv}`.

## TESTS EJECUTADOS

```bash
make check                      # 200 passed
make pre-commit                 # todos los hooks Passed
git diff --check                # sin errores
make train                      # datos privados; dos veces → mismo model_version
.venv/bin/python -m aigate.models.inference --input /tmp/flows.tsv --output /tmp/preds.tsv
git check-ignore -v models/flow-classifier/*
```

CI remota: configurada (`.github/workflows/tests.yml`), **no ejecutada** para estos cambios (no hay
push). Los tests de E5 usan solo fixtures sintéticos y no necesitan datos privados ni Zeek.

## RESULTADOS

`docs/MODEL_CARD.md` (todas las cifras) y `docs/PROJECT_STATUS.md` §4 bloque «Entrega 5».

| Criterio | Archivo/símbolo | Evidencia | Resultado |
|---|---|---|---|
| Independencia por sesión | `evaluation.assign_splits`, `assert_disjoint`, `out_of_fold` | `test_out_of_fold_…`, `test_injected_session_overlap_fails` | Cumplido |
| Fuga por selección | `train.train(splits_path=…)` | `test_changing_test_data_after_freezing_does_not_change_selection` | Cumplido |
| Pesos y métricas | `training_weights`, `binary_metrics` | `test_metrics_miniature_by_hand`, `test_single_class_…` | Cumplido |
| D-036 | `link_flow_masks`, `train.link_sensitivity` | fixture + real: 14/7, 1.341/1.327/1.334/1.320 | Cumplido |
| Proveedor no visto | `provider_holdout`, `control_links` | `test_provider_holdout_fits_exclude_…` + real | Cumplido; resultado débil |
| Inferencia en otro proceso | `inference.load_bundle`, `predict`, `main` | `test_new_process_reproduces_…` + real (diff 0,0) | Cumplido |
| Entrada/bundle inválidos | `validate_features`, `load_bundle` | 11 variantes de lote, 6 de bundle, ausente | Cumplido |
| Recuperación y privacidad | `train.publish_bundle` | `test_failed_publication_keeps_previous_bundle`, `test_private_products_…` | Cumplido |
| Validación privada | `make train` | salida en `DATA_PROCESS.md` §12.2 | Cumplido en este equipo |
| CI / integración | — | — | Pendiente (sin push) |

Esfuerzo consumido: no registrado.

## PROBLEMAS CONOCIDOS

| # | Problema | Impacto |
|---|---|---|
| 1 | FPR de test 29/88 por flujo; 21/46 en `CLIENT_RUNTIME_IDLE` | El score no distingue un cliente en reposo de un agente trabajando |
| 2 | Recall 0,17–0,60 ante un proveedor no visto | No generaliza fuera de lo medido |
| 3 | Test con 7 sesiones negativas (1–2 por condición), N-01 sin soporte en test | Tasas por condición solo descriptivas |
| 4 | Una sola partición | Sin estimación de varianza entre particiones |
| 5 | D-036 describía el grupo A como RA (134); son RS (133) | Corregido (D-040); sin efecto en features, etiquetas ni modelo |
| 6 | `metadata.json` registra `src_modified: true` (código E5 sin commitear) | Reentrenar tras el commit para registrar el SHA; el `model_version` debe coincidir |
| 7 | `ip_forward = 1` en el host (heredado de E3) | Independiente de E5; requiere `sudo` del usuario |

## DECISIONES

Aprobadas por el usuario el 2026-12-06: **D-037** pesos por sesión, **D-038** D-036 sin filtrado,
**D-039** ML solo para `ALERT`/`REVIEW`, **D-040** corrección RS/RA. Valoración del modelo en
`MODEL_CARD.md` §12b: discriminación muy buena dentro del experimento; FPR y recall ante proveedor no
visto deficientes. Siguen pendientes ISCXVPN2016, ruido base y `agent_client` en controles.

## INTERVENCIONES HUMANAS PENDIENTES

1. Revisar, commitear, publicar la rama y abrir PR (no realizado por el agente).
2. Tras el commit: `make train` y comprobar que `model_version` sigue siendo `7642d40f828abe3a`.

## CONTRATO PARA E6

```python
from aigate.models.inference import (
    load_bundle,
    predict,
    ModelNotFoundError,
    IncompatibleModelError,
    InvalidInputError,
)

bundle = load_bundle()  # models/flow-classifier
out = predict(bundle, frame)  # frame = DataFrame con MODEL_FEATURES en orden
# out: score ∈ [0,1], predicted_class = score >= threshold, threshold, model_version, contract_id
```

- Modelo ausente o incompatible → «sin clasificación ML»; E6 no reentrena.
- El score es salida del estimador, sin calibrar; la clase ML solo puede dar `ALERT`/`REVIEW`, nunca
  `BLOCK` ni `ALLOW` frente a una regla determinista (D-039).
- E6 no necesita etiquetas ni el artefacto E4.

## SIGUIENTE ENTREGA

**Entrega 6 — Motor de políticas**, tras el merge de E5.

## PRIMERA ACCIÓN RECOMENDADA (revisor)

```bash
cd /home/kali/Development/Firewall/AI-Gate
make check
.venv/bin/python -c "from aigate.features.export import load_artifact; X,y,g,c,s=load_artifact(); print(X.shape,y.value_counts().to_dict(),g.nunique(),s['content_fingerprint'])"
make train            # ≈40 s; debe imprimir TN 59 FP 29 FN 5 TP 266 y model_version 7642d40f828abe3a
.venv/bin/python -m aigate.models.inference --describe
```

Procedimiento completo y salidas esperadas: `docs/DATA_PROCESS.md` §12.

---

## Recuperación del entorno

```bash
git switch entrega-5-modelo-experimental-y-contrato-de-inferencia
git status --short --branch
make check
ip netns list                       # esperado: vacío
sysctl net.ipv4.ip_forward          # esperado: 0
```

## Reglas para no romper el estado

- No leer ni copiar ficheros de credenciales.
- No modificar `data/manifests/*.yaml` (v1), `data/raw/` ni `command.stdout/stderr`: son evidencia.
- No publicar PCAP, logs, artefactos de features ni bundles de `models/`.
- No escribir el artefacto ni el bundle a mano: solo `make features` y `make train`.
- No cambiar la semilla, la rejilla ni los candidatos para mejorar una cifra: el protocolo está
  congelado en `aigate.models.evaluation.Protocol`.
- No abrir el test para elegir modelo o umbral; no dividir una sesión entre conjuntos.
- No cargar `model.joblib` de terceros: es un pickle.
- No usar IP, puerto, SNI, dominio, `session_id` ni timestamps como predictores.
- No registrar en `DECISIONS.md` como aprobado nada que no lo esté.
