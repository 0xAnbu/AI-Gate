# API CONTRACT — `/api/v1`

> Contrato HTTP vigente de la consola. El esquema OpenAPI publicado por la aplicación **es** el
> contrato; la instantánea versionada lo fija para que una deriva no pase inadvertida. Arquitectura
> y fronteras: `docs/ARCHITECTURE.md`. Cómo cambiarlo: `docs/DEVELOPMENT.md` §7.

## 1. Prefijo y origen

| Regla | Valor |
|---|---|
| Prefijo único | `/api/v1` (`API_PREFIX` en `frontend/src/api/client.ts`) |
| Origen | El mismo que sirve el SPA compilado: `http://127.0.0.1:8501` por defecto. Ninguna URL absoluta en el cliente |
| CORS | **No se concede**: consola y API comparten origen y ninguna otra página debe leer las respuestas |
| Escucha | Sólo loopback; la dirección la fija el arranque, no el cliente (`src/aigate/api/security.py`, `is_loopback`) |
| Salud | `GET /api/v1/system/health`. No existe ningún endpoint de salud fuera de `/api/v1` |

## 2. Instantánea y comprobación de deriva

| Pieza | Ruta | Papel |
|---|---|---|
| Instantánea canónica | `src/aigate/api/openapi-v1.json` | Forma canónica del esquema: claves ordenadas, dos espacios, salto final; el diff es legible |
| Comprobador | `src/aigate/api/contract.py` | `python -m aigate.api.contract` → `0` sin deriva, `1` con deriva; `--update` la reescribe |
| Gate en pytest | `tests/unit/test_api_contract_snapshot.py` | Falla si el esquema real y la instantánea divergen |
| Gate del cliente | `cd frontend && npm run check:api` (`frontend/scripts/check-api-drift.mjs`) | (1) la instantánea describe la aplicación —lo resuelve el comprobador del backend—; (2) `frontend/src/api/generated/schema.d.ts` corresponde a la instantánea |
| Tipos del cliente | `frontend/src/api/generated/schema.d.ts` | Generado con `npm run gen:api` a partir de la instantánea |

La comprobación construye `create_app()` sobre un almacén **temporal**: revisar el contrato nunca
escribe en el almacén del operador. Sin intérprete disponible, `check:api` **falla**: una deriva no
se da por buena por no poder mirarla.

## 3. Endpoints

Fuente del listado: `grep -n '@router\.' src/aigate/api/routes/*.py` y
`src/aigate/api/openapi-v1.json`. 34 operaciones en 4 ficheros de rutas.

### 3.1. Sistema y sesión — `src/aigate/api/routes/system.py`

| Método | Ruta | Caso de uso | Notas |
|---|---|---|---|
| `GET` | `/system/health` | `HealthResponse` desde `app.state` | Identidad y vitalidad: `instance_id`, `version`, `api_version`, `started_at`, `uptime_seconds`, `frontend`. **Nunca toca el helper** |
| `GET` | `/system/capabilities` | `capability_report()` | Qué puede hacer esta máquina, con los cinco estados del mandato; plataforma y transporte incluidos |
| `GET` | `/session` | `SessionRegistry.issue()` | Emite cookie de sesión y testigo CSRF; toda mutación exige el testigo |

### 3.2. Tráfico y fuentes — `src/aigate/api/routes/traffic.py`

| Método | Ruta | Caso de uso | Notas |
|---|---|---|---|
| `GET` | `/sources` | `services.sources.available_sources` | Sólo las fuentes que lista el servidor; un id forjado no aparece |
| `POST` | `/sources/upload` | `services.sources.store_upload` | **201**. Multipart; 5 MiB con tope exacto por troceo; JSON/JSONL/YAML validado como eventos E6 |
| `POST` | `/traffic/monitor` | `services.traffic.monitor` | MONITOR sobre una fuente publicada; sin efectos de red |
| `GET` | `/traffic/evidence` | `monitor` + `evidence_classes` | Evidencias de un `event_id`; `404 source_unavailable` si la fuente desapareció, `404 not_found` si el evento no está |
| `GET` | `/traffic/replay` | `services.traffic.replay_frame` | Fotograma: el backend decide qué es visible en cada instante (`offset`, `speed`) |
| `POST` | `/simulation` | `services.simulation.simulate` | SIMULATE del borrador frente a una base; nunca aplica nada |

