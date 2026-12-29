# P1.4 — NORMALIZED DOCUMENT SCHEMA

> Phase 1 — Document Intelligence & Parsing Foundation  
> Task P1.4 — Normalized Document Schema  
> Status: DESIGN PROPOSAL; no code, dependency, API or database migration performed.  
> Baseline: source-informed design on `feature/phase-1-document-management`, 29/12/2026.  
> Depends on P1.1 Document Management, P1.2 File Upload & Storage and P1.3 Python Document Processing.

## 1. Purpose and Contract Boundary

Define a canonical, versioned `NormalizedDocument` contract shared by all parser adapters and downstream Phase 1+ capabilities:

- Parser adapters emit the same top-level document envelope and typed block vocabulary.
- Chunking consumes normalized blocks; it does not need to understand PDF/DOCX/XLSX parser objects.
- Preview, citation, search, extraction quality evaluation and future multimodal processing can use the same source locations and asset references.
- Unsupported or unavailable structure is represented as absent/unknown, never fabricated.

**Core principle:** one schema, multiple capabilities. A parser may emit only the structures it can reliably extract. A plain TXT document does not need a Page, Table, Image, BoundingBox or OCR result. A DOCX parser may know paragraph and table order but not stable page numbers. An XLSX parser may know sheet/cell coordinates but not visual page geometry.

This is a derived processing artifact tied to one immutable `DocumentVersion`; it is not the canonical business Document entity, a chunk, a vector record, or an upload request.

**Registration envelope (normative):** Spring registers the stored NormalizedDocument artifact as `document_assets.asset_type = NORMALIZED_DOCUMENT`. Its immutable manifest MUST bind `workspaceId`, `documentId`, `documentVersionId`, `jobId`, `schemaVersion`, `pipelineVersion`, `checksumSha256` and opaque `assetId`. Object key/URL and storage credentials are never part of the public NormalizedDocument schema. Python submits the manifest under the current worker lease; Spring verifies and catalogs it before Job COMPLETED. MVP does not introduce a second `processing_results` table; `document_assets` is the relational artifact catalog.

### 1.1 Scope

In scope:
- Document envelope and document metadata.
- Structure tree, pages, typed content blocks and parent-child relationships.
- Text, heading, paragraph, list, code, table, image, figure and equation representation.
- Source location, page coordinate system, bounding boxes and reading order.
- Asset references, OCR provenance and extraction metadata.
- JSON Schema, examples, validation, versioning and compatibility rules.

Out of scope:
- Original binary storage and upload API (P1.2).
- Parser implementation/registry (P1.3).
- Chunk splitting, embedding, retrieval ranking and vector schema.
- Rendering/preview UI contract beyond stable references and source locations.
- Storing binary image bytes inside the JSON document.

## 2. Source Baseline and Design Implications

### 2.1 Inspected source

| Source | Observed behavior | Implication for this contract |
|---|---|---|
| `rag-service/app/rag/types.py` | Defines `DocumentRecord`, `DocumentChunk`, `VectorRecord`, `IngestJob`, `Citation`; no normalized document/block/page/asset model. `DocumentRecord.version` is a simple integer, not a parser-output schema version. | Introduce a separate normalized schema; do not overload `DocumentRecord` or `DocumentChunk`. |
| `rag-service/app/rag/doc_parsing.py` | `parse_document()` returns `[(page_number, markdown)]`; PDF returns page numbers; Office returns one `None` page; text returns one `None` page. | Current output loses rich block structure and cannot be the long-term cross-format contract. |
| `rag-service/app/rag/ingestion.py` | PDF/Office are Markdown-first; legacy formats use page text and splitters. It creates `DocumentChunk` with documentId, chunkIndex, pageNumber, sectionPath, checksum and metadata. | Keep chunk model downstream; normalized blocks become its input. |
| `rag-service/app/rag/heading_chunker.py` | Preserves Markdown heading paths and page number; table-aware splitting operates on Markdown table text. | Reuse as transitional chunker adapter; structured tables should remain structured before optional Markdown rendering. |
| P1.3 `03_PYTHON_DOCUMENT_PROCESSING.md` | Proposes `NormalizedDocument`, `ContentBlock`, `AssetReference`, source locations and schema version, but its sample is illustrative and not a formal JSON Schema. | P1.4 freezes the detailed contract and validation rules that P1.3 parser adapters must implement. |
| P1.1 / P1.2 | DocumentVersion is immutable; original bytes are private; derived assets are version-scoped; storage keys/paths are not public. | Every normalized result and asset is bound to exact documentVersionId; expose opaque asset IDs, not object keys. |

Focused source review only; no full clone, runtime test, schema validator execution or migration was performed.

### 2.2 REUSE / REFACTOR / EXTEND / CREATE

| Classification | Existing / target component | Decision |
|---|---|---|
| REUSE | P1.3 parser pipeline and adapter boundary | Parser adapters emit normalized objects, not parser-specific library objects. |
| REUSE | `DocumentChunk`, heading chunker, token/character splitters | Keep as downstream chunking/index models. |
| REFACTOR | `parse_document()` tuple of page + Markdown | Keep as compatibility facade during migration; no longer canonical output. |
| EXTEND | Existing `Citation.page_number` and `DocumentChunk.page_number/section_path` | Add documentVersionId, block IDs and richer source locator progressively; preserve old clients during migration. |
| CREATE | NormalizedDocument JSON Schema and typed models | Versioned, validated, parser-neutral contract. |
| CREATE | Page, ContentBlock variants, TableCell, AssetReference, ExtractionMetadata | Typed structures with explicit source provenance. |
| DEFER | Pixel-perfect layout, cross-page table reconstruction, equation semantic parsing, figure understanding | Optional capabilities; do not make them mandatory for schema validity. |

## 3. Contract Design Principles

1. **Version identity:** every result references `documentId` and immutable `documentVersionId`; the schema version is a separate field.
2. **Parser provenance:** parser ID/version, library/version, processing profile and source checksum are recorded.
3. **Typed blocks:** use a discriminated union on `type`; avoid one giant object with dozens of nullable fields.
4. **Optional capability:** missing data is omitted or explicitly unknown; never synthesize page numbers or bounding boxes.
5. **Stable order:** every sibling block has a unique integer `order` within its parent. Document-wide reading order can be expressed by `readingOrder`.
6. **Tree plus references:** blocks form a parent-child tree; references such as caption-to-figure and table-cell-to-asset use IDs, not duplicated nested copies.
7. **Source provenance:** every extracted block points back to source coordinates or a structural locator where available.
8. **No binary in JSON:** images, thumbnails, embedded files and other binary assets are stored separately and represented by AssetReference.
9. **Immutable result:** a normalized result is immutable for one document version + parser/profile identity; reprocessing creates a new result revision.
10. **Separate extraction and interpretation:** OCR text is an extraction result; equation recognition or generated captions must declare method/confidence and must not masquerade as native source text.
11. **Preserve uncertainty:** extraction confidence and warnings are optional and method-specific; absence does not mean confidence is 1.0.
12. **Safe metadata:** embedded author/comments/custom properties are untrusted and may be omitted or redacted by policy.

## 4. Logical Data Model

### 4.1 Entity relationship

~~~mermaid
classDiagram
  class NormalizedDocument {
    +string schemaVersion
    +string documentId
    +string documentVersionId
    +string normalizedDocumentId
    +DocumentMetadata metadata
    +DocumentStructure structure
    +ExtractionMetadata extraction
  }
  class DocumentMetadata {
    +string title
    +string language
    +string sourceMediaType
    +integer sourceSizeBytes
    +string sourceSha256
  }
  class DocumentStructure {
    +Page[] pages
    +Block[] blocks
    +string[] rootBlockIds
  }
  class Page {
    +string pageId
    +integer pageNumber
    +PageGeometry geometry
    +string[] blockIds
  }
  class Block {
    +string blockId
    +string type
    +string parentBlockId
    +integer order
    +integer readingOrder
    +SourceLocation source
  }
  class TextBlock {
    +string text
    +string role
    +string[] childBlockIds
  }
  class TableBlock {
    +TableCell[][] rows
    +integer rowCount
    +integer columnCount
  }
  class ImageBlock {
    +string assetId
    +string altText
    +string captionBlockId
  }
  class EquationBlock {
    +string representation
    +string notation
    +string assetId
  }
  class AssetReference {
    +string assetId
    +string mediaType
    +integer sizeBytes
    +string sha256
    +string storageRef
  }
  class ExtractionMetadata {
    +string parserId
    +string parserVersion
    +string libraryVersion
    +string profileVersion
    +string[] warnings
  }
  NormalizedDocument *-- DocumentMetadata
  NormalizedDocument *-- DocumentStructure
  NormalizedDocument *-- ExtractionMetadata
  DocumentStructure o-- Page
  DocumentStructure o-- Block
  Block <|-- TextBlock
  Block <|-- TableBlock
  Block <|-- ImageBlock
  Block <|-- EquationBlock
  Block --> Block : parent/children
  Page o-- Block : page membership
  ImageBlock --> AssetReference
  EquationBlock --> AssetReference
  NormalizedDocument o-- AssetReference
