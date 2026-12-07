"""Observación de conexiones y captura de tráfico en Windows.

Cubre el conversor PCAP → ``conn.log``, la orquestación Pktmon/Zeek y la observación por
tabla de conexiones y ETW. Todo se ejecuta en Linux: el ``ctypes`` de Windows queda detrás
de adaptadores inyectables, y los dobles son objeto o funciones, no mocks de la biblioteca.
"""

from __future__ import annotations

import ctypes
import socket
import struct
import subprocess
import sys
from pathlib import Path

import pytest

from aigate.capture import pcap2conn, wincapture, winobs
from aigate.features.dataset import CONN_REQUIRED_FIELDS
from aigate.features.zeek import parse_log, require_fields

SYN = 0x02
FIN = 0x01
RST = 0x04
PSH = 0x08
ACK = 0x10

CLIENT = "10.0.0.5"
SERVER = "93.184.216.34"
REQUEST = b"GET / HTTP/1.1\r\nHost: x\r\n\r\n"
RESPONSE = b"HTTP/1.1 200 OK\r\n\r\n"

#: Las cuatro cabeceras globales que el conversor debe aceptar.
PCAP_ENCODINGS = [
    (b"\xa1\xb2\xc3\xd4", ">", 1_000_000),
    (b"\xd4\xc3\xb2\xa1", "<", 1_000_000),
    (b"\xa1\xb2\x3c\x4d", ">", 1_000_000_000),
    (b"\x4d\x3c\xb2\xa1", "<", 1_000_000_000),
]


def tcp(sport: int, dport: int, flags: int, payload: bytes = b"") -> bytes:
    """Cabecera TCP de 20 bytes (data offset 5) con ``payload`` detrás."""
    header = struct.pack(">HHIIHHHH", sport, dport, 1, 0, (5 << 12) | flags, 8192, 0, 0)
    return header + payload


def udp(sport: int, dport: int, payload: bytes = b"") -> bytes:
    """Datagrama UDP con longitud declarada."""
    return struct.pack(">HHHH", sport, dport, 8 + len(payload), 0) + payload


def icmp(kind: int, payload: bytes = b"0123456789") -> bytes:
    """Mensaje ICMP de 8 bytes de cabecera más la carga."""
    return struct.pack(">BBHHH", kind, 0, 0, 1, 0) + payload


def ipv4(
    src: str,
    dst: str,
    protocol: int,
    payload: bytes,
    *,
    fragment: int = 0,
    more_fragments: bool = False,
) -> bytes:
    """Cabecera IPv4 de 20 bytes (IHL 5) con el campo de fragmentación indicado."""
    flags = (0x2000 if more_fragments else 0) | (fragment & 0x1FFF)
    header = struct.pack(
        ">BBHHHBBH4s4s",
        0x45,
        0,
        20 + len(payload),
        1,
        flags,
        64,
        protocol,
        0,
        socket.inet_aton(src),
        socket.inet_aton(dst),
    )
    return header + payload


def ipv6(src: str, dst: str, next_header: int, payload: bytes) -> bytes:
    """Cabecera IPv6 de 40 bytes."""
    header = struct.pack(
        ">IHBB16s16s",
        6 << 28,
        len(payload),
        next_header,
        64,
        socket.inet_pton(socket.AF_INET6, src),
        socket.inet_pton(socket.AF_INET6, dst),
    )
    return header + payload


def ethernet(payload: bytes, ethertype: int = 0x0800) -> bytes:
    """Trama Ethernet con dos MAC de relleno."""
    destination = b"\x02\x00\x00\x00\x00\x01"
    source = b"\x02\x00\x00\x00\x00\x02"
    return destination + source + struct.pack(">H", ethertype) + payload


def pcap(
    frames: list[tuple[float, bytes]],
    *,
    magic: bytes = b"\xa1\xb2\xc3\xd4",
    endianness: str = ">",
    scale: int = 1_000_000,
    linktype: int = pcap2conn.LINKTYPE_ETHERNET,
) -> bytes:
    """Fichero PCAP completo: cabecera global y un registro por trama."""
    chunks = [magic + struct.pack(f"{endianness}HHiIII", 2, 4, 0, 0, 65535, linktype)]
    for ts, frame in frames:
        seconds = int(ts)
        fraction = round((ts - seconds) * scale)
        chunks.append(struct.pack(f"{endianness}IIII", seconds, fraction, len(frame), len(frame)))
        chunks.append(frame)
    return b"".join(chunks)


