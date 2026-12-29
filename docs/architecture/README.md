# KnowledgeHub — Architecture Documentation

> **Purpose:** canonical entry point for the repository architecture and Phase 0 design set.
> **Baseline:** source audit dated 2026-12-28. Documents distinguish **Observed** (verified in repository source/configuration) from **Proposed/Target** (design recommendation, not yet implemented).
> **Important:** numeric filename prefixes are document order, not always Phase 0 task IDs.

## Reading order and ownership

| Document | Phase 0 task | Scope | Status / interpretation |
|---|---:|---|---|
| [00 — Codebase Audit](00_CODEBASE_AUDIT.md) | P0.1 | Repository inventory, technology, implementation and gaps | **Observed** — source/configuration audit; no build/test claim |
| [01 — System Overview](01_SYSTEM_OVERVIEW.md) | P0.2 | C4 context/container view, system boundaries and flows | **Observed + Proposed** |
| [02 — Architecture Design](02_ARCHITECTURE_DESIGN.md) | P0.2 (companion to 01) | Components, communication, Core/Extension boundary and deployment | **Observed + Proposed** — detailed companion, not a separate task |
| [03 — Domain Design](03_DOMAIN_DESIGN.md) | P0.3 | Domains, aggregates, module boundaries, dependencies and ownership | **Proposed**, grounded in inspected source |
| [04 — Database Design](04_DATABASE_DESIGN.md) | P0.4 | Existing schema, storage and proposed data model | **Observed + Proposed** — proposed schema is not a migration |
| [05 — API Contract](05_API_CONTRACT.md) | P0.5 | Observed routes and target public/internal API contracts | **Observed + Target** — target contract is not proof of implementation |
| [09 — Security and Permission](09_SECURITY_AND_PERMISSION.md) | P0.6 | Authentication, authorization, workspace isolation and service security | **Observed + Required controls** |
| [07 — Provider Abstraction](07_PROVIDER_ABSTRACTION.md) | P0.7 | Provider ports/adapters, capabilities, credential resolution and fallback | **Observed + Proposed** |
| [08 — Job Processing](08_JOB_PROCESSING.md) | P0.8 | Durable job lifecycle, queue/worker, retry, lease and idempotency | **Observed + Target** |
| [10 — Observability and Error Handling](10_OBSERVABILITY_AND_ERROR_HANDLING.md) | P0.9 | Logging, request correlation, tracing, metrics and error taxonomy | **Observed + Target** |
| [11 — Phase 0 Architecture Review](11_PHASE_0_ARCHITECTURE_REVIEW.md) | P0.10 | Cross-document consistency, blockers and readiness decision | **Review** — NOT READY until exit criteria have evidence |

## How to interpret status

- **Observed** means the referenced source/configuration was inspected. It does not mean runtime behavior was load-tested or security-tested.
- **Proposed / Target** means an architectural recommendation or future contract. Do not describe it as implemented until code, tests and deployment evidence exist.
- **UNKNOWN / Needs verification** means repository evidence was insufficient to make a reliable claim.
- A proposed database table, API endpoint, state, provider or infrastructure component is not automatically part of the current runtime.

## Cross-document ownership baseline

| Concern | Current / target owner |
|---|---|
| User, workspace membership, authorization, canonical document metadata and job state | Spring Boot / PostgreSQL |
| Original uploaded binary | Spring-owned document storage is the target source of truth; current RAG upload path is processing staging until storage is unified |
| Parsing, normalization, chunking, embedding, retrieval and model execution | Python RAG Service |
| Chunk catalog metadata | Backend catalog; vector/BM25 indexes are derived and rebuildable |
| Tool integration transport | Optional MCP adapter; core agent depends on a Core-owned `ToolSource` port, not MCP implementation |
| Public API authorization | Spring Boot |
| Provider credentials | Backend-owned records and policy; Python receives only resolved, task-scoped configuration |

## Decisions intentionally left open

1. Whether Academy `Project` is a legacy one-to-one alias for `Workspace`, a distinct aggregate, or a presentation view. Current schema/source does not prove a 1:1 relationship; do not infer one from the legacy README.
2. The canonical document lifecycle and mapping to legacy `Document` and `RagDocument` statuses.
3. Production object-storage provider and migration from local staging paths to immutable shared object references.
4. Atomic job claims, lease fencing, delayed retry and idempotent side effects.
5. Production secrets, service authentication, observability backend, retention and alert routing.

Phase 1 contract-freeze decisions: Workspace is the tenant boundary; Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is separate; Project/course IDs remain metadata until a verified mapping ADR. Production object-storage provider, deployed schema/backfill evidence and operational controls remain implementation/deployment decisions.

## Recommended implementation sequence

1. Resolve domain and storage decisions before finalizing the Document/DocumentVersion schema.
2. Freeze separate document and job state machines and API wire enums.
3. Implement fail-closed service authentication and resource-derived workspace authorization.
4. Implement durable shared source references, atomic job claims, leases and idempotency.
5. Add contract, cross-workspace isolation, concurrency, storage cross-container and recovery tests.
6. Update [the Phase 0 review](11_PHASE_0_ARCHITECTURE_REVIEW.md) with evidence before declaring Phase 0 or Phase 1 foundation ready.


