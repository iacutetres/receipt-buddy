from __future__ import annotations

import argparse
import hashlib
import logging
import os
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import pdfplumber
from PIL import Image
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from .database import Base, SessionLocal, engine
from .models import Receipt
from .services.ocr_service import OCRService, OCRServiceError
from .services.receipt_ingestion import persist_parsed_receipt
from .services.settings_service import get_match_threshold
from .services.store_patterns import parse_receipt_with_store_pattern

LOGGER = logging.getLogger("receipt_buddy.import_folder")

SUPPORTED_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png"}
DEFAULT_TESSERACT_LANG = "spa"
PDF_MIN_TEXT_LEN = 40

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INBOX_DIR = PROJECT_ROOT / "data" / "inbox"
DEFAULT_PROCESSED_DIR = PROJECT_ROOT / "data" / "processed"
DEFAULT_DUPLICATES_DIR = DEFAULT_PROCESSED_DIR / "duplicates"
DEFAULT_FAILED_DIR = PROJECT_ROOT / "data" / "failed"
_OCR_SERVICE = OCRService(language=DEFAULT_TESSERACT_LANG, engine=os.getenv("OCR_ENGINE", "auto"))


@dataclass(slots=True)
class ImportSummary:
    scanned: int = 0
    imported: int = 0
    duplicates: int = 0
    errors: int = 0


def compute_file_hash(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def _ocr_from_pil_image(image: Image.Image, lang: str = DEFAULT_TESSERACT_LANG) -> str:
    try:
        service = _OCR_SERVICE if lang == DEFAULT_TESSERACT_LANG else OCRService(language=lang)
        return service.extract_text_from_pil_image(image)
    except OCRServiceError as exc:
        raise RuntimeError(str(exc)) from exc


def extract_text_from_image(path: Path, lang: str = DEFAULT_TESSERACT_LANG) -> str:
    with Image.open(path) as image:
        return _ocr_from_pil_image(image, lang=lang)


def extract_text_from_pdf(path: Path, lang: str = DEFAULT_TESSERACT_LANG, min_text_len: int = PDF_MIN_TEXT_LEN) -> str:
    with pdfplumber.open(path) as pdf:
        extracted_pages: list[str] = []
        for page in pdf.pages:
            extracted_pages.append((page.extract_text() or "").strip())

        direct_text = "\n".join(page_text for page_text in extracted_pages if page_text).strip()
        if len(direct_text) >= min_text_len:
            return direct_text

        ocr_pages: list[str] = []
        for page in pdf.pages:
            try:
                page_image = page.to_image(resolution=300).original
            except Exception as exc:
                raise RuntimeError(
                    "No se pudo rasterizar el PDF para OCR fallback. "
                    "Instala ImageMagick/soporte de render para pdfplumber o usa un PDF con texto seleccionable."
                ) from exc

            ocr_text = _ocr_from_pil_image(page_image, lang=lang)
            if ocr_text:
                ocr_pages.append(ocr_text)

        fallback_text = "\n\n".join(ocr_pages).strip()
        return fallback_text or direct_text


def extract_text_auto(path: Path, lang: str = DEFAULT_TESSERACT_LANG) -> str:
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return extract_text_from_pdf(path, lang=lang)
    if suffix in {".jpg", ".jpeg", ".png"}:
        return extract_text_from_image(path, lang=lang)
    raise ValueError(f"Tipo de archivo no soportado: {suffix}")


def _safe_move(src: Path, target_dir: Path) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)

    candidate = target_dir / src.name
    if not candidate.exists():
        shutil.move(str(src), str(candidate))
        return candidate

    stem = src.stem
    suffix = src.suffix
    idx = 1
    while True:
        candidate = target_dir / f"{stem}_{idx}{suffix}"
        if not candidate.exists():
            shutil.move(str(src), str(candidate))
            return candidate
        idx += 1


