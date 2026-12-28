# P0.7 — Provider Abstraction Design

> **Status:** Architecture proposal based on the current KnowledgeHub source tree  
> **Scope:** Provider contracts, registry, configuration resolution, routing and failure handling  
> **Primary runtime:** Python RAG Service; Spring Boot remains the owner of user/workspace provider configuration and credential authorization  
> **Non-goal:** Implementing every provider adapter or introducing a dynamic plugin marketplace in this phase

---

## 1. Goals and Design Principles

Provider abstraction must allow KnowledgeHub to change or add an implementation without coupling RAG workflows to vendor SDKs. It must not erase provider-specific features behind an excessively generic interface.

### 1.1 Goals

- Separate provider contracts from concrete vendor/local adapters.
- Preserve capabilities such as streaming, tool calling, structured output, batch embedding, rerank limits and vector filtering.
- Resolve configuration consistently across system, workspace, task and request scopes.
- Keep provider credentials outside frontend payloads and ordinary application logs.
- Make provider failures predictable and observable.
- Support local, hosted and test implementations.
- Keep routing deterministic and simple until measured operational needs justify more complex policies.

### 1.2 Principles

1. **Capability-first:** select a provider only after checking the capabilities required by the task.
2. **Typed contracts:** each provider category has its own input/output contract.
3. **No lowest-common-denominator API:** optional features are represented as explicit capabilities or typed options, not silently dropped.
4. **Configuration is not authorization:** a requested provider/model never grants access to a credential or workspace.
5. **Fail closed for security; degrade gracefully for availability:** never bypass authorization to obtain a fallback.
6. **Stable logical identity:** provider ID, model ID, model revision and embedding dimensions are recorded with outputs/index metadata where relevant.
7. **Explicit fallback:** fallback is allowed only when semantically safe and configured.
8. **No hidden data migration:** changing embedding model/dimension or vector backend requires an explicit re-index/migration plan.

---

## 2. Current Integration Inventory

The following assessment is based on the current source files inspected in the repository. “Present” means an implementation or configuration exists in source; it does not imply that every provider is enabled in production.

| Category | Current source evidence | Assessment | P0.7 direction |
|---|---|---|---|
| LLM | `LLMFactory`, `ChatModel`, `llm_resolver.py`; mock, OpenAI-compatible providers, Anthropic and Gemini adapters | Present | Standardize chat contract and capability metadata |
| Embedding | `EmbeddingFactory`, `EmbeddingModel`; dummy, SentenceTransformers and OpenAI | Present | Standardize batch/query contract and vector-space identity |
| Reranker | `RerankerPort`; none, simple, cross-encoder, Cohere | Present | Preserve ranked-result semantics and explicit fallback |
| OCR | PDF parser has OCR disabled; scanned PDF raises `NeedsOCRError` / `needs_ocr` | Not integrated as an OCR provider | Keep OCR as a separate future adapter |
| Vision | No dedicated vision provider abstraction identified | Not integrated | Add only when image understanding is a product requirement |
| Speech | `TranscriptionSettings` for local transcription (model/device/compute type/language) | Partial/local capability | Model speech-to-text separately from LLM |
| Vector Store | `VectorStorePort`, factory, in-memory/FAISS/Qdrant adapters | Present | Formalize metadata/filter/consistency capabilities |
| Graph Store | No graph database adapter or graph-store port identified | Not integrated | Defer until graph retrieval/use cases are defined |

### 2.1 Important existing behavior
### 2.1.1 Provider resolution and fallback security policy (normative target)

Environment configuration is **not** an automatic substitute for a failed user/project credential lookup. A fallback is permitted only when all of the following are true:

1. The task/purpose has an explicit fallback policy enabled by an operator; fallback is not inferred from a missing credential.
2. The fallback is a platform/system-level provider approved for that exact purpose and data classification. It must not silently inherit or impersonate a user/project credential.
3. The failure is an availability failure (for example connection timeout or eligible 5xx) and the resolver can establish that the request remains authorized.
4. The fallback provider/model is allowlisted, usage/cost is attributable to the requesting workspace, and the fallback decision is observable without logging credentials or prompt content.

**Never fallback** on 401/403, workspace/resource authorization failure, invalid or revoked credentials, malformed provider configuration, unsupported model/capability, tenant mismatch, or an explicit policy denial. These are deterministic security/configuration failures and must be returned to the caller as typed errors.

If the internal resolver is unavailable and the caller cannot prove that a system-level fallback is authorized for the requested workspace and purpose, fail closed with a provider-resolution availability error. Do not use a process-wide API key to bypass project/user credential policy.


- LLM resolution currently asks Spring's internal provider-resolution endpoint for project/user configuration, using a TTL cache and failure cooldown. The inspected implementation has an environment-provider fallback path; this is a current behavior to harden, not an authorization rule.
- The current resolver is primarily LLM-oriented: the request includes a purpose and optional provider/model, and the parsed result contains provider, model, credential and endpoint metadata.
- The current LLM factory supports multiple concrete providers, but they do not necessarily expose identical capabilities.
- Embedding configuration is process-level in `EmbeddingSettings`; it is not currently resolved through the same project/user flow as LLM configuration.
- Reranker configuration is process-level and supports a configured fallback provider.
- Vector storage is selected from service settings and instantiated by a factory. Qdrant supports server-backed filtering and persistence; FAISS is local/persistent; in-memory is suitable for tests/development.
- PDF parsing currently extracts a text layer with OCR disabled. A scanned PDF becomes a terminal `needs_ocr` state rather than being silently treated as an empty successful document.
- Speech configuration exists for local transcription, but it is not a general-purpose speech provider registry.
- No Graph Store or dedicated Vision/OCR provider contract should be represented as implemented today.

