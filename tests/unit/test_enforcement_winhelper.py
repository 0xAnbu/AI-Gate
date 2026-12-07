"""Helper de Windows (E7.2): servidor por Named Pipe, autorización por SID y transporte.

Las primitivas ``ctypes`` (``CreateNamedPipeW``, ``CreateFileW``…) solo existen en Windows, así
que todas las pruebas inyectan el doble ``FakeApi``: ejercitan el framing, el límite de tamaño,
la autorización por SID, la traducción de errores y el núcleo :class:`Enforcer` completo con un
motor mínimo en memoria. Lo que se comprueba es la lógica que sí puede fallar en Windows.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any, Final

import pytest

from aigate import platform
from aigate.enforcement import helper, nft, winhelper, winpipe
from aigate.enforcement.client import EnforcementUnavailable
from aigate.enforcement.engine import Pin
from aigate.enforcement.helper import Enforcer

AGENT: Final = "lab-agent"
AUTHORIZED_SID: Final = "S-1-5-21-1111111111-2222222222-3333333333-1001"
OTHER_SID: Final = "S-1-5-21-1111111111-2222222222-3333333333-1002"
AGENT_SID: Final = "S-1-5-21-1111111111-2222222222-3333333333-2001"
PIPE: Final = "\\\\.\\pipe\\aigate-enforcer"


class FakeApi:
    """Doble del adaptador Win32: descriptores enteros y bytes en memoria.

    Cada conexión recibe el siguiente ``payload`` (una petición por conexión, como el pipe
    real): lo que un cliente envíe de más se descarta al cerrar, igual que en Windows.
    """

    def __init__(
        self,
        *payloads: bytes,
        pid: int = 4321,
        open_error: Exception | None = None,
        read_error: Exception | None = None,
        write_error: Exception | None = None,
    ):
        self.payloads = list(payloads)
        self.incoming = bytearray(self.payloads[0] if self.payloads else b"")
        self.sent = bytearray()
        self.pid = pid
        self.open_error = open_error
        self.read_error = read_error
        self.write_error = write_error
        self.handle = 11
        self.created: list[tuple[str, int, str]] = []
        self.read_sizes: list[int] = []
        self.disconnected: list[int] = []
        self.closed: list[int] = []

    def create(self, path: str, *, instances: int, sddl: str) -> int:
        self.created.append((path, instances, sddl))
        return self.handle

    def connect(self, handle: int, timeout: float) -> bool:
        if self.payloads:
            self.incoming = bytearray(self.payloads.pop(0))
        return True

    def read(self, handle: int, size: int, timeout: float) -> bytes:
        if self.read_error is not None:
            raise self.read_error
        self.read_sizes.append(size)
        chunk = bytes(self.incoming[:size])
        del self.incoming[:size]
        return chunk

    def write(self, handle: int, data: bytes, timeout: float) -> None:
        if self.write_error is not None:
            raise self.write_error
        self.sent += data

    def disconnect(self, handle: int) -> None:
        self.disconnected.append(handle)

    def close(self, handle: int) -> None:
        self.closed.append(handle)

    def open(self, path: str, timeout: float) -> int:
        if self.open_error is not None:
            raise self.open_error
        return self.handle

    def peer_pid(self, handle: int) -> int:
        return self.pid


class StubEngine:
    """Motor mínimo en memoria: el ámbito es el SID del agente y no hay tabla que leer."""

    backend: Final = "wfp"

    def __init__(self) -> None:
        self.callers: list[Any] = []

    def describe(self) -> dict[str, str]:
        return {"backend": self.backend, "table": "aigate_policy_windows"}

    def authorized_caller(self, config: dict[str, Any], caller: Any) -> bool:
        self.callers.append(caller)
        return caller == config["authorized_sid"]

    def pin(self, agent_cfg: dict[str, Any], config: dict[str, Any]) -> Pin:
        return Pin(f"sid:{agent_cfg['scope_sid']}", {"scope_sid": agent_cfg["scope_sid"]})

    def accredit(self, agent, process, agent_cfg, config):  # noqa: ANN001 - protocolo
        raise AssertionError("status no acredita proceso")

    def recheck(self, scope) -> list[str]:  # noqa: ANN001 - protocolo
        return []

    def table(self, pin: Pin) -> nft.TableState:
        return nft.ABSENT

    def verify(self, table, entries, agent_cfg, header) -> list[str]:  # noqa: ANN001
        return []

    def check(self, pin, entries, agent_cfg, header) -> None:  # noqa: ANN001
        """Nada que compilar: el motor de prueba no toca el kernel."""

    def install(self, pin, entries, agent_cfg, header) -> None:  # noqa: ANN001
        raise AssertionError("status no instala nada")

    def ruleset_digest(self, pin: Pin | None, exclude_own: bool) -> str:
        return "0" * 16


def windows_config(tmp_path) -> dict[str, Any]:
    return {
        "format": 1,
        "authorized_sid": AUTHORIZED_SID,
        "state_dir": str(tmp_path / "state"),
        "pipe_name": "aigate-enforcer",
        "agents": {
            AGENT: {
                "scope_sid": AGENT_SID,
                "account": "aigate-lab",
                "perimeter_iface": "vEthernet (AIGate)",
            }
        },
    }


def enforcer(tmp_path) -> tuple[Enforcer, StubEngine]:
    engine = StubEngine()
    return Enforcer(windows_config(tmp_path), engine), engine


def status_wire(request_id: str = "req-status") -> bytes:
    request = {"op": "status", "agent": AGENT, "request_id": request_id}
    return json.dumps(request).encode() + b"\n"


def lookup(sid: str | None) -> Callable[[int], str | None]:
    return lambda pid: sid


def serve_once(api: FakeApi, core: Enforcer, sid: str | None = AUTHORIZED_SID) -> dict[str, Any]:
    """Atiende una conexión del pipe con el SID autorizado (o el que se indique)."""
    return winpipe.serve_connection(api, api.handle, AUTHORIZED_SID, core, lookup(sid))


# --- Framing: una petición por conexión, terminada en \n, con tope de tamaño ----------------


def test_read_line_stops_at_the_first_newline() -> None:
    api = FakeApi(b'{"op":"status"}\nsobra')

    assert winpipe.read_line(api, api.handle, limit=64) == b'{"op":"status"}'


def test_read_line_rejects_a_message_longer_than_the_limit() -> None:
    api = FakeApi(b"12345\n")

    with pytest.raises(winpipe.WireError) as caught:
        winpipe.read_line(api, api.handle, limit=4)
    assert caught.value.code == "invalid_request"
    assert "4" in caught.value.message


def test_read_line_rejects_a_message_without_the_final_newline() -> None:
    api = FakeApi(b'{"op":"status"}')  # el cliente cerró sin terminar la línea

    with pytest.raises(winpipe.WireError) as caught:
        winpipe.read_line(api, api.handle, limit=64)
    assert caught.value.code == "invalid_request"


def test_read_line_uses_the_requested_code_for_the_client_side() -> None:
    api = FakeApi(b"")

    with pytest.raises(winpipe.WireError) as caught:
        winpipe.read_line(api, api.handle, limit=64, code="invalid_response")
    assert caught.value.code == "invalid_response"


def test_server_rejects_an_overlong_request_without_reaching_the_core(tmp_path) -> None:
    api = FakeApi(b"x" * (helper.MAX_REQUEST + 1))
    core, engine = enforcer(tmp_path)

    response = serve_once(api, core)

    assert response["ok"] is False
    assert response["error"]["code"] == "invalid_request"
    assert str(helper.MAX_REQUEST) in response["error"]["message"]
    assert engine.callers == []  # la petición nunca llegó al núcleo
    assert bytes(api.sent).endswith(b"\n")
    assert json.loads(api.sent)["ok"] is False


def test_server_closes_the_connection_after_an_unterminated_request(tmp_path) -> None:
    api = FakeApi(b'{"op":"status"}')  # sin '\n'
    core, _ = enforcer(tmp_path)
    config = windows_config(tmp_path)

    winpipe.serve(
        config,
        core,
        stop=lambda: bool(api.closed),
        api=api,
        lookup=lookup(AUTHORIZED_SID),
    )

    assert json.loads(api.sent)["error"]["code"] == "invalid_request"
    assert api.closed == [api.handle]
    assert api.disconnected == [api.handle]


def test_pipe_dacl_only_grants_system_administrators_and_the_authorized_sid(tmp_path) -> None:
    api = FakeApi()
    core, _ = enforcer(tmp_path)

    winpipe.serve(
        windows_config(tmp_path),
        core,
        stop=lambda: bool(api.created),
        api=api,
        lookup=lookup(AUTHORIZED_SID),
    )

    path, _, sddl = api.created[-1]
    assert path == PIPE
    assert sddl == f"D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;{AUTHORIZED_SID})"
    assert "WD" not in sddl  # ni Everyone ni usuarios autenticados en el pipe


# --- Identidad y autorización del cliente ---------------------------------------------------


def test_peer_identity_authorizes_only_the_configured_sid() -> None:
    assert winpipe.peer_identity(4321, lookup(AUTHORIZED_SID)).authorized(AUTHORIZED_SID)
    assert not winpipe.peer_identity(4321, lookup(OTHER_SID)).authorized(AUTHORIZED_SID)
    assert not winpipe.peer_identity(4321, lookup(None)).authorized(AUTHORIZED_SID)


def test_peer_identity_without_a_readable_token_is_not_authorized() -> None:
    def broken(pid: int) -> str:
        raise OSError(5, "acceso denegado al token")

    identity = winpipe.peer_identity(99, broken)

    assert identity.pid == 99
    assert identity.sid is None
    assert not identity.authorized(AUTHORIZED_SID)


def test_authorized_client_reaches_the_core_with_its_sid_as_caller(tmp_path) -> None:
    api = FakeApi(status_wire())
    core, engine = enforcer(tmp_path)

    serve_once(api, core)

    assert engine.callers == [AUTHORIZED_SID]


def test_another_sid_is_rejected_before_the_request_is_read(tmp_path) -> None:
    api = FakeApi(status_wire())
    core, engine = enforcer(tmp_path)

    response = serve_once(api, core, OTHER_SID)

    assert response["ok"] is False
    assert response["error"]["code"] == "unauthorized"
    assert api.read_sizes == []  # ni se lee la petición
    assert engine.callers == []


def test_client_that_cannot_be_identified_is_rejected(tmp_path) -> None:
    api = FakeApi(status_wire())
    core, engine = enforcer(tmp_path)

    def broken(pid: int) -> str:
        raise OSError(87, "handle no válido")

    response = winpipe.serve_connection(api, api.handle, AUTHORIZED_SID, core, broken)

    assert response["error"]["code"] == "unauthorized"
    assert engine.callers == []


# --- Transporte del cliente -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("open_error", "code"),
    [
        (FileNotFoundError(2, "no existe"), "helper_missing"),
        (PermissionError(5, "denegado"), "access_denied"),
        (TimeoutError("sin instancia"), "transport_timeout"),
    ],
)
def test_transport_translates_adapter_errors(open_error: Exception, code: str) -> None:
    transport = winpipe.PipeTransport(api=FakeApi(open_error=open_error))

    with pytest.raises(EnforcementUnavailable) as caught:
        transport.call({"op": "status"})
    assert caught.value.code == code


def test_transport_reports_a_cut_connection_as_unknown_result() -> None:
    api = FakeApi(write_error=OSError(232, "el pipe se cerró"))

    with pytest.raises(EnforcementUnavailable) as caught:
        winpipe.PipeTransport(api=api).call({"op": "status"})
    assert caught.value.code == "transport_timeout"
    assert "desconocido" in str(caught.value)
    assert api.closed == [api.handle]


def test_transport_reports_an_unexpected_open_error_as_helper_missing() -> None:
    api = FakeApi(open_error=OSError(6, "handle no válido"))

    with pytest.raises(EnforcementUnavailable) as caught:
        winpipe.PipeTransport(api=api).call({"op": "status"})
    assert caught.value.code == "helper_missing"


def test_transport_reports_a_reply_without_valid_json() -> None:
    transport = winpipe.PipeTransport(api=FakeApi(b"roto\n"))

    with pytest.raises(EnforcementUnavailable) as caught:
        transport.call({"op": "status"})
    assert caught.value.code == "invalid_response"


def test_transport_reports_a_reply_without_the_final_newline() -> None:
    transport = winpipe.PipeTransport(api=FakeApi(b'{"ok": true}'))

    with pytest.raises(EnforcementUnavailable) as caught:
        transport.call({"op": "status"})
    assert caught.value.code == "invalid_response"


def test_transport_reports_a_read_timeout_as_unknown_result() -> None:
    api = FakeApi(read_error=TimeoutError("sin datos"))

    with pytest.raises(EnforcementUnavailable) as caught:
        winpipe.PipeTransport(api=api).call({"op": "status"})
    assert caught.value.code == "transport_timeout"
    assert "desconocido" in str(caught.value)
    assert api.closed == [api.handle]  # el descriptor se cierra siempre


def test_transport_writes_one_json_line_and_parses_the_reply() -> None:
    api = FakeApi(b'{"ok": true, "current": {"token": {"epoch": "e-1"}}}\n')
    request = {"op": "status", "agent": AGENT, "request_id": "req-wire"}

    response = winpipe.PipeTransport(api=api).call(request)

    assert response == {"ok": True, "current": {"token": {"epoch": "e-1"}}}
    assert bytes(api.sent) == json.dumps(request).encode() + b"\n"


# --- Extremo a extremo: petición real de status por el pipe ---------------------------------


def test_status_request_round_trips_through_the_pipe(tmp_path) -> None:
    api = FakeApi(status_wire())
    core, engine = enforcer(tmp_path)

    response = serve_once(api, core)

    assert response["ok"] is True
    assert response["op"] == "status"
    assert response["agent"] == AGENT
    assert response["request_id"] == "req-status"
    assert response["backend"] == "wfp"
    assert response["helper_version"] == helper.HELPER_VERSION
    assert set(response["current"]["token"]) == {"epoch", "generation", "revision", "digest"}
    assert response["current"]["token"]["revision"] is None
    assert engine.callers == [AUTHORIZED_SID]
    assert json.loads(api.sent) == response  # por el cable viaja la respuesta completa
    assert (tmp_path / "state" / f"{AGENT}.json").is_file()


def test_serve_handles_one_connection_per_instance_until_stopped(tmp_path) -> None:
    api = FakeApi(status_wire("req-1"), status_wire("req-2"))
    core, _ = enforcer(tmp_path)

    winpipe.serve(
        windows_config(tmp_path),
        core,
        stop=lambda: len(api.closed) >= 2,
        api=api,
        lookup=lookup(AUTHORIZED_SID),
    )

    replies = [json.loads(line) for line in bytes(api.sent).splitlines()]
    assert [item["request_id"] for item in replies] == ["req-1", "req-2"]
    assert all(item["ok"] for item in replies)
    assert len(api.created) == 2  # una instancia por conexión
    assert api.closed == [api.handle, api.handle]


def test_serve_refuses_a_configuration_without_an_authorized_sid(tmp_path) -> None:
    config = windows_config(tmp_path)
    del config["authorized_sid"]

    with pytest.raises(ValueError, match="authorized_sid"):
        winpipe.serve(config, None, stop=lambda: False, api=FakeApi())


# --- Punto de entrada privilegiado ----------------------------------------------------------


def test_entry_point_refuses_without_elevation(monkeypatch, capsys) -> None:
    monkeypatch.setattr(platform, "elevated", lambda: False)

    assert winhelper.main([]) == 2
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False
    assert payload["error"]["code"] == "not_root"


def test_entry_point_refuses_free_arguments(monkeypatch, capsys) -> None:
    monkeypatch.setattr(platform, "elevated", lambda: False)

    assert winhelper.main(["--pipe", "otro"]) == 2
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "invalid_request"
    assert winhelper.main(["--config"]) == 2
    assert json.loads(capsys.readouterr().out)["error"]["code"] == "invalid_request"


def test_entry_point_never_starts_from_an_untrusted_configuration(
    monkeypatch, capsys, tmp_path
) -> None:
    monkeypatch.setattr(platform, "elevated", lambda: True)
    missing = tmp_path / "enforcer.json"

    assert winhelper.main(["--config", str(missing)]) == 2
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False
    assert payload["error"]["code"] == "untrusted_config"
    assert str(missing) in payload["error"]["message"]


def test_entry_point_delegates_to_the_helper_once_elevated(monkeypatch, capsys, tmp_path) -> None:
    """Servido el pipe no se vuelve: ``main`` sale solo cuando ``serve`` termina."""
    config = tmp_path / "enforcer.json"
    config.write_text(json.dumps(windows_config(tmp_path)))
    trusted: list[str] = []
    monkeypatch.setattr(platform, "elevated", lambda: True)
    monkeypatch.setattr(winhelper, "_check_trusted", lambda path, what: trusted.append(str(path)))
    monkeypatch.setattr(winhelper, "_trusted_modules", lambda: None)
    monkeypatch.setattr(winhelper, "load_config", lambda path: windows_config(tmp_path))
    monkeypatch.setattr(winhelper.engines, "select", lambda cfg: StubEngine())
    monkeypatch.setattr(winhelper, "serve", lambda cfg, core: None)

    assert winhelper.main(["--config", str(config)]) == 0

    startup = json.loads(capsys.readouterr().out)
    assert startup == {
        "ok": True,
        "pipe": PIPE,
        "backend": "wfp",
        "helper_version": helper.HELPER_VERSION,
    }
    assert str(config) in trusted  # la configuración se comprueba antes de leerla
