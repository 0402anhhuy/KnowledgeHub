# P0.8 — Job Processing Architecture

> **Status:** Architecture proposal based on the current KnowledgeHub source tree  
> **Scope:** Asynchronous job discovery, lifecycle, persistence, workers, retries, idempotency and recovery  
> **Current implementation:** Durable document-ingest queue persisted in Spring Boot; Python RAG Service polls and executes jobs  
> **Non-goal:** Replacing the current queue with Kafka, RabbitMQ, Celery or a workflow orchestrator without measured need

---

## 1. Goals and Architecture Principles

KnowledgeHub already has a durable asynchronous ingestion path. P0.8 formalizes that path and defines how it can grow to support other long-running operations without turning every request into a background job.

### 1.1 Goals

- Separate interactive request/response work from long-running background work.
- Keep job state durable and queryable after worker restarts.
- Make transitions, retries and terminal outcomes explicit.
- Prevent duplicate work where practical through idempotency and deduplication.
- Recover jobs after worker crashes without assuming exactly-once execution.
- Report progress without allowing stale updates to overwrite terminal states.
- Keep large files, extracted text, chunks and model outputs outside job metadata rows.
- Preserve workspace authorization and document ownership throughout execution.

### 1.2 Principles

1. **At-least-once execution is the realistic baseline.** A job may be executed again after a worker crash or lease expiry.
2. **Idempotent effects, not exactly-once claims.** Each stage must be safe to repeat or have a reconciliation strategy.
3. **Database-backed queue first.** The current volume and topology do not yet justify a separate broker.
4. **Durable source references.** A worker must be able to access the same immutable input regardless of which replica reserved the job.
5. **Short transactions.** Never hold a database transaction open while parsing a file or calling an AI provider.
6. **Explicit state machine.** Only defined transitions are accepted; terminal states cannot be overwritten by delayed progress messages.
7. **Job metadata stays small.** Store payload/result references, not document bytes, full prompts, chunks or embeddings.
8. **Cancellation is cooperative.** A cancellation request does not imply that an already-running external operation can be forcibly stopped.
9. **Queue state and resource state are related but distinct.** A document may be needs_ocr even though its ingest job is terminally failed/blocked.
10. **Security follows the resource.** Every job is scoped to an authorized workspace and resource.

---

## 2. Job Discovery

### 2.1 Workload classification

| Workload | Current source evidence | Recommended mode | Reason / notes |
|---|---|---|---|
| Document upload validation and checksum | FastAPI upload routes read/validate file and compute SHA-256 before queueing | Synchronous admission | Reject invalid uploads immediately; keep bounded by upload size |
| Document parsing | DocumentIngestWorker parses and chunks in worker thread | Asynchronous | CPU/I/O heavy and may take seconds or longer |
| OCR | Scanned PDF currently raises NeedsOCRError; OCR is disabled/not integrated | Asynchronous when introduced | Page-based processing can be expensive; current behavior is needs_ocr, not an OCR job |
| Chunking | Markdown and generic chunkers run inside ingest worker | Asynchronous as part of ingestion | Depends on parsing and feeds later stages |
| Embedding | Worker embeds chunks in batches | Asynchronous | Provider calls, batching and retry required |
| Vector indexing | Worker updates vector/BM25 indexes | Asynchronous | Persistent writes and incremental index updates |
| Backend chunk persistence | Worker replaces document chunks through backend | Asynchronous as part of ingestion | Payload can be large; writes should be bounded/batched |
| Reindexing | Index rebuild runs during worker preparation when configured/version mismatch | Separate maintenance job in future | Current rebuild is startup work, not a first-class durable job |
| Knowledge Graph Extraction | No graph-store/extraction pipeline identified | Future asynchronous job | Multi-stage extraction and graph writes should not block upload/chat |
| Batch Processing | No generic batch-job model identified | Future parent/child jobs | Needed for bulk import, reindex and workspace maintenance |
| Agent Workflow | Chat uses WorkGate and a bounded synchronous workflow; agent settings include a step limit | Synchronous for bounded interactive requests; asynchronous for long workflows | Interactive latency and streaming favor sync; long-running tool workflows need durable state |
| URL/document import | URL extraction happens before/during request handling; document ingest is queued afterward | Split: synchronous admission/fetch if bounded, asynchronous indexing | Long remote fetches should eventually move to a dedicated import job |
| Chat / RAG answer | Chat executes workflow under WorkGate; streaming endpoint emits response stream | Synchronous/streaming | User expects an immediate answer; not a durable background job by default |

### 2.2 Synchronous vs asynchronous decision

Use synchronous execution when all are true:

- The operation is bounded and expected to finish within the request timeout.
- The client needs the immediate result to continue.
- There is no need to resume after process restart.
- The operation does not consume a large amount of CPU, memory or external provider quota.

Use an asynchronous job when one or more are true:

- Execution may outlive an HTTP request.
- The operation is CPU/GPU intensive, has multiple stages or processes many resources.
- It requires durable progress, retry or recovery.
- The caller can poll or subscribe to status.
- The operation may be scheduled, batched or cancelled.

