from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
if str(SCRIPTS_ROOT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_ROOT))

from circular_pipeline.discovery import discover_and_verify_universities, verify_discovered_university
from circular_pipeline.extractor import extract_circular_fields, _detect_exam_status_and_type, _extract_fields_from_text_block
from circular_pipeline.gemini_reviewer import DEFAULT_MAX_GEMINI_REVIEWS_PER_RUN
from circular_pipeline.pdf_ocr import download_pdf, extract_pdf_content, is_valid_pdf_bytes
from circular_pipeline.publisher import (
    load_data_exams,
    load_monitoring_state,
    save_data_exams,
    save_monitoring_state,
    save_notices_list,
    upsert_admission_box,
)
from circular_pipeline.registry import CURATED_REGISTRY_SEEDS, ensure_registry, save_registry
from circular_pipeline.runner import _is_current_ug_admission_candidate, run_autonomous_cycle, _is_admission_candidate_page
from circular_pipeline.supabase_sync import build_admission_record_rows, build_university_rows
from circular_pipeline.validator import validate_extracted_circular
from circular_pipeline.unit_registry import check_university_unit_completeness, get_university_unit_specs, resolve_canonical_unit


class MonitorRuntimeBudgetTests(unittest.TestCase):
    def test_monitor_has_time_for_full_scan_and_30_reviews(self):
        repo_root = Path(__file__).resolve().parents[3]
        workflow = (repo_root / ".github" / "workflows" / "admission-date-check.yml").read_text(encoding="utf-8")
        self.assertIn("--max-runtime 3000", workflow)


class GeminiReviewCapacityTests(unittest.TestCase):
    def test_default_review_capacity_covers_26_circulars(self):
        self.assertEqual(DEFAULT_MAX_GEMINI_REVIEWS_PER_RUN, 30)


class CuratedOfficialSourceSeedTests(unittest.TestCase):
    def test_curated_seeds_prioritize_working_official_sources(self):
        seeds = {item["slug"]: item for item in CURATED_REGISTRY_SEEDS}
        expected = {
            "kuet": "https://kuet.ac.bd/notices/all",
            "nsu": "https://admissions.northsouth.edu/",
            "brur": "https://brur.ac.bd/public/admission/undergraduate",
            "seu": "https://seu.edu.bd/public/admissions",
            "jnu": "https://jnu.ac.bd/newsite/newsdetails/138779",
            "gst-cluster": "https://neu.ac.bd/gst-notice/",
        }
        for slug, first_url in expected.items():
            self.assertEqual(seeds[slug]["noticeBoardUrls"][0], first_url)
        self.assertIn("admission.seu.edu.bd", seeds["seu"]["allowedDomains"])
        self.assertEqual(seeds["gst-cluster"]["name"], "GST Cluster — 23 Public Universities")


class GSTOfficialUnitStructureTests(unittest.TestCase):
    def test_gst_has_only_three_official_units(self):
        specs = {spec.canonical_key: spec.unit_label for spec in get_university_unit_specs("gst-cluster")}
        self.assertEqual(specs, {
            "unit_a": "A Unit — Science",
            "unit_b": "B Unit — Humanities",
            "unit_c": "C Unit — Business Studies",
        })
        self.assertNotIn("unit_d", specs)

    def test_gst_architecture_is_a_practical_not_a_fourth_unit(self):
        repo_root = Path(__file__).resolve().parents[3]
        exams = load_data_exams(repo_root / "data.js")
        rows = {row["id"]: row for row in exams if str(row.get("id", "")).startswith("gst-")}
        self.assertEqual(set(rows), {"gst-a-2026-27", "gst-b-2026-27", "gst-c-2026-27"})
        a = rows["gst-a-2026-27"]
        self.assertEqual(a["examDate"], "2027-03-27")
        self.assertIn("27 March 2027", a.get("notes", ""))
        self.assertIn("additional BDT 600", a["applicationFee"])
        self.assertEqual(a["applicationFee"], "BDT 1,600 (Architecture drawing practical: additional BDT 600)")
        self.assertEqual(rows["gst-b-2026-27"]["examDate"], "2027-03-20")
        self.assertEqual(rows["gst-c-2026-27"]["examDate"], "2027-03-19")


class SpecialInstituteUnitResolutionTests(unittest.TestCase):
    def test_iba_ju_wins_over_any_regular_unit_alias(self):
        resolved = resolve_canonical_unit("ju", "BBA — IBA-JU Admission Test")
        self.assertIsNotNone(resolved)
        self.assertEqual(resolved.canonical_key, "iba_ju")

    def test_ru_c_unit_requires_specific_science_label(self):
        resolved = resolve_canonical_unit("ru", "C Unit — Science (Engg, Life Sci, Agri)")
        self.assertIsNotNone(resolved)
        self.assertEqual(resolved.canonical_key, "unit_c")
        self.assertIsNone(resolve_canonical_unit("ru", "Science"))


class JnUOfficialUnitMappingTests(unittest.TestCase):
    def test_jnu_canonical_units_match_2026_27_faculties(self):
        labels = {spec.canonical_key: spec.unit_label for spec in get_university_unit_specs("jnu")}
        self.assertEqual(labels, {
            "unit_a": "A Unit — Science & Life and Earth Sciences",
            "unit_b": "B Unit — Arts & Law",
            "unit_c": "C Unit — Business Studies",
            "unit_d": "D Unit — Social Sciences",
            "unit_e": "E Unit — Fine Arts",
        })

    def test_jnu_data_has_correct_unit_names_and_thresholds(self):
        repo_root = Path(__file__).resolve().parents[3]
        exams = load_data_exams(repo_root / "data.js")
        rows = {row["id"]: row for row in exams if str(row.get("id", "")).startswith("jnu-2026-27-")}
        expected = {
            "jnu-2026-27-a": ("unit_a", 7.00, 3.00, "BDT 1,200"),
            "jnu-2026-27-b": ("unit_b", 6.00, 2.75, "BDT 1,200"),
            "jnu-2026-27-c": ("unit_c", 6.50, 3.00, "BDT 1,200"),
            "jnu-2026-27-d": ("unit_d", 6.00, 2.75, "BDT 1,200"),
            "jnu-2026-27-e": ("unit_e", 5.50, 2.50, "BDT 1,500"),
        }
        self.assertEqual(set(rows), set(expected))
        for row_id, (unit_key, combined, individual, fee) in expected.items():
            row = rows[row_id]
            self.assertEqual(row["canonicalUnitKey"], unit_key)
            self.assertEqual(row["gpaRequirements"]["combinedMin"], combined)
            self.assertEqual(row["gpaRequirements"]["sscMin"], individual)
            self.assertEqual(row["gpaRequirements"]["hscMin"], individual)
            self.assertEqual(row["applicationFee"], fee)
            self.assertIn("https://jnu.ac.bd/assets/notice/9ea6d52bc7a947d600093ba06052e3cc.pdf", row["circularPdfUrl"])


class CurrentMultiUnitDataIntegrityTests(unittest.TestCase):
    def test_current_cycle_has_all_canonical_multi_unit_boxes(self):
        repo_root = Path(__file__).resolve().parents[3]
        exams = load_data_exams(repo_root / "data.js")
        registry = json.loads((repo_root / "university-registry.json").read_text(encoding="utf-8"))
        by_slug = {item["slug"]: item for item in registry["universities"]}
        expected = {"du": 5, "jnu": 5, "ru": 4, "ju": 7}
        for slug, count in expected.items():
            report = check_university_unit_completeness(by_slug[slug], exams, cycle_prefix="2026-27")
            self.assertEqual(report.expected_count, count, slug)
            self.assertTrue(report.complete, f"{slug}: {report}")

class ReviewCandidateFilteringTests(unittest.TestCase):
    def test_accepts_current_cycle_undergraduate_circular(self):
        self.assertTrue(_is_current_ug_admission_candidate(
            "Undergraduate Admission Circular Session 2026-27. Application starts 10 November 2026. Eligibility requires SSC and HSC GPA.",
            "Admission Circular",
            "https://uni.edu.bd/admission/circular.pdf",
        ))

    def test_accepts_bangla_current_cycle_admission_notice(self):
        self.assertTrue(_is_current_ug_admission_candidate(
            "স্নাতক ভর্তি বিজ্ঞপ্তি শিক্ষাবর্ষ ২০২৬-২৭। অনলাইনে আবেদন শুরু।",
            "ভর্তি বিজ্ঞপ্তি",
            "https://uni.ac.bd/notice.pdf",
        ))

    def test_rejects_old_cycle_undergraduate_notice(self):
        self.assertFalse(_is_current_ug_admission_candidate(
            "Undergraduate Admission Circular Session 2025-26. Application deadline 10 January 2026.",
            "Admission Circular",
            "https://uni.edu.bd/admission/circular.pdf",
        ))

    def test_rejects_generic_academic_regulations_page(self):
        self.assertFalse(_is_current_ug_admission_candidate(
            "Academic regulations for enrolled undergraduate students. The university has an admission office.",
            "Academic Regulations",
            "https://uni.edu.bd/regulations.pdf",
        ))


class RegistryAndDiscoveryTests(unittest.TestCase):
    def test_generic_notice_pages_do_not_download_unrelated_pdfs(self):
        from circular_pipeline.runner import _should_include_pdf_link

        self.assertFalse(_should_include_pdf_link(
            "https://example.edu/files/leave_policies.pdf",
            "Download",
            admission_page_candidate=False,
            already_selected=False,
        ))
        self.assertTrue(_should_include_pdf_link(
            "https://example.edu/files/admission-circular.pdf",
            "Download",
            admission_page_candidate=False,
            already_selected=False,
        ))
        self.assertTrue(_should_include_pdf_link(
            "https://example.edu/files/download.pdf",
            "Download",
            admission_page_candidate=True,
            already_selected=False,
        ))
        self.assertFalse(_should_include_pdf_link(
            "https://example.edu/files/another.pdf",
            "Download",
            admission_page_candidate=True,
            already_selected=True,
        ))

    def test_html_candidate_filter_ignores_generic_pages(self):
        self.assertFalse(_is_admission_candidate_page("Welcome to our campus. Departments, research and contact information.", "University Home", "https://example.edu/"))
        self.assertTrue(_is_admission_candidate_page("Undergraduate Admission Circular 2026-27; application and unit-wise test schedule.", "Admission Notice", "https://example.edu/admission"))
        self.assertTrue(_is_admission_candidate_page("Admission eligibility: SSC GPA 3.00 and HSC GPA 3.00.", "Admission Requirements", "https://example.edu/admission"))

    def test_pipeline_version_bump_invalidates_cached_sources_once(self):
        from circular_pipeline.runner import PIPELINE_VERSION, _prepare_source_cache

        state = {
            "pipelineVersion": PIPELINE_VERSION - 1,
            "sources": {"https://old.example/": {"hash": "stale"}},
        }
        self.assertEqual(_prepare_source_cache(state), {})
        self.assertEqual(state["pipelineVersion"], PIPELINE_VERSION)

        state["sources"]["https://current.example/"] = {"hash": "fresh"}
        self.assertEqual(
            _prepare_source_cache(state),
            {"https://current.example/": {"hash": "fresh"}},
        )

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

    def test_curated_registry_includes_verified_fallback_sources_for_failed_universities(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data_path = root / "data.js"
            data_path.write_text("window.ADMISSION_EXAMS = [];\n", encoding="utf-8")
            reg = ensure_registry(registry_path=root / "registry.json", data_path=data_path)
            by_slug = {u["slug"]: u for u in reg["universities"]}
            self.assertIn("https://www.bracu.ac.bd/ug-domestic-applicant", by_slug["bracu"]["noticeBoardUrls"])
            self.assertEqual(by_slug["bracu"]["admissionPortalUrl"], "https://www.bracu.ac.bd/ug-domestic-applicant")
            self.assertIn("mic.mist.ac.bd", by_slug["mist"]["allowedDomains"])
            self.assertIn("admissions.northsouth.edu", by_slug["nsu"]["allowedDomains"])
            self.assertEqual(by_slug["kuet"]["noticeBoardUrls"][:3], ["https://kuet.ac.bd/notices/all", "https://kuet.ac.bd/", "https://admission.kuet.ac.bd/"])
            self.assertIn("https://mic.mist.ac.bd/notices", by_slug["mist"]["noticeBoardUrls"])
            self.assertEqual(by_slug["mist"]["noticeBoardUrls"][:3], ["https://admission.mist.ac.bd/apply", "https://special-enrollment.mist.ac.bd/", "https://mic.mist.ac.bd/notices"])
            self.assertIn("admission.mist.ac.bd", by_slug["mist"]["allowedDomains"])
            self.assertIn("special-enrollment.mist.ac.bd", by_slug["mist"]["allowedDomains"])
            self.assertEqual(by_slug["seu"]["noticeBoardUrls"][:3], ["https://seu.edu.bd/public/admissions", "https://admission.seu.edu.bd/", "https://admission.seu.edu.bd/index"])
            self.assertNotIn("english.seu.edu.bd", by_slug["seu"]["allowedDomains"])
            self.assertNotIn("bangla.seu.edu.bd", by_slug["seu"]["allowedDomains"])
            self.assertIn("https://admission.iutoic-dhaka.edu/notice", by_slug["iut"]["noticeBoardUrls"])
            self.assertIn("https://admissions.northsouth.edu/", by_slug["nsu"]["noticeBoardUrls"])
            self.assertEqual(by_slug["nsu"]["admissionPortalUrl"], "https://apply.northsouth.edu/admission_registration_office.view")
            self.assertEqual(by_slug["nsu"]["noticeBoardUrls"][:3], ["https://admissions.northsouth.edu/", "https://apply.northsouth.edu/", "https://apply.northsouth.edu/admission_registration_office.view"])
            self.assertIn("https://seu.edu.bd/public/admissions", by_slug["seu"]["noticeBoardUrls"])
            self.assertEqual(by_slug["seu"]["admissionPortalUrl"], "https://admission.seu.edu.bd/")
            self.assertIn("admission.seu.edu.bd", by_slug["seu"]["allowedDomains"])
            self.assertIn("https://brur.ac.bd/public/admission/undergraduate", by_slug["brur"]["noticeBoardUrls"])
            self.assertIn("https://www.nstu.edu.bd/", by_slug["nstu"]["noticeBoardUrls"])
            self.assertIn("https://www.nstu.edu.bd/services/ViewNoticeDetails/336", by_slug["nstu"]["noticeBoardUrls"])
            self.assertIn("https://applyonline.bmu.edu.bd/Admission/Home", by_slug["bmu"]["noticeBoardUrls"])
            self.assertIn("https://hstu.ac.bd/uploads/admission_2027/admission_circular_updated_13_12_26.pdf", by_slug["hstu"]["noticeBoardUrls"])
            self.assertIn("https://admission.ruet.ac.bd/notices/uploads/2026/Prospectus_English_2026-2027-ed36a9.pdf", by_slug["ruet"]["noticeBoardUrls"])
            self.assertEqual(by_slug["ruet"]["admissionPortalUrl"], "https://admission.ruet.ac.bd/")
            self.assertIn("https://admission.sust.edu.bd/prospectus_eng_2026.pdf", by_slug["sust"]["noticeBoardUrls"])
            self.assertIn("https://admission.cu.ac.bd/fee-payment-rules", by_slug["cu"]["noticeBoardUrls"])
            self.assertIn("https://neu.ac.bd/wp-content/uploads/2026/12/GST_Admission_Prospectus_2026_27.pdf", by_slug["gst-cluster"]["noticeBoardUrls"])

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
            allow_gemini_ocr=True,
            digital_extractor=sparse_digital,
            ocr_extractor=tesseract_empty,
            gemini_extractor=gemini_text,
        )
        self.assertTrue(res.is_scanned_pdf)
        self.assertEqual(res.ocr_method, "gemini")
        self.assertEqual(res.ocr_pages_processed, 4)
        self.assertIn("BDT 1,000", res.text)


class ExamFieldSemanticsTests(unittest.TestCase):
    def test_shortlist_date_is_not_admit_card_date_and_exam_time_is_labeled(self):
        sample = """
        Application deadline: 14 January 2027 at 11:59 PM.
        Admit card download will be available after publication of the eligible examinees list on 18 January 2027.
        Admission test will be held on 5 February 2027 from 10:00 AM to 11:00 AM.
        """
        extracted = _extract_fields_from_text_block(
            sample,
            university_name="MIST",
            source_url="https://special-enrollment.mist.ac.bd/",
        )
        self.assertIsNone(extracted["admitCardDate"])
        self.assertEqual(extracted["examTime"], "10:00 AM–11:00 AM")
        self.assertEqual(extracted["examDateStatus"], "confirmed")

    def test_application_cancellation_does_not_cancel_the_exam(self):
        status, _ = _detect_exam_status_and_type(
            "The application may be cancelled if the fee is not paid. The admission test will be held on 5 February 2027.",
            False,
        )
        self.assertEqual(status, "confirmed")
        status, _ = _detect_exam_status_and_type("The admission test has been cancelled.", False)
        self.assertEqual(status, "cancelled")


