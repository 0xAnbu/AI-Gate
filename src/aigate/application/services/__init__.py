"""Casos de uso de la consola, sin framework de interfaz ni transporte.

Un módulo por responsabilidad; solo dependen del dominio (``aigate.policy``,
``aigate.enforcement``, ``aigate.execution``, ``aigate.features``), de la costura de plataforma
(``aigate.platform``) y de la configuración del servidor (:mod:`aigate.application.config`).

Este ``__init__`` es la superficie pública de la capa: la API y los arneses de prueba importan
los casos de uso desde aquí en lugar de conocer el módulo que los implementa. Re-exporta
símbolos, no lógica: la implementación vive una sola vez en su módulo. No importa
:mod:`aigate.application.facade` (que sí depende de estos módulos) para no crear un ciclo.
"""

from __future__ import annotations

from aigate.application.config import (
    CONSOLE_ENV,
    LAB_CONFIG_ENV,
    RUN_DIR_ENV,
    TRANSPORT_ENV,
    ConsoleConfig,
    ConsoleError,
)
from aigate.application.services import (
    execution,
    operations,
    revisions,
    rules,
    simulation,
    sources,
    traffic,
)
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

__all__ = [
    "BLOCKING_RECOVERY",
    "CONSOLE_ENV",
    "CORRELATION_LABELS",
    "FILTER_KEYS",
    "HELPER_VERSION",
    "LAB_CONFIG_ENV",
    "REQUIRED",
    "RUN_DIR_ENV",
    "TRANSPORT_ENV",
    "UPLOAD_MAX_BYTES",
    "UPLOAD_SUFFIXES",
    "ConsoleConfig",
    "ConsoleError",
    "Journal",
    "LoadedSource",
    "Source",
    "agent_identity",
    "available_sources",
    "blocking",
    "category_counts",
    "correlate",
    "evidence_classes",
    "execution",
    "execution_support",
    "execution_view",
    "facet_options",
    "facets",
    "filter_decisions",
    "inventory_rows",
    "load_traffic",
    "model_path",
    "monitor",
    "now_iso",
    "operations",
    "readiness",
    "ref_identity",
    "replay_frame",
    "replay_position",
    "revisions",
    "rules",
    "simulate",
    "simulation",
    "simulation_key",
    "sources",
    "stale_reasons",
    "store_upload",
    "traffic",
]
