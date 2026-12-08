# Guía del backend

> Para humanos y agentes. Si vas a cambiar el firewall, este es el mapa. Para la interfaz, `docs/FRONTEND_GUIDE.md`.

## Reglas antes de tocar nada

1. El dominio no importa HTTP ni presentación; la API no contiene lógica de negocio. Lo verifica `tests/unit/test_architecture_boundaries.py`.
2. Los formatos persistidos no cambian (revisiones, journal, evidencias, `execution.json`).
3. Las garantías de enforcement no se relajan: una confirmación = una petición; resultado desconocido ≠ segunda operación.
4. Verifica con `make lint && make format-check && .venv/bin/python -m pytest tests/unit -q` y, si tocas HTTP, con las pruebas de API.

## Quiero cambiar X, debo editar Y

| Quiero cambiar… | Edito… |
|---|---|
| Descubrimiento, validación de identificadores, límites y destinos de upload | `src/aigate/application/services/sources.py` |
| Carga de tráfico, MONITOR, filtros de dominio, agregación, replay y procedencia | `src/aigate/application/services/traffic.py` |
| Identidad de simulación, obsolescencia, plan y limitaciones | `src/aigate/application/services/simulation.py` |
| Mutaciones de reglas, validación de dominio, precondiciones y confirmaciones | `src/aigate/application/services/rules.py` |
| Guardado, comparación y restauración de revisiones | `src/aigate/application/services/revisions.py` |
| Preparación, confirmación, envío idempotente y journal de operaciones | `src/aigate/application/services/operations.py` |
| Estado de ejecución, identidad acreditada y readiness previa a mutar red | `src/aigate/application/services/execution.py` |
| Verificación independiente, correlación y vigencia de evidencias | `src/aigate/application/services/verification.py` |
| Estados de capacidad por plataforma | `src/aigate/application/capabilities.py` |
| Rutas y variables de entorno del servidor | `src/aigate/application/config.py` |
| Un endpoint nuevo | `src/aigate/api/routes/<responsabilidad>.py` + su esquema en `src/aigate/api/schemas/` |
| Contrato de entrada/salida | `src/aigate/api/schemas/` (los tipos del frontend se derivan del OpenAPI) |
| Códigos de error y campos afectados | `src/aigate/api/errors.py` y `src/aigate/api/domain_errors.py` |
| Admisión HTTP (Host, Origin, CSRF, sesión) | `src/aigate/api/security.py` |
| Composición e inyección de dependencias | `src/aigate/api/app.py` y `src/aigate/application/facade.py` |
| Motor de políticas (determinista + ML) | `src/aigate/policy/` |
| Traducción a nftables | `src/aigate/enforcement/nft.py` y `engine_nft.py` |
| Traducción a WFP | `src/aigate/enforcement/wfp.py` |
| Helper privilegiado (Linux) | `src/aigate/enforcement/helper.py` |
| Helper privilegiado (Windows) | `src/aigate/enforcement/winhelper.py` y `winpipe.py` |
| Ámbito acreditado (netns/SID) | `src/aigate/enforcement/scope.py` |
| Identidad de ejecución (cgroup v2 / Job Object) | `src/aigate/execution/` |
| Captura (tcpdump/Zeek, Pktmon/ETW) | `src/aigate/capture/` |
| Features y contrato de entrada del modelo | `src/aigate/features/` |
| Entrenamiento, evaluación e inferencia | `src/aigate/models/` |
| Diferencias de sistema operativo | `src/aigate/platform/` (única costura) |
| Arranque y precondiciones del servidor | `src/aigate/api/__main__.py` |
| Launchers de un solo comando | `linux-launcher.sh`, `windows-launcher.ps1`, `scripts/windows/` |

## Cómo se ejecuta

```bash
# servidor local (API + frontend compilado)
.venv/bin/python -m aigate.api --port 8501

# contrato vivo
curl -s http://127.0.0.1:8501/api/v1/openapi.json | jq '.info'

# compatibilidad durante la transición
.venv/bin/python -m aigate.dashboard --port 8501
```

## Costuras de prueba

| Costura | Qué cubre | Dónde |
|---|---|---|
| App factory de la API | contrato HTTP completo con dobles inyectados | `tests/unit/test_api_*.py` |
| Casos de uso | validación, conflictos, idempotencia, invalidación, capacidades | `tests/unit/test_application_*.py` |
| Dominio (existente) | motor, enforcement, ejecución, captura, plataforma | `tests/unit/test_{policy,enforcement,execution,capture,platform}_*.py` |
| Fronteras | reglas de dependencia entre capas | `tests/unit/test_architecture_boundaries.py` |
| Launcher | arranque real, primera y segunda ejecución, sin privilegios | CI (job de launcher) |

No se prueba estructura interna ni nombres de funciones: se prueba comportamiento observable (códigos, cuerpos, invariantes).
