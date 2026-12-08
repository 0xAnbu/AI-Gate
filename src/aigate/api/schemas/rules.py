"""Contrato de reglas y revisiones.

El cuerpo de una regla no se duplica aquí: su forma autoritativa la define el
dominio (``aigate.policy.rules``) y el esquema del editor se publica en
``GET /rules/schema``. Así no hay dos definiciones que se puedan separar.

``expected_head`` no tiene valor por defecto a propósito: guardar o restaurar
exige declarar la revisión vigente que el operador vio (``null`` si no había
ninguna). Un cliente que lo omita recibe un error de contrato en vez de escribir
a ciegas sobre lo que publicó otro.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class IssueOut(BaseModel):
    """Problema localizado en un campo concreto."""

    rule_id: str | None = None
    field: str
    code: str
    message: str
    related: list[str] = Field(default_factory=list)


class ValidationOut(BaseModel):
    ok: bool
    errors: list[IssueOut] = Field(default_factory=list)
    warnings: list[IssueOut] = Field(default_factory=list)
    rules: list[dict[str, Any]] = Field(default_factory=list)


class DraftOut(BaseModel):
    """Borrador vigente del almacén, tal como lo publica el dominio.

    ``head`` es la revisión vigente: es el valor que el cliente debe enviar como
    ``expected_head`` al guardar.
    """

    head: str | None = None
    base: str | None = None
    version: int
    rules: list[dict[str, Any]] = Field(default_factory=list)


class MutationOut(BaseModel):
    """Resultado de una mutación del borrador: nada surte efecto de red."""

    draft: DraftOut
    rule_id: str = ""


class _HeadBound(BaseModel):
    """Cuerpo que declara la revisión vigente que el operador vio."""

    expected_head: str | None = Field(default=None, max_length=32)
    expected_version: int | None = Field(default=None, ge=0)


class SaveIn(_HeadBound):
    message: str = Field(default="", max_length=200)


class RestoreIn(_HeadBound):
    message: str = Field(default="", max_length=200)


class SaveOut(BaseModel):
    """Revisión publicada. ``created`` falso significa que el borrador ya era esa revisión."""

    revision: dict[str, Any]
    created: bool


class EnabledIn(BaseModel):
    enabled: bool
    expected_version: int | None = Field(default=None, ge=0)


class ImportIn(BaseModel):
    rules: list[dict[str, Any]]
    expected_version: int | None = Field(default=None, ge=0)
    acknowledge_empty_selector: bool = False


class RevisionOut(BaseModel):
    revision: dict[str, Any]
