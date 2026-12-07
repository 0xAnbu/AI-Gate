"""Procesos, tokens y ACL de Windows mediante ``ctypes`` (sin dependencias externas).

Solo se importa en Windows. Cubre lo que el núcleo necesita para identificar una ejecución
y decidir si un fichero es confiable:

* :func:`process_start_time` — instante de creación; ``pid`` + instante identifican la
  ejecución aunque el sistema reutilice el pid;
* :func:`process_image` — ruta del ejecutable;
* :func:`process_sid` — SID del propietario del proceso (identidad de enforcement);
* :func:`elevated` — pertenencia al grupo Administradores del token actual;
* :func:`account_sid` — SID de una cuenta local o de dominio;
* :func:`trust_problem` — propietario esperado y ninguna escritura concedida a terceros.

Ninguna función requiere un driver propio ni eleva privilegios por sí misma.
"""

from __future__ import annotations

import ctypes
from ctypes import wintypes
from pathlib import Path
from typing import Final

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)

PROCESS_QUERY_LIMITED_INFORMATION: Final = 0x1000
TOKEN_QUERY: Final = 0x0008
ERROR_INSUFFICIENT_BUFFER: Final = 122
#: ACE que concede acceso (``ACCESS_ALLOWED_ACE_TYPE``) y su cabecera.
ACCESS_ALLOWED_ACE_TYPE: Final = 0
ACL_SIZE_INFORMATION_CLASS: Final = 2
SE_FILE_OBJECT: Final = 1
OWNER_SECURITY_INFORMATION: Final = 0x00000001
DACL_SECURITY_INFORMATION: Final = 0x00000004
#: Máscaras que permiten modificar el fichero (o cambiar quién puede hacerlo).
WRITE_MASK: Final = (
    0x00000002  # FILE_WRITE_DATA
    | 0x00000004  # FILE_APPEND_DATA
    | 0x00000010  # FILE_WRITE_EA
    | 0x00000100  # FILE_WRITE_ATTRIBUTES
    | 0x00010000  # DELETE
    | 0x00040000  # WRITE_DAC
    | 0x00080000  # WRITE_OWNER
    | 0x10000000  # GENERIC_ALL
    | 0x40000000  # GENERIC_WRITE
)
#: Principios amplios: si pueden escribir, el fichero es sustituible por terceros.
BROAD_SIDS: Final = frozenset(
    {
        "S-1-1-0",  # Everyone
        "S-1-5-11",  # Authenticated Users
        "S-1-5-4",  # INTERACTIVE
        "S-1-5-32-545",  # Usuarios
        "S-1-5-32-546",  # Invitados
    }
)
TRUSTED_OWNERS: Final = frozenset(
    {
        "S-1-5-18",  # SYSTEM
        "S-1-5-32-544",  # Administradores
    }
)


class _Ace(ctypes.Structure):
    _fields_ = [
        ("AceType", ctypes.c_ubyte),
        ("AceFlags", ctypes.c_ubyte),
        ("AceSize", wintypes.WORD),
        ("Mask", wintypes.DWORD),
        ("SidStart", wintypes.DWORD),
    ]


class _AclSizeInformation(ctypes.Structure):
    _fields_ = [
        ("AceCount", wintypes.DWORD),
        ("AclBytesInUse", wintypes.DWORD),
        ("AclBytesFree", wintypes.DWORD),
    ]


