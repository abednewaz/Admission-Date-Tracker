from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from .extractor import (
    BANGLA_DIGITS,
    classify_ug_pg_scope,
    extract_requirements_by_group,
    find_date_ranges,
    find_dates_with_context,
    normalize_for_extraction,
)
from .pdf_ocr import repair_unicode_text
from .publisher import DHAKA_TZ, normalize_cycle
from .unit_registry import _alias_matches, get_university_unit_specs, resolve_canonical_unit
from .validator import (
    REQUIREMENT_PLACEHOLDER_RE,
    is_official_domain,
    validate_extracted_circular,
)

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None  # type: ignore

GEMINI_REVIEW_SCHEMA_VERSION = 1
DEFAULT_GEMINI_REVIEW_MODEL = os.environ.get(
    "GEMINI_REVIEW_MODEL",
    os.environ.get("GEMINI_OCR_MODEL", "gemini-3.5-flash-lite"),
).strip() or "gemini-3.5-flash-lite"
DEFAULT_MAX_GEMINI_REVIEWS_PER_RUN = max(
    0,
    int(os.environ.get("GEMINI_MAX_REVIEW_ITEMS", "30") or "30"),
)
DEFAULT_MIN_REQUEST_INTERVAL_SEC = 4.5
MAX_INLINE_PDF_BYTES = 10 * 1024 * 1024
MAX_INLINE_IMAGE_BYTES = 6 * 1024 * 1024

# Deprecated or paid-only Gemini models that must NEVER be selected on the Free Tier.
FORBIDDEN_OR_PAID_MODELS = frozenset(
    {
        "gemini-1.5-flash",
        "gemini-1.5-pro",
        "gemini-pro",
        "gemini-2.0-flash",
        "gemini-2.0-pro",
        "gemini-2.0-flash-thinking",
        "gemini-4-carbon",
        "gemini-4-neon",
        "gemini-4-argon",
        "gemini-3-pro-image",
        "gemini-nano-banana-3",
        "gemini-3.1-flash-lite-image",
        "gemini-omni-1.2-flash",
        "genie-4",
        "lyria-4",
        "lyria-3.5",
        "lyria-3-clip-preview",
        "lyria-realtime-exp",
        "gemini-embedding-2",
    }
)

# Free-tier eligible text+multimodal models in preference order.
FREE_TIER_MODEL_PREFERENCE = (
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen",
)

QUOTA_ERROR_MARKERS = (
    "quota",
    "resource_exhausted",
    "rate limit",
    "too many requests",
    "exceeded your current quota",
    "daily limit",
    "billing",
)

REQUIRED_CRITICAL_EVIDENCE_FIELDS = (
    "cycle",
    "examDate",
    "applicationDeadline",
    "applicationOpenDate",
    "admitCardDate",
    "examTime",
    "applicationFee",
    "eligibilityCriteria",
)


def _is_eligible_free_tier_model_id(model_id: str) -> bool:
    clean = str(model_id or "").strip().removeprefix("models/").lower()
    if not clean or clean in FORBIDDEN_OR_PAID_MODELS:
        return False
    blocked_tokens = ("pro", "carbon", "neon", "argon", "image", "omni", "genie", "lyria", "tts", "transcribe", "live", "embedding", "decision")
    if any(tok in clean for tok in blocked_tokens):
        return False
    return ("hydrogen" in clean or "flash" in clean) and not clean.startswith(("gemini-1.", "gemini-2.0"))


@dataclass
class GeminiModelCheck:
    verified: bool
    model_id: str | None
    status: str  # "verified" | "fallback_verified" | "missing_key" | "unavailable" | "error"
    reason: str = ""
    available_free_models: list[str] = field(default_factory=list)


@dataclass
class GeminiQuotaBreaker:
    max_reviews: int = DEFAULT_MAX_GEMINI_REVIEWS_PER_RUN
    max_calls: int = 0
    min_interval_sec: float = DEFAULT_MIN_REQUEST_INTERVAL_SEC
    sleep_fn: Callable[[float], None] = time.sleep
    clock_fn: Callable[[], float] = time.monotonic
    reviews_used: int = 0
    calls_used: int = 0
    last_call_ts: float = 0.0
    quota_exhausted: bool = False
    breaker_reason: str = ""
    verified_model: str | None = None
    model_check: GeminiModelCheck | None = None
    transient_retries: int = 0

    def __post_init__(self) -> None:
        self.max_reviews = max(0, int(self.max_reviews))
        if self.max_calls <= 0:
            self.max_calls = max(6, self.max_reviews * 2) if self.max_reviews > 0 else 0

    def can_review_more(self) -> bool:
        if self.quota_exhausted:
            return False
        if self.reviews_used >= self.max_reviews:
            return False
        if self.max_calls > 0 and self.calls_used >= self.max_calls:
            return False
        return True

    def can_call_api(self) -> bool:
        if self.quota_exhausted or self.max_reviews <= 0:
            return False
        if self.max_calls > 0 and self.calls_used >= self.max_calls:
            return False
        return True

    def wait_for_slot(self) -> None:
        if self.last_call_ts > 0 and self.min_interval_sec > 0:
            elapsed = max(0.0, self.clock_fn() - self.last_call_ts)
            remaining = self.min_interval_sec - elapsed
            if remaining > 0:
                self.sleep_fn(remaining)

    def mark_call(self) -> None:
        self.calls_used += 1
        self.last_call_ts = self.clock_fn()

    def mark_review_attempt(self) -> None:
        self.reviews_used += 1

    def trip(self, reason: str) -> None:
        self.quota_exhausted = True
        if not self.breaker_reason:
            self.breaker_reason = reason[:260]


