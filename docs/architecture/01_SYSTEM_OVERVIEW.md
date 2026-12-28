# 01 — SYSTEM OVERVIEW (P0.2)

**Ngày:** 28/12/2026 · **Dựa trên:** `00_CODEBASE_AUDIT.md` (P0.1)
**Mục đích:** mô tả tổng quan hệ thống RAG_HUB (context, actors, containers, ranh giới
tích hợp) và các nguyên tắc kiến trúc mục tiêu, tôn trọng hiện trạng repository.

> Mọi khẳng định về "hiện có" tham chiếu `00_CODEBASE_AUDIT.md`. Các điểm là **mục
> tiêu thiết kế** được ghi rõ bằng `(đề xuất)`.

---

## 1. Purpose & Scope

- **Purpose:** thiết lập bức tranh tổng thể để các tài liệu sau (domain, database,
  API, provider, job, security, observability) thống nhất một mô hình.
- **Scope:** system context (C4 L1) + container (C4 L2) + deployment tổng quan.
- **Out of scope:** chi tiết schema, chi tiết API, quyết định nội bộ từng module
  (được xử lý ở tài liệu riêng).

## 2. Architecture Goals (đối chiếu hiện trạng)

| Goal | Hiện trạng (bằng chứng) | Thiết kế đáp ứng |
| --- | --- | --- |
| **Core First** | Core RAG nằm trong `rag-service` + `backend`; MCP đang tắt mặc định (`McpSettings.enabled=false`) | Core = 3 tiến trình `frontend/backend/rag-service` + Postgres + vector store; MCP/Plugin là lớp ngoài, có thể bật/tắt không ảnh hưởng Core |
| **Modular** | `rag-service/app/rag` có module hoá tương đối (retrievers, stores, graph, factories) | Giữ nguyên module; bổ sung interface rõ giữa `api → service → store` |
| **Provider Abstraction** | `ProviderConfigClient` + `llm_resolver` + factories | Chuẩn hoá contract resolve credential project→user→platform; thêm interface `LlmProvider`/`EmbeddingProvider`/`RerankerProvider` |
| **Workspace Isolation** | `X-User-Workspaces`, `ensure_workspace_allowed`, `workspaceId` trong mọi request | Giữ; bổ sung bắt buộc principal (`require_principal=true`) và lọc workspace ở mọi store/retriever |
| **Independent Service Deployment** | 3 service trong compose; backend⇄rag circular | Giữ 3 service; tách worker (đề xuất); contract HTTP rõ; timeout/circuit breaker |
| **Extensibility** | Có MCP server + MCP client; chưa có Plugin Registry | Cung cấp interface `ExtensionHost` (tool/MCP) ở core; Plugin ở Phase 1+ |
| **Observability** | rag-service JSON log + request_id + metrics; backend thiếu | Thống nhất `request_id/trace_id` xuyên service; backend thêm structured log; audit |
| **Testability** | Có test 3 service; frontend không | Giữ unit test; thêm contract test backend↔rag; e2e |

---

## 3. System Context (C4 L1)

### 3.1. Actors & External Systems

| Loại | Thành phần | Vai trò |
| --- | --- | --- |
| **Primary user** | Người dùng học tập/nghiên cứu (browser) | Đăng nhập, tạo notebook, tải tài liệu, chat RAG, xem Galaxy |
| **Secondary user** | Người dùng kỹ thuật qua MCP client (Claude Desktop, Cursor, VS Code) | Gọi tool RAG_HUB bằng token `rhmcp_...` |
| **Admin** | Vận hành hệ thống | Quản lý provider key, token, (đề xuất) audit |
| **External AI** | OpenRouter, Groq, HuggingFace (hoặc mock) | LLM / embedding / reranker |
| **External data sources** | URL web, YouTube, Google Drive, Notion, Obsidian vault | Import nguồn qua `import-url` / connector |
| **External systems** | SMTP mail (OTP), MCP servers bên ngoài (đề xuất) | Gửi OTP; tool ngoài cho agent |

