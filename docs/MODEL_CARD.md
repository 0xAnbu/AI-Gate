# MODEL CARD — AIGate · clasificador de flujos

> Todas las cifras proceden de `models/flow-classifier/evaluation.json` (versionado en el
> repositorio junto al modelo), generado el 2026-12-05 por `make train` sobre el artefacto de features con huella
> `037c8daab91979df6633e1a08d7116414b8b63704d2ad2e75de81f9c4b141db1`. Un segundo entrenamiento con la
> misma asignación dio el mismo `model.joblib` byte a byte y el mismo `evaluation.json` (salvo el
> campo `assignment.source`).

## 1. Identidad

| Campo | Valor |
|---|---|
| `model_version` | `7642d40f828abe3a` (primeros 16 hex del SHA-256 de `model.joblib`) |
| `contract_id` | `bf9fc21db0d16ed4` (11 `MODEL_FEATURES`, `DTYPES`, ventana 60 s, política unset, artefacto v1) |
| Estimador | `RandomForestClassifier`; hiperparámetros exactos en §4.1 y en `metadata.json` → `estimator_params` |
| Pesos | Por sesión: `1/flujos de la sesión`, normalizados a media 1 en entrenamiento |
| Umbral | `0.5`; clase 1 si `score >= 0.5` |
| Ajustado sobre | Todas las sesiones de desarrollo: 66 sesiones, 982 flujos |
| Asignación | `ca26e21aa3eabe69436da9588daa9f437e048158ffdf2870179b6050ed510f0d` (`splits.tsv` en el bundle) |
| Protocolo | v1, semilla `20261205` (`aigate.models.evaluation.Protocol`) |
| Entorno | Python 3.14.8, scikit-learn 1.9.1, NumPy 2.5.4, pandas 3.1.1, SciPy 1.18.1, joblib 1.6.0 |
| Código | Base `aeac639` + cambios del clasificador ML sin commitear (`src_modified: true` en `metadata.json`) |

## 2. Uso previsto y no previsto

**Previsto:** puntuar, tras su cierre, un flujo de `conn.log` capturado en el perímetro del
laboratorio (`veth-h-s01`, `10.203.1.2/32`), con sus ventanas de 60 s, para estimar si **se parece**
a los flujos de las sesiones de agente de este experimento. Sirve como señal estadística
«agent-like» con umbral explícito para monitorización, alerta o revisión en el motor de políticas.

**No previsto:** decidir sobre una conexión en curso o antes de que exista, identificar el proceso,
el proveedor o el autor de un flujo, garantizar exclusividad de «mi agente», ni justificar por sí
solo un bloqueo. El modelo no tiene efectos de red.

**Uso informativo en la consola (D-086).** Además del camino explícito del motor (`kind: ml` con
umbral, ALERT/REVIEW), la consola publica la probabilidad de la clase `agent-like` en las tablas de
Tráfico y Simulación («Prob. IA (ML)») para todo flujo que traiga las once features del artefacto.
Ese número se calcula con el mismo cargador y las mismas validaciones, se muestra con dos decimales
y **no participa en ninguna decisión**: las reglas solo ven el clasificador si el operador lo declara
en la petición. Sin bundle, con un bundle incompatible o sin features, la columna muestra `N/D` y el
tooltip explica el motivo; la monitorización, la simulación y la aplicación siguen funcionando.

## 3. Datos, unidad y etiqueta

- **Población:** 88 sesiones aceptadas del laboratorio propio (60 de agente, 28 controles), 1.341
  flujos. Ver `DATASET_CARD.md`.
- **Unidad:** un flujo completado de `conn.log` más sus agregados retrospectivos; la unidad
  independiente es la **sesión** (`groups = session_id`).
- **Etiqueta heredada:** el target es el de la ejecución. Todo flujo de una sesión de agente es 1,
  incluidos DNS, telemetría o tráfico auxiliar (677 flujos `UNKNOWN_IN_SESSION` en el corpus); todo
  flujo de un control es 0. El modelo aprende «flujo de una sesión de agente», no «flujo emitido por
  el agente».
- **Features:** las 11 de `FEATURES.md`, sin IP, puerto, dominio, SNI, tiempo absoluto ni procedencia.