**Current API compatibility:** v1 document upload remains synchronous/legacy behavior. v2 upload returns HTTP 202 with job_id and document_id; the heavy parse/chunk/embed/index work runs in the background. Keep both contracts until clients have migrated.

### 2.3 Recommended job types

Use stable, versioned job type identifiers:

- document.ingest
- document.reindex
- document.ocr
- document.parse (only if parsing needs to be independently scheduled)
- document.embed (only if embedding is independently resumable)
- document.index
- knowledge_graph.extract
- batch.execute
- agent.workflow
- source.import_url

For the initial implementation, document.ingest should remain a composite pipeline job containing parse → chunk → persist chunks → embed → index. Do not split every stage into its own queue message before there is a concrete need for independent scheduling or parallelism. Stage progress can be tracked inside the parent job.

---

## 3. Current Implementation Assessment

### 3.1 Existing components

| Component | Current behavior |
|---|---|
| RagIngestJob entity | Persists job ID, document ID, source path, checksum, status, progress, attempts, max attempts, metadata JSON and timestamps |
| RagIngestJobStatus | QUEUED, RUNNING, SUCCEEDED, FAILED, DELETED |
| RagIngestJobController | Creates, reads, lists, updates, reserves next job and recovers stale jobs under /api/rag/ingest/jobs |
| RagIngestJobServiceImpl | Creates job, selects queued job, increments attempts, updates progress/status and recovers stale running jobs |
| DurableIngestQueue | Thin Python state-machine wrapper over Spring backend job endpoints |
| DocumentIngestWorker | Polls queue, processes document, reports progress and updates document status |
| Spring backend | Owns durable rag_ingest_jobs table and document/chunk catalog |
| FastAPI v2 documents API | Returns 202 for accepted uploads and exposes document status for polling |

The queue is described in source as durable and shared across RAG Service replicas because the job row lives in the Spring backend database. Python does not own a separate relational job table.

### 3.2 Existing status model

Current persisted job statuses are:

- QUEUED
- RUNNING
- SUCCEEDED
- FAILED
- DELETED

The external document status is separate:

- queued
- processing
- ready
- failed
- needs_ocr
- deleted

The UI-facing status mapping also exposes done for a document whose persisted status is ready.

### 3.3 Existing retry and recovery behavior

- Default maximum attempts: 3.
- Worker timeout/stale threshold: 300 seconds by default.
- Worker polling interval: 0.25 seconds by default.
- Worker reserves a job, increments attempts and marks it RUNNING.
- On processing failure, DurableIngestQueue.mark_failed returns it to QUEUED while attempts remain; otherwise it becomes FAILED.
- recover_orphaned_jobs asks Spring to move stale RUNNING jobs back to QUEUED or to FAILED.
- Worker startup reconciles documents left in processing against their job state.
- NeedsOCRError is treated as non-retryable and maps the document to needs_ocr; the job itself is currently marked FAILED.
- A deleted document causes the worker to mark its job DELETED.

### 3.4 Gaps and risks to address

1. **No explicit PENDING, RETRYING or CANCELLED job status.** Retry is currently represented by moving a job back to QUEUED; this works but loses the distinction between first attempt and retry wait.
2. **No lease token/heartbeat.** updated_at is used for stale detection, but there is no worker ownership token or periodic heartbeat contract.
3. **Reservation concurrency needs hardening.** reserveNext reads the oldest queued row and then updates it inside a transaction. A transaction alone does not prove two workers cannot select the same row under every database isolation/locking configuration. Use an atomic claim/row lock or conditional update and test it with concurrent workers.
4. **No cancellation endpoint/state.** DELETED is a resource deletion outcome, not a general cancellation state.
5. **No dedicated dead-letter queue.** Terminal FAILED rows currently act as retained failure records; there is no replay/admin workflow.
6. **Job payload is mixed with metadata.** sourcePath is stored on the row and metadata JSON stores small contextual fields. Large input bytes are stored separately on local disk.
7. **Local upload path is a multi-replica risk.** A path written by one RAG Service instance may not exist on another worker instance. Durable job metadata does not make a local file durable/shared. Use shared object storage or a shared durable volume before relying on cross-replica processing.
8. **No atomic outbox across document registration and job creation.** The upload flow writes the file, registers the document, creates the job and associates its ID in separate operations. Compensating cleanup exists, but a process crash between operations can leave partial state.
9. **Progress is coarse.** The worker reports broad progress points for parse/chunk, chunk persistence, embedding and indexing rather than a durable stage/step model.
10. **Retry is immediate.** There is no available_at/backoff schedule, so repeated provider or backend failures can cause rapid requeue/poll cycles.
11. **Partial effects need reconciliation.** Chunks can be replaced before embeddings/index writes finish. A retry must safely repeat chunk persistence and index writes.
12. **No explicit job-level workspace column.** Workspace scope is available through the document/catalog metadata, but a job should carry or derive an indexed workspace ID for authorization, filtering and operational queries.
13. **No explicit job type/version.** The current queue is ingest-specific; adding unrelated work requires a typed job envelope rather than overloading ingest fields.
14. **No job result reference.** Results are inferred from the document record and chunk count; generic jobs need a result reference or structured summary.