class ExtractionValidationAndPublishingTests(unittest.TestCase):
    def test_mist_data_contains_only_the_two_verified_canonical_boxes(self):
        from circular_pipeline.runner import DATA_FILE, load_data_exams

        exams = load_data_exams(DATA_FILE)
        mist_rows = [
            row for row in exams
            if "Military Institute of Science and Technology" in str(row.get("universityName") or "")
        ]
        self.assertEqual(len(mist_rows), 2)
        self.assertEqual({row.get("canonicalUnitKey") for row in mist_rows}, {"unit_c", "unit_abd"})
        self.assertTrue(all(row.get("requirementsStatus") == "verified" for row in mist_rows))
        self.assertTrue(all(row.get("cycle") == "2026-27" for row in mist_rows))
        self.assertTrue(all(row.get("admitCardDate") is None for row in mist_rows))
        by_unit = {row.get("canonicalUnitKey"): row for row in mist_rows}
        self.assertEqual(by_unit["unit_c"].get("examTime"), "10:00 AM–11:00 AM")
        self.assertEqual(by_unit["unit_abd"].get("examTime"), "09:00 AM–12:00 PM")
        self.assertTrue(all(row.get("examDateStatus") != "cancelled" for row in mist_rows))

    def test_shortlist_publication_date_is_not_misclassified_as_exam_date(self):
        sample_text = """
        MIST Undergraduate Admission Session 2026-27.
        Shortlist of eligible examinees will be published on 18 January 2027.
        Admission tests will be held:
        Unit C: 05 February 2027, 10:00 AM–11:00 AM.
        """
        extracted = extract_circular_fields(
            sample_text,
            university_name="Military Institute of Science and Technology",
            source_url="https://admission.mist.ac.bd/apply",
            use_gemini_refinement=False,
        )
        self.assertEqual(extracted["examDate"], "2027-02-05")
        self.assertIsNone(extracted["admitCardDate"])
        self.assertEqual(extracted["examTime"], "10:00 AM–11:00 AM")
        self.assertEqual(extracted["examDateStatus"], "confirmed")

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

        placeholder = dict(
            extracted,
            eligibilityCriteria="Please check the official admission circular for detailed eligibility requirements.",
            gpaRequirements={},
            subjectEligibility=None,
            requirementsByGroup={},
        )
        held_placeholder = validate_extracted_circular(placeholder, registry_entry=uni)
        self.assertFalse(held_placeholder.valid)
        self.assertEqual(held_placeholder.status, "needs_review")
        self.assertTrue(any("eligibility is missing" in x.lower() for x in held_placeholder.review_reasons))

        leaked_groups = {
            key: {"eligible": True, "status": "verified", "text": "Science group applicants require GPA 4.00."}
            for key in ("science", "business", "humanities")
        }
        group_bleed = validate_extracted_circular(
            dict(extracted, requirementsByGroup=leaked_groups),
            registry_entry=uni,
        )
        self.assertFalse(group_bleed.valid)
        self.assertTrue(any("assigned to multiple student groups" in x for x in group_bleed.review_reasons))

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

    def test_stale_admission_cycle_is_rejected_and_yearless_cycle_is_held(self):
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "allowedDomains": ["duet.ac.bd"]}
        base = {
            "sourceUrl": "https://admission.duet.ac.bd/circular.pdf",
            "circularPdfUrl": "https://admission.duet.ac.bd/circular.pdf",
            "cycle": "2025-26",
            "applicationOpenDate": None,
            "applicationDeadline": None,
            "examDate": None,
            "eligibilityCriteria": "Science applicants require SSC GPA 3.50 and Diploma CGPA 3.00.",
            "gpaRequirements": {"sscMin": 3.5},
            "subjectEligibility": "Science group required.",
            "canonicalUnitKey": None,
            "units": ["Undergraduate"],
        }
        stale = validate_extracted_circular(base, registry_entry=uni)
        self.assertFalse(stale.valid)
        self.assertEqual(stale.status, "rejected")
        self.assertTrue(any("stale admission cycle" in item.lower() for item in stale.errors))

        yearless = validate_extracted_circular(
            dict(base, cycle="Spring"),
            registry_entry=uni,
        )
        self.assertFalse(yearless.valid)
        self.assertEqual(yearless.status, "needs_review")
        self.assertTrue(any("cycle year is missing" in item.lower() for item in yearless.review_reasons))

    def test_current_cycle_dates_must_not_predate_cycle_year(self):
        uni = {"slug": "afmc", "name": "AFMC", "shortName": "AFMC", "allowedDomains": ["afmc.edu.bd"]}
        base = {
            "sourceUrl": "https://www.afmc.edu.bd/admission",
            "circularPdfUrl": "https://www.afmc.edu.bd/admission/circular.pdf",
            "cycle": "2026-27",
            "applicationOpenDate": "2025-11-11",
            "applicationDeadline": "2025-12-22",
            "examDate": "2025-12-22",
            "eligibilityCriteria": "Science applicants require SSC GPA 4.00 and HSC GPA 4.00.",
            "gpaRequirements": {"sscMin": 4.0, "hscMin": 4.0},
            "subjectEligibility": "Science group required.",
            "units": ["MBBS"],
        }
        stale_dates = validate_extracted_circular(base, registry_entry=uni)
        self.assertFalse(stale_dates.valid)
        self.assertEqual(stale_dates.status, "rejected")
        self.assertTrue(any("predates admission cycle" in item.lower() for item in stale_dates.errors))

    def test_spring_2027_may_open_in_2026_but_requires_explicit_year(self):
        uni = {"slug": "seu", "name": "SEU", "shortName": "SEU", "allowedDomains": ["seu.edu.bd"]}
        valid_spring = {
            "sourceUrl": "https://english.seu.edu.bd/admissions",
            "cycle": "Spring 2027",
            "applicationOpenDate": "2026-10-19",
            "applicationDeadline": "2026-12-29",
            "examDate": "2027-01-02",
            "eligibilityCriteria": "Applicants require SSC GPA 2.50 and HSC GPA 2.50 separately.",
            "gpaRequirements": {"sscMin": 2.5, "hscMin": 2.5},
            "applicationFee": "BDT 1,000",
            "units": ["Undergraduate Programs"],
        }
        accepted = validate_extracted_circular(valid_spring, registry_entry=uni)
        self.assertTrue(accepted.valid)

        yearless = validate_extracted_circular(
            dict(valid_spring, cycle="Spring"),
            registry_entry=uni,
        )
        self.assertFalse(yearless.valid)
        self.assertEqual(yearless.status, "needs_review")
        self.assertTrue(any("cycle year is missing" in item.lower() for item in yearless.review_reasons))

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
            state_path.write_text(
                json.dumps({
                    "cursor": 0,
                    "sources": {},
                    "reviewQueue": [{
                        "university": "DUET",
                        "slug": "duet",
                        "unitKey": None,
                        "cycle": "2026-27",
                        "sourceUrl": "https://admission.duet.ac.bd/",
                        "status": "needs_review",
                        "reasons": ["stale review item"],
                        "detectedAt": "2026-11-01T10:00:00+06:00",
                    }],
                }),
                encoding="utf-8",
            )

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
            self.assertEqual(report["universitiesScheduledThisRun"], 2)
            self.assertEqual(report["universitiesCheckedThisRun"], 2)
            self.assertEqual(report["universitiesRemainingThisRun"], 0)
            self.assertEqual(report["successfullyScannedUniversities"], 1)
            self.assertEqual(report["failedScans"], 1)
            self.assertEqual(report["autoPublishedBoxes"], 1)
            self.assertEqual(len(report["recentErrors"]), 1)

            exams = load_data_exams(data_path)
            self.assertEqual(len(exams), 1)
            self.assertEqual(exams[0]["universityShortName"], "DUET")
            self.assertEqual(exams[0]["examDate"], "2027-01-25")
            self.assertEqual(load_monitoring_state(state_path)["reviewQueue"], [])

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
            self.assertEqual(state1["universitiesScheduledThisRun"], 1)
            self.assertEqual(state1["universitiesCheckedThisRun"], 1)
            self.assertEqual(state1["universitiesRemainingThisRun"], 0)
            saved_state = load_monitoring_state(state_path)
            self.assertEqual(saved_state["cursor"], 1)


