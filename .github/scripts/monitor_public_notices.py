import argparse
import io
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urljoin, urlparse, urlunparse

import requests
from bs4 import BeautifulSoup

DATA_FILE = Path("data.js")
REGISTRY_FILE = Path("university-registry.json")
STATE_FILE = Path("notice-state.json")
NOTICES_FILE = Path("notices.js")
TIMEOUT = (8, 12)
PROBE_TIMEOUT = (4, 6)
MAX_DISCOVERY_PAGES = 8
MAX_ITEMS_PER_SOURCE = 12
SOURCE_TIME_BUDGET_SEC = 45.0
DEFAULT_MAX_RUNTIME_SEC = 540.0
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
HEADERS = {
    "User-Agent": "Admission-Tracker-Public-Notice-Monitor/2.1 (+https://www.admissiontracker.site/)",
    "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
}
SOURCE_FALLBACKS = {
    "ku.ac.bd": [
        "https://ku.ac.bd/notices",
        "https://ku.ac.bd/all-news",
    ],
    "admission.jnu.ac.bd": [
        "https://www.admission.jnu.ac.bd/",
        "https://www.admission.jnu.ac.bd/preliminary/advertisement/",
        "https://www.admission.jnu.ac.bd/preliminary/advertisement/e1c02afe22c4d6522a79dc6652cdd9b95c34e49b.jsp",
        "https://www.admission.jnu.ac.bd/preliminary/advertisement/b286beede20ebe41dad7d5854296a64321c2c2ab.jsp",
        "https://students.bd/en/notice/jagannath-university-undergraduate-admission-circular-2026-2027",
    ],
    "ugadmission.buet.ac.bd": [
        "https://students.bd/admission/buet-admission",
    ],
    "gstadmission.ac.bd": [
        "https://nstu.edu.bd/services/viewNotice",
        "https://www.nstu.edu.bd/services/viewNotice",
        "https://admission.pstu.ac.bd/Notices",
        "https://www.pstu.ac.bd/",
        "https://jkkniu.edu.bd/notice-board/admission",
    ],
}

ADMISSION_ONLY = re.compile(
    r"admission|undergraduate|honours|1st year|first year|circular|prospectus|guideline|"
    r"application|applicant|admit card|seat plan|merit list|migration|admission test|"
    r"exam date|test schedule|ভর্তি|স্নাতক|সম্মান|১ম বর্ষ|বিবিএ|বিজ্ঞপ্তি|নোটিশ|"
    r"ভর্তি পরীক্ষা|আবেদন|প্রবেশপত্র|মেধা|মাইগ্রেশন|পরীক্ষার তারিখ|পরীক্ষার সময়সূচি|গুচ্ছ|GST",
    re.I,
)
EXCLUDE_NON_UNDERGRAD = re.compile(
    r"post\s*graduate|postgraduate|phd|mphil/phd|\bm\.?\s*(?:phil|pharm|ed|sc|engg?|arch|com|ss)\b|"
    r"\bms\b|\bma\b|\bmds\b|\bmss\b|\bmba\b|\bemba\b|masters?|master of (?:science|education|pharmacy|arts|social science)|"
    r"মাস্টার\s+অব|মাস্টার্স|এম\.?\s*এড|এম\.?\s*এসসি|এম\.?\s*এস|এম\.?\s*এ(?:\s|$)|এমডিএস|এম\.?\s*ডিএস|এম\.?\s*ফিল|এম\.?\s*ফার্ম|এমফিল|এম\.ফিল|পিএইচডি|স্নাতকোত্তর|"
    r"scholarship|tender|procurement|recruitment|প্রকল্প\s+প্রস্তাব|প্রস্তাব\s+আহ্বান|ইউজিসি|দরপত্র|টেন্ডার|নিয়োগ|নিয়োগ|"
    r"job circular|course registration|convocation|sports|seminar|workshop|staff|teacher",
    re.I,
)
FOREIGN_ONLY = re.compile(r"foreign students?|international students?|foreign applicants?|international applicants?", re.I)
NAV_NOISE_RE = re.compile(
    r"\b(?:home\s+faq|how\s+to\s+apply\s+mphil/phd|skip\s+to\s+(?:main\s+)?content)\b",
    re.I,
)

