from __future__ import annotations

import re
from datetime import datetime
from html.parser import HTMLParser
from typing import Any, Callable
from urllib.parse import urljoin, urlparse
from urllib.request import Request, urlopen

from .registry import (
    ADMISSION_TEST_SIGNAL_RE,
    DHAKA_TZ,
    NON_TEST_SIGNAL_RE,
    classify_admission_test_eligibility,
    infer_allowed_domains,
    slugify_university,
)

DISCOVERY_DIRECTORY_URLS = (
    "https://ugc.gov.bd/",
    "https://ugc.portal.gov.bd/",
    "https://gstadmission.ac.bd/",
    "https://acas.edu.bd/",
)

BD_UNI_HOST_RE = re.compile(r"^[a-z0-9.-]+\.(?:ac|edu)\.bd$", re.I)
DISCOVERY_SKIP_HOSTS = {
    "ugc.gov.bd",
    "ugc.portal.gov.bd",
    "teletalk.com.bd",
    "educationboardresults.gov.bd",
    "moedu.gov.bd",
}


class _LinkExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._buf: list[str] = []
        self._text_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            attr_map = dict(attrs)
            href = (attr_map.get("href") or "").strip()
            if href:
                self._href = href
                self._buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._href is not None:
            label = re.sub(r"\s+", " ", "".join(self._buf)).strip()
            self.links.append((self._href, label))
            self._href = None
            self._buf = []

    def handle_data(self, data: str) -> None:
        if data:
            self._text_parts.append(data)
            if self._href is not None:
                self._buf.append(data)

    @property
    def page_text(self) -> str:
        return re.sub(r"\s+", " ", " ".join(self._text_parts)).strip()


def _default_fetch_text(url: str, timeout: int = 12) -> tuple[str, str]:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError(f"Only HTTPS discovery URLs are allowed: {url}")
    req = Request(
        url,
        headers={
            "User-Agent": "Admission-Date-Tracker/2.0 (+https://www.admissiontracker.site/)",
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        },
    )
    with urlopen(req, timeout=timeout) as resp:
        final_url = resp.geturl() or url
        raw = resp.read(2 * 1024 * 1024)
        return final_url, raw.decode("utf-8", errors="replace")


def _extract_links_and_text(html: str, base_url: str) -> tuple[list[tuple[str, str]], str]:
    parser = _LinkExtractor()
    parser.feed(html or "")
    resolved: list[tuple[str, str]] = []
    for href, label in parser.links:
        abs_url = urljoin(base_url, href)
        parsed = urlparse(abs_url)
        if parsed.scheme == "https" and parsed.netloc:
            resolved.append((abs_url, label))
    return resolved, parser.page_text


def _registered_domains(registry: dict[str, Any]) -> set[str]:
    known: set[str] = set()
    for uni in registry.get("universities") or []:
        for d in uni.get("allowedDomains") or []:
            known.add(str(d).lower())
        for field in ("websiteUrl", "admissionPortalUrl"):
            raw = uni.get(field)
            if raw:
                host = urlparse(str(raw)).netloc.lower()
                known.add(host[4:] if host.startswith("www.") else host)
    return known


def _domain_matches(host: str, known_domains: set[str]) -> bool:
    clean = host[4:] if host.startswith("www.") else host
    return any(clean == kd or clean.endswith("." + kd) or kd.endswith("." + clean) for kd in known_domains)


