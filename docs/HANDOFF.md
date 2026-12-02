# HANDOFF — AIGate

> Punto exacto de reanudación tras ejecutar la Entrega 4.
>
> Actualizado: 2026-12-02
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`

---

## ENTREGA ACTUAL

**Entrega 4 — Feature engineering y preprocesado: ejecutada, pendiente de aprobación.**
No se ha empezado la Entrega 5.

Rama `entrega-4-ingeniria-de-caracteristicas` sobre `10da878` (merge del PR #2 «Entrega 3»).
Todo el trabajo de E4 está **sin commitear**; no hay push ni PR.

## ESTADO

- `make features` construye y publica `data/processed/features/` (privado, ignorado por Git):
  98 manifiestos, 88 sesiones (60/28), `X` (1341, 11), `y` 1014/327, 88 grupos.
- Dos ejecuciones dan TSV idénticos byte a byte y la misma `content_fingerprint`.
- 151 tests en verde.

## FUNCIONALIDADES COMPLETADAS (E4)

1. **Corrección de ventanas:** salida alineada con el orden físico de `conn.log`, intervalo cerrado
   `[t-60 s, t]` en microsegundos y empates simétricos. Antes, 1.193 de 1.341 filas tenían las
   ventanas de otro flujo.
2. **Parser endurecido:** cabecera validada, campo ausente ≠ unset, valores imposibles rechazados
   con fichero, línea y campo; `require_fields` para `conn.log`.
3. **Dirección** respecto a un perímetro explícito (IPv4/IPv6), solo como QA.
4. **Reconciliación** del snapshot con la selección derivada de manifiestos, integridad con
   `logs_sha256`, recuentos de `conn.log` y `ns_ip` dentro del perímetro.
5. **Duplicados** separados en cuatro tipos; QA descriptiva con avisos y limitaciones.
6. **Artefacto** con publicación atómica, huellas, relectura tipada (`load_artifact`) y `make features`.
7. `sanitize_dataset.py verify` falla si no hay manifiestos.

## ARCHIVOS CREADOS

```text
src/aigate/features/{direction,quality,export}.py
tests/unit/test_{alignment,direction,export,quality}.py
```

## ARCHIVOS MODIFICADOS

```text
Makefile, README.md, scripts/sanitize_dataset.py
src/aigate/features/{dataset,windows,zeek}.py
tests/unit/test_{dataset_features,windows,zeek_parser}.py
docs/{FEATURES,PROJECT_CONTEXT,PROJECT_STATUS,HANDOFF,DECISIONS}.md
```

**Artefacto privado generado (ignorado por Git):** `data/processed/features/`.

## TESTS EJECUTADOS

```bash
make check
make features && make features          # misma content_fingerprint
python scripts/sanitize_dataset.py verify
```

## RESULTADOS

Ver `docs/PROJECT_STATUS.md` §4 (bloque «Entrega 4») y `docs/FEATURES.md` §3.2, §8–§10.

## PROBLEMAS CONOCIDOS

| # | Problema | Impacto |
|---|---|---|
| 1 | 21 flujos de enlace (14 ICMPv6 RA, 7 ICMP tipo 3) dentro de `X` | Ruido del laboratorio en ambas clases; propuesta pendiente |
| 2 | Desequilibrio 1014:327 y sesiones de 2 a 49 flujos | Requiere peso o agregación por sesión en E5 |
| 3 | Siete condiciones con menos de 5 sesiones | Métricas por condición solo descriptivas |
| 4 | 55 flujos con `duration`/bytes unset → 0 | Indistinguibles de un 0 real dentro de `X` |
| 5 | `packets_per_second` hasta ≈ 90 909 (flujos < 1 ms) | Sin recortar; tratamiento en E5 |
| 6 | `HUMAN_REFERENCE` heterogénea, `BACKGROUND_NOISE` escaso | D-031, D-032 |
| 7 | ISCXVPN2016 no incorporado | Falta la referencia externa |
| 8 | `ip_forward = 1` en el host (heredado de E3, no verificado en E4) | Requiere `sudo` del usuario |

## DECISIONES PENDIENTES

Propuestas 6–9 de `DECISIONS.md` (semántica de ventana, perímetro por defecto, artefacto v1, flujos
de enlace), más peso por sesión e ISCXVPN2016.

## INTERVENCIONES HUMANAS PENDIENTES

1. Revisar y aprobar E4 (y las propuestas 6–9).
2. Commit de los cambios de E4 y PR.
3. `sudo ./scripts/lab_session.sh down s01` si `sysctl net.ipv4.ip_forward` sigue en `1`.

## SIGUIENTE ENTREGA

**Entrega 5 — Modelo base**, solo tras aprobar E4: escalado dentro de cada fold,
`GroupKFold`/split por sesión, peso por sesión y métricas por condición.

## PRIMERA ACCIÓN RECOMENDADA

```bash
cd /home/kali/Development/Firewall/AI-Gate
make check
make features
.venv/bin/python -c "from aigate.features.export import load_artifact; \
X, y, g, c, s = load_artifact(); print(X.shape, y.value_counts().to_dict(), g.nunique())"
```

Debe imprimir `(1341, 11) {1: 1014, 0: 327} 88` y la huella
`037c8daab91979df6633e1a08d7116414b8b63704d2ad2e75de81f9c4b141db1`.

---

## Recuperación del entorno

```bash
git switch entrega-4-ingeniria-de-caracteristicas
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
- No emparejar salidas de ventanas con filas por posición sin el contrato de orden de `windows.py`.
- No escribir el artefacto a mano: solo `make features` (publicación atómica y huellas).
- No usar IP, puerto, SNI, dominio, `session_id` ni timestamps como predictores.
- No dividir una sesión entre entrenamiento y test.
- No arreglar el desbalance duplicando sesiones ni con SMOTE.
- No registrar en `DECISIONS.md` nada que no esté aprobado.
- No dejar `ip_forward=1` ni la tabla `inet aigate_lab` tras una captura.