These are design findings from source inspection, not claims that a production incident has occurred.

---

## 4. Job Lifecycle

### 4.1 Recommended state model

Use the requested states with one additional semantic distinction:

- PENDING: job accepted and persisted but not yet eligible for worker pickup (for example, waiting for input staging or dependency).
- QUEUED: eligible for worker reservation.
- RUNNING: claimed by a worker with a valid lease.
- RETRYING: a retryable failure occurred; the job is waiting until available_at.
- COMPLETED: work completed successfully.
- FAILED: non-retryable or retry-exhausted terminal failure.
- CANCELLED: cancellation accepted and no further work should be scheduled.

Map current values during migration:

| Current value | Recommended canonical value |
|---|---|
| QUEUED | QUEUED |
| RUNNING | RUNNING |
| SUCCEEDED | COMPLETED |
| FAILED | FAILED |
| DELETED | Prefer resource deletion event + CANCELLED when work is stopped; retain a compatibility mapping during migration |

Do not rename the current enum immediately if it would break existing clients. Introduce an API/wire mapping first, then migrate storage when all consumers are compatible.

### 4.2 State transition diagram

~~~mermaid
stateDiagram-v2
    [*] --> PENDING: submit and persist
    PENDING --> QUEUED: input ready / dependency satisfied
    PENDING --> CANCELLED: cancel before queueing

    QUEUED --> RUNNING: atomic claim + lease
    QUEUED --> CANCELLED: cancel before execution

    RUNNING --> COMPLETED: all required stages committed
    RUNNING --> RETRYING: retryable failure
    RUNNING --> FAILED: permanent failure / attempts exhausted
    RUNNING --> CANCELLED: cooperative cancellation
    RUNNING --> QUEUED: lease expired and retry policy permits

    RETRYING --> QUEUED: available_at reached
    RETRYING --> CANCELLED: cancel retry

    COMPLETED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
~~~

Terminal states are COMPLETED, FAILED and CANCELLED. They cannot transition back to a non-terminal state. A new attempt after a terminal state creates a new job or an explicitly authorized replay job linked to the original.

### 4.3 Transition rules

| From | To | Allowed condition |
|---|---|---|
| PENDING | QUEUED | Input and dependencies are ready |
| PENDING | CANCELLED | Cancellation before execution |
| QUEUED | RUNNING | Atomic reservation succeeds and lease is assigned |
| QUEUED | CANCELLED | Job has not been claimed |
| RUNNING | COMPLETED | All required side effects are committed and verified |
| RUNNING | RETRYING | Error is transient and retry budget remains |
| RUNNING | FAILED | Permanent error or retry budget exhausted |
| RUNNING | CANCELLED | Worker observes cancellation and stops safely |
| RUNNING | QUEUED | Lease expired; recovery confirms no valid owner |
| RETRYING | QUEUED | Retry delay elapsed |
| RETRYING | CANCELLED | Cancellation before next attempt |

No client should be allowed to PATCH arbitrary job status. State transitions must be performed through dedicated service operations that validate current state, worker lease and allowed transition.

---

## 5. Job Data Model

### 5.1 Job metadata record

Recommended logical schema:

| Field | Type | Purpose |
|---|---|---|
| job_id | UUID/string | Stable unique job identifier |
| workspace_id | UUID/string | Authorization, isolation and filtering scope |
| resource_type | string | document, workspace, batch, agent_run, etc. |
| resource_id | UUID/string | Main resource being processed |
| job_type | string | Versioned operation identifier such as document.ingest |
| job_version | integer | Payload/handler schema version |
| status | enum | Lifecycle state |
| stage | string/null | Current pipeline stage |
| progress | decimal 0..1 | Overall progress estimate |
| payload_ref | string/null | Reference to external immutable input payload |
| payload_metadata | JSON | Small validated execution parameters |
| result_ref | string/null | Reference to large output/result artifact |
| result_metadata | JSON | Small result summary |
| error_code | string/null | Stable normalized error code |
| error_message | string/null | Sanitized user-safe message |
| attempt_count | integer | Total attempts started, including the initial attempt |
| max_attempts | integer | Maximum total attempts |
| available_at | timestamp | Earliest time the job can be claimed |
| lease_owner | string/null | Worker instance identifier |
| lease_token | string/null | Fencing token for current claim |
| lease_expires_at | timestamp/null | Claim expiration |
| idempotency_key | string/null | Client/business operation deduplication key |
| created_at | timestamp | Submission time |
| started_at | timestamp/null | First execution start |
| updated_at | timestamp | Last state/progress/heartbeat update |
| completed_at | timestamp/null | Terminal completion time |
| cancel_requested_at | timestamp/null | Cooperative cancellation request time |
| correlation_id | string/null | Request/trace correlation |

