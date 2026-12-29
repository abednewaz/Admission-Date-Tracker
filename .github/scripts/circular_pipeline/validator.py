from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from urllib.parse import urlparse

from .pdf_ocr import is_bijoy_ansi_mojibake
from .unit_registry import get_university_unit_specs, resolve_canonical_unit

MIN_AUTO_PUBLISH_CONFIDENCE = 0.70

NOISE_RE = re.compile(
    r"skip to (?:main )?content|edusoft consultants|home\s+faq|how\s+to\s+apply\s+mphil/phd|"
    r"select\s+pass\s+year|days\s+hours\s+minutes\s+seconds|^seconds\s+eligibility|"
    r"apply\s+now\s+login|login\s+home\s+circular|something\s+went\s+wrong|official\s+web\s+site\s*-|"
    r"dealing\s+(?:the\s+)?unfair\s+means|new\s+bus\s+schedule|\bread\s+more\s+\d{2}\s+[a-z]{3}\s+20\d{2}\b|"
    r"enter\s+your\s+hsc\s+and\s+ssc\s+information\s+correctly\.\s*check\s+info\s+cancel",
    re.I,
)
FOREIGN_ONLY_RE = re.compile(
    r"admission\s+for\s+foreign\s+students\s+is\s+conducted\s+directly|"
    r"international\s+affairs\s+office.*(?:visa\s+processing|passport\s+copy)",
    re.I,
)
NON_CIRCULAR_URL_RE = re.compile(
    r"(?:academic[-_/ ]regulations?|ordinance|user[-_/ ]manual|flow[-_/ ]chart|"
    r"leave[-_/ ]policy|research[-_/ ]policy|sustainability|/uploads/202[0-4]/)",
    re.I,
)



REQUIREMENT_PLACEHOLDER_RE = re.compile(
    r"check (?:the )?official|please check|not available|not yet published|"
    r"not verified|could not be reliably verified|do not use last year|"
    r"exact .* eligibility|detailed .* eligibility .* (?:not|unavailable)",
    re.I,
)
REQUIREMENT_THRESHOLD_RE = re.compile(
    r"(?:gpa|cgpa|grade|marks|minimum|at least|not less than|must have|"
    r"required subjects?|science group|business group|humanities group|"
    r"passed in|passing year|second[- ]time|only applicants)"
    r"[^.\n]{0,70}(?:[0-9]|[A-D][+-]?)",
    re.I,
)


def _has_substantive_undergraduate_requirements(extracted: dict[str, Any]) -> bool:
    """Accept only concrete undergraduate eligibility; reject explanatory placeholders."""
    criteria = re.sub(r"\s+", " ", str(extracted.get("eligibilityCriteria") or "")).strip()
    if len(criteria) < 35 or REQUIREMENT_PLACEHOLDER_RE.search(criteria):
        return False
    gpa = extracted.get("gpaRequirements") or {}
    has_gpa = any(gpa.get(key) is not None for key in ("sscMin", "hscMin", "combinedMin"))
    subject = str(extracted.get("subjectEligibility") or "").strip()
    has_subject_threshold = bool(
        subject
        and re.search(r"(?:minimum|at least|grade|marks|gpa|cgpa|[A-D][+-]?)", subject, re.I)
        and re.search(r"\d|[A-D][+-]?", subject, re.I)
    )
    return has_gpa or bool(REQUIREMENT_THRESHOLD_RE.search(criteria)) or has_subject_threshold


def _has_group_requirement_bleed(extracted: dict[str, Any]) -> bool:
    groups = extracted.get("requirementsByGroup")
    if not isinstance(groups, dict):
        return False
    texts = [
        re.sub(r"\s+", " ", str(value.get("text") or "")).strip().lower()
        for value in groups.values()
        if isinstance(value, dict) and value.get("status") == "verified" and value.get("text")
    ]
    if len(texts) < 2 or len(set(texts)) != 1:
        return False
    return not bool(
        re.search(
            r"\b(?:all|every|each)\s+(?:student\s+)?groups?\b|"
            r"\bfor all applicants\b|সকল\s*শিক্ষার্থী",
            texts[0],
            re.I,
        )
    )


