import argparse
import os
import io
import json
import re
import hashlib
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, date, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from urllib.parse import urljoin, urlparse, urlunparse, quote_plus

import requests
from bs4 import BeautifulSoup

DATA_FILE = Path("data.js")
TIMEOUT = (10, 20)
MAX_LINKED_PDFS = 8
MAX_LINKED_REQUIREMENT_PAGES = 5
MAX_FETCHES_PER_SOURCE = 18
SOURCE_TIME_BUDGET_SEC = 60.0
DEFAULT_MAX_RUNTIME_SEC = 720.0
MAX_RESPONSE_BYTES = 10 * 1024 * 1024
CYCLE_START = date(2026, 11, 1)
CYCLE_END = date(2027, 12, 31)
HEADERS = {
    "User-Agent": "Admission-Date-Tracker/2.0 (+https://www.admissiontracker.site/)"
}

MONTHS = {
    "january": 1, "february": 2, "march": 3, "april": 4,
    "may": 5, "june": 6, "july": 7, "august": 8,
    "september": 9, "october": 10, "november": 11, "december": 12,
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "sept": 9, "oct": 10,
    "nov": 11, "dec": 12,
}

BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
BANGLA_MONTHS = {
    "জানুয়ারি": 1, "জানুয়ারি": 1, "ফেব্রুয়ারি": 2, "ফেব্রুয়ারি": 2,
    "মার্চ": 3, "এপ্রিল": 4, "মে": 5, "জুন": 6, "জুলাই": 7,
    "আগস্ট": 8, "সেপ্টেম্বর": 9, "অক্টোবর": 10, "নভেম্বর": 11, "ডিসেম্বর": 12,
}

CONTEXT_RE = re.compile(
    r"admission|admissions|admission test|entrance|written test|exam|examination|"
    r"undergraduate|ভর্তি|ভর্তি পরীক্ষা|পরীক্ষা|প্রবেশিকা|application|deadline|"
    r"application deadline|আবেদন|শেষ তারিখ|unit|ইউনিট",
    re.I,
)

EXAM_RE = re.compile(
    r"admission\s*(test|exam|examination)|entrance\s*(test|exam)|"
    r"written\s*(test|exam|examination)|exam\s*(date|schedule)|"
    r"ভর্তি\s*পরীক্ষা|প্রবেশিকা\s*পরীক্ষা|পরীক্ষার\s*তারিখ",
    re.I,
)

EXAM_DATE_LABEL_RE = re.compile(
    r"admission\s*(?:written\s*)?(?:test|exam|examination)|"
    r"entrance\s*(?:test|exam)|written\s*(?:test|exam|examination)|"
    r"(?:test|exam|examination)\s*(?:date|schedule|scheduled)|"
    r"(?:date|schedule)\s*(?:of\s+)?(?:admission\s+)?(?:test|exam|examination)|"
    r"ভর্তি\s*পরীক্ষা|পরীক্ষার\s*তারিখ|পরীক্ষা\s*(?:অনুষ্ঠিত|হবে)",
    re.I,
)

NON_EXAM_DATE_LABEL_RE = re.compile(
    r"application\s*(?:open|start|end|close|deadline|submission)|"
    r"last\s*date\s*to\s*apply|fee\s*(?:payment|deadline)|payment\s*deadline|"
    r"date\s+of\s+(?:written\s+)?result|result\s*date|viva|final\s*result|"
    r"admission\s*(?:&|and)\s*registration|registration\s*date|waiting\s*list|"
    r"orientation|class\s*starts|"
    r"আবেদনের\s*(?:শেষ|শুরু)|আবেদন\s*(?:শেষ|শুরু)|ফলাফল|ভাইভা|মেধা\s*তালিকা",
    re.I,
)

POSTGRAD_CONTEXT_RE = re.compile(
    r"post\s*graduate|postgraduate|m\.?(?:sc|eng|arch)|m\.engg|m\.arch|mba|emba|mphil|phd|"
    r"masters?|master\s+degree|ms\b|pg\b|এম\.?(?:এসসি|ইঞ্জিনিয়ারিং)|স্নাতকোত্তর",
    re.I,
)

POSTPONED_OR_CANCELLED_RE = re.compile(
    r"(?:admission\s*(?:test|exam|examination|schedule)|ভর্তি\s*পরীক্ষা|পরীক্ষা)[^.!?।]{0,80}"
    r"\b(?:postponed|deferred|rescheduled|cancelled|canceled|suspended\s+until\s+further\s+notice)\b|"
    r"(?:admission\s*(?:test|exam|examination)|ভর্তি\s*পরীক্ষা)[^.!?।]{0,80}"
    r"(?:স্থগিত\s+করা\s+হয়েছে|স্থগিত\s+করা\s+হয়েছে|পিছানো\s+হয়েছে|বাতিল\s+করা\s+হয়েছে|পুনঃনির্ধারিত)",
    re.I,
)

DATE_PATTERNS = [
    re.compile(r"(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](2026|2027)(?!\d)"),
    re.compile(r"(?<!\d)(2026|2027)[./-](\d{1,2})[./-](\d{1,2})(?!\d)"),
    re.compile(
        r"\b(\d{1,2})\s+("
        + "|".join(MONTHS)
        + r")\s*,?\s*(2026|2027)\b", re.I
    ),
    re.compile(
        r"\b("
        + "|".join(MONTHS)
        + r")\s+(\d{1,2}),?\s+(2026|2027)\b", re.I
    ),
]

def _build_session():
    sess = requests.Session()
    sess.headers.update(HEADERS)
    try:
        from requests.adapters import HTTPAdapter
        from urllib3.util.retry import Retry
        # Retry budget is managed explicitly in request_source() so retries never multiply.
        retry = Retry(total=0, raise_on_status=False)
        adapter = HTTPAdapter(max_retries=retry, pool_connections=12, pool_maxsize=12)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
    except Exception:
        pass
    return sess

session = _build_session()


def repair_mojibake(text):
    value = str(text or "")
    for _ in range(2):
        suspicious = sum(value.count(ch) for ch in ("à", "â", "ã", "¤", "¦", "§", "©", "®", "°", "±", "²", "³", "´", "µ", "¶", "·", "¸", "¹", "º", "»", "¼", "½", "¾", "¿", ""))
        if suspicious < 3:
            break
        best = value
        best_score = suspicious
        for encoding in ("latin1", "cp1252"):
            try:
                candidate = value.encode(encoding).decode("utf-8")
            except (UnicodeEncodeError, UnicodeDecodeError):
                continue
            candidate_suspicious = sum(candidate.count(ch) for ch in ("à", "â", "ã", "¤", "¦", "§", "©", "®", "°", "±", "²", "³", "´", "µ", "¶", "·", "¸", "¹", "º", "»", "¼", "½", "¾", "¿", ""))
            if candidate_suspicious < best_score:
                best = candidate
                best_score = candidate_suspicious
        if best == value:
            break
        value = best
    return value

def normalize(text):
    return repair_mojibake(text).translate(BANGLA_DIGITS).replace("\u200c", " ").replace("\u200d", " ")


def load_data():
    text = DATA_FILE.read_text(encoding="utf-8")
    m = re.search(r"window\.ADMISSION_EXAMS\s*=\s*(\[.*\]);?\s*$", text, re.S)
    if not m:
        raise RuntimeError("Could not parse data.js")
    return json.loads(m.group(1))


def save_data(rows):
    DATA_FILE.write_text(
        "window.ADMISSION_EXAMS = "
        + json.dumps(rows, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )


def parse_pdf(content):
    try:
        from circular_pipeline.pdf_ocr import extract_pdf_content
        res = extract_pdf_content(content, allow_gemini_ocr=False)
        if res.text:
            return res.text
    except Exception:
        pass

    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(content))
        text = "\n".join((page.extract_text() or "") for page in reader.pages)
    except Exception as exc:
        raise RuntimeError(f"PDF text extraction unavailable: {exc}") from exc

    if len(text.strip()) >= 180 and re.search(r"\d", text):
        return text

    try:
        import fitz
        import pytesseract
        doc = fitz.open(stream=content, filetype="pdf")
        pages = []
        for page in doc[:20]:
            pix = page.get_pixmap(matrix=fitz.Matrix(2.0, 2.0), alpha=False)
            image = pix.tobytes("png")
            pages.append(pytesseract.image_to_string(image, lang="eng+ben"))
        ocr_text = "\n".join(pages)
        return (text + "\n" + ocr_text).strip()
    except Exception:
        return text


SOURCE_FALLBACKS = {
    "dgme.teletalk.com.bd": [
        "https://dgme.gov.bd/",
    ],
    "admission.mist.ac.bd": [
        "https://mic.mist.ac.bd/notices",
        "https://www.mist.ac.bd/",
    ],
    "admissions.northsouth.edu": [
        "https://www.northsouth.edu/",
        "https://apply.northsouth.edu/",
    ],
    "www.iub.edu.bd": [
        "https://iub.ac.bd/",
        "https://iub.ac.bd/admissions/undergraduate-admissions",
    ],
    "www.bracu.ac.bd": [
        "https://www.bracu.ac.bd/admission-test-results-notice-spring-2027",
        "https://www.bracu.ac.bd/",
    ],
    "admission.kuet.ac.bd": [
        "https://kuet.ac.bd/",
    ],
    "admission.iutoic-dhaka.edu": [
        "https://admission.iutoic-dhaka.edu/notice",
        "https://www.iutoic-dhaka.edu/",
    ],
    "application.ru.ac.bd": [
        "https://admission.ru.ac.bd/",
        "https://www.ru.ac.bd/notices/",
    ],
    "admission.seu.edu.bd": [
        "https://seu.edu.bd/admission-and-promotion-office",
        "https://seu.edu.bd/public/admissions",
    ],
    "gstadmission.ac.bd": [
        "https://admission.just.edu.bd/Home/Index",
        "https://www.nstu.edu.bd/services/viewNotice",
    ],
}

