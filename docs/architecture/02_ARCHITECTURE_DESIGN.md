# 02 — ARCHITECTURE DESIGN (P0.2 — companion document)

> **Document:** 02 · **Task:** P0.2 (tài liệu chi tiết đi kèm `01_SYSTEM_OVERVIEW.md`, không phải task P0 độc lập).
> **Status:** Observed + Proposed. Các sơ đồ mục tiêu không khẳng định toàn bộ adapter đã được triển khai.

**Ngày:** 28/12/2026 · **Dựa trên:** `00_CODEBASE_AUDIT.md`, `01_SYSTEM_OVERVIEW.md`
**Mục đích:** thiết kế kiến trúc chi tiết (container, giao tiếp, boundary, deployment),
giữ nguyên các thành phần đang hoạt động, chỉ bổ sung/sửa có kiểm soát.

> Ký hiệu quyết định: `REUSE` / `REFACTOR` / `EXTEND` / `CREATE` / `REMOVE`.
> Mọi đề xuất gắn với file/class hiện có (bằng chứng từ P0.1).

---

## 1. Purpose & Scope

- **Purpose:** chốt kiến trúc triển khai được cho RAG_HUB (không phải thiết kế lý thuyết).
- **Scope:** container, communication, extension boundary, deployment, failure modes.
- **Non-goals:** code cụ thể, schema DB chi tiết, API schema chi tiết (xem `04`, `05`).

## 2. Architectural Principles (≤7)

1. **Core First** — Core chạy độc lập khi MCP/Plugin bị tắt.
2. **Catalog-of-record ở Backend** — Postgres là nguồn sự thật của catalog; RAG chỉ
   giữ trạng thái suy dẫn (index/vector/cache).
3. **Sync HTTP mặc định, SSE cho stream** — không thêm messaging khi chưa cần.
4. **Explicit contracts** — envelope thống nhất, typed DTO, request_id xuyên service.
5. **Workspace isolation mặc định** — mọi request RAG mang principal + workspace.
6. **Fail-soft extension** — MCP/Plugin lỗi → Core vẫn phản hồi.
7. **Observable by default** — log JSON + request_id; metric cho luồng chính.

---

## 3. Container Architecture (chi tiết)

### 3.1. Component Diagram — Backend

```mermaid
flowchart TB
  subgraph BE["Spring Boot Backend"]
    F1["JwtAuthenticationFilter"] --> SC["SecurityConfig chain"]
    F2["McpTokenAuthenticationFilter"] --> SC
    F3["RagServiceApiKeyFilter"] --> SC
    SC --> C1["AuthController / UserController"]
    SC --> C2["academyhub/Academy*Controller"]
    SC --> C3["StudyController"]
    SC --> C4["ProviderCatalogController / UserSettingsController"]
    SC --> C5["McpTokenController / SkillController"]
    SC --> C6["RagIngestJobController / RagCatalogController / RagStudioController"]
    SC --> C7["InternalProviderController"]
    SC --> C8["HealthController (common)"]
    C1 & C2 & C3 & C4 & C5 & C6 & C7 --> S["service.impl.*"]
    S --> R["repository/* (JPA)"]
    S --> RC["rag/RagServiceClient"]
    S --> M["mapper/*"]
    RC -->|"HTTP /api/v1,/v2 X-API-Key"| EXT["RAG Service"]
  end
```

**Container — Backend (Spring Boot :8080)**