~~~

The diagram is conceptual: JSON Schema uses a discriminated union rather than inheritance at runtime.

### 4.2 Ownership and relationship rules

| Relationship | Rule |
|---|---|
| Document → DocumentVersion | Owned by Spring Document domain; version is immutable. |
| DocumentVersion → NormalizedDocument | One or more result revisions may exist as parser/profile versions evolve; exactly one is designated active for a processing profile. |
| NormalizedDocument → Page | Zero or more pages. Page numbering is 1-based and local to the source representation. |
| NormalizedDocument → Block | Zero or more blocks in a flat canonical registry with parent IDs; hierarchy is expressed through parentBlockId and child order. |
| Block → child Block | Parent must exist in the same normalized document; no cycles; child order unique per parent. |
| Page → Block | Page block IDs are references to blocks whose source location belongs to that page. A block spanning pages may reference multiple source ranges instead of being duplicated. |
| Block → AssetReference | Asset ID must exist in the same document's asset registry. |
| Block → Caption/Figure | Use explicit relatedBlockIds/captionBlockId references; do not duplicate caption text. |
| Table → TableCell | Cells are nested value objects with row/column indexes and optional source locations; a table cell may reference an asset when it contains an image. |
| Chunk → Block | Downstream chunk stores source block IDs and source ranges; it does not own or mutate normalized blocks. |

### 4.3 IDs and ordering

- `normalizedDocumentId`: opaque ID for one normalized result revision.
- `blockId`, `pageId`, `assetId`: opaque IDs unique within the result. Consumers must not parse their internal representation.
- Recommended deterministic identity: UUIDv5 or equivalent namespaced hash over `documentVersionId + schemaVersion + parserId/parserVersion + profileFingerprint + source locator + block type + stable ordinal`. If the parser cannot provide a stable locator, use the stable traversal ordinal and record that determinism is best-effort.
- Re-running the same parser/profile on identical bytes should preserve IDs where source order/structure is stable. A parser/profile change may legitimately produce different IDs.
- `order` is the zero-based sibling order under one parent; root blocks share the document root as implicit parent.
- `readingOrder` is an optional zero-based global sequence for visual/text reading order. It may differ from structural order for multi-column layouts.
- `pageNumber` is 1-based; `pageIndex` if used internally is zero-based. Never mix them in public JSON.
- Excel row/column indexes are 1-based in this contract; column letters are optional display aids.
- A missing reading order is not equivalent to order zero.

## 5. Field Model

### 5.1 NormalizedDocument envelope

| Field | Required | Type / constraint | Description |
|---|---:|---|---|
| `schemaVersion` | Yes | SemVer-like string, e.g. `1.0.0` | Version of this contract. |
| `normalizedDocumentId` | Yes | Opaque ID | Unique result revision ID. |
| `documentId` | Yes | UUID/string ID | Canonical business document ID from trusted job context. |
| `documentVersionId` | Yes | UUID/string ID | Exact immutable source version. |
| `createdAt` | Yes | RFC 3339 date-time | Result creation time. |
| `metadata` | Yes | DocumentMetadata | Source/document metadata; optional subfields. |
| `structure` | Yes | DocumentStructure | Pages, blocks, root IDs and reading-order index. |
| `assets` | Yes | Array; may be empty | Registry of extracted/derived assets. |
| `extraction` | Yes | ExtractionMetadata | Parser and extraction provenance. |
| `warnings` | Yes | Array; may be empty | Non-fatal extraction issues. |

### 5.2 DocumentMetadata

Required:
- `source`: original source descriptor (media type, extension, size, checksum).
- `title`: may be null when no reliable title is available.

Optional:
- `author`, `subject`, `keywords`, `language`, `createdAt`, `modifiedAt`, `pageCount`, `custom`.
- `custom` is namespaced, size/depth bounded, and filtered for sensitive/reserved keys.
- Metadata origin is recorded per field where practical: `embedded`, `inferred`, `provided`, `unknown`. Do not infer author or creation time from filesystem timestamps unless explicitly labeled.

### 5.3 DocumentStructure and Page

- `pages` may be empty for formats with no meaningful page concept (CSV, XLSX, HTML, TXT, DOCX where pagination is unavailable).
- A parser may choose to emit logical pages/sheets/slides as page-like units only when the contract explicitly identifies `kind` as `page`, `slide`, `sheet` or `section`; do not pretend an XLSX worksheet is a PDF page.
- `pageNumber` is present only for true page sequence; `label` and `kind` express slide/sheet/section identity.
- Page geometry is optional and includes width, height, unit and origin. Coordinates are measured from top-left unless a parser declares otherwise.
- `blockIds` is a convenience index, not a second source of truth; it must agree with block source locations.

### 5.4 Block types

Common fields:
- `blockId`, `type`, `order`, `source` are required.
- `parentBlockId`, `readingOrder`, `bbox`, `confidence`, `relatedBlockIds`, `children` are optional.
- Blocks are typed using `type`; unknown optional attributes go into a bounded `attributes` object only when namespaced and documented.

| Type | Required payload | Optional payload | Typical sources |
|---|---|---|---|
| `heading` | `text`, `level` | `style`, `language` | PDF, DOCX, PPTX, Markdown, HTML |
| `paragraph` | `text` | `language`, `style` | All text-bearing formats |
| `list` | `items` | `ordered`, `start`, `markerStyle` | DOCX, PPTX, HTML, Markdown |
| `list_item` | `text` or child blocks | `ordinal`, `marker` | Nested list structures |
| `table` | `rows`, `rowCount`, `columnCount` | `captionBlockId`, `headerRowCount` | PDF, DOCX, PPTX, XLSX, CSV, HTML |
| `image` | `assetId` | `altText`, `captionBlockId`, `decorative` | PDF, Office, HTML, Image |
| `figure` | `assetId` or child image ref | `captionBlockId`, `label` | PDF, DOCX, PPTX |
| `equation` | `representation` | `notation`, `assetId`, `isInline` | PDF, DOCX, PPTX |
| `code_block` | `text` | `language`, `fence` | Markdown, DOCX, HTML, TXT |
| `caption` | `text` | `targetBlockId`, `label` | PDF, Office |
| `ocr_text` | `text`, `ocr` | `language`, `bbox` | Image, scanned PDF |
| `link` | `text`, `target` | `relationship` | HTML, DOCX, PDF |
| `other` | `text` or attributes | `semanticRole` | Fallback for safe, understood content |

Use `paragraph` for ordinary text and `heading` for semantically identified headings. Do not convert every bold paragraph into a heading without evidence. A figure may contain an image plus caption and nearby explanatory blocks; represent those as related blocks, not one opaque string.

### 5.5 Table representation

Tables preserve rows and cells, rather than only a flattened Markdown string.

Each cell contains:
- `rowIndex`, `columnIndex` (1-based);
- `text` (may be empty for an image-only cell);
- optional `rowSpan`, `columnSpan`, `header`, `blockIds`, `assetIds`, `source`.
- merged cells are represented once with span fields; do not duplicate text across covered cells.
- `rowCount` and `columnCount` describe the logical grid, including merged ranges.
- if the parser cannot reliably infer a header, `headerRowCount` is omitted rather than guessed.
- very large tables may be split into multiple related table blocks with `continuationOfBlockId`; retain original row offsets.

### 5.6 SourceLocation and BoundingBox

Source location is a union of optional coordinate dimensions, not a mandatory PDF page tuple.