def request_source(url, max_attempts=2, deadline=None):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Unsupported URL scheme for source request: {url}")

    candidates = [url]
    host = parsed.netloc.lower()
    candidates.extend(SOURCE_FALLBACKS.get(host, []))

    last_error = None
    browser_headers = {
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,bn;q=0.8",
        "Referer": url,
        "Connection": "keep-alive",
    }

    for candidate in list(dict.fromkeys(candidates)):
        if urlparse(candidate).scheme not in ("http", "https"):
            continue
        if deadline is not None and time.monotonic() >= deadline:
            break
        for attempt in range(max_attempts):
            if deadline is not None and time.monotonic() >= deadline:
                break
            try:
                headers = dict(browser_headers)
                headers["Referer"] = candidate
                headers["User-Agent"] = HEADERS["User-Agent"]
                if attempt > 0:
                    # Some official university sites reject non-browser User-Agent strings.
                    # Retry once with a standard browser UA; TLS verification remains enabled.
                    headers["User-Agent"] = (
                        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    )
                r = session.get(
                    candidate,
                    timeout=TIMEOUT,
                    allow_redirects=True,
                    verify=True,
                    headers=headers,
                )
                if r.status_code in (403, 429, 500, 502, 503, 504) and attempt < max_attempts - 1:
                    time.sleep(0.6 * (2 ** attempt))
                    continue
                r.raise_for_status()
                try:
                    content_len = int(r.headers.get("content-length") or 0)
                except (TypeError, ValueError):
                    content_len = 0
                if content_len > MAX_RESPONSE_BYTES:
                    raise ValueError(f"Response too large ({content_len} bytes) for {candidate}")
                if "students.bd" in urlparse(r.url).netloc.lower():
                    r.encoding = "utf-8"
                elif not r.encoding or r.encoding.lower() in ("iso-8859-1", "latin-1"):
                    try:
                        r.encoding = r.apparent_encoding
                    except Exception:
                        pass
                return r
            except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as exc:
                last_error = exc
                if attempt < max_attempts - 1:
                    time.sleep(0.6 * (2 ** attempt))
                    continue
            except requests.exceptions.RequestException as exc:
                last_error = exc
                break

    raise last_error or RuntimeError(f"Could not fetch source: {url}")


def fetch(url, deadline=None):
    r = request_source(url, deadline=deadline)
    ctype = r.headers.get("content-type", "").lower()
    final_url = r.url
    if "pdf" in ctype or final_url.lower().split("?")[0].endswith(".pdf"):
        text = parse_pdf(r.content)
        return normalize(text), final_url, [], []
    soup = BeautifulSoup(r.text, "html.parser")
    pdfs = []
    requirement_pages = []
    for a in soup.find_all("a", href=True):
        href = urljoin(final_url, a["href"])
        label = a.get_text(" ", strip=True)
        if urlparse(href).scheme not in ("http", "https"):
            continue
        low = f"{href} {label}".lower()
        if ".pdf" in href.lower() or "pdf" in label.lower() or "notice" in label.lower():
            pdfs.append(href)
        if re.search(r"requirement|eligibility|eligible|qualification|minimum requirement|ভর্তির যোগ্যতা|যোগ্যতা", low, re.I):
            requirement_pages.append(href)
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    return (
        normalize(soup.get_text(" ", strip=True)),
        final_url,
        list(dict.fromkeys(pdfs))[:MAX_LINKED_PDFS],
        list(dict.fromkeys(requirement_pages))[:MAX_LINKED_REQUIREMENT_PAGES],
    )


def extract_dates(text):
    text = normalize(text)
    found = []
    for rx in DATE_PATTERNS:
        for m in rx.finditer(text):
            try:
                groups = m.groups()
                if len(groups) == 3 and groups[0].isdigit() and len(groups[0]) == 4:
                    y, mo, d = int(groups[0]), int(groups[1]), int(groups[2])
                elif len(groups) == 3 and groups[2].isdigit() and len(groups[2]) == 4:
                    d_or_month, second, y = groups
                    if d_or_month.isdigit():
                        d, mo = int(d_or_month), int(second)
                    else:
                        d, mo = int(second), MONTHS[d_or_month.lower()]
                    y = int(y)
                else:
                    continue
                dt = datetime(y, mo, d)
            except (ValueError, KeyError):
                continue

            left = max(0, m.start() - 140)
            right = min(len(text), m.end() + 50)
            ctx = text[left:right]
            before = text[max(0, m.start() - 140):m.start()]
            after = text[m.end():min(len(text), m.end() + 50)]
            strength = 1
            if not NON_EXAM_DATE_LABEL_RE.search(before[-100:]) and (
                EXAM_DATE_LABEL_RE.search(before[-140:]) or EXAM_DATE_LABEL_RE.search(after[:50])
            ):
                strength = 3
            if CONTEXT_RE.search(ctx):
                found.append((dt.date().isoformat(), strength, ctx))

    # Bangla month + year dates, including Bengali month names.
    month_union = {**MONTHS, **BANGLA_MONTHS}
    month_rx = re.compile(
        r"(\d{1,2})\s+(" + "|".join(map(re.escape, month_union)) + r")\s+(2026|2027)",
        re.I,
    )
    for m in month_rx.finditer(text):
        try:
            d, month, y = int(m.group(1)), m.group(2), int(m.group(3))
            dt = datetime(y, month_union[month.lower()], d)
        except (ValueError, KeyError):
            continue
        left = max(0, m.start() - 140)
        right = min(len(text), m.end() + 50)
        ctx = text[left:right]
        before = text[max(0, m.start() - 140):m.start()]
        after = text[m.end():min(len(text), m.end() + 50)]
        strength = 1
        if not NON_EXAM_DATE_LABEL_RE.search(before[-100:]) and (
            EXAM_DATE_LABEL_RE.search(before[-140:]) or EXAM_DATE_LABEL_RE.search(after[:50])
        ):
            strength = 3
        if CONTEXT_RE.search(ctx):
            found.append((dt.date().isoformat(), strength, ctx))

    unique = {}
    for date, strength, ctx in found:
        if date not in unique or strength > unique[date][0]:
            unique[date] = (strength, ctx)
    return [(d, s, c) for d, (s, c) in unique.items()]


def source_text(url, deadline=None):
    source_deadline = deadline if deadline is not None else (time.monotonic() + SOURCE_TIME_BUDGET_SEC)
    page_text, final_url, pdf_links, requirement_links = fetch(url, deadline=source_deadline)
    texts = [(page_text, final_url)]
    seen = {final_url}
    fetches_used = 1

    # Follow explicit official requirement/eligibility links. This is important
    # for sites such as NSU where dates and requirements live on separate pages.
    for req_url in requirement_links:
        if req_url in seen or fetches_used >= MAX_FETCHES_PER_SOURCE or time.monotonic() >= source_deadline:
            continue
        seen.add(req_url)
        try:
            fetches_used += 1
            req_text, req_final, req_pdfs, _ = fetch(req_url, deadline=source_deadline)
            if req_text.strip():
                texts.append((req_text, req_final))
            for pdf_url in req_pdfs:
                if pdf_url in seen or fetches_used >= MAX_FETCHES_PER_SOURCE or time.monotonic() >= source_deadline:
                    continue
                seen.add(pdf_url)
                try:
                    fetches_used += 1
                    pdf_text, pdf_final, _, _ = fetch(pdf_url, deadline=source_deadline)
                    if pdf_text.strip():
                        texts.append((pdf_text, pdf_final))
                except Exception:
                    continue
        except Exception:
            continue

    for pdf_url in pdf_links:
        if pdf_url in seen or fetches_used >= MAX_FETCHES_PER_SOURCE or time.monotonic() >= source_deadline:
            continue
        seen.add(pdf_url)
        try:
            fetches_used += 1
            pdf_text, pdf_final, _, _ = fetch(pdf_url, deadline=source_deadline)
            if pdf_text.strip():
                texts.append((pdf_text, pdf_final))
        except Exception:
            continue
    return texts


def row_keywords(row):
    unit = normalize(str(row.get("unit", ""))).lower()
    words = re.findall(r"[a-z]{4,}", unit)
    stop = {"undergraduate", "admission", "spring", "trimester", "session", "batch", "except", "most", "programs"}
    return [w for w in words if w not in stop][:6]



REQUIREMENT_RE = re.compile(
    r"eligib|eligibility|eligible|admission requirements?|requirements?|"
    r"qualification|qualifications|minimum gpa|minimum grade|academic requirement|"
    r"ভর্তির যোগ্যতা|যোগ্যতা|ভর্তির শর্ত|শর্তাবলি|প্রয়োজনীয়তা|প্রয়োজনীয়তা|"
    r"এসএসসি|এইচএসসি|সমমান|জিপিএ",
    re.I,
)

REQUIREMENT_NEGATIVE_RE = re.compile(
    r"application deadline|last date to apply|application closes|"
    r"admission test date|exam date|exam schedule|"
    r"আবেদনের শেষ|আবেদন শেষ|পরীক্ষার তারিখ|পরীক্ষা অনুষ্ঠিত",
    re.I,
)