| Mục                  | Nội dung                                                                                                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Responsibility**   | Auth (JWT), user, workspace/project, documents catalog, study sessions/messages, Studio tools, notes, provider catalog/user settings, MCP token, skills proxy, RAG catalog nội bộ, analytics                             |
| **Input**            | HTTP `/api/**` (FE/MCP), HTTP `/api/rag/**`, `/api/internal/**` (RAG)                                                                                                                                                    |
| **Output**           | JSON envelope `{success,message,data}`; gọi RAG (`RagServiceClient`); JPA writes                                                                                                                                         |
| **Dependencies**     | PostgreSQL; RAG Service; SMTP; (đề xuất) audit store                                                                                                                                                                     |
| **Ownership**        | Backend team                                                                                                                                                                                                             |
| **Protocol**         | REST JSON; SSE cho stream nếu bật; JDBC                                                                                                                                                                                  |
| **Failure Handling** | `RagServiceClient.execute` retry 2 lần (5xx/connect) + map 404/422/429/5xx; `ApiExceptionHandler` (5 loại); filter trả 401/403 tay (`JwtAuthenticationFilter`, `McpTokenAuthenticationFilter`, `RagServiceApiKeyFilter`) |
| **Quyết định**       | `REUSE` phần lớn; `REFACTOR` error envelope + logging; `EXTEND` profile/health/audit                                                                                                                                     |

### 3.2. Component Diagram — RAG Service

```mermaid
flowchart TB
  subgraph RS["FastAPI RAG Service"]
    A1["api/v1: documents, retrieval, chat, agent, study, health, observability"]
    A2["api/v2: documents (async 202 + status)"]
    A1 & A2 --> SEC["Depends(require_api_key) + get_principal + ensure_workspace_allowed"]
    SEC --> DOC["documents.py"]
    SEC --> RET["retrieval.py → HybridRetriever"]
    SEC --> CHAT["chat.py → RAGWorkflow"]
    SEC --> AG["agent.py → run_agent_loop + tools"]
    SEC --> STU["study.py"]
    DOC --> Q["DurableIngestQueue"]
    DOC --> REG["BackendRegistry (/api/rag/**)"]
    Q --> W["DocumentIngestWorker"]
    W --> PARSE["loaders / doc_parsing / splitters / heading_chunker"]
    W --> EMB["EmbeddingFactory + EmbeddingCache"]
    W --> IDX["BM25Index + VectorStore"]
    RET --> IDX
    CHAT --> LLM["llm_resolver → ProviderConfigClient → Backend /api/internal"]
    AG --> TOOLS["ToolContext: sandbox fs + mcp_manager (optional)"]
    MCPC["McpManager (stdio/http)"] -.-> AG
  end
```

**Container — RAG Service (FastAPI :8000)**

| Mục                  | Nội dung                                                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Responsibility**   | Ingest (parse/chunk/embed/index), hybrid retrieval + rerank, RAG chat/agent/study, provider resolve, job queue/worker, MCP client                                     |
| **Input**            | HTTP từ Backend; file multipart; config/env; job từ `reserve_next_job`                                                                                                |
| **Output**           | JSON envelope; SSE token stream; chunk/job updates về Backend; index/vector                                                                                           |
| **Dependencies**     | Backend catalog API; LLM/embedding providers; vector store; upload dir; BM25 file; SQLite cache                                                                       |
| **Ownership**        | RAG team                                                                                                                                                              |
| **Protocol**         | REST JSON; SSE; HTTP nội bộ; filesystem                                                                                                                               |
| **Failure Handling** | `ApiError` envelope + `ErrorCode`; `WorkGate` giới hạn concurrency + timeout; worker poll có try/except không chết; provider error → 502/mark failed; fallback answer |
| **Quyết định**       | `REUSE`; `REFACTOR` principal bắt buộc + contract; `EXTEND` queue/worker tách; `CREATE` (sau) knowledge graph                                                         |

### 3.3. Component Diagram — Frontend

```mermaid
flowchart LR
  APP["App.jsx (routes)"] --> SHELL["ChatboxApp.jsx (shell/sidebar)"]
  SHELL --> HOME["features/home/HomePage"]
  SHELL --> CHAT["features/chatbox/conversations/Conversation"]
  SHELL --> DOCS["features/chatbox/documents/Documents"]
  SHELL --> GAL["features/galaxy/GalaxyView"]
  SHELL --> SET["features/settings/McpTokensModal"]
  SHELL --> AUTH["features/auth/*"]
  HOME & CHAT & DOCS & GAL & SET & AUTH --> API["api/*.js → client.js"]
  API --> SES["lib/session.js (localStorage)"]
  API --> CTX["context/* (Toast, Theme, ChatStream)"]
```

