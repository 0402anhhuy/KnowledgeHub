"""Flashcard and exam generation based only on selected workspace documents."""

from __future__ import annotations

import asyncio
import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Body, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.context import request_id_context
from app.core.errors import ApiError, ErrorCode
from app.core.metrics import METRICS
from app.core.principal import Principal, ensure_workspace_allowed, get_principal
from app.core.provider_errors import ProviderError, provider_api_error
from app.core.security import require_api_key
from app.rag.ingest_worker import chunk_from_record
from app.rag.llm_resolver import create_chat_model, usage_of
from app.rag.types import DocumentChunk

router = APIRouter(tags=["study"], dependencies=[Depends(require_api_key)])


class StudyRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    workspace_id: str = Field(..., alias="workspaceId", min_length=1, max_length=200)
    document_id: str | None = Field(default=None, alias="documentId", min_length=1, max_length=200)
    document_ids: list[str] | None = Field(default=None, alias="documentIds", max_length=100)
    max_items: int = Field(default=20, alias="maxItems", ge=1, le=50)
    project_id: str | None = Field(default=None, alias="projectId", max_length=64)
    user_id: str | None = Field(default=None, alias="userId", max_length=64)

    @model_validator(mode="after")
    def require_documents(self) -> StudyRequest:
        if not self.document_id and not self.document_ids:
            raise ValueError("documentId or documentIds is required")
        return self


def _json_array(text: str) -> list[dict[str, Any]]:
    start = text.find("[")
    if start < 0:
        raise ValueError("model did not return a JSON array")
    value, _ = json.JSONDecoder().raw_decode(text[start:])
    if not isinstance(value, list):
        raise ValueError("model did not return a JSON array")
    return [item for item in value if isinstance(item, dict)]




def _generate_items(
    *,
    tool: Literal["flashcards", "exams"],
    chunks: list[DocumentChunk],
    max_items: int,
    llm: Any,
) -> list[dict[str, Any]]:
    source_by_id = {chunk.chunk_id: chunk for chunk in chunks}
    context = "\n\n".join(
        f"[source_chunk_id={chunk.chunk_id}; page={chunk.page_number or 'N/A'}]\n{chunk.content}" for chunk in chunks
    )[:12000]
    if tool == "flashcards":
        requirements = (
            f"Create up to {max_items} high-quality study flashcards from the context. "
            'Return only a JSON array of objects with "question", "answer", and "source_chunk_id". '
            "Use only facts in the context. Skip unsupported cards."
        )
    else:
        requirements = (
            f"Create up to {max_items} multiple-choice questions from the context. "
            'Return only a JSON array of objects with "question", "options" (exactly A, B, C, D), '
            '"correct_answer" (one of A, B, C, D), and "source_chunk_id". '
            "All four options must be distinct. Use only facts in the context."
        )
    prompt = f"{requirements}\n\n<context>\n{context}\n</context>"

    for _ in range(2):
        try:
            candidates = _json_array(llm.complete(prompt))
        except ValueError:
            candidates = []
        valid: list[dict[str, Any]] = []
        for item in candidates:
            chunk = source_by_id.get(str(item.get("source_chunk_id", "")))
            if chunk is None:
                continue
            if tool == "flashcards":
                if not all(isinstance(item.get(key), str) and item[key].strip() for key in ("question", "answer")):
                    continue
            else:
                options = item.get("options")
                if (
                    not isinstance(item.get("question"), str)
                    or not isinstance(options, dict)
                    or set(options) != {"A", "B", "C", "D"}
                    or any(not isinstance(value, str) or not value.strip() for value in options.values())
                    or len(set(options.values())) != 4
                    or item.get("correct_answer") not in {"A", "B", "C", "D"}
                ):
                    continue
            valid.append(
                {
                    **item,
                    "document_id": chunk.document_id,
                    "chunk_id": chunk.chunk_id,
                    "page": chunk.page_number,
                }
            )
            if len(valid) >= max_items:
                break
        if valid:
            return valid
        prompt += "\nThe previous response was invalid. Return a JSON array with valid source_chunk_id values."
    raise ValueError("model did not return valid study items")


