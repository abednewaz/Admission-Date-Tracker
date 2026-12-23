from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import tempfile
import time
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover - stdlib fallback for minimal test sandboxes
    requests = None  # type: ignore

MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_OCR_PAGES = 20
DEFAULT_TIMEOUT_SEC = (6, 15)
# Bounded per-page Tesseract OCR timeouts (seconds) so multi-page scanned circulars never hang CI runs.
OCR_PAGE_TIMEOUT_SEC = max(1, int(os.environ.get("OCR_PAGE_TIMEOUT_SEC", "20") or "20"))
OCR_FALLBACK_TIMEOUT_SEC = max(1, int(os.environ.get("OCR_FALLBACK_TIMEOUT_SEC", "12") or "12"))
DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_OCR_MODEL", "gemini-3.5-flash-lite")

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 AdmissionTrackerBot/2.0"
    ),
    "Accept": "application/pdf,application/octet-stream;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
}

BANGLA_RANGE_RE = re.compile(r"[\u0980-\u09FF]")
MEANINGFUL_TEXT_RE = re.compile(r"[A-Za-z0-9\u0980-\u09FF]")


@dataclass
class PdfDownloadResult:
    url: str
    final_url: str
    status_code: int
    unchanged: bool = False
    content_hash: str = ""
    etag: str | None = None
    last_modified: str | None = None
    file_size_bytes: int = 0
    local_path: Path | None = None
    content: bytes = field(default=b"", repr=False)
    error: str | None = None


@dataclass
class PdfExtractionResult:
    text: str
    tables: list[list[list[str]]] = field(default_factory=list)
    page_count: int = 0
    ocr_pages_processed: int = 0
    is_scanned_pdf: bool = False
    ocr_method: str = "digital"
    warnings: list[str] = field(default_factory=list)