### 5.2 Metadata vs large payload

**Keep in the relational job row:**

- IDs and resource references.
- Job type/version and status.
- Progress/stage.
- Retry/lease/timestamps.
- Small validated options (language, parser mode, index version, batch size).
- Safe error summary and result summary.
- Object-storage keys or immutable payload references.

**Keep outside the relational row:**

- Original uploaded files.
- Extracted full text and page images.
- Large chunk arrays.
- Embedding vectors.
- Large graph extraction results.
- Agent transcripts/tool outputs beyond bounded summaries.
- Batch manifests containing thousands of entries.

Use object storage or the existing document/blob storage layer for large artifacts. Database rows should not become a second document store.

### 5.3 Payload envelope

Example logical job envelope:

~~~json
{
  "jobId": "01J...ULID",
  "jobType": "document.ingest",
  "jobVersion": 1,
  "workspaceId": "workspace-uuid",
  "resource": {
    "type": "document",
    "id": "document-uuid"
  },
  "payloadRef": "object://private-bucket/workspaces/.../source.pdf",
  "payload": {
    "checksum": "sha256:...",
    "contentType": "application/pdf",
    "indexVersion": "chunk-v3"
  },
  "idempotencyKey": "document-uuid:sha256:...",
  "correlationId": "request-id"
}
~~~

The example reference is illustrative. Use an authenticated storage key, not a public URL. Do not put raw file bytes or provider credentials in the envelope.

### 5.4 Progress model

Progress should be monotonic within an attempt and reset only when a retry starts if the UI explicitly displays attempt-level progress. Prefer storing both:

- progress: overall user-facing progress.
- stage: staging, parsing, chunking, persisting_chunks, embedding, indexing, finalizing.

A suggested ingest weighting:

| Stage | Illustrative weight |
|---|---:|
| Staging/validation | 5% |
| Parsing | 20% |
| Chunking | 10% |
| Persist chunks | 10% |
| Embedding | 35% |
| Vector/BM25 indexing | 15% |
| Finalize/reconcile | 5% |

These are estimates, not guarantees. If the worker cannot measure a stage accurately, report stage-level progress rather than inventing precision.

---

## 6. Queue and Worker Architecture

### 6.1 Recommended initial architecture

Continue with the Spring database-backed queue for the first implementation. It already provides durable job records and is the shared source of truth for multiple RAG Service instances.

~~~mermaid
flowchart LR
    Client[React / API Client]
    Spring[Spring Boot API]
    DB[(PostgreSQL Job Table)]
    Storage[(Shared Object Storage)]
    WorkerA[RAG Worker A]
    WorkerB[RAG Worker B]
    Executor[Job Executor]
    Result[(Document / Chunk / Index Stores)]
    Status[Status API / Polling]

    Client -->|Upload + submit| Spring
    Spring -->|Persist resource + job| DB
    Spring -->|Store immutable source| Storage
    WorkerA -->|Atomic claim| DB
    WorkerB -->|Atomic claim| DB
    WorkerA --> Executor
    WorkerB --> Executor
    Executor -->|Read payload| Storage
    Executor -->|Parse / chunk / embed / index| Result
    Executor -->|Progress / terminal state| DB
    Client -->|GET job status| Status
    Status --> DB
~~~

### 6.2 Submission flow

1. Authenticate caller and authorize workspace/resource operation.
2. Validate upload/command and compute checksum where applicable.
3. Persist source input to durable shared storage using an immutable object key.
4. Persist or register the resource.
5. Create a job row with PENDING or QUEUED state and an idempotency key.
6. Ensure resource and job creation are atomic where they share the same database. If object storage is involved, use a staging state and cleanup/reconciliation.
7. Return HTTP 202 with jobId, resourceId, status URL and accepted timestamp.
8. Client polls status or uses a future event channel; polling is sufficient for the current product.

**Important:** current upload flow performs file write, document registration, job creation and document/job association as separate calls. P0.8 recommends a transactional outbox or an explicit staged-upload reconciliation flow to close crash windows.

### 6.3 Claim/reservation

A claim must be atomic across workers. Recommended database strategy:

- Select eligible QUEUED rows ordered by priority/available time.
- Lock with FOR UPDATE SKIP LOCKED inside a short transaction, or use one conditional UPDATE with RETURNING.
- Set RUNNING, lease_owner, random lease_token, lease_expires_at and increment attempt_count.
- Commit immediately.
- Only the worker holding the current lease token may report progress or complete the job.

A plain read followed by update in a transaction is not sufficient proof of exclusive reservation under all isolation levels. Add a concurrency test with multiple worker instances.

### 6.4 Worker execution

A worker should:

1. Claim a job.
2. Load current job and resource metadata from trusted backend storage.
3. Verify workspace/resource still exists and is accessible to the service principal.
4. Validate job type/version and payload reference.
5. Renew lease/heartbeat while executing long stages.
6. Execute through a type-specific JobExecutor.
7. Persist stage/progress updates with the current lease token.
8. Commit outputs idempotently.
9. Mark COMPLETED only after output consistency checks pass.
10. On failure, classify error and transition to RETRYING or FAILED.
11. Release resources and temporary files in finally paths.

