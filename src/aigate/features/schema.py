"""Contrato machine-readable de las features.

Dos listas gobiernan el pipeline:

* ``MODEL_FEATURES``: allowlist exacta y ordenada de columnas de ``X``.
* ``FORBIDDEN_MODEL_FIELDS``: identificadores que nunca pueden llegar a ``X``.

La selección es por allowlist, nunca ``dataframe.drop(...)``: una columna nueva
en un log de Zeek no entra al modelo por existir.

Las features iniciales son las once acordadas. No se añaden más por estar
disponibles.
"""

from __future__ import annotations

from typing import Final

MODEL_FEATURES: Final[tuple[str, ...]] = (
    "duration",
    "orig_pkts",
    "resp_pkts",
    "orig_bytes",
    "resp_bytes",
    "bytes_ratio",
    "packets_ratio",
    "packets_per_second",
    "flows_per_60s",
    "unique_destinations_60s",
    "unique_ports_60s",
)

DTYPES: Final[dict[str, str]] = {
    "duration": "float64",
    "orig_pkts": "int64",
    "resp_pkts": "int64",
    "orig_bytes": "int64",
    "resp_bytes": "int64",
    "bytes_ratio": "float64",
    "packets_ratio": "float64",
    "packets_per_second": "float64",
    "flows_per_60s": "int64",
    "unique_destinations_60s": "int64",
    "unique_ports_60s": "int64",
}

#: Campos usados internamente por la derivación y nunca presentes en ``X``.
TRANSIENT_FIELDS: Final[frozenset[str]] = frozenset(
    {
        "ts",
        "uid",
        "id.orig_h",
        "id.resp_h",
        "id.orig_p",
        "id.resp_p",
    }
)

#: Identificadores y metadatos que jamás pueden ser predictores.
FORBIDDEN_MODEL_FIELDS: Final[frozenset[str]] = frozenset(
    {
        # Sesión y procedencia
        "session_id",
        "capture_id",
        "groups",
        "label",
        "scenario",
        "scenario_id",
        "scenario_family",
        "control_id",
        "phase",
        "capture_kind",
        "route_id",
        # Identidad del modelo y del cliente
        "model_provider",
        "model_name",
        "model_reported_raw",
        "model_requested",
        "agent_client",
        "agent_client_raw",
        "client_version",
        "access_path",
        "gateway_provider",
        "network_service",
        # Red observable
        "id.orig_h",
        "id.resp_h",
        "id.orig_p",
        "id.resp_p",
        "domain",
        "query",
        "server_name",
        "sni",
        "host",
        "ip",
        "port",
        # Tiempo absoluto y trazabilidad
        "ts",
        "uid",
        "start_timestamp",
        "end_timestamp",
        # Procedencia de flujo
        "flow_provenance_counts",
        "labelling_rules_version",
        # Rutas internas
        "pcap_file",
        "zeek_logdir",
    }
)

#: Indicadores de disponibilidad de logs: válidos para QA/EDA, no para el modelo.
LOG_INDICATORS: Final[tuple[str, ...]] = ("has_dns", "has_http", "has_ssl")