GROUP_TERMS = {
    "science": re.compile(r"\bscience\b|বিজ্ঞান", re.I),
    "business": re.compile(r"\bbusiness(?: studies)?\b|commerce|ব্যবসায়|ব্যবসায়", re.I),
    "humanities": re.compile(r"\bhumanities\b|arts|মানবিক", re.I),
    "madrasa": re.compile(r"\bmadrasa\b|alim|মাদ্রাসা|আলিম", re.I),
    "technical": re.compile(r"\btechnical\b|vocational|কারিগরি|ভোকেশনাল", re.I),
    "oLevelALevel": re.compile(r"o[- ]?level|a[- ]?level|igcse|ial|gce", re.I),
}

GENERIC_REQUIREMENT_TEXTS = {
    "Check universities' website for more information.",
    "Check the university's official website for information about other or special qualifications.",
    "O-Level/A-Level applicants must satisfy the university's published equivalent-qualification and equivalence requirements. Check the official admission guideline for the exact subject, grade and equivalence rules.",
}

NOISE_REQUIREMENT_RE = re.compile(
    r"skip to (?:main )?content|useful links|important links|quick links|"
    r"students information|upcoming students|notices search notices|"
    r"graduate admission|post\s*graduate|postgraduate program|master of science|"
    r"\bmscse\b|\bm\.?\s*sc\.?\s*eng|doctor of philosophy|\bphd\b|dissertation|"
    r"reputed journal|all rights reserved|edusoft consultants|"
    r"select\s+pass\s+year|check\s+info\s+cancel|days\s+hours\s+minutes\s+seconds|^seconds\s+eligibility|"
    r"apply\s+now\s+login|login\s+home\s+circular|something\s+went\s+wrong|official\s+web\s+site\s*-|"
    r"dealing\s+(?:the\s+)?unfair\s+means|new\s+bus\s+schedule|\bread\s+more\s+\d{2}\s+[a-z]{3}\s+20\d{2}\b|"
    r"contact[_\s]*phone|close\s*×|হেল্প ডেস্ক|ঠিকানাঃ|ডিন অফিস",
    re.I,
)


def _normalize_source_url(url):
    return str(url or "").strip().rstrip("/").lower()


def _is_field_manually_overridden(row, field_name):
    manual_overrides = row.get("manualOverrides")
    if isinstance(manual_overrides, dict) and manual_overrides.get(field_name):
        return True
    fp = row.get("fieldProvenance")
    if isinstance(fp, dict):
        entry = fp.get(field_name)
        if isinstance(entry, dict) and (entry.get("activeSource") == "manual" or entry.get("overrideActive")):
            return True
    return False


def _is_confirmed_exact_exam_date(row):
    exam_date = str(row.get("examDate") or "").strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}(?:\s+to\s+\d{4}-\d{2}-\d{2})?$", exam_date):
        return False
    status = str(row.get("examDateStatus") or "").strip().lower()
    dtype = str(row.get("examDateType") or "").strip().lower()
    fp = row.get("fieldProvenance")
    conf = fp.get("examDate", {}).get("confidence") if isinstance(fp, dict) and isinstance(fp.get("examDate"), dict) else None
    return status == "confirmed" and dtype in ("exact", "final", "written", "mcq") and (conf is None or float(conf) >= 0.70)


def _sync_exam_date_bounds(row, new_date):
    m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:\s+to\s+(\d{4}-\d{2}-\d{2}))?$", str(new_date or "").strip())
    if not m:
        return
    row["examDateStart"] = m.group(1)
    row["examDateEnd"] = m.group(2) or m.group(1)


def normalize_requirement_text(text):
    text = normalize(text)
    text = re.sub(r"\s+", " ", text).strip(" -–—:;,.")
    return text


def is_noisy_requirement(text):
    value = normalize_requirement_text(text)
    if not value:
        return True
    if NOISE_REQUIREMENT_RE.search(value):
        return True
    if POSTGRAD_CONTEXT_RE.search(value) and not re.search(
        r"undergraduate|1st year|first year|b\.?sc|honours|bba|mbbs|bds|স্নাতক|সম্মান|১ম বর্ষ",
        value,
        re.I,
    ):
        return True
    return False


def requirement_hash(text):
    return hashlib.sha256(normalize_requirement_text(text).lower().encode("utf-8")).hexdigest()


def requirement_candidates(text):
    text = normalize(text)
    # HTML pages become mostly one long line after BeautifulSoup extraction,
    # while PDFs normally retain line breaks. Sentence splitting works for both.
    sentences = re.split(r"(?<=[.!?।])\s+|\n+", text)
    sentences = [s.strip() for s in sentences if s.strip()]
    candidates = []

    for i, sentence in enumerate(sentences):
        if not REQUIREMENT_RE.search(sentence):
            continue
        if REQUIREMENT_NEGATIVE_RE.search(sentence) and not re.search(
            r"eligib|qualification|requirement|minimum gpa|minimum grade|যোগ্যতা|সমমান",
            sentence,
            re.I,
        ):
            continue

        start = max(0, i - 1)
        end = min(len(sentences), i + 4)
        block = " ".join(sentences[start:end])
        block = normalize_requirement_text(block)

        if len(block) < 70 or len(block) > 3000:
            continue
        if is_noisy_requirement(block):
            continue

        score = 100
        if re.search(r"eligib|eligibility|eligible", block, re.I):
            score += 35
        if re.search(r"requirement|qualification", block, re.I):
            score += 30
        if re.search(r"minimum gpa|minimum grade|gpa|grade|ssc|hsc|equivalent", block, re.I):
            score += 30
        if re.search(r"ভর্তির যোগ্যতা|যোগ্যতা|সমমান|জিপিএ|এসএসসি|এইচএসসি", block, re.I):
            score += 30
        if len(block) > 500:
            score += 10

        candidates.append((score, block))

    # De-duplicate overlapping sentence windows.
    unique = {}
    for score, block in candidates:
        key = re.sub(r"\W+", " ", block.lower()).strip()
        if key not in unique or score > unique[key][0]:
            unique[key] = (score, block)

    return list(unique.values())

def choose_requirement(row, texts):
    current = normalize_requirement_text(row.get("requirements", ""))
    keywords = row_keywords(row)
    candidates = []

    for text, source_url in texts:
        source_domain = urlparse(source_url).netloc.lower().removeprefix("www.")
        official_domain = urlparse(row.get("officialUrl", "")).netloc.lower().removeprefix("www.")
        allowed_domains = {official_domain}
        if official_domain == "dgme.teletalk.com.bd":
            allowed_domains.add("dgme.gov.bd")
        if official_domain.endswith(".mist.ac.bd"):
            allowed_domains.add("mist.ac.bd")
        if official_domain == "www.iub.edu.bd":
            allowed_domains.add("admission.iub.edu.bd")
        if official_domain == "gstadmission.ac.bd":
            allowed_domains.update({"admission.just.edu.bd", "www.nstu.edu.bd"})
        if official_domain and source_domain and source_domain not in allowed_domains:
            continue

        for score, block in requirement_candidates(text):
            low = block.lower()
            if keywords:
                matched = sum(1 for word in keywords if word in low)
                score += min(60, matched * 15)

            # Prefer an explicit requirements/eligibility section over a
            # random sentence that merely mentions "eligible".
            if re.search(r"eligibility criteria|admission requirements|minimum qualifications", low, re.I):
                score += 45

            candidates.append((score, block, source_url))

    if not candidates:
        return None

    # Compare candidates after whitespace/punctuation normalization.
    candidates.sort(key=lambda x: (-x[0], -len(x[1])))
    best = candidates[0]

    # Never replace an existing detailed requirement with a much shorter
    # fragment produced by a weak extraction.
    if current and len(best[1]) < max(80, int(len(current) * 0.45)):
        return None

    # If two different high-scoring requirement blocks conflict, leave the
    # record unchanged rather than guessing which unit/program they describe.
    if len(candidates) > 1:
        second = candidates[1]
        n1 = normalize_requirement_text(best[1]).lower()
        n2 = normalize_requirement_text(second[1]).lower()
        if n1 != n2 and best[0] - second[0] < 25:
            return None

    if current and requirement_hash(current) == requirement_hash(best[1]):
        return None

    return best[1], best[2]

def extract_group_requirement_candidates(text):
    out = {}
    for score, block in requirement_candidates(text):
        for group, rx in GROUP_TERMS.items():
            if rx.search(block):
                out.setdefault(group, []).append((score, block))
    return out

