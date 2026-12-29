# P1.11 — PHASE 1 TESTING, OBSERVABILITY & DEPLOYMENT DESIGN

> **Status:** DESIGN PROPOSAL. This task changes documentation only: no test source, fixture binary, dependency, Dockerfile, Compose service, migration or runtime configuration is changed.
> **Branch:** feature/phase-1-document-management
> **Baseline:** P1.1–P1.10, Phase 0 P0.6/P0.8/P0.9, repository manifests and Dockerfiles.
> **Convention:** **Observed** = verified in checked-in source/configuration; **Target** = proposed; **Gate** = evidence required before release.

## 1. Executive Summary

Phase 1 must verify document correctness and Workspace isolation across Spring Boot, Python processing, React, PostgreSQL and private object storage. Tests must exercise real ownership boundaries instead of mocking every service-to-service interaction.

### 1.1 Decisions

1. Spring Boot owns public API authentication/authorization, Document and Version metadata, Workspace membership, canonical ProcessingJob state and relational transactions.
2. Python owns parsing, OCR/layout, normalization, chunking and processing execution. It is not the source of truth for public Job state.
3. PostgreSQL remains the relational source of truth and MVP durable Job queue. Do not add Redis, RabbitMQ or Kafka to Compose for Phase 1.
4. Original files and derived binary assets use a private S3-compatible storage boundary. MinIO is the proposed local Compose implementation; production provider remains a deployment decision.
5. React communicates with Spring only. Python and object storage are not public browser dependencies.
6. Unit tests are deterministic; integration tests use real PostgreSQL/object storage; E2E verifies complete user-visible workflows.
7. Processing tests use synthetic fixtures pinned to parser/schema/provider versions. Never commit real user documents, personal data, credentials or copyrighted course packs.
8. Observability is structured and correlation-aware. Logs/metrics must not contain document contents, tokens, storage credentials, signed URLs or sensitive metadata.
9. Release gates require repeatable CI evidence; a test plan is not proof that tests pass.
10. This document defines the fixture corpus and generation rules; it does not claim binary fixtures have already been added.

### 1.2 Current repository baseline

| Area | Observed state | Consequence |
|---|---|---|
| Backend | Spring Boot 3.4.5, Java 21, Spring Boot Test, PostgreSQL/JPA/Security | JUnit 5, Mockito, MockMvc; Testcontainers dependency not confirmed in current POM |
| Python | FastAPI, pytest/pytest-asyncio/httpx in optional dev dependencies; pypdf, python-docx, openpyxl, python-pptx | pytest + httpx; pin parser dependencies and add fixtures |
| Frontend | React 19, Vite 8, React Router 7; scripts dev/build/lint/preview | No test runner/component-testing library in package.json |
| Compose | PostgreSQL, Spring Boot, Python; persistent volumes and health checks | Add React static-serving container and private S3-compatible storage in target topology |
| Queue | P1.6 selects PostgreSQL-backed claim/poll | No separate broker |
| Storage | Separate Spring/Python volumes; no shared object store | Use storage adapter; never assume shared container path |
| Telemetry | P0.9 records logging/correlation/metrics gaps and targets | Define signal contract; backend/collector not confirmed |
| Migration | P1.9 proposes additive migration/Flyway; current POM has no confirmed Flyway dependency | Introduce migration runner deliberately before production migration |

**Scope note:** focused review of manifests, Compose/Dockerfiles and relevant Phase 1 docs; not a complete code audit. No build, test, container startup, benchmark or deployment was executed for P1.11.

## 2. Testing Architecture

### 2.1 Testing pyramid

~~~mermaid
flowchart TB
  E2E["E2E / Browser workflows<br/>Small number, highest confidence"]
  INT["Cross-service integration<br/>Spring + PostgreSQL + Python + Object Storage"]
  SLICE["Service/API slice tests<br/>Controller, repository, pipeline, component"]
  UNIT["Unit tests<br/>Policy, parser, mapper, state machine, hooks"]
  FIX["Deterministic fixtures + contract schemas"]
  E2E --> INT
  INT --> SLICE
  SLICE --> UNIT
  UNIT --> FIX
~~~

| Layer | Purpose | Dependencies | CI |
|---|---|---|---|
| Unit | Business rules, parser mapping, permission policy, reducers/hooks | In-memory fakes/mocks | Every PR |
| Slice | Controller, repository, React component/page, FastAPI route | Framework test slices | Every PR |
| Integration | Persistence, transactions, storage, service contracts, worker callbacks | Ephemeral PostgreSQL + MinIO + service processes/containers | PR/main |
| E2E | Complete user journeys and browser authorization | Isolated full stack + browser | Main/nightly/release |
| Non-functional | Load, resilience, recovery, security, accessibility | Production-like environment + synthetic data | Nightly/pre-release |

### 2.2 Test environment profiles

