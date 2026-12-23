from __future__ import annotations

import json
import os
import re
from datetime import date
from typing import Any
from urllib.error import URLError
from urllib.request import Request, urlopen

from .unit_registry import (
    CanonicalUnitSpec,
    get_university_unit_specs,
    resolve_canonical_unit,
)

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None  # type: ignore

BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_OCR_MODEL", "gemini-3.5-flash-lite")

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

# English and Bangla explicit contiguous date-range patterns (same-month & cross-month)
RANGE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    # 1. ISO/ISO range: 2027-01-10 to 2027-01-21
    (
        "iso_iso",
        re.compile(
            r"\b(202[5-8]-\d{1,2}-\d{1,2})\s*(?:to|until|till|through|[-–—]|থেকে|হতে)\s*(202[5-8]-\d{1,2}-\d{1,2})(?:\s*পর্যন্ত)?\b",
            re.I,
        ),
    ),
    # 2. Same-month day range: "10–21 January 2027", "10 to 21 Jan 2027", "10 থেকে 21 জানুয়ারি 2027"
    (
        "same_month_dmy",
        re.compile(
            rf"\b(?:from\s+)?(\d{{1,2}})\s*(?:to|until|till|through|[-–—]|থেকে|হতে)\s*(\d{{1,2}})\s+({MONTH_NAMES_RE})\s*,?\s*(202[5-8])(?:\s*পর্যন্ত)?\b",
            re.I,
        ),
    ),
    # 3. Cross-month or full-date DMY range: "10 January to 21 January 2027", "28 December 2026 to 05 January 2027", "10 জানুয়ারি থেকে 21 জানুয়ারি 2027 পর্যন্ত"
    (
        "full_dmy_dmy",
        re.compile(
            rf"\b(?:from\s+)?(\d{{1,2}})\s+({MONTH_NAMES_RE})(?:\s*,?\s*(202[5-8]))?\s*(?:to|until|till|through|[-–—]|থেকে|হতে)\s*(\d{{1,2}})\s+({MONTH_NAMES_RE})\s*,?\s*(202[5-8])(?:\s*পর্যন্ত)?\b",
            re.I,
        ),
    ),
    # 4. Month-day range: "January 10–21, 2027" or "January 10 to January 21, 2027"
    (
        "mdy_range",
        re.compile(
            rf"\b(?:from\s+)?({MONTH_NAMES_RE})\s+(\d{{1,2}})\s*(?:to|until|till|through|[-–—]|থেকে|হতে)\s*(?:({MONTH_NAMES_RE})\s+)?(\d{{1,2}})\s*,?\s*(202[5-8])(?:\s*পর্যন্ত)?\b",
            re.I,
        ),
    ),
    # 5. Numeric DMY/DMY range: "10/01/2027 to 21/01/2027" or "10-01-2027 - 21-01-2027"
    (
        "dmy_num_range",
        re.compile(
            r"\b(\d{1,2})[-/.](\d{1,2})[-/.](202[5-8])\s*(?:to|until|till|through|[-–—]|থেকে|হতে)\s*(\d{1,2})[-/.](\d{1,2})[-/.](202[5-8])(?:\s*পর্যন্ত)?\b",
            re.I,
        ),
    ),
]

UNDERGRAD_RE = re.compile(
    r"(?:undergraduate|1st\s+year\s+honou?rs|1st\s+year\s+b\.?sc|bachelor|honours|bba|mbbs|bds|"
    r"স্নাতক\s*\(?সম্মান\)?|১ম\s*বর্ষ|প্রথম\s*বর্ষ)",
    re.I,
)
POSTGRAD_RE = re.compile(
    r"(?:post\s*graduate|postgraduate|masters?|m\.?sc|m\.?eng|m\.?phil|phd|ph\.?d|wmba|emba|mba|"
    r"স্নাতকোত্তর|মাস্টার্স|এম\.?বি\.?এ|এম\.?ফিল|পিএইচডি)",
    re.I,
)
# A generic "bachelor's degree required" line is common in MBA/MSc eligibility
# and must not make a postgraduate circular look like an undergraduate document.
UG_SCOPE_RE = re.compile(
    r"(?:undergraduate|undergrad|1st\s+year\s+honou?rs|1st\s+year\s+b\.?sc|"
    r"bachelor\s+of\s+(?:science|arts|business|engineering|architecture)|"
    r"bachelor'?s?\s+(?:degree\s+)?program(?:me)?|"
    r"\bB\.?Sc\.?\b|\bB\.?A\.?\b|\bBBA\b|\bLLB\b|\bBArch\b|\bMBBS\b|\bBDS\b|"
    r"স্নাতক|১ম\s*বর্ষ|প্রথম\s*বর্ষ)",
    re.I,
)

STATUS_POSTPONED_RE = re.compile(r"\bpostponed\b|স্থগিত", re.I)
STATUS_RESCHEDULED_RE = re.compile(r"\brescheduled\b|পুনঃ?\s*নির্ধারিত|পুনর্নির্ধারিত|তারিখ\s+পরিবর্তন", re.I)
STATUS_CANCELLED_RE = re.compile(r"\bcancelled\b|\bcanceled\b|বাতিল", re.I)
STATUS_CANCELLED_CONTEXT_RE = re.compile(
    r"(?:(?:admission|entrance|entry|written|mcq|preliminary|unit)\s+(?:test|exam(?:ination)?|schedule)|"
    r"\bexam(?:ination)?\b|ভর্তি\s*পরীক্ষা|পরীক্ষা)"
    r"[^.!?।\n]{0,60}(?:has\s+been\s+|have\s+been\s+|is\s+|was\s+|are\s+|stands?\s+)?(?:cancelled|canceled|বাতিল)|"
    r"(?:cancelled|canceled|বাতিল)\s+(?:the\s+|this\s+|all\s+)?(?:(?:admission|entrance|entry|written|mcq|preliminary)\s+(?:test|exam(?:ination)?|schedule)|"
    r"\bexam(?:ination)?\b|ভর্তি\s*পরীক্ষা|পরীক্ষা)",
    re.I,
)
STATUS_TENTATIVE_RE = re.compile(r"\btentative\b|\bprovisional\b|\blikely\b|subject\s+to\s+change|সম্ভাব্য|অস্থায়ী", re.I)
STATUS_CONFIRMED_RE = re.compile(r"\bconfirmed\b|\bfinal\s+(?:date|schedule)\b|\bfixed\b|চূড়ান্ত", re.I)

TYPE_PRELIMINARY_RE = re.compile(r"\bpreliminary\b|\binitial\s+schedule\b|প্রাথমিক", re.I)
TYPE_FINAL_RE = re.compile(r"\bfinal\s+(?:circular|schedule|exam|date)\b|চূড়ান্ত", re.I)
TYPE_WRITTEN_RE = re.compile(r"\bwritten\s+(?:test|exam|examination)\b|লিখিত\s*পরীক্ষা", re.I)
TYPE_MCQ_RE = re.compile(r"\bmcq\s+(?:test|exam|examination)\b|বহুনির্বাচনি", re.I)