class CorrectnessUpgradeTests(unittest.TestCase):
    def test_gemini_refinement_skips_postgraduate_only_documents(self):
        from circular_pipeline.extractor import extract_circular_unit_payloads

        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": "test-key"}):
            with mock.patch("circular_pipeline.extractor._apply_gemini_safe_fill") as refine:
                extract_circular_unit_payloads(
                    """MBA Admission 2026-27
Minimum CGPA 2.50
Application deadline 20 December 2026""",
                    uni_slug="nsu",
                    university_name="North South University",
                    source_url="https://admissions.northsouth.edu/faq/7",
                    use_gemini_refinement=True,
                )
                refine.assert_not_called()

    def test_mixed_ug_pg_html_lines_are_separated_without_false_ambiguity(self):
        from circular_pipeline.extractor import classify_ug_pg_scope

        text = (
            "Undergraduate Admission 2026-27\n"
            "Application deadline: 20 December 2026\n"
            "Eligibility: SSC GPA 3.50 and HSC GPA 3.50.\n"
            "MBA Admission\n"
            "Application deadline: 15 December 2026\n"
            "Minimum bachelor CGPA 2.50."
        )
        result = classify_ug_pg_scope(text)
        self.assertEqual(result["ugPgScope"], "mixed_ug_pg")
        self.assertFalse(result["ugPgAmbiguous"])
        self.assertIn("Undergraduate Admission", result["ugText"])
        self.assertNotIn("MBA Admission", result["ugText"])
        self.assertNotIn("Minimum bachelor CGPA", result["ugText"])

    def test_t01_t02_ju_has_seven_boxes_including_c1_and_separate_iba_ju(self):
        repo_root = Path(__file__).resolve().parents[3]
        exams = load_data_exams(repo_root / "data.js")
        reg = ensure_registry(registry_path=repo_root / "university-registry.json", data_path=repo_root / "data.js", merge_curated=False)
        ju = next(u for u in reg["universities"] if u["slug"] == "ju")

        from circular_pipeline.unit_registry import check_university_unit_completeness, resolve_canonical_unit

        comp = check_university_unit_completeness(ju, exams)
        self.assertTrue(comp.complete, msg=f"JU completeness warnings: {comp.warnings}")
        self.assertEqual(comp.expected_count, 7)
        self.assertEqual(comp.verified_count, 7)
        self.assertEqual(
            set(comp.present_keys),
            {"unit_a", "unit_b", "unit_c", "unit_c1", "unit_d", "unit_e", "iba_ju"},
        )
        self.assertFalse(comp.missing_iba_ju)

        # Ensure IBA-JU resolves distinctly from regular units
        iba_row = next(r for r in exams if r.get("canonicalUnitKey") == "iba_ju")
        self.assertEqual(iba_row["universityShortName"], "IBA-JU")
        spec = resolve_canonical_unit("ju", iba_row["unit"], row=iba_row)
        self.assertIsNotNone(spec)
        self.assertEqual(spec.canonical_key, "iba_ju")

    def test_t03_t04_missing_ju_regular_unit_or_missing_iba_ju_triggers_incomplete_warning(self):
        from circular_pipeline.unit_registry import check_university_unit_completeness

        ju = {"slug": "ju", "name": "Jahangirnagar University (JU)", "shortName": "JU", "allowedDomains": ["juniv.edu", "iba-ju.edu.bd"]}
        six_regular = [
            {"universityName": "Jahangirnagar University (JU)", "universityShortName": "JU", "unit": f"{u} Unit", "canonicalUnitKey": key, "cycle": "2026-27"}
            for u, key in (("A", "unit_a"), ("B", "unit_b"), ("C", "unit_c"), ("C1", "unit_c1"), ("D", "unit_d"), ("E", "unit_e"))
        ]
        # Missing IBA-JU must warn and fail completeness even with 5 regular units
        comp_no_iba = check_university_unit_completeness(ju, six_regular)
        self.assertFalse(comp_no_iba.complete)
        self.assertTrue(comp_no_iba.missing_iba_ju)
        self.assertEqual(comp_no_iba.missing_keys, ["iba_ju"])
        self.assertTrue(any("6/7" in w for w in comp_no_iba.warnings))

        # Missing regular Unit C must report missing_regular_units
        without_c = [r for r in six_regular if r["canonicalUnitKey"] != "unit_c"] + [
            {"universityName": "Jahangirnagar University — IBA-JU", "universityShortName": "IBA-JU", "unit": "BBA — IBA-JU", "canonicalUnitKey": "iba_ju", "cycle": "2026-27"}
        ]
        comp_no_c = check_university_unit_completeness(ju, without_c)
        self.assertFalse(comp_no_c.complete)
        self.assertFalse(comp_no_c.missing_iba_ju)
        self.assertEqual(comp_no_c.missing_keys, ["unit_c"])
        self.assertEqual(len(comp_no_c.missing_regular_units), 1)

    def test_t05_t06_t07_t08_unit_isolation_same_day_shifts_table_and_revised_notice(self):
        from circular_pipeline.extractor import extract_circular_unit_payloads

        uni = {
            "slug": "ju",
            "name": "Jahangirnagar University (JU)",
            "shortName": "JU",
            "institutionType": "Public",
            "admissionPortalUrl": "https://admission.juniv.edu/",
            "allowedDomains": ["juniv.edu", "admission.juniv.edu"],
        }
        rows: list[dict] = []

        # T07 & T06: Table with separate dates and same-date distinct shifts
        table_text = """
        Jahangirnagar University (JU) Undergraduate Admission Circular Session: 2026-27
        Application starts: 22 November 2026
        Application deadline: 18 December 2026
        Unit A | Admission test date: 10 January 2027 at 09:00 AM Morning Shift | Fee: BDT 900 | Eligibility: Science minimum SSC GPA 4.00 HSC GPA 4.00
        Unit B | Admission test date: 10 January 2027 at 02:30 PM Afternoon Shift | Fee: BDT 900 | Eligibility: Humanities minimum SSC GPA 3.50 HSC GPA 3.50
        Unit C | Admission test date: 14 January 2027 at 10:00 AM Morning Shift | Fee: BDT 900 | Eligibility: Humanities minimum SSC GPA 3.50 HSC GPA 3.50
        """
        bundle = extract_circular_unit_payloads(
            table_text,
            uni_slug="ju",
            university_name=uni["name"],
            source_url="https://admission.juniv.edu/schedule-2026-27",
        )
        self.assertEqual(len(bundle["unitPayloads"]), 3)
        for p in bundle["unitPayloads"]:
            outcome = validate_extracted_circular(p, registry_entry=uni, require_unit_key=True)
            self.assertTrue(outcome.valid, msg=f"Errors: {outcome.errors} Review: {outcome.review_reasons}")
            upsert_admission_box(rows, uni=uni, extracted=p, confidence_score=outcome.confidence_score, content_hash="h_table", now_iso="2026-12-01T10:00:00+06:00")

        by_key = {r["canonicalUnitKey"]: r for r in rows}
        self.assertEqual(by_key["unit_a"]["examDate"], "2027-01-10")
        self.assertEqual(by_key["unit_a"]["examTime"], "09:00 AM")
        self.assertIn("morning", str(by_key["unit_a"]["examShift"]).lower())

        self.assertEqual(by_key["unit_b"]["examDate"], "2027-01-10")
        self.assertEqual(by_key["unit_b"]["examTime"], "02:30 PM")
        self.assertIn("afternoon", str(by_key["unit_b"]["examShift"]).lower())

        self.assertEqual(by_key["unit_c"]["examDate"], "2027-01-14")

        # T05 & T08: Revised notice for Unit C ONLY must update Unit C without touching Unit A or Unit B
        revised_c = """
        Jahangirnagar University (JU) Undergraduate Revised Notice Session: 2026-27
        Unit C rescheduled admission test date: 16 January 2027 at 11:00 AM.
        Application deadline: 18 December 2026.
        """
        bundle_c = extract_circular_unit_payloads(
            revised_c,
            uni_slug="ju",
            university_name=uni["name"],
            source_url="https://admission.juniv.edu/unit-c-revised",
        )
        self.assertEqual(len(bundle_c["unitPayloads"]), 1)
        p_c = bundle_c["unitPayloads"][0]
        self.assertEqual(p_c["canonicalUnitKey"], "unit_c")
        action_c, _ = upsert_admission_box(rows, uni=uni, extracted=p_c, confidence_score=0.9, content_hash="h_rev_c", now_iso="2026-12-05T10:00:00+06:00")
        self.assertEqual(action_c, "updated")

        by_key_after = {r["canonicalUnitKey"]: r for r in rows}
        self.assertEqual(by_key_after["unit_c"]["examDate"], "2027-01-16")
        self.assertEqual(by_key_after["unit_c"]["previousExamDate"], "2027-01-14")
        self.assertEqual(by_key_after["unit_a"]["examDate"], "2027-01-10")
        self.assertEqual(by_key_after["unit_a"]["examTime"], "09:00 AM")
        self.assertEqual(by_key_after["unit_b"]["examDate"], "2027-01-10")
        self.assertEqual(by_key_after["unit_b"]["examTime"], "02:30 PM")

    def test_t09_duplicate_circular_submission_creates_zero_duplicate_rows_or_notices(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            reg_path = tpath / "reg.json"
            data_path = tpath / "data.js"
            notices_path = tpath / "notices.js"
            state_path = tpath / "state.json"
            status_path = tpath / "status.json"
            save_data_exams([], data_path)
            save_notices_list([], notices_path)
            save_registry(
                {
                    "universities": [
                        {
                            "slug": "duet",
                            "name": "DUET",
                            "shortName": "DUET",
                            "institutionType": "Public",
                            "conductsAdmissionTest": True,
                            "monitoringEnabled": True,
                            "admissionPortalUrl": "https://admission.duet.ac.bd/",
                            "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
                            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
                        }
                    ]
                },
                reg_path,
            )
            html_v1 = "<html><body><h1>DUET Undergraduate Admission 2026-27</h1><p>Application deadline: 05 December 2026. Exam Date: 22 December 2026 at 10:00 AM. Eligibility: Candidates must have minimum SSC GPA 3.50 and HSC GPA 3.50 in the Science group.</p></body></html>"
            # Minor whitespace change alters hash but identical extracted fields
            html_v2 = "<html><body><h1>DUET Undergraduate Admission 2026-27</h1><p>Application deadline: 05 December 2026.   Exam Date: 22 December 2026 at 10:00 AM. Eligibility: Candidates must have minimum SSC GPA 3.50 and HSC GPA 3.50 in the Science group.</p></body></html>"
            current = {"html": html_v1}

            def fetch(url, **_kw):
                return {"status": 200, "unchanged": False, "url": url, "contentType": "text/html", "raw": current["html"].encode("utf-8"), "text": current["html"]}

            r1 = run_autonomous_cycle(run_discovery=False, sync_supabase=False, registry_path=reg_path, data_path=data_path, notices_path=notices_path, state_path=state_path, status_path=status_path, fetch_html_fn=fetch)
            self.assertEqual(r1["autoPublishedBoxes"], 1)
            from circular_pipeline.publisher import load_notices_list
            self.assertEqual(len(load_notices_list(notices_path)), 1)

            current["html"] = html_v2
            r2 = run_autonomous_cycle(run_discovery=False, sync_supabase=False, registry_path=reg_path, data_path=data_path, notices_path=notices_path, state_path=state_path, status_path=status_path, fetch_html_fn=fetch)
            self.assertEqual(r2["autoPublishedBoxes"], 0)
            self.assertEqual(r2["updatedCirculars"], 0)
            self.assertEqual(len(load_data_exams(data_path)), 1)
            self.assertEqual(len(load_notices_list(notices_path)), 1)

    def test_t10_t11_t12_english_and_bangla_date_ranges_and_non_range_isolation(self):
        from circular_pipeline.extractor import find_date_ranges

        # T10: English ranges
        r_en1 = find_date_ranges("Tentative admission test dates: 10–21 January 2027.")
        self.assertEqual(len(r_en1), 1)
        self.assertEqual(r_en1[0]["rangeStr"], "2027-01-10 to 2027-01-21")

        r_en2 = find_date_ranges("Application window: 28 December 2026 to 05 January 2027.")
        self.assertEqual(len(r_en2), 1)
        self.assertEqual(r_en2[0]["rangeStr"], "2026-12-28 to 2027-01-05")

        # T11: Bangla ranges
        r_bn1 = find_date_ranges("সম্ভাব্য ভর্তি পরীক্ষার তারিখ: ১০ থেকে ২১ জানুয়ারি ২০২৭ পর্যন্ত।")
        self.assertEqual(len(r_bn1), 1)
        self.assertEqual(r_bn1[0]["rangeStr"], "2027-01-10 to 2027-01-21")

        r_bn2 = find_date_ranges("আবেদন চলবে ২২ নভেম্বর ২০২৬ হতে ১৮ ডিসেম্বর ২০২৬ পর্যন্ত।")
        self.assertEqual(len(r_bn2), 1)
        self.assertEqual(r_bn2[0]["rangeStr"], "2026-11-22 to 2026-12-18")

        # T12: Unrelated separate dates MUST NEVER become a range
        sep = find_date_ranges("Unit A exam date: 10 January 2027. Unit B exam date: 21 January 2027.")
        self.assertEqual(sep, [])

    def test_t13_t20_tentative_to_confirmed_upgrade_and_preliminary_guard(self):
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/"}
        rows: list[dict] = []

        tentative_payload = {
            "cycle": "2026-27",
            "applicationDeadline": "2026-12-18",
            "examDate": "2027-01-10 to 2027-01-21",
            "examDateStart": "2027-01-10",
            "examDateEnd": "2027-01-21",
            "examDateStatus": "tentative",
            "examDateType": "range",
            "sourceUrl": "https://admission.duet.ac.bd/",
        }
        a1, _ = upsert_admission_box(rows, uni=uni, extracted=tentative_payload, confidence_score=0.9, content_hash="h1")
        self.assertEqual(a1, "created")
        self.assertEqual(rows[0]["examDateStatus"], "tentative")

        # T13: Confirmed exact schedule supersedes tentative range
        confirmed_payload = {
            "cycle": "2026-27",
            "applicationDeadline": "2026-12-18",
            "examDate": "2027-01-15",
            "examDateStart": "2027-01-15",
            "examDateEnd": "2027-01-15",
            "examDateStatus": "confirmed",
            "examDateType": "final",
            "examTime": "10:00 AM",
            "sourceUrl": "https://admission.duet.ac.bd/",
        }
        a2, _ = upsert_admission_box(rows, uni=uni, extracted=confirmed_payload, confidence_score=0.95, content_hash="h2")
        self.assertEqual(a2, "updated")
        self.assertEqual(rows[0]["examDate"], "2027-01-15")
        self.assertEqual(rows[0]["examDateStatus"], "confirmed")
        self.assertEqual(rows[0]["examDateType"], "final")

        # T20: Preliminary schedule MUST NOT overwrite confirmed final schedule
        prelim_payload = {
            "cycle": "2026-27",
            "examDate": "2027-01-10 to 2027-01-21",
            "examDateStatus": "tentative",
            "examDateType": "preliminary",
            "sourceUrl": "https://admission.duet.ac.bd/",
        }
        a3, _ = upsert_admission_box(rows, uni=uni, extracted=prelim_payload, confidence_score=0.85, content_hash="h3")
        self.assertEqual(a3, "unchanged")
        self.assertEqual(rows[0]["examDate"], "2027-01-15")
        self.assertEqual(rows[0]["examDateType"], "final")

    def test_t14_admission_cycle_isolation_and_unclear_cycle_held_for_review(self):
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/", "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"]}
        rows = [
            {
                "id": "duet-2025-26",
                "universityName": "DUET",
                "universityShortName": "DUET",
                "unit": "Undergraduate",
                "admissionType": "Public",
                "cycle": "2025-26",
                "examDate": "2025-12-20",
                "officialUrl": "https://admission.duet.ac.bd/",
            }
        ]
        # New 2026-27 circular MUST NOT overwrite 2025-26 box
        payload_26 = {
            "cycle": "2026-27",
            "applicationDeadline": "2026-12-05",
            "examDate": "2026-12-22",
            "units": ["Undergraduate"],
            "sourceUrl": "https://admission.duet.ac.bd/",
        }
        action, _ = upsert_admission_box(rows, uni=uni, extracted=payload_26, confidence_score=0.9, content_hash="h26")
        self.assertEqual(action, "created")
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["examDate"], "2025-12-20")
        self.assertEqual(rows[1]["cycle"], "2026-27")

        # Missing cycle must go to needs_review
        unclear = extract_circular_fields(
            "Undergraduate Admission Circular. Application deadline: 05 December 2026. Exam Date: 22 December 2026.",
            university_name="DUET",
            source_url="https://admission.duet.ac.bd/",
            use_gemini_refinement=False,
        )
        outcome = validate_extracted_circular(unclear, registry_entry=uni)
        self.assertFalse(outcome.valid)
        self.assertEqual(outcome.status, "needs_review")

    def test_t15_t16_postgraduate_rejection_and_mixed_ug_pg_isolation(self):
        uni = {"slug": "ju", "name": "JU", "shortName": "JU", "allowedDomains": ["juniv.edu", "iba-ju.edu.bd"]}

        # T15: Postgraduate-only circular rejected
        pg_only = extract_circular_fields(
            "MBA, EMBA and PhD Admission Circular Session: 2026-27. Application deadline: 10 December 2026. Exam Date: 20 December 2026.",
            university_name="IBA-JU",
            source_url="https://www.iba-ju.edu.bd/admission",
            use_gemini_refinement=False,
        )
        pg_out = validate_extracted_circular(pg_only, registry_entry=uni)
        self.assertFalse(pg_out.valid)
        self.assertEqual(pg_out.status, "rejected")

        # T16a: Cleanly separated BBA vs MBA/WMBA page isolates BBA UG date cleanly
        clean_mixed = (
            "Undergraduate BBA Admission Circular Session: 2026-27\n"
            "BBA admission test date: 18 January 2027. Application deadline: 20 December 2026. Eligibility: SSC GPA 4.00 and HSC GPA 4.00.\n\n"
            "Postgraduate MBA & WMBA Admission Circular Session: 2026-27\n"
            "MBA exam date: 28 February 2027. Eligibility: Bachelor degree."
        )
        ext_clean = extract_circular_fields(clean_mixed, university_name="IBA-JU", source_url="https://www.iba-ju.edu.bd/admission", use_gemini_refinement=False)
        self.assertFalse(ext_clean["ugPgAmbiguous"])
        self.assertEqual(ext_clean["examDate"], "2027-01-18")

        # T16b: Ambiguous entangled UG+PG clause triggers needs_review
        entangled = (
            "BBA and MBA Combined Admission Schedule 2026-27: Written exam date 25 January 2027, Application deadline 30 December 2026."
        )
        ext_amb = extract_circular_fields(entangled, university_name="IBA-JU", source_url="https://www.iba-ju.edu.bd/admission", use_gemini_refinement=False)
        self.assertTrue(ext_amb["ugPgAmbiguous"])
        amb_out = validate_extracted_circular(ext_amb, registry_entry=uni)
        self.assertFalse(amb_out.valid)
        self.assertEqual(amb_out.status, "needs_review")

    def test_group_names_in_program_titles_do_not_create_false_eligibility(self):
        from circular_pipeline.extractor import extract_requirements_by_group

        text = (
            "Bachelor of Science in Science & Engineering (BSCSE) [141 Credits] "
            "in Data Science achieve a minimum GPA of 3.50."
        )
        groups = extract_requirements_by_group(text)
        self.assertEqual(groups["science"]["status"], "not_published")
        self.assertEqual(groups["science"]["text"], "")

    def test_t17_seven_group_eligibility_independence_never_copies_across_groups(self):
        from circular_pipeline.extractor import extract_requirements_by_group

        text = (
            "Science group applicants need SSC GPA 4.00 and HSC GPA 4.00 with Mathematics and Physics minimum grade B. "
            "Humanities group applicants need SSC GPA 3.50 and HSC GPA 3.50. "
            "Madrasa Alim applicants require Dakhil and Alim GPA 3.50 with equivalence condition."
        )
        groups = extract_requirements_by_group(text)
        self.assertEqual(set(groups.keys()), {"science", "business", "humanities", "madrasa", "technical", "oLevelALevel", "others"})
        self.assertEqual(groups["science"]["status"], "verified")
        self.assertAlmostEqual(groups["science"]["sscMin"], 4.0)
        self.assertIn("Mathematics", groups["science"]["requiredSubjects"])

        self.assertEqual(groups["humanities"]["status"], "verified")
        self.assertAlmostEqual(groups["humanities"]["sscMin"], 3.5)

        self.assertEqual(groups["madrasa"]["status"], "verified")
        # Unmentioned groups MUST stay not_published and NEVER receive Science text/GPA
        for absent in ("business", "technical", "oLevelALevel", "others"):
            self.assertEqual(groups[absent]["status"], "not_published")
            self.assertIsNone(groups[absent]["eligible"])
            self.assertEqual(groups[absent]["text"], "")

    def test_t18_conflicting_official_sources_route_to_review_queue_without_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            reg_path = tpath / "reg.json"
            data_path = tpath / "data.js"
            notices_path = tpath / "notices.js"
            state_path = tpath / "state.json"
            status_path = tpath / "status.json"
            save_data_exams(
                [
                    {
                        "id": "duet-existing",
                        "universityName": "DUET",
                        "universityShortName": "DUET",
                        "unit": "Undergraduate",
                        "admissionType": "Public",
                        "cycle": "2026-27",
                        "examDate": "2027-01-10",
                        "officialUrl": "https://admission.duet.ac.bd/",
                    }
                ],
                data_path,
            )
            save_notices_list([], notices_path)
            save_registry(
                {
                    "universities": [
                        {
                            "slug": "duet",
                            "name": "DUET",
                            "shortName": "DUET",
                            "institutionType": "Public",
                            "conductsAdmissionTest": True,
                            "monitoringEnabled": True,
                            "admissionPortalUrl": "https://admission.duet.ac.bd/portal",
                            "noticeBoardUrls": ["https://admission.duet.ac.bd/notice"],
                            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
                        }
                    ]
                },
                reg_path,
            )

            def conflict_fetch(url, **_kw):
                if "/notice" in url:
                    html = "<html><body><h1>DUET Undergraduate 2026-27</h1><p>Application deadline: 05 January 2027. Exam Date: 20 January 2027. Eligibility: Candidates must have minimum SSC GPA 3.50 and HSC GPA 3.50 in the Science group.</p></body></html>"
                else:
                    html = "<html><body><h1>DUET Undergraduate 2026-27</h1><p>Application deadline: 05 January 2027. Exam Date: 25 January 2027. Eligibility: Candidates must have minimum SSC GPA 3.50 and HSC GPA 3.50 in the Science group.</p></body></html>"
                return {"status": 200, "unchanged": False, "url": url, "contentType": "text/html", "raw": html.encode("utf-8"), "text": html}

            report = run_autonomous_cycle(
                run_discovery=False,
                sync_supabase=False,
                registry_path=reg_path,
                data_path=data_path,
                notices_path=notices_path,
                state_path=state_path,
                status_path=status_path,
                fetch_html_fn=conflict_fetch,
            )
            self.assertGreaterEqual(report["heldForReview"], 1)
            self.assertEqual(report["updatedCirculars"], 0)
            exams = load_data_exams(data_path)
            self.assertEqual(exams[0]["examDate"], "2027-01-10")
            state = load_monitoring_state(state_path)
            self.assertTrue(any("Conflicting examDate" in str(r) for item in state["reviewQueue"] for r in item.get("reasons", [])))

    def test_t19_manual_override_protection_preserves_manual_and_records_ai_provenance(self):
        from circular_pipeline.publisher import apply_manual_override, release_manual_override

        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/"}
        rows: list[dict] = []
        upsert_admission_box(
            rows,
            uni=uni,
            extracted={"cycle": "2026-27", "examDate": "2027-01-10", "sourceUrl": "https://admission.duet.ac.bd/"},
            confidence_score=0.9,
            content_hash="h1",
        )
        apply_manual_override(rows[0], "examDate", "2027-01-12", editor="abed", now_iso="2026-12-01T12:00:00+06:00")
        self.assertEqual(rows[0]["examDate"], "2027-01-12")
        self.assertTrue(rows[0]["manualOverrides"]["examDate"])

        # Subsequent AI extraction MUST NOT overwrite manual examDate, while logging AI suggestion in provenance
        action, _ = upsert_admission_box(
            rows,
            uni=uni,
            extracted={"cycle": "2026-27", "examDate": "2027-01-18", "applicationFee": "BDT 1,200", "sourceUrl": "https://admission.duet.ac.bd/"},
            confidence_score=0.95,
            content_hash="h2",
        )
        self.assertEqual(action, "updated")  # fee updated
        self.assertEqual(rows[0]["examDate"], "2027-01-12")
        self.assertEqual(rows[0]["applicationFee"], "BDT 1,200")
        self.assertEqual(rows[0]["fieldProvenance"]["examDate"]["aiValue"], "2027-01-18")
        self.assertEqual(rows[0]["fieldProvenance"]["examDate"]["manualValue"], "2027-01-12")
        self.assertEqual(rows[0]["fieldProvenance"]["examDate"]["activeSource"], "manual")

        # Releasing manual override reapplies AI value cleanly
        release_manual_override(rows[0], "examDate", reapply_ai=True)
        self.assertEqual(rows[0]["examDate"], "2027-01-18")
        self.assertEqual(rows[0]["fieldProvenance"]["examDate"]["activeSource"], "ai")

    def test_t21_failed_extraction_leaves_existing_published_records_untouched(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            reg_path = tpath / "reg.json"
            data_path = tpath / "data.js"
            notices_path = tpath / "notices.js"
            state_path = tpath / "state.json"
            status_path = tpath / "status.json"
            original = [
                {
                    "id": "duet-stable",
                    "universityName": "DUET",
                    "universityShortName": "DUET",
                    "unit": "Undergraduate",
                    "admissionType": "Public",
                    "cycle": "2026-27",
                    "examDate": "2027-01-20",
                    "officialUrl": "https://admission.duet.ac.bd/",
                }
            ]
            save_data_exams(original, data_path)
            save_notices_list([], notices_path)
            save_registry(
                {
                    "universities": [
                        {
                            "slug": "duet",
                            "name": "DUET",
                            "shortName": "DUET",
                            "institutionType": "Public",
                            "conductsAdmissionTest": True,
                            "monitoringEnabled": True,
                            "admissionPortalUrl": "https://admission.duet.ac.bd/",
                            "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
                            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
                        }
                    ]
                },
                reg_path,
            )

            def failing_fetch(_url, **_kw):
                raise RuntimeError("HTTP 503 Service Unavailable")

            report = run_autonomous_cycle(
                run_discovery=False,
                sync_supabase=False,
                registry_path=reg_path,
                data_path=data_path,
                notices_path=notices_path,
                state_path=state_path,
                status_path=status_path,
                fetch_html_fn=failing_fetch,
            )
            self.assertEqual(report["status"], "failed")
            self.assertFalse(report["dataModified"])
            self.assertEqual(load_data_exams(data_path), original)

    def test_t22_ambiguous_unidentified_unit_for_multi_unit_university_routes_to_review(self):
        uni = {"slug": "ju", "name": "JU", "shortName": "JU", "institutionType": "Public", "admissionPortalUrl": "https://admission.juniv.edu/", "allowedDomains": ["juniv.edu", "admission.juniv.edu"]}
        # No clear unit named for multi-unit JU
        text = (
            "Jahangirnagar University (JU) Undergraduate Admission Notice Session: 2026-27. "
            "Application deadline: 20 December 2026. Exam Date: 12 January 2027. Eligibility: Minimum GPA 3.50."
        )
        extracted = extract_circular_fields(text, university_name="JU", source_url="https://admission.juniv.edu/general", use_gemini_refinement=False, uni_slug="ju")
        outcome = validate_extracted_circular(extracted["unitPayloads"][0], registry_entry=uni, require_unit_key=True)
        self.assertFalse(outcome.valid)
        self.assertEqual(outcome.status, "needs_review")

        # Also publisher itself refuses to guess on ambiguous multi-unit upsert
        rows: list[dict] = []
        action, _ = upsert_admission_box(rows, uni=uni, extracted=extracted["unitPayloads"][0], confidence_score=0.9, content_hash="h_amb")
        self.assertEqual(action, "skipped")
        self.assertEqual(rows, [])



    def test_ju_c1_is_a_distinct_canonical_unit_from_c(self):
        from circular_pipeline.unit_registry import resolve_canonical_unit, check_university_unit_completeness
        c = resolve_canonical_unit("ju", "C Unit")
        c1 = resolve_canonical_unit("ju", "C1 Unit")
        c1_bn = resolve_canonical_unit("ju", "সি-১ ইউনিট")
        self.assertEqual(c.canonical_key, "unit_c")
        self.assertEqual(c1.canonical_key, "unit_c1")
        self.assertEqual(c1_bn.canonical_key, "unit_c1")
        ju = {"slug": "ju", "name": "Jahangirnagar University (JU)", "shortName": "JU"}
        old_cycle = [{"universityName": ju["name"], "universityShortName": "JU", "unit": "A Unit", "canonicalUnitKey": "unit_a", "cycle": "2025-26"}]
        report = check_university_unit_completeness(ju, old_cycle, cycle_prefix="2026-27")
        self.assertEqual(report.verified_count, 0)
        self.assertFalse(report.complete)

    def test_unknown_cycle_never_updates_legacy_record(self):
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/"}
        rows = [{"id": "legacy", "universityName": "DUET", "universityShortName": "DUET", "unit": "Undergraduate", "examDate": "2027-01-10"}]
        action, _ = upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "examDate": "2027-01-18"}, confidence_score=0.9, content_hash="cycle_guard")
        self.assertEqual(action, "created")
        self.assertEqual(rows[0]["examDate"], "2027-01-10")
        self.assertEqual(rows[1]["examDate"], "2027-01-18")
        self.assertEqual(rows[1]["cycle"], "2026-27")

    def test_unit_specific_application_deadline_does_not_leak_to_another_unit(self):
        from circular_pipeline.extractor import extract_circular_unit_payloads
        text = """
        JU Undergraduate Admission Circular Session: 2026-27
        Unit A
        Application deadline: 18 December 2026
        Admission test date: 10 January 2027
        Unit B
        Admission test date: 12 January 2027
        """
        bundle = extract_circular_unit_payloads(text, uni_slug="ju", university_name="Jahangirnagar University", source_url="https://admission.juniv.edu/test")
        by_key = {p["canonicalUnitKey"]: p for p in bundle["unitPayloads"]}
        self.assertEqual(by_key["unit_a"]["applicationDeadline"], "2026-12-18")
        self.assertIsNone(by_key["unit_b"].get("applicationDeadline"))
        self.assertEqual(by_key["unit_a"]["examDate"], "2027-01-10")
        self.assertEqual(by_key["unit_b"]["examDate"], "2027-01-12")

    def test_manual_application_fee_override_is_protected(self):
        from circular_pipeline.publisher import apply_manual_override
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/"}
        rows = []
        upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "applicationFee": "BDT 1,000"}, confidence_score=0.9, content_hash="fee1")
        apply_manual_override(rows[0], "applicationFee", "BDT 1,200", editor="admin")
        action, _ = upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "applicationFee": "BDT 1,500"}, confidence_score=0.95, content_hash="fee2")
        self.assertEqual(action, "unchanged")
        self.assertEqual(rows[0]["applicationFee"], "BDT 1,200")
        self.assertEqual(rows[0]["fieldProvenance"]["applicationFee"]["aiValue"], "BDT 1,500")

    def test_cancelled_schedule_status_updates_without_replacement_date(self):
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/"}
        rows = []
        upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "examDate": "2027-01-10"}, confidence_score=0.9, content_hash="cancel0")
        action, _ = upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "examDateStatus": "cancelled"}, confidence_score=0.95, content_hash="cancel1")
        self.assertEqual(action, "updated")
        self.assertEqual(rows[0]["examDate"], "2027-01-10")
        self.assertEqual(rows[0]["examDateStatus"], "cancelled")

    def test_supabase_admission_rows_resolve_university_slug_for_iba_ju(self):
        from circular_pipeline.supabase_sync import build_admission_record_rows
        universities = [{"slug": "ju", "name": "Jahangirnagar University (JU)", "shortName": "JU"}, {"slug": "ru", "name": "University of Rajshahi (RU)", "shortName": "RU"}]
        exams = [
            {"id": "iba-ju-2026-27", "universityName": "Jahangirnagar University — IBA-JU", "universityShortName": "IBA-JU", "unit": "IBA-JU", "cycle": "2026-27", "officialUrl": "https://admission.juniv.edu/"},
            {"id": "ru-iba-2026-27", "universityName": "University of Rajshahi — IBA", "universityShortName": "RU IBA", "unit": "IBA", "cycle": "2026-27", "officialUrl": "https://admission.ru.ac.bd/"},
        ]
        rows = build_admission_record_rows(exams, universities)
        self.assertEqual(rows[0]["university_slug"], "ju")
        self.assertEqual(rows[1]["university_slug"], "ru")


    def test_same_exact_exam_date_can_still_upgrade_tentative_status_to_confirmed(self):
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "institutionType": "Public", "admissionPortalUrl": "https://admission.duet.ac.bd/"}
        rows = []
        upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "examDate": "2027-01-10", "examDateStatus": "tentative", "examDateType": "range"}, confidence_score=0.9, content_hash="status0")
        action, _ = upsert_admission_box(rows, uni=uni, extracted={"cycle": "2026-27", "examDate": "2027-01-10", "examDateStatus": "confirmed", "examDateType": "exact"}, confidence_score=0.98, content_hash="status1")
        self.assertEqual(action, "updated")
        self.assertEqual(rows[0]["examDate"], "2027-01-10")
        self.assertEqual(rows[0]["examDateStatus"], "confirmed")
        self.assertEqual(rows[0]["examDateType"], "exact")


