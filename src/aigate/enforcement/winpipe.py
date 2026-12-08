"""Named Pipes de Windows: transporte del helper privilegiado y del cliente sin privilegios.

El núcleo (:class:`aigate.enforcement.helper.Enforcer`) es el mismo en las dos plataformas;
lo que cambia es cómo viaja la petición. En Linux va por ``stdin``/``stdout`` de un proceso
``sudo`` (ver :class:`aigate.enforcement.client.SudoTransport`); en Windows el helper corre
elevado y atiende un Named Pipe:

* ``\\\\.\\pipe\\aigate-enforcer`` con ``PIPE_ACCESS_DUPLEX``, ``PIPE_TYPE_BYTE``,
  ``PIPE_WAIT`` y ``PIPE_REJECT_REMOTE_CLIENTS`` (nadie por la red, ni de otro equipo);
* **la ACL es la autorización real**: DACL explícita y protegida que solo concede a
  ``SYSTEM``, ``Administradores`` y el SID configurado (``authorized_sid``). Nunca
  ``Everyone`` y nunca el descriptor por defecto del creador;
* el **SID del cliente se vuelve a comprobar** en cada conexión
  (``GetNamedPipeClientProcessId`` + token del proceso). Si alguien recreara el pipe con otra
  DACL, o si ``authorized_sid`` cambió sin reiniciar, esta comprobación sigue negando: sin SID
  legible no se atiende nada;
* protocolo: **una** petición JSON por conexión terminada en ``\\n``, respuesta JSON + ``\\n``,
  tamaño máximo :data:`aigate.enforcement.helper.MAX_REQUEST` y timeout de lectura. Ni
  comandos ni texto libre: la petición es la misma que por ``stdin``.

Todo ``ctypes`` vive en :class:`Win32Api`, detrás del protocolo :class:`Api`. ``api=None``
construye :class:`Win32Api` (solo Windows, ``ctypes.WinDLL`` cargado al usarlo); las pruebas
inyectan un doble y ejercitan esta misma lógica en Linux.
"""

from __future__ import annotations

import ctypes
import json
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Final, Protocol

from aigate.enforcement.client import EnforcementUnavailable
from aigate.enforcement.helper import MAX_REQUEST, _rejection

__all__ = [
    "Api",
    "PeerIdentity",
    "PipeTransport",
    "Win32Api",
    "WireError",
    "dacl_sddl",
    "load_api",
    "main",
    "peer_identity",
    "pipe_path",
    "read_line",
    "serve",
    "serve_connection",
]

#: Nombre por defecto del pipe (``pipe_name`` de la configuración del helper).
PIPE_NAME: Final = "aigate-enforcer"
PIPE_PREFIX: Final = "\\\\.\\pipe\\"
#: Máximo de instancias simultáneas del pipe (el bucle crea una por conexión; los clientes
#: que llegan mientras se atiende otra esperan con ``WaitNamedPipeW`` y reintentan).
INSTANCES: Final = 8
#: Búfer del pipe; con ``PIPE_TYPE_BYTE`` solo afecta al rendimiento.
BUFFER_SIZE: Final = 64 * 1024
#: Espera máxima de una conexión antes de volver a comprobar ``stop``.
ACCEPT_TIMEOUT: Final = 1.0
#: Espera máxima para leer una petición completa y para escribir su respuesta.
READ_TIMEOUT: Final = 30.0
WRITE_TIMEOUT: Final = 30.0
#: Tope de la respuesta: ``status`` incluye plan, contadores y diario.
RESPONSE_LIMIT: Final = 4 * MAX_REQUEST
#: Alias SDDL de los dos principios administrativos que siempre pueden hablar con el helper.
SDDL_LOCAL_SYSTEM: Final = "SY"
SDDL_ADMINISTRATORS: Final = "BA"

# --- Constantes Win32 (valores estables; se documentan para poder probar en Linux) ---------
FILE_FLAG_OVERLAPPED: Final = 0x40000000
PIPE_ACCESS_DUPLEX: Final = 0x00000003
PIPE_TYPE_BYTE: Final = 0x00000000
PIPE_READMODE_BYTE: Final = 0x00000000
PIPE_WAIT: Final = 0x00000000
PIPE_REJECT_REMOTE_CLIENTS: Final = 0x00000008
GENERIC_READ: Final = 0x80000000
GENERIC_WRITE: Final = 0x40000000
OPEN_EXISTING: Final = 3
SDDL_REVISION_1: Final = 1
WAIT_OBJECT_0: Final = 0x00000000
ERROR_FILE_NOT_FOUND: Final = 2
ERROR_PATH_NOT_FOUND: Final = 3
ERROR_ACCESS_DENIED: Final = 5
ERROR_BROKEN_PIPE: Final = 109
ERROR_OPERATION_ABORTED: Final = 995
ERROR_IO_PENDING: Final = 997
ERROR_PIPE_BUSY: Final = 231
ERROR_PIPE_CONNECTED: Final = 535
_INVALID_HANDLE: Final = ctypes.c_void_p(-1).value


