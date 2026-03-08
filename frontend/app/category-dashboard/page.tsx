'use client';

import Link from 'next/link';
import { ArrowUpRight, TrendingDown, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { checkHealth, getCategoryInsights, getCategoryMonthlySpending, getCategorySummary, getProducts } from '../../lib/api';
import type { CategoryInsight, CategoryMonthlySpend, CategorySummary, Product } from '../../lib/types';

function monthLabel(month: string) {
  const [year, m] = month.split('-').map(Number);
  if (!year || !m) return month;
  return new Date(year, m - 1, 1).toLocaleDateString('es-ES', { month: 'short', year: '2-digit' });
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}

function severityBadge(severity: CategoryInsight['severity']) {
  if (severity === 'critical') return 'border-red-200 bg-red-50 text-red-700';
  if (severity === 'warning') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (severity === 'success') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-slate-200 bg-slate-50 text-slate-700';
}

function severityDot(severity: CategoryInsight['severity']) {
  if (severity === 'critical') return 'bg-red-500';
  if (severity === 'warning') return 'bg-amber-500';
  if (severity === 'success') return 'bg-emerald-500';
  return 'bg-slate-400';
}

function CategorySparkline({ values }: { values: number[] }) {
  const data = values.map((value, idx) => ({ idx, value }));

  if (!values.some((x) => x > 0)) {
    return <span className="muted text-xs">Sin datos</span>;
  }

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

type ChartMode = 'currency' | 'share';

export default function CategoryDashboardPage() {
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(false);
  const [categoryMonthly, setCategoryMonthly] = useState<CategoryMonthlySpend[]>([]);
  const [categorySummary, setCategorySummary] = useState<CategorySummary[]>([]);
  const [categoryInsights, setCategoryInsights] = useState<CategoryInsight[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [chartMode, setChartMode] = useState<ChartMode>('currency');
  const [focusCategory, setFocusCategory] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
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

        const [monthlyData, summaryData, insightsData, productsData] = await Promise.all([
          getCategoryMonthlySpending(),
          getCategorySummary(),
          getCategoryInsights(),
          getProducts(),
        ]);

        setCategoryMonthly(monthlyData);
        setCategorySummary(summaryData);
        setCategoryInsights(insightsData);
        setProducts(productsData);
      } catch (error) {
        setBackendOnline(false);
        setErrorMessage(error instanceof Error ? error.message : 'No se pudo cargar category dashboard');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  const categoryColors = ['#2563eb', '#0891b2', '#10b981', '#f59e0b', '#e11d48', '#7c3aed', '#0f766e', '#ea580c'];

  const categoryNames = useMemo(() => {
    const fromSummary = categorySummary.map((c) => c.category_name);
    return Array.from(new Set(fromSummary));
  }, [categorySummary]);

  useEffect(() => {
    if (focusCategory && !categoryNames.includes(focusCategory)) {
      setFocusCategory(null);
    }
  }, [focusCategory, categoryNames]);

  const categoryColorMap = useMemo(() => {
    const map = new Map<string, string>();
    categoryNames.forEach((name, idx) => {
      map.set(name, categoryColors[idx % categoryColors.length]);
    });
    return map;
  }, [categoryNames]);

  const categoryStackedData = useMemo(() => {
    if (!categoryMonthly.length) return [];

    const months = Array.from(new Set(categoryMonthly.map((x) => x.month))).sort().slice(-8);
    const byMonthCategory = new Map<string, number>();
    for (const row of categoryMonthly) {
      byMonthCategory.set(`${row.month}__${row.category_name}`, row.spend);
    }

    return months.map((month) => {
      const point: Record<string, number | string> = { month, label: monthLabel(month) };
      for (const name of categoryNames) {
        point[name] = byMonthCategory.get(`${month}__${name}`) ?? 0;
      }
      return point;
    });
  }, [categoryMonthly, categoryNames]);

  const categoryStackedShareData = useMemo(() => {
    return categoryStackedData.map((row) => {
      const total = categoryNames.reduce((sum, name) => sum + Number(row[name] ?? 0), 0);
      const point: Record<string, number | string> = { month: String(row.month), label: String(row.label) };
      for (const name of categoryNames) {
        const value = Number(row[name] ?? 0);
        point[name] = total > 0 ? (value / total) * 100 : 0;
      }
      return point;
    });
  }, [categoryStackedData, categoryNames]);

  const chartData = chartMode === 'currency' ? categoryStackedData : categoryStackedShareData;

  const topSpendingCategory = useMemo(() => {
    if (categorySummary.length === 0) return null;
    return [...categorySummary].sort((a, b) => b.month_spend - a.month_spend)[0] ?? null;
  }, [categorySummary]);

  const biggestIncreaseCategory = useMemo(() => {
    const withChange = categorySummary.filter((c) => c.variation_pct != null);
    if (withChange.length === 0) return null;
    return [...withChange].sort((a, b) => (b.variation_pct ?? 0) - (a.variation_pct ?? 0))[0] ?? null;
  }, [categorySummary]);

  const biggestDecreaseCategory = useMemo(() => {
    const withChange = categorySummary.filter((c) => c.variation_pct != null);
    if (withChange.length === 0) return null;
    return [...withChange].sort((a, b) => (a.variation_pct ?? 0) - (b.variation_pct ?? 0))[0] ?? null;
  }, [categorySummary]);

  const primaryInsight = useMemo(() => {
    if (categoryInsights.length === 0) return null;
    const severityRank: Record<CategoryInsight['severity'], number> = { critical: 3, warning: 2, success: 1, info: 0 };
    return [...categoryInsights].sort((a, b) => severityRank[b.severity] - severityRank[a.severity])[0] ?? null;
  }, [categoryInsights]);

  const focusSummary = useMemo(() => {
    if (!focusCategory) return null;
    return categorySummary.find((x) => x.category_name === focusCategory) ?? null;
  }, [categorySummary, focusCategory]);

  const productsByCategoryId = useMemo(() => {
    const map = new Map<number, Product[]>();
    for (const product of products) {
      if (product.category_id == null) continue;
      const list = map.get(product.category_id) ?? [];
      list.push(product);
      map.set(product.category_id, list);
    }
    return map;
  }, [products]);

  const focusProductsCount = useMemo(() => {
    if (!focusSummary) return 0;
    return productsByCategoryId.get(focusSummary.category_id)?.length ?? 0;
  }, [focusSummary, productsByCategoryId]);

  const filteredInsights = useMemo(() => {
    if (!focusCategory) return categoryInsights;
    return categoryInsights.filter((insight) => insight.category_name === focusCategory);
  }, [categoryInsights, focusCategory]);

  const categoryLegendData = useMemo(() => {
    return [...categorySummary]
      .sort((a, b) => b.total_spend - a.total_spend)
      .map((x) => ({
        id: x.category_id,
        name: x.category_name,
        value: x.total_spend,
        monthSpend: x.month_spend,
        variationPct: x.variation_pct,
        color: categoryColorMap.get(x.category_name) ?? '#2563eb',
      }));
  }, [categorySummary, categoryColorMap]);

  const categoryDonutData = useMemo(() => {
    return categoryLegendData.filter((x) => x.value > 0);
  }, [categoryLegendData]);

  const categoryTableRows = useMemo(() => {
    const rows = [...categorySummary].sort((a, b) => b.month_spend - a.month_spend);
    if (!focusCategory) return rows;
    return rows.filter((row) => row.category_name === focusCategory);
  }, [categorySummary, focusCategory]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2>Category dashboard</h2>
          <p className="muted">Story-first analytics de gasto por categorías.</p>
          {focusSummary ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-blue-100 px-2 py-1 font-semibold text-blue-700">Focus: {focusSummary.category_name}</span>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Mes: {formatCurrency(focusSummary.month_spend)}</span>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">
                Variación: {focusSummary.variation_pct == null ? 'N/D' : `${focusSummary.variation_pct > 0 ? '+' : ''}${focusSummary.variation_pct.toFixed(1)}%`}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Frecuencia: {Math.round(focusSummary.frequency)}</span>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Nº productos: {focusProductsCount}</span>
              <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Total: {formatCurrency(focusSummary.total_spend)}</span>
              <Link
                href={`/categories/${focusSummary.category_id}`}
                className="inline-flex items-center gap-1 rounded-full border border-slate-900 bg-slate-900 px-2 py-1 font-semibold text-white no-underline hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              >
                Ver detalle de categoría <ArrowUpRight className="size-3" />
              </Link>
            </div>
          ) : null}
        </div>
        <div className={`status-chip ${backendOnline ? 'ok' : 'down'}`}>
          <span className="status-dot" />
          {backendOnline ? 'Online' : 'Offline'}
        </div>
      </div>

      {errorMessage ? <p className="error">{errorMessage}</p> : null}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <article className="card space-y-2 p-5 transition hover:border-slate-300 hover:shadow">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Categoría dominante</p>
          {topSpendingCategory ? (
            <>
              <Link
                href={`/categories/${topSpendingCategory.category_id}`}
                className="inline-flex items-center gap-1 text-xl font-semibold leading-tight text-slate-900 no-underline hover:text-blue-700 hover:underline"
              >
                {topSpendingCategory.category_name} <ArrowUpRight className="size-4" />
              </Link>
              <p className="text-sm text-muted-foreground">Lidera el mes con {formatCurrency(topSpendingCategory.month_spend)}.</p>
            </>
          ) : (
            <p className="muted">Sin datos</p>
          )}
        </article>

        <article className="card space-y-2 p-5 transition hover:border-slate-300 hover:shadow">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mayor subida</p>
          {biggestIncreaseCategory ? (
            <>
              <div className="flex items-center gap-2">
                <TrendingUp className="size-4 text-red-600" />
                <Link
                  href={`/categories/${biggestIncreaseCategory.category_id}`}
                  className="inline-flex items-center gap-1 text-xl font-semibold text-slate-900 no-underline hover:text-blue-700 hover:underline"
                >
                  {biggestIncreaseCategory.category_name} <ArrowUpRight className="size-4" />
                </Link>
              </div>
              <p className="text-sm text-muted-foreground">
                {`+${(biggestIncreaseCategory.variation_pct ?? 0).toFixed(1)}%`} frente al mes anterior.
              </p>
            </>
          ) : (
            <p className="muted">Sin comparativa mensual</p>
          )}
        </article>

        <article className="card space-y-2 p-5 transition hover:border-slate-300 hover:shadow">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mayor bajada</p>
          {biggestDecreaseCategory ? (
            <>
              <div className="flex items-center gap-2">
                <TrendingDown className="size-4 text-emerald-600" />
                <Link
                  href={`/categories/${biggestDecreaseCategory.category_id}`}
                  className="inline-flex items-center gap-1 text-xl font-semibold text-slate-900 no-underline hover:text-blue-700 hover:underline"
                >
                  {biggestDecreaseCategory.category_name} <ArrowUpRight className="size-4" />
                </Link>
              </div>
              <p className="text-sm text-muted-foreground">{(biggestDecreaseCategory.variation_pct ?? 0).toFixed(1)}% frente al mes anterior.</p>
            </>
          ) : (
            <p className="muted">Sin comparativa mensual</p>
          )}
        </article>

        <article className="card space-y-2 p-5 transition hover:border-slate-300 hover:shadow">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Insight principal</p>
          {primaryInsight ? (
            <>
              {primaryInsight.category_id != null && primaryInsight.category_name ? (
                <Link
                  href={`/categories/${primaryInsight.category_id}`}
                  className="inline-flex items-center gap-1 text-lg font-semibold leading-tight text-slate-900 no-underline hover:text-blue-700 hover:underline"
                >
                  {primaryInsight.category_name} <ArrowUpRight className="size-4" />
                </Link>
              ) : (
                <p className="text-lg font-semibold leading-tight">{primaryInsight.category_name ?? primaryInsight.type}</p>
              )}
              <p className="text-sm text-muted-foreground">{primaryInsight.description}</p>
            </>
          ) : (
            <p className="muted">Sin insights</p>
          )}
        </article>
      </section>

      <article className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Stacked monthly spending by category</p>
            <span className="text-sm text-muted-foreground">Principal chart · últimos {chartData.length || 0} meses</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setChartMode('currency')}
                className={`min-w-9 rounded px-3 py-1 text-xs font-semibold transition ${
                  chartMode === 'currency' ? 'bg-slate-900 text-white hover:bg-slate-900' : 'bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                €
              </button>
              <button
                type="button"
                onClick={() => setChartMode('share')}
                className={`min-w-9 rounded px-3 py-1 text-xs font-semibold transition ${
                  chartMode === 'share' ? 'bg-slate-900 text-white hover:bg-slate-900' : 'bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                %
              </button>
            </div>

            <select
              value={focusCategory ?? 'ALL'}
              onChange={(e) => setFocusCategory(e.target.value === 'ALL' ? null : e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="ALL">Focus: todas</option>
              {categoryNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? <p className="muted">Cargando gráfico...</p> : null}
        {!loading && !categorySummary.length ? (
          <div className="grid h-80 place-items-center rounded-lg border border-dashed border-border bg-muted/30 text-center">
            <div>
              <p className="font-medium">Sin datos de categorías</p>
              <p className="muted">Categoriza productos para habilitar este bloque.</p>
            </div>
          </div>
        ) : null}

        {!loading && categorySummary.length > 0 ? (
          <>
            <div className="h-96 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 12, right: 8, left: -12, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} />
                  <YAxis
                    tickFormatter={(v) => (chartMode === 'currency' ? `${Math.round(Number(v))}€` : `${Math.round(Number(v))}%`)}
                    tick={{ fontSize: 12, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    width={56}
                  />
                  <Tooltip
                    formatter={(value, name) => {
                      const numeric = Number(value);
                      return [chartMode === 'currency' ? formatCurrency(numeric) : `${numeric.toFixed(1)}%`, String(name)];
                    }}
                    labelFormatter={(label) => `Mes: ${String(label)}`}
                    contentStyle={{ borderRadius: 10, borderColor: '#dbe3ef' }}
                  />
                  {categoryNames.map((name) => {
                    const focused = !focusCategory || focusCategory === name;
                    return (
                      <Bar
                        key={name}
                        dataKey={name}
                        stackId="spend"
                        fill={categoryColorMap.get(name) ?? '#2563eb'}
                        fillOpacity={focused ? 1 : 0.22}
                        stroke={focusCategory === name ? '#0f172a' : 'none'}
                        strokeWidth={focusCategory === name ? 1 : 0}
                        radius={focusCategory === name ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                      />
                    );
                  })}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {categoryLegendData.map((entry) => (
                <div key={entry.name} className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs transition ${
                  focusCategory === entry.name ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700'
                }`}>
                  <button
                    type="button"
                    onClick={() => setFocusCategory((prev) => (prev === entry.name ? null : entry.name))}
                    title={`Focus en ${entry.name}`}
                    className={`inline-flex items-center gap-2 rounded-full border px-2 py-0.5 text-xs transition ${
                      focusCategory === entry.name
                        ? 'border-slate-500 bg-slate-800 text-white hover:bg-slate-700'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="size-2 rounded-full" style={{ backgroundColor: entry.color }} />
                    Focus
                  </button>
                  <Link
                    href={`/categories/${entry.id}`}
                    className={`inline-flex items-center rounded-full border px-1 py-0.5 no-underline ${
                      focusCategory === entry.name ? 'border-slate-400 text-white hover:bg-slate-700' : 'border-slate-300 text-slate-600 hover:bg-slate-100'
                    }`}
                    title={`Abrir detalle de ${entry.name}`}
                  >
                    <span className="mr-1 max-w-32 truncate">{entry.name}</span>
                    <ArrowUpRight className="size-3" />
                  </Link>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      entry.variationPct == null
                        ? 'bg-slate-100 text-slate-600'
                        : entry.variationPct > 0
                          ? 'bg-red-100 text-red-700'
                          : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {entry.variationPct == null ? 'N/D' : `${entry.variationPct > 0 ? '+' : ''}${entry.variationPct.toFixed(1)}%`}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </article>

      <article className="card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="no-margin">Category insights</h3>
          <span className="text-sm text-muted-foreground">Feed timeline compacto{focusCategory ? ` · ${focusCategory}` : ''}</span>
        </div>

        <div className="space-y-3">
          {filteredInsights.length === 0 ? <p className="muted">Sin insights para este contexto.</p> : null}
          {filteredInsights.map((insight, idx) => (
            <div key={`${insight.type}-${insight.category_id ?? 'none'}-${idx}`} className="relative pl-6">
              <span className={`absolute left-0 top-2 size-2 rounded-full ${severityDot(insight.severity)}`} />
              {idx !== filteredInsights.length - 1 ? <span className="absolute left-[3px] top-4 h-[calc(100%-8px)] w-px bg-slate-200" /> : null}
              <div className={`rounded-lg border px-3 py-2.5 ${severityBadge(insight.severity)}`}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  {insight.category_id != null && insight.category_name ? (
                    <Link href={`/categories/${insight.category_id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-current no-underline hover:underline">
                      {insight.category_name} <ArrowUpRight className="size-3" />
                    </Link>
                  ) : (
                    <p className="text-sm font-semibold">{insight.category_name ?? insight.type}</p>
                  )}
                  <span className="rounded-full border border-current/25 px-2 py-0.5 text-xs font-semibold uppercase">{insight.severity}</span>
                </div>
                <p className="text-sm font-medium">{insight.metric}</p>
                <p className="text-xs opacity-90">{insight.description}</p>
              </div>
            </div>
          ))}
        </div>
      </article>

      <article className="card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="no-margin">Distribution chart</h3>
          <span className="text-sm text-muted-foreground">Sección secundaria</span>
        </div>

        {!categoryLegendData.length ? (
          <p className="muted">Sin categorías para mostrar.</p>
        ) : !categoryDonutData.length ? (
          <p className="muted">Sin gasto por categoría para mostrar.</p>
        ) : (
          <div className="grid h-72 w-full gap-4 lg:grid-cols-[1fr_280px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={categoryDonutData} dataKey="value" nameKey="name" innerRadius={54} outerRadius={92} paddingAngle={2}>
                  {categoryDonutData.map((entry) => {
                    const focused = !focusCategory || focusCategory === entry.name;
                    return (
                      <Cell
                        key={entry.name}
                        fill={entry.color}
                        fillOpacity={focused ? 1 : 0.2}
                        stroke={focusCategory === entry.name ? '#0f172a' : 'transparent'}
                        strokeWidth={focusCategory === entry.name ? 2 : 0}
                      />
                    );
                  })}
                </Pie>
                <Tooltip formatter={(value) => formatCurrency(Number(value))} />
              </PieChart>
            </ResponsiveContainer>

            <div className="space-y-2 overflow-y-auto rounded-lg border border-border/70 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Leyenda categorías</p>
              <div className="space-y-1.5">
                {categoryLegendData.map((entry) => (
                  <div
                    key={entry.name}
                    className={`flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-sm transition ${
                      focusCategory === entry.name
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                      <button
                        type="button"
                        onClick={() => setFocusCategory((prev) => (prev === entry.name ? null : entry.name))}
                        className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${
                          focusCategory === entry.name
                            ? 'border-slate-500 bg-slate-800 text-white hover:bg-slate-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                        title={`Focus en ${entry.name}`}
                      >
                        Focus
                      </button>
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                      <span className={`shrink-0 ${focusCategory === entry.name ? 'text-slate-200' : 'text-muted-foreground'}`}>
                        {formatCurrency(entry.value)}
                      </span>
                      <Link
                        href={`/categories/${entry.id}`}
                        className={`inline-flex items-center rounded-full border px-1 py-0.5 no-underline ${
                          focusCategory === entry.name ? 'border-slate-400 text-white hover:bg-slate-700' : 'border-slate-300 text-slate-600 hover:bg-slate-100'
                        }`}
                        title={`Abrir detalle de ${entry.name}`}
                      >
                        <span className="mr-1 max-w-28 truncate">{entry.name}</span>
                        <ArrowUpRight className="size-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </article>

      <article className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="no-margin">Category table</h3>
            <span className="text-sm text-muted-foreground">Todas las categorías{focusCategory ? ` · filtrado por ${focusCategory}` : ''}</span>
          </div>
          <div className="flex items-center gap-2">
            {focusCategory ? (
              <button type="button" className="rounded-md border border-slate-200 px-3 py-1 text-xs" onClick={() => setFocusCategory(null)}>
                Limpiar focus
              </button>
            ) : null}
          </div>
        </div>

        {!categoryTableRows.length ? (
          <p className="muted">Sin filas de categorías.</p>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Categoría</th>
                  <th>Gasto mes</th>
                  <th>Gasto total</th>
                  <th>Frecuencia</th>
                  <th>Variación %</th>
                  <th>Mini sparkline</th>
                </tr>
              </thead>
              <tbody>
                {categoryTableRows.map((row) => (
                  <tr key={row.category_id} className={focusCategory === row.category_name ? 'bg-blue-50/60' : ''}>
                    <td>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/categories/${row.category_id}`}
                          className="inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium text-slate-900 no-underline hover:bg-slate-100 hover:underline"
                          title={`Abrir detalle de ${row.category_name}`}
                        >
                          {row.category_name} <ArrowUpRight className="size-3" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => setFocusCategory((prev) => (prev === row.category_name ? null : row.category_name))}
                          className={`rounded-full border px-2 py-1 text-xs font-semibold transition ${
                            focusCategory === row.category_name
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          Focus
                        </button>
                      </div>
                    </td>
                    <td>{formatCurrency(row.month_spend)}</td>
                    <td>{formatCurrency(row.total_spend)}</td>
                    <td>{Math.round(row.frequency)}</td>
                    <td>
                      <span
                        className={
                          row.variation_pct == null
                            ? 'text-muted-foreground'
                            : row.variation_pct > 0
                              ? 'font-semibold text-red-700'
                              : row.variation_pct < 0
                                ? 'font-semibold text-emerald-700'
                                : 'text-muted-foreground'
                        }
                      >
                        {row.variation_pct == null ? 'N/D' : `${row.variation_pct > 0 ? '+' : ''}${row.variation_pct.toFixed(1)}%`}
                      </span>
                    </td>
                    <td>
                      <CategorySparkline values={row.sparkline} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </div>
  );
}