Supported locator fields:
- `pageId`, `pageNumber` for paginated sources;
- `slideNumber` for presentations;
- `sheetName`, `cellRange`, `rowIndex`, `columnIndex` for spreadsheets;
- `sectionPath`, `paragraphIndex`, `tableIndex`, `shapeIndex`, `domPath`, `sourceOffset` for structural formats;
- `ranges[]` when a block spans multiple source regions.

Bounding box:
- `x`, `y`, `width`, `height` are required together if bbox exists.
- `coordinateSpace` is required: `normalized`, `pixel`, or `point`.
- `origin` is required: `top_left` or `bottom_left`.
- For normalized coordinates, values are in [0,1] relative to the referenced page/image dimensions.
- For pixel/point coordinates, values are non-negative and must fit the referenced geometry when geometry is known.
- Do not mix normalized and pixel values in one bbox.
- If the parser does not expose reliable geometry, omit bbox.

### 5.7 OCR result

OCR metadata is attached only to OCR-derived blocks or extraction records:
- engine and engineVersion;
- optional modelVersion, language(s), confidence and region bbox;
- confidence is in [0,1] and means engine-reported confidence, not a universal probability of correctness;
- `method` distinguishes `native`, `ocr`, `inferred` and `manual`;
- OCR text must not overwrite native text silently. If both overlap, retain one preferred block and record alternate extraction/provenance through an explicit relation or warning.

### 5.8 AssetReference

Required:
- `assetId`, `kind`, `mediaType`, `sizeBytes`, `sha256`, `storageRef`.
- `storageRef` is an opaque internal reference resolved through an authorized asset API/port; it is never a public bucket/key/path or presigned URL.
- `kind`: `image`, `figure`, `thumbnail`, `page_preview`, `attachment`, `ocr_crop`, `other`.
- Optional: `width`, `height`, `source`, `parentAssetId`, `createdByParser`, `createdAt`, `altText`.
- Binary bytes are stored out-of-line. JSON contains only reference and descriptive metadata.
- Asset references must be scoped to documentVersionId and workspace through backend authorization; guessing assetId must not grant access.

### 5.9 ExtractionMetadata

Required:
- parser ID/version;
- processing profile ID/version;
- normalized schema version;
- source checksum;
- started/completed timestamps;
- extraction status.

Optional:
- library name/version;
- OCR engine/model version;
- warnings;
- per-stage duration;
- language configuration;
- quality indicators (pages processed, OCR pages, text coverage).
- Never include API keys, local absolute paths, raw parser exception stack, source file contents or unredacted sensitive metadata.

## 6. JSON Schema (Draft 2020-12)

The following is the normative v1.0.0 structural contract. Application-level validation in §7 adds cross-reference and semantic constraints that JSON Schema alone cannot fully express.

