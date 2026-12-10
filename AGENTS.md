# AGENTS.md — reglas operativas del repositorio

Reglas para agentes que trabajen en este árbol. Si algo de aquí choca con una instrucción del
usuario, gana el usuario; si choca con el código, gana el código y este fichero se corrige.

## Qué es el producto hoy

| Hecho | Detalle |
|---|---|
| Producto | AIGate, PoC de seguridad de red para Linux: gateway experimental, un solo operador local |
| Interfaz | **una**: consola React/TypeScript servida por `python -m aigate.api` junto a la API `/api/v1/**`, mismo origen y puerto `127.0.0.1:8501` |
| Proceso | loopback, usuario ordinario, sin Node en el arranque ordinario (Node solo para construir) |
| Estado | migración controlada cerrada y paridad acreditada (68 VALIDATED / 4 IMPLEMENTED / 4 BLOCKED); informe en `docs/refactor/FINAL_REPORT.md` |
| Pendiente | launcher Windows real, helper root por `sudo`/`sudoers`, corpus y bundle privados |

## Arranque

| Comando | Qué hace |
|---|---|
| `sudo ./linux-aigate.sh up --user NOMBRE` | **operación del producto**: copia protegida, dependencias, artefacto, helper, laboratorio, consola; ver `docs/OPERATIONS.md` |
| `sudo ./linux-aigate.sh status` · `verify` · `down` · `update` · `shell` | diagnóstico, verificación funcional, desmontaje, actualización y terminal en el perímetro |
| `make up` = `bash scripts/linux-launcher.sh` | preparación y arranque de la consola como usuario ordinario (lo usa el orquestador; vía de desarrollo) |
| `bash scripts/linux-launcher.sh` | el mismo script (no dupliques lógica en otro sitio); opciones: `--port N`, `--no-demo`, `--force-demo`, `--prepare` |
| `pwsh -File windows-launcher.ps1` | equivalente Windows (delega en `scripts/windows/`); acreditado solo por CI con `-WhatIf` |
| `make dashboard` | `python -m aigate.api` — API + SPA compilada; exige `frontend/dist` construido |
| `make dashboard-lab` | la consola dentro del laboratorio userns sin sudo (`127.0.0.1:8599`) |

El punto de entrada funciona **con sudo y desde una shell de root**; desde root, la primera vez
exige `up --user NOMBRE` (root no es una cuenta autorizable). En la raíz del repositorio solo viven
los scripts que el operador lanza directamente: `linux-aigate.sh` y `windows-launcher.ps1`; todo lo
demás es mecanismo interno y vive en `scripts/`.

## Verificación

| Comando | Qué comprueba |
|---|---|
| `make check` | `ruff check` + `ruff format --check` + `pytest` |
| `make bundle` | `cd frontend && npm run build`: compila la SPA y escribe `frontend/dist/aigate-build.json` |
| `make bundle-check` | integridad y vigencia del artefacto sin Node: `0` íntegro, `3` ausente, `4` incoherente, `5` obsoleto |

El main agent verifica; un subagente no ejecuta suites por su cuenta.

## Convenciones que no se negocian

| Regla | Por qué |
|---|---|
| **Un solo servidor.** No añadas un segundo proceso, puerto, origen ni una interfaz paralela de ninguna tecnología | el producto es una consola; la salud real es `GET /api/v1/system/health` |
| **Un solo camino a los casos de uso.** La interfaz llama a `application.facade.Console`; la lógica vive en `aigate.application` | la frontera la prueban `tests/unit/test_application_boundaries.py` y `test_architecture_dependencies.py` |
| **Nunca edites a mano** `frontend/dist/**` ni `frontend/src/api/generated/**` | el artefacto lo escribe `make bundle` y el manifiesto `aigate-build.json` fija la procedencia; el cliente generado sale del contrato |
| Ningún endpoint nuevo sin actualizar la instantánea OpenAPI | `python -m aigate.api.contract --update` y `tests/unit/test_api_contract_snapshot.py` |
| Nada fuera de `application` escribe el almacén ni el journal | `src/aigate/policy/store.py` y `src/aigate/application/services/operations.py` son los únicos escritores |
| No añadas una segunda interfaz ni comandos de la que se retiró en T17 | una sola interfaz (ADR-09, `docs/refactor/DECISIONS.md`); el gate de retirada falla si vuelve un rastro operativo |
| `PYTHONPATH=<repo>/src` en los arneses y E2E | el paquete está instalado en modo editable en `.venv`; una copia instalada más vieja no puede ganar a este árbol |
| Nunca `sudo` para arrancar el servidor ni para verificarlo | el arranque rechaza la elevación fuera de un sandbox autorizado |

## Dónde está cada cosa

| Documento | Contenido |
|---|---|
| `docs/DEVELOPMENT.md` | entorno, comandos, convenciones y solución de problemas |
| `docs/ARCHITECTURE.md` | capas, dependencias permitidas y flujo de una operación |
| `docs/BACKEND_GUIDE.md` | «quiero cambiar X → archivo Y», fronteras, códigos de salida y límites |
| `docs/FRONTEND_GUIDE.md` | cliente React/TypeScript, contrato generado, presentación y pruebas |
| `docs/refactor/FINAL_REPORT.md` | cierre de la migración: paridad acreditada y lo que queda |
| `docs/HANDOFF.md` | reanudación y recuperación del entorno |
| `docs/refactor/DECISIONS.md`, `docs/DECISIONS.md` | ADRs del refactor y decisiones del producto |
