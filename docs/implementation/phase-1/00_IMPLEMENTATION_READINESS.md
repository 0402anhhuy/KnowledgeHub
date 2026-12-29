# P1.0 — IMPLEMENTATION READINESS & SOURCE ANALYSIS

> **Repository:** `0402anhhuy/KnowledgeHub`  
> **Baseline:** `main` at `09f337f87220c61685ba936467a74d11ed9f0c3f`  
> **Implementation branch:** `feature/phase-1-implementation`  
> **Review date:** 2026-12-29  
> **Task scope:** Discovery, source analysis and implementation planning only. No source implementation, dependency change, migration or runtime configuration change was made by this task.  
> **Review method:** GitHub repository tree and file-content inspection. This is a remote source review, not a local clone/build or live-environment inspection.

---

## 1. Executive Summary

### 1.1 Verdict

**READY WITH ISSUES**

The repository has a usable implementation baseline for incremental Phase 1 work:

- Spring Boot already owns user/workspace/document records and exposes legacy document APIs.
- A Spring-persisted ingest-job catalog is already used by the Python worker.
- Python already has a working family of file loaders, ingestion, chunking, embedding, retrieval and worker components.
- React already has a substantial Sources/Documents experience, upload progress and document previews.
- Phase 1 architecture documents and OpenAPI contracts are present in `main`.

However, the existing implementation is **not yet compliant with the Phase 1 target contract**. The largest gaps are document versioning, storage abstraction, atomic job ownership/leases, normalized-document output, action-based authorization, service-auth fail-closed behavior, and migration safety.

This verdict means implementation can proceed incrementally on the feature branch. It does **not** mean production readiness, multi-tenant security readiness or permission to run database DDL.

### 1.2 Immediate blockers and gates

| Priority | Finding | Required action | Blocks |
|---|---|---|---|
| Critical | `application.properties` contains literal credential-like fallback values for database/mail/JWT configuration. | Treat them as potentially exposed: rotate any value that was ever valid, remove committed fallbacks, move secrets to managed environment/secret storage, and review repository history/CI logs. Values are intentionally not reproduced here. | Safe deployment and credential handling |
| Critical | Spring's `RagServiceApiKeyFilter` accepts internal RAG calls when the configured expected API key is blank; `SecurityConfig` permits internal RAG/job route families at the authorization layer. | Make service authentication fail closed and add negative tests for missing, blank and incorrect credentials. | Exposing worker/job endpoints |
| Critical | `RagWorkspaceAccess.requireReadAccess` checks owner or membership existence, not the member's role/action. Upload/update/delete paths currently reuse this read-access check. | Implement the frozen action-based permission policy and cross-workspace negative tests. | Untrusted multi-tenant document operations |
| Critical | No deployed PostgreSQL schema-only export or representative data inventory is available in the repository review. | Complete M1.1 using the actual target database before designing/applying DDL; map legacy rows and rehearse additive migrations. | Any database migration |
| High | No FileStoragePort/object-storage adapter or scoped worker object capability exists in runtime code. Existing storage uses local filesystem paths and separate service volumes. | Implement storage port and private object storage path; prove exact-version read and derived-write scope. | Safe multi-replica processing and M2 upload/download |
| High | Existing Job claim is not demonstrably atomic and has no lease token/heartbeat/fencing. | Harden Job state transitions, atomic claim, lease, retries, cancellation and stale-worker protection. | Reliable multi-worker processing |
| High | Frontend has no automated test files or test script in its package manifest. | Establish component/hook/API test tooling and CI checks before expanding the UI. | Frontend regression confidence |
| High | No CI workflow files were found under `.github/workflows/`; no formal OpenAPI linter/contract-test pipeline was found. | Add OAS lint and generated/shared-contract tests before API controller changes are merged. | Contract-safe API implementation |

---

## 2. Repository Discovery

### 2.1 Repository root and top-level layout

The Git tree contains 499 tracked blobs and is not truncated. The relevant repository structure is:

```text
KnowledgeHub/
├── backend/                 # Spring Boot REST API and relational catalog
├── frontend/                # React + Vite application
├── rag-service/             # FastAPI processing, retrieval and ingest worker
├── mcp-server/              # Node.js MCP server
├── docs/
│   ├── architecture/
│   │   ├── Phase 0 documents
│   │   └── phase-1/          # Phase 1 design and implementation roadmap
│   └── openapi/phase-1/      # Public and internal OpenAPI contracts
├── docker-compose.yml
├── .env.example
└── README.md                # Explicitly labelled legacy application snapshot
```

