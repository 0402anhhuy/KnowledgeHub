# P0.5 — API Contract Design

> Status: Design baseline for Phase 1  
> Repository inspected: `0402anhhuy/KnowledgeHub` (default branch `main`)  
> Scope: React → Spring Boot → Python RAG Core; MCP as an optional integration boundary.  
> Important: this document distinguishes **Observed** (present in the inspected source) from **Target** (recommended contract). It does not claim that proposed endpoints are already implemented.

## 1. Goals and decisions

This contract is the interface baseline for implementation. It aims to prevent frontend/backend drift, preserve current clients, and keep the AI core replaceable.

### 1.1 Architecture ownership

| Component | Owns | Must not become source of truth for |
|---|---|---|
| React | UI state, client-side validation, rendering, upload progress | authorization, business rules, provider secrets |
| Spring Boot | identity, access control, workspaces, memberships, document metadata, conversations, jobs, provider credentials, audit | parsing, chunking, embeddings, retrieval algorithms |
| Python FastAPI | parsing, normalization, chunking, embedding, vector/BM25 indexes, retrieval, reranking, generation | users, workspace membership, final authorization |
| Node MCP Server | MCP tools/resources/prompts and MCP transport | user/workspace business data |
| External providers | model inference and embedding inference | application permissions and persistence |

Spring Boot is the public API gateway and authorization authority. The browser must not call the Python service or provider APIs directly. Python endpoints are private service APIs reachable only from trusted services.

### 1.2 Contract decisions

1. Public REST base path for new contracts: `/api/v1`.
2. Existing `/api/**` endpoints remain supported as legacy routes until an explicit migration plan and deprecation window are approved. Do not rename or remove them as part of P0.5.
3. Internal Python API remains separately versioned at `/api/v1` and `/api/v2` behind the private service network. Do not expose it through the public gateway.
4. JSON uses camelCase at public boundaries. Internal Python models may use snake_case but must declare aliases.
5. UUIDs are serialized as strings; timestamps use ISO-8601 UTC (RFC 3339).
6. Spring owns resource authorization. Python receives a trusted principal/workspace context from Spring and independently rejects missing or malformed context; it does not infer membership from caller-supplied IDs.
7. Long-running ingestion returns `202 Accepted` with a job resource. Chat streaming uses SSE. Polling is the baseline for job status; WebSocket is not required for one-way progress.
8. Mutating requests that may be retried support `Idempotency-Key` where specified.
9. API schemas are documented first; implementation and generated clients follow the contract, not the other way around.

## 2. Source inventory — observed implementation

The repository currently has no checked-in OpenAPI YAML/JSON document and no checked-in Swagger UI configuration for Spring Boot. FastAPI creates its OpenAPI schema automatically and exposes `/docs` outside production; production disables the interactive docs route. The Spring Boot dependency scan found `spring-boot-starter-web` but no Springdoc/Swagger dependency. Therefore, this Markdown contract is the current design artifact; adding Springdoc or exporting FastAPI OpenAPI is a later implementation task, not a prerequisite for this document.

### 2.1 Frontend API client

Frontend API calls are centralized in `frontend/src/api/client.js`, with feature wrappers in `auth.js`, `documents.js`, `study.js`, `providers.js`, and `mcp.js`.

| Feature wrapper | Observed calls | Notes |
|---|---|---|
| `authApi` | `POST /auth/login`, `POST /auth/register`, `POST /auth/send-otp`, `POST /auth/verify-otp`, `GET /auth/me` | Refresh is handled by shared client logic; backend also has `POST /auth/refresh`. |
| `documentApi` | `GET /documents?workspaceId&courseCode&fileType&status`, `GET /documents/{id}`, `POST /documents/upload`, `POST /documents/import-url`, `GET /documents/{id}/ingest-status`, `GET /documents/{id}/preview`, `GET /documents/{id}/download`, `DELETE /documents/{id}` | Multipart upload; optional XHR upload progress and abort support. |
| `studyApi` | `GET /study`, `GET/POST /study/sessions`, `PATCH/DELETE /study/sessions/{id}`, source attach/detach/select, message, feedback, flashcards, quiz, progress, compare, studio, notes | Chat is currently request/response, not SSE from this wrapper. |
| `providerApi` | `GET /providers/catalog`, `GET /providers/models` | Public authenticated catalog view. |
| `mcpApi` | `GET/POST /mcp/tokens`, `DELETE /mcp/tokens/{id}` | Personal MCP token management. |

The shared client adds bearer authentication, refresh coordination, JSON response unwrapping, and session-expired notification. Upload uses multipart form data and must not set a JSON content type manually.

### 2.2 Spring Boot controllers

Observed controller mappings (base paths included):

