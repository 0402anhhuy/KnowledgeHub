"""Measure parse/chunk/embed timings and chunk counts on real sample files.

Run from rag-service:  .venv/Scripts/python scripts/bench_ingest.py

Generates 6 sample documents (Vietnamese text PDF, scanned PDF, long-table
XLSX, DOCX with diacritics, PPTX, corrupt file) then runs the same parse ->
chunk -> embed path the ingest worker uses, printing timings + chunk counts.
"""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.rag.doc_parsing import DocumentParseError, NeedsOCRError, parse_document  # noqa: E402
from app.rag.factories.embedding_factory import DummyEmbeddingModel  # noqa: E402
from app.rag.hashing import fingerprint_text, make_chunk_id  # noqa: E402
from app.rag.heading_chunker import DEFAULT_MAX_CHARS, chunk_markdown  # noqa: E402
from app.rag.ingest_worker import DocumentIngestWorker  # noqa: E402
from app.rag.retrievers.bm25 import BM25Index  # noqa: E402
from app.rag.stores.in_memory import InMemoryVectorStore  # noqa: E402
from app.rag.types import DocumentChunk  # noqa: E402
from config.settings import Settings  # noqa: E402


# ------------------------------------------------------------------ samples
def make_text_pdf(path: Path) -> None:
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
    pages = [
        "# Chuong 1: Hoi quy tuyen tinh\n\nMo hinh hoi quy tuyen tinh la cong cu co ban trong kinh te luong.",
        "# Chuong 2: Uoc luong OLS\n\nPhuong phap binh phuong nho nhat thuong duoc dung de uoc luong tham so.",
        "# Chuong 3: Kiem dinh gia thuyet\n\nKiem dinh t-test va F-test danh gia y nghia thong ke cua he so.",
    ]
    for text in pages:
        page = writer.add_blank_page(width=612, height=792)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )
        stream = DecodedStreamObject()
        escaped = text.replace("\\", "\\\\").replace(
            "(", "\\(").replace(")", "\\)")
        stream.set_data(
            f"BT /F1 11 Tf 50 740 Td ({escaped}) Tj ET".encode("latin-1", "replace"))
        page[NameObject("/Contents")] = writer._add_object(stream)
    with path.open("wb") as handle:
        writer.write(handle)


def make_scanned_pdf(path: Path) -> None:
    from pypdf import PdfWriter

    writer = PdfWriter()
    for _ in range(3):
        writer.add_blank_page(width=612, height=792)
    with path.open("wb") as handle:
        writer.write(handle)


def make_long_table_xlsx(path: Path) -> None:
    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Bang so lieu"
    sheet.append(["STT", "Ten chi tieu", "Gia tri", "Ghi chu"])
    for index in range(1, 121):
        sheet.append(
            [
                index,
                f"Chi tieu kinh te {index}",
                round(index * 1.35, 2),
                f"Mo ta chi tiet cho dong thu {index} trong bang so lieu dai",
            ]
        )
    workbook.save(str(path))
    workbook.close()


def make_docx_vietnamese(path: Path) -> None:
    from docx import Document

    doc = Document()
    doc.add_heading("Giáo trình Kinh tế lượng", level=1)
    doc.add_paragraph(
        "Phương pháp ước lượng bình phương nhỏ nhất (OLS) được sử dụng rộng rãi "
        "để ước lượng các tham số của mô hình hồi quy tuyến tính trong kinh tế lượng."
    )
    doc.add_heading("Chương 1: Hồi quy tuyến tính đơn", level=2)
    for index in range(1, 25):
        doc.add_paragraph(
            f"Đoạn văn thứ {index}: Biến phụ thuộc được giải thích bởi biến độc lập thông qua "
            f"quan hệ tuyến tính, sai số ngẫu nhiên có phân phối chuẩn với kỳ vọng bằng không."
        )
    doc.save(str(path))


def make_pptx(path: Path) -> None:
    from pptx import Presentation

    presentation = Presentation()
    titles = [
        ("Chương 1: Tổng quan", "Khái niệm cơ bản và mục tiêu môn học"),
        ("Chương 2: Mô hình hồi quy", "Phương trình hồi quy và ý nghĩa các hệ số"),
        ("Chương 3: Kiểm định", "Kiểm định t-test, F-test và khoảng tin cậy"),
    ]
    for title, body in titles:
        slide = presentation.slides.add_slide(presentation.slide_layouts[1])
        slide.shapes.title.text = title
        slide.placeholders[1].text = body
    presentation.save(str(path))


