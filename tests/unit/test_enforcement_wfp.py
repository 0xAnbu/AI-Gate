"""Laboratorio de red: motor WFP — plan, transacción y verificación con un doble del adaptador.

``Fwpuclnt.dll`` se sustituye por un doble en memoria que reproduce lo único que el motor
usa de verdad: mutaciones solo dentro de una transacción, estado por sublayer y un
identificador por filtro. Nada de esto necesita Windows, kernel ni privilegios.
"""

from __future__ import annotations

import os
from typing import Any, Final

import pytest

from aigate import platform
from aigate.enforcement import nft, wfp
from aigate.enforcement.engine import BackendError, Header, Pin
from aigate.enforcement.scope import ScopeError

AGENT: Final = "lab-agent"
SCOPE_SID: Final = "S-1-5-21-1111111111-2222222222-3333333333-1001"
AUTHORIZED_SID: Final = "S-1-5-21-1111111111-2222222222-3333333333-500"
OTHER_SID: Final = "S-1-5-21-1111111111-2222222222-3333333333-1002"
HEADER: Final = Header(AGENT, "r0001", "0123456789abcdef", "fedcba9876543210", "0a1b2c3d")
CONFIG: Final[dict[str, Any]] = {
    "format": 1,
    "authorized_sid": AUTHORIZED_SID,
    "state_dir": "/var/lib/aigate",
    "pipe_name": "aigate-enforcer",
    "wfp_sublayer": "aigate_policy",
    "agents": {
        AGENT: {"scope_sid": SCOPE_SID, "account": "lab-agent", "perimeter_iface": ""},
    },
}
AGENT_CFG: Final = CONFIG["agents"][AGENT]


class FakeApi:
    """Doble en memoria de ``Fwpuclnt.dll``.

    Cada mutación exige una transacción abierta y ``abort`` devuelve el estado al instante en
    que empezó: así una prueba detecta tanto un ``install`` sin transacción como uno que no
    aborta cuando algo falla.
    """

    def __init__(self) -> None:
        self.sublayer_key = ""
        self.provider = False
        self.blob: bytes | None = None
        self.filters: dict[int, wfp.FilterSpec] = {}
        self.foreign: list[wfp.ObservedFilter] = []
        self.sids: dict[int, str] = {}
        self.fail_on: str | None = None
        self.open = False
        self.commits = 0
        self.aborts = 0
        self.closed = False
        self._next = 1
        self._snapshot: tuple[bool, bytes | None, dict[int, wfp.FilterSpec]] | None = None

    # -- transacciones --

    def begin(self) -> None:
        assert not self.open, "el motor abrió dos transacciones a la vez"
        self.open = True
        self._snapshot = (self.provider, self.blob, dict(self.filters))

    def commit(self) -> None:
        self._require()
        self.open = False
        self.commits += 1

    def abort(self) -> None:
        self._require()
        self.open = False
        self.aborts += 1
        assert self._snapshot is not None
        self.provider, self.blob, self.filters = self._snapshot
        self._snapshot = None

    def _require(self) -> None:
        if not self.open:
            raise BackendError("mutación sin transacción abierta")

    def _maybe_fail(self, what: str) -> None:
        if self.fail_on == what:
            raise BackendError(f"fallo simulado en {what}")

    # -- objetos propios --

    def put_provider(self) -> None:
        self._require()
        self._maybe_fail("put_provider")
        self.provider = True

    def put_sublayer(self, blob: bytes) -> None:
        self._require()
        self._maybe_fail("put_sublayer")
        self.blob = blob
        self.filters.clear()

    def delete_sublayer(self) -> None:
        self._require()
        self._maybe_fail("delete_sublayer")
        self.blob = None

    def add_filter(self, spec: wfp.FilterSpec) -> int:
        self._require()
        self._maybe_fail("add_filter")
        identifier = self._next
        self._next += 1
        self.filters[identifier] = spec
        return identifier

    def delete_filter(self, filter_id: int) -> None:
        self._require()
        self._maybe_fail("delete_filter")
        self.filters.pop(filter_id, None)

    # -- lectura --

    def read(self) -> wfp.SublayerView | None:
        if self.blob is None:
            return None
        return wfp.SublayerView(blob=self.blob, filters=tuple(self._observed()))

    def layer_filters(self) -> list[wfp.ObservedFilter]:
        return self._observed() + list(self.foreign)

    def _observed(self) -> list[wfp.ObservedFilter]:
        return [
            wfp.ObservedFilter(
                id=identifier,
                layer=spec.layer,
                action=spec.action,
                provider="provider-propio",
                sublayer=self.sublayer_key,
                comment=spec.comment,
                nets=spec.nets,
                protocols=spec.protocols,
                ports=spec.ports,
                clear_action_right=spec.clear_action_right,
            )
            for identifier, spec in self.filters.items()
        ]

    # -- procesos --

    def process_sid(self, pid: int) -> str:
        try:
            return self.sids[pid]
        except KeyError:
            raise OSError(f"pid {pid} inexistente") from None

    def close(self) -> None:
        self.closed = True