## 4. Protocolo (congelado antes de mirar resultados)

1. **Partición por sesión.** Tabla de sesiones → ≈25 % a test por clase, cuota por estrato
   (positivos: ruta|escenario; negativos: etiqueta|condición) con resto mayor y desempate con semilla.
   Desarrollo en 5 folds por sesión, reparto cíclico dentro de cada estrato. Aserciones: cada sesión en
   un solo conjunto, cobertura completa, cada fold con ambas clases.
2. **Candidatos**, en los mismos folds: referencia trivial de prevalencia (`DummyClassifier`
   `strategy="prior"`), regresión logística (`log1p → StandardScaler → LogisticRegression`) y random
   forest; cada uno con pesos uniformes y por sesión (6 combinaciones). Cada transformador y estimador
   se ajusta solo con el train de su fold; los pesos se pasan al escalado y al estimador; no hay
   `class_weight`. `log1p` responde a las colas medidas en el artefacto de features (`packets_per_second` hasta ≈90.909),
   no a resultados del modelo. Hiperparámetros fijados a priori, sin búsqueda (§4.1).
3. **Umbral:** rejilla 0,05…0,95; máximo F1 con igual contribución por sesión sobre scores fuera de
   fold de desarrollo; desempate: menor FPR ponderada, más cercano a 0,5, menor umbral.
4. **Selección:** máximo F1 ponderado por sesión en desarrollo; desempate: menor FPR ponderada,
   modelo más sencillo, pesos uniformes. El ganador se registra (`selection.recorded_at_utc`) y se
   imprime **antes** de evaluar el test.
5. **Test:** cada candidato se reajusta sobre todo desarrollo y se evalúa una sola vez; se exporta
   exactamente el elegido con su umbral.

### 4.1. Hiperparámetros exactos

Valores de `get_params(deep=True)` registrados en `evaluation.json` → `protocol.estimators` (los
tres candidatos) y en `metadata.json` → `estimator_params` (modelo exportado). Lo no listado es el
valor por defecto de scikit-learn 1.9.1 y también consta en esos ficheros.

| Candidato | Hiperparámetros |
|---|---|
| Referencia trivial | `DummyClassifier(strategy="prior")`: score constante = prevalencia (ponderada) del train |
| Regresión logística | `FunctionTransformer(func=np.log1p, validate=False, feature_names_out="one-to-one")` → `StandardScaler(with_mean=True, with_std=True)` → `LogisticRegression(C=1.0, solver="lbfgs", l1_ratio=0.0 (L2), max_iter=5000, tol=1e-4, fit_intercept=True, class_weight=None)` |
| Random forest | `RandomForestClassifier(n_estimators=300, max_depth=8, min_samples_leaf=3, min_samples_split=2, max_features="sqrt", criterion="gini", bootstrap=True, max_samples=None, class_weight=None, random_state=20261205)`; ajuste con `n_jobs=-1`, después `n_jobs=1` para que la suma de árboles al predecir sea determinista |

### 4.2. Parámetros del protocolo

| Parámetro | Valor |
|---|---|
| Versión del protocolo | 1 (`aigate.models.evaluation.Protocol`; la CLI no permite cambiarlo) |
| Semilla | `20261205`: partición, desempates de cuota, `random_state` del RF y permutation importance; `+1`: bloques de controles del proveedor no visto; `+2`: folds internos de cada ronda |
| Test | `test_fraction = 0.25` por clase, redondeo al entero más próximo, cuotas por estrato con resto mayor |
| Folds de desarrollo | 5, reparto cíclico dentro de cada estrato |
| Rejilla de umbrales | 0,05 a 0,95 en pasos de 0,05; referencia 0,5 |
| Proveedor no visto | 3 bloques de controles, 3 folds internos por ronda |
| Permutation importance | 10 repeticiones, average precision con igual peso por sesión |

Reproducción exacta: `make train` regenera la asignación desde la semilla (huella `ca26e21a…`), o
`make train TRAIN_ARGS="--splits models/flow-classifier/splits.tsv --output <otro>"` la reutiliza.
Dos ejecuciones producen el mismo `model.joblib` (`model_version 7642d40f828abe3a`).

**Tamaños.**