- **Unit:** no Docker, real provider API or network dependency; deterministic clock/IDs where possible.
- **Backend integration:** Testcontainers PostgreSQL; apply the same migration chain as production. Never point tests at developer/production databases.
- **Python integration:** temporary storage adapter or MinIO test container; no external OCR/LLM provider by default.
- **Frontend:** Vitest + React Testing Library + MSW proposed; jsdom for component tests.
- **E2E:** Playwright with isolated database, bucket/prefix and seeded users/workspaces.
- **External provider contract:** stub ordinary CI; optional sandbox suite only, with explicit credentials/cost controls.
- **Clock:** inject a clock for lease expiry, retry scheduling, token expiry and retention tests.
- **Isolation:** disposable database/container per CI job, unique object prefix per run, teardown even on failure.

### 2.3 Representative test fixture corpus

Fixtures must be synthetic, small, deterministic, version-controlled and legally safe. No real student records, personal data, API keys, proprietary textbooks or copyrighted documents.

~~~text
tests/fixtures/documents/
  pdf/
    text-native-2-pages.pdf
    scanned-vietnamese-1-page.pdf
    mixed-text-image-3-pages.pdf
    corrupt.pdf
    encrypted.pdf
  docx/
    headings-tables-images.docx
    empty.docx
    malformed.docx
  pptx/
    two-slides-text-image.pptx
    speaker-notes.pptx
  xlsx/
    multiple-sheets-formulas.xlsx
    merged-cells.xlsx
    empty.xlsx
  csv/
    utf8-comma.csv
    utf8-bom-semicolon.csv
    quoted-newlines.csv
  text/
    plain-utf8.txt
    markdown-structure.md
    html-sanitization.html
  images/
    text-vietnamese.png
    rotated-text.jpg
    low-contrast.png
  archives/
    safe-small.zip
    traversal-entry.zip
    oversized-expansion.zip
  manifests/
    fixture-manifest.json
    expected-normalized/
    expected-errors/
~~~

| Format | Valid sample | Edge/error sample | Assertions |
|---|---|---|---|
| PDF | Text-native multi-page | Scanned, mixed, corrupt, encrypted, excessive pages | Page order/provenance, OCR routing, bounded failure |
| DOCX | Headings, paragraphs, table, image | Empty/malformed package | Hierarchy, table cells, asset refs |
| PPTX | Multiple slides with text/image | Empty/malformed package | Slide mapping, order, notes policy |
| XLSX | Multiple sheets, formulas and values | Merged/empty sheets, malformed workbook | Sheet names, ranges, formula/value policy |
| CSV | UTF-8 comma-delimited | BOM, semicolon, quoted newline, invalid encoding | Delimiter/encoding detection, row integrity |
| TXT/Markdown | Unicode and headings | Empty/very large input | Unicode preservation, structure, limits |
| HTML | Safe headings, links, tables | Script/event-handler payload | Sanitization; no executable markup |
| PNG/JPEG | Synthetic Vietnamese text image | Rotation, low contrast, corrupt image | OCR, orientation, dimensions, confidence |
| ZIP/container | Small safe archive if supported | Traversal and expansion bomb | Reject unsafe entries and enforce expansion limits |

Fixture rules:
- Manifest records source/license/creation method, expected parser result, SHA-256, fixture version and expected error code.
- Commit deterministic generators where practical; review golden-output changes.
- Large benchmark corpora belong in a separately versioned artifact store.
- Test only formats enabled by upload allowlist. Do not include macro-enabled Office files initially.
- OCR ground truth must be manually verified for a small subset; never use OCR output as its own ground truth.
- Keep one canonical corpus/manifest shared by Python, Spring integration and E2E suites.

## 3. Backend Testing — Spring Boot

### 3.1 Unit tests

Test pure domain/application behavior without loading the full Spring context:

- Document lifecycle transitions and invalid transitions.
- DocumentVersion immutability, version sequence and current-version pointer invariants.
- Permission policy for every role/action/resource state, including owner overlay and membership revocation.
- Job state machine: PENDING, QUEUED, RUNNING, RETRYING, COMPLETED, FAILED, CANCELLED.
- Retry policy, max attempts, backoff bounds, lease expiry and fencing-token comparison.
- Idempotency: same key + same request returns same operation; same key + different request returns conflict.
- File policy: normalized filename, extension, detected media type, byte limit and checksum.
- Public error mapping without stack trace or internal storage location.
- DTO allowlist: client cannot set storage key, checksum, status, owner, Job state or version ID.
- Cleanup eligibility: no deletion while referenced by active Version/result/asset.

Use parameterized tests for role/action combinations.

### 3.2 Application service tests

Use Mockito/fakes for ports and verify transaction orchestration:

- Upload creates Document + immutable Version + object + durable Job intent in defined order.
- Storage failure does not leave a visible accepted Document/Version.
- Database commit failure triggers object compensation/outbox cleanup.
- Repeated Idempotency-Key does not create duplicate Version or Job.
- Concurrent version creation produces one valid next version; conflict has deterministic outcome.
- Stale worker lease token cannot publish result/update progress.
- Membership revoked before result commit prevents unauthorized publication.
- Soft delete hides Document from ordinary list/read and schedules cleanup only after retention checks.
- Download authorizes parent Document and exact Version before opening object stream.
- No service trusts client-supplied Workspace, owner, storage path or Job state.

### 3.3 Repository tests

Use real PostgreSQL, not H2 as the only evidence; PostgreSQL-specific JSONB, locking, index and migration semantics matter.