def choose_group_requirements(row, texts):
    groups = row.get("requirementsByGroup")
    if not isinstance(groups, dict):
        return {}

    found = {}
    for text, source_url in texts:
        source_domain = urlparse(source_url).netloc.lower().removeprefix("www.")
        official_domain = urlparse(row.get("officialUrl", "")).netloc.lower().removeprefix("www.")
        allowed_domains = {official_domain}
        if official_domain == "dgme.teletalk.com.bd":
            allowed_domains.add("dgme.gov.bd")
        if official_domain.endswith(".mist.ac.bd"):
            allowed_domains.add("mist.ac.bd")
        if official_domain == "www.iub.edu.bd":
            allowed_domains.add("admission.iub.edu.bd")
        if official_domain == "gstadmission.ac.bd":
            allowed_domains.update({"admission.just.edu.bd", "www.nstu.edu.bd"})
        if official_domain and source_domain and source_domain not in allowed_domains:
            continue

        for group, items in extract_group_requirement_candidates(text).items():
            for score, block in items:
                score += 30
                if group in ("science", "business", "humanities"):
                    score += 10
                found.setdefault(group, []).append((score, block, source_url))

    updates = {}
    for group, old in groups.items():
        if group not in found:
            continue
        candidates = sorted(found[group], key=lambda x: (-x[0], -len(x[1])))
        best = candidates[0]

        # Only auto-update a group when the official source clearly contains
        # that group's eligibility language. Avoid replacing a verified group
        # rule with a generic "eligible" sentence.
        if not re.search(
            r"eligib|eligibility|minimum gpa|minimum grade|qualification|"
            r"যোগ্যতা|জিপিএ|সমমান|এসএসসি|এইচএসসি",
            best[1],
            re.I,
        ):
            continue

        if len(best[1]) < 60:
            continue

        old_text = normalize_requirement_text((old or {}).get("text", ""))
        if old_text in GENERIC_REQUIREMENT_TEXTS:
            changed = True
        else:
            changed = requirement_hash(old_text) != requirement_hash(best[1])

        if changed:
            updates[group] = {
                "eligible": old.get("eligible") if isinstance(old, dict) else None,
                "text": best[1],
            }

    return updates

def choose_exam_date(row, texts):
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    candidates = []
    current = row.get("examDate")
    keywords = row_keywords(row)

    # A scheduled admission test cannot precede the application closing date.
    # Some official homepages contain multiple date labels in nearby text; this
    # guard prevents an application/deadline date from replacing the exam date.
    deadline_dates = re.findall(r"\d{4}-\d{2}-\d{2}", str(row.get("applicationDeadline") or ""))
    application_deadline = None
    if deadline_dates:
        try:
            application_deadline = max(
                datetime.strptime(value, "%Y-%m-%d").date() for value in deadline_dates
            )
        except ValueError:
            application_deadline = None

    for text, source_url in texts:
        source_domain = urlparse(source_url).netloc.lower().removeprefix("www.")
        official_domain = urlparse(row.get("officialUrl", "")).netloc.lower().removeprefix("www.")
        allowed_domains = {official_domain}
        if official_domain == "dgme.teletalk.com.bd":
            allowed_domains.add("dgme.gov.bd")
        if official_domain.endswith(".mist.ac.bd"):
            allowed_domains.add("mist.ac.bd")
        if official_domain == "www.iub.edu.bd":
            allowed_domains.add("admission.iub.edu.bd")
        if official_domain == "gstadmission.ac.bd":
            allowed_domains.update({"admission.just.edu.bd", "www.nstu.edu.bd"})
        if official_domain and source_domain and source_domain not in allowed_domains:
            continue

        for date_value, strength, ctx in extract_dates(text):
            try:
                candidate_date = datetime.strptime(date_value, "%Y-%m-%d").date()
            except ValueError:
                continue

            # Never auto-publish a date outside the current admission cycle
            # or a date that has already passed when the checker is running.
            if candidate_date < today or candidate_date < CYCLE_START or candidate_date > CYCLE_END:
                continue

            # Keep the existing application window intact: do not accept an
            # exam date that falls before the final application deadline.
            if application_deadline and candidate_date < application_deadline:
                continue

            # Automatic replacement requires explicit admission-test context.
            if strength < 3:
                continue

            ctx_low = ctx.lower()
            # Do not let a postgraduate notice overwrite an undergraduate
            # admission record. This specifically prevents pages that list
            # M.Sc./M.Engg./MBA/PhD tests alongside undergraduate admissions
            # from being mistaken for the tracker record.
            unit_low = normalize(str(row.get("unit", ""))).lower()
            if POSTGRAD_CONTEXT_RE.search(ctx) and not POSTGRAD_CONTEXT_RE.search(unit_low):
                continue

            # Generic undergraduate records need undergraduate/admission context
            # in the same source window; this avoids unrelated department tests.
            if "undergraduate" in unit_low or re.search(r"undergraduate|স্নাতক|১ম বর্ষ|first year", unit_low, re.I):
                if not re.search(r"undergraduate|স্নাতক|১ম বর্ষ|first year|bachelor|admission test", ctx, re.I):
                    continue

            score = 300
            if current and date_value == current:
                score += 40
            if keywords:
                matched = sum(1 for word in keywords if word in ctx_low)
                score += min(60, matched * 15)

            # Deadline/application dates are common false positives. Penalize
            # heavily unless the same context explicitly names an exam/test.
            if ("application deadline" in ctx_low or "application closes" in ctx_low
                    or "last date to apply" in ctx_low) and not EXAM_RE.search(ctx):
                score -= 250

            # Prefer dates near the existing cycle year, but do not let the
            # old value override a clearly published changed date.
            if current and re.match(r"^\d{4}-", str(current)):
                if date_value[:4] == str(current)[:4]:
                    score += 10

            candidates.append((score, date_value, source_url, ctx))

    if not candidates:
        return None

    candidates.sort(key=lambda x: (-x[0], x[1]))
    best = candidates[0]

    # Require a strong margin when several different exam dates are found.
    if len(candidates) > 1 and candidates[0][0] == candidates[1][0] and candidates[0][1] != candidates[1][1]:
        return None

    return best[1], best[2], best[3]

NOTICE_FEED_URL = "https://students.bd/en/notice"
NOTICE_TARGETS = {
    # Dhaka universities in the tracker.
    "dhaka university": "Dhaka University",
    "university of dhaka": "Dhaka University",
    "jagannath university": "Jagannath University",
    "jnu": "Jagannath University",
    "jahangirnagar university": "Jahangirnagar University",
    "bup": "Bangladesh University of Professionals",
    "bangladesh university of professionals": "Bangladesh University of Professionals",
    "aiub": "AIUB",
    "american international university": "AIUB",
    "brac university": "BRAC University",
    "north south university": "North South University",
    "nsu": "North South University",
    "east west university": "East West University",
    "united international university": "United International University",
    "ulab": "ULAB",
    "green university": "Green University of Bangladesh",
    "iub": "Independent University, Bangladesh",
    "uiu": "United International University",
    "united international university": "United International University",
    "aust": "Ahsanullah University of Science and Technology",
    "ahsanullah university": "Ahsanullah University of Science and Technology",
    "green university": "Green University of Bangladesh",
    "gub": "Green University of Bangladesh",
    "international islamic university chittagong": "International Islamic University Chittagong",
    "iiuc": "International Islamic University Chittagong",

    # Engineering / technology universities in the tracker.
    "buet": "BUET",
    "ruet": "RUET",
    "cuet": "CUET",
    "kuet": "KUET",
    "mist": "MIST",
    "iut": "IUT",
    "duet": "DUET",
    "butex": "BUTEX",

    # Medical admission sources in the tracker.
    "dgme": "Medical Admission",
    "medical admission": "Medical Admission",
    "mbbs": "Medical Admission",
    "bds": "Medical Admission",
    "bangladesh medical university": "Bangladesh Medical University",
    "bmu": "Bangladesh Medical University",

    # Divisional / regional public universities in the tracker.
    "rajshahi university": "Rajshahi University",
    "ru admission": "Rajshahi University",
    "ru-admission": "Rajshahi University",
    "cu admission": "Chittagong University",
    "cu-admission": "Chittagong University",
    "gst admission": "GST Cluster — 20 Public Universities",
    "gst-admission": "GST Cluster — 20 Public Universities",
    "university of rajshahi": "Rajshahi University",
    "chittagong university": "Chittagong University",
    "university of chittagong": "Chittagong University",
    "khulna university": "Khulna University",
    "barishal university": "University of Barishal",
    "barisal university": "University of Barishal",
    "begum rokeya university": "Begum Rokeya University",
    "comilla university": "Comilla University",
    "cumilla university": "Comilla University",
    "shahjalal university": "SUST",
    "sust": "SUST",
    "jkkniu": "Jatiya Kabi Kazi Nazrul Islam University",
    "hajee mohammad danesh": "HSTU",
    "hstu": "HSTU",
    "patuakhali science": "Patuakhali Science and Technology University",
    "pstu": "PSTU",
    "mawlana bhashani": "MBSTU",
    "mbstu": "MBSTU",
}

def notice_university(title):
    low = normalize(title).lower()
    for key, label in sorted(NOTICE_TARGETS.items(), key=lambda x: -len(x[0])):
        if key in low:
            return label
    return None

def extract_notice_summary(url):
    try:
        r = request_source(url)
        soup = BeautifulSoup(r.text, "html.parser")
        selectors = [
            "article",
            "[class*='notice-content']",
            "[class*='entry-content']",
            "[class*='post-content']",
            "[class*='article-content']",
            "main",
        ]
        for selector in selectors:
            node = soup.select_one(selector)
            if not node:
                continue
            for tag in node(["script", "style", "noscript", "nav", "footer", "form"]):
                tag.decompose()
            text = normalize(node.get_text(" ", strip=True))
            text = re.sub(r"\s+", " ", text).strip()
            if len(text) >= 80:
                return text[:1200]

        meta = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
        if meta and meta.get("content"):
            text = normalize(meta.get("content", "")).strip()
            if text:
                return text[:1200]
    except Exception as exc:
        print(f"Notice summary failed for {url}: {exc}")
    return ""