| Mục                  | Nội dung                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------- |
| **Responsibility**   | UI + session client; gọi API; hiển thị preview/3D/SSE                                    |
| **Input**            | user interaction, response API                                                           |
| **Output**           | HTTP request                                                                             |
| **Dependencies**     | Backend API                                                                              |
| **Ownership**        | Frontend team                                                                            |
| **Protocol**         | HTTPS REST (+SSE nếu backend bật)                                                        |
| **Failure Handling** | 401 → `refreshSession` (gộp 1 lần) → retry; hết hạn → `SESSION_EXPIRED_EVENT`; toast lỗi |
| **Quyết định**       | `REUSE`; `EXTEND` route guard nếu thiếu; test (CREATE)                                   |

### 3.4. Component Diagram — MCP Server + MCP Client

```mermaid
flowchart LR
  CLIENT["MCP client (Claude/Cursor)"] -->|"stdio/HTTP"| MS["mcp-server/src {index,http,server,tools,prompts,connectors}"]
  MS -->|"Bearer rhmcp_"| BE["Backend /api/**"]
  RS["rag-service agent"] -->|"tool loop mcp__<server>__<tool>"| MC["McpManager (app/mcp/client.py)"]
  MC -->|"stdio/http"| MX["External MCP servers (disabled by default)"]
```

| Container      | Responsibility                           | Input                 | Output      | Dependency   | Ownership    | Protocol                | Failure Handling                            |
| -------------- | ---------------------------------------- | --------------------- | ----------- | ------------ | ------------ | ----------------------- | ------------------------------------------- |
| **MCP Server** | 13 tool + resources/prompts + connectors | MCP JSON-RPC, env     | tool result | Backend REST | Integrations | stdio / Streamable HTTP | Zod validate; token scope; trả tool error   |
| **MCP Client** | Discover/forward tool ngoài              | `McpSettings.servers` | tool specs  | External MCP | RAG          | stdio/HTTP              | `McpClientError`, timeout, disabled → no-op |

### 3.5. Storage containers

| Store                      | Responsibility                                                                                 | Input        | Output  | Owner          | Failure Handling                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------- | ------------ | ------- | -------------- | ---------------------------------------------------------- |
| **PostgreSQL 16**          | Catalog (documents, chunks, jobs, sessions, notes, tokens, provider creds, study tools, usage) | JPA/SQL      | rows    | Backend        | transaction; (đề xuất) Flyway; fail-closed khi mất kết nối |
| **Vector DB**              | vector index                                                                                   | upsert/query | nearest | RAG            | in-memory dev; Qdrant prod                                 |
| **BM25 file**              | sparse index                                                                                   | persist/load | hits    | RAG            | rebuild nếu version mismatch (`bm25_index` version)        |
| **Embedding cache SQLite** | cache embedding                                                                                | key→vector   | vector  | RAG            | nếu lỗi mở → `embedding_cache=None` (giảm hiệu năng)       |
| **Upload storage**         | file gốc                                                                                       | write/read   | bytes   | cần chốt owner | local FS (đề xuất S3)                                      |

---

## 4. Communication Architecture

### 4.1. So sánh & lựa chọn

