from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime

from pydantic import BaseModel

_DECIMAL_RE = re.compile(r"\d+[\.,]\d{1,3}")
_IGNORE_LINE_PATTERNS = (
    "nif",
    "cif",
    "direccion",
    "domicilio",
    "telefono",
    "tel",
    "gracias",
    "cajero",
    "tarjeta",
    "visa",
    "mastercard",
    "iva",
    "base imponible",
    "factura simplificada",
    "aut:",
    "aid:",
    "arc:",
)
_ADJUSTMENT_PATTERNS = ("dto", "descuento", "oferta", "promo")
_TOTAL_PATTERNS = ("total", "importe", "a pagar", "tarjeta bancaria")


class ParsedReceiptItem(BaseModel):
    raw_line: str
    description: str | None = None
    quantity: float | None = None
    unit: str | None = None
    amount: float | None = None
    unit_price: float | None = None
    is_adjustment: bool = False


class ParsedReceipt(BaseModel):
    store_name: str | None = None
    purchase_date: date | None = None
    currency: str = "EUR"
    total_amount: float | None = None
    receipt_items: list[ParsedReceiptItem]


def parse_receipt_text(
    text: str,
    *,
    start_marker: str | None = None,
    end_marker: str | None = None,
) -> ParsedReceipt:
    lines = normalize_text(text)
    store_name, purchase_date = detect_header(lines)
    total_amount, currency = detect_totals(lines)
    item_lines = _slice_lines_by_markers(lines, start_marker=start_marker, end_marker=end_marker)
    receipt_items = parse_items(item_lines, store_name=store_name)
    return ParsedReceipt(
        store_name=store_name,
        purchase_date=purchase_date,
        currency=currency,
        total_amount=total_amount,
        receipt_items=receipt_items,
    )


def normalize_text(text: str) -> list[str]:
    normalized = unicodedata.normalize("NFKC", text or "")
    replacements = {
        "\u20ac": " EUR ",
        "EUROS": "EUR",
        "EURO": "EUR",
        " x ": " x ",
        "×": "x",
        "—": "-",
        "_": " ",
    }
    for src, dst in replacements.items():
        normalized = normalized.replace(src, dst)

    raw_lines = normalized.splitlines()
    clean_lines: list[str] = []
    for line in raw_lines:
        line = re.sub(r"\s+", " ", line).strip()
        if not line:
            continue
        line = re.sub(r"(?<=\d),(?=\d{1,3}(?:\D|$))", ".", line)
        clean_lines.append(line)
    return clean_lines


def detect_header(lines: list[str]) -> tuple[str | None, date | None]:
    store_name: str | None = None
    for line in lines[:6]:
        if _is_ignored_line(_fold_text(line)):
            continue
        store_name = re.sub(r"[^\w\s\-\.&áéíóúÁÉÍÓÚñÑ]", "", line).strip()[:255] or None
        if store_name:
            break

    purchase_date = None
    date_patterns = (
        (r"(\d{2}/\d{2}/\d{4})", "%d/%m/%Y"),
        (r"(\d{2}-\d{2}-\d{4})", "%d-%m-%Y"),
        (r"(\d{4}-\d{2}-\d{2})", "%Y-%m-%d"),
        (r"(\d{2}/\d{2}/\d{2})", "%d/%m/%y"),
    )
    for line in lines:
        for pattern, fmt in date_patterns:
            match = re.search(pattern, line)
            if not match:
                continue
            try:
                purchase_date = datetime.strptime(match.group(1), fmt).date()
                return store_name, purchase_date
            except ValueError:
                continue
    return store_name, purchase_date


def detect_totals(lines: list[str]) -> tuple[float | None, str]:
    candidates: list[float] = []
    currency = "EUR"

    for line in lines:
        low = line.lower()
        if "usd" in low or "$" in line:
            currency = "USD"
        if "eur" in low or "€" in line:
            currency = "EUR"

        if any(token in low for token in _TOTAL_PATTERNS):
            for value in _extract_numbers(line):
                candidates.append(value)

    if candidates:
        return max(candidates), currency

    for line in reversed(lines):
        values = _extract_numbers(line)
        if values:
            return values[-1], currency

    return None, currency