---

## 3. Provider Architecture

### 3.1 Logical architecture

Spring Boot owns identity, workspace membership, provider credential records and authorization. The Python RAG Service owns execution of AI/RAG adapters and their runtime contracts.

```mermaid
flowchart TB
    FE[React Frontend]
    BE[Spring Boot API]
    PC[(Provider Credentials and Workspace Config)]
    RS[Python RAG Service]
    CR[Configuration Resolver]
    REG[Provider Registry]
    ROUTER[Capability-aware Selector]
    EXEC[Task Execution Layer]

    subgraph Providers[Provider Adapters]
      LLM[LLM Adapters]
      EMB[Embedding Adapters]
      RER[Reranker Adapters]
      OCR[OCR Adapters - future]
      VIS[Vision Adapters - future]
      STT[Speech Adapters - local/extendable]
      VEC[Vector Store Adapters]
      GRAPH[Graph Store Adapters - future]
    end

    FE --> BE
    BE --> PC
    BE -->|Authenticated service request| RS
    RS --> CR
    CR <-->|Authorized provider config| BE
    CR --> REG
    REG --> ROUTER
    ROUTER --> EXEC
    EXEC --> LLM
    EXEC --> EMB
    EXEC --> RER
    EXEC --> OCR
    EXEC --> VIS
    EXEC --> STT
    EXEC --> VEC
    EXEC --> GRAPH
```

### 3.2 Responsibilities

| Component | Responsibility | Must not do |
|---|---|---|
| Provider Contract | Defines category-specific operations and typed data | Contain vendor SDK logic |
| Provider Adapter | Maps contract calls to vendor/local SDK | Decide user/workspace authorization |
| Provider Descriptor | Declares identity, version and capabilities | Store secret values in public metadata |
| Provider Registry | Registers and discovers adapters available in this process | Resolve a user's credential by itself |
| Configuration Resolver | Resolves effective configuration for a task | Trust arbitrary frontend credential data |
| Provider Selector | Chooses an eligible configured adapter | Override explicit security or data-residency constraints |
| Execution Policy | Applies timeout, retry, fallback and telemetry | Retry non-idempotent operations blindly |
| Spring Provider Config API | Authorizes and returns permitted provider configuration | Expose raw credentials to frontend |

### 3.3 Recommended package boundaries

Suggested organization inside `rag-service/app`:

```text
app/
  providers/
    contracts/
      common.py
      llm.py
      embedding.py
      reranker.py
      ocr.py
      vision.py
      speech.py
      vector_store.py
      graph_store.py
    descriptors.py
    registry.py
    resolver.py
    selector.py
    policies/
      retry.py
      fallback.py
      timeout.py
    adapters/
      llm/
      embedding/
      reranker/
      speech/
      vector/
  rag/
    graph/
    retrievers/
    stores/          # migrate incrementally; do not duplicate ports
```

This is a target organization, not a claim that these directories already exist. Existing factories and ports should be wrapped or migrated incrementally; avoid a broad rewrite solely to match folder names.

---

## 4. Common Provider Metadata

Use a small common descriptor. Category-specific contracts remain separate.

### 4.1 Provider identity

```python
from dataclasses import dataclass
from typing import Literal

ProviderCategory = Literal[
    "llm", "embedding", "reranker", "ocr",
    "vision", "speech", "vector_store", "graph_store"
]

@dataclass(frozen=True)
class ProviderDescriptor:
    provider_id: str             # e.g. "openai", "qdrant", "sentence_transformers"
    category: ProviderCategory
    adapter_version: str
    models: tuple[str, ...]
    capabilities: frozenset[str]
    is_local: bool
    supports_health_check: bool
```

A descriptor is safe metadata. It must not contain API keys, bearer tokens, connection passwords or credential-bearing URLs.

### 4.2 Model identity

For model-backed categories, record:

- `provider_id`
- `model_id`
- `model_revision` when available
- `adapter_version`
- `capability_snapshot`
- `configuration_fingerprint` (non-secret)
- `resolved_at`

For embeddings, also record dimension, normalization and distance compatibility. For vector stores, record collection/index identity and schema version.

### 4.3 Common operational result

All adapters should expose consistent operational metadata without forcing every category to return the same business payload:

```python
@dataclass
class ProviderExecutionMeta:
    provider_id: str
    model_id: str | None
    request_id: str
    latency_ms: int
    attempt: int
    fallback_used: bool
```

The category result remains specific, for example `ChatResult`, `EmbeddingBatch`, `RankedDocuments` or `VectorSearchPage`.

---

## 5. Category-specific Interface Design

## 5.1 LLM Provider

### Interface

```python
from typing import Protocol, Iterator

class LLMProvider(Protocol):
    descriptor: ProviderDescriptor

    def complete(self, request: ChatRequest) -> ChatResult: ...
    def stream(self, request: ChatRequest) -> Iterator[ChatEvent]: ...
    def health_check(self) -> ProviderHealth: ...
```

Do not force tool calling or structured output into a plain text completion signature. Represent them as typed request options and validate them against capabilities before execution.

### Input schema

```json
{
  "model": "provider-model-id",
  "messages": [
    {"role": "system", "content": "System instruction"},
    {"role": "user", "content": "Question"}
  ],
  "generation": {
    "temperature": 0.2,
    "max_output_tokens": 2048,
    "top_p": null,
    "stop": []
  },
  "response_format": {"type": "text"},
  "tools": [],
  "stream": false,
  "metadata": {
    "task_type": "rag_answer",
    "request_id": "opaque-id"
  }
}
```

