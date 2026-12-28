# 03 — DOMAIN AND MODULE BOUNDARY DESIGN

> **Document:** 03 · **Task:** P0.3 · **Status:** Proposed, grounded in inspected source.
> Ngày: 28/12/2026
> Phạm vi: thiết kế domain, module boundary, ownership dữ liệu và trách nhiệm giữa Spring Boot Backend, Python RAG Service, MCP Server.
> Tài liệu liên quan: `00_CODEBASE_AUDIT.md`, `01_SYSTEM_OVERVIEW.md`, `02_ARCHITECTURE_DESIGN.md`, `PHASE_0_PLATFORM_AUDIT.md`.

---

## 1. Purpose

Tài liệu này xác định domain nghiệp vụ và module boundary cho RAG_HUB dựa trên:

- Codebase audit hiện trạng.
- System architecture hiện tại.
- Định hướng mở rộng RAG_HUB thành AI Application Hub + MCP Marketplace.
- Ranh giới service hiện có:
  - `backend/` — Spring Boot (Java 21).
  - `rag-service/` — FastAPI (Python).
  - `mcp-server/` — Node.js MCP Server.
  - `frontend/` — React/Vite.

Mục tiêu chính:

1. Không đưa business logic vào Controller hoặc Infrastructure.
2. Xác định rõ chủ sở hữu dữ liệu.
3. Không để nhiều service cùng tùy tiện cập nhật một nguồn dữ liệu.
4. Tạo ranh giới module đủ để mở rộng sang Plugin, MCP Router, Agent Studio, Workflow ở các phase sau.
5. Giữ phần hiện trạng đúng ranh giới, chỉ refactor phần đang trộn domain, application và infrastructure.

---

## 2. Current State Summary

### 2.1. Services hiện có

| Service | Công nghệ | Trách nhiệm hiện tại |
|---|---|---|
| `backend/` | Spring Boot 3.x, Java 21, Spring Security, JPA, PostgreSQL | Identity, workspace/project, document catalog, RAG catalog, ingest job metadata, chat session, notes, provider credentials, MCP token, usage event |
| `rag-service/` | FastAPI, BM25, vector store, embedding, reranker, agent graph | Parsing, chunking, embedding, indexing, retrieval, reranking, answer generation, agent execution, MCP client bridge |
| `mcp-server/` | Node.js, MCP SDK, Express, Zod | Expose tools/resources/prompts của RAG_HUB cho MCP client bên ngoài, gọi backend bằng MCP PAT |
| `frontend/` | React 19, Vite | Auth, workspace/project, document, chat/study, source management, settings |

### 2.2. Ranh giới hiện trạng đã kiểm chứng

Backend hiện là **source of truth** cho:

- `User`, `Workspace`, `WorkspaceMember`, `Project`, `ProjectSetting`.
- `Document`, `RagDocument`, `RagDocumentChunk` (metadata), `RagIngestJob`.
- `ChatSession`, `ChatMessage`, `ChatSessionAttachment`, `StudyNote`, `StudyTool`, `StudyFlashcard`, `StudyQuizAttempt`.
- `UserLlmProvider`, `ProjectLlmCredential`, `ProviderModel`, `ProviderModelPrice`, `ProviderEndpoint`.
- `McpToken`, `UsageEvent`.

RAG service hiện là **pipeline engine**:

- Không sở hữu relational database.
- Không ghi trực tiếp vào PostgreSQL của backend.
- Gọi backend API để cập nhật catalog, chunk và job status.
- Sở hữu runtime index: BM25 (`data/bm25_index.jsonl`), vector store (in-memory, Qdrant hoặc FAISS), embedding cache (sqlite).

MCP Server hiện là **integration facade**:

- Không sở hữu dữ liệu nghiệp vụ.
- Không nên có business rule riêng.
- Chỉ expose tool/resource/prompt theo quyền của MCP PAT (`rhmcp_...`).

### 2.3. Cấu trúc package backend hiện tại

Backend đang tổ chức theo **layer**, chưa theo **domain**:

```text
com.knowledgehub
├── common/        ApiExceptionHandler, CorsConfig, HealthController
├── config/        SecurityConfig, StudyToolSeeder
├── controller/    Auth, User, Study, McpToken, ProviderCatalog, Rag*, Skill, academyhub/*
├── dto/           request/*, response/*
├── entity/        toàn bộ JPA entity của mọi domain
├── mapper/        EntityMapper
├── rag/           RagServiceClient, RagUsageRecorder, RagWorkspaceAccess, RagCallContext, RagController
├── repository/    toàn bộ Spring Data repository
├── security/      Jwt, McpToken, RagServiceApiKey filter, CredentialCipher, InternalTokenVerifier
└── service/       interfaces/*, impl/*
```

Hệ quả: domain boundary không hiện rõ trong code. Đây là lý do cần Module Boundary ở mục 5.

---

## 3. Domain Overview

### 3.1. Domain Map

```mermaid
flowchart LR
    Identity["Identity"]
    Workspace["Workspace"]
    Document["Document"]
    Processing["Processing"]
    Knowledge["Knowledge"]
    Retrieval["Retrieval"]
    Conversation["Conversation"]
    Agent["Agent"]
    Provider["Provider"]
    Job["Job"]
    Integration["Integration"]
    Usage["Usage and Audit"]

    Identity --> Workspace
    Identity --> Provider
    Identity --> Integration
    Workspace --> Document
    Workspace --> Conversation
    Workspace --> Provider
    Document --> Processing
    Processing --> Knowledge
    Knowledge --> Retrieval
    Retrieval --> Conversation
    Conversation --> Agent
    Agent --> Retrieval
    Agent --> Provider
    Agent --> Integration
    Provider --> Retrieval
    Job --> Processing
    Job --> Agent
    Job --> Integration
    Conversation --> Usage
    Processing --> Usage
    Retrieval --> Usage
    Agent --> Usage
    Integration --> Usage
```

Ý nghĩa mũi tên: `A --> B` nghĩa là A cung cấp ngữ cảnh/dữ liệu cho B, hoặc B phụ thuộc vào A.

### 3.2. Domain Classification

Danh sách ứng viên gồm 11 domain. Kết quả đánh giá: **giữ cả 11, bổ sung thêm 1 domain `Usage and Audit`**. Lý do: hiện đã có `UsageEvent`, `RagUsageRecorder` và Audit Log là yêu cầu bắt buộc ở định hướng plugin/MCP.

| Domain | Hiện trạng | Service chủ đạo | Quyết định |
|---|---|---|---|
| Identity | Có (`User`, JWT, `McpToken`) | Backend | **Reuse + Refactor** |
| Workspace | Có (`Workspace`, `Project`, `WorkspaceMember`) | Backend | **Reuse + Refactor** |
| Document | Có (`Document`, storage, preview/download) | Backend | **Reuse + Refactor** |
| Processing | Có một phần (ingest worker, chunker, parser) | RAG Service + Backend (job state) | **Extend** |
| Knowledge | Có một phần (`RagDocument`, `RagDocumentChunk`, index) | Backend (catalog) + RAG (index) | **Extend** |
| Retrieval | Có (`retrievers/`: BM25, hybrid, reranker) | RAG Service | **Reuse + Modularize** |
| Conversation | Có (`ChatSession`, `ChatMessage`, Study) | Backend | **Reuse + Refactor** |
| Agent | Có (`app/agent`, `app/rag/graph`) | RAG Service | **Extend** |
| Provider | Có (credential resolver, catalog, pricing) | Backend | **Reuse + Harden** |
| Job | Có một phần (`RagIngestJob`) | Backend | **Extend** |
| Integration | Có một phần (`McpToken`, `mcp-server`, `app/mcp`) | Backend + MCP Server | **Extend + Create** |
| Usage and Audit | Có một phần (`UsageEvent`) | Backend | **Extend** |

Các domain **chưa nên tạo ngay** (chỉ giữ chỗ trong thiết kế): Plugin Registry, Workflow, Knowledge Graph, Evaluation. Xem mục 12.

---

## 4. Domain Responsibility Matrix

Quy ước: **Entity** = có định danh và vòng đời; **Value Object** = bất biến, so sánh theo giá trị; **Aggregate Root** = điểm vào duy nhất để thay đổi aggregate. Tên có tiền tố `future` là chưa tồn tại trong code.

