"""Contrato del motor de enforcement: selección por plataforma y semántica compartida.

Lo que se prueba aquí no depende del kernel: la elección de motor, la forma de la evidencia
del ámbito y las dos reglas que el núcleo del helper da por ciertas al comparar el estado
observado con el plan (sin revisión efectiva, la tabla debe estar ausente; con revisión, la
verificación es la del motor).
"""

from __future__ import annotations

import json
import os

import pytest

from aigate import platform
from aigate.enforcement import engine, nft
from aigate.enforcement.engine_nft import NftEngine


def config(tmp_path) -> dict:
    """Configuración del lado privilegiado de Linux (``authorized_uid`` y rutas de ``/proc``)."""
    return {
        "format": 1,
        "authorized_uid": platform.current_uid(),
        "state_dir": str(tmp_path / "state"),
        "host_netns_path": "/proc/self/ns/mnt",
        "nft_path": "/nonexistent/nft",
        "agents": {
            "lab-agent": {
                "netns_path": "/proc/self/ns/net",
                "perimeter_iface": "veth-n-e7",
                "uid": platform.current_uid(),
            }
        },
    }


def test_select_uses_the_platform_engine(tmp_path) -> None:
    if platform.WINDOWS:  # pragma: no cover - cubierto por test_select_picks_the_windows_engine
        pytest.skip("en Windows el motor es WFP: ver test_select_picks_the_windows_engine")
    chosen = engine.select(config(tmp_path))
    assert isinstance(chosen, NftEngine) and chosen.backend == "nftables"
    kinds = platform.capabilities()
    assert "enforcement" in kinds


def test_describe_identifies_backend_and_scope(tmp_path) -> None:
    described = NftEngine("/nonexistent/nft").describe()
    assert described["backend"] == "nftables"
    assert described["table"] == f"{nft.TABLE_FAMILY} {nft.TABLE_NAME}"


def test_verify_without_effective_revision_demands_absence(tmp_path) -> None:
    nft_engine = NftEngine("/nonexistent/nft")
    assert nft_engine.verify(nft.ABSENT, [], config(tmp_path)["agents"]["lab-agent"], None) == []
    present = nft.TableState(True, "{}", {}, (), ())
    assert nft_engine.verify(present, [], {}, None) == ["tabla presente sin revisión efectiva"]


def test_pin_close_releases_the_descriptor(tmp_path) -> None:
    read_fd, write_fd = os.pipe()
    pin = engine.Pin(id="net:[1]", evidence={"scope_kind": "netns"}, fd=read_fd)
    assert pin.evidence["scope_kind"] == "netns"
    pin.close()
    assert pin.fd is None
    with pytest.raises(OSError):
        os.fstat(read_fd)
    os.close(write_fd)


def windows_config(tmp_path) -> dict:
    """Configuración del lado privilegiado tal como la genera install-helper.ps1."""
    return {
        "format": 1,
        "authorized_sid": "S-1-5-21-1111111111-2222222222-3333333333-1001",
        "state_dir": str(tmp_path / "state"),
        "pipe_name": "aigate-enforcer",
        "agents": {
            "lab-agent": {
                "scope_sid": "S-1-5-21-1111111111-2222222222-3333333333-1100",
                "account": "aigate-agent",
            }
        },
    }


def test_select_picks_the_windows_engine(monkeypatch, tmp_path) -> None:
    from aigate.enforcement import wfp

    monkeypatch.setattr(platform, "WINDOWS", True)
    chosen = engine.select(windows_config(tmp_path))
    assert isinstance(chosen, wfp.WfpEngine)
    assert chosen.backend == "wfp"
    described = chosen.describe()
    assert described["backend"] == "wfp" and described["table"]


def test_windows_config_validates_scope_and_pipe(tmp_path, monkeypatch) -> None:
    from aigate.enforcement import helper

    monkeypatch.setattr(platform, "WINDOWS", True)
    path = tmp_path / "enforcer.json"
    path.write_text(json.dumps(windows_config(tmp_path)))
    loaded = helper.load_config(path, require_root=False)
    assert loaded["agents"]["lab-agent"]["scope_sid"].endswith("-1100")
    assert loaded["agents"]["lab-agent"]["perimeter_iface"] == ""
    assert loaded["pipe_name"] == "aigate-enforcer"

    broken = windows_config(tmp_path) | {"authorized_sid": "Administradores"}
    path.write_text(json.dumps(broken))
    with pytest.raises(helper.Rejected) as missing:
        helper.load_config(path, require_root=False)
    assert missing.value.code == "invalid_config"

    broken = windows_config(tmp_path)
    broken["agents"]["lab-agent"]["scope_sid"] = ""
    path.write_text(json.dumps(broken))
    with pytest.raises(helper.Rejected) as scope:
        helper.load_config(path, require_root=False)
    assert "scope_sid" in str(scope.value)


def test_windows_pin_refuses_host_identities(tmp_path, monkeypatch) -> None:
    from aigate.enforcement.scope import ScopeError
    from aigate.enforcement.wfp import WfpEngine

    monkeypatch.setattr(platform, "WINDOWS", True)
    config = windows_config(tmp_path)
    chosen = WfpEngine(config)
    pin = chosen.pin(config["agents"]["lab-agent"], config)
    assert pin.id == "sid:S-1-5-21-1111111111-2222222222-3333333333-1100"
    assert pin.evidence["scope_kind"] == "sid" and pin.evidence["not_host"] is True
    for host_sid in ("S-1-5-18", "S-1-5-32-544"):
        with pytest.raises(ScopeError):
            chosen.pin({"scope_sid": host_sid}, config)
