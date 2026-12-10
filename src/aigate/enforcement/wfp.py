"""Motor WFP (Windows Filtering Platform) mediante ``ctypes`` sobre ``Fwpuclnt.dll``.

Es el motor de Windows. El ámbito no es un namespace de red sino una **identidad de
seguridad dedicada** (SID): el plan del motor de políticas se traduce a filtros que solo
alcanzan a los procesos que se ejecutan con esa identidad.

Diseño
------
* **Provider y sublayer propios** (``providerKey``/``subLayerKey``): los filtros de AIGate
  viven en un sublayer con peso máximo, se pueden enumerar y retirar sin tocar nada ajeno y su
  decisión prevalece sobre sublayers de terceros. El nombre del sublayer sale de
  ``config["wfp_sublayer"]`` y las claves GUID se derivan de él de forma determinista
  (:func:`uuid.uuid5`), así que helper, consola y reinicio coinciden sin guardar estado extra.
  La cabecera del plan (``{agent, revision, digest, plan, op}``) se guarda, en JSON, en el
  ``providerData`` del sublayer: es el equivalente del comentario de la tabla nft.
* **Capas** ``FWPM_LAYER_ALE_AUTH_CONNECT_V4``/``_V6``: se decide al autorizar una conexión
  saliente, igual que el ``output`` de nftables. La entrada
  (``FWPM_LAYER_ALE_AUTH_RECV_ACCEPT_*``) no hace falta para ninguna entrada del plan actual
  —todas describen conexiones que el agente inicia— y no se instala allí nada: el motor nunca
  amplía lo que el plan pide.
* **Condiciones** de cada filtro: ``FWPM_CONDITION_ALE_USER_ID`` (el SID del ámbito, como
  descriptor de seguridad con ese propietario), ``FWPM_CONDITION_IP_REMOTE_ADDRESS`` (una red
  por filtro: máscara V4 o prefijo V6), ``FWPM_CONDITION_IP_PROTOCOL`` y
  ``FWPM_CONDITION_IP_REMOTE_PORT`` (puerto o rango). WFP no admite conjuntos: un plan con
  varias redes, protocolos o puertos se despliega como el producto cartesiano de filtros, con
  un techo explícito (:data:`MAX_FILTERS`) que se rechaza como :class:`BackendError`.
* **Veredicto**: ``drop`` → ``FWP_ACTION_BLOCK``; ``accept`` → ``FWP_ACTION_PERMIT`` con
  ``FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT`` y un peso mayor (bandas propias de peso), para que
  las excepciones del plan puedan anular nuestros bloqueos y no protecciones ajenas.
* **Transacciones** (``FwpmTransactionBegin0``/``Commit0``/``Abort0``): instalar es borrar los
  filtros propios y añadir los nuevos dentro de una sola transacción; comprobar
  (:meth:`WfpEngine.check`) es la misma secuencia terminada en ``Abort0``, de modo que validar
  no deja rastro.
* **Sesión dinámica** (``FWPM_SESSION_FLAG_DYNAMIC``) abierta una vez por proceso: si el
  helper termina, sus filtros desaparecen con él en vez de quedar huérfanos en el kernel. La
  contrapartida es que un reinicio del helper deja el kernel sin filtros propios: el estado
  persistido y el kernel divergen hasta la siguiente aplicación, y la reconciliación del
  helper lo detecta y lo informa.

Todo el ``ctypes`` (carga de ``Fwpuclnt.dll``, estructuras ``FWPM_*``/``FWP_*`` y llamadas)
está detrás del adaptador inyectable ``api``: este módulo se importa y se prueba en Linux con
un doble en memoria y solo abre el motor real en Windows.

Sin verificar (requiere un Windows real)
---------------------------------------
* Las claves GUID de capa y de condición usan los valores documentados por Microsoft; su valor
  efectivo debe confirmarse contra un host Windows con tráfico real.
* El orden de bytes de ``FWP_V4_ADDR_AND_MASK`` se escribe y se lee con el mismo criterio, sin
  contrastarlo con el kernel.
* La interacción de ``FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT`` con bloqueos de otros sublayers, y
  los pesos de sublayer y de filtro elegidos aquí.
* El límite real de ``providerData`` y la unicidad de los GUID derivados con :func:`uuid.uuid5`.
* WFP no expone contadores por filtro por la vía usada aquí: ``TableState.counters()`` devuelve
  ``packets``/``bytes`` a ``None``.
* :func:`aigate.platform.winproc.process_sid` solo existe en Windows; en pruebas el SID del
  proceso lo proporciona el adaptador inyectado.
"""

from __future__ import annotations

import ctypes
import hashlib
import ipaddress
import json
import re
import time
import uuid
from collections.abc import Iterator, Sequence
from ctypes import wintypes
from dataclasses import dataclass
from typing import Any, Final

from aigate import platform

from . import nft
from .engine import BackendError, Entry, Header, Pin, TableState
from .scope import ScopeError

__all__ = [
    "HOST_SIDS",
    "LAYER_V4",
    "LAYER_V6",
    "MAX_FILTERS",
    "WfpEngine",
    "WfpScope",
]

#: Capas ALE de salida: la familia del plan decide la capa del filtro.
LAYER_V4: Final = "ALE_AUTH_CONNECT_V4"
LAYER_V6: Final = "ALE_AUTH_CONNECT_V6"
LAYERS: Final = {"ip": LAYER_V4, "ip6": LAYER_V6}

#: Número de IPPROTO de cada protocolo; los nombres son los de :mod:`aigate.enforcement.nft`.
PROTOCOL_NUMBERS: Final = {"tcp": 6, "udp": 17, "icmp": 1, "ipv6-icmp": 58}
_PROTOCOL_NAMES: Final = {number: name for name, number in PROTOCOL_NUMBERS.items()}

#: Peso del sublayer propio: por encima de los sublayers de terceros habituales.
SUBLAYER_WEIGHT: Final = 0xFFFF
#: Bandas de peso de los filtros propios. WFP no ordena por posición: gana el peso mayor, así
#: que una banda por veredicto (los ``accept`` siempre por encima de los ``drop``) más el índice
#: de la entrada dentro de su banda fija un orden total y estable.
WEIGHT_BLOCK: Final = 0x0000_0001_0000_0000
WEIGHT_PERMIT: Final = 0x0000_0002_0000_0000

