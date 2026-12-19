import importlib.util
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from unittest import mock

import requests

CHECK_PATH = Path(__file__).with_name("check_admission_dates.py")
CHECK_SPEC = importlib.util.spec_from_file_location("check_admission_dates", CHECK_PATH)
MODULE = importlib.util.module_from_spec(CHECK_SPEC)
CHECK_SPEC.loader.exec_module(MODULE)

NOTICE_PATH = Path(__file__).with_name("monitor_public_notices.py")
NOTICE_SPEC = importlib.util.spec_from_file_location("monitor_public_notices", NOTICE_PATH)
NOTICE_MODULE = importlib.util.module_from_spec(NOTICE_SPEC)
NOTICE_SPEC.loader.exec_module(NOTICE_MODULE)


class ExamDateExtractionTests(unittest.TestCase):
    def test_application_deadline_is_not_an_exam_date(self):
        text = "Application End Date 11/12/2026 Admission Test Date"
        dates = MODULE.extract_dates(text)
        self.assertIn(("2026-12-11", 1), [(date, strength) for date, strength, _ in dates])

        row = {
            "unit": "Undergraduate — Spring 2027",
            "examDate": "2026-11-30",
            "officialUrl": "https://applyonline.green.edu.bd/Admission/Candidate/SelectProgramBachelor.aspx",
        }
        self.assertIsNone(MODULE.choose_exam_date(row, [(text, row["officialUrl"])]))

    def test_exam_date_before_application_deadline_is_rejected(self):
        text = "Undergraduate Admission Test Date: 10 December 2026"
        row = {
            "unit": "B.Sc. in Textile Engineering — Level 1",
            "examDate": "2027-01-29",
            "applicationDeadline": "2027-01-10",
            "officialUrl": "https://www.butex.edu.bd/",
        }
        self.assertIsNone(MODULE.choose_exam_date(row, [(text, row["officialUrl"])]))

    def test_exam_date_after_application_deadline_is_still_accepted(self):
        text = "Undergraduate Admission Test Date: 29 January 2027"
        row = {
            "unit": "B.Sc. in Textile Engineering — Level 1",
            "examDate": "2027-02-05",
            "applicationDeadline": "2027-01-10",
            "officialUrl": "https://www.butex.edu.bd/",
        }
        selected = MODULE.choose_exam_date(row, [(text, row["officialUrl"])])
        self.assertIsNotNone(selected)
        self.assertEqual(selected[0], "2027-01-29")

    def test_written_exam_date_is_selected_but_result_date_is_not(self):
        exam_day = datetime.now(ZoneInfo("Asia/Dhaka")).date() + timedelta(days=1)
        result_day = exam_day + timedelta(days=4)
        exam_date = exam_day.isoformat()
        result_date = result_day.isoformat()
        text = (
            "Admission Written Examination (On Campus) "
            + exam_day.strftime("%A, %d %B %Y")
            + " Undergraduate - 12:00 PM Date of Written Result "
            + result_day.strftime("%A, %d %B %Y")
        )
        dates = {date: strength for date, strength, _ in MODULE.extract_dates(text)}
        self.assertEqual(dates[exam_date], 3)
        self.assertEqual(dates[result_date], 1)

        row = {
            "unit": "Undergraduate — Spring 2027",
            "examDate": "2026-11-30",
            "officialUrl": "https://study.aiub.edu/admission",
        }
        selected = MODULE.choose_exam_date(row, [(text, row["officialUrl"])])
        self.assertIsNotNone(selected)
        self.assertEqual(selected[0], exam_date)

    def test_postgraduate_exam_does_not_overwrite_undergraduate_record(self):
        text = "M.Sc. admission test date: 12 December 2026"
        row = {
            "unit": "Undergraduate — Spring 2027",
            "examDate": "2026-11-30",
            "officialUrl": "https://example.edu/admission",
        }
        self.assertIsNone(MODULE.choose_exam_date(row, [(text, row["officialUrl"])]))

    def test_postponement_detection_ignores_postgrad_and_detects_undergrad_shift(self):
        row = {
            "universityName": "BUET",
            "unit": "Undergraduate Engineering",
            "examDate": "2027-02-01",
            "officialUrl": "https://ugadmission.buet.ac.bd/",
        }
        ug_text = (
            "Engineering Undergraduate 2026-27 notice: Admission test postponed until further notice due to unavoidable reasons."
        )
        alert = MODULE.detect_postponement_notice(row, [(ug_text, row["officialUrl"])])
        self.assertIsNotNone(alert)
        self.assertIn("postponed", alert["excerpt"].lower())

        pg_text = "M.Sc. Engineering 2026-27 admission test postponed until further notice."
        self.assertIsNone(MODULE.detect_postponement_notice(row, [(pg_text, row["officialUrl"])]))


