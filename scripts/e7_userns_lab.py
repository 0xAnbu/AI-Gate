#!/usr/bin/env python3
"""Laboratorio E7 con kernel real **sin sudo**, dentro de un namespace de usuario.

Uso (desde la raíz del repositorio)::

    unshare -rnm --fork .venv/bin/python scripts/e7_userns_lab.py [--out FICHERO.json]

``unshare -rnm`` crea un namespace de usuario (uid 0 solo dentro de él), de red y de
montaje. Dentro se reproduce la topología de ``scripts/e7_lab.sh``: un namespace «host»
simulado con el fixture HTTP en 10.203.7.1 (dos puertos) y un namespace del agente con
``veth-n-e7`` 10.203.7.2, el FIXTURE ``agent_probe.py`` y su hijo, y una tabla ajena
``inet lab_foreign``. El núcleo privilegiado (:class:`Enforcer`) se ejecuta en proceso con
``nft`` real y se usa a través de la misma fachada que E8.

Qué **no** prueba: la frontera ``sudo``/sudoers, la configuración propiedad de root, el
namespace real del host ni el firewall del host real. Eso es la validación privilegiada
(``scripts/e7_lab.sh`` + ``scripts/enforcer_install.sh`` + ``scripts/e7_demo.py``).

Además del recorrido común (:mod:`aigate.enforcement.demo`), ejecuta escenarios adversos que
solo pueden prepararse controlando la configuración o inyectando fallos (correctivo E7.1):
fallo entre kernel y registro con reintento, tabla propia alterada, restauración que no se
verifica, tabla ajena durante la recuperación y durante operaciones ordinarias, namespace
sustituido entre validar y aplicar, operación pendiente con namespace recreado y ``rebind``,
namespace del host (también con pendiente), uid no autorizado y estado persistido de E7.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from aigate.enforcement import demo  # noqa: E402
from aigate.enforcement.client import (  # noqa: E402
    EnforcementClient,
    LocalTransport,
    agent_process,
    expected_effective,
)
from aigate.enforcement.engine_nft import NftEngine  # noqa: E402
from aigate.enforcement.helper import (  # noqa: E402
    HELPER_VERSION,
    Enforcer,
    SimulatedCrash,
)
from aigate.policy.store import PolicyStore  # noqa: E402

NS_IFACE, HOST_IFACE = "veth-n-e7", "veth-h-e7"
HOST_IP, NS_IP = "10.203.7.1", "10.203.7.2"
FOREIGN = """table inet lab_foreign {
  comment "regla ajena de laboratorio: AIGate no debe tocarla"
  chain out {
    type filter hook output priority 10; policy accept;
    counter comment "ajena"
  }
}
"""


def sh(*args: str, **kwargs) -> str:
    return subprocess.run(args, check=True, capture_output=True, text=True, **kwargs).stdout


def ns(pid: int, *args: str, **kwargs) -> str:
    return sh("nsenter", "-t", str(pid), "-n", "--", *args, **kwargs)


def new_netns() -> subprocess.Popen:
    holder = subprocess.Popen(["unshare", "-n", "--", "sleep", "infinity"])
    deadline = time.monotonic() + 5
    while os.readlink(f"/proc/{holder.pid}/ns/net") == os.readlink("/proc/self/ns/net"):
        if time.monotonic() > deadline:
            raise RuntimeError("no se creó el namespace del agente")
        time.sleep(0.02)
    return holder


def bind(target: Path, pid: int) -> None:
    target.touch(exist_ok=True)
    sh("mount", "--bind", f"/proc/{pid}/ns/net", str(target))


def build(tmp: Path) -> dict:
    sh("ip", "link", "set", "lo", "up")
    holder = new_netns()
    sh(
        "ip",
        "link",
        "add",
        HOST_IFACE,
        "type",
        "veth",
        "peer",
        "name",
        NS_IFACE,
        "netns",
        str(holder.pid),
    )
    sh("ip", "addr", "add", f"{HOST_IP}/30", "dev", HOST_IFACE)
    sh("ip", "link", "set", HOST_IFACE, "up")
    ns(holder.pid, "ip", "addr", "add", f"{NS_IP}/30", "dev", NS_IFACE)
    ns(holder.pid, "ip", "link", "set", NS_IFACE, "up")
    ns(holder.pid, "ip", "link", "set", "lo", "up")
    ns(holder.pid, "nft", "-f", "-", input=FOREIGN)
    netns_dir = tmp / "netns"
    netns_dir.mkdir()
    bind(netns_dir / "aigate-e7", holder.pid)
    run_dir = tmp / "run"
    run_dir.mkdir()
    agent = subprocess.Popen(
        [
            "nsenter",
            "-t",
            str(holder.pid),
            "-n",
            "--",
            sys.executable,
            str(ROOT / "fixtures/agent_probe.py"),
            "--socket",
            str(run_dir / "agent.sock"),
            "--info",
            str(run_dir / "agent.json"),
        ],
    )
    deadline = time.monotonic() + 10
    while not (run_dir / "agent.json").exists():
        if time.monotonic() > deadline:
            raise RuntimeError("el fixture del agente no arrancó")
        time.sleep(0.05)
    config = {
        "format": 1,
        "authorized_uid": os.getuid(),
        "state_dir": str(tmp / "state"),
        "host_netns_path": f"/proc/{os.getpid()}/ns/net",
        "nft_path": shutil.which("nft"),
        "agents": {
            "lab-agent": {
                "netns_path": str(netns_dir / "aigate-e7"),
                "perimeter_iface": NS_IFACE,
                "uid": os.getuid(),
            }
        },
    }
    return {
        "holder": holder,
        "agent": agent,
        "config": config,
        "run_dir": run_dir,
        "netns_dir": netns_dir,
    }


def foreign_listing(holder: int) -> str:
    return ns(holder, "nft", "-s", "list", "table", "inet", "lab_foreign")


def host_listing() -> str:
    return sh("nft", "-s", "list", "ruleset")


def own_table(holder: int) -> str:
    try:
        return ns(holder, "nft", "-s", "list", "table", "inet", "aigate_policy")
    except subprocess.CalledProcessError:
        return ""


class NoopWritesRunner(NftEngine):
    """Fault injection: after ``broken = True``, ``nft -f`` pretends success and does nothing."""

    broken = False

    def run(self, pin, args, script=None):
        if self.broken and args[:1] == ["-f"]:
            return ""
        return super().run(pin, args, script)


def scenarios(lab: dict, tmp: Path) -> dict:
    base_cfg, holder = lab["config"], lab["holder"].pid
    info = json.loads((lab["run_dir"] / "agent.json").read_text())
    process = agent_process(info["pid"])
    store = PolicyStore(tmp / "store2")
    store.init()
    rules = demo.revision_rules(demo.LabConfig())
    r1 = store.save_rules(rules["nominal"], "nominal", expected_head=None).id
    r2 = store.save_rules(rules["conflict"], "conflicto", expected_head=r1).id
    netns_path = Path(base_cfg["agents"]["lab-agent"]["netns_path"])
    out: dict = {}

    def cfg(name: str, **agent: str) -> dict:
        copy = json.loads(json.dumps(base_cfg))
        copy["state_dir"] = str(tmp / f"state-{name}")
        copy["agents"]["lab-agent"] |= agent
        return copy

    def client(conf, hooks=None, uid=None, runner=None) -> EnforcementClient:
        uid = os.getuid() if uid is None else uid
        runner = runner or NftEngine(conf["nft_path"])
        return EnforcementClient(
            store, "lab-agent", LocalTransport(Enforcer(conf, runner, hooks=hooks), uid)
        )

    def crash_after(action=None, point: str = "after_kernel"):
        def hook():
            if action:
                action()
            raise SimulatedCrash(point)

        return {point: hook}

    def reset_kernel(pid: int = holder) -> None:
        if own_table(pid):
            ns(pid, "nft", "delete", "table", "inet", "aigate_policy")

    def intruder() -> None:
        ns(holder, "nft", "add", "rule", "inet", "aigate_policy", "egress", "counter")

    def foreign_table(pid: int = holder) -> None:
        reset_kernel(pid)
        ns(pid, "nft", "add", "table", "inet", "aigate_policy", '{ comment "OTRA" ; }')

    # T09/T14/T17 — fallo entre kernel y registro; reapertura; reintento idéntico; histórico.
    c1 = cfg("crash")
    request = client(c1).prepare_apply(
        r1, expected_effective(client(c1).status()), process, "crash-req"
    )
    try:
        client(c1, crash_after()).send(request)
        raised = False
    except SimulatedCrash:
        raised = True
    reopened = client(c1).status()
    retry = client(c1).send(request)
    later = client(c1).apply(r2, expected_effective(reopened), process)
    historical = client(c1).send(request)
    out["T09_crash_between_kernel_and_record"] = {
        "crash_raised": raised,
        "reconciled_applied": (reopened["reconciled"] or {}).get("applied"),
        "kernel_consistent_after_reopen": reopened["kernel_consistent"],
        "generation_after_reopen": reopened["current"]["generation"],
        "retry_replayed": retry.get("replayed"),
        "retry_generation": retry["current"]["generation"],
        "T17_historical_result": historical.get("result"),
        "T17_historical_flag": historical.get("historical"),
        "T17_current_effective": historical["current"]["effective"]["revision"],
        "later_result": later.get("result"),
    }
    reset_kernel()

    # Fallo justo después de confirmar: el request_id ya quedó ligado a su resultado en la
    # misma escritura, así que el reintento idéntico es histórico (no stale ni doble cambio).
    c1b = cfg("crash-commit")
    request = client(c1b).prepare_apply(
        r1, expected_effective(client(c1b).status()), process, "commit-req"
    )
    try:
        client(c1b, crash_after(point="after_commit")).send(request)
    except SimulatedCrash:
        pass
    retried = client(c1b).send(request)
    out["crash_after_commit"] = {
        "retry_replayed": retried.get("replayed"),
        "retry_result": retried.get("result"),
        "generation": retried["current"]["generation"],
    }
    reset_kernel()

    # T10 — tabla propia alterada durante un fallo: se restaura la última buena.
    c2 = cfg("tamper")
    first = client(c2).apply(r1, expected_effective(client(c2).status()), process)
    try:
        client(c2, crash_after(intruder)).apply(r2, expected_effective(first), process)
    except SimulatedCrash:
        pass
    after = client(c2).status()
    out["T10_owned_table_unexpected"] = {
        "outcome": (after["reconciled"] or {}).get("outcome"),
        "effective": after["current"]["effective"]["revision"],
        "kernel_consistent": after["kernel_consistent"],
        "intruder_removed": after["kernel_consistent"],
        "generation_unchanged": after["current"]["generation"] == first["current"]["generation"],
    }
    reset_kernel()

    # T11 — la restauración no se verifica: estado explícito, sin éxito falso.
    c3 = cfg("noop")
    broken = NoopWritesRunner(c3["nft_path"])
    first = client(c3, runner=broken).apply(r1, expected_effective(client(c3).status()), process)

    def break_writes() -> None:
        intruder()
        broken.broken = True

    failed = client(c3, {"after_kernel": break_writes}, runner=broken).apply(
        r2, expected_effective(first), process
    )
    status3 = client(c3, runner=broken).status()
    # M1: con restore_unverified abierto, la ruta pasa a otro namespace → nada se escribe allí.
    elsewhere = new_netns()
    sh("umount", "-l", str(netns_path))
    bind(netns_path, elsewhere.pid)
    status_elsewhere = client(c3, runner=broken).status()
    cleanup_elsewhere = client(c3, runner=broken).cleanup(expected_effective(status_elsewhere))
    elsewhere_empty = own_table(elsewhere.pid) == ""
    sh("umount", "-l", str(netns_path))
    bind(netns_path, holder)
    elsewhere.kill()
    status_back = client(c3, runner=broken).status()
    broken.broken = False
    repaired = client(c3, runner=broken).apply(r1, expected_effective(status3), process)
    out["T11_restore_unverified"] = {
        "result": failed.get("result"),
        "ok": failed.get("ok"),
        "recovery": (status3["current"]["recovery"] or {}).get("code"),
        "kernel_consistent": status3["kernel_consistent"],
        "repaired_by_apply": repaired.get("result"),
        "recovery_after_repair": repaired["current"]["recovery"],
        "M1_other_netns_recovery": (status_elsewhere["current"]["recovery"] or {}).get("code"),
        "M1_other_netns_cleanup": (cleanup_elsewhere.get("error") or {}).get("code"),
        "M1_other_netns_untouched": elsewhere_empty,
        "recovery_when_netns_back": (status_back["current"]["recovery"] or {}).get("code"),
    }
    reset_kernel()

    # T06 — tabla ajena aparece durante una operación pendiente: la recuperación no la toca.
    c4 = cfg("foreign-recovery")
    first = client(c4).apply(r1, expected_effective(client(c4).status()), process)
    try:
        client(c4, crash_after(foreign_table)).apply(r2, expected_effective(first), process)
    except SimulatedCrash:
        pass
    listing = own_table(holder)
    status4 = client(c4).status()
    blocked = client(c4).apply(r1, expected_effective(status4), process)
    cleanup = client(c4).cleanup(expected_effective(status4))
    untouched = own_table(holder) == listing
    reset_kernel()  # el operador retira la tabla ajena fuera de AIGate
    resumed = client(c4).status()
    out["T06_foreign_table_during_recovery"] = {
        "recovery": (status4["current"]["recovery"] or {}).get("code"),
        "apply": (blocked.get("error") or {}).get("code"),
        "cleanup": (cleanup.get("error") or {}).get("code"),
        "foreign_untouched": untouched,
        "resumed_outcome": (resumed["reconciled"] or {}).get("outcome"),
        "resumed_consistent": resumed["kernel_consistent"],
        "resumed_effective": resumed["current"]["effective"]["revision"],
    }
    client(c4).cleanup(expected_effective(resumed))

    # T05 — tabla ajena en operaciones ordinarias: status, preview, apply y cleanup.
    c5 = cfg("foreign-ordinary")
    foreign_table()
    listing = own_table(holder)
    token5 = expected_effective(client(c5).status())
    out["T05_foreign_table_ordinary"] = {
        "status_owned": client(c5).status()["kernel"]["owned"],
        "preview": (client(c5).preview(r1, process).get("error") or {}).get("code"),
        "apply": (client(c5).apply(r1, token5, process).get("error") or {}).get("code"),
        "cleanup": (client(c5).cleanup(token5).get("error") or {}).get("code"),
        "untouched": own_table(holder) == listing,
    }
    reset_kernel()

    # Namespace sustituido entre validar y aplicar.
    c6 = cfg("swap-during")
    first = client(c6).apply(r1, expected_effective(client(c6).status()), process)
    other = new_netns()

    def substitute() -> None:
        sh("umount", "-l", str(netns_path))  # como «ip netns del» con descriptores abiertos
        bind(netns_path, other.pid)

    before_kernel = own_table(holder)
    swapped = client(c6, {"after_kernel": substitute}).apply(r2, expected_effective(first), process)
    sh("umount", "-l", str(netns_path))
    bind(netns_path, holder)
    out["netns_substituted_during_apply"] = {
        "result": swapped.get("result"),
        "effective": client(c6).status()["current"]["effective"]["revision"],
        "kernel_restored": own_table(holder) == before_kernel,
        "nothing_in_other_netns": own_table(other.pid) == "",
    }
    other.kill()
    reset_kernel()

    # T07/T29 — pendiente y laboratorio recreado: nada se recupera en el namespace nuevo;
    # rebind explícito con el agente acreditado allí; luego aplicación voluntaria.
    c7 = cfg("recreated")
    first = client(c7).apply(r1, expected_effective(client(c7).status()), process)
    recreated = new_netns()

    def recreate() -> None:
        sh("umount", "-l", str(netns_path))
        bind(netns_path, recreated.pid)

    try:
        client(c7, crash_after(recreate)).apply(r2, expected_effective(first), process)
    except SimulatedCrash:
        pass
    status7 = client(c7).status()
    new_after_reopen = own_table(recreated.pid)
    blocked = client(c7).apply(r1, expected_effective(status7), process)
    new_agent = subprocess.Popen(["nsenter", "-t", str(recreated.pid), "-n", "--", "sleep", "600"])
    time.sleep(0.2)
    new_process = agent_process(new_agent.pid)
    rebound = client(c7).rebind(expected_effective(status7), new_process)
    empty_after_rebind = own_table(recreated.pid) == ""
    applied_new = client(c7).apply(r1, expected_effective(rebound), new_process)
    in_new = "aigate-enforcer" in own_table(recreated.pid)
    cleaned_new = client(c7).cleanup(expected_effective(applied_new))
    sh("umount", "-l", str(netns_path))
    bind(netns_path, holder)
    back = client(c7).status()
    stray_cleanup = client(c7).cleanup(expected_effective(back))
    out["T07_T29_recreated_namespace"] = {
        "recovery": (status7["current"]["recovery"] or {}).get("code"),
        "nothing_restored_in_new_netns": new_after_reopen == "",
        "apply_blocked": (blocked.get("error") or {}).get("code"),
        "rebind": rebound.get("result"),
        "generation_after_rebind": rebound["current"]["generation"],
        "new_netns_empty_after_rebind": empty_after_rebind,
        "voluntary_apply_new": applied_new.get("result"),
        "installed_in_new_netns": in_new,
        "cleanup_new": cleaned_new.get("result"),
        "original_netns_stray_table_reported": back["kernel_consistent"] is False,
        "original_netns_stray_cleaned": stray_cleanup.get("result"),
    }
    new_agent.kill()
    recreated.kill()
    reset_kernel()

    # T08 — namespace configurado = host, incluso con una operación pendiente registrada.
    c8 = cfg("host", netns_path=base_cfg["host_netns_path"])
    Path(c8["state_dir"]).mkdir()
    state = {
        "format": 1,
        "effective": None,
        "history": [],
        "journal": [],
        "pending": {
            "op_id": "x",
            "request_id": "y",
            "kind": "cleanup",
            "target": None,
            "previous": None,
        },
    }
    Path(c8["state_dir"], "lab-agent.json").write_text(json.dumps(state))
    host_before = host_listing()
    out["T08_host_netns"] = {
        "status": (client(c8).status().get("error") or {}).get("code"),
        "cleanup": (client(c8).cleanup(None).get("error") or {}).get("code"),
        "host_unchanged": host_listing() == host_before,
    }

    # uid no autorizado.
    out["unauthorized_uid"] = (
        client(cfg("uid"), uid=os.getuid() + 4242).status().get("error") or {}
    ).get("code")

    # T25 — estado persistido por E7 (formato 1).
    c9 = cfg("legacy")
    applied = client(c9).apply(r1, expected_effective(client(c9).status()), process)
    state_file = Path(c9["state_dir"], "lab-agent.json")
    v2 = json.loads(state_file.read_text())
    v1 = {k: v2[k] for k in ("effective", "history", "pending")} | {"format": 1, "journal": []}
    state_file.write_text(json.dumps(v1))
    migrated = client(c9).status()
    applied_after = client(c9).apply(r2, expected_effective(migrated), process)
    v1["pending"] = {
        "op_id": "old",
        "request_id": "old-req",
        "kind": "apply",
        "target": v1["effective"],
        "previous": None,
    }
    state_file.write_text(json.dumps(v1))
    unbound = client(c9).status()
    rebound = client(c9).rebind(expected_effective(unbound), process)
    out["T25_legacy_state"] = {
        "first_apply": applied.get("result"),
        "migrated_binding_source": (migrated["current"]["binding"] or {}).get("source"),
        "migrated_consistent": migrated["kernel_consistent"],
        "apply_after_migration": applied_after.get("result"),
        "legacy_pending_recovery": (unbound["current"]["recovery"] or {}).get("code"),
        "rebind": rebound.get("result"),
        "history_kept": rebound["current"]["history"],
    }
    reset_kernel()
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out")
    args = parser.parse_args()
    tmp = Path(tempfile.mkdtemp(prefix="aigate-e7-userns-"))
    lab = build(tmp)
    try:
        foreign_before, host_before = foreign_listing(lab["holder"].pid), host_listing()
        cfg = demo.LabConfig(
            agent_socket=lab["run_dir"] / "agent.sock",
            agent_info=lab["run_dir"] / "agent.json",
            fixture_server=ROOT / "fixtures/fixture_server.py",
        )

        def transport() -> LocalTransport:
            return LocalTransport(
                Enforcer(lab["config"], NftEngine(lab["config"]["nft_path"])), os.getuid()
            )

        walkthrough = demo.run(cfg, transport(), tmp / "store", reopen=transport)
        extra = scenarios(lab, tmp)
        result = {
            "environment": "namespace de usuario (unshare -rnm), kernel y nft reales, sin sudo",
            "nft": sh("nft", "--version").strip(),
            "kernel": os.uname().release,
            "helper_version": HELPER_VERSION,
            "walkthrough": walkthrough,
            "scenarios": extra,
            "foreign_table_preserved": foreign_listing(lab["holder"].pid) == foreign_before,
            "host_sim_ruleset_preserved": host_listing() == host_before,
        }
    finally:
        for proc in (lab["agent"], lab["holder"]):
            proc.kill()
    text = json.dumps(result, indent=2, ensure_ascii=False, default=str)
    if args.out:
        Path(args.out).write_text(text + "\n")
    print(text)
    return 0 if walkthrough["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
