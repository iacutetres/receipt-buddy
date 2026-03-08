from app.parsing.receipt_parser import parse_receipt_text


def test_parse_receipt_core_fields_and_items():
    text = """
    MERCADONA S.A.
    02/02/2026 11:05
    2 x 1,35 TOMATE
    LECHE ENTERA 1L 1,25
    0,850 kg MANZANA 1,99/kg 1,69
    DTO FRUTA -0,30
    TOTAL 44,22 EUR
    """

    parsed = parse_receipt_text(text)

    assert parsed.store_name is not None
    assert parsed.purchase_date is not None
    assert parsed.currency == "EUR"
    assert parsed.total_amount == 44.22
    assert len(parsed.receipt_items) >= 4

    first = parsed.receipt_items[0]
    assert first.quantity == 2.0
    assert first.unit_price == 1.35
    assert first.amount == 2.70


def test_parse_adjustments_flagged():
    text = """
    TIENDA DEMO
    03/03/2026
    YOGUR NATURAL 1,20
    DESCUENTO CLUB -0,20
    A PAGAR 1,00
    """

    parsed = parse_receipt_text(text)
    adjustments = [it for it in parsed.receipt_items if it.is_adjustment]
    assert len(adjustments) == 1
    assert "descuento" in adjustments[0].raw_line.lower()


def test_parse_unstructured_line_still_kept():
    text = """
    SUPERMERCADO X
    01/01/2026
    LINEA RARA SIN PRECIO CLARO
    TOTAL 9,99
    """

    parsed = parse_receipt_text(text)
    assert any("LINEA RARA" in (it.description or "") for it in parsed.receipt_items)


def test_parse_mercadona_variable_weight_two_line_shape():
    text = """
    MERCADONA, S.A.
    06/01/2026 10:00
    Descripción P. Unit Importe
    1 PERA CONFERENCIA
    0,696 kg 2,45 €/kg 1,71
    TOTAL ( EUR ) 1,71
    """

    parsed = parse_receipt_text(text)
    pears = [it for it in parsed.receipt_items if (it.description or "").startswith("PERA CONFERENCIA")]

    assert len(pears) == 1
    pear = pears[0]
    assert pear.unit == "KG"
    assert pear.quantity == 0.696
    assert pear.unit_price == 2.45
    assert pear.amount == 1.71


def test_parse_removes_leading_ticket_qty_from_description():
    text = """
    MERCADONA, S.A.
    07/01/2026 12:00
    Descripción P. Unit Importe
    1 6 HUEVOS COCIDOS 2,20
    TOTAL ( EUR ) 2,20
    """

    parsed = parse_receipt_text(text)
    eggs = [it for it in parsed.receipt_items if (it.description or "").startswith("6 HUEVOS")]
    assert len(eggs) == 1
    assert eggs[0].description == "6 HUEVOS COCIDOS"
    assert eggs[0].quantity == 1.0
    assert eggs[0].unit_price == 2.2
    assert eggs[0].amount == 2.2


def test_parse_carrefour_items_without_explicit_items_block_header():
    text = """
    CARREFOUR
    04/01/2026
    PAnUELOS FACIALES 2,05
    ARROZ INFLADO CHOCO 2,05
    MAIZ MR CORN 115G 1,20
    PIPAS PIPONAZO 119G 1,72
    RED&WHITE HARIBO 11,65
    DATIL MEDJOUL 6,79
    ==========================
    SUBTOTAL 25,46
    """

    parsed = parse_receipt_text(text)

    assert len(parsed.receipt_items) >= 6
    assert any((it.description or "").startswith("PAnUELOS FACIALES") and it.amount == 2.05 for it in parsed.receipt_items)
    assert any((it.description or "").startswith("DATIL MEDJOUL") and it.amount == 6.79 for it in parsed.receipt_items)


def test_mercadona_oliva_line_not_ignored_by_iva_token():
    text = """
    MERCADONA, S.A.
    14/02/2026 19:48
    Descripción P. Unit Importe
    2 PAN ACEITE DE OLIVA 0,57 1,14
    TOTAL (€) 1,14
    """

    parsed = parse_receipt_text(text)
    assert any((it.description or "") == "PAN ACEITE DE OLIVA" for it in parsed.receipt_items)


def test_parse_lidl_ocr_split_lines_grouped_into_items():
    text = """
    L1DL SUPERMERCADOS S.A.U.
    25/02/2026
    TOMATE TRITURAO 0,51x 3
    1,53 B
    BOLSA PLASTICO
    0,15x 2
    0,30 C
    CALVO ATON CLARO
    3,50 B
    TOTAL 5,33
    """

    parsed = parse_receipt_text(text)
    items = parsed.receipt_items

    assert any((it.description or "").startswith("TOMATE TRITURAO") and it.amount == 1.53 for it in items)
    assert any((it.description or "").startswith("BOLSA PLASTICO") and it.amount == 0.30 for it in items)
    assert any((it.description or "").startswith("CALVO ATON CLARO") and it.amount == 3.50 for it in items)
    assert not any((it.description or "").strip() in {"1,53 B", "0,30 C", "3,50 B"} for it in items)