advapi32.GetLengthSid.argtypes = [ctypes.c_void_p]
advapi32.GetLengthSid.restype = wintypes.DWORD
advapi32.OpenProcessToken.argtypes = [
    wintypes.HANDLE,
    wintypes.DWORD,
    ctypes.POINTER(wintypes.HANDLE),
]
advapi32.OpenProcessToken.restype = wintypes.BOOL
advapi32.CheckTokenMembership.argtypes = [
    wintypes.HANDLE,
    ctypes.c_void_p,
    ctypes.POINTER(wintypes.BOOL),
]
advapi32.CheckTokenMembership.restype = wintypes.BOOL
advapi32.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_wchar_p)]
advapi32.ConvertSidToStringSidW.restype = wintypes.BOOL
advapi32.ConvertStringSidToSidW.argtypes = [ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_void_p)]
advapi32.ConvertStringSidToSidW.restype = wintypes.BOOL
advapi32.GetTokenInformation.argtypes = [
    wintypes.HANDLE,
    ctypes.c_int,
    ctypes.c_void_p,
    wintypes.DWORD,
    ctypes.POINTER(wintypes.DWORD),
]
advapi32.GetTokenInformation.restype = wintypes.BOOL
advapi32.GetAce.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]
advapi32.GetAce.restype = wintypes.BOOL
advapi32.GetAclInformation.argtypes = [
    ctypes.c_void_p,
    ctypes.c_void_p,
    wintypes.DWORD,
    ctypes.c_int,
]
advapi32.GetAclInformation.restype = wintypes.BOOL
advapi32.GetNamedSecurityInfoW.argtypes = [
    ctypes.c_wchar_p,
    ctypes.c_int,
    wintypes.DWORD,
    ctypes.POINTER(ctypes.c_void_p),
    ctypes.POINTER(ctypes.c_void_p),
    ctypes.POINTER(ctypes.c_void_p),
    ctypes.POINTER(ctypes.c_void_p),
    ctypes.POINTER(ctypes.c_void_p),
]
advapi32.GetNamedSecurityInfoW.restype = wintypes.DWORD
advapi32.LookupAccountNameW.argtypes = [
    ctypes.c_wchar_p,
    ctypes.c_wchar_p,
    ctypes.c_void_p,
    ctypes.POINTER(wintypes.DWORD),
    ctypes.c_wchar_p,
    ctypes.POINTER(wintypes.DWORD),
    ctypes.POINTER(ctypes.c_int),
]
advapi32.LookupAccountNameW.restype = wintypes.BOOL
kernel32.LocalFree.argtypes = [ctypes.c_void_p]
kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
kernel32.GetProcessTimes.argtypes = [wintypes.HANDLE, *[ctypes.c_void_p] * 4]
kernel32.GetProcessTimes.restype = wintypes.BOOL
kernel32.QueryFullProcessImageNameW.argtypes = [
    wintypes.HANDLE,
    wintypes.DWORD,
    wintypes.LPWSTR,
    ctypes.POINTER(wintypes.DWORD),
]
kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
kernel32.GetCurrentProcess.restype = wintypes.HANDLE


def _error(what: str) -> OSError:
    return ctypes.WinError(ctypes.get_last_error()) if what else ctypes.WinError()


def sid_to_string(sid: int | ctypes.c_void_p) -> str:
    """``S-1-5-18`` de un SID binario."""
    text = ctypes.c_wchar_p()
    pointer = sid if isinstance(sid, ctypes.c_void_p) else ctypes.c_void_p(sid)
    if not advapi32.ConvertSidToStringSidW(pointer, ctypes.byref(text)):
        raise _error("ConvertSidToStringSid")
    try:
        return text.value or ""
    finally:
        kernel32.LocalFree(ctypes.cast(text, ctypes.c_void_p))


def string_to_sid(text: str) -> ctypes.Array:
    """SID binario a partir de ``S-1-5-18``; el búfer pertenece al llamante."""
    pointer = ctypes.c_void_p()
    if not advapi32.ConvertStringSidToSidW(text, ctypes.byref(pointer)):
        raise _error(f"ConvertStringSidToSid {text}")
    try:
        size = advapi32.GetLengthSid(pointer)
        buffer = ctypes.create_string_buffer(size)
        ctypes.memmove(buffer, pointer, size)
        return buffer
    finally:
        kernel32.LocalFree(pointer)


