"""Bloqueo exclusivo de ficheros con la misma interfaz en Linux y Windows.

``fcntl.flock`` no existe en Windows: allí el bloqueo equivalente es
``msvcrt.locking`` sobre un byte del fichero. Los consumidores (diario de operaciones,
almacén de políticas, cerrojo del helper) solo necesitan tres verbos:

* :func:`lock` — bloquea hasta obtenerlo (o agota ``timeout``);
* :func:`try_lock` — no bloquea; ``False`` si otro lo tiene;
* :func:`unlock` — lo libera.

Un ``BlockingIOError`` de ``flock`` y un ``EACCES``/``EDEADLK`` de ``msvcrt`` significan lo
mismo: contención. Cualquier otro error se propaga.
"""

from __future__ import annotations

import errno
import os
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import IO, Final

WINDOWS: Final = os.name == "nt"
#: Espera entre reintentos y espera máxima del bloqueo bloqueante.
RETRY_SECONDS: Final = 0.05
TIMEOUT_SECONDS: Final = 60.0
_CONTENTION: Final = frozenset({errno.EACCES, errno.EAGAIN, errno.EDEADLK})


def try_lock(handle: IO[bytes] | IO[str]) -> bool:
    """Exclusive lock without waiting; ``False`` if another holder has it."""
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        import msvcrt

        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            if error.errno in _CONTENTION:
                return False
            raise
        return True
    import fcntl

    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    return True


def unlock(handle: IO[bytes] | IO[str]) -> None:
    """Release a lock taken by :func:`lock` or :func:`try_lock`."""
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        import msvcrt

        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        return
    import fcntl

    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def lock(
    handle: IO[bytes] | IO[str],
    timeout: float | None = TIMEOUT_SECONDS,
    clock: Callable[[], float] = time.monotonic,
) -> None:
    """Block until the lock is held; raise ``TimeoutError`` if ``timeout`` expires."""
    limit = None if timeout is None else clock() + timeout
    while not try_lock(handle):
        if limit is not None and clock() >= limit:
            raise TimeoutError(f"no se pudo bloquear {getattr(handle, 'name', handle)}")
        time.sleep(RETRY_SECONDS)


@contextmanager
def exclusive(
    handle: IO[bytes] | IO[str], timeout: float | None = TIMEOUT_SECONDS
) -> Iterator[None]:
    """``with exclusive(handle):`` — bloquea, cede el paso y libera siempre."""
    lock(handle, timeout)
    try:
        yield
    finally:
        unlock(handle)
