from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from sqlalchemy.orm import Session

from ..models import Product, ProductAlias
from ..products.categorization import suggest_category_assignment

DEFAULT_MATCH_THRESHOLD = 0.75
WEIGHT_UNITS = {"KG", "G", "GR", "GRAMO", "GRAMOS"}
SALE_MODE_WEIGHTED = "WEIGHTED"
SALE_MODE_UNIT = "UNIT"
SALE_MODE_UNKNOWN = "UNKNOWN"


@dataclass(slots=True)
class MatchResult:
    product_id: int | None
    score: float


def infer_sale_mode(*, unit: str | None, quantity: float | None) -> str:
    unit_clean = (unit or "").strip().upper()
    if unit_clean in WEIGHT_UNITS:
        return SALE_MODE_WEIGHTED
    if unit_clean in {"UD", "U"}:
        return SALE_MODE_UNIT
    if unit_clean == "N/D":
        if quantity is not None and abs(quantity - round(quantity)) > 0.0001:
            return SALE_MODE_WEIGHTED
        return SALE_MODE_UNIT
    return SALE_MODE_UNKNOWN


def normalize_sale_mode(value: str | None) -> str:
    candidate = (value or "").strip().upper()
    if candidate in {SALE_MODE_WEIGHTED, SALE_MODE_UNIT, SALE_MODE_UNKNOWN}:
        return candidate
    return SALE_MODE_UNKNOWN


def _scoped_alias_key(normalized_alias: str, sale_mode: str) -> str:
    mode = normalize_sale_mode(sale_mode)
    return f"{mode.lower()}::{normalized_alias}"


def normalize_product_text(s: str) -> str:
    text = (s or "").strip().lower()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = text.replace("ñ", "n")
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    text = re.sub(r"\b(\d+)\s+l\b", r"\1l", text)
    text = re.sub(r"\bkg\b", "kg", text)
    text = re.sub(r"\bgr\b", "g", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def find_product_match(
    db: Session,
    raw_desc: str,
    *,
    threshold: float = DEFAULT_MATCH_THRESHOLD,
    sale_mode: str = SALE_MODE_UNKNOWN,
) -> MatchResult:
    normalized = normalize_product_text(raw_desc)
    if not normalized:
        return MatchResult(product_id=None, score=0.0)

    scoped_key = _scoped_alias_key(normalized, sale_mode)
    exact = db.query(ProductAlias).filter(ProductAlias.normalized_alias == scoped_key).first()
    if exact:
        return MatchResult(product_id=exact.product_id, score=1.0)

    legacy_exact = db.query(ProductAlias).filter(ProductAlias.normalized_alias == normalized).first()
    if legacy_exact:
        legacy_product = db.query(Product).filter(Product.id == legacy_exact.product_id).first()
        if legacy_product and normalize_sale_mode(legacy_product.sale_mode) == normalize_sale_mode(sale_mode):
            return MatchResult(product_id=legacy_exact.product_id, score=1.0)

    aliases = (
        db.query(ProductAlias)
        .join(Product, Product.id == ProductAlias.product_id)
        .filter(Product.sale_mode == normalize_sale_mode(sale_mode))
        .all()
    )
    best_score = 0.0
    best_product_id: int | None = None
    target_trigrams = _trigrams(normalized)

    for alias in aliases:
        alias_text = alias.normalized_alias
        if "::" in alias_text:
            alias_text = alias_text.split("::", 1)[1]
        score = _trigram_similarity_sets(target_trigrams, _trigrams(alias_text))
        if score > best_score:
            best_score = score
            best_product_id = alias.product_id

    if best_product_id is not None and best_score >= threshold:
        return MatchResult(product_id=best_product_id, score=best_score)

    return MatchResult(product_id=None, score=best_score)


def create_alias_if_missing(db: Session, alias_text: str, product_id: int, *, sale_mode: str = SALE_MODE_UNKNOWN) -> None:
    normalized = normalize_product_text(alias_text)
    if not normalized:
        return
    scoped_key = _scoped_alias_key(normalized, sale_mode)

    for pending in db.new:
        if isinstance(pending, ProductAlias) and pending.normalized_alias == scoped_key:
            return

    exists = db.query(ProductAlias.id).filter(ProductAlias.normalized_alias == scoped_key).first()
    if exists:
        return

    db.add(
        ProductAlias(
            alias_text=alias_text[:255],
            normalized_alias=scoped_key[:255],
            product_id=product_id,
        )
    )


def find_or_create_product_for_desc(
    db: Session,
    raw_desc: str,
    *,
    threshold: float = DEFAULT_MATCH_THRESHOLD,
    auto_create: bool = True,
    sale_mode: str = SALE_MODE_UNKNOWN,
) -> MatchResult:
    normalized_mode = normalize_sale_mode(sale_mode)
    match = find_product_match(db, raw_desc, threshold=threshold, sale_mode=normalized_mode)
    if match.product_id is not None or not auto_create:
        return match

    normalized = normalize_product_text(raw_desc)
    if not normalized:
        return MatchResult(product_id=None, score=0.0)

    for pending in db.new:
        if (
            isinstance(pending, Product)
            and normalize_product_text(pending.name) == normalized
            and normalize_sale_mode(pending.sale_mode) == normalized_mode
        ):
            if pending.id is None:
                db.flush()
            create_alias_if_missing(db, raw_desc, pending.id, sale_mode=normalized_mode)
            return MatchResult(product_id=pending.id, score=1.0)

    # Reuse product if same normalized text already exists as product name.
    for product in db.query(Product).all():
        if normalize_product_text(product.name) == normalized and normalize_sale_mode(product.sale_mode) == normalized_mode:
            create_alias_if_missing(db, raw_desc, product.id, sale_mode=normalized_mode)
            return MatchResult(product_id=product.id, score=1.0)

    suggestion = suggest_category_assignment(db, normalized)
    product = Product(
        name=_title_name(normalized),
        sale_mode=normalized_mode,
        category_id=suggestion.category_id if suggestion.confidence > 0.6 else None,
        subcategory_id=suggestion.subcategory_id if suggestion.confidence > 0.6 else None,
    )
    db.add(product)
    db.flush()
    create_alias_if_missing(db, raw_desc, product.id, sale_mode=normalized_mode)
    return MatchResult(product_id=product.id, score=1.0)


def _title_name(normalized: str) -> str:
    return " ".join(token.capitalize() for token in normalized.split())[:255]


def _trigrams(text: str) -> set[str]:
    padded = f"  {text} "
    if len(padded) < 3:
        return {padded}
    return {padded[i : i + 3] for i in range(len(padded) - 2)}


def _trigram_similarity_sets(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0
    inter = len(a.intersection(b))
    return (2.0 * inter) / (len(a) + len(b))
