"""Presentación al operador: pasos, tabla de estado y resumen final.

Una sola forma por idea: las operaciones muestran pasos (`[OK] …`) mientras trabajan y terminan con
un resumen corto; `status` y `verify` muestran una tabla con estado y el dato que lo justifica. El
detalle técnico no se vuelca: queda en el registro de la operación.
"""

from __future__ import annotations

import sys
from dataclasses import dataclass, field
from typing import TextIO

from . import paths

#: Estados admitidos en las tablas (vocabulario cerrado, sin sinónimos nuevos).
STATUSES = (
    "RUNNING",
    "STOPPED",
    "ACTIVE",
    "OK",
    "WARNING",
    "DEGRADED",
    "ERROR",
    "UNSUPPORTED",
    "NOT_APPLICABLE",
    "NONE",
    "CONSISTENT",
    "LAB_ONLY",
    "INTERNET",
)


@dataclass(frozen=True)
class Row:
    component: str
    state: str
    detail: str = ""


@dataclass
class Reporter:
    """Pasos de una operación y su resumen final.

    ``stream`` se resuelve al usarlo, no al importar el módulo: el destino es la salida estándar
    del proceso que ejecuta el comando (y así se puede redirigir o capturar).
    """

    title: str
    stream: TextIO | None = None
    failures: list[str] = field(default_factory=list)

    def _out(self) -> TextIO:
        return self.stream or sys.stdout

    def start(self) -> None:
        print(f"{paths.PRODUCT} · {self.title}", file=self._out(), flush=True)

    def ok(self, label: str, detail: str = "") -> None:
        self._line("OK", label, detail)

    def warn(self, label: str, detail: str = "") -> None:
        self._line("AVISO", label, detail)

    def skip(self, label: str, detail: str = "") -> None:
        self._line("--", label, detail)

    def fail(self, label: str, detail: str = "") -> None:
        self.failures.append(label)
        self._line("FALLO", label, detail)

    def _line(self, status: str, label: str, detail: str) -> None:
        body = f"[{status}] {label}"
        if detail:
            body += f": {detail}"
        print(body, file=self._out(), flush=True)

    def summary(self, lines: list[str]) -> None:
        print(file=self._out())
        for line in lines:
            print(line, file=self._out())
        self._out().flush()


def table(rows: list[Row], *, stream: TextIO | None = None) -> None:
    """Tabla de tres columnas alineada, con los estados del vocabulario cerrado."""
    output = stream or sys.stdout
    for row in rows:
        if row.state not in STATUSES:
            raise ValueError(f"estado no admitido en la tabla: {row.state}")
    headers = ("Componente", "Estado", "Información")
    widths = [
        max([len(headers[0]), *(len(row.component) for row in rows)]),
        max([len(headers[1]), *(len(row.state) for row in rows)]),
        max([len(headers[2]), *(len(row.detail) for row in rows)]),
    ]
    separator = "  "
    print(
        separator.join(header.ljust(width) for header, width in zip(headers, widths, strict=True)),
        file=output,
    )
    print(separator.join("-" * width for width in widths), file=output)
    for row in rows:
        cells = (row.component, row.state, row.detail)
        print(
            separator.join(cell.ljust(width) for cell, width in zip(cells, widths, strict=True)),
            file=output,
        )
    output.flush()
