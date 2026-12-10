"""Motor nftables: ejecuta el plan tipado en el network namespace fijado.

Es el motor de Linux. Todo pasa por el binario ``nft`` **sin argumentos libres**: el script
se compone aquí, se valida con ``nft -c -f -`` y solo después se aplica, dentro del namespace
abierto por descriptor y rechazando el del host.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from . import nft
from .engine import BackendError, Entry, Header, Pin, TableState
from .scope import PinnedScope, ScopeError, accredit, open_netns, recheck


class NftEngine:
    """Motor nftables; ``proc`` permite apuntar a otro ``/proc`` en pruebas."""

    backend = "nftables"

    def __init__(self, nft_path: str, proc: Path = Path("/proc")):
        self.nft_path = nft_path
        self.proc = proc

    def describe(self) -> dict[str, str]:
        return {
            "backend": "nftables",
            "scope": "network namespace",
            "table": f"{nft.TABLE_FAMILY} {nft.TABLE_NAME}",
            "binary": self.nft_path,
        }

    def authorized_caller(self, config: dict[str, Any], caller: Any) -> bool:
        return caller == config["authorized_uid"]

    # -- ejecución del binario --

    def run(self, pin: Pin | None, args: list[str], script: str | None = None) -> str:
        fd = None if pin is None else pin.fd

        def enter() -> None:
            if fd is not None:
                os.setns(fd, os.CLONE_NEWNET)

        try:
            result = subprocess.run(
                [self.nft_path, *args],
                input=script,
                capture_output=True,
                text=True,
                timeout=15,
                env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C"},
                preexec_fn=enter,
                pass_fds=() if fd is None else (fd,),
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as error:
            # binario ausente, setns denegado o timeout: error explícito, nunca éxito
            raise BackendError(f"no se pudo ejecutar nft: {error}") from error
        if result.returncode != 0:
            raise BackendError(result.stderr.strip() or f"nft salió con {result.returncode}")
        return result.stdout

    def table(self, pin: Pin) -> nft.TableState:
        try:
            text = self.run(pin, ["-j", "list", "table", nft.TABLE_FAMILY, nft.TABLE_NAME])
        except BackendError as error:
            if "No such file" in str(error) or "does not exist" in str(error):
                return nft.ABSENT
            raise
        return nft.parse_table(text)

    def ruleset_digest(self, pin: Pin | None, exclude_own: bool) -> str:
        """Stateless ruleset fingerprint (no counters), optionally without our table."""
        data = json.loads(self.run(pin, ["-s", "-j", "list", "ruleset"]))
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

    def verify(
        self,
        state: TableState,
        entries: Sequence[Entry],
        agent_cfg: dict[str, Any],
        header: Header | None,
    ) -> list[str]:
        if header is None:
            return [] if not state.exists else ["tabla presente sin revisión efectiva"]
        return nft.verify(
            state,
            list(entries),
            agent_cfg["perimeter_iface"],
            header,
            agent_cfg.get("perimeter_resolver") or None,
        )

    def check(
        self, pin: Pin, entries: Sequence[Entry], agent_cfg: dict[str, Any], header: Header
    ) -> None:
        script = nft.render(
            list(entries),
            agent_cfg["perimeter_iface"],
            header,
            agent_cfg.get("perimeter_resolver") or None,
        )
        self.run(pin, ["-c", "-f", "-"], script)  # solo comprobación: no aplica nada

    def install(
        self,
        pin: Pin,
        entries: Sequence[Entry] | None,
        agent_cfg: dict[str, Any],
        header: Header | None,
    ) -> None:
        script = (
            nft.render_delete()
            if entries is None or header is None
            else nft.render(
                list(entries),
                agent_cfg["perimeter_iface"],
                header,
                agent_cfg.get("perimeter_resolver") or None,
            )
        )
        self.run(pin, ["-c", "-f", "-"], script)
        self.run(pin, ["-f", "-"], script)

    # -- ámbito --

    def pin(self, agent_cfg: dict[str, Any], config: dict[str, Any]) -> Pin:
        """Open the configured namespace and refuse the host's (every op, recovery included)."""
        fd, netns_id = open_netns(agent_cfg["netns_path"])
        try:
            info = os.stat(config["host_netns_path"])
        except OSError as error:
            os.close(fd)
            raise ScopeError("host_unreadable", f"no se identifica el host: {error}") from error
        host_id = (info.st_dev, info.st_ino)
        if netns_id == host_id:
            os.close(fd)
            raise ScopeError("host_netns", "el namespace configurado es el del host: rechazado")
        return Pin(
            id=f"{netns_id[0]}:{netns_id[1]}",
            evidence={
                "scope_kind": "netns",
                "scope_id": f"{netns_id[0]}:{netns_id[1]}",
                "host_scope_id": f"{host_id[0]}:{host_id[1]}",
                "not_host": True,
            },
            fd=fd,
        )

    def accredit(
        self,
        agent: str,
        process: dict[str, Any],
        agent_cfg: dict[str, Any],
        config: dict[str, Any],
    ) -> PinnedScope:
        return accredit(
            agent,
            agent_cfg,
            config["host_netns_path"],
            process["pid"],
            process["starttime"],
            self.proc,
        )

    def recheck(self, scope: PinnedScope) -> list[str]:
        return recheck(scope, self.proc)
