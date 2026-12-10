"""Fixtures de las pruebas de la API HTTP.

La API se ejercita contra la fachada de aplicación real, con almacén de políticas y
directorio de consola en ``tmp_path``: ni toca el checkout, ni usa red, ni necesita
privilegios. Cualquier prueba de API de este directorio puede reutilizarlas.
"""

from __future__ import annotations

import json
import os
import threading
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api.app import create_app
from aigate.api.security import ApiSettings
from aigate.application.config import ConsoleConfig
from aigate.application.facade import Console
from aigate.enforcement import demo
from aigate.enforcement.client import EnforcementUnavailable, agent_process
from aigate.enforcement.helper import HELPER_VERSION

ROOT = Path(__file__).resolve().parents[2]
LOCAL = "http://127.0.0.1:8501"
#: Fuente sintética que el servidor publica en `GET /sources`.
FIXTURE_SOURCE = "fixture:events-lab-e7.json"


@pytest.fixture()
def api_settings() -> ApiSettings:
    return ApiSettings.local(port=8501, version="9.9.9")


@pytest.fixture()
def api_config(tmp_path: Path) -> ConsoleConfig:
    return ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )


@pytest.fixture()
def api_console(api_config: ConsoleConfig) -> Console:
    """Fachada con un almacén inicializado y una revisión guardada (``head``)."""
    console = Console(api_config)
    console.store.save_rules(
        demo.revision_rules(demo.LabConfig())["nominal"], "lab", expected_head=None
    )
    return console


@pytest.fixture()
def api_client(api_settings: ApiSettings, api_console: Console) -> TestClient:
    return TestClient(create_app(api_settings, console=api_console), base_url=LOCAL)


@pytest.fixture()
def api_headers(api_client: TestClient) -> dict[str, str]:
    """Cabeceras de mutación válidas: sesión local emitida por la API y su token CSRF."""
    body = api_client.get("/api/v1/session").json()
    return {
        "origin": LOCAL,
        "x-aigate-csrf": body["csrf_token"],
        "cookie": f"{body['session_cookie']}={api_client.cookies.get(body['session_cookie'])}",
    }


# --- doble del helper (confirmaciones, operaciones y verificación) ---------------------

#: Resultado que declara el helper doble para cada mutación.
_RESULTS = {
    "apply": "applied",
    "rollback": "rolled_back",
    "cleanup": "cleaned",
    "rebind": "rebound",
}


def helper_status(generation: int = 3) -> dict:
    """Estado del helper doble: coherente, sin pendientes y sin revisión efectiva."""
    return {
        "ok": True,
        "helper_version": HELPER_VERSION,
        "scope_verified": True,
        "namespace": {"not_host": True, "scope_id": "net:[1]"},
        "kernel_consistent": True,
        "current": {
            "token": {"epoch": "e", "generation": generation},
            "generation": generation,
            "recovery": None,
            "pending": None,
            "effective": None,
            "history": [],
        },
    }


class FakeHelper:
    """Transporte doble y explícito: jamás se invoca el helper real ni se piden privilegios.

    Responde ``status``/``preview`` y las cuatro mutaciones; guarda la petición exacta de
    cada envío para poder afirmar qué se envió, cuántas veces y con qué ``request_id``.
    """

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.executed: list[str] = []
        self.generation = 3
        #: La mutación se ejecuta pero la respuesta se pierde (timeout).
        self.lost = False
        #: Falla la consulta de estado como si el helper no existiera.
        self.unavailable = False
        #: Si se fija, la mutación se queda dentro del envío hasta que se libere.
        self.gate: threading.Event | None = None
        self.status_ = helper_status(self.generation)

    def mutations(self) -> list[dict]:
        return [request for request in self.requests if request["op"] != "status"]

    def call(self, request: dict) -> dict:
        self.requests.append(request)
        if request["op"] == "status":
            if self.unavailable:
                raise EnforcementUnavailable("helper_missing", "no hay helper disponible")
            self.status_ = helper_status(self.generation)
            return self.status_
        if request["op"] == "preview":
            return {
                "ok": True,
                "current": helper_status(self.generation)["current"],
                "changes": ["+bl-lab-host", "-wl-lab-allowed"],
            }
        self.executed.append(request["request_id"])
        if self.gate is not None:
            assert self.gate.wait(timeout=10), "el envío en curso no se liberó a tiempo"
        if self.lost:
            self.lost = False
            raise EnforcementUnavailable("transport_timeout", "sin respuesta del helper")
        return {"ok": True, "result": _RESULTS[request["op"]], "op_id": f"h{len(self.executed)}"}


@pytest.fixture()
def helper() -> FakeHelper:
    return FakeHelper()


@pytest.fixture()
def helper_config(api_config: ConsoleConfig) -> ConsoleConfig:
    """Configuración con un agente de laboratorio *observable* (pid y starttime reales)."""
    process = agent_process(os.getpid())
    api_config.run_dir.mkdir(parents=True, exist_ok=True)
    (api_config.run_dir / "agent.json").write_text(
        json.dumps({"pid": process["pid"], "starttime": process["starttime"]}), encoding="utf-8"
    )
    return api_config


@pytest.fixture()
def helper_console(helper_config: ConsoleConfig, helper: FakeHelper) -> Console:
    """Fachada con almacén inicializado, una revisión guardada y el helper doble inyectado."""
    console = Console(helper_config, helper)
    console.store.save_rules(
        demo.revision_rules(demo.LabConfig())["nominal"], "lab", expected_head=None
    )
    return console


@pytest.fixture()
def api_app(api_settings: ApiSettings, helper_console: Console):
    """Una sola aplicación por prueba: el estado (sesiones, diario, almacén) es el mismo."""
    return create_app(api_settings, console=helper_console)


@pytest.fixture()
def helper_client(api_app) -> TestClient:
    return TestClient(api_app, base_url=LOCAL)


@pytest.fixture()
def helper_client_factory(api_app):
    """Un cliente por hilo, sobre la misma aplicación.

    ``TestClient`` no está pensado para dos peticiones simultáneas sobre el mismo objeto: al
    bloquear una dentro del endpoint, la otra puede quedarse sin arrancar (visto en el runner de
    Windows, ``ProactorEventLoop`` sin ``_ssock``). Cada hilo con su cliente conserva la carrera que
    se quiere probar —dos peticiones a la vez contra el mismo estado— sin compartir el portal.
    """

    def build() -> TestClient:
        return TestClient(api_app, base_url=LOCAL)

    return build


@pytest.fixture()
def helper_headers(helper_client: TestClient) -> dict[str, str]:
    body = helper_client.get("/api/v1/session").json()
    return {
        "origin": LOCAL,
        "x-aigate-csrf": body["csrf_token"],
        "cookie": f"{body['session_cookie']}={helper_client.cookies.get(body['session_cookie'])}",
    }
