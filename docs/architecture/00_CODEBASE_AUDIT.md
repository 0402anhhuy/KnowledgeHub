# 00 — CODEBASE AUDIT (P0.1)

**Ngày:** 28/12/2026 · **Phương pháp:** đọc trực tiếp source + cấu hình, không chạy
build/test, không sửa code.
**Nguồn đối chiếu nền:** `README.md`, `SOURCE_STRUCTURE.md`, `PHASE_0_PLATFORM_AUDIT.md`
(gốc repo), `docker-compose.yml`, `pom.xml`, `package.json`, `requirements.txt`,
`pyproject.toml`, `settings.yaml`, `application.properties`.

> Mọi kết luận quan trọng đều kèm đường dẫn file. Chỗ chưa kiểm chứng bằng runtime
> được đánh dấu `UNKNOWN` hoặc ghi rõ giả định.

---

## 1. Executive Summary

RAG_HUB hiện là **một monorepo 4 tiến trình** (React/Vite, Spring Boot, FastAPI,
Node MCP) chạy chung một PostgreSQL và một bộ cấu hình `.env`, với vòng đời phát
triển **đã đi xa hơn bản "RAG chatbox" mô tả trong README**:

- **Core RAG** (ingest → chunk → BM25 + vector → hybrid retrieve → rerank → RAG
  chat có citation → agent graph rewrite/retrieve/grade/generate/fallback) đã
  **hiện thực một phần lớn** trong `rag-service/`. Đây là phần trưởng thành nhất.
- **Backend Spring** đã có auth (JWT), workspace/project, documents, chat session,
  Studio tools, provider catalog/user settings, MCP token, analytics — nhưng
  **nhiều cấu hình bảo mật đang ở mức "dev"** (secret hard-code, nhiều permitAll,
  filter tự viết JSON lỗi tay).
- **MCP**: có *MCP server* (Node) phục vụ client ngoài và *MCP client* (Python
  `McpManager`) đã được nối vào agent tool loop (`mcp__<server>__<tool>`), nhưng
  **MCP settings đang tắt mặc định**.
- **Dữ liệu & hạ tầng**: PostgreSQL + BM25 file + vector store in-memory/Qdrant +
  uploads filesystem local. **Không có Qdrant/Redis/S3/MinIO nào trong
  `docker-compose.yml`** dù đã có code hỗ trợ.
- **Chưa có**: Plugin Registry, Knowledge Graph (phân biệt Agent Graph), Audit Log,
  structured logging/tracing cho backend, CI/CD, test cho frontend.

**Kết luận tổng:** nền tảng cốt lõi có thể tái sử dụng, nhưng trước khi mở rộng
cần **đóng các lỗ hổng Phase 0** (secret, auth fail-open, contract/error, đa nguồn
dữ liệu), sau đó mới thiết kế Provider Abstraction / Job Processing / Plugin.

---

## 2. Repository Structure

### 2.1. Root

```text
RAG_Hub/
├── README.md · RAG_HUB_Design_Directions.md · PHASE_0_PLATFORM_AUDIT.md · SOURCE_STRUCTURE.md
├── docker-compose.yml                    # postgres + rag-service + spring-backend
├── .env.example · .gitignore
├── docs/architecture/**                  # bộ tài liệu kiến trúc (đang tạo)
├── backend/                              # Spring Boot 3.4.5, Java 21
├── rag-service/                          # FastAPI, Python >=3.11
├── mcp-server/                           # Node MCP server (SDK)
└── frontend/                             # React 19 + Vite 8
```

**Không có** `.github/workflows`, `.gitlab-ci.yml`, `Makefile` ở root, hay thư mục
CI/CD → **chưa có CI/CD** (`Get-ChildItem -Force` root + kiểm tra `.github`).

### 2.2. Backend (`backend/`)

- `pom.xml` — Spring Boot parent `3.4.5`, Java `21`.
- `Dockerfile` — multi-stage Maven build → `eclipse-temurin:21-jre`.
- `sprint3_provider_model.sql` — script SQL tham khảo (không phải migration tự động).
- `src/main/resources/application.properties` — cấu hình datasource/mail/JWT/rag-service/provider.
- `src/main/java/com/knowledgehub/`:
  - `controller/` (13 file, gồm `academyhub/`), `common/` (`ApiResponse`, `ApiExceptionHandler`, controllers health), `config/` (`SecurityConfig`, JWT props), `dto/`, `entity/`, `mapper/`, `rag/` (`RagServiceClient`, `RagController`), `repository/`, `security/` (5 file), `service/interfaces|impl`.
- Test: `backend/src/test/` có JUnit test (xem §2.6).

### 2.3. RAG Service (`rag-service/`)