def _default_http_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    payload: dict[str, Any] | None = None,
    timeout: int = 45,
) -> tuple[int, dict[str, str], dict[str, Any] | str | None]:
    req_headers = dict(headers or {})
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    if requests is not None:
        resp = requests.request(method, url, headers=req_headers, data=body, timeout=timeout)
        resp_headers = {str(k).lower(): str(v) for k, v in (resp.headers or {}).items()}
        try:
            data: dict[str, Any] | str | None = resp.json()
        except Exception:
            data = resp.text
        return int(resp.status_code), resp_headers, data

    req = Request(url, data=body, headers=req_headers, method=method)
    try:
        with urlopen(req, timeout=timeout) as resp:
            status = int(getattr(resp, "status", 200))
            resp_headers = {str(k).lower(): str(v) for k, v in resp.headers.items()}
            raw_text = resp.read().decode("utf-8", errors="replace")
            try:
                return status, resp_headers, json.loads(raw_text)
            except Exception:
                return status, resp_headers, raw_text
    except HTTPError as err:
        resp_headers = {str(k).lower(): str(v) for k, v in (err.headers.items() if err.headers else [])}
        raw_text = err.read().decode("utf-8", errors="replace") if err.fp else str(err)
        try:
            parsed: dict[str, Any] | str | None = json.loads(raw_text)
        except Exception:
            parsed = raw_text
        return int(err.code), resp_headers, parsed
    except URLError as err:
        return 0, {}, str(err.reason)


def verify_gemini_model_access(
    api_key: str,
    *,
    preferred_model: str = DEFAULT_GEMINI_REVIEW_MODEL,
    http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
) -> GeminiModelCheck:
    """
    Verify BEFORE reviewing that the configured model ID exists on the user's Free Tier project
    and supports generateContent (Condition 4). Never selects paid-only or deprecated models.
    """
    clean_key = str(api_key or "").strip()
    if not clean_key:
        return GeminiModelCheck(
            verified=False,
            model_id=None,
            status="missing_key",
            reason="GEMINI_API_KEY is not configured.",
        )

    preferred_clean = str(preferred_model or "").strip().removeprefix("models/")
    if not _is_eligible_free_tier_model_id(preferred_clean):
        return GeminiModelCheck(
            verified=False,
            model_id=None,
            status="unavailable",
            reason=f"Configured model '{preferred_clean}' is deprecated or not eligible for Free Tier use.",
        )

    url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100"
    try:
        status, _, body = http_json_fn(
            url,
            method="GET",
            headers={"x-goog-api-key": clean_key, "Accept": "application/json"},
            payload=None,
            timeout=20,
        )
    except Exception as exc:
        return GeminiModelCheck(
            verified=False,
            model_id=None,
            status="error",
            reason=f"Failed to query Gemini models API: {exc}",
        )

    if status in (401, 403):
        return GeminiModelCheck(
            verified=False,
            model_id=None,
            status="error",
            reason=f"Gemini API key lacks access to models list (HTTP {status}).",
        )
    if status == 429:
        return GeminiModelCheck(
            verified=False,
            model_id=None,
            status="error",
            reason="Gemini Free Tier rate limit/quota reached during model check (HTTP 429).",
        )
    if status < 200 or status >= 300 or not isinstance(body, dict):
        return GeminiModelCheck(
            verified=False,
            model_id=None,
            status="error",
            reason=f"Unexpected Gemini models list response (HTTP {status}).",
        )

    models = body.get("models") or []
    generate_capable: list[str] = []
    for entry in models:
        if not isinstance(entry, dict):
            continue
        name = str(entry.get("name") or "").removeprefix("models/").strip()
        methods = [str(m) for m in (entry.get("supportedGenerationMethods") or [])]
        if "generateContent" not in methods:
            continue
        if _is_eligible_free_tier_model_id(name):
            generate_capable.append(name)

    if preferred_clean in generate_capable:
        return GeminiModelCheck(
            verified=True,
            model_id=preferred_clean,
            status="verified",
            reason=f"Model '{preferred_clean}' verified with generateContent access.",
            available_free_models=generate_capable,
        )

    for candidate in FREE_TIER_MODEL_PREFERENCE:
        if candidate in generate_capable:
            return GeminiModelCheck(
                verified=True,
                model_id=candidate,
                status="fallback_verified",
                reason=f"Configured model '{preferred_clean}' unavailable; verified free-tier fallback '{candidate}'.",
                available_free_models=generate_capable,
            )

    if generate_capable:
        chosen = generate_capable[0]
        return GeminiModelCheck(
            verified=True,
            model_id=chosen,
            status="fallback_verified",
            reason=f"Configured model '{preferred_clean}' unavailable; verified free-tier model '{chosen}'.",
            available_free_models=generate_capable,
        )

    return GeminiModelCheck(
        verified=False,
        model_id=None,
        status="unavailable",
        reason=f"No eligible Free Tier generateContent model found for configured '{preferred_clean}'.",
        available_free_models=[],
    )


def _extract_error_message(body: dict[str, Any] | str | None) -> str:
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict):
            return str(err.get("message") or err.get("status") or json.dumps(err))
        return json.dumps(body)[:240]
    return str(body or "")[:240]


def _parse_retry_delay_sec(headers: dict[str, str], body: dict[str, Any] | str | None) -> float | None:
    ra = headers.get("retry-after")
    if ra:
        try:
            return max(1.0, float(ra))
        except ValueError:
            pass
    text = _extract_error_message(body)
    m = re.search(r"retry\s*(?:in|after)\s*([0-9]+(?:\.[0-9]+)?)\s*s", text, re.I)
    if m:
        try:
            return max(1.0, float(m.group(1)))
        except ValueError:
            pass
    return None