### 4.1. Identity

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Định danh người dùng, đăng ký/đăng nhập, OTP, refresh token, role cơ bản, MCP PAT, principal propagation sang service khác |
| Main Entities | `User`, `McpToken` |
| Value Objects | `Email`, `PasswordHash`, `UserRole`, `AccessToken`, `RefreshToken`, `McpScope`, `PrincipalContext` |
| Aggregates | `User` (root). `McpToken` thuộc user và là aggregate riêng, tham chiếu `User` bằng id |
| Domain Services | `PasswordPolicy`, `TokenIssuer`, `TokenValidator`, `McpScopePolicy` |
| Application Services | `AuthService`, `UserService`, `McpTokenService` |
| Repository Interfaces | `UserRepository`, `McpTokenRepository` |
| Infrastructure | JPA repository, `JwtTokenService` (HMAC-SHA256), `JwtAuthenticationFilter`, `McpTokenAuthenticationFilter`, mail sender cho OTP |
| Public APIs | `/api/auth/**`, `/api/users/**`, `/api/mcp/tokens/**` |
| Events | `UserRegistered`, `UserLoggedIn`, `UserRoleChanged`, `McpTokenCreated`, `McpTokenRevoked` |
| Data Owner | Backend |

Ghi chú: MCP Server chỉ chuyển tiếp PAT. Backend xác thực và ánh xạ PAT về user. `McpScopePolicy` hiện nằm trong `McpTokenAuthenticationFilter.allowedScopes` và cần tách ra khỏi filter (Infrastructure) thành policy.

### 4.2. Workspace

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Không gian làm việc, project/notebook, membership, phạm vi truy cập dữ liệu |
| Main Entities | `Workspace`, `WorkspaceMember`, `WorkspaceHub`, `Project`, `ProjectSetting` |
| Value Objects | `WorkspaceId`, `ProjectId`, `WorkspaceMemberRole`, `ProjectType`, `ProjectStatus` |
| Aggregates | `Workspace` (root, gồm `WorkspaceMember`). `Project` là aggregate riêng, tham chiếu workspace bằng id |
| Domain Services | `WorkspaceAccessPolicy`, `ProjectMembershipPolicy` |
| Application Services | `AcademyProjectService`, future `WorkspaceService` |
| Repository Interfaces | `WorkspaceRepository`, `WorkspaceMemberRepository`, `ProjectRepository`, `ProjectSettingRepository` |
| Infrastructure | JPA repository, `RagWorkspaceAccess` (cần chuyển thành `WorkspaceAccessPolicy`) |
| Public APIs | `/api/academy/projects/**`, future `/api/workspaces/**` |
| Events | `WorkspaceCreated`, `WorkspaceMemberAdded`, `WorkspaceMemberRemoved`, `ProjectCreated`, `ProjectArchived` |
| Data Owner | Backend |

Ghi chú: không suy ra quan hệ 1:1 giữa `Project` và `Workspace` từ README cũ. Source/schema được rà soát cho thấy hai khái niệm/record được dùng riêng và `Project` chưa có `workspace_id`; API legacy còn dùng `projectId`. Quan hệ aggregate, mapping ID và phạm vi credential phải được chốt bằng ADR trước khi hợp nhất hoặc đổi contract. RAG service chỉ nhận context ID do Backend xác thực, không tự quản lý membership.

### 4.3. Document

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Metadata tài liệu, upload/download/preview, vòng đời tài liệu, liên kết tài liệu với workspace |
| Main Entities | `Document`, `DocumentVersion`, `DocumentAsset` (asset metadata/reference) |
| Value Objects | `DocumentId`, `DocumentVersionId`, `FileName`, `MimeType`, `StorageKey`, `DocumentStatus`, `ContentHash`, `AssetType` |
| Aggregates | `Document` là aggregate root; `DocumentVersion` là version bất biến thuộc vòng đời Document; `DocumentAsset` là metadata/reference dẫn xuất gắn với đúng một version |
| Domain Services | `DocumentAccessPolicy`, `DocumentLifecyclePolicy`, `UploadPolicy`, `VersionPublicationPolicy` |
| Application Services | `DocumentService`, `DocumentVersionService`, `DocumentProcessingOrchestrator` (điều phối qua port) |
| Repository Interfaces | `DocumentRepository`, `DocumentVersionRepository`, `DocumentAssetRepository`, `FileStoragePort` |
| Infrastructure | JPA repositories, local staging adapter (`APP_STORAGE_UPLOAD_DIR`), preview/download adapter; target: private object storage |
| Public APIs | `/api/documents/**`; target version endpoints được bổ sung sau khi chốt contract |
| Events | `DocumentUploaded`, `DocumentVersionCreated`, `DocumentVersionPublished`, `DocumentAssetRegistered`, `DocumentDeleted`, `DocumentStatusChanged` |
| Data Owner | Backend sở hữu metadata/version/asset reference và quyền truy cập; storage adapter lưu bytes. Python tạo artifact và đăng ký metadata qua internal API |

**Document invariants (target):**

1. Mỗi version thuộc đúng một `Document`; `version_no` tăng đơn điệu và source bytes/content hash của version đã publish là bất biến.
2. Một `Document` có tối đa một version `is_current=true`; publish version mới phải chuyển current trong một transaction.
3. `DocumentAsset` luôn tham chiếu đúng một `DocumentVersion`, có `asset_type` và `storage_key`; asset không được dùng để thay thế original binary.
4. Chunk, embedding và index phải mang `document_version_id`/source revision để không trộn dữ liệu giữa các version.
5. Xóa document áp dụng retention/deletion policy cho original, versions, assets, chunks, vectors và job payload references.

Ghi chú: `RagDocument` được xếp vào Knowledge (mục 4.5) vì là catalog phục vụ RAG, không phải file gốc. `DocumentVersion`/`DocumentAsset` là **target domain concepts**; schema hiện tại chưa có các bảng này.

### 4.4. Processing

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Parse, normalize, chunk, làm giàu metadata, embed và index tài liệu |
| Main Entities | Backend: không có entity riêng (dùng `RagIngestJob` của Job). RAG service: ingest task runtime |
| Value Objects | `Chunk`, `ChunkMetadata`, `EmbeddingVector`, `ParserResult`, `IngestAttempt`, `ProcessingStatus` |
| Aggregates | RAG service: `IngestTask` (runtime, trong durable queue) |
| Domain Services | `DocumentParser`, `ChunkingPolicy`, `EmbeddingPolicy`, `DedupPolicy`, `RetryPolicy` |
| Application Services | RAG service: `IngestService`, `DocumentIngestWorker` |
| Repository Interfaces | `VectorStore`, `KeywordIndex`, `DurableIngestQueue`, `BackendCatalogClient` |
| Infrastructure | Loader/splitter (`loaders.py`, `splitters.py`, `heading_chunker.py`, `doc_parsing.py`), embedding factory, Qdrant/FAISS/in-memory, BM25 file |
| Public APIs | RAG service `/api/v1/documents/**`, `/api/v2/documents/**` |
| Events | `DocumentParsed`, `DocumentChunked`, `DocumentEmbedded`, `IngestCompleted`, `IngestFailed` |
| Data Owner | RAG service (artifact xử lý và index). Trạng thái job thuộc Backend (Job domain) |

Ghi chú: logic xử lý nằm hoàn toàn ở RAG service. Backend không parse, chunk hay embed.

### 4.5. Knowledge

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Quản lý catalog tri thức đã index: document catalog, chunk catalog, nguồn trích dẫn. Tương lai: collection, entity, relation (Knowledge Graph) |
| Main Entities | `RagDocument`, `RagDocumentChunk`, future `Collection`, future `KnowledgeEntity`, future `KnowledgeRelation` |
| Value Objects | `Citation`, `SourceSpan`, `RagDocumentStatus`, `ChunkOrdinal`, `EmbeddingRef` |
| Aggregates | `RagDocument` (root, chunk là phần con) |
| Domain Services | `CitationBuilder`, `KnowledgeIndexPolicy` |
| Application Services | `RagDocumentCatalogService` |
| Repository Interfaces | `RagDocumentRepository`, `RagDocumentChunkRepository` |
| Infrastructure | JPA repository, vector DB, BM25 index |
| Public APIs | `/api/rag/documents/**`, `/api/rag/chunks/**`, `/api/rag/document-context/**` (nội bộ, service key) |
| Events | `ChunkCatalogUpdated`, `KnowledgeSourceRemoved`, future `KnowledgeGraphBuilt` |
| Data Owner | Backend sở hữu **catalog**. RAG service sở hữu **index** |

