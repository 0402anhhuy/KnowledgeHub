# P1.8 — Frontend Architecture & UX Design

> **Status:** Source-informed design proposal; no runtime implementation in this task.  
> **Baseline reviewed:** \`frontend/\` on \`feature/phase-1-document-management\`.  
> **Principle:** Extend existing React patterns and visual language. Do not introduce a parallel frontend architecture or a global store without demonstrated need.

## 1. Executive Summary

### 1.1 Existing frontend baseline

The current frontend is a React 19 + Vite application using React Router DOM 7, plain JavaScript/JSX, CSS modules-by-feature (ordinary CSS files), and Lucide icons. The app already has a feature-oriented structure and several reusable primitives.

| Concern | Current implementation | P1 recommendation |
|---|---|---|
| App entry | \`main.jsx\` → \`AppProviders\` → \`App\` | Preserve |
| Routing | BrowserRouter + Routes in \`app/App.jsx\` | Extend existing route table |
| Auth guard | \`RequireAuth\`, \`GuestOnly\`, session helpers | Preserve and reuse |
| App shell | \`ChatboxApp.jsx\`, \`SidebarRail\`, breadcrumb, responsive nav | Extend shell, do not create a second shell |
| Feature organization | \`features/auth\`, \`features/chatbox\`, \`features/home\`, \`features/galaxy\`, \`features/sidebar\`, \`features/settings\` | Add document-management feature modules beside current feature |
| Document library | \`features/chatbox/documents/Documents.jsx\` | Evolve in place; split responsibilities incrementally |
| API client | \`api/client.js\`, \`api/documents.js\`, \`requestBlob\`, XHR upload helper | Preserve auth refresh; add typed-by-convention Job/Version methods |
| Server data | \`useAsyncData\` + feature-local state | Reuse for list/detail/history; add query library only if requirements outgrow it |
| Global state | Context for theme, toast, chat streaming | Keep document/job state local to route/feature |
| UI primitives | Modal, EmptyState, Spinner, ChunkBoundary, Breadcrumb, SearchPill, CustomSelector, TooltipLayer | Reuse |
| Validation | \`lib/validators.js\` with simple field validators | Extend with document/upload validation helpers |
| Tests/tooling | Vite, oxlint; no frontend state/query/form framework in package dependencies | Keep dependency footprint small |

### 1.2 Key source observations

1. \`App.jsx\` currently exposes \`/\`, \`/chat\`, \`/sources\`, and \`/galaxy\`; these render the same authenticated \`ChatboxApp\` shell. Login/register are separate guest routes.
2. \`ChatboxApp.jsx\` lazy-loads Home, Conversation, Documents and Galaxy. It loads or creates a default notebook, then passes \`workspaceId\` to Documents.
3. \`Documents.jsx\` is a large feature module (about 2,338 lines in the reviewed branch). It already implements source listing, search, file-type/course filters, sort, selected-document preview, upload, per-file ingest polling, favorites, bulk selection/delete, notes and document learning actions.
4. Current library filtering and sorting are client-side after fetching the Workspace list. No explicit server pagination or page state is present in this feature.
5. Upload is multiple-file capable through file input/drag-drop and a per-file upload-job array; XHR reports byte progress and the UI polls \`documentApi.ingestStatus(documentId)\`.
6. The existing upload stages (uploading, queued, parsing, chunking, embedding, done, needs_ocr, failed) are a legacy UI projection and do not exactly match the canonical Job state machine in P1.6.
7. Document preview is already split into components: \`DocumentPreviewStage\`, lazy \`PdfDocumentViewer\`, lazy \`PptxSlideViewer\`, and \`PreviewErrorBoundary\`; helper logic lives in \`documents/helpers/preview.js\`.
8. \`documentApi\` already provides list/detail/upload/uploadWithProgress/ingestStatus/delete/preview/download and uses the shared client. The upload helper supports progress and AbortSignal.
9. \`useAsyncData\` provides loading/error/reload/debounce and guards against stale unmounted updates. HomePage already uses it for chat/source/progress data.
10. \`ChatStreamContext\` is intentionally global because streaming must survive Conversation unmounts. Document and Job state does not have the same cross-route lifetime requirement.
11. \`ToastContext\`, \`ThemeContext\`, \`Modal\`, \`EmptyState\`, \`Spinner\`, \`ChunkBoundary\`, \`useFocusTrap\` and \`validators.js\` are existing reuse candidates.
12. The current source feature combines library, preview/detail, upload queue, notes and learner actions in one component. P1 should separate these responsibilities without a big-bang rewrite.

## 2. Design Principles

- Keep the current app shell, route guards, provider tree, design tokens and CSS conventions.
- Prefer composition and feature-local modules over a new generic component framework.
- Treat Spring Boot as the only frontend API. Never call Python internal endpoints or Object Storage administration endpoints from React.
- Treat server response as canonical for documents, versions and Jobs. Local state is for transient interaction only.
- Keep upload transfer state separate from server-side processing state.
- Use exact \`documentVersionId\` for preview, processing and result display to avoid mixing content from different versions.
- Make every destructive or long-running operation recoverable and visible.
- Do not add Redux/Zustand/TanStack Query/React Hook Form merely by preference; evaluate only when complexity or caching requirements justify it.
- Use lazy loading for heavy preview engines and feature routes, consistent with existing patterns.

## 3. Application Structure

### 3.1 Target directory structure

This is an incremental target, not a request to move unrelated existing files.

~~~text
frontend/src/
├── app/
│   ├── App.jsx                         # Existing router + route guards
│   ├── providers.jsx                   # Existing global providers
│   └── ChatboxApp.jsx                  # Existing authenticated shell
├── api/
│   ├── client.js                       # Existing shared fetch/auth refresh
│   ├── documents.js                    # Extend; compatibility mapping
│   ├── documentVersions.js             # New version endpoints (optional split)
│   ├── jobs.js                         # New Job endpoints
│   └── processing.js                   # New processing/result endpoints
├── components/
│   ├── ui/                             # Existing Modal, EmptyState, Spinner...
│   ├── toast/                          # Existing ToastProvider/Container
│   └── document-icon/                  # Existing DocumentTypeIcon
├── context/
│   ├── ThemeContext.jsx                # Existing
│   ├── ToastContext.jsx                # Existing
│   └── ChatStreamContext.jsx           # Existing; keep chat-specific
├── hooks/
│   ├── useAsyncData.js                 # Existing
│   ├── useFocusTrap.js                 # Existing
│   ├── useDocumentList.js              # New feature hook
│   ├── useDocumentDetail.js            # New feature hook
│   ├── useUploadQueue.js               # New feature hook
│   └── useJobPolling.js                # New feature hook
├── features/
│   ├── chatbox/documents/              # Existing Sources implementation
│   │   ├── Documents.jsx               # Existing route entry; gradually compose
│   │   ├── components/                  # Existing preview components
│   │   └── helpers/                     # Existing preview helpers
│   └── document-management/            # New focused feature modules
│       ├── library/
│       │   ├── DocumentLibraryPage.jsx
│       │   ├── components/
│       │   └── hooks/
│       ├── upload/
│       │   ├── UploadDialog.jsx
│       │   ├── UploadDropzone.jsx
│       │   ├── UploadQueue.jsx
│       │   └── hooks/
│       ├── detail/
│       │   ├── DocumentDetailPage.jsx
│       │   ├── components/
│       │   └── hooks/
│       └── jobs/
│           ├── ProcessingHistoryPage.jsx
│           ├── components/
│           └── hooks/
└── lib/
    ├── validators.js                   # Existing; extend
    └── documentValidation.js           # Optional specialized validators
~~~

**Placement decision:** The existing \`features/chatbox/documents\` is the current Sources feature and already owns a sophisticated preview implementation. Do not duplicate its PDF/Office viewers in a new document-management tree. The new feature modules should either import the existing preview components or, after tests, move them once into a shared document-preview module. Until then, \`Documents.jsx\` remains the compatibility route entry.

### 3.2 Routing and page architecture

Keep \`BrowserRouter\`, \`Routes\`, \`RequireAuth\` and \`GuestOnly\` in \`app/App.jsx\`. Add nested route elements to the existing authenticated shell.

| Route | Page | Purpose | Phase |
|---|---|---|---|
| \`/\` | HomePage | Existing dashboard | Existing |
| \`/chat\` | Conversation | Existing chat | Existing |
| \`/sources\` | DocumentLibraryPage (existing Documents adapter) | Workspace library | P1 |
| \`/sources/upload\` | Library + UploadDialog open | Deep-linkable upload dialog | P1 |
| \`/sources/:documentId\` | DocumentDetailPage | Metadata, versions, processing, preview | P1 |
| \`/sources/:documentId/versions/:versionId\` | DocumentDetailPage | Exact historical version | P1 |
| \`/jobs\` | ProcessingHistoryPage | Workspace processing history | P1 |
| \`/jobs/:jobId\` | ProcessingHistoryPage with selected Job | Deep link to Job detail | P1 |
| \`/galaxy\` | GalaxyView | Existing knowledge graph | Existing |
| \`/login\`, \`/register\` | Auth pages | Existing | Existing |

Route behavior:
- All document and Job routes remain inside authenticated shell.
- Workspace ID is obtained from the selected notebook/workspace context in ChatboxApp; it is not trusted from a query string.
- Route loaders/pages handle missing workspace, missing resource and authorization errors.
- Opening a Document from Galaxy or Chat navigates to \`/sources/{documentId}\`.
- A selected version is represented in the URL so refresh/back/forward preserves context.
- \`/sources/upload\` opens the existing Sources route with the upload dialog, not a separate full-page upload shell.

### 3.3 Layout

Reuse \`ChatboxApp\` topbar, \`SidebarRail\`, breadcrumb and mobile navigation. Extend \`SIDEBAR_NAV\` with Processing History only if the product wants it as a first-level destination; otherwise place it under Sources as a secondary tab/link.

Desktop:
- Existing sidebar rail remains.
- Library uses a main content region with toolbar and document list/grid.
- Detail uses a two-column layout: primary preview/content and secondary metadata/processing panel.
- Processing History uses a table/list with filters and a side panel or expandable row for details.

Mobile:
- Sidebar becomes existing drawer.
- Toolbar wraps; filters move into a filter dialog/sheet.
- Detail becomes stacked tabs/sections: Preview, Information, Versions, Processing.
- Bulk actions move into a sticky bottom action bar only while selection is non-empty.
- Upload queue remains visible and keyboard operable; do not rely on drag-and-drop alone.

## 4. Page Sitemap

~~~mermaid
flowchart TD
  A[Authenticated ChatboxApp Shell] --> H[Home]
  A --> C[Chat]
  A --> S[Sources / Document Library]
  A --> G[Galaxy]
  A --> J[Processing History]
  S --> U[Upload Dialog]
  S --> D[Document Detail]
  D --> V[Version Detail]
  D --> P[Processing Result / Preview]
  J --> JD[Job Detail]
  D --> J
  G --> D
  C --> D
~~~

## 5. Main Pages and UX

### 5.1 A. Document Library

**Responsibilities**
- Show documents scoped to current Workspace.
- Support list/grid presentation, search, filters, sort, pagination and bulk actions.
- Launch upload, open detail, download, archive/delete, and navigate to processing state.

**Target layout**

~~~text
┌────────────────────────────────────────────────────────────────────────┐
│ Sources / {Workspace}                         [Upload documents]       │
├────────────────────────────────────────────────────────────────────────┤
│ [Search documents........................] [Type ▾] [Status ▾] [More]  │
│ [Sort: Recently added ▾]                  [List] [Grid]                │
├────────────────────────────────────────────────────────────────────────┤
│ □  Name                 Type      Version  Processing       Updated   │
│ □  architecture.pdf     PDF       v3       Completed         2h ago   │
│ □  notes.docx           Word      v1       Running 42%       5m ago   │
│ □  data.xlsx            Excel     v2       Failed            1d ago   │
├────────────────────────────────────────────────────────────────────────┤
│ 3 selected  [Download] [Reprocess] [Delete]          1–20 of 84  ‹ ›  │
└────────────────────────────────────────────────────────────────────────┘
~~~

**Features**
- List/grid toggle is client preference state; list is default for dense metadata.
- Search is debounced (250–350 ms) and sent to Spring when server-side search is available. Do not filter only the current page.
- Filters: file type, Document status, processing status, created date, uploader, tags/metadata only when API supports them.
- Sort allowlist: updatedAt, createdAt, title, fileSize, status. Server owns sort semantics for paginated results.
- Pagination: server-driven \`page\`, \`size\`, \`sort\`; preserve query/filter state in URL search params. Reset page to 0 when query/filter changes.
- Bulk selection is page-scoped initially. “Select all matching” requires an explicit server-side selection token; do not imply it selects records not loaded.
- Bulk actions must check per-document permission; partial failure reports succeeded/failed IDs without pretending the whole batch succeeded.
- Favorite/completed/learning-note markers remain local learner preferences only if they are intentionally not server business metadata; scope persisted keys by Workspace as current implementation does.

**Loading/empty/error**
- Initial loading: skeleton rows/cards matching selected view.
- Empty Workspace: onboarding EmptyState with Upload CTA.
- No search results: distinct EmptyState with clear-filter action.
- Error: inline retry preserving filters; do not silently replace list with empty array.
- Refresh after upload/delete/reprocess without losing current query or scroll position.

### 5.2 B. Upload Page / Dialog

Use the existing \`Modal\`, upload progress helper and toast provider. The upload entry should be a dialog deep-linked by \`/sources/upload\`, not an entirely new upload subsystem.

**Target layout**

~~~text
┌──────────────────────── Upload documents ────────────────────────┐
│                                                                  │
│      Drop files here, or [Browse files]                           │
│      PDF, Office, text, images and configured formats             │
│                                                                  │
│  Selected files                                                  │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │ architecture.pdf   4.2 MB  [Ready]                    [×]  │  │
│  │ notes.docx         820 KB  [Uploading 62%]             [×]  │  │
│  │ scan.pdf           8.1 MB  [Validation failed: too big] [×] │  │
│  └────────────────────────────────────────────────────────────┘  │
│  [Cancel all]                              [Upload 2 files]       │
└──────────────────────────────────────────────────────────────────┘
~~~

**Upload queue state machine (client transfer)**

~~~mermaid
stateDiagram-v2
  [*] --> SELECTED
  SELECTED --> VALIDATING
  VALIDATING --> READY
  VALIDATING --> REJECTED
  READY --> UPLOADING
  UPLOADING --> ACCEPTED: HTTP 202
  UPLOADING --> FAILED: network / HTTP error
  UPLOADING --> CANCELLED: user abort
  FAILED --> READY: retry same file
  ACCEPTED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
~~~

**Requirements**
- Support multi-file selection and drag-and-drop; Browse button is always available.
- Client pre-validates extension, file count and size for immediate feedback. Server remains authoritative for MIME/signature, size and security validation.
- Show each file's name, size, validation result, byte progress, transfer speed if reliable, and final accepted Job ID/status.
- Use \`uploadWithProgress\` (XHR) and AbortController/AbortSignal. One controller per file; cancelling one file must not cancel unrelated uploads.
- Limit client concurrency (initial proposal: 3 files at once; tune after backend and storage tests). Queue the rest.
- Generate an Idempotency-Key per logical upload and preserve it across safe retries of the exact same file. Do not reuse it if payload changes.
- Show “Uploaded / queued for processing” only after server returns 202 with Document, DocumentVersion and Job identifiers.
- Do not report 100% transfer as processing complete.
- On 401, rely on the shared refresh coordinator; do not create duplicate Job after a timeout. Query the idempotency result or known Job before retry.
- On 413/415/422 show field/file-level error; on 429 honor Retry-After; on network interruption offer retry.
- After acceptance, close dialog only if user chooses; show accepted files in queue and refresh library.

### 5.3 C. Document Detail

Route: \`/sources/:documentId\`; exact version route: \`/sources/:documentId/versions/:versionId\`.

**Target layout**

~~~text
┌──────────────── Sources / architecture.pdf ──────────────────────────┐
│ [Back to library]  architecture.pdf                 [Download] [⋯]  │
├──────────────────────────────────────────────────────────────────────┤
│ [Preview] [Information] [Versions] [Processing]                       │
├───────────────────────────────────────┬──────────────────────────────┤
│                                       │ File information              │
│           Document Preview            │ Name, type, size, checksum    │
│                                       │ Uploaded, owner, Workspace    │
│           PDF / DOCX / XLSX           ├──────────────────────────────┤
│           / PPTX / text               │ Processing                    │
│                                       │ Status · stage · progress     │
│           extracted content           │ [View Job details]            │
│                                       ├──────────────────────────────┤
│                                       │ Versions                      │
│                                       │ v3 Current · v2 · v1          │
└───────────────────────────────────────┴──────────────────────────────┘
~~~

**Sections**
- File Information: filename/title, detected type, byte size, checksum (copyable only if product needs), created/updated time, owner and Workspace.
- Metadata: editable allowlisted fields with Save/Cancel, field validation and optimistic concurrency (If-Match/version). System-managed fields are read-only.
- Version History: version number, createdAt, uploader, size, checksum, processing result and current marker. Selecting a version updates route.
- Processing Status: latest applicable Job for the exact version, state, stage, percentage, attempt, elapsed duration, safe error and retry/cancel actions allowed by server.
- Extracted Content Preview: reuse existing PDF/Office/text viewers; show normalized blocks/assets only when available. Show source citations/locations and OCR quality warnings where backend provides them.
- Never load “latest” content into a historical version route. Every request uses the explicit version ID.
- For unsupported formats, show metadata and a safe download action instead of a broken viewer.

**Preview reuse**
- Preserve \`DocumentPreviewStage\`, \`PdfDocumentViewer\`, \`PptxSlideViewer\`, \`PreviewErrorBoundary\` and \`helpers/preview.js\`.
- Lazy-load PDF/Office libraries only when that viewer is selected, as current implementation already does.
- Move preview components to a shared location only if both Library and Detail need them and the move can be performed with import compatibility tests.

### 5.4 D. Processing History

Route: \`/jobs\`; detail state can be selected inline or deep-linked as \`/jobs/:jobId\`.

**Target layout**

~~~text
┌────────────────────── Processing History ────────────────────────────┐
│ [Search document or Job] [Status ▾] [Type ▾] [Date range ▾]           │
├──────────────────────────────────────────────────────────────────────┤
│ Document          Job        Status       Progress   Duration   Action│
│ architecture.pdf  job_...    Completed    100%       12s        View  │
│ notes.docx        job_...    Running       42%       18s        View  │
│ scan.pdf          job_...    Failed         —        3s         Retry │
├──────────────────────────────────────────────────────────────────────┤
│ [Previous]                                      Page 1 of 4 [Next]    │
└──────────────────────────────────────────────────────────────────────┘
~~~

**Job details**
- Job ID, document and exact version, pipeline version, status, stage, progress, attempt/maxAttempts, created/started/finished times, elapsed time and next retry time.
- Error panel shows safe error code/message, retryability and requestId/correlation ID for support. Never render stack trace or internal object key.
- Retry is an explicit action creating a new linked Job; display parent/retry relation.
- Cancel is available only while server reports a cancellable state.
- Job history is server-paginated and Workspace-scoped.
- Poll only visible non-terminal Jobs; pause when tab is hidden and resume with a fresh fetch on visibility.
- Use adaptive polling/backoff and stop at terminal state. Do not create one timer per row when a shared page-level poller can refresh active IDs in batches.
- Execution time is derived from startedAt/finishedAt; for active Jobs show elapsed duration from server timestamps and a local display tick, not a persisted client truth.

## 6. Component Architecture

### 6.1 Component hierarchy

~~~text
App
└── AppProviders
    ├── ThemeProvider
    ├── ToastProvider
    └── ChatStreamProvider
        └── Router
            └── RequireAuth
                └── ChatboxApp (existing shell)
                    ├── Topbar
                    ├── Breadcrumb
                    ├── SidebarRail
                    └── Main
                        ├── DocumentLibraryPage
                        │   ├── LibraryToolbar
                        │   │   ├── DocumentSearch
                        │   │   ├── DocumentFilters
                        │   │   ├── SortSelector
                        │   │   └── ViewModeToggle
                        │   ├── DocumentList / DocumentGrid
                        │   │   └── DocumentRow / DocumentCard
                        │   ├── BulkActionBar
                        │   ├── Pagination
                        │   └── UploadDialog
                        │       ├── UploadDropzone
                        │       ├── UploadFileList
                        │       │   └── UploadFileItem
                        │       └── UploadSummary
                        ├── DocumentDetailPage
                        │   ├── DocumentDetailHeader
                        │   ├── DocumentDetailTabs
                        │   ├── DocumentPreviewPanel
                        │   │   └── Existing DocumentPreviewStage
                        │   ├── DocumentMetadataPanel
                        │   ├── VersionHistory
                        │   └── ProcessingStatusPanel
                        └── ProcessingHistoryPage
                            ├── JobFilters
                            ├── JobList
                            │   └── JobRow
                            ├── JobDetailPanel
                            └── JobErrorPanel
~~~

### 6.2 Component classification

| Type | Reuse / add | Responsibility |
|---|---|---|
| Shared UI | Existing Modal, EmptyState, Spinner, ChunkBoundary, Breadcrumb, SearchPill, CustomSelector, TooltipLayer | Generic presentation and interaction |
| Shared feedback | Existing ToastContext/ToastContainer | Brief success/info/error feedback |
| Shared document | Existing DocumentTypeIcon | File-type display |
| Layout | Existing ChatboxApp, SidebarRail | Global navigation and responsive shell |
| Feature | DocumentLibraryPage, UploadDialog, DocumentDetailPage, ProcessingHistoryPage | Route-level feature composition |
| Feature components | DocumentRow/Card, UploadFileItem, VersionHistory, JobRow, ProcessingStatusPanel | Domain-specific UI |
| Hooks | Existing useAsyncData; add useDocumentList/useUploadQueue/useDocumentDetail/useJobPolling | Async lifecycle and feature behavior |
| API services | Existing documentApi; add jobApi/versionApi/processingApi or grouped exports | HTTP only; no React state |
| Error boundaries | Existing ChunkBoundary and PreviewErrorBoundary | Lazy chunk and viewer failures |

Do not create a generic \`BaseCard\`, \`BaseTable\`, \`BasePage\` abstraction unless at least two real features need the same stable contract.

### 6.3 Refactor strategy for the existing Documents.jsx

The existing Sources module already contains substantial value. Do not replace it wholesale.

1. Extract pure file helpers and format/status mapping into small helper modules.
2. Extract upload queue logic to \`useUploadQueue\` while retaining current XHR API.
3. Extract list loading/filtering/selection to \`useDocumentList\`.
4. Extract preview state and viewer switching to \`useDocumentPreview\`; retain existing preview components.
5. Extract notes/favorites/completed learning preferences only if they remain product requirements.
6. Compose the existing \`Documents.jsx\` from toolbar, list, preview and dialogs.
7. Add the new Detail route using the same preview module and shared document APIs.
8. Add Job history only after the Spring API contract and Job response shape are stable.

Keep each extraction behavior-preserving and independently testable. Avoid mixing a large refactor with a backend API migration in one commit.

## 7. State Management

### 7.1 State classification

| State | Category | Owner | Persistence |
|---|---|---|---|
| Documents page data | Server state | Spring API via useDocumentList/useAsyncData | Refetch; optional short-lived cache |
| Document detail/version | Server state | Spring API via useDocumentDetail | URL identifies resource |
| Job history/status | Server state | Spring API via useJobPolling | Refetch/poll |
| Upload byte progress | Client transient state | Upload queue hook | Memory only; accepted Job IDs can be re-fetched |
| Upload validation results | Client transient state | Upload dialog | Memory only |
| Search/filter/sort/page | Navigational UI state | URL search params + page component | URL; optionally session history |
| List/grid preference | Client preference | Feature local state | localStorage scoped by user |
| Selected document/row IDs | Client transient state | Library page | Memory; clear on filter/page/workspace change |
| Preview zoom/current page/tab | Client transient state | Detail/preview component | Memory; optionally URL for shareable tab |
| Theme | Global preference | Existing ThemeContext | Existing persistence |
| Toasts | Global ephemeral UI | Existing ToastContext | Memory |
| Chat stream | Global long-running operation | Existing ChatStreamContext | Memory while app mounted |
| Auth session | Session state | Existing session helpers | Existing session mechanism |

### 7.2 No new global document store

Do not put Document List, Upload Queue, Document Detail or Job History in ChatStreamContext or a new global context. Their state is scoped by Workspace and route and can be reloaded from Spring.

Global context is appropriate only if a requirement emerges such as:
- upload must continue while navigating away from Sources and survive route unmount;
- one upload queue must be visible in the app shell across all routes;
- multiple pages need a shared real-time Job subscription.

Until then, use a route-level upload dialog/queue and pass callbacks.

### 7.3 Hook contracts

~~~js
// useDocumentList
{
  data,          // { items, page, size, totalElements, totalPages }
  loading,
  error,
  filters,
  setFilters,
  sort,
  setSort,
  page,
  setPage,
  reload
}

// useUploadQueue
{
  items,         // per-file client transfer state
  addFiles,
  removeFile,
  startUploads,
  cancelUpload,
  retryUpload,
  clearCompleted,
  isUploading
}

// useDocumentDetail
{
  document,
  version,
  versions,
  processing,
  loading,
  error,
  reload
}

// useJobPolling
{
  jobs,
  loading,
  error,
  reload,
  pause,
  resume
}
~~~

These are conceptual contracts; actual implementation can return smaller interfaces based on component usage.

### 7.4 URL state

Use URL search params for shareable/reloadable list state:
- \`q\`: search query.
- \`type\`: file type.
- \`status\`: document state.
- \`processingStatus\`: Job state.
- \`sort\`: sort key/direction.
- \`page\`, \`size\`: pagination.
- \`view\`: list/grid only if preserving view across refresh is desired.

Do not encode selected file contents, auth tokens, internal object references or sensitive metadata in the URL.

## 8. API Integration

### 8.1 Keep the existing shared client

Existing \`api/client.js\` already provides:
- \`request()\` for JSON.
- \`requestBlob()\` for authenticated binary downloads/previews.
- shared in-flight refresh to prevent concurrent refresh requests.
- session-expired event.
- AbortSignal passthrough for fetch requests.
- API envelope unwrapping helper.

Extend this client instead of creating Axios or a second fetch wrapper. Add request ID and Idempotency-Key support as request headers; preserve the existing refresh behavior.

### 8.2 API module responsibilities

| Module | Target functions |
|---|---|
| \`documentApi\` | list, detail, create/upload, update, delete/archive, preview/download |
| \`documentVersionApi\` | list versions, get version, upload new version |
| \`jobApi\` | get, list, events, cancel, retry |
| \`processingApi\` | exact-version status, normalized result summary, assets |
| Shared client | auth, refresh, JSON parsing, binary parsing, request ID, normalized errors |

Example service shape:

~~~js
export const jobApi = {
  getById: (jobId, options) => request(\`/jobs/\${jobId}\`, options),
  getByWorkspace: (workspaceId, params, options) =>
    request(\`/workspaces/\${workspaceId}/jobs\${buildQuery(params)}\`, options),
  cancel: (jobId, idempotencyKey) =>
    request(\`/jobs/\${jobId}/cancel\`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
    }),
  retry: (jobId, idempotencyKey) =>
    request(\`/jobs/\${jobId}/retry\`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
    }),
};
~~~

### 8.3 API response normalization

- Normalize public envelope once in \`client.js\`; feature components should not repeatedly inspect \`data.data\`.
- Do not silently convert API errors to empty arrays. Preserve \`error\` for the page-level error state.
- Binary endpoints use \`requestBlob\`; parse filename from Content-Disposition in a shared helper.
- Upload uses XHR because Fetch upload progress is not uniformly available in current implementation; preserve progress and cancellation behavior.
- Use \`documentVersionId\` in preview/result API calls.
- Never call Python \`/internal/**\` from browser code.

### 8.4 Legacy-to-target mapping

| Current frontend call | Target call | Change |
|---|---|---|
| \`GET /documents?workspaceId=...\` | \`GET /api/v1/workspaces/{id}/documents\` | Add server pagination/filter/sort |
| \`POST /documents/upload\` | \`POST /api/v1/workspaces/{id}/documents\` | Idempotent 202 with Document + Version + Job |
| \`GET /documents/{id}/ingest-status\` | \`GET /api/v1/jobs/{jobId}\` | Poll Job, not document status |
| \`GET /documents/{id}/preview\` | \`GET /api/v1/documents/{id}/versions/{versionId}/download\` or preview | Exact version |
| \`GET /documents/{id}/download\` | \`GET /api/v1/documents/{id}/versions/{versionId}/download\` | Exact version |
| \`DELETE /documents/{id}\` | \`DELETE /api/v1/documents/{id}\` | Keep action but map 202 soft-delete semantics |

Keep API compatibility in the service layer during migration so components do not need to know whether an endpoint is legacy or v1.

## 9. Error Handling and Form Validation

### 9.1 Error handling layers

1. API client: parse HTTP status and standard error envelope; attach status, code, requestId, retryable and Retry-After.
2. Hook: retain previous data where safe, expose loading/error/reload.
3. Page: render page-level error and retry.
4. Component: field-level validation, per-file upload errors and local action errors.
5. Error boundary: catch rendering/lazy chunk/preview exceptions; never replace expected API validation with an error boundary.

### 9.2 Error UX mapping

| Error | UX |
|---|---|
| 400 / validation | Inline field or filter error |
| 401 | Existing refresh flow; redirect only after session is truly expired |
| 403 | Permission message; hide/disable actions based on server permission |
| 404 | Not found or unavailable resource page |
| 409 version conflict | Explain stale version; reload and preserve unsaved form draft where possible |
| 409 idempotency conflict | Stop automatic retry; explain request conflict |
| 413 / 415 / 422 | Per-file error in upload queue |
| 429 | Show wait time from Retry-After |
| 5xx/network | Retry action; preserve known Job ID and avoid duplicate mutation |

### 9.3 Form validation

Reuse \`lib/validators.js\` style for simple synchronous validators. Add document-specific pure helpers:
- filename required, trimmed, max length and disallowed path/control characters.
- upload count and size limit from server policy/config, not duplicated magic constants.
- extension allowlist as early UX hint only; server-detected MIME/signature is authoritative.
- metadata schema allowlist, per-field length/type and total payload cap.
- title/description length.
- prevent submitting while request is pending; preserve draft on recoverable failure.

No new form library is needed for these forms. Consider React Hook Form only if metadata forms become nested/dynamic and validation logic materially exceeds the current simple controlled-form pattern.

## 10. UX States and Accessibility

### 10.1 Loading states

- Library initial load: skeleton list/grid; subsequent refresh uses subtle inline progress and keeps current content visible.
- Detail: metadata skeleton and preview-specific loading indicator.
- Version history: local section skeleton, not whole-page spinner.
- Job list: skeleton rows; active Job updates do not flash the whole page.
- Upload: per-file progress plus aggregate summary.
- Lazy viewer: existing ChunkBoundary/Spinner.

### 10.2 Empty states

- New Workspace: “No documents yet” + Upload CTA.
- Search/filter no matches: “No results” + Clear filters.
- No versions: explain current version availability.
- No processing history: explain that Jobs appear after a document is submitted.
- No extracted content: show processing state and retryable/error reason, not a blank viewer.

### 10.3 Error states

- Page load failure: inline alert + Retry; keep filters and URL.
- Preview failure: existing PreviewErrorBoundary + Download fallback.
- Upload file failure: file row with error code/message and Retry/Remove.
- Job failure: safe error summary + requestId + Retry if permitted.
- Partial bulk failure: summary counts and failed records.

### 10.4 Success feedback

- Use existing ToastProvider for short-lived success/error/info.
- Use persistent inline state for upload acceptance, active processing and terminal Job status; toast alone is insufficient for long-running work.
- On upload acceptance, add document to list optimistically only if response contains canonical Document and Job data; otherwise reload.
- Announce completion to assistive technology through a polite live region.

### 10.5 Confirmation dialogs

Reuse \`Modal\` for delete, cancel Job, retry/reprocess when cost or side effects require confirmation. Confirmation text must name the affected Document/Job and explain whether original files/versions are retained. Do not use \`window.confirm\`.

### 10.6 Accessibility checklist

- [ ] All icon-only buttons have accessible names.
- [ ] Search/filter controls have visible labels or aria-label.
- [ ] List/grid switch exposes pressed/selected state.
- [ ] Bulk selection supports keyboard and announces selected count.
- [ ] Dialog uses focus trap, Escape handling, focus return and meaningful title.
- [ ] Modal background is not keyboard-interactive while open.
- [ ] Progress uses \`role="progressbar"\`, aria-valuenow/min/max and text equivalent.
- [ ] Upload errors are associated with file row and announced.
- [ ] Status is not communicated by color alone; include text/icon.
- [ ] Tables use proper header cells and row labels.
- [ ] Focus order follows visual order; no keyboard trap outside modal.
- [ ] Reduced-motion preference is respected.
- [ ] Contrast and touch targets meet WCAG 2.2 AA expectations.
- [ ] Preview controls and canvas/Three.js interactions have keyboard-accessible alternatives where they expose essential actions.

Existing \`Modal\` has dialog semantics and Escape handling; confirm that \`useFocusTrap\` is integrated for all dialogs and focus is restored on close. Existing EmptyState, Spinner and Toast can be extended with accessible roles/live regions.

## 11. User Flows

### 11.1 Upload and process

~~~mermaid
flowchart TD
  A[Open Sources] --> B[Choose Upload]
  B --> C[Select or drop multiple files]
  C --> D[Client validation]
  D -->|Rejected| E[Show file-level reason]
  D -->|Ready| F[Upload queue]
  F --> G[XHR transfer + progress]
  G -->|Failure| H[Retry / remove / cancel]
  H --> F
  G -->|202 accepted| I[Receive Document + Version + Job]
  I --> J[Show accepted state]
  J --> K[Refresh Library]
  J --> L[Open Job progress]
  L --> M{Terminal?}
  M -->|No| N[Poll with backoff]
  N --> L
  M -->|Completed| O[Open exact-version detail]
  M -->|Failed| P[Show safe error + retry action]
~~~

### 11.2 Open document version

~~~mermaid
flowchart TD
  A[Document Library] --> B[Select Document]
  B --> C[Document Detail]
  C --> D[Load metadata + versions + current Job]
  D --> E[Preview selected version]
  E --> F{Version selected?}
  F -->|Current| G[Show current processing state]
  F -->|Historical| H[Fetch exact version content and result]
  G --> I[Metadata / Versions / Processing tabs]
  H --> I
~~~

### 11.3 Retry failed Job

~~~mermaid
sequenceDiagram
  actor User
  participant UI as React
  participant API as Spring API
  participant DB as PostgreSQL
  User->>UI: Click Retry
  UI->>UI: Confirm retry and disable duplicate click
  UI->>API: POST /jobs/{jobId}/retry + Idempotency-Key
  API->>DB: Authorize Workspace and create linked Job
  DB-->>API: New Job ID
  API-->>UI: 202 new Job summary
  UI->>UI: Show new Job; preserve previous failed Job in history
  loop Until terminal
    UI->>API: GET new Job
    API-->>UI: State and progress
  end
~~~

## 12. Responsive and Interaction Guidelines

| Breakpoint | Library | Detail | Job History |
|---|---|---|---|
| Wide desktop | Table default; optional grid | Preview + right metadata panel | Table + detail side panel |
| Tablet | Compact table or 2-column grid | Preview with collapsible metadata | Compact table/cards |
| Mobile | Cards; filter sheet; bottom bulk bar | Stacked sections/tabs | Job cards with status and actions |

Use CSS media queries consistent with current \`ChatboxApp.css\` and feature styles. Do not introduce a CSS framework for this phase. Avoid horizontal overflow; long filenames and IDs truncate visually but remain available to screen readers/copy action.

## 13. Performance and Resilience

- Keep route-level lazy imports already used in \`App.jsx\` and \`ChatboxApp.jsx\`.
- Keep PDF/Office viewers lazy; avoid loading \`react-pdf\`, \`xlsx\`, \`jszip\` or \`docx-preview\` on the library route.
- Virtualize only if measured list sizes cause rendering issues; first use server pagination.
- Debounce search and cancel stale requests using AbortController where supported.
- Avoid refetching entire library for every Job progress tick; update the affected Job row/status separately.
- Poll active Jobs at bounded intervals, pause in hidden tabs and stop on terminal.
- Avoid localStorage for authoritative Document/Job data. Existing document cache may be retained as non-authoritative optimization only if invalidation and user/workspace isolation are reliable.
- Revoke object URLs for preview blobs on document/version change and component unmount.
- Limit upload concurrency and keep per-file cancellation independent.
- Use optimistic updates only for low-risk local interactions; server remains authoritative for destructive and permission-sensitive operations.

## 14. Testing Strategy

### 14.1 Unit tests
- file extension/size validation and filename normalization.
- status mapping from canonical Job states to UI labels.
- URL filter parsing/serialization.
- upload queue transitions, concurrency, cancellation and retry idempotency.
- Job polling stop/pause/backoff behavior.
- metadata form validation.

### 14.2 Component tests
- DocumentRow/Card selection, status and permission actions.
- UploadDropzone keyboard browse, drag/drop, invalid file and multiple file behavior.
- UploadFileItem progress/error/retry/cancel.
- VersionHistory current/historical selection.
- ProcessingStatusPanel terminal/non-terminal state.
- Modal focus, Escape, focus restoration and confirmation.

### 14.3 Integration tests
- Library loads Workspace-scoped paginated documents.
- Filters and pagination update URL and request.
- Upload returns 202 and creates visible Document + Job.
- Upload timeout does not create duplicate Job when retried with same key.
- Detail loads exact version and preview.
- Job status polling stops at terminal state.
- Retry creates a new linked Job and keeps previous failure in history.
- Cross-Workspace 404/403 states are handled without leaking data.
- Legacy API adapter works during migration.

### 14.4 Accessibility and responsive checks
- Keyboard-only flow for library, upload, detail and Job history.
- Screen-reader labels for progress/status/errors.
- Dialog focus management.
- Mobile viewport layout and touch target checks.
- Reduced motion and contrast checks.

## 15. Implementation Plan

### P1.8-A — Foundation (low risk)
1. Add route constants and route entries within existing App/ChatboxApp.
2. Add API service methods for Jobs and versions while retaining current client.
3. Add status/error mapping helpers and document validation helpers.
4. Add tests for API mapping and canonical Job state mapping.

### P1.8-B — Library and Upload
1. Extract \`useDocumentList\` from existing Documents.jsx.
2. Add server pagination/search/filter after Spring endpoints exist.
3. Extract \`useUploadQueue\`; preserve existing XHR progress and AbortSignal.
4. Build UploadDialog from existing Modal and current dropzone behavior.
5. Add list/grid view and accessible bulk action bar.

### P1.8-C — Detail and Versions
1. Add detail route and load Document + versions + processing summary.
2. Reuse current preview viewers.
3. Bind preview to exact DocumentVersion.
4. Add metadata form with optimistic concurrency.

### P1.8-D — Processing History
1. Add \`/jobs\` route and paginated Job list.
2. Add page-level polling hook with adaptive backoff.
3. Add Job detail, safe errors, retry and cancel.
4. Add history link from Document Detail.

### P1.8-E — Cleanup
1. Split Documents.jsx into composed components without changing behavior.
2. Remove duplicate legacy polling only after Job API is live.
3. Remove local assumptions about upload stages and hard-coded size policy when server policy endpoint/config is ready.
4. Add generated API types only after OpenAPI contract is stable.

## 16. Acceptance Criteria

- [ ] Existing app shell, auth guards and provider tree are reused.
- [ ] Existing Sources feature remains functional throughout incremental refactor.
- [ ] Library supports list/grid, search, filters, sort, server pagination and bulk selection.
- [ ] Upload supports multi-file drag/drop and keyboard browse, validation, progress, cancellation, retry and 202 acceptance.
- [ ] Document Detail supports metadata, exact versions, processing status and preview.
- [ ] Processing History supports pagination, status, progress, duration, safe error details and retry/cancel.
- [ ] All server data is Workspace-scoped and loaded through Spring public API.
- [ ] Job status mapping matches P1.6 canonical states; legacy statuses are mapped explicitly.
- [ ] Upload transfer state is not conflated with processing Job state.
- [ ] No new global state store is added without a documented cross-route requirement.
- [ ] Existing Modal/EmptyState/Spinner/ChunkBoundary/Toast/DocumentTypeIcon/preview components are reused.
- [ ] Loading, empty, error and success states are distinct.
- [ ] Accessibility and responsive checks pass.
- [ ] Tests cover hooks, key components and end-to-end flows.

## 17. Open Decisions

| ID | Question | Recommended default |
|---|---|---|
| FE-01 | Should Processing History be a sidebar destination? | Add as a first-level nav item if used frequently; otherwise link from Sources |
| FE-02 | Should uploads continue across route changes? | Keep queue in Sources route for MVP; move to shell-level provider only if required |
| FE-03 | List or grid default? | List for metadata-heavy library; persist user preference |
| FE-04 | Bulk “select all matching”? | Page-scoped selection for MVP |
| FE-05 | Client cache library? | Existing useAsyncData; evaluate TanStack Query only if invalidation/caching complexity grows |
| FE-06 | Form library? | Existing controlled inputs + validators; evaluate React Hook Form only for complex dynamic metadata |
| FE-07 | SSE vs polling? | Polling for MVP, aligned with P1.6 |
| FE-08 | Where should shared document preview live? | Reuse existing components now; move only when a second consumer is implemented |

## 18. Source Files Reviewed

### App and routing
- \`frontend/package.json\`
- \`frontend/src/main.jsx\`
- \`frontend/src/app/App.jsx\`
- \`frontend/src/app/providers.jsx\`
- \`frontend/src/app/ChatboxApp.jsx\`
- \`frontend/src/features/sidebar/SidebarRail.jsx\`
- \`frontend/src/features/sidebar/nav.js\`

### Document feature and preview
- \`frontend/src/features/chatbox/documents/Documents.jsx\`
- \`frontend/src/features/chatbox/documents/Documents.css\`
- \`frontend/src/features/chatbox/documents/components/DocumentPreviewStage.jsx\`
- \`frontend/src/features/chatbox/documents/components/PdfDocumentViewer.jsx\`
- \`frontend/src/features/chatbox/documents/components/PptxSlideViewer.jsx\`
- \`frontend/src/features/chatbox/documents/components/PreviewErrorBoundary.jsx\`
- \`frontend/src/features/chatbox/documents/helpers/preview.js\`
- \`frontend/src/components/document-icon/DocumentTypeIcon.jsx\`

### API, hooks, providers and UI
- \`frontend/src/api/client.js\`
- \`frontend/src/api/documents.js\`
- \`frontend/src/api/index.js\`
- \`frontend/src/hooks/useAsyncData.js\`
- \`frontend/src/hooks/useFocusTrap.js\`
- \`frontend/src/context/ChatStreamContext.jsx\`
- \`frontend/src/context/ToastContext.jsx\`
- \`frontend/src/context/ThemeContext.jsx\`
- \`frontend/src/components/ui/Modal.jsx\`
- \`frontend/src/components/ui/EmptyState.jsx\`
- \`frontend/src/components/ui/Spinner.jsx\`
- \`frontend/src/components/ui/ChunkBoundary.jsx\`
- \`frontend/src/components/toast/ToastContainer.jsx\`
- \`frontend/src/lib/validators.js\`
- \`frontend/src/lib/session.js\`

### Existing adjacent features
- \`frontend/src/features/home/HomePage.jsx\`
- \`frontend/src/features/galaxy/GalaxyView.jsx\`
- \`frontend/src/features/auth/Login.jsx\`
- \`frontend/src/features/auth/Register.jsx\`
- \`frontend/src/features/settings/McpTokensModal.jsx\`

> This review focused on the frontend application source and its directly relevant supporting modules. It is an architecture/source review, not a runtime build, lint or browser accessibility audit.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.


## Document Lifecycle and Processing Projection Contract

The Library treats `Document.status` as lifecycle only: `ACTIVE`, `ARCHIVED` or `DELETED`. Upload acceptance returns an ACTIVE Document, immutable Version and initial Job (normally QUEUED). Processing status, stage, progress, attempts, retry timing and safe error are read from the latest applicable Job for the selected version; they are not values of Document.status. Historical-version detail must query the Job/result lineage for that exact version. The UI must distinguish byte-transfer progress from Job progress and must not show upload as processed merely because transfer reached 100%. Retry creates a new Job and preserves the failed Job in history. React calls only public Spring APIs.


## Canonical Error and Processing Stage Mapping

The frontend consumes the public error envelope and `X-Request-ID` defined in [P1.13 — API Error & Correlation Contract](13_API_ERROR_AND_CORRELATION_CONTRACT.md). Display only safe `error.message`; preserve `requestId` for support telemetry; honor `Retry-After`; retry only when the server marks the operation retryable and idempotency rules permit it. Job stage and warning/error codes map through [P1.14 — Parser Stage & Error Catalog](14_PARSER_STAGE_AND_ERROR_CATALOG.md). The UI must not invent status enums or translate legacy `done`, `failed`, `needs_ocr` labels into Document.status.
