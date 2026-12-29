# P1.12 — PHASE 1 ARCHITECTURE REVIEW & IMPLEMENTATION READINESS

> **Architecture Review Board decision: APPROVED WITH CONDITIONS — M0 contract freeze**
> **Branch:** \`feature/phase-1-document-management\`
> **Review scope:** P1.1–P1.14, public/internal OpenAPI 3.1 artifacts, Phase 0 architecture baseline P0.1–P0.10, current source observations explicitly carried by those documents.
> **Change scope:** Architecture documentation and OpenAPI contract artifacts only. No runtime source code, database migration, dependency, Docker configuration or runtime test suite is changed.
> **Evidence boundary:** This is a cross-document architecture review based on the checked-in design documents and their recorded focused source inspections. It is not a fresh exhaustive source audit, deployed PostgreSQL catalog inspection, build, security test or runtime validation.

## 1. Executive Decision

### 1.1 Decision

<badge color="warning">APPROVED WITH CONDITIONS</badge>

The second-pass review finds that the Phase 1 documentation now forms a coherent, versioned target contract for Document lifecycle, Job lifecycle/DTO, public and internal API routes, service identities, upload/storage capabilities, result/asset publication, API errors/correlation and parser stages/errors. The M0 documentation contract-freeze gate is **closed**.

Approval is conditional: M1 Foundation may begin, but database migration must not be applied until M1.1 schema/data inventory and rehearsal are complete; public/internal API implementation must add the formal OpenAPI linter and contract tests to CI; and no untrusted multi-tenant upload/download may be exposed before fail-closed service authentication, action-based authorization and storage isolation are implemented and tested. This is documentation/contract approval, not runtime or production certification.

### 1.2 What is approved in principle

- Spring Boot remains the authority for public identity, Workspace membership, Document metadata/lifecycle, versions, authorization and durable Job state.
- PostgreSQL remains the relational source of truth and MVP database-backed Job queue.
- Python executes parsing/OCR/layout/normalization and reports version-scoped results; it does not own business Document or Job state.
- React calls Spring public APIs only.
- Original binaries and derived artifacts live in private object storage; relational rows hold metadata and opaque references.
- DocumentVersion is immutable; every processing execution binds to an exact version.
- At-least-once worker execution, idempotent effects, retry, cancellation, lease fencing and reconciliation are required.
- Reuse existing Workspace, WorkspaceMember, Document and RagIngestJob data; do not create duplicate Workspace/Member/Document/ProcessingJob tables.
- No broker is required for MVP. Do not add Redis/RabbitMQ/Kafka without measured need.
- Keep legacy endpoints as compatibility adapters until consumers are migrated.
- Security is enforced by Spring and resource-derived Workspace authorization; frontend permission state is advisory only.

### 1.3 Review summary

| Dimension | Result | Explanation |
|---|---|---|
| Domain boundaries | **Aligned** | Document/Version/Job ownership and Derived Artifact Manifest registration are frozen across Spring, Python and Object Storage. |
| Data ownership | **Aligned at contract level** | Spring owns relational catalog, Object Storage owns immutable bytes, Python submits a manifest; migration/runtime verification remains in M1. |
| Database design | **Contract frozen; evidence pending** | Additive schema and preserved Job ID are specified; actual deployed schema/data inventory is an M1.1 prerequisite. |
| Service communication | **Aligned at contract level** | Public/internal OpenAPI, canonical routes and Job DTOs pass static structural checks; formal CI lint and runtime contract tests remain. |
| Document/Job lifecycle | **Aligned** | Document lifecycle, Job lifecycle and parser stages are three distinct contracts with explicit legacy mappings. |
| Authentication | **Policy aligned; runtime gap remains** | Directional credentials and fail-closed requirements are frozen; implementation and negative tests are M1.7/M1.8 gates. |
| Authorization | **Policy contract frozen** | Owner overlay, Workspace roles, System Admin boundary and own-Job rules are explicit; policy tests remain an M1 gate. |
| Frontend alignment | **Aligned at contract level** | Public OpenAPI, error envelope, pagination and stage/status vocabulary are now available; React implementation remains M5. |
| Testing/deployment | **Conditionally sound** | Good plan; proposed tools/storage/migration runner are not installed and are not release evidence. |
| Implementation feasibility | **Feasible after blockers** | Incremental implementation can preserve current app; avoid a big-bang rewrite. |

## 2. Review Method and Phase 0 Alignment

### 2.1 Documents reviewed

All requested Phase 1 design files were fetched from the review branch:

1. \`01_DOCUMENT_MANAGEMENT.md\`
2. \`02_FILE_UPLOAD_AND_STORAGE.md\`
3. \`03_PYTHON_DOCUMENT_PROCESSING.md\`
4. \`04_NORMALIZED_DOCUMENT_SCHEMA.md\`
5. \`05_OCR_LAYOUT_ASSET_EXTRACTION.md\`
6. \`06_JOB_PROCESSING_WORKFLOW.md\`
7. \`07_BACKEND_API_AND_SERVICE_INTEGRATION.md\`
8. \`08_FRONTEND_ARCHITECTURE_AND_UX.md\`
9. \`09_PHASE_1_DATABASE_DESIGN.md\`
10. \`10_PHASE_1_SECURITY_AND_PERMISSION.md\`
11. \`11_PHASE_1_TESTING_OBSERVABILITY_DEPLOYMENT.md\`
12. \`12_PHASE_1_ARCHITECTURE_REVIEW.md\` (second-pass reassessment)
13. \`13_API_ERROR_AND_CORRELATION_CONTRACT.md\`
14. \`14_PARSER_STAGE_AND_ERROR_CATALOG.md\`
15. \`docs/openapi/phase-1/public-api.yaml\`
16. \`docs/openapi/phase-1/internal-worker-api.yaml\`

Phase 0 cross-reference set:
- P0.1 codebase audit.
- P0.2 system overview and architecture design.
- P0.3 domain design.
- P0.4 database design.
- P0.5 API contract.
- P0.6 security and permission.
- P0.7 provider abstraction.
- P0.8 job processing.
- P0.9 observability and error handling.
- P0.10 architecture review.

The review also uses source findings explicitly recorded in P0/P1 documents, including current Spring Document/Workspace/WorkspaceMember/RagIngestJob entities, current React document API and routes, Python upload/worker interfaces, current Compose volumes and security filters. It does not claim to have re-read every source file or queried a live database.

### 2.2 Phase 0 decisions that Phase 1 preserves

| Phase 0 decision/finding | Phase 1 alignment | Review |
|---|---|---|
| Spring is business/API/security authority | P1.1/P1.6/P1.7/P1.10 preserve it | Aligned |
| Python is RAG execution/processing service | P1.3/P1.5/P1.6 preserve it | Aligned |
| Existing Workspace/Member model is reused | P1.1/P1.9/P1.10 reuse it | Aligned, Project mapping still open |
| Existing Spring-backed RagIngestJob is the durable queue baseline | P1.6/P1.7/P1.9 evolve it | Aligned in principle; API/field migration not frozen |
| Current source files use separate container volumes/local paths | P1.2/P1.7/P1.9/P1.11 move to private object storage | Correct target; migration is a blocker |
| Atomic Job claim is not proven in current source | P1.6/P1.11 require locking/lease tests | Aligned |
| Existing Workspace helper checks membership existence, not role | P1.1/P1.10 require action-based policy | Aligned; must be implemented before exposure |
| Internal API key can fail open when unset | P1.7/P1.10 require fail-closed service auth | Aligned target; credential direction conflict below |
| JWT access/refresh mechanism exists | P1.10 reuses access JWT | Aligned; refresh rotation/revocation remains outside Phase 1 unless separately approved |
| Project and Workspace equivalence is unresolved | P1.1/P1.7 still use both legacy course/project fields and Workspace | Resolved for MVP: Workspace is tenant; legacy Project/course IDs are metadata/compatibility only pending a verified mapping ADR |
| Error/correlation/metrics conventions are not uniformly implemented | P1.13 defines requestId, jobId/correlationId and traceId semantics; P1.11 remains implementation plan | Contract aligned; runtime propagation/metrics not yet implemented |

### 2.3 Phase 0 inherited blockers remain blockers

Phase 0 was previously rated NOT READY. Phase 1 design improves the target architecture but does not itself remediate runtime gaps. Before production release, implementation must address:
- fail-open/missing internal service credentials and development secret defaults;
- action-based Workspace authorization and complete resource isolation;
- local-path/shared-volume assumptions;
- non-atomic Job claim and missing lease/fencing/heartbeat;
- legacy status mutation and Job lifecycle compatibility;
- Project/Workspace mapping where relevant to affected APIs;
- schema migration from actual deployed PostgreSQL catalog, not only JPA source.

## 3. Cross-Document Consistency Findings

> **Historical baseline:** findings in §§3–8.1 describe the first-pass state before the remediation commits. The normative second-pass disposition is recorded in §8.2; do not use historical recommendation snippets below as current endpoint/field contracts.

Severity:
- **Blocker:** resolve before implementation of the affected contract.
- **High:** resolve before integrating the affected services or enabling production.
- **Medium:** resolve before release or the related enhancement.

### 3.1 Blockers

#### P1-ARB-01 — Document lifecycle and Job lifecycle are mixed in the upload response

**Documents:** P1.1, P1.6, P1.7, P1.8, P1.11.

- P1.6 explicitly defines separate Document and Job state machines.
- P1.1 also distinguishes user-facing Document state from Job execution state.
- P1.7 upload response example sets \`data.document.status = "QUEUED"\`, which is a Job state, not a Document lifecycle state.
- P1.8 already expects Document state and Job state to be displayed separately.

**Required correction:** Define one canonical DocumentStatus enum and one canonical JobStatus enum. Upload response must include both independently, e.g. \`document.status = "UPLOADED"\` and \`job.status = "QUEUED"\`. Document may transition to PROCESSING/READY only through a defined application policy. Do not use QUEUED as a Document status.

**Owner docs:** P1.1, P1.7, P1.8, P1.9.

#### P1-ARB-02 — Internal worker endpoint paths conflict

**Documents:** P1.6, P1.7, P1.11.

Examples currently include:
- P1.6: \`/api/internal/v1/jobs/claim\`, \`/api/internal/v1/jobs/{jobId}/heartbeat\`, etc.
- P1.7: \`/api/internal/v1/worker/jobs/claim\`, \`/api/internal/v1/worker/jobs/{jobId}/heartbeat\`, etc.
- P1.6 sequence diagram also shortens the path to \`/internal/jobs/claim\`.

**Required correction:** Select one canonical base path and publish the exact OpenAPI contract. Recommendation: \`/api/internal/v1/worker/jobs\` because it clearly identifies the worker audience and is already fully specified in P1.7. Update P1.6 diagrams, examples, P1.9 references and P1.11 tests to match.

#### P1-ARB-03 — Job wire contract is not canonical

**Documents:** P1.6, P1.7, P1.8, P1.9, P1.11.

Inconsistencies include:
- Job type \`document.process\` versus \`document.ingest\`.
- Fields \`jobType\` versus \`type\`; \`attemptCount\` versus \`attempt\`; \`availableAt\` versus \`nextAttemptAt\`; \`completedAt\` versus \`finishedAt\`.
- Lease and callback examples do not consistently identify worker identity, attempt number and fencing token.
- P1.6 status response uses a raw Job object; P1.7 uses a success/data/requestId envelope.
- Retry linkage appears as \`replayOfJobId\`, \`parentJobId\` and \`retryOfJobId\`.

**Required correction:** Freeze one Job DTO and one set of enums/field names in P1.7 OpenAPI. Recommended canonical fields:
\`id\`, \`jobType\`, \`jobVersion\`, \`status\`, \`documentId\`, \`documentVersionId\`, \`attemptCount\`, \`maxAttempts\`, \`availableAt\`, \`stage\`, \`progress\`, \`cancelRequested\`, \`replayOfJobId\`, \`createdAt\`, \`startedAt\`, \`updatedAt\`, \`completedAt\`, \`error\`, \`result\`.
Choose one job type identifier (recommend \`document.process\`) and one retry relation (\`replayOfJobId\`). Keep internal lease token out of public DTO.

#### P1-ARB-04 — Public Job and processing endpoint inventory overlaps

**Documents:** P1.6, P1.7, P1.8.

P1.6 proposes a document-scoped processing-jobs endpoint. P1.7 separately proposes:
- \`POST /api/v1/jobs\`;
- \`POST /api/v1/documents/{documentId}/versions/{versionId}/processing\`;
- \`POST /api/v1/documents/{documentId}/versions/{versionId}/reprocess\`;
- \`POST /api/v1/workspaces/{workspaceId}/documents/{documentId}/processing-jobs\`.

The same command is described at multiple paths, with no explicit canonical-versus-alias rule.

**Required correction:** Choose one canonical command route per operation. Recommendation:
- Upload and first processing Job: \`POST /api/v1/workspaces/{workspaceId}/documents\`.
- New version and its processing Job: \`POST /api/v1/documents/{documentId}/versions\`.
- Explicit reprocess of an existing immutable version: \`POST /api/v1/documents/{documentId}/versions/{versionId}/processing-jobs\`.
- Job reads/actions: \`GET /api/v1/jobs/{jobId}\`, \`POST /api/v1/jobs/{jobId}/cancel\`, \`POST /api/v1/jobs/{jobId}/retry\`.
- Workspace history: \`GET /api/v1/workspaces/{workspaceId}/jobs\`.

Remove duplicate command endpoints or mark them as compatibility aliases with identical semantics and tests. Do not create a generic POST /jobs that bypasses resource-scoped authorization.

#### P1-ARB-05 — Service authentication direction and identity are inconsistent

**Documents:** P1.7, P1.10, P1.11; inherited P0.6.

- P1.7 describes \`X-API-Key\` as service-to-service header in both directions.
- P1.10 requires distinct credentials for Spring→Python and Python→Spring.
- P1.10 requires trusted principal/workspace context and fail-closed internal routes.
- Existing code has a fail-open path if the expected Spring RAG API key is empty; Python principal enforcement has a configurable false default.

**Required correction:** Specify two independent service identities/secrets:
1. Spring→Python for any Spring-initiated internal operation.
2. Python→Spring for worker claim/callback operations.

Define key ID/rotation overlap, constant-time comparison, audience/direction, secret injection, startup validation, principal context signing/trust, and production fail-closed behavior. If the same header name is retained, its credential values and validation policy must remain distinct by direction. Network isolation is defense-in-depth, not authentication.

#### P1-ARB-06 — Result/asset persistence and completion transaction need one registration contract

**Documents:** P1.1, P1.4, P1.5, P1.6, P1.7, P1.9.

- P1.4 defines NormalizedDocument schema and asset references.
- P1.5 defines OCR/layout/extracted asset production.
- P1.6 says Python writes artifacts and reports references; Spring verifies references before Job completion.
- P1.9 chooses \`document_assets\` as the catalog, with NORMALIZED_DOCUMENT represented as an asset type, and no separate \`processing_results\` table.
- P1.1 leaves DocumentAsset conditional on P1.2 contract and uses a broader ownership statement.
- P1.7 completion examples use \`normalizedDocument\`, \`assetsManifest\`, \`resultRef\` and \`assetManifestRef\` inconsistently.

**Required correction:** Freeze one result envelope:
- exact \`documentVersionId\`, \`jobId\`, \`attemptCount\`, \`pipelineVersion\`, \`schemaVersion\`;
- one normalized-document asset reference;
- one asset manifest reference;
- bounded summary/warning codes;
- checksum, media type and byte size for each registered object.

Define the sequence: Python writes immutable objects → Python submits manifest → Spring validates scope/version/checksum/size/type and registers \`document_assets\` in a DB transaction → Spring marks Job COMPLETED and Document processing projection ready. If registration fails, Job must not be COMPLETED; reconciliation removes orphan objects. No large artifact body in Job row.

### 3.2 High-priority findings

#### P1-ARB-07 — Job primary key type and retry linkage need API/database alignment

**Documents:** P1.6, P1.7, P1.9.

P1.9 explicitly preserves the existing \`rag_ingest_jobs.id\` string primary key for compatibility. Some API examples use UUID-like values; P1.6/P1.7 treat Job IDs as opaque. This is not inherently incompatible, but the wire schema must not promise UUID if existing IDs are arbitrary strings.

**Required correction:** Define Job ID as opaque string in OpenAPI (max length and allowed charset) unless a migration explicitly converts all existing IDs. Define FK types in \`job_events\`, \`document_assets\`, idempotency records and replay references to match the preserved type.

#### P1-ARB-08 — Database ERD and ownership require explicit referential constraints

**Documents:** P1.1, P1.6, P1.9.

P1.9 proposes:
- \`documents.current_version_id\`;
- \`document_versions(document_id, version_number)\`;
- \`rag_ingest_jobs.document_version_id\`;
- \`job_events.job_id\`;
- \`document_assets.job_id\`;
- \`rag_document_chunks.document_version_id\`;
- \`outbox_events\`.

Some relationships are shown as FK in the ERD but require a staged backfill or type compatibility check. The current source baseline includes missing FKs and mixed ID types.

**Required correction:** Add an FK implementation matrix: existing/new, source type, target type, nullability during backfill, validation query, constraint creation order, ON DELETE behavior and rollback/repair. Enforce that \`current_version_id\` belongs to the same Document (composite FK or equivalent transactionally verified invariant). Preserve legacy chunk/job IDs.

#### P1-ARB-09 — Workspace versus Project/Course mapping remains unresolved

**Documents:** Phase 0 P0.3/P0.4/P0.5/P0.10; P1.1/P1.2/P1.7/P1.9.

Existing APIs/data include courseCode/sessionId and earlier architecture references Project, while Phase 1 uses Workspace as the tenant/security boundary. P1.9 correctly reuses Workspace but does not decide whether Project is a separate aggregate, legacy alias or one-to-one mapping.

**Required correction:** Record an ADR defining canonical ownership and ID mapping. For MVP, all document access and storage/job scope must derive from persisted \`workspace_id\`; courseCode/sessionId remain metadata only unless a validated Project→Workspace mapping is explicitly introduced.

#### P1-ARB-10 — Document Owner overlay needs consistent interpretation

**Documents:** P1.1, P1.10, P1.11.

P1.10 permits creator overlay for some Document operations only while the creator remains an active Workspace member and policy allows it. The matrix gives MEMBER own-Job status/cancel behavior, while general document owner overlay may allow update/delete/process. These can be valid but are not yet a simple, deterministic rule.

**Required correction:** Publish a single policy decision table by principal role × action × resource state. Separate \`job:read\`, \`job:cancel\`, \`job:retry\` and \`document:process\`. Decide whether creator ownership grants retry/cancel only for own Job, or whether Workspace role is always required. Use one policy service and test every matrix cell. Do not treat ownership as membership.

#### P1-ARB-11 — Error envelope and correlation identifiers need canonical casing/semantics

**Documents:** P0.9, P1.7, P1.8, P1.11.

P1.7 chooses public \`success/data/error/requestId\` envelope, but older Spring/Python clients have varying shapes and Python currently uses \`request_id\`. P1.6 examples sometimes omit the envelope. P1.11 logging schema distinguishes request_id and correlation_id.

**Required correction:** Public API uses exactly one envelope and camelCase \`requestId\`; all errors include stable code and correlation/request ID. Internal worker contract also has a documented envelope or explicit no-envelope rule. Distinguish per-request \`requestId\` from cross-service/business \`correlationId\` and trace context. Define binary-response header behavior separately.

#### P1-ARB-12 — Upload acceptance, object staging and database atomicity need a single saga

**Documents:** P1.1, P1.2, P1.6, P1.7, P1.9, P1.11.

P1.2 recommends backend-mediated streaming and object-first persistence; P1.1 describes object store then DB transaction and compensation; P1.6/P1.7 require durable Job intent before 202; P1.9 adds outbox for cleanup. The exact failure matrix and idempotency recovery behavior are not fully centralized.

**Required correction:** Document one upload saga with stages: reserve idempotency → stream to quarantine/staging → detect MIME/size/hash → promote immutable object → DB transaction for Document/Version/Job/event → return 202. Define compensation/reconciliation for failure at every boundary, including ambiguous client timeout. If no broker is used, worker polls Job table directly; do not add a dispatch outbox solely for database polling. Cleanup outbox remains appropriate for external object deletion.

#### P1-ARB-13 — DocumentStatus canonical enum is not frozen

**Documents:** P1.1, P1.6, P1.7, P1.9, P1.11.

P1.1 proposes UPLOADED/PENDING/PROCESSING/PROCESSED/FAILED/ARCHIVED/DELETED and maps legacy NEEDS_OCR to FAILED + OCR_REQUIRED. P0.10/P0.8 and existing source use READY/NEEDS_OCR/DELETED and separate RAG statuses. P1.7 uses QUEUED in a Document example.

**Required correction:** Define exact DocumentStatus values and transitions, including quarantine/rejected/needs-attention policy if required. Decide whether OCR_REQUIRED is a terminal document state or warning on an otherwise successful result. DocumentStatus must never reuse JobStatus values. Publish legacy mapping and API compatibility mapping.

#### P1-ARB-14 — Object-storage capability and asset-write direction is incomplete

**Documents:** P1.2, P1.3, P1.5, P1.7, P1.9, P1.10, P1.11.

The design correctly prevents browser access to object storage and gives Python scoped source access. It does not fully freeze how Python writes derived objects, how Spring validates/registers them, and how the same provider abstraction works in local MinIO versus production S3.

**Required correction:** Define a storage port contract with separate operations:
- Spring source upload/promote/read/download/delete.
- Python exact-version source read capability.
- Python derived-object write capability restricted to a job/version prefix.
- Spring object HEAD/checksum verification and asset registration.
- Spring authorized asset streaming.
Specify capability TTL, allowed methods, content length/type/checksum, key prefix, revocation/expiry and cleanup. Never give worker a broad root bucket credential.

#### P1-ARB-15 — P1.11 deployment topology is a target, not a validated deployable Compose file

**Documents:** P1.2, P1.7, P1.9, P1.11.

P1.11 labels its Compose as a logical sketch and correctly notes that Flyway/migration runner, pinned images, secrets, readiness and Nginx config remain to implement. Production object storage is not selected. This is acceptable for design but must not be mistaken for a working deployment artifact.

**Required correction:** Keep status as design proposal. Before implementation sign-off, create validated local Compose profile and separate production deployment configuration; verify internal network reachability, readiness, MinIO bucket policy, secret injection, backup/restore and migration sequencing.

#### P1-ARB-16 — Existing legacy data migration needs an explicit executable mapping

**Documents:** P1.1, P1.2, P1.6, P1.7, P1.9, P1.11; Phase 0 P0.4.

P1.9 notes that the live PostgreSQL catalog was not inspected and that source paths, missing FKs, duplicate RAG projections and mixed key types exist. P1.11 requires rehearsal but does not provide a row-by-row backfill map.

**Required correction:** Before DDL:
1. Export deployed schema and representative data counts.
2. Inventory duplicates/orphans/nulls/invalid paths and status distribution.
3. Define mapping from legacy Document, RagDocument, RagIngestJob and chunks into version/job lineage.
4. Copy legacy source binaries into private storage and verify checksums before switching reads.
5. Backfill Version 1 and current_version_id.
6. Backfill workspace/version FKs and validate.
7. Deploy compatibility reads/writes; only later remove legacy columns/paths.
8. Define rollback and reconciliation. No destructive migration until verification passes.

### 3.3 Medium findings

#### P1-ARB-17 — Python pipeline stage naming and optional-stage failure semantics need standardization

P1.3/P1.5 define parser/OCR/layout/asset capabilities; P1.6/P1.7 use different stage labels. Define a stable stage code catalog and distinguish required versus optional stage failure. For example, OCR unavailable on a native-text PDF should not fail the whole pipeline; required parsing failure should.

#### P1-ARB-18 — NormalizedDocument schema compatibility and storage format need one artifact contract

P1.4 defines JSON Schema draft 2020-12 and schema versioning. P1.7/P1.9 use object references. Define canonical serialization, media type, compression, checksum algorithm, max artifact size, schema compatibility policy and result retrieval API. JSON Schema validation should be performed by Python before write and by Spring metadata/reference validation before completion; Spring need not parse the entire artifact in the hot path if a trusted validation attestation is defined.

#### P1-ARB-19 — Document list pagination and query contract must match React

P1.7 proposes server pagination/filter/sort; P1.8 notes current client-side filtering and proposes URL query params. Freeze page/cursor semantics, stable sort, filter names, empty query behavior and response metadata. Frontend must not fetch an unbounded Workspace list once server pagination is enabled.

#### P1-ARB-20 — Testing toolchain and coverage values are proposals only

P1.11 proposes Testcontainers, Vitest/RTL/MSW and Playwright; these are not all current dependencies. Coverage thresholds are initial targets, not current coverage. Add tools in dedicated implementation tasks and report measured baseline before enforcing gates. Do not claim tests or fixtures exist until committed and executed.

#### P1-ARB-21 — Projected performance and resource limits require measured baselines

Upload size, worker concurrency, polling intervals, OCR limits, retention and metrics thresholds are proposed. Validate with synthetic representative corpus and load tests. Bound parser CPU/memory/temp disk, PDF pages, archive expansion, OCR concurrency, storage operations and per-Workspace queue admission before production.

#### P1-ARB-22 — Observability implementation status must remain explicit

P0.9/P1.11 define correlation, structured logs and metrics; current source does not prove end-to-end OpenTelemetry or a deployed metrics backend. Implement correlation first, then metrics/collector/traces. Never label observability complete based on diagrams or dependency declarations alone.

## 4. Frontend ↔ Backend ↔ Python Alignment

> The route/API readiness statements below describe the first-pass review. The second-pass contract status is authoritative in §8.2; implementation readiness remains milestone-dependent.

### 4.1 Target responsibility matrix

| Concern | React | Spring Boot | Python |
|---|---|---|---|
| Authentication | Sends access JWT; handles refresh UX | Validates JWT and reloads principal | Never trusts browser JWT as service identity |
| Authorization | Hides/disables unavailable actions | Authoritative action/resource policy | Enforces trusted scope for any tenant-scoped execution/read |
| Document list/detail | Renders paginated DTOs | Reads metadata scoped by Workspace | No business catalog authority |
| Upload | Transfer progress, idempotency key, cancellation | Validates, authorizes, stores source, creates Version + Job | Does not receive browser upload as canonical path |
| Processing | Polls Job and renders stage/status | Owns Job state and public DTO | Claims/executes/reports |
| Result/assets | Requests authorized result/asset endpoints | Validates references and authorizes access | Produces immutable artifacts |
| Download | Opens Spring stream | Authorizes exact Document/Version and streams | No direct browser route |
| Errors | Maps stable codes to UX | Emits canonical envelope and request ID | Emits normalized internal errors; adapter maps to public |
| Correlation | Sends/retains request ID as client hint | Generates/validates and propagates | Propagates trusted context to callbacks |

### 4.2 Frontend routes and API coverage

| Frontend feature/route | Required Spring API | Readiness |
|---|---|---|
| \`/sources\` Library | Paginated Workspace document list, filters, metadata | Defined, query contract needs freeze |
| \`/sources/upload\` | Workspace upload, idempotency, 202 response | Defined, Document/Job status response must be corrected |
| \`/sources/:documentId\` Detail | Document detail, metadata, versions, processing projection | Defined across P1.7; duplicate route inventory to reconcile |
| \`/sources/:documentId/versions/:versionId\` | Exact Version detail, download, assets, processing result | Defined conceptually; asset/result registration contract needs freeze |
| \`/jobs\` | Workspace Job history, cursor/page filters | Defined; Job DTO/enum not frozen |
| \`/jobs/:jobId\` | Job detail/events/cancel/retry | Defined; command routes and retry policy need freeze |

### 4.3 Loading and error alignment

- Transfer states are client-local: SELECTED, VALIDATING, READY, UPLOADING, ACCEPTED, FAILED, CANCELLED.
- Document states are server-owned and distinct from Job states.
- Job states are server-owned: PENDING, QUEUED, RUNNING, RETRYING, COMPLETED, FAILED, CANCELLED.
- 100% byte transfer is not server acceptance; 202 is accepted only after durable object + relational records + Job intent.
- UI must map 401 refresh, 403 forbidden, 404 not-visible, 409 conflict/idempotency, 413 size, 415 media, 422 rejected file, 429 quota, 5xx availability and correlation ID.
- Do not infer permissions from role names in React. Return effective capabilities or handle 403; backend rechecks every command.
- Unknown future status/stage values render a safe neutral fallback.

### 4.4 Required API artifacts

The documentation artifacts are now committed:
1. Public Spring OpenAPI 3.1: `docs/openapi/phase-1/public-api.yaml`.
2. Private worker OpenAPI 3.1: `docs/openapi/phase-1/internal-worker-api.yaml`.
3. P1.4 NormalizedDocument JSON Schema v1.0.0 and examples.
4. P1.13 public/internal error and correlation contract.
5. P1.1/P1.6 Document and Job states plus P1.14 stage/error catalog.

Formal OpenAPI meta-schema lint and Spring/Python/React contract tests remain CI/implementation gates; static checks are summarized in §8.2.

## 5. Architecture Decisions to Freeze (ADR Register)

> The MVP decisions below are frozen at the documentation level by the M0 second pass. Runtime implementation and any future deviation require tests and a versioned ADR update.

| ADR | Decision | Recommended MVP resolution | Blocks |
|---|---|---|---|
| ADR-P1-01 | Document and Job lifecycle | Separate enums; correct P1.7 upload example | API + UI |
| ADR-P1-02 | Canonical Job API/DTO | P1.7 OpenAPI as source; align P1.6/P1.8/P1.11 | Spring/Python/React integration |
| ADR-P1-03 | Worker internal routes | \`/api/internal/v1/worker/jobs/**\` | Worker implementation |
| ADR-P1-04 | Service identities | Distinct Spring→Python and Python→Spring credentials | Internal API exposure |
| ADR-P1-05 | Job/result IDs and result catalog | Preserve string Job ID; \`document_assets\` catalog; no result table | DB/API |
| ADR-P1-06 | Project/Workspace mapping | Workspace is security tenant; course/project identifiers are metadata until mapping ADR | Legacy migration |
| ADR-P1-07 | Document Owner overlay | Explicit matrix for document and job commands | Security implementation |
| ADR-P1-08 | Storage capability model | Spring source write; Python exact source read + scoped derived write; Spring registers refs | Storage integration |
| ADR-P1-09 | Legacy migration | Expand/backfill/verify/contract; live schema export required | Database migration |
| ADR-P1-10 | Error/correlation contract | Public envelope camelCase requestId; separate correlationId | API/client |
| ADR-P1-11 | Upload saga/idempotency | Object staging + DB transaction + compensation/reconciliation | Upload |
| ADR-P1-12 | Parser stage/error catalog | Stable stage/error codes and optional-stage policy | Pipeline |
| ADR-P1-13 | Test/deploy profiles | Local Compose MinIO; production storage and telemetry vendor separate | Deployment |

ADR decisions can be recorded as a concise section in this review or separate ADR files. No ADR may silently contradict the canonical API/schema documents.

## 6. Implementation Feasibility

### 6.1 Complexity

| Workstream | Complexity | Main risk | Recommendation |
|---|---|---|---|
| Contract freeze | Medium | Multiple docs drift | Complete before coding |
| DB evolution/versioning | High | Legacy data, mixed ID types, missing FKs | Additive migration with real DB snapshot |
| Object storage migration | High | Path ownership, large file transfer, orphan cleanup | Adapter + checksum-verified copy |
| Workspace authorization | High | IDOR/cross-tenant leakage | Central policy + negative tests first |
| Job hardening | High | Claim race, stale worker, retry duplication | Atomic claim + fencing before more worker concurrency |
| Python parser/normalized pipeline | High | Format diversity, resource exhaustion, schema drift | Incremental formats and golden fixtures |
| OCR/layout/assets | High | CPU/GPU/cost/quality variability | Native-first; OCR only where needed |
| React document UX | Medium | Existing large Documents component | Incremental extraction/reuse |
| Observability | Medium | Correlation lost across async boundary | Propagate IDs through Job envelope |
| Deployment | Medium–High | Secrets, private networking, storage durability | Local Compose first, production ADR separately |

### 6.2 Dependency graph

~~~mermaid
flowchart TD
  ADR["P1.12 contract/ADR closure"] --> DB["DB migration + legacy backfill"]
  ADR --> AUTH["Authorization + internal service auth"]
  ADR --> STORE["Storage ports + private object storage"]
  DB --> DOC["Document + Version APIs"]
  AUTH --> DOC
  STORE --> DOC
  DOC --> JOB["Job lifecycle + worker contract"]
  JOB --> PY["Python processing pipeline"]
  PY --> RESULT["Normalized result + asset registration"]
  RESULT --> FE["React Library / Detail / Jobs"]
  DOC --> FE
  JOB --> FE
  FE --> E2E["Cross-service E2E + release gates"]
  RESULT --> E2E
  E2E --> DEPLOY["Staging / deployment readiness"]
~~~

### 6.3 Recommended development order

1. Close ADRs and publish canonical contracts.
2. Inspect actual PostgreSQL schema/data; implement additive migration and compatibility strategy.
3. Implement fail-closed internal authentication and Workspace action authorization.
4. Implement storage adapters and immutable source Version handling.
5. Implement Document/Version application services and public APIs.
6. Harden existing RagIngestJob (atomic claim, lease, heartbeat, fencing, retry, cancellation, idempotency).
7. Implement Python worker contract and one parser end-to-end against PDF fixture.
8. Implement normalized result/asset registration and integrity checks.
9. Expand parser formats and OCR/layout incrementally.
10. Implement React Library, Upload, Detail, Version and Job History against OpenAPI.
11. Add observability, E2E, load/recovery tests and deployment profiles.
12. Deprecate legacy endpoints/columns only after compatibility and backfill verification.

## 7. Scope Classification

### 7.1 MVP — required to deliver safe document management

- Canonical API/schema/status/error contracts.
- Reuse current Workspace, membership, Document and RagIngestJob tables; additive DocumentVersion and required references.
- Private object storage adapter; migrate source binaries safely.
- Server-side MIME/signature/size validation and quarantine/staging.
- Action-based Workspace/document/job authorization and internal service auth fail-closed.
- Document upload, metadata, list/detail, immutable versions, authorized download.
- Spring-owned durable Job lifecycle with atomic claim, lease/fencing, heartbeat, bounded retry, cancellation and idempotency.
- Python processing of a minimum agreed format set (recommended PDF and DOCX first) with P1.4 schema validation.
- Version-scoped normalized result and asset manifest registration.
- React Library, Upload, Detail/Version and Job progress/history.
- Unit/slice/integration tests, cross-Workspace negative tests and critical E2E.
- Structured logs, request/correlation propagation and core Job/parser/storage metrics.
- Local Compose with PostgreSQL + MinIO; production storage choice and deployment secrets documented.

### 7.2 Phase 1.1 — quality and breadth after MVP

- Expand parser support to PPTX, XLSX, CSV, TXT, Markdown and HTML according to upload allowlist.
- OCR/layout/figure/table extraction beyond minimum scanned-PDF support.
- Better metadata filters, saved views, bulk operations and richer processing history.
- More comprehensive fixture corpus, OCR ground truth and parser quality dashboards.
- Asset preview/download UX, retention administration and cleanup operations.
- Performance tuning, concurrency quotas, queue fairness and larger load tests.
- Optional SSE only if polling metrics justify it.
- Accessibility and responsive polish beyond critical acceptance checks.

### 7.3 Future enhancement — not MVP blockers

- Presigned browser upload/download where scale requires it.
- Production object storage provider-specific lifecycle/replication.
- Dedicated malware scanning service and advanced content disarm/reconstruction after threat assessment.
- Message broker only after measured PostgreSQL queue bottleneck and outbox/consumer design.
- OpenTelemetry collector/tracing backend and advanced SLO automation.
- GPU OCR worker pool, provider routing and advanced quality arbitration.
- Search/vector index rearchitecture and independent index rebuild orchestration.
- Generic workflow engine, plugin marketplace or agentic document processing.
- Multi-region active-active and advanced disaster recovery.

## 8. Required Document Revisions Before Implementation

> Historical first-pass remediation backlog. The current disposition of every M0 item is recorded in §8.2; do not treat this table as an open blocker list.

| Priority | Document(s) | Required change | Exit evidence |
|---|---|---|---|
| P0 | P1.1 | Freeze DocumentStatus separately from JobStatus; correct owner/lifecycle invariants | Canonical transition table |
| P0 | P1.6 | Replace worker route paths/DTO/status/job type/retry field names with P1.7 canonical contract | No conflicting worker examples |
| P0 | P1.7 | Publish exact OpenAPI; remove duplicate command routes; fix Document.status=QUEUED; standardize Job DTO/envelope/errors | OpenAPI lint + contract tests |
| P0 | P1.9 | Align Job ID type, result/asset FKs, current-version invariant and migration/backfill matrix | ERD + DDL plan + validation queries |
| P0 | P1.10 | Distinct service identities and deterministic permission matrix for owner/member/job actions | Security ADR + policy tests |
| P0 | P1.2/P1.7/P1.9 | Freeze source-read/derived-write storage capability and upload saga | Storage port contract + failure matrix |
| P1 | P1.8 | Align API calls/status/error names to final OpenAPI; preserve legacy adapter mapping | Frontend API mapping table |
| P1 | P1.3/P1.5 | Stable parser stage/error codes and optional-stage failure semantics | Stage/error catalog |
| P1 | P1.11 | Keep deployment sketch clearly non-executable until real Compose/CI exists; add test contract gates | Validated implementation plan |
| P1 | Architecture README | Index P1.12 review and implementation roadmap | Both links present |

No runtime implementation should begin until all P0 rows are closed. Parallel work on test harnesses and synthetic fixture generators may begin after toolchain/contract ownership is agreed, but must not encode unresolved API/status assumptions.

## 8.1 P1.1–P1.10 Contract Remediation Pass — 29/12/2026

> This section is the first-pass remediation record. Its “pending verification” statuses are superseded by the second-pass results in §8.2.

The findings in §3 are the original pre-remediation snapshot; where a finding is addressed below, the revised P1.1–P1.10 documents are normative for the second-pass check.

A focused documentation remediation pass has now been applied to all ten design documents. This is a **document-level correction**, not implementation or runtime verification.

| P0 finding | Remediation applied | Evidence location | Re-review status |
|---|---|---|---|
| P1-ARB-01 — Document vs Job lifecycle | Document lifecycle limited to ACTIVE/ARCHIVED/DELETED; processing readiness is a Job-derived projection; upload example corrected | P1.1, P1.6, P1.7, P1.8, P1.9 | Pending consistency verification |
| P1-ARB-02 — Internal worker route | Canonical route selected as /api/internal/v1/worker/jobs/... and references aligned | P1.6, P1.7, P1.10 | Pending consistency verification |
| P1-ARB-03 — Job DTO/type | Canonical fields jobType, attemptCount, availableAt, replayOfJobId and document.process adopted in the affected contracts | P1.6, P1.7, P1.8, P1.9 | Pending consistency verification; ID type/envelope still require final schema validation |
| P1-ARB-04 — Duplicate processing submission | Initial upload creates the first durable Job; explicit reprocess is version-scoped; generic POST /jobs and duplicate submit path removed from target inventory | P1.1, P1.2, P1.6, P1.7, P1.8, P1.10 | Pending consistency verification |
| P1-ARB-05 — Directional service authentication | Spring→Python and Python→Spring use separate identities/credentials and fail-closed requirements | P1.7, P1.10 | Documentation aligned; implementation remains unverified |
| P1-ARB-06 — Result/Asset ownership | document_assets is the required relational catalog; NORMALIZED_DOCUMENT is an asset type; Spring verifies/registers manifest before Job completion; no MVP processing_results table | P1.1–P1.5, P1.7, P1.9 | Pending consistency verification |

Related high-priority clarifications also applied:
- Workspace is the Phase 1 security tenant. Project/course identifiers remain legacy metadata/compatibility references; no automatic Project = Workspace mapping is assumed.
- Python writes only immutable derived objects through scoped capabilities and submits a manifest. Spring validates the current lease, exact version/workspace lineage and object integrity before catalog registration.
- React consumes Spring's public Document lifecycle and Job-derived processing projection; it never calls worker or Object Storage APIs.

**What this pass does not prove:** OpenAPI files have not yet been generated/linted; database DDL/FK types have not been rehearsed against a deployed schema snapshot; credential enforcement, permission policies, object-store capabilities, worker callbacks, frontend behavior and end-to-end flows have not been implemented or tested. P1.11's test/deployment design was not changed in this pass.

**Historical first-pass disposition:** NEEDS REVISION. This was superseded by the second-pass assessment in §8.2, which closes M0 documentation contracts and grants APPROVED WITH CONDITIONS for M1 Foundation; runtime and migration gates remain mandatory.

## 8.2 Second-pass Architecture Review — 29/12/2026

### 8.2.1 Review scope and evidence

Second-pass review re-fetched P1.1–P1.14, the architecture index, roadmap and both committed OpenAPI files from `feature/phase-1-document-management`. It ran static cross-document checks over lifecycle names, Job DTO fields, worker routes, processing submission routes, permission identifiers, JSON examples, Markdown fences and OpenAPI references.

This pass validates **documentation and contract artifacts only**. It did not inspect a live PostgreSQL catalog, execute migrations, build Spring/Python/React, run security/integration/E2E tests or validate a deployed object store.

### 8.2.2 M0 exit checklist

| M0 task | Second-pass result | Evidence | Disposition |
|---|---|---|---|
| M0.1 — DocumentStatus / JobStatus | Document = ACTIVE/ARCHIVED/DELETED; Job = PENDING/QUEUED/RUNNING/RETRYING/COMPLETED/FAILED/CANCELLED; legacy mappings retained separately | P1.1, P1.6, P1.7, P1.9, P1.14 | **CLOSED — contract** |
| M0.2 — Job DTO/type/ID | `id` opaque string; `jobType=document.process`; `attemptCount`, `availableAt`, `replayOfJobId`, `completedAt`; DB preserves existing varchar(64) Job ID | P1.6, P1.7, P1.9, public/internal OpenAPI | **CLOSED — contract** |
| M0.3 — Endpoint inventory | Initial upload creates first Job; new version upload creates version + processing intent; explicit reprocess is version-scoped; no generic POST /jobs or duplicate processing-jobs route | P1.1, P1.2, P1.6, P1.7, OpenAPI | **CLOSED — contract** |
| M0.4 — OpenAPI artifacts | Public and internal OpenAPI 3.1.0 files committed; JSON-compatible YAML parsing, reference resolution, unique operationId, declared path parameter, response presence and public/internal separation checks passed | `docs/openapi/phase-1/public-api.yaml`; `internal-worker-api.yaml` | **CLOSED — static contract validation; formal CI linter remains a condition** |
| M0.5 — Error/correlation | Canonical success/error envelope; X-Request-ID/requestId; requestId vs jobId/correlationId/traceId; binary/204 response header rules; HTTP mapping and retryability | P1.13; P1.7; P1.8; P1.11 | **CLOSED — contract** |
| M0.6 — Service identities | Separate Spring→Python and Python→Spring identities/headers; fail-closed production requirements, key rotation and trusted-principal boundary | P1.7, P1.10 | **CLOSED — design; runtime enforcement is M1.7/M1.8** |
| M0.7 — Permission matrix | Document Owner overlay requires active Workspace membership; MEMBER defaults read/download/own-Job only, subject to the explicitly separate creator overlay for own Documents; System Admin has no implicit tenant content access; archive/restore/upload/process/job actions have canonical permission names | P1.1, P1.10 | **CLOSED — policy contract** |
| M0.8 — Storage capability/upload saga | Streaming to staging, checksum/type validation, immutable promotion, short DB transaction and idempotency winner/loser handling; scoped source-read and derived-write capabilities; Spring verification and orphan cleanup | P1.2, P1.7, P1.9, P1.14 | **CLOSED — design contract** |
| M0.9 — Project/Workspace | Workspace is tenant boundary; Project/course IDs remain metadata/compatibility only unless a future data-verified ADR maps them | P1.1, P1.7, P1.9, P1.10 | **CLOSED — MVP mapping decision** |
| M0.10 — Result/Asset registration | One Derived Artifact Manifest binds Workspace/Document/Version/Job/attempt/source checksum/pipeline/schema; Spring verifies and registers document_assets before Job COMPLETED; no processing_results table | P1.4, P1.5, P1.7, P1.9, P1.14 | **CLOSED — contract** |
| M0.11 — Parser stages/errors | Canonical stage codes, optional-stage skip policy, warning/error taxonomy, retry hints and Spring-owned retry decision | P1.3, P1.5, P1.6, P1.14 | **CLOSED — catalog** |
| M0.12 — Second-pass review | Cross-document scan and OpenAPI static checks completed; remaining items classified as M1/M6 implementation gates, not unresolved M0 design conflicts | This section | **PASSED** |

### 8.2.3 OpenAPI static validation results

| Check | Public API | Internal Worker API |
|---|---:|---:|
| OpenAPI version | 3.1.0 | 3.1.0 |
| Paths | 21 | 7 |
| Operations | 26 | 7 |
| Component schemas | 22 | 7 |
| Local references resolved | 375 | 72 |
| Operation IDs unique | Pass | Pass |
| Path parameters declared/required | Pass | Pass |
| Every operation has responses | Pass | Pass |
| Public spec excludes internal routes | Pass | N/A |
| Worker security scheme | N/A | `X-Worker-Service-Key` |

The files are JSON-formatted YAML (valid YAML 1.2 subset), so parsing with a JSON parser also verifies their YAML syntax. A dedicated OpenAPI 3.1 meta-schema linter (Redocly/Spectral or equivalent) was **not executed in this environment**. Add that validator and schema/example contract tests to CI before implementing API controllers; do not represent this static check as a full official OpenAPI certification.

### 8.2.4 Cross-document consistency checks

- P1.1–P1.10 now point to the same lifecycle, Job DTO, worker route, processing command, service credential direction, permission vocabulary and artifact publication model.
- The first-pass conflicting route `/api/internal/v1/jobs/**` and duplicate public processing submit route are absent from the normative P1.1–P1.10 contracts.
- Legacy `document.ingest`, `document.reprocess`, `retryOfJobId` and `nextAttemptAt` are absent from normative Phase 1 contracts; legacy aliases remain only where explicitly described as compatibility input.
- Public upload permission is consistently `document:upload`; archive/restore have explicit permission identifiers.
- Job ID remains opaque string to preserve the existing `rag_ingest_jobs.id varchar(64)`.
- All inspected JSON fenced examples in P1.1–P1.11 and P1.13–P1.14 parse; Markdown fence counts are balanced.
- P1.2 and P1.9 upload saga/idempotency behavior is aligned; no dispatch outbox is required for DB polling.
- P1.2/P1.7/P1.14/P1.9 storage capability and Derived Artifact Manifest ownership are aligned.

### 8.2.5 Remaining conditions — not M0 design blockers

| Condition | Owner milestone | Required evidence before exit |
|---|---|---|
| Export actual deployed PostgreSQL schema and representative data inventory; verify FK/ID types and legacy mapping | M1.1–M1.2 | Schema-only export, null/duplicate/orphan/status reports and reviewed row mapping |
| Add formal OpenAPI 3.1 lint and generated/client contract tests to CI | M1/M2 API foundation | CI pass on both specs; Spring/Python/React contract tests |
| Implement fail-closed directional service authentication and Workspace/action policy | M1.6–M1.8 | Missing/wrong secret, stale membership and cross-Workspace negative tests |
| Implement storage ports/capabilities and validate MinIO/S3 adapter behavior | M1.9–M1.12 | Exact-object scope, expiry, checksum, orphan cleanup and cross-container tests |
| Approve operational limits, production storage provider, malware scanner and retention | M1/M6 deployment/security gates | Explicit deployment ADR and measured resource tests |
| Run backend/Python/frontend builds, unit/integration/E2E, migration rehearsal and recovery tests | M2–M6 | CI artifacts and release-gate evidence |

**M0 conclusion:** all architecture contract-freeze tasks are closed at the documentation level. These remaining conditions are intentionally retained as implementation/release gates; they must not be silently marked complete by this review.

## 9. Final Approval Criteria

The Board grants **APPROVED WITH CONDITIONS for M0 contract freeze** because the M0.1–M0.12 documentation exit criteria are closed in §8.2. This authorizes M1 Foundation work only.

M1.1 schema export/data inventory is a hard prerequisite before writing/applying database migrations. Formal OpenAPI 3.1 CI lint and contract tests are required before API implementation is merged. Fail-closed service authentication, Workspace authorization and scoped storage capabilities must be implemented and tested before untrusted multi-tenant upload/download is exposed.

The Board may grant full **APPROVED / implementation release readiness** only after migration, security, integration, recovery and E2E release gates have passed. Documentation approval is not runtime certification.

## 10. Conclusion

Phase 1 has a coherent, versioned M0 contract set and a dependency-aware implementation path. Spring owns business state and authorization, Python executes the processing pipeline, PostgreSQL remains the durable Job authority, private Object Storage owns immutable bytes, and React uses only Spring public APIs.

**Final decision: APPROVED WITH CONDITIONS — M0 contract freeze closed; M1 Foundation may begin.** This is not approval to expose untrusted uploads, deploy to production or skip migration/security/test gates.