def add_curated_notice(notice):
    path = Path("notices.js")
    existing = []
    if path.exists():
        try:
            text = path.read_text(encoding="utf-8")
            match = re.search(r"window\.ADMISSION_NOTICES\s*=\s*(\[.*?\])\s*;?\s*$", text, re.S)
            existing = json.loads(match.group(1)) if match else []
        except Exception as exc:
            print(f"Curated notice parse failed: {exc}")
    key = notice_key(notice)
    if any(notice_key(item) == key for item in existing):
        return False
    existing.append(notice)
    existing.sort(key=lambda x: x.get("date", ""), reverse=True)
    path.write_text(
        "window.ADMISSION_NOTICES = "
        + json.dumps(existing[:60], ensure_ascii=False, indent=2)
        + ";\n",
        encoding="utf-8",
    )
    return True

def load_existing_notices():
    path = Path("notices.js")
    if not path.exists():
        return []
    try:
        text = path.read_text(encoding="utf-8")
        match = re.search(r"window\.ADMISSION_NOTICES\s*=\s*(\[.*?\])\s*;?\s*$", text, re.S)
        return json.loads(match.group(1)) if match else []
    except Exception as exc:
        print(f"Existing notice parse failed: {exc}")
        return []

def normalize_notice_url(url):
    raw = str(url or "").strip().rstrip("/")
    if not raw:
        return ""
    parsed = urlparse(raw)
    path = re.sub(r"^/(?:en|bn)(?=/)", "", parsed.path)
    return urlunparse((parsed.scheme.lower(), parsed.netloc.lower(), path, "", parsed.query, ""))

def notice_key(item):
    url = normalize_notice_url(item.get("url", ""))
    if url:
        return ("url", url.lower())
    return (
        "manual",
        normalize(str(item.get("university", ""))).lower(),
        normalize(str(item.get("title", ""))).lower(),
        str(item.get("date", "")),
    )

NOTICE_STATE_FILE = Path("notice-state.json")

def load_notice_state():
    if not NOTICE_STATE_FILE.exists():
        return {"knownUrls": []}
    try:
        data = json.loads(NOTICE_STATE_FILE.read_text(encoding="utf-8"))
        urls = data.get("knownUrls", [])
        return {"knownUrls": list(dict.fromkeys(str(u).rstrip("/").lower() for u in urls if u))}
    except Exception as exc:
        print(f"Notice state parse failed: {exc}")
        return {"knownUrls": []}

def save_notice_state(urls):
    NOTICE_STATE_FILE.write_text(
        json.dumps({"knownUrls": sorted(set(str(u).rstrip("/").lower() for u in urls if u))}, ensure_ascii=False, indent=2)
        + "\n",
        encoding="utf-8",
    )

NOTICE_SOURCE_URLS = [
    "https://students.bd/en/notice",
    "https://students.bd/en/category/admission",
    "https://students.bd/en/admission",
    "https://students.bd/en/",
]

# Official admission/notice pages for tracker institutions whose notices may not
# be mirrored reliably by students.bd. These are checked in addition to the
# aggregator feed; a failure on one source must never stop the others.
OFFICIAL_NOTICE_SOURCES = [
    {"university": "BUET", "url": "https://ugadmission.buet.ac.bd/"},
    {"university": "Dhaka University", "url": "https://admission.eis.du.ac.bd/en/"},
    {"university": "Rajshahi University", "url": "https://admission.ru.ac.bd/index.php/student/notices"},
    {"university": "Khulna University", "url": "https://admission.ku.ac.bd/"},
    {"university": "KUET", "url": "https://admission.kuet.ac.bd/"},
    {"university": "AUST", "url": "https://admission.aust.edu/notice/"},
    {"university": "Jagannath University", "url": "https://www.admission.jnu.ac.bd/preliminary/advertisement/"},
    {"university": "RUET", "url": "https://admission.ruet.ac.bd/notices/"},
]

def extract_notice_page(url):
    try:
        r = request_source(url)
        soup = BeautifulSoup(r.text, "html.parser")
        title = ""
        h1 = soup.find("h1")
        if h1:
            title = normalize(h1.get_text(" ", strip=True))
        if not title and soup.title:
            title = normalize(soup.title.get_text(" ", strip=True))
        date_value = ""

        # Prefer explicit publication/update metadata over dates mentioned
        # inside application/exam schedules.
        date_candidates = []
        for meta_name in [
            ("property", "article:published_time"),
            ("property", "article:modified_time"),
            ("name", "date"),
            ("name", "pubdate"),
            ("name", "publish-date"),
            ("name", "published_time"),
            ("name", "modified_time"),
        ]:
            node = soup.find("meta", attrs={meta_name[0]: meta_name[1]})
            if node and node.get("content"):
                date_candidates.append(node.get("content", "").strip())

        for script in soup.find_all("script", type="application/ld+json"):
            try:
                payload = json.loads(script.string or script.get_text())
                stack = payload if isinstance(payload, list) else [payload]
                for obj in stack:
                    if not isinstance(obj, dict):
                        continue
                    for key in ("datePublished", "dateModified", "dateCreated"):
                        if obj.get(key):
                            date_candidates.append(str(obj[key]))
            except Exception:
                continue

        last_modified = r.headers.get("Last-Modified", "")
        if last_modified:
            date_candidates.append(last_modified)

        for raw in date_candidates:
            match = re.search(r"(20\d{2})[-/](1[0-2]|0?[1-9])[-/](3[01]|[12]\d|0?[1-9])(?!\d)", str(raw))
            if match:
                try:
                    dt = datetime(int(match.group(1)), int(match.group(2)), int(match.group(3)))
                    date_value = dt.date().isoformat()
                    break
                except ValueError:
                    pass

        for label in ("published", "publication", "updated", "last updated", "প্রকাশিত"):
            if date_value:
                break
            text = normalize(soup.get_text(" ", strip=True))
            match = re.search(
                rf"{re.escape(label)}\s*[:\-]?\s*(20\d{{2}})[-/](1[0-2]|0?[1-9])[-/](3[01]|[12]\d|0?[1-9])(?!\d)",
                text,
                re.I,
            )
            if match:
                try:
                    dt = datetime(int(match.group(1)), int(match.group(2)), int(match.group(3)))
                    date_value = dt.date().isoformat()
                    break
                except ValueError:
                    pass

        content_root = soup.find("main") or soup.find("article") or soup.body or soup
        for tag in content_root.find_all(["script", "style", "noscript", "nav", "footer", "header", "form"]):
            tag.decompose()
        body_text = normalize(content_root.get_text(" ", strip=True))
        body_text = re.sub(r"\s+", " ", body_text).strip()
        summary = body_text[:1200] if len(body_text) >= 80 else ""
        return {
            "title": title,
            "date": date_value,
            "summary": summary,
        }
    except Exception as exc:
        print(f"Notice page extraction failed for {url}: {exc}")
        return {"title": "", "date": "", "summary": ""}

def extract_official_notice_items(source):
    items = []
    try:
        r = request_source(source["url"])
        soup = BeautifulSoup(r.text, "html.parser")
        base = r.url
        seen = set()

        # Treat the source page itself as a candidate when it is an admission
        # portal, then inspect linked notices/PDFs. Do not require /notice/ in
        # the URL: many university portals use arbitrary routes or PDF links.
        candidates = [(base, soup)]
        for a in soup.find_all("a", href=True):
            href = urljoin(base, a["href"]).rstrip("/")
            if href in seen or href == base.rstrip("/"):
                continue
            label = normalize(a.get_text(" ", strip=True))
            low = (label + " " + href).lower()
            if not re.search(r"notice|circular|guideline|prospectus|admission|ভর্তি|বিজ্ঞপ্তি|নির্দেশ|prospect", low, re.I):
                continue
            if not (".pdf" in href.lower() or re.search(r"notice|circular|guideline|prospectus|advertisement", low, re.I)):
                continue
            seen.add(href)
            try:
                meta = extract_notice_page(href)
                if meta.get("title"):
                    items.append({
                        "university": source["university"],
                        "title": meta["title"],
                        "date": meta.get("date", ""),
                        "url": normalize_notice_url(href),
                        "source": source["university"] + " official admission source",
                        "summary": meta.get("summary", ""),
                        "notify": True,
                    })
            except Exception as exc:
                print(f"Official notice candidate failed for {source['university']}: {href}: {exc}")

        # If no linked item was extracted, still record a source-health failure
        # rather than inventing a notice from the portal homepage.
        if not items:
            print(f"OFFICIAL SOURCE: no extractable notice items for {source['university']} ({source['url']})")
        return items[:12]
    except Exception as exc:
        print(f"OFFICIAL SOURCE FAILED: {source['university']} ({source['url']}): {exc}")
        return []