SHIFT_RE = re.compile(
    r"\b(morning|afternoon|evening|first\s+shift|second\s+shift|shift[\s:-]*[1-6A-D])\b|"
    r"(সকাল|বিকাল|বিকেল|১ম\s*শিফট|২য়\s*শিফট|শিফট[\s:-]*[১-৬1-6])",
    re.I,
)

SECTION_LABEL_OPEN_RE = re.compile(
    r"application\s*(?:open|opens|start|starts|begin|begins)|apply\s*from|online\s*application\s*starts|"
    r"আবেদন\s*শুরু|অনলাইনে\s*আবেদন\s*শুরু",
    re.I,
)
SECTION_LABEL_DEADLINE_RE = re.compile(
    r"application\s*(?:deadline|end|ends|close|closes|last\s*date|extended\s*(?:up\s*to|till|to))|"
    r"last\s*date\s*(?:to\s*apply|of\s*application)|extended\s+deadline|"
    r"আবেদনের\s*শেষ\s*(?:তারিখ|সময়)|আবেদনের\s*সময়সীমা\s*বৃদ্ধি",
    re.I,
)
SECTION_LABEL_ADMIT_RE = re.compile(
    r"admit\s*card(?:\s*download|\s*issue|\s*collection)?|প্রবেশপত্র(?:\s*ডাউনলোড|\s*সংগ্রহ)?",
    re.I,
)
SECTION_LABEL_EXCL_ADMIT_RE = re.compile(
    r"shortlist|short\s+list|eligible\s+examinees|eligible\s+candidates|selected\s+candidates|"
    r"merit\s+list|result|publication|published\s*on|প্রাথমিক\s*তালিকা|যোগ্য\s+পরীক্ষার্থী|"
    r"মেধা\s+তালিকা|ফলাফল|প্রকাশের\s*তারিখ",
    re.I,
)
SECTION_LABEL_EXAM_RE = re.compile(
    r"(?:admission|written|entry|unit|tentative|final|preliminary)?\s*(?:tests?|exams?|examinations?)\s*(?:date|schedule|dates|will\s*be\s*held|held\s+on)?|"
    r"ভর্তি\s*পরীক্ষার\s*(?:তারিখ|সময়সূচি)|ভর্তি\s*পরীক্ষা\s*অনুষ্ঠিত|সম্ভাব্য\s*ভর্তি\s*পরীক্ষা",
    re.I,
)
SECTION_LABEL_EXCL_EXAM_RE = re.compile(
    r"application\s*(?:open|start|deadline|end|close)|admit\s*card|result\s*date|viva|"
    r"shortlist|short\s+list|eligible\s+examinees|selected\s+candidates|merit\s+list|"
    r"published\s*on|আবেদন\s*(?:শুরু|শেষ)|প্রবেশপত্র|ফলাফল|প্রকাশের\s*তারিখ|"
    r"প্রাথমিক\s*তালিকা|যোগ্য\s+পরীক্ষার্থী|মেধা\s+তালিকা",
    re.I,
)
EXAM_TIME_EXCL_RE = re.compile(
    r"application|deadline|last\s+date|payment|fee|admit\s*card|result|shortlist|eligible\s+examinees|"
    r"publication|published\s*on|আবেদন|শেষ\s*তারিখ|ফি|প্রবেশপত্র|ফলাফল|প্রকাশের\s*তারিখ|"
    r"প্রাথমিক\s*তালিকা|যোগ্য\s+পরীক্ষার্থী",
    re.I,
)
TIME_VALUE_RE = re.compile(
    r"\b\d{1,2}[:.]\d{2}\s*(?:AM|PM|টা)\b(?:\s*(?:[-–—]|to)\s*\d{1,2}[:.]\d{2}\s*(?:AM|PM|টা)\b)?",
    re.I,
)
PUBLICATION_DATE_RE = re.compile(
    r"(?:published\s*on|publication\s*date|date\s*of\s*publication|প্রকাশের\s*তারিখ|তারিখ\s*:)",
    re.I,
)


def normalize_for_extraction(text: str) -> str:
    cleaned = str(text or "").translate(BANGLA_DIGITS)
    cleaned = cleaned.replace("\u200b", "").replace("\ufeff", "")
    cleaned = re.sub(r"[ \t\r\f\v]+", " ", cleaned)
    return cleaned.strip()


def _parse_iso_candidate(y: int, m: int, d: int) -> str | None:
    if not (2025 <= y <= 2028):
        return None
    try:
        return date(y, m, d).isoformat()
    except ValueError:
        return None


def _resolve_month(tok: str | None) -> int | None:
    if not tok:
        return None
    return MONTH_MAP.get(tok.strip().lower())


