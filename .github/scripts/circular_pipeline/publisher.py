from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from .unit_registry import (
    CanonicalUnitSpec,
    get_university_unit_specs,
    resolve_canonical_unit,
    row_belongs_to_university_family,
)

DHAKA_TZ = ZoneInfo("Asia/Dhaka")
DATA_FILE = Path("data.js")
NOTICES_FILE = Path("notices.js")
STATE_FILE = Path("monitoring-state.json")
STATUS_FILE = Path("monitoring-status.json")

PROVENANCE_FIELDS = (
    "applicationOpenDate",
    "applicationDeadline",
    "admitCardDate",
    "examDate",
    "examDateStart",
    "examDateEnd",
    "examDateStatus",
    "examDateType",
    "examTime",
    "examShift",
    "examLocation",
    "applicationFee",
    "requirements",
    "requirementsByGroup",
)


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


def normalize_cycle(cycle: str | None) -> str:
    raw = re.sub(r"\s+", " ", str(cycle or "")).strip()
    if not raw:
        return ""
    if re.search(r"\b(?:spring|summer|fall|winter)\b", raw, re.I):
        return raw.lower()
    m = re.search(r"\b(202[4-9])\s*[-–/]\s*(?:20)?(2[5-9])\b", raw)
    if m:
        return f"{m.group(1)}-{m.group(2)}"
    return raw.lower()


def _is_field_manually_overridden(row: dict[str, Any], field_name: str) -> bool:
    manual_overrides = row.get("manualOverrides")
    if isinstance(manual_overrides, dict) and manual_overrides.get(field_name):
        return True
    fp = row.get("fieldProvenance")
    if isinstance(fp, dict):
        entry = fp.get(field_name)
        if isinstance(entry, dict) and (entry.get("activeSource") == "manual" or entry.get("overrideActive")):
            return True
    return False


def _record_provenance(
    row: dict[str, Any],
    field_name: str,
    *,
    ai_value: Any = None,
    manual_value: Any = None,
    active_source: str,
    stamp: str,
    source_url: str | None = None,
    content_hash: str | None = None,
    confidence: float | None = None,
    ocr_method: str | None = None,
    page_number: int | None = None,
    editor: str | None = None,
    override_active: bool | None = None,
) -> None:
    fp = row.setdefault("fieldProvenance", {})
    prev = dict(fp.get(field_name) or {})
    if ai_value is not None:
        prev["aiValue"] = ai_value
    if manual_value is not None:
        prev["manualValue"] = manual_value
    prev["activeSource"] = active_source
    prev["updatedAt"] = stamp
    if source_url is not None:
        prev["sourceUrl"] = source_url
    if content_hash is not None:
        prev["documentHash"] = content_hash
    if confidence is not None:
        prev["confidence"] = confidence
    if ocr_method is not None:
        prev["ocrMethod"] = ocr_method
    if page_number is not None:
        prev["pageNumber"] = page_number
    if editor is not None:
        prev["editor"] = editor
    if override_active is not None:
        prev["overrideActive"] = override_active
    elif active_source == "manual":
        prev["overrideActive"] = True
    else:
        prev.setdefault("overrideActive", False)
    fp[field_name] = prev