#: Techo de filtros de un plan: WFP no admite conjuntos y el producto cartesiano explota.
MAX_FILTERS: Final = 4096

#: Claves de la cabecera propia (el mismo conjunto que la tabla nft).
HEADER_KEYS: Final = ("agent", "revision", "digest", "plan", "op")

#: Nombre por defecto del sublayer cuando la configuración no lo fija.
DEFAULT_SUBLAYER: Final = "aigate_policy"

#: SID de texto: la misma forma que valida el helper en la configuración.
SID_RE: Final = re.compile(r"^S-1-(?:\d+-){1,14}\d+$")

#: Identidades que nunca pueden ser el ámbito de un agente: son el host entero, no un agente.
HOST_SIDS: Final = frozenset(
    {
        "S-1-1-0",  # Todos
        "S-1-5-4",  # INTERACTIVE
        "S-1-5-11",  # Usuarios autenticados
        "S-1-5-18",  # SYSTEM
        "S-1-5-19",  # SERVICIO LOCAL
        "S-1-5-20",  # SERVICIO DE RED
        "S-1-5-32-544",  # Administradores
        "S-1-5-32-545",  # Usuarios
    }
)

_AGENT_RE: Final = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
_TOKEN_RE: Final = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
_SUBLAYER_RE: Final = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")

#: Base de las claves GUID derivadas; cambiarla cambia todas las claves del motor.
_NAMESPACE: Final = uuid.UUID("0f3d1c62-8a4b-4f27-9a3e-6b1d57c204e8")


# --- Formas neutras del plan y del kernel ------------------------------------------------


@dataclass(frozen=True)
class FilterSpec:
    """Un filtro WFP en términos neutros: el adaptador lo traduce a ``FWPM_FILTER0``.

    Un filtro lleva como mucho una red, un protocolo y un puerto; el producto cartesiano lo
    hace :meth:`WfpEngine._compile`, no el adaptador.
    """

    layer: str
    comment: str
    verdict: str
    sid: str
    nets: tuple[str, ...]
    protocols: tuple[str, ...]
    ports: tuple[tuple[int, int], ...]
    weight: int
    clear_action_right: bool

    @property
    def action(self) -> str:
        """Acción WFP del veredicto del plan."""
        return "permit" if self.verdict == "accept" else "block"

    def key(self) -> str:
        """``filterKey`` determinista: la misma regla produce la misma clave al reinstalar."""
        joined = "|".join(
            (
                self.layer,
                self.comment,
                self.sid,
                ",".join(self.nets),
                ",".join(self.protocols),
                ",".join(f"{lo}-{hi}" for lo, hi in self.ports),
            )
        )
        return str(uuid.uuid5(_NAMESPACE, joined))

    def semantic(self) -> tuple[Any, ...]:
        """Lo que se compara al verificar: comentario, veredicto, redes, protocolos y puertos."""
        return (self.comment, self.verdict, self.nets, self.protocols, self.ports)


@dataclass(frozen=True)
class ObservedFilter:
    """Un filtro leído del kernel, en los mismos términos neutros que :class:`FilterSpec`."""

    id: int
    layer: str
    action: str
    provider: str
    sublayer: str
    comment: str | None
    nets: tuple[str, ...]
    protocols: tuple[str, ...]
    ports: tuple[tuple[int, int], ...]
    clear_action_right: bool

    @property
    def verdict(self) -> str | None:
        """Veredicto del plan que corresponde a la acción observada, o ``None`` si no es nuestra."""
        return {"permit": "accept", "block": "drop"}.get(self.action)


@dataclass(frozen=True)
class SublayerView:
    """Lo que el adaptador ve del sublayer propio: su blob de cabecera y sus filtros."""

    blob: bytes
    filters: tuple[ObservedFilter, ...]


# --- Ámbito ------------------------------------------------------------------------------


def _require_scope_sid(agent_cfg: dict[str, Any]) -> str:
    """SID del ámbito del agente; rechaza lo que no es una identidad dedicada."""
    sid = agent_cfg.get("scope_sid")
    if not isinstance(sid, str) or not SID_RE.match(sid):
        raise ScopeError("invalid_sid", f"scope_sid inválido {sid!r}")
    if sid.upper() in HOST_SIDS:
        raise ScopeError(
            "host_sid",
            f"{sid} es una identidad del host: el ámbito debe ser una identidad dedicada",
        )
    return sid


def _check_dedicated(sid: str, config: dict[str, Any]) -> None:
    """El ámbito no puede ser la identidad con la que el helper se autentica a sí mismo."""
    authorized = config.get("authorized_sid")
    if isinstance(authorized, str) and sid.casefold() == authorized.casefold():
        raise ScopeError(
            "host_sid",
            f"{sid} es la identidad autorizada del helper: el ámbito debe ser una identidad "
            "dedicada distinta",
        )


def _iso(instant: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(instant))


def _start_time(pid: int) -> int:
    """Instante de creación del proceso; :class:`ScopeError` si ya no existe."""
    try:
        return platform.process_start_time(pid)
    except OSError as error:
        raise ScopeError("agent_not_running", f"pid {pid} no existe: {error}") from error


def _process_sid(api: Any, pid: int) -> str:
    """SID del proceso según el adaptador; :class:`ScopeError` si no se puede leer."""
    try:
        return str(api.process_sid(pid))
    except (OSError, BackendError) as error:
        raise ScopeError("agent_not_running", f"pid {pid}: {error}") from error


def _valid_pid(pid: Any) -> int:
    if isinstance(pid, bool) or not isinstance(pid, int) or pid <= 1:
        raise ScopeError("invalid_agent_process", f"pid inválido {pid!r}")
    return pid


def _valid_starttime(starttime: Any) -> int:
    if isinstance(starttime, bool) or not isinstance(starttime, int) or starttime < 0:
        raise ScopeError("invalid_agent_process", f"starttime inválido {starttime!r}")
    return starttime