Supported response formats should be explicit, for example `text`, `json_object` or a provider-supported JSON schema. Do not claim schema-constrained output if the adapter only parses JSON after generation.

### Output schema

```json
{
  "content": "Generated answer",
  "finish_reason": "stop",
  "tool_calls": [],
  "usage": {
    "input_tokens": 1200,
    "output_tokens": 250,
    "estimated": false
  },
  "model": {
    "provider_id": "openai",
    "model_id": "model-id"
  }
}
```

Streaming emits typed events: `text_delta`, `tool_call_delta`, `usage`, `completed`, and `error`. A stream must not report successful completion if it terminates before the final event.

### Configuration

- Provider/model ID, API key reference, optional base URL.
- Temperature, max output tokens, timeout, max retries and backoff.
- Optional organization/project metadata only where required by the adapter.
- Streaming, tool calling and structured-output modes.
- Per-model context window and output limit when known.

### Capabilities

`chat.completion`, `chat.streaming`, `tools.function_calling`, `response.json_object`, `response.json_schema`, `vision.input`, `context.long`, `usage.reporting`.

### Error, timeout, retry and health

- Normalize authentication, rate limit, timeout, context overflow, unavailable and malformed response errors.
- Default request timeout: 60 seconds (aligns with current LLM settings); streaming has a separate total/idle timeout policy.
- Retry only transient transport errors, 429 and selected 5xx responses; honor `Retry-After`.
- Do not retry authentication, invalid request, context overflow or unsupported capability.
- Retry only before any user-visible stream output, unless the stream protocol supports a safe restart.
- Health check should be a lightweight provider/model availability check where supported. Do not generate billable text just to probe health on every request.

**Current alignment:** the existing `ChatModel` already separates `complete` and `stream`, and `LLMFactory` creates vendor adapters. P0.7 should add capability descriptors and a stable typed request/result around this behavior rather than replacing the implementations.

## 5.2 Embedding Provider

### Interface

```python
from typing import Protocol, Sequence

class EmbeddingProvider(Protocol):
    descriptor: ProviderDescriptor

    def embed_query(self, text: str) -> EmbeddingVector: ...
    def embed_documents(self, texts: Sequence[str]) -> EmbeddingBatch: ...
    def health_check(self) -> ProviderHealth: ...
```

Query and document embedding are distinct operations because some models use different query/document instructions or prefixes.

### Input schema

```json
{
  "model": "text-embedding-3-small",
  "input": ["first chunk", "second chunk"],
  "input_type": "document",
  "dimensions": 1536,
  "normalize": true
}
```

### Output schema

```json
{
  "model": "text-embedding-3-small",
  "dimension": 1536,
  "vectors": [
    {"index": 0, "values": [0.01, -0.02]},
    {"index": 1, "values": [0.03, 0.04]}
  ],
  "usage": {"input_tokens": 80}
}
```

The example vector values are abbreviated; real vectors must contain exactly `dimension` numeric values.

### Configuration

Provider/model, credential reference, endpoint, dimension, normalization, query/document task mode, batch size, device and cache policy.

### Capabilities

`embedding.query`, `embedding.document`, `embedding.batch`, `embedding.dimensions_configurable`, `embedding.multilingual`, `embedding.local`, `embedding.normalized_output`.

### Error, timeout, retry and health

- Default network timeout: 60 seconds initially; allow a lower per-batch timeout after measuring payload size and provider latency.
- Retry transient network failures, 429 and selected 5xx with bounded exponential backoff.
- Do not retry malformed vector count, dimension mismatch or invalid input without correction.
- Validate vector count equals input count; every vector has the declared dimension and finite numeric values.
- Health check can verify model load locally or perform a minimal provider metadata request. Avoid embedding a large document as a probe.

### Critical vector-space invariant

An embedding model change is a data migration, not a transparent provider switch. The following must be compatible for query and stored vectors:

- model ID/revision,
- dimension,
- normalization behavior,
- distance metric and vector schema.

Do not mix vectors from different embedding spaces in one collection unless the store explicitly uses named vectors and each query targets the matching vector name. Record an embedding-space ID on collection/index metadata and document indexing metadata.

**Current alignment:** dummy, SentenceTransformers and OpenAI embedding implementations exist. The current ingest worker already validates vector dimensions against the vector store. Extend this invariant to model identity and configuration fingerprint.

## 5.3 Reranker Provider

### Interface

```python
class RerankerProvider(Protocol):
    descriptor: ProviderDescriptor

    def rerank(self, request: RerankRequest) -> RerankResult: ...
    def health_check(self) -> ProviderHealth: ...
```

### Input schema

```json
{
  "model": "rerank-multilingual-v3.0",
  "query": "question to answer",
  "documents": [
    {"id": "chunk-1", "text": "candidate content", "metadata": {}}
  ],
  "top_n": 10
}
```

### Output schema

```json
{
  "results": [
    {"id": "chunk-1", "relevance_score": 0.94, "rank": 1}
  ]
}
```

The adapter returns IDs and scores; the retrieval layer joins them to the original chunk objects. This avoids trusting provider-returned document text or metadata.

### Configuration and capabilities

Model, API key reference, endpoint, timeout, maximum candidate count, supported languages and local/remote execution. Capabilities: `rerank.query_document`, `rerank.multilingual`, `rerank.batch`, `rerank.local`.

### Error, timeout, retry and health

