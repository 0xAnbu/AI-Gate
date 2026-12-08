# Consola web

> La consola es una aplicación React servida por el servidor único de AIGate. El mapa de edición está en [`FRONTEND_GUIDE.md`](FRONTEND_GUIDE.md); el contrato que consume, en [`API_CONTRACT.md`](API_CONTRACT.md).

## Qué es

`python -m aigate.api --port 8501` (o `make dashboard`, o el launcher de un comando) arranca **un solo proceso** que sirve:

| Ruta | Contenido |
|---|---|
| `/api/v1/**` | la API versionada |
| `/` y rutas de cliente (`/trafico`, `/reglas`, …) | el SPA compilado (`frontend/dist/`) |
| `/aigate-build.json` | manifiesto del artefacto servido (integridad y versión) |
| `/api/v1/system/health` | salud e identidad de la instancia |

El servidor recalcula los hashes del artefacto antes de servirlo: un `dist/` editado a mano, incompleto o de otra versión del contrato se rechaza con `503 frontend_incompatible`.

## Vistas

| Vista | Ruta | Qué hace |
|---|---|---|
| Sistema | `/system` | plataforma, transporte y estado de cada capacidad |
| Tráfico | `/trafico` | fuentes, monitorización, decisiones, evidencias, replay |
| Reglas | `/reglas` | borrador, validación, revisiones, simulación |
| Enforcement | `/enforcement` | estado del helper, preparación, confirmación, journal |
| Ejecución | `/execution` | identidad del contexto (cgroup / Job Object) |
| Verificación | `/verification` | verificación independiente y evidencias vigentes frente a históricas |
| Historial | `/history` | operaciones y evidencias registradas |

Regla que atraviesa todas: **consultar no muta**. El refresco del estado del helper es una acción explícita del operador, y ninguna vista reinterpreta el significado de un estado de seguridad.

## Retirada de la consola anterior

La consola Streamlit se retiró al alcanzar la paridad (ticket #28). `python -m aigate.dashboard` sigue existiendo como **alias de compatibilidad**: delega en el mismo servidor y no contiene interfaz ni lógica. La documentación histórica de esa capa vive en el historial de Git; el sistema de diseño que definió sigue vigente en [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) y en `frontend/src/styles/`.