- `pyproject.toml`, `requirements.txt`, `Dockerfile` (`python:3.12-slim`), `Dockerfile.preview`, `docker-compose.yml` riêng.
- `config/settings.yaml` + `config/settings.py` (Pydantic Settings, tiền tố nhóm `APP__`, `LLM__`, `SECURITY__`…).
- `app/api/v1/{router,health,observability,chat,agent,documents,retrieval,study}.py`, `app/api/v2/{router,documents}.py`.
- `app/core/` (security, principal, errors, logging, middleware, metrics, ratelimit, backend_client, context, runtime, quality, rollout, provider_errors, upload_policy).
- `app/mcp/client.py` — MCP client bridge (stdio/http).
- `app/rag/` — ingestion, ingest_service (DurableIngestQueue), ingest_worker, loaders, doc_parsing, splitters, heading_chunker, hashing, tokenization, embedding_cache, provider_config, llm_resolver, openrouter_models, source_import, tool_types, types + `factories/`, `retrievers/`, `stores/`, `graph/`.
- `app/agent/{runner,tools}.py`, `app/schemas/common.py`, `app/skills/{catalog,loader}.py`, `app/eval/`, `app/operations/`.
- `tests/` — pytest.

### 2.4. MCP Server (`mcp-server/`)

`package.json`, `README.md`, `src/{index,http,server,config,api,tools,prompts,connectors}.js`, `test/{connectors,tools}.test.js`.

### 2.5. Frontend (`frontend/`)

`package.json`, `vite.config.js` (alias `@` → `./src`), `public/`, `src/{main.jsx, app/, api/, lib/, hooks/, context/, components/, features/, pages/, styles/}`.

### 2.6. Test / CI / Docs

| Khu vực | Kết quả |
| --- | --- |
| `backend/src/test` | Có JUnit tests (auth, rag client, services/controllers) |
| `rag-service/tests` | Nhiều file pytest (context, retrieval, ingest, agent, mcp client, security, rate limit, error) |
| `mcp-server/test` | `node --test` (InMemoryTransport + fake fetch) |
| `frontend` | **Không có** test (`*.test.js`/`*.spec.js` — không tìm thấy) |
| CI/CD | **Không có** |
| Docs | `README.md` root, `rag-service/docs/README.md`, `rag-service/app/rag/graph/README.md`, `mcp-server/README.md`, bộ `docs/architecture/`. |

---

## 3. Technology Stack (đã xác minh version)

| Layer | Technology | Version | Usage | Status |
| --- | --- | --- | --- | --- |
| Frontend | React + React DOM | `^19.2.8` | UI | IMPLEMENTED |
| Frontend | React Router DOM | `^7.11.0` | routing | IMPLEMENTED |
| Frontend | Vite | `^8.2.0` | build/dev | IMPLEMENTED |
| Frontend | three | `^0.187.0` | Galaxy 3D | IMPLEMENTED |
| Frontend | gsap | `^3.15.0` | animation | IMPLEMENTED |
| Frontend | react-pdf / docx-preview / xlsx / jszip | `^11.0.0` / `^0.4.1` / `^0.18.5` / `^3.10.2` | preview tài liệu | IMPLEMENTED |
| Frontend | oxlint | `^1.75.0` | lint | IMPLEMENTED |
| Backend | Spring Boot (parent) | `3.4.5` | web/security/JPA/validation/mail | IMPLEMENTED |
| Backend | Java | `21` | runtime | IMPLEMENTED |
| Backend | PostgreSQL driver | runtime (parent-managed) | JPA datasource | IMPLEMENTED |
| Backend | Lombok | parent-managed | boilerplate | IMPLEMENTED |
| Backend | `reactive-streams` | parent-managed | SSE/stream (khai báo tường minh) | PARTIALLY_USED (xem §5) |
| RAG Service | Python | `>=3.11,<3.14` (Docker `3.12-slim`) | runtime | IMPLEMENTED |
| RAG Service | FastAPI | `>=0.115,<1` | API | IMPLEMENTED |
| RAG Service | Pydantic Settings | `>=2.6,<3` | config | IMPLEMENTED |
| RAG Service | uvicorn[standard] | `>=0.30,<1` | ASGI server | IMPLEMENTED |
| RAG Service | pypdf / python-docx / openpyxl / python-pptx / PyYAML | `>=5,<7` / `>=1.1,<2` / `>=3.1,<4` / `>=1.0,<2` / `>=6,<7` | parse tài liệu / config | IMPLEMENTED |
| RAG Service | markitdown[docx,pptx,xlsx] | `>=0.1,<1` | Office → markdown | IMPLEMENTED (requirements) |
| RAG Service | liteparse | `>=0.7,<1` | PDF → markdown | IMPLEMENTED (requirements) |
| RAG Service | pymupdf, rapidocr-onnxruntime, faster-whisper, yt-dlp | `>=1.24,<2`, `>=1.3,<2`, `>=1.0,<2`, `>=2024.1` | OCR / audio / YouTube | PARTIALLY (import tuỳ chọn) |
| RAG Service | redis | `>=5,<7` | rate-limit store | PARTIALLY (tuỳ cấu hình) |
| RAG Service | qdrant-client / faiss-cpu (optional extra) | `>=1.10,<2` / `>=1.11,<2` | vector store | PARTIALLY (không cài trong Docker) |
| RAG Service | sentence-transformers (optional extra) | `>=3.0,<5` | embedding/rerank local | EXPERIMENTAL / optional |
| MCP Server | Node.js | `>=20` | runtime | IMPLEMENTED |
| MCP Server | @modelcontextprotocol/sdk | `^1.32.3` | MCP protocol | IMPLEMENTED |
| MCP Server | express | `^5.2.1` | HTTP mode | IMPLEMENTED |
| MCP Server | zod | `^3.25.0` | schema tool | IMPLEMENTED |
| Database | PostgreSQL | `16-alpine` (compose) | catalog backend | IMPLEMENTED |
| Vector DB | in-memory (default) / Qdrant (optional) | — | `rag_service` | PARTIALLY (Qdrant chưa có service trong compose) |
| Object Storage | filesystem local (backend `APP_STORAGE_UPLOAD_DIR` + rag `UPLOAD__DIRECTORY`) | — | upload | IMPLEMENTED (nhưng là local disk, chưa S3) |
| Queue | in-process `DurableIngestQueue` + backend `RagIngestJob` | — | ingest async | IMPLEMENTED (file/DB-backed, không broker) |
| Cache | embedding cache SQLite | — | embedding cache | IMPLEMENTED |
| Deployment | Docker + Docker Compose | `postgres:16-alpine`, `maven:3.9.9-eclipse-temurin-21`, `eclipse-temurin:21-jre`, `python:3.12-slim` | 3 service | IMPLEMENTED (chưa có mcp-server, frontend, qdrant, redis, minio) |

