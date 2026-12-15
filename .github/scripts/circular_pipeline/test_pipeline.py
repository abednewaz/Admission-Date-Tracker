from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

from circular_pipeline.discovery import discover_and_verify_universities, verify_discovered_university
from circular_pipeline.extractor import extract_circular_fields
from circular_pipeline.pdf_ocr import download_pdf, extract_pdf_content, is_valid_pdf_bytes
from circular_pipeline.publisher import (
    load_data_exams,
    load_monitoring_state,
    save_data_exams,
    save_notices_list,
    upsert_admission_box,
)
from circular_pipeline.registry import ensure_registry, save_registry
from circular_pipeline.runner import run_autonomous_cycle
from circular_pipeline.supabase_sync import build_admission_record_rows, build_university_rows
from circular_pipeline.validator import validate_extracted_circular


class RegistryAndDiscoveryTests(unittest.TestCase):
    def test_registry_retains_unpublished_test_universities_and_excludes_non_test(self):
        with tempfile.TemporaryDirectory() as tmp:
            reg_path = Path(tmp) / "university-registry.json"
            data_path = Path(tmp) / "data.js"
            data_path.write_text("window.ADMISSION_EXAMS = [];\n", encoding="utf-8")

            reg = ensure_registry(registry_path=reg_path, data_path=data_path)
            by_slug = {u["slug"]: u for u in reg["universities"]}

            self.assertIn("duet", by_slug)
            self.assertTrue(by_slug["duet"]["conductsAdmissionTest"])
            self.assertTrue(by_slug["duet"]["monitoringEnabled"])

            self.assertIn("nu-excluded", by_slug)
            self.assertFalse(by_slug["nu-excluded"]["conductsAdmissionTest"])
            self.assertFalse(by_slug["nu-excluded"]["monitoringEnabled"])

    def test_discovery_verifies_admission_test_university_and_excludes_gpa_only(self):
        def fake_fetch(url: str) -> tuple[str, str]:
            if "ugc.gov.bd" in url:
                return url, (
                    '<a href="https://newtech.ac.bd/">New Tech University</a>'
                    '<a href="https://gpacollege.edu.bd/">GPA Only University</a>'
                )
            if "newtech.ac.bd" in url:
                return url, (
                    "<html><head><title>New Tech University</title></head>"
                    "<body><h1>Undergraduate Admission Test 2026-27</h1>"
                    "<p>1st year B.Sc written admission test MCQ & written schedule.</p></body></html>"
                )
            if "gpacollege.edu.bd" in url:
                return url, (
                    "<html><head><title>GPA Only University</title></head>"
                    "<body><p>Selection is based solely on SSC and HSC GPA without any admission test.</p></body></html>"
                )
            raise ValueError(f"Unexpected URL: {url}")

        reg = {"universities": []}
        report = discover_and_verify_universities(
            reg,
            fetch_fn=fake_fetch,
            directory_urls=("https://ugc.gov.bd/",),
        )
        self.assertEqual(len(report["newlyDiscovered"]), 1)
        self.assertEqual(report["newlyDiscovered"][0]["name"], "New Tech University")
        self.assertEqual(len(report["newlyExcluded"]), 1)
        self.assertFalse(report["newlyExcluded"][0]["conductsAdmissionTest"])


