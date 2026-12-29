# P1.9 — Phase 1 Database Design

> **Status:** DESIGN PROPOSAL — no entity, migration, database or runtime code was changed by this task.  
> **Branch:** `feature/phase-1-document-management`  
> **Scope:** PostgreSQL relational schema for Document Management, immutable versions, processing jobs/results and extracted assets.  
> **Compatibility rule:** extend the existing schema; do not create parallel Workspace, Member, Document or Job tables.

## 1. Executive Summary

### 1.1 Decisions

1. PostgreSQL remains the sole source of truth for business metadata, access relationships, document/version lifecycle and durable processing-job state.
2. Reuse `workspaces`, `workspace_members`, `documents`, `rag_documents`, `rag_document_chunks` and `rag_ingest_jobs`. Do not create duplicate `workspaces`, `workspace_members`, `documents` or `processing_jobs` tables.
3. Add `document_versions` because the current Document entity has no immutable file-version history.
4. Add `document_assets` as the required relational catalog for immutable derived objects. A NORMALIZED_DOCUMENT is an asset_type in this catalog; MVP does not create a separate processing_results table. Object Storage owns bytes; Spring owns catalog rows and result_asset_id.
5. Do not add a separate `document_metadata` EAV table. Add bounded `metadata jsonb` to `documents`; promote frequently filtered/sorted attributes to typed columns only when justified.
6. Do not add a separate `processing_results` table in the MVP. The result of one processing execution is represented by immutable result/manifest asset rows plus result summary/reference fields on the existing `rag_ingest_jobs` row. This avoids a second result catalog with duplicated job/version ownership.
7. Extend `rag_ingest_jobs` as the canonical ProcessingJob record. Preserve its current string primary key for compatibility; do not replace it with a new UUID table.
8. Add `job_events` for bounded append-only lifecycle history. Do not persist every progress tick.
9. Keep original files, normalized JSON, extracted binaries and large parser outputs out of PostgreSQL. Store bytes in private Object Storage; PostgreSQL stores references, checksums, sizes, types and lifecycle metadata.
10. Keep Hibernate schema auto-update out of production. Introduce versioned Flyway migrations only after a controlled baseline of the existing database.

### 1.2 Important verification boundary

This design inspected the repository branch and source-controlled architecture/schema descriptions, including the JPA entities under `backend/src/main/java/com/knowledgehub/entity`, `application.properties`, `backend/pom.xml` and P0/P1 architecture documents.

- Observed: Spring Boot 3.4.5, Java 21, Spring Data JPA, PostgreSQL driver and Hibernate `ddl-auto=update` default.
- Observed: entity classes exist for `Document`, `Workspace`, `WorkspaceMember`, `RagDocument`, `RagDocumentChunk` and `RagIngestJob`.
- Observed: the checked-in `backend/src/main/resources` contains `application.properties`; no Flyway/Liquibase migration directory or SQL schema file was found there.
- Observed from P0.4: the current schema was previously inspected and documented, including missing foreign keys and duplicate document projections.
- Not verified in this task: a live PostgreSQL catalog, production data volume, exact constraint/index state in a deployed database, or migration history outside the repository.

**Before implementation, export the actual deployed schema** (for example, `pg_dump --schema-only`) and compare it with JPA metadata and this document. A source-code review is not a substitute for checking the live catalog.

## 2. Existing Schema Inventory

### 2.1 Tables to reuse

| Existing table | Current responsibility | Phase 1 decision |
|---|---|---|
| `users` | User identity and global role | Reuse; no Phase 1 replacement |
| `workspaces` | Workspace metadata and owner | Reuse; workspace remains an existing aggregate |
| `workspace_members` | User membership and role per workspace | Reuse; preserve unique workspace/user pair |
| `documents` | User-facing document metadata/status and Workspace FK | Extend additively; preserve every existing UUID |
| `rag_documents` | Legacy RAG catalog/status/checksum projection keyed by Document ID | Reconcile as a legacy/current-index projection; do not treat as a second Document |
| `rag_document_chunks` | Chunk text and citation metadata | Extend with immutable version lineage; preserve existing chunk IDs |
| `rag_ingest_jobs` | Existing ingest job state/progress/retry counters | Evolve into canonical ProcessingJob; preserve string IDs |
| `chat_session_attachments` | Existing references from sessions to Documents | Preserve; no parallel attachment table |

### 2.2 Current source facts and gaps

| Entity/table | Verified source shape | Database concern |
|---|---|---|
| `documents` | UUID PK; `workspace_id` non-null Workspace relation; filename, file type/size, local `storage_path`, course code, DocumentStatus, chunk count, created_at | No immutable version relation, checksum, created_by, updated_at, archive/delete timestamps or optimistic row version in the entity |
| `workspaces` | UUID PK; owner FK to users; name, description, hub, appearance, pinned/archived flags and timestamps | Reuse as-is for P1; do not create a second workspace model |
| `workspace_members` | UUID PK; Workspace and User FKs; role; joined_at; unique `(workspace_id,user_id)` | Reuse; enforce role policy in application authorization |
| `rag_documents` | UUID `document_id` PK; nullable varchar workspace_id; filename/source_path/checksum/status/job_id/chunk_count/metadata/timestamps | Logical Document link is not a declared FK; workspace type differs from UUID; duplicated fields can drift |
| `rag_document_chunks` | String chunk_id PK; UUID document_id; chunk_index/content/page/section/checksum/metadata; unique document/index | No FK to Document/RAG catalog and no immutable DocumentVersion reference |
| `rag_ingest_jobs` | String ID (max 64); nullable document_id; source_path/checksum/status/progress/error/total_chunks/attempts/max_attempts/metadata/timestamps | No Workspace or DocumentVersion FK, no lease/fencing, no durable idempotency scope or result reference |
| Schema management | Hibernate `ddl-auto=update` | No versioned migration history found in checked-in resources |

**Do not infer** that the P0.4 schema description is an exact production catalog. It is the current source-informed baseline and must be reconciled with the deployed PostgreSQL catalog before applying DDL.

## 3. Target Data Ownership

