from __future__ import annotations

from datetime import datetime

from sqlalchemy import text
from sqlalchemy.orm import Session

from .database import Base, engine
from .models import Product
from .products.categorization import suggest_category_assignment
from .services.patterns_seed_file import load_patterns_seed

INITIAL_CATEGORY_SEED: dict[str, dict[str, object]] = {
    "Fruta y verdura": {"icon": "apple", "subcategories": ["fruta", "verdura", "ensaladas"]},
    "Carne y pescado": {"icon": "fish", "subcategories": ["pollo", "cerdo", "ternera", "carne", "fiambre", "pescado", "procesados"]},
    "Lácteos y huevos": {"icon": "milk", "subcategories": ["leche", "yogur", "queso", "huevos"]},
    "Pan y cereales": {"icon": "wheat", "subcategories": ["pan", "pasta", "arroz", "cereales", "integral"]},
    "Snacks y dulces": {"icon": "cookie", "subcategories": ["chocolate", "galletas", "snacks salados"]},
    "Bebidas": {"icon": "cup-soda", "subcategories": ["agua", "refrescos", "zumos", "alcohol", "cafe"]},
    "Comida preparada": {"icon": "utensils", "subcategories": ["platos preparados"]},
    "Limpieza y hogar": {"icon": "spray", "subcategories": ["detergente", "papel", "limpieza cocina", "limpieza baño"]},
    "Higiene personal": {"icon": "shield", "subcategories": ["cuidado corporal", "cuidado dental"]},
    "Despensa básica": {"icon": "package", "subcategories": ["aceite", "salsas", "conservas", "legumbres"]},
    "Congelados": {"icon": "snowflake", "subcategories": ["verduras congeladas", "platos congelados"]},
    "Otros": {"icon": "boxes", "subcategories": ["otros"]},
}


def initialize_database() -> None:
    Base.metadata.create_all(bind=engine)
    _ensure_receipts_file_hash()
    _ensure_receipt_items_match_columns()
    _ensure_product_category_columns()
    _ensure_product_sale_mode_column()
    _seed_initial_categories()
    _seed_initial_store_patterns()


def reset_category_catalog() -> dict[str, int]:
    with Session(engine) as session:
        categories_before = int(session.execute(text("SELECT COUNT(*) FROM categories")).scalar() or 0)
        subcategories_before = int(session.execute(text("SELECT COUNT(*) FROM subcategories")).scalar() or 0)
        products_reset = session.execute(
            text(
                "UPDATE products SET category_id = NULL, subcategory_id = NULL "
                "WHERE category_id IS NOT NULL OR subcategory_id IS NOT NULL"
            )
        ).rowcount
        session.execute(text("DELETE FROM subcategories"))
        session.execute(text("DELETE FROM categories"))
        session.commit()

    _seed_initial_categories()

    with Session(engine) as session:
        total_products = int(session.execute(text("SELECT COUNT(*) FROM products")).scalar() or 0)
        recategorized = 0
        for product in session.query(Product).all():
            suggestion = suggest_category_assignment(session, product.name)
            if suggestion.confidence > 0.6 and suggestion.category_id is not None:
                product.category_id = suggestion.category_id
                product.subcategory_id = suggestion.subcategory_id
                recategorized += 1
        session.commit()

        categories_after = int(session.execute(text("SELECT COUNT(*) FROM categories")).scalar() or 0)
        subcategories_after = int(session.execute(text("SELECT COUNT(*) FROM subcategories")).scalar() or 0)
        remaining_uncategorized = int(
            session.execute(text("SELECT COUNT(*) FROM products WHERE category_id IS NULL")).scalar() or 0
        )

    return {
        "categories_before": categories_before,
        "subcategories_before": subcategories_before,
        "products_reset": int(products_reset or 0),
        "categories_after": categories_after,
        "subcategories_after": subcategories_after,
        "products_total": total_products,
        "products_recategorized": recategorized,
        "products_uncategorized_after": remaining_uncategorized,
    }


def _ensure_receipts_file_hash() -> None:
    with engine.begin() as conn:
        columns = conn.execute(text("PRAGMA table_info(receipts)")).fetchall()
        column_names = {row[1] for row in columns}
        if "file_hash" not in column_names:
            conn.execute(text("ALTER TABLE receipts ADD COLUMN file_hash VARCHAR(64)"))
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_receipts_file_hash ON receipts (file_hash)"))