---

## 4. Service Architecture

### 4.1. Sơ đồ tổng thể

```mermaid
flowchart TB
  subgraph Client["Clients"]
    FE["Frontend React/Vite :5173"]
    MCPC["MCP Client (Claude/Cursor/Inspector)"]
  end
  subgraph Core["RAG_HUB Core (docker compose)"]
    BE["spring-backend :8080"]
    RS["rag-service :8001->8000"]
    PG[("PostgreSQL :5432")]
  end
  subgraph Ext["External / Optional"]
    LLM["LLM Providers: OpenRouter/Groq/HF/mock"]
    VS["Vector store: in-memory / Qdrant"]
    MCPN["mcp-server (Node, not in compose)"]
  end
  FE -->|"HTTP Bearer JWT (/api/**)"| BE
  BE -->|"HTTP /api/v1,/v2 X-API-Key + X-User-Id/X-User-Workspaces"| RS
  RS -->|"HTTP /api/internal/rag/providers/resolve X-API-Key"| BE
  BE -->|"JPA"| PG
  RS -->|"embedding/LLM HTTP"| LLM
  RS -->|"vector"| VS
  MCPC -->|"stdio / HTTP Bearer rhmcp_"| MCPN -->|"HTTP /api/**"| BE
```

### 4.2. Frontend (React)

- **Main responsibilities:** UI Chat (SSE), Sources (upload/preview), Galaxy (3D
  graph), Home (notebook), Auth (login/register/OTP), Settings (MCP tokens).
- **Entry:** `frontend/src/main.jsx` → `app/App.jsx` (routes) → `app/ChatboxApp.jsx`
  (shell/sidebar/tab).
- **API layer:** `src/api/client.js` (fetch + `Authorization: Bearer` + refresh 401
  → retry, `SESSION_EXPIRED_EVENT`), `config.js` (`VITE_API_URL`, default
  `http://localhost:8080/api`).
- **Session:** `src/lib/session.js` (`localStorage`: `rag_session`, `token`,
  `refresh_token`).
- **Features:** `auth/`, `home/` (KnowledgeUniverse 3D + cards), `sidebar/`,
  `chatbox/conversations/` (Conversation, ResearchTrace, RetrievedChunks,
  StudyModals), `chatbox/documents/` (Documents, preview PDF/PPTX/DOCX/XLSX),
  `galaxy/GalaxyView.jsx`, `settings/McpTokensModal.jsx`.
- **External deps:** three, gsap, react-pdf, docx-preview, xlsx, jszip, lucide-react.
- **Limitations:** không test; không có global state cho streaming/session ngoài
  context; preview desktop-heavy; không có route bảo vệ ở client là the only
  defense? (Cần kiểm tra route guard — hiện App/App.jsx + session check; xem Open Questions).

### 4.3. Backend (Spring Boot)

- **Main responsibilities:** auth (JWT + refresh), user, workspace/project
  (Academy), document catalog + upload/preview/download/delete, study session +
  message (SSE proxy tới rag-service), Studio tools, notes, provider catalog +
  user provider settings, MCP token (PAT), skills proxy, RAG catalog nội bộ cho
  rag-service, analytics.
