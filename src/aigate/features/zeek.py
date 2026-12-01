"""Lectura de logs Zeek.

Interpreta la cabecera ``#fields``/``#types`` de cada log, convierte ``unset`` a
``None`` y ``empty`` al valor vacío del tipo, y devuelve filas tipadas. No
decide qué aprende el modelo: eso es responsabilidad de ``features.schema``.
"""

from __future__ import annotations

from collections.abc import Iterator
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


def _parse_header(lines: Iterator[str]) -> tuple[dict[str, str], list[str]]:
    header: dict[str, str] = {}
    body: list[str] = []
    for line in lines:
        if not line.startswith("#"):
            body.append(line)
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
    """Return the base kind of a Zeek type (``set[string]`` → ``string``)."""
    if type_name.startswith("set[") and type_name.endswith("]"):
        return "set"
    return type_name


def _convert_kind(value: str, type_name: str, set_separator: str) -> Any:
    base = kind(type_name)
    if base == "time":
        return float(value)
    if base == "interval":
        return float(value)
    if base in ("count", "int", "port"):
        return int(value)
    if base == "bool":
        return value in ("T", "true", "1")
    if base == "set":
        return tuple(value.split(set_separator)) if value else ()
    return value


def parse_log(path: str | Path) -> ZeekLog:
    """Parse a Zeek TSV log into typed rows."""
    source = Path(path)
    with source.open(encoding="utf-8", errors="replace") as handle:
        header, body = _parse_header(line.rstrip("\n") for line in handle)

    if FIELDS_KEY not in header or TYPES_KEY not in header:
        raise ValueError(f"{source}: faltan #fields o #types")

    fields = tuple(header[FIELDS_KEY].split(header.get(SEPARATOR_KEY, DEFAULT_SEPARATOR)))
    types = tuple(header[TYPES_KEY].split(header.get(SEPARATOR_KEY, DEFAULT_SEPARATOR)))
    if len(fields) != len(types):
        raise ValueError(f"{source}: #fields y #types no coinciden")
    separators = {
        "set": header.get(SET_SEPARATOR_KEY, DEFAULT_SET_SEPARATOR),
        "empty": header.get(EMPTY_KEY, DEFAULT_EMPTY),
        "unset": header.get(UNSET_KEY, DEFAULT_UNSET),
    }
    field_separator = header.get(SEPARATOR_KEY, DEFAULT_SEPARATOR)

    rows = []
    for line in body:
        if not line.strip():
            continue
        values = line.split(field_separator)
        if len(values) != len(fields):
            raise ValueError(f"{source}: fila con {len(values)} columnas, esperadas {len(fields)}")
        rows.append(
            {
                name: _convert(raw, type_name, separators)
                for name, raw, type_name in zip(fields, values, types, strict=True)
            }
        )

    return ZeekLog(path=source, fields=fields, types=types, rows=tuple(rows))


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
