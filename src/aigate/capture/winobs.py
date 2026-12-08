"""Observación de conexiones en Windows: tabla de conexiones y ETW.

Dos fuentes complementarias, ninguna de las cuales necesita drivers propios ni dependencias
externas:

* **Tabla de conexiones** (``iphlpapi``). ``GetExtendedTcpTable(TCP_TABLE_OWNER_PID_ALL)``
  y ``GetExtendedUdpTable(UDP_TABLE_OWNER_PID)`` devuelven cada socket con su PID
  propietario. :class:`Observer` la muestrea periódicamente y emite un evento por cada
  conexión nueva o cambio de estado.
* **ETW** (``Microsoft-Windows-Kernel-Network``). ``scripts/windows/etw_collect.ps1``
  arranca la sesión con ``logman`` y la convierte con ``tracerpt``; :func:`parse_etw_csv`
  normaliza el CSV resultante.

Atribución. Un evento lleva ``pid`` e ``image`` solo cuando los dos se pueden leer: la tabla
da el PID y ``aigate.platform.process_image`` la ruta del ejecutable. Si el PID es ``0``
(socket sin propietario o resto de una conexión ya cerrada) o la imagen ya no se puede leer,
lo que falte queda como DESCONOCIDO (``None``) y nunca se sustituye por el de otro proceso.
``start_time`` es el instante de creación del proceso: junto al ``pid`` identifica la
ejecución concreta (la misma identidad que registra ``aigate.execution.identity``), de modo
que un PID reutilizado no se confunde con el original.

Todo el ``ctypes`` vive en :class:`WinTables`, que solo se construye en Windows. El resto del
módulo se importa y se prueba en Linux inyectando un doble de la tabla de conexiones.
"""

from __future__ import annotations

import csv
import ctypes
import shutil
import socket
import struct
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final, Protocol

from aigate import platform

AF_INET: Final = 2
AF_INET6: Final = 23
TCP_TABLE_OWNER_PID_ALL: Final = 5
UDP_TABLE_OWNER_PID: Final = 1
ERROR_INSUFFICIENT_BUFFER: Final = 122
NO_ERROR: Final = 0

#: ``MIB_TCP_STATE`` → nombre legible. Un valor no declarado se escribe ``STATE_<n>``.
TCP_STATES: Final[dict[int, str]] = {
    1: "CLOSED",
    2: "LISTEN",
    3: "SYN_SENT",
    4: "SYN_RCVD",
    5: "ESTABLISHED",
    6: "FIN_WAIT1",
    7: "FIN_WAIT2",
    8: "CLOSE_WAIT",
    9: "CLOSING",
    10: "LAST_ACK",
    11: "TIME_WAIT",
    12: "DELETE_TCB",
}
#: La tabla UDP no tiene estados: el socket está abierto mientras exista la fila.
UDP_STATE: Final = "OPEN"
#: Estado de un socket a la escucha: no ha hablado con ningún par.
LISTEN_STATE: Final = "LISTEN"

#: Columnas del CSV normalizado que produce ``etw_collect.ps1``.
ETW_COLUMNS: Final[tuple[str, ...]] = (
    "ts",
    "pid",
    "proto",
    "local_addr",
    "local_port",
    "remote_addr",
    "remote_port",
    "state",
)
#: Alias admitidos por columna (se comparan sin mayúsculas ni separadores).
_ETW_ALIASES: Final[dict[str, tuple[str, ...]]] = {
    "ts": ("ts", "timestamp", "time"),
    "pid": ("pid", "processid"),
    "image": ("image", "processname", "process"),
    "proto": ("proto", "protocol"),
    "local_addr": ("localaddr", "localaddress", "saddr", "sourceaddress"),
    "local_port": ("localport", "sport", "sourceport"),
    "remote_addr": ("remoteaddr", "remoteaddress", "daddr", "destinationaddress"),
    "remote_port": ("remoteport", "dport", "destinationport"),
    "state": ("state", "tcpstate"),
}
#: Sin estas columnas no hay evento: no se puede identificar el flujo.
_ETW_REQUIRED: Final[tuple[str, ...]] = (
    "ts",
    "proto",
    "local_addr",
    "local_port",
    "remote_addr",
    "remote_port",
)
_PROTO_NUMBERS: Final[dict[int, str]] = {1: "icmp", 6: "tcp", 17: "udp", 58: "icmp"}
_PROTO_NAMES: Final[frozenset[str]] = frozenset({"tcp", "udp", "icmp"})