def _is_daily_or_hard_quota_error(status: int, message: str) -> bool:
    low = message.lower()
    if status in (401, 403):
        return True
    if any(tok in low for tok in ("per_day", "daily", "rpd", "requests_per_day", "free_tier_requests", "billing", "exceeded your current quota")):
        return True
    return False


def call_gemini_generate(
    *,
    parts: list[dict[str, Any]],
    api_key: str,
    breaker: GeminiQuotaBreaker,
    http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
    preferred_model: str = DEFAULT_GEMINI_REVIEW_MODEL,
    response_mime_type: str | None = "application/json",
) -> tuple[str | None, str | None]:
    """
    Execute a single Free-Tier Gemini generateContent call guarded by model verification,
    RPM pacing, bounded retry on short transient 429s, and circuit breaking on quota exhaustion.
    """
    if not breaker.can_call_api():
        return None, breaker.breaker_reason or "Gemini circuit breaker or call cap prevented API call."

    if breaker.model_check is None:
        breaker.model_check = verify_gemini_model_access(
            api_key,
            preferred_model=preferred_model,
            http_json_fn=http_json_fn,
        )
        if not breaker.model_check.verified or not breaker.model_check.model_id:
            breaker.trip(breaker.model_check.reason or "Gemini Free Tier model unavailable.")
            return None, breaker.breaker_reason
        breaker.verified_model = breaker.model_check.model_id

    model_id = breaker.verified_model or preferred_model
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent"
    gen_cfg: dict[str, Any] = {"temperature": 0.0}
    if response_mime_type:
        gen_cfg["responseMimeType"] = response_mime_type
    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": gen_cfg,
    }

    for attempt in range(2):
        if not breaker.can_call_api():
            return None, breaker.breaker_reason or "Gemini call cap reached."
        breaker.wait_for_slot()
        breaker.mark_call()
        try:
            status, headers, body = http_json_fn(
                endpoint,
                method="POST",
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                payload=payload,
                timeout=120,
            )
        except Exception as exc:
            # Retry one transient transport failure (e.g. read timeout/reset).
            # A request may time out after reaching Gemini, but generation is read-only
            # and the bounded retry is safer than permanently losing this review slot.
            if attempt == 0 and breaker.can_call_api():
                breaker.transient_retries += 1
                breaker.sleep_fn(3.0)
                continue
            return None, f"Gemini transport error: {exc}"

        if status == 429 or (status in (401, 403)):
            msg = _extract_error_message(body)
            retry_sec = _parse_retry_delay_sec(headers, body)
            if status in (401, 403) or _is_daily_or_hard_quota_error(status, msg):
                breaker.trip(f"Gemini quota/access exhausted (HTTP {status}): {msg}")
                return None, breaker.breaker_reason
            if attempt == 0 and retry_sec is not None and retry_sec <= 15.0 and breaker.can_call_api():
                breaker.transient_retries += 1
                breaker.sleep_fn(retry_sec)
                continue
            breaker.trip(f"Gemini rate limit / quota exhausted (HTTP {status}): {msg}")
            return None, breaker.breaker_reason

        if status == 404:
            breaker.trip(f"Gemini model '{model_id}' returned HTTP 404 (not available on Free Tier).")
            return None, breaker.breaker_reason

        if status >= 500 and attempt == 0 and breaker.can_call_api():
            breaker.sleep_fn(3.0)
            continue

        if status < 200 or status >= 300 or not isinstance(body, dict):
            return None, f"Gemini API error HTTP {status}: {_extract_error_message(body)}"

        candidates = body.get("candidates") or []
        content_parts = (((candidates[0] or {}).get("content") or {}).get("parts") or []) if candidates else []
        raw_text = "\n".join(str(p.get("text") or "") for p in content_parts if isinstance(p, dict)).strip()
        if not raw_text:
            return None, "Gemini returned an empty response."
        return raw_text, None

    return None, breaker.breaker_reason or "Gemini request did not complete."


def call_gemini_generate_json(
    *,
    parts: list[dict[str, Any]],
    api_key: str,
    breaker: GeminiQuotaBreaker,
    http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
    preferred_model: str = DEFAULT_GEMINI_REVIEW_MODEL,
) -> tuple[dict[str, Any] | None, str | None]:
    """Execute a Free-Tier JSON Gemini call guarded by GeminiQuotaBreaker."""
    raw_text, err = call_gemini_generate(
        parts=parts,
        api_key=api_key,
        breaker=breaker,
        http_json_fn=http_json_fn,
        preferred_model=preferred_model,
        response_mime_type="application/json",
    )
    if err or not raw_text:
        return None, err or "Gemini returned an empty response."
    try:
        parsed = _parse_json_response(raw_text)
    except ValueError as exc:
        return None, f"Gemini returned invalid JSON: {exc}"
    if not isinstance(parsed, dict):
        return None, "Gemini JSON root must be an object."
    return parsed, None


def call_gemini_ocr_text(
    *,
    prompt: str,
    api_key: str,
    breaker: GeminiQuotaBreaker,
    pdf_bytes: bytes | None = None,
    page_images: list[tuple[str, bytes]] | None = None,
    http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
    preferred_model: str = DEFAULT_GEMINI_REVIEW_MODEL,
) -> tuple[str | None, str | None]:
    """Execute a Free-Tier multimodal OCR transcription call through the shared GeminiQuotaBreaker."""
    clean_key = str(api_key or "").strip()
    if not clean_key:
        return None, "GEMINI_API_KEY is not configured."
    if not breaker.can_review_more():
        return None, breaker.breaker_reason or "Gemini per-run review cap or quota limit reached."
    parts = build_gemini_multimodal_parts(
        prompt=prompt,
        pdf_bytes=pdf_bytes,
        page_images=page_images,
    )
    if len(parts) <= 1:
        return None, "No inline PDF or image attachment within Free-Tier payload bounds."
    breaker.mark_review_attempt()
    return call_gemini_generate(
        parts=parts,
        api_key=clean_key,
        breaker=breaker,
        http_json_fn=http_json_fn,
        preferred_model=preferred_model,
        response_mime_type=None,
    )


