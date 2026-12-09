# RELEVO — qué queda y cómo se retoma

Documento de traspaso de la migración a consola única React/TypeScript. Estado de partida:
`8e737ef` (rama `refactor/react-controlled-migration-pr`, PR #30), sobre el baseline `1f8e06b`. El informe de lo entregado es
`docs/refactor/FINAL_REPORT.md`; aquí sólo va lo que **no** está cerrado y cómo continuarlo.

## 1. Lo que queda, por orden de valor

| # | Qué | Estado | Cómo retomarlo | Dueño |
|---|---|---|---|---|
| 1 | **F40 — launcher Windows real** | BLOCKED (sin host) | En una máquina Windows: `pwsh -File windows-launcher.ps1`, comprobar salud en `http://127.0.0.1:8501/api/v1/system/health`, que el artefacto se sirve y que no se requiere Node. Registrar el run y pasar F40 a VALIDATED en `docs/refactor/MIGRATION_MATRIX.md` (la §7 la genera `parity.sh`). | host Windows |
| 2 | **Q08 — multiplataforma Windows/WFP** | BLOCKED | Con el helper WFP instalado: preparar/confirmar APPLY, verificar el bloqueo con sondas reales, rollback y limpieza por named pipe. Sin eso, Windows sigue acreditado sólo por CI. | host Windows + helper |
| 3 | **X02 / X03 — corpus E4 y bundle E5** | BLOCKED | Aportar el corpus privado, `make features` y `make train`, y volver a sellar los hashes del bundle. Sin bundle el producto funciona en MONITOR determinista. | datos privados |
| 4 | **`r-conflict` (1 de 88 pasos)** | declarado | Provocar el 409 real del diálogo de conflicto con un doble en `frontend/e2e/tours.mjs` y cerrar 88/88. | tutoriales |
| 5 | **Frontera sudo/sudoers + helper root** | pendiente | Clon revisado bajo custodia de root (`docs/HANDOFF.md` D-047), instalar el helper, ejecutar APPLY/verificación/rollback como usuario ordinario. | operador con privilegios |
| 6 | **`systemd-run` real** | pendiente | Ejecutar el arranque con identidad de ejecución en un host con systemd y comprobar el chip de contexto. | ejecución |

## 2. Advertencias de entorno (errores caros de redescubrir)

| Advertencia | Detalle |
|---|---|
| **Venv editable ajeno** | El `.venv` de este worktree tiene la instalación editable apuntando a **otro** checkout. Todo script debe ejecutar con `PYTHONPATH=<repo>/src`; si no, mide otro árbol. Los arneses ya lo fijan. |
| **Node sólo para construir** | `export PATH=/home/kali/.local/node24/bin:$PATH` para `make bundle` y los arneses. El servidor y los gates `server`/`launchers` deben correr con Node **fuera** del `PATH`: es parte de lo que acreditan. |
| **`/tmp` pequeño (1,9 GB)** | El arnés visual aborta si quedan menos de 400 MB; limpiar `/tmp` antes de los gates largos. |
| **Suites sensibles a carga** | Con 30+ workers, tres pruebas con temporizadores de 5 s fallaron una vez y pasaron en aislamiento: ejecutar vitest con `--maxWorkers=2`, como el CI. |
| **Workflow ya publicado** | `.github/workflows/tests.yml` está en la rama desde `a9263f1`; el bloqueo del token sin scope `workflow` quedó resuelto. No hace falta el procedimiento de `docs/refactor/ci/README.md`. |

## 3. Cómo re-ejecutar la acreditación sin repetir trabajo

```bash
export PATH=/home/kali/.local/node24/bin:$PATH
cd /home/kali/Development/wt/aigate-delivery

bash .aigate-evidence/T18/final_checks.sh    # python + frontend + servidor sin Node + no_streamlit + arquitectura
bash .aigate-evidence/T18/final_parity.sh    # matriz en lectura + visual 44/44 + tutoriales
```

Los arneses visuales y de tutoriales se **reutilizan por semántica**: si entre el SHA sellado y HEAD
sólo cambian documentos y textos, la evidencia sigue valiendo; cualquier cambio en `frontend/`,
`src/`, `scripts/` o `tests/` obliga a repetir el arnés (`REUSE=0` fuerza la repetición).

## 4. Qué no debe reinterpretarse

- El baseline `1f8e06b` es inmutable y las capturas de T00 están congeladas: **no se actualizan
  snapshots para tapar diferencias**.
- Los estados de la matriz son por fila y con evidencia ejecutable: una fila IMPLEMENTED o BLOCKED
  no se convierte en VALIDATED sin su ejecución real.
- Un doble nunca acredita enforcement. El tramo privilegiado real se acredita sólo en `lab.sh`.
- `docs/refactor/**` es el registro de la migración: puede nombrar lo retirado. La documentación
  viva no, y el gate `no_streamlit` lo comprueba.

## Convención de SHA (para no inducir a error)

- **SHA de entrega (código)**: `8e737ef`, acreditado por el run **48400374829** (8 jobs en verde).
- **Cabeza de la rama**: puede ser posterior; los commits que siguen a `8e737ef` son **solo documentación**
  y no cambian código. La correspondencia exacta run↔SHA, con la ejecución de cada uno, está en
  `.aigate-evidence/T18/ci_status.md`.
- Los números de diff citados en `FINAL_REPORT.md` se miden sobre `1f8e06b..8e737ef`.
