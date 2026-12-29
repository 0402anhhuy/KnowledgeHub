# M0.11 — Parser Stage & Error Catalog

**Status:** Normative Phase 1 target catalog  
**Contract version:** 1.0.0  
**Applies to:** P1.3 Python processing, P1.5 OCR/layout/assets, P1.6 Job progress, P1.7 API responses, P1.8 React progress UI  
**Important:** Catalog definition only; no runtime parser/provider behavior is claimed.

## 1. Contract principles

1. Job status and processing stage are separate dimensions. Stage MUST NOT be encoded as a Job status or Document status.
2. Stage codes are stable SCREAMING_SNAKE_CASE values. UI labels are localized separately.
3. A stage is reported only when the worker has entered it. Optional stages may be skipped with an explicit reason in stage history.
4. Job progress is a bounded estimate in [0, 1], monotonic within an attempt. Stage progress may reset when the next stage begins.
5. Do not invent fine-grained progress when a parser library does not expose it.
6. Error codes are stable identifiers. Human messages are safe, localized at the presentation boundary and never include raw exceptions.
7. Retryability is a policy decision based on error code + attempt + deadline + dependency state; a worker cannot arbitrarily mark every failure retryable.
8. Partial extraction is not equivalent to successful completion. Completion policy and warnings must be explicit.

## 2. Canonical processing stages

The pipeline is ordered, but optional stages can be skipped when not required by the detected file type, parser capability or Workspace policy.

| Order | Stage code | Required | Responsibility | Completion evidence |
|---:|---|---:|---|---|
| 0 | WAITING_FOR_WORKER | yes | Job accepted and waiting to be claimed | Durable Job is QUEUED |
| 1 | FETCH_SOURCE | yes | Read exact immutable DocumentVersion through scoped capability | Byte count and SHA-256 match version catalog |
| 2 | VALIDATE_SOURCE | yes | Validate size, detected media type, signature, archive limits and policy | Source accepted; no unsafe active content execution |
| 3 | DETECT_FORMAT | yes | Resolve actual format and required parser capabilities | Deterministic format/parser selection |
| 4 | PARSE_NATIVE | conditional | Extract native text and structure | Parser result + provenance |
| 5 | OCR | conditional | Recognize text in scanned/low-quality regions | OCR result, language/provider provenance and confidence |
| 6 | LAYOUT_ANALYSIS | conditional | Classify regions, hierarchy, geometry and reading order | Layout blocks and source locations |
| 7 | EXTRACT_ASSETS | conditional | Extract images, figures, tables and embedded assets | Immutable asset manifest with checksums |
| 8 | NORMALIZE | yes | Map parser output into P1.4 NormalizedDocument envelope | Versioned normalized object |
| 9 | VALIDATE_NORMALIZED | yes | Validate JSON Schema and semantic invariants | Schema and lineage validation pass |
| 10 | CHUNK | conditional | Create version-bound chunks with block/source lineage | Chunk count and source references |
| 11 | EMBED | conditional | Generate embeddings for eligible chunks | Embedding model/version and count |
| 12 | INDEX | conditional | Update lexical/vector retrieval indexes | Idempotent upsert and reconciliation evidence |
| 13 | PUBLISH_RESULT | yes | Submit manifest; Spring verifies/registers assets and result reference | Catalog rows committed before Job COMPLETED |

### 2.1 Optional-stage skip rules

- OCR: skip for text-native sources when native extraction meets the configured quality threshold; invoke only when policy and capability allow.
- LAYOUT_ANALYSIS: may be skipped for formats where semantic structure is already native and layout is not requested.
- EXTRACT_ASSETS: may be skipped when no supported embedded assets exist or extraction is disabled by policy; record `NO_ASSETS_FOUND` as a non-error outcome.
- CHUNK / EMBED / INDEX: may be disabled only by an explicit processing profile. If the product's searchable-document acceptance requires indexing, Job cannot be COMPLETED until the required stages succeed.
- A skipped stage is recorded as `SKIPPED` with a bounded reason code; do not report progress as if work was performed.