- Default timeout: 20 seconds, matching current reranker settings.
- Retry bounded transient failures and 429 only; honor `Retry-After`.
- Do not retry invalid candidate IDs, malformed ranking or unsupported input.
- If reranking fails, a configured safe fallback may preserve the original retrieval order or use the current simple lexical reranker.
- Emit a metric whenever reranking is skipped or fallback is used.

**Current alignment:** none/simple/cross-encoder/Cohere exist. The current retrieval service already catches reranker failure and falls back to a simple reranker. Make this fallback policy explicit and observable rather than silently swallowing all exceptions.

## 5.4 OCR Provider

### Current state

The current PDF parser disables OCR. A scanned PDF is marked `needs_ocr`; this is an intentional terminal ingestion state, not a provider failure. No OCR adapter is currently identified.

### Proposed interface

```python
class OCRProvider(Protocol):
    descriptor: ProviderDescriptor

    def extract(self, request: OCRRequest) -> OCRResult: ...
    def health_check(self) -> ProviderHealth: ...
```

### Input schema

- File/page image reference held by the ingestion service (not a public arbitrary URL).
- MIME type, page range, language hints and output mode.
- Maximum page count, file size and processing deadline.
- Optional rotation/deskew and table extraction flags where supported.

### Output schema

- Per-page text blocks with bounding boxes, confidence and detected language.
- Page number and source coordinate system.
- Optional table/field structures when the engine supports them.
- Provider/model metadata and warnings.

### Capabilities

`ocr.pdf`, `ocr.image`, `ocr.multilingual`, `ocr.layout`, `ocr.tables`, `ocr.handwriting`.

### Configuration, errors and policy

- Provider/model, credential reference if hosted, language, page limits, timeout and concurrency.
- OCR is expensive and may process sensitive documents: it must be an explicit ingestion stage with workspace authorization, retention policy and audit metadata.
- Timeout is job-level (initial target: 5 minutes per document, configurable by file/page size), not a synchronous chat timeout.
- Retry transient provider outages only. Do not retry corrupt/unsupported files indefinitely.
- A failed OCR job should expose a typed status such as `ocr_unavailable` or `ocr_failed`; it must not mark the document indexed.
- Health check should avoid uploading user documents.

## 5.5 Vision Provider

Vision is a separate modality contract, even when a multimodal LLM can accept images. Do not assume every LLM adapter supports image input.

### Proposed interface

```python
class VisionProvider(Protocol):
    descriptor: ProviderDescriptor

    def analyze(self, request: VisionRequest) -> VisionResult: ...
    def health_check(self) -> ProviderHealth: ...
```

### Input schema

- Authorized asset reference or short-lived internal object reference.
- MIME type, image dimensions and optional detail level.
- Task instruction, output format and maximum output tokens.
- Never accept an unrestricted remote URL without SSRF-safe fetch controls.

### Output schema

- Text description or structured detections.
- Bounding boxes/regions only when the selected model actually supports them.
- Confidence only where the provider defines meaningful confidence semantics.
- Source asset ID, model identity and usage metadata.

### Capabilities

`vision.image_understanding`, `vision.ocr_assist`, `vision.multiple_images`, `vision.video_frames`, `vision.structured_output`.

### Policy

Vision is deferred until a product use case exists (for example, understanding diagrams or figures in study documents). If a multimodal LLM is used, it may implement both LLM and Vision contracts through one adapter, but it must register separate capability declarations. Avoid duplicating image handling in the RAG workflow.

## 5.6 Speech Provider

### Current state

The service has local transcription settings (model, device, compute type and optional language). This is a speech-to-text capability, not a complete speech provider platform.

### Proposed interface

```python
class SpeechToTextProvider(Protocol):
    descriptor: ProviderDescriptor

    def transcribe(self, request: TranscriptionRequest) -> TranscriptionResult: ...
    def health_check(self) -> ProviderHealth: ...
```

### Input and output

Input: authorized audio asset reference, MIME type, language hint, timestamps/diarization options, maximum duration and task deadline.

Output: transcript segments with start/end times, text and optional speaker labels; detected language; duration; provider/model metadata.

### Capabilities

`speech.transcription`, `speech.timestamps`, `speech.diarization`, `speech.multilingual`, `speech.streaming`.

### Policy

- Keep local transcription as the first adapter.
- Add hosted speech providers only when quality, throughput or language coverage requires them.
- Audio processing is an asynchronous ingestion job for long recordings.
- Default job deadline: 10 minutes for a bounded audio asset, configurable by duration.
- Retry only transient failures; invalid/unsupported audio is terminal.
- Do not send audio to an LLM provider merely because it supports chat.

## 5.7 Vector Store Provider

Vector Store is a persistence/search port, not a generative model. Its interface must preserve filtering, deletion and batch semantics.

### Interface

```python
class VectorStoreProvider(Protocol):
    descriptor: ProviderDescriptor

    def upsert_many(self, records: Sequence[VectorRecord]) -> int: ...
    def search(self, request: VectorSearchRequest) -> VectorSearchPage: ...
    def delete(self, record_id: str) -> None: ...
    def delete_by_document(self, document_id: str) -> int: ...
    def health_check(self) -> ProviderHealth: ...
    def close(self) -> None: ...
```

### Input and output

Upsert input: stable record ID, vector, text/content reference and metadata. Search input: query vector, top-k, typed metadata filters and optional score threshold. Output: record IDs, scores and trusted stored metadata.

### Capabilities

`vector.upsert`, `vector.batch_upsert`, `vector.search`, `vector.metadata_filter`, `vector.delete`, `vector.delete_by_document`, `vector.persistence`, `vector.named_vectors`.

### Configuration

Backend, endpoint/path, collection, API key reference, vector dimension, distance metric, timeout, consistency and index parameters.