### 3.2. System Context Diagram

```mermaid
flowchart TB
  subgraph People["Users"]
    U["Primary user<br/>(browser)"]
    U2["MCP client user<br/>(Claude/Cursor/VS Code)"]
    ADM["Admin / Operator"]
  end

  subgraph SYS["RAG_HUB (system boundary)"]
    FE["Frontend<br/>React/Vite"]
    BE["Backend<br/>Spring Boot"]
    RS["RAG Service<br/>FastAPI"]
    MCP["MCP Server<br/>Node.js"]
    PG[("PostgreSQL")]
    VS[("Vector store<br/>in-memory/Qdrant")]
    FS[("Upload storage<br/>local disk")]
  end

  subgraph EXT["External systems"]
    AI["AI Providers<br/>OpenRouter / Groq / HuggingFace"]
    MAIL["SMTP Mail"]
    HTML["Web URLs / YouTube"]
    LOCAL["Drive / Notion / Obsidian"]
    MCPX["External MCP servers<br/>(đề xuất)"]
  end

  U -->|"HTTPS + JWT (Bearer)"| FE
  FE -->|"REST + SSE /api/**"| BE
  U2 -->|"MCP stdio / HTTP Bearer rhmcp_"| MCP
  MCP -->|"REST /api/**"| BE
  ADM -->|"HTTPS /api/admin/**"| BE
  BE -->|"REST /api/v1,/v2 X-API-Key"| RS
  RS -->|"REST /api/rag, /api/internal X-API-Key"| BE
  BE -->|"JPA"| PG
  RS -->|"sqlite/BM25/vector"| VS
  RS -->|"read/write file"| FS
  BE -->|"store upload"| FS
  RS -->|"HTTPS LLM/embedding"| AI
  BE -->|"SMTP OTP"| MAIL
  RS -->|"fetch URL/video"| HTML
  RS -->|"OAuth/token connector"| LOCAL
  RS -.->|"MCP client (đề xuất bật)"| MCPX
```

---

## 4. Container Architecture (C4 L2)

### 4.1. Container Overview Diagram

```mermaid
flowchart TB
  subgraph Frontend["Frontend container"]
    SPA["SPA React 19<br/>Chat, Sources, Galaxy, Home, Auth"]
  end

  subgraph Backend["Backend container (Spring Boot :8080)"]
    SEC["Security filter chain<br/>JWT / MCP PAT / X-API-Key"]
    API["REST controllers<br/>/api/**"]
    SVC["Services + JPA repos"]
    RAGCLI["RagServiceClient<br/>RestClient + JDK HttpClient(SSE)"]
    SCHED["Analytics/Usage<br/>UsageEvent"]
  end

  subgraph RagSvc["RAG Service container (FastAPI :8000)"]
    RAPI["API v1/v2<br/>documents, retrieval, chat, agent, study"]
    CORE["Core modules<br/>ingest queue/worker, retrievers, RAGWorkflow"]
    SECR["Security<br/>require_api_key + principal"]
    MCPC["MCP client bridge<br/>McpManager (đề xuất bật)"]
    OBS["Logging JSON + metrics"]
  end

  subgraph Data["Data stores"]
    PG[("PostgreSQL 16<br/>catalog")]
    BM25[("BM25 index file")]
    EC[("Embedding cache SQLite")]
    UPL[("Upload dir")]
    VDB[("Vector DB<br/>in-memory/Qdrant")]
  end

  subgraph Extension["Optional extension layer"]
    MCPS["MCP Server (Node :8787/<br/>stdio)"]
    MCPX["External MCP servers"]
  end

  SPA -->|"REST/SSE Bearer JWT"| SEC --> API --> SVC --> PG
  SVC --> RAGCLI -->|"HTTP X-API-Key"| SECR --> RAPI --> CORE
  CORE --> BM25
  CORE --> EC
  CORE --> VDB
  CORE --> UPL
  CORE -->|"catalog HTTP X-API-Key"| API
  RAPI --> OBS
  MCPS -->|"Bearer rhmcp_"| SEC
  CORE -->|"MCP tools (tuỳ chọn)"| MCPX
  MCPC --> MCPX
```

