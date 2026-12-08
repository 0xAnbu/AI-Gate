"""Casos de uso de fuentes y tráfico ejercitados sin la interfaz.

Prueban la capa de aplicación directamente: si estos servicios dependieran de Streamlit (o de
``aigate.dashboard``) no se podrían ejecutar aquí. La paridad de comportamiento observable la
fijan además ``test_dashboard_services.py`` y las pruebas AppTest de la consola.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys
from pathlib import Path

import pytest

from aigate.application.config import ConsoleConfig, ConsoleError
from aigate.application.services import sources, traffic
from aigate.application.services.revisions import ref_identity
from aigate.policy.store import PolicyStore

ROOT = Path(__file__).resolve().parents[2]
LAB = sources.Source("fixture", "events-lab-e7.json", "lab")


@pytest.fixture
def cfg(tmp_path) -> ConsoleConfig:
    return ConsoleConfig(
        root=ROOT,
        store_dir=tmp_path / "policy",
        console_dir=tmp_path / "console",
        run_dir=tmp_path / "run",
    )


@pytest.fixture
def store(cfg) -> PolicyStore:
    from aigate.enforcement import demo

    store = PolicyStore(cfg.store_dir)
    store.init()
    store.save_rules(demo.revision_rules(demo.LabConfig())["nominal"], "lab", expected_head=None)
    return store


def test_sources_are_enumerated_by_the_server_and_revalidated_on_load(cfg) -> None:
    listed = {s.id: s for s in sources.available_sources(cfg)}
    assert LAB.id in listed
    for forged in ("../policy/events-lab-e7.json", "events-no-existe.json"):
        with pytest.raises(ConsoleError):
            traffic.load_traffic(cfg, sources.Source("fixture", forged, "x"))
    with pytest.raises(ConsoleError):
        traffic.load_traffic(cfg, sources.Source("replay", "../processed", "x"))


def test_upload_is_named_by_content_and_rejects_anything_that_is_not_events(cfg) -> None:
    with pytest.raises(ConsoleError):
        sources.store_upload(cfg, "model.joblib", b"\x80\x04")
    with pytest.raises(ConsoleError):
        sources.store_upload(cfg, "bad.json", b'[{"event_id": "x", "orig_h": "no-ip"}]')
    data = (ROOT / "fixtures" / "policy" / "events-lab-e7.json").read_bytes()
    source = sources.store_upload(cfg, "../../../tmp/nombre.json", data)
    assert source.kind == "upload"
    # El nombre sale del contenido, no del que envía el cliente.
    assert source.key == f"{hashlib.sha256(data).hexdigest()[:16]}.json"
    assert (cfg.uploads_dir / source.key).read_bytes() == data


def test_monitor_loads_the_source_and_keys_the_result_by_identity(cfg, store) -> None:
    loaded = traffic.load_traffic(cfg, LAB)
    result = traffic.monitor(store, "head", loaded, None)
    assert result["events"] > 0 and result["decisions"]
    assert result["key"] == {
        "source": loaded.fingerprint,
        "ref": ref_identity(store, "head"),
    }
    assert sum(result["actions"].values()) == result["events"]
    counted = traffic.category_counts(result["decisions"])
    assert sum(counted.values()) == len(result["decisions"])


def test_filters_and_replay_are_pure_functions_over_decisions(cfg, store) -> None:
    decisions = traffic.monitor(store, "head", traffic.load_traffic(cfg, LAB), None)["decisions"]
    blocked = traffic.filter_decisions(decisions, {"action": ["BLOCK"]})
    assert blocked and {d["action"] for d in blocked} == {"BLOCK"}
    assert traffic.facet_options(decisions)["rule"] == [
        "bl-lab-host",
        "por defecto",
        "wl-lab-allowed",
    ]
    assert traffic.replay_frame(decisions, 0.0)["done"] is False
    assert traffic.replay_frame(decisions, 1e9)["done"] is True
    assert traffic.replay_position(None, 2.0, 5.0) == 2.0


def test_the_use_cases_do_not_pull_the_interface_in() -> None:
    """Importar la capa de aplicación no carga Streamlit ni la consola."""
    code = (
        "import sys;"
        "import aigate.application.services.traffic, aigate.application.services.sources;"
        "print(sorted(m for m in sys.modules if m.split('.')[0] in {'streamlit', 'aigate'} "
        "and m.startswith(('streamlit', 'aigate.dashboard', 'aigate.api'))))"
    )
    out = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, cwd=ROOT, check=True
    )
    assert out.stdout.strip() == "[]", out.stdout