### 2.2 Legacy stage aliases

| Legacy/observed label | Canonical stage |
|---|---|
| WAITING_FOR_WORKER | WAITING_FOR_WORKER |
| parsing | PARSE_NATIVE |
| OCR_LAYOUT | OCR or LAYOUT_ANALYSIS; split when the worker can report them independently |
| ocr_layout_assets | OCR / LAYOUT_ANALYSIS / EXTRACT_ASSETS; compatibility display only |
| chunking | CHUNK |
| embedding | EMBED |
| indexing | INDEX |
| done | Job status COMPLETED; not a stage |
| failed | Job status FAILED; not a stage |
| needs_ocr | Error/policy outcome; not a stage or Document status |

Legacy labels may be translated in adapters, but new writes use only canonical stage codes.

## 3. Job status interaction

Canonical Job status remains:

`PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`.

- QUEUED normally reports `WAITING_FOR_WORKER`.
- RUNNING reports the current active stage.
- RETRYING reports the failed stage plus `availableAt`; stage does not become a Job status.
- COMPLETED, FAILED and CANCELLED are terminal statuses. The last stage and final error/result summary remain available for history.
- Document.status remains `ACTIVE | ARCHIVED | DELETED`; processing state is a projection derived from the applicable Job.

## 4. Canonical error catalog

Error codes are grouped by class. `Retry` describes the default policy, not an unconditional instruction.

### 4.1 Input and source errors

| Code | Class | Default retry | Meaning / handling |
|---|---|---:|---|
| UNSUPPORTED_FORMAT | permanent | no | Detected format has no enabled parser; return supported-format guidance |
| MIME_SIGNATURE_MISMATCH | permanent/security | no | Declared MIME/extension disagrees with detected signature; reject/quarantine |
| FILE_CORRUPT | permanent | no | Parser cannot safely read malformed input |
| FILE_PASSWORD_PROTECTED | permanent/policy | no | Encrypted/password-protected source is not supported by active policy |
| SOURCE_NOT_FOUND | permanent | no | Exact version object is missing; alert and reconcile |
| SOURCE_ACCESS_DENIED | permanent/security | no | Scoped capability or Workspace scope does not authorize this object |
| SOURCE_CHECKSUM_MISMATCH | permanent/integrity | no | Retrieved bytes differ from immutable version checksum |
| RESOURCE_LIMIT_EXCEEDED | permanent/policy | no | Size/page/sheet/slide/archive/CPU/memory/disk/deadline quota exceeded |
| EXTERNAL_PROCESSING_NOT_ALLOWED | permanent/policy | no | Workspace/platform policy forbids sending document content to an external processing provider; do not call that provider |
| NO_EXTRACTABLE_CONTENT | permanent/content | no | No text, structure or supported assets found after allowed extraction |

### 4.2 Parser and normalization errors

| Code | Class | Default retry | Meaning / handling |
|---|---|---:|---|
| PARSER_TIMEOUT | transient/conditional | yes, bounded | Parser exceeded stage deadline; retry only within attempt/deadline budget |
| PARSER_CRASHED | transient/conditional | yes, bounded | Isolated parser process terminated unexpectedly; preserve diagnostic reference |
| PARSER_DEPENDENCY_UNAVAILABLE | transient | yes | Required parser dependency/service unavailable |
| NORMALIZATION_FAILED | permanent/contract | no | Adapter output cannot be mapped into P1.4 envelope |
| NORMALIZED_SCHEMA_INVALID | permanent/contract | no | JSON Schema or semantic invariant failed |
| ASSET_CHECKSUM_MISMATCH | permanent/integrity | no | Derived object checksum/length differs from manifest |
| ASSET_WRITE_FAILED | transient/conditional | yes, bounded | Derived object write failed; idempotent retry or orphan cleanup required |

### 4.3 OCR, layout and extraction outcomes

