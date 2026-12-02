# HANDOFF — AIGate

> Punto exacto de reanudación tras ejecutar la Entrega 4.
>
> Actualizado: 2026-12-02
> Repositorio: `/home/kali/Development/Firewall/AI-Gate`

---

## ENTREGA ACTUAL

**Entrega 4 — Feature engineering y preprocesado: ejecutada; propuestas aprobadas (D-033…D-036).**
Pendiente de commit y merge. No se ha empezado la Entrega 5.

Rama `entrega-4-ingeniria-de-caracteristicas`: `eabed09 entrega 4` publicado en `origin`. Encima,
**sin commitear**, el endurecimiento previo al merge: `export.py` (destinos protegidos),
`test_export.py` (relectura exacta), `test_export_paths.py` (nuevo) y la documentación de D-033…D-036.

## ESTADO

- `make features` construye y publica `data/processed/features/` (privado, ignorado por Git):
  98 manifiestos, 88 sesiones (60/28), `X` (1341, 11), `y` 1014/327, 88 grupos.
- Dos ejecuciones dan TSV idénticos byte a byte y la misma `content_fingerprint`.
- La relectura (`load_artifact`) reproduce `X`, `y` y `groups` con igualdad exacta
  (`check_exact=True`), también en el corpus real, con pandas 3.1.1.
- `write_artifact()` valida el destino sobre rutas resueltas antes de mover o borrar nada (D-035).
- 169 tests en verde.

### Registro de la última ejecución (2026-12-02)

| Dato | Valor |
|---|---|
| Comando | `make features` → `data/processed/features/` |
| `content_fingerprint` | `037c8daab91979df6633e1a08d7116414b8b63704d2ad2e75de81f9c4b141db1` |
| `features.tsv` sha256 | `c77a0b6917f6994bf3f2e26bf95b6c8cde47f27d441815a5d825146b4df281ea` |
| `context.tsv` sha256 | `5e0f860b8774f0390c159801d5cb56723a1f533d342ee169b1e94f0ed961899e` |
| Manifiestos | 98: 60 agente + 28 control aceptados; 8 pilotos y 2 controles vacíos excluidos |
| Sesiones / grupos | 88 (60 positivas, 28 negativas) |
| `X` | (1341, 11) |
| `y` | 1 = 1.014 filas, 0 = 327 filas |
| Dirección (`/32`) | 1.320 `outbound`, 7 `inbound`, 14 `external`, 0 `internal`, 0 `unknown` |
| Duplicados | 0 sesiones, 0 `uid`, 0 capturas; 3 vectores `X` repetidos (17 filas), 0 entre clases |
| `make check` | Ruff y formato correctos, 169 passed |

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
8. Destinos de salida protegidos: solo destino nuevo, directorio vacío o artefacto propio; se
   rechazan entradas, ancestros, interior de entradas, enlaces y contenido ajeno; los respaldos
   preexistentes no se tocan.

## ARCHIVOS CREADOS

```text
src/aigate/features/{direction,quality,export}.py
tests/unit/test_{alignment,direction,export,export_paths,quality}.py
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
| 1 | 21 flujos de enlace (14 ICMPv6 RA, 7 ICMP tipo 3) dentro de `X` | Conservados por D-036; sensibilidad en E5 |
| 2 | Desequilibrio 1014:327 y sesiones de 2 a 49 flujos | Requiere peso o agregación por sesión en E5 |
| 3 | Siete condiciones con menos de 5 sesiones | Métricas por condición solo descriptivas |
| 4 | 55 flujos con `duration`/bytes unset → 0 | Indistinguibles de un 0 real dentro de `X` |
| 5 | `packets_per_second` hasta ≈ 90 909 (flujos < 1 ms) | Sin recortar; tratamiento en E5 |
| 6 | `HUMAN_REFERENCE` heterogénea, `BACKGROUND_NOISE` escaso | D-031, D-032 |
| 7 | ISCXVPN2016 no incorporado | Falta la referencia externa |
| 8 | `ip_forward = 1` en el host (heredado de E3, no verificado en E4) | Requiere `sudo` del usuario |

## DECISIONES PENDIENTES

Aprobadas: D-033 (ventana), D-034 (perímetro `/32`), D-035 (artefacto), D-036 (flujos de enlace).
Siguen pendientes el peso por sesión e ISCXVPN2016.

## INTERVENCIONES HUMANAS PENDIENTES

1. Commit del endurecimiento previo al merge, PR y merge (no realizados por el agente).
2. `sudo ./scripts/lab_session.sh down s01` si `sysctl net.ipv4.ip_forward` sigue en `1`.

## SIGUIENTE ENTREGA

**Entrega 5 — Modelo base**, tras el merge de E4: escalado dentro de cada fold,
`GroupKFold`/split por sesión, peso por sesión y métricas por condición.

**Obligatorio en E5 (D-036): análisis de sensibilidad separado para los flujos de enlace.**

- Grupo A: 14 anuncios de router ICMPv6 (tipo 134, link-local → multicast, `direction = external`),
  en 2 sesiones de agente y 12 de control.
- Grupo B: 7 ICMP «destino inalcanzable» (tipo 3, host → namespace, `direction = inbound`), en
  `HUMAN_REFERENCE`.
- Comparar con los mismos folds por sesión: todo incluido, sin A, sin B, sin A ni B. Informar de las
  métricas globales y por condición, y decidir una regla declarada solo con esa evidencia.
- Las filas se identifican en `context.tsv` por `direction` (y protocolo/tipo ICMP en `conn.log`);
  nunca por IP como predictor.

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
