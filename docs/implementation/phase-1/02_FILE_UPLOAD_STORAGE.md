# PI.2 — FILE UPLOAD & OBJECT STORAGE IMPLEMENTATION REPORT

> **Repository:** `0402anhhuy/KnowledgeHub`  
> **Branch:** `feature/phase-1-implementation`  
> **Baseline:** `bae5448be822a98fa890e3c2c31be4f1c8c4bdd7`  
> **Date:** 2026-12-29  
> **Status:** **BLOCKED — production-flow implementation not started**  
> **Scope:** focused source review and implementation readiness. No upload/storage source code, dependencies, migration, Docker configuration or database was changed.

---

## 1. Executive decision

PI.2 cannot safely deliver the end-to-end acceptance criteria yet. The current repository has a working legacy multipart upload path and frontend XHR progress support, but the implementation stores absolute local paths in the legacy Document row, sends a second copy of file bytes to Python, and has no provider-neutral storage port or immutable DocumentVersion storage metadata.

The Phase 1 design explicitly depends on P1.1 Document Management and requires a canonical DocumentVersion, private storage reference, server-side content verification, scoped authorization, idempotent acceptance and recoverable cleanup. PI.1 was previously assessed as BLOCKED because the deployed PostgreSQL schema-only export and migration baseline were unavailable and Workspace action authorization was not ready.

PI.2 therefore remains blocked for canonical upload acceptance and PostgreSQL metadata persistence. Implementing only an adapter or a new controller now would create an orphaned storage path or a second incompatible upload flow.

**No PI.2 acceptance criterion is claimed as complete.** The current report records verified source state, blockers and the safe implementation sequence.

## 2. Source inspection

Reviewed on `feature/phase-1-implementation`:

- `docs/architecture/phase-1/02_FILE_UPLOAD_AND_STORAGE.md`
- `docs/architecture/phase-1/01_DOCUMENT_MANAGEMENT.md`
- `docs/architecture/phase-1/09_PHASE_1_DATABASE_DESIGN.md`
- `docs/architecture/phase-1/10_PHASE_1_SECURITY_AND_PERMISSION.md`
- `docs/implementation/phase-1/00_IMPLEMENTATION_READINESS.md`
- `docs/implementation/phase-1/01_DOCUMENT_MANAGEMENT.md`
- Backend `AcademyDocumentController`, `DocumentServiceImpl`, `Document` entity, DTOs, security configuration, `pom.xml` and application properties.
- Frontend `src/api/documents.js` and existing Document Library upload integration.
- Python `app/api/v2/documents.py`, `app/core/upload_policy.py` and relevant upload settings.
- Docker Compose storage volumes and repository tree for storage adapters/providers.

This was remote source inspection. No local clone, build, automated tests, object-storage connection, PostgreSQL connection or production database operation was performed.

## 3. Existing storage implementation

### 3.1 Spring Boot

The current `DocumentServiceImpl.upload(...)`:

1. Resolves the Workspace.
2. Reads the client filename and checks a broad extension allowlist.
3. Writes the upload under `app.storage.upload-dir` using a UUID prefix and original filename.
4. Persists the resulting absolute filesystem path into `documents.storage_path`.
5. Persists a legacy Document row.
6. Calls the RAG service using `file.getBytes()`, creating another in-memory copy.
7. Updates the legacy Document status based on the RAG response.

The existing service is coupled to `java.nio.file` and local filesystem operations. It does not implement the P1.2 `FileStoragePort`, a Local adapter, an S3-compatible adapter, checksum-verified immutable object writes, or storage metadata retrieval.

The controller exposes legacy `POST /api/documents/upload`, `GET /api/documents/{id}/download`, `GET /api/documents/{id}/preview` and `DELETE /api/documents/{id}`. Upload currently calls `requireReadAccess`, not the target `document:upload` action. Download uses the same broad read helper. This is not sufficient evidence for the target action-based permission model.

### 3.2 Python RAG service

The Python v2 upload route is a second upload implementation:

- Accepts multipart upload directly.
- Reads the payload into memory up to configured max size + 1.
- Validates filename, size and extension.
- Computes SHA-256 and performs workspace/session duplicate lookup.
- Writes bytes to Python's own upload directory.
- Registers a document and enqueues processing through backend client/queue.