def find_date_ranges(text: str) -> list[dict[str, Any]]:
    """Detect explicit contiguous English and Bangla date ranges without pairing separate non-range dates."""
    norm = normalize_for_extraction(text)
    ranges: list[dict[str, Any]] = []
    seen_spans: list[tuple[int, int]] = []

    for kind, pat in RANGE_PATTERNS:
        for m in pat.finditer(norm):
            start_pos, end_pos = m.start(), m.end()
            if any(not (end_pos <= s or start_pos >= e) for s, e in seen_spans):
                continue

            iso_start: str | None = None
            iso_end: str | None = None
            g = m.groups()
            if kind == "iso_iso":
                y1, m1, d1 = (int(x) for x in g[0].split("-"))
                y2, m2, d2 = (int(x) for x in g[1].split("-"))
                iso_start = _parse_iso_candidate(y1, m1, d1)
                iso_end = _parse_iso_candidate(y2, m2, d2)
            elif kind == "same_month_dmy":
                d1, d2, mon_tok, yr = int(g[0]), int(g[1]), g[2], int(g[3])
                mo = _resolve_month(mon_tok)
                if mo:
                    iso_start = _parse_iso_candidate(yr, mo, d1)
                    iso_end = _parse_iso_candidate(yr, mo, d2)
            elif kind == "full_dmy_dmy":
                d1, mon1_tok, y1_tok, d2, mon2_tok, y2_tok = g
                mo1 = _resolve_month(mon1_tok)
                mo2 = _resolve_month(mon2_tok)
                y2 = int(y2_tok)
                y1 = int(y1_tok) if y1_tok else (y2 - 1 if (mo1 and mo2 and mo1 > mo2) else y2)
                if mo1 and mo2:
                    iso_start = _parse_iso_candidate(y1, mo1, int(d1))
                    iso_end = _parse_iso_candidate(y2, mo2, int(d2))
            elif kind == "mdy_range":
                mon1_tok, d1, mon2_tok, d2, yr_tok = g
                mo1 = _resolve_month(mon1_tok)
                mo2 = _resolve_month(mon2_tok) if mon2_tok else mo1
                yr = int(yr_tok)
                if mo1 and mo2:
                    y1 = yr - 1 if mo1 > mo2 else yr
                    iso_start = _parse_iso_candidate(y1, mo1, int(d1))
                    iso_end = _parse_iso_candidate(yr, mo2, int(d2))
            elif kind == "dmy_num_range":
                iso_start = _parse_iso_candidate(int(g[2]), int(g[1]), int(g[0]))
                iso_end = _parse_iso_candidate(int(g[5]), int(g[4]), int(g[3]))

            if not iso_start or not iso_end or iso_start > iso_end:
                continue

            seen_spans.append((start_pos, end_pos))
            pre = norm[max(0, start_pos - 70) : start_pos]
            pre_parts = re.split(r"[.!?\n।;]+", pre)
            clause_pre = pre_parts[-1].strip() if pre_parts else pre.strip()
            post = norm[end_pos : min(len(norm), end_pos + 35)].strip()
            ranges.append(
                {
                    "startDate": iso_start,
                    "endDate": iso_end,
                    "rangeStr": f"{iso_start} to {iso_end}",
                    "raw": m.group(0),
                    "pre": clause_pre,
                    "context": f"{clause_pre} {m.group(0)} {post}".strip(),
                    "span": (start_pos, end_pos),
                }
            )

    ranges.sort(key=lambda r: r["span"][0])
    return ranges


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
                m_num = _resolve_month(groups[1])
                if m_num:
                    iso = _parse_iso_candidate(int(groups[2]), m_num, int(groups[0]))
            elif pat_idx == 3:
                m_num = _resolve_month(groups[0])
                if m_num:
                    iso = _parse_iso_candidate(int(groups[2]), m_num, int(groups[1]))
            if not iso:
                continue
            pos = match.start()
            if (iso, pos) in seen:
                continue
            seen.add((iso, pos))
            pre_context = norm[max(0, pos - 180) : pos]
            pre = norm[max(0, pos - 75) : pos]
            pre_parts = re.split(r"[.!?\n।;]+", pre)
            clause_pre = pre_parts[-1] if pre_parts else pre
            post = norm[match.end() : min(len(norm), match.end() + 35)]
            snippet = f"{clause_pre} {match.group(0)} {post}".strip()
            found.append(
                {
                    "date": iso,
                    "raw": match.group(0),
                    "context": snippet,
                    "pre": clause_pre.strip(),
                    "pre_context": pre_context.strip(),
                    "pos": str(pos),
                }
            )
    found.sort(key=lambda item: (item["date"], int(item["pos"])))
    return found


def _pick_labeled_items(
    items: list[dict[str, Any]],
    label_re: re.Pattern[str],
    exclude_re: re.Pattern[str] | None = None,
    *,
    value_key: str = "date",
) -> list[dict[str, Any]]:
    matches: list[dict[str, Any]] = []
    seen_vals: set[str] = set()
    for item in items:
        val = str(item.get(value_key) or "")
        if not val:
            continue
        # Keep enough look-behind to support headings on the preceding line,
        # but bind a date only to the most recent field label. This prevents a
        # prior application deadline from capturing a later exam date.
        pre = str(item.get("pre_context") or item.get("pre") or item.get("context") or "")
        pre_matches = list(label_re.finditer(pre))
        excl_matches = list(exclude_re.finditer(pre)) if exclude_re else []
        other_label_patterns = (
            SECTION_LABEL_OPEN_RE,
            SECTION_LABEL_DEADLINE_RE,
            SECTION_LABEL_ADMIT_RE,
            SECTION_LABEL_EXAM_RE,
            PUBLICATION_DATE_RE,
        )
        other_ends = [
            match.end()
            for pattern in other_label_patterns
            if pattern.pattern != label_re.pattern
            for match in pattern.finditer(pre)
        ]
        matched = False
        if pre_matches:
            last_target_end = pre_matches[-1].end()
            last_other_end = max(other_ends, default=-1)
            last_excl_end = excl_matches[-1].end() if excl_matches else -1
            matched = last_target_end > max(last_other_end, last_excl_end)
        if matched and val not in seen_vals:
            seen_vals.add(val)
            matches.append(item)
    return matches


def _pick_labeled_dates(
    date_items: list[dict[str, str]],
    label_re: re.Pattern[str],
    exclude_re: re.Pattern[str] | None = None,
) -> list[str]:
    return [str(m["date"]) for m in _pick_labeled_items(date_items, label_re, exclude_re, value_key="date")]


def _pick_labeled_times(text: str) -> list[str]:
    """Extract only times attached to an exam/test label, never application/payment times."""
    norm = normalize_for_extraction(text)
    values: list[str] = []
    for match in TIME_VALUE_RE.finditer(norm):
        pre = norm[max(0, match.start() - 180) : match.start()]
        labels = list(SECTION_LABEL_EXAM_RE.finditer(pre))
        exclusions = list(EXAM_TIME_EXCL_RE.finditer(pre))
        if not labels:
            continue
        if labels[-1].end() <= max((item.end() for item in exclusions), default=-1):
            continue
        value = re.sub(r"\s*to\s*", "–", match.group(0), flags=re.I)
        value = re.sub(r"\s*[-–—]\s*", "–", value).upper()
        if value not in values:
            values.append(value)
    return values


def _extract_snippet_section(text: str, heading_re: re.Pattern[str], max_len: int = 360) -> str | None:
    norm = normalize_for_extraction(text)
    m = heading_re.search(norm)
    if not m:
        return None
    tail = norm[m.start() : m.start() + max_len + 80]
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


GROUP_SPECS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "science",
        re.compile(r"\bscience\b(?:\s+group|\s+background|\s+stream)?|বিজ্ঞান\s*(?:বিভাগ|শাখা)?", re.I),
    ),
    (
        "business",
        re.compile(r"\b(?:business\s*studies|commerce|business\s+group)\b|ব্যবসায়\s*শিক্ষা|বাণিজ্য", re.I),
    ),
    (
        "humanities",
        re.compile(r"\b(?:humanities|arts)\b(?:\s+group|\s+stream)?|মানবিক\s*(?:বিভাগ|শাখা)?", re.I),
    ),
    (
        "madrasa",
        re.compile(r"\b(?:madrasah?|alim|dakhil)\b|মাদ্রাসা|আলিম|দাখিল", re.I),
    ),
    (
        "technical",
        re.compile(r"\b(?:technical|vocational|diploma(?:\s+in\s+engineering)?|bm)\b|কারিগরি|ভোকেশনাল|ডিপ্লোমা", re.I),
    ),
    (
        "oLevelALevel",
        re.compile(r"\b(?:o[\s/-]*level|a[\s/-]*level|gce|english\s+medium)\b|ও[\s-]*লেভেল|এ[\s-]*লেভেল", re.I),
    ),
    (
        "others",
        re.compile(r"\b(?:other|others|equivalent(?:\s+qualification)?|foreign\s+board)\b|সমমান|অন্যান্য\s*বোর্ড", re.I),
    ),
)