~~~json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://schemas.knowledgehub.dev/normalized-document/1.0.0/schema.json",
  "title": "KnowledgeHub NormalizedDocument",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schemaVersion",
    "normalizedDocumentId",
    "documentId",
    "documentVersionId",
    "createdAt",
    "metadata",
    "structure",
    "assets",
    "extraction",
    "warnings"
  ],
  "properties": {
    "schemaVersion": { "const": "1.0.0" },
    "normalizedDocumentId": { "$ref": "#/$defs/id" },
    "documentId": { "$ref": "#/$defs/id" },
    "documentVersionId": { "$ref": "#/$defs/id" },
    "createdAt": { "type": "string", "format": "date-time" },
    "metadata": { "$ref": "#/$defs/documentMetadata" },
    "structure": { "$ref": "#/$defs/documentStructure" },
    "assets": {
      "type": "array",
      "items": { "$ref": "#/$defs/assetReference" },
      "maxItems": 10000
    },
    "extraction": { "$ref": "#/$defs/extractionMetadata" },
    "warnings": {
      "type": "array",
      "items": { "$ref": "#/$defs/warning" },
      "maxItems": 10000
    }
  },
  "$defs": {
    "id": {
      "type": "string",
      "minLength": 1,
      "maxLength": 128,
      "pattern": "^[A-Za-z0-9][A-Za-z0-9._:-]*$"
    },
    "nonEmptyText": { "type": "string", "minLength": 1, "maxLength": 2000000 },
    "sha256": { "type": "string", "pattern": "^[a-fA-F0-9]{64}$" },
    "documentMetadata": {
      "type": "object",
      "additionalProperties": false,
      "required": ["source", "title"],
      "properties": {
        "title": { "type": ["string", "null"], "maxLength": 2000 },
        "author": { "type": "string", "maxLength": 1000 },
        "subject": { "type": "string", "maxLength": 4000 },
        "keywords": { "type": "array", "items": { "type": "string", "maxLength": 256 }, "maxItems": 256 },
        "language": { "type": "string", "maxLength": 64 },
        "createdAt": { "type": "string", "format": "date-time" },
        "modifiedAt": { "type": "string", "format": "date-time" },
        "pageCount": { "type": "integer", "minimum": 0 },
        "source": { "$ref": "#/$defs/sourceDescriptor" },
        "custom": {
          "type": "object",
          "maxProperties": 64,
          "propertyNames": { "pattern": "^[a-z][a-z0-9_.-]{0,63}:[a-zA-Z0-9_.-]{1,64}$" },
          "additionalProperties": { "type": ["string", "number", "boolean", "null"] }
        }
      }
    },
    "sourceDescriptor": {
      "type": "object",
      "additionalProperties": false,
      "required": ["mediaType", "sizeBytes", "sha256"],
      "properties": {
        "mediaType": { "type": "string", "minLength": 3, "maxLength": 255 },
        "extension": { "type": "string", "maxLength": 32 },
        "sizeBytes": { "type": "integer", "minimum": 0 },
        "sha256": { "$ref": "#/$defs/sha256" },
        "filename": { "type": "string", "maxLength": 255 }
      }
    },
    "documentStructure": {
      "type": "object",
      "additionalProperties": false,
      "required": ["pages", "blocks", "rootBlockIds"],
      "properties": {
        "pages": { "type": "array", "items": { "$ref": "#/$defs/page" }, "maxItems": 100000 },
        "blocks": { "type": "array", "items": { "$ref": "#/$defs/block" }, "maxItems": 1000000 },
        "rootBlockIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true, "maxItems": 1000000 },
        "readingOrderBlockIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true, "maxItems": 1000000 }
      }
    },
    "page": {
      "type": "object",
      "additionalProperties": false,
      "required": ["pageId", "kind", "blockIds"],
      "properties": {
        "pageId": { "$ref": "#/$defs/id" },
        "kind": { "enum": ["page", "slide", "sheet", "section", "frame"] },
        "pageNumber": { "type": "integer", "minimum": 1 },
        "label": { "type": "string", "maxLength": 512 },
        "blockIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true },
        "geometry": { "$ref": "#/$defs/pageGeometry" },
        "source": { "$ref": "#/$defs/sourceLocation" }
      }
    },
    "pageGeometry": {
      "type": "object",
      "additionalProperties": false,
      "required": ["width", "height", "unit", "origin"],
      "properties": {
        "width": { "type": "number", "exclusiveMinimum": 0 },
        "height": { "type": "number", "exclusiveMinimum": 0 },
        "unit": { "enum": ["point", "pixel", "inch", "normalized"] },
        "origin": { "enum": ["top_left", "bottom_left"] },
        "rotationDegrees": { "type": "integer", "enum": [0, 90, 180, 270] }
      }
    },
    "bbox": {
      "type": "object",
      "additionalProperties": false,
      "required": ["x", "y", "width", "height", "coordinateSpace", "origin"],
      "properties": {
        "x": { "type": "number", "minimum": 0 },
        "y": { "type": "number", "minimum": 0 },
        "width": { "type": "number", "exclusiveMinimum": 0 },
        "height": { "type": "number", "exclusiveMinimum": 0 },
        "coordinateSpace": { "enum": ["normalized", "pixel", "point"] },
        "origin": { "enum": ["top_left", "bottom_left"] }
      },
      "allOf": [
        {
          "if": { "properties": { "coordinateSpace": { "const": "normalized" } } },
          "then": {
            "properties": {
              "x": { "maximum": 1 },
              "y": { "maximum": 1 },
              "width": { "maximum": 1 },
              "height": { "maximum": 1 }
            }
          }
        }
      ]
    },
    "sourceLocation": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "pageId": { "$ref": "#/$defs/id" },
        "pageNumber": { "type": "integer", "minimum": 1 },
        "slideNumber": { "type": "integer", "minimum": 1 },
        "sheetName": { "type": "string", "maxLength": 255 },
        "cellRange": { "type": "string", "maxLength": 128 },
        "rowIndex": { "type": "integer", "minimum": 1 },
        "columnIndex": { "type": "integer", "minimum": 1 },
        "sectionPath": { "type": "array", "items": { "type": "string", "maxLength": 512 }, "maxItems": 64 },
        "paragraphIndex": { "type": "integer", "minimum": 0 },
        "tableIndex": { "type": "integer", "minimum": 0 },
        "shapeIndex": { "type": "integer", "minimum": 0 },
        "domPath": { "type": "string", "maxLength": 2048 },
        "sourceOffset": {
          "type": "object",
          "additionalProperties": false,
          "required": ["start", "end", "unit"],
          "properties": {
            "start": { "type": "integer", "minimum": 0 },
            "end": { "type": "integer", "minimum": 0 },
            "unit": { "enum": ["byte", "character"] }
          }
        },
        "ranges": { "type": "array", "items": { "$ref": "#/$defs/sourceRange" }, "maxItems": 1000 }
      },
      "minProperties": 1
    },
    "sourceRange": {
      "type": "object",
      "additionalProperties": false,
      "required": ["pageNumber"],
      "properties": {
        "pageNumber": { "type": "integer", "minimum": 1 },
        "bbox": { "$ref": "#/$defs/bbox" }
      }
    },
    "baseBlock": {
      "type": "object",
      "required": ["blockId", "type", "order", "source"],
      "properties": {
        "blockId": { "$ref": "#/$defs/id" },
        "type": { "type": "string" },
        "parentBlockId": { "$ref": "#/$defs/id" },
        "order": { "type": "integer", "minimum": 0 },
        "readingOrder": { "type": "integer", "minimum": 0 },
        "source": { "$ref": "#/$defs/sourceLocation" },
        "bbox": { "$ref": "#/$defs/bbox" },
        "confidence": { "type": "number", "minimum": 0, "maximum": 1 },
        "relatedBlockIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true },
        "attributes": { "type": "object", "maxProperties": 64 }
      }
    },
    "textBlock": {
      "allOf": [
        { "$ref": "#/$defs/baseBlock" },
        {
          "type": "object",
          "required": ["text"],
          "properties": {
            "type": { "enum": ["heading", "paragraph", "code_block", "caption", "link", "other"] },
            "text": { "$ref": "#/$defs/nonEmptyText" },
            "language": { "type": "string", "maxLength": 64 },
            "level": { "type": "integer", "minimum": 1, "maximum": 6 },
            "target": { "type": "string", "maxLength": 4096 },
            "targetBlockId": { "$ref": "#/$defs/id" },
            "notation": { "type": "string", "maxLength": 128 },
            "isInline": { "type": "boolean" }
          },
          "allOf": [
            {
              "if": { "properties": { "type": { "const": "heading" } } },
              "then": { "required": ["level"] }
            },
            {
              "if": { "properties": { "type": { "const": "link" } } },
              "then": { "required": ["target"] }
            }
          ]
        }
      ],
      "unevaluatedProperties": false
    },
    "listBlock": {
      "allOf": [
        { "$ref": "#/$defs/baseBlock" },
        {
          "type": "object",
          "required": ["type", "items"],
          "properties": {
            "type": { "const": "list" },
            "ordered": { "type": "boolean" },
            "start": { "type": "integer" },
            "markerStyle": { "type": "string", "maxLength": 64 },
            "items": { "type": "array", "items": { "$ref": "#/$defs/listItem" }, "minItems": 1, "maxItems": 100000 }
          }
        }
      ],
      "unevaluatedProperties": false
    },
    "listItem": {
      "type": "object",
      "additionalProperties": false,
      "required": ["itemId", "order"],
      "properties": {
        "itemId": { "$ref": "#/$defs/id" },
        "order": { "type": "integer", "minimum": 0 },
        "text": { "type": "string", "maxLength": 2000000 },
        "childBlockIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true },
        "marker": { "type": "string", "maxLength": 32 }
      },
      "anyOf": [{ "required": ["text"] }, { "required": ["childBlockIds"] }]
    },
    "tableBlock": {
      "allOf": [
        { "$ref": "#/$defs/baseBlock" },
        {
          "type": "object",
          "required": ["type", "rows", "rowCount", "columnCount"],
          "properties": {
            "type": { "const": "table" },
            "rows": { "type": "array", "items": { "$ref": "#/$defs/tableRow" }, "maxItems": 100000 },
            "rowCount": { "type": "integer", "minimum": 0 },
            "columnCount": { "type": "integer", "minimum": 0 },
            "headerRowCount": { "type": "integer", "minimum": 0 },
            "captionBlockId": { "$ref": "#/$defs/id" },
            "continuationOfBlockId": { "$ref": "#/$defs/id" }
          }
        }
      ],
      "unevaluatedProperties": false
    },
    "tableRow": {
      "type": "object",
      "additionalProperties": false,
      "required": ["rowIndex", "cells"],
      "properties": {
        "rowIndex": { "type": "integer", "minimum": 1 },
        "cells": { "type": "array", "items": { "$ref": "#/$defs/tableCell" }, "maxItems": 10000 }
      }
    },
    "tableCell": {
      "type": "object",
      "additionalProperties": false,
      "required": ["rowIndex", "columnIndex", "text"],
      "properties": {
        "rowIndex": { "type": "integer", "minimum": 1 },
        "columnIndex": { "type": "integer", "minimum": 1 },
        "text": { "type": "string", "maxLength": 2000000 },
        "rowSpan": { "type": "integer", "minimum": 1 },
        "columnSpan": { "type": "integer", "minimum": 1 },
        "header": { "type": "boolean" },
        "blockIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true },
        "assetIds": { "type": "array", "items": { "$ref": "#/$defs/id" }, "uniqueItems": true },
        "source": { "$ref": "#/$defs/sourceLocation" }
      }
    },
    "imageBlock": {
      "allOf": [
        { "$ref": "#/$defs/baseBlock" },
        {
          "type": "object",
          "required": ["type", "assetId"],
          "properties": {
            "type": { "enum": ["image", "figure"] },
            "assetId": { "$ref": "#/$defs/id" },
            "altText": { "type": "string", "maxLength": 4000 },
            "captionBlockId": { "$ref": "#/$defs/id" },
            "decorative": { "type": "boolean" },
            "label": { "type": "string", "maxLength": 128 }
          }
        }
      ],
      "unevaluatedProperties": false
    },
    "equationBlock": {
      "allOf": [
        { "$ref": "#/$defs/baseBlock" },
        {
          "type": "object",
          "required": ["type", "representation"],
          "properties": {
            "type": { "const": "equation" },
            "representation": { "$ref": "#/$defs/nonEmptyText" },
            "notation": { "enum": ["latex", "mathml", "plain", "unknown"] },
            "assetId": { "$ref": "#/$defs/id" },
            "isInline": { "type": "boolean" }
          }
        }
      ],
      "unevaluatedProperties": false
    },
    "ocrBlock": {
      "allOf": [
        { "$ref": "#/$defs/baseBlock" },
        {
          "type": "object",
          "required": ["type", "text", "ocr"],
          "properties": {
            "type": { "const": "ocr_text" },
            "text": { "$ref": "#/$defs/nonEmptyText" },
            "ocr": { "$ref": "#/$defs/ocrMetadata" },
            "language": { "type": "string", "maxLength": 64 }
          }
        }
      ],
      "unevaluatedProperties": false
    },
    "block": {
      "oneOf": [
        { "$ref": "#/$defs/textBlock" },
        { "$ref": "#/$defs/listBlock" },
        { "$ref": "#/$defs/tableBlock" },
        { "$ref": "#/$defs/imageBlock" },
        { "$ref": "#/$defs/equationBlock" },
        { "$ref": "#/$defs/ocrBlock" }
      ]
    },
    "assetReference": {
      "type": "object",
      "additionalProperties": false,
      "required": ["assetId", "kind", "mediaType", "sizeBytes", "sha256", "storageRef"],
      "properties": {
        "assetId": { "$ref": "#/$defs/id" },
        "kind": { "enum": ["image", "figure", "thumbnail", "page_preview", "attachment", "ocr_crop", "other"] },
        "mediaType": { "type": "string", "minLength": 3, "maxLength": 255 },
        "sizeBytes": { "type": "integer", "minimum": 0 },
        "sha256": { "$ref": "#/$defs/sha256" },
        "storageRef": { "type": "string", "minLength": 1, "maxLength": 1024 },
        "width": { "type": "integer", "minimum": 1 },
        "height": { "type": "integer", "minimum": 1 },
        "source": { "$ref": "#/$defs/sourceLocation" },
        "parentAssetId": { "$ref": "#/$defs/id" },
        "createdByParser": { "type": "string", "maxLength": 128 },
        "createdAt": { "type": "string", "format": "date-time" },
        "altText": { "type": "string", "maxLength": 4000 }
      }
    },
    "ocrMetadata": {
      "type": "object",
      "additionalProperties": false,
      "required": ["engine", "engineVersion", "method"],
      "properties": {
        "engine": { "type": "string", "minLength": 1, "maxLength": 128 },
        "engineVersion": { "type": "string", "minLength": 1, "maxLength": 128 },
        "modelVersion": { "type": "string", "maxLength": 128 },
        "languages": { "type": "array", "items": { "type": "string", "maxLength": 32 }, "maxItems": 32 },
        "confidence": { "type": "number", "minimum": 0, "maximum": 1 },
        "method": { "enum": ["ocr", "native", "inferred", "manual"] }
      }
    },
    "extractionMetadata": {
      "type": "object",
      "additionalProperties": false,
      "required": ["parserId", "parserVersion", "profileId", "profileVersion", "schemaVersion", "sourceSha256", "status", "startedAt", "completedAt"],
      "properties": {
        "parserId": { "type": "string", "minLength": 1, "maxLength": 128 },
        "parserVersion": { "type": "string", "minLength": 1, "maxLength": 128 },
        "library": { "type": "string", "maxLength": 128 },
        "libraryVersion": { "type": "string", "maxLength": 128 },
        "profileId": { "type": "string", "minLength": 1, "maxLength": 128 },
        "profileVersion": { "type": "string", "minLength": 1, "maxLength": 128 },
        "schemaVersion": { "const": "1.0.0" },
        "sourceSha256": { "$ref": "#/$defs/sha256" },
        "status": { "enum": ["completed", "completed_with_warnings"] },
        "startedAt": { "type": "string", "format": "date-time" },
        "completedAt": { "type": "string", "format": "date-time" },
        "stages": { "type": "array", "items": { "$ref": "#/$defs/stageMetric" }, "maxItems": 64 },
        "quality": { "type": "object", "maxProperties": 64 }
      }
    },
    "stageMetric": {
      "type": "object",
      "additionalProperties": false,
      "required": ["stage", "durationMs"],
      "properties": {
        "stage": { "type": "string", "maxLength": 128 },
        "durationMs": { "type": "integer", "minimum": 0 },
        "itemsProcessed": { "type": "integer", "minimum": 0 }
      }
    },
    "warning": {
      "type": "object",
      "additionalProperties": false,
      "required": ["code", "message", "stage"],
      "properties": {
        "code": { "type": "string", "pattern": "^[A-Z0-9_]{2,64}$" },
        "message": { "type": "string", "minLength": 1, "maxLength": 2000 },
        "stage": { "type": "string", "maxLength": 128 },
        "blockId": { "$ref": "#/$defs/id" },
        "pageNumber": { "type": "integer", "minimum": 1 },
        "severity": { "enum": ["info", "warning"] }
      }
    }
  }
}
~~~

