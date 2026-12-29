# P1.2 — FILE UPLOAD & STORAGE ARCHITECTURE

> Phase 1 — Document Intelligence & Parsing Foundation  
> Task P1.2 — File Upload & Storage Architecture  
> Status: DESIGN PROPOSAL; no implementation, dependency/configuration change or migration performed.  
> Baseline: focused source review on feature/phase-1-document-management, 29/12/2026.  
> Depends on P1.1 — Document Management Architecture.

## 1. Objective

Establish one upload/storage boundary. Spring Boot is the public upload gateway and owner of Document/DocumentVersion metadata; private Object Storage owns original bytes; Python processes an exact document version through a scoped access contract, never through an assumed shared local path.

Goals:
- Server-side validation and authorization before durable acceptance.
- Immutable original object per DocumentVersion, with verified SHA-256 and byte length.
- Provider-neutral storage port with Local development and S3-compatible production adapters.
- Upload acceptance independent of parser availability/latency.
- Idempotent retry, workspace-scoped duplicate detection and recoverable cleanup.
- No client-controlled path/key and no object locator/credential exposed to React.

Out of scope: parser/OCR/layout implementation, normalized schema, chunking/embedding, browser presigned upload in initial implementation, vendor selection for malware scanning, and code implementation.

## 2. Current Source Analysis

### 2.1 Inspected source

| Source | Verified behavior | Impact |
|---|---|---|
| backend/.../DocumentServiceImpl.java | upload() validates original filename and extension allowlist, writes under app.storage.upload-dir, persists absolute storagePath, then calls RAG with file.getBytes(). | Replace filesystem dependency with FileStoragePort; stream once; do not persist absolute path as canonical locator. |
| AcademyDocumentController.java | POST /api/documents/upload accepts multipart file/workspaceId/courseCode/sessionId; calls requireReadAccess; returns 201. | Keep as legacy adapter; canonical upload must require document:upload, not read-only access. |
| DocumentCreateRequest.java | Client may send storagePath and file size. | Client must not assign storage reference or authoritative size. |
| DocumentUpdateRequest.java | Client may send storagePath, status and chunkCount. | Remove server-owned fields from write DTO. |
| DocumentResponse.java | Public response contains storagePath. | New public DTO must omit path/key/bucket; deprecate legacy field. |
| application.properties | Spring local storage via app.storage.upload-dir; multipart defaults 50MB file / 60MB request. | Consolidate policy; do not maintain independent limits. |
| rag-service/app/api/v2/documents.py | Python accepts multipart, reads max_size_bytes + 1, validates extension/size/path, hashes SHA-256, deduplicates by workspace/session, writes to UPLOAD__DIRECTORY, registers backend and queues job. | Parallel upload path exists; retire as canonical public path after migration. |
| rag-service/app/core/upload_policy.py | Validates filename, size, extension and traversal; no magic-byte/MIME signature inspection. | Add server-side content detection; extension alone is insufficient. |
| rag-service/config/settings.py | Python UploadSettings defaults to 15 MiB. | Current mismatch with Spring's 50MB default. |
| docker-compose.yml | Spring uses backend_storage volume; Python uses rag_service_data; no shared original upload volume. | Never assume a Spring absolute path is readable in Python container. |
| frontend/src/api/documents.js | XHR upload progress, AbortSignal, refresh on 401; sends file/workspaceId/courseCode/sessionId. | Reuse progress/abort/session behavior; add robust per-file state. |
| Phase 0 P0.6/P0.8/P0.9 and P1.1 | Fail-closed service auth, durable jobs, idempotency, recovery, request correlation, immutable DocumentVersion. | Apply to storage read and upload acceptance. |

This is a focused source inspection, not an exhaustive audit or runtime test. No build/test was run. No secret values are reproduced.

### 2.2 Current flow and issues

~~~mermaid
sequenceDiagram
  actor User
  participant FE as React
  participant BE as Spring
  participant FS as Spring volume
  participant PY as Python RAG
  participant PYFS as Python volume
  participant DB as PostgreSQL
  User->>FE: Select file
  FE->>BE: POST /api/documents/upload
  BE->>FS: Write local file
  BE->>DB: Save Document.storagePath
  BE->>PY: Send file bytes
  PY->>PYFS: Write separate upload copy
  PY->>DB: Register document/job through backend API
~~~

Verified gaps:
1. Two upload paths/storage copies exist.
2. Spring persists and returns an absolute local path.
3. Spring validates extension but not actual content signature.
4. Spring writes file then calls getBytes(), creating avoidable heap pressure.
5. Upload controller calls read-access helper instead of a dedicated create permission.
6. Existing workspace helper does not fully enforce role policy (see P1.1).
7. Spring's default 50MB and Python's default 15MiB are inconsistent.
8. Create/update DTOs accept storagePath; update also accepts status/chunkCount.
9. Python dedup is workspace/session + checksum; canonical Spring behavior is not yet defined.
10. Docker volumes are not shared between the services.

### 2.3 Classification