def process_start_time(pid: int) -> int:
    """``FILETIME`` de creación del proceso (100 ns desde 1601), como entero."""
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        raise _error(f"OpenProcess {pid}")
    try:
        creation, exit_time, kernel, user = (wintypes.FILETIME() for _ in range(4))
        if not kernel32.GetProcessTimes(
            handle,
            ctypes.byref(creation),
            ctypes.byref(exit_time),
            ctypes.byref(kernel),
            ctypes.byref(user),
        ):
            raise _error(f"GetProcessTimes {pid}")
        return (creation.dwHighDateTime << 32) | creation.dwLowDateTime
    finally:
        kernel32.CloseHandle(handle)


def process_image(pid: int) -> str | None:
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return None
    try:
        size = wintypes.DWORD(32768)
        buffer = ctypes.create_unicode_buffer(size.value)
        if not kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            return None
        return buffer.value or None
    finally:
        kernel32.CloseHandle(handle)


def _token_sid(process_handle: int, info_class: int) -> str:
    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(process_handle, TOKEN_QUERY, ctypes.byref(token)):
        raise _error("OpenProcessToken")
    try:
        size = wintypes.DWORD(0)
        advapi32.GetTokenInformation(token, info_class, None, 0, ctypes.byref(size))
        buffer = ctypes.create_string_buffer(size.value)
        if not advapi32.GetTokenInformation(token, info_class, buffer, size, ctypes.byref(size)):
            raise _error("GetTokenInformation")
        # ``TOKEN_USER`` empieza con ``SID_AND_ATTRIBUTES``: el SID está **detrás** de un
        # puntero, no en los primeros bytes del búfer (leerlos como SID da WinError 1337).
        sid_pointer = ctypes.cast(buffer, ctypes.POINTER(ctypes.c_void_p))[0]
        if not sid_pointer:
            raise _error("GetTokenInformation (SID vacío)")
        return sid_to_string(ctypes.c_void_p(sid_pointer))
    finally:
        kernel32.CloseHandle(token)


def process_sid(pid: int) -> str:
    """SID del usuario propietario del proceso (``TokenUser``)."""
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        raise _error(f"OpenProcess {pid}")
    try:
        return _token_sid(handle, 1)  # TokenUser
    finally:
        kernel32.CloseHandle(handle)


def elevated() -> bool:
    """¿El token actual es miembro del grupo Administradores?"""
    sid = string_to_sid("S-1-5-32-544")
    members = wintypes.BOOL()
    if not advapi32.CheckTokenMembership(None, ctypes.byref(sid), ctypes.byref(members)):
        raise _error("CheckTokenMembership")
    return bool(members.value)


def account_sid(name: str) -> str | None:
    """SID de una cuenta local (``usuario`` o ``DOMINIO\\usuario``); ``None`` si no existe."""
    size = wintypes.DWORD(0)
    domain = wintypes.DWORD(0)
    use = ctypes.c_int(0)
    advapi32.LookupAccountNameW(
        None, name, None, ctypes.byref(size), None, ctypes.byref(domain), ctypes.byref(use)
    )
    if ctypes.get_last_error() != ERROR_INSUFFICIENT_BUFFER or not size.value:
        return None
    buffer = ctypes.create_string_buffer(size.value)
    domain_buffer = ctypes.create_unicode_buffer(domain.value or 1)
    if not advapi32.LookupAccountNameW(
        None,
        name,
        buffer,
        ctypes.byref(size),
        domain_buffer,
        ctypes.byref(domain),
        ctypes.byref(use),
    ):
        return None
    return sid_to_string(ctypes.cast(buffer, ctypes.c_void_p))