@dataclass
class WfpScope:
    """Ejecución del agente acreditada: un proceso concreto y su identidad de seguridad."""

    agent: str
    sid: str
    pid: int
    starttime: int
    api: Any
    account: str | None = None
    verified_at: float = 0.0
    checked_at: float = 0.0

    @property
    def id(self) -> str:
        """Identidad del ámbito, comparable con ``binding.netns_id``."""
        return f"sid:{self.sid}"

    def close(self) -> None:
        """Nada que liberar: en Windows el ámbito es un SID, no un descriptor."""

    def evidence(self) -> dict[str, Any]:
        return {
            "agent": self.agent,
            "provenance": "verified",
            "verified_at": _iso(self.verified_at),
            "checked_at": _iso(self.checked_at or self.verified_at),
            "scope_kind": "sid",
            "scope_id": self.sid,
            "host_scope_id": None,
            "account": self.account,
            "process": {"pid": self.pid, "starttime": self.starttime, "sid": self.sid},
            "meaning": "el filtro alcanza a todo proceso con esta identidad de seguridad, sea "
            "o no descendiente del agente; los procesos con otra identidad no quedan afectados",
        }

    def problems(self) -> list[str]:
        """Problemas si el proceso o su identidad cambiaron; vacío = sigue siendo el mismo."""
        self.checked_at = time.time()
        problems: list[str] = []
        try:
            if _start_time(self.pid) != self.starttime:
                problems.append(f"pid {self.pid} reutilizado")
        except ScopeError as error:
            problems.append(str(error))
        try:
            running = _process_sid(self.api, self.pid)
        except ScopeError as error:
            problems.append(str(error))
        else:
            if running.casefold() != self.sid.casefold():
                problems.append(f"pid {self.pid} ya no tiene la identidad {self.sid}")
        return problems


# --- Motor -------------------------------------------------------------------------------


class WfpEngine:
    """Motor WFP. ``api`` es el adaptador inyectable; por defecto, ``Fwpuclnt.dll``."""

    backend = "wfp"

    def __init__(self, config: dict[str, Any], api: Any = None) -> None:
        name = config.get("wfp_sublayer", DEFAULT_SUBLAYER)
        if not isinstance(name, str) or not _SUBLAYER_RE.match(name):
            raise BackendError(f"wfp_sublayer inválido {name!r}: [a-z0-9][a-z0-9._-]{{0,63}}")
        self.sublayer_name = name
        self.provider_key = str(uuid.uuid5(_NAMESPACE, f"aigate:wfp:{name}:provider"))
        self.sublayer_key = str(uuid.uuid5(_NAMESPACE, f"aigate:wfp:{name}:sublayer"))
        self.display = f"aigate:{name}"
        self._api = api

    @property
    def api(self) -> Any:
        """Adaptador inyectado o ``Fwpuclnt.dll``, cargado **la primera vez que se usa**.

        Diferirlo permite importar y verificar el motor fuera de Windows (pruebas, análisis
        estático) sin que la simple construcción del motor cargue una DLL inexistente allí.
        """
        if self._api is None:
            self._api = _default_api(self.provider_key, self.sublayer_key, self.display)
        return self._api

    def describe(self) -> dict[str, str]:
        return {
            "backend": self.backend,
            "scope": "identidad de seguridad (SID)",
            "table": f"sublayer {self.sublayer_name}",
            "provider": self.provider_key,
            "sublayer": self.sublayer_key,
            "layers": f"{LAYER_V4}/{LAYER_V6}",
            "engine": "Fwpuclnt.dll (sesión dinámica)",
        }

    def close(self) -> None:
        """Cierra la sesión WFP; con sesión dinámica, sus filtros desaparecen con ella."""
        self.api.close()

    def authorized_caller(self, config: dict[str, Any], caller: Any) -> bool:
        expected = config.get("authorized_sid")
        return (
            isinstance(caller, str)
            and isinstance(expected, str)
            and caller.casefold() == expected.casefold()
        )

    # -- ámbito --

    def pin(self, agent_cfg: dict[str, Any], config: dict[str, Any]) -> Pin:
        sid = _require_scope_sid(agent_cfg)
        _check_dedicated(sid, config)
        return Pin(
            id=f"sid:{sid}",
            evidence={
                "scope_kind": "sid",
                "scope_id": sid,
                "host_scope_id": None,
                "not_host": True,
                "account": agent_cfg.get("account"),
                "meaning": "el plan se instala como filtros WFP ligados a este SID; el ámbito "
                "es una identidad de seguridad, no un namespace de red",
            },
            fd=None,
        )

    def accredit(
        self,
        agent: str,
        process: dict[str, Any],
        agent_cfg: dict[str, Any],
        config: dict[str, Any],
    ) -> WfpScope:
        sid = _require_scope_sid(agent_cfg)
        _check_dedicated(sid, config)
        pid = _valid_pid(process.get("pid"))
        starttime = _valid_starttime(process.get("starttime"))
        actual = _start_time(pid)
        if actual != starttime:
            raise ScopeError(
                "agent_identity",
                f"pid {pid} tiene starttime {actual} ≠ {starttime}: otro proceso (PID reutilizado)",
            )
        running = _process_sid(self.api, pid)
        if running.casefold() != sid.casefold():
            raise ScopeError(
                "agent_identity",
                f"pid {pid} pertenece a {running}, no a la identidad del agente ({sid})",
            )
        now = time.time()
        return WfpScope(
            agent=agent,
            sid=sid,
            pid=pid,
            starttime=starttime,
            api=self.api,
            account=agent_cfg.get("account"),
            verified_at=now,
            checked_at=now,
        )

    def recheck(self, scope: WfpScope) -> list[str]:
        return scope.problems()

    # -- kernel --

    def table(self, pin: Pin | None) -> TableState:
        """Estado propio observado; ``pin`` no interviene, los filtros se separan por sublayer."""
        view = self.api.read()
        if view is None:
            return nft.ABSENT
        comment = view.blob.decode("utf-8", "replace") if view.blob else None
        return TableState(
            exists=True,
            comment=comment,
            header=_parse_header(comment),
            chains=(),
            rules=tuple(_as_rule(observed) for observed in view.filters),
        )

    def verify(
        self,
        table: TableState,
        entries: Sequence[Entry],
        agent_cfg: dict[str, Any],
        header: Header | None,
    ) -> list[str]:
        if header is None:
            return [] if not table.exists else ["sublayer presente sin revisión efectiva"]
        if not table.exists:
            return ["el sublayer propio no existe"]
        problems = []
        if table.header != _header_fields(header):
            problems.append(f"cabecera distinta: {table.comment!r}")
        try:
            expected = [spec.semantic() for spec in self._compile(entries, agent_cfg)]
        except BackendError as error:
            return problems + [f"plan no representable: {error}"]
        observed = [_rule_semantic(rule) for rule in table.rules]
        if sorted(observed) != sorted(expected):
            problems.append(f"filtros instalados {sorted(observed)} ≠ esperados {sorted(expected)}")
        return problems

    def check(
        self, pin: Pin, entries: Sequence[Entry], agent_cfg: dict[str, Any], header: Header
    ) -> None:
        """Compila el plan dentro de una transacción y la aborta: no deja nada instalado."""
        blob = _header_blob(header)
        specs = self._compile(entries, agent_cfg)
        self.api.begin()
        try:
            self._write(blob, specs)
        except BaseException as error:
            self.api.abort()
            if isinstance(error, BackendError):
                raise
            raise BackendError(f"plan WFP rechazado: {error}") from error
        else:
            self.api.abort()

    def install(
        self,
        pin: Pin,
        entries: Sequence[Entry] | None,
        agent_cfg: dict[str, Any],
        header: Header | None,
    ) -> None:
        """Sustituye los filtros propios por los del plan; ``None`` los retira sin más."""
        remove = entries is None or header is None
        blob = b"" if remove else _header_blob(header)
        specs = [] if remove else self._compile(entries, agent_cfg)
        self.api.begin()
        try:
            view = self.api.read()
            if view is not None:
                for observed in view.filters:
                    self.api.delete_filter(observed.id)
                self.api.delete_sublayer()
            if not remove:
                self._write(blob, specs)
            self.api.commit()
        except BaseException as error:
            self.api.abort()
            if isinstance(error, BackendError):
                raise
            raise BackendError(f"transacción WFP abortada: {error}") from error

    def ruleset_digest(self, pin: Pin | None, exclude_own: bool) -> str:
        """Huella de los filtros de las capas ALE usadas (id, capa, acción y proveedor)."""
        rows = [
            [observed.id, observed.layer, observed.action, observed.provider]
            for observed in self.api.layer_filters()
            if not (exclude_own and observed.sublayer == self.sublayer_key)
        ]
        return hashlib.sha256(nft.canonical(sorted(rows))).hexdigest()[:16]

    # -- traducción del plan --

    def _write(self, blob: bytes, specs: Sequence[FilterSpec]) -> None:
        """Provider, sublayer con la cabecera y los filtros del plan, dentro de una transacción."""
        self.api.put_provider()
        self.api.put_sublayer(blob)
        for spec in specs:
            self.api.add_filter(spec)

    def _compile(self, entries: Sequence[Entry], agent_cfg: dict[str, Any]) -> list[FilterSpec]:
        """Filtros que representan el plan; :class:`BackendError` si no cabe en WFP."""
        sid = _require_scope_sid(agent_cfg)
        specs: list[FilterSpec] = []
        for index, entry in enumerate(entries):
            weight = (WEIGHT_PERMIT if entry.verdict == "accept" else WEIGHT_BLOCK) + index
            for slot, (family, nets) in enumerate(_families(entry)):
                for net in nets or (None,):
                    for protocol in _protocols(entry, family) or (None,):
                        for port in entry.dst_port or (None,):
                            specs.append(
                                FilterSpec(
                                    layer=LAYERS[family],
                                    comment=f"{nft.RULE_TAG}{entry.rule_id}#{slot}",
                                    verdict=entry.verdict,
                                    sid=sid,
                                    nets=() if net is None else (net,),
                                    protocols=() if protocol is None else (protocol,),
                                    ports=() if port is None else (port,),
                                    weight=weight,
                                    clear_action_right=entry.verdict == "accept",
                                )
                            )
                            if len(specs) > MAX_FILTERS:
                                raise BackendError(
                                    f"{entry.rule_id}: el plan excede {MAX_FILTERS} filtros WFP; "
                                    "WFP no admite conjuntos y cada red, protocolo y puerto es "
                                    "un filtro propio"
                                )
        return specs


