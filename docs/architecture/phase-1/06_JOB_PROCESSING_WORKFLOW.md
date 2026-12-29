# P1.6 — JOB PROCESSING & WORKFLOW ARCHITECTURE

> Phase 1 — Document Intelligence & Parsing Foundation  
> Task P1.6 — Job Processing & Workflow Architecture  
> Status: DESIGN PROPOSAL; chưa triển khai code, database migration, API hoặc infrastructure.  
> Baseline: Phase 0 P0.8 + P1.1–P1.5 và focused source review trên branch \`feature/phase-1-document-management\`, 29/12/2026.  
> Depends on: P1.1 Document Management, P1.2 File Upload & Storage, P1.3 Python Document Processing, P1.4 Normalized Document Schema, P1.5 OCR/Layout/Asset Extraction.

## 1. Objective and Scope

Thiết kế workflow/job processing thống nhất cho các tác vụ document dài hạn trong Phase 1:
- Spring Boot tạo, sở hữu và quản lý durable Job state.
- Python RAG Service nhận task, claim/execute pipeline, báo cáo progress và kết quả.
- React theo dõi trạng thái, lịch sử và thực hiện action được cấp quyền.
- Hỗ trợ parsing, OCR, layout, asset extraction, normalization và các stage tiếp theo mà không tạo queue/job system thứ hai.
- Bảo đảm retry/recovery an toàn theo mô hình at-least-once execution và idempotent effects.

### 1.1 In scope

- Canonical Job lifecycle và transition rules.
- Spring/Python responsibility boundary.
- REST polling/claim protocol và lựa chọn communication cho MVP.
- Retry, timeout, idempotency, duplicate prevention, cancellation, failure recovery.
- Public API contract, internal worker contract.
- Frontend progress/history/actions.
- Metrics, logs, traces, alerts và operational recovery.

### 1.2 Out of scope

- Thay thế Spring database-backed queue bằng RabbitMQ/Kafka/Redis/Celery.
- Workflow orchestration platform tổng quát.
- Chia mỗi parser/OCR/chunk/embed/index stage thành một queue job riêng.
- Thay đổi DocumentVersion/NormalizedDocument/Asset schema đã định nghĩa ở P1.1–P1.5.
- Thực hiện code hoặc migration trong task thiết kế.
- Durable agent workflow cho chat tương tác; chat ngắn hạn tiếp tục sync/streaming.

### 1.3 Core architecture decisions

1. **Spring is the source of truth:** Job state, attempts, retry schedule, cancellation request, lease và history do Spring quản lý trong PostgreSQL.
2. **Python executes, does not own business state:** Python không tự tạo authoritative Job row hoặc tự quyết định retry schedule.
3. **Database-backed queue first:** Dùng job table hiện có; REST là control plane cho worker claim/progress/result.
4. **At-least-once execution:** Không tuyên bố exactly-once; handler phải idempotent và có checkpoint/reconciliation.
5. **Composite document pipeline:** Một document ingest Job điều phối các stage parse → OCR/layout (nếu cần) → normalize → chunk → persist → embed/index.
6. **No unnecessary broker:** Chỉ xem xét broker khi metrics chứng minh database polling/claim là bottleneck.
7. **Frontend never talks to Python:** React chỉ gọi public Spring API.
8. **Status and progress are durable:** Mọi state transition quan trọng được lưu; progress updates được throttle.
9. **Lease fencing:** Worker cũ không thể ghi progress/result sau khi lease đã bị thay thế.
10. **Document state and Job state are separate:** Job COMPLETED không đồng nghĩa document READY nếu reconciliation/validation chưa đạt.

## 2. Current Source Baseline

### 2.1 Existing architecture documented in P0.8

P0.8 — \`docs/architecture/08_JOB_PROCESSING.md\` — đã mô tả durable ingest queue hiện tại:

| Component | Existing behavior documented in P0.8 | P1.6 implication |
|---|---|---|
| Spring \`RagIngestJob\` | Persist job ID, document ID, source path, checksum, status, progress, attempts, metadata and timestamps. | Reuse durable job record; evolve schema additively. |
| \`RagIngestJobStatus\` | QUEUED, RUNNING, SUCCEEDED, FAILED, DELETED. | Map legacy values to canonical lifecycle; avoid breaking old clients. |
| \`RagIngestJobController\` | Create/read/list/update/reserve/recover endpoints under \`/api/rag/ingest/jobs\`. | Keep as compatibility adapter while introducing versioned public/internal API. |
| \`RagIngestJobServiceImpl\` | Creates, reserves, increments attempts, updates progress/status and recovers stale jobs. | Move all transition/retry decisions into one application service. |
| Python \`DurableIngestQueue\` | Thin wrapper around Spring backend job endpoints. | Keep REST adapter; do not introduce a second Python queue database. |
| \`DocumentIngestWorker\` | Polls queue, processes document, reports progress and updates document status. | Evolve into typed worker/handler registry when needed. |
| FastAPI v2 upload | Returns 202 for accepted upload and exposes document status. | Preserve compatibility; add canonical Job status API. |

P0.8 describes Spring as the owner of durable job rows and Python as the polling worker. The current queue is database-backed and shared through Spring rather than a separate Python relational queue.

### 2.2 Existing lifecycle and reliability behavior

P0.8 records the following current behavior/gaps:

- Persisted statuses: QUEUED, RUNNING, SUCCEEDED, FAILED, DELETED.
- Document lifecycle is separate and limited to ACTIVE, ARCHIVED, DELETED. Processing readiness is a projection from the latest applicable Job for a DocumentVersion.
- Default max attempts: 3.
- Worker polling interval: 0.25 seconds.
- Stale running threshold: 300 seconds by default.
- Failure can return job to QUEUED immediately while attempts remain.
- Stale-job recovery requeues or fails jobs.
- Worker startup reconciles documents left in processing.
- \`NeedsOCRError\` is currently non-retryable and maps the document to needs_ocr; the Job is marked failed.
- No explicit PENDING, RETRYING or CANCELLED status in the current persisted enum.
- No lease token/heartbeat contract; stale detection relies on timestamps.
- Reservation read-then-update needs an explicit atomic concurrency guarantee.
- No dedicated broker DLQ; FAILED rows are retained failure records.
- Retry has no persisted delayed \`available_at\` schedule.
- Progress is coarse.
- Resource/job creation is not fully atomic across file storage, document registration and job association.
- Local file paths are unsafe when independent worker replicas do not share the same filesystem.
- No generic job type/version or explicit result reference is established in the current model.

P1.6 treats P0.8 as the baseline design and focuses on turning it into a Phase 1 workflow contract. These observations are not claims that runtime tests were run in this task.

### 2.3 Phase 1 integration constraints

| Prior task | Constraint for P1.6 |
|---|---|
| P1.1 Document Management | Spring owns Document, DocumentVersion, workspace access and document lifecycle. |
| P1.2 File Upload & Storage | Job references immutable DocumentVersion and scoped source object; never rely on an arbitrary per-instance local path. |
| P1.3 Python Processing | Python ParserRegistry/ProcessingCoordinator executes format-specific parsing. |
| P1.4 NormalizedDocument | Job result references immutable normalized output and schema version; do not store large JSON payload in Job row. |
| P1.5 OCR/Layout/Assets | OCR/layout/assets are stages/capabilities inside document processing; optional stage failure policy is explicit. |
| P0.8 Job Processing | Reuse Spring-backed durable queue, polling and worker pattern; harden claim/retry/recovery. |

### 2.4 P1.6 key gaps to close

1. Canonical state vocabulary differs from legacy enum.
2. Job reservation requires atomic claim/lease/fencing.
3. Retry delay must be persisted instead of sleeping or immediately requeueing.
4. Worker heartbeat must be independent from progress updates.
5. Cancellation needs a separate intent and cooperative stop protocol.
6. API contracts need to distinguish public user actions from internal worker operations.
7. Job result must reference normalized output/asset manifest, not carry large artifacts.
8. Job status history and audit trail need explicit retention.
9. Frontend progress must not infer success from 100% upload progress.
10. Recovery must reconcile document state, normalized result, assets and index effects.

## 3. Target Architecture

### 3.1 Ownership matrix

| Responsibility | Spring Boot | Python RAG Service | React |
|---|---|---|---|
| Create Job and idempotency | Authoritative | No | Submit command via Spring |
| Persist Job state | Authoritative | No | Read-only |
| Claim/lease ownership | Authoritative API + DB | Requests/holds lease token | No |
| Retry classification and schedule | Authoritative policy | Reports normalized failure and retry hints | Retry action only requests new attempt/replay |
| Execute parser/OCR/layout/normalization | No | Authoritative execution | No |
| Persist Document/Version lifecycle | Authoritative | No | Read via API |
| Persist normalized output/asset refs | Own metadata and authorized references | Writes artifacts through scoped port and reports refs | Read via authorized API |
| Progress reporting | Validates and persists | Reports stage/progress | Displays |
| Cancellation | Authorizes and records request | Stops cooperatively at safe checkpoints | Requests cancel |
| History and audit | Authoritative | Emits execution metadata | Displays |
| Notifications | Public API/push gateway | No direct browser notification | Polls initially; SSE later |

### 3.2 Architecture diagram

~~~mermaid
flowchart LR
  FE[React Document UI] -->|JWT REST| PUB[Spring Public Job API]
  PUB --> AUTH[Workspace / Document Policy]
  AUTH --> APP[Job Application Service]
  APP --> DB[(PostgreSQL: Jobs + Job Events)]
  APP --> DOC[Document / Version Domain]
  APP --> OUT[Dispatch / Reconciliation]
  WORKER[Python Worker] -->|poll / claim| INT[Spring Internal Worker API]
  INT --> DB
  WORKER --> EXEC[Processing Coordinator]
  EXEC --> PARSE[Parse / OCR / Layout / Normalize]
  EXEC --> CHUNK[Chunk / Persist / Embed / Index]
  EXEC --> ART[Derived Artifact Store]
  ART --> OBJ[(Private Object Storage)]
  WORKER -->|heartbeat / progress / complete / fail| INT
  INT --> APP
  APP --> DOC
  PUB -->|poll / future SSE| FE
~~~

### 3.3 Control plane vs data plane

- **Control plane:** Job identity, state, attempts, lease, cancellation, progress, result references and authorization. Spring owns it.
- **Data plane:** Source file bytes, rendered pages, OCR output, normalized JSON, extracted assets, chunks and embeddings. Storage/processing adapters own these artifacts.
- Job row stores references and bounded summaries only.
- Python receives scoped capabilities to read the exact DocumentVersion and write derived artifacts; it does not receive broad object-store credentials.
- Frontend never receives internal object keys, lease tokens, provider credentials or worker endpoint URLs.

### 3.4 Sequence diagram — submit, claim, execute and complete

~~~mermaid
sequenceDiagram
  autonumber
  actor User
  participant FE as React
  participant Spring as Spring Job API
  participant DB as PostgreSQL
  participant Worker as Python Worker
  participant Store as Source / Derived Storage

  User->>FE: Upload document
  FE->>Spring: POST /api/v1/workspaces/{workspaceId}/documents + Idempotency-Key
  Spring->>Spring: Authorize workspace and document version
  Spring->>Store: Verify durable source reference
  Spring->>DB: Commit Document(ACTIVE) + Version + Job(QUEUED) + outbox
  DB-->>Spring: Commit
  Spring-->>FE: 202 Accepted (jobId, statusUrl)
  FE->>Spring: GET /jobs/{jobId}
  Spring->>DB: Read status/progress
  DB-->>Spring: QUEUED
  Spring-->>FE: QUEUED
  Worker->>Spring: POST /api/internal/v1/worker/jobs/claim
  Spring->>DB: Atomic claim + lease token + attempt
  DB-->>Spring: Claimed Job
  Spring-->>Worker: Job envelope + scoped source capability
  Worker->>Store: Read immutable DocumentVersion
  Worker->>Worker: Parse / OCR / layout / normalize / index
  loop While processing
    Worker->>Spring: Heartbeat (lease token)
    Spring->>DB: Extend lease if token current
    Worker->>Spring: Progress milestone
    Spring->>DB: Persist stage/progress if token current
  end
  Worker->>Store: Persist normalized result and asset manifest
  Worker->>Spring: Complete (result refs + lease token)
  Spring->>Store: Verify result/asset references
  Spring->>DB: Mark COMPLETED + append event
  DB-->>Spring: Commit
  Spring-->>Worker: Completion accepted
  FE->>Spring: GET /jobs/{jobId}
  Spring-->>FE: COMPLETED + result summary
~~~ 

## 4. Job Lifecycle and State Machine

### 4.1 Canonical statuses

| Status | Meaning | Worker eligible? | Terminal? |
|---|---|---:|---:|
| PENDING | Job accepted and persisted, but admission prerequisites are not complete. | No | No |
| QUEUED | Job is ready and eligible for worker claim. | Yes | No |
| RUNNING | A worker has claimed the job with a valid lease and is executing it. | Already claimed | No |
| RETRYING | A retryable failure occurred; waiting until \`availableAt\`. | No, until due | No |
| COMPLETED | All required stages and consistency checks succeeded. | No | Yes |
| FAILED | Permanent failure or retry budget exhausted. | No | Yes |
| CANCELLED | Cancellation completed; no further attempt is scheduled. | No | Yes |

**PENDING vs QUEUED**
- PENDING means accepted but not dispatchable (e.g. object upload finalization, source verification, transactional outbox dispatch or dependency wait).
- QUEUED means all admission checks passed and the job can be claimed now.
- For a simple upload whose source is already durable and verified, Spring may create the Job directly as QUEUED.
- Do not use PENDING as a synonym for “waiting in queue”.

**RETRYING vs QUEUED**
- RETRYING is a delayed retry state with a persisted future \`availableAt\`.
- At \`availableAt <= now\`, Spring scheduler/recovery transitions RETRYING → QUEUED.
- Worker must not claim a RETRYING job before it becomes due.

### 4.2 State machine

~~~mermaid
stateDiagram-v2
  [*] --> PENDING: accept / prerequisites pending
  [*] --> QUEUED: accept / source ready

  PENDING --> QUEUED: source verified / dispatch ready
  PENDING --> CANCELLED: cancel

  QUEUED --> RUNNING: atomic claim + lease
  QUEUED --> CANCELLED: cancel before claim

  RUNNING --> COMPLETED: required stages committed + validated
  RUNNING --> RETRYING: retryable failure + budget remains
  RUNNING --> FAILED: permanent failure / budget exhausted
  RUNNING --> CANCELLED: worker stopped safely
  RUNNING --> QUEUED: lease expired + recovery requeues

  RETRYING --> QUEUED: availableAt reached
  RETRYING --> CANCELLED: cancel retry

  COMPLETED --> [*]
  FAILED --> [*]
  CANCELLED --> [*]
~~~

### 4.3 Transition rules

| From | To | Trigger | Guard / rule |
|---|---|---|---|
| PENDING | QUEUED | Admission complete | Source/version exists, validated and dispatchable. |
| PENDING | CANCELLED | User/admin cancel | Authorized; no worker has claimed. |
| QUEUED | RUNNING | Worker claim | Atomic claim succeeds; attempts increment; lease assigned. |
| QUEUED | CANCELLED | User/admin cancel | No active lease. |
| RUNNING | COMPLETED | Worker completion | Current lease token, all required stages committed, result/assets validated. |
| RUNNING | RETRYING | Retryable failure | Current lease token and attempts remain; persist next availableAt. |
| RUNNING | FAILED | Permanent/exhausted failure | Current lease token; persist sanitized error. |
| RUNNING | CANCELLED | Worker acknowledges cancellation | Stop at safe checkpoint; no further writes. |
| RUNNING | QUEUED | Lease recovery | Lease expired; current owner invalidated; retry budget remains. |
| RUNNING | FAILED | Lease recovery | Expired lease and attempt/deadline policy exhausted. |
| RETRYING | QUEUED | Retry scheduler | availableAt reached and job not cancelled. |
| RETRYING | CANCELLED | User/admin cancel | Authorized; no active worker. |

Terminal states: COMPLETED, FAILED, CANCELLED. They cannot transition back to non-terminal states. A manual replay creates a new Job linked to the original using \`replayOfJobId\`; it does not mutate a terminal Job.

### 4.4 Legacy status mapping

| Existing persisted value (P0.8) | Canonical public status | Migration rule |
|---|---|---|
| QUEUED | QUEUED | Direct mapping |
| RUNNING | RUNNING | Direct mapping, but require lease hardening |
| SUCCEEDED | COMPLETED | API mapping first; storage enum migration later |
| FAILED | FAILED | Direct mapping |
| DELETED | CANCELLED only when processing was explicitly stopped | Preserve legacy value until historical meaning is classified; deletion itself belongs to Document lifecycle |

Do not immediately rename the persisted enum if old controllers, Python queue adapter or frontend depend on it. Introduce a canonical API mapping, update all consumers, then migrate storage with compatibility tests.

### 4.5 Job state vs Document state

Job and Document are different aggregates:

| Job status | Document.status | Processing projection |
|---|---|---|
| PENDING / QUEUED / RUNNING / RETRYING | ACTIVE | Processing projection reflects the exact Job status/stage; Document lifecycle is unchanged |
| COMPLETED | ACTIVE | Processing projection COMPLETED only after Spring verifies normalized result and required asset refs |
| FAILED | ACTIVE | Processing projection FAILED with safe error code; Document remains available for retry/new version |
| CANCELLED | ACTIVE | Processing projection CANCELLED; cancellation does not imply archive/delete |

ARCHIVED and DELETED are independent Document lifecycle states and are never Job statuses.

A Job can be COMPLETED while optional features are unavailable only if its declared completion policy permits partial output. The result must carry warnings/quality state. Job completion is allowed only after Spring validates and registers the NORMALIZED_DOCUMENT and required asset references; Document.status remains ACTIVE and processing projection reports the Job outcome.

## 5. Job Data Model

### 5.1 Job record

Recommended logical fields (additive evolution of existing \`RagIngestJob\`):

| Field | Type | Purpose |
|---|---|---|
| id | opaque string (current `varchar(64)`) | Stable Job identity; preserve legacy primary key and do not promise UUID |
| workspaceId | UUID | Authorization, isolation and query scope |
| resourceType | enum/string | document, workspace, batch |
| resourceId | UUID | Primary resource |
| documentVersionId | UUID/null | Immutable source version for document work |
| jobType | string | e.g. document.process |
| jobVersion | integer | Handler payload contract version |
| status | enum | Canonical lifecycle |
| stage | string/null | Current stage |
| progress | decimal 0..1/null | Overall estimate; null if not measurable |
| payloadRef | opaque ref/null | Immutable source/manifest reference |
| payloadMetadata | JSON | Small validated options only |
| resultAssetId | UUID/null | Registered NORMALIZED_DOCUMENT row in `document_assets`; not a raw object key |
| resultMetadata | JSON | Bounded summary, counts and warnings |
| errorCode | string/null | Stable normalized code |
| errorMessage | string/null | Sanitized user-safe message |
| attemptCount | integer | Attempts started; incremented on claim |
| maxAttempts | integer | Total attempts including initial |
| availableAt | timestamp | Earliest eligible claim time |
| deadlineAt | timestamp/null | Absolute job deadline |
| leaseOwner | string/null | Worker instance ID |
| leaseToken | opaque random token/null | Fencing token; never sent to browser |
| leaseExpiresAt | timestamp/null | Current claim expiry |
| cancelRequestedAt | timestamp/null | Cooperative cancellation intent |
| idempotencyKey | string/null | Scoped operation key |
| correlationId | string/null | Request/trace correlation |
| replayOfJobId | UUID/null | Parent-child/replay lineage |
| createdAt / updatedAt | timestamp | Lifecycle timestamps |
| startedAt / completedAt | timestamp/null | Execution timestamps |

Large source bytes, full normalized JSON, page images, OCR output, asset binaries, chunks and embeddings must not be stored in the Job row.

### 5.2 Job event history

Use a small append-only \`job_events\` table (or equivalent audited event record) for meaningful lifecycle events:

- JOB_ACCEPTED, JOB_QUEUED, JOB_CLAIMED.
- STAGE_STARTED, STAGE_COMPLETED, PROGRESS_MILESTONE.
- RETRY_SCHEDULED, LEASE_EXPIRED, CANCEL_REQUESTED, CANCELLED.
- JOB_COMPLETED, JOB_FAILED, JOB_REPLAYED.

Each event has eventId, jobId, eventType, status/stage snapshot, attempt, occurredAt, actorType, workerId (internal), correlationId and bounded safe metadata.

Do not persist every token/page/chunk progress tick as an event. Keep latest progress on Job row and append only stage changes, retries and terminal transitions. Retention should be configurable.

### 5.3 Job type and version

Initial job type:
- \`document.process\` — composite document pipeline including native parsing, optional OCR/layout/assets, normalized validation and configured downstream indexing.
- Reprocessing is a command against an existing immutable version, not a second Job type. It creates a new `document.process` Job with a new idempotency key and the selected processing profile.

Do not introduce separate OCR, layout, parse, chunk and embed queue jobs in MVP. P1.5 capabilities are stages within \`document.process\`. Split a stage into an independent Job only if independent scheduling/scaling/retry ownership is justified by production evidence.

The worker dispatches by \`jobType + jobVersion\`; unsupported versions fail with a stable error and no arbitrary deserialization.

### 5.4 Job payload envelope

Illustrative internal payload (not a public browser request):

~~~json
{
  "id": "job-opaque-id",
  "jobType": "document.process",
  "jobVersion": 1,
  "workspaceId": "workspace-uuid",
  "resource": {
    "type": "document",
    "id": "document-uuid",
    "versionId": "document-version-uuid"
  },
  "source": {
    "sourceRef": "opaque-scoped-source-reference",
    "sha256": "source-checksum",
    "mediaType": "application/pdf",
    "sizeBytes": 1048576
  },
  "options": {
    "languageHints": ["vi", "en"],
    "processingProfile": "balanced"
  },
  "originRequestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2",
  "correlationId": "job-opaque-id"
}
~~~

The worker must resolve source access through a scoped internal capability. Never trust a client-supplied object key/path or expose the internal payload envelope to the frontend. `originRequestId` records the accepted upload/reprocess request for audit; `jobId` is the durable processing correlation key. Omit `correlationId` for a single Job; use it only when grouping multiple Jobs in a higher-level batch operation. Each worker HTTP callback carries its own `X-Request-ID` as defined by P1.13.

## 6. Backend Responsibilities — Spring Boot

### 6.1 Job application service

Spring is responsible for:
1. Authenticate caller and authorize create/read/cancel/retry/replay actions.
2. Create Job after source/version admission checks.
3. Enforce idempotency and duplicate prevention.
4. Persist state, stage, progress, attempt, lease, error and result references.
5. Validate every state transition.
6. Expose paginated Job status/history APIs.
7. Claim jobs for Python workers atomically.
8. Validate lease token on heartbeat/progress/completion/failure.
9. Schedule retries using availableAt and backoff.
10. Record cancellation intent and reconcile worker stop.
11. Reconcile stale leases, orphan jobs/documents and result/asset consistency.
12. Notify frontend through polling initially, with SSE as a future adapter.

### 6.2 Transaction boundaries

- Job creation + Document processing intent should be committed atomically when both records are in the same PostgreSQL transaction.
- If object storage upload is outside the DB transaction, use a staged source state and reconciliation/cleanup; do not pretend object storage and DB share an ACID transaction.
- Claim/lease assignment is one short DB transaction with row lock or conditional update.
- Parsing/OCR/embedding/indexing never run inside a Spring DB transaction.
- Progress and heartbeat updates are short independent writes.
- Completion commits result references and terminal status only after required artifact checks.
- Use transactional outbox only if dispatch is decoupled from polling or an event publisher must be reliable. It is not mandatory for a worker that directly polls the same Job table.

### 6.3 Atomic claim and fencing

Preferred PostgreSQL strategy:
- Select eligible QUEUED jobs ordered by priority/availableAt/createdAt using \`FOR UPDATE SKIP LOCKED\`, or one conditional \`UPDATE ... RETURNING\`.
- Set RUNNING, leaseOwner, cryptographically random leaseToken, leaseExpiresAt and increment attemptCount.
- Commit immediately.
- Return only the claimed task envelope and short-lived scoped capabilities.
- Every worker write includes jobId + leaseToken + expected status/attempt.
- Spring rejects progress, heartbeat, completion and failure updates if token is stale or state is terminal.

A transaction around a separate read and update is not sufficient proof of exclusive claim. Add concurrent-worker tests.

### 6.4 Job ownership and security

- Public Job queries must join/derive workspace authorization from persisted Job/Document records.
- Job ID is not a bearer credential; prevent IDOR.
- Worker endpoints use service-to-service authentication, not end-user JWT passthrough.
- Lease token is secret execution capability; do not log or expose it to UI.
- A worker may only read the DocumentVersion referenced by the claimed Job.
- Result refs/assets must be scoped to the same workspace/document/version/job.

## 7. Python Responsibilities — Worker and Processing Pipeline

### 7.1 Worker loop

Python worker responsibilities:
1. Poll Spring internal claim endpoint with bounded long-poll/poll interval.
2. Validate job envelope type/version and required fields.
3. Resolve exact immutable source version using scoped read capability.
4. Execute the registered \`DocumentProcessExecutor\`.
5. Report heartbeat independently from stage progress.
6. Report stage/progress milestones with lease token.
7. Write normalized result and derived assets through storage ports.
8. Return bounded result metadata and opaque references.
9. Report normalized failure category and retry hint; Spring owns retry decision.
10. Observe cancellation between safe checkpoints and stop.
11. Clean temporary files and release local resources.
12. Stop claiming new work during graceful shutdown.

### 7.2 Composite document processing stages

~~~mermaid
flowchart TD
  A[Claim document.process Job] --> B[Validate lease and source version]
  B --> C[Native parser / file inspection]
  C --> D[Page assessment]
  D --> E{OCR or layout required?}
  E -->|Yes| F[OCR + layout + table + asset extraction]
  E -->|No| G[Native structure + asset extraction]
  F --> H[Merge evidence and reading order]
  G --> H
  H --> I[Build NormalizedDocument]
  I --> J[Schema and asset validation]
  J --> K[Persist immutable normalized result]
  K --> L[Chunking / persistence / embedding / index]
  L --> M[Reconcile required outputs]
  M --> N[Report completion with result refs]
~~~

Stage names MUST use the P1.14 canonical codes: `WAITING_FOR_WORKER`, `FETCH_SOURCE`, `VALIDATE_SOURCE`, `DETECT_FORMAT`, `PARSE_NATIVE`, optional `OCR`, optional `LAYOUT_ANALYSIS`, optional `EXTRACT_ASSETS`, `NORMALIZE`, `VALIDATE_NORMALIZED`, optional `CHUNK`, optional `EMBED`, optional `INDEX`, and `PUBLISH_RESULT`. Legacy lower-case/combined labels are read-only compatibility aliases; all new writes use canonical codes. Frontend renders a label map and handles unknown future codes gracefully.

### 7.3 Progress contract

- \`progress\` is a best-effort overall estimate in [0,1], not a guaranteed time estimate.
- \`stage\` is the primary progress indicator.
- Progress is monotonic within one attempt; a retry can reset attempt progress while overall Job status changes to RETRYING.
- Do not report 100% until all required outputs are committed and validated.
- Heartbeat is not progress: worker can be alive while progress remains unchanged during a long OCR/provider call.
- Throttle progress writes (e.g. stage changes or no more than one update every 1–2 seconds).
- Include completed/total pages only when meaningful and bounded.
- Do not emit every chunk/token/page event to PostgreSQL.

### 7.4 Completion contract

Python reports:
- jobId, attemptCount, leaseToken.
- `manifestRef` and `manifestChecksumSha256` for the immutable P1.14 Derived Artifact Manifest.
- safe processing profile/provider summary (non-secret).
- warning codes and quality summary.
- stage timings and source checksum.

Spring verifies:
- lease token is current.
- DocumentVersion is still valid and not cancelled/deleted.
- manifest and every asset belong to the same Workspace/Document/Version/Job/attempt.
- referenced objects exist and media type/size/SHA-256 checksums match.
- normalized schema and required pipeline stages/policy gates passed.
- registers `document_assets` rows and `result_asset_id` in one transaction before Job COMPLETED.

Only then may Spring mark Job COMPLETED and apply Document readiness policy.

## 8. Communication Architecture

### 8.1 REST API / polling

**Pattern:** Spring stores the durable job; Python worker polls/claims through internal REST; worker posts heartbeat/progress/completion/failure to Spring.

Advantages:
- Reuses current Spring Job table and Python \`DurableIngestQueue\` concept.
- Simple security, debugging and operational model.
- Job status/history and queue state share one source of truth.
- No broker, consumer offsets, DLQ or dual-write coordination.
- Suitable for MVP and moderate workload.

Trade-offs:
- Polling creates periodic DB/API traffic.
- Claim throughput depends on DB locking/indexing.
- Progress and heartbeat are HTTP writes.
- Worker latency includes poll interval unless long-poll is added.

### 8.2 Message queue

Possible later pattern:
- Spring commits Job + outbox event.
- Outbox publisher sends JobAvailable message.
- Python consumes message, claims/validates Job in Spring and executes.
- Job status remains authoritative in Spring DB.
- Acknowledge message only after claim is durable; duplicate messages are expected and harmless.

Advantages:
- Efficient push dispatch, buffering and back-pressure.
- Independent worker scaling and routing.
- Broker-native delivery retries/visibility/consumer groups.

Costs:
- Additional service, credentials, monitoring, backups and failure modes.
- Outbox/inbox/idempotency and DB/broker consistency.
- Broker delivery state is not the Job business state.
- DLQ/replay operations and schema evolution are additional work.

A broker does not eliminate the need for durable Job rows, idempotent handlers, lease fencing or status API.

### 8.3 Event-driven architecture

Events such as JobCreated, JobRetryScheduled, JobCompleted and DocumentReady can notify other bounded contexts or external consumers.

Events are not a replacement for the Job state machine:
- Job table remains source of truth.
- Events are immutable facts, not commands to overwrite state.
- Use transactional outbox for reliable publication if events are introduced.
- Consumers must be idempotent and tolerate duplicates/out-of-order delivery.
- Frontend notification events can be derived from persisted job events.

For MVP, internal stage progress is not a reason to introduce an event bus.

### 8.4 Comparison and decision

| Approach | Delivery model | Operational cost | Consistency concerns | MVP decision |
|---|---|---:|---|---|
| REST + DB-backed queue | Worker polls/claims Spring DB via REST | Low | Atomic claim, lease and idempotent updates | **Adopt** |
| Message queue | Broker push + worker consume | Medium/high | Outbox, duplicate delivery, ack/replay | Defer |
| Event-driven | Publish domain/job events to subscribers | Medium/high | Outbox, ordering, consumer idempotency | Defer except internal persisted job history |
| REST + SSE to browser | Browser receives server push | Low/medium | Reconnect and event replay | Future UI enhancement, not worker queue |

**MVP recommendation:** keep the current database-backed queue and REST worker protocol. Prefer a configurable polling interval or bounded long-poll over a new broker. Frontend uses status polling. Do not introduce RabbitMQ, Kafka, Redis Streams or Celery until operational metrics justify it.

### 8.5 Upgrade triggers

Revisit a broker only when one or more measured conditions persist:
- DB claim/poll load materially affects product queries.
- Queue wait time breaches the agreed SLO despite query/index/concurrency tuning.
- Multiple independent worker pools need routing/priority/fairness beyond DB queue capability.
- Back-pressure/buffering requirements exceed the current design.
- Workload volume/throughput makes polling inefficient.
- Other services need reliable event distribution.

The upgrade should preserve Spring Job ownership and use an outbox; do not migrate business status into broker messages.

## 9. Retry, Timeout and Cancellation

### 9.1 Failure classification

| Class | Examples | Retry? | Owner |
|---|---|---|---|
| Transient infrastructure | Network reset, temporary backend/storage 5xx | Yes, bounded | Spring schedules; Python reports |
| Provider transient | OCR/LLM/embedding provider 5xx | Yes, bounded | Spring schedules |
| Rate limit | Provider 429 | Yes, honor Retry-After | Spring schedules |
| Resource contention | Temporary lock/connection exhaustion | Yes, jitter | Spring schedules |
| Invalid input | Corrupt/unsupported file, invalid schema | No | Terminal FAILED |
| Capability/policy | Unsupported language, external OCR forbidden | No automatic retry | FAILED or partial result with warning |
| Authorization | Workspace/resource access revoked | No | FAILED/CANCELLED by policy |
| Integrity | Checksum mismatch, missing source/asset | No blind retry | Quarantine + FAILED |
| Timeout | Parser/provider timeout | Depends on error and retry budget | Spring policy |
| Worker crash | Lease expires | Requeue if budget/deadline permits | Spring recovery |
| Cancellation | User requested stop | No | CANCELLED |

### 9.2 Retry policy

Initial proposed defaults (tune from metrics):
- maxAttempts = 3 total attempts including first execution.
- baseDelay = 2 seconds.
- maxDelay = 60 seconds.
- Full jitter: \`delay = random(0, min(maxDelay, baseDelay * 2^retryIndex))\`.
- Respect provider Retry-After when present, bounded by deadline and policy.
- Persist next \`availableAt\`; do not sleep while holding a worker lease.
- Only retry transient failures; permanent input/policy/schema failures do not retry.
- Avoid retry multiplication: Spring owns job-level retry; provider SDK may use only small bounded per-request retries.
- Retry starts a new attempt with a new lease token. Keep attempt history and previous error.
- If max attempts or deadline is exhausted, transition to FAILED.

### 9.3 Timeouts, heartbeat and lease

Keep these clocks separate:

| Clock | Meaning | Proposed starting policy |
|---|---|---|
| Operation timeout | Single parser/provider/storage call | Provider/parser-specific |
| Job deadline | Maximum total lifetime including retries/wait | Configurable by job type |
| Lease duration | Time a worker owns a claim without renewal | 60 seconds initial proposal |
| Heartbeat interval | Worker renew cadence | 15–20 seconds initial proposal |
| Graceful shutdown window | Time worker may finish/stop before process exits | Configurable deployment value |

Rules:
- Heartbeat extends lease only when current lease token and RUNNING state match.
- A heartbeat does not extend job deadline.
- Recovery reclaims only after lease expiry, not merely because progress has not changed.
- If a worker loses lease, it must stop committing side effects and must not report completion.
- A slow external call may not be interruptible; after it returns, re-check lease/cancellation before committing.
- Tune durations using measured OCR page count, parser duration and provider latency.

### 9.4 Cancellation

Cancellation is cooperative:
1. Spring authorizes the caller and records cancelRequestedAt.
2. PENDING/QUEUED/RETRYING can transition directly to CANCELLED because no active worker owns the job.
3. RUNNING remains RUNNING with cancellation requested until worker acknowledges stop or lease recovery confirms no active owner.
4. Python checks cancellation between pages/batches/stages and before artifact publication.
5. Python cleans temporary resources and reports cancellation.
6. Spring marks CANCELLED only after safe stop confirmation.
7. A non-interruptible external call may finish within its operation timeout; output is discarded/not published after cancellation.
8. Document deletion is a separate lifecycle action; it may request cancellation but is not equivalent to Job cancellation.

### 9.5 Dead-letter handling

No broker means no broker DLQ in MVP.
- Terminal FAILED Job rows are the database-backed failure/dead-letter record.
- Preserve normalized error code, attempt count, timestamps, stage and sanitized diagnostics.
- Provide admin-only inspection and explicit replay as a new Job linked to the original.
- Do not auto-replay permanent input, authorization, integrity or schema failures.
- Consider a separate dead-letter table only if retention/query/volume requires it.

## 10. Idempotency and Duplicate Job Prevention

### 10.1 Submission idempotency

Use a client-supplied \`Idempotency-Key\` for create/reprocess requests, scoped by:
- authenticated principal,
- workspace,
- operation/job type,
- route or command scope.

Persist a unique constraint over the normalized scope/key. Repeated requests with the same key and same request fingerprint return the original Job response. Same key with a different payload fingerprint returns 409 Conflict.

For document processing, a business fingerprint may include:

\`\`\`text
document.process:{workspaceId}:{documentVersionId}:{sourceChecksum}:{processingProfileVersion}
\`\`\`

This prevents duplicate processing of the same immutable version/profile. A deliberate reprocess with a new profile/version gets a new key.

### 10.2 Duplicate prevention layers

1. Upload-level checksum deduplication remains P1.2/document policy.
2. Job-level idempotency prevents duplicate submission from retries/double clicks.
3. Database unique constraint prevents concurrent check-then-create races.
4. Worker claim lease prevents concurrent active ownership of one attempt.
5. Stage idempotency prevents repeated side effects after crash/retry.

Do not treat checksum deduplication and Job idempotency as the same feature.

### 10.3 Idempotent processing effects

| Stage | Strategy |
|---|---|
| Source read | Immutable DocumentVersion + checksum |
| OCR/render | Cache by source checksum + page/region + provider/model/profile fingerprint |
| Normalized output | Immutable result revision keyed by version + extraction profile; publish only once per attempt token |
| Asset writes | Deterministic job/version-scoped asset identity; checksum verify; no overwrite of published immutable assets |
| Chunk persistence | Stable chunk IDs/upsert or replace by documentVersion |
| Embeddings | Cache by text fingerprint + embedding model/revision/config |
| Vector/BM25 | Stable IDs; upsert/replace, never blind append |
| Completion | Conditional transition on current lease token and verified result refs |

At-least-once means the same Job may execute more than once. Correctness comes from fencing, idempotent writes and reconciliation, not an exactly-once claim.

## 11. Failure Recovery

### 11.1 Recovery matrix

| Failure | Detection | Recovery |
|---|---|---|
| Worker process crash | Lease expires | Invalidate old token; requeue or fail by attempt/deadline policy |
| Worker network loss | Heartbeat fails | Worker stops committing; lease recovery handles job |
| Duplicate claim race | Conditional claim/row lock | Only one worker receives current lease token |
| Stale worker completes late | Lease token mismatch | Reject update; artifact remains unpublished and later cleanup eligible |
| Retry storm | Retry/queue metrics | Backoff, jitter, circuit breaker, concurrency cap |
| Source object missing | Scoped read fails | Terminal INPUT_NOT_FOUND; alert; do not retry indefinitely |
| Asset write partially succeeds | Manifest/checksum mismatch | Do not publish result; retry idempotently or clean orphan |
| OCR/layout provider unavailable | Normalized transient error | Retry bounded; local fallback only if policy/capability allows |
| Normalized schema invalid | Validator failure | Terminal contract failure; preserve diagnostics; no blind retry |
| Index stage partially succeeds | Catalog/index reconciliation | Repeat stable upserts and verify counts before completion |
| Document deleted/archived | Resource policy check | Request cancellation; prevent further publish |
| DB unavailable | Worker heartbeat/progress fails | Stop claiming/committing; resume after connectivity and lease validation |
| Deployment shutdown | Shutdown signal | Stop new claims; finish within grace period or let lease expire |

### 11.2 Reconciliation jobs

Spring-owned bounded scheduled tasks:
- Expired lease recovery.
- RETRYING → QUEUED promotion when availableAt reached.
- PENDING admission/staging reconciliation.
- Document processing state vs active Job reconciliation.
- Job result ref vs normalized result/asset manifest integrity.
- Orphan source/derived artifact cleanup.
- Index/catalog reconciliation for jobs that failed after partial writes.
- Terminal Job retention/archive.

Reconciliation must be idempotent, rate-limited and paginated. Do not run a full corpus scan on every worker startup.

### 11.3 Transactional submission and outbox

MVP:
- If DocumentVersion and Job share Spring DB, create processing intent and Job in one transaction after source is durable.
- Worker polls the Job table directly; no broker publish step is needed.
- If source storage succeeds but DB transaction fails, staged object cleanup/reconciliation removes the orphan after retention window.

Future broker/event mode:
- Add outbox row in same DB transaction as Job creation/state transition.
- Publisher sends event; consumers are idempotent.
- Outbox is unnecessary overhead for direct database polling alone.

## 12. API Contract

Initial upload atomically creates Document + Version + first Job as part of the upload acceptance saga. The only explicit processing command is version-scoped reprocess. Preserve existing \`/api/rag/ingest/jobs\` and v2 upload behavior during migration; implement adapters before removing legacy routes.

### 12.1 Public Spring APIs

| Method | Endpoint | Purpose | Authorization |
|---|---|---|---|
| POST | \`/api/v1/documents/{documentId}/versions/{versionId}/reprocess\` | Create/submit processing Job | Document process permission |
| GET | \`/api/v1/jobs/{jobId}\` | Get current Job status/progress | Workspace read permission |
| GET | \`/api/v1/workspaces/{workspaceId}/jobs\` | Paginated Job history/filter | Workspace read/manage policy |
| POST | \`/api/v1/jobs/{jobId}/cancel\` | Request cancellation | Owner/manager or authorized creator policy |
| POST | \`/api/v1/jobs/{jobId}/retry\` | Retry a FAILED Job as a new linked Job | Explicit retry permission; only retryable/replayable failure |
| GET | \`/api/v1/jobs/{jobId}/events\` | Read paginated job event history | Workspace read permission |

A retry endpoint creates a new Job linked by \`replayOfJobId\`; it does not reopen a terminal Job. If retrying an active RETRYING Job is not a supported user action, return 409.

**Create request**

~~~http
POST /api/v1/documents/{documentId}/versions/{versionId}/reprocess
Authorization: Bearer <access-token>
Idempotency-Key: 6b7c...opaque
Content-Type: application/json
~~~

~~~json
{
  "processingProfile": "balanced",
  "languageHints": ["vi", "en"]
}
~~~

Client must not submit status, attemptCount, lease, storagePath, object key, checksum override, workerId or manifestRef.

**Create response — 202 Accepted**

~~~json
{
  "success": true,
  "data": {
    "id": "job-opaque-id",
    "jobType": "document.process",
    "status": "QUEUED",
    "documentId": "document-uuid",
    "documentVersionId": "version-uuid",
    "statusUrl": "/api/v1/jobs/job-opaque-id",
    "createdAt": "2026-12-29T10:00:00Z"
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

**Status response**

~~~json
{
  "success": true,
  "data": {
  "id": "job-opaque-id",
  "jobType": "document.process",
  "jobVersion": 1,
  "status": "RUNNING",
  "stage": "OCR",
  "progress": 0.42,
  "completedUnits": 12,
  "totalUnits": 28,
  "attemptCount": 1,
  "maxAttempts": 3,
  "availableAt": null,
  "cancelRequested": false,
  "error": null,
  "result": null,
  "createdAt": "2026-12-29T10:00:00Z",
  "startedAt": "2026-12-29T10:00:02Z",
  "updatedAt": "2026-12-29T10:00:18Z",
  "completedAt": null
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

**Terminal result summary**

~~~json
{
  "result": {
    "normalizedDocumentAssetId": "asset-opaque-id",
    "schemaVersion": "1.0.0",
    "assetCount": 14,
    "chunkCount": 86,
    "warnings": ["OCR_LOW_CONFIDENCE_PAGE"]
  },
  "error": null
}
~~~

The result summary is bounded and safe. It does not expose object keys, signed URLs, raw OCR text or provider secrets.

**History query**
- Filters: status, jobType, documentId, createdAfter, createdBefore.
- Pagination: cursor or page/size with stable ordering by createdAt/id.
- Default sort: newest first.
- Enforce workspace membership and role policy.
- Never accept workspaceId from query as authorization proof.

**Error shape**
- 400 invalid request/schema.
- 401 unauthenticated.
- 403 unauthorized workspace/action.
- 404 unknown or not-visible Job.
- 409 idempotency conflict, invalid transition, or active Job prevents retry.
- 422 unsupported processing profile/version.
- 429 workspace/user queue quota.
- 503 admission unavailable when durable Job creation cannot be guaranteed.

### 12.2 Internal Spring ↔ Python worker APIs

These endpoints are internal-only and service-authenticated. Exact URL naming can align with existing RagIngestJobController adapter during migration.

| Method | Proposed endpoint | Purpose |
|---|---|---|
| POST | \`/api/internal/v1/worker/jobs/claim\` | Atomically claim one eligible Job |
| POST | \`/api/internal/v1/worker/jobs/{jobId}/heartbeat\` | Renew lease |
| POST | \`/api/internal/v1/worker/jobs/{jobId}/progress\` | Update stage/progress |
| POST | \`/api/internal/v1/worker/jobs/{jobId}/complete\` | Submit result refs and completion summary |
| POST | \`/api/internal/v1/worker/jobs/{jobId}/fail\` | Submit normalized failure |
| GET | \`/api/internal/v1/worker/jobs/{jobId}/cancellation\` | Check cancellation intent |
| POST | \`/api/internal/v1/worker/jobs/{jobId}/release\` | Release claim during graceful shutdown |

All worker writes require jobId, attemptCount and leaseToken; Spring validates the current lease. The claim response includes exact-version SourceReadCapability and job/version/attempt-scoped DerivedWriteCapability as specified in P1.2 §5.7 and P1.14. Internal endpoints are not exposed through the public browser API.

**Claim request/response**

~~~json
{
  "workerId": "rag-worker-02",
  "capabilities": ["document.process:v1"],
  "leaseSeconds": 60
}
~~~

~~~json
{
  "jobId": "job-opaque-id",
  "leaseToken": "opaque-secret-token",
  "attemptCount": 1,
  "documentId": "document-uuid",
  "documentVersionId": "version-uuid",
  "workspaceId": "workspace-uuid",
  "pipelineVersion": "1.0.0",
  "source": {
    "readCapability": "short-lived-exact-version-read-capability",
    "expiresAt": "2026-12-29T10:01:00Z"
  },
  "derivedWriteCapability": {
    "capability": "short-lived-job-version-attempt-write-capability",
    "expiresAt": "2026-12-29T10:01:00Z",
    "maxObjectBytes": 52428800,
    "allowedMediaTypes": ["application/json", "image/png", "image/jpeg"]
  },
  "options": {
    "processingProfile": "balanced",
    "languageHints": ["vi", "en"]
  }
}
~~~

No available job returns 204 or a bounded empty response. Claim must not return a job the worker did not atomically reserve.

**Progress request**

Stage values MUST use the canonical catalog in [P1.14 — Parser Stage & Error Catalog](14_PARSER_STAGE_AND_ERROR_CATALOG.md). The sample below shows an OCR stage; legacy combined labels such as `ocr_layout_assets` are accepted only by a compatibility adapter.

~~~json
{
  "attemptCount": 1,
  "leaseToken": "opaque-secret-token",
  "stage": "OCR",
  "progress": 0.42,
  "stageProgress": {
    "completed": 12,
    "total": 28,
    "unit": "pages"
  },
  "messageCode": "OCR_PAGE_BATCH_COMPLETED"
}
~~~

**Completion request**

~~~json
{
  "attemptCount": 1,
  "leaseToken": "opaque-secret-token",
  "documentVersionId": "version-uuid",
  "manifestRef": "artifactref:opaque-manifest",
  "manifestChecksumSha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  "summary": {
    "pageCount": 28,
    "blockCount": 214,
    "assetCount": 14,
    "chunkCount": 86,
    "warningCodes": []
  }
}
~~~

**Failure request**

~~~json
{
  "attemptCount": 1,
  "leaseToken": "opaque-secret-token",
  "stage": "OCR",
  "errorCode": "OCR_PROVIDER_UNAVAILABLE",
  "messageCode": "OCR_PROVIDER_UNAVAILABLE",
  "retryableHint": true,
  "retryAfterSeconds": 10,
  "diagnosticRef": "opaque-protected-diagnostic-reference"
}
~~~

\`retryableHint\` is advisory. Spring applies the authoritative error classification, attempt limit, deadline, backoff and policy.

### 12.3 API migration

1. Keep current v2 upload and \`/api/rag/ingest/jobs\` behavior working.
2. Add canonical public Job API as an adapter over the same Job application service/table.
3. Add internal worker API adapter; Python \`DurableIngestQueue\` migrates behind its existing interface.
4. Map SUCCEEDED → COMPLETED and DELETED according to explicit legacy semantics.
5. Migrate frontend to canonical public endpoints.
6. Deprecate legacy routes only after all FE/worker consumers and tests are migrated.

## 13. Frontend Architecture

### 13.1 UI components

- **ProcessingStatusBadge:** PENDING, QUEUED, RUNNING, RETRYING, COMPLETED, FAILED, CANCELLED.
- **ProcessingProgressPanel:** current stage, best-effort percentage, page/item counts, attempt and last update.
- **ProcessingHistoryList:** recent jobs per document/workspace, status filters and timestamps.
- **JobDetailDrawer/Page:** stage history, safe error summary, retry/cancel action and result summary.
- **RetryConfirmation:** explains that retry creates a new Job and may re-run idempotent stages.
- **CancelConfirmation:** explains cooperative cancellation and that current external call may finish before stop.
- **ErrorDetailsPanel:** sanitized user message, stable error code, retryability and correlation ID.

### 13.2 Progress UX

- Upload transfer progress and server Job progress are separate.
- Upload 100% does not mean document processing is accepted/completed.
- After 202 response, display QUEUED/PENDING and begin Job polling.
- RUNNING shows stage label and approximate progress; avoid promising exact ETA.
- RETRYING shows next retry time/countdown where available.
- COMPLETED shows result summary and document readiness state separately.
- FAILED shows safe error, retry availability and correlation ID.
- CANCELLED shows stop confirmation; document remains unless separately deleted.

### 13.3 Polling strategy

- Poll status every 1–2 seconds shortly after submission, then back off to 3–5 seconds for long-running jobs.
- Add jitter to prevent synchronized polling bursts.
- Stop polling on terminal state.
- Pause/reduce polling when tab is backgrounded; refresh on focus.
- Use conditional requests/ETag or updatedAt to avoid unnecessary payload transfer where supported.
- Batch status queries for a document list if many active jobs are visible.
- SSE is a future enhancement if polling load or latency becomes a measured product issue.

### 13.4 Retry and cancel UI rules

- Retry button appears only for FAILED jobs whose error policy permits manual replay.
- Retry sends a command to Spring; it never re-runs Python directly.
- Cancel appears for PENDING/QUEUED/RETRYING and eligible RUNNING jobs.
- Disable repeated clicks while request is in flight; use idempotency key for action request.
- UI state is advisory; server remains authority.
- Do not expose internal worker IDs, lease tokens, stack traces or storage references.

### 13.5 Frontend state model

Use server state as source of truth:
- \`job.status\` controls lifecycle badge/actions.
- \`job.stage\` controls current stage text.
- \`job.progress\` controls progress display only when non-null.
- \`job.updatedAt\` controls stale indicator.
- \`job.error\` controls sanitized failure detail.
- \`job.result\` controls completion summary.
- Document status is displayed separately.

Unknown future status/stage values should render a neutral fallback label rather than crash.

## 14. Monitoring, Logging and Alerting

### 14.1 Metrics

| Metric | Labels | Purpose |
|---|---|---|
| jobs_submitted_total | job_type | Admission volume |
| jobs_active | job_type, status | Current queue/running inventory |
| jobs_completed_total | job_type, outcome | Success/failure/cancel rate |
| job_queue_wait_seconds | job_type | Admission-to-start latency |
| job_execution_duration_seconds | job_type, outcome | Runtime |
| job_attempts_total | job_type | Attempts |
| job_retries_total | job_type, error_code | Retry causes |
| job_lease_expired_total | job_type | Worker instability |
| job_claim_conflicts_total | job_type | Claim contention |
| job_progress_update_failures_total | job_type | Worker reporting reliability |
| job_cancel_latency_seconds | job_type | Cancel request to safe stop |
| job_reconciliation_total | reconciliation_type, outcome | Recovery health |
| job_result_validation_failures_total | job_type, error_code | Artifact/result integrity |

Avoid high-cardinality labels: jobId, documentId, workspaceId, userId, filename, raw exception or provider request ID.

### 14.2 Logs and traces

Structured logs should include:
- job_id, job_type, job_version.
- resource_id and workspace_id only in protected internal logs.
- attempt_count, worker_id, stage.
- correlation_id / trace_id.
- normalized error_code and elapsed_ms.
- lease expiry/recovery reason without logging lease token.

Never log:
- source document bytes, OCR text, prompts or extracted content.
- JWT, API keys, provider credentials, lease tokens or signed URLs.
- raw storage paths/object keys in user-visible logs.

Propagate correlation/trace context from Spring submission to Python execution and callbacks. If W3C trace context is unavailable, correlationId still links logs; do not claim distributed tracing is active until instrumented.

### 14.3 Alerts and operational views

Alert on:
- Oldest QUEUED job age breaches SLO.
- Queue depth grows continuously.
- p95 queue wait or execution time breaches target.
- Retry/failure ratio spikes.
- Lease expiry or claim conflict rate spikes.
- Worker count/heartbeat unavailable.
- Missing source/result/asset references.
- Reconciliation backlog or orphan resource growth.
- Cancellation latency breaches target.
- Database lock/connection saturation attributable to queue operations.

Operational dashboard should show queue depth by status/type, oldest queued age, active workers, attempt distribution, failure codes, stage latency and retry schedule. Do not include document content.

## 15. Performance and Scaling

- Add composite indexes for claim eligibility (status, availableAt, priority/createdAt) and workspace history (workspaceId, createdAt).
- Use atomic row locking/conditional update and short transactions.
- Separate worker poll interval from frontend poll interval.
- Use bounded worker concurrency and per-workspace concurrency quotas.
- Throttle heartbeat/progress writes; heartbeat cadence must preserve lease safety without saturating DB.
- Batch page/OCR work inside one Job; do not create one DB Job per page.
- Use worker capability matching only when there are distinct worker pools (e.g. GPU OCR); MVP can use one general pool.
- Use queue priority only when a product requirement defines fairness; avoid starvation.
- Apply admission limits to prevent one workspace from monopolizing workers.
- Scale Python workers horizontally only after source and derived storage are accessible across replicas.
- Database queue is acceptable until measured claim contention, queue wait or DB load requires a broker.

## 16. Testing Strategy and Acceptance Criteria

### 16.1 Unit tests

- Allowed and forbidden state transitions.
- Legacy status mapping.
- Retryable/permanent error classification.
- Backoff, jitter bounds, Retry-After and deadline.
- Idempotency key scope and request fingerprint conflict.
- Progress monotonicity and stage validation.
- Result reference and asset manifest validation.
- Cancellation state transitions.
- Unknown job type/version handling.

### 16.2 Integration tests

- Create Job and retrieve status/history with workspace authorization.
- Duplicate request returns same Job; same key/different payload returns 409.
- Two workers race to claim; exactly one current lease is issued.
- Stale lease token cannot heartbeat/progress/complete/fail.
- Worker crash causes lease recovery and bounded retry.
- RETRYING job is not claimable before availableAt.
- Cancellation while QUEUED cancels immediately.
- Cancellation while RUNNING waits for safe worker acknowledgment.
- Completion is rejected when normalized result or referenced asset is missing.
- Partial asset/index writes can be retried without duplicate effects.
- Job status/history APIs prevent IDOR across workspaces.
- Worker shutdown stops new claims and does not falsely complete jobs.
- Legacy API mapping remains compatible during migration.

### 16.3 Acceptance checklist

- [ ] Spring is the only authoritative Job state owner.
- [ ] Python worker uses the existing Spring-backed queue; no second job database.
- [ ] Canonical statuses and transition guards are defined.
- [ ] Legacy QUEUED/RUNNING/SUCCEEDED/FAILED/DELETED mapping is documented.
- [ ] Claim is atomic and uses lease token/fencing.
- [ ] Heartbeat is separate from progress.
- [ ] Retry is delayed, bounded and persisted using availableAt.
- [ ] Job-level idempotency and duplicate prevention have DB constraints.
- [ ] At-least-once execution and idempotent stage effects are explicit.
- [ ] Cancellation is cooperative and audited.
- [ ] FAILED rows provide MVP dead-letter retention; no broker DLQ is required.
- [ ] Public and internal APIs are separated and authenticated.
- [ ] Result references point to P1.4 NormalizedDocument and P1.5 asset manifest.
- [ ] Frontend status, progress, history, retry, cancel and safe error detail are specified.
- [ ] Metrics/logs/traces avoid high-cardinality and sensitive data.
- [ ] Reconciliation handles stale leases, orphan jobs and missing artifacts.
- [ ] No broker is added without measured upgrade trigger.
- [ ] Runtime evidence exists before marking implementation complete.

## 17. Implementation Roadmap

### Stage A — Harden current queue

1. Verify current Job entity/controller/service contracts against P0.8.
2. Add canonical API mapping without breaking legacy status values.
3. Implement atomic claim, lease token, heartbeat and fencing.
4. Add availableAt, bounded exponential backoff and error classification.
5. Add scoped idempotency constraint and duplicate submission tests.
6. Add terminal transition guards.

### Stage B — Integrate Phase 1 document pipeline

1. Job references exact DocumentVersion and source checksum.
2. Python handler registry executes document.process v1.
3. Add stages for native parse, OCR/layout/assets, normalization and downstream pipeline.
4. Persist normalized result/asset manifest refs, not large payloads.
5. Verify output references before COMPLETED.
6. Add cancellation checks at page/batch/stage boundaries.

### Stage C — Public API and frontend

1. Add canonical public status/history/cancel/retry endpoints.
2. Migrate frontend to canonical Job DTOs and polling.
3. Add progress panel, history and safe error detail.
4. Add SSE only if metrics/user requirements justify it.
5. Deprecate legacy endpoints after consumer migration.

### Stage D — Operations and scale

1. Add reconciliation and operational dashboard.
2. Define SLOs from observed baseline.
3. Tune worker concurrency, polling, heartbeat and DB indexes.
4. Evaluate broker only against measured bottlenecks and an outbox migration plan.

## 18. Final Recommendation

For the current RAG_HUB MVP, use:

**Spring Boot + PostgreSQL durable Job table + internal REST claim/heartbeat/progress/result APIs + Python worker polling + React status polling.**

Do not add a message broker now. The project already has a Spring-backed queue pattern documented in P0.8; the highest-value work is to harden its correctness:
1. Atomic claim and lease fencing.
2. Heartbeat and stale-worker protection.
3. Persisted retry schedule with exponential backoff.
4. Idempotency and duplicate prevention.
5. Cooperative cancellation.
6. Result/asset integrity validation and reconciliation.
7. Canonical API mapping and frontend history/progress.

P1.5 OCR/layout/assets remain stages inside one composite document processing Job for MVP. Split them into separate jobs only when independent scaling, priority or retry ownership becomes necessary.

**P1.6 outcome:** a durable, observable and recoverable document-processing workflow that reuses the current architecture, preserves Spring ownership and avoids introducing infrastructure before there is evidence it is needed.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