def _dacl_writers(path: Path) -> tuple[str, list[str]]:
    """(SID del propietario, SIDs con permiso de escritura) según la ACL del fichero."""
    owner = ctypes.c_void_p()
    dacl = ctypes.c_void_p()
    descriptor = ctypes.c_void_p()
    code = advapi32.GetNamedSecurityInfoW(
        str(path),
        SE_FILE_OBJECT,
        OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
        ctypes.byref(owner),
        None,
        ctypes.byref(dacl),
        None,
        ctypes.byref(descriptor),
    )
    if code:
        raise ctypes.WinError(code)
    try:
        owner_sid = sid_to_string(owner) if owner else ""
        if not dacl:
            return owner_sid, ["S-1-1-0"]  # sin DACL: todos pueden escribir
        info = _AclSizeInformation()
        if not advapi32.GetAclInformation(
            dacl, ctypes.byref(info), ctypes.sizeof(info), ACL_SIZE_INFORMATION_CLASS
        ):
            raise _error("GetAclInformation")
        writers = []
        for index in range(info.AceCount):
            ace_pointer = ctypes.c_void_p()
            if not advapi32.GetAce(dacl, index, ctypes.byref(ace_pointer)):
                raise _error("GetAce")
            ace = ctypes.cast(ace_pointer, ctypes.POINTER(_Ace)).contents
            if ace.AceType != ACCESS_ALLOWED_ACE_TYPE or not ace.Mask & WRITE_MASK:
                continue
            writers.append(sid_to_string(ace_pointer.value + _Ace.SidStart.offset))
        return owner_sid, writers
    finally:
        if descriptor:
            kernel32.LocalFree(descriptor)


def trust_problem(path: Path, *, privileged: bool = False) -> str | None:
    """Propietario esperado y ninguna escritura para principios amplios."""
    try:
        owner, writers = _dacl_writers(Path(path))
    except OSError as error:
        return f"{path}: no se puede leer la ACL ({error})"
    current = _token_sid(kernel32.GetCurrentProcess(), 1)
    if privileged:
        if owner not in TRUSTED_OWNERS:
            return f"{path}: debe ser de SYSTEM o Administradores (es {owner})"
    elif owner not in TRUSTED_OWNERS | {current}:
        # En Windows un fichero propio puede quedar a nombre de Administradores (propietario
        # por defecto del token); lo que decide es quién puede escribir en él.
        return f"{path}: pertenece a otro usuario ({owner})"
    if privileged:
        intruders = sorted(set(writers) & BROAD_SIDS)
    else:
        intruders = sorted(set(writers) & BROAD_SIDS)
    if intruders:
        return f"{path}: escribible por {', '.join(intruders)}"
    return None


SYNCHRONIZE: Final = 0x00100000
WAIT_OBJECT_0: Final = 0
#: ``INFINITE`` y ``WAIT_FAILED`` de ``WaitForSingleObject``.
INFINITE: Final = 0xFFFFFFFF
WAIT_FAILED: Final = 0xFFFFFFFF
kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
kernel32.WaitForSingleObject.restype = wintypes.DWORD
kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
kernel32.GetExitCodeProcess.restype = wintypes.BOOL


def wait_process(pid: int, timeout: float | None = None) -> int | None:
    """Código de salida de ``pid``; ``None`` si sigue vivo al agotarse ``timeout``.

    ``timeout`` en segundos (``None`` espera indefinidamente). El lanzador de un agente debe
    esperar aquí mientras sostiene el handle del job: cerrarlo dispararía
    ``JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`` y terminaría al agente.
    """
    handle = kernel32.OpenProcess(SYNCHRONIZE, False, pid)
    if not handle:
        raise _error(f"OpenProcess {pid}")
    try:
        milliseconds = (
            INFINITE if timeout is None else min(int(max(timeout, 0.0) * 1000), INFINITE - 1)
        )
        signaled = kernel32.WaitForSingleObject(handle, milliseconds)
        if signaled == WAIT_FAILED:
            raise _error(f"WaitForSingleObject {pid}")
        if signaled != WAIT_OBJECT_0:
            return None
        code = wintypes.DWORD(0)
        if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
            raise _error(f"GetExitCodeProcess {pid}")
        return int(code.value)
    finally:
        kernel32.CloseHandle(handle)
