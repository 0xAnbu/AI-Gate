"""Tutoriales (E10): coherencia de la configuración, cobertura y montaje en la consola.

Estas pruebas no sustituyen a la verificación en navegador (`scripts/tour_browser_check.py`):
comprueban lo que puede romperse al **editar contenido** (ids, selectores, cobertura) y que la
consola sigue arrancando con el motor montado.
"""

from __future__ import annotations

from pathlib import Path

import pytest
import streamlit as st
from streamlit.testing.v1 import AppTest

from aigate.dashboard import tour, tour_content

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "src" / "aigate" / "dashboard" / "app.py"


def test_configuration_has_no_problems() -> None:
    assert tour.problems() == []


def test_all_inventory_items_are_covered() -> None:
    covered: dict[str, list[str]] = {item["id"]: [] for item in tour_content.INVENTORY}
    for item in tour_content.TOURS:
        for step in item["steps"]:
            for covered_id in step["covers"]:
                covered[covered_id].append(step["id"])
    missing = [item for item, steps in covered.items() if not steps]
    assert missing == [], f"funcionalidades sin tutorial: {missing}"
    assert len(covered) >= 80, "el inventario debe cubrir la consola completa"


def test_there_are_three_levels_and_every_section_has_a_tour() -> None:
    levels = {item["level"] for item in tour_content.TOURS}
    assert levels == {1, 2, 3}
    section_views = {item["view"] for item in tour_content.TOURS if item["level"] == 2}
    assert section_views == set(tour_content.VIEWS), "cada vista necesita su tutorial de sección"
    assert any(item["level"] == 3 for item in tour_content.TOURS)


def test_no_tutorial_is_a_monolith() -> None:
    longest = max(len(item["steps"]) for item in tour_content.TOURS)
    assert longest <= tour.MAX_STEPS


def test_step_ids_are_unique_and_stable() -> None:
    ids = [step["id"] for item in tour_content.TOURS for step in item["steps"]]
    assert len(ids) == len(set(ids))
    assert all(part.islower() or part.isdigit() or part in "-" for part in "".join(ids))


def test_prepare_and_cleanup_only_use_safe_selectors() -> None:
    for item in tour_content.TOURS:
        for step in item["steps"]:
            for selector in (step["prepare"] or []) + (step["cleanup"] or []):
                assert selector in tour_content.SAFE_CLICKS, f"{step['id']}: {selector}"
    forbidden = ("apply", "rollback", "cleanup", "delete", "confirm", "vf_run", "go_", "resolve_")
    for selector in tour_content.SAFE_CLICKS:
        assert not any(word in selector for word in forbidden), selector


def test_configuration_published_to_the_browser_is_serialisable() -> None:
    import json

    payload = tour.config()
    text = json.dumps(payload, ensure_ascii=False)
    assert "</script" not in text.lower()
    assert payload["storageKey"] == tour_content.STORAGE_KEY
    assert payload["introTour"] == tour_content.INTRO_TOUR
    html = tour.build_html(payload)
    assert html.startswith("<script>")
    assert html.count("<script>") == 1, "un único bloque evita que el saneado descarte la config"


def test_validation_catches_a_missing_cover(monkeypatch) -> None:
    """El validador no es decorativo: al quitar una cobertura, lo dice."""
    tours = [dict(item) for item in tour_content.TOURS]
    tours[0] = dict(tours[0])
    tours[0]["steps"] = [dict(step) for step in tours[0]["steps"]]
    tours[0]["steps"][1] = dict(tours[0]["steps"][1])
    tours[0]["steps"][1]["covers"] = []
    monkeypatch.setattr(tour_content, "TOURS", tours)
    assert any("sin cubrir" in problem for problem in tour.problems())


def test_validation_rejects_an_unsafe_click(monkeypatch) -> None:
    tours = [dict(item) for item in tour_content.TOURS]
    tours[0] = dict(tours[0])
    tours[0]["steps"] = [dict(step) for step in tours[0]["steps"]]
    tours[0]["steps"][0] = dict(tours[0]["steps"][0])
    tours[0]["steps"][0]["prepare"] = ["[class*='st-key-ap_cleanup'] button"]
    monkeypatch.setattr(tour_content, "TOURS", tours)
    assert any("no declarado seguro" in problem for problem in tour.problems())


def test_console_renders_with_the_tour_engine(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("AIGATE_POLICY_STORE", str(tmp_path / "policy"))
    monkeypatch.setenv("AIGATE_CONSOLE_DIR", str(tmp_path / "console"))
    monkeypatch.setenv("AIGATE_LAB_RUN_DIR", str(tmp_path / "run"))
    st.cache_resource.clear()
    at = AppTest.from_file(str(APP), default_timeout=90).run()
    assert not at.exception
    body = " ".join(h.proto.body for h in at.html)
    assert "FLUJOS OBSERVADOS" in body  # la vista sigue funcionando
    iframes = at.get("iframe")
    assert iframes, "el motor debe montarse en un iframe oculto"
    assert "window.__aigateTourConfig" in str(iframes[0].proto.srcdoc)


def test_coverage_document_is_up_to_date() -> None:
    """`docs/TOUR_COVERAGE.md` se genera con `scripts/tour_matrix.py`: no puede quedarse atrás."""
    import subprocess
    import sys

    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "tour_matrix.py"), "--check"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr


@pytest.mark.parametrize("level", [1, 2, 3])
def test_every_tour_declares_section_and_summary(level: int) -> None:
    for item in tour_content.TOURS:
        if item["level"] != level:
            continue
        assert item["title"] and item["summary"]
        for step in item["steps"]:
            assert step["section"] or item["section"]