# A group name alone is not proof of group-specific eligibility. Require an
# applicant/student/candidate context so program names such as "Bachelor of
# Science in Science & Engineering" cannot populate the Science eligibility card.
GROUP_APPLICANT_PATTERNS: dict[str, re.Pattern[str]] = {
    "science": re.compile(r"\bscience\s+(?:group|background|stream)\s+(?:applicants?|students?|candidates?)\b|\b(?:applicants?|students?|candidates?)\s+(?:from|of)\s+science\s+(?:group|background|stream)\b|বিজ্ঞান\s*(?:বিভাগ|শাখা)\s*(?:এর)?\s*(?:শিক্ষার্থী|প্রার্থী)", re.I),
    "business": re.compile(r"\b(?:business\s*studies|commerce|business)\s+(?:group\s+)?(?:applicants?|students?|candidates?)\b|\b(?:applicants?|students?|candidates?)\s+(?:from|of)\s+(?:business|commerce)(?:\s+studies)?\s+group\b|ব্যবসায়\s*শিক্ষা\s*(?:বিভাগের)?\s*(?:শিক্ষার্থী|প্রার্থী)", re.I),
    "humanities": re.compile(r"\b(?:humanities|arts)\s+(?:group\s+)?(?:applicants?|students?|candidates?)\b|\b(?:applicants?|students?|candidates?)\s+(?:from|of)\s+(?:humanities|arts)(?:\s+group)?\b|মানবিক\s*(?:বিভাগের)?\s*(?:শিক্ষার্থী|প্রার্থী)", re.I),
    "madrasa": re.compile(r"\b(?:madrasa|madrasah)(?:\s+alim)?(?:\s+students?)?\s+(?:applicants?|candidates?)\b|\b(?:alim|dakhil)\s+(?:applicants?|candidates?)\b|\b(?:applicants?|candidates?)\s+(?:from|of)\s+(?:madrasa|madrasah|alim|dakhil)\b|মাদ্রাসা\s*(?:শিক্ষার্থী|প্রার্থী)", re.I),
    "technical": re.compile(r"\b(?:technical|vocational|diploma)(?:\s+in\s+engineering)?\s+(?:group\s+)?(?:applicants?|students?|candidates?)\b|\b(?:applicants?|students?|candidates?)\s+(?:from|with)\s+(?:technical|vocational|diploma)\b|কারিগরি\s*(?:শিক্ষার্থী|প্রার্থী)", re.I),
    "oLevelALevel": re.compile(r"\b(?:o[ -]?level|a[ -]?level|gce)\s+(?:applicants?|students?|candidates?)\b|\b(?:applicants?|students?|candidates?)\s+(?:with|from)\s+(?:o[ -]?level|a[ -]?level|gce)\b|ও[ -]?লেভেল|এ[ -]?লেভেল", re.I),
    "others": re.compile(r"\b(?:other\s+board|foreign\s+board|equivalent\s+qualification)\s+(?:applicants?|students?|candidates?)\b|\b(?:applicants?|students?|candidates?)\s+(?:from|with)\s+(?:other|foreign|equivalent)\s+(?:board|qualification)\b|সমমান\s*(?:বোর্ডের)?\s*(?:শিক্ষার্থী|প্রার্থী)", re.I),
}

NOT_ELIGIBLE_RE = re.compile(
    r"\b(?:not\s+eligible|ineligible|not\s+applicable|not\s+allowed|only\s+science\s+students\s+may\s+apply)\b|"
    r"যোগ্য\s+নয়|আবেদন\s+করতে\s+পারবে\s+না",
    re.I,
)
SUBJECT_TOKENS_RE = re.compile(
    r"\b(Mathematics|Higher\s+Math(?:ematics)?|Physics|Chemistry|Biology|English|Bangla|Accounting|Statistics|Economics|ICT)\b",
    re.I,
)
MIN_GRADE_RE = re.compile(
    r"(?:minimum\s+(?:grade\s+)?[A-D][+-]?|grade\s+[A-D][+-]?|at\s+least\s+[A-D][+-]?|ন্যূনতম\s+গ্রেড\s*[A-D][+-]?|কমপক্ষে\s+[A-D][+-]?)",
    re.I,
)


def extract_requirements_by_group(text: str) -> dict[str, dict[str, Any]]:
    """
    Extract independent eligibility across all 7 student groups strictly from explicit group clauses.
    Never copies Science rules into Humanities/Madrasa/Technical/O-A Level/Others or invents missing values.
    """
    norm = normalize_for_extraction(text)
    clauses = [c.strip() for c in re.split(r"(?<=[.!?\n।])\s+|\n+", norm) if c.strip()]
    out: dict[str, dict[str, Any]] = {}

    for group_key, group_pat in GROUP_SPECS:
        matched_clauses: list[str] = []
        for clause in clauses:
            if group_pat.search(clause) and GROUP_APPLICANT_PATTERNS[group_key].search(clause):
                # Avoid cross-group bleeding on semicolon-separated clauses when a specific group is isolated
                sub_parts = [p.strip() for p in re.split(r"\s*;\s*", clause) if p.strip()]
                matching_subs = [p for p in sub_parts if group_pat.search(p)]
                if len(sub_parts) > 1 and matching_subs:
                    for p in matching_subs:
                        if p not in matched_clauses:
                            matched_clauses.append(p)
                elif clause not in matched_clauses:
                    matched_clauses.append(clause)

        if not matched_clauses:
            out[group_key] = {
                "eligible": None,
                "text": "",
                "status": "not_published",
            }
            continue

        joined = " ".join(matched_clauses)[:420].strip()
        is_not_eligible = bool(NOT_ELIGIBLE_RE.search(joined))
        gpa = _extract_gpa_requirements(joined)
        subjects = list(dict.fromkeys(m.group(1) for m in SUBJECT_TOKENS_RE.finditer(joined)))
        grade_match = MIN_GRADE_RE.search(joined)
        equiv_match = re.search(r"(?:equivalence[^.।;]{0,120}|সমমান[^.।;]{0,120})", joined, re.I)
        restr_match = re.search(
            r"(?:only\s+[^.।;]{4,90}|second\s+time[^.।;]{0,80}|passing\s+year[^.।;]{0,80}|কেবল[^.।;]{4,90})",
            joined,
            re.I,
        )

        entry: dict[str, Any] = {
            "eligible": False if is_not_eligible else True,
            "text": joined,
            "status": "verified",
        }
        if "sscMin" in gpa:
            entry["sscMin"] = gpa["sscMin"]
        if "hscMin" in gpa:
            entry["hscMin"] = gpa["hscMin"]
        if "combinedMin" in gpa:
            entry["combinedMin"] = gpa["combinedMin"]
        if subjects:
            entry["requiredSubjects"] = subjects
        if grade_match:
            entry["minimumGrades"] = grade_match.group(0).strip()
        if equiv_match:
            entry["equivalenceCondition"] = equiv_match.group(0).strip()
        if restr_match:
            entry["otherRestrictions"] = restr_match.group(0).strip()

        out[group_key] = entry

    return out


