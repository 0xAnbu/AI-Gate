# Consola AIGate (React + TypeScript)

Presentación sobre el contrato HTTP local `/api/v1`. El frontend compilado lo sirve la propia API en
el mismo origen; este documento cubre los dos modos de **desarrollo**.

## Desarrollo con el backend real (hot reload)

```bash
cd frontend && npm ci
npm run dev            # Vite en http://127.0.0.1:5173 con hot reload
```

En otra terminal, la API en loopback:

```bash
python -m aigate.api   # http://127.0.0.1:8501 (AIGATE_API_URL si usas otro puerto/host)
```

`vite.config.ts` reenvía `/api` al backend con `changeOrigin: false` (la API solo atiende nombres
locales y la cookie de sesión debe coincidir). Cambiar `AIGATE_API_URL` apunta a otra instancia
local. El proxy es **solo de desarrollo**: el artefacto compilado no lleva ninguna URL absoluta.

## Desarrollo sin backend (`dev:mock`, MSW)

```bash
cd frontend && npm ci
npm run dev:mock       # modo simulado: ni Python, ni red externa, ni privilegios
```

- Los datos salen de `src/mocks/fixtures/*.json` (un fichero por área de dominio, con variantes) y
  los compone `src/mocks/scenarios.ts`: **16 estados**, uno por situación del ticket (tráfico con y
  sin datos, borrador y borrador vacío, conflicto de revisión, simulación vigente y obsoleta, helper
  disponible y ausente, capacidades Linux y Windows, operación pendiente y fallida, confirmación
  caducada, bloqueo verificado, evidencia inconclusa, error de comunicación).
- `?mock=<estado>` elige el estado sin reiniciar el servidor (`?mock=helper-ausente`).
- Un aviso fijo («Modo simulado») nombra el estado activo y declara que **no acredita enforcement**.
- Toda petición `/api/v1` la responde un handler; una ruta sin fixture contesta
  `501 mock_unhandled` en vez de escapar a un backend real, y en este modo el servidor de desarrollo
  **no tiene proxy**.
- `msw` está en `devDependencies`, el worker se sirve desde `node_modules` en el servidor de
  desarrollo (nunca se copia a `dist/`) y `VITE_AIGATE_MOCK=1` **falla** en `npm run build`.

### Contrato

```bash
npm run check:mock      # fixtures frente a la instantánea OpenAPI (gate)
npm run mock:fixtures   # regenera la huella tras una revisión de fixtures
```

`check:mock` valida cada cuerpo contra el esquema declarado para su ruta y su código, comprueba que
toda ruta servida exista en el contrato y compara la huella de las superficies usadas
(`src/mocks/fixtures/.contract.json`). Si `src/aigate/api/openapi-v1.json` cambia, el gate falla
hasta revisar los fixtures. Las respuestas de error (`{ error: { code, message } }`, p. ej. los 409)
no están tipadas en la instantánea: se declaran con `contractGap` y el gate las cuenta.
