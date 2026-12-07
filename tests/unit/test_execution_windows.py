"""Job Objects e identidad de ejecución en Windows, ejercitados con un adaptador falso.

El banco de pruebas es Linux: no hay ``kernel32`` que llamar. Toda la superficie del sistema
está detrás de ``winjob.JobApi``, de modo que la lógica que importa —asignar el proceso al
job **antes** de reanudarlo, retirar el job si la asignación falla, no aceptar un pid
reutilizado, no creer al registro guardado— se comprueba aquí con un doble determinista. Lo
que exige Windows real (``CreateJobObject``, ``LogonUser``, tokens, ACL) queda como no
verificado en el informe del slice.
"""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
from pathlib import Path

import pytest

from aigate.execution import backend_support, cgroup, identity, identity_backend, winidentity
from aigate.execution.cgroup import Support
from aigate.execution.identity import IdentityError
from aigate.platform import WINDOWS, winjob

ROOT = Path(__file__).resolve().parents[2]
EID = "0123456789abcdef"
OTHER_EID = "fedcba9876543210"
JOB = f"Local\\aigate-{EID}"
SID = "sid:S-1-5-21-1004336348-1177238915-682003330-1003"
PID = 4242
CREATED = 133456789012345678
START = "2026-12-01T00:00:00Z"


class FakeApi:
    """Doble del adaptador ``kernel32``/``advapi32``: handles enteros y estado en memoria.

    Guarda el orden de las operaciones en :attr:`events`: es lo que permite afirmar que
    ningún proceso ejecuta código antes de pertenecer al job.
    """

    def __init__(self) -> None:
        self.jobs: dict[int, set[int]] = {}
        self.names: dict[str, int] = {}
        self.events: list[str] = []
        self.closed: list[int] = []
        self.terminated: list[int] = []
        self.resumed: list[int] = []
        self.spawned: list[list[str]] = []
        self.logons: list[tuple[str, str]] = []
        self.fail_assign = False
        self.fail_resume = False
        self.fail_limits = False
        self._next = 1000

    def _handle(self) -> int:
        self._next += 1
        return self._next

    def create(self, name: str) -> int:
        handle = self._handle()
        self.jobs[handle] = set()
        self.names[name] = handle
        self.events.append("create")
        return handle

    def open(self, name: str) -> int:
        if name not in self.names:
            raise winjob.JobError(f"OpenJobObject {name}: el job ya no existe")
        self.events.append("open")
        return self.names[name]

    def close(self, handle: int) -> None:
        self.closed.append(handle)
        self.events.append("close")

    def set_limits(self, job: int) -> None:
        if self.fail_limits:
            raise winjob.JobError("SetInformationJobObject: acceso denegado")
        self.events.append("set_limits")

    def assign(self, job: int, pid: int) -> None:
        if self.fail_assign:
            raise winjob.JobError("AssignProcessToJobObject: acceso denegado")
        self.jobs[job].add(pid)
        self.events.append("assign")

    def terminate(self, job: int, exit_code: int) -> None:
        self.terminated.append(job)
        self.jobs[job] = set()
        self.events.append("terminate")

    def process_ids(self, job: int) -> list[int]:
        return sorted(self.jobs[job])

    def contains(self, job: int, pid: int) -> bool:
        return pid in self.jobs[job]

    def spawn(
        self, argv: list[str], env: dict[str, str] | None, token: int | None
    ) -> winjob.Spawned:
        self.spawned.append(list(argv))
        self.events.append("spawn")
        return winjob.Spawned(PID, self._handle(), self._handle())

    def resume(self, thread: int) -> None:
        if self.fail_resume:
            raise winjob.JobError("ResumeThread: handle no válido")
        self.resumed.append(thread)
        self.events.append("resume")

    def logon(self, account: str, password: str) -> int:
        self.logons.append((account, password))
        self.events.append("logon")
        return self._handle()

    def wait(self, pid: int, timeout: float | None) -> int | None:
        return 0


def record_for(**overrides: object) -> dict:
    """Registro válido del contrato Windows, listo para observar."""
    fields: dict[str, object] = {
        "execution_id": EID,
        "agent": {"name": "lab-agent", "provider": "lab", "route": "local"},
        "command": "C:\\Program Files\\aigate\\agent.exe",
        "sid": SID,
        "pid": PID,
        "starttime": CREATED,
        "members": [PID],
        "status": "ACTIVE",
        "reason": "test",
        "created_at": START,
    }
    fields.update(overrides)
    return winidentity.build_record(**fields)


