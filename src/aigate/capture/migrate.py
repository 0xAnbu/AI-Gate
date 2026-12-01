"""Migración de manifiestos v1 a v2.

La migración traduce nombres de campos y normaliza valores declarados por el
contrato experimental. No inventa datos: un campo que el v1 no traía queda
``None`` y se registra en ``metadata_sources``.

Propiedades exigidas:

* **determinista**: la misma entrada produce la misma salida;
* **idempotente**: migrar un v2 devuelve el mismo v2;
* **no destructiva**: nunca escribe sobre el fichero v1 original.
"""

from __future__ import annotations

import json
import os
import tempfile
from importlib.resources import files
from pathlib import Path
from typing import Any

import jsonschema
import yaml

from aigate.capture.routes import (
    CANONICAL_MODEL_NAMES,
    RouteContractError,
    assert_route_consistent,
    canonical_agent_client,
    get_route,
    route_id_for,
)

SCHEMA_PACKAGE = "aigate.capture"
SCHEMA_NAME = "manifest-v2.schema.json"
SCHEMA_VERSION = 2

#: Campos de v1 que no se copian: se renombran o se derivan.
RENAMED_FIELDS = {
    "manifest_version": "raw_manifest_version",
    "agent_provider": None,
    "agent_client": "agent_client_raw",
    "model_reported": "model_reported_raw",
    "netns": "source_namespace",
    "started_at_utc": "start_timestamp",
    "ended_at_utc": "end_timestamp",
    "session_label": "label",
    "valid": None,
    "invalidation_reason": None,
    "plan": None,
    "arch": "architecture",
}

#: Campos de v2 que se construyen, no se copian.
DERIVED_FIELDS = (
    "schema_version",
    "capture_id",
    "capture_kind",
    "label",
    "generation_method",
    "model_name",
    "access_path",
    "gateway_provider",
    "network_service",
    "route_id",
    "acceptance",
    "metadata_sources",
)


def load_schema() -> dict[str, Any]:
    """Return the version 2 manifest schema as a dictionary."""
    resource = files(SCHEMA_PACKAGE).joinpath(SCHEMA_NAME)
    return json.loads(resource.read_text(encoding="utf-8"))


def validate_manifest_v2(manifest: dict[str, Any]) -> None:
    """Validate a v2 manifest in memory.

    Raises:
        jsonschema.ValidationError: if the manifest does not match the schema.
    """
    jsonschema.Draft202012Validator(load_schema()).validate(manifest)


def _acceptance(manifest: dict[str, Any]) -> dict[str, Any]:
    """Translate the v1 valid/invalidation_reason pair into an acceptance block."""
    valid = manifest.get("valid")
    reason = manifest.get("invalidation_reason")
    if valid is None:
        return {"valid": False, "reason": "unknown", "accepted_at_utc": None, "source": "backfill"}
    return {
        "valid": bool(valid),
        "reason": reason,
        "accepted_at_utc": manifest.get("ended_at_utc"),
        "source": "pipeline" if valid else "backfill",
    }