def is_relevant_notice(title, summary="", allow_summary_cycle=False):
    title_text = normalize(title)
    summary_text = normalize(summary)
    current_cycle = re.search(
        r"2026\s*[-–/]\s*2027|2026\s*[-–/]\s*27|২০২৬\s*[-–/]\s*২০২৭|২০২৬\s*[-–/]\s*২৭",
        title_text, re.I
    )
    if not current_cycle and allow_summary_cycle:
        current_cycle = re.search(
            r"2026\s*[-–/]\s*2027|2026\s*[-–/]\s*27|২০২৬\s*[-–/]\s*২০২৭|২০২৬\s*[-–/]\s*২৭",
            summary_text, re.I
        )
    if not current_cycle:
        return False
    title_has_admission = bool(ADMISSION_ONLY.search(title_text))
    title_has_notice = bool(re.search(r"notice|circular|বিজ্ঞপ্তি|নোটিশ", title_text, re.I))
    summary_has_admission = bool(re.search(r"admission|undergraduate|ভর্তি|ভর্তি পরীক্ষা|স্নাতক|সম্মান|১ম বর্ষ", summary_text, re.I))
    if not title_has_admission and not (title_has_notice and summary_has_admission):
        return False
    if EXCLUDE_NON_UNDERGRAD.search(title_text) and not re.search(
        r"undergraduate|1st year|first year|honours|স্নাতক|সম্মান|১ম বর্ষ",
        title_text, re.I
    ):
        return False
    if FOREIGN_ONLY.search(title_text) or FOREIGN_ONLY.search(summary_text):
        return False
    if re.search(r"parent directory|name\s+last\s+modified|^prospectus$|^registration$|^resources$|^selection procedure$|^home(?:\s+admission\s+notices)?$|^read more$|portal$|admission portal|payment instructions|helpline|complaint|photo/selfie instructions|^faq$", title_text, re.I):
        return False
    return True

NOTICE_WORDS = re.compile(
    r"notice|notices|circular|admission|undergraduate|prospectus|guideline|"
    r"advertisement|announcement|important|ভর্তি|বিজ্ঞপ্তি|নোটিশ|নির্দেশিকা|"
    r"প্রজ্ঞাপন|সার্কুলার|ভর্তি পরীক্ষা|প্রবেশপত্র|পরীক্ষার তারিখ",
    re.I,
)
DATE_RE = re.compile(
    r"(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](2026|2027)(?!\d)|"
    r"(?<!\d)(2026|2027)[./-](\d{1,2})[./-](\d{1,2})(?!\d)|"
    r"\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|"
    r"জানুয়ারি|জানুয়ারি|ফেব্রুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর)\s*,?\s*(2026|2027)\b",
    re.I,
)
MONTHS = {
    "january":1,"february":2,"march":3,"april":4,"may":5,"june":6,"july":7,
    "august":8,"september":9,"october":10,"november":11,"december":12,
    "jan":1,"feb":2,"mar":3,"apr":4,"jun":6,"jul":7,"aug":8,"sep":9,"sept":9,"oct":10,"nov":11,"dec":12,
    "জানুয়ারি":1,"জানুয়ারি":1,"ফেব্রুয়ারি":2,"ফেব্রুয়ারি":2,"মার্চ":3,"এপ্রিল":4,
    "মে":5,"জুন":6,"জুলাই":7,"আগস্ট":8,"সেপ্টেম্বর":9,"অক্টোবর":10,"নভেম্বর":11,"ডিসেম্বর":12,
}

def _build_session():
    sess = requests.Session()
    sess.headers.update(HEADERS)
    try:
        from requests.adapters import HTTPAdapter
        from urllib3.util.retry import Retry
        # Retry budget is managed explicitly in fetch() so urllib3 and Python retries never multiply.
        retry = Retry(total=0, raise_on_status=False)
        adapter = HTTPAdapter(max_retries=retry, pool_connections=12, pool_maxsize=12)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
    except Exception:
        pass
    return sess

session = _build_session()

def normalize(s):
    return re.sub(r"\s+", " ", str(s or "").replace("\u200c", " ").replace("\u200d", " ")).strip()

def scrub_summary_noise(text, fallback=""):
    cleaned = NAV_NOISE_RE.sub(" ", normalize(text))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) < 25 and fallback:
        return normalize(fallback)
    return cleaned[:1200]

