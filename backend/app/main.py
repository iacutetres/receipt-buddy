from __future__ import annotations

import hashlib
import mimetypes
import os
import tempfile
import threading
from dataclasses import asdict
from datetime import date, datetime
from pathlib import Path
import shutil
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from .category_insights import generate_category_insights, get_category_monthly_spending, get_category_summaries
from .database import get_db
from .db_init import initialize_database, reset_category_catalog
from .import_folder import DEFAULT_INBOX_DIR, DEFAULT_PROCESSED_DIR, SUPPORTED_EXTENSIONS, extract_text_auto, import_inbox
from .models import Category, GmailAccount, Product, ProductAlias, Receipt, ReceiptItem, ReceiptLine, StorePattern, Subcategory
from .products.categorization import RULES, suggest_category, suggest_category_assignment
from .parsing.receipt_parser import parse_receipt_text
from .schemas import (
    AliasCreateIn,
    AssignCategoryIn,
    AssignProductIn,
    BulkAssignCategoryIn,
    CategorizationRuleOut,
    CategoryCatalogResetOut,
    CategoryInsightOut,
    CategoryMonthlySpendOut,
    CategoryOut,
    CategorySummaryOut,
    CompareStoreOut,
    GmailAuthUrlOut,
    GmailStatusOut,
    GmailSyncOut,
    MonthlyTotalOut,
    PriceHistoryPointOut,
    ParsePreviewItemOut,
    ParsePreviewOut,
    MatchThresholdIn,
    MatchThresholdOut,
    ProductCreateIn,
    ProductOut,
    ProductReceiptOut,
    ProductStatsOut,
    ReceiptDetailWithItemsOut,
    ReceiptOut,
    StorePatternIn,
    StorePatternOut,
    SubcategoryOut,
    UnmatchedItemOut,
)
from .services.ocr_service import OCRService, OCRServiceError
from .services.gmail_service import (
    GmailConfigError,
    GmailOAuthError,
    build_auth_url,
    create_signed_state,
    download_recent_attachments_to_inbox,
    exchange_code_for_tokens,
    fetch_user_email,
    load_gmail_config,
    refresh_access_token,
    token_expiry_from_response,
    verify_signed_state,
)
from .services.product_matching import create_alias_if_missing, infer_sale_mode, normalize_product_text, normalize_sale_mode
from .services.receipt_ingestion import persist_parsed_receipt
from .services.settings_service import get_match_threshold, set_match_threshold
from .services.store_patterns import (
    find_store_pattern,
    find_store_pattern_for_text,
    parse_receipt_with_store_pattern,
    resolve_store_pattern,
)
from .services.patterns_seed_file import persist_patterns_seed