def parse_items(lines: list[str], store_name: str | None = None) -> list[ParsedReceiptItem]:
    store_folded = _fold_text(store_name or "")
    text_folded = _fold_text(" ".join(lines[:40]))
    if "carrefour" in store_folded:
        return _parse_items_carrefour(lines)
    if "mercadona" in store_folded:
        return _parse_items_mercadona(lines)
    if _looks_like_lidl_store(store_folded) or _looks_like_lidl_store(text_folded):
        return _parse_items_lidl(lines)

    items: list[ParsedReceiptItem] = []

    for line in lines:
        low = line.lower()
        if _is_ignored_line(low):
            continue

        is_adjustment = any(token in low for token in _ADJUSTMENT_PATTERNS)
        item = _parse_line_item(line, is_adjustment=is_adjustment)
        if item:
            items.append(item)

    return items


def _looks_like_lidl_store(store_folded: str) -> bool:
    compact = re.sub(r"[^a-z0-9]", "", store_folded)
    if "lidl" in compact or "l1dl" in compact:
        return True
    # OCR variants: L9DK, L1DK, LIDL->LIDK
    return re.search(r"l[1i9]d[lk1i]", compact) is not None


def _parse_items_lidl(lines: list[str]) -> list[ParsedReceiptItem]:
    items: list[ParsedReceiptItem] = []
    pending_desc_parts: list[str] = []
    pending_qty: float | None = None
    pending_unit_price: float | None = None
    pending_unit: str | None = None
    pending_is_adjustment = False

    def flush_with_amount(amount: float) -> None:
        nonlocal pending_desc_parts, pending_qty, pending_unit_price, pending_unit, pending_is_adjustment
        description = " ".join(pending_desc_parts).strip()
        if not description:
            return
        unit_price = pending_unit_price
        quantity = pending_qty
        if unit_price is None and quantity and quantity > 0:
            unit_price = round(amount / quantity, 4)
        if quantity is None and unit_price and unit_price > 0:
            quantity = round(amount / unit_price, 4)
        items.append(
            ParsedReceiptItem(
                raw_line=f"{description} | {amount}",
                description=description,
                quantity=quantity,
                unit=pending_unit,
                amount=amount,
                unit_price=unit_price,
                is_adjustment=pending_is_adjustment,
            )
        )
        pending_desc_parts = []
        pending_qty = None
        pending_unit_price = None
        pending_unit = None
        pending_is_adjustment = False

    for line in lines:
        low = _fold_text(line)

        if any(stop in low for stop in ("total", "entrega", "tarjeta", "iva base", "base imponible")):
            break
        if _is_ignored_line(low):
            continue
        if _is_lidl_noise_line(line, low):
            continue

        if _is_lidl_amount_line(line, low):
            amount = _extract_last_decimal(line)
            if amount is not None:
                flush_with_amount(amount)
            continue

        qty, unit_price, unit = _extract_lidl_qty_price_hint(line, low)
        if qty is not None:
            pending_qty = qty
        if unit_price is not None:
            pending_unit_price = unit_price
        if unit is not None:
            pending_unit = unit

        desc = _clean_lidl_description_fragment(line)
        if desc:
            pending_desc_parts.append(desc)
            if any(token in _fold_text(desc) for token in _ADJUSTMENT_PATTERNS):
                pending_is_adjustment = True

        # Fallback para líneas completas en una sola fila.
        parsed = _parse_line_item(line, is_adjustment=pending_is_adjustment)
        has_terminal_amount = re.search(r"-?\d+(?:[.,]\d{1,3})\s*$", line) is not None
        if parsed and parsed.amount is not None and parsed.description and has_terminal_amount:
            items.append(parsed)
            pending_desc_parts = []
            pending_qty = None
            pending_unit_price = None
            pending_unit = None
            pending_is_adjustment = False

    return items


