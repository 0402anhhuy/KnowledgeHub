# 04 — DATABASE AND STORAGE ARCHITECTURE

> Trạng thái: **ĐỀ XUẤT KIẾN TRÚC P0.4** (không thực hiện migration, không đổi database trong task này)
> Ngày: 28/12/2026
> Tài liệu liên quan: `03_DOMAIN_DESIGN.md`, `08_JOB_PROCESSING.md`, `09_SECURITY_AND_PERMISSION.md`, `PHASE_0_PLATFORM_AUDIT.md`

---

## 0. Phạm vi kiểm chứng

Tài liệu phân biệt 3 mức độ tin cậy:

| Nhãn | Ý nghĩa |
|---|---|
| **EXISTING (đã đọc code)** | Đã đọc trực tiếp class `@Entity` trong `backend/src/main/java/com/knowledgehub/entity` và `application.properties` |
| **EXISTING (chưa đối chiếu cột)** | Có entity/repository trong source nhưng chưa đọc chi tiết cột. Chỉ ghi tên bảng và vai trò |
| **PROPOSED / FUTURE** | Đề xuất mới. Chưa tồn tại trong code |

Đã đọc chi tiết: `User`, `Workspace`, `WorkspaceMember`, `Project`, `Document`, `RagDocument`, `RagDocumentChunk`, `RagIngestJob`, `ChatSession`, `ChatMessage`, `ChatSessionAttachment`, `StudyNote`.

Chưa đối chiếu cột: `StudyTool`, `StudyFlashcard`, `StudyQuizAttempt`, `McpToken`, `UsageEvent`, `UserLlmProvider`, `ProjectLlmCredential`, `ProviderEndpoint`, `ProviderModel`, `ProviderModelPrice`, `UserSetting`, `ProjectSetting`.

Chưa kiểm chứng phía rag-service: cấu trúc collection Qdrant/FAISS thực tế, payload vector, schema sqlite của embedding cache.

---

## 1. Storage Architecture

### 1.1. Hiện trạng

| Thành phần | Công nghệ hiện tại | Vai trò |
|---|---|---|
| Relational DB | PostgreSQL 16 (compose `postgres:16-alpine`) | Catalog, user, workspace, conversation, job, provider, chunk text |
| Schema management | Hibernate `ddl-auto=update` (mặc định `JPA_DDL_AUTO:update`) | Tự thêm cột/bảng. Chưa thấy công cụ migration có phiên bản |
| Vector store | `in_memory`, Qdrant hoặc FAISS (chọn qua `store_factory`) | Vector embedding. Chunk id dùng chung với `rag_document_chunks.chunk_id` |
| Keyword index | File `rag-service/data/bm25_index.jsonl` | BM25 |
| Embedding cache | sqlite trong rag-service | Cache embedding |
| File storage | Filesystem cục bộ `storage/documents` (volume `backend_storage`) | File gốc người dùng upload |
| Job state / queue ownership | `RagIngestJob` và trạng thái durable do Spring/PostgreSQL quản lý; `DurableIngestQueue` phía RAG là worker-side queue client/facade gọi Backend API | Spring là source of truth cho job state; Python poll/claim/execute qua internal API, không sở hữu một durable queue độc lập |
| Cache | Cache provider config trong bộ nhớ (`app.provider-cache-ttl=PT60S`), rate limit memory/Redis (tùy chọn) | Giảm gọi resolve |

### 1.2. Đánh giá vai trò từng thành phần

| Thành phần | Quyết định | Giai đoạn | Lý do |
|---|---|---|---|
| **PostgreSQL** | **Giữ, là Source of Truth duy nhất cho dữ liệu nghiệp vụ** | Hiện tại | Đã dùng, đủ cho quy mô hiện tại. Có transaction, JSONB, partial index |
| **Vector DB (Qdrant)** | **Giữ, chuẩn hóa. Dùng Qdrant cho môi trường thật. `in_memory` chỉ cho dev/test** | Hiện tại | Đã có `qdrant_store.py`. Hỗ trợ payload filter theo workspace |
| **Object Storage** | **Trừu tượng hóa bằng port `FileStoragePort`. Giữ local FS ở dev, thêm S3-compatible (MinIO) khi cần** | P1 | Local volume không scale ngang và khó backup. Chưa cần đổi ngay |
| **Redis / Cache** | **Chưa bắt buộc.** Chỉ thêm khi cần rate limit phân tán, cache permission hoặc lock | P2 | Cache trong bộ nhớ đủ cho 1 instance |
| **Message Queue** | **Chưa dùng broker.** Giữ DB-backed job + API callback. Thêm **outbox table** trước. Chỉ cân nhắc broker khi cần | P2+ | Tránh vận hành phức tạp sớm |
| **Graph DB** | **Không dùng ở P0/P1.** Knowledge Graph đầu tiên dùng bảng PostgreSQL (`kg_entities`, `kg_relations`) | P3 | Cần dùng thật mới đánh giá lại |

### 1.3. Sơ đồ kiến trúc lưu trữ

```mermaid
flowchart LR
    subgraph BE["Spring Boot Backend"]
        BE_APP["Application Services"]
        BE_STORE["FileStoragePort"]
    end

    subgraph RAG["Python RAG Service"]
        RAG_ING["Ingest Worker"]
        RAG_RET["Retrieval"]
    end

    PG[("PostgreSQL - Source of Truth")]
    OBJ[("Object Storage - local FS now, S3 compatible later")]
    VEC[("Vector Store - Qdrant")]
    BM[("BM25 index file")]
    EC[("Embedding cache sqlite")]
    REDIS[("Redis - optional future")]
    MQ[("Message Broker - future")]
    GRAPH[("Graph DB - future")]

    BE_APP -->|"JPA"| PG
    BE_APP --> BE_STORE
    BE_STORE --> OBJ

    RAG_ING -->|"read original via backend handoff"| OBJ
    RAG_ING -->|"upsert vectors"| VEC
    RAG_ING --> BM
    RAG_ING --> EC
    RAG_RET --> VEC
    RAG_RET --> BM
    RAG_ING -.->|"chunks, status via API"| BE_APP

    BE_APP -.-> REDIS
    BE_APP -.-> MQ
    PG -.->|"kg tables first"| GRAPH
```

Nét đứt là thành phần tương lai hoặc tùy chọn.

---

## 2. Data Ownership

| Dữ liệu | Source of Truth | Người ghi duy nhất | Có thể dựng lại? |
|---|---|---|---|
| User, workspace, member, role | PostgreSQL | Backend | Không |
| Document metadata, version, asset metadata | PostgreSQL | Backend | Không |
| File gốc | Object Storage | Backend (qua `FileStoragePort`) | **Không**. Phải backup |
| Parsed output, ảnh, bảng trích xuất | Object Storage | RAG service (ghi vào vùng `derived`) | Có, parse lại từ file gốc |
| Chunk text và metadata | PostgreSQL (`rag_document_chunks`) | Backend, theo yêu cầu từ RAG qua API | Có, chunk lại từ file gốc |
| Vector embedding | Vector store | **Chỉ RAG service** | Có, embed lại |
| BM25 index, embedding cache | RAG service | **Chỉ RAG service** | Có |
| Job state | PostgreSQL | Backend (state machine) | Không |
| Conversation, message | PostgreSQL | Backend | Không |
| Provider credential | PostgreSQL (mã hóa AES-256-GCM) | Backend | Không |
| Audit, usage | PostgreSQL (append-only) | Backend | Không |

Nguyên tắc: **RAG service không ghi vào PostgreSQL.** Mọi cập nhật về catalog, chunk, job đi qua API backend (đúng với ranh giới hiện tại và `03_DOMAIN_DESIGN.md`).

---

## 3. Relational Database Design

### 3.1. Phát hiện từ đối chiếu schema hiện tại

