"""Job Objects de Windows: ámbito de procesos propio, lanzamiento controlado y limpieza.

Mecanismo elegido para el contexto de ejecución en Windows, equivalente a los cgroups v2 de
Linux: **un Job Object con nombre por ejecución** (``Local\\aigate-<id>``) creado por el
lanzador *antes* de crear el proceso. Frente a otras alternativas (grupo de procesos, o
seguimiento de descendientes por sondeo):

* la pertenencia se hereda al crear el proceso y no se pierde: el job agrupa el proceso y
  todos sus descendientes, igual que un cgroup;
* ``JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`` da limpieza no negociable: cuando se cierra el
  último handle del job, el kernel termina todos sus procesos (el equivalente a
  ``--collect`` de systemd);
* ``AssignProcessToJobObject`` sobre un proceso creado con ``CREATE_SUSPENDED`` elimina la
  ventana de ejecución no controlada: el agente no ejecuta ni una instrucción antes de estar
  dentro del ámbito;
* ``IsProcessInJob`` y ``JOBOBJECT_BASIC_PROCESS_ID_LIST`` permiten *observar* la pertenencia
  en cada consulta; nunca se deduce del registro guardado.

Limitación conocida: un proceso puede escapar del job si el job concede *breakaway*
(``JOB_OBJECT_LIMIT_BREAKAWAY_OK``) o si Windows aplica *silent breakaway* a procesos creados
por otro job. AIGate no concede breakaway; lo que detecta una fuga es la observación de la
pertenencia (:func:`contains`), no el registro histórico.

Todo el acceso a ``ctypes.WinDLL`` vive en :class:`_CtypesApi` y se construye en la primera
llamada, de modo que este módulo se importa y se prueba en Linux. Cada función acepta un
adaptador ``api=`` inyectable: es toda la superficie del sistema que la lógica necesita, y
los tests la sustituyen por un doble (no hay kernel de Windows en el banco de pruebas).
"""

from __future__ import annotations

import ctypes
import re
import struct
from collections.abc import Callable, Sequence
from ctypes import wintypes
from dataclasses import dataclass
from subprocess import list2cmdline
from typing import Final, Protocol

from . import WINDOWS, process_start_time

__all__ = [
    "JOB_NAME_RE",
    "JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE",
    "JOB_OBJECT_UILIMIT_EXITWINDOWS",
    "JOB_OBJECT_UILIMIT_HANDLES",
    "JOB_OBJECT_UILIMIT_READCLIPBOARD",
    "JOB_OBJECT_UILIMIT_WRITECLIPBOARD",
    "PID_ENTRY_FORMAT",
    "JobApi",
    "JobError",
    "Spawned",
    "assign",
    "available",
    "close",
    "contains",
    "create_job",
    "decode_pid_list",
    "environment_block",
    "job_name",
    "launch",
    "launch_as",
    "limit_payload",
    "members",
    "open_job",
    "terminate_job",
    "ui_payload",
    "wait",
]

#: El kernel termina todos los procesos del job al cerrar su último handle.
JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: Final = 0x00002000
#: Clases de información de ``SetInformationJobObject``/``QueryInformationJobObject``.
JOB_OBJECT_BASIC_PROCESS_ID_LIST: Final = 3
JOB_OBJECT_BASIC_UI_RESTRICTIONS: Final = 4
JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: Final = 9
ERROR_MORE_DATA: Final = 234
#: Restricciones de interfaz: el agente no maneja objetos de otros procesos ni la sesión.
JOB_OBJECT_UILIMIT_HANDLES: Final = 0x00000001
JOB_OBJECT_UILIMIT_READCLIPBOARD: Final = 0x00000002
JOB_OBJECT_UILIMIT_WRITECLIPBOARD: Final = 0x00000004
JOB_OBJECT_UILIMIT_EXITWINDOWS: Final = 0x00000080
#: Banderas de creación: nadie ejecuta antes de estar asignado al job.
CREATE_SUSPENDED: Final = 0x00000004
CREATE_UNICODE_ENVIRONMENT: Final = 0x00000400
CREATE_NEW_PROCESS_GROUP: Final = 0x00000200
#: Acceso necesario para abrir el job por nombre (consultar, asignar y terminar).
JOB_OBJECT_ASSIGN_PROCESS: Final = 0x0001
JOB_OBJECT_QUERY: Final = 0x0004
JOB_OBJECT_TERMINATE: Final = 0x0008
#: Acceso necesario sobre el *proceso* para asignarlo o preguntar por su pertenencia
#: (``AssignProcessToJobObject`` exige cuota y terminación; ``IsProcessInJob``, consulta).
PROCESS_TERMINATE: Final = 0x0001
PROCESS_SET_QUOTA: Final = 0x0100
PROCESS_QUERY_LIMITED_INFORMATION: Final = 0x1000
LOGON32_LOGON_INTERACTIVE: Final = 2
LOGON32_PROVIDER_DEFAULT: Final = 0
#: ``ResumeThread`` devuelve ``(DWORD)-1`` cuando falla.
RESUME_THREAD_FAILED: Final = 0xFFFFFFFF
#: Intentos de enumeración cuando el kernel pide un búfer mayor (``ERROR_MORE_DATA``).
PID_LIST_ATTEMPTS: Final = 4
#: ``ULONG_PTR`` de ``JOBOBJECT_BASIC_PROCESS_ID_LIST``: 8 bytes en x64, 4 en x86. Sin orden
#: de bytes para poder repetirlo (``"<" + PID_ENTRY_FORMAT * n``).
PID_ENTRY_FORMAT: Final = "Q" if ctypes.sizeof(ctypes.c_void_p) == 8 else "I"

