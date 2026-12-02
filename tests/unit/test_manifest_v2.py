"""Manifiesto v2, controles y migración.

Cubre los puntos 1 a 5 de §21: v1 legible, v2 válido, migración, idempotencia y
controles representables sin proveedor ficticio.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from aigate.capture.backfill import control_record
from aigate.capture.manifest import load_manifest, validate_manifest
from aigate.capture.migrate import (
    migrate_manifest_v1,
    validate_manifest_v2,
)


def v1_manifest(**overrides) -> dict:
    """A complete, valid v1 manifest built for tests."""
    manifest = {
        "manifest_version": 1,
        "session_id": "20261201T000000Z-openai-codex-f1-r1",
        "created_at_utc": "2026-12-01T00:00:00Z",
        "phase": "main",
        "operator": "local",
        "scenario_family": "F1",
        "repetition": 1,
        "task_prompt_sha256": "a" * 64,
        "fixture_id": "aigate-workspace-v1",
        "fixture_sha256": "b" * 64,
        "agent_provider": "openai",
        "agent_client": "codex-cli",
        "client_version": "0.172.0",
        "model_requested": "default",
        "model_reported": "gpt-6.2-sol",
        "auth_mode": "chatgpt_subscription",
        "plan": None,
        "host_os": "Kali GNU/Linux Rolling",
        "kernel": "7.1.5+kali-amd64",
        "arch": "x86_64",
        "python_version": "3.14.8",
        "zeek_version": "9.0.1",
        "tcpdump_version": "4.99.6",
        "netns": "aigate-s01",
        "veth_host": "veth-h-s01",
        "veth_ns": "veth-n-s01",
        "host_ip": "10.203.1.1/30",
        "ns_ip": "10.203.1.2/30",
        "dns_resolver": "1.1.1.1",
        "ipv6_disabled": True,
        "mtu": 1500,
        "pcap_file": "data/raw/synthetic/session.pcap",
        "pcap_sha256": "c" * 64,
        "snaplen": 0,
        "bpf_filter": "none",
        "started_at_utc": "2026-12-01T00:00:00Z",
        "ended_at_utc": "2026-12-01T00:00:20Z",
        "packets": 10,
        "bytes": 1000,
        "zeek_logdir": "data/processed/synthetic/zeek",
        "zeek_scripts": "local",
        "logs_sha256": None,
        "exit_code": 0,
        "duration_s": 20.0,
        "turns": None,
        "timeout_hit": False,
        "success": True,
        "telemetry_disabled": True,
        "autoupdate_disabled": True,
        "standalone_mode": "not_applicable",
        "proxy_env_cleared": True,
        "session_label": "AGENT_ASSOCIATED_SESSION",
        "labelling_rules_version": 1,
        "flow_provenance_counts": {},
        "anomalies": [],
        "valid": True,
        "invalidation_reason": None,
        "contains_credentials": False,
        "publishable": False,
    }
    manifest.update(overrides)
    return manifest


def test_manifest_v1_is_still_readable() -> None:
    validate_manifest(v1_manifest())


def test_manifest_v2_accepts_migrated_record() -> None:
    validate_manifest_v2(migrate_manifest_v1(v1_manifest()))


def test_migration_maps_the_experimental_contract() -> None:
    migrated = migrate_manifest_v1(v1_manifest())

    assert migrated["schema_version"] == 2
    assert migrated["raw_manifest_version"] == 1
    assert migrated["capture_id"] == migrated["session_id"]
    assert migrated["capture_kind"] == "agent"
    assert migrated["phase"] == "main"
    assert migrated["label"] == "AGENT_ASSOCIATED_SESSION"
    assert migrated["model_provider"] == "openai"
    assert migrated["model_name"] == "GPT-5.6 Sol"
    assert migrated["model_reported_raw"] == "gpt-6.2-sol"
    assert migrated["agent_client"] == "codex"
    assert migrated["agent_client_raw"] == "codex-cli"
    assert migrated["access_path"] == "direct_provider_api"
    assert migrated["gateway_provider"] is None
    assert migrated["network_service"] == "chatgpt"
    assert migrated["route_id"] == "openai_codex"
    assert migrated["source_namespace"] == "aigate-s01"
    assert migrated["start_timestamp"] == "2026-12-01T00:00:00Z"
    assert migrated["acceptance"]["valid"] is True
    assert migrated["acceptance"]["reason"] is None
    assert "user_confirmed_experiment_contract" in migrated["metadata_sources"]
    assert migrated["architecture"] == "x86_64"
    assert "arch" not in migrated
    assert "session_label" not in migrated
    assert "plan" not in migrated


def test_migration_is_idempotent_and_deterministic() -> None:
    first = migrate_manifest_v1(v1_manifest())
    second = migrate_manifest_v1(dict(first))
    third = migrate_manifest_v1(v1_manifest())

    assert second == first
    assert third == first


def test_migration_keeps_the_original_manifest_untouched(tmp_path) -> None:
    import yaml

    from aigate.capture.migrate import load_manifest_v2, migrate_file

    source = tmp_path / "v1.yaml"
    original = yaml.safe_dump(v1_manifest(), sort_keys=True)
    source.write_text(original, encoding="utf-8")

    output_dir = tmp_path / "v2"
    destination = migrate_file(source, output_dir)

    assert source.read_text(encoding="utf-8") == original
    assert destination.parent == output_dir
    assert load_manifest_v2(destination)["schema_version"] == 2
    assert load_manifest(source)["manifest_version"] == 1


def test_migration_records_missing_access_path_instead_of_inventing_it() -> None:
    manifest = v1_manifest(
        agent_provider="deepseek",
        agent_client="opencode",
        plan=None,
    )
    migrated = migrate_manifest_v1(manifest)

    assert migrated["model_provider"] == "deepseek"
    assert migrated["model_name"] == "DeepSeek-V4.1-Flash"
    assert migrated["route_id"] is None
    assert migrated["access_path"] is None
    assert migrated["gateway_provider"] is None
    assert "access_path_not_recorded" in migrated["anomalies"]


def test_migration_routes_both_deepseek_paths_to_deepseek_provider() -> None:
    direct = migrate_manifest_v1(
        v1_manifest(agent_provider="deepseek", agent_client="opencode", plan="deepseek-direct")
    )
    gateway = migrate_manifest_v1(
        v1_manifest(agent_provider="deepseek", agent_client="opencode", plan="opencode-go")
    )

    assert direct["model_provider"] == gateway["model_provider"] == "deepseek"
    assert direct["access_path"] == "direct_deepseek_api"
    assert gateway["access_path"] == "opencode_go"
    assert gateway["gateway_provider"] == "opencode"
    assert direct["gateway_provider"] is None


def write_control_tsv(directory: Path, **values) -> Path:
    row = {
        "control_id": "N-01",
        "label": "BACKGROUND_NOISE",
        "started_utc": "2026-12-01T10:40:19Z",
        "ended_utc": "2026-12-01T10:45:19Z",
        "pcap_sha256": "d" * 64,
        "method": "namespace en reposo",
    }
    row.update(values)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "control.tsv"
    path.write_text(
        "control_id\tlabel\tstarted_utc\tended_utc\tpcap_sha256\tmethod\n"
        + "\t".join(row.values())
        + "\n",
        encoding="utf-8",
    )
    return path


def test_control_is_representable_without_a_fictitious_provider(tmp_path) -> None:
    directory = tmp_path / "controls" / "20261201T104019Z-N-01-kO7FK6"
    write_control_tsv(directory)

    record = control_record(directory, tmp_path / "processed")
    validate_manifest_v2(record)

    assert record["capture_kind"] == "control"
    assert record["phase"] == "control"
    assert record["control_id"] == "N-01"
    assert record["label"] == "BACKGROUND_NOISE"
    assert record["model_provider"] is None
    assert record["model_name"] is None
    assert record["agent_client"] is None
    assert record["access_path"] is None
    assert record["gateway_provider"] is None
    assert record["scenario_family"] is None
    assert record["route_id"] is None
    assert record["acceptance"]["valid"] is True
    assert "source_namespace_not_recorded" in record["anomalies"]
    assert record["metadata_sources"] == [
        "control_tsv",
        "control_pcap_sha256",
        "documented_control_procedure",
    ]


def test_control_record_rejects_unknown_label(tmp_path) -> None:
    directory = tmp_path / "controls" / "synthetic-control"
    write_control_tsv(directory, label="NOT_A_LABEL")
    with pytest.raises(ValueError):
        control_record(directory, tmp_path / "processed")
