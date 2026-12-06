"""Lado privilegiado de E7: aplica planes tipados en el namespace autorizado del agente.

Se instala como copia propiedad de root en ``/usr/local/lib/aigate-enforcer`` y se invoca
con ``sudo -n /usr/local/libexec/aigate-enforcer`` (sin argumentos; petición JSON por
stdin, respuesta JSON por stdout). Solo usa la biblioteca estándar.

Superficie aceptada (nada más):

* ``op``: ``status`` | ``preview`` | ``apply`` | ``rollback`` | ``cleanup``;
* ``agent``: nombre definido en ``/etc/aigate/enforcer.json`` (root). El namespace, la
  interfaz del perímetro, el uid del agente, el binario nft y el directorio de estado
  salen **solo** de esa configuración, nunca de la petición;
* ``revision``: id, huellas y entradas tipadas del plan E6 (sin texto nft);
* ``agent_process``: ``{pid, starttime}`` que se acredita contra el kernel;
* ``expected_effective`` y ``request_id`` para concurrencia e idempotencia.

Garantías: identidad del cliente por ``SUDO_UID``; mutaciones serializadas con ``flock``;
transacción nft completa validada (``nft -c``) antes de instalar; sustitución atómica de
la tabla propia ``inet aigate_policy``; verificación de los objetos efectivos y del ámbito
tras aplicar; registro ``pending`` antes del kernel y reconciliación al reabrir.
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
from pathlib import Path
from typing import Any, Final

from . import nft
from .scope import PinnedScope, ScopeError, accredit, open_netns, recheck

CONFIG_PATH: Final = "/etc/aigate/enforcer.json"
MAX_REQUEST: Final = 1 << 20
HISTORY_LIMIT: Final = 20
JOURNAL_LIMIT: Final = 200
OPS: Final = ("status", "preview", "apply", "rollback", "cleanup")
_TOKEN_RE: Final = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
_REV_RE: Final = re.compile(r"^r\d{4,}$")
_DIGEST_RE: Final = re.compile(r"^[0-9a-f]{16}$")
_KEYS: Final[dict[str, frozenset[str]]] = {
    "status": frozenset({"op", "agent", "request_id"}),
    "preview": frozenset({"op", "agent", "request_id", "revision", "agent_process"}),
    "apply": frozenset(
        {"op", "agent", "request_id", "revision", "agent_process", "expected_effective"}
    ),
    "rollback": frozenset({"op", "agent", "request_id", "agent_process", "expected_effective"}),
    "cleanup": frozenset({"op", "agent", "request_id", "expected_effective"}),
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


def _empty_state() -> dict[str, Any]:
    return {"format": 1, "effective": None, "history": [], "pending": None, "journal": []}


def _brief(installed: dict[str, Any] | None) -> dict[str, Any] | None:
    if installed is None:
        return None
    return {k: installed[k] for k in ("revision", "digest", "plan", "op_id", "installed_at")} | {
        "rules": [e["rule_id"] for e in installed["entries"]]
    }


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
            return _empty_state()
        return json.loads(path.read_text(encoding="utf-8"))

    def _save(self, agent: str, state: dict[str, Any]) -> None:
        state["journal"] = state["journal"][-JOURNAL_LIMIT:]
        state["history"] = state["history"][-HISTORY_LIMIT:]
        _atomic_write(self._state_path(agent), state)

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
        if agent not in self.config["agents"]:
            raise Rejected("unknown_agent", f"agente {agent!r} no autorizado en la configuración")
        request_id = request.get("request_id")
        if not isinstance(request_id, str) or not _TOKEN_RE.match(request_id):
            raise Rejected("invalid_request", "request_id obligatorio [A-Za-z0-9._:-]{1,80}")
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
        if "expected_effective" not in request:
            raise Rejected(
                "invalid_request", "expected_effective obligatorio (null si no hay ninguna)"
            )
        expected = request["expected_effective"]
        current = state["effective"]
        current_key = (
            None
            if current is None
            else {"revision": current["revision"], "digest": current["digest"]}
        )
        if expected != current_key:
            raise Rejected(
                "stale_request",
                f"la revisión efectiva es {current_key}, la petición esperaba {expected}",
            )

    # -- kernel --

    def _header(self, agent: str, installed: dict[str, Any]) -> nft.Header:
        return nft.Header(
            agent, installed["revision"], installed["digest"], installed["plan"], installed["op_id"]
        )

    def _entries(self, installed: dict[str, Any] | None, agent: str) -> list[nft.Entry]:
        return [] if installed is None else nft.parse_entries(installed["entries"], agent)

    def _kernel_matches(
        self, netns_fd: int, agent: str, agent_cfg: dict[str, Any], installed: dict[str, Any] | None
    ) -> tuple[bool, nft.TableState, list[str]]:
        table = self.runner.table(netns_fd)
        if installed is None:
            return (
                (not table.exists),
                table,
                ([] if not table.exists else ["tabla presente sin revisión efectiva"]),
            )
        problems = nft.verify(
            table,
            self._entries(installed, agent),
            agent_cfg["perimeter_iface"],
            self._header(agent, installed),
        )
        return not problems, table, problems

    def _install(
        self, netns_fd: int, agent: str, agent_cfg: dict[str, Any], installed: dict[str, Any] | None
    ) -> None:
        """Validate then atomically replace (or delete) the own table."""
        if installed is None:
            script = nft.render_delete()
        else:
            script = nft.render(
                self._entries(installed, agent),
                agent_cfg["perimeter_iface"],
                self._header(agent, installed),
            )
        self.runner.run(netns_fd, ["-c", "-f", "-"], script)
        self.runner.run(netns_fd, ["-f", "-"], script)

    def _guard_ownership(self, table: nft.TableState, agent: str) -> None:
        if table.exists and (not table.owned or table.header.get("agent") != agent):
            raise Rejected(
                "foreign_table",
                f"existe {nft.TABLE_FAMILY} {nft.TABLE_NAME} de propiedad incierta "
                f"({table.comment!r}); no se toca",
            )

    # -- reconciliación --

    def _reconcile(
        self, agent: str, agent_cfg: dict[str, Any], state: dict[str, Any], netns_fd: int
    ) -> dict[str, Any] | None:
        pending = state.get("pending")
        if not pending:
            return None
        target, previous = pending["target"], pending["previous"]
        ok_target, table, _ = self._kernel_matches(netns_fd, agent, agent_cfg, target)
        if ok_target:
            outcome = "kernel con la operación pendiente: se registra como efectiva"
            if pending["kind"] == "rollback":
                state["history"] = state["history"][:-1]
            else:
                state["history"].append(previous)
            state["effective"] = target
        else:
            ok_previous, _, _ = self._kernel_matches(netns_fd, agent, agent_cfg, previous)
            if ok_previous:
                outcome = "kernel con la revisión anterior: la operación pendiente no se aplicó"
            else:
                self._install(netns_fd, agent, agent_cfg, previous)
                restored, _, problems = self._kernel_matches(netns_fd, agent, agent_cfg, previous)
                if not restored:
                    state["effective_unverified"] = True
                    outcome = f"estado del kernel no verificable tras restaurar: {problems}"
                else:
                    outcome = "kernel desconocido: restaurada la última revisión buena"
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
        state["journal"].append({"request_id": f"reconcile:{pending['op_id']}", "response": record})
        if ok_target:
            # Un reintento con el mismo request_id tras perder la respuesta no repite el cambio.
            result = {"apply": "applied", "rollback": "rolled_back", "cleanup": "cleaned"}
            state["journal"].append(
                {
                    "request_id": pending["request_id"],
                    "response": {
                        "ok": True,
                        "op": pending["kind"],
                        "op_id": pending["op_id"],
                        "request_id": pending["request_id"],
                        "result": result[pending["kind"]],
                        "error": None,
                        "reconciled": record,
                        "effective": _brief(target),
                    },
                }
            )
        self._save(agent, state)
        return record

    # -- operaciones --

    def handle(self, request: Any, caller_uid: int) -> dict[str, Any]:
        op_id = uuid.uuid4().hex[:16]
        base = {"ok": False, "op": None, "op_id": op_id, "at": now_iso(self.clock), "error": None}
        try:
            op, agent, agent_cfg = self._validate(request, caller_uid)
        except Rejected as error:
            return base | {
                "result": "rejected",
                "error": {"code": error.code, "message": str(error)},
            }
        base |= {"op": op, "agent": agent, "request_id": request["request_id"]}
        with self._locked(agent):
            state = self._load(agent)
            netns_fd = None
            reconciled = None
            try:
                netns_fd, _ = open_netns(agent_cfg["netns_path"])
                reconciled = self._reconcile(agent, agent_cfg, state, netns_fd)
                if op in ("apply", "rollback", "cleanup"):
                    for item in state["journal"]:
                        if item["request_id"] == request["request_id"]:
                            return item["response"] | {
                                "replayed": True,
                                "effective_now": _brief(state["effective"]),
                            }
                response = getattr(self, f"_op_{op}")(
                    request, agent, agent_cfg, state, netns_fd, op_id
                )
                response = base | {"ok": True, "error": None} | response
            except Rejected as error:
                response = base | {
                    "result": "rejected",
                    "error": {"code": error.code, "message": str(error)},
                }
            except ScopeError as error:
                response = base | {
                    "result": "rejected",
                    "error": {"code": f"scope_{error.code}", "message": str(error)},
                }
            except NftError as error:
                response = base | {
                    "result": "failed",
                    "error": {"code": "nft_error", "message": str(error)},
                }
            finally:
                if netns_fd is not None:
                    os.close(netns_fd)
            response["reconciled"] = reconciled
            response["effective"] = _brief(self._load(agent)["effective"])
            if op in ("apply", "rollback", "cleanup") and response.get("result") not in (
                "rejected",
            ):
                state = self._load(agent)
                state["journal"].append({"request_id": request["request_id"], "response": response})
                self._save(agent, state)
            return response

    def _op_status(self, request, agent, agent_cfg, state, netns_fd, op_id) -> dict[str, Any]:
        consistent, table, problems = self._kernel_matches(
            netns_fd, agent, agent_cfg, state["effective"]
        )
        return {
            "result": "status",
            "consistent": consistent,
            "problems": problems,
            "kernel": {
                "exists": table.exists,
                "owned": table.owned,
                "header": table.header,
                "counters": table.counters(),
            },
            "history": [None if h is None else h["revision"] for h in state["history"]],
            "pending": state["pending"] is not None,
            "effective_unverified": bool(state.get("effective_unverified")),
            "foreign_digest": self.runner.ruleset_digest(netns_fd, exclude_own=True),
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

    def _scope(self, request: dict[str, Any], agent: str, agent_cfg: dict[str, Any]) -> PinnedScope:
        process = request.get("agent_process")
        if not isinstance(process, dict) or set(process) != {"pid", "starttime"}:
            raise Rejected("invalid_request", "agent_process = {pid, starttime}")
        return accredit(
            agent,
            agent_cfg,
            self.config["host_netns_path"],
            process["pid"],
            process["starttime"],
            self.proc,
        )

    def _op_preview(self, request, agent, agent_cfg, state, netns_fd, op_id) -> dict[str, Any]:
        target, entries = self._target(request, agent)
        target["op_id"] = op_id
        scope = self._scope(request, agent, agent_cfg)
        try:
            table = self.runner.table(scope.netns_fd)
            self._guard_ownership(table, agent)
            script = nft.render(entries, agent_cfg["perimeter_iface"], self._header(agent, target))
            self.runner.run(scope.netns_fd, ["-c", "-f", "-"], script)
            return {
                "result": "preview",
                "requested": {k: target[k] for k in ("revision", "digest", "plan")},
                "effective_before": _brief(state["effective"]),
                "changes": self._diff(state["effective"], target),
                "excluded": target["excluded"],
                "scope": scope.evidence(),
                "transaction_valid": True,
                "already_effective": self._same(state["effective"], target),
            }
        finally:
            scope.close()

    @staticmethod
    def _same(current: dict[str, Any] | None, target: dict[str, Any] | None) -> bool:
        if current is None or target is None:
            return current is target
        return all(current[k] == target[k] for k in ("revision", "digest", "plan"))

    def _mutate(
        self, kind, request, agent, agent_cfg, state, netns_fd, op_id, target, scope
    ) -> dict[str, Any]:
        previous = state["effective"]
        pin = scope.netns_fd if scope is not None else netns_fd
        table = self.runner.table(pin)
        self._guard_ownership(table, agent)
        if target is not None:
            target = target | {"op_id": op_id, "installed_at": now_iso(self.clock)}
            script = nft.render(
                self._entries(target, agent),
                agent_cfg["perimeter_iface"],
                self._header(agent, target),
            )
            self.runner.run(pin, ["-c", "-f", "-"], script)  # transacción completa válida
        host_before = self.runner.ruleset_digest(None, exclude_own=False)
        foreign_before = self.runner.ruleset_digest(pin, exclude_own=True)
        state["pending"] = {
            "op_id": op_id,
            "request_id": request["request_id"],
            "kind": kind,
            "target": target,
            "previous": previous,
        }
        self._save(agent, state)
        self._install(pin, agent, agent_cfg, target)
        self._fault("after_kernel")
        verified, table, problems = self._kernel_matches(pin, agent, agent_cfg, target)
        if scope is not None:
            problems += recheck(scope, self.proc)
        host_after = self.runner.ruleset_digest(None, exclude_own=False)
        foreign_after = self.runner.ruleset_digest(pin, exclude_own=True)
        common = {
            "requested": None
            if target is None
            else {k: target[k] for k in ("revision", "digest", "plan")},
            "effective_before": _brief(previous),
            "changes": self._diff(previous, target),
            "excluded": [] if target is None else target["excluded"],
            "scope": None if scope is None else scope.evidence(),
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
            self._install(pin, agent, agent_cfg, previous)
            restored, _, restore_problems = self._kernel_matches(pin, agent, agent_cfg, previous)
            state["pending"] = None
            state["effective_unverified"] = not restored
            self._save(agent, state)
            return common | {
                "ok": False,
                "result": "failed_restored" if restored else "failed_unverified",
                "error": {
                    "code": "verification_failed",
                    "message": "; ".join(problems + restore_problems),
                },
                "verification": {"verified": False, "problems": problems},
            }
        if kind == "rollback":
            state["history"] = state["history"][:-1]
        else:
            state["history"].append(previous)
        state["effective"] = target
        state["pending"] = None
        state.pop("effective_unverified", None)
        self._save(agent, state)
        return common | {
            "result": {"apply": "applied", "rollback": "rolled_back", "cleanup": "cleaned"}[kind],
            "installed": table.counters(),
            "verification": {"verified": True, "problems": [], "kernel_header": table.header},
        }

    def _op_apply(self, request, agent, agent_cfg, state, netns_fd, op_id) -> dict[str, Any]:
        self._check_expected(request, state)
        target, _ = self._target(request, agent)
        if self._same(state["effective"], target):
            consistent, table, problems = self._kernel_matches(
                netns_fd, agent, agent_cfg, state["effective"]
            )
            if consistent:
                return {
                    "result": "already_effective",
                    "requested": {k: target[k] for k in ("revision", "digest", "plan")},
                    "effective_before": _brief(state["effective"]),
                    "installed": table.counters(),
                    "verification": {"verified": True, "problems": []},
                }
        scope = self._scope(request, agent, agent_cfg)
        try:
            return self._mutate(
                "apply", request, agent, agent_cfg, state, netns_fd, op_id, target, scope
            )
        finally:
            scope.close()

    def _op_rollback(self, request, agent, agent_cfg, state, netns_fd, op_id) -> dict[str, Any]:
        self._check_expected(request, state)
        if not state["history"]:
            raise Rejected("no_history", "no hay revisión efectiva anterior a la que volver")
        target = state["history"][-1]
        scope = self._scope(request, agent, agent_cfg) if target is not None else None
        try:
            return self._mutate(
                "rollback", request, agent, agent_cfg, state, netns_fd, op_id, target, scope
            )
        finally:
            if scope is not None:
                scope.close()

    def _op_cleanup(self, request, agent, agent_cfg, state, netns_fd, op_id) -> dict[str, Any]:
        self._check_expected(request, state)
        table = self.runner.table(netns_fd)
        self._guard_ownership(table, agent)
        if state["effective"] is None and not table.exists:
            return {"result": "already_clean", "verification": {"verified": True, "problems": []}}
        return self._mutate(
            "cleanup", request, agent, agent_cfg, state, netns_fd, op_id, None, None
        )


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
    response = Enforcer(config, NftRunner(config["nft_path"])).handle(request, int(caller))
    print(json.dumps(response, ensure_ascii=False))
    return 0