Ghi chú: Knowledge Graph (quan hệ thực thể) là khái niệm **khác** Agent Graph (đồ thị điều khiển luồng thực thi của agent). Hai thứ không được dùng chung tên module hay bảng dữ liệu.

### 4.6. Retrieval

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Search, retrieve, rerank, lắp ngữ cảnh và trả citation cho chat, agent, study tool |
| Main Entities | Không có entity lưu trữ. Retrieval là tính toán runtime |
| Value Objects | `Query`, `RetrievalFilter`, `TopK`, `Score`, `RankedChunk`, `CitationCandidate` |
| Aggregates | Không có |
| Domain Services | `HybridRetriever`, `Bm25Retriever`, `VectorRetriever`, `Reranker`, `ContextAssembler`, `RetrievalQualityPolicy` |
| Application Services | `RetrievalService` (`rag/retrievers/service.py`) |
| Repository Interfaces | `VectorStore`, `KeywordIndex`, `ChunkCatalogClient` |
| Infrastructure | `bm25.py`, `hybrid.py`, `reranker.py`, `stores/*` |
| Public APIs | RAG service `/api/v1/retrieval/**`. Backend `/api/study/search` đóng vai proxy có kiểm tra quyền |
| Events | `RetrievalCompleted`, `RetrievalLowConfidence` |
| Data Owner | RAG service |

Ghi chú: backend không cài đặt thuật toán search. Backend chỉ kiểm tra quyền, truyền ngữ cảnh lọc theo workspace và ghi usage.

### 4.7. Conversation

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Chat/study session, lịch sử tin nhắn, nguồn được chọn, ghi chú, flashcard, quiz, studio artifact |
| Main Entities | `ChatSession`, `ChatMessage`, `ChatSessionAttachment`, `StudyNote`, `StudyFlashcard`, `StudyQuizAttempt`, `StudyTool` |
| Value Objects | `MessageRole`, `MessageContent`, `Citation`, `SourceSelection`, `SessionTitle` |
| Aggregates | `ChatSession` (root, gồm message và attachment). `StudyNote`, `StudyFlashcard`, `StudyQuizAttempt` là aggregate riêng. `StudyTool` là catalog tham chiếu |
| Domain Services | `ConversationAccessPolicy`, `SourceSelectionPolicy` |
| Application Services | `StudyService`, `RagStudioService` |
| Repository Interfaces | `ChatSessionRepository`, `ChatMessageRepository`, `ChatSessionAttachmentRepository`, `StudyNoteRepository`, `StudyToolRepository`, `StudyFlashcardRepository`, `StudyQuizAttemptRepository` |
| Infrastructure | JPA repository, SSE streaming adapter, `RagServiceClient` (qua port) |
| Public APIs | `/api/study/**` |
| Events | `ChatSessionCreated`, `MessageSubmitted`, `AssistantMessageGenerated`, `SourcesSelected`, `StudyArtifactGenerated` |
| Data Owner | Backend |

Ghi chú: backend điều phối use case (lưu tin nhắn, gọi RAG, lưu kết quả). Sinh câu trả lời và retrieval nằm ở RAG service.

### 4.8. Agent

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Thực thi agent: lập kế hoạch, chọn tool, agent graph (rewrite, retrieve, grade, generate), MCP tool loop, guardrail |
| Main Entities | Runtime: `AgentRun`, `AgentStep`, `ToolCall`. Backend: future `AgentRun` (bản audit) và future `AgentDefinition` |
| Value Objects | `AgentRunId`, `AgentState`, `AgentPlan`, `ToolCall`, `ToolResult`, `GuardrailDecision` |
| Aggregates | `AgentRun` (root, gồm step và tool call) |
| Domain Services | `AgentPlanner`, `ToolSelector`, `ToolPermissionPolicy`, `GuardrailPolicy` |
| Application Services | RAG service `AgentRunner` (`app/agent/runner.py`). Future backend `AgentConfigurationService` |
| Repository Interfaces | `AgentRunStore` (runtime), future `AgentRunRepository` (backend, audit) |
| Infrastructure | `app/agent/*`, `app/rag/graph/*`, `app/mcp/client.py` (`McpManager`, tiền tố tool `mcp__server__tool`) |
| Public APIs | RAG service `/api/v1/agent/**`. Future backend `/api/agents/**` |
| Events | `AgentRunStarted`, `AgentStepCompleted`, `ToolCallRequested`, `ToolCallCompleted`, `AgentRunFailed` |
| Data Owner | RAG service (runtime). Backend (cấu hình và audit, khi được tạo) |

Ghi chú: agent không được tự bypass permission. Mọi tool call có tác động ra ngoài phải qua `ToolPermissionPolicy` và được audit.

### 4.9. Provider

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Catalog provider/model/giá, endpoint, credential theo platform/user/project và resolve theo thứ tự ưu tiên |
| Main Entities | `ProviderEndpoint`, `ProviderModel`, `ProviderModelPrice`, `UserLlmProvider`, `ProjectLlmCredential` |
| Value Objects | `ProviderType`, `ModelId`, `EncryptedCredential`, `CredentialScope`, `ResolvedProviderConfig` |
| Aggregates | `ProviderCatalog` (endpoint, model, price). `UserLlmProvider` và `ProjectLlmCredential` là aggregate riêng |
| Domain Services | `ProviderCredentialResolver` (project, rồi user, rồi platform), `CredentialEncryptionPolicy`, `ModelPricingPolicy` |
| Application Services | `ProviderCredentialResolver`, `ProviderModelDiscoveryService`, `UserSettingsService` |
| Repository Interfaces | `UserLlmProviderRepository`, `ProjectLlmCredentialRepository`, `ProviderModelPriceRepository` |
| Infrastructure | JPA repository, `CredentialCipher`, `EncryptedStringConverter`. RAG service: `ProviderConfigClient` kèm cache ngắn |
| Public APIs | `/api/providers/catalog`, `/api/users/{userId}/settings/providers/**`, `/api/internal/rag/providers/resolve` |
| Events | `ProviderCredentialConfigured`, `ProviderCredentialDeleted`, `ProviderResolved`, `ProviderResolutionFailed` |
| Data Owner | Backend |

Ghi chú: RAG service **không lưu** key dài hạn, chỉ cache ngắn trong bộ nhớ. Chi tiết abstraction ở `07_PROVIDER_ABSTRACTION.md`.

### 4.10. Job

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Quản lý tác vụ dài: trạng thái, retry, timeout, idempotency. Hiện cho ingest, sau này cho workflow, agent, plugin |
| Main Entities | `RagIngestJob`, future `ApplicationJob`, future `JobAttempt` |
| Value Objects | `JobId`, `JobType`, `RagIngestJobStatus`, `RetryPolicy`, `IdempotencyKey`, `JobResult` |
| Aggregates | `RagIngestJob` (root). Chỉ tổng quát hóa thành `ApplicationJob` khi có từ 2 loại job trở lên |
| Domain Services | `JobStateMachine`, `JobRetryPolicy`, `JobDeduplicationPolicy` |
| Application Services | `RagIngestJobService`, future `JobService` |
| Repository Interfaces | `RagIngestJobRepository` |
| Infrastructure | JPA repository. RAG worker queue là phía thực thi |
| Public APIs | `/api/rag/ingest/**` (nội bộ), future `/api/jobs/**` |
| Events | `JobCreated`, `JobStarted`, `JobRetried`, `JobCompleted`, `JobFailed`, `JobCancelled` |
| Data Owner | Backend sở hữu trạng thái job. Worker chỉ sở hữu runtime thực thi |

Ghi chú: chỉ **một** bên được chuyển trạng thái: backend, thông qua `JobStateMachine`. RAG service gửi yêu cầu chuyển trạng thái qua API, backend kiểm tra hợp lệ. Chi tiết ở `08_JOB_PROCESSING.md`.