def load_rows():
    text = DATA_FILE.read_text(encoding="utf-8")
    m = re.search(r"window\.ADMISSION_EXAMS\s*=\s*(\[.*\]);?\s*$", text, re.S)
    if not m:
        raise RuntimeError("Cannot parse data.js")
    return json.loads(m.group(1))

def parse_date(text):
    for m in DATE_RE.finditer(normalize(text)):
        g = m.groups()
        try:
            if g[0]:
                d, mo, y = int(g[0]), int(g[1]), int(g[2])
                dt = datetime(y, mo, d)
                return dt.date().isoformat()
            if g[3]:
                y, mo, d = int(g[3]), int(g[4]), int(g[5])
                dt = datetime(y, mo, d)
                return dt.date().isoformat()
            if g[6]:
                dt = datetime(int(g[8]), MONTHS[g[7].lower()], int(g[6]))
                return dt.date().isoformat()
        except (ValueError, KeyError, TypeError):
            pass
    return ""

def publication_date(soup, response):
    # Prefer explicit publication metadata. Dates in page body text are usually
    # application deadlines or exam dates and must not be labelled as notice dates.
    candidates = []
    for meta in soup.find_all("meta"):
        key = str(meta.get("property") or meta.get("name") or meta.get("itemprop") or "").lower()
        if key in {
            "article:published_time", "date",
            "datepublished", "pubdate", "publishdate",
        }:
            candidates.append(meta.get("content", ""))
    for tag in soup.find_all("time"):
        candidates.append(tag.get("datetime") or tag.get("title") or tag.get_text(" ", strip=True))
    candidates.append(response.headers.get("Last-Modified", ""))
    for value in candidates:
        parsed = parse_date(value)
        if parsed:
            return parsed
    return ""


def clean_url(url):
    p = urlparse(url)
    path = re.sub(r"/+", "/", p.path or "/")
    return urlunparse((p.scheme.lower(), p.netloc.lower(), path.rstrip("/") or "/", "", p.query, ""))

def origin(url):
    p = urlparse(url)
    return f"{p.scheme}://{p.netloc}"

def is_third_party_source(url):
    host = urlparse(url).netloc.lower()
    return host == "students.bd" or host.endswith(".students.bd")


def source_label(university, url):
    host = urlparse(url).netloc.lower()
    if is_third_party_source(url):
        return f"Third-party source: {host} — verify with the official university portal"
    return f"{university} official source"

def fetch(url, max_attempts=2, timeout=TIMEOUT):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Unsupported URL scheme: {url}")

    last_exc = None
    for attempt in range(max_attempts):
        try:
            headers = dict(HEADERS)
            if attempt > 0:
                # Retry blocked official sources with a standard browser UA; keep TLS verification on.
                headers["User-Agent"] = (
                    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                )
            r = session.get(
                url,
                timeout=timeout,
                allow_redirects=True,
                verify=True,
                headers=headers,
            )
            if r.status_code in (403, 429, 500, 502, 503, 504) and attempt < max_attempts - 1:
                time.sleep(0.5 * (2 ** attempt))
                continue
            r.raise_for_status()
            try:
                content_len = int(r.headers.get("content-length") or 0)
            except (TypeError, ValueError):
                content_len = 0
            if content_len > MAX_RESPONSE_BYTES:
                raise ValueError(f"Response too large ({content_len} bytes) for {url}")
            if not r.encoding or r.encoding.lower() in ("iso-8859-1", "latin-1"):
                try:
                    r.encoding = r.apparent_encoding
                except Exception:
                    pass
            return r
        except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as exc:
            last_exc = exc
            if attempt < max_attempts - 1:
                time.sleep(0.5 * (2 ** attempt))
                continue
            raise
        except requests.exceptions.RequestException as exc:
            last_exc = exc
            raise
    raise last_exc or RuntimeError(f"Could not fetch {url}")

def parse_pdf(content):
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(content))
        return "\n".join((p.extract_text() or "") for p in reader.pages[:8])
    except Exception:
        return ""

def is_pdf(url, response=None):
    ctype = (response.headers.get("content-type", "") if response else "").lower()
    return "pdf" in ctype or urlparse(url).path.lower().endswith(".pdf")