class AddedCanonicalUnitCoverageTests(unittest.TestCase):
    def test_cu_bup_and_ruet_canonical_unit_catalogues_are_complete(self):
        from circular_pipeline.unit_registry import check_university_unit_completeness, resolve_canonical_unit

        cases = {
            "cu": [
                ("A Unit — Science, Engineering & Biological Sciences", "unit_a"),
                ("B Unit — Arts & Humanities", "unit_b"),
                ("B1 Sub-Unit — Fine Arts / Drama-related programmes", "unit_b1"),
                ("B2 Sub-Unit — Fine Arts / Drama-related programmes", "unit_b2"),
                ("C Unit — Business Administration", "unit_c"),
                ("D Unit — Social Sciences", "unit_d"),
                ("D1 Sub-Unit — Social Sciences / Law-related programmes", "unit_d1"),
            ],
            "mist": [
                ("Unit C (Science)", "unit_c"),
                ("Unit D: MIST-Deakin University Dual-Degree Program", "unit_abd"),
            ],
            "ruet": [
                ("KA Unit — Engineering & Urban and Regional Planning", "ka"),
                ("KHA Unit — Engineering, Urban & Regional Planning and Architecture", "kha"),
            ],
            "bup": [
                ("FASS — Faculty of Arts and Social Sciences", "fass"),
                ("FST — Faculty of Science and Technology", "fst"),
                ("FET — Faculty of Engineering and Technology", "fet"),
                ("FMS — Faculty of Medical Studies", "fms"),
                ("FSSS — Faculty of Security and Strategic Studies", "fsss"),
                ("FBS — Written Test 1 (Finance & Banking, Marketing, AIS, Management Studies)", "fbs_written_1"),
                ("FBS — BBA-General (Undergraduate) Written Test 2", "fbs_bba_general"),
            ],
        }
        from circular_pipeline.unit_registry import get_university_unit_specs
        self.assertEqual(len(get_university_unit_specs("mist")), 2)
        self.assertEqual(resolve_canonical_unit("mist", "Units A, B & D").canonical_key, "unit_abd")
        self.assertEqual(resolve_canonical_unit("mist", "Unit A").canonical_key, "unit_abd")
        self.assertEqual(resolve_canonical_unit("mist", "Unit B").canonical_key, "unit_abd")
        self.assertEqual(resolve_canonical_unit("bup", "fbs_bba_general").canonical_key, "fbs_bba_general")
        self.assertEqual(resolve_canonical_unit("ru", "unit_c").canonical_key, "unit_c")
        self.assertEqual(resolve_canonical_unit("sust", "unit_a2").canonical_key, "unit_a2")
        for slug, unit_cases in cases.items():
            rows = []
            for label, key in unit_cases:
                spec = resolve_canonical_unit(slug, label)
                self.assertIsNotNone(spec, msg=f"{slug}: {label} did not resolve")
                self.assertEqual(spec.canonical_key, key, msg=f"{slug}: {label}")
                rows.append({"universityShortName": slug.upper(), "universityName": slug.upper(), "unit": label, "canonicalUnitKey": key, "cycle": "2026-27"})
            university = {"slug": slug, "name": slug.upper(), "shortName": slug.upper(), "allowedDomains": []}
            completeness = check_university_unit_completeness(university, rows)
            self.assertTrue(completeness.complete, msg=f"{slug}: {completeness.warnings}")
            self.assertEqual(completeness.expected_count, len(unit_cases))