The root README explicitly says it is a legacy RAG Chatbox snapshot and directs readers to the architecture documentation for the wider KnowledgeHub repository. Use the architecture index and Phase 1 contracts as the target design reference; treat legacy API descriptions as compatibility context.

### 2.2 Backend structure

- Root package: `backend/src/main/java/com/knowledgehub`.
- Main areas: `controller`, `controller/academyhub`, `config`, `dto/request`, `dto/response`, `entity`, `repository`, `security`, `rag`, `service/interfaces`, `service/impl`, `mapper`, `common`.
- Existing document model: `entity/Document.java`, `DocumentStatus.java`, `DocumentRepository.java`.
- Existing processing catalog: `RagDocument`, `RagDocumentChunk`, `RagIngestJob`, `RagIngestJobStatus` and corresponding repositories/services.
- Existing document controller: `controller/academyhub/AcademyDocumentController.java`.
- Existing application service: `service/impl/DocumentServiceImpl.java`.
- Existing workspace check: `rag/RagWorkspaceAccess.java`.
- Existing RAG adapter: `rag/RagServiceClient.java`.

The codebase is a conventional layered Spring application, not yet the proposed dedicated Document/Version/Job bounded-context package layout. The implementation should extract ports and application services incrementally instead of performing a package-wide rewrite.

### 2.3 Frontend structure

- `frontend/src/api`: shared HTTP client and APIs, including `documents.js`.
- `frontend/src/app`: application shell and providers.
- `frontend/src/features/auth`: login/register.
- `frontend/src/features/chatbox/documents`: `Documents.jsx`, CSS, preview components and helpers.
- `frontend/src/context`: chat streaming, theme and toast contexts.
- `frontend/src/hooks`: reusable async-data and focus-trap hooks.
- `frontend/src/components/ui`: modal, empty state, spinner, boundaries and shared UI.

The existing Documents feature is substantial and should be extended/refactored, not replaced with a parallel document library.

### 2.4 Python service structure

- `rag-service/app/api/v1` and `api/v2`: versioned FastAPI routes.
- `app/core`: backend client, request context, errors, logging, metrics, middleware, principal, security, rate limit and upload policy.
- `app/rag`: loaders, parsing helpers, ingestion service/worker, chunking, embedding, retrieval and vector stores.
- `app/schemas`: currently shared/common response schemas; no Phase 1 NormalizedDocument schema package was found in the tree.
- `config/settings.py`: Pydantic settings.
- `tests/`: unit and service tests.

### 2.5 MCP server

Node.js MCP server is separate under `mcp-server/src`, with server, tools, connectors, API and HTTP entry points. It is an extension/integration surface, not a prerequisite for the Phase 1 document upload and processing critical path.

### 2.6 Database, Docker and storage

- Relational database: PostgreSQL; root Compose currently defines PostgreSQL 16, Spring Boot and RAG Service.
- Spring JPA configuration uses Hibernate schema auto-update by default in the checked-in properties.
- No Flyway/Liquibase migration tree or migration dependency was found.
- No MinIO/S3-compatible object-storage service is defined in root Compose.
- Spring and Python use separate local/container data paths/volumes; there is no safe shared-path contract for independently scaled services.
- Frontend runs separately through Vite according to the root Compose comments; it is not a service in the root Compose file.
- No Prometheus/Grafana/OTel Collector service is defined in root Compose.

### 2.7 Existing tests and CI

| Area | Test files found | Notes |
|---|---:|---|
| Spring backend | 8 | Focused tests for provider, JWT, cipher, workspace access, usage and project services; no document upload/version/job lifecycle integration suite found. |
| Python RAG Service | 28 | Existing tests cover agent, retriever, ingestion, providers, principal, metrics, skills and vector stores. |
| MCP server | 2 | Connector and tool tests. |
| React frontend | 0 | No frontend test/spec files found in the tracked tree; package scripts do not include a test command. |

No `.github/workflows/` files were found in the repository tree. This review did not inspect external CI providers or execute any test suite.

---

## 3. Architecture Documentation Review

### 3.1 Phase 0 documents reviewed