def _families(entry: Entry) -> list[tuple[str, tuple[str, ...]]]:
    """Familias a instalar: una por versión presente y ambas si el plan no fija destinos."""
    if not entry.dst_net:
        return [("ip", ()), ("ip6", ())]
    grouped: dict[str, list[str]] = {"ip": [], "ip6": []}
    for net in entry.dst_net:
        grouped["ip" if ipaddress.ip_network(net).version == 4 else "ip6"].append(net)
    return [(family, tuple(grouped[family])) for family in sorted(grouped) if grouped[family]]


def _protocols(entry: Entry, family: str) -> tuple[str, ...]:
    """Protocolos del filtro en el vocabulario de :mod:`aigate.enforcement.nft`."""
    names = entry.protocol or (nft.PORT_PROTOCOLS if entry.dst_port else ())
    translated = {"ipv6-icmp" if name == "icmp" and family == "ip6" else name for name in names}
    return tuple(sorted(translated))


def _header_fields(header: Header) -> dict[str, str]:
    return {
        "agent": header.agent,
        "revision": header.revision,
        "digest": header.digest,
        "plan": header.plan,
        "op": header.op_id,
    }


def _header_blob(header: Header) -> bytes:
    """Cabecera serializada que se guarda en el ``providerData`` del sublayer."""
    fields = _header_fields(header)
    if not _AGENT_RE.match(fields["agent"]):
        raise nft.PlanError("invalid_header", f"agente inválido {fields['agent']!r}")
    for name in ("revision", "digest", "plan", "op"):
        if not _TOKEN_RE.match(fields[name]):
            raise nft.PlanError("invalid_header", f"{name} inválido {fields[name]!r}")
    return nft.canonical(fields)


def _parse_header(comment: str | None) -> dict[str, str] | None:
    """Campos de la cabecera propia, o ``None`` si el sublayer no es nuestro."""
    if not comment:
        return None
    try:
        fields = json.loads(comment)
    except ValueError:
        return None
    if not isinstance(fields, dict) or set(fields) != set(HEADER_KEYS):
        return None
    if not all(isinstance(fields.get(name), str) for name in HEADER_KEYS):
        return None
    return {name: fields[name] for name in HEADER_KEYS}


def _as_rule(observed: ObservedFilter) -> nft.ObservedRule:
    return nft.ObservedRule(
        comment=observed.comment,
        verdict=observed.verdict,
        oifname_not=None,
        ct_not_new=False,
        daddr=observed.nets,
        protocol=observed.protocols,
        dport=observed.ports,
        packets=None,
        bytes=None,
        handle=observed.id,
    )