Las lecturas derivadas de MONITOR (`/traffic/evidence`, `/traffic/replay`) aceptan
`source_fingerprint` y `ref_digest`: si la fuente o la revisión cambiaron desde que se calculó,
responden `409 stale` en vez de describir datos que ya no existen.

### 3.3. Reglas y revisiones — `src/aigate/api/routes/rules.py`

| Método | Ruta | Caso de uso | Notas |
|---|---|---|---|
| `GET` | `/rules/schema` | `RuleService.schema` | Tipos, acciones, selectores y tabla de límites del editor |
| `GET` | `/rules/draft` | `RuleService.draft` + `head` | Borrador con la revisión vigente |
| `POST` | `/rules` | `RuleService.create` | **201**. `expected_version` y `acknowledge_empty_selector` por query |
| `PUT` | `/rules/{rule_id}` | `RuleService.update` | Mismas precondiciones; cuerpo = regla completa |
| `DELETE` | `/rules/{rule_id}` | `RuleService.delete` | `expected_version` |
| `POST` | `/rules/{rule_id}/enabled` | `RuleService.set_enabled` | Habilita/deshabilita |
| `POST` | `/rules/validate` | `validation_report` | Valida un conjunto **sin** tocar el almacén |
| `POST` | `/rules/import` | `RuleService.replace` | Sustituye el borrador completo con las mismas precondiciones |
| `GET` | `/revisions` | `RuleService.revisions` | Publicadas, la más reciente primero, con digest y cadena |
| `POST` | `/revisions` | `RuleService.save` | **201**. Exige `expected_head` declarado (aunque sea `null`) y `expected_version`: guardar nunca aplica nada |
| `GET` | `/revisions/diff` | `RuleService.diff` | Referencias `head`, `draft`, `empty` o `rNNNN` |
| `GET` | `/revisions/{revision_id}` | `RuleService.revision` | Una revisión guardada |
| `POST` | `/revisions/{revision_id}/restore` | `RuleService.restore` | **201**. Restaura en el borrador: ni aplica ni envía nada |

Un `expected_head` ausente es `422 validation_failed` con el mensaje curado que explica el motivo:
guardar sin declarar lo visto escribiría sobre lo publicado por otro.

### 3.4. Enforcement, operaciones y verificación — `src/aigate/api/routes/enforcement.py`

| Método | Ruta | Caso de uso | Notas |
|---|---|---|---|
| `GET` | `/enforcement/status` | `Console.status_view` proyectado | Último estado conocido, con vocabulario cerrado de causas; **no ejecuta nada privilegiado** |
| `POST` | `/enforcement/status/refresh` | `Console.refresh_status` | Lectura privilegiada explícita; puede reconciliar una operación pendiente |
| `POST` | `/enforcement/prepare` | `Console.prepare` | **201**. Construye y persiste la petición exacta **antes** de cualquier envío |
| `POST` | `/enforcement/confirm` | `Console.confirm` | Consume la confirmación y envía **una** petición idempotente |
| `GET` | `/confirmations/{confirmation_id}` | `Console.journal.confirmation` | Estado de una confirmación, sin consumirla y sin su token; lectura pura |
| `GET` | `/operations` | `journal.operations` + `journal.unresolved` | Historial con los estados de seguridad tal como se registraron |
| `GET` | `/operations/{op_id}` | `journal.operation` | `404 not_found` si el id no existe (no es un conflicto) |
| `POST` | `/operations/{op_id}/resolve` | `Console.dispatch` | Reenvía **la misma** petición con el mismo `request_id`; `409 operation_in_flight` si otro proceso la envía |
| `GET` | `/operations/recoveries` | `journal.recoveries` | Recuperaciones ya observadas; un journal ilegible se publica como `unreadable`, no como lista vacía fingida |
| `GET` | `/execution/status` | `Console.execution_view` | Identidad de ejecución observada ahora, sólo lectura; sin la ruta del registro |
| `GET` | `/verification/evidence` | `journal.evidences` + `is_current` | Evidencias registradas, separadas de su vigencia actual |
| `POST` | `/verification` | `services.verification.run` | **201**. Sondas del laboratorio y veredicto correlacionado; `409 verification_unavailable` si falta el agente del laboratorio |

