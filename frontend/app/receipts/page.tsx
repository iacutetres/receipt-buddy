'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { getReceiptDetail, getReceipts } from '../../lib/api';
import type { Receipt, ReceiptDetail } from '../../lib/types';

type DetailState = Record<number, ReceiptDetail | null>;

export default function ReceiptsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [detailsById, setDetailsById] = useState<DetailState>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activePreviewId, setActivePreviewId] = useState<number | null>(null);

  const [startDate, setStartDate] = useState(() => searchParams.get('from') ?? '');
  const [endDate, setEndDate] = useState(() => searchParams.get('to') ?? '');
  const [storeFilter, setStoreFilter] = useState(() => searchParams.get('store') ?? 'all');
  const [minAmount, setMinAmount] = useState(() => searchParams.get('min') ?? '');
  const [maxAmount, setMaxAmount] = useState(() => searchParams.get('max') ?? '');

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await getReceipts();
        setReceipts(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cargar la lista de tickets');
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (startDate) params.set('from', startDate);
    if (endDate) params.set('to', endDate);
    if (storeFilter !== 'all') params.set('store', storeFilter);
    if (minAmount.trim() !== '') params.set('min', minAmount.trim());
    if (maxAmount.trim() !== '') params.set('max', maxAmount.trim());
    const query = params.toString();
    const nextUrl = query ? `${pathname}?${query}` : pathname;
    router.replace(nextUrl, { scroll: false });
  }, [startDate, endDate, storeFilter, minAmount, maxAmount, pathname, router]);

  const stores = useMemo(() => {
    const values = new Set<string>();
    receipts.forEach((receipt) => {
      if (receipt.store) values.add(receipt.store);
    });
    return [...values].sort((a, b) => a.localeCompare(b, 'es'));
  }, [receipts]);

  const anomalyThreshold = useMemo(() => {
    const totals = receipts.map((receipt) => receipt.total).filter((value): value is number => value != null);
    if (totals.length < 5) return Number.POSITIVE_INFINITY;
    const mean = totals.reduce((sum, value) => sum + value, 0) / totals.length;
    const variance = totals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / totals.length;
    return mean + Math.sqrt(variance) * 2;
  }, [receipts]);

  const filteredReceipts = useMemo(() => {
    const min = minAmount.trim() === '' ? null : Number(minAmount);
    const max = maxAmount.trim() === '' ? null : Number(maxAmount);
    return [...receipts]
      .filter((receipt) => {
        if (storeFilter !== 'all' && receipt.store !== storeFilter) return false;
        const referenceDate = receipt.date ?? receipt.created_at.slice(0, 10);
        if (startDate && referenceDate < startDate) return false;
        if (endDate && referenceDate > endDate) return false;
        if (min != null && Number.isFinite(min)) {
          if (receipt.total == null || receipt.total < min) return false;
        }
        if (max != null && Number.isFinite(max)) {
          if (receipt.total == null || receipt.total > max) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dateA = a.date ?? a.created_at.slice(0, 10);
        const dateB = b.date ?? b.created_at.slice(0, 10);
        return dateB.localeCompare(dateA);
      });
  }, [receipts, storeFilter, startDate, endDate, minAmount, maxAmount]);

  const groupedByMonth = useMemo(() => {
    const groups = new Map<string, Receipt[]>();
    filteredReceipts.forEach((receipt) => {
      const referenceDate = receipt.date ?? receipt.created_at.slice(0, 10);
      const monthKey = referenceDate.slice(0, 7);
      if (!groups.has(monthKey)) groups.set(monthKey, []);
      groups.get(monthKey)?.push(receipt);
    });
    return [...groups.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month, monthReceipts]) => ({
        month,
        items: monthReceipts,
        monthTotal: monthReceipts.reduce((sum, receipt) => sum + (receipt.total ?? 0), 0)
      }));
  }, [filteredReceipts]);

  const totalsSummary = useMemo(() => {
    const count = filteredReceipts.length;
    const sum = filteredReceipts.reduce((acc, receipt) => acc + (receipt.total ?? 0), 0);
    return { count, sum };
  }, [filteredReceipts]);

  const openPreview = async (receiptId: number) => {
    setActivePreviewId((prev) => (prev === receiptId ? null : receiptId));
    if (detailsById[receiptId] !== undefined) return;
    try {
      const detail = await getReceiptDetail(receiptId);
      setDetailsById((prev) => ({ ...prev, [receiptId]: detail }));
    } catch {
      setDetailsById((prev) => ({ ...prev, [receiptId]: null }));
    }
  };

  return (
    <section className="grid gap-4 lg:grid-cols-[280px_1fr]">
      <aside className="card h-fit lg:sticky lg:top-4">
        <h2>Filters</h2>
        <p className="muted">Date, store y amount</p>

        <div className="mt-3 space-y-3">
          <label className="block text-sm text-slate-600">
            Fecha inicio
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </label>

          <label className="block text-sm text-slate-600">
            Fecha fin
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </label>

          <label className="block text-sm text-slate-600">
            Tienda
            <select
              value={storeFilter}
              onChange={(e) => setStoreFilter(e.target.value)}
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="all">Todas</option>
              {stores.map((store) => (
                <option key={store} value={store}>
                  {store}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm text-slate-600">
            Amount mínimo
            <input
              type="number"
              min="0"
              step="0.01"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value)}
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </label>

          <label className="block text-sm text-slate-600">
            Amount máximo
            <input
              type="number"
              min="0"
              step="0.01"
              value={maxAmount}
              onChange={(e) => setMaxAmount(e.target.value)}
              className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          </label>
        </div>
      </aside>

      <div className="space-y-4">
        <div className="card flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2>Receipts activity feed</h2>
            <p className="muted">
              {loading ? 'Cargando…' : `${totalsSummary.count} tickets · ${formatMoney(totalsSummary.sum)} total filtrado`}
            </p>
            {!loading && Number.isFinite(anomalyThreshold) ? (
              <p className="mt-1 inline-flex items-center rounded-full border border-rose-200 bg-rose-100 px-2.5 py-1 text-sm font-semibold text-rose-800">
                Umbral anomalía: {formatMoney(anomalyThreshold)}
              </p>
            ) : null}
          </div>
          <Link href="/dashboard">Ir a dashboard</Link>
        </div>

        {error ? <p className="error">{error}</p> : null}
        {loading ? <p className="muted">Cargando...</p> : null}

        {!loading && groupedByMonth.length === 0 ? (
          <article className="card">
            <p className="muted">No hay tickets con los filtros actuales.</p>
          </article>
        ) : null}

        {!loading && groupedByMonth.length > 0 ? (
          <div className="space-y-4">
            {groupedByMonth.map((group) => (
              <section key={group.month} className="space-y-2">
                <header className="sticky top-2 z-10 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 shadow-sm backdrop-blur">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-slate-900">{formatMonth(group.month)}</h3>
                    <span className="text-xs font-medium text-slate-500">{formatMoney(group.monthTotal)} month total</span>
                  </div>
                </header>

                <div className="space-y-2">
                  {group.items.map((receipt) => {
                    const isOpen = activePreviewId === receipt.id;
                    const referenceDate = receipt.date ?? receipt.created_at.slice(0, 10);
                    const anomaly = isAnomalyReceipt(receipt, anomalyThreshold);
                    const detail = detailsById[receipt.id];
                    const detailLoading = isOpen && detailsById[receipt.id] === undefined;
                    return (
                      <article
                        key={receipt.id}
                        className={`rounded-xl border p-3 shadow-sm ${
                          anomaly ? 'border-rose-200 bg-rose-50/70' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="relative pl-5">
                          <span className={`absolute left-0 top-1 h-2.5 w-2.5 rounded-full ${anomaly ? 'bg-rose-600' : 'bg-sky-600'}`} />
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Link href={`/ticket/${receipt.id}`} className="text-sm font-semibold no-underline hover:underline">
                                  #{receipt.id}
                                </Link>
                                <span className="text-sm text-slate-700">{receipt.store ?? 'N/D'}</span>
                                {anomaly ? (
                                  <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                                    anomalía
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-1 text-sm text-slate-500">{receipt.filename}</p>
                              <p className="mt-1 text-xs text-slate-500">{referenceDate}</p>
                            </div>

                            <div className="text-right">
                              <p className="text-sm font-semibold text-slate-900">
                                {receipt.total != null ? formatMoney(receipt.total) : 'Total N/D'}
                              </p>
                              <p className="text-xs text-slate-500">Inline total</p>
                            </div>
                          </div>

                          <div className="mt-2">
                            <button
                              type="button"
                              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                              onClick={() => void openPreview(receipt.id)}
                            >
                              {isOpen ? 'Ocultar quick preview' : 'Quick preview'}
                            </button>
                          </div>

                          {isOpen ? (
                            <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                              {detailLoading ? <p className="muted">Cargando preview…</p> : null}
                              {!detailLoading && detail == null ? <p className="muted">No se pudo cargar el detalle.</p> : null}
                              {!detailLoading && detail ? (
                                <div className="space-y-1 text-sm text-slate-700">
                                  <p>
                                    <strong>Items:</strong> {detail.items.length}
                                  </p>
                                  <p>
                                    <strong>Líneas OCR:</strong> {detail.lines.length}
                                  </p>
                                  <p>
                                    <strong>Total:</strong> {detail.total != null ? formatMoney(detail.total) : 'N/D'}
                                  </p>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function isAnomalyReceipt(receipt: Receipt, threshold: number): boolean {
  if (receipt.total == null || receipt.store == null || receipt.date == null) return true;
  if (receipt.total >= threshold) return true;
  return false;
}

function formatMonth(month: string): string {
  const [year, m] = month.split('-');
  const date = new Date(Number(year), Number(m) - 1, 1);
  return new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(date);
}

function formatMoney(value: number): string {
  return `${value.toFixed(2)} €`;
}
