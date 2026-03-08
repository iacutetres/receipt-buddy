'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowUpRight, TrendingDown, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';

import { TrendChart, type TrendChartPoint } from '../../../components/charts/trend-chart';
import {
  checkHealth,
  getCategories,
  getCategoryInsights,
  getCategoryMonthlySpending,
  getCategorySummary,
  getMonthlyTotals,
  getProductPriceHistory,
  getProducts,
} from '../../../lib/api';
import type { CategoryInsight, CategoryMonthlySpend, CategorySummary, MonthlyTotal, PriceHistoryPoint, Product } from '../../../lib/types';

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}

function monthLabel(month: string) {
  const [year, m] = month.split('-').map(Number);
  if (!year || !m) return month;
  return new Date(year, m - 1, 1).toLocaleDateString('es-ES', { month: 'short', year: '2-digit' });
}

function formatDateShort(dateInput: string) {
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: '2-digit' }).format(new Date(dateInput));
}

type ProductView = Product & {
  history: PriceHistoryPoint[];
  variationPct: number | null;
  lastPrice: number | null;
  frequencyPerMonth: number;
};

type CategoryTrendPoint = {
  month: string;
  label: string;
  value: number;
  totalSpend: number;
  baseline: number;
  rollingAvg: number;
  sharePct: number;
};