def _parse_items_carrefour(lines: list[str]) -> list[ParsedReceiptItem]:
    items: list[ParsedReceiptItem] = []

    for line in lines:
        low = _fold_text(line)

        if "subtotal" in low:
            break

        if re.match(r"^[*=\-]{6,}$", line):
            continue

        if _is_ignored_line(low):
            continue

        if any(token in low for token in ("dto", "descuento", "cheque ahorro", "ventajas", "iva", "pagado")):
            continue

        # En Carrefour normalmente las líneas de artículo acaban en importe.
        if not re.search(r"\d+(?:\.\d{1,3})\s*$", line):
            continue

        if not re.search(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]", line):
            continue

        parsed = _parse_line_item(line, is_adjustment=False)
        if parsed:
            items.append(parsed)

    return items


def _parse_items_mercadona(lines: list[str]) -> list[ParsedReceiptItem]:
    items: list[ParsedReceiptItem] = []
    in_items_block = False
    pending_weight_desc: str | None = None

    for line in lines:
        low = _fold_text(line)

        if any(stop in low for stop in ("total", "tarjeta", "iva base", "base imponible")):
            break

        if "descripcion" in low and ("importe" in low or "p. unit" in low):
            in_items_block = True
            continue

        if not in_items_block:
            if _looks_like_mercadona_item_line(line, low):
                in_items_block = True
            else:
                continue

        if not in_items_block:
            continue

        # ignora líneas operativas no-item dentro del bloque
        if any(token in low for token in ("entrada", "salida", "parking", "op:", "factura simplificada")):
            continue

        if _is_ignored_line(low):
            continue

        if pending_weight_desc:
            merged_item = _parse_mercadona_weight_pair(
                desc_line=pending_weight_desc,
                detail_line=line,
            )
            if merged_item:
                items.append(merged_item)
                pending_weight_desc = None
                continue
            pending_weight_desc = None

        if _is_mercadona_weight_header_line(line):
            pending_weight_desc = line
            continue

        # línea típica de artículo o línea de peso variable (kg €/kg importe)
        has_amount_end = re.search(r"\d+(?:\.\d{2})\s*$", line) is not None
        has_pack_x = re.search(r"^\d+(?:\.\d+)?\s*x\s*\d+(?:\.\d{1,3})", line, flags=re.IGNORECASE) is not None
        has_variable_weight_shape = re.search(r"\d+(?:\.\d+)?\s*kg", low) and re.search(r"€/\s*kg|eur/\s*kg", low)
        if not has_amount_end and not has_variable_weight_shape and not has_pack_x:
            continue

        is_adjustment = any(token in low for token in _ADJUSTMENT_PATTERNS)
        parsed = _parse_line_item(line, is_adjustment=is_adjustment)
        if parsed:
            items.append(parsed)

    return items


def _is_ignored_line(line_lower: str) -> bool:
    for token in _IGNORE_LINE_PATTERNS:
        if re.fullmatch(r"[a-z0-9]+", token):
            if re.search(rf"\b{re.escape(token)}\b", line_lower):
                return True
        else:
            if token in line_lower:
                return True
    return False