def _ensure_receipt_items_match_columns() -> None:
    with engine.begin() as conn:
        columns = conn.execute(text("PRAGMA table_info(receipt_items)")).fetchall()
        column_names = {row[1] for row in columns}
        if "match_score" not in column_names:
            conn.execute(text("ALTER TABLE receipt_items ADD COLUMN match_score FLOAT"))
        if "match_threshold" not in column_names:
            conn.execute(text("ALTER TABLE receipt_items ADD COLUMN match_threshold FLOAT"))


def _ensure_product_category_columns() -> None:
    with engine.begin() as conn:
        columns = conn.execute(text("PRAGMA table_info(products)")).fetchall()
        column_names = {row[1] for row in columns}
        if "category_id" not in column_names:
            conn.execute(text("ALTER TABLE products ADD COLUMN category_id INTEGER"))
        if "subcategory_id" not in column_names:
            conn.execute(text("ALTER TABLE products ADD COLUMN subcategory_id INTEGER"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_products_category_id ON products (category_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_products_subcategory_id ON products (subcategory_id)"))


def _ensure_product_sale_mode_column() -> None:
    with engine.begin() as conn:
        columns = conn.execute(text("PRAGMA table_info(products)")).fetchall()
        column_names = {row[1] for row in columns}
        if "sale_mode" not in column_names:
            conn.execute(text("ALTER TABLE products ADD COLUMN sale_mode VARCHAR(16) DEFAULT 'UNKNOWN'"))
        conn.execute(text("UPDATE products SET sale_mode = 'UNKNOWN' WHERE sale_mode IS NULL OR trim(sale_mode) = ''"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_products_sale_mode ON products (sale_mode)"))


def _seed_initial_categories() -> None:
    with Session(engine) as session:
        category_map: dict[str, int] = {}
        for category_name, payload in INITIAL_CATEGORY_SEED.items():
            existing = session.execute(
                text("SELECT id FROM categories WHERE name = :name LIMIT 1"),
                {"name": category_name},
            ).first()
            if existing:
                category_id = int(existing[0])
            else:
                inserted = session.execute(
                    text("INSERT INTO categories (name, icon, created_at) VALUES (:name, :icon, :created_at)"),
                    {
                        "name": category_name,
                        "icon": payload.get("icon"),
                        "created_at": datetime.utcnow().isoformat(sep=" "),
                    },
                )
                category_id = int(inserted.lastrowid)
            category_map[category_name] = category_id

        for category_name, payload in INITIAL_CATEGORY_SEED.items():
            category_id = category_map[category_name]
            subcategories = payload.get("subcategories", [])
            for sub_name in subcategories:
                exists = session.execute(
                    text(
                        "SELECT id FROM subcategories "
                        "WHERE category_id = :category_id AND lower(name) = lower(:name) LIMIT 1"
                    ),
                    {"category_id": category_id, "name": sub_name},
                ).first()
                if exists:
                    continue
                session.execute(
                    text(
                        "INSERT INTO subcategories (name, category_id, created_at) "
                        "VALUES (:name, :category_id, :created_at)"
                    ),
                    {
                        "name": sub_name,
                        "category_id": category_id,
                        "created_at": datetime.utcnow().isoformat(sep=" "),
                    },
                )

        session.commit()


def _seed_initial_store_patterns() -> None:
    patterns = load_patterns_seed()
    if not patterns:
        return

    with Session(engine) as session:
        for pattern in patterns:
            store_name = str(pattern.get("store_name") or "").strip()
            if not store_name:
                continue
            start_marker = pattern.get("start_marker")
            end_marker = pattern.get("end_marker")

            existing = session.execute(
                text("SELECT id FROM store_patterns WHERE lower(store_name) = lower(:name) LIMIT 1"),
                {"name": store_name},
            ).first()

            if existing:
                session.execute(
                    text(
                        "UPDATE store_patterns "
                        "SET start_marker = :start_marker, end_marker = :end_marker, updated_at = :updated_at "
                        "WHERE id = :id"
                    ),
                    {
                        "id": int(existing[0]),
                        "start_marker": start_marker,
                        "end_marker": end_marker,
                        "updated_at": datetime.utcnow().isoformat(sep=" "),
                    },
                )
            else:
                now = datetime.utcnow().isoformat(sep=" ")
                session.execute(
                    text(
                        "INSERT INTO store_patterns "
                        "(store_name, start_marker, end_marker, created_at, updated_at) "
                        "VALUES (:store_name, :start_marker, :end_marker, :created_at, :updated_at)"
                    ),
                    {
                        "store_name": store_name,
                        "start_marker": start_marker,
                        "end_marker": end_marker,
                        "created_at": now,
                        "updated_at": now,
                    },
                )

        session.commit()