### 6.5 Job Executor boundary

Use a handler registry keyed by job_type, not a large conditional worker loop.

~~~python
class JobExecutor(Protocol):
    job_type: str
    job_version: int

    async def execute(self, context: JobContext, payload: JobPayload) -> JobResult: ...
~~~

Example handlers:

- DocumentIngestExecutor
- DocumentReindexExecutor
- DocumentOcrExecutor (future)
- KnowledgeGraphExtractionExecutor (future)
- BatchExecutor (future parent/child coordinator)
- AgentWorkflowExecutor (future durable agent run)

A handler must declare its payload schema version and idempotency behavior.

### 6.6 Progress reporting

- Progress writes must be throttled (for example, no more than once every 1–2 seconds or on stage change).
- Progress updates are conditional on status=RUNNING and the active lease_token.
- Progress must never move a terminal job back to RUNNING.
- Persist stage changes and meaningful milestones; do not write every chunk completion if it creates excessive database load.
- UI polling interval can be slower than worker polling; use exponential backoff for long jobs.
- For future push updates, use SSE/WebSocket only if polling becomes insufficient.

### 6.7 Queue technology decision

| Option | Pros | Costs | P0.8 decision |
|---|---|---|---|
| Database-backed queue | Reuses existing durable job table, simple operations and status queries | Polling load, DB contention, requires correct row locking | Keep now; harden claims |
| Redis queue | Low-latency dispatch, worker tooling | Additional infrastructure and dual persistence/status consistency | Defer |
| RabbitMQ | Mature routing, acknowledgements and dead-letter exchanges | Broker operations and outbox/consumer consistency work | Defer |
| Kafka | High-throughput event log and replay | Operational complexity; not a simple task queue | Not needed now |
| Celery | Python task execution ecosystem | Broker/backend choices and another operational layer | Defer unless Python task volume requires it |
| Workflow orchestrator | Long-running multi-step workflows and durable orchestration | Cost and conceptual overhead | Revisit for complex agent workflows |

Do not add a broker solely because the system has asynchronous work. The database queue is appropriate while job volume is moderate and the database can handle polling/claim workload.

---

## 7. Retry, Timeout and Cancellation Strategy

### 7.1 Error classification

| Error class | Examples | Retry |
|---|---|---|
| Transient | Network reset, temporary backend outage, provider 5xx | Yes, bounded |
| Rate limited | Provider 429 | Yes, respect Retry-After |
| Resource contention | Temporary lock/connection exhaustion | Yes, bounded with jitter |
| Permanent input | Unsupported file, corrupt document, invalid payload | No |
| Capability missing | OCR not configured, unsupported operation | No; expose actionable state |
| Authorization | Workspace access revoked, resource not owned | No |
| Data incompatibility | Embedding dimension/index schema mismatch | No automatic retry |
| Cancellation | User/resource cancellation | No |
| Worker crash/lease expiry | Process terminated or heartbeat lost | Requeue if budget remains |

### 7.2 Retry policy

Recommended baseline:

- max_attempts: 3 total attempts, consistent with current default.
- Exponential backoff with full jitter.
- Initial delay: 2 seconds.
- Maximum delay: 60 seconds.
- Honor provider Retry-After when present, bounded by job deadline/policy.
- Persist available_at and transition to RETRYING; do not sleep inside a worker while holding a job.
- Retry only the failed stage when its outputs are checkpointed and safe to reuse; otherwise restart the idempotent pipeline from a known checkpoint.
- Avoid nested retry multiplication across frontend, Spring, RAG worker and provider SDK. Define one owner for job-level retries and smaller bounded retries for individual network calls.

Example delay:

~~~text
delay = random(0, min(max_delay, base_delay * 2 ^ retry_count))
~~~

### 7.3 Timeout and lease

Separate three clocks:

- Operation timeout: maximum duration for one provider/parser/index operation.
- Job deadline: maximum total execution time for the whole job.
- Worker lease: time during which a worker owns the claim.

The current 300-second stale threshold is a coarse worker timeout. Replace it with a lease plus heartbeat for long-running jobs:

- Initial lease: 60 seconds.
- Heartbeat: every 15–20 seconds.
- Lease extension only by the current lease token.
- Recovery considers a job stale only when lease_expires_at < now.
- A job deadline may be longer than the lease and should be stored separately.

Tune values using measured parse/embed/index duration. OCR, reindex and batch jobs need task-specific deadlines.

### 7.4 Cancellation

Cancellation is cooperative:

1. API verifies caller owns the workspace/resource or has manager permission.
2. Set cancel_requested_at; do not immediately delete the job row.
3. If PENDING, QUEUED or RETRYING, transition directly to CANCELLED.
4. If RUNNING, worker checks cancellation between stages/batches and stops safely.
5. Worker cleans temporary files and releases external resources.
6. Mark CANCELLED only after the worker has stopped or lease recovery confirms no active owner.
7. If an external provider call cannot be interrupted, let it finish within timeout but discard/avoid committing output after cancellation.

