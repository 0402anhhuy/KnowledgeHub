# P1.3 — PYTHON DOCUMENT PROCESSING ARCHITECTURE

> Phase 1 — Document Intelligence & Parsing Foundation  
> Task P1.3 — Python Document Processing Architecture  
> Status: DESIGN PROPOSAL; no code, dependency, configuration or database migration performed.  
> Baseline: focused source review on `feature/phase-1-document-management`, 29/12/2026.  
> Depends on P1.1 Document Management and P1.2 File Upload & Storage.

## 1. Objective and Scope

Define a provider-neutral document-processing architecture inside the existing Python FastAPI RAG Service. The design standardizes parser selection, extraction, normalization, validation and error handling while preserving the current durable ingest worker and retrieval/indexing pipeline.

### Goals

- Keep Spring Boot as owner of canonical Document, DocumentVersion, workspace authorization and durable Job state.
- Keep Python responsible for CPU-/memory-intensive parsing and extraction.
- Make parser choice capability-driven and replaceable; business pipeline must not import concrete parsing libraries.
- Normalize parser-specific output into a stable, versioned document representation.
- Separate native text extraction from OCR fallback.
- Preserve source coordinates (page, slide, sheet, section, bounding box where available) for citations and preview.
- Bound resource use and isolate risky parsing workloads.
- Keep parsing independent from chunking, embedding, vector indexing and LLM generation.

### Out of scope

- Implementing the parser modules, OCR models or deployment sandbox.
- Defining the full object-storage implementation (P1.2 owns the original-file storage contract).
- Replacing the existing chunker, retriever or vector-store adapters.
- Adding a message broker or a second job database.
- Claiming that the proposed parser formats are already supported in production.

## 2. Current Source Analysis

### 2.1 Inspected source

| Source | Verified current behavior | Architectural implication |
|---|---|---|
| `rag-service/app/main.py` | FastAPI app factory creates BackendRegistry, DurableIngestQueue, DocumentIngestWorker, embedding/vector components in lifespan; worker is started as an asyncio task. | Extend the existing composition root; do not create another FastAPI application or worker lifecycle. |
| `rag-service/app/api/v1/router.py`, `app/api/v2/router.py` | v1 and v2 routers are mounted under `/api/v1` and `/api/v2`; v2 currently includes documents. | Keep public/internal compatibility routes as adapters; route handlers should not parse files. |
| `rag-service/app/api/v2/documents.py` | Upload endpoint reads multipart bytes, validates, hashes, writes a local upload file, registers document and enqueues durable job. Status endpoint maps backend job/document state to UI response. | P1.2 should move canonical upload ownership to Spring; Python processing should receive a version-scoped source reference rather than own a second public upload path. |
| `rag-service/app/rag/ingest_service.py` | `DurableIngestQueue` is a thin state-machine/client over Spring BackendRegistry; it creates/reserves/updates/recover jobs. | Reuse job coordination; Spring remains durable job-state owner. |
| `rag-service/app/rag/ingest_worker.py` | Worker polls/reserves jobs, reads document `sourcePath`, invokes parse-and-chunk, persists chunks through BackendRegistry, embeds/indexes and updates statuses. Heavy parse/chunk work is dispatched via `asyncio.to_thread`. | Refactor the parsing call behind an application use case; keep chunk/index steps downstream. Replace legacy path lookup with P1.2 scoped source retrieval. |
| `rag-service/app/rag/doc_parsing.py` | `parse_document` dispatches by suffix: LiteParse for PDF with OCR disabled, MarkItDown for DOCX/PPTX/XLSX, direct UTF-8 read for text-like files and JSON. Internal PDF Protocol exists, but there is no public parser registry. | Reuse extraction logic through adapters; split selection from parsing implementation. |
| `rag-service/app/rag/loaders.py` | Legacy loaders support PDF, images, audio, TXT/Markdown/CSV, DOCX, XLSX, PPTX and JSON. Uses pypdf, python-docx, openpyxl, python-pptx, PyMuPDF, RapidOCR and faster-whisper. PDF scan OCR only runs when every page is nearly empty. | Preserve supported legacy paths during migration; OCR and media extraction need explicit capability/fallback policy. |
| `rag-service/app/rag/ingestion.py` | PDF/Office use Markdown-first parser + heading chunker; other formats use legacy page loaders + configurable character/token chunking. | Keep a compatibility facade while moving to normalized result; avoid duplicate parser selection logic. |
| `rag-service/app/rag/heading_chunker.py` | Deterministic Markdown heading/table-aware chunker preserving page and heading metadata. | Keep as downstream chunking strategy, not a parser. |
| `rag-service/app/rag/types.py` | Defines DocumentRecord, DocumentChunk, IngestJob, VectorRecord and retrieval types; no normalized parsed-document/asset model. | Add processing domain contracts separately; do not overload DocumentChunk as parser output. |
| `rag-service/app/core/upload_policy.py`, `app/rag/loaders.py` | Extension and size checks exist; upload policy does not inspect magic bytes. | Detect content from bytes/signature and treat extension/MIME as hints, not proof. |
| `rag-service/pyproject.toml`, `requirements.txt` | Runtime pins FastAPI/Pydantic and includes pypdf, python-docx, openpyxl, python-pptx. Requirements additionally include LiteParse, MarkItDown, PyMuPDF, RapidOCR and faster-whisper. | Reconcile dependency declarations/lock policy before any implementation; do not add a new parser dependency in this design task. |
| P1.1 / P1.2 and Phase 0 P0.6/P0.8/P0.9 | Spring owns canonical document/version/job and authorization; P1.2 proposes private storage and scoped source access; Phase 0 defines durable job, security and observability constraints. | Python receives a scoped processing capability and does not trust client paths or caller-supplied tenant metadata. |

This is a focused source inspection, not an exhaustive audit, runtime test or security assessment. No build or test command was run.

