"""Resolutor DNS de reenvío con lista de bloqueo, sólo con la biblioteca estándar.

Se ejecuta como root en el lado host del veth del laboratorio y es el ``resolv.conf`` del
namespace: un nombre bloqueado deja de resolverse (NXDOMAIN) dentro del namespace sin tocar el
tráfico del resto del sistema.

Formas del contrato:

* el fichero ``--state`` lo escribe otro componente; aquí sólo se lee su clave ``domains``
  (nombres exactos o comodines ``*.base``), que se relee cuando cambian ``mtime`` o tamaño. Un
  fichero ausente, ilegible o con JSON inválido significa «no se bloquea nada», con un único
  aviso por cambio de estado: el resolutor degrada, nunca aborta;
* una consulta DNS admite exactamente una pregunta. El resto de paquetes se descartan (o se
  responden con FORMERR) y jamás levantan una excepción hacia el bucle del servidor;
* el reenvío es de un solo intento por resolutor y la respuesta se devuelve tal cual; si nadie
  contesta, el cliente ve SERVFAIL.

El proceso no escribe nunca en stdout: todo el registro va a stderr.
"""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
import signal
import socket
import socketserver
import struct
import sys
import threading
import time
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Final, NoReturn

from aigate.policy.rules import domain_matches, normalize_domain

__all__ = [
    "Blocklist",
    "Config",
    "Resolver",
    "Server",
    "UsageError",
    "is_blocked",
    "main",
    "normalize_patterns",
    "parse_query",
]

#: Prefijo de todas las líneas de registro.
NAME: Final = "dnsguard"
DNS_PORT: Final = 53
#: Espera por resolutor cuando no se indica ``--timeout``.
DEFAULT_TIMEOUT: Final = 2.0
#: Resolutores de reserva si no hay ninguno utilizable en ``/etc/resolv.conf``.
FALLBACK_UPSTREAMS: Final[tuple[str, ...]] = ("1.1.1.1", "9.9.9.9")
RESOLV_CONF: Final = Path("/etc/resolv.conf")
MAX_PACKET: Final = 65535
#: Los descartes se cuentan; sólo el primero y cada cien se registran.
DISCARD_NOTICE_EVERY: Final = 100

HEADER: Final = struct.Struct("!HHHHHH")
LENGTH: Final = struct.Struct("!H")

QR: Final = 0x8000
RD: Final = 0x0100
RA: Final = 0x0080
#: Bits que se conservan de la cabecera de la consulta al responder.
KEEP: Final = 0x7900  # opcode (0x7800) | RD (0x0100)
RCODE: Final = 0x000F

NOERROR: Final = 0
FORMERR: Final = 1
SERVFAIL: Final = 2
NXDOMAIN: Final = 3

Address = tuple[str, int]
Upstream = tuple[str, int]


def log(message: str) -> None:
    """Una línea de registro en stderr, ya con el prefijo del proceso."""
    print(f"{NAME}: {message}", file=sys.stderr, flush=True)


def format_address(address: Address) -> str:
    return f"{address[0]}:{address[1]}"


class UsageError(ValueError):
    """Los argumentos no describen una ejecución válida; se sale con código 2."""


class Malformed(ValueError):
    """El paquete no es una consulta que este resolutor pueda atender: se descarta."""


class UnsupportedQuestionCount(ValueError):
    """QDCOUNT distinto de 1: se responde FORMERR sin interpretar el resto."""

    def __init__(self, count: int) -> None:
        super().__init__(f"{count} preguntas")
        self.count = count


@dataclass(frozen=True)
class Query:
    """Consulta ya validada: normalizada y con su sección de pregunta intacta."""

    message_id: int
    flags: int
    name: str
    qtype: int
    #: Bytes exactos de la pregunta (QNAME + QTYPE + QCLASS), para repetirla tal cual.
    question: bytes