class EtwFormatError(ValueError):
    """El CSV de ETW no se puede leer o no declara las columnas imprescindibles."""


class Sampler(Protocol):
    """Fuente de filas de la tabla de conexiones: ``WinTables`` o un doble de prueba."""

    def rows(self) -> Sequence[ConnRow]:
        """Filas actuales de la tabla, sin atribuir a ningún proceso."""


@dataclass(frozen=True)
class ConnRow:
    """Una fila de la tabla de conexiones, sin atribuir a ningún proceso.

    ``pid`` es el propietario que declara el sistema; ``None`` cuando la fila trae ``0``, que
    en Windows significa «sin propietario conocido»: no se inventa uno. ``remote`` es
    ``None`` cuando el par remoto es DESCONOCIDO, que es siempre el caso de la tabla UDP (solo
    publica extremos locales) y el de un resto de conexión TCP ya cerrada.
    """

    proto: str
    local: tuple[str, int]
    remote: tuple[str, int] | None
    state: str
    pid: int | None = None


def port_from_row_value(value: int) -> int:
    """Puerto de un campo de la tabla, que viene en orden de red en los 16 bits bajos."""
    return socket.ntohs(value & 0xFFFF)


def ipv4_from_row_value(value: int) -> str:
    """Dirección IPv4 de un campo ``DWORD``: sus cuatro bytes ya están en orden de red."""
    return socket.inet_ntoa(struct.pack("<L", value & 0xFFFFFFFF))


def ipv6_from_row_value(raw: bytes | ctypes.Array[Any]) -> str:
    """Dirección IPv6 de los 16 bytes de la fila."""
    return socket.inet_ntop(socket.AF_INET6, bytes(raw))


def _address(value: Any) -> str:
    """``DWORD`` de IPv4 o bloque de 16 bytes de IPv6 → texto."""
    if isinstance(value, int):
        return ipv4_from_row_value(value)
    return ipv6_from_row_value(value)


def _owner(pid: int) -> int | None:
    """PID propietario; ``0`` es «sin propietario» en las tablas de Windows."""
    return None if pid == 0 else int(pid)


class _TcpRow(ctypes.Structure):
    """``MIB_TCPROW_OWNER_PID``: 24 bytes."""

    _fields_ = [
        ("state", ctypes.c_uint32),
        ("local_addr", ctypes.c_uint32),
        ("local_port", ctypes.c_uint32),
        ("remote_addr", ctypes.c_uint32),
        ("remote_port", ctypes.c_uint32),
        ("pid", ctypes.c_uint32),
    ]


class _Tcp6Row(ctypes.Structure):
    """``MIB_TCP6ROW_OWNER_PID``: 56 bytes."""

    _fields_ = [
        ("local_addr", ctypes.c_ubyte * 16),
        ("local_scope", ctypes.c_uint32),
        ("local_port", ctypes.c_uint32),
        ("remote_addr", ctypes.c_ubyte * 16),
        ("remote_scope", ctypes.c_uint32),
        ("remote_port", ctypes.c_uint32),
        ("state", ctypes.c_uint32),
        ("pid", ctypes.c_uint32),
    ]


class _UdpRow(ctypes.Structure):
    """``MIB_UDPROW_OWNER_PID``: 12 bytes."""

    _fields_ = [
        ("local_addr", ctypes.c_uint32),
        ("local_port", ctypes.c_uint32),
        ("pid", ctypes.c_uint32),
    ]


class _Udp6Row(ctypes.Structure):
    """``MIB_UDP6ROW_OWNER_PID``: 28 bytes."""

    _fields_ = [
        ("local_addr", ctypes.c_ubyte * 16),
        ("local_scope", ctypes.c_uint32),
        ("local_port", ctypes.c_uint32),
        ("pid", ctypes.c_uint32),
    ]


