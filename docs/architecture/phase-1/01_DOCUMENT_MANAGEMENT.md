# P1.1 — DOCUMENT MANAGEMENT ARCHITECTURE

> Phase 1 — Document Intelligence & Parsing Foundation  
> Task P1.1 — Document Management Architecture  
> Status: DESIGN PROPOSAL. Chưa triển khai code hoặc database migration.  
> Baseline: đọc các tài liệu Phase 0 và source được liệt kê ở §2 trên branch feature/phase-1-document-management, ngày 29/12/2026.

## 1. Objective

Thiết kế bounded context Document Management có một nguồn sự thật cho document metadata, ownership, version và lifecycle; giữ parsing/indexing ở Python RAG Service; cung cấp public API cho React qua Spring Boot; tương thích có kiểm soát với API hiện tại.

### In scope
- Document CRUD, metadata, versioning, upload/download/preview.
- Workspace association và resource-level authorization.
- Archive, restore, soft delete, processing status.
- Durable processing job integration với Python.
- React Document Library, detail, upload, preview, metadata, version history.
- PostgreSQL schema evolution và storage abstraction.

### Out of scope
- Parser/OCR/chunking/embedding implementation (thiết kế chi tiết ở task tiếp theo).
- React gọi trực tiếp Python hoặc Object Storage.
- Python quản lý business metadata, workspace membership hoặc document lifecycle.
- Message broker, generic workflow engine, plugin/MCP dependency.
- Code, dependency, configuration hoặc database migration trong task thiết kế này.

## 2. Current Source Analysis

### 2.1 Evidence inspected

| Source | Verified current behavior | Impact |
|---|---|---|
| backend/.../entity/Document.java | documents entity có UUID, filename, fileType, fileSizeBytes, fileSizeFormatted, storagePath, courseCode, Workspace FK, DocumentStatus, chunkCount, createdAt. | Reuse entity concept; chưa có version, archive/delete timestamp, updatedAt hoặc custom metadata rõ ràng. |
| entity/DocumentStatus.java | PENDING, UPLOADED, PROCESSING, READY, FAILED, NEEDS_OCR. | Giữ mapping legacy; không thay enum persisted ngay. |
| entity/Workspace.java | UUID, owner, archived flag và workspace metadata. | Reuse workspace làm tenant boundary. |
| entity/WorkspaceMember.java | Unique workspace/user membership, role. | Reuse membership nhưng phải enforce role. |
| entity/RagDocument.java | Backend JPA catalog keyed by documentId; sourcePath, checksum, status, jobId, chunkCount. | Xem là legacy RAG projection, không phải document identity thứ hai. |
| entity/RagIngestJob.java | JPA entity có documentId, sourcePath, checksum, status, attempts, progress, timestamps. Comment nói RAG tạo/chạy job. | Mâu thuẫn với target Phase 0: Spring sở hữu durable job state. Cần reconcile trước implementation. |
| controller/academyhub/AcademyDocumentController.java | /api/documents hỗ trợ upload, import-url, create, get/list, download, preview, ingest-status, PATCH, DELETE. | Giữ làm compatibility adapter trong migration. |
| service/interfaces/DocumentService.java | Có upload/importUrl/create/get/list/loadAsResource/update/syncIngestStatus/delete. | Reuse use cases, phân tách orchestration và adapter. |
| service/impl/DocumentServiceImpl.java | Ghi local filesystem từ app.storage.upload-dir; lưu Document; gọi RAG trong upload với file bytes; load file từ storagePath; update cho phép status/storagePath; delete gọi RAG, xóa file và row DB. | Cần storage port, async job, soft delete, compensation và DTO allowlist. |
| rag/RagWorkspaceAccess.java | Kiểm tra owner hoặc membership existence và document thuộc workspace; không kiểm tra role. | Blocker bảo mật: membership existence không đủ để cấp upload/update/delete. |
| DocumentCreateRequest / DocumentUpdateRequest | Public request DTO có storagePath; update còn nhận status và chunkCount. | Client không được phép set storage path hoặc lifecycle. |
| frontend/src/api/documents.js | Có list, get, upload, XHR progress, ingest status, import URL, create, delete, preview và download. | Reuse API module và upload progress, không viết lại. |
| docs/architecture/00–11 | Phase 0 mô tả Spring ownership, Python parsing, legacy filesystem, job/storage/authorization gaps và target contracts. | Thiết kế phải giữ Observed khác Proposed. |

Review này là focused source review, không phải full clone, exhaustive audit, runtime/security test. Không chạy build hoặc test.

### 2.2 REUSE / REFACTOR / EXTEND / CREATE / REMOVE

| Classification | Component | Decision |
|---|---|---|
| REUSE | Document, Workspace, WorkspaceMember, DocumentRepository | Giữ UUID và quan hệ hiện tại; migration additive. |
| REFACTOR | DocumentServiceImpl, AcademyDocumentController | Tách use case, authorization, storage và RAG dispatch. |
| REUSE + EXTEND | RagServiceClient | Giữ internal adapter; thêm typed/versioned processing contract. |
| REFACTOR | RagDocument, RagIngestJob | Giữ legacy data, thống nhất state ownership và migration mapping. |
| REUSE for local only | Local filesystem | Đưa sau FileStoragePort; không dùng local absolute path làm contract. |
| REUSE + EXTEND | frontend documentApi và preview stack | Bổ sung API/UI, không tạo feature song song. |
| REFACTOR | RagWorkspaceAccess | Thay bằng permission policy theo action, resource, role. |
| CREATE | DocumentVersion, FileStoragePort, lifecycle policy | Bổ sung khi schema/API đã được duyệt. |
| CREATE | DocumentAsset | Required catalog for immutable normalized output and extracted assets; binary remains in private Object Storage. |
| REMOVE after migration | Public storagePath/status mutation | Gỡ sau khi FE/client đã chuyển đổi và dữ liệu backfill hoàn tất. |