| Classification | Component | Decision |
|---|---|---|
| REUSE | Spring multipart controller, frontend XHR | Preserve user flow and progress behind application service. |
| REFACTOR | DocumentServiceImpl filesystem writes | Depend on FileStoragePort, not java.nio Path. |
| REFACTOR | Python v2 public multipart endpoint | Compatibility transition only; no second canonical source. |
| EXTEND | Upload policy | One versioned size/type/content policy for ingress, Spring and Python. |
| CREATE | FileStoragePort | Provider-neutral put/read/head/delete contract. |
| CREATE | LocalFileStorageAdapter | Development/test adapter with root confinement. |
| CREATE | S3CompatibleStorageAdapter | Production adapter, private bucket, least privilege. |
| CREATE | Upload idempotency/intent | Durable reservation and replay-safe acceptance; reuse existing job/version tables if equivalent uniqueness is possible. |
| CREATE | Cleanup intent | Durable asynchronous cleanup; reuse existing job infrastructure if suitable. |
| REMOVE after migration | Public storagePath read/write | Deprecate and remove after data/client migration. |
| REMOVE after migration | Python public upload as canonical path | Disable after callers move to Spring. |

## 3. Architecture and Decisions

### 3.1 Upload strategy comparison

| Strategy | Benefits | Risks/cost | Decision |
|---|---|---|---|
| Backend-mediated multipart | Spring authenticates/authorizes; one policy boundary; private storage; simple local adapter; fits DocumentVersion + durable job. | Spring handles bandwidth/concurrency; must stream; proxy limits/timeouts required. | **Selected for initial Phase 1.** |
| Direct browser-to-storage | Backend does not proxy large bytes; good throughput and resumable options. | Browser needs scoped authorization; CORS, finalize, checksum, incomplete multipart and replay controls. | Future optimization. |
| Presigned URL | Browser uploads to S3-compatible storage using short-lived URL. | URL is bearer capability; key/method/size/checksum/expiry must be constrained; finalize must verify object. | Defer to P2 until measured need. |

Spring remains public gateway and owner of authorization/metadata. Stream MultipartFile input to storage; do not buffer the whole file with getBytes(). Introduce direct/presigned only if measured bandwidth or resumable-upload requirements justify the complexity. Browser never chooses bucket/key.

### 3.2 Target architecture

~~~mermaid
flowchart TB
  FE[React Browser] -->|JWT multipart stream| API[Spring Public API]
  API --> UP[Upload Application Service]
  UP --> AUTH[Workspace Authorization]
  UP --> VAL[Upload Policy and Content Inspector]
  UP --> DB[(PostgreSQL)]
  UP --> PORT[FileStoragePort]
  PORT --> LOCAL[Local Adapter]
  PORT --> S3[S3-compatible Adapter]
  S3 --> OBJ[(Private Object Storage)]
  UP --> JOB[Durable Job or Outbox]
  JOB --> PY[Python Worker]
  PY --> READ[Scoped Source Read Adapter]
  READ --> PORT
~~~

Ownership:
- React: selection, early UX validation, progress and feedback.
- Spring: authentication, action authorization, content policy, duplicate decision, DocumentVersion, storage reference and job acceptance.
- FileStoragePort: provider-neutral object operations.
- Object storage: private immutable originals and derived objects.
- Python: processing only; receives exact version-scoped read capability or authenticated stream; cannot create relational Asset/Result rows or mark a Job complete directly.
- PostgreSQL: source of truth for Document, DocumentVersion, idempotency and job metadata.

No browser-to-Python, browser-to-bucket or Python-to-PostgreSQL business writes. Spring owns Document, DocumentVersion, Job and relational Result/Asset registration; Object Storage owns immutable bytes; Python writes only through scoped artifact capabilities and submits a manifest for Spring verification.

### 3.3 Python source access

Python reads the exact documentVersionId attached to the Job. It must not construct object keys from filenames or trust client sourcePath. Spring issues a short-lived exact-object read capability at claim time; derived writes are restricted to that Job/version output scope. Python returns opaque object references, checksums, media types, sizes and lineage in a manifest; Spring verifies and registers each row in document_assets before Job completion.

- S3-compatible: mint a short-lived read-only presigned GET for the exact private object/version at worker claim time, not when the job is enqueued. Send only through authenticated internal dispatch; never return to browser or log it.
- Local development: use authenticated Spring internal streaming endpoint. Do not pass host absolute paths between containers. A shared mount is an optional explicit dev optimization only if mount contract is identical.
- Internal read endpoint validates service identity and jobId/documentVersionId binding; it never accepts arbitrary filesystem paths.

### 3.4 Upload sequence

~~~mermaid
sequenceDiagram
  autonumber
  actor User
  participant FE as React
  participant BE as Spring
  participant AUTH as Workspace Policy
  participant VAL as Validator
  participant ST as FileStoragePort
  participant DB as PostgreSQL
  participant JOB as Durable Job
  participant PY as Python
  User->>FE: Select file
  FE->>BE: multipart + JWT + Idempotency-Key
  BE->>AUTH: authorize document:upload
  AUTH-->>BE: allow
  BE->>ST: stream to unique quarantine/staging object + count/hash
  ST-->>BE: staged ref + actual size/hash
  BE->>VAL: inspect staged bytes/signature/policy
  VAL-->>BE: validated receipt
  BE->>ST: promote/copy to immutable version key
  ST-->>BE: opaque reference + verified checksum
  BE->>DB: transaction Document(ACTIVE) + Version + Job(QUEUED) + idempotency tuple
  DB-->>BE: commit
  BE-->>FE: 202 Accepted + IDs
  JOB->>PY: dispatch exact version
  PY->>ST: scoped read of exact source
  ST-->>PY: byte stream
  PY->>PY: process asynchronously
  PY-->>BE: authenticated result callback
