"""Contrato del resolutor DNS del laboratorio: bloqueo, reenvío y degradación.

Lo que se prueba aquí no depende de la red ni de privilegios: los resolutores de mentira viven
en ``127.0.0.1`` y el stub escucha en un puerto efímero del propio proceso. Todo paquete se
construye a mano para que el caso (una pregunta, cero preguntas, bytes truncados) sea explícito.
"""

from __future__ import annotations

import json
import socket
import struct
import threading
import time
from pathlib import Path

import pytest

from aigate.enforcement import dnsguard as guard

HEADER = struct.Struct("!HHHHHH")
#: Respuesta A fija del resolutor de mentira: puntero al nombre de la pregunta y 93.184.216.34.
ANSWER = b"\xc0\x0c" + struct.pack("!HHIH", 1, 1, 60, 4) + bytes((93, 184, 216, 34))
BUFFER = 4096


def query(name: str, qtype: int = 1, message_id: int = 0x1234, flags: int = 0x0100) -> bytes:
    """Consulta bien formada con una pregunta y sin compresión."""
    labels = b"".join(bytes([len(part)]) + part.encode("ascii") for part in name.split("."))
    return HEADER.pack(message_id, flags, 1, 0, 0, 0) + labels + b"\x00" + _type_class(qtype)


def _type_class(qtype: int) -> bytes:
    return struct.pack("!HH", qtype, 1)


def _resolver(
    tmp_path: Path, domains: list[str], upstreams: tuple[tuple[str, int], ...] = ()
) -> guard.Resolver:
    state = tmp_path / "estado.json"
    state.write_text(json.dumps({"revision": "r0001", "domains": domains}), encoding="utf-8")
    return guard.Resolver(blocklist=guard.Blocklist(state), upstreams=upstreams, timeout=0.5)


def _ask_udp(address: tuple[str, int], packet: bytes, timeout: float = 2.0) -> bytes:
    """Envía ``packet`` hasta que el stub conteste: hace de espera de arranque y de consulta."""
    deadline = time.monotonic() + timeout
    last: OSError | None = None
    while time.monotonic() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.settimeout(0.2)
            try:
                sock.sendto(packet, address)
                return sock.recv(BUFFER)
            except OSError as error:
                last = error
    raise AssertionError(f"el resolutor no contestó en {timeout}s: {last}")


def _ask_tcp(address: tuple[str, int], packet: bytes, timeout: float = 2.0) -> bytes:
    """Consulta TCP con prefijo de longitud, reintentando mientras el stub arranca."""
    deadline = time.monotonic() + timeout
    last: OSError | None = None
    while time.monotonic() < deadline:
        try:
            with socket.create_connection(address, timeout=0.5) as sock:
                sock.sendall(guard.LENGTH.pack(len(packet)) + packet)
                size = guard.LENGTH.unpack(guard.recv_exact(sock, 2))[0]
                return guard.recv_exact(sock, size)
        except OSError as error:
            last = error
    raise AssertionError(f"el resolutor no contestó por TCP en {timeout}s: {last}")


class UpstreamFalso:
    """Resolutor de mentira por UDP: contesta siempre la misma respuesta A y cuenta peticiones."""

    def __init__(self) -> None:
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.bind(("127.0.0.1", 0))
        self.sock.settimeout(0.2)
        self.address = self.sock.getsockname()
        self.recibidas: list[bytes] = []
        self._cerrado = threading.Event()
        self._hilo = threading.Thread(target=self._servir, daemon=True)
        self._hilo.start()

    def _servir(self) -> None:
        while not self._cerrado.is_set():
            try:
                consulta, peer = self.sock.recvfrom(BUFFER)
            except TimeoutError:
                continue
            except OSError:
                return
            self.recibidas.append(consulta)
            self.sock.sendto(_fixed_answer(consulta), peer)

    def close(self) -> None:
        self._cerrado.set()
        self._hilo.join(timeout=2.0)
        self.sock.close()


class UpstreamFalsoTcp:
    """Resolutor de mentira por TCP, para probar que el reenvío usa una conexión TCP."""

    def __init__(self) -> None:
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.sock.settimeout(0.2)
        self.address = self.sock.getsockname()
        self.recibidas: list[bytes] = []
        self._cerrado = threading.Event()
        self._hilo = threading.Thread(target=self._servir, daemon=True)
        self._hilo.start()

    def _servir(self) -> None:
        while not self._cerrado.is_set():
            try:
                conn, _ = self.sock.accept()
            except TimeoutError:
                continue
            except OSError:
                return
            with conn:
                conn.settimeout(2.0)
                try:
                    size = guard.LENGTH.unpack(guard.recv_exact(conn, 2))[0]
                    consulta = guard.recv_exact(conn, size)
                except OSError:
                    continue
                self.recibidas.append(consulta)
                respuesta = _fixed_answer(consulta)
                conn.sendall(guard.LENGTH.pack(len(respuesta)) + respuesta)

    def close(self) -> None:
        self._cerrado.set()
        self._hilo.join(timeout=2.0)
        self.sock.close()