### 4.11. Integration

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | MCP server, connector ngoài, tool/resource/prompt exposure, quyền tích hợp. Sau này: Plugin Registry, MCP Registry/Router |
| Main Entities | `McpToken` (dùng chung với Identity), future `Integration`, future `ToolDefinition`, future `McpServerRegistration`, future `PluginManifest` |
| Value Objects | `ToolName`, `ToolScope`, `ConnectorConfig`, `ManifestVersion`, `TransportType` |
| Aggregates | future `Integration` (root, gồm `ToolDefinition`) |
| Domain Services | `ToolScopePolicy`, `IntegrationPermissionPolicy`, `ManifestValidator`, `ConnectorLifecyclePolicy` |
| Application Services | `McpTokenService`, future `IntegrationRegistryService`, future `McpRegistryService` |
| Repository Interfaces | `McpTokenRepository`, future `IntegrationRepository` |
| Infrastructure | `mcp-server` (adapter), `McpTokenAuthenticationFilter`, connector client |
| Public APIs | Giao thức MCP (tools/resources/prompts), `/api/mcp/tokens/**`, future `/api/integrations/**` |
| Events | `IntegrationRegistered`, `IntegrationEnabled`, `IntegrationDisabled`, `ToolInvoked`, `ToolInvocationDenied` |
| Data Owner | Backend sở hữu token, registry và cấu hình. MCP Server không sở hữu dữ liệu nghiệp vụ |

Ghi chú: ranh giới với Identity là `McpToken`. Việc **xác thực** PAT thuộc Identity. Việc **scope cho tool** thuộc Integration. Hai domain chia sẻ entity qua `McpTokenService`, không gọi repository của nhau.

### 4.12. Usage and Audit

| Hạng mục | Thiết kế |
|---|---|
| Business Responsibility | Theo dõi usage, token, cost, latency, audit và liên kết request id xuyên service |
| Main Entities | `UsageEvent`, future `AuditLog` |
| Value Objects | `RequestId`, `UsageActorType`, `TokenCount`, `LatencyMs`, `CostAmount`, `ErrorCode`, `AuditAction` |
| Aggregates | `UsageEvent` và `AuditLog` là bản ghi append-only |
| Domain Services | `CostCalculator`, `AuditPolicy` |
| Application Services | `AnalyticsService`, `RagUsageRecorder`, future `AuditService` |
| Repository Interfaces | `UsageEventRepository`, future `AuditLogRepository` |
| Infrastructure | JPA repository. RAG service: JSON log và metrics. Future: OpenTelemetry |
| Public APIs | Analytics endpoint, `POST` usage nội bộ |
| Events | `UsageRecorded`, `AuditLogged` |
| Data Owner | Backend (usage, audit bền vững). Mỗi service tự sở hữu log và metric vận hành |

---

## 5. Module Boundaries

### 5.1. Backend: Module Ownership

Mục tiêu là chuyển dần từ package theo layer sang package theo bounded context. Không cần chuyển đồng loạt. Mỗi lần chạm vào một tính năng thì chuyển phần liên quan.

```text
com.knowledgehub
├── identity/        domain, application, infrastructure, api
├── workspace/       domain, application, infrastructure, api
├── document/        domain, application, infrastructure, api
├── knowledge/       domain, application, infrastructure, api   (RagDocument, RagDocumentChunk)
├── conversation/    domain, application, infrastructure, api   (Study, ChatSession, Note)
├── provider/        domain, application, infrastructure, api
├── job/             domain, application, infrastructure, api   (RagIngestJob)
├── integration/     domain, application, infrastructure, api   (McpToken scope, registry)
├── usage/           domain, application, infrastructure, api
├── ragbridge/       application, infrastructure, api           (RagServiceClient, endpoint nội bộ cho RAG)
└── shared/          security, error, events, web                (không chứa nghiệp vụ domain)
```

| Backend Module | Sở hữu | Public Interface (module khác được dùng) | Phần còn lại là internal |
|---|---|---|---|
| `identity` | `User`, auth, OTP, JWT, MCP PAT | `PrincipalProvider`, `AuthService`, `McpTokenService` | Entity, repository, filter |
| `workspace` | `Workspace`, `Project`, `WorkspaceMember` | `WorkspaceAccessPolicy`, `WorkspaceQuery` | Entity, repository |
| `document` | `Document`, file storage | `DocumentService`, `DocumentQuery` | Storage adapter, preview |
| `knowledge` | `RagDocument`, `RagDocumentChunk` | `KnowledgeCatalogService` | Entity, repository |
| `conversation` | `ChatSession`, `ChatMessage`, `Study*` | `StudyService`, `RagStudioService` | Entity, repository, SSE adapter |
| `provider` | Catalog, credential, resolver | `ProviderCredentialResolver`, `ProviderCatalogQuery` | Cipher, entity, repository |
| `job` | `RagIngestJob` | `JobService`, `JobStateMachine` | Entity, repository |
| `integration` | Scope tool, registry (tương lai) | `ToolScopePolicy`, `IntegrationRegistryService` | Entity, repository |
| `usage` | `UsageEvent`, `AuditLog` | `UsageRecorder`, `AuditService`, `AnalyticsService` | Entity, repository |
| `ragbridge` | HTTP client sang RAG, endpoint nội bộ cho RAG | `RagGateway` (port) | `RagServiceClient`, `RagServiceApiKeyFilter`, `InternalTokenVerifier` |
| `shared` | Error envelope, correlation id, event bus | Utility dùng chung | Không phụ thuộc domain nào |

### 5.2. RAG Service: Module Ownership

Cấu trúc hiện tại đã gần với capability-based. Chỉ cần làm rõ ranh giới:

| RAG Module (đường dẫn hiện tại) | Sở hữu | Public Interface |
|---|---|---|
| `app/api/v1`, `app/api/v2` | HTTP adapter | Router FastAPI. Không chứa nghiệp vụ |
| `app/rag/ingest_service.py`, `ingest_worker.py`, `ingestion.py`, `loaders.py`, `splitters.py`, `heading_chunker.py`, `doc_parsing.py` | Processing | `IngestService`, worker |
| `app/rag/retrievers` | Retrieval: BM25, hybrid, rerank | `RetrievalService` |
| `app/rag/stores` | Vector và index abstraction | `VectorStore` (base) |
| `app/rag/factories` | LLM, embedding, reranker factory | Factory |
| `app/rag/provider_config.py`, `llm_resolver.py` | Provider runtime client (resolve qua backend) | `ProviderConfigClient` |
| `app/rag/graph`, `app/agent` | Agent runtime | `AgentRunner` |
| `app/mcp` | MCP client bridge cho agent | `McpManager` |
| `app/skills` | Skill catalog (markdown) | `SkillLoader` |
| `app/eval` | Đánh giá retrieval và answer | CLI |
| `app/core` | Security, logging, errors, backend client, ratelimit | Hạ tầng dùng chung, **không** chứa nghiệp vụ |

### 5.3. MCP Server: Module Ownership

Hiện tại `mcp-server/src` phẳng (`api.js`, `config.js`, `connectors.js`, `http.js`, `index.js`, `prompts.js`, `server.js`, `tools.js`). Khi số tool tăng, tách theo module:

```text
mcp-server/src
├── core/         server, config, request context
├── backend/      api-client (gọi backend bằng PAT)
├── tools/        notebook, source, study, rag
├── resources/    notebook://id/sources
├── prompts/      tom-tat-tai-lieu, tao-10-cau-hoi
├── connectors/   adapter cho connector ngoài (tương lai)
└── transport/    stdio, http
```

| MCP Module | Sở hữu | Public Interface |
|---|---|---|
| `core` | Khởi tạo MCP server, validate config | Server factory |
| `backend` | Gọi backend API bằng PAT | `BackendApiClient` |
| `tools` | Định nghĩa tool, validate input (Zod), khai báo scope bắt buộc | Tool registry |
| `resources` | MCP resources | Resource registry |
| `prompts` | MCP prompts | Prompt registry |
| `connectors` | Connector ngoài, mỗi connector khai báo quyền | `Connector` interface |
| `transport` | stdio, HTTP stateless | Startup |

---

## 6. Module Boundary Diagrams

### 6.1. Service-level Boundary

