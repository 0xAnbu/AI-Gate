"""Conversor mínimo de PCAP a ``conn.log`` de Zeek.

Se usa cuando Zeek no está instalado en el nodo (un Windows recién aprovisionado, por
ejemplo): lee la captura con la biblioteca estándar, agrupa los paquetes por flujo
bidireccional de 5 tuplas y escribe un ``conn.log`` TSV que
:func:`aigate.features.zeek.parse_log` interpreta con la misma semántica que el log real
(mismos campos, mismos tipos y los mismos valores ``unset``).

Acepta el PCAP clásico (cualquiera de sus cuatro cabeceras) y también *pcapng*, que es lo
que produce ``pktmon etl2pcap`` en Windows 11: se leen el Section Header, los Interface
Description Block (el ``linktype`` de cada interfaz), los Enhanced Packet Block y los Simple
Packet Block, con la endianness de cada sección.

Límites declarados, para no confundirlo con Zeek:

* no hay disección de aplicación: ``service`` siempre es ``unset``;
* los bloques pcapng se recorren por su longitud declarada: el Packet Block obsoleto se
  ignora, y un Simple Packet Block, que no lleva marca de tiempo, entra con ``ts = 0,0``;
* un fragmento IP no inicial se ignora: no lleva cabecera de transporte y sus bytes no se
  pueden atribuir a un flujo (tampoco se reensamblan);
* no se recorren las cabeceras de extensión IPv6 (un paquete con *Hop-by-Hop* se ignora);
* dos conexiones distintas que reutilizan exactamente la misma 5 tupla se agrupan en una
  sola fila, porque el conversor no vuelve a abrir flujo con un SYN posterior;
* ``history`` aproxima las letras de Zeek a partir de los flags observados.

Por eso el camino preferente del nodo Windows sigue siendo Zeek; esto es la alternativa.
"""

from __future__ import annotations

import hashlib
import ipaddress
import socket
import struct
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import BinaryIO, Final

MAGIC_MICROS: Final = 0xA1B2C3D4
MAGIC_NANOS: Final = 0xA1B23C4D
LINKTYPE_ETHERNET: Final = 1
LINKTYPE_RAW: Final = 101
ETHERTYPE_IPV4: Final = 0x0800
ETHERTYPE_IPV6: Final = 0x86DD
#: Etiquetas VLAN/QinQ que se saltan antes del tipo real.
VLAN_ETHERTYPES: Final = (0x8100, 0x88A8)
IPPROTO_ICMP: Final = 1
IPPROTO_TCP: Final = 6
IPPROTO_UDP: Final = 17
IPPROTO_ICMPV6: Final = 58

#: Magia del fichero → (endianness, unidades por segundo de la marca de tiempo).
_MAGICS: Final[dict[bytes, tuple[str, int]]] = {
    b"\xa1\xb2\xc3\xd4": (">", 1_000_000),
    b"\xd4\xc3\xb2\xa1": ("<", 1_000_000),
    b"\xa1\xb2\x3c\x4d": (">", 1_000_000_000),
    b"\x4d\x3c\xb2\xa1": ("<", 1_000_000_000),
}
_PCAPNG_SECTION_MAGIC: Final = b"\x0a\x0d\x0d\x0a"
#: Byte-order magic tal cual aparece en el fichero: decide la endianness de la sección.
_PCAPNG_LITTLE: Final = b"\x4d\x3c\x2b\x1a"
_PCAPNG_BIG: Final = b"\x1a\x2b\x3c\x4d"
_PCAPNG_IDB: Final = 0x00000001
_PCAPNG_SPB: Final = 0x00000003
_PCAPNG_EPB: Final = 0x00000006
#: Opción ``if_tsresol`` del Interface Description Block (resolución de la marca de tiempo).
_IF_TSRESOL: Final = 9
#: Opción ``if_tsoffset``: segundos que se suman a cada marca de tiempo de la interfaz.
_IF_TSOFFSET: Final = 14
_DEFAULT_TICKS: Final = 1_000_000
_PROTO_NAMES: Final[dict[int, str]] = {
    IPPROTO_TCP: "tcp",
    IPPROTO_UDP: "udp",
    IPPROTO_ICMP: "icmp",
    IPPROTO_ICMPV6: "icmp",
}
_BASE62: Final = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
_TCP_FLAG_BITS: Final = ("fin", "syn", "rst", "psh", "ack", "urg", "ece", "cwr")