def update_notice_feed():
    try:
        existing = load_existing_notices()
        existing_by_url = {
            normalize_notice_url(n.get("url", "")).lower(): n
            for n in existing if n.get("url")
        }
        state = load_notice_state()
        known_urls = set(state.get("knownUrls", []))
        items = []
        seen = set()

        for source_url in NOTICE_SOURCE_URLS:
            try:
                r = request_source(source_url)
                soup = BeautifulSoup(r.text, "html.parser")
            except Exception as exc:
                print(f"Notice source failed for {source_url}: {exc}")
                continue

            source_path = urlparse(source_url).path.rstrip("/").lower()
            source_is_admission_hub = source_path in ("/en/admission", "/bn/admission", "/admission")
            for a in soup.find_all("a", href=True):
                href = urljoin(r.url, a["href"]).rstrip("/")
                if href in seen:
                    continue

                path = urlparse(href).path.lower()
                if source_is_admission_hub:
                    if "/admission/" not in path or path.endswith("/admission"):
                        continue
                else:
                    if "/notice/" not in path:
                        continue

                # The admission hub uses a generic "Apply" anchor. Resolve
                # the university from the surrounding card instead of the
                # anchor text alone.
                context_nodes = []
                node = a
                for _ in range(7):
                    if not node:
                        break
                    context_nodes.append(node)
                    node = getattr(node, "parent", None)

                parent_text = " ".join(
                    normalize(n.get_text(" ", strip=True)) for n in context_nodes
                )
                anchor_text = normalize(a.get_text(" ", strip=True))
                title = anchor_text
                for n in context_nodes:
                    heading = n.find(["h1", "h2", "h3", "h4"]) if hasattr(n, "find") else None
                    if heading:
                        candidate_title = normalize(heading.get_text(" ", strip=True))
                        if len(candidate_title) >= 8:
                            title = candidate_title
                            break

                # Never use the full card/site navigation text for
                # university matching: it contains generic links such as
                # "Medical Admission" and can misclassify unrelated notices.
                university = notice_university(title + " " + href)
                meta = extract_notice_page(href)
                if not university:
                    resolved_title = meta.get("title", "")
                    university = notice_university(resolved_title + " " + href)
                    if university:
                        title = resolved_title or title
                if not university:
                    continue

                # A broken admission-hub link (e.g. a stale slug redirecting
                # to students.bd/404) must never become a fake notice.
                if source_is_admission_hub and not meta.get("title"):
                    print(f"Skipping unresolved admission page: {href}")
                    continue

                seen.add(href)

                if meta.get("title"):
                    title = meta["title"]
                if not title or len(title) < 8:
                    title = f"{university} admission update 2026-27"

                canonical_href = normalize_notice_url(href)
                previous = existing_by_url.get(canonical_href.lower())
                date_value = meta.get("date", "")
                if not date_value and previous and not source_is_admission_hub:
                    date_value = str(previous.get("date", ""))
                # Do not invent a publication date for admission landing
                # pages. A missing date sorts the fallback source lower than
                # verified dated notices and avoids fake "today" notices.
                if not date_value:
                    date_value = ""
                is_new_source_notice = canonical_href.lower() not in known_urls
                items.append({
                    "university": university,
                    "title": title,
                    "date": date_value,
                    "url": canonical_href,
                    "source": "students.bd",
                    "summary": meta.get("summary", ""),
                    "notify": bool(previous.get("notify", True)) if previous else is_new_source_notice,
                })

                if len(items) >= 40:
                    break

            if len(items) >= 40:
                break

        # Check institution-owned admission/notice sources as a second
        # independent layer. This is the critical path for notices such as the
        # BUET 2026-27 circular, which may never appear on students.bd.
        for source in OFFICIAL_NOTICE_SOURCES:
            official_items = extract_official_notice_items(source)
            for item in official_items:
                if item.get("url"):
                    items.append(item)
        
        # Keep the old notice-page scraper as a fallback only if the broader
        # sources returned nothing.
        if not items:
            print("All notice sources returned no matching items; keeping previous feed unchanged.")
            return 0

        manual = [n for n in existing if not n.get("url")]
        auto_by_key = {notice_key(n): n for n in existing if n.get("url")}
        for item in items:
            auto_by_key[notice_key(item)] = item

        auto_items = list(auto_by_key.values())
        auto_items.sort(key=lambda x: x.get("date", ""), reverse=True)
        merged = manual + auto_items

        save_notice_state(
            list(known_urls)
            + [item.get("url", "") for item in items]
        )

        Path("notices.js").write_text(
            "window.ADMISSION_NOTICES = "
            + json.dumps(merged[:30], ensure_ascii=False, indent=2)
            + ";\n",
            encoding="utf-8",
        )
        print(
            f"Notice feed: {len(items)} auto notices from {len(NOTICE_SOURCE_URLS)} sources + "
            f"{len(manual)} manual notices; {len(merged[:30])} total notices saved."
        )
        return len(merged[:30])
    except Exception as exc:
        print(f"Notice feed failed: {exc}")
        return 0


TRUSTED_COURT_NEWS_SOURCES = (
    "the daily star",
    "daily star",
    "prothom alo",
    "bdnews24",
    "bss",
    "bangladesh sangbad sangstha",
    "new age",
    "dhaka tribune",
    "the business standard",
    "business standard",
    "daily ittefaq",
    "ittefaq",
    "jugantor",
    "samakal",
    "kaler kantho",
    "somoy",
    "channel i",
    "united news of bangladesh",
    "unb",
    "financial express",
    "daily sun",
    "observer",
    "banglanews24",
)


def _is_trusted_court_source(source_name):
    low = normalize(source_name).lower()
    return any(trusted in low for trusted in TRUSTED_COURT_NEWS_SOURCES)


def _classify_court_outcome(blob):
    text = normalize(blob).lower()
    lifted = bool(re.search(
        r"stay granted|order stayed|suspension lifted|order set aside|order quashed|"
        r"tests can proceed|tests may proceed|clears way|appeal allowed|"
        r"স্থগিতাদেশ বাতিল|আদেশ স্থগিত|পরীক্ষা অনুষ্ঠিত হবে|বাধা কাটল",
        text,
    ))
    upheld = bool(re.search(
        r"no stay|stay denied|stay rejected|suspension remains|remains in effect|"
        r"order remains|order upheld|appeal dismissed|appeal rejected|"
        r"স্থগিতাদেশ বহাল|আদেশ বহাল|স্থগিতই থাক|আপিল খারিজ",
        text,
    ))
    if lifted and not upheld:
        return "inactive"
    if upheld and not lifted:
        return "active"
    return None


def _court_news_items():
    queries = [
        "Bangladesh Supreme Court admission tests public universities December 31 2026",
        "Bangladesh Supreme Court DU admission test High Court order 2026",
        "Bangladesh Supreme Court medical admission test High Court order 2026",
    ]
    items = []
    seen = set()
    feeds_ok = 0
    for query in queries:
        rss_url = (
            "https://news.google.com/rss/search?q="
            + quote_plus(query)
            + "&hl=en-BD&gl=BD&ceid=BD:en"
        )
        try:
            response = request_source(rss_url)
            feeds_ok += 1
            soup = BeautifulSoup(response.text, "html.parser")
            for item in soup.find_all("item"):
                title = normalize(item.find("title").get_text(" ", strip=True) if item.find("title") else "")
                link = item.find("link").get_text(" ", strip=True) if item.find("link") else ""
                description = normalize(item.find("description").get_text(" ", strip=True) if item.find("description") else "")
                pub = item.find("pubDate").get_text(" ", strip=True) if item.find("pubDate") else ""
                source_node = item.find("source")
                source = normalize(source_node.get_text(" ", strip=True) if source_node else "")
                if not title or not link:
                    continue
                key = (title.lower(), link)
                if key in seen:
                    continue
                seen.add(key)
                published = None
                try:
                    from email.utils import parsedate_to_datetime
                    published = parsedate_to_datetime(pub).astimezone(timezone.utc) if pub else None
                except Exception:
                    published = None
                items.append({
                    "title": title,
                    "link": link,
                    "description": description,
                    "source": source,
                    "published": published,
                })
        except Exception as exc:
            print(f"Court news feed failed for {query!r}: {exc}")
    items.sort(
        key=lambda x: x.get("published") or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )
    return items, feeds_ok


def _load_system_status(status_text):
    match = re.search(r"window\.ADMISSION_SYSTEM_STATUS\s*=\s*(\{.*\})\s*;?\s*$", status_text, re.S)
    if match:
        try:
            parsed = json.loads(match.group(1))
            if isinstance(parsed, dict) and isinstance(parsed.get("courtAdmissionSuspension"), dict):
                return parsed
        except Exception:
            pass

    def read_status_value(name, default=None):
        pattern = r'\b' + re.escape(name) + r'\s*:\s*(?:"([^"]*)"|(true|false))'
        m = re.search(pattern, status_text)
        if not m:
            return default
        if m.group(2) is not None:
            return m.group(2) == "true"
        return m.group(1)

    return {
        "courtAdmissionSuspension": {
            "active": read_status_value("active", True),
            "effectiveFrom": read_status_value("effectiveFrom", "2026-11-18"),
            "through": read_status_value("through", "2026-12-31"),
            "appliesTo": read_status_value("appliesTo", "public-universities-and-medical"),
            "label": read_status_value("label", "Suspended by High Court — Supreme Court appeal pending"),
            "shortLabel": read_status_value("shortLabel", "Admission test suspended — court order"),
            "source": read_status_value("source", "The Daily Star"),
            "sourceUrl": read_status_value("sourceUrl", ""),
            "appealStatus": read_status_value("appealStatus", "Supreme Court appeal status pending"),
            "lastVerified": read_status_value("lastVerified", ""),
            "lastChecked": read_status_value("lastChecked", ""),
            "lastStatusChange": read_status_value("lastStatusChange", ""),
            "verificationStatus": read_status_value("verificationStatus", "verified"),
        }
    }


