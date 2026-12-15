from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from urllib.parse import urlparse

MIN_AUTO_PUBLISH_CONFIDENCE = 0.70

NOISE_RE = re.compile(
    r"skip to (?:main )?content|edusoft consultants|home\s+faq|how\s+to\s+apply\s+mphil/phd",
    re.I,
)


@dataclass
class ValidationOutcome:
    valid: bool
    status: str  # "published" | "needs_review" | "rejected"
    confidence_score: float
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _parse_iso(value: str | None) -> date | None:
    if not value or value in ("Not published yet", "Better check Yourself"):
        return None
    m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?$", str(value).strip())
    if not m:
        raise ValueError(f"Unrecognized date format: {value}")
    dt = date.fromisoformat(m.group(1))
    if not (2025 <= dt.year <= 2028):
        raise ValueError(f"Year out of valid admission window (2025-2028): {value}")
    if m.group(2):
        dt2 = date.fromisoformat(m.group(2))
        if not (2025 <= dt2.year <= 2028) or dt > dt2:
            raise ValueError(f"Invalid date range: {value}")
    return dt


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


def validate_extracted_circular(
    extracted: dict[str, Any],
    *,
    registry_entry: dict[str, Any],
    is_scanned_pdf: bool = False,
    ocr_method: str = "digital",
    min_confidence: float = MIN_AUTO_PUBLISH_CONFIDENCE,
) -> ValidationOutcome:
    """Enforce domain auth, anti-fabrication, GPA/fee/date sanity, and confidence threshold before publishing."""
    errors: list[str] = []
    warnings: list[str] = []

    source_url = str(extracted.get("sourceUrl") or "")
    allowed = list(registry_entry.get("allowedDomains") or [])

    if not is_official_domain(source_url, allowed):
        errors.append(f"Source URL domain is not in university's official allowlist: {source_url}")

    pdf_url = extracted.get("circularPdfUrl")
    if pdf_url and not is_official_domain(str(pdf_url), allowed):
        errors.append(f"Circular PDF URL is outside official allowlist: {pdf_url}")

    if extracted.get("isPostgraduateOnly"):
        errors.append("Circular appears to be postgraduate-only (MSc/MBA/MPhil/PhD), skipping undergraduate feed.")

    for field_name in ("eligibilityCriteria", "marksDistribution", "applicationInstructions"):
        val = str(extracted.get(field_name) or "")
        if val and NOISE_RE.search(val):
            errors.append(f"Navigation or contaminated text detected in {field_name}.")

    parsed_dates: dict[str, date | None] = {}
    for dkey in ("applicationOpenDate", "applicationDeadline", "examDate"):
        try:
            parsed_dates[dkey] = _parse_iso(extracted.get(dkey))
        except ValueError as exc:
            errors.append(f"Invalid {dkey}: {exc}")
            parsed_dates[dkey] = None

    open_dt = parsed_dates["applicationOpenDate"]
    dead_dt = parsed_dates["applicationDeadline"]
    exam_dt = parsed_dates["examDate"]

    if open_dt and dead_dt and open_dt > dead_dt:
        errors.append(f"Chronology invalid: applicationOpenDate ({open_dt}) > applicationDeadline ({dead_dt}).")
    if dead_dt and exam_dt and dead_dt > exam_dt:
        errors.append(f"Chronology invalid: applicationDeadline ({dead_dt}) > examDate ({exam_dt}).")
    if open_dt and exam_dt and open_dt > exam_dt:
        errors.append(f"Chronology invalid: applicationOpenDate ({open_dt}) > examDate ({exam_dt}).")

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
    if exam_dt or dead_dt or open_dt:
        score += 0.25
    if extracted.get("eligibilityCriteria") or gpa:
        score += 0.15
    if extracted.get("applicationFee") or extracted.get("marksDistribution") or extracted.get("units"):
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
        )

    if score < min_confidence:
        warnings.append(f"Confidence {score:.2f} below auto-publish threshold {min_confidence:.2f}; held for review.")
        return ValidationOutcome(
            valid=False,
            status="needs_review",
            confidence_score=score,
            errors=[],
            warnings=warnings,
        )

    return ValidationOutcome(
        valid=True,
        status="published",
        confidence_score=score,
        errors=[],
        warnings=warnings,
    )