| # | Phát hiện | Mức độ | Đề xuất |
|---|---|---|---|
| F1 | `rag_documents.workspace_id` là `varchar(64)`, **không có FK**, trong khi `documents.workspace_id` là FK kiểu UUID | Cao | Đổi sang UUID có FK (migration có kiểm soát) |
| F2 | `rag_documents.document_id` dùng chung giá trị với `documents.id` nhưng **không khai báo FK** | Trung bình | Thêm FK `rag_documents.document_id -> documents.id` |
| F3 | `rag_document_chunks.document_id` **không có FK** sang `rag_documents` | Cao | Thêm FK với `ON DELETE CASCADE` |
| F4 | `rag_ingest_jobs.document_id` nullable, **không FK**, không có `workspace_id` | Cao | Thêm `workspace_id` (denormalize có chủ đích) và FK |
| F5 | `Project` **không có `workspace_id`**. `ChatSession` có cả `workspace_id` và `project_id` (đều nullable) | Cao | Làm rõ quan hệ Project và Workspace (Open Question) |
| F6 | `documents.checksum` không tồn tại. Checksum chỉ nằm ở `rag_documents` | Trung bình | Đưa checksum vào `document_versions` |
| F7 | `documents.storage_path` là đường dẫn tuyệt đối/tương đối của FS cục bộ, kiểu `TEXT` | Trung bình | Thay bằng `storage_key` trừu tượng (mục 5) |
| F8 | Không có version tài liệu. Cập nhật nghĩa là upload bản mới và mất lịch sử | Trung bình | Thêm `document_versions` |
| F9 | `chat_messages.sources` và `parts` là `TEXT` chứa JSON | Thấp | Chuyển sang `jsonb` khi có migration |
| F10 | `metadata_json` ở `rag_documents`, `rag_document_chunks`, `rag_ingest_jobs` là `TEXT` | Thấp | Chuyển sang `jsonb`, thêm GIN index nếu cần lọc |
| F11 | `users.role` là enum cứng `USER/ADMIN`. `workspace_members.role` là enum cứng. Không có bảng permission | Cao | Thêm `roles`, `permissions` (Future) |
| F12 | `ddl-auto=update` không có migration có phiên bản | Cao | Áp dụng Flyway (mục 9) |
| F13 | `documents.course_code` mang ngữ nghĩa Academy cũ (`GEN`) | Thấp | Giữ để tương thích, không mở rộng |
| F14 | Mặc định DB name trong `application.properties` là `document_hub`. README ghi `rag_chatbox` | Thấp | Thống nhất tên DB trong `.env.example` và compose |
| F15 | `Workspace.hub` có `GENERAL/ACADEMY/DEVELOPER`. `Project` có `ProjectType` riêng | Thấp | Ghi nhận, không sửa ở P0 |
| F16 | `ChatMessage` không lưu model, provider, latency riêng. Chỉ `token_count`, `cost` | Thấp | Thêm cột khi cần truy vết chất lượng |
| F17 | Không có cột `deleted_at` (soft delete). Xóa là xóa cứng (chưa xác minh ở service) | Trung bình | Đề xuất soft delete cho document (mục 8) |

### 3.2. Nhóm dữ liệu và trạng thái

| Nhóm | Bảng hiện có | Bảng đề xuất (PROPOSED) | Bảng tương lai (FUTURE) |
|---|---|---|---|
| Users | `users` | `user_identities` (nếu SSO) | `user_sessions` |
| Workspaces | `workspaces`, `projects`, `project_settings` (chưa đối chiếu cột) | — | `workspace_quotas` |
| Members | `workspace_members` | — | `workspace_invitations` |
| Roles and Permissions | (enum cứng) | `roles`, `permissions`, `role_permissions`, `member_role_assignments` | `plugin_permissions`, `tool_grants` |
| Documents | `documents`, `rag_documents` | `document_versions`, `document_assets` | `collections`, `document_tags` |
| Chunks | `rag_document_chunks` | `embedding_indexes` | `kg_entities`, `kg_relations` |
| Conversations | `chat_sessions`, `chat_session_attachments`, `study_notes` | — | `conversation_branches` |
| Messages | `chat_messages` | `message_citations` | `agent_runs`, `agent_steps` |
| Providers | `provider_endpoints`, `provider_models`, `provider_model_prices`, `user_llm_providers`, `project_llm_credentials` (chưa đối chiếu cột) | `workspace_llm_credentials` | `provider_health` |
| Jobs | `rag_ingest_jobs` | `job_attempts`, `outbox_events` | `application_jobs`, `schedules` |
| Audit | `usage_events` (chưa đối chiếu cột) | `audit_logs` | `tool_invocations` |
| Integration | `mcp_tokens` (chưa đối chiếu cột) | — | `integrations`, `mcp_servers`, `plugin_manifests` |
| Study | `study_tools`, `study_flashcards`, `study_quiz_attempts` (chưa đối chiếu cột) | — | — |

### 3.3. Quy ước chung cho bảng mới

- PK: `uuid` (đồng bộ với `GenerationType.UUID` hiện tại). Ngoại lệ: `rag_ingest_jobs.id` và `rag_document_chunks.chunk_id` hiện là chuỗi do rag-service sinh. **Giữ nguyên** để tương thích.
- Thời gian: `timestamptz`, tên `created_at`, `updated_at`. Hiện code dùng `Instant`, tương thích.
- Mọi bảng thuộc workspace đều có `workspace_id uuid NOT NULL` kèm FK, kể cả khi có thể suy ra qua bảng cha. Mục đích: lọc nhanh và kiểm tra quyền không cần join nhiều tầng.
- Enum lưu dạng `varchar` kèm `CHECK` (đồng nhất với `EnumType.STRING` hiện tại), không dùng PostgreSQL native enum để dễ migrate.
- Metadata tự do dùng `jsonb`.

### 3.4. Mô tả chi tiết từng entity

Ký hiệu: **PK** khóa chính, **FK** khóa ngoại, **UQ** ràng buộc duy nhất, **IDX** index, **NULL** cột cho phép null.

#### 3.4.1. Users

**`users`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | Không |
| UQ | `email` (unique) |
| IDX | Index của UQ trên `email`. Đề xuất thêm `lower(email)` unique (chống trùng khác hoa/thường) |
| NULL | `phone` |
| Cột khác | `name`, `password_hash`, `role` (USER/ADMIN), `is_active`, `created_at`, `updated_at` |
| Workspace Ownership | Không thuộc workspace. Là gốc của quyền sở hữu |
| Lifecycle | Tạo khi đăng ký, vô hiệu hóa bằng `is_active=false`. Không xóa cứng để giữ audit |

#### 3.4.2. Workspaces

**`workspaces`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `owner_id -> users.id` (NOT NULL) |
| UQ | Không. Đề xuất `(owner_id, lower(name))` chỉ khi sản phẩm yêu cầu tên duy nhất |
| IDX | Đề xuất `(owner_id, archived)` |
| NULL | `description`, `icon_key`, `color` |
| Cột khác | `hub` (GENERAL/ACADEMY/DEVELOPER), `pinned`, `archived` |
| Workspace Ownership | Chính nó là ranh giới sở hữu |
| Lifecycle | Active, rồi `archived`, rồi xóa (đề xuất xóa mềm, kèm job dọn dẹp storage và vector) |

**`projects`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `owner_id -> users.id`. **Không có FK sang `workspaces`** |
| NULL | `description`, `repository_url` |
| Cột khác | `type`, `status`, `pinned`, `task_count`, `member_count` |
| Workspace Ownership | **Chưa rõ** (F5). README nói mỗi project ứng với một workspace nhưng schema không thể hiện |
| Lifecycle | `ProjectStatus` (ACTIVE...) |

Đề xuất: hoặc thêm `workspace_id` vào `projects` (nếu project nằm trong workspace), hoặc ghi nhận rằng project chỉ là "view" của workspace Academy. Quyết định thuộc Open Question OQ1.

#### 3.4.3. Workspace Members

**`workspace_members`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `workspace_id -> workspaces.id`, `user_id -> users.id` (cả hai NOT NULL) |
| UQ | `(workspace_id, user_id)` |
| IDX | Đề xuất thêm `(user_id)` để liệt kê workspace của một user |
| NULL | Không |
| Cột khác | `role` (mặc định VIEWER), `joined_at` |
| Workspace Ownership | Có (`workspace_id`) |
| Lifecycle | Tạo khi mời hoặc thêm. Xóa khi rời. Không được xóa owner cuối cùng (rule ở domain) |

#### 3.4.4. Roles and Permissions

Hiện chỉ có enum cứng `UserRole` (system-level) và `WorkspaceMemberRole`. MCP token có scope riêng. **Chưa có** bảng permission.

**PROPOSED** — thêm khi triển khai Permission Manager (Phase 1):

| Bảng | PK | FK | UQ | Ghi chú |
|---|---|---|---|---|
| `roles` | `id uuid` | `workspace_id -> workspaces.id` **NULL** (null nghĩa là system role) | `(workspace_id, code)` | `code` như OWNER, EDITOR, VIEWER. Có `is_system boolean` |
| `permissions` | `id uuid` | Không | `code` | Ví dụ `document.read`, `document.write`, `provider.manage`, `tool.invoke` |
| `role_permissions` | `(role_id, permission_id)` | cả hai | PK ghép | Bảng nối |
| `member_role_assignments` | `id uuid` | `workspace_member_id`, `role_id` | `(workspace_member_id, role_id)` | Thay thế dần cột enum `workspace_members.role` |

Lộ trình tương thích: giữ cột `workspace_members.role` làm nguồn chính, **seed** các role hệ thống tương ứng với 3 giá trị enum, chạy song song, rồi mới chuyển logic kiểm tra quyền sang bảng (expand, rồi contract).

**FUTURE:** `plugin_permissions`, `tool_grants` (quyền theo tool và theo user), hợp nhất với MCP scope.

#### 3.4.5. Documents

