"""Distribución del artefacto: manifiesto ↔ ficheros ↔ fuentes, y contratos de los launchers.

Estas pruebas cubren lo que no se ve en una petición: que el artefacto declare exactamente lo
que hay en disco, que la huella de fuentes detecte «fuente modificada sin reconstruir», y que
el proceso (`python -m aigate.api`) y los launchers conserven el contrato de distribución —un
servidor, mismo origen y puerto, salud en `/api/v1`, y Node fuera del arranque.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from aigate.api.frontend import (
    STATE_INCOMPATIBLE,
    STATE_OK,
    STATE_STALE,
    inspect_bundle,
    source_files,
    sources_digest,
)

REPO = Path(__file__).resolve().parents[2]
FRONTEND = REPO / "frontend"
DIST = FRONTEND / "dist"


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build_checkout(root: Path) -> Path:
    """Árbol mínimo ``frontend/`` + artefacto: el manifiesto declara ficheros y fuentes."""
    frontend = root / "frontend"
    dist = frontend / "dist"
    (frontend / "src").mkdir(parents=True)
    (dist / "assets").mkdir(parents=True)
    (frontend / "index.html").write_text("<!doctype html><title>AIGate</title>", encoding="utf-8")
    (frontend / "package.json").write_text('{"name": "aigate-console"}', encoding="utf-8")
    (frontend / "src" / "main.tsx").write_text("export const boot = 1;\n", encoding="utf-8")
    (dist / "index.html").write_text("<!doctype html><title>AIGate</title>", encoding="utf-8")
    (dist / "assets" / "app-abc123.js").write_text("console.log('aigate')\n", encoding="utf-8")
    sources = {name: _sha(path) for name, path in source_files(frontend)}
    manifest = {
        "bundle_format": 1,
        "api_version": "v1",
        "built_at": "2026-12-08T15:30:00Z",
        "sources_count": len(sources),
        "sources": sources,
        "sources_sha256": sources_digest(frontend),
        "files": {
            "index.html": _sha(dist / "index.html"),
            "assets/app-abc123.js": _sha(dist / "assets" / "app-abc123.js"),
        },
    }
    (dist / "aigate-build.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return dist


def _run(args: list[str], **kwargs) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "PYTHONPATH": str(REPO / "src")}
    return subprocess.run(
        args,
        cwd=REPO,
        env=env,
        capture_output=True,
        text=True,
        # Los mensajes van en español: la consola de Windows puede no ser UTF-8. Sólo se
        # afirman fragmentos ASCII, así que la decodificación no puede falsear el resultado.
        encoding="utf-8",
        errors="replace",
        timeout=120,
        check=False,
        **kwargs,
    )


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _requires_ordinary_user() -> None:
    """El servidor se niega a escuchar elevado: el arranque real necesita una cuenta ordinaria.

    Los runners de Windows ejecutan como Administrador, así que ahí `python -m aigate.api`
    termina con código 2 («no se ejecuta con privilegios administrativos») antes de escuchar; el
    arranque real se acredita como usuario ordinario (`linux_launcher.sh`).
    """
    from aigate import platform as platform_module

    if platform_module.elevated() and not platform_module.sandboxed():
        pytest.skip(
            "cuenta elevada: el entrypoint se niega a escuchar por diseño (código 2); el arranque "
            "real se acredita con el gate linux_launcher como usuario ordinario"
        )


def _drain(process: subprocess.Popen[str]) -> tuple[str, str]:
    """Termina el proceso y devuelve ``(stdout, stderr)``: un fallo de CI debe ser concluyente."""
    if process.poll() is None:
        process.terminate()
    try:
        return process.communicate(timeout=20)
    except subprocess.TimeoutExpired:  # pragma: no cover - sólo si el cierre se atasca
        process.kill()
        return process.communicate(timeout=20)


# --- manifiesto ↔ ficheros ↔ fuentes -----------------------------------------------------------


def test_a_coherent_checkout_is_ok(tmp_path: Path) -> None:
    report = inspect_bundle(build_checkout(tmp_path))
    assert report.state == STATE_OK
    assert report.files == 2
    assert report.stale == ()


def test_a_missing_artifact_file_is_refused(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path)
    (dist / "assets" / "app-abc123.js").unlink()
    report = inspect_bundle(dist)
    assert report.state == STATE_INCOMPATIBLE
    assert any("app-abc123.js" in problem for problem in report.problems)


def test_a_tampered_artifact_file_is_refused(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path)
    (dist / "index.html").write_text("<!doctype html><title>otra</title>", encoding="utf-8")
    assert inspect_bundle(dist).state == STATE_INCOMPATIBLE


def test_source_modified_without_rebuild_is_detected(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path)
    (dist.parent / "src" / "main.tsx").write_text("export const boot = 2;\n", encoding="utf-8")
    report = inspect_bundle(dist)
    assert report.state == STATE_STALE
    assert "src/main.tsx" in report.stale


def test_source_deleted_without_rebuild_is_detected(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path)
    (dist.parent / "src" / "main.tsx").unlink()
    report = inspect_bundle(dist)
    assert report.state == STATE_STALE
    assert any(text.startswith("src/main.tsx") for text in report.stale)


def test_a_new_source_file_without_rebuild_is_detected(tmp_path: Path) -> None:
    """Un fichero nuevo cambia el artefacto aunque los declarados sigan intactos."""
    dist = build_checkout(tmp_path)
    assert inspect_bundle(dist).state == STATE_OK

    added = dist.parent / "src" / "extra.tsx"
    added.write_text("export const extra = 1;\n", encoding="utf-8")
    report = inspect_bundle(dist)
    assert report.state == STATE_STALE
    assert any("src/extra.tsx" in name for name in report.stale)

    checked = _run(
        [sys.executable, "-m", "aigate.api", "--check-bundle", "--frontend-dist", str(dist)]
    )
    assert checked.returncode == 5, checked.stderr
    assert "nueva, no declarada" in checked.stderr

    added.unlink()
    assert inspect_bundle(dist).state == STATE_OK


def test_an_aggregate_only_manifest_still_detects_a_new_source(tmp_path: Path) -> None:
    """Sin hashes por fuente, la huella agregada sigue delatando un alta sin reconstruir."""
    dist = build_checkout(tmp_path)
    manifest = json.loads((dist / "aigate-build.json").read_text(encoding="utf-8"))
    del manifest["sources"]
    (dist / "aigate-build.json").write_text(json.dumps(manifest), encoding="utf-8")
    assert inspect_bundle(dist).state == STATE_OK

    (dist.parent / "public").mkdir()
    (dist.parent / "public" / "logo.svg").write_text("<svg/>", encoding="utf-8")
    report = inspect_bundle(dist)
    assert report.state == STATE_STALE
    assert "(huella de fuentes distinta)" in report.stale


def test_rebuilt_artifact_is_current_again(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path)
    (dist.parent / "src" / "main.tsx").write_text("export const boot = 3;\n", encoding="utf-8")
    (dist / "assets" / "app-abc123.js").write_text("console.log('v3')\n", encoding="utf-8")
    sources = {name: _sha(path) for name, path in source_files(dist.parent)}
    manifest = json.loads((dist / "aigate-build.json").read_text(encoding="utf-8"))
    manifest["sources"] = sources
    manifest["sources_count"] = len(sources)
    manifest["sources_sha256"] = sources_digest(dist.parent)
    manifest["files"]["assets/app-abc123.js"] = _sha(dist / "assets" / "app-abc123.js")
    (dist / "aigate-build.json").write_text(json.dumps(manifest), encoding="utf-8")
    assert inspect_bundle(dist).state == STATE_OK


def test_a_packaged_install_without_sources_is_not_judged_stale(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path / "checkout")
    packaged = tmp_path / "paquete" / "dist"
    packaged.parent.mkdir(parents=True)
    dist.rename(packaged)
    report = inspect_bundle(packaged, source_root=tmp_path / "paquete" / "frontend")
    assert report.state == STATE_OK


def test_the_built_artifact_declares_the_current_sources() -> None:
    """El manifiesto real (si está construido) coincide con la huella de fuentes del checkout."""
    manifest_path = DIST / "aigate-build.json"
    if not manifest_path.is_file():
        pytest.skip("el artefacto no está construido en este checkout")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    declared = manifest.get("sources")
    assert isinstance(declared, dict) and declared, "el manifiesto debe declarar sus fuentes"
    assert {name: _sha(path) for name, path in source_files(FRONTEND)} == declared
    assert sources_digest(FRONTEND) == manifest["sources_sha256"]
    assert inspect_bundle(DIST).state == STATE_OK


# --- el proceso: códigos de salida y mensaje accionable ----------------------------------------


def test_check_bundle_exit_codes(tmp_path: Path) -> None:
    dist = build_checkout(tmp_path)
    current = _run(
        [sys.executable, "-m", "aigate.api", "--check-bundle", "--frontend-dist", str(dist)]
    )
    assert current.returncode == 0, current.stderr
    assert "bundle: ok" in current.stdout

    missing = _run(
        [
            sys.executable,
            "-m",
            "aigate.api",
            "--check-bundle",
            "--frontend-dist",
            str(tmp_path / "x"),
        ]
    )
    assert missing.returncode == 3
    assert "bundle: missing" in missing.stdout
    assert "consola compilada" in missing.stderr

    (dist.parent / "src" / "main.tsx").write_text("export const boot = 9;\n", encoding="utf-8")
    stale = _run(
        [sys.executable, "-m", "aigate.api", "--check-bundle", "--frontend-dist", str(dist)]
    )
    assert stale.returncode == 5
    assert "bundle: stale" in stale.stdout
    assert "stale: src/main.tsx" in stale.stderr

    (dist / "aigate-build.json").write_text('{"bundle_format": 99}', encoding="utf-8")
    incompatible = _run(
        [sys.executable, "-m", "aigate.api", "--check-bundle", "--frontend-dist", str(dist)]
    )
    assert incompatible.returncode == 4
    assert "bundle: incompatible" in incompatible.stdout


def test_the_server_serves_api_only_when_the_artifact_is_missing(tmp_path: Path) -> None:
    """Sin artefacto la API sigue siendo útil y la consola contesta 503 accionable."""
    _requires_ordinary_user()
    port = _free_port()
    env = {**os.environ, "PYTHONPATH": str(REPO / "src")}
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "aigate.api",
            "--port",
            str(port),
            "--frontend-dist",
            str(tmp_path / "no-existe"),
        ],
        cwd=REPO,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    try:
        base = f"http://127.0.0.1:{port}"
        health = None
        for _ in range(60):
            try:
                with urllib.request.urlopen(f"{base}/api/v1/system/health", timeout=1) as opened:
                    health = json.load(opened)
                break
            except OSError:
                if process.poll() is not None:
                    break
                time.sleep(0.25)
        if health is None:
            _out, err = _drain(process)
            pytest.fail(
                "la API no arrancó sin artefacto "
                f"(rc={process.poll()}, argv={sys.executable} -m aigate.api --port {port}): {err}"
            )
        assert health["status"] == "ok"
        assert health["frontend"]["state"] == "missing"

        with pytest.raises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(f"{base}/reglas", timeout=5)
        assert refused.value.code == 503
        body = refused.value.read().decode("utf-8")
        assert "instalación" in body.lower() or "consola compilada" in body.lower()
        assert "<html" not in body.lower(), "sin artefacto no hay shell que servir"
    finally:
        _drain(process)


def test_the_server_serves_ipv6_loopback_when_asked(tmp_path: Path) -> None:
    """`--address ::1` sobre un puerto libre debe escuchar, no morir con «puerto ocupado»."""
    _requires_ordinary_user()
    probe = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        probe.bind(("::1", 0))
    except OSError as error:  # pragma: no cover - depende del host
        probe.close()
        pytest.skip(f"este host no tiene ::1 utilizable: {error}")
    port = int(probe.getsockname()[1])
    probe.close()

    env = {**os.environ, "PYTHONPATH": str(REPO / "src")}
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "aigate.api",
            "--address",
            "::1",
            "--port",
            str(port),
            "--frontend-dist",
            str(tmp_path / "no-existe"),
        ],
        cwd=REPO,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    try:
        health = None
        for _ in range(60):
            try:
                url = f"http://[::1]:{port}/api/v1/system/health"
                with urllib.request.urlopen(url, timeout=1) as opened:
                    health = json.load(opened)
                break
            except OSError:
                if process.poll() is not None:
                    break
                time.sleep(0.25)
        if health is None:
            _out, err = _drain(process)
            pytest.fail(f"no escuchó en ::1:{port} (rc={process.poll()}): {err}")
        assert health["status"] == "ok"
        assert health["frontend"]["state"] == "missing"
    finally:
        _drain(process)


def test_the_server_refuses_an_incoherent_artifact(tmp_path: Path) -> None:
    _requires_ordinary_user()
    dist = build_checkout(tmp_path)
    (dist / "aigate-build.json").write_text('{"bundle_format": 99}', encoding="utf-8")
    port = _free_port()
    result = _run(
        [sys.executable, "-m", "aigate.api", "--port", str(port), "--frontend-dist", str(dist)]
    )
    assert result.returncode == 4, (
        f"rc={result.returncode} · stdout={result.stdout!r} · stderr={result.stderr!r}"
    )
    assert "no sirvo un artefacto incoherente" in result.stderr
    assert "make bundle" in result.stderr
    with socket.socket() as probe:
        probe.settimeout(0.5)
        assert probe.connect_ex(("127.0.0.1", port)) != 0, "no debe abrir puerto"


# --- launchers: un solo servidor, salud versionada y Node fuera del arranque ---------------------


def test_linux_launcher_starts_the_single_server_without_node() -> None:
    script = (REPO / "scripts" / "linux-launcher.sh").read_text(encoding="utf-8")
    assert 'exec "$PY" -m aigate.api' in script
    assert not (REPO / "src" / "aigate" / "dashboard").exists()
    assert 'HEALTH_PATH="/api/v1/system/health"' in script
    # Node solo **construye** el artefacto: fuera de `build_bundle` no hay ninguna invocación, así
    # que el arranque del servidor nunca lo necesita.
    build = re.search(r"(?ms)^build_bundle\(\) \{.*?^\}", script)
    assert build is not None and "npm ci" in build.group(0)
    outside = script[: build.start()] + script[build.end() :]
    assert re.search(r"(?m)^\s*(exec\s+)?(node|npm|npx)\b", outside) is None
    assert "--check-bundle" in script
    # El launcher sí se niega a arrancar sin consola: ahí vive el contrato del usuario final.
    assert "BUNDLE_MISSING=3" in script
    assert "no arranco sin la consola compilada" in script


def test_windows_launcher_keeps_the_same_contract() -> None:
    launcher = (REPO / "windows-launcher.ps1").read_text(encoding="utf-8")
    runner = (REPO / "scripts" / "windows" / "run.ps1").read_text(encoding="utf-8")
    assert "$HealthPath = '/api/v1/system/health'" in launcher
    assert "Assert-Bundle" in launcher
    assert "'aigate.api'" in launcher or "aigate\\.api" in launcher
    assert "-m aigate.api" in runner
    assert not (REPO / "src" / "aigate" / "dashboard").exists()


def test_line_endings_are_declared_per_platform() -> None:
    attributes = (REPO / ".gitattributes").read_text(encoding="utf-8")
    assert "*.sh text eol=lf" in attributes
    assert "*.ps1 text eol=crlf" in attributes
    assert "* text=auto" in attributes