### 2.2 Current format coverage and limitations

| Format | Current evidence | Gap / target treatment |
|---|---|---|
| PDF | LiteParse Markdown path; legacy pypdf text extraction and PyMuPDF raster + RapidOCR fallback. | Separate native text and OCR strategies; page-level OCR fallback rather than treating all mixed PDFs as all-or-nothing. |
| DOCX | MarkItDown path and legacy python-docx paragraph/table extraction. | Standardize paragraph/table/header/footer/list/image extraction and preserve source order. |
| PPTX | MarkItDown path and legacy python-pptx text/table extraction. | Preserve slide number, shape order, notes and image references where available. |
| XLSX | MarkItDown path and legacy openpyxl worksheet rows. | Preserve workbook/sheet/cell coordinates, formulas-vs-values policy and bounded row iteration. |
| CSV | Legacy text loader; listed as supported extension. | Add structured CSV parser with delimiter/encoding detection and row/column provenance. |
| TXT | Direct UTF-8 read with replacement fallback in Markdown parser; legacy loader. | Keep plain-text parser with encoding policy and size limits. |
| Markdown | Direct text read; heading chunker downstream. | Keep source Markdown and heading hierarchy; do not parse HTML-like content as trusted markup. |
| HTML | No HTML extension in current supported-extension set or parser dispatch. | New optional parser; sanitize active content and extract readable DOM text/links. |
| Image | Legacy loader uses PIL + RapidOCR; supported image extensions include PNG/JPEG/WebP/BMP/TIFF. | OCR-based parser; preserve dimensions, OCR regions and confidence where available. |
| JSON / RST / LOG / audio | Existing legacy support. | Preserve through compatibility adapters; not all are mandatory in the P1.3 minimum parser set. |

Important distinction: `pyproject.toml` does not currently declare LiteParse/MarkItDown, while `requirements.txt` does. This is a dependency-governance inconsistency to resolve before implementation; this document does not assume which installation manifest is authoritative.

A further execution-path finding: `DocumentIngestWorker._parse_and_chunk()` routes PDF through `uses_markdown_pipeline()` and re-raises `NeedsOCRError`. The legacy `loaders.py` contains PyMuPDF + RapidOCR support, but that does **not** mean scanned PDFs automatically fall back to it in the primary worker path. The current primary path can therefore end at `needs_ocr` without invoking the legacy OCR loader. P1.3 must wire OCR through an explicit ParserRouter fallback and prove it with a worker integration test.

### 2.3 Classification

| Classification | Existing component | Decision |
|---|---|---|
| REUSE | FastAPI app factory, BackendRegistry, DurableIngestQueue, DocumentIngestWorker | Keep lifecycle, durable job integration and worker as the execution host. |
| REUSE | LiteParse, MarkItDown, pypdf, python-docx, openpyxl, python-pptx, PyMuPDF, RapidOCR | Wrap current libraries behind adapters after dependency/behavior verification. |
| REUSE | heading_chunker, chunking and indexing logic | Keep downstream of normalized extraction. |
| REFACTOR | `parse_document()` and `load_document_pages()` suffix-based branches | Move dispatch into ParserRouter/Registry; retain compatibility facade during migration. |
| REFACTOR | `DocumentIngestWorker._parse_and_chunk()` | Split into retrieve → detect → parse → normalize → validate → chunk/index application steps. |
| EXTEND | `app/rag/types.py` | Add immutable processing contracts and source-location/asset metadata. |
| CREATE | Parser interface, registry, router, detector, normalized result validator, parser adapters | Introduce replaceable parser boundary. |
| CREATE | Scoped source reader and derived-artifact writer ports | Consume P1.2 source capability; do not use client-controlled paths. |
| DEFER | HTML parser, advanced layout/table extraction, richer OCR confidence and visual regions | Add when fixtures, product requirements and dependency review justify them. |
| REMOVE (after compatibility period) | Duplicate suffix dispatch and public Python multipart as canonical upload path | Retire only after Spring/P1.2 flow is adopted and legacy callers are migrated. |

## 3. Target Service Architecture

The Document Processing capability is a module within the existing RAG Service, not a separate deployable microservice in P1.3. It has four logical layers.

~~~mermaid
flowchart TB
  subgraph API["API Layer — FastAPI adapters"]
    A1["Internal processing request"]
    A2["Job/status compatibility routes"]
    A3["Request validation + principal context"]
  end

  subgraph APP["Application Layer — use cases"]
    U1["ProcessDocumentUseCase"]
    U2["BatchProcessUseCase"]
    U3["ProcessingCoordinator"]
    U4["ResultPublisher"]
  end

  subgraph DOMAIN["Domain Layer — pure contracts and policies"]
    D1["ProcessingRequest / ProcessingContext"]
    D2["Parser / ParserCapability"]
    D3["NormalizedDocument"]
    D4["ProcessingPolicy + Error taxonomy"]
  end

  subgraph INFRA["Infrastructure Layer — adapters"]
    I1["ScopedSourceReader"]
    I2["FileTypeDetector"]
    I3["ParserRegistry + ParserRouter"]
    I4["Native parser adapters"]
    I5["OCR adapters"]
    I6["ArtifactStore / Backend result adapter"]
    I7["Metrics + structured logs"]
  end

  A1 --> U1
  A2 --> U1
  A3 --> U1
  U1 --> U3
  U2 --> U3
  U3 --> D1
  U3 --> D2
  U3 --> D4
  U3 --> I1
  U3 --> I2
  U3 --> I3
  I3 --> I4
  I3 --> I5
  U3 --> D3
  U3 --> I6
  U3 --> I7
  U4 --> I6
~~~

### 3.1 Layer responsibilities

