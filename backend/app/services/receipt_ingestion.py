from __future__ import annotations

from sqlalchemy.orm import Session

from ..models import Receipt, ReceiptItem, ReceiptLine
from ..parsing.receipt_parser import ParsedReceipt
from ..pricing.unit_parser import compute_unit_price_norm, extract_unit_info
from .product_matching import DEFAULT_MATCH_THRESHOLD, find_or_create_product_for_desc, infer_sale_mode


def persist_parsed_receipt(
    db: Session,
    *,
    filename: str,
    file_hash: str,
    ocr_text: str,
    parsed: ParsedReceipt,
    fuzzy_threshold: float = DEFAULT_MATCH_THRESHOLD,
) -> Receipt:
    receipt = Receipt(
        store=parsed.store_name,
        date=parsed.purchase_date,
        total=parsed.total_amount,
        currency=parsed.currency,
        ocr_text=ocr_text,
        filename=filename,
        file_hash=file_hash,
    )
    db.add(receipt)
    db.flush()

    for item in parsed.receipt_items:
        db.add(ReceiptLine(receipt_id=receipt.id, line_text=item.raw_line))

        unit_info = extract_unit_info(item.raw_line or item.description or "")
        unit_price_norm = compute_unit_price_norm(item.amount, unit_info)

        raw_desc = item.description or item.raw_line
        product_id = None
        match_score = None
        match_threshold = None
        if raw_desc and not item.is_adjustment:
            sale_mode = infer_sale_mode(unit=item.unit, quantity=item.quantity)
            match = find_or_create_product_for_desc(
                db,
                raw_desc,
                threshold=fuzzy_threshold,
                auto_create=True,
                sale_mode=sale_mode,
            )
            product_id = match.product_id
            match_score = match.score
            match_threshold = fuzzy_threshold

        db.add(
            ReceiptItem(
                receipt_id=receipt.id,
                raw_line=item.raw_line,
                raw_desc=raw_desc,
                description=item.description,
                quantity=item.quantity,
                unit=item.unit,
                amount=item.amount,
                unit_price=item.unit_price,
                is_adjustment=item.is_adjustment,
                product_id=product_id,
                match_score=match_score,
                match_threshold=match_threshold,
                unit_kind=unit_info.unit_kind if unit_info else None,
                unit_amount_base=unit_info.unit_amount_base if unit_info else None,
                unit_price_norm=unit_price_norm,
            )
        )

    return receipt
