import type {
  ImportRunResponse,
  ImportJobStatus,
  InboxResponse,
  MonthlyTotal,
  CategoryMonthlySpend,
  CategorySummary,
  CategoryInsight,
  Product,
  ProductReceipt,
  StorePattern,
  ParsePreviewResponse,
  Receipt,
  ReceiptDetail,
  RequeueProcessedResponse,
  ResetDbResponse,
  UnmatchedItem,
  AssignResponse,
  GmailAuthUrl,
  GmailStatus,
  GmailSyncResponse,
  MatchThresholdResponse,
  PriceHistoryPoint,
  CompareStore,
  CategorizationRule,
  CategoryCatalogResetResponse,
  Category,
  Subcategory,
  AssignCategoryResponse
} from './types';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? 'http://127.0.0.1:8000';

async function fetchJson<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { cache: 'no-store' });
  } catch {
    throw new Error(`No se pudo conectar con el backend (${API_BASE}). ¿Está levantado en puerto 8000?`);
  }

  if (!res.ok) {
    throw new Error(`Error ${res.status} en ${path}`);
  }

  return res.json() as Promise<T>;
}

export async function uploadReceipt(file: File): Promise<ReceiptDetail> {
  const formData = new FormData();
  formData.append('file', file);

  const res = await fetch(`${API_BASE}/api/receipts/upload`, {
    method: 'POST',
    body: formData
  });

  if (!res.ok) {
    const payload = await safeJson(res);
    throw new Error(payload?.detail ?? 'No se pudo subir el ticket');
  }

  return res.json();
}

export async function getReceipts(): Promise<Receipt[]> {
  return fetchJson<Receipt[]>('/api/receipts');
}

export async function getReceiptDetail(receiptId: number): Promise<ReceiptDetail> {
  return fetchJson<ReceiptDetail>(`/api/receipts/${receiptId}`);
}

export function getReceiptFileUrl(receiptId: number): string {
  return `${API_BASE}/api/receipts/${receiptId}/file`;
}

export async function getMonthlyTotals(): Promise<MonthlyTotal[]> {
  return fetchJson<MonthlyTotal[]>('/api/stats/monthly');
}

export async function getCategoryMonthlySpending(): Promise<CategoryMonthlySpend[]> {
  return fetchJson<CategoryMonthlySpend[]>('/api/stats/categories/monthly');
}

export async function getCategorySummary(): Promise<CategorySummary[]> {
  return fetchJson<CategorySummary[]>('/api/stats/categories/summary');
}

export async function getCategoryInsights(): Promise<CategoryInsight[]> {
  return fetchJson<CategoryInsight[]>('/api/insights/categories');
}

export async function checkHealth(): Promise<{ status: string; service: string }> {
  return fetchJson<{ status: string; service: string }>('/api/health');
}

export async function getInboxFiles(): Promise<InboxResponse> {
  return fetchJson<InboxResponse>('/api/import/inbox');
}

export async function runInboxImport(): Promise<ImportRunResponse> {
  const res = await fetch(`${API_BASE}/api/import/run`, {
    method: 'POST'
  });

  if (!res.ok) {
    const payload = await safeJson(res);
    throw new Error(payload?.detail ?? 'No se pudo ejecutar la importación batch');
  }

  return res.json();
}

export async function startInboxImportJob(): Promise<ImportJobStatus> {
  const res = await fetch(`${API_BASE}/api/import/run-async`, { method: 'POST' });
  if (!res.ok) {
    const payload = await safeJson(res);
    throw new Error(payload?.detail ?? 'No se pudo iniciar importación');
  }
  return res.json();
}

export async function getInboxImportJobStatus(jobId: string): Promise<ImportJobStatus> {
  return fetchJson<ImportJobStatus>(`/api/import/run-status/${jobId}`);
}

export async function resetDatabase(): Promise<ResetDbResponse> {
  const res = await fetch(`${API_BASE}/api/admin/reset-db`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ confirm: true })
  });

  if (!res.ok) {
    const payload = await safeJson(res);
    throw new Error(payload?.detail ?? 'No se pudo borrar la base de datos');
  }

  return res.json();
}

export async function requeueProcessedToInbox(): Promise<RequeueProcessedResponse> {
  const res = await fetch(`${API_BASE}/api/admin/requeue-processed`, {
    method: 'POST'
  });

  if (!res.ok) {
    const payload = await safeJson(res);
    throw new Error(payload?.detail ?? 'No se pudieron mover archivos a inbox');
  }

  return res.json();
}

export async function getProducts(): Promise<Product[]> {
  return fetchJson<Product[]>('/api/products');
}

export async function getUncategorizedProducts(): Promise<Product[]> {
  return fetchJson<Product[]>('/api/products/uncategorized');
}

export async function getProductById(productId: number): Promise<Product> {
  return fetchJson<Product>(`/api/products/${productId}`);
}