def tcp_session(start: float = 1_700_000_000.5) -> list[tuple[float, bytes]]:
    """SYN, SYN/ACK, petición, respuesta y cierre FIN en ambos sentidos."""
    return [
        (start, ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))),
        (start + 0.1, ethernet(ipv4(SERVER, CLIENT, 6, tcp(443, 40000, SYN | ACK)))),
        (start + 0.2, ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, ACK | PSH, REQUEST)))),
        (start + 0.3, ethernet(ipv4(SERVER, CLIENT, 6, tcp(443, 40000, ACK | PSH, RESPONSE)))),
        (start + 0.4, ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, FIN | ACK)))),
        (start + 0.5, ethernet(ipv4(SERVER, CLIENT, 6, tcp(443, 40000, FIN | ACK)))),
    ]


PCAPNG_SECTION = 0x0A0D0D0A
PCAPNG_IDB = 0x00000001
PCAPNG_SPB = 0x00000003
PCAPNG_EPB = 0x00000006


def pcapng_block(block_type: int, body: bytes, endianness: str = "<") -> bytes:
    """Bloque pcapng: tipo, longitud total, cuerpo alineado y longitud repetida."""
    if len(body) % 4:
        raise ValueError("el cuerpo de un bloque pcapng se alinea a 4 bytes")
    total = 12 + len(body)
    return (
        struct.pack(f"{endianness}II", block_type, total)
        + body
        + struct.pack(f"{endianness}I", total)
    )


def pcapng_section(endianness: str = "<") -> bytes:
    """Section Header Block: byte-order magic, versión 1.0 y longitud de sección -1."""
    body = struct.pack(f"{endianness}IHHq", 0x1A2B3C4D, 1, 0, -1)
    return pcapng_block(PCAPNG_SECTION, body, endianness)


def pcapng_interface(
    linktype: int = pcap2conn.LINKTYPE_ETHERNET,
    *,
    snaplen: int = 65535,
    ticks: int | None = None,
    offset_seconds: int | None = None,
    endianness: str = "<",
) -> bytes:
    """Interface Description Block con las opciones ``if_tsresol``/``if_tsoffset``."""
    body = struct.pack(f"{endianness}HHI", linktype, 0, snaplen)
    if ticks is not None:
        body += struct.pack(f"{endianness}HH", 9, 1) + bytes([ticks]) + b"\x00\x00\x00"
    if offset_seconds is not None:
        body += struct.pack(f"{endianness}HHq", 14, 8, offset_seconds)
    if ticks is not None or offset_seconds is not None:
        body += struct.pack(f"{endianness}HH", 0, 0)
    return pcapng_block(PCAPNG_IDB, body, endianness)


def pcapng_epb(
    frame: bytes,
    ts: float,
    *,
    interface: int = 0,
    ticks: int = 1_000_000,
    endianness: str = "<",
) -> bytes:
    """Enhanced Packet Block con la marca de tiempo en unidades de ``ticks`` por segundo."""
    units = round(ts * ticks)
    body = struct.pack(
        f"{endianness}IIIII", interface, units >> 32, units & 0xFFFFFFFF, len(frame), len(frame)
    )
    body += frame + b"\x00" * (-len(frame) % 4)
    return pcapng_block(PCAPNG_EPB, body, endianness)


def pcapng_spb(frame: bytes, endianness: str = "<") -> bytes:
    """Simple Packet Block: longitud original y datos, sin marca de tiempo."""
    body = struct.pack(f"{endianness}I", len(frame)) + frame + b"\x00" * (-len(frame) % 4)
    return pcapng_block(PCAPNG_SPB, body, endianness)


def write_pcap(path: Path, data: bytes) -> Path:
    path.write_bytes(data)
    return path


def read_conn(logdir: Path):
    """``conn.log`` convertido, validado con el mismo contrato que el pipeline."""
    log = parse_log(logdir / "conn.log")
    require_fields(log, CONN_REQUIRED_FIELDS)
    return log


# --- (a) PCAP sintético → conn.log que el pipeline sabe leer --------------------------------


def test_conn_log_declara_las_columnas_esperadas(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "session.pcap", pcap(tcp_session()))

    pcap2conn.convert(study, tmp_path / "zeek")

    log = read_conn(tmp_path / "zeek")
    assert log.fields == pcap2conn.CONN_FIELDS
    assert log.types == pcap2conn.CONN_TYPES


