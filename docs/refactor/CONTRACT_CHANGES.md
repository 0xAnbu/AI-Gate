# CONTRACT_CHANGES — cambios de contrato descubiertos y su dueño

Registro del coordinador. Todo endpoint que falte respecto de un caso de uso real del baseline entra aquí
con dueño, dependencias y criterio de revalidación antes de que otro ticket lo consuma. Ningún documento de
este registro sustituye a `docs/API_CONTRACT`/OpenAPI: el snapshot versionado sigue siendo la fuente de verdad
del contrato publicado.

## CC-01 — Lectura de recuperaciones del journal (`journal.recoveries()`)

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

## CC-02 — Lectura de confirmaciones por id (`GET /confirmations/{id}`)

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

## Reglas de este registro

1. Un endpoint descubierto se asigna a un ticket existente con dependencias explícitas; no se crea trabajo
   fuera del plan.
2. Un ticket que necesite el endpoint antes de que su dueño lo entregue queda bloqueado en esa parte, no
   improvisa un contrato paralelo ni lee el journal desde el navegador.
3. Todo cambio de contrato reabre la verificación de deriva (`python -m aigate.api.contract`) y la revisión
   independiente del ticket que lo introduce.