| Group | Method + path | Purpose / source |
|---|---|---|
| Auth | `POST /api/auth/send-otp` | Send OTP — `AuthController` |
| Auth | `POST /api/auth/verify-otp` | Verify OTP — `AuthController` |
| Auth | `POST /api/auth/register` | Register — `AuthController` |
| Auth | `POST /api/auth/login` | Login — `AuthController` |
| Auth | `POST /api/auth/refresh` | Refresh session — `AuthController` |
| Auth | `GET /api/auth/me` | Current principal — `AuthController` |
| Health | `GET /api/health` | Backend health — `HealthController` |
| Academy/workspace-like | `GET /api/academy/projects/{projectId}` | Read project — `AcademyProjectController` |
| Academy/workspace-like | `PATCH /api/academy/projects/{projectId}` | Update project — `AcademyProjectController` |
| Academy/workspace-like | `POST /api/academy/projects/{projectId}/archive` | Archive project — `AcademyProjectController` |
| Academy/workspace-like | `DELETE /api/academy/projects/{projectId}` | Delete project — `AcademyProjectController` |
| Documents | `POST /api/documents/upload` | Multipart upload — `AcademyDocumentController` |
| Documents | `POST /api/documents/import-url` | Import URL — `AcademyDocumentController` |
| Documents | `GET /api/documents/{id}` | Document detail |
| Documents | `GET /api/documents/{id}/download` | Download binary |
| Documents | `GET /api/documents/{id}/preview` | Preview binary |
| Documents | `GET /api/documents/{id}/ingest-status` | Processing status |
| Documents | `PATCH /api/documents/{id}` | Update metadata |
| Documents | `DELETE /api/documents/{id}` | Delete document |
| RAG catalog | `PUT /api/rag/documents/{documentId}` | Register/synchronize document metadata — `RagCatalogController` |
| RAG catalog | `GET /api/rag/documents/{documentId}` | Read RAG document |
| RAG catalog | `GET /api/rag/documents?workspaceId&status` | List RAG documents |
| RAG catalog | `PATCH /api/rag/documents/{documentId}/status` | Update indexing status |
| RAG catalog | `PUT /api/rag/documents/{documentId}/job?jobId` | Associate job |
| RAG catalog | `PUT /api/rag/documents/{documentId}/chunks` | Upsert chunks |
| RAG catalog | `GET /api/rag/documents/{documentId}/chunks` | List document chunks |
| RAG catalog | `GET /api/rag/chunks?documentIds&limit` | List chunks |
| RAG catalog | `DELETE /api/rag/documents/{documentId}` | Delete RAG document |
| Jobs | `POST /api/rag/ingest/jobs` | Create ingest job — `RagIngestJobController` |
| Jobs | `GET /api/rag/ingest/jobs/{jobId}` | Get job |
| Jobs | `GET /api/rag/ingest/jobs?status&limit` | List jobs |
| Jobs | `PATCH /api/rag/ingest/jobs/{jobId}` | Update job |
| Jobs/internal worker | `POST /api/rag/ingest/jobs/next` | Claim next job; worker-only |
| Jobs/internal worker | `POST /api/rag/ingest/jobs/recover?staleAfterSeconds&maxAttempts` | Recover stale jobs; worker/admin-only |
| Study/chat | `GET /api/study/tools`, `GET /api/study?workspaceId&sessionId` | Study workspace and tools — `StudyController` |
| Study/chat | `GET /api/study/sessions?workspaceId`, `POST /api/study/sessions?workspaceId` | List/create conversations |
| Study/chat | `PATCH/DELETE /api/study/sessions/{sessionId}` | Rename/delete conversation |
| Study/chat | `POST /api/study/sessions/{sessionId}/messages` | Send chat message |
| Study/chat | `PATCH /api/study/sessions/{sessionId}/messages/{messageId}/feedback` | Feedback |
| Study/sources | `POST /api/study/sessions/{sessionId}/sources` | Attach source |
| Study/sources | `PATCH /api/study/sessions/{sessionId}/sources/{attachmentId}?checked` | Enable/disable source |
| Study/sources | `PATCH /api/study/sessions/{sessionId}/sources/select-all?checked` | Toggle all sources |
| Study/sources | `DELETE /api/study/sessions/{sessionId}/sources/{attachmentId}` | Detach source |
| Study tools | `POST /api/study/sessions/{sessionId}/flashcards/generate` | Generate flashcards |
| Study tools | `GET /api/study/flashcards?workspaceId&dueOnly` | List flashcards |
| Study tools | `POST /api/study/flashcards/{cardId}/review`, `PATCH /api/study/flashcards/{cardId}/learned?learned` | Review/mark learned |
| Study tools | `POST /api/study/sessions/{sessionId}/quiz/generate`, `POST /api/study/quizzes/submit` | Generate/submit quiz |
| Study tools | `GET /api/study/progress?workspaceId`, `POST /api/study/sessions/{sessionId}/compare`, `POST /api/study/sessions/{sessionId}/studio` | Progress/compare/studio |
| Study notes | `POST /api/study/notes`, `DELETE /api/study/sessions/{sessionId}/notes/{noteId}` | Notes |
| Providers | `GET /api/providers/catalog`, `GET /api/providers/models?projectId` | Provider catalog — `ProviderCatalogController` |
| Internal provider | `GET /api/internal/rag/providers/resolve?projectId&userId&purpose&provider&model` | Internal credential resolution — `InternalProviderController`; must not be public |
| MCP tokens | `GET/POST /api/mcp/tokens`, `DELETE /api/mcp/tokens/{tokenId}` | PAT lifecycle — `McpTokenController` |
| User | `GET /api/users/{id}`, `GET /api/users/by-email`, `PATCH /api/users/{id}`, `PATCH /api/users/{id}/status`, `DELETE /api/users/{id}` | User administration — enforce role/ownership |
| RAG utility | `GET /api/rag/health`, `POST /api/rag/document-context` | `RagController` / `RagStudioController` |
| Skills | `GET /api/skills` | Skill catalog |

Note: `DocumentRagController` is commented out and is not an active route. Do not count it as an implemented endpoint.

### 2.3 Python RAG Service

FastAPI mounts routers under `/api/v1` and `/api/v2`. The v1 routers include health, observability, chat, agent, documents, retrieval, and study. The v2 router currently includes document routes.

