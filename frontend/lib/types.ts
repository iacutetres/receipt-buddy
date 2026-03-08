export type Receipt = {
  id: number;
  created_at: string;
  store: string | null;
  date: string | null;
  total: number | null;
  currency: string | null;
  filename: string;
};

export type ReceiptLine = {
  id: number;
  line_text: string;
};

export type ReceiptItem = {
  id: number;
  raw_line: string;
  raw_desc: string | null;
  description: string | null;
  quantity: number | null;
  unit: string | null;
  amount: number | null;
  unit_price: number | null;
  is_adjustment: boolean;
  product_id: number | null;
  match_score: number | null;
  match_threshold: number | null;
  unit_kind: string | null;
  unit_amount_base: number | null;
  unit_price_norm: number | null;
};

export type ReceiptDetail = Receipt & {
  ocr_text: string | null;
  lines: ReceiptLine[];
  items: ReceiptItem[];
};

export type MonthlyTotal = {
  month: string;
  total: number;
};

export type CategoryMonthlySpend = {
  month: string;
  category_id: number;
  category_name: string;
  spend: number;
};

export type CategorySummary = {
  category_id: number;
  category_name: string;
  month_spend: number;
  total_spend: number;
  frequency: number;
  variation_pct: number | null;
  sparkline: number[];
};

export type CategoryInsight = {
  type: string;
  category_id: number | null;
  category_name: string | null;
  metric: string;
  change: number | null;
  description: string;
  severity: 'info' | 'success' | 'warning' | 'critical';
};

export type InboxFile = {
  name: string;
  size_bytes: number;
  modified_at: string;
};

export type InboxResponse = {
  folder: string;
  supported_extensions: string[];
  count: number;
  files: InboxFile[];
};

export type ImportRunResponse = {
  folder: string;
  summary: {
    scanned: number;
    imported: number;
    duplicates: number;
    errors: number;
  };
};

export type ImportJobStatus = {
  job_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  started_at: string;
  finished_at: string | null;
  total: number;
  processed: number;
  imported: number;
  duplicates: number;
  errors: number;
  current_file: string | null;
  error: string | null;
};

export type ResetDbResponse = {
  status: string;
  deleted_receipts: number;
  deleted_lines: number;
  deleted_items?: number;
  deleted_products?: number;
  deleted_aliases?: number;
  deleted_patterns?: number;
  message: string;
};

export type RequeueProcessedResponse = {
  status: string;
  moved: number;
  skipped: number;
  errors: number;
  from: string;
  to: string;
};

export type Product = {
  id: number;
  name: string;
  sale_mode: 'WEIGHTED' | 'UNIT' | 'UNKNOWN';
  brand: string | null;
  default_unit: string | null;
  default_size: string | null;
  category_id: number | null;
  subcategory_id: number | null;
  category_name: string | null;
  subcategory_name: string | null;
  suggested_category_id?: number | null;
  suggested_subcategory_id?: number | null;
  suggested_category_name?: string | null;
  suggested_subcategory_name?: string | null;
  suggestion_confidence?: number | null;
  created_at: string;
  items_count: number;
  total_spend: number;
  total_weight_kg: number | null;
  has_low_score: boolean;
  min_match_score: number | null;
};

export type Category = {
  id: number;
  name: string;
  icon: string | null;
  created_at: string;
};

export type Subcategory = {
  id: number;
  name: string;
  category_id: number;
  created_at: string;
};

export type CategorizationRule = {
  category_name: string;
  subcategory_name: string | null;
  keywords: string[];
  confidence: number;
};

export type CategoryCatalogResetResponse = {
  status: string;
  categories_before: number;
  subcategories_before: number;
  products_reset: number;
  categories_after: number;
  subcategories_after: number;
  products_total: number;
  products_recategorized: number;
  products_uncategorized_after: number;
};

export type ProductReceipt = {
  receipt_id: number;
  store: string | null;
  date: string | null;
  filename: string;
  receipt_total: number | null;
  item_count: number;
  product_spend: number;
  total_weight_kg: number | null;
  price_per_kg: number | null;
  unit_price: number | null;
  unit_price_unit: string | null;
  match_threshold: number | null;
  match_score: number | null;
  line_names: string | null;
};

export type PriceHistoryPoint = {
  store: string;
  date: string;
  unit_price_norm: number;
};

export type CompareStore = {
  store: string;
  min_price: number | null;
  avg_price: number | null;
  last_price: number | null;
  last_date: string | null;
};

export type UnmatchedItem = {
  id: number;
  raw_desc: string | null;
  description: string | null;
  amount: number | null;
  store: string | null;
  date: string | null;
  receipt_id: number;
};

export type AssignResponse = {
  status: string;
  item_id: number;
  product_id: number;
  assigned_count?: number;
};

export type AssignCategoryResponse = {
  status: string;
  product_id?: number;
  updated?: number;
  category_id: number | null;
  subcategory_id: number | null;
};

export type StorePattern = {
  id: number;
  store_name: string;
  start_marker: string | null;
  end_marker: string | null;
  created_at: string;
  updated_at: string;
};

export type ParsePreviewItem = {
  description: string | null;
  quantity: number | null;
  unit: string | null;
  unit_price: number | null;
  amount: number | null;
  raw_line: string;
};

export type ParsePreviewResponse = {
  store_name: string | null;
  purchase_date: string | null;
  total_amount: number | null;
  currency: string;
  applied_pattern_store: string | null;
  applied_pattern_source: 'manual' | 'saved' | null;
  applied_start_marker: string | null;
  applied_end_marker: string | null;
  items: ParsePreviewItem[];
};

export type GmailStatus = {
  enabled: boolean;
  connected: boolean;
  email: string | null;
  expires_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  redirect_uri: string | null;
};

export type GmailAuthUrl = {
  auth_url: string;
};

export type GmailSyncResponse = {
  status: string;
  query: string;
  messages_scanned: number;
  downloaded_files: number;
  errors: number;
  files: string[];
};

export type MatchThresholdResponse = {
  threshold: number;
};