| Conjunto | Sesiones (+/−) | Flujos (+/−) |
|---|---|---|
| Desarrollo | 66 (45/21) | 982 (743/239) |
| Test | 22 (15/7) | 359 (271/88) |
| Folds de desarrollo | 13–14 sesiones; 9 positivas y 4–5 negativas por fold | 150–238 |

Por condición (sesiones dev/test): F1 15/5, F2 15/5, F3 15/5; N-02 2/1, N-03 2/1, N-04 3/1, N-05
5/1, N-06 6/2, N-07 2/1; **N-01 1/0** (única sesión, solo en desarrollo). Cada condición negativa del
test tiene 1–2 sesiones: sus tasas son descriptivas.

**Vectores repetidos (comprobación secundaria).** Dos flujos distintos pueden tener el mismo vector
`X`. Se cuentan las filas de evaluación cuyo vector idéntico aparece en el ajuste y se repiten las
métricas sin ellas; el corpus canónico no cambia.

| Evaluación | Filas con vector en el ajuste | Filas restantes | Efecto en el modelo elegido |
|---|---:|---:|---|
| Desarrollo (otro fold) | 15 de 982, todas negativas | 967 (743/224) | F1 ses. 0,939 → 0,935; FPR ses. 0,212 → 0,231; AP 0,984 → 0,984 |
| Test (desarrollo) | 1 de 359, negativa | 358 (271/87) | TN 59 → 58; FPR 29/88 = 0,330 → 29/87 = 0,333; AP 0,988 → 0,988 |

Sin vectores compartidos, el resto de candidatos queda igual en orden y casi igual en valores (§5 y
§6). Retirar esas filas no altera la selección ni las conclusiones.

## 5. Resultados de desarrollo (fuera de fold, 982 flujos / 66 sesiones)

| Candidato | Umbral | TN | FP | FN | TP | F1 ses. | FPR ses. | FPR flujo | FNR flujo | ROC-AUC flujo | AP flujo |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| prior/uniform | 0,50 | 0 | 239 | 0 | 743 | 0,811 | 1,000 | 1,000 | 0,000 | 0,401 | 0,710 |
| prior/session | 0,50 | 0 | 239 | 0 | 743 | 0,811 | 1,000 | 1,000 | 0,000 | 0,434 | 0,724 |
| LR/uniform | 0,45 | 106 | 133 | 22 | 721 | 0,855 | 0,580 | 0,556 | 0,030 | 0,842 | 0,923 |
| LR/session | 0,30 | 66 | 173 | 2 | 741 | 0,876 | 0,591 | 0,724 | 0,003 | 0,833 | 0,916 |
| RF/uniform | 0,50 | 163 | 76 | 16 | 727 | 0,933 | 0,246 | 0,318 | 0,022 | 0,955 | 0,985 |
| **RF/session** | **0,50** | **166** | **73** | **18** | **725** | **0,939** | **0,212** | **0,305** | **0,024** | **0,954** | **0,984** |

Desarrollo sin las 15 filas con vector en otro fold (967 flujos, 66 sesiones):

| Candidato | TN | FP | FN | TP | F1 ses. | FPR ses. | AP flujo |
|---|---:|---:|---:|---:|---:|---:|---:|
| prior/uniform | 0 | 224 | 0 | 743 | 0,811 | 1,000 | 0,722 |
| prior/session | 0 | 224 | 0 | 743 | 0,811 | 1,000 | 0,735 |
| LR/uniform | 91 | 133 | 22 | 721 | 0,847 | 0,623 | 0,924 |
| LR/session | 52 | 172 | 2 | 741 | 0,870 | 0,623 | 0,916 |
| RF/uniform | 148 | 76 | 16 | 727 | 0,929 | 0,266 | 0,985 |
| RF/session | 151 | 73 | 18 | 725 | 0,935 | 0,231 | 0,984 |

«ses.» = cada sesión aporta lo mismo en total (pesos `1/flujos`); los recuentos son enteros por
flujo. El AUC del prior no es 0,5 porque cada fold tiene una prevalencia de entrenamiento distinta y
el score constante cambia entre folds. **Elegido: RF/session, umbral 0,5**, por F1 ponderado
(0,939 frente a 0,933 de RF/uniform); la diferencia es pequeña y una sola partición no mide su
varianza.