def test_flujo_tcp_tiene_bytes_flags_y_estado_correctos(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "session.pcap", pcap(tcp_session()))

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["ts"] == pytest.approx(1_700_000_000.5)
    assert row["id.orig_h"] == CLIENT
    assert row["id.orig_p"] == 40000
    assert row["id.resp_h"] == SERVER
    assert row["id.resp_p"] == 443
    assert row["proto"] == "tcp"
    assert row["service"] is None
    assert row["orig_bytes"] == len(REQUEST)
    assert row["resp_bytes"] == len(RESPONSE)
    assert row["orig_pkts"] == 3
    assert row["resp_pkts"] == 3
    assert row["orig_ip_bytes"] == 3 * 40 + len(REQUEST)
    assert row["resp_ip_bytes"] == 3 * 40 + len(RESPONSE)
    assert row["duration"] == pytest.approx(0.5)
    assert row["conn_state"] == "SF"
    assert row["history"] == "SADFhadf"
    assert row["local_orig"] is True
    assert row["local_resp"] is False
    assert row["missed_bytes"] == 0
    assert row["uid"].startswith("C")
    assert len(row["uid"]) == 18


@pytest.mark.parametrize(("magic", "endianness", "scale"), PCAP_ENCODINGS)
def test_las_cuatro_cabeceras_pcap_dan_el_mismo_flujo(
    tmp_path: Path, magic: bytes, endianness: str, scale: int
) -> None:
    study = write_pcap(
        tmp_path / "session.pcap",
        pcap(tcp_session(), magic=magic, endianness=endianness, scale=scale),
    )

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["orig_bytes"] == len(REQUEST)
    assert row["conn_state"] == "SF"
    assert row["ts"] == pytest.approx(1_700_000_000.5)


def test_ip_crudo_e_ipv6_se_leen(tmp_path: Path) -> None:
    frames = [
        (1.0, ipv6("2001:db8::1", "2001:db8::2", 6, tcp(50000, 8443, SYN))),
        (1.5, ipv6("2001:db8::2", "2001:db8::1", 6, tcp(8443, 50000, SYN | ACK))),
    ]
    study = write_pcap(tmp_path / "session.pcap", pcap(frames, linktype=pcap2conn.LINKTYPE_RAW))

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["id.orig_h"] == "2001:db8::1"
    assert row["id.resp_h"] == "2001:db8::2"
    assert row["proto"] == "tcp"
    assert row["conn_state"] == "SF"


def test_icmp_no_tiene_puertos_y_agrupa_ida_y_vuelta(tmp_path: Path) -> None:
    echo = icmp(8)
    reply = icmp(0)
    frames = [
        (2.0, ethernet(ipv4(CLIENT, SERVER, 1, echo))),
        (2.25, ethernet(ipv4(SERVER, CLIENT, 1, reply))),
    ]
    study = write_pcap(tmp_path / "session.pcap", pcap(frames))

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["proto"] == "icmp"
    assert (row["id.orig_p"], row["id.resp_p"]) == (0, 0)
    assert row["orig_bytes"] == len(echo)
    assert row["resp_bytes"] == len(reply)
    assert row["conn_state"] == "SF"


def test_un_fragmento_no_inicial_no_fabrica_puertos(tmp_path: Path) -> None:
    # Bytes que, leídos como cabecera TCP, parecerían los puertos 8080 → 443.
    continuation = b"\x1f\x90\x01\xbb" + b"\x00" * 16
    frames = [
        (1.0, ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN), more_fragments=True))),
        (1.1, ethernet(ipv4(CLIENT, SERVER, 6, continuation, fragment=100))),
    ]
    study = write_pcap(tmp_path / "session.pcap", pcap(frames))

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert (row["id.orig_p"], row["id.resp_p"]) == (40000, 443)
    assert row["orig_pkts"] == 1


def test_flujo_sin_respuesta_y_reset_se_distinguen(tmp_path: Path) -> None:
    frames = [
        (3.0, ethernet(ipv4(CLIENT, SERVER, 17, udp(5000, 53, b"query")))),
        (4.0, ethernet(ipv4(CLIENT, "198.51.100.7", 6, tcp(40001, 80, SYN)))),
        (4.1, ethernet(ipv4("198.51.100.7", CLIENT, 6, tcp(80, 40001, RST | ACK)))),
    ]
    study = write_pcap(tmp_path / "session.pcap", pcap(frames))

    pcap2conn.convert(study, tmp_path / "zeek")

    rows = {(row["id.resp_h"], row["id.resp_p"]): row for row in read_conn(tmp_path / "zeek").rows}
    assert rows[("93.184.216.34", 53)]["conn_state"] == "S0"
    assert rows[("93.184.216.34", 53)]["resp_pkts"] == 0
    assert rows[("198.51.100.7", 80)]["conn_state"] == "RSTR"


# --- (b) agrupación bidireccional ----------------------------------------------------------