| Code | Class | Default retry | Meaning / handling |
|---|---|---:|---|
| OCR_REQUIRED | policy outcome | no until configured | Source requires OCR but no permitted OCR capability is enabled |
| OCR_PROVIDER_UNAVAILABLE | transient | yes | Provider unavailable; use approved local fallback or bounded retry |
| OCR_RATE_LIMITED | transient | yes | Provider quota; honor provider Retry-After and global backoff |
| OCR_TIMEOUT | transient/conditional | yes, bounded | OCR exceeded stage deadline |
| OCR_UNSUPPORTED_LANGUAGE | partial/permanent | no | Provider lacks requested language; preserve language warning or fail if required |
| OCR_NO_TEXT_DETECTED | partial/content | no | No text found; continue only if other useful content exists |
| OCR_LOW_CONFIDENCE | warning/quality | no | Text extracted below quality threshold; attach quality warning and policy decision |
| LAYOUT_UNAVAILABLE | partial/transient | conditional | Layout provider unavailable; native structure fallback only if profile permits |
| TABLE_EXTRACTION_LOW_CONFIDENCE | warning/quality | no | Table structure uncertain; retain warning and source provenance |
| ASSET_EXTRACTION_PARTIAL | warning/partial | no | Some assets unavailable; completion depends on required-asset policy |

### 4.4 Job, worker and dependency errors

| Code | Class | Default retry | Meaning / handling |
|---|---|---:|---|
| DEPENDENCY_UNAVAILABLE | transient | yes | Required backend/index/provider dependency unavailable |
| STALE_LEASE | concurrency/security | no | Worker callback lease token/attempt is no longer current; reject callback |
| LEASE_EXPIRED | concurrency | scheduler policy | Lease expired; invalidate worker and recover Job through Spring |
| PROCESSING_CANCELLED | terminal/control | no | Cancellation acknowledged at safe checkpoint |
| DOCUMENT_NOT_PROCESSABLE | permanent/state | no | Document/version is deleted, archived or otherwise not eligible |
| INTERNAL_PROCESSING_ERROR | unknown | no by default | Unexpected error; safe generic message, protected diagnostic reference |

### 4.5 Compatibility mapping

| Existing code/label | Canonical mapping |
|---|---|
| INPUT_NOT_FOUND | SOURCE_NOT_FOUND |
| OCR_DISABLED | OCR_REQUIRED |
| OCR_ENGINE_UNAVAILABLE | OCR_PROVIDER_UNAVAILABLE |
| NORMALIZED_SCHEMA_INVALID | NORMALIZED_SCHEMA_INVALID |
| SOURCE_ACCESS_DENIED | SOURCE_ACCESS_DENIED |
| SOURCE_CHECKSUM_MISMATCH | SOURCE_CHECKSUM_MISMATCH |
| AUTH_ERROR | Internal service-auth failure; not a parser error |
| CANCELLED | PROCESSING_CANCELLED when worker confirms cancellation |
| FILE_TYPE_MISMATCH | MIME_SIGNATURE_MISMATCH |
| EXTERNAL_PROCESSING_NOT_ALLOWED | EXTERNAL_PROCESSING_NOT_ALLOWED |
| generic parser exception | PARSER_CRASHED or INTERNAL_PROCESSING_ERROR after classification; never expose raw text |

## 5. Warning and skip codes

Warnings are not Job errors and do not automatically fail a Job.

| Code | Meaning |
|---|---|
| OCR_LOW_CONFIDENCE_PAGE | OCR confidence below configured page threshold |
| OCR_PAGE_SKIPPED_NATIVE_TEXT_SUFFICIENT | OCR skipped because native text passed quality gate |
| NO_ASSETS_FOUND | No supported assets were found |
| LAYOUT_SKIPPED_NATIVE_STRUCTURE | Native structure made layout model unnecessary |
| TABLE_EXTRACTION_LOW_CONFIDENCE | Table reconstruction uncertain |
| PARTIAL_ASSET_EXTRACTION | One or more optional assets could not be extracted |
| OPTIONAL_STAGE_DISABLED | Stage disabled by approved processing profile |

