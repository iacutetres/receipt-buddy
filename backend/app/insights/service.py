from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from enum import StrEnum
from itertools import combinations
from math import sqrt

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from ..models import Product, Receipt, ReceiptItem


class InsightType(StrEnum):
    SPENDING = "spending"
    PRICE = "price"
    HABIT = "habit"
    SMART = "smart"


class InsightSeverity(StrEnum):
    INFO = "info"
    SUCCESS = "success"
    WARNING = "warning"
    DANGER = "danger"


@dataclass(slots=True)
class Insight:
    type: InsightType
    title: str
    description: str
    metric: str
    entity_id: int | None = None
    severity: InsightSeverity = InsightSeverity.INFO


def generate_insights(db: Session) -> list[Insight]:
    insights: list[Insight] = []

    monthly_rows = _monthly_totals(db)
    insights.extend(_spending_insights(monthly_rows))

    product_price_rows = _product_ticket_unit_prices(db)
    insights.extend(_price_insights(product_price_rows))

    insights.extend(_habit_insights(db))
    insights.extend(_smart_insights(db, monthly_rows, product_price_rows))

    return insights


def _spending_insights(monthly_rows: list[tuple[str, float]]) -> list[Insight]:
    if not monthly_rows:
        return []

    insights: list[Insight] = []
    monthly_rows = sorted(monthly_rows, key=lambda row: row[0])
    latest_six = monthly_rows[-6:]
    latest_month, latest_total = latest_six[-1]
    prev_values = [value for month, value in latest_six[:-1] if month != latest_month]
    if prev_values:
        avg_prev = sum(prev_values) / len(prev_values)
        pct = ((latest_total - avg_prev) / avg_prev) * 100 if avg_prev > 0 else 0.0
        insights.append(
            Insight(
                type=InsightType.SPENDING,
                title="Gasto mes vs media 6 meses",
                description=f"{latest_month} frente a media de meses previos",
                metric=f"{pct:+.1f}%",
                severity=InsightSeverity.WARNING if pct > 10 else InsightSeverity.SUCCESS if pct < -5 else InsightSeverity.INFO,
            )
        )

    most_expensive_month, most_expensive_total = max(monthly_rows, key=lambda row: row[1])
    insights.append(
        Insight(
            type=InsightType.SPENDING,
            title="Mes más caro",
            description=f"Pico de gasto registrado en {most_expensive_month}",
            metric=f"{most_expensive_total:.2f} €",
            severity=InsightSeverity.INFO,
        )
    )

    if len(latest_six) >= 2:
        prev_month, prev_total = latest_six[-2]
        variation = ((latest_total - prev_total) / prev_total) * 100 if prev_total > 0 else 0.0
        insights.append(
            Insight(
                type=InsightType.SPENDING,
                title="Variación mensual",
                description=f"{latest_month} vs {prev_month}",
                metric=f"{variation:+.1f}%",
                severity=InsightSeverity.WARNING if variation > 8 else InsightSeverity.SUCCESS if variation < -8 else InsightSeverity.INFO,
            )
        )

    return insights


def _price_insights(product_price_rows: dict[int, list[tuple[date, float, str]]]) -> list[Insight]:
    trends: list[tuple[int, float, int]] = []
    for product_id, rows in product_price_rows.items():
        if len(rows) < 2:
            continue
        ordered = sorted(rows, key=lambda row: row[0])
        first = ordered[0][1]
        last = ordered[-1][1]
        if first <= 0:
            continue
        change_pct = ((last - first) / first) * 100
        trends.append((product_id, change_pct, len(rows)))

    if not trends:
        return []

    insights: list[Insight] = []
    rising = sorted([item for item in trends if item[1] >= 3], key=lambda item: item[1], reverse=True)
    drops = sorted([item for item in trends if item[1] <= -3], key=lambda item: item[1])
    stable = sorted([item for item in trends if abs(item[1]) <= 1.5 and item[2] >= 4], key=lambda item: item[2], reverse=True)

    if rising:
        product_id, change_pct, points = rising[0]
        insights.append(
            Insight(
                type=InsightType.PRICE,
                title="Top price increases",
                description=f"Mayor subida detectada con {points} observaciones",
                metric=f"+{change_pct:.1f}%",
                entity_id=product_id,
                severity=InsightSeverity.DANGER,
            )
        )

    if drops:
        product_id, change_pct, points = drops[0]
        insights.append(
            Insight(
                type=InsightType.PRICE,
                title="Top price drops",
                description=f"Mayor bajada detectada con {points} observaciones",
                metric=f"{change_pct:.1f}%",
                entity_id=product_id,
                severity=InsightSeverity.SUCCESS,
            )
        )

    if stable:
        product_id, change_pct, points = stable[0]
        insights.append(
            Insight(
                type=InsightType.PRICE,
                title="Productos estables",
                description=f"Variación acotada y frecuencia alta ({points} compras)",
                metric=f"{change_pct:+.1f}%",
                entity_id=product_id,
                severity=InsightSeverity.INFO,
            )
        )

    return insights


