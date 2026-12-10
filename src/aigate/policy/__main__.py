"""CLI fina del motor de políticas: ``python -m aigate.policy [--store DIR] <orden>``.

Todas las órdenes delegan en :mod:`aigate.policy.api` y :class:`PolicyStore`; con
``--format json`` (por defecto) imprimen exactamente lo que devuelven esas funciones.
Ninguna orden produce efectos de red: guardar una revisión no la aplica.

Salidas: 0 correcto, 1 reglas inválidas, 2 almacén/referencia **o guardado sin cambios**
(``save`` imprime igualmente en stdout el resultado con ``"created": false``), 3 conflicto
de revisión, 4 evidencia inválida. El almacén: ``--store``, si no ``$AIGATE_POLICY_STORE``
(absoluta), si no ``var/policy`` del checkout.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import yaml

from aigate.features.dataset import PROCESSED_ROOT, DatasetError
from aigate.platform import enable_utf8_stdio
from aigate.policy import api, engine
from aigate.policy.events import EvidenceError
from aigate.policy.rules import RuleValidationError
from aigate.policy.store import (
    FROM_DRAFT_BASE,
    PolicyStore,
    RevisionConflict,
    StoreError,
)

EXIT_INVALID_RULES, EXIT_STORE, EXIT_CONFLICT, EXIT_EVIDENCE = 1, 2, 3, 4


def _rule_payload(args: argparse.Namespace) -> Any:
    if args.file:
        return yaml.safe_load(Path(args.file).read_text(encoding="utf-8"))
    return yaml.safe_load(args.json)


def _expect_head(value: str | None) -> str | None:
    if value is None:
        return FROM_DRAFT_BASE
    return None if value == "none" else value


def _events(args: argparse.Namespace):
    return api.load_source(args.events, args.replay, args.processed, args.manifest, args.agent)


def _run(args: argparse.Namespace) -> Any:
    store = PolicyStore(args.store)
    match args.command:
        case "init":
            return {"store": str(store.root), "created": store.init()}
        case "status":
            return store.status()
        case "rule":
            match args.rule_command:
                case "add":
                    return store.add_rule(_rule_payload(args), args.expect_version)
                case "update":
                    return store.update_rule(_rule_payload(args), args.expect_version)
                case "rm":
                    return store.delete_rule(args.rule_id, args.expect_version)
                case "enable" | "disable":
                    enabled = args.rule_command == "enable"
                    return store.set_enabled(args.rule_id, enabled, args.expect_version)
        case "import":
            data = yaml.safe_load(Path(args.file).read_text(encoding="utf-8"))
            items = data.get("rules") if isinstance(data, dict) else data
            return store.replace_draft(items or [], args.expect_version)
        case "draft":
            return store.draft()
        case "validate":
            return api.run_validate(store, args.ref)
        case "save":
            return store.save_draft(args.message, _expect_head(args.expect_head)).to_dict()
        case "history":
            return store.history()
        case "show":
            rules, label = store.rules_for(args.ref)
            return {"ref": label, "rules": [r.to_dict() for r in rules]}
        case "diff":
            return store.diff(args.old, args.new)
        case "restore":
            head = store.head() if args.expect_head is None else _expect_head(args.expect_head)
            revision = store.restore(args.revision, head, args.message or "", args.expect_version)
            return {**revision.summary(), "effective_state": engine.NOT_APPLIED}
        case "plan":
            return api.run_plan(store, args.ref)
        case "selectors":
            return [dict(row) for row in engine.SELECTOR_TABLE]
        case "monitor":
            return api.run_monitor(store, args.ref, _events(args), args.model)
        case "simulate":
            return api.run_simulate(
                store, args.base, args.candidate, _events(args), args.model, args.examples
            )
    raise AssertionError(args.command)


def _flow(item: dict[str, Any]) -> str:
    f, o = item["flow"], item["observed"]
    dst = f"{f['resp_h']}:{f['resp_p']}/{f['proto']}"
    names = f"sni={o['sni'] or '-'}" + (f" host={o['http_host']}" if o["http_host"] else "")
    return f"{f['orig_h']}→{dst} {f['direction']} {names}"


def _text(command: str, result: Any) -> str:
    """Compact operator view; JSON stays the reference format."""
    lines: list[str] = []
    if command == "monitor":
        lines.append(
            f"MONITOR revisión {result['revision']} · {result['events']} {result['unit']} · "
            f"{result['actions']} · estado efectivo {result['effective_state']}"
        )
        for d in result["decisions"]:
            lines.append(
                f"{d['event_id']}  {d['action']:<6} {d['basis']:<16} {d['rule_id'] or '-':<14} "
                f"{_flow(d)} scope={d['scope']['agent']}/{d['scope']['provenance']}"
            )
            lines.append(f"    motivo: {d['reason']}")
            enforcement = d["enforcement"]
            if d["rule_id"] and d["basis"] == "rule":
                lines.append(
                    f"    filtro de red: {enforcement['meaning']} · {enforcement['state']}"
                    + ("" if enforcement["translatable"] else f" · {enforcement['impediments'][1]}")
                )
    elif command == "simulate":
        t = result["totals"]
        lines.append(
            f"SIMULATE {result['base']} → {result['candidate']} · {t['events']} {result['unit']}: "
            f"{t['action_changed']} cambian de acción, {t['explanation_changed']} solo de "
            f"explicación, {t['unchanged']} sin cambios · {result['transitions']}"
        )
        for c in result["changes"]:
            b, a = c["before"], c["after"]
            lines.append(
                f"{c['event_id']}  [{c['change']}] {b['action']}({b['rule_id'] or b['basis']}) → "
                f"{a['action']}({a['rule_id'] or a['basis']})  {_flow(c)}"
            )
        lines.extend(f"limitación: {text}" for text in result["limitations"])
    elif command == "plan":
        lines.append(f"Plan de aplicabilidad · revisión {result['revision']} · sin aplicar")
        for e in result["rules"]:
            lines.append(f"{e['rule_id']:<16} {e['action']:<6} {e['status']:<13} {e['mechanism']}")
            lines.extend(f"    limitación: {x}" for x in e["limitations"])
            lines.extend(f"    conflicto: {c['reason']}" for c in e["conflicts"])
        lines.append(f"orden de instalación (laboratorio de red): {result['install_order']}")
    elif command == "selectors":
        for row in result:
            lines.append(
                f"{row['selector']} | {row['decision']} | {row['mechanism']} | {row['limitation']}"
            )
    else:
        return json.dumps(result, indent=2, ensure_ascii=False)
    return "\n".join(lines)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m aigate.policy", description=__doc__)
    parser.add_argument(
        "--store", help="Directorio del almacén (por defecto $AIGATE_POLICY_STORE o var/policy)"
    )
    parser.add_argument("--format", choices=("json", "text"), default="json")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("init", help="Crear el almacén vacío (idempotente)")
    sub.add_parser("status", help="Revisión vigente, borrador y estado efectivo")
    rule = sub.add_parser("rule", help="Editar el borrador")
    rule_sub = rule.add_subparsers(dest="rule_command", required=True)
    for name in ("add", "update"):
        p = rule_sub.add_parser(name)
        source = p.add_mutually_exclusive_group(required=True)
        source.add_argument("--file", help="Regla YAML/JSON")
        source.add_argument("--json", help="Regla en línea (JSON/YAML)")
        p.add_argument("--expect-version", type=int)
    for name in ("rm", "enable", "disable"):
        p = rule_sub.add_parser(name)
        p.add_argument("rule_id")
        p.add_argument("--expect-version", type=int)
    imp = sub.add_parser("import", help="Sustituir el borrador por un conjunto validado")
    imp.add_argument("file")
    imp.add_argument("--expect-version", type=int)
    sub.add_parser("draft", help="Borrador actual")
    val = sub.add_parser("validate", help="Errores por campo y advertencias")
    val.add_argument("--ref", default="draft")
    save = sub.add_parser("save", help="Guardar el borrador como revisión (no aplica)")
    save.add_argument("-m", "--message", required=True)
    save.add_argument("--expect-head", help="Revisión esperada ('none' si no hay)")
    sub.add_parser("history", help="Revisiones guardadas")
    show = sub.add_parser("show")
    show.add_argument("ref")
    diff = sub.add_parser("diff")
    diff.add_argument("old")
    diff.add_argument("new")
    restore = sub.add_parser("restore", help="Restauración lógica como revisión nueva")
    restore.add_argument("revision")
    restore.add_argument("--expect-head")
    restore.add_argument("-m", "--message")
    restore.add_argument("--expect-version", type=int)
    plan = sub.add_parser(
        "plan", help="Aplicabilidad de la revisión completa en el laboratorio de red"
    )
    plan.add_argument("--ref", default="head")
    sub.add_parser("selectors", help="Tabla selector | decisión | mecanismo | limitación")
    for name in ("monitor", "simulate"):
        p = sub.add_parser(name)
        if name == "monitor":
            p.add_argument("--ref", default="head")
        else:
            p.add_argument("--base", default="head")
            p.add_argument("--candidate", default="draft")
            p.add_argument("--examples", type=int, default=5)
        source = p.add_mutually_exclusive_group(required=True)
        source.add_argument("--events", help="Eventos JSON/JSONL/YAML")
        source.add_argument("--replay", help="session_id capturada (Zeek)")
        p.add_argument("--processed", default=str(PROCESSED_ROOT))
        p.add_argument("--manifest", help="Manifiesto v2 de la sesión (ámbito histórico)")
        p.add_argument("--agent", help="Nombre de política del agente del perímetro")
        p.add_argument("--model", help="Bundle ML (omitido: sin clasificación ML)")
    return parser


def main(argv: list[str] | None = None) -> int:
    enable_utf8_stdio()
    args = build_parser().parse_args(argv)
    try:
        result = _run(args)
    except RuleValidationError as error:
        payload = {"error": "invalid_rules", "issues": [i.to_dict() for i in error.issues]}
        print(json.dumps(payload, indent=2, ensure_ascii=False), file=sys.stderr)
        return EXIT_INVALID_RULES
    except RevisionConflict as error:
        print(f"ERROR (conflicto de revisión): {error}", file=sys.stderr)
        return EXIT_CONFLICT
    except StoreError as error:
        print(f"ERROR (almacén): {error}", file=sys.stderr)
        return EXIT_STORE
    except (EvidenceError, DatasetError, ValueError, OSError) as error:
        print(f"ERROR (evidencia/entrada): {error}", file=sys.stderr)
        return EXIT_EVIDENCE
    if args.format == "text":
        print(_text(args.command, result))
    else:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    if args.command == "save" and not result["created"]:
        print("sin cambios respecto a la revisión vigente: no se crea revisión", file=sys.stderr)
        return EXIT_STORE
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