**`documents`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `workspace_id -> workspaces.id` (NOT NULL) |
| UQ | Không. Đề xuất partial unique `(workspace_id, content_hash)` khi có version |
| IDX | Đề xuất `(workspace_id, status, created_at desc)` |
| NULL | `file_type`, `file_size_bytes`, `file_size_formatted`, `storage_path`, `course_code` |
| Cột khác | `filename`, `status` (DocumentStatus, mặc định UPLOADED), `chunk_count`, `created_at` |
| Workspace Ownership | Có, trực tiếp |
| Lifecycle | UPLOADED, rồi quá trình xử lý, rồi sẵn sàng hoặc lỗi, rồi xóa |

Lưu ý: không có `updated_at`, `uploaded_by`, `deleted_at`, `checksum`. `file_size_formatted` là dữ liệu hiển thị, nên bỏ về lâu dài và để frontend tự format.

**`rag_documents`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `document_id uuid` (cùng giá trị với `documents.id`, **không có FK**) |
| FK | Không (F1, F2) |
| UQ | Không. Đề xuất `(workspace_id, checksum)` partial theo trạng thái còn hiệu lực nếu dedup theo workspace |
| IDX | `idx_rag_documents_workspace_status (workspace_id, status, created_at)`, `idx_rag_documents_checksum (workspace_id, checksum, status)` |
| NULL | `workspace_id` (**nullable**, varchar 64), `course_code`, `job_id`, `error` |
| Cột khác | `filename`, `source_path`, `checksum`, `status` (QUEUED mặc định), `chunk_count`, `metadata_json`, timestamps |
| Workspace Ownership | Có nhưng yếu (chuỗi, nullable, không FK) |
| Lifecycle | QUEUED, rồi xử lý, rồi READY hoặc FAILED, rồi xóa cùng document |

Trùng lặp dữ liệu với `documents` (`filename`, `course_code`, `chunk_count`, `workspace_id`). Đây là catalog dẫn xuất, nhưng hiện **hai nơi cùng giữ `chunk_count` và trạng thái**, dễ lệch. Đề xuất ở mục 9: `documents` giữ trạng thái người dùng nhìn thấy, `rag_documents` giữ trạng thái index.

**Domain mapping:** `document_versions` hiện thực hóa `DocumentVersion` trong `03_DOMAIN_DESIGN.md`; `document_assets` hiện thực hóa metadata/reference của `DocumentAsset`. Đây là **schema đề xuất**, chưa tồn tại trong database hiện tại và không được tạo bằng cách chạy tài liệu này.

**`document_versions`** — PROPOSED

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `document_id -> documents.id` (CASCADE), `workspace_id -> workspaces.id`, `created_by -> users.id` (NULL) |
| UQ | `(document_id, version_no)` |
| IDX | `(document_id, version_no desc)`, `(workspace_id, content_hash)` |
| NULL | `created_by`, `parsed_storage_key`, `indexed_at` |
| Cột chính | `version_no int`, `content_hash char(64)`, `storage_key`, `size_bytes`, `mime_type`, `status`, `is_current boolean`, `created_at` |
| Ràng buộc | Partial unique `(document_id) WHERE is_current` đảm bảo chỉ một version hiện hành |
| Lifecycle | Mỗi lần upload bản mới sinh version mới. Version cũ giữ theo chính sách retention, rồi xóa nền |

**`document_assets`** — PROPOSED

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `document_version_id -> document_versions.id` (CASCADE), `workspace_id -> workspaces.id` |
| UQ | `(document_version_id, asset_type, ordinal)` |
| IDX | `(document_version_id, asset_type)`, `(workspace_id)` |
| NULL | `page_number`, `width`, `height`, `caption` |
| Cột chính | `asset_type` (PARSED_TEXT, IMAGE, TABLE, THUMBNAIL, OCR), `storage_key`, `mime_type`, `size_bytes`, `ordinal`, `metadata jsonb` |
| Lifecycle | Do RAG service sinh khi parse, đăng ký qua API backend. Xóa theo version |

#### 3.4.6. Chunks và Embedding

**`rag_document_chunks`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `chunk_id varchar(128)` (do rag-service sinh) |
| FK | `document_id` **không có FK** (F3) |
| UQ | `uk_rag_chunk_document_index (document_id, chunk_index)` |
| IDX | `idx_rag_document_chunks_document (document_id, chunk_index)` |
| NULL | `page_number`, `section_path` |
| Cột khác | `content TEXT`, `checksum`, `metadata_json` |
| Workspace Ownership | **Không có cột workspace.** Phải join `rag_documents` |
| Lifecycle | Sinh sau khi chunk. Xóa khi xóa document hoặc khi re-ingest |

Đề xuất: thêm `workspace_id`, `document_version_id` (NULL lúc đầu), FK `document_id` với `ON DELETE CASCADE`.

**`embedding_indexes`** — PROPOSED (registry của index vector, xem mục 4)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `workspace_id -> workspaces.id` |
| UQ | `(workspace_id, index_name)`, và partial unique `(workspace_id) WHERE is_active` |
| IDX | `(workspace_id, status)` |
| NULL | `built_at`, `retired_at` |
| Cột chính | `index_name`, `index_version int`, `embedding_provider`, `embedding_model`, `dimension`, `distance` (cosine/dot/l2), `chunking_config_hash`, `status` (BUILDING, ACTIVE, RETIRED, FAILED), `is_active`, `vector_collection`, `created_at` |
| Lifecycle | Tạo khi bật workspace hoặc đổi model. Chuyển ACTIVE sau khi build xong. RETIRED rồi xóa collection cũ |

`embedding_provider` và `embedding_model` là **cột dữ liệu**, không phải hằng số trong schema. Không hardcode provider nào.

#### 3.4.7. Conversations và Messages

**`chat_sessions`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `owner_id -> users.id` (NOT NULL), `workspace_id -> workspaces.id` (**NULL**), `project_id -> projects.id` (**NULL**) |
| UQ | Không |
| IDX | Đề xuất `(workspace_id, owner_id, archived, updated_at desc)` |
| NULL | `workspace_id`, `project_id`, `model`, `provider`, `archived_at` |
| Cột khác | `title`, `prompt_tokens`, `completion_tokens`, `total_tokens`, `total_cost`, `archived`, `bookmarked`, timestamps |
| Workspace Ownership | **Nullable.** Session không workspace là ngoại lệ cần xử lý khi phân quyền |
| Lifecycle | Tạo, dùng, `archived`, xóa |

Token và cost được cộng dồn trên session (denormalized). Nguồn chi tiết nên là `usage_events`.

**`chat_messages`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `session_id -> chat_sessions.id` (NOT NULL) |
| UQ | Không |
| IDX | Đề xuất `(session_id, created_at)` |
| NULL | `sources`, `parts`, `feedback` |
| Cột khác | `role`, `content TEXT`, `token_count`, `cost`, `created_at` |
| Workspace Ownership | Gián tiếp qua session |
| Lifecycle | Append-only trong thực tế. Xóa theo session |

`sources` (citation) và `parts` (agent trace) là JSON dạng text. Citation chỉ chứa tham chiếu `chunk_id`/`document_id`. Nếu chunk bị xóa hoặc re-index, citation cũ cần chịu được việc "nguồn không còn" (xem mục 8).

**`chat_session_attachments`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `session_id -> chat_sessions.id`, `document_id -> documents.id` |
| UQ | `uk_session_attachment (session_id, document_id)` |
| IDX | `idx_session_attachment_session (session_id)`. Đề xuất thêm `(document_id)` để xóa document nhanh |
| NULL | Không |
| Cột khác | `checked`, `created_at` |
| Lifecycle | Xóa khi session hoặc document bị xóa |