### 4.2. Container Responsibilities

| Container | Responsibility | Input | Output | Dependencies | Ownership | Protocol | Failure Handling |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Frontend (React)** | Hiển thị UI; quản lý session (localStorage); gọi API; hiển thị SSE/progress | User actions, REST/SSE responses | HTTP request tới backend | Backend | Frontend team | HTTPS REST + SSE | Refresh token khi 401; `SESSION_EXPIRED_EVENT`; toast lỗi |
| **Backend (Spring Boot)** | Xác thực, catalog/workspace, documents, sessions, provider settings, MCP token, proxy RAG, SSE relay | HTTP từ FE/MCP; X-API-Key từ rag-service | JSON `{success,message,data}`; SSE; HTTP call RAG | PostgreSQL, RAG Service, SMTP, (đề xuất) audit | Backend team | REST; SSE (StreamingResponseBody) | Retry 2 lần cho 5xx/connect (`RagServiceClient.execute`); map status; `ApiExceptionHandler` |
| **RAG Service (FastAPI)** | Pipeline: parse/chunk/embed/index; hybrid retrieve; RAGWorkflow; agent; study; provider resolve; job queue/worker; MCP client | HTTP từ Backend; files upload; config | JSON envelope; SSE token stream; chunk/job updates tới Backend | Backend catalog API, LLM/embed, vector store, upload dir, BM25/cache | RAG team | REST + SSE | Error envelope (`ApiError`); retry/backoff ingest; `WorkGate` concurrency; worker poll; fallback answer |
| **MCP Server (Node)** | Expose tools/resources/prompts cho client ngoài; connector import | MCP JSON-RPC (stdio/HTTP), env config | MCP tool results; HTTP call Backend | Backend REST | Integrations team | MCP stdio / Streamable HTTP | Zod validation; token scope enforced ở Backend; lỗi trả tool error |
| **Python MCP Client (`McpManager`)** | Bridge tool ngoài vào agent loop (`mcp__<server>__<tool>`) | `McpSettings.servers` (stdio/http) | Tool specs + kết quả | External MCP servers | RAG team | stdio JSON-RPC / HTTP | `McpClientError`, timeout, bỏ qua nếu disabled |
| **PostgreSQL** | Catalog: users, projects, documents, chunks, jobs, sessions, notes, tokens, provider credentials, study tools, usage events | SQL từ Backend | Kết quả SQL | — | Platform team | JDBC/JPA | Transaction; `ddl-auto` (đề xuất chuyển Flyway) |
| **Vector DB** | Vector index chunk embeddings | Upsert/query từ RAG Service | Kết quả nearest neighbor | — | RAG team | in-memory API / Qdrant HTTP | Backend in-memory chưa bền; Qdrant cần compose |
| **Object/Upload Storage** | Lưu file gốc upload | Ghi từ Backend/RAG, đọc preview/ingest | File bytes | — | Platform team | local FS (đề xuất S3) | Một source-of-truth path; xoá khi document xoá |
| **Queue / Cache (đề xuất)** | Hiện có in-process `DurableIngestQueue` + SQLite embedding cache; **đề xuất** Redis (rate limit) và job durable tách worker | Job payload; cache key | Job state; cache | Backend `RagIngestJob` | RAG team | Polling/HTTP | Hiện tại poll Backend; nếu thêm broker giữ idempotency |

### 4.3. Data Ownership (điểm mấu chốt)

- **Backend/PostgreSQL** là source of truth cho catalog nghiệp vụ: document metadata,
  chunk metadata, ingest job, chat session/message, note, token và provider credential.
- **Backend là owner mục tiêu của original binary** và quyền truy cập file. Python không
  được trở thành nguồn sự thật thứ hai cho file gốc.