FEATURE_DEFINITIONS: Final[dict[str, dict[str, str]]] = {
    "duration": {
        "dtype": "float64",
        "definition": "Duración del flujo en segundos según Zeek.",
        "formula": "conn.duration; null → 0.0",
        "unit": "segundos",
        "source_log": "conn.log",
        "raw_fields": "duration",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset se convierte en 0.0",
        "division_by_zero": "no aplica",
        "limitation": "Un flujo sin cierre tiene duración nula y se trata como 0.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "orig_pkts": {
        "dtype": "int64",
        "definition": "Paquetes enviados por el origen del flujo.",
        "formula": "conn.orig_pkts; null → 0",
        "unit": "paquetes",
        "source_log": "conn.log",
        "raw_fields": "orig_pkts",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset se convierte en 0",
        "division_by_zero": "no aplica",
        "limitation": "No distingue retransmisiones.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "resp_pkts": {
        "dtype": "int64",
        "definition": "Paquetes enviados por el destino del flujo.",
        "formula": "conn.resp_pkts; null → 0",
        "unit": "paquetes",
        "source_log": "conn.log",
        "raw_fields": "resp_pkts",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset se convierte en 0",
        "division_by_zero": "no aplica",
        "limitation": "Un flujo sin respuesta queda a cero.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "orig_bytes": {
        "dtype": "int64",
        "definition": "Bytes enviados por el origen.",
        "formula": "conn.orig_bytes; null → 0",
        "unit": "bytes",
        "source_log": "conn.log",
        "raw_fields": "orig_bytes",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset se convierte en 0",
        "division_by_zero": "no aplica",
        "limitation": "TLS cifra la carga: mide volumen, no contenido.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "resp_bytes": {
        "dtype": "int64",
        "definition": "Bytes enviados por el destino.",
        "formula": "conn.resp_bytes; null → 0",
        "unit": "bytes",
        "source_log": "conn.log",
        "raw_fields": "resp_bytes",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset se convierte en 0",
        "division_by_zero": "no aplica",
        "limitation": "Igual que orig_bytes: volumen visible, no contenido.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "bytes_ratio": {
        "dtype": "float64",
        "definition": "Proporción de bytes de subida sobre el total del flujo.",
        "formula": "orig_bytes / (orig_bytes + resp_bytes) si el total > 0, si no 0.0",
        "unit": "adimensional [0, 1]",
        "source_log": "conn.log",
        "raw_fields": "orig_bytes, resp_bytes",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset cuenta como 0 antes de calcular",
        "division_by_zero": "total 0 → 0.0",
        "limitation": "Sesga hacia 0 en flujos donde Zeek no cuenta bytes.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "packets_ratio": {
        "dtype": "float64",
        "definition": "Proporción de paquetes de subida sobre el total del flujo.",
        "formula": "orig_pkts / (orig_pkts + resp_pkts) si el total > 0, si no 0.0",
        "unit": "adimensional [0, 1]",
        "source_log": "conn.log",
        "raw_fields": "orig_pkts, resp_pkts",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset cuenta como 0 antes de calcular",
        "division_by_zero": "total 0 → 0.0",
        "limitation": "Flujos unidireccionales se saturan en 1.0.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "packets_per_second": {
        "dtype": "float64",
        "definition": "Intensidad del flujo en paquetes por segundo.",
        "formula": "(orig_pkts + resp_pkts) / duration si duration > 0, si no 0.0",
        "unit": "paquetes/s",
        "source_log": "conn.log",
        "raw_fields": "orig_pkts, resp_pkts, duration",
        "aggregation": "ninguna (por flujo)",
        "null_handling": "unset cuenta como 0 antes de calcular",
        "division_by_zero": "duration 0 → 0.0",
        "limitation": "Flujos muy cortos producen valores extremos.",
        "leakage_risk": "bajo",
        "included": "sí",
    },
    "flows_per_60s": {
        "dtype": "int64",
        "definition": "Flujos de la sesión en la ventana [t-60 s, t].",
        "formula": "número de filas de conn.log con ts en [t-60, t]",
        "unit": "flujos",
        "source_log": "conn.log",
        "raw_fields": "ts",
        "aggregation": "ventana retrospectiva de 60 s",
        "null_handling": "no aplica con ts obligatorio",
        "division_by_zero": "no aplica",
        "limitation": "Solo ve una sesión; no mide concurrencia entre sesiones.",
        "leakage_risk": "medio: no usa el futuro, pero es dependiente del tiempo",
        "included": "sí",
    },
    "unique_destinations_60s": {
        "dtype": "int64",
        "definition": "Destinos distintos contactados en [t-60 s, t].",
        "formula": "cardinalidad de id.resp_h en la ventana",
        "unit": "destinos",
        "source_log": "conn.log",
        "raw_fields": "ts, id.resp_h",
        "aggregation": "ventana retrospectiva de 60 s",
        "null_handling": "no aplica con ts obligatorio",
        "division_by_zero": "no aplica",
        "limitation": "Usa la IP para contar, pero la IP no entra en X.",
        "leakage_risk": "medio: agregado de destinos, no el destino",
        "included": "sí",
    },
    "unique_ports_60s": {
        "dtype": "int64",
        "definition": "Puertos de destino distintos en [t-60 s, t].",
        "formula": "cardinalidad de id.resp_p en la ventana",
        "unit": "puertos",
        "source_log": "conn.log",
        "raw_fields": "ts, id.resp_p",
        "aggregation": "ventana retrospectiva de 60 s",
        "null_handling": "no aplica con ts obligatorio",
        "division_by_zero": "no aplica",
        "limitation": "Muchos flujos usan 443: la señal se satura.",
        "leakage_risk": "medio: agregado de puertos, no el puerto",
        "included": "sí",
    },
}