def build(api: FakeApi | None = None) -> tuple[wfp.WfpEngine, FakeApi]:
    """Motor con el doble inyectado; la clave del sublayer del motor se copia en el doble."""
    api = FakeApi() if api is None else api
    engine = wfp.WfpEngine(CONFIG, api=api)
    api.sublayer_key = engine.sublayer_key
    return engine, api


def plan() -> list[nft.Entry]:
    """Whitelist con su puerto y bloqueo de todo lo demás, con la excepción declarada."""
    return nft.parse_entries(
        [
            {
                "rule_id": "wl-lab",
                "verdict": "accept",
                "agent": AGENT,
                "dst_net": ["10.203.7.1/32"],
                "protocol": ["tcp"],
                "dst_port": [18080],
                "exceptions": [],
            },
            {
                "rule_id": "bl-host",
                "verdict": "drop",
                "agent": AGENT,
                "dst_net": [],
                "protocol": [],
                "dst_port": [],
                "exceptions": ["wl-lab"],
            },
        ],
        AGENT,
    )


def test_describe_identifica_el_motor_y_la_identidad_del_llamante() -> None:
    engine, _ = build()
    described = engine.describe()
    assert described["backend"] == "wfp"
    assert described["scope"] == "identidad de seguridad (SID)"
    assert described["table"] == "sublayer aigate_policy"
    assert described["sublayer"] == engine.sublayer_key
    assert engine.authorized_caller(CONFIG, AUTHORIZED_SID)
    assert engine.authorized_caller(CONFIG, AUTHORIZED_SID.upper())
    assert not engine.authorized_caller(CONFIG, SCOPE_SID)
    assert not engine.authorized_caller(CONFIG, None)


def test_instalar_expone_la_cabecera_y_los_contadores_por_regla() -> None:
    engine, api = build()
    entries = plan()
    assert engine.table(None) == nft.ABSENT

    engine.install(engine.pin(AGENT_CFG, CONFIG), entries, AGENT_CFG, HEADER)

    table = engine.table(None)
    assert table.exists and table.owned
    assert table.header == {
        "agent": AGENT,
        "revision": "r0001",
        "digest": "0123456789abcdef",
        "plan": "fedcba9876543210",
        "op": "0a1b2c3d",
    }
    assert engine.verify(table, entries, AGENT_CFG, HEADER) == []
    assert [counter["comment"] for counter in table.counters()] == [
        "aigate:rule=wl-lab#0",
        "aigate:rule=bl-host#0",
        "aigate:rule=bl-host#1",
    ]
    assert engine.verify(table, entries, AGENT_CFG, None) != []
    assert engine.verify(nft.ABSENT, entries, AGENT_CFG, None) == []