def extract_pdf_item(url, response, university):
    text = parse_pdf(response.content)
    if not text.strip():
        return None
    lines = [normalize(x) for x in text.splitlines() if normalize(x)]
    title = next((x for x in lines[:25] if len(x) >= 12 and NOTICE_WORDS.search(x)), "")
    if not title:
        title = next((x for x in lines[:12] if len(x) >= 12), f"{university} admission notice")
    # Dates inside a PDF are commonly exam dates, not publication dates.
    # Use only the HTTP Last-Modified header; otherwise leave the date unknown.
    date = parse_date(response.headers.get("Last-Modified", ""))
    summary = scrub_summary_noise(" ".join(lines[:35]))
    if not is_relevant_notice(title, summary):
        return None
    source = source_label(university, url)
    return {
        "university": university,
        "title": title[:300],
        "date": date,
        "url": clean_url(url),
        "source": source,
        "summary": summary,
        "notify": not is_third_party_source(url),
        "generatedBy": "official-notice-monitor",
    }

def robots_sitemaps(base, deadline=None):
    urls = []
    robots_reachable = True
    try:
        r = fetch(origin(base) + "/robots.txt", max_attempts=1, timeout=PROBE_TIMEOUT)
        for line in r.text.splitlines():
            if line.lower().startswith("sitemap:"):
                urls.append(line.split(":", 1)[1].strip())
    except (requests.exceptions.Timeout, requests.exceptions.ConnectionError):
        robots_reachable = False
    except Exception:
        pass
    if urls:
        return list(dict.fromkeys(clean_url(x) for x in urls if x))[:2]
    if not robots_reachable or (deadline is not None and time.monotonic() >= deadline - 10):
        return []
    urls += [
        origin(base) + "/sitemap.xml",
        origin(base) + "/sitemap_index.xml",
    ]
    return list(dict.fromkeys(clean_url(x) for x in urls if x))