@dataclass
class ValidationOutcome:
    valid: bool
    status: str  # "published" | "needs_review" | "rejected"
    confidence_score: float
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    review_reasons: list[str] = field(default_factory=list)


def _parse_iso(value: str | None) -> tuple[date, date] | None:
    if not value or value in ("Not published yet", "Better check Yourself"):
        return None
    m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?$", str(value).strip())
    if not m:
        raise ValueError(f"Unrecognized date format: {value}")
    dt1 = date.fromisoformat(m.group(1))
    if not (2025 <= dt1.year <= 2028):
        raise ValueError(f"Year out of valid admission window (2025-2028): {value}")
    dt2 = date.fromisoformat(m.group(2)) if m.group(2) else dt1
    if not (2025 <= dt2.year <= 2028) or dt1 > dt2:
        raise ValueError(f"Invalid date range: {value}")
    return dt1, dt2


def is_official_domain(url: str, allowed_domains: list[str]) -> bool:
    try:
        parsed = urlparse(str(url or ""))
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.netloc:
        return False
    host = parsed.netloc.lower()
    clean = host[4:] if host.startswith("www.") else host
    if not allowed_domains:
        return clean.endswith(".ac.bd") or clean.endswith(".edu.bd") or clean.endswith(".gov.bd")
    return any(clean == d.lower() or clean.endswith("." + d.lower()) for d in allowed_domains)




def _cycle_start_year(extracted: dict[str, Any]) -> int | None:
    """Return the academic-cycle start year, using explicit cycle first, then published dates."""
    cycle = str(extracted.get("cycle") or "").strip()
    range_match = re.search(r"\b(20\d{2})\s*[-–—/]\s*(?:20)?\d{2}\b", cycle)
    if range_match:
        return int(range_match.group(1))
    year_match = re.search(r"\b(20\d{2})\b", cycle)
    if year_match:
        return int(year_match.group(1))
    return None


def _cycle_date_floor_year(cycle_text: str, cycle_year: int) -> int:
    """Earliest valid date year for a cycle; Spring 2027 applications may open in late 2026."""
    has_explicit_academic_range = bool(re.search(r"\b20\d{2}\s*[-–—/]\s*(?:20)?\d{2}\b", cycle_text))
    has_season = bool(re.search(r"\b(?:spring|summer|fall|winter)\b", cycle_text, re.I))
    if has_season and not has_explicit_academic_range:
        return cycle_year - 1
    return cycle_year


def _current_academic_cycle_start_year(today: date | None = None) -> int:
    current = today or date.today()
    return current.year if current.month >= 7 else current.year - 1