class GeminiReviewerLifecycleTests(unittest.TestCase):
    def test_source_text_can_supply_missing_eligibility_evidence_without_model_invention(self):
        from circular_pipeline.gemini_reviewer import verify_and_map_gemini_review

        source = (
            "Admission session 2026-27. Unit A applicants must have SSC GPA 3.00 "
            "and HSC GPA 3.00 with combined GPA 6.50. Unit A exam date 10 January 2027."
        )
        payloads, errors = verify_and_map_gemini_review(
            {
                "documentStatus": "clear",
                "cycle": "2026-27",
                "units": [{
                    "unitName": "Unit A",
                    "examDate": "2027-01-10",
                    "eligibilityCriteria": "",
                    "fieldEvidence": {
                        "cycle": {"quote": "Admission session 2026-27", "pageNumber": 1},
                        "examDate": {"quote": "Unit A exam date 10 January 2027", "pageNumber": 1},
                    },
                }],
            },
            uni={"slug": "test-university", "name": "Test University"},
            source_url="https://example.edu/admission-circular.pdf",
            circular_pdf_url="https://example.edu/admission-circular.pdf",
            document_title="Undergraduate Admission Circular",
            source_text=source,
            is_scanned_doc=False,
            ocr_method="digital",
        )
        self.assertEqual(errors, [])
        self.assertEqual(len(payloads), 1)
        self.assertIn("SSC GPA 3.00", payloads[0]["eligibilityCriteria"])
        self.assertIn("HSC GPA 3.00", payloads[0]["eligibilityCriteria"])

    def test_unique_source_unit_label_can_fill_missing_model_unit_name(self):
        from circular_pipeline.gemini_reviewer import verify_and_map_gemini_review

        source = (
            "RUET Admission session 2026-27. KA Unit applicants must have SSC GPA 4.00 "
            "and HSC total grade points 13.00 in Higher Mathematics, Physics and Chemistry."
        )
        payloads, errors = verify_and_map_gemini_review(
            {
                "documentStatus": "clear",
                "cycle": "2026-27",
                "units": [{
                    "unitName": "",
                    "eligibilityCriteria": "",
                    "fieldEvidence": {"cycle": {"quote": "RUET Admission session 2026-27", "pageNumber": 1}},
                }],
            },
            uni={"slug": "ruet", "name": "Rajshahi University of Engineering & Technology", "shortName": "RUET"},
            source_url="https://admission.ruet.ac.bd/prospectus.pdf",
            circular_pdf_url="https://admission.ruet.ac.bd/prospectus.pdf",
            document_title="RUET Undergraduate Admission Circular",
            source_text=source,
            is_scanned_doc=False,
            ocr_method="digital",
        )
        self.assertEqual(errors, [])
        self.assertEqual(len(payloads), 1)
        self.assertEqual(payloads[0]["canonicalUnitKey"], "ka")

    def test_source_eligibility_fallback_does_not_accept_missing_thresholds(self):
        from circular_pipeline.gemini_reviewer import verify_and_map_gemini_review

        source = "Admission session 2026-27. Unit A applicants should have passed SSC and HSC."
        payloads, errors = verify_and_map_gemini_review(
            {
                "documentStatus": "clear",
                "cycle": "2026-27",
                "units": [{
                    "unitName": "Unit A",
                    "eligibilityCriteria": "",
                    "fieldEvidence": {"cycle": {"quote": "Admission session 2026-27", "pageNumber": 1}},
                }],
            },
            uni={"slug": "test-university", "name": "Test University"},
            source_url="https://example.edu/admission-circular.pdf",
            circular_pdf_url="https://example.edu/admission-circular.pdf",
            document_title="Undergraduate Admission Circular",
            source_text=source,
            is_scanned_doc=False,
            ocr_method="digital",
        )
        self.assertEqual(payloads, [])
        self.assertTrue(any("Missing verified source evidence" in reason for reason in errors))

    def _setup_temp_workspace(self, tmpdir: str, universities: list[dict], review_queue: list[dict], exams: list[dict] | None = None):
        tpath = Path(tmpdir)
        reg_path = tpath / "reg.json"
        data_path = tpath / "data.js"
        notices_path = tpath / "notices.js"
        state_path = tpath / "state.json"
        status_path = tpath / "status.json"
        save_registry({"universities": universities}, reg_path)
        save_data_exams(exams or [], data_path)
        save_notices_list([], notices_path)
        save_monitoring_state(
            {
                "cursor": 0,
                "pipelineVersion": 4,
                "sources": {},
                "reviewQueue": review_queue,
                "geminiReviewedHashes": {},
                "lastRunKey": None,
            },
            state_path,
        )
        return reg_path, data_path, notices_path, state_path, status_path

    def test_gemini_transport_errors_are_not_treated_as_completed_reviews(self):
        from circular_pipeline.runner import _is_gemini_api_call_error

        self.assertTrue(_is_gemini_api_call_error(["Gemini transport error: read timed out"]))
        self.assertTrue(_is_gemini_api_call_error(["Gemini API error HTTP 503: unavailable"]))
        self.assertTrue(_is_gemini_api_call_error(["Gemini returned invalid JSON: truncated"]))
        self.assertFalse(_is_gemini_api_call_error(["Gemini flagged mixed UG/PG schedule as ambiguous; kept in review queue."]))
        self.assertFalse(_is_gemini_api_call_error(["Gemini confirmed circular is postgraduate-only or non-undergraduate."]))

    def test_default_fetch_html_retries_403_responses(self):
        import types
        from circular_pipeline import runner

        resp_403 = mock.Mock(status_code=403, url="https://example.edu/", headers={}, content=b"", text="Forbidden")
        resp_200 = mock.Mock(
            status_code=200,
            url="https://example.edu/",
            headers={"Content-Type": "text/html"},
            content=b"<html><title>OK</title></html>",
            text="<html><title>OK</title></html>",
        )
        fake_requests = types.SimpleNamespace(
            get=mock.Mock(side_effect=[resp_403, resp_200]),
            exceptions=types.SimpleNamespace(SSLError=type("SSLError", (Exception,), {}), HTTPError=type("HTTPError", (Exception,), {})),
        )
        with mock.patch.object(runner, "requests", fake_requests), mock.patch.object(
            runner.time, "sleep"
        ):
            out = runner._default_fetch_html("https://example.edu/")

        self.assertEqual(out["status"], 200)
        self.assertEqual(fake_requests.get.call_count, 2)

    def test_transport_failure_is_not_cached_and_is_retried_next_run(self):
        from circular_pipeline.pdf_ocr import PdfDownloadResult

        uni = {
            "slug": "duet",
            "name": "DUET",
            "shortName": "DUET",
            "institutionType": "Public",
            "conductsAdmissionTest": True,
            "monitoringEnabled": True,
            "admissionPortalUrl": "https://admission.duet.ac.bd/",
            "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
        }
        queue = [{
            "university": "DUET",
            "slug": "duet",
            "sourceUrl": "https://admission.duet.ac.bd/timeout.pdf",
            "status": "needs_review",
            "reasons": ["Held for Gemini review"],
        }]
        raw = b"%PDF-1.4 timeout fixture"
        calls = {"review": 0}

        def mock_pdf(url, **_kwargs):
            return PdfDownloadResult(
                url=url,
                final_url=url,
                status_code=200,
                content_hash=hashlib.sha256(raw).hexdigest(),
                content=raw,
            )

        def mock_review(**_kwargs):
            calls["review"] += 1
            return [], ["Gemini transport error: read timed out"]

        with tempfile.TemporaryDirectory() as tmp:
            reg_path, data_path, notices_path, state_path, status_path = self._setup_temp_workspace(
                tmp, [uni], queue
            )
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                first = run_autonomous_cycle(
                    run_discovery=False,
                    review_queue_only=True,
                    max_gemini_reviews=1,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_review_fn=mock_review,
                    gemini_sleep_fn=lambda _s: None,
                )
                state_after_first = load_monitoring_state(state_path)
                self.assertNotIn(
                    "duet|https://admission.duet.ac.bd/timeout.pdf",
                    state_after_first.get("geminiReviewedHashes", {}),
                )
                second = run_autonomous_cycle(
                    run_discovery=False,
                    review_queue_only=True,
                    max_gemini_reviews=1,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_review_fn=mock_review,
                    gemini_sleep_fn=lambda _s: None,
                )

            self.assertEqual(calls["review"], 2)
            self.assertEqual(first["geminiReviewsAttempted"], 1)
            self.assertEqual(first["geminiReviewsCompleted"], 0)
            self.assertEqual(second["geminiReviewsAttempted"], 1)
            self.assertEqual(second["geminiReviewsCompleted"], 0)

    def test_default_gemini_model_prefers_free_flash_lite(self):
        from circular_pipeline.gemini_reviewer import DEFAULT_GEMINI_REVIEW_MODEL, FREE_TIER_MODEL_PREFERENCE
        from circular_pipeline.pdf_ocr import DEFAULT_GEMINI_MODEL

        self.assertEqual(DEFAULT_GEMINI_REVIEW_MODEL, "gemini-3.5-flash-lite")
        self.assertEqual(DEFAULT_GEMINI_MODEL, "gemini-3.5-flash-lite")
        self.assertEqual(FREE_TIER_MODEL_PREFERENCE[0], "gemini-3.5-flash-lite")

    def test_gemini_model_verification_rejects_paid_and_selects_free_fallback(self):
        from circular_pipeline.gemini_reviewer import verify_gemini_model_access

        # Reject paid/deprecated models outright before any network call
        paid_chk = verify_gemini_model_access("dummy-key", preferred_model="gemini-4-carbon")
        self.assertFalse(paid_chk.verified)
        self.assertEqual(paid_chk.status, "unavailable")

        dep_chk = verify_gemini_model_access("dummy-key", preferred_model="gemini-2.0-flash")
        self.assertFalse(dep_chk.verified)

        # Fallback only to free-tier generateContent model, never Pro/Carbon/Neon
        def mock_models_http(_url, **_kw):
            return (
                200,
                {},
                {
                    "models": [
                        {"name": "models/gemini-4-neon", "supportedGenerationMethods": ["generateContent"]},
                        {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                    ]
                },
            )

        fb = verify_gemini_model_access(
            "dummy-key",
            preferred_model="gemini-4-hydrogen",
            http_json_fn=mock_models_http,
        )
        self.assertTrue(fb.verified)
        self.assertEqual(fb.model_id, "gemini-3.5-flash-lite")
        self.assertEqual(fb.status, "fallback_verified")

    def test_gemini_review_lifecycle_clears_queue_only_after_verified_box_created(self):
        from circular_pipeline.pdf_ocr import PdfDownloadResult
        from circular_pipeline.runner import verify_box_in_generated_data

        uni = {
            "slug": "butex",
            "name": "Bangladesh University of Textiles (BUTEX)",
            "shortName": "BUTEX",
            "institutionType": "Public",
            "conductsAdmissionTest": True,
            "monitoringEnabled": True,
            "admissionPortalUrl": "https://www.butex.edu.bd/",
            "noticeBoardUrls": ["https://www.butex.edu.bd/"],
            "allowedDomains": ["butex.edu.bd", "www.butex.edu.bd"],
        }
        queue = [
            {
                "university": uni["name"],
                "slug": "butex",
                "sourceUrl": "https://www.butex.edu.bd/circular-2026.pdf",
                "status": "needs_review",
                "confidence": 0.55,
                "reasons": ["Scanned Bangla circular PDF lacked clear threshold"],
                "detectedAt": "2026-12-18T09:00:00+06:00",
            },
            {
                "university": uni["name"],
                "slug": "butex",
                "sourceUrl": "https://www.butex.edu.bd/notice-poster.png",
                "status": "needs_review",
                "confidence": 0.45,
                "reasons": ["Image notice requires vision review"],
                "detectedAt": "2026-12-18T09:00:00+06:00",
            },
        ]

        seen_payloads: list[dict] = []

        def mock_download_pdf(url, **_kw):
            raw = b"%PDF-1.4 scanned-butex-circular"
            return PdfDownloadResult(
                url=url,
                final_url=url,
                status_code=200,
                unchanged=False,
                content_hash=hashlib.sha256(raw).hexdigest(),
                file_size_bytes=len(raw),
                content=raw,
            )

        def mock_fetch_image(url):
            raw = b"\x89PNG\r\n\x1a\nfake-png-bytes"
            return {
                "url": url,
                "contentType": "image/png",
                "raw": raw,
                "hash": hashlib.sha256(raw).hexdigest(),
            }

        def mock_http_json(url, *, method="GET", headers=None, payload=None, timeout=45):
            if method == "GET":
                return (
                    200,
                    {},
                    {"models": [{"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]}, {"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]},
                )
            seen_payloads.append(payload)
            parts = payload["contents"][0]["parts"]
            has_inline_media = any("inlineData" in p for p in parts)
            self.assertTrue(has_inline_media, "Gemini must receive original PDF/image bytes directly")
            mime = next(p["inlineData"]["mimeType"] for p in parts if "inlineData" in p)
            if mime == "application/pdf":
                gem_out = {
                    "isUndergraduateCircular": True,
                    "isPostgraduateOnly": False,
                    "ugPgAmbiguous": False,
                    "documentStatus": "clear",
                    "cycle": "2026-27",
                    "units": [
                        {
                            "unitName": "Undergraduate",
                            "applicationOpenDate": "2026-12-20",
                            "applicationDeadline": "2027-01-10",
                            "examDate": "2027-01-29",
                            "examDateStatus": "confirmed",
                            "examDateType": "exact",
                            "examTime": "10:00 AM",
                            "applicationFee": "BDT 1,000",
                            "gpaRequirements": {"sscMin": 4.5, "hscMin": 4.5},
                            "eligibilityCriteria": "Science group candidates need minimum SSC GPA 4.50 and HSC GPA 4.50.",
                            "fieldEvidence": {
                                "cycle": {"quote": "শিক্ষাবর্ষ ২০২৬-২৭ স্নাতক ভর্তি বিজ্ঞপ্তি", "pageNumber": 1},
                                "applicationOpenDate": {"quote": "আবেদন শুরু ২০ ডিসেম্বর ২০২৬", "pageNumber": 1},
                                "applicationDeadline": {"quote": "আবেদনের শেষ তারিখ ১০ জানুয়ারি ২০২৭", "pageNumber": 1},
                                "examDate": {"quote": "ভর্তি পরীক্ষা ২৯ জানুয়ারি ২০২৭", "pageNumber": 1},
                                "examTime": {"quote": "সকাল 10:00 AM", "pageNumber": 1},
                                "applicationFee": {"quote": "আবেদন ফি ১০০০ টাকা", "pageNumber": 1},
                                "gpaRequirements": {"quote": "এসএসসি জিপিএ 4.5 এবং এইচএসসি 4.5", "pageNumber": 1},
                                "eligibilityCriteria": {"quote": "বিজ্ঞান বিভাগে ন্যূনতম জিপিএ 4.50 থাকতে হবে", "pageNumber": 1},
                            },
                        }
                    ],
                }
            else:
                # Image notice returns incomplete missing threshold so Condition 8+9 must keep it queued
                gem_out = {
                    "isUndergraduateCircular": True,
                    "isPostgraduateOnly": False,
                    "ugPgAmbiguous": False,
                    "documentStatus": "insufficient_information",
                    "ambiguityReasons": ["Notice poster only mentions date postponed without eligibility threshold."],
                    "cycle": "2026-27",
                    "units": [],
                }
            return (
                200,
                {},
                {"candidates": [{"content": {"parts": [{"text": json.dumps(gem_out, ensure_ascii=False)}]}}]},
            )

        with tempfile.TemporaryDirectory() as tmp:
            reg_path, data_path, notices_path, state_path, status_path = self._setup_temp_workspace(tmp, [uni], queue)
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                report = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_download_pdf,
                    fetch_image_fn=mock_fetch_image,
                    gemini_http_json_fn=mock_http_json,
                    gemini_sleep_fn=lambda _s: None,
                )

            self.assertEqual(report["geminiModel"], "gemini-3.5-flash-lite")
            self.assertEqual(report["geminiModelStatus"], "verified")
            self.assertEqual(report["geminiReviewsAttempted"], 2)
            self.assertEqual(report["geminiReviewsSucceeded"], 1)
            self.assertEqual(report["geminiReviewResolvedItems"], 1)
            self.assertEqual(report["autoPublishedBoxes"], 1)

            exams = load_data_exams(data_path)
            self.assertEqual(len(exams), 1)
            self.assertEqual(exams[0]["examDate"], "2027-01-29")
            self.assertEqual(exams[0]["applicationFee"], "BDT 1,000")

            # Resolved PDF item removed; insufficient image poster remains queued
            state = load_monitoring_state(state_path)
            self.assertEqual(len(state["reviewQueue"]), 1)
            self.assertEqual(state["reviewQueue"][0]["sourceUrl"], "https://www.butex.edu.bd/notice-poster.png")

            # Direct Condition 9 test: placeholder/skipped box never counts as verified
            self.assertFalse(
                verify_box_in_generated_data(
                    [{"universityName": uni["name"], "universityShortName": "BUTEX", "cycle": "2026-27", "requirementsStatus": "not_published", "requirements": "Check the official admission circular"}],
                    uni=uni,
                    extracted={"cycle": "2026-27"},
                    action="unchanged",
                    affected=[],
                )
            )

    def test_gemini_max_reviews_cap_and_429_circuit_breaker(self):
        from circular_pipeline.pdf_ocr import PdfDownloadResult

        uni = {
            "slug": "duet",
            "name": "DUET",
            "shortName": "DUET",
            "institutionType": "Public",
            "conductsAdmissionTest": True,
            "monitoringEnabled": True,
            "admissionPortalUrl": "https://admission.duet.ac.bd/",
            "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
        }
        queue = [
            {
                "university": "DUET",
                "slug": "duet",
                "sourceUrl": f"https://admission.duet.ac.bd/c{i}.pdf",
                "status": "needs_review",
                "reasons": ["Held"],
            }
            for i in range(1, 5)
        ]

        def mock_pdf(url, **_kw):
            raw = f"%PDF-1.4 {url}".encode("utf-8")
            return PdfDownloadResult(url=url, final_url=url, status_code=200, content_hash=hashlib.sha256(raw).hexdigest(), content=raw)

        calls = {"post": 0}

        def mock_429_http(url, *, method="GET", **_kw):
            if method == "GET":
                return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
            calls["post"] += 1
            if calls["post"] == 1:
                return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps({"documentStatus": "ambiguous", "ambiguityReasons": ["Unclear"]})}]}}]}
            # Item #2 hits Free Tier daily quota 429 -> must immediately trip circuit breaker and skip #3/#4
            return 429, {}, {"error": {"message": "You exceeded your current quota (requests_per_day free_tier_requests)."}}

        with tempfile.TemporaryDirectory() as tmp:
            reg_path, data_path, notices_path, state_path, status_path = self._setup_temp_workspace(tmp, [uni], queue)
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                report = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_http_json_fn=mock_429_http,
                    gemini_sleep_fn=lambda _s: None,
                )

            self.assertEqual(calls["post"], 2)
            self.assertTrue(report["geminiQuotaLimited"])
            self.assertEqual(report["reviewQueueRemaining"], 4)
            state = load_monitoring_state(state_path)
            # Item #1 was reviewed and cached; item #2 hit 429 so MUST NOT be suppressed on next run
            self.assertIn("duet|https://admission.duet.ac.bd/c1.pdf", state["geminiReviewedHashes"])
            self.assertNotIn("duet|https://admission.duet.ac.bd/c2.pdf", state["geminiReviewedHashes"])

    def test_gemini_duplicate_hash_suppression_skips_unchanged_held_circular(self):
        from circular_pipeline.pdf_ocr import PdfDownloadResult

        uni = {
            "slug": "duet",
            "name": "DUET",
            "shortName": "DUET",
            "institutionType": "Public",
            "conductsAdmissionTest": True,
            "monitoringEnabled": True,
            "admissionPortalUrl": "https://admission.duet.ac.bd/",
            "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
        }
        queue = [
            {
                "university": "DUET",
                "slug": "duet",
                "sourceUrl": "https://admission.duet.ac.bd/held.pdf",
                "status": "needs_review",
                "reasons": ["Held"],
            }
        ]
        pdf_version = {"bytes": b"%PDF-1.4 v1-unclear"}
        post_calls = {"count": 0}

        def mock_pdf(url, **_kw):
            raw = pdf_version["bytes"]
            return PdfDownloadResult(url=url, final_url=url, status_code=200, content_hash=hashlib.sha256(raw).hexdigest(), content=raw)

        def mock_http(url, *, method="GET", **_kw):
            if method == "GET":
                return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
            post_calls["count"] += 1
            return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps({"documentStatus": "ambiguous", "ambiguityReasons": ["Still ambiguous"]})}]}}]}

        with tempfile.TemporaryDirectory() as tmp:
            reg_path, data_path, notices_path, state_path, status_path = self._setup_temp_workspace(tmp, [uni], queue)
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                r1 = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_http_json_fn=mock_http,
                    gemini_sleep_fn=lambda _s: None,
                )
                self.assertEqual(r1["geminiReviewsAttempted"], 1)
                self.assertEqual(post_calls["count"], 1)

                # Run 2 with identical PDF hash MUST suppress duplicate Gemini call
                r2 = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_http_json_fn=mock_http,
                    gemini_sleep_fn=lambda _s: None,
                )
                self.assertEqual(r2["geminiDuplicatesSuppressed"], 1)
                self.assertEqual(r2["geminiReviewsAttempted"], 0)
                self.assertEqual(post_calls["count"], 1)

                # Run 3 with updated PDF bytes triggers fresh Gemini review
                pdf_version["bytes"] = b"%PDF-1.4 v2-updated"
                r3 = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_http_json_fn=mock_http,
                    gemini_sleep_fn=lambda _s: None,
                )
                self.assertEqual(r3["geminiReviewsAttempted"], 1)
                self.assertEqual(post_calls["count"], 2)

    def test_gemini_multi_unit_review_resolves_valid_units_and_keeps_ambiguous_queued(self):
        from circular_pipeline.pdf_ocr import PdfDownloadResult

        ju = {
            "slug": "ju",
            "name": "Jahangirnagar University (JU)",
            "shortName": "JU",
            "institutionType": "Public",
            "conductsAdmissionTest": True,
            "monitoringEnabled": True,
            "admissionPortalUrl": "https://admission.juniv.edu/",
            "noticeBoardUrls": ["https://admission.juniv.edu/"],
            "allowedDomains": ["juniv.edu", "admission.juniv.edu"],
        }
        queue = [
            {"university": ju["name"], "slug": "ju", "unitKey": "unit_a", "sourceUrl": "https://admission.juniv.edu/ju.pdf", "status": "needs_review", "reasons": ["Missing req"]},
            {"university": ju["name"], "slug": "ju", "unitKey": "iba_ju", "sourceUrl": "https://admission.juniv.edu/ju.pdf", "status": "needs_review", "reasons": ["Missing req"]},
            {"university": ju["name"], "slug": "ju", "unitKey": "unit_b", "sourceUrl": "https://admission.juniv.edu/ju.pdf", "status": "needs_review", "reasons": ["Missing req"]},
        ]

        def mock_pdf(url, **_kw):
            raw = b"%PDF-1.4 scanned-ju"
            return PdfDownloadResult(url=url, final_url=url, status_code=200, content_hash=hashlib.sha256(raw).hexdigest(), content=raw)

        post_calls = {"count": 0}

        def mock_http(url, *, method="GET", **_kw):
            if method == "GET":
                return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
            post_calls["count"] += 1
            payload = {
                "isUndergraduateCircular": True,
                "isPostgraduateOnly": False,
                "ugPgAmbiguous": False,
                "documentStatus": "clear",
                "cycle": "2026-27",
                "units": [
                    {
                        "unitName": "A Unit",
                        "applicationDeadline": "2026-12-22",
                        "examDate": "2027-01-12",
                        "eligibilityCriteria": "Science candidates must have minimum SSC GPA 4.00 and HSC GPA 4.00.",
                        "gpaRequirements": {"sscMin": 4.0, "hscMin": 4.0},
                        "fieldEvidence": {
                            "cycle": {"quote": "Session 2026-27 Undergraduate", "pageNumber": 1},
                            "applicationDeadline": {"quote": "Deadline 22 December 2026", "pageNumber": 1},
                            "examDate": {"quote": "A Unit exam 12 January 2027", "pageNumber": 1},
                            "eligibilityCriteria": {"quote": "Science candidates need SSC GPA 4.00 and HSC GPA 4.00", "pageNumber": 1},
                            "gpaRequirements": {"quote": "SSC GPA 4.00 and HSC GPA 4.00", "pageNumber": 1},
                        },
                    },
                    {
                        "unitName": "IBA-JU",
                        "applicationDeadline": "2026-12-22",
                        "examDate": "2027-01-15",
                        "eligibilityCriteria": "IBA-JU BBA candidates require combined GPA 8.00.",
                        "gpaRequirements": {"combinedMin": 8.0},
                        "fieldEvidence": {
                            "cycle": {"quote": "Session 2026-27 Undergraduate", "pageNumber": 2},
                            "applicationDeadline": {"quote": "Deadline 22 December 2026", "pageNumber": 2},
                            "examDate": {"quote": "IBA-JU exam 15 January 2027", "pageNumber": 2},
                            "eligibilityCriteria": {"quote": "IBA-JU BBA candidates require combined GPA 8.00", "pageNumber": 2},
                            "gpaRequirements": {"quote": "combined GPA 8.00", "pageNumber": 2},
                        },
                    },
                ],
            }
            return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]}

        with tempfile.TemporaryDirectory() as tmp:
            reg_path, data_path, notices_path, state_path, status_path = self._setup_temp_workspace(tmp, [ju], queue)
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                report = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    download_pdf_fn=mock_pdf,
                    gemini_http_json_fn=mock_http,
                    gemini_sleep_fn=lambda _s: None,
                )

            # One Gemini call covered the shared multi-unit PDF
            self.assertEqual(post_calls["count"], 1)
            self.assertEqual(report["autoPublishedBoxes"], 2)
            exams = load_data_exams(data_path)
            keys = {(r.get("universityShortName"), r.get("canonicalUnitKey")) for r in exams}
            self.assertIn(("JU", "unit_a"), keys)
            self.assertIn(("IBA-JU", "iba_ju"), keys)
            # Only resolved units removed; unresolved unit_b stays queued
            state = load_monitoring_state(state_path)
            self.assertEqual(len(state["reviewQueue"]), 1)
            self.assertEqual(state["reviewQueue"][0]["unitKey"], "unit_b")

    def test_gemini_invalid_or_hallucinated_output_remains_in_review_queue(self):
        uni = {
            "slug": "duet",
            "name": "DUET",
            "shortName": "DUET",
            "institutionType": "Public",
            "conductsAdmissionTest": True,
            "monitoringEnabled": True,
            "admissionPortalUrl": "https://admission.duet.ac.bd/",
            "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
            "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
        }
        queue = [
            {
                "university": "DUET",
                "slug": "duet",
                "sourceUrl": "https://admission.duet.ac.bd/notice",
                "status": "needs_review",
                "reasons": ["Unclear schedule"],
            }
        ]

        def mock_html(url, **_kw):
            html = (
                "<html><body><h1>DUET Undergraduate Admission 2026-27</h1>"
                "<p>Candidates must have minimum SSC GPA 3.50 and HSC GPA 3.50 in Science group to apply for admission. Exam date will be announced later.</p>"
                "</body></html>"
            )
            return {"status": 200, "unchanged": False, "url": url, "contentType": "text/html", "raw": html.encode("utf-8"), "text": html}

        # Gemini hallucinates an examDate & eligibility quote NOT present in the HTML
        def mock_bad_http(url, *, method="GET", **_kw):
            if method == "GET":
                return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
            bad = {
                "isUndergraduateCircular": True,
                "isPostgraduateOnly": False,
                "ugPgAmbiguous": False,
                "documentStatus": "clear",
                "cycle": "2026-27",
                "units": [
                    {
                        "unitName": "Undergraduate",
                        "examDate": "2027-02-25",
                        "eligibilityCriteria": "Candidates need GPA 5.00 in all exams.",
                        "fieldEvidence": {
                            "cycle": {"quote": "DUET Undergraduate Admission 2026-27", "pageNumber": 1},
                            "examDate": {"quote": "Exam held on 25 February 2027", "pageNumber": 1},
                            "eligibilityCriteria": {"quote": "Candidates need GPA 5.00 in all exams.", "pageNumber": 1},
                        },
                    }
                ],
            }
            return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps(bad)}]}}]}

        with tempfile.TemporaryDirectory() as tmp:
            reg_path, data_path, notices_path, state_path, status_path = self._setup_temp_workspace(tmp, [uni], queue)
            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                report = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=True,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    fetch_html_fn=mock_html,
                    gemini_http_json_fn=mock_bad_http,
                    gemini_sleep_fn=lambda _s: None,
                )

            self.assertEqual(report["autoPublishedBoxes"], 0)
            self.assertEqual(report["geminiReviewsSucceeded"], 0)
            self.assertEqual(load_data_exams(data_path), [])
            state = load_monitoring_state(state_path)
            self.assertEqual(len(state["reviewQueue"]), 1)
            self.assertEqual(state["reviewQueue"][0]["sourceUrl"], "https://admission.duet.ac.bd/notice")