| Method + path | Purpose | Auth / notes |
|---|---|---|
| `POST /api/v1/chat/completions` | Non-streaming RAG/chat completion | `X-API-Key` plus trusted principal context |
| `POST /api/v1/chat/stream` | SSE chat response | `X-API-Key`; streaming response |
| `POST /api/v1/documents/upload` | Upload and ingest | `X-API-Key` + principal |
| `POST /api/v1/documents/import-url` | Import remote URL | `X-API-Key` + principal |
| `GET /api/v1/documents` | List indexed documents | `X-API-Key` + principal |
| `GET /api/v1/documents/jobs/{job_id}` | Read ingestion job | `X-API-Key` + principal |
| `DELETE /api/v1/documents/{document_id}` | Delete indexed document | `X-API-Key` + principal |
| `POST /api/v1/retrieval/search` | Hybrid retrieval | `X-API-Key` + principal |
| `GET /api/v1/skills` | List skills | Router-level API key |
| `POST /api/v1/agent/stream` | Stream agent events | Router-level API key |
| `POST /api/v1/study/compare` | Compare sources | `X-API-Key` + principal |
| `POST /api/v1/study/flashcards` | Generate flashcards | `X-API-Key` + principal |
| `POST /api/v1/study/exams` | Generate exam | `X-API-Key` + principal |
| `GET /api/v1/health/liveness` | Process liveness | No user auth |
| `GET /api/v1/health/readiness` | Dependency readiness | No user auth |
| `POST /api/v2/documents/upload` | V2 upload flow | `X-API-Key` + principal |
| `GET /api/v2/documents/{document_id}/status` | V2 processing status | `X-API-Key` + principal |
| `GET /api/v2/documents` | V2 document listing | `X-API-Key` + principal |

The v1 chat request includes `query`, `workspaceId`, optional `documentIds`, `conversation_id`, `projectId`, `userId`, `provider`, `model`, `tutorMode`, and `chat_history`. `documentIds: []` explicitly means general chat without retrieval; omitting `documentIds` allows workspace retrieval. Preserve this semantic distinction in any adapter.

### 2.4 Node.js MCP Server

The MCP server exposes STDIO and Streamable HTTP transports. HTTP uses `POST /mcp`, requires `Authorization: Bearer <RAG_HUB_MCP_TOKEN>`, and creates a stateless MCP server instance per request. `GET /health` is a transport health route; GET/DELETE `/mcp` return 405.

MCP tools observed include notebook/source listing, source search, notebook Q&A, and connector import tools (YouTube playlist, Obsidian vault, Drive folder). The MCP server calls Spring public REST routes through its API client using the PAT as bearer token. MCP JSON-RPC is not the same response contract as REST and must remain separately documented.

## 3. Target public API

### 3.1 Public API groups

The following is the canonical contract for Phase 1. It deliberately keeps the surface small and does not duplicate internal Python endpoints.

| Group | Endpoint | Method | Auth | Permission | Status |
|---|---|---|---|---|---|
| Authentication | `/api/v1/auth/register` | POST | Public | — | Target; legacy `/api/auth/register` remains |
| Authentication | `/api/v1/auth/login` | POST | Public | — | Target; legacy remains |
| Authentication | `/api/v1/auth/refresh` | POST | Refresh token | — | Target; legacy remains |
| Authentication | `/api/v1/auth/logout` | POST | Bearer | Own session | Add only if refresh-token revocation is implemented |
| Authentication | `/api/v1/auth/me` | GET | Bearer | Authenticated | Target; legacy remains |
| Workspace | `/api/v1/workspaces` | GET, POST | Bearer | list/create own or member workspaces | Target; no generic workspace controller was found |
| Workspace | `/api/v1/workspaces/{workspaceId}` | GET, PATCH, DELETE | Bearer | owner/admin for mutation | Target |
| Members | `/api/v1/workspaces/{workspaceId}/members` | GET, POST | Bearer | owner/admin; member may read | Target |
| Members | `/api/v1/workspaces/{workspaceId}/members/{userId}` | PATCH, DELETE | Bearer | owner/admin | Target |
| Documents | `/api/v1/workspaces/{workspaceId}/documents` | GET, POST | Bearer | workspace reader for GET; contributor for POST | Target; POST is metadata registration only |
| Documents | `/api/v1/documents/{documentId}` | GET, PATCH, DELETE | Bearer | workspace reader/editor/owner | Target; legacy `/api/documents/{id}` remains |
| Documents | `/api/v1/documents/{documentId}/content` | GET | Bearer | workspace reader | Target binary download; use signed object URL only if explicitly designed |
| Processing | `/api/v1/documents/{documentId}/process` | POST | Bearer | workspace contributor | Target; returns 202 job |
| Search | `/api/v1/workspaces/{workspaceId}/search` | POST | Bearer | workspace reader | Target |
| Chat | `/api/v1/workspaces/{workspaceId}/conversations` | GET, POST | Bearer | workspace reader/contributor | Target; legacy `/api/study/sessions` remains |
| Chat | `/api/v1/conversations/{conversationId}` | GET, PATCH, DELETE | Bearer | conversation owner or workspace editor | Target |
| Chat | `/api/v1/conversations/{conversationId}/messages` | POST | Bearer | conversation owner/workspace contributor | Target; sync mode |
| Chat | `/api/v1/conversations/{conversationId}/messages:stream` | POST | Bearer | conversation owner/workspace contributor | Target SSE |
| Jobs | `/api/v1/jobs/{jobId}` | GET | Bearer | workspace reader or job owner | Target |
| Jobs | `/api/v1/jobs/{jobId}/cancel` | POST | Bearer | job owner/workspace editor | Target; cooperative cancellation |
| Providers | `/api/v1/providers` | GET | Bearer | authenticated | Target catalog; legacy catalog remains |
| Providers | `/api/v1/users/me/providers` | GET, POST | Bearer | own account | Add only when user-managed credentials are part of scope |
| Providers | `/api/v1/users/me/providers/{providerId}` | PATCH, DELETE | Bearer | own account | Same condition |
| Health | `/api/v1/health/live`, `/api/v1/health/ready` | GET | Internal/monitoring | — | Target public gateway health; readiness may be restricted |