| Data | Canonical store | Owner / writer | Notes |
|---|---|---|---|
| User, Workspace, WorkspaceMember | PostgreSQL | Spring Boot | Existing relational records |
| Document metadata and lifecycle | PostgreSQL `documents` | Spring Boot | One user-facing Document per logical source |
| Immutable source version metadata | PostgreSQL `document_versions` | Spring Boot | One row per accepted binary version |
| Original binary | Private Object Storage | Spring FileStoragePort | Immutable object per DocumentVersion |
| Extracted images/tables/previews/OCR text | Private Object Storage + `document_assets` catalog | Python produces; Spring validates/registers metadata | Asset bytes are derived and rebuildable |
| NormalizedDocument JSON | Private Object Storage + `document_assets` row with type NORMALIZED_DOCUMENT | Python produces; Spring owns reference/access policy | Immutable artifact, versioned by schema and processing execution |
| Chunk text/citation lineage | PostgreSQL `rag_document_chunks` | Spring catalog API | Derived, tied to exact DocumentVersion |
| Vector embeddings | Qdrant/FAISS | Python | Derived/rebuildable; never duplicate vectors in PostgreSQL |
| BM25 index and embedding cache | RAG service local/index storage | Python | Derived/rebuildable; not business source of truth |
| ProcessingJob state | PostgreSQL `rag_ingest_jobs` | Spring Boot | Python claims/executes; cannot independently own canonical state |
| Job lifecycle history | PostgreSQL `job_events` | Spring Boot | Bounded event history; no verbose parser logs |
| Parser logs and diagnostics | Structured application logs / configured log backend | Python and Spring | Not stored as unbounded text in relational rows |
| Cleanup intent | PostgreSQL `outbox_events` | Spring Boot | Durable asynchronous object/vector cleanup |

### 3.1 Persistence rules

- PostgreSQL stores IDs, relationships, state, small JSON metadata, checksums, timestamps and opaque storage references.
- Object Storage stores original bytes, normalized JSON artifacts, page previews, extracted images, tables and OCR/layout payloads too large or independently downloadable.
- Vector stores hold embeddings and retrieval payloads; the chunk catalog remains relational.
- Job rows store only bounded progress, error codes/messages, small options, and result/manifest references.
- Never store absolute filesystem paths or bucket credentials in public DTOs. `storage_path` is a legacy-only field during migration.
- Object keys are server-generated, opaque and immutable. Do not include email, filename, title, prompt or other PII in keys.

## 4. Target ERD

The ERD shows existing tables and proposed extensions. A relationship marked as a normal FK is intended to be enforced in PostgreSQL after backfill and validation. `rag_documents` is explicitly a legacy projection.