def repair_unicode_text(text: str) -> str:
    value = str(text or "")
    for _ in range(2):
        suspicious = sum(
            value.count(ch)
            for ch in ("à", "â", "ã", "¤", "¦", "§", "©", "®", "°", "±", "²", "³", "´", "µ", "¶", "·", "¸", "¹", "º", "»", "¼", "½", "¾", "¿")
        )
        if suspicious < 3:
            break
        best = value
        best_score = suspicious
        for enc in ("latin1", "cp1252"):
            try:
                cand = value.encode(enc).decode("utf-8")
            except (UnicodeEncodeError, UnicodeDecodeError):
                continue
            cand_score = sum(
                cand.count(ch)
                for ch in ("à", "â", "ã", "¤", "¦", "§", "©", "®", "°", "±", "²", "³", "´", "µ", "¶", "·", "¸", "¹", "º", "»", "¼", "½", "¾", "¿")
            )
            if cand_score < best_score:
                best = cand
                best_score = cand_score
        if best == value:
            break
        value = best
    value = unicodedata.normalize("NFC", value)
    value = value.replace("\u200c", " ").replace("\u200d", " ")
    value = re.sub(r"[ \t\r\f\v]+", " ", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    return value.strip()


def is_valid_pdf_bytes(data: bytes, content_type: str = "") -> bool:
    if not data or len(data) < 8:
        return False
    head = data[:1024].lstrip()
    if head.startswith(b"%PDF-"):
        return True
    if "application/pdf" in (content_type or "").lower() and b"%PDF-" in head:
        return True
    return False


def download_pdf(
    url: str,
    *,
    etag: str | None = None,
    last_modified: str | None = None,
    known_hash: str | None = None,
    temp_dir: Path | None = None,
    max_attempts: int = 2,
    max_bytes: int = MAX_PDF_BYTES,
    http_session: Any = None,
) -> PdfDownloadResult:
    """Download an official circular PDF safely with redirects, conditional headers, magic-byte validation, and sha256."""
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http"):
        raise ValueError(f"Unsupported URL scheme for PDF download: {url}")

    headers = dict(BROWSER_HEADERS)
    headers["Referer"] = f"{parsed.scheme}://{parsed.netloc}/"
    if etag:
        headers["If-None-Match"] = etag
    if last_modified:
        headers["If-Modified-Since"] = last_modified

    last_err: str | None = None
    for attempt in range(max_attempts):
        try:
            if http_session is not None or requests is not None:
                sess = http_session or requests
                resp = sess.get(
                    url,
                    headers=headers,
                    timeout=DEFAULT_TIMEOUT_SEC,
                    allow_redirects=True,
                    verify=True,
                    stream=True,
                )
                status = int(resp.status_code)
                if status == 304:
                    return PdfDownloadResult(
                        url=url,
                        final_url=str(getattr(resp, "url", url) or url),
                        status_code=304,
                        unchanged=True,
                        content_hash=known_hash or "",
                        etag=resp.headers.get("ETag") or etag,
                        last_modified=resp.headers.get("Last-Modified") or last_modified,
                    )
                if status in (429, 500, 502, 503, 504) and attempt < max_attempts - 1:
                    time.sleep(1.5 * (2**attempt))
                    continue
                if status >= 400:
                    return PdfDownloadResult(url=url, final_url=str(resp.url or url), status_code=status, error=f"HTTP {status}")

                chunks: list[bytes] = []
                total = 0
                for chunk in resp.iter_content(chunk_size=65536):
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > max_bytes:
                        return PdfDownloadResult(
                            url=url,
                            final_url=str(resp.url or url),
                            status_code=status,
                            error=f"PDF exceeded max size limit ({max_bytes} bytes)",
                        )
                    chunks.append(chunk)
                raw = b"".join(chunks)
                resp_headers = resp.headers
                final_url = str(getattr(resp, "url", url) or url)
            else:
                req = Request(url, headers=headers)
                with urlopen(req, timeout=DEFAULT_TIMEOUT_SEC[1]) as resp:
                    status = int(getattr(resp, "status", 200))
                    raw = resp.read(max_bytes + 1)
                    if len(raw) > max_bytes:
                        return PdfDownloadResult(
                            url=url,
                            final_url=resp.geturl() or url,
                            status_code=status,
                            error=f"PDF exceeded max size limit ({max_bytes} bytes)",
                        )
                    resp_headers = resp.headers
                    final_url = resp.geturl() or url

            ctype = str(resp_headers.get("Content-Type") or "")
            if not is_valid_pdf_bytes(raw, ctype):
                return PdfDownloadResult(
                    url=url,
                    final_url=final_url,
                    status_code=status,
                    file_size_bytes=len(raw),
                    error=f"Response is not a valid PDF (Content-Type: {ctype or 'unknown'})",
                )

            digest = hashlib.sha256(raw).hexdigest()
            if known_hash and digest == known_hash:
                return PdfDownloadResult(
                    url=url,
                    final_url=final_url,
                    status_code=status,
                    unchanged=True,
                    content_hash=digest,
                    etag=resp_headers.get("ETag") or etag,
                    last_modified=resp_headers.get("Last-Modified") or last_modified,
                    file_size_bytes=len(raw),
                )

            out_path: Path | None = None
            target_dir = temp_dir or Path(tempfile.gettempdir()) / "admission_tracker_pdfs"
            target_dir.mkdir(parents=True, exist_ok=True)
            out_path = target_dir / f"{digest[:16]}.pdf"
            out_path.write_bytes(raw)

            return PdfDownloadResult(
                url=url,
                final_url=final_url,
                status_code=status,
                unchanged=False,
                content_hash=digest,
                etag=resp_headers.get("ETag") or etag,
                last_modified=resp_headers.get("Last-Modified") or last_modified,
                file_size_bytes=len(raw),
                local_path=out_path,
                content=raw,
            )
        except HTTPError as err:
            if err.code == 304:
                return PdfDownloadResult(
                    url=url,
                    final_url=url,
                    status_code=304,
                    unchanged=True,
                    content_hash=known_hash or "",
                    etag=etag,
                    last_modified=last_modified,
                )
            last_err = f"HTTP {err.code}"
            if err.code in (429, 500, 502, 503, 504) and attempt < max_attempts - 1:
                time.sleep(1.5 * (2**attempt))
                continue
            break
        except URLError as err:
            last_err = str(err.reason)
            if attempt < max_attempts - 1:
                time.sleep(1.5 * (2**attempt))
                continue
            break
        except Exception as exc:
            last_err = str(exc)
            if attempt < max_attempts - 1:
                time.sleep(1.5 * (2**attempt))
                continue
            break

    return PdfDownloadResult(url=url, final_url=url, status_code=0, error=last_err or "Download failed")


def _extract_digital_pymupdf(content: bytes) -> tuple[str, list[list[list[str]]], int, list[str]]:
    import fitz  # type: ignore

    doc = fitz.open(stream=content, filetype="pdf")
    page_texts: list[str] = []
    tables: list[list[list[str]]] = []
    warnings: list[str] = []
    try:
        for page in doc:
            blocks = page.get_text("blocks") or []
            blocks_sorted = sorted(blocks, key=lambda b: (round(float(b[1]), 1), round(float(b[0]), 1)))
            text_lines = [str(b[4]).strip() for b in blocks_sorted if len(b) >= 5 and str(b[4]).strip()]
            if text_lines:
                page_texts.append("\n".join(text_lines))
            else:
                page_texts.append(page.get_text("text") or "")

            if hasattr(page, "find_tables"):
                try:
                    found = page.find_tables()
                    for tbl in getattr(found, "tables", []) or []:
                        rows = tbl.extract() or []
                        cleaned_rows = [
                            [repair_unicode_text(str(cell or "")) for cell in row]
                            for row in rows
                            if any(str(cell or "").strip() for cell in row)
                        ]
                        if cleaned_rows:
                            tables.append(cleaned_rows)
                except Exception as exc:
                    warnings.append(f"table extraction skipped: {exc}")
        return repair_unicode_text("\n\n".join(page_texts)), tables, len(doc), warnings
    finally:
        doc.close()


def _extract_digital_pypdf(content: bytes) -> tuple[str, int]:
    from pypdf import PdfReader  # type: ignore

    reader = PdfReader(io.BytesIO(content))
    pages = [page.extract_text() or "" for page in reader.pages]
    return repair_unicode_text("\n\n".join(pages)), len(reader.pages)


BIJOY_ANSI_TOKEN_RE = re.compile(
    r"(?:‡[A-Za-z`~^]|†[A-Za-z`~^]|©[A-Za-z]|¨[A-Za-z]|ÿ|wRwcG|c`v_©|weÁvb|b~b¨Zg|_vK‡Z|cixÿv|†gvU|wel‡q|†MÖW|imvqb|RxeweÁvb)"
)


def is_bijoy_ansi_mojibake(text: str) -> bool:
    """Detect legacy Bijoy/SutonnyMJ ANSI-encoded Bengali text masquerading as ASCII/Latin-1."""
    sample = str(text or "")
    if not sample:
        return False
    hits = len(BIJOY_ANSI_TOKEN_RE.findall(sample))
    return hits >= 3 or (len(sample) < 120 and hits >= 2)


def _is_sparse_or_garbled(text: str, page_count: int) -> bool:
    if not text or not text.strip():
        return True
    if is_bijoy_ansi_mojibake(text):
        return True
    meaningful = MEANINGFUL_TEXT_RE.findall(text)
    if len(meaningful) < 120:
        return True
    if page_count > 0 and (len(meaningful) / max(1, page_count)) < 90:
        return True
    if not re.search(r"\d", text):
        return True
    return False


def _preprocess_pil_image(image_bytes: bytes) -> Any:
    from PIL import Image, ImageFilter, ImageOps  # type: ignore

    img = Image.open(io.BytesIO(image_bytes))
    gray = ImageOps.grayscale(img)
    contrasted = ImageOps.autocontrast(gray, cutoff=1)
    sharpened = contrasted.filter(ImageFilter.SHARPEN)
    return sharpened


def _run_tesseract_ocr(content: bytes, max_pages: int = MAX_OCR_PAGES) -> tuple[str, int, list[str]]:
    import fitz  # type: ignore
    import pytesseract  # type: ignore

    doc = fitz.open(stream=content, filetype="pdf")
    warnings: list[str] = []
    ocr_chunks: list[str] = []
    pages_processed = 0
    try:
        limit = min(len(doc), max_pages)
        if len(doc) > max_pages:
            warnings.append(f"OCR capped at {max_pages} of {len(doc)} pages.")
        for page in doc[:limit]:
            pix = page.get_pixmap(matrix=fitz.Matrix(2.2, 2.2), alpha=False)
            png_bytes = pix.tobytes("png")
            try:
                proc_img = _preprocess_pil_image(png_bytes)
            except Exception:
                proc_img = png_bytes

            try:
                page_text = pytesseract.image_to_string(
                    proc_img, lang="eng+ben", timeout=OCR_PAGE_TIMEOUT_SEC
                )
            except Exception:
                try:
                    page_text = pytesseract.image_to_string(
                        proc_img, lang="eng", timeout=OCR_FALLBACK_TIMEOUT_SEC
                    )
                except Exception as exc:
                    warnings.append(
                        f"Tesseract OCR failed or timed out on page {page.number + 1}: {type(exc).__name__}."
                    )
                    page_text = ""
            if page_text:
                ocr_chunks.append(page_text)
            pages_processed += 1
        return repair_unicode_text("\n\n".join(ocr_chunks)), pages_processed, warnings
    finally:
        doc.close()


def _detect_image_mime_type(content: bytes) -> str:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"RIFF") and b"WEBP" in content[:16]:
        return "image/webp"
    return "image/jpeg"


