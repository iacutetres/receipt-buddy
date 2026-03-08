'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import { getCategories, getProductPriceHistory, getProducts, getSubcategories } from '../../lib/api';
import type { Category, PriceHistoryPoint, Product, Subcategory } from '../../lib/types';

type ViewMode = 'list' | 'grid';
type FrequencyFilter = 'all' | 'frequent' | 'regular' | 'rare';
type SpendFilter = 'all' | 'high' | 'medium' | 'low';
type LastBoughtFilter = 'all' | '30d' | '90d' | '180d' | 'old';
type SortOption =
  | 'rising_desc'
  | 'spend_desc'
  | 'spend_asc'
  | 'frequency_desc'
  | 'frequency_asc'
  | 'last_bought_desc'
  | 'last_bought_asc'
  | 'last_price_desc'
  | 'last_price_asc'
  | 'name_asc'
  | 'name_desc';

type ProductViewModel = Product & {
  history: PriceHistoryPoint[];
  frequencyPerMonth: number;
  lastPrice: number | null;
  lastBought: string | null;
  daysSinceLastBought: number | null;
  isRisingPrice: boolean;
  priceChangePct: number | null;
  isNew: boolean;
  isFrequent: boolean;
  badges: string[];
};

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [historyByProduct, setHistoryByProduct] = useState<Record<number, PriceHistoryPoint[]>>({});
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);

  const [query, setQuery] = useState('');
  const [frequencyFilter, setFrequencyFilter] = useState<FrequencyFilter>('all');
  const [spendFilter, setSpendFilter] = useState<SpendFilter>('all');
  const [lastBoughtFilter, setLastBoughtFilter] = useState<LastBoughtFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [subcategoryFilter, setSubcategoryFilter] = useState<string>('all');
  const [sortOption, setSortOption] = useState<SortOption>('rising_desc');
  const [viewMode, setViewMode] = useState<ViewMode>('list');

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await getProducts();
      setProducts(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error cargando productos');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const loadTaxonomy = async () => {
      try {
        const [catData, subData] = await Promise.all([getCategories(), getSubcategories()]);
        setCategories(catData);
        setSubcategories(subData);
      } catch {
        setCategories([]);
        setSubcategories([]);
      }
    };
    void loadTaxonomy();
  }, []);

  useEffect(() => {
    if (products.length === 0) {
      setHistoryByProduct({});
      return;
    }

    let active = true;
    const loadHistory = async () => {
      setHistoryLoading(true);
      const entries = await Promise.all(
        products.map(async (p) => {
          try {
            const history = await getProductPriceHistory(p.id);
            return [p.id, history] as const;
          } catch {
            return [p.id, []] as const;
          }
        })
      );
      if (!active) return;
      setHistoryByProduct(Object.fromEntries(entries));
      setHistoryLoading(false);
    };
    void loadHistory();

    return () => {
      active = false;
    };
  }, [products]);

  const productsView = useMemo<ProductViewModel[]>(() => {
    const today = new Date();
    return products.map((p) => {
      const history = [...(historyByProduct[p.id] ?? [])].sort((a, b) => a.date.localeCompare(b.date));
      const lastPoint = history.at(-1) ?? null;
      const daysSpan = history.length > 1 ? daysBetween(history[0].date, history[history.length - 1].date) : 30;
      const frequencyPerMonth = history.length > 0 ? history.length / Math.max(1, daysSpan / 30.44) : 0;
      const daysSinceLastBought = lastPoint ? daysFromDate(lastPoint.date, today) : null;
      const priceStats = getPriceTrendStats(history.map((point) => point.unit_price_norm));
      const isRisingPrice = priceStats.isRising;
      const isNew = daysFromDate(p.created_at, today) <= 45;
      const isFrequent = frequencyPerMonth >= 3;
      const badges: string[] = [];
      if (isFrequent) badges.push('frequent');
      if (isRisingPrice) badges.push(`rising +${(priceStats.changePct ?? 0).toFixed(1)}%`);
      if (isNew) badges.push('new');

      return {
        ...p,
        history,
        frequencyPerMonth,
        lastPrice: lastPoint?.unit_price_norm ?? null,
        lastBought: lastPoint?.date ?? null,
        daysSinceLastBought,
        isRisingPrice,
        priceChangePct: priceStats.changePct,
        isNew,
        isFrequent,
        badges
      };
    });
  }, [products, historyByProduct]);

  const spendThresholds = useMemo(() => {
    const values = productsView.map((p) => p.total_spend).sort((a, b) => a - b);
    if (values.length === 0) return { high: 0, medium: 0 };
    return {
      high: values[Math.floor(values.length * 0.75)] ?? values[values.length - 1],
      medium: values[Math.floor(values.length * 0.4)] ?? values[0]
    };
  }, [productsView]);

  const topProductIds = useMemo(
    () => new Set(productsView.slice().sort((a, b) => b.total_spend - a.total_spend).slice(0, 3).map((p) => p.id)),
    [productsView]
  );

  const topHighlights = useMemo(
    () => productsView.slice().sort((a, b) => b.total_spend - a.total_spend).slice(0, 3),
    [productsView]
  );

  const filteredAndSortedProducts = useMemo<ProductViewModel[]>(() => {
    const q = query.trim().toLowerCase();
    const filtered = productsView
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .filter((p) => {
        if (frequencyFilter === 'all') return true;
        if (frequencyFilter === 'frequent') return p.frequencyPerMonth >= 3;
        if (frequencyFilter === 'regular') return p.frequencyPerMonth >= 1 && p.frequencyPerMonth < 3;
        return p.frequencyPerMonth < 1;
      })
      .filter((p) => {
        if (spendFilter === 'all') return true;
        if (spendFilter === 'high') return p.total_spend >= spendThresholds.high;
        if (spendFilter === 'medium') {
          return p.total_spend >= spendThresholds.medium && p.total_spend < spendThresholds.high;
        }
        return p.total_spend < spendThresholds.medium;
      })
      .filter((p) => {
        if (lastBoughtFilter === 'all') return true;
        if (p.daysSinceLastBought == null) return false;
        if (lastBoughtFilter === '30d') return p.daysSinceLastBought <= 30;
        if (lastBoughtFilter === '90d') return p.daysSinceLastBought <= 90;
        if (lastBoughtFilter === '180d') return p.daysSinceLastBought <= 180;
        return p.daysSinceLastBought > 180;
      })
      .filter((p) => {
        if (categoryFilter === 'all') return true;
        return p.category_id === Number(categoryFilter);
      })
      .filter((p) => {
        if (subcategoryFilter === 'all') return true;
        return p.subcategory_id === Number(subcategoryFilter);
      });

    return [...filtered].sort((a, b) => {
      switch (sortOption) {
        case 'rising_desc': {
          if (a.isRisingPrice !== b.isRisingPrice) return a.isRisingPrice ? -1 : 1;
          const changeDelta = (b.priceChangePct ?? Number.NEGATIVE_INFINITY) - (a.priceChangePct ?? Number.NEGATIVE_INFINITY);
          if (changeDelta !== 0) return changeDelta;
          return b.total_spend - a.total_spend;
        }
        case 'spend_desc':
          return b.total_spend - a.total_spend;
        case 'spend_asc':
          return a.total_spend - b.total_spend;
        case 'frequency_desc':
          return b.frequencyPerMonth - a.frequencyPerMonth;
        case 'frequency_asc':
          return a.frequencyPerMonth - b.frequencyPerMonth;
        case 'last_bought_desc':
          return (a.daysSinceLastBought ?? Number.POSITIVE_INFINITY) - (b.daysSinceLastBought ?? Number.POSITIVE_INFINITY);
        case 'last_bought_asc':
          return (b.daysSinceLastBought ?? Number.NEGATIVE_INFINITY) - (a.daysSinceLastBought ?? Number.NEGATIVE_INFINITY);
        case 'last_price_desc':
          return (b.lastPrice ?? Number.NEGATIVE_INFINITY) - (a.lastPrice ?? Number.NEGATIVE_INFINITY);
        case 'last_price_asc':
          return (a.lastPrice ?? Number.POSITIVE_INFINITY) - (b.lastPrice ?? Number.POSITIVE_INFINITY);
        case 'name_desc':
          return b.name.localeCompare(a.name, 'es');
        case 'name_asc':
        default:
          return a.name.localeCompare(b.name, 'es');
      }
    });
  }, [productsView, query, frequencyFilter, spendFilter, lastBoughtFilter, spendThresholds, sortOption, categoryFilter, subcategoryFilter]);

  const visibleSubcategories = useMemo(() => {
    if (categoryFilter === 'all') return subcategories;
    return subcategories.filter((s) => s.category_id === Number(categoryFilter));
  }, [subcategories, categoryFilter]);

  return (
    <section className="space-y-4">
      <div className="card">
        <h2>Products</h2>
        <p className="muted">
          Exploración de productos con señales de gasto y precio. {loading ? 'Cargando…' : `Total: ${products.length}`}
        </p>
        <p className="mt-2">
          <Link href="/products/uncategorized">Ver productos sin categoría</Link>
        </p>
      </div>

      {error ? <p className="error">{error}</p> : null}
      {loading ? <p className="muted">Cargando…</p> : null}

      {!loading && topHighlights.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-3">
          {topHighlights.map((p, index) => (
            <article key={p.id} className="rounded-xl border border-sky-200 bg-gradient-to-br from-sky-50 to-cyan-50 p-4">
              <p className="text-xs uppercase tracking-wide text-sky-700">Top {index + 1}</p>
              <Link href={`/products/${p.id}`} className="mt-1 block text-base font-semibold text-slate-900 no-underline hover:underline">
                {p.name}
              </Link>
              <p className="mt-2 text-sm text-slate-600">Gasto acumulado</p>
              <p className="text-2xl font-semibold text-slate-900">{formatMoney(p.total_spend)}</p>
            </article>
          ))}
        </div>
      ) : null}

      {!loading && (
        <div className="sticky top-2 z-10 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
          <div className="grid gap-2 lg:grid-cols-[1.3fr_repeat(5,minmax(0,1fr))_1fr_auto]">
            <input
              className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition focus:border-primary/40 focus:ring-2 focus:ring-primary/20"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products…"
            />

            <select
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={frequencyFilter}
              onChange={(e) => setFrequencyFilter(e.target.value as FrequencyFilter)}
            >
              <option value="all">Frequency: all</option>
              <option value="frequent">Frequent (3+/month)</option>
              <option value="regular">Regular (1-3/month)</option>
              <option value="rare">Rare (&lt;1/month)</option>
            </select>

            <select
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={spendFilter}
              onChange={(e) => setSpendFilter(e.target.value as SpendFilter)}
            >
              <option value="all">Spend: all</option>
              <option value="high">High spend</option>
              <option value="medium">Medium spend</option>
              <option value="low">Low spend</option>
            </select>

            <select
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={lastBoughtFilter}
              onChange={(e) => setLastBoughtFilter(e.target.value as LastBoughtFilter)}
            >
              <option value="all">Last bought: all</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="180d">Last 180 days</option>
              <option value="old">Older than 180 days</option>
            </select>

            <select
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setSubcategoryFilter('all');
              }}
            >
              <option value="all">Category: all</option>
              {categories.map((category) => (
                <option key={category.id} value={String(category.id)}>
                  {category.name}
                </option>
              ))}
            </select>

            <select
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={subcategoryFilter}
              onChange={(e) => setSubcategoryFilter(e.target.value)}
            >
              <option value="all">Subcategory: all</option>
              {visibleSubcategories.map((subcategory) => (
                <option key={subcategory.id} value={String(subcategory.id)}>
                  {subcategory.name}
                </option>
              ))}
            </select>

            <select
              className="rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as SortOption)}
            >
              <option value="rising_desc">Sort: precio subiendo primero</option>
              <option value="spend_desc">Sort: spend (high-low)</option>
              <option value="spend_asc">Sort: spend (low-high)</option>
              <option value="frequency_desc">Sort: frequency (high-low)</option>
              <option value="frequency_asc">Sort: frequency (low-high)</option>
              <option value="last_bought_desc">Sort: last bought (recent-old)</option>
              <option value="last_bought_asc">Sort: last bought (old-recent)</option>
              <option value="last_price_desc">Sort: last price (high-low)</option>
              <option value="last_price_asc">Sort: last price (low-high)</option>
              <option value="name_asc">Sort: name (A-Z)</option>
              <option value="name_desc">Sort: name (Z-A)</option>
            </select>

            <div className="flex rounded-md border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                className={`rounded px-3 py-1.5 text-xs font-semibold ${viewMode === 'list' ? 'bg-slate-900 text-white' : 'bg-transparent text-slate-700'}`}
                onClick={() => setViewMode('list')}
              >
                List
              </button>
              <button
                type="button"
                className={`rounded px-3 py-1.5 text-xs font-semibold ${viewMode === 'grid' ? 'bg-slate-900 text-white' : 'bg-transparent text-slate-700'}`}
                onClick={() => setViewMode('grid')}
              >
                Grid
              </button>
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {filteredAndSortedProducts.length} resultados {historyLoading ? '· actualizando histórico de precios…' : ''}
          </p>
        </div>
      )}

      {!loading && (
        <div className={viewMode === 'grid' ? 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'space-y-2'}>
          {filteredAndSortedProducts.map((p) => (
            <ProductCard key={p.id} product={p} highlight={topProductIds.has(p.id)} mode={viewMode} />
          ))}
        </div>
      )}
    </section>
  );
}