### 2.3 Current gaps

1. Không có document versioning; upload thay thế file không lưu lịch sử.
2. Document không có soft-delete/archive lifecycle; delete hiện xóa file và DB row.
3. storagePath là local path và có thể được trả qua DocumentResponse.
4. Upload gọi Python ngay trong request, coupling upload acceptance với RAG availability.
5. Các endpoint dùng requireReadAccess; helper chỉ kiểm tra membership existence, không kiểm tra role.
6. Client có thể gửi status, chunkCount và storagePath trong update DTO.
7. Entity comment của RagIngestJob mâu thuẫn với ownership target trong Phase 0.
8. Delete có thể lỗi giữa chừng khi RAG, filesystem hoặc DB gặp sự cố.
9. List API hiện chưa có pagination và filter/sort đầy đủ.

## 3. Architecture Design

### 3.1 Ownership

| Concern | Owner | Rule |
|---|---|---|
| Document identity, metadata, workspace, lifecycle, versions | Spring Boot Document domain | Chỉ application service được ghi. |
| User/workspace/member/role | Spring Identity/Workspace domains | Document gọi authorization policy; không duplicate membership. |
| Original binary | Object Storage qua Spring-owned FileStoragePort | Private object; backend sở hữu metadata và object reference. |
| Processing job state | Spring Boot Job domain | Spring là source of truth; Python thực thi job. Cần reconcile source hiện tại. |
| Parsing, OCR, layout, normalized output | Python RAG Service | Python trả kết quả; không tự sửa Document metadata. |
| Chunks và vector/BM25 | Knowledge/RAG | Derived từ một document version cụ thể. |
| UI state | React | Không phải authorization authority. |

### 3.2 Architecture diagram

~~~mermaid
flowchart LR
  FE[React Document Library] -->|JWT REST| API[Spring REST API]
  API --> APP[Document Application Services]
  APP --> AUTH[Workspace Authorization Policy]
  APP --> DOC[Document Domain]
  APP --> JOB[Processing Job Service]
  DOC --> PG[(PostgreSQL)]
  JOB --> PG
  APP --> PORT[FileStoragePort]
  PORT --> OBJ[(Private Object Storage)]
  JOB --> DISPATCH[Processing Dispatch Adapter]
  DISPATCH --> PY[Python FastAPI]
  PY -->|read exact version object| OBJ
  PY -->|authenticated result callback| JOB
  PY --> DER[Derived Assets Storage]
  PY --> IDX[Knowledge Index Adapter]
  IDX --> VEC[(Vector and BM25)]
~~~

Rules:
- Browser chỉ gọi Spring.
- Python chỉ nhận lệnh nội bộ có service authentication và scoped context.
- Python đọc đúng source object của documentVersionId trong job, không tự chọn object key.
- Python ghi derived assets vào version/job-scoped prefix và gửi reference về Spring.
- Python không ghi documents, document_versions, workspace_members hoặc job state trực tiếp.
- Preview/download phải qua Spring authorization.
- MCP không nằm trên critical path của CRUD/upload.

### 3.3 Backend component design

Target logical package, không phải yêu cầu big-bang package rewrite:

~~~text
com.knowledgehub.document
├── presentation
│   ├── DocumentController
│   ├── DocumentVersionController
│   └── dto
├── application
│   ├── DocumentUploadService
│   ├── DocumentCommandService
│   ├── DocumentQueryService
│   ├── DocumentLifecycleService
│   └── port
│       ├── FileStoragePort
│       └── ProcessingDispatchPort
├── domain
│   ├── Document
│   ├── DocumentVersion
│   ├── DocumentAsset
│   ├── DocumentStatus
│   └── DocumentPolicy
└── infrastructure
    ├── persistence
    ├── storage
    └── rag
~~~

| Component | Responsibility |
|---|---|
| DocumentController | HTTP mapping, DTO validation, principal extraction, status code. |
| DocumentUploadService | Validate file, authorize workspace, store object, create document/version/job consistently. |
| DocumentCommandService | Metadata update, archive, restore, soft delete, version promotion. |
| DocumentQueryService | Workspace-scoped detail, page, filter, sort, version history. |
| DocumentLifecycleService | Validate state transitions; no client-supplied status. |
| WorkspaceAuthorizationService | Check action permission using persisted resource → workspace → membership role. |
| FileStoragePort | Put/get/head/delete/stream by opaque key. |
| ProcessingDispatchPort | Dispatch job referencing immutable documentVersionId/source reference. |
| ProcessingJobService | Job state, attempts, retry/cancel/reconciliation. |
| Python adapter | Execute processing; report results only. |

### 3.4 Transaction boundaries