| Layer | Owns | Must not own |
|---|---|---|
| API | Internal FastAPI contract, authentication dependency, request schema validation, correlation ID, HTTP/error mapping. | Parser imports, filesystem paths, OCR invocation, chunking or embedding logic. |
| Application | Orchestrates source retrieval, detection, parser selection, fallback policy, normalization, validation, persistence and job progress. | Vendor-specific parser APIs or HTTP request objects in domain logic. |
| Domain | Processing request/result contracts, parser protocol/capabilities, format policy, error categories and invariants. | FastAPI, SQL/HTTP clients, file paths, third-party parser packages. |
| Infrastructure | Source/object-store adapters, parser implementations, temporary-file management, artifact persistence, backend client, metrics and logging adapters. | Business decisions about workspace permissions or document lifecycle. |

### 3.2 Boundary and ownership rules

1. Spring remains the authority for document/version ownership, Workspace membership, access decisions, durable Job lifecycle and relational DocumentAsset catalog.
2. Python receives a server-to-server authenticated request containing opaque document/version identifiers and a short-lived source-read capability or equivalent authenticated source reference.
3. Python must not accept arbitrary local paths, bucket names, object keys or user-controlled URLs from a processing request.
4. Python may write immutable derived objects only through a scoped artifact port. It returns a manifest containing jobId, documentId, documentVersionId, workspaceId, schemaVersion, pipelineVersion, assetId/type, object reference, mediaType, sizeBytes and SHA-256. Spring validates lease and resource tuple, verifies object metadata/checksum, inserts document_assets (NORMALIZED_DOCUMENT is one asset_type), sets rag_ingest_jobs.result_asset_id and only then marks Job COMPLETED. Python never writes business tables or completes the Job itself.
5. Chunking, embedding, retrieval-index updates and status transitions remain separate stages after a valid normalized result is produced.
6. A parser must be deterministic with respect to the same input bytes, parser version and configuration where the underlying library permits it.
7. The normalized artifact is immutable and registered as a NORMALIZED_DOCUMENT row in document_assets for an exact Job + DocumentVersion + schemaVersion + pipelineVersion. MVP has no separate processing_results table; reprocessing creates a new Job and immutable asset revision without mutating source bytes.

## 4. Processing Pipeline

~~~mermaid
flowchart TD
  A["1 Receive Processing Request"] --> B["2 Retrieve Original File"]
  B --> C["3 Detect File Type + Verify Signature"]
  C --> D["4 Select Parser by Capability"]
  D --> E["5 Parse Document"]
  E --> F["6 Extract Text / Structure"]
  F --> G["7 Extract Metadata"]
  G --> H["8 Extract Assets"]
  H --> I["9 Normalize Output"]
  I --> J["10 Validate Result"]
  J --> K["11 Persist Processing Result"]
  K --> L["12 Return Processing Status"]
  C -->|unsupported / mismatch| X["Reject or quarantine"]
  E -->|native extraction insufficient| O["OCR fallback policy"]
  O --> E
  E -->|fatal parser error| Z["Classified failure"]
  J -->|invalid result| Z
~~~

### 4.1 Stage contract

| # | Stage | Input → output | Required behavior |
|---:|---|---|---|
| 1 | Receive Processing Request | Authenticated request → ProcessingRequest | Validate request schema, documentVersionId, processing profile, correlation ID and idempotency key. Reject arbitrary path/URL and untrusted tenant claims. |
| 2 | Retrieve Original File | Scoped source reference → byte stream/temp file | Use P1.2 ScopedObjectReadPort or authenticated internal stream. Verify byte length and SHA-256 against trusted version metadata. Use bounded streaming to a private temporary location when parser requires seekable files. |
| 3 | Detect File Type | File sample + declared metadata → DetectedFileType | Determine signature/container type, extension and declared MIME. Reject dangerous mismatch; extension/MIME alone are not authoritative. ZIP-based Office formats require container inspection with limits. |
| 4 | Select Parser | DetectedFileType + capabilities + policy → ParserSelection | Choose parser by media type, format, feature support, trust tier and configured strategy. Do not select solely from filename suffix. |
| 5 | Parse Document | File handle + ParserConfig → parser-native representation | Invoke parser in bounded execution context. Parser-specific objects must not escape adapter boundary. |
| 6 | Extract Content | Native representation → blocks/text | Extract paragraphs, headings, tables, slide text, worksheet data, links or OCR text while preserving source order and provenance. |
| 7 | Extract Metadata | Source + native representation → metadata | Extract title, author, language, page/slide/sheet count, created/modified metadata where safe and available. Mark each field's origin/confidence. |
| 8 | Extract Assets | Native representation → asset references | Extract embedded images/figures/attachments only when supported and allowed. Store derived assets via artifact port; do not embed raw binary in JSON result. |
| 9 | Normalize Output | Content + metadata + assets → NormalizedDocument | Map all parser outputs to versioned common schema with blocks, source locations, warnings and asset references. |
| 10 | Validate Result | NormalizedDocument → validated result | Enforce schema, limits, non-empty policy, valid page/slide/sheet references, safe metadata and asset references. |
| 11 | Persist Processing Result | Validated result → durable artifact reference | Persist versioned normalized JSON/manifest and extracted assets through configured artifact adapter; publish result reference to backend/job coordinator. |
| 12 | Return Processing Status | Processing outcome → job status/event | Update durable job state through backend integration. API reports accepted/queued or current status; worker completion is not tied to a long-lived upload request. |

### 4.2 Normalized output contract

The normalized representation is an internal versioned contract, not a public DTO and not the same thing as DocumentChunk.