- **RAG Service** sở hữu execution state và dữ liệu dẫn xuất: BM25 index, vector,
  embedding cache, normalized artifacts/chunks do pipeline tạo. Catalog mutation
  phải đi qua `BackendRegistry` (`/api/rag/**`).
- **Hiện trạng upload:** Backend có `APP_STORAGE_UPLOAD_DIR`; RAG Service có
  `UPLOAD__DIRECTORY` và v2 upload flow ghi bản file phía RAG. Vì vậy có thể tồn tại
  hai bản vật lý trong luồng hiện tại. Tài liệu này phân loại bản RAG là **staging copy
  phục vụ xử lý**, không phải bản gốc có thẩm quyền; cần cleanup sau khi ingest hoặc
  chuyển sang immutable object key dùng chung. Việc worker khác replica đọc được file
  phải được chứng minh trước khi bật multi-replica.
- **Vector/BM25 có thể rebuild** từ chunk catalog hoặc normalized artifact đã lưu,
  tùy contract cuối cùng; index không phải bản gốc của tài liệu.

---

## 5. Core vs Extension Boundary

### 5.1. Phân chia

| Core (bắt buộc) | Optional Extension (có thể tắt) |
| --- | --- |
| Identity (JWT auth, user) | MCP Server (`mcp-server/`) |
| Workspace (project/notebook) | MCP Client (`rag-service/app/mcp`) |
| Document Management | Plugin Ecosystem (chưa tồn tại) |
| Processing (parse/chunk/embed/index) | External tool connectors (YouTube/Drive/Notion/Obsidian) |
| Retrieval (BM25/vector/hybrid/rerank) | External MCP servers |
| RAG Chat (+ Agent Graph Core) | |
| Provider Management | |
| Job Management | |
| Skills (markdown) | |

### 5.2. Interfaces Core cung cấp cho Extension

| Interface | Thực thi hiện có | Ghi chú |
| --- | --- | --- |
| **REST `/api/**` (JWT)** | Toàn bộ backend controller | Extension không có quyền JWT user thường |
| **MCP PAT scoped (`rhmcp_`)** | `McpTokenAuthenticationFilter.allowedScopes` | Scope per method+path; extension chỉ được scope đã cấp |
| **Tool contract** | `agent/tools.py` (`ToolContext`, `ToolOutcome`), `mcp__` prefix | Điểm nối để thêm tool ngoài |
| **Provider credential resolver** | `ProviderConfigClient` → `/api/internal/rag/providers/resolve` | Extension không tự giữ key |
| **Skills catalog** | `skills/` load + `GET /api/v1/skills` | Read-only markdown |
| **Service API nội bộ** | `/api/rag/**`, `/api/internal/**` (X-API-Key) | Chỉ service nội bộ, không cho extension ngoài |

### 5.3. Nguyên tắc bắt buộc

1. **Tắt MCP không làm Core dừng:** `McpSettings.enabled=false` mặc định; `McpManager`
   trả `enabled=false`; agent loop hoạt động không có tool ngoài.
2. **Tắt Plugin không làm Core dừng:** chưa có Plugin; thiết kế registry/loader phải
   optional và fail-soft.
3. **Core không import implementation MCP/Plugin:** hiện `app/api/v1/agent.py` chỉ
   truyền `mcp_manager` vào `ToolContext` (tuỳ chọn) — giữ theo chiều này, **không**
   để Core service phụ thuộc cứng vào `McpManager`.
4. **Extension không vượt permission layer:** mọi call từ MCP/Plugin đi qua filter
   scope/ JWT/API key của Backend; mọi call nội bộ đi qua principal/workspace guard.

---

## 6. Deployment Overview