## 6. Test congelado (359 flujos / 22 sesiones; prevalencia de flujo 0,755)

**Modelo exportado (RF/session, umbral 0,5):**

| Vista | TN | FP | FN | TP | Precisión | Recall | F1 | FPR | FNR | ROC-AUC | AP | Brier |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Por flujo | 59 | 29 | 5 | 266 | 0,902 | 0,982 | 0,940 | 29/88 = 0,330 | 5/271 = 0,018 | 0,963 | 0,988 | 0,074 |
| Igual peso por sesión | 5,35 | 1,65 | 0,29 | 14,71 | 0,899 | 0,981 | 0,938 | 0,236 | 0,019 | 0,964 | 0,984 | 0,075 |

Los demás candidatos, ajustados sobre desarrollo y evaluados **después** de registrar la selección
(sin efecto en ella):

| Candidato | Umbral | TN | FP | FN | TP | FPR | FNR | ROC-AUC | AP flujo | AP ses. | F1 ses. |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| prior (ambos) | 0,50 | 0 | 88 | 0 | 271 | 1,000 | 0,000 | 0,500 | 0,755 | 0,682 | 0,811 |
| LR/uniform | 0,45 | 28 | 60 | 5 | 266 | 0,682 | 0,018 | 0,873 | 0,950 | 0,916 | 0,835 |
| LR/session | 0,30 | 13 | 75 | 2 | 269 | 0,852 | 0,007 | 0,818 | 0,920 | 0,923 | 0,843 |
| RF/uniform | 0,50 | 57 | 31 | 6 | 265 | 0,352 | 0,022 | 0,969 | 0,990 | 0,983 | 0,920 |
| **RF/session** | **0,50** | **59** | **29** | **5** | **266** | **0,330** | **0,018** | **0,963** | **0,988** | **0,983** | **0,938** |

Sin la fila de test con vector en desarrollo (358 flujos): prior 0/87/0/271; LR/uniform 27/60/5/266;
LR/session 13/74/2/269; RF/uniform 56/31/6/265; RF/session 58/29/5/266 (TN/FP/FN/TP). AP sin cambios
apreciables.

**Negativos por condición (test; FP / flujos, sesiones):**

| Condición | Etiqueta | FP | Flujos | Sesiones (con error) | Tasa ponderada por sesión |
|---|---|---:|---:|---:|---:|
| N-02 DNS | `NON_AGENT_REFERENCE_SESSION` | 0 | 4 | 1 (0) | 0,000 |
| N-03 TLS | `NON_AGENT_REFERENCE_SESSION` | 4 | 8 | 1 (1) | 0,500 |
| N-04 automatización | `AUTOMATION_NON_AI` | 0 | 2 | 1 (0) | 0,000 |
| N-05 humano | `HUMAN_REFERENCE` | 3 | 22 | 1 (1) | 0,136 |
| N-06 cliente en reposo | `CLIENT_RUNTIME_IDLE` | 21 | 46 | 2 (2) | 0,424 |
| N-07 gestor de paquetes | `BACKGROUND_NOISE` | 1 | 6 | 1 (1) | 0,167 |
| N-01 ruido base | `BACKGROUND_NOISE` | N/D | 0 | 0 | sin soporte en test |

**Positivos (test; FN / flujos):** openai 3/131 (4 sesiones), anthropic 0/91 (5), deepseek 2/49 (6);
ruta `direct_provider_api` 3/222, `direct_deepseek_api` 2/27, `opencode_go` 0/22; escenario F1 2/102,
F2 1/85, F3 2/84.

**Errores por condición, LR frente a RF (test; errores / flujos):**

| Condición | Flujos (sesiones) | Prior | LR/uniform | LR/session | RF/uniform | RF/session |
|---|---:|---:|---:|---:|---:|---:|
| N-02 DNS (FP) | 4 (1) | 4 | 4 | 4 | 0 | 0 |
| N-03 TLS (FP) | 8 (1) | 8 | 8 | 8 | 4 | 4 |
| N-04 automatización (FP) | 2 (1) | 2 | 1 | 0 | 0 | 0 |
| N-05 humano (FP) | 22 (1) | 22 | 6 | 17 | 3 | 3 |
| N-06 cliente en reposo (FP) | 46 (2) | 46 | 35 | 40 | 22 | 21 |
| N-07 gestor de paquetes (FP) | 6 (1) | 6 | 6 | 6 | 2 | 1 |
| openai (FN) | 131 (4) | 0 | 2 | 2 | 3 | 3 |
| anthropic (FN) | 91 (5) | 0 | 0 | 0 | 0 | 0 |
| deepseek (FN) | 49 (6) | 0 | 3 | 0 | 3 | 2 |