def update_court_status_detailed():
    path = Path("system-status.js")
    try:
        feed_result = _court_news_items()
        if isinstance(feed_result, tuple):
            news_items, feeds_ok = feed_result
        else:
            news_items, feeds_ok = feed_result, 1

        if feeds_ok == 0:
            print("All court news feeds failed; retaining current status without updating check timestamp.")
            return {"updated": False, "feedsOk": 0, "error": "All court news feeds failed"}

        now = datetime.now(timezone.utc)
        now_dhaka = datetime.now(ZoneInfo("Asia/Dhaka")).isoformat(timespec="seconds")
        relevant = []
        for item in news_items:
            published = item.get("published")
            if published and (now - published).total_seconds() > 4 * 86400:
                continue
            blob = normalize(
                " ".join([
                    item.get("title", ""),
                    item.get("description", ""),
                ])
            ).lower()
            if not re.search(r"admission|ভর্তি", blob):
                continue
            if not re.search(r"supreme court|appellate division|high court|appeal|stay|স্থগিত|আপিল", blob, re.I):
                continue
            relevant.append(item)

        status_text = path.read_text(encoding="utf-8") if path.exists() else ""
        current = _load_system_status(status_text)
        court = current["courtAdmissionSuspension"]
        court.setdefault("appliesTo", "public-universities-and-medical")
        old_active = bool(court.get("active", True))
        old_status = str(court.get("appealStatus", ""))
        old_verified = str(court.get("lastVerified", ""))

        # Always record the last successful monitor check separately from lastVerified/lastStatusChange.
        court["lastChecked"] = now_dhaka
        if not court.get("lastStatusChange") and old_verified:
            court["lastStatusChange"] = old_verified

        classified = []
        for item in relevant:
            state = _classify_court_outcome(item.get("title", "") + " " + item.get("description", ""))
            if not state:
                continue
            classified.append((state, item, _is_trusted_court_source(item.get("source", ""))))

        trusted_hits = [entry for entry in classified if entry[2]]
        trusted_states = {entry[0] for entry in trusted_hits}
        trusted_sources_by_state = {}
        for state, item, _ in trusted_hits:
            trusted_sources_by_state.setdefault(state, set()).add(normalize(item.get("source", "")).lower())

        if len(trusted_states) > 1:
            court["verificationStatus"] = "conflicting-reports"
            print("Conflicting trusted court reports found; refusing to auto-change confirmed legal status.")
        elif len(trusted_states) == 1:
            state = next(iter(trusted_states))
            confirming_outlets = len(trusted_sources_by_state.get(state, set()))
            lead_item = next(entry[1] for entry in trusted_hits if entry[0] == state)
            if confirming_outlets >= 2:
                active = state == "active"
                court["active"] = active
                court["lastVerified"] = now_dhaka
                court["verificationStatus"] = "corroborated"
                court["source"] = " / ".join(sorted({entry[1].get("source") for entry in trusted_hits if entry[1].get("source")})[:2])
                court["sourceUrl"] = lead_item.get("link") or court.get("sourceUrl", "")
                if active:
                    court["label"] = "Admission test suspension remains in effect — Supreme Court appeal"
                    court["shortLabel"] = "Admission test suspended — court order remains in effect"
                    court["appealStatus"] = "Supreme Court appeal heard; multiple trusted outlets confirm suspension remains in effect"
                else:
                    court["label"] = "High Court suspension stayed by Appellate Division — admission tests may proceed"
                    court["shortLabel"] = "Admission tests may proceed — Supreme Court stay"
                    court["appealStatus"] = "Appellate Division stay confirmed by multiple trusted sources"
                changed = active != old_active or court.get("appealStatus") != old_status
                if changed:
                    court["lastStatusChange"] = now_dhaka
                    add_curated_notice({
                        "university": "Admission Tracker",
                        "title": (
                            "Supreme Court updates the public-university admission-test suspension"
                            if active else
                            "Supreme Court stays High Court suspension — admission tests may proceed"
                        ),
                        "date": datetime.now(ZoneInfo("Asia/Dhaka")).date().isoformat(),
                        "url": court["sourceUrl"],
                        "source": court["source"],
                        "sourceUrl": court["sourceUrl"],
                        "notify": True,
                        "generatedBy": "court-status-monitor",
                        "summary": (
                            "Corroborated court monitoring update: "
                            + court["appealStatus"]
                            + "."
                        ),
                    })
                    print("CORROBORATED COURT STATUS UPDATE:", active, court["sourceUrl"])
            else:
                court["verificationStatus"] = "unverified-single-source"
                print("Single trusted court report found; awaiting second independent confirmation before publishing.")
        elif classified:
            court["verificationStatus"] = "unverified-source"
            print("Only unverified court news reports found; retaining verified legal status.")
        else:
            court["verificationStatus"] = court.get("verificationStatus") or "verified"
            print("No new court outcome found; updated lastChecked and retained verified court status.")

        new_text = (
            "/* Central admission-status controls. Updated only from corroborated court/institutional decisions. */\n"
            + "window.ADMISSION_SYSTEM_STATUS = "
            + json.dumps(current, ensure_ascii=False, indent=2)
            + ";\n"
        )
        updated = False
        if new_text != status_text:
            path.write_text(new_text, encoding="utf-8")
            print("Court status file updated.")
            updated = True
        return {
            "updated": updated,
            "feedsOk": feeds_ok,
            "verificationStatus": court.get("verificationStatus", "verified"),
            "active": bool(court.get("active", False)),
            "error": None,
        }
    except Exception as exc:
        print(f"Court status monitor failed: {exc}")
        return {"updated": False, "feedsOk": 0, "error": str(exc)}


def update_court_status():
    return bool(update_court_status_detailed().get("updated"))


def detect_postponement_notice(row, texts):
    unit_low = normalize(str(row.get("unit", ""))).lower()
    keywords = row_keywords(row)
    for text, source_url in texts:
        for match in POSTPONED_OR_CANCELLED_RE.finditer(normalize(text)):
            start = max(0, match.start() - 120)
            end = min(len(text), match.end() + 120)
            window = text[start:end]
            if not re.search(r"2026|2027|২০২৬|২০২৭", window):
                continue
            if POSTGRAD_CONTEXT_RE.search(window) and not POSTGRAD_CONTEXT_RE.search(unit_low):
                continue
            if keywords and not any(w in window.lower() for w in keywords):
                continue
            return {
                "excerpt": normalize_requirement_text(window)[:240],
                "sourceUrl": source_url,
            }
    return None