Test:
- Flyway migration from representative legacy schema with existing rows.
- FK/unique constraints for Workspace membership, version sequence, idempotency scope and asset references.
- JSONB metadata serialization/query behavior where used.
- Optimistic locking/version column.
- Atomic Job claim under concurrent transactions (e.g. FOR UPDATE SKIP LOCKED or conditional update).
- Unique-constraint race for idempotent upload.
- Soft-delete filters do not hide rows required by audit/cleanup.
- Rollback leaves no partially committed relational state.

### 3.4 Controller/API tests

Use MockMvc and Spring Security test support:

- Missing/invalid/expired/wrong-type JWT → 401.
- Authenticated but insufficient permission → 403 or documented non-disclosure 404.
- Workspace Admin/Editor/Viewer/Member cases match P1.10 matrix.
- Request Workspace ID cannot override persisted Document Workspace.
- DTO rejects server-owned storagePath, checksum, status, ownerId and chunkCount.
- Invalid extension, MIME/signature mismatch, oversize and empty multipart rejected.
- Download/preview checks authorization before streaming bytes.
- Error body follows P1.7 contract; no stack trace, local path, bucket/key or secret.
- Correlation ID is generated/validated and returned.
- Idempotency-Key behavior and conflict response are stable.

### 3.5 Security and isolation tests

Seed at least two Workspaces and principals A/B with distinct documents, versions, assets, Jobs and chunks.

Negative cases:
- B guesses A's Document UUID.
- B supplies A's Workspace ID on upload/list/search.
- B requests A's Version, Asset, Job, event history or download.
- B changes documentId in Job retry/cancel request.
- B reuses an object key or checksum learned elsewhere.
- Viewer/Member invokes upload/update/delete/process.
- Creator loses membership and attempts to use Document Owner overlay.
- System Admin attempts tenant content read without break-glass grant.
- Browser supplies forged identity/Workspace headers.
- Internal endpoint called without service credential or with wrong service identity.
- Stale worker callback uses old lease token.

Assert response and side effect: denied requests must not write rows, enqueue Jobs, read storage or disclose metadata.

### 3.6 Proposed backend test layout

~~~text
backend/src/test/java/.../
  domain/document/
  application/document/
  application/job/
  application/security/
  infrastructure/persistence/
  presentation/document/
  presentation/job/
  integration/storage/
  integration/worker/
  security/WorkspaceIsolationIT.java
~~~

Use *Test for fast unit/slice tests and *IT for integration tests. CI must explicitly include integration profile/task rather than silently skipping it.

## 4. Python Testing — FastAPI Processing Service

### 4.1 Parser unit tests

- Parser registry selects by detected format/capability, not extension alone.
- Parser output maps to P1.4 NormalizedDocument.
- Page/slide/sheet/section source locations are deterministic.
- Empty, malformed, encrypted, unsupported and resource-exhausting inputs return normalized errors.
- Native parser avoids unnecessary OCR.
- Parser version and schema version are recorded.
- Temporary files/handles close on success, failure and cancellation.
- Timeout, memory, page and decompressed-size limits are enforced.

### 4.2 Pipeline tests

Exercise stages with fake ports:
1. Verify exact DocumentVersion object reference and checksum.
2. Detect content type and route parser.
3. Parse native content.
4. Assess OCR need per page/region.
5. Run OCR/layout only when required.
6. Extract assets to private storage.
7. Normalize output.
8. Validate against P1.4 JSON Schema.
9. Chunk with source block/version lineage.
10. Persist result/assets and report progress to Spring.
11. Publish success only after result and referenced assets are durable.
12. Report typed failure with retryability and safe diagnostics.

Test every stage failure, cancellation, duplicate delivery, worker restart and stale lease. Repeated delivery must not duplicate assets/chunks or overwrite a newer Version result.

### 4.3 Schema validation tests

- Validate every expected-normalized fixture against exact schema version.
- Reject unknown block types, invalid source locations, broken parent refs, invalid ordering and missing provenance.
- Validate every referenced asset ID exists in result manifest.
- Keep schema version distinct from DocumentVersion ID and normalized result ID.
- Maintain compatibility tests for supported schema migrations.
- Test canonical serialization and checksum stability.

### 4.4 OCR/layout tests

- Digital PDF: native extraction only; OCR call count zero.
- Scanned PDF/image: OCR executes and page provenance survives.
- Mixed PDF: only low-quality pages invoke OCR; no duplicate text blocks.
- Rotation/orientation: geometry remains consistent.
- Multi-column page: reading order and ambiguity warnings are asserted.
- Table-heavy document: structured cells or explicit low-confidence fallback.
- Provider timeout/rate limit: bounded retry; no unbounded fallback loop.
- OCR quality: CER/WER against verified ground truth, reported by language/document slice.
- Asset storage failure: no dangling refs and no false COMPLETED result.

### 4.5 FastAPI API tests

Use pytest + httpx/TestClient and dependency overrides:
- Health/liveness/readiness behavior.
- Missing/incorrect service credential rejected.
- Missing principal/Workspace scope rejected for production tenant operations.
- Claim/heartbeat/progress/complete/fail callbacks enforce Job lease and service identity.
- Any retained upload endpoint enforces byte/type limits.
- Correlation propagation and safe error schema.
- Cancellation, timeout and cleanup.
- Configured rate/size/concurrency limits.