La referencia trivial marca todo como positivo. LR reduce poco los FP de controles; RF los reduce en
todas las condiciones salvo N-06, donde sigue fallando en la mitad de los flujos. Los desgloses por
ruta y escenario de cada candidato están en `evaluation.json` → `test.candidate_conditions`.

**Desarrollo, mismo modelo fuera de fold:** FP por condición N-06 58/106 (6/6 sesiones con error),
N-05 11/86, N-07 4/12, N-01 0/3, N-02 0/9, N-03 0/16, N-04 0/7; FN por escenario F3 12/258, F1 4/222,
F2 2/263; por ruta `opencode_go` 5/97, `direct_provider_api` 12/541, `direct_deepseek_api` 1/105.

## 7. Errores

**Concentración (hechos).** Test: 34 errores en 9 de 22 sesiones; las tres sesiones con más errores
suman el 73,5 % (un N-06 con 18 FP de 38 flujos, un N-03 con 4/8, otro N-06 con 3/8). Desarrollo: 91
errores en 24 de 66 sesiones; las tres primeras (todas N-06) suman el 48,4 %. **N-06
(`CLIENT_RUNTIME_IDLE`) aporta 21 de 29 FP en test y 58 de 73 en desarrollo.**

**Patrones sanitizados del test (hechos, medianas por grupo):**

| Grupo | `duration` (s) | `orig_bytes` | `flows_per_60s` |
|---|---:|---:|---:|
| TP | 0,205 | 1.951 | 10 |
| TN | 0,018 | 85 | 6 |
| FP | 0,018 | 37 | 3 |
| FN | 0,000 | 36 | 29 |

Los 29 FP son `outbound`, ninguno con unset. Los FN son flujos muy cortos y pequeños dentro de
sesiones de agente con mucha actividad.

**Hipótesis (no verificadas):** un cliente de IA en reposo mantiene conexiones de telemetría o
comprobación con los mismos servicios que usa al trabajar; su forma de flujo se parece a la de una
sesión de agente, que es justo lo que N-06 debía exponer. Los FN serían tráfico auxiliar (DNS,
conexiones breves) que hereda la etiqueta 1 de su sesión sin ser la actividad del agente.

## 8. D-036: flujos de enlace

**Identificación**, por unión con `conn.log` (`session_id`, `flow_index`, `uid`) y comprobación de
protocolo, tipo ICMP y direcciones; la dirección por sí sola no decide:

| Grupo | Representación Zeek observada | Corpus |
|---|---|---:|
| A | `icmp`, `id.orig_p = 133`, `id.resp_p = 134`, link-local → `ff02::2`, `external` | 14 |
| B | `icmp`, `id.orig_p = 3`, `id.resp_p = 3`, IPv4 host → namespace, `inbound` | 7 |

**Tipo ICMP del grupo A (D-040):** son **solicitudes de router (ICMPv6 tipo 133)**, no anuncios
(134) como decía la extracción de features. Zeek pone en `id.orig_p` el tipo del originador y en `id.resp_p` el tipo
contraparte; la extracción de features leyó el 134 de `id.resp_p`. `tcpdump -r` de la sesión N-01 muestra
`ICMP6, router solicitation` hacia `ff02::2`. B es «destino inalcanzable, puerto UDP 53». El error
era solo de documentación: ninguna feature, etiqueta ni regla de procedencia usa el tipo ICMP, así
que recuentos, artefacto y modelo no cambian.

**Soportes por variante** (corpus; desarrollo; test): 1.341 / 1.327 / 1.334 / 1.320 flujos (todo /
sin A / sin B / sin A ni B); desarrollo 982 / 968 / 976 / 962; test 359 / 359 / 358 / 358 (0 A y 1 B
en test).