def test_dos_sentidos_se_agrupan_en_una_sola_fila(tmp_path: Path) -> None:
    frames = [
        (5.0, ethernet(ipv4(CLIENT, SERVER, 6, tcp(41000, 443, SYN)))),
        (5.2, ethernet(ipv4(SERVER, CLIENT, 6, tcp(443, 41000, SYN | ACK)))),
        (6.0, ethernet(ipv4(CLIENT, "203.0.113.9", 6, tcp(41001, 443, SYN)))),
    ]
    study = write_pcap(tmp_path / "session.pcap", pcap(frames))

    pcap2conn.convert(study, tmp_path / "zeek")

    log = read_conn(tmp_path / "zeek")
    assert len(log.rows) == 2
    bidirectional = next(row for row in log.rows if row["id.resp_h"] == SERVER)
    assert (bidirectional["orig_pkts"], bidirectional["resp_pkts"]) == (1, 1)
    single = next(row for row in log.rows if row["id.resp_h"] == "203.0.113.9")
    assert (single["orig_pkts"], single["resp_pkts"]) == (1, 0)


def test_el_originador_es_quien_emite_el_primer_paquete(tmp_path: Path) -> None:
    frames = [
        (7.0, ethernet(ipv4(SERVER, CLIENT, 6, tcp(443, 42000, SYN)))),
        (7.1, ethernet(ipv4(CLIENT, SERVER, 6, tcp(42000, 443, SYN | ACK)))),
    ]
    study = write_pcap(tmp_path / "session.pcap", pcap(frames))

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert (row["id.orig_h"], row["id.orig_p"]) == (SERVER, 443)
    assert (row["id.resp_h"], row["id.resp_p"]) == (CLIENT, 42000)


def test_la_conversion_es_reproducible(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "session.pcap", pcap(tcp_session()))

    first = pcap2conn.flows(study)
    second = pcap2conn.flows(study)

    assert first == second
    assert [row["ts"] for row in first] == [1_700_000_000.5]


def test_pcapng_da_el_mismo_flujo_que_el_pcap_clasico(tmp_path: Path) -> None:
    frames = tcp_session(2_000_000_000.25)
    classic = write_pcap(tmp_path / "session.pcap", pcap(frames, magic=b"\xa1\xb2\xc3\xd4"))
    section = pcapng_section() + pcapng_interface()
    enhanced = b"".join(pcapng_epb(frame, ts) for ts, frame in frames)
    modern = write_pcap(tmp_path / "session.pcapng", section + enhanced)

    assert pcap2conn.flows(modern) == pcap2conn.flows(classic)

    pcap2conn.convert(modern, tmp_path / "zeek")
    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["id.orig_h"] == CLIENT
    assert row["orig_bytes"] == len(REQUEST)
    assert row["resp_bytes"] == len(RESPONSE)
    assert row["conn_state"] == "SF"
    assert row["history"] == "SADFhadf"
    assert row["ts"] == pytest.approx(2_000_000_000.25)


def test_pcapng_big_endian_con_resolucion_de_nanosegundos(tmp_path: Path) -> None:
    start = 1_999_999_999.5
    syn = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))
    fin = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, FIN | ACK, b"bye")))
    study = write_pcap(
        tmp_path / "session.pcapng",
        pcapng_section(">")
        + pcapng_interface(ticks=9, endianness=">")
        + pcapng_epb(syn, start, ticks=1_000_000_000, endianness=">")
        + pcapng_epb(fin, start + 0.25, ticks=1_000_000_000, endianness=">"),
    )

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["ts"] == pytest.approx(start)
    assert row["duration"] == pytest.approx(0.25)
    assert row["orig_bytes"] == len(b"bye")
    assert row["resp_pkts"] == 0
    assert row["conn_state"] == "S0"
    assert row["history"] == "SADF"


def test_pcapng_aplica_el_desfase_de_tiempo_de_la_interfaz(tmp_path: Path) -> None:
    frame = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))
    study = write_pcap(
        tmp_path / "session.pcapng",
        pcapng_section() + pcapng_interface(offset_seconds=1_700_000_000) + pcapng_epb(frame, 12.5),
    )

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["ts"] == pytest.approx(1_700_000_012.5)


def test_pcapng_con_varias_interfaces_usa_el_linktype_de_cada_una(tmp_path: Path) -> None:
    ethernet_frame = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))
    raw_frame = ipv4(CLIENT, "198.51.100.7", 17, udp(5000, 53, b"query"))
    study = write_pcap(
        tmp_path / "session.pcapng",
        pcapng_section()
        + pcapng_interface(pcap2conn.LINKTYPE_ETHERNET)
        + pcapng_interface(pcap2conn.LINKTYPE_RAW)
        + pcapng_epb(ethernet_frame, 10.0, interface=0)
        + pcapng_epb(raw_frame, 10.5, interface=1),
    )

    pcap2conn.convert(study, tmp_path / "zeek")

    rows = {row["id.resp_h"]: row for row in read_conn(tmp_path / "zeek").rows}
    assert rows[SERVER]["proto"] == "tcp"
    assert rows["198.51.100.7"]["proto"] == "udp"
    assert rows["198.51.100.7"]["resp_bytes"] == 0