app = FastAPI(title="receipt-buddy API", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = Path(__file__).resolve().parent.parent
UPLOAD_DIR = BASE_DIR.parent / "data" / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

ocr_service = OCRService(language="spa", engine=os.getenv("OCR_ENGINE", "auto"))


class ResetDbRequest(BaseModel):
    confirm: bool


IMPORT_JOBS_LOCK = threading.Lock()
IMPORT_JOBS: dict[str, dict[str, object]] = {}


def _new_import_job_state() -> dict[str, object]:
    return {
        "status": "queued",
        "started_at": datetime.utcnow().isoformat(),
        "finished_at": None,
        "total": 0,
        "processed": 0,
        "imported": 0,
        "duplicates": 0,
        "errors": 0,
        "current_file": None,
        "error": None,
    }


def _snapshot_import_job(job_id: str) -> dict[str, object]:
    with IMPORT_JOBS_LOCK:
        state = IMPORT_JOBS.get(job_id)
        if state is None:
            raise HTTPException(status_code=404, detail="Import job no encontrado")
        return {"job_id": job_id, **state}


def _has_running_import_job() -> bool:
    with IMPORT_JOBS_LOCK:
        return any(job.get("status") in {"queued", "running"} for job in IMPORT_JOBS.values())


def _run_import_job(job_id: str) -> None:
    with IMPORT_JOBS_LOCK:
        state = IMPORT_JOBS.get(job_id)
        if state is None:
            return
        state["status"] = "running"

    def on_progress(summary, processed: int, total: int, current_file: str | None) -> None:
        with IMPORT_JOBS_LOCK:
            progress_state = IMPORT_JOBS.get(job_id)
            if progress_state is None:
                return
            progress_state["total"] = total
            progress_state["processed"] = processed
            progress_state["imported"] = summary.imported
            progress_state["duplicates"] = summary.duplicates
            progress_state["errors"] = summary.errors
            progress_state["current_file"] = current_file

    try:
        summary = import_inbox(DEFAULT_INBOX_DIR, progress_callback=on_progress)
        with IMPORT_JOBS_LOCK:
            done_state = IMPORT_JOBS.get(job_id)
            if done_state is None:
                return
            done_state["status"] = "completed"
            done_state["finished_at"] = datetime.utcnow().isoformat()
            done_state["total"] = summary.scanned
            done_state["processed"] = summary.scanned
            done_state["imported"] = summary.imported
            done_state["duplicates"] = summary.duplicates
            done_state["errors"] = summary.errors
            done_state["current_file"] = None
    except Exception as exc:
        with IMPORT_JOBS_LOCK:
            failed_state = IMPORT_JOBS.get(job_id)
            if failed_state is None:
                return
            failed_state["status"] = "failed"
            failed_state["finished_at"] = datetime.utcnow().isoformat()
            failed_state["error"] = str(exc)
            failed_state["current_file"] = None


def _get_gmail_account(db: Session) -> GmailAccount | None:
    return db.query(GmailAccount).order_by(GmailAccount.id.asc()).first()


def _upsert_gmail_account(db: Session) -> GmailAccount:
    account = _get_gmail_account(db)
    if account:
        return account
    account = GmailAccount()
    db.add(account)
    db.flush()
    return account


def _gmail_status(db: Session) -> GmailStatusOut:
    account = _get_gmail_account(db)
    try:
        cfg = load_gmail_config()
        enabled = True
        redirect_uri = cfg.redirect_uri
    except GmailConfigError:
        enabled = False
        redirect_uri = None

    return GmailStatusOut(
        enabled=enabled,
        connected=bool(account and account.refresh_token),
        email=account.email if account else None,
        expires_at=account.expires_at if account else None,
        last_sync_at=account.last_sync_at if account else None,
        last_error=account.last_error if account else None,
        redirect_uri=redirect_uri,
    )


def _ensure_access_token(db: Session, account: GmailAccount, cfg) -> str:
    expires_at = account.expires_at
    if account.access_token and (expires_at is None or expires_at > datetime.utcnow()):
        return account.access_token

    if not account.refresh_token:
        raise HTTPException(status_code=400, detail="Cuenta Gmail sin refresh token. Reconecta la cuenta.")

    try:
        token_data = refresh_access_token(cfg, account.refresh_token)
    except GmailOAuthError as exc:
        account.last_error = str(exc)[:1000]
        db.commit()
        raise HTTPException(status_code=400, detail=f"No se pudo refrescar token Gmail: {exc}") from exc

    account.access_token = token_data.get("access_token") or account.access_token
    account.token_type = token_data.get("token_type") or account.token_type
    account.scope = token_data.get("scope") or account.scope
    account.expires_at = token_expiry_from_response(token_data)
    account.last_error = None
    db.commit()
    return account.access_token or ""


def _to_product_out(product: Product) -> ProductOut:
    return ProductOut(
        id=product.id,
        name=product.name,
        brand=product.brand,
        default_unit=product.default_unit,
        default_size=product.default_size,
        sale_mode=normalize_sale_mode(product.sale_mode),
        category_id=product.category_id,
        subcategory_id=product.subcategory_id,
        category_name=product.category.name if product.category else None,
        subcategory_name=product.subcategory.name if product.subcategory else None,
        created_at=product.created_at,
    )


def _find_receipt_file(filename: str) -> Path | None:
    safe_name = Path(filename).name
    if not safe_name:
        return None

    direct_candidates = [UPLOAD_DIR / safe_name, DEFAULT_PROCESSED_DIR / safe_name]
    for candidate in direct_candidates:
        if candidate.exists() and candidate.is_file():
            return candidate

    # Search imported folders recursively.
    for candidate in DEFAULT_PROCESSED_DIR.rglob(safe_name):
        if candidate.is_file():
            return candidate

    # Fallback for renamed collisions (e.g., original.pdf -> original_1.pdf).
    stem = Path(safe_name).stem
    suffix = Path(safe_name).suffix
    if stem and suffix:
        for candidate in DEFAULT_PROCESSED_DIR.rglob(f"{stem}_*{suffix}"):
            if candidate.is_file():
                return candidate

    return None


@app.on_event("startup")
def on_startup() -> None:
    initialize_database()


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "receipt-buddy-api"}


@app.get("/api/settings/match-threshold", response_model=MatchThresholdOut)
def get_match_threshold_setting(db: Session = Depends(get_db)):
    return MatchThresholdOut(threshold=get_match_threshold(db))


@app.post("/api/settings/match-threshold", response_model=MatchThresholdOut)
def set_match_threshold_setting(payload: MatchThresholdIn, db: Session = Depends(get_db)):
    value = set_match_threshold(db, payload.threshold)
    return MatchThresholdOut(threshold=value)


@app.get("/api/integrations/gmail/status", response_model=GmailStatusOut)
def gmail_status(db: Session = Depends(get_db)):
    return _gmail_status(db)


@app.get("/api/integrations/gmail/auth-url", response_model=GmailAuthUrlOut)
def gmail_auth_url():
    try:
        cfg = load_gmail_config()
    except GmailConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    state = create_signed_state(cfg)
    return GmailAuthUrlOut(auth_url=build_auth_url(cfg, state))