Deleting a document may request cancellation of related jobs, but resource deletion and job cancellation remain separate audited actions.

### 7.5 Dead-letter handling

Do not introduce a separate broker DLQ yet. Use terminal FAILED jobs as a database-backed failure/dead-letter record:

- Preserve normalized error code, attempt count, timestamps and sanitized diagnostics.
- Keep payload/result references subject to retention policy.
- Provide admin-only inspection and explicit replay as a new job linked by parent_job_id/replay_of.
- Never automatically replay permanent input, authorization or data-compatibility failures.
- Add a separate DLQ table only if volume/retention/query patterns justify it.

---

## 8. Idempotency and Duplicate Handling

### 8.1 Idempotency key

Use a deterministic key based on the business operation and immutable input:

~~~text
document.ingest:{workspace_id}:{document_id}:{source_checksum}:{index_version}
~~~

For a client-submitted operation, accept an idempotency key but scope it by principal/workspace and operation type. Store a unique constraint on the normalized key within the relevant scope.

### 8.2 Current deduplication

Current v2 upload computes SHA-256 and checks active duplicate documents within workspace and optionally notebook/session scope. If a matching active document exists, it returns the existing document/job instead of scheduling another ingest.

This is document-level deduplication, not a complete job-level idempotency guarantee. Concurrent uploads can race unless the backend enforces a unique constraint or performs the check-and-create atomically.

### 8.3 Idempotent stage effects

| Stage | Idempotency strategy |
|---|---|
| Source staging | Immutable object key derived from document ID + checksum; overwrite prohibited |
| Parse | Pure transformation; same source/version produces same normalized output |
| Chunk IDs | Deterministic IDs derived from document ID, chunk index/content fingerprint |
| Chunk persistence | Replace/upsert by stable chunk ID; delete stale chunks for document in same logical operation |
| Embedding | Cache by text fingerprint + embedding model/revision/config fingerprint |
| Vector upsert | Stable vector record IDs; upsert replaces same logical record |
| BM25 update | Replace document entries by document ID, not append duplicates |
| Graph extraction | Stable entity/edge IDs with source-document provenance and version |
| Batch child job | Unique parent job + item/resource ID + operation version |
| Agent workflow | Persist step/run IDs and tool idempotency keys before side effects |

### 8.4 Partial failure and checkpoints

For document ingest, a retry may occur after chunks are persisted but before vector indexing finishes. Therefore:

- Treat chunk persistence and vector indexing as repeatable upserts/replacements.
- Store stage/checkpoint metadata only after the stage output is durable.
- Reconcile document status against actual chunk/vector state before marking ready.
- If a vector backend is unavailable after chunk persistence, keep the job retryable and the document non-ready.
- Do not report success merely because the final API call returned without exception; verify expected records/counts where feasible.

### 8.5 At-least-once execution

The system should assume:

- A worker can finish an external operation and crash before acknowledging completion.
- A lease can expire while a slow worker is still running.
- The same job can be picked up again.
- A delayed progress update can arrive after a retry or terminal transition.

Use lease tokens/fencing and idempotent writes to prevent stale workers from overwriting newer execution state. Exactly-once execution is not claimed.

---

## 9. Failure Recovery and Resource Cleanup

### 9.1 Failure scenarios

| Scenario | Detection | Recovery |
|---|---|---|
| Duplicate submission | Idempotency key/checksum constraint | Return existing active job/resource |
| Worker crash | Lease expires without heartbeat | Requeue if attempts remain; otherwise fail |
| Worker loses backend connectivity | Heartbeat/claim update fails | Stop committing new stages; retry after recovery |
| Partial chunk persistence | Stage checkpoint/count mismatch | Replace/upsert chunks and reconcile |
| Embedding provider outage | Normalized provider error | Retry with backoff; do not mark document ready |
| Vector store outage | Index operation fails | Keep job retryable; replay stable upserts |
| Orphaned document | Document exists but no job reference | Reconciliation identifies and repairs or marks failed |
| Orphaned job | Job references missing/deleted resource | Cancel/terminalize job and release staged input |
| Stale worker | Lease token no longer current | Reject all progress/completion writes from stale worker |
| Retry storm | High retry rate/queue age | Backoff, circuit breaker, concurrency cap and alert |
| Cancellation during execution | Cancel flag observed | Stop at safe checkpoint and clean temporary resources |
| Storage object missing | Payload reference cannot be read | Permanent INPUT_NOT_FOUND failure; alert and clean metadata |
| Worker deployment shutdown | Stop event / graceful termination | Stop claiming, finish or release lease safely |

### 9.2 Reconciliation loops

Run bounded periodic maintenance tasks:

