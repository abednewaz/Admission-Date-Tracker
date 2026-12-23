from __future__ import annotations

import hashlib
import json
import os
import re
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urljoin, urlparse
from urllib.request import Request, urlopen

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None  # type: ignore

from .discovery import discover_and_verify_universities
from .extractor import classify_ug_pg_scope, extract_circular_unit_payloads
from .gemini_reviewer import (
    DEFAULT_GEMINI_REVIEW_MODEL,
    DEFAULT_MAX_GEMINI_REVIEWS_PER_RUN,
    GEMINI_REVIEW_SCHEMA_VERSION,
    MAX_INLINE_PDF_BYTES,
    GeminiQuotaBreaker,
    _default_http_json,
    review_circular_with_gemini,
)
from .pdf_ocr import (
    download_pdf,
    extract_image_content,
    extract_pdf_content,
    gemini_ocr_pdf,
    render_pdf_key_pages_as_images,
    repair_unicode_text,
)
from .publisher import (
    DATA_FILE,
    NOTICES_FILE,
    STATE_FILE,
    STATUS_FILE,
    append_verified_notice,
    load_data_exams,
    load_monitoring_state,
    load_notices_list,
    normalize_cycle,
    save_data_exams,
    save_monitoring_state,
    save_monitoring_status,
    save_notices_list,
    upsert_admission_box,
)
from .registry import DHAKA_TZ, REGISTRY_FILE, ensure_registry, save_registry
from .supabase_sync import sync_all_to_supabase, trigger_vercel_deploy_hook
from .unit_registry import (
    check_university_unit_completeness,
    get_university_unit_specs,
    resolve_canonical_unit,
    row_belongs_to_university_family,
)
from .validator import (
    _has_substantive_undergraduate_requirements,
    is_official_domain,
    validate_extracted_circular,
)

CIRCULAR_LINK_RE = re.compile(
    r"(?:circular|notice|admission|undergraduate|1st\s*year|schedule|prospectus|instruction|"
    r"ভর্তি|বিজ্ঞপ্তি|নোটিশ|স্নাতক)",
    re.I,
)
IMAGE_EXT_RE = re.compile(r"\.(?:png|jpe?g|webp)(?:\?|$)", re.I)
IGNORED_IMAGE_RE = re.compile(r"(?:logo|icon|favicon|avatar|badge|sprite|banner-bg|arrow|spacer)", re.I)

# Bump when extraction, validation, or source-selection logic changes so cached pages
# are re-fetched and re-evaluated instead of silently retaining old review outcomes.
PIPELINE_VERSION = 8


