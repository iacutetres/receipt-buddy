from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel

UnitKind = Literal["WEIGHT", "VOLUME", "COUNT"]


class UnitInfo(BaseModel):
    unit_kind: UnitKind
    unit_amount_base: int
    unit_price_direct: float | None = None


def extract_unit_info(desc: str) -> UnitInfo | None:
    text = (desc or "").upper().replace(",", ".")

    direct = _extract_direct_unit_price(text)

    pack = re.search(r"(\d+)\s*[Xx]\s*(\d+(?:\.\d+)?)\s*(KG|G|L|ML|CL)", text)
    if pack:
        count = int(pack.group(1))
        size = float(pack.group(2))
        unit = pack.group(3)
        base = int(round(count * _to_base(size, unit)))
        kind = _kind_from_unit(unit)
        return UnitInfo(unit_kind=kind, unit_amount_base=base, unit_price_direct=direct)

    m = re.search(r"(\d+(?:\.\d+)?)\s*(KG|G|L|ML|CL)", text)
    if m:
        size = float(m.group(1))
        unit = m.group(2)
        base = int(round(_to_base(size, unit)))
        kind = _kind_from_unit(unit)
        return UnitInfo(unit_kind=kind, unit_amount_base=base, unit_price_direct=direct)

    m = re.search(r"(\d+)\s*(UDS?|U)\b", text)
    if m:
        return UnitInfo(unit_kind="COUNT", unit_amount_base=int(m.group(1)), unit_price_direct=direct)

    return None


def compute_unit_price_norm(amount: float | None, unit_info: UnitInfo | None) -> float | None:
    if unit_info is None:
        return None
    if unit_info.unit_price_direct is not None:
        return unit_info.unit_price_direct
    if amount is None:
        return None
    if unit_info.unit_amount_base <= 0:
        return None

    if unit_info.unit_kind in {"WEIGHT", "VOLUME"}:
        return round(amount / (unit_info.unit_amount_base / 1000), 4)
    return round(amount / unit_info.unit_amount_base, 4)


def _extract_direct_unit_price(text: str) -> float | None:
    m = re.search(r"(\d+(?:\.\d+)?)\s*\/?\s*€?\s*\/?\s*(KG|KILO|L|LITRO|UD|U)", text)
    if not m:
        return None
    try:
        return float(m.group(1))
    except ValueError:
        return None


def _to_base(size: float, unit: str) -> float:
    if unit == "KG":
        return size * 1000
    if unit == "G":
        return size
    if unit == "L":
        return size * 1000
    if unit == "ML":
        return size
    if unit == "CL":
        return size * 10
    return size


def _kind_from_unit(unit: str) -> UnitKind:
    if unit in {"KG", "G"}:
        return "WEIGHT"
    if unit in {"L", "ML", "CL"}:
        return "VOLUME"
    return "COUNT"
