from __future__ import annotations

import json
import os
import re
from datetime import date, datetime
from typing import Any
from urllib.error import URLError
from urllib.request import Request, urlopen

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None  # type: ignore

BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_OCR_MODEL", "gemini-4-hydrogen")

MONTH_MAP = {
    "january": 1, "jan": 1, "জানুয়ারি": 1, "জানুয়ারি": 1,
    "february": 2, "feb": 2, "ফেব্রুয়ারি": 2, "ফেব্রুয়ারি": 2,
    "march": 3, "mar": 3, "মার্চ": 3,
    "april": 4, "apr": 4, "এপ্রিল": 4,
    "may": 5, "মে": 5,
    "june": 6, "jun": 6, "জুন": 6,
    "july": 7, "jul": 7, "জুলাই": 7,
    "august": 8, "aug": 8, "আগস্ট": 8,
    "september": 9, "sep": 9, "sept": 9, "সেপ্টেম্বর": 9,
    "october": 10, "oct": 10, "অক্টোবর": 10,
    "november": 11, "nov": 11, "নভেম্বর": 11,
    "december": 12, "dec": 12, "ডিসেম্বর": 12,
}

MONTH_NAMES_RE = "|".join(sorted(MONTH_MAP.keys(), key=len, reverse=True))

DATE_TOKEN_PATTERNS = [
    re.compile(r"\b(202[5-8])[-/.](\d{1,2})[-/.](\d{1,2})\b"),
    re.compile(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](202[5-8])\b"),
    re.compile(rf"\b(\d{{1,2}})\s+({MONTH_NAMES_RE})\s*,?\s*(202[5-8])\b", re.I),
    re.compile(rf"\b({MONTH_NAMES_RE})\s+(\d{{1,2}}),?\s+(202[5-8])\b", re.I),
]

UNDERGRAD_RE = re.compile(
    r"(?:undergraduate|1st\s+year\s+honou?rs|1st\s+year\s+b\.?sc|bachelor|honours|bba|mbbs|bds|"
    r"স্নাতক\s*\(?সম্মান\)?|১ম\s*বর্ষ|প্রথম\s*বর্ষ)",
    re.I,
)
POSTGRAD_RE = re.compile(
    r"(?:post\s*graduate|postgraduate|masters?|m\.?sc|m\.?eng|m\.?phil|phd|mba|emba|"
    r"স্নাতকোত্তর|মাস্টার্স|এম\.?ফিল|পিএইচডি)",
    re.I,
)


def normalize_for_extraction(text: str) -> str:
    cleaned = str(text or "").translate(BANGLA_DIGITS)
    cleaned = re.sub(r"[ \t\r\f\v]+", " ", cleaned)
    return cleaned.strip()


def _parse_iso_candidate(y: int, m: int, d: int) -> str | None:
    if not (2025 <= y <= 2028):
        return None
    try:
        dt = date(y, m, d)
        return dt.isoformat()
    except ValueError:
        return None


def find_dates_with_context(text: str) -> list[dict[str, str]]:
    norm = normalize_for_extraction(text)
    found: list[dict[str, str]] = []
    seen: set[tuple[str, int]] = set()

    for pat_idx, pat in enumerate(DATE_TOKEN_PATTERNS):
        for match in pat.finditer(norm):
            iso: str | None = None
            groups = match.groups()
            if pat_idx == 0:
                iso = _parse_iso_candidate(int(groups[0]), int(groups[1]), int(groups[2]))
            elif pat_idx == 1:
                iso = _parse_iso_candidate(int(groups[2]), int(groups[1]), int(groups[0]))
            elif pat_idx == 2:
                m_num = MONTH_MAP.get(groups[1].lower())
                if m_num:
                    iso = _parse_iso_candidate(int(groups[2]), m_num, int(groups[0]))
            elif pat_idx == 3:
                m_num = MONTH_MAP.get(groups[0].lower())
                if m_num:
                    iso = _parse_iso_candidate(int(groups[2]), m_num, int(groups[1]))
            if not iso:
                continue
            pos = match.start()
            if (iso, pos) in seen:
                continue
            seen.add((iso, pos))
            pre = norm[max(0, pos - 60) : pos]
            # Restrict preceding context to the current sentence/line/clause so an earlier date's label doesn't bleed in
            pre_parts = re.split(r"[.!?\n।;]+", pre)
            clause_pre = pre_parts[-1] if pre_parts else pre
            post = norm[match.end() : min(len(norm), match.end() + 28)]
            snippet = f"{clause_pre} {match.group(0)} {post}".strip()
            found.append({"date": iso, "raw": match.group(0), "context": snippet, "pre": clause_pre.strip()})
    found.sort(key=lambda item: item["date"])
    return found


