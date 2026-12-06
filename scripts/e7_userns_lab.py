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

Además del recorrido común (:mod:`aigate.enforcement.demo`), ejecuta escenarios que solo
pueden prepararse con control de la configuración: namespace del host, namespace
sustituido entre validar y aplicar, fallo entre kernel y registro, kernel desconocido,
tabla ``aigate_policy`` ajena y uid no autorizado.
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
from aigate.enforcement.helper import Enforcer, NftRunner, SimulatedCrash  # noqa: E402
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


def scenarios(lab: dict, tmp: Path) -> dict:
    config, holder = lab["config"], lab["holder"].pid
    runner = NftRunner(config["nft_path"])
    info = json.loads((lab["run_dir"] / "agent.json").read_text())
    process = agent_process(info["pid"])
    store = PolicyStore(tmp / "store2")
    store.init()
    rules = demo.revision_rules(demo.LabConfig())
    r1 = store.save_rules(rules["nominal"], "nominal", expected_head=None).id
    r2 = store.save_rules(rules["conflict"], "conflicto", expected_head=r1).id
    out: dict = {}

    def client(hooks=None, cfg=config, uid=None) -> EnforcementClient:
        uid = os.getuid() if uid is None else uid
        return EnforcementClient(
            store, "lab-agent", LocalTransport(Enforcer(cfg, runner, hooks=hooks), uid)
        )

    def crash():
        raise SimulatedCrash("after_kernel")

    # 1. Fallo entre la operación de kernel y su registro; reapertura y reintento.
    try:
        client({"after_kernel": crash}).apply(r1, None, process, "crash-req")
        out["crash_raised"] = False
    except SimulatedCrash:
        out["crash_raised"] = True
    reopened = client().status()
    retry = client().apply(r1, None, process, "crash-req")
    out["crash_between_kernel_and_record"] = {
        "reconciled": reopened["reconciled"],
        "consistent_after_reopen": reopened["consistent"],
        "effective_after_reopen": reopened["effective"] and reopened["effective"]["revision"],
        "retry_replayed": retry.get("replayed"),
        "retry_result": retry.get("result"),
        "history": client().status()["history"],
    }

    # 2. Kernel desconocido tras el fallo (ni la revisión nueva ni la anterior): se restaura
    #    la última revisión buena.
    def tamper_and_crash():
        ns(
            holder,
            "nft",
            "add",
            "rule",
            "inet",
            "aigate_policy",
            "egress",
            "counter",
            "comment",
            '"intruso"',
        )
        raise SimulatedCrash("after_kernel")

    current = client().status()
    try:
        client({"after_kernel": tamper_and_crash}).apply(
            r2, expected_effective(current), process, "tamper-req"
        )
    except SimulatedCrash:
        pass
    after = client().status()
    out["unknown_kernel_restores_last_good"] = {
        "reconciled": after["reconciled"],
        "effective": after["effective"] and after["effective"]["revision"],
        "consistent": after["consistent"],
        "intruder_removed": "intruso" not in own_table(holder),
    }

    # 3. Namespace sustituido entre validar y aplicar.
    other = new_netns()
    netns_path = Path(config["agents"]["lab-agent"]["netns_path"])

    def substitute():
        sh("umount", "-l", str(netns_path))  # como «ip netns del» con descriptores abiertos
        bind(netns_path, other.pid)

    before_kernel = own_table(holder)
    swapped = client({"after_kernel": substitute}).apply(r2, expected_effective(after), process)
    sh("umount", "-l", str(netns_path))
    bind(netns_path, holder)
    out["netns_substituted"] = {
        "result": swapped.get("result"),
        "error": swapped.get("error"),
        "effective": client().status()["effective"]["revision"],
        "kernel_restored": own_table(holder) == before_kernel,
    }
    other.kill()

    # 4. Namespace configurado = namespace del host.
    host_cfg = json.loads(json.dumps(config))
    host_cfg["agents"]["lab-agent"]["netns_path"] = config["host_netns_path"]
    host_cfg["state_dir"] = str(tmp / "state-host")
    rejected = client(cfg=host_cfg).apply(r1, None, process)
    out["host_netns_rejected"] = rejected.get("error")

    # 5. Uid no autorizado.
    out["unauthorized_uid"] = client(uid=os.getuid() + 4242).status().get("error")

    # 6. Tabla aigate_policy de propiedad incierta.
    clean = client().cleanup(expected_effective(client().status()))
    ns(holder, "nft", "add", "table", "inet", "aigate_policy")
    listing = own_table(holder)
    foreign_owned = client().apply(r1, None, process)
    out["uncertain_table"] = {
        "cleanup_before": clean.get("result"),
        "error": foreign_owned.get("error"),
        "untouched": own_table(holder) == listing,
    }
    ns(holder, "nft", "delete", "table", "inet", "aigate_policy")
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
                Enforcer(lab["config"], NftRunner(lab["config"]["nft_path"])), os.getuid()
            )

        walkthrough = demo.run(cfg, transport(), tmp / "store", reopen=transport)
        extra = scenarios(lab, tmp)
        result = {
            "environment": "namespace de usuario (unshare -rnm), kernel y nft reales, sin sudo",
            "nft": sh("nft", "--version").strip(),
            "kernel": os.uname().release,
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
