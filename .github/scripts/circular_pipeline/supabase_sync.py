from __future__ import annotations

import hashlib
import json
import os
import re
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None  # type: ignore


def get_supabase_credentials() -> tuple[str, str]:
    url = (os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or "").strip().rstrip("/")
    key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_SECRET_KEY")
        or os.environ.get("SUPABASE_SECRET")
        or ""
    ).strip()
    return url, key


def _postgrest_upsert(
    base_url: str,
    service_key: str,
    table: str,
    rows: list[dict[str, Any]],
    on_conflict: str,
    timeout: int = 20,
) -> tuple[bool, str | None]:
    if not rows:
        return True, None
    endpoint = f"{base_url}/rest/v1/{table}?on_conflict={on_conflict}"
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates,return=minimal",
    }
    body = json.dumps(rows, ensure_ascii=False).encode("utf-8")
    try:
        if requests is not None:
            resp = requests.post(endpoint, headers=headers, data=body, timeout=timeout)
            if not resp.ok:
                return False, f"Supabase {table} HTTP {resp.status_code}: {resp.text[:240]}"
            return True, None
        req = Request(endpoint, data=body, headers=headers, method="POST")
        with urlopen(req, timeout=timeout) as resp:
            if getattr(resp, "status", 200) >= 400:
                return False, f"Supabase {table} HTTP {resp.status}"
            return True, None
    except HTTPError as err:
        return False, f"Supabase {table} HTTP {err.code}"
    except (URLError, Exception) as exc:
        return False, f"Supabase {table} error: {exc}"


def build_university_rows(universities: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "slug": u["slug"],
            "name": u["name"],
            "short_name": u["shortName"],
            "institution_type": u.get("institutionType") or "Public",
            "conducts_admission_test": bool(u.get("conductsAdmissionTest", True)),
            "exclusion_reason": u.get("exclusionReason"),
            "website_url": u.get("websiteUrl"),
            "admission_portal_url": u.get("admissionPortalUrl"),
            "notice_board_urls": u.get("noticeBoardUrls") or [],
            "allowed_domains": u.get("allowedDomains") or [],
            "discovery_source": u.get("discoverySource") or "seed",
            "verification_status": u.get("verificationStatus") or "verified",
            "monitoring_enabled": bool(u.get("monitoringEnabled", True)),
            "logo_filename": u.get("logoFilename"),
            "last_scanned_at": u.get("lastScannedAt"),
            "last_success_at": u.get("lastSuccessAt"),
            "last_status": u.get("lastStatus") or "pending",
            "last_error": u.get("lastError"),
            "consecutive_failures": int(u.get("consecutiveFailures") or 0),
        }
        for u in universities
        if u.get("slug")
    ]