def _habit_insights(db: Session) -> list[Insight]:
    insights: list[Insight] = []

    top_frequency_row = (
        db.query(
            ReceiptItem.product_id.label("product_id"),
            func.count(func.distinct(ReceiptItem.receipt_id)).label("receipt_count"),
        )
        .filter(
            ReceiptItem.product_id.is_not(None),
            ReceiptItem.is_adjustment.is_(False),
        )
        .group_by(ReceiptItem.product_id)
        .order_by(func.count(func.distinct(ReceiptItem.receipt_id)).desc())
        .first()
    )
    if top_frequency_row and top_frequency_row.product_id is not None:
        insights.append(
            Insight(
                type=InsightType.HABIT,
                title="Top productos por frecuencia",
                description="Producto con más tickets donde aparece",
                metric=str(int(top_frequency_row.receipt_count or 0)),
                entity_id=int(top_frequency_row.product_id),
                severity=InsightSeverity.INFO,
            )
        )

    new_cutoff = datetime.utcnow() - timedelta(days=45)
    new_products_count = db.query(Product.id).filter(Product.created_at >= new_cutoff).count()
    insights.append(
        Insight(
            type=InsightType.HABIT,
            title="Productos nuevos",
            description="Altas en los últimos 45 días",
            metric=str(int(new_products_count)),
            severity=InsightSeverity.SUCCESS if new_products_count > 0 else InsightSeverity.INFO,
        )
    )

    repeated_store_row = (
        db.query(func.coalesce(Receipt.store, "N/D").label("store"), func.count(Receipt.id).label("cnt"))
        .group_by("store")
        .order_by(func.count(Receipt.id).desc())
        .first()
    )
    total_receipts = db.query(Receipt.id).count()
    if repeated_store_row and total_receipts > 0:
        share = (float(repeated_store_row.cnt) / float(total_receipts)) * 100
        insights.append(
            Insight(
                type=InsightType.HABIT,
                title="Compras repetidas",
                description=f"Concentración de compras en {repeated_store_row.store}",
                metric=f"{share:.0f}%",
                severity=InsightSeverity.WARNING if share >= 60 else InsightSeverity.INFO,
            )
        )

    return insights


def _smart_insights(
    db: Session,
    monthly_rows: list[tuple[str, float]],
    product_price_rows: dict[int, list[tuple[date, float, str]]],
) -> list[Insight]:
    insights: list[Insight] = []

    all_prices = [price for rows in product_price_rows.values() for _, price, _ in rows]
    if len(all_prices) >= 5:
        mean = sum(all_prices) / len(all_prices)
        variance = sum((value - mean) ** 2 for value in all_prices) / len(all_prices)
        std = sqrt(variance)
        threshold = mean + 2 * std
        anomalies = sum(1 for value in all_prices if value > threshold)
        insights.append(
            Insight(
                type=InsightType.SMART,
                title="Anomalías (precio > desviación)",
                description="Precios unitarios por encima del rango normal",
                metric=str(anomalies),
                severity=InsightSeverity.WARNING if anomalies > 0 else InsightSeverity.INFO,
            )
        )

    monthly_sorted = sorted(monthly_rows, key=lambda row: row[0])[-6:]
    if len(monthly_sorted) >= 4:
        midpoint = len(monthly_sorted) // 2
        first_half = [total for _, total in monthly_sorted[:midpoint]]
        second_half = [total for _, total in monthly_sorted[midpoint:]]
        avg_a = sum(first_half) / len(first_half) if first_half else 0.0
        avg_b = sum(second_half) / len(second_half) if second_half else 0.0
        inflation = ((avg_b - avg_a) / avg_a) * 100 if avg_a > 0 else 0.0
        insights.append(
            Insight(
                type=InsightType.SMART,
                title="Inflación personal",
                description="Evolución de media de precio de cesta mensual",
                metric=f"{inflation:+.1f}%",
                severity=InsightSeverity.DANGER if inflation > 8 else InsightSeverity.SUCCESS if inflation < 0 else InsightSeverity.INFO,
            )
        )

    pair, pair_count = _top_product_cooccurrence(db)
    if pair is not None:
        a_id, b_id = pair
        names = dict(db.query(Product.id, Product.name).filter(Product.id.in_([a_id, b_id])).all())
        label_a = names.get(a_id, f"#{a_id}")
        label_b = names.get(b_id, f"#{b_id}")
        insights.append(
            Insight(
                type=InsightType.SMART,
                title="Cesta típica",
                description=f"Par de productos más frecuente: {label_a} + {label_b}",
                metric=f"{pair_count} co-compras",
                entity_id=a_id,
                severity=InsightSeverity.INFO,
            )
        )

    return insights