def _parse_line_item(line: str, is_adjustment: bool) -> ParsedReceiptItem | None:
    values = _extract_numbers(line)
    amount = values[-1] if values else None

    quantity: float | None = None
    unit: str | None = None
    unit_price: float | None = None

    m = re.search(r"^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d{2}))\s+(.+)$", line, flags=re.IGNORECASE)
    if m:
        quantity = _safe_float(m.group(1))
        unit_price = _safe_float(m.group(2))
        description = m.group(3).strip()
        if quantity is not None and unit_price is not None and (amount is None or amount == unit_price):
            amount = round(quantity * unit_price, 2)
        return ParsedReceiptItem(
            raw_line=line,
            description=description,
            quantity=quantity,
            unit=unit,
            amount=amount,
            unit_price=unit_price,
            is_adjustment=is_adjustment,
        )

    m = re.search(
        r"^(\d+(?:\.\d+)?)\s*(kg|g|l|ml|ud|uds|u)?\s+(.+?)\s+(\d+(?:\.\d{2}))(?:\s*/\s*(kg|g|l|ml|ud|u))?\s+(\d+(?:\.\d{2}))$",
        line,
        flags=re.IGNORECASE,
    )
    if m:
        quantity = _safe_float(m.group(1))
        unit = (m.group(2) or m.group(5) or "").upper() or None
        description = m.group(3).strip()
        unit_price = _safe_float(m.group(4))
        amount = _safe_float(m.group(6))
        return ParsedReceiptItem(
            raw_line=line,
            description=_clean_description_prefix(description),
            quantity=quantity,
            unit=unit,
            amount=amount,
            unit_price=unit_price,
            is_adjustment=is_adjustment,
        )

    # Formato frecuente: "<qty> <descripcion> <importe>"
    m = re.search(r"^(\d+(?:\.\d+)?)\s+(.+?)\s+(\d+(?:\.\d{1,3}))$", line, flags=re.IGNORECASE)
    if m:
        quantity = _safe_float(m.group(1))
        description = _clean_description_prefix(m.group(2).strip())
        amount = _safe_float(m.group(3))
        if quantity is not None and amount is not None and quantity > 0:
            unit_price = round(amount / quantity, 4)
        return ParsedReceiptItem(
            raw_line=line,
            description=description,
            quantity=quantity,
            unit=unit,
            amount=amount,
            unit_price=unit_price,
            is_adjustment=is_adjustment,
        )

    if not re.search(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]", line):
        return None

    description = re.sub(r"\s+\d+(?:\.\d{1,3})\s*$", "", line).strip() or line
    description = _clean_description_prefix(description)

    return ParsedReceiptItem(
        raw_line=line,
        description=description,
        quantity=quantity,
        unit=unit,
        amount=amount,
        unit_price=unit_price,
        is_adjustment=is_adjustment,
    )


def _extract_numbers(line: str) -> list[float]:
    values: list[float] = []
    for token in _DECIMAL_RE.findall(line):
        num = _safe_float(token)
        if num is not None:
            values.append(num)
    return values


def _extract_last_decimal(line: str) -> float | None:
    matches = re.findall(r"-?\d+[.,]\d{1,3}", line)
    if not matches:
        return None
    return _safe_float(matches[-1])


def _safe_float(raw: str) -> float | None:
    try:
        return float(raw.replace(",", "."))
    except ValueError:
        return None


def _is_mercadona_weight_header_line(line: str) -> bool:
    # Formato típico: "1 PERA CONFERENCIA" (sin importe al final).
    if not re.match(r"^1\s+\S+", line):
        return False
    if " x " in f" {line.lower()} ":
        return False
    if re.search(r"\d+(?:\.\d{1,3})\s*$", line):
        return False
    return re.search(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]", line) is not None


def _parse_mercadona_weight_pair(desc_line: str, detail_line: str) -> ParsedReceiptItem | None:
    # Formato típico: "0,696 kg 2,45 €/kg 1,71"
    m = re.search(
        r"^(\d+(?:[\.,]\d{2,3})?)\s*kg\s+(\d+(?:[\.,]\d{1,3})?)\s*(?:eur|€)\s*/\s*kg\s+(\d+(?:[\.,]\d{1,3})?)$",
        detail_line,
        flags=re.IGNORECASE,
    )
    if not m:
        return None

    quantity = _safe_float(m.group(1))
    unit_price = _safe_float(m.group(2))
    amount = _safe_float(m.group(3))
    if quantity is None or unit_price is None or amount is None:
        return None

    description = _clean_description_prefix(re.sub(r"^\d+\s+", "", desc_line).strip())
    return ParsedReceiptItem(
        raw_line=f"{desc_line} | {detail_line}",
        description=description or desc_line,
        quantity=quantity,
        unit="KG",
        amount=amount,
        unit_price=unit_price,
        is_adjustment=False,
    )


