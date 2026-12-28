# P0.10 — Phase 0 Architecture Review & Foundation Readiness

> **Review result: NOT READY**
>
> Repository reviewed: `0402anhhuy/KnowledgeHub`, branch `main`.
> Review date: 2026-12-29.
> Scope: architecture documents requested for Phase 0, selected implementation evidence, and readiness for Phase 1 — Document Intelligence & Parsing Foundation.
>
> **Evidence convention**
> - **VERIFIED**: directly confirmed in the inspected repository file/source.
> - **DOCUMENTED TARGET**: a design decision or recommendation, not proof of implementation.
> - **GAP**: missing, contradictory, ambiguous, or not verifiable from the inspected evidence.
> - **CONDITION**: must be resolved before the related Phase 1 work is treated as foundation-complete.
>
> This is a repository/document review, not a penetration test, production deployment test, load test, or exhaustive audit of every source file.

---

## 1. Executive Summary

### 1.1 Board decision

**NOT READY — do not declare Phase 0 accepted and do not treat Phase 1 foundation contracts as frozen yet.**

The repository contains useful design work for API contracts, provider abstraction, job processing, security, and observability. The current architecture has a credible high-level separation:

- Spring Boot owns identity, workspace authorization, document/catalog metadata, job records, and provider credential governance.
- Python FastAPI owns parsing and RAG execution: chunking, embedding, retrieval, reranking, and generation.
- React is a client of the Spring public API.
- Node MCP is an optional integration/transport surface, not the owner of core domain data.

However, the review found several blockers to a defensible Phase 1 start:

1. **P0.1–P0.4 documents are present at the requested paths.** The first review incorrectly treated transient fetch failures as missing files. The second pass confirms all four files exist; the remaining issue is their internal consistency, task numbering, and alignment with README/source.
2. **The canonical Document Domain and normalized document boundary are not frozen.** The design distributes ownership across Spring's `Document` catalog, a RAG-side document catalog, parser output, chunks, and vector records, without one versioned integration schema governing the handoff.
3. **Storage ownership is not safe for independent workers yet.** The compose file mounts different named volumes into Spring and RAG Service. The job contract persists `sourcePath`; the worker reads that path locally. A durable database row does not make a local filesystem path available to another container or replica.
4. **The current job reservation is not proven atomic.** The service selects the oldest QUEUED row and saves it RUNNING in a transaction, but the inspected repository query has no pessimistic lock or compare-and-set update. A transaction alone does not prevent two workers from selecting the same row under ordinary READ COMMITTED isolation.
5. **Job and document lifecycle vocabularies are inconsistent across design and implementation.** The current source uses `queued/running/succeeded/failed/deleted` for jobs and `queued/processing/ready/failed/needs_ocr/deleted` for RAG documents; the target job design and API contract propose different status sets and casing.
6. **Workspace authorization is not complete enough to certify tenant isolation.** The current helper checks owner or membership-row existence, not the member's role. The security document itself identifies this limitation. End-to-end enforcement for jobs, assets, chunks, retrieval results, and all document operations remains to be demonstrated.
7. **Security P0 items remain release blockers.** The security review identifies development secret fallbacks and fail-open internal authentication conditions. These must be closed before any untrusted multi-tenant deployment.
8. **Observability is mostly a target architecture.** Python has partial request correlation and in-process metrics; cross-service W3C tracing, Spring instrumentation, durable job telemetry, dashboards, and alerts are not confirmed as implemented.

The current implementation is a useful starting point, but the system is not yet supported by a single, consistent set of domain, storage, job, authorization, and service-boundary contracts.

### 1.2 What is already strong

- The API contract explicitly separates observed endpoints from target endpoints and preserves legacy routes during migration.
- The provider design correctly separates provider selection/configuration from authorization and calls out embedding-space compatibility.
- The job design adopts the realistic at-least-once execution model and identifies shared durable input storage, idempotency, and recovery as necessary.
- The security design explicitly treats workspace IDs as selectors rather than proof of access, and calls for resource-derived authorization.
- The observability design avoids high-cardinality metric labels and prohibits logging raw documents, prompts, credentials, and provider payloads.

These are good design foundations. They do not cancel the blockers above.

### 1.3 Review boundary

Second-pass verification on branch `main` fetched all of the following successfully: `00_CODEBASE_AUDIT.md`, `01_SYSTEM_OVERVIEW.md`, `02_ARCHITECTURE_DESIGN.md`, `03_DOMAIN_DESIGN.md`, `04_DATABASE_DESIGN.md`, `05_API_CONTRACT.md`, `07_PROVIDER_ABSTRACTION.md`, `08_JOB_PROCESSING.md`, `09_SECURITY_AND_PERMISSION.md`, `10_OBSERVABILITY_AND_ERROR_HANDLING.md`, and this review file. The first-pass 404 observations for P0.1–P0.4 were incorrect and are withdrawn. A complete Git clone could not be performed in the execution environment because GitHub DNS/network access was unavailable; this review used the GitHub file-fetch interface for the listed paths.

---