- `docs/architecture/00_CODEBASE_AUDIT.md`
- `01_SYSTEM_OVERVIEW.md`
- `02_ARCHITECTURE_DESIGN.md`
- `03_DOMAIN_DESIGN.md`
- `04_DATABASE_DESIGN.md`
- `05_API_CONTRACT.md`
- `07_PROVIDER_ABSTRACTION.md`
- `08_JOB_PROCESSING.md`
- `09_SECURITY_AND_PERMISSION.md`
- `10_OBSERVABILITY_AND_ERROR_HANDLING.md`
- `11_PHASE_0_ARCHITECTURE_REVIEW.md`
- `docs/architecture/README.md`

There is no Phase 0 document numbered 06 in the current architecture index/tree.

### 3.2 Phase 1 documents reviewed

All Phase 1 design and contract artifacts were read from the current `main` baseline:

- `01_DOCUMENT_MANAGEMENT.md`
- `02_FILE_UPLOAD_AND_STORAGE.md`
- `03_PYTHON_DOCUMENT_PROCESSING.md`
- `04_NORMALIZED_DOCUMENT_SCHEMA.md`
- `05_OCR_LAYOUT_ASSET_EXTRACTION.md`
- `06_JOB_PROCESSING_WORKFLOW.md`
- `07_BACKEND_API_AND_SERVICE_INTEGRATION.md`
- `08_FRONTEND_ARCHITECTURE_AND_UX.md`
- `09_PHASE_1_DATABASE_DESIGN.md`
- `10_PHASE_1_SECURITY_AND_PERMISSION.md`
- `11_PHASE_1_TESTING_OBSERVABILITY_DEPLOYMENT.md`
- `12_PHASE_1_ARCHITECTURE_REVIEW.md`
- `13_API_ERROR_AND_CORRELATION_CONTRACT.md`
- `14_PARSER_STAGE_AND_ERROR_CATALOG.md`
- `PHASE_1_IMPLEMENTATION_ROADMAP.md`
- `docs/openapi/phase-1/public-api.yaml`
- `docs/openapi/phase-1/internal-worker-api.yaml`

### 3.3 Cross-document interpretation

P1.12 records **APPROVED WITH CONDITIONS** for the M0 documentation/contract freeze. It explicitly does not certify runtime security, migrations, tests, deployment or production readiness.

P0.10's earlier **NOT READY** result refers to the runtime/foundation evidence and unresolved inherited issues. P1.12 does not silently erase those issues: it permits M1 Foundation to begin under explicit gates. This distinction is consistent and must be retained in implementation reports.

The most important contracts to preserve:

1. Spring remains the authority for public identity, Workspace membership, Document metadata/lifecycle/version and durable Job state.
2. Python executes processing and reports results; it must not become a second owner of Document or Job state.
3. Object Storage owns immutable original/derived bytes; PostgreSQL stores metadata and opaque references.
4. Browser calls Spring only; it must not call Python worker APIs or Object Storage directly.
5. Document lifecycle, Job lifecycle and parser stage are separate vocabularies.
6. Every processing result/chunk/asset is tied to an exact immutable DocumentVersion.
7. Existing Workspace, WorkspaceMember, Document and RagIngestJob data must be reused; do not create duplicate catalogs.
8. Migrations must be additive and rehearsed against actual legacy data.
9. OpenAPI 3.1 contracts are normative targets, not proof that those routes exist in runtime code.

---

## 4. Existing Implementation Analysis

### 4.1 Document Management

**Classification: PARTIALLY IMPLEMENTED + NEEDS REFACTORING**

Evidence:
- `Document` has UUID identity, filename/type/size, local `storagePath`, Workspace relation, status, chunk count and creation time.
- `AcademyDocumentController` exposes upload, URL import, create, list, detail, download, preview, ingest-status, patch and delete under legacy `/api/documents`.
- `DocumentServiceImpl` persists a document and calls the RAG service during the upload request.
- `DocumentUpdateRequest` accepts fields such as `storagePath`, status and chunk count; `DocumentResponse` includes `storagePath`.
- Delete calls the RAG service, deletes the local file and physically deletes the database row.

Missing/required:
- Immutable `DocumentVersion`, current-version pointer, version history and exact-version processing.
- Archive/restore/soft-delete lifecycle and retention cleanup.
- Server-owned metadata allowlist and optimistic concurrency.
- Paginated/searchable Workspace document query contract.
- Upload saga with idempotency and durable acceptance independent of Python availability.
- Compatibility adapter from legacy endpoints/DTOs to the new public API.

### 4.2 File Storage