def apply_manual_override(
    row: dict[str, Any],
    field_name: str,
    value: Any,
    *,
    editor: str = "admin",
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Explicitly apply a human/admin correction and lock that field from future AI overwrites."""
    stamp = now_iso or datetime.now(DHAKA_TZ).isoformat(timespec="seconds")
    fp = row.setdefault("fieldProvenance", {})
    existing_ai = (fp.get(field_name) or {}).get("aiValue")
    if existing_ai is None and field_name in row:
        existing_ai = row.get(field_name)
    row[field_name] = value
    overrides = row.setdefault("manualOverrides", {})
    overrides[field_name] = True
    _record_provenance(
        row,
        field_name,
        ai_value=existing_ai,
        manual_value=value,
        active_source="manual",
        stamp=stamp,
        editor=editor,
        override_active=True,
    )
    history = list(row.get("revisionHistory") or [])
    history.append({"field": field_name, "old": existing_ai, "new": value, "at": stamp, "source": f"manual:{editor}"})
    row["revisionHistory"] = history[-15:]
    row["revisionNumber"] = int(row.get("revisionNumber") or 1) + 1
    return row


def release_manual_override(
    row: dict[str, Any],
    field_name: str,
    *,
    reapply_ai: bool = True,
    now_iso: str | None = None,
) -> dict[str, Any]:
    """Release an admin override on a field so autonomous AI updates can manage it again."""
    stamp = now_iso or datetime.now(DHAKA_TZ).isoformat(timespec="seconds")
    overrides = row.get("manualOverrides")
    if isinstance(overrides, dict):
        overrides.pop(field_name, None)
    fp = row.setdefault("fieldProvenance", {})
    entry = dict(fp.get(field_name) or {})
    entry["activeSource"] = "ai"
    entry["overrideActive"] = False
    entry["releasedAt"] = stamp
    fp[field_name] = entry
    if reapply_ai and entry.get("aiValue") is not None:
        row[field_name] = entry["aiValue"]
    return row


def _build_unique_id(slug: str, unit_key_or_label: str, existing_ids: set[str]) -> str:
    clean_tok = re.sub(r"[^a-z0-9]+", "-", unit_key_or_label.lower()).strip("-")[:24]
    candidate = f"auto-{slug}-{clean_tok}" if clean_tok else f"auto-{slug}"
    if candidate not in existing_ids:
        return candidate
    digest = hashlib.sha1(f"{slug}|{unit_key_or_label.lower()}".encode("utf-8")).hexdigest()[:6]
    candidate = f"auto-{slug}-{digest}"
    counter = 2
    while candidate in existing_ids:
        candidate = f"auto-{slug}-{digest}-{counter}"
        counter += 1
    return candidate


def _resolve_candidate_unit(
    uni: dict[str, Any],
    extracted: dict[str, Any],
) -> tuple[CanonicalUnitSpec | None, bool]:
    """
    Resolve candidate extracted payload into an explicit CanonicalUnitSpec (or single-unit synthetic spec).
    Returns (spec_or_none, ambiguous_multi_unit_university).
    """
    slug = str(uni.get("slug") or "").strip().lower()
    catalog = get_university_unit_specs(slug)

    key = str(extracted.get("canonicalUnitKey") or "").strip().lower()
    if key and catalog:
        for s in catalog:
            if s.canonical_key == key:
                return s, False

    unit_list = [str(u).strip() for u in (extracted.get("units") or []) if str(u).strip()]
    label_hint = str(extracted.get("canonicalUnitLabel") or (unit_list[0] if len(unit_list) == 1 else "")).strip()

    if catalog:
        if key:
            spec = resolve_canonical_unit(slug, key)
            if spec:
                return spec, False
        if label_hint:
            spec = resolve_canonical_unit(slug, label_hint)
            if spec:
                return spec, False
        # Multi-unit catalog university without a singular resolved canonical unit -> MUST NOT guess!
        return None, True

    if key or label_hint:
        resolved = resolve_canonical_unit(slug, label_hint or key)
        if resolved:
            return resolved, False
        lbl = label_hint or key
        return CanonicalUnitSpec(canonical_key=re.sub(r"[^a-z0-9]+", "_", lbl.lower()).strip("_"), unit_label=lbl, aliases=(lbl.lower(),)), False

    return CanonicalUnitSpec(
        canonical_key="default",
        unit_label=f"Undergraduate — {extracted.get('cycle') or 'Admission Test'}",
        aliases=("undergraduate",),
    ), False


def _can_update_exam_schedule(row: dict[str, Any], extracted: dict[str, Any]) -> bool:
    new_date = extracted.get("examDate")
    if not new_date:
        return False
    old_date = row.get("examDate")
    if not old_date or old_date in ("Not published yet", "Better check Yourself"):
        return True

    old_status = str(row.get("examDateStatus") or "").lower()
    old_type = str(row.get("examDateType") or "").lower()
    new_status = str(extracted.get("examDateStatus") or "").lower()
    new_type = str(extracted.get("examDateType") or "").lower()

    # Emergency status updates always take precedence when verified
    if new_status in ("postponed", "rescheduled", "cancelled"):
        return True

    # Never downgrade a confirmed exact/final date back into a preliminary or tentative range unless explicitly postponed/rescheduled
    if old_status == "confirmed" and old_type in ("exact", "final", "written", "mcq") and (
        new_status == "tentative" or new_type in ("preliminary", "range")
    ):
        return False

    # Tentative range -> exact/final confirmed schedule is explicitly supported
    if (old_status == "tentative" or old_type in ("range", "preliminary")) and (
        new_status == "confirmed" or new_type in ("exact", "final", "written", "mcq")
    ):
        return True

    return new_date != old_date or new_status != old_status or new_type != old_type


def _merge_group_requirements(
    existing_groups: dict[str, Any],
    incoming_groups: dict[str, Any],
) -> dict[str, Any]:
    merged = dict(existing_groups or {})
    for group_key, inc_val in (incoming_groups or {}).items():
        if not isinstance(inc_val, dict):
            continue
        # Only update groups that were explicitly verified in this circular; never erase existing verified groups with not_published
        if inc_val.get("status") == "verified":
            prev = merged.get(group_key)
            updated_entry = dict(inc_val)
            if isinstance(prev, dict) and prev.get("text") and prev.get("text") != inc_val.get("text"):
                updated_entry["previousText"] = prev.get("text")
            merged[group_key] = updated_entry
        elif group_key not in merged:
            merged[group_key] = dict(inc_val)
    return merged


def _find_exact_target_row(
    rows: list[dict[str, Any]],
    *,
    uni: dict[str, Any],
    spec: CanonicalUnitSpec,
    target_cycle_norm: str,
) -> dict[str, Any] | None:
    slug = str(uni.get("slug") or "").strip().lower()
    catalog = get_university_unit_specs(slug)
    family_rows = [r for r in rows if isinstance(r, dict) and row_belongs_to_university_family(r, uni)]

    candidates: list[dict[str, Any]] = []
    for row in family_rows:
        row_cycle_norm = normalize_cycle(row.get("cycle"))
        if not target_cycle_norm or not row_cycle_norm or target_cycle_norm != row_cycle_norm:
            # Unknown-cycle legacy rows are never eligible for automated updates.
            continue

        row_spec = resolve_canonical_unit(slug, str(row.get("unit") or ""), row=row)
        if catalog:
            if row_spec and row_spec.canonical_key == spec.canonical_key:
                candidates.append(row)
        else:
            if spec.canonical_key == "default":
                if len(family_rows) == 1 or (row_spec and row_spec.canonical_key == "default"):
                    candidates.append(row)
            elif row_spec and row_spec.canonical_key == spec.canonical_key:
                candidates.append(row)
            elif spec.unit_label.lower() in str(row.get("unit") or "").lower():
                candidates.append(row)

    return candidates[0] if candidates else None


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
    Strict unit-isolated & cycle-isolated create/update on `rows` with field-level provenance
    and manual override protection.
    Returns (action, affected_rows) where action is 'created' | 'updated' | 'unchanged' | 'skipped'.
    """
    stamp = now_iso or datetime.now(DHAKA_TZ).isoformat(timespec="seconds")
    slug = str(uni.get("slug") or "").strip().lower()

    spec, is_ambiguous = _resolve_candidate_unit(uni, extracted)
    if is_ambiguous or spec is None:
        return "skipped", []

    target_cycle = str(extracted.get("cycle") or "").strip()
    target_cycle_norm = normalize_cycle(target_cycle)
    if not target_cycle_norm:
        return "skipped", []
    target_row = _find_exact_target_row(
        rows,
        uni=uni,
        spec=spec,
        target_cycle_norm=target_cycle_norm,
    )

    source_url = extracted.get("circularPdfUrl") or extracted.get("sourceUrl")
    ocr_method = extracted.get("ocrMethod") or "digital"
    page_num = extracted.get("evidencePageNumber")

    if target_row is not None:
        changed = False
        history = list(target_row.get("revisionHistory") or [])

        # Ensure canonicalUnitKey is recorded cleanly on legacy rows
        if not target_row.get("canonicalUnitKey") and spec.canonical_key != "default":
            target_row["canonicalUnitKey"] = spec.canonical_key

        def _apply_field(field_name: str, new_val: Any, *, allow_overwrite_non_empty: bool = True) -> bool:
            if new_val in (None, "", "Not published yet", "Better check Yourself"):
                return False
            current = target_row.get(field_name)
            if current == new_val:
                # Keep AI provenance updated even if value already matches
                if not _is_field_manually_overridden(target_row, field_name):
                    _record_provenance(
                        target_row,
                        field_name,
                        ai_value=new_val,
                        active_source="ai",
                        stamp=stamp,
                        source_url=source_url,
                        content_hash=content_hash,
                        confidence=confidence_score,
                        ocr_method=ocr_method,
                        page_number=page_num,
                    )
                return False

            # Respect manual correction override
            if _is_field_manually_overridden(target_row, field_name):
                _record_provenance(
                    target_row,
                    field_name,
                    ai_value=new_val,
                    active_source="manual",
                    stamp=stamp,
                    source_url=source_url,
                    content_hash=content_hash,
                    confidence=confidence_score,
                    ocr_method=ocr_method,
                    page_number=page_num,
                )
                return False

            if not allow_overwrite_non_empty and current not in (None, "", "Not published yet", "Better check Yourself"):
                return False

            history.append({"field": field_name, "old": current, "new": new_val, "at": stamp, "hash": content_hash[:12]})
            target_row[field_name] = new_val
            _record_provenance(
                target_row,
                field_name,
                ai_value=new_val,
                active_source="ai",
                stamp=stamp,
                source_url=source_url,
                content_hash=content_hash,
                confidence=confidence_score,
                ocr_method=ocr_method,
                page_number=page_num,
            )
            return True

        for df in ("applicationOpenDate", "applicationDeadline", "admitCardDate"):
            if _apply_field(df, extracted.get(df)):
                changed = True

        # Exam date + schedule status/type transition logic
        new_exam = extracted.get("examDate")
        _valid_date_types = {"exact", "range", "preliminary", "final", "written", "mcq"}
        if extracted.get("examDateType"):
            _raw_type = str(extracted.get("examDateType")).strip().lower()
            if _raw_type not in _valid_date_types:
                extracted["examDateType"] = "range" if " to " in str(extracted.get("examDate") or "") else "exact"
            else:
                extracted["examDateType"] = _raw_type

        if new_exam and _can_update_exam_schedule(target_row, extracted):
            old_exam = target_row.get("examDate")
            exam_manually_locked = _is_field_manually_overridden(target_row, "examDate")
            date_value_changed = _apply_field("examDate", new_exam)
            if date_value_changed:
                if old_exam and old_exam not in ("Not published yet", "Better check Yourself"):
                    target_row["previousExamDate"] = old_exam
                    target_row["dateChanged"] = True
                target_row["status"] = "Automatically updated from verified official circular"
                changed = True
            if not exam_manually_locked:
                explicit_start = extracted.get("examDateStart")
                explicit_end = extracted.get("examDateEnd")
                for sched_key, sched_val in (
                    ("examDateStart", explicit_start),
                    ("examDateEnd", explicit_end),
                    ("examDateStatus", extracted.get("examDateStatus")),
                    ("examDateType", extracted.get("examDateType")),
                ):
                    if _apply_field(sched_key, sched_val):
                        changed = True
                if date_value_changed and (not explicit_start or not explicit_end):
                    _dm = re.match(r"^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?$", str(new_exam).strip())
                    if _dm:
                        if not explicit_start and target_row.get("examDateStart"):
                            target_row["examDateStart"] = _dm.group(1)
                        if not explicit_end and target_row.get("examDateEnd"):
                            target_row["examDateEnd"] = _dm.group(2) or _dm.group(1)
        elif new_exam and not _is_field_manually_overridden(target_row, "examDate"):
            # Even if examDate string itself matches, ensure structured metadata gets filled
            for sched_key in ("examDateStart", "examDateEnd", "examDateStatus", "examDateType"):
                if extracted.get(sched_key) and not target_row.get(sched_key):
                    target_row[sched_key] = extracted.get(sched_key)

        for tf in ("examTime", "examShift", "examLocation", "cycle"):
            if _apply_field(tf, extracted.get(tf), allow_overwrite_non_empty=(tf != "cycle")):
                changed = True

        if (
            not new_exam
            and not _is_field_manually_overridden(target_row, "examDate")
            and extracted.get("examDateStatus") in {"cancelled", "postponed", "rescheduled"}
        ):
            for sched_key in ("examDateStatus", "examDateType", "examDateStart", "examDateEnd"):
                if _apply_field(sched_key, extracted.get(sched_key)):
                    changed = True

        new_req = extracted.get("eligibilityCriteria")
        if new_req and len(str(new_req)) >= 40 and str(new_req) != str(target_row.get("requirements") or ""):
            if _is_field_manually_overridden(target_row, "requirements"):
                _record_provenance(
                    target_row,
                    "requirements",
                    ai_value=new_req,
                    active_source="manual",
                    stamp=stamp,
                    source_url=source_url,
                    content_hash=content_hash,
                    confidence=confidence_score,
                    ocr_method=ocr_method,
                    page_number=page_num,
                )
            else:
                target_row["previousRequirements"] = target_row.get("requirements")
                target_row["requirements"] = new_req
                target_row["requirementsStatus"] = "verified"
                target_row["requirementsChanged"] = True
                target_row["requirementsSource"] = source_url or target_row.get("officialUrl")
                target_row["requirementsLastChecked"] = stamp
                _record_provenance(
                    target_row,
                    "requirements",
                    ai_value=new_req,
                    active_source="ai",
                    stamp=stamp,
                    source_url=source_url,
                    content_hash=content_hash,
                    confidence=confidence_score,
                    ocr_method=ocr_method,
                    page_number=page_num,
                )
                changed = True

        inc_groups = extracted.get("requirementsByGroup")
        if isinstance(inc_groups, dict) and inc_groups:
            merged_groups = _merge_group_requirements(target_row.get("requirementsByGroup") or {}, inc_groups)
            if merged_groups != (target_row.get("requirementsByGroup") or {}):
                if _is_field_manually_overridden(target_row, "requirementsByGroup"):
                    _record_provenance(
                        target_row,
                        "requirementsByGroup",
                        ai_value=merged_groups,
                        active_source="manual",
                        stamp=stamp,
                        source_url=source_url,
                        content_hash=content_hash,
                        confidence=confidence_score,
                        ocr_method=ocr_method,
                        page_number=page_num,
                    )
                else:
                    target_row["requirementsByGroup"] = merged_groups
                    _record_provenance(
                        target_row,
                        "requirementsByGroup",
                        ai_value=merged_groups,
                        active_source="ai",
                        stamp=stamp,
                        source_url=source_url,
                        content_hash=content_hash,
                        confidence=confidence_score,
                        ocr_method=ocr_method,
                        page_number=page_num,
                    )
                    changed = True

        for ek in (
            "applicationFee",
            "circularPdfUrl",
            "gpaRequirements",
            "subjectEligibility",
            "marksDistribution",
            "syllabus",
            "applicationInstructions",
            "requiredDocuments",
            "specialConditions",
            "documentTitle",
            "publicationDate",
            "evidencePageNumber",
            "ocrMethod",
        ):
            ev = extracted.get(ek)
            if ev and target_row.get(ek) != ev:
                if _is_field_manually_overridden(target_row, ek):
                    _record_provenance(
                        target_row, ek, ai_value=ev, active_source="manual",
                        stamp=stamp, source_url=source_url, content_hash=content_hash,
                        confidence=confidence_score, ocr_method=ocr_method, page_number=page_num,
                    )
                    continue
                target_row[ek] = ev
                _record_provenance(
                    target_row, ek, ai_value=ev, active_source="ai",
                    stamp=stamp, source_url=source_url, content_hash=content_hash,
                    confidence=confidence_score, ocr_method=ocr_method, page_number=page_num,
                )
                changed = True

        if changed:
            target_row["sourceDocumentHash"] = content_hash
            target_row["confidenceScore"] = confidence_score
            target_row["lastVerifiedAt"] = stamp
            target_row["revisionNumber"] = int(target_row.get("revisionNumber") or 1) + 1
            target_row["revisionHistory"] = history[-15:]
            return "updated", [target_row]

        # Even if content hash refreshed, do not mark as updated or emit notice if fields are identical
        if target_row.get("sourceDocumentHash") != content_hash:
            target_row["sourceDocumentHash"] = content_hash
            target_row["confidenceScore"] = confidence_score
            target_row["lastVerifiedAt"] = stamp
        return "unchanged", []

    # Creating a new box (e.g., missing official JU unit box or new verified university)
    uni_name = spec.university_name_override or str(uni["name"])
    short_name = spec.short_name_override or str(uni["shortName"])
    unit_label = spec.unit_label
    cycle_str = target_cycle

    existing_keys = {
        (
            str(r.get("universityName") or "").strip().lower(),
            str(r.get("unit") or "").strip().lower(),
            normalize_cycle(r.get("cycle")),
        )
        for r in rows
        if isinstance(r, dict)
    }
    if (uni_name.lower(), unit_label.lower(), normalize_cycle(cycle_str)) in existing_keys:
        return "unchanged", []

    existing_ids = {str(r.get("id") or "") for r in rows if isinstance(r, dict)}
    new_id = _build_unique_id(slug, spec.canonical_key if spec.canonical_key != "default" else unit_label, existing_ids)
    official_url = str(uni.get("admissionPortalUrl") or uni.get("websiteUrl") or source_url or "")

    new_box: dict[str, Any] = {
        "id": new_id,
        "universityName": uni_name,
        "universityShortName": short_name,
        "unit": unit_label,
        "canonicalUnitKey": spec.canonical_key if spec.canonical_key != "default" else None,
        "admissionType": str(uni.get("institutionType") or "Public"),
        "applicationOpenDate": extracted.get("applicationOpenDate") or "Not published yet",
        "applicationDeadline": extracted.get("applicationDeadline") or "Not published yet",
        "admitCardDate": extracted.get("admitCardDate") or None,
        "examDate": extracted.get("examDate") or "Not published yet",
        "examDateStart": extracted.get("examDateStart"),
        "examDateEnd": extracted.get("examDateEnd"),
        "examDateStatus": extracted.get("examDateStatus") or ("tentative" if extracted.get("examDateType") == "range" else "confirmed"),
        "examDateType": (
            str(extracted.get("examDateType")).strip().lower()
            if str(extracted.get("examDateType") or "").strip().lower() in {"exact", "range", "preliminary", "final", "written", "mcq"}
            else ("range" if " to " in str(extracted.get("examDate") or "") else "exact")
        ),
        "examTime": extracted.get("examTime") or "Not published yet",
        "examShift": extracted.get("examShift"),
        "examLocation": extracted.get("examLocation") or "Not published yet",
        "officialUrl": official_url,
        "status": "Automatically published from verified official circular",
        "dateChanged": False,
        "previousExamDate": None,
        "notes": f"Verified official circular detected at {source_url}",
        "cycle": cycle_str,
        "requirementsStatus": "verified" if extracted.get("eligibilityCriteria") else "not_published",
        "requirements": extracted.get("eligibilityCriteria") or "Check the official admission circular for detailed eligibility.",
        "requirementsSource": source_url or official_url,
        "requirementsLastChecked": stamp,
        "requirementsByGroup": extracted.get("requirementsByGroup") or {},
        "documentTitle": extracted.get("documentTitle"),
        "publicationDate": extracted.get("publicationDate"),
        "evidencePageNumber": page_num,
        "ocrMethod": ocr_method,
        "fieldProvenance": {},
        "manualOverrides": {},
        "confidenceScore": confidence_score,
        "sourceDocumentHash": content_hash,
        "revisionNumber": 1,
        "revisionHistory": [],
        "lastVerifiedAt": stamp,
    }
    for pf in ("applicationOpenDate", "applicationDeadline", "admitCardDate", "examDate", "examTime", "examLocation", "applicationFee", "requirements"):
        val = extracted.get(pf if pf != "requirements" else "eligibilityCriteria")
        if val:
            _record_provenance(
                new_box,
                pf,
                ai_value=val,
                active_source="ai",
                stamp=stamp,
                source_url=source_url,
                content_hash=content_hash,
                confidence=confidence_score,
                ocr_method=ocr_method,
                page_number=page_num,
            )

    for ek in (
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
        if extracted.get(ek):
            new_box[ek] = extracted[ek]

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