def gemini_ocr_pdf(
    content: bytes,
    *,
    api_key: str | None = None,
    model: str = DEFAULT_GEMINI_MODEL,
    breaker: Any = None,
    http_json_fn: Any = None,
) -> str | None:
    """Guarded Gemini multimodal OCR fallback for hard scanned Bangla/English circular PDFs."""
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key or not content or len(content) > MAX_PDF_BYTES:
        return None

    from .gemini_reviewer import (
        MAX_INLINE_PDF_BYTES,
        GeminiQuotaBreaker,
        _default_http_json,
        call_gemini_ocr_text,
    )

    active_breaker = breaker if breaker is not None else GeminiQuotaBreaker(max_reviews=1)
    if not active_breaker.can_review_more():
        return None

    pdf_bytes: bytes | None = content if len(content) <= MAX_INLINE_PDF_BYTES else None
    page_images: list[tuple[str, bytes]] = []
    if pdf_bytes is None:
        page_images = render_pdf_key_pages_as_images(content, max_pages=8)
        if not page_images:
            return None

    prompt = (
        "Transcribe all undergraduate admission circular details verbatim in plain text "
        "(preserving Bangla and English text, dates, fees, units, GPA rules, marks distribution, "
        "syllabus, required documents, and application steps). Do not invent anything missing."
    )
    text_out, _ = call_gemini_ocr_text(
        prompt=prompt,
        api_key=key,
        breaker=active_breaker,
        pdf_bytes=pdf_bytes,
        page_images=page_images,
        http_json_fn=http_json_fn or _default_http_json,
        preferred_model=model,
    )
    cleaned = repair_unicode_text(text_out or "")
    return cleaned or None