def _rule_semantic(rule: nft.ObservedRule) -> tuple[Any, ...]:
    """Lo que se compara al verificar, en la misma forma que :meth:`FilterSpec.semantic`."""
    return (rule.comment, rule.verdict, rule.daddr, rule.protocol, rule.dport)


# --- Adaptador real: Fwpuclnt.dll (solo Windows) ------------------------------------------

FWPM_SESSION_FLAG_DYNAMIC: Final = 0x00000001
FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT: Final = 0x00000008
FWP_ACTION_BLOCK: Final = 0x00001001
FWP_ACTION_PERMIT: Final = 0x00001002
FWP_UINT8: Final = 1
FWP_UINT16: Final = 2
FWP_UINT32: Final = 3
FWP_UINT64: Final = 4
FWP_SECURITY_DESCRIPTOR_TYPE: Final = 14
FWP_V4_ADDR_MASK: Final = 0x100
FWP_V6_ADDR_MASK: Final = 0x101
FWP_RANGE_TYPE: Final = 0x102
FWP_MATCH_EQUAL: Final = 0
FWP_MATCH_RANGE: Final = 5
FWP_FILTER_ENUM_FULLY_CONTAINED: Final = 0
RPC_C_AUTHN_WINNT: Final = 10
SDDL_REVISION_1: Final = 1
TRANSACTION_TIMEOUT_MS: Final = 10_000
ENUM_BATCH: Final = 32

#: Claves GUID documentadas por Microsoft: capa por familia y condiciones usadas.
_LAYER_KEYS: Final = {
    LAYER_V4: "c38d57d1-05a7-4c33-904f-7fbceee60e82",
    LAYER_V6: "4a72393b-319f-44bc-84c3-ba54dcb3b6b4",
}
CONDITION_ALE_USER_ID: Final = "af043a0a-b34d-4f86-979c-c90371af6e66"
CONDITION_IP_REMOTE_ADDRESS: Final = "b235ae9a-1d64-49b8-a44c-5ff3d1af3f49"
CONDITION_IP_PROTOCOL: Final = "3971ef2b-623e-4f9a-8cb1-6e79b789f1e9"
CONDITION_IP_REMOTE_PORT: Final = "c35a604d-d22b-4e1a-91b4-68f674ee674b"

#: Códigos que, al retirar objetos propios, solo significan que ya no estaban.
_ABSENT: Final = frozenset({0x80320003, 0x80320007, 0x80320008})  # filter/sublayer/not found
_ALREADY_EXISTS: Final = 0x80320009
_ACTION_NAMES: Final = {FWP_ACTION_BLOCK: "block", FWP_ACTION_PERMIT: "permit"}


class _Guid(ctypes.Structure):
    """``GUID`` de 16 bytes."""

    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]

    @classmethod
    def parse(cls, text: str) -> _Guid:
        return cls.from_buffer_copy(uuid.UUID(text).bytes_le)

    def text(self) -> str:
        return str(uuid.UUID(bytes_le=bytes(memoryview(self))))


class _DisplayData(ctypes.Structure):
    """``FWPM_DISPLAY_DATA0``."""

    _fields_ = [("name", ctypes.c_wchar_p), ("description", ctypes.c_wchar_p)]


class _Blob(ctypes.Structure):
    """``FWP_BYTE_BLOB``."""

    _fields_ = [("size", wintypes.UINT), ("data", ctypes.POINTER(ctypes.c_ubyte))]


class _Value(ctypes.Structure):
    """``FWP_VALUE0``: el tipo más la unión de 8 bytes (los punteros caben tal cual)."""

    _fields_ = [("type", ctypes.c_int), ("value", ctypes.c_uint64)]


class _ConditionValue(ctypes.Structure):
    """``FWP_CONDITION_VALUE0``."""

    _fields_ = [("type", ctypes.c_int), ("value", ctypes.c_uint64)]


class _Condition(ctypes.Structure):
    """``FWPM_FILTER_CONDITION0``."""

    _fields_ = [
        ("fieldKey", _Guid),
        ("matchType", ctypes.c_int),
        ("conditionValue", _ConditionValue),
    ]


class _Action(ctypes.Structure):
    """``FWPM_ACTION0``."""

    _fields_ = [("type", ctypes.c_uint32), ("filterType", _Guid)]


class _Filter(ctypes.Structure):
    """``FWPM_FILTER0`` (la unión ``rawContext``/``providerContextKey`` se declara como GUID)."""

    _fields_ = [
        ("filterKey", _Guid),
        ("displayData", _DisplayData),
        ("flags", wintypes.UINT),
        ("providerKey", ctypes.POINTER(_Guid)),
        ("providerData", _Blob),
        ("layerKey", _Guid),
        ("subLayerKey", _Guid),
        ("weight", _Value),
        ("numFilterConditions", wintypes.UINT),
        ("filterCondition", ctypes.POINTER(_Condition)),
        ("action", _Action),
        ("providerContextKey", _Guid),
        ("reserved", ctypes.POINTER(_Guid)),
        ("filterId", ctypes.c_uint64),
        ("effectiveWeight", _Value),
    ]


class _SubLayer(ctypes.Structure):
    """``FWPM_SUBLAYER0``."""

    _fields_ = [
        ("subLayerKey", _Guid),
        ("displayData", _DisplayData),
        ("flags", ctypes.c_uint16),
        ("providerKey", ctypes.POINTER(_Guid)),
        ("providerData", _Blob),
        ("weight", ctypes.c_uint16),
    ]


class _Provider(ctypes.Structure):
    """``FWPM_PROVIDER0``."""

    _fields_ = [
        ("providerKey", _Guid),
        ("displayData", _DisplayData),
        ("flags", wintypes.UINT),
        ("providerData", _Blob),
        ("serviceName", ctypes.c_wchar_p),
    ]


class _Session(ctypes.Structure):
    """``FWPM_SESSION0``."""

    _fields_ = [
        ("sessionKey", _Guid),
        ("displayData", _DisplayData),
        ("flags", wintypes.UINT),
        ("txnWaitTimeoutInMSec", wintypes.UINT),
        ("processId", wintypes.DWORD),
        ("sid", ctypes.c_void_p),
        ("username", ctypes.c_wchar_p),
        ("kernelMode", wintypes.BOOL),
    ]