class WinTables:
    """Adaptador ``ctypes`` sobre ``iphlpapi`` (solo se construye en Windows).

    Consulta IPv4 e IPv6 para TCP y UDP. Devuelve las filas tal cual, incluidas las de
    sockets a la escucha: descartarlas es decisión de :func:`_is_connection`, que así se
    puede probar en Linux.

    Raises:
        RuntimeError: fuera de Windows, donde ``WinDLL`` e ``iphlpapi`` no existen.
    """

    def __init__(self) -> None:
        if not platform.WINDOWS:
            raise RuntimeError("WinTables solo existe en Windows: inyecta un doble de Sampler")
        iphlpapi = ctypes.WinDLL("iphlpapi", use_last_error=True)
        iphlpapi.GetExtendedTcpTable.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_uint32),
            ctypes.c_int,
            ctypes.c_uint32,
            ctypes.c_int,
            ctypes.c_uint32,
        ]
        iphlpapi.GetExtendedTcpTable.restype = ctypes.c_uint32
        iphlpapi.GetExtendedUdpTable.argtypes = list(iphlpapi.GetExtendedTcpTable.argtypes)
        iphlpapi.GetExtendedUdpTable.restype = ctypes.c_uint32
        self._api = iphlpapi

    def rows(self) -> list[ConnRow]:
        """Todas las filas de las cuatro tablas (TCP/UDP × IPv4/IPv6)."""
        collected: list[ConnRow] = []
        for family, row_type in ((AF_INET, _TcpRow), (AF_INET6, _Tcp6Row)):
            collected.extend(
                self._tcp_row(row)
                for row in self._table("Tcp", family, row_type, TCP_TABLE_OWNER_PID_ALL)
            )
        for family, row_type in ((AF_INET, _UdpRow), (AF_INET6, _Udp6Row)):
            collected.extend(
                self._udp_row(row)
                for row in self._table("Udp", family, row_type, UDP_TABLE_OWNER_PID)
            )
        return collected

    def _table(
        self, kind: str, family: int, row_type: type[ctypes.Structure], table_class: int
    ) -> list[Any]:
        """Llama dos veces (tamaño y contenido) y devuelve las filas del búfer."""
        size = ctypes.c_uint32(0)
        result = self._call(kind, None, ctypes.byref(size), family, table_class)
        if result == NO_ERROR:
            return []
        if result != ERROR_INSUFFICIENT_BUFFER:
            raise OSError(f"GetExtended{kind}Table: error {result}")
        buffer = ctypes.create_string_buffer(size.value)
        result = self._call(kind, buffer, ctypes.byref(size), family, table_class)
        if result != NO_ERROR:
            raise OSError(f"GetExtended{kind}Table: error {result}")
        count = ctypes.cast(buffer, ctypes.POINTER(ctypes.c_uint32))[0]
        if not count:
            return []
        return list((row_type * count).from_buffer(buffer, 4))

    def _call(
        self, kind: str, buffer: ctypes.Array[Any] | None, size: Any, family: int, table_class: int
    ) -> int:
        function = self._api.GetExtendedTcpTable if kind == "Tcp" else self._api.GetExtendedUdpTable
        return int(function(buffer, size, False, family, table_class, 0))

    @staticmethod
    def _tcp_row(row: Any) -> ConnRow:
        remote_port = port_from_row_value(row.remote_port)
        return ConnRow(
            proto="tcp",
            local=(_address(row.local_addr), port_from_row_value(row.local_port)),
            remote=(_address(row.remote_addr), remote_port) if remote_port else None,
            state=TCP_STATES.get(row.state, f"STATE_{row.state}"),
            pid=_owner(row.pid),
        )

    @staticmethod
    def _udp_row(row: Any) -> ConnRow:
        """La tabla UDP no publica extremo remoto: se deja DESCONOCIDO (``None``)."""
        return ConnRow(
            proto="udp",
            local=(_address(row.local_addr), port_from_row_value(row.local_port)),
            remote=None,
            state=UDP_STATE,
            pid=_owner(row.pid),
        )


def _is_connection(row: ConnRow) -> bool:
    """¿La fila describe algo que ha hablado con la red?

    Se descarta el socket a la escucha, el que no tiene puerto local y el resto de conexión
    TCP cerrada (sin par remoto). Un socket UDP ligado a un puerto sí cuenta: es la única
    evidencia que la tabla da de ese proceso, con el extremo remoto DESCONOCIDO.
    """
    if row.state == LISTEN_STATE or row.local[1] == 0:
        return False
    return row.proto != "tcp" or row.remote is not None


def _order(row: ConnRow) -> tuple[str, str, int, str, int, int]:
    """Clave de orden estable: la tabla no garantiza ningún orden."""
    pid = row.pid if row.pid is not None else -1
    remote = row.remote if row.remote is not None else ("", -1)
    return (row.proto, row.local[0], row.local[1], remote[0], remote[1], pid)