| Variante (desarrollo) | Flujos | Sesiones | Flujos +/− | Sesiones +/− | Sesiones vaciadas |
|---|---:|---:|---|---|---|
| todo | 982 | 66 | 743 / 239 | 45 / 21 | — |
| sin A | 968 | 65 | 741 / 227 | 45 / 20 | 1 (`BACKGROUND_NOISE`, N-01: sus 3 flujos son A) |
| sin B | 976 | 66 | 743 / 233 | 45 / 21 | — |
| sin A ni B | 962 | 65 | 741 / 221 | 45 / 20 | 1 (N-01) |

Negativos por condición (sesiones, flujos) en desarrollo: N-01 (1, 3) desaparece sin A; N-02 (2, 9 →
8 sin A); N-04 (3, 7 → 6 sin A); N-05 (5, 86 → 85 sin A, 80 sin B, 79 sin ambos); N-06 (6, 106 → 100
sin A); N-03 (2, 16) y N-07 (2, 12) no cambian. Las condiciones de N-05 y N-06 concentran casi todo el
efecto, y sus FP con RF/session apenas varían (N-05 11 → 8 sin ambos; N-06 58 → 59).

**Sensibilidad en desarrollo** (mismos folds por sesión; filas retiradas de ajuste y evaluación;
umbral congelado de cada candidato). «Común» evalúa todas las variantes sobre las mismas 962 filas:

| Modelo | Variante | Flujos | F1 ses. | FPR ses. | FPR flujo | ROC-AUC | AP flujo | F1 ses. (común) | FPR ses. (común) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| RF/session | todo | 982 | 0,939 | 0,212 | 0,305 | 0,954 | 0,984 | 0,937 | 0,243 |
| RF/session | sin A | 968 | 0,938 | 0,247 | 0,326 | 0,953 | 0,984 | 0,937 | 0,249 |
| RF/session | sin B | 976 | 0,939 | 0,209 | 0,309 | 0,952 | 0,983 | 0,937 | 0,238 |
| RF/session | sin A ni B | 962 | 0,939 | 0,243 | 0,321 | 0,953 | 0,985 | 0,939 | 0,243 |
| LR/session | todo | 982 | 0,876 | 0,591 | 0,724 | 0,833 | 0,916 | 0,871 | 0,659 |
| LR/session | sin A | 968 | 0,873 | 0,641 | 0,744 | 0,830 | 0,919 | 0,872 | 0,650 |
| LR/session | sin B | 976 | 0,874 | 0,593 | 0,725 | 0,829 | 0,916 | 0,872 | 0,651 |
| LR/session | sin A ni B | 962 | 0,873 | 0,640 | 0,742 | 0,825 | 0,918 | 0,873 | 0,640 |

Sobre las mismas filas las variaciones de F1 son ≤ 0,002 y las de FPR ≤ 0,02, por debajo de lo que
una sola partición permite distinguir. La subida de FPR ponderada de «todo» (0,212) a «sin A» (0,247)
viene casi entera de las filas evaluadas: el mismo modelo «todo» medido sin esas filas ya da 0,243,
porque los flujos A (entre ellos la sesión N-01 completa) se clasificaban bien. Retirar filas **no**
recalcula las ventanas del artefacto de features: esto mide incluir esos flujos como ejemplos, no quitar el tráfico antes de
agregar. **Decisión (D-038):** D-036 se mantiene sin regla de filtrado; el modelo canónico se
entrena con todos los flujos.

## 9. Proveedor no visto (experimento secundario, solo desarrollo)

Por ronda se retiran del ajuste (incluidos umbral y preprocesado) todas las sesiones positivas del
proveedor; DeepSeek sale con sus dos rutas. Los controles de desarrollo se reparten de antemano en 3
bloques por estrato; el bloque de la ronda y los controles **vinculados al proveedor** salen del
ajuste y van a la prueba. Vínculo: solo N-06 declara cliente (`agent_client` o, si falta, el método
escrito por `dataset.sh`, «codex/claude/opencode abierto…»): openai 1, anthropic 1, deepseek 4
sesiones de desarrollo. Umbral elegido con 3 folds internos del train de la ronda.