```mermaid
flowchart TB
    subgraph CLIENT["Clients"]
        FE["Frontend React"]
        EXT["External MCP Client"]
    end

    subgraph MCP["MCP Server - Node.js"]
        MCP_CORE["Core and Transport"]
        MCP_TOOLS["Tools, Resources, Prompts"]
        MCP_API["Backend API Client"]
    end

    subgraph BE["Spring Boot Backend"]
        BE_API["API Controllers"]
        BE_ID["Identity"]
        BE_WS["Workspace"]
        BE_DOC["Document"]
        BE_KNOW["Knowledge Catalog"]
        BE_CONV["Conversation"]
        BE_PROV["Provider"]
        BE_JOB["Job"]
        BE_INT["Integration"]
        BE_USAGE["Usage and Audit"]
        BE_BRIDGE["RAG Bridge"]
        DB[("PostgreSQL")]
        FS[("Document Storage")]
    end

    subgraph RAG["Python RAG Service"]
        RAG_API["FastAPI Routers"]
        RAG_PROC["Processing"]
        RAG_RET["Retrieval and Rerank"]
        RAG_AGENT["Agent Runtime"]
        RAG_PROV["Provider Runtime Client"]
        RAG_MCP["MCP Client Bridge"]
        IDX[("BM25, Vector Store, Cache")]
    end

    FE -->|"JWT"| BE_API
    EXT -->|"MCP protocol"| MCP_CORE
    MCP_CORE --> MCP_TOOLS
    MCP_TOOLS --> MCP_API
    MCP_API -->|"Bearer rhmcp PAT"| BE_API

    BE_API --> BE_ID
    BE_API --> BE_WS
    BE_API --> BE_DOC
    BE_API --> BE_CONV
    BE_API --> BE_PROV
    BE_API --> BE_JOB
    BE_API --> BE_INT

    BE_DOC --> BE_BRIDGE
    BE_JOB --> BE_BRIDGE
    BE_CONV --> BE_BRIDGE
    BE_BRIDGE -->|"X-API-Key"| RAG_API

    BE_ID --> DB
    BE_WS --> DB
    BE_DOC --> DB
    BE_DOC --> FS
    BE_KNOW --> DB
    BE_CONV --> DB
    BE_PROV --> DB
    BE_JOB --> DB
    BE_INT --> DB
    BE_USAGE --> DB

    RAG_API --> RAG_PROC
    RAG_API --> RAG_RET
    RAG_API --> RAG_AGENT
    RAG_PROC --> IDX
    RAG_RET --> IDX
    RAG_AGENT --> RAG_RET
    RAG_AGENT --> RAG_MCP
    RAG_RET --> RAG_PROV
    RAG_AGENT --> RAG_PROV
    RAG_PROV -->|"internal token"| BE_PROV
    RAG_PROC -->|"service key"| BE_KNOW
    RAG_PROC -->|"service key"| BE_JOB
```

### 6.2. Backend Module Dependency Diagram (mục tiêu)

Mũi tên `A --> B` nghĩa là A **được phép** phụ thuộc B (gọi qua public interface của B).

```mermaid
flowchart TD
    API["api - Controllers"]
    CONV["conversation"]
    DOC["document"]
    KNOW["knowledge"]
    JOB["job"]
    INT["integration"]
    PROV["provider"]
    WS["workspace"]
    ID["identity"]
    USAGE["usage"]
    BRIDGE["ragbridge"]
    SHARED["shared"]

    API --> CONV
    API --> DOC
    API --> KNOW
    API --> JOB
    API --> INT
    API --> PROV
    API --> WS
    API --> ID

    CONV --> WS
    CONV --> KNOW
    CONV --> PROV
    CONV --> USAGE
    CONV --> BRIDGE

    DOC --> WS
    DOC --> BRIDGE

    KNOW --> WS

    JOB --> BRIDGE

    DOCFLOW["document-processing application orchestrator"]
    API --> DOCFLOW
    DOCFLOW --> DOC
    DOCFLOW --> KNOW
    DOCFLOW --> JOB
    DOCFLOW --> BRIDGE

    INT --> ID
    INT --> WS

    PROV --> WS
    PROV --> ID

    WS --> ID

    BRIDGE --> USAGE

    ID --> SHARED
    WS --> SHARED
    DOC --> SHARED
    KNOW --> SHARED
    CONV --> SHARED
    PROV --> SHARED
    JOB --> SHARED
    INT --> SHARED
    USAGE --> SHARED
    BRIDGE --> SHARED
```

Quy tắc đọc sơ đồ:

- `identity` và `shared` nằm ở đáy, không phụ thuộc domain nào khác (ngoài `shared`).
- `document`, `knowledge` và `job` không phụ thuộc trực tiếp lẫn nhau. `document-processing application orchestrator` điều phối use case và gọi public ports của các module; domain modules không gọi ngược orchestrator.
- `ragbridge` là cổng duy nhất để backend nói chuyện với RAG service (cả chiều đi lẫn chiều endpoint nội bộ).
- Enforce dependency direction bằng ArchUnit/module tests; không chỉ dựa vào sơ đồ tài liệu.

### 6.3. Layer Dependency trong mỗi module

```mermaid
flowchart LR
    A["api - Controller, DTO"] --> B["application - Use case, Transaction"]
    B --> C["domain - Entity, Policy, Repository port"]
    D["infrastructure - JPA, HTTP client, Storage"] --> C
    B --> P["Infrastructure port"]
    D -.implements.-> P
```

### 6.4. RAG Service Module Dependency

```mermaid
flowchart TD
    R_API["api v1, v2"]
    R_ING["ingest_service, worker"]
    R_RET["retrievers"]
    R_AGENT["agent, graph"]
    R_MCP["MCP client adapter (optional)"]
    R_TOOL["ToolSource port (owned by Core agent boundary)"]
    R_PROV["provider_config, llm_resolver"]
    R_STORE["stores"]
    R_FACT["factories"]
    R_CORE["core"]

    R_API --> R_ING
    R_API --> R_RET
    R_API --> R_AGENT
    R_ING --> R_STORE
    R_ING --> R_FACT
    R_RET --> R_STORE
    R_RET --> R_FACT
    R_AGENT --> R_RET
    R_AGENT --> R_TOOL
    R_MCP -.->|"implements"| R_TOOL
    R_AGENT --> R_PROV
    R_FACT --> R_PROV
    R_ING --> R_CORE
    R_RET --> R_CORE
    R_AGENT --> R_CORE
    R_PROV --> R_CORE
```

---

## 7. Dependency Rules

### 7.1. Quy tắc chung

1. **Controller / API adapter** chỉ được:
   - Validate input ở mức transport.
   - Map request DTO sang command hoặc query.
   - Gọi application service.
   - Map kết quả sang response.
2. **Controller / API adapter** không được chứa:
   - Business rule, state transition, permission phức tạp.
   - Provider precedence logic.
   - Chunking, retrieval, agent execution.
   - Truy cập trực tiếp repository cho use case nghiệp vụ.
3. **Infrastructure** không được quyết định nghiệp vụ. Chỉ thực thi port do domain/application định nghĩa.
4. **Domain layer** không phụ thuộc web framework, ORM annotation đặc thù hay SDK ngoài (với phần business rule thuần). Trong giai đoạn đầu, chấp nhận entity JPA nằm cùng domain nhưng policy và state machine phải là lớp thuần.
5. **Application service** điều phối use case, transaction, domain service và port.
6. **Cross-domain**:
   - Đọc: qua public interface (query service) của module khác.
   - Ghi: qua application service của module sở hữu hoặc domain event. Không gọi repository của module khác.
7. **Cross-service**: chỉ qua API có contract. Không dùng chung database hay chung file index.

### 7.2. Allowed Dependencies

#### Backend (trong một module)

| Từ | Được phụ thuộc |
|---|---|
| `api` | `application`, DTO và mapper của chính module |
| `application` | `domain`, port, public interface của module khác, event publisher |
| `domain` | `shared` (kiểu cơ bản) |
| `infrastructure` | `domain` (cài đặt port), framework và SDK |
| `shared` | Không phụ thuộc module domain nào |

#### RAG Service

| Từ | Được phụ thuộc |
|---|---|
| `api` | `ingest_service`, `retrievers`, `agent` |
| `ingest_service` | `stores`, `factories`, `loaders`, `splitters`, backend client port |
| `retrievers` | `stores`, `factories` |
| `agent` | `retrievers`, `mcp`, `provider_config` |
| `core` | Không phụ thuộc module nghiệp vụ |
| `stores`, `factories` | SDK ngoài (Qdrant, FAISS, provider SDK) |

#### MCP Server

| Từ | Được phụ thuộc |
|---|---|
| `tools`, `resources` | `backend` (API client), Zod schema |
| `prompts` | Template tĩnh hoặc động |
| `connectors` | API ngoài thông qua adapter, quyền khai báo rõ |
| `core`, `transport` | Config, MCP SDK |