**`study_notes`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` |
| FK | `workspace_id -> workspaces.id` (NOT NULL), `session_id -> chat_sessions.id` (NULL) |
| IDX | `idx_study_note_workspace (workspace_id)` |
| NULL | `session_id`, `content` |
| Lifecycle | Gắn workspace, không phụ thuộc vòng đời session |

**`message_citations`** — PROPOSED (tùy chọn, chỉ khi cần phân tích chất lượng)

Chuẩn hóa `chat_messages.sources` thành bảng `(message_id, chunk_id, document_id, score, rank)` để phục vụ đánh giá retrieval. Có thể hoãn, vẫn giữ JSON trước.

#### 3.4.8. Providers

Các bảng: `provider_endpoints`, `provider_models`, `provider_model_prices`, `user_llm_providers`, `project_llm_credentials` — **EXISTING (chưa đối chiếu cột)**.

Điều đã biết từ code và README:
- Credential được mã hóa AES-256-GCM qua `EncryptedStringConverter` và `CredentialCipher`.
- Thứ tự resolve: project, rồi user, rồi platform. Platform lấy từ cấu hình môi trường, không nằm trong bảng.
- Provider catalog và giá do backend giữ.

**PROPOSED:** `workspace_llm_credentials` (scope giữa user và project nếu cần credential cấp workspace). Chỉ thêm khi có nhu cầu thật.

**Việc cần làm trước khi thiết kế chi tiết:** đọc các entity trên để xác nhận PK, UQ và cột `workspace_id`/`project_id`. Điền phần này ở bản tiếp theo của tài liệu.

#### 3.4.9. Jobs

**`rag_ingest_jobs`** — EXISTING (đã đọc code)

| Thuộc tính | Giá trị |
|---|---|
| PK | `id varchar(64)` (do rag-service sinh) |
| FK | `document_id` (NULL, **không FK**) |
| UQ | Không. Đề xuất `(document_id, idempotency_key)` |
| IDX | `idx_rag_ingest_jobs_status (status, updated_at)`, `idx_rag_ingest_jobs_checksum (checksum, status, created_at)` |
| NULL | `document_id`, `source_path`, `checksum`, `error`, `started_at`, `finished_at` |
| Cột khác | `status` (QUEUED mặc định), `progress double`, `total_chunks`, `attempts`, `max_attempts` (3), `metadata_json`, timestamps |
| Workspace Ownership | **Không có** |
| Lifecycle | QUEUED, RUNNING, rồi COMPLETED/FAILED. Retry theo `attempts < max_attempts` |

Đề xuất bổ sung: `workspace_id`, `document_version_id`, `stage` (PARSE, CHUNK, EMBED, INDEX), `idempotency_key`, `lease_expires_at` (để phát hiện worker chết).

**`job_attempts`** — PROPOSED: `(id, job_id FK, attempt_no, stage, started_at, finished_at, error_code, error_message)`, UQ `(job_id, attempt_no)`. Cho phép debug partial failure mà không ghi đè `error` của job.

**`outbox_events`** — PROPOSED: `(id, aggregate_type, aggregate_id, event_type, payload jsonb, created_at, published_at NULL)`, IDX partial `WHERE published_at IS NULL`. Dùng cho dọn dẹp vector/object bất đồng bộ (mục 8).

**`application_jobs`** — FUTURE: tổng quát hóa khi có từ 2 loại job (workflow, agent, schedule).

#### 3.4.10. Audit và Usage

**`usage_events`** — EXISTING (chưa đối chiếu cột). Có `UsageActorType`. Được ghi qua `RagUsageRecorder`.

**`audit_logs`** — PROPOSED

| Thuộc tính | Giá trị |
|---|---|
| PK | `id uuid` (đề xuất UUIDv7 hoặc `bigserial` để chèn tuần tự) |
| FK | `workspace_id` (NULL, không dùng FK cứng để giữ log khi workspace bị xóa), `actor_user_id` (NULL) |
| UQ | Không |
| IDX | `(workspace_id, created_at desc)`, `(actor_user_id, created_at desc)`, `(action, created_at desc)` |
| NULL | `workspace_id`, `actor_user_id`, `target_id`, `request_id`, `ip` |
| Cột chính | `actor_type` (USER, SERVICE, MCP_TOKEN, AGENT), `action`, `target_type`, `target_id`, `outcome`, `request_id`, `details jsonb`, `created_at` |
| Lifecycle | **Append-only.** Không update, không delete bằng ứng dụng. Partition theo tháng khi lớn. `details` không chứa secret |

---

## 4. Vector Storage Design (PROPOSED)

Ghi chú: phần này là đề xuất dựa trên việc rag-service hỗ trợ Qdrant, FAISS, in-memory và chunk id dùng chung giữa PostgreSQL và vector store. Cấu trúc payload hiện tại chưa được kiểm chứng.

### 4.1. Collection Strategy

| Phương án | Ưu | Nhược | Đánh giá |
|---|---|---|---|
| A. Một collection toàn hệ thống, lọc bằng payload `workspace_id` | Ít collection, dễ vận hành | Phải luôn lọc đúng, sai là rò rỉ dữ liệu | Chấp nhận khi có kiểm soát chặt |
| B. Một collection mỗi workspace | Cô lập mạnh, xóa workspace là xóa collection | Nhiều collection khi số workspace lớn | Phù hợp ít workspace, dữ liệu nhạy cảm |
| C. Một collection mỗi (embedding model, dimension), lọc workspace bằng payload và tenant index | Tách theo kích thước vector, cân bằng | Cần registry | **Khuyến nghị** |

**Quyết định khuyến nghị: phương án C.**

Tên collection: `rh_{env}_{model_slug}_{dim}_v{index_version}`

Ví dụ: `rh_prod_textembed3small_1536_v1`

- Mỗi `(embedding_provider, embedding_model, dimension)` là một collection vì vector khác dimension không thể ở chung.
- Registry nằm ở bảng `embedding_indexes` (mục 3.4.6). Tên collection **không** mã hóa provider cứng trong code. Nó được đọc từ registry.
- Với Qdrant: bật payload index kiểu `keyword` trên `workspace_id` và đặt `is_tenant=true` (nếu phiên bản Qdrant hỗ trợ) để lọc theo tenant hiệu quả.
- FAISS và in-memory: không hỗ trợ filter payload mạnh. **Chỉ dùng cho dev/test.** Nếu dùng, mỗi workspace một index file riêng.

### 4.2. Workspace Isolation

1. Mọi truy vấn retrieval **bắt buộc** mang `workspace_id` do backend xác định từ principal. Không nhận từ client.
2. RAG service từ chối request thiếu `workspace_id` (fail-closed). Đây là lý do cần bật `require_principal` (đã nêu trong audit).
3. Lớp truy cập vector store (`VectorStore.search`) nhận `RetrievalFilter` có `workspace_id` là tham số bắt buộc, không phải optional.
4. Có test tự động: tạo 2 workspace, nạp dữ liệu giống nhau, xác nhận không có kết quả chéo.

### 4.3. Document Isolation

- Payload mỗi vector có `document_id` và `document_version_id`.
- Lọc theo nguồn người dùng chọn: `document_id IN (...)` lấy từ `chat_session_attachments.checked = true`.
- Chỉ truy vấn vector có `is_current = true` (xem trường dưới), nên version cũ không xuất hiện trong kết quả.

### 4.4. Chunk Metadata (payload của vector)

| Trường | Kiểu | Mục đích |
|---|---|---|
| `chunk_id` | keyword | Khóa nối với `rag_document_chunks.chunk_id` |
| `workspace_id` | keyword (indexed, tenant) | Cô lập |
| `document_id` | keyword (indexed) | Lọc theo tài liệu, xóa theo tài liệu |
| `document_version_id` | keyword (indexed) | Reindex và xóa theo version |
| `chunk_index` | integer | Thứ tự |
| `page_number` | integer, null | Citation |
| `section_path` | text, null | Citation |
| `content_hash` | keyword | Dedup, phát hiện thay đổi |
| `index_version` | integer | Biết vector thuộc đợt index nào |
| `lang` | keyword, null | Tùy chọn |
| `asset_ref` | keyword, null | Chunk thuộc ảnh hoặc bảng (multimodal) |

**Không đưa nội dung chunk đầy đủ vào payload** nếu tránh được. Nội dung đã ở PostgreSQL (nguồn duy nhất). Retrieval lấy `chunk_id`, backend hoặc RAG đọc text theo id. Nếu hiệu năng cần, chấp nhận lưu bản sao text trong payload nhưng coi đó là **bản sao dẫn xuất**.

### 4.5. Embedding Model Metadata

Lưu ở 2 nơi:

1. **`embedding_indexes`** (PostgreSQL): `embedding_provider`, `embedding_model`, `dimension`, `distance`, `chunking_config_hash`, `index_version`.
2. **Metadata collection** (Qdrant collection config hoặc một point đặc biệt): ghi lại `model`, `dimension`, `index_version` để rag-service có thể tự kiểm tra, từ chối truy vấn nếu model hiện tại không khớp với collection.

Quy tắc: **vector được tạo bởi model nào thì chỉ được truy vấn bằng đúng model đó.** Query embedding phải dùng cùng `(provider, model, dimension)` với `embedding_indexes.is_active` của workspace.

### 4.6. Index Version

`index_version` tăng khi một trong các yếu tố sau đổi:
- Embedding model hoặc dimension.
- Chiến lược chunking (`chunking_config_hash`).
- Thay đổi cách chuẩn hóa văn bản ảnh hưởng nội dung chunk.

### 4.7. Reindexing Strategy

Dùng **blue/green index**, không ghi đè tại chỗ:

```mermaid
sequenceDiagram
    participant ADM as Admin or Policy
    participant BE as Backend
    participant PG as PostgreSQL
    participant RAG as RAG Service
    participant VEC as Vector Store

    ADM->>BE: Request reindex with new model or chunking
    BE->>PG: Insert embedding_indexes row status BUILDING version N+1
    BE->>PG: Create reindex jobs per document
    loop each document
        BE->>RAG: Process document into collection N+1
        RAG->>VEC: Upsert vectors with index_version N+1
        RAG->>BE: Report document indexed
    end
    BE->>PG: When all done, set version N+1 ACTIVE and version N RETIRED
    Note over BE,VEC: Queries use ACTIVE only. Old collection kept until grace period ends
    BE->>RAG: Delete retired collection after grace period
