"""File loaders used by the retrieval and ingest stages."""

from __future__ import annotations

import json
import logging
import threading
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from pypdf import PdfReader

logger = logging.getLogger(__name__)

IMAGE_EXTENSIONS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff"})
AUDIO_EXTENSIONS = frozenset({".mp3", ".wav", ".m4a", ".ogg", ".flac", ".webm"})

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
        *IMAGE_EXTENSIONS,
        *AUDIO_EXTENSIONS,
    }
)

_ocr_engine: Any = None
_ocr_lock = threading.Lock()
_whisper_models: dict[str, Any] = {}
_whisper_lock = threading.Lock()


def _get_ocr_engine() -> Any:
    """Lazy-load RapidOCR once per process (models are bundled in the wheel)."""
    global _ocr_engine
    if _ocr_engine is not None:
        return _ocr_engine
    with _ocr_lock:
        if _ocr_engine is None:
            try:
                from rapidocr_onnxruntime import RapidOCR
            except ImportError as exc:  # pragma: no cover - optional dependency
                raise RuntimeError(
                    "OCR engine is not installed (pip install rapidocr-onnxruntime)"
                ) from exc
            _ocr_engine = RapidOCR()
    return _ocr_engine


def _ocr_image_array(image: Any) -> str:
    """Run OCR on a PIL image and join detected text lines."""
    import numpy as np

    engine = _get_ocr_engine()
    result, _ = engine(np.array(image.convert("RGB")))
    if not result:
        return ""
    lines = [str(item[1]).strip() for item in result if len(item) > 1 and str(item[1]).strip()]
    return "\n".join(lines)


def _load_image_pages(file_path: Path) -> list[tuple[int | None, str]]:
    from PIL import Image

    with Image.open(file_path) as image:
        text = _ocr_image_array(image)
    if not text.strip():
        raise ValueError("image contains no OCR-readable text")
    return [(1, text)]


def _load_audio_pages(file_path: Path) -> list[tuple[int | None, str]]:
    """Transcribe an audio file locally with faster-whisper."""
    from config.settings import get_settings

    settings = get_settings().transcription
    if not settings.enabled:
        raise ValueError("audio transcription is disabled (transcription.enabled=false)")
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:  # pragma: no cover - optional dependency
        raise RuntimeError(
            "Audio transcription is not installed (pip install faster-whisper)"
        ) from exc

    cache_key = f"{settings.model}|{settings.device}|{settings.compute_type}"
    with _whisper_lock:
        model = _whisper_models.get(cache_key)
        if model is None:
            model = WhisperModel(
                settings.model,
                device=settings.device,
                compute_type=settings.compute_type,
            )
            _whisper_models[cache_key] = model

    segments, _info = model.transcribe(str(file_path), language=settings.language or None)
    text = " ".join(segment.text.strip() for segment in segments if segment.text.strip())
    if not text.strip():
        raise ValueError("audio contains no recognizable speech")
    return [(None, text)]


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


def _ocr_pdf_pages(file_path: Path, expected_pages: int) -> list[tuple[int | None, str]]:
    """Rasterize each PDF page and OCR it (used for scanned PDFs)."""
    try:
        import pymupdf
        from PIL import Image
    except ImportError as exc:  # pragma: no cover - optional dependency
        raise RuntimeError(
            "Scanned PDF OCR requires pymupdf and Pillow (pip install pymupdf)"
        ) from exc

    import io

    pages: list[tuple[int | None, str]] = []
    with pymupdf.open(str(file_path)) as document:
        for index in range(min(len(document), expected_pages)):
            page = document.load_page(index)
            pixmap = page.get_pixmap(dpi=200)
            image = Image.open(io.BytesIO(pixmap.tobytes("png")))
            pages.append((index + 1, _ocr_image_array(image)))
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
        pages: list[tuple[int | None, str]] = [
            (index + 1, page.extract_text() or "") for index, page in enumerate(reader.pages)
        ]
        # Scanned PDFs (pages with no embedded text) fall back to OCR via
        # page rasterization with PyMuPDF.
        if pages and all(len(text.strip()) < 20 for _, text in pages):
            return _ocr_pdf_pages(file_path, len(reader.pages))
        return pages

    if suffix in IMAGE_EXTENSIONS:
        return _load_image_pages(file_path)

    if suffix in AUDIO_EXTENSIONS:
        return _load_audio_pages(file_path)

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
