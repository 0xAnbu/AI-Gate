"""Adaptador de compatibilidad hacia :mod:`aigate.application`; se retira en el ticket #28.

No hay lógica aquí: se re-exporta tal cual lo que antes vivía en este módulo. La única
responsabilidad propia es reenviar las escrituras sobre un símbolo re-exportado al módulo de
aplicación que lo posee (:func:`aigate.dashboard._compat.install_forwarding`), para que
sustituir ``services.execution_support`` o ``services.SudoTransport`` siga cambiando el
comportamiento donde de verdad se lee, como cuando este módulo era el dueño del código.
"""

from __future__ import annotations

from aigate.application import config, facade
from aigate.application.config import (
    AGENT,
    CONSOLE_ENV,
    EXECUTION_RECORD_ENV,
    LAB_CONFIG_ENV,
    PIPE_CONFIG,
    PIPE_NAME,
    ROOT,
    RUN_DIR_ENV,
    SCOPE_LABELS,
    TRANSPORT_ENV,
    TRANSPORT_ENV_SHORT,
    TRANSPORTS,
    ConsoleConfig,
    ConsoleError,
    build_transport,
    capabilities,
    default_transport,
    helper_config,
    helper_pipe_name,
    scope_label,
)
from aigate.application.facade import Console
from aigate.application.services import (
    execution,
    operations,
    revisions,
    rules,
    simulation,
    sources,
)
from aigate.application.services import traffic as traffic_service
from aigate.application.services.execution import (
    BLOCKING_RECOVERY,
    HELPER_VERSION,
    REQUIRED,
    agent_identity,
    blocking,
    execution_support,
    execution_view,
    readiness,
)
from aigate.application.services.operations import Journal, now_iso
from aigate.application.services.revisions import CORRELATION_LABELS, correlate, ref_identity
from aigate.application.services.simulation import simulate, simulation_key, stale_reasons
from aigate.application.services.sources import (
    UPLOAD_MAX_BYTES,
    UPLOAD_SUFFIXES,
    LoadedSource,
    Source,
    available_sources,
    inventory_rows,
    store_upload,
)
from aigate.application.services.traffic import (
    FILTER_KEYS,
    category_counts,
    evidence_classes,
    facet_options,
    facets,
    filter_decisions,
    load_traffic,
    model_path,
    monitor,
    replay_frame,
    replay_position,
)
from aigate.enforcement.client import SudoTransport

from ._compat import install_forwarding

__all__ = [
    "AGENT",
    "BLOCKING_RECOVERY",
    "CONSOLE_ENV",
    "CORRELATION_LABELS",
    "EXECUTION_RECORD_ENV",
    "FILTER_KEYS",
    "HELPER_VERSION",
    "LAB_CONFIG_ENV",
    "PIPE_CONFIG",
    "PIPE_NAME",
    "REQUIRED",
    "ROOT",
    "RUN_DIR_ENV",
    "SCOPE_LABELS",
    "TRANSPORTS",
    "TRANSPORT_ENV",
    "TRANSPORT_ENV_SHORT",
    "UPLOAD_MAX_BYTES",
    "UPLOAD_SUFFIXES",
    "Console",
    "ConsoleConfig",
    "ConsoleError",
    "Journal",
    "LoadedSource",
    "Source",
    "SudoTransport",
    "agent_identity",
    "available_sources",
    "blocking",
    "build_transport",
    "capabilities",
    "category_counts",
    "correlate",
    "default_transport",
    "evidence_classes",
    "execution_support",
    "execution_view",
    "facet_options",
    "facets",
    "filter_decisions",
    "helper_config",
    "helper_pipe_name",
    "inventory_rows",
    "load_traffic",
    "model_path",
    "monitor",
    "now_iso",
    "readiness",
    "ref_identity",
    "replay_frame",
    "replay_position",
    "scope_label",
    "simulate",
    "simulation_key",
    "stale_reasons",
    "store_upload",
]

install_forwarding(
    __name__,
    (
        config,
        facade,
        execution,
        operations,
        revisions,
        rules,
        simulation,
        sources,
        traffic_service,
    ),
)
