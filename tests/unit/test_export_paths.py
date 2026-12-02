"""Destinos de salida: write_artifact nunca mueve ni borra lo que no es suyo.

Cada caso fotografía el árbol completo (entradas y testigos) antes y después y
exige que sea idéntico byte a byte cuando el destino se rechaza.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from aigate.features.export import is_own_artifact
from tests.unit.test_export import make_lab, run


def snapshot(root: Path) -> dict[str, object]:
    """Every entry under ``root``: file bytes, link targets and directories."""
    tree: dict[str, object] = {}
    for path in sorted(root.rglob("*")):
        key = str(path.relative_to(root))
        if path.is_symlink():
            tree[key] = ("link", os.readlink(path))
        elif path.is_dir():
            tree[key] = "dir"
        else:
            tree[key] = path.read_bytes()
    return tree


def witness(directory: Path, name: str = "TESTIGO.txt") -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / name
    path.write_text("no tocar\n")
    return path


def rejected(tmp_path: Path, output: Path, capsys) -> str:
    before = snapshot(tmp_path)
    assert run(tmp_path, output) == 1
    assert snapshot(tmp_path) == before
    return capsys.readouterr().err


@pytest.mark.parametrize(
    "relative",
    [
        "manifests",  # directorio de entrada
        "processed",  # contenedor de las sesiones
        "processed/agent-1",  # sesión de entrada
        "processed/agent-1/zeek",  # dentro de una sesión
        "manifests/features",  # dentro de los manifiestos
        ".",  # ancestro de todas las entradas
        "dataset_sessions.tsv",  # el inventario
    ],
)
def test_input_directories_their_ancestors_and_insides_are_rejected(
    tmp_path, capsys, relative
) -> None:
    make_lab(tmp_path)

    error = rejected(tmp_path, tmp_path / relative, capsys)

    assert "entrada" in error or "no es un directorio" in error


def test_symlink_destination_to_a_protected_directory_is_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "features").symlink_to(tmp_path / "manifests")

    assert "enlace" in rejected(tmp_path, tmp_path / "out" / "features", capsys)


def test_symlink_destination_to_an_empty_directory_is_still_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    (tmp_path / "elsewhere").mkdir()
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "features").symlink_to(tmp_path / "elsewhere")

    assert "enlace" in rejected(tmp_path, tmp_path / "out" / "features", capsys)


def test_symlinked_ancestor_leading_into_an_input_is_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    (tmp_path / "shortcut").symlink_to(tmp_path / "processed" / "agent-1")

    assert "dentro de la entrada" in rejected(tmp_path, tmp_path / "shortcut" / "features", capsys)


def test_directory_with_foreign_content_is_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    witness(tmp_path / "out")

    assert "artefacto propio" in rejected(tmp_path, tmp_path / "out", capsys)


def test_own_artifact_with_an_extra_file_is_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    output = tmp_path / "out"
    assert run(tmp_path, output) == 0
    witness(output, "notas.txt")

    assert "artefacto propio" in rejected(tmp_path, output, capsys)


def test_lookalike_artifact_without_valid_fingerprint_is_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    output = tmp_path / "out"
    assert run(tmp_path, output) == 0
    summary = json.loads((output / "summary.json").read_text())
    summary["content_fingerprint"] = "0" * 64
    (output / "summary.json").write_text(json.dumps(summary))

    assert not is_own_artifact(output)
    assert "artefacto propio" in rejected(tmp_path, output, capsys)


def test_file_as_destination_is_rejected(tmp_path, capsys) -> None:
    make_lab(tmp_path)
    witness(tmp_path, "out")

    assert "no es un directorio" in rejected(tmp_path, tmp_path / "out", capsys)


def test_new_empty_and_own_destinations_are_accepted(tmp_path) -> None:
    make_lab(tmp_path)
    (tmp_path / "empty").mkdir()

    assert run(tmp_path, tmp_path / "new" / "features") == 0
    assert run(tmp_path, tmp_path / "empty") == 0
    assert run(tmp_path, tmp_path / "empty") == 0  # sustitución de un artefacto propio
    assert is_own_artifact(tmp_path / "new" / "features")
    assert is_own_artifact(tmp_path / "empty")


def test_normal_output_inside_processed_is_accepted(tmp_path) -> None:
    make_lab(tmp_path)

    assert run(tmp_path, tmp_path / "processed" / "features") == 0
    assert run(tmp_path, tmp_path / "processed" / "features") == 0


def test_preexisting_backups_of_unknown_ownership_are_preserved(tmp_path) -> None:
    make_lab(tmp_path)
    output = tmp_path / "out" / "features"
    assert run(tmp_path, output) == 0
    # Un «respaldo» con el nombre antiguo y otro con el prefijo actual: ninguno es verificable.
    witness(tmp_path / "out" / ".features.previous")
    witness(tmp_path / "out" / ".features.previous-manual")
    before = {
        name: snapshot(tmp_path / "out" / name)
        for name in (".features.previous", ".features.previous-manual")
    }

    assert run(tmp_path, output) == 0

    after = {name: snapshot(tmp_path / "out" / name) for name in before}
    assert after == before
    hidden = sorted(path.name for path in (tmp_path / "out").iterdir() if path.name != "features")
    assert hidden == [".features.previous", ".features.previous-manual"]