def _parse_json_response(raw_text: str) -> Any:
    cleaned = str(raw_text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.I | re.S).strip()
    return json.loads(cleaned)


def _normalize_digits_and_space(text: str) -> str:
    norm = normalize_for_extraction(repair_unicode_text(str(text or "")))
    norm = norm.translate(BANGLA_DIGITS)
    norm = re.sub(r"\s+", " ", norm).strip()
    return norm


def _build_review_prompt(
    *,
    uni: dict[str, Any],
    source_url: str,
    existing_reasons: list[str],
    unit_hint: str | None,
    has_media_attachment: bool,
    extracted_text: str,
) -> str:
    slug = str(uni.get("slug") or "")
    specs = get_university_unit_specs(slug)
    unit_guide = (
        "Canonical unit list for this multi-unit university:\n"
        + "\n".join(f"- {s.canonical_key}: {s.unit_label} (aliases: {', '.join(s.aliases[:6])})" for s in specs)
        if specs
        else "Single-entry or unified undergraduate admission entry unless separate official units are explicitly stated."
    )
    media_note = (
        "The original official circular PDF/image(s) are attached directly. Inspect BOTH Bengali and English text, tables, footnotes, stamps, and unit columns directly from the attached document/images.\n"
        if has_media_attachment
        else "Review the official circular page text below carefully (both Bengali and English).\n"
    )
    reason_txt = "; ".join(str(r) for r in existing_reasons[:4]) or "Needs structured verification"
    hint_txt = f"Pending queue unit hint: {unit_hint}\n" if unit_hint else ""

    text_excerpt = extracted_text[:16000] if extracted_text else "(No pre-extracted digital text; rely directly on attached document/images.)"
    return (
        f"You are verifying a Bangladesh university admission circular for {uni.get('name')} ({uni.get('shortName')}).\n"
        f"Official source URL: {source_url}\n"
        f"Why it was held for review: {reason_txt}\n"
        f"{hint_txt}{unit_guide}\n\n"
        f"{media_note}"
        "STRICT FACTUALITY RULES:\n"
        "1. NEVER guess, extrapolate, or invent dates, times, fees, GPA cutoffs, units, or eligibility.\n"
        "2. Use null for any field not explicitly stated in this circular.\n"
        "3. Reject/flag postgraduate-only (MSc/MBA/EMBA/MPhil/PhD/Masters), non-admission administrative notices (leave policy, tender, holiday), or unclear mixed UG/PG schedules.\n"
        "4. Never copy Science group requirements into Business/Humanities/Madrasa/Technical/O-A Level/Others unless the circular explicitly says 'all groups' or 'সকল বিভাগ'. Unmentioned groups MUST stay status='not_published'.\n"
        "5. Every non-null critical field MUST include a verbatim quote in fieldEvidence.\n"
        "6. Dates MUST be YYYY-MM-DD, or 'YYYY-MM-DD to YYYY-MM-DD' ONLY for explicit date ranges.\n"
        "7. examDate evidence must refer to the actual admission/test/examination date, never a shortlist, merit-list, result, admit-card or application date. admitCardDate requires an explicit admit-card issue/download statement.\n\n"
        "Return strict JSON matching this schema:\n"
        "{\n"
        '  "isUndergraduateCircular": boolean,\n'
        '  "isPostgraduateOnly": boolean,\n'
        '  "ugPgAmbiguous": boolean,\n'
        '  "documentStatus": "clear" | "ambiguous" | "irrelevant_or_non_circular" | "insufficient_information",\n'
        '  "ambiguityReasons": [string],\n'
        '  "cycle": "2026-27" | null,\n'
        '  "publicationDate": "YYYY-MM-DD" | null,\n'
        '  "documentTitle": string | null,\n'
        '  "units": [\n'
        "    {\n"
        '      "unitName": string | null,\n'
        '      "applicationOpenDate": "YYYY-MM-DD" | "YYYY-MM-DD to YYYY-MM-DD" | null,\n'
        '      "applicationDeadline": "YYYY-MM-DD" | "YYYY-MM-DD to YYYY-MM-DD" | null,\n'
        '      "admitCardDate": "YYYY-MM-DD" | "YYYY-MM-DD to YYYY-MM-DD" | null,\n'
        '      "examDate": "YYYY-MM-DD" | "YYYY-MM-DD to YYYY-MM-DD" | null,\n'
        '      "examDateStart": "YYYY-MM-DD" | null,\n'
        '      "examDateEnd": "YYYY-MM-DD" | null,\n'
        '      "examDateStatus": "confirmed" | "tentative" | "postponed" | "rescheduled" | "cancelled",\n'
        '      "examDateType": "exact" | "range" | "preliminary" | "final" | "written" | "mcq",\n'
        '      "examTime": string | null,\n'
        '      "examShift": string | null,\n'
        '      "examLocation": string | null,\n'
        '      "applicationFee": string | null,\n'
        '      "gpaRequirements": {"sscMin": number | null, "hscMin": number | null, "combinedMin": number | null, "summary": string | null},\n'
        '      "eligibilityCriteria": string | null,\n'
        '      "requirementsByGroup": {\n'
        '        "science": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string},\n'
        '        "business": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string},\n'
        '        "humanities": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string},\n'
        '        "madrasa": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string},\n'
        '        "technical": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string},\n'
        '        "oLevelALevel": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string},\n'
        '        "others": {"status": "verified"|"not_published", "sscMin": number|null, "hscMin": number|null, "combinedMin": number|null, "text": string}\n'
        "      },\n"
        '      "subjectEligibility": string | null,\n'
        '      "marksDistribution": string | null,\n'
        '      "syllabus": string | null,\n'
        '      "applicationInstructions": string | null,\n'
        '      "requiredDocuments": string | null,\n'
        '      "specialConditions": string | null,\n'
        '      "fieldEvidence": {\n'
        '        "<fieldName>": {"quote": string, "pageNumber": number | null}\n'
        "      }\n"
        "    }\n"
        "  ]\n"
        "}\n\n"
        f"Digital/OCR context text for cross-reference:\n{text_excerpt}"
    )