### 4.6 Proposed Python test layout

~~~text
rag-service/tests/
  unit/{parsers,normalization,schema,ocr,layout,chunking,security,jobs}/
  api/
  integration/{storage,backend_callbacks,pipeline}/
  fixtures/{documents,expected}/
~~~

## 5. Frontend Testing — React

### 5.1 Proposed tooling

Current package.json does not declare a test runner. Add during implementation:
- Vitest for unit/component execution.
- React Testing Library + user-event for accessible interactions.
- MSW for network-boundary API simulation.
- jsdom for component tests.
- Playwright as a separate E2E project.

Prefer user-visible behavior and accessible roles/names; avoid assertions against private component internals.

### 5.2 Component tests

- Library renders loading, empty, error and populated states.
- Upload dropzone supports keyboard and pointer selection.
- File queue separates per-file transfer progress from server processing state.
- 100% transfer does not mean processing complete until Spring accepts and Job succeeds.
- Preview chooses supported viewer and safe fallback for corrupt/unsupported content.
- Version list opens selected immutable Version, not silently the current one.
- Job badges map canonical states; legacy mapping is explicit.
- Confirmation dialogs protect destructive actions.
- Permission controls are UX only, never treated as authorization.

### 5.3 Hook/state tests

- useDocumentList: query/filter/sort/page synchronization and stale request cancellation.
- useUploadQueue: enqueue, progress, abort, retry, duplicate selection and per-file failure.
- useDocumentDetail: loading, refresh and Version selection.
- useJobPolling: cadence, terminal stop, hidden-tab pause, unmount cleanup, backoff and stale-response protection.
- Session client: refresh coordination, concurrent 401s, refresh failure and redirect.
- No timer per row; use one page-level polling coordinator.

### 5.4 API mock/page tests

MSW scenarios:
- 200 list, empty list, 401 refresh success/failure, 403, 404, 409 idempotency conflict, 413 size limit, 415 unsupported type, 422 invalid content, 429 rate limit, 5xx, offline and timeout.
- Upload accepted with Job ID; polling QUEUED → RUNNING → COMPLETED.
- FAILED then retry; replay creates linked Job.
- Download failure and expired session.
- API mock contracts must match P1.7, not assumptions copied into each test.

### 5.5 Frontend security/accessibility tests

- Protected route without session redirects to sign-in.
- Expired session during upload shows recovery state and does not duplicate submission.
- Untrusted filename/parser text renders as text, not HTML.
- HTML/embedded preview is sanitized or isolated from app origin.
- Errors/telemetry never render tokens, object keys or signed URLs.
- Keyboard navigation, focus trap, dialog focus, accessible status announcements and responsive layout are checked.

## 6. End-to-End Test Scenarios

E2E runs against a disposable stack seeded with Workspace Admin, Editor, Viewer, Member and a second-Workspace user. Use synthetic fixtures. Inspect side effects only through test harness/test-only interfaces, never public diagnostics.

| ID | Scenario | Steps | Expected result |
|---|---|---|---|
| E2E-01 | Upload PDF | Login → Workspace → upload text-native PDF | One Document, Version 1, durable Job; completion and preview cite Version 1 |
| E2E-02 | Upload DOCX | Upload DOCX with headings/table/image | Structure preserved; assets private and authorized |
| E2E-03 | Multiple files | Select valid files plus one invalid file | Per-file result/progress; valid files accepted independently; invalid file isolated |
| E2E-04 | Processing success | Observe QUEUED → RUNNING → COMPLETED | Job history, duration and normalized result visible |
| E2E-05 | Processing failure | Inject deterministic parser/storage failure | FAILED with safe code; source remains; no false result |
| E2E-06 | Retry | Retry eligible FAILED Job | New Job links to previous; attempt history retained; idempotent side effects |
| E2E-07 | Download | Authorized user downloads exact Version | Correct bytes/checksum; safe content disposition; no public object URL/key |
| E2E-08 | Unauthorized | Workspace B user requests A's document/version/asset/job/download | Denied; no metadata, bytes, events or storage access leak |
| E2E-09 | Version race | Upload V2 while V1 processes; callbacks complete in reverse order | V1 cannot replace V2 current pointer/result |
| E2E-10 | Worker crash | Kill worker after claim; wait lease recovery | Safe reclaim/retry; stale worker cannot commit |
| E2E-11 | Cancel | Cancel queued and running Jobs | Queued cancels; running observes cooperative cancellation |
| E2E-12 | Session expiry | Expire access token during list/upload/download | Refresh coordination; safe redirect on failure; no duplicate upload |

Acceptance assertions:
- Document, Version and Job IDs are linked; stored checksum matches uploaded bytes.
- Assets belong to same Version and Workspace.
- Public responses contain no absolute paths, raw object keys or internal credentials.
- Unauthorized requests cause no storage read/write.
- Upload progress is not confused with processing progress.
- Retry preserves history and follows P1.6 replay semantics.
- Browser tests assert accessible user behavior as well as network outcomes.

## 7. Coverage, CI and Quality Gates

### 7.1 Proposed coverage gates