def test_pcapng_lee_el_simple_packet_block_sin_marca_de_tiempo(tmp_path: Path) -> None:
    frame = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))
    study = write_pcap(
        tmp_path / "session.pcapng", pcapng_section() + pcapng_interface() + pcapng_spb(frame)
    )

    pcap2conn.convert(study, tmp_path / "zeek")

    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["ts"] == 0.0
    assert row["id.resp_h"] == SERVER


def test_pcapng_truncado_a_mitad_de_bloque_falla(tmp_path: Path) -> None:
    section = pcapng_section() + pcapng_interface()
    frame = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))
    block = pcapng_epb(frame, 1.0)
    study = write_pcap(tmp_path / "session.pcapng", section + block[: len(block) - 6])

    with pytest.raises(pcap2conn.PcapError, match="truncado"):
        pcap2conn.convert(study, tmp_path / "zeek")
    assert not (tmp_path / "zeek" / "conn.log").exists()


def test_pcapng_con_longitud_incoherente_falla(tmp_path: Path) -> None:
    section = pcapng_section() + pcapng_interface()
    block = pcapng_epb(b"x" * 8, 1.0)
    broken = block[:-4] + struct.pack("<I", 999)
    study = write_pcap(tmp_path / "session.pcapng", section + broken)

    with pytest.raises(pcap2conn.PcapError, match="longitudes incoherentes"):
        list(pcap2conn.iter_packets(study))


def test_pcapng_sin_interface_y_con_linktype_desconocido_falla(tmp_path: Path) -> None:
    frame = ethernet(ipv4(CLIENT, SERVER, 6, tcp(40000, 443, SYN)))
    orphan = write_pcap(tmp_path / "orphan.pcapng", pcapng_section() + pcapng_epb(frame, 1.0))
    unknown = write_pcap(
        tmp_path / "unknown.pcapng",
        pcapng_section() + pcapng_interface(105) + pcapng_epb(frame, 1.0),
    )

    with pytest.raises(pcap2conn.PcapError, match="interfaz sin describir"):
        list(pcap2conn.iter_packets(orphan))
    with pytest.raises(pcap2conn.PcapError, match="linktype 105"):
        list(pcap2conn.iter_packets(unknown))


def test_pcapng_sin_byte_order_magic_valido_falla(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "session.pcapng", b"\x0a\x0d\x0d\x0a" + b"\x00" * 40)

    with pytest.raises(pcap2conn.PcapError, match="byte-order magic"):
        pcap2conn.convert(study, tmp_path / "zeek")
    assert not (tmp_path / "zeek" / "conn.log").exists()


def test_registro_pcap_clasico_truncado_falla_sin_escribir_log(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "truncated.pcap", pcap([(1.0, b"\x00" * 60)])[:-10])

    with pytest.raises(pcap2conn.PcapError, match="truncado"):
        pcap2conn.convert(study, tmp_path / "zeek")
    assert not (tmp_path / "zeek" / "conn.log").exists()


def test_linktype_no_soportado_falla(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "session.pcap", pcap([(1.0, b"")], linktype=105))

    with pytest.raises(pcap2conn.PcapError, match="linktype 105"):
        list(pcap2conn.iter_packets(study))


# --- (c) Pktmon y Zeek con dobles ----------------------------------------------------------


class FakeRunner:
    """Ejecutor inyectable: registra los comandos y simula la salida que pida la prueba."""

    def __init__(self, *, returncode: int = 0, stderr: str = "", on_run=None) -> None:
        self.returncode = returncode
        self.stderr = stderr
        self.on_run = on_run
        self.calls: list[tuple[list[str], Path | None]] = []

    def __call__(self, argv, *, cwd=None):
        self.calls.append((list(argv), cwd))
        if self.on_run is not None:
            self.on_run(list(argv), cwd)
        return subprocess.CompletedProcess(list(argv), self.returncode, "", self.stderr)


def which_from(**tools: str) -> object:
    """Doble de ``shutil.which``: solo conoce los binarios indicados."""

    def which(name: str) -> str | None:
        return tools.get(name)

    return which


def fake_zeek(argv, cwd) -> None:
    """Simula lo que hace Zeek: escribir los logs en el directorio de trabajo."""
    pcap2conn.convert(Path(argv[3]), Path(cwd))