#: Nombre propio del job. El id de ejecución es el mismo contrato de 16 hex que usa
#: ``aigate.execution.cgroup``; se repite aquí para no invertir la dependencia
#: plataforma → ejecución.
JOB_PREFIX: Final = "Local\\aigate-"
EXECUTION_ID_RE: Final = re.compile(r"^[0-9a-f]{16}$")
JOB_NAME_RE: Final = re.compile(r"^Local\\aigate-[0-9a-f]{16}$")


class JobError(RuntimeError):
    """El kernel (o el adaptador) rechazó una operación sobre el job o el proceso."""


@dataclass(frozen=True)
class Spawned:
    """Proceso recién creado y todavía suspendido, con sus dos handles abiertos."""

    pid: int
    thread: int
    process: int


class JobApi(Protocol):
    """Superficie mínima del sistema que necesita :mod:`aigate.platform.winjob`.

    Los handles son enteros opacos: el adaptador real devuelve ``HANDLE`` de ``ctypes`` y el
    doble de los tests, valores propios. Ninguna función de este módulo interpreta su valor.
    """

    def create(self, name: str) -> int: ...

    def open(self, name: str) -> int: ...

    def close(self, handle: int) -> None: ...

    def set_limits(self, job: int) -> None: ...

    def assign(self, job: int, pid: int) -> None: ...

    def terminate(self, job: int, exit_code: int) -> None: ...

    def process_ids(self, job: int) -> list[int]: ...

    def contains(self, job: int, pid: int) -> bool: ...

    def spawn(
        self, argv: Sequence[str], env: dict[str, str] | None, token: int | None
    ) -> Spawned: ...

    def resume(self, thread: int) -> None: ...

    def logon(self, account: str, password: str) -> int: ...

    def wait(self, pid: int, timeout: float | None) -> int | None: ...


class _IoCounters(ctypes.Structure):
    _fields_ = [
        ("ReadOperationCount", ctypes.c_ulonglong),
        ("WriteOperationCount", ctypes.c_ulonglong),
        ("OtherOperationCount", ctypes.c_ulonglong),
        ("ReadTransferCount", ctypes.c_ulonglong),
        ("WriteTransferCount", ctypes.c_ulonglong),
        ("OtherTransferCount", ctypes.c_ulonglong),
    ]


class _BasicLimitInformation(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_int64),
        ("PerJobUserTimeLimit", ctypes.c_int64),
        ("LimitFlags", wintypes.DWORD),
        ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t),
        ("PriorityClass", wintypes.DWORD),
        ("SchedulingClass", wintypes.DWORD),
    ]