~~~json
{
  "schema_version": "document-content-v1",
  "document_id": "opaque-document-id",
  "document_version_id": "opaque-version-id",
  "processing": {
    "profile": "default",
    "parser_id": "pdf.native",
    "parser_version": "adapter-version",
    "library": "implementation-name",
    "library_version": "resolved-version",
    "started_at": "ISO-8601",
    "completed_at": "ISO-8601"
  },
  "source": {
    "detected_media_type": "application/pdf",
    "extension": ".pdf",
    "size_bytes": 12345,
    "sha256": "trusted-content-checksum"
  },
  "metadata": {
    "title": {"value": "Example", "origin": "embedded", "confidence": 1.0},
    "page_count": 3
  },
  "blocks": [
    {
      "block_id": "stable-block-id",
      "kind": "heading",
      "text": "Introduction",
      "order": 0,
      "location": {"page": 1},
      "attributes": {"level": 1}
    },
    {
      "block_id": "stable-block-id-2",
      "kind": "paragraph",
      "text": "Extracted text...",
      "order": 1,
      "location": {"page": 1},
      "attributes": {}
    }
  ],
  "assets": [],
  "warnings": []
}
~~~

Contract rules:

- `schema_version` is mandatory; consumers must reject unknown major versions and may ignore unknown optional fields within a supported major version.
- `document_id` and `document_version_id` come from the trusted processing request, not from file metadata.
- Block order is stable within one parser/profile version. A block may carry page, slide, sheet, row/column range, DOM path or bounding box.
- `kind` is a bounded vocabulary: `heading`, `paragraph`, `list`, `table`, `code`, `caption`, `link`, `image`, `ocr_text`, `page_break`, `other`.
- Tables should retain structured rows/cells when possible; a Markdown rendering may be added as a derived representation, not the only source of truth.
- Assets are references with media type, checksum, size, source location and extraction status; binary payloads are stored separately.
- Warnings are structured codes, not arbitrary stack traces or raw parser exception text.
- Sensitive metadata (embedded author names, comments, hidden text) follows a documented extraction policy; omit or mark it rather than exposing it by default.
- The normalized result is not itself chunked. The existing heading-aware chunker and token/character chunkers consume normalized blocks in a separate application stage.

## 5. Parser Architecture

### 5.1 Common parser interface

Use Python Protocol (or ABC if runtime enforcement is needed) in the domain/application boundary. The interface should be synchronous from the adapter's perspective because many parsing libraries are blocking; the application executor decides thread/process isolation.

~~~python
from dataclasses import dataclass
from typing import Protocol, BinaryIO, Mapping, Sequence

@dataclass(frozen=True)
class ParserCapability:
    parser_id: str
    media_types: frozenset[str]
    extensions: frozenset[str]
    modes: frozenset[str]          # native, ocr, structured, layout
    supports_stream: bool
    requires_seekable_file: bool
    extracts_tables: bool
    extracts_assets: bool
    preserves_source_locations: bool

@dataclass(frozen=True)
class ParserContext:
    document_id: str
    document_version_id: str
    detected_media_type: str
    filename: str                  # display name only; never a path
    config: Mapping[str, object]
    limits: "ProcessingLimits"

@dataclass(frozen=True)
class ParserOutput:
    blocks: Sequence["ContentBlock"]
    metadata: Mapping[str, object]
    assets: Sequence["ExtractedAsset"]
    warnings: Sequence["ProcessingWarning"]

class DocumentParser(Protocol):
    @property
    def capability(self) -> ParserCapability: ...

    @property
    def version(self) -> str: ...

    def parse(self, source: BinaryIO | "SeekableSource",
              context: ParserContext) -> ParserOutput: ...
~~~

Interface rules:

- Parser implementation must not update jobs, documents, chunks or vector indexes.
- Parser receives a read-only source and bounded config; it cannot choose arbitrary output directories.
- Parser returns typed extraction output; it does not persist artifacts directly.
- Parser must declare capabilities honestly. Router must not assume table/asset/location support if not declared.
- Parser version identifies the adapter contract/behavior; library version is recorded separately.
- Parser-specific exceptions are translated to the shared processing error taxonomy at the adapter boundary.

### 5.2 Registry and router

~~~mermaid
flowchart LR
  R["ProcessingCoordinator"] --> D["FileTypeDetector"]
  D --> T["DetectedFileType"]
  T --> P["ParserRouter"]
  P --> REG["ParserRegistry"]
  REG --> PDF["pdf.native"]
  REG --> OCR["image.ocr"]
  REG --> DOCX["office.docx"]
  REG --> PPTX["office.pptx"]
  REG --> XLSX["office.xlsx"]
  REG --> CSV["text.csv"]
  REG --> TXT["text.plain"]
  REG --> MD["text.markdown"]
  REG --> HTML["web.html"]
  P --> OUT["ParserSelection"]
~~~

Responsibilities:

- **ParserRegistry:** immutable mapping from parser ID to parser adapter and capability descriptor, built once during app startup.
- **ParserRouter:** filters eligible parsers using detected media type, format, processing profile, requested capabilities and policy; ranks eligible parsers by explicit priority.
- **ParserFactory:** optional constructor/composition helper for building adapters from validated settings. It must not contain format-specific business logic.
- **FileTypeDetector:** detects media type/signature and reports conflicts; it does not parse document content.
- **FallbackPolicy:** decides whether native extraction may fall back to OCR, an alternate native parser or terminal error. Fallback must be explicit, bounded and observable.

Selection precedence:

1. Reject blocked, unsupported or dangerous content.
2. Determine the trusted detected type; compare with extension and declared MIME.
3. Filter parsers by media type, required capability and enabled processing profile.
4. Prefer native extraction for machine-readable documents.
5. Use OCR only when native extraction is insufficient and OCR is enabled for the file/workspace policy.
6. Never silently reinterpret a mismatched file as another type.
7. If multiple parsers tie, deterministic priority and parser ID order decide; record the chosen parser and reason.

### 5.3 Parser catalog — target