| Use case | DB transaction | External effect |
|---|---|---|
| Upload | Store object first; then DB transaction creates Document + Version + Job/dispatch intent. Compensate object if DB commit fails. | Object storage, dispatch |
| Metadata update | One DB transaction with optimistic row version. | None |
| New version | Store immutable object; DB transaction creates version, moves current pointer, creates processing job. Compensate orphan object on failure. | Object storage, dispatch |
| Archive/restore | One DB transaction and audit event. | Optional job cancellation |
| Delete | Transaction marks deleted and records cleanup intent. | Async cleanup of assets/source according to retention |
| Download | Resolve resource and authorize; then stream object. | Object storage GET |
| Processing callback | Validate job/version/attempt/idempotency then apply transition in one transaction. | None |

Never hold a DB transaction while streaming a large upload or waiting for Python. Use durable job polling/outbox; no broker is required for this phase.

## 4. Data Model

### 4.1 Concepts

- **Document:** stable logical identity within one workspace. Owns title, description, metadata, lifecycle, archive/delete state and current version pointer.
- **DocumentVersion:** immutable snapshot of uploaded bytes/source. New upload creates new version; metadata-only edit does not.
- **DocumentAsset:** derived output tied to a version and processing job: preview, extracted image, OCR text, normalized JSON, table.
- **DocumentMetadata:** typed columns for stable searchable fields plus bounded JSONB for sparse custom attributes.
- **ProcessingJob:** durable record for processing a specific version. Backend owns job state; Python owns execution.

### 4.2 ERD