def _monthly_totals(db: Session) -> list[tuple[str, float]]:
    rows = (
        db.query(
            func.strftime("%Y-%m", Receipt.date).label("month"),
            func.sum(func.coalesce(Receipt.total, 0.0)).label("total"),
        )
        .filter(Receipt.date.is_not(None), Receipt.total.is_not(None))
        .group_by("month")
        .order_by("month")
        .all()
    )
    return [(str(row.month), float(row.total or 0.0)) for row in rows if row.month]


def _product_ticket_unit_prices(db: Session) -> dict[int, list[tuple[date, float, str]]]:
    rows = (
        db.query(
            ReceiptItem.product_id.label("product_id"),
            Receipt.id.label("receipt_id"),
            Receipt.date.label("date"),
            func.coalesce(Receipt.store, "N/D").label("store"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("product_spend"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 0.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("total_quantity_non_weight"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", func.coalesce(ReceiptItem.unit_amount_base, 0)),
                    else_=0,
                )
            ).label("total_weight_base"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("item_count"),
        )
        .join(Receipt, Receipt.id == ReceiptItem.receipt_id)
        .filter(
            ReceiptItem.product_id.is_not(None),
            ReceiptItem.is_adjustment.is_(False),
            Receipt.date.is_not(None),
        )
        .group_by(ReceiptItem.product_id, Receipt.id)
        .order_by(ReceiptItem.product_id.asc(), Receipt.date.asc(), Receipt.id.asc())
        .all()
    )

    out: dict[int, list[tuple[date, float, str]]] = defaultdict(list)
    for row in rows:
        if row.product_id is None or row.date is None:
            continue
        unit_price = _compute_unit_price(
            product_spend=row.product_spend,
            total_weight_base=row.total_weight_base,
            total_quantity_non_weight=row.total_quantity_non_weight,
            item_count=row.item_count,
        )
        if unit_price is None:
            continue
        out[int(row.product_id)].append((row.date, unit_price, str(row.store)))
    return out


def _compute_unit_price(
    *,
    product_spend: float | None,
    total_weight_base: float | None,
    total_quantity_non_weight: float | None,
    item_count: float | None,
) -> float | None:
    if product_spend is None:
        return None
    if (total_weight_base or 0) > 0:
        return float(product_spend) / (float(total_weight_base) / 1000.0)
    if (total_quantity_non_weight or 0) > 0:
        return float(product_spend) / float(total_quantity_non_weight)
    if (item_count or 0) > 0:
        return float(product_spend) / float(item_count)
    return None


def _top_product_cooccurrence(db: Session) -> tuple[tuple[int, int] | None, int]:
    rows = (
        db.query(ReceiptItem.receipt_id, ReceiptItem.product_id)
        .filter(
            ReceiptItem.product_id.is_not(None),
            ReceiptItem.is_adjustment.is_(False),
        )
        .distinct()
        .all()
    )
    products_by_receipt: dict[int, set[int]] = defaultdict(set)
    for receipt_id, product_id in rows:
        if receipt_id is None or product_id is None:
            continue
        products_by_receipt[int(receipt_id)].add(int(product_id))

    pair_counts: dict[tuple[int, int], int] = defaultdict(int)
    for product_ids in products_by_receipt.values():
        if len(product_ids) < 2:
            continue
        for pair in combinations(sorted(product_ids), 2):
            pair_counts[pair] += 1

    if not pair_counts:
        return None, 0
    top_pair = max(pair_counts.items(), key=lambda item: item[1])
    return top_pair[0], top_pair[1]