| Ronda | Prueba (+/− sesiones) | Train (+/−) | RF/session AUC | RF/session recall / FPR (umbral interno) | RF/session recall / FPR (0,5) | LR/uniform AUC |
|---|---|---|---:|---|---|---:|
| openai | 11 / 8 | 34 / 13 | 0,798 | 0,483 / 0,175 (0,65) | 0,493 / 0,190 | 0,957 |
| anthropic | 10 / 7 | 35 / 14 | 0,799 | 0,604 / 0,165 (0,60) | 0,677 / 0,236 | 0,778 |
| deepseek | 24 / 10 | 21 / 11 | 0,770 | 0,173 / 0,032 (0,70) | 0,376 / 0,054 | 0,605 |

Métricas por flujo; el resto de combinaciones está en `evaluation.json`. **Conclusión:** el modelo no
generaliza a un proveedor que no vio: el recall cae de 0,98 a 0,17–0,60. Ningún candidato es
estable en las tres rondas (LR/uniform conserva AUC 0,957 sin openai pero baja a 0,605 sin
deepseek). No son tres proveedores independientes: el cliente, el fixture y la red son compartidos,
y N-02/N-03, que tocan los dominios de los cuatro servicios, quedan en el ajuste de todas las rondas.

## 10. Importancia y correlación

Permutation importance (10 repeticiones, semilla 20261205, caída de average precision con igual
peso por sesión) sobre el test con el modelo final, y media de los modelos de cada fold de
desarrollo sobre su validación:

| Feature | Test (media ± dt) | Desarrollo (media ± dt entre folds) |
|---|---:|---:|
| `orig_bytes` | 0,046 ± 0,009 | 0,043 ± 0,011 |
| `duration` | 0,021 ± 0,007 | 0,029 ± 0,011 |
| `packets_per_second` | 0,017 ± 0,003 | 0,019 ± 0,009 |
| `resp_bytes` | 0,016 ± 0,002 | 0,013 ± 0,004 |
| `flows_per_60s` | 0,009 ± 0,002 | 0,007 ± 0,001 |
| `bytes_ratio` | 0,008 ± 0,002 | 0,008 ± 0,002 |
| `unique_destinations_60s` | 0,006 ± 0,001 | 0,004 ± 0,003 |
| `orig_pkts` | 0,006 ± 0,002 | 0,007 ± 0,002 |
| `resp_pkts` | 0,003 ± 0,001 | 0,002 ± 0,003 |
| `unique_ports_60s` | 0,002 ± 0,001 | 0,003 ± 0,001 |
| `packets_ratio` | 0,001 ± 0,000 | 0,000 ± 0,001 |

Las caídas son pequeñas porque las features de volumen son redundantes (Spearman en desarrollo:
`orig_pkts`–`resp_pkts` 0,96, `resp_pkts`–`resp_bytes` 0,95, `orig_bytes`–`resp_bytes` 0,92,
`resp_pkts`–`orig_bytes` 0,91, `orig_pkts`–`resp_bytes` 0,88, `orig_pkts`–`orig_bytes` 0,87):
permutar una deja la información en las otras. El orden es estable entre desarrollo y test. No se
usó para retocar el modelo.

## 11. Calibración

El score es `predict_proba` de un bosque: proporción ponderada de árboles, **no** una probabilidad
calibrada. Brier en test 0,074. Fiabilidad en test (flujos):

| Score | Flujos | Score medio | Fracción positiva |
|---|---:|---:|---:|
| [0,0; 0,2) | 28 | 0,119 | 0,036 |
| [0,2; 0,4) | 31 | 0,288 | 0,129 |
| [0,4; 0,5) | 5 | 0,442 | 0,000 |
| [0,5; 0,6) | 11 | 0,567 | 0,545 |
| [0,6; 0,8) | 26 | 0,721 | 0,538 |
| [0,8; 1,0] | 258 | 0,953 | 0,953 |

La zona 0,5–0,8 acierta la mitad de las veces. Las fracciones heredan la prevalencia del experimento
(75 % de flujos positivos), muy superior a la de una red real.

## 12. Validez y limitaciones

- **Offline:** clasifica flujos **terminados** (`duration`, bytes y paquetes al cierre). No hay
  evidencia de decisión antes de la conexión ni en el primer paquete.
