'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { TrendChart, type TrendChartPoint } from '../../../components/charts/trend-chart';
import { getProductById, getProductPriceHistory, getProductReceipts, getProductStoreComparison } from '../../../lib/api';
import type { CompareStore, PriceHistoryPoint, Product, ProductReceipt } from '../../../lib/types';

type Insight = {
  title: string;
  description: string;
  tone: 'danger' | 'neutral' | 'info';
};

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const productId = Number(params.id);

  const [product, setProduct] = useState<Product | null>(null);
  const [receipts, setReceipts] = useState<ProductReceipt[]>([]);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryPoint[]>([]);
  const [storeComparison, setStoreComparison] = useState<CompareStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      if (!Number.isFinite(productId) || productId <= 0) {
        setError('ID de producto inválido');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);
        const [productData, receiptsData, historyData, comparisonData] = await Promise.all([
          getProductById(productId),
          getProductReceipts(productId),
          getProductPriceHistory(productId),
          getProductStoreComparison(productId, 12)
        ]);
        setProduct(productData);
        setReceipts(receiptsData);
        setPriceHistory(historyData);
        setStoreComparison(comparisonData);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el producto');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [productId]);

  const sortedReceipts = useMemo(() => {
    return [...receipts].sort((a, b) => {
      if (a.date && b.date) return b.date.localeCompare(a.date);
      if (a.date && !b.date) return -1;
      if (!a.date && b.date) return 1;
      return b.receipt_id - a.receipt_id;
    });
  }, [receipts]);

  const sortedHistory = useMemo(
    () => [...priceHistory].sort((a, b) => a.date.localeCompare(b.date)),
    [priceHistory]
  );

  const headerMetrics = useMemo(() => {
    const first = sortedHistory[0] ?? null;
    const last = sortedHistory[sortedHistory.length - 1] ?? null;
    const spanDays = first && last ? Math.max(1, daysBetween(first.date, last.date)) : 30;
    const frequencyPerMonth = sortedHistory.length > 0 ? sortedHistory.length / Math.max(1, spanDays / 30.44) : 0;
    const variationPct = first && last && first.unit_price_norm > 0 ? ((last.unit_price_norm - first.unit_price_norm) / first.unit_price_norm) * 100 : null;
    return {
      totalSpend: product?.total_spend ?? 0,
      frequencyPerMonth,
      lastPrice: last?.unit_price_norm ?? null,
      lastDate: last?.date ?? null,
      variationPct
    };
  }, [sortedHistory, product]);

  const insights = useMemo<Insight[]>(() => {
    const values = sortedHistory.map((point) => point.unit_price_norm);
    const trend = getPriceTrendStats(values);
    const rising = trend.isRising;
    const stable = isPriceStable(values);
    const anomalies = detectAnomalies(values);
    const output: Insight[] = [];

    if (rising) {
      output.push({
        title: 'Precio subiendo',
        description: `Se detecta subida acumulada de ${trend.changePct?.toFixed(1) ?? '0.0'}% en el histórico.`,
        tone: 'danger'
      });
    } else {
      output.push({
        title: 'Precio sin subida fuerte',
        description: 'No hay una aceleración marcada en el último tramo.',
        tone: 'info'
      });
    }

    output.push({
      title: stable ? 'Producto estable' : 'Producto volátil',
      description: stable ? 'Variación contenida entre compras recientes.' : 'Oscilación de precio superior a lo habitual.',
      tone: 'neutral'
    });

    output.push({
      title: `Anomalías detectadas: ${anomalies.count}`,
      description: anomalies.count > 0 ? 'Hay puntos fuera del rango esperado en la serie.' : 'No se detectan outliers claros.',
      tone: anomalies.count > 0 ? 'danger' : 'info'
    });

    return output;
  }, [sortedHistory]);

  const frequencyTimeline = useMemo(() => buildFrequencyTimeline(sortedHistory), [sortedHistory]);
  const priceDistribution = useMemo(() => buildPriceDistribution(sortedHistory.map((p) => p.unit_price_norm), 7), [sortedHistory]);
  const priceTrend = useMemo(() => getPriceTrendStats(sortedHistory.map((point) => point.unit_price_norm)), [sortedHistory]);
  const priceTrendData = useMemo<TrendChartPoint[]>(
    () =>
      sortedHistory.map((point) => ({
        x: point.date,
        label: formatDateShort(point.date),
        value: point.unit_price_norm,
      })),
    [sortedHistory]
  );
  const priceUnit = product?.sale_mode === 'WEIGHTED' ? '/kg' : '/ud';

  return (
    <section className="space-y-4">
      {loading ? <p className="muted">Cargando...</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {!loading && product ? (
        <>
          <div className="grid gap-3 lg:grid-cols-[auto_1fr] lg:items-start">
            <article className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <Link href="/products">Volver a productos</Link>
            </article>
            {priceTrend.isRising ? (
              <article className="rounded-xl border border-rose-300 bg-rose-50 p-4 shadow-sm">
                <p className="text-sm font-semibold text-rose-900">Aviso de subida de precio</p>
                <p className="text-sm text-rose-800">
                  Este producto está más caro: +{priceTrend.changePct?.toFixed(1) ?? '0.0'}% frente al primer precio registrado.
                </p>
              </article>
            ) : null}
          </div>

          <div className="grid gap-3 lg:grid-cols-[1.4fr_repeat(4,minmax(0,1fr))]">
            <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-2xl font-semibold">
                {product.name}{' '}
                <span className="text-sm font-medium uppercase text-slate-500">
                  ({product.sale_mode === 'WEIGHTED' ? 'kg' : product.sale_mode === 'UNIT' ? 'ud' : 'n/d'})
                </span>
              </h2>
              <div className="mt-2">
                {product.category_name ? (
                  <span className="inline-flex rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-semibold text-indigo-800">
                    {product.category_name}
                    {product.subcategory_name ? ` / ${product.subcategory_name}` : ''}
                  </span>
                ) : (
                  <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">sin categoría</span>
                )}
              </div>
            </article>
            <MetricCard label="Gasto total" value={formatMoney(headerMetrics.totalSpend)} />
            <MetricCard label="Frecuencia compra" value={`${headerMetrics.frequencyPerMonth.toFixed(1)}/mes`} />
            <MetricCard label="Último precio" value={headerMetrics.lastPrice != null ? `${headerMetrics.lastPrice.toFixed(2)} €/ud` : '-'} />
            <MetricCard
              label="Variación precio"
              value={formatVariation(headerMetrics.variationPct)}
              secondary={headerMetrics.lastDate ? `Última compra: ${formatDateShort(headerMetrics.lastDate)}` : undefined}
            />
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            {insights.map((insight) => (
              <InsightCard key={insight.title} insight={insight} />
            ))}
          </div>

          <article className={`rounded-xl border bg-white p-4 shadow-sm ${priceTrend.isRising ? 'border-rose-300 ring-1 ring-rose-100' : 'border-slate-200'}`}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-lg font-semibold">Price history</h3>
              <span className="text-xs text-slate-500">{sortedHistory.length} puntos</span>
            </div>
            {sortedHistory.length > 1 ? (
              <div className="overflow-x-auto">
                <TrendChart
                  data={priceTrendData}
                  metricType="price"
                  unit={priceUnit}
                  showBaseline
                  showRollingAvg
                  showShare={false}
                  compareVsTotal={false}
                  highlightEntity={product.name}
                  height={340}
                />
              </div>
            ) : (
              <p className="muted">Sin histórico suficiente para gráfica.</p>
            )}
          </article>

          <div className="grid gap-4 lg:grid-cols-3">
            <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
              <h3 className="mb-2 text-lg font-semibold">Store comparison</h3>
              {storeComparison.length === 0 ? (
                <p className="muted">Sin datos por tienda.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {storeComparison.map((store) => (
                    <div key={store.store} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <p className="text-sm font-semibold text-slate-900">{store.store}</p>
                      <p className="text-xs text-slate-500">Último: {store.last_price != null ? `${store.last_price.toFixed(2)} €/ud` : '-'}</p>
                      <p className="text-xs text-slate-500">Media: {store.avg_price != null ? `${store.avg_price.toFixed(2)} €/ud` : '-'}</p>
                      <p className="text-xs text-slate-500">Mínimo: {store.min_price != null ? `${store.min_price.toFixed(2)} €/ud` : '-'}</p>
                    </div>
                  ))}
                </div>
              )}
            </article>

            <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-2 text-lg font-semibold">Buy frequency timeline</h3>
              <TimelineBars points={frequencyTimeline} />
            </article>
          </div>

          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-2 text-lg font-semibold">Price distribution</h3>
            <DistributionBars bins={priceDistribution} />
          </article>

          <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-2 text-lg font-semibold">Tickets list</h3>
            {sortedReceipts.length === 0 ? (
              <p className="muted">Este producto no tiene tickets asociados.</p>
            ) : (
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Tienda</th>
                      <th>Fecha</th>
                      <th>Precio unitario</th>
                      <th>Gasto producto</th>
                      <th>Cantidad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedReceipts.map((r) => (
                      <tr key={r.receipt_id}>
                        <td>
                          <Link href={`/ticket/${r.receipt_id}`}>#{r.receipt_id}</Link>
                        </td>
                        <td>{r.store ?? 'N/D'}</td>
                        <td>{r.date ?? 'N/D'}</td>
                        <td>{r.unit_price != null ? `${r.unit_price.toFixed(2)} €/${r.unit_price_unit ?? 'ud'}` : '-'}</td>
                        <td>{formatMoney(r.product_spend)}</td>
                        <td>{formatQuantity(r.item_count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </>
      ) : null}
    </section>
  );
}

function MetricCard({ label, value, secondary }: { label: string; value: string; secondary?: string }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-slate-900">{value}</p>
      {secondary ? <p className="mt-1 text-xs text-slate-500">{secondary}</p> : null}
    </article>
  );
}

function InsightCard({ insight }: { insight: Insight }) {
  const toneClass =
    insight.tone === 'danger'
      ? 'border-rose-200 bg-rose-50'
      : insight.tone === 'neutral'
        ? 'border-amber-200 bg-amber-50'
        : 'border-sky-200 bg-sky-50';
  return (
    <article className={`rounded-xl border p-4 shadow-sm ${toneClass}`}>
      <p className="text-sm font-semibold text-slate-900">{insight.title}</p>
      <p className="mt-1 text-sm text-slate-700">{insight.description}</p>
    </article>
  );
}

function TimelineBars({ points }: { points: Array<{ label: string; count: number }> }) {
  if (points.length === 0) return <p className="muted">Sin datos de frecuencia.</p>;
  const max = Math.max(...points.map((point) => point.count), 1);
  return (
    <div className="space-y-2">
      {points.map((point) => (
        <div key={point.label} className="grid grid-cols-[64px_1fr_28px] items-center gap-2">
          <span className="text-xs text-slate-500">{point.label}</span>
          <div className="h-2 rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-sky-600" style={{ width: `${(point.count / max) * 100}%` }} />
          </div>
          <span className="text-xs text-slate-700">{point.count}</span>
        </div>
      ))}
    </div>
  );
}

function DistributionBars({
  bins
}: {
  bins: Array<{ label: string; count: number }>;
}) {
  if (bins.length === 0) return <p className="muted">Sin distribución de precios disponible.</p>;
  const max = Math.max(...bins.map((bin) => bin.count), 1);
  return (
    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
      {bins.map((bin) => (
        <div key={bin.label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs text-slate-600">{bin.label}</span>
            <span className="text-xs font-semibold text-slate-700">{bin.count}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-indigo-600" style={{ width: `${(bin.count / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function buildFrequencyTimeline(history: PriceHistoryPoint[]): Array<{ label: string; count: number }> {
  const counts = new Map<string, number>();
  history.forEach((point) => {
    const key = point.date.slice(0, 7);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-10)
    .map(([label, count]) => ({ label: label.slice(5), count }));
}

function buildPriceDistribution(values: number[], binsCount: number): Array<{ label: string; count: number }> {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const step = (max - min) / Math.max(1, binsCount);
  if (step <= 0) return [{ label: `${min.toFixed(2)}-${max.toFixed(2)}`, count: values.length }];

  const bins = Array.from({ length: binsCount }, (_, idx) => ({
    start: min + idx * step,
    end: idx === binsCount - 1 ? max : min + (idx + 1) * step,
    count: 0
  }));
  values.forEach((value) => {
    const rawIndex = Math.floor((value - min) / step);
    const index = Math.min(binsCount - 1, Math.max(0, rawIndex));
    bins[index].count += 1;
  });
  return bins.map((bin) => ({
    label: `${bin.start.toFixed(2)}-${bin.end.toFixed(2)}`,
    count: bin.count
  }));
}

function detectAnomalies(values: number[]): { count: number } {
  if (values.length < 5) return { count: 0 };
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const std = Math.sqrt(variance);
  if (std === 0) return { count: 0 };
  const count = values.filter((value) => Math.abs((value - mean) / std) > 2).length;
  return { count };
}

function getPriceTrendStats(values: number[]): { isRising: boolean; changePct: number | null } {
  const distinctValues = values.filter((value, index, arr) => index === 0 || Math.abs(value - arr[index - 1]) > 0.0001);
  if (distinctValues.length < 2) return { isRising: false, changePct: null };
  const first = distinctValues[0];
  const last = distinctValues[distinctValues.length - 1];
  if (first <= 0) return { isRising: false, changePct: null };
  const changePct = ((last - first) / first) * 100;
  const positiveSteps = distinctValues.slice(1).filter((value, index) => value > distinctValues[index]).length;
  const hasMeaningfulRise = changePct >= 3;
  return { isRising: hasMeaningfulRise && positiveSteps >= 1, changePct };
}

function isPriceStable(values: number[]): boolean {
  if (values.length < 4) return false;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean <= 0) return false;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const cv = Math.sqrt(variance) / mean;
  return cv < 0.05;
}

function formatMoney(value: number): string {
  return `${value.toFixed(2)} €`;
}

function formatQuantity(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2);
}

function formatVariation(value: number | null): string {
  if (value == null) return '-';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

function formatDateShort(dateInput: string): string {
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: '2-digit' }).format(new Date(dateInput));
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA);
  const b = new Date(dateB);
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000));
}