def _dedupe_review_queue(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep one latest review item for each university/source/unit/cycle/status identity."""
    unique: dict[tuple[Any, ...], dict[str, Any]] = {}
    for item in entries:
        if not isinstance(item, dict):
            continue
        source_url = str(item.get("sourceUrl") or "").strip()
        key = (
            str(item.get("slug") or "").strip().lower(),
            source_url,
            str(item.get("unitKey") or "").strip().lower(),
            normalize_cycle(item.get("cycle")),
            str(item.get("status") or "").strip().lower(),
        )
        prev = unique.get(key)
        if prev is None:
            unique[key] = item
        else:
            # Merge unique reasons and conflicts instead of multiplying queue rows for the same document.
            merged_reasons = list(dict.fromkeys([*(prev.get("reasons") or []), *(item.get("reasons") or [])]))
            merged_conflicts = sorted(set([*(prev.get("conflictingSources") or []), *(item.get("conflictingSources") or [])]))
            merged = dict(item)
            if merged_reasons:
                merged["reasons"] = merged_reasons[:5]
            if merged_conflicts:
                merged["conflictingSources"] = merged_conflicts
            unique[key] = merged
    return list(unique.values())


def _clear_resolved_review_items(
    entries: list[dict[str, Any]],
    *,
    slug: str,
    extracted: dict[str, Any],
    source_url: str,
    allow_unassigned_source_clear: bool = False,
) -> list[dict[str, Any]]:
    """Remove only review items that match a successfully created/updated box."""
    target_unit = str(extracted.get("canonicalUnitKey") or "").strip()
    target_cycle = normalize_cycle(extracted.get("cycle"))
    remaining: list[dict[str, Any]] = []
    for item in entries:
        if str(item.get("slug") or "") != slug:
            remaining.append(item)
            continue
        item_unit = str(item.get("unitKey") or "").strip()
        item_cycle = normalize_cycle(item.get("cycle"))
        same_cycle = not item_cycle or not target_cycle or item_cycle == target_cycle
        same_unit = item_unit == target_unit
        same_source = str(item.get("sourceUrl") or "") == source_url
        same_source_single_unit = not item_unit and not target_unit and same_source
        unassigned_source_resolved = allow_unassigned_source_clear and not item_unit and same_source
        if same_cycle and ((same_unit and bool(target_unit)) or same_source_single_unit or unassigned_source_resolved):
            continue
        remaining.append(item)
    return remaining


def verify_box_in_generated_data(
    exams: list[dict[str, Any]],
    *,
    uni: dict[str, Any],
    extracted: dict[str, Any],
    action: str,
    affected: list[dict[str, Any]],
) -> bool:
    """
    Condition 9 gate: verify an actual informative box for this circular now exists
    inside the generated exams list before any pending review item can be removed.
    """
    if action == "skipped":
        return False
    if action in ("created", "updated") and not affected:
        return False

    slug = str(uni.get("slug") or "").strip().lower()
    target_cycle = normalize_cycle(extracted.get("cycle"))
    target_unit = str(extracted.get("canonicalUnitKey") or "").strip()
    is_multi_unit = bool(get_university_unit_specs(slug))

    candidates = affected if affected else exams
    for row in candidates:
        if not isinstance(row, dict) or row not in exams:
            continue
        if not row_belongs_to_university_family(row, uni):
            continue
        row_cycle = normalize_cycle(row.get("cycle"))
        if target_cycle and row_cycle and row_cycle != target_cycle:
            continue
        if is_multi_unit and target_unit:
            row_unit_key = str(row.get("canonicalUnitKey") or "").strip()
            if not row_unit_key:
                resolved = resolve_canonical_unit(slug, str(row.get("unit") or ""))
                row_unit_key = resolved.canonical_key if resolved else ""
            if row_unit_key != target_unit:
                continue

        # Must be genuinely informative (real UG requirements + at least one schedule/fee datum)
        req_check_payload = {
            "eligibilityCriteria": row.get("requirements"),
            "gpaRequirements": row.get("gpaRequirements") or extracted.get("gpaRequirements") or {},
            "subjectEligibility": row.get("subjectEligibility") or extracted.get("subjectEligibility"),
        }
        has_substantive_req = row.get("requirementsStatus") == "verified" and _has_substantive_undergraduate_requirements(req_check_payload)
        has_schedule_or_fee = any(
            row.get(k) not in (None, "", "Not published yet", "Better check Yourself")
            for k in ("examDate", "applicationDeadline", "applicationOpenDate", "admitCardDate", "applicationFee")
        )
        if has_substantive_req and has_schedule_or_fee:
            return True

    return False


def _prepare_source_cache(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Invalidate old source hashes once when the extraction pipeline changes."""
    if state.get("pipelineVersion") != PIPELINE_VERSION:
        state["sources"] = {}
        state["pipelineVersion"] = PIPELINE_VERSION
    return state.setdefault("sources", {})


def _load_origin_monitoring_state(origin_url: str) -> dict[str, Any] | None:
    """Read-only fetch of committed repository monitoring-state.json (zero Supabase access)."""
    clean_url = str(origin_url or "").strip()
    if not clean_url.startswith("https://"):
        return None
    try:
        if requests is not None:
            resp = requests.get(clean_url, timeout=15, headers={"User-Agent": "AdmissionTrackerBot/2.0"})
            if not resp.ok:
                return None
            parsed = resp.json()
        else:
            req = Request(clean_url, headers={"User-Agent": "AdmissionTrackerBot/2.0"})
            with urlopen(req, timeout=15) as resp:
                parsed = json.loads(resp.read().decode("utf-8"))
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


class _HtmlScraper(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self.images: list[tuple[str, str]] = []
        self._in_href: str | None = None
        self._buf: list[str] = []
        self._skip_depth = 0
        self._in_title = False
        self._title_buf: list[str] = []
        self._text: list[str] = []
        self._in_block_row = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = dict(attrs)
        if t in ("script", "style", "noscript", "nav", "footer"):
            self._skip_depth += 1
        if t == "title":
            self._in_title = True
        if t in ("tr", "li", "p", "div", "h1", "h2", "h3", "h4", "br"):
            self._text.append("\n")
        if t in ("td", "th") and self._skip_depth == 0:
            self._text.append(" | ")
        if t == "a":
            href = (attr_map.get("href") or "").strip()
            if href:
                self._in_href = href
                self._buf = []
        if t == "img" and self._skip_depth == 0:
            src = (attr_map.get("src") or "").strip()
            alt = (attr_map.get("alt") or attr_map.get("title") or "").strip()
            if src:
                self.images.append((src, alt))

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style", "noscript", "nav", "footer") and self._skip_depth > 0:
            self._skip_depth -= 1
        if t == "title":
            self._in_title = False
        if t in ("tr", "li", "p", "h1", "h2", "h3", "h4"):
            self._text.append("\n")
        if t == "a" and self._in_href is not None:
            label = re.sub(r"\s+", " ", "".join(self._buf)).strip()
            self.links.append((self._in_href, label))
            self._in_href = None
            self._buf = []

    def handle_data(self, data: str) -> None:
        if not data:
            return
        if self._in_title:
            self._title_buf.append(data)
        if self._skip_depth == 0:
            self._text.append(data)
        if self._in_href is not None:
            self._buf.append(data)

    @property
    def text(self) -> str:
        raw = "".join(self._text)
        return "\n".join(repair_unicode_text(ln) for ln in raw.splitlines() if ln.strip())

    @property
    def title(self) -> str | None:
        val = re.sub(r"\s+", " ", "".join(self._title_buf)).strip()
        return val or None


def _default_fetch_html(url: str, *, etag: str | None = None, last_modified: str | None = None) -> dict[str, Any]:
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http"):
        raise ValueError(f"Unsupported URL scheme: {url}")
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
        "Cache-Control": "no-cache",
        "Upgrade-Insecure-Requests": "1",
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-User": "?1",
        "Referer": f"{parsed.scheme}://{parsed.netloc}/",
    }
    if etag:
        headers["If-None-Match"] = etag
    if last_modified:
        headers["If-Modified-Since"] = last_modified

    if requests is not None:
        last_error: Exception | None = None
        for attempt in range(2):
            try:
                resp = requests.get(url, headers=headers, timeout=(6, 12), allow_redirects=True, verify=True)
                if resp.status_code == 304:
                    return {"status": 304, "unchanged": True, "url": url, "etag": etag, "lastModified": last_modified}
                if resp.status_code in (403, 429, 500, 502, 503, 504) and attempt < 1:
                    retry_after = resp.headers.get("Retry-After")
                    try:
                        delay = min(3.0, max(1.0, float(retry_after))) if retry_after else 1.0
                    except (TypeError, ValueError):
                        delay = 1.5 * (2 ** attempt)
                    time.sleep(delay)
                    continue
                resp.raise_for_status()
                ctype = str(resp.headers.get("Content-Type") or "").lower()
                return {
                    "status": int(resp.status_code),
                    "unchanged": False,
                    "url": str(resp.url or url),
                    "contentType": ctype,
                    "etag": resp.headers.get("ETag"),
                    "lastModified": resp.headers.get("Last-Modified"),
                    "raw": resp.content,
                    "text": resp.text if "pdf" not in ctype else "",
                }
            except Exception as exc:
                last_error = exc
                # Keep TLS verification enabled; retry transient transport failures only.
                if isinstance(exc, requests.exceptions.SSLError):
                    # Certificate validation errors are configuration/security failures, not transient.
                    # Retry handshake resets only; never disable TLS verification.
                    message = str(exc).lower()
                    if "certificate verify failed" in message or "certificateverifyfailed" in message or attempt >= 1:
                        raise
                elif attempt >= 1 or isinstance(exc, requests.exceptions.HTTPError):
                    raise
                time.sleep(1.5 * (2 ** attempt))
        if last_error:
            raise last_error

    req = Request(url, headers=headers)
    with urlopen(req, timeout=12) as resp:
        raw = resp.read(5 * 1024 * 1024)
        ctype = str(resp.headers.get("Content-Type") or "").lower()
        return {
            "status": int(getattr(resp, "status", 200)),
            "unchanged": False,
            "url": resp.geturl() or url,
            "contentType": ctype,
            "etag": resp.headers.get("ETag"),
            "lastModified": resp.headers.get("Last-Modified"),
            "raw": raw,
            "text": raw.decode("utf-8", errors="replace") if "pdf" not in ctype else "",
        }


def _has_schedule_conflict(candidates: list[dict[str, Any]]) -> tuple[bool, list[str]]:
    """Detect whether multiple verified official circulars disagree on schedule fields for the same unit & cycle."""
    if len(candidates) <= 1:
        return False, []
    reasons: list[str] = []
    for field_name in ("examDate", "applicationDeadline", "admitCardDate"):
        vals = {
            str(c["extracted"].get(field_name))
            for c in candidates
            if c["extracted"].get(field_name) not in (None, "", "Not published yet")
        }
        if len(vals) > 1:
            urls = [str(c["docUrl"]) for c in candidates]
            reasons.append(
                f"Conflicting {field_name} values across official sources ({', '.join(sorted(vals))}) from {', '.join(urls[:3])}"
            )
    return bool(reasons), reasons



def _is_admission_candidate_page(text: str, title: str = "", url: str = "") -> bool:
    """Ignore generic university home pages; review only current-cycle or evidence-bearing admission pages."""
    blob = " ".join((str(title or ""), str(url or ""), str(text or "")))
    admission_hint = bool(
        re.search(
            r"undergraduate|under-graduate|honou?rs?|bachelor|admission|ভর্তি|unit|application|admit card|eligibility|circular|notice",
            blob,
            re.I,
        )
    )
    cycle_hint = bool(
        re.search(r"2026\s*[-/–]\s*(?:27|2027)|2026\s*[-/]\s*2027|session\s*2026", blob, re.I)
    )
    eligibility_hint = bool(
        re.search(r"\b(?:SSC|HSC|GPA)\b|grade point|জিপিএ|এসএসসি|এইচএসসি|সমমান", blob, re.I)
    )
    return admission_hint and (cycle_hint or eligibility_hint)


def _should_include_pdf_link(
    url: str,
    label: str,
    *,
    admission_page_candidate: bool,
    already_selected: bool,
) -> bool:
    """Avoid downloading arbitrary PDFs from generic notice pages."""
    if CIRCULAR_LINK_RE.search(f"{url} {label}"):
        return True
    return bool(admission_page_candidate and not already_selected)


def _default_fetch_image(url: str) -> dict[str, Any]:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        return {"error": f"Unsupported image URL scheme: {url}"}
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "image/png,image/jpeg,image/webp,*/*;q=0.8",
    }
    try:
        if requests is not None:
            resp = requests.get(url, headers=headers, timeout=(12, 25), allow_redirects=True, verify=True)
            resp.raise_for_status()
            ctype = str(resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            raw = resp.content
        else:
            req = Request(url, headers=headers)
            with urlopen(req, timeout=25) as resp:
                ctype = str(resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                raw = resp.read(6 * 1024 * 1024 + 1)
        if not raw or len(raw) > 6 * 1024 * 1024:
            return {"error": "Empty or oversized image circular"}
        if ctype not in ("image/png", "image/jpeg", "image/jpg", "image/webp"):
            low = url.lower()
            if low.endswith(".png"):
                ctype = "image/png"
            elif low.endswith((".jpg", ".jpeg")):
                ctype = "image/jpeg"
            elif low.endswith(".webp"):
                ctype = "image/webp"
            else:
                return {"error": f"Unsupported image content-type: {ctype}"}
        if ctype == "image/jpg":
            ctype = "image/jpeg"
        return {
            "url": url,
            "contentType": ctype,
            "raw": raw,
            "hash": hashlib.sha256(raw).hexdigest(),
        }
    except Exception as exc:
        return {"error": str(exc)}


REVIEW_URL_EXCLUDE_RE = re.compile(
    r"(?:leave[-_/ ]policy|academic[-_/ ]regulations?|\bordinance\b|user[-_/ ]manual|flow[-_/ ]chart|"
    r"selected[-_/ ]list|final[-_/ ]selected|selected[-_/ ]results?|\bsustainability\b|research[-_/ ]policy|"
    r"\bcareer\b|job[-_/ ]circular|\bpostgraduate\b|masters?[-_/ ]instruction|\bmba\b|\bmphil\b|\bphd\b|\bdoctoral\b|/uploads/202[0-4]/)",
    re.I,
)
REVIEW_CURRENT_CYCLE_RE = re.compile(r"(?:2026[-_/ ]?27|2027|spring[-_/ ]?2027|2026)", re.I)

REVIEW_UG_ADMISSION_RE = re.compile(
    r"(?:undergraduate|under-graduate|ug\s+admission|1st\s*year|first\s*year|"
    r"bachelor|honou?rs|b\.?sc|bba|mbbs|bds|স্নাতক|১ম\s*বর্ষ|প্রথম\s*বর্ষ)",
    re.I,
)
REVIEW_ADMISSION_ACTION_RE = re.compile(
    r"(?:admission|application|apply\s+now|admission\s+test|ভর্তি|আবেদন|ভর্তি\s*পরীক্ষা)",
    re.I,
)
REVIEW_CIRCULAR_TITLE_RE = re.compile(
    r"(?:circular|admission\s+notice|admission\s+advertisement|prospectus|ভর্তি\s*বিজ্ঞপ্তি|ভর্তি\s*নোটিশ)",
    re.I,
)
REVIEW_RESULT_ONLY_RE = re.compile(
    r"(?:admission\s+(?:test\s+)?result|selected\s+results?|final\s+selected\s+list|"
    r"merit\s+list|waiting\s+list|seat\s+plan|user\s+manual|academic\s+regulations?|"
    r"ordinance|flow\s+chart|selected\s+candidates|eligible\s+candidates|"
    r"ফলাফল|মেধা\s*তালিকা|অপেক্ষমাণ\s*তালিকা|আসন\s*বিন্যাস)",
    re.I,
)


def _is_current_ug_admission_candidate(text: str, title: str = "", url: str = "") -> bool:
    """Keep real UG admission circulars; reject stale-cycle and unrelated source pages before Gemini."""
    from urllib.parse import unquote

    url_str = unquote(str(url or ""))
    title_str = str(title or "")
    body_str = str(text or "")
    if REVIEW_URL_EXCLUDE_RE.search(f"{title_str} {url_str}"):
        return False
    body_and_title = repair_unicode_text(" ".join((title_str, body_str)))
    if len(body_and_title.strip()) < 80:
        return True  # Insufficient extracted text: preserve for visual/PDF review.
    raw = repair_unicode_text(" ".join((title_str, url_str, body_str)))
    if _is_postgraduate_only_source_text(raw):
        return False

    normalized = raw.translate(str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789"))
    title_url = repair_unicode_text(" ".join((str(title or ""), str(url or ""))))
    has_ug = bool(REVIEW_UG_ADMISSION_RE.search(normalized))
    has_admission = bool(REVIEW_ADMISSION_ACTION_RE.search(normalized))
    if not (has_ug and has_admission):
        return False

    current = datetime.now(DHAKA_TZ)
    cycle_start = current.year if current.month >= 5 else current.year - 1
    current_cycle_re = re.compile(
        rf"\b{cycle_start}\s*[-/–—]\s*(?:20)?{str(cycle_start + 1)[-2:]}\b|"
        rf"\b{cycle_start}\s*[-/]\s*{cycle_start + 1}\b",
        re.I,
    )
    cycle_mentions = [
        int(year)
        for year in re.findall(r"\b(20\d{2})\s*[-/–—/]\s*(?:20)?\d{2}\b", normalized)
    ]
    if cycle_mentions and max(cycle_mentions) < cycle_start:
        return False

    has_current_cycle = bool(current_cycle_re.search(normalized))
    has_circular_identity = bool(REVIEW_CIRCULAR_TITLE_RE.search(title_url) or REVIEW_CIRCULAR_TITLE_RE.search(normalized))
    if not has_current_cycle and not has_circular_identity:
        return False

    if REVIEW_RESULT_ONLY_RE.search(title_url) and not has_circular_identity:
        return False
    return True


def _prioritize_review_url_score(item: dict[str, Any]) -> tuple[int, int, int, int, int]:
    """Rank likely current-cycle undergraduate admission sources ahead of unrelated PDFs."""
    url = str(item.get("sourceUrl") or "").lower()
    is_excluded_topic = 1 if REVIEW_URL_EXCLUDE_RE.search(url) else 0
    has_admission_hint = 0 if CIRCULAR_LINK_RE.search(url) else 1
    has_current_cycle_hint = 0 if (REVIEW_CURRENT_CYCLE_RE.search(url) or item.get("cycle")) else 1
    has_unit_hint = 0 if item.get("unitKey") else 1
    is_pdf = 0 if (url.endswith(".pdf") or ".pdf?" in url) else 1
    return (is_excluded_topic, has_admission_hint, has_current_cycle_hint, has_unit_hint, is_pdf)


def _is_postgraduate_only_source_text(text: str) -> bool:
    """Detect clearly postgraduate-only pages before spending a Gemini review call."""
    clean = str(text or "").strip()
    if len(clean) < 120:
        return False
    return bool(classify_ug_pg_scope(clean).get("isPostgraduateOnly"))


def _bound_review_queue(entries: list[dict[str, Any]], *, closed_limit: int = 80) -> list[dict[str, Any]]:
    """Keep every pending item; cap only closed/rejected audit history."""
    deduped = _dedupe_review_queue(entries)
    pending = [item for item in deduped if item.get("status") == "needs_review"]
    closed_items = [item for item in deduped if item.get("status") != "needs_review"]
    closed = closed_items[-closed_limit:] if closed_limit > 0 else []
    return closed + pending


def _fetch_original_circular_for_review(
    *,
    uni: dict[str, Any],
    source_url: str,
    fetch_html_fn: Callable[..., dict[str, Any]],
    download_pdf_fn: Callable[..., Any],
    fetch_image_fn: Callable[..., dict[str, Any]],
) -> dict[str, Any]:
    """Fetch the original PDF, scanned image, or HTML notice + linked official PDF/image."""
    allowed = list(uni.get("allowedDomains") or [])
    if not is_official_domain(source_url, allowed):
        return {"error": f"Source URL domain is not in official allowlist: {source_url}"}

    low_url = source_url.lower()
    if low_url.endswith(".pdf") or ".pdf?" in low_url:
        pdf_res = download_pdf_fn(source_url)
        if pdf_res.error or not pdf_res.content:
            return {"error": pdf_res.error or "Failed to download PDF"}
        if not is_official_domain(pdf_res.final_url, allowed):
            return {"error": f"PDF redirect landed outside official allowlist: {pdf_res.final_url}"}
        ext = extract_pdf_content(pdf_res.content, allow_gemini_ocr=False)
        page_images: list[tuple[str, bytes]] = []
        send_pdf: bytes | None = pdf_res.content
        if len(pdf_res.content) > MAX_INLINE_PDF_BYTES or ext.page_count > 16:
            page_images = render_pdf_key_pages_as_images(pdf_res.content, max_pages=8)
            send_pdf = None
        return {
            "docUrl": pdf_res.final_url,
            "circularPdfUrl": pdf_res.final_url,
            "docType": "pdf",
            "docHash": pdf_res.content_hash,
            "docTitle": f"{uni['shortName']} PDF Circular",
            "text": ext.text,
            "pageCount": ext.page_count,
            "ocrPages": ext.ocr_pages_processed,
            "isScanned": ext.is_scanned_pdf,
            "ocrMethod": ext.ocr_method,
            "pdfBytes": send_pdf,
            "pageImages": page_images,
        }

    if IMAGE_EXT_RE.search(low_url):
        img_res = fetch_image_fn(source_url)
        if img_res.get("error") or not img_res.get("raw"):
            return {"error": img_res.get("error") or "Failed to download circular image"}
        ext_img = extract_image_content(img_res["raw"])
        return {
            "docUrl": img_res.get("url") or source_url,
            "circularPdfUrl": None,
            "docType": "image",
            "docHash": img_res["hash"],
            "docTitle": f"{uni['shortName']} Circular Image",
            "text": ext_img.text,
            "pageCount": 1,
            "ocrPages": ext_img.ocr_pages_processed,
            "isScanned": True,
            "ocrMethod": "gemini-vision",
            "pdfBytes": None,
            "pageImages": [(img_res["contentType"], img_res["raw"])],
        }

    # HTML notice page: also check for a linked official circular PDF or embedded circular image scan
    page = fetch_html_fn(source_url)
    raw_bytes = page.get("raw") or str(page.get("text") or "").encode("utf-8")
    ctype = str(page.get("contentType") or "").lower()
    final_url = str(page.get("url") or source_url)
    if not is_official_domain(final_url, allowed):
        return {"error": f"HTML redirect landed outside official allowlist: {final_url}"}

    if "pdf" in ctype:
        content_hash = hashlib.sha256(raw_bytes).hexdigest()
        ext = extract_pdf_content(raw_bytes, allow_gemini_ocr=False)
        page_images = []
        send_pdf = raw_bytes
        if len(raw_bytes) > MAX_INLINE_PDF_BYTES or ext.page_count > 16:
            page_images = render_pdf_key_pages_as_images(raw_bytes, max_pages=8)
            send_pdf = None
        return {
            "docUrl": final_url,
            "circularPdfUrl": final_url,
            "docType": "pdf",
            "docHash": content_hash,
            "docTitle": f"{uni['shortName']} PDF Circular",
            "text": ext.text,
            "pageCount": ext.page_count,
            "ocrPages": ext.ocr_pages_processed,
            "isScanned": ext.is_scanned_pdf,
            "ocrMethod": ext.ocr_method,
            "pdfBytes": send_pdf,
            "pageImages": page_images,
        }

    html_text = str(page.get("text") or "")
    parser = _HtmlScraper()
    parser.feed(html_text)
    clean_text = parser.text
    doc_title = parser.title or f"{uni['shortName']} Official Circular"

    # Prefer linked official circular PDF if present on the notice page
    for href, label in parser.links:
        abs_u = urljoin(final_url, href)
        if not is_official_domain(abs_u, allowed):
            continue
        if (abs_u.lower().endswith(".pdf") or ".pdf?" in abs_u.lower()) and CIRCULAR_LINK_RE.search(f"{abs_u} {label}"):
            pdf_res = download_pdf_fn(abs_u)
            if not pdf_res.error and pdf_res.content and is_official_domain(pdf_res.final_url, allowed):
                ext = extract_pdf_content(pdf_res.content, allow_gemini_ocr=False)
                page_images = []
                send_pdf = pdf_res.content
                if len(pdf_res.content) > MAX_INLINE_PDF_BYTES or ext.page_count > 16:
                    page_images = render_pdf_key_pages_as_images(pdf_res.content, max_pages=8)
                    send_pdf = None
                return {
                    "docUrl": pdf_res.final_url,
                    "circularPdfUrl": pdf_res.final_url,
                    "docType": "pdf",
                    "docHash": pdf_res.content_hash,
                    "docTitle": doc_title,
                    "text": repair_unicode_text(clean_text + "\n\n" + ext.text),
                    "pageCount": ext.page_count,
                    "ocrPages": ext.ocr_pages_processed,
                    "isScanned": ext.is_scanned_pdf,
                    "ocrMethod": ext.ocr_method,
                    "pdfBytes": send_pdf,
                    "pageImages": page_images,
                }

    # Otherwise check embedded scanned circular images on the HTML page
    attached_images: list[tuple[str, bytes]] = []
    ocr_chunks: list[str] = []
    img_hashes: list[str] = []
    img_ocr_pages = 0
    for src, alt in parser.images:
        abs_img = urljoin(final_url, src)
        if not is_official_domain(abs_img, allowed):
            continue
        if IGNORED_IMAGE_RE.search(abs_img) and not CIRCULAR_LINK_RE.search(f"{abs_img} {alt}"):
            continue
        if IMAGE_EXT_RE.search(abs_img):
            img_res = fetch_image_fn(abs_img)
            if not img_res.get("error") and img_res.get("raw"):
                attached_images.append((img_res["contentType"], img_res["raw"]))
                img_hashes.append(img_res["hash"])
                ext_img = extract_image_content(img_res["raw"])
                img_ocr_pages += ext_img.ocr_pages_processed
                if ext_img.text:
                    ocr_chunks.append(ext_img.text)
                if len(attached_images) >= 3:
                    break

    combined_text = repair_unicode_text("\n\n".join(part for part in [clean_text, *ocr_chunks] if part))
    combined_hash = hashlib.sha256(raw_bytes + "|".join(img_hashes).encode("utf-8")).hexdigest()
    return {
        "docUrl": final_url,
        "circularPdfUrl": None,
        "docType": "image" if attached_images and len(clean_text) < 250 else "html",
        "docHash": combined_hash,
        "docTitle": doc_title,
        "text": combined_text,
        "pageCount": max(1, len(attached_images)),
        "ocrPages": img_ocr_pages,
        "isScanned": bool(attached_images),
        "ocrMethod": "gemini-vision" if attached_images else "digital",
        "pdfBytes": None,
        "pageImages": attached_images,
    }


def _is_gemini_api_call_error(errors: list[str]) -> bool:
    """Return True when Gemini never produced a usable model response."""
    prefixes = (
        "Gemini transport error:",
        "Gemini API error HTTP",
        "Gemini returned an empty response.",
        "Gemini returned invalid JSON:",
        "Gemini JSON root must be an object.",
        "Gemini request did not complete.",
        "Gemini call cap reached",
        "Gemini circuit breaker or call cap prevented API call.",
    )
    return any(str(error or "").strip().startswith(prefixes) for error in (errors or []))


def process_review_queue_with_gemini(
    *,
    review_queue: list[dict[str, Any]],
    state: dict[str, Any],
    exams: list[dict[str, Any]],
    notices: list[dict[str, Any]],
    active_unis_by_slug: dict[str, dict[str, Any]],
    started_dhaka: datetime,
    deadline: float,
    api_key: str,
    breaker: GeminiQuotaBreaker,
    fetch_html_fn: Callable[..., dict[str, Any]],
    download_pdf_fn: Callable[..., Any],
    fetch_image_fn: Callable[..., dict[str, Any]],
    gemini_review_fn: Callable[..., tuple[list[dict[str, Any]], list[str]]] = review_circular_with_gemini,
    gemini_http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
) -> dict[str, Any]:
    """
    Process pending needs_review entries stored in monitoring-state.json using Gemini.
    Never modifies Supabase; removes queued entries ONLY after verified box creation/update.
    """
    reviewed_cache: dict[str, dict[str, Any]] = state.setdefault("geminiReviewedHashes", {})
    stats = {
        "geminiReviewsAttempted": 0,
        "geminiReviewsCompleted": 0,
        "geminiReviewsSucceeded": 0,
        "geminiReviewResolvedItems": 0,
        "geminiDuplicatesSuppressed": 0,
        "ocrPagesProcessed": 0,
        "autoPublishedBoxes": 0,
        "updatedCirculars": 0,
        "dataModified": False,
        "noticesModified": False,
        "verifiedItems": [],
        "rejectedItems": [],
        "pendingItems": [],
    }

    if not api_key or not breaker.can_review_more():
        pending_snapshot = [
            {
                "slug": str(it.get("slug") or ""),
                "university": str(it.get("university") or ""),
                "sourceUrl": str(it.get("sourceUrl") or ""),
                "unitKey": it.get("unitKey"),
                "reasons": list(it.get("reasons") or [])[:2],
            }
            for it in review_queue
            if isinstance(it, dict) and it.get("status") == "needs_review"
        ]
        stats["pendingItems"] = pending_snapshot
        return {"reviewQueue": review_queue, **stats}

    # Group eligible needs_review entries by (slug, sourceUrl) so one circular review covers all units.
    grouped_indices: dict[tuple[str, str], list[int]] = {}
    for idx, item in enumerate(review_queue):
        if not isinstance(item, dict) or item.get("status") != "needs_review":
            continue
        slug = str(item.get("slug") or "").strip().lower()
        src_url = str(item.get("sourceUrl") or "").strip()
        uni = active_unis_by_slug.get(slug)
        if not uni or not src_url:
            continue
        if not is_official_domain(src_url, list(uni.get("allowedDomains") or [])):
            continue
        grouped_indices.setdefault((slug, src_url), []).append(idx)

    ranked_groups = sorted(
        grouped_indices.items(),
        key=lambda pair: _prioritize_review_url_score(review_queue[pair[1][0]]),
    )
    # Round-robin by university so one institution with many PDFs cannot consume
    # the entire daily Gemini allowance. Preserve the user's priority institutions.
    review_priority = {"bracu": 0, "kuet": 1, "mist": 2, "nsu": 3, "brur": 4, "nstu": 5, "seu": 6}
    groups_by_slug: dict[str, list[tuple[tuple[str, str], list[int]]]] = {}
    for pair in ranked_groups:
        groups_by_slug.setdefault(pair[0][0], []).append(pair)
    ordered_groups: list[tuple[tuple[str, str], list[int]]] = []
    while groups_by_slug:
        for group_slug in sorted(groups_by_slug, key=lambda value: (review_priority.get(value, 99), value)):
            ordered_groups.append(groups_by_slug[group_slug].pop(0))
            if not groups_by_slug[group_slug]:
                del groups_by_slug[group_slug]

    now_iso = started_dhaka.isoformat(timespec="seconds")
    resolved_keys_to_clear: list[tuple[str, dict[str, Any], str]] = []

    for (slug, src_url), item_indices in ordered_groups:
        if time.monotonic() >= deadline or not breaker.can_review_more():
            break

        uni = active_unis_by_slug[slug]
        combined_reasons: list[str] = []
        unit_hints: list[str] = []
        for idx in item_indices:
            it = review_queue[idx]
            for r in it.get("reasons") or []:
                if str(r) not in combined_reasons:
                    combined_reasons.append(str(r))
            if it.get("unitKey"):
                unit_hints.append(str(it["unitKey"]))

        try:
            fetched = _fetch_original_circular_for_review(
                uni=uni,
                source_url=src_url,
                fetch_html_fn=fetch_html_fn,
                download_pdf_fn=download_pdf_fn,
                fetch_image_fn=fetch_image_fn,
            )
        except Exception as exc:
            fetched = {"error": str(exc)}

        if fetched.get("error"):
            for idx in item_indices:
                review_queue[idx]["lastReviewedAt"] = now_iso
                review_queue[idx]["reviewAttempts"] = int(review_queue[idx].get("reviewAttempts") or 0) + 1
            continue

        stats["ocrPagesProcessed"] += int(fetched.get("ocrPages") or 0)
        doc_hash = str(fetched["docHash"])
        cache_key = f"{slug}|{src_url}"

        # Reject clearly postgraduate-only source documents before calling Gemini.
        # This preserves the daily free-tier allowance for real undergraduate notices.
        source_text = str(fetched.get("text") or "")
        # Reject stale-cycle and unrelated legacy queue entries before they consume
        # scarce Gemini review slots. Keep short/scanned documents for visual review.
        if not _is_current_ug_admission_candidate(
            source_text, str(fetched.get("docTitle") or ""), str(fetched.get("docUrl") or src_url)
        ):
            reason = "Official source is not a current-cycle undergraduate admission circular."
            cached_before = reviewed_cache.get(cache_key) or {}
            reviewed_cache[cache_key] = {
                "contentHash": doc_hash,
                "schemaVersion": GEMINI_REVIEW_SCHEMA_VERSION,
                "reviewedAt": now_iso,
                "model": None,
                "outcome": "rejected_preflight_irrelevant",
                "attempts": int(cached_before.get("attempts") or 0) + 1,
            }
            for idx in item_indices:
                review_queue[idx]["status"] = "rejected"
                review_queue[idx]["reasons"] = [reason]
                review_queue[idx]["lastReviewedAt"] = now_iso
                review_queue[idx]["reviewAttempts"] = int(review_queue[idx].get("reviewAttempts") or 0) + 1
            stats["rejectedItems"].append({
                "slug": slug,
                "university": uni["name"],
                "sourceUrl": src_url,
                "reasons": [reason],
            })
            continue
        if _is_postgraduate_only_source_text(source_text):
            reason = "Official source document is postgraduate-only; excluded from undergraduate review."
            for idx in item_indices:
                review_queue[idx]["status"] = "rejected"
                review_queue[idx]["reasons"] = [reason]
                review_queue[idx]["lastReviewedAt"] = now_iso
                review_queue[idx]["reviewAttempts"] = int(review_queue[idx].get("reviewAttempts") or 0) + 1
            reviewed_cache[cache_key] = {
                "contentHash": doc_hash,
                "schemaVersion": GEMINI_REVIEW_SCHEMA_VERSION,
                "reviewedAt": now_iso,
                "model": None,
                "outcome": "rejected_preflight_postgraduate",
                "attempts": int((reviewed_cache.get(cache_key) or {}).get("attempts") or 0) + 1,
            }
            stats["rejectedItems"].append({
                "slug": slug,
                "university": uni["name"],
                "sourceUrl": src_url,
                "reasons": [reason],
            })
            continue

        cached_rev = reviewed_cache.get(cache_key)
        if (
            isinstance(cached_rev, dict)
            and cached_rev.get("contentHash") == doc_hash
            and int(cached_rev.get("schemaVersion") or 0) == GEMINI_REVIEW_SCHEMA_VERSION
        ):
            stats["geminiDuplicatesSuppressed"] += 1
            continue

        stats["geminiReviewsAttempted"] += 1
        unit_payloads, rev_errors = gemini_review_fn(
            uni=uni,
            source_url=src_url,
            circular_pdf_url=fetched.get("circularPdfUrl"),
            document_title=fetched.get("docTitle"),
            extracted_text=str(fetched.get("text") or ""),
            is_scanned_doc=bool(fetched.get("isScanned")),
            ocr_method=str(fetched.get("ocrMethod") or "digital"),
            existing_reasons=combined_reasons,
            unit_hint=", ".join(unit_hints) if unit_hints else None,
            breaker=breaker,
            api_key=api_key,
            pdf_bytes=fetched.get("pdfBytes"),
            page_images=fetched.get("pageImages"),
            http_json_fn=gemini_http_json_fn,
        )

        # If quota/model circuit breaker tripped before/during call, do NOT cache as reviewed so future runs retry.
        if breaker.quota_exhausted:
            for idx in item_indices:
                review_queue[idx]["lastQuotaErrorAt"] = now_iso
            break

        # A transport/API/JSON failure is not a completed review. Do not cache the
        # content hash, otherwise an unchanged circular would be permanently suppressed.
        if _is_gemini_api_call_error(rev_errors):
            for idx in item_indices:
                review_queue[idx]["lastReviewedAt"] = now_iso
                review_queue[idx]["reviewAttempts"] = int(review_queue[idx].get("reviewAttempts") or 0) + 1
            continue

        stats["geminiReviewsCompleted"] += 1
        require_unit_key = bool(get_university_unit_specs(slug))
        valid_candidates: list[dict[str, Any]] = []
        validation_failures: list[str] = list(rev_errors)

        rejected_statuses = 0
        for extracted in unit_payloads:
            outcome = validate_extracted_circular(
                extracted,
                registry_entry=uni,
                is_scanned_pdf=bool(fetched.get("isScanned")),
                ocr_method=str(extracted.get("ocrMethod") or "gemini"),
                require_unit_key=require_unit_key,
            )
            if outcome.valid:
                valid_candidates.append(
                    {
                        "extracted": extracted,
                        "confidence": outcome.confidence_score,
                        "docHash": doc_hash,
                        "docUrl": fetched.get("docUrl") or src_url,
                        "ocrMethod": str(extracted.get("ocrMethod") or "gemini"),
                    }
                )
            else:
                if outcome.status == "rejected":
                    rejected_statuses += 1
                validation_failures.extend(outcome.errors or outcome.review_reasons or outcome.warnings)

        # Enforce conflict detection when multiple candidates exist for the same unit & cycle
        by_unit_cycle: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for cand in valid_candidates:
            uk = str(cand["extracted"].get("canonicalUnitKey") or "__default__")
            ck = normalize_cycle(cand["extracted"].get("cycle")) or "__unknown__"
            by_unit_cycle.setdefault((uk, ck), []).append(cand)

        any_verified_box = False
        for (_uk, _ck), cands in by_unit_cycle.items():
            conflict, conflict_reasons = _has_schedule_conflict(cands)
            if conflict:
                validation_failures.extend(conflict_reasons)
                continue
            for cand in cands:
                extracted = cand["extracted"]
                action, affected = upsert_admission_box(
                    exams,
                    uni=uni,
                    extracted=extracted,
                    confidence_score=cand["confidence"],
                    content_hash=cand["docHash"],
                    now_iso=now_iso,
                )
                verified = verify_box_in_generated_data(
                    exams,
                    uni=uni,
                    extracted=extracted,
                    action=action,
                    affected=affected,
                )
                if not verified:
                    validation_failures.append(
                        f"Box verification failed after upsert (action={action}); item retained in review queue."
                    )
                    continue

                any_verified_box = True
                stats["geminiReviewsSucceeded"] += 1
                stats["verifiedItems"].append(
                    {
                        "slug": slug,
                        "university": uni["name"],
                        "sourceUrl": cand["docUrl"],
                        "unitKey": extracted.get("canonicalUnitKey"),
                        "action": action,
                        "examDate": extracted.get("examDate"),
                    }
                )
                if action == "created":
                    stats["autoPublishedBoxes"] += len(affected)
                    stats["dataModified"] = True
                elif action == "updated":
                    stats["updatedCirculars"] += len(affected)
                    stats["dataModified"] = True

                clear_unassigned = not bool(validation_failures)
                resolved_keys_to_clear.append((slug, extracted, src_url, clear_unassigned))
                if fetched.get("docUrl") and fetched["docUrl"] != src_url:
                    resolved_keys_to_clear.append((slug, extracted, str(fetched["docUrl"]), clear_unassigned))

                if action in ("created", "updated"):
                    unit_lbl = extracted.get("canonicalUnitLabel") or ""
                    unit_prefix = f" ({unit_lbl})" if unit_lbl else ""
                    summary = (
                        f"Verified official circular processed via Gemini review ({cand['ocrMethod']}){unit_prefix}. "
                        + (f"Exam date: {extracted['examDate']}. " if extracted.get("examDate") else "")
                        + (f"Deadline: {extracted['applicationDeadline']}." if extracted.get("applicationDeadline") else "")
                    ).strip()
                    if append_verified_notice(
                        notices,
                        uni=uni,
                        title=f"{uni['shortName']}{unit_prefix} Admission Circular {extracted.get('cycle') or '2026-27'} Updated",
                        url=cand["docUrl"],
                        notice_date=started_dhaka.date().isoformat(),
                        summary=summary,
                        important=True,
                    ):
                        stats["noticesModified"] = True

        # Determine if this circular was explicitly rejected (e.g., postgraduate-only or validator rejection)
        is_explicit_rejection = not any_verified_box and (
            (bool(unit_payloads) and rejected_statuses == len(unit_payloads))
            or any(
                "postgraduate-only" in str(r).lower() or "unofficial" in str(r).lower()
                for r in validation_failures
            )
        )

        # Record reviewed hash to suppress duplicate retries on unchanged unresolvable circulars.
        reviewed_cache[cache_key] = {
            "contentHash": doc_hash,
            "schemaVersion": GEMINI_REVIEW_SCHEMA_VERSION,
            "reviewedAt": now_iso,
            "model": breaker.verified_model or DEFAULT_GEMINI_REVIEW_MODEL,
            "outcome": "resolved" if any_verified_box and not validation_failures else ("rejected" if is_explicit_rejection else "held"),
            "attempts": int((cached_rev or {}).get("attempts") or 0) + 1,
        }

        if not any_verified_box or validation_failures:
            deduped_reasons = list(dict.fromkeys(str(r) for r in validation_failures if str(r).strip()))
            for idx in item_indices:
                review_queue[idx]["lastReviewedAt"] = now_iso
                review_queue[idx]["reviewAttempts"] = int(review_queue[idx].get("reviewAttempts") or 0) + 1
                if deduped_reasons:
                    review_queue[idx]["reasons"] = deduped_reasons[:4]
                if is_explicit_rejection:
                    review_queue[idx]["status"] = "rejected"
            if is_explicit_rejection:
                stats["rejectedItems"].append(
                    {
                        "slug": slug,
                        "university": uni["name"],
                        "sourceUrl": src_url,
                        "reasons": deduped_reasons[:3],
                    }
                )

    before_len = len(review_queue)
    for r_slug, r_extracted, r_url, r_unassigned in resolved_keys_to_clear:
        review_queue = _clear_resolved_review_items(
            review_queue,
            slug=r_slug,
            extracted=r_extracted,
            source_url=r_url,
            allow_unassigned_source_clear=r_unassigned,
        )
    stats["geminiReviewResolvedItems"] = max(0, before_len - len(review_queue))
    stats["pendingItems"] = [
        {
            "slug": str(it.get("slug") or ""),
            "university": str(it.get("university") or ""),
            "sourceUrl": str(it.get("sourceUrl") or ""),
            "unitKey": it.get("unitKey"),
            "reasons": list(it.get("reasons") or [])[:2],
        }
        for it in review_queue
        if isinstance(it, dict) and it.get("status") == "needs_review"
    ]
    return {"reviewQueue": review_queue, **stats}


def run_autonomous_cycle(
    *,
    run_discovery: bool = True,
    batch_size: int = 0,
    max_runtime_sec: float = 900.0,
    sync_supabase: bool = False,
    merge_curated_seeds: bool | None = None,
    review_queue_only: bool = False,
    max_gemini_reviews: int = DEFAULT_MAX_GEMINI_REVIEWS_PER_RUN,
    trigger_deploy_hook: bool = False,
    origin_state_url: str | None = None,
    registry_path: Path = REGISTRY_FILE,
    data_path: Path = DATA_FILE,
    notices_path: Path = NOTICES_FILE,
    state_path: Path = STATE_FILE,
    status_path: Path = STATUS_FILE,
    fetch_html_fn: Callable[..., dict[str, Any]] = _default_fetch_html,
    download_pdf_fn: Callable[..., Any] = download_pdf,
    fetch_image_fn: Callable[..., dict[str, Any]] = _default_fetch_image,
    gemini_review_fn: Callable[..., tuple[list[dict[str, Any]], list[str]]] = review_circular_with_gemini,
    gemini_http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
    gemini_sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    """Execute one daily Asia/Dhaka monitoring, discovery, PDF/OCR extraction, Gemini review, validation, conflict check, and publishing cycle."""
    started_utc = datetime.now(timezone.utc)
    started_dhaka = datetime.now(DHAKA_TZ)
    deadline = time.monotonic() + max(30.0, float(max_runtime_sec))
    run_key = f"run-{started_dhaka.strftime('%Y%m%d-%H%M%S')}"

    should_merge_curated = (
        (registry_path == REGISTRY_FILE or not registry_path.exists())
        if merge_curated_seeds is None
        else bool(merge_curated_seeds)
    )
    registry = ensure_registry(registry_path=registry_path, data_path=data_path, merge_curated=should_merge_curated)
    state = load_monitoring_state(state_path)
    if origin_state_url and not (state.get("reviewQueue") or []):
        remote_state = _load_origin_monitoring_state(origin_state_url)
        if remote_state and isinstance(remote_state.get("reviewQueue"), list):
            state["reviewQueue"] = remote_state["reviewQueue"]
            if isinstance(remote_state.get("geminiReviewedHashes"), dict):
                state["geminiReviewedHashes"] = {
                    **remote_state["geminiReviewedHashes"],
                    **(state.get("geminiReviewedHashes") or {}),
                }
    exams = load_data_exams(data_path)
    notices = load_notices_list(notices_path)

    discovery_report = {"newlyDiscovered": [], "newlyExcluded": [], "errors": []}
    if run_discovery and not review_queue_only:
        discovery_report = discover_and_verify_universities(registry)

    all_unis = registry.get("universities") or []
    priority_slugs = {"bracu": 0, "kuet": 1, "mist": 2, "nsu": 3, "brur": 4, "nstu": 5, "seu": 6}
    active_unis = sorted(
        (u for u in all_unis if u.get("conductsAdmissionTest") and u.get("monitoringEnabled")),
        key=lambda u: (priority_slugs.get(str(u.get("slug") or ""), 99), str(u.get("shortName") or "").lower()),
    )
    active_unis_by_slug = {str(u.get("slug") or "").strip().lower(): u for u in active_unis if u.get("slug")}
    excluded_unis = [u for u in all_unis if not u.get("conductsAdmissionTest")]

    if review_queue_only:
        selected_unis = []
    elif batch_size > 0 and len(active_unis) > batch_size:
        cursor = int(state.get("cursor") or 0) % len(active_unis)
        selected_unis = (active_unis[cursor:] + active_unis[:cursor])[:batch_size]
        state["cursor"] = (cursor + batch_size) % len(active_unis)
    else:
        selected_unis = active_unis
        state["cursor"] = 0

    source_cache_map: dict[str, dict[str, Any]] = _prepare_source_cache(state)
    review_queue: list[dict[str, Any]] = list(state.get("reviewQueue") or [])
    circular_docs_to_sync: list[dict[str, Any]] = []
    recent_errors: list[dict[str, str]] = []
    source_health: dict[str, str] = {}

    validated_ug_candidate_keys: set[tuple[str, str, str, str]] = set()
    stats = {
        "totalMonitoredUniversities": len(active_unis),
        "excludedNonTestUniversities": len(excluded_unis),
        "universitiesScheduledThisRun": len(selected_unis),
        "universitiesCheckedThisRun": 0,
        "universitiesRemainingThisRun": len(selected_unis),
        "successfullyScannedUniversities": 0,
        "failedScans": 0,
        "candidateDocumentsDetected": 0,
        "validatedUGCirculars": 0,
        "newlyDetectedCirculars": 0,
        "autoPublishedBoxes": 0,
        "updatedCirculars": 0,
        "heldForReview": 0,
        "ocrPagesProcessed": 0,
        "newlyDiscoveredUniversities": len(discovery_report.get("newlyDiscovered") or []),
        "geminiReviewsAttempted": 0,
        "geminiReviewsCompleted": 0,
        "geminiReviewsSucceeded": 0,
        "geminiReviewResolvedItems": 0,
        "geminiDuplicatesSuppressed": 0,
    }

    data_modified = False
    notices_modified = False

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    breaker = GeminiQuotaBreaker(
        max_reviews=int(max_gemini_reviews),
        min_interval_sec=0.0 if gemini_sleep_fn is not time.sleep else 4.5,
        sleep_fn=gemini_sleep_fn,
    )

    gemini_review_report: dict[str, Any] = {
        "verifiedItems": [],
        "rejectedItems": [],
        "pendingItems": [
            {
                "slug": str(it.get("slug") or ""),
                "university": str(it.get("university") or ""),
                "sourceUrl": str(it.get("sourceUrl") or ""),
                "unitKey": it.get("unitKey"),
                "reasons": list(it.get("reasons") or [])[:2],
            }
            for it in review_queue
            if isinstance(it, dict) and it.get("status") == "needs_review"
        ],
    }

    if review_queue and api_key and breaker.max_reviews > 0:
        rq_res = process_review_queue_with_gemini(
            review_queue=review_queue,
            state=state,
            exams=exams,
            notices=notices,
            active_unis_by_slug=active_unis_by_slug,
            started_dhaka=started_dhaka,
            deadline=deadline,
            api_key=api_key,
            breaker=breaker,
            fetch_html_fn=fetch_html_fn,
            download_pdf_fn=download_pdf_fn,
            fetch_image_fn=fetch_image_fn,
            gemini_review_fn=gemini_review_fn,
            gemini_http_json_fn=gemini_http_json_fn,
        )
        review_queue = rq_res["reviewQueue"]
        gemini_review_report = {
            "verifiedItems": list(rq_res.get("verifiedItems") or []),
            "rejectedItems": list(rq_res.get("rejectedItems") or []),
            "pendingItems": list(rq_res.get("pendingItems") or []),
        }
        for skey in (
            "geminiReviewsAttempted",
            "geminiReviewsCompleted",
            "geminiReviewsSucceeded",
            "geminiReviewResolvedItems",
            "geminiDuplicatesSuppressed",
            "ocrPagesProcessed",
            "autoPublishedBoxes",
            "updatedCirculars",
        ):
            stats[skey] += int(rq_res.get(skey) or 0)
        if rq_res.get("dataModified"):
            data_modified = True
        if rq_res.get("noticesModified"):
            notices_modified = True

    for uni in selected_unis:
        if time.monotonic() >= deadline:
            break

        stats["universitiesCheckedThisRun"] += 1
        slug = uni["slug"]
        notice_urls = list(uni.get("noticeBoardUrls") or [])
        portal_url = uni.get("admissionPortalUrl") or ""
        urls = list(dict.fromkeys([*notice_urls[:3], portal_url, *notice_urls[3:]]))
        urls = [u for u in urls if isinstance(u, str) and u.startswith("https://")][:4]
        uni_scan_ok = False
        uni_errors: list[str] = []

        # Buffer valid per-unit candidates across all official URLs for conflict checking before publishing
        staged_by_unit_cycle: dict[tuple[str, str], list[dict[str, Any]]] = {}

        for src_url in urls:
            if time.monotonic() >= deadline:
                break
            cached = source_cache_map.get(src_url) or {}
            try:
                page = fetch_html_fn(src_url, etag=cached.get("etag"), last_modified=cached.get("lastModified"))
                uni_scan_ok = True
                if page.get("unchanged"):
                    continue

                raw_bytes = page.get("raw") or str(page.get("text") or "").encode("utf-8")
                ctype = str(page.get("contentType") or "")

                candidate_texts: list[tuple[str, str, str, bool, str, str, int, int, str | None]] = []
                # Tuple: (doc_url, doc_type, hash, is_scanned, ocr_method, text, page_count, ocr_pages, doc_title)
                if "pdf" in ctype or src_url.lower().endswith(".pdf"):
                    pdf_res = download_pdf_fn(
                        src_url,
                        etag=cached.get("etag"),
                        last_modified=cached.get("lastModified"),
                        known_hash=cached.get("hash"),
                    )
                    if not pdf_res.error and not pdf_res.unchanged and pdf_res.content:
                        ext = extract_pdf_content(
                            pdf_res.content,
                            allow_gemini_ocr=bool(api_key and breaker.can_review_more()),
                            gemini_extractor=lambda raw_pdf: gemini_ocr_pdf(
                                raw_pdf,
                                api_key=api_key,
                                breaker=breaker,
                                http_json_fn=gemini_http_json_fn,
                            ),
                        )
                        stats["ocrPagesProcessed"] += ext.ocr_pages_processed
                        if _is_current_ug_admission_candidate(ext.text, f"{uni['shortName']} PDF Circular", pdf_res.final_url):
                            candidate_texts.append(
                                (
                                    pdf_res.final_url,
                                    "pdf",
                                    pdf_res.content_hash,
                                    ext.is_scanned_pdf,
                                    ext.ocr_method,
                                    ext.text,
                                    ext.page_count,
                                    ext.ocr_pages_processed,
                                    f"{uni['shortName']} PDF Circular",
                                )
                            )
                        source_cache_map[src_url] = {
                            "hash": pdf_res.content_hash,
                            "etag": pdf_res.etag,
                            "lastModified": pdf_res.last_modified,
                            "checkedAt": started_dhaka.isoformat(timespec="seconds"),
                        }
                else:
                    html_text = str(page.get("text") or "")
                    html_hash = hashlib.sha256(raw_bytes).hexdigest()
                    parser = _HtmlScraper()
                    parser.feed(html_text)
                    clean_html_text = parser.text
                    doc_title = parser.title or f"{uni['shortName']} Official Circular"

                    admission_page_candidate = (
                        _is_admission_candidate_page(clean_html_text, doc_title, src_url)
                        and _is_current_ug_admission_candidate(clean_html_text, doc_title, src_url)
                    )
                    if (
                        html_hash != cached.get("hash")
                        and len(clean_html_text) >= 120
                        and admission_page_candidate
                    ):
                        candidate_texts.append(
                            (page.get("url") or src_url, "html", html_hash, False, "digital", clean_html_text, 1, 0, doc_title)
                        )
                        source_cache_map[src_url] = {
                            "hash": html_hash,
                            "etag": page.get("etag"),
                            "lastModified": page.get("lastModified"),
                            "checkedAt": started_dhaka.isoformat(timespec="seconds"),
                        }

                    pdf_links: list[str] = []
                    for href, label in parser.links:
                        abs_u = urljoin(page.get("url") or src_url, href)
                        parsed_u = urlparse(abs_u)
                        if parsed_u.scheme != "https":
                            continue
                        if abs_u.lower().endswith(".pdf") or ".pdf?" in abs_u.lower():
                            if _should_include_pdf_link(
                                abs_u,
                                label,
                                admission_page_candidate=admission_page_candidate,
                                already_selected=bool(pdf_links),
                            ):
                                if abs_u not in pdf_links:
                                    pdf_links.append(abs_u)

                    for pdf_url in pdf_links[:2]:
                        pdf_cached = source_cache_map.get(pdf_url) or {}
                        pdf_res = download_pdf_fn(
                            pdf_url,
                            etag=pdf_cached.get("etag"),
                            last_modified=pdf_cached.get("lastModified"),
                            known_hash=pdf_cached.get("hash"),
                        )
                        if pdf_res.error or pdf_res.unchanged or not pdf_res.content:
                            continue
                        ext = extract_pdf_content(
                            pdf_res.content,
                            allow_gemini_ocr=bool(api_key and breaker.can_review_more()),
                            gemini_extractor=lambda raw_pdf: gemini_ocr_pdf(
                                raw_pdf,
                                api_key=api_key,
                                breaker=breaker,
                                http_json_fn=gemini_http_json_fn,
                            ),
                        )
                        stats["ocrPagesProcessed"] += ext.ocr_pages_processed
                        if _is_current_ug_admission_candidate(ext.text, f"{uni['shortName']} PDF Circular", pdf_res.final_url):
                            candidate_texts.append(
                                (
                                    pdf_res.final_url,
                                    "pdf",
                                    pdf_res.content_hash,
                                    ext.is_scanned_pdf,
                                    ext.ocr_method,
                                    ext.text,
                                    ext.page_count,
                                    ext.ocr_pages_processed,
                                    f"{uni['shortName']} PDF Circular",
                                )
                            )
                        source_cache_map[pdf_url] = {
                            "hash": pdf_res.content_hash,
                            "etag": pdf_res.etag,
                            "lastModified": pdf_res.last_modified,
                            "checkedAt": started_dhaka.isoformat(timespec="seconds"),
                        }

                for doc_url, doc_type, doc_hash, is_scanned, ocr_method, doc_text, page_count, _, doc_title in candidate_texts:
                    stats["candidateDocumentsDetected"] += 1
                    bundle = extract_circular_unit_payloads(
                        doc_text,
                        uni_slug=slug,
                        university_name=uni["name"],
                        source_url=doc_url,
                        circular_pdf_url=doc_url if doc_type == "pdf" else None,
                        document_title=doc_title,
                        page_number=None,
                        ocr_method=ocr_method,
                        use_gemini_refinement=False,
                        breaker=breaker,
                    )
                    ambiguous_segs = bundle.get("ambiguousSegments") or []
                    if ambiguous_segs:
                        stats["heldForReview"] += 1
                        review_queue.append(
                            {
                                "university": uni["name"],
                                "slug": slug,
                                "sourceUrl": doc_url,
                                "status": "needs_review",
                                "confidence": 0.5,
                                "reasons": [
                                    f"Ambiguous multi-unit segment(s) skipped from auto-publishing: {ambiguous_segs[0][:140]}"
                                ],
                                "detectedAt": started_dhaka.isoformat(timespec="seconds"),
                            }
                        )

                    unit_payloads = bundle.get("unitPayloads") or [bundle["document"]]
                    require_unit_key = bool(get_university_unit_specs(slug))

                    for extracted in unit_payloads:
                        outcome = validate_extracted_circular(
                            extracted,
                            registry_entry=uni,
                            is_scanned_pdf=is_scanned,
                            ocr_method=ocr_method,
                            require_unit_key=require_unit_key,
                        )
                        circular_docs_to_sync.append(
                            {
                                "university_slug": slug,
                                "source_url": doc_url,
                                "document_type": doc_type,
                                "content_hash": doc_hash,
                                "page_count": page_count,
                                "is_scanned_pdf": is_scanned,
                                "ocr_method": ocr_method,
                                "title": f"{uni['shortName']} {extracted.get('canonicalUnitLabel') or doc_type.upper()} Circular",
                                "extracted_payload": extracted,
                                "confidence_score": outcome.confidence_score,
                                "validation_status": outcome.status,
                                "validation_errors": outcome.errors or outcome.warnings,
                            }
                        )

                        if outcome.valid:
                            unit_key = str(extracted.get("canonicalUnitKey") or "__default__")
                            cycle_key = normalize_cycle(extracted.get("cycle")) or "__unknown__"
                            validated_key = (slug, unit_key, cycle_key, doc_hash)
                            if validated_key not in validated_ug_candidate_keys:
                                validated_ug_candidate_keys.add(validated_key)
                                stats["validatedUGCirculars"] += 1
                                stats["newlyDetectedCirculars"] += 1
                            staged_by_unit_cycle.setdefault((unit_key, cycle_key), []).append(
                                {
                                    "extracted": extracted,
                                    "confidence": outcome.confidence_score,
                                    "docHash": doc_hash,
                                    "docUrl": doc_url,
                                    "ocrMethod": ocr_method,
                                }
                            )
                        else:
                            stats["heldForReview"] += 1
                            review_queue.append(
                                {
                                    "university": uni["name"],
                                    "slug": slug,
                                    "unitKey": extracted.get("canonicalUnitKey"),
                                    "sourceUrl": doc_url,
                                    "status": outcome.status,
                                    "confidence": outcome.confidence_score,
                                    "reasons": outcome.errors or outcome.review_reasons or outcome.warnings,
                                    "detectedAt": started_dhaka.isoformat(timespec="seconds"),
                                }
                            )

            except Exception as exc:
                uni_errors.append(f"{src_url}: {exc}")

        # Resolve staged unit candidates — detect conflicts across official sources before publishing
        for (unit_key, cycle_key), candidates in staged_by_unit_cycle.items():
            conflict, conflict_reasons = _has_schedule_conflict(candidates)
            if conflict:
                stats["heldForReview"] += len(candidates)
                review_queue.append(
                    {
                        "university": uni["name"],
                        "slug": slug,
                        "unitKey": unit_key,
                        "cycle": cycle_key,
                        "sourceUrl": candidates[0]["docUrl"],
                        "conflictingSources": [c["docUrl"] for c in candidates],
                        "status": "needs_review",
                        "confidence": max(c["confidence"] for c in candidates),
                        "reasons": conflict_reasons,
                        "detectedAt": started_dhaka.isoformat(timespec="seconds"),
                    }
                )
                continue

            for cand in candidates:
                extracted = cand["extracted"]
                action, affected = upsert_admission_box(
                    exams,
                    uni=uni,
                    extracted=extracted,
                    confidence_score=cand["confidence"],
                    content_hash=cand["docHash"],
                    now_iso=started_dhaka.isoformat(timespec="seconds"),
                )
                verified = verify_box_in_generated_data(
                    exams,
                    uni=uni,
                    extracted=extracted,
                    action=action,
                    affected=affected,
                )
                if action == "created" and verified:
                    stats["autoPublishedBoxes"] += len(affected)
                    data_modified = True
                elif action == "updated" and verified:
                    stats["updatedCirculars"] += len(affected)
                    data_modified = True
                elif action == "skipped" or (action in ("created", "updated") and not verified):
                    stats["heldForReview"] += 1
                    review_queue.append(
                        {
                            "university": uni["name"],
                            "slug": slug,
                            "unitKey": extracted.get("canonicalUnitKey"),
                            "sourceUrl": cand["docUrl"],
                            "status": "needs_review",
                            "confidence": cand["confidence"],
                            "reasons": [
                                "Unit resolution skipped because canonical unit could not be uniquely determined."
                                if action == "skipped"
                                else "Box verification failed after publication attempt; item retained in review queue."
                            ],
                            "detectedAt": started_dhaka.isoformat(timespec="seconds"),
                        }
                    )

                if verified:
                    review_queue = _clear_resolved_review_items(
                        review_queue,
                        slug=slug,
                        extracted=extracted,
                        source_url=cand["docUrl"],
                    )

                if action in ("created", "updated") and verified:
                    unit_lbl = extracted.get("canonicalUnitLabel") or ""
                    unit_prefix = f" ({unit_lbl})" if unit_lbl else ""
                    summary = (
                        f"Verified official circular processed ({cand['ocrMethod']} extraction){unit_prefix}. "
                        + (f"Exam date: {extracted['examDate']}. " if extracted.get("examDate") else "")
                        + (f"Deadline: {extracted['applicationDeadline']}." if extracted.get("applicationDeadline") else "")
                    ).strip()
                    if append_verified_notice(
                        notices,
                        uni=uni,
                        title=f"{uni['shortName']}{unit_prefix} Admission Circular {extracted.get('cycle') or '2026-27'} Updated",
                        url=cand["docUrl"],
                        notice_date=started_dhaka.date().isoformat(),
                        summary=summary,
                        important=True,
                    ):
                        notices_modified = True

        uni["lastScannedAt"] = started_dhaka.isoformat(timespec="seconds")
        if uni_scan_ok:
            stats["successfullyScannedUniversities"] += 1
            uni["lastSuccessAt"] = started_dhaka.isoformat(timespec="seconds")
            uni["lastStatus"] = "ok"
            uni["lastError"] = None
            uni["consecutiveFailures"] = 0
            source_health[slug] = "ok"
        else:
            stats["failedScans"] += 1
            err_msg = "; ".join(uni_errors[:2]) or "All university notice/admission URLs failed"
            uni["lastStatus"] = "failed"
            uni["lastError"] = err_msg[:260]
            uni["consecutiveFailures"] = int(uni.get("consecutiveFailures") or 0) + 1
            source_health[slug] = "failed"
            recent_errors.append(
                {
                    "university": uni["name"],
                    "shortName": uni["shortName"],
                    "error": err_msg[:220],
                    "at": started_dhaka.isoformat(timespec="seconds"),
                }
            )

    stats["universitiesRemainingThisRun"] = max(0, len(selected_unis) - stats["universitiesCheckedThisRun"])
    state["lastRunKey"] = run_key
    state["reviewQueue"] = _bound_review_queue(review_queue, closed_limit=80)

    if data_modified:
        save_data_exams(exams, data_path)
    if notices_modified:
        save_notices_list(notices, notices_path)

    save_registry(registry, registry_path)
    save_monitoring_state(state, state_path)

    # Check multi-unit completeness against the active cycle (JU: A, B, C, C1, D, E and IBA-JU).
    completeness_by_slug: dict[str, dict[str, Any]] = {}
    incomplete_multi_unit: list[dict[str, Any]] = []
    dhaka_now = datetime.now(DHAKA_TZ)
    cycle_start_year = dhaka_now.year if dhaka_now.month >= 5 else dhaka_now.year - 1
    active_cycle = os.environ.get("ADMISSION_CYCLE", "").strip() or f"{cycle_start_year}-{str(cycle_start_year + 1)[-2:]}"
    for u in active_unis:
        uslug = u["slug"]
        if get_university_unit_specs(uslug):
            comp = check_university_unit_completeness(u, exams, cycle_prefix=active_cycle)
            comp_payload = {
                "expectedCount": comp.expected_count,
                "verifiedCount": comp.verified_count,
                "presentKeys": comp.present_keys,
                "missingKeys": comp.missing_keys,
                "missingLabels": comp.missing_labels,
                "missingRegularUnits": comp.missing_regular_units,
                "missingIbaJu": comp.missing_iba_ju,
                "complete": comp.complete,
                "warnings": comp.warnings,
            }
            completeness_by_slug[uslug] = comp_payload
            if not comp.complete:
                incomplete_multi_unit.append(
                    {
                        "slug": uslug,
                        "shortName": u["shortName"],
                        "name": u["name"],
                        **comp_payload,
                    }
                )

    completed_utc = datetime.now(timezone.utc)
    completed_dhaka = datetime.now(DHAKA_TZ)
    duration_sec = round((completed_utc - started_utc).total_seconds(), 2)
    run_status = "ok"
    if stats["successfullyScannedUniversities"] == 0 and selected_unis:
        run_status = "failed"
    elif (
        stats["failedScans"] > 0
        or discovery_report.get("errors")
        or incomplete_multi_unit
        or stats["universitiesCheckedThisRun"] < len(selected_unis)
    ):
        run_status = "partial"

    last_success_iso = completed_dhaka.isoformat(timespec="seconds") if stats["successfullyScannedUniversities"] > 0 else None
    if last_success_iso is None and review_queue_only and status_path.exists():
        try:
            prev_status = json.loads(status_path.read_text(encoding="utf-8"))
            if isinstance(prev_status, dict):
                last_success_iso = prev_status.get("lastSuccessfulScanAt") or None
        except Exception:
            last_success_iso = None

    monitoring_summary = {
        "runKey": run_key,
        "mode": "review-queue-only" if review_queue_only else "autonomous-daily",
        "timezone": "Asia/Dhaka",
        "status": run_status,
        "totalMonitoredUniversities": stats["totalMonitoredUniversities"],
        "excludedNonTestUniversities": stats["excludedNonTestUniversities"],
        "universitiesScheduledThisRun": stats["universitiesScheduledThisRun"],
        "universitiesCheckedThisRun": stats["universitiesCheckedThisRun"],
        "universitiesRemainingThisRun": stats["universitiesRemainingThisRun"],
        "successfullyScannedUniversities": stats["successfullyScannedUniversities"],
        "failedScans": stats["failedScans"],
        "candidateDocumentsDetected": stats["candidateDocumentsDetected"],
        "validatedUGCirculars": stats["validatedUGCirculars"],
        "newlyDetectedCirculars": stats["newlyDetectedCirculars"],
        "autoPublishedBoxes": stats["autoPublishedBoxes"],
        "updatedCirculars": stats["updatedCirculars"],
        "heldForReview": stats["heldForReview"],
        "newlyDiscoveredUniversities": stats["newlyDiscoveredUniversities"],
        "ocrPagesProcessed": stats["ocrPagesProcessed"],
        "geminiModel": breaker.verified_model or DEFAULT_GEMINI_REVIEW_MODEL,
        "geminiModelStatus": breaker.model_check.status if breaker.model_check else ("missing_key" if not api_key else "not_invoked"),
        "geminiMaxReviewsPerRun": breaker.max_reviews,
        "geminiReviewsAttempted": max(stats["geminiReviewsAttempted"], breaker.reviews_used),
        "geminiReviewsCompleted": stats["geminiReviewsCompleted"],
        "geminiReviewsSucceeded": stats["geminiReviewsSucceeded"],
        "geminiReviewResolvedItems": stats["geminiReviewResolvedItems"],
        "geminiDuplicatesSuppressed": stats["geminiDuplicatesSuppressed"],
        "geminiQuotaLimited": breaker.quota_exhausted,
        "geminiCircuitBreakerReason": breaker.breaker_reason or None,
        "geminiReviewReport": gemini_review_report,
        "reviewQueueRemaining": len(state.get("reviewQueue") or []),
        "pendingReviewCount": sum(
            1 for item in (state.get("reviewQueue") or []) if isinstance(item, dict) and item.get("status") == "needs_review"
        ),
        "rejectedReviewCount": sum(
            1 for item in (state.get("reviewQueue") or []) if isinstance(item, dict) and item.get("status") != "needs_review"
        ),
        "incompleteMultiUnitCount": len(incomplete_multi_unit),
        "incompleteMultiUnitUniversities": incomplete_multi_unit,
        "lastSuccessfulScanAt": last_success_iso,
        "durationSec": duration_sec,
        "recentErrors": recent_errors[:15],
        "universities": [
            {
                "slug": u["slug"],
                "name": u["name"],
                "shortName": u["shortName"],
                "institutionType": u.get("institutionType"),
                "conductsAdmissionTest": bool(u.get("conductsAdmissionTest", True)),
                "lastScannedAt": u.get("lastScannedAt"),
                "lastSuccessAt": u.get("lastSuccessAt"),
                "lastStatus": u.get("lastStatus"),
                "lastError": u.get("lastError"),
                "admissionPortalUrl": u.get("admissionPortalUrl"),
                "unitCompleteness": completeness_by_slug.get(u["slug"]),
            }
            for u in active_unis
        ],
    }
    save_monitoring_status(monitoring_summary, status_path)

    sync_res = {
        "synced": False,
        "reason": "disabled-review-queue-only" if review_queue_only else "disabled",
    }
    if sync_supabase and not review_queue_only:
        run_record = {
            "run_key": run_key,
            "mode": monitoring_summary["mode"],
            "timezone": "Asia/Dhaka",
            "status": run_status,
            "total_monitored_universities": stats["totalMonitoredUniversities"],
            "successfully_scanned_universities": stats["successfullyScannedUniversities"],
            "failed_scans": stats["failedScans"],
            "newly_detected_circulars": stats["newlyDetectedCirculars"],
            "auto_published_boxes": stats["autoPublishedBoxes"],
            "updated_circulars": stats["updatedCirculars"],
            "held_for_review": stats["heldForReview"],
            "newly_discovered_universities": stats["newlyDiscoveredUniversities"],
            "excluded_non_test_universities": stats["excludedNonTestUniversities"],
            "ocr_pages_processed": stats["ocrPagesProcessed"],
            "duration_sec": duration_sec,
            "started_at": started_utc.isoformat(timespec="seconds"),
            "completed_at": completed_utc.isoformat(timespec="seconds"),
            "last_successful_scan_at": last_success_iso,
            "recent_errors": recent_errors[:20],
            "source_health": source_health,
            "unit_completeness": incomplete_multi_unit,
        }
        sync_res = sync_all_to_supabase(
            universities=all_unis,
            circular_docs=circular_docs_to_sync,
            exams=exams,
            notices=notices,
            run_record=run_record,
        )

    deploy_res = {
        "triggered": False,
        "reason": "disabled-review-queue-only" if review_queue_only else "disabled",
    }
    if trigger_deploy_hook and not review_queue_only and (stats["autoPublishedBoxes"] > 0 or stats["updatedCirculars"] > 0):
        deploy_res = trigger_vercel_deploy_hook()

    return {
        **monitoring_summary,
        "dataModified": data_modified,
        "noticesModified": notices_modified,
        "supabaseSync": sync_res,
        "vercelDeployHook": deploy_res,
    }