| Phương thức                     | Dùng ở đâu (hiện trạng)                                                              | Quyết định                                                         | Lý do                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| **REST API (FE→Backend)**       | toàn bộ `/api/**`                                                                    | **Giữ**                                                            | Đơn giản, stateless JWT, dễ cache/guard; đã có `client.js`                                                   |
| **Internal HTTP (Backend⇄RAG)** | `RagServiceClient`, `BackendRegistry`                                                | **Giữ**                                                            | Cả hai là HTTP service; không cần thêm broker; request/response rõ                                           |
| **SSE (stream)**                | rag `/chat/stream`, `/agent/stream`; backend dùng `StreamingResponseBody` cho stream | **Giữ SSE, không WebSocket**                                       | Stream một chiều (token), đơn giản hơn WS, dễ đi qua proxy; `SecurityConfig` đã xử lý `DispatcherType.ASYNC` |
| **Async messaging (broker)**    | chưa có; queue là in-process + job catalog ở Postgres                                | **Chưa thêm** (chỉ cân nhắc khi cần scale worker/đa instance thật) | Hiện `DurableIngestQueue` + `RagIngestJob` đủ cho 1 instance; thêm broker = tăng độ phức tạp vận hành        |
| **WebSocket**                   | không có                                                                             | **Không dùng**                                                     | Không có nhu cầu 2 chiều realtime; SSE đáp ứng                                                               |

### 4.2. Sequence Diagrams (theo yêu cầu)

#### (1) User Login

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant BE as Backend
  participant DB as PostgreSQL
  participant JW as JwtTokenService
  FE->>BE: POST /api/auth/login
  BE->>DB: findByEmail + BCrypt match
  BE->>JW: issue(user) / issueRefresh(user)
  JW-->>BE: access (PT15M), refresh (P30D)
  BE-->>FE: {accessToken, refreshToken, user}
  FE->>FE: saveSession() localStorage
  Note over FE: 401 → POST /api/auth/refresh
```

#### (2) Create Workspace

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant BE as Backend
  participant DB as PostgreSQL
  FE->>BE: POST /api/academy/projects (Bearer JWT)
  BE->>BE: resolve user from JWT
  BE->>DB: insert workspace/project
  DB-->>BE: workspace
  BE-->>FE: {success:true, data: workspace}
```

#### (3) Upload Document

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant BE as Backend
  participant RS as RAG Service
  participant Q as Ingest Queue
  FE->>BE: POST /api/documents/upload (multipart)
  BE->>BE: store file, create Document + RagIngestJob
  BE->>RS: POST /api/v2/documents/upload
  RS->>BE: register_document + enqueue + set_job_id
  RS-->>BE: 202 {job_id, document_id}
  BE-->>FE: document + job (queued)
```

#### (4) Document Ingestion

```mermaid
sequenceDiagram
  participant W as Ingest Worker
  participant Q as DurableIngestQueue
  participant BE as Backend
  participant P as Parser/Chunker
  participant E as Embedding
  participant V as BM25/Vector
  W->>Q: reserve_next_job()
  Q-->>W: job (documentId)
  W->>BE: get_document, set status processing, progress 0.05
  W->>P: parse + chunk
  W->>BE: replace_chunks(/api/rag/documents/{id}/chunks), progress 0.25-0.30
  W->>E: embed chunks
  W->>V: index bm25 + vector, progress 0.95
  W->>Q: mark_succeeded(job)
  W->>BE: set document status ready
```

#### (5) RAG Chat

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant BE as Backend
  participant RS as RAG Service
  participant R as HybridRetriever
  participant AI as LLM Provider
  FE->>BE: POST /api/study/sessions/{id}/messages
  BE->>RS: POST /api/v1/chat/completions
  RS->>BE: /api/internal/rag/providers/resolve
  RS->>R: search(workspaceId, documentIds)
  RS->>AI: RAGWorkflow.run (answer + citations)
  RS-->>BE: {answer, citations, usage}
  BE-->>FE: StudyWorkspaceResponse
```

#### (6) Job Status Tracking

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant BE as Backend
  participant RS as RAG Service
  loop poll
    FE->>BE: GET /api/documents/{id}/ingest-status
    BE->>RS: GET /api/v2/documents/{id}/status
    RS->>BE: get_document + queue.get_job
    RS-->>BE: {status, progress, total_chunks}
    BE-->>FE: status (queued|processing|done|failed|needs_ocr)
  end