~~~

The upload attempt is identified by a server-generated uploadId and private staging key. The durable idempotency tuple is committed with the Job row after the actual content checksum is known; no long-running DB transaction is held during streaming. If a concurrent request wins the unique idempotency constraint, compare the stored fingerprint: same fingerprint returns the winner's Document/Version/Job and cleans the losing staged object; different fingerprint returns 409. If object promotion succeeds but DB commit fails, attempt compensation and rely on a bounded staging/orphan sweeper for crash cases; never assume best-effort deletion is sufficient.

## 4. Upload Validation Policy

### 4.1 Pipeline

1. Authenticate user.
2. Resolve workspace and authorize document:upload before expensive upload.
3. Enforce request/multipart limits at ingress and Spring.
4. Validate presence, non-empty bytes, normalized filename and extension.
5. Stream to staging/quarantine while calculating actual byte count and SHA-256; abort once limit exceeded.
6. Detect MIME from file signature/content, not browser Content-Type.
7. Compare extension, detected MIME and parser allowlist; reject mismatches unless explicitly mapped.
8. Apply structural limits and malware scan/quarantine if scanner exists.
9. Commit immutable source object and metadata.
10. Create durable processing job only after object and metadata are consistent.

Never load the entire file into heap. Validation must be streaming with bounded memory and timeouts.

### 4.2 Initial format allowlist

P1 parser scope includes PDF, DOCX, PPTX, XLSX, TXT and HTML. Do not enable every format currently accepted by Python merely because it appears in its extension list. Images/audio/video/JSON/CSV/Markdown need explicit product/parser approval.

| Extension | Expected MIME | Policy |
|---|---|---|
| .pdf | application/pdf | Allow; inspect signature and parser limits |
| .docx | application/vnd.openxmlformats-officedocument.wordprocessingml.document | Allow; inspect ZIP entries/expansion |
| .pptx | application/vnd.openxmlformats-officedocument.presentationml.presentation | Allow; inspect ZIP entries/expansion |
| .xlsx | application/vnd.openxmlformats-officedocument.spreadsheetml.sheet | Allow; inspect ZIP entries/expansion |
| .txt | text/plain | Allow; explicit encoding detection/fallback |
| .html/.htm | text/html | Allow as untrusted; never render raw unsandboxed |

MIME is a hint; content inspection is authoritative. Signature match alone does not prove a container safe.

### 4.3 Limits

Current mismatch: Spring defaults to 50MB; Python UploadSettings defaults to 15MiB. Do not keep independent limits.

Proposed initial values, subject to product/ops approval:
- max_file_size_bytes: 50 MiB.
- max_files_per_ui_batch: 5; canonical API accepts one file per request.
- max_filename_length: 255 normalized Unicode code points.
- max_metadata_bytes: 16 KiB.
- max_concurrent_uploads_per_user: 3 configurable.
- max_concurrent_uploads_per_workspace: 10 configurable.
- workspace_storage_quota_bytes: configurable.
- max_request_size: derived from file limit and bounded multipart overhead.
- Parser page count, ZIP entry count, expanded bytes and processing time are separate P1.3 limits.

These are proposed, not verified runtime values. Use one authoritative policy/config injected into Spring and Python. Proxy, Spring, parser and storage limits must agree.

### 4.4 Filename normalization

- Preserve display filename as metadata after Unicode normalization and control-character removal.
- Strip path components, slash, backslash, NUL and control chars; reject empty.
- Never use filename as object key.
- Store normalized extension and detected media separately.
- Use framework-safe Content-Disposition/RFC 5987 encoding; never concatenate raw filename into a header.

### 4.5 Duplicate detection

Compute SHA-256 over actual streamed bytes. Default dedup scope is workspace-scoped to prevent cross-tenant existence disclosure.

- Suggested logical key: (workspace_id, checksum_sha256, active_source_policy) for retained non-deleted source.
- Never globally dedup across workspaces with a response that reveals another workspace owns the file.
- Return existing document only if caller has read permission; otherwise generic conflict.
- Request replay (same Idempotency-Key) differs from content duplicate (same checksum).
- Explicit new version with same content may be no-op by default, configurable.
- Enforce uniqueness/concurrency in DB; application check-then-insert alone is insufficient.
- Keep checksum private.

## 5. Backend Storage Design

### 5.1 FileStoragePort

The port belongs to Document application boundary; adapters live in infrastructure. Do not expose AWS SDK types, local Path, bucket name or vendor metadata to business services.

~~~java
public interface FileStoragePort {
    StoredObject put(StorageObjectKey key, InputStream content,
                     long contentLength, StorageWriteOptions options);
    InputStream openRead(StorageObjectKey key, StorageReadOptions options);
    StorageObjectMetadata head(StorageObjectKey key);
    void delete(StorageObjectKey key, StorageDeleteOptions options);
    boolean exists(StorageObjectKey key);
}
~~~

StoredObject contains opaque key, internal provider ID, provider object version/etag if supported, actual byte length, server-computed SHA-256, detected media type and creation time.

StorageWriteOptions: expected checksum, encryption policy, content type, immutable/no-overwrite condition and metadata allowlist.

StorageReadOptions: exact provider version, byte range if supported and purpose/job scope.

StorageDeleteOptions: exact object version and idempotent semantics.