**Classification: PARTIALLY IMPLEMENTED + NEEDS REFACTORING**

Evidence:
- Spring writes uploads to a configured local directory.
- Python v1/v2 upload routes also write source files to their configured upload directory.
- Python jobs carry a local `sourcePath`; worker reads from that path.
- Separate Compose volumes exist for Spring storage and RAG data.

Missing/required:
- `FileStoragePort` and local/S3-compatible adapters.
- Private object storage configuration and deployment service.
- Opaque immutable object keys; no absolute path in public DTO or worker contract.
- Scoped, short-lived exact-version source-read and job/version/attempt-derived-write capabilities.
- Checksum/size/media verification, orphan reconciliation and cleanup intent.
- Migration/backfill of existing local files with dry-run and checksum verification.

### 4.3 Python Parser

**Classification: PARTIALLY IMPLEMENTED**

Evidence:
- `loaders.py` includes format-specific extraction for PDF, DOCX, XLSX, PPTX, images and audio, plus text/Markdown/CSV/JSON paths.
- OCR uses a lazily loaded RapidOCR engine; audio transcription uses optional faster-whisper configuration.
- Existing ingest worker parses, chunks, embeds and updates backend job/document state.
- Current pipeline is oriented around extracted text/Markdown and retrieval chunks.

Missing/required:
- Parser protocol/registry/factory with typed parse results and capability negotiation.
- Canonical processing-stage and error-code mapping from P1.14.
- NormalizedDocument output and schema validation.
- Source-location/provenance preservation for each block.
- Exact-version source retrieval instead of worker-selected local path.
- Stage-level warnings, retry classification, parser version/config fingerprint and safe resource limits.

### 4.4 NormalizedDocument

**Classification: NOT IMPLEMENTED (design only)**

Evidence:
- P1.4 defines a detailed NormalizedDocument envelope, typed blocks, source locations, assets and JSON Schema Draft 2020-12 definitions.
- The checked-in Python schema package currently exposes shared/common response models; no matching runtime NormalizedDocument schema/validator was found in the repository tree.
- Current loaders flatten many document types into strings/pages, which cannot recover layout or provenance already discarded.

Required:
- Versioned schema definitions in the Python service.
- Pydantic/domain models or a JSON Schema validator aligned to the normative contract.
- Parser adapters that preserve page/slide/sheet/section and block lineage.
- Validation of block types, parent-child references, ordering, geometry and asset references.
- Contract fixtures for PDF/DOCX/XLSX and compatibility policy for schema versions.

### 4.5 OCR, Layout and Assets

**Classification: PARTIALLY IMPLEMENTED for OCR; NOT IMPLEMENTED for the full target capability**

Evidence:
- RapidOCR is integrated for image OCR and the existing parser path can use OCR-related dependencies.
- PDF/image extraction does not amount to a complete layout/asset pipeline.
- No complete layout model, derived asset manifest, asset catalog registration or quality-evaluation pipeline was found.

Required:
- OCR provider abstraction and capability registry.
- Native-text-first and OCR-when-needed strategy with explicit quality checks.
- Layout detection/reading order and typed table/figure/image extraction.
- Private immutable derived artifact storage and manifest.
- Spring-side manifest verification and `document_assets` registration before Job completion.
- Representative ground-truth corpus and CER/WER/layout/table metrics before setting quality thresholds as release evidence.

### 4.6 Job Processing

**Classification: PARTIALLY IMPLEMENTED + NEEDS REFACTORING**

Evidence:
- `RagIngestJob` is persisted in Spring and Python `DurableIngestQueue` delegates to the Spring backend.
- Existing statuses are legacy `QUEUED/RUNNING/SUCCEEDED/FAILED/DELETED`.
- Python worker polls, claims, updates progress, succeeds/fails and recovers stale jobs.
- Spring's current `reserveNext()` selects the oldest queued row and updates it in a transaction; the inspected repository method does not show an atomic row-lock/CAS claim.
- Job controller exposes create/get/list/update/reserve/recover under `/api/rag/ingest/jobs`.
- Current model has attempts/maxAttempts/progress/timestamps but no lease token, lease expiry, worker identity, heartbeat, persisted retry schedule or replay linkage.

