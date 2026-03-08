from __future__ import annotations

import unicodedata

from sqlalchemy.orm import Session

from ..models import StorePattern
from ..parsing.receipt_parser import ParsedReceipt, parse_receipt_text


def parse_receipt_with_store_pattern(db: Session, text: str) -> ParsedReceipt:
    initial = parse_receipt_text(text)
    pattern = resolve_store_pattern(db, text=text, parsed_store_name=initial.store_name)
    if not pattern:
        return initial

    if not pattern.start_marker and not pattern.end_marker:
        return initial

    parsed = parse_receipt_text(
        text,
        start_marker=pattern.start_marker,
        end_marker=pattern.end_marker,
    )
    # If a saved store pattern was applied, trust its store label over noisy OCR header.
    parsed.store_name = pattern.store_name
    return parsed


def resolve_store_pattern(
    db: Session,
    text: str,
    store_name_hint: str | None = None,
    parsed_store_name: str | None = None,
) -> StorePattern | None:
    """Resolve the most likely store pattern.

    Priority:
    1) Explicit store name found in the OCR text.
    2) Caller-provided store name hint.
    3) Store name detected by generic parser.
    """

    pattern = find_store_pattern_for_text(db, text)
    if pattern:
        return pattern

    for candidate in (store_name_hint, parsed_store_name):
        if not candidate:
            continue
        pattern = find_store_pattern(db, candidate)
        if pattern:
            return pattern
    return None


def find_store_pattern(db: Session, store_name: str) -> StorePattern | None:
    target = normalize_store_name(store_name)
    if not target:
        return None

    best_pattern: StorePattern | None = None
    best_score = -1
    patterns = db.query(StorePattern).all()
    for pattern in patterns:
        normalized = normalize_store_name(pattern.store_name)
        if not normalized:
            continue
        score = 0
        if normalized == target:
            score = 300 + len(normalized)
        elif normalized in target:
            score = 200 + len(normalized)
        elif target in normalized:
            score = 100 + len(normalized)
        if score > best_score:
            best_score = score
            best_pattern = pattern
    return best_pattern


def find_store_pattern_for_text(db: Session, text: str) -> StorePattern | None:
    folded_text = normalize_store_name(text)
    if not folded_text:
        return None

    best_pattern: StorePattern | None = None
    best_len = -1
    for pattern in db.query(StorePattern).all():
        normalized = normalize_store_name(pattern.store_name)
        if not normalized:
            continue
        if normalized in folded_text and len(normalized) > best_len:
            best_len = len(normalized)
            best_pattern = pattern
    return best_pattern


def normalize_store_name(value: str) -> str:
    text = (value or "").strip().lower()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return " ".join(text.split())