class Overlapped(ctypes.Structure):
    """``OVERLAPPED``.

    Tampoco la expone ``ctypes.wintypes`` en Python 3.14; los tipos son los del ABI
    (dos ``ULONG_PTR``, la unión de desplazamiento y el evento).
    """

    _fields_ = [
        ("Internal", ctypes.c_void_p),
        ("InternalHigh", ctypes.c_void_p),
        ("Offset", ctypes.c_uint32),
        ("OffsetHigh", ctypes.c_uint32),
        ("hEvent", ctypes.c_void_p),
    ]


class SecurityAttributes(ctypes.Structure):
    """``SECURITY_ATTRIBUTES``.

    ``ctypes.wintypes`` no lo expone en todas las versiones de Python (3.14 entre ellas), así
    que la estructura se declara aquí con los tipos del ABI de Windows.
    """

    _fields_ = [
        ("nLength", ctypes.c_uint32),
        ("lpSecurityDescriptor", ctypes.c_void_p),
        ("bInheritHandle", ctypes.c_int),
    ]


class WireError(Exception):
    """Framing roto en el pipe; ``code`` es el código que viaja en la respuesta de error."""

    def __init__(self, code: str, message: str):
        self.code = code
        self.message = message
        super().__init__(message)


def pipe_path(name: str = PIPE_NAME) -> str:
    """``\\\\.\\pipe\\<nombre>`` a partir del nombre configurado (idempotente)."""
    return name if name.startswith(PIPE_PREFIX) else PIPE_PREFIX + name


def dacl_sddl(authorized_sid: str) -> str:
    """DACL del pipe: protegida (``P``) y solo para SYSTEM, Administradores y el SID dado.

    ``D:P`` impide heredar ACEs de un descriptor padre; ``GA`` es acceso total. Sin
    ``Everyone`` (``WD``), sin usuarios autenticados (``AU``) y sin escritura anónima.
    """
    return (
        f"D:P(A;;GA;;;{SDDL_LOCAL_SYSTEM})(A;;GA;;;{SDDL_ADMINISTRATORS})(A;;GA;;;{authorized_sid})"
    )


class Api(Protocol):
    """Primitivas Win32 que necesitan el servidor y el transporte.

    Los descriptores son enteros opacos y los errores se traducen a excepciones de Python
    (``FileNotFoundError``, ``PermissionError``, ``TimeoutError``, ``OSError``): así la
    lógica de arriba es idéntica con el adaptador real y con un doble en pruebas.
    """

    def create(self, path: str, *, instances: int, sddl: str) -> int: ...

    def connect(self, handle: int, timeout: float) -> bool: ...

    def read(self, handle: int, size: int, timeout: float) -> bytes: ...

    def write(self, handle: int, data: bytes, timeout: float) -> None: ...

    def disconnect(self, handle: int) -> None: ...

    def close(self, handle: int) -> None: ...

    def open(self, path: str, timeout: float) -> int: ...

    def peer_pid(self, handle: int) -> int: ...


def read_line(
    api: Api,
    handle: int,
    limit: int,
    timeout: float = READ_TIMEOUT,
    code: str = "invalid_request",
) -> bytes:
    """Lee hasta ``\\n`` (excluida) y devuelve el contenido; ``code`` etiqueta el rechazo.

    Un mensaje sin ``\\n`` o mayor que ``limit`` es un cliente roto o un intento de inundar
    el helper: se rechaza con un error explícito, nunca se acumula sin tope.
    """
    data = bytearray()
    deadline = time.monotonic() + timeout
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise WireError("transport_timeout", f"sin petición completa en {timeout:g} s")
        chunk = api.read(handle, limit + 1 - len(data), remaining)
        if not chunk:
            raise WireError(code, "la conexión se cerró antes de la nueva línea final")
        data += chunk
        index = data.find(b"\n")
        if index >= 0:
            return bytes(data[:index])
        if len(data) > limit:
            raise WireError(code, f"mensaje mayor que el límite de {limit} bytes")


