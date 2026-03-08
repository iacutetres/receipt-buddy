from __future__ import annotations

import json
from pathlib import Path
from typing import Iterable

from ..models import StorePattern

PATTERNS_SEED_PATH = Path(__file__).resolve().parent.parent / "config" / "store_patterns.seed.json"

DEFAULT_STORE_PATTERNS: list[dict[str, str | None]] = [
    {
        "store_name": "Mercadona",
        "start_marker": "Descripción P. Unit Importe",
        "end_marker": "TOTAL (€)",
    },
    {
        "store_name": "Carrefour",
        "start_marker": "**************************************",
        "end_marker": "==========================================",
    },
    {
        "store_name": "Consum",
        "start_marker": "CANT",
        "end_marker": "Total factura",
    },
    {
        "store_name": "Lidl",
        "start_marker": "EUR",
        "end_marker": "TOTAL",
    },
]


def load_patterns_seed() -> list[dict[str, str | None]]:
    if not PATTERNS_SEED_PATH.exists():
        return list(DEFAULT_STORE_PATTERNS)

    try:
        data = json.loads(PATTERNS_SEED_PATH.read_text(encoding="utf-8"))
    except Exception:
        return list(DEFAULT_STORE_PATTERNS)

    if not isinstance(data, list):
        return list(DEFAULT_STORE_PATTERNS)

    output: list[dict[str, str | None]] = []
    seen: set[str] = set()
    for row in data:
        if not isinstance(row, dict):
            continue
        store_name = str(row.get("store_name") or "").strip()
        if not store_name:
            continue
        key = store_name.lower()
        if key in seen:
            continue
        seen.add(key)
        start_marker = _clean_nullable_text(row.get("start_marker"))
        end_marker = _clean_nullable_text(row.get("end_marker"))
        output.append(
            {
                "store_name": store_name,
                "start_marker": start_marker,
                "end_marker": end_marker,
            }
        )
    return output or list(DEFAULT_STORE_PATTERNS)


def persist_patterns_seed(patterns: Iterable[StorePattern]) -> None:
    payload = [
        {
            "store_name": (p.store_name or "").strip(),
            "start_marker": _clean_nullable_text(p.start_marker),
            "end_marker": _clean_nullable_text(p.end_marker),
        }
        for p in patterns
        if (p.store_name or "").strip()
    ]
    payload.sort(key=lambda row: row["store_name"].lower())

    PATTERNS_SEED_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = PATTERNS_SEED_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(PATTERNS_SEED_PATH)


def _clean_nullable_text(value: object) -> str | None:
    text = str(value or "").strip()
    return text or None