## Phase 1 — Document Intelligence & Parsing Foundation

| Task | Document | Scope | Status |
|---|---|---|---|
| P1.1 | [Document Management Architecture](phase-1/01_DOCUMENT_MANAGEMENT.md) | Document domain, versions, storage, lifecycle, permissions, public API and React library | **Design proposal** — source-informed; implementation not started |

| P1.2 | [File Upload and Storage Architecture](phase-1/02_FILE_UPLOAD_AND_STORAGE.md) | Multipart upload, validation, duplicate detection, FileStoragePort, local/S3-compatible storage, download, cleanup and React upload state | **Design proposal** — source-informed; implementation not started |
| P1.3 | [Python Document Processing Architecture](phase-1/03_PYTHON_DOCUMENT_PROCESSING.md) | FastAPI processing layers, normalized pipeline, parser registry/adapters, native/OCR strategies, execution, errors and testing | **Design proposal** — source-informed; implementation not started |
| P1.4 | [Normalized Document Schema](phase-1/04_NORMALIZED_DOCUMENT_SCHEMA.md) | Versioned JSON contract, typed blocks, source locations, tables, assets, OCR provenance, validation and PDF/DOCX/XLSX examples | **Design proposal** — source-informed; implementation not started |
| P1.5 | [OCR, Layout & Asset Extraction](phase-1/05_OCR_LAYOUT_ASSET_EXTRACTION.md) | OCR provider abstraction, page-level native/OCR routing, layout/reading order, private asset storage, quality evaluation and performance strategy | **Design proposal** — source-informed; implementation not started |
| P1.6 | [Job Processing & Workflow Architecture](phase-1/06_JOB_PROCESSING_WORKFLOW.md) | Spring-owned durable Job lifecycle, Python REST worker protocol, retry/lease/idempotency/cancellation, frontend progress/history and recovery | **Design proposal** — aligned with P0.8; implementation not started |
| P1.7 | [Backend API Contract & Service Integration](phase-1/07_BACKEND_API_AND_SERVICE_INTEGRATION.md) | Public Spring API inventory, private worker protocol, ownership, OpenAPI, auth, errors, idempotency and legacy migration | **Design proposal** — source-informed; implementation not started |
| P1.8 | [Frontend Architecture & UX Design](phase-1/08_FRONTEND_ARCHITECTURE_AND_UX.md) | Source-informed React structure, routing, document library/upload/detail, Job history, state, UX and accessibility | **Design proposal** — existing patterns reused; implementation not started |
| P1.9 | [Phase 1 Database Design](phase-1/09_PHASE_1_DATABASE_DESIGN.md) | Existing PostgreSQL schema inventory, additive DocumentVersion/Asset/Job design, integrity, indexes, persistence and safe migration plan | **Design proposal** — source-informed; no migration executed |
| P1.10 | [Phase 1 Security & Permission Design](phase-1/10_PHASE_1_SECURITY_AND_PERMISSION.md) | JWT reuse, action-based permissions, Workspace isolation, internal service auth, API/file security, frontend boundaries and threat analysis | **Design proposal** — aligned with P0.6; no runtime controls changed |
| P1.11 | [Phase 1 Testing, Observability & Deployment Design](phase-1/11_PHASE_1_TESTING_OBSERVABILITY_DEPLOYMENT.md) | Backend/Python/React testing, representative document fixtures, E2E, CI quality gates, structured logs/metrics and private Docker deployment topology | **Design proposal** — no tests, fixtures or runtime deployment changes made |
| P1.12 | [Phase 1 Architecture Review](phase-1/12_PHASE_1_ARCHITECTURE_REVIEW.md) | Cross-document consistency, Phase 0 alignment, API/security/data ownership blockers, implementation feasibility and Board decision | **APPROVED WITH CONDITIONS** — M0 contract freeze closed; M1 Foundation may begin subject to schema/security/CI gates |
| P1.13 | [API Error & Correlation Contract](phase-1/13_API_ERROR_AND_CORRELATION_CONTRACT.md) | Canonical success/error envelope, HTTP mapping, requestId, Job correlation and trace context | **Contract frozen** — runtime propagation remains to implement |
| P1.14 | [Parser Stage & Error Catalog](phase-1/14_PARSER_STAGE_AND_ERROR_CATALOG.md) | Canonical pipeline stages, warnings/errors, retryability, completion and Derived Artifact Manifest | **Contract frozen** — runtime mapping remains to implement |
| OpenAPI | [Public API 3.1](../openapi/phase-1/public-api.yaml) · [Internal Worker API 3.1](../openapi/phase-1/internal-worker-api.yaml) | Versioned browser-facing and private worker contracts | **Static structural validation passed** — formal OAS linter/contract tests are CI gates |
| Roadmap | [Phase 1 Implementation Roadmap](phase-1/PHASE_1_IMPLEMENTATION_ROADMAP.md) | Milestones M0–M6, tasks, dependencies, acceptance criteria, DoD and release gates | **M0 closed** — M1 Foundation may begin with explicit exit conditions |

Phase 1 documents extend the Phase 0 baseline. They must continue to distinguish verified current behavior from target architecture. Do not treat proposed tables/endpoints/states as implemented until code, migrations and tests provide evidence.
