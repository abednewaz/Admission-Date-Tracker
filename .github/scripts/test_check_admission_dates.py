import importlib.util
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("check_admission_dates.py")
SPEC = importlib.util.spec_from_file_location("check_admission_dates", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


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

    def test_written_exam_date_is_selected_but_result_date_is_not(self):
        text = (
            "Admission Written Examination (On Campus) Thursday, 10 December 2026 "
            "Undergraduate - 12:00 PM Date of Written Result Monday, 14 December 2026"
        )
        dates = {date: strength for date, strength, _ in MODULE.extract_dates(text)}
        self.assertEqual(dates["2026-12-10"], 3)
        self.assertEqual(dates["2026-12-14"], 1)

        row = {
            "unit": "Undergraduate — Spring 2027",
            "examDate": "2026-11-30",
            "officialUrl": "https://study.aiub.edu/admission",
        }
        selected = MODULE.choose_exam_date(row, [(text, row["officialUrl"])])
        self.assertIsNotNone(selected)
        self.assertEqual(selected[0], "2026-12-10")

    def test_postgraduate_exam_does_not_overwrite_undergraduate_record(self):
        text = "M.Sc. admission test date: 12 December 2026"
        row = {
            "unit": "Undergraduate — Spring 2027",
            "examDate": "2026-11-30",
            "officialUrl": "https://example.edu/admission",
        }
        self.assertIsNone(MODULE.choose_exam_date(row, [(text, row["officialUrl"])]))


if __name__ == "__main__":
    unittest.main()