```

Điểm chính:
- Query luôn đọc `ACTIVE`. Chuyển đổi là một thao tác nguyên tử trên PostgreSQL.
- Nếu build thất bại thì version N vẫn phục vụ. Không có gián đoạn.
- Reindex từng workspace, giới hạn song song để không làm nghẽn embedding provider.
- Ưu tiên dùng lại parsed output đã lưu (`document_assets` loại PARSED_TEXT) để bỏ qua bước parse.
- Dùng `content_hash` của chunk để bỏ qua embed lại các chunk không đổi khi chỉ đổi metadata. Nếu đổi model thì buộc embed lại toàn bộ.

### 4.8. Deletion Strategy

| Sự kiện | Hành động trên vector store |
|---|---|
| Xóa document | Xóa theo filter `document_id` |
| Document có version mới | Sau khi version mới ACTIVE, xóa theo filter `document_version_id` của version cũ |
| Xóa workspace | Xóa theo filter `workspace_id` (phương án C) |
| Retire index | Xóa cả collection sau grace period |
| Chunk lỗi | Xóa theo `chunk_id` |

Xóa vector **luôn idempotent** (xóa vector không tồn tại không phải lỗi) và chạy bất đồng bộ qua `outbox_events`. Chi tiết ở mục 7.

---

## 5. Object Storage Design (PROPOSED)

### 5.1. Nguyên tắc

- Backend truy cập qua port `FileStoragePort` (put, get, delete, exists, presign). Cài đặt: `LocalFsStorage` (hiện tại), `S3Storage` (tương lai, MinIO hoặc S3).
- Database lưu **`storage_key` tương đối**, không lưu đường dẫn tuyệt đối. `documents.storage_path` hiện tại giữ để tương thích, thêm `storage_key` ở bản mới.
- Key **bất biến theo nội dung** (có `version_id`), nên ghi một lần, không sửa tại chỗ.
- Người ghi: backend ghi vùng `original`. RAG service ghi vùng `derived` (qua credential hạn chế hoặc qua API backend ở giai đoạn đầu).

### 5.2. Cấu trúc bucket và key

Một bucket (hoặc một thư mục gốc `storage/`), chia theo prefix:

```text
{bucket}/
├── ws/{workspace_id}/
│   ├── original/{document_id}/v{version_no}/{content_hash}.{ext}
│   ├── parsed/{document_id}/v{version_no}/
│   │   ├── document.md
│   │   ├── document.json
│   │   └── pages/p{page:04d}.json
│   ├── assets/{document_id}/v{version_no}/
│   │   ├── images/p{page:04d}_i{n:03d}.{ext}
│   │   ├── tables/p{page:04d}_t{n:03d}.{csv|json}
│   │   └── extracted/{asset_id}.{ext}
│   └── thumbnails/{document_id}/v{version_no}/
│       ├── cover_256.webp
│       └── p{page:04d}_256.webp
└── tmp/{job_id}/{random}/            (vùng tạm, có lifecycle tự xóa)
```

### 5.3. Naming Convention

| Quy tắc | Nội dung |
|---|---|
| ID trong key | Dùng UUID. **Không** đưa tên file người dùng vào key. Tên gốc lưu ở DB để tránh ký tự lạ và lộ thông tin |
| Phần mở rộng | Lấy từ MIME đã xác thực, không tin tên file |
| Số trang, thứ tự | Zero-padded (`p0007`) để sắp xếp đúng |
| Chữ thường | Toàn bộ prefix chữ thường, phân tách bằng `/` và `_` |
| Không dùng khoảng trắng, Unicode | Tránh lỗi giữa FS và S3 |
| Immutable | Version mới sinh key mới. Không ghi đè |

### 5.4. Mapping metadata

| Loại | Lưu ở object | Lưu ở PostgreSQL |
|---|---|---|
| Original | Content-Type, `x-amz-meta-document-id`, `x-amz-meta-version`, `x-amz-meta-sha256` | `document_versions`: `storage_key`, `content_hash`, `size_bytes`, `mime_type` |
| Parsed | Content-Type | `document_assets` (PARSED_TEXT): `storage_key`, `size_bytes` |
| Image | Content-Type | `document_assets` (IMAGE): `page_number`, `width`, `height`, `ordinal` |
| Table | Content-Type | `document_assets` (TABLE): `page_number`, `ordinal`, `metadata` (số hàng và cột) |
| Thumbnail | Content-Type | `document_assets` (THUMBNAIL) |
| Temp | Tag `lifecycle=tmp` | Không lưu (job có thể ghi `tmp_prefix` vào metadata) |

Object metadata chỉ để **tự mô tả và phục hồi** (có thể dựng lại bảng từ bucket nếu mất DB). PostgreSQL vẫn là nguồn truy vấn chính.

### 5.5. Lifecycle và bảo mật

| Vùng | Retention | Quyền truy cập |
|---|---|---|
| `original` | Theo vòng đời document và version. Bật versioning và backup | Chỉ backend. Tải xuống qua API có kiểm tra quyền hoặc presigned URL ngắn hạn |
| `parsed`, `assets`, `thumbnails` | Theo version. Dựng lại được | RAG service ghi, backend đọc để phục vụ preview |
| `tmp` | Tự xóa sau 24 giờ (lifecycle rule hoặc cron) | RAG service |

- Không bao giờ trả URL của object trực tiếp ra client mà không qua kiểm tra workspace.
- Thao tác xóa object chạy bất đồng bộ qua outbox, idempotent.
- Với local FS: xác thực đường dẫn không thoát khỏi thư mục gốc (chống path traversal). Đây là điều cần kiểm tra trong `DocumentServiceImpl`.

---

## 6. ER Diagram

Ba sơ đồ riêng để phân biệt rõ **Existing**, **Proposed** và **Future**. Sơ đồ Proposed và Future chỉ vẽ các thực thể mới và quan hệ với thực thể hiện có (thực thể hiện có được lặp lại với số cột tối thiểu để Mermaid hiển thị quan hệ).

### 6.1. EXISTING Schema (đã đọc code)

Các quan hệ ghi chú `logical` nghĩa là **không có FK ở database**, chỉ là quy ước dùng chung giá trị.

```mermaid
erDiagram
    users {
        uuid id PK
        string email UK
        string role
        boolean is_active
    }
    workspaces {
        uuid id PK
        uuid owner_id FK
        string hub
        boolean archived
    }
    workspace_members {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        string role
    }
    projects {
        uuid id PK
        uuid owner_id FK
        string type
        string status
    }
    documents {
        uuid id PK
        uuid workspace_id FK
        string filename
        string status
        int chunk_count
    }
    rag_documents {
        uuid document_id PK
        string workspace_id "varchar, nullable, no FK"
        string checksum
        string status
        string job_id
    }
    rag_document_chunks {
        string chunk_id PK
        uuid document_id "no FK"
        int chunk_index
        string checksum
    }
    rag_ingest_jobs {
        string id PK
        uuid document_id "nullable, no FK"
        string status
        int attempts
        int max_attempts
    }
    chat_sessions {
        uuid id PK
        uuid owner_id FK
        uuid workspace_id FK "nullable"
        uuid project_id FK "nullable"
        string provider
    }
    chat_messages {
        uuid id PK
        uuid session_id FK
        string role
        string feedback
    }
    chat_session_attachments {
        uuid id PK
        uuid session_id FK
        uuid document_id FK
        boolean checked
    }
    study_notes {
        uuid id PK
        uuid workspace_id FK
        uuid session_id FK "nullable"
    }

    users ||--o{ workspaces : owns
    users ||--o{ workspace_members : is
    workspaces ||--o{ workspace_members : has
    users ||--o{ projects : owns
    workspaces ||--o{ documents : contains
    documents ||--o| rag_documents : "logical shared PK"
    rag_documents ||--o{ rag_document_chunks : "logical"
    rag_documents ||--o{ rag_ingest_jobs : "logical"
    users ||--o{ chat_sessions : owns
    workspaces |o--o{ chat_sessions : scopes
    projects |o--o{ chat_sessions : scopes
    chat_sessions ||--o{ chat_messages : has
    chat_sessions ||--o{ chat_session_attachments : has
    documents ||--o{ chat_session_attachments : "used as source"
    workspaces ||--o{ study_notes : has
    chat_sessions |o--o{ study_notes : "created from"
```

Bảng EXISTING chưa đối chiếu cột (không vẽ): `study_tools`, `study_flashcards`, `study_quiz_attempts`, `mcp_tokens`, `usage_events`, `user_llm_providers`, `project_llm_credentials`, `provider_endpoints`, `provider_models`, `provider_model_prices`, `user_settings`, `project_settings`.

### 6.2. PROPOSED Schema (Phase 0 đến 1)

Mục tiêu: sửa lỗ hổng toàn vẹn dữ liệu (F1 đến F8) và hỗ trợ version, asset, permission, audit, index.

```mermaid
erDiagram
    workspaces {
        uuid id PK
    }
    users {
        uuid id PK
    }
    workspace_members {
        uuid id PK
    }
    documents {
        uuid id PK
        uuid workspace_id FK
    }
    rag_documents {
        uuid document_id PK "ADD FK to documents"
        uuid workspace_id "CHANGE to uuid FK"
    }
    rag_document_chunks {
        string chunk_id PK
        uuid document_id "ADD FK cascade"
        uuid workspace_id "ADD"
        uuid document_version_id "ADD nullable"
    }
    rag_ingest_jobs {
        string id PK
        uuid workspace_id "ADD"
        uuid document_version_id "ADD"
        string stage "ADD"
        string idempotency_key "ADD"
    }

    roles {
        uuid id PK
        uuid workspace_id FK "nullable, null = system role"
        string code
        boolean is_system
    }
    permissions {
        uuid id PK
        string code UK
    }
    role_permissions {
        uuid role_id PK
        uuid permission_id PK
    }
    member_role_assignments {
        uuid id PK
        uuid workspace_member_id FK
        uuid role_id FK
    }
    document_versions {
        uuid id PK
        uuid document_id FK
        uuid workspace_id FK
        int version_no
        string content_hash
        string storage_key
        boolean is_current
    }
    document_assets {
        uuid id PK
        uuid document_version_id FK
        uuid workspace_id FK
        string asset_type
        string storage_key
        int ordinal
    }
    embedding_indexes {
        uuid id PK
        uuid workspace_id FK
        int index_version
        string embedding_provider
        string embedding_model
        int dimension
        string status
        boolean is_active
    }
    job_attempts {
        uuid id PK
        string job_id FK
        int attempt_no
        string stage
        string error_code
    }
    outbox_events {
        uuid id PK
        string aggregate_type
        string aggregate_id
        string event_type
        string published_at "nullable"
    }
    audit_logs {
        uuid id PK
        uuid workspace_id "nullable, no hard FK"
        uuid actor_user_id "nullable"
        string action
        string outcome
        string request_id
    }
    message_citations {
        uuid id PK
        uuid message_id FK
        string chunk_id
        float score
    }

    workspaces |o--o{ roles : defines
    roles ||--o{ role_permissions : grants
    permissions ||--o{ role_permissions : included
    workspace_members ||--o{ member_role_assignments : has
    roles ||--o{ member_role_assignments : assigned
    documents ||--o{ document_versions : versions
    workspaces ||--o{ document_versions : scopes
    document_versions ||--o{ document_assets : produces
    workspaces ||--o{ embedding_indexes : has
    document_versions ||--o{ rag_document_chunks : "chunked into"
    rag_ingest_jobs ||--o{ job_attempts : tries
    documents ||--o| rag_documents : "FK to be added"
    rag_documents ||--o{ rag_document_chunks : "FK to be added"
    users |o--o{ audit_logs : acts
```

### 6.3. FUTURE Schema (Phase 2 trở đi)

```mermaid
erDiagram
    workspaces {
        uuid id PK
    }
    users {
        uuid id PK
    }
    documents {
        uuid id PK
    }
    chat_messages {
        uuid id PK
    }
    rag_ingest_jobs {
        string id PK
    }

    application_jobs {
        uuid id PK
        uuid workspace_id FK
        string job_type
        string status
        string idempotency_key
        datetime scheduled_at
    }
    schedules {
        uuid id PK
        uuid workspace_id FK
        string cron
        string job_type
    }
    integrations {
        uuid id PK
        uuid workspace_id FK
        string kind
        string status
        string manifest_version
    }
    mcp_servers {
        uuid id PK
        uuid integration_id FK
        string transport
        string status
    }
    tool_grants {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        string tool_name
        string access_level
    }
    tool_invocations {
        uuid id PK
        uuid integration_id FK
        uuid actor_user_id FK
        string tool_name
        string outcome
    }
    agent_runs {
        uuid id PK
        uuid workspace_id FK
        uuid message_id FK
        string status
    }
    agent_steps {
        uuid id PK
        uuid agent_run_id FK
        int step_no
        string kind
    }
    kg_entities {
        uuid id PK
        uuid workspace_id FK
        string entity_type
        string name
    }
    kg_relations {
        uuid id PK
        uuid workspace_id FK
        uuid from_entity_id FK
        uuid to_entity_id FK
        string relation_type
        uuid source_document_id FK
    }
    collections {
        uuid id PK
        uuid workspace_id FK
        string name
    }

    workspaces ||--o{ application_jobs : runs
    workspaces ||--o{ schedules : owns
    schedules ||--o{ application_jobs : triggers
    workspaces ||--o{ integrations : installs
    integrations ||--o{ mcp_servers : exposes
    integrations ||--o{ tool_invocations : invoked
    workspaces ||--o{ tool_grants : grants
    users ||--o{ tool_grants : receives
    users ||--o{ tool_invocations : calls
    workspaces ||--o{ agent_runs : runs
    chat_messages ||--o| agent_runs : produces
    agent_runs ||--o{ agent_steps : has
    workspaces ||--o{ kg_entities : has
    kg_entities ||--o{ kg_relations : from
    kg_entities ||--o{ kg_relations : to
    documents ||--o{ kg_relations : "evidence"
    workspaces ||--o{ collections : groups
    rag_ingest_jobs }o--o| application_jobs : "to be generalized"
```

---

## 7. Index Strategy

### 7.1. Relational

| Bảng | Index đề xuất | Lý do | Trạng thái |
|---|---|---|---|
| `users` | unique `lower(email)` | Chống trùng khác hoa/thường | PROPOSED |
| `workspace_members` | `(user_id)` | Liệt kê workspace của user. UQ `(workspace_id, user_id)` đã có | PROPOSED |
| `documents` | `(workspace_id, status, created_at desc)` | Danh sách theo workspace | PROPOSED |
| `rag_documents` | `(workspace_id, status, created_at)`, `(workspace_id, checksum, status)` | Có sẵn | EXISTING |
| `rag_document_chunks` | UQ `(document_id, chunk_index)`, `(document_id, chunk_index)` | Có sẵn (UQ và index trùng cột, có thể bỏ một) | EXISTING |
| `rag_document_chunks` | `(workspace_id)` | Xóa theo workspace | PROPOSED |
| `rag_ingest_jobs` | `(status, updated_at)`, `(checksum, status, created_at)` | Có sẵn | EXISTING |
| `rag_ingest_jobs` | partial `(updated_at) WHERE status IN ('QUEUED','RUNNING')` | Recover job mồ côi nhanh | PROPOSED |
| `chat_sessions` | `(workspace_id, owner_id, archived, updated_at desc)` | Danh sách chat | PROPOSED |
| `chat_messages` | `(session_id, created_at)` | Tải lịch sử | PROPOSED |
| `chat_session_attachments` | `(document_id)` | Xóa document và truy vấn ngược | PROPOSED |
| `audit_logs` | `(workspace_id, created_at desc)`, `(actor_user_id, created_at desc)` | Tra cứu | PROPOSED |
| `outbox_events` | partial `(created_at) WHERE published_at IS NULL` | Poller | PROPOSED |
| `*.metadata_json` | Chuyển `jsonb` rồi GIN khi cần lọc | Hiện là TEXT | PROPOSED |

Nguyên tắc: **chỉ thêm index khi có truy vấn thật.** Mỗi index cần đo bằng `EXPLAIN` trên dữ liệu thực. Cần chú ý chi phí ghi của `rag_document_chunks` (bảng lớn nhất, ghi hàng loạt khi ingest).

### 7.2. Vector và Full-text

| Thành phần | Chiến lược |
|---|---|
| Qdrant | HNSW. Payload index trên `workspace_id` (tenant), `document_id`, `document_version_id`, `index_version`. Bật quantization nếu bộ nhớ là vấn đề (đánh giá sau khi có benchmark) |
| BM25 | Hiện là file JSONL toàn cục. Đề xuất partition theo workspace khi dữ liệu lớn để cô lập và xóa nhanh. Khi cần, cân nhắc PostgreSQL full-text (`tsvector`) hoặc tính năng sparse vector của Qdrant thay file |
| Hybrid | Hợp nhất điểm số (đã có `hybrid.py`). Cả hai nhánh phải áp cùng bộ lọc `workspace_id` |

---

## 8. Data Consistency

### 8.1. Mô hình nhất quán

Ba kho dữ liệu **không thể** nằm trong một transaction. Thiết kế dựa trên:

1. **PostgreSQL là Source of Truth.** Trạng thái đúng được định nghĩa ở đây.
2. Vector store và object storage là **thứ cấp**, **eventual consistency**.
3. Mọi thao tác ghi vào kho thứ cấp phải **idempotent** và có thể **thử lại**.
4. Dọn dẹp thông qua **outbox**, và có **reconciler** định kỳ để phát hiện lệch.
5. Thứ tự ghi: **thêm thì thêm vào kho thứ cấp trước, rồi mới "công bố" ở PostgreSQL. Xóa thì "ẩn" ở PostgreSQL trước, rồi mới xóa kho thứ cấp.** Nhờ vậy lỗi giữa chừng luôn để lại rác có thể dọn, không bao giờ để lại tham chiếu treo mà người dùng nhìn thấy.

### 8.2. Vòng đời trạng thái document

```mermaid
stateDiagram-v2
    [*] --> UPLOADING
    UPLOADING --> UPLOADED: file stored and DB row committed
    UPLOADING --> UPLOAD_FAILED: store failed
    UPLOADED --> PROCESSING: ingest job started
    PROCESSING --> READY: all stages done and index published
    PROCESSING --> PARTIAL: some assets or chunks failed
    PROCESSING --> FAILED: parse or index failed after retries
    PARTIAL --> PROCESSING: retry failed parts
    FAILED --> PROCESSING: manual or auto retry
    READY --> PROCESSING: new version or reindex
    READY --> DELETING: user deletes
    FAILED --> DELETING: user deletes
    UPLOADED --> DELETING: user deletes
    DELETING --> [*]: all stores cleaned
```

Ghi chú: `DocumentStatus` hiện tại có ít nhất `UPLOADED`. Các giá trị còn lại chưa xác minh trong enum. Bảng trên là **trạng thái đích**, cần đối chiếu enum trước khi áp dụng.

### 8.3. Các tình huống

| # | Tình huống | Thứ tự xử lý | Trạng thái sau cùng | Thu dọn và retry |
|---|---|---|---|---|
| S1 | **Upload thất bại** | (1) Ghi file vào `tmp` hoặc key cuối. (2) Tính hash. (3) Commit DB `documents`, `document_versions`. Nếu bước 1 lỗi thì không có row DB. Nếu bước 3 lỗi thì file mồ côi | Bước 1 lỗi: không có gì. Bước 3 lỗi: không có document | Reconciler quét object `original/` không có row `document_versions` quá 1 giờ rồi xóa. Client được phép thử lại upload (dùng hash để tránh trùng) |
| S2 | **Parsing thất bại** | Job ở stage PARSE lỗi | Job `FAILED` hoặc retry, document `FAILED`, không có chunk, không có vector | Retry theo `max_attempts` với backoff. Ghi `job_attempts`. Lỗi vĩnh viễn (file hỏng, định dạng không hỗ trợ) không retry. Sau khi thất bại, dọn `tmp/{job_id}` |
| S3 | **Indexing thất bại** (đã chunk, embed hoặc upsert lỗi giữa chừng) | Chunk đã ghi vào PG, vector chỉ ghi một phần | `PROCESSING`, rồi `PARTIAL` hoặc `FAILED`. **Chưa công bố READY** | Upsert vector idempotent theo `chunk_id`. Retry tiếp tục từ chunk chưa có vector (so sánh `content_hash` và danh sách id). Chỉ chuyển `READY` khi `vector_count == chunk_count` |
| S4 | **Xóa document** | (1) PG: đánh dấu `DELETING` (và `deleted_at`) trong một transaction, loại khỏi mọi truy vấn của người dùng. (2) Ghi `outbox_events`: xóa vector, xóa object, xóa BM25. (3) Worker thực hiện. (4) Khi cả ba xong, xóa cứng hàng PG | Người dùng thấy tài liệu biến mất ngay | Mỗi bước xóa idempotent. Nếu lỗi, outbox retry. Reconciler kiểm tra `DELETING` quá lâu và cảnh báo. Retrieval luôn lọc theo danh sách document hợp lệ từ PG hoặc `is_current`, nên vector mồ côi chưa bị dọn cũng không xuất hiện trong câu trả lời |
| S5 | **Document được cập nhật** | (1) Tạo `document_versions` mới (v+1, `is_current=false`). (2) Ingest v+1 vào index. (3) Khi `READY`, **một transaction PG** đổi `is_current`. (4) Outbox xóa vector và object của v cũ (sau grace period) | Người dùng luôn thấy bản cũ cho đến khi bản mới sẵn sàng | Nếu ingest v+1 lỗi thì v cũ vẫn phục vụ, v+1 ở `FAILED` và có thể retry hoặc xóa |
| S6 | **Reindexing** | Blue/green (mục 4.7) | Chuyển `ACTIVE` nguyên tử | Lỗi: giữ index cũ, đánh dấu index mới `FAILED`, xóa collection dở dang |
| S7 | **Partial Processing Failure** (text thành công, ảnh hoặc bảng thất bại) | Theo từng stage và từng asset: lưu kết quả stage đã xong | `PARTIAL`. Text vẫn có thể tìm kiếm (nếu chính sách cho phép), asset lỗi ghi vào `job_attempts` | Retry **chỉ phần lỗi**, không chạy lại từ đầu. Mỗi stage có checkpoint (đã có gì trong `document_assets` và vector) |
| S8 | **Worker chết giữa chừng** | Job `RUNNING` quá hạn lease | Quay về `QUEUED` | Worker khi khởi động hỏi backend lấy job mồ côi (đã có cơ chế "recover orphaned job"). Thêm `lease_expires_at` để phát hiện chính xác |
| S9 | **Backend gọi RAG thất bại** sau khi tạo document | Job vẫn `QUEUED` trong PG | Không mất việc | Poller của backend gửi lại job `QUEUED` quá thời gian. Yêu cầu sang RAG phải idempotent theo `job_id` |
| S10 | **Citation trỏ tới chunk đã bị xóa** | Tin nhắn cũ vẫn giữ `sources` JSON | Hiển thị "nguồn không còn khả dụng" | Frontend và API chịu được tham chiếu không còn. Không xóa tin nhắn khi xóa document |

### 8.4. Reconciler (kiểm tra nhất quán định kỳ)

Job nền chạy hằng ngày (và theo yêu cầu), **chỉ báo cáo và sửa an toàn**:

| Kiểm tra | Hành động |
|---|---|
| Object trong `original/` không có row tham chiếu quá 1 giờ | Xóa (mồ côi) |
| Row `document_versions` có `storage_key` không tồn tại | Đánh dấu lỗi, cảnh báo |
| Vector có `document_id` không còn trong PG | Xóa |
| Document `READY` nhưng `vector_count != chunk_count` | Đưa về `PROCESSING` và tạo job sửa |
| Document `DELETING` quá 24 giờ | Cảnh báo và retry outbox |
| Job `RUNNING` quá lease | Đưa về `QUEUED` |
| `documents.chunk_count != rag_documents.chunk_count` | Cảnh báo, đồng bộ từ nguồn chuẩn |

### 8.5. Idempotency và retry

- Khóa idempotency cho job: `(document_version_id, stage, index_version)`.
- API RAG gọi về backend (upsert chunk, cập nhật status) nhận `chunk_id`, `job_id` làm khóa. Upsert, không insert thuần.
- Retry dùng exponential backoff có jitter. Phân biệt lỗi tạm (mạng, 429, 5xx) và lỗi vĩnh viễn (định dạng không hỗ trợ, file hỏng).
- Mỗi thao tác xóa ở kho thứ cấp coi "không tìm thấy" là thành công.

---

## 9. Migration Considerations

Task này **không thực hiện migration**. Phần dưới là kế hoạch để các task sau dùng.

### 9.1. Điều kiện tiên quyết

| # | Việc | Lý do |
|---|---|---|
| M0 | Xác nhận có Flyway/Liquibase trong `pom.xml` hay không (chưa kiểm tra) | Quyết định cách thực hiện |
| M1 | Chuyển từ `ddl-auto=update` sang migration có phiên bản. Đặt `ddl-auto=validate` hoặc `none` ở môi trường thật | `update` không thể xóa cột, đổi kiểu, thêm FK an toàn, và không có lịch sử |
| M2 | Dump schema hiện tại thành baseline migration `V1__baseline.sql` (khớp DB đang chạy) | Điểm xuất phát |
| M3 | Đối chiếu script `backend/db/sprint3_provider_model.sql` (README nhắc, chưa mở) với entity | Tránh trùng và xung đột |
| M4 | Đọc 12 entity chưa đối chiếu | Hoàn thiện phần Provider, Usage, MCP |
| M5 | Backup đầy đủ trước mọi migration | An toàn |

### 9.2. Nguyên tắc: Expand, Migrate, Contract

Mỗi thay đổi phá vỡ chia 3 bước, mỗi bước là một lần phát hành riêng:

1. **Expand:** thêm cột, bảng, index mới (nullable hoặc có default). Ứng dụng cũ vẫn chạy.
2. **Migrate:** backfill dữ liệu, ứng dụng ghi cả hai nơi, rồi chuyển đọc sang nơi mới.
3. **Contract:** sau khi ổn định, thêm `NOT NULL`, FK, ràng buộc và xóa cột cũ.

### 9.3. Kế hoạch theo đợt

| Đợt | Nội dung | Rủi ro | Ghi chú |
|---|---|---|---|
| **D1** | Baseline Flyway. Chuyển `ddl-auto` sang `validate` | Thấp | Chưa đổi schema |
| **D2** | Thêm index còn thiếu (mục 7.1). Dùng `CREATE INDEX CONCURRENTLY` | Thấp | Cần migration không nằm trong transaction |
| **D3** | Sửa tính toàn vẹn: `rag_documents.workspace_id` sang uuid, thêm FK (F1, F2, F3, F4) | **Cao** | Trước khi thêm FK phải dọn dữ liệu mồ côi: chunk không có document, document không có workspace, `workspace_id` không phải UUID hợp lệ. Dùng `NOT VALID` rồi `VALIDATE CONSTRAINT` để giảm khóa |
| **D4** | Thêm `workspace_id`, `document_version_id`, `stage`, `idempotency_key` vào chunk và job (nullable, backfill từ `rag_documents`) | Trung bình | Backfill theo lô, không khóa bảng lớn |
| **D5** | Thêm `document_versions`, `document_assets`. Backfill mỗi document hiện có thành version 1 (`content_hash` lấy từ `rag_documents.checksum`) | Trung bình | Các document cũ không có checksum ở `documents` |
| **D6** | `embedding_indexes` và blue/green. Đăng ký index hiện có là version 1 | Trung bình | Cần biết đúng model embedding đang dùng. Mặc định `dummy` ở dev |
| **D7** | `audit_logs`, `outbox_events`, `job_attempts` | Thấp | Bảng mới, không ảnh hưởng dữ liệu cũ |
| **D8** | `roles`, `permissions` và seed. Chạy song song với enum | Trung bình | Tương thích ngược |
| **D9** | Chuyển `*_json TEXT` sang `jsonb` | Thấp đến trung bình | Dữ liệu không hợp lệ làm migration lỗi, cần kiểm tra trước |
| **D10** | Trừu tượng hóa storage (`storage_key`), chuyển sang S3 nếu cần | Trung bình | Di chuyển file và cập nhật key. Cần chạy kiểm tra băm |

### 9.4. Tương thích rag-service và mcp-server

- rag-service không có DB quan hệ riêng. Thay đổi schema backend **chỉ** ảnh hưởng qua các DTO của API nội bộ (`RagDocumentRegisterRequest`, `RagChunkUpsertRequest`, `RagIngestJobCreateRequest`...). Thêm trường vào DTO phải ở dạng **tùy chọn** để RAG phiên bản cũ vẫn chạy.
- Đổi `workspaceId` từ chuỗi sang UUID ở API phải giữ chấp nhận chuỗi UUID hợp lệ.
- Thay đổi vector payload hoặc collection cần reindex (blue/green), không thay tại chỗ.

---

## 10. Risks and Trade-offs

### 10.1. Risks

| Rủi ro | Tác động | Giảm thiểu |
|---|---|---|
| `ddl-auto=update` trên môi trường thật | Schema trôi, không có lịch sử, không thể rollback | D1: Flyway baseline, `validate` |
| Thiếu FK ở `rag_*` (F1 đến F4) | Dữ liệu mồ côi, chunk không có document, rò rỉ giữa workspace | D3 kèm dọn dữ liệu và `NOT VALID` rồi `VALIDATE` |
| `rag_documents.workspace_id` nullable | Document không gắn workspace, bỏ qua cô lập | Backfill và `NOT NULL` ở D3. Retrieval fail-closed khi thiếu workspace |
| Lọc workspace sai ở vector store | **Rò rỉ dữ liệu giữa tenant** | Tham số bắt buộc ở `VectorStore`, test cô lập tự động, cân nhắc collection riêng cho dữ liệu nhạy cảm |
| Vector và PG lệch | Citation sai, tài liệu "READY" nhưng không tìm được | Commit READY chỉ sau khi đếm vector khớp, reconciler, idempotent retry |
| Đổi embedding model nhưng truy vấn bằng model cũ | Kết quả vô nghĩa, lỗi dimension | `embedding_indexes` là bắt buộc, kiểm tra khi truy vấn |
| Xóa không hoàn tất ở kho thứ cấp | Rác, và có thể lộ dữ liệu đã xóa | Ẩn trước, xóa sau qua outbox. Retrieval lọc theo PG |
| Local FS không backup, không scale | Mất file gốc (không dựng lại được) | Backup volume, `FileStoragePort`, kế hoạch S3 |
| Path traversal và `storage_path` do client gửi | Đọc hoặc ghi file ngoài thư mục | Xem lại `DocumentCreateRequest` (nhận `storagePath` từ client). Backend phải tự sinh key, không tin đường dẫn từ client |
| Chunk text lớn trong PG | Bảng phình, backup chậm | Theo dõi kích thước. Cân nhắc partition theo workspace hoặc `TOAST` nén. Chấp nhận giai đoạn đầu |
| Audit log tăng nhanh | Chậm truy vấn | Partition theo tháng, retention |
| Secret mặc định trong `application.properties` | Lộ DB, mail, JWT (đã nêu ở audit) | Không thuộc tài liệu này nhưng ảnh hưởng trực tiếp tới bảo mật dữ liệu. Xử lý ở task bảo mật |
| Mô hình role mới chạy song song với enum | Hai nguồn quyền mâu thuẫn | Một nguồn chính tại mỗi thời điểm, có test tương đương |

### 10.2. Trade-offs

| Quyết định | Lợi ích | Chi phí |
|---|---|---|
| PostgreSQL là nguồn duy nhất, vector là dẫn xuất | Đơn giản, luôn dựng lại được | Reindex tốn thời gian và chi phí embedding |
| Một collection theo model và dimension, lọc workspace bằng payload | Ít collection, dễ vận hành | Lọc sai là rò rỉ. Cô lập kém hơn collection riêng |
| Blue/green reindex | Không gián đoạn, rollback dễ | Tốn gấp đôi dung lượng vector tạm thời |
| Outbox thay vì message broker | Không thêm hạ tầng, đảm bảo giao hàng | Độ trễ do polling. Cần job poller |
| Ẩn trước, xóa sau | Không có tham chiếu treo | Dữ liệu tồn tại tạm thời sau khi xóa. Cần retention rõ ràng cho yêu cầu xóa dữ liệu |
| Denormalize `workspace_id` vào chunk, job, asset | Lọc và phân quyền nhanh | Dư thừa, cần ràng buộc nhất quán (composite FK hoặc trigger/kiểm tra) |
| Chưa thêm Redis, broker, graph DB | Ít thành phần để vận hành | Giới hạn khi mở rộng ngang. Thêm khi có nhu cầu đo được |
| Soft delete cho document | Khôi phục được, xóa an toàn | Mọi truy vấn phải lọc. Cần job xóa cứng |
| Lưu text chunk trong PG, không trong vector payload | Một nguồn sự thật | Retrieval cần thêm một lần đọc PG, hoặc chấp nhận bản sao |
| `jsonb` cho metadata | Linh hoạt, lọc được | Schema lỏng, cần validate ở ứng dụng |

---

## 11. Acceptance Criteria

1. Mỗi bảng thuộc workspace có `workspace_id NOT NULL` và FK (hoặc có lý do ghi trong ADR, ví dụ `audit_logs`).
2. Mọi quan hệ logic hiện có (F1 đến F4) có FK hoặc có quyết định chấp nhận ghi lại.
3. Không có đường dẫn tuyệt đối do client cung cấp được dùng làm `storage_key`.
4. Truy vấn vector luôn có `workspace_id` bắt buộc, có test cô lập giữa workspace.
5. Mỗi vector thuộc một `index_version` và `embedding_indexes` ghi đủ provider, model, dimension. Không có tên provider nào hardcode trong schema.
6. Document chỉ ở `READY` khi số vector khớp số chunk.
7. Xóa document ẩn khỏi người dùng ngay và dọn kho thứ cấp bất đồng bộ, idempotent.
8. Mọi migration có phiên bản, có kế hoạch rollback, chạy được trên bản sao dữ liệu thật trước.
9. Cập nhật tài liệu này khi thêm bảng, collection hoặc loại object mới.

---

## 12. Open Questions

| # | Câu hỏi |
|---|---|
| OQ1 | Quan hệ `Project` và `Workspace`: project nằm trong workspace (thêm `workspace_id`) hay là "view" của workspace Academy? `ChatSession` đang giữ cả hai |
| OQ2 | `rag_documents` có nên gộp vào `documents` (cùng PK) hay giữ là bảng catalog tách rời? |
| OQ3 | `DocumentStatus` và `RagDocumentStatus` hiện có đúng những giá trị nào? Có cần hợp nhất không? |
| OQ4 | Có cần xóa mềm cho `documents` và `workspaces` không, và retention bao lâu? |
| OQ5 | Dedup theo `checksum` trong phạm vi workspace hay toàn hệ thống? (Hiện chỉ có index theo `workspace_id, checksum`) |
| OQ6 | Qdrant đang chạy chế độ nào (local, server) và payload hiện tại gồm những trường nào? Cần đọc `qdrant_store.py` |
| OQ7 | Embedding model hiện đang dùng ở môi trường thật là gì, và `dummy` có chỉ dùng ở dev không? |
| OQ8 | Có yêu cầu pháp lý hoặc doanh nghiệp về vị trí lưu trữ, mã hóa file gốc, thời hạn lưu giữ không? |
| OQ9 | BM25 file toàn cục có chịu được số lượng workspace dự kiến không? Cần partition hoặc chuyển sang kho khác? |
| OQ10 | Có dự định đa instance backend không (ảnh hưởng tới việc bắt buộc chuyển storage sang S3 và lock)? |
