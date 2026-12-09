#!/usr/bin/env python3
"""Matriz de cobertura real de los tutoriales (T12).

Cruza tres inventarios y falla (código ≠ 0) si alguna de las garantías del ticket se rompe:

1. **El baseline** — `tour_content.py` del original, copiado literalmente en `pending.ts`
   (`BASELINE_TOURS`, `BASELINE_STEPS`, `BASELINE_FEATURE_IDS`, `BASELINE_TARGETS`): 10 recorridos,
   88 pasos, 87 funcionalidades y 92 objetivos (`TARGETS`).
2. **El contenido publicado** — `frontend/src/features/tours/content.ts`, que es lo que el motor
   ejecuta hoy.
3. **El inventario de anclajes** — `frontend/src/features/tours/anchors.ts` (`data-tour-id`), que es
   lo que el shell publica de verdad en el DOM.

Qué falla:

- un recorrido, un paso, una funcionalidad o un objetivo del baseline que no esté en el contenido
  publicado ni declarado como pendiente con dueño;
- un paso publicado sin objetivo real (o con un objetivo que el shell no publica);
- un identificador duplicado (recorrido, paso, anclaje, objetivo);
- un anclaje huérfano: publicado y sin uso en ningún paso ni en el inventario de objetivos;
- un paso declarado pendiente cuya UI ya existe (su anclaje ya está publicado);
- una funcionalidad sin cubrir, o cubierta por un paso que no la explica;
- un paso `conditional` que apunte a un anclaje `always`, o al revés.

Uso:

    python3 scripts/tour_matrix.py                 # tablas legibles por recorrido y totales
    python3 scripts/tour_matrix.py --json          # el mismo resultado en JSON
    python3 scripts/tour_matrix.py --baseline DIR  # además, coteja la copia con el baseline real

Sin red y sin navegador: solo lee los ficheros del repositorio. La ejecución real de cada paso la
acredita `frontend/e2e/tours.mjs` (`tour_browser`).

Códigos de salida: 0 = matriz completa; 1 = alguna garantía rota; 2 = no se pudo leer el fuente.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOURS = ROOT / "frontend/src/features/tours"


# --------------------------------------------------------------------------------------------
# Lector mínimo de los literales TypeScript (datos declarativos, sin cálculo)
# --------------------------------------------------------------------------------------------


def _balanced(text: str, start: int) -> tuple[str, int]:
    """Contenido entre el delimitador en `start` y su pareja, respetando cadenas y comentarios."""
    opening = text[start]
    closing = {"[": "]", "{": "}", "(": ")"}[opening]
    depth = 0
    quote: str | None = None
    index = start
    while index < len(text):
        char = text[index]
        if quote is not None:
            if char == "\\":
                index += 2
                continue
            if char == quote:
                quote = None
        elif char in "'\"`":
            quote = char
        elif char == opening:
            depth += 1
        elif char == closing:
            depth -= 1
            if depth == 0:
                return text[start + 1 : index], index + 1
        index += 1
    raise SystemExit(f"literal sin cerrar desde el desplazamiento {start}")


def block(text: str, marker: str) -> str:
    """Contenido del array `marker: [`."""
    match = re.search(re.escape(marker) + r"\s*:\s*\[", text)
    if match is None:
        raise SystemExit(f"no encuentro «{marker}: [» en el fuente")
    return _balanced(text, match.end() - 1)[0]


def exported(text: str, name: str) -> str:
    """Contenido del array exportado `export const NAME … = [`."""
    match = re.search(r"export const " + re.escape(name) + r"[^=]*=\s*\[", text)
    if match is None:
        raise SystemExit(f"no encuentro el array exportado {name}")
    return _balanced(text, match.end() - 1)[0]


def objects(content: str) -> list[str]:
    """Objetos `{…}` de primer nivel de un array."""
    items: list[str] = []
    index = 0
    while index < len(content):
        if content[index] == "{":
            body, index = _balanced(content, index)
            items.append(body)
        else:
            index += 1
    return items


def text_field(item: str, name: str) -> str | None:
    match = re.search(r"\b" + re.escape(name) + r":\s*'((?:[^'\\]|\\.)*)'", item)
    return None if match is None else match.group(1).replace("\\'", "'")


def number_field(item: str, name: str) -> int | None:
    match = re.search(r"\b" + re.escape(name) + r":\s*(-?\d+)", item)
    return None if match is None else int(match.group(1))


def flag_field(item: str, name: str) -> bool:
    return re.search(r"\b" + re.escape(name) + r":\s*true\b", item) is not None


def list_field(item: str, name: str) -> list[str]:
    match = re.search(r"\b" + re.escape(name) + r":\s*\[", item)
    if match is None:
        return []
    body = _balanced(item, match.end() - 1)[0]
    return [value.replace("\\'", "'") for value in re.findall(r"'((?:[^'\\]|\\.)*)'", body)]


def nullable_text_field(item: str, name: str) -> tuple[bool, str | None]:
    """(aparece el campo, valor): distingue `target: null` de un campo ausente."""
    match = re.search(r"\b" + re.escape(name) + r":\s*(null|'(?:[^'\\]|\\.)*')", item)
    if match is None:
        return (False, None)
    raw = match.group(1)
    if raw == "null":
        return (True, None)
    return (True, raw[1:-1].replace("\\'", "'"))


# --------------------------------------------------------------------------------------------
# Inventarios
# --------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Step:
    tour: str
    index: int
    id: str
    target: str | None
    position: str
    covers: tuple[str, ...]
    pending: bool = False


@dataclass
class Inventory:
    tours: dict[str, int] = field(default_factory=dict)  # id → nivel
    tour_order: list[str] = field(default_factory=list)
    steps: list[Step] = field(default_factory=list)
    features: list[str] = field(default_factory=list)
    targets: dict[str, str | None] = field(default_factory=dict)  # clave → anclaje


def read_baseline() -> Inventory:
    pending = (TOURS / "pending.ts").read_text(encoding="utf-8")
    inventory = Inventory()

    for item in objects(exported(pending, "BASELINE_TOURS")):
        tour_id = text_field(item, "id")
        if tour_id is None:
            raise SystemExit("BASELINE_TOURS: recorrido sin id")
        inventory.tours[tour_id] = number_field(item, "level") or 0
        inventory.tour_order.append(tour_id)

    for item in objects(exported(pending, "BASELINE_STEPS")):
        tour_id = text_field(item, "tour")
        step_id = text_field(item, "id")
        if tour_id is None or step_id is None:
            raise SystemExit("BASELINE_STEPS: paso sin recorrido o sin id")
        _, target = nullable_text_field(item, "target")
        inventory.steps.append(
            Step(
                tour=tour_id,
                index=number_field(item, "index") or 0,
                id=step_id,
                target=target,
                position=text_field(item, "position") or "auto",
                covers=tuple(list_field(item, "covers")),
            )
        )

    inventory.features = [
        value.replace("\\'", "'")
        for value in re.findall(r"'((?:[^'\\]|\\.)*)'", exported(pending, "BASELINE_FEATURE_IDS"))
    ]
    for item in objects(exported(pending, "BASELINE_TARGETS")):
        target_id = text_field(item, "id")
        if target_id is None:
            raise SystemExit("BASELINE_TARGETS: objetivo sin id")
        inventory.targets[target_id] = text_field(item, "anchor")
    return inventory


def read_published() -> Inventory:
    content = (TOURS / "content.ts").read_text(encoding="utf-8")
    inventory = Inventory()

    catalog = content[content.index("export const TOUR_CATALOG") :]
    for item in objects(block(catalog, "features")):
        feature_id = text_field(item, "id")
        if feature_id is not None:
            inventory.features.append(feature_id)

    tours_block = block(content, "tours")
    for tour_item in objects(tours_block):
        tour_id = text_field(tour_item, "id")
        if tour_id is None:
            raise SystemExit("content.ts: recorrido sin id")
        inventory.tours[tour_id] = number_field(tour_item, "level") or 0
        inventory.tour_order.append(tour_id)
        for index, step_item in enumerate(objects(block(tour_item, "steps")), start=1):
            step_id = text_field(step_item, "id")
            if step_id is None:
                raise SystemExit(f"content.ts: paso sin id en {tour_id}")
            _, target = nullable_text_field(step_item, "target")
            inventory.steps.append(
                Step(
                    tour=tour_id,
                    index=index,
                    id=step_id,
                    target=target,
                    position=text_field(step_item, "position") or "auto",
                    covers=tuple(list_field(step_item, "covers")),
                )
            )
    return inventory


@dataclass(frozen=True)
class Anchor:
    id: str
    view: str
    state: str
    when: str | None
    reserved: str | None


def read_anchors() -> list[Anchor]:
    text = (TOURS / "anchors.ts").read_text(encoding="utf-8")
    anchors: list[Anchor] = []
    for item in objects(exported(text, "TOUR_ANCHORS")):
        anchor_id = text_field(item, "id")
        if anchor_id is None:
            raise SystemExit("anchors.ts: anclaje sin id")
        anchors.append(
            Anchor(
                id=anchor_id,
                view=text_field(item, "view") or "any",
                state=text_field(item, "state") or "always",
                when=text_field(item, "when"),
                reserved=text_field(item, "reserved"),
            )
        )
    return anchors


@dataclass(frozen=True)
class PendingStep:
    tour: str
    id: str
    owner: str | None
    blocker: str | None
    covers: tuple[str, ...]
    baseline_targets: tuple[str, ...]
    anchors: tuple[str, ...]


def read_pending() -> tuple[
    list[PendingStep], list[str], list[tuple[str, str | None]], dict[str, int]
]:
    pending = (TOURS / "pending.ts").read_text(encoding="utf-8")
    steps: list[PendingStep] = []
    for item in objects(exported(pending, "PENDING_STEPS")):
        tour_id = text_field(item, "tourId")
        step_id = text_field(item, "stepId")
        if tour_id is None or step_id is None:
            raise SystemExit("PENDING_STEPS: paso pendiente sin recorrido o sin id")
        steps.append(
            PendingStep(
                tour=tour_id,
                id=step_id,
                owner=text_field(item, "owner"),
                blocker=text_field(item, "blocker"),
                covers=tuple(list_field(item, "covers")),
                baseline_targets=tuple(list_field(item, "baselineTargets")),
                anchors=tuple(list_field(item, "anchorsToAdd")),
            )
        )

    features: list[str] = []
    for item in objects(exported(pending, "PENDING_FEATURES")):
        feature_id = text_field(item, "id")
        if feature_id is not None:
            features.append(feature_id)

    anchors: list[tuple[str, str | None]] = []
    for item in objects(exported(pending, "PENDING_ANCHORS")):
        anchor_id = text_field(item, "anchor")
        if anchor_id is not None:
            anchors.append((anchor_id, text_field(item, "owner")))

    reconciliation_match = re.search(
        r"export const RECONCILIATION = \{(.*?)\} as const", pending, re.S
    )
    if reconciliation_match is None:
        raise SystemExit("pending.ts: falta RECONCILIATION")
    body = reconciliation_match.group(1)
    reconciliation = {
        name: int(re.search(rf"{name}:\s*(\d+)", body).group(1))
        for name in ("tours", "steps", "features", "targets")
        if re.search(rf"{name}:\s*(\d+)", body)
    }
    return steps, features, anchors, reconciliation


# --------------------------------------------------------------------------------------------
# Matriz
# --------------------------------------------------------------------------------------------


@dataclass
class Problem:
    code: str
    detail: str


def build_matrix() -> tuple[dict, list[Problem]]:
    baseline = read_baseline()
    published = read_published()
    anchors = read_anchors()
    pending_steps, pending_features, pending_anchors, reconciliation = read_pending()

    problems: list[Problem] = []
    deviations: list[dict] = []
    anchor_ids = {anchor.id for anchor in anchors}
    anchor_by_id = {anchor.id: anchor for anchor in anchors}
    pending_anchor_ids = {anchor for anchor, _owner in pending_anchors}
    published_ids = {step.id for step in published.steps}
    pending_ids = {step.id for step in pending_steps}

    # --- cifras del inventario ---------------------------------------------------------------
    counts = {
        "tours": len(baseline.tours),
        "steps": len(baseline.steps),
        "features": len(baseline.features),
        "targets": len(baseline.targets),
    }
    for name, value in counts.items():
        declared = reconciliation.get(name)
        if declared != value:
            problems.append(
                Problem(
                    "figures",
                    f"RECONCILIATION.{name}={declared} pero el inventario copiado tiene {value}",
                )
            )

    # --- recorridos y pasos -------------------------------------------------------------------
    for tour_id in baseline.tour_order:
        if tour_id not in published.tours:
            problems.append(Problem("missing-tour", f"`{tour_id}` no está en content.ts"))
    for tour_id in published.tour_order:
        if tour_id not in baseline.tours:
            problems.append(Problem("extra-tour", f"`{tour_id}` no existe en el baseline"))

    for step in baseline.steps:
        if step.id not in published_ids and step.id not in pending_ids:
            problems.append(
                Problem("missing-step", f"`{step.tour}/{step.id}` no está publicado ni pendiente")
            )
    baseline_ids = {step.id for step in baseline.steps}
    for step in published.steps:
        if step.id not in baseline_ids:
            problems.append(
                Problem("extra-step", f"`{step.tour}/{step.id}` no está en el baseline")
            )

    # Orden: los pasos publicados de un recorrido son una subsiguiente de los del baseline.
    for tour_id in baseline.tour_order:
        expected = [step.id for step in baseline.steps if step.tour == tour_id]
        actual = [step.id for step in published.steps if step.tour == tour_id]
        position = 0
        for step_id in actual:
            while position < len(expected) and expected[position] != step_id:
                position += 1
            if position == len(expected):
                problems.append(
                    Problem("step-order", f"`{tour_id}`: `{step_id}` fuera de orden o sobrante")
                )
                break
            position += 1

    # --- funcionalidades ----------------------------------------------------------------------
    for feature_id in baseline.features:
        if feature_id not in published.features and feature_id not in pending_features:
            problems.append(
                Problem("missing-feature", f"`{feature_id}` no está en el catálogo ni pendiente")
            )
    known_features = set(baseline.features)
    for feature_id in published.features:
        if feature_id not in known_features:
            problems.append(Problem("extra-feature", f"`{feature_id}` no existe en el baseline"))

    covered: dict[str, list[str]] = {}
    for step in published.steps:
        for feature_id in step.covers:
            covered.setdefault(feature_id, []).append(f"{step.tour}/{step.id}")
    for step in published.steps:
        for feature_id in step.covers:
            if feature_id not in known_features:
                problems.append(
                    Problem("unknown-cover", f"`{step.id}` cubre `{feature_id}`, que no existe")
                )
    for feature_id in baseline.features:
        if feature_id in pending_features:
            continue
        if feature_id not in covered:
            problems.append(
                Problem("feature-uncovered", f"`{feature_id}` no lo explica ningún paso publicado")
            )
    pending_covered = {feature for step in pending_steps for feature in step.covers}
    for feature_id in pending_features:
        if feature_id not in pending_covered:
            problems.append(
                Problem(
                    "pending-feature-uncovered",
                    f"`{feature_id}` se declara pendiente pero ningún paso pendiente lo explica",
                )
            )
    for feature_id in sorted(pending_covered):
        if feature_id not in pending_features:
            problems.append(
                Problem(
                    "pending-feature-missing",
                    f"un paso pendiente cubre `{feature_id}` y no está en PENDING_FEATURES",
                )
            )

    # --- objetivos ----------------------------------------------------------------------------
    for target_id in baseline.targets:
        anchor = baseline.targets[target_id]
        if anchor is None:
            problems.append(
                Problem("missing-target", f"el objetivo `{target_id}` no declara anclaje")
            )
            continue
        if anchor not in anchor_ids and anchor not in pending_anchor_ids:
            problems.append(
                Problem(
                    "missing-target",
                    f"el objetivo `{target_id}` apunta a `{anchor}`, sin anclaje ni dueño",
                )
            )

    duplicated = sorted(
        anchor_id for anchor_id in anchor_ids if sum(1 for a in anchors if a.id == anchor_id) > 1
    )
    for anchor_id in duplicated:
        problems.append(Problem("duplicate-anchor", f"`{anchor_id}` declarado dos veces"))
    for name, values in (
        ("paso", [step.id for step in published.steps] + [step.id for step in pending_steps]),
        ("recorrido", published.tour_order),
        ("funcionalidad", published.features + pending_features),
    ):
        seen: set[str] = set()
        for value in values:
            if value in seen:
                problems.append(Problem("duplicate-id", f"{name} `{value}` repetido"))
            seen.add(value)

    # Un paso publicado sin objetivo real: ni nulo cuando el baseline lo tenía, ni inventado
    # cuando el original centraba la tarjeta, ni fuera del inventario de anclajes.
    baseline_by_id = {step.id: step for step in baseline.steps}
    for step in published.steps:
        baseline_step = baseline_by_id[step.id]
        if step.target is None:
            if baseline_step.target is not None:
                problems.append(
                    Problem(
                        "step-without-target",
                        f"`{step.tour}/{step.id}` perdió el objetivo `{baseline_step.target}`",
                    )
                )
            continue
        if baseline_step.target is None:
            # El baseline centraba este cierre. El motor de React solo admite tarjeta sin objetivo
            # en la introducción (invariante del registro, probado desde T05), así que el cierre
            # resalta un anclaje real que continúa el recorrido. Se declara aquí: ni se oculta ni
            # se convierte en un fallo del inventario.
            deviations.append(
                {
                    "tour": step.tour,
                    "step": step.id,
                    "anchor": step.target,
                    "baseline": "tarjeta centrada (sin objetivo)",
                }
            )
        if step.target not in anchor_ids:
            problems.append(
                Problem(
                    "step-without-target",
                    f"`{step.tour}/{step.id}` apunta a `{step.target}`, que el shell no publica",
                )
            )
            continue
        anchor = anchor_by_id[step.target]
        wants_conditional = any(
            field_value == "conditional"
            for field_value in re.findall(
                r"reach:\s*'(\w+)'",
                _step_source(step.tour, step.id),
            )
        )
        if wants_conditional and (anchor.state != "conditional" or not anchor.when):
            problems.append(
                Problem(
                    "conditional-mismatch",
                    f"`{step.id}` es conditional y `{step.target}` se declara {anchor.state}",
                )
            )
        if not wants_conditional and anchor.state == "conditional":
            problems.append(
                Problem(
                    "conditional-mismatch",
                    f"`{step.id}` exige `{step.target}` y el anclaje es conditional",
                )
            )

    # --- anclajes huérfanos -------------------------------------------------------------------
    used = {step.target for step in published.steps if step.target is not None}
    reserved = set(pending_anchor_ids) | {anchor for anchor in baseline.targets.values() if anchor}
    reserved |= {anchor for step in pending_steps for anchor in step.anchors}
    reserved |= {anchor.id for anchor in anchors if anchor.reserved}
    for anchor in anchors:
        if anchor.id not in used and anchor.id not in reserved:
            problems.append(
                Problem(
                    "orphan-anchor", f"`{anchor.id}` se publica y ningún paso ni objetivo lo usa"
                )
            )
        if anchor.reserved and anchor.id in used:
            problems.append(
                Problem(
                    "stale-reservation",
                    f"`{anchor.id}` se declara reservado y ya lo usa un paso",
                )
            )

    # --- honestidad de lo pendiente -----------------------------------------------------------
    for step in pending_steps:
        if step.owner is None:
            problems.append(Problem("pending-without-owner", f"`{step.id}` no declara dueño"))
        if step.blocker is None:
            problems.append(Problem("pending-without-reason", f"`{step.id}` no declara bloqueo"))
        for anchor in step.anchors:
            if anchor in anchor_ids:
                problems.append(
                    Problem(
                        "stale-pending",
                        f"`{step.id}` se declara pendiente por `{anchor}`, que ya está publicado",
                    )
                )
            elif anchor not in pending_anchor_ids:
                problems.append(
                    Problem(
                        "pending-anchor-undeclared",
                        f"`{step.id}` espera `{anchor}`, que no está en PENDING_ANCHORS",
                    )
                )
        for feature in step.covers:
            if feature not in pending_features:
                problems.append(
                    Problem(
                        "pending-feature-missing",
                        f"`{step.id}` cubre `{feature}` y no está en PENDING_FEATURES",
                    )
                )
    for anchor, owner in pending_anchors:
        if anchor in anchor_ids:
            problems.append(
                Problem("stale-pending", f"`{anchor}` se declara pendiente y ya está publicado")
            )
        if owner is None:
            problems.append(Problem("pending-without-owner", f"`{anchor}` sin dueño"))

    result = {
        "baseline": counts,
        "published": {
            "tours": len(published.tours),
            "steps": len(published.steps),
            "features": len(published.features),
        },
        "pending": {
            "steps": [
                {
                    "tour": step.tour,
                    "id": step.id,
                    "owner": step.owner,
                    "blocker": step.blocker,
                    "covers": list(step.covers),
                    "targets": list(step.baseline_targets),
                }
                for step in pending_steps
            ],
            "features": pending_features,
            "anchors": [{"anchor": anchor, "owner": owner} for anchor, owner in pending_anchors],
        },
        "anchors": {
            "published": len(anchors),
            "used": len(used),
            "conditional": sum(1 for anchor in anchors if anchor.state == "conditional"),
        },
        "tours": [
            {
                "id": tour_id,
                "level": baseline.tours[tour_id],
                "baseline_steps": sum(1 for step in baseline.steps if step.tour == tour_id),
                "published_steps": sum(1 for step in published.steps if step.tour == tour_id),
                "pending_steps": sum(1 for step in pending_steps if step.tour == tour_id),
                "features": sum(
                    1 for step in published.steps if step.tour == tour_id for _ in step.covers
                ),
                "targets": sorted(
                    {
                        step.target
                        for step in published.steps
                        if step.tour == tour_id and step.target
                    }
                ),
            }
            for tour_id in baseline.tour_order
        ],
        "deviations": deviations,
        "problems": [{"code": problem.code, "detail": problem.detail} for problem in problems],
    }
    return result, problems


_STEP_SOURCES: dict[tuple[str, str], str] = {}


def _step_source(tour_id: str, step_id: str) -> str:
    """Objeto del paso publicado, para leer campos que no se modelan (`reach`)."""
    key = (tour_id, step_id)
    if key in _STEP_SOURCES:
        return _STEP_SOURCES[key]
    content = (TOURS / "content.ts").read_text(encoding="utf-8")
    for tour_item in objects(block(content, "tours")):
        if text_field(tour_item, "id") != tour_id:
            continue
        for step_item in objects(block(tour_item, "steps")):
            if text_field(step_item, "id") == step_id:
                _STEP_SOURCES[key] = step_item
                return step_item
    _STEP_SOURCES[key] = ""
    return ""


def cross_check_baseline(directory: Path) -> list[Problem]:
    """Coteja la copia literal de `pending.ts` con el `tour_content.py` real del baseline."""
    source = directory / "src"
    if not (source / "aigate/dashboard/tour_content.py").is_file():
        return [Problem("baseline-missing", f"`{directory}` no contiene tour_content.py")]
    sys.path.insert(0, str(source))
    try:
        from aigate.dashboard import tour_content  # noqa: PLC0415
    finally:
        sys.path.pop(0)

    inventory = read_baseline()
    problems: list[Problem] = []
    real_tours = {tour["id"]: tour["level"] for tour in tour_content.TOURS}
    if real_tours != inventory.tours:
        problems.append(
            Problem("baseline-divergence", "los recorridos copiados no son los del baseline")
        )
    real_steps = [
        (
            tour["id"],
            index,
            step["id"],
            step.get("target"),
            step.get("position") or "auto",
            tuple(step.get("covers", [])),
        )
        for tour in tour_content.TOURS
        for index, step in enumerate(tour["steps"], start=1)
    ]
    copied = [
        (step.tour, step.index, step.id, step.target, step.position, step.covers)
        for step in inventory.steps
    ]
    if real_steps != copied:
        mismatched = [
            f"{real} ≠ {copied_value}"
            for real, copied_value in zip(real_steps, copied, strict=False)
            if real != copied_value
        ]
        problems.append(
            Problem(
                "baseline-divergence",
                "los pasos copiados no son los del baseline: " + "; ".join(mismatched[:3]),
            )
        )
    real_features = [item["id"] for item in tour_content.INVENTORY]
    if real_features != inventory.features:
        problems.append(
            Problem("baseline-divergence", "las funcionalidades copiadas no son las del baseline")
        )
    if set(tour_content.TARGETS) != set(inventory.targets):
        problems.append(
            Problem("baseline-divergence", "los objetivos copiados no son los del baseline")
        )
    return problems


# --------------------------------------------------------------------------------------------
# Salida
# --------------------------------------------------------------------------------------------


def human(result: dict, problems: list[Problem]) -> str:
    lines: list[str] = []
    baseline = result["baseline"]
    lines.append("Matriz de cobertura de los tutoriales (T12)")
    lines.append("")
    lines.append(
        f"Baseline: {baseline['tours']} recorridos · {baseline['steps']} pasos · "
        f"{baseline['features']} funcionalidades · {baseline['targets']} objetivos"
    )
    lines.append(
        f"Publicado: {result['published']['tours']} recorridos · "
        f"{result['published']['steps']} pasos ejecutables · "
        f"{result['published']['features']} funcionalidades"
    )
    pendientes = result["pending"]["steps"]
    lines.append(
        f"Pendiente: {len(pendientes)} paso(s) · "
        f"{len(result['pending']['features'])} funcionalidad(es) · "
        f"{len(result['pending']['anchors'])} anclaje(s) por publicar"
    )
    lines.append(
        f"Anclajes: {result['anchors']['published']} publicados "
        f"({result['anchors']['conditional']} condicionales) · "
        f"{result['anchors']['used']} usados por pasos"
    )
    lines.append("")
    lines.append(
        f"{'Recorrido':<34}{'Niv':>4}{'Pasos':>7}{'Ejec':>6}{'Pend':>6}{'Func':>6}{'Obj':>5}"
    )
    for tour in result["tours"]:
        lines.append(
            f"{tour['id']:<34}{tour['level']:>4}{tour['baseline_steps']:>7}"
            f"{tour['published_steps']:>6}{tour['pending_steps']:>6}{tour['features']:>6}"
            f"{len(tour['targets']):>5}"
        )
    lines.append("")
    if pendientes:
        lines.append("Pasos declarados pendientes (dueño · bloqueo · objetivo del baseline):")
        for step in pendientes:
            lines.append(
                f"  - {step['tour']}/{step['id']} · {step['owner']} · {step['blocker']} · "
                f"{', '.join(step['targets']) or '—'}"
            )
        lines.append("")
    deviations = result.get("deviations", [])
    if deviations:
        lines.append(f"Desviaciones declaradas del baseline ({len(deviations)}):")
        for deviation in deviations:
            lines.append(
                f"  - {deviation['tour']}/{deviation['step']} resalta `{deviation['anchor']}` "
                f"(el baseline: {deviation['baseline']})"
            )
        lines.append("")
    if problems:
        lines.append(f"FALLOS ({len(problems)}):")
        for problem in problems:
            lines.append(f"  - [{problem.code}] {problem.detail}")
    else:
        lines.append(
            "Sin fallos: la matriz cruza el inventario completo con el contenido y los anclajes."
        )
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--json", action="store_true", help="salida JSON en vez de tablas")
    parser.add_argument(
        "--check",
        action="store_true",
        help=(
            "valida la matriz sin imprimir el informe completo: una línea de totales y los "
            "fallos, si hay; el código de salida es 0 sólo si no hay fallos"
        ),
    )
    parser.add_argument(
        "--baseline",
        type=Path,
        default=None,
        help="directorio del baseline para cotejar la copia literal de pending.ts",
    )
    args = parser.parse_args(argv)

    try:
        result, problems = build_matrix()
    except SystemExit as error:
        print(f"no se pudo leer el fuente: {error}", file=sys.stderr)
        return 2
    if args.baseline is not None:
        problems += cross_check_baseline(args.baseline)
        result["baseline_checked"] = str(args.baseline)
        result["problems"] = [
            {"code": problem.code, "detail": problem.detail} for problem in problems
        ]

    if args.check:
        # Modo de validación (lo que ejecuta `tests/unit/test_dashboard_tour.py`): los mismos
        # totales y los mismos fallos que imprime `human`, en una línea, sin el informe.
        print(
            f"matriz: {result['baseline']['tours']} recorridos · "
            f"{result['published']['steps']} pasos ejecutables · "
            f"{len(result['pending']['steps'])} pendientes · "
            f"{len(result.get('deviations', []))} desviaciones · "
            f"{len(problems)} fallo(s)"
        )
        for problem in problems:
            print(f"  - [{problem.code}] {problem.detail}", file=sys.stderr)
        return 0 if not problems else 1
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(human(result, problems), end="")
    return 0 if not problems else 1


if __name__ == "__main__":
    raise SystemExit(main())