Rules:
- put fails if immutable key already exists with different bytes.
- No overwrite for a DocumentVersion object.
- Adapter verifies byte count/checksum; caller metadata is untrusted.
- head never returns credentials.
- openRead streams and closes provider resources.
- delete is idempotent but cannot purge retained/legal-held versions.
- Do not add generic getUrl() to domain port. Use separate ScopedObjectReadPort for short-lived job-only read capability.

### 5.2 Components

~~~text
document
├── application
│   ├── DocumentUploadService
│   ├── DocumentDownloadService
│   ├── DocumentDeleteService
│   ├── UploadPolicy
│   └── port
│       ├── FileStoragePort
│       ├── ScopedObjectReadPort
│       └── MalwareScanPort (optional)
├── domain
│   ├── Document
│   ├── DocumentVersion
│   ├── StorageObjectKey
│   └── UploadReceipt
└── infrastructure
    └── storage
        ├── LocalFileStorageAdapter
        ├── S3CompatibleStorageAdapter
        ├── StorageKeyFactory
        └── StorageProperties
~~~

MalwareScanPort is optional; add only when an actual scanner is selected.

### 5.3 Local adapter

- Root configured by operator and normalized at startup.
- Resolve only server-generated keys beneath root; reject absolute paths, traversal, invalid separators and symlink escapes.
- Use create-new and atomic temp-file → rename where supported.
- Root outside static web root; no public file serving.
- PostgreSQL metadata is authoritative; sidecar metadata is not.
- Persist in named volume for local development.
- Python uses authenticated Spring internal stream, not Spring absolute path.
- Test adapter supports temporary roots and deterministic cleanup.

### 5.4 S3-compatible adapter

- Private bucket; block public access and disable public ACL/anonymous access.
- Least-privilege credentials. Spring gets required put/head/get/delete. Python gets scoped read only for exact object/job; never share bucket-admin credentials.
- Server-side encryption (SSE-S3/KMS equivalent) and TLS.
- Conditional create/no-overwrite where supported; provider object versioning recommended for recovery, DB DocumentVersion remains business version.
- Lifecycle for incomplete multipart uploads and staging/quarantine; never expire retained originals before DB retention policy.
- Verify actual provider checksum, multipart and versioning semantics through adapter conformance tests.

### 5.5 Bucket and key convention

Prefer one private bucket per environment/data classification, with opaque workspace prefixes. Do not create bucket per user/workspace.

~~~text
{environment}/originals/{workspaceOpaqueId}/{documentId}/{documentVersionId}/{objectId}
{environment}/derived/{workspaceOpaqueId}/{documentId}/{documentVersionId}/{assetId}
{environment}/quarantine/{uploadId}/{objectId}
~~~

All IDs server-generated random UUID/ULID. No email, filename, title, course code, prompt, PII or client path. Do not reuse key across versions. Original filename stays in DB metadata. Bucket/region/endpoint/credentials/key never go to browser. Object key is locator, not authorization. Version key format internally for future migration.

### 5.6 Metadata

Proposed document_versions storage fields:
- storage_provider, storage_key (private), storage_object_version;
- size_bytes, checksum_sha256;
- media_type_detected, extension_normalized;
- created_at, retention_until, encryption_mode;
- storage_state: STAGED, AVAILABLE, DELETE_PENDING, DELETED, MISSING.

Never store access/secret/session credentials, presigned URLs or absolute local paths as canonical references.

### 5.7 Scoped worker storage capabilities

Spring mints two distinct, short-lived capabilities for the current claimed Job:

| Capability | Scope | Allowed operation | Explicitly denied |
|---|---|---|---|
| SourceReadCapability | Exact `workspaceId/documentId/documentVersionId/objectVersion` | GET/read exact original object | List, write, overwrite, delete, read another version |
| DerivedWriteCapability | Exact `workspaceId/documentId/documentVersionId/jobId/attemptCount` derived prefix | Conditional PUT/create immutable derived objects and manifest | Read originals, list bucket, overwrite existing object, delete, access another Job/version |

Initial policy defaults (proposed operational values; configurable by deployment):
- Capability lifetime: 5 minutes, maximum 15 minutes.
- Capability expiry cannot exceed the current Job lease expiry.
- A valid heartbeat may mint a replacement capability for the same Job/attempt; it cannot widen scope.
- Maximum object size, allowed media types and checksum requirements are attached to each write grant and rechecked by Spring after upload.
- Capability is bound to authenticated Python worker identity and audience; it is not a user JWT or a general bucket credential.
- Revoking/expiring the Job lease prevents completion and publication even if an already-issued object-store request remains usable until its short expiry. Unpublished objects are orphan-cleaned.
- For Local adapter, use authenticated internal streaming endpoints with equivalent claims and limits; do not share absolute paths or bypass the port.
- For S3-compatible adapters, use exact-object/prefix short-lived signed requests; never give Python bucket-admin or broad list/delete credentials.
- Spring performs HEAD/metadata/checksum verification and registers assets. Python cannot create relational rows or choose arbitrary storage keys.

## 6. Download and Delete

### 6.1 Download

Browser calls Spring with JWT. Spring:
1. Resolves document and exact version from DB.
2. Derives workspace from persisted Document relationship.
3. Checks document:download.
4. Checks document/version not deleted/purged and storage state AVAILABLE.
5. Streams FileStoragePort with backpressure.
6. Sets safe Content-Type, Content-Disposition, X-Content-Type-Options: nosniff, cache policy and content length if known.

