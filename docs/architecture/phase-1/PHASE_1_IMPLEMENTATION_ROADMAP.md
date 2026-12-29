# PHASE 1 IMPLEMENTATION ROADMAP

> **Status:** Proposed execution plan — implementation has not started by creating this document.
> **Branch:** \`feature/phase-1-document-management\`
 > **Architecture gate:** P1.12 decision is APPROVED WITH CONDITIONS for M0 contract freeze. M1 Foundation may begin subject to M1.1 schema/data inventory, formal OpenAPI CI lint and security/storage implementation gates.
> **Planning principle:** Incremental migration, preserve current application behavior, and deliver one vertical slice at a time. No big-bang rewrite.

## 1. Roadmap Overview

### 1.1 Milestones

| Milestone | Name | Outcome | Gate |
|---|---|---|---|
| M0 | Architecture Contract Freeze | ADRs, OpenAPI, state/error catalogs and ownership contracts are consistent | Required before implementation |
| M1 | Foundation: Security, Database & Storage | Safe migrations, Workspace policy, service auth and private object storage | Required before document feature APIs |
| M2 | Document & Version Management | Upload, metadata, list/detail, version history and authorized download | First user-visible vertical slice |
| M3 | Durable Processing Job | Existing RagIngestJob hardened with atomic claim, lease, retry, cancel and history | Required before scaling workers |
| M4 | Python Processing MVP | PDF/DOCX parse → normalized output → asset registration, exact-version lineage | Processing MVP |
| M5 | React Document Experience | Library, upload queue, detail/version, processing history and error states | User workflow complete |
| M6 | Quality, Observability & Release | E2E, security, recovery, load, dashboards, Compose/staging and rollback evidence | Production readiness |

### 1.2 Dependency overview

~~~mermaid
flowchart TD
  M0["M0 Contract Freeze"] --> M1["M1 DB + Security + Storage"]
  M1 --> M2["M2 Document + Version APIs"]
  M2 --> M3["M3 Durable Job Hardening"]
  M3 --> M4["M4 Python Processing MVP"]
  M2 --> M5["M5 React Library / Upload / Detail"]
  M3 --> M5
  M4 --> M5
  M4 --> M6["M6 Quality + Observability + Release"]
  M5 --> M6
~~~

M2 and the non-processing portion of M5 can proceed in parallel after M1 contracts are stable. Processing UI integration must wait for M3/M4 DTOs.

## 2. Global Definition of Done

A task is Done only when all applicable conditions hold:

1. Implementation matches the approved OpenAPI, JSON Schema, database and permission contracts.
2. No new duplicate Workspace, WorkspaceMember, Document or durable ProcessingJob source of truth is introduced.
3. Unit/slice tests cover success, validation, boundary and failure cases.
4. Integration tests cover PostgreSQL constraints/transactions and external storage/service boundaries where applicable.
5. Cross-Workspace negative tests verify both response and absence of side effects.
6. Logs/errors do not disclose credentials, document content, local paths, object keys, signed URLs or stack traces to clients.
7. Migration is additive, repeatable in a disposable test database and preserves legacy rows/IDs.
8. API compatibility and frontend behavior are verified; legacy adapters remain until consumers migrate.
9. Documentation, OpenAPI, examples and architecture index are updated in the same change.
10. CI evidence is attached to the PR; no task is marked Done solely because code compiles locally.
11. Rollback/compensation behavior is documented for data and object-store changes.
12. No unrelated refactor or automatic transition to a later milestone is included.

## 3. M0 — Architecture Contract Freeze

**Goal:** remove P1.12 blockers before implementation.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M0.1 | Decide canonical DocumentStatus and JobStatus; document transitions and legacy mapping | P1.1, P1.6, P0.8 | No Job state appears as Document status; all legacy values map deterministically |
| M0.2 | Freeze Job DTO, job type, ID format, retry linkage, progress/stage/error fields | M0.1, P1.6, P1.7, P1.9 | One canonical schema; string Job IDs remain compatible with existing PK |
| M0.3 | Freeze public and internal endpoint inventory | M0.2, P1.7 | One command route per operation; internal worker path consistent across docs |
| M0.4 | Publish public and internal OpenAPI artifacts | M0.3 | Versioned OpenAPI 3.1 specs parse; references/path params/operationIds/responses validate; formal OAS linter and contract tests are CI gates before API implementation |
| M0.5 | Freeze error envelope and request correlation semantics | P0.9, P1.7, P1.13 | Public camelCase requestId and stable HTTP error codes; requestId/jobId/correlationId/traceId distinguished; parser codes in P1.14 |
| M0.6 | Decide service identities and rotation model | P0.6, P1.10 | Distinct Spring→Python and Python→Spring credentials; fail-closed production behavior specified |
| M0.7 | Freeze permission matrix and Document Owner overlay | P0.6, P1.10 | Every action × role × resource/job state has one result; no implicit ownership-as-membership |
| M0.8 | Freeze storage capability contract and upload saga | P1.2, P1.7, P1.9 | Source write/read, derived write, registration, compensation and cleanup sequence specified |
| M0.9 | Decide Project/Workspace mapping for legacy identifiers | P0.3–P0.5, P1.1, P1.9 | Workspace is explicit security tenant; legacy project/course IDs have documented mapping or metadata-only status |
| M0.10 | Freeze normalized result and asset registration envelope | P1.4, P1.5, P1.6, P1.9 | Exact version/job/schema/pipeline/checksum and asset manifest contract |
| M0.11 | Publish parser stage/error catalog and optional-stage failure policy | P1.3, P1.5, P1.6, P1.14 | Stable codes; OCR optional/required semantics explicit; Spring owns retry decision |
| M0.12 | Update P1.1–P1.14, OpenAPI index and architecture README; run second-pass review | M0.1–M0.11 | No M0 P0 contract conflict remains; P1.12 records Board decision and implementation conditions |

**M0 completion record — 29/12/2026:** M0.1–M0.12 are closed at the documentation/contract level. P1.1–P1.10 were remediated; P1.13 freezes the API error/correlation contract; P1.14 freezes parser stages/errors and the Derived Artifact Manifest; public/internal OpenAPI 3.1 artifacts are committed and passed static structural validation. P1.12 second-pass decision is **APPROVED WITH CONDITIONS** for M1 Foundation. The formal OpenAPI meta-schema linter and contract tests must be added to CI before API implementation is merged. No runtime code, migration or deployment change is included in this M0 closure.

**M0 Exit Gate — PASSED:** P1.12 records APPROVED WITH CONDITIONS for M0 contract freeze. M1 Foundation may begin. Hard conditions: M1.1 schema/data inventory before any DDL; formal OpenAPI lint/contract tests before API controller merges; fail-closed service auth, Workspace authorization and scoped storage tests before exposing untrusted multi-tenant upload/download. M0 closure does not authorize production rollout.

## 4. M1 — Foundation: Database, Security & Storage

**Goal:** establish safe infrastructure boundaries without breaking existing users/data.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M1.1 | Export deployed PostgreSQL schema-only snapshot and representative data inventory | M0, database access approval | Schema, indexes, constraints, row counts, null/duplicate/orphan reports reviewed; no destructive action |
| M1.2 | Produce legacy data mapping for documents, rag_documents, rag_ingest_jobs, chunks and attachments | M1.1, M0.1/M0.2 | Every legacy row has mapped/preserved identity or explicit exception report |
| M1.3 | Introduce versioned migration runner (recommended Flyway) and baseline existing schema | M1.1 | Migration history established without recreating or dropping existing tables; Hibernate production DDL auto-update disabled only after migration parity |
| M1.4 | Add additive schema for document_versions and required metadata/constraints | M1.2, M1.3 | Existing IDs/rows preserved; constraints validated after backfill; current-version invariant enforced |
| M1.5 | Extend rag_ingest_jobs and related references; add job_events only as approved | M0.2, M1.3 | Existing string IDs preserved; FK types match; no duplicate processing_jobs table |
| M1.6 | Implement Workspace/document/job permission policy service | M0.7 | Matrix tests pass; resource Workspace is derived from DB relation |
| M1.7 | Harden Spring↔Python service authentication | M0.6 | Missing/blank/wrong credential rejected; production startup fails closed; rotation overlap tested |
| M1.8 | Enforce Python trusted principal/workspace scope | M1.7 | Tenant-scoped request without valid principal/scope denied; browser headers cannot forge identity |
| M1.9 | Implement FileStoragePort and local S3-compatible adapter (MinIO) | M0.8 | Put/get/head/delete/stream contract tests pass; bucket private; keys opaque |
| M1.10 | Implement derived-object scoped write/read and asset registration ports | M0.8, M1.9, M0.10 | Worker can access only exact source/version and its output prefix; Spring verifies checksum/type/size |
| M1.11 | Implement legacy object copy/backfill tool with dry-run and checksum verification | M1.1, M1.4, M1.9 | Dry-run report, resumability, idempotency, old object retained until verified |
| M1.12 | Implement cleanup intent and orphan reconciliation | M1.9–M1.11 | Failed upload/delete leaves recoverable intent; referenced objects are never purged |

**M1 Exit Gate:** Migration rehearsal against representative legacy data succeeds; authorization and internal auth tests pass; object storage integration works without shared local-path assumptions.

## 5. M2 — Document & Version Management

**Goal:** deliver safe Document operations independently of parser breadth.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M2.1 | Refactor upload application service around storage/idempotency/transaction ports | M1.4, M1.6, M1.9 | One upload saga; duplicate key does not create duplicate Document/Version |
| M2.2 | Implement server-side file validation/quarantine | M1.9, M0.8 | Extension + detected MIME/signature + size + filename/path checks; invalid file never becomes accepted |
| M2.3 | Implement Document creation and immutable Version 1 | M2.1, M2.2 | Version metadata/checksum matches stored bytes; Workspace/creator server-assigned |
| M2.4 | Implement paginated Workspace Document list/search/filter/sort | M1.6, M0.4 | Stable pagination and allowlisted sort; deleted/unauthorized rows excluded |
| M2.5 | Implement Document detail and allowlisted metadata update | M2.3, M0.4 | No client-controlled status/storage path/owner/workspace; optimistic concurrency works |
| M2.6 | Implement new immutable Version upload | M2.3 | Unique version sequence under concurrency; previous version remains downloadable |
| M2.7 | Implement authorized original/version download and safe preview | M1.6, M1.9, M2.6 | Authorization before storage read; safe Content-Disposition/nosniff; exact version bytes |
| M2.8 | Implement archive/restore/soft delete | M1.4, M1.12 | Logical delete hides from normal access; retention cleanup is asynchronous |
| M2.9 | Add compatibility adapters for legacy /api/documents routes | M2.3–M2.8 | Existing frontend/clients continue working during migration; adapter maps old DTO/status |
| M2.10 | Add backend unit/repository/controller/integration/security tests | M2.1–M2.9 | PostgreSQL-backed tests and cross-Workspace no-side-effect assertions pass |

**M2 Exit Gate:** A user can upload, list, view metadata, create a new version and download the exact version securely; existing legacy data remains accessible.

## 6. M3 — Durable Processing Job

**Goal:** harden the existing Spring-backed Job system before increasing worker throughput.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M3.1 | Refactor RagIngestJob transitions into one application service | M1.5, M0.1/M0.2 | Only approved commands change status; terminal state cannot be overwritten |
| M3.2 | Implement atomic claim using PostgreSQL locking/CAS | M3.1 | Concurrent claim test proves one active lease per attempt |
| M3.3 | Add lease token, worker identity, expiry and heartbeat | M3.2, M1.7 | Current token required for progress/result; stale worker rejected |
| M3.4 | Add persisted availableAt retry schedule and error classification | M3.1 | Bounded attempts/backoff; permanent failures not retried; no immediate hot loop |
| M3.5 | Add idempotent Job submission and replayOfJobId | M0.2, M1.5 | Same key/fingerprint returns original Job; mismatch returns 409; retry creates linked new Job |
| M3.6 | Implement cooperative cancellation and graceful release | M3.3 | Queued cancel immediate; running cancel acknowledged at safe checkpoint |
| M3.7 | Add job_events lifecycle history and retention policy | M1.5, M3.1 | State changes auditable; progress ticks bounded/throttled |
| M3.8 | Implement public Job detail/history/cancel/retry APIs | M0.4, M1.6, M3.1–M3.7 | OpenAPI contract tests pass; Workspace authorization on every resource |
| M3.9 | Implement internal worker claim/heartbeat/progress/complete/fail APIs | M0.3, M0.6, M3.2–M3.7 | Service auth + lease fencing + stable errors; no public ingress |
| M3.10 | Implement reconciliation for stale jobs and orphan references | M1.12, M3.3–M3.9 | Crash/restart recovery test passes; no duplicate visible result |
| M3.11 | Add Spring↔Python contract tests | M3.9 | Request/response and error compatibility checked from shared schemas |

**M3 Exit Gate:** Job claim, retry, cancellation, stale-worker fencing, idempotency and restart recovery are proven against PostgreSQL integration tests.

## 7. M4 — Python Processing MVP

**Goal:** complete one end-to-end processing path using the agreed normalized contract.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M4.1 | Implement worker adapter for canonical internal Job contract | M3.9 | Worker claims exact Job and reports using current lease |
| M4.2 | Implement exact-version source retrieval | M1.10, M4.1 | Worker cannot choose arbitrary Workspace/object key; checksum verified before parse |
| M4.3 | Implement PDF native parser adapter | M0.10/M0.11, M4.2 | Text-native PDF fixture maps to P1.4 schema with stable page provenance |
| M4.4 | Implement DOCX parser adapter | M4.3, P1.3 | Headings/paragraphs/tables/images preserve order/provenance |
| M4.5 | Implement NormalizedDocument validation and immutable artifact writer | M0.10, M4.3/M4.4, M1.10 | JSON Schema validates; canonical serialization/checksum stored |
| M4.6 | Implement asset manifest and scoped derived-object writer | M1.10, M4.5 | Every asset reference resolves and is scoped to version/job |
| M4.7 | Implement Spring result registration and Job completion verification | M3.9, M4.5/M4.6 | Spring validates references and registers catalog rows before COMPLETED |
| M4.8 | Implement chunk lineage for documentVersionId | M4.5, M1.4 | Every chunk/citation references exact source version/block range |
| M4.9 | Add parser/pipeline/schema/storage failure tests | M4.3–M4.8 | Corrupt, empty, encrypted, timeout and storage-failure fixtures fail safely |
| M4.10 | Add one PDF and one DOCX full-stack E2E | M2, M3, M4.1–M4.8 | Upload → Job → result/assets → authorized preview/download succeeds |

**M4 Exit Gate:** PDF and DOCX complete end-to-end with immutable version lineage, verified result/asset references and recoverable failures.

## 8. M5 — React Document Experience

**Goal:** deliver the new workflow by extending the existing frontend.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M5.1 | Add API modules/types by convention from OpenAPI | M0.4, M2/M3 contracts | All methods/paths/envelopes match Spring contract |
| M5.2 | Refactor Library into incremental feature modules | M2.4 | Existing shell/route guard preserved; pagination/filter/sort URL state works |
| M5.3 | Implement Upload Queue with per-file progress and idempotency | M2.1–M2.3, M3.5 | Progress is separate from Job state; cancel one file independently |
| M5.4 | Implement Document Detail and metadata editor | M2.5 | Loading/empty/error/conflict states; server permissions remain authoritative |
| M5.5 | Implement Version History and exact-version navigation | M2.6/M2.7 | Historical route never displays current-version content by mistake |
| M5.6 | Reuse existing PDF/Office preview components | M2.7, M4.7 | Lazy viewers; safe fallback; authorized assets only |
| M5.7 | Implement Job progress/history/detail/retry/cancel UI | M3.8, M4.7 | Canonical statuses/stages; terminal polling stops; no timer per row |
| M5.8 | Implement API/session/error handling and accessibility | M0.5, M5.1–M5.7 | 401 refresh, 403, 404, 409, 413, 415, 422, 429 and 5xx tested |
| M5.9 | Add Vitest/RTL/MSW component/hook/page tests | M0 toolchain decision | Critical user interactions and error states pass |
| M5.10 | Remove old document UI behavior only after compatibility verification | M5.2–M5.9 | No regression to chat/source/preview flows |

**M5 Exit Gate:** Users can complete upload, browse, inspect versions, view processing state, retry/cancel eligible jobs and download content through Spring APIs.

## 9. M6 — Quality, Observability & Release

**Goal:** verify the full system under failure, concurrency and deployment conditions.

| Task | Work | Dependencies | Acceptance Criteria |
|---|---|---|---|
| M6.1 | Add canonical synthetic fixture corpus and manifest | M0.10/M0.11 | PDF/DOCX fixtures have provenance, checksums and expected outputs |
| M6.2 | Add cross-Workspace E2E/security matrix | M1.6, M3, M4, M5 | Denied access has no DB/storage side effects or data leak |
| M6.3 | Add Playwright critical journeys | M2–M5 | Upload PDF/DOCX, multi-file, success/failure/retry/download/unauthorized pass |
| M6.4 | Add correlation-aware structured logs | M0.5, M3 | Request/correlation IDs persist across worker execution and callbacks |
| M6.5 | Add Job/parser/OCR/storage metrics | M6.4, M4 | Queue wait, execution, failure, retry, parser/OCR latency and cleanup backlog visible |
| M6.6 | Add dashboard/alerts/runbooks | M6.5 | Alert owner, threshold, response and escalation documented |
| M6.7 | Add local Compose profile for React/Spring/Python/PostgreSQL/MinIO | M1.9, M3, M5 | Services start healthy; private routes/storage not publicly exposed |
| M6.8 | Add CI build/test/contract/integration pipeline | M0.4, M3–M6 | Required checks run and publish reports; secrets are not exposed |
| M6.9 | Run migration, backup/restore and object reconciliation rehearsal | M1.1–M1.12, M6.7 | Data/object checksums and FK integrity pass; rollback/recovery documented |
| M6.10 | Run load, parser resource-limit and worker-crash tests | M4, M6.5 | Limits prevent unbounded CPU/memory/disk; recovery meets agreed SLO |
| M6.11 | Stage progressive release and smoke test | M6.1–M6.10 | Health, upload, processing, download, security and telemetry gates pass |
| M6.12 | Approve production rollout and legacy deprecation plan | M6.11 | Named owner, rollback trigger, support/runbook and data-retention approval |

**M6 Exit Gate:** Release Board has reproducible CI evidence, migration/restore evidence, security isolation evidence, operational dashboards and an approved rollback plan.

## 10. Workstream Ownership and Parallelism

Suggested ownership by technical responsibility (assign people separately):

| Workstream | Primary responsibility | Can run in parallel after |
|---|---|---|
| Architecture/API | Contracts, ADRs, OpenAPI, schema | None; M0 starts first |
| Database | PostgreSQL migration, backfill, constraints | M0 + schema ADRs |
| Security | Workspace policy, service auth, tests | M0 permission/auth ADRs |
| Storage | Storage adapter, MinIO, capability scope | M0 storage ADR |
| Backend Document | Document/Version APIs | M1 database/security/storage gates |
| Backend Job | Job state machine, claim/lease/retry | M1 DB + M0 Job contract |
| Python | Worker/parser/schema/assets | M3 worker contract + storage capability |
| Frontend | Library/upload shell and components | API contracts; processing UI waits M3 |
| QA/Platform | CI, fixtures, E2E, telemetry, Compose | Test toolchain and contracts |

Parallelism rule: do not let Spring, Python and React teams independently invent DTOs. All three consume the same versioned OpenAPI/schema artifacts.

## 11. Risk Register

| Risk | Impact | Mitigation / exit |
|---|---|---|
| Live schema differs from source docs | Migration failure/data loss | Export schema and dry-run before DDL |
| Legacy storage paths inaccessible to worker | Processing failures | Copy/verify to object storage before switching |
| Permission helper still used for writes | Cross-Workspace/role escalation | Central policy and negative tests before public API |
| Job contract drift | Runtime integration failure | Shared OpenAPI and generated/contract tests |
| Duplicate/late worker callbacks | Incorrect status/result | Atomic claim, lease fencing, idempotent writes |
| OCR resource consumption | Cost/latency/outage | Limits, native-first, bounded concurrency |
| Existing Documents component regression | Frontend breakage | Incremental extraction and compatibility tests |
| Object/DB partial failure | Orphan files or dangling references | Saga, cleanup intent, reconciliation |
| Secrets leaked to browser/logs | Credential compromise | Secret scanning, redaction, no VITE secrets |
| Unmeasured performance assumptions | Queue/upload bottleneck | Baseline and load test before scaling |

## 12. MVP Acceptance Checklist

- [ ] M0 P0 blockers closed and contracts versioned.
- [ ] Existing Workspace/Member/Document/RagIngestJob identities preserved.
- [ ] PostgreSQL migration rehearsed against representative legacy data.
- [ ] Original files moved/referenced through private storage with checksum verification.
- [ ] Upload and new Version are idempotent and immutable.
- [ ] Document and Job state machines are distinct.
- [ ] Backend authorization checks all Document/Version/Asset/Job resources.
- [ ] Internal Spring/Python authentication fails closed.
- [ ] Job claim is atomic; lease fencing/heartbeat/retry/cancel work.
- [ ] Python parses agreed MVP formats and validates P1.4 schema.
- [ ] Result and asset references are verified before Job completion.
- [ ] React Library/Upload/Detail/Version/Job history work against canonical API.
- [ ] Cross-Workspace negative tests pass with no side effects.
- [ ] Critical E2E and CI checks pass.
- [ ] Structured logs/correlation and core metrics are available.
- [ ] Local Compose is validated; production storage/secrets/deployment are approved separately.
- [ ] Backup, restore, cleanup and rollback are rehearsed.

## 13. Explicit Non-Goals

This roadmap does not authorize:
- an immediate full backend/frontend rewrite;
- a second Job queue or new Workspace/Document catalog;
- direct React→Python or React→Object Storage calls;
- message broker adoption without evidence;
- generic plugin/workflow/agent framework;
- production deployment using development secrets or public storage;
- destructive schema cleanup before legacy migration verification.

**Roadmap outcome:** a dependency-aware, testable implementation sequence. Start with M0 only. M1–M6 begin when their predecessor exit gates are met; completion of this roadmap document does not imply any milestone has been implemented.
