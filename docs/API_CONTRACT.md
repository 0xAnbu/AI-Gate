# Contrato de la API

> Fuente de verdad: los esquemas Pydantic de `src/aigate/api/schemas/`. El documento vivo es el propio OpenAPI del servidor; este archivo explica cómo se consume y qué garantiza.

## Localización y versionado

| Dato | Valor |
|---|---|
| Prefijo | `/api/v1/` |
| OpenAPI | `GET /api/v1/openapi.json` |
| Documentación interactiva | **deshabilitada** en ejecución ordinaria (`/docs` y `/redoc` responden 404) |
| Origen | el mismo que sirve el frontend compilado; puerto por defecto `8501` |
| Escucha | solo loopback (`127.0.0.1`, `::1`, `localhost`) |

La versión del contrato viaja en la ruta y en `/system/health`. El frontend compilado declara en su manifiesto con qué versión habla; el servidor se niega a servir un artefacto de otra versión.

## Tipos del frontend

Los tipos TypeScript **no se escriben a mano**: se derivan del OpenAPI con `npm run gen:api` dentro de `frontend/`. El CI ejecuta `npm run check:api` y falla si el snapshot o los tipos commiteados no coinciden con el esquema real del backend. Así el contrato tiene un solo autor (Pydantic) y una sola dirección de deriva detectable.

## Admisión de peticiones

Toda petición pasa por `aigate.api.security`:

| Comprobación | Cuándo | Error |
|---|---|---|
| `Host` es un nombre local conocido | siempre | `403 host_not_allowed` |
| `Origin` es local | mutaciones (`POST/PUT/PATCH/DELETE`) | `403 origin_not_allowed` |
| Cookie de sesión + `x-aigate-csrf` = HMAC del secreto | mutaciones | `403 csrf_invalid` |

La sesión se obtiene con `GET /api/v1/session`, que devuelve el token CSRF y emite la cookie `HttpOnly`, `SameSite=Strict`.

Cabeceras de toda respuesta: `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`, `cross-origin-opener-policy: same-origin`, `cross-origin-resource-policy: same-origin`.

## Errores

Forma única:

```json
{ "error": { "code": "rule_invalid", "message": "…", "fields": { "r-web.match": "no_selectors: …" }, "details": {} } }
```

`code` es estable y traducible; `fields` señala el campo concreto; `details` nunca incluye rutas internas, tokens ni estructuras del helper.

| Código | HTTP | Significado |
|---|---|---|
| `host_not_allowed`, `origin_not_allowed`, `csrf_invalid` | 403 | admisión |
| `validation_failed` | 422 | cuerpo fuera de contrato (campos en `fields`) |
| `rule_invalid` | 422 | regla rechazada por el dominio (códigos por campo) |
| `revision_conflict` | 409 | otro escritor cambió el recurso: recargar y reintentar |
| `store_error` | 409 | almacén de políticas inconsistente |
| `stale` | 409 | confirmación caducada o invalidada por cambio de estado |
| `precondition_failed` | 409/422 | capacidad o precondición incumplida |
| `evidence_invalid`, `plan_not_representable` | 422 | evidencia o plan no utilizables |
| `service_unavailable` | 503 | helper privilegiado no disponible |
| `unsupported` | 501 | capacidad no soportada en esta plataforma |
| `frontend_missing`, `frontend_incompatible` | 503 | artefacto compilado ausente, editado o de otra versión |
| `not_found`, `method_not_allowed` | 404/405 | ruta o método |
| `internal_error` | 500 | fallo no controlado (queda en el registro) |

## Recursos

### Sistema

| Método | Ruta | Qué devuelve |
|---|---|---|
| GET | `/system/health` | identidad de instancia, versión, arranque, y estado del frontend compilado |
| GET | `/system/capabilities` | plataforma, transporte y cada responsabilidad con estado `implemented·available·unavailable·unsupported·unvalidated` y motivo |
| GET | `/session` | cookie de sesión + token CSRF |

### Reglas y revisiones

| Método | Ruta | Notas |
|---|---|---|
| GET | `/rules/schema` | contrato del editor: tipos, acciones permitidas por tipo, protocolos, direcciones, categorías, tabla de límites de selectores |
| GET | `/rules/draft` | borrador vigente con `head`, `base`, `version` y `rules` |
| POST | `/rules` | alta en el borrador; `acknowledge_empty_selector` obligatorio si la regla no declara selectores |
| PUT | `/rules/{id}` | edición; el `id` del cuerpo debe coincidir con la ruta |
| DELETE | `/rules/{id}` | borra del borrador |
| POST | `/rules/{id}/enabled` | habilita o deshabilita |
| POST | `/rules/validate` | valida un conjunto sin tocar el almacén |
| POST | `/rules/import` | sustituye el borrador completo con las mismas precondiciones |
| GET | `/revisions` | historial |
| GET | `/revisions/{id}` | una revisión |
| GET | `/revisions/diff?old=&new=` | diferencia calculada en backend |
| POST | `/revisions` | publica el borrador como revisión (nunca aplica nada) |
| POST | `/revisions/{id}/restore` | restaura sustituyendo el borrador |

Todas las mutaciones aceptan `expected_version` (la versión del borrador que vio el operador). Sin ella no hay protección contra escritores concurrentes; con ella, un cambio ajeno produce `409 revision_conflict` en vez de sobrescribir.

## Lectura frente a mutación

Ningún endpoint de lectura reconcilia con el helper, envía operaciones ni toca el sistema: consultar devuelve el último estado conocido. El refresco del estado de enforcement es un `POST` explícito.

## Lo que la API no acepta

- rutas de fichero del sistema como parámetro;
- comandos ni nombres de ejecutable;
- identificadores de revisión, digest, token o huella calculados por el cliente como prueba de autorización;
- destinos de red, ámbitos ni transporte del helper: eso lo fija la configuración del servidor.

La disponibilidad de un botón no autoriza nada: capacidades y precondiciones se re-verifican en cada operación.
