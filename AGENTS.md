# AGENTS.md — AIGate

Consola de políticas y enforcement de firewall. Núcleo Python (`src/aigate/`), consola web en migración de Streamlit a React + FastAPI.

## Campaña activa: desacoplamiento frontend/backend

- **Spec:** issue #11 en `0xAnbu/AI-Gate` (`spec`, `refactor`). Es la autoridad sobre el diseño.
- **Trabajo:** 17 tickets verticales con dependencias nativas (#12–#28). Trabaja el **frontier**: el primer ticket abierto cuyos bloqueadores estén cerrados.
- **Mandato externo:** `REFACTOR.md`, en el directorio padre del clon. Sus fases §20 y criterios §22 son la lista de cierre; nada se declara hecho sin evidencia ejecutada.
- **Tracker y etiquetas:** `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`.

## Fronteras de edición

| Ámbito | Rutas | No toca |
|---|---|---|
| Núcleo | `src/aigate/{capture,features,models,policy,enforcement,execution,platform}` | UI, HTTP, estado de vista |
| Aplicación | `src/aigate/application/` | frameworks visuales, SQL, sockets |
| API | `src/aigate/api/` | lógica de negocio (delega en `application/`) |
| Frontend | `frontend/` | ficheros del servidor, comandos, helper |
| Compatibilidad | `src/aigate/dashboard/` | lógica nueva (solo adaptador) |

Streamlit solo puede importarse dentro de `src/aigate/dashboard/`. El dominio nunca importa FastAPI, Streamlit ni componentes HTTP. El helper privilegiado no incorpora dependencias web. Sin dependencias circulares y sin duplicar lógica de negocio entre Python y TypeScript.

## Contratos que no se rompen

- Comandos: `bash linux-launcher.sh`, `pwsh -File windows-launcher.ps1`, `make up`, `make dashboard`, `make dashboard-lab`, `python -m aigate.dashboard`.
- CLI con sus códigos de salida: `python -m aigate.policy`, `-m aigate.execution`, `-m aigate.models.inference`, `scripts/e9_demo.py`.
- Variables de entorno y rutas por defecto (`AIGATE_POLICY_STORE`, `AIGATE_CONSOLE_DIR`, `AIGATE_TRANSPORT`, `var/policy`, `var/console`, `models/flow-classifier`, `data/processed`).
- Formatos persistidos: revisiones, `state.json`, `confirmations/`, `operations/`, `evidence/`, `execution.json`, manifests, datasets, modelos. Sin migración silenciosa.
- Garantías de enforcement: una confirmación = una petición; resultado desconocido nunca se reconvierte en otra operación.

## Pruebas obligatorias antes de cerrar un ticket

```bash
make lint && make format-check && make test     # o: .venv/bin/python -m pytest
cd frontend && npm ci && npm run lint && npm run typecheck && npm test
```

- Añadir prueba que falle sin el cambio y pase con él. No se reduce cobertura existente: las pruebas de vista se migran o se justifica su retirada.
- Backend sin Node.js; frontend sin Python (modo mock). Nunca declarar validado lo que solo pasó con dobles.

## Seguridad

Loopback exclusivo, usuario ordinario, mismo origen para API y SPA, validación de `Host`/`Origin`, CSRF en mutaciones, sesión local que no dependa de CORS, sin CORS permisivo, sin rutas de fichero ni comandos provistos por el navegador, límites de tamaño en uploads, sin secretos en código, tests, logs ni commits. La disponibilidad de un botón no autoriza nada: el backend re-verifica capacidades y precondiciones en cada operación. La consola no se ejecuta elevada y el launcher no instala el helper.