def running(api: FakeApi) -> int:
    """Job del registro con el proceso principal dentro."""
    job = winjob.create_job(JOB, api=api)
    api.jobs[job].add(PID)
    return job


# --- lanzamiento ---------------------------------------------------------------------------


def test_launch_assigns_the_process_to_the_job_before_resuming_it():
    api = FakeApi()
    job = winjob.create_job(JOB, api=api)

    result = winjob.launch(
        ["agent.exe", "--perfil", "lab"], job, api=api, start_time=lambda pid: CREATED
    )

    assert result == {"pid": PID, "creation_time": CREATED}
    assert api.spawned == [["agent.exe", "--perfil", "lab"]]
    assert api.jobs[job] == {PID}
    assert api.events == ["create", "set_limits", "spawn", "assign", "resume", "close", "close"]
    assert len(api.closed) == 2, "los handles de hilo y proceso deben cerrarse"


def test_launch_terminates_the_job_when_the_assignment_fails():
    api = FakeApi()
    api.fail_assign = True
    job = winjob.create_job(JOB, api=api)

    with pytest.raises(winjob.JobError):
        winjob.launch(["agent.exe"], job, api=api, start_time=lambda pid: CREATED)

    assert api.resumed == [], "un proceso fuera del ámbito no debe llegar a ejecutar"
    assert api.terminated == [job]
    assert len(api.closed) == 2


def test_launch_retires_the_job_when_the_thread_cannot_be_resumed():
    api = FakeApi()
    api.fail_resume = True
    job = winjob.create_job(JOB, api=api)

    with pytest.raises(winjob.JobError):
        winjob.launch(["agent.exe"], job, api=api, start_time=lambda pid: CREATED)

    assert api.terminated == [job], "el proceso suspendido no debe sobrevivir al fallo"
    assert len(api.closed) == 2


def test_launch_as_uses_the_dedicated_account_and_releases_its_token():
    api = FakeApi()
    job = winjob.create_job(JOB, api=api)

    result = winjob.launch_as(
        "aigate-agent",
        "secreto-de-laboratorio",
        ["agent.exe"],
        job,
        api=api,
        start_time=lambda pid: CREATED,
    )

    assert result == {"pid": PID, "creation_time": CREATED}
    assert api.logons == [("aigate-agent", "secreto-de-laboratorio")]
    assert api.jobs[job] == {PID}
    assert api.events == [
        "create",
        "set_limits",
        "logon",
        "spawn",
        "assign",
        "resume",
        "close",
        "close",
        "close",
    ], "el token de la cuenta dedicada también se cierra"


def test_only_names_derived_from_a_validated_execution_id_are_accepted():
    api = FakeApi()
    assert winjob.job_name(EID) == JOB
    for bad in ("", "0123", "../etc", "0123456789ABCDEF", "aigate-0123456789abcdef"):
        with pytest.raises(ValueError):
            winjob.job_name(bad)
        with pytest.raises(ValueError):
            winjob.create_job(f"aigate-{bad}", api=api)
    with pytest.raises(ValueError):
        winjob.open_job("Global\\aigate-" + "a" * 16, api=api)
    assert api.jobs == {}, "un nombre inválido no puede crear ni abrir ningún job"


def test_job_limits_kill_everything_on_close_and_restrict_the_interface():
    _, limits = winjob.limit_payload()
    assert limits.BasicLimitInformation.LimitFlags & winjob.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    _, restrictions = winjob.ui_payload()
    assert restrictions.UIRestrictionsClass & winjob.JOB_OBJECT_UILIMIT_EXITWINDOWS
    assert restrictions.UIRestrictionsClass & winjob.JOB_OBJECT_UILIMIT_HANDLES


def test_pid_list_is_decoded_and_never_read_past_the_buffer():
    entries = "<" + winjob.PID_ENTRY_FORMAT * 2
    buffer = bytearray(8 + struct.calcsize(entries))
    struct.pack_into("<II", buffer, 0, 3, 2)
    struct.pack_into(entries, buffer, 8, PID, PID + 1)
    assert winjob.decode_pid_list(bytes(buffer)) == (3, 2, [PID, PID + 1])

    lying = bytearray(8 + struct.calcsize(entries))
    struct.pack_into("<II", lying, 0, 9, 7)  # el kernel declara 7, solo caben 2
    struct.pack_into(entries, lying, 8, 11, 12)
    assert winjob.decode_pid_list(bytes(lying))[2] == [11, 12]