def migrate_manifest_v1(manifest: dict[str, Any]) -> dict[str, Any]:
    """Return the v2 equivalent of a v1 manifest.

    Raises:
        RouteContractError: if the provider/plan pair is not part of the contract.
    """
    if manifest.get("schema_version") == SCHEMA_VERSION:
        return dict(manifest)
    if manifest.get("manifest_version") != 1:
        raise ValueError(
            f"{manifest.get('session_id')}: solo se migran manifiestos v1 "
            f"(manifest_version={manifest.get('manifest_version')!r})"
        )

    session_id = manifest["session_id"]
    provider = manifest["agent_provider"]
    client_raw = manifest["agent_client"]
    try:
        route_id = route_id_for(provider, manifest.get("plan"))
        route = get_route(route_id)
    except RouteContractError:
        # Un v1 sin 'plan' no declara la ruta de acceso. No se deduce del SNI:
        # queda nula con la anomalía correspondiente.
        route_id = None
        route = None

    migrated: dict[str, Any] = {}
    for key, value in manifest.items():
        if key in RENAMED_FIELDS:
            target = RENAMED_FIELDS[key]
            if target is not None:
                migrated[target] = value
            continue
        migrated[key] = value

    migrated["schema_version"] = SCHEMA_VERSION
    migrated["raw_manifest_version"] = manifest.get("manifest_version")
    migrated["capture_id"] = session_id
    migrated["session_id"] = session_id
    migrated["capture_kind"] = "agent"
    migrated["phase"] = manifest["phase"]
    migrated["label"] = manifest["session_label"]
    migrated["generation_method"] = "agent_client"
    migrated["scenario_id"] = f"{manifest['scenario_family']}-r{manifest['repetition']}"
    migrated["model_provider"] = route["model_provider"] if route else provider
    migrated["model_name"] = route["model_name"] if route else CANONICAL_MODEL_NAMES[provider]
    migrated["model_reported_raw"] = manifest.get("model_reported")
    migrated["agent_client_raw"] = client_raw
    migrated["agent_client"] = canonical_agent_client(client_raw)
    migrated["access_path"] = route["access_path"] if route else None
    migrated["gateway_provider"] = route["gateway_provider"] if route else None
    migrated["network_service"] = route["network_service"] if route else None
    migrated["route_id"] = route_id
    migrated["source_namespace"] = manifest.get("netns")
    migrated["start_timestamp"] = manifest.get("started_at_utc")
    migrated["end_timestamp"] = manifest.get("ended_at_utc")
    migrated["acceptance"] = _acceptance(manifest)
    migrated["metadata_sources"] = [
        "user_confirmed_experiment_contract",
        "capture_as_recorded_v1",
    ]
    anomalies = list(manifest.get("anomalies") or [])
    if route_id is None:
        anomalies.append("access_path_not_recorded")
    migrated["anomalies"] = anomalies
    migrated.setdefault("flow_provenance_counts", {})
    migrated.setdefault("logs_sha256", None)

    assert_route_consistent(migrated)
    return migrated


def migrate_file(path: str | Path, output_dir: str | Path) -> Path:
    """Migrate one v1 manifest into ``output_dir`` without touching the source."""
    source = Path(path)
    with source.open(encoding="utf-8") as handle:
        loaded = yaml.safe_load(handle)
    if not isinstance(loaded, dict):
        raise ValueError(f"{source}: manifest must be a YAML mapping")

    migrated = migrate_manifest_v1(loaded)
    validate_manifest_v2(migrated)

    destination = Path(output_dir) / f"{migrated['session_id']}.yaml"
    write_manifest_v2(destination, migrated)
    return destination


def write_manifest_v2(path: str | Path, manifest: dict[str, Any]) -> None:
    """Validate and write a v2 manifest atomically."""
    destination = Path(path)
    validate_manifest_v2(manifest)
    destination.parent.mkdir(parents=True, exist_ok=True)
    payload = yaml.safe_dump(manifest, sort_keys=True, allow_unicode=True)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=destination.parent, delete=False
    ) as stream:
        staged = Path(stream.name)
        stream.write(payload)
        stream.flush()
        os.fsync(stream.fileno())
    try:
        os.replace(staged, destination)
    finally:
        staged.unlink(missing_ok=True)


def load_manifest_v2(path: str | Path) -> dict[str, Any]:
    """Load and validate a v2 manifest."""
    with Path(path).open(encoding="utf-8") as handle:
        manifest = yaml.safe_load(handle)
    if not isinstance(manifest, dict):
        raise ValueError(f"{path}: manifest must be a YAML mapping")
    validate_manifest_v2(manifest)
    try:
        assert_route_consistent(manifest)
    except RouteContractError as error:
        raise ValueError(str(error)) from error
    return manifest
