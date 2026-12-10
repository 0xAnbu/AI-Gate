#!/usr/bin/env python3
"""Demo de extremo a extremo de AIGate, reproducible y desde una captura REAL sin privilegios.

Cadena completa, sin datos privados ni servicios externos::

    tcpdump real (user+net namespace) -> Zeek -> manifiesto v2 + inventario ->
    once features del artefacto -> inferencia ML opcional -> eventos -> MONITOR/SIMULATE

Uso::

    python scripts/demo_walkthrough.py prepare [--out DIR] [--force]
    python scripts/demo_walkthrough.py clean [--out DIR]

``prepare`` imprime al final UNA línea JSON (la única de stdout; el resto del
progreso va a stderr) con las claves fijas del contrato de la demo. ``prepare`` es
idempotente: si la demo ya está completa y su PCAP conserva el SHA-256
registrado, la reutiliza sin volver a capturar.

La captura es real: ``tcpdump`` sobre un par veth levantado dentro de un
namespace de usuario+red (``unshare -rnm``), con un servidor HTTP/TLS local
determinista (:mod:`fixtures.fixture_server`) y clientes ``curl`` convencionales.
No se fabrica ni un paquete. La procedencia es ``LAB_DEMO``: tráfico de
laboratorio hacia un destino local, **no** tráfico de agente LLM auténtico.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import shutil
import signal
import ssl
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

ROOT: Final = Path(__file__).resolve().parents[1]
# El script importa `aigate` en tiempo de ejecución (los casos de uso de la consola): antepone su
# propio árbol para que la demo publique en la consola de ESTE checkout y no en la que hubiera
# instalada en el intérprete (misma convención que `lab_userns.py`/`userns_lab.py`).
sys.path.insert(0, str(ROOT / "src"))
DEFAULT_OUT: Final = ROOT / "var" / "demo"
SCRIPT: Final = Path(__file__).resolve()

#: Procedencia explícita de todo lo que produce este script.
PROVENANCE: Final = "LAB_DEMO"
SESSION_ID: Final = "lab-demo-http-tls"
POLICY_AGENT: Final = "lab-demo"
STATE_FORMAT: Final = "aigate-demo-walkthrough/1"

#: Etiqueta del inventario: automatización convencional, NUNCA un agente LLM.
LABEL: Final = "AUTOMATION_NON_AI"

#: Enlace de laboratorio: lado host (servidores) y lado namespace (clientes).
LAB_HOST_IP: Final = "10.203.9.1"
LAB_NS_IP: Final = "10.203.9.2"
LAB_PREFIX: Final = 30
VETH_HOST: Final = "veth-lab-demo"
VETH_NS: Final = "veth-demo-ns"
NETNS_NAME: Final = "aigate-demo"
HTTP_PORT: Final = 8080
TLS_PORT: Final = 8443
ALLOWED_HOST: Final = "demo-api.lab.invalid"
BLOCKED_HOST: Final = "demo-blocked.lab.invalid"
PCAP_FILTER: Final = f"ip and (port {HTTP_PORT} or port {TLS_PORT})"

EVENTS_NAME: Final = "events-demo-lab.json"
PCAP_NAME: Final = "session.pcap"
PCAPNG_NAME: Final = "session.pcapng"
MANIFEST_DIR: Final = "manifests"
PROCESSED_DIR: Final = "processed"
INVENTORY_NAME: Final = "dataset_sessions.tsv"
CAPTURE_DIR: Final = "capture"
EVENTS_DIR: Final = "events"
POLICY_DIR: Final = "policy"
REPORT_NAME: Final = "report.json"
PROVENANCE_NAME: Final = "provenance-lab-demo.json"
STATE_NAME: Final = "state.json"
MODEL_DIR: Final = ROOT / "models" / "flow-classifier"
FIXTURE_SERVER: Final = ROOT / "fixtures" / "fixture_server.py"

RESULT_KEYS: Final = (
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
)


class DemoError(RuntimeError):
    """Fallo accionable de la demo (mensaje para stderr, nunca traza críptica)."""


# --- utilidades --------------------------------------------------------------------------


def utc_now() -> str:
    """ISO-8601 en UTC, segundos, formato de los manifiestos."""
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def hash_file(path: str | Path) -> str:
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def relative_to(path: Path, base: Path) -> str:
    """Ruta relativa a ``base`` si está dentro; absoluta si no."""
    try:
        return str(path.resolve().relative_to(base.resolve()))
    except ValueError:
        return str(path.resolve())


def log(message: str) -> None:
    print(f"[demo] {message}", file=sys.stderr, flush=True)


def run(
    argv: list[str],
    *,
    cwd: Path | None = None,
    check: bool = True,
    commands: list[dict[str, Any]] | None = None,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    """Run one command, record it and fail with the exact argv on error."""
    shown = " ".join(str(item) for item in argv)
    proc = subprocess.run(
        [str(item) for item in argv],
        cwd=None if cwd is None else str(cwd),
        capture_output=True,
        text=True,
        check=False,
        env=env,
    )
    if commands is not None:
        commands.append(
            {
                "argv": [str(item) for item in argv],
                "exit": proc.returncode,
                "stdout": proc.stdout[-4000:],
                "stderr": proc.stderr[-4000:],
            }
        )
    log(f"$ {shown}  (exit {proc.returncode})")
    if check and proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip()[-1200:]
        raise DemoError(f"falló `{shown}` (exit {proc.returncode}): {detail}")
    return proc


def tool(name: str) -> str:
    found = shutil.which(name)
    if not found:
        raise DemoError(f"falta la herramienta `{name}` en PATH; instálala antes de la demo")
    return found


def version_line(argv: list[str]) -> str | None:
    """First output line of a ``--version`` command, or ``None`` if unavailable."""
    try:
        proc = subprocess.run(argv, capture_output=True, text=True, check=False)
    except OSError:
        return None
    text = (proc.stdout or proc.stderr).strip().splitlines()
    return text[0].strip() if text else None


# --- captura real (namespace de usuario) -------------------------------------------------


def _scenarios() -> list[dict[str, Any]]:
    """Clientes deterministas del laboratorio: ``curl`` convencional, sin DNS externo."""
    resolve_allowed_http = f"{ALLOWED_HOST}:{HTTP_PORT}:{LAB_HOST_IP}"
    resolve_allowed_tls = f"{ALLOWED_HOST}:{TLS_PORT}:{LAB_HOST_IP}"
    resolve_blocked_tls = f"{BLOCKED_HOST}:{TLS_PORT}:{LAB_HOST_IP}"
    common = ["curl", "--silent", "--show-error", "--fail-with-body", "--max-time", "10"]
    return [
        {
            "name": "http-health",
            "client": "curl",
            "argv": [
                *common,
                "-o",
                "/dev/null",
                "-w",
                "%{http_code}",
                "--resolve",
                resolve_allowed_http,
                f"http://{ALLOWED_HOST}:{HTTP_PORT}/health",
            ],
        },
        {
            "name": "http-data",
            "client": "curl",
            "argv": [
                *common,
                "-o",
                "/dev/null",
                "-w",
                "%{http_code}",
                "--resolve",
                resolve_allowed_http,
                f"http://{ALLOWED_HOST}:{HTTP_PORT}/data",
            ],
        },
        {
            "name": "tls-allowed",
            "client": "curl",
            "argv": [
                *common,
                "-k",
                "-o",
                "/dev/null",
                "-w",
                "%{http_code}",
                "--resolve",
                resolve_allowed_tls,
                f"https://{ALLOWED_HOST}:{TLS_PORT}/data",
            ],
        },
        {
            "name": "tls-blocked",
            "client": "curl",
            "argv": [
                *common,
                "-k",
                "-o",
                "/dev/null",
                "-w",
                "%{http_code}",
                "--resolve",
                resolve_blocked_tls,
                f"https://{BLOCKED_HOST}:{TLS_PORT}/data",
            ],
        },
    ]


def _start_servers(
    bind: str, cert: Path, key: Path, logfile: Any
) -> tuple[list[Any], list[threading.Thread]]:
    """Serve the deterministic fixture over HTTP and TLS with the packaged handler."""
    spec = importlib.util.spec_from_file_location("demo_fixture_server", FIXTURE_SERVER)
    if spec is None or spec.loader is None:  # pragma: no cover - defensa
        raise DemoError(f"no se pudo cargar {FIXTURE_SERVER}")
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)

    plain = fixture.make_server(bind, HTTP_PORT)
    secure = fixture.make_server(bind, TLS_PORT)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(certfile=str(cert), keyfile=str(key))
    secure.socket = context.wrap_socket(secure.socket, server_side=True)

    sys.stderr = logfile
    threads = []
    for server in (plain, secure):
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        threads.append(thread)
    return [plain, secure], threads


def lab_main(config_path: str) -> int:
    """Cuerpo de la captura: se ejecuta YA dentro de ``unshare -rnm --fork``.

    Sin privilegios en el host: dentro del namespace de usuario somos root y
    tenemos ``CAP_NET_ADMIN`` (par veth) y ``CAP_NET_RAW`` (tcpdump).
    """
    config = json.loads(Path(config_path).read_text(encoding="utf-8"))
    capture = Path(config["capture_dir"])
    capture.mkdir(parents=True, exist_ok=True)
    commands: list[dict[str, Any]] = []
    scenarios: list[dict[str, Any]] = []
    pcap = capture / PCAP_NAME
    started = utc_now()
    client: subprocess.Popen[str] | None = None
    tcpdump: subprocess.Popen[str] | None = None
    servers: list[Any] = []
    exit_code = 0
    with (capture / "lab.log").open("w", encoding="utf-8") as logfile:
        logfile.write(f"[demo-lab] inicio {started} en namespace de usuario\n")
        logfile.flush()
        ip_cmd = tool("ip")
        nsenter = tool("nsenter")
        unshare = tool("unshare")
        try:
            run(
                [ip_cmd, "link", "add", VETH_HOST, "type", "veth", "peer", "name", VETH_NS],
                commands=commands,
            )
            client = subprocess.Popen(
                [unshare, "-n", "--", "sleep", "300"],
                stdout=logfile,
                stderr=logfile,
                text=True,
            )
            time.sleep(0.3)
            run([ip_cmd, "link", "set", VETH_NS, "netns", str(client.pid)], commands=commands)
            run(
                [ip_cmd, "addr", "add", f"{LAB_HOST_IP}/{LAB_PREFIX}", "dev", VETH_HOST],
                commands=commands,
            )
            run([ip_cmd, "link", "set", VETH_HOST, "up"], commands=commands)
            run([ip_cmd, "link", "set", "lo", "up"], commands=commands)

            servers, _ = _start_servers(
                LAB_HOST_IP, Path(config["cert"]), Path(config["key"]), logfile
            )
            tcpdump = subprocess.Popen(
                [
                    tool("tcpdump"),
                    "-i",
                    VETH_HOST,
                    "-Z",
                    "root",
                    "-U",
                    "-s",
                    "0",
                    "-w",
                    str(pcap),
                    PCAP_FILTER,
                ],
                stdout=logfile,
                stderr=logfile,
                text=True,
            )
            commands.append(
                {
                    "argv": [
                        "tcpdump",
                        "-i",
                        VETH_HOST,
                        "-Z",
                        "root",
                        "-U",
                        "-s",
                        "0",
                        "-w",
                        PCAP_NAME,
                        PCAP_FILTER,
                    ],
                    "exit": 0,
                    "stdout": "",
                    "stderr": "en segundo plano durante los escenarios",
                }
            )
            time.sleep(0.6)
            for argv in (
                [ip_cmd, "link", "set", "lo", "up"],
                [ip_cmd, "link", "set", VETH_NS, "up"],
                [ip_cmd, "addr", "add", f"{LAB_NS_IP}/{LAB_PREFIX}", "dev", VETH_NS],
            ):
                run([nsenter, "-t", str(client.pid), "-n", "--", *argv], commands=commands)
            for scenario in _scenarios():
                proc = run(
                    [nsenter, "-t", str(client.pid), "-n", "--", *scenario["argv"]],
                    check=False,
                    commands=commands,
                )
                scenarios.append(
                    {
                        **scenario,
                        "exit": proc.returncode,
                        "http_code": proc.stdout.strip(),
                        "stderr": proc.stderr.strip()[-400:],
                    }
                )
                if proc.returncode != 0:
                    raise DemoError(
                        f"el cliente {scenario['name']} falló (exit {proc.returncode}): "
                        f"{proc.stderr.strip()[-400:]}"
                    )
            time.sleep(0.6)
        except DemoError as error:
            exit_code = 1
            logfile.write(f"[demo-lab] ERROR: {error}\n")
            log(str(error))
        finally:
            if tcpdump is not None:
                tcpdump.send_signal(signal.SIGINT)
                try:
                    tcpdump.wait(timeout=15)
                except subprocess.TimeoutExpired:  # pragma: no cover - defensa
                    tcpdump.kill()
            if client is not None:
                client.kill()
                client.wait(timeout=10)
            for server in servers:
                server.shutdown()
                server.server_close()
            ended = utc_now()

    result = {
        "provenance": PROVENANCE,
        "started_at_utc": started,
        "ended_at_utc": ended,
        "pcap": str(pcap),
        "pcap_sha256": hash_file(pcap) if pcap.is_file() else None,
        "pcap_bytes": pcap.stat().st_size if pcap.is_file() else 0,
        "namespace": "user+net (unshare -rnm)",
        "veth_host": VETH_HOST,
        "veth_ns": VETH_NS,
        "host_ip": f"{LAB_HOST_IP}/{LAB_PREFIX}",
        "ns_ip": f"{LAB_NS_IP}/{LAB_PREFIX}",
        "bpf_filter": PCAP_FILTER,
        "scenarios": scenarios,
        "commands": commands,
        "exit": exit_code,
    }
    (capture / "lab-result.json").write_text(
        json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return exit_code


def _prepare_lab(build: Path) -> dict[str, Any]:
    """Genera el par de claves efímero y ejecuta la captura dentro del namespace."""
    tls_dir = build / "tls"
    tls_dir.mkdir(parents=True, exist_ok=True)
    cert, key = tls_dir / "cert.pem", tls_dir / "key.pem"
    run(
        [
            tool("openssl"),
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key),
            "-out",
            str(cert),
            "-days",
            "2",
            "-subj",
            f"/CN={ALLOWED_HOST}",
            "-addext",
            f"subjectAltName=DNS:{ALLOWED_HOST},DNS:{BLOCKED_HOST}",
        ]
    )
    config = {
        "capture_dir": str(build / CAPTURE_DIR),
        "cert": str(cert),
        "key": str(key),
    }
    config_path = build / "lab.json"
    config_path.write_text(json.dumps(config) + "\n", encoding="utf-8")
    env = dict(os.environ)
    env.pop("AIGATE_POLICY_STORE", None)
    run(
        [
            tool("unshare"),
            "-rnm",
            "--fork",
            "--map-root-user",
            sys.executable,
            str(SCRIPT),
            "_lab",
            str(config_path),
        ],
        commands=None,
        env=env,
    )
    result = json.loads((build / CAPTURE_DIR / "lab-result.json").read_text(encoding="utf-8"))
    if result.get("exit") != 0:
        raise DemoError("la captura de laboratorio falló; revisa capture/lab.log")
    pcap = build / CAPTURE_DIR / PCAP_NAME
    if not pcap.is_file():
        raise DemoError(f"la captura no produjo {pcap}")
    shutil.copy2(cert, build / CAPTURE_DIR / "tls-cert.pem")
    shutil.rmtree(tls_dir, ignore_errors=True)
    config_path.unlink(missing_ok=True)
    return result


def _verify_pcap(build: Path, commands: list[dict[str, Any]]) -> dict[str, Any]:
    """``tcpdump -r`` sobre el fichero capturado, y prueba de ida y vuelta a PCAPNG."""
    pcap = build / CAPTURE_DIR / PCAP_NAME
    read = run([tool("tcpdump"), "-r", str(pcap), "-nn"], commands=commands)
    packets = len([line for line in read.stdout.splitlines() if line.strip()])
    if packets == 0:
        raise DemoError(f"{pcap}: tcpdump -r no leyó ni un paquete")
    pcapng = build / CAPTURE_DIR / PCAPNG_NAME
    run([tool("editcap"), "-F", "pcapng", str(pcap), str(pcapng)], commands=commands)
    info = run([tool("capinfos"), "-c", str(pcapng)], commands=commands)
    check_dir = build / ".pcapng-check"
    check_dir.mkdir(parents=True, exist_ok=True)
    run([tool("zeek"), "-C", "-r", str(pcapng), "local"], cwd=check_dir, commands=commands)
    pcapng_conn = _count_rows(check_dir / "conn.log")
    shutil.rmtree(check_dir, ignore_errors=True)
    return {
        "packets_read": packets,
        "pcapng": PCAPNG_NAME,
        "pcapng_conn_rows": pcapng_conn,
        "capinfos": (info.stdout or "").strip(),
    }


def _count_rows(path: Path) -> int:
    if not path.is_file():
        return 0
    with path.open(encoding="utf-8", errors="replace") as handle:
        return sum(1 for line in handle if line.strip() and not line.startswith("#"))


# --- Zeek, manifiesto, inventario --------------------------------------------------------


def _run_zeek(pcap: Path, logdir: Path, commands: list[dict[str, Any]]) -> None:
    logdir.mkdir(parents=True, exist_ok=True)
    run([tool("zeek"), "-C", "-r", str(pcap), "local"], cwd=logdir, commands=commands)
    if _count_rows(logdir / "conn.log") == 0:
        raise DemoError(f"{logdir / 'conn.log'} quedó vacío: la captura no se procesó")


def _build_manifest(build: Path, lab: dict[str, Any], commands: list[dict[str, Any]]) -> Path:
    """Manifiesto v2 validado por el esquema real, escrito con el contrato existente."""
    from aigate.capture.integrity import hash_logs
    from aigate.capture.migrate import write_manifest_v2
    from aigate.capture.provenance import (
        as_counts_dict,
        assert_exhaustive,
        classify_session,
    )
    from aigate.features.dataset import read_conn
    from aigate.features.zeek import ZeekLogError, parse_log

    processed_root = build / PROCESSED_DIR
    logdir = processed_root / SESSION_ID / "zeek"
    conn = read_conn(SESSION_ID, processed_root)
    ssl_rows: list[dict[str, Any]] = []
    if (logdir / "ssl.log").is_file():
        try:
            ssl_rows = parse_log(logdir / "ssl.log").rows
        except ZeekLogError as error:
            raise DemoError(f"{logdir / 'ssl.log'}: {error}") from error
    counts = classify_session(conn.rows, ssl_rows)
    assert_exhaustive(counts, len(conn.rows))

    manifest = {
        "schema_version": 2,
        "capture_id": SESSION_ID,
        "session_id": SESSION_ID,
        "capture_kind": "control",
        "phase": "control",
        "label": LABEL,
        "generation_method": "curl-script",
        "labelling_rules_version": 1,
        "flow_provenance_counts": as_counts_dict(counts),
        "acceptance": {
            "valid": True,
            "reason": "lab-demo",
            "accepted_at_utc": lab["ended_at_utc"],
            "source": "pipeline",
        },
        "anomalies": [
            "destino local de laboratorio: no es tráfico de agente LLM",
            "sin DNS: el cliente curl usa --resolve contra el fixture local",
        ],
        "description": (
            "Captura real de laboratorio (LAB_DEMO): clientes curl convencionales contra "
            "fixtures/fixture_server.py sobre HTTP y TLS en un par veth dentro de un "
            "namespace de usuario+red. No procede de un agente LLM."
        ),
        "operator": PROVENANCE,
        "publishable": False,
        "contains_credentials": False,
        "created_at_utc": utc_now(),
        "start_timestamp": lab["started_at_utc"],
        "end_timestamp": lab["ended_at_utc"],
        "duration_s": _duration(lab["started_at_utc"], lab["ended_at_utc"]),
        "pcap_file": f"{CAPTURE_DIR}/{PCAP_NAME}",
        "pcap_sha256": lab["pcap_sha256"],
        "packets": lab.get("packets"),
        "bytes": lab["pcap_bytes"],
        "snaplen": 0,
        "bpf_filter": PCAP_FILTER,
        "host_ip": lab["host_ip"],
        "ns_ip": lab["ns_ip"],
        "veth_host": VETH_HOST,
        "veth_ns": VETH_NS,
        "source_namespace": NETNS_NAME,
        "mtu": 1500,
        "ipv6_disabled": None,
        "network_service": "lab-demo-local-http-tls",
        "scenario_family": None,
        "route_id": None,
        "model_provider": None,
        "model_name": None,
        "access_path": None,
        "gateway_provider": None,
        "zeek_version": _zeek_version(),
        "zeek_scripts": "local",
        "zeek_logdir": f"{PROCESSED_DIR}/{SESSION_ID}/zeek",
        "logs_sha256": hash_logs(logdir),
        "host_os": _os_release(),
        "kernel": os.uname().release,
        "architecture": os.uname().machine,
        "python_version": sys.version.split()[0],
        "tcpdump_version": version_line([tool("tcpdump"), "--version"]),
        "metadata_sources": [
            "captura_real_en_namespace_de_usuario",
            "zeek_local_ignore_checksums",
            "provenance_rules_v1",
            "lab_demo_publica",
        ],
    }
    path = build / MANIFEST_DIR / f"{SESSION_ID}.yaml"
    write_manifest_v2(path, manifest)
    commands.append({"argv": ["write_manifest_v2", str(path)], "exit": 0})
    from aigate.capture.migrate import load_manifest_v2

    load_manifest_v2(path)
    return path


def _duration(start: str, end: str) -> float:
    parsed = []
    for value in (start, end):
        try:
            parsed.append(datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC))
        except ValueError:
            return 0.0
    return max(0.0, (parsed[1] - parsed[0]).total_seconds())


def _zeek_version() -> str | None:
    line = version_line([tool("zeek"), "--version"])
    if not line:
        return None
    return line.replace("zeek version", "").strip() or None


def _os_release() -> str | None:
    try:
        text = Path("/etc/os-release").read_text(encoding="utf-8")
    except OSError:
        return None
    for line in text.splitlines():
        if line.startswith("PRETTY_NAME="):
            return line.split("=", 1)[1].strip().strip('"')
    return None


def _build_inventory(build: Path) -> tuple[Path, list[dict[str, str | int]]]:
    from aigate.capture.inventory import build_inventory, write_inventory
    from aigate.features.dataset import load_inventory

    rows = build_inventory(build / MANIFEST_DIR, build / PROCESSED_DIR)
    path = write_inventory(rows, build / INVENTORY_NAME)
    load_inventory(path)
    if not rows:
        raise DemoError("el inventario de demo quedó vacío: el manifiesto no fue aceptado")
    return path, rows


def _build_features(build: Path, rows: list[dict[str, str | int]]) -> tuple[dict[str, Any], int]:
    """Once features por flujo, con ``X``/``target``/``groups`` del código existente."""
    from aigate.features import schema as feature_schema
    from aigate.features.dataset import build_frame, split_frame

    session = {key: str(value) for key, value in rows[0].items()}
    frame = build_frame([session], build / PROCESSED_DIR)
    features, target, groups = split_frame(frame)
    assert list(features.columns) == list(feature_schema.MODEL_FEATURES)
    if set(groups.astype(str)) != {SESSION_ID}:
        raise DemoError(f"groups distinto de {SESSION_ID}: {sorted(set(groups.astype(str)))}")
    summary = {
        "columns": list(features.columns),
        "rows": int(len(features)),
        "target_values": sorted({int(value) for value in target}),
        "groups": sorted(set(groups.astype(str))),
    }
    return summary, int(len(features))


# --- eventos -----------------------------------------------------------------------------


def _event_payload(event: Any, origin_kind: str, origin_source: str) -> dict[str, Any]:
    """Evento plano (el formato que valida :func:`aigate.policy.events.load_events`)."""
    return {
        "event_id": event.event_id,
        "origin": {"kind": origin_kind, "source": origin_source},
        "ts": event.ts,
        "orig_h": event.orig_h,
        "orig_p": event.orig_p,
        "resp_h": event.resp_h,
        "resp_p": event.resp_p,
        "proto": event.proto,
        "direction": event.direction,
        "sni": event.sni,
        "http_host": event.http_host,
        "service": list(event.service),
        "category": event.category,
        "scope": {
            "agent": event.scope.agent,
            "provenance": event.scope.provenance,
            "evidence": event.scope.evidence,
        },
        "features": dict(event.features or {}),
        "session_id": event.session_id,
        "flow_index": event.flow_index,
        "uid": event.uid,
    }


def _build_events(build: Path, manifest: Path) -> tuple[Path, list[Any]]:
    """Replay Zeek → eventos → fichero de eventos → recarga por el cargador de fichero."""
    from aigate.policy import api

    replayed = api.load_source(
        replay=SESSION_ID,
        processed_root=build / PROCESSED_DIR,
        manifest=manifest,
        agent=POLICY_AGENT,
    )
    if not replayed:
        raise DemoError("el replay no produjo eventos")
    document = {
        "provenance": {
            "kind": PROVENANCE,
            "session_id": SESSION_ID,
            "generated_at_utc": utc_now(),
            "note": (
                "Proyección de eventos de una captura real de laboratorio; "
                "no es tráfico de agente LLM"
            ),
        },
        "events": [_event_payload(event, "file", EVENTS_NAME) for event in replayed],
    }
    path = build / EVENTS_DIR / EVENTS_NAME
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    loaded = api.load_source(events_path=path)
    if [event.event_id for event in loaded] != [event.event_id for event in replayed]:
        raise DemoError("el fichero de eventos no conserva los event_id del replay")
    if any(set(event.features or {}) == set() for event in loaded):
        raise DemoError("el fichero de eventos perdió las features del artefacto")
    return path, loaded


def _model_path() -> Path | None:
    """Bundle instalado, si existe: la demo nunca entrena ni materializa un modelo."""
    return MODEL_DIR if MODEL_DIR.is_dir() else None


def _ml_status(events: list[Any]) -> tuple[str, dict[str, Any]]:
    """Inferencia opcional con el bundle instalado; nunca entrena nada."""
    from aigate.policy import api

    model = _model_path()
    evidence = api.ml_evidence(events, model)
    states = sorted({item.status for item in evidence.values()})
    if "ok" in states:
        status = "ok"
    elif "absent" in states or model is None:
        status = "absent"
    else:
        status = "incompatible"
    summary = {
        "status": status,
        "model": str(MODEL_DIR) if model else None,
        "states": states,
        "reasons": sorted(
            {item.reason for item in evidence.values() if item.status not in ("ok", "disabled")}
        ),
        "scored": sum(1 for item in evidence.values() if item.status == "ok"),
    }
    return status, summary


# --- política (MONITOR / SIMULATE) sobre los eventos de la demo ---------------------------


def _demo_rules() -> list[dict[str, Any]]:
    """Dos revisiones deterministas: permitir el endpoint de demo y bloquear el de prueba."""
    return [
        {
            "id": "wl-demo-api",
            "kind": "whitelist",
            "action": "ALLOW",
            "scope": f"agent:{POLICY_AGENT}",
            "reason": "endpoint de demo permitido por nombre exacto",
            "match": {"domain": [ALLOWED_HOST]},
        },
        {
            "id": "blk-demo-blocked",
            "kind": "blacklist",
            "action": "BLOCK",
            "scope": f"agent:{POLICY_AGENT}",
            "reason": "endpoint de prueba bloqueado por nombre exacto",
            "match": {"domain": [BLOCKED_HOST]},
        },
    ]


def _build_policy(build: Path, events: list[Any]) -> dict[str, Any]:
    """Almacén de demo propio + MONITOR y SIMULATE sobre los eventos de la captura."""
    from aigate.policy import api
    from aigate.policy.store import PolicyStore

    allow_rule, block_rule = _demo_rules()
    store = PolicyStore(build / POLICY_DIR)
    store.init()
    store.add_rule(allow_rule)
    baseline = store.save_draft(
        "demo de extremo a extremo: línea base de la demo pública"
    ).revision.id
    store.add_rule(block_rule)
    candidate = store.save_draft(
        "demo de extremo a extremo: bloqueo del endpoint de prueba"
    ).revision.id

    head = store.head()
    if head != candidate:  # pragma: no cover - defensa
        raise DemoError(f"revisión vigente {head}, se esperaba {candidate}")
    model = _model_path()
    monitor = api.run_monitor(store, candidate, events, model)
    simulate = api.run_simulate(store, baseline, candidate, events, model)
    actions = monitor["actions"]
    if not actions.get("ALLOW") or not actions.get("BLOCK"):
        raise DemoError(f"MONITOR no distingue las dos rutas de la demo: {actions}")
    if not simulate["transitions"]:
        raise DemoError("SIMULATE no mostró ninguna transición entre las dos revisiones")
    return {
        "store": POLICY_DIR,
        "baseline": baseline,
        "candidate": candidate,
        "monitor": {
            key: monitor[key] for key in ("mode", "revision", "events", "actions", "ml", "sources")
        },
        "monitor_decisions": [
            {
                "event_id": decision["event_id"],
                "action": decision["action"],
                "rule_id": decision["rule_id"],
                "basis": decision["basis"],
                "domain": decision["observed"]["domain"],
            }
            for decision in monitor["decisions"]
        ],
        "simulate": {
            "mode": simulate["mode"],
            "base": simulate["base"],
            "candidate": simulate["candidate"],
            "totals": simulate["totals"],
            "transitions": simulate["transitions"],
            "responsible_rules": simulate["responsible_rules"],
            "limitations": simulate["limitations"],
        },
    }


# --- publicación para la consola (mecanismo existente: bandeja de subidas) ---------------


def _publish_events(events_path: Path) -> dict[str, Any]:
    """Deja los eventos en la bandeja controlada de la consola, nombrados por contenido."""
    from aigate.application.services import ConsoleConfig, available_sources, store_upload

    config = ConsoleConfig.from_env()
    source = store_upload(config, EVENTS_NAME, events_path.read_bytes())
    listed = {item.id for item in available_sources(config)}
    if source.id not in listed:
        raise DemoError(f"la consola no lista la fuente publicada {source.id}")
    return {"source": source.id, "path": str(config.uploads_dir / source.key)}


# --- orquestación ------------------------------------------------------------------------


def _validate_out(out: Path) -> Path:
    target = out.expanduser().resolve()
    repo_root = ROOT.resolve()
    forbidden = [
        repo_root / "data" / "processed",
        repo_root / "data" / "manifests",
        repo_root / "models",
        repo_root / "src",
        repo_root / "scripts",
    ]
    for guard in forbidden:
        if target == guard or guard in target.parents:
            raise DemoError(f"--out no puede ser {target}: es una ruta del corpus o del código")
    return target


def _load_state(out: Path) -> dict[str, Any] | None:
    path = out / STATE_NAME
    if not path.is_file():
        return None
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        return None
    return state if isinstance(state, dict) else None


def _state_usable(state: dict[str, Any] | None, out: Path) -> bool:
    if not state or state.get("format") != STATE_FORMAT:
        return False
    result = state.get("result") or {}
    if set(result) != set(RESULT_KEYS) or not result.get("ok"):
        return False
    pcap = out / state.get("pcap", "")
    if not pcap.is_file() or hash_file(pcap) != result.get("pcap_sha256"):
        return False
    for key in ("manifest",):
        if not (out / state.get(key, "")).is_file():
            return False
    events_file = out / state.get("events", "")
    if not events_file.is_file():
        return False
    try:
        from aigate.policy import api

        loaded = api.load_source(events_path=events_file)
    except OSError, ValueError:
        return False
    return len(loaded) == result.get("events")


def _result_document(state: dict[str, Any]) -> dict[str, Any]:
    result = dict(state["result"])
    return {key: result[key] for key in RESULT_KEYS}


def _swap_into_place(build: Path, out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    trash = out.parent / f".{out.name}.old-{os.getpid()}"
    shutil.rmtree(trash, ignore_errors=True)
    if out.exists():
        os.replace(out, trash)
    os.replace(build, out)
    shutil.rmtree(trash, ignore_errors=True)


def _assemble(build: Path, target: Path, previous: dict[str, Any] | None) -> dict[str, Any]:
    """Construye la demo completa dentro de ``build`` y devuelve el resultado del contrato."""
    commands: list[dict[str, Any]] = []
    log(f"captura real de laboratorio en {build}")
    lab = _prepare_lab(build)
    pcap = build / CAPTURE_DIR / PCAP_NAME
    log(f"PCAP capturado: {pcap} ({lab['pcap_bytes']} bytes, sha256 {lab['pcap_sha256'][:16]}…)")

    verification = _verify_pcap(build, commands)
    lab["packets"] = verification["packets_read"]
    log(
        f"tcpdump -r leyó {verification['packets_read']} paquetes; "
        f"PCAPNG verificado ({verification['pcapng_conn_rows']} conexiones en Zeek)"
    )

    logdir = build / PROCESSED_DIR / SESSION_ID / "zeek"
    _run_zeek(pcap, logdir, commands)
    manifest = _build_manifest(build, lab, commands)
    inventory_path, rows = _build_inventory(build)
    features, flows = _build_features(build, rows)
    events_path, events = _build_events(build, manifest)
    ml_status, ml_summary = _ml_status(events)
    policy = _build_policy(build, events)
    published = _publish_events(events_path)
    replaced = "upload:" + (previous or {}).get("console_upload", "")
    if previous and replaced != published["source"]:
        for stale in _discard_console_copy(previous):
            log(f"retirada la copia anterior de la consola: {stale}")

    if verification["pcapng_conn_rows"] != rows[0]["conn"]:
        raise DemoError(
            "el PCAPNG no reproduce la misma captura: "
            f"{verification['pcapng_conn_rows']} conexiones frente a {rows[0]['conn']}"
        )

    report = {
        "provenance": PROVENANCE,
        "session_id": SESSION_ID,
        "generated_at_utc": utc_now(),
        "capture": {
            "pcap": f"{CAPTURE_DIR}/{PCAP_NAME}",
            "pcap_sha256": lab["pcap_sha256"],
            "pcapng": f"{CAPTURE_DIR}/{PCAPNG_NAME}",
            "bpf_filter": PCAP_FILTER,
            "namespace": lab["namespace"],
            "veth": {"host": VETH_HOST, "ns": VETH_NS},
            "host_ip": lab["host_ip"],
            "ns_ip": lab["ns_ip"],
            "started_at_utc": lab["started_at_utc"],
            "ended_at_utc": lab["ended_at_utc"],
            "scenarios": lab["scenarios"],
            "packets_read": verification["packets_read"],
            "pcapng_conn_rows": verification["pcapng_conn_rows"],
        },
        "zeek": {"logdir": f"{PROCESSED_DIR}/{SESSION_ID}/zeek", "rows": rows[0]},
        "manifest": f"{MANIFEST_DIR}/{SESSION_ID}.yaml",
        "inventory": INVENTORY_NAME,
        "features": features,
        "ml": ml_summary,
        "policy": policy,
        "consola": published,
        "commands": commands,
        "lab_commands": lab["commands"],
    }
    (build / REPORT_NAME).write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    provenance = {
        "kind": PROVENANCE,
        "session_id": SESSION_ID,
        "generated_at_utc": report["generated_at_utc"],
        "label": LABEL,
        "capture_kind": "control",
        "disclaimer": (
            "LAB_DEMO: captura real de laboratorio con clientes curl convencionales contra "
            "fixtures locales. No es tráfico de agente LLM ni procede de ningún corpus privado."
        ),
        "host": {
            "os": _os_release(),
            "kernel": os.uname().release,
            "architecture": os.uname().machine,
            "python": sys.version.split()[0],
        },
        "tools": {
            "zeek": _zeek_version(),
            "tcpdump": version_line([tool("tcpdump"), "--version"]),
            "unshare": version_line([tool("unshare"), "--version"]),
        },
        "pcap": f"{CAPTURE_DIR}/{PCAP_NAME}",
        "pcap_sha256": lab["pcap_sha256"],
        "tls_certificate": f"{CAPTURE_DIR}/tls-cert.pem",
        "timestamps": {
            "capture_started_at_utc": lab["started_at_utc"],
            "capture_ended_at_utc": lab["ended_at_utc"],
            "prepared_at_utc": report["generated_at_utc"],
        },
        "capture_commands": lab["commands"],
        "pipeline_commands": commands,
    }
    (build / CAPTURE_DIR / PROVENANCE_NAME).write_text(
        json.dumps(provenance, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    result = {
        "ok": True,
        "events": len(events),
        "pcap": str(target / CAPTURE_DIR / PCAP_NAME),
        "pcap_sha256": lab["pcap_sha256"],
        "manifest": str(target / MANIFEST_DIR / f"{SESSION_ID}.yaml"),
        "sessions": 1,
        "flows": int(rows[0]["conn"]),
        "features": bool(features["rows"] == int(rows[0]["conn"])),
        "ml": ml_status,
        "out": str(target),
        "provenance": PROVENANCE,
    }
    state = {
        "format": STATE_FORMAT,
        "provenance": PROVENANCE,
        "session_id": SESSION_ID,
        "created_at_utc": utc_now(),
        "pcap": f"{CAPTURE_DIR}/{PCAP_NAME}",
        "manifest": f"{MANIFEST_DIR}/{SESSION_ID}.yaml",
        "events": f"{EVENTS_DIR}/{EVENTS_NAME}",
        "inventory": INVENTORY_NAME,
        "policy": POLICY_DIR,
        "console_upload": published["source"].split(":", 1)[1],
        "pcapng": f"{CAPTURE_DIR}/{PCAPNG_NAME}",
        "result": result,
    }
    (build / STATE_NAME).write_text(
        json.dumps(state, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return result


def prepare(out: Path, force: bool) -> int:
    target = _validate_out(out)
    tool("tcpdump")
    tool("zeek")
    tool("unshare")
    tool("openssl")

    previous = _load_state(target)
    if not force:
        if _state_usable(previous, target):
            published = _publish_events(target / previous["events"])
            if published["source"] != f"upload:{previous.get('console_upload')}":
                log("la copia de la consola no coincide con el estado: se reconstruye la demo")
            else:
                log(f"demo reutilizada en {target} (sin volver a capturar)")
                print(json.dumps(_result_document(previous), ensure_ascii=False), flush=True)
                return 0

    build = target.parent / f".{target.name}.building-{os.getpid()}"
    shutil.rmtree(build, ignore_errors=True)
    build.mkdir(parents=True)
    try:
        result = _assemble(build, target, previous)
    except BaseException:
        shutil.rmtree(build, ignore_errors=True)
        raise
    _swap_into_place(build, target)
    log(f"demo lista en {target}")
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0


def _discard_console_copy(state: dict[str, Any] | None) -> list[str]:
    """Borra la copia publicada en la bandeja de la consola, solo si es la nuestra.

    El nombre es el hash del contenido: si el fichero ya no casa con su nombre, no
    lo escribió esta demo y no se toca.
    """
    name = (state or {}).get("console_upload")
    if not isinstance(name, str) or not name:
        return []
    from aigate.application.services import ConsoleConfig

    upload = ConsoleConfig.from_env().uploads_dir / name
    if upload.is_file() and hash_file(upload).startswith(upload.stem):
        upload.unlink()
        return [str(upload)]
    return []


def clean(out: Path) -> int:
    target = _validate_out(out)
    state = _load_state(target)
    removed = _discard_console_copy(state)
    for leftover in sorted(target.parent.glob(f".{target.name}.*")):
        if leftover.is_dir():
            shutil.rmtree(leftover, ignore_errors=True)
            removed.append(str(leftover))
    if target.exists():
        shutil.rmtree(target)
        removed.append(str(target))
    log(f"limpio: {', '.join(removed) if removed else 'nada que borrar'}")
    print(json.dumps({"ok": True, "out": str(target), "removed": removed}), flush=True)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="demo_walkthrough.py",
        description="Demo de extremo a extremo reproducible de AIGate desde una captura real",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    for name, description in (
        ("prepare", "captura, procesa y verifica la demo (idempotente)"),
        ("clean", "borra únicamente los artefactos de la demo"),
    ):
        sub = subparsers.add_parser(name, help=description, description=description)
        sub.add_argument(
            "--out",
            default=str(DEFAULT_OUT),
            help=f"directorio de la demo (por defecto {DEFAULT_OUT})",
        )
        if name == "prepare":
            sub.add_argument(
                "--force",
                action="store_true",
                help="vuelve a capturar aunque la demo ya esté completa",
            )
    hidden = subparsers.add_parser("_lab")
    hidden.add_argument("config")
    args = parser.parse_args(argv)

    try:
        if args.command == "_lab":
            return lab_main(args.config)
        if args.command == "clean":
            return clean(Path(args.out))
        return prepare(Path(args.out), args.force)
    except DemoError as error:
        print(f"demo_walkthrough: {error}", file=sys.stderr, flush=True)
        return 2
    except (OSError, ValueError, RuntimeError) as error:
        # Errores de contrato de los módulos existentes (DatasetError, EvidenceError,
        # StoreError, jsonschema…): mensaje accionable, no una traza críptica.
        print(f"demo_walkthrough: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
        return 2
    except KeyboardInterrupt:  # pragma: no cover - interactivo
        print("demo_walkthrough: interrumpido", file=sys.stderr, flush=True)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