### Error, timeout, retry and health

- Default timeout: 30 seconds, matching current vector-store settings.
- Retry idempotent upsert/delete operations only when the adapter can guarantee stable IDs and safe replay.
- Search can retry transient transport failures within the request deadline.
- Do not retry dimension mismatch, invalid filters or collection schema conflict.
- Health check should verify connectivity and collection schema, not run an expensive full scan.
- Metadata filters that enforce workspace/document isolation are mandatory. An adapter that cannot enforce required isolation must not be eligible for production use.

**Current alignment:** in-memory, FAISS and Qdrant implementations exist. Keep the current `VectorStorePort` as the source of truth and evolve it only for missing capabilities; do not create a parallel port with duplicate semantics.

## 5.8 Graph Store Provider

### Current state

No graph database adapter or graph-store port is identified in the inspected source. Graph Store is a future capability, not a required dependency for the current RAG retrieval flow.

### Proposed interface

```python
class GraphStoreProvider(Protocol):
    descriptor: ProviderDescriptor

    def upsert_nodes(self, nodes: Sequence[GraphNode]) -> int: ...
    def upsert_edges(self, edges: Sequence[GraphEdge]) -> int: ...
    def query(self, request: GraphQueryRequest) -> GraphQueryResult: ...
    def delete_by_document(self, document_id: str) -> int: ...
    def health_check(self) -> ProviderHealth: ...
```

### Input and output

Node: stable ID, type, properties and source document reference. Edge: source ID, target ID, relation type, provenance and confidence. Query: constrained query template or typed traversal request, depth and result limits. Output: nodes/edges with provenance and bounded result size.

### Capabilities and policy

Capabilities: `graph.nodes`, `graph.edges`, `graph.traversal`, `graph.full_text`, `graph.vector_hybrid`.

- Do not expose arbitrary Cypher/Gremlin from the frontend.
- Query templates must be allowlisted and parameterized.
- Every node/edge must retain source-document provenance and workspace scope.
- Deleting a document must remove or invalidate derived graph artifacts.
- Add a graph store only after defining concrete knowledge-graph queries, consistency requirements and operational ownership.

---

## 6. Standard Error Model

Provider adapters translate vendor-specific exceptions into a stable internal taxonomy. Raw vendor messages, URLs, request headers and credentials must not cross the public API boundary.

| Internal kind | Meaning | Retry? | Typical public mapping |
|---|---|---:|---|
| `auth` | Invalid/expired credential or permission denied | No | 502/503 generic provider failure; alert operators |
| `rate_limit` | Provider quota/rate limit | Conditional | 429 with safe Retry-After |
| `timeout` | Provider did not respond within deadline | Conditional | 504 |
| `unavailable` | Network or provider 5xx outage | Conditional | 502/503 |
| `invalid_request` | Invalid input or unsupported option | No | 400/422 |
| `context_overflow` | Model context/input limit exceeded | No blind retry | 422 or task-specific validation error |
| `bad_response` | Malformed or incomplete provider response | Usually no | 502 |
| `capability_mismatch` | Provider lacks a required capability | No | 422/configuration error |
| `configuration_error` | Missing/invalid provider configuration | No | 503/configuration error |
| `data_incompatible` | Embedding dimension/schema mismatch | No | 409/422 |
| `cancelled` | Caller/job cancelled | No | Preserve cancellation state |

Suggested internal shape:

```python
@dataclass
class ProviderFailure(Exception):
    kind: str
    provider_id: str | None
    retryable: bool
    retry_after_seconds: float | None
    safe_message: str
    correlation_id: str
```

The existing `ProviderError` already covers rate limit, auth, timeout, context overflow, unavailable and bad response. Extend it carefully; keep backward compatibility for current API error mapping.

---

## 7. Provider Registry Design

### 7.1 Responsibilities

Registry is an in-process catalogue of adapters installed and enabled in the RAG Service. It is not a database of user credentials and not a remote marketplace.

Required operations:

- **Register:** register an adapter under a unique `(category, provider_id)`.
- **Discover:** list installed descriptors and models without exposing credentials.
- **Resolve:** instantiate or retrieve an adapter using a validated effective configuration.
- **Validate configuration:** validate required fields, model support, endpoint and capability compatibility before execution.
- **Select model:** use an explicit permitted model or the configured default; do not guess an arbitrary model name.
- **Check capabilities:** reject requests when required capabilities are absent.
- **Handle failure:** report health/metrics and delegate retry/fallback to policy.

### 7.2 Registry contract

```python
class ProviderRegistry(Protocol):
    def register(self, descriptor: ProviderDescriptor, factory: ProviderFactory) -> None: ...
    def discover(self, category: str | None = None) -> list[ProviderDescriptor]: ...
    def resolve(self, category: str, provider_id: str, config: ProviderConfig) -> object: ...
    def validate(self, category: str, provider_id: str, config: ProviderConfig) -> ValidationResult: ...
    def supports(self, category: str, provider_id: str, required: set[str]) -> bool: ...
```

### 7.3 Registration rules

1. Duplicate `(category, provider_id)` registrations fail startup unless an explicit override is used in tests.
2. Provider IDs and model IDs are normalized and allowlisted.
3. Optional dependencies are checked at registration/initialization time; missing dependencies make the adapter unavailable with a clear reason.
4. Registry discovery returns safe metadata only.
5. A registry entry must declare its category and capabilities; do not infer them from class names.
6. Adapter instances may be cached by a non-secret configuration fingerprint. Never use raw credentials as cache keys or log fields.
7. Runtime configuration changes must invalidate affected adapter instances and credential caches.