| Format | Target parser ID | Strategy | Extraction responsibilities | Initial priority |
|---|---|---|---|---|
| PDF | `pdf.native` | Native | Text layer, pages, headings/paragraphs, tables where supported, metadata and page coordinates. | P0 |
| PDF scan | `pdf.ocr` | OCR fallback | Rasterize only eligible pages, OCR text/regions/confidence, preserve page number. | P1 |
| DOCX | `office.docx` | Native | Paragraphs, headings, lists, tables, headers/footers, embedded image references and order. | P0 |
| PPTX | `office.pptx` | Native | Slide text, shape order, tables, notes and embedded image references. | P0 |
| XLSX | `office.xlsx` | Native structured | Workbook/sheet names, bounded cell ranges, rows/cells, formulas/value policy and coordinates. | P0 |
| CSV | `text.csv` | Native structured | Encoding/delimiter detection, header, rows/cells, row provenance. | P0 |
| TXT | `text.plain` | Native | Encoding policy, paragraphs and line offsets where practical. | P0 |
| Markdown | `text.markdown` | Native | Source text, headings, fenced code, tables, links and source offsets. | P0 |
| HTML | `web.html` | Native structured | Sanitized DOM text, headings, links, tables and source order; remove scripts/styles/forms/active content. | P1 |
| Image | `image.ocr` | OCR | OCR text, regions, confidence, image dimensions and page-equivalent location. | P1 |

Audio, JSON, RST and LOG remain compatibility formats because the current loader already supports them. They can be registered under the same interface without being required for the first normalized-schema release.

### 5.4 Native vs OCR parser

**Native parser** extracts the document's embedded text/structure (PDF text layer, Office XML, CSV cells, HTML DOM). It should be the default because it is generally faster, more accurate for structure and cheaper than OCR.

**OCR parser** recognizes text from pixels (scanned PDF pages or image files). It is a separate capability, not a silent replacement for native extraction.

Fallback policy:

- PDF: run native extraction first; evaluate per-page text density and coverage. OCR only pages that fail the configured threshold, not necessarily the entire file. Preserve both native/OCR provenance and avoid duplicate overlapping text.
- Image: OCR is the primary text extraction path; if no readable text is found, return `NO_EXTRACTABLE_CONTENT` rather than an empty successful document.
- Office: do not OCR the entire rendered document by default. Extract embedded images separately and OCR only when the product explicitly enables image-text extraction.
- OCR output records engine/model/version, language configuration, confidence and source region where available.
- OCR disabled/unavailable is a distinct outcome (`OCR_DISABLED` / `OCR_ENGINE_UNAVAILABLE`), not a generic parser crash.
- Low confidence should produce a warning or review-required result according to policy; do not invent text or silently claim success.

## 6. Parser Configuration, Capability and Versioning

### 6.1 Configuration model

Use validated Pydantic settings grouped under a processing namespace. Configuration is supplied by server environment and trusted workspace policy, never directly copied from arbitrary request fields.

Suggested shape (illustrative; no runtime settings are added in P1.3):

~~~yaml
document_processing:
  enabled: true
  default_profile: standard
  max_file_bytes: 52428800
  max_pages: 1000
  max_blocks: 100000
  max_output_bytes: 52428800
  max_processing_seconds: 300
  max_parallel_documents: 2
  temp_directory: ./data/processing-tmp
  parsers:
    pdf.native:
      enabled: true
      priority: 100
    pdf.ocr:
      enabled: false
      priority: 50
      min_text_chars_per_page: 20
    office.docx:
      enabled: true
    office.pptx:
      enabled: true
    office.xlsx:
      enabled: true
    text.csv:
      enabled: true
    text.plain:
      enabled: true
    text.markdown:
      enabled: true
    web.html:
      enabled: false
    image.ocr:
      enabled: false
~~~

Limits shown above are candidate defaults only and must be reconciled with P1.2's approved upload limits, deployment resources and representative test fixtures. A parser cannot override global safety limits.

### 6.2 Capability negotiation

Capabilities are declarative and machine-checkable:

- supported media types and extensions;
- native/OCR/layout/structured mode;
- stream or seekable-file requirement;
- table, asset and source-location extraction;
- language support where known;
- resource profile (light/medium/heavy);
- whether the adapter can process one page/sheet at a time.

The router selects based on required output capabilities. Example: a spreadsheet request requiring cell coordinates cannot select an adapter that only returns flattened text.

### 6.3 Versioning and reproducibility

Record at minimum:

- normalized schema version;
- parser ID and adapter version;
- underlying library name/version;
- OCR engine/model version when used;
- processing profile/config fingerprint;
- source SHA-256 and documentVersionId;
- processing attempt ID and timestamps.

A parser upgrade that can change extracted text or structure must bump adapter version or processing profile version. Reprocessing must create a new derived result revision; downstream chunk/index records should include the processing result version so stale indexes can be identified and rebuilt.

## 7. Processing Strategies

| Strategy | Description | Use when | Not suitable when |
|---|---|---|---|
| Synchronous | Parse within the request-response lifecycle and return the result. | Small trusted text snippets, internal preview/extraction endpoint with strict timeout and low resource cost. | User uploads, large PDFs/Office files, OCR or any operation that can outlive HTTP timeout. |
| Asynchronous | Accept/create durable job, return 202, worker processes and caller polls/subscribes to status. | Default for document upload and all full document processing. | Tiny inline text that must be immediately transformed. |
| Streaming | Stream source bytes from storage to a parser/temp file without loading the entire object into application memory; optionally emit progress/events. | Large source retrieval, download/transfer and incremental ingestion. | It does not mean every parser can parse incrementally; current libraries often require seekable files or whole-document structures. |
| Batch | Submit multiple document-version requests and fan out to bounded independent jobs; aggregate status at batch level. | Workspace imports, bulk migration and multi-file upload. | One giant transaction or unbounded parallel OCR/Office parsing. |

### 7.1 Decision for KnowledgeHub

