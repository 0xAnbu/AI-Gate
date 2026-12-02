"""Integridad byte a byte de los artefactos Zeek aceptados.

``logs_sha256`` es el hash del artefacto que se aceptó, no una promesa de que
volver a procesar el PCAP produzca el mismo fichero: eso depende además de
``pcap_sha256``, la versión de Zeek, su configuración y la versión del
pipeline. Sirve para detectar manipulación, no para demostrar reproducibilidad.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

#: Logs que se hashean cuando existen. Zeek omite los que no tienen eventos.
LOG_NAMES = (
    "conn.log",
    "dns.log",
    "ssl.log",
    "http.log",
    "known_hosts.log",
    "capture_loss.log",
    "packet_filter.log",
    "stats.log",
)


class IntegrityError(ValueError):
    """Raised when a log hash does not match the accepted artefact."""


def hash_file(path: str | Path) -> str:
    """Return the SHA-256 hex digest of a file."""
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def hash_logs(logdir: str | Path) -> dict[str, str]:
    """Hash every Zeek log present in ``logdir``.

    Raises:
        IntegrityError: if the directory does not exist or has no logs.
    """
    directory = Path(logdir)
    if not directory.is_dir():
        raise IntegrityError(f"No existe el directorio de logs: {directory}")
    digests = {}
    for name in LOG_NAMES:
        candidate = directory / name
        if candidate.is_file():
            digests[name] = hash_file(candidate)
    if not digests:
        raise IntegrityError(f"Sin logs Zeek que hashear en {directory}")
    return digests


def verify_logs(logdir: str | Path, expected: dict[str, str]) -> None:
    """Verify that the logs match the accepted hashes.

    Raises:
        IntegrityError: on any mismatch, missing log or unexpected log set.
    """
    actual = hash_logs(logdir)
    if set(actual) != set(expected):
        missing = sorted(set(expected) - set(actual))
        extra = sorted(set(actual) - set(expected))
        raise IntegrityError(f"Conjunto de logs distinto: faltan={missing} sobran={extra}")
    for name, digest in expected.items():
        if actual[name] != digest:
            raise IntegrityError(
                f"Log manipulado: {name} esperado={digest} obtenido={actual[name]}"
            )