def _evidence_quote_is_plausible(quote: str) -> bool:
    clean = re.sub(r"\s+", " ", str(quote or "")).strip()
    if len(clean) < 6:
        return False
    if REQUIREMENT_PLACEHOLDER_RE.search(clean):
        return False
    return bool(re.search(r"[A-Za-z0-9\u0980-\u09FF]{3,}", clean))


def _quote_matches_source_text(quote: str, norm_source: str, field_name: str, field_val: Any) -> bool:
    if not norm_source or len(re.findall(r"[A-Za-z0-9\u0980-\u09FF]", norm_source)) < 120:
        # Scanned PDF/image reviewed purely visually: verify internal consistency of quote & value below.
        return True
    q_norm = _normalize_digits_and_space(quote).casefold()
    src_cf = norm_source.casefold()
    if q_norm in src_cf:
        return True
    # Check meaningful token overlap (>= 65% of words >= 3 chars) plus exact numeric/date anchor checks.
    tokens = [t for t in re.findall(r"[a-z0-9\u0980-\u09ff]{3,}", q_norm) if t]
    if not tokens:
        return False
    matched = sum(1 for t in tokens if t in src_cf)
    if (matched / len(tokens)) < 0.60:
        return False
    # Numeric values (dates, GPAs, fees) MUST appear in source text if digital/OCR text exists.
    if field_name in ("examDate", "applicationDeadline", "applicationOpenDate", "admitCardDate"):
        src_dates = {d["date"] for d in find_dates_with_context(norm_source)}
        for rng in find_date_ranges(norm_source):
            src_dates.add(rng["rangeStr"])
            src_dates.add(rng["startDate"])
            src_dates.add(rng["endDate"])
        val_str = str(field_val or "").strip()
        if val_str in src_dates:
            return True
        # Also allow ISO tokens extracted into pieces (e.g. "2027-01-18" -> day "18" & year "2027" in quote+source).
        parts = re.findall(r"\d{4}-\d{2}-\d{2}", val_str)
        return bool(parts) and all(p.split("-")[0] in src_cf and str(int(p.split("-")[2])) in src_cf for p in parts)
    nums = re.findall(r"\d+(?:\.\d+)?", str(field_val or "").translate(BANGLA_DIGITS))
    return all(n in src_cf for n in nums[:4])


def _value_matches_quote(field_name: str, field_val: Any, quote: str) -> bool:
    q_norm = _normalize_digits_and_space(quote)
    if field_name in ("examDate", "applicationDeadline", "applicationOpenDate", "admitCardDate"):
        dates_in_quote = {d["date"] for d in find_dates_with_context(q_norm)}
        for rng in find_date_ranges(q_norm):
            dates_in_quote.add(rng["rangeStr"])
            dates_in_quote.add(rng["startDate"])
            dates_in_quote.add(rng["endDate"])
        val_str = str(field_val or "").strip()
        if val_str in dates_in_quote:
            return True
        # Allow partial day+year numeric presence when Bangla month spelling differs slightly.
        iso_parts = re.findall(r"(\d{4})-(\d{2})-(\d{2})", val_str)
        return bool(iso_parts) and all(
            (y in q_norm or y[-2:] in q_norm) and str(int(d)) in q_norm
            for y, _m, d in iso_parts
        )
    if field_name == "cycle":
        m = re.match(r"^(202[5-8])-(2[5-9])$", str(field_val or "").strip())
        if not m:
            return False
        return m.group(1) in q_norm and m.group(2) in q_norm
    if field_name == "applicationFee":
        digits = re.findall(r"\d{3,5}", str(field_val or "").replace(",", "").translate(BANGLA_DIGITS))
        q_nodash = q_norm.replace(",", "")
        return bool(digits) and all(d in q_nodash for d in digits)
    if field_name == "gpaRequirements" and isinstance(field_val, dict):
        gpas = [
            f"{float(field_val[k]):.2f}".rstrip("0").rstrip(".")
            for k in ("sscMin", "hscMin", "combinedMin")
            if field_val.get(k) is not None
        ]
        return not gpas or any(g in q_norm for g in gpas)
    return True