def gemini_ocr_image(
    content: bytes,
    *,
    mime_type: str | None = None,
    api_key: str | None = None,
    model: str = DEFAULT_GEMINI_MODEL,
    breaker: Any = None,
    http_json_fn: Any = None,
) -> str | None:
    """Guarded Gemini multimodal OCR fallback for scanned PNG/JPG/WEBP admission circular images."""
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key or not content:
        return None

    from .gemini_reviewer import (
        MAX_INLINE_IMAGE_BYTES,
        GeminiQuotaBreaker,
        _default_http_json,
        call_gemini_ocr_text,
    )

    if len(content) > MAX_INLINE_IMAGE_BYTES:
        return None

    active_breaker = breaker if breaker is not None else GeminiQuotaBreaker(max_reviews=1)
    if not active_breaker.can_review_more():
        return None

    detected_mime = mime_type or _detect_image_mime_type(content)
    prompt = (
        "Transcribe all undergraduate admission circular details visible in this official image verbatim in plain text "
        "(preserving Bangla and English text, dates, fees, units, GPA rules, marks distribution, "
        "syllabus, required documents, and application steps). Do not invent anything missing."
    )
    text_out, _ = call_gemini_ocr_text(
        prompt=prompt,
        api_key=key,
        breaker=active_breaker,
        pdf_bytes=None,
        page_images=[(detected_mime, content)],
        http_json_fn=http_json_fn or _default_http_json,
        preferred_model=model,
    )
    cleaned = repair_unicode_text(text_out or "")
    return cleaned or None