def _pick_labeled_dates(date_items: list[dict[str, str]], label_re: re.Pattern[str], exclude_re: re.Pattern[str] | None = None) -> list[str]:
    matches: list[str] = []
    for item in date_items:
        pre = item.get("pre") or item["context"]
        ctx = item["context"]
        # Pick the label closest to the date (last match in `pre`, or in `ctx` if none in `pre`)
        pre_matches = list(label_re.finditer(pre))
        excl_matches = list(exclude_re.finditer(pre)) if exclude_re else []
        if pre_matches or excl_matches:
            last_target_end = pre_matches[-1].end() if pre_matches else -1
            last_excl_end = excl_matches[-1].end() if excl_matches else -1
            if last_target_end > last_excl_end:
                if item["date"] not in matches:
                    matches.append(item["date"])
            continue
        if exclude_re and exclude_re.search(ctx) and not label_re.search(ctx):
            continue
        if label_re.search(ctx):
            if item["date"] not in matches:
                matches.append(item["date"])
    return matches


def _extract_snippet_section(text: str, heading_re: re.Pattern[str], max_len: int = 360) -> str | None:
    norm = normalize_for_extraction(text)
    m = heading_re.search(norm)
    if not m:
        return None
    tail = norm[m.start() : m.start() + max_len + 80]
    # Trim cleanly at sentence / double newline boundary
    sentences = re.split(r"(?<=[.!?।])\s+|\n{2,}", tail)
    kept: list[str] = []
    total = 0
    for s in sentences:
        s_clean = s.strip()
        if not s_clean:
            continue
        if total + len(s_clean) > max_len and kept:
            break
        kept.append(s_clean)
        total += len(s_clean) + 1
    out = " ".join(kept).strip()
    return out[:max_len].strip() if out else None


def _extract_gpa_requirements(text: str) -> dict[str, Any]:
    norm = normalize_for_extraction(text)
    gpas = [float(x) for x in re.findall(r"(?:gpa|জিপিএ)\s*[:\-=]?\s*([1-5]\.\d{1,2})", norm, re.I)]
    combined_matches = [
        float(x)
        for x in re.findall(
            r"(?:total|combined|সর্বমোট|মোট)\s*(?:ssc\s*\+?\s*hsc\s*)?(?:gpa|জিপিএ)?\s*[:\-=]?\s*([4-9]\.\d{1,2}|10\.0{1,2})",
            norm,
            re.I,
        )
    ]
    ssc_matches = [float(x) for x in re.findall(r"(?:ssc|এসএসসি)[^.।\n]{0,40}?(?:gpa|জিপিএ)?\s*([1-5]\.\d{1,2})", norm, re.I)]
    hsc_matches = [float(x) for x in re.findall(r"(?:hsc|এইচএসসি)[^.।\n]{0,40}?(?:gpa|জিপিএ)?\s*([1-5]\.\d{1,2})", norm, re.I)]

    summary = _extract_snippet_section(
        norm,
        re.compile(r"(?:eligibility|qualification|minimum\s+gpa|ssc\s+and\s+hsc|আবেদনের\s+যোগ্যতা|ন্যূনতম\s+জিপিএ)", re.I),
        max_len=380,
    )
    out: dict[str, Any] = {}
    if ssc_matches:
        out["sscMin"] = ssc_matches[0]
    elif gpas:
        out["sscMin"] = min(gpas)
    if hsc_matches:
        out["hscMin"] = hsc_matches[0]
    if combined_matches:
        out["combinedMin"] = combined_matches[0]
    if summary:
        out["summary"] = summary
    return out


def _extract_application_fee(text: str) -> str | None:
    norm = normalize_for_extraction(text)
    m = re.search(
        r"(?:application\s*fee|form\s*fee|admission\s*fee|আবেদন\s*ফি|ভর্তি\s*আবেদন\s*ফি)"
        r"[^.\n।]{0,45}?(?:tk\.?|bdt|taka|৳|টাকা)\s*([0-9,]{3,6})|"
        r"(?:tk\.?|bdt|৳)\s*([0-9,]{3,6})\s*(?:/-|only|টাকা)?[^.\n।]{0,30}(?:fee|ফি)",
        norm,
        re.I,
    )
    if not m:
        return None
    raw_num = (m.group(1) or m.group(2) or "").replace(",", "").strip()
    if not raw_num.isdigit():
        return None
    amount = int(raw_num)
    if amount < 100 or amount > 25000:
        return None
    return f"BDT {amount:,}"


