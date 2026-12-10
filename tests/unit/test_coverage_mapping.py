"""El mapa de cobertura tiene que cubrir **cada** módulo de prueba del baseline.

``docs/refactor/TEST_COVERAGE_MAPPING.md`` §13 es la correspondencia oficial entre los 40 módulos
de prueba del SHA congelado ``1f8e06b`` (452 funciones ``test_*``) y su sustituto real en este
árbol. Este test es el control de que el mapa no envejece: falla si un módulo original desaparece
del documento, si un sustituto declarado no existe en disco o si una fila no declara estado.

La lista de módulos originales es el inventario **inmutable** del baseline: está fijada aquí a
propósito, porque el baseline no se puede leer desde CI (no se clona el repo congelado).
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs" / "refactor" / "TEST_COVERAGE_MAPPING.md"
SECTION = "## 13. Correspondencia módulo original → sustituto (T15)"

#: Inventario congelado del baseline ``1f8e06b``: módulo → funciones ``test_*`` de nivel de módulo.
BASELINE: dict[str, int] = {
    "tests/integration/test_e9_demo.py": 5,
    "tests/unit/test_alignment.py": 2,
    "tests/unit/test_backfill.py": 10,
    "tests/unit/test_capture_windows.py": 43,
    "tests/unit/test_dashboard_execution.py": 9,
    "tests/unit/test_dashboard_operations.py": 8,
    "tests/unit/test_dashboard_services.py": 12,
    "tests/unit/test_dashboard_tour.py": 12,
    "tests/unit/test_dashboard_ui.py": 3,
    "tests/unit/test_dashboard_userns.py": 2,
    "tests/unit/test_dataset_features.py": 18,
    "tests/unit/test_direction.py": 4,
    "tests/unit/test_enforcement_contract.py": 19,
    "tests/unit/test_enforcement_engine.py": 7,
    "tests/unit/test_enforcement_nft.py": 7,
    "tests/unit/test_enforcement_userns.py": 4,
    "tests/unit/test_enforcement_wfp.py": 17,
    "tests/unit/test_enforcement_winhelper.py": 26,
    "tests/unit/test_execution_identity.py": 15,
    "tests/unit/test_execution_windows.py": 24,
    "tests/unit/test_export.py": 11,
    "tests/unit/test_export_paths.py": 11,
    "tests/unit/test_fixture_server.py": 3,
    "tests/unit/test_infrastructure.py": 10,
    "tests/unit/test_integrity.py": 6,
    "tests/unit/test_inventory.py": 7,
    "tests/unit/test_manifest.py": 12,
    "tests/unit/test_manifest_v2.py": 9,
    "tests/unit/test_model_evaluation.py": 12,
    "tests/unit/test_model_inference.py": 10,
    "tests/unit/test_model_links_providers.py": 5,
    "tests/unit/test_platform_windows.py": 18,
    "tests/unit/test_policy_engine.py": 23,
    "tests/unit/test_policy_ml_events.py": 8,
    "tests/unit/test_policy_store.py": 9,
    "tests/unit/test_provenance.py": 12,
    "tests/unit/test_quality.py": 4,
    "tests/unit/test_routes.py": 9,
    "tests/unit/test_windows.py": 14,
    "tests/unit/test_zeek_parser.py": 12,
}

STATUSES = {"EQUIVALENT", "PARTIAL", "LOST"}

#: Rutas de sustituto que no son módulos de prueba pero sí evidencia ejecutable.
SUBSTITUTE_ROOTS = ("tests/", "frontend/tests/", "frontend/src/", "frontend/e2e/")

#: Módulos renombrados después del baseline: ruta declarada en el mapa histórico → ruta actual.
RENAMED = {
    "tests/integration/test_e9_demo.py": "tests/integration/test_demo_walkthrough.py",
}


def _section_lines() -> list[str]:
    lines = DOCUMENT.read_text(encoding="utf-8").splitlines()
    start = next((index for index, line in enumerate(lines) if line.startswith(SECTION)), None)
    assert start is not None, f"falta la sección «{SECTION}» en {DOCUMENT.relative_to(ROOT)}"
    end = next(
        (index for index in range(start + 1, len(lines)) if lines[index].startswith("## ")),
        len(lines),
    )
    return lines[start:end]


def _rows() -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    for line in _section_lines():
        if not line.startswith("| `tests/"):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        assert len(cells) == 5, f"fila con {len(cells)} columnas: {line}"
        rows.append(
            {
                "module": cells[0].strip("`"),
                "functions": cells[1],
                "substitutes": cells[2],
                "status": cells[3],
                "justification": cells[4],
            }
        )
    return rows


def test_map_lists_every_original_module() -> None:
    mapping = {row["module"]: row for row in _rows()}
    missing = sorted(set(BASELINE) - set(mapping))
    assert missing == [], f"módulos originales sin fila en el mapa: {missing}"
    extra = sorted(set(mapping) - set(BASELINE))
    assert extra == [], f"filas que no corresponden a ningún módulo original: {extra}"


def test_every_row_declares_its_function_count() -> None:
    mismatched = {
        row["module"]: (row["functions"], BASELINE[row["module"]])
        for row in _rows()
        if row["functions"] != str(BASELINE[row["module"]])
    }
    assert mismatched == {}, f"recuento de funciones distinto del baseline: {mismatched}"


def test_every_row_declares_a_valid_status() -> None:
    invalid = {row["module"]: row["status"] for row in _rows() if row["status"] not in STATUSES}
    assert invalid == {}, f"estados no admitidos: {invalid}"


@pytest.mark.parametrize("row", _rows(), ids=lambda row: row["module"])
def test_declared_substitutes_exist(row: dict[str, str]) -> None:
    paths = re.findall(r"`([^`]+)`", row["substitutes"])
    assert paths != [], f"{row['module']} no declara ningún sustituto"
    for relative in paths:
        assert relative.startswith(SUBSTITUTE_ROOTS), f"sustituto fuera de las raíces: {relative}"
        current = RENAMED.get(relative, relative)
        assert (ROOT / current).exists(), f"el sustituto declarado no existe: {relative}"


@pytest.mark.parametrize("row", _rows(), ids=lambda row: row["module"])
def test_partial_and_lost_rows_are_justified(row: dict[str, str]) -> None:
    if row["status"] == "EQUIVALENT":
        return
    reason = row["justification"]
    assert len(reason) >= 60, (
        f"{row['module']} ({row['status']}) no justifica la pérdida: {reason!r}"
    )
    assert reason != "-", f"{row['module']} declara «-» como justificación"