class _EnumTemplate(ctypes.Structure):
    """``FWPM_FILTER_ENUM_TEMPLATE0``."""

    _fields_ = [
        ("providerKey", ctypes.POINTER(_Guid)),
        ("layerKey", _Guid),
        ("enumType", ctypes.c_int),
        ("flags", ctypes.c_uint32),
        ("providerContextTemplate", ctypes.c_void_p),
        ("numFilterConditions", ctypes.c_uint32),
        ("filterCondition", ctypes.POINTER(_Condition)),
        ("actionMask", ctypes.c_uint32),
        ("calloutKey", ctypes.POINTER(_Guid)),
    ]


class _V4Mask(ctypes.Structure):
    """``FWP_V4_ADDR_AND_MASK``."""

    _fields_ = [("addr", ctypes.c_uint32), ("mask", ctypes.c_uint32)]


class _V6Mask(ctypes.Structure):
    """``FWP_V6_ADDR_AND_MASK``."""

    _fields_ = [("addr", ctypes.c_ubyte * 16), ("prefixLength", ctypes.c_ubyte)]


class _Range(ctypes.Structure):
    """``FWP_RANGE0``."""

    _fields_ = [("valueLow", _Value), ("valueHigh", _Value)]


def _default_api(provider_key: str, sublayer_key: str, display: str) -> _Fwpuclnt:
    """Adaptador real. Solo se construye en Windows: es donde existe ``ctypes.WinDLL``."""
    return _Fwpuclnt(provider_key, sublayer_key, display)