Required:
- Canonical P1.6 lifecycle and P1.14 stage/error mapping with explicit legacy adapters.
- Atomic claim (PostgreSQL row locking or conditional update), lease token/fencing and heartbeat.
- Persisted `availableAt`, bounded backoff/jitter and retry classification.
- Idempotency key + request fingerprint and replay linkage.
- Cooperative cancellation, event history and restart/stale-job reconciliation.
- Public Job API with Workspace authorization and private worker APIs with service authentication.
- Manifest verification/asset registration before a Job is marked COMPLETED.

### 4.7 Frontend

**Classification: PARTIALLY IMPLEMENTED + NEEDS REFACTORING**

Evidence:
- Existing Sources feature includes upload/drag-drop, per-file byte progress, ingest polling, search/filter/sort, preview, download, delete, favorites and bulk operations.
- Existing API client uses Spring endpoints and has a shared request layer.
- PDF, DOCX, XLSX and PPTX preview components already exist.
- The feature is concentrated in a large `Documents.jsx` component.
- Current UI stage vocabulary is legacy and differs from canonical Job status/stage contract.

Required:
- Refactor existing Sources feature incrementally into hooks/components; preserve preview stack.
- Add version-aware document detail and version history.
- Add Job list/detail/history, cancel/retry and canonical stage/error display.
- Align upload acceptance with Spring 202  response and idempotency semantics.
- Add URL-backed pagination/filter/sort and accessible states.
- Add frontend test runner, component/hook/API tests and CI checks.

### 4.8 Security

**Classification: PARTIALLY IMPLEMENTED + NEEDS REFACTORING; BLOCKED for untrusted multi-tenant exposure**

Existing foundations:
- Spring Security is stateless; JWT access/refresh tokens use HS256 and BCrypt is configured.
- JWT filter verifies the token and reloads the active user from the database.
- Workspace and WorkspaceMember records include owner/member roles.
- Python API routes use an API-key dependency; internal provider resolution uses a separate internal token.
- Provider credentials have an encryption abstraction.

Observed gaps:
- Spring `RagServiceApiKeyFilter` continues without rejecting the request when the expected key is empty.
- `SecurityConfig` permits internal RAG and ingest route families at the HTTP authorization matcher; the service filter must therefore be correctly configured and fail closed.
- `RagWorkspaceAccess.requireReadAccess` checks owner or membership existence, but does not evaluate the member role or requested action.
- Document upload currently calls the read-access helper; update/delete/download similarly depend on the same broad helper.
- Python `require_principal` defaults to false; a request without forwarded principal/workspace scope can resolve to an unrestricted principal.
- Refresh tokens are stateless: a new pair is issued on refresh, but no persisted refresh-session/family/revocation/replay state was found in the inspected implementation.
- OTP and verified-email state are in in-memory maps and are not replica-safe.
- CredentialCipher has a built-in development-key fallback; legacy unprefixed credential values are returned as plaintext for compatibility.
- Checked-in application configuration contains literal credential-like defaults (see Critical finding above).

Required:
- Action-based authorization: read/upload/update/archive/restore/delete/download/process/manage, with Workspace role and Document Owner overlay.
- Resource Workspace must be derived from persisted Document/Job relation, never trusted from a caller-supplied ID alone.
- Fail-closed service authentication in both directions and startup validation of production secrets.
- Require trusted Python principal and workspace scope for tenant-scoped operations.
- Scoped object capabilities and no browser access to internal APIs.
- Negative tests for missing/invalid credentials, wrong role, cross-Workspace access, stale worker and unauthorized asset/download access.
- Rotate and remove any real committed secrets; handle legacy encrypted/plaintext credentials through an explicit migration plan.

---

## 5. Implementation Mapping