@pytest.mark.parametrize("tamper", ["cabecera", "menos", "sobrantes"])
def test_verify_detecta_divergencia(tamper: str) -> None:
    engine, api = build()
    entries = plan()
    engine.install(engine.pin(AGENT_CFG, CONFIG), entries, AGENT_CFG, HEADER)
    header = HEADER
    if tamper == "cabecera":
        header = Header(AGENT, "r0002", "0123456789abcdef", "fedcba9876543210", "0a1b2c3d")
    elif tamper == "menos":
        api.filters.pop(min(api.filters))
    else:
        api.filters[max(api.filters) + 1] = next(iter(api.filters.values()))

    problems = engine.verify(engine.table(None), entries, AGENT_CFG, header)
    assert problems, tamper
    expected = "cabecera distinta" if tamper == "cabecera" else "filtros instalados"
    assert expected in problems[0]


def test_el_plan_con_excepciones_permite_por_encima_de_nuestro_bloqueo() -> None:
    engine, api = build()
    engine.install(engine.pin(AGENT_CFG, CONFIG), plan(), AGENT_CFG, HEADER)

    permits = [spec for spec in api.filters.values() if spec.action == "permit"]
    blocks = [spec for spec in api.filters.values() if spec.action == "block"]
    assert permits and blocks
    assert all(spec.clear_action_right for spec in permits)
    assert not any(spec.clear_action_right for spec in blocks)
    assert min(spec.weight for spec in permits) > max(spec.weight for spec in blocks)
    assert [spec.comment for spec in permits] == ["aigate:rule=wl-lab#0"]
    assert {spec.layer for spec in permits} == {"ALE_AUTH_CONNECT_V4"}
    assert {spec.layer for spec in blocks} == {"ALE_AUTH_CONNECT_V4", "ALE_AUTH_CONNECT_V6"}


def test_instalar_sin_entradas_retira_todo_y_es_idempotente() -> None:
    engine, api = build()
    pin = engine.pin(AGENT_CFG, CONFIG)
    engine.install(pin, plan(), AGENT_CFG, HEADER)
    assert api.filters

    engine.install(pin, None, AGENT_CFG, None)
    assert engine.table(None) == nft.ABSENT
    assert api.filters == {} and api.blob is None and api.commits == 2

    engine.install(pin, None, AGENT_CFG, None)
    assert engine.table(None) == nft.ABSENT
    assert api.aborts == 0 and api.commits == 3


def test_instalar_fallido_aborta_y_conserva_el_estado_anterior() -> None:
    engine, api = build()
    pin = engine.pin(AGENT_CFG, CONFIG)
    entries = plan()
    api.fail_on = "add_filter"
    with pytest.raises(BackendError):
        engine.install(pin, entries, AGENT_CFG, HEADER)
    assert (api.commits, api.aborts) == (0, 1)
    assert engine.table(None) == nft.ABSENT and api.filters == {}

    api.fail_on = None
    engine.install(pin, entries, AGENT_CFG, HEADER)
    api.fail_on = "add_filter"
    with pytest.raises(BackendError):
        engine.install(pin, entries[:1], AGENT_CFG, HEADER)
    assert (api.commits, api.aborts) == (1, 2)
    assert engine.verify(engine.table(None), entries, AGENT_CFG, HEADER) == []

    api.fail_on = "delete_filter"
    with pytest.raises(BackendError):
        engine.install(pin, None, AGENT_CFG, None)
    assert engine.verify(engine.table(None), entries, AGENT_CFG, HEADER) == []


