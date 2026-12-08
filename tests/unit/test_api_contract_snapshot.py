"""Instantánea del contrato: la aplicación y el fichero versionado no pueden divergir.

El esquema OpenAPI es la fuente de verdad de la API (rutas, cuerpos, estados, campos
obligatorios). Esta prueba es el *gate* de contrato: si alguien cambia un esquema y no
regenera ``src/aigate/api/openapi-v1.json``, falla y muestra el diff. La comprobación es
stdlib + paquete, sin Node y sin red, y se puede repetir a mano::

    .venv/bin/python -m aigate.api.contract
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aigate.api import contract

ROOT = Path(__file__).resolve().parents[2]


def test_the_snapshot_describes_the_application() -> None:
    """Gate: cualquier cambio de contrato sin regenerar la instantánea falla aquí."""
    expected = contract.read_snapshot()
    actual = contract.render(contract.build_schema())

    assert actual == expected, contract.drift(expected, actual)


def test_the_checker_exits_zero_on_the_committed_snapshot() -> None:
    assert contract.check() == 0


def test_the_checker_reports_drift_with_a_readable_summary(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """La deriva se explica: qué ruta se va, cuál cambia y cómo regenerar."""
    schema = contract.build_schema()
    tampered = json.loads(json.dumps(schema))
    del tampered["paths"]["/api/v1/simulation"]
    tampered["paths"]["/api/v1/rules"]["post"]["responses"]["207"] = {"description": "nueva"}
    snapshot = tmp_path / contract.SNAPSHOT_NAME
    snapshot.write_text(contract.render(schema), encoding="utf-8")

    assert contract.check(snapshot, tampered) == 1

    stderr = capsys.readouterr().err
    assert "deriva de contrato" in stderr
    assert "- ruta /api/v1/simulation" in stderr
    assert "~ ruta /api/v1/rules" in stderr
    assert contract.SNAPSHOT_NAME in stderr
    assert "--update" in stderr


def test_the_documented_command_runs_as_a_plain_script() -> None:
    """El comando del docstring es el gate real: sin Node, sin dependencias extra."""
    environment = {**os.environ, "PYTHONPATH": str(ROOT / "src")}

    result = subprocess.run(
        [sys.executable, "-m", "aigate.api.contract"],
        cwd=ROOT,
        env=environment,
        capture_output=True,
        text=True,
        timeout=180,
    )

    assert result.returncode == 0, result.stderr
    assert "contrato al día" in result.stdout


def test_the_served_contract_is_the_snapshot_but_for_the_declared_version(
    api_client: TestClient,
) -> None:
    """Lo que publica ``/api/v1/openapi.json`` es la instantánea, no una variante.

    Lo único que cambia entre instalaciones es la versión que declara el proceso
    (``ApiSettings.version``), que no es parte del inventario del contrato.
    """
    served = api_client.get("/api/v1/openapi.json").json()
    snapshot = json.loads(contract.read_snapshot())
    served["info"]["version"] = snapshot["info"]["version"]

    assert served == snapshot


def test_the_snapshot_is_versioned_and_relative() -> None:
    """El contrato publicado no contiene rutas fuera del prefijo versionado."""
    snapshot = json.loads(contract.read_snapshot())
    paths = set(snapshot["paths"])

    assert paths, "el contrato no puede quedarse sin rutas"
    assert all(path.startswith("/api/v1/") for path in paths), sorted(paths)
    assert not any(path.startswith("/api/v1/frontend") for path in paths)