These are initial proposals, not current repository metrics:

| Scope | Proposed gate | Additional evidence |
|---|---:|---|
| Backend domain/application | ≥80% line | Branch coverage for permission/lifecycle rules |
| Backend overall | ≥70% line | No uncovered critical authorization/transaction path |
| Python core processing | ≥80% line | Parser/error/retry branches and schema fixtures |
| Frontend feature logic | ≥70% statement | Upload, polling, auth and error-state tests |
| Security | 100% defined permission matrix | Cross-Workspace negative tests for all resource types |
| Migration | Legacy-data upgrade/recovery rehearsed | Row counts, FK integrity, checksum and orphan report |
| E2E | All critical release journeys pass | No flaky retry masking first failure |

Do not lower thresholds silently to make CI green; document exclusions and risk acceptance.

### 7.2 CI stages

~~~mermaid
flowchart TD
  PR["Pull Request"] --> STATIC["Format / lint / type checks"]
  STATIC --> UNIT["Backend + Python + Frontend unit tests"]
  UNIT --> BUILD["Build JAR, Python image, React bundle"]
  BUILD --> CONTRACT["OpenAPI / JSON Schema / API contract"]
  CONTRACT --> INT["PostgreSQL + MinIO integration"]
  INT --> SEC["Authorization / tenant isolation"]
  SEC --> E2E["Critical Playwright E2E"]
  E2E --> ART["Publish reports, coverage, image digests"]
  ART --> APPROVE["Review + release approval"]
  APPROVE --> STG["Deploy staging"]
  STG --> SMOKE["Smoke + health + telemetry"]
  SMOKE --> PROD["Progressive production release"]
~~~

PR checks:
- Backend Maven compile/test + JaCoCo.
- Python pytest, Ruff and mypy where configured.
- Frontend oxlint, Vitest and Vite build.
- OpenAPI compatibility, P1.4 schema validation and fixture-manifest integrity.
- PostgreSQL migration, storage and worker-callback integration.
- Dependency/secret scans, permission matrix and malicious-file tests.
- Publish JUnit/pytest/Vitest/Playwright reports and coverage as CI artifacts; redact secrets/private document content.

### 7.3 Flaky-test policy

- No arbitrary sleeps for Job tests; poll bounded conditions or inject deterministic clock.
- Use unique test data and object prefixes.
- Retry only infrastructure instability and preserve the first failure.
- Quarantine with owner, issue and expiry; never permanently exclude security/migration tests.
- Cleanup runs even when browser assertions fail.

## 8. Observability Architecture

### 8.1 Signal flow

~~~mermaid
flowchart LR
  FE["React"] -->|"request/correlation context"| BE["Spring API"]
  BE --> DB[("PostgreSQL")]
  BE -->|"authenticated request"| PY["Python FastAPI / Worker"]
  PY --> OS[("Private Object Storage")]
  PY -->|"worker callbacks"| BE
  BE --> LOG["Structured log sink"]
  PY --> LOG
  BE --> MET["Metrics endpoint / collector"]
  PY --> MET
  LOG --> DASH["Log search / alerting"]
  MET --> DASH
~~~

This is target signal flow. A collector, Prometheus, Grafana, Loki or managed telemetry backend is not confirmed in current Compose.

### 8.2 Correlation identifiers

| Field | Owner | Purpose |
|---|---|---|
| request_id | Spring ingress | One HTTP request/response |
| correlation_id | Spring ingress/trusted caller | Cross-service business operation |
| trace_id/span_id | OpenTelemetry SDK when adopted | Distributed trace causality |
| document_id | Spring | Logical Document |
| document_version_id | Spring | Immutable source Version |
| job_id | Spring | Durable processing operation |
| attempt | Spring Job state | Execution attempt |
| worker_id | Python worker | Worker instance |

Propagate request/correlation IDs Spring → Python → callback. Validate incoming ID length/charset. Trace context is separate; adopt W3C Trace Context when SDK/instrumentation exists. Put IDs in logs, not metric labels. Never trust browser-supplied user identity as telemetry identity.

### 8.3 Structured logging

Illustrative JSON event:

~~~json
{
  "timestamp": "2026-12-29T00:00:00Z",
  "level": "INFO",
  "service": "rag-service",
  "event": "document.processing.stage.completed",
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2",
  "correlationId": "opaque-job-or-batch-correlation",
  "traceId": null,
  "document_id": "opaque-id",
  "document_version_id": "opaque-version-id",
  "job_id": "opaque-job-id",
  "attemptCount": 1,
  "stage": "NORMALIZE",
  "duration_ms": 842,
  "outcome": "success",
  "error_code": null
}
~~~

Required fields: UTC timestamp, severity, service, environment, event, `requestId`, `jobId` when processing, duration, outcome and stable error code. `correlationId` is optional for batch/multi-Job grouping; `traceId` is optional W3C trace context. `requestId` is per HTTP request. Include resource IDs only in access-controlled operational logs.

Never log authorization headers, cookies, JWTs, API keys, passwords, connection strings, signed URLs, storage keys, document text, OCR output or sensitive filenames by default. Public API errors expose stable error code and correlation ID, not stack trace. Security denials, state transitions and terminal failures need an auditable event path.