def _fixed_answer(consulta: bytes) -> bytes:
    message_id = HEADER.unpack_from(consulta)[0]
    return HEADER.pack(message_id, 0x8180, 1, 1, 0, 0) + consulta[12:] + ANSWER


def test_exact_pattern_matches_only_that_name() -> None:
    assert guard.is_blocked(("google.com",), "google.com")
    assert not guard.is_blocked(("google.com",), "www.google.com")
    assert not guard.is_blocked(("google.com",), "example.invalid")


def test_wildcard_matches_subdomains_but_not_the_base() -> None:
    assert guard.is_blocked(("*.example.org",), "www.example.org")
    assert guard.is_blocked(("*.example.org",), "a.b.example.org")
    assert not guard.is_blocked(("*.example.org",), "example.org")
    assert not guard.is_blocked(("*.example.org",), "notexample.org")


def test_patterns_are_normalized_and_invalid_ones_are_ignored(tmp_path: Path) -> None:
    state = tmp_path / "estado.json"
    state.write_text(
        json.dumps({"domains": ["Google.COM.", "", "*.Example.ORG", 7, "-mal.com", "google.com"]}),
        encoding="utf-8",
    )
    assert guard.Blocklist(state).patterns() == ("google.com", "*.example.org")


@pytest.mark.parametrize("content", ["{ no es json", "[]", '{"domains": "google.com"}', "{}"])
def test_unusable_state_blocks_nothing(tmp_path: Path, content: str) -> None:
    state = tmp_path / "estado.json"
    state.write_text(content, encoding="utf-8")
    assert guard.Blocklist(state).patterns() == ()


def test_missing_state_file_blocks_nothing(tmp_path: Path) -> None:
    assert guard.Blocklist(tmp_path / "no-existe.json").patterns() == ()


def test_blocked_name_answers_nxdomain(tmp_path: Path) -> None:
    resolver = _resolver(tmp_path, ["google.com", "*.example.org"])
    packet = query("google.com", qtype=28)
    response = resolver.resolve(packet, tcp=False)
    assert response is not None
    message_id, flags, questions, answers, authority, extra = HEADER.unpack_from(response)
    assert message_id == 0x1234
    assert flags & guard.QR and flags & guard.RD and flags & guard.RA
    assert flags & guard.RCODE == guard.NXDOMAIN
    assert (questions, answers, authority, extra) == (1, 0, 0, 0)
    assert response[HEADER.size :] == packet[HEADER.size :]
    assert len(response) == len(packet)


@pytest.mark.parametrize("name", ["www.example.org", "a.b.example.org", "google.com"])
def test_every_blocked_qtype_is_nxdomain(tmp_path: Path, name: str) -> None:
    resolver = _resolver(tmp_path, ["google.com", "*.example.org"])
    for qtype in (1, 28, 65, 255):
        response = resolver.resolve(query(name, qtype=qtype), tcp=False)
        assert response is not None
        assert HEADER.unpack_from(response)[1] & guard.RCODE == guard.NXDOMAIN


def test_forwarding_passes_the_answer_and_blocks_locally(tmp_path: Path) -> None:
    upstream = UpstreamFalso()
    server: guard.Server | None = None
    try:
        resolver = _resolver(tmp_path, ["google.com"], upstreams=(upstream.address,))
        server = guard.Server(("127.0.0.1", 0), resolver)
        server.start()
        forwarded = _ask_udp(server.address, query("example.invalid"))
        assert forwarded.endswith(ANSWER)
        assert HEADER.unpack_from(forwarded)[3] == 1  # ANCOUNT
        assert len(upstream.recibidas) == 1
        before = len(upstream.recibidas)
        blocked = _ask_udp(server.address, query("google.com", message_id=0x7777))
        assert HEADER.unpack_from(blocked)[0] == 0x7777
        assert HEADER.unpack_from(blocked)[1] & guard.RCODE == guard.NXDOMAIN
        assert len(upstream.recibidas) == before  # el nombre bloqueado no sale del stub
    finally:
        if server is not None:
            server.stop()
        upstream.close()


def test_dead_upstream_degrades_to_servfail(tmp_path: Path) -> None:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as idle:
        idle.bind(("127.0.0.1", 0))
        resolver = guard.Resolver(
            blocklist=guard.Blocklist(tmp_path / "estado.json"),
            upstreams=(idle.getsockname(),),
            timeout=0.2,
        )
        packet = query("example.invalid", message_id=0x4242)
        response = resolver.resolve(packet, tcp=False)
    assert response is not None
    message_id, flags, questions, answers, authority, extra = HEADER.unpack_from(response)
    assert message_id == 0x4242
    assert flags & guard.RCODE == guard.SERVFAIL
    assert (questions, answers, authority, extra) == (1, 0, 0, 0)
    assert response[HEADER.size :] == packet[HEADER.size :]