No public bucket URL or raw key. Sensitive files use Cache-Control: private, no-store. HTML/SVG preview is sandboxed or forced download; never render arbitrary active content in app origin.

### 6.2 Delete

User DELETE is logical soft-delete:
1. Authorize document:delete.
2. Mark Document DELETED and create cleanup intent transactionally.
3. Hide from normal list/read/search/download.
4. Cleanup worker checks retention, legal hold, active processing and references.
5. Delete derived assets, then originals when eligible.
6. Mark storage DELETED and retain tombstone/audit.

Physical deletion is asynchronous/retryable. Repeated DELETE is idempotent. Storage failure must not resurrect document or erase cleanup intent.

## 7. API Contract

### 7.1 Canonical upload

POST /api/v1/workspaces/{workspaceId}/documents  
Content-Type: multipart/form-data

Headers:
- Authorization: Bearer access-token
- Idempotency-Key: opaque client-generated key; required for safe retries; scoped to principal + workspace + endpoint.
- Optional X-Request-ID; accept only valid UUID, otherwise generate server-side.

Fields:
- file: required, one file per request.
- title: optional, max 255.
- description: optional, max 4000.
- metadata: optional bounded JSON object with allowlisted keys.

Multi-file UI sends one request per file. This isolates errors/progress/retry/cancel. Future batch endpoint may return per-file results but should not make object writes globally atomic.

Never accept storagePath, storageKey, status, checksum, mediaType, sizeBytes, createdBy or client-supplied document ID.

### 7.2 Accepted response

Return 202 only after source object is durable and DocumentVersion + durable processing intent have committed.

~~~json
{
  "success": true,
  "data": {
  "document": {
    "id": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
    "title": "Architecture Notes",
    "filename": "architecture-notes.pdf",
    "status": "ACTIVE",
    "currentVersion": {
      "id": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
      "versionNumber": 1,
      "sizeBytes": 482910,
      "mediaType": "application/pdf"
    }
  },
  "upload": { "status": "STORED", "checksumVerified": true },
  "job": {
    "id": "job_opaque_id",
    "jobType": "document.process",
    "status": "QUEUED",
    "statusUrl": "/api/v1/jobs/job_opaque_id"
  }
  },
  "requestId": "c5ecb36e-f7a8-4a8c-9ed3-3d1e4f2c8f11"
}
~~~

Never return storage key, bucket, endpoint, local path, presigned URL or service credentials.

### 7.3 Related endpoints

| Method | Endpoint | Purpose | Permission |
|---|---|---|---|
| POST | /api/v1/workspaces/{workspaceId}/documents | Upload/new version | document:upload / document:update |
| GET | /api/v1/documents/{documentId}/download | Download current | document:download |
| GET | /api/v1/documents/{documentId}/versions/{versionId}/download | Download exact version | document:download |
| DELETE | /api/v1/documents/{documentId} | Soft delete + cleanup | document:delete |
| GET | /api/v1/uploads/{uploadId} | Upload intent status, optional if represented by job | upload:read |
| POST | /api/v1/uploads/{uploadId}/cancel | Cancel transfer before commit, optional | upload:cancel |

P1.1 endpoints remain canonical for detail, versions, archive/restore and metadata. Do not duplicate routes solely for storage provider operations.

### 7.4 Error contract

Use the normative `{ success: false, error: { code, message, details }, requestId }` envelope and matching `X-Request-ID` response header defined in [P1.13](13_API_ERROR_AND_CORRELATION_CONTRACT.md).

| HTTP | Code | Condition | Retry |
|---:|---|---|---|
| 400 | VALIDATION_ERROR | Missing file, malformed metadata, invalid filename | No until corrected |
| 401 | UNAUTHENTICATED | Missing/expired token | Refresh once then re-auth |
| 403 | FORBIDDEN | No upload/download permission | No |
| 404 | DOCUMENT_NOT_FOUND | Missing/concealed resource | No |
| 409 | IDEMPOTENCY_CONFLICT | Same key, different request fingerprint | No; new key |
| 409 | DUPLICATE_CONTENT | Accessible active duplicate and policy says no-op | User decision |
| 413 | FILE_TOO_LARGE | Actual streamed bytes exceed limit | No |
| 415 | UNSUPPORTED_MEDIA_TYPE | Extension/MIME/content mismatch | No |
| 422 | FILE_REJECTED | Corrupt/encrypted/structural rejection | No |
| 429 | UPLOAD_QUOTA_EXCEEDED | Rate/concurrency/storage quota | After delay/quota change |
| 500 | STORAGE_INTEGRITY_ERROR | Checksum mismatch or impossible adapter state | No blind retry |
| 503 | STORAGE_UNAVAILABLE | Temporary storage failure | Yes, same key |
| 503 | UPLOAD_ACCEPTANCE_UNAVAILABLE | DB/job intent unavailable | Yes, same key after state lookup |

Never expose vendor error body, object key or filesystem path.

## 8. Frontend Upload Flow

### 8.1 Component hierarchy

~~~text
DocumentUploadDialog
├── FileDropzone
├── FilePickerButton
├── UploadPolicyHint
├── UploadQueue
│   └── UploadQueueItem
│       ├── FileIcon
│       ├── FileMetadata
│       ├── UploadProgressBar
│       ├── UploadStateBadge
│       └── UploadItemActions
└── UploadResultSummary
~~~