```

### 4.3. Failure handling matrix giao tiếp

| Tình huống                      | Hành vi hiện tại                              | Đề xuất                                               |
| ------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| RAG 5xx/timeout khi Backend gọi | Retry 2 (`RagServiceClient`) → 502            | giữ; thêm circuit breaker nếu cần                     |
| RAG gọi Backend lỗi             | `BackendUnavailable` → 503                    | giữ; retry idempotent                                 |
| Backend↔RAG vòng lặp gọi        | Cần tránh (`ProviderConfigClient` cache)      | timeout ngắn + cache TTL                              |
| Stream bị client断开            | `request.is_disconnected()` trong chat stream | giữ + log metric                                      |
| Ingest worker lỗi               | `except` không dừng loop; mark failed         | giữ; thêm max attempts/recover (đã có `recover_jobs`) |

---

## 5. Core vs Extension Boundary (chi tiết)

### 5.1. Interface Core ↔ Extension

```mermaid
flowchart LR
  subgraph Core["CORE (always on)"]
    AUTH["Identity + Workspace"]
    DOCS["Document/Catalog"]
    PROC["Processing (ingest/retrieve)"]
    RAG["RAG Chat / Agent (core)"]
    PROV["Provider Management"]
    JOB["Job Management"]
    SK["Skills"]
    PORT["ToolSource port (owned by Core)"]
  end
  subgraph Ext["EXTENSION (optional)"]
    MCP["MCP Server"]
    MCPC["MCP Client adapter"]
    PLG["Plugin Registry (chưa có)"]
    CONN["Connectors (Drive/Notion/YT/Obsidian)"]
  end
  Ext -->|"REST /api/** + scoped MCP PAT"| Core
  RAG -->|"Agent calls ToolSource"| PORT
  MCPC -.->|"implements ToolSource"| PORT
```

### 5.2. Hợp đồng tối thiểu Core cung cấp

| Hợp đồng                           | Dùng bởi                 | Ràng buộc                                                             |
| ---------------------------------- | ------------------------ | --------------------------------------------------------------------- |
| **Auth (JWT / MCP PAT)**           | FE, MCP                  | Extension không có JWT user; chỉ PAT scope                            |
| **`allowedScopes(method, path)`**  | Backend filter           | Extension bị giới hạn method+path; thêm scope mới phải khai báo       |
| **`ToolSource` port**              | Agent / Core              | Core định nghĩa interface list/call; MCP client chỉ là adapter optional |
| **`ToolContext` / `ToolOutcome`**  | Tool adapters             | Tool ngoài chạy trong sandbox context; kết quả cắt `max_result_chars` |
| **`ProviderConfigClient.resolve`** | Rag                      | Extension không giữ key; nhận credential đã resolve                   |
| **Skill catalog read-only**        | Agent                    | Extension không ghi skills                                            |
| **Workspace guard**                | `principal.py` + backend | Extension bắt buộc truyền `workspaceId`; `ensure_workspace_allowed`   |

### 5.3. Bảo đảm tắt MCP/Plugin

| Kịch bản                    | Cơ chế hiện có                              | Cần bổ sung                            |
| --------------------------- | ------------------------------------------- | -------------------------------------- |
| `McpSettings.enabled=false` | `McpManager.from_settings` trả manager rỗng | ✓                                      |
| mcp-server không tồn tại    | Core không gọi nó; MCP chỉ là client ngoài  | ✓                                      |
| MCP token hết hạn           | `McpTokenAuthenticationFilter` trả 401      | ✓                                      |
| Plugin Registry chưa có     | không có code; không import                 | ✓                                      |
| Extension lỗi/timeout       | `McpClientError` → tool error               | thêm circuit breaker/timeout (đề xuất) |
| Extension vượt quyền        | phải qua filter + workspace guard           | audit log quyết định tool (đề xuất)    |

---

## 6. Deployment Architecture

```mermaid
flowchart TB
  subgraph Local["Local dev"]
    LFE["frontend dev :5173"] --> LBE["backend :8080"] --> LRS["rag-service :8001"]
    LRS --> LPG[("postgres :5432")]
  end
  subgraph Compose["Docker Compose (nay)"]
    PG[("postgres")]
    RS["rag-service"]
    BE["spring-backend"]
    BE --> RS --> PG
  end
  subgraph Prod["Production (đề xuất)"]
    U["Users"] --> LB["TLS reverse proxy"]
    LB --> FE["Frontend static"]
    LB --> BE1["Backend xN"]
    BE1 --> RS1["RAG API xN"] --> QD[("Qdrant")]
    RS1 --> PG1[("PostgreSQL HA")]
    RS1 --> S3[("Object storage")]
    WK["Ingest worker xM"] --> PG1
    WK --> QD
    RS1 --> RD[("Redis rate-limit")]
    MCP["MCP server (optional)"] --> BE1
  end
  Local -.-> Compose -.-> Prod
