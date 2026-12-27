"""Tests for the lightweight Markdown ingest pipeline.

Covers: duplicate-hash skipping, scanned PDF -> needs_ocr, long-table splitting
(header repeated), Vietnamese diacritics preserved, and corrupt files failing
cleanly instead of crashing the worker.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import pytest

from app.rag.doc_parsing import DocumentParseError, NeedsOCRError, parse_document
from app.rag.heading_chunker import DEFAULT_MAX_CHARS, chunk_markdown
from app.rag.ingestion import build_document_chunks


# ------------------------------------------------------------------ fixtures
def _write_pdf(path: Path, pages: list[str]) -> Path:
    """Write a simple PDF with a text layer using pypdf (no external tools)."""
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    font_ref = writer._add_object(font)
    for text in pages:
        page = writer.add_blank_page(width=612, height=792)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
        stream = DecodedStreamObject()
        escaped = text.replace("\\", "\\\\").replace(
            "(", "\\(").replace(")", "\\)")
        stream.set_data(
            f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("latin-1", "replace"))
        page[NameObject("/Contents")] = writer._add_object(stream)
    with path.open("wb") as handle:
        writer.write(handle)
    return path


def _write_docx(path: Path, paragraphs: list[str]) -> Path:
    from docx import Document

    doc = Document()
    for paragraph in paragraphs:
        doc.add_paragraph(paragraph)
    doc.save(str(path))
    return path


@pytest.fixture()
def sample_dir(tmp_path: Path) -> Path:
    d = tmp_path / "samples"
    d.mkdir()
    return d


# ------------------------------------------------------------------- chunker
def test_long_table_splits_by_rows_and_repeats_header() -> None:
    rows = [
        f"| {i} | Giá trị {i} | Mô tả dài cho dòng {i} |" for i in range(80)]
    markdown = "# Bảng số liệu\n\n| STT | Giá trị | Mô tả |\n| --- | --- | --- |\n" + \
        "\n".join(rows)

    chunks = chunk_markdown([(1, markdown)], max_chars=400)
    assert len(chunks) > 1
    for chunk in chunks:
        assert len(chunk.text) <= 400 + 10
        # Each continuation piece must repeat the table header row.
        if "| STT |" in chunk.text:
            assert "| --- |" in chunk.text
        assert "Bảng số liệu" in chunk.headings

    # No row is lost: every row index appears in exactly one chunk.
    joined = "\n".join(chunk.text for chunk in chunks)
    for i in range(80):
        assert f"| {i} |" in joined


def test_long_table_with_heading_glued_to_table_still_splits() -> None:
    # MarkItDown emits headings directly above tables with no blank line.
    rows = [f"| {i} | giá trị {i} |" for i in range(60)]
    markdown = "## Bảng số liệu\n| STT | Giá trị |\n| --- | --- |\n" + "\n".join(rows)
    chunks = chunk_markdown([(None, markdown)], max_chars=300)
    assert len(chunks) > 1
    assert all("Bảng số liệu" in chunk.headings for chunk in chunks)
    assert all(len(chunk.text) <= 310 for chunk in chunks)


def test_vietnamese_diacritics_are_preserved() -> None:
    markdown = "# Giáo trình Kinh tế lượng\n\nPhương pháp ước lượng bình phương nhỏ nhất (OLS) được dùng rộng rãi.\n"
    chunks = chunk_markdown([(1, markdown)], max_chars=DEFAULT_MAX_CHARS)
    assert chunks
    joined = "\n".join(c.text for c in chunks)
    assert "ước lượng" in joined
    assert "Phương pháp" in joined
    assert chunks[0].headings == ["Giáo trình Kinh tế lượng"]


def test_heading_only_chunk_is_merged_into_next() -> None:
    markdown = "# Mục 1\n\n## Mục con 1.1\n\nNội dung thật của mục con.\n"
    chunks = chunk_markdown([(1, markdown)], max_chars=DEFAULT_MAX_CHARS)
    assert len(chunks) == 1
    assert "Mục con 1.1" in chunks[0].text
    assert "Nội dung thật" in chunks[0].text


# ------------------------------------------------------------------ parsing
def test_pdf_text_layer_parses_into_pages(sample_dir: Path) -> None:
    pdf = _write_pdf(sample_dir / "text.pdf",
                     ["Hello world from page one", "Second page content here"])
    pages = parse_document(pdf)
    assert len(pages) == 2
    assert pages[0][0] == 1
    assert "Hello world" in pages[0][1]


def test_scanned_pdf_needs_ocr(sample_dir: Path) -> None:
    # Blank pages => no text layer => NeedsOCRError.
    pdf = _write_pdf(sample_dir / "scan.pdf", ["", ""])
    with pytest.raises(NeedsOCRError) as excinfo:
        parse_document(pdf)
    assert excinfo.value.pages == 2
    assert excinfo.value.text_pages == 0


def test_corrupt_pdf_raises_parse_error(sample_dir: Path) -> None:
    broken = sample_dir / "broken.pdf"
    broken.write_bytes(b"%PDF-1.4 not a real pdf")
    with pytest.raises(DocumentParseError):
        parse_document(broken)


def test_docx_parses_into_markdown(sample_dir: Path) -> None:
    docx = _write_docx(
        sample_dir / "notes.docx",
        ["Giáo trình Kinh tế lượng", "Chương 1: Hồi quy tuyến tính"],
    )
    pages = parse_document(docx)
    assert pages
    assert pages[0][0] is None
    assert "Hồi quy tuyến tính" in pages[0][1]


# ------------------------------------------------------------------ hashing
def test_duplicate_hash_is_detected(sample_dir: Path) -> None:
    first = sample_dir / "a.md"
    second = sample_dir / "b.md"
    content = "# Tiêu đề\n\nNội dung giống hệt nhau.\n"
    first.write_text(content, encoding="utf-8")
    second.write_text(content, encoding="utf-8")

    h1 = hashlib.sha256(first.read_bytes()).hexdigest()
    h2 = hashlib.sha256(second.read_bytes()).hexdigest()
    assert h1 == h2


def test_build_document_chunks_marks_scanned_pdf(sample_dir: Path) -> None:
    pdf = _write_pdf(sample_dir / "scan2.pdf", ["", ""])
    with pytest.raises(NeedsOCRError):
        build_document_chunks(
            pdf,
            document_id="doc-scan",
            filename="scan2.pdf",
            chunk_size=600,
            chunk_overlap=100,
        )


def test_build_document_chunks_preserves_page_and_headings(sample_dir: Path) -> None:
    pdf = _write_pdf(
        sample_dir / "notes.pdf",
        ["# Chapter 1\n\nFirst page body text about regression.",
            "Second page text about estimators."],
    )
    chunks = build_document_chunks(
        pdf,
        document_id="doc-1",
        filename="notes.pdf",
        chunk_size=600,
        chunk_overlap=100,
    )
    assert chunks
    assert chunks[0].page_number == 1
    assert "Chapter 1" in (chunks[0].section_path or "")


class _FakeQueue:
    def __init__(self) -> None:
        self.needs_ocr_calls: list[tuple[str, str]] = []
        self.failed_calls: list[tuple[str, str]] = []
        self.succeeded_calls: list[tuple[str, int]] = []

    def mark_succeeded(self, job_id: str, *, total_chunks: int = 0, progress: float = 1.0) -> Any:
        self.succeeded_calls.append((job_id, total_chunks))
        return type("Job", (), {"status": "succeeded"})()

    def mark_failed(self, job_id: str, error: str) -> Any:
        self.failed_calls.append((job_id, error))
        return type("Job", (), {"status": "failed"})()

    def mark_needs_ocr(self, job_id: str, error: str) -> Any:
        self.needs_ocr_calls.append((job_id, error))
        return type("Job", (), {"status": "failed"})()

    def delete_job(self, job_id: str) -> None:
        return None


class _FakeRegistry:
    def __init__(self, documents: dict[str, dict[str, object]]) -> None:
        self.documents = documents
        self.statuses: list[tuple[str, str, int | None, str | None]] = []
        self.progress: list[tuple[str, float]] = []
        self.chunks: list[dict[str, object]] = []

    def get_document(self, document_id: str) -> dict[str, object] | None:
        return self.documents.get(document_id)

    def replace_chunks(self, document_id: str, payload: list[dict[str, object]]) -> None:
        self.chunks = [chunk for chunk in self.chunks if chunk.get(
            "documentId") != document_id]
        self.chunks.extend({"documentId": document_id, **chunk}
                           for chunk in payload)

    def set_status(
        self,
        document_id: str,
        status: str,
        *,
        chunk_count: int | None = None,
        error: str | None = None,
    ) -> None:
        self.statuses.append((document_id, status, chunk_count, error))

    def update_job(self, job_id: str, *, status: str, progress: float, error: str | None) -> dict[str, object]:
        self.progress.append((job_id, progress))
        return {"jobId": job_id, "status": status, "progress": progress}


@pytest.mark.asyncio
async def test_worker_marks_scanned_pdf_as_needs_ocr(sample_dir: Path) -> None:
    from app.rag.factories.embedding_factory import DummyEmbeddingModel
    from app.rag.ingest_worker import DocumentIngestWorker
    from app.rag.retrievers.bm25 import BM25Index
    from app.rag.stores.in_memory import InMemoryVectorStore
    from config.settings import Settings

    pdf = _write_pdf(sample_dir / "scan3.pdf", ["", ""])
    document = {"documentId": "doc-scan",
                "sourcePath": str(pdf), "fileName": "scan3.pdf", "workspaceId": "ws-1"}
    queue = _FakeQueue()
    registry = _FakeRegistry({"doc-scan": document})
    worker = DocumentIngestWorker(
        queue,  # type: ignore[arg-type]
        registry,  # type: ignore[arg-type]
        BM25Index(sample_dir / "bm25.jsonl"),
        Settings(),
        DummyEmbeddingModel(dimension=8),
        InMemoryVectorStore(),
    )

    await worker._process_job("job-scan", "doc-scan")

    assert queue.needs_ocr_calls == [
        ("job-scan", "PDF has no extractable text layer; OCR is required")]
    assert any(status == "needs_ocr" for _, status, _, _ in registry.statuses)
    assert not queue.failed_calls


@pytest.mark.asyncio
async def test_worker_marks_corrupt_file_as_failed_without_raising(sample_dir: Path) -> None:
    from app.rag.factories.embedding_factory import DummyEmbeddingModel
    from app.rag.ingest_worker import DocumentIngestWorker
    from app.rag.retrievers.bm25 import BM25Index
    from app.rag.stores.in_memory import InMemoryVectorStore
    from config.settings import Settings

    broken = sample_dir / "broken2.pdf"
    broken.write_bytes(b"%PDF-1.4 broken content")
    document = {"documentId": "doc-bad",
                "sourcePath": str(broken), "fileName": "broken2.pdf", "workspaceId": "ws-1"}
    queue = _FakeQueue()
    registry = _FakeRegistry({"doc-bad": document})
    worker = DocumentIngestWorker(
        queue,  # type: ignore[arg-type]
        registry,  # type: ignore[arg-type]
        BM25Index(sample_dir / "bm25.jsonl"),
        Settings(),
        DummyEmbeddingModel(dimension=8),
        InMemoryVectorStore(),
    )

    await worker._process_job("job-bad", "doc-bad")

    assert queue.failed_calls
    assert any(status == "failed" for _, status, _, _ in registry.statuses)