def extract_pdf_content(
    content: bytes,
    *,
    max_ocr_pages: int = MAX_OCR_PAGES,
    allow_gemini_ocr: bool = False,
    digital_extractor: Callable[[bytes], tuple[str, list[list[list[str]]], int, list[str]]] | None = None,
    ocr_extractor: Callable[[bytes, int], tuple[str, int, list[str]]] | None = None,
    gemini_extractor: Callable[[bytes], str | None] | None = None,
) -> PdfExtractionResult:
    """Extract text and tables from digital PDFs and automatically run OCR on scanned PDFs."""
    warnings: list[str] = []
    digital_text = ""
    tables: list[list[list[str]]] = []
    page_count = 0

    if digital_extractor is not None:
        digital_text, tables, page_count, w = digital_extractor(content)
        warnings.extend(w)
    else:
        try:
            digital_text, tables, page_count, w = _extract_digital_pymupdf(content)
            warnings.extend(w)
        except Exception as fitz_exc:
            try:
                digital_text, page_count = _extract_digital_pypdf(content)
            except Exception as pypdf_exc:
                warnings.append(f"Digital extraction failed ({fitz_exc}; {pypdf_exc})")

    # Flatten structured tables into readable lines so regex/LLM extractors see tabular rules clearly.
    if tables:
        table_lines = []
        for tbl in tables:
            for row in tbl:
                line = " | ".join(cell for cell in row if cell)
                if line:
                    table_lines.append(line)
        if table_lines:
            digital_text = repair_unicode_text(digital_text + "\n" + "\n".join(table_lines))

    sparse = _is_sparse_or_garbled(digital_text, page_count)
    if not sparse:
        return PdfExtractionResult(
            text=digital_text,
            tables=tables,
            page_count=page_count,
            ocr_pages_processed=0,
            is_scanned_pdf=False,
            ocr_method="digital",
            warnings=warnings,
        )

    ocr_text = ""
    ocr_pages = 0
    method = "tesseract"
    try:
        if ocr_extractor is not None:
            ocr_text, ocr_pages, ow = ocr_extractor(content, max_ocr_pages)
        else:
            ocr_text, ocr_pages, ow = _run_tesseract_ocr(content, max_pages=max_ocr_pages)
        warnings.extend(ow)
    except Exception as exc:
        warnings.append(f"Tesseract OCR unavailable or failed: {exc}")

    combined = repair_unicode_text("\n\n".join(part for part in (digital_text, ocr_text) if part))
    if digital_text and ocr_text:
        method = "hybrid"

    if _is_sparse_or_garbled(combined, page_count) and allow_gemini_ocr:
        gem_fn = gemini_extractor or gemini_ocr_pdf
        gem_text = gem_fn(content)
        if gem_text:
            combined = repair_unicode_text("\n\n".join(part for part in (combined, gem_text) if part))
            method = "gemini" if not ocr_text else "hybrid"

    return PdfExtractionResult(
        text=combined,
        tables=tables,
        page_count=page_count,
        ocr_pages_processed=ocr_pages,
        is_scanned_pdf=True,
        ocr_method=method,
        warnings=warnings,
    )


