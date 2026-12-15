from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
DATA_FILE = Path("data.js")
NOTICES_FILE = Path("notices.js")
STATE_FILE = Path("monitoring-state.json")
STATUS_FILE = Path("monitoring-status.json")


def load_data_exams(path: Path = DATA_FILE) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    text = path.read_text(encoding="utf-8")
    m = re.search(r"window\.ADMISSION_EXAMS\s*=\s*(\[.*\]);?\s*$", text, re.S)
    return json.loads(m.group(1)) if m else []


def save_data_exams(rows: list[dict[str, Any]], path: Path = DATA_FILE) -> None:
    path.write_text(
        "window.ADMISSION_EXAMS = " + json.dumps(rows, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )


def load_notices_list(path: Path = NOTICES_FILE) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    text = path.read_text(encoding="utf-8")
    m = re.search(r"window\.ADMISSION_NOTICES\s*=\s*(\[.*?\])\s*;?\s*$", text, re.S)
    return json.loads(m.group(1)) if m else []


def save_notices_list(items: list[dict[str, Any]], path: Path = NOTICES_FILE) -> None:
    path.write_text(
        "window.ADMISSION_NOTICES = " + json.dumps(items[:80], ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )


def load_monitoring_state(path: Path = STATE_FILE) -> dict[str, Any]:
    if not path.exists():
        return {"cursor": 0, "sources": {}, "reviewQueue": [], "lastRunKey": None}
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            parsed.setdefault("cursor", 0)
            parsed.setdefault("sources", {})
            parsed.setdefault("reviewQueue", [])
            return parsed
    except Exception:
        pass
    return {"cursor": 0, "sources": {}, "reviewQueue": [], "lastRunKey": None}


def save_monitoring_state(state: dict[str, Any], path: Path = STATE_FILE) -> None:
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def save_monitoring_status(summary: dict[str, Any], path: Path = STATUS_FILE) -> None:
    path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _matches_university_row(row: dict[str, Any], uni: dict[str, Any]) -> bool:
    row_short = str(row.get("universityShortName") or "").strip().lower()
    uni_short = str(uni.get("shortName") or "").strip().lower()
    if row_short and uni_short and row_short == uni_short:
        return True
    allowed = [d.lower() for d in (uni.get("allowedDomains") or [])]
    for u_field in ("officialUrl", "requirementsSource"):
        raw = str(row.get(u_field) or "")
        if raw:
            host = urlparse(raw).netloc.lower()
            clean = host[4:] if host.startswith("www.") else host
            if any(clean == d or clean.endswith("." + d) for d in allowed):
                return True
    return False


def _unit_matches(existing_unit: str, extracted_units: list[str]) -> bool:
    if not extracted_units:
        return True
    lower = existing_unit.lower()
    for u in extracted_units:
        tok = u.lower().replace("unit", "").strip()
        if tok and tok in lower:
            return True
    return False


def _build_unique_id(slug: str, unit_label: str, existing_ids: set[str]) -> str:
    digest = hashlib.sha1(f"{slug}|{unit_label.lower()}".encode("utf-8")).hexdigest()[:6]
    candidate = f"auto-{slug}-{digest}"
    counter = 2
    while candidate in existing_ids:
        candidate = f"auto-{slug}-{digest}-{counter}"
        counter += 1
    return candidate


def upsert_admission_box(
    rows: list[dict[str, Any]],
    *,
    uni: dict[str, Any],
    extracted: dict[str, Any],
    confidence_score: float,
    content_hash: str,
    now_iso: str | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """
    Create or update admission box(es) in `rows` without duplicate (universityName, unit).
    Returns (action, affected_rows) where action is 'created' | 'updated' | 'unchanged'.
    """
    stamp = now_iso or datetime.now(DHAKA_TZ).isoformat(timespec="seconds")
    matching = [r for r in rows if isinstance(r, dict) and _matches_university_row(r, uni)]

    extended_fields: dict[str, Any] = {}
    for key in (
        "applicationFee",
        "circularPdfUrl",
        "gpaRequirements",
        "subjectEligibility",
        "marksDistribution",
        "syllabus",
        "applicationInstructions",
        "requiredDocuments",
        "specialConditions",
    ):
        val = extracted.get(key)
        if val:
            extended_fields[key] = val

    if matching:
        updated_records: list[dict[str, Any]] = []
        for row in matching:
            if not _unit_matches(str(row.get("unit") or ""), extracted.get("units") or []) and len(matching) > 1:
                continue

            changed = False
            history = list(row.get("revisionHistory") or [])

            for df in ("applicationOpenDate", "applicationDeadline", "examDate"):
                new_val = extracted.get(df)
                if new_val and new_val != row.get(df):
                    if df == "examDate":
                        row["previousExamDate"] = row.get("examDate")
                        row["dateChanged"] = True
                        row["status"] = "Automatically updated from verified official circular"
                    history.append({"field": df, "old": row.get(df), "new": new_val, "at": stamp, "hash": content_hash[:12]})
                    row[df] = new_val
                    changed = True

            for tf in ("examTime", "examLocation", "cycle"):
                new_val = extracted.get(tf)
                if new_val and (not row.get(tf) or row.get(tf) in ("Not published yet", "Better check Yourself")):
                    row[tf] = new_val
                    changed = True

            new_req = extracted.get("eligibilityCriteria")
            if new_req and len(new_req) >= 40 and new_req != row.get("requirements"):
                row["previousRequirements"] = row.get("requirements")
                row["requirements"] = new_req
                row["requirementsChanged"] = True
                row["requirementsSource"] = extracted.get("circularPdfUrl") or extracted.get("sourceUrl") or row.get("officialUrl")
                row["requirementsLastChecked"] = stamp
                changed = True

            for ek, ev in extended_fields.items():
                if row.get(ek) != ev:
                    row[ek] = ev
                    changed = True

            if changed or row.get("sourceDocumentHash") != content_hash:
                row["sourceDocumentHash"] = content_hash
                row["confidenceScore"] = confidence_score
                row["lastVerifiedAt"] = stamp
                if changed:
                    row["revisionNumber"] = int(row.get("revisionNumber") or 1) + 1
                    row["revisionHistory"] = history[-10:]
                    updated_records.append(row)

        return ("updated" if updated_records else "unchanged"), updated_records

    # Create a clean new admission box when none exists for this verified test-conducting university
    existing_ids = {str(r.get("id") or "") for r in rows}
    unit_label = "Undergraduate — " + (
        ", ".join((extracted.get("units") or [])[:3])
        if extracted.get("units")
        else (extracted.get("cycle") or "Admission Test")
    )
    existing_pair = {
        (str(r.get("universityName") or "").strip().lower(), str(r.get("unit") or "").strip().lower())
        for r in rows
    }
    uni_name = str(uni["name"])
    if (uni_name.lower(), unit_label.lower()) in existing_pair:
        return "unchanged", []

    new_id = _build_unique_id(str(uni["slug"]), unit_label, existing_ids)
    official_url = str(uni.get("admissionPortalUrl") or uni.get("websiteUrl") or extracted.get("sourceUrl") or "")
    new_box: dict[str, Any] = {
        "id": new_id,
        "universityName": uni_name,
        "universityShortName": str(uni["shortName"]),
        "unit": unit_label,
        "admissionType": str(uni.get("institutionType") or "Public"),
        "applicationOpenDate": extracted.get("applicationOpenDate") or "Not published yet",
        "applicationDeadline": extracted.get("applicationDeadline") or "Not published yet",
        "examDate": extracted.get("examDate") or "Not published yet",
        "examTime": extracted.get("examTime") or "Not published yet",
        "examLocation": extracted.get("examLocation") or "Not published yet",
        "officialUrl": official_url,
        "status": "Automatically published from verified official circular",
        "dateChanged": False,
        "previousExamDate": None,
        "notes": f"Verified official circular detected at {extracted.get('circularPdfUrl') or extracted.get('sourceUrl')}",
        "cycle": extracted.get("cycle") or "2026-27",
        "requirementsStatus": "verified" if extracted.get("eligibilityCriteria") else "not_published",
        "requirements": extracted.get("eligibilityCriteria") or "Check the official admission circular for detailed eligibility.",
        "requirementsSource": extracted.get("circularPdfUrl") or extracted.get("sourceUrl") or official_url,
        "requirementsLastChecked": stamp,
        "requirementsByGroup": {},
        "confidenceScore": confidence_score,
        "sourceDocumentHash": content_hash,
        "revisionNumber": 1,
        "revisionHistory": [],
        "lastVerifiedAt": stamp,
        **extended_fields,
    }
    rows.append(new_box)
    return "created", [new_box]


def append_verified_notice(
    notices: list[dict[str, Any]],
    *,
    uni: dict[str, Any],
    title: str,
    url: str,
    notice_date: str | None,
    summary: str,
    important: bool = True,
) -> bool:
    clean_url = str(url or "").strip()
    if not clean_url.startswith("https://") or not title.strip():
        return False
    norm_key = (
        clean_url.rstrip("/").lower(),
        str(uni.get("shortName") or uni.get("name") or "").strip().lower(),
        title.strip().lower(),
        str(notice_date or ""),
    )
    for n in notices:
        existing_key = (
            str(n.get("url") or n.get("sourceUrl") or "").strip().rstrip("/").lower(),
            str(n.get("university") or "").strip().lower(),
            str(n.get("title") or "").strip().lower(),
            str(n.get("date") or ""),
        )
        if existing_key == norm_key:
            return False

    notices.insert(
        0,
        {
            "university": str(uni.get("shortName") or uni.get("name")),
            "title": title.strip()[:220],
            "date": notice_date or datetime.now(DHAKA_TZ).date().isoformat(),
            "url": clean_url,
            "source": f"{uni.get('shortName') or uni.get('name')} Official Circular",
            "sourceUrl": clean_url,
            "noticeBoardUrl": str((uni.get("noticeBoardUrls") or [clean_url])[0]),
            "summary": summary.strip()[:420],
            "important": important,
            "notify": important,
            "generatedBy": "autonomous-circular-monitor",
        },
    )
    return True