```mermaid
flowchart LR
  subgraph Dev["Local Development"]
    FED["frontend npm run dev :5173"]
    BED["backend mvn spring-boot:run :8080"]
    RED["rag-service uvicorn :8001"]
  end
  subgraph Compose["Docker Compose"]
    PG2[("postgres :5432")]
    RS2["rag-service :8001->8000"]
    BE2["spring-backend :8080"]
    VOL[("volumes: postgres_data, rag_service_data, backend_storage")]
  end
  subgraph Prod["Production (đề xuất)"]
    LB["Reverse proxy / TLS"]
    FE3["Frontend static"]
    BE3["Backend replicas"]
    RS3["RAG Service API replicas"]
    WK["Ingest worker (đề xuất tách)"]
    PG3[("PostgreSQL HA")]
    QD[("Qdrant")]
    S3[("Object storage S3")]
    RD[("Redis")]
    MCP3["MCP Server (optional profile)"]
  end
  Dev -.->|"cùng schema, env khác"| Compose
  Compose -.->|"cùng container, hạ tầng ngoài"| Prod
```

### 6.1. Local Development

- `docker compose up -d --build postgres rag-service` hoặc full
  `postgres + rag-service + spring-backend`; frontend chạy `npm run dev`.
- `VITE_API_URL` mặc định `http://localhost:8080/api`.
- Không bắt buộc Qdrant/Redis/S3.

### 6.2. Docker Compose (hiện trạng)

- Services: `postgres`, `rag-service`, `spring-backend`; healthcheck cho postgres +
  rag; backend `depends_on` condition `service_healthy`.
- Volumes: `postgres_data`, `rag_service_data`, `backend_storage`.
- **Thiếu (đề xuất):** `mcp-server` (profile optional), `frontend`, `qdrant`, `redis`,
  `minio`.

### 6.3. Production (đề xuất)

- Frontend build tĩnh phục vụ qua reverse proxy/TLS.
- Backend nhiều replica (stateless JWT); session-less.
- RAG Service: **API replicas + worker riêng** (tách `INGEST__WORKER_ENABLED` khỏi
  API process); vector store phải là Qdrant (hoặc PG-vector) — **không** in-memory.
- Queue/cache: Redis cho rate limit + (tuỳ nhu cầu) job broker.
- Object storage: S3-compatible; upload dir là mount hoặc S3.
- MCP server: container riêng, profile optional, private network.

### 6.4. Service Scaling

| Service | Scale | Bottleneck | Cách giảm |
| --- | --- | --- | --- |
| Frontend | CDN/static | — | — |
| Backend | N replica | JPA pool; SSE giữ kết nối | pool vừa đủ, timeout |
| RAG API | N replica | CPU embedding/rerank, LLM latency | `WorkGate`, tách worker |
| Ingest worker | N worker (đề xuất) | parse/embed | queue + claim job (`reserve_next_job`) |
| Postgres | 1 primary + replica | — | index, vacuum, connection pool |
| Vector DB | cluster | — | Qdrant scale |

### 6.5. Configuration Management

- Hiện trạng: `.env` root + `rag-service/.env` + `settings.yaml` + `application.properties`.
- Đề xuất: một nguồn config per environment (env vars / secret store); không
  hard-code secret; profile `dev|staging|prod`; validate khi boot (`pydantic-settings`
  đã hỗ trợ; backend thêm `@ConfigurationProperties` validate).

### 6.6. Secrets Management

- Hiện trạng: default secret trong `application.properties` + `docker-compose.yml`
  (⚠ rủi ro CAO — xem P0.1).
- Đề xuất: bắt buộc biến môi trường (`${VAR:?required}`), secret store (Vault/SSM/…),
  rotate `JWT_SECRET`, `RAG_SERVICE_API_KEY`, provider key mã hoá AES-GCM (đã có
  `APP_SECURITY_CREDENTIAL_KEY`).

### 6.7. Health Checks

- `rag-service`: `/api/v1/health/liveness`, `/api/v1/health/readiness` (compose
  healthcheck dùng readiness `status=ready`).
- `backend`: `GET /api/health`.
- Đề xuất: backend healthcheck trong compose; readiness phải kiểm tra DB + RAG
  reachability (không chỉ process sống); MCP server health endpoint (HTTP mode).

---

## 7. Detailed Explanation — Luồng chính

### 7.1. User Login (Sequence)