- **Default:** asynchronous durable processing using the existing Spring-owned job lifecycle and Python worker.
- **Source transfer:** streaming/bounded copy into private temporary storage when parser requires seekability. Do not use `UploadFile.read()` with an unbounded whole-file read for the canonical path.
- **Synchronous:** optional internal operation only for small bounded payloads; it must use the same application use case and parser router.
- **Batch:** orchestration creates one durable job per document version plus an optional batch correlation/summary. Partial success is expected; retry only failed items.
- **Progress:** report coarse stages and bounded percentages. Do not claim parser-level progress if the library exposes none.
- **Concurrency:** cap active jobs globally and by resource profile; OCR and large Office files should have lower concurrency than plain text.
- **Cancellation:** check cancellation between stages/pages where possible. If a library cannot be interrupted safely, terminate its isolated worker process after deadline and mark the attempt accordingly.

## 8. Module Structure

Target structure is an incremental refactor of existing modules, not a wholesale rewrite:

~~~text
rag-service/
└── app/
    ├── api/
    │   ├── v1/
    │   └── v2/
    │       └── documents.py              # compatibility API adapter
    ├── document_processing/
    │   ├── domain/
    │   │   ├── models.py                 # request, result, block, asset, warning
    │   │   ├── parser.py                 # Protocol + capability contracts
    │   │   ├── errors.py                 # stable error taxonomy
    │   │   └── policies.py               # limits, fallback, format policy
    │   ├── application/
    │   │   ├── process_document.py       # main use case
    │   │   ├── process_batch.py          # bounded batch orchestration
    │   │   ├── coordinator.py             # stage orchestration
    │   │   └── ports.py                  # source, result and status ports
    │   ├── infrastructure/
    │   │   ├── detection/
    │   │   │   └── file_type_detector.py
    │   │   ├── registry/
    │   │   │   ├── parser_registry.py
    │   │   │   └── parser_router.py
    │   │   ├── parsers/
    │   │   │   ├── pdf/
    │   │   │   ├── office/
    │   │   │   ├── text/
    │   │   │   ├── web/
    │   │   │   └── image/
    │   │   ├── source/
    │   │   │   └── scoped_source_reader.py
    │   │   ├── artifacts/
    │   │   │   └── processing_result_store.py
    │   │   └── execution/
    │   │       └── parser_executor.py
    │   └── composition.py                # registry/adapter wiring
    └── rag/
        ├── ingest_service.py             # existing durable backend job adapter
        ├── ingest_worker.py              # refactor to call use case
        ├── ingestion.py                  # temporary compatibility facade
        ├── doc_parsing.py                # temporary compatibility facade
        ├── loaders.py                    # legacy format adapters during migration
        └── heading_chunker.py            # downstream chunking strategy
~~~

Module ownership:

- New `document_processing` must not import from `app.api` or concrete vector-store modules.
- `rag.ingest_worker` becomes an adapter/orchestrator: claim job → invoke ProcessDocumentUseCase → pass validated blocks to chunking/index pipeline → report terminal state.
- `doc_parsing.py` and `loaders.py` remain compatibility facades until all supported callers use ParserRouter; remove duplicate dispatch only after tests prove parity.
- Parser adapters may share low-level utilities, but they must not call one another directly. Fallback belongs to the router/application policy.

## 9. Error Handling and Recovery

### 9.1 Stable error taxonomy

The canonical cross-service stage and error code vocabulary is defined in [P1.14 — Parser Stage & Error Catalog](14_PARSER_STAGE_AND_ERROR_CATALOG.md). Parser adapters MUST map library-specific exceptions to those stable codes. Python may retain snake_case internally but wire values use canonical SCREAMING_SNAKE_CASE.

| Code | Category | Retryable? | Typical handling |
|---|---|---:|---|
| `SOURCE_NOT_FOUND` | Source | No | Mark attempt failed; verify version/storage reference. |
| `SOURCE_ACCESS_DENIED` | Security | No | Fail closed; audit safely; do not retry with broader credentials. |
| `SOURCE_CHECKSUM_MISMATCH` | Integrity | No | Quarantine source/result; alert; never parse corrupted/untrusted bytes. |
| `UNSUPPORTED_FORMAT` | Validation | No | Terminal failed with safe supported-format message. |
| `FILE_TYPE_MISMATCH` | Validation/Security | No | Reject or quarantine; never silently trust extension. |
| `FILE_CORRUPT` | Parse | Usually no | Terminal failure; allow explicit replacement/re-upload. |
| `PASSWORD_PROTECTED` | Parse | No | Report unsupported protected document; do not attempt password guessing. |
| `NO_EXTRACTABLE_CONTENT` | Content | No | Failed or review-required according to product policy. |
| `OCR_REQUIRED` | Content capability | Conditional | Route to OCR if enabled; otherwise expose needs_ocr/review-required state. |
| `OCR_DISABLED` | Configuration | No | Mark needs_ocr or unsupported by current profile; no automatic retry. |
| `OCR_ENGINE_UNAVAILABLE` | Dependency | Yes | Retry with bounded backoff if OCR is required and engine outage is transient. |
| `PARSER_TIMEOUT` | Resource | Conditional | Retry at most within policy; repeated timeout is terminal. |
| `RESOURCE_LIMIT_EXCEEDED` | Resource | No | Stop processing; never retry same input under identical limits. |
| `NORMALIZATION_FAILED` | Contract | Usually no | Quarantine result and alert on adapter/schema defect. |
| `RESULT_PERSIST_FAILED` | Storage | Yes | Retry idempotent persistence; do not mark job succeeded before durable write. |
| `DEPENDENCY_UNAVAILABLE` | Infrastructure | Yes | Bounded exponential backoff with jitter; preserve attempt context. |
| `PROCESSING_CANCELLED` | Control | No | Stop safely, clean temporary files and mark cancellation. |
| `INTERNAL_PROCESSING_ERROR` | Internal | Conditional | Safe public message; restricted stack trace in logs, no raw content. |

Retryability is explicit in the domain error; do not infer it solely from HTTP status or exception class.

