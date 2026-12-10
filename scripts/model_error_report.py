"""Resumen reproducible de los errores del clasificador ML en el conjunto de test.

Lee el artefacto de evaluación ya versionado (``models/flow-classifier/evaluation.json``),
**no** vuelve a puntuar ni reentrena, y emite recuentos con sus denominadores por condición,
etiqueta, proveedor, ruta y escenario, además de la concentración de errores por sesión.

    python scripts/model_error_report.py            # Markdown + JSON agregado
    python scripts/model_error_report.py --json     # solo JSON

Los identificadores de sesión no se imprimen: son datos privados del experimento. La
concentración se resume en «cuántas sesiones», «cuántas con errores» y la cuota del top-3.
No se derivan causas: un error por condición es una observación, no una explicación.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Final

ROOT: Final = Path(__file__).resolve().parents[1]
EVALUATION: Final = ROOT / "models" / "flow-classifier" / "evaluation.json"
GROUPS: Final[tuple[tuple[str, str], ...]] = (
    ("negatives_by_condition", "Control (condición)"),
    ("negatives_by_label", "Control (etiqueta)"),
    ("positives_by_provider", "Agente (proveedor)"),
    ("positives_by_route", "Agente (ruta)"),
    ("positives_by_scenario", "Agente (escenario)"),
)


def summarize(evaluation: dict[str, Any]) -> dict[str, Any]:
    test = evaluation["test"]
    conditions = test["conditions"]
    selected = evaluation["selection"]
    flow = test["selected"]["flow"]
    support = test["selected"]["support"]
    concentration = test["error_concentration"]
    groups = {
        title: {
            name: {
                "kind": row["error_kind"],
                "errors": row["errors"],
                "flows": row["flows"],
                "error_rate": round(row["error_rate"], 4),
                "sessions": row["sessions"],
                "sessions_with_errors": row["sessions_with_errors"],
            }
            for name, row in conditions[key].items()
        }
        for key, title in GROUPS
        if key in conditions
    }
    return {
        "model_version": evaluation.get("model_version") or selected.get("key"),
        "selection": {"key": selected.get("key"), "threshold": selected.get("threshold")},
        "test_support": support,
        "test_flow": {
            k: round(v, 4) if isinstance(v, float) else v
            for k, v in flow.items()
            if k
            in (
                "tp",
                "fp",
                "fn",
                "tn",
                "fpr",
                "fnr",
                "precision",
                "recall",
                "f1",
                "roc_auc",
                "average_precision",
                "prevalence",
                "brier",
            )
        },
        "error_concentration": {
            "sessions": concentration["sessions"],
            "sessions_with_errors": concentration["sessions_with_errors"],
            "total_errors": concentration["total_errors"],
            "top3_share": round(concentration["share_top3"], 4),
            "top_sessions": [
                {k: row[k] for k in ("errors", "flows", "target")}
                for row in concentration["top_sessions"]
            ],
        },
        "errors_by_group": groups,
    }


def markdown(summary: dict[str, Any]) -> str:
    lines = [
        "| Grupo | Condición | Tipo | Errores / flujos | Tasa | Sesiones con error / sesiones |",
        "|---|---|---|---|---|---|",
    ]
    for title, rows in summary["errors_by_group"].items():
        for name, row in rows.items():
            lines.append(
                f"| {title} | {name} | {row['kind']} | {row['errors']} / {row['flows']} | "
                f"{row['error_rate']:.3f} | {row['sessions_with_errors']} / {row['sessions']} |"
            )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--evaluation", type=Path, default=EVALUATION)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    if not args.evaluation.is_file():
        parser.error(
            f"no existe {args.evaluation}: falta el artefacto de evaluación del clasificador ML"
        )
    summary = summarize(json.loads(args.evaluation.read_text(encoding="utf-8")))
    if args.json:
        print(json.dumps(summary, indent=2, sort_keys=True))
    else:
        support = summary["test_support"]
        flow = summary["test_flow"]
        print(
            f"Selección {summary['selection']['key']} "
            f"(umbral {summary['selection']['threshold']}); "
            f"test: {support['sessions']} sesiones / {support['flows']} flujos "
            f"(positivos {support['positive_flows']}, controles {support['negative_flows']})"
        )
        print(
            f"FP {flow['fp']} · FN {flow['fn']} · FPR {flow['fpr']:.3f} · FNR {flow['fnr']:.3f} · "
            f"F1 {flow['f1']:.3f} · ROC-AUC {flow['roc_auc']:.3f}"
        )
        print(markdown(summary))
        concentration = summary["error_concentration"]
        print(
            f"\nConcentración: {concentration['total_errors']} errores en "
            f"{concentration['sessions_with_errors']} de {concentration['sessions']} sesiones; "
            f"el top-3 acumula {concentration['top3_share']:.1%}."
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