### 7.3. Forbidden Dependencies

| Bị cấm | Lý do |
|---|---|
| Frontend gọi trực tiếp RAG service | Bỏ qua identity, workspace, permission của backend |
| Frontend gọi MCP Server để ghi dữ liệu đặc quyền | Bỏ qua mô hình bảo mật backend |
| RAG service ghi trực tiếp PostgreSQL của backend | Phá vỡ data ownership và transaction boundary |
| MCP Server ghi trực tiếp DB hoặc vector store | MCP chỉ là adapter |
| Backend cài đặt chunking, embedding, retrieval | Sai trách nhiệm service |
| RAG service lưu credential provider dài hạn | Backend là nguồn credential duy nhất |
| Controller gọi repository cho use case nghiệp vụ | Bỏ qua application và domain rule |
| Module A gọi repository của module B | Phá vỡ encapsulation. Phải qua public interface |
| Infrastructure adapter quyết định permission | Permission thuộc domain/application policy |
| Plugin hoặc MCP tool truy cập filesystem, network không khai báo quyền | Rủi ro bảo mật |
| Nhiều service cùng đổi trạng thái một job | Race condition và trạng thái không nhất quán |
| Vòng phụ thuộc giữa các module backend | Không thể kiểm thử và tách module độc lập |

### 7.4. Cách kiểm soát tự động (khuyến nghị)

- Backend: dùng **ArchUnit** để kiểm tra
  - `..api..` không phụ thuộc `..infrastructure..`.
  - `..domain..` không phụ thuộc `org.springframework.web..`.
  - Module A không phụ thuộc `..B.infrastructure..` và `..B.domain.repository..`.
- RAG service: dùng **import-linter** (hoặc ruff rule) cho các contract giữa `api`, `rag`, `core`.
- MCP Server: dùng ESLint rule `no-restricted-imports` để `tools` không import trực tiếp HTTP client ngoài `backend/`.

---

## 8. Cross-Service Responsibilities

Các trách nhiệm dưới đây đã đối chiếu với hiện trạng trong `PHASE_0_PLATFORM_AUDIT.md` và source. **Không có trách nhiệm nào bị chuyển service** ở đợt này, vì ranh giới hiện tại đã đúng. Điểm cần làm là làm rõ tên module và siết rule.

### 8.1. Spring Boot Backend

**Chịu trách nhiệm:**

- Identity, authentication, role và permission model (sẽ mở rộng).
- Workspace, project, membership.
- Metadata tài liệu và vòng đời file.
- Catalog RAG: `RagDocument`, `RagDocumentChunk` metadata.
- Conversation: session, message, note, study artifact.
- Provider catalog, credential mã hóa, resolve theo thứ tự project, user, platform.
- Trạng thái job ở mức ứng dụng.
- MCP token và (tương lai) integration registry.
- Usage, cost, audit bền vững.
- **Kiểm tra quyền trước khi gọi RAG service.**
- API contract cho frontend và mcp-server.

**Không chịu trách nhiệm:** parsing, chunking, embedding, indexing, retrieval, reranking, agent graph, multimodal runtime, thực thi tool MCP bên ngoài.

### 8.2. Python RAG Service

**Chịu trách nhiệm:**

- Parsing, normalize, chunking, embedding.
- BM25 và vector indexing.
- Hybrid retrieval, reranking, context assembly, citation candidate.
- Sinh câu trả lời bằng LLM, studio generation.
- Agent graph và MCP client bridge dùng cho agent.
- Multimodal processing (tương lai).
- Evaluation retrieval và answer.

**Không chịu trách nhiệm:** nguồn danh tính, membership, lưu credential, lưu hội thoại dài hạn, sở hữu metadata tài liệu, nguồn sự thật của job, phát hành MCP token.

### 8.3. MCP Server

**Chịu trách nhiệm:**

- Expose tools, resources, prompts cho MCP client ngoài.
- Validate hình dạng input của tool.
- Chuyển tiếp request tới backend bằng MCP PAT.
- Trả kết quả đúng định dạng MCP.
- Làm connector facade (tương lai).

**Không chịu trách nhiệm:** phân quyền nghiệp vụ, chuyển trạng thái domain, resolve credential provider, xử lý tài liệu, ghi trực tiếp DB hoặc vector store, là nguồn sự thật của permission.

### 8.4. Điểm cần lưu ý từ kiểm tra hiện trạng

| Phát hiện | Hệ quả cho thiết kế |
|---|---|
| Agent graph nằm trọn trong `rag-service/app/agent` | Giữ ở RAG service. Backend chỉ lưu config và audit khi cần |
| `rag-service/app/mcp` là MCP **client** còn `mcp-server` là MCP **server** | Hai thành phần khác chiều, không gộp. Tương lai cần MCP Registry ở backend quản lý cả hai |
| `McpTokenAuthenticationFilter.allowedScopes` chứa luật scope | Chuyển luật sang `ToolScopePolicy` (module `integration`), filter chỉ gọi policy |
| `RagServiceApiKeyFilter` bỏ qua xác thực khi key rỗng | Phải fail-closed ở môi trường không phải dev (xem `09_SECURITY_AND_PERMISSION.md`) |
| `UsageEvent` do RAG báo ngược về backend qua `RagUsageRecorder` | Giữ. Backend là nơi ghi duy nhất |

---

## 9. Data Ownership

### 9.1. Entity Ownership Matrix

| Dữ liệu | Source of Truth | Read Model | Write Operations | Cross-domain Access | Đồng bộ |
|---|---|---|---|---|---|
| `User` | Backend PostgreSQL | Principal, `UserResponse` | `identity` | Các module đọc principal | Giao dịch đồng bộ |
| `McpToken` | Backend PostgreSQL | Danh sách token (không lộ secret) | `identity`, `integration` | MCP Server gửi token, backend xác thực từng request | Giao dịch đồng bộ |
| `Workspace`, `WorkspaceMember` | Backend PostgreSQL | `WorkspaceResponse` | `workspace` | Mọi module kiểm tra quyền qua `WorkspaceAccessPolicy` | Giao dịch đồng bộ |
| `Project` | Backend PostgreSQL | `ProjectResponse` | `workspace` | `document`, `conversation`, `provider` | Giao dịch đồng bộ |
| `Document` | Backend PostgreSQL và storage | `DocumentResponse` | `document` | RAG đọc nội dung qua handoff có kiểm soát | Gọi API sang RAG sau khi lưu |
| `RagDocument` | Backend PostgreSQL | `RagDocumentResponse` | `knowledge` (RAG yêu cầu qua API) | `conversation` dùng cho citation | RAG báo trạng thái |
| `RagDocumentChunk` (metadata) | Backend PostgreSQL | `RagChunkResponse` | `knowledge` (RAG upsert qua API) | `conversation` | RAG báo sau khi xử lý |
| Vector embedding | Vector store của RAG | Kết quả retrieval | **Chỉ RAG service** | Backend nhận citation | Dựng lại từ catalog và file gốc |
| BM25 index, embedding cache | RAG service data | Kết quả retrieval | **Chỉ RAG service** | Backend không truy cập | Reindex được |
| `RagIngestJob` | Backend PostgreSQL | `RagIngestJobResponse` | `job`. RAG yêu cầu chuyển trạng thái qua API | `document` | State machine ở backend |
| `ChatSession`, `ChatMessage` | Backend PostgreSQL | `ChatSessionResponse` | `conversation` | RAG chỉ nhận ngữ cảnh | Lưu đồng bộ quanh lời gọi RAG |
| `StudyNote`, `StudyFlashcard`, `StudyQuizAttempt` | Backend PostgreSQL | DTO Study | `conversation` | MCP tool qua backend | Giao dịch đồng bộ |
| `StudyTool` | Backend PostgreSQL | `GET /api/study/tools` | Seeder, admin | RAG Studio đọc id và cấu hình | Đọc có kiểm soát |
| Provider catalog, model, price | Backend PostgreSQL | `ProviderCatalogResponse` | `provider` | RAG chọn theo cấu hình | API nội bộ đồng bộ |
| Provider credential | Backend PostgreSQL (mã hóa) | `ResolvedProviderResponse` | `provider` | RAG nhận key tạm thời, không lưu | Resolve theo từng yêu cầu, cache ngắn |
| `UsageEvent` | Backend PostgreSQL | `UsageEventResponse`, analytics | `usage` (RAG báo qua API) | Dashboard | Append-only |
| Agent runtime state | RAG service (bộ nhớ) | Trạng thái chạy | RAG service | Backend đọc audit khi có | Ghi audit về backend (giai đoạn sau) |
| Plugin, integration registry | Backend PostgreSQL (tương lai) | Registry DTO | `integration` | MCP, RAG, Frontend | API registry và event |
| Log và metric vận hành | Từng service | Dashboard | Từng service | Liên kết bằng `X-Request-ID` | Không đồng bộ dữ liệu |

