# ARCHITECTURE — AIGate

> Monolito modular con frontend desacoplado. Spec: issue #11. Punto de partida y matriz de migración: `docs/refactor/`.

## Principio rector

Cambiar la estética no exige entender el firewall; cambiar el firewall no exige entender la interfaz. Todo lo demás se deriva de eso.

## Capas y dirección de dependencias

```text
frontend (React/TS)  →  api (HTTP)  →  application (casos de uso)  →  dominio (núcleo)
                                              ↓
                                   puertos de infraestructura  →  implementaciones
```

Reglas comprobadas por `tests/unit/test_architecture_boundaries.py`, que falla en CI:

| Regla | Comprobación |
|---|---|
| Streamlit solo en el adaptador de compatibilidad | ningún módulo fuera de `aigate.dashboard` importa `streamlit` |
| Dominio y aplicación sin frameworks web | ningún módulo de `aigate.{capture,features,models,policy,enforcement,execution,platform,application}` importa `fastapi`, `starlette`, `uvicorn` ni `streamlit` |
| Helper privilegiado sin dependencias web | `enforcement/{helper,winhelper,winpipe,nft,wfp,engine_nft}.py` y adaptadores de plataforma limpios |
| Rutas sin lógica de negocio | `api/routes/**` solo importa `aigate.api.*` y `aigate.application.*` |
| Aplicación sin dependencia de la API | `application/**` no importa `aigate.api` |
| Sin ciclos | grafo de imports en tiempo de importación sin ciclos (los imports perezosos por plataforma no cuentan) |

## Paquetes

| Paquete | Responsabilidad | No hace |
|---|---|---|
| `aigate.api` | Contrato versionado `/api/v1`, esquemas Pydantic, seguridad local, traducción de errores | lógica de negocio, acceso a ficheros del sistema, ejecución de comandos |
| `aigate.application` | Casos de uso, configuración del servidor, composición (facade), puertos | HTTP, Streamlit, decisiones de presentación |
| `aigate.policy` | Motor determinista + ML, almacén de revisiones, evidencias de evento | presentación |
| `aigate.enforcement` | Traducción a nftables/WFP, cliente y helper, acreditación de ámbito | HTTP |
| `aigate.execution` | Identidad verificable del contexto de ejecución (cgroup v2 / Job Object) | HTTP |
| `aigate.capture`, `aigate.features`, `aigate.models` | Captura, features y modelo | presentación |
| `aigate.platform` | Única costura de sistema operativo: nombre, capacidades, elevación, rutas, cerrojos, confianza | producto |
| `aigate.dashboard` | Adaptador de compatibilidad (`python -m aigate.dashboard`, re-exports) hasta el ticket #28 | segunda interfaz, segunda lógica |

## Servidor único

Un único proceso Python (uvicorn) sirve:

- la API bajo `/api/v1/`;
- el frontend compilado en el mismo origen y puerto (8501 por defecto);
- la navegación de cliente sin interceptar rutas de API ni ficheros inexistentes;
- la salud identificable en `/api/v1/system/health` (sustituye a `/_stcore/health`).

Precondiciones de arranque, conservadas del contrato anterior: solo loopback, usuario ordinario, nunca elevado salvo sandbox ya autorizado, puerto en rango.

## Seguridad de la superficie HTTP

`aigate.api.security` concentra la admisión, en este orden:

1. **`Host`** debe ser un nombre local conocido → corta DNS rebinding.
2. En mutaciones (`POST/PUT/PATCH/DELETE`), **`Origin`** debe ser local.
3. En mutaciones, cookie de sesión `HttpOnly` + `SameSite=Strict` y cabecera `x-aigate-csrf` igual al HMAC del secreto de proceso sobre el identificador de sesión → corta CSRF y peticiones directas sin sesión.
4. Cabeceras defensivas en toda respuesta, también en errores.

Límite declarado: loopback, CSRF y cookies **no** aíslan de un proceso local hostil. La separación operador/agente no confiable exige una frontera acreditada que este producto no tiene y no se declara resuelta.

## Estados que nunca se confunden

| Concepto | Dónde se decide | Cómo se representa |
|---|---|---|
| Decisión de política | motor | resultado de MONITOR/SIMULATE |
| Regla instalada | enforcement | plan aplicado y reconciliado |
| Bloqueo verificado | verificación independiente | evidencia vigente con sonda |
| Evidencia histórica | verificación | evidencia con instante y estado de vigencia separado |
| Estado desconocido | journal de operaciones | operación no resuelta, resolución explícita |
| Capacidad de plataforma | `application/capabilities.py` | `implemented` · `available` · `unavailable` · `unsupported` · `unvalidated` |

Un `200` de una operación nunca se convierte en prueba de bloqueo.

## Caché y estado

| Estado | Dónde vive |
|---|---|
| Estado visual (pestañas, filtros, selección) | navegador |
| Caché de consultas | TanStack Query en el frontend |
| Caché de procesamiento | backend, con claves por identidad y versión de fuente, modelo y política |
| Estado persistente | `var/policy`, `var/console` (formatos intactos) |
| Estado del sistema operativo | kernel/plataforma, leído por adaptadores |
| Estado acreditado del enforcement | helper y journal |

Ninguna caché visual es autoridad sobre el estado de seguridad.

## Transición

Mientras Streamlit siga disponible:

- `dashboard/` re-exporta los servicios de `aigate.application` y no implementa lógica;
- ambas interfaces consumen el mismo caso de uso, así que no hay dos verdades;
- `python -m aigate.dashboard` y los comandos de `make` siguen funcionando;
- la retirada (ticket #28) solo ocurre con paridad funcional comprobada.