#: Identidad de un evento para no repetirlo: conexión, propietario y estado.
_Key: Final = tuple[str, tuple[str, int], tuple[str, int] | None, int | None, str]


class Observer:
    """Muestreo periódico de la tabla de conexiones con atribución a procesos.

    :meth:`snapshot` muestrea una vez y devuelve solo los eventos nuevos: cada conexión la
    primera vez que aparece y cada cambio de estado. ``start``/``stop`` mueven ese muestreo a
    un hilo demonio cada ``interval`` segundos; una excepción del muestreo termina el hilo.

    El reloj, la tabla y las consultas de proceso son inyectables: ``clock`` sella el evento,
    ``image`` y ``start_time`` lo atribuyen a un proceso, y ``sampler`` es la tabla de
    conexiones (por defecto :class:`WinTables`, que solo existe en Windows).
    """

    def __init__(
        self,
        sampler: Sampler | None = None,
        *,
        interval: float = 5.0,
        clock: Callable[[], float] = time.time,
        image: Callable[[int], str | None] = platform.process_image,
        start_time: Callable[[int], int] = platform.process_start_time,
    ) -> None:
        if interval <= 0:
            raise ValueError(f"interval debe ser positivo: {interval}")
        self._sampler = sampler
        self._interval = interval
        self._clock = clock
        self._image = image
        self._start_time = start_time
        self._seen: set[_Key] = set()
        self._thread: threading.Thread | None = None
        self._stop: threading.Event | None = None

    @property
    def running(self) -> bool:
        """¿El hilo de muestreo está activo?"""
        return self._thread is not None

    def start(self) -> None:
        """Arranca el muestreo periódico en un hilo demonio (idempotente)."""
        if self._thread is not None:
            return
        stop = threading.Event()
        thread = threading.Thread(
            target=self._loop, args=(stop,), name="aigate-observe", daemon=True
        )
        self._stop = stop
        self._thread = thread
        thread.start()

    def stop(self) -> None:
        """Detiene el hilo de muestreo (idempotente)."""
        thread, stop = self._thread, self._stop
        self._thread = None
        self._stop = None
        if thread is None or stop is None:
            return
        stop.set()
        thread.join()

    def snapshot(self) -> list[dict[str, object]]:
        """Muestrea la tabla ahora y devuelve los eventos nuevos, ordenados por flujo."""
        rows = sorted((row for row in self._table().rows() if _is_connection(row)), key=_order)
        current: set[_Key] = set()
        events: list[dict[str, object]] = []
        for row in rows:
            key = (row.proto, row.local, row.remote, row.pid, row.state)
            current.add(key)
            if key not in self._seen:
                events.append(self._event(row))
        self._seen = current
        return events

    def _table(self) -> Sampler:
        if self._sampler is None:
            self._sampler = WinTables()
        return self._sampler

    def _loop(self, stop: threading.Event) -> None:
        while not stop.wait(self._interval):
            self.snapshot()

    def _event(self, row: ConnRow) -> dict[str, object]:
        """Evento normalizado; lo que no se puede leer del sistema queda DESCONOCIDO."""
        pid = row.pid
        image: str | None = None
        started: int | None = None
        if pid is not None and pid > 0:
            try:
                image = self._image(pid)
            except OSError:
                image = None
            try:
                started = self._start_time(pid)
            except OSError:
                started = None
        else:
            pid = None
        return {
            "ts": self._clock(),
            "pid": pid,
            "image": image,
            "proto": row.proto,
            "local": row.local,
            "remote": row.remote,
            "state": row.state,
            "start_time": started,
        }


def execution_identity(event: Mapping[str, Any]) -> tuple[int, int] | None:
    """``(pid, start_time)`` del evento, o ``None`` si la atribución es DESCONOCIDA.

    Es la misma identidad que registra ``aigate.execution.identity`` (PID + instante de
    creación): compararla con el registro de una ejecución decide si la conexión pertenece a
    esa ejecución y no a otra que reutilizó el PID. Si falta cualquiera de los dos datos, no
    se inventa el que falta.
    """
    pid = event.get("pid")
    started = event.get("start_time")
    if not isinstance(pid, int) or not isinstance(started, int):
        return None
    return (pid, started)


def etw_available(
    *, which: Callable[[str], str | None] = shutil.which, windows: bool = platform.WINDOWS
) -> bool:
    """¿Se puede recolectar ETW aquí? Solo en Windows y con ``logman`` o ``wpr``."""
    if not windows:
        return False
    return any(which(tool) for tool in ("logman", "wpr"))