def classify_ug_pg_scope(text: str) -> dict[str, Any]:
    """
    Distinguish undergraduate-only, postgraduate-only, cleanly separable mixed UG/PG pages
    (like IBA-JU admission listing BBA alongside MBA/WMBA/MPhil), and ambiguous mixes.
    """
    norm = normalize_for_extraction(text)
    paragraphs = [p.strip() for p in re.split(r"\n+|(?<=[.!?।])\s+(?=[A-Z\u0980-\u09ff])", norm) if p.strip()]
    if not paragraphs:
        return {"ugPgScope": "unknown", "ugPgAmbiguous": False, "isUndergraduate": False, "isPostgraduateOnly": False, "ugText": norm}

    has_ug_doc = bool(UG_SCOPE_RE.search(norm))
    has_pg_doc = bool(POSTGRAD_RE.search(norm))

    if has_pg_doc and not has_ug_doc:
        return {
            "ugPgScope": "postgraduate_only",
            "ugPgAmbiguous": False,
            "isUndergraduate": False,
            "isPostgraduateOnly": True,
            "ugText": "",
        }
    if has_ug_doc and not has_pg_doc:
        return {
            "ugPgScope": "undergraduate_only",
            "ugPgAmbiguous": False,
            "isUndergraduate": True,
            "isPostgraduateOnly": False,
            "ugText": norm,
        }
    if not has_ug_doc and not has_pg_doc:
        return {
            "ugPgScope": "unknown",
            "ugPgAmbiguous": False,
            "isUndergraduate": False,
            "isPostgraduateOnly": False,
            "ugText": norm,
        }

    # Mixed UG + PG page: try strict section-level isolation
    # HTML scraping emits one logical row per newline; blank-line-only splitting
    # merged UG and PG sections into one ambiguous block and blocked valid UG circulars.
    blocks = [b.strip() for b in re.split(r"\n+|\s*\|\|\s*", norm) if b.strip()]
    ug_blocks: list[str] = []
    pg_blocks: list[str] = []
    ambiguous_blocks: list[str] = []

    current_mode: str | None = None
    for block in blocks:
        u = bool(UG_SCOPE_RE.search(block))
        p = bool(POSTGRAD_RE.search(block))
        # Special case: explicit section title at start of block
        head = block[:80]
        head_u = bool(UG_SCOPE_RE.search(head))
        head_explicit_u = head_u
        head_p = bool(POSTGRAD_RE.search(head))
        if u and p:
            if head_explicit_u and not head_p:
                ug_blocks.append(block)
                current_mode = "ug"
            elif head_p and not head_explicit_u:
                pg_blocks.append(block)
                current_mode = "pg"
            else:
                ambiguous_blocks.append(block)
        elif u:
            # "Bachelor" also appears in postgraduate eligibility (e.g. MBA entry rules).
            # Only an explicit undergraduate section label/program acronym can switch
            # the parser back from a PG section; generic bachelor references cannot.
            if current_mode == "pg" and not head_explicit_u:
                pg_blocks.append(block)
            else:
                ug_blocks.append(block)
                current_mode = "ug"
        elif p:
            pg_blocks.append(block)
            current_mode = "pg"
        else:
            if current_mode == "ug":
                ug_blocks.append(block)
            elif current_mode == "pg":
                pg_blocks.append(block)

    has_ambiguous_dates = any(find_dates_with_context(b) or _extract_gpa_requirements(b) for b in ambiguous_blocks)
    if ug_blocks and not has_ambiguous_dates:
        return {
            "ugPgScope": "mixed_ug_pg",
            "ugPgAmbiguous": False,
            "isUndergraduate": True,
            "isPostgraduateOnly": False,
            "ugText": "\n".join(ug_blocks).strip(),
        }

    # Mixed UG + PG where program dates/rules are entangled inside the same clause/block -> flag for review
    return {
        "ugPgScope": "mixed_ug_pg",
        "ugPgAmbiguous": True,
        "isUndergraduate": True,
        "isPostgraduateOnly": False,
        "ugText": norm,
    }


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
        r"\b(?:Unit[\s:-]*[A-F1-4]{1,2}|[A-F1-4]{1,2}[\s-]*Unit|Ka\s*Unit|Kha\s*Unit|Ga\s*Unit|Gha\s*Unit|Cha\s*Unit|IBA(?:-[A-Z]+)?)\b|"
        r"(?:[এবিগঘচকখসিডিই]|সি-?১)\s*ইউনিট|আইবিএ(?:-জেইউ)?",
        norm,
        re.I,
    ):
        val = re.sub(r"\s+", " ", m.group(0)).strip()
        if val not in units:
            units.append(val)
    return units[:12]


def _extract_session_cycle(text: str) -> str | None:
    norm = normalize_for_extraction(text)
    m = re.search(
        r"(?:(Spring|Summer|Fall)\s+202[6-8])|"
        r"(?:(?:session|academic\s+year)\s*[:\-]?\s*(202[5-7]\s*[-–/]\s*(?:20)?2[6-8]))|"
        r"(?:শিক্ষাবর্ষ\s*[:\-]?\s*(202[5-7]\s*[-–/]\s*(?:20)?2[6-8]))|"
        r"\b(202[5-7]\s*[-–/]\s*(?:20)?2[6-8])\b",
        norm,
        re.I,
    )
    if not m:
        return None
    val = next((g for g in m.groups() if g), "").strip()
    if not val:
        return None
    # Normalize "2026–2027" -> "2026-27", "2026/27" -> "2026-27"
    m_yr = re.match(r"^(202[5-7])\s*[-–/]\s*(?:20)?(2[6-8])$", val)
    if m_yr:
        return f"{m_yr.group(1)}-{m_yr.group(2)}"
    return re.sub(r"\s+", " ", val)