Workspace members, user provider credential CRUD, logout, and generic workspace CRUD are not represented as active generic APIs in the inspected controller inventory. They are target capabilities, not claims about current implementation. Existing Academy projects may be mapped to workspaces only after confirming domain equivalence; do not silently equate the two models.

### 3.2 Common conventions

**Identifiers and timestamps**
- Path IDs are UUID strings unless the resource is an opaque job ID.
- `createdAt`, `updatedAt`, `startedAt`, `completedAt` are UTC RFC 3339 timestamps.

**Separate resource state vocabularies (target wire contract)**
- **Job status:** `QUEUED`, `RUNNING`, `RETRYING`, `COMPLETED`, `FAILED`, `CANCELLED`. `CANCEL_REQUESTED` may be exposed only if the implementation persists and reports this intermediate state consistently; otherwise cancellation remains an operation/command, not a public status.
- **Document status:** `UPLOADED`, `VALIDATING`, `PROCESSING`, `READY`, `PARTIAL`, `NEEDS_OCR`, `FAILED`, `QUARANTINED`, `DELETING`, `DELETED` (final subset to be frozen with the document lifecycle ADR).
- Do not use `PROCESSING` as a Job status or `COMPLETED` as a Document status. `SUCCEEDED` is a legacy compatibility value only and must not appear in new target job responses.

**Pagination**
- Use cursor pagination for potentially large documents, messages, and jobs: `?limit=20&cursor=<opaque>`.
- `limit` defaults to 20, minimum 1, maximum 100.
- Response includes `page.nextCursor` and `page.hasMore`.
- Do not combine cursor and offset parameters in one request.
- Small bounded catalogs may return arrays without pagination.

**Filtering and sorting**
- Filters use documented query names such as `status`, `fileType`, `createdAfter`, `createdBefore`.
- Sorting uses `sort=createdAt:desc`; allow only documented fields and `asc|desc`.
- Unknown filter/sort values return 400 `VALIDATION_ERROR`; never silently ignore invalid security-sensitive filters.

**Validation**
- Validate at both boundary and domain layers.
- Trim strings; reject empty strings after trimming.
- Enforce maximum request sizes, file sizes, list sizes, and MIME allowlists.
- Reject unknown enum values and malformed UUIDs.
- Do not trust `userId`, `role`, or workspace membership supplied by the browser.

**Idempotency**
- Require `Idempotency-Key` for document processing job creation and other retry-prone POST operations with side effects.
- Key scope: authenticated principal + method + normalized route.
- Store request hash and terminal response for a bounded retention period (recommended 24 hours).
- Reusing a key with a different request body returns 409 `IDEMPOTENCY_KEY_REUSED`.
- Do not require idempotency for read-only requests.

## 4. Common request and response envelopes

### 4.1 Success envelope

New public JSON endpoints use:

```json
{
  "success": true,
  "data": {
    "id": "b4b9f2b8-5db7-4dd0-9b2c-9e6b5d45e7a1"
  },
  "meta": {
    "requestId": "req_01J...",
    "timestamp": "2026-12-28T10:30:00Z"
  }
}
```

Paginated response:

```json
{
  "success": true,
  "data": [],
  "page": {
    "limit": 20,
    "nextCursor": "eyJjcmVhdGVkQXQiOi...",
    "hasMore": true
  },
  "meta": {
    "requestId": "req_01J...",
    "timestamp": "2026-12-28T10:30:00Z"
  }
}
```

This is the target envelope. The existing Spring `ApiResponse<T>` currently contains `success`, `message`, and `data`; keep that legacy serialization stable. Introduce `meta` and pagination consistently only for versioned routes or through a compatibility-safe additive change.

### 4.2 Error envelope