### 8.4 Proposed metrics

| Metric | Type | Definition |
|---|---|---|
| document_upload_total | Counter | Accepted/rejected uploads by bounded reason |
| document_upload_bytes | Histogram | Accepted upload size |
| document_processing_jobs | Counter | Job transitions/outcomes |
| document_job_queue_wait_seconds | Histogram | Accepted/queued to first claim |
| document_job_execution_seconds | Histogram | Claim to terminal outcome |
| document_job_attempts | Histogram | Attempts per logical operation |
| document_job_failure_total | Counter | Terminal failures by stable error class |
| document_job_retry_total | Counter | Scheduled retries by reason |
| document_parser_invocations_total | Counter | Parser calls by format/parser/outcome |
| document_parser_duration_seconds | Histogram | Parser execution duration |
| document_parser_failure_total | Counter | Parser failures by format/error class |
| document_ocr_pages_total | Counter | OCR pages attempted/succeeded |
| document_ocr_duration_seconds | Histogram | OCR duration |
| document_ocr_quality_score | Gauge/histogram | Evaluation-only CER/WER/confidence slices |
| document_asset_storage_bytes | Gauge | Derived asset bytes |
| document_cleanup_backlog | Gauge | Pending cleanup intents |
| document_worker_lease_expired_total | Counter | Expired/recovered leases |

Use bounded labels only: service, parser, format, stage, outcome and error class. Never label by user, Workspace, Document, Job, filename or object key. Job failure rate = terminal failed Jobs / terminal Jobs in the window; state denominator and cancellation treatment. Parser failure rate = failed parser calls / parser invocations. OCR metrics distinguish attempted, succeeded and rejected pages.

### 8.5 Dashboards and alert candidates

Dashboards:
1. Upload volume, rejection reasons and bytes.
2. Job queue depth/wait/execution/retry/failure.
3. Parser/OCR success, failure, latency and quality.
4. Storage capacity, object operations and cleanup backlog.
5. API latency/error rate and authorization denials.
6. Worker capacity, lease expiry and throughput.

Alert candidates (thresholds require staging baseline): queue wait p95, terminal Job failure rate, parser failure spike by format/version, OCR timeout/latency, repeated lease expiry, cleanup backlog age, storage outage/checksum mismatch, PostgreSQL saturation/disk pressure, migration failure and internal service-auth failures.

### 8.6 Implementation stages

1. JSON logs, request/correlation propagation, stable error codes and duration metrics.
2. Internal metrics endpoint and selected collector/backend.
3. OpenTelemetry traces across Spring/Python/PostgreSQL/storage with sampling/redaction.
4. SLOs, dashboards, alert routing and runbooks.

Do not claim distributed tracing or Prometheus/Grafana active until dependencies, configuration, endpoints, dashboards and deployment exist.

## 9. Docker and Deployment Architecture

### 9.1 Target topology

~~~mermaid
flowchart TB
  B["Browser"] --> FE["frontend<br/>Nginx static + public API proxy"]
  FE --> BE["spring-backend<br/>JWT / RBAC / public API"]
  BE --> PG[("postgres<br/>metadata + Job state")]
  BE -->|"authenticated internal API"| PY["rag-service<br/>FastAPI + worker"]
  BE -->|"private S3 API"| S3[("object-storage<br/>originals + derived assets")]
  PY -->|"scoped object capability"| S3
  PY -->|"worker callbacks"| BE
  subgraph NET["Private Compose network"]
    BE
    PG
    PY
    S3
  end
~~~

Browser reaches only frontend ingress. Nginx proxies public /api routes to Spring. It must not proxy internal worker routes or expose Python/object storage ports.

### 9.2 Services

| Service | Responsibility | Exposure | Persistence |
|---|---|---|---|
| frontend | React build + Nginx; public API proxy | Host HTTP/HTTPS ingress | None |
| spring-backend | Public API, JWT/RBAC, metadata/version/Job orchestration | Private network behind ingress | None in container |
| rag-service | FastAPI worker/parser/OCR/normalization | Private network only | Temporary work/cache if required |
| postgres | Relational metadata, membership, version, Job, events/outbox | Private network; optional localhost dev port | Named volume |
| object-storage | MinIO S3-compatible local storage | Private network; optional localhost console in dev profile | Named volume |
| storage-init | One-shot bucket/policy initialization | Internal only | None |
| migration | One-shot Flyway migration before backend rollout | Private network | None |

No Redis, RabbitMQ or Kafka service is included. PostgreSQL-backed claim/poll remains P1.6 decision. A Redis dependency in Python's dependency manifest does not prove Redis is used or required as durable Job queue.

### 9.3 Object storage

- Local development: MinIO behind storage port.
- Production: choose managed S3-compatible service after region, durability, cost, encryption, IAM and residency review.
- Buckets private; anonymous access disabled.
- Spring owns original-object write and public download authorization.
- Python receives short-lived exact-object capability; no broad bucket credentials in normal tasks.
- Derived assets immutable and linked to DocumentVersion/Job.
- Lifecycle rules must not delete objects referenced by active versions/results.
- MinIO is local Compose choice, not a production deployment claim.

### 9.4 Compose topology sketch