class SecurityAndValidationTests(unittest.TestCase):
    def test_tls_verification_cannot_be_disabled(self):
        self.assertNotIn("verify=False", CHECK_PATH.read_text(encoding="utf-8"))
        self.assertNotIn("verify=False", NOTICE_PATH.read_text(encoding="utf-8"))
        with self.assertRaises(ValueError):
            MODULE.request_source("file:///etc/passwd")
        with self.assertRaises(ValueError):
            NOTICE_MODULE.fetch("ftp://example.edu/notice")

    def test_source_fallbacks_use_current_official_hosts(self):
        expected = {
            "www.iub.edu.bd": "https://iub.ac.bd/",
            "admission.kuet.ac.bd": "https://kuet.ac.bd/",
            "admission.mist.ac.bd": "https://mic.mist.ac.bd/notices",
            "admissions.northsouth.edu": "https://www.northsouth.edu/",
            "admission.seu.edu.bd": "https://seu.edu.bd/admission-and-promotion-office",
            "application.ru.ac.bd": "https://admission.ru.ac.bd/",
            "admission.iutoic-dhaka.edu": "https://admission.iutoic-dhaka.edu/notice",
        }
        for host, url in expected.items():
            self.assertIn(url, MODULE.SOURCE_FALLBACKS[host])

    def test_request_source_retries_transient_503_before_succeeding(self):
        resp_503 = mock.Mock(status_code=503, url="https://example.edu/", headers={}, encoding="utf-8", text="")
        resp_200 = mock.Mock(
            status_code=200,
            url="https://example.edu/",
            headers={},
            encoding="utf-8",
            text="OK",
        )
        resp_200.raise_for_status = mock.Mock()

        with mock.patch.object(MODULE.session, "get", side_effect=[resp_503, resp_200]) as mocked_get, mock.patch.object(
            MODULE.time, "sleep"
        ):
            out = MODULE.request_source("https://example.edu/")
        self.assertIs(out, resp_200)
        self.assertEqual(mocked_get.call_count, 2)

    def test_request_source_retries_403_with_browser_user_agent(self):
        resp_403 = mock.Mock(status_code=403, url="https://example.edu/", headers={}, encoding="utf-8", text="Forbidden")
        resp_200 = mock.Mock(
            status_code=200,
            url="https://example.edu/",
            headers={},
            encoding="utf-8",
            text="OK",
        )
        resp_200.raise_for_status = mock.Mock()

        with mock.patch.object(MODULE.session, "get", side_effect=[resp_403, resp_200]) as mocked_get, mock.patch.object(
            MODULE.time, "sleep"
        ):
            out = MODULE.request_source("https://example.edu/")

        self.assertIs(out, resp_200)
        self.assertEqual(mocked_get.call_count, 2)
        first_ua = mocked_get.call_args_list[0].kwargs["headers"]["User-Agent"]
        second_ua = mocked_get.call_args_list[1].kwargs["headers"]["User-Agent"]
        self.assertNotEqual(first_ua, second_ua)
        self.assertEqual(first_ua, MODULE.HEADERS["User-Agent"])
        self.assertIn("Mozilla/5.0", second_ua)

    def test_requirement_candidates_reject_nav_and_postgrad_noise(self):
        noisy = (
            "Undergraduate admission requirements Skip to content North South University "
            "Office of Admissions Home Undergraduate Admission Information Requirement. "
            "2. Eligibility Criteria for Postgraduate Program: Master of Science in Engineering (MSCSE)."
        )
        self.assertEqual(MODULE.requirement_candidates(noisy), [])

        clean = (
            "Admission Eligibility Criteria: Applicants must have combined SSC and HSC GPA 8.00 "
            "with minimum GPA 3.50 in each examination in Science group."
        )
        cands = MODULE.requirement_candidates(clean)
        self.assertEqual(len(cands), 1)
        self.assertIn("combined SSC and HSC GPA 8.00", cands[0][1])

    def test_extract_notice_page_parses_iso_publication_dates(self):
        html = (
            "<html><head>"
            '<meta property="article:published_time" content="2026-11-28T09:00:00+06:00">'
            "</head><body><main><h1>BUET Undergraduate Circular 2026-27</h1>"
            "<p>" + ("Official undergraduate admission schedule details. " * 4) + "</p>"
            "</main></body></html>"
        )
        fake_response = mock.Mock(text=html, headers={})
        with mock.patch.object(MODULE, "request_source", return_value=fake_response):
            result = MODULE.extract_notice_page("https://ugadmission.buet.ac.bd/")
        self.assertEqual(result["date"], "2026-11-28")
        self.assertIn("BUET Undergraduate Circular", result["title"])