def build_admission_record_rows(
    exams: list[dict[str, Any]],
    universities: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    registry = universities or []

    def _norm(value: Any) -> str:
        return re.sub(r"[^a-z0-9]+", " ", str(value or "").lower()).strip()

    def _university_slug(exam: dict[str, Any]) -> str | None:
        explicit = str(exam.get("universitySlug") or "").strip().lower()
        if explicit:
            return explicit
        short = _norm(exam.get("universityShortName"))
        name = _norm(exam.get("universityName"))
        for university in registry:
            slug = str(university.get("slug") or "").strip().lower()
            if not slug:
                continue
            if short and short == _norm(university.get("shortName")):
                return slug
            registry_name = _norm(university.get("name"))
            if name and registry_name and (
                name == registry_name
                or registry_name in name
                or name in registry_name
            ):
                return slug
        # Separate institute boxes retain the parent university relation.
        if "jahangirnagar" in name or short == "iba ju":
            return "ju"
        if "rajshahi university" in name or short == "ru iba":
            return "ru"
        return None

    for e in exams:
        if not e.get("id"):
            continue
        rows.append(
            {
                "id": str(e["id"]),
                "university_slug": _university_slug(e),
                "university_name": str(e.get("universityName") or ""),
                "university_short_name": str(e.get("universityShortName") or ""),
                "unit": str(e.get("unit") or ""),
                "canonical_unit_key": e.get("canonicalUnitKey"),
                "cycle": str(e.get("cycle") or ""),
                "admission_type": str(e.get("admissionType") or "Public"),
                "application_open_date": e.get("applicationOpenDate"),
                "application_deadline": e.get("applicationDeadline"),
                "admit_card_date": e.get("admitCardDate"),
                "exam_date": e.get("examDate"),
                "exam_date_start": e.get("examDateStart"),
                "exam_date_end": e.get("examDateEnd"),
                "exam_date_status": e.get("examDateStatus"),
                "exam_date_type": e.get("examDateType"),
                "exam_time": e.get("examTime"),
                "exam_shift": e.get("examShift"),
                "exam_location": e.get("examLocation"),
                "official_url": str(e.get("officialUrl") or ""),
                "circular_pdf_url": e.get("circularPdfUrl"),
                "application_fee": e.get("applicationFee"),
                "status": e.get("status"),
                "notes": e.get("notes"),
                "date_changed": bool(e.get("dateChanged", False)),
                "previous_exam_date": e.get("previousExamDate"),
                "requirements": e.get("requirements"),
                "previous_requirements": e.get("previousRequirements"),
                "requirements_changed": bool(e.get("requirementsChanged", False)),
                "requirements_status": e.get("requirementsStatus"),
                "requirements_source": e.get("requirementsSource"),
                "requirements_by_group": e.get("requirementsByGroup") or {},
                "gpa_requirements": e.get("gpaRequirements") or {},
                "subject_eligibility": e.get("subjectEligibility"),
                "marks_distribution": e.get("marksDistribution"),
                "syllabus": e.get("syllabus"),
                "application_instructions": e.get("applicationInstructions"),
                "required_documents": e.get("requiredDocuments"),
                "special_conditions": e.get("specialConditions"),
                "document_title": e.get("documentTitle"),
                "publication_date": e.get("publicationDate"),
                "evidence_page_number": e.get("evidencePageNumber"),
                "ocr_method": e.get("ocrMethod"),
                "field_provenance": e.get("fieldProvenance") or {},
                "manual_overrides": e.get("manualOverrides") or {},
                "confidence_score": e.get("confidenceScore"),
                "source_document_hash": e.get("sourceDocumentHash"),
                "revision_number": int(e.get("revisionNumber") or 1),
                "revision_history": e.get("revisionHistory") or [],
                "is_published": True,
                "last_verified_at": e.get("lastVerifiedAt"),
            }
        )
    return rows


def build_notice_rows(notices: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for n in notices:
        url = str(n.get("url") or n.get("sourceUrl") or "")
        title = str(n.get("title") or "")
        uni = str(n.get("university") or "")
        dt = str(n.get("date") or "")
        nid = hashlib.sha1(f"{uni}|{title}|{dt}|{url}".encode("utf-8")).hexdigest()[:24]
        if nid in seen or not url or not title:
            continue
        seen.add(nid)
        rows.append(
            {
                "id": nid,
                "university": uni,
                "title": title,
                "notice_date": dt or None,
                "url": url,
                "source": n.get("source"),
                "source_url": n.get("sourceUrl"),
                "notice_board_url": n.get("noticeBoardUrl"),
                "summary": n.get("summary"),
                "important": bool(n.get("important", False)),
                "notify": bool(n.get("notify", True)),
                "generated_by": n.get("generatedBy"),
                "content_hash": n.get("contentHash"),
                "is_published": True,
            }
        )
    return rows


def sync_all_to_supabase(
    *,
    universities: list[dict[str, Any]],
    circular_docs: list[dict[str, Any]],
    exams: list[dict[str, Any]],
    notices: list[dict[str, Any]],
    run_record: dict[str, Any],
) -> dict[str, Any]:
    """Upsert registry, circular audit records, admission boxes, notices, and run telemetry into Supabase."""
    url, key = get_supabase_credentials()
    if not url or not key:
        return {"synced": False, "reason": "skipped-no-credentials", "errors": []}

    errors: list[str] = []
    steps = [
        ("monitored_universities", build_university_rows(universities), "slug"),
        ("circular_documents", circular_docs, "university_slug,source_url,content_hash"),
        ("admission_records", build_admission_record_rows(exams, universities), "id"),
        ("admission_notices", build_notice_rows(notices), "id"),
        ("monitoring_runs", [run_record], "run_key"),
    ]
    for table, payload, conflict in steps:
        if not payload:
            continue
        # Chunk large tables safely in batches of 50
        for i in range(0, len(payload), 50):
            ok, err = _postgrest_upsert(url, key, table, payload[i : i + 50], conflict)
            if not ok and err:
                errors.append(err)

    return {"synced": len(errors) == 0, "reason": "ok" if not errors else "partial-errors", "errors": errors}


def trigger_vercel_deploy_hook() -> dict[str, Any]:
    hook = os.environ.get("VERCEL_DEPLOY_HOOK_URL", "").strip()
    if not hook or not hook.startswith("https://"):
        return {"triggered": False, "reason": "not-configured"}
    try:
        if requests is not None:
            resp = requests.post(hook, timeout=15)
            return {"triggered": resp.ok, "statusCode": resp.status_code}
        req = Request(hook, data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
        with urlopen(req, timeout=15) as resp:
            return {"triggered": True, "statusCode": getattr(resp, "status", 200)}
    except Exception as exc:
        return {"triggered": False, "reason": str(exc)}