def _detect_exam_status_and_type(text: str, is_range: bool) -> tuple[str, str]:
    norm = normalize_for_extraction(text)
    if STATUS_CANCELLED_RE.search(norm) and STATUS_CANCELLED_CONTEXT_RE.search(norm):
        status = "cancelled"
    elif STATUS_POSTPONED_RE.search(norm):
        status = "postponed"
    elif STATUS_RESCHEDULED_RE.search(norm):
        status = "rescheduled"
    elif STATUS_TENTATIVE_RE.search(norm):
        status = "tentative"
    elif STATUS_CONFIRMED_RE.search(norm):
        status = "confirmed"
    else:
        status = "tentative" if is_range else "confirmed"

    if TYPE_PRELIMINARY_RE.search(norm):
        dtype = "preliminary"
    elif TYPE_FINAL_RE.search(norm):
        dtype = "final"
    elif TYPE_WRITTEN_RE.search(norm):
        dtype = "written"
    elif TYPE_MCQ_RE.search(norm):
        dtype = "mcq"
    elif is_range:
        dtype = "range"
    else:
        dtype = "exact"

    return status, dtype


def _gemini_refine(
    text: str,
    university_name: str,
    *,
    breaker: Any = None,
    http_json_fn: Any = None,
) -> dict[str, Any] | None:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or len(text) < 80:
        return None
    from .gemini_reviewer import (
        GeminiQuotaBreaker,
        _default_http_json,
        call_gemini_generate_json,
    )

    active_breaker = breaker if breaker is not None else GeminiQuotaBreaker(max_reviews=1)
    if not active_breaker.can_review_more():
        return None

    prompt = (
        f"Extract ONLY factual undergraduate admission details explicitly present in this circular for {university_name}. "
        "Return strict JSON with keys: cycle, applicationOpenDate, applicationDeadline, admitCardDate, examDate, "
        "examTime, examShift, examLocation, applicationFee, units (array), eligibilityCriteria, subjectEligibility, "
        "marksDistribution, syllabus, applicationInstructions, requiredDocuments, specialConditions. "
        "For every text field, quote an exact contiguous excerpt from the source; do not paraphrase. "
        "For examDate, use only an explicit admission/test/examination date; never use shortlist, merit-list, result, admit-card, or application dates. "
        "For admitCardDate, use only an explicit admit-card availability or issue date. "
        "Use null for any missing field. Dates MUST be YYYY-MM-DD (or 'YYYY-MM-DD to YYYY-MM-DD' ONLY for explicit ranges). "
        "NEVER guess or invent values.\n\n"
        + text[:18000]
    )
    active_breaker.mark_review_attempt()
    parsed, _ = call_gemini_generate_json(
        parts=[{"text": prompt}],
        api_key=api_key,
        breaker=active_breaker,
        http_json_fn=http_json_fn or _default_http_json,
        preferred_model=DEFAULT_GEMINI_MODEL,
    )
    return parsed if isinstance(parsed, dict) else None


