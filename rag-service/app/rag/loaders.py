"""File loaders used by the retrieval and ingest stages."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pypdf import PdfReader

SUPPORTED_EXTENSIONS = frozenset(
    {
        ".txt",
        ".md",
        ".markdown",
        ".rst",
        ".log",
        ".json",
        ".csv",
        ".pdf",
        ".docx",
        ".xlsx",
        ".pptx",
    }
)


def _load_docx_pages(file_path: Path) -> list[tuple[int | None, str]]:
    """Extract paragraphs and tables from a .docx file."""
    from docx import Document as DocxDocument

    document = DocxDocument(str(file_path))
    blocks: list[str] = [paragraph.text for paragraph in document.paragraphs if paragraph.text.strip()]
    for table in document.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells]
            if any(cells):
                blocks.append(" | ".join(cells))
    return [(None, "\n".join(blocks))]


def _load_xlsx_pages(file_path: Path) -> list[tuple[int | None, str]]:
    """Extract one page per worksheet, rows joined with tabs."""
    from openpyxl import load_workbook

    workbook = load_workbook(filename=str(file_path), read_only=True, data_only=True)
    pages: list[tuple[int | None, str]] = []
    try:
        for index, sheet in enumerate(workbook.worksheets):
            rows = []
            for row in sheet.iter_rows(values_only=True):
                cells = ["" if value is None else str(value) for value in row]
                if any(cell.strip() for cell in cells):
                    rows.append("\t".join(cells))
            pages.append((index + 1, f"# {sheet.title}\n" + "\n".join(rows)))
    finally:
        workbook.close()
    return pages


def _load_pptx_pages(file_path: Path) -> list[tuple[int | None, str]]:
    """Extract one page per slide, including table cells."""
    from pptx import Presentation

    presentation = Presentation(str(file_path))
    pages: list[tuple[int | None, str]] = []
    for index, slide in enumerate(presentation.slides):
        blocks: list[str] = []
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False) and shape.text_frame is not None:
                text = shape.text_frame.text.strip()
                if text:
                    blocks.append(text)
            if getattr(shape, "has_table", False) and shape.has_table:
                for row in shape.table.rows:
                    cells = [cell.text.strip() for cell in row.cells]
                    if any(cells):
                        blocks.append(" | ".join(cells))
        pages.append((index + 1, "\n".join(blocks)))
    return pages


def load_document_pages(path: str | Path) -> list[tuple[int | None, str]]:
    """Load text from a supported file while preserving PDF page numbers."""
    file_path = Path(path)
    if not file_path.exists():
        raise FileNotFoundError(f"File not found: {path}")

    suffix = file_path.suffix.lower()
    if suffix == ".pdf":
        reader = PdfReader(str(file_path))
        if reader.is_encrypted:
            raise ValueError("encrypted PDF files are not supported")
        return [(index + 1, page.extract_text() or "") for index, page in enumerate(reader.pages)]

    if suffix in {".txt", ".md", ".markdown", ".rst", ".log", ".csv"}:
        return [(None, file_path.read_text(encoding="utf-8"))]

    if suffix == ".docx":
        return _load_docx_pages(file_path)

    if suffix == ".xlsx":
        return _load_xlsx_pages(file_path)

    if suffix == ".pptx":
        return _load_pptx_pages(file_path)

    if suffix == ".json":
        with file_path.open("r", encoding="utf-8") as handle:
            payload = json.load(handle)
        return [(None, json.dumps(payload, ensure_ascii=False))]

    raise ValueError(f"Unsupported document type: {suffix or file_path.name}")


def load_document_text(path: str | Path) -> str:
    """Read a text-like file and return normalized content."""
    return "\n\n".join(text for _, text in load_document_pages(path))


def load_document_metadata(path: str | Path) -> dict[str, Any]:
    file_path = Path(path)
    return {
        "source_path": str(file_path),
        "filename": file_path.name,
        "suffix": file_path.suffix.lower(),
        "size_bytes": file_path.stat().st_size,
    }


def normalize_page_text(pages: Sequence[tuple[int | None, str]]) -> list[tuple[int | None, str]]:
    """Drop pages with no extractable text without changing remaining page numbers."""
    return [(page_number, text.strip()) for page_number, text in pages if text.strip()]