## 4. Códigos de estado

| Código | Cuándo | Código de error del sobre |
|---|---|---|
| `200` | Lectura u operación sin transición | — |
| `201` | **Creación real**: alta de regla, guardar revisión, restaurar revisión, subir fuente, preparar petición, ejecutar verificación | — |
| `403` | `Host` u `Origin` no locales, testigo CSRF ausente o inválido | `host_not_allowed`, `origin_not_allowed`, `csrf_invalid` |
| `404` | Recurso inexistente; ruta de API desconocida (nunca `index.html`) | `not_found`, `source_unavailable` |
| `405` | Método no admitido sobre una ruta de la API (nunca una página) | `method_not_allowed` |
| `409` | Conflicto real de estado: revisión movida, cálculo obsoleto, operación en vuelo, verificación no disponible, precondición de helper | `revision_conflict`, `stale`, `operation_in_flight`, `verification_unavailable`, `confirmation_stale`, `plan_not_representable`, `accreditation_failed`, `identity_not_accredited`, `precondition_failed` |
| `413` | Cuerpo por encima del tope (`MAX_BODY_BYTES`) o subida por encima de 5 MiB | `payload_too_large`, `validation_failed` |
| `422` | Cuerpo o query inválidos; `expected_head` no declarado; regla no conforme | `validation_failed`, `rule_invalid`, `evidence_invalid` |
| `500` | Fallo no tipado | `internal_error` (mensaje curado, sin traza) |
| `503` | Artefacto del SPA ausente o incoherente | `frontend_missing`, `frontend_incompatible`, `service_unavailable` |

## 5. Vocabulario de errores

Sobre estable, siempre JSON (`src/aigate/api/errors.py`, `error_body`):

```json
{"error": {"code": "revision_conflict", "message": "…", "fields": {"…": "…"}, "details": {"…": "…"}}}
```

- `code` es **estable**: el cliente traduce por código, nunca por el texto
  (`frontend/src/api/errors.ts`). Un cuerpo desconocido se traduce por el estado HTTP.
- `message` es el mensaje **curado** del contrato (`domain_errors.CURATED`,
  `routes.enforcement.STATUS_REASONS`): qué puede hacer el operador, sin texto del sistema.
- `fields` mapea campo → error de validación (el editor de reglas pinta el error junto al campo:
  `port_out_of_range`, `invalid_cidr`, `ml_action_forbidden`…).
- `details` lleva datos accionables (`source_id`, `max_bytes`, `changed`), no rutas.

Códigos del contrato, por familia:

| Familia | Códigos |
|---|---|
| Superficie/seguridad | `host_not_allowed`, `origin_not_allowed`, `csrf_invalid`, `payload_too_large` |
| Enrutado y forma | `not_found`, `method_not_allowed`, `validation_failed`, `internal_error` |
| Estado de recursos | `conflict`, `precondition_failed`, `stale`, `service_unavailable`, `unsupported` |
| Políticas | `revision_conflict`, `rule_invalid`, `store_error`, `evidence_invalid`, `plan_not_representable` |
| Confirmación y operación | `confirmation_stale`, `confirmation_missing`, `acknowledgement_required`, `operation_in_flight` |
| Acreditación y helper | `accreditation_failed`, `identity_not_accredited`, `capability_unavailable`, `source_unavailable`, `verification_unavailable` |