async def _document_context(request: Request, workspace_id: str, document_ids: list[str]) -> dict[str, Any]:
    """Ask the backend which selected documents are ready and return their chunks."""
    return await asyncio.to_thread(
        request.app.state.backend.document_context,
        workspace_id,
        document_ids,
    )


async def _generate(
    request: Request,
    payload: StudyRequest,
    tool: Literal["flashcards", "exams"],
) -> JSONResponse:
    requested_ids = set(payload.document_ids or [])
    if payload.document_id:
        requested_ids.add(payload.document_id)
    # Document catalog and chunk text are owned by the backend; ask it for the
    # ready documents of this workspace and their indexed chunks.
    context = await _document_context(request, payload.workspace_id, sorted(requested_ids))
    ready_ids = set(context["readyDocumentIds"])
    if ready_ids != requested_ids:
        raise ApiError(
            ErrorCode.NOT_FOUND,
            "A selected document was not found or is not ready in this workspace",
            status_code=404,
        )
    chunks = [chunk_from_record(record) for record in context.get("chunks", [])]
    if not chunks:
        raise ApiError(ErrorCode.NOT_FOUND, "Selected documents contain no indexed chunks", status_code=404)
    settings = request.app.state.settings
    resolution = create_chat_model(
        request,
        project_id=payload.project_id,
        user_id=payload.user_id,
    )
    try:
        items = await request.app.state.work_gate.run(
            _generate_items,
            tool=tool,
            chunks=chunks,
            max_items=payload.max_items,
            llm=resolution.model,
            timeout=settings.app.request_timeout_seconds,
        )
    except ProviderError as exc:
        METRICS.inc("rag_study_requests_total", labels={"tool": tool, "status": "provider_error"})
        raise provider_api_error(exc) from exc
    except RuntimeError as exc:
        METRICS.inc("rag_study_requests_total", labels={"tool": tool, "status": "error"})
        raise ApiError(ErrorCode.INTERNAL_ERROR, "Study generation provider failed", status_code=502) from exc
    except ValueError as exc:
        METRICS.inc("rag_study_requests_total", labels={"tool": tool, "status": "invalid_output"})
        raise ApiError(
            ErrorCode.INTERNAL_ERROR,
            "Study provider returned invalid structured output",
            status_code=502,
        ) from exc

    METRICS.inc(
        "rag_study_requests_total",
        labels={"tool": tool, "status": "ok", "provider": resolution.provider},
    )
    METRICS.observe("rag_study_items", len(items), labels={"tool": tool})
    data_key = "flashcards" if tool == "flashcards" else "questions"
    return JSONResponse(
        status_code=200,
        content={
            "success": True,
            "data": {
                "workspace_id": payload.workspace_id,
                "document_ids": sorted(ready_ids),
                data_key: items,
            },
            "provider": resolution.provider,
            "model": resolution.model_name,
            "usage": usage_of(resolution),
            "request_id": request_id_context.get(),
        },
    )


class CompareRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    workspace_id: str = Field(..., alias="workspaceId", min_length=1, max_length=200)
    document_ids: list[str] = Field(..., alias="documentIds", min_length=2, max_length=10)
    project_id: str | None = Field(default=None, alias="projectId", max_length=64)
    user_id: str | None = Field(default=None, alias="userId", max_length=64)


def _json_object(text: str) -> dict[str, Any]:
    start = text.find("{")
    if start < 0:
        raise ValueError("model did not return a JSON object")
    value, _ = json.JSONDecoder().raw_decode(text[start:])
    if not isinstance(value, dict):
        raise ValueError("model did not return a JSON object")
    return value