| Module | Existing State | Required Changes | Dependencies |
|---|---|---|---|
| Document Management | PARTIAL; legacy entity/controller/service work | Version aggregate, lifecycle, metadata allowlist, pagination, upload saga, legacy adapters | M1 schema inventory, authorization, storage |
| File Storage | PARTIAL; local filesystem paths | Storage port, local/S3-compatible adapter, immutable keys, scoped capabilities, backfill/cleanup | M1.1 schema/data inventory, object storage, service auth |
| Python Parser | PARTIAL; format loaders and ingest pipeline | Parser registry, typed parse result, stage/error mapping, exact-version source access | Job worker contract, storage capability |
| NormalizedDocument | NOT IMPLEMENTED; design/schema examples only | Runtime models, validator, provenance, schema versioning and fixtures | P1.4 schema, parser adapters, asset storage |
| OCR & Assets | PARTIAL OCR; layout/asset pipeline missing | OCR/layout ports, reading order, extraction, quality evaluation, manifest and asset registration | Parser, normalized schema, object storage, M1.10 |
| Job Processing | PARTIAL; Spring-backed legacy queue | Atomic claim, lease/fencing, heartbeat, retry schedule, idempotency, cancellation, history and worker APIs | Schema migration, service auth, contract tests |
| Frontend | PARTIAL; existing Sources feature | Refactor, version UI, Job history/detail, canonical states/errors, tests | Public API/OpenAPI, document/job services |
| Security | PARTIAL; JWT/RBAC foundations, significant gaps | Role/action policy, fail-closed service auth, trusted principal, resource scoping, secret remediation | M1.6–M1.8, storage capabilities |
| Database/Migrations | PARTIAL JPA entities; no migration runner found | Actual schema export, legacy mapping, additive baseline and migrations | Database access and approval |
| Observability/Deployment | PARTIAL logs/metrics and Compose | Request/job correlation, trace propagation, metrics, object storage, health/readiness and release CI | Service contracts, deployment topology |

---

## 6. Environment Readiness

### 6.1 Versions and package managers declared by repository

| Component | Repository declaration | Local installed version |
|---|---|---|
| Java | Java 21 in Maven properties; Spring Boot 3.4.5 | **Not verified** |
| Maven | Maven project via `backend/pom.xml`; no Maven wrapper found in tree | **Not verified** |
| Node.js | MCP package requires Node >=20 | **Not verified** |
| Frontend | React 19.2.8, Vite 8.2; npm lockfile present | **Not verified** |
| MCP server | Node ESM, npm lockfile, `node --test` script | **Not verified** |
| Python | RAG `pyproject.toml` requires >=3.11 and <3.14; Docker image uses Python 3.12 | **Not verified** |
| Python packages | `pyproject.toml` and `requirements.txt`; pytest/ruff/mypy declared for development | **Not installed/verified in this remote review** |
| PostgreSQL | PostgreSQL 16 image in Compose; Spring JDBC URL configured through environment | **Connection not tested** |
| Object Storage | Local filesystem only in current Compose; no MinIO/S3 service or adapter found | **Not configured in Compose** |
| Docker | Compose file is present | **Docker/Compose availability not verified** |

### 6.2 Configuration observations

- `.env.example` lists environment-variable names for PostgreSQL, JWT, service credentials, provider credentials, mail and CORS.
- Actual environment values, local `.env`, database connectivity, installed runtimes, package installation and Docker daemon status cannot be inspected through the GitHub source connector.
- No secret values are included in this report.
- Backend `spring.jpa.hibernate.ddl-auto` defaults to `update` in the checked-in configuration. Production migration rollout must be controlled explicitly after baseline verification.
- Root Compose has PostgreSQL, Spring and Python services; it does not provision object storage or the frontend.

**Environment result:** source-level requirements are known, but local developer-machine readiness remains unverified. Before running tests locally, record Java/Maven, Node/npm, Python/pip, Docker/Compose versions and confirm PostgreSQL is reachable using a non-destructive connection check.

---

## 7. Git Safety

### 7.1 Remote repository state

| Item | Result |
|---|---|
| Base branch | `main` |
| Implementation branch | `feature/phase-1-implementation` |
| Main commit at review | `09f337f87220c61685ba936467a74d11ed9f0c3f` |
| Branch comparison | `main...feature/phase-1-implementation` = identical at review start |
| Ahead / behind | 0 / 0 |
| Latest commit message | Merge pull request #2 — Feature/phase 1 document management |
| Latest commit date | 2026-12-29 09:42:42 UTC |

### 7.2 Working-tree limitation

This review used GitHub's remote repository APIs. It did not create a local filesystem clone and cannot inspect a developer machine's current checkout, staged files, untracked files or uncommitted working-tree changes.

Therefore:
- Remote branch baseline is confirmed clean relative to `main` at the time of comparison.
- Local working-tree cleanliness is **unknown**, not assumed clean.
- Do not run destructive reset/clean commands.
- Before local work, run `git status --short --branch`, verify the current branch, and preserve/stash/commit any unrelated local changes before switching branches.
- Continue implementation only on `feature/phase-1-implementation`; do not commit implementation work directly to `main`.

---

## 8. Implementation Plan