def _extract_source_eligibility_quote(
    norm_source: str,
    *,
    unit_name: str,
    canonical_spec: Any,
    require_unit_key: bool,
) -> str:
    """Return a verbatim, unit-matched eligibility excerpt only when source text proves it."""
    source = _normalize_digits_and_space(norm_source)
    segments = [
        part.strip()
        for part in re.split(r"[\r\n]+|(?<=[;।!?])\s+", source)
        if part.strip()
    ]
    windows = [" ".join(segments[i : i + 4])[:700] for i in range(len(segments))]
    if len(source) > 700:
        windows.extend(source[i : i + 600] for i in range(0, min(len(source), 18000), 300))

    markers = [unit_name]
    if canonical_spec:
        markers.extend(
            [
                str(getattr(canonical_spec, "canonical_key", "") or ""),
                str(getattr(canonical_spec, "unit_label", "") or ""),
                *(list(getattr(canonical_spec, "aliases", ()) or ())),
            ]
        )
    marker_norms = [
        re.sub(r"[^a-z0-9\u0980-\u09ff]+", " ", _normalize_digits_and_space(m).casefold()).strip()
        for m in markers
        if str(m or "").strip()
    ]

    candidates: list[tuple[int, str]] = []
    for window in windows:
        if not window:
            continue
        raw_window = window.strip()
        quotes = (
            [raw_window]
            if len(raw_window) <= 260
            else [raw_window[i : i + 260] for i in range(0, len(raw_window) - 259, 80)]
        )
        if len(raw_window) > 260:
            quotes.append(raw_window[-260:])

        for quote in quotes:
            has_ssc = bool(re.search(r"\bSSC\b|এসএসসি|সমমান", quote, re.I))
            has_hsc = bool(re.search(r"\bHSC\b|এইচএসসি", quote, re.I))
            has_gpa = bool(re.search(r"\bGPA\b|grade\s+point|জিপিএ|গ্রেড\s*পয়েন্ট|গ্রেড\s*পয়েন্ট", quote, re.I))
            has_subject = bool(re.search(r"physics|chemistry|mathematics|biology|বিষয়|বিষয়", quote, re.I))
            has_number = bool(re.search(r"\d+(?:\.\d+)?", quote))
            if not (has_ssc and has_hsc and (has_gpa or has_subject) and has_number):
                continue

            normalized_quote = re.sub(
                r"[^a-z0-9\u0980-\u09ff]+",
                " ",
                _normalize_digits_and_space(quote).casefold(),
            ).strip()
            unit_match = any(marker in normalized_quote for marker in marker_norms)
            general_match = bool(
                re.search(r"all\s+units|all\s+applicants|common\s+eligibility|সকল\s+ইউনিট|সকল\s+আবেদনকারী", quote, re.I)
            )
            if require_unit_key and not (unit_match or general_match):
                continue

            score = 4 + (3 if has_gpa else 0) + (2 if unit_match else 0) + (1 if general_match else 0)
            score += min(len(quote), 260) // 120
            candidates.append((score, quote))

    if not candidates:
        return ""
    return max(candidates, key=lambda item: (item[0], len(item[1])))[1]