def _compare_documents(
    *,
    documents: list[tuple[str, list[DocumentChunk]]],
    llm: Any,
) -> dict[str, Any]:
    context_blocks: list[str] = []
    for index, (label, chunks) in enumerate(documents):
        excerpt = "\n".join(chunk.content for chunk in chunks)[:9000]
        context_blocks.append(f"[{index + 1}] {label}\n{excerpt}")
    prompt = (
        "Compare the provided documents. Return ONLY a JSON object with this shape:\n"
        '{"columns": ["Tiêu chí", "Tài liệu A", "Tài liệu B", ...], '
        '"rows": [["tiêu chí 1", "giá trị A", "giá trị B", ...], ...]}\n'
        "Rules: at most 4 columns and 8 rows; use the same language as the documents; "
        "base every cell on the excerpts; use '-' when a document does not mention it.\n\n"
        + "\n\n".join(context_blocks)
    )
    for _ in range(2):
        try:
            payload = _json_object(llm.complete(prompt))
        except ValueError:
            payload = {}
        columns = payload.get("columns")
        rows = payload.get("rows")
        if (
            isinstance(columns, list)
            and isinstance(rows, list)
            and len(columns) >= 2
            and all(isinstance(column, str) and column.strip() for column in columns)
            and rows
            and all(
                isinstance(row, list) and len(row) == len(columns)
                for row in rows[:8]
            )
        ):
            return {
                "columns": [str(column).strip() for column in columns[:4]],
                "rows": [
                    [str(cell).strip() for cell in row[: len(columns)]]
                    for row in rows[:8]
                ],
            }
        prompt += "\nThe previous response was invalid. Return only the JSON object described above."
    raise ValueError("model did not return a valid comparison table")


@router.post("/study/compare")
async def compare_documents(
    request: Request,
    payload: Annotated[CompareRequest, Body(...)],
    principal: Annotated[Principal, Depends(get_principal)],
) -> JSONResponse:
    ensure_workspace_allowed(principal, payload.workspace_id)
    requested_ids = list(dict.fromkeys(payload.document_ids))
    if len(requested_ids) < 2:
        raise ApiError(ErrorCode.VALIDATION_ERROR, "Need at least two documents to compare", status_code=422)
    context = await _document_context(request, payload.workspace_id, requested_ids)
    ready_ids = set(context["readyDocumentIds"])
    if ready_ids != set(requested_ids):
        raise ApiError(
            ErrorCode.NOT_FOUND,
            "A selected document was not found or is not ready in this workspace",
            status_code=404,
        )
    chunks = [chunk_from_record(record) for record in context.get("chunks", [])]
    by_document: dict[str, list[DocumentChunk]] = {}
    for chunk in chunks:
        by_document.setdefault(chunk.document_id, []).append(chunk)
    documents: list[tuple[str, list[DocumentChunk]]] = []
    for document_id in requested_ids:
        document_chunks = by_document.get(document_id, [])
        if not document_chunks:
            continue
        label = str(document_chunks[0].metadata.get("filename") or document_id)
        documents.append((label, document_chunks))
    if len(documents) < 2:
        raise ApiError(ErrorCode.NOT_FOUND, "Selected documents contain no indexed chunks", status_code=404)

    settings = request.app.state.settings
    resolution = create_chat_model(
        request,
        project_id=payload.project_id,
        user_id=payload.user_id,
    )
    try:
        table = await request.app.state.work_gate.run(
            _compare_documents,
            documents=documents,
            llm=resolution.model,
            timeout=settings.app.request_timeout_seconds,
        )
    except ProviderError as exc:
        raise provider_api_error(exc) from exc
    except RuntimeError as exc:
        raise ApiError(ErrorCode.INTERNAL_ERROR, "Study generation provider failed", status_code=502) from exc
    except ValueError as exc:
        raise ApiError(
            ErrorCode.INTERNAL_ERROR,
            "Study provider returned invalid structured output",
            status_code=502,
        ) from exc

    return JSONResponse(
        status_code=200,
        content={
            "success": True,
            "data": {
                "workspace_id": payload.workspace_id,
                "document_ids": requested_ids,
                "columns": table["columns"],
                "rows": table["rows"],
            },
            "provider": resolution.provider,
            "model": resolution.model_name,
            "usage": usage_of(resolution),
            "request_id": request_id_context.get(),
        },
    )


@router.post("/study/flashcards")
async def create_flashcards(
    request: Request,
    payload: Annotated[StudyRequest, Body(...)],
    principal: Annotated[Principal, Depends(get_principal)],
) -> JSONResponse:
    ensure_workspace_allowed(principal, payload.workspace_id)
    return await _generate(request, payload, "flashcards")


@router.post("/study/exams")
async def create_exam(
    request: Request,
    payload: Annotated[StudyRequest, Body(...)],
    principal: Annotated[Principal, Depends(get_principal)],
) -> JSONResponse:
    ensure_workspace_allowed(principal, payload.workspace_id)
    return await _generate(request, payload, "exams")