### 9.2. Quy tắc ghi dữ liệu

1. Chỉ backend ghi vào bảng nghiệp vụ PostgreSQL.
2. RAG service chỉ **đề nghị** cập nhật catalog, chunk, job qua API backend có xác thực.
3. MCP Server chỉ ghi qua API backend và trong phạm vi scope của PAT.
4. Credential provider không bao giờ do RAG hoặc MCP ghi.
5. Vector và BM25 index chỉ do RAG service ghi.
6. Frontend không ghi trực tiếp vào RAG hay storage.
7. Plugin tương lai phải ghi qua application service của backend, trừ khi chạy trong sandbox có data owner riêng được ghi lại bằng ADR.
8. Mọi API cập nhật từ RAG về backend phải **idempotent** (dùng `documentId`, `chunkHash` hoặc `idempotencyKey`) để retry không tạo bản ghi trùng.

### 9.3. Dữ liệu dẫn xuất và khả năng dựng lại

Vector index và BM25 là **dữ liệu dẫn xuất**. Có thể xóa và dựng lại từ:

- File gốc trong backend storage.
- Chunk catalog trong PostgreSQL.

Vì vậy mất index không làm mất dữ liệu nghiệp vụ. Cần có thao tác reindex theo workspace (xem `08_JOB_PROCESSING.md`).

---

## 10. Cross-Service Interaction

### 10.1. Upload và Ingest

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant BE as Backend
    participant DB as PostgreSQL
    participant FS as Document Storage
    participant RAG as RAG Service
    participant IDX as Vector and BM25 Index

    FE->>BE: POST /api/documents/upload
    BE->>BE: Check workspace permission
    BE->>FS: Store file
    BE->>DB: Create Document and RagIngestJob
    BE->>RAG: POST /api/v1/documents with X-API-Key
    RAG->>BE: Get document context
    RAG->>RAG: Parse, chunk, embed
    RAG->>IDX: Upsert embeddings and index
    RAG->>BE: Upsert chunks and update job status
    BE->>DB: Update RagDocument and RagIngestJob
    BE-->>FE: Upload accepted
```

### 10.2. Chat với Retrieval

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant BE as Backend
    participant DB as PostgreSQL
    participant RAG as RAG Service
    participant IDX as Vector and BM25 Index
    participant LLM as LLM Provider

    FE->>BE: POST /api/study/sessions/SESSION_ID/messages
    BE->>BE: Check session, workspace, source permission
    BE->>DB: Save user message
    BE->>RAG: Request answer with workspace filter
    RAG->>BE: Resolve provider config
    BE-->>RAG: Resolved provider config
    RAG->>IDX: Hybrid search and rerank
    RAG->>LLM: Generate answer with context
    RAG-->>BE: Answer, citations, usage
    BE->>DB: Save assistant message and usage
    BE-->>FE: Stream answer with citations
```

### 10.3. MCP Tool Call từ client ngoài

```mermaid
sequenceDiagram
    participant C as MCP Client
    participant M as MCP Server
    participant BE as Backend
    participant DB as PostgreSQL
    participant RAG as RAG Service

    C->>M: Call tool
    M->>M: Validate tool input
    M->>BE: Call API with Bearer rhmcp token
    BE->>BE: Validate token and scope
    BE->>DB: Read or write allowed data
    opt Tool needs RAG
        BE->>RAG: Call RAG with X-API-Key
        RAG-->>BE: Result
    end
    BE-->>M: API response
    M-->>C: Tool result
```

### 10.4. Agent gọi tool MCP ngoài (hướng ra)

```mermaid
sequenceDiagram
    participant BE as Backend
    participant RAG as RAG Agent
    participant POL as Tool Permission Policy
    participant EXT as External MCP Server

    BE->>RAG: Run agent with user principal and allowed tools
    RAG->>POL: Check tool permission
    POL-->>RAG: Allow or deny
    RAG->>EXT: Call allowed tool
    EXT-->>RAG: Tool result
    RAG->>BE: Report audit and usage
    RAG-->>BE: Final answer
```

Ghi chú: ở thời điểm hiện tại `McpSettings.enabled=false` mặc định. Danh sách tool được phép phải do backend truyền xuống, RAG service không tự quyết định quyền.

---

## 11. Domain Events

### 11.1. Event Catalog

| Event | Producer | Consumer | Mục đích |
|---|---|---|---|
| `UserRegistered` | Identity | Usage and Audit | Theo dõi vòng đời user |
| `McpTokenCreated` | Identity, Integration | Usage and Audit | Sự kiện bảo mật |
| `McpTokenRevoked` | Identity, Integration | Usage and Audit | Sự kiện bảo mật |
| `WorkspaceCreated` | Workspace | Usage and Audit | Khởi tạo tài nguyên mặc định |
| `ProjectCreated` | Workspace | Conversation | Tạo session mặc định (nếu cần) |
| `DocumentUploaded` | Document | Job | Tạo ingest job |
| `DocumentDeleted` | Document | Knowledge, Processing | Xóa catalog và index |
| `IngestJobCreated` | Job | RAG Bridge | Gửi yêu cầu xử lý sang RAG |
| `IngestJobStarted` | Processing | Job | Cập nhật trạng thái |
| `DocumentChunked` | Processing | Knowledge | Upsert chunk catalog |
| `DocumentEmbedded` | Processing | Knowledge | Đánh dấu index sẵn sàng |
| `IngestJobCompleted` | Processing | Job, Document, Usage | Tài liệu có thể tìm kiếm |
| `IngestJobFailed` | Processing | Job, Document, Audit | Ghi lỗi và quyết định retry |
| `RetrievalCompleted` | Retrieval | Usage | Metric tìm kiếm |
| `RetrievalLowConfidence` | Retrieval | Agent | Kích hoạt retry hoặc fallback |
| `MessageSubmitted` | Conversation | Retrieval, Agent | Bắt đầu luồng trả lời |
| `AssistantMessageGenerated` | Conversation | Usage | Ghi chi phí và token |
| `ProviderCredentialConfigured` | Provider | Audit | Thay đổi cấu hình nhạy cảm |
| `ProviderResolved` | Provider | Usage | Theo dõi dùng provider (không lộ secret) |
| `AgentRunStarted` | Agent | Audit, Usage | Theo dõi thực thi |
| `ToolCallRequested` | Agent, MCP | Integration, Audit | Kiểm tra quyền và truy vết |
| `ToolCallCompleted` | Agent, MCP | Usage, Audit | Thống kê tool |
| `IntegrationEnabled` | Integration | Audit | Vòng đời tích hợp |
| `UsageRecorded` | Usage | Analytics | Dashboard chi phí và latency |

### 11.2. Hình thức triển khai

**Phase 0 và 1:**

- Event nội bộ backend: dùng Spring `ApplicationEventPublisher` trong application service (đồng bộ, cùng transaction khi cần, hoặc `@TransactionalEventListener` sau commit).
- Event giữa backend và RAG: dùng **API callback** có xác thực (đã tồn tại), không đưa message broker vào.
- Event usage và audit quan trọng: ghi vào PostgreSQL của backend.

**Phase 2 trở đi:**

- Áp dụng **transactional outbox** cho event cross-service.
- Thêm message broker chỉ khi có yêu cầu thông lượng hoặc độ tin cậy mà API callback không đáp ứng.
- Có version cho schema event.

---

## 12. Reuse / Refactor / Extend / Create Decisions

### 12.1. Reuse (giữ nguyên)

