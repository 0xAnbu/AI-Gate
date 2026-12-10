"""Integración de la demo de extremo a extremo (``scripts/demo_walkthrough.py``).

Ejercita la cadena completa sobre una captura REAL hecha por el propio script:
``tcpdump`` en un namespace de usuario+red -> Zeek -> manifiesto v2 e inventario ->
once features -> eventos -> MONITOR/SIMULATE -> bandeja de la consola.

Los tests se saltan si el host no tiene las herramientas (``unshare``, ``tcpdump``,
``zeek``, ``editcap``, ``openssl``, ``curl``) o no admite namespaces de usuario: la
demo no se puede falsear, así que un host sin capacidad no debe dar un verde falso.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any

import pytest

from aigate.application.services import ConsoleConfig, available_sources
from aigate.capture.migrate import load_manifest_v2
from aigate.features import schema as feature_schema
from aigate.features.dataset import load_inventory
from aigate.policy import api
from aigate.policy.store import PolicyStore

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "demo_walkthrough.py"
REQUIRED_TOOLS = ("unshare", "tcpdump", "zeek", "editcap", "capinfos", "openssl", "curl")
RESULT_KEYS = {
    "ok",
    "events",
    "pcap",
    "pcap_sha256",
    "manifest",
    "sessions",
    "flows",
    "features",
    "ml",
    "out",
    "provenance",
}
ML_STATES = {"ok", "absent", "incompatible"}


def _missing() -> list[str]:
    missing = [name for name in REQUIRED_TOOLS if shutil.which(name) is None]
    try:
        max_user_ns = int(Path("/proc/sys/user/max_user_namespaces").read_text().strip())
    except OSError, ValueError:
        max_user_ns = 0
    if max_user_ns == 0:
        missing.append("namespaces de usuario (max_user_namespaces=0)")
    return missing


pytestmark = pytest.mark.skipif(
    bool(_missing()),
    reason=f"host sin requisitos de la demo de extremo a extremo: {', '.join(_missing())}",
)


def cli(*args: str) -> subprocess.CompletedProcess[str]:
    """Ejecuta la CLI de la demo con el intérprete del entorno de pruebas."""
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=600,
        check=False,
    )


def last_json(proc: subprocess.CompletedProcess[str]) -> dict[str, Any]:
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    assert len(lines) == 1, f"stdout debe ser UNA línea JSON, fue: {lines}"
    return json.loads(lines[0])


@pytest.fixture(scope="module")
def demo(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    """Prepara la demo una sola vez para todo el módulo."""
    out = tmp_path_factory.mktemp("e9-demo") / "demo"
    proc = cli("prepare", "--out", str(out))
    assert proc.returncode == 0, proc.stderr[-4000:]
    result = last_json(proc)
    state = json.loads((out / "state.json").read_text(encoding="utf-8"))
    return {"out": out, "result": result, "state": state, "proc": proc}


def test_prepare_emits_the_contract_line(demo: dict[str, Any]) -> None:
    """Exit 0 y una única línea JSON con las claves exactas del contrato de la demo."""
    result = demo["result"]
    assert set(result) == RESULT_KEYS
    assert result["ok"] is True
    assert result["provenance"] == "LAB_DEMO"
    assert result["ml"] in ML_STATES
    assert result["sessions"] == 1
    assert result["events"] == result["flows"] > 0
    assert result["features"] is True

    pcap = Path(result["pcap"])
    assert pcap.is_file()
    assert hashlib.sha256(pcap.read_bytes()).hexdigest() == result["pcap_sha256"]

    manifest_path = Path(result["manifest"])
    manifest = load_manifest_v2(manifest_path)
    assert manifest["session_id"] == "lab-demo-http-tls"
    assert manifest["label"] == "AUTOMATION_NON_AI"
    assert manifest["publishable"] is False
    assert manifest["pcap_sha256"] == result["pcap_sha256"]
    assert manifest["flow_provenance_counts"] == {"TOOL_LOCAL": result["flows"]}
    assert manifest["acceptance"]["valid"] is True


def test_capture_is_real_and_reaches_zeek(demo: dict[str, Any]) -> None:
    """El PCAP se lee con tcpdump y contiene el diálogo del laboratorio, no paquetes falsos."""
    out = demo["out"]
    pcap = out / "capture" / "session.pcap"
    read = subprocess.run(
        ["tcpdump", "-r", str(pcap), "-nn"], capture_output=True, text=True, check=True
    )
    packets = [line for line in read.stdout.splitlines() if line.strip()]
    assert len(packets) > 2
    assert any("10.203.9.2" in line and "10.203.9.1" in line for line in packets)

    pcapng = out / "capture" / "session.pcapng"
    assert pcapng.is_file(), "la conversión a PCAPNG debe quedar verificada y documentada"

    rows = load_inventory(out / "dataset_sessions.tsv")
    assert [row["session_id"] for row in rows] == ["lab-demo-http-tls"]
    assert rows[0]["label"] == "AUTOMATION_NON_AI"
    assert int(rows[0]["conn"]) == demo["result"]["flows"]
    assert int(rows[0]["tls"]) >= 1 and int(rows[0]["http"]) >= 1

    logdir = out / "processed" / "lab-demo-http-tls" / "zeek"
    assert (logdir / "conn.log").is_file()
    assert (logdir / "ssl.log").is_file()
    assert (logdir / "http.log").is_file()


def test_events_are_historical_with_features_and_drive_policy(demo: dict[str, Any]) -> None:
    """Eventos desde fichero: ámbito histórico, once features y MONITOR/SIMULATE reales."""
    out = demo["out"]
    events_path = out / demo["state"]["events"]
    events = api.load_source(events_path=events_path)
    assert len(events) == demo["result"]["events"]
    for event in events:
        assert event.scope.provenance == "historical"
        assert event.scope.agent == "lab-demo"
        assert event.direction == "outbound"
        assert event.category == "TOOL_LOCAL"
        assert tuple(sorted(event.features or {})) == tuple(sorted(feature_schema.MODEL_FEATURES))
    assert {event.sni or event.http_host for event in events} == {
        "demo-api.lab.invalid",
        "demo-blocked.lab.invalid",
    }

    store = PolicyStore(out / demo["state"]["policy"])
    monitor = api.run_monitor(store, "head", events)
    assert monitor["events"] == len(events)
    assert monitor["actions"].get("ALLOW") and monitor["actions"].get("BLOCK")
    assert {source.split(":", 1)[0] for source in monitor["sources"]} == {"file"}

    simulate = api.run_simulate(store, "r0001", "head", events)
    assert simulate["totals"]["action_changed"] == 1
    assert simulate["transitions"] == {"ALLOW→BLOCK": 1}


def test_console_lists_the_published_events(demo: dict[str, Any]) -> None:
    """La consola lista los eventos por su mecanismo real (bandeja de subidas)."""
    config = ConsoleConfig.from_env()
    published = config.uploads_dir / demo["state"]["console_upload"]
    assert published.is_file()
    assert published.read_bytes() == (demo["out"] / demo["state"]["events"]).read_bytes()
    listed = {source.id for source in available_sources(config)}
    assert f"upload:{published.name}" in listed


def test_prepare_is_idempotent_and_clean_removes_only_ours(demo: dict[str, Any]) -> None:
    """Segunda ejecución sin recapturar, sin duplicados y ``clean`` solo con lo propio."""
    out = demo["out"]
    before = sorted(path.relative_to(out) for path in out.rglob("*"))
    pcap_sha = demo["result"]["pcap_sha256"]

    again = cli("prepare", "--out", str(out))
    assert again.returncode == 0, again.stderr[-4000:]
    result = last_json(again)
    assert result == demo["result"], "la segunda ejecución debe reutilizar la demo"
    assert sorted(path.relative_to(out) for path in out.rglob("*")) == before
    assert sorted(path.name for path in out.parent.iterdir() if path.name.startswith(".")) == []
    assert hashlib.sha256((out / "capture" / "session.pcap").read_bytes()).hexdigest() == pcap_sha

    config = ConsoleConfig.from_env()
    config.uploads_dir.mkdir(parents=True, exist_ok=True)
    sentinel = config.uploads_dir / f"{uuid.uuid4().hex[:16]}.json"
    sentinel.write_text('{"events": []}\n', encoding="utf-8")
    published = config.uploads_dir / demo["state"]["console_upload"]
    try:
        cleaned = cli("clean", "--out", str(out))
        assert cleaned.returncode == 0, cleaned.stderr[-2000:]
        assert json.loads(cleaned.stdout.strip())["ok"] is True
        assert not out.exists()
        assert not published.exists(), "clean debe retirar su propia copia de la consola"
        assert sentinel.exists(), "clean no puede tocar ficheros de otros"
    finally:
        sentinel.unlink(missing_ok=True)