@app.get("/api/integrations/gmail/callback")
def gmail_oauth_callback(
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    frontend_redirect = os.getenv("GMAIL_POST_CONNECT_REDIRECT", "http://127.0.0.1:3000/upload")

    if error:
        return RedirectResponse(url=f"{frontend_redirect}?gmail=error", status_code=302)

    if not code or not state:
        raise HTTPException(status_code=400, detail="Faltan parámetros OAuth")

    try:
        cfg = load_gmail_config()
    except GmailConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not verify_signed_state(cfg, state):
        raise HTTPException(status_code=400, detail="State OAuth inválido o expirado")

    try:
        token_data = exchange_code_for_tokens(cfg, code)
    except GmailOAuthError as exc:
        raise HTTPException(status_code=400, detail=f"Error en exchange OAuth: {exc}") from exc

    access_token = token_data.get("access_token")
    refresh_token = token_data.get("refresh_token")
    if not access_token:
        raise HTTPException(status_code=400, detail="Google no devolvió access_token")

    account = _upsert_gmail_account(db)
    account.access_token = access_token
    account.refresh_token = refresh_token or account.refresh_token
    account.token_type = token_data.get("token_type")
    account.scope = token_data.get("scope")
    account.expires_at = token_expiry_from_response(token_data)
    account.last_error = None
    try:
        account.email = fetch_user_email(access_token) or account.email
    except GmailOAuthError:
        pass
    db.commit()

    return RedirectResponse(url=f"{frontend_redirect}?gmail=connected", status_code=302)


@app.post("/api/integrations/gmail/sync", response_model=GmailSyncOut)
def gmail_sync_attachments(
    max_messages: int = Query(default=80, ge=1, le=500),
    q: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    try:
        cfg = load_gmail_config()
    except GmailConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    account = _get_gmail_account(db)
    if not account:
        raise HTTPException(status_code=400, detail="No hay cuenta Gmail conectada")

    access_token = _ensure_access_token(db, account, cfg)
    if not access_token:
        raise HTTPException(status_code=400, detail="No hay access token disponible")

    try:
        result = download_recent_attachments_to_inbox(access_token, max_messages=max_messages, query=q)
    except GmailOAuthError as exc:
        account.last_error = str(exc)[:1000]
        db.commit()
        raise HTTPException(status_code=400, detail=f"Error descargando adjuntos: {exc}") from exc

    account.last_sync_at = datetime.utcnow()
    account.last_error = None
    db.commit()
    return GmailSyncOut(status="ok", **result)


@app.post("/api/integrations/gmail/disconnect")
def gmail_disconnect(db: Session = Depends(get_db)):
    account = _get_gmail_account(db)
    if not account:
        return {"status": "ok"}
    db.delete(account)
    db.commit()
    return {"status": "ok"}


@app.get("/api/patterns", response_model=list[StorePatternOut])
def list_patterns(db: Session = Depends(get_db)):
    return db.query(StorePattern).order_by(StorePattern.store_name.asc()).all()


@app.post("/api/patterns", response_model=StorePatternOut)
def upsert_pattern(payload: StorePatternIn, db: Session = Depends(get_db)):
    store_name = payload.store_name.strip()
    if not store_name:
        raise HTTPException(status_code=400, detail="store_name es obligatorio")

    pattern = db.query(StorePattern).filter(StorePattern.store_name == store_name).first()
    if not pattern:
        pattern = StorePattern(store_name=store_name)
        db.add(pattern)

    pattern.start_marker = payload.start_marker.strip() if payload.start_marker else None
    pattern.end_marker = payload.end_marker.strip() if payload.end_marker else None
    db.commit()
    _sync_patterns_seed_file(db)
    db.refresh(pattern)
    return pattern


@app.delete("/api/patterns/{pattern_id}")
def delete_pattern(pattern_id: int, db: Session = Depends(get_db)):
    pattern = db.query(StorePattern).filter(StorePattern.id == pattern_id).first()
    if not pattern:
        raise HTTPException(status_code=404, detail="Patrón no encontrado")
    db.delete(pattern)
    db.commit()
    _sync_patterns_seed_file(db)
    return {"status": "ok"}


def _sync_patterns_seed_file(db: Session) -> None:
    patterns = db.query(StorePattern).order_by(StorePattern.store_name.asc()).all()
    persist_patterns_seed(patterns)


@app.post("/api/patterns/preview", response_model=ParsePreviewOut)
async def preview_pattern_parse(
    file: UploadFile = File(...),
    store_name: str | None = Form(None),
    start_marker: str | None = Form(None),
    end_marker: str | None = Form(None),
    db: Session = Depends(get_db),
):
    suffix = Path(file.filename or "preview").suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Solo se permiten pdf/jpg/jpeg/png")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Archivo vacío")

    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(content)
        tmp_path = Path(tmp.name)

    try:
        text = extract_text_auto(tmp_path)
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass

    applied_start = start_marker.strip() if start_marker else None
    applied_end = end_marker.strip() if end_marker else None
    applied_pattern_store: str | None = None
    applied_pattern_source: str | None = None

    # Manual markers sent from UI always have priority in preview.
    if applied_start or applied_end:
        applied_pattern_store = store_name.strip() if store_name and store_name.strip() else None
        applied_pattern_source = "manual"
        parsed = parse_receipt_text(text, start_marker=applied_start, end_marker=applied_end)
    else:
        initial = parse_receipt_text(text)
        saved = resolve_store_pattern(
            db,
            text=text,
            store_name_hint=store_name.strip() if store_name and store_name.strip() else None,
            parsed_store_name=initial.store_name,
        )
        if saved and (saved.start_marker or saved.end_marker):
            applied_start = saved.start_marker
            applied_end = saved.end_marker
            applied_pattern_store = saved.store_name
            applied_pattern_source = "saved"
            parsed = parse_receipt_text(text, start_marker=applied_start, end_marker=applied_end)
            parsed.store_name = saved.store_name
        else:
            parsed = initial
    return ParsePreviewOut(
        store_name=parsed.store_name,
        purchase_date=parsed.purchase_date,
        total_amount=parsed.total_amount,
        currency=parsed.currency,
        applied_pattern_store=applied_pattern_store,
        applied_pattern_source=applied_pattern_source,
        applied_start_marker=applied_start,
        applied_end_marker=applied_end,
        items=[
            ParsePreviewItemOut(
                description=i.description,
                quantity=i.quantity,
                unit=i.unit,
                unit_price=i.unit_price,
                amount=i.amount,
                raw_line=i.raw_line,
            )
            for i in parsed.receipt_items
        ],
    )


@app.get("/api/import/inbox")
def list_inbox_files():
    inbox = DEFAULT_INBOX_DIR
    inbox.mkdir(parents=True, exist_ok=True)

    files = []
    for path in sorted(inbox.iterdir()):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED_EXTENSIONS:
            continue
        stat = path.stat()
        files.append(
            {
                "name": path.name,
                "size_bytes": stat.st_size,
                "modified_at": datetime.fromtimestamp(stat.st_mtime).isoformat(),
            }
        )

    return {
        "folder": str(inbox),
        "supported_extensions": sorted(SUPPORTED_EXTENSIONS),
        "count": len(files),
        "files": files,
    }


@app.post("/api/import/run")
def run_import():
    try:
        summary = import_inbox(DEFAULT_INBOX_DIR)
        return {"folder": str(DEFAULT_INBOX_DIR), "summary": asdict(summary)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Error ejecutando import batch: {exc}") from exc


@app.post("/api/import/run-async")
def run_import_async():
    if _has_running_import_job():
        raise HTTPException(status_code=409, detail="Ya hay una importación en curso")

    job_id = uuid4().hex
    with IMPORT_JOBS_LOCK:
        IMPORT_JOBS[job_id] = _new_import_job_state()

    worker = threading.Thread(target=_run_import_job, args=(job_id,), daemon=True)
    worker.start()
    return _snapshot_import_job(job_id)


@app.get("/api/import/run-status/{job_id}")
def get_import_run_status(job_id: str):
    return _snapshot_import_job(job_id)


@app.post("/api/admin/reset-db")
def reset_database(payload: ResetDbRequest, db: Session = Depends(get_db)):
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Confirmación requerida para borrar la BBDD")

    deleted_aliases = db.query(ProductAlias).delete(synchronize_session=False)
    deleted_products = db.query(Product).delete(synchronize_session=False)
    deleted_items = db.query(ReceiptItem).delete(synchronize_session=False)
    deleted_lines = db.query(ReceiptLine).delete(synchronize_session=False)
    deleted_receipts = db.query(Receipt).delete(synchronize_session=False)
    db.commit()

    return {
        "status": "ok",
        "deleted_receipts": deleted_receipts,
        "deleted_lines": deleted_lines,
        "deleted_items": deleted_items,
        "deleted_products": deleted_products,
        "deleted_aliases": deleted_aliases,
        "message": "Base de datos vaciada",
    }


@app.post("/api/admin/requeue-processed")
def requeue_processed_to_inbox():
    inbox = DEFAULT_INBOX_DIR
    processed = DEFAULT_PROCESSED_DIR
    inbox.mkdir(parents=True, exist_ok=True)
    processed.mkdir(parents=True, exist_ok=True)

    moved = 0
    skipped = 0
    errors = 0

    files = [p for p in processed.rglob("*") if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS]
    for src in files:
        try:
            target = inbox / src.name
            if target.exists():
                stem = target.stem
                suffix = target.suffix
                idx = 1
                while True:
                    candidate = inbox / f"{stem}_{idx}{suffix}"
                    if not candidate.exists():
                        target = candidate
                        break
                    idx += 1
            shutil.move(str(src), str(target))
            moved += 1
        except FileNotFoundError:
            skipped += 1
        except Exception:
            errors += 1

    return {
        "status": "ok",
        "moved": moved,
        "skipped": skipped,
        "errors": errors,
        "from": str(processed),
        "to": str(inbox),
    }


@app.post("/api/receipts/upload", response_model=ReceiptDetailWithItemsOut)
async def upload_receipt(file: UploadFile = File(...), db: Session = Depends(get_db)):
    if file.content_type not in {"image/jpeg", "image/png"}:
        raise HTTPException(status_code=400, detail="Solo se permiten archivos jpg/png")

    ext = ".jpg" if file.content_type == "image/jpeg" else ".png"
    safe_filename = f"{uuid4().hex}{ext}"
    file_path = UPLOAD_DIR / safe_filename

    try:
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="Archivo vacío")
        file_hash = hashlib.sha256(content).hexdigest()

        existing = db.query(Receipt).filter(Receipt.file_hash == file_hash).first()
        if existing:
            raise HTTPException(status_code=409, detail=f"Archivo duplicado. Ya existe como receipt id={existing.id}")

        file_path.write_bytes(content)
        ocr_text = ocr_service.extract_text(file_path)
        parsed = parse_receipt_with_store_pattern(db, ocr_text)
        fuzzy_threshold = get_match_threshold(db)

        receipt = persist_parsed_receipt(
            db,
            filename=safe_filename,
            file_hash=file_hash,
            ocr_text=ocr_text,
            parsed=parsed,
            fuzzy_threshold=fuzzy_threshold,
        )
        db.commit()
        db.refresh(receipt)
        return receipt
    except OCRServiceError as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Error subiendo ticket: {exc}") from exc


@app.get("/api/receipts", response_model=list[ReceiptOut])
def list_receipts(db: Session = Depends(get_db)):
    return db.query(Receipt).order_by(Receipt.created_at.desc()).all()


@app.get("/api/receipts/{receipt_id}", response_model=ReceiptDetailWithItemsOut)
def get_receipt(receipt_id: int, db: Session = Depends(get_db)):
    receipt = db.query(Receipt).filter(Receipt.id == receipt_id).first()
    if not receipt:
        raise HTTPException(status_code=404, detail="Ticket no encontrado")
    return receipt


@app.get("/api/receipts/{receipt_id}/file")
def get_receipt_file(receipt_id: int, db: Session = Depends(get_db)):
    receipt = db.query(Receipt).filter(Receipt.id == receipt_id).first()
    if not receipt:
        raise HTTPException(status_code=404, detail="Ticket no encontrado")

    target = _find_receipt_file(receipt.filename)
    if target is None:
        raise HTTPException(status_code=404, detail="Archivo de ticket no encontrado en disco")

    media_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    return FileResponse(
        target,
        media_type=media_type,
        filename=target.name,
        content_disposition_type="inline",
    )


@app.get("/api/stats/monthly", response_model=list[MonthlyTotalOut])
def monthly_stats(db: Session = Depends(get_db)):
    stmt = (
        select(func.strftime("%Y-%m", Receipt.date).label("month"), func.sum(Receipt.total).label("total"))
        .where(Receipt.total.is_not(None), Receipt.date.is_not(None))
        .group_by("month")
        .order_by("month")
    )
    rows = db.execute(stmt).all()
    return [MonthlyTotalOut(month=row.month, total=float(row.total or 0.0)) for row in rows]


@app.get("/api/stats/categories/monthly", response_model=list[CategoryMonthlySpendOut])
def category_monthly_stats(db: Session = Depends(get_db)):
    rows = get_category_monthly_spending(db)
    return [
        CategoryMonthlySpendOut(
            month=row.month,
            category_id=row.category_id,
            category_name=row.category_name,
            spend=row.spend,
        )
        for row in rows
    ]


@app.get("/api/stats/categories/summary", response_model=list[CategorySummaryOut])
def category_summary_stats(db: Session = Depends(get_db)):
    rows = get_category_summaries(db)
    return [
        CategorySummaryOut(
            category_id=row.category_id,
            category_name=row.category_name,
            month_spend=row.month_spend,
            total_spend=row.total_spend,
            frequency=row.frequency,
            variation_pct=row.variation_pct,
            sparkline=row.sparkline,
        )
        for row in rows
    ]


@app.get("/api/insights/categories", response_model=list[CategoryInsightOut])
def category_insights(db: Session = Depends(get_db)):
    rows = generate_category_insights(db)
    return [
        CategoryInsightOut(
            type=row.type,
            category_id=row.category_id,
            category_name=row.category_name,
            metric=row.metric,
            change=row.change,
            description=row.description,
            severity=row.severity,
        )
        for row in rows
    ]


@app.get("/api/categories", response_model=list[CategoryOut])
def list_categories(db: Session = Depends(get_db)):
    return db.query(Category).order_by(Category.name.asc()).all()


@app.get("/api/subcategories", response_model=list[SubcategoryOut])
def list_subcategories(category_id: int | None = Query(default=None, gt=0), db: Session = Depends(get_db)):
    query = db.query(Subcategory)
    if category_id is not None:
        query = query.filter(Subcategory.category_id == category_id)
    return query.order_by(Subcategory.name.asc()).all()


@app.get("/api/products/categorization-rules", response_model=list[CategorizationRuleOut])
def list_categorization_rules():
    sorted_rules = sorted(
        RULES,
        key=lambda rule: (
            rule.category_name.lower(),
            (rule.subcategory_name or "").lower(),
            -rule.confidence,
        ),
    )
    return [
        CategorizationRuleOut(
            category_name=rule.category_name,
            subcategory_name=rule.subcategory_name,
            keywords=list(rule.keywords),
            confidence=rule.confidence,
        )
        for rule in sorted_rules
    ]


@app.post("/api/categories/reset-catalog", response_model=CategoryCatalogResetOut)
def reset_categories_catalog():
    summary = reset_category_catalog()
    return CategoryCatalogResetOut(status="ok", **summary)


def _query_product_stats(db: Session, *, uncategorized_only: bool = False):
    query = (
        db.query(
            Product,
            Category.name.label("category_name"),
            Subcategory.name.label("subcategory_name"),
            func.sum(
                case(
                    (ReceiptItem.id.is_(None), 0.0),
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("items_count"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("total_spend"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", func.coalesce(ReceiptItem.unit_amount_base, 0)),
                    else_=0,
                )
            ).label("total_weight_base"),
            func.max(
                case(
                    (ReceiptItem.match_score.is_(None), 0),
                    (ReceiptItem.match_score < 0.9, 1),
                    else_=0,
                )
            ).label("has_low_score"),
            func.min(ReceiptItem.match_score).label("min_match_score"),
        )
        .outerjoin(Category, Product.category_id == Category.id)
        .outerjoin(Subcategory, Product.subcategory_id == Subcategory.id)
        .outerjoin(ReceiptItem, ReceiptItem.product_id == Product.id)
    )
    if uncategorized_only:
        query = query.filter(Product.category_id.is_(None))
    return query.group_by(Product.id).order_by(Product.name.asc()).all()


@app.get("/api/products", response_model=list[ProductStatsOut])
def list_products(db: Session = Depends(get_db)):
    rows = _query_product_stats(db)

    return [
        ProductStatsOut(
            id=product.id,
            name=product.name,
            brand=product.brand,
            default_unit=product.default_unit,
            default_size=product.default_size,
            sale_mode=normalize_sale_mode(product.sale_mode),
            category_id=product.category_id,
            subcategory_id=product.subcategory_id,
            category_name=category_name,
            subcategory_name=subcategory_name,
            created_at=product.created_at,
            items_count=float(items_count or 0.0),
            total_spend=float(total_spend or 0.0),
            total_weight_kg=(float(total_weight_base) / 1000.0) if (total_weight_base or 0) > 0 else None,
            has_low_score=bool(has_low_score or 0),
            min_match_score=float(min_match_score) if min_match_score is not None else None,
        )
        for product, category_name, subcategory_name, items_count, total_spend, total_weight_base, has_low_score, min_match_score in rows
    ]


@app.get("/api/products/uncategorized", response_model=list[ProductStatsOut])
def list_uncategorized_products(db: Session = Depends(get_db)):
    rows = _query_product_stats(db, uncategorized_only=True)
    output: list[ProductStatsOut] = []
    for product, category_name, subcategory_name, items_count, total_spend, total_weight_base, has_low_score, min_match_score in rows:
        suggestion = suggest_category(product.name)
        resolved = suggest_category_assignment(db, product.name)
        output.append(
            ProductStatsOut(
            id=product.id,
            name=product.name,
            brand=product.brand,
            default_unit=product.default_unit,
            default_size=product.default_size,
            sale_mode=normalize_sale_mode(product.sale_mode),
            category_id=product.category_id,
            subcategory_id=product.subcategory_id,
            category_name=category_name,
            subcategory_name=subcategory_name,
            suggested_category_id=resolved.category_id,
            suggested_subcategory_id=resolved.subcategory_id,
            suggested_category_name=suggestion.category_name,
            suggested_subcategory_name=suggestion.subcategory_name,
            suggestion_confidence=suggestion.confidence,
            created_at=product.created_at,
            items_count=float(items_count or 0.0),
            total_spend=float(total_spend or 0.0),
            total_weight_kg=(float(total_weight_base) / 1000.0) if (total_weight_base or 0) > 0 else None,
            has_low_score=bool(has_low_score or 0),
            min_match_score=float(min_match_score) if min_match_score is not None else None,
        )
        )
    return output


@app.post("/api/products", response_model=ProductOut)
def create_product(payload: ProductCreateIn, db: Session = Depends(get_db)):
    suggestion = suggest_category_assignment(db, payload.name)
    product = Product(
        name=payload.name.strip()[:255],
        brand=payload.brand.strip()[:255] if payload.brand else None,
        default_unit=payload.default_unit,
        default_size=payload.default_size,
        sale_mode=normalize_sale_mode(payload.sale_mode),
        category_id=suggestion.category_id if suggestion.confidence > 0.6 else None,
        subcategory_id=suggestion.subcategory_id if suggestion.confidence > 0.6 else None,
    )
    db.add(product)
    db.commit()
    db.refresh(product)
    return _to_product_out(product)


@app.post("/api/products/{product_id}/assign-category")
def assign_product_category(product_id: int, payload: AssignCategoryIn, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    category_id = payload.category_id
    subcategory_id = payload.subcategory_id

    if category_id is not None:
        category = db.query(Category.id).filter(Category.id == category_id).first()
        if not category:
            raise HTTPException(status_code=404, detail="Categoría no encontrada")
    if subcategory_id is not None:
        subcategory = db.query(Subcategory).filter(Subcategory.id == subcategory_id).first()
        if not subcategory:
            raise HTTPException(status_code=404, detail="Subcategoría no encontrada")
        if category_id is not None and subcategory.category_id != category_id:
            raise HTTPException(status_code=400, detail="La subcategoría no pertenece a la categoría indicada")
        if category_id is None:
            category_id = subcategory.category_id

    product.category_id = category_id
    product.subcategory_id = subcategory_id
    db.commit()
    return {"status": "ok", "product_id": product.id, "category_id": category_id, "subcategory_id": subcategory_id}


@app.post("/api/products/bulk-assign-category")
def bulk_assign_product_category(payload: BulkAssignCategoryIn, db: Session = Depends(get_db)):
    if not payload.product_ids:
        raise HTTPException(status_code=400, detail="product_ids vacío")

    category_id = payload.category_id
    subcategory_id = payload.subcategory_id

    if category_id is not None:
        category = db.query(Category.id).filter(Category.id == category_id).first()
        if not category:
            raise HTTPException(status_code=404, detail="Categoría no encontrada")
    if subcategory_id is not None:
        subcategory = db.query(Subcategory).filter(Subcategory.id == subcategory_id).first()
        if not subcategory:
            raise HTTPException(status_code=404, detail="Subcategoría no encontrada")
        if category_id is not None and subcategory.category_id != category_id:
            raise HTTPException(status_code=400, detail="La subcategoría no pertenece a la categoría indicada")
        if category_id is None:
            category_id = subcategory.category_id

    rows = db.query(Product).filter(Product.id.in_(payload.product_ids)).all()
    for row in rows:
        row.category_id = category_id
        row.subcategory_id = subcategory_id
    db.commit()

    return {
        "status": "ok",
        "updated": len(rows),
        "category_id": category_id,
        "subcategory_id": subcategory_id,
    }


@app.get("/api/products/{product_id}", response_model=ProductStatsOut)
def get_product(product_id: int, db: Session = Depends(get_db)):
    row = (
        db.query(
            Product,
            Category.name.label("category_name"),
            Subcategory.name.label("subcategory_name"),
            func.sum(
                case(
                    (ReceiptItem.id.is_(None), 0.0),
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("items_count"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("total_spend"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", func.coalesce(ReceiptItem.unit_amount_base, 0)),
                    else_=0,
                )
            ).label("total_weight_base"),
            func.max(
                case(
                    (ReceiptItem.match_score.is_(None), 0),
                    (ReceiptItem.match_score < 0.9, 1),
                    else_=0,
                )
            ).label("has_low_score"),
            func.min(ReceiptItem.match_score).label("min_match_score"),
        )
        .outerjoin(Category, Product.category_id == Category.id)
        .outerjoin(Subcategory, Product.subcategory_id == Subcategory.id)
        .outerjoin(ReceiptItem, ReceiptItem.product_id == Product.id)
        .filter(Product.id == product_id)
        .group_by(Product.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    product, category_name, subcategory_name, items_count, total_spend, total_weight_base, has_low_score, min_match_score = row
    return ProductStatsOut(
        id=product.id,
        name=product.name,
        brand=product.brand,
        default_unit=product.default_unit,
        default_size=product.default_size,
        sale_mode=normalize_sale_mode(product.sale_mode),
        category_id=product.category_id,
        subcategory_id=product.subcategory_id,
        category_name=category_name,
        subcategory_name=subcategory_name,
        created_at=product.created_at,
        items_count=float(items_count or 0.0),
        total_spend=float(total_spend or 0.0),
        total_weight_kg=(float(total_weight_base) / 1000.0) if (total_weight_base or 0) > 0 else None,
        has_low_score=bool(has_low_score or 0),
        min_match_score=float(min_match_score) if min_match_score is not None else None,
    )


@app.get("/api/products/{product_id}/receipts", response_model=list[ProductReceiptOut])
def list_product_receipts(product_id: int, db: Session = Depends(get_db)):
    product = db.query(Product.id).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    current_threshold = get_match_threshold(db)
    rows = (
        db.query(
            Receipt.id.label("receipt_id"),
            Receipt.store.label("store"),
            Receipt.date.label("date"),
            Receipt.filename.label("filename"),
            Receipt.total.label("receipt_total"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("item_count"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("product_spend"),
            func.avg(ReceiptItem.match_score).label("avg_match_score"),
            func.group_concat(func.coalesce(ReceiptItem.raw_desc, ReceiptItem.description), " || ").label("line_names"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 0.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("total_quantity_non_weight"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", func.coalesce(ReceiptItem.unit_amount_base, 0)),
                    else_=0,
                )
            ).label("total_weight_base"),
        )
        .join(ReceiptItem, ReceiptItem.receipt_id == Receipt.id)
        .filter(ReceiptItem.product_id == product_id)
        .group_by(Receipt.id)
        .order_by(Receipt.created_at.desc())
        .all()
    )

    return [
        ProductReceiptOut(
            receipt_id=row.receipt_id,
            store=row.store,
            date=row.date,
            filename=row.filename,
            receipt_total=float(row.receipt_total) if row.receipt_total is not None else None,
            item_count=float(row.item_count or 0.0),
            product_spend=float(row.product_spend or 0.0),
            total_weight_kg=(float(row.total_weight_base) / 1000.0) if (row.total_weight_base or 0) > 0 else None,
            price_per_kg=(
                float(row.product_spend) / (float(row.total_weight_base) / 1000.0)
                if (row.total_weight_base or 0) > 0 and row.product_spend is not None
                else None
            ),
            unit_price=(
                float(row.product_spend) / (float(row.total_weight_base) / 1000.0)
                if (row.total_weight_base or 0) > 0 and row.product_spend is not None
                else (
                    float(row.product_spend) / float(row.total_quantity_non_weight)
                    if (row.total_quantity_non_weight or 0) > 0 and row.product_spend is not None
                    else (
                        float(row.product_spend) / float(row.item_count)
                        if (row.item_count or 0) > 0 and row.product_spend is not None
                        else None
                    )
                )
            ),
            unit_price_unit="kg" if (row.total_weight_base or 0) > 0 else "ud",
            match_threshold=current_threshold,
            match_score=float(row.avg_match_score) if row.avg_match_score is not None else None,
            line_names=row.line_names,
        )
        for row in rows
    ]


@app.get("/api/items/unmatched", response_model=list[UnmatchedItemOut])
def list_unmatched_items(db: Session = Depends(get_db)):
    rows = (
        db.query(ReceiptItem, Receipt)
        .join(Receipt, Receipt.id == ReceiptItem.receipt_id)
        .filter(ReceiptItem.product_id.is_(None), ReceiptItem.is_adjustment.is_(False))
        .order_by(Receipt.created_at.desc(), ReceiptItem.id.desc())
        .all()
    )
    return [
        UnmatchedItemOut(
            id=item.id,
            raw_desc=item.raw_desc,
            description=item.description,
            amount=item.amount,
            store=receipt.store,
            date=receipt.date,
            receipt_id=receipt.id,
        )
        for item, receipt in rows
    ]


@app.post("/api/items/{item_id}/assign-product")
def assign_item_product(item_id: int, payload: AssignProductIn, db: Session = Depends(get_db)):
    item = db.query(ReceiptItem).filter(ReceiptItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item no encontrado")

    product = db.query(Product).filter(Product.id == payload.product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    current_threshold = get_match_threshold(db)
    target_desc = item.raw_desc or item.description or ""
    target_desc_normalized = normalize_product_text(target_desc)
    target_amount = item.amount
    target_mode = infer_sale_mode(unit=item.unit, quantity=item.quantity)
    product_mode = normalize_sale_mode(product.sale_mode)
    if product_mode != "UNKNOWN" and target_mode != "UNKNOWN" and product_mode != target_mode:
        raise HTTPException(status_code=400, detail="Tipología de producto incompatible con el item seleccionado")

    item.product_id = product.id
    item.match_score = 1.0
    item.match_threshold = current_threshold
    if item.raw_desc:
        create_alias_if_missing(db, item.raw_desc, product.id, sale_mode=normalize_sale_mode(product.sale_mode))

    assigned_count = 1
    if target_desc_normalized and target_amount is not None:
        candidates = (
            db.query(ReceiptItem)
            .filter(
                ReceiptItem.id != item.id,
                ReceiptItem.product_id.is_(None),
                ReceiptItem.is_adjustment.is_(False),
                ReceiptItem.amount.is_not(None),
            )
            .all()
        )

        for candidate in candidates:
            candidate_desc = candidate.raw_desc or candidate.description or ""
            candidate_desc_normalized = normalize_product_text(candidate_desc)
            if candidate_desc_normalized != target_desc_normalized:
                continue
            candidate_mode = infer_sale_mode(unit=candidate.unit, quantity=candidate.quantity)
            if candidate_mode != target_mode:
                continue
            if abs((candidate.amount or 0.0) - target_amount) > 0.0001:
                continue

            candidate.product_id = product.id
            candidate.match_score = 1.0
            candidate.match_threshold = current_threshold
            if candidate.raw_desc:
                create_alias_if_missing(db, candidate.raw_desc, product.id, sale_mode=normalize_sale_mode(product.sale_mode))
            assigned_count += 1

    db.commit()
    return {"status": "ok", "item_id": item.id, "product_id": product.id, "assigned_count": assigned_count}


@app.post("/api/aliases")
def create_alias(payload: AliasCreateIn, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == payload.product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    normalized = normalize_product_text(payload.alias_text)
    if not normalized:
        raise HTTPException(status_code=400, detail="Alias vacío")
    scoped_normalized = f"{normalize_sale_mode(product.sale_mode).lower()}::{normalized}"

    existing = db.query(ProductAlias).filter(ProductAlias.normalized_alias == scoped_normalized).first()
    if existing:
        return {"status": "ok", "alias_id": existing.id, "existing": True}

    alias = ProductAlias(
        alias_text=payload.alias_text[:255],
        normalized_alias=scoped_normalized[:255],
        product_id=product.id,
    )
    db.add(alias)
    db.commit()
    db.refresh(alias)
    return {"status": "ok", "alias_id": alias.id, "existing": False}


@app.get("/api/compare", response_model=list[CompareStoreOut])
def compare_product(
    product_id: int = Query(..., gt=0),
    months: int = Query(6, ge=1, le=36),
    db: Session = Depends(get_db),
):
    cutoff = date.today().replace(day=1)
    year = cutoff.year
    month = cutoff.month - (months - 1)
    while month <= 0:
        month += 12
        year -= 1
    cutoff = date(year, month, 1)

    rows = (
        db.query(
            Receipt.id.label("receipt_id"),
            func.coalesce(Receipt.store, "N/D").label("store"),
            Receipt.date.label("date"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("product_spend"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 0.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("total_quantity_non_weight"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", func.coalesce(ReceiptItem.unit_amount_base, 0)),
                    else_=0,
                )
            ).label("total_weight_base"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("item_count"),
        )
        .join(Receipt, Receipt.id == ReceiptItem.receipt_id)
        .filter(
            ReceiptItem.product_id == product_id,
            Receipt.date.is_not(None),
            Receipt.date >= cutoff,
        )
        .group_by(Receipt.id)
        .order_by(Receipt.date.asc(), Receipt.id.asc())
        .all()
    )

    by_store: dict[str, dict[str, object]] = {}
    for row in rows:
        unit_price = _compute_unit_price_from_aggregates(
            product_spend=row.product_spend,
            total_weight_base=row.total_weight_base,
            total_quantity_non_weight=row.total_quantity_non_weight,
            item_count=row.item_count,
        )
        if unit_price is None:
            continue

        store_key = str(row.store)
        if store_key not in by_store:
            by_store[store_key] = {
                "prices": [],
                "last_date": row.date,
                "last_price": unit_price,
            }
        by_store[store_key]["prices"].append(unit_price)
        previous_last_date = by_store[store_key]["last_date"]
        if previous_last_date is None or (row.date is not None and row.date >= previous_last_date):
            by_store[store_key]["last_date"] = row.date
            by_store[store_key]["last_price"] = unit_price

    output: list[CompareStoreOut] = []
    for store, payload in by_store.items():
        prices = payload["prices"]
        if not prices:
            continue
        min_price = min(prices)
        avg_price = sum(prices) / len(prices)
        output.append(
            CompareStoreOut(
                store=store,
                min_price=float(min_price),
                avg_price=float(avg_price),
                last_price=float(payload["last_price"]) if payload["last_price"] is not None else None,
                last_date=payload["last_date"],
            )
        )
    return output


@app.get("/api/products/{product_id}/price-history", response_model=list[PriceHistoryPointOut])
def product_price_history(product_id: int, db: Session = Depends(get_db)):
    rows = (
        db.query(
            Receipt.id.label("receipt_id"),
            func.coalesce(Receipt.store, "N/D").label("store"),
            Receipt.date.label("date"),
            func.sum(func.coalesce(ReceiptItem.amount, 0.0)).label("product_spend"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 0.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("total_quantity_non_weight"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", func.coalesce(ReceiptItem.unit_amount_base, 0)),
                    else_=0,
                )
            ).label("total_weight_base"),
            func.sum(
                case(
                    (ReceiptItem.unit_kind == "WEIGHT", 1.0),
                    else_=func.coalesce(ReceiptItem.quantity, 1.0),
                )
            ).label("item_count"),
        )
        .join(Receipt, Receipt.id == ReceiptItem.receipt_id)
        .filter(
            ReceiptItem.product_id == product_id,
            Receipt.date.is_not(None),
        )
        .group_by(Receipt.id)
        .order_by(Receipt.date.asc(), Receipt.id.asc())
        .all()
    )
    output: list[PriceHistoryPointOut] = []
    for row in rows:
        unit_price = _compute_unit_price_from_aggregates(
            product_spend=row.product_spend,
            total_weight_base=row.total_weight_base,
            total_quantity_non_weight=row.total_quantity_non_weight,
            item_count=row.item_count,
        )
        if unit_price is None:
            continue
        output.append(
            PriceHistoryPointOut(
                store=row.store,
                date=row.date,
                unit_price_norm=float(unit_price),
            )
        )
    return output


def _compute_unit_price_from_aggregates(
    *,
    product_spend: float | None,
    total_weight_base: float | None,
    total_quantity_non_weight: float | None,
    item_count: float | None,
) -> float | None:
    if product_spend is None:
        return None
    if (total_weight_base or 0) > 0:
        return float(product_spend) / (float(total_weight_base) / 1000.0)
    if (total_quantity_non_weight or 0) > 0:
        return float(product_spend) / float(total_quantity_non_weight)
    if (item_count or 0) > 0:
        return float(product_spend) / float(item_count)
    return None