def sitemap_urls(url, limit=40, deadline=None):
    found = []
    try:
        if deadline is not None and time.monotonic() >= deadline - 6:
            return []
        r = fetch(url, max_attempts=1, timeout=PROBE_TIMEOUT)
        soup = BeautifulSoup(r.text, "xml")
        locs = [normalize(x.get_text()) for x in soup.find_all("loc")]
        nested = [x for x in locs if x.lower().endswith((".xml", ".xml.gz")) or "sitemap" in x.lower()]
        direct = [x for x in locs if x not in nested]
        found.extend(direct[:limit])
        for child in nested[:2]:
            if deadline is not None and time.monotonic() >= deadline - 6:
                break
            try:
                cr = fetch(child, max_attempts=1, timeout=PROBE_TIMEOUT)
                csoup = BeautifulSoup(cr.text, "xml")
                found.extend(
                    normalize(x.get_text())
                    for x in csoup.find_all("loc")[:max(10, limit // 3)]
                )
            except Exception:
                continue
    except Exception:
        pass
    return list(dict.fromkeys(clean_url(x) for x in found if x))[:limit]

def candidate_urls(seed, deadline=None):
    base = origin(seed)
    p = urlparse(seed)
    candidates = [seed, base]
    common = [
        "/notice","/notices","/notice-board","/news","/admission","/admission/notices",
        "/admission/notice","/admission/circular","/circular","/circulars",
        "/downloads","/download","/en/notice","/bn/notice","/en/notices","/bn/notices",
        "/student/notices","/student/notice","/index.php/student/notices",
    ]
    if "admission" in p.path.lower():
        common += [p.path, p.path.rstrip("/") + "/notices", p.path.rstrip("/") + "/notice"]
    for path in common:
        candidates.append(base + path)
    if deadline is None or time.monotonic() < deadline - 12:
        for sm in robots_sitemaps(seed, deadline=deadline):
            if deadline is not None and time.monotonic() >= deadline - 8:
                break
            candidates.extend(sitemap_urls(sm, 60, deadline=deadline))
    filtered = []
    for u in dict.fromkeys(clean_url(x) for x in candidates):
        low = u.lower()
        if u == clean_url(seed) or NOTICE_WORDS.search(low):
            filtered.append(u)
    return filtered[:MAX_DISCOVERY_PAGES]

def extract_html_items(url, response, university, follow_links=True):
    soup = BeautifulSoup(response.text, "html.parser")
    page_date = publication_date(soup, response)
    anchors = list(soup.find_all("a", href=True))

    # Remove navigation, footer, and chrome tags before extracting readable body text
    # so menu items like "Home FAQ MPhil/PhD Programs" never contaminate notice summaries.
    for tag in soup.find_all(["script", "style", "noscript", "nav", "footer", "header", "form", "aside"]):
        tag.decompose()
    main_node = soup.find("main") or soup.find("article") or soup.body or soup
    page_text = scrub_summary_noise(main_node.get_text(" ", strip=True))
    items = []

    page_title = ""
    h1 = soup.find("h1")
    if h1:
        page_title = normalize(h1.get_text(" ", strip=True))
    if not page_title and soup.title:
        page_title = normalize(soup.title.get_text(" ", strip=True))
    if page_title and is_relevant_notice(page_title, page_text[:2500], allow_summary_cycle=True):
        items.append({
            "university": university,
            "title": page_title[:300],
            "date": page_date,
            "url": clean_url(response.url),
            "source": source_label(university, response.url),
            "summary": page_text[:1200],
            "notify": not is_third_party_source(response.url),
            "generatedBy": "official-notice-monitor",
        })
    if not follow_links:
        return items, bool(NOTICE_WORDS.search(page_text))
    seen = set()

    pdf_budget = 4
    for a in anchors:
        href = clean_url(urljoin(response.url, a.get("href", "")))
        if urlparse(href).scheme not in ("http", "https"):
            continue
        label = normalize(a.get_text(" ", strip=True))
        blob = (label + " " + href).lower()
        if not (NOTICE_WORDS.search(blob) or ".pdf" in href.lower()):
            continue

        node = a
        context = []
        for _ in range(4):
            if not node:
                break
            context.append(normalize(node.get_text(" ", strip=True)))
            node = getattr(node, "parent", None)
        context_text = scrub_summary_noise(" ".join(x for x in context if x))
        title = label
        if len(title) < 8:
            for parent in context:
                if 8 <= len(parent) <= 500 and NOTICE_WORDS.search(parent):
                    title = parent
                    break
        date = page_date
        key = (href, title.lower())
        if key in seen:
            continue
        seen.add(key)

        if ".pdf" in href.lower() and pdf_budget > 0:
            try:
                pdf_budget -= 1
                pr = fetch(href)
                item = extract_pdf_item(href, pr, university)
                if item:
                    if date and not item["date"]:
                        item["date"] = date
                    items.append(item)
                    continue
            except Exception as exc:
                print(f"PDF notice fetch failed for {href}: {exc}")

        if title and len(title) >= 8 and is_relevant_notice(title, context_text):
            items.append({
                "university": university,
                "title": title[:300],
                "date": date,
                "url": href,
                "source": source_label(university, href),
                "summary": context_text[:1200],
                "notify": not is_third_party_source(href),
                "generatedBy": "official-notice-monitor",
            })

    return items, bool(NOTICE_WORDS.search(page_text))

def source_health_flags(fetched, notice_pages, source_items):
    """Separate source reachability from whether a current notice was found."""
    return {
        "healthy": int(fetched or 0) > 0,
        "hasNotices": int(notice_pages or 0) > 0 or bool(source_items),
    }


def build_sources(rows, registry_data=None):
    """Build notice feeds from the canonical active exam-taking university registry.

    data.js officialUrl values are application links, not reliable notice-board
    feeds. The registry's noticeBoardUrls are the canonical crawl seeds.
    """
    if registry_data is None:
        try:
            registry_data = json.loads(REGISTRY_FILE.read_text(encoding="utf-8"))
        except Exception:
            registry_data = None

    if isinstance(registry_data, dict):
        registry_sources = []
        for university in registry_data.get("universities", []):
            if university.get("monitoringEnabled", True) is False:
                continue
            if university.get("conductsAdmissionTest", True) is False:
                continue
            raw_urls = university.get("noticeBoardUrls") or []
            if not raw_urls:
                raw_urls = [
                    university.get("admissionPortalUrl"),
                    university.get("websiteUrl"),
                ]
            urls = []
            for raw_url in raw_urls:
                url = clean_url(str(raw_url or ""))
                parsed = urlparse(url)
                if parsed.scheme in {"http", "https"} and parsed.netloc and url not in urls:
                    urls.append(url)
            if not urls:
                continue
            registry_sources.append({
                "university": university.get("name") or university.get("shortName") or "University",
                "seed": urls[0],
                "fallbackSeeds": urls[1:3],
                "institutionType": university.get("institutionType", "Public"),
                "slug": university.get("slug", ""),
                "allowedDomains": list(university.get("allowedDomains") or []),
            })
        if registry_sources:
            return registry_sources

    # Compatibility fallback for older/local checkouts without a usable registry.
    grouped = {}
    for row in rows:
        admission_type = str(row.get("admissionType", "")).strip()
        if not admission_type:
            continue
        url = row.get("officialUrl")
        if not url:
            continue
        key = origin(url).lower()
        entry = grouped.setdefault(
            key,
            {
                "university": row.get("universityName", "University"),
                "seed": url,
                "institutionType": "Private" if "private" in admission_type.lower() else (
                    "International" if "international" in admission_type.lower() else "Public"
                ),
            },
        )
        name = str(row.get("universityName", ""))
        if name and len(name) < len(entry["university"]):
            entry["university"] = name
    aliases = {
        "jnu - unit a":"Jagannath University",
        "du - iba unit":"University of Dhaka","du - science unit (a unit)":"University of Dhaka",
        "du - arts, law & social science (b unit)":"University of Dhaka","du - fine arts unit (f unit)":"University of Dhaka",
        "du - business studies unit (c unit)":"University of Dhaka","ru - b unit":"University of Rajshahi",
        "ru - c unit":"University of Rajshahi","ru - a unit":"University of Rajshahi",
        "cu - unit c":"University of Chittagong","cu - unit a":"University of Chittagong",
        "cu - sub-unit b1":"University of Chittagong","cu - sub-unit b2":"University of Chittagong",
        "cu - unit b":"University of Chittagong","cu - unit d":"University of Chittagong",
        "cu - sub-unit d1":"University of Chittagong",
    }
    for entry in grouped.values():
        entry["university"] = aliases.get(entry["university"].lower(), entry["university"])
    return list(grouped.values())

def load_state():
    if not STATE_FILE.exists():
        return {"knownUrls": [], "sourceHealth": {}}
    try:
        data = json.loads(STATE_FILE.read_text(encoding="utf-8"))
        return {
            "knownUrls": list(data.get("knownUrls", [])),
            "sourceHealth": dict(data.get("sourceHealth", {})),
        }
    except Exception:
        return {"knownUrls": [], "sourceHealth": {}}

def load_notices():
    if not NOTICES_FILE.exists():
        return []
    text = NOTICES_FILE.read_text(encoding="utf-8")
    m = re.search(r"window\.ADMISSION_NOTICES\s*=\s*(\[.*\]);?\s*$", text, re.S)
    return json.loads(m.group(1)) if m else []

def notice_key(n):
    u = clean_url(n.get("url", "")) if n.get("url") else ""
    return ("url", u.lower()) if u else (
        "manual", str(n.get("university","")).lower(), str(n.get("title","")).lower(), str(n.get("date",""))
    )

def valid_external_notice(n):
    url = str(n.get("url", ""))
    if not url:
        return True
    host = urlparse(url).netloc.lower()
    if host != "students.bd" and not host.endswith(".students.bd"):
        return True
    title = normalize(n.get("title", "")).lower()
    name = normalize(n.get("university", "")).lower()
    aliases = {
        "buet": ("buet", "বাংলাদেশ প্রকৌশল বিশ্ববিদ্যালয়", "bangladesh university of engineering"),
        "jagannath university": ("jagannath", "জগন্নাথ", "jnu", "জবি"),
        "gst cluster — 20 public universities": ("gst", "গুচ্ছ", "general, science & technology"),
    }
    terms = aliases.get(name)
    if terms:
        return any(term.lower() in title for term in terms)
    significant = [x for x in re.split(r"[^a-z0-9অ-হ]+", name) if len(x) >= 4]
    return bool(significant and any(x in title for x in significant))

def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--report-file", default="", help="Optional JSON path for structured run telemetry")
    parser.add_argument(
        "--max-runtime",
        type=float,
        default=DEFAULT_MAX_RUNTIME_SEC,
        help="Soft overall wall-clock budget in seconds before finishing cleanly",
    )
    args = parser.parse_args(argv)

    started_at = datetime.now(timezone.utc)
    overall_deadline = time.monotonic() + max(15.0, float(args.max_runtime))
    rows = load_rows()
    sources = build_sources(rows)
    state = load_state()
    existing = load_notices()
    existing_by_key = {notice_key(n): n for n in existing}
    all_items = []
    health = {}
    failures = []
    timed_out_sources = []
    budget_exceeded = False

    def check_source(source):
        name, seed = source["university"], source["seed"]
        key = origin(seed).lower()
        source_deadline = min(overall_deadline, time.monotonic() + SOURCE_TIME_BUDGET_SEC)
        seeds = [seed] + list(source.get("fallbackSeeds", [])) + SOURCE_FALLBACKS.get(urlparse(seed).netloc.lower(), [])
        candidates = []
        primary_origin = origin(seed).lower()
        for seed_url in seeds:
            if time.monotonic() >= source_deadline:
                break
            # Cross-domain fallbacks (for example a public archive used when a
            # university blocks automated requests) are checked only at the
            # exact URL supplied. Never crawl the fallback site's unrelated
            # pages and misattribute them to the university.
            if origin(seed_url).lower() != primary_origin:
                candidates.append(clean_url(seed_url))
            else:
                candidates.extend(candidate_urls(seed_url, deadline=source_deadline))
        candidates = list(dict.fromkeys(candidates))[:MAX_DISCOVERY_PAGES * max(1, len(seeds))]
        source_items = []
        fetched = 0
        notice_pages = 0
        errors = 0
        for url in candidates:
            if time.monotonic() >= source_deadline:
                break
            try:
                r = fetch(url)
                fetched += 1
                if is_pdf(url, r):
                    item = extract_pdf_item(url, r, name)
                    if item:
                        source_items.append(item)
                    continue
                items, has_notice_text = extract_html_items(url, r, name, follow_links=(origin(url).lower() == key))
                notice_pages += int(has_notice_text)
                source_items.extend(items)
            except Exception:
                errors += 1

        unique = {}
        for item in source_items:
            k = notice_key(item)
            old = unique.get(k)
            if not old or (item.get("date","") > old.get("date","")):
                unique[k] = item
        source_items = list(unique.values())
        source_items.sort(key=lambda x: (x.get("date",""), x.get("title","")), reverse=True)
        health_flags = source_health_flags(fetched, notice_pages, source_items)
        return key, {
            "university": name,
            "institutionType": source.get("institutionType", "Public"),
            "seed": seed,
            "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "candidatePages": len(candidates),
            "pagesFetched": fetched,
            "noticePagesFound": notice_pages,
            "noticesExtracted": len(source_items),
            "requestErrors": errors,
            **health_flags,
        }, source_items

    # Public and private universities are monitored concurrently so one slow/blocked
    # institution cannot starve the rest of the monitoring cycle.
    pool = ThreadPoolExecutor(max_workers=min(6, max(1, len(sources))))
    future_map = {pool.submit(check_source, source): source for source in sources}
    try:
        remaining = max(1.0, overall_deadline - time.monotonic())
        for future in as_completed(future_map, timeout=remaining):
            key, report, source_items = future.result()
            health[key] = report
            if not report["healthy"]:
                failures.append(f'{report["university"]} ({report["seed"]})')
            all_items.extend(source_items[:MAX_ITEMS_PER_SOURCE])
    except TimeoutError:
        budget_exceeded = True
        for future, src in future_map.items():
            if not future.done():
                future.cancel()
                label = f'{src["university"]} ({src["seed"]})'
                timed_out_sources.append(label)
                failures.append(f"{label} [budget timeout]")
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    healthy_sources = sum(1 for item in health.values() if item.get("healthy"))
    if failures:
        print("SOURCE HEALTH WARNING (feed continues):")
        for item in failures:
            print(" -", item)

    if len(sources) > 0 and healthy_sources == 0:
        completed_at = datetime.now(timezone.utc)
        report_payload = {
            "jobName": "notice-monitor",
            "startedAt": started_at.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "completedAt": completed_at.isoformat(timespec="seconds").replace("+00:00", "Z"),
            "durationSec": round((completed_at - started_at).total_seconds(), 2),
            "status": "failed",
            "budgetExceeded": budget_exceeded,
            "timedOutSources": len(timed_out_sources),
            "sourcesChecked": len(sources),
            "healthySources": 0,
            "unhealthySources": len(failures),
            "sourcesWithNotices": 0,
            "noticesExtracted": 0,
            "noticesSaved": len(existing),
            "errors": failures[:20],
        }
        if args.report_file:
            Path(args.report_file).write_text(json.dumps(report_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("MONITOR_REPORT_JSON=" + json.dumps(report_payload, ensure_ascii=False))
        raise SystemExit("All notice sources failed health checks; refusing to mark total outage as success.")

    # Never delete manual notices. Auto notices are keyed by canonical URL.
    manual = [
        n for n in existing
        if not n.get("url") and (
            n.get("generatedBy") in ("admission-date-check", "court-status-monitor")
            or is_relevant_notice(n.get("title", ""), n.get("summary", ""), allow_summary_cycle=True)
            or (
                str(n.get("university", "")).lower() == "admission tracker"
                and "supreme court" in str(n.get("title", "")).lower()
            )
        )
    ]
    auto = {notice_key(n): n for n in existing if n.get("url")}
    for item in all_items:
        if not is_relevant_notice(item.get("title",""), item.get("summary","")):
            continue
        key = notice_key(item)
        previous = existing_by_key.get(key) or auto.get(key)
        if previous and previous.get("manualReview"):
            # Keep human-reviewed summary, source label and notification choice;
            # still accept a fresh title and publication date from the official source.
            for field in ("summary", "source", "notify", "important"):
                if field in previous:
                    item[field] = previous[field]
            item["manualReview"] = True
        if previous and not item.get("date") and previous.get("date"):
            item["date"] = previous["date"]
        auto[key] = item
    auto = {
        k: v for k, v in auto.items()
        if is_relevant_notice(v.get("title",""), v.get("summary",""))
        and valid_external_notice(v)
    }
    merged = manual + sorted(auto.values(), key=lambda x: (x.get("date",""), x.get("university",""), x.get("title","")), reverse=True)
    merged = merged[:60]

    state["knownUrls"] = sorted(set(
        [str(x).rstrip("/").lower() for x in state.get("knownUrls", []) if x]
        + [clean_url(x.get("url","")).lower() for x in all_items if x.get("url")]
    ))
    state["sourceHealth"] = health
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    NOTICES_FILE.write_text(
        "window.ADMISSION_NOTICES = " + json.dumps(merged, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )
    public_count = sum(1 for s in sources if s.get("institutionType") != "Private")
    private_count = sum(1 for s in sources if s.get("institutionType") == "Private")
    print(f"Institutions monitored: {len(sources)} ({public_count} public/international, {private_count} private)")
    print(f"Official notice candidates extracted: {len(all_items)}")
    print(f"Notice records saved: {len(merged)}")
    for key, value in health.items():
        print(f"SOURCE [{value.get('institutionType','Public')}] {value['university']}: fetched={value['pagesFetched']}/{value['candidatePages']} notices={value['noticesExtracted']} healthy={value['healthy']}")

    completed_at = datetime.now(timezone.utc)
    report_payload = {
        "jobName": "notice-monitor",
        "startedAt": started_at.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "completedAt": completed_at.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "durationSec": round((completed_at - started_at).total_seconds(), 2),
        "status": "partial" if failures else "ok",
        "budgetExceeded": budget_exceeded,
        "timedOutSources": len(timed_out_sources),
        "sourcesChecked": len(sources),
        "healthySources": healthy_sources,
        "unhealthySources": len(failures),
        "sourcesWithNotices": sum(1 for item in health.values() if item.get("hasNotices")),
        "noticesExtracted": len(all_items),
        "noticesSaved": len(merged),
        "errors": failures[:20],
    }
    if args.report_file:
        Path(args.report_file).write_text(json.dumps(report_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("MONITOR_REPORT_JSON=" + json.dumps(report_payload, ensure_ascii=False))
    return report_payload

if __name__ == "__main__":
    main()