This is a parallel canonical-ingress risk. P1.2 says Spring is the only public upload gateway and Python should process an exact DocumentVersion through a scoped read contract. The Python public upload path must remain a compatibility path only until callers have been migrated and a deprecation plan is approved.

The current Python upload policy checks extension/size/path safety but does not inspect actual file signatures or perform the full P1.2 extension/MIME/content agreement.

### 3.3 Frontend

The existing `frontend/src/api/documents.js` already has a useful XHR upload helper:

- Central `API_BASE_URL`.
- Bearer token handling and one refresh attempt on 401.
- Byte-level upload progress callback.
- AbortSignal support.

The existing `Documents.jsx` integrates upload and progress/polling into a large legacy feature component. Reuse is preferable to introducing a second API client or independent upload queue. However, the current API sends files to the legacy Spring endpoint, not the canonical P1.2 route/receipt contract. Transfer progress is not equivalent to durable upload acceptance or processing completion.

### 3.4 Storage configuration and provider inventory

- Spring uses local `app.storage.upload-dir`.
- Compose mounts a Spring backend storage volume and a separate Python RAG data volume; they are not a shared object-storage contract.
- No S3-compatible object-storage service or provider adapter was found in the inspected source tree.
- Backend `pom.xml` does not currently declare an object-storage SDK/provider dependency.
- No provider-neutral `FileStoragePort`, LocalFileStorageAdapter or S3CompatibleStorageAdapter was found.

The P1.2 architecture deliberately does not select a concrete S3-compatible vendor. Do not add an AWS SDK/MinIO client or credentials until the provider and deployment configuration are explicitly selected.

## 4. Verified gaps against P1.2

| Requirement | Existing state | Assessment |
|---|---|---|
| Provider-neutral storage abstraction | Business service writes directly to local filesystem | NOT IMPLEMENTED |
| Local development adapter | Direct path handling in DocumentServiceImpl | NOT IMPLEMENTED as adapter |
| S3-compatible production adapter | No provider implementation found | NOT IMPLEMENTED |
| Upload streaming | File copied to disk, then `getBytes()` sent to RAG | NEEDS REFACTOR |
| Download through storage port | Reads local `storagePath` | LEGACY ONLY |
| Delete through storage port | Legacy service deletes local file/row and calls RAG | NOT SAFE for target lifecycle |
| Object exists/head metadata | No storage metadata abstraction | NOT IMPLEMENTED |
| SHA-256 and immutable version object | Python calculates checksum; Spring canonical version metadata absent | NOT IMPLEMENTED end-to-end |
| Content/MIME inspection | Extension validation only on Spring path | NOT IMPLEMENTED |
| Workspace-scoped duplicate/idempotency | Python legacy dedup only; no canonical Spring idempotency record | NOT IMPLEMENTED |
| Upload authorization | Controller calls broad read access | BLOCKED by PI.1 security prerequisite |
| Download authorization | Broad read access helper | BLOCKED by PI.1 security prerequisite |
| No storage path exposure | Legacy DocumentResponse includes `storagePath` | NOT SATISFIED |
| Upload progress | XHR progress already exists | PARTIAL — transport only |
| Multiple file UX | Existing UI has multi-file handling | PARTIAL — legacy endpoint semantics |
| Test storage/provider tests | No storage port/test adapter found | NOT IMPLEMENTED |
| Database storage metadata | No verified DocumentVersion/storage metadata schema baseline | BLOCKED by PI.1 |

## 5. Hard prerequisites

### B1 — PI.1 database baseline and DocumentVersion mapping

Before adding storage metadata, obtain the actual deployed PostgreSQL schema-only export and sanitized inventory requested in PI.1. Reconcile existing `documents`, `rag_documents`, `rag_ingest_jobs` and Workspace relationships with P1.9.

Approve the DocumentVersion mapping and its storage fields, including private storage key/provider, object version, verified size, SHA-256, detected media type, normalized extension, upload timestamp and storage state. Do not add guessed columns or let Hibernate `ddl-auto=update` mutate a deployed schema.

### B2 — Workspace action authorization

Implement/approve action-based policy and negative tests for at least:

- `document:upload`
- `document:download`
- `document:delete`

Authorization must derive Workspace from persisted resources and enforce role/action. A Workspace ID from the multipart request is only a selector. Do not use membership existence or frontend controls as authorization.