## 2. Documentation Consistency Matrix

| Document | Availability on `main` at requested path | Review status | Main finding |
|---|---|---|---|
| 00_CODEBASE_AUDIT.md | Available | Reviewed | Strong source inventory, but root README is an older RAG Chatbox snapshot and does not describe the expanded repo state. |
| 01_SYSTEM_OVERVIEW.md | Available | Reviewed | Good C4 overview; upload storage ownership is explicitly unresolved and some flows need alignment with P0.4/P0.8. |
| 02_ARCHITECTURE_DESIGN.md | Available | Reviewed | Useful component and sequence diagrams; duplicate P0.2 task label and ambiguous Core↔Extension dependency direction. |
| 03_DOMAIN_DESIGN.md | Available | Reviewed | Broad domain map; backend dependency diagram contains a cycle despite text claiming no cycles. |
| 04_DATABASE_DESIGN.md | Available | Reviewed | Good existing/proposed/future separation; storage/job queue ownership wording and legacy FK gaps need reconciliation with domain/source. |
| 05_API_CONTRACT.md | Available | Reviewed | Strong observed/target separation, but document/job status and upload/storage contracts need reconciliation. |
| 07_PROVIDER_ABSTRACTION.md | Available | Reviewed | Good provider-port direction; current implementation is only partially abstracted and the normalized document boundary is not defined here. |
| 08_JOB_PROCESSING.md | Available | Reviewed | Good at-least-once/recovery model; shared storage, atomic claim, and generic job contract remain unresolved. |
| 09_SECURITY_AND_PERMISSION.md | Available | Reviewed | Correct security target; current role enforcement and service fail-closed behavior are not sufficient to certify isolation. |
| 10_OBSERVABILITY_AND_ERROR_HANDLING.md | Available | Reviewed | Good target conventions; cross-service tracing, Spring metrics, and operational deployment are not implemented/verified. |

### 2.1 Naming and document identity

There is a numbering inconsistency between file sequence and task identity:

- `09_SECURITY_AND_PERMISSION.md` is titled **P0.6**.
- `10_OBSERVABILITY_AND_ERROR_HANDLING.md` is titled **P0.9**.
- `05_API_CONTRACT.md`, `07_PROVIDER_ABSTRACTION.md`, and `08_JOB_PROCESSING.md` use matching P0.x labels.

This may be intentional, but the distinction between **document index** and **task ID** is not stated consistently. Add metadata such as `Document: 09`, `Task: P0.6`, `Status`, `Last reviewed commit`, and `Supersedes` to every architecture document.

### 2.2 Cross-document consistency findings

| Area | Current agreement | Conflict / missing decision | Severity |
|---|---|---|---|
| Service ownership | Spring owns business identity/catalog/authorization; Python owns RAG execution. | P0.1–P0.4 unavailable, so domain and database ownership cannot be confirmed against this split. | High |
| Workspace vs project | API contract warns not to equate Academy projects with workspaces without domain proof. | Provider configuration and existing routes still use `projectId` in places while security/API target uses `workspaceId`. | High |
| Document lifecycle | Spring document catalog and RAG document status are distinct concepts. | No canonical mapping table defines transitions and terminal/error semantics across both records. | Critical |
| Job lifecycle | Durable Spring job table with Python worker is the intended pattern. | Current wire states differ from target states; retry wait, cancellation, lease, and version are not implemented as a generic contract. | Critical |
| Storage | Job design requires immutable durable source references. | Compose uses separate Spring and RAG volumes; `sourcePath` is persisted and consumed by the worker. | Critical |
| API versioning | Public API target is `/api/v1`; legacy `/api/**` remains. | Existing source inventory and internal service APIs have multiple prefixes and legacy contracts; migration map is not yet executable. | Medium |
| Provider ownership | Spring authorizes and resolves credentials; Python executes adapters. | Provider credentials and selected model are separate from embedding/vector index compatibility, but no complete versioned index metadata contract is frozen. | High |
| Error handling | Shared taxonomy and envelope are proposed. | Existing Spring/Python/client behavior is not yet shown to conform to one contract. | Medium |
| Observability | Request ID and trace context should cross services and jobs. | Only Python request ID handling is confirmed; no W3C trace propagation is confirmed. | High |
| MCP boundary | MCP is optional and calls Spring APIs. | Plugin Runtime is not separately specified; do not treat MCP, provider adapters, and a future plugin runtime as the same subsystem. | Medium |

---



### 2.3 Additional cross-document conflicts found in the second pass

