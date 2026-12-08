#!/usr/bin/env python3
"""Laboratorio E8 con kernel y nftables reales **sin sudo** (namespace de usuario).

Dos usos, ambos desde la raíz del repositorio:

``walkthrough`` — recorrido de la consola sin navegador, a través de los mismos servicios que
usa la web (:class:`aigate.dashboard.Console`, registro persistente y verificación)::

    unshare -rnm --fork .venv/bin/python scripts/e8_userns_lab.py walkthrough --out F.json

``serve`` — la consola web real (Streamlit, ``python -m aigate.dashboard``) dentro del
laboratorio, accesible desde un navegador del host por un puente local::

    .venv/bin/python scripts/e8_userns_lab.py serve --port 8599     # abre http://127.0.0.1:8599

``serve`` lanza ``unshare -rnm --fork`` consigo mismo (``_inner``): dentro se reproduce la
topología de ``scripts/e7_lab.sh`` (``scripts/e7_userns_lab.build``) y la consola arranca con
``AIGATE_ENFORCER_TRANSPORT=userns-lab`` (núcleo :class:`Enforcer` en proceso, nft real). La
consola escucha en 127.0.0.1 **dentro** del namespace; el proceso exterior reenvía
127.0.0.1:PORT del host a un socket Unix privado (0600) que el interior conecta con la consola.

Qué **no** prueba: la frontera sudo/sudoers, la configuración de root, el namespace real del
host ni su firewall. Eso sigue siendo la validación privilegiada (``docs/HANDOFF.md``).
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import multiprocessing
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))

import e7_userns_lab as e7  # noqa: E402

from aigate.application import config as config_module  # noqa: E402
from aigate.application.facade import Console  # noqa: E402
from aigate.application.services import revisions as revisions_service  # noqa: E402
from aigate.application.services import simulation as sim_service  # noqa: E402
from aigate.application.services import sources as sources_service  # noqa: E402
from aigate.application.services import traffic as traffic_service  # noqa: E402
from aigate.application.services import verification  # noqa: E402
from aigate.application.services.operations import ConfirmationError  # noqa: E402
from aigate.enforcement import demo  # noqa: E402
from aigate.enforcement.client import (  # noqa: E402
    EnforcementUnavailable,
    LocalTransport,
    expected_effective,
)
from aigate.enforcement.engine_nft import NftEngine  # noqa: E402
from aigate.enforcement.helper import HELPER_VERSION, Enforcer  # noqa: E402
from aigate.policy.store import PolicyStore  # noqa: E402

LAB_EVENTS = "events-lab-e7.json"


def setup(tmp: Path) -> tuple[dict, config_module.ConsoleConfig]:
    lab = e7.build(tmp)
    config_path = tmp / "enforcer.json"
    config_path.write_text(json.dumps(lab["config"]), encoding="utf-8")
    cfg = config_module.ConsoleConfig(
        root=ROOT,
        store_dir=tmp / "policy",
        console_dir=tmp / "console",
        run_dir=lab["run_dir"],
        transport="userns-lab",
        lab_config=config_path,
    )
    return lab, cfg


class Recorder:
    def __init__(self) -> None:
        self.checks: list[dict[str, Any]] = []
        self.timeline: list[dict[str, Any]] = []

    def step(self, name: str, data: Any) -> Any:
        self.timeline.append({"at": time.strftime("%H:%M:%S"), "step": name, "data": data})
        return data

    def check(self, criterion: str, name: str, passed: bool, detail: Any = None) -> bool:
        self.checks.append(
            {"criterion": criterion, "check": name, "passed": bool(passed), "detail": detail}
        )
        return passed


def verdict(evidence: dict, kind: str, port: str) -> dict:
    return next(v for v in evidence["verdicts"] if v["kind"] == kind and v["port"] == port)


class FlakyTransport:
    """Fault injection: timeout before (or after) delegating to the real core."""

    def __init__(self, inner: LocalTransport, deliver: bool):
        self.inner, self.deliver = inner, deliver

    def call(self, request: dict[str, Any]) -> dict[str, Any]:
        if self.deliver:
            self.inner.call(request)
        raise EnforcementUnavailable("transport_timeout", "fallo inyectado (laboratorio E8)")


def _confirm_in_child(cfg: config_module.ConsoleConfig, conf_id: str, queue) -> None:
    try:
        operation = Console(cfg).confirm(conf_id)
        queue.put({"op": operation["id"], "state": operation["state"]})
    except Exception as error:  # noqa: BLE001 - se informa al proceso padre
        queue.put({"error": f"{type(error).__name__}: {error}"})


def walkthrough(tmp: Path) -> dict[str, Any]:
    lab, cfg = setup(tmp)
    rec = Recorder()
    holder = lab["holder"].pid
    try:
        foreign_before, host_before = e7.foreign_listing(holder), e7.host_listing()
        console = Console(cfg)
        store = console.store
        lab_cfg = cfg.lab()

        # H.1.1 — línea base: ambos servicios accesibles antes de cualquier regla.
        console.refresh_status()
        base = rec.step("verify:baseline", verification.run(console))
        rec.check(
            "H.1.1",
            "línea base: agente, hijo y externo alcanzan 18080 y 18443 sin filtro AIGate",
            all(v["verified"] for v in base["verdicts"]),
            base["verdicts"],
        )

        # H.1.2-5 — reglas desde el almacén (las mismas llamadas que el editor), simular, guardar.
        rules = demo.revision_rules(lab_cfg)["nominal"]
        version = store.draft()["version"]
        store.add_rule(rules[1], expected_version=version)
        store.add_rule(rules[0], expected_version=version + 1)
        loaded = traffic_service.load_traffic(cfg, sources_service.Source("fixture", LAB_EVENTS, LAB_EVENTS))
        sim = rec.step("simulate", sim_service.simulate(store, "head", loaded, None))
        rec.check(
            "F12/H.1.4",
            "simulación: ALLOW→BLOCK en 18443 del agente; plan accept antes de drop",
            sim["impact"]["transitions"].get("ALLOW→BLOCK") == 3
            and sim["plan"]["install_order"] == ["wl-lab-allowed", "bl-lab-host"],
            {"transitions": sim["impact"]["transitions"], "plan": sim["plan"]["install_order"]},
        )
        draft = store.draft()
        saved = store.save_draft(
            "E8: blacklist 10.203.7.1 + excepción TCP/18080",
            expected_head=draft["base"],
            expected_version=draft["version"],
        ).revision
        status_saved = console.refresh_status()
        rec.check(
            "F14",
            "guardar la revisión no cambia el estado efectivo",
            status_saved["response"]["current"]["effective"] is None,
            status_saved["response"]["current"]["token"],
        )

        # H.1.6-7 — previsualizar, confirmar y aplicar (doble clic incluido).
        token0 = expected_effective(status_saved["response"])
        conf = rec.step("prepare:apply", console.prepare("apply", saved.id))
        first = console.confirm(conf["id"])
        second = console.confirm(conf["id"])  # doble clic / rerun / recarga
        applied = rec.step("status:applied", console.status_view())
        current = applied["record"]["response"]["current"]
        rec.check(
            "F17",
            "doble confirmación → una sola operación y una sola transición",
            first["id"] == second["id"]
            and first["state"] == "success"
            and current["generation"] == token0["generation"] + 1
            and len(console.journal.operations()) == 1,
            {"first": first["state"], "second": second["state"], "gen": current["generation"]},
        )
        rec.check(
            "C05",
            "revisión efectiva reconciliada por id, digest y plan",
            applied["correlation"]["state"] == "reconciled"
            and current["effective"]["digest"] == saved.digest,
            applied["correlation"],
        )

        # H.1.8-12 — verificación independiente.
        blocked = rec.step("verify:applied", verification.run(console))
        rec.check(
            "F30",
            "excepción TCP/18080: agente e hijo conectan y el accept cuenta",
            verdict(blocked, "exception", "allowed")["verified"],
            verdict(blocked, "exception", "allowed"),
        )
        rec.check(
            "F31",
            "bloqueo TCP/18443 verificado: timeout agente+hijo, drop crece, externo llega, "
            "línea base previa, token estable",
            verdict(blocked, "block", "blocked")["verified"],
            verdict(blocked, "block", "blocked"),
        )
        rec.check(
            "F32",
            "control externo alcanza el mismo destino bloqueado",
            verdict(blocked, "external_control", "blocked")["verified"],
            blocked["probes"]["external_blocked"],
        )

        # F28 — mismo id, distinto digest (otro almacén): discrepancia visible.
        other = PolicyStore(tmp / "other-store")
        other.init()
        other.save_rules([rules[1]], "otro contenido con el mismo id", expected_head=None)
        mismatch = revisions_service.correlate(other, cfg.agent, applied["record"]["response"])
        rec.check(
            "F28",
            "mismo id r0001 con otro digest → discrepancia",
            mismatch["state"] == "mismatch",
            mismatch,
        )

        # H.1.13-14 — revertir y comprobar la recuperación.
        conf_rb = console.prepare("rollback")
        reverted = rec.step("rollback", console.confirm(conf_rb["id"]))
        recovered = rec.step("verify:recovered", verification.run(console))
        rec.check(
            "F33",
            "rollback: sin revisión efectiva y conectividad recuperada para agente e hijo",
            reverted["state"] == "success"
            and recovered["effective"] is None
            and all(v["verified"] for v in recovered["verdicts"]),
            recovered["verdicts"],
        )

        # F19 — reinicio entre persistir y enviar: otra instancia envía la MISMA petición.
        console.refresh_status()
        conf = console.prepare("apply", saved.id)
        operation, created = console.journal.consume(conf["id"])
        restarted = Console(cfg)
        pending = restarted.journal.unresolved(cfg.agent)
        resumed = restarted.dispatch(operation["id"])
        rec.check(
            "F19",
            "tras reiniciar, la operación persistida se recupera y se envía una vez",
            created
            and [p["id"] for p in pending] == [operation["id"]]
            and resumed["state"] == "success"
            and resumed["response"]["request_id"] == operation["request"]["request_id"],
            {"state": resumed["state"], "request_id": operation["request"]["request_id"]},
        )
        gen_applied = resumed["response"]["current"]["generation"]

        # F20 — timeout antes de ejecutar: desconocido → reenvío idéntico ejecuta una vez.
        restarted.refresh_status()
        conf = restarted.prepare("cleanup")
        inner = restarted.client().transport
        restarted._transport = FlakyTransport(inner, deliver=False)
        lost = restarted.confirm(conf["id"])
        blocked_new = None
        try:
            restarted.journal.consume(
                restarted.journal.prepare(
                    "cleanup",
                    cfg.agent,
                    lambda rid: {"op": "cleanup", "agent": cfg.agent, "request_id": rid},
                    {},
                )["id"]
            )
        except ConfirmationError as error:
            blocked_new = error.code
        restarted._transport = inner
        settled = restarted.dispatch(lost["id"])
        rec.check(
            "F20",
            "timeout antes de ejecutar: resultado desconocido, nueva confirmación bloqueada, "
            "reenvío idéntico ejecuta la transición una vez",
            lost["state"] == "unknown"
            and blocked_new == "operation_pending"
            and settled["state"] == "success"
            and not settled["response"].get("replayed")
            and settled["response"]["current"]["generation"] == gen_applied + 1,
            {"lost": lost["state"], "new": blocked_new, "settled": settled["state"]},
        )

        # F21/F23 — timeout después de ejecutar: el reenvío devuelve la respuesta histórica.
        restarted.refresh_status()
        conf = restarted.prepare("apply", saved.id)
        restarted._transport = FlakyTransport(inner, deliver=True)
        lost = restarted.confirm(conf["id"])
        restarted._transport = inner
        settled = restarted.dispatch(lost["id"])
        restarted.refresh_status()
        gen_now = restarted.status_view()["record"]["response"]["current"]["generation"]
        rec.check(
            "F21/F23",
            "timeout después de ejecutar: sin segunda transición; respuesta histórica marcada "
            "y estado actual separado",
            lost["state"] == "unknown"
            and settled["response"].get("replayed") is True
            and settled["response"].get("historical") is True
            and gen_now == gen_applied + 2,
            {"generation": gen_now, "replayed": settled["response"].get("replayed")},
        )

        # F18 — dos procesos confirman la misma confirmación a la vez.
        conf = restarted.prepare("rollback")
        ctx = multiprocessing.get_context("fork")
        queue = ctx.Queue()
        procs = [
            ctx.Process(target=_confirm_in_child, args=(cfg, conf["id"], queue)) for _ in range(2)
        ]
        for p in procs:
            p.start()
        results = [queue.get(timeout=60) for _ in procs]
        for p in procs:
            p.join(timeout=30)
        restarted.refresh_status()
        gen_after = restarted.status_view()["record"]["response"]["current"]["generation"]
        ops_for_conf = [o for o in restarted.journal.operations(None) if o["id"] == conf["id"]]
        rec.check(
            "F18",
            "confirmación concurrente consumida una sola vez: una operación, una transición",
            len(ops_for_conf) == 1 and gen_after == gen_now + 1,
            {"results": results, "generation": gen_after},
        )

        # F22 — ABA: una confirmación preparada antes de A→B→A no se puede enviar.
        restarted.refresh_status()
        old = restarted.prepare("apply", saved.id)
        for kind, ref in (("apply", saved.id), ("rollback", None)):
            restarted.refresh_status()
            restarted.confirm(restarted.prepare(kind, ref)["id"])
        restarted.refresh_status()
        try:
            restarted.confirm(old["id"])
            local = "enviada"
        except config_module.ConsoleError as error:
            local = str(error)
        helper_reply = restarted.client().send(old["request"])
        rec.check(
            "F22",
            "token ABA obsoleto: la consola invalida la confirmación y el helper la rechaza",
            "invalidada" in local
            and (helper_reply.get("error") or {}).get("code") == "stale_request",
            {"console": local, "helper": (helper_reply.get("error") or {}).get("code")},
        )

        # F29 — revisión vacía que retira bloqueos: exige reconocimiento explícito.
        restarted.refresh_status()
        restarted.confirm(restarted.prepare("apply", saved.id)["id"])
        empty = store.save_rules([], "E8: revisión vacía", expected_head=store.head())
        restarted.refresh_status()
        conf = restarted.prepare("apply", empty.id)
        try:
            restarted.confirm(conf["id"])
            refused = False
        except config_module.ConsoleError:
            refused = True
        done = restarted.confirm(conf["id"], acknowledged_removal=True)
        rec.check(
            "F29",
            "revisión vacía: retirada advertida y rechazada sin reconocimiento",
            conf["context"]["removes_all"] and refused and done["state"] == "success",
            {"removes_all": conf["context"]["removes_all"], "state": done["state"]},
        )

        # F37 — cambio concurrente del estado efectivo durante la sonda → inconclusa.
        restarted.refresh_status()
        restarted.confirm(restarted.prepare("apply", saved.id)["id"])
        original = verification.probe_round

        def probe_with_change(lab_conf):
            result = original(lab_conf)
            other_console = Console(cfg)
            other_console.refresh_status()
            other_console.confirm(other_console.prepare("rollback")["id"])
            return result

        verification.probe_round = probe_with_change
        try:
            racy = rec.step("verify:racy", verification.run(restarted))
        finally:
            verification.probe_round = original
        rec.check(
            "F37",
            "cambio de revisión efectiva durante la sonda → evidencia inconclusa",
            racy["stable"] is False
            and not any(v["verified"] for v in racy["verdicts"] if v["kind"] != "external_control"),
            {"tokens": [racy["token_before"], racy["token_after"]], "verdicts": racy["verdicts"]},
        )

        # F25 — namespace incorrecto: el host como namespace del agente → APPLY no disponible.
        wrong = dict(lab["config"])
        wrong["state_dir"] = str(tmp / "state-wrong")
        wrong["agents"] = {
            "lab-agent": lab["config"]["agents"]["lab-agent"]
            | {"netns_path": lab["config"]["host_netns_path"]}
        }
        wrong_console = Console(
            config_module.ConsoleConfig(**{**cfg.__dict__, "console_dir": tmp / "console-wrong"}),
            LocalTransport(Enforcer(wrong, NftEngine(wrong["nft_path"])), os.getuid()),
        )
        record = wrong_console.refresh_status()
        rec.check(
            "F25",
            "namespace del host configurado como agente → rechazo y APPLY no disponible",
            (record["response"].get("error") or {}).get("code") == "scope_host_netns"
            and not wrong_console.status_view()["apply_ready"],
            record["response"].get("error"),
        )

        # Limpieza propia y preservación (F26).
        restarted.refresh_status()
        restarted.confirm(restarted.prepare("cleanup")["id"])
        rec.check(
            "F26",
            "tabla ajena del namespace y ruleset del host simulado intactos",
            e7.foreign_listing(holder) == foreign_before and e7.host_listing() == host_before,
        )
        operations = [o["state"] for o in restarted.journal.operations(None)]
        rec.check(
            "C03",
            "ninguna operación queda sin resolver",
            not restarted.journal.unresolved(cfg.agent),
            operations,
        )
    finally:
        for proc in (lab["agent"], lab["holder"]):
            proc.kill()
    return {
        "environment": "namespace de usuario (unshare -rnm), kernel y nft reales, sin sudo",
        "kernel": os.uname().release,
        "nft": e7.sh("nft", "--version").strip(),
        "helper_version": HELPER_VERSION,
        "passed": all(c["passed"] for c in rec.checks),
        "checks": rec.checks,
        "timeline": rec.timeline,
    }


# --- consola web en el laboratorio -------------------------------------------------------------


async def _pump(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except ConnectionError, OSError:
        pass
    finally:
        writer.close()


async def _bridge(listen, connect) -> None:
    async def handle(reader, writer):
        try:
            up_reader, up_writer = await connect()
        except OSError:
            writer.close()
            return
        await asyncio.gather(_pump(reader, up_writer), _pump(up_reader, writer))

    server = await listen(handle)
    stop = asyncio.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):  # salida ordenada → «finally» limpia el lab
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    await stop.wait()
    server.close()  # sin wait_closed: un navegador abierto no debe impedir la limpieza


def inner(sock: Path, ready: Path) -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # para que «finally» limpie
    tmp = Path(tempfile.mkdtemp(prefix="aigate-e8-web-"))
    lab, cfg = setup(tmp)
    env = os.environ | {
        config_module.TRANSPORT_ENV: "userns-lab",
        config_module.LAB_CONFIG_ENV: str(cfg.lab_config),
        config_module.RUN_DIR_ENV: str(cfg.run_dir),
        config_module.CONSOLE_ENV: str(cfg.console_dir),
        "AIGATE_POLICY_STORE": str(cfg.store_dir),
    }
    web = subprocess.Popen(
        [sys.executable, "-m", "aigate.api", "--port", "8501"], cwd=ROOT, env=env
    )
    try:
        deadline = time.monotonic() + 60
        while demo.external_probe("127.0.0.1", 8501, 0.5)["outcome"] != "connected":
            if time.monotonic() > deadline or web.poll() is not None:
                raise RuntimeError("la consola no arrancó")
            time.sleep(0.3)
        old = os.umask(0o177)

        async def listen(handle):
            server = await asyncio.start_unix_server(handle, path=str(sock))
            os.umask(old)
            ready.write_text(
                json.dumps({"tmp": str(tmp), "run_dir": str(cfg.run_dir), "pid": os.getpid()})
            )
            return server

        asyncio.run(_bridge(listen, lambda: asyncio.open_connection("127.0.0.1", 8501)))
    finally:
        web.terminate()
        for proc in (lab["agent"], lab["holder"]):
            proc.kill()
    return 0


def serve(port: int) -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    work = Path(tempfile.mkdtemp(prefix="aigate-e8-bridge-"))
    sock, ready = work / "web.sock", work / "ready.json"
    child = subprocess.Popen(
        [
            "unshare",
            "-rnm",
            "--fork",
            "--kill-child=SIGTERM",  # el interior limpia (finally) si el exterior termina
            sys.executable,
            __file__,
            "_inner",
            str(sock),
            str(ready),
        ],
        cwd=ROOT,
    )
    deadline = time.monotonic() + 120
    while not ready.exists():
        if child.poll() is not None or time.monotonic() > deadline:
            print("e8_userns_lab: el laboratorio no arrancó", file=sys.stderr)
            return 1
        time.sleep(0.3)
    print(f"Consola E8 (laboratorio userns): http://127.0.0.1:{port}  {ready.read_text()}")
    sys.stdout.flush()

    async def listen(handle):
        return await asyncio.start_server(handle, "127.0.0.1", port)

    try:
        asyncio.run(_bridge(listen, lambda: asyncio.open_unix_connection(str(sock))))
    except KeyboardInterrupt:
        pass
    finally:
        # unshare bloquea SIGTERM mientras espera: se avisa al proceso interior, que limpia.
        with contextlib.suppress(OSError, ValueError, KeyError):
            os.kill(json.loads(ready.read_text())["pid"], signal.SIGTERM)
        child.wait(timeout=30)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    walk = sub.add_parser("walkthrough")
    walk.add_argument("--out")
    srv = sub.add_parser("serve")
    srv.add_argument("--port", type=int, default=8599)
    hidden = sub.add_parser("_inner")
    hidden.add_argument("sock", type=Path)
    hidden.add_argument("ready", type=Path)
    args = parser.parse_args(argv)
    if args.command == "serve":
        return serve(args.port)
    if args.command == "_inner":
        return inner(args.sock, args.ready)
    result = walkthrough(Path(tempfile.mkdtemp(prefix="aigate-e8-userns-")))
    text = json.dumps(result, indent=2, ensure_ascii=False, default=str)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    for check in result["checks"]:
        print(f"[{'ok' if check['passed'] else 'FALLO'}] {check['criterion']}: {check['check']}")
    print(f"E8 recorrido: {'PASS' if result['passed'] else 'FAIL'}")
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