def verify_and_map_gemini_review(
    gemini_json: dict[str, Any],
    *,
    uni: dict[str, Any],
    source_url: str,
    circular_pdf_url: str | None,
    document_title: str | None,
    source_text: str,
    is_scanned_doc: bool,
    ocr_method: str,
) -> tuple[list[dict[str, Any]], list[str]]:
    """
    Validate anti-hallucination evidence constraints and map Gemini review JSON into
    validator-compatible unit payloads. Returns (unit_payloads, review_errors).
    """
    slug = str(uni.get("slug") or "").strip().lower()
    errors: list[str] = []

    if gemini_json.get("isPostgraduateOnly") or gemini_json.get("isUndergraduateCircular") is False:
        return [], ["Gemini confirmed circular is postgraduate-only or non-undergraduate."]

    if gemini_json.get("ugPgAmbiguous"):
        return [], ["Gemini flagged mixed UG/PG schedule as ambiguous; kept in review queue."]

    doc_status = str(gemini_json.get("documentStatus") or "").strip().lower()
    if doc_status != "clear":
        amb_reasons = [str(r).strip() for r in (gemini_json.get("ambiguityReasons") or []) if str(r).strip()]
        reason = "; ".join(amb_reasons[:3]) or f"Gemini marked document as '{doc_status or 'unverified'}'."
        return [], [reason]

    norm_source = _normalize_digits_and_space(source_text)
    cycle = normalize_cycle(gemini_json.get("cycle"))
    if not cycle:
        return [], ["Gemini did not confirm an explicit admission session/cycle."]

    raw_units = gemini_json.get("units")
    if not isinstance(raw_units, list) or not raw_units:
        return [], ["Gemini did not identify any verifiable undergraduate unit records."]

    specs = get_university_unit_specs(slug)
    require_unit_key = bool(specs)
    mapped_payloads: list[dict[str, Any]] = []

    for uitem in raw_units:
        if not isinstance(uitem, dict):
            continue
        evidence_map = uitem.get("fieldEvidence") if isinstance(uitem.get("fieldEvidence"), dict) else {}

        # Verify unit ownership strictly via canonical registry when multi-unit
        unit_name_raw = str(uitem.get("unitName") or "").strip()
        canonical_spec = resolve_canonical_unit(slug, unit_name_raw) if unit_name_raw else None
        if require_unit_key and not canonical_spec:
            source_matches = []
            for spec in specs:
                markers = [spec.canonical_key, spec.unit_label, *spec.aliases]
                if any(
                    len(str(marker or "").strip()) >= 3 and _alias_matches(norm_source, str(marker))
                    for marker in markers
                ):
                    source_matches.append(spec)
            if len(source_matches) == 1:
                canonical_spec = source_matches[0]
                unit_name_raw = canonical_spec.unit_label
            else:
                errors.append(f"Unit '{unit_name_raw or 'unknown'}' could not be mapped unambiguously to an official {uni.get('shortName')} canonical unit.")
                continue

        verified_evidence: dict[str, dict[str, Any]] = {}
        first_page_num: int | None = None

        def _check_field_evidence(fname: str, val: Any) -> bool:
            nonlocal first_page_num
            ev = evidence_map.get(fname)
            if not isinstance(ev, dict):
                return False
            quote = str(ev.get("quote") or "").strip()
            if not _evidence_quote_is_plausible(quote):
                return False
            if fname == "examDate" and re.search(
                r"shortlist|short\s+list|eligible\s+examinees|selected\s+candidates|merit\s+list|result\s+date",
                quote,
                re.I,
            ):
                return False
            if not _value_matches_quote(fname, val, quote):
                return False
            if not is_scanned_doc and not _quote_matches_source_text(quote, norm_source, fname, val):
                return False
            pg = ev.get("pageNumber")
            if isinstance(pg, int) and pg >= 1 and first_page_num is None:
                first_page_num = pg
            verified_evidence[fname] = {"quote": quote[:260], "pageNumber": pg if isinstance(pg, int) else None}
            return True

        # Check cycle evidence either on unit item or document-level cycle evidence
        cycle_ev_ok = _check_field_evidence("cycle", cycle)
        if not cycle_ev_ok and norm_source and re.search(rf"{re.escape(cycle[:4])}\s*[-–/]\s*(?:20)?{re.escape(cycle[-2:])}", norm_source):
            cycle_ev_ok = True
        if not cycle_ev_ok:
            errors.append("Missing verbatim source evidence for admission session/cycle.")
            continue

        # Validate critical schedule fields cleanly: strip any unverified date/fee rather than accepting hallucinations.
        cleaned_dates: dict[str, str | None] = {}
        for dkey in ("applicationOpenDate", "applicationDeadline", "admitCardDate", "examDate"):
            dval = uitem.get(dkey)
            if isinstance(dval, str) and dval.strip():
                if _check_field_evidence(dkey, dval.strip()):
                    cleaned_dates[dkey] = dval.strip()
                else:
                    cleaned_dates[dkey] = None
            else:
                cleaned_dates[dkey] = None

        # Verify eligibility criteria and/or GPA requirements have source evidence.
        elig = str(uitem.get("eligibilityCriteria") or "").strip() or None
        if not elig or not _check_field_evidence("eligibilityCriteria", elig):
            source_quote = _extract_source_eligibility_quote(
                norm_source,
                unit_name=unit_name_raw,
                canonical_spec=canonical_spec,
                require_unit_key=require_unit_key,
            )
            if (
                source_quote
                and _evidence_quote_is_plausible(source_quote)
                and _quote_matches_source_text(source_quote, norm_source, "eligibilityCriteria", source_quote)
            ):
                elig = source_quote
                verified_evidence["eligibilityCriteria"] = {
                    "quote": source_quote[:260],
                    "pageNumber": None,
                }
            else:
                elig = None

        gpa_raw = uitem.get("gpaRequirements") if isinstance(uitem.get("gpaRequirements"), dict) else {}
        gpa_clean: dict[str, Any] = {}
        for gk in ("sscMin", "hscMin", "combinedMin"):
            if gpa_raw.get(gk) is not None:
                try:
                    gpa_clean[gk] = float(gpa_raw[gk])
                except (TypeError, ValueError):
                    pass
        if gpa_raw.get("summary"):
            gpa_clean["summary"] = str(gpa_raw["summary"]).strip()[:380]
        if gpa_clean and not (_check_field_evidence("gpaRequirements", gpa_clean) or (elig and "eligibilityCriteria" in verified_evidence)):
            gpa_clean = {}

        if not elig:
            errors.append(f"Missing verified source evidence for undergraduate eligibility criteria ({unit_name_raw or slug}).")
            continue

        fee = str(uitem.get("applicationFee") or "").strip() or None
        if fee and not _check_field_evidence("applicationFee", fee):
            fee = None

        exam_time = str(uitem.get("examTime") or "").strip() or None
        if exam_time and not _check_field_evidence("examTime", exam_time):
            exam_time = None

        # Independent 7-group normalization (never accept bleed across groups)
        groups_in = uitem.get("requirementsByGroup") if isinstance(uitem.get("requirementsByGroup"), dict) else {}
        req_by_group = extract_requirements_by_group("")  # canonical 7-group template
        for gkey in req_by_group.keys():
            gval = groups_in.get(gkey)
            if isinstance(gval, dict) and gval.get("status") == "verified" and str(gval.get("text") or "").strip():
                gtext = str(gval["text"]).strip()[:380]
                if not is_scanned_doc and len(re.findall(r"[A-Za-z0-9\u0980-\u09FF]", norm_source)) >= 120:
                    if not _quote_matches_source_text(gtext, norm_source, "eligibilityCriteria", gtext):
                        continue
                req_by_group[gkey] = {
                    **req_by_group[gkey],
                    "status": "verified",
                    "eligible": True,
                    "sscMin": float(gval["sscMin"]) if gval.get("sscMin") is not None else None,
                    "hscMin": float(gval["hscMin"]) if gval.get("hscMin") is not None else None,
                    "combinedMin": float(gval["combinedMin"]) if gval.get("combinedMin") is not None else None,
                    "text": gtext,
                }

        exam_date_val = cleaned_dates["examDate"]
        exam_start = uitem.get("examDateStart") if exam_date_val else None
        exam_end = uitem.get("examDateEnd") if exam_date_val else None
        if exam_date_val and " to " in exam_date_val:
            parts = [p.strip() for p in exam_date_val.split(" to ", 1)]
            exam_start = parts[0]
            exam_end = parts[1]
        elif exam_date_val:
            exam_start = exam_date_val
            exam_end = exam_date_val

        payload: dict[str, Any] = {
            "universityName": (canonical_spec.university_name_override if canonical_spec else None) or uni["name"],
            "cycle": cycle,
            "applicationOpenDate": cleaned_dates["applicationOpenDate"],
            "applicationDeadline": cleaned_dates["applicationDeadline"],
            "admitCardDate": cleaned_dates["admitCardDate"],
            "examDate": exam_date_val,
            "examDateStart": exam_start,
            "examDateEnd": exam_end,
            "examDateStatus": str(uitem.get("examDateStatus") or "confirmed").lower(),
            "examDateType": (
                str(uitem.get("examDateType") or "").strip().lower()
                if str(uitem.get("examDateType") or "").strip().lower() in {"exact", "range", "preliminary", "final", "written", "mcq"}
                else ("range" if exam_date_val and " to " in exam_date_val else "exact")
            ),
            "examTime": exam_time,
            "examShift": str(uitem.get("examShift") or "").strip()[:80] or None,
            "examLocation": str(uitem.get("examLocation") or "").strip()[:140] or None,
            "publicationDate": str(gemini_json.get("publicationDate") or "").strip() or None,
            "documentTitle": str(gemini_json.get("documentTitle") or document_title or "").strip()[:160] or None,
            "evidencePageNumber": first_page_num,
            "ocrMethod": ocr_method if ocr_method in ("gemini", "hybrid", "gemini-vision") else f"{ocr_method}+gemini",
            "applicationFee": fee,
            "units": [canonical_spec.unit_label] if canonical_spec else ([unit_name_raw] if unit_name_raw else []),
            "canonicalUnitKey": canonical_spec.canonical_key if canonical_spec else None,
            "canonicalUnitLabel": canonical_spec.unit_label if canonical_spec else None,
            "eligibilityCriteria": elig[:420],
            "gpaRequirements": gpa_clean,
            "requirementsByGroup": req_by_group,
            "subjectEligibility": str(uitem.get("subjectEligibility") or "").strip()[:300] or None,
            "marksDistribution": str(uitem.get("marksDistribution") or "").strip()[:360] or None,
            "syllabus": str(uitem.get("syllabus") or "").strip()[:280] or None,
            "applicationInstructions": str(uitem.get("applicationInstructions") or "").strip()[:380] or None,
            "requiredDocuments": str(uitem.get("requiredDocuments") or "").strip()[:320] or None,
            "specialConditions": str(uitem.get("specialConditions") or "").strip()[:300] or None,
            "circularPdfUrl": circular_pdf_url or (source_url if source_url.lower().endswith(".pdf") else None),
            "sourceUrl": source_url,
            "isUndergraduate": True,
            "isPostgraduateOnly": False,
            "ugPgScope": "undergraduate_only",
            "ugPgAmbiguous": False,
            "fieldEvidence": verified_evidence,
        }
        if canonical_spec and canonical_spec.short_name_override:
            payload["universityShortNameOverride"] = canonical_spec.short_name_override
        mapped_payloads.append(payload)

    if not mapped_payloads and not errors:
        errors.append("Gemini output failed evidence verification.")
    return mapped_payloads, errors