- **Entry:** `KnowledgeHubApplication` (main), `config/SecurityConfig` (filter chain).
- **Controllers (13):** `AuthController`, `UserController`,
  `UserSettingsController`, `StudyController`,
  `ProviderCatalogController`, `RagCatalogController`,
  `RagIngestJobController`, `RagStudioController`, `SkillController`,
  `McpTokenController`, `InternalProviderController`,
  `academyhub/AcademyProjectController`, `academyhub/AcademyDocumentController`;
  `common/HealthController`, `rag/RagController`, `rag/DocumentRagController` (đang
  comment out).
- **Security:** `JwtTokenService` + `JwtAuthenticationFilter`,
  `McpTokenService` + `McpTokenAuthenticationFilter`, `RagServiceApiKeyFilter`,
  `InternalTokenVerifier`.
- **DB:** PostgreSQL qua Spring Data JPA (`ddl-auto=update` mặc định), entity catalog.
- **RAG communication:** `rag/RagServiceClient` (RestClient + `java.net.http.HttpClient`
  cho SSE stream agent, retry 2 lần cho 5xx/connect).
- **Limitations:**
  - `ApiExceptionHandler` chỉ 5 handler, JSON `{error}` không code, không request_id.
  - `RagServiceClient` phụ thuộc `Map<String,Object>` thay vì typed DTO; 7 overload
    `sendMessage` (API surface cồng kềnh).
  - `RagController` (`/api/rag/**`) + `/api/internal/**` → `permitAll` trong
    `SecurityConfig` (xem §9).
  - `application.properties` hard-code default secrets (§9, §7).

### 4.4. RAG Service (FastAPI)

- **Main responsibilities:** ingest pipeline (queue/worker/parse/chunk/embed/index),
  hybrid retrieval (BM25 + vector + rerank), RAG chat (citations), agent workflow,
  study generation (flashcards/exam/compare), skills, health/readiness,
  observability, provider config client, MCP client bridge, source import
  (URL/YouTube), eval.
- **Entry:** `app/main.py::create_app()` + lifespan dựng:
  `WorkGate` → `BackendRegistry` → `DurableIngestQueue` → `BM25Index` →
  `EmbeddingFactory`/`EmbeddingCache` → `create_vector_store` →
  `DocumentIngestWorker` → `HybridRetriever` → `ProviderConfigClient` →
  `McpManager`; mount `/api/v1` + `/api/v2`.
- **API v1:** `documents` (`POST /documents/upload`, `POST /documents/import-url`,
  `GET /documents`, `GET /documents/jobs/{job_id}`, `DELETE /documents/{id}`),
  `retrieval` (`POST /retrieval/search`), `chat` (`POST /chat/completions`,
  `POST /chat/stream`), `agent` (`GET /skills`, `POST /agent/stream` SSE),
  `study` (`/study/compare`, `/study/flashcards`, `/study/exams`), `health`
  (`/health/liveness|readiness`), `observability` (`/metrics`).
- **API v2:** `POST /documents/upload` (async 202), `GET /documents/{document_id}/status`,
  `GET /documents`.
- **Auth:** `require_api_key` (X-API-Key) gắn ở router-level cho documents/retrieval/
  chat/agent/study; `principal.py` đọc `X-User-Id`/`X-User-Workspaces` (tuỳ chọn,
  `SECURITY__REQUIRE_PRINCIPAL=false` mặc định).
- **Stores:** BM25 file (`BM25__PERSIST_PATH`), vector store in-memory/Qdrant/FAISS,
  embedding cache SQLite, uploads dir, skills dir.
- **LLM/Embedding:** factories (mock/openrouter/groq/huggingface), `provider_config`
  gọi ngược backend `/api/internal/rag/providers/resolve`, cache TTL.
- **Limitations:**
  - Default embedding `dummy` → chất lượng retrieval thấp nếu chưa cấu hình.
  - `McpSettings.enabled=false` mặc định.
  - Qdrant/FAISS là optional dependency, không có trong Dockerfile base → chạy
    container dùng in-memory (mất khi restart) nếu không bật backend khác.
  - `app/operations/` chỉ có README; `app/eval` chạy tay.

### 4.5. MCP Server (Node.js)

- **Main responsibilities:** expose RAG_Hub capabilities (notebook, sources, search,
  chat, study, import connectors) qua MCP cho client ngoài; hỗ trợ stdio + HTTP
  stateless.
- **Entry:** `src/index.js` (stdio), `src/http.js` (HTTP 127.0.0.1:8787),
  `src/server.js` (register tools/resources/prompts).
- **Tools (13):** `list_notebooks`, `list_sources`, `search_sources`,
  `ask_notebook`, `get_document`, `add_url_source`, `generate_study_set`,
  `get_study_progress`, `save_note`, `youtube_playlist_import`,
  `obsidian_import_vault`, `drive_import_folder`, `notion_import_page`.