Schema note: the JSON Schema validates shape and primitive constraints. Referential integrity (IDs, parent cycles, page membership, asset links, order uniqueness) is enforced by the application validator in §7. The schema's `storageRef` is an internal opaque reference; never serialize raw storage keys, bucket names, local paths or signed URLs into public API responses.

## 7. Validation Rules

### 7.1 Required and optional fields

| Scope | Required | Optional / capability-dependent |
|---|---|---|
| Document | schemaVersion, normalizedDocumentId, documentId, documentVersionId, createdAt, metadata, structure, assets, extraction, warnings | none at envelope level; arrays may be empty |
| Metadata | source, title (nullable) | author, subject, language, dates, pageCount, keywords, custom |
| Source descriptor | mediaType, sizeBytes, sha256 | extension, display filename |
| Structure | pages, blocks, rootBlockIds | readingOrderBlockIds |
| Page | pageId, kind, blockIds | pageNumber, label, geometry, source |
| Block common | blockId, type, order, source | parentBlockId, readingOrder, bbox, confidence, relatedBlockIds, attributes |
| Heading | text, level | language/style |
| Paragraph/code/caption | text | language/style/target relation |
| Table | rows, rowCount, columnCount | headerRowCount, caption, continuation |
| Image/figure | assetId | altText, caption, bbox |
| Equation | representation | notation, image asset, inline flag |
| OCR block | text, OCR engine/version/method | language, confidence, bbox |
| Asset | assetId, kind, mediaType, sizeBytes, sha256, storageRef | dimensions, source, altText, parent |
| Extraction | parser/profile/schema/source versions, status, timestamps | library, stages, quality metrics |

### 7.2 Structural validation

Application validator must enforce:

1. IDs are unique within their namespace; block IDs, page IDs and asset IDs cannot collide within the same respective registry.
2. Every rootBlockId exists and has no parentBlockId.
3. Every non-root block's parentBlockId exists.
4. Parent-child graph is acyclic; maximum nesting depth is bounded (suggested 64).
5. Sibling `order` values are unique and contiguous or explicitly documented as sparse; choose contiguous zero-based ordering for v1.
6. `readingOrderBlockIds`, when present, references existing blocks and has no duplicates.
7. A block may appear in multiple page indexes only when its source ranges explicitly span those pages.
8. Every page.blockId references an existing block and agrees with source.pageId/pageNumber where available.
9. Every image/figure/equation assetId and table-cell assetIds exist in the document asset registry.
10. Every captionBlockId/targetBlockId/relatedBlockIds references an existing compatible block; self-reference is forbidden.
11. `rowCount` equals rows count; columnCount is at least the maximum logical cell extent; cell coordinates/spans do not overlap invalidly.
12. Source ranges satisfy start <= end; source offsets use one declared unit.
13. Bboxes have positive width/height and fit known page/image geometry after coordinate conversion.
14. Source checksum equals the trusted immutable DocumentVersion checksum; documentId/versionId must match the job context.
15. Extraction source checksum and envelope metadata source checksum must match.
16. Asset references are scoped to the same documentVersionId and are resolvable by the authorized artifact adapter.
17. A `completed` result must satisfy the configured minimum content policy; an empty file may be completed only if the format/product explicitly allows metadata-only documents.
18. Parser output must not contain NaN/Infinity, invalid Unicode, oversized strings, excessive nesting or unbounded attributes.
19. Embedded metadata keys must be filtered; reserved keys such as workspaceId, ownerId, status, storageKey, storagePath and authorization claims are forbidden.
20. Unknown block type is rejected in schema v1; a future major schema can add types. Unknown optional namespaced metadata may be ignored only where the schema explicitly permits it.

### 7.3 Limits

Suggested initial ceilings (to be aligned with P1.2 upload limits and deployment resources; not runtime facts):

| Item | Proposed ceiling |
|---|---:|
| JSON result size | 50 MiB |
| Blocks per document | 1,000,000 |
| Pages/logical units | 100,000 |
| Assets | 10,000 |
| Warnings | 10,000 |
| Text per block | 2,000,000 characters |
| Metadata custom properties | 64 |
| Nesting depth | 64 |
| Table rows | 100,000 |
| Cells per row | 10,000 |
| Related IDs per block | 10,000 |

The service must reject or split output before exceeding limits. Splitting a large table/document must preserve continuation references and original source coordinates. Do not silently truncate source content and still report a complete result.

### 7.4 Invalid document handling