def verify_discovered_university(
    candidate_url: str,
    label: str,
    fetch_fn: Callable[[str], tuple[str, str]] = _default_fetch_text,
) -> dict[str, Any]:
    """Inspect a candidate university domain to verify official eligibility for undergraduate admission tests."""
    final_url, html = fetch_fn(candidate_url)
    links, page_text = _extract_links_and_text(html, final_url)
    title_match = re.search(r"<title[^>]*>(.*?)</title>", html or "", re.I | re.S)
    page_title = re.sub(r"\s+", " ", title_match.group(1)).strip() if title_match else ""
    name = label if len(label) >= 6 and not label.lower().startswith("http") else (page_title.split("|")[0].strip() or urlparse(final_url).netloc)
    name = re.sub(r"\s+", " ", name).strip()[:140]

    # Collect obvious admission / notice sub-links from homepage to confirm admission test conduct.
    admission_links = [
        u
        for u, lbl in links
        if urlparse(u).netloc == urlparse(final_url).netloc
        and re.search(r"admission|notice|circular|apply|ভর্তি|বিজ্ঞপ্তি", f"{u} {lbl}", re.I)
    ][:3]

    combined_text = page_text
    for sub_url in admission_links:
        try:
            _, sub_html = fetch_fn(sub_url)
            _, sub_text = _extract_links_and_text(sub_html, sub_url)
            combined_text += " " + sub_text
        except Exception:
            continue

    conducts, exclusion_reason = classify_admission_test_eligibility(name, combined_text)
    stripped_for_test = NON_TEST_SIGNAL_RE.sub(" ", combined_text)
    has_strong_test_signal = bool(ADMISSION_TEST_SIGNAL_RE.search(stripped_for_test))
    has_non_test_signal = bool(NON_TEST_SIGNAL_RE.search(combined_text))

    if has_non_test_signal and not has_strong_test_signal:
        conducts = False
        exclusion_reason = exclusion_reason or "Candidate website states GPA-only admission without admission test."

    verified = conducts and has_strong_test_signal
    host = urlparse(final_url).netloc.lower()
    base_host = host[4:] if host.startswith("www.") else host
    short_token = re.sub(r"\.(?:ac|edu)\.bd$", "", base_host).split(".")[-1].upper()[:10]
    inst_type = "Public" if base_host.endswith(".ac.bd") else "Private"

    return {
        "slug": slugify_university(name or short_token),
        "name": name,
        "shortName": short_token or "UNI",
        "institutionType": inst_type,
        "conductsAdmissionTest": conducts,
        "exclusionReason": exclusion_reason,
        "websiteUrl": f"https://{urlparse(final_url).netloc}/",
        "admissionPortalUrl": admission_links[0] if admission_links else final_url,
        "noticeBoardUrls": list(dict.fromkeys([final_url, *admission_links])),
        "allowedDomains": infer_allowed_domains([final_url, *admission_links]),
        "discoverySource": "auto-directory-discovery",
        "verificationStatus": "verified" if verified else ("excluded-non-test" if not conducts else "pending-review"),
        "monitoringEnabled": verified,
        "lastScannedAt": datetime.now(DHAKA_TZ).isoformat(timespec="seconds"),
        "lastSuccessAt": datetime.now(DHAKA_TZ).isoformat(timespec="seconds"),
        "lastStatus": "discovered" if verified else "excluded",
        "lastError": None,
        "consecutiveFailures": 0,
    }


def discover_and_verify_universities(
    registry: dict[str, Any],
    *,
    fetch_fn: Callable[[str], tuple[str, str]] = _default_fetch_text,
    directory_urls: tuple[str, ...] = DISCOVERY_DIRECTORY_URLS,
    max_candidates: int = 12,
) -> dict[str, Any]:
    """Scan official directories for newly eligible Bangladesh admission-test universities."""
    known_domains = _registered_domains(registry)
    known_slugs = {u["slug"] for u in (registry.get("universities") or []) if u.get("slug")}

    candidates: dict[str, str] = {}
    directory_errors: list[str] = []

    for dir_url in directory_urls:
        try:
            final_url, html = fetch_fn(dir_url)
            links, _ = _extract_links_and_text(html, final_url)
            for abs_url, label in links:
                host = urlparse(abs_url).netloc.lower()
                clean_host = host[4:] if host.startswith("www.") else host
                if not BD_UNI_HOST_RE.match(clean_host):
                    continue
                if any(clean_host == skip or clean_host.endswith("." + skip) for skip in DISCOVERY_SKIP_HOSTS):
                    continue
                if _domain_matches(clean_host, known_domains):
                    continue
                root_url = f"https://{host}/"
                if root_url not in candidates:
                    candidates[root_url] = label
        except Exception as exc:
            directory_errors.append(f"{dir_url}: {exc}")

    added: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    pending: list[dict[str, Any]] = []

    for root_url, label in list(candidates.items())[:max_candidates]:
        try:
            entry = verify_discovered_university(root_url, label, fetch_fn=fetch_fn)
            if entry["slug"] in known_slugs:
                continue
            known_slugs.add(entry["slug"])
            known_domains.update(entry.get("allowedDomains") or [])
            registry.setdefault("universities", []).append(entry)
            if entry["verificationStatus"] == "verified":
                added.append(entry)
            elif not entry["conductsAdmissionTest"]:
                excluded.append(entry)
            else:
                pending.append(entry)
        except Exception as exc:
            directory_errors.append(f"verify {root_url}: {exc}")

    registry["lastDiscoveryAt"] = datetime.now(DHAKA_TZ).isoformat(timespec="seconds")
    return {
        "checkedDirectories": len(directory_urls),
        "candidatesInspected": min(len(candidates), max_candidates),
        "newlyDiscovered": added,
        "newlyExcluded": excluded,
        "pendingVerification": pending,
        "errors": directory_errors,
    }