- **Auth:** token `rhmcp_...` từ header `Authorization: Bearer`, forward sang backend.
- **Config env:** `RAG_HUB_API_URL`, `RAG_HUB_MCP_TOKEN`, `RAG_HUB_NOTEBOOK_ID`,
  `RAG_HUB_OBSIDIAN_VAULT`, `RAG_HUB_GOOGLE_ACCESS_TOKEN`, `RAG_HUB_NOTION_TOKEN`,
  `RAG_HUB_MCP_HTTP_HOST/PORT`.
- **Limitations:** không nằm trong `docker-compose.yml`; connector cần token ngoài;
  test mock.

### 4.6. Python MCP Client (`rag-service/app/mcp/client.py`)

- `McpManager` từ `McpSettings` (enabled=false mặc định), hỗ trợ `_StdioSession`
  (subprocess JSON-RPC line) và `_HttpSession` (POST streamable HTTP), tiền tố
  tool `mcp__<server>__<tool>`, `max_tools=24`, discovery `tools/list`.
- Được gắn vào `ToolContext.mcp_manager` (`app/agent/tools.py`) để agent loop gọi
  tool ngoài; có `agent/tools.py` sandbox filesystem (read/write/edit/glob/grep)
  nhưng **không có shell tool**.
- **Limitations:** default tắt; ít test integration thực; timeout/lỗi server ngoài
  được map sang `McpClientError`.

---

## 5. Existing Feature Matrix

| Feature | Status | Evidence / Ghi chú |
| --- | --- | --- |
| Authentication | **IMPLEMENTED** | `AuthController` (login/register/refresh/send-otp/verify-otp/me), `JwtTokenService`, `JwtAuthenticationFilter`, frontend `api/client.js` refresh |
| Authorization | **PARTIALLY_IMPLEMENTED** | `ROLE_*` + `/api/admin/**` hasRole; MCP scope `allowedScopes`; **chưa có permission model cho workspace/tool**; nhiều route `/api/rag/**`, `/api/internal/**` permitAll |
| Workspace Management | **IMPLEMENTED** | `academyhub/AcademyProjectController` (`/api/academy/projects`), `AcademyDocumentController`; frontend HomePage/create notebook |
| Document Management | **IMPLEMENTED** | `AcademyDocumentController` (`/api/documents`): `POST /upload`, `POST /import-url`, `POST`, `GET /{id}`, `GET`, `GET /{id}/download`, `GET /{id}/preview`, `GET /{id}/ingest-status`, `PATCH /{id}`, `DELETE /{id}`; frontend `Documents.jsx` |
| Document Ingestion | **IMPLEMENTED** | `rag-service` `DurableIngestQueue` + `DocumentIngestWorker`, v2 async (202) + `/documents/{id}/status`; backend `RagIngestJob` |
| Parsing | **PARTIALLY_IMPLEMENTED** | pypdf / markitdown / liteparse / docx / pptx / openpyxl; OCR (`rapidocr`), audio (`faster-whisper`), YouTube (`yt-dlp`) import tuỳ chọn — cần xác nhận đường chạy thực tế |
| Chunking | **IMPLEMENTED** | `heading_chunker.py`, `splitters.py`, `ingestion.py` |
| Embedding | **PARTIALLY_IMPLEMENTED** | `EmbeddingFactory` (dummy default), `EmbeddingCache`, provider openai/hf/sentence-transformers optional |
| Vector Indexing | **PARTIALLY_IMPLEMENTED** | `stores/{in_memory,qdrant_store,faiss_store}`, default in-memory; Qdrant/FAISS optional và không có service compose |
| BM25 Retrieval | **IMPLEMENTED** | `app/rag/retrievers/bm25.py`, `BM25Index` with `persist_path`, `strip_diacritics`, `expand_compounds` |
| Hybrid Retrieval | **IMPLEMENTED** | `HybridRetriever.search` (dense + sparse, filters workspace/document) |
| Reranking | **PARTIALLY_IMPLEMENTED** | `create_reranker(RerankerSettings)`, `retrievers/reranker.py`; phụ thuộc optional `sentence-transformers` / cấu hình |
| RAG Chat | **IMPLEMENTED** | `chat.py` (`POST /api/v1/chat/completions`, `POST /api/v1/chat/stream`), `RAGWorkflow` (`prepare`/`run` + `nodes.*` + `build_citations`); backend `StudyController` proxy |
| Agent Graph | **IMPLEMENTED** | `app/rag/graph/workflow.py` (`RAGWorkflow`: rewrite → retrieve → rerank → grade → generate/fallback; `_RewriteCache`, `max_rewrite_retries`, `grade_batch`), `app/rag/graph/nodes.py`, `app/agent/runner.py`, `app/agent/tools.py` sandbox |
| MCP Integration | **PARTIALLY_IMPLEMENTED** | MCP server Node (13 tool) + MCP client Python (`McpManager`) đã nối vào agent tool loop, nhưng `McpSettings.enabled=false` mặc định; mcp-server chưa vào compose |
| Provider Configuration | **IMPLEMENTED** | `ProviderCatalogController`, `UserSettingsController`, `InternalProviderController`, `ProviderConfigClient`, `llm_resolver`; frontend Settings |
| Job Processing | **IMPLEMENTED (in-process)** | `DurableIngestQueue`, `DocumentIngestWorker`, `RagIngestJob`, `INGEST__WORKER_ENABLED`; không dùng broker ngoài |
| Logging & Monitoring | **PARTIALLY_IMPLEMENTED** | rag-service: JSON logging + request_id + redaction + `/metrics`; backend: chưa có structured logging/actuator/tracing; frontend: Toast |

