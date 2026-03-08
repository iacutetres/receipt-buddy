from pathlib import Path
import re

import cv2
import numpy as np
import pytesseract
from PIL import Image
from pytesseract import Output, TesseractNotFoundError

try:  # optional dependency
    import easyocr  # type: ignore
except Exception:  # pragma: no cover
    easyocr = None


class OCRServiceError(Exception):
    pass


class OCRService:
    _easyocr_readers: dict[tuple[str, ...], object] = {}

    def __init__(self, language: str = "spa", engine: str = "auto"):
        self.language = language
        self.engine = (engine or "auto").lower()

    def extract_text(self, image_path: Path) -> str:
        try:
            image = Image.open(image_path).convert("RGB")
            return self.extract_text_from_pil_image(image)
        except TesseractNotFoundError as exc:
            raise OCRServiceError(
                "Tesseract no está instalado o no está en PATH. En macOS: brew install tesseract tesseract-lang"
            ) from exc
        except Exception as exc:  # pragma: no cover
            raise OCRServiceError(f"Error procesando OCR: {exc}") from exc

    def extract_text_from_pil_image(self, image: Image.Image) -> str:
        image_np = np.array(image.convert("RGB"))
        gray = cv2.cvtColor(image_np, cv2.COLOR_RGB2GRAY)
        if self.engine in {"auto", "easyocr"} and easyocr is not None:
            text = self._extract_text_easyocr(gray)
            if text:
                return text
            if self.engine == "easyocr":
                return text
        return _ocr_best(gray, lang=self.language)

    def _extract_text_easyocr(self, gray: np.ndarray) -> str:
        langs = tuple(_easyocr_langs(self.language))
        if not langs:
            langs = ("es", "en")
        reader = self._easyocr_readers.get(langs)
        if reader is None:
            reader = easyocr.Reader(list(langs), gpu=False)
            self._easyocr_readers[langs] = reader

        variants = _build_ocr_variants(gray)
        best_text = ""
        best_score = float("-inf")
        for variant in variants:
            results = reader.readtext(variant, detail=0, paragraph=False)
            text = _normalize_ocr_text("\n".join(str(x) for x in results if str(x).strip()))
            score = _ocr_text_score(text)
            if score > best_score:
                best_score = score
                best_text = text
        return best_text


def _ocr_best(gray: np.ndarray, lang: str) -> str:
    variants = _build_ocr_variants(gray)
    configs = (
        "--oem 3 --psm 6 -c preserve_interword_spaces=1",
        "--oem 3 --psm 4 -c preserve_interword_spaces=1",
        "--oem 3 --psm 11 -c preserve_interword_spaces=1",
        "--oem 3 --psm 6 -c preserve_interword_spaces=1 "
        "-c tessedit_char_whitelist=ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
        "ÁÉÍÓÚÜÑáéíóúüñ0123456789.,:/%+-xX()€ ",
    )

    best_text = ""
    best_score = float("-inf")
    for image_variant in variants:
        for config in configs:
            raw_text = pytesseract.image_to_string(image_variant, lang=lang, config=config).strip()
            text = _normalize_ocr_text(raw_text)
            score = _ocr_text_score(text)
            if score > best_score:
                best_score = score
                best_text = text

            data_text = _ocr_from_data_lines(image_variant, lang=lang, config=config)
            data_score = _ocr_text_score(data_text)
            if data_score > best_score:
                best_score = data_score
                best_text = data_text

    return best_text


def _build_ocr_variants(gray: np.ndarray) -> list[np.ndarray]:
    # Receipts with bleed-through benefit from background normalization.
    enlarged = cv2.resize(gray, None, fx=3.0, fy=3.0, interpolation=cv2.INTER_CUBIC)
    denoised = cv2.fastNlMeansDenoising(enlarged, h=12)
    bg = cv2.GaussianBlur(denoised, (0, 0), 21)
    normalized = cv2.divide(denoised, bg, scale=255)
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply(normalized)

    _, otsu = cv2.threshold(clahe, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    adaptive = cv2.adaptiveThreshold(
        clahe,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY,
        31,
        11,
    )
    adaptive_open = cv2.morphologyEx(adaptive, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    return [enlarged, normalized, clahe, otsu, adaptive, adaptive_open]


def _ocr_from_data_lines(gray: np.ndarray, lang: str, config: str) -> str:
    data = pytesseract.image_to_data(gray, lang=lang, config=config, output_type=Output.DICT)
    if not data:
        return ""

    grouped: dict[tuple[int, int, int], list[str]] = {}
    n = len(data.get("text", []))
    for idx in range(n):
        token = (data["text"][idx] or "").strip()
        if not token:
            continue
        conf_raw = str(data.get("conf", ["-1"] * n)[idx]).strip()
        try:
            conf = float(conf_raw)
        except ValueError:
            conf = -1.0
        if conf < 45:
            continue
        key = (
            int(data.get("block_num", [0] * n)[idx]),
            int(data.get("par_num", [0] * n)[idx]),
            int(data.get("line_num", [0] * n)[idx]),
        )
        grouped.setdefault(key, []).append(token)

    lines: list[str] = []
    for key in sorted(grouped):
        joined = " ".join(grouped[key]).strip()
        if joined:
            lines.append(joined)
    return _normalize_ocr_text("\n".join(lines))


def _normalize_ocr_text(text: str) -> str:
    if not text:
        return ""
    clean = text.replace("\x0c", " ")
    clean = re.sub(r"[^\w\s\.,:/%+\-xX()€ÁÉÍÓÚÜÑáéíóúüñ]", " ", clean)
    clean = re.sub(r"[ \t]+", " ", clean)
    clean = re.sub(r"\n{3,}", "\n\n", clean)
    return clean.strip()


def _ocr_text_score(text: str) -> float:
    if not text:
        return float("-inf")
    numeric_hits = len(
        re.findall(
            r"\d+[.,]\d+|\b\d{2}[./-]\d{2}[./-]\d{2,4}\b|\b\d{4,}\b",
            text,
        )
    )
    line_hits = len([line for line in text.splitlines() if line.strip()])
    keyword_hits = len(
        re.findall(
            r"\b(total|eur|kg|promo|descuento|lidl|mercadona|descripcion|importe|entrega)\b",
            text,
            flags=re.IGNORECASE,
        )
    )
    garbage_chars = len(re.findall(r"[@#~`^|\\]", text))
    return (len(text) * 0.02) + (numeric_hits * 8.0) + (line_hits * 0.5) + (keyword_hits * 3.0) - (garbage_chars * 2.0)


def _easyocr_langs(lang: str) -> list[str]:
    folded = (lang or "").strip().lower()
    if folded in {"spa", "es", "spa+eng", "es+en"}:
        return ["es", "en"]
    if folded in {"eng", "en"}:
        return ["en"]
    return ["es", "en"]