def test_start_y_stop_ejecutan_los_flags_de_pktmon(tmp_path: Path) -> None:
    runner = FakeRunner()
    capture = wincapture.Capture(
        which=which_from(pktmon="C:/Windows/System32/pktmon.exe"), run=runner
    )

    etl = capture.start(tmp_path / "captures", filter=("--comp", "nics"))
    assert runner.calls[-1] == (
        [
            "C:/Windows/System32/pktmon.exe",
            "start",
            "--capture",
            "--pkt-size",
            "0",
            "-f",
            str(etl),
            "--comp",
            "nics",
        ],
        None,
    )
    with pytest.raises(wincapture.CaptureError, match="captura en curso"):
        capture.start(tmp_path / "other")

    assert capture.stop() == etl
    assert runner.calls[-1] == (["C:/Windows/System32/pktmon.exe", "stop"], None)
    with pytest.raises(wincapture.CaptureError, match="ninguna captura"):
        capture.stop()


def test_falta_pktmon_es_un_error_explicito(tmp_path: Path) -> None:
    capture = wincapture.Capture(which=which_from(), run=FakeRunner())

    with pytest.raises(wincapture.CaptureError, match="pktmon no está en PATH"):
        capture.start(tmp_path)


def test_un_comando_fallido_informa_del_codigo_y_el_stderr(tmp_path: Path) -> None:
    runner = FakeRunner(returncode=5, stderr="Acceso denegado")
    capture = wincapture.Capture(which=which_from(pktmon="pktmon"), run=runner)

    expected = r"pktmon start falló \(5\).*Acceso denegado"
    with pytest.raises(wincapture.CaptureError, match=expected):
        capture.start(tmp_path)


def test_etl2pcap_convierte_y_exige_el_etl(tmp_path: Path) -> None:
    runner = FakeRunner()
    capture = wincapture.Capture(which=which_from(pktmon="pktmon"), run=runner)

    with pytest.raises(wincapture.CaptureError, match="no existe el ETL"):
        capture.to_pcap(tmp_path / "missing.etl", tmp_path / "out.pcap")

    etl = tmp_path / "capture.etl"
    etl.write_bytes(b"etl")
    target = tmp_path / "out" / "capture.pcap"
    assert capture.to_pcap(etl, target) == target
    assert runner.calls[-1][0] == ["pktmon", "etl2pcap", str(etl), "-o", str(target)]


def test_process_usa_zeek_cuando_esta_disponible(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "capture.pcap", pcap(tcp_session()))
    runner = FakeRunner(on_run=fake_zeek)
    capture = wincapture.Capture(which=which_from(zeek="/usr/bin/zeek"), run=runner)

    log = capture.process(study, tmp_path / "zeek")

    assert log == tmp_path / "zeek" / "conn.log"
    assert runner.calls == [
        (["/usr/bin/zeek", "-C", "-r", str(study.resolve()), "local"], tmp_path / "zeek")
    ]
    assert len(read_conn(tmp_path / "zeek").rows) == 1


def test_process_usa_pcap2conn_sin_zeek(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "capture.pcap", pcap(tcp_session()))
    capture = wincapture.Capture(which=which_from(pktmon="pktmon"), run=FakeRunner())

    log = capture.process(study, tmp_path / "zeek")

    assert log == tmp_path / "zeek" / "conn.log"
    (row,) = read_conn(tmp_path / "zeek").rows
    assert row["orig_bytes"] == len(REQUEST)


def test_zeek_sin_flujos_es_un_error(tmp_path: Path) -> None:
    study = write_pcap(tmp_path / "capture.pcap", pcap(tcp_session()))
    capture = wincapture.Capture(which=which_from(zeek="zeek"), run=FakeRunner())

    with pytest.raises(wincapture.CaptureError, match="ningún flujo"):
        capture.process(study, tmp_path / "zeek")


def test_tools_declara_lo_que_hay(tmp_path: Path) -> None:
    capture = wincapture.Capture(which=which_from(zeek="zeek"), run=FakeRunner())

    assert capture.tools() == {"pktmon": None, "zeek": "zeek"}


# --- (d) tabla de conexiones con doble -----------------------------------------------------


class FakeTable:
    """Doble de :class:`winobs.WinTables`: devuelve las filas que tenga en cada momento."""

    def __init__(self, rows: list[winobs.ConnRow]) -> None:
        self.current = rows

    def rows(self) -> list[winobs.ConnRow]:
        return list(self.current)


def observer_with(rows: list[winobs.ConnRow], **kwargs) -> winobs.Observer:
    """``Observer`` con reloj, imagen y arranque de proceso deterministas."""
    defaults = {
        "clock": lambda: 1_700_000_000.0,
        "image": lambda pid: f"C:\\Program Files\\agent{pid}.exe",
        "start_time": lambda pid: 63_000_000_000 + pid,
    }
    defaults.update(kwargs)
    return winobs.Observer(FakeTable(rows), **defaults)