---

## 6. Dependency Analysis

### 6.1. Service dependency

- `frontend → backend`: HTTP REST + SSE (`/api/study/sessions/{id}/messages`,
  `/api/agent/stream` proxy).
- `backend → rag-service`: `RagServiceClient` (`RestClient` + JDK `HttpClient` cho
  SSE): `/api/v1/{chat/completions,retrieval/search,documents/*,study/*,health/*,
  skills,agent/stream}` + `/api/v2/documents/{upload,status}`.
- `rag-service → backend`: `BackendRegistry` (`/api/rag/**` X-API-Key) +
  `ProviderConfigClient` (`/api/internal/rag/providers/resolve` X-API-Key).
- `mcp-server → backend`: HTTP `/api/**` Bearer `rhmcp_...`.
- `rag-service → LLM providers`, `rag-service → vector store`.

### 6.2. Module / circular / coupling

- **Circular service dependency:** backend ⇄ rag-service (hai chiều). Đây là
  **circular ở mức service**, hiện chấp nhận được nhưng cần giám sát: backend gọi
  rag cho mọi thao tác AI; rag gọi ngược backend cho catalog + provider resolve.
- **Tight coupling:**
  - `RagServiceClient` truyền/nhận `Map<String,Object>` → contract ngầm, dễ vỡ khi
    rag-service đổi field.
  - `AcademyDocumentController/DocumentServiceImpl` gọi đồng bộ `indexDocumentAsync`
    rồi phụ thuộc poll `documentStatus` (v2) — luồng trạng thái trải hai service.
  - Frontend `client.js` + `session.js` kết nối chặt localStorage.
- **Duplicate implementations:**
  - Hai đường upload: v1 `/api/v1/documents/upload` (sync) và v2
    `/api/v2/documents/upload` (async 202) — backend dùng v2, v1 vẫn còn.
  - `RagController` (`/api/rag`) và `DocumentRagController` (comment out).
  - MCP hai phía (server Node + client Python) là bổ sung, không trùng chức năng.
- **Unnecessary / questionable dependencies:**
  - backend `reactive-streams` (dependency trực tiếp) — SSE đang dùng JDK
    `HttpClient` + `Stream<String>`, không cần reactive-streams (xem Open Questions).
  - `the` `python-docx/openpyxl/python-pptx` khai báo cả `requirements.txt` lẫn
    `pyproject.toml`; `liteparse/markitdown/rapidocr/faster-whisper/yt-dlp` chỉ
    trong requirements (không nằm trong pyproject optional) → dependency drift.
- **Framework lock-in:** Spring Security/JPA/Spring Web; FastAPI/Pydantic; MCP SDK.
  Đều là framework chuẩn, chấp nhận được; rủi ro chính là JPA `ddl-auto=update`.
- **Scalability bottlenecks:** vector store in-memory mặc định (mất khi restart,
  không share giữa instance); ingest worker chạy trong process API (một instance);
  rate limit memory mặc định; upload local disk; BM25 file local (per-instance).

---

## 7. Architecture Gap Analysis (đối chiếu định hướng)

| Trục | Hiện trạng | Gap |
| --- | --- | --- |
| Architecture | 4 tiến trình, backend ⇄ rag-service 2 chiều; ingest worker trong rag-service | Thiếu phân tách rõ "Core first" vs MCP/Plugin; chưa có contract/registry; worker nên tách khỏi API process khi scale |
| Domain boundaries | Catalog ở Postgres (backend); pipeline/queue/index ở rag-service; MCP token ở backend | Thiếu mapping tường minh document ↔ ingest-job ↔ chunk ↔ vector point; chưa có bounded context cho Knowledge Graph (Agent Graph ≠ Knowledge Graph) |
| Database | Postgres `ddl-auto=update`, mỗi entity tự sinh; chỉ 1 script tham khảo | Chưa có migration framework (Flyway/Liquibase), chưa có ERD thực, chưa có seed/dev data chuẩn |
| API contracts | REST + SSE; envelope `{success,message,data}` ở backend; rag trả `{success,error:...}` | Chưa có OpenAPI/spec tập trung, versioning `/api/v2` mới mở, `Map<String,Object>` không typed |
| Security | JWT + MCP PAT + X-API-Key; secret hard-code; nhiều permitAll; principal tuỳ chọn | Cần fail-closed, loại secret khỏi repo, permission model workspace/tool, CORS chặt, audit |
| Provider abstraction | `ProviderConfigClient`, `llm_resolver`, factories (mock/openrouter/groq/hf) | Lưu key mã hoá còn ở dev seed; không có API interface chung cho LLM/embedding/reranker ở backend; embedding default dummy |
| Job processing | `DurableIngestQueue` in-process + backend job | Chưa có broker/durable queue thật; chưa có idempotency/cancel/resume chuẩn; một worker |
| Observability | rag-service JSON log + request_id + metrics; backend thiếu | Chưa có tracing xuyên service (trace_id), chưa có metrics backend, chưa có audit log, chưa có dashboard |
| Testing | backend + rag-service + mcp-server có test; frontend không | Chưa có contract test giữa backend↔rag, e2e, load; coverage chưa đo |
| Deployment | docker-compose 3 service | Thiếu mcp-server, frontend, Qdrant, Redis, MinIO; không có CI/CD, không có env probes/k8s |

