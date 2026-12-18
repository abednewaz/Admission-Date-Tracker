import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from circular_pipeline.gemini_reviewer import (
    GeminiModelCheck,
    GeminiQuotaBreaker,
    call_gemini_generate,
)


class GeminiTransportRetryTests(unittest.TestCase):
    def make_breaker(self):
        breaker = GeminiQuotaBreaker(
            max_reviews=3,
            max_calls=2,
            min_interval_sec=0,
            sleep_fn=lambda _seconds: None,
            clock_fn=lambda: 1.0,
        )
        breaker.model_check = GeminiModelCheck(
            verified=True,
            model_id="gemini-4-hydrogen",
            status="verified",
        )
        breaker.verified_model = "gemini-4-hydrogen"
        return breaker

    def test_retries_one_transient_timeout_and_succeeds(self):
        calls = []

        def fake_http(_url, **_kwargs):
            calls.append(1)
            if len(calls) == 1:
                raise TimeoutError("read timed out")
            return 200, {}, {
                "candidates": [{
                    "content": {"parts": [{"text": "verified response"}]}
                }]
            }

        breaker = self.make_breaker()
        result, error = call_gemini_generate(
            parts=[{"text": "review this circular"}],
            api_key="test-key",
            breaker=breaker,
            http_json_fn=fake_http,
        )

        self.assertEqual(result, "verified response")
        self.assertIsNone(error)
        self.assertEqual(len(calls), 2)
        self.assertEqual(breaker.transient_retries, 1)
        self.assertFalse(breaker.quota_exhausted)

    def test_does_not_retry_non_transient_transport_error(self):
        calls = []

        def fake_http(_url, **_kwargs):
            calls.append(1)
            raise ValueError("invalid request")

        breaker = self.make_breaker()
        result, error = call_gemini_generate(
            parts=[{"text": "review this circular"}],
            api_key="test-key",
            breaker=breaker,
            http_json_fn=fake_http,
        )

        self.assertIsNone(result)
        self.assertIn("Gemini transport error", error)
        self.assertEqual(len(calls), 1)
        self.assertEqual(breaker.transient_retries, 0)

    def test_quota_response_trips_breaker_without_retry(self):
        calls = []

        def fake_http(_url, **_kwargs):
            calls.append(1)
            return 429, {}, {
                "error": {"message": "You have exceeded your current quota"}
            }

        breaker = self.make_breaker()
        result, error = call_gemini_generate(
            parts=[{"text": "review this circular"}],
            api_key="test-key",
            breaker=breaker,
            http_json_fn=fake_http,
        )

        self.assertIsNone(result)
        self.assertIsNotNone(error)
        self.assertEqual(len(calls), 1)
        self.assertTrue(breaker.quota_exhausted)


if __name__ == "__main__":
    unittest.main()
