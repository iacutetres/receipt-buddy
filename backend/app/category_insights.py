from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Literal

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from .models import Category, Product, Receipt, ReceiptItem

InsightSeverity = Literal["info", "success", "warning", "critical"]


@dataclass(slots=True)
class CategoryMonthlySpend:
    month: str
    category_id: int
    category_name: str
    spend: float


@dataclass(slots=True)
class CategorySummary:
    category_id: int
    category_name: str
    month_spend: float
    total_spend: float
    frequency: float
    variation_pct: float | None
    sparkline: list[float]


@dataclass(slots=True)
class CategoryInsight:
    type: str
    category_id: int | None
    category_name: str | None
    metric: str
    change: float | None
    description: str
    severity: InsightSeverity


def get_category_monthly_spending(db: Session) -> list[CategoryMonthlySpend]:
    rows = (
        db.query(
            func.strftime("%Y-%m", Receipt.date).label("month"),
            Category.id.label("category_id"),
            Category.name.label("category_name"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("spend"),
        )
        .join(Receipt, Receipt.id == ReceiptItem.receipt_id)
        .join(Product, Product.id == ReceiptItem.product_id)
        .join(Category, Category.id == Product.category_id)
        .filter(Receipt.date.is_not(None))
        .group_by("month", Category.id, Category.name)
        .order_by("month", Category.name)
        .all()
    )
    output: list[CategoryMonthlySpend] = []
    for row in rows:
        if row.month is None:
            continue
        output.append(
            CategoryMonthlySpend(
                month=str(row.month),
                category_id=int(row.category_id),
                category_name=str(row.category_name),
                spend=float(row.spend or 0.0),
            )
        )
    return output


def get_category_summaries(db: Session) -> list[CategorySummary]:
    monthly_rows = get_category_monthly_spending(db)
    if not monthly_rows:
        return []

    month_keys = sorted({row.month for row in monthly_rows})
    latest_month = month_keys[-1]
    prev_month = month_keys[-2] if len(month_keys) > 1 else None
    spark_months = month_keys[-8:]

    # Total spend + frequency by category.
    totals_rows = (
        db.query(
            Category.id.label("category_id"),
            Category.name.label("category_name"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("total_spend"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("frequency"),
        )
        .join(Product, Product.category_id == Category.id)
        .join(ReceiptItem, ReceiptItem.product_id == Product.id)
        .group_by(Category.id, Category.name)
        .order_by(func.sum(func.coalesce(ReceiptItem.amount, 0.0)).desc())
        .all()
    )

    monthly_map: dict[tuple[int, str], float] = {(r.category_id, r.month): r.spend for r in monthly_rows}
    summaries: list[CategorySummary] = []
    for row in totals_rows:
        category_id = int(row.category_id)
        latest_spend = float(monthly_map.get((category_id, latest_month), 0.0))
        prev_spend = float(monthly_map.get((category_id, prev_month), 0.0)) if prev_month else 0.0
        variation_pct: float | None
        if prev_month is None:
            variation_pct = None
        elif prev_spend <= 0:
            variation_pct = 100.0 if latest_spend > 0 else 0.0
        else:
            variation_pct = ((latest_spend - prev_spend) / prev_spend) * 100.0

        sparkline = [float(monthly_map.get((category_id, m), 0.0)) for m in spark_months]
        summaries.append(
            CategorySummary(
                category_id=category_id,
                category_name=str(row.category_name),
                month_spend=latest_spend,
                total_spend=float(row.total_spend or 0.0),
                frequency=float(row.frequency or 0.0),
                variation_pct=variation_pct,
                sparkline=sparkline,
            )
        )
    return summaries


def generate_category_insights(db: Session) -> list[CategoryInsight]:
    summaries = get_category_summaries(db)
    if not summaries:
        return []

    insights: list[CategoryInsight] = []

    top_month = max(summaries, key=lambda s: s.month_spend)
    insights.append(
        CategoryInsight(
            type="top_spending_month",
            category_id=top_month.category_id,
            category_name=top_month.category_name,
            metric=f"{top_month.month_spend:.2f} €",
            change=None,
            description=f"{top_month.category_name} lidera gasto en el mes actual.",
            severity="warning" if top_month.month_spend > 0 else "info",
        )
    )

    with_variation = [s for s in summaries if s.variation_pct is not None]
    if with_variation:
        biggest_up = max(with_variation, key=lambda s: float(s.variation_pct or 0.0))
        insights.append(
            CategoryInsight(
                type="biggest_increase",
                category_id=biggest_up.category_id,
                category_name=biggest_up.category_name,
                metric=f"+{(biggest_up.variation_pct or 0.0):.1f}%",
                change=biggest_up.variation_pct,
                description=f"Subida destacada en {biggest_up.category_name} frente al mes anterior.",
                severity="critical" if (biggest_up.variation_pct or 0.0) >= 12 else "warning",
            )
        )

        biggest_down = min(with_variation, key=lambda s: float(s.variation_pct or 0.0))
        insights.append(
            CategoryInsight(
                type="biggest_decrease",
                category_id=biggest_down.category_id,
                category_name=biggest_down.category_name,
                metric=f"{(biggest_down.variation_pct or 0.0):.1f}%",
                change=biggest_down.variation_pct,
                description=f"Bajada más marcada en {biggest_down.category_name}.",
                severity="success" if (biggest_down.variation_pct or 0.0) <= -8 else "info",
            )
        )

    most_freq = max(summaries, key=lambda s: s.frequency)
    insights.append(
        CategoryInsight(
            type="most_frequent",
            category_id=most_freq.category_id,
            category_name=most_freq.category_name,
            metric=f"{int(round(most_freq.frequency))} compras",
            change=None,
            description=f"{most_freq.category_name} es la categoría con mayor frecuencia.",
            severity="info",
        )
    )

    healthy_labels = {
        "fruta y verdura",
        "carne y pescado",
        "lácteos y huevos",
        "pan y cereales",
        "despensa básica",
    }
    capricho_labels = {"snacks y dulces", "bebidas", "comida preparada"}
    healthy_total = sum(s.total_spend for s in summaries if s.category_name.lower() in healthy_labels)
    capricho_total = sum(s.total_spend for s in summaries if s.category_name.lower() in capricho_labels)
    total = max(healthy_total + capricho_total, 1e-9)
    healthy_pct = (healthy_total / total) * 100.0
    capricho_pct = (capricho_total / total) * 100.0
    insights.append(
        CategoryInsight(
            type="healthy_vs_capricho",
            category_id=None,
            category_name=None,
            metric=f"{healthy_pct:.1f}% / {capricho_pct:.1f}%",
            change=healthy_pct - capricho_pct,
            description="Distribución de gasto saludable vs capricho.",
            severity="success" if healthy_pct >= capricho_pct else "warning",
        )
    )

    dominant = max(summaries, key=lambda s: s.total_spend)
    insights.append(
        CategoryInsight(
            type="dominant_historical",
            category_id=dominant.category_id,
            category_name=dominant.category_name,
            metric=f"{dominant.total_spend:.2f} €",
            change=None,
            description=f"{dominant.category_name} domina el histórico acumulado.",
            severity="info",
        )
    )

    return insights