The order below follows `PHASE_1_IMPLEMENTATION_ROADMAP.md` and the actual code dependencies. Do not attempt a big-bang rewrite.

### M1 — Foundation: database, security and storage

| Step | Modules/files likely affected | Work | Exit criteria |
|---|---|---|---|
| M1.1 | Database operations/runbook; `backend/src/main/resources/application.properties` | Obtain schema-only export and representative data inventory from the actual target PostgreSQL database. | Tables, indexes, constraints, row counts, null/duplicate/orphan reports reviewed. No DDL executed in P1.0. |
| M1.2 | `Document`, `RagDocument`, `RagDocumentChunk`, `RagIngestJob`, related repositories | Map legacy records and ID relationships; identify missing/orphan rows and filesystem objects. | Every legacy row has a preserved mapping or explicit exception. |
| M1.3–M1.5 | `backend/pom.xml`, migration resources, JPA entities/repositories | Add migration runner only after schema baseline; additive DocumentVersion/Asset/Job fields and constraints. | Migration rehearsal succeeds on representative copy; existing IDs/rows preserved. |
| M1.6 | `RagWorkspaceAccess`, Workspace repositories, new policy/application services | Implement action-based Workspace/document/job permission policy. | Permission matrix tests and cross-Workspace no-side-effect tests pass. |
| M1.7–M1.8 | `SecurityConfig`, `RagServiceApiKeyFilter`, `InternalTokenVerifier`, Python `core/security.py`, `core/principal.py`, settings | Fail-closed directional service authentication and trusted principal/scope enforcement. | Missing/blank/wrong credential and missing principal tests reject requests; production startup fails closed. |
| M1.9–M1.12 | New storage package/ports, Compose, Python backend client and storage adapters | Private object storage, immutable object keys, scoped capabilities, legacy copy/backfill and cleanup. | Put/get/head/stream tests, checksum verification, scope isolation, resumable dry-run backfill and orphan reconciliation. |

**M1 gate:** Do not apply any DDL until M1.1 and M1.2 evidence is reviewed. Do not expose untrusted multi-tenant upload/download until authorization, service auth and storage scope tests pass.

### M2 — Document and Version Management

Likely modules:
- Backend: `entity/Document.java`, new `DocumentVersion`/asset entities, `DocumentServiceImpl`, `AcademyDocumentController`, repositories, DTOs, new application services and storage ports.
- Frontend: `api/documents.js`, existing `features/chatbox/documents`, new detail/version components and route integration.

Acceptance:
- Upload creates one Document + immutable Version 1 + durable Job intent.
- Idempotent retry cannot create duplicate records.
- List/detail/metadata update are Workspace-scoped and paginated.
- New upload creates a new immutable version; prior version remains retrievable.
- Download/preview authorizes before storage access and returns exact version bytes.
- Archive/restore/soft-delete do not prematurely delete binary data.
- Legacy routes continue to work through compatibility adapters during migration.

### M3 — Durable Processing Job

Likely modules:
- Backend: `RagIngestJob`, `RagIngestJobStatus`, `RagIngestJobRepository`, `RagIngestJobServiceImpl`, `RagIngestJobController`, `RagServiceClient`.
- Python: `app/rag/ingest_service.py`, `ingest_worker.py`, `app/core/backend_client.py`, internal API adapters.
- Contracts: public/internal OpenAPI, P1.13 and P1.14.

Acceptance:
- Atomic claim guarantees one active lease per attempt.
- Heartbeat and lease fencing reject stale workers.
- Retry uses persisted schedule/backoff and bounded attempts.
- Terminal states cannot be overwritten by late callbacks.
- Cancellation is cooperative and auditable.
- Idempotency/replay and Job event history work.
- Spring verifies result manifest/assets before marking Job COMPLETED.

### M4 — Python Processing MVP

Likely modules:
- `rag-service/app/rag/loaders.py`, `doc_parsing.py`, `ingestion.py`, `ingest_worker.py`.
- New parser registry/interfaces, normalized schema models/validators, artifact writer and manifest adapter.
- `rag-service/tests` with PDF/DOCX fixtures.

Acceptance:
- PDF and DOCX process exact immutable versions.
- NormalizedDocument validates against P1.4 schema.
- Blocks preserve source locations and version lineage.
- Derived assets are private, immutable and registered by Spring.
- Corrupt/empty/unsupported/encrypted inputs and transient failures produce canonical error codes and safe retry behavior.

### M5 — React Document Experience

