from ..parsing.receipt_parser import ParsedReceipt, parse_receipt_text as parse_receipt_text_v2


def parse_receipt_text(ocr_text: str) -> dict:
    parsed: ParsedReceipt = parse_receipt_text_v2(ocr_text)
    return {
        "store": parsed.store_name,
        "date": parsed.purchase_date,
        "total": parsed.total_amount,
        "currency": parsed.currency,
        "lines": [item.raw_line for item in parsed.receipt_items],
        "items": parsed.receipt_items,
    }