```mermaid
sequenceDiagram
  autonumber
  participant U as User (Browser)
  participant FE as Frontend
  participant BE as Backend
  participant DB as PostgreSQL
  participant MAIL as SMTP Mail
  U->>FE: nhập email/password
  FE->>BE: POST /api/auth/login
  BE->>DB: find User + verify BCrypt
  BE->>BE: JwtTokenService.issue + issueRefresh
  BE-->>FE: { accessToken, refreshToken, user }
  FE->>FE: localStorage rag_session/token/refresh_token
  Note over FE,BE: 401 khi token hết hạn
  FE->>BE: POST /api/auth/refresh {refreshToken}
  BE->>BE: verifyRefresh + rotate
  BE-->>FE: accessToken mới
  alt OTP đăng ký
    FE->>BE: POST /api/auth/send-otp
    BE->>MAIL: gửi OTP
    FE->>BE: POST /api/auth/verify-otp
  end
```

### 7.2. Create Workspace

```mermaid
sequenceDiagram
  participant U as User
  participant FE as Frontend
  participant BE as Backend (AcademyProjectController)
  participant DB as PostgreSQL
  U->>FE: mở Home / tạo notebook
  FE->>BE: POST /api/academy/projects (Bearer JWT)
  BE->>DB: insert Project (workspace)
  BE-->>FE: {success, data: project}
  FE->>FE: set workspace, navigate /sources
```

### 7.3. Upload Document + Ingestion + Job Status (combined sequence)

```mermaid
sequenceDiagram
  autonumber
  participant FE as Frontend
  participant BE as Backend
  participant DB as PostgreSQL
  participant RS as RAG Service
  participant Q as DurableIngestQueue/Worker
  participant AI as LLM/Embedding
  participant V as Vector/BM25

  FE->>BE: POST /api/documents/upload (multipart, JWT)
  BE->>BE: lưu original binary + tạo Document metadata
  BE->>RS: POST /api/v2/documents/upload (legacy combined upload+enqueue; X-API-Key + principal)
  RS->>RS: ghi staging copy, validate và hash/dedup
  RS->>BE: register/synchronize RAG catalog + source reference
  RS->>Q: yêu cầu Spring-owned job được worker xử lý
  RS->>BE: cập nhật liên kết document/job
  RS-->>BE: 202 {job_id, document_id, status=queued}
  BE-->>FE: response legacy gồm document + job/status
  Note over BE,RS: Target: staging copy được cleanup; worker đọc original qua immutable shared object key.
  loop Client polls
    FE->>BE: GET /api/documents/{id}/ingest-status
    BE-->>FE: status + progress
    BE->>RS: GET /api/v2/documents/{id}/status (optional)
    RS->>BE: get_document + queue.get_job
    RS-->>BE: {status, progress, total_chunks}
  end
  Q->>Q: worker reserve_next_job
  Q->>RS: parse + chunk
  RS->>BE: replace_chunks (/api/rag/documents/{id}/chunks)
  RS->>AI: embed chunks
  RS->>V: index BM25 + vector
  RS->>BE: mark_succeeded(job) + set_status ready
```

### 7.4. RAG Chat (Sequence)

```mermaid
sequenceDiagram
  autonumber
  participant FE as Frontend
  participant BE as Backend
  participant RS as RAG Service
  participant R as HybridRetriever (BM25+vector+rerank)
  participant BE2 as Backend internal
  participant AI as LLM Provider

  FE->>BE: POST /api/study/sessions/{id}/messages (JWT)
  BE->>BE: lưu user message; check session/workspace
  BE->>RS: POST /api/v1/chat/completions (X-API-Key + principal)
  RS->>BE2: GET /api/internal/rag/providers/resolve (credential)
  RS->>AI: (tuỳ provider) resolve model
  RS->>R: search(query, workspaceId, documentIds)
  R-->>RS: candidate chunks + scores
  RS->>AI: RAGWorkflow: rewrite → retrieve → grade → generate
  AI-->>RS: answer tokens
  RS->>R: citations (doc/chunk/page/score/snippet)
  RS-->>BE: {answer, citations, provider, model, usage}
  BE->>BE: lưu assistant message + usage
  BE-->>FE: StudyWorkspaceResponse (message + citations)
  Note over RS,FE: Stream: POST /api/v1/chat/stream SSE event metadata/token/citations
```