def make_corrupt_pdf(path: Path) -> None:
    path.write_bytes(b"%PDF-1.4 this is not a valid pdf file at all")


# ------------------------------------------------------------------ benchmark
def chunk_from_pages(pages, *, document_id: str, filename: str) -> list[DocumentChunk]:
    parsed = chunk_markdown(pages, max_chars=DEFAULT_MAX_CHARS)
    chunks: list[DocumentChunk] = []
    for parse_chunk in parsed:
        content = parse_chunk.text.strip()
        if not content:
            continue
        index = len(chunks)
        chunks.append(
            DocumentChunk(
                chunk_id=make_chunk_id(document_id, index, content),
                document_id=document_id,
                content=content,
                chunk_index=index,
                page_number=parse_chunk.page,
                section_path=parse_chunk.section_path,
                checksum=fingerprint_text(content),
                metadata={"filename": filename,
                          "headings": list(parse_chunk.headings)},
            )
        )
    return chunks


async def run() -> list[dict[str, object]]:
    settings = Settings()
    workdir = Path(tempfile.mkdtemp(prefix="rag_bench_"))
    samples: list[tuple[str, Path, object]] = []

    text_pdf = workdir / "01_kinh_te_luong_text.pdf"
    make_text_pdf(text_pdf)
    samples.append(("01_kinh_te_luong_text.pdf", text_pdf, "pdf-text"))

    scanned = workdir / "02_scanned.pdf"
    make_scanned_pdf(scanned)
    samples.append(("02_scanned.pdf", scanned, "pdf-scan"))

    table_xlsx = workdir / "03_bang_dai.xlsx"
    make_long_table_xlsx(table_xlsx)
    samples.append(("03_bang_dai.xlsx", table_xlsx, "xlsx-table"))

    docx = workdir / "04_tieng_viet.docx"
    make_docx_vietnamese(docx)
    samples.append(("04_tieng_viet.docx", docx, "docx-vi"))

    pptx = workdir / "05_slide.pptx"
    make_pptx(pptx)
    samples.append(("05_slide.pptx", pptx, "pptx"))

    corrupt = workdir / "06_corrupt.pdf"
    make_corrupt_pdf(corrupt)
    samples.append(("06_corrupt.pdf", corrupt, "corrupt"))

    worker = DocumentIngestWorker(
        None,  # type: ignore[arg-type]
        None,  # type: ignore[arg-type]
        BM25Index(workdir / "bm25.jsonl"),
        settings,
        DummyEmbeddingModel(dimension=settings.embedding.dimension),
        InMemoryVectorStore(),
    )

    results: list[dict[str, object]] = []
    for name, path, kind in samples:
        row: dict[str, object] = {"file": name, "kind": kind}
        started = time.perf_counter()
        try:
            ui_pages = parse_document(path)
            parse_ms = (time.perf_counter() - started) * 1000
            chunk_started = time.perf_counter()
            chunks = chunk_from_pages(
                ui_pages, document_id=name, filename=name)
            chunk_ms = (time.perf_counter() - chunk_started) * 1000
            embed_started = time.perf_counter()
            worker._embed_chunks(chunks)
            embed_ms = (time.perf_counter() - embed_started) * 1000
            row.update(
                {
                    "status": "ok",
                    "pages": len(ui_pages),
                    "parse_ms": round(parse_ms, 1),
                    "chunk_ms": round(chunk_ms, 1),
                    "embed_ms": round(embed_ms, 1),
                    "chunks": len(chunks),
                    "total_ms": round(parse_ms + chunk_ms + embed_ms, 1),
                    "avg_chars": round(
                        sum(len(chunk.content)
                            for chunk in chunks) / max(len(chunks), 1), 1
                    ),
                    "max_chars": max((len(chunk.content) for chunk in chunks), default=0),
                    "with_headings": sum(1 for chunk in chunks if chunk.section_path),
                }
            )
        except NeedsOCRError as exc:
            row.update(
                {
                    "status": "needs_ocr",
                    "pages": exc.pages,
                    "text_pages": exc.text_pages,
                    "parse_ms": round((time.perf_counter() - started) * 1000, 1),
                    "chunks": 0,
                }
            )
        except DocumentParseError as exc:
            row.update(
                {
                    "status": "failed",
                    "error": str(exc)[:120],
                    "parse_ms": round((time.perf_counter() - started) * 1000, 1),
                    "chunks": 0,
                }
            )
        results.append(row)

    print(json.dumps(results, ensure_ascii=False, indent=2))
    return results


if __name__ == "__main__":
    asyncio.run(run())