def test_check_valida_el_plan_sin_dejar_filtros() -> None:
    engine, api = build()
    pin = engine.pin(AGENT_CFG, CONFIG)
    assert engine.check(pin, plan(), AGENT_CFG, HEADER) is None
    assert (api.commits, api.aborts) == (0, 1)
    assert engine.table(None) == nft.ABSENT and api.filters == {}

    engine.install(pin, plan(), AGENT_CFG, HEADER)
    before = engine.table(None)
    engine.check(pin, nft.parse_entries([], AGENT), AGENT_CFG, HEADER)
    assert (api.commits, api.aborts) == (1, 2)
    assert engine.table(None) == before
    assert engine.verify(before, plan(), AGENT_CFG, HEADER) == []


def test_un_plan_que_no_cabe_en_filtros_se_rechaza(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(wfp, "MAX_FILTERS", 2)
    engine, api = build()
    with pytest.raises(BackendError) as caught:
        engine.install(engine.pin(AGENT_CFG, CONFIG), plan(), AGENT_CFG, HEADER)
    assert "bl-host" in str(caught.value)
    assert api.commits == 0 and api.open is False


@pytest.mark.parametrize("sid", ["S-1-5-18", "S-1-5-32-544", "S-1-5-19", "S-1-1-0", AUTHORIZED_SID])
def test_pin_rechaza_las_identidades_del_host(sid: str) -> None:
    engine, _ = build()
    with pytest.raises(ScopeError) as caught:
        engine.pin({"scope_sid": sid}, CONFIG)
    assert caught.value.code == "host_sid"
    assert sid in str(caught.value)


def test_pin_rechaza_un_sid_que_no_es_sid() -> None:
    engine, _ = build()
    for text in ("", "Administradores", "S-1-", "sid:" + SCOPE_SID, None):
        with pytest.raises(ScopeError) as caught:
            engine.pin({"scope_sid": text}, CONFIG)
        assert caught.value.code == "invalid_sid"


def test_pin_fija_la_identidad_dedicada() -> None:
    engine, _ = build()
    pin = engine.pin(AGENT_CFG, CONFIG)
    assert isinstance(pin, Pin)
    assert pin.id == f"sid:{SCOPE_SID}"
    assert pin.fd is None
    assert pin.evidence["scope_kind"] == "sid"
    assert pin.evidence["scope_id"] == SCOPE_SID
    assert pin.evidence["not_host"] is True
    assert pin.evidence["host_scope_id"] is None


def test_acredita_el_proceso_y_detecta_el_cambio_de_identidad() -> None:
    engine, api = build()
    pid = os.getpid()
    process = {"pid": pid, "starttime": platform.process_start_time(pid)}
    api.sids[pid] = SCOPE_SID

    scope = engine.accredit(AGENT, process, AGENT_CFG, CONFIG)

    assert scope.id == engine.pin(AGENT_CFG, CONFIG).id
    evidence = scope.evidence()
    assert evidence["scope_kind"] == "sid" and evidence["scope_id"] == SCOPE_SID
    assert evidence["process"] == {
        "pid": pid,
        "starttime": process["starttime"],
        "sid": SCOPE_SID,
    }
    assert engine.recheck(scope) == []

    api.sids[pid] = OTHER_SID
    problems = engine.recheck(scope)
    assert problems and OTHER_SID not in " ".join(problems)
    assert str(pid) in problems[0]


def test_acreditacion_rechaza_otro_proceso_u_otra_identidad() -> None:
    engine, api = build()
    pid = os.getpid()
    starttime = platform.process_start_time(pid)
    api.sids[pid] = OTHER_SID
    with pytest.raises(ScopeError) as caught:
        engine.accredit(AGENT, {"pid": pid, "starttime": starttime}, AGENT_CFG, CONFIG)
    assert caught.value.code == "agent_identity"

    with pytest.raises(ScopeError) as caught:
        engine.accredit(AGENT, {"pid": pid, "starttime": starttime + 1}, AGENT_CFG, CONFIG)
    assert caught.value.code == "agent_identity"

    with pytest.raises(ScopeError) as caught:
        engine.accredit(AGENT, {"pid": 0, "starttime": starttime}, AGENT_CFG, CONFIG)
    assert caught.value.code == "invalid_agent_process"


@pytest.mark.parametrize(
    "config", [{"wfp_sublayer": ""}, {"wfp_sublayer": "Mayúsculas"}, {"wfp_sublayer": 7}]
)
def test_un_sublayer_invalido_no_construye_el_motor(config: dict[str, Any]) -> None:
    with pytest.raises(BackendError):
        wfp.WfpEngine(config, api=FakeApi())


def test_las_claves_de_filtro_son_deterministas_y_unicas() -> None:
    engine, api = build()
    pin = engine.pin(AGENT_CFG, CONFIG)
    engine.install(pin, plan(), AGENT_CFG, HEADER)
    first = sorted(spec.key() for spec in api.filters.values())
    assert len(set(first)) == len(first)

    engine.install(pin, plan(), AGENT_CFG, HEADER)
    assert sorted(spec.key() for spec in api.filters.values()) == first


def test_las_condiciones_ctypes_se_leen_como_se_escriben() -> None:
    """Traducción de ida y vuelta de las estructuras ``FWP_*``; eso el doble no lo cubre."""
    address = wfp.CONDITION_IP_REMOTE_ADDRESS
    assert wfp._Guid.parse(address).text() == address

    keep: list[Any] = []
    v4 = wfp._Fwpuclnt._address_condition("10.203.7.0/24", keep)
    assert v4.fieldKey.text() == address and v4.matchType == wfp.FWP_MATCH_EQUAL
    assert wfp._observed_net(v4.conditionValue) == "10.203.7.0/24"
    host = wfp._Fwpuclnt._address_condition("192.0.2.7/32", keep)
    assert wfp._observed_net(host.conditionValue) == "192.0.2.7/32"

    v6 = wfp._Fwpuclnt._address_condition("2001:db8::/32", keep)
    assert wfp._observed_net(v6.conditionValue) == "2001:db8::/32"

    span = wfp._Fwpuclnt._port_condition(1000, 2000, keep)
    assert span.matchType == wfp.FWP_MATCH_RANGE
    assert wfp._observed_ports(span.conditionValue) == [(1000, 2000)]
    single = wfp._Fwpuclnt._port_condition(443, 443, keep)
    assert wfp._observed_ports(single.conditionValue) == [(443, 443)]

    protocol = wfp._Fwpuclnt._protocol_condition("udp")
    assert protocol.fieldKey.text() == wfp.CONDITION_IP_PROTOCOL
    assert wfp._observed_ports(protocol.conditionValue) == [(17, 17)]


def test_ruleset_digest_es_estable_e_ignora_el_sublayer_propio() -> None:
    engine, api = build()
    foreign = wfp.ObservedFilter(
        id=9001,
        layer=wfp.LAYER_V4,
        action="block",
        provider="proveedor-ajeno",
        sublayer="sublayer-ajeno",
        comment="otra herramienta",
        nets=("192.0.2.0/24",),
        protocols=("tcp",),
        ports=((443, 443),),
        clear_action_right=False,
    )
    api.foreign = [foreign]
    pin = engine.pin(AGENT_CFG, CONFIG)

    only_foreign = engine.ruleset_digest(pin, exclude_own=True)
    assert only_foreign == engine.ruleset_digest(pin, exclude_own=True)
    assert engine.ruleset_digest(None, exclude_own=True) == only_foreign

    engine.install(pin, plan(), AGENT_CFG, HEADER)
    assert engine.ruleset_digest(pin, exclude_own=True) == only_foreign
    with_own = engine.ruleset_digest(pin, exclude_own=False)
    assert with_own != only_foreign

    engine.install(pin, nft.parse_entries([], AGENT), AGENT_CFG, HEADER)
    assert engine.ruleset_digest(pin, exclude_own=False) != with_own
    assert engine.ruleset_digest(pin, exclude_own=True) == only_foreign