| ID | Documents | Finding | Required correction |
|---|---|---|---|
| DOC-01 | `00_CODEBASE_AUDIT.md` ↔ root `README.md` | README describes the older minimal RAG Chatbox while the audit describes the expanded RAG_HUB source tree. | Update README or explicitly label it as a historical distribution snapshot. |
| DOC-02 | `01_SYSTEM_OVERVIEW.md` ↔ `04_DATABASE_DESIGN.md` ↔ `03_DOMAIN_DESIGN.md` | 01 says original uploads exist in both Backend and RAG upload directories; 03/04 assign original binary ownership to Backend and derived artifacts to RAG. | Document one authoritative original object and clarify whether RAG's local upload copy is transient staging, a duplicate, or legacy behavior. |
| DOC-03 | `04_DATABASE_DESIGN.md` ↔ `08_JOB_PROCESSING.md` | 04 calls `DurableIngestQueue` the RAG Service queue, while 08 correctly describes it as a Python facade over Spring-owned durable job state. | Rename the concept in 04 to worker-side queue client/adapter; Spring remains job-state owner. |
| DOC-04 | `03_DOMAIN_DESIGN.md` ↔ `04_DATABASE_DESIGN.md` | 03 does not model `DocumentVersion` as a first-class domain concept, while 04 proposes `document_versions` and `document_assets` as Phase 1 schema. | Add DocumentVersion/DocumentAsset ownership, invariants and lifecycle to the Document Domain before implementing the proposed schema. |
| DOC-05 | `05_API_CONTRACT.md` ↔ `08_JOB_PROCESSING.md` | 05 target API separates binary upload (201) from explicit processing request (202); 08 documents the current v2 upload as a combined upload-and-enqueue flow (202). These can coexist as migration stages, but the transition is not specified. | Add a current→target migration table and define whether v2 remains an adapter that internally maps to upload + process. |
| DOC-06 | `05_API_CONTRACT.md` ↔ `08_JOB_PROCESSING.md` | 05 examples use job status `PROCESSING` and generic enum examples include `SUCCEEDED`; 08's target job state machine uses `RUNNING` and terminal `COMPLETED`, while document status uses `PROCESSING/READY`. | Keep job and document state vocabularies separate and publish exact wire enums. |
| DOC-07 | `02_ARCHITECTURE_DESIGN.md` ↔ `03_DOMAIN_DESIGN.md` | 02 Core↔Extension diagrams show arrows in both directions without defining port ownership; 03's RAG dependency diagram has `agent → mcp`, making optional MCP appear as a direct module dependency. | Define a Core-owned ToolSource port and an optional MCP adapter implementing it; verify core tests run with MCP package/config absent. |
| DOC-08 | `03_DOMAIN_DESIGN.md` | Backend module dependency diagram contains `document → job → knowledge → document`, a cycle, while the text says no cycles are allowed. | Break the cycle using application-level orchestration/domain events or ports; redraw the graph and validate with ArchUnit. |
| DOC-09 | `07_PROVIDER_ABSTRACTION.md` ↔ `09_SECURITY_AND_PERMISSION.md` | 07 describes environment-provider fallback when internal provider resolution is unavailable. That must not silently bypass workspace/project credential policy or hide an authorization/configuration failure. | Allow fallback only to an explicitly approved system-level provider for that task; never fallback on auth/permission errors. |
| DOC-10 | `03_DOMAIN_DESIGN.md` ↔ `04_DATABASE_DESIGN.md` ↔ `05_API_CONTRACT.md` | Project and Workspace are modeled as separate aggregates in 03 and separate tables in 04, but README says each project equals one workspace; 05 correctly warns not to assume equivalence. | Decide and document the mapping; update legacy APIs and provider scope fields accordingly. |
| DOC-11 | `04_DATABASE_DESIGN.md` | The file had one unmatched closing Markdown fence at EOF, which could affect rendering. | Fixed in commit `b5b625b`; a second-pass check now finds balanced fenced blocks across all reviewed architecture files. |

## 3. Architecture Issues

### 3.1 Critical issues

#### ARB-01 — Foundational documentation exists, but its baseline and labels are inconsistent

**Finding:** P0.1–P0.4 are present. However, the root `README.md` still describes an earlier, reduced RAG Chatbox (two screens and a smaller service description), while `00_CODEBASE_AUDIT.md` describes the expanded RAG_HUB repository with MCP client/server, agent, skills, ingestion and additional modules. In addition, `01_SYSTEM_OVERVIEW.md` and `02_ARCHITECTURE_DESIGN.md` both label themselves P0.2; `03_DOMAIN_DESIGN.md` does not identify its P0 task in the title metadata; and the file index (00–11) differs from task numbering (for example, security is file 09 but task P0.6).

**Impact:** Readers cannot reliably identify the authoritative baseline, task completion sequence, or which document supersedes another. This caused the first review to make an incorrect missing-file claim.

**Required action:**
- Add `docs/architecture/README.md` as the canonical index with filename, task ID, purpose, status, source commit and dependency links.
- Correct the P0 task label for `02_ARCHITECTURE_DESIGN.md` and explicitly identify `03_DOMAIN_DESIGN.md` as P0.3.
- Update root README to describe the current repository, or label it clearly as a historical/minimal distribution README.
- Add `Reviewed source commit` and `Observed vs Target` metadata consistently.

**Exit criterion:** A new contributor can identify the current system baseline and read the documents in the intended order without inferring task IDs.

#### ARB-02 — Document ownership and normalized integration boundary are incomplete