def test_evento_con_pid_conocido_se_atribuye_al_proceso() -> None:
    row = winobs.ConnRow("tcp", (CLIENT, 40000), (SERVER, 443), "ESTABLISHED", pid=1234)

    (event,) = observer_with([row]).snapshot()

    assert event == {
        "ts": 1_700_000_000.0,
        "pid": 1234,
        "image": "C:\\Program Files\\agent1234.exe",
        "proto": "tcp",
        "local": (CLIENT, 40000),
        "remote": (SERVER, 443),
        "state": "ESTABLISHED",
        "start_time": 63_000_000_000 + 1234,
    }
    assert winobs.execution_identity(event) == (1234, 63_000_000_000 + 1234)


def test_sin_pid_la_atribucion_queda_desconocida() -> None:
    row = winobs.ConnRow("tcp", (CLIENT, 40001), (SERVER, 443), "TIME_WAIT", pid=None)

    (event,) = observer_with([row]).snapshot()

    assert event["pid"] is None
    assert event["image"] is None
    assert event["start_time"] is None
    assert winobs.execution_identity(event) is None


def test_pid_sin_proceso_legible_conserva_el_pid_y_no_inventa_la_imagen() -> None:
    row = winobs.ConnRow("tcp", (CLIENT, 40002), (SERVER, 443), "ESTABLISHED", pid=99)

    def gone(pid: int) -> str:
        raise OSError("el proceso ya no existe")

    (event,) = observer_with([row], image=gone, start_time=lambda pid: 7).snapshot()

    assert event["pid"] == 99
    assert event["image"] is None
    assert event["start_time"] == 7
    assert winobs.execution_identity(event) == (99, 7)


def test_sockets_que_no_hablan_con_nadie_se_descartan() -> None:
    rows = [
        winobs.ConnRow("tcp", ("0.0.0.0", 8080), None, "LISTEN", pid=10),
        winobs.ConnRow("tcp", (CLIENT, 0), None, "CLOSED", pid=10),
        winobs.ConnRow("tcp", (CLIENT, 40003), None, "CLOSE_WAIT", pid=10),
        winobs.ConnRow("udp", ("0.0.0.0", 5353), None, "OPEN", pid=11),
    ]

    events = observer_with(rows).snapshot()

    assert [(event["proto"], event["local"]) for event in events] == [("udp", ("0.0.0.0", 5353))]
    assert events[0]["remote"] is None


def test_una_conexion_solo_se_emite_al_aparecer_o_al_cambiar_de_estado() -> None:
    established = winobs.ConnRow("tcp", (CLIENT, 40004), (SERVER, 443), "ESTABLISHED", pid=12)
    closing = winobs.ConnRow("tcp", (CLIENT, 40004), (SERVER, 443), "TIME_WAIT", pid=12)
    table = FakeTable([established])
    observer = winobs.Observer(
        table,
        clock=lambda: 1_700_000_000.0,
        image=lambda pid: None,
        start_time=lambda pid: 7,
    )

    assert [event["state"] for event in observer.snapshot()] == ["ESTABLISHED"]
    assert observer.snapshot() == []
    table.current = [closing]
    assert [event["state"] for event in observer.snapshot()] == ["TIME_WAIT"]


def test_start_y_stop_gobiernan_el_hilo_de_muestreo() -> None:
    observer = observer_with(
        [winobs.ConnRow("tcp", (CLIENT, 40005), (SERVER, 443), "ESTABLISHED", pid=13)]
    )

    observer.start()
    observer.start()
    assert observer.running
    observer.stop()
    assert not observer.running
    observer.stop()

    assert [event["pid"] for event in observer.snapshot()] == [13]


def test_decodificacion_de_los_campos_de_la_tabla() -> None:
    # El campo guarda los dos bytes del puerto en orden de red: el puerto 8080 (0x1F90 en
    # red) se lee como 0x901F en el DWORD little-endian y 80 (0x0050) como 0x5000.
    assert winobs.port_from_row_value(0x901F) == 8080
    assert winobs.port_from_row_value(0x5000) == 80
    assert winobs.ipv4_from_row_value(0x0100007F) == "127.0.0.1"
    assert winobs.ipv4_from_row_value(0x0101A8C0) == "192.168.1.1"
    assert winobs.ipv6_from_row_value(b"\x00" * 15 + b"\x01") == "::1"
    assert winobs.TCP_STATES[5] == "ESTABLISHED"
    assert winobs.TCP_STATES[2] == "LISTEN"


