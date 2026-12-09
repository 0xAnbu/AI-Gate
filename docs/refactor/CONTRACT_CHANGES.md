# CONTRACT_CHANGES — cambios de contrato descubiertos y su dueño

Registro del coordinador. Todo endpoint que falte respecto de un caso de uso real del baseline entra aquí
con dueño, dependencias y criterio de revalidación antes de que otro ticket lo consuma. Ningún documento de
este registro sustituye a `docs/API_CONTRACT`/OpenAPI: el snapshot versionado sigue siendo la fuente de verdad
del contrato publicado.

## CC-01 — Lectura de recuperaciones del journal (`journal.recoveries()`) — **CERRADO (T10)**

- **Descubierto en:** T03 (revisión independiente), al comparar los casos de uso del baseline con `/api/v1`.
- **Situación:** el baseline muestra el panel «Recuperaciones» de la consola a partir de `operations.journal.recoveries()`
  (`src/aigate/dashboard/operations.py` en 1f8e06b); el servicio existe en `application/services/operations.py`,
  pero **no hay ruta** que lo exponga. La vista de consola equivalente queda sin fuente de datos.
- **Dueño:** T10 (enforcement, historial y recuperación).
- **Dependencias:** T03 aceptado (contrato base), T08/T09 para el contexto de operaciones ya expuesto.
- **Criterio de cierre:** `GET /api/v1/operations/recoveries` (o la ruta que fije el snapshot) devuelve las
  recuperaciones persistidas con códigos estables, sin rutas ni secretos, con prueba negativa de journal corrupto
  y de journal ausente; snapshot OpenAPI regenerado y verificado con `python -m aigate.api.contract`.
- **Revalidación:** T16 (paridad integral) debe comprobar que el panel del baseline y su equivalente React
  consumen la misma fuente. Mientras CC-01 esté abierto, ninguna vista puede declarar esa capacidad migrada.
- **Cierre (T10):** `GET /api/v1/operations/recoveries?limit=` publica `recoveries[]` (momento, origen,
  reconciliado, `op_id`, código y acción saneados) y `unreadable`. Es una lectura pura: no consulta al
  helper, no reconcilia y no escribe. Un journal ausente es una lista vacía; uno ilegible se publica como
  `unreadable: true` en vez de fingir que no hubo recuperaciones. Panel «Recuperaciones y errores» del
  Historial React alimentado por esa ruta (anclaje `history-recoveries`).
  Evidencia: `tests/unit/test_api_enforcement.py` — `test_recoveries_are_published_from_the_journal_without_paths`,
  `test_a_missing_recoveries_journal_is_an_empty_read`,
  `test_an_unreadable_recoveries_journal_is_declared_not_hidden`,
  `test_recoveries_and_confirmation_reads_never_touch_the_journal`;
  `tests/unit/test_api_contract.py::test_reads_write_nothing_and_never_reach_the_helper` (ruta en `READS`);
  navegador: escenario `cc01-recuperaciones` de `frontend/e2e/enforcement.mjs`. Snapshot regenerado con
  `python -m aigate.api.contract --update` y tipos con `npm run gen:api`.

## CC-02 — Lectura de confirmaciones por id (`GET /confirmations/{id}`) — **CERRADO (T10)**

- **Descubierto en:** T03 (revisión independiente).
- **Situación:** las confirmaciones de enforcement se emiten y se consumen (`prepare`/`confirm`), pero no existe
  lectura por id; el operador no puede comprobar el estado de una confirmación emitida sin reintentar la acción,
  y el baseline resolvía esa duda con estado de sesión de Streamlit (`st.session_state`), que React no puede usar.
- **Dueño:** T10 (enforcement, historial y recuperación).
- **Dependencias:** T03 aceptado; T09 (simulación/previsualización) para el flujo que consume la confirmación.
- **Criterio de cierre:** ruta de lectura con expiración explícita, código estable para confirmación caducada o
  consumida, sin exponer el token completo ni el digest interno; pruebas de lectura sin mutación (el journal no
  cambia tras el GET) y de concurrencia con `confirm`.
- **Revalidación:** T16, junto con CC-01; y T11 (verificación y contexto) si el estado de confirmación alimenta
  la evidencia mostrada al operador.
- **Cierre (T10):** `GET /api/v1/confirmations/{id}` devuelve `confirmation` con el contexto publicado de la
  confirmación (`state`, `expires_at`, `invalid_reasons`, revisión, digest y ámbito) más `expired`, `consumed`
  y `expires_in`. La caducidad se publica como hecho observado **sin** transicionar el estado guardado (esa
  transición la hace `confirm`), así que preguntar dos veces da la misma respuesta; el token de estado y la
  petición exacta no salen nunca. Un id desconocido es `404 confirmation_missing`; uno malformado, `422`.
  La UI muestra el contexto de la confirmación preparada antes de confirmar (anclajes `apply-confirm` y
  `apply-ack-remove`).
  Evidencia: `test_a_confirmation_read_publishes_expiry_without_the_token`,
  `test_a_confirmation_read_reports_expiry_without_transitioning_the_state`,
  `test_a_consumed_confirmation_reads_as_consumed`,
  `test_an_unknown_or_malformed_confirmation_read_is_a_contract_error`,
  `test_a_confirmation_read_during_a_concurrent_confirm_sees_one_consistent_state`,
  `test_resolving_an_operation_under_another_id_cannot_resend_it`,
  `test_reads_write_nothing_and_never_reach_the_helper` (concurrencia con `confirm` incluida).

## Reglas de este registro

1. Un endpoint descubierto se asigna a un ticket existente con dependencias explícitas; no se crea trabajo
   fuera del plan.
2. Un ticket que necesite el endpoint antes de que su dueño lo entregue queda bloqueado en esa parte, no
   improvisa un contrato paralelo ni lee el journal desde el navegador.
3. Todo cambio de contrato reabre la verificación de deriva (`python -m aigate.api.contract`) y la revisión
   independiente del ticket que lo introduce.