### 9.2 Failure handling rules

1. Validate source identity/checksum before invoking a parser.
2. A failed parser attempt must not publish partial output as a completed result.
3. Persist normalized result and its manifest idempotently using documentVersionId + processing profile/version + source checksum.
4. Mark job succeeded only after result persistence and required downstream handoff are confirmed.
5. Retry only transient source/storage/backend/engine errors. Corrupt files, unsupported formats and resource-limit violations are terminal.
6. Keep original source immutable. Failed derived artifacts are cleaned asynchronously after a retention window.
7. Use structured error code/category/stage and correlation IDs; never return stack traces, local paths, credentials, raw file content or parser exception internals to the client.
8. Do not retry OCR-required jobs indefinitely when OCR is disabled.
9. On worker restart, resume from durable job state and idempotent stage boundaries; do not depend on in-memory parser state.
10. Temporary files must be created in a private directory with generated names, permissions restricted to the worker, and guaranteed cleanup on success/failure/cancellation.

### 9.3 Resource isolation and hostile-file controls

- Enforce byte, page, sheet, slide, block, output-size, wall-clock and temporary-disk limits.
- Detect archive bombs and excessive ZIP entry counts/expanded size for DOCX/PPTX/XLSX; cap nested relationships and embedded objects.
- Disable external entity/network resolution and remote resource fetching in XML/HTML parsers.
- Do not execute macros, scripts, formulas, embedded executables or active HTML.
- Run heavy or untrusted parsers in a separate process/container with CPU, memory, disk and time quotas; threads alone do not provide crash or memory isolation.
- Run without elevated privileges, with read-only source access, restricted filesystem and no outbound network unless a specific parser dependency requires it.
- Apply malware scanning/quarantine at the storage boundary when a scanner is selected; parser validation is not a malware scanner.
- Keep parser output and embedded metadata untrusted; escape/sanitize before preview or rendering.

## 10. Persistence and Integration Boundaries

### 10.1 Ports

| Port | Responsibility | Owner/adapter |
|---|---|---|
| `ScopedSourceReader` | Open exact immutable source version using short-lived capability; return stream + trusted metadata. | P1.2 storage/internal API adapter. |
| `ProcessingResultStore` | Persist normalized JSON/manifest and derived assets idempotently. | Private derived-artifact storage adapter; provider not selected here. |
| `ProcessingJobPort` | Read cancellation/attempt context and publish stage/progress/terminal outcome. | Existing BackendRegistry/DurableIngestQueue adapter. |
| `ChunkSink` | Accept validated content blocks/chunks for the existing chunk/index pipeline. | Existing backend chunk API and vector/BM25 adapters, downstream of processing. |

Python must not create canonical DocumentVersion rows or decide workspace authorization. Result artifacts are derived data and can be rebuilt from immutable source versions.

### 10.2 Idempotency key

Use a deterministic processing identity:

`documentVersionId + sourceSha256 + processingProfileVersion + parserSetVersion`

A repeated request with the same identity should return/reuse the same completed result or join the existing in-flight attempt. A changed parser/profile version creates a new result revision. Do not use filename as identity.

### 10.3 Integration with existing worker

Target worker flow:

1. Reserve durable job using existing queue adapter.
2. Resolve trusted document-version metadata and scoped source reference from Backend.
3. Call ProcessDocumentUseCase.
4. Persist normalized result.
5. Convert normalized blocks to the existing chunking representation.
6. Replace document-version chunks idempotently and update BM25/vector indexes.
7. Mark job/document state through backend adapter only after required stages complete.

The P1.3 design intentionally separates **processing result ready** from **document searchable/ready**. A parsed result may exist even if embedding/indexing fails; the job model exposes stage-specific progress or stage outcome without conflating parse success with searchable status. Canonical stage codes and the rule for required versus optional stages are defined in P1.14; Job status and Document lifecycle remain separate.

## 11. Testing Strategy

### 11.1 Test layers

| Test type | Scope | Examples |
|---|---|---|
| Domain unit | Contracts, policy, error classification | Unsupported type, capability matching, retryability, normalized schema invariants. |
| Parser adapter unit | One adapter against small fixtures | PDF page order, DOCX headings/tables, PPTX slide order, XLSX sheet/cell coordinates, CSV delimiters, HTML sanitization, OCR confidence. |
| Router/registry unit | Selection and fallback | Extension/MIME/signature mismatch, deterministic tie-break, disabled parser, OCR fallback policy. |
| Application unit | Orchestration with fake ports/parsers | Correct stage order, checksum verification, result validation, idempotency, cancellation, partial failure. |
| API contract | Internal FastAPI endpoints | Auth required, invalid request, safe error envelope, request ID propagation, 202/status compatibility. |
| Worker integration | Backend registry + fake source/result store | Durable retry, restart recovery, job success only after result persistence, deleted document handling. |
| Storage integration | P1.2 adapter | Scoped read, expired capability, checksum/length mismatch, cleanup and no cross-workspace read. |
| Security/resource | Hostile and oversized fixtures | ZIP bomb limits, malformed PDF, HTML script removal, path traversal, external XML entity disabled, timeout/memory caps. |
| Regression | Existing ingest fixtures and retrieval behavior | Existing supported formats still create equivalent chunks/citations within documented tolerances. |
| Performance | Representative corpus | Throughput, peak memory, OCR CPU, concurrency saturation, temp-disk use and p95 processing duration. |

### 11.2 Fixture matrix

Maintain synthetic, non-sensitive fixtures for:

- text PDF, scanned PDF, mixed text/image PDF, encrypted/corrupt PDF;
- DOCX with headings, lists, tables, headers/footers and embedded images;
- PPTX with text, tables, notes and images;
- XLSX with multiple sheets, blank rows, formulas, dates and large ranges;
- CSV with comma/semicolon/tab delimiters, quoted newlines and encoding variants;
- TXT/Markdown with Unicode, long lines, tables, code fences and nested headings;
- HTML with script/style/form content, links, tables, malformed markup and remote resource references;
- PNG/JPEG with clear text, rotated text, low contrast and no text;
- oversized, truncated, mislabeled and malformed container files.