```

### 6.1. Môi trường

| Môi trường         | Cấu hình                                                                                        | Ghi chú                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Local**          | `docker compose up postgres rag-service` (hoặc thêm backend) + `npm run dev`                    | `VECTOR_STORE__BACKEND=in_memory`, `EMBEDDING__PROVIDER=dummy` (dev)                         |
| **Docker Compose** | 3 service hiện có                                                                               | Đề xuất thêm `qdrant` (nếu chuyển), `redis` (nếu bật rate-limit redis), `mcp-server` profile |
| **Production**     | TLS LB + Frontend static + Backend N + RAG API N + Worker M + Postgres HA + Qdrant + S3 + Redis | Không dùng in-memory vector; secret từ secret store; health checks                           |

### 6.2. Scaling & bottlenecks

- **RAG API** scale ngang khi vector store share (Qdrant) và principal bật.
- **Ingest worker** cần tách process (hiện `INGEST__WORKER_ENABLED` trong cùng process
  API; `reserve_next_job` cho phép claim job nên có thể chạy N worker).
- **Backend** scale ngang; SSE giữ connection → cấu hình pool/timeout.
- **DB** connection pool; index; tránh N+1.

### 6.3. Configuration & Secrets

- Config: env-var + yaml dev; đề xuất `application-prod.properties` không default
  secret, `${VAR:?}`.
- Secrets: `JWT_SECRET`, `RAG_SERVICE_API_KEY`, `RAG_INTERNAL_TOKEN`,
  `APP_SECURITY_CREDENTIAL_KEY`, `OPENROUTER_API_KEY/GROQ_API_KEY/HF_TOKEN`,
  `POSTGRES_PASSWORD` — bắt buộc inject, không commit.
- Provider credential: mã hoá AES-256-GCM trong DB (backend), resolve qua
  `/api/internal/rag/providers/resolve`; rotate cache TTL `APP_PROVIDER_CACHE_TTL`.

### 6.4. Health checks

| Service         | Endpoint                                     | Dùng trong                         |
| --------------- | -------------------------------------------- | ---------------------------------- |
| rag-service     | `GET /api/v1/health/liveness` + `/readiness` | compose healthcheck (readiness)    |
| backend         | `GET /api/health`                            | (đề xuất) compose healthcheck + LB |
| MCP server      | (đề xuất) `/health` HTTP mode                | khi đưa vào compose                |
| Qdrant/Redis/S3 | native probe                                 | khi bật                            |

---

## 7. Detailed Explanation — Cross-cutting

### 7.1. Request identity & correlation

```mermaid
sequenceDiagram
  participant FE as Frontend
  participant BE as Backend
  participant RS as RAG Service
  FE->>BE: HTTP + Authorization: Bearer JWT
  BE->>BE: JwtAuthenticationFilter → User
  BE->>RS: X-API-Key + X-User-Id + X-User-Workspaces (+ X-Request-ID)
  RS->>RS: RequestContextMiddleware → request_id_context
  RS-->>BE: response + request_id
  BE-->>FE: response {request_id}