Reuse frontend/src/api/documents.js XHR implementation where appropriate. Do not add a second upload client or state library without checking current conventions.

### 8.2 Upload state machine

~~~mermaid
stateDiagram-v2
  [*] --> SELECTED
  SELECTED --> CLIENT_VALIDATING
  CLIENT_VALIDATING --> QUEUED: valid
  CLIENT_VALIDATING --> REJECTED: invalid
  QUEUED --> UPLOADING
  UPLOADING --> ACCEPTED: 202 durable receipt
  UPLOADING --> FAILED: network/server error
  UPLOADING --> CANCELLED: abort before acceptance
  FAILED --> QUEUED: retry same idempotency key
  ACCEPTED --> PROCESSING: job starts
  PROCESSING --> COMPLETED: succeeded
  PROCESSING --> PROCESSING_FAILED: terminal failure
  REJECTED --> [*]
  CANCELLED --> [*]
  COMPLETED --> [*]
  PROCESSING_FAILED --> [*]
~~~

Transfer state differs from processing state. 100% byte progress is not acceptance; wait for 202.

### 8.3 Per-file state

| Field | Purpose |
|---|---|
| clientUploadId | Stable UI identity |
| file | Browser File, local only |
| filename, size, lastModified | Display/preflight |
| state | SELECTED/VALIDATING/QUEUED/UPLOADING/ACCEPTED/FAILED/CANCELLED/PROCESSING/COMPLETED |
| loadedBytes, totalBytes, ratio | Transfer progress |
| idempotencyKey | Stable across safe retries |
| abortController | Cancel active request |
| documentId, versionId, jobId | Server references after acceptance |
| errorCode, safeMessage | Actionable error |
| retryCount | Bounded retry |

Keep queue in dialog/page scope or existing app-level upload context if it must survive navigation. Do not persist File objects or bearer tokens in localStorage. Server job status is fetched from API; client state is not authoritative.

### 8.4 Multi-file and cancellation

- One request per file; initial batch max 5 configurable.
- Max 3 active transfers per user initially; queue remaining files.
- Per-file progress; aggregate progress is sum of bytes, not average ratios.
- Abort active HTTP transfer. After 202, cancellation means cancel processing job, not silently delete document.
- Retry network/503/timeout with exponential backoff + jitter; bounded attempts; same idempotency key and fingerprint.
- Never auto-retry 400/403/409 content conflict/413/415/422.
- Warn on tab close only while active transfer exists; do not promise background upload.
- 401 refresh may reuse existing XHR behavior, but must not duplicate accepted upload.

Client validation (empty/size/extension/count) is UX only. Server repeats every security check. Browser MIME and filename are untrusted.

UI states: Queued, Uploading, Accepted, Processing, Failed, Rejected, Duplicate and Cancelled. Show safe reasons and retry only when retryable. Link duplicate only after server confirms permission.

## 9. Security Strategy

| Threat | Required controls |
|---|---|
| File type spoofing | Extension allowlist + detected MIME + magic-byte/structural validation; reject mismatch. |
| File size abuse | Ingress + Spring multipart + streaming byte counter + workspace quota + concurrency/rate limits. |
| Unauthorized upload | Authenticate, resolve workspace, require document:upload/update before write and recheck before commit. |
| Unauthorized download | Resolve resource/version, derive workspace from DB, require document:download before storage read. |
| Path traversal | Never use client filename/path as storage location; server-generated opaque key; local root confinement and symlink-safe operations. |
| Malicious files | Quarantine, malware scan if available, parser sandbox/resource limits, no active HTML in app origin. |
| Storage exposure | Private bucket, no public ACL, short-lived scoped worker read, TLS, encryption, least privilege. |
| Cross-workspace dedup leak | Workspace-scoped and permission-checked dedup; no global existence response. |
| Replay/duplicate | Idempotency-Key scoped to principal/workspace/endpoint + fingerprint + DB uniqueness. |
| Object overwrite | Immutable key per version, conditional create, checksum verification. |
| Presigned URL leakage | Not used for browser initially; future short TTL, exact key/version, method/content constraints, no logs/referrers. |
| Resource exhaustion | Stream inspection, parser limits, ZIP expansion ratio, page/entry count, timeouts and worker quotas. |
| Sensitive logs | Log requestId, size bucket, media category and outcome only; never content, credentials or presigned URL. |

Authorization:
- Upload: document:upload on workspace; new version: document:update.
- Download: document:download on document/version.
- Delete: document:delete.
- Python source read: service identity + jobId + documentVersionId + workspace + short expiry.
- Membership existence alone is not permission; approve/enforce P1.1 role policy.
- Multipart workspaceId is not authority; compare route and persisted workspace.
- Do not reveal cross-tenant resource existence.
- Internal service authentication fails closed when required secret is absent.

If no malware scanner is deployed, quarantine/stage until content policy passes; do not claim malware-free. Parser worker runs non-root, read-only base filesystem, bounded temp/CPU/memory/time and no unrestricted outbound network. Office ZIP: cap entries/expanded bytes/compression ratio; reject traversal entries and unsupported macro-enabled content. HTML is untrusted; sanitize or force download and isolate preview origin. PDF: cap pages, embedded object size and processing time.

