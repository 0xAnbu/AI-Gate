"""Corpus sintético para el clasificador ML: artefacto de features real (``write_artifact``),
conn.log y manifiestos.

SINTÉTICO. Ninguna fila procede del laboratorio. Los tamaños de sesión son muy
desiguales a propósito y cada sesión tiene un «sello» numérico propio
(``duration`` constante por sesión) que un modelo podría memorizar si una sesión
cruzara particiones.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from aigate.capture.migrate import write_manifest_v2
from aigate.features import schema as feature_schema
from aigate.features.dataset import CONTEXT_COLUMNS, TARGET_BY_LABEL
from aigate.features.export import write_artifact
from aigate.features.windows import WINDOW_SECONDS
from tests.unit.synthetic import write_log
from tests.unit.test_inventory import v2_record

AGENT = "AGENT_ASSOCIATED_SESSION"
POSITIVE_ROUTES = (
    ("openai", "direct_provider_api"),
    ("anthropic", "direct_provider_api"),
    ("deepseek", "direct_deepseek_api"),
    ("deepseek", "opencode_go"),
)
#: (etiqueta, condición, cliente declarado o None, descripción del método)
CONTROLS = (
    ("CLIENT_RUNTIME_IDLE", "N-06", "codex", "codex abierto en terminal sin introducir un prompt"),
    ("CLIENT_RUNTIME_IDLE", "N-06", None, "claude abierto en terminal sin introducir un prompt"),
    ("CLIENT_RUNTIME_IDLE", "N-06", "opencode", "opencode abierto en terminal"),
    ("CLIENT_RUNTIME_IDLE", "N-06", "claude-code", "claude abierto en terminal"),
    ("HUMAN_REFERENCE", "N-05", None, "actividad manual"),
    ("HUMAN_REFERENCE", "N-05", None, "actividad manual"),
    ("HUMAN_REFERENCE", "N-05", None, "actividad manual"),
    ("NON_AGENT_REFERENCE_SESSION", "N-02", None, "consultas DNS con dig"),
    ("NON_AGENT_REFERENCE_SESSION", "N-02", None, "consultas DNS con dig"),
    ("NON_AGENT_REFERENCE_SESSION", "N-03", None, "negociación TLS"),
    ("NON_AGENT_REFERENCE_SESSION", "N-03", None, "negociación TLS"),
    ("AUTOMATION_NON_AI", "N-04", None, "curl y Python"),
    ("AUTOMATION_NON_AI", "N-04", None, "curl y Python"),
    ("BACKGROUND_NOISE", "N-07", None, "apt-get"),
    ("BACKGROUND_NOISE", "N-07", None, "apt-get"),
    ("BACKGROUND_NOISE", "N-01", None, "namespace en reposo"),
)
CONN_FIELDS = ("ts", "uid", "id.orig_h", "id.orig_p", "id.resp_h", "id.resp_p", "proto")
CONN_TYPES = ("time", "string", "addr", "port", "addr", "port", "enum")


def _flow(rng: np.random.Generator, positive: bool, stamp: float) -> dict:
    scale = 8.0 if positive else 5.5
    orig_bytes = int(rng.lognormal(scale, 1.0))
    resp_bytes = int(rng.lognormal(scale + (1.0 if positive else 0.2), 1.0))
    orig_pkts = int(rng.integers(1, 40))
    resp_pkts = int(rng.integers(0, 40))
    duration = stamp
    flows = int(rng.integers(1, 30))
    return {
        "duration": duration,
        "orig_pkts": orig_pkts,
        "resp_pkts": resp_pkts,
        "orig_bytes": orig_bytes,
        "resp_bytes": resp_bytes,
        "bytes_ratio": orig_bytes / (orig_bytes + resp_bytes) if orig_bytes + resp_bytes else 0.0,
        "packets_ratio": orig_pkts / (orig_pkts + resp_pkts),
        "packets_per_second": (orig_pkts + resp_pkts) / duration,
        "flows_per_60s": flows,
        "unique_destinations_60s": int(rng.integers(1, min(flows, 5) + 1)),
        "unique_ports_60s": int(rng.integers(1, min(flows, 3) + 1)),
    }


def sessions_spec(repetitions: int = 2) -> list[dict]:
    spec = []
    for provider, route in POSITIVE_ROUTES:
        for scenario in ("F1", "F2", "F3"):
            for rep in range(1, repetitions + 1):
                spec.append(
                    {
                        "session_id": f"pos-{provider}-{route}-{scenario}-r{rep}",
                        "label": AGENT,
                        "provider": provider,
                        "route": route,
                        "scenario": scenario,
                    }
                )
    for index, (label, condition, client, method) in enumerate(CONTROLS):
        spec.append(
            {
                "session_id": f"neg-{condition}-{index:02d}",
                "label": label,
                "provider": "",
                "route": "",
                "scenario": condition,
                "client": client,
                "method": method,
            }
        )
    return spec


#: Flujos de enlace: (tipo, proto, orig_h, orig_p, resp_h, resp_p, direction)
LINK_A = ("A", "icmp", "fe80::1", 133, "ff02::2", 134, "external")
LINK_B = ("B", "icmp", "10.203.1.1", 3, "10.203.1.2", 3, "inbound")
#: Mismo sentido que A/B pero otro tipo: no deben contarse.
DECOY_EXTERNAL = ("-", "icmp", "fe80::1", 135, "ff02::1:ff00:2", 136, "external")
DECOY_INBOUND = ("-", "icmp", "10.203.1.1", 0, "10.203.1.2", 8, "inbound")
DECOY_UDP_INBOUND = ("-", "udp", "10.203.1.1", 53, "10.203.1.2", 40000, "inbound")


def build_frame(spec: list[dict], seed: int = 7, links: dict | None = None) -> pd.DataFrame:
    """One row per synthetic flow, features layout. ``links``: session_id → extra rows."""
    rng = np.random.default_rng(seed)
    rows = []
    for number, session in enumerate(spec):
        positive = session["label"] == AGENT
        size = int(rng.choice([2, 3, 4, 6, 9, 14, 25]))
        stamp = 0.5 + number * 0.01
        extra = (links or {}).get(session["session_id"], [])
        for index in range(size + len(extra)):
            flow = _flow(rng, positive, stamp)
            direction = "outbound"
            if index >= size:
                direction = extra[index - size][6]
            rows.append(
                {
                    **flow,
                    "session_id": session["session_id"],
                    "flow_index": index,
                    "uid": f"C{number:03d}x{index:03d}",
                    "label": session["label"],
                    "target": TARGET_BY_LABEL[session["label"]],
                    "provider": session["provider"],
                    "scenario": session["scenario"],
                    "route": session["route"],
                    "direction": direction,
                    "unset_raw": "",
                }
            )
    frame = pd.DataFrame(rows)
    features = frame.loc[:, list(feature_schema.MODEL_FEATURES)].astype(feature_schema.DTYPES)
    context = frame.loc[:, list(CONTEXT_COLUMNS)].astype(
        {c: "string" for c in CONTEXT_COLUMNS if c not in ("flow_index", "target")}
        | {"flow_index": "int64", "target": "int64"}
    )
    return pd.concat([features, context], axis=1)


def write_conn_logs(root: Path, frame: pd.DataFrame, links: dict | None = None) -> None:
    """conn.log per session in flow_index order, with ICMP rows where ``links`` says."""
    for session_id, part in frame.groupby("session_id", sort=False):
        extra = (links or {}).get(session_id, [])
        size = len(part) - len(extra)
        out = []
        for row in part.itertuples():
            if row.flow_index < size:
                fields = ("10.203.1.2", 40000 + row.flow_index, "192.0.2.10", 443, "tcp")
            else:
                _, proto, orig_h, orig_p, resp_h, resp_p, _ = extra[row.flow_index - size]
                fields = (orig_h, orig_p, resp_h, resp_p, proto)
            orig_h, orig_p, resp_h, resp_p, proto = fields
            out.append(
                (f"{100 + row.flow_index}.0", row.uid, orig_h, orig_p, resp_h, resp_p, proto)
            )
        write_log(root / session_id / "zeek" / "conn.log", CONN_FIELDS, CONN_TYPES, out)


def write_control_manifests(directory: Path, spec: list[dict]) -> None:
    for session in spec:
        if session["label"] == AGENT:
            continue
        record = v2_record(session["session_id"], session["label"])
        record["capture_kind"] = "control"
        record["phase"] = "control"
        record["control_id"] = session["scenario"]
        record["scenario_family"] = None
        record["agent_client"] = session["client"]
        record["description"] = session["method"]
        write_manifest_v2(directory / f"{session['session_id']}.yaml", record)


def write_frame_artifact(root: Path, frame: pd.DataFrame, name: str = "features") -> Path:
    """Publish ``frame`` as a features-artefact with the real writer (huellas incluidas)."""
    processed, manifests = root / "processed", root / "manifests"
    processed.mkdir(parents=True, exist_ok=True)
    manifests.mkdir(parents=True, exist_ok=True)
    inventory = root / "dataset_sessions.tsv"
    inventory.write_text("session_id\n", encoding="utf-8")
    summary = {
        "artifact_version": 1,
        "schema": {"model_features": list(feature_schema.MODEL_FEATURES)},
        "parameters": {"window_seconds": WINDOW_SECONDS, "synthetic": True},
        "selection": {"synthetic": True},
        "duplicates": {
            "repeated_sessions": 0,
            "repeated_flow_uid_rows": 0,
            "sessions_sharing_capture": {"pcap_sha256": 0, "conn_log_sha256": 0},
        },
    }
    features = root / name
    write_artifact(
        frame,
        summary,
        features,
        manifest_dir=manifests,
        processed_root=processed,
        inventory_path=inventory,
    )
    return features


def make_corpus(root: Path, repetitions: int = 2, seed: int = 7, links: dict | None = None):
    """Write artefact + conn.log + manifests under ``root``; return paths and frame."""
    spec = sessions_spec(repetitions)
    frame = build_frame(spec, seed, links)
    processed, manifests = root / "processed", root / "manifests"
    processed.mkdir(parents=True, exist_ok=True)
    manifests.mkdir(parents=True, exist_ok=True)
    write_conn_logs(processed, frame, links)
    write_control_manifests(manifests, spec)
    return {
        "features": write_frame_artifact(root, frame),
        "processed": processed,
        "manifests": manifests,
        "frame": frame,
        "spec": spec,
    }