The worker must return warning codes, not raw provider warning messages.

## 6. Retry and completion policy

1. Spring owns attempt count, max attempts, retry schedule, lease, terminal status and replay linkage.
2. Python classifies the failure using this catalog and reports `errorCode`, `stage`, `retryableHint` and a protected `diagnosticRef`.
3. Spring applies retry policy, current attempt budget, Job deadline, circuit-breaker state and provider Retry-After. Worker hint cannot override Spring policy.
4. Retryable failure transitions RUNNING → RETRYING with persisted `availableAt`; scheduler later transitions RETRYING → QUEUED.
5. Permanent/exhausted failure transitions RUNNING → FAILED.
6. Manual replay creates a new `document.process` Job linked by `replayOfJobId`.
7. Job COMPLETED is permitted only after all profile-required stages succeed and Spring verifies/registers the normalized artifact and required asset manifest. Partial optional outputs must be explicitly represented as warnings and accepted by the profile's completion policy.
8. A late worker callback with stale lease is rejected; no result is published.

## 7. Progress contract

Worker progress payload uses:

~~~json
{
  "leaseToken": "opaque-fencing-token",
  "attemptCount": 1,
  "stage": "OCR",
  "progress": 0.42,
  "messageCode": "OCR_PAGE_BATCH_COMPLETED",
  "completedUnits": 12,
  "totalUnits": 28
}
~~~

- `progress` is a number in [0,1].
- `completedUnits` and `totalUnits` are optional, non-negative and share one unit (pages, slides, sheets or assets).
- `messageCode` must be a stable code, not free-form text.
- Do not include OCR text, filenames, source paths or provider payloads.
- Stage changes and progress events are append-only/bounded according to Job history retention.
- Aggregate Job progress is an estimate. If no reliable weighting exists, report stage and indeterminate progress instead of false precision.

## 8. Contract ownership and change control

- P1.3 owns parser interface and adapter semantics.
- P1.5 owns OCR/layout/asset capabilities and quality outcomes.
- This catalog owns public stage/error code vocabulary.
- P1.6 owns Job state, attempts, retry and lease.
- P1.7 owns HTTP mapping and public error envelope.
- P1.8 maps codes to accessible UI labels/actions.
- Additive codes may be introduced without breaking clients; renaming/removing a code requires a versioned compatibility mapping and contract tests.

## 10. Derived Artifact Manifest — Normative Registration Contract

The worker publishes derived objects through the P1.2 scoped artifact-write capability, then submits one immutable manifest reference to Spring. This is the single handoff contract across P1.3–P1.7 and P1.9.

### 10.1 Manifest envelope

The manifest is stored as a private JSON object. It is not returned directly to browser clients.

~~~json
{
  "manifestVersion": "1.0.0",
  "workspaceId": "cc7cda21-13a4-4a0e-9f40-2a72b8d6f301",
  "documentId": "9f0f1d7e-6a88-4c50-b75b-2cb3f0f5c7d1",
  "documentVersionId": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
  "jobId": "job_opaque_id",
  "attemptCount": 1,
  "sourceChecksumSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "pipelineVersion": "1.0.0",
  "normalizedDocument": {
    "assetId": "7b83e4c8-447d-4b2a-93c6-8f4e6bde9001",
    "assetType": "NORMALIZED_DOCUMENT",
    "normalizedDocumentId": "ndoc-opaque-id",
    "schemaVersion": "1.0.0",
    "storageRef": "artifactref:opaque-normalized",
    "mediaType": "application/json",
    "sizeBytes": 245760,
    "checksumSha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  },
  "assets": [
    {
      "assetId": "7b83e4c8-447d-4b2a-93c6-8f4e6bde9002",
      "assetType": "EXTRACTED_IMAGE",
      "ordinal": 0,
      "kind": "image",
      "storageRef": "artifactref:opaque-image-0",
      "mediaType": "image/png",
      "sizeBytes": 184320,
      "checksumSha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      "metadata": {
        "pageNumber": 3,
        "width": 1600,
        "height": 900
      }
    }
  ],
  "chunkSummary": {
    "chunkCount": 86,
    "chunkerVersion": "1.0.0"
  },
  "warningCodes": ["OCR_LOW_CONFIDENCE_PAGE"]
}
~~~