#: Columnas y tipos del ``conn.log`` que se escribe (el orden importa).
CONN_FIELDS: Final[tuple[str, ...]] = (
    "ts",
    "uid",
    "id.orig_h",
    "id.orig_p",
    "id.resp_h",
    "id.resp_p",
    "proto",
    "service",
    "duration",
    "orig_bytes",
    "resp_bytes",
    "conn_state",
    "local_orig",
    "local_resp",
    "missed_bytes",
    "history",
    "orig_pkts",
    "orig_ip_bytes",
    "resp_pkts",
    "resp_ip_bytes",
)
CONN_TYPES: Final[tuple[str, ...]] = (
    "time",
    "string",
    "addr",
    "port",
    "addr",
    "port",
    "enum",
    "string",
    "interval",
    "count",
    "count",
    "string",
    "bool",
    "bool",
    "count",
    "string",
    "count",
    "count",
    "count",
    "count",
)


class PcapError(ValueError):
    """PCAP ilegible, truncado o con un formato que este conversor no soporta."""


@dataclass(frozen=True)
class Packet:
    """Un paquete ya decodificado hasta la capa de transporte.

    ``ip_bytes`` es la longitud IP (cabecera incluida) e ``payload_bytes`` lo que queda
    tras las cabeceras IP y de transporte, que es lo que Zeek cuenta en
    ``orig_bytes``/``resp_bytes``. Los puertos de ICMP son ``0`` porque el protocolo no los
    tiene; el flujo se identifica entonces por la pareja de direcciones.
    """

    ts: float
    src: str
    sport: int
    dst: str
    dport: int
    proto: str
    ip_bytes: int
    payload_bytes: int
    tcp_flags: frozenset[str] = frozenset()

    @property
    def source(self) -> tuple[str, int]:
        """Extremo emisor del paquete."""
        return (self.src, self.sport)

    @property
    def destination(self) -> tuple[str, int]:
        """Extremo receptor del paquete."""
        return (self.dst, self.dport)


@dataclass
class _Side:
    """Acumulado de un extremo del flujo."""

    packets: int = 0
    ip_bytes: int = 0
    payload_bytes: int = 0
    flags: set[str] = field(default_factory=set)


@dataclass
class _Flow:
    """Flujo bidireccional: el emisor del primer paquete es el originador."""

    orig: tuple[str, int]
    resp: tuple[str, int]
    proto: str
    first_ts: float
    last_ts: float
    orig_side: _Side = field(default_factory=_Side)
    resp_side: _Side = field(default_factory=_Side)


def iter_packets(pcap: str | Path) -> Iterator[Packet]:
    """Decodifica los paquetes de la captura ``pcap`` (PCAP clásico o *pcapng*).

    En el PCAP clásico se aceptan las cuatro combinaciones de endianness y resolución de
    marca de tiempo. En *pcapng* se recorren las secciones (cada una con su endianness), sus
    interfaces (cada una con su ``linktype``) y los bloques de paquete EPB y SPB. En ambos
    formatos se entiende Ethernet (``linktype 1``, con o sin etiqueta VLAN) e IP crudo
    (``linktype 101``); un ``linktype`` distinto es un error declarado, no una lectura
    inventada. Los paquetes que no son IPv4/IPv6 (ARP, por ejemplo) se ignoran: no son flujos
    observables.

    Raises:
        PcapError: fichero ausente, cabecera o bloque truncado, longitudes incoherentes,
            interfaz sin describir o ``linktype`` no soportado.
    """
    with Path(pcap).open("rb") as handle:
        yield from _packets(handle)


def _packets(handle: BinaryIO) -> Iterator[Packet]:
    magic = handle.read(4)
    if len(magic) < 4:
        raise PcapError("cabecera PCAP truncada")
    if magic == _PCAPNG_SECTION_MAGIC:
        yield from _pcapng_packets(handle)
        return
    header = magic + handle.read(20)
    if len(header) < 24:
        raise PcapError("cabecera PCAP truncada")
    spec = _MAGICS.get(magic)
    if spec is None:
        raise PcapError(f"magia PCAP no soportada: {magic.hex()}")
    endianness, scale = spec
    linktype = struct.unpack(f"{endianness}I", header[20:24])[0]
    if linktype not in (LINKTYPE_ETHERNET, LINKTYPE_RAW):
        raise PcapError(f"linktype {linktype} no soportado (solo 1 y 101)")

    index = 0
    while True:
        record = handle.read(16)
        if not record:
            return
        if len(record) < 16:
            raise PcapError(f"registro {index} truncado")
        seconds, fraction, captured, _ = struct.unpack(f"{endianness}IIII", record)
        frame = handle.read(captured)
        if len(frame) < captured:
            raise PcapError(f"registro {index} truncado: {len(frame)} de {captured} bytes")
        packet = _decode(frame, linktype, seconds + fraction / scale)
        if packet is not None:
            yield packet
        index += 1