| Hạng mục | Lý do |
|---|---|
| Backend là nguồn sự thật cho catalog, job, conversation | Ranh giới đúng và đã được ghi ở `BackendSettings` của RAG service |
| RAG service là pipeline engine, không có DB quan hệ | Đúng trách nhiệm |
| Provider resolve project, rồi user, rồi platform | Đã có và đúng nghiệp vụ |
| MCP token scope (`read`, `chat`, `study`, `sources:write`) | Nền tảng tốt cho permission tool |
| Logging JSON, `request_id`, redaction, error envelope của RAG service | Trưởng thành hơn backend |
| Retrievers (BM25, hybrid, reranker) và `stores` abstraction | Đã tách theo interface |
| Healthcheck và `depends_on` trong Docker Compose | Đúng pattern |

### 12.2. Refactor

| Hạng mục | Nội dung | Mức ưu tiên |
|---|---|---|
| Package backend theo layer | Chuyển dần sang package theo bounded context (mục 5.1) | P1, làm dần theo tính năng |
| Luật scope MCP trong filter | Tách thành `ToolScopePolicy` trong `integration` | P1 |
| `RagWorkspaceAccess` | Chuyển thành `WorkspaceAccessPolicy` của `workspace` | P1 |
| `RagController`, `RagCatalogController`, `RagIngestJobController` | Đưa vào `ragbridge` và `knowledge` và `job`, giữ controller mỏng | P1 |
| Error handling backend | Dùng chung error envelope và `ErrorCode` | P0 |
| Correlation id backend | Thêm `X-Request-ID`, MDC | P1 |
| Auth filter trả JSON thủ công | Dùng `AuthenticationEntryPoint`, `AccessDeniedHandler` | P0 |
| Fail-closed cho `/api/rag/**` và `/api/internal/**` | Từ chối khi key rỗng ngoài dev | P0 |
| `mcp-server/src` phẳng | Tách module theo mục 5.3 khi thêm tool mới | P2 |
| `DocumentRagController` đang bị comment | Xóa hẳn hoặc khôi phục có chủ đích | P2 |

### 12.3. Extend

| Hạng mục | Nội dung |
|---|---|
| Job | Thêm `JobStateMachine`, attempt, idempotency key. Chưa tổng quát hóa vội |
| Knowledge | Thêm collection, index version, kiểm tra nhất quán catalog và index |
| Retrieval | Thêm chẩn đoán chất lượng, tích hợp evaluation |
| Agent | Thêm lưu `AgentRun` để audit, cấu hình agent |
| Integration | Thêm registry cho MCP server và connector |
| Usage and Audit | Thêm `AuditLog` append-only |
| Provider | Củng cố mã hóa, rotation, fallback policy |

### 12.4. Create

| Hạng mục | Khi nào | Ghi chú |
|---|---|---|
| Permission Manager (module `integration` hoặc `shared.security`) | Phase 1 | Hợp nhất JWT role, MCP scope, permission của tool |
| Audit Log | Phase 1 | Bắt buộc cho hành động nhạy cảm |
| MCP Registry và Router | Phase 1 | Phục vụ Multi-MCP |
| Plugin Registry và Manifest | Sau khi có Permission Manager | Chỉ chốt contract ở Phase 0 |
| Workflow Engine, Task Scheduler | Phase 2 đến 3 | Chưa tạo ở P0 |
| Knowledge Graph | Phase 3 | Tách khỏi Agent Graph |
| Evaluation Engine | Mở rộng từ `app/eval` | Chưa cần module backend riêng |

---

## 13. Risks and Trade-offs

### 13.1. Risks

| Rủi ro | Tác động | Giảm thiểu |
|---|---|---|
| Ranh giới chỉ nằm trên tài liệu, không nằm trong code | Logic tiếp tục lẫn vào controller | ArchUnit và import-linter chạy trong CI |
| Backend và RAG cùng đổi trạng thái job | Trạng thái sai, chunk trùng, index cũ | Chỉ backend sở hữu state machine. API cập nhật idempotent |
| Catalog và index lệch nhau | Citation sai hoặc không tìm thấy nguồn | Index version, job reindex, kiểm tra nhất quán định kỳ |
| Credential lộ qua log hoặc lưu lâu dài ở RAG | Sự cố bảo mật | Redaction, chỉ cache bộ nhớ ngắn, không ghi đĩa |
| MCP tool bypass permission | Truy cập hoặc ghi dữ liệu trái phép | Backend kiểm tra PAT và scope từng request. MCP không phải nguồn sự thật |
| Tạo quá nhiều domain quá sớm | Over-engineering | Chỉ tạo module khi có tính năng dùng. Domain tương lai chỉ giữ chỗ |
| Plugin chạy không sandbox | Truy cập tùy ý filesystem, network | Bắt buộc permission model, validate manifest, cô lập tiến trình |
| Tổng quát hóa Job quá sớm | Phức tạp không cần thiết | Giữ `RagIngestJob`, chỉ tổng quát khi có ít nhất 2 loại job |
| Event-driven quá sớm | Vận hành phức tạp | Dùng API callback và event trong tiến trình trước, outbox sau |
| Refactor package lớn gây regression | Chậm tiến độ | Chuyển từng module, mỗi lần kèm test, không đổi API public |
| RAG service trở thành nguồn sự thật ngầm | Mất dữ liệu | Coi index là dữ liệu dẫn xuất, luôn dựng lại được |

### 13.2. Trade-offs

| Quyết định | Lợi ích | Chi phí |
|---|---|---|
| Backend sở hữu metadata, RAG sở hữu index | Ownership rõ | Cần cơ chế đồng bộ và reindex |
| MCP Server mỏng | Đơn giản, an toàn | MCP ít tự chủ, mọi quyền phụ thuộc backend |
| Resolve provider qua backend | Tập trung bảo mật | Thêm một lần gọi mạng (giảm bằng cache ngắn) |
| Package theo domain | Dễ bảo trì, dễ tách service | Chi phí refactor |
| Hoãn Plugin Registry | Tránh phức tạp sớm | Một số tính năng tích hợp phải chờ |
| API callback thay cho message broker | Đơn giản ở Phase 0 và 1 | Kém bền hơn eventing bất đồng bộ |
| Giữ một DB cho toàn backend | Giao dịch đơn giản | Các domain chưa tách schema, cần kỷ luật qua module |
| Tách Knowledge khỏi Document | Rõ vai trò catalog RAG | Thêm một module, cần map giữa hai domain |

---

## 14. Acceptance Criteria

Một thay đổi tuân thủ thiết kế này khi:

1. Mỗi use case nghiệp vụ mới thuộc một domain có tên rõ ràng.
2. Mỗi entity lưu trữ có đúng một source of truth.
3. Controller chỉ validate transport và map DTO, không chứa business rule.
4. Infrastructure không chứa quyết định nghiệp vụ.
5. Ghi dữ liệu giữa các service luôn đi qua API có xác thực.
6. RAG service không ghi trực tiếp vào database của backend.
7. MCP Server không sở hữu dữ liệu nghiệp vụ.
8. Credential provider chỉ lưu ở backend và resolve qua backend.
9. Chuyển trạng thái job tường minh, có state machine và có thể audit.
10. Plugin, tool hay integration mới khai báo quyền cần thiết trước khi dùng.
11. Sơ đồ Mermaid và bảng ownership được cập nhật khi thêm domain hoặc module.
12. Ngoại lệ so với dependency rule được ghi thành ADR trong `docs/architecture/decisions/`.
13. Không có vòng phụ thuộc giữa các module backend (kiểm tra bằng ArchUnit).

---

## 15. Open Questions

1. `Project` nên ở lại `workspace` hay tách thành domain Notebook riêng? (Hiện mỗi project tương ứng một workspace.)
2. `RagDocument` giữ ở `knowledge` hay gộp vào `document`?
3. Khi nào tổng quát hóa `RagIngestJob` thành `ApplicationJob`?
4. Ai sở hữu `AgentRun` bền vững: chỉ backend, hay chia audit ở backend và runtime ở RAG?
5. Schema tối thiểu của Plugin Manifest ở Phase 1 là gì?
6. Knowledge Graph dùng bảng PostgreSQL trước hay graph store riêng?
7. Ghi usage và cost đồng bộ trong request hay bất đồng bộ qua outbox?
8. Mô hình permission hợp nhất cho JWT role, MCP scope, plugin permission và tool permission trông như thế nào? (Chi tiết ở `09_SECURITY_AND_PERMISSION.md`.)
9. Có cần tách schema PostgreSQL theo module từ sớm không, hay chỉ tách bằng quy ước package?