## 10. Failure Recovery and Consistency

### 10.1 Failure matrix

| Failure | Durable state | Recovery |
|---|---|---|
| Validation fails before storage | No version/object | Return 4xx |
| Storage unavailable before write | Intent may be RESERVED | Return 503; retry same key |
| Partial local/S3 multipart | No AVAILABLE object | Abort temp/multipart; cleanup worker |
| Object stored, DB fails | Orphan object | Record cleanup intent; reconcile periodically |
| DB commits, dispatch fails | Version + queued job durable | Outbox/poller retries; return 202 |
| Client disconnects mid-stream | Partial or complete | Query idempotency state; never assume no commit |
| Duplicate concurrent request | One canonical result | Unique idempotency constraint |
| Checksum mismatch | Object not AVAILABLE | Quarantine/delete and alert |
| Python cannot read source | Original AVAILABLE | Retry job; mint fresh scoped capability at claim |
| Delete storage failure | DELETED tombstone + cleanup pending | Retry; do not restore |
| Duplicate callback | Terminal job result exists | Idempotent no-op |
| Object missing at download | DB says AVAILABLE but HEAD/GET fails | Mark incident and alert |

### 10.2 Reconciliation

- Expire upload intents without object/commit after grace period.
- Quarantine/delete staged objects without DB reference.
- Mark DB versions with missing objects as MISSING and alert.
- Orphan cleanup exact object references after grace period.
- Abort incomplete multipart uploads via bucket lifecycle.
- Retry DELETE_PENDING and alert after threshold.
- Redispatch queued jobs lacking acknowledgement idempotently.

Never broad-list bucket and delete by filename prefix. Cleanup uses exact DB-backed object references.

### 10.3 Idempotency

Idempotency-Key is generated by FE per logical upload and unique within principal/workspace/route/key. Persist request fingerprint (workspace, file size, checksum when available, normalized metadata hash). Same key + same fingerprint returns original response; same key + different fingerprint returns 409. Retention must exceed maximum retry window.

Content dedup and request idempotency are separate. Compute checksum while streaming and persist only after successful validation.

## 11. Observability

Structured events: upload.started, upload.validation_rejected, upload.storage_written, upload.accepted, upload.duplicate, upload.failed, upload.cancelled, download.completed, storage.cleanup_failed, storage.object_missing.

Metrics: upload accepted/rejected/failed, bytes accepted/rejected, upload duration, storage latency, active uploads, queue wait, duplicate count, storage read/write/delete failures, orphan count/age, quota denials.

Allowed dimensions: outcome, detected file category, bounded error code, adapter type, byte-size bucket and duration bucket. Never log bytes, extracted text, raw metadata, credentials, object keys, presigned URLs or sensitive filenames. Never use user/workspace/document/job/request/trace IDs as metric labels.

## 12. Testing Strategy

Backend unit:
- Extension/MIME/signature matrix, spoofed/mismatched types.
- Zero-byte, over-limit, Unicode/control/path filename.
- Streaming byte counter and SHA-256 across chunk boundaries.
- Object key cannot contain client path/name.
- Local root confinement, symlink escape, create-new and atomic write.
- Workspace dedup isolation and role checks.
- Same idempotency key/same request vs different request.

Storage adapter contract tests against Local and S3-compatible test instance:
- put/head/read byte equality, checksum and content length;
- immutable no-overwrite, missing object, idempotent delete;
- range reads/version behavior if supported;
- timeout/failure mapping.

Backend integration:
- Unauthorized user cannot write object/create version.
- Cross-workspace guessed document/version ID cannot download.
- DB failure after object write creates recoverable orphan intent.
- Storage outage returns stable error and safe retry.
- Concurrent same idempotency key creates one version/job.
- Concurrent same checksum follows workspace dedup policy.
- No public DTO contains path/key/bucket/presigned URL.
- Upload does not synchronously parse through Python.
- Bytes are streamed, not copied wholesale with getBytes().

Frontend:
- Drag/drop, picker and keyboard accessibility.
- Multiple files and concurrency.
- 100% progress does not mean accepted before 202.
- Cancel before/after acceptance differs.
- Retry reuses idempotency key.
- 401 refresh does not duplicate accepted upload.
- 413/415/422 not auto-retried; 503 backoff.
- Navigation/close warning and queue behavior.

E2E/resilience:
- Browser → Spring → private object store → durable job → Python scoped read.
- Local dev does not rely on shared absolute paths.
- Kill Spring/Python during upload/dispatch and verify reconciliation.
- Concurrent duplicate uploads, callback replay, storage outage/recovery.
- No object publicly accessible without authorization.

## 13. Implementation Priority