def _run_unified_notice_monitor(report_file=""):
    try:
        from monitor_public_notices import main as monitor_notices_main
    except ImportError:
        import importlib.util
        monitor_path = Path(__file__).with_name("monitor_public_notices.py")
        spec = importlib.util.spec_from_file_location("monitor_public_notices", monitor_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        monitor_notices_main = mod.main
    argv = ["--report-file", report_file] if report_file else []
    return monitor_notices_main(argv)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--mode",
        choices=("admission", "notices", "court", "autonomous", "full", "all"),
        default="all",
        help="Run admission/requirements, notice feed, court-status monitoring, autonomous circular pipeline, or unified daily full check.",
    )
    parser.add_argument(
        "--report-file",
        default="",
        help="Optional JSON path to write structured automation run telemetry.",
    )
    parser.add_argument(
        "--max-runtime",
        type=float,
        default=DEFAULT_MAX_RUNTIME_SEC,
        help="Soft overall wall-clock budget in seconds before finishing cleanly.",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=0,
        help="Optional university batch size for checkpointed autonomous monitoring (0 = all).",
    )
    parser.add_argument(
        "--skip-discovery",
        action="store_true",
        help="Skip periodic official-directory discovery in autonomous mode.",
    )
    parser.add_argument(
        "--review-queue-only",
        action="store_true",
        help="Only run Gemini review-queue processing against pending monitoring-state items without scraping all universities.",
    )
    parser.add_argument(
        "--max-gemini-reviews",
        type=int,
        default=int(os.environ.get("GEMINI_MAX_REVIEW_ITEMS", "30") or "30"),
        help="Maximum unique pending circulars sent to Gemini per run (default 30).",
    )
    parser.add_argument(
        "--origin-state",
        action="store_true",
        help="If local reviewQueue is empty, read pending items read-only from origin/main monitoring-state.json (never Supabase).",
    )
    args = parser.parse_args(argv)
    mode = args.mode
    started_at = datetime.now(timezone.utc)
    overall_deadline = time.monotonic() + max(20.0, float(args.max_runtime))

    report = {
        "jobName": f"admission-checker-{mode}",
        "mode": mode,
        "startedAt": started_at.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "completedAt": None,
        "durationSec": 0.0,
        "status": "ok",
        "budgetExceeded": False,
        "recordsChecked": 0,
        "uniqueSources": 0,
        "sourceSuccesses": 0,
        "sourceFailures": 0,
        "dateChanges": 0,
        "requirementChanges": 0,
        "postponementAlerts": [],
        "courtStatus": None,
        "autonomousReport": None,
        "errors": [],
    }

    if mode in ("admission", "all", "full"):
        rows = load_data()
        changed = []
        requirement_changed = []
        failures = []
        source_cache = {}
        source_errors = {}

        unique_urls = list(dict.fromkeys(
            row.get("officialUrl")
            for row in rows
            if row.get("officialUrl") and row.get("autoDateCheck") is not False
        ))
        report["recordsChecked"] = len(rows)
        report["uniqueSources"] = len(unique_urls)

        def _fetch_unique(target_url):
            src_deadline = min(overall_deadline, time.monotonic() + SOURCE_TIME_BUDGET_SEC)
            return target_url, source_text(target_url, deadline=src_deadline)

        if unique_urls:
            pool = ThreadPoolExecutor(max_workers=min(6, len(unique_urls)))
            future_map = {pool.submit(_fetch_unique, u): u for u in unique_urls}
            try:
                remaining = max(1.0, overall_deadline - time.monotonic())
                for future in as_completed(future_map, timeout=remaining):
                    u = future_map[future]
                    try:
                        _, texts = future.result()
                        source_cache[u] = texts
                    except Exception as exc:
                        source_errors[u] = str(exc)
            except TimeoutError:
                report["budgetExceeded"] = True
                for future, u in future_map.items():
                    if not future.done():
                        future.cancel()
                        source_errors[u] = "Source fetch exceeded runtime budget"
            finally:
                pool.shutdown(wait=False, cancel_futures=True)

        report["sourceSuccesses"] = len(source_cache)
        report["sourceFailures"] = len(source_errors)

        if unique_urls and not source_cache:
            completed_at = datetime.now(timezone.utc)
            report["completedAt"] = completed_at.isoformat(timespec="seconds").replace("+00:00", "Z")
            report["durationSec"] = round((completed_at - started_at).total_seconds(), 2)
            report["status"] = "failed"
            report["errors"] = [f"{u}: {err}" for u, err in list(source_errors.items())[:20]]
            if args.report_file:
                Path(args.report_file).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print("AUTOMATION_REPORT_JSON=" + json.dumps(report, ensure_ascii=False))
            raise SystemExit("All official admission sources failed; refusing to report success.")

        shared_url_counts = {}
        for row in rows:
            norm_url = _normalize_source_url(row.get("officialUrl"))
            if norm_url:
                shared_url_counts[norm_url] = shared_url_counts.get(norm_url, 0) + 1

        for row in rows:
            url = row.get("officialUrl")
            if not url or row.get("autoDateCheck") is False:
                continue
            if url in source_errors:
                failures.append((row.get("universityShortName"), url, source_errors[url]))
                continue
            texts = source_cache.get(url, [])
            if not texts:
                continue

            is_shared_multi_unit_url = shared_url_counts.get(_normalize_source_url(url), 0) > 1

            try:
                # -------------------------
                # Admission-test date check
                # -------------------------
                # Legacy HTML matching lacks unit-level isolation and must never
                # overwrite shared multi-unit portals (handled by circular_pipeline),
                # manually overridden records, or verified exact confirmed dates.
                allow_legacy_date_update = (
                    not is_shared_multi_unit_url
                    and not _is_field_manually_overridden(row, "examDate")
                    and not _is_confirmed_exact_exam_date(row)
                )
                result = choose_exam_date(row, texts) if allow_legacy_date_update else None
                if result:
                    new_date, source_url, ctx = result
                    old_date = row.get("examDate")
                    if new_date != old_date:
                        row["previousExamDate"] = old_date
                        row["examDate"] = new_date
                        _sync_exam_date_bounds(row, new_date)
                        row["dateChanged"] = True
                        row["status"] = "Automatically updated from official source"
                        row["notes"] = (
                            f"Auto-detected admission-test date from official source: {source_url}"
                        )
                        changed.append((row["universityShortName"], old_date, new_date, source_url))
                        add_curated_notice({
                            "university": row.get("universityShortName") or row.get("universityName"),
                            "title": (
                                str(row.get("universityShortName") or row.get("universityName"))
                                + " admission test date updated to "
                                + datetime.strptime(new_date, "%Y-%m-%d").strftime("%-d %B %Y")
                            ),
                            "date": datetime.now(ZoneInfo("Asia/Dhaka")).date().isoformat(),
                            "url": source_url,
                            "source": "Official admission source",
                            "sourceUrl": source_url,
                            "notify": True,
                            "generatedBy": "admission-date-check",
                            "summary": (
                                "The official admission source changed the scheduled admission-test date "
                                + "from "
                                + (old_date if old_date else "an unpublished date")
                                + " to "
                                + new_date
                                + ". Admission Tracker updated the exam record automatically."
                            ),
                        })
                else:
                    postponement = detect_postponement_notice(row, texts)
                    if postponement:
                        report["postponementAlerts"].append({
                            "university": row.get("universityShortName") or row.get("universityName"),
                            "unit": row.get("unit"),
                            "sourceUrl": postponement["sourceUrl"],
                            "excerpt": postponement["excerpt"],
                        })

                # -------------------------
                # Requirements check
                # -------------------------
                # Skip naive HTML requirement overwrites on shared multi-unit portals,
                # manually overridden fields, already-verified requirements, or
                # not_published placeholders (managed by circular_pipeline with provenance).
                req_status = str(row.get("requirementsStatus") or "").strip().lower()
                allow_legacy_req_update = (
                    not is_shared_multi_unit_url
                    and req_status not in ("verified", "not_published")
                )
                req_result = None
                if allow_legacy_req_update and not _is_field_manually_overridden(row, "requirements"):
                    req_result = choose_requirement(row, texts)
                    if req_result:
                        new_req, req_source = req_result
                        old_req = row.get("requirements")
                        row["previousRequirements"] = old_req
                        row["requirements"] = new_req
                        row["requirementsChanged"] = True
                        row["requirementsLastChecked"] = datetime.now(
                            ZoneInfo("Asia/Dhaka")
                        ).isoformat(timespec="seconds")
                        row["requirementsSource"] = req_source
                        requirement_changed.append(
                            (row["universityShortName"], "general", req_source)
                        )

                if allow_legacy_req_update and not _is_field_manually_overridden(row, "requirementsByGroup"):
                    group_updates = choose_group_requirements(row, texts)
                    if group_updates:
                        for group, value in group_updates.items():
                            old = row["requirementsByGroup"].get(group, {})
                            value["previousText"] = old.get("text") if isinstance(old, dict) else None
                            row["requirementsByGroup"][group] = value
                            row["requirementsChanged"] = True
                            row["requirementsLastChecked"] = datetime.now(
                                ZoneInfo("Asia/Dhaka")
                            ).isoformat(timespec="seconds")
                            row["requirementsSource"] = req_result[1] if req_result else url
                            requirement_changed.append(
                                (row["universityShortName"], group, row["requirementsSource"])
                            )

            except Exception as exc:
                failures.append((row.get("universityShortName"), url, str(exc)))

        if changed or requirement_changed:
            save_data(rows)

        report["dateChanges"] = len(changed)
        report["requirementChanges"] = len(requirement_changed)
        report["errors"] = [f"{s} ({u}): {e}" for s, u, e in failures[:20]]

        print(f"Checked {len(rows)} admission records from {len(source_cache)} unique official sources.")
        print(
            "Safety mode: only future 2026-27-cycle dates with explicit admission-test "
            "context are eligible for automatic date updates."
        )
        print(
            "Requirement mode: only explicit official eligibility/qualification text "
            "is eligible for automatic requirement updates; ambiguous or weak matches are skipped."
        )
        print(f"Date changes: {len(changed)}")
        for item in changed:
            print("DATE UPDATE:", item)

        print(f"Requirement changes: {len(requirement_changed)}")
        for item in requirement_changed:
            print("REQUIREMENT UPDATE:", item)

        if report["postponementAlerts"]:
            print(f"Postponement/schedule alerts: {len(report['postponementAlerts'])}")
            for alert in report["postponementAlerts"]:
                print("POSTPONEMENT ALERT:", alert)

        if failures:
            print(f"Source failures: {len(failures)}")
            for item in failures:
                print("FAIL:", item)

    if mode in ("autonomous", "full"):
        from circular_pipeline.runner import run_autonomous_cycle
        auto_budget = max(120.0, overall_deadline - time.monotonic() - 30.0)
        origin_url = (
            "https://raw.githubusercontent.com/abednewaz/Admission-Date-Tracker/main/monitoring-state.json"
            if args.origin_state
            else None
        )
        auto_res = run_autonomous_cycle(
            run_discovery=not args.skip_discovery,
            batch_size=int(args.batch_size or 0),
            max_runtime_sec=auto_budget,
            sync_supabase=(
                os.environ.get("ENABLE_SUPABASE_SYNC", "").strip().lower() == "true"
                and not args.review_queue_only
            ),
            review_queue_only=bool(args.review_queue_only),
            max_gemini_reviews=int(args.max_gemini_reviews),
            trigger_deploy_hook=(
                os.environ.get("ENABLE_VERCEL_DEPLOY_HOOK", "").strip().lower() == "true"
                and not args.review_queue_only
            ),
            origin_state_url=origin_url,
        )
        report["autonomousReport"] = {
            k: v for k, v in auto_res.items() if k != "universities"
        }
        if auto_res.get("status") == "failed":
            report["status"] = "failed"
        elif auto_res.get("recentErrors"):
            report["errors"].extend(
                f"{e.get('shortName')}: {e.get('error')}" for e in auto_res["recentErrors"]
            )

    if mode in ("notices", "all", "full"):
        _run_unified_notice_monitor(args.report_file if mode == "notices" else "")

    if mode in ("court", "notices", "all", "full"):
        court_res = update_court_status_detailed()
        report["courtStatus"] = court_res
        if court_res.get("error"):
            report["errors"].append(f"court-status: {court_res['error']}")

    completed_at = datetime.now(timezone.utc)
    report["completedAt"] = completed_at.isoformat(timespec="seconds").replace("+00:00", "Z")
    report["durationSec"] = round((completed_at - started_at).total_seconds(), 2)
    if mode == "court" and report["courtStatus"] and report["courtStatus"].get("feedsOk", 0) == 0:
        report["status"] = "failed"
    elif report["errors"] and report["status"] != "failed":
        report["status"] = "partial"

    if args.report_file:
        Path(args.report_file).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("AUTOMATION_REPORT_JSON=" + json.dumps(report, ensure_ascii=False))

    if report["status"] == "failed":
        raise SystemExit(f"Monitoring check failed in mode={mode}.")
    return report


if __name__ == "__main__":
    main()