def _extract_units(text: str) -> list[str]:
    norm = normalize_for_extraction(text)
    units: list[str] = []
    for m in re.finditer(
        r"\b(?:Unit\s*[A-F1-4]{1,2}|[A-F1-4]{1,2}\s*Unit|Ka\s*Unit|Kha\s*Unit|Ga\s*Unit|Gha\s*Unit|Cha\s*Unit)\b|"
        r"(?:ক|খ|গ|ঘ|চ)\s*ইউনিট",
        norm,
        re.I,
    ):
        val = re.sub(r"\s+", " ", m.group(0)).strip()
        if val not in units:
            units.append(val)
    return units[:10]


def _extract_session_cycle(text: str) -> str | None:
    norm = normalize_for_extraction(text)
    m = re.search(
        r"(?:(Spring|Summer|Fall)\s+202[6-8])|"
        r"(?:session\s*[:\-]?\s*(202[5-7]\s*[-–/]\s*(?:20)?2[6-8]))|"
        r"(?:শিক্ষাবর্ষ\s*[:\-]?\s*(202[5-7]\s*[-–/]\s*(?:20)?2[6-8]))",
        norm,
        re.I,
    )
    if not m:
        return None
    val = next((g for g in m.groups() if g), "").strip()
    return re.sub(r"\s+", " ", val) if val else None


