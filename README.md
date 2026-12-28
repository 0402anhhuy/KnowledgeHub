# RAG Chatbox — legacy application snapshot

> **Lưu ý về phạm vi:** README này giữ lại hướng dẫn chạy và mô tả của bản ứng dụng RAG Chatbox tối giản. Nó không phải bản kiểm kê đầy đủ của repository KnowledgeHub hiện tại. Kiến trúc tổng thể, MCP server/client, agent, skills, ingestion và các quyết định Phase 0 được mô tả tại [`docs/architecture/README.md`](docs/architecture/README.md). Khi có khác biệt, dùng bộ tài liệu kiến trúc làm nguồn tham chiếu cho phạm vi toàn repository; các endpoint bên dưới vẫn là ghi chú về ứng dụng/legacy API và cần đối chiếu với API contract.

Bản tách riêng, tinh gọn của **RAG_Chatbot** — chỉ giữ lại phần *RAG chatbox*: một
notebook gồm **Chat** (hỏi đáp có trích nguồn + Studio tools) và **Sources**
(tải lên / xem trước / quản lý tài liệu).

Toàn bộ tầng AI được giữ nguyên: retriever + LLM + provider resolver, ingest tài
liệu, BM25 + vector store, citation.

## Kiến trúc

```
rag-chatbox/
├── backend/        Spring Boot 3.4 (Java 21) — auth, workspace, documents, notebook, RAG catalog
├── frontend/       React 19 + Vite — 2 màn hình: Chat và Sources
├── rag-service/    FastAPI — RAG pipeline + AI provider (LLM, embedding, reranker)
├── docker-compose.yml   postgres + rag-service + spring-backend
└── .env.example
```

Luồng chat:

```
Frontend ──JWT──▶ Spring backend ──/api/study/sessions/{id}/messages──▶ RagServiceClient
                        │                                                     │
                        │                                     rag-service (retrieve + LLM)
                        │                                                     │
                        └◀──────── citations + answer ◀──────────────────────┘
```

Spring giữ **catalog** (document, chunk, ingest job, session, note), rag-service giữ
**pipeline RAG** (chunk → embed → index → retrieve → generate). Khi cần khoá LLM của
project/user, rag-service gọi ngược lại Spring qua `/api/internal/rag/providers/resolve`.

## Hai màn hình

| Màn hình | Component | Chức năng |
| --- | --- | --- |
| **Chat** | `frontend/src/features/chatbox/conversations/Conversation.jsx` | Danh sách chat, sources panel (chọn nguồn, chọn tất cả, tìm web), Studio tools, ghi chú, hỏi đáp có citation |
| **Sources** | `frontend/src/features/chatbox/documents/Documents.jsx` | Upload tài liệu, tìm kiếm/lọc theo loại, preview PDF/DOCX/XLSX/PPTX/MD, tải về, xoá, hỏi AI về đoạn bôi đen |

Studio tools (chạy trong sidebar Chat, gọi `POST /api/study/sessions/{id}/studio`):
tổng quan tài liệu, thẻ ghi nhớ, bài kiểm tra, bản đồ tư duy, bản trình bày, bảng dữ liệu.
Catalog tool nằm trong DB và được seed lúc khởi động (`StudyToolSeeder`).

## Chạy local

### 1. Hạ tầng + AI service

```powershell
Copy-Item .env.example .env      # rồi chỉnh nếu cần
docker compose up -d --build postgres rag-service
```

- Postgres: `localhost:5432` (db `rag_chatbox`)
- rag-service: `http://localhost:8001` (health: `/api/v1/health/readiness`)

### 2. Backend

Cách A — trong compose (cần Docker):

```powershell
docker compose up -d --build spring-backend
```

Cách B — chạy trực tiếp để sửa code có reload (cần JDK 21 + Maven):

```powershell
$env:JWT_SECRET="change-me-local-development-jwt-secret-32"
$env:RAG_SERVICE_URL="http://localhost:8001"
Set-Location backend
mvn spring-boot:run
```

Backend: `http://localhost:8080` (health: `/api/health`).

### 3. Frontend

```powershell
Set-Location frontend
npm install
npm run dev
```

Mở `http://localhost:5173`, đăng ký tài khoản (hoặc đăng nhập), app tự tạo notebook
"My Notebook" cho tài khoản mới nên vào là chat được ngay.

## Cấu hình AI provider

- Mặc định `LLM_PROVIDER=mock`, `EMBEDDING_PROVIDER=dummy` → chạy offline, không tốn token.
- Muốn gọi LLM thật: đặt `PLATFORM_PROVIDER` / `PLATFORM_API_KEY` / `PLATFORM_MODEL`
  (và `PLATFORM_ENDPOINT_CODE` nếu provider cần base URL riêng), hoặc cấu hình key
  theo user/project qua `PUT /api/users/{userId}/settings/providers/{provider}`.
- Thứ tự resolve credential: **project → user → platform**. rag-service lấy kết quả
  này qua internal token, cache ngắn (`app.provider-cache-ttl`).
- Danh mục provider/model: `GET /api/providers/catalog`.

## API chính

| Nhóm | Endpoint |
| --- | --- |
| Auth | `POST /api/auth/register`, `/login`, `/refresh`, `/send-otp`, `/verify-otp`, `GET /api/auth/me` |
| Academy / Notebook | `GET/POST /api/academy/projects` (legacy project API; chưa kết luận quan hệ 1:1 với `Workspace`) |
| Sources | `POST /api/documents/upload`, `GET /api/documents?workspaceId=…`, `GET /api/documents/{id}/preview`, `/download`, `DELETE /api/documents/{id}` |
| Chat | `GET /api/study?workspaceId=…`, `POST /api/study/sessions`, `POST /api/study/sessions/{id}/messages` |
| Sources của chat | `POST/DELETE /api/study/sessions/{id}/sources`, `PATCH …/sources/select-all` |
| Studio tools | `GET /api/study/tools`, `POST /api/study/sessions/{id}/studio` |
| Notes | `POST /api/study/notes`, `DELETE /api/study/sessions/{id}/notes/{noteId}` |
| RAG ingest (nội bộ) | `/api/rag/documents`, `/api/rag/chunks`, `/api/rag/ingest/**` |
| Provider | `GET /api/providers/catalog`, `PUT/DELETE /api/users/{userId}/settings/providers/{provider}` |

Chi tiết request/response: `rag-service/docs/` cho phía Python, DTO trong
`backend/src/main/java/com/knowledgehub/dto/` cho phía Spring.

## Ghi chú

- `backend/db/sprint3_provider_model.sql` là script tham khảo khi chạy với
  `ddl-auto=none` (mặc định repo để `update`, Hibernate tự thêm cột).
- Script/secret thật không nằm trong repo: mọi cấu hình nhạy cảm đọc từ biến môi
  trường, xem `.env.example` và `rag-service/.env.example`.
- `rag-service/tests` và `backend/src/test` chạy được ngay:
  `pytest` (trong `rag-service`) và `mvn test` (trong `backend`).