def build_gemini_multimodal_parts(
    *,
    prompt: str,
    pdf_bytes: bytes | None = None,
    page_images: list[tuple[str, bytes]] | None = None,
) -> list[dict[str, Any]]:
    parts: list[dict[str, Any]] = [{"text": prompt}]
    if pdf_bytes and len(pdf_bytes) <= MAX_INLINE_PDF_BYTES and not page_images:
        parts.append(
            {
                "inlineData": {
                    "mimeType": "application/pdf",
                    "data": base64.b64encode(pdf_bytes).decode("ascii"),
                }
            }
        )
    elif page_images:
        for mime_type, img_bytes in page_images[:8]:
            if img_bytes and len(img_bytes) <= MAX_INLINE_IMAGE_BYTES:
                parts.append(
                    {
                        "inlineData": {
                            "mimeType": mime_type,
                            "data": base64.b64encode(img_bytes).decode("ascii"),
                        }
                    }
                )
    return parts


def review_circular_with_gemini(
    *,
    uni: dict[str, Any],
    source_url: str,
    circular_pdf_url: str | None,
    document_title: str | None,
    extracted_text: str,
    is_scanned_doc: bool,
    ocr_method: str,
    existing_reasons: list[str],
    unit_hint: str | None,
    breaker: GeminiQuotaBreaker,
    api_key: str,
    pdf_bytes: bytes | None = None,
    page_images: list[tuple[str, bytes]] | None = None,
    http_json_fn: Callable[..., tuple[int, dict[str, str], dict[str, Any] | str | None]] = _default_http_json,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Review an actual original circular (PDF/image/HTML) using Gemini and verify evidence."""
    if not breaker.can_review_more():
        return [], [breaker.breaker_reason or "Gemini per-run review cap or quota limit reached."]

    has_media = bool(pdf_bytes or page_images)
    prompt = _build_review_prompt(
        uni=uni,
        source_url=source_url,
        existing_reasons=existing_reasons,
        unit_hint=unit_hint,
        has_media_attachment=has_media,
        extracted_text=extracted_text,
    )
    parts = build_gemini_multimodal_parts(
        prompt=prompt,
        pdf_bytes=pdf_bytes,
        page_images=page_images,
    )

    breaker.mark_review_attempt()
    gemini_json, call_err = call_gemini_generate_json(
        parts=parts,
        api_key=api_key,
        breaker=breaker,
        http_json_fn=http_json_fn,
    )
    if call_err or not gemini_json:
        return [], [call_err or "Gemini review produced no response."]

    # Ensure doc scope check doesn't disagree if source text explicitly shows PG-only
    if extracted_text and len(extracted_text) >= 120:
        ug_scope = classify_ug_pg_scope(extracted_text)
        if ug_scope.get("isPostgraduateOnly"):
            return [], ["Source document confirmed postgraduate-only; held from undergraduate publishing."]

    return verify_and_map_gemini_review(
        gemini_json,
        uni=uni,
        source_url=source_url,
        circular_pdf_url=circular_pdf_url,
        document_title=document_title,
        source_text=extracted_text,
        is_scanned_doc=is_scanned_doc,
        ocr_method="gemini-vision" if (is_scanned_doc or page_images) else ocr_method,
    )