class CourtStatusAndNoticeMonitorTests(unittest.TestCase):
    def test_parse_date_handles_dd_mm_yyyy_and_rejects_invalid_calendar_dates(self):
        self.assertEqual(NOTICE_MODULE.parse_date("Published on 18/11/2026"), "2026-11-18")
        self.assertEqual(NOTICE_MODULE.parse_date("Date: 2026-12-05"), "2026-12-05")
        self.assertEqual(NOTICE_MODULE.parse_date("15 November 2026"), "2026-11-15")
        self.assertEqual(NOTICE_MODULE.parse_date("31/02/2026"), "")

    def test_extract_html_items_strips_nav_and_mphil_noise(self):
        html = (
            "<html><head><title>BUP Admission 2026-2027</title></head>"
            "<body><nav>Home FAQ How To Apply MPhil/PhD Programs</nav>"
            "<main><h1>Admission Advertisement (Session: 2026-2027)</h1>"
            "<p>Undergraduate 1st year admission circular 2026-2027 schedule published.</p></main>"
            "<footer>Skip to main content</footer></body></html>"
        )
        fake_resp = mock.Mock(url="https://admission.bup.edu.bd/notice", text=html, headers={})
        items, has_notice = NOTICE_MODULE.extract_html_items(
            "https://admission.bup.edu.bd/notice", fake_resp, "BUP", follow_links=False
        )
        self.assertTrue(has_notice)
        self.assertEqual(len(items), 1)
        self.assertNotIn("MPhil/PhD", items[0]["summary"])
        self.assertNotIn("Home FAQ", items[0]["summary"])

    def test_monitor_fails_loudly_on_total_source_outage(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            data_js = tmp_path / "data.js"
            data_js.write_text(
                'window.ADMISSION_EXAMS = [{"id":"du-1","universityName":"DU","admissionType":"Public","officialUrl":"https://admission.eis.du.ac.bd/en/"}];\n',
                encoding="utf-8",
            )
            (tmp_path / "notices.js").write_text("window.ADMISSION_NOTICES = [];\n", encoding="utf-8")
            (tmp_path / "notice-state.json").write_text('{"knownUrls":[],"sourceHealth":{}}\n', encoding="utf-8")
            orig_cwd = Path.cwd()
            try:
                os.chdir(tmp)
                with mock.patch.object(NOTICE_MODULE, "fetch", side_effect=requests.exceptions.ConnectionError("down")):
                    with self.assertRaises(SystemExit):
                        NOTICE_MODULE.main([])
            finally:
                os.chdir(orig_cwd)

    def test_build_sources_covers_public_private_and_oic_registry_institutions(self):
        registry_data = {
            "universities": [
                {"slug": "du", "name": "DU", "institutionType": "Public", "monitoringEnabled": True, "conductsAdmissionTest": True, "noticeBoardUrls": ["https://du.edu.bd/notices"]},
                {"slug": "brac", "name": "BRAC University", "institutionType": "Private", "monitoringEnabled": True, "conductsAdmissionTest": True, "noticeBoardUrls": ["https://bracu.ac.bd/notices"]},
                {"slug": "iut", "name": "IUT", "institutionType": "Public / OIC", "monitoringEnabled": True, "conductsAdmissionTest": True, "noticeBoardUrls": ["https://iut.edu.bd/notices"]},
            ]
        }
        sources = NOTICE_MODULE.build_sources([], registry_data=registry_data)
        types = {s["institutionType"] for s in sources}
        self.assertIn("Public", types)
        self.assertIn("Private", types)
        self.assertIn("Public / OIC", types)

    def test_source_is_healthy_when_reachable_even_without_a_current_notice(self):
        flags = NOTICE_MODULE.source_health_flags(2, 0, [])
        self.assertTrue(flags["healthy"])
        self.assertFalse(flags["hasNotices"])
        self.assertFalse(NOTICE_MODULE.source_health_flags(0, 0, [])["healthy"])

    def test_court_status_requires_corroboration_and_separates_timestamps(self):
        initial_status = {
            "courtAdmissionSuspension": {
                "active": False,
                "effectiveFrom": "2026-11-18",
                "through": "2026-12-31",
                "appliesTo": "public-universities-and-medical",
                "label": "High Court suspension stayed by Appellate Division — admission tests may proceed",
                "shortLabel": "Admission tests may proceed — Supreme Court stay",
                "source": "BSS / The Daily Star",
                "sourceUrl": "https://example.com/original",
                "appealStatus": "Appellate Division stay issued on 23 November 2026",
                "lastVerified": "2026-11-24T08:16:00+06:00",
                "lastChecked": "2026-11-24T08:16:00+06:00",
                "lastStatusChange": "2026-11-24T08:16:00+06:00",
                "verificationStatus": "verified",
            }
        }
        single_source_news = ([
            {
                "title": "Supreme Court hears DU admission appeal; order remains suspended",
                "description": "Appeal dismissed and stay rejected for public university admission test.",
                "source": "The Daily Star",
                "link": "https://example.com/single",
                "published": datetime.now(timezone.utc),
            }
        ], 1)

        with tempfile.TemporaryDirectory() as tmp:
            status_path = Path(tmp) / "system-status.js"
            status_path.write_text(
                "window.ADMISSION_SYSTEM_STATUS = " + json.dumps(initial_status) + ";\n",
                encoding="utf-8",
            )
            orig_cwd = Path.cwd()
            try:
                os.chdir(tmp)
                with mock.patch.object(MODULE, "_court_news_items", return_value=single_source_news):
                    MODULE.update_court_status()
                updated = MODULE._load_system_status(status_path.read_text(encoding="utf-8"))
                court = updated["courtAdmissionSuspension"]
                self.assertFalse(court["active"])
                self.assertEqual(court["appliesTo"], "public-universities-and-medical")
                self.assertEqual(court["verificationStatus"], "unverified-single-source")
                self.assertEqual(court["lastStatusChange"], "2026-11-24T08:16:00+06:00")
                self.assertNotEqual(court["lastChecked"], "2026-11-24T08:16:00+06:00")
            finally:
                os.chdir(orig_cwd)

    def test_court_mode_fails_when_all_feeds_unreachable(self):
        with mock.patch.object(MODULE, "_court_news_items", return_value=([], 0)):
            with self.assertRaises(SystemExit):
                MODULE.main(["--mode", "court"])

    def test_robots_sitemaps_short_circuits_when_host_times_out(self):
        with mock.patch.object(NOTICE_MODULE, "fetch", side_effect=requests.exceptions.Timeout("slow")):
            sitemaps = NOTICE_MODULE.robots_sitemaps("https://slow-university.ac.bd/")
        self.assertEqual(sitemaps, [])

    def test_source_text_stops_fetching_linked_pages_when_deadline_expired(self):
        expired_deadline = MODULE.time.monotonic() - 1.0
        with mock.patch.object(
            MODULE,
            "fetch",
            return_value=("Main admission text", "https://example.edu/", ["https://example.edu/a.pdf"], ["https://example.edu/req"]),
        ) as mocked_fetch:
            texts = MODULE.source_text("https://example.edu/", deadline=expired_deadline)
        self.assertEqual(len(texts), 1)
        self.assertEqual(mocked_fetch.call_count, 1)

    def test_workflows_share_serialized_writer_group_and_keep_crons_enabled(self):
        wf_dir = Path(__file__).resolve().parents[1] / "workflows"
        date_wf = (wf_dir / "admission-date-check.yml").read_text(encoding="utf-8")
        notice_wf = (wf_dir / "notice-check.yml").read_text(encoding="utf-8")
        shared_group = "group: admission-tracker-main-writes"
        self.assertIn(shared_group, date_wf)
        self.assertIn(shared_group, notice_wf)
        self.assertIn("cancel-in-progress: false", date_wf)
        self.assertIn("cancel-in-progress: false", notice_wf)
        self.assertIn("ref: main", date_wf)
        self.assertIn("ref: main", notice_wf)
        # Daily 07:00 Asia/Dhaka (01:00 UTC) schedule without competing hourly circular scraper
        self.assertIn('cron: "0 1 * * *"', date_wf)
        self.assertNotIn("cron:", notice_wf)




class NoticeMonitorSourceTests(unittest.TestCase):
    def test_notice_monitor_uses_active_test_taking_registry_sources(self):
        registry = {
            "universities": [
                {
                    "slug": "alpha",
                    "name": "Alpha University",
                    "institutionType": "Public",
                    "monitoringEnabled": True,
                    "conductsAdmissionTest": True,
                    "noticeBoardUrls": [
                        "https://alpha.edu.bd/notices/",
                        "https://alpha.edu.bd/admission/",
                    ],
                    "allowedDomains": ["alpha.edu.bd"],
                },
                {
                    "slug": "excluded",
                    "name": "Excluded Institution",
                    "institutionType": "Public",
                    "monitoringEnabled": False,
                    "conductsAdmissionTest": False,
                    "noticeBoardUrls": ["https://excluded.edu.bd/notices/"],
                },
                {
                    "slug": "no-test",
                    "name": "No-Test Institution",
                    "institutionType": "Public",
                    "monitoringEnabled": True,
                    "conductsAdmissionTest": False,
                    "noticeBoardUrls": ["https://no-test.edu.bd/notices/"],
                },
            ]
        }
        sources = NOTICE_MODULE.build_sources([], registry_data=registry)
        self.assertEqual(len(sources), 1)
        self.assertEqual(sources[0]["university"], "Alpha University")
        self.assertEqual(sources[0]["seed"], "https://alpha.edu.bd/notices")
        self.assertEqual(sources[0]["fallbackSeeds"], ["https://alpha.edu.bd/admission"])
        self.assertEqual(sources[0]["slug"], "alpha")

    def test_notice_monitor_retries_403_with_browser_user_agent(self):
        resp_403 = mock.Mock(status_code=403, url="https://example.edu/notices", headers={}, encoding="utf-8", text="Forbidden")
        resp_200 = mock.Mock(
            status_code=200,
            url="https://example.edu/notices",
            headers={},
            encoding="utf-8",
            text="OK",
        )
        resp_200.raise_for_status = mock.Mock()

        with mock.patch.object(NOTICE_MODULE.session, "get", side_effect=[resp_403, resp_200]) as mocked_get, mock.patch.object(
            NOTICE_MODULE.time, "sleep"
        ):
            out = NOTICE_MODULE.fetch("https://example.edu/notices")

        self.assertIs(out, resp_200)
        self.assertEqual(mocked_get.call_count, 2)
        first_ua = mocked_get.call_args_list[0].kwargs["headers"]["User-Agent"]
        second_ua = mocked_get.call_args_list[1].kwargs["headers"]["User-Agent"]
        self.assertEqual(first_ua, NOTICE_MODULE.HEADERS["User-Agent"])
        self.assertIn("Mozilla/5.0", second_ua)

    def test_notice_monitor_falls_back_to_data_rows_without_registry(self):
        rows = [{
            "admissionType": "Public",
            "officialUrl": "https://foo.edu.bd/notice",
            "universityName": "Foo University",
        }]
        sources = NOTICE_MODULE.build_sources(rows, registry_data={"universities": []})
        self.assertEqual(len(sources), 1)
        self.assertEqual(sources[0]["university"], "Foo University")

if __name__ == "__main__":
    unittest.main()