class BlockerRegressionTests(unittest.TestCase):
    def test_ocr_timeout_constants_and_real_tesseract_fallback_paths(self):
        import types
        from circular_pipeline import pdf_ocr

        self.assertIsInstance(pdf_ocr.OCR_PAGE_TIMEOUT_SEC, int)
        self.assertIsInstance(pdf_ocr.OCR_FALLBACK_TIMEOUT_SEC, int)
        self.assertGreaterEqual(pdf_ocr.OCR_PAGE_TIMEOUT_SEC, 1)
        self.assertGreaterEqual(pdf_ocr.OCR_FALLBACK_TIMEOUT_SEC, 1)

        recorded_calls: list[tuple[str, int]] = []
        fail_bilingual = {"flag": False}

        class FakeMatrix:
            def __init__(self, x, y):
                self.x = x
                self.y = y

        class FakePixmap:
            def tobytes(self, fmt="png"):
                return b"\x89PNG\r\n\x1a\n" + fmt.encode("ascii")

        class FakePage:
            number = 0

            def get_pixmap(self, matrix=None, alpha=False):
                return FakePixmap()

        class FakeDoc:
            def __len__(self):
                return 1

            def __getitem__(self, item):
                pages = [FakePage()]
                return pages[item]

            def close(self):
                return None

        fake_fitz = types.SimpleNamespace(
            Matrix=FakeMatrix,
            open=lambda stream=None, filetype=None: FakeDoc(),
        )

        class FakeImageObj:
            def filter(self, _flt):
                return self

        fake_pil_image = types.SimpleNamespace(open=lambda _bio: FakeImageObj())
        fake_pil_ops = types.SimpleNamespace(
            grayscale=lambda img: img,
            autocontrast=lambda img, cutoff=1: img,
        )
        fake_pil_filter = types.SimpleNamespace(SHARPEN="SHARPEN")
        fake_pil = types.SimpleNamespace(
            Image=fake_pil_image,
            ImageOps=fake_pil_ops,
            ImageFilter=fake_pil_filter,
        )

        def fake_image_to_string(_img, *, lang="eng", timeout=None):
            recorded_calls.append((lang, timeout))
            if fail_bilingual["flag"] and lang == "eng+ben":
                raise TimeoutError("simulated bilingual timeout")
            return f"Extracted {lang} admission text 2026-27"

        fake_pytesseract = types.SimpleNamespace(image_to_string=fake_image_to_string)

        stub_mods = {
            "fitz": fake_fitz,
            "PIL": fake_pil,
            "PIL.Image": fake_pil_image,
            "PIL.ImageOps": fake_pil_ops,
            "PIL.ImageFilter": fake_pil_filter,
            "pytesseract": fake_pytesseract,
        }

        with mock.patch.dict(sys.modules, stub_mods):
            # 1) Normal bilingual timeout path on scanned PDF & image
            text_pdf, pages_pdf, warnings_pdf = pdf_ocr._run_tesseract_ocr(b"%PDF-1.4 fake")
            self.assertEqual(pages_pdf, 1)
            self.assertEqual(warnings_pdf, [])
            self.assertIn("Extracted eng+ben", text_pdf)

            img_res = pdf_ocr.extract_image_content(b"\x89PNG\r\n\x1a\nfake-image")
            self.assertIn("Extracted eng+ben", img_res.text)
            self.assertEqual(img_res.ocr_method, "tesseract")

            self.assertEqual(
                recorded_calls[:2],
                [
                    ("eng+ben", pdf_ocr.OCR_PAGE_TIMEOUT_SEC),
                    ("eng+ben", pdf_ocr.OCR_PAGE_TIMEOUT_SEC),
                ],
            )

            # 2) Bilingual exception/timeout triggers OCR_FALLBACK_TIMEOUT_SEC with lang="eng"
            recorded_calls.clear()
            fail_bilingual["flag"] = True

            fb_pdf, fb_pages, fb_warnings = pdf_ocr._run_tesseract_ocr(b"%PDF-1.4 fake")
            self.assertEqual(fb_pages, 1)
            self.assertEqual(fb_warnings, [])
            self.assertIn("Extracted eng admission text", fb_pdf)

            fb_img = pdf_ocr.extract_image_content(b"\x89PNG\r\n\x1a\nfake-image")
            self.assertIn("Extracted eng admission text", fb_img.text)

            self.assertEqual(
                recorded_calls,
                [
                    ("eng+ben", pdf_ocr.OCR_PAGE_TIMEOUT_SEC),
                    ("eng", pdf_ocr.OCR_FALLBACK_TIMEOUT_SEC),
                    ("eng+ben", pdf_ocr.OCR_PAGE_TIMEOUT_SEC),
                    ("eng", pdf_ocr.OCR_FALLBACK_TIMEOUT_SEC),
                ],
            )

    def test_global_max_three_quota_shared_across_queue_pdf_image_and_refinement(self):
        from circular_pipeline import extractor
        from circular_pipeline.gemini_reviewer import GeminiQuotaBreaker, review_circular_with_gemini
        from circular_pipeline.pdf_ocr import extract_pdf_content, gemini_ocr_image, gemini_ocr_pdf

        calls = {"get": 0, "post": 0}

        def fake_http(url, *, method="GET", **_kw):
            if method == "GET":
                calls["get"] += 1
                return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
            calls["post"] += 1
            if calls["post"] == 1:
                return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps({"documentStatus": "ambiguous", "ambiguityReasons": ["Need human verify"]})}]}}]}
            return 200, {}, {"candidates": [{"content": {"parts": [{"text": "Undergraduate Admission Test 2026-27 exam date 20 January 2027"}]}}]}

        breaker = GeminiQuotaBreaker(max_reviews=3, min_interval_sec=0.0, sleep_fn=lambda _s: None)
        uni = {"slug": "duet", "name": "DUET", "shortName": "DUET", "allowedDomains": ["duet.ac.bd"]}

        # Call 1: Queued circular review
        review_circular_with_gemini(
            uni=uni,
            source_url="https://admission.duet.ac.bd/c1.pdf",
            circular_pdf_url="https://admission.duet.ac.bd/c1.pdf",
            document_title="DUET Circular",
            extracted_text="DUET Undergraduate 2026-27",
            is_scanned_doc=True,
            ocr_method="tesseract",
            existing_reasons=["Missing deadline"],
            unit_hint=None,
            breaker=breaker,
            api_key="test-key",
            pdf_bytes=b"%PDF-1.4 q1",
            http_json_fn=fake_http,
        )
        # Call 2: Crawl PDF OCR
        pdf_txt = gemini_ocr_pdf(b"%PDF-1.4 crawl", api_key="test-key", breaker=breaker, http_json_fn=fake_http)
        self.assertIn("20 January 2027", pdf_txt)
        # Call 3: Image OCR
        img_txt = gemini_ocr_image(b"\x89PNG\r\n\x1a\nimg", api_key="test-key", breaker=breaker, http_json_fn=fake_http)
        self.assertIn("20 January 2027", img_txt)

        # Calls 4+: Exhausted global cap=3 -> must NOT touch HTTP POST
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False):
            refined = extractor._gemini_refine("Admission circular text " * 20, "DUET", breaker=breaker, http_json_fn=fake_http)
        self.assertIsNone(refined)
        blocked_pdf = gemini_ocr_pdf(b"%PDF-1.4 blocked", api_key="test-key", breaker=breaker, http_json_fn=fake_http)
        self.assertIsNone(blocked_pdf)

        # Unguarded default extract_pdf_content stays deterministic without opting in
        det = extract_pdf_content(
            b"%PDF-1.4 det",
            digital_extractor=lambda _b: ("", [], 1, []),
            ocr_extractor=lambda _b, _m: ("", 1, []),
            gemini_extractor=lambda _b: (_ for _ in ()).throw(AssertionError("Default must not call gemini_extractor")),
        )
        self.assertEqual(det.ocr_method, "tesseract")

        self.assertEqual(calls["get"], 1)
        self.assertEqual(calls["post"], 3)
        self.assertEqual(breaker.reviews_used, 3)

    def test_crawl_and_queue_share_max_three_and_429_continues_monitoring(self):
        from circular_pipeline.pdf_ocr import PdfDownloadResult

        unis = [
            {
                "slug": f"uni{i}",
                "name": f"Test University {i}",
                "shortName": f"TU{i}",
                "institutionType": "Public",
                "conductsAdmissionTest": True,
                "monitoringEnabled": True,
                "admissionPortalUrl": f"https://admission.tu{i}.ac.bd/",
                "noticeBoardUrls": [f"https://admission.tu{i}.ac.bd/circular.pdf" if i <= 3 else f"https://admission.tu{i}.ac.bd/"],
                "allowedDomains": [f"tu{i}.ac.bd", f"admission.tu{i}.ac.bd"],
            }
            for i in range(1, 5)
        ]

        # Test A: 1 queued item + 3 scanned crawl PDFs share global max=3 (3rd scanned PDF falls back deterministically)
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            reg_path, data_path, notices_path, state_path, status_path = (
                tpath / "reg.json",
                tpath / "data.js",
                tpath / "notices.js",
                tpath / "state.json",
                tpath / "status.json",
            )
            save_registry({"universities": unis}, reg_path)
            save_data_exams([], data_path)
            save_notices_list([], notices_path)
            save_monitoring_state(
                {
                    "cursor": 0,
                    "pipelineVersion": 4,
                    "sources": {},
                    "reviewQueue": [
                        {
                            "university": "Test University 4",
                            "slug": "uni4",
                            "sourceUrl": "https://admission.tu4.ac.bd/",
                            "status": "needs_review",
                            "reasons": ["Held"],
                        }
                    ],
                    "geminiReviewedHashes": {},
                    "lastRunKey": None,
                },
                state_path,
            )

            post_calls = {"count": 0}

            def fake_http_cap(url, *, method="GET", **_kw):
                if method == "GET":
                    return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
                post_calls["count"] += 1
                if post_calls["count"] == 1:
                    return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps({"documentStatus": "ambiguous", "ambiguityReasons": ["Still held"]})}]}}]}
                return 200, {}, {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "text": (
                                            "Undergraduate Admission Circular Session: 2026-27. "
                                            "Application deadline: 20 December 2026. Exam Date: 15 January 2027 at 10:00 AM. "
                                            "Application fee: BDT 1,000. Eligibility: Candidates must have minimum SSC GPA 4.00 and HSC GPA 4.00."
                                        )
                                    }
                                ]
                            }
                        }
                    ]
                }

            def fake_html(url, **_kw):
                if url.endswith(".pdf"):
                    return {"status": 200, "unchanged": False, "url": url, "contentType": "application/pdf", "raw": b"%PDF-1.4", "text": ""}
                html = (
                    "<html><body><h1>TU4 Undergraduate 2026-27</h1>"
                    "<p>Application deadline: 25 December 2026. Exam Date: 28 January 2027 at 10:00 AM. "
                    "Eligibility: Minimum SSC GPA 4.00 and HSC GPA 4.00 required.</p></body></html>"
                )
                return {"status": 200, "unchanged": False, "url": url, "contentType": "text/html", "raw": html.encode("utf-8"), "text": html}

            def fake_pdf(url, **_kw):
                # Force scanned path in extract_pdf_content (invalid pymupdf/pypdf falls back to scanned OCR)
                raw = f"%PDF-1.4 scanned-{url}".encode("utf-8")
                return PdfDownloadResult(url=url, final_url=url, status_code=200, content_hash=hashlib.sha256(raw).hexdigest(), content=raw)

            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                report = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=False,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    fetch_html_fn=fake_html,
                    download_pdf_fn=fake_pdf,
                    gemini_http_json_fn=fake_http_cap,
                    gemini_sleep_fn=lambda _s: None,
                )

            self.assertEqual(post_calls["count"], 3)
            self.assertEqual(report["geminiReviewsAttempted"], 3)
            self.assertEqual(report["successfullyScannedUniversities"], 4)

        # Test B: HTTP 429 during normal university crawl trips breaker without stopping remaining universities
        with tempfile.TemporaryDirectory() as tmp2:
            tpath = Path(tmp2)
            reg_path, data_path, notices_path, state_path, status_path = (
                tpath / "reg.json",
                tpath / "data.js",
                tpath / "notices.js",
                tpath / "state.json",
                tpath / "status.json",
            )
            sub_unis = [
                unis[0],
                {
                    "slug": "uni4",
                    "name": "Test University 4",
                    "shortName": "TU4",
                    "institutionType": "Public",
                    "conductsAdmissionTest": True,
                    "monitoringEnabled": True,
                    "admissionPortalUrl": "https://admission.tu4.ac.bd/",
                    "noticeBoardUrls": ["https://admission.tu4.ac.bd/"],
                    "allowedDomains": ["tu4.ac.bd", "admission.tu4.ac.bd"],
                },
            ]
            save_registry({"universities": sub_unis}, reg_path)
            save_data_exams([], data_path)
            save_notices_list([], notices_path)
            save_monitoring_state({"cursor": 0, "pipelineVersion": 4, "sources": {}, "reviewQueue": []}, state_path)

            def fake_429_crawl(url, *, method="GET", **_kw):
                if method == "GET":
                    return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
                return 429, {}, {"error": {"message": "You exceeded your current quota (requests_per_day free_tier_requests)."}}

            def fake_html2(url, **_kw):
                if "tu1.ac.bd" in url:
                    return {"status": 200, "unchanged": False, "url": url, "contentType": "application/pdf", "raw": b"%PDF-1.4", "text": ""}
                html = (
                    "<html><body><h1>TU4 Undergraduate Admission 2026-27</h1>"
                    "<p>Application deadline: 22 December 2026. Exam Date: 30 January 2027 at 10:00 AM. "
                    "Eligibility: Candidates must have minimum SSC GPA 4.00 and HSC GPA 4.00 in Science group.</p></body></html>"
                )
                return {"status": 200, "unchanged": False, "url": url, "contentType": "text/html", "raw": html.encode("utf-8"), "text": html}

            def fake_pdf2(url, **_kw):
                raw = b"%PDF-1.4 scanned-uni1"
                return PdfDownloadResult(url=url, final_url=url, status_code=200, content_hash=hashlib.sha256(raw).hexdigest(), content=raw)

            with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                rep_429 = run_autonomous_cycle(
                    run_discovery=False,
                    sync_supabase=False,
                    review_queue_only=False,
                    max_gemini_reviews=3,
                    registry_path=reg_path,
                    data_path=data_path,
                    notices_path=notices_path,
                    state_path=state_path,
                    status_path=status_path,
                    fetch_html_fn=fake_html2,
                    download_pdf_fn=fake_pdf2,
                    gemini_http_json_fn=fake_429_crawl,
                    gemini_sleep_fn=lambda _s: None,
                )

            self.assertTrue(rep_429["geminiQuotaLimited"])
            self.assertEqual(rep_429["successfullyScannedUniversities"], 2)
            exams = load_data_exams(data_path)
            self.assertEqual(len(exams), 1)
            self.assertEqual(exams[0]["universityShortName"], "TU4")

    def test_review_queue_only_persists_results_without_supabase_or_deploy_hook(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            reg_path, data_path, notices_path, state_path, status_path = (
                tpath / "reg.json",
                tpath / "data.js",
                tpath / "notices.js",
                tpath / "state.json",
                tpath / "status.json",
            )
            uni = {
                "slug": "duet",
                "name": "DUET",
                "shortName": "DUET",
                "institutionType": "Public",
                "conductsAdmissionTest": True,
                "monitoringEnabled": True,
                "admissionPortalUrl": "https://admission.duet.ac.bd/",
                "noticeBoardUrls": ["https://admission.duet.ac.bd/"],
                "allowedDomains": ["duet.ac.bd", "admission.duet.ac.bd"],
            }
            save_registry({"universities": [uni]}, reg_path)
            save_data_exams([], data_path)
            save_notices_list([], notices_path)
            save_monitoring_state(
                {
                    "cursor": 0,
                    "pipelineVersion": 4,
                    "sources": {},
                    "reviewQueue": [
                        {
                            "university": "DUET",
                            "slug": "duet",
                            "sourceUrl": "https://admission.duet.ac.bd/verified-ug.pdf",
                            "status": "needs_review",
                            "reasons": ["Held"],
                        },
                        {
                            "university": "DUET",
                            "slug": "duet",
                            "sourceUrl": "https://admission.duet.ac.bd/rejected-exec-notice.pdf",
                            "status": "needs_review",
                            "reasons": ["Unclear degree level"],
                        },
                        {
                            "university": "DUET",
                            "slug": "duet",
                            "sourceUrl": "https://admission.duet.ac.bd/pending-unclear.pdf",
                            "status": "needs_review",
                            "reasons": ["Missing eligibility threshold"],
                        },
                    ],
                },
                state_path,
            )

            from circular_pipeline.pdf_ocr import PdfDownloadResult

            def mock_pdf(url, **_kw):
                if "rejected-exec-notice" in url:
                    raw = b"%PDF-1.4 mba"
                elif "pending-unclear" in url:
                    raw = b"%PDF-1.4 pending"
                else:
                    raw = b"%PDF-1.4 ug"
                return PdfDownloadResult(url=url, final_url=url, status_code=200, content_hash=hashlib.sha256(raw).hexdigest(), content=raw)

            post_seq = {"n": 0}

            def mock_ok_http(url, *, method="GET", **_kw):
                if method == "GET":
                    return 200, {}, {"models": [{"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]}]}
                post_seq["n"] += 1
                payload = _kw.get("payload") or {}
                prompt = " ".join(
                    str(part.get("text") or "")
                    for content in payload.get("contents") or []
                    for part in content.get("parts") or []
                    if isinstance(part, dict)
                )
                if "rejected-exec-notice.pdf" in prompt:
                    gem_out = {
                        "isUndergraduateCircular": False,
                        "isPostgraduateOnly": True,
                        "ugPgAmbiguous": False,
                        "documentStatus": "postgraduate_only",
                        "ambiguityReasons": ["Executive MBA admission circular only."],
                        "cycle": "2026-27",
                        "units": [],
                    }
                elif "pending-unclear.pdf" in prompt:
                    gem_out = {
                        "isUndergraduateCircular": True,
                        "isPostgraduateOnly": False,
                        "ugPgAmbiguous": False,
                        "documentStatus": "insufficient_information",
                        "ambiguityReasons": ["Notice omits GPA eligibility requirement."],
                        "cycle": "2026-27",
                        "units": [],
                    }
                else:
                    gem_out = {
                        "isUndergraduateCircular": True,
                        "isPostgraduateOnly": False,
                        "ugPgAmbiguous": False,
                        "documentStatus": "clear",
                        "cycle": "2026-27",
                        "units": [
                            {
                                "unitName": "Undergraduate",
                                "applicationDeadline": "2027-01-05",
                                "examDate": "2027-01-25",
                                "examTime": "10:00 AM",
                                "gpaRequirements": {"sscMin": 4.0, "hscMin": 4.0},
                                "eligibilityCriteria": "Candidates must have minimum SSC GPA 4.00 and HSC GPA 4.00 in Science group.",
                                "fieldEvidence": {
                                    "cycle": {"quote": "DUET Undergraduate Admission 2026-27", "pageNumber": 1},
                                    "applicationDeadline": {"quote": "Application deadline: 05 January 2027", "pageNumber": 1},
                                    "examDate": {"quote": "Exam Date: 25 January 2027", "pageNumber": 1},
                                    "examTime": {"quote": "10:00 AM", "pageNumber": 1},
                                    "gpaRequirements": {"quote": "SSC GPA 4.00 and HSC GPA 4.00", "pageNumber": 1},
                                    "eligibilityCriteria": {"quote": "Candidates must have minimum SSC GPA 4.00 and HSC GPA 4.00 in Science group.", "pageNumber": 1},
                                },
                            }
                        ],
                    }
                return 200, {}, {"candidates": [{"content": {"parts": [{"text": json.dumps(gem_out)}]}}]}

            with mock.patch("circular_pipeline.runner.trigger_vercel_deploy_hook") as hook_mock, mock.patch(
                "circular_pipeline.runner.sync_all_to_supabase"
            ) as sb_mock:
                with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-free-key"}, clear=False):
                    res = run_autonomous_cycle(
                        run_discovery=False,
                        sync_supabase=True,
                        review_queue_only=True,
                        trigger_deploy_hook=True,
                        max_gemini_reviews=3,
                        registry_path=reg_path,
                        data_path=data_path,
                        notices_path=notices_path,
                        state_path=state_path,
                        status_path=status_path,
                        download_pdf_fn=mock_pdf,
                        gemini_http_json_fn=mock_ok_http,
                        gemini_sleep_fn=lambda _s: None,
                    )
                hook_mock.assert_not_called()
                sb_mock.assert_not_called()

            self.assertEqual(res["geminiReviewsAttempted"], 3)
            self.assertEqual(res["autoPublishedBoxes"], 1)
            self.assertEqual(res["vercelDeployHook"], {"triggered": False, "reason": "disabled-review-queue-only"})
            self.assertEqual(res["supabaseSync"], {"synced": False, "reason": "disabled-review-queue-only"})

            rev_rep = res["geminiReviewReport"]
            self.assertEqual(len(rev_rep["verifiedItems"]), 1)
            self.assertEqual(len(rev_rep["rejectedItems"]), 1)
            self.assertEqual(len(rev_rep["pendingItems"]), 1)
            self.assertEqual(rev_rep["rejectedItems"][0]["sourceUrl"], "https://admission.duet.ac.bd/rejected-exec-notice.pdf")
            self.assertEqual(rev_rep["pendingItems"][0]["sourceUrl"], "https://admission.duet.ac.bd/pending-unclear.pdf")

        wf_path = Path(__file__).resolve().parents[3] / ".github" / "workflows" / "admission-date-check.yml"
        wf_path = Path(__file__).resolve().parents[3] / ".github" / "workflows" / "admission-date-check.yml"
        wf_text = wf_path.read_text(encoding="utf-8")
        self.assertIn('ENABLE_VERCEL_DEPLOY_HOOK: "false"', wf_text)
        self.assertIn('ENABLE_SUPABASE_SYNC: "false"', wf_text)
        self.assertNotIn('ENABLE_VERCEL_DEPLOY_HOOK: "true"', wf_text)
        self.assertNotIn("gh release", wf_text)
        self.assertNotIn("action-gh-release", wf_text)
        header_section = wf_text.split("concurrency:", 1)[0]
        self.assertIn("workflow_dispatch:", header_section)
        self.assertIn('cron: "0 1 * * *"', header_section)
        push_section = header_section.split("\n  push:\n", 1)[1].split("\n  schedule:", 1)[0]
        self.assertIn("branches:", push_section)
        self.assertIn("      - main", push_section)
        self.assertIn("paths:", push_section)
        self.assertIn("      - university-registry.json", push_section)
        self.assertIn("      - data.js", push_section)
        # Daily scans keep the free-tier review allowance; expired one-time recovery cron is removed.
        self.assertIn('cron: "0 1 * * *"', header_section)
        self.assertNotIn('cron: "0 9 19 12 *"', header_section)
        self.assertNotIn('cron: "0 */4 * * *"', header_section)
        self.assertIn("GEMINI_MAX_REVIEW_ITEMS: ${{ inputs.max_gemini_reviews || '30' }}", wf_text)
        self.assertEqual(wf_text.count("REVIEW_QUEUE_ONLY: ${{ inputs.review_queue_only || false }}"), 2)
        self.assertNotIn("github.event.schedule", "\n".join(line for line in wf_text.splitlines() if "REVIEW_QUEUE_ONLY:" in line))
        self.assertIn("geminiReviewsCompleted", wf_text)
        self.assertIn("geminiReviewsSucceeded", wf_text)
        self.assertIn("rejectedItems", wf_text)
        self.assertIn("preserve main state and retry on the next scheduled run", wf_text)
        self.assertIn("Concurrent main data update detected; this scan's generated changes were discarded safely.", wf_text)
        self.assertIn("git reset --hard origin/main", wf_text)
        self.assertIn("steps.commit_updates.outputs.pushed == 'true'", wf_text)
        import re as _re
        step_blocks = _re.split(r"\n\s{6}- name:\s+", wf_text)[1:]
        side_effect_steps = []
        for block in step_blocks:
            title = block.splitlines()[0].strip()
            if any(tok in block for tok in ("git commit", "git push", "id: commit_updates", "id: collect_notices", "push-broadcast")):
                self.assertNotIn("!(github.event_name == 'workflow_dispatch' && inputs.review_queue_only)", block)
                side_effect_steps.append(title)
        self.assertEqual(len(side_effect_steps), 3)

    def test_github_code_only_push_cannot_activate_notice_check_or_writing_workflows(self):
        import fnmatch
        import re as _re

        repo_root = Path(__file__).resolve().parents[3]
        wf_dir = repo_root / ".github" / "workflows"
        intended_push_paths = (
            ".github/scripts/check_admission_dates.py",
            ".github/scripts/circular_pipeline/extractor.py",
            ".github/scripts/circular_pipeline/gemini_reviewer.py",
            ".github/scripts/circular_pipeline/pdf_ocr.py",
            ".github/scripts/circular_pipeline/runner.py",
            ".github/scripts/circular_pipeline/test_pipeline.py",
            ".github/workflows/admission-date-check.yml",
            ".github/workflows/notice-check.yml",
        )

        # Verify notice-check.yml preserves manual dispatch + notice-data push paths but excludes check_admission_dates.py and itself
        notice_wf = (wf_dir / "notice-check.yml").read_text(encoding="utf-8")
        notice_on = notice_wf.split("concurrency:", 1)[0]
        self.assertIn("workflow_dispatch:", notice_on)
        self.assertNotIn(".github/scripts/check_admission_dates.py", notice_on)
        self.assertNotIn(".github/workflows/notice-check.yml", notice_on)

        # Inspect every workflow under .github/workflows/ for push trigger side effects
        for wf_file in sorted(wf_dir.glob("*.yml")):
            text = wf_file.read_text(encoding="utf-8")
            header = _re.split(r"\n(?:concurrency|permissions|jobs):", text, maxsplit=1)[0]
            has_push = bool(_re.search(r"^\s{2}push:", header, _re.M))
            if not has_push:
                continue

            is_writing_workflow = (
                "contents: write" in text
                or "id-token: write" in text
                or "git push" in text
                or "push-broadcast" in text
            )
            if not is_writing_workflow:
                # Read-only CI check (e.g. repository-integrity.yml) is permitted on push
                self.assertIn("contents: read", text)
                continue

            # Writing workflows with on:push must define paths: and match ZERO intended_push_paths
            paths_match = _re.search(r"^\s{4}paths:\s*\n((?:\s{6}-\s+.*\n)+)", header, _re.M)
            self.assertIsNotNone(
                paths_match,
                msg=f"Writing workflow {wf_file.name} has an unconstrained push trigger!",
            )
            path_patterns = [
                line.strip().lstrip("-").strip().strip("'\"")
                for line in paths_match.group(1).splitlines()
                if line.strip().startswith("-")
            ]
            if wf_file.name == "admission-date-check.yml":
                self.assertIn(".github/scripts/circular_pipeline/**", path_patterns)
                self.assertIn(".github/scripts/check_admission_dates.py", path_patterns)
                self.assertIn(".github/workflows/admission-date-check.yml", path_patterns)
                continue
            for changed_file in intended_push_paths:
                matched = any(fnmatch.fnmatch(changed_file, pat) for pat in path_patterns)
                self.assertFalse(
                    matched,
                    msg=f"Modified file '{changed_file}' unexpectedly matches push.paths in writing workflow '{wf_file.name}'",
                )


class ReviewQueueQualityTests(unittest.TestCase):
    def test_review_queue_bound_never_discards_pending_items(self):
        from circular_pipeline.runner import _bound_review_queue

        entries = [
            {"slug": f"pending-{i}", "sourceUrl": f"https://example.edu/{i}", "status": "needs_review", "reasons": ["held"]}
            for i in range(95)
        ] + [
            {"slug": f"rejected-{i}", "sourceUrl": f"https://example.edu/rejected-{i}", "status": "rejected", "reasons": ["not UG"]}
            for i in range(100)
        ]
        bounded = _bound_review_queue(entries, closed_limit=20)
        self.assertEqual(sum(item["status"] == "needs_review" for item in bounded), 95)
        self.assertEqual(sum(item["status"] == "rejected" for item in bounded), 20)
        no_closed_history = _bound_review_queue(entries, closed_limit=0)
        self.assertEqual(sum(item["status"] == "needs_review" for item in no_closed_history), 95)
        self.assertEqual(sum(item["status"] == "rejected" for item in no_closed_history), 0)

    def test_review_priority_prefers_admission_sources_over_irrelevant_pdf(self):
        from circular_pipeline.runner import _prioritize_review_url_score

        admission_page = {"sourceUrl": "https://admission.example.edu/undergraduate"}
        irrelevant_pdf = {"sourceUrl": "https://example.edu/files/leave_policies.pdf"}
        current_circular = {"sourceUrl": "https://example.edu/admission_2026-27.pdf", "cycle": "2026-27"}
        self.assertLess(_prioritize_review_url_score(admission_page), _prioritize_review_url_score(irrelevant_pdf))
        self.assertLess(_prioritize_review_url_score(current_circular), _prioritize_review_url_score(irrelevant_pdf))

    def test_postgraduate_source_is_filtered_before_gemini(self):
        from circular_pipeline.runner import _is_postgraduate_only_source_text

        postgraduate = (
            "MBA Admission 2026-27. Applicants must hold a bachelor's degree. "
            "Minimum CGPA 2.50 is required. " * 5
        )
        undergraduate = (
            "Undergraduate Admission 2026-27. Applicants must have SSC and HSC. "
            "Minimum GPA 3.50 is required. " * 5
        )
        self.assertTrue(_is_postgraduate_only_source_text(postgraduate))
        self.assertFalse(_is_postgraduate_only_source_text(undergraduate))


class GeminiTransportRetryTests(unittest.TestCase):
    def test_zero_review_limit_disables_all_gemini_api_calls(self):
        from circular_pipeline.gemini_reviewer import GeminiQuotaBreaker, call_gemini_generate

        breaker = GeminiQuotaBreaker(max_reviews=0, min_interval_sec=0.0)
        calls = []

        def should_not_call(*args, **kwargs):
            calls.append((args, kwargs))
            raise AssertionError("Gemini API must not be called when max_reviews is zero")

        result, error = call_gemini_generate(
            parts=[{"text": "source-only scan"}],
            api_key="test-key",
            breaker=breaker,
            http_json_fn=should_not_call,
        )

        self.assertIsNone(result)
        self.assertIn("call cap prevented", error)
        self.assertEqual(calls, [])
        self.assertFalse(breaker.can_call_api())

    def test_transient_read_timeout_is_retried_once(self):
        from circular_pipeline.gemini_reviewer import GeminiQuotaBreaker, call_gemini_generate

        calls = {"get": 0, "post": 0}
        sleeps = []
        post_timeouts = []

        def fake_http(url, *, method="GET", **_kwargs):
            if method == "GET":
                calls["get"] += 1
                return 200, {}, {
                    "models": [{
                        "name": "models/gemini-4-hydrogen",
                        "supportedGenerationMethods": ["generateContent"],
                    }]
                }
            calls["post"] += 1
            post_timeouts.append(_kwargs.get("timeout"))
            if calls["post"] == 1:
                raise TimeoutError("read timed out")
            return 200, {}, {
                "candidates": [{
                    "content": {"parts": [{"text": "verified after retry"}]}
                }]
            }

        breaker = GeminiQuotaBreaker(
            max_reviews=1,
            max_calls=3,
            min_interval_sec=0.0,
            sleep_fn=sleeps.append,
        )
        result, error = call_gemini_generate(
            parts=[{"text": "test circular"}],
            api_key="test-key",
            breaker=breaker,
            http_json_fn=fake_http,
        )

        self.assertEqual(result, "verified after retry")
        self.assertIsNone(error)
        self.assertEqual(calls, {"get": 1, "post": 2})
        self.assertEqual(breaker.transient_retries, 1)
        self.assertEqual(sleeps, [3.0])
        self.assertEqual(post_timeouts, [120, 120])


class ProductionHardeningRegressionTests(unittest.TestCase):
    def test_normalize_cycle_matches_embedded_batch_label_and_keeps_seasons(self):
        from circular_pipeline.publisher import normalize_cycle

        self.assertEqual(normalize_cycle("2026-27 / HSC Batch 2026"), "2026-27")
        self.assertEqual(normalize_cycle("2026–2027"), "2026-27")
        self.assertEqual(normalize_cycle("2026-27"), "2026-27")
        self.assertEqual(normalize_cycle("Spring 2027"), "spring 2027")
        self.assertNotEqual(normalize_cycle("Spring 2027"), normalize_cycle("Fall 2027"))

    def test_admission_offer_cancellation_does_not_mark_exam_cancelled(self):
        status, _ = _detect_exam_status_and_type(
            "If false information is provided, his/her admission will be cancelled. Exam date: 18 January 2027.",
            False,
        )
        self.assertEqual(status, "confirmed")
        status_real, _ = _detect_exam_status_and_type(
            "The Unit B admission test has been cancelled due to unavoidable circumstances.",
            False,
        )
        self.assertEqual(status_real, "cancelled")

    def test_bijoy_ansi_mojibake_triggers_ocr_and_fails_validation(self):
        from circular_pipeline.pdf_ocr import _is_sparse_or_garbled, is_bijoy_ansi_mojibake
        from circular_pipeline.validator import validate_extracted_circular

        garbled = "1. MwYZ I c`v_©weÁvb wel‡q b~b¨Zg wRwcG 3.50 _vK‡Z n‡e।"
        self.assertTrue(is_bijoy_ansi_mojibake(garbled))
        self.assertTrue(_is_sparse_or_garbled(garbled * 5, 1))
        self.assertFalse(is_bijoy_ansi_mojibake("Minimum GPA 3.50 in SSC and HSC Science group."))

        outcome = validate_extracted_circular(
            {
                "sourceUrl": "https://pust.ac.bd/includes/images/notices/circular.pdf",
                "cycle": "2026-27",
                "isUndergraduate": True,
                "eligibilityCriteria": garbled,
                "examDate": "2027-01-20",
            },
            registry_entry={"slug": "pust", "allowedDomains": ["pust.ac.bd"]},
        )
        self.assertEqual(outcome.status, "rejected")
        self.assertTrue(any("Bijoy-ANSI" in err for err in outcome.errors))

    def test_validator_rejects_foreign_only_and_non_circular_urls(self):
        from circular_pipeline.validator import validate_extracted_circular

        foreign_outcome = validate_extracted_circular(
            {
                "sourceUrl": "https://cuet.ac.bd/admission",
                "cycle": "2026-27",
                "isUndergraduate": True,
                "eligibilityCriteria": "Admission for foreign students is conducted directly through the International Affairs Office of CUET.",
                "examDate": "2027-01-23",
            },
            registry_entry={"slug": "cuet", "allowedDomains": ["cuet.ac.bd"]},
        )
        self.assertEqual(foreign_outcome.status, "rejected")

        reg_doc_outcome = validate_extracted_circular(
            {
                "sourceUrl": "https://www.butex.edu.bd/wp-content/uploads/2024/01/Academic-Regulations_0001.pdf",
                "cycle": "2026-27",
                "isUndergraduate": True,
                "eligibilityCriteria": "Minimum GPA 4.00 in SSC and HSC Science group with Physics, Chemistry and Mathematics.",
                "examDate": "2027-01-29",
            },
            registry_entry={"slug": "butex", "allowedDomains": ["butex.edu.bd"]},
        )
        self.assertEqual(reg_doc_outcome.status, "rejected")

    def test_validator_for_all_applicants_word_boundary_fixed(self):
        from circular_pipeline.validator import _has_group_requirement_bleed

        shared_ok = {
            "requirementsByGroup": {
                "science": {"status": "verified", "text": "Minimum GPA 3.00 for all applicants."},
                "humanities": {"status": "verified", "text": "Minimum GPA 3.00 for all applicants."},
            }
        }
        self.assertFalse(_has_group_requirement_bleed(shared_ok))

    def test_review_queue_dedup_and_url_exclusion_before_short_text_bypass(self):
        from circular_pipeline.runner import _dedupe_review_queue, _is_current_ug_admission_candidate

        self.assertFalse(
            _is_current_ug_admission_candidate(
                "short",
                title="Academic Regulations",
                url="https://www.butex.edu.bd/wp-content/uploads/2024/01/Academic-Regulations_0001.pdf",
            )
        )
        self.assertFalse(
            _is_current_ug_admission_candidate(
                "short",
                title="User Manual",
                url="https://uap-bd.edu/UAP_Admission_User_Manual.pdf",
            )
        )
        deduped = _dedupe_review_queue([
            {"slug": "ju", "sourceUrl": "https://ju.edu/n.pdf", "unitKey": "unit_a", "cycle": "2026-27", "status": "needs_review", "reasons": ["r1"]},
            {"slug": "ju", "sourceUrl": "https://ju.edu/n.pdf", "unitKey": "unit_a", "cycle": "2026-27 / HSC Batch 2026", "status": "needs_review", "reasons": ["r2"]},
        ])
        self.assertEqual(len(deduped), 1)
        self.assertEqual(deduped[0]["reasons"], ["r1", "r2"])

    def test_data_js_has_no_duplicate_corrupt_sust_butex_cuet_or_pust_mojibake(self):
        from circular_pipeline.pdf_ocr import is_bijoy_ansi_mojibake
        from circular_pipeline.runner import DATA_FILE, load_data_exams

        rows = load_data_exams(DATA_FILE)
        ids = {row.get("id") for row in rows}
        for bad_id in (
            "auto-butex-bsc-in-textile-engineeri",
            "auto-cuet-undergraduate-2026-27",
            "auto-sust-unit-a1",
            "auto-sust-unit-b",
        ):
            self.assertNotIn(bad_id, ids)
        sust_b = next(row for row in rows if row.get("id") == "sust-2026-27-b")
        self.assertEqual(sust_b.get("examDate"), "2027-01-18")
        self.assertEqual(sust_b.get("canonicalUnitKey"), "unit_b")
        pust = next(row for row in rows if row.get("id") == "auto-pust-unit-a")
        self.assertIn(pust.get("requirementsStatus"), ("check_official", "verified"))
        self.assertFalse(is_bijoy_ansi_mojibake(str(pust.get("requirements") or "")))

    def test_sust_unit_a_and_unit_b_schedule_and_clean_requirements(self):
        import re as _re
        from circular_pipeline.runner import DATA_FILE, load_data_exams

        rows = load_data_exams(DATA_FILE)
        noise_re = _re.compile(
            r"select\s+pass\s+year|check\s+info\s+cancel|days\s+hours\s+minutes\s+seconds|^seconds\s+eligibility",
            _re.I,
        )
        expected = {
            "sust-2026-27-a1": ("unit_a1", "2027-01-17"),
            "sust-2026-27-a2": ("unit_a2", "2027-01-17"),
            "sust-2026-27-b": ("unit_b", "2027-01-18"),
        }
        for row_id, (unit_key, expected_date) in expected.items():
            row = next(r for r in rows if r.get("id") == row_id)
            self.assertEqual(row.get("canonicalUnitKey"), unit_key)
            self.assertEqual(row.get("examDate"), expected_date)
            self.assertEqual(row.get("examDateStart"), expected_date)
            self.assertEqual(row.get("examDateEnd"), expected_date)
            self.assertFalse(noise_re.search(str(row.get("requirements") or "")))
            for grp_name, grp_entry in (row.get("requirementsByGroup") or {}).items():
                if isinstance(grp_entry, dict):
                    self.assertFalse(
                        noise_re.search(str(grp_entry.get("text") or "")),
                        msg=f"Widget noise in {row_id}.requirementsByGroup.{grp_name}",
                    )
        sust_b = next(r for r in rows if r.get("id") == "sust-2026-27-b")
        self.assertFalse(sust_b.get("dateChanged"))
        self.assertIsNone(sust_b.get("previousExamDate"))
        self.assertEqual(sust_b.get("fieldProvenance", {}).get("examDate", {}).get("confidence"), 1)

    def test_validator_rejects_mismatched_exam_date_bounds(self):
        from circular_pipeline.validator import validate_extracted_circular

        outcome = validate_extracted_circular(
            {
                "sourceUrl": "https://admission.sust.edu.bd/prospectus_eng_2026.pdf",
                "isUndergraduate": True,
                "cycle": "2026-27",
                "canonicalUnitKey": "unit_b",
                "applicationOpenDate": "2026-12-20",
                "applicationDeadline": "2027-01-02",
                "examDate": "2027-01-17",
                "examDateStart": "2027-01-18",
                "examDateEnd": "2027-01-18",
                "eligibilityCriteria": "Minimum GPA 3.00 in SSC and HSC examinations separately.",
                "gpaRequirements": {"sscMin": 3.0, "hscMin": 3.0, "combinedMin": 6.0},
            },
            registry_entry={"slug": "sust", "shortName": "SUST", "allowedDomains": ["sust.edu.bd"]},
            require_unit_key=True,
        )
        self.assertEqual(outcome.status, "rejected")
        self.assertTrue(any("Inconsistent examDateStart" in e for e in outcome.errors))

    def test_publisher_manual_override_protects_exam_date_bounds_and_syncs_unlocked_updates(self):
        from circular_pipeline.publisher import upsert_admission_box

        # Locked record: manualOverrides.examDate must prevent mutating examDateStart/End/Status/Type
        locked_rows = [
            {
                "id": "sust-2026-27-b",
                "universityName": "Shahjalal University of Science & Technology",
                "universityShortName": "SUST",
                "unit": "B Unit — Social Sciences, Humanities & Business",
                "canonicalUnitKey": "unit_b",
                "admissionType": "Public",
                "officialUrl": "https://admission.sust.edu.bd/",
                "cycle": "2026-27 / HSC Batch 2026",
                "examDate": "2027-01-18",
                "examDateStart": "2027-01-18",
                "examDateEnd": "2027-01-18",
                "examDateStatus": "confirmed",
                "examDateType": "exact",
                "manualOverrides": {"examDate": True},
            }
        ]
        upsert_admission_box(
            locked_rows,
            uni={
                "slug": "sust",
                "shortName": "SUST",
                "name": "Shahjalal University of Science & Technology",
                "institutionType": "Public",
                "officialUrl": "https://admission.sust.edu.bd/",
            },
            extracted={
                "sourceUrl": "https://admission.sust.edu.bd/prospectus_eng_2026.pdf",
                "canonicalUnitKey": "unit_b",
                "cycle": "2026-27",
                "examDate": "2027-01-17",
                "examDateStart": "2027-01-17",
                "examDateEnd": "2027-01-17",
                "examDateStatus": "tentative",
                "examDateType": "preliminary",
            },
            content_hash="abc123",
            confidence_score=0.95,
        )
        self.assertEqual(locked_rows[0]["examDate"], "2027-01-18")
        self.assertEqual(locked_rows[0]["examDateStart"], "2027-01-18")
        self.assertEqual(locked_rows[0]["examDateEnd"], "2027-01-18")
        self.assertEqual(locked_rows[0]["examDateStatus"], "confirmed")
        self.assertEqual(locked_rows[0]["examDateType"], "exact")

        # Status-only postponed/cancelled circular with no examDate must also respect manualOverrides.examDate
        upsert_admission_box(
            locked_rows,
            uni={
                "slug": "sust",
                "shortName": "SUST",
                "name": "Shahjalal University of Science & Technology",
                "institutionType": "Public",
                "officialUrl": "https://admission.sust.edu.bd/",
            },
            extracted={
                "sourceUrl": "https://admission.sust.edu.bd/postpone-notice.pdf",
                "canonicalUnitKey": "unit_b",
                "cycle": "2026-27",
                "examDateStatus": "postponed",
                "examDateStart": "2027-02-01",
                "examDateEnd": "2027-02-01",
            },
            content_hash="abc999",
            confidence_score=0.95,
        )
        self.assertEqual(locked_rows[0]["examDate"], "2027-01-18")
        self.assertEqual(locked_rows[0]["examDateStart"], "2027-01-18")
        self.assertEqual(locked_rows[0]["examDateEnd"], "2027-01-18")
        self.assertEqual(locked_rows[0]["examDateStatus"], "confirmed")
        self.assertEqual(locked_rows[0]["examDateType"], "exact")

        # Unlocked record updated with examDate only must sync existing examDateStart/examDateEnd
        unlocked_rows = [
            {
                "id": "demo-2026-27-a",
                "universityName": "Demo University",
                "universityShortName": "DUX",
                "unit": "Unit A",
                "canonicalUnitKey": "unit_a",
                "admissionType": "Public",
                "officialUrl": "https://demo.edu.bd/",
                "cycle": "2026-27",
                "examDate": "2027-01-10",
                "examDateStart": "2027-01-10",
                "examDateEnd": "2027-01-10",
                "examDateStatus": "tentative",
                "examDateType": "preliminary",
            }
        ]
        upsert_admission_box(
            unlocked_rows,
            uni={
                "slug": "dux",
                "shortName": "DUX",
                "name": "Demo University",
                "institutionType": "Public",
                "officialUrl": "https://demo.edu.bd/",
            },
            extracted={
                "sourceUrl": "https://demo.edu.bd/notice.pdf",
                "canonicalUnitKey": "unit_a",
                "cycle": "2026-27",
                "examDate": "2027-01-25",
                "examDateStatus": "confirmed",
                "examDateType": "exact",
            },
            content_hash="def456",
            confidence_score=0.95,
        )
        self.assertEqual(unlocked_rows[0]["examDate"], "2027-01-25")
        self.assertEqual(unlocked_rows[0]["examDateStart"], "2027-01-25")
        self.assertEqual(unlocked_rows[0]["examDateEnd"], "2027-01-25")

    def test_legacy_scraper_protects_shared_urls_overrides_and_confirmed_dates(self):
        import ast
        import re as _re

        script_path = Path(__file__).resolve().parents[1] / "check_admission_dates.py"
        src = script_path.read_text(encoding="utf-8")
        tree = ast.parse(src, filename=str(script_path))

        # Execute only the pure helper functions and NOISE_REQUIREMENT_RE without importing requests
        wanted_funcs = {
            "_normalize_source_url",
            "_is_field_manually_overridden",
            "_is_confirmed_exact_exam_date",
            "_sync_exam_date_bounds",
        }
        ns = {"re": _re}
        for node in tree.body:
            if isinstance(node, ast.FunctionDef) and node.name in wanted_funcs:
                mod = ast.Module(body=[node], type_ignores=[])
                exec(compile(mod, str(script_path), "exec"), ns)
            elif isinstance(node, ast.Assign):
                for target in node.targets:
                    if isinstance(target, ast.Name) and target.id == "NOISE_REQUIREMENT_RE":
                        mod = ast.Module(body=[node], type_ignores=[])
                        exec(compile(mod, str(script_path), "exec"), ns)

        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("SSC Pass Year Select Pass Year 2024 Check Info Cancel"))
        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("Days Hours Minutes Seconds Eligibility Information"))
        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("Seconds Eligibility Information for Application"))
        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("Apply Now Login Home Circular Tutorial FAQ"))
        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("Official Web Site - JUST ADMISSION 2026-2027"))
        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("02:15 PM Read more 04 Mar 2022 New Bus Schedule"))
        self.assertTrue(ns["NOISE_REQUIREMENT_RE"].search("Scholarship/Stipend/ Grants : Dealing the Unfair means"))

        self.assertEqual(
            ns["_normalize_source_url"]("https://admission.sust.edu.bd/"),
            ns["_normalize_source_url"]("https://ADMISSION.SUST.EDU.BD"),
        )
        self.assertTrue(ns["_is_field_manually_overridden"]({"manualOverrides": {"examDate": True}}, "examDate"))
        self.assertTrue(
            ns["_is_field_manually_overridden"](
                {"fieldProvenance": {"examDate": {"overrideActive": True}}}, "examDate"
            )
        )
        self.assertTrue(
            ns["_is_confirmed_exact_exam_date"](
                {
                    "examDate": "2027-01-18",
                    "examDateStatus": "confirmed",
                    "examDateType": "exact",
                    "fieldProvenance": {"examDate": {"confidence": 1}},
                }
            )
        )
        self.assertTrue(
            ns["_is_confirmed_exact_exam_date"](
                {
                    "examDate": "2027-01-23",
                    "examDateStatus": "confirmed",
                    "examDateType": "exact",
                    "fieldProvenance": {"examDate": {"confidence": 0.85}},
                }
            )
        )
        self.assertFalse(
            ns["_is_confirmed_exact_exam_date"](
                {"examDate": "2027-01-18", "examDateStatus": "tentative", "examDateType": "preliminary"}
            )
        )
        sample_row = {}
        ns["_sync_exam_date_bounds"](sample_row, "2027-01-18")
        self.assertEqual(sample_row["examDateStart"], "2027-01-18")
        self.assertEqual(sample_row["examDateEnd"], "2027-01-18")

        # Verify main() enforces shared-URL, manual-override, verified/not_published req, and confirmed-date guards
        self.assertIn("shared_url_counts", src)
        self.assertIn("is_shared_multi_unit_url", src)
        self.assertIn("not is_shared_multi_unit_url", src)
        self.assertIn('req_status not in ("verified", "not_published")', src)
        self.assertIn('not _is_field_manually_overridden(row, "examDate")', src)
        self.assertIn("not _is_confirmed_exact_exam_date(row)", src)
        self.assertIn("_sync_exam_date_bounds(row, new_date)", src)


if __name__ == "__main__":
    unittest.main()
