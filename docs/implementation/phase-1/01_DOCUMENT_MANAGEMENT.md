# PI.1 — DOCUMENT MANAGEMENT IMPLEMENTATION REPORT

> **Repository:** `0402anhhuy/KnowledgeHub`  
> **Branch:** `feature/phase-1-implementation`  
> **Baseline:** `040769681847af706acff8130f16f27eb9c4dac7`  
> **Date:** 2026-12-29  
> **Status:** **BLOCKED — implementation not started**  
> **Reason:** database migration baseline and runtime authorization prerequisites are not available.  
> **Scope boundary:** no upload implementation (PI.2), no production database access, no DDL, and no runtime source changes in this task.

---

## 1. Executive decision

PI.1 cannot be completed safely against the currently available repository evidence.

The task requires metadata CRUD, query pagination/filter/sort, database constraints/indexes, real frontend integration and tests. The current runtime has a legacy Document implementation, but it does not yet satisfy the Phase 1 Document aggregate contract. The target design requires additive schema evolution and explicit Workspace action authorization. Neither the deployed PostgreSQL schema nor a versioned migration baseline is available in the repository.

**No backend/frontend implementation is claimed as complete.** This report records the verified baseline, blockers, and the exact inputs and sequence needed to resume PI.1 without guessing the database or weakening tenant isolation.

## 2. Source inspection

Reviewed on `feature/phase-1-implementation`:

- `docs/architecture/phase-1/01_DOCUMENT_MANAGEMENT.md`
- `docs/architecture/phase-1/09_PHASE_1_DATABASE_DESIGN.md`
- `docs/architecture/phase-1/10_PHASE_1_SECURITY_AND_PERMISSION.md`
- `docs/architecture/phase-1/13_API_ERROR_AND_CORRELATION_CONTRACT.md`
- `docs/openapi/phase-1/public-api.yaml`
- Backend Document entity, repository, request/response DTOs, service interface/implementation, controller, `pom.xml`, and application properties.
- Frontend `documents.js`, shared API client, `Documents.jsx`, `Documents.css`, and package manifest.
- Recursive repository tree for migration and test-tooling discovery.

This is remote source inspection. No local clone, application build, test suite, PostgreSQL connection, or live database catalog was available or executed.

## 3. Existing implementation baseline

### 3.1 Backend

| Area | Observed state | PI.1 impact |
|---|---|---|
| Entity | `Document` uses UUID, filename, file type/size, formatted size, local `storagePath`, `courseCode`, Workspace relation, legacy status, chunk count and `createdAt`. | Missing target metadata/lifecycle/audit/version fields. |
| Repository | `JpaRepository<Document, UUID>` plus unpaged Workspace list methods. | Needs a Workspace-scoped `Page` query with validated filter/sort inputs. |
| DTO | Create/update DTOs include storage path and mutable processing fields. | Violates the target server-owned field allowlist. |
| Service | Existing create/get/list/update/delete methods; delete calls RAG, removes local file and physically deletes the row. | Delete is not the target soft-delete/cleanup-intent lifecycle. |
| Controller | Legacy `/api/documents` endpoints; list returns a bare list and has no page contract. | Keep as compatibility surface; add target contract only after authorization and schema prerequisites. |
| Authorization | Existing helper checks owner or membership existence but does not enforce action-specific role policy. | Blocker for new metadata write operations and tenant-safe query behavior. |
| Error handling | Legacy response behavior is not consistently the P1.13 error envelope. | Must be aligned with the frozen API error/correlation contract. |

### 3.2 Database and migration tooling

- Backend uses Spring Data JPA and PostgreSQL.
- The checked-in backend `pom.xml` does not declare Flyway or Liquibase.
- The inspected source tree contains no Flyway/Liquibase migration directory or versioned SQL migration files.
- Hibernate schema auto-update is configured as the current default in application properties.
- The target P1.9 database design explicitly requires a schema-only export of the actual deployed PostgreSQL database before DDL.
- No schema-only export, migration history, or representative data inventory was supplied with this task.

Therefore, the repository does not currently establish an existing migration tool to reuse, and the exact deployed schema/constraints/indexes cannot be inferred from JPA entities alone.

### 3.3 Frontend

- The existing Document experience is implemented in `features/chatbox/documents/Documents.jsx` and its stylesheet.
- `frontend/src/api/documents.js` already uses the shared API client and central API base URL.
- The existing list request is unpaged and the component performs search/filter/sort in browser memory.
- The existing page includes upload and preview workflows; PI.1 must not implement or change upload behavior (PI.2).
- The frontend package manifest has no test script and no component-test framework dependency. No frontend test/spec files were found in the inspected tree.

A parallel mock-based Document Library would violate the requirement for real backend integration. The existing feature should be incrementally adapted after a stable API contract is available.

## 4. Required target behavior

The implementation must follow the frozen Phase 1 design rather than expose the legacy entity directly:

