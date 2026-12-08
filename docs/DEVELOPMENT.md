# Desarrollo

> Tres flujos independientes: backend sin Node.js, frontend sin Python, y el conjunto completo en un solo comando.

## Requisitos

| Pieza | Versión | ¿La necesita el usuario final? |
|---|---|---|
| Python | 3.14 | No: la crea el launcher en `.venv` |
| Node.js | 24 | Solo para desarrollar y compilar el frontend. **Nunca** en ejecución ordinaria |

## Backend

```bash
# entorno completo (crea .venv con las versiones fijadas e instala el paquete)
bash linux-launcher.sh --no-demo      # o: python -m venv .venv && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/pip install -e .

# calidad: exactamente lo que corre el CI
make lint && make format-check && make test

# servidor único (API + frontend compilado) en 127.0.0.1:8501
.venv/bin/python -m aigate.api --port 8501

# contrato vivo
curl -s http://127.0.0.1:8501/api/v1/openapi.json | jq '.paths | keys'
```

El backend no necesita Node.js, ni el código fuente del frontend, ni privilegios, ni kernel preparado para sus pruebas: `pytest` corre entero como usuario ordinario.

## Frontend

```bash
cd frontend
npm ci

npm run dev          # contra el backend real en 127.0.0.1:8501 (proxy local, recarga rápida)
npm run dev:mock     # sin Python, sin helper, sin corpus: MSW responde con el contrato real

npm test             # Vitest + Testing Library
npm run typecheck
npm run lint
npm run build        # produce dist/ con su manifiesto de integridad
npm run check:bundle # recalcula hashes: detecta un dist/ editado a mano
npm run gen:api      # regenera tipos y snapshot del contrato
npm run check:api    # falla si el contrato commiteado no coincide con el backend
```

El modo mock es explícito y visible, no se distribuye en producción y no puede activar operaciones reales.

## Contrato

Un solo autor: los esquemas Pydantic del backend. Los tipos TypeScript se derivan del OpenAPI.

```bash
cd frontend && npm run gen:api     # tras cambiar un esquema
npm run check:api                  # lo que valida el CI
```

## Pruebas

| Qué | Comando | Dónde corre |
|---|---|---|
| Dominio, aplicación, API y fronteras | `make test` | local y CI (Linux + Windows) |
| Frontend (componentes, features, mocks) | `cd frontend && npm test` | local y CI |
| Contrato y artefacto compilado | `npm run check:api && npm run check:bundle` | CI |
| Arranque real sin Node.js ni privilegios | job `launcher` del CI | CI (Linux y Windows) |

## Ejecución ordinaria (usuario final)

```bash
bash linux-launcher.sh          # Linux
pwsh -File windows-launcher.ps1 # Windows
```

El launcher crea o reutiliza `.venv`, comprueba herramientas, inicializa el almacén, prepara el demostrador y sirve la consola. No instala Node.js, no compila, no pide privilegios y no instala el helper: eso es un paso administrativo separado (`docs/HANDOFF.md`).

Los recursos compilados (`frontend/dist/`) están versionados para que un clon limpio arranque sin Node.js; su manifiesto permite detectar un artefacto editado a mano o incoherente.

## Compatibilidad durante la transición

`python -m aigate.dashboard` y `make dashboard-compat` siguen disponibles como **alias** del servidor único: no son una segunda interfaz ni una segunda lógica, solo el nombre histórico del comando. Streamlit ya no es una dependencia.
