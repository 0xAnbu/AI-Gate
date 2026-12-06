"""Lado privilegiado de E7: aplica planes tipados en el namespace autorizado del agente.

Se instala como copia propiedad de root en ``/usr/local/lib/aigate-enforcer`` y se invoca
con ``sudo -n /usr/local/libexec/aigate-enforcer`` (sin argumentos; petición JSON por
stdin, respuesta JSON por stdout). Solo usa la biblioteca estándar.

Superficie aceptada (nada más):

* ``op``: ``status`` | ``preview`` | ``apply`` | ``rollback`` | ``cleanup`` | ``rebind``;
* ``agent``: nombre definido en ``/etc/aigate/enforcer.json`` (root). El namespace, la
  interfaz del perímetro, el uid del agente, el binario nft y el directorio de estado
  salen **solo** de esa configuración, nunca de la petición;
* ``revision``: id, huellas y entradas tipadas del plan E6 (sin texto nft);
* ``agent_process``: ``{pid, starttime}`` que se acredita contra el kernel;
* ``expected_effective`` (token ``{epoch, generation, revision, digest}``) y ``request_id``.

Invariante común (E7.1): toda operación, también ``status`` y la recuperación automática,
empieza fijando el namespace configurado por descriptor y rechazando el del host; ninguna
escritura en nftables ocurre si ese namespace no es el **vinculado** al estado persistido
(o no hay nada vinculado) ni si existe una ``inet aigate_policy`` sin marca de propiedad.
La generación cambia en cada transición confirmada (protección ABA) y cada ``request_id``
queda ligado a la huella de su petición.
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

from . import nft
from .scope import PinnedScope, ScopeError, accredit, open_netns, recheck

CONFIG_PATH: Final = "/etc/aigate/enforcer.json"
STATE_FORMAT: Final = 2
MAX_REQUEST: Final = 1 << 20
HISTORY_LIMIT: Final = 20
JOURNAL_LIMIT: Final = 200
REQUESTS_LIMIT: Final = 500
OPS: Final = ("status", "preview", "apply", "rollback", "cleanup", "rebind")
MUTATING: Final = frozenset({"apply", "rollback", "cleanup", "rebind"})
#: Recuperaciones que impiden mutar hasta resolverse (``restore_unverified`` no: un apply o
#: cleanup sobre la tabla propia es precisamente cómo se resuelve).
BLOCKING_RECOVERY: Final = frozenset({"netns_changed", "legacy_unbound", "foreign_table"})
_TOKEN_RE: Final = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
_REV_RE: Final = re.compile(r"^r\d{4,}$")
_DIGEST_RE: Final = re.compile(r"^[0-9a-f]{16}$")
_BASE: Final = frozenset({"op", "agent", "request_id"})
_KEYS: Final[dict[str, frozenset[str]]] = {
    "status": _BASE | {"agent_process"},
    "preview": _BASE | {"revision", "agent_process"},
    "apply": _BASE | {"revision", "agent_process", "expected_effective"},
    "rollback": _BASE | {"agent_process", "expected_effective"},
    "cleanup": _BASE | {"expected_effective"},
    "rebind": _BASE | {"agent_process", "expected_effective"},
}
#: Acción recomendada por código; E8 la muestra al operador.
ACTIONS: Final[dict[str, str]] = {
    "stale_request": "refrescar el estado, revisar los cambios y confirmar de nuevo",
    "request_id_conflict": "generar un request_id nuevo para una petición distinta",
    "recovery_required": "consultar status.current.recovery y seguir su acción",
    "netns_changed": "si el laboratorio se recreó, acreditar el agente en el nuevo namespace y "
    "ejecutar rebind; después aplicar la revisión deseada",
    "legacy_unbound": "acreditar el agente y ejecutar rebind (estado previo a E7.1 sin namespace)",
    "foreign_table": "inet aigate_policy no es de AIGate: retirarla o renombrarla fuera de AIGate",
    "restore_unverified": "aplicar una revisión o cleanup y comprobar status.kernel_consistent",
    "no_history": "no hay revisión efectiva anterior; aplicar una revisión guardada",
    "rebind_not_needed": "el namespace ya es el vinculado; usar apply/rollback/cleanup",
    "nft_error": "revisar el mensaje de nft; el estado efectivo anterior se conserva",
    "verification_failed": "consultar status; la revisión anterior sigue siendo la efectiva",
    "internal_error": "resultado sin confirmar; consultar status (reconcilia) antes de reintentar",
}


class Rejected(Exception):
    """Petición rechazada antes de mutar; ``code`` estable para la consola."""

    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


class NftError(RuntimeError):
    pass


class SimulatedCrash(RuntimeError):
    """Solo en pruebas: interrumpe la operación en un punto concreto."""


def now_iso(clock: Callable[[], float] = time.time) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(clock()))


CODE_MODULES: Final = ("nft.py", "scope.py", "helper.py")


def code_version(directory: Path | None = None) -> str:
    """Fingerprint of the privileged modules; installed copy vs. checkout under test."""
    base = Path(__file__).resolve().parent if directory is None else directory
    digest = hashlib.sha256()
    for name in CODE_MODULES:
        digest.update(name.encode() + b"\0" + (base / name).read_bytes())
    return digest.hexdigest()[:16]


HELPER_VERSION: Final = code_version()

# --- Configuración -----------------------------------------------------------------------


def _check_root_owned(path: Path, what: str) -> None:
    info = path.lstat()
    if (
        stat.S_ISLNK(info.st_mode)
        or info.st_uid != 0
        or info.st_mode & (stat.S_IWGRP | stat.S_IWOTH)
    ):
        raise Rejected(
            "untrusted_config", f"{what} {path} debe ser de root y no escribible por otros"
        )


def load_config(path: str | Path, require_root: bool = True) -> dict[str, Any]:
    source = Path(path)
    if require_root:
        _check_root_owned(source, "configuración")
    config = json.loads(source.read_text(encoding="utf-8"))
    if config.get("format") != 1 or not isinstance(config.get("agents"), dict):
        raise Rejected("invalid_config", f"{source}: formato desconocido")
    for key in ("authorized_uid",):
        if not isinstance(config.get(key), int):
            raise Rejected("invalid_config", f"{source}: falta {key}")
    for key in ("state_dir", "host_netns_path", "nft_path"):
        if not isinstance(config.get(key), str) or not config[key].startswith("/"):
            raise Rejected("invalid_config", f"{source}: {key} debe ser una ruta absoluta")
    for name, agent in config["agents"].items():
        if not re.match(r"^[a-z0-9][a-z0-9_-]{0,31}$", name):
            raise Rejected("invalid_config", f"agente inválido {name!r}")
        if not (
            isinstance(agent.get("netns_path"), str)
            and agent["netns_path"].startswith("/")
            and isinstance(agent.get("perimeter_iface"), str)
            and isinstance(agent.get("uid"), int)
        ):
            raise Rejected("invalid_config", f"agente {name}: netns_path, perimeter_iface y uid")
    if require_root:
        _check_root_owned(Path(config["nft_path"]), "binario nft")
    return config


# --- nft en un namespace fijado -------------------------------------------------------------


class NftRunner:
    """Run the configured nft binary, entering the network namespace held by ``netns_fd``."""

    def __init__(self, nft_path: str):
        self.nft_path = nft_path

    def run(self, netns_fd: int | None, args: list[str], script: str | None = None) -> str:
        def enter() -> None:
            if netns_fd is not None:
                os.setns(netns_fd, os.CLONE_NEWNET)

        try:
            result = subprocess.run(
                [self.nft_path, *args],
                input=script,
                capture_output=True,
                text=True,
                timeout=15,
                env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C"},
                preexec_fn=enter,
                pass_fds=() if netns_fd is None else (netns_fd,),
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as error:
            # binario ausente, setns denegado o timeout: error explícito, nunca éxito
            raise NftError(f"no se pudo ejecutar nft: {error}") from error
        if result.returncode != 0:
            raise NftError(result.stderr.strip() or f"nft salió con {result.returncode}")
        return result.stdout

    def table(self, netns_fd: int) -> nft.TableState:
        try:
            text = self.run(netns_fd, ["-j", "list", "table", nft.TABLE_FAMILY, nft.TABLE_NAME])
        except NftError as error:
            if "No such file" in str(error) or "does not exist" in str(error):
                return nft.ABSENT
            raise
        return nft.parse_table(text)

    def ruleset_digest(self, netns_fd: int | None, exclude_own: bool) -> str:
        """Stateless ruleset fingerprint (no counters), optionally without our table."""
        data = json.loads(self.run(netns_fd, ["-s", "-j", "list", "ruleset"]))
        items = []
        for item in data.get("nftables", []):
            if "metainfo" in item:
                continue
            body = next(iter(item.values()))
            is_own = (
                isinstance(body, dict)
                and body.get("family") == nft.TABLE_FAMILY
                and nft.TABLE_NAME in (body.get("name"), body.get("table"))
            )
            if exclude_own and is_own:
                continue
            items.append(item)
        return hashlib.sha256(nft.canonical(items)).hexdigest()[:16]


# --- Estado persistente ---------------------------------------------------------------------


def _atomic_write(path: Path, value: Any) -> None:
    data = (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def new_state() -> dict[str, Any]:
    return {
        "format": STATE_FORMAT,
        "epoch": uuid.uuid4().hex[:16],
        "generation": 0,
        "effective": None,
        "binding": None,
        "history": [],
        "pending": None,
        "recovery": None,
        "requests": {},
        "journal": [],
    }


def migrate_state(raw: dict[str, Any]) -> dict[str, Any]:
    """Read format 1 (E7) or 2 (E7.1). Format 1 never recorded a namespace: no binding.

    Nada se descarta: efectiva, historial, pendiente y diario se conservan. Los
    ``request_id`` antiguos no tenían huella: cualquier reutilización será conflicto.
    """
    if raw.get("format") == STATE_FORMAT:
        return raw
    if raw.get("format") != 1:
        raise Rejected("invalid_state", f"formato de estado desconocido {raw.get('format')!r}")
    state = new_state()
    state["effective"] = raw.get("effective")
    state["pending"] = raw.get("pending")
    state["history"] = list(raw.get("history") or [])
    state["journal"] = list(raw.get("journal") or [])
    state["requests"] = {
        item["request_id"]: {"fingerprint": None, "op": None, "state": "legacy", "at": None}
        for item in state["journal"]
        if not str(item.get("request_id", "")).startswith("reconcile:")
    }
    state["migrated_from"] = 1
    return state


def _brief(installed: dict[str, Any] | None) -> dict[str, Any] | None:
    if installed is None:
        return None
    return {k: installed[k] for k in ("revision", "digest", "plan", "op_id", "installed_at")} | {
        "rules": [e["rule_id"] for e in installed["entries"]]
    }


def token(state: dict[str, Any]) -> dict[str, Any]:
    """Concurrency token of the current effective state (incluye «sin revisión»)."""
    effective = state["effective"]
    return {
        "epoch": state["epoch"],
        "generation": state["generation"],
        "revision": None if effective is None else effective["revision"],
        "digest": None if effective is None else effective["digest"],
    }


def fingerprint(request: dict[str, Any]) -> str:
    """Canonical fingerprint of everything that determines an operation (not request_id)."""
    relevant = {k: request.get(k) for k in sorted(_KEYS[request["op"]] - {"request_id"})}
    return hashlib.sha256(nft.canonical(relevant)).hexdigest()[:32]


def _rejection(code: str, message: str) -> dict[str, Any]:
    return {"code": code, "message": message, "action": ACTIONS.get(code.removeprefix("scope_"))}


@dataclass
class NsPin:
    """The configured namespace, opened once per request and used for every nft call."""

    fd: int
    id: str
    host_id: str

    def evidence(self) -> dict[str, Any]:
        return {
            "netns_id": self.id,
            "host_netns_id": self.host_id,
            "not_host": self.id != self.host_id,
        }


@dataclass
class Ctx:
    op: str
    op_id: str
    agent: str
    cfg: dict[str, Any]
    state: dict[str, Any]
    pin: NsPin
    fingerprint: str | None


class Enforcer:
    """Privileged core. ``hooks`` is for tests only (fault injection); ``main`` never sets it."""

    def __init__(
        self,
        config: dict[str, Any],
        runner: NftRunner,
        clock: Callable[[], float] = time.time,
        proc: Path = Path("/proc"),
        hooks: dict[str, Callable[[], None]] | None = None,
    ):
        self.config = config
        self.runner = runner
        self.clock = clock
        self.proc = proc
        self.hooks = hooks or {}
        self.state_dir = Path(config["state_dir"])

    # -- infraestructura --

    def _fault(self, point: str) -> None:
        hook = self.hooks.get(point)
        if hook is not None:
            hook()

    @contextmanager
    def _locked(self, agent: str) -> Iterator[None]:
        self.state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (self.state_dir / f"{agent}.lock").open("a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def _state_path(self, agent: str) -> Path:
        return self.state_dir / f"{agent}.json"

    def _load(self, agent: str) -> dict[str, Any]:
        path = self._state_path(agent)
        if not path.exists():
            return new_state()
        return migrate_state(json.loads(path.read_text(encoding="utf-8")))

    def _save(self, agent: str, state: dict[str, Any]) -> None:
        state["journal"] = state["journal"][-JOURNAL_LIMIT:]
        state["history"] = state["history"][-HISTORY_LIMIT:]
        requests = state["requests"]
        for key in list(requests)[: max(0, len(requests) - REQUESTS_LIMIT)]:
            if requests[key]["state"] != "accepted":
                del requests[key]
        _atomic_write(self._state_path(agent), state)

    def _log(self, state: dict[str, Any], event: str, **data: Any) -> None:
        state["journal"].append({"request_id": f"event:{event}", "at": now_iso(self.clock)} | data)

    # -- validación de la petición --

    def _validate(self, request: Any, caller_uid: int) -> tuple[str, str, dict[str, Any]]:
        if caller_uid != self.config["authorized_uid"]:
            raise Rejected("unauthorized", f"uid {caller_uid} no autorizado")
        if not isinstance(request, dict):
            raise Rejected("invalid_request", "la petición debe ser un objeto JSON")
        op = request.get("op")
        if op not in OPS:
            raise Rejected("invalid_request", f"op {op!r} ∉ {OPS}")
        unknown = set(request) - _KEYS[op]
        if unknown:
            raise Rejected("invalid_request", f"campos no admitidos para {op}: {sorted(unknown)}")
        agent = request.get("agent")
        if not isinstance(agent, str) or agent not in self.config["agents"]:
            raise Rejected("unknown_agent", f"agente {agent!r} no autorizado en la configuración")
        request_id = request.get("request_id")
        if not isinstance(request_id, str) or not _TOKEN_RE.match(request_id):
            raise Rejected("invalid_request", "request_id obligatorio [A-Za-z0-9._:-]{1,80}")
        if op in MUTATING and "expected_effective" not in request:
            raise Rejected("invalid_request", "expected_effective obligatorio (token de status)")
        return op, agent, self.config["agents"][agent]

    def _target(
        self, request: dict[str, Any], agent: str
    ) -> tuple[dict[str, Any], list[nft.Entry]]:
        revision = request.get("revision")
        if not isinstance(revision, dict) or set(revision) != {
            "id",
            "digest",
            "plan_digest",
            "entries",
            "excluded",
        }:
            raise Rejected(
                "invalid_revision", "revision = {id, digest, plan_digest, entries, excluded}"
            )
        if not isinstance(revision["id"], str) or not _REV_RE.match(revision["id"]):
            raise Rejected("invalid_revision", "solo revisiones guardadas rNNNN")
        for key in ("digest", "plan_digest"):
            if not isinstance(revision[key], str) or not _DIGEST_RE.match(revision[key]):
                raise Rejected("invalid_revision", f"{key} inválido")
        try:
            entries = nft.parse_entries(revision["entries"], agent)
        except nft.PlanError as error:
            raise Rejected(f"plan_{error.code}", str(error)) from error
        if nft.plan_digest(entries) != revision["plan_digest"]:
            raise Rejected("plan_digest_mismatch", "las entradas no corresponden a plan_digest")
        excluded = revision["excluded"]
        if not isinstance(excluded, list) or len(excluded) > nft.MAX_ENTRIES:
            raise Rejected("invalid_revision", "excluded debe ser una lista")
        installed = {
            "revision": revision["id"],
            "digest": revision["digest"],
            "plan": revision["plan_digest"],
            "entries": [e.to_dict() for e in entries],
            "excluded": [
                {
                    "rule_id": str(x.get("rule_id")),
                    "status": str(x.get("status")),
                    "reason": str(x.get("reason"))[:2000],
                }
                for x in excluded
                if isinstance(x, dict)
            ],
        }
        return installed, entries

    @staticmethod
    def _check_expected(request: dict[str, Any], state: dict[str, Any]) -> None:
        current = token(state)
        if request["expected_effective"] != current:
            raise Rejected(
                "stale_request",
                f"el estado efectivo es {current}, la petición esperaba "
                f"{request['expected_effective']}",
            )

    # -- namespace, vinculación y propiedad --

    def _pin(self, agent_cfg: dict[str, Any]) -> NsPin:
        """Open the configured namespace and refuse the host's (every op, recovery included)."""
        fd, netns_id = open_netns(agent_cfg["netns_path"])
        try:
            info = os.stat(self.config["host_netns_path"])
        except OSError as error:
            os.close(fd)
            raise ScopeError("host_unreadable", f"no se identifica el host: {error}") from error
        host_id = (info.st_dev, info.st_ino)
        if netns_id == host_id:
            os.close(fd)
            raise ScopeError("host_netns", "el namespace configurado es el del host: rechazado")
        return NsPin(fd, f"{netns_id[0]}:{netns_id[1]}", f"{host_id[0]}:{host_id[1]}")

    def _owned_or_absent(self, fd: int, agent: str) -> nft.TableState:
        table = self.runner.table(fd)
        if table.exists and (not table.owned or table.header.get("agent") != agent):
            raise Rejected(
                "foreign_table",
                f"existe {nft.TABLE_FAMILY} {nft.TABLE_NAME} de propiedad incierta "
                f"({table.comment!r}); no se toca",
            )
        return table

    def _set_recovery(self, state: dict[str, Any], code: str, detail: str, **data: Any) -> None:
        state["recovery"] = {"code": code, "since": now_iso(self.clock), "detail": detail} | data
        self._log(state, f"recovery:{code}", detail=detail, **data)

    def _check_binding(self, ctx: Ctx) -> None:
        """Decide whether the pinned namespace is the one the persisted state refers to."""
        state, pin = ctx.state, ctx.pin
        binding, recovery = state["binding"], state["recovery"]
        # Una restauración no verificada puede haber dejado objetos propios en el kernel: el
        # namespace sigue vinculado aunque no haya efectiva ni pendiente.
        holds_state = (
            state["effective"] is not None
            or state["pending"] is not None
            or (recovery is not None and recovery["code"] == "restore_unverified")
        )
        if (
            recovery
            and recovery["code"] == "netns_changed"
            and recovery.get("bound_netns_id") == pin.id
        ):
            # el namespace vinculado volvió a estar en la ruta: se recupera lo que hubiera antes
            state["recovery"] = recovery.get("prior")
            self._log(state, "netns_restored", netns_id=pin.id)
        elif recovery and recovery["code"] == "foreign_table":
            state["recovery"] = None  # se reevalúa: la reconciliación la vuelve a fijar si sigue
        elif (
            recovery
            and recovery["code"] == "restore_unverified"
            and state["pending"] is None
            and (binding is None or binding["netns_id"] == pin.id)
        ):
            if self._kernel_matches(ctx, state["effective"])[0]:
                state["recovery"] = None
                self._log(state, "restore_verified_later")
        if state["recovery"] and state["recovery"]["code"] in BLOCKING_RECOVERY:
            return  # restore_unverified no bloquea, pero sí pasa por la comparación de vínculo
        if binding is None:
            pending = state["pending"]
            if pending is not None and "netns_id" in pending:
                return  # primera operación con fallo: la reconciliación compara su namespace
            if not holds_state:
                return
            matches, _, _ = self._kernel_matches(ctx, state["effective"])
            if state["pending"] is None and state["effective"] is not None and matches:
                state["binding"] = {
                    "netns_id": pin.id,
                    "since": now_iso(self.clock),
                    "source": "kernel_header",
                }
                self._log(state, "bound_from_kernel", netns_id=pin.id)
            else:
                self._set_recovery(
                    state,
                    "legacy_unbound",
                    "estado sin namespace registrado y sin evidencia inequívoca en el kernel",
                    current_netns_id=pin.id,
                )
        elif binding["netns_id"] != pin.id:
            if not holds_state:
                state["binding"] = None  # nada instalado: se vinculará al aplicar
                self._log(state, "unbound_empty", previous=binding["netns_id"], current=pin.id)
            else:
                self._set_recovery(
                    state,
                    "netns_changed",
                    "la ruta configurada apunta a otro namespace; no se recupera ni se aplica "
                    "nada en él sin rebind",
                    bound_netns_id=binding["netns_id"],
                    current_netns_id=pin.id,
                    prior=recovery,
                )

    # -- kernel --

    def _header(self, agent: str, installed: dict[str, Any]) -> nft.Header:
        return nft.Header(
            agent, installed["revision"], installed["digest"], installed["plan"], installed["op_id"]
        )

    def _entries(self, installed: dict[str, Any] | None, agent: str) -> list[nft.Entry]:
        return [] if installed is None else nft.parse_entries(installed["entries"], agent)

    def _kernel_matches(
        self, ctx: Ctx, installed: dict[str, Any] | None
    ) -> tuple[bool, nft.TableState, list[str]]:
        table = self.runner.table(ctx.pin.fd)
        if installed is None:
            problems = [] if not table.exists else ["tabla presente sin revisión efectiva"]
            return not table.exists, table, problems
        problems = nft.verify(
            table,
            self._entries(installed, ctx.agent),
            ctx.cfg["perimeter_iface"],
            self._header(ctx.agent, installed),
        )
        return not problems, table, problems

    def _install(self, ctx: Ctx, installed: dict[str, Any] | None) -> None:
        """The only kernel writer: ownership re-checked, then validate and replace/delete."""
        self._owned_or_absent(ctx.pin.fd, ctx.agent)
        if installed is None:
            script = nft.render_delete()
        else:
            script = nft.render(
                self._entries(installed, ctx.agent),
                ctx.cfg["perimeter_iface"],
                self._header(ctx.agent, installed),
            )
        self.runner.run(ctx.pin.fd, ["-c", "-f", "-"], script)
        self.runner.run(ctx.pin.fd, ["-f", "-"], script)

    # -- reconciliación --

    @staticmethod
    def _resolve_request(state: dict[str, Any], request_id: str, response: dict | None) -> None:
        entry = state["requests"].get(request_id)
        if entry is None:
            return
        if response is None:
            del state["requests"][request_id]  # sin efecto: el reintento idéntico se ejecuta
        else:
            entry |= {"state": "done", "response": response}

    def _reconcile(self, ctx: Ctx) -> dict[str, Any] | None:
        state = ctx.state
        pending = state["pending"]
        if not pending or state["recovery"]:
            return None
        if pending.get("netns_id") != ctx.pin.id:
            self._set_recovery(
                state,
                "netns_changed",
                "la operación pendiente se hizo en otro namespace; no se recupera aquí",
                bound_netns_id=pending.get("netns_id"),
                current_netns_id=ctx.pin.id,
            )
            return {
                "op_id": pending["op_id"],
                "outcome": "bloqueada: otro namespace",
                "applied": None,
            }
        target, previous = pending["target"], pending["previous"]
        ok_target, table, _ = self._kernel_matches(ctx, target)
        if table.exists and (not table.owned or table.header.get("agent") != ctx.agent):
            self._set_recovery(
                state,
                "foreign_table",
                f"tabla de propiedad incierta ({table.comment!r}) durante la recuperación",
                pending_op_id=pending["op_id"],
            )
            return {"op_id": pending["op_id"], "outcome": "bloqueada: tabla ajena", "applied": None}
        if ok_target:
            outcome = "kernel con la operación pendiente: se registra como efectiva"
            if pending["kind"] == "rollback":
                state["history"] = state["history"][:-1]
            else:
                state["history"].append(previous)
            state["effective"] = target
            state["generation"] = pending["generation_before"] + 1
            state["binding"] = {
                "netns_id": ctx.pin.id,
                "since": now_iso(self.clock),
                "op_id": pending["op_id"],
            }
        else:
            ok_previous, _, _ = self._kernel_matches(ctx, previous)
            if ok_previous:
                outcome = "kernel con la revisión anterior: la operación pendiente no se aplicó"
            else:
                self._install(ctx, previous)
                restored, _, problems = self._kernel_matches(ctx, previous)
                if restored:
                    outcome = "kernel desconocido: restaurada la última revisión buena"
                else:
                    outcome = "restauración no verificable"
                    self._set_recovery(state, "restore_unverified", f"{problems}")
            state["effective"] = previous
        record = {
            "op_id": pending["op_id"],
            "request_id": pending["request_id"],
            "outcome": outcome,
            "applied": ok_target,
            "at": now_iso(self.clock),
            "kernel_header": table.header,
        }
        state["pending"] = None
        self._log(state, "reconcile", **record)
        result = {"apply": "applied", "rollback": "rolled_back", "cleanup": "cleaned"}
        self._resolve_request(
            state,
            pending["request_id"],
            {
                "ok": True,
                "op": pending["kind"],
                "op_id": pending["op_id"],
                "request_id": pending["request_id"],
                "result": result[pending["kind"]],
                "error": None,
                "reconciled": record,
                "after": {"effective": _brief(target), "generation": state["generation"]},
            }
            if ok_target
            else None,
        )
        return record

    # -- operaciones --

    def _current(self, state: dict[str, Any]) -> dict[str, Any]:
        recovery = state["recovery"]
        pending = state["pending"]
        return {
            "token": token(state),
            "effective": _brief(state["effective"]),
            "generation": state["generation"],
            "binding": state["binding"],
            "pending": None
            if pending is None
            else {k: pending[k] for k in ("op_id", "request_id", "kind")},
            "recovery": None
            if recovery is None
            else recovery | {"action": ACTIONS.get(recovery["code"])},
            "history": [None if h is None else h["revision"] for h in state["history"]],
        }

    def _dispatch(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        state = ctx.state
        self._check_binding(ctx)
        reconciled = self._reconcile(ctx)
        self._save(ctx.agent, state)
        extra = {"reconciled": reconciled, "namespace": ctx.pin.evidence(), "replayed": False}
        if ctx.op in MUTATING:
            ctx.fingerprint = fingerprint(request)
            entry = state["requests"].get(request["request_id"])
            if entry is not None and entry["fingerprint"] != ctx.fingerprint:
                raise Rejected(
                    "request_id_conflict", "el request_id ya se usó para una petición distinta"
                )
            if entry is not None and entry["state"] == "done":
                return entry["response"] | extra | {"replayed": True, "historical": True}
            recovery = state["recovery"]
            if recovery and recovery["code"] in BLOCKING_RECOVERY and ctx.op != "rebind":
                raise Rejected(
                    "recovery_required",
                    f"recuperación pendiente ({recovery['code']}): {recovery['detail']}",
                )
        return extra | getattr(self, f"_op_{ctx.op}")(request, ctx)

    def handle(self, request: Any, caller_uid: int) -> dict[str, Any]:
        op_id = uuid.uuid4().hex[:16]
        base = {
            "ok": False,
            "op": None,
            "op_id": op_id,
            "at": now_iso(self.clock),
            "error": None,
            "helper_version": HELPER_VERSION,
        }
        try:
            op, agent, agent_cfg = self._validate(request, caller_uid)
        except Rejected as error:
            return base | {"result": "rejected", "error": _rejection(error.code, str(error))}
        base |= {
            "op": op,
            "agent": agent,
            "request_id": request["request_id"],
            "kernel_consistent": None,
            "scope_verified": False,
            "connection_verified": False,
        }
        with self._locked(agent):
            try:
                state = self._load(agent)
                pin = self._pin(agent_cfg)
                try:
                    ctx = Ctx(op, op_id, agent, agent_cfg, state, pin, None)
                    response = base | {"ok": True} | self._dispatch(request, ctx)
                finally:
                    os.close(pin.fd)
            except Rejected as error:
                response = base | {
                    "result": "rejected",
                    "error": _rejection(error.code, str(error)),
                }
            except ScopeError as error:
                response = base | {
                    "result": "rejected",
                    "error": _rejection(f"scope_{error.code}", str(error)),
                }
            except NftError as error:
                response = base | {"result": "failed", "error": _rejection("nft_error", str(error))}
            state = self._load(agent)
            if (
                op in MUTATING
                and response.get("result") != "rejected"
                and not response.get("replayed")
            ):
                request_id = request["request_id"]
                entry = state["requests"].get(request_id)
                if entry is not None and entry.get("op_id") == op_id and entry["state"] == "done":
                    entry["response"] = dict(response)  # misma ejecución: respuesta completa
                    self._save(agent, state)
                elif entry is None and response.get("ok"):
                    # sin transición (already_effective, already_clean): nada que reconciliar.
                    # Un fallo antes de aceptar no se registra: el reintento idéntico se ejecuta;
                    # una entrada «accepted» la resuelve la reconciliación, nunca esta ruta.
                    state["requests"][request_id] = {
                        "fingerprint": fingerprint(request),
                        "op": op,
                        "op_id": op_id,
                        "state": "done",
                        "at": response["at"],
                        "response": dict(response),
                    }
                    self._save(agent, state)
            return response | {"current": self._current(state)}

    def _scope(self, request: dict[str, Any], ctx: Ctx) -> PinnedScope:
        process = request.get("agent_process")
        if not isinstance(process, dict) or set(process) != {"pid", "starttime"}:
            raise Rejected("invalid_request", "agent_process = {pid, starttime}")
        scope = accredit(
            ctx.agent,
            ctx.cfg,
            self.config["host_netns_path"],
            process["pid"],
            process["starttime"],
            self.proc,
        )
        if f"{scope.netns_id[0]}:{scope.netns_id[1]}" != ctx.pin.id:
            scope.close()
            raise ScopeError("netns_changed", "el namespace cambió durante la petición")
        return scope

    def _op_status(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        consistent, table, problems = self._kernel_matches(ctx, ctx.state["effective"])
        scope_evidence = None
        if "agent_process" in request:
            scope = self._scope(request, ctx)
            scope_evidence = scope.evidence()
            scope.close()
        return {
            "result": "status",
            "kernel_consistent": consistent and ctx.state["recovery"] is None,
            "scope_verified": scope_evidence is not None,
            "scope": scope_evidence,
            "problems": problems,
            "kernel": {
                "exists": table.exists,
                "owned": table.owned,
                "header": table.header,
                "counters": table.counters(),
            },
            "foreign_digest": self.runner.ruleset_digest(ctx.pin.fd, exclude_own=True),
        }

    def _diff(
        self, current: dict[str, Any] | None, target: dict[str, Any] | None
    ) -> dict[str, Any]:
        old = {e["rule_id"]: e for e in (current or {}).get("entries", [])}
        new = {e["rule_id"]: e for e in (target or {}).get("entries", [])}
        return {
            "install": [new[k] for k in new if k not in old or old[k] != new[k]],
            "remove": [old[k] for k in old if k not in new or old[k] != new[k]],
            "keep": [k for k in new if k in old and old[k] == new[k]],
        }

    def _op_preview(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        target, entries = self._target(request, ctx.agent)
        target["op_id"] = ctx.op_id
        scope = self._scope(request, ctx)
        try:
            self._owned_or_absent(ctx.pin.fd, ctx.agent)
            script = nft.render(
                entries, ctx.cfg["perimeter_iface"], self._header(ctx.agent, target)
            )
            self.runner.run(ctx.pin.fd, ["-c", "-f", "-"], script)  # solo comprobación
            return {
                "result": "preview",
                "scope_verified": True,
                "requested": {k: target[k] for k in ("revision", "digest", "plan")},
                "effective_before": _brief(ctx.state["effective"]),
                "changes": self._diff(ctx.state["effective"], target),
                "excluded": target["excluded"],
                "scope": scope.evidence(),
                "transaction_valid": True,
                "already_effective": self._same(ctx.state["effective"], target),
                "blocked_by_recovery": ctx.state["recovery"] is not None,
            }
        finally:
            scope.close()

    @staticmethod
    def _same(current: dict[str, Any] | None, target: dict[str, Any] | None) -> bool:
        if current is None or target is None:
            return current is target
        return all(current[k] == target[k] for k in ("revision", "digest", "plan"))

    def _mutate(
        self, kind: str, request: dict[str, Any], ctx: Ctx, target: dict | None, scope
    ) -> dict[str, Any]:
        state = ctx.state
        previous = state["effective"]
        self._owned_or_absent(ctx.pin.fd, ctx.agent)
        if target is not None:
            target = target | {"op_id": ctx.op_id, "installed_at": now_iso(self.clock)}
            script = nft.render(
                self._entries(target, ctx.agent),
                ctx.cfg["perimeter_iface"],
                self._header(ctx.agent, target),
            )
            self.runner.run(ctx.pin.fd, ["-c", "-f", "-"], script)  # transacción completa válida
        host_before = self.runner.ruleset_digest(None, exclude_own=False)
        foreign_before = self.runner.ruleset_digest(ctx.pin.fd, exclude_own=True)
        # La huella del request_id se persiste con el pendiente, antes de tocar el kernel.
        state["requests"][request["request_id"]] = {
            "fingerprint": ctx.fingerprint,
            "op": ctx.op,
            "op_id": ctx.op_id,
            "state": "accepted",
            "at": now_iso(self.clock),
        }
        state["pending"] = {
            "op_id": ctx.op_id,
            "request_id": request["request_id"],
            "kind": kind,
            "target": target,
            "previous": previous,
            "netns_id": ctx.pin.id,
            "generation_before": state["generation"],
        }
        self._save(ctx.agent, state)
        self._install(ctx, target)
        self._fault("after_kernel")
        verified, table, problems = self._kernel_matches(ctx, target)
        if scope is not None:
            problems += recheck(scope, self.proc)
        host_after = self.runner.ruleset_digest(None, exclude_own=False)
        foreign_after = self.runner.ruleset_digest(ctx.pin.fd, exclude_own=True)
        common = {
            "requested": None
            if target is None
            else {k: target[k] for k in ("revision", "digest", "plan")},
            "effective_before": _brief(previous),
            "changes": self._diff(previous, target),
            "excluded": [] if target is None else target["excluded"],
            "scope": None if scope is None else scope.evidence(),
            "scope_verified": scope is not None and not problems,
            "preservation": {
                "host_ruleset_before": host_before,
                "host_ruleset_after": host_after,
                "host_preserved": host_before == host_after,
                "foreign_in_netns_before": foreign_before,
                "foreign_in_netns_after": foreign_after,
                "foreign_preserved": foreign_before == foreign_after,
            },
        }
        if problems or not verified:
            self._install(ctx, previous)
            restored, _, restore_problems = self._kernel_matches(ctx, previous)
            state["pending"] = None
            if not restored:
                self._set_recovery(state, "restore_unverified", "; ".join(restore_problems))
                if state["binding"] is None:  # lo que quede en el kernel es de este namespace
                    state["binding"] = {
                        "netns_id": ctx.pin.id,
                        "since": now_iso(self.clock),
                        "op_id": ctx.op_id,
                    }
            response = common | {
                "ok": False,
                "result": "failed_restored" if restored else "failed_unverified",
                "kernel_consistent": restored,
                "error": _rejection("verification_failed", "; ".join(problems + restore_problems)),
                "verification": {"verified": False, "problems": problems},
            }
            self._done(ctx, request, response)
            self._save(ctx.agent, state)
            return response
        if kind == "rollback":
            state["history"] = state["history"][:-1]
        else:
            state["history"].append(previous)
        state["effective"] = target
        state["pending"] = None
        state["recovery"] = None
        state["generation"] += 1
        state["binding"] = {
            "netns_id": ctx.pin.id,
            "since": now_iso(self.clock),
            "op_id": ctx.op_id,
        }
        response = common | {
            "result": {"apply": "applied", "rollback": "rolled_back", "cleanup": "cleaned"}[kind],
            "kernel_consistent": True,
            "installed": table.counters(),
            "verification": {"verified": True, "problems": [], "kernel_header": table.header},
        }
        self._done(ctx, request, response)
        self._save(ctx.agent, state)  # transición y resultado del request_id en una escritura
        self._fault("after_commit")
        return response

    def _done(self, ctx: Ctx, request: dict[str, Any], response: dict[str, Any]) -> None:
        """Bind the request_id to its result in the same state write as the transition."""
        ctx.state["requests"][request["request_id"]] = {
            "fingerprint": ctx.fingerprint,
            "op": ctx.op,
            "op_id": ctx.op_id,
            "state": "done",
            "at": now_iso(self.clock),
            "response": {
                "ok": response.get("ok", True),
                "op": ctx.op,
                "op_id": ctx.op_id,
                "request_id": request["request_id"],
                "error": None,
            }
            | response,
        }

    def _op_apply(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        self._check_expected(request, ctx.state)
        target, _ = self._target(request, ctx.agent)
        scope = self._scope(request, ctx)  # siempre: también si el plan ya está instalado
        try:
            if self._same(ctx.state["effective"], target):
                consistent, table, _ = self._kernel_matches(ctx, ctx.state["effective"])
                if consistent:
                    return {
                        "result": "already_effective",
                        "kernel_consistent": True,
                        "scope_verified": True,
                        "scope": scope.evidence(),
                        "requested": {k: target[k] for k in ("revision", "digest", "plan")},
                        "effective_before": _brief(ctx.state["effective"]),
                        "installed": table.counters(),
                        "verification": {"verified": True, "problems": []},
                    }
            return self._mutate("apply", request, ctx, target, scope)
        finally:
            scope.close()

    def _op_rollback(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        self._check_expected(request, ctx.state)
        if not ctx.state["history"]:
            raise Rejected("no_history", "no hay revisión efectiva anterior a la que volver")
        target = ctx.state["history"][-1]
        scope = self._scope(request, ctx) if target is not None else None
        try:
            return self._mutate("rollback", request, ctx, target, scope)
        finally:
            if scope is not None:
                scope.close()

    def _op_cleanup(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        self._check_expected(request, ctx.state)
        table = self._owned_or_absent(ctx.pin.fd, ctx.agent)
        if ctx.state["effective"] is None and not table.exists:
            return {
                "result": "already_clean",
                "kernel_consistent": True,
                "verification": {"verified": True, "problems": []},
            }
        return self._mutate("cleanup", request, ctx, None, None)

    def _op_rebind(self, request: dict[str, Any], ctx: Ctx) -> dict[str, Any]:
        """Adopt the current namespace after a legitimate lab re-creation. Installs nothing.

        Recuperar una transacción y aplicar a un ámbito nuevo son cosas distintas: rebind
        abandona la operación pendiente y la revisión efectiva del namespace anterior
        (quedan en historial y diario) y deja el nuevo namespace sin reglas propias.
        Después el operador aplica voluntariamente la revisión que quiera.
        """
        state = ctx.state
        self._check_expected(request, state)
        recovery = state["recovery"]
        if recovery is None or recovery["code"] not in ("netns_changed", "legacy_unbound"):
            raise Rejected("rebind_not_needed", "no hay un cambio de namespace que adoptar")
        scope = self._scope(request, ctx)
        try:
            table = self._owned_or_absent(ctx.pin.fd, ctx.agent)
            if table.exists:
                self._install(ctx, None)  # tabla propia de origen desconocido: solo se retira
            empty, _, problems = self._kernel_matches(ctx, None)
            if not empty:
                raise Rejected("verification_failed", "; ".join(problems))
            abandoned = state["pending"]
            if abandoned is not None:
                self._resolve_request(
                    state,
                    abandoned["request_id"],
                    {
                        "ok": False,
                        "op": abandoned["kind"],
                        "op_id": abandoned["op_id"],
                        "request_id": abandoned["request_id"],
                        "result": "abandoned",
                        "error": _rejection("netns_changed", "operación abandonada por rebind"),
                    },
                )
            if state["effective"] is not None:
                state["history"].append(state["effective"])
            self._log(
                state,
                "rebind",
                previous_binding=state["binding"],
                recovery=recovery,
                abandoned_pending=None if abandoned is None else abandoned["op_id"],
                netns_id=ctx.pin.id,
            )
            state |= {
                "effective": None,
                "pending": None,
                "recovery": None,
                "generation": state["generation"] + 1,
                "binding": {
                    "netns_id": ctx.pin.id,
                    "since": now_iso(self.clock),
                    "op_id": ctx.op_id,
                    "source": "rebind",
                },
            }
            response = {
                "result": "rebound",
                "kernel_consistent": True,
                "scope_verified": True,
                "scope": scope.evidence(),
                "abandoned_pending": None if abandoned is None else abandoned["op_id"],
                "previous_recovery": recovery,
            }
            self._done(ctx, request, response)
            self._save(ctx.agent, state)
            return response
        finally:
            scope.close()


def main(argv: list[str] | None = None) -> int:
    """Entry point of the installed helper. No arguments: JSON request on stdin."""
    if argv:
        print(
            json.dumps(
                {"ok": False, "error": {"code": "invalid_request", "message": "sin argumentos"}}
            )
        )
        return 2
    if os.geteuid() != 0:
        print(
            json.dumps({"ok": False, "error": {"code": "not_root", "message": "invocar con sudo"}})
        )
        return 2
    caller = os.environ.get("SUDO_UID")
    if caller is None or not caller.isdigit():
        print(
            json.dumps({"ok": False, "error": {"code": "unauthorized", "message": "sin SUDO_UID"}})
        )
        return 2
    try:
        config = load_config(CONFIG_PATH)
        state_dir = Path(config["state_dir"])
        state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        _check_root_owned(state_dir, "directorio de estado")
        raw = sys.stdin.read(MAX_REQUEST + 1)
        if len(raw) > MAX_REQUEST:
            raise Rejected("invalid_request", "petición demasiado grande")
        request = json.loads(raw)
    except (Rejected, ValueError, OSError) as error:
        code = error.code if isinstance(error, Rejected) else "invalid_request"
        print(json.dumps({"ok": False, "error": {"code": code, "message": str(error)}}))
        return 2
    try:
        response = Enforcer(config, NftRunner(config["nft_path"])).handle(request, int(caller))
    except Exception as error:  # estado ilegible, disco lleno…: JSON explícito, nunca éxito
        error_type = type(error).__name__
        response = {
            "ok": False,
            "result": "failed",
            "error": _rejection("internal_error", f"{error_type}: {error}"),
            "helper_version": HELPER_VERSION,
        }
        print(json.dumps(response, ensure_ascii=False))
        return 1
    print(json.dumps(response, ensure_ascii=False))
    return 0