Un `404`/`405` **nunca** devuelve HTML: el fallback de navegación del SPA sólo actúa sobre rutas que
no son de la API (`src/aigate/api/frontend.py`; probado en `tests/unit/test_api_frontend.py`).

## 6. Seguridad de la superficie HTTP

| Control | Regla | Implementación |
|---|---|---|
| Loopback | La dirección de escucha debe ser de loopback; se rechaza el resto en el arranque | `security.is_loopback`, `ApiSettings.local()` |
| `Host` | Sólo nombres locales conocidos (`127.0.0.1`, `localhost`, `::1`) — corta DNS rebinding | `security.check_request` |
| `Origin` | Toda mutación (`POST`/`PUT`/`PATCH`/`DELETE`) exige `Origin` local | `MUTATING_METHODS` |
| CSRF | Testigo en la cabecera `x-aigate-csrf`, HMAC de la sesión; sin él, `403 csrf_invalid` | `CSRF_HEADER`, `SessionRegistry` |
| Sesión | Cookie `aigate_session` `HttpOnly` + `SameSite=Strict`, emitida por `GET /session`; máximo 64 sesiones | `SESSION_COOKIE`, `MAX_SESSIONS` |
| CORS | Ningún `Access-Control-Allow-*`: consola y API comparten origen | `app.py` |
| Cabeceras | `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, COOP/CORP `same-origin`, `x-frame-options: DENY` | `SECURITY_HEADERS` |
| Tope de cuerpo | `MAX_BODY_BYTES = 6 MiB`, aplicado al `Content-Length` **y** a los bytes recibidos (una petición `chunked` no se cuela) | `BodyLimit` |
| Errores | Todo error pasa por el sobre JSON; las excepciones no tipadas se publican como `internal_error` sin traza | `install_error_handlers` |

Loopback, CSRF y cookies **no** autentican ni aíslan de otro proceso local: el modelo es un
operador local confiable (`README.md`, ADR-09).

## 7. Redacción de secretos y de rutas

`src/aigate/api/redaction.py` es la red que impide que un mensaje nuevo, escrito sin pensar en el
cliente, filtre información del servidor. Un texto que contenga cualquiera de estos patrones **no se
publica** y se sustituye por el mensaje curado:

| Patrón | Por qué |
|---|---|
| Ruta absoluta POSIX (`/srv/x/y`, `~/x/y`) o de Windows (`C:\…`) | Los errores de E/S arrastran la ruta del recurso (`…/policy/state.json`, `…/run/agent.json`) |
| Credencial por nombre (`token`, `secret`, `password`, `credencial`) | El valor nunca se publica aunque el nombre del campo lo delate |
| Marca de depuración (`Traceback`, `File "`, `site-packages`) | No sale del proceso |
| Texto de error del sistema (`No such file or directory`, `Permission denied`, `Errno`, `Is a directory`) | Siempre lleva la ruta del recurso |

Además, por contrato: el estado del helper se **proyecta** a un vocabulario cerrado de causas (sin
la respuesta cruda ni su token de concurrencia); el estado de ejecución no publica
`record_path`; las confirmaciones se publican sin su token; y una operación sólo expone el detalle
del helper si no filtra nada (`HIDDEN_DETAIL` en otro caso).

## 8. Flujo de cambio del contrato

| Paso | Comando |
|---|---|
| 1. Cambiar el código (ruta, esquema o error) | — |
| 2. Regenerar la instantánea y revisar el diff | `.venv/bin/python -m aigate.api.contract --update` |
| 3. Regenerar los tipos del cliente | `cd frontend && npm run gen:api` |
| 4. Comprobar las dos derivas | `cd frontend && npm run check:api` |
| 5. Pasar los gates | `make check` y `cd frontend && npm run lint && npm run format:check && npm run typecheck && npm test` |

La instantánea y los tipos van en el **mismo** commit que el cambio de contrato.