The following is a logical sketch, not a drop-in Compose file. Pin image versions, validate health checks, implement migration command, Nginx configuration, storage credentials and secret injection before use.

~~~yaml
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: knowledgehub
      POSTGRES_USER: app_user
      POSTGRES_PASSWORD: replace-with-secret
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app_user -d knowledgehub"]
      interval: 5s
      timeout: 5s
      retries: 10
    networks: [private]

  object-storage:
    image: minio/minio:<pinned-version>
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: inject-from-secret
      MINIO_ROOT_PASSWORD: inject-from-secret
    volumes:
      - object_storage_data:/data
    # Publish API/console only through a local development override.
    networks: [private]

  storage-init:
    image: minio/mc:<pinned-version>
    depends_on:
      object-storage:
        condition: service_started
    # Wait for readiness, create private buckets and least-privilege policies.
    restart: "no"
    networks: [private]

  rag-service:
    build:
      context: ./rag-service
    environment:
      APP__HOST: 0.0.0.0
      # Inject service auth and scoped storage config via secrets.
    depends_on:
      postgres:
        condition: service_healthy
      object-storage:
        condition: service_started
    networks: [private]
    # No host-published port.

  spring-backend:
    build:
      context: ./backend
    environment:
      DATABASE_URL: jdbc:postgresql://postgres:5432/knowledgehub
      RAG_SERVICE_URL: http://rag-service:8000
      # Inject database, service and storage secrets at deploy time.
    depends_on:
      postgres:
        condition: service_healthy
      object-storage:
        condition: service_started
    networks: [private]

  frontend:
    build:
      context: ./frontend
    depends_on:
      - spring-backend
    ports:
      - "8088:80"
    networks: [private]

networks:
  private:
    internal: true

volumes:
  postgres_data:
  object_storage_data:
~~~

A dedicated migration stage must run before Spring rollout; it is omitted from the abbreviated sketch because current backend has no confirmed Flyway dependency or migration runner. Do not infer a working migration command from this example.

### 9.5 Frontend container

Target multi-stage build:
1. Node stage installs lockfile-pinned dependencies and runs lint, tests and npm run build.
2. Nginx runtime serves immutable static assets.
3. Nginx proxies only public /api routes to Spring.
4. SPA fallback serves index.html for client routes.
5. Security headers (CSP, frame restrictions, nosniff, referrer policy) align with document preview requirements.
6. No secrets in VITE_* variables; these are browser-visible.
7. Prefer same-origin API base URL to reduce CORS complexity.

### 9.6 Network and port policy

- Production ingress: frontend HTTPS only (or approved external gateway).
- PostgreSQL: no public host port.
- Python: no public host port; only Spring/trusted operations network.
- Object Storage API/console: no public host port; console restricted/disabled in production.
- Local MinIO ports bound to localhost via dev override only.
- Separate credentials for DB, MinIO, Spring→Python and Python→Spring.
- Docker secrets/secret manager in deployment; .env is local convenience and never committed.
- Pin image versions/digests and scan images.
- Run containers non-root; read-only root filesystem where compatible; set CPU/memory/PID/temp-storage limits.
- Health checks/readiness dependencies are required; depends_on does not replace retry/reconnection logic.

### 9.7 Migration and startup order

1. Start PostgreSQL and wait for readiness.
2. Run versioned migrations once with dedicated migration identity.
3. Verify migration success/schema version.
4. Initialize private buckets/policies.
5. Start Spring and Python.
6. Start frontend ingress after Spring readiness.
7. Smoke-test login, Workspace list, authorized upload, worker health and authorized download.
8. Enable traffic progressively and monitor errors, queue wait and parser failures.

P1.9 recommends Flyway, but current backend POM/source inspection did not confirm Flyway dependency/scripts. Add Flyway and disable production Hibernate ddl-auto=update deliberately; use validate after migrations. Never run DDL concurrently from every backend replica.

### 9.8 Deployment flow

~~~mermaid
sequenceDiagram
  participant CI as CI
  participant REG as Image Registry
  participant STG as Staging
  participant DB as PostgreSQL
  participant OBJ as Object Storage
  participant APP as Spring + Python + Frontend
  CI->>CI: Lint, unit, contract, integration, E2E
  CI->>REG: Build, scan and publish immutable digests
  CI->>STG: Deploy candidate
  STG->>DB: Backup/check + additive migration
  STG->>OBJ: Verify bucket and policy
  STG->>APP: Start services and readiness checks
  STG->>STG: Smoke, isolation and telemetry checks
  STG-->>CI: Evidence / approval
  CI->>REG: Promote same image digests
~~~

### 9.9 Rollback and recovery

- Prefer expand → migrate/backfill → verify → contract schema evolution.
- Back up PostgreSQL and object metadata before destructive/large migration.
- Database rollback cannot restore deleted object bytes.
- Keep new columns nullable/defaulted during compatibility window; dual-read/write only when explicitly designed.
- Roll application back only to a version compatible with expanded schema; do not auto-downgrade data-writing migrations.
- For object migration: copy, checksum-verify, update pointer, retain old object until reconciliation/retention window ends.
- Keep reports for missing/orphan objects, dangling assets and checksum mismatch.
- Define and rehearse restore, RPO and RTO before production.

