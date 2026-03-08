'use client';

import Link from 'next/link';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Package2, ReceiptText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { TrendChart } from '../../components/charts/trend-chart';
import { checkHealth, getMonthlyTotals, getProducts, getReceipts } from '../../lib/api';
import type { MonthlyTotal, Product, Receipt } from '../../lib/types';

function getLast12Months(): string[] {
  const now = new Date();
  const months: string[] = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = `${d.getMonth() + 1}`.padStart(2, '0');
    months.push(`${y}-${m}`);
  }
  return months;
}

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

function formatCompactCurrency(value: number) {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

function compareReceiptDateDesc(a: Receipt, b: Receipt) {
  const ad = new Date(a.date ?? a.created_at).getTime();
  const bd = new Date(b.date ?? b.created_at).getTime();
  return bd - ad;
}

export default function DashboardPage() {
  const [monthly, setMonthly] = useState<MonthlyTotal[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(false);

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

        const [monthlyData, receiptsData, productsData] = await Promise.all([
          getMonthlyTotals(),
          getReceipts(),
          getProducts(),
        ]);

        setMonthly(monthlyData);
        setReceipts(receiptsData);
        setProducts(productsData);
      } catch (error) {
        setBackendOnline(false);
        setErrorMessage(error instanceof Error ? error.message : 'No se pudo cargar el dashboard');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  const filledMonthly = useMemo(() => {
    const monthTotals = new Map<string, number>();
    for (const item of monthly) {
      monthTotals.set(item.month, (monthTotals.get(item.month) ?? 0) + item.total);
    }

    return getLast12Months().map((month) => ({
      month,
      label: monthLabel(month),
      total: monthTotals.get(month) ?? 0,
    }));
  }, [monthly]);

  const currentMonth = filledMonthly[filledMonthly.length - 1];
  const previousMonth = filledMonthly[filledMonthly.length - 2];

  const monthVariation = useMemo(() => {
    if (!currentMonth || !previousMonth) return null;
    if (previousMonth.total === 0) {
      return currentMonth.total > 0 ? 100 : 0;
    }
    return ((currentMonth.total - previousMonth.total) / previousMonth.total) * 100;
  }, [currentMonth, previousMonth]);

  const currentMonthTickets = useMemo(() => {
    if (!currentMonth) return 0;
    return receipts.filter((r) => r.date?.startsWith(currentMonth.month)).length;
  }, [receipts, currentMonth]);

  const topProduct = useMemo(() => {
    if (products.length === 0) return null;
    return [...products].sort((a, b) => b.items_count - a.items_count)[0] ?? null;
  }, [products]);

  const recentMostExpensive = useMemo(() => {
    if (receipts.length === 0) return null;
    const latest = [...receipts].sort(compareReceiptDateDesc).slice(0, 20);
    return (
      latest
        .filter((r) => r.total != null)
        .sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0] ?? null
    );
  }, [receipts]);

  const anomalyInsight = useMemo(() => {
    if (filledMonthly.length < 3 || !currentMonth) return null;
    const values = filledMonthly.map((m) => m.total);
    const mean = values.reduce((acc, value) => acc + value, 0) / values.length;
    const variance = values.reduce((acc, value) => acc + (value - mean) ** 2, 0) / values.length;
    const stdDev = Math.sqrt(variance);
    if (stdDev === 0) return null;

    const zScore = (currentMonth.total - mean) / stdDev;
    if (zScore >= 1.8) {
      return `Pico de gasto detectado en ${monthLabel(currentMonth.month)} (${zScore.toFixed(1)}σ sobre media).`;
    }
    if (zScore <= -1.8) {
      return `Caída de gasto marcada en ${monthLabel(currentMonth.month)} (${Math.abs(zScore).toFixed(1)}σ bajo media).`;
    }
    return 'No se detectan anomalías fuertes en el patrón mensual.';
  }, [filledMonthly, currentMonth]);

  const recentReceipts = useMemo(() => {
    return [...receipts].sort(compareReceiptDateDesc).slice(0, 8);
  }, [receipts]);

  const monthlyTrendData = useMemo(
    () =>
      filledMonthly.map((row) => ({
        x: row.month,
        label: row.label,
        value: row.total,
      })),
    [filledMonthly]
  );

  const chartHasData = monthlyTrendData.some((m) => m.value > 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2>Dashboard</h2>
          <p className="muted">Vista ejecutiva general de gasto y actividad.</p>
        </div>
        <div className={`status-chip ${backendOnline ? 'ok' : 'down'}`}>
          <span className="status-dot" />
          {backendOnline ? 'Online' : 'Offline'}
        </div>
      </div>

      {errorMessage ? <p className="error">{errorMessage}</p> : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <article className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Gasto mes</p>
          <p className="text-3xl font-semibold">{formatCurrency(currentMonth?.total ?? 0)}</p>
          <p className="muted">{currentMonth ? monthLabel(currentMonth.month) : 'Sin datos'}</p>
        </article>

        <article className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Variación mensual</p>
          <div className="flex items-center gap-2">
            {monthVariation != null && monthVariation >= 0 ? (
              <ArrowUpRight className="size-5 text-red-600" />
            ) : (
              <ArrowDownRight className="size-5 text-emerald-600" />
            )}
            <p className="text-3xl font-semibold">
              {monthVariation == null ? 'N/D' : `${monthVariation > 0 ? '+' : ''}${monthVariation.toFixed(1)}%`}
            </p>
          </div>
          <p className="muted">Vs mes anterior</p>
        </article>

        <article className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Nº tickets</p>
          <div className="flex items-center gap-2">
            <ReceiptText className="size-5 text-primary" />
            <p className="text-3xl font-semibold">{currentMonthTickets}</p>
          </div>
          <p className="muted">Tickets en el mes actual</p>
        </article>

        <article className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Productos únicos</p>
          <div className="flex items-center gap-2">
            <Package2 className="size-5 text-primary" />
            <p className="text-3xl font-semibold">{products.length}</p>
          </div>
          <p className="muted">Catálogo vinculado</p>
        </article>
      </section>

      <section className="card">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="no-margin">Spending trend mensual</h3>
            <p className="muted">Últimos 12 meses</p>
          </div>
          <p className="text-sm font-medium text-muted-foreground">
            Acumulado: {formatCompactCurrency(filledMonthly.reduce((acc, x) => acc + x.total, 0))}
          </p>
        </div>

        {loading ? <p className="muted">Cargando tendencia...</p> : null}
        {!loading && !chartHasData ? (
          <div className="grid h-72 place-items-center rounded-lg border border-dashed border-border bg-muted/30 text-center">
            <div>
              <p className="font-medium">Sin datos de gasto todavía</p>
              <p className="muted">Importa tickets para ver la evolución mensual.</p>
            </div>
          </div>
        ) : null}

        {!loading && chartHasData ? (
          <TrendChart
            data={monthlyTrendData}
            metricType="spending"
            unit=""
            showBaseline
            showRollingAvg
            showShare={false}
            compareVsTotal={false}
            highlightEntity="Gasto mensual"
            height={320}
          />
        ) : null}
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <article className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Producto más comprado</p>
          {topProduct ? (
            <>
              <p className="text-lg font-semibold leading-tight">{topProduct.name}</p>
              <p className="muted">{topProduct.items_count.toFixed(0)} unidades registradas</p>
            </>
          ) : (
            <p className="muted">Sin productos vinculados aún.</p>
          )}
        </article>

        <article className="card space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Compra más cara reciente</p>
          {recentMostExpensive ? (
            <>
              <p className="text-lg font-semibold">{formatCurrency(recentMostExpensive.total ?? 0)}</p>
              <p className="muted">
                {recentMostExpensive.store ?? 'Tienda N/D'} · {recentMostExpensive.date ?? 'Fecha N/D'}
              </p>
            </>
          ) : (
            <p className="muted">No hay tickets suficientes.</p>
          )}
        </article>

        <article className="card space-y-2 md:col-span-2 xl:col-span-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Anomalía detectada</p>
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 text-amber-500" />
            <p className="text-sm leading-relaxed text-foreground">{anomalyInsight ?? 'Sin señales anómalas por ahora.'}</p>
          </div>
        </article>
      </section>

      <section className="card">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="no-margin">Recent receipts</h3>
          <Link href="/receipts">Ver todos</Link>
        </div>

        {loading ? <p className="muted">Cargando tickets...</p> : null}

        {!loading && recentReceipts.length === 0 ? (
          <div className="grid h-40 place-items-center rounded-lg border border-dashed border-border bg-muted/30 text-center">
            <div>
              <p className="font-medium">Aún no hay tickets recientes</p>
              <p className="muted">Sube un ticket para empezar a construir historial.</p>
            </div>
          </div>
        ) : null}

        {!loading && recentReceipts.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Fecha</th>
                <th>Tienda</th>
                <th>Total</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {recentReceipts.map((receipt) => (
                <tr key={receipt.id}>
                  <td>{receipt.id}</td>
                  <td>{receipt.date ?? 'N/D'}</td>
                  <td>{receipt.store ?? 'N/D'}</td>
                  <td>{receipt.total != null ? formatCurrency(receipt.total) : 'N/D'}</td>
                  <td>
                    <Link href={`/ticket/${receipt.id}`}>Abrir</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </div>
  );
}