class _ExtendedLimitInformation(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", _BasicLimitInformation),
        ("IoInfo", _IoCounters),
        ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


class _BasicUiRestrictions(ctypes.Structure):
    _fields_ = [("UIRestrictionsClass", wintypes.DWORD)]


class _StartupInfo(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.c_void_p),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class _ProcessInformation(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


def job_name(execution_id: str) -> str:
    """Nombre del job propio, derivado de un id validado (nunca de texto libre)."""
    if not isinstance(execution_id, str) or not EXECUTION_ID_RE.match(execution_id):
        raise ValueError(f"execution_id inválido: {execution_id!r} (16 hex)")
    return f"{JOB_PREFIX}{execution_id}"


def limit_payload() -> tuple[int, _ExtendedLimitInformation]:
    """(clase, estructura) de los límites: solo ``KILL_ON_JOB_CLOSE``.

    No se imponen cuotas de CPU, memoria ni procesos: el objetivo es identidad, no control de
    recursos. El flag es lo que garantiza que ningún proceso del agente sobreviva al ámbito.
    """
    limits = _ExtendedLimitInformation()
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    return JOB_OBJECT_EXTENDED_LIMIT_INFORMATION, limits


def ui_payload() -> tuple[int, _BasicUiRestrictions]:
    """(clase, estructura) de las restricciones de interfaz del job."""
    restrictions = _BasicUiRestrictions()
    restrictions.UIRestrictionsClass = (
        JOB_OBJECT_UILIMIT_HANDLES
        | JOB_OBJECT_UILIMIT_READCLIPBOARD
        | JOB_OBJECT_UILIMIT_WRITECLIPBOARD
        | JOB_OBJECT_UILIMIT_EXITWINDOWS
    )
    return JOB_OBJECT_BASIC_UI_RESTRICTIONS, restrictions


def environment_block(env: dict[str, str]) -> bytes:
    """Bloque de entorno UNICODE terminado en dos NUL (claves ordenadas, reproducible)."""
    items = [f"{key}={value}" for key, value in sorted(env.items())]
    return ("\0".join(items) + "\0\0").encode("utf-16-le")


def decode_pid_list(raw: bytes) -> tuple[int, int, list[int]]:
    """(asignados, declarados, pids) de un ``JOBOBJECT_BASIC_PROCESS_ID_LIST``.

    ``declarados`` es lo que el kernel dice haber escrito y se recorta a lo que cabe en el
    búfer: un recuento mayor que el tamaño real no puede convertirse en lectura fuera de
    límites.
    """
    if len(raw) < 8:
        raise ValueError(f"JOBOBJECT_BASIC_PROCESS_ID_LIST truncado: {len(raw)} bytes")
    assigned, declared = struct.unpack_from("<II", raw)
    capacity = max((len(raw) - 8) // ctypes.sizeof(ctypes.c_void_p), 0)
    count = min(declared, capacity)
    pids = list(struct.unpack_from("<" + PID_ENTRY_FORMAT * count, raw, 8)) if count else []
    return assigned, declared, [int(pid) for pid in pids]


class _CtypesApi:
    """Adaptador real: ``kernel32``/``advapi32`` cargados en la primera llamada (Windows)."""

    def __init__(self) -> None:
        if not WINDOWS:  # pragma: no cover - la rama se ejercita en Linux solo como error
            raise JobError("Job Objects requiere Windows: no hay WinDLL en esta plataforma")
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
        handle, dword, boolean = wintypes.HANDLE, wintypes.DWORD, wintypes.BOOL
        self.kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        self.kernel32.CreateJobObjectW.restype = handle
        self.kernel32.OpenJobObjectW.argtypes = [dword, boolean, wintypes.LPCWSTR]
        self.kernel32.OpenJobObjectW.restype = handle
        self.kernel32.SetInformationJobObject.argtypes = [
            handle,
            ctypes.c_int,
            ctypes.c_void_p,
            dword,
        ]
        self.kernel32.SetInformationJobObject.restype = boolean
        self.kernel32.QueryInformationJobObject.argtypes = [
            handle,
            ctypes.c_int,
            ctypes.c_void_p,
            dword,
            ctypes.POINTER(dword),
        ]
        self.kernel32.QueryInformationJobObject.restype = boolean
        self.kernel32.AssignProcessToJobObject.argtypes = [handle, handle]
        self.kernel32.AssignProcessToJobObject.restype = boolean
        self.kernel32.TerminateJobObject.argtypes = [handle, wintypes.UINT]
        self.kernel32.TerminateJobObject.restype = boolean
        self.kernel32.IsProcessInJob.argtypes = [handle, handle, ctypes.POINTER(boolean)]
        self.kernel32.IsProcessInJob.restype = boolean
        self.kernel32.OpenProcess.argtypes = [dword, boolean, dword]
        self.kernel32.OpenProcess.restype = handle
        self.kernel32.CloseHandle.argtypes = [handle]
        self.kernel32.ResumeThread.argtypes = [handle]
        self.kernel32.ResumeThread.restype = dword
        process = [
            wintypes.LPCWSTR,  # lpApplicationName
            wintypes.LPWSTR,  # lpCommandLine
            ctypes.c_void_p,  # lpProcessAttributes
            ctypes.c_void_p,  # lpThreadAttributes
            boolean,  # bInheritHandles
            dword,  # dwCreationFlags
            ctypes.c_void_p,  # lpEnvironment
            wintypes.LPCWSTR,  # lpCurrentDirectory
            ctypes.c_void_p,  # lpStartupInfo
            ctypes.POINTER(_ProcessInformation),
        ]
        self.kernel32.CreateProcessW.argtypes = process
        self.kernel32.CreateProcessW.restype = boolean
        self.kernel32.CreateProcessAsUserW.argtypes = [handle, *process]
        self.kernel32.CreateProcessAsUserW.restype = boolean
        self.advapi32.LogonUserW.argtypes = [
            wintypes.LPCWSTR,
            wintypes.LPCWSTR,
            wintypes.LPCWSTR,
            dword,
            dword,
            ctypes.POINTER(handle),
        ]
        self.advapi32.LogonUserW.restype = boolean

    def _fail(self, what: str) -> JobError:
        error = ctypes.WinError(ctypes.get_last_error())
        return JobError(f"{what}: {error}")

    def create(self, name: str) -> int:
        job = self.kernel32.CreateJobObjectW(None, name)
        if not job:
            raise self._fail(f"CreateJobObject {name}")
        return int(job)

    def open(self, name: str) -> int:
        access = JOB_OBJECT_QUERY | JOB_OBJECT_ASSIGN_PROCESS | JOB_OBJECT_TERMINATE
        job = self.kernel32.OpenJobObjectW(access, False, name)
        if not job:
            raise self._fail(f"OpenJobObject {name}")
        return int(job)

    def close(self, handle: int) -> None:
        self.kernel32.CloseHandle(handle)

    def set_limits(self, job: int) -> None:
        for info_class, payload in (limit_payload(), ui_payload()):
            if not self.kernel32.SetInformationJobObject(
                job, info_class, ctypes.byref(payload), ctypes.sizeof(payload)
            ):
                raise self._fail("SetInformationJobObject")

    def assign(self, job: int, pid: int) -> None:
        access = PROCESS_SET_QUOTA | PROCESS_TERMINATE
        process = self.kernel32.OpenProcess(access, False, pid)
        if not process:
            raise self._fail(f"OpenProcess {pid}")
        try:
            if not self.kernel32.AssignProcessToJobObject(job, process):
                raise self._fail(f"AssignProcessToJobObject {pid}")
        finally:
            self.kernel32.CloseHandle(process)

    def terminate(self, job: int, exit_code: int) -> None:
        if not self.kernel32.TerminateJobObject(job, exit_code):
            raise self._fail("TerminateJobObject")

    def process_ids(self, job: int) -> list[int]:
        size = 8 + ctypes.sizeof(ctypes.c_void_p) * 64
        returned = wintypes.DWORD(0)
        for _ in range(PID_LIST_ATTEMPTS):
            buffer = ctypes.create_string_buffer(size)
            if self.kernel32.QueryInformationJobObject(
                job,
                JOB_OBJECT_BASIC_PROCESS_ID_LIST,
                buffer,
                size,
                ctypes.byref(returned),
            ):
                return decode_pid_list(bytes(buffer))[2]
            if ctypes.get_last_error() != ERROR_MORE_DATA or returned.value <= size:
                break
            size = returned.value
        raise self._fail("QueryInformationJobObject (lista de pids)")

    def contains(self, job: int, pid: int) -> bool:
        process = self.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not process:
            raise self._fail(f"OpenProcess {pid}")
        try:
            inside = wintypes.BOOL()
            if not self.kernel32.IsProcessInJob(process, job, ctypes.byref(inside)):
                raise self._fail(f"IsProcessInJob {pid}")
            return bool(inside.value)
        finally:
            self.kernel32.CloseHandle(process)

    def spawn(self, argv: Sequence[str], env: dict[str, str] | None, token: int | None) -> Spawned:
        if not argv:
            raise JobError("argv vacío: no hay nada que lanzar")
        command = ctypes.create_unicode_buffer(list2cmdline(list(argv)))
        flags = CREATE_SUSPENDED | CREATE_NEW_PROCESS_GROUP
        environment = None
        if env is not None:
            raw = environment_block(env)
            environment = ctypes.create_string_buffer(raw, len(raw))
            flags |= CREATE_UNICODE_ENVIRONMENT
        startup = _StartupInfo()
        startup.cb = ctypes.sizeof(startup)
        info = _ProcessInformation()
        arguments = (
            None,
            command,
            None,
            None,
            False,
            flags,
            ctypes.cast(environment, ctypes.c_void_p) if environment is not None else None,
            None,
            ctypes.byref(startup),
            ctypes.byref(info),
        )
        if token is None:
            started = self.kernel32.CreateProcessW(*arguments)
        else:
            started = self.kernel32.CreateProcessAsUserW(token, *arguments)
        if not started:
            raise self._fail(f"CreateProcess {argv[0]}")
        return Spawned(int(info.dwProcessId), int(info.hThread), int(info.hProcess))

    def resume(self, thread: int) -> None:
        if self.kernel32.ResumeThread(thread) == RESUME_THREAD_FAILED:
            raise self._fail("ResumeThread")

    def logon(self, account: str, password: str) -> int:
        token = wintypes.HANDLE()
        if not self.advapi32.LogonUserW(
            account,
            None,
            password,
            LOGON32_LOGON_INTERACTIVE,
            LOGON32_PROVIDER_DEFAULT,
            ctypes.byref(token),
        ):
            raise self._fail(f"LogonUser {account}")
        return int(token.value)

    def wait(self, pid: int, timeout: float | None) -> int | None:
        from . import winproc

        return winproc.wait_process(pid, timeout)


_DEFAULT_API: JobApi | None = None


def _api(api: JobApi | None) -> JobApi:
    """Adaptador a usar: el inyectado o, en su defecto, el real (construido una sola vez)."""
    global _DEFAULT_API
    if api is not None:
        return api
    if _DEFAULT_API is None:
        _DEFAULT_API = _CtypesApi()
    return _DEFAULT_API


def available() -> bool:
    """¿Se puede usar Job Objects en este intérprete? (carga perezosa del adaptador real)."""
    try:
        _api(None)
    except JobError:
        return False
    return True


def create_job(name: str, *, api: JobApi | None = None) -> int:
    """Crea el job ``name`` con ``KILL_ON_JOB_CLOSE`` y restricciones de interfaz.

    El nombre debe derivar de un ``execution_id`` validado: nunca se acepta texto libre, de
    modo que esta función no puede crear ni tocar un job ajeno.
    """
    if not isinstance(name, str) or not JOB_NAME_RE.match(name):
        raise ValueError(f"nombre de job inválido: {name!r} (Local\\aigate-<16 hex>)")
    backend = _api(api)
    job = backend.create(name)
    try:
        backend.set_limits(job)
    except JobError:
        backend.close(job)
        raise
    return job


def open_job(name: str, *, api: JobApi | None = None) -> int:
    """Abre el job ``name`` ya existente; :class:`JobError` si no existe o no se puede abrir."""
    if not isinstance(name, str) or not JOB_NAME_RE.match(name):
        raise ValueError(f"nombre de job inválido: {name!r} (Local\\aigate-<16 hex>)")
    return _api(api).open(name)


def close(handle: int, *, api: JobApi | None = None) -> None:
    """Cierra un handle del adaptador (job, token, proceso o hilo)."""
    _api(api).close(handle)


def assign(job: int, pid: int, *, api: JobApi | None = None) -> None:
    """Asigna el proceso ``pid`` (suspendido) al job."""
    _api(api).assign(job, pid)


def members(job: int, *, api: JobApi | None = None) -> list[int]:
    """Pids asignados al job **ahora** (``JOBOBJECT_BASIC_PROCESS_ID_LIST``)."""
    return _api(api).process_ids(job)


def contains(job: int, pid: int, *, api: JobApi | None = None) -> bool:
    """¿Sigue ``pid`` dentro de ``job``? (``IsProcessInJob``)."""
    return _api(api).contains(job, pid)


def terminate_job(job: int, exit_code: int = 1, *, api: JobApi | None = None) -> None:
    """Termina todos los procesos del job (limpieza propia antes de fallar)."""
    _api(api).terminate(job, exit_code)


def wait(pid: int, timeout: float | None = None, *, api: JobApi | None = None) -> int | None:
    """Código de salida de ``pid``; ``None`` si no terminó dentro de ``timeout``.

    Mientras el proceso vive hay que sostener el handle del job: cerrarlo dispararía
    ``KILL_ON_JOB_CLOSE`` y mataría al agente.
    """
    return _api(api).wait(pid, timeout)


def launch(
    argv: Sequence[str],
    job: int,
    *,
    api: JobApi | None = None,
    env: dict[str, str] | None = None,
    start_time: Callable[[int], int] | None = None,
) -> dict[str, int]:
    """Lanza ``argv`` suspendido, lo asigna al job y solo entonces lo reanuda.

    Devuelve ``{"pid", "creation_time"}``; ``creation_time`` es el instante de creación de
    :func:`aigate.platform.process_start_time`, que junto al pid identifica la ejecución
    aunque el sistema reutilice el pid. Si la asignación falla, el job se termina: el proceso
    nunca llega a ejecutar código fuera del ámbito.
    """
    return _spawn_in_job(_api(api), argv, job, env, None, start_time)


def launch_as(
    account: str,
    password: str,
    argv: Sequence[str],
    job: int,
    *,
    api: JobApi | None = None,
    env: dict[str, str] | None = None,
    start_time: Callable[[int], int] | None = None,
) -> dict[str, int]:
    """Lanza ``argv`` con la identidad de la cuenta dedicada, dentro del job.

    Variante elegida: ``LogonUser`` + ``CreateProcessAsUserW``. ``CreateProcessAsUserW``
    crea el proceso con un token primario (la sesión del agente es su propia sesión, no la
    del lanzador), acepta ``CREATE_SUSPENDED`` —imprescindible para asignar al job antes de
    la primera instrucción— y no depende del servicio *Secondary Logon*, que puede estar
    deshabilitado por política en un servidor endurecido. A cambio exige que el lanzador ya
    sea privilegiado (``SeAssignPrimaryTokenPrivilege`` y ``SeIncreaseQuotaPrivilege``, que
    tiene el servicio del helper que ejecuta ``SYSTEM``), lo cual encaja con el diseño: quien
    lanza agentes es el helper privilegiado, nunca la consola del operador.

    ``CreateProcessWithLogonW`` se descartó porque necesita el servicio *Secondary Logon*
    activo y porque solo documenta un subconjunto de las banderas de creación: no se quiere
    depender de que ``CREATE_SUSPENDED`` se respete para no abrir una ventana sin ámbito.

    El inicio de sesión es ``LOGON32_LOGON_INTERACTIVE`` con el proveedor por defecto (la
    ruta de ``CreateProcessAsUserW`` no abre ventana: el tipo de logon solo decide qué
    derecho de la cuenta se comprueba). Si el despliegue prefiere «iniciar sesión como
    trabajo por lotes» para la cuenta del agente, el tipo debe cambiarse aquí de forma
    explícita; el registro guarda el SID observado, no el tipo de logon, así que la
    acreditación no depende de esa elección.
    """
    backend = _api(api)
    token = backend.logon(account, password)
    try:
        return _spawn_in_job(backend, argv, job, env, token, start_time)
    finally:
        backend.close(token)


def _spawn_in_job(
    backend: JobApi,
    argv: Sequence[str],
    job: int,
    env: dict[str, str] | None,
    token: int | None,
    start_time: Callable[[int], int] | None,
) -> dict[str, int]:
    """Crear suspendido → asignar al job → reanudar; handles cerrados en todos los caminos.

    Cualquier fallo entre la creación y la observación retira el job: un lanzamiento que no
    se puede acreditar no deja procesos propios corriendo (igual que el ``stop`` del scope
    en Linux).
    """
    if not argv:
        raise JobError("argv vacío: no hay nada que lanzar")
    clock = start_time or process_start_time
    spawned = backend.spawn(list(argv), env, token)
    try:
        backend.assign(job, spawned.pid)
        backend.resume(spawned.thread)
        created = int(clock(spawned.pid))
    except Exception:
        backend.terminate(job, 1)
        raise
    finally:
        backend.close(spawned.thread)
        backend.close(spawned.process)
    return {"pid": spawned.pid, "creation_time": created}