| Priority | Work | Classification | Exit criteria |
|---|---|---|---|
| P0 | One size/type policy across proxy, Spring, Python | REFACTOR | Same behavior in contract tests |
| P0 | Upload permission document:upload/update | REFACTOR | Role matrix + isolation tests |
| P0 | Stop accepting/returning storagePath in DTOs | REMOVE after adapter | No client-controlled reference |
| P0 | One canonical upload path; retire parallel Python public upload | REFACTOR | FE callers use Spring |
| P1 | FileStoragePort + Local adapter | CREATE | Adapter contract passes |
| P1 | Streaming upload + SHA-256 + content detection | REFACTOR/EXTEND | Bounded memory, spoof tests pass |
| P1 | Immutable DocumentVersion storage reference | EXTEND | Source reproducible |
| P1 | Durable idempotency + cleanup intent | CREATE/EXTEND | Crash/retry tests pass |
| P1 | Spring-authorized download stream | EXTEND | No public object exposure |
| P1 | FE queue/progress/cancel/retry | EXTEND | Per-file state tests pass |
| P2 | S3-compatible private adapter | CREATE | Provider/security tests pass |
| P2 | Scoped Python object-read capability | CREATE | Exact version/job scope and expiry |
| P2 | Presigned browser upload/resumable multipart | CREATE only if justified | Measured need + threat review |
| P2 | Malware scanning/quarantine integration | CREATE when scanner selected | Scanner operational evidence |

## 14. Open Questions and Risks

| ID | Question | Proposed default |
|---|---|---|
| OQ-01 | Production S3-compatible provider? | Adapter-neutral until ops review. |
| OQ-02 | Is 50 MiB acceptable? | Configurable ceiling; parser limits still required. |
| OQ-03 | Same checksum in workspace always dedup? | Yes for accidental duplicates; allow explicit new version. |
| OQ-04 | Images/audio/video primary sources in P1? | PDF/DOCX/PPTX/XLSX/TXT/HTML until approved. |
| OQ-05 | Which malware scanner exists? | No malware-free claim; quarantine until decision. |
| OQ-06 | Local Python access: shared mount or internal stream? | Authenticated internal stream. |
| OQ-07 | Deleted source retention? | Configurable; legal hold overrides purge. |
| OQ-08 | Browser presigned upload needed now? | No; backend-mediated first. |
| OQ-09 | Provider version/checksum semantics? | Verify by adapter conformance tests. |
| OQ-10 | Workspace quota/concurrency? | Configurable; product/ops approve values. |

Risks: duplicate upload paths, inconsistent limits, heap pressure, local-volume isolation, spoofed types, cross-workspace dedup leakage, orphan objects, future presigned URL leakage and premature cleanup.

## 15. Architecture Decisions

| ADR | Decision | Reason |
|---|---|---|
| P1.2-ADR-01 | Backend-mediated streaming upload initially. | Matches Spring gateway and centralizes authorization. |
| P1.2-ADR-02 | FileStoragePort with local and S3-compatible adapters. | Provider neutrality without domain coupling. |
| P1.2-ADR-03 | Private object storage and server-generated opaque keys. | Prevent exposure, traversal and path injection. |
| P1.2-ADR-04 | One upload policy; proposed initial max 50 MiB. | Resolve Spring/Python mismatch. |
| P1.2-ADR-05 | SHA-256 identity scoped to workspace; idempotency separate. | Safe dedup without tenant leakage. |
| P1.2-ADR-06 | DocumentVersion binary immutable/no-overwrite. | Reproducible parsing and audit. |
| P1.2-ADR-07 | Python reads exact version through scoped capability/internal stream. | No shared path assumption or broad credentials. |
| P1.2-ADR-08 | Logical delete first; durable async physical cleanup. | Recovery and retention safety. |
| P1.2-ADR-09 | Defer browser presigned upload until measured need. | Avoid premature complexity and bearer-capability risk. |

## 16. Acceptance Criteria

- [ ] Backend-mediated streaming upload approved as initial strategy.
- [ ] One policy approved and applied at ingress, Spring and Python.
- [ ] Upload uses document:upload/document:update, not read-only membership check.
- [ ] Content validation checks detected media/signature, not extension alone.
- [ ] FileStoragePort and local adapter approved.
- [ ] Private S3-compatible bucket/key/encryption/retention policy approved.
- [ ] DocumentVersion stores immutable opaque storage reference and verified checksum.
- [ ] No public API accepts/returns storagePath/storageKey/bucket/presigned URL.
- [ ] Python access is exact-version scoped and independent of container-local paths.
- [ ] Idempotency, duplicate detection and cleanup recovery are concurrency-safe.
- [ ] FE has per-file queue/progress/cancel/retry semantics.
- [ ] Adapter, authorization, spoofing, recovery and E2E tests specified.
- [ ] Legacy Python upload and local storage migration/deprecation plan approved.

## 17. Source References

- backend/src/main/java/com/knowledgehub/service/impl/DocumentServiceImpl.java
- backend/src/main/java/com/knowledgehub/controller/academyhub/AcademyDocumentController.java
- backend/src/main/java/com/knowledgehub/entity/Document.java
- backend/src/main/java/com/knowledgehub/dto/request/DocumentCreateRequest.java
- backend/src/main/java/com/knowledgehub/dto/request/DocumentUpdateRequest.java
- backend/src/main/java/com/knowledgehub/dto/response/DocumentResponse.java
- backend/src/main/resources/application.properties
- rag-service/app/api/v2/documents.py
- rag-service/app/core/upload_policy.py
- rag-service/config/settings.py
- docker-compose.yml
- frontend/src/api/documents.js
- docs/architecture/04_DATABASE_DESIGN.md
- docs/architecture/05_API_CONTRACT.md
- docs/architecture/08_JOB_PROCESSING.md
- docs/architecture/09_SECURITY_AND_PERMISSION.md
- docs/architecture/10_OBSERVABILITY_AND_ERROR_HANDLING.md
- docs/architecture/phase-1/01_DOCUMENT_MANAGEMENT.md


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