def parse_query(packet: bytes) -> Query:
    """Interpreta una consulta de una sola pregunta, sin compresión en el nombre.

    Lanza :class:`Malformed` si el paquete se sale del formato admitido y
    :class:`UnsupportedQuestionCount` si ``QDCOUNT`` no es 1.
    """
    if len(packet) < HEADER.size:
        raise Malformed(f"cabecera incompleta ({len(packet)} bytes)")
    message_id, flags, questions, _, _, _ = HEADER.unpack_from(packet)
    if questions != 1:
        raise UnsupportedQuestionCount(questions)
    labels: list[bytes] = []
    offset = HEADER.size
    length = 0
    while True:
        if offset >= len(packet):
            raise Malformed("nombre sin terminar")
        size = packet[offset]
        if size == 0:
            offset += 1
            break
        if size & 0xC0:
            raise Malformed("compresión en la pregunta")
        start = offset + 1
        end = start + size
        if end > len(packet):
            raise Malformed("etiqueta fuera del paquete")
        labels.append(packet[start:end])
        length += size + 1
        if length > 253:
            raise Malformed("nombre demasiado largo")
        offset = end
    if not labels:
        raise Malformed("nombre vacío")
    if offset + 4 > len(packet):
        raise Malformed("pregunta truncada")
    qtype, _ = struct.unpack_from("!HH", packet, offset)
    try:
        name = b".".join(labels).decode("ascii")
    except UnicodeDecodeError as error:
        raise Malformed(f"nombre no ASCII ({error})") from error
    return Query(
        message_id=message_id,
        flags=flags,
        name=name.lower().removesuffix("."),
        qtype=qtype,
        question=packet[HEADER.size : offset + 4],
    )


def error_response(packet: bytes, rcode: int, *, question: bytes | None = None) -> bytes:
    """Respuesta de error: QR y RA puestos, RD y opcode como venían, y la pregunta repetida."""
    message_id, flags = struct.unpack_from("!HH", packet)
    answer = (flags & KEEP) | QR | RA | (rcode & RCODE)
    return HEADER.pack(message_id, answer, 0 if question is None else 1, 0, 0, 0) + (
        question or b""
    )


def normalize_patterns(items: Sequence[Any]) -> tuple[tuple[str, ...], list[str]]:
    """Patrones normalizados (sin duplicados, en orden) y el aviso de cada patrón ignorado."""
    patterns: dict[str, None] = {}
    warnings: list[str] = []
    for index, item in enumerate(items):
        if not isinstance(item, str):
            warnings.append(f"patrón #{index} ignorado: se esperaba texto, no {item!r}")
            continue
        if not item.strip():
            warnings.append(f"patrón #{index} ignorado: vacío")
            continue
        try:
            pattern = normalize_domain(item, allow_wildcard=True)
        except ValueError as error:
            warnings.append(f"patrón {item!r} ignorado: {error}")
            continue
        patterns.setdefault(pattern, None)
    return tuple(patterns), warnings