~~~mermaid
erDiagram
  WORKSPACES ||--o{ DOCUMENTS : contains
  USERS ||--o{ WORKSPACES : owns
  WORKSPACES ||--o{ WORKSPACE_MEMBERS : grants
  USERS ||--o{ WORKSPACE_MEMBERS : joins
  DOCUMENTS ||--|{ DOCUMENT_VERSIONS : has
  DOCUMENTS ||--o{ RAG_INGEST_JOBS : schedules
  DOCUMENT_VERSIONS ||--o{ RAG_INGEST_JOBS : processed_by
  DOCUMENT_VERSIONS ||--o{ DOCUMENT_ASSETS : produces
  USERS ||--o{ DOCUMENTS : creates
~~~

Existing: users, workspaces, workspace_members, documents, rag_documents, rag_document_chunks, rag_ingest_jobs. Add document_versions and document_assets as the canonical immutable version/derived-artifact catalog. Reconcile and extend rag_ingest_jobs; do not create a duplicate processing_jobs table.

### 4.3 Table proposals

#### documents — existing, additive changes

| Column | Type / rule |
|---|---|
| id | uuid PK; preserve current IDs |
| workspace_id | uuid FK NOT NULL; immutable |
| created_by | uuid FK users; nullable for legacy backfill, required for new records |
| title | varchar(255); default from filename |
| description | text nullable |
| status | varchar(24); canonical document state, backend-owned |
| current_version_id | uuid FK document_versions; nullable during backfill |
| metadata | jsonb NOT NULL DEFAULT {} |
| course_code | varchar(50); retain Academy compatibility |
| archived_at, deleted_at | timestamptz nullable |
| created_at, updated_at | timestamptz |
| row_version | bigint optimistic lock |

Keep storage_path only as a legacy migration field. Do not return it in public DTOs.

#### document_versions — proposed

| Column | Type / rule |
|---|---|
| id | uuid PK |
| document_id | uuid FK documents NOT NULL |
| version_number | integer; unique(document_id, version_number), starts at 1 |
| original_filename | varchar(255), sanitized |
| media_type | varchar(127), detected not trusted from browser |
| extension | varchar(20), normalized |
| size_bytes | bigint >= 0 |
| checksum_sha256 | char(64) |
| storage_provider | varchar(30), e.g. local or s3 |
| storage_key | varchar(1024), opaque, never absolute path |
| storage_state | STAGED/AVAILABLE/DELETE_PENDING/DELETED; processing outcome is derived from Jobs |
| created_by | uuid FK users |
| created_at | timestamptz immutable |
| retention_until | timestamptz nullable |

A version's binary and checksum are immutable. Replacing bytes creates a new row.

#### document_assets — required relational asset catalog

| Column | Type / rule |
|---|---|
| id | uuid PK |
| document_version_id | uuid FK document_versions |
| job_id | existing job ID/reference |
| asset_type | PAGE_PREVIEW, EXTRACTED_IMAGE, OCR_TEXT, NORMALIZED_DOCUMENT, TABLE |
| storage_key | opaque object key |
| media_type, size_bytes, checksum_sha256 | asset metadata |
| metadata | jsonb, e.g. page index, dimensions, table coordinates |
| created_at | timestamptz |

Create in the additive database migration. It catalogs immutable NORMALIZED_DOCUMENT artifacts and extracted assets; binary bytes remain in private Object Storage. Python supplies a manifest; Spring verifies and registers rows before Job completion.

#### document_metadata — do not create initially

A separate EAV table is not justified by current requirements. Use documents.metadata JSONB and explicit columns for fields needing filtering/sorting. Revisit only when metadata schema governance, per-key indexing or independent audit/query needs are proven.

#### Existing tables

- workspaces and workspace_members: reuse unchanged; membership role is evaluated by policy.
- rag_documents: legacy processing/catalog projection; not a second business Document.
- rag_document_chunks: derived chunk catalog; target must reference documentVersionId.
- rag_ingest_jobs: extend/reconcile instead of duplicating job table.

### 4.4 Constraints and indexes

- UNIQUE(document_id, version_number).
- Index documents(workspace_id, deleted_at, archived_at, updated_at DESC).
- Index documents(workspace_id, status, updated_at DESC).
- Index document_versions(document_id, version_number DESC).
- Index document_assets(document_version_id, asset_type).
- RESTRICT physical deletion of source versions until cleanup/retention checks pass.
- Workspace is the security/tenant boundary. Legacy Project/course identifiers remain metadata or compatibility references until an explicit, data-verified mapping is approved; never infer Project = Workspace.
- Optimistic locking on metadata edits and version promotion.
- JSON metadata size/depth bounded; reject reserved keys status, workspaceId, storageKey, ownerId.

## 5. Document Lifecycle

### 5.1 Canonical Document lifecycle

Document status describes lifecycle/availability only. It MUST NOT mirror a processing Job or worker stage.

| State | Meaning | Allowed next states |
|---|---|---|
| ACTIVE | Document exists and is available subject to Workspace authorization; processing state comes from its latest applicable Job | ARCHIVED, DELETED |
| ARCHIVED | Hidden from active library; source and derived artifacts retained; reversible before purge | ACTIVE, DELETED |
| DELETED | Soft-deleted and unavailable to normal reads; cleanup/retention pending | No user transition |

`Document.status` is limited to `ACTIVE`, `ARCHIVED`, `DELETED`. Upload/processing readiness is a projection from the current `DocumentVersion` and its latest applicable Job.

### 5.2 Document lifecycle transitions

~~~mermaid
stateDiagram-v2
  [*] --> ACTIVE: Document + first Version accepted
  ACTIVE --> ARCHIVED: archive
  ARCHIVED --> ACTIVE: restore before purge
  ACTIVE --> DELETED: soft delete
  ARCHIVED --> DELETED: soft delete
  DELETED --> [*]
~~~

A new version or reprocess does not change `Document.status`; it creates an immutable version or Job and changes the processing projection only.

### 5.3 Invariants

1. Only backend application services change `Document.status`.
2. Every processing Job references exactly one immutable `documentVersionId`.
3. A late callback for an old version/Job cannot overwrite the current version's processing projection.
4. Archive does not delete source bytes or derived assets.
5. Restore is allowed only before retention purge.
6. Deleted documents are excluded from list, search, preview, download and new processing.
7. Progress, attempts, stage, retry timing and processing errors belong to Job, not Document.
8. Retry creates a new Job linked by `replayOfJobId`; it does not mutate Document status or reopen a terminal Job.
9. Physical purge is a separate retention operation.
10. Workspace association cannot be changed through metadata PATCH.

### 5.4 Legacy status mapping

| Existing value | Target Document lifecycle / projection | Migration |
|---|---|---|
| UPLOADED | Document ACTIVE; version storage state AVAILABLE; no processing projection yet | Preserve source and infer version |
| PENDING | Document ACTIVE; map to associated Job if one exists | Reconcile Job; do not persist as Document status |
| PROCESSING | Document ACTIVE; Job RUNNING or QUEUED as verified | Reconcile lease/attempt |
| READY | Document ACTIVE; processing projection COMPLETED | Legacy API adapter may continue returning READY |
| FAILED | Document ACTIVE; processing projection FAILED | Preserve Job/error history where available |
| NEEDS_OCR | Document ACTIVE; processing projection FAILED with terminal OCR_REQUIRED under the current profile; a later reprocess may use a profile with OCR enabled | Preserve legacy value in compatibility adapter |
| ARCHIVED / DELETED | Same lifecycle state | Map only when legacy evidence exists |

`DocumentVersion` stores immutable source metadata and storage state; it does not duplicate the Job state machine. Processing outcome is resolved from Jobs.

### 5.5 Transition authorization

- Upload/new version: document:upload / document:update.
- Metadata edit: document:update.
- Archive/restore: document:archive / document:restore.
- Delete: document:delete.
- Retry: job:retry plus document permission.
- Worker callback: service identity + job/version/attempt binding, never user JWT.

## 6. REST API Contract

### 6.1 Compatibility

Current public routes use /api/documents/**. Keep them as adapters during migration. New target contract uses /api/v1. Spring remains the only public API gateway.

### 6.2 Conventions

- Workspace, Document, DocumentVersion and Asset IDs use UUID strings; Job IDs remain opaque strings compatible with the existing `rag_ingest_jobs.id varchar(64)`. Timestamps use ISO-8601 UTC.
- Pagination page=0-based, size default 20/max 100.
- Allowlisted sort fields only.
- Error envelope target: `{ success: false, error: { code, message, details }, requestId }`; response header `X-Request-ID` carries the same UUID. See [P1.13](13_API_ERROR_AND_CORRELATION_CONTRACT.md).
- Idempotency-Key on upload and retryable create.
- Never expose storage path/key, absolute path, parser stack trace or secret.
- WorkspaceId in path is a selector, not proof of permission.

### 6.3 Endpoint summary

| Method | Endpoint | Purpose | Permission |
|---|---|---|---|
| POST | /api/v1/workspaces/{workspaceId}/documents | Upload/new version | document:upload |
| GET | /api/v1/workspaces/{workspaceId}/documents | List/filter/sort/page | document:read |
| GET | /api/v1/documents/{documentId} | Detail | document:read |
| PATCH | /api/v1/documents/{documentId} | Metadata only | document:update |
| POST | /api/v1/documents/{documentId}/archive | Archive | document:archive |
| POST | /api/v1/documents/{documentId}/restore | Restore | document:restore |
| DELETE | /api/v1/documents/{documentId} | Soft delete | document:delete |
| GET | /api/v1/documents/{documentId}/versions | Version history | document:read |
| GET | /api/v1/documents/{documentId}/versions/{versionId} | Version detail | document:read |
| GET | /api/v1/documents/{documentId}/download | Download current | document:download |
| GET | /api/v1/documents/{documentId}/versions/{versionId}/download | Download historical version | document:download |

### 6.4 Upload

POST /api/v1/workspaces/{workspaceId}/documents  
Content-Type: multipart/form-data

Fields: file (required), title (optional max 255), description (optional max 4000), metadata (optional JSON object). Idempotency-Key is a header.

Validation:
- File non-empty; configured max size and quota.
- Extension allowlist plus detected media type/magic bytes; do not trust browser Content-Type.
- Normalize filename; reject path separators/control chars.
- Validate permission before storage write and recheck before DB commit.
- Reject unsupported/encrypted/corrupt files under current policy.
- Malware scan/quarantine is a production gate if scanner is provisioned.
- Never accept storagePath, storageKey, status, workspaceId in body.

202 Accepted response:

~~~json
{
  "document": {
    "id": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
    "workspaceId": "cc7cda21-13a4-4a0e-9f40-2a72b8d6f301",
    "title": "Architecture Notes",
    "filename": "architecture-notes.pdf",
    "status": "ACTIVE",
    "currentVersion": {
      "id": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
      "versionNumber": 1,
      "mediaType": "application/pdf",
      "sizeBytes": 482910
    },
    "createdAt": "2026-12-29T03:00:00Z"
  },
  "job": {
    "id": "job_opaque_id",
    "status": "QUEUED",
    "statusUrl": "/api/v1/jobs/job_opaque_id"
  }
}
~~~

Upload returns once the original is stored and a durable job exists; it does not wait for parsing.

### 6.5 List

GET /api/v1/workspaces/{workspaceId}/documents?page=0&size=20&sort=updatedAt,desc&status=ACTIVE&processingStatus=COMPLETED&fileType=pdf&q=architecture

Response:

~~~json
{
  "items": [{
    "id": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
    "title": "Architecture Notes",
    "filename": "architecture-notes.pdf",
    "fileType": "pdf",
    "sizeBytes": 482910,
    "status": "ACTIVE",
    "processingStatus": "COMPLETED",
    "currentVersionNumber": 2,
    "createdAt": "2026-12-29T03:00:00Z",
    "updatedAt": "2026-12-29T03:30:00Z"
  }],
  "page": 0,
  "size": 20,
  "totalElements": 1,
  "totalPages": 1,
  "hasNext": false
}
~~~

Invalid page/size/sort/filter returns 400. Normal library excludes archived/deleted unless explicit archive view.

### 6.6 Detail

GET /api/v1/documents/{documentId}

Returns title, description, metadata, workspaceId, status, currentVersion summary, timestamps and latest processing summary. Excludes object keys/paths and internal stack traces. 401 unauthenticated, 403 unauthorized, 404 absent or concealed cross-tenant resource.

### 6.7 Metadata update

PATCH /api/v1/documents/{documentId}

~~~json
{
  "title": "Architecture Notes — revised",
  "description": "System design reference",
  "metadata": {
    "category": "engineering",
    "language": "vi",
    "department": "platform"
  }
}
~~~

Only title, description and allowed metadata keys are writable. Reject filename, mediaType, size, checksum, storage key, workspaceId, status, chunkCount and createdBy. Use If-Match/rowVersion; stale update returns 409. Replacing bytes creates a new version, not metadata PATCH.

### 6.8 Archive, restore and delete

- POST /api/v1/documents/{id}/archive: optional reason; 200 returns ARCHIVED + archivedAt.
- POST /api/v1/documents/{id}/restore: 200 restores previous lifecycle snapshot; 409 if purge has started/completed.
- DELETE /api/v1/documents/{id}: soft delete. Recommended 202 with cleanup job id; repeated delete is idempotent. Physical purge follows retention policy.

### 6.9 Version history and download

GET /api/v1/documents/{id}/versions returns version id, versionNumber, filename, size, checksum, createdAt, createdBy, isCurrent.  
GET /api/v1/documents/{id}/versions/{versionId} returns one version record.

GET /api/v1/documents/{id}/download and version download stream bytes after authorization. Use safe Content-Disposition, detected Content-Type and X-Content-Type-Options: nosniff. Do not redirect to public bucket. If signed URLs are introduced later, generate only after authorization, bind to exact object/version and use short TTL.

### 6.10 Error contract

| HTTP | Code | Condition |
|---:|---|---|
| 400 | VALIDATION_ERROR | Invalid form, metadata, filter or sort |
| 401 | UNAUTHENTICATED | Missing/invalid/expired JWT |
| 403 | FORBIDDEN | Lacks action permission |
| 404 | DOCUMENT_NOT_FOUND | Absent or concealed cross-tenant resource |
| 409 | VERSION_CONFLICT | Stale rowVersion/current version |
| 409 | INVALID_STATE_TRANSITION | Invalid archive/restore/retry |
| 413 | FILE_TOO_LARGE | Configured limit exceeded |
| 415 | UNSUPPORTED_MEDIA_TYPE | Unsupported or mismatched type |
| 422 | FILE_REJECTED | Corrupt/encrypted/policy rejected |
| 429 | RATE_LIMITED | Quota/rate exceeded |
| 500 | INTERNAL_ERROR | Unexpected error, no stack trace |
| 502/503 | PROCESSING_UNAVAILABLE | Dispatch unavailable; durable job remains recoverable |

All errors include requestId where available. Never return local paths, object keys, raw content or secrets.

## 7. Integration Flow

### 7.1 Upload and enqueue

~~~mermaid
sequenceDiagram
  autonumber
  actor User
  participant FE as React
  participant BE as Spring API
  participant AUTH as Workspace Policy
  participant OBJ as Object Storage
  participant DB as PostgreSQL
  participant JOB as Job Dispatcher
  participant PY as Python FastAPI

  User->>FE: Select file and workspace
  FE->>BE: POST multipart + JWT + Idempotency-Key
  BE->>AUTH: authorize document:upload
  AUTH-->>BE: allow or deny
  BE->>BE: validate file policy
  BE->>OBJ: PUT immutable source object
  OBJ-->>BE: opaque reference + checksum
  BE->>DB: transaction Document + Version + Job/dispatch intent
  DB-->>BE: committed
  BE-->>FE: 202 Document + Job
  JOB->>PY: dispatch version-scoped request
  PY->>OBJ: read exact source version
  PY->>PY: parse and normalize (P1.2)
  PY->>OBJ: write derived assets if required
  PY->>BE: authenticated callback + job/version idempotency
  BE->>DB: validate version/attempt and transition
  FE->>BE: poll document/job status
  BE-->>FE: latest state and progress
~~~

If object write succeeds but DB transaction fails, compensate by deleting object or recording orphan cleanup. If dispatch fails after DB commit, keep job durable and retry/reconcile; never report processing complete.

### 7.2 Download

~~~mermaid
sequenceDiagram
  actor User
  participant FE as React
  participant BE as Spring API
  participant DB as PostgreSQL
  participant AUTH as Workspace Policy
  participant OBJ as Object Storage
  User->>FE: Download document/version
  FE->>BE: GET download + JWT
  BE->>DB: resolve document, workspace and version
  BE->>AUTH: authorize document:download
  AUTH-->>BE: allow or deny
  BE->>OBJ: stream exact object
  OBJ-->>BE: byte stream
  BE-->>FE: binary + safe headers
~~~

### 7.3 Callback consistency

Document state is the user-facing aggregate projection; Job state describes one execution. One document may have multiple jobs over time. A late callback for version 1 must never overwrite current version 2.

## 8. Frontend Design

### 8.1 Page and route

Target route: /workspaces/:workspaceId/documents. Integrate into existing Sources/Workspace navigation if that is the established UX; do not create duplicate library pages.

### 8.2 Component hierarchy

~~~text
DocumentLibraryPage
├── DocumentLibraryHeader
│   ├── Breadcrumbs
│   ├── UploadButton
│   └── ViewModeToggle
├── DocumentLibraryToolbar
│   ├── SearchInput
│   ├── StatusFilter
│   ├── FileTypeFilter
│   ├── SortSelect
│   └── ClearFilters
├── DocumentLibraryContent
│   ├── DocumentTable
│   │   ├── DocumentRow
│   │   ├── DocumentStatusBadge
│   │   ├── DocumentVersionCell
│   │   └── DocumentActionsMenu
│   ├── DocumentGrid / DocumentCard
│   ├── DocumentEmptyState
│   ├── DocumentLoadingState
│   └── DocumentErrorState
├── DocumentUploadDialog
│   ├── FileDropzone
│   ├── UploadQueue
│   └── UploadProgressItem
└── DocumentDetailDrawer or DocumentDetailPage
    ├── DocumentPreview
    ├── DocumentMetadataForm
    ├── DocumentStatusTimeline
    ├── DocumentVersionHistory
    └── DocumentActions
~~~

### 8.3 State management

- Server state follows existing frontend data-fetching conventions; inspect hooks/context before adding a library.
- Query identity includes workspaceId, filters and page.
- Local state: search draft, filters, sort, view mode, dialog, selected row.
- Upload state per file: queued/uploading/accepted/failed/cancelled, byte progress and AbortController.
- Server processing status is separate from byte-upload progress.
- Poll only active jobs; back off and stop on terminal state.
- Optimistic metadata patch only with rowVersion; archive/restore/delete reconcile server response.
- Map error codes to actionable messages; preserve filters on retry.
- Dialog/table/actions must be keyboard accessible; status must not rely on color alone.

### 8.4 UI states

| State | Behavior |
|---|---|
| Empty | Explain supported formats and show upload CTA |
| Loading | Skeleton rows/cards |
| Uploading | Per-file progress and cancel |
| PENDING | Show queued badge |
| PROCESSING | Show processing badge and job progress |
| PROCESSED | Preview/download actions |
| FAILED | Safe error summary and retry if permitted |
| ARCHIVED | Hidden from active list; available in archive view |
| DELETED | Hidden from normal library |
| Network error | Retry state; retain search/filter |
| 403 | Hide known unavailable actions, still handle server denial |

### 8.5 Actions

Open detail/preview; download current or historical version; edit title/description/metadata; upload new version; view version history; archive/restore; delete with retention confirmation; retry via job endpoint, never by PATCHing status.

## 9. Security Considerations

1. Resolve Document by ID, derive workspace from persisted relationship, then authorize action.
2. Define role mapping for OWNER/EDITOR/MEMBER/VIEWER. Current helper checks membership existence only.
3. Separate document:read, download, create, update, archive, restore, delete and job:retry.
4. Scope list, detail, version, download, preview, assets, jobs and callbacks to same workspace.
5. Private bucket, opaque object keys, least-privilege credentials, no public ACL.
6. Enforce max bytes at gateway and application; allowlist extension; inspect magic bytes; normalize filename; defend parser from archive bombs/page-count exhaustion.
7. Sandbox untrusted HTML/SVG or force attachment; CSP and nosniff.
8. Python accepts authenticated backend dispatch and scoped object access only; fail closed if service secret is absent outside local development.
9. Authenticate callbacks; bind jobId, documentVersionId, attempt/lease token; make idempotent and reject stale/replayed result.
10. Audit upload, new version, metadata update, archive, restore, delete, retry and permission denial without logging document contents.
11. Purge only after retention, legal-hold and reference checks.
12. Never log secrets, raw contents, signed URLs or sensitive metadata.

### 9.1 Target role matrix

| Action | OWNER | EDITOR | MEMBER | VIEWER |
|---|:---:|:---:|:---:|:---:|
| List/read metadata | ✓ | ✓ | ✓ | ✓ |
| Preview/download | ✓ | ✓ | ✓ | ✓ |
| Upload/new version | ✓ | ✓ | configurable | — |
| Edit metadata | ✓ | ✓ | — | — |
| Archive/restore | ✓ | ✓ | — | — |
| Delete | ✓ | configurable | — | — |
| Retry | ✓ | ✓ | own uploads if enabled | — |

This is a target policy, not current implementation. Confirm MEMBER semantics before coding. Global ADMIN is not automatically a normal workspace member; support access must be explicit and audited.

## 10. Error Handling

| Failure | Backend | Frontend/recovery |
|---|---|---|
| Invalid type | 415 UNSUPPORTED_MEDIA_TYPE | Explain supported format |
| Too large/quota | 413/429 | Show limit; no automatic retry |
| Object storage down before DB commit | 503; no Document | Retry with same idempotency key |
| DB failure after object PUT | Compensate or orphan cleanup | Safe retry |
| Python unavailable after job persisted | Keep job queued/recoverable | Show delayed processing |
| Parser rejects file | Job failed with safe errorCode | Explain remediation |
| Permission revoked mid-upload | Recheck before commit | 403; no retry |
| Stale metadata edit | 409 | Refresh and resolve |
| Invalid state action | 409 | Refresh status |
| Missing object | Internal storage error + alert | File unavailable/recovery |
| Cleanup failure | Keep DELETED tombstone; retry cleanup | Do not resurrect |
| Duplicate callback | Idempotent no-op | No duplicate state change |
| Stale callback | Ignore/reject and audit | Current version unchanged |

## 11. Testing Strategy

### Backend unit
- All allowed/forbidden state transitions.
- Version numbering, immutable object reference and current pointer.
- Metadata reserved keys/size/depth.
- Every role × action permission.
- Filename normalization, extension and media type checks.

### Backend integration
- Upload creates one Document, Version and durable Job.
- Idempotency-Key prevents duplicates.
- Storage/DB failure compensation.
- Workspace list isolation and IDOR tests for detail/version/download/archive/restore/delete/retry.
- Concurrent metadata update returns 409 on stale rowVersion.
- Old-version callback cannot mutate current state.
- Archive/restore/delete idempotency and audit.
- No object key/path in API responses.

### Contract and frontend
- Spring DTOs match documented schemas.
- Legacy /api/documents adapter maps statuses correctly.
- Python dispatch/callback validates jobId, versionId, attempt, requestId.
- FE loading/empty/error/populated, filters, pagination, upload progress/cancel, polling stop, metadata conflict, version history, archive/restore/delete, accessibility.

### E2E / infrastructure
- Browser → Spring → PostgreSQL → object storage → Python → callback → UI.
- Multi-worker concurrency; worker crash; duplicate callback; DB/storage/Python outage.
- Cross-container access does not rely on container-local path.
- Retention cleanup preserves referenced objects.

## 12. Implementation Priority

| Priority | Work | Classification | Exit criteria |
|---|---|---|---|
| P0 | Reconcile RagIngestJob ownership and API | REFACTOR | One durable state owner |
| P0 | Role-aware resource authorization | REFACTOR | Approved permission matrix + isolation tests |
| P0 | Remove client writable storagePath/status/chunkCount | REFACTOR | DTO allowlist tests |
| P0 | Freeze Document vs Job states and legacy mapping | EXTEND | Contract approved |
| P1 | FileStoragePort + local adapter | CREATE | Existing local behavior preserved behind interface |
| P1 | Version table and immutable version workflow | CREATE | Backfill/rollback plan |
| P1 | Metadata JSONB, title, description, updatedAt, rowVersion | EXTEND | Validation and search rules approved |
| P1 | Upload orchestration + durable dispatch | REFACTOR/EXTEND | No synchronous parse dependency |
| P1 | Archive/restore/soft delete + cleanup | EXTEND | Retention policy approved |
| P1 | Paginated list, filters, version APIs | EXTEND | Public contract frozen |
| P1 | React library/detail/version UI | EXTEND | FE calls Spring only |
| P2 | S3-compatible adapter and derived assets | CREATE | Deployment and lifecycle policy approved |
| P2 | Remove legacy path/status fields/routes | REMOVE | Migration and deprecation complete |

## 13. Open Questions and Risks

| ID | Question | Proposed default |
|---|---|---|
| OQ-01 | Does every Academy Project map to a Workspace? | Resolved for Phase 1: Workspace is the security tenant; legacy Project/course IDs remain metadata/compatibility references. No automatic mapping or authorization equivalence. A future mapping requires data evidence and ADR. |
| OQ-02 | What can MEMBER do? | Read-only initially unless product approves upload/chat. |
| OQ-03 | Who creates/reserves RagIngestJob today? | Backend creates/owns job; Python claims/executes via authenticated API, pending source contract reconciliation. |
| OQ-04 | Create document_assets in P1.1 or P1.2? | Resolved: create the relational catalog in Phase 1 migration; P1.4/P1.5 define the artifact and asset manifest contract. |
| OQ-05 | Local FS, shared volume or MinIO for integration? | Local adapter for unit/dev; shared object storage for multi-container tests; private S3-compatible for production. |
| OQ-06 | Max file size, quota and retention duration? | Configurable policy; product/ops must approve values. |
| OQ-07 | Does archive cancel active processing? | Request cancellation, retain job history. |
| OQ-08 | Is delete reversible? | Soft delete with retention window; purge is separate. |
| OQ-09 | Is NEEDS_OCR a failure or queued subtask? | Preserve legacy mapping until P1.2 OCR flow is defined. |
| OQ-10 | Need standalone document_metadata table? | No, use JSONB + typed columns initially. |

Risks: storage migration data loss, stale callback changing current state, cross-workspace IDOR, duplicate processing, orphan objects, legacy status mismatch, and premature schema design before P1.2 normalized schema is frozen.

## 14. Architecture Decisions

| ADR | Decision | Reason |
|---|---|---|
| P1.1-ADR-01 | Spring owns Document metadata, lifecycle, versions and authorization. | Matches Phase 0 public gateway and business ownership. |
| P1.1-ADR-02 | Original binary is immutable per DocumentVersion via FileStoragePort. | Reproducibility, audit and reprocessing. |
| P1.1-ADR-03 | No separate document_metadata EAV table initially. | Avoid unnecessary schema/query complexity. |
| P1.1-ADR-04 | Document and ProcessingJob use separate state machines. | One document may have multiple versions and attempts. |
| P1.1-ADR-05 | Archive and soft delete are distinct. | Archive is reversible; deletion follows retention. |
| P1.1-ADR-06 | Browser accesses bytes through Spring authorization. | Prevent storage key leakage and tenant bypass. |
| P1.1-ADR-07 | Legacy routes remain adapters during migration. | Avoid breaking current frontend. |
| P1.1-ADR-08 | Reconcile rag_ingest_jobs; do not create duplicate job table in P1.1. | Existing entity/table already exists. |

## 15. Acceptance Criteria

- [ ] Workspace and Project ownership/mapping decision approved.
- [ ] Role-to-permission matrix approved; every resource endpoint enforces it.
- [ ] Job ownership and existing rag_ingest_jobs contract reconciled with P0.8.
- [ ] Canonical Document and Job states plus legacy mapping frozen.
- [ ] Versioning and immutable object model approved.
- [ ] Upload compensation and durable dispatch/recovery selected.
- [ ] Public DTOs do not expose storage path or allow lifecycle mutation.
- [ ] Migration/backfill/rollback plan for documents and local files exists.
- [ ] Contract, isolation, idempotency and stale-callback tests specified.
- [ ] P1.2 parser input/output contract uses documentVersionId, not documentId alone.

## 16. Source References

- backend/src/main/java/com/knowledgehub/entity/Document.java
- backend/src/main/java/com/knowledgehub/entity/DocumentStatus.java
- backend/src/main/java/com/knowledgehub/entity/Workspace.java
- backend/src/main/java/com/knowledgehub/entity/WorkspaceMember.java
- backend/src/main/java/com/knowledgehub/entity/RagDocument.java
- backend/src/main/java/com/knowledgehub/entity/RagIngestJob.java
- backend/src/main/java/com/knowledgehub/controller/academyhub/AcademyDocumentController.java
- backend/src/main/java/com/knowledgehub/service/interfaces/DocumentService.java
- backend/src/main/java/com/knowledgehub/service/impl/DocumentServiceImpl.java
- backend/src/main/java/com/knowledgehub/dto/request/DocumentCreateRequest.java
- backend/src/main/java/com/knowledgehub/dto/request/DocumentUpdateRequest.java
- backend/src/main/java/com/knowledgehub/rag/RagWorkspaceAccess.java
- frontend/src/api/documents.js
- docs/architecture/00_CODEBASE_AUDIT.md
- docs/architecture/01_SYSTEM_OVERVIEW.md
- docs/architecture/03_DOMAIN_DESIGN.md
- docs/architecture/04_DATABASE_DESIGN.md
- docs/architecture/05_API_CONTRACT.md
- docs/architecture/08_JOB_PROCESSING.md
- docs/architecture/09_SECURITY_AND_PERMISSION.md
- docs/architecture/10_OBSERVABILITY_AND_ERROR_HANDLING.md
- docs/architecture/11_PHASE_0_ARCHITECTURE_REVIEW.md


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