**Verified evidence:**
- Spring `Document` stores catalog-facing metadata such as filename, file type, size, storage path, workspace relation, display status, and chunk count.
- The job model separately stores a document ID, source path, checksum, status, progress, attempts, and metadata JSON.
- Python parsing returns page-number/Markdown pairs; the worker converts these into chunks and sends chunk records to Spring.
- The RAG catalog has its own document lifecycle status.

**Gap:** These pieces are not yet tied together by one canonical, versioned document-processing contract. The boundary must define the authoritative document identity, source revision, immutable source reference, parser output, normalized artifact reference, chunk metadata, and lifecycle event semantics.

**Required action:** Define a versioned `NormalizedDocument` / `ParsedDocumentArtifact` contract before expanding parser formats. It should include:
- `schemaVersion`, `documentId`, `workspaceId`, `sourceVersion` or immutable checksum;
- media type, detected format, original filename as metadata (not a storage path);
- artifact reference and storage provider/key;
- pages/sections with stable order and optional page/section provenance;
- extraction status and typed warnings/errors (including OCR-required);
- parser name/version and extraction timestamp;
- correlation/job reference without credentials or raw secret material.

The exact schema can evolve, but ownership and compatibility rules must be decided first.

#### ARB-03 — Storage ownership is not replica-safe

**Verified evidence:**
- `docker-compose.yml` mounts `backend_storage` at `/app/storage/documents` in Spring.
- The same compose file mounts a different volume, `rag_service_data`, at `/app/data` in RAG Service.
- `RagIngestJob` persists `sourcePath`.
- `DocumentIngestWorker` reads `document["sourcePath"]` and passes it to the parser.

**Impact:** A path created inside one container is not automatically readable inside the other container. Separate replicas also do not share local filesystems. This can make accepted jobs fail with missing input even while the database job row remains durable.

**Required action:** Choose one explicit ownership model:
1. **Preferred:** private object storage; Spring owns document metadata and authorization, storage adapter owns object persistence, and workers receive immutable object keys plus scoped access.
2. **Temporary local development option:** one explicitly shared durable volume mounted at the same path in both services, documented as single-host only and not a production scaling strategy.

Do not put public or signed URLs, credentials, or absolute host paths in the public job contract. Store a private object key/reference and resolve access through a trusted service identity.

#### ARB-04 — Atomic job reservation is not proven

**Verified evidence:** `RagIngestJobServiceImpl.reserveNext()` reads the oldest QUEUED job, changes it to RUNNING, increments attempts, and saves it inside a transaction. The inspected `RagIngestJobRepository` query is a normal derived finder and has no visible `@Lock`, native `FOR UPDATE SKIP LOCKED`, or compare-and-set update.

**Impact:** Two worker instances may both read the same QUEUED row before either commits. A transaction boundary by itself is not a concurrency-control guarantee under the usual READ COMMITTED isolation level.

**Required action:** Implement and test one atomic claim strategy:
- database row lock with `SKIP LOCKED`, or
- conditional update such as `UPDATE ... WHERE status='queued'` and verify exactly one affected row, or
- another proven compare-and-set mechanism.

Add a concurrency test with multiple worker threads/processes attempting to claim the same queue. The invariant is: **one active lease/claim per job attempt**.

#### ARB-05 — Job state, document state, and API state are not canonicalized

Current source values:
- Job: `queued`, `running`, `succeeded`, `failed`, `deleted`.
- RAG document: `queued`, `processing`, `ready`, `failed`, `needs_ocr`, `deleted`.
- User-facing `Document` entity has a separate `DocumentStatus` enum.