### 7.4 Resolve flow

```mermaid
sequenceDiagram
    participant Task as RAG Task
    participant Resolver as Config Resolver
    participant Registry as Provider Registry
    participant Adapter as Provider Adapter

    Task->>Resolver: resolve(task, principal, workspace)
    Resolver->>Resolver: authorize scope and resolve precedence
    Resolver->>Registry: validate(category, provider, config)
    Registry->>Registry: locate descriptor and factory
    Registry->>Registry: validate model and required capabilities
    alt valid
      Registry->>Adapter: create or reuse instance
      Adapter-->>Registry: adapter instance
      Registry-->>Resolver: resolved provider
      Resolver-->>Task: provider + safe execution metadata
    else invalid
      Registry-->>Resolver: typed configuration/capability error
      Resolver-->>Task: fail or use explicitly permitted fallback
    end
```

---

## 8. Configuration Resolution

### 8.1 Configuration scopes

Use the following conceptual scopes:

1. **Request override** — optional, short-lived and restricted to non-sensitive choices; never carries credentials.
2. **Task-specific configuration** — configuration for a named task such as `chat`, `query_rewrite`, `document_embedding` or `rerank`.
3. **Workspace default** — workspace owner/admin selected default, subject to policy and available credentials.
4. **System default** — operator-controlled fallback for the deployment.
5. **Built-in safe default** — local/mock implementation for tests or explicitly allowed development behavior only.

A user-level credential may be an authorized credential source for a workspace task, but it is not automatically a higher-priority provider selection scope. The backend must decide whether that credential is permitted for the current workspace and purpose.

### 8.2 Precedence

Provider/model selection precedence, highest to lowest:

```text
Authorized Request Override
  > Task-specific Workspace Configuration
  > Workspace Default
  > System Task Default
  > Built-in Safe Default (development/test only)
```

Credential resolution is a separate operation:

```text
Authorized workspace/project credential
  > Authorized user credential (only if workspace policy permits)
  > System-managed credential (only if policy permits)
  > No credential -> configuration error
```

The selected provider/model and the credential source must be resolved together by the trusted backend. A request override can select only from providers/models already allowed by policy; it cannot select a credential or endpoint arbitrarily.

### 8.3 Current implementation mapping

| Current behavior | Interpretation | P0.7 treatment |
|---|---|---|
| Spring internal endpoint resolves provider by project/user/purpose | Existing trusted configuration source for LLM | Keep as authoritative backend decision point |
| Resolver accepts optional provider/model request parameters | Caller can express a requested choice | Treat as an untrusted preference; backend must authorize it |
| RAG resolver caches by project, user, purpose, provider and model | Avoids repeated backend lookup | Retain TTL cache; add explicit invalidation/versioning |
| Backend resolution failure falls back to environment LLM | Existing availability behavior | Keep only when policy allows system fallback; record fallback reason |
| Embedding/reranker/vector settings loaded from service settings | Process-level configuration | Preserve for P0.7; later add workspace scope only if product needs it |
| Pydantic settings sources include init, environment, dotenv and YAML | Runtime configuration precedence | Document separately from business-scope precedence |

For service settings, the current Pydantic source order is:

```text
Constructor/init values > Environment variables > dotenv > YAML > file secrets
```

Do not confuse this process-configuration precedence with workspace/task provider selection precedence.

### 8.4 Resolution algorithm

1. Authenticate the service request and derive the user/workspace context from trusted Spring context.
2. Verify workspace access and task permission before resolving any credential.
3. Normalize task type and requested provider/model.
4. Ask Spring for the effective provider configuration for the principal, workspace/project and purpose.
5. Spring applies workspace policy, credential ownership, allowed-provider rules and precedence.
6. Validate provider/model availability and required capabilities against the local registry.
7. If the selected configuration is unavailable, use only an explicitly permitted fallback.
8. Return an immutable execution plan containing safe provider metadata and a protected credential handle/value for the adapter boundary.
9. Cache only with a bounded TTL and a configuration/version fingerprint; invalidate on credential/config changes.

### 8.5 Cache rules

- Cache key: principal/workspace/task/provider/model plus configuration version; never include raw secrets.
- Cache value: resolved safe metadata plus a protected secret reference or short-lived secret material held only in process memory.
- TTL: keep the current 60-second default initially.
- Invalidate after credential rotation, provider removal, workspace policy update or explicit admin action.
- Never log cached configuration objects.
- On backend resolver outage, use only a previously validated still-permitted system fallback. Do not convert a failed authorization/config lookup into permission to use another user's credential.

---

## 9. Provider Routing

### 9.1 Routing inputs

The selector considers:

- task type (chat, rewrite, grading, embedding, reranking, OCR, transcription, vector search);
- required capabilities;
- workspace policy and selected configuration;
- provider/model availability and health;
- task deadline/timeout;
- optional latency and cost preferences;
- fallback policy.

### 9.2 Routing strategy for the current phase

Use deterministic configuration-first routing:

1. Resolve the configured provider/model for the task.
2. Verify it supports all mandatory capabilities.
3. Verify it is enabled and not in a known open-circuit state.
4. Execute it.
5. On a retryable failure, apply bounded retry.
6. If retries are exhausted, use the configured safe fallback or return a typed error.

Do not introduce automatic price/latency optimization across all providers in P0.7. There is not yet sufficient evidence of per-provider cost/latency telemetry, a common benchmark, or a user-facing policy model to make that behavior predictable.

### 9.3 Optional future scoring

Only after collecting reliable telemetry, eligible candidates may be ranked using hard constraints first, then a weighted score:

```text
eligible(provider) =
    enabled
    AND authorized
    AND supports(required_capabilities)
    AND compatible(data_constraints)
    AND within_deadline
```

A future score may consider normalized latency, cost and availability. Security, workspace policy, data residency, model compatibility and capability requirements are hard constraints and must never be traded for a lower cost.

### 9.4 Task routing defaults

| Task | Category | Default selection |
|---|---|---|
| RAG answer | LLM | Workspace/project configured LLM, then permitted system default |
| Query rewrite | LLM | Same LLM unless a task-specific model is configured |
| Document grading | LLM | Same LLM or a cheaper task-specific model if explicitly configured |
| Document/query vectorization | Embedding | One compatible embedding space per index |
| Candidate reranking | Reranker | Configured reranker; simple/no-op fallback |
| Scanned PDF extraction | OCR | No provider currently; keep `needs_ocr` until an OCR adapter is enabled |
| Image understanding | Vision | Not routed until a vision use case/provider is enabled |
| Audio transcription | Speech | Current local transcription adapter |
| Similarity search | Vector Store | Configured store with mandatory metadata filters |
| Entity/relationship retrieval | Graph Store | Not routed; no adapter currently |

---

## 10. Fallback Strategy

Fallback must preserve task semantics and data safety.

| Category | Safe fallback | Unsafe fallback |
|---|---|---|
| LLM | Permitted system model with compatible capabilities; otherwise return provider error | Switch to an unapproved credential/provider or silently change data region |
| Embedding | Compatible model in the exact same embedding space; otherwise stop indexing/querying | Change model/dimension while reusing old vectors |
| Reranker | Simple lexical reranker or original retrieval order | Return fabricated relevance scores |
| OCR | Mark job as `needs_ocr` / `ocr_unavailable` | Mark scanned document as successfully indexed with empty text |
| Vision | Return unsupported/not configured | Pretend a text-only model inspected an image |
| Speech | Keep job pending/failed with clear status; optionally configured alternate STT | Send audio to an unrelated model without policy/consent |
| Vector Store | Read-only fallback only if it contains the same consistent index and filters | Fall back to an empty/local store and report no results as authoritative |
| Graph Store | Skip graph retrieval if it is explicitly optional | Ignore required graph constraints or return unscoped graph data |

### 10.1 Circuit breaker

A minimal per-provider circuit breaker is sufficient:

- **Closed:** normal requests.
- **Open:** temporarily reject calls after repeated transient failures.
- **Half-open:** allow a limited probe after cooldown.
- Authentication/configuration errors should mark the provider misconfigured, not be treated as transient outages.
- Keep breaker state per provider endpoint/model where practical.
- Do not share breaker state across unrelated workspaces if their credentials/endpoints differ.

The existing provider-config client already has a simple failure cooldown for backend configuration resolution. That is separate from a provider execution circuit breaker; do not conflate the two.

### 10.2 Retry policy

- Exponential backoff with jitter and a maximum delay.
- Honor provider `Retry-After`.
- Enforce one total task deadline; nested retries must not exceed it.
- Avoid retry multiplication across frontend, Spring, RAG service and adapter layers.
- Do not retry non-idempotent tool actions or side effects unless the operation has an idempotency key and the provider guarantees safe replay.
- Streaming retries are allowed only before externally visible output, unless a resumable stream protocol is available.

---

## 11. Capability Matrix

This matrix describes target capability declarations, not a claim that every current adapter supports every feature.

| Category | Required baseline | Optional capabilities |
|---|---|---|
| LLM | Text completion | Streaming, tools, JSON schema, vision input, usage reporting, long context |
| Embedding | Query + document embedding | Batch, multilingual, configurable dimension, local execution, normalization |
| Reranker | Query/document reranking | Multilingual, batch, local execution |
| OCR | Text extraction | Layout, tables, handwriting, multilingual |
| Vision | Image analysis | Multi-image, OCR assist, video frames, structured detections |
| Speech | Audio transcription | Timestamps, diarization, multilingual, streaming |
| Vector Store | Upsert + filtered similarity search | Batch upsert, delete by document, named vectors, persistence |
| Graph Store | Node/edge persistence + scoped query | Traversal, full-text, hybrid graph/vector retrieval |

At registration and resolution time, compare required capabilities with declared capabilities. An adapter must not silently ignore a required option.

---

## 12. Health Checks and Observability

### 12.1 Health states

Use a small common state model:

- `healthy`: last lightweight check succeeded.
- `degraded`: available but latency/error rate is elevated.
- `unavailable`: provider cannot currently serve requests.
- `misconfigured`: missing/invalid credentials or unsupported model.
- `unknown`: no health information is available.

Health status is advisory. A healthy probe does not guarantee the next request succeeds.

### 12.2 Metrics

Recommended metric dimensions:

- category, provider ID, model ID (bounded/allowlisted labels);
- operation/task type;
- outcome/error kind;
- latency bucket;
- retry count;
- fallback used;
- token/embedding usage where supplied;
- queue wait and execution time for asynchronous OCR/speech jobs.

Do not use user IDs, workspace IDs, document IDs, raw model prompts or secrets as metric labels.

### 12.3 Logs and traces

Record correlation ID, task type, provider/model ID, adapter version, latency, retry count and normalized error kind. Redact credentials, authorization headers, prompt content and sensitive document text. Provider raw error bodies must be sanitized before logging.

---

## 13. Security Considerations

