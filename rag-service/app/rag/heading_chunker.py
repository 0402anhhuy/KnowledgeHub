"""Heading-aware Markdown chunker for the ingest pipeline.

The chunker consumes ``[(page_number, markdown)]`` produced by
:func:`app.rag.doc_parsing.parse_document` and yields chunks aligned to markdown
headings. It is deterministic and CPU-only:

* long tables are split by row while repeating the header row;
* long paragraphs are split on word boundaries;
* heading-only chunks are merged into the following chunk when possible;
* chunks keep their ``headings`` path and ``page`` number.

Character budgets are used instead of token counts because the ingest pipeline
is meant to stay lightweight and provider independent.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field

DEFAULT_MAX_CHARS = 2000
_HEADING = re.compile(r"^(#{1,6})\s+(.*)")
_TABLE_SEPARATOR = re.compile(
    r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$")
_HORIZONTAL_RULE = re.compile(r"^\s*(?:-{3,}|\*{3,}|_{3,})\s*$")
_HEADING_ONLY = re.compile(r"^(?:#{1,6}\s+[^\n]*\n?)+\s*$")


@dataclass(slots=True)
class ParsedChunk:
    """One heading-aware chunk produced from a parsed document."""

    text: str
    page: int | None = None
    headings: list[str] = field(default_factory=list)

    @property
    def section_path(self) -> str | None:
        return " > ".join(self.headings) if self.headings else None


def _is_table_block(block: str) -> bool:
    lines = [line for line in block.splitlines() if line.strip()]
    return bool(lines) and lines[0].lstrip().startswith("|")


def _split_words(block: str, max_chars: int) -> list[str]:
    """Split a non-table block into pieces of at most ``max_chars`` characters."""
    if len(block) <= max_chars:
        return [block]
    parts: list[str] = []
    current = ""
    for word in block.split():
        if current and len(current) + len(word) + 1 > max_chars:
            parts.append(current)
            current = ""
        current = f"{current} {word}".strip()
    if current:
        parts.append(current)
    return parts or [block]


def _split_long_line(line: str, max_chars: int) -> list[str]:
    if len(line) <= max_chars:
        return [line]
    pieces: list[str] = []
    current = ""
    for word in line.split(" "):
        candidate = f"{current} {word}".strip() if current else word
        if current and len(candidate) > max_chars:
            pieces.append(current)
            current = word
        else:
            current = candidate
    if current:
        pieces.append(current)
    return pieces or [line]


def _split_table(block: str, max_chars: int) -> list[str]:
    """Split a markdown table into pieces that repeat the header row."""
    lines = [line.rstrip() for line in block.splitlines() if line.strip()]
    if not lines:
        return [block]
    header = [lines[0]]
    data_start = 1
    if len(lines) > 1 and _TABLE_SEPARATOR.match(lines[1]):
        header.append(lines[1])
        data_start = 2
    data_rows = lines[data_start:]
    header_text = "\n".join(header)
    if len(header_text) > max_chars:
        # Degenerate header wider than the whole budget: chunk it by raw lines.
        return _split_words(block, max_chars)

    if not data_rows:
        return [header_text]

    pieces: list[str] = []
    current_rows: list[str] = []
    current_len = len(header_text)

    def flush() -> None:
        nonlocal current_rows, current_len
        if current_rows:
            pieces.append("\n".join([*header, *current_rows]))
        current_rows = []
        current_len = len(header_text)

    for row in data_rows:
        for row_piece in _split_long_line(row, max_chars):
            added = len(row_piece) + 1  # newline separator
            if current_rows and current_len + added > max_chars:
                flush()
            current_rows.append(row_piece)
            current_len += added
    flush()
    return pieces or [header_text]


def _split_block(block: str, max_chars: int) -> list[str]:
    """Keep tables readable, split other blocks (and overlarge tables) by budget."""
    if len(block) <= max_chars:
        return [block]
    if _is_table_block(block):
        return _split_table(block, max_chars)
    return _split_words(block, max_chars)


def _trim_headings(headings: list[tuple[int, str]], level: int) -> list[tuple[int, str]]:
    return [item for item in headings if item[0] < level]


def _is_heading_only(text: str) -> bool:
    stripped = text.strip()
    if not stripped:
        return True
    return bool(_HEADING_ONLY.match(stripped))


def _merge_short_chunks(
    chunks: list[ParsedChunk],
    *,
    max_chars: int,
) -> list[ParsedChunk]:
    """Merge heading-only or tiny chunks into their neighbour when it fits."""
    merged: list[ParsedChunk] = []
    pending: ParsedChunk | None = None
    for chunk in chunks:
        text = chunk.text.strip()
        if not text or _HORIZONTAL_RULE.match(text):
            continue
        if not _is_heading_only(text) and pending is None:
            merged.append(chunk)
            continue
        if _is_heading_only(text):
            # Attach heading to the next content chunk so a heading never
            # becomes a standalone chunk.
            if pending is None:
                pending = ParsedChunk(
                    text=text,
                    page=chunk.page,
                    headings=list(chunk.headings),
                )
            else:
                pending.text = f"{pending.text}\n\n{text}"
                pending.headings = list(chunk.headings) or pending.headings
            continue
        # ``chunk`` has content; merge any pending heading first.
        if pending is not None:
            combined = f"{pending.text}\n\n{text}"
            if len(combined) <= max_chars:
                chunk = ParsedChunk(
                    text=combined,
                    page=pending.page if pending.page is not None else chunk.page,
                    headings=list(chunk.headings) or pending.headings,
                )
            else:
                merged.append(
                    ParsedChunk(text=pending.text, page=pending.page,
                                headings=pending.headings)
                )
            pending = None
        merged.append(chunk)

    if pending is not None:
        if merged:
            previous = merged[-1]
            combined = f"{previous.text}\n\n{pending.text}"
            if len(combined) <= max_chars:
                merged[-1] = ParsedChunk(
                    text=combined,
                    page=previous.page if previous.page is not None else pending.page,
                    headings=previous.headings or pending.headings,
                )
            else:
                merged.append(pending)
        else:
            merged.append(pending)
    return merged


def chunk_markdown(
    pages: Iterable[tuple[int | None, str]],
    *,
    max_chars: int = DEFAULT_MAX_CHARS,
) -> list[ParsedChunk]:
    """Split parsed markdown pages into heading-aligned chunks."""
    if max_chars <= 0:
        raise ValueError("max_chars must be positive")

    results: list[ParsedChunk] = []
    headings: list[tuple[int, str]] = []
    buffer: list[str] = []
    page: int | None = None

    def flush() -> None:
        nonlocal buffer, page
        if not buffer:
            return
        text = "\n\n".join(buffer).strip()
        if text and not _HORIZONTAL_RULE.match(text):
            results.append(
                ParsedChunk(
                    text=text,
                    page=page,
                    headings=[title for _, title in headings],
                )
            )
        buffer = []
        page = None

    for page_number, markdown in pages:
        if not markdown or not markdown.strip():
            continue
        normalized = markdown.replace("\r\n", "\n")
        for raw_block in re.split(r"\n\s*\n", normalized):
            block = raw_block.strip()
            if not block:
                continue
            if _HORIZONTAL_RULE.match(block):
                continue
            # A block may be ``## Heading\n| table | ...`` without a blank line
            # (MarkItDown emits headings directly above tables). Peel heading
            # lines off the front so the body is still chunked/split normally.
            lines = block.split("\n")
            heading_lines: list[str] = []
            while lines:
                heading_match = _HEADING.match(lines[0].strip())
                if not heading_match:
                    break
                flush()
                level = len(heading_match.group(1))
                title = heading_match.group(2).strip()
                headings[:] = _trim_headings(headings, level) + [(level, title)]
                page = page_number
                heading_lines.append(lines.pop(0).strip())
            if heading_lines:
                buffer.append("\n".join(heading_lines))
            if not lines:
                continue
            remainder = "\n".join(lines).strip()
            if not remainder:
                continue
            for piece in _split_block(remainder, max_chars):
                if buffer and sum(len(item) for item in buffer) + len(piece) + 2 > max_chars:
                    flush()
                if not buffer:
                    page = page_number
                buffer.append(piece)
    flush()

    if not results:
        text = "\n\n".join(
            markdown.strip() for _, markdown in pages if markdown and markdown.strip()
        )
        if text:
            results.append(ParsedChunk(
                text=text[:max_chars], page=None, headings=[]))
    return _merge_short_chunks(results, max_chars=max_chars)


def iter_chunks(
    pages: Iterable[tuple[int | None, str]],
    *,
    max_chars: int = DEFAULT_MAX_CHARS,
) -> Iterator[ParsedChunk]:
    yield from chunk_markdown(pages, max_chars=max_chars)


__all__ = [
    "DEFAULT_MAX_CHARS",
    "ParsedChunk",
    "chunk_markdown",
    "iter_chunks",
]