def _looks_like_mercadona_item_line(line: str, line_low: str) -> bool:
    if _is_mercadona_weight_header_line(line):
        return True
    if re.search(r"^\d+(?:\.\d+)?\s*x\s*\d+(?:\.\d{1,3})", line, flags=re.IGNORECASE):
        return True
    has_amount_end = re.search(r"\d+(?:\.\d{1,3})\s*$", line) is not None
    has_variable_weight_shape = re.search(r"\d+(?:\.\d+)?\s*kg", line_low) and re.search(
        r"€/\s*kg|eur/\s*kg",
        line_low,
    )
    return bool(has_amount_end or has_variable_weight_shape)


def _clean_description_prefix(description: str) -> str:
    clean = re.sub(r"^1\s+", "", description or "").strip()
    return clean or (description or "").strip()


def _is_lidl_noise_line(line: str, line_low: str) -> bool:
    compact = re.sub(r"\s+", "", line)
    if re.fullmatch(r"[ABCabc]", compact):
        return True
    if re.fullmatch(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]{1,2}", compact):
        return True
    if "eur/kg" in line_low and len(compact) <= 8:
        return True
    return False


def _is_lidl_amount_line(line: str, line_low: str) -> bool:
    if "kg" in line_low and "eur/" in line_low:
        return False
    if " x " in f" {line_low} ":
        return False
    if re.search(r"\b[abc]\s*$", line_low) is None and re.search(r"-?\d+[.,]\d{1,3}\s*$", line) is None:
        return False
    # amount-only lines are mostly numeric + optional tax letter
    return re.search(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]{3,}", line) is None


def _extract_lidl_qty_price_hint(line: str, line_low: str) -> tuple[float | None, float | None, str | None]:
    # 0,51x 3  -> unit_price x quantity
    pack = re.search(r"(\d+(?:[.,]\d{1,3})?)\s*x\s*(\d+(?:[.,]\d{1,3})?)", line, flags=re.IGNORECASE)
    if pack:
        first = _safe_float(pack.group(1))
        second = _safe_float(pack.group(2))
        if first is not None and second is not None:
            if first <= 20 and second <= 100:
                return second, first, None
            return first, second, None

    weight = re.search(
        r"(\d+(?:[.,]\d{2,3})?)\s*kg\s*x?\s*(\d+(?:[.,]\d{1,3})?)",
        line_low,
        flags=re.IGNORECASE,
    )
    if weight:
        qty = _safe_float(weight.group(1))
        unit_price = _safe_float(weight.group(2))
        return qty, unit_price, "KG"

    return None, None, None


def _clean_lidl_description_fragment(line: str) -> str:
    fragment = re.sub(r"\b[ABCabc]\s*$", "", line).strip()
    fragment = re.sub(r"\s+", " ", fragment).strip()
    if not re.search(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]", fragment):
        return ""
    if re.fullmatch(r"[A-Za-zÁÉÍÓÚáéíóúÑñ]{1,2}", fragment):
        return ""
    return fragment


def _slice_lines_by_markers(lines: list[str], start_marker: str | None, end_marker: str | None) -> list[str]:
    if not lines:
        return lines

    start_idx = 0
    end_idx = len(lines)

    start_folded = _normalize_for_marker_match(start_marker or "")
    end_folded = _normalize_for_marker_match(end_marker or "")

    if start_folded:
        for idx, line in enumerate(lines):
            if start_folded in _normalize_for_marker_match(line):
                start_idx = idx + 1
                break

    if end_folded:
        for idx, line in enumerate(lines[start_idx:], start=start_idx):
            if end_folded in _normalize_for_marker_match(line):
                end_idx = idx
                break

    if start_idx >= end_idx:
        return lines

    return lines[start_idx:end_idx]


def _fold_text(value: str) -> str:
    text = unicodedata.normalize("NFKD", value or "")
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return text.lower()


def _normalize_for_marker_match(value: str) -> str:
    # Marker matching must survive OCR noise (extra spaces/punctuation/hyphen variants).
    folded = _fold_text(value)
    folded = re.sub(r"[^a-z0-9]+", " ", folded)
    return re.sub(r"\s+", " ", folded).strip()