All new public API errors use:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request contains invalid fields.",
    "details": [
      {
        "field": "name",
        "reason": "must not be blank"
      }
    ],
    "retryable": false
  },
  "meta": {
    "requestId": "req_01J...",
    "timestamp": "2026-12-28T10:30:00Z"
  }
}
```

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid query/path/body |
| 401 | `UNAUTHENTICATED` | Missing/invalid/expired access token |
| 403 | `FORBIDDEN` | Authenticated but not authorized |
| 404 | `RESOURCE_NOT_FOUND` | Resource absent or intentionally hidden |
| 409 | `CONFLICT` | State conflict, duplicate resource, idempotency conflict |
| 413 | `PAYLOAD_TOO_LARGE` | Upload/body too large |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Unsupported content type |
| 422 | `SEMANTIC_VALIDATION_FAILED` | Valid JSON but invalid domain input |
| 429 | `RATE_LIMITED` | Request quota exceeded |
| 500 | `INTERNAL_ERROR` | Unexpected application error |
| 502 | `UPSTREAM_ERROR` | RAG service/provider failure |
| 503 | `SERVICE_UNAVAILABLE` | Dependency unavailable |
| 504 | `UPSTREAM_TIMEOUT` | Upstream timed out |

Never return stack traces, provider secrets, raw SQL, filesystem paths, or internal hostnames. Include `requestId` in logs and responses. Existing Python `ApiError` and Spring exception responses must be adapted at the public gateway; MCP errors remain JSON-RPC/MCP tool errors.

## 5. Detailed endpoint contracts

### 5.1 Create workspace

- **Endpoint:** `POST /api/v1/workspaces`
- **Purpose:** Create a workspace/knowledge collection.
- **Authentication:** Bearer access token.
- **Permission:** Authenticated user; owner is derived from token.
- **Path parameters:** None.
- **Query parameters:** None.
- **Request schema:**

```json
{
  "name": "Distributed Systems",
  "description": "Course and research materials",
  "visibility": "PRIVATE"
}
```

- **Response:** `201 Created`

```json
{
  "success": true,
  "data": {
    "id": "b4b9f2b8-5db7-4dd0-9b2c-9e6b5d45e7a1",
    "name": "Distributed Systems",
    "description": "Course and research materials",
    "visibility": "PRIVATE",
    "ownerId": "2d8f..."
  },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:30:00Z" }
}
```

- **Errors:** 400 invalid name/visibility; 401 unauthenticated; 409 duplicate name if uniqueness is enforced; 422 domain validation.
- **Implementation:** Target Spring Boot `WorkspaceController`; not found as a generic controller in inspected source.

### 5.2 List workspace documents

- **Endpoint:** `GET /api/v1/workspaces/{workspaceId}/documents`
- **Purpose:** List documents visible in a workspace.
- **Authentication:** Bearer.
- **Permission:** Workspace owner/member with read permission.
- **Path:** `workspaceId` UUID.
- **Query:** `limit`, `cursor`, `status`, `fileType`, `sort`.
- **Request body:** None.
- **Response:** `200 OK`

```json
{
  "success": true,
  "data": [
    {
      "id": "b0d7...",
      "workspaceId": "b4b9...",
      "fileName": "lecture-01.pdf",
      "mediaType": "application/pdf",
      "sizeBytes": 1258291,
      "status": "READY",
      "pageCount": 32,
      "createdAt": "2026-12-28T10:30:00Z"
    }
  ],
  "page": { "limit": 20, "nextCursor": null, "hasMore": false },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:30:00Z" }
}
```

- **Errors:** 401, 403, 404 workspace not found, 400 invalid filter/cursor.
- **Implementation:** Target Spring Boot controller/repository. Existing `GET /api/documents?workspaceId=...` remains supported.

### 5.3 Upload a document

- **Endpoint:** `POST /api/v1/workspaces/{workspaceId}/documents`
- **Purpose:** Store original binary and create document metadata; ingestion is a separate operation.
- **Authentication:** Bearer.
- **Permission:** Workspace contributor/editor.
- **Path:** `workspaceId` UUID.
- **Query:** None.
- **Request:** `multipart/form-data`, fields: `file` (required), `metadata` (optional JSON string).
- **Response:** `201 Created` with document status `UPLOADED`.

```json
{
  "success": true,
  "data": {
    "id": "b0d7...",
    "workspaceId": "b4b9...",
    "fileName": "lecture-01.pdf",
    "mediaType": "application/pdf",
    "sizeBytes": 1258291,
    "status": "UPLOADED"
  },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:30:00Z" }
}
```

- **Errors:** 400 missing/invalid metadata; 401; 403; 409 duplicate if dedup policy rejects; 413; 415; 507 storage capacity if applicable.
- **Implementation:** Spring stores the original binary and metadata reference in PostgreSQL/object storage. It must not parse or embed in the request thread. Existing `POST /api/documents/upload` remains.

#### 5.3.1 Migration from the current combined RAG upload flow

| Current route / behavior | Target route / behavior | Compatibility rule |
|---|---|---|
| Spring `POST /api/documents/upload` stores the original and invokes the current RAG v2 upload flow; the v2 call combines staging upload + enqueue and returns `202` | `POST /api/v1/documents` stores the original and returns `201 UPLOADED`; a separate `POST /api/v1/documents/{id}/process` returns `202` with a Job resource | Keep the legacy route as an adapter during migration. It should internally call the same upload and process application services, then preserve its legacy response shape. |
| Python `POST /api/v2/documents/upload` | Private internal adapter for the combined legacy flow; eventually replaced by a command that references the immutable original object key | Do not let the v2 route create a second canonical document or an independent job source of truth. |
| Legacy status endpoint may expose lower-case/current job values and RAG document values | Public job resource uses the Job enum above; document detail uses the Document enum above | Map values explicitly at the Spring boundary; never reuse one enum for both resource types. |

Migration order: introduce the target Spring application services and storage reference first; route legacy upload through those services; move Python to read the original via a private object-storage reference; then deprecate the combined v2 upload after clients have migrated. Do not change existing callers until compatibility tests cover both routes.

### 5.4 Start document processing

- **Endpoint:** `POST /api/v1/documents/{documentId}/process`
- **Purpose:** Enqueue parsing, normalization, chunking, embedding and indexing.
- **Authentication:** Bearer.
- **Permission:** Workspace contributor/editor; document must belong to a workspace the principal can modify.
- **Path:** `documentId` UUID.
- **Headers:** `Idempotency-Key` required.
- **Request:**

```json
{
  "pipeline": "DEFAULT",
  "options": {
    "chunkingProfile": "BALANCED",
    "forceReindex": false
  }
}
```

- **Response:** `202 Accepted`

```json
{
  "success": true,
  "data": {
    "jobId": "job_01J...",
    "documentId": "b0d7...",
    "status": "QUEUED",
    "progress": 0,
    "statusUrl": "/api/v1/jobs/job_01J..."
  },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:30:00Z" }
}
```

- **Errors:** 401, 403, 404, 409 already processing, 422 unsupported file/pipeline, 429 queue capacity.
- **Implementation:** Spring creates job record and dispatches internal command to Python/worker. Job state is owned by Spring; Python reports stage/progress/result using an authenticated internal contract.

### 5.5 Search a workspace

- **Endpoint:** `POST /api/v1/workspaces/{workspaceId}/search`
- **Purpose:** Retrieve relevant chunks without LLM answer generation.
- **Authentication:** Bearer.
- **Permission:** Workspace read.
- **Path:** `workspaceId` UUID.
- **Request:**

```json
{
  "query": "Explain consensus in distributed systems",
  "documentIds": [],
  "topK": 8,
  "filters": { "fileTypes": ["PDF"] }
}
```

An omitted `documentIds` means all eligible documents in the workspace. An empty array means no document sources; the caller should use general chat rather than retrieval. Do not overload empty and omitted semantics.

- **Response:** `200 OK`

```json
{
  "success": true,
  "data": {
    "results": [
      {
        "chunkId": "chunk_...",
        "documentId": "b0d7...",
        "fileName": "lecture-01.pdf",
        "page": 12,
        "score": 0.87,
        "text": "A consensus algorithm ...",
        "metadata": { "section": "Consensus" }
      }
    ]
  },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:30:00Z" }
}
```

- **Errors:** 400 invalid query/topK; 401; 403; 404 workspace; 502 retrieval service error; 503 unavailable.
- **Implementation:** Spring authorizes and calls Python `POST /api/v1/retrieval/search`.

### 5.6 Create a conversation and send a message

- **Create:** `POST /api/v1/workspaces/{workspaceId}/conversations`
- **Auth/permission:** Bearer; workspace contributor.
- **Request:** `{ "title": "Consensus notes" }`
- **Response:** `201 Created` with `{ id, workspaceId, title, createdAt }`.
- **Errors:** 401, 403, 404, 422.

**Send message:** `POST /api/v1/conversations/{conversationId}/messages`

- **Auth/permission:** Bearer; conversation owner or workspace contributor.
- **Request:**

```json
{
  "content": "Summarize the key idea.",
  "sourceSelection": {
    "mode": "SELECTED",
    "documentIds": ["b0d7..."]
  },
  "model": { "provider": "OPENROUTER", "name": "model-id" },
  "options": { "tutorMode": false }
}
```

- **Response:** `200 OK`

```json
{
  "success": true,
  "data": {
    "messageId": "msg_01J...",
    "conversationId": "conv_01J...",
    "role": "assistant",
    "content": "The key idea is ...",
    "citations": [
      { "documentId": "b0d7...", "chunkId": "chunk_...", "fileName": "lecture-01.pdf", "page": 12 }
    ],
    "usage": { "inputTokens": 1200, "outputTokens": 180 },
    "createdAt": "2026-12-28T10:30:00Z"
  },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:30:00Z" }
}
```

- **Errors:** 400 empty/oversized content; 401; 403; 404 conversation; 409 invalid conversation state; 429; 502 provider/RAG failure; 504 timeout.
- **Implementation:** Spring persists user message, authorizes source selection, calls Python, then persists assistant response and citations. Never accept authoritative `userId` from the body.

### 5.7 Jobs

**Read:** `GET /api/v1/jobs/{jobId}`; Bearer; job owner or workspace reader. No body.

```json
{
  "success": true,
  "data": {
    "id": "job_01J...",
    "type": "DOCUMENT_INGESTION",
    "resourceId": "b0d7...",
    "status": "RUNNING",
    "progress": 0.45,
    "stage": "EMBEDDING",
    "message": "Embedding chunks",
    "createdAt": "2026-12-28T10:30:00Z",
    "updatedAt": "2026-12-28T10:31:00Z"
  },
  "meta": { "requestId": "req_01J...", "timestamp": "2026-12-28T10:31:00Z" }
}
```

**Cancel:** `POST /api/v1/jobs/{jobId}/cancel`; Bearer; job owner or workspace editor; no request body. Return `202 Accepted` while cancellation is pending, or `200 OK` if already cancelled. Return 409 if the job is terminal or cannot be cancelled.

### 5.8 Providers and health

- `GET /api/v1/providers`: Bearer; returns only provider/model metadata available to the current principal. Never returns API keys or credential ciphertext.
- `GET /api/v1/health/live`: process liveness, no dependency checks.
- `GET /api/v1/health/ready`: dependency readiness; expose only to monitoring/internal network or return a sanitized status publicly.
- Provider credential resolution is internal only. Existing `GET /api/internal/rag/providers/resolve` must not be exposed through public API or frontend.

## 6. Internal service contracts

### 6.1 Spring Boot → Python RAG Core

Network: private service network only. Authentication: service API key (current implementation uses `X-API-Key`) plus trusted principal context. Recommended hardening: rotateable service identity/JWT or mTLS; API key alone does not cryptographically bind forwarded user headers.

Current Spring `RagServiceClient` calls:
- `GET /api/v1/health/readiness`
- `GET /api/v1/skills`
- `POST /api/v1/chat/completions`
- `POST /api/v1/agent/stream` (SSE proxy)
- `POST /api/v1/documents/upload` and related document operations
- `GET /api/v2/documents/{documentId}/status`

Headers currently include `X-API-Key`, `X-User-Id`, and `X-User-Workspaces` where applicable. Proposed internal request envelope:

```json
{
  "requestId": "req_01J...",
  "principal": { "userId": "2d8f...", "workspaceIds": ["b4b9..."] },
  "resource": { "workspaceId": "b4b9...", "documentIds": ["b0d7..."] },
  "payload": { "query": "..." }
}
```

The envelope is illustrative; do not duplicate identity in both body and headers without one canonical rule. Spring must derive principal context from its authenticated session and membership records. Python validates the service credential and required context, scopes every retrieval by workspace, and never treats browser-provided IDs as trusted.

Internal response should include `requestId`, `data`, and machine-readable `error`; Spring translates Python errors into the public error envelope. Preserve upstream status mapping: validation → 400/422, unauthorized internal service → 502/503 operational alert, provider failure → 502, timeout → 504.

### 6.2 Python → model/embedding providers

Python resolves provider/model credentials through Spring's internal provider-resolution endpoint or a secure server-side credential channel. Provider secrets must never be sent to React, logged, returned by API, or stored in job payloads.

Provider adapter responsibilities:
- Normalize provider request/response into internal `ChatModelPort` / `EmbeddingPort`.
- Set explicit connect/read timeouts and bounded retries.
- Retry only transient errors (429/5xx/network); use exponential backoff with jitter and respect provider retry hints.
- Do not retry invalid credentials, invalid model, or malformed request.
- Normalize token usage, finish reason, provider request ID, and error category.
- Keep raw provider error bodies out of public responses.

### 6.3 Spring Boot ↔ MCP

Observed deployment direction: MCP clients connect to the Node MCP Server; the Node server calls Spring REST APIs using a Personal Access Token (`rhmcp_...`). This is **not** a Spring Boot → MCP Client flow in the inspected implementation.

If a future Spring-side MCP client is needed, it must be an optional adapter behind an interface and must not be required for document ingestion, retrieval, or chat. MCP transport uses JSON-RPC and its own tool/resource schemas; map tool failures to MCP `isError` content without leaking internal exceptions.

### 6.4 React → Spring Boot

- Base URL from frontend API configuration; public bearer token only.
- Refresh token handling stays in the shared API client; refresh must be single-flight under concurrent 401 responses.
- Browser never receives Python API key, provider API key, MCP server secret, object-storage secret, or internal service URL.
- Multipart requests leave boundary generation to the browser.
- Cancellation uses `AbortController`; it cancels the client request, not automatically the server-side job unless the job cancellation endpoint is called.

## 7. Streaming and asynchronous processing

### 7.1 Chat streaming — SSE

Use SSE because the flow is server-to-client token/event streaming; client-to-server interaction is one POST and there is no requirement for bidirectional low-latency messaging. WebSocket would add connection/session complexity without a current use case.

Endpoint: `POST /api/v1/conversations/{conversationId}/messages:stream`  
Headers: `Authorization: Bearer ...`, `Accept: text/event-stream`, `Content-Type: application/json`.  
Body: same as synchronous send-message request.  
Response: `200 text/event-stream`.

Event sequence:

```text
event: message.started
data: {"messageId":"msg_01J...","conversationId":"conv_01J..."}