~~~mermaid
erDiagram
    USERS ||--o{ WORKSPACES : owns
    USERS ||--o{ WORKSPACE_MEMBERS : joins
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : has
    WORKSPACES ||--o{ DOCUMENTS : contains
    USERS ||--o{ DOCUMENTS : creates
    DOCUMENTS ||--|{ DOCUMENT_VERSIONS : versions
    DOCUMENTS ||--o| RAG_DOCUMENTS : legacy_projection
    DOCUMENT_VERSIONS ||--o{ RAG_INGEST_JOBS : processed_by
    DOCUMENTS ||--o{ RAG_INGEST_JOBS : legacy_document_link
    WORKSPACES ||--o{ RAG_INGEST_JOBS : scopes
    RAG_INGEST_JOBS ||--o{ JOB_EVENTS : records
    DOCUMENT_VERSIONS ||--o{ DOCUMENT_ASSETS : produces
    RAG_INGEST_JOBS ||--o{ DOCUMENT_ASSETS : generated_by
    DOCUMENT_VERSIONS ||--o{ RAG_DOCUMENT_CHUNKS : chunked_as
    DOCUMENTS ||--o{ RAG_DOCUMENT_CHUNKS : legacy_document_link
    WORKSPACES ||--o{ OUTBOX_EVENTS : cleanup_scope

    USERS {
      uuid id PK
      varchar email UK
    }
    WORKSPACES {
      uuid id PK
      uuid owner_id FK
    }
    WORKSPACE_MEMBERS {
      uuid id PK
      uuid workspace_id FK
      uuid user_id FK
      varchar role
    }
    DOCUMENTS {
      uuid id PK
      uuid workspace_id FK
      uuid created_by FK
      uuid current_version_id
      varchar status
      jsonb metadata
      timestamptz deleted_at
    }
    DOCUMENT_VERSIONS {
      uuid id PK
      uuid document_id FK
      uuid workspace_id FK
      int version_number
      char checksum_sha256
      varchar storage_key
      bigint size_bytes
    }
    RAG_DOCUMENTS {
      uuid document_id PK
      uuid workspace_id FK
      varchar status
      char checksum
    }
    RAG_DOCUMENT_CHUNKS {
      varchar chunk_id PK
      uuid document_id FK
      uuid document_version_id FK
      int chunk_index
      text content
    }
    RAG_INGEST_JOBS {
      varchar id PK
      uuid workspace_id FK
      uuid document_id FK
      uuid document_version_id FK
      varchar status
      varchar idempotency_key_hash
      varchar result_asset_id
    }
    JOB_EVENTS {
      uuid id PK
      varchar job_id FK
      varchar event_type
      timestamptz occurred_at
    }
    DOCUMENT_ASSETS {
      uuid id PK
      uuid document_version_id FK
      varchar job_id FK
      varchar asset_type
      varchar storage_key
    }
    OUTBOX_EVENTS {
      uuid id PK
      uuid workspace_id
      varchar event_type
      timestamptz published_at
    }
~~~

**ERD notes**

- The current-version relation is represented by `documents.current_version_id`. The application must verify that the selected version belongs to the same Document. A composite FK can be added after the initial additive migration if the deployed PostgreSQL version/schema and migration ordering support the chosen deferred constraint safely.
- `rag_documents` remains a compatibility projection during transition. Its status/checksum must not become a second independent Document lifecycle.
- `rag_document_chunks` keeps the existing `document_id` for compatibility and gains `document_version_id` for exact-version citations.
- `document_assets` records one row per immutable derived object. A NORMALIZED_DOCUMENT is an asset type, not a separate result table.
- `outbox_events` is a generic durable cleanup/integration intent table; it is not a second job queue.

## 5. Table Specifications

Notation: **PK** primary key, **FK** foreign key, **UQ** unique constraint, **IDX** index. All timestamp columns use `timestamptz` and UTC instants. New UUIDs are generated by the application unless stated otherwise.

### 5.1 Existing tables — reuse and extend

#### `users` — EXISTING / REUSE

- PK: `id uuid`.
- UQ: existing unique `email`; retain it.
- Phase 1 changes: none.
- FK behavior: Workspace ownership/member references should use RESTRICT/NO ACTION on user deletion; account deactivation is preferred over physical deletion.
- Optional future improvement: case-insensitive email uniqueness only after checking and resolving existing case-variant duplicates. Not a P1 requirement.

#### `workspaces` — EXISTING / REUSE

- PK: `id uuid`.
- FK: `owner_id -> users.id NOT NULL`.
- Phase 1 changes: none.
- Preserve existing `archived` flag; it is not a substitute for Document archive/delete state.
- Physical deletion should be restricted while Documents, Jobs, Assets or cleanup work remain. Workspace removal is an explicit retention workflow, not a cascading delete from a user row.

#### `workspace_members` — EXISTING / REUSE

- PK: `id uuid`.
- FK: `workspace_id -> workspaces.id NOT NULL`; `user_id -> users.id NOT NULL`.
- UQ: `(workspace_id,user_id)` (already represented by the JPA entity).
- Role remains the existing enum-as-string column.
- No new membership table and no duplicated `workspace_users` table.
- Delete membership with RESTRICT/NO ACTION from Workspace/User; membership removal is an explicit row delete and must not delete documents.

#### `documents` — EXISTING / ADDITIVE EXTENSION

Preserve every existing `id`, `workspace_id`, `filename`, status and compatibility fields. Add:

| Column | Type | Nullability / default | Purpose |
|---|---|---|---|
| `created_by` | uuid | NULL for legacy rows; required for new uploads | Actor who created the logical Document |
| `title` | varchar(255) | NULL during backfill; required for new rows | User-facing display title |
| `description` | text | NULL | Optional description |
| `metadata` | jsonb | NOT NULL DEFAULT '{}' | Bounded custom metadata; not an EAV table |
| `current_version_id` | uuid | NULL during backfill | Pointer to current immutable source version |
| `archived_at` | timestamptz | NULL | Reversible archive state |
| `deleted_at` | timestamptz | NULL | Soft-delete marker |
| `updated_at` | timestamptz | Backfill from created_at, then NOT NULL | Metadata/lifecycle modification time |
| `row_version` | bigint | NOT NULL DEFAULT 0 | Optimistic locking |

Existing `storage_path` remains nullable and legacy-only until all current file objects have been copied/verified and every reader uses a storage adapter. Existing `filename` remains the original filename for compatibility; `title` is display metadata. Do not repurpose filename as a mutable title.

Rules:
- `workspace_id` is immutable after creation. Moving a Document between Workspaces is a separate audited operation and is not part of P1.
- `current_version_id` may be NULL only during legacy backfill or for a draft that has no accepted binary. New accepted uploads must point to a committed version.
- `deleted_at` and `archived_at` are independent. Archive is reversible; delete is retention-governed.
- Do not allow client updates to status, chunk_count, storage_path, checksum or current_version_id.
- Keep the existing Document status column for compatibility; canonical target values are ACTIVE, ARCHIVED, DELETED only. Processing status is a projection from Jobs and must never be persisted as Document.status. Migrate legacy enum values only after all consumers are updated.

#### `rag_documents` — EXISTING / LEGACY PROJECTION

Preserve the shared `document_id` primary key. Additive changes:

| Column | Type | Nullability / default | Purpose |
|---|---|---|---|
| `workspace_id` | uuid | NULL during backfill, then NOT NULL for valid rows | Replace varchar workspace reference |
| `document_version_id` | uuid | NULL for legacy projection | Version currently represented by this RAG projection |
| `updated_at` | timestamptz | Existing | Retain |
| `metadata_json` | jsonb | Migration staged; retain text until conversion verified | Small structured projection metadata |

Constraints after backfill:
- FK `document_id -> documents.id` (1:0/1 projection; ON DELETE RESTRICT while legacy cleanup is pending).
- FK `workspace_id -> workspaces.id`.
- FK `document_version_id -> document_versions.id` (nullable for old records until migrated).
- Do not add a second unique Document/checksum catalog here. Content deduplication belongs to immutable source version admission and must not leak cross-workspace existence.
- Treat filename, course_code and chunk_count as legacy duplicated projections. Stop writing duplicate fields where they can be derived from `documents` or `rag_document_chunks`; remove only in a later compatibility release.

#### `rag_document_chunks` — EXISTING / VERSION LINEAGE EXTENSION

Preserve string `chunk_id` PK, content and old citation compatibility. Add:

| Column | Type | Nullability / default | Purpose |
|---|---|---|---|
| `document_version_id` | uuid | NULL during backfill | Exact immutable source version |
| `workspace_id` | uuid | NULL during backfill; NOT NULL after valid backfill if tenant filtering requires direct scope | Tenant-scoped filtering and integrity |
| `source_block_ids` | jsonb | NULL | Normalized block provenance, only if required by citation contract |
| `source_locator` | jsonb | NULL | Format-neutral page/slide/sheet/section/cell location |

Constraints:
- FK `document_id -> documents.id` or to the selected canonical document projection, after orphan rows are classified.
- FK `document_version_id -> document_versions.id`, nullable only for legacy rows during transition.
- Unique target key `(document_version_id, chunk_index)`.
- The current unique `(document_id,chunk_index)` must be removed only after all writers/readers are version-aware; otherwise the old constraint blocks the same chunk index in a later version.
- Keep `chunk_id` stable for existing chat citations. Re-ingestion of a new version creates new chunk IDs; do not overwrite historical chunk rows in place.

#### `rag_ingest_jobs` — EXISTING / CANONICAL PROCESSING JOB

Preserve the existing string `id varchar(64)`. Do not create `processing_jobs` or `application_jobs` in Phase 1.

Add:

| Column | Type | Nullability / default | Purpose |
|---|---|---|---|
| `workspace_id` | uuid | NULL for legacy rows; required for new Jobs | Authorization/query scope |
| `document_version_id` | uuid | NULL for legacy rows; required for document processing | Exact input version |
| `job_type` | varchar(80) | NOT NULL DEFAULT 'document.process' after backfill | Handler operation |
| `job_version` | integer | NOT NULL DEFAULT 1 | Worker payload contract |
| `stage` | varchar(60) | NULL | Current pipeline stage |
| `available_at` | timestamptz | NOT NULL DEFAULT now() | Earliest claim time |
| `deadline_at` | timestamptz | NULL | Optional absolute deadline |
| `lease_owner` | varchar(120) | NULL | Current worker identity |
| `lease_token_hash` | varchar(128) | NULL | Fencing token hash; never return to browser |
| `lease_expires_at` | timestamptz | NULL | Claim expiry |
| `cancel_requested_at` | timestamptz | NULL | Cooperative cancellation intent |
| `idempotency_operation` | varchar(40) | NULL for legacy rows | UPLOAD_INITIAL, UPLOAD_VERSION, REPROCESS or RETRY |
| `idempotency_key_hash` | varchar(128) | NULL for legacy rows | Hashed client operation key |
| `request_fingerprint` | char(64) | NULL for legacy rows | Normalized request fingerprint |
| `requested_by` | uuid | NULL for legacy/system jobs | Requesting user |
| `result_asset_id` | uuid | NULL until success | NORMALIZED_DOCUMENT/manifest asset reference |
| `result_metadata` | jsonb | NOT NULL DEFAULT '{}' | Bounded result summary/warnings/counts |
| `error_code` | varchar(100) | NULL | Stable error classification |
| `replay_of_job_id` | varchar(64) | NULL | New replay Job links to prior Job |

Keep existing `status`, `progress`, `attempts`, `max_attempts`, `error`, `total_chunks`, timestamps and metadata during transition. Add a controlled canonical status mapping in the application:
- QUEUED → QUEUED
- RUNNING → RUNNING
- SUCCEEDED → COMPLETED
- FAILED → FAILED
- DELETED → preserve legacy meaning until classified; do not blindly convert to CANCELLED.

Job state machine values are PENDING, QUEUED, RUNNING, RETRYING, COMPLETED, FAILED, CANCELLED. If the current enum constraint/type cannot store these strings, migrate the Job column safely to varchar before enabling the new writer. Document lifecycle remains ACTIVE, ARCHIVED, DELETED.

New-job integrity:
- FK `workspace_id -> workspaces.id`.
- FK `document_id -> documents.id` for document jobs (nullable only for explicitly supported non-document jobs).
- FK `document_version_id -> document_versions.id` for document processing.
- FK `requested_by -> users.id` (nullable for system-created jobs).
- FK `replay_of_job_id -> rag_ingest_jobs.id` (nullable).
- Unique idempotency scope on `(workspace_id, requested_by, idempotency_operation, idempotency_key_hash)` for non-null key hashes. Use a partial unique index for new idempotent jobs; legacy rows with NULL values remain valid.
- Validate that document_id, document_version_id and workspace_id all describe the same persisted Document/Version before accepting or completing a Job.

The current `source_path` remains legacy-only. The worker must resolve the source by exact `document_version_id` through an authorized short-lived read capability; it must not load “latest version” or rely on a container-local absolute path.

### 5.2 New table — `document_versions`

**CREATE — REQUIRED**

One row represents one accepted immutable source binary version.

| Column | Type | Nullability / constraint | Description |
|---|---|---|---|
| `id` | uuid | PK | Version ID |
| `document_id` | uuid | FK NOT NULL | Parent logical Document |
| `workspace_id` | uuid | FK NOT NULL | Denormalized tenant scope, immutable |
| `version_number` | integer | NOT NULL, CHECK > 0 | 1-based sequence per Document |
| `original_filename` | varchar(255) | NOT NULL | Sanitized original filename |
| `media_type` | varchar(127) | NOT NULL | Server-detected media type |
| `extension` | varchar(20) | NULL | Normalized extension |
| `size_bytes` | bigint | NOT NULL, CHECK >= 0 | Actual stored bytes |
| `checksum_sha256` | char(64) | NOT NULL | SHA-256 hex digest |
| `storage_provider` | varchar(30) | NOT NULL | Adapter identifier, e.g. local/s3 |
| `storage_key` | varchar(1024) | NOT NULL | Opaque immutable object key |
| `created_by` | uuid | FK NULL for legacy | User who uploaded the version |
| `created_at` | timestamptz | NOT NULL | Immutable acceptance time |
| `retention_until` | timestamptz | NULL | Earliest eligible purge time |
| `row_version` | bigint | NOT NULL DEFAULT 0 | Optimistic update for lifecycle-only fields if needed |

Constraints:
- PK `id`.
- UQ `(document_id,version_number)`.
- UQ `(storage_provider,storage_key)`.
- FK `document_id -> documents.id ON DELETE RESTRICT` during retention; hard purge explicitly removes children after retention checks.
- FK `workspace_id -> workspaces.id ON DELETE RESTRICT`.
- FK `created_by -> users.id ON DELETE SET NULL`.
- CHECK `version_number > 0`, `size_bytes >= 0`, checksum matches 64 hexadecimal characters.
- The immutable content fields (`checksum_sha256`, `storage_key`, `size_bytes`, `media_type`, `original_filename`) cannot be updated after insertion. Lifecycle/retention fields may be changed through a controlled service.

Current version:
- `documents.current_version_id` points to the current version.
- Version promotion and pointer update happen in one DB transaction under a lock on the Document row.
- The application validates `version.document_id == document.id`. A composite FK can strengthen this later; do not add a fragile circular FK without testing migration and delete semantics.

Deduplication:
- Do not add global unique `checksum_sha256`. The same bytes may legitimately exist in different Workspaces.
- Optional same-workspace content dedup may use a partial unique/indexed lookup over active versions only after product semantics, retention and privacy behavior are approved. Dedup must not disclose whether another tenant owns matching bytes.
- Request idempotency and content deduplication are separate mechanisms.

### 5.3 New table — `document_assets`

**CREATE — REQUIRED FOR P1.5 OUTPUT**

One row represents one immutable derived object produced for a specific version and processing Job. IDs are UUIDs serialized as opaque strings in normalized JSON and API payloads. This table is the asset catalog; it is not a place to store binary bytes.

| Column | Type | Nullability / constraint | Description |
|---|---|---|---|
| `id` | uuid | PK | Asset ID |
| `workspace_id` | uuid | FK NOT NULL | Tenant scope |
| `document_id` | uuid | FK NOT NULL | Logical Document |
| `document_version_id` | uuid | FK NOT NULL | Exact source version |
| `job_id` | varchar(64) | FK NOT NULL | Producing ProcessingJob |
| `asset_type` | varchar(40) | NOT NULL | NORMALIZED_DOCUMENT, EXTRACTED_IMAGE, TABLE, PAGE_PREVIEW, OCR_TEXT, THUMBNAIL, etc. |
| `ordinal` | integer | NOT NULL DEFAULT 0, CHECK >= 0 | Stable ordering within job/type |
| `storage_provider` | varchar(30) | NOT NULL | Storage adapter |
| `storage_key` | varchar(1024) | NOT NULL | Opaque private object key |
| `media_type` | varchar(127) | NOT NULL | Detected/generated MIME type |
| `size_bytes` | bigint | NOT NULL, CHECK >= 0 | Object size |
| `checksum_sha256` | char(64) | NOT NULL | Object integrity |
| `metadata` | jsonb | NOT NULL DEFAULT '{}' | Page, dimensions, caption, table shape, schema version, etc. |
| `created_at` | timestamptz | NOT NULL | Catalog creation time |
| `deleted_at` | timestamptz | NULL | Soft-delete/cleanup lifecycle |

Constraints:
- FK `workspace_id -> workspaces.id ON DELETE RESTRICT`.
- FK `document_id -> documents.id ON DELETE RESTRICT`.
- FK `document_version_id -> document_versions.id ON DELETE RESTRICT`.
- FK `job_id -> rag_ingest_jobs.id ON DELETE RESTRICT`.
- UQ `(job_id,asset_type,ordinal)`.
- UQ `(storage_provider,storage_key)`.
- CHECK `ordinal >= 0`, `size_bytes >= 0`, checksum format.
- Application invariant: asset.document_id/workspace_id must match the referenced DocumentVersion and Job. Do not trust IDs supplied by Python without verifying the complete tuple.

Normalized output:
- Store the P1.4 NormalizedDocument JSON as an immutable object.
- Register it as `asset_type = NORMALIZED_DOCUMENT` with `metadata.schemaVersion`, `normalizedDocumentId`, `pipelineVersion`, `sourceChecksumSha256` and `manifestChecksumSha256`.
- Store the resulting asset ID in `rag_ingest_jobs.result_asset_id`.
- This design intentionally avoids a second `processing_results` table in the MVP. Spring validates the worker manifest, verifies object checksum/size/media type and the Workspace/Document/Version/Job tuple, then registers the `document_assets` row and `result_asset_id` in one DB transaction before Job COMPLETED.

### 5.4 New table — `job_events`

**CREATE — REQUIRED FOR JOB HISTORY**

Append-only history for meaningful lifecycle and stage events.

| Column | Type | Nullability / constraint | Description |
|---|---|---|---|
| `id` | uuid | PK | Event ID |
| `job_id` | varchar(64) | FK NOT NULL | Existing Job ID |
| `event_type` | varchar(60) | NOT NULL | JOB_ACCEPTED, JOB_CLAIMED, STAGE_STARTED, RETRY_SCHEDULED, etc. |
| `status` | varchar(24) | NULL | Status snapshot |
| `stage` | varchar(60) | NULL | Stage snapshot |
| `attempt_number` | integer | NULL | Attempt snapshot |
| `actor_type` | varchar(20) | NOT NULL | USER, SYSTEM, WORKER |
| `worker_id` | varchar(120) | NULL | Internal worker identity; never public |
| `request_id` | uuid | NULL | Per-HTTP request identifier (P1.13) |
| `correlation_id` | varchar(100) | NULL | Optional multi-Job workflow/batch correlation; not requestId or traceId |
| `safe_metadata` | jsonb | NOT NULL DEFAULT '{}' | Bounded safe metadata; no secrets or file content |
| `occurred_at` | timestamptz | NOT NULL | Event time |

Constraints:
- FK `job_id -> rag_ingest_jobs.id ON DELETE RESTRICT`.
- Append-only: application role may INSERT/SELECT; normal service path must not UPDATE/DELETE.
- Do not persist every percentage update. Keep latest progress on the Job row; record stage transitions, retry, lease expiry, cancellation and terminal state.

### 5.5 New table — `outbox_events`

**CREATE — REQUIRED FOR DURABLE CLEANUP**

| Column | Type | Nullability / constraint | Description |
|---|---|---|---|
| `id` | uuid | PK | Outbox event ID |
| `workspace_id` | uuid | NULL; FK when present | Tenant context |
| `aggregate_type` | varchar(50) | NOT NULL | DOCUMENT, DOCUMENT_VERSION, ASSET, WORKSPACE |
| `aggregate_id` | varchar(80) | NOT NULL | Aggregate identity |
| `event_type` | varchar(80) | NOT NULL | OBJECT_DELETE_REQUESTED, VECTOR_DELETE_REQUESTED, etc. |
| `payload` | jsonb | NOT NULL DEFAULT '{}' | Opaque object/vector refs and bounded metadata |
| `created_at` | timestamptz | NOT NULL | Created in same DB transaction as cleanup intent |
| `available_at` | timestamptz | NOT NULL DEFAULT now() | Earliest dispatch time |
| `published_at` | timestamptz | NULL | Completed/acknowledged time |
| `attempts` | integer | NOT NULL DEFAULT 0 | Delivery attempts |
| `last_error_code` | varchar(100) | NULL | Safe failure code |

Constraints and behavior:
- FK `workspace_id -> workspaces.id` may be nullable to preserve cleanup records after a workspace is soft-deleted; hard workspace purge must wait for all related cleanup events.
- Partial index on pending rows: `WHERE published_at IS NULL`.
- Cleanup consumers must be idempotent. Deleting an already absent object/vector is success.
- This table is not a replacement for `rag_ingest_jobs`; job execution and cleanup delivery have different lifecycle semantics.

### 5.6 No new `document_metadata` table

Use `documents.metadata jsonb` for bounded optional metadata. Add typed columns for values used in filtering, sorting, joins, uniqueness or authorization. Do not introduce an EAV table until there is a demonstrated requirement for independently versioned metadata schemas, per-key governance or heavy cross-document metadata queries.

### 5.7 No new `processing_results` table in MVP

Processing output is represented by:
- `rag_ingest_jobs.result_asset_id` and bounded `result_metadata`.
- `document_assets` rows for normalized output and extracted artifacts.
- `rag_document_chunks` for searchable/citable chunk text and source lineage.

This is sufficient for one immutable output manifest per processing Job. If a later workflow produces multiple result records with independent lifecycle/query requirements, introduce a result aggregate then; do not create a table just to mirror a JSON object.

## 6. Index and Constraint Strategy

### 6.1 Required indexes

| Table | Index / constraint | Purpose |
|---|---|---|
| `workspace_members` | Existing UQ `(workspace_id,user_id)` | One membership per user/workspace |
| `documents` | `(workspace_id, deleted_at, archived_at, updated_at DESC)` | Library listing and active filter |
| `documents` | `(workspace_id,status,updated_at DESC)` | Status-filtered library |
| `documents` | `(workspace_id,created_at DESC)` | Recent documents if query plan justifies |
| `documents` | `(current_version_id)` where not null | Version pointer FK lookup |
| `document_versions` | UQ `(document_id,version_number)` | Prevent duplicate version sequence |
| `document_versions` | `(document_id,version_number DESC)` | Version history |
| `document_versions` | UQ `(storage_provider,storage_key)` | One catalog owner per original object |
| `document_versions` | `(workspace_id,checksum_sha256)` | Tenant-scoped duplicate lookup; non-unique initially |
| `document_assets` | `(document_version_id,asset_type,created_at DESC)` | Version asset listing |
| `document_assets` | UQ `(job_id,asset_type,ordinal)` | Stable per-job asset ordering |
| `document_assets` | UQ `(storage_provider,storage_key)` | One catalog owner per derived object |
| `rag_document_chunks` | UQ `(document_version_id,chunk_index)` after cutover | Version-scoped chunk order |
| `rag_document_chunks` | `(document_version_id,chunk_index)` | Version retrieval/citation |
| `rag_document_chunks` | `(workspace_id,document_version_id)` if tenant filtering is direct | Tenant-scoped lookup; verify query plan |
| `rag_ingest_jobs` | `(status,available_at,created_at)` | Worker claim queue |
| `rag_ingest_jobs` | `(workspace_id,created_at DESC)` | Workspace Job history |
| `rag_ingest_jobs` | `(document_version_id,created_at DESC)` | Version processing history |
| `rag_ingest_jobs` | Partial UQ on idempotency scope/key hash | Prevent concurrent duplicate submission |
| `rag_ingest_jobs` | `(lease_expires_at)` WHERE status = 'RUNNING' | Lease recovery scan |
| `job_events` | `(job_id,occurred_at,id)` | Ordered Job timeline |
| `outbox_events` | `(available_at,created_at)` WHERE published_at IS NULL | Cleanup dispatch |

Avoid speculative GIN indexes on every JSONB column. Add a GIN or expression index only for a real query pattern and after measuring selectivity/storage cost.

### 6.2 Partial unique idempotency index

The intended uniqueness scope is:

`(workspace_id, requested_by, idempotency_operation, idempotency_key_hash)`

Apply only when the key hash is not NULL. For service/system operations, use a non-null service principal identity or an explicit actor scope; do not rely on nullable columns in a normal unique constraint because PostgreSQL treats NULL values as distinct by default.

Same key + same request fingerprint returns the original accepted resource/Job. Same key + different fingerprint returns HTTP 409. Content checksum dedup is independent.

### 6.3 Foreign key actions

| Relationship | Recommended action | Reason |
|---|---|---|
| Workspace → Document | RESTRICT | Workspace purge must not silently delete user content |
| User → Workspace owner | RESTRICT / account deactivation | Preserve ownership/audit |
| Workspace → WorkspaceMember | CASCADE only for explicit Workspace purge after retention checks | Membership is dependent, but Workspace purge is orchestrated |
| User → WorkspaceMember | RESTRICT or explicit membership removal | Do not cascade content |
| Document → DocumentVersion | RESTRICT during retention; explicit purge order | Preserve immutable source versions |
| DocumentVersion → DocumentAsset | RESTRICT during retention; explicit purge order | Cleanup must delete object before catalog row disappears |
| DocumentVersion → chunks | CASCADE only after citation retention policy is satisfied; otherwise explicit cleanup | Avoid breaking historical citations unexpectedly |
| Job → JobEvent | RESTRICT | Keep processing audit history |
| Job → DocumentAsset | RESTRICT | Keep result lineage |
| Job → replay Job | SET NULL or RESTRICT based on audit policy; prefer SET NULL only if parent purge is allowed | Preserve replay record where possible |
| Outbox → Workspace | Nullable/no hard FK for cleanup survival, or RESTRICT | Cleanup intent must survive soft/hard delete workflow |

Soft deletion is not a foreign-key action. It is a state transition and retention workflow.

## 7. Integrity and Concurrency Rules

### 7.1 Upload transaction boundary

Never hold a PostgreSQL transaction open while streaming a large upload or waiting for Python.

1. Authenticate and authorize the caller for the target Workspace with `document:upload` or `document:update`.
2. Allocate a server-generated uploadId and stream bytes to a private staging/quarantine key while computing actual SHA-256 and enforcing byte limits.
3. Validate detected media type/signature, extension, size, archive structure and file policy; reject before acceptance.
4. Promote/copy the validated object to a unique immutable version key. Do not expose this key to the client.
5. Begin a short Spring DB transaction: create/resolve Document, create immutable DocumentVersion, update `documents.current_version_id` under row lock, create `rag_ingest_jobs` with `idempotency_operation`, hashed Idempotency-Key, request fingerprint and exact version/workspace binding, and persist required audit/cleanup intent.
6. Commit and return 202 only after source durability and Document + Version + Job acceptance are committed.
7. If a concurrent same-key request wins the unique constraint, roll back the losing transaction, load the winning Job and compare fingerprints: same fingerprint returns the original accepted resource; different fingerprint returns 409. Clean the losing staged/promoted object.
8. If DB commit fails after object promotion, attempt idempotent compensation and rely on a bounded orphan sweeper over unreferenced uploadId-tagged objects for crash cases. Do not keep a DB transaction open during file streaming.
9. If worker polling is unavailable after commit, keep the Job QUEUED; database polling/recovery must discover it. Do not create a dispatch outbox solely for DB polling; outbox_events is for durable cleanup/integration intents.

A transfer reaching 100% is not equivalent to accepted processing. A 202 response is returned only after Document + Version + Job are durably committed.

### 7.2 Concurrent uploads and version numbering

- Lock the parent Document row using `SELECT ... FOR UPDATE` before allocating the next version number.
- Compute `next_version = max(version_number) + 1` while holding that lock.
- Enforce UQ `(document_id,version_number)` as the final race guard.
- For a new logical Document, use the generated Document UUID and create version 1 in the same transaction.
- Two concurrent requests with the same Idempotency-Key must resolve to one canonical acceptance. The database unique constraint is authoritative; application check-then-insert alone is not safe.
- Two different upload requests to the same Document serialize version allocation. Both may be accepted as distinct versions; whichever transaction commits/promotes last becomes current according to the documented promotion policy.
- If content dedup is enabled, lock/unique-check only within the same Workspace and active retention policy.

### 7.3 Version consistency

Every processing operation binds to:

`(workspace_id, document_id, document_version_id, job_id, pipeline_version)`

- Worker reads exactly the referenced immutable version, never “latest”.
- Job completion verifies that the Job still owns the current valid lease and the result belongs to the same Workspace/Document/Version tuple.
- A late result for version 1 cannot overwrite version 2's current pointer or current processing projection.
- Historical versions remain addressable while retention permits.
- Reprocessing the same version creates a new Job; it does not mutate old Job or prior normalized artifacts.
- Chunk rows include DocumentVersion lineage. New version indexing must not delete old version chunks before the retention/citation policy allows it.

### 7.4 Atomic Job claim and lease fencing

Use a short PostgreSQL transaction and atomic row claim, e.g. `FOR UPDATE SKIP LOCKED` or a conditional UPDATE. The exact SQL is implementation work.

- Eligible rows: QUEUED or due RETRYING; `available_at <= now()`; not cancelled; deadline not expired.
- Claim changes status to RUNNING, increments attempts, writes lease owner/token hash/expiry and started timestamp.
- Worker callbacks must prove service identity and current lease token. Store only a hash of the random fencing token if practical; never expose it to the browser or logs.
- Heartbeat extends lease only if Job is RUNNING and token/worker match.
- Stale worker progress/result/failure callback returns conflict and cannot mutate state.
- Lease recovery requeues or fails according to attempt budget/deadline. It must invalidate the old lease first.
- Keep transactions short; never hold a row lock for parser/OCR execution.

### 7.5 Processing result commit

When Python finishes:
1. Write normalized JSON and derived objects to immutable object keys.
2. Validate manifest, checksums, sizes and exact version/job tuple.
3. In one Spring transaction, insert `document_assets`, insert/update chunk catalog through the backend-owned API, set `result_asset_id` and bounded `result_metadata` on the Job, append terminal `job_events`, and transition the Job.
4. Update the user-facing Document projection only if the result belongs to the intended current version and the Document is not deleted.
5. If the database transaction fails after object writes, those objects are orphans until cleanup reconciliation removes them. Never mark Job COMPLETED before relational references are committed and validated.

Object Storage and PostgreSQL do not share a distributed transaction. Use immutable objects, checksums, manifest validation and orphan cleanup rather than pretending there is atomic cross-store commit.

### 7.6 Soft delete and cleanup

- User DELETE sets `documents.deleted_at`, updates Document lifecycle and creates cleanup intent in one DB transaction. Return accepted/pending cleanup semantics; do not synchronously delete all objects in the HTTP request.
- Normal library, search, preview, download, RAG retrieval and new Job creation exclude deleted Documents.
- Existing RUNNING jobs receive cooperative cancellation; worker completion after deletion is rejected or stored as non-current output for controlled cleanup.
- Restore is allowed only within retention and if source objects are still retained.
- Physical purge is a separate privileged workflow after retention expiry, no active Job/lease, no legal hold and all required dependent data has been handled.
- Purge order: cancel/reconcile Jobs → delete vector/BM25 records → delete derived objects → delete original version objects → delete chunk/asset/version catalog rows → delete Document row.
- Each external deletion is idempotent and retried from durable cleanup intent.

### 7.7 Orphan asset cleanup

An object is an orphan if it exists in Object Storage but has no committed `document_versions` or `document_assets` reference, or its DB transaction failed before catalog commit.

- Write objects under a staging/pending prefix with server-generated IDs.
- Promote/register only after DB commit; where storage does not support atomic rename, immutable final keys plus a manifest/catalog commit are sufficient.
- A scheduled reconciler lists only the bounded staging namespace or consumes explicit cleanup intents; do not scan every tenant object on every request.
- Require a safety age/grace period before deletion to avoid racing an in-flight upload or processing run.
- Verify exact object key, checksum and tenant ownership before deletion.
- Record cleanup outcome and retry count; alert on repeated failures.
- Do not infer orphan status from missing vector entries alone; vector indexes are rebuildable derived data.

## 8. Migration Strategy

### 8.1 Migration goals

- Preserve every existing user, Workspace, membership, Document, chunk and Job ID.
- Do not drop `storage_path`, `source_path`, legacy status values or legacy API behavior until all readers/writers have moved.
- Prefer additive nullable columns, backfill, validation, then NOT NULL/unique/FK constraints.
- Use expand → migrate → contract releases. Avoid a one-shot destructive migration.
- Never run an unreviewed production migration through Hibernate `ddl-auto=update`.

### 8.2 Phase A — Baseline and preflight

1. Take a restorable database backup and verify a restore in a non-production environment.
2. Export the deployed schema and inventory all tables, columns, indexes, constraints, enum values, row counts and orphan references.
3. Compare live schema with JPA entities and P0.4 documentation. Resolve drift before writing Flyway baseline.
4. Measure existing Documents, RAG documents, chunks, Jobs, local files and file checksums.
5. Detect:
   - `rag_documents.document_id` with no matching `documents.id`;
   - `rag_documents.workspace_id` values that do not parse/match `documents.workspace_id`;
   - Jobs with missing Document or invalid source path;
   - chunks with no matching Document/RAG record;
   - duplicate or malformed checksums;
   - local files missing from disk or with size/checksum mismatch.
6. Produce a dry-run reconciliation report. Do not delete or rewrite records during preflight.
7. Decide the exact baseline version and DDL from the actual catalog; this document does not invent the current schema's full CREATE TABLE statements.

### 8.3 Phase B — Introduce versioned migration management

Current source defaults to Hibernate `ddl-auto=update` and no checked-in migration directory was found under Backend resources.

Target:
- Add Flyway PostgreSQL support in a separate implementation task.
- Create `backend/src/main/resources/db/migration`.
- Baseline existing installations at a deliberately chosen version after the schema has been reconciled. Do not enable automatic baseline-on-migrate blindly against an unknown database.
- For fresh databases, migrations create the full schema in order.
- For existing databases, the baseline marks the already-existing schema; subsequent migrations apply only additive changes.
- After the baseline and migration chain are verified, change production Hibernate mode to `validate` (or `none` where appropriate). Keep schema creation/update out of production startup.
- Local developer/test database bootstrap must use the same migration chain so drift is visible early.

Do not combine Flyway introduction, all schema additions and a destructive cleanup in one release.

### 8.4 Phase C — Expand schema

Example migration grouping (exact SQL versions/names are implementation decisions after baseline):

| Migration | Change | Compatibility |
|---|---|---|
| V2 | Add nullable Document columns: created_by, title, description, metadata, current_version_id, archived_at, deleted_at, updated_at, row_version | Existing rows remain readable |
| V3 | Create `document_versions` with nullable/backfill-compatible ownership fields and non-destructive indexes | No legacy data deleted |
| V4 | Add nullable version/workspace/idempotency/lease/result columns to `rag_ingest_jobs` | Existing string Job IDs preserved |
| V5 | Create `document_assets`, `job_events`, `outbox_events` | New writes behind feature flags |
| V6 | Add nullable `document_version_id` and `workspace_id` to `rag_document_chunks`; add version-aware indexes | Old chunk readers continue |
| V7 | Add nullable UUID workspace and version FK columns to `rag_documents`; keep legacy varchar field only if required for safe conversion | No in-place lossy cast |
| V8 | Add validated FKs/checks/partial unique indexes after backfill | Constraints are added only when data is clean |

For large tables, create indexes concurrently where supported and use separate non-transactional migration handling if required by Flyway/PostgreSQL. Validate generated SQL and deployment lock behavior first.

### 8.5 Phase D — Backfill

Backfill in bounded, restartable batches with checkpoints:

1. `documents.title = filename` when title is missing.
2. `documents.updated_at = created_at` when updated_at is missing.
3. Populate `created_by` only when a reliable uploader identity exists. Keep NULL for historical rows with unknown actor; never guess.
4. For each Document with a verified original file, create version 1 using the existing Document ID as the logical parent and a new UUID as the version ID. Compute checksum from the actual bytes; do not blindly copy a RAG checksum unless it is confirmed to describe the same exact bytes.
5. Set `documents.current_version_id` only after the new version object is durable and its checksum/size are verified.
6. Map existing `rag_documents.workspace_id` from the authoritative `documents.workspace_id` relation, not by trusting the legacy string.
7. Backfill `rag_documents.document_version_id` only when the RAG record can be proven to describe the exact version.
8. Backfill Job `workspace_id` and `document_version_id` only when the Job-to-Document/version relationship is deterministic. Otherwise mark for manual reconciliation; keep legacy NULL.
9. Backfill chunk `document_version_id` only if chunk provenance proves which source version produced it. If not, mark legacy/unversioned and reprocess under a new Job; do not assign a guessed version.
10. Preserve all original IDs, chunk IDs and Job IDs.

### 8.6 Phase E — Dual-read / controlled cutover

- Deploy code that reads both legacy and new representations, preferring version-aware fields when present.
- Write new uploads only through the new Document + DocumentVersion + Job transaction.
- Keep old `/api/documents/upload` and Python upload routes as adapters during client migration.
- New workers must receive exact DocumentVersion references and write result/asset references through Spring.
- Compare old and new read projections and counts; monitor missing storage references and failed callbacks.
- Enable new upload path for a small cohort first; expand only after integrity checks pass.
- Keep old fields and constraints until all deployed workers/clients have moved.

### 8.7 Phase F — Contract and cleanup

Only after a defined compatibility window and evidence:
- Make new-write fields NOT NULL where required.
- Validate and enforce FKs and CHECK constraints.
- Switch chunk uniqueness from `(document_id,chunk_index)` to `(document_version_id,chunk_index)` after every writer is version-aware.
- Stop writing `rag_documents` duplicated fields and old local `storage_path` references.
- Remove legacy Python upload path after traffic is zero and clients use Spring.
- Drop obsolete columns/constraints in a separate reviewed migration, not in the same release that stops writing them.
- Retain old status mapping until all clients and workers have stopped using legacy values.

### 8.8 Rollback strategy

- Application rollback must remain compatible with additive columns and nullable fields.
- Do not roll back by dropping populated version/asset/job tables.
- If new upload flow is disabled, old API adapters continue to serve legacy records; newly created versions remain intact and can be read by a compatibility adapter.
- If backfill is wrong, stop the job, restore from verified backup or run a forward corrective migration. Never delete data to make a migration pass.
- Destructive contract migrations require a separate release, verified backup and explicit approval.

## 9. Security, Tenant Isolation and Retention

- Every Document, Version, Job and Asset query is scoped by a Workspace resolved from the persisted resource relation and the authenticated principal.
- A caller-supplied Workspace ID is a target/filter, never proof of access.
- Add composite consistency checks in service layer for `workspace_id`, `document_id`, `document_version_id`, `job_id` and `asset_id`.
- Do not expose `storage_key`, `storage_path`, lease token, object-store credentials, raw parser stack trace or internal worker ID in public DTOs.
- Keep Object Storage private; stream through Spring or issue short-lived exact-object read capabilities to the worker.
- Use least-privilege database roles. Migration role may alter schema; application role should not.
- Retention applies separately to original binaries, normalized artifacts, extracted assets, chunks, vectors, Jobs and audit events.
- A Document soft delete must not immediately erase historical chat citation rows. A citation may resolve to “source unavailable” after authorized retention cleanup.
- Workspace deletion is blocked until retention, Jobs and outbox cleanup are complete.

## 10. Operational Query Patterns

Representative query patterns that indexes must support:

1. List active Documents in a Workspace ordered by updated_at, excluding archived/deleted.
2. Filter Workspace Documents by status and file type.
3. Read a Document's version history descending by version_number.
4. Resolve exact source version for a claimed Job.
5. Claim the next eligible Job with row-level concurrency control.
6. Read Job history ordered by occurred_at.
7. List assets for one exact DocumentVersion and asset type.
8. Find pending cleanup events by available_at.
9. Resolve chunks for a specific version and chunk index.

Use EXPLAIN (ANALYZE, BUFFERS) with representative tenant/data volumes before adding further indexes. Avoid over-indexing write-heavy Jobs/chunks.

## 11. Implementation Sequence and Acceptance Criteria

### P0 — Before migration coding

- [ ] Export and review actual deployed PostgreSQL schema.
- [ ] Confirm no existing Flyway/Liquibase history or external migration pipeline.
- [ ] Reconcile P0.4 schema notes with deployed constraints/indexes.
- [ ] Approve Document/DocumentVersion ownership and current-version policy.
- [ ] Approve retention and citation behavior.
- [ ] Workspace is the tenant/security boundary. Legacy Project/course IDs remain metadata or compatibility references only; no Project FK or Project=Workspace assumption is introduced until a data-verified mapping ADR exists.

### P1 — Schema and service implementation

- [ ] Establish Flyway baseline and production `ddl-auto=validate`.
- [ ] Add `document_versions`, `document_assets`, `job_events`, `outbox_events`.
- [ ] Extend `documents`, `rag_documents`, `rag_document_chunks`, `rag_ingest_jobs` additively.
- [ ] Add tenant, FK, unique, check and partial indexes after backfill.
- [ ] Implement immutable object storage and exact-version worker reads.
- [ ] Implement idempotent upload/version/job transaction and concurrent version allocation.
- [ ] Implement lease/fencing and atomic Job claim.
- [ ] Implement result/asset registration and orphan cleanup.

### Required tests

- [ ] Migration from a representative pre-Phase-1 database preserves all row IDs and counts.
- [ ] Fresh database can be created using migrations only.
- [ ] Duplicate membership and duplicate version numbers are rejected.
- [ ] Concurrent upload with same idempotency key creates one accepted version/Job.
- [ ] Concurrent distinct version uploads allocate unique monotonically increasing version numbers.
- [ ] A worker cannot read or complete a Job for another Workspace.
- [ ] A stale lease cannot update progress, assets, chunks or terminal state.
- [ ] Version 1 processing cannot overwrite current version 2.
- [ ] Soft delete hides normal reads and schedules cleanup without immediate data loss.
- [ ] Failed DB commit after object write is recoverable through orphan cleanup.
- [ ] Repeated cleanup is idempotent.
- [ ] Legacy API and citations remain functional during compatibility window.
- [ ] Rollback to the previous application release remains possible after additive migration.

## 12. Open Questions

| ID | Question | Default recommendation |
|---|---|---|
| DB-01 | What is the exact deployed schema and migration history? | Export catalog and reconcile before baseline; do not infer |
| DB-02 | Which object storage adapter is used in production? | Keep Local adapter for development; choose S3-compatible provider separately |
| DB-03 | What is the approved original/derived asset retention period? | No hard delete until policy is approved |
| DB-04 | Are legacy chunks reliably attributable to a specific source version? | Backfill only when provenance is provable; otherwise mark legacy and reprocess |
| DB-05 | Does a completed Job allow partial normalized output? | Store warnings/quality state; define completion policy in Job contract |
| DB-06 | Should content deduplication be enabled? | No global unique checksum; defer tenant-scoped dedup until privacy/product semantics are approved |
| DB-07 | Does Workspace hard deletion need to be supported in Phase 1? | No; soft archive/deletion plus retention workflow first |
| DB-08 | Do we need independent multiple ProcessingResult rows per Job? | No for MVP; revisit only with query/retention requirements |

## 13. Final Decision

**Phase 1 database design is additive and reuses the existing schema.**

Required new tables are:
- `document_versions` — immutable binary version catalog.
- `document_assets` — immutable derived asset/normalized artifact catalog.
- `job_events` — bounded append-only processing history.
- `outbox_events` — durable asynchronous cleanup intent.

Required existing-table extensions are:
- `documents` — metadata, current version, actor, archive/delete and optimistic locking.
- `rag_documents` — legacy projection reconciliation and version/workspace references.
- `rag_document_chunks` — exact DocumentVersion provenance.
- `rag_ingest_jobs` — canonical ProcessingJob state, version binding, idempotency, lease and result references.

Explicitly **not created**:
- `workspaces` / `workspace_members` duplicates.
- A second `documents` table.
- A second `processing_jobs` / `application_jobs` table.
- `document_metadata` EAV table.
- `processing_results` table in MVP.

No migration has been executed and no runtime behavior is claimed. The next implementation step is schema export + baseline verification, followed by reviewed additive Flyway migrations and migration tests.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
