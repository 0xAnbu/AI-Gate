"""Almacén local de reglas: borrador, revisiones guardadas, historial y restauración lógica.

Ubicación: ``--store``/``PolicyStore(root)``; si no se indica, la variable de entorno
``AIGATE_POLICY_STORE`` (ruta absoluta, persistente e independiente del directorio de
arranque); si tampoco existe, ``var/policy/`` del checkout (valor de desarrollo,
ignorado por Git). Disposición::

    lock                 # flock exclusivo para escribir, compartido para leer
    state.json           # head, secuencia, borrador (base, versión, reglas), applied
    revisions/rNNNN.json # revisión inmutable una vez publicada en state.json

Garantías:

* **Atómico.** Cada fichero se escribe en temporal + ``fsync`` + ``os.replace``. La
  revisión nueva se escribe primero; ``state.json`` es el punto de publicación. Un
  fallo antes de publicar deja visible la última revisión válida completa.
* **Sin sobrescrituras silenciosas.** Guardar exige la revisión esperada (por defecto,
  la base del borrador) y editar el borrador admite su versión esperada; ambas se
  comprueban dentro del mismo ``flock`` exclusivo → :class:`RevisionConflict`.
* **Guardar ≠ instalar ≠ verificar.** E6 nunca aplica: ``installed_revision`` es ``None``
  y cada revisión informa ``effective_state = not_applied``. E7 registrará el plan
  instalado y la conectividad verificada.
* **Guardar sin cambios** devuelve ``created = False`` y la revisión vigente, sin crear
  otra (doble clic o rerun inocuos).
"""

from __future__ import annotations

import fcntl
import hashlib
import json
import os
import re
import tempfile
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from aigate.policy.rules import (
    Issue,
    Rule,
    RuleValidationError,
    ValidationReport,
    require_rule,
    validate_rules,
)

STORE_FORMAT: Final = 1
STORE_ENV: Final = "AIGATE_POLICY_STORE"
#: Valor de desarrollo: ``var/policy`` en la raíz del checkout, no en el directorio actual.
DEV_STORE: Final = Path(__file__).resolve().parents[3] / "var" / "policy"
STATE_FILE: Final = "state.json"
LOCK_FILE: Final = "lock"
REVISIONS_DIR: Final = "revisions"
EMPTY: Final = "empty"
DRAFT: Final = "draft"
HEAD: Final = "head"
_REV_RE: Final = re.compile(r"^r\d{4,}$")
#: ``save_draft`` sin revisión esperada explícita: usa la base del borrador.
FROM_DRAFT_BASE: Final = "<draft-base>"


class StoreError(RuntimeError):
    """Almacén ausente, corrupto o referencia inexistente."""


class RevisionConflict(StoreError):
    """La revisión o versión esperada ya no es la vigente: otro escritor se adelantó."""


def default_store_path() -> Path:
    """``$AIGATE_POLICY_STORE`` (absoluta) o ``var/policy`` del checkout.

    Raises:
        StoreError: la variable apunta a una ruta relativa (dependería del cwd).
    """
    configured = os.environ.get(STORE_ENV)
    if not configured:
        return DEV_STORE
    path = Path(configured).expanduser()
    if not path.is_absolute():
        raise StoreError(f"{STORE_ENV} debe ser una ruta absoluta, no {configured!r}")
    return path


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def rules_digest(rules: Iterable[Mapping[str, Any]]) -> str:
    ordered = sorted((dict(r) for r in rules), key=lambda r: r["id"])
    return hashlib.sha256(_canonical(ordered)).hexdigest()[:16]