def import_inbox(
    folder_path: Path,
    progress_callback: Callable[[ImportSummary, int, int, str | None], None] | None = None,
) -> ImportSummary:
    inbox_path = folder_path.resolve()
    DEFAULT_PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    DEFAULT_DUPLICATES_DIR.mkdir(parents=True, exist_ok=True)
    DEFAULT_FAILED_DIR.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    _ensure_receipt_hash_schema()

    if not inbox_path.exists():
        raise FileNotFoundError(f"No existe carpeta inbox: {inbox_path}")
    if not inbox_path.is_dir():
        raise NotADirectoryError(f"Inbox no es carpeta: {inbox_path}")

    candidates = sorted(
        path
        for path in inbox_path.iterdir()
        if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS
    )

    summary = ImportSummary(scanned=len(candidates))
    if progress_callback:
        progress_callback(summary, 0, len(candidates), None)
    if not candidates:
        LOGGER.info("No hay archivos nuevos para importar en %s", inbox_path)
        return summary

    db = SessionLocal()
    try:
        fuzzy_threshold = get_match_threshold(db)
        for file_path in candidates:
            try:
                content = file_path.read_bytes()
                file_hash = compute_file_hash(content)

                existing = db.query(Receipt.id).filter(Receipt.file_hash == file_hash).first()
                if existing:
                    moved = _safe_move(file_path, DEFAULT_DUPLICATES_DIR)
                    summary.duplicates += 1
                    LOGGER.info("DUPLICADO | %s -> %s (receipt_id=%s)", file_path.name, moved, existing[0])
                    continue

                text = extract_text_auto(file_path)
                parsed = parse_receipt_with_store_pattern(db, text)
                receipt = persist_parsed_receipt(
                    db,
                    filename=file_path.name,
                    file_hash=file_hash,
                    ocr_text=text,
                    parsed=parsed,
                    fuzzy_threshold=fuzzy_threshold,
                )
                db.commit()

                moved = _safe_move(file_path, DEFAULT_PROCESSED_DIR)
                summary.imported += 1
                LOGGER.info("IMPORTADO | %s -> %s (receipt_id=%s)", file_path.name, moved, receipt.id)
            except IntegrityError:
                db.rollback()
                moved = _safe_move(file_path, DEFAULT_DUPLICATES_DIR)
                summary.duplicates += 1
                LOGGER.info("DUPLICADO | %s -> %s (colisión de hash)", file_path.name, moved)
            except Exception as exc:
                db.rollback()
                moved = _safe_move(file_path, DEFAULT_FAILED_DIR)
                summary.errors += 1
                LOGGER.exception("ERROR | %s -> %s | %s", file_path.name, moved, exc)
            finally:
                if progress_callback:
                    processed = summary.imported + summary.duplicates + summary.errors
                    progress_callback(summary, processed, len(candidates), file_path.name)
    finally:
        db.close()

    LOGGER.info(
        "FIN IMPORT | escaneados=%s importados=%s duplicados=%s errores=%s",
        summary.scanned,
        summary.imported,
        summary.duplicates,
        summary.errors,
    )
    return summary


def _ensure_receipt_hash_schema() -> None:
    with engine.begin() as conn:
        columns = conn.execute(text("PRAGMA table_info(receipts)")).fetchall()
        column_names = {row[1] for row in columns}
        if "file_hash" not in column_names:
            conn.execute(text("ALTER TABLE receipts ADD COLUMN file_hash VARCHAR(64)"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_receipts_file_hash ON receipts (file_hash)"))


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Importa tickets desde una carpeta local")
    parser.add_argument(
        "--folder",
        type=Path,
        default=DEFAULT_INBOX_DIR,
        help=f"Carpeta a escanear (default: {DEFAULT_INBOX_DIR})",
    )
    return parser


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="[%(levelname)s] %(message)s")
    parser = _build_parser()
    args = parser.parse_args()

    try:
        import_inbox(args.folder)
        return 0
    except Exception as exc:
        LOGGER.exception("Fallo en importación por carpeta: %s", exc)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
