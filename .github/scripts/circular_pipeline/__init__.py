"""Autonomous admission circular monitoring, OCR extraction, validation, and publishing pipeline."""

from .registry import (
    REGISTRY_FILE,
    STATUS_FILE,
    STATE_FILE,
    ensure_registry,
    load_registry,
    save_registry,
    slugify_university,
    classify_admission_test_eligibility,
)
from .discovery import discover_and_verify_universities

__all__ = [
    "REGISTRY_FILE",
    "STATUS_FILE",
    "STATE_FILE",
    "ensure_registry",
    "load_registry",
    "save_registry",
    "slugify_university",
    "classify_admission_test_eligibility",
    "discover_and_verify_universities",
]
