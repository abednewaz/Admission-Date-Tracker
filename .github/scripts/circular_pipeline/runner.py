from __future__ import annotations

import hashlib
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
from .extractor import extract_circular_unit_payloads
from .pdf_ocr import download_pdf, extract_pdf_content, repair_unicode_text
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
from .unit_registry import check_university_unit_completeness, get_university_unit_specs
from .validator import validate_extracted_circular

CIRCULAR_LINK_RE = re.compile(
    r"(?:circular|notice|admission|undergraduate|1st\s*year|schedule|prospectus|instruction|"
    r"ভর্তি|বিজ্ঞপ্তি|নোটিশ|স্নাতক)",
    re.I,
)

# Bump when extraction, validation, or source-selection logic changes so cached pages
# are re-fetched and re-evaluated instead of silently retaining old review outcomes.
PIPELINE_VERSION = 2


def _dedupe_review_queue(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep one latest review item for each university/source/unit/cycle/reason identity."""
    unique: dict[tuple[Any, ...], dict[str, Any]] = {}
    for item in entries:
        if not isinstance(item, dict):
            continue
        reasons = tuple(str(x) for x in (item.get("reasons") or []))
        conflicts = tuple(sorted(str(x) for x in (item.get("conflictingSources") or [])))
        key = (
            str(item.get("slug") or ""),
            str(item.get("sourceUrl") or ""),
            str(item.get("unitKey") or ""),
            normalize_cycle(item.get("cycle")),
            str(item.get("status") or ""),
            reasons,
            conflicts,
        )
        unique[key] = item
    return list(unique.values())


def _clear_resolved_review_items(
    entries: list[dict[str, Any]],
    *,
    slug: str,
    extracted: dict[str, Any],
    source_url: str,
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
        same_source_single_unit = (
            not item_unit and not target_unit and str(item.get("sourceUrl") or "") == source_url
        )
        if same_cycle and ((same_unit and bool(target_unit)) or same_source_single_unit):
            continue
        remaining.append(item)
    return remaining


def _prepare_source_cache(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Invalidate old source hashes once when the extraction pipeline changes."""
    if state.get("pipelineVersion") != PIPELINE_VERSION:
        state["sources"] = {}
        state["pipelineVersion"] = PIPELINE_VERSION
    return state.setdefault("sources", {})


class _HtmlScraper(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self._in_href: str | None = None
        self._buf: list[str] = []
        self._skip_depth = 0
        self._in_title = False
        self._title_buf: list[str] = []
        self._text: list[str] = []
        self._in_block_row = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in ("script", "style", "noscript", "nav", "footer"):
            self._skip_depth += 1
        if t == "title":
            self._in_title = True
        if t in ("tr", "li", "p", "div", "h1", "h2", "h3", "h4", "br"):
            self._text.append("\n")
        if t in ("td", "th") and self._skip_depth == 0:
            self._text.append(" | ")
        if t == "a":
            href = (dict(attrs).get("href") or "").strip()
            if href:
                self._in_href = href
                self._buf = []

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
        "Referer": f"{parsed.scheme}://{parsed.netloc}/",
    }
    if etag:
        headers["If-None-Match"] = etag
    if last_modified:
        headers["If-Modified-Since"] = last_modified

    if requests is not None:
        last_error: Exception | None = None
        for attempt in range(3):
            try:
                resp = requests.get(url, headers=headers, timeout=(12, 25), allow_redirects=True, verify=True)
                if resp.status_code == 304:
                    return {"status": 304, "unchanged": True, "url": url, "etag": etag, "lastModified": last_modified}
                if resp.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                    retry_after = resp.headers.get("Retry-After")
                    try:
                        delay = min(12.0, max(1.0, float(retry_after))) if retry_after else 1.5 * (2 ** attempt)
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
                    if "certificate verify failed" in message or "certificateverifyfailed" in message or attempt >= 2:
                        raise
                elif attempt >= 2 or isinstance(exc, requests.exceptions.HTTPError):
                    raise
                time.sleep(1.5 * (2 ** attempt))
        if last_error:
            raise last_error

    req = Request(url, headers=headers)
    with urlopen(req, timeout=20) as resp:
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


def run_autonomous_cycle(
    *,
    run_discovery: bool = True,
    batch_size: int = 0,
    max_runtime_sec: float = 900.0,
    sync_supabase: bool = False,
    merge_curated_seeds: bool | None = None,
    registry_path: Path = REGISTRY_FILE,
    data_path: Path = DATA_FILE,
    notices_path: Path = NOTICES_FILE,
    state_path: Path = STATE_FILE,
    status_path: Path = STATUS_FILE,
    fetch_html_fn: Callable[..., dict[str, Any]] = _default_fetch_html,
    download_pdf_fn: Callable[..., Any] = download_pdf,
) -> dict[str, Any]:
    """Execute one daily Asia/Dhaka monitoring, discovery, PDF/OCR extraction, validation, conflict check, and publishing cycle."""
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
    exams = load_data_exams(data_path)
    notices = load_notices_list(notices_path)

    discovery_report = {"newlyDiscovered": [], "newlyExcluded": [], "errors": []}
    if run_discovery:
        discovery_report = discover_and_verify_universities(registry)

    all_unis = registry.get("universities") or []
    priority_slugs = {"bracu": 0, "kuet": 1, "mist": 2, "nsu": 3, "brur": 4, "nstu": 5, "seu": 6}
    active_unis = sorted(
        (u for u in all_unis if u.get("conductsAdmissionTest") and u.get("monitoringEnabled")),
        key=lambda u: (priority_slugs.get(str(u.get("slug") or ""), 99), str(u.get("shortName") or "").lower()),
    )
    excluded_unis = [u for u in all_unis if not u.get("conductsAdmissionTest")]

    if batch_size > 0 and len(active_unis) > batch_size:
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

    stats = {
        "totalMonitoredUniversities": len(active_unis),
        "excludedNonTestUniversities": len(excluded_unis),
        "universitiesCheckedThisRun": len(selected_unis),
        "successfullyScannedUniversities": 0,
        "failedScans": 0,
        "newlyDetectedCirculars": 0,
        "autoPublishedBoxes": 0,
        "updatedCirculars": 0,
        "heldForReview": 0,
        "ocrPagesProcessed": 0,
        "newlyDiscoveredUniversities": len(discovery_report.get("newlyDiscovered") or []),
    }

    data_modified = False
    notices_modified = False

    for uni in selected_unis:
        if time.monotonic() >= deadline:
            break

        slug = uni["slug"]
        urls = list(dict.fromkeys([*(uni.get("noticeBoardUrls") or []), uni.get("admissionPortalUrl") or ""]))
        urls = [u for u in urls if isinstance(u, str) and u.startswith("https://")][:6]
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
                        ext = extract_pdf_content(pdf_res.content)
                        stats["ocrPagesProcessed"] += ext.ocr_pages_processed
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

                    if html_hash != cached.get("hash") and len(clean_html_text) >= 120:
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
                            if CIRCULAR_LINK_RE.search(f"{abs_u} {label}") or len(pdf_links) < 1:
                                if abs_u not in pdf_links:
                                    pdf_links.append(abs_u)

                    for pdf_url in pdf_links[:3]:
                        pdf_cached = source_cache_map.get(pdf_url) or {}
                        pdf_res = download_pdf_fn(
                            pdf_url,
                            etag=pdf_cached.get("etag"),
                            last_modified=pdf_cached.get("lastModified"),
                            known_hash=pdf_cached.get("hash"),
                        )
                        if pdf_res.error or pdf_res.unchanged or not pdf_res.content:
                            continue
                        ext = extract_pdf_content(pdf_res.content)
                        stats["ocrPagesProcessed"] += ext.ocr_pages_processed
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
                    stats["newlyDetectedCirculars"] += 1
                    bundle = extract_circular_unit_payloads(
                        doc_text,
                        uni_slug=slug,
                        university_name=uni["name"],
                        source_url=doc_url,
                        circular_pdf_url=doc_url if doc_type == "pdf" else None,
                        document_title=doc_title,
                        page_number=None,
                        ocr_method=ocr_method,
                        use_gemini_refinement=bool(os.environ.get("GEMINI_API_KEY", "").strip()),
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
                if action == "created":
                    stats["autoPublishedBoxes"] += len(affected)
                    data_modified = True
                elif action == "updated":
                    stats["updatedCirculars"] += len(affected)
                    data_modified = True
                elif action == "skipped":
                    stats["heldForReview"] += 1
                    review_queue.append(
                        {
                            "university": uni["name"],
                            "slug": slug,
                            "sourceUrl": cand["docUrl"],
                            "status": "needs_review",
                            "confidence": cand["confidence"],
                            "reasons": ["Unit resolution skipped because canonical unit could not be uniquely determined."],
                            "detectedAt": started_dhaka.isoformat(timespec="seconds"),
                        }
                    )

                if action == "unchanged":
                    review_queue = _clear_resolved_review_items(
                        review_queue,
                        slug=slug,
                        extracted=extracted,
                        source_url=cand["docUrl"],
                    )

                if action in ("created", "updated"):
                    review_queue = _clear_resolved_review_items(
                        review_queue,
                        slug=slug,
                        extracted=extracted,
                        source_url=cand["docUrl"],
                    )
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

    state["lastRunKey"] = run_key
    state["reviewQueue"] = _dedupe_review_queue(review_queue)[-80:]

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
    elif stats["failedScans"] > 0 or discovery_report.get("errors") or incomplete_multi_unit:
        run_status = "partial"

    last_success_iso = completed_dhaka.isoformat(timespec="seconds") if stats["successfullyScannedUniversities"] > 0 else None

    monitoring_summary = {
        "runKey": run_key,
        "mode": "autonomous-daily",
        "timezone": "Asia/Dhaka",
        "status": run_status,
        "totalMonitoredUniversities": stats["totalMonitoredUniversities"],
        "excludedNonTestUniversities": stats["excludedNonTestUniversities"],
        "universitiesCheckedThisRun": stats["universitiesCheckedThisRun"],
        "successfullyScannedUniversities": stats["successfullyScannedUniversities"],
        "failedScans": stats["failedScans"],
        "newlyDetectedCirculars": stats["newlyDetectedCirculars"],
        "autoPublishedBoxes": stats["autoPublishedBoxes"],
        "updatedCirculars": stats["updatedCirculars"],
        "heldForReview": stats["heldForReview"],
        "newlyDiscoveredUniversities": stats["newlyDiscoveredUniversities"],
        "ocrPagesProcessed": stats["ocrPagesProcessed"],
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

    sync_res = {"synced": False, "reason": "disabled"}
    if sync_supabase:
        run_record = {
            "run_key": run_key,
            "mode": "autonomous-daily",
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

    deploy_res = {"triggered": False, "reason": "no-new-publications"}
    if stats["autoPublishedBoxes"] > 0 or stats["updatedCirculars"] > 0:
        deploy_res = trigger_vercel_deploy_hook()

    return {
        **monitoring_summary,
        "dataModified": data_modified,
        "noticesModified": notices_modified,
        "supabaseSync": sync_res,
        "vercelDeployHook": deploy_res,
    }