def validate_extracted_circular(
    extracted: dict[str, Any],
    *,
    registry_entry: dict[str, Any],
    is_scanned_pdf: bool = False,
    ocr_method: str = "digital",
    min_confidence: float = MIN_AUTO_PUBLISH_CONFIDENCE,
    require_unit_key: bool = False,
) -> ValidationOutcome:
    """Enforce domain auth, UG/PG scope, explicit cycle & unit ownership, chronology, and confidence threshold."""
    errors: list[str] = []
    warnings: list[str] = []
    review_reasons: list[str] = []

    source_url = str(extracted.get("sourceUrl") or "")
    allowed = list(registry_entry.get("allowedDomains") or [])
    slug = str(registry_entry.get("slug") or "").strip().lower()

    if not is_official_domain(source_url, allowed):
        errors.append(f"Source URL domain is not in university's official allowlist: {source_url}")

    pdf_url = extracted.get("circularPdfUrl")
    if pdf_url and not is_official_domain(str(pdf_url), allowed):
        errors.append(f"Circular PDF URL is outside official allowlist: {pdf_url}")

    if extracted.get("isPostgraduateOnly") or extracted.get("ugPgScope") == "postgraduate_only":
        errors.append("Circular appears to be postgraduate-only (MSc/MBA/MPhil/PhD), skipping undergraduate feed.")

    if extracted.get("ugPgAmbiguous"):
        review_reasons.append("Mixed UG/PG page could not be cleanly separated; held for manual verification.")

    if not _has_substantive_undergraduate_requirements(extracted):
        review_reasons.append(
            "Detailed undergraduate eligibility is missing, generic, or lacks a verifiable threshold; box held until current-cycle official requirements are confirmed."
        )
    if _has_group_requirement_bleed(extracted):
        review_reasons.append(
            "Identical eligibility text was assigned to multiple student groups without explicit all-group evidence; group requirements held for review."
        )

    for field_name in ("eligibilityCriteria", "marksDistribution", "applicationInstructions"):
        val = str(extracted.get(field_name) or "")
        if val and NOISE_RE.search(val):
            errors.append(f"Navigation or contaminated text detected in {field_name}.")
        if val and is_bijoy_ansi_mojibake(val):
            errors.append(f"Garbled Bijoy-ANSI font encoding detected in {field_name}; OCR/Gemini transcription required.")
        if field_name == "eligibilityCriteria" and val and FOREIGN_ONLY_RE.search(val):
            errors.append("Foreign-student-only admission notice detected; excluded from domestic undergraduate eligibility.")

    for doc_url_candidate in (source_url, str(pdf_url or "")):
        if doc_url_candidate and NON_CIRCULAR_URL_RE.search(doc_url_candidate):
            errors.append(f"Non-circular or archived document URL excluded from auto-publishing: {doc_url_candidate}")

    cycle_year: int | None = None
    cycle_text = str(extracted.get("cycle") or "").strip()
    if not cycle_text:
        review_reasons.append("Admission session/cycle is unclear or missing; held to prevent cross-year overwrites.")
    else:
        cycle_year = _cycle_start_year(extracted)
        if cycle_year is None:
            review_reasons.append("Admission cycle year is missing; held to prevent stale or cross-year publication.")
        else:
            current_cycle_year = _current_academic_cycle_start_year()
            if cycle_year < current_cycle_year:
                errors.append(
                    f"Stale admission cycle {cycle_text}; current Bangladesh undergraduate cycle starts in {current_cycle_year}."
                )

    if require_unit_key and get_university_unit_specs(slug):
        key = extracted.get("canonicalUnitKey")
        if not key:
            # Try direct unambiguous resolution from units list
            units = extracted.get("units") or []
            resolved = resolve_canonical_unit(slug, units[0]) if len(units) == 1 else None
            if not resolved:
                review_reasons.append(
                    f"Unit ownership unclear or missing for multi-unit university ({registry_entry.get('shortName') or slug}); held for review."
                )

    parsed_dates: dict[str, tuple[date, date] | None] = {}
    for dkey in ("applicationOpenDate", "applicationDeadline", "admitCardDate", "examDate"):
        try:
            parsed_dates[dkey] = _parse_iso(extracted.get(dkey))
        except ValueError as exc:
            errors.append(f"Invalid {dkey}: {exc}")
            parsed_dates[dkey] = None

    if cycle_text and cycle_year is not None:
        minimum_date_year = _cycle_date_floor_year(cycle_text, cycle_year)
        for dkey, date_range in parsed_dates.items():
            if date_range and date_range[0].year < minimum_date_year:
                errors.append(
                    f"Stale {dkey} {date_range[0]} predates admission cycle {cycle_text} "
                    f"(minimum allowed year {minimum_date_year})."
                )

    # Validate explicit examDateStart / examDateEnd consistency
    start_raw = extracted.get("examDateStart")
    end_raw = extracted.get("examDateEnd")
    s_tuple = None
    e_tuple = None
    if start_raw:
        try:
            s_tuple = _parse_iso(start_raw)
        except ValueError as exc:
            errors.append(f"Invalid examDateStart: {exc}")
    if end_raw:
        try:
            e_tuple = _parse_iso(end_raw)
        except ValueError as exc:
            errors.append(f"Invalid examDateEnd: {exc}")
    if s_tuple and e_tuple and s_tuple[0] > e_tuple[1]:
        errors.append(f"Invalid exam date range: start ({start_raw}) > end ({end_raw}).")

    open_rng = parsed_dates["applicationOpenDate"]
    dead_rng = parsed_dates["applicationDeadline"]
    exam_rng = parsed_dates["examDate"]

    if exam_rng:
        if s_tuple and s_tuple[0] != exam_rng[0]:
            errors.append(
                f"Inconsistent examDateStart ({start_raw}) vs examDate ({extracted.get('examDate')})."
            )
        if e_tuple and e_tuple[1] != exam_rng[1]:
            errors.append(
                f"Inconsistent examDateEnd ({end_raw}) vs examDate ({extracted.get('examDate')})."
            )

    if open_rng and dead_rng and open_rng[0] > dead_rng[1]:
        errors.append(
            f"Chronology invalid: applicationOpenDate ({open_rng[0]}) > applicationDeadline ({dead_rng[1]})."
        )
    if dead_rng and exam_rng and dead_rng[0] > exam_rng[1]:
        errors.append(
            f"Chronology invalid: applicationDeadline ({dead_rng[0]}) > examDate ({exam_rng[1]})."
        )
    if open_rng and exam_rng and open_rng[0] > exam_rng[1]:
        errors.append(
            f"Chronology invalid: applicationOpenDate ({open_rng[0]}) > examDate ({exam_rng[1]})."
        )

    gpa = extracted.get("gpaRequirements") or {}
    for gkey in ("sscMin", "hscMin"):
        if gkey in gpa and gpa[gkey] is not None:
            val = float(gpa[gkey])
            if not (1.0 <= val <= 5.0):
                errors.append(f"GPA {gkey}={val} out of Bangladesh 5.00 scale.")
    if "combinedMin" in gpa and gpa["combinedMin"] is not None:
        cval = float(gpa["combinedMin"])
        if not (2.0 <= cval <= 10.0):
            errors.append(f"Combined GPA {cval} out of 10.00 scale.")

    # Compute transparent calibrated confidence score
    score = 0.0
    if is_official_domain(source_url, allowed):
        score += 0.30
    if extracted.get("isUndergraduate"):
        score += 0.15
    if exam_rng or dead_rng or open_rng:
        score += 0.25
    if extracted.get("eligibilityCriteria") or gpa:
        score += 0.15
    if (
        extracted.get("applicationFee")
        or extracted.get("marksDistribution")
        or extracted.get("units")
        or extracted.get("canonicalUnitKey")
    ):
        score += 0.15
    if is_scanned_pdf and ocr_method == "tesseract":
        score -= 0.05
        warnings.append("Extracted from scanned PDF via Tesseract OCR.")

    score = round(max(0.0, min(1.0, score)), 3)

    if errors:
        return ValidationOutcome(
            valid=False,
            status="rejected",
            confidence_score=score,
            errors=errors,
            warnings=warnings,
            review_reasons=review_reasons,
        )

    if review_reasons:
        return ValidationOutcome(
            valid=False,
            status="needs_review",
            confidence_score=score,
            errors=[],
            warnings=warnings + review_reasons,
            review_reasons=review_reasons,
        )

    if score < min_confidence:
        msg = f"Confidence {score:.2f} below auto-publish threshold {min_confidence:.2f}; held for review."
        warnings.append(msg)
        return ValidationOutcome(
            valid=False,
            status="needs_review",
            confidence_score=score,
            errors=[],
            warnings=warnings,
            review_reasons=[msg],
        )

    return ValidationOutcome(
        valid=True,
        status="published",
        confidence_score=score,
        errors=[],
        warnings=warnings,
        review_reasons=[],
    )