---

## 8. Reuse / Refactor / Extend / Create / Remove Matrix

| Decision | Component / File | Lý do |
| --- | --- | --- |
| **REUSE** | `rag-service/app/rag/{ingest_worker,ingest_service,retrievers,stores,graph}` | Core pipeline hoạt động, có test |
| **REUSE** | `backend/security/{JwtTokenService,McpTokenService,RagServiceApiKeyFilter}` | Đã có 3 cơ chế auth chạy |
| **REUSE** | `frontend/src/api/client.js` (refresh flow) | Ổn, đã gộp 401 |
| **REUSE** | `mcp-server/` (tools/prompts/connectors) | Đã có test + 13 tool |
| **REFACTOR** | `backend/.../RagServiceClient` | Typed DTO thay `Map<String,Object>`; gom overload `sendMessage`; tách stream client |
| **REFACTOR** | `backend/.../application.properties` | Loại default secrets; thêm profile dev/prod |
| **REFACTOR** | `rag-service/config/settings.yaml` | Bật `require_principal`, cấu hình Qdrant/Redis có điều kiện |
| **REFACTOR** | `backend/.../ApiExceptionHandler` | Error envelope + code + request_id thống nhất với rag-service |
| **EXTEND** | `backend/.../McpTokenAuthenticationFilter` | Thêm scope `multimodal`, `admin` tách biệt; audit hook |
| **EXTEND** | `rag-service/app/mcp/client.py` | Bật `McpSettings`, thêm server ngoài (ví dụ RAG-Anything), timeout/circuit breaker |
| **EXTEND** | `docker-compose.yml` | Thêm mcp-server (profile), frontend, Qdrant, Redis, MinIO |
| **CREATE** | `backend/.../audit/` | Audit log (user, plugin, tool, result) |
| **CREATE** | `rag-service/app/plugin/` hoặc `plugins/` (Phase 1+) | Plugin Registry/Manifest/Execution (chưa có) |
| **CREATE** | `rag-service/app/rag/knowledge_graph/` | Knowledge Graph tách biệt Agent Graph (chưa có) |
| **CREATE** | CI/CD workflow | Build/test/lint 3 service + frontend |
| **REMOVE** | `backend/.../rag/DocumentRagController` (commented out) | Dead code đang comment |
| **REMOVE** | `backend/pom.xml` `reactive-streams` (nếu xác nhận không dùng) | Dependency trùng/thừa |
| **REMOVE** | v1 `/api/v1/documents/upload` (khi v2 ổn định) | Tránh hai đường transfer song song (cần kế hoạch deprecation) |

---

## 9. Technical Risks

1. **Secret hard-code (CAO):** `application.properties` chứa default mật khẩu DB,
   Gmail app password, `JWT_SECRET`; `docker-compose.yml` chứa default
   `RAG_SERVICE_API_KEY`, `RAG_INTERNAL_TOKEN`, `JWT_SECRET`.
2. **Auth fail-open (CAO):** `RagServiceApiKeyFilter` nếu `rag.service.api-key`
   trống → cho qua; `SecurityConfig` `permitAll` cho `/api/rag/**`, `/api/internal/**`.
3. **Vector store in-memory mặc định (CAO cho production):** mất index khi restart,
   không chia sẻ nhiều replica; Qdrant không có trong compose.
4. **Ingest worker trong process API (TRUNG BÌNH):** chặn event loop / tài nguyên,
   một instance duy nhất, không có backpressure thật.
5. **Embedding `dummy` mặc định (TRUNG BÌNH):** retrieval kém nếu quên cấu hình;
   cần fail/validate rõ ở production.
6. **Contract ngầm backend↔rag (`Map<String,Object>`) (TRUNG BÌNH):** thay đổi
   field rag-service có thể âm thầm vỡ backend.
7. **Circular dependency backend⇄rag (TRUNG BÌNH):** khó scale/deploy độc lập, cần
   timeout/circuit breaker rõ ràng.