### B3 — Object storage provider and deployment decision

P1.2 selects the provider-neutral port and S3-compatible production adapter, but the concrete vendor, endpoint, bucket, region, encryption mode, credential injection and local-vs-production profile are not selected in repository configuration.

Approve the provider and operational ownership before adding a vendor SDK or secret/config names. Production bucket must remain private, credentials least-privilege and secrets external to source control. No credentials or bucket access were inspected.

### B4 — Upload acceptance, idempotency and cleanup transaction

PI.2 requires durable consistency across object storage, DocumentVersion and processing intent. Reuse/extend the existing Job infrastructure only after its schema and claim/retry semantics are reconciled. Define idempotency uniqueness, staged-object cleanup, orphan reconciliation and failure compensation before exposing upload as accepted.

### B5 — Unified content policy

P1.2 proposes a 50 MiB initial maximum and an allowlist (PDF, DOCX, PPTX, XLSX, TXT, HTML), subject to product/operations approval. Current Spring and Python limits differ (Spring 50 MB default, Python 15 MiB default) and current extension lists are broader than the Phase 1 parser scope.

Approve one authoritative policy and enforce it consistently at ingress, Spring and Python. Validate actual content/signature and extension/MIME agreement; do not trust browser Content-Type or extension alone. Add structural limits for ZIP-based Office documents and safe filename normalization.

## 6. Safe implementation sequence after prerequisites

| Step | Work | Expected output |
|---|---|---|
| PI.2-A | Complete PI.1 schema, DocumentVersion and authorization prerequisites | Approved DB mapping and action policy |
| PI.2-B | Select provider and configuration model | Approved Local + S3-compatible deployment strategy |
| PI.2-C | Define storage domain types and port | Provider-neutral put/openRead/head/exists/delete contract |
| PI.2-D | Implement Local adapter and conformance tests | Root-confined, streaming, immutable test/dev storage |
| PI.2-E | Implement selected S3-compatible adapter | Private object operations, checksums, conditional create and provider tests |
| PI.2-F | Implement upload application service | Streaming validation, checksum, staging/promotion, idempotency and durable metadata/job acceptance |
| PI.2-G | Implement download/delete/metadata endpoints | Action-authorized streaming and asynchronous cleanup lifecycle |
| PI.2-H | Migrate frontend upload flow | Per-file state, XHR progress, stable idempotency key, retry and library refresh |
| PI.2-I | Retire duplicate Python public upload path | Python consumes exact-version scoped source only |
| PI.2-J | Run tests and update evidence | Backend/provider/API/frontend tests and completed report |

## 7. PI.2 acceptance status

| Acceptance criterion | Status | Evidence / reason |
|---|---|---|
| Storage provider abstraction | NOT IMPLEMENTED | No port/adapters found. |
| Single/multiple upload | PARTIAL (legacy only) | Legacy Spring multipart exists; not canonical P1.2 upload receipt. |
| Download | PARTIAL (legacy only) | Reads local storage path, not provider-neutral storage. |
| Delete | NOT IMPLEMENTED for target lifecycle | Legacy physical deletion is not P1.2 soft-delete + cleanup. |
| File validation | PARTIAL | Filename/extension/size checks exist; no authoritative content inspection. |
| Storage metadata in PostgreSQL | BLOCKED | DocumentVersion schema and deployed DB baseline unavailable. |
| React progress | PARTIAL | XHR byte progress exists; acceptance/idempotency/retry state machine incomplete. |
| React Document Library refresh | PARTIAL (legacy) | Existing page refreshes legacy list after upload. |
| Workspace upload/download security | BLOCKED | Current helper does not enforce target action roles. |
| Test storage/provider coverage | NOT IMPLEMENTED | No port/test adapter/provider conformance suite. |
| End-to-end acceptance flow | NOT VERIFIED | No runtime environment, DB or object store was connected; no tests executed. |
| Production data safety | CONFIRMED | No production database/object storage operation was performed. |

## 8. Change record

This task adds this report only. No Java/Python/React source, dependency manifest, migration, Docker configuration, storage bucket, object or database was changed. No production file was deleted or overwritten.

**Final status: BLOCKED — resume after PI.1 schema/DocumentVersion and Workspace authorization prerequisites, and explicit object-storage provider approval.**