@dataclass(frozen=True)
class _Interface:
    """Interfaz declarada por un Interface Description Block."""

    linktype: int
    snaplen: int
    ticks_per_second: int = _DEFAULT_TICKS
    offset_seconds: int = 0


def _pcapng_packets(handle: BinaryIO) -> Iterator[Packet]:
    """Recorre secciones y bloques de un pcapng; el tipo del primer SHB ya se consumió.

    Cada sección declara su propia endianness y sus propias interfaces, que se reinician con
    la sección siguiente. Un bloque que no aporta paquetes se salta con su longitud
    declarada, sin interpretarlo.
    """
    endianness = _read_section(handle)
    interfaces: list[_Interface] = []
    while True:
        raw = handle.read(4)
        if not raw:
            return
        if len(raw) < 4:
            raise PcapError("bloque pcapng truncado: falta el tipo")
        if raw == _PCAPNG_SECTION_MAGIC:
            endianness = _read_section(handle)
            interfaces = []
            continue
        block_type = struct.unpack(f"{endianness}I", raw)[0]
        payload = _block_body(handle, endianness, block_type)
        if block_type == _PCAPNG_IDB:
            interfaces.append(_interface(payload, endianness))
        elif block_type == _PCAPNG_EPB:
            packet = _enhanced_packet(payload, endianness, interfaces)
            if packet is not None:
                yield packet
        elif block_type == _PCAPNG_SPB:
            packet = _simple_packet(payload, endianness, interfaces)
            if packet is not None:
                yield packet


def _read_section(handle: BinaryIO) -> str:
    """Endianness de la sección cuyo tipo (``0x0a0d0d0a``) ya se ha consumido."""
    head = handle.read(8)
    if len(head) < 8:
        raise PcapError("Section Header pcapng truncado")
    if head[4:] == _PCAPNG_LITTLE:
        endianness = "<"
    elif head[4:] == _PCAPNG_BIG:
        endianness = ">"
    else:
        raise PcapError(f"byte-order magic pcapng no válido: {head[4:].hex()}")
    total = struct.unpack(f"{endianness}I", head[:4])[0]
    # Mínimo de un SHB: tipo(4) + longitud(4) + byte-order(4) + versión(4) + longitud de
    # sección(8) + longitud final(4) = 28.
    if total < 28 or total % 4:
        raise PcapError(f"Section Header con longitud inválida: {total}")
    _skip(handle, total - 12, "Section Header")
    return endianness


def _skip(handle: BinaryIO, size: int, what: str) -> None:
    if size <= 0:
        return
    if len(handle.read(size)) < size:
        raise PcapError(f"{what} pcapng truncado: faltan {size} bytes")


def _block_body(handle: BinaryIO, endianness: str, block_type: int) -> bytes:
    """Cuerpo del bloque (sin la longitud final), validando las dos longitudes declaradas."""
    raw = handle.read(4)
    if len(raw) < 4:
        raise PcapError(f"bloque pcapng {block_type:#010x} truncado: falta la longitud")
    total = struct.unpack(f"{endianness}I", raw)[0]
    if total < 12 or total % 4:
        raise PcapError(f"bloque pcapng {block_type:#010x} con longitud inválida: {total}")
    # Ya se consumieron el tipo y la longitud; queda el cuerpo más la longitud final.
    size = total - 8
    body = handle.read(size)
    if len(body) < size:
        raise PcapError(f"bloque pcapng {block_type:#010x} truncado: {len(body)} de {size} bytes")
    if struct.unpack(f"{endianness}I", body[-4:])[0] != total:
        raise PcapError(f"bloque pcapng {block_type:#010x} con longitudes incoherentes")
    return body[:-4]