1. **Credential ownership:** Spring remains authoritative for provider credentials and workspace authorization. Python adapters receive only the credential material/reference needed for execution.
2. **No frontend secrets:** frontend may request a provider/model choice but must never submit API keys or internal tokens.
3. **Workspace isolation:** resolve configuration only after workspace authorization. Never use a credential belonging to another user/workspace as an availability fallback.
4. **Request override allowlist:** provider/model overrides are preferences, not authority. Validate them against workspace policy and registry metadata.
5. **Endpoint validation:** custom base URLs require scheme/host allowlists and SSRF protections. Block loopback, link-local, private and metadata-service destinations unless explicitly required for a local adapter and restricted by deployment policy.
6. **Secret storage:** use encrypted-at-rest credential storage, key rotation and least privilege. Never store plaintext credentials in provider descriptors, cache keys or logs.
7. **Cache isolation:** cache by authorized principal/workspace/task/config version; invalidate after revocation or rotation.
8. **Data residency:** provider selection must respect workspace data-region and retention policies.
9. **Tool safety:** LLM tool-call capability does not authorize tool execution. The agent/tool layer must independently authorize every action.
10. **Untrusted content:** document text, OCR output, image captions and model output are untrusted input; they must not modify provider policy or credential resolution.
11. **Health endpoints:** public health responses reveal only coarse availability; detailed provider/model state is internal/admin-only.
12. **Auditability:** record who changed provider configuration, which scope changed and when, without recording secret values.

---

## 14. Trade-offs and Decisions

| Decision | Benefit | Cost / limitation | Decision |
|---|---|---|---|
| Separate interface per category | Preserves category semantics and typed operations | More contracts to maintain | Adopt |
| Common descriptor metadata | Shared discovery and observability | Requires capability declarations to stay accurate | Adopt |
| Registry local to RAG process | Simple startup and dependency management | Not a distributed marketplace | Adopt |
| Spring owns credential authorization | Centralized access control and audit | Requires internal resolver availability | Adopt |
| Deterministic configuration-first routing | Predictable and debuggable | Does not automatically optimize price/latency | Adopt for P0.7 |
| TTL cache with invalidation | Reduces backend lookups | Stale configuration risk | Keep with versioning/invalidation |
| OCR/Vision/Graph deferred | Avoids premature infrastructure | Those features remain unavailable until implemented | Adopt |
| Local speech adapter retained | Supports current transcription path | Limited provider flexibility | Adopt initially |
| Automatic cross-provider failover | Higher availability | Risk of policy/data-region changes and unexpected cost | Defer |

### 14.1 Explicit non-goals

P0.7 does not require:

- a user-facing provider marketplace;
- automatic cheapest-model selection;
- cross-region failover;
- dynamic plugin loading from arbitrary packages;
- automatic embedding migration;
- a graph database deployment;
- an OCR or vision vendor integration before product requirements exist.

---

## 15. Implementation Roadmap

### Phase A — Contract stabilization

1. Document current LLM, embedding, reranker and vector-store contracts.
2. Add provider descriptors and capability declarations to existing factories/adapters.
3. Normalize provider errors without breaking current API response behavior.
4. Add contract tests for each currently supported adapter.

### Phase B — Registry and resolution

1. Implement an in-process registry for the four active categories.
2. Validate model IDs and required capabilities.
3. Preserve Spring as the authoritative LLM credential/config resolver.
4. Define a compatible extension for task-specific embedding/reranker config only when required.
5. Add config-version-aware cache invalidation.

### Phase C — Execution policy

1. Centralize bounded retry and deadline handling.
2. Make reranker fallback explicit and observable.
3. Add provider health state and basic metrics.
4. Add tests for outage, rate limit, timeout, invalid credentials and fallback.

### Phase D — Deferred categories

Implement OCR, Vision or Graph Store only when a concrete feature requires them. Speech can be generalized around the existing local transcription implementation without introducing a hosted provider immediately.

---

## 16. Acceptance Criteria

- [ ] Each active category (LLM, Embedding, Reranker, Vector Store) has a documented typed contract.
- [ ] Every active adapter declares provider ID, category, model identity and capabilities.
- [ ] Registry rejects duplicate or invalid registrations.
- [ ] Resolver enforces workspace/task authorization before credential use.
- [ ] Request overrides cannot inject credentials or arbitrary endpoints.
- [ ] Configuration precedence is deterministic and tested.
- [ ] Embedding dimension/model incompatibility blocks indexing or querying.
- [ ] Retry respects deadlines, retryability and `Retry-After`.
- [ ] Reranker fallback is observable.
- [ ] OCR/Vision/Graph are clearly represented as not yet integrated.
- [ ] Provider logs and metrics contain no secrets or document content.
- [ ] Provider failure never bypasses workspace isolation or data-residency policy.

---

## 17. Final Architecture Decision

For the current KnowledgeHub stage, adopt a **category-specific provider abstraction with a lightweight in-process registry and deterministic configuration-first routing**.

Keep the current implementations and factories as adapters during migration:

- `LLMFactory` / `ChatModel` → LLM adapter contract.
- `EmbeddingFactory` / `EmbeddingModel` → Embedding adapter contract.
- `RerankerPort` / `create_reranker` → Reranker adapter contract.
- `VectorStorePort` / `create_vector_store` → Vector Store adapter contract.
- local transcription settings → Speech-to-Text adapter when the current transcription implementation is wrapped.
- OCR, Vision and Graph Store → deferred contracts, not active providers.

Do not rewrite the RAG graph or change the public API solely to introduce the registry. Integrate at factory/resolution boundaries first, then migrate consumers incrementally with contract tests.

**P0.7 outcome:** a consistent provider architecture that can add providers without coupling task logic to vendors, while keeping credentials, workspace policy, vector compatibility and fallback behavior explicit.
