"""Provider-independent conversion of supported files into stable chunks.

PDF/Office go through the lightweight Markdown parsers in
:mod:`app.rag.doc_parsing` and are chunked by heading with
:mod:`app.rag.heading_chunker`. Legacy text/audio/image formats keep using the
existing loaders so URL imports, OCR and transcription are not broken.
"""

from __future__ import annotations

from pathlib import Path

from app.rag.doc_parsing import (
    DocumentParseError,
    NeedsOCRError,
    markdown_is_blank,
    parse_document,
)
from app.rag.hashing import fingerprint_text, make_chunk_id
from app.rag.heading_chunker import DEFAULT_MAX_CHARS, chunk_markdown
from app.rag.loaders import load_document_pages, normalize_page_text
from app.rag.splitters import chunk_text, chunk_text_tokens
from app.rag.tokenization import count_tokens
from app.rag.types import DocumentChunk

# Extensions handled by the Markdown-first pipeline (LiteParse / MarkItDown).
MARKDOWN_PIPELINE_EXTENSIONS = frozenset({".pdf", ".docx", ".pptx", ".xlsx"})


def uses_markdown_pipeline(path: str | Path) -> bool:
    return Path(path).suffix.lower() in MARKDOWN_PIPELINE_EXTENSIONS


def _build_legacy_chunks(
    source_path: str | Path,
    *,
    document_id: str,
    filename: str,
    chunk_size: int,
    chunk_overlap: int,
    workspace_id: str | None,
    chunk_unit: str,
    chunk_size_tokens: int,
    chunk_overlap_tokens: int,
    min_chunk_tokens: int,
    index_version: str,
) -> list[DocumentChunk]:
    pages = normalize_page_text(load_document_pages(source_path))
    chunks: list[DocumentChunk] = []
    use_tokens = chunk_unit == "tokens"
    for page_number, text in pages:
        if use_tokens:
            pieces = chunk_text_tokens(
                text,
                chunk_size_tokens=chunk_size_tokens,
                chunk_overlap_tokens=chunk_overlap_tokens,
                min_chunk_tokens=min_chunk_tokens,
            )
            candidates = [(piece.content, piece.section_path)
                          for piece in pieces]
        else:
            candidates = [
                (piece, None)
                for piece in chunk_text(text, chunk_size=chunk_size, chunk_overlap=chunk_overlap)
            ]
        for content, section_path in candidates:
            if not content.strip():
                continue
            chunk_index = len(chunks)
            metadata: dict[str, object] = {
                "filename": filename,
                "index_version": index_version,
                "token_count": count_tokens(content) if use_tokens else None,
            }
            if workspace_id is not None:
                metadata["workspace_id"] = workspace_id
            if section_path:
                metadata["section_path"] = section_path
            chunks.append(
                DocumentChunk(
                    chunk_id=make_chunk_id(document_id, chunk_index, content),
                    document_id=document_id,
                    content=content,
                    chunk_index=chunk_index,
                    page_number=page_number,
                    section_path=section_path,
                    checksum=fingerprint_text(content),
                    metadata=metadata,
                )
            )
    if not chunks:
        raise ValueError("document contains no extractable text")
    return chunks


def build_document_chunks(
    source_path: str | Path,
    *,
    document_id: str,
    filename: str,
    chunk_size: int,
    chunk_overlap: int,
    workspace_id: str | None = None,
    chunk_unit: str = "chars",
    chunk_size_tokens: int = 320,
    chunk_overlap_tokens: int = 48,
    min_chunk_tokens: int = 24,
    index_version: str = "chunk-v3",
    max_chars: int = DEFAULT_MAX_CHARS,
) -> list[DocumentChunk]:
    """Parse and split a file while preserving stable identity and source metadata.

    Raises ``NeedsOCRError`` when a PDF has no usable text layer and
    ``DocumentParseError`` for unreadable/corrupt files.
    """
    if uses_markdown_pipeline(source_path):
        pages = parse_document(source_path)
        if not any(markdown_is_blank(markdown) is False for _, markdown in pages):
            raise NeedsOCRError(
                "document has no extractable text", pages=len(pages), text_pages=0)
        parsed = chunk_markdown(pages, max_chars=max_chars)
        chunks: list[DocumentChunk] = []
        for parse_chunk in parsed:
            content = parse_chunk.text.strip()
            if not content:
                continue
            chunk_index = len(chunks)
            metadata: dict[str, object] = {
                "filename": filename,
                "index_version": index_version,
                "token_count": count_tokens(content),
                "headings": list(parse_chunk.headings),
            }
            if workspace_id is not None:
                metadata["workspace_id"] = workspace_id
            if parse_chunk.section_path:
                metadata["section_path"] = parse_chunk.section_path
            chunks.append(
                DocumentChunk(
                    chunk_id=make_chunk_id(document_id, chunk_index, content),
                    document_id=document_id,
                    content=content,
                    chunk_index=chunk_index,
                    page_number=parse_chunk.page,
                    section_path=parse_chunk.section_path,
                    checksum=fingerprint_text(content),
                    metadata=metadata,
                )
            )
        if not chunks:
            raise DocumentParseError("document contains no extractable text")
        return chunks

    return _build_legacy_chunks(
        source_path,
        document_id=document_id,
        filename=filename,
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        workspace_id=workspace_id,
        chunk_unit=chunk_unit,
        chunk_size_tokens=chunk_size_tokens,
        chunk_overlap_tokens=chunk_overlap_tokens,
        min_chunk_tokens=min_chunk_tokens,
        index_version=index_version,
    )


__all__ = [
    "MARKDOWN_PIPELINE_EXTENSIONS",
    "build_document_chunks",
    "uses_markdown_pipeline",
]
