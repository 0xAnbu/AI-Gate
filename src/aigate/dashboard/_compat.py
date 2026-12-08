"""Reenvío de escrituras para los adaptadores de compatibilidad (se retira en el ticket #28).

``aigate.dashboard.services``, ``.operations`` y ``.verification`` re-exportan símbolos de
:mod:`aigate.application`. Mientras sigan existiendo, las pruebas y los guiones históricos
sustituyen nombres en esos módulos (``services.execution_support = ...``,
``verification.probe_round = ...``, ``services.SudoTransport = ...``). El comportamiento solo
cambia donde se lee, así que la escritura tiene que llegar al módulo de aplicación que posee
el símbolo; :func:`install_forwarding` lo hace sin que el adaptador duplique lógica.
"""

from __future__ import annotations

import sys
import types
from collections.abc import Sequence
from types import ModuleType


class _ForwardingModule(types.ModuleType):
    """Módulo que reenvía cada escritura al módulo de aplicación dueño del nombre."""

    _owners: tuple[ModuleType, ...] = ()

    def __setattr__(self, name: str, value: object) -> None:
        for owner in self._owners:
            if name in owner.__dict__:
                setattr(owner, name, value)
                break
        super().__setattr__(name, value)


def install_forwarding(module_name: str, owners: Sequence[ModuleType]) -> None:
    """Convierte el módulo ya cargado ``module_name`` en un adaptador que reenvía escrituras."""
    forwarder = type(
        f"_ForwardingModule[{module_name}]", (_ForwardingModule,), {"_owners": tuple(owners)}
    )
    sys.modules[module_name].__class__ = forwarder
