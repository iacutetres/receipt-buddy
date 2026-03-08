from datetime import date, datetime

from pydantic import BaseModel


class ReceiptLineOut(BaseModel):
    id: int
    line_text: str

    model_config = {"from_attributes": True}


class ReceiptOut(BaseModel):
    id: int
    created_at: datetime
    store: str | None
    date: date | None
    total: float | None
    currency: str | None
    filename: str

    model_config = {"from_attributes": True}


class ReceiptDetailOut(ReceiptOut):
    ocr_text: str | None
    lines: list[ReceiptLineOut]


class MonthlyTotalOut(BaseModel):
    month: str
    total: float


class ReceiptItemOut(BaseModel):
    id: int
    raw_line: str
    raw_desc: str | None
    description: str | None
    quantity: float | None
    unit: str | None
    amount: float | None
    unit_price: float | None
    is_adjustment: bool
    product_id: int | None
    match_score: float | None
    match_threshold: float | None
    unit_kind: str | None
    unit_amount_base: int | None
    unit_price_norm: float | None

    model_config = {"from_attributes": True}


class ReceiptDetailWithItemsOut(ReceiptDetailOut):
    items: list[ReceiptItemOut]


class ProductCreateIn(BaseModel):
    name: str
    brand: str | None = None
    default_unit: str | None = None
    default_size: str | None = None
    sale_mode: str | None = None


class ProductOut(BaseModel):
    id: int
    name: str
    brand: str | None
    default_unit: str | None
    default_size: str | None
    sale_mode: str
    category_id: int | None = None
    subcategory_id: int | None = None
    category_name: str | None = None
    subcategory_name: str | None = None
    suggested_category_id: int | None = None
    suggested_subcategory_id: int | None = None
    suggested_category_name: str | None = None
    suggested_subcategory_name: str | None = None
    suggestion_confidence: float | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ProductStatsOut(ProductOut):
    items_count: float
    total_spend: float
    total_weight_kg: float | None = None
    has_low_score: bool = False
    min_match_score: float | None = None


class ProductReceiptOut(BaseModel):
    receipt_id: int
    store: str | None
    date: date | None
    filename: str
    receipt_total: float | None
    item_count: float
    product_spend: float
    total_weight_kg: float | None = None
    price_per_kg: float | None = None
    unit_price: float | None = None
    unit_price_unit: str | None = None
    match_threshold: float | None = None
    match_score: float | None = None
    line_names: str | None = None


class AliasCreateIn(BaseModel):
    alias_text: str
    product_id: int


class AssignProductIn(BaseModel):
    product_id: int


class CategoryOut(BaseModel):
    id: int
    name: str
    icon: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class SubcategoryOut(BaseModel):
    id: int
    name: str
    category_id: int
    created_at: datetime

    model_config = {"from_attributes": True}


class AssignCategoryIn(BaseModel):
    category_id: int | None = None
    subcategory_id: int | None = None


class BulkAssignCategoryIn(BaseModel):
    product_ids: list[int]
    category_id: int | None = None
    subcategory_id: int | None = None


class CategorizationRuleOut(BaseModel):
    category_name: str
    subcategory_name: str | None = None
    keywords: list[str]
    confidence: float


class CategoryCatalogResetOut(BaseModel):
    status: str
    categories_before: int
    subcategories_before: int
    products_reset: int
    categories_after: int
    subcategories_after: int
    products_total: int
    products_recategorized: int
    products_uncategorized_after: int


class CategoryMonthlySpendOut(BaseModel):
    month: str
    category_id: int
    category_name: str
    spend: float


class CategorySummaryOut(BaseModel):
    category_id: int
    category_name: str
    month_spend: float
    total_spend: float
    frequency: float
    variation_pct: float | None = None
    sparkline: list[float]


class CategoryInsightOut(BaseModel):
    type: str
    category_id: int | None = None
    category_name: str | None = None
    metric: str
    change: float | None = None
    description: str
    severity: str


class UnmatchedItemOut(BaseModel):
    id: int
    raw_desc: str | None
    description: str | None
    amount: float | None
    store: str | None
    date: date | None
    receipt_id: int


class CompareStoreOut(BaseModel):
    store: str
    min_price: float | None
    avg_price: float | None
    last_price: float | None
    last_date: date | None


class PriceHistoryPointOut(BaseModel):
    store: str
    date: date
    unit_price_norm: float


class StorePatternIn(BaseModel):
    store_name: str
    start_marker: str | None = None
    end_marker: str | None = None


class StorePatternOut(BaseModel):
    id: int
    store_name: str
    start_marker: str | None
    end_marker: str | None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ParsePreviewItemOut(BaseModel):
    description: str | None
    quantity: float | None
    unit: str | None
    unit_price: float | None
    amount: float | None
    raw_line: str


class ParsePreviewOut(BaseModel):
    store_name: str | None
    purchase_date: date | None
    total_amount: float | None
    currency: str
    applied_pattern_store: str | None
    applied_pattern_source: str | None
    applied_start_marker: str | None
    applied_end_marker: str | None
    items: list[ParsePreviewItemOut]


class GmailStatusOut(BaseModel):
    enabled: bool
    connected: bool
    email: str | None = None
    expires_at: datetime | None = None
    last_sync_at: datetime | None = None
    last_error: str | None = None
    redirect_uri: str | None = None


class GmailAuthUrlOut(BaseModel):
    auth_url: str


class GmailSyncOut(BaseModel):
    status: str
    query: str
    messages_scanned: int
    downloaded_files: int
    errors: int
    files: list[str]


class MatchThresholdOut(BaseModel):
    threshold: float


class MatchThresholdIn(BaseModel):
    threshold: float
