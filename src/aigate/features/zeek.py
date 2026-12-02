"""Lectura de logs Zeek.

Interpreta la cabecera ``#fields``/``#types`` de cada log, convierte ``unset`` a
``None`` y ``empty`` al valor vacío del tipo, y devuelve filas tipadas. No
decide qué aprende el modelo: eso es responsabilidad de ``features.schema``.
"""

from __future__ import annotations

import math
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SEPARATOR_KEY = "#separator"
FIELDS_KEY = "#fields"
TYPES_KEY = "#types"
EMPTY_KEY = "#empty_field"
UNSET_KEY = "#unset_field"
SET_SEPARATOR_KEY = "#set_separator"

DEFAULT_SEPARATOR = "\t"
DEFAULT_SET_SEPARATOR = ","
DEFAULT_EMPTY = "(empty)"
DEFAULT_UNSET = "-"


class ZeekLogError(ValueError):
    """Raised when a Zeek log is malformed or lacks a required field."""


@dataclass(frozen=True)
class ZeekLog:
    """A parsed Zeek log: the declared fields, their types and the rows."""

    path: Path
    fields: tuple[str, ...]
    types: tuple[str, ...]
    rows: tuple[dict[str, Any], ...]

    def __len__(self) -> int:
        return len(self.rows)

    def column(self, name: str) -> list[Any]:
        """Return one column by name."""
        if name not in self.fields:
            raise KeyError(f"{self.path}: el log no tiene el campo {name!r}")
        return [row[name] for row in self.rows]


SEPARATOR_ALIASES = {"\\x09": "\t", "\\x20": " ", "\\x2c": ","}


def _parse_header(lines: Iterator[str]) -> tuple[dict[str, str], list[tuple[int, str]]]:
    header: dict[str, str] = {}
    body: list[tuple[int, str]] = []
    for number, line in enumerate(lines, start=1):
        if not line.startswith("#"):
            body.append((number, line))
            continue
        if line.startswith("#separator"):
            declared = line.split(" ", 1)[1] if " " in line else DEFAULT_SEPARATOR
            header[SEPARATOR_KEY] = SEPARATOR_ALIASES.get(declared, declared)
            continue
        separator = header.get(SEPARATOR_KEY, DEFAULT_SEPARATOR)
        key, _, value = line.partition(separator)
        if key in (FIELDS_KEY, TYPES_KEY):
            header[key] = value
        elif key == SET_SEPARATOR_KEY:
            header[key] = value
        elif key == EMPTY_KEY:
            header[key] = value
        elif key == UNSET_KEY:
            header[key] = value
    return header, body


def _convert(value: str, type_name: str, separators: dict[str, str]) -> Any:
    if value == separators["unset"]:
        return None
    if value == separators["empty"]:
        base = kind(type_name)
        if base == "set":
            return ()
        if base == "string":
            return ""
        return None
    return _convert_kind(value, type_name, separators["set"])


def kind(type_name: str) -> str:
    """Return the base kind of a Zeek type (``set[string]`` → ``set``)."""
    if (type_name.startswith("set[") or type_name.startswith("vector[")) and type_name.endswith(
        "]"
    ):
        return "set"
    return type_name


def _convert_kind(value: str, type_name: str, set_separator: str) -> Any:
    base = kind(type_name)
    if base in ("time", "interval"):
        number = float(value)
        if not math.isfinite(number):
            raise ValueError(f"valor {base} no finito: {value!r}")
        return number
    if base == "double":
        return float(value)
    if base == "count":
        number = int(value)
        if number < 0:
            raise ValueError(f"count negativo: {value!r}")
        return number
    if base in ("int", "port"):
        return int(value)
    if base == "bool":
        if value not in ("T", "F"):
            raise ValueError(f"bool inválido: {value!r}")
        return value == "T"
    if base == "set":
        return tuple(value.split(set_separator)) if value else ()
    return value


def parse_log(path: str | Path) -> ZeekLog:
    """Parse a Zeek TSV log into typed rows.

    Raises:
        ZeekLogError: cabecera incompleta, nombres repetidos, número de columnas
            distinto del declarado o un valor incompatible con su tipo. El
            mensaje lleva fichero, línea y campo.
    """
    source = Path(path)
    with source.open(encoding="utf-8", errors="replace") as handle:
        header, body = _parse_header(line.rstrip("\n") for line in handle)

    if FIELDS_KEY not in header or TYPES_KEY not in header:
        raise ZeekLogError(f"{source}: faltan #fields o #types")

    field_separator = header.get(SEPARATOR_KEY, DEFAULT_SEPARATOR)
    fields = tuple(header[FIELDS_KEY].split(field_separator))
    types = tuple(header[TYPES_KEY].split(field_separator))
    if len(fields) != len(types):
        raise ZeekLogError(f"{source}: #fields y #types no coinciden")
    repeated = sorted({name for name in fields if fields.count(name) > 1})
    if repeated or "" in fields:
        raise ZeekLogError(f"{source}: nombres de campo repetidos o vacíos: {repeated}")
    separators = {
        "set": header.get(SET_SEPARATOR_KEY, DEFAULT_SET_SEPARATOR),
        "empty": header.get(EMPTY_KEY, DEFAULT_EMPTY),
        "unset": header.get(UNSET_KEY, DEFAULT_UNSET),
    }

    rows = []
    for number, line in body:
        if not line.strip():
            continue
        values = line.split(field_separator)
        if len(values) != len(fields):
            raise ZeekLogError(
                f"{source}:{number}: fila con {len(values)} columnas, esperadas {len(fields)}"
            )
        row = {}
        for name, raw, type_name in zip(fields, values, types, strict=True):
            try:
                row[name] = _convert(raw, type_name, separators)
            except ValueError as error:
                raise ZeekLogError(f"{source}:{number}: campo {name!r}: {error}") from error
        rows.append(row)

    return ZeekLog(path=source, fields=fields, types=types, rows=tuple(rows))


def require_fields(log: ZeekLog, required: Mapping[str, tuple[str, ...]]) -> None:
    """Fail unless ``log`` declares every required field with a compatible type.

    Un campo ausente de la cabecera es un error de formato; un valor ``unset``
    en una columna declarada es un dato y lo trata el consumidor.

    Raises:
        ZeekLogError: con la lista de campos ausentes o de tipo incompatible.
    """
    declared = dict(zip(log.fields, log.types, strict=True))
    missing = sorted(name for name in required if name not in declared)
    if missing:
        raise ZeekLogError(f"{log.path}: faltan campos imprescindibles {missing}")
    wrong = sorted(
        f"{name}:{declared[name]}"
        for name, kinds in required.items()
        if kind(declared[name]) not in kinds
    )
    if wrong:
        raise ZeekLogError(f"{log.path}: tipos incompatibles {wrong}")


def read_log(path: str | Path) -> ZeekLog:
    """Alias of :func:`parse_log` kept for readability at call sites."""
    return parse_log(path)


def read_log_or_empty(logdir: str | Path, name: str) -> ZeekLog:
    """Read ``logdir/name`` or return an empty log when Zeek did not write it.

    Un log ausente significa «no hubo eventos de ese tipo en la captura», no
    «procesamiento incompleto»: el segundo caso lo detecta la verificación de
    integridad, no este lector.
    """
    path = Path(logdir) / name
    if not path.is_file():
        return ZeekLog(path=path, fields=(), types=(), rows=())
    return parse_log(path)