def test_environment_block_is_unicode_sorted_and_double_terminated():
    block = winjob.environment_block({"B": "2", "A": "1"})
    assert block == "A=1\0B=2\0\0".encode("utf-16-le")


# --- observación ---------------------------------------------------------------------------


def test_observation_is_active_only_while_pid_creation_job_and_sid_match():
    api = FakeApi()
    running(api)
    record = record_for()

    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "ACTIVE" and observation.verified
    assert (observation.job, observation.sid) == (JOB, SID)
    assert observation.processes == 1 and observation.members == (PID,)


def test_reused_pid_is_stale():
    api = FakeApi()
    running(api)
    record = record_for()

    observation = winidentity.verify(
        record,
        api=api,
        start_time=lambda pid: CREATED + 1,
        sid_of=lambda pid: SID,
        observed_at=START,
    )

    assert observation.status == "STALE" and not observation.verified
    assert "reutilizado" in observation.reason


def test_missing_job_is_unavailable():
    api = FakeApi()  # no se crea el job: el registro sobrevive a su ámbito
    record = record_for()

    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "UNAVAILABLE"
    assert "ya no existe" in observation.reason and JOB in observation.reason


def test_process_that_left_the_job_is_stale():
    api = FakeApi()
    job = running(api)
    api.jobs[job].discard(PID)  # escapó del job (breakaway): igual que un cgroup recreado
    record = record_for()

    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "STALE"
    assert "no pertenece" in observation.reason


def test_process_with_another_token_sid_is_stale():
    api = FakeApi()
    running(api)
    record = record_for()

    observation = winidentity.verify(
        record,
        api=api,
        start_time=lambda pid: CREATED,
        sid_of=lambda pid: "sid:S-1-5-21-9-500",
        observed_at=START,
    )

    assert observation.status == "STALE" and observation.sid == "sid:S-1-5-21-9-500"
    assert "SID" in observation.reason