8. **Không có migration DB (TRUNG BÌNH):** `ddl-auto=update` rủi ro schema drift.
9. **Observability phân mảnh (TRUNG BÌNH):** không có trace_id xuyên service, backend
   không có structured log/metrics, không audit log.
10. **MCP mặc định tắt + không trong compose (THẤP–TRUNG BÌNH):** tính năng MCP
    khó bật/kiểm thử thực tế; cần cấu hình và healthcheck.
11. **Duplicate v1/v2 upload + dead code (THẤP):** nợ kỹ thuật, tăng bề mặt lỗi.
12. **Frontend không có test (THẤP–TRUNG BÌNH):** thay đổi UI dễ regression.

---

## 10. Recommended Design Priorities

| Thứ tự | Ưu tiên | Hành động | Loại |
| --- | --- | --- | --- |
| P0-1 | Loại secret khỏi repo + fail-closed auth | `REFACTOR` |
| P0-2 | Thống nhất error envelope + request_id + logging/tracing | `REFACTOR` |
| P0-3 | Contract API (OpenAPI/typed DTO) + deprecation v1 upload | `REFACTOR`/`CREATE` |
| P0-4 | Vector store bền (Qdrant) + Redis/rate-limit + object storage | `EXTEND` |
| P0-5 | Migration DB (Flyway) + ERD | `CREATE` |
| P1-1 | Tách ingest worker khỏi API process (job processing) | `REFACTOR` |
| P1-2 | Provider abstraction chặt (LLM/embedding/reranker) + validate prod | `REFACTOR`/`EXTEND` |
| P1-3 | MCP: bật + compose + audit scope | `EXTEND` |
| P1-4 | Audit log + permission model workspace/tool | `CREATE` |
| P1-5 | Plugin Registry/Manifest (sau khi có contract) | `CREATE` |
| P2 | Knowledge Graph tách Agent Graph; CI/CD; e2e test | `CREATE` |

---

## 11. Unresolved Questions

1. `backend/pom.xml` khai báo `reactive-streams` — có còn dùng thật ở đâu không
   (hay còn sót từ WebFlux)?
2. `rag-service/app/rag/*` dùng OCR/audio/YouTube (`rapidocr`, `faster-whisper`,
   `yt-dlp`) ở đường chạy nào (ingest file vs import-url)? Đã bật trong prod chưa?
3. `frontend/src/app/App.jsx` có route guard cho từng route (chat/sources/galaxy)
   hay chỉ `session` check trong `ChatboxApp`?
4. Vì sao `DocumentRagController` bị comment out — có kế hoạch khôi phục hay bỏ?
5. `RAGWorkflow` có được dùng cho mọi chat path (`/chat/completions` và `/chat/stream`)
   hay chỉ agent stream? (`chat.py` thấy `_make_workflow` — cần xác nhận ở runtime cho stream).
6. Đánh giá mức độ đầy đủ của `mcp-server` connectors (Drive/Notion/Obsidian) —
   token env và quyền truy cập thực tế?
7. `McpSettings` trong `settings.yaml` có sẵn server nào chưa (hay chỉ placeholder)?
8. Qdrant/FAISS: có dự định chạy trong compose hay ngoài? (ảnh hưởng P0-4)
9. Chuẩn observability mong muốn: OpenTelemetry hay chỉ log JSON + Prometheus?
10. Yêu cầu GDPR/PII cho tài liệu người dùng (OCR/audio lưu trữ bao lâu)?

---

## Kết thúc: 10 vấn đề kiến trúc cần ưu tiên giải quyết nhất

1. **Secret hard-code** trong `application.properties` / `docker-compose.yml` — loại bỏ ngay.
2. **Auth fail-open** (`/api/rag/**`, `/api/internal/**` permitAll; API key rỗng cho qua) — chuyển sang fail-closed.
3. **Vector store in-memory mặc định** (mất khi restart, không scale) — bắt buộc Qdrant/PG-vector cho production.
4. **Contract ngầm backend↔rag** (`Map<String,Object>`, overload `sendMessage`) — typed DTO + OpenAPI.
5. **Circular dependency backend⇄rag** + thiếu timeout/circuit breaker/observability xuyên service.
6. **Ingest worker chạy trong API process** — tách worker/queue, thêm idempotency/retry chuẩn.
7. **Không có migration DB** (`ddl-auto=update`) — thêm Flyway/Liquibase + ERD.
8. **Error contract & logging không thống nhất** (backend `{error}` vs rag envelope; không trace_id, không audit log).
9. **Embedding `dummy` mặc định & provider abstraction chưa chặt** — validate prod, interface chung, key mã hoá đúng.
10. **MCP/Plugin thiếu đường kích hoạt** (MCP tắt mặc định, mcp-server không compose; chưa có Plugin Registry) — cần contract + kích hoạt + audit trước khi mở rộng.
