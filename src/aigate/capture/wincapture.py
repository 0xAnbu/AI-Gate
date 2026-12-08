"""Captura de tráfico en Windows: Pktmon → PCAP → Zeek.

Pktmon es la herramienta de captura que ya forma parte de Windows (``C:\\Windows\\System32\\
pktmon.exe``, desde Windows 10 1809). No se instala ni se carga ningún driver propio: se
usa el componente del sistema, y el ETL resultante se convierte a PCAP para que lo procese
Zeek, que es el mismo motor de logs que en Linux.

Cadena completa, con los flags reales que se ejecutan:

1. ``pktmon start --capture --pkt-size 0 -f <etl>`` — ``--pkt-size 0`` guarda el paquete
   completo (por defecto se trunca a 128 bytes y Zeek perdería el payload); ``-f`` es
   ``--file-name``. ``--capture`` es el modo por defecto en Windows 11 y se declara
   explícitamente para versiones anteriores.
2. ``pktmon stop`` — cierra la sesión y vuelca el ETL.
3. ``pktmon etl2pcap <etl> -o <pcap>`` — convierte el ETL. En Windows 11 el resultado es
   *pcapng*, y tanto Zeek como :mod:`aigate.capture.pcap2conn` lo leen: la ruta de respaldo
   sin Zeek funciona igual sobre la conversión de Pktmon.
4. ``zeek -C -r <pcap> local`` con ``cwd`` en el directorio de logs, igual que en Linux:
   ``-C`` ignora los checksums, que el offload de la tarjeta suele dejar mal calculados.

Los binarios se buscan con :func:`shutil.which` y su ausencia es un error explícito. Si
Zeek no está, :meth:`Capture.process` usa :mod:`aigate.capture.pcap2conn` para escribir un
``conn.log`` compatible. ``which``, ``run`` y el conversor son inyectables, de modo que la
lógica se puede probar en Linux sin Pktmon ni Zeek.
"""

from __future__ import annotations

import shutil
import subprocess
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Final

from aigate.capture import pcap2conn
from aigate.features.zeek import ZeekLogError, read_log_or_empty

#: Fichero ETL que se crea dentro del directorio de captura.
ETL_NAME: Final = "capture.etl"
PKTMON: Final = "pktmon"
ZEEK: Final = "zeek"

#: Ejecutor de un comando: por defecto :func:`subprocess.run` sin lanzar excepciones.
Runner = Callable[..., "subprocess.CompletedProcess[str]"]
#: Descubridor de binarios: por defecto :func:`shutil.which`.
Which = Callable[[str], str | None]

_PKTMON_HINT: Final = "Pktmon viene con Windows 10 1809+ (System32\\pktmon.exe)"
_ZEEK_HINT: Final = "se usa Zeek si está instalado; si no, el conversor pcap2conn"


class CaptureError(RuntimeError):
    """Pktmon o Zeek no están disponibles, o el comando falló."""


