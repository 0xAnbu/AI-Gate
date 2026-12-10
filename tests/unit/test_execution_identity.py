"""Identidad de ejecución (demo de extremo a extremo, cgroups v2): contrato, degradación y
pertenencia real.

Los casos de ``/proc`` se construyen sobre un árbol falso para poder forzar carreras que en
el kernel real son difíciles de reproducir (PID reutilizado, cgroup recreado, namespace
sustituido, pérdida de acceso). Los casos marcados «kernel real» usan un scope transitorio
de systemd de verdad y se omiten si el entorno no lo admite.

El módulo prueba el backend de **Linux**: ``/proc``, uids y unidades de systemd. El backend de
Windows (Job Objects) tiene su propio contrato en ``test_execution_windows.py``.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from aigate.execution import cgroup, identity
from aigate.execution.cgroup import Support
from aigate.execution.identity import IdentityError

if sys.platform == "win32":  # pragma: no cover - backend de Linux
    pytest.skip("backend cgroup v2/proc: laboratorio de Linux", allow_module_level=True)

UID = os.getuid()
EID = "0123456789abcdef"
UNIT = f"aigate-{EID}.scope"
SCOPE = f"/user.slice/user-{UID}.slice/user@1001.service/app.slice/{UNIT}"
FOREIGN = f"/user.slice/user-{UID}.slice/user@1001.service/app.slice/aigate-{'f' * 16}.scope"
SUPPORT = Support(version=2, unified=True, user_manager=True, systemd_run=True, reason="ok")


def write_proc(
    proc: Path, pid: int, *, ppid: int = 1, starttime: int = 100, path: str = SCOPE
) -> None:
    entry = proc / str(pid)
    entry.mkdir(parents=True, exist_ok=True)
    fields = ["S", str(ppid)] + ["0"] * 17 + [str(starttime), "0", "0"]
    (entry / "stat").write_text(f"{pid} (agente de prueba) " + " ".join(fields))
    (entry / "cgroup").write_text(f"0::{path}\n")


def write_netns(proc: Path, pid: int) -> str:
    """Fichero que hace de ``/proc/<pid>/ns/net``: la identidad es su inodo."""
    target = proc / f"net-{pid}"
    target.write_text("")
    link = proc / str(pid) / "ns"
    link.mkdir(parents=True, exist_ok=True)
    os.symlink(target, link / "net")
    return identity.netns_identity(pid, proc)


def make_record(proc: Path, *, pid: int = 4242, starttime: int = 100) -> dict:
    write_proc(proc, pid, starttime=starttime)
    netns = write_netns(proc, pid)
    return identity.build_record(
        execution_id=EID,
        agent={"name": "lab-agent", "provider": "lab", "route": "local"},
        pid=pid,
        start_time_ticks=starttime,
        cgroup_path=SCOPE,
        namespace_name="aigate-lab",
        namespace_identity=netns,
        status="VERIFIED",
        reason="test",
        observed_at="2026-12-01T00:00:00Z",
    )


def test_support_detection_reports_reason(tmp_path):
    mountinfo = tmp_path / "mountinfo"
    mountinfo.write_text(
        "35 26 0:29 / /sys/fs/cgroup rw - cgroup2 cgroup2 rw,nsdelegate\n"
        "36 26 0:30 / /sys/fs/cgroup/cpu rw - cgroup cgroup rw,cpu\n"
    )
    root = tmp_path / "cg"
    root.mkdir()
    (root / "cgroup.controllers").write_text("cpu memory pids\n")
    ok = cgroup.detect(root, mountinfo, uid=UID, runtime_dir=str(tmp_path / "run"))
    assert ok.unified and ok.version == 2 and not ok.user_manager
    assert "gestor de usuario" in ok.reason and not ok.ok
    (tmp_path / "run" / "systemd").mkdir(parents=True)
    (tmp_path / "run" / "systemd" / "private").write_text("")
    if not cgroup.shutil.which("systemd-run"):
        pytest.skip("systemd-run no disponible")
    assert cgroup.detect(root, mountinfo, uid=UID, runtime_dir=str(tmp_path / "run")).ok


def test_support_without_cgroup2_is_unsupported(tmp_path):
    mountinfo = tmp_path / "mountinfo"
    mountinfo.write_text("35 26 0:29 / /sys/fs/cgroup rw - cgroup cgroup rw,cpu\n")
    support = cgroup.detect(tmp_path / "cg", mountinfo, uid=UID, runtime_dir=str(tmp_path))
    assert not support.ok and support.version == 1
    record = {
        "execution_id": EID,
        "process": {"pid": 1, "start_time_ticks": 1},
        "cgroup": {"path": SCOPE},
        "network_namespace": {"identity": "net:[1]"},
        "agent": {},
        "verification": {"status": "VERIFIED"},
    }
    observation = identity.verify(record, support=support)
    assert observation.status == "UNSUPPORTED" and "cgroup v2" in observation.reason


def test_unit_names_come_only_from_validated_ids():
    assert cgroup.unit_name(EID) == UNIT
    assert cgroup.execution_id_of(SCOPE) == EID
    assert cgroup.execution_id_of(f"/x/{FOREIGN.rsplit('/', 1)[-1]}") == "f" * 16
    assert cgroup.execution_id_of("/user.slice/x/other.scope") is None
    for bad in ("", "0123", "../etc", "0123456789ABCDEF", "aigate-x"):
        with pytest.raises(ValueError):
            cgroup.unit_name(bad)


def test_scope_command_keeps_membership_and_namespace_together():
    argv = cgroup.scope_command(EID, ["ip", "netns", "exec", "aigate-lab", "--", "/bin/true"])
    assert argv[:7] == [
        "systemd-run",
        "--user",
        "--scope",
        "--quiet",
        "--collect",
        "--expand-environment=no",
        f"--unit={UNIT}",
    ]
    assert argv[7:] == ["--", "ip", "netns", "exec", "aigate-lab", "--", "/bin/true"]
    assert cgroup.scope_command(EID, ["/bin/true"])[-2:] == ["--", "/bin/true"]


def test_verified_main_process_and_descendants(tmp_path):
    record = make_record(tmp_path)
    write_proc(tmp_path, 4243, ppid=4242, starttime=101)
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "VERIFIED"
    assert observation.processes == 2
    assert {m["pid"] for m in observation.members} == {4242, 4243}
    assert (
        observation.cgroup_path == SCOPE
        and observation.namespace == record["network_namespace"]["identity"]
    )


def test_foreign_process_is_not_a_member_even_in_same_namespace(tmp_path):
    """CG04/CG05: otro cgroup (aunque comparta namespace) no se atribuye al agente."""
    record = make_record(tmp_path)
    write_proc(tmp_path, 5000, starttime=200, path=FOREIGN)
    write_netns(tmp_path, 5000)  # mismo namespace
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "VERIFIED"
    assert [m["pid"] for m in observation.members] == [4242]


def test_reused_pid_is_rejected(tmp_path):
    record = make_record(tmp_path)
    write_proc(tmp_path, 4242, starttime=999)
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "MISMATCH" and "reutilizado" in observation.reason


def test_missing_process_reports_not_running(tmp_path):
    record = make_record(tmp_path)
    (tmp_path / "4242" / "stat").unlink()
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "NOT_RUNNING"


def test_recreated_cgroup_invalidates_previous_evidence(tmp_path):
    record = make_record(tmp_path)
    write_proc(tmp_path, 4242, path=SCOPE + "-2")
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "MISMATCH" and "cgroup distinto" in observation.reason


def test_scope_of_another_unit_is_rejected(tmp_path):
    record = make_record(tmp_path)
    write_proc(tmp_path, 4242, path=FOREIGN)
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "MISMATCH"


def test_recreated_network_namespace_invalidates_previous_evidence(tmp_path):
    record = make_record(tmp_path)
    (tmp_path / "4242" / "ns" / "net").unlink()
    target = tmp_path / "net-nuevo"
    target.write_text("")
    os.symlink(target, tmp_path / "4242" / "ns" / "net")
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "MISMATCH" and "namespace" in observation.reason


def test_unreadable_proc_is_unknown_not_verified(tmp_path):
    record = make_record(tmp_path)
    (tmp_path / "4242" / "stat").chmod(0o000)
    if os.access(tmp_path / "4242" / "stat", os.R_OK):
        pytest.skip("el usuario puede leer el fichero pese a los permisos (root)")
    observation = identity.verify(record, support=SUPPORT, proc=tmp_path, uid=UID)
    assert observation.status == "UNAVAILABLE"


def test_record_roundtrip_and_schema_validation(tmp_path):
    record = make_record(tmp_path)
    path = tmp_path / "state" / "execution.json"
    identity.save_record(path, record)
    assert (path.stat().st_mode & 0o777) == 0o600
    assert identity.load_record(path) == record
    for broken in (
        {**record, "schema_version": 2},
        {**record, "execution_id": "zz"},
        {**record, "verification": {**record["verification"], "status": "OK"}},
        {k: v for k, v in record.items() if k != "process"},
    ):
        path.write_text(json.dumps(broken))
        with pytest.raises(IdentityError):
            identity.load_record(path)
    path.write_text("no-json")
    with pytest.raises(IdentityError):
        identity.load_record(path)


def test_verified_record_cannot_point_to_a_foreign_scope(tmp_path):
    with pytest.raises(IdentityError):
        identity.build_record(
            execution_id=EID,
            agent={"name": "lab-agent"},
            pid=1,
            start_time_ticks=1,
            cgroup_path=FOREIGN,
            namespace_name="x",
            namespace_identity="net:[1]",
            status="VERIFIED",
            reason="test",
        )


# --- kernel real: scope transitorio de systemd de usuario -------------------------------------


def _kernel_supported() -> bool:
    return cgroup.detect().ok


@pytest.mark.skipif(not _kernel_supported(), reason="entorno sin cgroup v2 + systemd de usuario")
def test_kernel_real_scope_identity_and_cleanup(tmp_path):
    """CG02/CG03/CG04/CG10 con kernel real: padre, descendiente, ajeno y limpieza propia."""
    record_path = tmp_path / "execution.json"
    script = 'sh -c "sleep 0.9" & sleep 1.2'
    launcher = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "aigate.execution",
            "launch",
            "--record",
            str(record_path),
            "--agent",
            "lab-agent",
            "--provider",
            "lab",
            "--route",
            "local",
            "--",
            "/bin/sh",
            "-c",
            script,
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    foreign = subprocess.Popen(["sleep", "1.2"])
    record = None
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if record_path.exists():
            record = identity.load_record(record_path)
            break
        time.sleep(0.05)
    assert record is not None, launcher.communicate(timeout=10)
    observation = identity.verify(record)
    assert observation.status == "VERIFIED", observation
    assert observation.processes >= 2
    pids = {m["pid"] for m in observation.members}
    assert record["process"]["pid"] in pids and foreign.pid not in pids
    assert observation.cgroup_path == record["cgroup"]["path"]

    foreign.kill()
    foreign.wait()
    stdout, stderr = launcher.communicate(timeout=15)
    assert launcher.returncode == 0, (stdout, stderr)
    final = identity.verify(record)
    assert final.status == "NOT_RUNNING"
    unit_dir = cgroup.ROOT.joinpath(record["cgroup"]["path"].lstrip("/"))
    deadline = time.monotonic() + 5
    while unit_dir.exists() and time.monotonic() < deadline:  # --collect retira la unidad
        time.sleep(0.05)
    assert not unit_dir.exists(), f"{unit_dir} sobrevive a la ejecución"
    assert Path(record_path).stat().st_mode & 0o777 == 0o600