event: message.delta
data: {"messageId":"msg_01J...","delta":"Consensus is"}

event: citation
data: {"messageId":"msg_01J...","citation":{"documentId":"b0d7...","chunkId":"chunk_...","page":12}}

event: message.completed
data: {"messageId":"msg_01J...","finishReason":"stop","usage":{"inputTokens":1200,"outputTokens":180}}

```

On failure after stream establishment:

```text
event: error
data: {"code":"UPSTREAM_ERROR","message":"The AI provider is temporarily unavailable.","retryable":true}

```

Requirements:
- Send periodic SSE comments/heartbeats to keep intermediaries alive.
- Set `Cache-Control: no-cache, no-transform` and disable proxy buffering where applicable.
- Persist the final assistant message and citations before emitting `message.completed`.
- If client disconnects, stop upstream generation when supported; do not assume a browser abort rolls back persisted messages.
- Do not send stack traces or secrets in event payloads.
- Event names and payload schemas are versioned with the API contract.

### 7.2 Document processing jobs

Ingestion is asynchronous. Upload returns a document; process returns a job. Job states:

```text
QUEUED → RUNNING → COMPLETED
             ↘ RETRYING → QUEUED
             ↘ FAILED
QUEUED/RUNNING → CANCELLED (after cancellation is confirmed)
```

Progress is a number in `[0,1]`; stage is one of `VALIDATING`, `PARSING`, `NORMALIZING`, `CHUNKING`, `EMBEDDING`, `INDEXING`, `FINALIZING`. Progress is monotonic within one attempt. Retries increment `attempt`; a retry must not move a terminal job backwards without creating a new attempt or job.

### 7.3 Progress delivery

Use polling as the required baseline: `GET /api/v1/jobs/{jobId}` every 2–5 seconds with exponential backoff while queued/processing. Optionally add SSE `GET /api/v1/jobs/{jobId}/events` when many concurrent jobs make polling expensive. Do not introduce WebSocket for one-way job progress.

### 7.4 Cancellation

`POST /api/v1/jobs/{jobId}/cancel` records a cancellation request in Spring. The worker checks cancellation at safe stage boundaries. Cancellation is best-effort: already-completed object storage writes or vector upserts must be reconciled/cleaned by the job finalizer. A cancellation response must not claim `CANCELLED` until the worker confirms a terminal state.

## 8. Security and permission contract

| Resource/action | Owner | Workspace member | Non-member |
|---|---|---|---|
| Read workspace | Allow | Allow if membership active | 404/403 policy; use consistent anti-enumeration policy |
| Update/delete workspace | Allow | Deny unless explicit admin role | Deny |
| Read documents/search | Allow | Allow with read permission | Deny |
| Upload/process documents | Allow | Allow with contributor/editor permission | Deny |
| Chat | Allow | Allow with chat permission | Deny |
| Manage members | Allow | Deny unless workspace admin | Deny |
| Manage own provider keys | Own user only | Own user only | Own user only |
| Manage MCP tokens | Own user only | Own user only | Own user only |

Rules:
- Check access to workspace and every requested document; never assume a document belongs to the supplied workspace.
- Filter retrieval by authorized workspace and document IDs at the Python retrieval boundary.
- Internal headers `X-User-Id` / `X-User-Workspaces` are trusted only on private network from authenticated Spring service identity. Prefer signed claims or mTLS to prevent spoofing by another internal workload.
- MCP PATs are hashed at rest, shown only once at creation, revocable, scoped, and rate-limited. Never reuse browser JWTs as MCP tokens.
- Apply per-user and per-workspace quotas to upload, chat, search, and expensive provider calls.

## 9. Compatibility and migration

1. Do not remove or rename current `/api/**` routes in P0.5.
2. New canonical routes are introduced under `/api/v1/**`; old routes can delegate to the same application services.
3. Existing frontend wrappers are migrated feature-by-feature only after contract tests pass.
4. Preserve current `ApiResponse<T>` serialization for legacy routes.
5. Python v1/v2 routes remain internal and are not copied one-to-one into public API.
6. For any breaking change: publish replacement route, add adapter, emit deprecation metadata/logs, monitor usage, then remove only in a separately approved release.
7. Add contract tests for status code, schema, authorization, pagination, and error mapping before switching frontend calls.

## 10. OpenAPI and documentation strategy

- **Python:** use FastAPI's generated OpenAPI schema at `/openapi.json` in non-production/dev and optionally export a pinned artifact in CI. Production currently disables interactive `/docs`; keep that security posture.
- **Spring Boot:** no Springdoc/OpenAPI dependency or checked-in spec was found in the inspected repository. For the first implementation pass, maintain this Markdown contract and add Springdoc only when the team is ready to expose/document the actual controller schemas. Do not hand-maintain a second OpenAPI file that drifts from DTOs.
- **Contract-first target:** once public v1 routes are implemented, publish `docs/openapi/public-v1.yaml` generated/validated against Spring controllers. Keep internal Python API spec separate (for example `docs/openapi/rag-internal-v1.yaml`) and do not publish internal service credentials/routes as public API.
- **MCP:** document tool input schemas and resources separately from REST OpenAPI because MCP is JSON-RPC.

Suggested documentation layout:

```text
docs/
└── architecture/
    └── 05_API_CONTRACT.md
```

## 11. Sequence diagrams

### 11.1 Document upload and processing

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as React
    participant BE as Spring Boot
    participant DB as PostgreSQL
    participant OBJ as Object Storage
    participant RAG as Python RAG Core
    participant Q as Vector/BM25 Index

    User->>FE: Select file
    FE->>BE: POST workspace documents (multipart, Bearer)
    BE->>BE: Authenticate + authorize workspace
    BE->>OBJ: Store original file
    BE->>DB: Create document metadata (UPLOADED)
    BE-->>FE: 201 Document
    FE->>BE: POST document process (Idempotency-Key)
    BE->>DB: Create QUEUED job
    BE-->>FE: 202 Job ID
    BE->>RAG: Internal ingest command
    RAG->>OBJ: Read source object (scoped access)
    RAG->>RAG: Parse → normalize → chunk → embed
    RAG->>Q: Upsert vectors and sparse index
    RAG-->>BE: Job stage/progress/result
    BE->>DB: Update job + document READY
    FE->>BE: GET job status (poll)
    BE-->>FE: COMPLETED + progress 1.0
```

### 11.2 RAG chat with citations

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as React
    participant BE as Spring Boot
    participant DB as PostgreSQL
    participant RAG as Python RAG Core
    participant V as Retrieval Index
    participant LLM as Model Provider

    User->>FE: Ask question
    FE->>BE: POST conversation message (Bearer)
    BE->>BE: Authorize conversation/workspace
    BE->>DB: Persist user message
    BE->>RAG: Internal chat request + trusted principal context
    RAG->>V: Hybrid retrieval (workspace/document filter)
    V-->>RAG: Ranked chunks
    RAG->>LLM: Prompt + context
    LLM-->>RAG: Answer
    RAG-->>BE: Answer + citations + usage
    BE->>DB: Persist assistant message and citations
    BE-->>FE: 200 response envelope
    FE-->>User: Render answer and source links
```

### 11.3 Streaming chat

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as React
    participant BE as Spring Boot
    participant RAG as Python RAG Core
    participant LLM as Model Provider

    User->>FE: Send prompt
    FE->>BE: POST messages:stream
    BE->>BE: Authenticate + authorize + persist user message
    BE->>RAG: Internal stream request
    RAG->>LLM: Start generation
    loop Token/event stream
        LLM-->>RAG: Token
        RAG-->>BE: SSE delta
        BE-->>FE: SSE delta
    end
    RAG-->>BE: Completed + citations + usage
    BE->>BE: Persist assistant response
    BE-->>FE: message.completed
```

## 12. Phase 1 implementation checklist

- [ ] Freeze public DTO schemas and enum values for workspace, document, job, search, conversation, message, citation.
- [ ] Decide whether Academy Project maps to Workspace or remains a separate bounded context.
- [ ] Implement workspace and membership authorization in Spring before exposing document/search APIs.
- [ ] Implement object-storage upload separately from Python ingestion.
- [ ] Define one internal job event/result schema shared by Spring and Python.
- [ ] Add idempotency storage for process-job creation.
- [ ] Add SSE contract tests for event order, disconnect, and upstream failure.
- [ ] Add API contract tests for 401/403/404/409 and cross-workspace document access.
- [ ] Export FastAPI OpenAPI in CI; decide whether to add Springdoc after public v1 controller DTOs exist.
- [ ] Keep legacy `/api/**` and existing frontend wrappers operational until migration tests pass.

---

**P0.5 conclusion:** the current repository already contains working REST boundaries for auth, documents, study/chat, provider catalog, RAG ingestion/catalog, and MCP token management. It does not yet present a single consistent versioned public contract, and generic workspace/member APIs were not found in the inspected controller inventory. Phase 1 should introduce the canonical public contract through Spring Boot while preserving existing routes, with Python remaining an internal AI processing service and MCP remaining optional.
