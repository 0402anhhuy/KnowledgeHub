"""API v2 document upload: async 202 + progress polling + notebook dedup.

The v1 endpoint stays synchronous so existing callers are not broken; this
router is the new contract used by the Academy Hub UI:

* ``POST /api/v2/documents/upload`` returns ``202`` with a ``job_id`` and
  ``document_id`` immediately. The heavy parse/chunk/embed work runs on the
  ingest worker in a background thread.
* ``GET /api/v2/documents/{document_id}/status`` returns the ingest stage
  (``queued | processing | done | failed | needs_ocr``) plus a 0..1 progress
  value the UI renders as a progress bar.
* ``GET /api/v2/documents?workspaceId=&sessionId=`` lists documents, optionally
  filtered by notebook (used for hash dedup per notebook).
* Hash dedup is scoped by ``sessionId`` when provided, otherwise by
  ``workspaceId`` (backwards compatible).
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Any, TypeVar

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from app.core.backend_client import BackendNotFound, BackendRegistry, BackendUnavailable
from app.core.context import request_id_context
from app.core.errors import ApiError, ErrorCode
from app.core.principal import Principal, ensure_workspace_allowed, get_principal
from app.core.security import require_api_key
from app.core.upload_policy import validate_upload_file
from app.rag.ingest_service import DurableIngestQueue
from app.rag.ingest_worker import DocumentIngestWorker
from app.rag.loaders import SUPPORTED_EXTENSIONS

router = APIRouter(tags=["documents-v2"],
                   dependencies=[Depends(require_api_key)])

T = TypeVar("T")

# External (document) status <-> job status. ``done`` is the UI-facing word for
# a successfully indexed document; the persisted status remains ``ready``.
_STATUS_DONE = "done"
_STATUS_NEEDS_OCR = "needs_ocr"
_JOB_TO_DOCUMENT_STATUS = {
    "queued": "queued",
    "running": "processing",
    "succeeded": "ready",
    "failed": "failed",
    "deleted": "deleted",
    "needs_ocr": _STATUS_NEEDS_OCR,
}
_DOCUMENT_TO_EXTERNAL = {
    "queued": "queued",
    "processing": "processing",
    "ready": _STATUS_DONE,
    "failed": "failed",
    "needs_ocr": _STATUS_NEEDS_OCR,
    "deleted": "deleted",
    "pending": "queued",
    "uploaded": "queued",
    "done": _STATUS_DONE,
}


def _registry(request: Request) -> BackendRegistry:
    registry = getattr(request.app.state, "backend", None)
    if not isinstance(registry, BackendRegistry):
        raise RuntimeError("backend registry is not initialized")
    return registry


def _queue(request: Request) -> DurableIngestQueue:
    queue = getattr(request.app.state, "ingest_queue", None)
    if not isinstance(queue, DurableIngestQueue):
        raise RuntimeError("ingest queue is not initialized")
    return queue


def _worker(request: Request) -> DocumentIngestWorker:
    worker = getattr(request.app.state, "ingest_worker", None)
    if not isinstance(worker, DocumentIngestWorker):
        raise RuntimeError("ingest worker is not initialized")
    return worker


def _ensure_scope(principal: Principal, workspace_id: str | None) -> None:
    if workspace_id is None:
        if not principal.unrestricted:
            raise ApiError(
                ErrorCode.FORBIDDEN, "Workspace scope is required for this principal", status_code=403)
        return
    ensure_workspace_allowed(principal, workspace_id)


async def _backend(request: Request, call: Callable[..., T], *args: Any, **kwargs: Any) -> T:
    try:
        return await asyncio.to_thread(call, *args, **kwargs)
    except BackendNotFound as exc:
        raise ApiError(ErrorCode.NOT_FOUND,
                       "RAG document was not found", status_code=404) from exc
    except BackendUnavailable as exc:
        raise ApiError(
            ErrorCode.INTERNAL_ERROR,
            "RAG state backend is unavailable",
            status_code=503,
        ) from exc


def _file_hash(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


class UploadAccepted(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    job_id: str
    document_id: str
    status: str = "queued"
    deduplicated: bool = False
    duplicate_document_id: str | None = None


@router.post("/documents/upload")
async def upload_document_v2(
    request: Request,
    file: Annotated[UploadFile, File(...)],
    principal: Annotated[Principal, Depends(get_principal)],
    workspace_id: Annotated[str | None, Form(alias="workspaceId")] = None,
    session_id: Annotated[str | None, Form(alias="sessionId")] = None,
    course_code: Annotated[str | None, Form(alias="courseCode")] = None,
    document_id: Annotated[str | None, Form(alias="documentId")] = None,
    dedup_strategy: Annotated[str | None, Form(alias="dedupStrategy")] = None,
) -> JSONResponse:
    """Accept an upload and index it in the background (returns 202 immediately).

    Duplicate files (same sha256 inside the same notebook/session) are skipped:
    the response is still 200 with ``deduplicated: true`` and the existing
    document id so the UI does not re-ingest.
    """
    _ensure_scope(principal, workspace_id)
    if file.filename is None or not file.filename.strip():
        raise ApiError(ErrorCode.VALIDATION_ERROR,
                       "file name is required", status_code=422)

    settings = request.app.state.settings
    strategy = (
        dedup_strategy or settings.ingest.dedup_strategy or "hash").lower()
    if strategy not in {"hash", "none"}:
        raise ApiError(ErrorCode.VALIDATION_ERROR,
                       "dedup_strategy must be 'hash' or 'none'", status_code=422)

    try:
        payload = await file.read(settings.upload.max_size_bytes + 1)
    finally:
        await file.close()
    try:
        validate_upload_file(
            file.filename,
            file_size_bytes=len(payload),
            max_size_bytes=settings.upload.max_size_bytes,
            allowed_extensions=set(SUPPORTED_EXTENSIONS),
        )
    except ValueError as exc:
        raise ApiError(ErrorCode.VALIDATION_ERROR,
                       str(exc), status_code=422) from exc

    checksum = _file_hash(payload)
    registry = _registry(request)

    if dedup_strategy_enabled(strategy) and document_id is None:
        duplicate = await _find_duplicate(
            registry, checksum, workspace_id=workspace_id, session_id=session_id
        )
        if duplicate is not None:
            return JSONResponse(
                status_code=200,
                content={
                    "success": True,
                    "data": {
                        "status": "already_exists",
                        "deduplicated": True,
                        "document_id": duplicate["documentId"],
                        "duplicate_document_id": duplicate["documentId"],
                        "job_id": duplicate.get("jobId"),
                        "document_status": _external_status(duplicate.get("documentStatus")),
                        "chunk_count": duplicate.get("chunkCount", 0),
                    },
                    "request_id": request_id_context.get(),
                },
            )

    has_explicit_document_id = document_id is not None
    if has_explicit_document_id:
        try:
            uuid.UUID(document_id)
        except ValueError as exc:
            raise ApiError(
                ErrorCode.VALIDATION_ERROR, "documentId must be a UUID", status_code=422
            ) from exc
        existing = await _backend(request, registry.get_document, document_id)
        if existing is not None:
            if existing.get("workspaceId") != workspace_id or existing.get("checksum") != checksum:
                raise ApiError(ErrorCode.VALIDATION_ERROR,
                               "documentId is already in use", status_code=409)
            return JSONResponse(
                status_code=200,
                content={
                    "success": True,
                    "data": {
                        "status": "already_exists",
                        "deduplicated": True,
                        "document_id": document_id,
                        "job_id": existing.get("jobId"),
                        "document_status": _external_status(existing.get("documentStatus")),
                        "chunk_count": existing.get("chunkCount", 0),
                    },
                    "request_id": request_id_context.get(),
                },
            )

    safe_name = os.path.basename(file.filename)
    document_id = document_id or str(uuid.uuid4())
    upload_root = Path(settings.upload.directory).expanduser()
    upload_root.mkdir(parents=True, exist_ok=True)
    source_path = upload_root / f"{document_id}-{safe_name}"
    try:
        source_path.write_bytes(payload)
        await _backend(
            request,
            registry.register_document,
            document_id,
            {
                "workspaceId": workspace_id,
                "courseCode": course_code,
                "filename": safe_name,
                "sourcePath": str(source_path),
                "checksum": checksum,
                "metadata": {
                    "content_type": file.content_type,
                    "session_id": session_id,
                    "notebook_id": session_id,
                },
            },
        )
        job = await asyncio.to_thread(
            _queue(request).enqueue_document,
            str(source_path),
            document_id=document_id,
            checksum=checksum,
            metadata={
                "workspace_id": workspace_id,
                "course_code": course_code,
                "session_id": session_id,
                "notebook_id": session_id,
            },
            deduplicate=not has_explicit_document_id,
        )
        await _backend(request, registry.set_job_id, document_id, job.id)
    except Exception:
        source_path.unlink(missing_ok=True)
        await _backend(request, registry.delete_document, document_id)
        raise

    return JSONResponse(
        status_code=202,
        content={
            "success": True,
            "data": {
                "status": "queued",
                "job_id": job.id,
                "document_id": document_id,
                "deduplicated": False,
            },
            "request_id": request_id_context.get(),
        },
    )


def dedup_strategy_enabled(strategy: str) -> bool:
    return strategy == "hash"


async def _find_duplicate(
    registry: BackendRegistry,
    checksum: str,
    *,
    workspace_id: str | None,
    session_id: str | None,
) -> dict[str, Any] | None:
    """Find an active document with the same checksum in the same notebook.

    The backend scopes by workspace; when ``session_id`` is provided we also
    require the matching ``sessionId`` in the document metadata so two
    different notebooks can each hold their own copy of the same file.
    """
    for status in ("ready", "processing", "queued"):
        for document in registry.list_documents(workspace_id=workspace_id, status=status):
            if document.get("checksum") != checksum:
                continue
            if not session_id:
                return document
            metadata = document.get("metadata") or {}
            if isinstance(metadata, dict):
                metadata = metadata.get(
                    "metadata") if "metadata" in metadata else metadata
            if isinstance(metadata, dict) and (
                str(metadata.get("session_id") or metadata.get(
                    "notebook_id") or "") == session_id
            ):
                return document
    return None


def _external_status(status: str | None) -> str:
    raw = (status or "queued").strip().lower()
    return _DOCUMENT_TO_EXTERNAL.get(raw, raw)


@router.get("/documents/{document_id}/status")
async def get_document_status(
    request: Request,
    document_id: str,
    principal: Annotated[Principal, Depends(get_principal)],
) -> JSONResponse:
    """Return the ingest stage + progress (0..1) for the UI progress bar."""
    registry = _registry(request)
    document = await _backend(request, registry.get_document, document_id)
    if document is None:
        raise ApiError(ErrorCode.NOT_FOUND,
                       "RAG document was not found", status_code=404)
    _ensure_scope(principal, str(document.get("workspaceId") or "") or None)

    job: Any = None
    job_id = document.get("jobId")
    if job_id:
        job = await asyncio.to_thread(_queue(request).get_job, str(job_id))

    document_status = _external_status(document.get("documentStatus"))
    job_status = _JOB_TO_DOCUMENT_STATUS.get(
        str(getattr(job, "status", "") or "").lower(), document_status)
    stage = job_status if job_status != "deleted" else document_status
    if stage == "ready":
        stage = _STATUS_DONE
    progress = float(getattr(job, "progress", 0.0) or 0.0)
    if stage == _STATUS_DONE:
        progress = 1.0
    elif stage in {"failed", _STATUS_NEEDS_OCR}:
        progress = 0.0

    return JSONResponse(
        status_code=200,
        content={
            "success": True,
            "data": {
                "document_id": document_id,
                "job_id": job_id,
                "status": stage,
                "progress": progress,
                "total_chunks": document.get("chunkCount", 0),
                "error": document.get("error") or getattr(job, "error", None),
                "document_status": document_status,
            },
            "request_id": request_id_context.get(),
        },
    )


@router.get("/documents")
async def list_documents_v2(
    request: Request,
    principal: Annotated[Principal, Depends(get_principal)],
    workspace_id: Annotated[str | None, Query(alias="workspaceId")] = None,
    session_id: Annotated[str | None, Query(alias="sessionId")] = None,
    status: Annotated[str | None, Query()] = None,
) -> JSONResponse:
    _ensure_scope(principal, workspace_id)
    documents = await _backend(
        request, _registry(
            request).list_documents, workspace_id=workspace_id, status=status
    )
    result = []
    for document in documents:
        if session_id:
            metadata = document.get("metadata") or {}
            if isinstance(metadata, dict):
                metadata = metadata.get(
                    "metadata") if "metadata" in metadata else metadata
            if not isinstance(metadata, dict) or (
                str(metadata.get("session_id") or metadata.get(
                    "notebook_id") or "") != session_id
            ):
                continue
        result.append(
            {
                "document_id": document["documentId"],
                "file_name": document["fileName"],
                "status": _external_status(document.get("documentStatus")),
                "checksum": document.get("checksum"),
                "chunk_count": document.get("chunkCount", 0),
                "job_id": document.get("jobId"),
                "workspace_id": document.get("workspaceId"),
                "session_id": session_id,
                "created_at": document.get("createdAt"),
                "updated_at": document.get("updatedAt"),
            }
        )
    return JSONResponse(
        status_code=200,
        content={"success": True, "data": result,
                 "request_id": request_id_context.get()},
    )


__all__ = ["router"]