## 10. Release Gates

### 10.1 Functional
- [ ] Enabled formats have deterministic valid and invalid fixtures.
- [ ] P1.4 schema validation passes for expected normalized outputs.
- [ ] Upload creates exactly one DocumentVersion and durable processing intent under idempotent replay.
- [ ] Duplicate delivery and stale lease tests pass.
- [ ] Retry creates linked Job and preserves attempt history.
- [ ] Authorized download returns exact version bytes/checksum.
- [ ] Soft delete, retention and cleanup verified.

### 10.2 Security
- [ ] P1.10 permission matrix implemented and tested.
- [ ] Cross-Workspace tests cover Document, Version, Asset, Job, events, chunks/citations and storage.
- [ ] Internal service auth fails closed.
- [ ] Browser cannot access Python internal routes or object-store credentials.
- [ ] MIME/signature, traversal, archive expansion, oversize and malformed inputs rejected safely.
- [ ] Logs/errors do not leak tokens, keys, document text or stack traces to public clients.

### 10.3 Operational
- [ ] PostgreSQL migrations rehearsed against representative legacy data.
- [ ] Object Storage backup/retention/version policy defined and tested.
- [ ] Health/readiness checks cover dependencies without restart loops.
- [ ] Queue wait, Job failure, parser failure, OCR duration and cleanup backlog observable.
- [ ] Dashboards, alert ownership and runbooks exist before production.
- [ ] Restore and object reconciliation rehearsed.
- [ ] Image digests and dependency manifests trace to a commit.

### 10.4 Evidence
- [ ] OpenAPI/JSON Schema artifacts versioned and compatibility-checked.
- [ ] CI publishes test reports and coverage.
- [ ] Flaky tests/exclusions have owner and expiry.
- [ ] No test plan marked implemented without CI run links/environment details.
- [ ] Release has owner, approval, rollback criteria and communication plan.

## 11. Implementation Roadmap

### Stage A — Test foundation
1. Add backend test conventions, Testcontainers if approved, migration test profile.
2. Add Python fixture manifest/generator and pytest markers.
3. Add Vitest, React Testing Library, user-event and MSW.
4. Add Playwright as separate E2E project.
5. Add synthetic user/Workspace seed builders and fixture checksums.
6. Establish CI artifacts and coverage baselines.

### Stage B — Contract and persistence
1. Freeze P1.7 OpenAPI and P1.4 JSON Schema artifacts.
2. Implement Flyway migration strategy from P1.9.
3. Add PostgreSQL repository, locking, idempotency and lease tests.
4. Add storage adapter contract tests against local adapter and MinIO.
5. Add Spring↔Python API contract tests.

### Stage C — Processing quality
1. Implement parser fixtures per supported format.
2. Add normalized-output golden tests with reviewed updates.
3. Add OCR ground-truth subset and CER/WER reporting.
4. Add malformed/hostile input and resource-limit tests.
5. Add duplicate delivery, cancellation, retry and worker recovery tests.

### Stage D — Frontend and E2E
1. Add component/hook/page tests for Library, Upload, Detail and Job history.
2. Add MSW error/session scenarios.
3. Add Playwright critical journeys and Workspace isolation tests.
4. Add accessibility smoke checks.
5. Stabilize tests before required branch protection.

### Stage E — Observability and deployment
1. Add JSON logs and correlation propagation across Spring/Python.
2. Add metrics instrumentation and dashboards/alerts.
3. Add frontend Dockerfile/Nginx, private Compose network and MinIO local profile.
4. Add migration and bucket-init steps.
5. Run staging soak, restore, load and rollback rehearsal.
6. Promote immutable image digests after release approval.

## 12. Open Decisions

| Decision | Recommendation | Owner |
|---|---|---|
| Production object-storage vendor | Managed S3-compatible service; MinIO local only | Deployment/security review |
| Testcontainers dependency/version | Add after verifying CI Docker availability | Backend |
| Frontend test stack | Vitest + RTL + MSW; Playwright E2E | Frontend |
| Metrics backend | Provider-neutral instrumentation first | Operations |
| OpenTelemetry | After correlation/logging baseline | Observability |
| OCR ground truth | Vietnamese + English initial subset | Data/evaluation |
| Coverage thresholds | Proposed gates; calibrate baseline | CI |
| Production retention/RPO/RTO | Define by data classification/cost | Operations/security |
| Migration runner | Flyway one-shot stage | P1.9 implementation |
| Python object access | Short-lived exact-object capability or scoped gateway | P1.2/P1.10 |

## 13. Final Recommendation

Prioritize:
1. PostgreSQL migration + storage adapter integration tests.
2. P1.10 permission matrix and cross-Workspace negative tests.
3. Python parser fixture suite and P1.4 schema golden tests.
4. Upload → Job → normalized result → authorized download E2E.
5. Correlation-aware logs and Job/parser/OCR metrics.
6. Private Compose topology with PostgreSQL-backed queue and MinIO local storage.

**P1.11 outcome:** layered test plan, representative fixture catalog, cross-service E2E scenarios, observability contract and secure deployment topology. This remains a design proposal until test suites, fixture binaries, instrumentation, Docker configuration and CI evidence are implemented.
