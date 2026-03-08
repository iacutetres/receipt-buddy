from app.pricing.unit_parser import compute_unit_price_norm, extract_unit_info


def test_extract_weight_grams():
    info = extract_unit_info("Pasta 500G 1,25")
    assert info is not None
    assert info.unit_kind == "WEIGHT"
    assert info.unit_amount_base == 500


def test_extract_volume_liters():
    info = extract_unit_info("Agua 1,5L")
    assert info is not None
    assert info.unit_kind == "VOLUME"
    assert info.unit_amount_base == 1500


def test_extract_pack_pattern():
    info = extract_unit_info("Yogur 4x125G")
    assert info is not None
    assert info.unit_kind == "WEIGHT"
    assert info.unit_amount_base == 500


def test_extract_variable_weight():
    info = extract_unit_info("MANZANA 0,850 kg 1,99/kg 1,69")
    assert info is not None
    assert info.unit_kind == "WEIGHT"
    assert info.unit_amount_base == 850


def test_extract_count_units():
    info = extract_unit_info("Huevos 12UD")
    assert info is not None
    assert info.unit_kind == "COUNT"
    assert info.unit_amount_base == 12


def test_compute_unit_price_norm_weight():
    info = extract_unit_info("Pasta 500G")
    price = compute_unit_price_norm(1.25, info)
    assert price == 2.5
