"""Lightweight, CPU-only document parsing into Markdown.

PDF files go through LiteParse (OCR disabled by default), Office files
(.docx / .pptx / .xlsx) go through MarkItDown. Text-like files are read
directly. Nothing here calls an LLM.

The parser returns ``[(page_number, markdown)]`` so the chunker can preserve
page numbers. Office files do not have reliable page numbers, so their pages
are reported as ``None``.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Protocol

logger = logging.getLogger(__name__)


class DocumentParseError(Exception):
    """A file could not be parsed (corrupt, unsupported, empty...)."""


class NeedsOCRError(DocumentParseError):
    """A PDF has no usable text layer and needs OCR before ingestion."""

    def __init__(self, message: str, *, pages: int = 0, text_pages: int = 0) -> None:
        super().__init__(message)
        self.pages = pages
        self.text_pages = text_pages


# A PDF page is considered "empty" when it has fewer characters than this.
EMPTY_PAGE_MIN_CHARS = 20
# Fractions of empty pages that trigger ``needs_ocr`` for a PDF.
EMPTY_PAGE_RATIO_THRESHOLD = 0.5
# Absolute floor: a PDF with no text page at all always needs OCR.
TEXT_LIKE_EXTENSIONS = frozenset(
    {".txt", ".md", ".markdown", ".rst", ".log", ".csv"})
OFFICE_EXTENSIONS = frozenset({".docx", ".pptx", ".xlsx"})


class _PdfParser(Protocol):
    def parse(self, path: str) -> Any: ...


_pdf_parser: _PdfParser | None = None
_office_parser: Any = None
_parser_lock = threading.Lock()


def _get_pdf_parser() -> _PdfParser:
    global _pdf_parser
    if _pdf_parser is None:
        with _parser_lock:
            if _pdf_parser is None:
                from liteparse import LiteParse

                _pdf_parser = LiteParse(
                    output_format="markdown", ocr_enabled=False, quiet=True)
    return _pdf_parser


def _get_office_parser() -> Any:
    global _office_parser
    if _office_parser is None:
        with _parser_lock:
            if _office_parser is None:
                from markitdown import MarkItDown

                _office_parser = MarkItDown()
    return _office_parser


def _page_number(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _parse_pdf(path: Path) -> list[tuple[int | None, str]]:
    parser = _get_pdf_parser()
    try:
        result = parser.parse(str(path))
    except Exception as exc:  # noqa: BLE001 - parser library errors are opaque
        raise DocumentParseError(f"could not parse PDF: {exc}") from exc

    raw_pages: Sequence[Any] = getattr(result, "pages", None) or []
    pages: list[tuple[int | None, str]] = []
    for index, page in enumerate(raw_pages):
        markdown = getattr(page, "markdown", None)
        if markdown is None:
            markdown = getattr(page, "text", "") or ""
        number = _page_number(getattr(page, "page_num", None))
        pages.append(
            (number if number is not None else index + 1, str(markdown)))

    if not pages:
        raise NeedsOCRError("PDF has no pages", pages=0, text_pages=0)

    text_pages = sum(1 for _, text in pages if len(
        text.strip()) >= EMPTY_PAGE_MIN_CHARS)
    if text_pages == 0:
        raise NeedsOCRError(
            "PDF has no extractable text layer; OCR is required",
            pages=len(pages),
            text_pages=0,
        )
    empty_ratio = 1.0 - (text_pages / len(pages))
    if len(pages) > 1 and empty_ratio >= EMPTY_PAGE_RATIO_THRESHOLD:
        raise NeedsOCRError(
            f"PDF has {text_pages}/{len(pages)} text pages; OCR is required",
            pages=len(pages),
            text_pages=text_pages,
        )
    return pages


def _parse_office(path: Path) -> list[tuple[int | None, str]]:
    parser = _get_office_parser()
    try:
        result = parser.convert(str(path))
    except Exception as exc:  # noqa: BLE001 - parser library errors are opaque
        raise DocumentParseError(
            f"could not parse {path.suffix or 'file'}: {exc}") from exc
    text = getattr(result, "text_content", None)
    if text is None:
        text = getattr(result, "markdown", "") or ""
    return [(None, str(text))]


def _parse_text(path: Path) -> list[tuple[int | None, str]]:
    try:
        return [(None, path.read_text(encoding="utf-8"))]
    except UnicodeDecodeError:
        try:
            return [(None, path.read_text(encoding="utf-8", errors="replace"))]
        except OSError as exc:
            raise DocumentParseError(f"could not read file: {exc}") from exc
    except OSError as exc:
        raise DocumentParseError(f"could not read file: {exc}") from exc


def _parse_json(path: Path) -> list[tuple[int | None, str]]:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise DocumentParseError(f"could not parse JSON: {exc}") from exc
    return [(None, json.dumps(payload, ensure_ascii=False))]


def parse_document(path: str | Path) -> list[tuple[int | None, str]]:
    """Parse a supported file into ``[(page_number, markdown)]``.

    Raises ``NeedsOCRError`` when a PDF looks scanned, and ``DocumentParseError``
    for every other parse failure.
    """
    file_path = Path(path)
    if not file_path.exists():
        raise DocumentParseError(f"file not found: {file_path}")
    suffix = file_path.suffix.lower()

    if suffix == ".pdf":
        return _parse_pdf(file_path)
    if suffix in OFFICE_EXTENSIONS:
        return _parse_office(file_path)
    if suffix in TEXT_LIKE_EXTENSIONS:
        return _parse_text(file_path)
    if suffix == ".json":
        return _parse_json(file_path)
    raise DocumentParseError(
        f"unsupported document type: {suffix or file_path.name}")


_BLANK_MARKDOWN = re.compile(r"[\s>*\-_`#|]+")


def markdown_is_blank(markdown: str) -> bool:
    """True when the parsed markdown has no real content (only whitespace/markup)."""
    return not _BLANK_MARKDOWN.sub("", markdown or "")


__all__ = [
    "DocumentParseError",
    "NeedsOCRError",
    "markdown_is_blank",
    "parse_document",
]