### 10.1.1 Storage capability boundary

The storage grant model is defined in [P1.2 §5.7](02_FILE_UPLOAD_AND_STORAGE.md). Each Job claim includes two distinct short-lived grants: exact-version SourceReadCapability and Job/version/attempt-scoped DerivedWriteCapability. The worker cannot list buckets, overwrite immutable objects, delete source objects or access another Workspace/version/Job. Grant lifetime is bounded by the active lease; the initial proposed TTL is 5 minutes (maximum 15), renewed only through an authenticated current-lease heartbeat. Spring verifies size, detected media type and checksum after every derived write.

### 10.2 Normative field and ownership rules

- `assetId` is an opaque UUID string backed by `document_assets.id`; normalized schema may represent it as a string. Clients must not parse it.
- `storageRef` is an internal, short-lived or service-resolvable opaque reference. It is not a bucket, object key, filesystem path, public URL or credential.
- `assetType` uses the P1.9 catalog vocabulary. `NORMALIZED_DOCUMENT` is mandatory; other rows describe extracted assets.
- Each asset has immutable size, media type and SHA-256 checksum. `ordinal` is unique within `jobId + assetType`.
- Every manifest is bound to exactly one Workspace, Document, DocumentVersion, Job and attempt. Spring compares these values with persisted records and the current lease; worker-provided IDs are not authorization proof.
- The normalized JSON object's own source descriptor checksum must match the immutable DocumentVersion source checksum; the artifact checksum describes the derived JSON bytes and is a separate value.
- `warningCodes` and `chunkSummary` are bounded metadata. No source text, OCR text, stack trace or provider response is included.
- Python creates immutable object bytes and manifest only. Spring resolves scoped refs, verifies object HEAD/checksum/size/media type, validates normalized schema and asset lineage, then inserts all `document_assets` rows and sets `rag_ingest_jobs.result_asset_id` in one DB transaction.
- Job becomes COMPLETED only after that transaction succeeds and all profile-required downstream stages are complete.
- A manifest with stale lease, mismatched tenant/version/job, duplicate conflicting asset ID, missing object or checksum mismatch is rejected. Unreferenced objects are eligible for idempotent orphan cleanup.
- MVP does not create a separate `processing_results` table. The NORMALIZED_DOCUMENT row is the result catalog record; Job stores a pointer and bounded summary.

### 10.3 Worker completion callback

The callback carries only a scoped manifest reference and its checksum, not a second independently-authored asset list:

~~~json
{
  "attemptCount": 1,
  "leaseToken": "opaque-fencing-token",
  "documentVersionId": "bd7c6d2e-b66e-4a20-a8c5-5a41b52c84b1",
  "manifestRef": "artifactref:opaque-manifest",
  "manifestChecksumSha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
}
~~~

Spring reads and validates the manifest through the scoped artifact port. The callback is idempotent for the same Job + attempt + manifest checksum.


## 11. Acceptance checklist

- [ ] Every processing stage emits only a canonical stage code.
- [ ] Job status and Document status remain separate from stage.
- [ ] Parser adapters map library exceptions to stable error codes.
- [ ] Retry policy is applied by Spring, not decided solely by Python.
- [ ] Optional stage skips and warnings are explicit.
- [ ] Job cannot complete before normalized schema validation and Spring asset/result registration.
- [ ] Public UI receives safe codes/messages only.
- [ ] Tests cover each permanent/transient class, stale lease, partial extraction, cancellation and retry exhaustion.
- [ ] Legacy aliases are mapped at adapter boundaries.

**Decision:** Use this stage/error catalog as the shared Phase 1 vocabulary for backend, Python worker and React. No new Job type is introduced for OCR, layout, assets, chunking or embedding in MVP.
