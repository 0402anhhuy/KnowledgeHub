# P1.5 — OCR, LAYOUT & ASSET EXTRACTION

> Phase 1 — Document Intelligence & Parsing Foundation  
> Task P1.5 — OCR, Layout & Asset Extraction  
> Status: DESIGN PROPOSAL; chưa triển khai code, dependency, API, database migration hoặc benchmark.  
> Baseline: source-informed review trên branch \`feature/phase-1-document-management\`, 29/12/2026.  
> Depends on: P1.2 File Upload & Storage, P1.3 Python Document Processing, P1.4 Normalized Document Schema.

## 1. Objective and Scope

Thiết kế một capability đa phương tiện trong Python RAG Service để:
- Nhận diện trang/tài liệu cần OCR và chọn OCR strategy phù hợp.
- Kết hợp text native với OCR output ở cấp trang hoặc vùng.
- Nhận diện cấu trúc layout: heading, paragraph, table, figure, caption, header/footer, page number và multi-column.
- Trích xuất ảnh, bảng, figure, embedded object và attachment thành asset riêng có provenance.
- Xuất kết quả theo \`NormalizedDocument\` P1.4, không tạo schema song song.
- Đo chất lượng, thời gian, tài nguyên và chi phí theo từng provider/profile.

### 1.1 In scope

- OCR cho scanned PDF, image, low-quality text-layer PDF và mixed PDF.
- OCR provider abstraction và provider capability registry.
- Layout detection, reading-order reconstruction, table/figure detection.
- Asset extraction, storage reference và lifecycle.
- Quality dataset, metrics, evaluation harness và performance policy.
- Local/open-source và managed API provider strategy.

### 1.2 Out of scope

- Chunking, embedding, retrieval ranking và answer generation.
- Thay đổi Document/DocumentVersion ownership của Spring.
- Lưu binary asset trong JSON hoặc PostgreSQL row.
- Cam kết OCR hoàn hảo, pixel-perfect reconstruction hoặc semantic understanding mọi loại tài liệu.
- Chốt nhà cung cấp thương mại trước benchmark và cost review.
- Tự động thực thi embedded object, macro, script hoặc attachment.

### 1.3 Architectural principles

1. **Native-first, OCR-when-needed:** giữ text layer gốc nếu đáng tin cậy; OCR chỉ bổ sung hoặc thay thế ở phạm vi cần thiết.
2. **Page/region-level routing:** mixed PDF không bị ép chạy một strategy cho toàn bộ tài liệu.
3. **Provider-neutral domain:** application/domain không import SDK hoặc type của vendor.
4. **Evidence-preserving:** mọi text/layout/asset phải có source locator và extraction provenance.
5. **Uncertainty is data:** confidence, warnings và missing capability phải được thể hiện; không tự gán confidence mặc định.
6. **Assets are references:** binary nằm trong private storage; NormalizedDocument chỉ chứa AssetReference.
7. **Reproducible processing:** ghi provider/model/version/profile/config fingerprint, source checksum và schema version.
8. **Safe by default:** parser/OCR chạy sandbox/resource-limited; không mở hoặc thực thi nội dung nhúng.
9. **Cost-aware routing:** chỉ dùng GPU hoặc external API khi quality gain/latency/cost có lý do đo được.
10. **Graceful degradation:** nếu OCR/layout provider unavailable, giữ phần native extraction hợp lệ và phát warning/status rõ ràng.

## 2. Current Source Baseline

### 2.1 Evidence inspected

| Source | Observed behavior | P1.5 implication |
|---|---|---|
| \`rag-service/app/rag/doc_parsing.py\` | LiteParse được khởi tạo với \`ocr_enabled=False\`; PDF trả \`[(page_number, markdown)]\`; dùng ngưỡng 20 ký tự để xem trang có text; PDF nhiều trang có tỷ lệ trang rỗng >= 0.5 có thể raise \`NeedsOCRError\`. | Cần thay heuristic đơn giản bằng page-level extraction assessment; không coi số ký tự là OCR quality score. |
| \`rag-service/app/rag/loaders.py\` | Có lazy RapidOCR qua \`rapidocr_onnxruntime\`; ảnh dùng PIL; PDF scan rasterize qua PyMuPDF ở 200 DPI rồi OCR; DOCX/XLSX/PPTX có loader cơ bản. | Có thể bọc RapidOCR/PyMuPDF thành adapter; cần bổ sung bbox/confidence, orientation, table/layout và asset extraction. |
| \`rag-service/app/rag/ingestion.py\` | PDF/Office đi Markdown-first pipeline; legacy image/audio/text đi loaders. | Cần một ProcessingCoordinator/ExtractionPipeline thống nhất, không để OCR là đường đi riêng khó kiểm thử. |
| \`rag-service/app/rag/ingest_worker.py\` | Worker gọi \`_parse_and_chunk\`; \`NeedsOCRError\` hiện được xử lý thành document state \`needs_ocr\`. | Worker cần điều phối OCR job/stage trước chunking và chỉ hoàn tất khi output được validate/persist. |
| \`rag-service/requirements.txt\` | Có LiteParse, MarkItDown, PyMuPDF, RapidOCR, faster-whisper và yt-dlp. | Có thể tồn tại optional OCR dependencies trong môi trường requirements. |
| \`rag-service/pyproject.toml\` | Core dependencies có pypdf/python-docx/openpyxl/python-pptx; chưa khai báo LiteParse, MarkItDown, PyMuPDF, RapidOCR. | Dependency manifests không đồng bộ; phải chọn một source of truth và tách extras trước khi deploy. |
| \`rag-service/app/rag/types.py\` | Có DocumentRecord, DocumentChunk, Citation; chưa có OCR result, layout region, asset hoặc normalized block domain model. | Thêm typed contracts mới, không nhồi dữ liệu OCR vào metadata của chunk. |
| P1.3 | Đề xuất ParserRegistry/ParserRouter, OCR adapters, normalized validator và artifact writer. | P1.5 là capability plug-in của pipeline P1.3, không phải service độc lập bắt buộc. |
| P1.4 | Đã định nghĩa NormalizedDocument, typed blocks, SourceLocation, AssetReference, extraction provenance, readingOrder và schema version. | P1.5 phải tuân thủ contract này; nếu cần field mới thì đề xuất additive schema evolution. |
| P1.2 | Original binary do Spring-owned storage quản lý; Python nhận source capability; derived assets có version/job-scoped references. | Python chỉ ghi asset qua DerivedArtifactStore port và không tự quản lý public URL/object key. |

Review là focused source review, không phải exhaustive repository audit. Chưa chạy OCR benchmark, cài provider, build, test tích hợp hoặc đo CPU/GPU.

### 2.2 Current gaps and risks

1. PDF chính chưa fallback tự động sang OCR khi phát hiện scan.
2. Heuristic \`EMPTY_PAGE_MIN_CHARS=20\` và empty-page ratio không đo được text có bị lỗi font, sai thứ tự, ký tự rác hoặc chất lượng thấp hay không.
3. OCR loader trả chuỗi text, làm mất confidence, polygon/bounding box, line/word hierarchy và provider provenance.
4. PDF OCR hiện rasterize 200 DPI toàn trang; chi phí CPU/RAM tăng theo số trang và kích thước trang.
5. Mixed PDF chưa có policy OCR riêng từng trang hoặc vùng.
6. Chưa có layout model thống nhất cho heading/paragraph/table/figure/header/footer/columns.
7. DOCX/XLSX/PPTX extraction cơ bản chưa tạo asset registry đầy đủ; embedded object/attachment chưa được quản lý theo lifecycle.
8. Chưa có evaluation dataset/ground truth hoặc quality gate định lượng.
9. \`requirements.txt\` và \`pyproject.toml\` không đồng bộ các parser/OCR dependency; có nguy cơ môi trường dev và production khác nhau.
10. Chưa có benchmark so sánh local provider và external API trên cùng dataset.

### 2.3 Reuse / Refactor / Extend / Create

| Classification | Component | Decision |
|---|---|---|
| REUSE | FastAPI worker, durable Spring-backed job lifecycle | Tiếp tục dùng làm execution host; OCR là stage/job capability. |
| REUSE + WRAP | RapidOCR, PyMuPDF, LiteParse, MarkItDown | Bọc sau ports; không để type vendor lọt vào domain. |
| REFACTOR | \`doc_parsing.py\`, \`loaders.py\`, \`ingestion.py\` | ParserRouter điều phối native text, OCR, layout và asset extraction. |
| EXTEND | P1.4 NormalizedDocument | Additive fields/variants chỉ khi contract gap được chứng minh. |
| CREATE | OCRProvider, LayoutProvider, AssetExtractor, ExtractionCoordinator | Capability interfaces và orchestration policy. |
| CREATE | DerivedArtifactStore, AssetManifest, QualityEvaluator | Lưu trữ an toàn, provenance và quality gate. |
| DEFER | Managed OCR vendor, GPU serving, vision-language semantic extraction | Chỉ bật sau benchmark, security review và cost approval. |

## 3. Target Architecture

### 3.1 Component diagram

~~~mermaid
flowchart TB
  JOB[Spring durable processing job] --> API[FastAPI internal processing API]
  API --> COORD[Document Extraction Coordinator]
  COORD --> SOURCE[Scoped Source Reader]
  SOURCE --> BINARY[Immutable source version]
  COORD --> DETECT[Page and Region Quality Analyzer]
  DETECT --> ROUTER[Extraction Strategy Router]
  ROUTER --> NATIVE[Native Text / Parser Adapter]
  ROUTER --> OCR[OCR Provider Port]
  ROUTER --> LAYOUT[Layout Provider Port]
  ROUTER --> TABLE[Table Extraction Port]
  ROUTER --> ASSET[Asset Extractor]
  OCR --> OCRAD[RapidOCR / Tesseract / PaddleOCR / Managed API]
  LAYOUT --> LAYOUTAD[Layout model adapters]
  TABLE --> TABLEAD[Native table / OCR table adapters]
  ASSET --> STORE[Derived Artifact Store]
  NATIVE --> MERGE[Evidence Merge and Reading Order]
  OCRAD --> MERGE
  LAYOUTAD --> MERGE
  TABLEAD --> MERGE
  STORE --> MERGE
  MERGE --> VALIDATE[NormalizedDocument Validator]
  VALIDATE --> RESULT[Versioned normalized result + asset manifest]
  RESULT --> PUBLISH[Authenticated result publisher]
  PUBLISH --> SPRING[Spring metadata / job callback]
  RESULT --> CHUNK[Downstream P1.6 Chunking]
~~~

### 3.2 Capability boundaries

| Capability | Responsibility | Output |
|---|---|---|
| SourceReader | Đọc đúng immutable DocumentVersion qua scoped capability. | Source stream + trusted source metadata |
| PageAnalyzer | Render page khi cần, phân tích text density, image coverage, font/text anomalies, rotation và language hints. | PageExtractionAssessment |
| OCRProvider | Nhận image/page/region và trả recognized text, geometry, confidence, language và provenance. | OCRResult |
| LayoutProvider | Phát hiện semantic/layout regions và quan hệ bố cục. | LayoutResult |
| TableExtractor | Nhận diện bảng, cells, rows/columns, spans và reading order. | TableExtractionResult |
| AssetExtractor | Trích xuất binary image/figure/object/attachment và metadata. | AssetManifest entries |
| EvidenceMerger | Hợp nhất native text + OCR + layout theo source geometry, dedup và provenance. | Candidate normalized blocks |
| ReadingOrderResolver | Sắp xếp block theo page geometry, column, region và structural order. | Ordered blocks |
| NormalizedValidator | Validate schema P1.4, source locators, asset refs và structural invariants. | Validated NormalizedDocument |
| QualityEvaluator | Tính metrics, warnings, confidence summaries và quality gates. | ExtractionQualityReport |

Không capability nào được phép tự sửa Document lifecycle hoặc workspace authorization.

### 3.3 Processing flow

~~~mermaid
flowchart TD
  A[Receive job: documentVersionId + source capability] --> B[Read immutable source]
  B --> C[Validate file signature, size, page count and safety limits]
  C --> D[Detect file type and inspect document structure]
  D --> E[Extract native text and structural elements]
  E --> F[Assess each page / region]
  F --> G{Native text usable?}
  G -->|Yes| H[Keep native text and native geometry]
  G -->|No| I[Select OCR provider/profile]
  G -->|Partial / mixed| J[OCR only missing or low-quality regions]
  I --> K[OCR page/region]
  J --> K
  H --> L[Layout and table analysis]
  K --> L
  L --> M[Extract images, figures, tables and embedded assets]
  M --> N[Merge evidence and resolve reading order]
  N --> O[Validate NormalizedDocument + asset references]
  O --> P{Quality and validation gates pass?}
  P -->|Yes| Q[Persist immutable normalized result]
  P -->|Partial with warnings| R[Persist partial result + warnings]
  P -->|No| S[Fail or needs_review with normalized error]
  Q --> T[Publish result and complete stage]
  R --> T
~~~

### 3.4 Page-level strategy

Mỗi trang được đánh giá độc lập. Một PDF có thể chứa:
- Native text page: giữ native extraction, không OCR toàn trang.
- Scanned page: OCR toàn trang.
- Mixed page: giữ native text và OCR những image/region có text chưa được trích xuất.
- Degraded text page: so sánh text extraction với image rendering; OCR fallback nếu quality signals thấp.
- Non-text page: giữ figure/image assets và metadata; không bắt buộc tạo text.

\`PageExtractionAssessment\` đề xuất:

| Field | Meaning |
|---|---|
| pageId / pageNumber | Stable page identity |
| nativeTextLength | Số ký tự native text sau normalize |
| nativeTextCoverage | Ước lượng vùng trang được text layer bao phủ, nếu có geometry |
| imageCoverage | Ước lượng vùng trang được raster/image chiếm |
| replacementCharacterRatio | Tỷ lệ ký tự replacement/invalid |
| suspiciousGlyphRatio | Tỷ lệ glyph bất thường theo heuristic có version |
| textBlockCount | Số block native hợp lệ |
| languageHint | Ngôn ngữ dự đoán, optional |
| rotation | Góc xoay phát hiện |
| extractionSignals | Các quality signal riêng biệt, không gộp thành confidence giả |
| strategy | NATIVE_ONLY / OCR_PAGE / OCR_REGION / NATIVE_PLUS_OCR / NO_TEXT |
| reasonCodes | Mã giải thích strategy |

Không dùng một threshold ký tự cố định làm quyết định duy nhất. Threshold/profile phải được hiệu chỉnh trên dataset theo loại tài liệu, ngôn ngữ, độ phân giải và provider.

### 3.5 Mixed PDF and degraded text layer

Policy:
1. Trích native text và source geometry trước.
2. Render page thumbnail/low-resolution preview để đánh giá; chỉ render DPI cao cho OCR khi cần.
3. Nếu native text đạt quality gate, giữ native text.
4. Nếu page text thiếu hoặc quality signals kém, OCR page hoặc các vùng bị thiếu.
5. Nếu native text và OCR overlap, align theo geometry và text similarity.
6. Ưu tiên native text cho vùng có nguồn rõ và chất lượng tốt; OCR bổ sung vùng chưa có.
7. Nếu hai nguồn mâu thuẫn, lưu extraction alternatives/provenance hoặc warning; không âm thầm nối cả hai tạo duplicate.
8. Bảo toàn cả original source locator và OCR region locator để citations/preview truy ngược được.

Không nên chạy OCR toàn bộ PDF mặc định: gây tăng latency/cost, duplicate text và làm giảm fidelity của text layer vốn tốt.

## 4. Provider Abstraction

### 4.1 Ports and contracts

Domain/application chỉ phụ thuộc protocol trung lập:

~~~python
class OCRProvider(Protocol):
    @property
    def capabilities(self) -> OCRCapabilities: ...

    async def recognize(
        self,
        request: OCRRequest,
    ) -> OCRResult: ...


class LayoutProvider(Protocol):
    @property
    def capabilities(self) -> LayoutCapabilities: ...

    async def analyze(
        self,
        request: LayoutRequest,
    ) -> LayoutResult: ...


class TableExtractionProvider(Protocol):
    @property
    def capabilities(self) -> TableCapabilities: ...

    async def extract(
        self,
        request: TableExtractionRequest,
    ) -> TableExtractionResult: ...
~~~

Đây là contract minh họa, không phải code đã có trong repository.

### 4.2 OCR request/response

**OCRRequest**
- requestId, documentId, documentVersionId, pageId.
- Input: image bytes stream hoặc scoped asset reference; không nhận arbitrary public URL.
- sourceMediaType, pageNumber, optional region polygon/bbox.
- languages: danh sách BCP-47/ISO language hints.
- profile: accuracy/speed/balanced.
- output requirements: word boxes, line boxes, polygons, confidence, orientation.
- deadline, max pixels, max bytes, correlationId.
- provider hints chỉ là routing preference; không cho caller bypass policy.

**OCRResult**
- providerId, providerVersion, modelId/modelVersion, profileFingerprint.
- detectedLanguage(s), orientation, processingDurationMs.
- blocks/lines/words; text; geometry; confidence nếu provider hỗ trợ.
- confidenceScale/semantics: raw provider score và normalized score phải phân biệt.
- warnings, page status, error code.
- input checksum và output checksum.

Không chuẩn hóa confidence score từ các provider thành cùng ý nghĩa nếu không có calibration dataset. Confidence 0.9 từ hai engine không mặc định tương đương.

### 4.3 Capabilities registry

| Capability | Example values |
|---|---|
| languages | eng, vie, jpn, chi_sim, ... |
| scripts | Latin, CJK, Arabic, Devanagari, ... |
| input | raster image, PDF page, region |
| geometry | word, line, paragraph polygons |
| orientation | detect / rotate |
| handwriting | unsupported / limited / supported |
| tables | none / cell detection / structure |
| layout | none / regions / semantic classes |
| confidence | raw score / calibrated score / unavailable |
| execution | CPU / CUDA / managed API |
| batch | max pages, max bytes, async support |
| privacy | local-only / regional endpoint / external processing |
| limits | image dimensions, request size, timeout, quota |

Router chỉ chọn provider thỏa capability requirements và policy. Capability chưa được kiểm chứng phải đánh dấu UNKNOWN, không quảng cáo là supported.

### 4.4 Provider selection policy

Input gồm:
- file type, language hints, page assessment, document sensitivity/policy.
- requested profile (fast/balanced/accurate).
- provider health, concurrency, queue depth, quota, cost budget.
- provider capabilities, deployment availability và deadline.

Thứ tự quyết định:
1. Loại provider không đáp ứng language/script, input size, geometry hoặc privacy policy.
2. Chọn native extraction nếu đủ quality.
3. Chọn local provider nếu quality baseline đạt và capacity còn.
4. Chọn managed API chỉ khi policy cho phép, local unavailable/quality không đạt hoặc accuracy gain đã được benchmark chứng minh.
5. Retry chỉ lỗi transient/rate-limit; không retry input-invalid/unsupported.
6. Circuit breaker và per-provider concurrency limit ngăn provider outage lan sang toàn pipeline.
7. Fallback phải ghi provider chain và reason code; không âm thầm đổi provider.

Không gửi nội dung nhạy cảm tới external API nếu chưa có data-processing approval, region/retention review và user/workspace policy.

### 4.5 Provider comparison

Các đánh giá dưới đây là định tính/kiến trúc, không phải kết quả benchmark của KnowledgeHub. Khả năng và giới hạn phụ thuộc model/version, language pack, hardware, configuration và license.

| Option | Type | Strengths | Limitations / risks | Compute and operations | Suggested role |
|---|---|---|---|---|---|
| RapidOCR (current source adapter) | Open source, ONNX Runtime, local | Đã có trong \`loaders.py\`; API tương đối gọn; CPU inference khả thi; có thể trả detection boxes và recognition output tùy model wrapper. | Cần kiểm tra language packs, confidence/geometry mapping, model artifact/version và quality tiếng Việt trên dataset. | CPU-first; memory/model warm-up; có thể dùng GPU tùy runtime/model support. | Baseline local OCR candidate, ưu tiên tích hợp thử trước. |
| Tesseract | Open source, local | Mature, nhiều language traineddata, CPU deployment đơn giản, CLI/library ecosystem lớn. | Layout phức tạp, bảng, multi-column và scan chất lượng thấp có thể cần preprocessing; tuning language/config quan trọng. | CPU; thường không cần GPU; throughput phụ thuộc DPI/language/model. | Baseline đối chứng chi phí thấp và fallback đơn giản. |
| PaddleOCR | Open source, local | Pipeline detection + recognition; ecosystem cho text detection, orientation và document structure; nhiều model/profile. | Model/dependency footprint lớn hơn; cần chọn model và license phù hợp; GPU/CPU performance cần benchmark theo phiên bản. | CPU hoặc GPU; GPU có lợi với throughput/large models; vận hành model assets phức tạp hơn. | Candidate cho OCR + layout/table khi benchmark chứng minh tốt hơn. |
| Docling | Open source document conversion toolkit | Hướng đến document layout, reading order, tables và unified document representation; tích hợp pipeline nhiều định dạng. | Không nên xem là OCR engine duy nhất; capability/quality thay đổi theo model và định dạng; dependency/model footprint. | Local CPU/GPU tùy pipeline/model; warm-up và memory đáng kể ở cấu hình nâng cao. | Candidate orchestration/layout adapter, không thay thế abstraction. |
| Azure AI Document Intelligence | Managed external API | OCR/layout/table/document models; giảm vận hành model; phù hợp khi cần dịch vụ quản lý. | Vendor lock-in ở response/model; quota, regional data processing, network latency, pricing và data retention cần review. | Không cần GPU local; chi phí theo trang/feature và lưu lượng, cộng network. | Optional managed fallback sau privacy/cost approval. |
| Google Cloud Document AI | Managed external API | OCR và processor chuyên biệt cho nhiều document workflows; hạ tầng managed, scale theo dịch vụ. | Processor selection, region, quota, output normalization và chi phí cần kiểm tra; external data processing. | Không cần GPU local; chi phí theo processor/pages và request profile. | Candidate cho benchmark external provider. |
| AWS Textract | Managed external API | OCR, forms/tables và async document processing trong AWS ecosystem. | Integration phụ thuộc AWS; response mapping, S3 workflow, region/quota/pricing; không thay thế mọi layout semantics. | Không cần GPU local; chi phí theo pages/features và async workflow. | Candidate nếu deployment/data boundary nằm trong AWS. |

**Decision approach:** không chọn theo lượt sao GitHub hay brand popularity. Chạy benchmark chung với cùng source files, language, page DPI, quality profile và ground truth. So sánh CER/WER, table quality, layout/reading-order accuracy, p50/p95 latency, CPU/RAM/GPU, cost/page, failure rate, license, privacy và vận hành.

### 4.6 Recommended staged provider strategy

**Initial design target (not implementation commitment):**
- Local baseline: wrap RapidOCR hiện có, đồng thời benchmark Tesseract.
- Layout/table: đánh giá Docling và PaddleOCR document/layout capabilities trên tập tài liệu thực.
- External: giữ adapter interface và contract test; chưa bật provider thương mại mặc định.
- Production route: native-first; local OCR trước; external fallback chỉ theo explicit workspace/platform policy.
- Provider configuration: environment/secret manager hoặc backend-resolved scoped config; không lưu API key trong document metadata/job payload/log.
- Không tải model weights động từ URL không tin cậy ở runtime; pin version/checksum và scan artifact.

## 5. Layout Extraction and Reading Order

### 5.1 Target layout classes

| Class | Meaning | NormalizedDocument mapping |
|---|---|---|
| heading | Section title with hierarchy | \`heading\` block, level/parent |
| paragraph | Body text | \`paragraph\` block |
| table | Structured rows/cells | \`table\` block with cell source locators |
| figure | Visual unit: chart, diagram, photo, illustration | \`figure\` block + asset reference |
| image | Embedded/raster image | \`image\` block + asset reference |
| caption | Figure/table caption | \`caption\` or paragraph role + relatedBlockIds |
| header | Repeated page header | paragraph/text block with role=header |
| footer | Repeated page footer | paragraph/text block with role=footer |
| page_number | Printed page number | page metadata or page-number block; distinguish printed number from physical page index |
| list | Ordered/unordered list | \`list\` block and list items |
| code | Monospaced/code region | \`code_block\` |
| equation | Mathematical expression | \`equation\` block and optional visual asset |
| footnote | Footnote/endnote | paragraph/list block with relation to anchor |
| form_field | Label/value pair | paragraph or typed field relation; optional extension |
| unknown_region | Region not confidently classified | preserve as unknown/image region with warning; do not discard silently |

P1.4 existing block vocabulary is authoritative. A class not currently supported by schema must be represented via an existing safe block + metadata only if allowed, or proposed as a schema-versioned additive change. Do not invent a parallel block enum inside P1.5.

### 5.2 Geometry model

- Coordinates use normalized page coordinates [0,1] relative to rendered page width/height, origin top-left, unless source format provides a native coordinate system.
- Store original coordinate system and conversion metadata when possible: pixel dimensions, PDF points, rotation, DPI and transform.
- Prefer polygon/quad for rotated text; bbox is a convenience envelope.
- Geometry must identify pageId and coordinate frame.
- No fabricated geometry for formats where parser cannot determine it.
- A block may have multiple source regions when it spans columns/pages or is assembled from multiple source elements.
- OCR word/line boxes may be retained in detailed extraction metadata; avoid bloating every normalized text block if word-level geometry is not needed downstream.

### 5.3 Reading order algorithm

Reading order is not simply top-to-bottom sorting by y-coordinate.

Recommended staged resolver:
1. Normalize all region geometry into one page coordinate frame.
2. Detect page orientation/rotation and apply coordinate transform.
3. Identify repeated header/footer/page-number bands using cross-page position + text similarity; preserve them as blocks but mark their role so chunker can exclude/weight them by policy.
4. Detect major regions and columns using whitespace/gutters, region overlap and layout model hints.
5. Build a region hierarchy: page → layout region/column → block → line.
6. Within a single column, order by top coordinate then stable source order; handle overlapping regions with layout model relationships.
7. For multi-column pages, order column-wise (left-to-right for LTR; right-to-left for RTL) rather than globally sorting all lines by y.
8. Place full-width title/figure/table regions according to geometric containment and detected semantic hierarchy.
9. Attach captions to nearest compatible figure/table using distance, alignment, caption cues and provider relation; keep explicit relationship and confidence.
10. Resolve footnotes and sidebars separately; do not insert them into body flow solely by vertical coordinate.
11. Assign deterministic \`readingOrder\` only after region graph validation.
12. If ambiguous, preserve structural order/source order and emit \`READING_ORDER_AMBIGUOUS\` warning instead of pretending certainty.

**Multi-column example:** page title → left column top-to-bottom → right column top-to-bottom → footnote band, unless detected layout indicates another sequence. RTL documents reverse column direction. Mixed full-width blocks require region-level reasoning.

### 5.4 Header/footer and page-number handling

- Detect repeated regions across pages with geometry + normalized text similarity.
- Keep printed page label (e.g. Roman numeral) separate from physical pageNumber.
- Exclude repeated headers/footers from default retrieval chunks only through an explicit chunking policy (P1.6); do not delete from normalized output.
- Avoid classifying legitimate repeated body headings as headers based on text alone.
- Preserve document title/header metadata where useful.

### 5.5 Table extraction

Table extraction should preserve:
- row/column count, cell text, cell coordinates and spans.
- header row/column indicators when detected.
- merged cells, nested tables and multi-page continuation links where supported.
- source geometry and page locator.
- confidence/provenance per table or cell if provider supports it.
- reading order of table relative to surrounding paragraphs.
- original table image/crop as optional asset for preview/quality review.

For XLSX, use native workbook/sheet/cell structure rather than OCR. For DOCX, use native table model first. For PDF/image, use layout/table detector or OCR table structure. A visually detected table may remain an image asset if cell segmentation is unreliable; do not fabricate cell boundaries.

## 6. Asset Extraction and Storage

### 6.1 Asset classes

| Asset type | Examples | Extraction policy |
|---|---|---|
| image | Embedded JPEG/PNG, scanned page image, screenshot | Extract original bytes where embedded; optionally create normalized preview/thumbnail. |
| figure | Diagram, chart, illustration, composite visual | Asset may be crop of source page plus geometry; retain page reference. |
| table | Native Office table, PDF detected table, table crop | Store structured table in normalized block; optional visual crop asset. |
| embedded_object | OLE/package object, spreadsheet/chart object | Extract as quarantined opaque asset if supported; never execute. |
| attachment | Email/document package attachment | Treat as a separate child source/document candidate with parent provenance and independent policy. |
| page_render | Rendered page image for OCR/preview | Derived temporary/permanent asset according to retention and preview policy. |
| thumbnail | Small preview of image/figure/page | Reproducible derivative linked to source asset. |
| OCR_crop | Region crop passed to OCR/provider | Internal intermediate; short retention unless needed for audit. |

### 6.2 Asset lifecycle and ownership

- Original uploaded file remains immutable under P1.2 FileStoragePort and Spring DocumentVersion.
- Python creates derived assets only through \`DerivedArtifactStore\` port.
- Every derived asset is scoped by tenant/workspace + documentId + documentVersionId + processingJobId.
- Object storage bucket/container is private; no public object URLs.
- Store opaque assetId in NormalizedDocument. Spring owns the relational document_assets catalog; Object Storage owns immutable bytes. Object key, bucket, signed URL and storage credentials never appear in public JSON.
- Spring authorizes asset access and issues a short-lived read capability or streams asset through backend.
- Derived asset manifest/result publication must be idempotent and bound to jobId + documentVersionId + workspaceId + pipelineVersion. Python writes immutable object bytes using scoped capability and returns references only; Spring verifies and registers document_assets rows before Job completion.
- Reprocessing creates a new extraction revision or job-scoped asset set; do not overwrite assets referenced by an active normalized result.
- Cleanup is asynchronous and reference-aware. Preserve source/derived assets according to retention and reprocessing policy.
- Temporary raster/crop files are deleted in finally blocks and bounded by worker scratch quota.
- Asset hash supports integrity/dedup within an allowed security scope; do not expose cross-workspace duplicate existence.

### 6.3 Storage key strategy

Proposed opaque key shape:

\`\`\`text
{environment}/derived/{workspaceOpaqueId}/{documentId}/{documentVersionId}/{jobId}/{assetId}/{variant}
\`\`\`

Rules:
- IDs are server-generated opaque identifiers.
- Never include user filename, email, title, OCR text or other PII in object key.
- Object key is internal storage metadata, not an API identifier.
- Use separate prefixes/buckets or credentials for original and derived assets.
- Enforce encryption at rest, TLS in transit, lifecycle policy and workspace-scoped access.
- Content-addressed dedup is optional and must be tenant-scoped or cryptographically isolated to avoid existence leaks.

### 6.4 Asset schema

P1.4 \`AssetReference\` remains the canonical embedded reference. P1.5 proposes the following logical manifest record; exact field names must be reconciled with P1.4 JSON Schema before code generation.

~~~json
{
  "assetId": "asset-opaque-id",
  "documentId": "document-uuid",
  "documentVersionId": "version-uuid",
  "normalizedDocumentId": "normalized-result-id",
  "processingJobId": "job-uuid",
  "type": "figure",
  "role": "page_crop",
  "mediaType": "image/png",
  "fileName": null,
  "sizeBytes": 184320,
  "sha256": "hex-digest",
  "dimensions": {
    "width": 1600,
    "height": 900
  },
  "source": {
    "pageNumber": 3,
    "blockId": "block-figure-01",
    "bbox": {
      "x": 0.12,
      "y": 0.24,
      "width": 0.68,
      "height": 0.42,
      "coordinateSystem": "normalized_top_left"
    }
  },
  "derivedFromAssetId": null,
  "transform": {
    "operation": "crop",
    "profileVersion": "asset-extract-v1"
  },
  "storage": {
    "provider": "private-object-store",
    "storageRef": "opaque-internal-reference"
  },
  "createdAt": "2026-12-29T10:00:00Z",
  "retentionClass": "document_derived"
}
~~~

Example values are illustrative; no real object key, credentials or public URL is represented.

### 6.5 Extraction rules by source format

| Format | Native extraction first | OCR/layout fallback | Assets |
|---|---|---|---|
| Scanned PDF | Inspect text layer and embedded image objects. | Render page, OCR page/regions, layout/table detection. | Embedded images, page renders, figure/table crops. |
| Text PDF | Extract text, font/geometry and vector/image objects. | OCR only degraded/graphic regions. | Images, figures, charts, optional page render. |
| DOCX | Paragraphs, styles, tables, headers/footers, relationships. | OCR only embedded scanned images. | Media, charts/embedded objects, attachments where package supports safe extraction. |
| XLSX | Sheets, cells, formulas/values policy, merged cells, charts. | OCR only image objects/screenshots. | Images, charts, embedded objects; native cell tables remain structured data. |
| PPTX | Slides, shapes, text, tables, notes if policy allows. | OCR text embedded in images. | Images, chart assets, media and safe embedded objects. |
| Image | EXIF/orientation and dimensions. | OCR + layout/table analysis. | Original image + optional normalized image/crops. |
| Email/archive/container | Parse manifest and supported child entries. | OCR for image attachments. | Each attachment gets a child asset/document candidate with provenance. |

Archive/package extraction must defend against zip bombs, path traversal, excessive nesting, oversized entries and malicious filenames. Do not execute macros, OLE payloads, scripts or external links.

## 7. NormalizedDocument Integration

### 7.1 Mapping to P1.4

| P1.5 result | P1.4 target |
|---|---|
| OCR recognized text | \`ocr_text\` or appropriate text block with extraction provenance |
| OCR line/word geometry | SourceLocation and optional detailed OCR metadata |
| Layout heading/paragraph | \`heading\` / \`paragraph\` typed blocks |
| Detected table | \`table\` block + TableCell[] |
| Figure/image region | \`figure\` / \`image\` block + AssetReference |
| Caption | Caption block/role + relation to figure/table |
| Header/footer | Text block with semantic role |
| Printed page number | Page metadata or page-number block, not physical page index |
| Reading order | \`readingOrder\` and sibling \`order\` |
| Provider provenance | ExtractionMetadata + block/asset provenance |
| Quality warnings | NormalizedDocument warnings + QualityReport reference |
| Asset binary | Private DerivedArtifactStore; JSON contains only opaque reference |

### 7.2 Provenance model

Every OCR/layout-derived block should be traceable to:
- source documentVersionId and source checksum.
- physical page index/pageNumber and source region locator.
- extraction method: native, OCR, layout model, table model or merged.
- provider ID/version/model revision and profile fingerprint.
- timestamp and processing job ID.
- confidence semantics or explicit unavailable.
- optional alternative candidates when sources conflict.

Do not store raw full-page OCR output twice if the same text is already represented in blocks. Keep intermediate provider response only when audit/debug policy requires it and apply short retention.

### 7.3 Versioning

Keep independent:
- DocumentVersion: immutable original bytes.
- NormalizedDocument schemaVersion: contract compatibility.
- normalizedDocumentId/revision: one processing output.
- parser/provider/model/profile version: extraction implementation.
- assetId: one immutable derived object.

A provider/model change that can alter layout or text creates a new normalized result revision. Do not silently mutate the result referenced by existing chunks/citations.

## 8. Quality Evaluation

### 8.1 Evaluation dimensions

| Dimension | Metrics | Notes |
|---|---|---|
| OCR accuracy | CER, WER, character/word accuracy, language-specific normalization | Report by language, script, scan quality, font and provider. |
| Text extraction quality | normalized text precision/recall, missing/duplicate text ratio, glyph corruption rate | Native extraction and OCR should be measured separately and after merge. |
| Layout preservation | class precision/recall/F1, region IoU, block hierarchy accuracy | Evaluate headings, paragraphs, headers/footers, figures and captions. |
| Table quality | cell exact match, row/column accuracy, TEDS or GriTS where applicable | Score structure and content separately. |
| Reading order | pairwise ordering accuracy, Kendall tau/Spearman where meaningful, region sequence accuracy | Annotate expected order for multi-column pages and sidebars. |
| Asset extraction | asset recall/precision, checksum integrity, crop IoU, media-type correctness | Verify no missing/duplicated assets and source references resolve. |
| Operational quality | p50/p95 latency, pages/min, CPU/RAM/GPU, timeout/failure rate, cost/page | Segment by document type, page count and provider. |

Metric definitions and normalization must be versioned. CER/WER normalization should be language-aware; do not strip meaningful diacritics from Vietnamese or normalize away punctuation that is semantically important for the task.

### 8.2 Dataset design

Build a versioned, permission-cleared evaluation corpus. Each item has:
- immutable source checksum, format and page count.
- language/script, source type and quality tags.
- ground-truth text at page/region level.
- region polygons and semantic class labels.
- reading-order annotation for pages where order matters.
- table cell grid and cell text for table samples.
- asset/figure inventory and source locator.
- difficulty tags and annotation confidence.
- split assignment and license/consent provenance.

Stratify dataset rather than sampling only clean PDFs:

| Slice | Examples to include |
|---|---|
| Native digital PDF | Searchable text, selectable text, embedded fonts |
| Scanned PDF | 150–300 DPI, skew, blur, compression, shadows |
| Degraded text layer | Broken glyph mapping, missing spaces, wrong reading order, hidden OCR layer |
| Mixed PDF | Native text with scanned pages, images containing text, scanned appendices |
| Layout | One/two/three columns, sidebars, headers/footers, footnotes |
| Tables | Simple grid, borderless, merged cells, multi-page, rotated table |
| Images | Screenshot, photo, diagram, chart, low contrast, rotation |
| Language | Vietnamese with diacritics, English, mixed Vietnamese-English; additional languages only where product supports them |
| Document formats | PDF, DOCX, XLSX, PPTX, PNG/JPEG/TIFF |
| Adversarial/edge cases | Empty/corrupt pages, oversized dimensions, unusual rotation, repeated headers, password-protected files |

Suggested initial corpus size is a planning target, not a quality guarantee:
- 100–200 documents for smoke/regression fixtures.
- 500–1,000 representative pages for first comparative benchmark.
- At least 50 annotated multi-column/table-heavy pages for layout and reading-order evaluation.
- Expand based on observed error distribution and supported languages.

Separate train/tuning, validation and held-out test sets. Never tune thresholds on the held-out test set. Keep document-level split to avoid pages from the same document leaking across splits.

### 8.3 Annotation workflow

1. Select documents with documented rights/permission and remove unnecessary PII.
2. Create canonical image renders with fixed DPI/color profile for geometry annotation.
3. Annotate text, region polygons, semantic labels, table cells and reading order.
4. Double-annotate a subset; adjudicate disagreements.
5. Record annotator instructions, schema version and agreement statistics.
6. Store ground truth separately from production document storage.
7. Version dataset and annotation changes; keep a change log.
8. Restrict access to source corpus and remove samples when retention/consent expires.

### 8.4 Evaluation strategy

- Establish baseline for current native text extraction and RapidOCR adapter.
- Compare candidates on identical rendered pages and identical ground truth.
- Evaluate native extraction, OCR-only, and native+OCR merged output separately.
- Run per-language/per-layout slices; aggregate scores alone can hide severe failures.
- Report mean and percentile metrics with confidence intervals where sample size allows.
- Perform error analysis: dropped lines, duplicated lines, diacritic errors, wrong columns, merged cells, missed figures, wrong caption relation.
- Use a fixed regression suite in CI for deterministic parser/normalization behavior; run larger OCR benchmark as scheduled/offline evaluation.
- Pin provider/model/dependency versions and preserve benchmark manifest.
- Human review remains necessary for high-impact/low-confidence outputs until measured quality supports automation.

### 8.5 Proposed release gates

These are initial targets to calibrate after baseline, not measured current performance or universal guarantees.

| Gate | Initial target / policy |
|---|---|
| Schema validity | 100% of published results pass P1.4 validation. |
| Asset integrity | 100% of referenced assets exist, checksum matches and access is private. |
| Native text regression | No unexplained material regression against the pinned baseline. |
| OCR CER | Target CER <= 5% on clean printed Vietnamese/English test slice; report degraded/handwritten separately. |
| OCR WER | Target WER <= 10% on clean printed test slice; do not use as sole gate. |
| Table extraction | Track cell-level exact match and structure score; release only against a declared baseline per table slice. |
| Reading order | Target >= 95% pairwise ordering accuracy on annotated standard multi-column slice; ambiguous cases must warn. |
| Failure behavior | Unsupported language/provider outage must return normalized warning/error, not silently empty success. |
| Security | No public asset objects, cross-workspace reads, unbounded archive expansion or execution of embedded content. |

Quality gates must be evaluated per supported language/document class. A global average must not mask a failing Vietnamese or table-heavy slice.

## 9. Performance, Scalability and Cost

### 9.1 Cost drivers

- Page count and rendered pixel count (DPI scales pixels approximately quadratically).
- OCR model size, language packs and number of passes.
- Layout/table model inference.
- Image extraction/cropping/thumbnail generation.
- External API page/feature pricing, retries and network transfer.
- Model cold start, concurrency and CPU/GPU contention.
- Asset storage volume, retention and egress.

### 9.2 Performance controls

1. Native-first routing; OCR only on pages/regions that need it.
2. Render at low DPI for assessment, higher DPI only for selected OCR pages.
3. Cap max pixels, page count, image dimensions, decompressed bytes and processing deadline.
4. Batch pages only within provider request and memory limits.
5. Use bounded worker concurrency; separate CPU-heavy OCR from network-bound calls.
6. Cache immutable OCR/layout results by source checksum + page + provider/model/profile fingerprint.
7. Do not cache across workspace boundaries unless privacy review explicitly permits.
8. Stream page processing; avoid loading a whole large PDF and every rendered image into RAM.
9. Use temporary files/streams with deterministic cleanup.
10. Apply provider timeout, circuit breaker, rate limit and bounded retry with jitter.
11. Reuse warm model instances per worker process; limit number of simultaneously loaded models.
12. Use GPU only after throughput and cost benchmarks justify it; avoid GPU allocation for low-volume CPU-friendly workloads.

### 9.3 CPU/GPU guidance

| Workload | Initial recommendation | Scale trigger |
|---|---|---|
| Text-native PDF/Office | CPU parsing | Large parallel parse volume |
| Low-volume image OCR | CPU local provider | p95 latency or queue age exceeds SLO |
| High-volume OCR | Benchmark CPU worker pool vs GPU batch | GPU if measured throughput/cost improves |
| Layout/table deep models | CPU for small volumes; benchmark GPU | GPU for sustained large-page workloads |
| External API | No local inference hardware | Use only when privacy/cost/latency policy allows |

Do not assume GPU is always faster or cheaper: transfer overhead, model warm-up, batching efficiency, utilization and cloud GPU idle time matter.

### 9.4 Operational budgets (proposed)

- One page is the unit of OCR concurrency and progress accounting.
- Set configurable max pages/job, max rendered pixels/page, max total raster bytes and max archive expansion.
- Use separate queue/concurrency for OCR-heavy jobs so text-only ingestion remains responsive.
- Expose per-stage durations: native_parse, render, OCR, layout, table, asset_write, merge, validation.
- Track pages processed, pages OCRed, OCR provider/model, retry count and normalized failure code.
- Avoid metrics labels containing workspace/document/job IDs, filename, OCR text or raw provider error.
- Keep raw OCR input/output out of logs; emit only IDs, timings, counts and sanitized error codes.

### 9.5 Cost model

Compare total cost per successfully processed page:

\`\`\`text
total_cost_per_page =
  compute_cost
  + managed_api_cost
  + storage_cost
  + network_and_egress_cost
  + operational_overhead
\`\`\`

For local providers, include CPU/GPU instance cost, utilization, idle time, model hosting and on-call burden. For external APIs, include page/feature charges, retries, minimums, region/network and data governance overhead. Use actual provider pricing at procurement time; do not hardcode stale price estimates into architecture.

## 10. Security, Privacy and Reliability

- Treat every uploaded file and embedded object as untrusted.
- Validate magic bytes/media type, extension, file size, page count and decompressed size.
- Reject or quarantine encrypted/unsupported/corrupt documents according to explicit policy.
- Run parsing/OCR in isolated worker/container with CPU, RAM, disk, process and wall-clock limits.
- Disable macros, scripts, external resource loading and automatic URL fetch.
- Defend against zip bombs, path traversal, decompression bombs, malformed images/PDFs and parser vulnerabilities.
- Do not follow external links or resolve remote images embedded in a document by default.
- Use scoped source read and derived write capabilities; do not expose storage credentials to provider adapters.
- External API calls require workspace/platform policy, approved region, retention/DPA review and audit.
- Encrypt asset storage; private ACL; short-lived authorized reads; no public bucket.
- Sanitize OCR/provider errors before returning them to clients.
- Keep provider API keys in secret manager/backend-resolved config; never in source, document metadata, job payload or logs.
- Use idempotent writes keyed by documentVersion + job + extraction profile.
- A stale worker must not publish result after lease/fencing ownership is lost.
- Partial failure must not leave a NormalizedDocument referencing missing assets.
- Asset cleanup must verify no active normalized result/version still references the object.

## 11. Error Taxonomy and Degradation

P1.14 — [Parser Stage & Error Catalog](14_PARSER_STAGE_AND_ERROR_CATALOG.md) is the normative cross-service vocabulary. The table below describes OCR/layout-specific semantics; when a code differs from P1.14, P1.14 takes precedence and this table is a provider-specific mapping.

| Error code | Category | Retry | Behavior |
|---|---|---|---|
| OCR_PROVIDER_UNAVAILABLE | Transient/provider | Yes, bounded | Try allowed fallback or retry stage |
| OCR_RATE_LIMITED | Rate limit | Yes, honor Retry-After | Queue delayed retry |
| OCR_TIMEOUT | Transient/resource | Maybe | Retry with lower concurrency/profile once, then fail |
| OCR_UNSUPPORTED_LANGUAGE | Capability/input | No | Preserve native text; warning or needs_review |
| OCR_NO_TEXT_DETECTED | Quality/input | No by default | Keep image asset; mark no text detected |
| LAYOUT_UNAVAILABLE | Capability/provider | Maybe | Use native structural order with warning |
| TABLE_EXTRACTION_LOW_CONFIDENCE | Quality | No automatic loop | Preserve table image/crop and mark review |
| ASSET_WRITE_FAILED | Storage transient | Yes, bounded | Do not publish dangling asset refs |
| ASSET_CHECKSUM_MISMATCH | Integrity | No | Quarantine result and alert |
| NORMALIZED_SCHEMA_INVALID | Contract | No | Fail result; fix adapter/schema |
| RESOURCE_LIMIT_EXCEEDED | Safety/limit | No | Stop processing and record normalized error |
| FILE_CORRUPT | Input | No | Terminal input failure |
| EXTERNAL_PROCESSING_NOT_ALLOWED | Policy | No | Do not call external provider |

Degradation states:
- **Complete:** all required stages pass.
- **Partial:** native/OCR text available but optional layout/table/asset capability unavailable; publish only if minimum quality policy allows, with warnings.
- **Needs review:** output exists but one or more critical quality gates fail.
- **Failed:** no safe/usable normalized result or contract/storage integrity fails.

Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is defined in P1.6. OCR/layout quality and stage outcomes never create new Document or Job status values.

## 12. Implementation Roadmap

### Stage A — Contract and dependency hygiene

1. Reconcile \`requirements.txt\` and \`pyproject.toml\`; define core vs optional extras.
2. Freeze OCRRequest/OCRResult, LayoutResult and AssetManifest contracts.
3. Add P1.4 schema mapping and validator fixtures.
4. Add provider capability registry and normalized error taxonomy.
5. Add test fixtures for scanned, text, degraded and mixed PDF.

### Stage B — Local OCR baseline

1. Wrap current RapidOCR + PyMuPDF path behind OCRProvider.
2. Add page assessment and native-first page-level fallback.
3. Capture OCR confidence/geometry/provenance when adapter supports it.
4. Add Tesseract comparison adapter behind optional extra.
5. Add deterministic integration tests for scanned PDF and image.
6. Verify worker path no longer terminates at needs_ocr when supported OCR is enabled.

### Stage C — Layout and assets

1. Add LayoutProvider and reading-order resolver.
2. Preserve headings, paragraphs, columns, headers/footers and page labels.
3. Add table extraction strategy per source format.
4. Add DerivedArtifactStore and asset manifest persistence.
5. Add image/figure/table crop references and checksum validation.
6. Add cleanup and cross-workspace isolation tests.

### Stage D — Benchmark and provider decision

1. Build versioned evaluation dataset and annotation workflow.
2. Compare RapidOCR, Tesseract, PaddleOCR and Docling capabilities.
3. Evaluate one or more managed APIs only after privacy approval.
4. Measure quality, p50/p95 latency, throughput, CPU/RAM/GPU and cost/page.
5. Publish decision record with tested versions and dataset manifest.
6. Enable provider routing by explicit policy; do not auto-enable external fallback.

## 13. Testing Strategy and Acceptance Criteria

### Unit tests
- Page quality assessment with native, empty, degraded and mixed page samples.
- Provider capability matching and deterministic routing.
- OCR result normalization and confidence semantics.
- Reading order for single-column, multi-column, RTL and ambiguous layouts.
- Header/footer/page-number classification.
- Asset key generation, checksum and source locator validation.
- Schema mapping and NormalizedDocument validation.
- Error mapping/retry classification and fallback limits.

### Integration tests
- Scanned PDF: OCR text and page provenance are persisted.
- Text PDF: no unnecessary OCR calls.
- Mixed PDF: OCR only selected pages/regions and no duplicate native text.
- Degraded text layer: quality gate triggers OCR fallback.
- Image: orientation and OCR extraction preserve source geometry.
- Table-heavy PDF: structured table or explicit low-confidence fallback asset.
- DOCX/XLSX/PPTX: native extraction preferred; images/embedded objects referenced.
- Provider timeout/rate limit: bounded retry and safe fallback.
- Asset store outage: no dangling references or false success.
- Worker crash/stale lease: stale worker cannot publish result.
- Cross-workspace asset read: denied.
- Zip bomb/path traversal/oversized page: bounded rejection.

### Acceptance checklist

- [ ] OCRProvider is independent from any vendor SDK.
- [ ] At least one local OCR adapter is behind the port.
- [ ] PDF page-level routing supports native-only, OCR-only and native+OCR.
- [ ] Scanned PDF and image paths have integration fixtures.
- [ ] Degraded text-layer detection is evaluated beyond character count.
- [ ] OCR output preserves provider provenance and geometry where supported.
- [ ] Layout extraction represents headings, paragraphs, tables, figures, captions, headers, footers and page numbers.
- [ ] Multi-column reading order has annotated tests and ambiguity warnings.
- [ ] Assets are private, immutable, checksummed and version/job scoped.
- [ ] NormalizedDocument references only valid asset IDs.
- [ ] No raw storage key or signed URL leaks into public normalized JSON.
- [ ] Quality dataset is versioned, permission-cleared and stratified.
- [ ] CER/WER, layout, table, reading-order and operational metrics are reported.
- [ ] Provider versions and benchmark manifest are pinned.
- [ ] CPU/RAM/GPU and cost/page are measured before selecting production provider.
- [ ] External provider is disabled unless data policy and cost approval are explicit.
- [ ] Dependency manifests have one authoritative, reproducible install path.
- [ ] Runtime/build/integration evidence exists before marking the feature implemented.

## 14. Architecture Decisions

| Decision | Choice | Rationale |
|---|---|---|
| OCR ownership | Python RAG Service capability | Keeps parsing/OCR with document processing; Spring owns document/job metadata. |
| Provider boundary | OCRProvider port + capability registry | Avoids hard dependency and enables benchmark-based replacement. |
| Default strategy | Native-first, page/region-level OCR fallback | Reduces duplicate text, cost and latency for digital/mixed PDFs. |
| Initial local candidate | RapidOCR adapter, benchmark against Tesseract | Reuses current source dependency while preserving objective comparison. |
| Layout strategy | Separate LayoutProvider and ReadingOrderResolver | OCR recognition and semantic layout are distinct capabilities. |
| Table strategy | Format-native first, model-based fallback | DOCX/XLSX tables should not be reconstructed from OCR when native structure exists. |
| Asset ownership | Private DerivedArtifactStore; opaque AssetReference | Keeps binary out of JSON and supports versioned lifecycle. |
| External API | Optional, policy-gated adapter | Privacy, residency, cost and vendor lock-in must be reviewed. |
| GPU | Deferred until measured need | Avoid unnecessary infrastructure and idle cost. |
| Quality gate | Versioned dataset + slice metrics | Aggregate OCR score alone is insufficient. |
| Result contract | P1.4 NormalizedDocument | One canonical contract for parser, chunker, citations and preview. |

## 15. Final Recommendation

Implement P1.5 incrementally, beginning with **dependency hygiene + RapidOCR adapter + page-level native/OCR routing**. Do not start by introducing multiple OCR vendors or GPU infrastructure.

The first measurable milestone should demonstrate:
1. A text-native PDF completes without OCR.
2. A scanned PDF invokes local OCR through the primary worker path and produces a valid NormalizedDocument.
3. A mixed PDF OCRs only missing/low-quality pages or regions without duplicating native text.
4. Every extracted image/figure asset has a private, checksummed, version-scoped reference.
5. OCR/layout quality is reported on a fixed Vietnamese/English evaluation set.

Only after this baseline should the team decide whether PaddleOCR/Docling or a managed API provides enough measured quality gain to justify added operational, privacy and cost complexity.

**P1.5 outcome:** a provider-neutral OCR/layout/asset extraction design that extends P1.3 and P1.4 without changing Spring ownership, duplicating normalized schemas or committing the project prematurely to one OCR vendor.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