def _extract_fields_from_text_block(
    block_text: str,
    *,
    university_name: str,
    source_url: str,
    circular_pdf_url: str | None = None,
    document_title: str | None = None,
    page_number: int | None = None,
    ocr_method: str = "digital",
    ug_pg_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    norm = normalize_for_extraction(block_text)
    dates = find_dates_with_context(norm)
    ranges = find_date_ranges(norm)

    open_dates = _pick_labeled_dates(dates, SECTION_LABEL_OPEN_RE)
    deadline_dates = _pick_labeled_dates(dates, SECTION_LABEL_DEADLINE_RE)
    app_ranges = _pick_labeled_items(
        ranges,
        re.compile(r"(?:online\s+)?application|apply\s+(?:from|online)|আবেদন(?:\s*গ্রহণ|\s*চলবে)?", re.I),
        exclude_re=SECTION_LABEL_EXAM_RE,
        value_key="rangeStr",
    )
    admit_ranges = _pick_labeled_items(ranges, SECTION_LABEL_ADMIT_RE, exclude_re=SECTION_LABEL_EXCL_ADMIT_RE, value_key="rangeStr")
    admit_dates = _pick_labeled_dates(dates, SECTION_LABEL_ADMIT_RE, exclude_re=SECTION_LABEL_EXCL_ADMIT_RE)
    pub_dates = _pick_labeled_dates(dates, PUBLICATION_DATE_RE)

    app_open_val = open_dates[0] if open_dates else (app_ranges[0]["startDate"] if app_ranges else None)
    app_deadline_val = deadline_dates[-1] if deadline_dates else (app_ranges[0]["endDate"] if app_ranges else None)

    exam_ranges = _pick_labeled_items(ranges, SECTION_LABEL_EXAM_RE, exclude_re=SECTION_LABEL_EXCL_EXAM_RE, value_key="rangeStr")
    exam_dates = _pick_labeled_dates(dates, SECTION_LABEL_EXAM_RE, exclude_re=SECTION_LABEL_EXCL_EXAM_RE)

    # Filter out single dates that sit strictly inside an already matched exam range
    exam_date_val: str | None = None
    exam_start: str | None = None
    exam_end: str | None = None
    is_range = False

    if exam_ranges:
        first_range = exam_ranges[0]
        exam_start = first_range["startDate"]
        exam_end = first_range["endDate"]
        exam_date_val = first_range["rangeStr"]
        is_range = True
    elif exam_dates:
        exam_date_val = exam_dates[0]
        exam_start = exam_dates[0]
        exam_end = exam_dates[0]
        is_range = False
    elif ranges:
        # Check if there is an unlabeled exam range after deadline/open
        non_app_ranges = [
            r
            for r in ranges
            if not SECTION_LABEL_OPEN_RE.search(r["context"])
            and not SECTION_LABEL_DEADLINE_RE.search(r["context"])
            and not SECTION_LABEL_ADMIT_RE.search(r["context"])
        ]
        if non_app_ranges and SECTION_LABEL_EXAM_RE.search(norm):
            r0 = non_app_ranges[0]
            exam_start = r0["startDate"]
            exam_end = r0["endDate"]
            exam_date_val = r0["rangeStr"]
            is_range = True

    exam_status, exam_type = _detect_exam_status_and_type(norm, is_range)
    if exam_status in ("postponed", "cancelled") and not exam_date_val and dates:
        # Preserve notice dates gracefully while marking cancelled/postponed status
        pass

    admit_card_val: str | None = None
    if admit_ranges:
        admit_card_val = admit_ranges[0]["rangeStr"]
    elif admit_dates:
        admit_card_val = admit_dates[0]

    exam_times = _pick_labeled_times(norm)
    exam_time = exam_times[0] if exam_times else None

    shift_match = SHIFT_RE.search(norm)
    exam_shift = shift_match.group(0).strip() if shift_match else None

    location_match = re.search(
        r"(?:exam\s*(?:center|centre|venue|location)|পরীক্ষার\s*(?:কেন্দ্র|স্থান))\s*[:\-]?\s*([^\n।.]{4,90})",
        norm,
        re.I,
    )
    exam_location = location_match.group(1).strip() if location_match else None

    gpa_req = _extract_gpa_requirements(norm)
    req_by_group = extract_requirements_by_group(norm)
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

    ug = ug_pg_info or classify_ug_pg_scope(norm)

    return {
        "universityName": university_name,
        "cycle": _extract_session_cycle(norm),
        "applicationOpenDate": app_open_val,
        "applicationDeadline": app_deadline_val,
        "admitCardDate": admit_card_val,
        "examDate": exam_date_val,
        "examDateStart": exam_start,
        "examDateEnd": exam_end,
        "examDateStatus": exam_status,
        "examDateType": exam_type,
        "examTime": exam_time,
        "examShift": exam_shift,
        "examLocation": exam_location,
        "publicationDate": pub_dates[0] if pub_dates else None,
        "documentTitle": document_title,
        "evidencePageNumber": page_number,
        "ocrMethod": ocr_method,
        "applicationFee": _extract_application_fee(norm),
        "units": _extract_units(norm),
        "eligibilityCriteria": eligibility,
        "gpaRequirements": gpa_req,
        "requirementsByGroup": req_by_group,
        "subjectEligibility": subject_elig,
        "marksDistribution": marks_dist,
        "syllabus": syllabus,
        "applicationInstructions": app_instructions,
        "requiredDocuments": required_docs,
        "specialConditions": special_cond,
        "circularPdfUrl": circular_pdf_url or (source_url if source_url.lower().endswith(".pdf") else None),
        "sourceUrl": source_url,
        "isUndergraduate": bool(ug.get("isUndergraduate")),
        "isPostgraduateOnly": bool(ug.get("isPostgraduateOnly")),
        "ugPgScope": ug.get("ugPgScope"),
        "ugPgAmbiguous": bool(ug.get("ugPgAmbiguous")),
        "detectedDateCount": len(dates),
    }


def _segment_unit_sections(
    text: str,
    uni_slug: str,
) -> tuple[list[tuple[CanonicalUnitSpec, str]], list[str]]:
    """
    Segment structured table rows or unit-headed sections into per-unit text blocks.
    Returns ([(CanonicalUnitSpec, section_text), ...], ambiguous_segments).
    Each unit receives ONLY its own lines/table rows — zero cross-unit leakage.
    """
    specs = get_university_unit_specs(uni_slug)
    norm_lines = [normalize_for_extraction(line) for line in str(text or "").splitlines()]
    lines = [ln for ln in norm_lines if ln]

    unit_buckets: dict[str, list[str]] = {}
    spec_by_key: dict[str, CanonicalUnitSpec] = {s.canonical_key: s for s in specs}
    ambiguous: list[str] = []
    shared_lines: list[str] = []

    def _find_specs_in_text(segment: str) -> list[CanonicalUnitSpec]:
        if specs:
            found: list[CanonicalUnitSpec] = []
            for spec in specs:
                # Match explicit unit tokens carefully on alias boundaries
                for alias in sorted(spec.aliases, key=len, reverse=True):
                    if re.search(rf"(?<![a-z0-9]){re.escape(alias)}(?![a-z0-9])", segment, re.I):
                        found.append(spec)
                        break
            return found
        spec = resolve_canonical_unit(uni_slug, segment)
        return [spec] if spec else []

    current_key: str | None = None
    for line in lines:
        # Pipe / tab / comma table row or heading line
        parts = [p.strip() for p in re.split(r"\s*\|\s*|\t+", line) if p.strip()]
        head_token = parts[0] if len(parts) > 1 else line[:70]
        matched_in_head = _find_specs_in_text(head_token)

        if len(matched_in_head) == 1:
            spec = matched_in_head[0]
            spec_by_key[spec.canonical_key] = spec
            current_key = spec.canonical_key
            unit_buckets.setdefault(current_key, []).append(line)
            continue

        if len(matched_in_head) > 1:
            # A header listing multiple units applies globally or is ambiguous if it carries a specific date
            if find_dates_with_context(line):
                ambiguous.append(line)
                current_key = None
            else:
                shared_lines.append(line)
            continue

        # Did a unit name appear anywhere in this line?
        matched_line = _find_specs_in_text(line)
        if len(matched_line) == 1:
            spec = matched_line[0]
            spec_by_key[spec.canonical_key] = spec
            current_key = spec.canonical_key
            unit_buckets.setdefault(current_key, []).append(line)
        elif len(matched_line) > 1:
            if find_dates_with_context(line):
                ambiguous.append(line)
            else:
                shared_lines.append(line)
        else:
            if current_key:
                unit_buckets.setdefault(current_key, []).append(line)
            else:
                shared_lines.append(line)

    # Extract only safe global context from shared lines (cycle, shared application window, institution notice header)
    shared_safe: list[str] = []
    for sl in shared_lines:
        if (
            re.search(r"session|শিক্ষাবর্ষ|application\s*(?:open|start|deadline|last\s*date)|আবেদন\s*(?:শুরু|শেষ)|admit\s*card|প্রবেশপত্র|published|undergraduate|স্নাতক", sl, re.I)
            and not SECTION_LABEL_EXAM_RE.search(sl)
        ):
            shared_safe.append(sl)
        elif (
            re.search(r"(?:all|every|each)\s+units?|for\s+all\s+units|সকল\s*ইউনিট|প্রত্যেক\s*ইউনিট", sl, re.I)
            and re.search(r"application|আবেদন|admit\s*card|প্রবেশপত্র", sl, re.I)
            and not SECTION_LABEL_EXAM_RE.search(sl)
        ):
            shared_safe.append(sl)
    shared_prefix = "\n".join(shared_safe)

    segments: list[tuple[CanonicalUnitSpec, str]] = []
    for key, bucket_lines in unit_buckets.items():
        combined = "\n".join(bucket_lines)
        if shared_prefix:
            combined = f"{shared_prefix}\n{combined}"
        segments.append((spec_by_key[key], combined))

    return segments, ambiguous


def extract_circular_unit_payloads(
    text: str,
    *,
    uni_slug: str,
    university_name: str,
    source_url: str,
    circular_pdf_url: str | None = None,
    document_title: str | None = None,
    page_number: int | None = None,
    ocr_method: str = "digital",
    use_gemini_refinement: bool = False,
    breaker: Any = None,
) -> dict[str, Any]:
    """
    Extract strictly unit-isolated payloads when a circular targets one or more identifiable units.
    Prevents unit A dates/requirements from bleeding into unit B, and flags unassigned/ambiguous unit rows.
    """
    ug_pg = classify_ug_pg_scope(text)
    analysis_text = ug_pg["ugText"] if (ug_pg["ugPgScope"] == "mixed_ug_pg" and not ug_pg["ugPgAmbiguous"]) else text

    doc_summary = _extract_fields_from_text_block(
        analysis_text,
        university_name=university_name,
        source_url=source_url,
        circular_pdf_url=circular_pdf_url,
        document_title=document_title,
        page_number=page_number,
        ocr_method=ocr_method,
        ug_pg_info=ug_pg,
    )

    segments, ambiguous_segments = _segment_unit_sections(analysis_text, uni_slug)
    unit_payloads: list[dict[str, Any]] = []

    if segments:
        doc_cycle = doc_summary.get("cycle")
        doc_open = doc_summary.get("applicationOpenDate")
        doc_deadline = doc_summary.get("applicationDeadline")
        doc_admit = doc_summary.get("admitCardDate")
        doc_pub = doc_summary.get("publicationDate")

        for spec, unit_text in segments:
            item = _extract_fields_from_text_block(
                unit_text,
                university_name=spec.university_name_override or university_name,
                source_url=source_url,
                circular_pdf_url=circular_pdf_url,
                document_title=document_title,
                page_number=page_number,
                ocr_method=ocr_method,
                ug_pg_info=ug_pg,
            )
            item["canonicalUnitKey"] = spec.canonical_key
            item["canonicalUnitLabel"] = spec.unit_label
            item["units"] = [spec.unit_label]
            if spec.short_name_override:
                item["universityShortNameOverride"] = spec.short_name_override
            if not item.get("cycle") and doc_cycle:
                item["cycle"] = doc_cycle
            # Unit records never inherit unscoped application/admit-card dates.
            if not item.get("publicationDate") and doc_pub:
                item["publicationDate"] = doc_pub
            # Preserve exact UG eligibility scope from isolated document when unit block itself omits UG keyword
            if ug_pg["isUndergraduate"]:
                item["isUndergraduate"] = True
                item["isPostgraduateOnly"] = False
            unit_payloads.append(item)
    else:
        # Try resolving single overall document unit if univ is multi-unit, else pass single unassigned payload
        single_spec = resolve_canonical_unit(uni_slug, " ".join(doc_summary.get("units") or []))
        if single_spec:
            doc_summary["canonicalUnitKey"] = single_spec.canonical_key
            doc_summary["canonicalUnitLabel"] = single_spec.unit_label
        unit_payloads.append(doc_summary)

    needs_refinement = (
        len(unit_payloads) == 1
        and bool(ug_pg.get("isUndergraduate"))
        and not bool(ug_pg.get("ugPgAmbiguous"))
        and not bool(unit_payloads[0].get("eligibilityCriteria"))
        and len(analysis_text) >= 500
    )
    if use_gemini_refinement and os.environ.get("GEMINI_API_KEY", "").strip() and needs_refinement:
        _apply_gemini_safe_fill(unit_payloads[0], analysis_text, university_name, breaker=breaker)

    return {
        "document": doc_summary,
        "unitPayloads": unit_payloads,
        "ambiguousSegments": ambiguous_segments,
        "hasMultipleUnits": len(unit_payloads) > 1 or bool(get_university_unit_specs(uni_slug)),
        "ugPgScope": ug_pg["ugPgScope"],
        "ugPgAmbiguous": ug_pg["ugPgAmbiguous"],
    }


def _apply_gemini_safe_fill(
    extracted: dict[str, Any],
    norm_text: str,
    university_name: str,
    *,
    breaker: Any = None,
) -> None:
    gem = _gemini_refine(norm_text, university_name, breaker=breaker)
    if not gem:
        return
    dates = find_dates_with_context(norm_text)
    # A date's presence in the source is not enough to establish its meaning.
    # Gemini previously promoted shortlist/publication dates to admit-card dates.
    # Only accept a model date when deterministic extraction independently finds
    # that exact date under the matching field label.
    labeled_dates = {
        "applicationOpenDate": set(_pick_labeled_dates(dates, SECTION_LABEL_OPEN_RE)),
        "applicationDeadline": set(_pick_labeled_dates(dates, SECTION_LABEL_DEADLINE_RE)),
        "admitCardDate": set(_pick_labeled_dates(dates, SECTION_LABEL_ADMIT_RE, exclude_re=SECTION_LABEL_EXCL_ADMIT_RE)),
        "examDate": set(_pick_labeled_dates(dates, SECTION_LABEL_EXAM_RE, exclude_re=SECTION_LABEL_EXCL_EXAM_RE)),
    }
    for date_key, allowed_dates in labeled_dates.items():
        cand = gem.get(date_key)
        if not extracted.get(date_key) and isinstance(cand, str) and cand in allowed_dates:
            extracted[date_key] = cand
    source_norm = re.sub(r"\s+", " ", normalize_for_extraction(norm_text)).casefold()
    for str_key in (
        "cycle",
        "examShift",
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
            candidate_norm = re.sub(r"\s+", " ", normalize_for_extraction(cand)).casefold()
            # Never let Gemini introduce a requirement or detail absent from the official source.
            if candidate_norm and candidate_norm in source_norm:
                extracted[str_key] = cand.strip()[:420]
    if not extracted.get("units") and isinstance(gem.get("units"), list):
        verified_units = []
        for unit in gem["units"]:
            candidate_norm = re.sub(r"\s+", " ", normalize_for_extraction(str(unit))).casefold()
            if candidate_norm and candidate_norm in source_norm:
                verified_units.append(str(unit).strip())
        extracted["units"] = verified_units[:10]


def extract_circular_fields(
    text: str,
    *,
    university_name: str,
    source_url: str,
    circular_pdf_url: str | None = None,
    use_gemini_refinement: bool = True,
    uni_slug: str = "",
    breaker: Any = None,
) -> dict[str, Any]:
    """Extract structured undergraduate admission fields from HTML or PDF/OCR text."""
    ug_pg = classify_ug_pg_scope(text)
    analysis_text = ug_pg["ugText"] if (ug_pg["ugPgScope"] == "mixed_ug_pg" and not ug_pg["ugPgAmbiguous"]) else text
    extracted = _extract_fields_from_text_block(
        analysis_text,
        university_name=university_name,
        source_url=source_url,
        circular_pdf_url=circular_pdf_url,
        ug_pg_info=ug_pg,
    )
    if uni_slug:
        bundle = extract_circular_unit_payloads(
            text,
            uni_slug=uni_slug,
            university_name=university_name,
            source_url=source_url,
            circular_pdf_url=circular_pdf_url,
            use_gemini_refinement=False,
        )
        extracted["unitPayloads"] = bundle["unitPayloads"]
        extracted["ambiguousSegments"] = bundle["ambiguousSegments"]

    if use_gemini_refinement and os.environ.get("GEMINI_API_KEY", "").strip():
        _apply_gemini_safe_fill(extracted, normalize_for_extraction(analysis_text), university_name, breaker=breaker)

    return extracted