def _interface(payload: bytes, endianness: str) -> _Interface:
    """``linktype``, ``snaplen``, resolución y desfase de tiempo de un IDB."""
    if len(payload) < 8:
        raise PcapError("Interface Description Block truncado")
    linktype, _, snaplen = struct.unpack(f"{endianness}HHI", payload[:8])
    ticks = _DEFAULT_TICKS
    offset_seconds = 0
    offset = 8
    while offset + 4 <= len(payload):
        code, size = struct.unpack(f"{endianness}HH", payload[offset : offset + 4])
        offset += 4
        if code == 0:
            break
        value = payload[offset : offset + size]
        offset += (size + 3) // 4 * 4
        if code == _IF_TSRESOL and size >= 1:
            declared = value[0]
            # Bit alto a 1: 2^-n; a 0: 10^-n (por defecto 10^-6, microsegundos).
            ticks = (1 << (declared & 0x7F)) if declared & 0x80 else 10**declared
        elif code == _IF_TSOFFSET and size >= 8:
            # Sin este desfase, las marcas de tiempo de la interfaz quedarían desplazadas.
            offset_seconds = struct.unpack(f"{endianness}q", value[:8])[0]
    return _Interface(
        linktype=linktype,
        snaplen=snaplen,
        ticks_per_second=ticks,
        offset_seconds=offset_seconds,
    )


def _interface_of(interfaces: Sequence[_Interface], index: int) -> _Interface:
    if index >= len(interfaces):
        raise PcapError(f"bloque pcapng de una interfaz sin describir: {index}")
    return interfaces[index]


def _enhanced_packet(
    payload: bytes, endianness: str, interfaces: Sequence[_Interface]
) -> Packet | None:
    if len(payload) < 20:
        raise PcapError("Enhanced Packet Block truncado")
    interface_id, high, low, captured, _ = struct.unpack(f"{endianness}IIIII", payload[:20])
    interface = _interface_of(interfaces, interface_id)
    frame = payload[20 : 20 + captured]
    if len(frame) < captured:
        raise PcapError(f"Enhanced Packet Block truncado: {len(frame)} de {captured} bytes")
    ts = ((high << 32) | low) / interface.ticks_per_second + interface.offset_seconds
    return _decode(frame, interface.linktype, ts)


def _simple_packet(
    payload: bytes, endianness: str, interfaces: Sequence[_Interface]
) -> Packet | None:
    """Un Simple Packet Block no lleva marca de tiempo: entra con ``ts = 0,0``."""
    if len(payload) < 4:
        raise PcapError("Simple Packet Block truncado")
    interface = _interface_of(interfaces, 0)
    original = struct.unpack(f"{endianness}I", payload[:4])[0]
    captured = min(original, interface.snaplen) if interface.snaplen else original
    frame = payload[4 : 4 + captured]
    if len(frame) < captured:
        raise PcapError(f"Simple Packet Block truncado: {len(frame)} de {captured} bytes")
    return _decode(frame, interface.linktype, 0.0)


def _decode(frame: bytes, linktype: int, ts: float) -> Packet | None:
    """Capa de enlace → IPv4/IPv6; ``None`` si el paquete no lleva IP."""
    if linktype == LINKTYPE_ETHERNET:
        if len(frame) < 14:
            return None
        ethertype = struct.unpack(">H", frame[12:14])[0]
        offset = 14
        while ethertype in VLAN_ETHERTYPES and len(frame) >= offset + 4:
            ethertype = struct.unpack(">H", frame[offset + 2 : offset + 4])[0]
            offset += 4
    elif linktype == LINKTYPE_RAW:
        if not frame:
            return None
        ethertype = ETHERTYPE_IPV4 if frame[0] >> 4 == 4 else ETHERTYPE_IPV6
        offset = 0
    else:
        raise PcapError(f"linktype {linktype} no soportado (solo 1 y 101)")
    if ethertype == ETHERTYPE_IPV4:
        return _ipv4(frame, offset, ts)
    if ethertype == ETHERTYPE_IPV6:
        return _ipv6(frame, offset, ts)
    return None