1. Spring Boot is the authority for Document metadata, Workspace association and lifecycle.
2. Workspace is the tenant boundary. A Workspace ID is a selector, not proof of permission.
3. Client-writable metadata is allowlisted (for example title, description and permitted metadata keys); storage references, file identity, status, chunk count and ownership remain server-controlled.
4. List API uses zero-based pagination, default size 20, maximum size 100, allowlisted sort fields, and validated filters.
5. Cross-Workspace resources must be denied or consistently concealed according to the Phase 1 security contract.
6. Delete is a soft-delete/lifecycle operation; physical purge and object cleanup are separate retention work.
7. Public DTOs never expose absolute filesystem paths or internal object keys.
8. Existing `documents`, `workspaces`, `workspace_members` and legacy RAG/job records must be reconciled and reused; do not create parallel catalogs.
9. Upload and binary replacement remain out of scope for PI.1 and belong to PI.2.

## 5. Blocking prerequisites

### B1 — Actual PostgreSQL schema baseline

Provide a schema-only export from the exact target database/environment against which this implementation will be deployed. The export should include table definitions, indexes, constraints, sequences, enum types and relevant schema objects. Do not include application secrets or connection credentials.

A read-only export can be generated by the database operator, for example:

```bash
pg_dump --schema-only --no-owner --no-privileges \
  --file=schema-only.sql "$DATABASE_URL"
```

Also provide a sanitized data inventory: row counts for the relevant tables and the distribution of existing Document status values. Do not provide user content, document binaries, access tokens, passwords or private personal data.

### B2 — Migration strategy approval

After comparing the export with the JPA model and P1.9 target:

- Choose and approve Flyway or Liquibase (there is no existing migration tool in the inspected backend).
- Define a baseline strategy for an existing database that may already contain schema objects created by Hibernate.
- Disable Hibernate schema mutation in controlled deployment profiles once the migration baseline is established.
- Write additive, forward-only migrations with explicit constraints/indexes and legacy-safe defaults/backfill.
- Test migrations against a disposable PostgreSQL instance populated with representative legacy rows.
- Do not execute migrations against production as part of PI.1 implementation work.

### B3 — Workspace action authorization

Implement or approve the action-based authorization policy before enabling create/update/delete operations. At minimum, verify owner, Workspace member role, action and resource Workspace on the server. Add negative tests for cross-Workspace access and insufficient roles. Do not rely on frontend visibility or membership existence alone.

### B4 — API contract and test baseline

- Use the Phase 1 public OpenAPI contract and P1.13 error/correlation contract as the API source of truth.
- Add formal OpenAPI validation and API contract tests before controller integration.
- Select and configure a frontend component-test runner before claiming component tests.
- Preserve the existing shared API client; do not duplicate API base URLs.

## 6. Proposed implementation sequence after prerequisites

| Step | Work | Expected output |
|---|---|---|
| PI.1-A | Reconcile schema-only export, legacy inventory and P1.9 | Approved schema mapping and migration plan |
| PI.1-B | Add migration tool and baseline migration | Versioned migration infrastructure; no production execution |
| PI.1-C | Additive Document schema/entity mapping | Approved metadata, audit, lifecycle and index mapping |
| PI.1-D | Workspace action authorization and negative tests | Secure policy used by Document use cases |
| PI.1-E | Query service/repository | Workspace-scoped search, filters, allowlisted sort and pagination |
| PI.1-F | Metadata command/query API | Create/detail/update/soft-delete under the frozen contract |
| PI.1-G | Frontend API and Document Library adaptation | Real API-driven list/search/filter/sort/page/loading/empty/error |
| PI.1-H | Backend/frontend tests and docs | Passing test evidence and updated implementation report |

## 7. PI.1 acceptance status

| Acceptance criterion | Status | Evidence / reason |
|---|---|---|
| Create and query Document metadata | BLOCKED | Target schema, server-owned field policy and write authorization are not ready. |
| Document detail | PARTIAL (legacy only) | Existing `GET /api/documents/{id}`; not the Phase 1 target contract. |
| Document list | PARTIAL (legacy only) | Existing Workspace list is unpaged. |
| Search and filter | BLOCKED | Current UI filtering is client-side; target server query contract is not implemented. |
| Pagination and sort | NOT IMPLEMENTED | Existing repository/controller expose unpaged lists. |
| Safe delete | NOT IMPLEMENTED | Current service physically deletes row/file and calls RAG. |
| Real frontend/backend integration | PARTIAL (legacy only) | Existing API client calls legacy endpoints; no target paged API. |
| Database mapping and migrations | BLOCKED | No migration tool/baseline or deployed schema export. |
| Backend tests | NOT VERIFIED | No tests were run in this remote source review. |
| Frontend component/API tests | NOT IMPLEMENTED | No frontend test runner/script or test files were found in the inspected tree. |
| Upload excluded from PI.1 | CONFIRMED | No upload changes made. |
| Production database unchanged | CONFIRMED | No database connection or DDL was executed. |

## 8. Change record

This task adds this implementation report only. No backend source, frontend source, dependency manifest, migration, Docker configuration, or production database was changed.

**Final status: BLOCKED — awaiting B1 (schema-only export and sanitized inventory), then B2/B3 approval before implementation can safely proceed.**