class PdfDownloadAndOcrTests(unittest.TestCase):
    def test_magic_byte_validation_and_sha256_dedup(self):
        self.assertFalse(is_valid_pdf_bytes(b"<html>not a pdf</html>", "text/html"))
        self.assertTrue(is_valid_pdf_bytes(b"%PDF-1.7\n1 0 obj\n", "application/pdf"))

        pdf_bytes = b"%PDF-1.7\nOfficial Circular 2026-27\n%%EOF"
        expected_hash = hashlib.sha256(pdf_bytes).hexdigest()

        fake_resp = mock.MagicMock()
        fake_resp.status_code = 200
        fake_resp.url = "https://admission.buet.ac.bd/circular.pdf"
        fake_resp.headers = {"Content-Type": "application/pdf", "ETag": '"v1"'}
        fake_resp.iter_content.return_value = [pdf_bytes]

        fake_session = mock.MagicMock()
        fake_session.get.return_value = fake_resp

        with tempfile.TemporaryDirectory() as tmp:
            res1 = download_pdf(
                "https://admission.buet.ac.bd/circular.pdf",
                temp_dir=Path(tmp),
                http_session=fake_session,
            )
            self.assertFalse(res1.unchanged)
            self.assertEqual(res1.content_hash, expected_hash)
            self.assertIsNotNone(res1.local_path)
            self.assertTrue(res1.local_path.exists())

            # Same hash must short-circuit as unchanged
            res2 = download_pdf(
                "https://admission.buet.ac.bd/circular.pdf",
                known_hash=expected_hash,
                temp_dir=Path(tmp),
                http_session=fake_session,
            )
            self.assertTrue(res2.unchanged)
            self.assertIsNone(res2.local_path)

    def test_scanned_pdf_triggers_multipage_tesseract_and_gemini_fallback(self):
        def sparse_digital(_content: bytes):
            return "", [], 4, []

        def tesseract_empty(_content: bytes, max_pages: int):
            self.assertGreaterEqual(max_pages, 10)
            return "", 4, []

        def gemini_text(_content: bytes):
            return (
                "Undergraduate Admission Test 2026-27. Application open: 10 November 2026. "
                "Application deadline: 30 November 2026. Exam Date: 19 December 2026 at 10:00 AM. "
                "Application fee: BDT 1,000. Eligibility: SSC GPA 4.00 and HSC GPA 4.00."
            )

        res = extract_pdf_content(
            b"%PDF-1.7\n...",
            digital_extractor=sparse_digital,
            ocr_extractor=tesseract_empty,
            gemini_extractor=gemini_text,
        )
        self.assertTrue(res.is_scanned_pdf)
        self.assertEqual(res.ocr_method, "gemini")
        self.assertEqual(res.ocr_pages_processed, 4)
        self.assertIn("BDT 1,000", res.text)


