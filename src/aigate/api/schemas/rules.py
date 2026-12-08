"""Contrato de reglas y revisiones.

El cuerpo de una regla no se duplica aquí: su forma autoritativa la define el
dominio (``aigate.policy.rules``), y el esquema del editor se publica en
``GET /rules/schema``. Así no hay dos definiciones que se puedan separar.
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


class DraftOut(BaseModel):
    """Borrador vigente del almacén, tal como lo publica el dominio."""

    head: str | None = None
    base: str | None = None
    version: int
    rules: list[dict[str, Any]] = Field(default_factory=list)


class MutationOut(BaseModel):
    """Resultado de una mutación del borrador: nada surte efecto de red."""

    draft: DraftOut
    rule_id: str = ""


class SaveIn(BaseModel):
    message: str = Field(default="", max_length=200)
    expected_version: int | None = None


class SaveOut(BaseModel):
    revision: dict[str, Any]
    created: bool


class RestoreIn(BaseModel):
    message: str = Field(default="", max_length=200)
    expected_version: int | None = None


class EnabledIn(BaseModel):
    enabled: bool
    expected_version: int | None = None


class ImportIn(BaseModel):
    rules: list[dict[str, Any]]
    expected_version: int | None = None
    acknowledge_empty_selector: bool = False


class RevisionOut(BaseModel):
    revision: dict[str, Any]