class Blocklist:
    """Patrones del fichero de estado, releídos sólo cuando cambia ``mtime`` o tamaño."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self._lock = threading.Lock()
        self._signature: tuple[Any, ...] | None = None
        self._patterns: tuple[str, ...] = ()

    def patterns(self) -> tuple[str, ...]:
        """Patrones vigentes; un cambio del fichero se relee una sola vez por cambio."""
        signature = self._signature_of()
        with self._lock:
            if signature == self._signature:
                return self._patterns
            self._signature = signature
            self._patterns = self._reload()
            return self._patterns

    def _signature_of(self) -> tuple[Any, ...]:
        try:
            status = os.stat(self.path)
        except FileNotFoundError:
            return ("ausente",)
        except OSError:
            return ("ilegible",)
        return (status.st_mtime_ns, status.st_size)

    def _reload(self) -> tuple[str, ...]:
        try:
            raw = self.path.read_bytes()
        except FileNotFoundError:
            log(f"estado {self.path} ausente: no se bloquea ningún nombre")
            return ()
        except OSError as error:
            detail = error.strerror or str(error)
            log(f"estado {self.path} ilegible ({detail}): no se bloquea ningún nombre")
            return ()
        try:
            document = json.loads(raw)
        except ValueError as error:  # json.JSONDecodeError y UnicodeDecodeError son ValueError
            log(f"estado {self.path} no es JSON válido ({error}): no se bloquea ningún nombre")
            return ()
        domains = document.get("domains") if isinstance(document, dict) else None
        if not isinstance(domains, list):
            log(f"estado {self.path}: 'domains' ausente o no es una lista: no se bloquea nada")
            return ()
        patterns, warnings = normalize_patterns(domains)
        for warning in warnings:
            log(f"estado {self.path}: {warning}")
        log(f"estado {self.path}: {len(patterns)} patrones activos")
        return patterns


def is_blocked(patterns: Iterable[str], name: str) -> bool:
    """``name`` ya viene normalizado (minúsculas, sin punto final)."""
    return any(domain_matches(pattern, name) for pattern in patterns)


def recv_exact(sock: socket.socket, size: int) -> bytes:
    """Lee ``size`` bytes; lanza ``OSError`` si la conexión se cierra antes."""
    chunks: list[bytes] = []
    pending = size
    while pending:
        chunk = sock.recv(pending)
        if not chunk:
            raise ConnectionError(f"conexión cerrada con {pending} bytes pendientes")
        chunks.append(chunk)
        pending -= len(chunk)
    return b"".join(chunks)


def _matches(reply: bytes, message_id: int) -> bool:
    """La respuesta pertenece a la consulta: mismo ID y bit QR puesto."""
    if len(reply) < HEADER.size:
        return False
    reply_id, flags = struct.unpack_from("!HH", reply)
    return reply_id == message_id and bool(flags & QR)


def ask_udp(packet: bytes, upstream: Upstream, timeout: float) -> bytes | None:
    """Un único intento UDP; ``None`` si el resolutor no contesta a tiempo."""
    message_id = HEADER.unpack_from(packet)[0]
    family, kind, proto, _, address = socket.getaddrinfo(
        upstream[0], upstream[1], type=socket.SOCK_DGRAM
    )[0]
    deadline = time.monotonic() + timeout
    with socket.socket(family, kind, proto) as sock:
        sock.settimeout(timeout)
        sock.sendto(packet, address)
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            sock.settimeout(remaining)
            try:
                reply, _ = sock.recvfrom(MAX_PACKET)
            except TimeoutError:
                return None
            if _matches(reply, message_id):
                return reply
            log(f"resolutor {format_address(upstream)}: respuesta ajena a la consulta, se ignora")


def ask_tcp(packet: bytes, upstream: Upstream, timeout: float) -> bytes | None:
    """Un único intento TCP (RFC 1035 §4.2.2); ``None`` si la respuesta no corresponde."""
    message_id = HEADER.unpack_from(packet)[0]
    family, kind, proto, _, address = socket.getaddrinfo(
        upstream[0], upstream[1], type=socket.SOCK_STREAM
    )[0]
    with socket.socket(family, kind, proto) as sock:
        sock.settimeout(timeout)
        sock.connect(address)
        sock.sendall(LENGTH.pack(len(packet)) + packet)
        size = LENGTH.unpack(recv_exact(sock, LENGTH.size))[0]
        reply = recv_exact(sock, size)
        return reply if _matches(reply, message_id) else None


@dataclass
class Resolver:
    """Decide por consulta: bloquear, reenviar o degradar a SERVFAIL."""

    blocklist: Blocklist
    upstreams: tuple[Upstream, ...]
    timeout: float = DEFAULT_TIMEOUT
    #: Paquetes malformados descartados desde el arranque (se registran a saltos).
    discarded: int = field(default=0, init=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, init=False, repr=False)

    def resolve(self, packet: bytes, *, tcp: bool) -> bytes | None:
        """Respuesta para ``packet``, o ``None`` si el paquete se descarta sin contestar."""
        try:
            query = parse_query(packet)
        except UnsupportedQuestionCount as error:
            log(f"paquete con {error.count} preguntas: se responde FORMERR")
            return error_response(packet, FORMERR)
        except Malformed as error:
            self._note_discard(error)
            return None
        if is_blocked(self.blocklist.patterns(), query.name):
            log(f"bloqueado {query.name} tipo={query.qtype}")
            return error_response(packet, NXDOMAIN, question=query.question)
        reply = self._forward(packet, query, tcp=tcp)
        if reply is None:
            return error_response(packet, SERVFAIL, question=query.question)
        return reply

    def _forward(self, packet: bytes, query: Query, *, tcp: bool) -> bytes | None:
        reason = "no hay resolutores configurados"
        for upstream in self.upstreams:
            try:
                reply = (
                    ask_tcp(packet, upstream, self.timeout)
                    if tcp
                    else ask_udp(packet, upstream, self.timeout)
                )
            except OSError as error:
                reason = f"{format_address(upstream)}: {error.strerror or error}"
                continue
            if reply is not None:
                return reply
            reason = f"{format_address(upstream)}: respuesta que no corresponde a la consulta"
        log(f"sin respuesta para {query.name} ({reason}): se responde SERVFAIL")
        return None

    def _note_discard(self, error: Malformed) -> None:
        with self._lock:
            self.discarded += 1
            count = self.discarded
        if count == 1 or count % DISCARD_NOTICE_EVERY == 0:
            log(f"descartados {count} paquetes malformados (último: {error})")


class _Quiet:
    """Un fallo de una consulta no tumba el proceso ni ensucia la salida con trazas."""

    def handle_error(self, request: Any, client_address: Any) -> None:
        error = sys.exception()
        log(f"consulta de {client_address[0]} abandonada: {error!r}")


class _UdpHandler(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        packet, sock = self.request
        reply = self.server.resolver.resolve(packet, tcp=False)
        if reply is None:
            return
        try:
            sock.sendto(reply, self.client_address)
        except OSError as error:
            log(f"no se pudo responder a {self.client_address[0]} ({error}); se descarta")


class _TcpHandler(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        sock: socket.socket = self.request
        resolver: Resolver = self.server.resolver
        sock.settimeout(resolver.timeout)
        try:
            size = LENGTH.unpack(recv_exact(sock, LENGTH.size))[0]
            packet = recv_exact(sock, size)
        except (OSError, ValueError) as error:
            log(f"cliente TCP {self.client_address[0]}: consulta incompleta ({error})")
            return
        reply = resolver.resolve(packet, tcp=True)
        if reply is None:
            return
        try:
            sock.sendall(LENGTH.pack(len(reply)) + reply)
        except OSError as error:
            log(f"cliente TCP {self.client_address[0]}: envío fallido ({error})")


class _UdpServer(_Quiet, socketserver.ThreadingUDPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: Address, resolver: Resolver) -> None:
        self.resolver = resolver
        super().__init__(address, _UdpHandler)


class _TcpServer(_Quiet, socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: Address, resolver: Resolver) -> None:
        self.resolver = resolver
        super().__init__(address, _TcpHandler)


class Server:
    """UDP y TCP en la misma dirección; cada consulta en su hilo y un fallo no tumba nada."""

    def __init__(self, listen: Address, resolver: Resolver) -> None:
        self._udp, self._tcp = _bind_pair(listen, resolver)
        self._running: list[tuple[socketserver.BaseServer, threading.Thread]] = []

    @property
    def address(self) -> Address:
        """Dirección realmente ligada (con el puerto efímero resuelto)."""
        host, port = self._udp.server_address[0], self._udp.server_address[1]
        return host, port

    def start(self) -> None:
        for name, server in (("udp", self._udp), ("tcp", self._tcp)):
            thread = threading.Thread(
                target=server.serve_forever,
                kwargs={"poll_interval": 0.2},
                name=f"{NAME}-{name}",
                daemon=True,
            )
            thread.start()
            self._running.append((server, thread))

    def stop(self) -> None:
        """Cierra los dos servidores y sus hilos; seguro aunque no se haya arrancado."""
        while self._running:
            server, thread = self._running.pop()
            server.shutdown()
            thread.join(timeout=5.0)
        for server in (self._udp, self._tcp):
            server.server_close()


def _bind_pair(listen: Address, resolver: Resolver) -> tuple[_UdpServer, _TcpServer]:
    """Liga UDP y TCP en la misma dirección; con puerto 0 se busca un efímero común."""
    host, port = listen
    last: OSError | None = None
    for _ in range(1 if port else 8):
        udp = _UdpServer((host, port), resolver)
        try:
            return udp, _TcpServer((host, udp.server_address[1]), resolver)
        except OSError as error:
            udp.server_close()
            last = error
            if port:
                raise
    raise last or OSError(f"no se pudo ligar UDP y TCP en {host}:{port}")


def parse_address(text: str) -> Address:
    """``HOST:PUERTO`` de ``--listen``."""
    host, separator, raw_port = text.rpartition(":")
    if not separator or not host:
        raise UsageError(f"--listen necesita HOST:PUERTO, no {text!r}")
    try:
        port = int(raw_port)
    except ValueError:
        raise UsageError(f"--listen: el puerto {raw_port!r} no es un número") from None
    if not 0 < port <= 65535:
        raise UsageError(f"--listen: el puerto {port} queda fuera de 1-65535")
    if ":" in host:
        raise UsageError(f"--listen admite IPv4 HOST:PUERTO, no {text!r}")
    return host, port


def parse_upstream(text: str) -> Upstream:
    """``HOST`` o ``HOST:PUERTO``; una IPv6 sin corchetes se toma como host con puerto 53."""
    host, port = text.strip(), DNS_PORT
    if host.count(":") == 1:
        host, _, raw_port = host.partition(":")
        try:
            port = int(raw_port)
        except ValueError:
            raise UsageError(
                f"--upstream {text!r}: el puerto {raw_port!r} no es un número"
            ) from None
        if not 0 < port <= 65535:
            raise UsageError(f"--upstream {text!r}: el puerto queda fuera de 1-65535")
    if not host:
        raise UsageError(f"--upstream {text!r}: falta la dirección")
    return host, port


def _usable_resolver(host: str) -> bool:
    """Un ``nameserver`` sirve si es una dirección IP concreta (no ``0.0.0.0`` ni ``::``)."""
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return not address.is_unspecified


def system_resolvers(path: Path = RESOLV_CONF) -> tuple[Upstream, ...]:
    """``nameserver`` no comentados de ``/etc/resolv.conf``; vacío si no hay ninguno útil."""
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError as error:
        log(f"no se pudo leer {path} ({error.strerror or error})")
        return ()
    hosts: dict[str, None] = {}
    for line in text.splitlines():
        fields = line.split("#", 1)[0].split(";", 1)[0].split()
        if len(fields) < 2 or fields[0] != "nameserver":
            continue
        if _usable_resolver(fields[1]):
            hosts.setdefault(fields[1], None)
    return tuple((host, DNS_PORT) for host in hosts)


def parse_upstreams(text: str | None) -> tuple[Upstream, ...]:
    """Resolutores de ``--upstream``, o los del sistema y, si no hay, los de reserva."""
    if text is None:
        found = system_resolvers()
        if found:
            return found
        fallback = ", ".join(FALLBACK_UPSTREAMS)
        log(f"sin nameserver utilizable en {RESOLV_CONF}: se usan {fallback}")
        return tuple((host, DNS_PORT) for host in FALLBACK_UPSTREAMS)
    upstreams = tuple(parse_upstream(item) for item in text.split(",") if item.strip())
    if not upstreams:
        raise UsageError(f"--upstream no contiene ninguna dirección: {text!r}")
    return upstreams


@dataclass(frozen=True)
class Config:
    """Ejecución ya validada."""

    listen: Address
    state: Path
    upstreams: tuple[Upstream, ...]
    timeout: float


class _Parser(argparse.ArgumentParser):
    """``argparse`` que informa de los fallos de uso con excepción, para salir con código 2."""

    def error(self, message: str) -> NoReturn:
        raise UsageError(f"argumentos no válidos ({message})")


def parse_args(argv: Sequence[str]) -> Config:
    parser = _Parser(
        prog="python -m aigate.enforcement.dnsguard",
        usage="python -m aigate.enforcement.dnsguard --listen HOST:PUERTO --state RUTA [opciones]",
        description=(
            "Resolutor DNS de reenvío con lista de bloqueo para el lado host del veth del "
            "laboratorio: los nombres bloqueados responden NXDOMAIN y el resto se reenvía al "
            "resolutor configurado. Atiende UDP y TCP en la misma dirección."
        ),
        add_help=False,
    )
    parser.add_argument("-h", "--help", action="help", help="muestra esta ayuda y sale")
    parser.add_argument(
        "--listen",
        metavar="HOST:PUERTO",
        help="obligatorio: dirección de escucha; se atiende UDP y TCP en el mismo host y puerto",
    )
    parser.add_argument(
        "--state",
        metavar="RUTA",
        help="obligatorio: fichero JSON con la clave 'domains' (lista de bloqueo)",
    )
    parser.add_argument(
        "--upstream",
        metavar="LISTA",
        help="resolutores separados por comas; por omisión los de /etc/resolv.conf y, si no hay, "
        "1.1.1.1 y 9.9.9.9",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT,
        metavar="SEGUNDOS",
        help=f"espera máxima por resolutor (por omisión {DEFAULT_TIMEOUT})",
    )
    namespace, unknown = parser.parse_known_args(list(argv))
    if unknown:
        raise UsageError(f"opción no admitida: {', '.join(unknown)}")
    if namespace.listen is None:
        raise UsageError("falta --listen HOST:PUERTO (obligatorio)")
    if namespace.state is None:
        raise UsageError("falta --state RUTA (obligatorio)")
    listen = parse_address(namespace.listen)
    if namespace.timeout <= 0:
        raise UsageError(f"--timeout debe ser positivo, no {namespace.timeout}")
    upstreams = parse_upstreams(namespace.upstream)
    if listen in upstreams:
        raise UsageError(
            f"--upstream incluye la propia escucha {format_address(listen)}: "
            "el reenvío se llamaría a sí mismo y toda consulta acabaría en SERVFAIL"
        )
    return Config(
        listen=listen,
        state=Path(namespace.state),
        upstreams=upstreams,
        timeout=float(namespace.timeout),
    )


def main(argv: Sequence[str] | None = None) -> int:
    """Arranca el resolutor y no vuelve hasta SIGTERM o SIGINT (cierre ordenado, código 0)."""
    try:
        config = parse_args(sys.argv[1:] if argv is None else list(argv))
    except UsageError as error:
        print(f"{NAME}: error: {error}", file=sys.stderr)
        print(f"{NAME}: acción: consulta '{NAME} --help' para la forma correcta", file=sys.stderr)
        return 2
    resolver = Resolver(
        blocklist=Blocklist(config.state), upstreams=config.upstreams, timeout=config.timeout
    )
    resolver.blocklist.patterns()
    try:
        server = Server(config.listen, resolver)
    except OSError as error:
        host, port = config.listen
        detail = error.strerror or str(error)
        print(f"{NAME}: error: no se pudo escuchar en {host}:{port}: {detail}", file=sys.stderr)
        print(
            f"{NAME}: acción: comprueba que el puerto {port} está libre ('ss -lunpt') "
            "y que ejecutas como root",
            file=sys.stderr,
        )
        return 1
    stop = threading.Event()

    def _request_stop(signum: int, frame: object) -> None:
        log(f"señal {signal.Signals(signum).name}: cierre ordenado")
        stop.set()

    signal.signal(signal.SIGTERM, _request_stop)
    signal.signal(signal.SIGINT, _request_stop)
    host, port = server.address
    upstreams = ", ".join(format_address(upstream) for upstream in config.upstreams)
    log(f"escuchando en {host}:{port} udp+tcp (resolutores: {upstreams})")
    server.start()
    try:
        stop.wait()
    finally:
        server.stop()
    log("cerrado")
    return 0


if __name__ == "__main__":  # pragma: no cover - se ejercita por línea de órdenes
    raise SystemExit(main())