def extract_image_content(
    content: bytes,
    *,
    mime_type: str | None = None,
    allow_gemini_ocr: bool = False,
    ocr_extractor: Callable[[bytes], str] | None = None,
    gemini_extractor: Callable[[bytes], str | None] | None = None,
) -> PdfExtractionResult:
    """Run bilingual (eng+ben) OCR on an official notice-board circular image with optional guarded Gemini fallback."""
    warnings: list[str] = []
    if not content:
        return PdfExtractionResult(
            text="",
            page_count=1,
            ocr_pages_processed=0,
            is_scanned_pdf=True,
            ocr_method="image-ocr",
            warnings=["Empty image payload."],
        )
    text = ""
    method = "tesseract"
    if ocr_extractor is not None:
        text = repair_unicode_text(ocr_extractor(content))
    else:
        try:
            import pytesseract  # type: ignore

            try:
                proc_img = _preprocess_pil_image(content)
            except Exception:
                from PIL import Image  # type: ignore

                proc_img = Image.open(io.BytesIO(content))

            try:
                raw = pytesseract.image_to_string(
                    proc_img, lang="eng+ben", timeout=OCR_PAGE_TIMEOUT_SEC
                )
            except Exception:
                raw = pytesseract.image_to_string(
                    proc_img, lang="eng", timeout=OCR_FALLBACK_TIMEOUT_SEC
                )
            text = repair_unicode_text(raw)
        except Exception as exc:
            warnings.append(f"Image Tesseract OCR unavailable or failed: {exc}")

    if len(MEANINGFUL_TEXT_RE.findall(text)) < 40 and allow_gemini_ocr:
        had_tesseract = bool(text.strip())
        gem_fn = gemini_extractor or (lambda img_bytes: gemini_ocr_image(img_bytes, mime_type=mime_type))
        gem_text = gem_fn(content)
        if gem_text:
            text = repair_unicode_text("\n\n".join(part for part in (text, gem_text) if part))
            method = "hybrid" if had_tesseract else "gemini"

    return PdfExtractionResult(
        text=text,
        tables=[],
        page_count=1,
        ocr_pages_processed=1,
        is_scanned_pdf=True,
        ocr_method=method,
        warnings=warnings,
    )


def render_pdf_key_pages_as_images(
    content: bytes,
    *,
    max_pages: int = 8,
    scale: float = 1.6,
) -> list[tuple[str, bytes]]:
    """Render first and keyword-rich PDF pages to compact JPEG bytes for multimodal Gemini review."""
    if not content or max_pages <= 0:
        return []
    try:
        import fitz  # type: ignore
    except ImportError:
        return []

    key_re = re.compile(
        r"admission|exam|deadline|eligibility|gpa|unit|marks|fee|admit|session|"
        r"ভর্তি|পরীক্ষা|আবেদন|যোগ্যতা|জিপিএ|ইউনিট|মান|ফি|প্রবেশপত্র|শিক্ষাবর্ষ",
        re.I,
    )
    doc = fitz.open(stream=content, filetype="pdf")
    try:
        total = len(doc)
        if total == 0:
            return []
        selected: list[int] = [0]
        if total > 1:
            selected.append(1)
        for idx in range(2, total):
            if len(selected) >= max_pages:
                break
            page_txt = doc[idx].get_text("text") or ""
            if key_re.search(page_txt):
                selected.append(idx)
        for idx in range(total):
            if len(selected) >= max_pages:
                break
            if idx not in selected:
                selected.append(idx)

        images: list[tuple[str, bytes]] = []
        for idx in sorted(set(selected))[:max_pages]:
            pix = doc[idx].get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            jpeg_bytes = pix.tobytes("jpeg")
            images.append(("image/jpeg", jpeg_bytes))
        return images
    finally:
        doc.close()