function ProductSparkline({ values }: { values: number[] }) {
  const data = values.map((value, idx) => ({ idx, value }));
  if (values.length < 2) return <span className="text-xs text-slate-400">Sin datos</span>;
  return (
    <div className="h-10 w-36">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <Line type="monotone" dataKey="value" stroke="#2563eb" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function severityBadge(severity: CategoryInsight['severity']) {
  if (severity === 'critical') return 'border-red-200 bg-red-50 text-red-700';
  if (severity === 'warning') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (severity === 'success') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-slate-200 bg-slate-50 text-slate-700';
}

export default function CategoryDetailPage() {
  const params = useParams<{ id: string }>();
  const categoryId = Number(params.id);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(false);

  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [summary, setSummary] = useState<CategorySummary[]>([]);
  const [monthly, setMonthly] = useState<CategoryMonthlySpend[]>([]);
  const [monthlyTotals, setMonthlyTotals] = useState<MonthlyTotal[]>([]);
  const [insights, setInsights] = useState<CategoryInsight[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [historyByProduct, setHistoryByProduct] = useState<Record<number, PriceHistoryPoint[]>>({});
  const [showShare, setShowShare] = useState(false);

  useEffect(() => {
    const load = async () => {
      if (!Number.isFinite(categoryId) || categoryId <= 0) {
        setErrorMessage('Categoría inválida');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setErrorMessage(null);

        const health = await checkHealth();
        const online = health.status === 'ok';
        setBackendOnline(online);

        if (!online) {
          setErrorMessage('Backend no disponible');
          return;
        }

        const [categoriesData, summaryData, monthlyData, totalsData, insightsData, productsData] = await Promise.all([
          getCategories(),
          getCategorySummary(),
          getCategoryMonthlySpending(),
          getMonthlyTotals(),
          getCategoryInsights(),
          getProducts(),
        ]);

        setCategories(categoriesData.map((c) => ({ id: c.id, name: c.name })));
        setSummary(summaryData);
        setMonthly(monthlyData);
        setMonthlyTotals(totalsData);
        setInsights(insightsData);
        setProducts(productsData);

        const categoryProducts = productsData.filter((p) => p.category_id === categoryId);
        const historyEntries = await Promise.all(
          categoryProducts.map(async (p) => {
            try {
              const history = await getProductPriceHistory(p.id);
              return [p.id, history] as const;
            } catch {
              return [p.id, []] as const;
            }
          })
        );
        setHistoryByProduct(Object.fromEntries(historyEntries));
      } catch (error) {
        setBackendOnline(false);
        setErrorMessage(error instanceof Error ? error.message : 'No se pudo cargar category detail');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [categoryId]);

  const categoryInfo = useMemo(() => categories.find((c) => c.id === categoryId) ?? null, [categories, categoryId]);
  const categorySummary = useMemo(() => summary.find((s) => s.category_id === categoryId) ?? null, [summary, categoryId]);

  const categoryProducts = useMemo(() => products.filter((p) => p.category_id === categoryId), [products, categoryId]);

  const productsView = useMemo<ProductView[]>(() => {
    return categoryProducts.map((product) => {
      const history = [...(historyByProduct[product.id] ?? [])].sort((a, b) => a.date.localeCompare(b.date));
      const first = history[0] ?? null;
      const last = history[history.length - 1] ?? null;
      const variationPct = first && last && first.unit_price_norm > 0 ? ((last.unit_price_norm - first.unit_price_norm) / first.unit_price_norm) * 100 : null;
      const daysSpan = first && last ? Math.max(1, Math.round((new Date(last.date).getTime() - new Date(first.date).getTime()) / 86400000)) : 30;
      const frequencyPerMonth = history.length > 0 ? history.length / Math.max(1, daysSpan / 30.44) : 0;
      return {
        ...product,
        history,
        variationPct,
        lastPrice: last?.unit_price_norm ?? null,
        frequencyPerMonth,
      };
    });
  }, [categoryProducts, historyByProduct]);

  const categoryMonthlySeries = useMemo<CategoryTrendPoint[]>(() => {
    const byMonthCategory = new Map<string, number>();
    for (const row of monthly) {
      byMonthCategory.set(`${row.month}__${row.category_id}`, row.spend);
    }

    const sortedMonths = Array.from(new Set(monthlyTotals.map((m) => m.month))).sort();
    const historical = sortedMonths.map((month) => byMonthCategory.get(`${month}__${categoryId}`) ?? 0);
    let running = 0;

    return sortedMonths.map((month, index) => {
      const categorySpend = byMonthCategory.get(`${month}__${categoryId}`) ?? 0;
      const totalSpend = monthlyTotals.find((x) => x.month === month)?.total ?? 0;
      running += categorySpend;
      const historicalAvg = running / (index + 1);
      const window = historical.slice(Math.max(0, index - 2), index + 1);
      const rollingAvg = window.reduce((acc, value) => acc + value, 0) / Math.max(1, window.length);
      const sharePct = totalSpend > 0 ? (categorySpend / totalSpend) * 100 : 0;
      return {
        month,
        label: monthLabel(month),
        value: categorySpend,
        totalSpend,
        baseline: historicalAvg,
        rollingAvg,
        sharePct,
      };
    });
  }, [monthly, monthlyTotals, categoryId]);

  const trendData = useMemo<TrendChartPoint[]>(
    () =>
      categoryMonthlySeries.map((point) => ({
        x: point.month,
        label: point.label,
        value: point.value,
        baseline: point.baseline,
        rollingAvg: point.rollingAvg,
        total: point.totalSpend,
        sharePct: point.sharePct,
      })),
    [categoryMonthlySeries]
  );

  const ticketMedio = useMemo(() => {
    if (!categorySummary || categorySummary.frequency <= 0) return 0;
    return categorySummary.total_spend / categorySummary.frequency;
  }, [categorySummary]);

  const topProductsBySpend = useMemo(() => {
    return [...productsView].sort((a, b) => b.total_spend - a.total_spend).slice(0, 5);
  }, [productsView]);

  const risingProducts = useMemo(() => {
    return [...productsView]
      .filter((p) => p.variationPct != null)
      .sort((a, b) => (b.variationPct ?? 0) - (a.variationPct ?? 0))
      .slice(0, 5);
  }, [productsView]);

  const newProducts = useMemo(() => {
    const today = new Date();
    return [...productsView]
      .filter((p) => Math.max(0, Math.round((today.getTime() - new Date(p.created_at).getTime()) / 86400000)) <= 45)
      .sort((a, b) => b.total_spend - a.total_spend)
      .slice(0, 5);
  }, [productsView]);

  const variationDrivers = useMemo(() => {
    const sorted = [...productsView]
      .map((p) => {
        const history = p.history;
        if (history.length < 2) return { ...p, impact: 0 };
        const current = history[history.length - 1]?.unit_price_norm ?? 0;
        const previous = history[history.length - 2]?.unit_price_norm ?? 0;
        return { ...p, impact: current - previous };
      })
      .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
    return sorted.slice(0, 5);
  }, [productsView]);

  const compositionBySubcategory = useMemo(() => {
    const total = categorySummary?.total_spend ?? 0;
    const grouped = new Map<string, number>();
    for (const p of productsView) {
      const key = p.subcategory_name ?? 'Sin subcategoría';
      grouped.set(key, (grouped.get(key) ?? 0) + p.total_spend);
    }
    return [...grouped.entries()]
      .map(([name, spend]) => ({ name, spend, share: total > 0 ? (spend / total) * 100 : 0 }))
      .sort((a, b) => b.spend - a.spend);
  }, [productsView, categorySummary]);

  const topShareProducts = useMemo(() => {
    const total = categorySummary?.total_spend ?? 0;
    return [...productsView]
      .sort((a, b) => b.total_spend - a.total_spend)
      .slice(0, 8)
      .map((p) => ({ ...p, share: total > 0 ? (p.total_spend / total) * 100 : 0 }));
  }, [productsView, categorySummary]);

  const categoryInsights = useMemo(() => insights.filter((i) => i.category_id === categoryId), [insights, categoryId]);

  const productsByImpact = useMemo(() => {
    return [...productsView].sort((a, b) => b.total_spend - a.total_spend);
  }, [productsView]);

  const pieColors = ['#2563eb', '#0891b2', '#10b981', '#f59e0b', '#e11d48', '#7c3aed', '#0f766e', '#ea580c'];

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <nav className="mb-1 flex items-center gap-2 text-sm text-slate-500">
            <Link href="/category-dashboard" className="no-underline hover:underline">
              Dashboard
            </Link>
            <span>/</span>
            <span className="font-medium text-slate-700">Categoría</span>
          </nav>
          <h2>{categoryInfo?.name ?? categorySummary?.category_name ?? `Categoría #${categoryId}`}</h2>
          <p className="muted">Análisis profundo de performance, drivers y composición.</p>
        </div>
        <div className={`status-chip ${backendOnline ? 'ok' : 'down'}`}>
          <span className="status-dot" />
          {backendOnline ? 'Online' : 'Offline'}
        </div>
      </div>

      {errorMessage ? <p className="error">{errorMessage}</p> : null}
      {loading ? <p className="muted">Cargando detalle de categoría...</p> : null}
      {!loading && !categorySummary ? <p className="muted">No hay datos para esta categoría.</p> : null}

      {!loading && categorySummary ? (
        <>
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
            <MetricCard label="Gasto total" value={formatCurrency(categorySummary.total_spend)} />
            <MetricCard label="Gasto mes" value={formatCurrency(categorySummary.month_spend)} />
            <MetricCard
              label="Variación %"
              value={
                categorySummary.variation_pct == null
                  ? 'N/D'
                  : `${categorySummary.variation_pct > 0 ? '+' : ''}${categorySummary.variation_pct.toFixed(1)}%`
              }
            />
            <MetricCard label="Frecuencia compra" value={`${Math.round(categorySummary.frequency)}`} />
            <MetricCard label="Nº productos" value={`${categoryProducts.length}`} />
            <MetricCard label="Ticket medio categoría" value={formatCurrency(ticketMedio)} />
          </section>

          <article className="card">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="no-margin">Category spending trend</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    showShare ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700'
                  }`}
                  onClick={() => setShowShare((prev) => !prev)}
                >
                  {showShare ? 'Ocultar share' : 'Mostrar share'}
                </button>
                <span className="text-sm text-muted-foreground">media histórica · rolling avg</span>
              </div>
            </div>

            <TrendChart
              data={trendData}
              metricType="spending"
              unit=""
              showBaseline
              showRollingAvg
              showShare={showShare}
              compareVsTotal
              highlightEntity={categoryInfo?.name ?? categorySummary.category_name}
              height={384}
            />
          </article>

          <section className="grid gap-4 xl:grid-cols-2">
            <article className="card">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="no-margin">Drivers</h3>
                <span className="text-sm text-muted-foreground">Qué explica la categoría</span>
              </div>

              <div className="space-y-4 text-sm">
                <DriverList
                  title="Top productos por gasto"
                  items={topProductsBySpend.map((p) => ({ id: p.id, label: p.name, value: formatCurrency(p.total_spend) }))}
                />
                <DriverList
                  title="Productos que más subieron"
                  items={risingProducts.map((p) => ({ id: p.id, label: p.name, value: p.variationPct == null ? 'N/D' : `${p.variationPct > 0 ? '+' : ''}${p.variationPct.toFixed(1)}%` }))}
                />
                <DriverList
                  title="Productos nuevos"
                  items={newProducts.map((p) => ({ id: p.id, label: p.name, value: formatCurrency(p.total_spend) }))}
                />
                <DriverList
                  title="Productos que explican la variación"
                  items={variationDrivers.map((p) => ({ id: p.id, label: p.name, value: `${p.impact > 0 ? '+' : ''}${p.impact.toFixed(2)} €/ud` }))}
                />
              </div>
            </article>

            <article className="card">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="no-margin">Composition</h3>
                <span className="text-sm text-muted-foreground">Subcategorías + share interno</span>
              </div>

              <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={compositionBySubcategory} dataKey="spend" nameKey="name" innerRadius={46} outerRadius={84} paddingAngle={2}>
                        {compositionBySubcategory.map((item, idx) => (
                          <Cell key={item.name} fill={pieColors[idx % pieColors.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value) => formatCurrency(Number(value))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Distribución interna</p>
                  {compositionBySubcategory.map((item) => (
                    <div key={item.name} className="flex items-center justify-between text-sm">
                      <span className="truncate">{item.name}</span>
                      <span className="text-slate-500">{item.share.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Top share productos</p>
                <div className="space-y-1.5">
                  {topShareProducts.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                      <Link href={`/products/${p.id}`} className="truncate no-underline hover:underline">
                        {p.name}
                      </Link>
                      <span className="text-slate-500">{p.share.toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </article>
          </section>

          <article className="card">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="no-margin">Products list</h3>
              <span className="text-sm text-muted-foreground">Ordenada por impacto (gasto)</span>
            </div>

            {productsByImpact.length === 0 ? (
              <p className="muted">Sin productos en esta categoría.</p>
            ) : (
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Producto</th>
                      <th>Gasto</th>
                      <th>Frecuencia</th>
                      <th>Último precio</th>
                      <th>Variación</th>
                      <th>Mini sparkline</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productsByImpact.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link href={`/products/${p.id}`} className="inline-flex items-center gap-1 no-underline hover:underline">
                            {p.name} <ArrowUpRight className="size-3" />
                          </Link>
                        </td>
                        <td>{formatCurrency(p.total_spend)}</td>
                        <td>{p.frequencyPerMonth.toFixed(1)}/mes</td>
                        <td>{p.lastPrice != null ? `${p.lastPrice.toFixed(2)} €/ud` : 'N/D'}</td>
                        <td>
                          <span className={p.variationPct != null && p.variationPct > 0 ? 'font-semibold text-red-700' : p.variationPct != null && p.variationPct < 0 ? 'font-semibold text-emerald-700' : 'text-slate-500'}>
                            {p.variationPct == null ? 'N/D' : `${p.variationPct > 0 ? '+' : ''}${p.variationPct.toFixed(1)}%`}
                          </span>
                        </td>
                        <td>
                          <ProductSparkline values={p.history.map((x) => x.unit_price_norm)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>

          <article className="card">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="no-margin">Category insights</h3>
              <span className="text-sm text-muted-foreground">Feed filtrado por categoría</span>
            </div>

            <div className="space-y-2.5">
              {categoryInsights.length === 0 ? <p className="muted">Sin insights de esta categoría.</p> : null}
              {categoryInsights.map((insight, idx) => (
                <div key={`${insight.type}-${insight.category_id ?? 'none'}-${idx}`} className={`rounded-lg border px-3 py-2.5 ${severityBadge(insight.severity)}`}>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{insight.category_name ?? insight.type}</p>
                    <span className="rounded-full border border-current/25 px-2 py-0.5 text-xs font-semibold uppercase">{insight.severity}</span>
                  </div>
                  <p className="text-sm font-medium">{insight.metric}</p>
                  <p className="text-xs opacity-90">{insight.description}</p>
                </div>
              ))}
            </div>
          </article>
        </>
      ) : null}
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <article className="card space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">{value}</p>
    </article>
  );
}

function DriverList({ title, items }: { title: string; items: Array<{ id: number; label: string; value: string }> }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {items.length === 0 ? (
        <p className="text-xs text-slate-400">Sin datos</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-2">
              <Link href={`/products/${item.id}`} className="truncate text-sm no-underline hover:underline">
                {item.label}
              </Link>
              <span className="text-xs text-slate-500">{item.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