def _ipv4(frame: bytes, start: int, ts: float) -> Packet | None:
    if len(frame) - start < 20:
        return None
    header_length = (frame[start] & 0x0F) * 4
    if header_length < 20:
        raise PcapError("IPv4 con longitud de cabecera inválida")
    if struct.unpack(">H", frame[start + 6 : start + 8])[0] & 0x1FFF:
        # Fragmento no inicial: sus bytes son continuación de otro paquete y no hay
        # cabecera de transporte que leer. Inventar puertos con esos bytes sería falso.
        return None
    declared = struct.unpack(">H", frame[start + 2 : start + 4])[0]
    end = len(frame) if declared < header_length else min(start + declared, len(frame))
    return _transport(
        frame,
        start,
        start + header_length,
        end,
        frame[start + 9],
        socket.inet_ntoa(frame[start + 12 : start + 16]),
        socket.inet_ntoa(frame[start + 16 : start + 20]),
        ts,
    )


def _ipv6(frame: bytes, start: int, ts: float) -> Packet | None:
    if len(frame) - start < 40:
        return None
    declared = struct.unpack(">H", frame[start + 4 : start + 6])[0]
    end = len(frame) if not declared else min(start + 40 + declared, len(frame))
    return _transport(
        frame,
        start,
        start + 40,
        end,
        frame[start + 6],
        socket.inet_ntop(socket.AF_INET6, frame[start + 8 : start + 24]),
        socket.inet_ntop(socket.AF_INET6, frame[start + 24 : start + 40]),
        ts,
    )


def _transport(
    frame: bytes,
    ip_start: int,
    start: int,
    end: int,
    protocol: int,
    src: str,
    dst: str,
    ts: float,
) -> Packet | None:
    proto = _PROTO_NAMES.get(protocol)
    if proto is None:
        return None
    available = max(end - start, 0)
    flags: frozenset[str] = frozenset()
    if proto == "tcp":
        if available < 20:
            return None
        sport, dport = struct.unpack(">HH", frame[start : start + 4])
        header_length = (frame[start + 12] >> 4) * 4
        payload = max(available - max(header_length, 20), 0)
        flags = frozenset(
            name for bit, name in enumerate(_TCP_FLAG_BITS) if frame[start + 13] & (1 << bit)
        )
    elif proto == "udp":
        if available < 8:
            return None
        sport, dport = struct.unpack(">HH", frame[start : start + 4])
        payload = max(available - 8, 0)
    else:
        sport = dport = 0
        payload = available
    return Packet(
        ts=ts,
        src=src,
        sport=sport,
        dst=dst,
        dport=dport,
        proto=proto,
        ip_bytes=max(end - ip_start, 0),
        payload_bytes=payload,
        tcp_flags=flags,
    )


def flows(pcap: str | Path) -> list[dict[str, object]]:
    """Filas de ``conn.log`` de la captura, ordenadas por instante del primer paquete.

    Dos paquetes pertenecen al mismo flujo si comparten la 5 tupla (protocolo y pareja
    ``(dirección, puerto)``), en cualquier orden: la respuesta se agrega al mismo flujo y
    el originador es quien envió el primer paquete.
    """
    accumulated: dict[tuple[tuple[str, int], tuple[str, int], str], _Flow] = {}
    for packet in iter_packets(pcap):
        source, destination = packet.source, packet.destination
        pair = (source, destination) if source <= destination else (destination, source)
        key = (pair[0], pair[1], packet.proto)
        flow = accumulated.get(key)
        if flow is None:
            flow = _Flow(
                orig=source,
                resp=destination,
                proto=packet.proto,
                first_ts=packet.ts,
                last_ts=packet.ts,
            )
            accumulated[key] = flow
        side = flow.orig_side if source == flow.orig else flow.resp_side
        side.packets += 1
        side.ip_bytes += packet.ip_bytes
        side.payload_bytes += packet.payload_bytes
        if packet.payload_bytes:
            side.flags.add("data")
        side.flags.update(packet.tcp_flags)
        flow.last_ts = max(flow.last_ts, packet.ts)
    ordered = sorted(
        accumulated.values(), key=lambda item: (item.first_ts, item.proto, item.orig, item.resp)
    )
    return [_row(flow) for flow in ordered]