def test_tcp_blocked_answers_nxdomain_with_length_prefix(tmp_path: Path) -> None:
    resolver = _resolver(tmp_path, ["google.com"])
    server = guard.Server(("127.0.0.1", 0), resolver)
    server.start()
    try:
        response = _ask_tcp(server.address, query("google.com", message_id=0x2222))
    finally:
        server.stop()
    assert HEADER.unpack_from(response)[0] == 0x2222
    assert HEADER.unpack_from(response)[1] & guard.RCODE == guard.NXDOMAIN


def test_tcp_forwarding_uses_a_tcp_upstream(tmp_path: Path) -> None:
    upstream = UpstreamFalsoTcp()
    server: guard.Server | None = None
    try:
        resolver = _resolver(tmp_path, ["google.com"], upstreams=(upstream.address,))
        server = guard.Server(("127.0.0.1", 0), resolver)
        server.start()
        response = _ask_tcp(server.address, query("example.invalid"))
        assert response.endswith(ANSWER)
        assert len(upstream.recibidas) == 1
        blocked = _ask_tcp(server.address, query("google.com"))
        assert HEADER.unpack_from(blocked)[1] & guard.RCODE == guard.NXDOMAIN
        assert len(upstream.recibidas) == 1
    finally:
        if server is not None:
            server.stop()
        upstream.close()


def test_truncated_packet_is_dropped_without_raising(tmp_path: Path) -> None:
    resolver = _resolver(tmp_path, ["google.com"])
    assert resolver.resolve(b"\x00\x01\x02", tcp=False) is None
    assert resolver.resolve(b"", tcp=True) is None
    assert resolver.discarded == 2


def test_question_count_other_than_one_answers_formerr(tmp_path: Path) -> None:
    resolver = _resolver(tmp_path, ["google.com"])
    packet = HEADER.pack(0x1234, 0x0100, 0, 0, 0, 0)
    response = resolver.resolve(packet, tcp=False)
    assert response is not None
    message_id, flags, questions, answers, authority, extra = HEADER.unpack_from(response)
    assert message_id == 0x1234
    assert flags & guard.QR and flags & guard.RD and flags & guard.RA
    assert flags & guard.RCODE == guard.FORMERR
    assert (questions, answers, authority, extra) == (0, 0, 0, 0)
    two = HEADER.pack(0x1234, 0x0100, 2, 0, 0, 0) + query("google.com")[HEADER.size :]
    assert HEADER.unpack_from(resolver.resolve(two, tcp=False))[1] & guard.RCODE == guard.FORMERR


def test_truncated_packet_gets_no_reply_and_the_server_survives(tmp_path: Path) -> None:
    resolver = _resolver(tmp_path, ["google.com"])
    server = guard.Server(("127.0.0.1", 0), resolver)
    server.start()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.settimeout(0.3)
            sock.sendto(b"\x00" * 5, server.address)
            with pytest.raises(TimeoutError):
                sock.recv(BUFFER)
        response = _ask_udp(server.address, query("google.com"))
        assert HEADER.unpack_from(response)[1] & guard.RCODE == guard.NXDOMAIN
    finally:
        server.stop()


def test_missing_state_file_forwards_everything(
    tmp_path: Path, capsys: pytest.CaptureFixture
) -> None:
    upstream = UpstreamFalso()
    server: guard.Server | None = None
    try:
        resolver = guard.Resolver(
            blocklist=guard.Blocklist(tmp_path / "no-existe.json"),
            upstreams=(upstream.address,),
            timeout=0.5,
        )
        server = guard.Server(("127.0.0.1", 0), resolver)
        server.start()
        response = _ask_udp(server.address, query("google.com"))
        assert response.endswith(ANSWER)
        assert len(upstream.recibidas) == 1
    finally:
        if server is not None:
            server.stop()
        upstream.close()
    assert "ausente" in capsys.readouterr().err


def test_upstream_pointing_at_itself_is_a_usage_error() -> None:
    with pytest.raises(guard.UsageError):
        guard.parse_args(
            ["--listen", "127.0.0.1:5333", "--state", "estado.json", "--upstream", "127.0.0.1:5333"]
        )


def test_help_and_bad_arguments_exit_codes() -> None:
    with pytest.raises(SystemExit) as helped:
        guard.parse_args(["--help"])
    assert helped.value.code == 0
    with pytest.raises(guard.UsageError):
        guard.parse_args(["--state", "estado.json"])
    with pytest.raises(guard.UsageError):
        guard.parse_args(["--listen", "127.0.0.1", "--state", "estado.json"])
    with pytest.raises(guard.UsageError):
        guard.parse_args(["--listen", "127.0.0.1:5333", "--state", "estado.json", "--bogus"])
    with pytest.raises(guard.UsageError):
        guard.parse_args(["--listen", "127.0.0.1:5333", "--state", "e.json", "--timeout", "0"])
    assert guard.main(["--listen", "127.0.0.1:5333", "--state", "e.json", "--bogus"]) == 2