### 7.5. Job Status Tracking (state)

```mermaid
stateDiagram-v2
  [*] --> queued: upload v2 (202)
  queued --> processing: worker reserve
  processing --> ready: index xong (done)
  processing --> failed: lỗi parse/embed
  processing --> needs_ocr: PDF không text
  queued --> deleted: xoá document
  processing --> queued: recover orphaned (timeout)
  failed --> queued: retry (max_attempts)
  ready --> deleted: xoá document
  needs_ocr --> queued: upload lại bản có text/OCR
```

---

## 8. Design Decisions (tóm tắt — chi tiết ở `02_ARCHITECTURE_DESIGN.md` & ADR)

| ID | Quyết định | Loại |
| --- | --- | --- |
| D1 | Giữ 4 tiến trình hiện có; không thêm message broker ở phase này | REUSE |
| D2 | Backend là source-of-truth catalog; RAG Service là stateless-ish pipeline | REUSE |
| D3 | Giao tiếp chính là REST (sync) + SSE cho chat/agent; không dùng WebSocket | REUSE |
| D4 | Job ingest: poll `RagIngestJob` (backend) + `reserve_next_job` (queue) — async theo `POST /api/v2/documents/upload` | REUSE/EXTEND |
| D5 | Vector store phải cấu hình được (Qdrant ngoài) — in-memory chỉ cho dev | EXTEND |
| D6 | Core tách khỏi MCP/Plugin bằng interface; MCP tắt mặc định | REFACTOR |
| D7 | Chuẩn hoá principal + workspace guard bắt buộc ở RAG Service | REFACTOR |
| D8 | Tách worker ingest khỏi API process khi scale (đề xuất) | CREATE/EXTEND |

---

## 9. Risks & Open Questions (điểm cần xác nhận)

1. **Chủ sở hữu upload file:** hiện cả backend `APP_STORAGE_UPLOAD_DIR` và rag
   `UPLOAD__DIRECTORY`; chốt ai là owner, có chuyển S3 không.
2. **Chat stream:** backend hiện `StudyController` trả JSON
   (`StudyWorkspaceResponse`); rag có `/chat/stream` SSE — chốt backend có relay SSE
   tới FE hay FE gọi rag gián tiếp (hiện không được phép).
3. **MCP bật mặc định hay không** cho môi trường dev; mcp-server có đưa vào compose
   profile không.
4. **Vector DB:** Qdrant trong compose hay external (ảnh hưởng D5, deployment).
5. **Worker tách riêng:** chấp nhận thêm process/container thứ tư cho rag hay giữ
   in-process ở phase này.
6. **Contract & versioning:** chốt v1/v2 cho rag, deprecation v1 upload.
7. **Workspace isolation:** bật `require_principal=true` ngay (breaking với
   mcp-server nếu thiếu header) hay theo lộ trình.

---

## 10. Acceptance Criteria

- [ ] Đồ thị System Context + Container dựng bằng Mermaid, khớp 4 tiến trình và
      store thực tế.
- [ ] Mọi container có bảng responsibility/input/output/dependency/ownership/
      protocol/failure handling.
- [ ] 5 sequence diagram (Login, Workspace, Upload, Ingestion+Status, RAG Chat)
      dùng đúng endpoint thật (`/api/**`, `/api/v1/**`, `/api/v2/**`).
- [ ] Core tắt MCP/Plugin vẫn chạy: mô tả rõ điều kiện (`McpSettings.enabled=false`).
- [ ] Deployment local/compose/prod có nêu rõ khác biệt (Qdrant, S3, Redis, worker).
- [ ] Danh sách ADR + câu hỏi cần xác nhận ghi rõ.