- Stale lease recovery: find expired running leases and requeue/fail.
- Orphan document scan: identify queued/processing documents without valid jobs.
- Orphan job scan: identify jobs whose resource or payload is missing.
- Storage cleanup: remove abandoned staged uploads after a retention window.
- Index reconciliation: compare document/chunk catalog with vector/BM25 index metadata.
- Terminal retention: archive/delete old job metadata according to retention policy.

Reconciliation must be idempotent and rate-limited. It should not scan or rebuild the entire corpus on every worker startup.

### 9.3 Resource cleanup

- Use try/finally for local temporary files and parser handles.
- Do not delete original source object until retention policy and reprocessing requirements permit it.
- Use a staging prefix and lifecycle policy for abandoned uploads.
- Clean partial derived artifacts only after confirming they are not referenced by a newer job.
- Never let one workspace cleanup remove another workspace objects.
- Record cleanup outcomes for operational debugging.

---

## 10. Progress API and Client Interaction

### 10.1 Submission response

Recommended response for asynchronous submission:

~~~json
{
  "jobId": "job-uuid",
  "resourceId": "document-uuid",
  "status": "QUEUED",
  "statusUrl": "/api/v1/jobs/job-uuid",
  "createdAt": "2026-12-29T10:00:00Z"
}
~~~

Keep the existing v2 upload response shape during compatibility migration; the example above is a future normalized API contract.

### 10.2 Status response

~~~json
{
  "jobId": "job-uuid",
  "jobType": "document.ingest",
  "status": "RUNNING",
  "stage": "embedding",
  "progress": 0.62,
  "attemptCount": 1,
  "maxAttempts": 3,
  "error": null,
  "createdAt": "2026-12-29T10:00:00Z",
  "startedAt": "2026-12-29T10:00:02Z",
  "completedAt": null
}
~~~

Never expose raw exception traces, filesystem paths, provider credentials or internal object-store URLs to ordinary clients.

### 10.3 Polling

- Continue using HTTP polling for current ingestion jobs.
- Return Retry-After or recommended poll interval where practical.
- Client should back off (for example 1s, 2s, 4s, then cap) for long-running jobs.
- Stop polling on COMPLETED, FAILED or CANCELLED.
- needs_ocr remains a document-level actionable state until OCR is available.
- Add SSE only if product requirements need near-real-time progress at scale.

---

## 11. Monitoring and Operations

### 11.1 Metrics

Recommended metrics:

- jobs_submitted_total{job_type}
- jobs_completed_total{job_type,outcome}
- jobs_active{job_type,status}
- job_queue_wait_seconds{job_type}
- job_execution_duration_seconds{job_type,outcome}
- job_attempts_total{job_type}
- job_retries_total{job_type,error_code}
- job_lease_expired_total{job_type}
- job_progress_update_failures_total{job_type}
- job_dead_letter_total{job_type,error_code}
- job_payload_missing_total{job_type}
- job_cleanup_failures_total{resource_type}

Avoid high-cardinality labels such as user ID, workspace ID, document ID, job ID, filename or raw error message.

### 11.2 Logs and traces

Every log/event should include:

- job_id
- job_type
- resource_id
- workspace_id only in protected internal logs, not metric labels
- attempt_count
- worker_id
- correlation_id
- stage
- normalized error_code

Redact file contents, prompts, provider credentials and authorization headers. Use distributed trace links from submission request to worker execution.

### 11.3 Alerts

Alert on:

- Oldest queued job age exceeds the service objective.
- Queue depth grows continuously.
- Retry/failure ratio exceeds baseline.
- Lease expirations spike.
- Workers are unavailable or repeatedly fail to claim jobs.
- Missing payload references or orphaned documents increase.
- Ingest completion latency breaches the target.

---

## 12. Security and Isolation

1. Authorize workspace/resource access before job submission and before returning job status.
2. A job ID is not an authorization token; prevent IDOR on status, cancel and replay endpoints.
3. Derive workspace/resource ownership from trusted persisted records, not caller-supplied metadata alone.
4. Worker service identity must be restricted to required internal APIs and storage prefixes.
5. Validate job_type, job_version and payload schema before deserialization/execution.
6. Do not deserialize arbitrary executable objects from job payloads.
7. Store payload references as private object keys; workers use scoped credentials.
8. Apply file type/size limits and parser resource limits.
9. Limit per-workspace queue depth, concurrent jobs and provider usage to prevent noisy-neighbor abuse.
10. Admin replay/cancel operations require explicit authorization and audit records.
11. Sanitize errors before exposing them to clients.
12. Retention/cleanup must honor workspace deletion and data-retention requirements.

---

## 13. Trade-offs and Decisions