def _fsync_dir(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_write_json(path: Path, value: Any) -> None:
    data = (json.dumps(value, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode()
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
    _fsync_dir(path.parent)


@dataclass(frozen=True)
class Revision:
    id: str
    seq: int
    parent: str | None
    created_at: str
    message: str
    restored_from: str | None
    rules: tuple[dict[str, Any], ...]
    digest: str

    def parsed_rules(self) -> list[Rule]:
        return [require_rule(r) for r in self.rules]

    def summary(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "parent": self.parent,
            "created_at": self.created_at,
            "message": self.message,
            "restored_from": self.restored_from,
            "rules": len(self.rules),
            "enabled": sum(1 for r in self.rules if r.get("enabled", True)),
            "digest": self.digest,
        }

    def to_dict(self) -> dict[str, Any]:
        return {**self.summary(), "rules": list(self.rules), "seq": self.seq}


def diff_rules(
    old: Iterable[Mapping[str, Any]], new: Iterable[Mapping[str, Any]]
) -> dict[str, Any]:
    """Rules added, removed and changed (by ``id``) with the fields that differ."""
    a = {r["id"]: dict(r) for r in old}
    b = {r["id"]: dict(r) for r in new}
    changed = []
    for rid in sorted(a.keys() & b.keys()):
        fields = sorted(k for k in a[rid].keys() | b[rid].keys() if a[rid].get(k) != b[rid].get(k))
        if fields:
            changed.append({"rule_id": rid, "fields": fields, "before": a[rid], "after": b[rid]})
    return {
        "added": [b[rid] for rid in sorted(b.keys() - a.keys())],
        "removed": [a[rid] for rid in sorted(a.keys() - b.keys())],
        "changed": changed,
        "unchanged": sum(1 for rid in a.keys() & b.keys() if a[rid] == b[rid]),
    }


@dataclass(frozen=True)
class SaveResult:
    """Resultado de guardar: la revisión vigente y si se creó una nueva."""

    revision: Revision
    created: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            **self.revision.summary(),
            "created": self.created,
            "outcome": "saved" if self.created else "unchanged",
            "effective_state": "not_applied",
        }


class PolicyStore:
    """Local revision store shared by the CLI and the future console."""

    def __init__(self, root: str | Path | None = None):
        self.root = Path(root) if root is not None else default_store_path()

    # -- infraestructura --

    @property
    def _state_path(self) -> Path:
        return self.root / STATE_FILE

    def _revision_path(self, revision_id: str) -> Path:
        if not _REV_RE.match(revision_id):
            raise StoreError(f"referencia de revisión inválida {revision_id!r}")
        return self.root / REVISIONS_DIR / f"{revision_id}.json"

    @contextmanager
    def _locked(self, exclusive: bool) -> Iterator[None]:
        if not self._state_path.is_file():
            raise StoreError(f"No hay almacén en {self.root}. Créalo con: init")
        with (self.root / LOCK_FILE).open("a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH)
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def _read_state(self) -> dict[str, Any]:
        try:
            state = json.loads(self._state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            raise StoreError(f"{self._state_path}: ilegible: {error}") from error
        if not isinstance(state, dict) or state.get("format") != STORE_FORMAT:
            raise StoreError(f"{self._state_path}: formato de almacén desconocido")
        return state

    def _publish_state(self, state: dict[str, Any]) -> None:
        """Punto de publicación: tras esta escritura los lectores ven el estado nuevo."""
        atomic_write_json(self._state_path, state)

    def _load_revision(self, revision_id: str) -> Revision:
        path = self._revision_path(revision_id)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            raise StoreError(f"revisión {revision_id} ilegible o inexistente: {error}") from error
        revision = Revision(
            id=data["id"],
            seq=data["seq"],
            parent=data["parent"],
            created_at=data["created_at"],
            message=data["message"],
            restored_from=data.get("restored_from"),
            rules=tuple(data["rules"]),
            digest=data["digest"],
        )
        if revision.id != revision_id or rules_digest(revision.rules) != revision.digest:
            raise StoreError(f"revisión {revision_id}: contenido alterado (huella distinta)")
        return revision

    # -- creación y lectura --

    def init(self) -> bool:
        """Create an empty store; idempotent. Returns ``True`` if it was created."""
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        (self.root / REVISIONS_DIR).mkdir(exist_ok=True, mode=0o700)
        with (self.root / LOCK_FILE).open("a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            try:
                if self._state_path.exists():
                    self._read_state()
                    return False
                self._publish_state(
                    {
                        "format": STORE_FORMAT,
                        "head": None,
                        "seq": 0,
                        "applied": None,
                        "draft": {"base": None, "version": 0, "rules": []},
                    }
                )
                return True
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def status(self) -> dict[str, Any]:
        with self._locked(False):
            state = self._read_state()
        draft = state["draft"]
        head_rules: tuple[dict[str, Any], ...] = ()
        if state["head"]:
            head_rules = self._load_revision(state["head"]).rules
        pending = diff_rules(head_rules, draft["rules"])
        return {
            "store": str(self.root),
            "saved_revision": state["head"],
            "installed_revision": state["applied"],
            "effective_state": "not_applied" if state["applied"] is None else "applied",
            "draft": {
                "base": draft["base"],
                "version": draft["version"],
                "rules": len(draft["rules"]),
                "stale": draft["base"] != state["head"],
                "pending_changes": bool(
                    pending["added"] or pending["removed"] or pending["changed"]
                ),
            },
        }

    def draft(self) -> dict[str, Any]:
        with self._locked(False):
            return self._read_state()["draft"]

    def head(self) -> str | None:
        with self._locked(False):
            return self._read_state()["head"]

    def revision(self, revision_id: str) -> Revision:
        with self._locked(False):
            state = self._read_state()
            if not _REV_RE.match(revision_id) or int(revision_id[1:]) > state["seq"]:
                raise StoreError(f"revisión {revision_id} no publicada")
            return self._load_revision(revision_id)

    def history(self) -> list[dict[str, Any]]:
        """Published revisions, newest first, with saved/applied status."""
        with self._locked(False):
            state = self._read_state()
            out = []
            current = state["head"]
            seen: set[str] = set()
            while current and current not in seen:
                seen.add(current)
                revision = self._load_revision(current)
                out.append(
                    {
                        **revision.summary(),
                        "is_head": current == state["head"],
                        "saved": True,
                        "applied": current == state["applied"],
                    }
                )
                current = revision.parent
            return out

    def rules_for(self, ref: str) -> tuple[list[Rule], str | None]:
        """Resolve ``head``, ``draft``, ``empty`` or ``rNNNN`` to rules and a label."""
        if ref == EMPTY:
            return [], EMPTY
        if ref == DRAFT:
            draft = self.draft()
            return [require_rule(r) for r in draft["rules"]], DRAFT
        if ref == HEAD:
            head = self.head()
            if head is None:
                return [], EMPTY
            ref = head
        return self.revision(ref).parsed_rules(), ref

    def raw_rules_for(self, ref: str) -> list[dict[str, Any]]:
        if ref == EMPTY:
            return []
        if ref == DRAFT:
            return list(self.draft()["rules"])
        if ref == HEAD:
            head = self.head()
            return [] if head is None else list(self.revision(head).rules)
        return list(self.revision(ref).rules)

    def diff(self, old: str, new: str) -> dict[str, Any]:
        return {
            "from": old,
            "to": new,
            **diff_rules(self.raw_rules_for(old), self.raw_rules_for(new)),
        }

    # -- borrador --

    def _mutate_draft(self, expected_version: int | None, change) -> dict[str, Any]:
        with self._locked(True):
            state = self._read_state()
            draft = state["draft"]
            self._check_version(state, expected_version)
            rules = change([dict(r) for r in draft["rules"]])
            state["draft"] = {
                "base": draft["base"],
                "version": draft["version"] + 1,
                "rules": sorted(rules, key=lambda r: r["id"]),
            }
            self._publish_state(state)
            return state["draft"]

    def add_rule(self, data: Mapping[str, Any], expected_version: int | None = None) -> dict:
        rule = require_rule(data).to_dict()

        def change(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
            if any(r["id"] == rule["id"] for r in rules):
                raise RuleValidationError(
                    [Issue(rule["id"], "id", "duplicate_id", "ya existe una regla con ese id")]
                )
            return [*rules, rule]

        return self._mutate_draft(expected_version, change)

    def update_rule(self, data: Mapping[str, Any], expected_version: int | None = None) -> dict:
        rule = require_rule(data).to_dict()

        def change(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
            if not any(r["id"] == rule["id"] for r in rules):
                raise StoreError(f"no existe la regla {rule['id']} en el borrador")
            return [rule if r["id"] == rule["id"] else r for r in rules]

        return self._mutate_draft(expected_version, change)

    def delete_rule(self, rule_id: str, expected_version: int | None = None) -> dict:
        def change(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
            if not any(r["id"] == rule_id for r in rules):
                raise StoreError(f"no existe la regla {rule_id} en el borrador")
            return [r for r in rules if r["id"] != rule_id]

        return self._mutate_draft(expected_version, change)

    def set_enabled(self, rule_id: str, enabled: bool, expected_version: int | None = None):
        def change(rules: list[dict[str, Any]]) -> list[dict[str, Any]]:
            for r in rules:
                if r["id"] == rule_id:
                    r["enabled"] = enabled
                    return rules
            raise StoreError(f"no existe la regla {rule_id} en el borrador")

        return self._mutate_draft(expected_version, change)

    def replace_draft(self, items: Iterable[Any], expected_version: int | None = None) -> dict:
        """Import a full rule set into the draft after validating it as a revision."""
        report = validate_rules(list(items))
        if not report.ok:
            raise RuleValidationError(report.errors)
        rules = [r.to_dict() for r in report.rules]
        return self._mutate_draft(expected_version, lambda _: rules)

    def validate_draft(self) -> ValidationReport:
        return validate_rules(self.draft()["rules"])

    # -- revisiones --

    def _commit(
        self,
        state: dict[str, Any],
        rules: list[dict[str, Any]],
        message: str,
        restored_from: str | None,
    ) -> Revision:
        seq = state["seq"] + 1
        revision = Revision(
            id=f"r{seq:04d}",
            seq=seq,
            parent=state["head"],
            created_at=_now(),
            message=message,
            restored_from=restored_from,
            rules=tuple(sorted(rules, key=lambda r: r["id"])),
            digest=rules_digest(rules),
        )
        # Un fichero con este id solo puede ser un resto no publicado (seq > state.seq).
        atomic_write_json(self._revision_path(revision.id), revision.to_dict())
        new_state = {
            **state,
            "head": revision.id,
            "seq": seq,
            "draft": {
                "base": revision.id,
                "version": state["draft"]["version"] + 1,
                "rules": list(revision.rules),
            },
        }
        self._publish_state(new_state)
        return revision

    def _check_head(self, state: dict[str, Any], expected_head: str | None) -> None:
        if state["head"] != expected_head:
            raise RevisionConflict(
                f"la revisión vigente es {state['head']}, se esperaba {expected_head}: "
                "otro escritor guardó antes; revisa el borrador y vuelve a intentarlo"
            )

    @staticmethod
    def _check_version(state: dict[str, Any], expected_version: int | None) -> None:
        version = state["draft"]["version"]
        if expected_version is not None and expected_version != version:
            raise RevisionConflict(f"borrador en versión {version}, se esperaba {expected_version}")

    def save_draft(
        self,
        message: str,
        expected_head: str | None = FROM_DRAFT_BASE,
        expected_version: int | None = None,
    ) -> SaveResult:
        """Validate the draft and publish it as a new revision (never applies it).

        ``expected_head`` por defecto es la base del borrador: si alguien guardó desde
        entonces, la operación falla con :class:`RevisionConflict`. Un borrador idéntico a
        la revisión vigente devuelve ``created = False`` sin crear revisión.
        """
        with self._locked(True):
            state = self._read_state()
            draft = state["draft"]
            base = draft["base"] if expected_head == FROM_DRAFT_BASE else expected_head
            self._check_head(state, base)
            self._check_version(state, expected_version)
            report = validate_rules(draft["rules"])
            if not report.ok:
                raise RuleValidationError(report.errors)
            rules = [r.to_dict() for r in report.rules]
            if state["head"]:
                current = self._load_revision(state["head"])
                if rules_digest(rules) == current.digest:
                    return SaveResult(current, created=False)
            return SaveResult(self._commit(state, rules, message, None), created=True)

    def save_rules(self, items: Iterable[Any], message: str, expected_head: str | None) -> Revision:
        """Validate and publish a full rule set in one protected operation."""
        report = validate_rules(list(items))
        if not report.ok:
            raise RuleValidationError(report.errors)
        with self._locked(True):
            state = self._read_state()
            self._check_head(state, expected_head)
            return self._commit(state, [r.to_dict() for r in report.rules], message, None)

    def restore(
        self,
        revision_id: str,
        expected_head: str | None,
        message: str = "",
        expected_version: int | None = None,
    ) -> Revision:
        """Logical restore: publish a new revision with the rules of ``revision_id``.

        Sustituye el borrador. ``expected_version`` (la versión del borrador que vio el
        operador) se comprueba en el mismo bloqueo que ``expected_head``: una pestaña
        antigua no descarta cambios pendientes guardados después (correctivo E8-C02).
        """
        with self._locked(True):
            state = self._read_state()
            self._check_head(state, expected_head)
            self._check_version(state, expected_version)
            if not _REV_RE.match(revision_id) or int(revision_id[1:]) > state["seq"]:
                raise StoreError(f"revisión {revision_id} no publicada")
            source = self._load_revision(revision_id)
            return self._commit(
                state,
                list(source.rules),
                message or f"restaura {revision_id}",
                revision_id,
            )