export async function createProduct(payload: {
  name: string;
  brand?: string;
  default_unit?: string;
  default_size?: string;
}): Promise<Product> {
  const res = await fetch(`${API_BASE}/api/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo crear producto');
  }
  return res.json();
}

export async function getProductReceipts(productId: number): Promise<ProductReceipt[]> {
  return fetchJson<ProductReceipt[]>(`/api/products/${productId}/receipts`);
}

export async function getProductPriceHistory(productId: number): Promise<PriceHistoryPoint[]> {
  return fetchJson<PriceHistoryPoint[]>(`/api/products/${productId}/price-history`);
}

export async function getProductStoreComparison(productId: number, months = 6): Promise<CompareStore[]> {
  const params = new URLSearchParams({ product_id: String(productId), months: String(months) });
  return fetchJson<CompareStore[]>(`/api/compare?${params.toString()}`);
}

export async function getCategories(): Promise<Category[]> {
  return fetchJson<Category[]>('/api/categories');
}

export async function getSubcategories(categoryId?: number): Promise<Subcategory[]> {
  const path = categoryId ? `/api/subcategories?category_id=${categoryId}` : '/api/subcategories';
  return fetchJson<Subcategory[]>(path);
}

export async function getCategorizationRules(): Promise<CategorizationRule[]> {
  return fetchJson<CategorizationRule[]>('/api/products/categorization-rules');
}

export async function resetCategoryCatalog(): Promise<CategoryCatalogResetResponse> {
  const res = await fetch(`${API_BASE}/api/categories/reset-catalog`, { method: 'POST' });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo resetear catálogo de categorías');
  }
  return res.json();
}

export async function assignProductCategory(
  productId: number,
  payload: { category_id?: number | null; subcategory_id?: number | null }
): Promise<AssignCategoryResponse> {
  const res = await fetch(`${API_BASE}/api/products/${productId}/assign-category`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo asignar categoría');
  }
  return res.json();
}

export async function bulkAssignProductCategory(payload: {
  product_ids: number[];
  category_id?: number | null;
  subcategory_id?: number | null;
}): Promise<AssignCategoryResponse> {
  const res = await fetch(`${API_BASE}/api/products/bulk-assign-category`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo asignar categoría en lote');
  }
  return res.json();
}

export async function getUnmatchedItems(): Promise<UnmatchedItem[]> {
  return fetchJson<UnmatchedItem[]>('/api/items/unmatched');
}

export async function assignItemProduct(itemId: number, productId: number): Promise<AssignResponse> {
  const res = await fetch(`${API_BASE}/api/items/${itemId}/assign-product`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ product_id: productId })
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo asignar producto');
  }
  return res.json();
}

export async function createAlias(payload: { alias_text: string; product_id: number }): Promise<{ status: string }> {
  const res = await fetch(`${API_BASE}/api/aliases`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo crear alias');
  }
  return res.json();
}

export async function getPatterns(): Promise<StorePattern[]> {
  return fetchJson<StorePattern[]>('/api/patterns');
}

export async function savePattern(payload: {
  store_name: string;
  start_marker?: string;
  end_marker?: string;
}): Promise<StorePattern> {
  const res = await fetch(`${API_BASE}/api/patterns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo guardar patrón');
  }
  return res.json();
}

export async function deletePattern(patternId: number): Promise<void> {
  const res = await fetch(`${API_BASE}/api/patterns/${patternId}`, { method: 'DELETE' });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo borrar patrón');
  }
}

export async function previewPatternParse(payload: {
  file: File;
  store_name?: string;
  start_marker?: string;
  end_marker?: string;
}): Promise<ParsePreviewResponse> {
  const form = new FormData();
  form.append('file', payload.file);
  if (payload.store_name) form.append('store_name', payload.store_name);
  if (payload.start_marker) form.append('start_marker', payload.start_marker);
  if (payload.end_marker) form.append('end_marker', payload.end_marker);

  const res = await fetch(`${API_BASE}/api/patterns/preview`, {
    method: 'POST',
    body: form
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo ejecutar preview');
  }
  return res.json();
}

export async function getGmailStatus(): Promise<GmailStatus> {
  return fetchJson<GmailStatus>('/api/integrations/gmail/status');
}

export async function getGmailAuthUrl(): Promise<GmailAuthUrl> {
  return fetchJson<GmailAuthUrl>('/api/integrations/gmail/auth-url');
}

export async function runGmailSync(query?: string, maxMessages?: number): Promise<GmailSyncResponse> {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (typeof maxMessages === 'number' && Number.isFinite(maxMessages)) {
    params.set('max_messages', String(maxMessages));
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await fetch(`${API_BASE}/api/integrations/gmail/sync${qs}`, {
    method: 'POST'
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo sincronizar Gmail');
  }
  return res.json();
}

export async function disconnectGmail(): Promise<{ status: string }> {
  const res = await fetch(`${API_BASE}/api/integrations/gmail/disconnect`, {
    method: 'POST'
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo desconectar Gmail');
  }
  return res.json();
}

export async function getMatchThreshold(): Promise<MatchThresholdResponse> {
  return fetchJson<MatchThresholdResponse>('/api/settings/match-threshold');
}

export async function saveMatchThreshold(threshold: number): Promise<MatchThresholdResponse> {
  const res = await fetch(`${API_BASE}/api/settings/match-threshold`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ threshold })
  });
  if (!res.ok) {
    const body = await safeJson(res);
    throw new Error(body?.detail ?? 'No se pudo guardar el umbral');
  }
  return res.json();
}

async function safeJson(res: Response): Promise<any | null> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