def test_las_estructuras_tienen_el_tamano_de_windows() -> None:
    """Tamaños reales de ``MIB_*ROW_OWNER_PID``: 24, 56, 12 y 28 bytes."""
    assert ctypes.sizeof(winobs._TcpRow) == 24
    assert ctypes.sizeof(winobs._Tcp6Row) == 56
    assert ctypes.sizeof(winobs._UdpRow) == 12
    assert ctypes.sizeof(winobs._Udp6Row) == 28
    assert winobs._TcpRow.pid.offset == 20
    assert winobs._Tcp6Row.pid.offset == 52


def test_la_tabla_real_solo_existe_en_windows() -> None:
    import aigate.platform as platform

    if platform.WINDOWS:  # pragma: no cover - solo en Windows
        pytest.skip("en Windows WinTables sí se construye")
    with pytest.raises(RuntimeError, match="solo existe en Windows"):
        winobs.WinTables()


# --- (e) CSV de ETW ------------------------------------------------------------------------

ETW_HEADER = "ts,pid,proto,local_addr,local_port,remote_addr,remote_port,state\n"


def test_parse_etw_normaliza_y_descarta_filas_incompletas(tmp_path: Path) -> None:
    source = tmp_path / "etw.csv"
    source.write_text(
        ETW_HEADER
        + "1700000000.5,1234,6,10.0.0.5,40000,93.184.216.34,443,ESTABLISHED\n"
        + "1700000001.0,,6,10.0.0.5,40001,93.184.216.34,443,\n"
        + "1700000002.0,4242,6,10.0.0.5,,93.184.216.34,443,ESTABLISHED\n"
        + "no-es-un-instante,4242,6,10.0.0.5,40002,93.184.216.34,443,\n"
        + "1700000003.0,4242,99,10.0.0.5,40003,93.184.216.34,443,\n"
        + "1700000004.0,4242,17,10.0.0.5,40004,8.8.8.8,53,OPEN\n",
        encoding="utf-8",
    )

    events = winobs.parse_etw_csv(source)

    assert events == [
        {
            "ts": 1_700_000_000.5,
            "pid": 1234,
            "image": None,
            "proto": "tcp",
            "local": ("10.0.0.5", 40000),
            "remote": ("93.184.216.34", 443),
            "state": "ESTABLISHED",
            "start_time": None,
        },
        {
            "ts": 1_700_000_001.0,
            "pid": None,
            "image": None,
            "proto": "tcp",
            "local": ("10.0.0.5", 40001),
            "remote": ("93.184.216.34", 443),
            "state": None,
            "start_time": None,
        },
        {
            "ts": 1_700_000_004.0,
            "pid": 4242,
            "image": None,
            "proto": "udp",
            "local": ("10.0.0.5", 40004),
            "remote": ("8.8.8.8", 53),
            "state": "OPEN",
            "start_time": None,
        },
    ]


def test_parse_etw_admite_las_columnas_crudas_de_tracerpt(tmp_path: Path) -> None:
    source = tmp_path / "raw.csv"
    source.write_text(
        "TimeStamp,PID,Proto,LocalAddr,LocalPort,RemoteAddr,RemotePort\n"
        "1700000010.25,777,6,192.168.1.5,51000,1.1.1.1,443\n",
        encoding="utf-8",
    )

    (event,) = winobs.parse_etw_csv(source)

    assert event["pid"] == 777
    assert event["local"] == ("192.168.1.5", 51000)
    assert event["remote"] == ("1.1.1.1", 443)
    assert event["state"] is None


def test_parse_etw_rechaza_una_cabecera_sin_columnas_imprescindibles(tmp_path: Path) -> None:
    source = tmp_path / "bad.csv"
    source.write_text("foo,bar\n1,2\n", encoding="utf-8")

    with pytest.raises(winobs.EtwFormatError, match="faltan columnas"):
        winobs.parse_etw_csv(source)


def test_parse_etw_rechaza_un_csv_vacio(tmp_path: Path) -> None:
    source = tmp_path / "empty.csv"
    source.write_text("", encoding="utf-8")

    with pytest.raises(winobs.EtwFormatError, match="CSV vacío"):
        winobs.parse_etw_csv(source)


def test_etw_solo_esta_disponible_en_windows_con_logman_o_wpr() -> None:
    if sys.platform != "win32":
        assert winobs.etw_available() is False
    assert winobs.etw_available(windows=True, which=which_from(logman="logman")) is True
    assert winobs.etw_available(windows=True, which=which_from(wpr="wpr")) is True
    assert winobs.etw_available(windows=True, which=which_from()) is False