class _Fwpuclnt:
    """``Fwpuclnt.dll`` por ``ctypes``, con una sesión dinámica por proceso.

    Los objetos que crea (provider, sublayer, filtros) pertenecen a la sesión: si el proceso
    termina, el kernel los retira solo y no queda enforcement huérfano.
    """

    def __init__(self, provider_key: str, sublayer_key: str, display: str) -> None:
        self.dll = ctypes.WinDLL("Fwpuclnt.dll", use_last_error=True)
        self.advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.provider = _Guid.parse(provider_key)
        self.sublayer = _Guid.parse(sublayer_key)
        self.display = display
        self.engine: Any = None
        self._bind()

    # -- sesión y transacciones --

    def _bind(self) -> None:
        dll, advapi32, kernel32 = self.dll, self.advapi32, self.kernel32
        dll.FwpmTransactionBegin0.argtypes = [wintypes.HANDLE, wintypes.UINT]
        dll.FwpmTransactionBegin0.restype = wintypes.DWORD
        for name in ("FwpmTransactionCommit0", "FwpmTransactionAbort0"):
            getattr(dll, name).argtypes = [wintypes.HANDLE]
            getattr(dll, name).restype = wintypes.DWORD
        dll.FwpmEngineOpen0.argtypes = [
            ctypes.c_wchar_p,
            wintypes.UINT,
            ctypes.c_void_p,
            ctypes.POINTER(_Session),
            ctypes.POINTER(wintypes.HANDLE),
        ]
        dll.FwpmEngineOpen0.restype = wintypes.DWORD
        dll.FwpmEngineClose0.argtypes = [wintypes.HANDLE]
        dll.FwpmEngineClose0.restype = wintypes.DWORD
        dll.FwpmProviderAdd0.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(_Provider),
            ctypes.c_void_p,
        ]
        dll.FwpmProviderAdd0.restype = wintypes.DWORD
        dll.FwpmSubLayerAdd0.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(_SubLayer),
            ctypes.c_void_p,
        ]
        dll.FwpmSubLayerAdd0.restype = wintypes.DWORD
        dll.FwpmSubLayerDeleteByKey0.argtypes = [wintypes.HANDLE, ctypes.POINTER(_Guid)]
        dll.FwpmSubLayerDeleteByKey0.restype = wintypes.DWORD
        dll.FwpmSubLayerGetByKey0.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(_Guid),
            ctypes.POINTER(ctypes.POINTER(_SubLayer)),
        ]
        dll.FwpmSubLayerGetByKey0.restype = wintypes.DWORD
        dll.FwpmFilterAdd0.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(_Filter),
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_uint64),
        ]
        dll.FwpmFilterAdd0.restype = wintypes.DWORD
        dll.FwpmFilterDeleteById0.argtypes = [wintypes.HANDLE, ctypes.c_uint64]
        dll.FwpmFilterDeleteById0.restype = wintypes.DWORD
        dll.FwpmFilterCreateEnumHandle0.argtypes = [
            wintypes.HANDLE,
            ctypes.POINTER(_EnumTemplate),
            ctypes.POINTER(wintypes.HANDLE),
        ]
        dll.FwpmFilterCreateEnumHandle0.restype = wintypes.DWORD
        dll.FwpmFilterEnum0.argtypes = [
            wintypes.HANDLE,
            wintypes.HANDLE,
            wintypes.UINT,
            ctypes.POINTER(ctypes.POINTER(ctypes.POINTER(_Filter))),
            ctypes.POINTER(wintypes.UINT),
        ]
        dll.FwpmFilterEnum0.restype = wintypes.DWORD
        dll.FwpmFilterDestroyEnumHandle0.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        dll.FwpmFilterDestroyEnumHandle0.restype = wintypes.DWORD
        dll.FwpmFreeMemory0.argtypes = [ctypes.POINTER(ctypes.c_void_p)]
        dll.FwpmFreeMemory0.restype = None
        advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
            ctypes.c_wchar_p,
            wintypes.DWORD,
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.POINTER(wintypes.ULONG),
        ]
        advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL
        advapi32.GetSecurityDescriptorLength.argtypes = [ctypes.c_void_p]
        advapi32.GetSecurityDescriptorLength.restype = wintypes.ULONG
        kernel32.LocalFree.argtypes = [ctypes.c_void_p]
        kernel32.LocalFree.restype = ctypes.c_void_p

    def _handle(self) -> Any:
        if self.engine is None:
            session = _Session()
            session.displayData.name = self.display
            session.flags = FWPM_SESSION_FLAG_DYNAMIC
            session.txnWaitTimeoutInMSec = TRANSACTION_TIMEOUT_MS
            handle = wintypes.HANDLE()
            code = self.dll.FwpmEngineOpen0(
                None, RPC_C_AUTHN_WINNT, None, ctypes.byref(session), ctypes.byref(handle)
            )
            self._check("FwpmEngineOpen0", code)
            self.engine = handle
        return self.engine

    @staticmethod
    def _check(what: str, code: int, absent: frozenset[int] = frozenset()) -> bool:
        """``False`` solo si el objeto ya no estaba; otro código es :class:`BackendError`."""
        if code == 0:
            return True
        if code in absent:
            return False
        raise BackendError(f"{what} falló: 0x{code:08X}")

    def begin(self) -> None:
        self._check("FwpmTransactionBegin0", self.dll.FwpmTransactionBegin0(self._handle(), 0))

    def commit(self) -> None:
        self._check("FwpmTransactionCommit0", self.dll.FwpmTransactionCommit0(self._handle()))

    def abort(self) -> None:
        self._check("FwpmTransactionAbort0", self.dll.FwpmTransactionAbort0(self._handle()))

    def close(self) -> None:
        if self.engine is not None:
            self.dll.FwpmEngineClose0(self.engine)
            self.engine = None

    # -- objetos propios --

    def put_provider(self) -> None:
        provider = _Provider()
        provider.providerKey = self.provider
        provider.displayData.name = self.display
        provider.displayData.description = "AIGate: politicas de red por identidad"
        code = self.dll.FwpmProviderAdd0(self._handle(), ctypes.byref(provider), None)
        if code != _ALREADY_EXISTS:
            self._check("FwpmProviderAdd0", code)

    def put_sublayer(self, blob: bytes) -> None:
        buffer = ctypes.create_string_buffer(blob, len(blob))
        data = _Blob(size=len(blob), data=ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
        sublayer = _SubLayer()
        sublayer.subLayerKey = self.sublayer
        sublayer.displayData.name = self.display
        sublayer.displayData.description = "AIGate: cabecera del plan aplicado"
        sublayer.providerKey = ctypes.pointer(self.provider)
        sublayer.providerData = data
        sublayer.weight = SUBLAYER_WEIGHT
        code = self.dll.FwpmSubLayerAdd0(self._handle(), ctypes.byref(sublayer), None)
        if code != _ALREADY_EXISTS:
            self._check("FwpmSubLayerAdd0", code)

    def delete_sublayer(self) -> None:
        code = self.dll.FwpmSubLayerDeleteByKey0(self._handle(), ctypes.byref(self.sublayer))
        self._check("FwpmSubLayerDeleteByKey0", code, _ABSENT)

    def delete_filter(self, filter_id: int) -> None:
        code = self.dll.FwpmFilterDeleteById0(self._handle(), filter_id)
        self._check("FwpmFilterDeleteById0", code, _ABSENT)

    def add_filter(self, spec: FilterSpec) -> int:
        keep: list[Any] = []
        conditions = [self._user_condition(spec.sid, keep)]
        if spec.nets:
            conditions.append(self._address_condition(spec.nets[0], keep))
        if spec.protocols:
            conditions.append(self._protocol_condition(spec.protocols[0]))
        if spec.ports:
            conditions.append(self._port_condition(*spec.ports[0], keep=keep))
        block = (_Condition * len(conditions))(*conditions)
        weight = ctypes.c_uint64(spec.weight)
        comment = ctypes.create_string_buffer(spec.comment.encode(), len(spec.comment))
        keep.extend([block, weight, comment])
        node = _Filter()
        node.filterKey = _Guid.parse(spec.key())
        node.displayData.name = spec.comment
        node.flags = FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT if spec.clear_action_right else 0
        node.providerKey = ctypes.pointer(self.provider)
        node.providerData = _Blob(
            size=len(spec.comment), data=ctypes.cast(comment, ctypes.POINTER(ctypes.c_ubyte))
        )
        node.layerKey = _Guid.parse(_LAYER_KEYS[spec.layer])
        node.subLayerKey = self.sublayer
        node.weight = _Value(FWP_UINT64, ctypes.addressof(weight))
        node.numFilterConditions = len(conditions)
        node.filterCondition = block
        node.action.type = FWP_ACTION_PERMIT if spec.action == "permit" else FWP_ACTION_BLOCK
        identifier = ctypes.c_uint64()
        code = self.dll.FwpmFilterAdd0(
            self._handle(), ctypes.byref(node), None, ctypes.byref(identifier)
        )
        self._check("FwpmFilterAdd0", code)
        return identifier.value

    # -- condiciones --

    def _user_condition(self, sid: str, keep: list[Any]) -> _Condition:
        descriptor = ctypes.c_void_p()
        converted = self.advapi32.ConvertStringSecurityDescriptorToSecurityDescriptorW(
            f"O:{sid}", SDDL_REVISION_1, ctypes.byref(descriptor), None
        )
        if not converted or not descriptor.value:
            raise BackendError(f"no se pudo describir el SID {sid}")
        try:
            size = self.advapi32.GetSecurityDescriptorLength(descriptor)
            raw = ctypes.string_at(descriptor, size)
        finally:
            self.kernel32.LocalFree(descriptor)
        buffer = ctypes.create_string_buffer(raw, len(raw))
        blob = _Blob(size=len(raw), data=ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
        keep.extend([buffer, blob])
        return _Condition(
            fieldKey=_Guid.parse(CONDITION_ALE_USER_ID),
            matchType=FWP_MATCH_EQUAL,
            conditionValue=_ConditionValue(FWP_SECURITY_DESCRIPTOR_TYPE, ctypes.addressof(blob)),
        )

    @staticmethod
    def _address_condition(network: str, keep: list[Any]) -> _Condition:
        net = ipaddress.ip_network(network)
        if net.version == 4:
            # Mismo criterio al escribir y al leer el entero de la dirección.
            mask = _V4Mask(int(net.network_address), int(net.netmask))
            keep.append(mask)
            field, kind = CONDITION_IP_REMOTE_ADDRESS, FWP_V4_ADDR_MASK
        else:
            mask = _V6Mask((ctypes.c_ubyte * 16)(*net.network_address.packed), net.prefixlen)
            keep.append(mask)
            field, kind = CONDITION_IP_REMOTE_ADDRESS, FWP_V6_ADDR_MASK
        return _Condition(
            fieldKey=_Guid.parse(field),
            matchType=FWP_MATCH_EQUAL,
            conditionValue=_ConditionValue(kind, ctypes.addressof(mask)),
        )

    @staticmethod
    def _protocol_condition(protocol: str) -> _Condition:
        return _Condition(
            fieldKey=_Guid.parse(CONDITION_IP_PROTOCOL),
            matchType=FWP_MATCH_EQUAL,
            conditionValue=_ConditionValue(FWP_UINT8, PROTOCOL_NUMBERS[protocol]),
        )

    @staticmethod
    def _port_condition(low: int, high: int, keep: list[Any]) -> _Condition:
        key = _Guid.parse(CONDITION_IP_REMOTE_PORT)
        if low == high:
            return _Condition(key, FWP_MATCH_EQUAL, _ConditionValue(FWP_UINT16, low))
        span = _Range(valueLow=_Value(FWP_UINT16, low), valueHigh=_Value(FWP_UINT16, high))
        keep.append(span)
        return _Condition(
            key, FWP_MATCH_RANGE, _ConditionValue(FWP_RANGE_TYPE, ctypes.addressof(span))
        )

    # -- lectura --

    def read(self) -> SublayerView | None:
        sublayer = ctypes.POINTER(_SubLayer)()
        code = self.dll.FwpmSubLayerGetByKey0(
            self._handle(), ctypes.byref(self.sublayer), ctypes.byref(sublayer)
        )
        if not self._check("FwpmSubLayerGetByKey0", code, _ABSENT):
            return None
        try:
            blob = _blob_bytes(sublayer.contents.providerData)
        finally:
            self._free(sublayer)
        return SublayerView(blob=blob, filters=tuple(self._own_filters()))

    def layer_filters(self) -> list[ObservedFilter]:
        return [observed for layer in LAYERS.values() for observed in self._enumerate(layer)]

    def _own_filters(self) -> Iterator[ObservedFilter]:
        for observed in self.layer_filters():
            if observed.sublayer == self.sublayer_key:
                yield observed

    def _enumerate(self, layer: str) -> Iterator[ObservedFilter]:
        template = _EnumTemplate()
        template.layerKey = _Guid.parse(_LAYER_KEYS[layer])
        template.enumType = FWP_FILTER_ENUM_FULLY_CONTAINED
        handle = wintypes.HANDLE()
        code = self.dll.FwpmFilterCreateEnumHandle0(
            self._handle(), ctypes.byref(template), ctypes.byref(handle)
        )
        self._check("FwpmFilterCreateEnumHandle0", code)
        try:
            while True:
                entries = ctypes.POINTER(ctypes.POINTER(_Filter))()
                count = wintypes.UINT()
                code = self.dll.FwpmFilterEnum0(
                    self._handle(), handle, ENUM_BATCH, ctypes.byref(entries), ctypes.byref(count)
                )
                self._check("FwpmFilterEnum0", code)
                if not count.value:
                    return
                try:
                    for index in range(count.value):
                        yield _observe(entries[index].contents, layer)
                finally:
                    self._free(entries)
                if count.value < ENUM_BATCH:
                    return
        finally:
            self.dll.FwpmFilterDestroyEnumHandle0(self._handle(), handle)

    def _free(self, pointer: Any) -> None:
        address = ctypes.cast(ctypes.byref(pointer), ctypes.POINTER(ctypes.c_void_p))
        self.dll.FwpmFreeMemory0(address)

    # -- procesos --

    @staticmethod
    def process_sid(pid: int) -> str:
        """SID del proceso; ``winproc`` solo existe en Windows, de ahí el import perezoso."""
        from aigate.platform import winproc

        return winproc.process_sid(pid)


def _blob_bytes(blob: _Blob) -> bytes:
    if not blob.size or not blob.data:
        return b""
    return ctypes.string_at(blob.data, blob.size)


def _observe(node: _Filter, layer: str) -> ObservedFilter:
    nets: list[str] = []
    protocols: list[str] = []
    ports: list[tuple[int, int]] = []
    for index in range(node.numFilterConditions):
        condition = node.filterCondition[index]
        key = condition.fieldKey.text()
        if key == CONDITION_IP_REMOTE_ADDRESS:
            net = _observed_net(condition.conditionValue)
            if net is not None:
                nets.append(net)
        elif key == CONDITION_IP_PROTOCOL:
            name = _PROTOCOL_NAMES.get(int(condition.conditionValue.value))
            if name is not None:
                protocols.append(name)
        elif key == CONDITION_IP_REMOTE_PORT:
            ports.extend(_observed_ports(condition.conditionValue))
    return ObservedFilter(
        id=node.filterId,
        layer=layer,
        action=_ACTION_NAMES.get(node.action.type, f"0x{node.action.type:08X}"),
        provider=node.providerKey.contents.text() if node.providerKey else "",
        sublayer=node.subLayerKey.text(),
        comment=_blob_bytes(node.providerData).decode("utf-8", "replace") or None,
        nets=tuple(sorted(nets)),
        protocols=tuple(sorted(protocols)),
        ports=tuple(sorted(ports)),
        clear_action_right=bool(node.flags & FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT),
    )


def _observed_net(value: _ConditionValue) -> str | None:
    if value.type == FWP_V4_ADDR_MASK and value.value:
        mask = ctypes.cast(value.value, ctypes.POINTER(_V4Mask)).contents
        # La máscara se escribe contigua: sus bits encendidos son el prefijo.
        prefix = int(mask.mask).bit_count()
        address4 = ipaddress.IPv4Address(int(mask.addr))
        return str(ipaddress.IPv4Network((address4, prefix), strict=False))
    if value.type == FWP_V6_ADDR_MASK and value.value:
        mask = ctypes.cast(value.value, ctypes.POINTER(_V6Mask)).contents
        address6 = ipaddress.IPv6Address(bytes(mask.addr))
        return str(ipaddress.IPv6Network((address6, int(mask.prefixLength)), strict=False))
    return None


def _observed_ports(value: _ConditionValue) -> list[tuple[int, int]]:
    if value.type == FWP_RANGE_TYPE and value.value:
        span = ctypes.cast(value.value, ctypes.POINTER(_Range)).contents
        return [(int(span.valueLow.value), int(span.valueHigh.value))]
    if value.type in (FWP_UINT8, FWP_UINT16, FWP_UINT32):
        port = int(value.value)
        return [(port, port)]
    return []