| Condition | Handling | Result/job behavior |
|---|---|---|
| Invalid JSON shape / unknown schema version | Reject normalized artifact | `NORMALIZATION_SCHEMA_INVALID`, no successful processing result |
| Source checksum mismatch | Quarantine result and source reference; alert | Terminal integrity failure |
| Duplicate block/page/asset ID | Reject result | `NORMALIZATION_REFERENCE_INVALID` |
| Parent missing or cycle | Reject result | `NORMALIZATION_HIERARCHY_INVALID` |
| Asset reference unresolved | Reject if required content asset; otherwise warning only when block explicitly marked unavailable | `ASSET_REFERENCE_INVALID` or warning |
| Missing page/bbox unsupported by format | Valid; omit fields | No error |
| Parser returns no text for image-only file | Valid only if image assets were extracted and policy allows image-only result; otherwise `NO_EXTRACTABLE_CONTENT` |
| Partial extraction (some pages/sheets failed) | Persist only if policy allows partial result and warnings identify missing regions | `completed_with_warnings` |
| Oversized result | Stop and fail or split with continuation metadata | `RESOURCE_LIMIT_EXCEEDED` |
| Parser exception | Translate to stable error taxonomy; do not persist partial success | Parser-stage failure |
| Unknown optional metadata key | Ignore or preserve only within namespaced custom map | No failure |
| Unsupported block type in v1 | Reject | Schema compatibility failure |

A failed normalized result is not a partial successful document. If partial mode is explicitly enabled, the result must declare completed_with_warnings and enumerate missing source ranges/pages.

## 8. Three Canonical Examples

Examples are intentionally compact. They show the same envelope with format-specific capabilities; they are illustrative fixtures, not claims that every current parser emits these structures.

### 8.1 PDF — pages, headings, paragraphs, figure, OCR and bounding boxes

~~~json
{
  "schemaVersion": "1.0.0",
  "normalizedDocumentId": "ndoc-pdf-001",
  "documentId": "doc-001",
  "documentVersionId": "ver-001",
  "createdAt": "2026-12-29T10:00:00Z",
  "metadata": {
    "title": "Introduction to Retrieval",
    "author": "Example Author",
    "language": "en",
    "pageCount": 2,
    "source": {
      "mediaType": "application/pdf",
      "extension": ".pdf",
      "sizeBytes": 245760,
      "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "filename": "retrieval-intro.pdf"
    }
  },
  "structure": {
    "pages": [
      {
        "pageId": "page-1",
        "kind": "page",
        "pageNumber": 1,
        "label": "1",
        "blockIds": ["b-heading-1", "b-para-1", "b-figure-1"]
      },
      {
        "pageId": "page-2",
        "kind": "page",
        "pageNumber": 2,
        "label": "2",
        "blockIds": ["b-ocr-1"]
      }
    ],
    "rootBlockIds": ["b-heading-1", "b-para-1", "b-figure-1", "b-ocr-1"],
    "readingOrderBlockIds": ["b-heading-1", "b-para-1", "b-figure-1", "b-ocr-1"],
    "blocks": [
      {
        "blockId": "b-heading-1",
        "type": "heading",
        "order": 0,
        "readingOrder": 0,
        "source": {"pageId": "page-1", "pageNumber": 1},
        "bbox": {"x": 0.1, "y": 0.08, "width": 0.7, "height": 0.06, "coordinateSpace": "normalized", "origin": "top_left"},
        "text": "Introduction",
        "level": 1
      },
      {
        "blockId": "b-para-1",
        "type": "paragraph",
        "order": 1,
        "readingOrder": 1,
        "source": {"pageId": "page-1", "pageNumber": 1},
        "bbox": {"x": 0.1, "y": 0.18, "width": 0.78, "height": 0.2, "coordinateSpace": "normalized", "origin": "top_left"},
        "text": "Retrieval systems locate relevant passages from a document collection."
      },
      {
        "blockId": "b-figure-1",
        "type": "figure",
        "order": 2,
        "readingOrder": 2,
        "source": {"pageId": "page-1", "pageNumber": 1},
        "bbox": {"x": 0.2, "y": 0.45, "width": 0.6, "height": 0.3, "coordinateSpace": "normalized", "origin": "top_left"},
        "assetId": "asset-figure-1",
        "captionBlockId": "b-caption-1",
        "label": "Figure 1"
      },
      {
        "blockId": "b-caption-1",
        "type": "caption",
        "parentBlockId": "b-figure-1",
        "order": 0,
        "source": {"pageId": "page-1", "pageNumber": 1},
        "text": "Figure 1 — Retrieval flow."
      },
      {
        "blockId": "b-ocr-1",
        "type": "ocr_text",
        "order": 3,
        "readingOrder": 3,
        "source": {"pageId": "page-2", "pageNumber": 2},
        "bbox": {"x": 0.12, "y": 0.2, "width": 0.72, "height": 0.1, "coordinateSpace": "normalized", "origin": "top_left"},
        "text": "Scanned note captured by OCR.",
        "ocr": {
          "engine": "rapidocr",
          "engineVersion": "1.0",
          "modelVersion": "model-2026-01",
          "languages": ["en"],
          "confidence": 0.94,
          "method": "ocr"
        }
      }
    ]
  },
  "assets": [
    {
      "assetId": "asset-figure-1",
      "kind": "figure",
      "mediaType": "image/png",
      "sizeBytes": 18342,
      "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "storageRef": "assetref:opaque-figure-1",
      "width": 1200,
      "height": 600,
      "source": {"pageId": "page-1", "pageNumber": 1},
      "altText": "Retrieval flow diagram"
    }
  ],
  "extraction": {
    "parserId": "pdf.native+ocr",
    "parserVersion": "1.0.0",
    "library": "parser-adapter",
    "libraryVersion": "1.0",
    "profileId": "standard",
    "profileVersion": "1",
    "schemaVersion": "1.0.0",
    "sourceSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "status": "completed_with_warnings",
    "startedAt": "2026-12-29T09:59:50Z",
    "completedAt": "2026-12-29T10:00:00Z"
  },
  "warnings": [
    {"code": "OCR_USED", "message": "Page 2 required OCR extraction.", "stage": "parse", "pageNumber": 2, "severity": "info"}
  ]
}
~~~

PDF notes:
- Page number and bbox exist because the PDF parser can expose them.
- Native and OCR blocks are distinguishable.
- Figure bytes live outside JSON; the block refers to an asset ID.
- Caption is a separate related block. In a strict tree implementation, caption parentage and figure.captionBlockId must be mutually consistent; the validator must verify this.
- The example's source checksum values are synthetic fixture values.

### 8.2 DOCX — paragraphs, heading hierarchy, list and table without fabricated pagination

~~~json
{
  "schemaVersion": "1.0.0",
  "normalizedDocumentId": "ndoc-docx-001",
  "documentId": "doc-002",
  "documentVersionId": "ver-002",
  "createdAt": "2026-12-29T10:05:00Z",
  "metadata": {
    "title": "Project Specification",
    "language": "en",
    "source": {
      "mediaType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "extension": ".docx",
      "sizeBytes": 81920,
      "sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      "filename": "specification.docx"
    }
  },
  "structure": {
    "pages": [],
    "rootBlockIds": ["d-heading-1", "d-paragraph-1", "d-list-1", "d-table-1"],
    "readingOrderBlockIds": ["d-heading-1", "d-paragraph-1", "d-list-1", "d-table-1"],
    "blocks": [
      {
        "blockId": "d-heading-1",
        "type": "heading",
        "order": 0,
        "readingOrder": 0,
        "source": {"paragraphIndex": 0, "sectionPath": ["1 Overview"]},
        "text": "Overview",
        "level": 1
      },
      {
        "blockId": "d-paragraph-1",
        "type": "paragraph",
        "order": 1,
        "readingOrder": 1,
        "source": {"paragraphIndex": 1, "sectionPath": ["1 Overview"]},
        "text": "This document defines the initial project scope."
      },
      {
        "blockId": "d-list-1",
        "type": "list",
        "order": 2,
        "readingOrder": 2,
        "source": {"paragraphIndex": 2, "sectionPath": ["1 Overview"]},
        "ordered": false,
        "items": [
          {"itemId": "li-1", "order": 0, "text": "Define requirements", "marker": "•"},
          {"itemId": "li-2", "order": 1, "text": "Review architecture", "marker": "•"}
        ]
      },
      {
        "blockId": "d-table-1",
        "type": "table",
        "order": 3,
        "readingOrder": 3,
        "source": {"tableIndex": 0, "sectionPath": ["1 Overview"]},
        "rowCount": 2,
        "columnCount": 2,
        "headerRowCount": 1,
        "rows": [
          {
            "rowIndex": 1,
            "cells": [
              {"rowIndex": 1, "columnIndex": 1, "text": "Item", "header": true},
              {"rowIndex": 1, "columnIndex": 2, "text": "Owner", "header": true}
            ]
          },
          {
            "rowIndex": 2,
            "cells": [
              {"rowIndex": 2, "columnIndex": 1, "text": "Parser", "header": false},
              {"rowIndex": 2, "columnIndex": 2, "text": "Python service", "header": false}
            ]
          }
        ]
      }
    ]
  },
  "assets": [],
  "extraction": {
    "parserId": "office.docx",
    "parserVersion": "1.0.0",
    "library": "python-docx-adapter",
    "libraryVersion": "1.0",
    "profileId": "standard",
    "profileVersion": "1",
    "schemaVersion": "1.0.0",
    "sourceSha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    "status": "completed",
    "startedAt": "2026-12-29T10:04:58Z",
    "completedAt": "2026-12-29T10:05:00Z"
  },
  "warnings": []
}
~~~