@dataclass(frozen=True)
class PeerIdentity:
    """Identidad del cliente de una conexión: PID del pipe y SID de su token."""

    pid: int
    sid: str | None

    def authorized(self, authorized_sid: str) -> bool:
        """¿El SID del cliente es exactamente el autorizado? Sin SID, no."""
        return self.sid is not None and self.sid.casefold() == authorized_sid.casefold()


def client_sid(pid: int) -> str:
    """SID del proceso cliente; ``aigate.platform.winproc`` se importa solo en Windows."""
    from aigate.platform.winproc import process_sid

    return process_sid(pid)


def peer_identity(pid: int, lookup: Callable[[int], str | None] | None = None) -> PeerIdentity:
    """Identidad del cliente a partir del PID del pipe y de su token.

    ``lookup`` es ``aigate.platform.winproc.process_sid`` salvo en pruebas. Si el token no se
    puede leer (proceso terminado, handle sin ``PROCESS_QUERY_LIMITED_INFORMATION``), la
    identidad queda sin SID y :meth:`PeerIdentity.authorized` la rechaza: cerrado por defecto.
    """
    reader = client_sid if lookup is None else lookup
    try:
        sid = reader(pid)
    except OSError:
        sid = None
    return PeerIdentity(pid=pid, sid=sid)


def _failure(code: str, message: str) -> dict[str, Any]:
    """Respuesta de error con la misma forma que las del núcleo (incluida ``action``)."""
    return {"ok": False, "result": "rejected", "error": _rejection(code, message)}


def _encode(response: dict[str, Any]) -> bytes:
    return json.dumps(response, ensure_ascii=False).encode("utf-8") + b"\n"


def _answer(
    api: Api,
    handle: int,
    peer: PeerIdentity,
    enforcer: Any,
) -> dict[str, Any]:
    """Lee una petición, la entrega al núcleo con el SID del cliente y devuelve la respuesta."""
    try:
        raw = read_line(api, handle, MAX_REQUEST)
    except WireError as error:
        return _failure(error.code, error.message)
    try:
        request = json.loads(raw)
    except ValueError as error:
        return _failure("invalid_request", f"petición sin JSON válido: {error}")
    try:
        return enforcer.handle(request, peer.sid)
    except Exception as error:  # estado ilegible, disco lleno…: JSON explícito, nunca éxito
        return _failure("internal_error", f"{type(error).__name__}: {error}")


def serve_connection(
    api: Api,
    handle: int,
    authorized_sid: str,
    enforcer: Any,
    lookup: Callable[[int], str | None] | None = None,
) -> dict[str, Any]:
    """Atiende una conexión: identifica, autoriza, responde y la deja para cerrar.

    La ACL ya negó el resto de identidades; esta comprobación se repite porque es la que
    decide a qué SID se le atribuye la petición, y un pipe recreado podría no tener la DACL
    esperada. Si el cliente no se puede identificar o su SID no es el autorizado, no se lee
    la petición: se responde ``unauthorized`` y se cierra.
    """
    try:
        peer = peer_identity(api.peer_pid(handle), lookup)
    except OSError as error:
        response = _failure("unauthorized", f"cliente no identificable: {error}")
    else:
        if peer.authorized(authorized_sid):
            response = _answer(api, handle, peer, enforcer)
        else:
            response = _failure(
                "unauthorized", f"SID {peer.sid!r} no es el autorizado de la configuración"
            )
    try:
        api.write(handle, _encode(response), WRITE_TIMEOUT)
    except OSError:
        pass  # el cliente se marchó: el estado ya registró el resultado de la operación
    return response


def serve(
    config: dict[str, Any],
    enforcer: Any,
    stop: Callable[[], bool] | None = None,
    api: Api | None = None,
    lookup: Callable[[int], str | None] | None = None,
) -> None:
    """Bucle de aceptación: una instancia por conexión hasta que ``stop()`` diga que pare.

    Cada conexión se atiende de principio a fin (una petición, una respuesta) y se cierra;
    ``stop`` permite parar entre conexiones (servicio, pruebas). Sin ``stop`` el bucle no
    termina nunca: es el proceso servidor.
    """
    authorized_sid = config.get("authorized_sid")
    if not isinstance(authorized_sid, str) or not authorized_sid:
        raise ValueError("configuración sin authorized_sid: no se crea el pipe")
    endpoint = pipe_path(config.get("pipe_name", PIPE_NAME))
    security = dacl_sddl(authorized_sid)
    adapter = load_api() if api is None else api
    while True:
        if stop is not None and stop():
            return
        handle = adapter.create(endpoint, instances=INSTANCES, sddl=security)
        connected = False
        try:
            connected = adapter.connect(handle, ACCEPT_TIMEOUT)
            if connected:
                serve_connection(adapter, handle, authorized_sid, enforcer, lookup)
        finally:
            if connected:
                adapter.disconnect(handle)
            adapter.close(handle)