function ProductCard({ product, highlight, mode }: { product: ProductViewModel; highlight: boolean; mode: ViewMode }) {
  const saleModeLabel = product.sale_mode === 'WEIGHTED' ? 'kg' : product.sale_mode === 'UNIT' ? 'ud' : 'n/d';
  return (
    <article
      className={`rounded-xl border bg-white p-4 shadow-sm transition hover:border-slate-300 hover:shadow ${
        product.isRisingPrice
          ? 'border-rose-300 bg-rose-50/40 ring-1 ring-rose-100'
          : highlight
            ? 'border-sky-200 ring-1 ring-sky-100'
            : 'border-slate-200'
      }`}
    >
      <div className={mode === 'list' ? 'grid gap-3 md:grid-cols-[1.4fr_repeat(4,minmax(0,1fr))_140px]' : 'space-y-3'}>
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {highlight ? <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800">top product</span> : null}
            {product.category_name && product.category_id != null ? (
              <Link
                href={`/categories/${product.category_id}`}
                className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 no-underline transition hover:bg-indigo-200 hover:underline"
                title={`Abrir detalle de categoría ${product.category_name}`}
              >
                {product.category_name}
                {product.subcategory_name ? ` / ${product.subcategory_name}` : ''}
              </Link>
            ) : (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">sin categoría</span>
            )}
            {product.badges.map((badge) => (
              <span
                key={badge}
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  badge.startsWith('rising')
                    ? 'bg-rose-100 text-rose-800'
                    : badge === 'frequent'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                }`}
              >
                {badge}
              </span>
            ))}
          </div>
          <Link href={`/products/${product.id}`} className="block truncate text-base font-semibold text-slate-900 no-underline hover:underline">
            {product.name} <span className="text-xs font-medium uppercase text-slate-500">({saleModeLabel})</span>
          </Link>
        </div>

        <Metric label="Gasto total" value={formatMoney(product.total_spend)} />
        <Metric label="Frecuencia compra" value={`${product.frequencyPerMonth.toFixed(1)}/mes`} />
        <Metric label="Último precio" value={product.lastPrice != null ? `${product.lastPrice.toFixed(2)} €/ud` : '-'} />
        <Metric
          label="Última compra"
          value={product.lastBought ? `${formatDateShort(product.lastBought)} (${formatDaysAgo(product.daysSinceLastBought)})` : '-'}
        />

        <div>
          <p className="mb-1 text-[11px] uppercase tracking-wide text-slate-500">Tendencia precio</p>
          <Sparkline values={product.history.map((point) => point.unit_price_norm)} rising={product.isRisingPrice} />
        </div>
      </div>
    </article>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function Sparkline({ values, rising }: { values: number[]; rising: boolean }) {
  if (values.length < 2) {
    return <div className="flex h-10 items-center rounded-md bg-slate-50 px-3 text-xs text-slate-400">Sin datos</div>;
  }
  const width = 132;
  const height = 40;
  const padding = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((value, index) => {
    const x = padding + (index * (width - padding * 2)) / (values.length - 1);
    const y = height - padding - ((value - min) / range) * (height - padding * 2);
    return { x, y };
  });
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
  const color = rising ? '#e11d48' : '#0369a1';

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-10 w-full rounded-md bg-slate-50 p-1" role="img" aria-label="Sparkline">
      <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function formatMoney(value: number): string {
  return `${value.toFixed(2)} €`;
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA);
  const b = new Date(dateB);
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000));
}

function daysFromDate(dateInput: string, today: Date): number {
  const date = new Date(dateInput);
  return Math.max(0, Math.round((today.getTime() - date.getTime()) / 86400000));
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

function formatDateShort(dateInput: string): string {
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: '2-digit' }).format(new Date(dateInput));
}

function formatDaysAgo(days: number | null): string {
  if (days == null) return 'N/D';
  if (days === 0) return 'hoy';
  if (days === 1) return '1 día';
  return `${days} días`;
}