| Decision | Benefit | Cost / limitation | Decision |
|---|---|---|---|
| Database-backed queue | Reuses existing Spring job table and status APIs | Requires atomic claims and careful DB load management | Keep for current scale |
| Composite document.ingest job | Simple pipeline and one status to poll | Retry may repeat earlier stages | Keep; make stages idempotent/checkpointed |
| Separate OCR/reindex/graph jobs | Independent scaling and clearer lifecycle | More job types and orchestration | Add when feature exists |
| At-least-once execution | Realistic recovery model | Requires idempotent handlers | Adopt |
| Lease + heartbeat | Prevents stale workers from owning work indefinitely | More DB writes and fencing logic | Add before multi-worker scale |
| Polling status API | Simple and already supported | Not instant; creates read traffic | Keep initially |
| Database-backed failed jobs as DLQ | No extra infrastructure | Requires admin inspection/replay tooling | Adopt initially |
| Broker introduction | Higher throughput and richer dispatch | Additional infrastructure and dual-write complexity | Defer |
| Cooperative cancellation | Safe across external operations | Cannot instantly interrupt every provider call | Adopt |
| Object storage for source payloads | Cross-replica durability | Requires storage integration and lifecycle management | Required before multi-replica file processing |

---

## 14. Implementation Roadmap

### Phase A — Harden current ingest queue

1. Add atomic reservation using row locking or conditional update.
2. Add worker ID, lease token and lease expiry.
3. Add heartbeat and fencing checks on progress/terminal updates.
4. Add available_at and delayed retry with exponential backoff.
5. Add unique idempotency constraint for scoped ingest submissions.
6. Enforce terminal-state transition guards at the backend service boundary.
7. Add concurrent reservation, duplicate submission and stale-worker tests.

### Phase B — Durable input and transactional submission

1. Move source payloads from per-instance local paths to shared object storage/durable shared volume.
2. Introduce staging state and upload cleanup.
3. Use a transactional outbox or staged reconciliation for resource + job submission.
4. Store workspace_id, job_type, job_version, payload reference and correlation ID on the job.
5. Add resource/job orphan reconciliation.

### Phase C — Generic job model

1. Introduce typed job envelope and handler registry.
2. Add canonical lifecycle states while preserving current wire compatibility.
3. Add cancel/status/replay authorization.
4. Add result references and normalized error codes.
5. Keep ingest as the first handler; add reindex only when needed.

### Phase D — Expand workloads

1. Add OCR jobs when an OCR provider is selected.
2. Add batch parent/child jobs for bulk operations.
3. Add knowledge-graph extraction only with a defined graph-store use case.
4. Add durable agent workflow jobs for long-running multi-step tasks; keep interactive chat synchronous/streaming.
5. Re-evaluate broker/workflow orchestrator only after queue metrics show the database queue is a bottleneck.

---

## 15. Acceptance Criteria

### Lifecycle and persistence

- [ ] Job state is persisted in the backend and survives worker restart.
- [ ] Allowed state transitions are validated server-side.
- [ ] Terminal states cannot be overwritten by delayed worker updates.
- [ ] Job type and payload version are validated before execution.
- [ ] Job metadata does not contain large document/chunk/vector payloads.

### Queue and worker

- [ ] Two or more workers cannot successfully claim the same lease concurrently.
- [ ] Claim operation is atomic and covered by a concurrency test.
- [ ] Worker heartbeat extends a lease only with the current lease token.
- [ ] Stale workers cannot update progress or complete a job after lease loss.
- [ ] Worker shutdown stops new claims and safely releases/lets leases expire.

### Reliability

- [ ] Duplicate submissions with the same scoped idempotency key return the existing job/resource.
- [ ] Retry uses bounded exponential backoff and respects provider retry hints.
- [ ] Retry budget and total job deadline are enforced.
- [ ] Worker crash recovery requeues only eligible jobs.
- [ ] Partial chunk/vector writes are safe to repeat or reconciled before completion.
- [ ] Cancellation is cooperative and audited.
- [ ] Failed jobs are inspectable and can be replayed only through an authorized operation.
- [ ] Orphan resource/job and missing-payload reconciliation is available.

### Operations and security

- [ ] Queue depth, wait time, execution time, retry and lease-expiry metrics are available.
- [ ] Logs are correlated by job ID and request/trace ID without exposing secrets or document contents.
- [ ] Job status/cancel/replay endpoints enforce workspace authorization.
- [ ] Source payloads are accessible across worker replicas.
- [ ] Cleanup respects workspace boundaries and retention policy.

---

## 16. Final Architecture Decision

For the current KnowledgeHub stage, adopt a **Spring database-backed durable job queue with Python RAG workers, atomic claims, leases, idempotent stage effects and status polling**.

Keep the current RagIngestJob and DocumentIngestWorker as the first implementation. Harden their concurrency and recovery behavior before generalizing the queue to unrelated task types.

The most important near-term fixes are:

1. Atomic job reservation (the current transaction/read-update pattern needs explicit concurrency guarantees).
2. Shared durable source storage (local upload paths are unsafe across independent worker replicas).
3. Lease token + heartbeat (stale workers must not overwrite a newer attempt).
4. Delayed retry with available_at (avoid immediate retry loops).
5. Scoped idempotency constraints and transactional submission/reconciliation.
6. Explicit cancellation and canonical state mapping while preserving existing API compatibility.

**P0.8 outcome:** a reliable job-processing foundation that evolves from the existing document-ingest queue without claiming exactly-once execution or introducing unnecessary broker infrastructure.