Likely modules:
- `frontend/src/api/documents.js` and new job/version APIs.
- `frontend/src/features/chatbox/documents/Documents.jsx` and existing preview components.
- New document detail/version/job pages or route-level components; shared hooks and URL query state.

Acceptance:
- Existing Sources workflows remain functional.
- Upload transfer progress is distinct from processing progress.
- Document detail/version history and Job history/detail work.
- Cancel/retry actions reflect server permissions and canonical states.
- Loading/empty/error/confirmation/accessibility states are tested.
- Frontend unit/component/API tests run in CI.

### M6 — Quality, observability and release

Acceptance:
- Backend, Python, MCP and frontend test suites pass in CI.
- OpenAPI 3.1 lint and contract tests run before API merge.
- Migration rehearsal and rollback/forward recovery are documented.
- Cross-Workspace and stale-worker security tests pass.
- Request/job correlation is visible across Spring → Python → callback.
- Health/readiness, metrics and structured logs are verified.
- No production release until all security, data migration, storage and quality gates are evidenced.

---

## 9. Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Existing schema differs from JPA assumptions or deployed database | Data loss, failed migration, invalid FK/type assumptions | M1.1 schema-only export + data inventory before DDL; rehearse on a copy. |
| Local storage paths differ between Spring and Python containers | Worker cannot read source; multi-replica failures | M1.9 object-storage port and exact-version capability. |
| Current Job claim races under concurrency | Duplicate processing and state corruption | Atomic DB claim + lease/fencing + concurrency tests. |
| Legacy status values differ from canonical contracts | Incorrect UI state or invalid transitions | Explicit mapping adapter; do not rename persisted values in-place. |
| Membership-only authorization grants write paths to read-only members | Cross-role privilege escalation | Action-based authorization and negative role tests. |
| Missing internal API key silently bypasses filter | Untrusted job/document mutation | Fail-closed service auth and startup validation. |
| Hard-coded credential-like fallbacks have been committed | Credential exposure and unauthorized access if values were live | Rotate, remove from source, review history and CI logs, use managed secrets. |
| Large Documents.jsx is changed in one pass | UI regressions and hard-to-review diff | Extract components/hooks incrementally and add tests before each refactor. |
| OCR/layout quality is assumed without a ground-truth corpus | Incorrect normalized output and citations | Build representative fixtures and evaluate per language/document class. |
| OpenAPI contract and runtime endpoints drift | FE/BE integration failures | Lint specs and run contract tests in CI before controller merge. |

---

## 10. P1.0 Acceptance Checklist

- [x] Repository root and main service directories identified from the complete Git tree.
- [x] Backend, frontend, Python and MCP source structures identified.
- [x] Phase 0 architecture documents reviewed.
- [x] Phase 1 design documents, roadmap and OpenAPI contracts reviewed.
- [x] Existing document, storage, parser, OCR, job, frontend and security implementations inspected.
- [x] Existing tests and test-tool declarations inventoried.
- [x] Existing API surface and authentication approach inspected.
- [x] Source-level environment requirements/configuration reviewed without reproducing secrets.
- [x] Remote branch/base commit comparison checked.
- [x] Implementation mapping, milestones, dependencies, risks and acceptance criteria recorded.
- [ ] Local Java/Maven/Node/Python/Docker versions verified — unavailable through remote source review.
- [ ] Actual PostgreSQL schema/data export reviewed — required M1.1 prerequisite.
- [ ] Local working-tree status verified — unavailable through remote source review.
- [ ] Runtime builds/tests/security checks executed — intentionally out of scope for P1.0.

---

## 11. Final Conclusion

**READY WITH ISSUES**

Phase 1 implementation can begin on `feature/phase-1-implementation` as a controlled, incremental engineering effort. The first implementation work should prioritize M1 Foundation, but it must respect the following hard gates:

1. Obtain and review the real PostgreSQL schema-only export and data inventory before any DDL.
2. Rotate/remove committed credential-like fallbacks and ensure production secrets are injected securely.
3. Implement fail-closed service authentication and role/action-based Workspace authorization before enabling worker or multi-tenant document operations.
4. Establish private object storage and scoped worker access before removing any local-path assumption.
5. Add formal OpenAPI lint/contract tests and automated frontend tests before integrating the new public API/UI.

No source code, dependency, database migration, Docker configuration or runtime test suite was changed by P1.0. The only intended repository change for this task is this readiness report.