```

- Hiện: rag có `RequestContextMiddleware` + `request_id`; backend **chưa** có
  `X-Request-ID`/MDC → đề xuất thêm filter + header xuyên service.

### 7.2. Workspace isolation

- Backend: mọi controller lấy `user` từ JWT; service kiểm tra workspace/ownership.
- RAG: `get_principal` + `ensure_workspace_allowed` (dựa `X-User-Workspaces`) ở
  `v2 documents` (`upload/status/list`), `chat` (`completions/stream`),
  `retrieval/search`; `require_api_key` ở router-level cho các router này.
- Gap: `require_principal=false` mặc định → cần bật ở prod. Còn cần rà lại
  `study/*` và `agent/stream` xem có gọi `ensure_workspace_allowed` không (ghi
  Open Question — kiểm chứng ở P0.3).

### 7.3. Extension host (đề xuất interface, không code ở P0.2)

| Interface trừu tượng         | Mục đích             | Tái dùng hiện có                          |
| ---------------------------- | -------------------- | ----------------------------------------- |
| `ToolSource` (list/call)     | Core-owned port cho agent | `agent/tools.py`; `McpManager` là optional adapter, không phải dependency của Core |
| `ProviderCredentialResolver` | resolve key          | `ProviderConfigClient`                    |
| `DocumentParser`             | parse file           | `loaders`/`doc_parsing`                   |
| `VectorStore` (port)         | index/query          | `stores/base.py` + in_memory/qdrant/faiss |
| `JobQueue`                   | enqueue/reserve      | `DurableIngestQueue` + `BackendRegistry`  |

> Chỉ tạo interface khi đã có ≥2 implementation thực tế hoặc cần thay thế (theo quy
> tắc "không abstraction vì tương lai").

---

## 8. Alternatives & Trade-offs

| Quyết định   | Chọn                       | Phương án khác               | Trade-off                                                                          |
| ------------ | -------------------------- | ---------------------------- | ---------------------------------------------------------------------------------- |
| Streaming    | SSE                        | WebSocket                    | SSE đơn giản, 1 chiều đủ cho token stream; WS phức tạp hơn, không cần              |
| Job queue    | in-process + Postgres job  | RabbitMQ/Kafka/Redis queue   | Không thêm hạ tầng; nhưng khó scale worker N instance (chỉ poll DB — vẫn khả thi)  |
| Catalog DB   | PostgreSQL                 | Mongo/Elastic                | Đã dùng JPA + Postgres; giữ                                                        |
| Vector store | Qdrant (prod)              | PG-vector/FAISS              | Qdrant chưa có trong compose; FAISS đơn máy; PG-vector giảm service mới (cân nhắc) |
| Extension    | MCP ngoài + interface tool | Plugin runtime tự xây        | Không over-engineer; chờ contract                                                  |
| Upload owner | chưa chốt                  | backend-only / rag-only / S3 | Ảnh hưởng preview/download; cần quyết định                                         |

---

## 9. Risks

1. Circular Backend⇄RAG → khó deploy trọn gói/partial; cần timeout/circuit + docs.
2. Vector in-memory default → mất dữ liệu khi restart; cần Qdrant bắt buộc prod.
3. Upload hai nơi (backend + rag) → lệch file/không xoá hết.
4. Worker trong API process → tranh CPU/block; scale khó.
5. Secret hard-code + auth fail-open (xem P0.1) → rủi ro bảo mật CAO.
6. Contract ngầm (`Map<String,Object>`) → vỡ im lặng khi RAG đổi field.
7. Không có trace_id xuyên service → debug chậm.
8. MCP/Plugin tắt mặc định nhưng thiếu test "Core chạy không có extension" → risk tái
   diễn theo hướng khác.
9. `McpSettings` chưa có server ngoài; plugin chưa có → khó chứng minh extensibility
   bằng test.
10. Frontend không test → thay đổi UI dễ regression.

---

## 10. Acceptance Criteria

- [ ] Có diagram System Context, Container, Backend/RAG/Frontend component,
      Extension boundary, Deployment bằng Mermaid (đủ 6 loại yêu cầu).
- [ ] 6 sequence diagram: Login, Create Workspace, Upload, Ingestion, RAG Chat,
      Job Status Tracking — dùng endpoint thật.
- [ ] Mỗi container nêu đủ Responsibility/Input/Output/Dependencies/Ownership/
      Protocol/Failure Handling.
- [ ] Giải thích rõ lựa chọn HTTP/REST/SSE (không messaging/WebSocket) và lý do.
- [ ] Core vs Extension: interface Core cung cấp; 2 kịch bản tắt MCP/Plugin chứng
      minh Core vẫn chạy; extension không vượt permission.
- [ ] Deployment: local/compose/prod, scaling, config, secrets, health check.
- [ ] Kết thúc bằng Architecture Decisions + câu hỏi cần xác nhận.

---

## 11. Architecture Decisions (list để chuyển ADR)

| ID  | Decision                                                                                                | Loại            | ADR đề xuất            |
| --- | ------------------------------------------------------------------------------------------------------- | --------------- | ---------------------- |
| AD1 | Core First: Core chạy khi MCP/Plugin tắt; không import impl extension vào core module                   | REUSE/REFACTOR  | ADR-001                |
| AD2 | Service boundaries: Backend = catalog-of-record, RAG = pipeline; giữ REST + SSE                         | REUSE           | ADR-002                |
| AD3 | Database strategy: Postgres catalog + vector store pluggable (Qdrant prod) + object storage tách upload | EXTEND          | ADR-003                |
| AD4 | Provider abstraction: resolve credential project→user→platform; interface Llm/Embedding/Reranker        | REFACTOR/EXTEND | ADR-004                |
| AD5 | Async job: giữ durable queue + job catalog; tách worker khi cần scale; chưa thêm broker                 | EXTEND          | ADR-005                |
| AD6 | Không dùng WebSocket; dùng SSE cho streaming                                                            | REUSE           | (ghi trong 02/ADR-002) |
| AD7 | Envelope lỗi thống nhất `{success,error:{code,message,details,request_id}}`                             | REFACTOR        | ADR-006 (dự kiến)      |
| AD8 | Bật principal + workspace guard bắt buộc ở RAG Service                                                  | REFACTOR        | ADR-007 (dự kiến)      |

## 12. Vấn đề cần xác nhận (cần product/tech lead chốt)

1. **Upload file owner:** backend giữ file cho preview/download hay rag giữ cho ingest?
   → nếu tách, dùng shared path/S3.
2. **Chat streaming từ FE:** Backend trả JSON (`StudyWorkspaceResponse`) hiện tại;
   có cần bật SSE relay từ RAG `/chat/stream` cho FE (typewriter) không?
3. **Qdrant vs PG-vector:** chọn vector store production; có thêm vào compose?
4. **Worker tách process:** đồng ý tách `INGEST__WORKER_ENABLED` sang container riêng?
5. **MCP trong dev/compose:** bật profile optional hay mặc định cho dev?
6. **Audit log:** cần ghi sự kiện nào (login, upload, chat, tool call, token)?
7. **Principal bắt buộc:** bật `SECURITY__REQUIRE_PRINCIPAL=true` ngay hay theo lộ
   trình (ảnh hưởng mcp-server nếu thiếu header)?
8. **Observability stack:** OpenTelemetry hay log JSON + Prometheus thuần?
9. **Deprecation v1 upload:** lộ trình bỏ v1 `/api/v1/documents/upload`.
10. **Knowledge Graph:** khi nào (Phase 3?) và dùng lưu trữ nào (Neo4j/pgvector)?