def main(argv: list[str] | None = None) -> int:
    """Arranque del servidor del pipe: delega en :mod:`aigate.enforcement.winhelper`."""
    from aigate.enforcement.winhelper import main as helper_main

    return helper_main(argv)


class Win32Api:
    """Adaptador real sobre ``kernel32``/``advapi32``; solo se construye en Windows."""

    def __init__(self) -> None:
        from ctypes import wintypes

        self.wintypes = wintypes
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
        # Los descriptores de seguridad deben sobrevivir a ``CreateNamedPipeW``.
        self._descriptors: list[ctypes.c_void_p] = []
        kernel32, advapi32 = self.kernel32, self.advapi32
        kernel32.CreateNamedPipeW.argtypes = [
            ctypes.c_wchar_p,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.DWORD,
            ctypes.POINTER(SecurityAttributes),
        ]
        kernel32.CreateNamedPipeW.restype = wintypes.HANDLE
        kernel32.ConnectNamedPipe.argtypes = [wintypes.HANDLE, ctypes.POINTER(Overlapped)]
        kernel32.ConnectNamedPipe.restype = wintypes.BOOL
        kernel32.DisconnectNamedPipe.argtypes = [wintypes.HANDLE]
        kernel32.DisconnectNamedPipe.restype = wintypes.BOOL
        kernel32.CreateFileW.argtypes = [
            ctypes.c_wchar_p,
            wintypes.DWORD,
            wintypes.DWORD,
            ctypes.c_void_p,
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.HANDLE,
        ]
        kernel32.CreateFileW.restype = wintypes.HANDLE
        for name in ("ReadFile", "WriteFile"):
            function = getattr(kernel32, name)
            function.argtypes = [
                wintypes.HANDLE,
                ctypes.c_void_p,
                wintypes.DWORD,
                ctypes.POINTER(wintypes.DWORD),
                ctypes.POINTER(Overlapped),
            ]
            function.restype = wintypes.BOOL
        kernel32.GetOverlappedResult.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(Overlapped),
            ctypes.POINTER(wintypes.DWORD),
            wintypes.BOOL,
        ]
        kernel32.GetOverlappedResult.restype = wintypes.BOOL
        kernel32.CancelIoEx.argtypes = [wintypes.HANDLE, ctypes.POINTER(Overlapped)]
        kernel32.CancelIoEx.restype = wintypes.BOOL
        kernel32.CreateEventW.argtypes = [
            ctypes.c_void_p,
            wintypes.BOOL,
            wintypes.BOOL,
            ctypes.c_wchar_p,
        ]
        kernel32.CreateEventW.restype = wintypes.HANDLE
        kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel32.WaitForSingleObject.restype = wintypes.DWORD
        kernel32.WaitNamedPipeW.argtypes = [ctypes.c_wchar_p, wintypes.DWORD]
        kernel32.WaitNamedPipeW.restype = wintypes.BOOL
        kernel32.GetNamedPipeClientProcessId.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(wintypes.ULONG),
        ]
        kernel32.GetNamedPipeClientProcessId.restype = wintypes.BOOL
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL
        advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
            ctypes.c_wchar_p,
            wintypes.DWORD,
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.c_void_p,
        ]
        advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL

    # -- servidor --

    def _security(self, sddl: str) -> tuple[Any, ctypes.c_void_p]:
        descriptor = ctypes.c_void_p()
        converted = self.advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl, SDDL_REVISION_1, ctypes.byref(descriptor), None
        )
        if not converted:
            raise ctypes.WinError(ctypes.get_last_error())
        attributes = SecurityAttributes()
        attributes.nLength = ctypes.sizeof(attributes)
        attributes.lpSecurityDescriptor = descriptor
        attributes.bInheritHandle = False
        return attributes, descriptor

    def create(self, path: str, *, instances: int, sddl: str) -> int:
        attributes, descriptor = self._security(sddl)
        handle = self.kernel32.CreateNamedPipeW(
            path,
            PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            instances,
            BUFFER_SIZE,
            BUFFER_SIZE,
            0,
            ctypes.byref(attributes),
        )
        if not handle or handle == _INVALID_HANDLE:
            raise ctypes.WinError(ctypes.get_last_error())
        self._descriptors.append(descriptor)
        return handle

    def _cancel(self, handle: int, overlapped: Any, moved: Any) -> None:
        """Cancela la E/S pendiente y espera a que termine: el ``OVERLAPPED`` vive aquí."""
        self.kernel32.CancelIoEx(handle, ctypes.byref(overlapped))
        self.kernel32.GetOverlappedResult(
            handle, ctypes.byref(overlapped), ctypes.byref(moved), True
        )

    def connect(self, handle: int, timeout: float) -> bool:
        """``ConnectNamedPipe`` superpuesto: ``False`` si nadie se conectó a tiempo."""
        wintypes = self.wintypes
        event = self.kernel32.CreateEventW(None, True, False, None)
        if not event:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            overlapped = wintypes.OVERLAPPED()
            overlapped.hEvent = event
            moved = wintypes.DWORD()
            if self.kernel32.ConnectNamedPipe(handle, ctypes.byref(overlapped)):
                return True
            error = ctypes.get_last_error()
            if error == ERROR_PIPE_CONNECTED:
                return True  # el cliente llegó entre ``CreateNamedPipeW`` y aquí
            if error != ERROR_IO_PENDING:
                raise ctypes.WinError(error)
            if self.kernel32.WaitForSingleObject(event, _milliseconds(timeout)) != WAIT_OBJECT_0:
                self._cancel(handle, overlapped, moved)
                return False
            if self.kernel32.GetOverlappedResult(
                handle, ctypes.byref(overlapped), ctypes.byref(moved), False
            ):
                return True
            error = ctypes.get_last_error()
            if error in (ERROR_OPERATION_ABORTED, ERROR_BROKEN_PIPE):
                return False
            raise ctypes.WinError(error)
        finally:
            self.kernel32.CloseHandle(event)

    def peer_pid(self, handle: int) -> int:
        wintypes = self.wintypes
        pid = wintypes.ULONG()
        if not self.kernel32.GetNamedPipeClientProcessId(handle, ctypes.byref(pid)):
            raise ctypes.WinError(ctypes.get_last_error())
        return int(pid.value)

    def disconnect(self, handle: int) -> None:
        self.kernel32.DisconnectNamedPipe(handle)

    def close(self, handle: int) -> None:
        self.kernel32.CloseHandle(handle)

    # -- cliente --

    def open(self, path: str, timeout: float) -> int:
        """``CreateFileW`` sobre el pipe, reintentando mientras no haya instancia libre."""
        deadline = time.monotonic() + timeout
        while True:
            handle = self.kernel32.CreateFileW(
                path,
                GENERIC_READ | GENERIC_WRITE,
                0,
                None,
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                None,
            )
            if handle and handle != _INVALID_HANDLE:
                return handle
            error = ctypes.get_last_error()
            if error in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
                raise FileNotFoundError(error, "el pipe del helper no existe", path)
            if error == ERROR_ACCESS_DENIED:
                raise PermissionError(error, "la ACL del pipe deniega a este usuario", path)
            if error != ERROR_PIPE_BUSY:
                raise ctypes.WinError(error)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"{path}: todas las instancias ocupadas")
            if not self.kernel32.WaitNamedPipeW(path, _milliseconds(remaining)):
                error = ctypes.get_last_error()
                if error in (ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND):
                    raise FileNotFoundError(error, "el pipe del helper desapareció", path)
                raise TimeoutError(f"{path}: sin instancia libre en {timeout:g} s")

    # -- E/S superpuesta --

    def _transfer(self, handle: int, buffer: Any, size: int, timeout: float, *, write: bool) -> int:
        wintypes = self.wintypes
        event = self.kernel32.CreateEventW(None, True, False, None)
        if not event:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            overlapped = wintypes.OVERLAPPED()
            overlapped.hEvent = event
            moved = wintypes.DWORD()
            call = self.kernel32.WriteFile if write else self.kernel32.ReadFile
            if call(handle, buffer, size, ctypes.byref(moved), ctypes.byref(overlapped)):
                return int(moved.value)
            error = ctypes.get_last_error()
            if error == ERROR_BROKEN_PIPE:
                return 0
            if error != ERROR_IO_PENDING:
                raise ctypes.WinError(error)
            if self.kernel32.WaitForSingleObject(event, _milliseconds(timeout)) != WAIT_OBJECT_0:
                self._cancel(handle, overlapped, moved)
                raise TimeoutError(f"el pipe no respondió en {timeout:g} s")
            if not self.kernel32.GetOverlappedResult(
                handle, ctypes.byref(overlapped), ctypes.byref(moved), False
            ):
                error = ctypes.get_last_error()
                if error in (ERROR_OPERATION_ABORTED, ERROR_BROKEN_PIPE):
                    return 0
                raise ctypes.WinError(error)
            return int(moved.value)
        finally:
            self.kernel32.CloseHandle(event)

    def read(self, handle: int, size: int, timeout: float) -> bytes:
        buffer = ctypes.create_string_buffer(size)
        return bytes(buffer.raw[: self._transfer(handle, buffer, size, timeout, write=False)])

    def write(self, handle: int, data: bytes, timeout: float) -> None:
        buffer = ctypes.create_string_buffer(data, len(data))
        sent = self._transfer(handle, buffer, len(data), timeout, write=True)
        if sent != len(data):
            raise OSError(f"escritura incompleta en el pipe: {sent}/{len(data)} bytes")