def _normalize_name(name: str) -> str:
    """Nombre de columna comparable: sin mayúsculas, espacios ni separadores."""
    return "".join(character for character in name.strip().lower() if character.isalnum())


_ETW_LOOKUP: Final[dict[str, str]] = {
    _normalize_name(alias): canonical
    for canonical, aliases in _ETW_ALIASES.items()
    for alias in aliases
}


def _etw_columns(header: Sequence[str]) -> dict[str, int]:
    """Columna canónica → índice, admitiendo los alias de ``tracerpt``."""
    columns: dict[str, int] = {}
    for index, raw in enumerate(header):
        canonical = _ETW_LOOKUP.get(_normalize_name(raw))
        if canonical is not None:
            columns.setdefault(canonical, index)
    return columns


def parse_etw_csv(path: str | Path) -> list[dict[str, object]]:
    """Normaliza el CSV de ETW a eventos, descartando las filas incompletas.

    Acepta la cabecera canónica que escribe ``etw_collect.ps1`` y también la del CSV crudo de
    ``tracerpt`` (alias en ``_ETW_ALIASES``), con nombres que no distinguen mayúsculas ni
    separadores. Una fila se descarta si le falta la marca de tiempo (segundos epoch), el
    protocolo o cualquiera de los dos extremos con su puerto. Un ``pid`` ausente o ``0`` se
    conserva como DESCONOCIDO (``None``): hay eventos de flujo sin proceso asociado y no se
    atribuyen a otro.

    Raises:
        EtwFormatError: fichero ilegible o cabecera sin las columnas imprescindibles.
    """
    source = Path(path)
    try:
        handle = source.open(encoding="utf-8-sig", errors="replace", newline="")
    except OSError as error:
        raise EtwFormatError(f"{source}: no se puede leer ({error})") from error
    with handle:
        reader = csv.reader(handle)
        try:
            header = next(reader)
        except StopIteration as error:
            raise EtwFormatError(f"{source}: CSV vacío") from error
        columns = _etw_columns(header)
        missing = [name for name in _ETW_REQUIRED if name not in columns]
        if missing:
            raise EtwFormatError(
                f"{source}: faltan columnas {missing} de {ETW_COLUMNS} en {header}"
            )
        events = []
        for values in reader:
            event = _etw_event(columns, values)
            if event is not None:
                events.append(event)
    return events


def _etw_event(columns: Mapping[str, int], values: Sequence[str]) -> dict[str, object] | None:
    """Evento normalizado de una fila del CSV, o ``None`` si la fila está incompleta."""

    def field(name: str) -> str | None:
        index = columns.get(name)
        if index is None or index >= len(values):
            return None
        return values[index].strip() or None

    ts = _etw_time(field("ts"))
    proto = _etw_proto(field("proto"))
    local_addr, remote_addr = field("local_addr"), field("remote_addr")
    local_port, remote_port = _etw_port(field("local_port")), _etw_port(field("remote_port"))
    if ts is None or proto is None or local_addr is None or remote_addr is None:
        return None
    if local_port is None or remote_port is None:
        return None
    pid = _etw_int(field("pid"))
    return {
        "ts": ts,
        "pid": pid if pid is not None and pid > 0 else None,
        "image": field("image"),
        "proto": proto,
        "local": (local_addr, local_port),
        "remote": (remote_addr, remote_port),
        "state": field("state"),
        "start_time": None,
    }


def _etw_time(text: str | None) -> float | None:
    """Marca de tiempo en segundos epoch; el guion convierte antes la fecha de ``tracerpt``."""
    if text is None:
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    return value if value >= 0 else None


def _etw_int(text: str | None) -> int | None:
    if text is None:
        return None
    try:
        return int(text)
    except ValueError:
        return None


def _etw_port(text: str | None) -> int | None:
    port = _etw_int(text)
    if port is None or not 0 <= port <= 65535:
        return None
    return port


def _etw_proto(text: str | None) -> str | None:
    """``Proto`` numérico de Kernel-Network (6/17) o su nombre; ICMPv6 cuenta como ICMP."""
    if text is None:
        return None
    number = _etw_int(text)
    if number is not None:
        return _PROTO_NUMBERS.get(number)
    name = text.strip().lower()
    return name if name in _PROTO_NAMES else None