def test_dead_process_is_not_running():
    api = FakeApi()
    winjob.create_job(JOB, api=api)  # el job vive, pero ya sin miembros: el agente murió
    record = record_for()

    def gone(pid: int) -> int:
        raise FileNotFoundError(pid)

    observation = winidentity.verify(
        record, api=api, start_time=gone, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "NOT_RUNNING" and "ya no existe" in observation.reason


def test_unreadable_process_while_the_job_has_members_is_unavailable():
    """En Windows, «no hay acceso» y «ya murió» fallan igual al leer el instante de creación."""
    api = FakeApi()
    running(api)
    record = record_for()

    def denied(pid: int) -> int:
        raise PermissionError(pid)

    observation = winidentity.verify(
        record, api=api, start_time=denied, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "UNAVAILABLE" and observation.processes == 1


@pytest.mark.skipif(WINDOWS, reason="en Windows sí hay kernel que observar")
def test_without_the_windows_kernel_the_observation_is_unavailable():
    observation = winidentity.verify(record_for())

    assert observation.status == "UNAVAILABLE" and "Windows" in observation.reason
    assert winidentity.support().ok is False


def test_declared_support_gates_the_observation_like_linux():
    """La consola ya calcula el soporte y lo pasa: mismo contrato que ``identity.verify``."""
    api = FakeApi()
    running(api)
    unavailable = Support(0, False, False, False, "sin Job Objects")

    observation = winidentity.verify(record_for(), support=unavailable, api=api, observed_at=START)

    assert observation.status == "UNAVAILABLE" and "sin Job Objects" in observation.reason
    assert observation.processes == 0  # no se observó nada: no hay acreditación parcial


def test_members_of_is_ordered_and_respects_the_limit():
    api = FakeApi()
    job = winjob.create_job(JOB, api=api)
    api.jobs[job] = {9, 3, 7, 5}

    assert winidentity.members_of(job, api=api) == [3, 5, 7, 9]
    assert winidentity.members_of(job, 2, api=api) == [3, 5]
    assert winidentity.members_of(job, 0, api=api) == []


def test_saving_never_leaves_a_partial_record_and_cannot_be_downgraded(tmp_path):
    record = record_for()
    path = tmp_path / "state" / "execution.json"
    assert set(record) == set(winidentity.RECORD_KEYS)

    winidentity.save_record(path, record)

    assert (path.stat().st_mode & 0o777) == 0o600
    assert winidentity.load_record(path) == record
    assert sorted(p.name for p in path.parent.iterdir()) == ["execution.json"]


def test_record_that_does_not_match_its_job_is_rejected(tmp_path):
    record = record_for(agent={"name": "lab-agent"})
    path = tmp_path / "execution.json"
    broken = [
        {**record, "format": "aigate.execution/windows-job/2"},
        {**record, "job": f"Local\\aigate-{OTHER_EID}"},
        {**record, "sid": "SYSTEM"},
        {**record, "status": "VERIFIED"},
        {**record, "members": ["4242"]},
        {**record, "pid": 0},
        {key: value for key, value in record.items() if key != "created_at"},
    ]
    for document in broken:
        path.write_text(json.dumps(document))
        with pytest.raises(IdentityError):
            winidentity.load_record(path)
    path.write_text("no-json")
    with pytest.raises(IdentityError):
        winidentity.load_record(path)


def test_summary_reports_the_observation_and_its_limitations():
    api = FakeApi()
    running(api)
    record = record_for()
    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    summary = winidentity.summarize(record, observation)

    assert summary["execution_id"] == EID and summary["job"] == JOB
    assert summary["recorded"]["status"] == "ACTIVE"
    assert summary["observation"]["status"] == "ACTIVE"
    assert summary["limitations"], "el resumen debe declarar sus limitaciones"


# --- CLI -----------------------------------------------------------------------------------


def _cli(*arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "aigate.execution", *arguments],
        capture_output=True,
        text=True,
        check=False,
        cwd=ROOT,
    )


def test_cli_show_and_verify_keep_the_linux_record_and_its_format(tmp_path):
    record_path = tmp_path / "execution.json"
    scope = f"/user.slice/user-{os.getuid()}.slice/user@1001.service/app.slice/aigate-{EID}.scope"
    record = identity.build_record(
        execution_id=EID,
        agent={"name": "lab-agent", "provider": "lab", "route": "local"},
        pid=os.getpid(),
        start_time_ticks=1,
        cgroup_path=scope,
        namespace_name="aigate-lab",
        namespace_identity="net:[1]",
        status="NOT_RUNNING",
        reason="test",
        observed_at=START,
    )
    identity.save_record(record_path, record)

    shown = _cli("show", "--record", str(record_path))

    assert shown.returncode == 0, shown.stderr
    document = json.loads(shown.stdout)
    assert document["backend"] == "linux"
    assert document["execution_id"] == EID and document["agent"] == record["agent"]
    assert document["cgroup"] == record["cgroup"] and document["unit"].endswith(".scope")
    assert document["observation"]["status"] in {
        "VERIFIED",
        "MISMATCH",
        "NOT_RUNNING",
        "UNSUPPORTED",
    }

    checked = _cli("verify", "--record", str(record_path), "--json")

    payload = json.loads(checked.stdout)
    assert payload["backend"] == "linux" and payload["status"] == payload["observation"]["status"]
    assert checked.returncode == {"VERIFIED": 0, "UNSUPPORTED": 3}.get(payload["status"], 1)


@pytest.mark.skipif(WINDOWS, reason="el registro ajeno se muestra desde la otra plataforma")
def test_cli_shows_a_windows_record_without_accrediting_it(tmp_path):
    record_path = tmp_path / "execution-windows.json"
    winidentity.save_record(record_path, record_for())

    shown = _cli("show", "--record", str(record_path))

    assert shown.returncode == 0, shown.stderr
    document = json.loads(shown.stdout)
    assert document["job"] == JOB and document["backend"] == "linux"
    assert document["observation"]["status"] == "UNAVAILABLE"

    checked = _cli("verify", "--record", str(record_path))

    assert checked.returncode == 1
    assert "UNAVAILABLE" in checked.stdout and "Windows" in checked.stdout


def test_backend_support_and_identity_backend_follow_the_platform():
    support = backend_support()

    assert isinstance(support, Support)
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        assert support.reason.startswith("Job Objects")
        return
    assert support.ok == cgroup.detect().ok, "en Linux el soporte es el de cgroup v2"
    assert identity_backend is identity, "sin envoltorios: mismos objetos que identity"
    for name in ("build_record", "load_record", "save_record", "summarize", "verify"):
        assert hasattr(identity_backend, name)

"""Job Objects e identidad de ejecución en Windows, ejercitados con un adaptador falso.

El banco de pruebas es Linux: no hay ``kernel32`` que llamar. Toda la superficie del sistema
está detrás de ``winjob.JobApi``, de modo que la lógica que importa —asignar el proceso al
job **antes** de reanudarlo, retirar el job si la asignación falla, no aceptar un pid
reutilizado, no creer al registro guardado— se comprueba aquí con un doble determinista. Lo
que exige Windows real (``CreateJobObject``, ``LogonUser``, tokens, ACL) queda como no
verificado en el informe del slice.
"""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys
from pathlib import Path

import pytest

from aigate import platform
from aigate.execution import backend_support, cgroup, identity, identity_backend, winidentity
from aigate.execution.cgroup import Support
from aigate.execution.identity import IdentityError
from aigate.platform import WINDOWS, winjob

ROOT = Path(__file__).resolve().parents[2]
EID = "0123456789abcdef"
OTHER_EID = "fedcba9876543210"
JOB = f"Local\\aigate-{EID}"
SID = "sid:S-1-5-21-1004336348-1177238915-682003330-1003"
PID = 4242
CREATED = 133456789012345678
START = "2026-12-01T00:00:00Z"


class FakeApi:
    """Doble del adaptador ``kernel32``/``advapi32``: handles enteros y estado en memoria.

    Guarda el orden de las operaciones en :attr:`events`: es lo que permite afirmar que
    ningún proceso ejecuta código antes de pertenecer al job.
    """

    def __init__(self) -> None:
        self.jobs: dict[int, set[int]] = {}
        self.names: dict[str, int] = {}
        self.events: list[str] = []
        self.closed: list[int] = []
        self.terminated: list[int] = []
        self.resumed: list[int] = []
        self.spawned: list[list[str]] = []
        self.logons: list[tuple[str, str]] = []
        self.fail_assign = False
        self.fail_resume = False
        self.fail_limits = False
        self._next = 1000

    def _handle(self) -> int:
        self._next += 1
        return self._next

    def create(self, name: str) -> int:
        handle = self._handle()
        self.jobs[handle] = set()
        self.names[name] = handle
        self.events.append("create")
        return handle

    def open(self, name: str) -> int:
        if name not in self.names:
            raise winjob.JobError(f"OpenJobObject {name}: el job ya no existe")
        self.events.append("open")
        return self.names[name]

    def close(self, handle: int) -> None:
        self.closed.append(handle)
        self.events.append("close")

    def set_limits(self, job: int) -> None:
        if self.fail_limits:
            raise winjob.JobError("SetInformationJobObject: acceso denegado")
        self.events.append("set_limits")

    def assign(self, job: int, pid: int) -> None:
        if self.fail_assign:
            raise winjob.JobError("AssignProcessToJobObject: acceso denegado")
        self.jobs[job].add(pid)
        self.events.append("assign")

    def terminate(self, job: int, exit_code: int) -> None:
        self.terminated.append(job)
        self.jobs[job] = set()
        self.events.append("terminate")

    def process_ids(self, job: int) -> list[int]:
        return sorted(self.jobs[job])

    def contains(self, job: int, pid: int) -> bool:
        return pid in self.jobs[job]

    def spawn(
        self, argv: list[str], env: dict[str, str] | None, token: int | None
    ) -> winjob.Spawned:
        self.spawned.append(list(argv))
        self.events.append("spawn")
        return winjob.Spawned(PID, self._handle(), self._handle())

    def resume(self, thread: int) -> None:
        if self.fail_resume:
            raise winjob.JobError("ResumeThread: handle no válido")
        self.resumed.append(thread)
        self.events.append("resume")

    def logon(self, account: str, password: str) -> int:
        self.logons.append((account, password))
        self.events.append("logon")
        return self._handle()

    def wait(self, pid: int, timeout: float | None) -> int | None:
        return 0


def record_for(**overrides: object) -> dict:
    """Registro válido del contrato Windows, listo para observar."""
    fields: dict[str, object] = {
        "execution_id": EID,
        "agent": {"name": "lab-agent", "provider": "lab", "route": "local"},
        "command": "C:\\Program Files\\aigate\\agent.exe",
        "sid": SID,
        "pid": PID,
        "starttime": CREATED,
        "members": [PID],
        "status": "ACTIVE",
        "reason": "test",
        "created_at": START,
    }
    fields.update(overrides)
    return winidentity.build_record(**fields)


def running(api: FakeApi) -> int:
    """Job del registro con el proceso principal dentro."""
    job = winjob.create_job(JOB, api=api)
    api.jobs[job].add(PID)
    return job


# --- lanzamiento ---------------------------------------------------------------------------


def test_launch_assigns_the_process_to_the_job_before_resuming_it():
    api = FakeApi()
    job = winjob.create_job(JOB, api=api)

    result = winjob.launch(
        ["agent.exe", "--perfil", "lab"], job, api=api, start_time=lambda pid: CREATED
    )

    assert result == {"pid": PID, "creation_time": CREATED}
    assert api.spawned == [["agent.exe", "--perfil", "lab"]]
    assert api.jobs[job] == {PID}
    assert api.events == ["create", "set_limits", "spawn", "assign", "resume", "close", "close"]
    assert len(api.closed) == 2, "los handles de hilo y proceso deben cerrarse"


def test_launch_terminates_the_job_when_the_assignment_fails():
    api = FakeApi()
    api.fail_assign = True
    job = winjob.create_job(JOB, api=api)

    with pytest.raises(winjob.JobError):
        winjob.launch(["agent.exe"], job, api=api, start_time=lambda pid: CREATED)

    assert api.resumed == [], "un proceso fuera del ámbito no debe llegar a ejecutar"
    assert api.terminated == [job]
    assert len(api.closed) == 2


def test_launch_retires_the_job_when_the_thread_cannot_be_resumed():
    api = FakeApi()
    api.fail_resume = True
    job = winjob.create_job(JOB, api=api)

    with pytest.raises(winjob.JobError):
        winjob.launch(["agent.exe"], job, api=api, start_time=lambda pid: CREATED)

    assert api.terminated == [job], "el proceso suspendido no debe sobrevivir al fallo"
    assert len(api.closed) == 2


def test_launch_as_uses_the_dedicated_account_and_releases_its_token():
    api = FakeApi()
    job = winjob.create_job(JOB, api=api)

    result = winjob.launch_as(
        "aigate-agent",
        "secreto-de-laboratorio",
        ["agent.exe"],
        job,
        api=api,
        start_time=lambda pid: CREATED,
    )

    assert result == {"pid": PID, "creation_time": CREATED}
    assert api.logons == [("aigate-agent", "secreto-de-laboratorio")]
    assert api.jobs[job] == {PID}
    assert api.events == [
        "create",
        "set_limits",
        "logon",
        "spawn",
        "assign",
        "resume",
        "close",
        "close",
        "close",
    ], "el token de la cuenta dedicada también se cierra"


def test_only_names_derived_from_a_validated_execution_id_are_accepted():
    api = FakeApi()
    assert winjob.job_name(EID) == JOB
    for bad in ("", "0123", "../etc", "0123456789ABCDEF", "aigate-0123456789abcdef"):
        with pytest.raises(ValueError):
            winjob.job_name(bad)
        with pytest.raises(ValueError):
            winjob.create_job(f"aigate-{bad}", api=api)
    with pytest.raises(ValueError):
        winjob.open_job("Global\\aigate-" + "a" * 16, api=api)
    assert api.jobs == {}, "un nombre inválido no puede crear ni abrir ningún job"


def test_job_limits_kill_everything_on_close_and_restrict_the_interface():
    _, limits = winjob.limit_payload()
    assert limits.BasicLimitInformation.LimitFlags & winjob.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    _, restrictions = winjob.ui_payload()
    assert restrictions.UIRestrictionsClass & winjob.JOB_OBJECT_UILIMIT_EXITWINDOWS
    assert restrictions.UIRestrictionsClass & winjob.JOB_OBJECT_UILIMIT_HANDLES


def test_pid_list_is_decoded_and_never_read_past_the_buffer():
    entries = "<" + winjob.PID_ENTRY_FORMAT * 2
    buffer = bytearray(8 + struct.calcsize(entries))
    struct.pack_into("<II", buffer, 0, 3, 2)
    struct.pack_into(entries, buffer, 8, PID, PID + 1)
    assert winjob.decode_pid_list(bytes(buffer)) == (3, 2, [PID, PID + 1])

    lying = bytearray(8 + struct.calcsize(entries))
    struct.pack_into("<II", lying, 0, 9, 7)  # el kernel declara 7, solo caben 2
    struct.pack_into(entries, lying, 8, 11, 12)
    assert winjob.decode_pid_list(bytes(lying))[2] == [11, 12]


def test_environment_block_is_unicode_sorted_and_double_terminated():
    block = winjob.environment_block({"B": "2", "A": "1"})
    assert block == "A=1\0B=2\0\0".encode("utf-16-le")


# --- observación ---------------------------------------------------------------------------


def test_observation_is_active_only_while_pid_creation_job_and_sid_match():
    api = FakeApi()
    running(api)
    record = record_for()

    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "ACTIVE" and observation.verified
    assert (observation.job, observation.sid) == (JOB, SID)
    assert observation.processes == 1 and observation.members == (PID,)


def test_reused_pid_is_stale():
    api = FakeApi()
    running(api)
    record = record_for()

    observation = winidentity.verify(
        record,
        api=api,
        start_time=lambda pid: CREATED + 1,
        sid_of=lambda pid: SID,
        observed_at=START,
    )

    assert observation.status == "STALE" and not observation.verified
    assert "reutilizado" in observation.reason


def test_missing_job_is_unavailable():
    api = FakeApi()  # no se crea el job: el registro sobrevive a su ámbito
    record = record_for()

    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "UNAVAILABLE"
    assert "ya no existe" in observation.reason and JOB in observation.reason


def test_process_that_left_the_job_is_stale():
    api = FakeApi()
    job = running(api)
    api.jobs[job].discard(PID)  # escapó del job (breakaway): igual que un cgroup recreado
    record = record_for()

    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "STALE"
    assert "no pertenece" in observation.reason


def test_process_with_another_token_sid_is_stale():
    api = FakeApi()
    running(api)
    record = record_for()

    observation = winidentity.verify(
        record,
        api=api,
        start_time=lambda pid: CREATED,
        sid_of=lambda pid: "sid:S-1-5-21-9-500",
        observed_at=START,
    )

    assert observation.status == "STALE" and observation.sid == "sid:S-1-5-21-9-500"
    assert "SID" in observation.reason


def test_dead_process_is_not_running():
    api = FakeApi()
    winjob.create_job(JOB, api=api)  # el job vive, pero ya sin miembros: el agente murió
    record = record_for()

    def gone(pid: int) -> int:
        raise FileNotFoundError(pid)

    observation = winidentity.verify(
        record, api=api, start_time=gone, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "NOT_RUNNING" and "ya no existe" in observation.reason


def test_unreadable_process_while_the_job_has_members_is_unavailable():
    """En Windows, «no hay acceso» y «ya murió» fallan igual al leer el instante de creación."""
    api = FakeApi()
    running(api)
    record = record_for()

    def denied(pid: int) -> int:
        raise PermissionError(pid)

    observation = winidentity.verify(
        record, api=api, start_time=denied, sid_of=lambda pid: SID, observed_at=START
    )

    assert observation.status == "UNAVAILABLE" and observation.processes == 1


@pytest.mark.skipif(WINDOWS, reason="en Windows sí hay kernel que observar")
def test_without_the_windows_kernel_the_observation_is_unavailable():
    observation = winidentity.verify(record_for())

    assert observation.status == "UNAVAILABLE" and "Windows" in observation.reason
    assert winidentity.support().ok is False


def test_declared_support_gates_the_observation_like_linux():
    """La consola ya calcula el soporte y lo pasa: mismo contrato que ``identity.verify``."""
    api = FakeApi()
    running(api)
    unavailable = Support(0, False, False, False, "sin Job Objects")

    observation = winidentity.verify(record_for(), support=unavailable, api=api, observed_at=START)

    assert observation.status == "UNAVAILABLE" and "sin Job Objects" in observation.reason
    assert observation.processes == 0  # no se observó nada: no hay acreditación parcial


def test_members_of_is_ordered_and_respects_the_limit():
    api = FakeApi()
    job = winjob.create_job(JOB, api=api)
    api.jobs[job] = {9, 3, 7, 5}

    assert winidentity.members_of(job, api=api) == [3, 5, 7, 9]
    assert winidentity.members_of(job, 2, api=api) == [3, 5]
    assert winidentity.members_of(job, 0, api=api) == []


def test_saving_never_leaves_a_partial_record_and_cannot_be_downgraded(tmp_path):
    record = record_for()
    path = tmp_path / "state" / "execution.json"
    assert set(record) == set(winidentity.RECORD_KEYS)

    winidentity.save_record(path, record)

    # 0600 en Linux; en Windows la privacidad la impone la ACL, no el modo.
    assert platform.trust_problem(path, privileged=False) is None
    assert winidentity.load_record(path) == record
    assert sorted(p.name for p in path.parent.iterdir()) == ["execution.json"]


def test_record_that_does_not_match_its_job_is_rejected(tmp_path):
    record = record_for(agent={"name": "lab-agent"})
    path = tmp_path / "execution.json"
    broken = [
        {**record, "format": "aigate.execution/windows-job/2"},
        {**record, "job": f"Local\\aigate-{OTHER_EID}"},
        {**record, "sid": "SYSTEM"},
        {**record, "status": "VERIFIED"},
        {**record, "members": ["4242"]},
        {**record, "pid": 0},
        {key: value for key, value in record.items() if key != "created_at"},
    ]
    for document in broken:
        path.write_text(json.dumps(document))
        with pytest.raises(IdentityError):
            winidentity.load_record(path)
    path.write_text("no-json")
    with pytest.raises(IdentityError):
        winidentity.load_record(path)


def test_summary_reports_the_observation_and_its_limitations():
    api = FakeApi()
    running(api)
    record = record_for()
    observation = winidentity.verify(
        record, api=api, start_time=lambda pid: CREATED, sid_of=lambda pid: SID, observed_at=START
    )

    summary = winidentity.summarize(record, observation)

    assert summary["execution_id"] == EID and summary["job"] == JOB
    assert summary["recorded"]["status"] == "ACTIVE"
    assert summary["observation"]["status"] == "ACTIVE"
    assert summary["limitations"], "el resumen debe declarar sus limitaciones"


# --- CLI -----------------------------------------------------------------------------------


def _cli(*arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "aigate.execution", *arguments],
        capture_output=True,
        text=True,
        check=False,
        cwd=ROOT,
    )


def test_cli_show_and_verify_keep_the_linux_record_and_its_format(tmp_path):
    record_path = tmp_path / "execution.json"
    scope = f"/user.slice/user-{os.getuid()}.slice/user@1001.service/app.slice/aigate-{EID}.scope"
    record = identity.build_record(
        execution_id=EID,
        agent={"name": "lab-agent", "provider": "lab", "route": "local"},
        pid=os.getpid(),
        start_time_ticks=1,
        cgroup_path=scope,
        namespace_name="aigate-lab",
        namespace_identity="net:[1]",
        status="NOT_RUNNING",
        reason="test",
        observed_at=START,
    )
    identity.save_record(record_path, record)

    shown = _cli("show", "--record", str(record_path))

    assert shown.returncode == 0, shown.stderr
    document = json.loads(shown.stdout)
    assert document["backend"] == "linux"
    assert document["execution_id"] == EID and document["agent"] == record["agent"]
    assert document["cgroup"] == record["cgroup"] and document["unit"].endswith(".scope")
    assert document["observation"]["status"] in {
        "VERIFIED",
        "MISMATCH",
        "NOT_RUNNING",
        "UNSUPPORTED",
    }

    checked = _cli("verify", "--record", str(record_path), "--json")

    payload = json.loads(checked.stdout)
    assert payload["backend"] == "linux" and payload["status"] == payload["observation"]["status"]
    assert checked.returncode == {"VERIFIED": 0, "UNSUPPORTED": 3}.get(payload["status"], 1)


@pytest.mark.skipif(WINDOWS, reason="el registro ajeno se muestra desde la otra plataforma")
def test_cli_shows_a_windows_record_without_accrediting_it(tmp_path):
    record_path = tmp_path / "execution-windows.json"
    winidentity.save_record(record_path, record_for())

    shown = _cli("show", "--record", str(record_path))

    assert shown.returncode == 0, shown.stderr
    document = json.loads(shown.stdout)
    assert document["job"] == JOB and document["backend"] == "linux"
    assert document["observation"]["status"] == "UNAVAILABLE"

    checked = _cli("verify", "--record", str(record_path))

    assert checked.returncode == 1
    assert "UNAVAILABLE" in checked.stdout and "Windows" in checked.stdout


def test_backend_support_and_identity_backend_follow_the_platform():
    support = backend_support()

    assert isinstance(support, Support)
    if WINDOWS:  # pragma: no cover - solo se ejecuta en Windows
        assert support.reason.startswith("Job Objects")
        return
    assert support.ok == cgroup.detect().ok, "en Linux el soporte es el de cgroup v2"
    assert identity_backend is identity, "sin envoltorios: mismos objetos que identity"
    for name in ("build_record", "load_record", "save_record", "summarize", "verify"):
        assert hasattr(identity_backend, name)
