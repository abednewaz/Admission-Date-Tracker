from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class CanonicalUnitSpec:
    canonical_key: str
    unit_label: str
    aliases: tuple[str, ...]
    short_name_override: str | None = None
    university_name_override: str | None = None
    is_special_institute: bool = False
    is_regular_unit: bool = True


@dataclass
class UnitCompletenessReport:
    university_slug: str
    expected_count: int
    verified_count: int
    present_keys: list[str] = field(default_factory=list)
    missing_keys: list[str] = field(default_factory=list)
    missing_labels: list[str] = field(default_factory=list)
    missing_regular_units: list[str] = field(default_factory=list)
    missing_iba_ju: bool = False
    complete: bool = True
    warnings: list[str] = field(default_factory=list)


# Official canonical unit definitions keyed by university slug.
# Only official units verified from official admission circulars/portals belong here.
CANONICAL_UNIVERSITY_UNITS: dict[str, tuple[CanonicalUnitSpec, ...]] = {
    "ju": (
        CanonicalUnitSpec(
            canonical_key="unit_a",
            unit_label="A Unit — Mathematical & Physical Sciences and IIT",
            aliases=(
                "a unit",
                "unit a",
                "unit-a",
                "unit: a",
                "a-unit",
                "এ ইউনিট",
                "এ-ইউনিট",
                "ইউনিট এ",
                "ইউনিট-এ",
                "ক ইউনিট",
                "mathematical and physical sciences",
                "mathematical & physical sciences",
                "গাণিতিক ও পদার্থবিষয়ক অনুষদ",
                "গাণিতিক ও পদার্থ বিষয়ক অনুষদ",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_b",
            unit_label="B Unit — Social Sciences & Law",
            aliases=(
                "b unit",
                "unit b",
                "unit-b",
                "unit: b",
                "b-unit",
                "বি ইউনিট",
                "বি-ইউনিট",
                "ইউনিট বি",
                "ইউনিট-বি",
                "খ ইউনিট",
                "social sciences",
                "faculty of social sciences",
                "সমাজবিজ্ঞান অনুষদ",
                "আইন অনুষদ",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_c",
            unit_label="C Unit — Arts & Humanities",
            aliases=(
                "c unit",
                "unit c",
                "unit-c",
                "unit: c",
                "c-unit",
                "সি ইউনিট",
                "সি-ইউনিট",
                "ইউনিট সি",
                "ইউনিট-সি",
                "গ ইউনিট",
                "arts and humanities",
                "arts & humanities",
                "faculty of arts and humanities",
                "কলা ও মানবিকী অনুষদ",
                "কলা ও মানবিক অনুষদ",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_c1",
            unit_label="C1 Unit — Drama & Dramatics and Fine Arts",
            aliases=("c1 unit", "unit c1", "unit c-1", "c-1 unit", "সি-১ ইউনিট", "সি১ ইউনিট", "সি ১ ইউনিট", "drama and dramatics", "fine arts unit", "নাটক ও নাট্যতত্ত্ব", "চারুকলা বিভাগ"),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_d",
            unit_label="D Unit — Biological Sciences",
            aliases=(
                "d unit",
                "unit d",
                "unit-d",
                "unit: d",
                "d-unit",
                "ডি ইউনিট",
                "ডি-ইউনিট",
                "ইউনিট ডি",
                "ইউনিট-ডি",
                "ঘ ইউনিট",
                "biological sciences",
                "faculty of biological sciences",
                "জীববিজ্ঞান অনুষদ",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_e",
            unit_label="E Unit — Business Studies",
            aliases=(
                "e unit",
                "unit e",
                "unit-e",
                "unit: e",
                "e-unit",
                "ই ইউনিট",
                "ই-ইউনিট",
                "ইউনিট ই",
                "ইউনিট-ই",
                "faculty of business studies",
                "business studies",
                "বিজনেস স্টাডিজ অনুষদ",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="iba_ju",
            unit_label="BBA — IBA-JU Admission Test",
            aliases=(
                "iba-ju",
                "iba ju",
                "iba-ju unit",
                "bba — iba-ju",
                "bba - iba-ju",
                "institute of business administration",
                "আইবিএ-জেইউ",
                "আইবিএ জেইউ",
                "আইবিএ ইউনিট",
                "আইবিএ",
            ),
            short_name_override="IBA-JU",
            university_name_override="Jahangirnagar University — IBA-JU",
            is_special_institute=True,
            is_regular_unit=False,
        ),
    ),
    "du": (
        CanonicalUnitSpec(
            canonical_key="unit_a",
            unit_label="Science Unit",
            aliases=("science unit", "a unit", "unit a", "ka unit", "ক ইউনিট", "বিজ্ঞান ইউনিট"),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_b",
            unit_label="Arts, Law & Social Science Unit",
            aliases=(
                "arts, law & social science unit",
                "arts law & social science",
                "b unit",
                "unit b",
                "kha unit",
                "খ ইউনিট",
                "কলা, আইন ও সামাজিক বিজ্ঞান ইউনিট",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_c",
            unit_label="Business Studies Unit",
            aliases=("business studies unit", "c unit", "unit c", "ga unit", "গ ইউনিট", "ব্যবসায় শিক্ষা ইউনিট"),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_cha",
            unit_label="Fine Arts (MCQ + Drawing)",
            aliases=("fine arts", "cha unit", "unit cha", "চ ইউনিট", "চারুকলা ইউনিট"),
        ),
        CanonicalUnitSpec(
            canonical_key="iba_du",
            unit_label="IBA Unit",
            aliases=("iba unit", "iba-du", "iba du", "আইবিএ"),
            is_special_institute=True,
            is_regular_unit=False,
        ),
    ),
    "ruet": (
        CanonicalUnitSpec(
            canonical_key="ka",
            unit_label="KA Unit — Engineering & Urban and Regional Planning",
            aliases=("ka", "ka unit", "unit ka", "group ka", "ka group", "engineering and urban regional planning", "engineering & urban regional planning"),
        ),
        CanonicalUnitSpec(
            canonical_key="kha",
            unit_label="KHA Unit — Engineering, Urban & Regional Planning and Architecture",
            aliases=("kha", "kha unit", "unit kha", "group kha", "kha group", "architecture", "engineering urban regional planning and architecture"),
        ),
    ),
    "ru": (
        CanonicalUnitSpec(
            canonical_key="unit_a",
            unit_label="Arts, Law, Social Science, Fine Arts",
            aliases=("a unit", "unit a", "arts, law, social science, fine arts", "এ ইউনিট"),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_b",
            unit_label="Business Studies",
            aliases=("b unit", "unit b", "business studies", "বি ইউনিট"),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_c",
            unit_label="Science (Engg, Life Sci, Agri)",
            aliases=("c unit", "unit c", "science", "সি ইউনিট"),
        ),
        CanonicalUnitSpec(
            canonical_key="ru_iba",
            unit_label="B Unit — IBA (BBA)",
            aliases=("iba", "ru iba", "b unit — iba", "iba (bba)"),
            short_name_override="RU IBA",
            university_name_override="Rajshahi University — IBA",
            is_special_institute=True,
            is_regular_unit=False,
        ),
    ),
    "jnu": (
        CanonicalUnitSpec(canonical_key="unit_a", unit_label="A Unit — Mathematical & Physical Sciences", aliases=("a unit", "unit a", "unit-a", "এ ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_b", unit_label="B Unit — Social Sciences", aliases=("b unit", "unit b", "unit-b", "বি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_c", unit_label="C Unit — Arts & Humanities, Law and ICLC", aliases=("c unit", "unit c", "unit-c", "সি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_d", unit_label="D Unit — Biological Sciences", aliases=("d unit", "unit d", "unit-d", "ডি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_e", unit_label="E Unit — Business Studies", aliases=("e unit", "unit e", "unit-e", "ই ইউনিট")),
    ),
    "ku": (
        CanonicalUnitSpec(canonical_key="unit_a", unit_label="A Unit — Science, Engineering & Technology", aliases=("a unit", "unit a", "এ ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_b", unit_label="B Unit — Life Science", aliases=("b unit", "unit b", "বি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_c", unit_label="C Unit — Arts, Humanities, Social Sciences, Law, Education & Fine Arts", aliases=("c unit", "unit c", "সি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_d", unit_label="D Unit — Management & Business Administration", aliases=("d unit", "unit d", "ডি ইউনিট")),
    ),
    "cu": (
        CanonicalUnitSpec(canonical_key="unit_a", unit_label="A Unit", aliases=("unit a", "a unit", "cu unit a")),
        CanonicalUnitSpec(canonical_key="unit_b", unit_label="B Unit", aliases=("unit b", "b unit", "cu unit b")),
        CanonicalUnitSpec(canonical_key="unit_b1", unit_label="B1 Sub-Unit", aliases=("sub-unit b1", "subunit b1", "b1 sub-unit", "unit b1", "b1 unit")),
        CanonicalUnitSpec(canonical_key="unit_b2", unit_label="B2 Sub-Unit", aliases=("sub-unit b2", "subunit b2", "b2 sub-unit", "unit b2", "b2 unit")),
        CanonicalUnitSpec(canonical_key="unit_c", unit_label="C Unit", aliases=("unit c", "c unit", "cu unit c")),
        CanonicalUnitSpec(canonical_key="unit_d", unit_label="D Unit", aliases=("unit d", "d unit", "cu unit d")),
        CanonicalUnitSpec(canonical_key="unit_d1", unit_label="D1 Sub-Unit", aliases=("sub-unit d1", "subunit d1", "d1 sub-unit", "unit d1", "d1 unit")),
    ),
    "mist": (
        CanonicalUnitSpec(
            canonical_key="unit_abd",
            unit_label="Units A, B & D — Engineering, Architecture & MIST–Deakin Dual Degree",
            aliases=(
                "unit_abd",
                "units a b d",
                "units a, b and d",
                "units a, b & d",
                "unit a",
                "a unit",
                "unit b",
                "b unit",
                "unit d",
                "d unit",
                "unit a+b",
                "unit a + b",
                "unit a/b/d",
                "engineering and architecture",
                "mist-deakin dual-degree",
                "mist deakin dual degree",
                "unit d: mist-deakin university dual-degree program",
            ),
        ),
        CanonicalUnitSpec(
            canonical_key="unit_c",
            unit_label="Unit C — Science",
            aliases=("unit_c", "unit c", "c unit", "unit c science", "science unit", "science"),
        ),
    ),
    "bup": (
        CanonicalUnitSpec(canonical_key="fass", unit_label="FASS — Faculty of Arts and Social Sciences", aliases=("fass", "faculty of arts and social sciences", "faculty of arts and social science")),
        CanonicalUnitSpec(canonical_key="fst", unit_label="FST — Faculty of Science and Technology", aliases=("fst", "faculty of science and technology")),
        CanonicalUnitSpec(canonical_key="fet", unit_label="FET — Faculty of Engineering and Technology", aliases=("fet", "faculty of engineering and technology")),
        CanonicalUnitSpec(canonical_key="fms", unit_label="FMS — Faculty of Medical Studies", aliases=("fms", "faculty of medical studies")),
        CanonicalUnitSpec(canonical_key="fsss", unit_label="FSSS — Faculty of Security and Strategic Studies", aliases=("fsss", "faculty of security and strategic studies")),
        CanonicalUnitSpec(canonical_key="fbs_written_1", unit_label="FBS — Written Test 1", aliases=("written test 1", "written examination 1", "fbs test 1")),
        CanonicalUnitSpec(canonical_key="fbs_bba_general", unit_label="FBS — BBA-General Written Test 2", aliases=("bba-general", "bba general", "written test 2", "written examination 2")),
    ),
    "gst-cluster": (
        CanonicalUnitSpec(canonical_key="unit_a", unit_label="A Unit — Science", aliases=("a unit", "unit a", "এ ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_b", unit_label="B Unit — Humanities", aliases=("b unit", "unit b", "বি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_c", unit_label="C Unit — Business Studies", aliases=("c unit", "unit c", "সি ইউনিট")),
        CanonicalUnitSpec(canonical_key="unit_d", unit_label="D Unit — Architecture", aliases=("d unit", "unit d", "ডি ইউনিট")),
    ),
    "sust": (
        CanonicalUnitSpec(canonical_key="unit_a1", unit_label="A1 Unit — Science, Engineering & Technology", aliases=("a1 unit", "unit a1", "a group#1")),
        CanonicalUnitSpec(canonical_key="unit_a2", unit_label="A2 Unit — Architecture", aliases=("a2 unit", "unit a2", "a group#2")),
        CanonicalUnitSpec(canonical_key="unit_b", unit_label="B Unit — Social Sciences, Humanities & Business", aliases=("b unit", "unit b", "বি ইউনিট")),
    ),
}

# Generic canonical unit normalization for universities without an explicit custom unit catalog
GENERIC_UNIT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("iba", re.compile(r"\biba(?:-[a-z]+)?\b|আইবিএ", re.I)),
    ("unit_a1", re.compile(r"\b(?:unit\s*a1|a1\s*unit)\b", re.I)),
    ("unit_a2", re.compile(r"\b(?:unit\s*a2|a2\s*unit)\b", re.I)),
    ("unit_b1", re.compile(r"\b(?:unit\s*b1|b1\s*unit)\b", re.I)),
    ("unit_b2", re.compile(r"\b(?:unit\s*b2|b2\s*unit)\b", re.I)),
    ("unit_d1", re.compile(r"\b(?:unit\s*d1|d1\s*unit)\b", re.I)),
    ("unit_c1", re.compile(r"\b(?:unit\s*c[- ]?1|c[- ]?1\s*unit)\b|সি[- ]?১\s*ইউনিট|সি১\s*ইউনিট", re.I)),
    ("unit_a", re.compile(r"\b(?:unit[\s:-]*a|a[\s-]*unit|ka[\s-]*unit)\b|(?:এ|ক)\s*ইউনিট", re.I)),
    ("unit_b", re.compile(r"\b(?:unit[\s:-]*b|b[\s-]*unit|kha[\s-]*unit)\b|(?:বি|খ)\s*ইউনিট", re.I)),
    ("unit_c", re.compile(r"\b(?:unit[\s:-]*c|c[\s-]*unit|ga[\s-]*unit)\b|(?:সি|গ)\s*ইউনিট", re.I)),
    ("unit_d", re.compile(r"\b(?:unit[\s:-]*d|d[\s-]*unit|gha[\s-]*unit)\b|(?:ডি|ঘ)\s*ইউনিট", re.I)),
    ("unit_e", re.compile(r"\b(?:unit[\s:-]*e|e[\s-]*unit)\b|ই\s*ইউনিট", re.I)),
    ("unit_f", re.compile(r"\b(?:unit[\s:-]*f|f[\s-]*unit)\b|এফ\s*ইউনিট", re.I)),
    ("unit_kha", re.compile(r"\b(?:kha[\s-]*unit|unit[\s-]*kha)\b", re.I)),
)


def _normalize_text(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip().lower()


def _cycle_key(value: Any) -> str:
    match = re.search(r"\b(20\d{2})\s*[-/]\s*(20\d{2}|\d{2})\b", str(value or ""))
    if not match:
        return ""
    start = int(match.group(1))
    end_raw = match.group(2)
    end = int(end_raw) if len(end_raw) == 4 else (start // 100) * 100 + int(end_raw)
    if end != start + 1:
        return ""
    return f"{start}-{str(end)[-2:]}"


def _alias_matches(text: str, alias: str) -> bool:
    norm_text = _normalize_text(text)
    norm_alias = _normalize_text(alias)
    if not norm_text or not norm_alias:
        return False
    if len(norm_alias) == 1 and norm_alias.isalpha():
        return bool(re.search(rf"(?:^|[^a-z0-9]){re.escape(norm_alias)}(?:$|[^a-z0-9])", norm_text))
    if re.search(r"[a-z0-9]", norm_alias):
        return bool(re.search(rf"(?<![a-z0-9]){re.escape(norm_alias)}(?![a-z0-9])", norm_text))
    return norm_alias in norm_text


def get_university_unit_specs(uni_slug: str) -> tuple[CanonicalUnitSpec, ...]:
    return CANONICAL_UNIVERSITY_UNITS.get(str(uni_slug or "").strip().lower(), ())


def resolve_canonical_unit(
    uni_slug: str,
    raw_unit_text: str | None,
    row: dict[str, Any] | None = None,
) -> CanonicalUnitSpec | None:
    """Resolve raw unit label or box record into an explicit canonical unit, or None if ambiguous/unidentified."""
    slug = str(uni_slug or "").strip().lower()
    specs = get_university_unit_specs(slug)

    candidates: list[str] = []
    if raw_unit_text:
        candidates.append(str(raw_unit_text))
    if row:
        if row.get("canonicalUnitKey"):
            key = str(row["canonicalUnitKey"]).strip().lower()
            for spec in specs:
                if spec.canonical_key == key:
                    return spec
        if row.get("unit"):
            candidates.append(str(row["unit"]))
        if row.get("universityShortName"):
            candidates.append(str(row["universityShortName"]))
        if row.get("universityName"):
            candidates.append(str(row["universityName"]))

    combined = " | ".join(candidates)
    if not combined.strip():
        return None

    if specs:
        matched: list[CanonicalUnitSpec] = []
        # Check longest aliases first and also prioritize special institutes (like IBA-JU) if explicitly named
        for spec in specs:
            aliases = list(dict.fromkeys([*spec.aliases, spec.canonical_key, spec.unit_label]))
            for alias in sorted(aliases, key=len, reverse=True):
                if any(_alias_matches(c, alias) for c in candidates):
                    matched.append(spec)
                    break

        if not matched:
            return None
        # Special case: "Jahangirnagar University — IBA-JU" with "BBA — IBA-JU Admission Test" might match only iba_ju;
        # guard against combined text naming multiple distinct regular units in a single row check
        if len(matched) == 1:
            return matched[0]
        # If multiple specs matched because raw text literally refers to a special institute (e.g. IBA-JU) + something else, reject ambiguity unless it's specifically row matching
        return None

    for key, pat in GENERIC_UNIT_PATTERNS:
        if pat.search(combined):
            clean_label = str(raw_unit_text or (row.get("unit") if row else "") or key).strip()
            return CanonicalUnitSpec(canonical_key=key, unit_label=clean_label, aliases=(clean_label.lower(),))

    return None


def row_belongs_to_university_family(row: dict[str, Any], uni: dict[str, Any]) -> bool:
    """Match a data.js row to a canonical university record, including separate institute boxes like IBA-JU / RU IBA."""
    slug = str(uni.get("slug") or "").strip().lower()
    row_short = _normalize_text(row.get("universityShortName") or "")
    row_name = _normalize_text(row.get("universityName") or "")
    uni_short = _normalize_text(uni.get("shortName") or "")
    uni_name = _normalize_text(uni.get("name") or "")

    if row_short and uni_short and row_short == uni_short:
        return True
    if row_name and uni_name and (row_name == uni_name or row_name.startswith(uni_name.split("(")[0].strip())):
        return True

    if slug == "ju" and ("jahangirnagar" in row_name or "iba-ju" in row_short or "iba-ju" in row_name):
        return True
    if slug == "ru" and ("rajshahi university" in row_name or "ru iba" in row_short):
        return True

    allowed = [d.lower() for d in (uni.get("allowedDomains") or [])]
    if allowed:
        from urllib.parse import urlparse

        for u_field in ("officialUrl", "requirementsSource"):
            raw = str(row.get(u_field) or "")
            if raw:
                host = urlparse(raw).netloc.lower()
                clean = host[4:] if host.startswith("www.") else host
                if any(clean == d or clean.endswith("." + d) for d in allowed):
                    return True
    return False


def check_university_unit_completeness(
    uni: dict[str, Any],
    rows: list[dict[str, Any]],
    *,
    cycle_prefix: str | None = None,
) -> UnitCompletenessReport:
    """Verify whether all expected canonical units for a university exist and are verified (critical for JU's 6 boxes)."""
    slug = str(uni.get("slug") or "").strip().lower()
    specs = get_university_unit_specs(slug)
    if not specs:
        return UnitCompletenessReport(
            university_slug=slug,
            expected_count=0,
            verified_count=sum(1 for r in rows if row_belongs_to_university_family(r, uni)),
            complete=True,
        )

    matching_rows = [r for r in rows if isinstance(r, dict) and row_belongs_to_university_family(r, uni)]
    if cycle_prefix:
        expected_cycle = _cycle_key(cycle_prefix)
        matching_rows = [
            r for r in matching_rows
            if expected_cycle and _cycle_key(r.get("cycle")) == expected_cycle
        ]

    present_map: dict[str, dict[str, Any]] = {}
    for row in matching_rows:
        spec = resolve_canonical_unit(slug, str(row.get("unit") or ""), row=row)
        if spec:
            present_map[spec.canonical_key] = row

    present_keys: list[str] = []
    missing_keys: list[str] = []
    missing_labels: list[str] = []
    missing_regular: list[str] = []
    missing_iba_ju = False

    for spec in specs:
        if spec.canonical_key in present_map:
            present_keys.append(spec.canonical_key)
        else:
            missing_keys.append(spec.canonical_key)
            missing_labels.append(spec.unit_label)
            if spec.is_regular_unit:
                missing_regular.append(spec.unit_label)
            if spec.canonical_key == "iba_ju":
                missing_iba_ju = True

    warnings: list[str] = []
    if missing_keys:
        if slug == "ju":
            warnings.append(
                f"JU completeness check failed ({len(present_keys)}/{len(specs)} boxes present): missing {', '.join(missing_labels)}"
            )
        else:
            warnings.append(
                f"{uni.get('shortName') or slug} missing canonical unit(s): {', '.join(missing_labels)}"
            )

    return UnitCompletenessReport(
        university_slug=slug,
        expected_count=len(specs),
        verified_count=len(present_keys),
        present_keys=present_keys,
        missing_keys=missing_keys,
        missing_labels=missing_labels,
        missing_regular_units=missing_regular,
        missing_iba_ju=missing_iba_ju,
        complete=(len(missing_keys) == 0),
        warnings=warnings,
    )