### 11.3 Acceptance criteria

- [ ] All target parsers implement one common interface and expose capabilities/version.
- [ ] ParserRouter selects by detected type + declared capability, not only suffix.
- [ ] Native and OCR paths are distinct; fallback is policy-driven and bounded.
- [ ] Normalized output validates against a versioned schema and preserves source locations.
- [ ] Parser-specific objects do not escape adapter boundaries.
- [ ] Original bytes are read through a scoped P1.2 source port; arbitrary paths/URLs are rejected.
- [ ] Processing result persistence is idempotent and precedes successful job completion.
- [ ] Worker uses bounded concurrency, timeouts and resource limits.
- [ ] Public/internal error responses expose stable codes and safe messages, not raw exceptions.
- [ ] Existing PDF/Office/text/image ingestion regressions pass before legacy loaders are removed.
- [ ] No parser executes macros, scripts, formulas or active content.
- [ ] Metrics/logs include parser ID, version, format, stage and duration without raw document content or sensitive metadata.
- [ ] No claim of production support is made for a parser until adapter, fixture, resource and deployment evidence exists.

## 12. Implementation Roadmap

### P1 — Foundation and compatibility

1. Resolve dependency manifest/lock inconsistency for LiteParse and MarkItDown.
2. Define domain contracts, normalized schema v1 and error taxonomy.
3. Wrap existing PDF, Office, text and legacy image loaders in parser adapters.
4. Add FileTypeDetector and ParserRegistry/Router with deterministic selection.
5. Add application use case and call it from the existing worker.
6. Preserve old `parse_document()` / `build_document_chunks()` APIs as facades during migration.
7. Add golden fixture tests before changing default parser routing.

### P2 — Rich extraction and isolation

1. Add structured CSV and HTML adapters.
2. Add page-level PDF OCR fallback and richer OCR regions/confidence.
3. Add Office embedded-asset extraction and structured tables.
4. Move heavy parsing into isolated process/container execution with quotas.
5. Persist normalized processing artifacts and link them to exact DocumentVersion.
6. Add batch orchestration and per-resource concurrency controls.

### P3 — Quality and advanced capabilities

1. Add layout-aware extraction and reading-order evaluation.
2. Add language detection and configurable multilingual OCR.
3. Add parser evaluation corpus and quality regression metrics.
4. Add selective reprocessing when parser/profile versions change.
5. Add optional image captioning/vision enrichment only as a separately governed stage; never make an LLM a required parser.

## 13. Decisions and Open Questions

| Decision | Proposal | Reason / open point |
|---|---|---|
| Deployment boundary | Keep processing inside existing RAG Service for P1. | Avoid premature service split; extract later only if scaling/isolation requires it. |
| Execution model | Existing durable worker, async by default. | Current architecture already has backend-owned jobs and polling worker. |
| Parser abstraction | Protocol + capability registry + router. | Replace suffix-based branching without coupling pipeline to libraries. |
| Native/OCR | Native first, explicit page-level OCR fallback. | Lower cost and better structure; current PDF scan detection is coarse. |
| Normalized format | Versioned JSON blocks + source locations + asset references. | Stable boundary between parsers, chunking, preview and future processors. |
| Result storage | Derived-artifact port; provider implementation follows P1.2. | Avoid embedding large results in job rows or coupling to a storage vendor. |
| HTML | Add as P1.2/P2 parser only after sanitization and security fixtures. | Not currently in supported extension set. |
| OCR availability | Optional capability, disabled until model/dependency/resource policy is approved. | Current OCR packages exist in requirements, but production readiness is not proven. |
| Process isolation | Required for heavy/untrusted parsers before production scale. | Thread offloading does not isolate memory exhaustion or native-library crashes. |
| Batch semantics | One durable job per document version; batch is correlation/summary. | Enables partial retry and avoids large atomic workflows. |

### Open questions before implementation

1. Which dependency manifest is canonical for deployment: `pyproject.toml`, `requirements.txt`, or a generated lock file? The current declarations differ.
2. Will OCR be enabled in the first release, and what CPU/memory budget is available?
3. Which normalized blocks/assets are required for the first React preview and citation UX?
4. Should processing artifacts be stored in the same object-storage provider as originals or a separate derived-artifact namespace?
5. **Resolved by P1.1/P1.6/P1.14:** Document status is lifecycle only (`ACTIVE | ARCHIVED | DELETED`); Job status is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; processing stage is a separate catalog and processing outcome is projected from the Job.
6. Which parser operations must run in a separate process/container from the initial release?

---

## 14. Final Architecture Decision

Adopt a **modular Document Processing capability inside the existing Python RAG Service**, organized into API, Application, Domain and Infrastructure layers.

- Reuse FastAPI, durable backend job integration, worker lifecycle, current parser libraries/loaders and downstream chunk/index logic.
- Refactor suffix-based dispatch into FileTypeDetector + ParserRegistry + ParserRouter.
- Standardize all parsers on one capability-aware interface and one versioned normalized output.
- Prefer native extraction; use OCR as an explicit, measurable and bounded fallback.
- Keep parsing asynchronous by default, with streaming source transfer and bounded batch fan-out.
- Persist derived results idempotently against immutable DocumentVersion identity.
- Keep Spring as owner of document/version/job/security; Python owns extraction and derived processing only.
- Do not introduce a second processing microservice, broker, parser vendor lock-in or LLM dependency in P1.3.

**P1.3 outcome:** a replaceable, testable parser platform that can add formats and extraction capabilities without rewriting the ingest worker or retrieval pipeline.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
