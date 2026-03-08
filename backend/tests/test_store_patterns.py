from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.database import Base
from app.models import StorePattern
from app.services.store_patterns import parse_receipt_with_store_pattern, resolve_store_pattern


def _build_session() -> Session:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    maker = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    return maker()


def test_resolve_store_pattern_prefers_text_match_over_hint():
    db = _build_session()
    try:
        db.add(StorePattern(store_name="Mercadona", start_marker="Descripción P. Unit Importe", end_marker="TOTAL (€)"))
        db.add(StorePattern(store_name="Lidl", start_marker="EUR", end_marker="TOTAL"))
        db.commit()

        text = "LIDL SUPERMERCADOS S.A.U.\nC/Sueca s/n\nTOTAL 37,87"
        resolved = resolve_store_pattern(db, text=text, store_name_hint="Mercadona", parsed_store_name=None)

        assert resolved is not None
        assert resolved.store_name == "Lidl"
    finally:
        db.close()


def test_parse_with_saved_pattern_overrides_noisy_store_header():
    db = _build_session()
    try:
        db.add(StorePattern(store_name="Lidl", start_marker="EUR", end_marker="TOTAL"))
        db.commit()

        text = """
        L9DK
        EUR
        TOMATE TRITURADO 0,51x 3
        1,53 B
        TOTAL 1,53
        """
        parsed = parse_receipt_with_store_pattern(db, text)

        assert parsed.store_name == "Lidl"
    finally:
        db.close()