class ExtractionValidationAndPublishingTests(unittest.TestCase):
    def test_extracts_bilingual_fields_and_rejects_chronology_or_domain_errors(self):
        sample_text = """
        Shahjalal University of Science & Technology (SUST)
        Undergraduate Admission Circular Session: 2026-27
        Application starts: 05 November 2026
        Application deadline: 25 November 2026
        Admission test date: 18 December 2026 at 10:00 AM
        Exam venue: SUST Campus, Sylhet
        Units: A1 Unit, B Unit
        Application fee: BDT 1,250
        Eligibility criteria: Minimum SSC GPA 3.50 and HSC GPA 3.50 with total GPA 7.50 in Science.
        Subject eligibility: Mathematics and Physics minimum grade B required.
        Marks distribution: MCQ 70 + Written 30 total 100 marks.
        Syllabus: HSC 2026 short syllabus prescribed by NCTB.
        How to apply: Complete online registration and pay fee via mobile banking.
        Required documents: HSC admit card, registration card and passport photograph.
        Special conditions: Second time applicants are not allowed; -0.25 negative marking applies.
        """
        extracted = extract_circular_fields(
            sample_text,
            university_name="Shahjalal University of Science & Technology (SUST)",
            source_url="https://admission.sust.edu.bd/circular-2026.pdf",
            circular_pdf_url="https://admission.sust.edu.bd/circular-2026.pdf",
            use_gemini_refinement=False,
        )
        self.assertEqual(extracted["applicationOpenDate"], "2026-11-05")
        self.assertEqual(extracted["applicationDeadline"], "2026-11-25")
        self.assertEqual(extracted["examDate"], "2026-12-18")
        self.assertEqual(extracted["applicationFee"], "BDT 1,250")
        self.assertIn("A1 Unit", extracted["units"])
        self.assertIn("B Unit", extracted["units"])
        self.assertAlmostEqual(extracted["gpaRequirements"]["sscMin"], 3.5)
        self.assertAlmostEqual(extracted["gpaRequirements"]["combinedMin"], 7.5)
        self.assertIn("MCQ 70", extracted["marksDistribution"])
        self.assertIn("short syllabus", extracted["syllabus"])
        self.assertIn("passport photograph", extracted["requiredDocuments"])
        self.assertIn("-0.25", extracted["specialConditions"])

        uni = {"slug": "sust", "name": "SUST", "shortName": "SUST", "allowedDomains": ["sust.edu.bd"]}
        ok = validate_extracted_circular(extracted, registry_entry=uni)
        self.assertTrue(ok.valid)
        self.assertEqual(ok.status, "published")
        self.assertGreaterEqual(ok.confidence_score, 0.70)

        # Unofficial domain MUST be rejected
        bad_domain = dict(extracted, sourceUrl="https://fake-admission-blog.xyz/sust.pdf")
        rejected = validate_extracted_circular(bad_domain, registry_entry=uni)
        self.assertFalse(rejected.valid)
        self.assertEqual(rejected.status, "rejected")

        # Chronological contradiction (deadline after examDate) MUST be rejected
        bad_chrono = dict(extracted, applicationDeadline="2026-12-25", examDate="2026-12-18")
        rejected_chrono = validate_extracted_circular(bad_chrono, registry_entry=uni)
        self.assertFalse(rejected_chrono.valid)
        self.assertEqual(rejected_chrono.status, "rejected")

    def test_upsert_prevents_duplicates_and_tracks_revision_history(self):
        rows: list[dict] = []
        uni = {
            "slug": "duet",
            "name": "Dhaka University of Engineering & Technology (DUET)",
            "shortName": "DUET",
            "institutionType": "Public",
            "admissionPortalUrl": "https://admission.duet.ac.bd/",
        }
        extracted1 = {
            "cycle": "2026-27",
            "applicationOpenDate": "2026-11-10",
            "applicationDeadline": "2026-12-05",
            "examDate": "2026-12-22",
            "examTime": "09:30 AM",
            "applicationFee": "BDT 1,100",
            "units": ["Engineering"],
            "eligibilityCriteria": "Diploma in Engineering with minimum CGPA 3.00 and SSC GPA 3.00.",
            "circularPdfUrl": "https://admission.duet.ac.bd/circular-v1.pdf",
            "sourceUrl": "https://admission.duet.ac.bd/",
        }
        action1, affected1 = upsert_admission_box(
            rows, uni=uni, extracted=extracted1, confidence_score=0.9, content_hash="hash_v1", now_iso="2026-11-10T07:00:00+06:00"
        )
        self.assertEqual(action1, "created")
        self.assertEqual(len(rows), 1)
        self.assertEqual(affected1[0]["applicationFee"], "BDT 1,100")

        # Identical run produces unchanged without duplication
        action_dup, _ = upsert_admission_box(
            rows, uni=uni, extracted=extracted1, confidence_score=0.9, content_hash="hash_v1", now_iso="2026-11-11T07:00:00+06:00"
        )
        self.assertEqual(action_dup, "unchanged")
        self.assertEqual(len(rows), 1)

        # Updated exam date creates revision history cleanly
        extracted2 = dict(extracted1, examDate="2026-12-29")
        action2, affected2 = upsert_admission_box(
            rows, uni=uni, extracted=extracted2, confidence_score=0.92, content_hash="hash_v2", now_iso="2026-11-15T07:00:00+06:00"
        )
        self.assertEqual(action2, "updated")
        self.assertEqual(len(rows), 1)
        self.assertEqual(affected2[0]["previousExamDate"], "2026-12-22")
        self.assertEqual(affected2[0]["revisionNumber"], 2)
        self.assertEqual(len(affected2[0]["revisionHistory"]), 1)

    def test_autonomous_runner_batch_checkpoint_recovery_and_supabase_payloads(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            reg_path = tpath / "university-registry.json"
            data_path = tpath / "data.js"
            notices_path = tpath / "notices.js"
            state_path = tpath / "monitoring-state.json"
            status_path = tpath / "monitoring-status.json"

            save_data_exams([], data_path)
            save_notices_list([], notices_path)

            reg = {
                "universities": [
                    {
                        "slug": "duet",
                        "name": "Dhaka University of Engineering & Technology (DUET)",
                        "shortName": "DUET",
                        "institutionType": "Public",
                        "conductsAdmissionTest": True,
                        "monitoringEnabled": True,
                        "websiteUrl": "https://www.duet.ac.bd/",
                        "admissionPortalUrl": "https://admission.duet.ac.bd/",
                        "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
                        "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
                    },
                    {
                        "slug": "broken-uni",
                        "name": "Broken Portal University",
                        "shortName": "BPU",
                        "institutionType": "Private",
                        "conductsAdmissionTest": True,
                        "monitoringEnabled": True,
                        "websiteUrl": "https://broken.edu.bd/",
                        "admissionPortalUrl": "https://broken.edu.bd/",
                        "noticeBoardUrls": ["https://broken.edu.bd/"],
                        "allowedDomains": ["broken.edu.bd"],
                    },
                ]
            }
            save_registry(reg, reg_path)

            duet_html = (
                "<html><body><h1>DUET Undergraduate Admission Circular 2026-27</h1>"
                "<p>1st year B.Sc. Engineering admission test date: 25 January 2027 at 10:00 AM. "
                "Application starts: 10 December 2026. Application deadline: 10 January 2027. "
                "Application fee: BDT 1,000. Eligibility: Minimum SSC GPA 3.50 and Diploma CGPA 3.00.</p></body></html>"
            )

            def fake_html(url: str, **_kw):
                if "broken.edu.bd" in url:
                    raise ConnectionError("Portal timeout")
                return {
                    "status": 200,
                    "unchanged": False,
                    "url": url,
                    "contentType": "text/html",
                    "raw": duet_html.encode("utf-8"),
                    "text": duet_html,
                }

            report = run_autonomous_cycle(
                run_discovery=False,
                batch_size=0,
                sync_supabase=False,
                registry_path=reg_path,
                data_path=data_path,
                notices_path=notices_path,
                state_path=state_path,
                status_path=status_path,
                fetch_html_fn=fake_html,
            )

            self.assertEqual(report["status"], "partial")
            self.assertEqual(report["totalMonitoredUniversities"], 2)
            self.assertEqual(report["successfullyScannedUniversities"], 1)
            self.assertEqual(report["failedScans"], 1)
            self.assertEqual(report["autoPublishedBoxes"], 1)
            self.assertEqual(len(report["recentErrors"]), 1)

            exams = load_data_exams(data_path)
            self.assertEqual(len(exams), 1)
            self.assertEqual(exams[0]["universityShortName"], "DUET")
            self.assertEqual(exams[0]["examDate"], "2027-01-25")

            # Verify Supabase serialization rows match SQL column schema
            sb_unis = build_university_rows(reg["universities"])
            self.assertEqual(sb_unis[0]["slug"], "duet")
            sb_exams = build_admission_record_rows(exams)
            self.assertEqual(sb_exams[0]["application_fee"], "BDT 1,000")
            self.assertTrue(sb_exams[0]["is_published"])

            # Verify checkpoint cursor wraps cleanly when batch_size=1
            state1 = run_autonomous_cycle(
                run_discovery=False,
                batch_size=1,
                sync_supabase=False,
                registry_path=reg_path,
                data_path=data_path,
                notices_path=notices_path,
                state_path=state_path,
                status_path=status_path,
                fetch_html_fn=fake_html,
            )
            self.assertEqual(state1["universitiesCheckedThisRun"], 1)
            saved_state = load_monitoring_state(state_path)
            self.assertEqual(saved_state["cursor"], 1)


if __name__ == "__main__":
    unittest.main()
