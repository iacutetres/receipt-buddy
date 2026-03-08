'use client';

import { useEffect, useMemo, useState } from 'react';

import { InsightFeed } from '../../components/insights/insight-feed';
import { getMonthlyTotals, getProductPriceHistory, getProducts, getReceipts } from '../../lib/api';
import { InsightType, type InsightItem } from '../../lib/insights';
import type { MonthlyTotal, Product, Receipt } from '../../lib/types';

type ProductTrend = {
  id: number;
  name: string;
  changePct: number;
  points: number;
};

export default function InsightsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [monthlyTotals, setMonthlyTotals] = useState<MonthlyTotal[]>([]);
  const [productTrends, setProductTrends] = useState<ProductTrend[]>([]);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setError(null);

        const [receiptsData, productsData, monthlyData] = await Promise.all([getReceipts(), getProducts(), getMonthlyTotals()]);
        setReceipts(receiptsData);
        setProducts(productsData);
        setMonthlyTotals(monthlyData);

        const productsBySpend = [...productsData].sort((a, b) => b.total_spend - a.total_spend).slice(0, 100);
        const trendEntries = await Promise.all(
          productsBySpend.map(async (product) => {
            try {
              const history = await getProductPriceHistory(product.id);
              const trend = getTrendFromHistory(history.map((point) => point.unit_price_norm));
              if (trend == null) return null;
              return {
                id: product.id,
                name: product.name,
                changePct: trend.changePct,
                points: history.length
              } satisfies ProductTrend;
            } catch {
              return null;
            }
          })
        );
        setProductTrends(trendEntries.filter((item): item is ProductTrend => item != null));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar insights');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  const insights = useMemo<InsightItem[]>(() => {
    if (receipts.length === 0 && products.length === 0 && monthlyTotals.length === 0) return [];

    const output: InsightItem[] = [];

    const monthlySorted = [...monthlyTotals].sort((a, b) => a.month.localeCompare(b.month));
    const latestMonth = monthlySorted.at(-1);
    const previousMonths = latestMonth ? monthlySorted.filter((m) => m.month !== latestMonth.month) : monthlySorted;
    const avgPreviousMonth = previousMonths.length > 0 ? previousMonths.reduce((sum, item) => sum + item.total, 0) / previousMonths.length : null;
    if (latestMonth && avgPreviousMonth != null) {
      const delta = latestMonth.total - avgPreviousMonth;
      const pct = avgPreviousMonth > 0 ? (delta / avgPreviousMonth) * 100 : 0;
      output.push({
        id: 'spending-month-vs-avg',
        type: InsightType.SPENDING,
        title: 'Gasto mes vs media',
        metric: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
        description: `${latestMonth.month}: ${formatMoney(latestMonth.total)} frente a media ${formatMoney(avgPreviousMonth)}.`,
        href: '/dashboard',
        severity: pct > 10 ? 'warning' : pct < -5 ? 'positive' : 'default'
      });
    }

    if (monthlySorted.length > 0) {
      const mostExpensiveMonth = [...monthlySorted].sort((a, b) => b.total - a.total)[0];
      output.push({
        id: 'spending-most-expensive',
        type: InsightType.SPENDING,
        title: 'Mes más caro',
        metric: mostExpensiveMonth.month,
        description: `Pico de gasto en ${mostExpensiveMonth.month} con ${formatMoney(mostExpensiveMonth.total)}.`,
        href: '/dashboard',
        severity: 'default'
      });
    }

    if (monthlySorted.length >= 3) {
      const first = monthlySorted[0].total;
      const last = monthlySorted[monthlySorted.length - 1].total;
      const trendPct = first > 0 ? ((last - first) / first) * 100 : 0;
      output.push({
        id: 'spending-trend',
        type: InsightType.SPENDING,
        title: 'Tendencia gasto',
        metric: `${trendPct >= 0 ? '+' : ''}${trendPct.toFixed(1)}%`,
        description: trendPct >= 0 ? 'El gasto mensual va en aumento.' : 'El gasto mensual va a la baja.',
        href: '/dashboard',
        severity: trendPct > 8 ? 'warning' : trendPct < -8 ? 'positive' : 'default'
      });
    }

    const risingProducts = [...productTrends].filter((p) => p.changePct >= 3).sort((a, b) => b.changePct - a.changePct);
    const droppingProducts = [...productTrends].filter((p) => p.changePct <= -3).sort((a, b) => a.changePct - b.changePct);
    const stableProducts = [...productTrends]
      .filter((p) => Math.abs(p.changePct) <= 1.5 && p.points >= 4)
      .sort((a, b) => b.points - a.points);

    if (risingProducts.length > 0) {
      const top = risingProducts[0];
      output.push({
        id: 'price-rising',
        type: InsightType.PRICE,
        title: 'Producto con mayor subida',
        metric: `+${top.changePct.toFixed(1)}%`,
        description: `${top.name} es el que más sube en histórico reciente.`,
        href: `/products/${top.id}`,
        severity: 'danger'
      });
    }

    if (droppingProducts.length > 0) {
      const top = droppingProducts[0];
      output.push({
        id: 'price-dropping',
        type: InsightType.PRICE,
        title: 'Producto que bajó',
        metric: `${top.changePct.toFixed(1)}%`,
        description: `${top.name} muestra una bajada de precio relevante.`,
        href: `/products/${top.id}`,
        severity: 'positive'
      });
    }

    if (stableProducts.length > 0) {
      const top = stableProducts[0];
      output.push({
        id: 'price-stable',
        type: InsightType.PRICE,
        title: 'Precio estable',
        metric: `${top.changePct >= 0 ? '+' : ''}${top.changePct.toFixed(1)}%`,
        description: `${top.name} mantiene variación de precio baja.`,
        href: `/products/${top.id}`,
        severity: 'default'
      });
    }

    if (products.length > 0) {
      const mostBought = [...products].sort((a, b) => b.items_count - a.items_count)[0];
      output.push({
        id: 'habit-most-bought',
        type: InsightType.HABIT,
        title: 'Producto más comprado',
        metric: mostBought.name,
        description: `${formatQuantity(mostBought.items_count)} compras registradas.`,
        href: `/products/${mostBought.id}`,
        severity: 'default'
      });
    }

    if (receipts.length > 0) {
      const storeCount = new Map<string, number>();
      receipts.forEach((receipt) => {
        const key = receipt.store ?? 'N/D';
        storeCount.set(key, (storeCount.get(key) ?? 0) + 1);
      });
      const topStore = [...storeCount.entries()].sort((a, b) => b[1] - a[1])[0];
      if (topStore) {
        const share = (topStore[1] / receipts.length) * 100;
        output.push({
          id: 'habit-repeated',
          type: InsightType.HABIT,
          title: 'Compras repetidas',
          metric: `${share.toFixed(0)}%`,
          description: `${topStore[1]} de ${receipts.length} tickets son de ${topStore[0]}.`,
          href: '/receipts',
          severity: share > 60 ? 'warning' : 'default'
        });
      }
    }

    const recentNewProducts = products.filter((p) => daysFrom(p.created_at) <= 45);
    output.push({
      id: 'habit-new-products',
      type: InsightType.HABIT,
      title: 'Productos nuevos',
      metric: String(recentNewProducts.length),
      description: recentNewProducts.length > 0 ? `Nuevos en 45 días: ${recentNewProducts.slice(0, 3).map((p) => p.name).join(', ')}` : 'Sin altas recientes.',
      href: '/products',
      severity: recentNewProducts.length > 0 ? 'positive' : 'default'
    });

    const totals = receipts.map((r) => r.total).filter((value): value is number => value != null);
    if (totals.length >= 5) {
      const mean = totals.reduce((sum, value) => sum + value, 0) / totals.length;
      const variance = totals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / totals.length;
      const std = Math.sqrt(variance);
      const outliers = totals.filter((value) => Math.abs(value - mean) > std * 2);
      output.push({
        id: 'smart-anomalies',
        type: InsightType.SMART,
        title: 'Anomalías',
        metric: String(outliers.length),
        description: outliers.length > 0 ? 'Hay tickets fuera de rango habitual de gasto.' : 'No se detectan anomalías fuertes.',
        href: '/receipts',
        severity: outliers.length > 0 ? 'warning' : 'default'
      });
    }

    if (monthlySorted.length >= 4) {
      const midpoint = Math.floor(monthlySorted.length / 2);
      const firstHalf = monthlySorted.slice(0, midpoint);
      const secondHalf = monthlySorted.slice(midpoint);
      const avgA = firstHalf.reduce((sum, item) => sum + item.total, 0) / Math.max(1, firstHalf.length);
      const avgB = secondHalf.reduce((sum, item) => sum + item.total, 0) / Math.max(1, secondHalf.length);
      const inflation = avgA > 0 ? ((avgB - avgA) / avgA) * 100 : 0;
      output.push({
        id: 'smart-personal-inflation',
        type: InsightType.SMART,
        title: 'Inflación personal',
        metric: `${inflation >= 0 ? '+' : ''}${inflation.toFixed(1)}%`,
        description: 'Comparación de gasto medio entre primera y segunda mitad del período.',
        href: '/dashboard',
        severity: inflation > 8 ? 'danger' : inflation < 0 ? 'positive' : 'default'
      });
    }

    if (totals.length > 0) {
      const typicalBasket = median(totals);
      output.push({
        id: 'smart-typical-basket',
        type: InsightType.SMART,
        title: 'Cesta típica',
        metric: formatMoney(typicalBasket),
        description: 'Valor mediano de ticket en tu histórico.',
        href: '/receipts',
        severity: 'default'
      });
    }

    return output;
  }, [receipts, products, monthlyTotals, productTrends]);

  return (
    <section className="space-y-4">
      <div className="card">
        <h2>Insights</h2>
        <p className="muted">Feed automático de señales de gasto, precio, hábitos y smart insights.</p>
      </div>

      {loading ? <p className="muted">Generando insights...</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {!loading && !error ? <InsightFeed insights={insights} /> : null}
    </section>
  );
}

function getTrendFromHistory(values: number[]): { changePct: number } | null {
  const distinct = values.filter((value, index, arr) => index === 0 || Math.abs(value - arr[index - 1]) > 0.0001);
  if (distinct.length < 2) return null;
  const first = distinct[0];
  const last = distinct[distinct.length - 1];
  if (first <= 0) return null;
  return { changePct: ((last - first) / first) * 100 };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) return (sorted[middle - 1] + sorted[middle]) / 2;
  return sorted[middle];
}

function formatMoney(value: number): string {
  return `${value.toFixed(2)} €`;
}

function formatQuantity(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1);
}

function daysFrom(dateInput: string): number {
  const now = new Date();
  const target = new Date(dateInput);
  return Math.max(0, Math.round((now.getTime() - target.getTime()) / 86400000));
}
