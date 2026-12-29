# P1.7 — Backend API Contract & Service Integration

> **Status:** Design proposal for Phase 1; not an implementation claim.  
> **Scope:** React → Spring Boot → Python FastAPI → Object Storage / PostgreSQL.  
> **Reading convention:** Observed = present in inspected source; Target = proposed contract; Migration = compatibility work still required.

## 1. Executive Summary

### 1.1 Decisions

1. Spring Boot is the only public application API and authorization authority. Browser clients never call Python FastAPI, PostgreSQL, vector stores or object-storage administration APIs directly.
2. Spring owns User/Workspace authorization, Document metadata and lifecycle, DocumentVersion, durable ProcessingJob state, audit and public API compatibility.
3. Python owns parsing, OCR/layout/asset extraction, normalization, chunking, embedding, retrieval and indexing execution. It does not own canonical Document or Job state.
4. Object Storage owns original binary bytes and derived asset bytes. PostgreSQL owns business metadata, lifecycle and references, not large file bodies.
5. MVP retains the database-backed pull-worker model from P0.8. Python claims jobs from Spring. Do not add a broker or a second durable Python Job database.
6. New public API version is /api/v1. Existing /api/** routes remain compatibility adapters until migration is proven.
7. Internal routes fail closed. Missing service credentials are startup/configuration failures outside local development.
8. Public errors use one envelope and one request-correlation convention.
9. OpenAPI is the contract artifact. Implementation and generated clients must conform to it.

### 1.2 Current source versus target

| Area | Observed in source | Target |
|---|---|---|
| Browser API | React calls Spring /api/** | React calls Spring /api/v1/**; legacy adapters remain |
| Upload | Spring POST /api/documents/upload writes local file, creates Document and calls Python in request path | Spring stores immutable version, creates durable Job and returns 202 |
| Python upload | FastAPI POST /api/v2/documents/upload accepts bytes and enqueues work | Direct upload route becomes compatibility/internal-only |
| Document metadata | Spring Document entity/repository | Spring remains canonical owner |
| Job state | Spring RagIngestJob; Python DurableIngestQueue polls Backend Registry | Spring remains sole durable Job state owner |
| Original binary | Spring local path plus Python upload staging; bytes are sent/copied across service boundary | Object Storage with immutable object reference per DocumentVersion |
| Service auth | X-API-Key and forwarded principal headers; enforcement can be misconfigured | Dedicated service identity, fail-closed API key for MVP, mTLS/workload identity hardening |
| Error envelope | FastAPI uses success/error/request_id; Spring response shapes vary | Standard public envelope with camelCase requestId |
| OpenAPI | FastAPI generates schema; no checked-in Spring OpenAPI spec observed | Versioned public and internal OpenAPI contracts |

**Source findings to address:** AcademyDocumentController.uploadDocument currently uses requireReadAccess for a write operation; RagServiceApiKeyFilter continues when the configured key is blank; Spring upload stores a local path and calls Python within the request; existing Spring internal job routes need explicit service authorization. These are current gaps, not target behavior.

## 2. Ownership and Service Boundaries

### 2.1 Data ownership

| Data / capability | Canonical owner | Persistence / execution | Rule |
|---|---|---|---|
| User, global role, Workspace, membership | Spring Boot | PostgreSQL | Python never decides membership |
| Document metadata and lifecycle | Spring Boot | PostgreSQL | Resolve workspace from persisted relation |
| DocumentVersion metadata | Spring Boot | PostgreSQL | Immutable version identity and checksum |
| Original binary | Object Storage | Private object store / local dev adapter | One immutable object per version |
| Derived assets | Python produces; Spring catalog owns access policy/reference | Object Storage + PostgreSQL catalog | No public objects |
| ProcessingJob state/history/retry/cancel | Spring Boot | PostgreSQL | One durable source of truth |
| Parsing/OCR/layout/chunking | Python | FastAPI worker runtime | Versioned pipeline |
| NormalizedDocument | Python produces; Spring records references and lifecycle | Object Storage + metadata catalog | Key by version and schema version |
| Chunk catalog and citation metadata | Spring Boot | PostgreSQL | Authoritative citation lineage |
| Vector/BM25 indexes | Python | Vector DB / local index | Derived and rebuildable |
| Provider credential policy | Spring Boot | Encrypted DB/config | Python receives scoped resolved config |
| Public API contract | Spring Boot | OpenAPI | Browser never calls Python |

### 2.2 Ownership invariant

Every processing request is bound to the immutable tuple:

(workspaceId, documentId, documentVersionId, jobId, pipelineVersion)

A worker must not resolve “latest version” during execution. If version 2 is uploaded while version 1 is processing, the version 1 result remains attached to version 1 and cannot overwrite the current-version pointer.

### 2.3 Storage reference

Public DTOs never expose filesystem paths, bucket credentials, internal object keys or long-lived signed URLs.

Internal reference fields:
- objectId: opaque identifier.
- storageProvider: adapter name, not a credential.
- objectKey: internal-only locator.
- mediaType, sizeBytes, sha256.
- documentVersionId or assetId.
- createdAt and retentionState.

Spring authorizes access before streaming or minting a short-lived, exact-object capability for Python. Capabilities are read-only, version-scoped, short-lived and redacted from logs.

## 3. API Design Principles

### 3.1 Base paths and audience

| API | Base path | Audience | Authentication |
|---|---|---|---|
| Public Spring API | /api/v1 | Browser / trusted clients | User access JWT |
| Legacy Spring API | /api/** | Existing clients during migration | Existing auth plus strengthened policy |
| Spring internal worker API | /api/internal/v1/worker/jobs/... | Python worker only | Dedicated Python→Spring worker credential; fail closed |
| Python internal execution API (future push adapter) | /internal/v1 | Spring only | Service credential; private network |
| Python liveness/readiness | /api/v1/health/** | Orchestrator / internal monitor | Private network/probe policy |
| MCP | Existing MCP transport | MCP clients | Scoped MCP PAT |

Public JSON uses camelCase, UUID strings and RFC 3339 UTC timestamps. Python may use snake_case internally, but Pydantic aliases must preserve the wire contract. Binary bodies use multipart or streaming, never base64 JSON.

### 3.2 Standard headers

| Header | Direction | Requirement |
|---|---|---|
| Authorization: Bearer access-token | Browser → Spring | Required on protected public routes |
| X-Request-ID: UUID | All hops | Propagate validated ID; create if absent |
| Idempotency-Key | Browser → Spring | Required for upload, new version, job create and retry |
| If-Match | Browser → Spring | Optimistic metadata update |
| X-Spring-Service-Key | Spring → Python | Dedicated Spring service credential; never browser-visible |
| X-Worker-Service-Key | Python → Spring | Distinct worker credential; never reuse Spring→Python secret |
| X-Trusted-Principal | Spring → Python | Minimal signed/validated user and Workspace context over authenticated channel only; never trust browser-supplied value |
| X-Job-ID, X-Document-Version-ID | Worker → Spring | Correlation hints; server validates persisted relationship and lease |
| traceparent | All hops | Optional W3C trace context; not authorization |

Validate request ID as UUID. Replace invalid/untrusted values. Return accepted ID in response header and JSON error body.

### 3.3 Public response envelope

Success:

~~~json
{
  "success": true,
  "data": {},
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

Paginated collection:

~~~json
{
  "success": true,
  "data": {
    "items": [],
    "page": 0,
    "size": 20,
    "totalElements": 0,
    "totalPages": 0,
    "hasNext": false
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

No-content operations may return 204. Binary streams are not wrapped in JSON.

## 4. Public Spring Boot API Inventory

All endpoints below are **Target** contracts unless marked Observed. Every operation resolves the resource and its Workspace relationship before authorization. A caller-supplied workspaceId is a creation target or filter, never proof of access.

### 4.1 Document APIs

| Method | Target path | Purpose | Success |
|---|---|---|---|
| POST | /api/v1/workspaces/{workspaceId}/documents | Upload and create Document + Version + Job | 202 |
| GET | /api/v1/workspaces/{workspaceId}/documents | Paginated list/filter/search | 200 |
| GET | /api/v1/documents/{documentId} | Detail | 200 |
| PATCH | /api/v1/documents/{documentId} | Update title/description/allowed metadata | 200 |
| POST | /api/v1/documents/{documentId}/archive | Archive | 200 |
| POST | /api/v1/documents/{documentId}/restore | Restore | 200 |
| DELETE | /api/v1/documents/{documentId} | Soft delete and schedule cleanup | 202 |

List query parameters: page, size, sort, q, status, fileType, createdAfter, createdBefore. Bound page size, allowlist sort fields and enforce Workspace scope.

### 4.2 Upload APIs

| Method | Target path | Purpose | Success |
|---|---|---|---|
| POST | /api/v1/workspaces/{workspaceId}/documents | Single-file multipart upload | 202 |
| POST | /api/v1/documents/{documentId}/versions | Upload new immutable version | 202 |

Multipart fields:
- file: required binary part.
- title: optional; defaults from sanitized filename.
- description: optional.
- metadata: optional JSON object with schema/size/depth limits.
- courseCode / sessionId: legacy integration fields only while mapping is approved; never replace Workspace authorization.

Do not accept client-supplied storagePath, objectKey, checksum, sizeBytes, mediaType, status, chunkCount, createdBy, documentVersionId or Job status. Server detects/computes these values.

Upload response:

~~~json
{
  "success": true,
  "data": {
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
        "sizeBytes": 482910,
        "checksum": "sha256:..."
      }
    },
    "job": {
      "id": "job_opaque_id",
      "jobType": "document.process",
      "status": "QUEUED",
      "statusUrl": "/api/v1/jobs/job_opaque_id"
    }
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

Return 202 only after original bytes, Document, DocumentVersion and durable Job/dispatch intent are committed or recoverable. A successful byte transfer alone is not acceptance.

### 4.3 Download and preview APIs

| Method | Target path | Purpose |
|---|---|---|
| GET | /api/v1/documents/{documentId}/download | Download current version |
| GET | /api/v1/documents/{documentId}/preview | Safe preview current version |
| GET | /api/v1/documents/{documentId}/versions/{versionId}/download | Download historical version |
| GET | /api/v1/documents/{documentId}/assets/{assetId} | Authorized asset stream |

Spring checks document:download or document:preview against the resource-derived Workspace. Stream through Spring for MVP; do not expose public bucket URLs. Set safe Content-Disposition, detected Content-Type, X-Content-Type-Options: nosniff and cache policy. Active content such as HTML/SVG must be sandboxed or forced to attachment. Asset access validates exact DocumentVersion ownership.

### 4.4 Metadata APIs

| Method | Target path | Purpose |
|---|---|---|
| GET | /api/v1/documents/{documentId}/metadata | Read typed + allowed custom metadata |
| PATCH | /api/v1/documents/{documentId}/metadata | Update allowlisted metadata |

Metadata mutation uses If-Match or rowVersion; stale update returns 409. System-managed filename, media type, size, checksum, storage reference, version, status, chunk count, Workspace and creator are read-only.

### 4.5 Version APIs

| Method | Target path | Purpose |
|---|---|---|
| GET | /api/v1/documents/{documentId}/versions | Version history |
| GET | /api/v1/documents/{documentId}/versions/{versionId} | Version detail |
| POST | /api/v1/documents/{documentId}/versions | Create version from upload |
| POST | /api/v1/documents/{documentId}/versions/{versionId}/reprocess | Reprocess exact immutable version |

A version is immutable. Metadata PATCH does not create a version; replacing bytes always creates a new version. Reprocessing creates a new Job for the same version and selected pipeline version.

### 4.6 Job APIs

| Method | Target path | Purpose |
|---|---|---|
| GET | /api/v1/jobs/{jobId} | Job detail and progress |
| GET | /api/v1/workspaces/{workspaceId}/jobs | Workspace job history |
| GET | /api/v1/jobs/{jobId}/events | Paginated state/progress history |
| POST | /api/v1/jobs/{jobId}/cancel | Cooperative cancellation request |
| POST | /api/v1/jobs/{jobId}/retry | Create linked retry Job |
| — | — | No generic public Job-creation endpoint in MVP; initial upload atomically creates the first Job and reprocess uses the version-scoped command below |

Job detail includes documentId, documentVersionId, jobType, status, stage, progress, attemptCount, maxAttempts, createdAt, startedAt, completedAt, availableAt, safe error and links. It excludes worker secrets, source content, stack traces and object keys.

Retry creates a new Job linked by replayOfJobId; it is not a client PATCH to status. Cancellation is cooperative. Terminal Jobs cannot be cancelled or overwritten by late callbacks.

### 4.7 Processing APIs

| Method | Target path | Purpose |
|---|---|---|
| GET | /api/v1/documents/{documentId}/processing | Current-version processing projection |
| GET | /api/v1/documents/{documentId}/versions/{versionId}/processing | Exact-version processing summary |
| POST | /api/v1/documents/{documentId}/versions/{versionId}/reprocess | Create a new Job for the exact immutable version |
| GET | /api/v1/documents/{documentId}/versions/{versionId}/normalized-document | Normalized output summary/reference |
| GET | /api/v1/documents/{documentId}/versions/{versionId}/assets | Extracted asset list |

The processing projection derives from the latest applicable Job for that version. Do not merge Document lifecycle enum with Job lifecycle enum.

## 5. Spring Internal Worker API

MVP worker protocol is **pull-based**, aligned with P0.8: Python polls Spring, Spring atomically claims a durable Job, and the worker reports progress/results using a lease/fencing token.

| Method | Internal path | Purpose |
|---|---|---|
| POST | /api/internal/v1/worker/jobs/claim | Atomically claim next eligible Job |
| POST | /api/internal/v1/worker/jobs/{jobId}/heartbeat | Renew lease |
| POST | /api/internal/v1/worker/jobs/{jobId}/progress | Report stage/progress |
| POST | /api/internal/v1/worker/jobs/{jobId}/complete | Commit result references |
| POST | /api/internal/v1/worker/jobs/{jobId}/fail | Report normalized failure |
| GET | /api/internal/v1/worker/jobs/{jobId}/cancellation | Check cancellation |
| POST | /api/internal/v1/worker/jobs/{jobId}/release | Release claim on graceful shutdown |

Claim request:

~~~json
{
  "workerId": "rag-worker-3",
  "capabilities": ["pdf", "docx", "xlsx", "ocr"],
  "leaseSeconds": 90
}
~~~

Claim response (204 if no work; otherwise 200):

~~~json
{
  "jobId": "job_opaque_id",
  "leaseToken": "opaque-fencing-token",
  "attemptCount": 2,
  "documentId": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
  "documentVersionId": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
  "workspaceId": "cc7cda21-13a4-4a0e-9f40-2a72b8d6f301",
  "pipelineVersion": "1.0.0",
  "source": {
    "readCapability": "short-lived-scoped-capability",
    "expiresAt": "2026-12-29T04:15:00Z"
  },
  "options": {
    "ocrMode": "auto",
    "extractAssets": true
  }
}
~~~

Every mutation requires lease token and authenticated worker identity. Spring validates Job status, worker, attempt and current lease. Stale workers receive 409 and cannot mutate terminal state.

Progress request:

~~~json
{
  "leaseToken": "opaque-fencing-token",
  "stage": "OCR_LAYOUT",
  "progress": 0.42,
  "messageCode": "PAGE_EXTRACTION_IN_PROGRESS",
  "completedUnits": 12,
  "totalUnits": 28
}
~~~

Completion request:

~~~json
{
  "leaseToken": "opaque-fencing-token",
  "documentVersionId": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
  "normalizedDocument": {
    "assetId": "asset_normalized_123",
      "pipelineVersion": "1.0.0",
      "checksumSha256": "sha256:...",
    "schemaVersion": "1.0.0",
    "checksum": "sha256:..."
  },
  "assetsManifest": {
    "objectId": "obj_assets_manifest_123",
    "assetCount": 8
  },
  "chunkSummary": {
    "chunkCount": 142,
    "chunkerVersion": "1.0.0"
  }
}
~~~

Python returns references and measured metadata, not a large normalized JSON body or binary through the Job table. Spring verifies references and persists the result projection. If object storage and PostgreSQL cannot share a transaction, use manifest verification and orphan cleanup.

## 6. Python FastAPI Internal API

### 6.1 MVP: no second Job control plane

The initial processing Job is created atomically with upload acceptance. For an existing version, reprocess uses the single version-scoped command `POST /api/v1/documents/{documentId}/versions/{versionId}/reprocess`. Status, cancel, retry and result retrieval remain Spring public Job APIs. Python does not create or own a second durable Job.

| Requested capability | Canonical API | Python behavior |
|---|---|---|
| Submit Processing | Initial upload atomically creates first Job; existing-version reprocess uses Spring POST /api/v1/documents/{documentId}/versions/{versionId}/reprocess | Worker later claims from Spring |
| Get Processing Status | Spring GET /api/v1/jobs/{jobId} | No separate Python status source |
| Cancel Processing | Spring POST /api/v1/jobs/{jobId}/cancel | Worker checks cancellation at stage boundaries |
| Retry Processing | Spring POST /api/v1/jobs/{jobId}/retry | New durable Job becomes claimable |
| Retrieve Processing Result | Spring Processing API + scoped references | Python writes artifacts; Spring authorizes read |
| Health Check | Private Python liveness/readiness | Runtime health, not user Job state |

This preserves one source of truth and matches P0.8 pull-worker design.

### 6.2 Optional future push adapter

If measured queue latency or topology later requires Spring-to-Python push dispatch, add a private execution API. It is **not enabled in MVP**:

| Method | Future internal path | Purpose |
|---|---|---|
| POST | /internal/v1/executions | Accept execution envelope; idempotent by jobId + attempt |
| GET | /internal/v1/executions/{executionId} | Read ephemeral execution telemetry |
| POST | /internal/v1/executions/{executionId}/cancel | Cooperative cancellation signal |
| POST | /internal/v1/executions/{executionId}/retry | Reject with 409; caller must retry through Spring |
| GET | /internal/v1/executions/{executionId}/result | Result manifest/reference only |
| GET | /internal/v1/health/live | Process liveness |
| GET | /internal/v1/health/ready | Dependency/config readiness |

Future Python execution telemetry must not become a second durable business Job lifecycle. Retry remains a Spring operation.

### 6.3 Python health endpoints

Observed:
- GET /api/v1/health/liveness
- GET /api/v1/health/readiness

These are currently unauthenticated application probes. Restrict them to private network/orchestrator probe paths; never publish them through the browser gateway. Readiness verifies required runtime components and Spring backend reachability without exposing config or secrets.

## 7. Request and Response Contracts

### 7.1 Create processing request

~~~json
{
  "pipelineVersion": "1.0.0",
  "options": {
    "ocrMode": "auto",
    "languageHints": ["vi", "en"],
    "extractTables": true,
    "extractImages": true,
    "enableChunking": true,
    "enableEmbedding": true
  }
}
~~~

Server resolves documentVersionId from the route and validates that the version belongs to the document and Workspace. Do not accept arbitrary source path, object key, user ID, Workspace membership or status.

### 7.2 Job response

~~~json
{
  "success": true,
  "data": {
    "id": "job_opaque_id",
    "jobType": "document.process",
    "status": "QUEUED",
    "stage": "WAITING_FOR_WORKER",
    "progress": 0.0,
    "attemptCount": 0,
    "maxAttempts": 3,
    "documentId": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
    "documentVersionId": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
    "createdAt": "2026-12-29T03:00:00Z",
    "availableAt": null,
    "error": null
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

### 7.3 Processing result response

~~~json
{
  "success": true,
  "data": {
    "documentId": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
    "documentVersionId": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
    "jobId": "job_opaque_id",
    "status": "COMPLETED",
    "normalizedDocument": {
      "assetId": "asset_normalized_123",
      "schemaVersion": "1.0.0",
      "pipelineVersion": "1.0.0",
      "checksumSha256": "sha256:..."
    },
    "assets": {
      "count": 8,
      "itemsUrl": "/api/v1/documents/9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1/versions/bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1/assets"
    },
    "chunkSummary": {
      "count": 142,
      "chunkerVersion": "1.0.0"
    }
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

## 8. Error Contract

### 8.1 Public error envelope

~~~json
{
  "success": false,
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "The document version has changed. Refresh and try again.",
    "details": {
      "resource": "document",
      "retryable": false
    }
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

Never expose stack traces, raw parser exceptions, SQL, object keys, signed URLs, credentials or document contents. Detailed diagnostics remain in protected logs.

### 8.2 HTTP and error-code mapping

| HTTP | Code | Meaning | Client action |
|---:|---|---|---|
| 400 | VALIDATION_ERROR | Invalid query/body/form | Correct request |
| 401 | UNAUTHENTICATED | Missing/invalid/expired JWT | Refresh or sign in |
| 403 | FORBIDDEN | Authenticated but action not allowed | Do not auto-retry |
| 404 | RESOURCE_NOT_FOUND | Missing or concealed cross-Workspace resource | Treat as unavailable |
| 409 | VERSION_CONFLICT | Stale metadata/version precondition | Refresh and reconcile |
| 409 | IDEMPOTENCY_CONFLICT | Same key used with different request fingerprint | Review and use new key |
| 409 | INVALID_STATE_TRANSITION | Operation invalid for current state | Refresh status |
| 413 | FILE_TOO_LARGE | Upload limit exceeded | Select smaller file |
| 415 | UNSUPPORTED_MEDIA_TYPE | Unsupported/mismatched detected type | Use supported file |
| 422 | FILE_REJECTED | Corrupt, encrypted or policy-rejected file | Review file |
| 429 | RATE_LIMITED | Quota/concurrency limit | Honor Retry-After |
| 502 | UPSTREAM_INVALID_RESPONSE | Invalid dependency response | Retry only if idempotent |
| 503 | SERVICE_UNAVAILABLE | Dependency unavailable; durable Job may remain queued | Poll Job; reuse key |
| 504 | UPSTREAM_TIMEOUT | Dependency deadline exceeded | Check Job before retry |
| 500 | INTERNAL_ERROR | Unexpected failure | Use requestId for support |

Every response includes X-Request-ID; JSON errors repeat it as requestId. Python currently uses request_id and AUTH_ERROR; add a boundary mapper instead of silently breaking legacy clients.

### 8.3 Retryability

- Retry transient connection faults, selected 502/503/504, provider throttling after Retry-After and temporary object-store outages.
- Do not retry validation, authentication, authorization, unsupported media, corrupt input or invalid state.
- Retry upload with the same idempotency key only when payload fingerprint is unchanged.
- A timed-out response is ambiguous: query idempotency record/Job before creating another.

## 9. Idempotency, Timeouts and Communication

### 9.1 Idempotency-Key

Required for initial upload, new version, processing request and explicit retry.

Persist an idempotency record in PostgreSQL with principal, Workspace, operation, key hash, request fingerprint, resource/Job ID, response status and expiry. Unique key: (principalId, workspaceId, operation, idempotencyKeyHash).

Same key + same fingerprint returns the original resource/Job response. Same key + different fingerprint returns 409. Never store raw keys or file contents; fingerprint includes stable metadata and server-computed checksum.

### 9.2 Timeouts

| Hop / operation | Target timeout | Notes |
|---|---:|---|
| Browser → Spring metadata API | 10–20 s | Normal CRUD |
| Browser → Spring upload | Configurable by file cap/network | Stream; independent progress |
| Spring → Python health/readiness | 2–5 s | Fail fast |
| Python → Spring claim | 5–10 s | Poll loop; no long-held request |
| Worker heartbeat/progress | 3–5 s | Small payload |
| Worker source read | Storage-specific bounded timeout | Retry transient storage faults |
| Worker processing | Job deadline, not one HTTP request | Heartbeat lease; stage deadlines |
| Worker completion callback | 5–15 s | Idempotent; reconcile lost response |

Current RagServiceClient has configurable short connect and longer read timeouts for synchronous calls. New processing must not hold a browser request open for OCR/parse/embed duration.

### 9.3 Communication choice

| Pattern | Benefits | Costs / risks | MVP |
|---|---|---|---|
| REST | Simple, observable, contract-testable | Not for long-running work | Admission, polling, claim, callbacks |
| Database-backed pull queue | Durable Spring state; no broker; horizontal workers | Poll latency and DB polling load | **Use now** |
| Message Queue | Decoupling, fan-out, buffering | Broker ops, delivery semantics, DLQ and schema governance | Defer until measured need |
| Event-driven | Useful downstream notifications | Requires outbox, replay and ordering | Add outbox when needed |

Do not add RabbitMQ/Kafka/Celery solely to satisfy a diagram. Revisit when queue latency, throughput, consumer groups or backpressure metrics justify it.

## 10. Authentication and Authorization

### 10.1 Public user requests

- Protected routes require user access JWT.
- Spring reloads active user/current role and derives Workspace membership from persisted records.
- Use action permissions: document:read, document:create, document:update, document:download, document:archive, document:delete, job:read, job:cancel, job:retry.
- Resolve resource → Workspace → membership role → action policy. Never trust caller-supplied Workspace ID without checking resource relationship.
- Apply consistent 404 concealment for cross-Workspace IDs where policy requires non-disclosure.
- Current RagWorkspaceAccess.requireReadAccess checks membership existence, not full role/action permission. Replace write-route use with explicit authorization and role/action tests.

### 10.2 Service-to-service requests

MVP controls:
1. Private network/ingress policy; Python and internal Spring paths are not browser-routable.
2. Use two directional service identities: Spring→Python and Python→Spring have distinct credentials/headers; never reuse user JWT, MCP PAT or one directional secret for the other direction.
3. Require non-empty secret at startup in production/staging; fail closed when missing.
4. Compare credentials in constant time; rotate with overlapping key IDs and short migration window.
5. Restrict each service identity to required endpoints/operations.
6. Validate forwarded principal/Workspace context against authenticated service identity and persisted Job; caller-supplied headers alone are not proof.
7. Use short-lived scoped source-read capabilities for object access; do not send broad bucket credentials to Python.
8. Redact secrets and capabilities from logs.

Hardening: mTLS/workload identity or short-lived signed service JWT with audience, issuer, expiry and service subject; bind worker identity and lease token to each claim; separate identities for worker callbacks, provider resolution and general RAG calls.

### 10.3 Current security findings

| Finding | Evidence | Required change |
|---|---|---|
| Spring API-key filter fail-open when key empty | RagServiceApiKeyFilter continues chain if expected key is empty | Startup validation + reject internal calls if missing |
| Python API key enforcement configurable | require_api_key and SecuritySettings | Production/staging cannot disable; deployment tests |
| Internal Spring route authorization broad | P0.6 review notes /api/internal/** and some /api/rag/** are permitted at matcher layer | Explicit service auth per internal route |
| Upload action uses read permission | AcademyDocumentController calls requireReadAccess | Require document:create |
| Forwarded identity headers cross service boundary | RagCallContext/principal headers | Authenticated channel and persisted scope validation |
| Health routes unauthenticated | Python liveness/readiness routes | Private network/probe policy; no public gateway mapping |

Never put service secrets in React environment variables, browser storage, query strings, URLs, OpenAPI examples or client logs.

## 11. Sequence Diagrams

### 11.1 Upload → durable Job → worker pull → result

~~~mermaid
sequenceDiagram
  autonumber
  actor User
  participant FE as React
  participant BE as Spring Public API
  participant DB as PostgreSQL
  participant OBJ as Object Storage
  participant PY as Python Worker
  User->>FE: Select file
  FE->>BE: POST multipart + JWT + Idempotency-Key + X-Request-ID
  BE->>BE: Validate JWT, Workspace and document:create
  BE->>BE: Validate size, extension and detected media type
  BE->>OBJ: Store immutable source object
  OBJ-->>BE: Object reference + checksum
  BE->>DB: Commit Document + Version + Job + idempotency record
  DB-->>BE: Commit success
  BE-->>FE: 202 Document + Version + Job
  loop Poll / claim
    PY->>BE: POST internal worker claim (service auth)
    BE->>DB: Atomic claim + lease token
    DB-->>BE: Claimed Job
    BE-->>PY: Job envelope + scoped source capability
  end
  PY->>OBJ: Read exact DocumentVersion
  PY->>PY: Parse → OCR/Layout → Normalize → Chunk → Embed/Index
  PY->>OBJ: Write normalized output and assets
  PY->>BE: Progress / heartbeat (lease token)
  BE->>DB: Validate lease and persist progress
  PY->>BE: Complete (result manifest)
  BE->>DB: Verify refs + mark Job COMPLETED
  FE->>BE: GET /api/v1/jobs/{jobId}
  BE-->>FE: Status + progress + result summary
~~~

### 11.2 Download exact version

~~~mermaid
sequenceDiagram
  actor User
  participant FE as React
  participant BE as Spring API
  participant DB as PostgreSQL
  participant OBJ as Object Storage
  User->>FE: Download selected version
  FE->>BE: GET version download + JWT
  BE->>DB: Resolve Document → Workspace → Version → object reference
  BE->>BE: Authorize document:download
  BE->>OBJ: Stream exact private object
  OBJ-->>BE: Byte stream
  BE-->>FE: Binary + safe Content-Disposition + nosniff
~~~

### 11.3 Failure and recovery

~~~mermaid
sequenceDiagram
  participant PY as Python Worker
  participant BE as Spring Internal API
  participant DB as PostgreSQL
  PY->>BE: Heartbeat with lease token
  BE->>DB: Renew lease if token current
  Note over PY: Worker crashes / network partition
  BE->>DB: Lease expires
  BE->>DB: Requeue or fail based on attempt policy
  PY->>BE: Late completion with stale token
  BE-->>PY: 409 STALE_LEASE
  Note over BE,DB: New attempt claims Job; effects must be idempotent
~~~

## 12. OpenAPI Specification Strategy

### 12.1 Source of truth

- Maintain public OpenAPI 3.1 at docs/api/openapi-public-v1.yaml (or another approved canonical API-contract directory).
- Maintain internal worker OpenAPI 3.1 at docs/api/openapi-internal-worker-v1.yaml.
- Public spec excludes internal endpoints and secrets.
- FastAPI generated OpenAPI is private/development-only; production docs are disabled or protected.
- Spring OpenAPI generation (e.g. Springdoc) is an implementation choice, not assumed installed.
- CI compares generated schemas with committed contract and checks additive/ breaking changes.
- Generate TypeScript client types only after contract stabilization.

### 12.2 OpenAPI excerpt — public upload and Job status

~~~yaml
openapi: 3.1.0
info:
  title: KnowledgeHub Public API
  version: 1.0.0
servers:
  - url: /api/v1
security:
  - bearerAuth: []
paths:
  /workspaces/{workspaceId}/documents:
    post:
      operationId: uploadWorkspaceDocument
      summary: Upload a document and enqueue processing
      parameters:
        - in: path
          name: workspaceId
          required: true
          schema: { type: string, format: uuid }
        - in: header
          name: Idempotency-Key
          required: true
          schema: { type: string, minLength: 16, maxLength: 128 }
        - in: header
          name: X-Request-ID
          required: false
          schema: { type: string, format: uuid }
      requestBody:
        required: true
        content:
          multipart/form-data:
            schema:
              type: object
              required: [file]
              properties:
                file: { type: string, format: binary }
                title: { type: string, maxLength: 200 }
                description: { type: string, maxLength: 2000 }
                metadata: { type: object, additionalProperties: true }
      responses:
        "202":
          description: Document version stored and durable Job accepted
          content:
            application/json:
              schema: { $ref: "#/components/schemas/UploadAccepted" }
        "400": { $ref: "#/components/responses/BadRequest" }
        "401": { $ref: "#/components/responses/Unauthorized" }
        "403": { $ref: "#/components/responses/Forbidden" }
        "409": { $ref: "#/components/responses/Conflict" }
        "413": { $ref: "#/components/responses/PayloadTooLarge" }
        "415": { $ref: "#/components/responses/UnsupportedMediaType" }
        "503": { $ref: "#/components/responses/ServiceUnavailable" }
  /jobs/{jobId}:
    get:
      operationId: getProcessingJob
      parameters:
        - in: path
          name: jobId
          required: true
          schema: { type: string, minLength: 1 }
      responses:
        "200":
          description: Job state and progress
          content:
            application/json:
              schema: { $ref: "#/components/schemas/JobResponse" }
        "401": { $ref: "#/components/responses/Unauthorized" }
        "404": { $ref: "#/components/responses/NotFound" }
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
  schemas:
    UploadAccepted:
      type: object
      required: [success, data, requestId]
      properties:
        success: { type: boolean, const: true }
        requestId: { type: string, format: uuid }
        data:
          type: object
          required: [document, job]
          properties:
            document: { type: object }
            job: { $ref: "#/components/schemas/JobSummary" }
    JobSummary:
      type: object
      required: [id, status, documentId, documentVersionId]
      properties:
        id: { type: string }
        status:
          type: string
          enum: [PENDING, QUEUED, RUNNING, RETRYING, COMPLETED, FAILED, CANCELLED]
        documentId: { type: string, format: uuid }
        documentVersionId: { type: string, format: uuid }
    JobResponse:
      type: object
      required: [success, data, requestId]
      properties:
        success: { type: boolean, const: true }
        requestId: { type: string, format: uuid }
        data: { $ref: "#/components/schemas/JobSummary" }
  responses:
    BadRequest: { description: Invalid request }
    Unauthorized: { description: Authentication required }
    Forbidden: { description: Action not allowed }
    NotFound: { description: Resource unavailable }
    Conflict: { description: State or idempotency conflict }
    PayloadTooLarge: { description: Upload exceeds policy }
    UnsupportedMediaType: { description: Unsupported file type }
    ServiceUnavailable: { description: Required service unavailable }
~~~

This is an excerpt, not a complete generated OpenAPI file. Full specification must enumerate every public/internal operation, schemas, headers, errors, security requirements, multipart limits and deprecation metadata before implementation is contract-complete.

### 12.3 Documentation and CI gates

- Validate YAML syntax and OpenAPI 3.1 schema.
- Validate example JSON against schemas.
- Generate Spring/TypeScript models or run schema-diff checks.
- Contract-test Spring ↔ Python worker payloads.
- Ensure internal routes never appear in public OpenAPI.
- Document 2xx, 4xx and relevant 5xx for every public operation.
- Mark legacy routes deprecated only after replacement and migration window exist.

## 13. Frontend Integration

### 13.1 Client modules

Frontend calls only Spring:
- documentApi: list/detail/upload/metadata/archive/download/versions/assets.
- jobApi: detail/history/events/cancel/retry.
- processingApi: exact-version processing projection/result summary.
- Shared client: bearer token, refresh coordination, request ID, standardized errors and retry policy.

Never store service keys or object-store credentials in frontend config. Browser holds only user-session credentials according to existing session design.

### 13.2 Upload versus processing state

Keep these separate:
- Byte upload: queued → uploading → accepted | failed | cancelled.
- Server Job: PENDING → QUEUED → RUNNING → RETRYING → COMPLETED | FAILED | CANCELLED.

100% XHR progress means bytes were sent. UI changes to accepted only after Spring returns 202 with DocumentVersion and Job IDs.

### 13.3 Polling

- Poll only non-terminal Jobs.
- Use bounded adaptive interval/backoff; stop on terminal state.
- On 401, use shared refresh coordinator once; do not create another Job.
- On network timeout, query known Job/idempotency record before retrying mutation.
- Honor Retry-After for 429/503.
- Use polling for MVP; add SSE only when measured need justifies it.

## 14. Migration Plan

### Phase A — Security and contract foundation (P0)

1. Fail closed when Spring/Python service-auth configuration is missing.
2. Restrict internal routes and health probes to private network / worker identity.
3. Replace upload requireReadAccess with document:create.
4. Add request ID propagation and standard public error mapper.
5. Freeze public/internal OpenAPI contracts and enum mapping.
6. Add contract tests for legacy and target endpoints.

### Phase B — Canonical Spring upload orchestration (P1)

1. Introduce FileStoragePort and local adapter; then selected S3-compatible adapter.
2. Persist immutable DocumentVersion and object reference.
3. Create Job and idempotency record durably in Spring transaction.
4. Return 202 after durable acceptance; remove synchronous Python parsing from browser request path.
5. Make Python pull worker read exact version via scoped object capability.
6. Preserve /api/documents/upload as adapter to the new application service until FE migration.

### Phase C — Processing and asset integration (P1)

1. Register NormalizedDocument and asset manifests by exact version.
2. Add Spring-authorized result/asset list and download APIs.
3. Validate worker lease, attempt and version on every callback.
4. Ensure late callbacks cannot mutate current version or terminal Job.
5. Keep vector/BM25 indexes derived and rebuildable.

### Phase D — Client migration and deprecation (P2)

1. Update React wrappers to /api/v1.
2. Add generated types and remove duplicate DTO definitions.
3. Monitor legacy route usage.
4. Deprecate old routes with a published window; remove only after usage is zero and compatibility tests pass.

### Legacy route mapping

| Current observed route | Target route | Migration |
|---|---|---|
| POST /api/documents/upload | POST /api/v1/workspaces/{workspaceId}/documents | Adapter; retain old response until FE migration |
| GET /api/documents/{id} | GET /api/v1/documents/{documentId} | Adapter |
| GET /api/documents/{id}/download | GET /api/v1/documents/{documentId}/download | Adapter; same auth policy |
| GET /api/documents/{id}/preview | GET /api/v1/documents/{documentId}/preview | Adapter |
| GET /api/documents/{id}/ingest-status | GET /api/v1/jobs/{jobId} or processing projection | Resolve Job from persisted relation |
| POST /api/rag/ingest/jobs | Internal worker/job application service | Not public Job create |
| POST /api/rag/ingest/jobs/next | POST /api/internal/v1/worker/jobs/claim | Authenticated worker adapter |
| POST /api/v2/documents/upload (Python) | Spring upload API | Internal/legacy only; remove browser path |
| GET /api/v2/documents/{id}/status (Python) | Spring Job/processing projection | Internal diagnostics only |

## 15. Observability and Operations

- Propagate X-Request-ID across Spring, Python and callbacks; use traceparent when tracing is enabled.
- Log route template, method, status, latency, service identity, Job ID, DocumentVersion ID and error code; never log source text, tokens, signed URLs or object keys.
- Metrics: request count/latency/error by route; upload bytes/rejections; Job queue age, claim latency, attempts, stage duration, stale leases, retry/failure/cancel rate; worker throughput; storage failures.
- Separate user-facing Job progress from internal stage telemetry.
- Alert on queue age, repeated worker failure, stale lease loops, missing objects, service-auth failures and elevated 5xx.
- Health/readiness must not expose environment variables, provider config, stack traces or credentials.

## 16. Testing and Acceptance Criteria

### 16.1 Contract tests
- [ ] Public OpenAPI validates as 3.1 and contains all public operations.
- [ ] Internal worker OpenAPI is separate and not publicly served.
- [ ] Spring DTOs and React generated types match public schemas.
- [ ] Python worker payloads match internal schemas.
- [ ] Examples validate; timestamps and enum casing are consistent.
- [ ] Error envelope and X-Request-ID match across Spring and Python.
- [ ] Legacy adapters preserve current frontend behavior during migration.

### 16.2 Security and isolation
- [ ] Missing/blank service credential causes startup failure or rejection in production/staging.
- [ ] Browser cannot reach Python internal endpoints.
- [ ] Cross-Workspace Document, Version, Asset and Job IDs cannot be read or mutated.
- [ ] Worker cannot claim a Job outside allowed capabilities/pool.
- [ ] Stale lease/wrong attempt callbacks are rejected.
- [ ] Upload requires document:create, not document:read.
- [ ] No public response includes local paths, object keys, credentials or stack traces.

### 16.3 Reliability and consistency
- [ ] Same Idempotency-Key + same payload returns same accepted resource/Job.
- [ ] Same key + different payload returns 409.
- [ ] Object write followed by DB failure is compensated/reconciled as orphan.
- [ ] DB commit followed by worker outage leaves Job durable and recoverable.
- [ ] Timeout does not create duplicate Job.
- [ ] Old-version completion cannot overwrite current version.
- [ ] Result manifest is verified before Job completion.
- [ ] Retry creates linked Job; cancellation is cooperative and audited.

### 16.4 Performance
- [ ] Upload streams to storage without unbounded in-memory buffering.
- [ ] Worker claim is atomic under concurrent replicas.
- [ ] Polling backoff prevents hot-loop DB load.
- [ ] Large results/assets use object references or streaming, not Job-row JSON blobs.
- [ ] Pagination/filter fields are indexed and page size bounded.

## 17. Open Decisions

| ID | Decision | Recommended default |
|---|---|---|
| OQ-01 | Production S3-compatible object store | Keep provider-neutral port; choose from deployment constraints |
| OQ-02 | Public SSE for Job events | Polling for MVP; measure before SSE |
| OQ-03 | Internal auth: API key or mTLS/workload identity | Separate API key for MVP, fail-closed; mTLS hardening |
| OQ-04 | Project ↔ Workspace mapping | Workspace is the tenant boundary; legacy Project/course IDs are metadata/compatibility references until a data-verified mapping ADR exists |
| OQ-05 | Full OpenAPI source location | docs/api/ unless repo convention selects another |
| OQ-06 | MEMBER write permissions | Read-only until approved |
| OQ-07 | Python v2 upload retirement | After React/Spring migration and usage evidence |
| OQ-08 | Asset download via Spring proxy or short-lived URL | Spring proxy for MVP; scoped capability for worker |

## 18. Source References

### Spring Boot
- backend/src/main/java/com/knowledgehub/controller/academyhub/AcademyDocumentController.java
- backend/src/main/java/com/knowledgehub/service/impl/DocumentServiceImpl.java
- backend/src/main/java/com/knowledgehub/controller/RagIngestJobController.java
- backend/src/main/java/com/knowledgehub/rag/RagServiceClient.java
- backend/src/main/java/com/knowledgehub/security/RagServiceApiKeyFilter.java
- backend/src/main/java/com/knowledgehub/rag/RagCallContext.java
- backend/src/main/java/com/knowledgehub/rag/RagWorkspaceAccess.java

### Python FastAPI
- rag-service/app/main.py
- rag-service/app/api/v1/health.py
- rag-service/app/api/v2/router.py
- rag-service/app/api/v2/documents.py
- rag-service/app/core/security.py
- rag-service/app/core/middleware.py
- rag-service/app/core/errors.py
- rag-service/app/rag/ingest_service.py
- rag-service/app/rag/ingest_worker.py

### Frontend
- frontend/src/api/client.js
- frontend/src/api/documents.js

### Architecture baseline
- docs/architecture/05_API_CONTRACT.md
- docs/architecture/08_JOB_PROCESSING.md
- docs/architecture/09_SECURITY_AND_PERMISSION.md
- docs/architecture/10_OBSERVABILITY_AND_ERROR_HANDLING.md
- docs/architecture/phase-1/01_DOCUMENT_MANAGEMENT.md
- docs/architecture/phase-1/02_FILE_UPLOAD_AND_STORAGE.md
- docs/architecture/phase-1/03_PYTHON_DOCUMENT_PROCESSING.md
- docs/architecture/phase-1/04_NORMALIZED_DOCUMENT_SCHEMA.md
- docs/architecture/phase-1/05_OCR_LAYOUT_ASSET_EXTRACTION.md
- docs/architecture/phase-1/06_JOB_PROCESSING_WORKFLOW.md


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
