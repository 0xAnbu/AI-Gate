#!/usr/bin/env python3
"""FIXTURE del laboratorio de red: proceso de prueba que representa al agente en su namespace.

No es un agente de IA. Se lanza dentro del namespace dedicado como el usuario ordinario
(``scripts/lab_setup.sh up``) y deja que un cliente sin privilegios le pida conexiones
**nuevas** desde ese namespace, hechas por él mismo o por un **hijo** persistente:

    python fixtures/agent_probe.py --socket RUN/agent.sock --info RUN/agent.json

* ``RUN/agent.json``: ``{pid, starttime, child_pid, child_starttime, uid, netns}``.
* ``RUN/agent.sock`` (0600): una petición JSON por conexión,
  ``{"host": "10.203.7.1", "port": 18080, "via": "agent"|"child", "timeout": 2.0}`` →
  ``{"ok", "outcome", "http_status", "elapsed_ms", "pid"}``. ``outcome`` es ``connected``,
  ``timeout``, ``refused`` u ``error``.

Solo biblioteca estándar; sin privilegios propios.
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path


def probe(host: str, port: int, timeout: float) -> dict:
    """One new TCP connection plus ``GET /health``; the outcome says why it failed."""
    started = time.monotonic()
    result = {"ok": False, "outcome": "error", "http_status": None, "pid": os.getpid()}
    try:
        with socket.create_connection((host, port), timeout=timeout) as conn:
            conn.sendall(b"GET /health HTTP/1.0\r\nHost: fixture\r\n\r\n")
            status_line = conn.makefile("rb").readline().decode("latin-1").split()
            result |= {"ok": True, "outcome": "connected"}
            if len(status_line) >= 2 and status_line[1].isdigit():
                result["http_status"] = int(status_line[1])
    except TimeoutError:
        result["outcome"] = "timeout"
    except ConnectionRefusedError:
        result["outcome"] = "refused"
    except OSError as error:
        result["outcome"] = f"error:{error.errno}"
    result["elapsed_ms"] = round((time.monotonic() - started) * 1000, 1)
    return result


def starttime(pid: int) -> int:
    raw = Path(f"/proc/{pid}/stat").read_text()
    return int(raw[raw.rindex(")") + 2 :].split()[19])


def worker() -> int:
    """Child: one JSON request per stdin line, one JSON result per stdout line."""
    for line in sys.stdin:
        request = json.loads(line)
        print(
            json.dumps(probe(request["host"], int(request["port"]), float(request["timeout"]))),
            flush=True,
        )
    return 0


def serve(socket_path: Path, info_path: Path) -> int:
    child = subprocess.Popen(
        [sys.executable, os.path.abspath(__file__), "--worker"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    info = {
        "fixture": "agent_probe del laboratorio de red (no es un agente de IA)",
        "pid": os.getpid(),
        "starttime": starttime(os.getpid()),
        "child_pid": child.pid,
        "child_starttime": starttime(child.pid),
        "uid": os.getuid(),
        "netns": os.readlink("/proc/self/ns/net"),
    }
    socket_path.unlink(missing_ok=True)
    old_umask = os.umask(0o177)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(str(socket_path))
    os.umask(old_umask)
    server.listen(4)
    tmp = info_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(info) + "\n")
    os.replace(tmp, info_path)
    try:
        while True:
            conn, _ = server.accept()
            with conn:
                request = json.loads(conn.makefile("rb").readline())
                if request.get("via") == "child":
                    child.stdin.write(json.dumps(request) + "\n")
                    child.stdin.flush()
                    answer = child.stdout.readline()
                else:
                    answer = json.dumps(
                        probe(request["host"], int(request["port"]), float(request["timeout"]))
                    )
                conn.sendall(answer.encode() + b"\n")
    finally:
        child.terminate()
        socket_path.unlink(missing_ok=True)


def ask(socket_path: str | Path, host: str, port: int, via: str, timeout: float = 2.0) -> dict:
    """Client side (ordinary user, host namespace): ask the agent or its child to connect."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(timeout + 5)
        conn.connect(str(socket_path))
        payload = {"host": host, "port": port, "via": via, "timeout": timeout}
        conn.sendall(json.dumps(payload).encode() + b"\n")
        return json.loads(conn.makefile("rb").readline())


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--socket")
    parser.add_argument("--info")
    parser.add_argument("--worker", action="store_true")
    args = parser.parse_args(argv)
    if args.worker:
        return worker()
    if not (args.socket and args.info):
        parser.error("--socket y --info son obligatorios")
    return serve(Path(args.socket), Path(args.info))


if __name__ == "__main__":
    raise SystemExit(main())