def _run(argv: Sequence[str], *, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    """Ejecuta ``argv`` capturando la salida y sin lanzar por código de salida."""
    return subprocess.run(
        list(argv),
        cwd=None if cwd is None else Path(cwd),
        capture_output=True,
        text=True,
        check=False,
    )


class Capture:
    """Ciclo de vida de una captura Pktmon y su procesado con Zeek.

    Una instancia admite una captura a la vez: :meth:`start` deja un ETL abierto y
    :meth:`stop` lo cierra. Los métodos son independientes del estado salvo esa regla, de
    modo que también se puede procesar un ETL o un PCAP capturado en otra ejecución.
    """

    def __init__(
        self,
        *,
        which: Which = shutil.which,
        run: Runner = _run,
        convert: Callable[..., Path] = pcap2conn.convert,
    ) -> None:
        self._which = which
        self._run = run
        self._convert = convert
        self._etl: Path | None = None

    def tools(self) -> dict[str, str | None]:
        """Ruta de cada binario, o ``None`` si no está en ``PATH``."""
        return {PKTMON: self._which(PKTMON), ZEEK: self._which(ZEEK)}

    def start(self, directory: str | Path, *, filter: Sequence[str] | None = None) -> Path:
        """Arranca la captura y devuelve el ETL que se está escribiendo.

        ``filter`` son argumentos adicionales de ``pktmon start`` (por ejemplo
        ``("--comp", "nics")`` o ``("--flags", "0x10")``). Los filtros de captura
        propiamente dichos se configuran antes con ``pktmon filter add``: ``start`` solo
        los aplica.

        Raises:
            CaptureError: ya hay una captura en curso, falta ``pktmon`` o el comando falló.
        """
        if self._etl is not None:
            raise CaptureError(f"ya hay una captura en curso: {self._etl}")
        pktmon = self._require(PKTMON, _PKTMON_HINT)
        target = Path(directory)
        target.mkdir(parents=True, exist_ok=True)
        etl = target / ETL_NAME
        argv = [pktmon, "start", "--capture", "--pkt-size", "0", "-f", str(etl)]
        argv.extend(filter or ())
        self._check(argv, what="pktmon start")
        self._etl = etl
        return etl

    def stop(self) -> Path:
        """Cierra la captura en curso y devuelve el ETL volcado.

        Raises:
            CaptureError: no hay captura en curso o ``pktmon stop`` falló.
        """
        etl = self._etl
        if etl is None:
            raise CaptureError("no hay ninguna captura en curso")
        pktmon = self._require(PKTMON, _PKTMON_HINT)
        try:
            self._check([pktmon, "stop"], what="pktmon stop")
        finally:
            self._etl = None
        return etl

    def to_pcap(self, etl: str | Path, pcap: str | Path) -> Path:
        """Convierte el ETL a PCAP y devuelve la ruta de destino.

        Raises:
            CaptureError: falta el ETL, falta ``pktmon`` o la conversión falló.
        """
        pktmon = self._require(PKTMON, _PKTMON_HINT)
        source = Path(etl)
        if not source.is_file():
            raise CaptureError(f"{source}: no existe el ETL")
        destination = Path(pcap)
        destination.parent.mkdir(parents=True, exist_ok=True)
        self._check(
            [pktmon, "etl2pcap", str(source), "-o", str(destination)], what="pktmon etl2pcap"
        )
        return destination

    def process(self, pcap: str | Path, logdir: str | Path) -> Path:
        """Escribe ``logdir/conn.log`` desde el PCAP y devuelve su ruta.

        Con Zeek instalado se ejecuta ``zeek -C -r <pcap> local`` dentro de ``logdir``,
        como en Linux. Sin Zeek, el ``conn.log`` lo escribe :mod:`pcap2conn`, que declara
        sus límites (sin disección de aplicación) y acepta tanto PCAP clásico como
        *pcapng*, que es lo que deja ``pktmon etl2pcap``.

        Raises:
            CaptureError: falta el PCAP, Zeek falló o no dejó ningún flujo.
        """
        source = Path(pcap)
        if not source.is_file():
            raise CaptureError(f"{source}: no existe el PCAP")
        directory = Path(logdir)
        directory.mkdir(parents=True, exist_ok=True)
        zeek = self._which(ZEEK)
        if zeek is None:
            return self._convert(source, directory)
        self._check(
            [zeek, "-C", "-r", str(source.resolve()), "local"],
            what="zeek",
            cwd=directory,
        )
        log = directory / "conn.log"
        try:
            parsed = read_log_or_empty(directory, "conn.log")
        except ZeekLogError as error:
            raise CaptureError(f"zeek: {error}") from error
        if not parsed.rows:
            raise CaptureError(f"{log}: Zeek no escribió ningún flujo")
        return log

    def _require(self, name: str, hint: str) -> str:
        path = self._which(name)
        if path is None:
            raise CaptureError(f"{name} no está en PATH: {hint}")
        return path

    def _check(self, argv: Sequence[str], *, what: str, cwd: Path | None = None) -> None:
        """Ejecuta y falla con el código y el ``stderr`` si el comando no termina bien."""
        try:
            completed = self._run(argv, cwd=cwd)
        except OSError as error:
            raise CaptureError(f"{what}: no se pudo ejecutar {argv[0]}: {error}") from error
        if completed.returncode != 0:
            detail = (completed.stderr or completed.stdout or "").strip()
            raise CaptureError(f"{what} falló ({completed.returncode}): {detail}")