- **Sesgo de escenario y ruta:** los 60 positivos son tres tareas fijas (F1–F3) en un mismo
  laboratorio, namespace, fixture y día. Un agente con otras tareas, herramientas o red queda fuera de
  lo medido; la ronda de proveedor no visto ya muestra la caída.
- **Controles escasos:** 7 sesiones negativas en test, 1–2 por condición; N-01 sin soporte en test.
  Las tasas por condición son descriptivas.
- **Una sola partición:** no se ha estimado la varianza entre particiones; las diferencias de 0,01
  entre candidatos no son concluyentes. El umbral y la selección usan los mismos scores fuera de fold,
  así que las cifras de desarrollo del elegido son optimistas; el test es la estimación honesta.
- **Etiqueta heredada:** FN y FP mezclan error del modelo y ruido de la etiqueta de sesión.
- **Entorno:** el bundle solo carga con la misma versión de scikit-learn y la misma minor de Python y
  NumPy; si no, hay que reentrenar (`make train`).

## 12b. Valoración (revisión del usuario, 2026-12-06)

| Indicador | Resultado | Valoración |
|---|---:|---|
| ROC-AUC de test | 0,963 | Muy buena discriminación dentro del experimento |
| Recall | 0,982 (266/271) | Excelente con proveedores representados en el entrenamiento |
| Precisión | 0,902 | Buena, condicionada por la prevalencia alta de positivos (0,755) |
| FPR por flujo | 0,330 (29/88) | Deficiente |
| FPR con igual peso por sesión | 0,236 | Deficiente |
| FPR en clientes de IA en reposo (N-06) | 0,457 (21/46) | Muy deficiente |
| Recall con openai no visto | 0,48 | Deficiente |
| Recall con anthropic no visto | 0,60 | Insuficiente |
| Recall con deepseek no visto | 0,17 | Muy deficiente |
| Reproducibilidad | Mismo `model_version` y scores idénticos entre procesos | Excelente |

Conclusión: discrimina bien dentro de lo medido, pero no sirve como mecanismo autónomo de decisión
(D-039).

## 13. Recomendación para el motor de políticas

**Afirmación que sostiene la evidencia:** en este laboratorio, sobre flujos completados de las tres
tareas medidas, el score separa bien las sesiones de agente de los controles (ROC-AUC de test 0,963),
pero con el umbral exportado marca como agente un tercio de los flujos de control (FPR 29/88) y casi
la mitad de los de un cliente de IA en reposo (21/46), y pierde la mayor parte del recall ante un
proveedor no visto.

- **D-039:** la clase o el score ML solo pueden producir `ALERT` o `REVIEW` en una regla
  «agent-like estadística» con umbral explícito, separada de las reglas deterministas y marcada en la
  UI como estimación. Nunca `BLOCK`, y nunca `ALLOW` frente a una regla determinista.
- No presentar el score como «es mi agente» ni como probabilidad.
- Tratar `ModelNotFoundError` e `IncompatibleModelError` como «sin clasificación ML»: la política
  continúa sin la regla ML y lo registra; nunca reentrenar desde el motor de políticas.

**Contrato para el motor de políticas:**

```python
from aigate.models.inference import (
    load_bundle,
    predict,
    ModelNotFoundError,
    IncompatibleModelError,
    InvalidInputError,
)

bundle = load_bundle()  # models/flow-classifier; verifica antes de deserializar
result = predict(bundle, frame)  # frame: DataFrame con MODEL_FEATURES, en ese orden
# result (mismo índice y orden): score [0,1], predicted_class (score >= threshold),
#                                threshold, model_version, contract_id
```

CLI: `python -m aigate.models.inference --input flows.tsv` (exit 2 = modelo ausente,
3 = incompatible, 4 = entrada inválida) y `--describe`. El motor de políticas no necesita etiquetas ni el artefacto de features.

## 14. Reproducción

```bash
make features   # o comprobar el artefacto existente (huella 037c8daa…)
make train      # → models/flow-classifier/, ≈40 s
.venv/bin/python -m aigate.models.inference --describe
```

Pasos completos y salidas esperadas: `docs/DATA_PROCESS.md` §12.