Target design/API values include `PENDING`, `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `RETRYING`, and API examples also use `PROCESSING` / `SUCCEEDED`.

**Impact:** Consumers can confuse job completion with document readiness, or interpret `needs_ocr` as a retryable job failure. Casing and terminal-state behavior can drift across Spring, Python, and React.

**Required action:** Publish two separate state machines and a mapping:
- **Document lifecycle:** uploaded → validating → stored → queued/processing → ready, with explicit failed, needs_ocr, quarantined, deleting/deleted states as applicable.
- **Job lifecycle:** queued → running → succeeded/failed/cancelled, with retry scheduling represented explicitly (e.g. retry_wait / availableAt) and lease metadata.

Define allowed transitions, owner of each transition, retryability, and API wire values. Do not use a job status as a substitute for document status.

#### ARB-06 — Workspace authorization is not yet a complete enforcement contract

**Verified evidence:** `RagWorkspaceAccess.requireReadAccess` accepts the owner or any user with a membership row and verifies that requested documents belong to the workspace. It does not evaluate the membership role. The security document also records this limitation.

**Impact:** Membership existence can accidentally grant permissions beyond the intended VIEWER/MEMBER/EDITOR capability. A helper used by some RAG paths does not prove authorization on download, preview, chunk retrieval, job status/cancel, provider resolution, or every tool execution.

**Required action:** Centralize permission checks in Spring and derive workspace scope from the persisted resource relationship. Add deny-by-default integration tests for cross-workspace access to document metadata/content, chunks, search results/citations, jobs, conversations, provider credentials, and deletion. Python must enforce mandatory trusted workspace/document filters for tenant-scoped retrieval.

### 3.2 High-priority issues

#### ARB-07 — Workspace and project vocabulary is ambiguous

The API contract explicitly says not to equate Academy projects with workspaces until domain equivalence is confirmed. Yet the provider resolution flow uses project-oriented identifiers in the current integration. Decide whether:
- `Project` is a legacy alias/aggregate that maps one-to-one to `Workspace`;
- `Project` is a distinct bounded context with a workspace association; or
- the code must migrate to one canonical identifier.

Do not mix `projectId` and `workspaceId` in contracts without an explicit mapping and ownership rule.

#### ARB-08 — Provider abstraction is partial, not universal

**Verified:** The code has a `VectorStorePort` with in-memory, FAISS, and Qdrant implementations; a vector-store factory; and existing LLM factory/model abstractions. The provider document proposes typed contracts for LLM, embedding, reranker, OCR, vision, speech, vector, and graph providers.

**Gap:** The existence of a factory/port for one category does not mean every category is replaceable. OCR, vision, speech, and graph are largely future contracts. Embedding changes also require index compatibility controls (dimension, model/version, normalization, query/document mode).

**Required action:** Phase 1 should implement only the provider categories required by parsing: parser adapters and OCR capability if included. Do not build a generic plugin marketplace or dynamic provider loader as part of the parsing foundation.

#### ARB-09 — Retry, lease, and recovery semantics are underspecified in implementation

The design correctly calls for at-least-once execution, idempotent side effects, backoff, lease/heartbeat, and recovery. Current implementation uses a stale-job timeout and requeues or fails a stale RUNNING job. No explicit lease token/owner/heartbeat field is visible in the inspected job entity.

**Required action:** Define whether a worker owns a renewable lease, how a stale worker is fenced from writing after recovery, and how stage writes are made idempotent. At minimum, guard terminal transitions and index writes with attempt/version fencing.

#### ARB-10 — Job API is broader than the state machine's safety guarantees

The current controller exposes a general PATCH update operation. The service accepts a requested wire status and writes it, with only a limited guard against late RUNNING/QUEUED updates overwriting terminal states. The API contract says clients should not arbitrarily PATCH job status.

**Required action:** Replace public/general status mutation with narrow commands (claim, heartbeat, progress, succeed, fail, cancel, recover), each authenticated for its caller and validated against the state machine. Separate worker-only endpoints from user-facing job APIs.

#### ARB-11 — Internal service authentication must fail closed

The security review identifies a fail-open path when the expected Spring RAG API key is empty, and Python's principal requirement is configurable with a false default. The compose file also contains local development fallbacks.

**Required action:** Production startup must fail if internal service credentials are missing or equal development defaults. Require trusted principal context for tenant-scoped operations. Keep local defaults explicitly development-only and never permit them in production profiles.

#### ARB-12 — Observability contract is not yet end-to-end

Python has a request ID middleware and in-process metrics, but the reviewed design does not establish that Spring forwards the same request ID, that W3C `traceparent` crosses Spring → Python, or that job submission context is persisted and linked to worker execution traces.

**Required action:** Implement correlation first, then tracing. Do not make a dashboard/alert acceptance claim until metric export, retention, access control, and alert routing are configured in the actual runtime environment.

---

## 4. Critical Decisions

The following decisions must be recorded as Architecture Decision Records (ADRs) or explicit decision sections. The proposed defaults below are recommendations for Phase 1, not claims of current implementation.

| ID | Decision required | Recommended Phase 1 decision | Why it matters |
|---|---|---|---|
| DEC-01 | Canonical document owner | Spring owns document identity, workspace relation, user-facing metadata, lifecycle summary, and authorization. | Prevents duplicate sources of truth. |
| DEC-02 | Parser output ownership | Python owns extraction execution and immutable normalized artifacts; Spring stores references and processing state. | Keeps parsing independent of business authorization. |
| DEC-03 | Storage owner | Private object storage abstraction; Spring authorizes and records keys, workers access through service identity. | Makes jobs replica-safe and supports durable retention/deletion. |
| DEC-04 | Normalized document contract | Versioned `NormalizedDocument` / artifact schema with parser version, source checksum, provenance, and typed warnings. | Prevents every downstream RAG component from depending on parser-specific output. |
| DEC-05 | Document lifecycle | One canonical document state machine plus explicit mapping to legacy `DocumentStatus` and `RagDocumentStatus`. | Avoids status drift. |
| DEC-06 | Job contract | Versioned `jobType` + `jobVersion` + resource/workspace + immutable `payloadRef` + idempotency key + attempts + availability + lease. | Supports retry, worker upgrades, and safe recovery. |
| DEC-07 | Queue claim | Atomic DB claim using row locking or compare-and-set. | Prevents duplicate concurrent execution. |
| DEC-08 | Authorization | Spring is final authority; resource-derived workspace permission checks; Python only accepts integrity-protected service context. | Establishes tenant isolation. |
| DEC-09 | Project/workspace mapping | Explicitly document whether Academy Project and Workspace are identical or related aggregates. | Removes identifier ambiguity. |
| DEC-10 | Provider scope | Phase 1 supports parser/OCR adapters required by the document pipeline; defer unrelated provider classes. | Controls complexity. |
| DEC-11 | MCP/plugin independence | MCP remains an optional adapter over public application APIs. No plugin runtime is required by core document or retrieval use cases. | Prevents integration framework from becoming a core dependency. |
| DEC-12 | Observability minimum | Propagate request ID across services; persist job correlation; standardize safe errors. Add OTel when deployment support is selected. | Makes failures diagnosable without premature infrastructure. |

---

## 5. Technical Debt

| ID | Debt | Evidence / consequence | Priority | Recommended treatment |
|---|---|---|---|---|
| TD-01 | No canonical architecture index and stale root README | Foundational files exist, but the README and task labels do not describe the same repository baseline. | P0 | Add architecture index, correct labels, update or mark README historical. |
| TD-02 | Duplicate document catalogs/statuses | Spring `Document`, RAG document catalog, and chunk/index metadata have related but distinct state. | P0 | Define system of record and lifecycle mapping. |
| TD-03 | Local path in durable job row | `sourcePath` is not a portable durable payload reference. | P0 | Replace with immutable storage key. |
| TD-04 | Non-atomic job claim risk | Finder + save has no visible row lock/CAS. | P0 | Atomic claim + concurrency test. |
| TD-05 | Job schema is ingest-specific | Missing generic type/version, workspace, payload/result refs, lease, and explicit retry scheduling. | P1 | Add only the fields needed for Phase 1; generalize later. |
| TD-06 | Status vocabulary drift | Current lowercase values differ from target lifecycle examples. | P0 | Publish state machines and compatibility mapping. |
| TD-07 | Provider adapter coverage varies by category | OCR/vision/speech/graph are not all implemented. | P1 | Implement only required parser/OCR capabilities. |
| TD-08 | Workspace/project terminology drift | `projectId` and `workspaceId` are both used. | P1 | ADR + migration map. |
| TD-09 | API contract is Markdown-only | No checked-in canonical OpenAPI artifact is confirmed. | P1 | Generate/validate schemas incrementally, beginning with internal job/document APIs. |
| TD-10 | Error envelope mismatch risk | Python, Spring, and frontend currently have different error handling paths. | P1 | Shared contract tests and compatibility aliases. |
| TD-11 | In-process metrics | Python metrics reset on restart and are per replica. | P1 | Export/scrape metrics from each instance; avoid process-local totals as platform truth. |
| TD-12 | Missing distributed tracing | No confirmed traceparent propagation. | P2 | Add after request-ID continuity. |

---

## 6. Security Risks

| ID | Risk | Evidence / gap | Required control before exposure to untrusted tenants |
|---|---|---|---|
| SEC-01 | Development secret fallback | Security review identifies development defaults/fallbacks for database, JWT, internal provider token, and credential encryption. | Fail startup in production when required secrets are absent; rotate any deployed/shared secrets; remove production fallbacks. |
| SEC-02 | Internal API fail-open | Spring RAG API-key filter allows the request through when expected key is empty. | Fail closed; startup validation; negative tests for missing/wrong key. |
| SEC-03 | Missing trusted principal enforcement | Python principal requirement has a configurable false default. | Require signed/service-authenticated principal context for tenant-scoped routes. |
| SEC-04 | Role-insensitive membership check | Current helper checks membership existence, not role. | Central permission service and role matrix tests. |
| SEC-05 | Incomplete resource authorization proof | No evidence that every document asset, chunk, job, conversation, vector result, and agent tool is independently scoped. | Resource-by-resource authorization test matrix. |
| SEC-06 | Job endpoint mutation | Generic PATCH can request state changes; worker routes need explicit service authorization. | Command-specific API and strict service identity. |
| SEC-07 | Local/shared file exposure | Local paths and separate volumes create availability and isolation risks. | Private object storage, opaque keys, authorization before download, no path disclosure. |
| SEC-08 | Parser/URL import attack surface | Document parsing and remote URL import process untrusted input. | File type/size limits, archive/decompression limits, parser sandboxing, SSRF egress policy, malware/quarantine policy where applicable. |
| SEC-09 | Prompt injection through extracted content | Extracted text/OCR is untrusted and can influence retrieval/agent behavior. | Preserve provenance, isolate instructions from content, tool allowlists, authorization re-check on every tool action. |
| SEC-10 | Refresh token replay/session revocation | Security design does not confirm persistent refresh-token family rotation/reuse detection. | Design and implement session-family revocation before production-grade auth claims. |

**Security release gate:** do not expose a multi-tenant deployment to untrusted users until SEC-01 through SEC-07 are closed and tested. Parser-specific risks SEC-08/09 must be handled before enabling the corresponding ingestion/import features.

---

## 7. Unresolved Questions

These questions require explicit answers; do not silently make assumptions in Phase 1 implementation.

1. Are Academy `Project` and `Workspace` the same aggregate, or does a project belong to a workspace?
2. Which entity is the authoritative document record: `Document`, `RagDocument`, or a single aggregate split across bounded contexts?
3. Does the backend store the original file, or is the storage subsystem a separate owner? Who is responsible for object retention and deletion?
4. What immutable source reference does a worker receive: object key, shared-volume path, or another storage handle?
5. What is the canonical document lifecycle, including validation, parsing, OCR-required, indexing, reprocessing, deletion, and quarantine?
6. Is `needs_ocr` a document state, a processing outcome, or a job blocked state? What user action resumes it?
7. What exactly is the normalized document artifact: Markdown per page, structured blocks, layout-aware representation, or a format-neutral envelope?
8. How are parser versions and source revisions tracked so a reprocess does not mix chunks from different source revisions?
9. Is chunk persistence owned by Spring, Python, or a dedicated indexing boundary? Which store is authoritative for chunk content and provenance?
10. What is the atomic job claim strategy and what prevents a recovered worker from writing after its lease has expired?
11. Which operations are idempotent, and what is the stable idempotency key for upload, parse, chunk replacement, embedding, and indexing?
12. What is the policy for deleting a document while a job is RUNNING?
13. Does the Phase 1 scope include OCR, or does Phase 1 only classify scanned documents as `needs_ocr`?
14. Which file formats, size/page limits, encrypted files, malformed archives, and password-protected documents are in the first supported matrix?
15. What is the exact trusted service context from Spring to Python, and how is its integrity verified?
16. Which workspace roles may upload, reprocess, delete, search, and read job status? What are the intended permissions for legacy `MEMBER`?
17. Which API owns the canonical job status contract, and how are legacy `queued/running/succeeded` values mapped?
18. What runtime will provide object storage, secret management, logs, metrics, and trace retention in staging/production?

---

## 8. Phase 0 Acceptance Checklist

Phase 0 should be accepted only when the following evidence exists.

### Documentation and consistency

- [x] P0.1–P0.4 documents are present at canonical paths.
- [ ] Add a canonical architecture index and reconcile the root README with the current repository baseline.
- [ ] Every architecture document states status, scope, source commit, and observed-vs-target convention.
- [ ] System, domain, database, API, provider, job, security, and observability ownership tables agree.
- [ ] `Project` vs `Workspace` terminology is resolved.
- [ ] Document, RAG document, chunk, job, and storage ownership are explicitly assigned.
- [ ] One canonical document lifecycle and one canonical job lifecycle are published.
- [ ] API versioning and legacy migration rules are explicit.
- [ ] No architecture diagram contradicts the written service boundaries.

### Core independence

- [ ] Document upload, metadata, preview/download, and deletion do not require MCP to be installed or running.
- [ ] Retrieval/search can be invoked through the core application/RAG API without an MCP transport.
- [ ] MCP is an adapter that calls core APIs; core modules do not import MCP SDK types or depend on MCP server availability.
- [ ] No Plugin Runtime is required for core document management or retrieval. Provider adapters are not mislabeled as plugins.
- [ ] Provider interfaces have contract tests and at least two implementations where replacement is claimed.
- [ ] Workspace authorization is enforced in Spring for every resource operation.
- [ ] RAG retrieval applies mandatory server-derived workspace/document filters.
- [ ] Job recovery has atomic claim, stale-worker fencing, and idempotent side effects.

### Operational and security baseline

- [ ] Production secret configuration fails closed.
- [ ] Internal Spring ↔ Python authentication fails closed.
- [ ] Tenant-scoped Python operations reject missing/invalid trusted principal context.
- [ ] Error codes and request correlation are consistent across public and internal APIs.
- [ ] Job and document processing failures are diagnosable without logging document contents or secrets.
- [ ] Data deletion covers original file, normalized artifacts, chunks, vector records, cached derivatives, and job payload references.

---

## 9. Phase 1 Readiness Checklist — Document Intelligence & Parsing Foundation

**Phase 1 must not begin with an implementation-specific parser pipeline before these contracts are agreed.** The team may prototype parser libraries in isolation, but production integration should wait for the P0 gates below.

### 9.1 Document Domain

- [ ] Define the canonical Document aggregate/record and its invariants.
- [ ] Define relationship to Workspace and the authoritative workspace ID.
- [ ] Separate user-facing document metadata from RAG/indexing state.
- [ ] Define source revision/checksum semantics and immutable version identity.
- [ ] Define ownership of original file, normalized artifact, chunks, and derived indexes.
- [ ] Define deletion, reprocessing, duplicate detection, and retention behavior.

### 9.2 Document Lifecycle

- [ ] Publish the canonical document state machine.
- [ ] Define allowed transitions and which service is authorized to perform each transition.
- [ ] Separate document lifecycle from job lifecycle.
- [ ] Define `needs_ocr`, unsupported, corrupt, empty, encrypted, failed, cancelled, and deleted outcomes.
- [ ] Define reprocess behavior and how stale chunks/indexes are invalidated.
- [ ] Define whether a document can be READY while some optional derived artifacts are unavailable.

### 9.3 Storage Ownership

- [ ] Select the storage owner and storage abstraction.
- [ ] Select shared object storage or explicitly constrain a shared-volume deployment.
- [ ] Persist opaque immutable object references, not container-local absolute paths.
- [ ] Define private read/write access for Spring and RAG workers.
- [ ] Define upload staging, checksum verification, atomic finalize, cleanup of abandoned uploads, and retention.
- [ ] Define deletion propagation and orphan-object reconciliation.
- [ ] Verify a worker on a different container/replica can read the exact uploaded object.

### 9.4 Processing Job Contract

- [ ] Define versioned job envelope: job ID, type, version, resource ID, workspace ID, payload reference, idempotency key, attempts, availability, correlation, and result reference.
- [ ] Define job state machine and transition ownership.
- [ ] Implement atomic claim and concurrency test.
- [ ] Implement lease/heartbeat or a documented equivalent with stale-worker fencing.
- [ ] Define retryable vs terminal errors, delayed backoff, max attempts, cancellation, and dead-letter/manual replay behavior.
- [ ] Ensure parser/chunk/index writes are idempotent per document source revision and job attempt.
- [ ] Do not allow a browser/client to PATCH arbitrary job state.
- [ ] Define how document deletion/revision changes interact with an active job.

### 9.5 Internal Service API

- [ ] Define Spring → Python API for parse/normalize/ingest submission and status/progress.
- [ ] Define Python → Spring API for trusted document metadata, job claim/progress/completion, and chunk/artifact registration.
- [ ] Define authentication, principal context, workspace scope, timeouts, payload limits, and error envelope.
- [ ] Define compatibility/versioning rules for internal APIs separately from public `/api/v1`.
- [ ] Ensure internal APIs cannot be reached with a missing/empty service credential.
- [ ] Add contract tests for success, invalid context, cross-workspace attempts, duplicate requests, timeouts, and retries.

### 9.6 Normalized Document Integration Boundary

- [ ] Publish a versioned normalized artifact schema.
- [ ] Include parser identity/version, source checksum/version, page/section provenance, typed warnings, and storage reference.
- [ ] Keep parser-specific SDK objects out of Spring domain and downstream retrieval contracts.
- [ ] Define deterministic serialization and compatibility rules.
- [ ] Define how chunks derive from normalized artifacts and how each chunk points back to source provenance.
- [ ] Add golden fixtures for supported file types and malformed/edge-case documents.
- [ ] Add contract tests to ensure two parser adapters can produce the same normalized contract.

### Phase 1 gate

Phase 1 foundation is considered ready only when **all P0 checkboxes** in sections 9.1–9.6 are satisfied and demonstrated by automated tests or deployable configuration. Optional OCR/vision/speech features may remain deferred if the document contract represents their absence explicitly.

---

## 10. Final Recommendation

### 10.1 Decision

**NOT READY**

The current repository demonstrates a sound direction, but it does not yet provide sufficient evidence to accept Phase 0 or freeze the Phase 1 foundation. The decision is driven by concrete blockers, not a subjective score:

- P0.1–P0.4 exist, but task labels, root README baseline and cross-document decisions are inconsistent.
- Document lifecycle and normalized integration boundary are not canonical.
- Job payload storage is tied to a local path despite separate service volumes.
- Atomic job claiming is not demonstrated by the inspected repository query.
- Job/document/API status models diverge.
- Workspace role enforcement and internal fail-closed security are incomplete.
- Core observability across service and worker boundaries is not verified.

### 10.2 Required exit order

1. **Reconcile the Phase 0 evidence set:** add a document index, correct task labels, and update or mark the root README as historical.
2. **Freeze domain and data ownership:** Project/Workspace, Document/RAG Document, storage, normalized artifact, and chunk ownership.
3. **Freeze lifecycle and job contracts:** distinct state machines, versioned payload, atomic claim, lease/fencing, idempotency, recovery.
4. **Close security P0s:** production secret validation, fail-closed service authentication, trusted principal context, resource-derived workspace authorization.
5. **Prove core independence:** run document management and retrieval with MCP stopped/unavailable; verify no Plugin Runtime dependency.
6. **Publish Phase 1 internal API and normalized artifact contract.**
7. **Run contract, concurrency, isolation, storage cross-container, and recovery tests.**
8. **Update this review with test evidence and a new decision.**

### 10.3 What can proceed now

The team may perform isolated technical spikes for PDF/Office/text parsing, parser benchmarking, and normalized-schema prototyping using fixtures. These spikes must not establish irreversible storage, lifecycle, or API assumptions. Do not label the Phase 1 foundation complete until the readiness checklist is satisfied.

**Final Board statement:** KnowledgeHub has a promising modular architecture and several strong Phase 0 design artifacts. Nevertheless, the current evidence does not establish a replica-safe document pipeline, a canonical document/job contract, complete workspace isolation, or full Phase 0 documentation consistency. The board therefore records **NOT READY** and requires the exit conditions above before formal Phase 1 foundation implementation.