def convert(pcap: str | Path, logdir: str | Path) -> Path:
    """Escribe ``logdir/conn.log`` con la misma cabecera que un log de Zeek.

    Acepta PCAP clásico y *pcapng* (lo que produce ``pktmon etl2pcap``). El fichero es
    determinista para la misma captura: los flujos van ordenados por instante del primer
    paquete y el ``uid`` deriva de la 5 tupla. Solo las marcas ``#open``/``#close`` cambian
    entre ejecuciones, igual que en Zeek.

    Raises:
        PcapError: si la captura no se puede interpretar (el fichero de salida no se toca).
    """
    rows = flows(pcap)
    directory = Path(logdir)
    directory.mkdir(parents=True, exist_ok=True)
    destination = directory / "conn.log"
    stamp = datetime.now(UTC).strftime("%Y-%m-%d-%H-%M-%S")
    with destination.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("#separator \\x09\n")
        handle.write("#set_separator\t,\n")
        handle.write("#empty_field\t(empty)\n")
        handle.write("#unset_field\t-\n")
        handle.write("#path\tconn\n")
        handle.write(f"#open\t{stamp}\n")
        handle.write("#fields\t" + "\t".join(CONN_FIELDS) + "\n")
        handle.write("#types\t" + "\t".join(CONN_TYPES) + "\n")
        for row in rows:
            handle.write("\t".join(_format(row[name]) for name in CONN_FIELDS) + "\n")
        handle.write(f"#close\t{datetime.now(UTC).strftime('%Y-%m-%d-%H-%M-%S')}\n")
    return destination


def _format(value: object) -> str:
    """Valor de una columna; ``None`` es el ``unset`` de Zeek (``-``)."""
    if value is None:
        return "-"
    if isinstance(value, bool):
        return "T" if value else "F"
    if isinstance(value, float):
        return f"{value:.6f}"
    return str(value)


def _row(flow: _Flow) -> dict[str, object]:
    return {
        "ts": flow.first_ts,
        "uid": _uid(flow),
        "id.orig_h": flow.orig[0],
        "id.orig_p": flow.orig[1],
        "id.resp_h": flow.resp[0],
        "id.resp_p": flow.resp[1],
        "proto": flow.proto,
        "service": None,
        "duration": max(flow.last_ts - flow.first_ts, 0.0),
        "orig_bytes": flow.orig_side.payload_bytes,
        "resp_bytes": flow.resp_side.payload_bytes,
        "conn_state": _conn_state(flow),
        "local_orig": _is_local(flow.orig[0]),
        "local_resp": _is_local(flow.resp[0]),
        "missed_bytes": 0,
        "history": _history(flow),
        "orig_pkts": flow.orig_side.packets,
        "orig_ip_bytes": flow.orig_side.ip_bytes,
        "resp_pkts": flow.resp_side.packets,
        "resp_ip_bytes": flow.resp_side.ip_bytes,
    }


def _uid(flow: _Flow) -> str:
    """``uid`` con la forma de Zeek (``C`` + 17 caracteres base62), estable por flujo."""
    text = (
        f"{flow.orig[0]}:{flow.orig[1]}>{flow.resp[0]}:{flow.resp[1]}"
        f":{flow.proto}:{flow.first_ts:.6f}"
    )
    number = int.from_bytes(hashlib.sha256(text.encode()).digest(), "big")
    digits = []
    for _ in range(17):
        number, remainder = divmod(number, 62)
        digits.append(_BASE62[remainder])
    return "C" + "".join(digits)


def _conn_state(flow: _Flow) -> str:
    """Estado según los mismos cuatro valores que produce Zeek en los casos habituales."""
    if "rst" in flow.orig_side.flags:
        return "RSTO"
    if "rst" in flow.resp_side.flags:
        return "RSTR"
    if not flow.resp_side.packets:
        return "S0"
    return "SF"


def _history(flow: _Flow) -> str:
    """Letras de la conexión: mayúsculas del originador, minúsculas del respondedor.

    Es una aproximación de ``history`` de Zeek: se declaran los flags observados en cada
    sentido, sin la cronología exacta que Zeek sí guarda.
    """
    parts = []
    for side, letters in (
        (flow.orig_side, (("syn", "S"), ("ack", "A"), ("data", "D"), ("fin", "F"), ("rst", "R"))),
        (flow.resp_side, (("syn", "h"), ("ack", "a"), ("data", "d"), ("fin", "f"), ("rst", "r"))),
    ):
        for flag, letter in letters:
            if flag in side.flags:
                parts.append(letter)
    return "".join(parts)


def _is_local(address: str) -> bool:
    """¿La dirección pertenece a una red local? Privada, loopback o link-local."""
    try:
        value = ipaddress.ip_address(address)
    except ValueError:
        return False
    return value.is_private or value.is_loopback or value.is_link_local