def _gemini_refine(text: str, university_name: str) -> dict[str, Any] | None:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or len(text) < 80:
        return None
    prompt = (
        f"Extract ONLY factual undergraduate admission details explicitly present in this circular for {university_name}. "
        "Return strict JSON with keys: cycle, applicationOpenDate, applicationDeadline, examDate, examTime, examLocation, "
        "applicationFee, units (array), eligibilityCriteria, subjectEligibility, marksDistribution, syllabus, "
        "applicationInstructions, requiredDocuments, specialConditions. "
        "Use null for any missing field. Dates MUST be YYYY-MM-DD. NEVER guess or invent values.\n\n"
        + text[:18000]
    )
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{DEFAULT_GEMINI_MODEL}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.0},
    }
    body = json.dumps(payload).encode("utf-8")
    try:
        if requests is not None:
            resp = requests.post(
                endpoint,
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                data=body,
                timeout=35,
            )
            if not resp.ok:
                return None
            raw = resp.json()
        else:
            req = Request(
                endpoint,
                data=body,
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                method="POST",
            )
            with urlopen(req, timeout=35) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
        text_out = (
            (((raw.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text")
            or ""
        )
        parsed = json.loads(text_out)
        return parsed if isinstance(parsed, dict) else None
    except (URLError, ValueError, KeyError, IndexError, TypeError):
        return None


def extract_circular_fields(
    text: str,
    *,
    university_name: str,
    source_url: str,
    circular_pdf_url: str | None = None,
    use_gemini_refinement: bool = True,
) -> dict[str, Any]:
    """Extract full structured undergraduate admission fields cleanly from HTML or PDF/OCR text."""
    norm = normalize_for_extraction(text)
    dates = find_dates_with_context(norm)

    open_dates = _pick_labeled_dates(
        dates,
        re.compile(r"application\s*(?:open|start|begin|starts)|apply\s*from|আবেদন\s*শুরু|অনলাইনে\s*আবেদন\s*শুরু", re.I),
    )
    deadline_dates = _pick_labeled_dates(
        dates,
        re.compile(r"application\s*(?:deadline|end|close|closes|last\s*date)|last\s*date\s*(?:to\s*apply|of\s*application)|আবেদনের\s*শেষ\s*(?:তারিখ|সময়)", re.I),
    )
    exam_dates = _pick_labeled_dates(
        dates,
        re.compile(r"(?:admission|written|entry|unit)\s*(?:test|exam|examination)\s*(?:date|schedule|held\s+on)?|ভর্তি\s*পরীক্ষার\s*তারিখ|পরীক্ষা\s*অনুষ্ঠিত", re.I),
        exclude_re=re.compile(r"application\s*(?:deadline|start|end|close)|result\s*date|viva|আবেদন\s*(?:শুরু|শেষ)|ফলাফল", re.I),
    )

    time_match = re.search(r"\b(\d{1,2}[:.]\d{2}\s*(?:AM|PM|am|pm|টা))\b", norm)
    exam_time = time_match.group(1).upper() if time_match else None

    location_match = re.search(
        r"(?:exam\s*(?:center|centre|venue|location)|পরীক্ষার\s*(?:কেন্দ্র|স্থান))\s*[:\-]?\s*([^\n।.]{4,90})",
        norm,
        re.I,
    )
    exam_location = location_match.group(1).strip() if location_match else None

    gpa_req = _extract_gpa_requirements(norm)
    eligibility = gpa_req.get("summary") or _extract_snippet_section(
        norm,
        re.compile(r"(?:eligibility|minimum\s+qualification|যোগ্যতা|ভর্তি\s+যোগ্যতা)", re.I),
        max_len=420,
    )
    subject_elig = _extract_snippet_section(
        norm,
        re.compile(r"(?:subject[\s-]+wise|mathematics|physics|chemistry|biology|বিষয়ভিত্তিক\s+যোগ্যতা|ন্যূনতম\s+গ্রেড)", re.I),
        max_len=300,
    )
    marks_dist = _extract_snippet_section(
        norm,
        re.compile(r"(?:marks\s*distribution|exam\s*pattern|question\s*pattern|মান\s*বণ্টন|নম্বর\s*বণ্টন|mcq\s*\d+)", re.I),
        max_len=360,
    )
    syllabus = _extract_snippet_section(
        norm,
        re.compile(r"(?:syllabus|সিলেবাস|পাঠ্যসূচি|hsc\s*(?:short\s*)?syllabus)", re.I),
        max_len=280,
    )
    app_instructions = _extract_snippet_section(
        norm,
        re.compile(r"(?:how\s+to\s+apply|application\s*(?:process|procedure|instructions)|আবেদন\s*পদ্ধতি|আবেদনের\s*নিয়ম)", re.I),
        max_len=380,
    )
    required_docs = _extract_snippet_section(
        norm,
        re.compile(r"(?:required\s*documents|documents\s*needed|প্রয়োজনীয়\s*কাগজপত্র|কাগজপত্র)", re.I),
        max_len=320,
    )
    special_cond = _extract_snippet_section(
        norm,
        re.compile(r"(?:second\s*time|negative\s*marking|calculator|quota|বিশেষ\s*শর্ত|দ্বিতীয়বার|নেগেটিভ\s*মার্কিং)", re.I),
        max_len=300,
    )

    is_ug = bool(UNDERGRAD_RE.search(norm))
    is_pg_only = bool(POSTGRAD_RE.search(norm)) and not is_ug

    extracted: dict[str, Any] = {
        "universityName": university_name,
        "cycle": _extract_session_cycle(norm),
        "applicationOpenDate": open_dates[0] if open_dates else None,
        "applicationDeadline": deadline_dates[-1] if deadline_dates else None,
        "examDate": exam_dates[0] if exam_dates else None,
        "examTime": exam_time,
        "examLocation": exam_location,
        "applicationFee": _extract_application_fee(norm),
        "units": _extract_units(norm),
        "eligibilityCriteria": eligibility,
        "gpaRequirements": gpa_req,
        "subjectEligibility": subject_elig,
        "marksDistribution": marks_dist,
        "syllabus": syllabus,
        "applicationInstructions": app_instructions,
        "requiredDocuments": required_docs,
        "specialConditions": special_cond,
        "circularPdfUrl": circular_pdf_url or (source_url if source_url.lower().endswith(".pdf") else None),
        "sourceUrl": source_url,
        "isUndergraduate": is_ug,
        "isPostgraduateOnly": is_pg_only,
        "detectedDateCount": len(dates),
    }

    if use_gemini_refinement and os.environ.get("GEMINI_API_KEY", "").strip():
        gem = _gemini_refine(norm, university_name)
        if gem:
            all_text_dates = {d["date"] for d in dates}
            for date_key in ("applicationOpenDate", "applicationDeadline", "examDate"):
                cand = gem.get(date_key)
                if not extracted[date_key] and isinstance(cand, str) and cand in all_text_dates:
                    extracted[date_key] = cand
            for str_key in (
                "cycle",
                "examTime",
                "examLocation",
                "applicationFee",
                "eligibilityCriteria",
                "subjectEligibility",
                "marksDistribution",
                "syllabus",
                "applicationInstructions",
                "requiredDocuments",
                "specialConditions",
            ):
                cand = gem.get(str_key)
                if not extracted.get(str_key) and isinstance(cand, str) and cand.strip():
                    extracted[str_key] = cand.strip()[:420]
            if not extracted["units"] and isinstance(gem.get("units"), list):
                extracted["units"] = [str(u).strip() for u in gem["units"] if str(u).strip()][:10]

    return extracted