DOCX notes:
- `pages` is empty because python-docx-style structural parsing does not provide reliable rendered pagination.
- Paragraph indexes and section paths preserve logical order.
- A future layout-capable DOCX renderer may add page references without changing the base block contract.

### 8.3 XLSX — logical sheet, cell coordinates and structured table

~~~json
{
  "schemaVersion": "1.0.0",
  "normalizedDocumentId": "ndoc-xlsx-001",
  "documentId": "doc-003",
  "documentVersionId": "ver-003",
  "createdAt": "2026-12-29T10:10:00Z",
  "metadata": {
    "title": "Quarterly Metrics",
    "language": "en",
    "source": {
      "mediaType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "extension": ".xlsx",
      "sizeBytes": 65536,
      "sha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "filename": "metrics.xlsx"
    }
  },
  "structure": {
    "pages": [
      {
        "pageId": "sheet-summary",
        "kind": "sheet",
        "label": "Summary",
        "blockIds": ["x-heading-1", "x-table-1"]
      }
    ],
    "rootBlockIds": ["x-heading-1", "x-table-1"],
    "readingOrderBlockIds": ["x-heading-1", "x-table-1"],
    "blocks": [
      {
        "blockId": "x-heading-1",
        "type": "heading",
        "order": 0,
        "readingOrder": 0,
        "source": {"sheetName": "Summary", "cellRange": "A1:B1"},
        "text": "Quarterly Metrics",
        "level": 1
      },
      {
        "blockId": "x-table-1",
        "type": "table",
        "order": 1,
        "readingOrder": 1,
        "source": {"sheetName": "Summary", "cellRange": "A3:B5"},
        "rowCount": 3,
        "columnCount": 2,
        "headerRowCount": 1,
        "rows": [
          {
            "rowIndex": 3,
            "cells": [
              {"rowIndex": 3, "columnIndex": 1, "text": "Quarter", "header": true, "source": {"sheetName": "Summary", "cellRange": "A3"}},
              {"rowIndex": 3, "columnIndex": 2, "text": "Revenue", "header": true, "source": {"sheetName": "Summary", "cellRange": "B3"}}
            ]
          },
          {
            "rowIndex": 4,
            "cells": [
              {"rowIndex": 4, "columnIndex": 1, "text": "Q1", "header": false, "source": {"sheetName": "Summary", "cellRange": "A4"}},
              {"rowIndex": 4, "columnIndex": 2, "text": "125000", "header": false, "source": {"sheetName": "Summary", "cellRange": "B4"}}
            ]
          },
          {
            "rowIndex": 5,
            "cells": [
              {"rowIndex": 5, "columnIndex": 1, "text": "Q2", "header": false, "source": {"sheetName": "Summary", "cellRange": "A5"}},
              {"rowIndex": 5, "columnIndex": 2, "text": "139000", "header": false, "source": {"sheetName": "Summary", "cellRange": "B5"}}
            ]
          }
        ]
      }
    ]
  },
  "assets": [],
  "extraction": {
    "parserId": "office.xlsx",
    "parserVersion": "1.0.0",
    "library": "openpyxl-adapter",
    "libraryVersion": "1.0",
    "profileId": "spreadsheet-values",
    "profileVersion": "1",
    "schemaVersion": "1.0.0",
    "sourceSha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    "status": "completed",
    "startedAt": "2026-12-29T10:09:55Z",
    "completedAt": "2026-12-29T10:10:00Z"
  },
  "warnings": []
}
~~~

XLSX notes:
- The logical unit is a sheet, not a PDF page; pageNumber is intentionally absent.
- `rowIndex` and `columnIndex` are Excel 1-based coordinates.
- The example stores rendered cell values as strings. A future schema minor version may add typed cell values/formula metadata while preserving the text fallback.

## 9. Data Flow

~~~mermaid
sequenceDiagram
  autonumber
  participant BE as Spring Job / DocumentVersion
  participant W as Python Ingest Worker
  participant P as Parser Adapter
  participant V as Normalization Validator
  participant S as Derived Artifact Store
  participant C as Chunker / Indexer
  BE->>W: Job(documentId, documentVersionId, sourceRef, checksum)
  W->>P: Parse exact immutable source version
  P-->>W: Parser-native extraction blocks + assets
  W->>V: Normalize + validate schema v1
  V->>V: Validate IDs, hierarchy, locations, assets, limits
  V-->>W: Validated NormalizedDocument
  W->>S: Persist immutable JSON + asset references
  S-->>W: normalizedDocumentId + artifactRef
  W->>C: Normalized blocks + source provenance
  C-->>W: Version-scoped chunks
  W->>BE: Processing result reference + stage outcome
  BE-->>W: Accepted / terminal state
~~~

### 9.1 Pipeline ownership

1. Spring supplies trusted document/version/job identity and exact source capability.
2. Python parser returns typed parser output and temporary extracted assets.
3. Normalizer maps output to schema v1; validator checks structure and provenance.
4. Artifact adapter stores normalized JSON and assets out-of-line, version-scoped and idempotently.
5. Chunker consumes normalized blocks and produces DocumentChunk/index records with source block IDs.
6. Backend records processing result reference and stage/job status.
7. UI/preview resolves assets only through authorized Spring endpoints; it never reads storageRef directly.

### 9.2 Chunk lineage requirement

Every downstream chunk should carry:
- `documentId`, `documentVersionId`, `normalizedDocumentId`;
- `chunkId`, chunker ID/version and chunk index;
- `sourceBlockIds[]`;
- source ranges (page/slide/sheet/cell/paragraph/offset/bbox) for all represented blocks;
- content checksum and extraction/parser profile identity.

A chunk may combine adjacent blocks. In that case, retain all source block IDs and source ranges; do not collapse provenance to one page number if content spans multiple pages/sheets. Existing `DocumentChunk.page_number` can remain a compatibility summary field, but it is insufficient as the only citation locator.

## 10. Versioning and Backward Compatibility

### 10.1 Three independent versions

Do not conflate:

| Version | Meaning | Example |
|---|---|---|
| DocumentVersion | Immutable uploaded source bytes/business version owned by Spring | versionNumber = 3 |
| Normalized schemaVersion | Contract shape understood by producers/consumers | 1.0.0 |
| Processing result revision | One extraction output for a source version under a parser/profile | normalizedDocumentId / revision |

Also record parser adapter version, underlying library version, processing profile version and downstream chunker/index version independently.

### 10.2 Semantic version policy

Use SemVer-like `MAJOR.MINOR.PATCH`:

- **PATCH:** documentation clarification, validation bug fix that does not reject previously valid documents, or optional metadata semantics correction with no shape change.
- **MINOR:** backward-compatible optional fields, new optional block types only when consumers are required to ignore/skip unknown block types safely, new optional source locator dimensions, optional metadata.
- **MAJOR:** removing/renaming fields, changing requiredness, changing field meaning/units, changing block discriminators, changing ordering semantics, changing coordinate origin/units, changing ID/reference semantics or making an optional field required.

Important compatibility rule: v1 consumers must not silently misinterpret unknown block types. If the consumer cannot safely skip unknown blocks while preserving reading order/provenance, adding a new block type is a major change or requires negotiated capability.

### 10.3 Producer/consumer compatibility