def _milliseconds(timeout: float) -> int:
    return max(1, int(timeout * 1000))


_DEFAULT_API: Api | None = None


def load_api() -> Api:
    """Adaptador Win32 real, cargado una sola vez por proceso; falla fuera de Windows."""
    global _DEFAULT_API
    if _DEFAULT_API is None:
        if sys.platform != "win32":
            raise RuntimeError("los Named Pipes del helper solo existen en Windows")
        _DEFAULT_API = Win32Api()
    return _DEFAULT_API


class PipeTransport:
    """Cliente del helper: una petición JSON por conexión al Named Pipe configurado."""

    def __init__(
        self,
        pipe_name: str = PIPE_NAME,
        timeout: float = 60.0,
        api: Api | None = None,
    ):
        self.pipe_name = pipe_name
        self.timeout = timeout
        self.api = api

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        """Envía la petición y devuelve la respuesta del helper.

        Los errores del adaptador se traducen a :class:`EnforcementUnavailable`:
        ``helper_missing`` (el servicio no está sirviendo ese pipe), ``access_denied`` (la ACL
        no incluye a este usuario), ``transport_timeout`` (**resultado desconocido**: reenviar
        la misma petición con el mismo ``request_id``) e ``invalid_response``.
        """
        endpoint = pipe_path(self.pipe_name)
        payload = json.dumps(request, ensure_ascii=False).encode("utf-8")
        if len(payload) > MAX_REQUEST:
            raise EnforcementUnavailable(
                "invalid_request", f"petición de {len(payload)} bytes > {MAX_REQUEST}"
            )
        api = load_api() if self.api is None else self.api
        try:
            handle = api.open(endpoint, self.timeout)
        except FileNotFoundError as error:
            raise EnforcementUnavailable(
                "helper_missing",
                f"{endpoint} no existe: el servicio aigate-enforcer no está en marcha",
            ) from error
        except PermissionError as error:
            raise EnforcementUnavailable(
                "access_denied", f"la ACL de {endpoint} no autoriza a este usuario: {error}"
            ) from error
        except TimeoutError as error:
            raise EnforcementUnavailable(
                "transport_timeout", f"{endpoint} sin respuesta: {error}"
            ) from error
        except OSError as error:
            raise EnforcementUnavailable(
                "helper_missing", f"no se pudo abrir {endpoint}: {error}"
            ) from error
        try:
            api.write(handle, payload + b"\n", self.timeout)
            raw = read_line(api, handle, RESPONSE_LIMIT, self.timeout, code="invalid_response")
        except TimeoutError as error:
            raise EnforcementUnavailable(
                "transport_timeout",
                "sin respuesta del helper: el resultado es desconocido; reenviar la misma "
                "petición y consultar status",
            ) from error
        except WireError as error:
            raise EnforcementUnavailable(error.code, error.message) from error
        except OSError as error:
            raise EnforcementUnavailable(
                "transport_timeout",
                f"la conexión con {endpoint} se cortó a mitad de la petición ({error}): el "
                "resultado es desconocido; reenviar la misma petición y consultar status",
            ) from error
        finally:
            api.close(handle)
        try:
            response = json.loads(raw)
        except ValueError as error:
            raise EnforcementUnavailable("invalid_response", f"JSON inválido: {error}") from error
        if not isinstance(response, dict):
            raise EnforcementUnavailable("invalid_response", "la respuesta no es un objeto JSON")
        return response