| Producer | Consumer | Rule |
|---|---|---|
| New producer → old consumer | New optional fields are ignored; unknown block type requires explicit capability negotiation. | No unsafe best-effort parsing. |
| Old producer → new consumer | Missing optional fields remain absent; defaults are applied only where semantics are unambiguous. | Do not fabricate geometry or page numbers. |
| New schema major → old consumer | Reject or route through a versioned adapter. | Never reinterpret silently. |
| Old schema major → new consumer | Maintain explicit reader/migration adapter for supported versions. | Preserve original artifact for audit/reprocessing. |
| Parser version changes | New processing result revision; source DocumentVersion remains unchanged. | Rebuild chunks/index if normalized content changes. |
| Schema migration | Read old → transform to new → validate → write new immutable artifact; keep old artifact until retention policy permits cleanup. | Never mutate in place. |

### 10.4 Compatibility strategy

- Store schemaVersion in every artifact and extraction metadata.
- Keep JSON Schema documents in source control under a versioned path, e.g. `schemas/normalized-document/v1.0.0.schema.json`.
- Maintain golden fixtures for every supported parser and schema version.
- Consumers advertise supported major/minor versions internally; producer emits the highest mutually supported version or a compatible adapter output.
- During migration, accept legacy `[(page_number, markdown)]` only through a dedicated LegacyMarkdownAdapter that produces paragraph/heading/table blocks with best-effort provenance.
- Do not claim that legacy Markdown output can recover original layout, table cells, image references or source coordinates that were already discarded.
- Keep old chunks/indexes queryable only while their source DocumentVersion remains active/retained; invalidate/rebuild when the normalized result revision changes.
- A rollback deploy must be able to read the last supported schema major; otherwise use a deployment gate and dual-reader period.

## 11. Validation and Quality Testing Strategy

### 11.1 Test layers

| Test | Assertions |
|---|---|
| JSON Schema contract | Every fixture validates against the pinned Draft 2020-12 schema. |
| Model serialization | Pydantic/dataclass serialization preserves exact field names, enums, null/omission policy and timestamps. |
| Reference integrity | Unique IDs, parent graph, root IDs, page membership, asset/caption/table references. |
| Geometry | Valid bbox units/origin, normalized bounds, page geometry consistency and coordinate transforms. |
| Table structure | Row/cell indexes, spans, merged cells, row/column counts and continuation links. |
| Parser golden fixtures | PDF/DOCX/XLSX and all supported types produce stable normalized structure for pinned parser versions. |
| Backward compatibility | Old fixtures remain readable; unknown major rejected; optional new fields ignored. |
| Chunk lineage | Every chunk maps to one or more source block IDs and retains documentVersionId and source locations. |
| Security | No raw storage path/key/URL, credential, unfiltered custom metadata or binary payload in JSON. |
| Resource limits | Oversized blocks, nested trees, huge tables, excessive assets and invalid bbox are rejected safely. |
| Determinism | Same bytes/parser/profile produce stable IDs/order where parser behavior is deterministic. |
| Partial extraction | Warnings and missing source ranges are explicit; no silent truncation. |

### 11.2 Acceptance criteria

- [ ] JSON Schema Draft 2020-12 is checked into the repository and pinned to schemaVersion 1.0.0.
- [ ] PDF, DOCX and XLSX fixtures validate and preserve format-appropriate source locations.
- [ ] All block IDs and asset IDs are unique and every reference resolves.
- [ ] Parent-child relationships are acyclic and ordering is deterministic.
- [ ] No required page number/bbox is fabricated for DOCX/XLSX/TXT.
- [ ] Tables retain row/cell structure and do not depend solely on Markdown flattening.
- [ ] Images/figures/equations use asset references; no binary payload is embedded in JSON.
- [ ] OCR output records engine/version/method and optional confidence.
- [ ] Schema version, parser version, profile version and DocumentVersion are independent.
- [ ] Unknown major versions and unsupported block types fail safely.
- [ ] Chunk outputs retain normalizedDocumentId, sourceBlockIds and source ranges.
- [ ] Legacy Markdown ingestion remains readable through a compatibility adapter until regression tests pass.
- [ ] Limits and invalid-document behavior are covered by tests.
- [ ] No runtime code or migration is claimed as implemented by this design task.

## 12. Implementation Roadmap

### P1 — Freeze contract

1. Review this schema with parser, chunking, preview and citation consumers.
2. Confirm ID format and whether deterministic UUIDv5 is required across parser retries.
3. Freeze v1.0.0 JSON Schema and generate/validate Pydantic models.
4. Implement cross-reference validator beyond JSON Schema.
5. Add PDF/DOCX/XLSX golden fixtures and contract tests.

### P2 — Parser integration

1. Update P1.3 parser adapters to emit typed blocks and assets.
2. Add LegacyMarkdownAdapter for current `parse_document()` output.
3. Preserve source locations from native PDF/Office parsers.
4. Add OCR metadata and page-level OCR regions.
5. Persist normalized JSON and asset manifests through the P1.2 derived-artifact port.

### P3 — Downstream consumers

1. Adapt heading chunker to consume heading/paragraph/list/table blocks.
2. Add sourceBlockIds/sourceRanges to DocumentChunk and citation model.
3. Add table-aware chunking and spreadsheet-specific row grouping.
4. Add authorized asset preview/download endpoints.
5. Add parser/schema upgrade reprocessing and index invalidation.

## 13. Decisions and Open Questions

| Decision | Proposal | Reason |
|---|---|---|
| Canonical shape | Versioned JSON envelope + flat block registry + parent references | Efficient validation, indexing and tree reconstruction. |
| Block union | Discriminator `type` with typed payload | Avoid giant nullable object; parser capability is explicit. |
| Page model | Generic logical unit with kind page/slide/sheet/section | Avoid pretending all formats have physical pages. |
| Geometry | Optional bbox with explicit coordinateSpace and origin | Prevent mixing pixels, points and normalized coordinates. |
| Tables | Structured rows/cells with optional source coordinates | Better spreadsheet/table retrieval than Markdown-only output. |
| Assets | Out-of-line private object + opaque storageRef | Avoid large JSON and public storage exposure. |
| OCR | Per-block extraction metadata | Preserve OCR provenance and confidence. |
| IDs | Opaque, deterministic within parser/profile where possible | Stable chunk lineage and repeatable ingestion. |
| Schema version | SemVer-like independent from DocumentVersion and parser version | Safe evolution and reproducibility. |
| Unknown block type | Reject unless consumer explicitly negotiated skip semantics | Avoid silently losing content or order. |
| Partial results | Explicit completed_with_warnings only under policy | No silent data loss. |

Open questions before implementation:

1. Should `storageRef` be a private artifact ID resolved by Spring or a Python-only object reference? Recommendation: keep it Python-internal and expose assetId through Spring.
2. Which exact ID scheme should be frozen: UUIDv5 or opaque random IDs with deterministic source keys? UUIDv5 gives repeatability but couples IDs to parser locator stability.
3. Should `pageCount` include logical sheets/slides? Recommendation: no; use structure.pages length and kind counts; pageCount means physical page count only.
4. What is the product policy for embedded author/comments and hidden Office content?
5. Does v1 need typed spreadsheet cell values/formulas, or is normalized display text plus source coordinates sufficient? Recommendation: add typed values in a compatible optional extension after consumer requirements are clear.
6. Should equation representation be limited to LaTeX/MathML/plain text, with image fallback? Recommendation: yes; do not require semantic math reconstruction in v1.

---

## 14. Final Contract Decision

Adopt **NormalizedDocument v1.0.0** as a versioned, parser-neutral, immutable derived artifact attached to an exact `DocumentVersion`.

- One envelope for every format; optional capabilities are represented by omitted fields and empty collections.
- A typed block registry represents heading, paragraph, list, table, image, figure, equation, code, caption, OCR text and links.
- Page, slide, sheet and section are distinguished logical units; page numbers are never fabricated.
- Parent-child relationships, reading order and source locations are explicit.
- Tables retain row/cell structure; image/figure/equation binaries are external assets referenced by opaque IDs.
- OCR and extraction provenance are first-class metadata.
- JSON Schema validates shape; an application validator enforces references, hierarchy, geometry, source identity and resource limits.
- Schema version, DocumentVersion, parser version, profile version and result revision remain independent.
- Downstream chunks preserve sourceBlockIds and source ranges so citations can resolve to original material.

**P1.4 outcome:** a stable contract boundary between parser adapters and all downstream RAG_HUB phases, without assuming every parser can extract every modality or layout feature.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
