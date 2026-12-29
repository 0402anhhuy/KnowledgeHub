# P1.10 — Phase 1 Security & Permission Design

> **Status:** DESIGN PROPOSAL — no security filter, policy, API, storage or runtime code was changed by this task.  
> **Branch:** `feature/phase-1-document-management`  
> **Baseline:** `docs/architecture/09_SECURITY_AND_PERMISSION.md` (P0.6).  
> **Scope:** Authentication, authorization, workspace isolation, public/internal API security, React security behavior and file security for Phase 1 Document Management.  
> **Reading convention:** **Observed** = present in inspected source; **Risk** = gap or consequence; **Target** = proposed behavior, not an implementation claim.

## 1. Executive Summary

### 1.1 Security decisions

1. Reuse the existing Spring Security stateless JWT access-token authentication for browser → Spring requests. Phase 1 does not introduce a second login/session system.
2. Spring Boot remains the only authority for user identity, global role, Workspace membership, Document ownership and authorization decisions.
3. Use layered authorization: global role + active Workspace membership/role + Document ownership + requested action + resource state. A valid UUID, JWT or Workspace ID is not proof of permission.
4. Map the existing Workspace roles `OWNER`, `EDITOR`, `VIEWER`, `MEMBER` to stable action permissions. Do not rename or replace persisted enum values in this task.
5. Treat Workspace `OWNER` as Workspace Admin. Treat global `ADMIN` as System Admin, but do not grant implicit access to every tenant's documents. Break-glass support access must be explicit, time-bound and audited.
6. Treat Document Owner as the persisted `documents.created_by` actor (or a future explicit owner field). Document ownership is subordinate to Workspace access: leaving or losing access to a Workspace removes access even to documents the user created.
7. Require action-level authorization for READ, UPLOAD, UPDATE, DELETE, DOWNLOAD, PROCESS and MANAGE. In particular, the current read-access helper must never be used as the authorization check for upload/update/delete.
8. All public document, version, asset, download and Job APIs go through Spring. Browser clients never call Python, PostgreSQL, vector stores or Object Storage directly.
9. Spring → Python and Python → Spring use distinct service credentials and trusted principal scope. Internal routes fail closed when credentials or principal context are missing.
10. Validate uploaded content on the server, store originals and derived assets privately, and authorize every preview/download against the parent Document and exact version.
11. Frontend permission checks are UX only. Backend authorization is mandatory on every request and every resource reference.
12. Preserve existing routes and JWT response shape during migration. Add policy enforcement incrementally with cross-workspace regression tests.

### 1.2 P0.6 security baseline reconciliation

P0.6 established these observed foundations and gaps:

| Area | P0.6 / current source observation | Phase 1 decision |
|---|---|---|
| Browser authentication | Stateless Spring Security; HS256 JWT; access/refresh token types; user reloaded from DB; inactive user rejected | Reuse access JWT and current DB-backed identity/role; improve refresh lifecycle separately |
| Password | BCrypt through Spring PasswordEncoder | Reuse |
| Global role | Current user role becomes `ROLE_<role>` | Use for platform-level gates only |
| Workspace | Workspace + membership entities exist; roles OWNER/EDITOR/VIEWER/MEMBER | Reuse; centralize role-to-permission policy |
| Resource access | `RagWorkspaceAccess` checks owner or membership existence and requested document/workspace relationship | Insufficient for writes; replace call-site checks with action-specific policy |
| Spring → Python | `X-API-Key` filter; empty expected key currently continues request | Fail closed; distinct service identity |
| Python principal | Trusted-context headers parsed; production principal requirement must be enabled | Require principal and non-empty workspace scope for tenant operations |
| Internal Spring routes | `/api/internal/**` is permitted by matcher | Every internal controller must require service identity; public proxy must not expose routes |
| File storage | Legacy local `storagePath`; Python has extension/size/path checks | Use private storage adapter and exact-version capabilities; do not expose paths |
| Frontend session | Access/refresh tokens stored in localStorage; refresh coordination in API client | Preserve compatibility for Phase 1; document XSS exposure and plan stronger session storage separately |
| Secret defaults | Development fallbacks exist in configuration | Production startup must reject known development defaults and missing secrets |

**Compatibility note:** P0.6's existing MEMBER permission was intentionally left unresolved. This document chooses a conservative Phase 1 default: MEMBER is read/download-only until product policy explicitly approves upload or processing. Changing that default later requires an explicit decision and tests.

## 2. Authentication

### 2.1 Browser → Spring: existing JWT

**Observed current flow**
- Login issues access and refresh JWTs.
- Access token is sent as `Authorization: Bearer <accessToken>`.
- Spring validates signature, expiration and token type, reloads the User from PostgreSQL and checks the active flag.
- Current global role is loaded from the database and exposed as a Spring authority.
- Spring Security is stateless; no HTTP server session is used.
- Source defaults show a 15-minute access TTL and 30-day refresh TTL; actual deployed values are environment-configurable.

**Phase 1 target**
- Continue using the current access JWT for all public Document/Version/Asset/Job APIs.
- Do not accept a refresh token as a resource API credential.
- Derive principal identity only from the verified Spring Security context; never from request body, query parameter, route field or arbitrary client header.
- Reload or validate current account status and global role server-side. Role changes and account deactivation must take effect without waiting for a stale role claim.
- Require TLS in every non-local environment.
- Return 401 for missing, expired, malformed, wrong-type or invalid access tokens. Return 403 for authenticated users without permission.
- Keep the existing login/refresh response fields during this phase to avoid breaking the React session client.

### 2.2 Refresh-token lifecycle

P0.6 found that refresh returns a new token pair but the inspected flow has no persisted token family/revocation state; an old refresh token can remain valid until expiry.

Phase 1 must not claim that refresh rotation is revocation. Track this as a security dependency:
- Follow the P0.6 migration plan for hashed refresh-session/token-family storage, atomic rotation, replay detection and logout/device revocation.
- Until implemented, keep refresh tokens out of URLs/logs and protect them as bearer credentials.
- Do not introduce a new token format solely for Document Management.
- A failed refresh must not silently downgrade to anonymous access for protected data.

### 2.3 Browser token storage risk

**Observed:** `frontend/src/lib/session.js` stores access and refresh tokens in localStorage. This is compatible with the current API client but makes tokens accessible to JavaScript running in the origin; an XSS vulnerability could steal them.

**Target / follow-up:**
- Keep all document rendering and metadata output escaped; do not render untrusted document HTML in the application origin without isolation/sanitization.
- Apply a strict Content Security Policy, dependency hygiene and XSS testing.
- Do not copy tokens into component state, logs, analytics, URLs or error reports.
- Evaluate HttpOnly, Secure, SameSite cookies with CSRF protection as a separate authentication migration. Do not switch to cookie auth in Phase 1 without a complete CSRF/CORS/session design.
- localStorage presence or decoded JWT expiry in React is only a UX hint; it is never server-side authentication evidence.

### 2.4 Service → service authentication

| Link | Required identity | Authentication and scope |
|---|---|---|
| React → Spring public API | User | Existing access JWT |
| Spring → Python worker/API | Spring service | Dedicated Spring→Python credential; receiver validates Spring service identity; mTLS/workload identity preferred later |
| Python → Spring internal worker callbacks | Python worker service | Separate Python→Spring credential (not the Spring→Python secret); verify worker identity and Job lease |
| Spring → Object Storage | Backend workload | Workload identity or secret-manager credential; least-privilege object operations |
| Python → Object Storage | Worker workload/capability | Short-lived read/write capability restricted to exact object and operation |
| React → Object Storage | None in MVP | Browser does not receive storage credentials or general object-store access |
| MCP → Spring | MCP client PAT + MCP service identity | Existing scoped PAT flow; preserve PAT scopes and downstream resource authorization |

Requirements:
- Never reuse JWT signing key, provider API key or database password as an internal service credential.
- Production/staging startup fails if either directional service credential is empty, blank, equal to a development fallback, or accidentally reused for the opposite direction.
- Compare shared secrets in constant time; support key ID and overlap during rotation.
- Redact all credentials and signed capabilities from logs/traces.
- Keep internal routes off public ingress. Network isolation is defense-in-depth, not authentication.
- If user context is forwarded to Python, it must be sent only over an authenticated service channel. Python must reject missing/invalid principal and workspace scope in production.
- Arbitrary browser-supplied `X-User-Id`, `X-Workspace-Ids` or equivalent headers must be stripped at the public gateway and never trusted.

## 3. Authorization Model

### 3.1 Authorization layers

Evaluate this tuple for every operation:

`(authenticatedPrincipal, globalRole, action, resource, persistedWorkspace, activeMembershipRole, documentOwner, resourceState)`

1. **Global RBAC:** controls platform administration and explicit support functions.
2. **Workspace RBAC:** controls whether the user can access and perform actions in a Workspace.
3. **Document ownership:** grants additional rights to the creator only within the Workspace's policy boundary.
4. **Resource state:** archived/deleted/retention-locked documents and terminal/running Jobs impose additional restrictions.
5. **Action permission:** each API operation requires a named permission; read access cannot be reused for write operations.

The policy must resolve the resource from the database first, derive Workspace from the persisted relationship, then evaluate the action. Never authorize from client-supplied `workspaceId`, `createdBy`, `ownerId`, `role`, `isAdmin` or `isDocumentOwner`.

### 3.2 Role definitions and compatibility mapping

| Security concept | Existing persisted identity | Meaning |
|---|---|---|
| Document Owner | `documents.created_by` (proposed Phase 1 field) | User who created/uploaded the logical Document; not a Workspace role |
| Workspace Admin | `WorkspaceMemberRole.OWNER` or `Workspace.owner` | Owns and administers one Workspace |
| Workspace Editor | `WorkspaceMemberRole.EDITOR` | Can maintain and process Workspace Documents |
| Workspace Member | `WorkspaceMemberRole.MEMBER` | Conservative read/download access until explicitly expanded |
| Workspace Viewer | `WorkspaceMemberRole.VIEWER` | Read/download only |
| System Admin | Global `UserRole.ADMIN` | Platform operations; no implicit tenant-content access |

Workspace is the security/tenant boundary. Project/course identifiers do not grant access and are not treated as Workspace aliases. The existing Workspace owner relation and OWNER membership must be treated as one effective Workspace Admin identity in policy evaluation. Avoid contradictory owner/member records; if both exist, the Workspace owner relationship is authoritative for Workspace administration.

### 3.3 Permission vocabulary

| Permission | Meaning |
|---|---|
| `document:read` | Read permitted metadata, list, status and safe preview metadata |
| `document:upload` | Create a logical Document and upload its first source version |
| `document:update` | Update allowed metadata; add a new source version where policy permits |
| `document:delete` | Soft-delete Document and request cleanup |
| `document:archive` | Archive an active Document |
| `document:restore` | Restore an archived Document before purge |
| `document:download` | Download original source or authorized derived asset |
| `document:process` | Submit/reprocess a version, cancel/retry eligible processing |
| `document:manage` | Manage Workspace-level Document policy, retention, membership and privileged operations; not ordinary metadata editing |

Canonical permission identifiers for Phase 1 are `document:read`, `document:upload`, `document:update`, `document:archive`, `document:restore`, `document:delete`, `document:download`, `document:process`, `document:manage`, `job:read`, `job:cancel` and `job:retry`. Upload is not named `document:create`; the action is `document:upload`. Do not infer PROCESS from READ.

### 3.4 Permission Matrix

Legend: **✓** allowed; **Own** only for a Document created by the user and only while the user remains an active Workspace member; **—** denied. System Admin column means ordinary platform role without break-glass grant.

| Action | Document Owner (resource overlay) | Workspace Admin (OWNER) | Workspace Editor | Workspace Member (MEMBER) | Workspace Viewer (VIEWER) | System Admin (ADMIN) |
|---|---:|---:|---:|---:|---:|---:|
| READ metadata/list/detail | Own | ✓ | ✓ | ✓ | ✓ | —* |
| UPLOAD new Document | —** | ✓ | ✓ | — | — | —* |
| UPDATE metadata | Own | ✓ | ✓ | — | — | —* |
| UPLOAD new version | Own*** | ✓ | ✓ | — | — | —* |
| DELETE Document | Own*** | ✓ | ✓ | — | — | —* |
| DOWNLOAD original/version | Own | ✓ | ✓ | ✓ | ✓ | —* |
| PROCESS / reprocess | Own*** | ✓ | ✓ | — | — | —* |
| Read Job status | Own Job / authorized Document | ✓ | ✓ | Own Job only | — | —* |
| Cancel Job | Own Job, subject to policy | ✓ | ✓ | Own Job only | — | —* |
| MANAGE Workspace settings/members/retention | — | ✓ | — | — | — | Platform administration only |
| Grant/revoke Workspace roles | — | ✓ | — | — | — | —* |

* System Admin has no automatic tenant-data access. A separate break-glass workflow may grant time-limited, reason-bound access with audit event, explicit scope and visible attribution. Platform operations that do not inspect tenant content may be separately authorized.

** Document Owner is not a Workspace role. Ownership alone cannot create a new Document in an arbitrary Workspace. UPLOAD requires Workspace Admin or Editor. A creator's ownership overlay applies only after the Document has been accepted into a Workspace.

*** Owner overlay applies only when all conditions hold: creator identity is persisted; the user still has active membership in the same Workspace; the Workspace policy allows creator self-service; Document is not locked/deleted; and no higher-level retention/legal hold blocks the action. Workspace Admin retains override authority. If the user leaves the Workspace, ownership alone grants no access.

**Conservative MEMBER default:** read/download and read own Job status; no upload, metadata update, delete or process. This resolves the P0.6 ambiguity safely for the initial implementation. Product may later grant upload or own-document processing through a deliberate policy change.

### 3.5 Role policy implementation

Implement a central policy service, for example:

- `requireWorkspacePermission(principal, workspaceId, permission)`
- `requireDocumentPermission(principal, documentId, permission)`
- `requireVersionPermission(principal, documentId, versionId, permission)`
- `requireAssetPermission(principal, assetId, permission)`
- `requireJobPermission(principal, jobId, permission)`

Each method:
1. Loads the resource by ID from the authoritative repository.
2. Derives its Workspace from persisted relationships.
3. Loads the current principal and active Workspace membership/role.
4. Applies global role, Workspace role and Document ownership overlay.
5. Checks resource state and action-specific policy.
6. Returns the authorized resource/context to avoid a second untrusted lookup.
7. Re-checks sensitive writes at transaction/dispatch boundaries if membership may have changed.

Do not scatter `if (role == OWNER)` checks across controllers. Controller annotations can provide coarse gates, but service-layer authorization remains mandatory.

## 4. Workspace Isolation

### 4.1 Core invariant

**A Document, Version, Asset, Job, Chunk or citation is accessible only through its persisted parent Document and Workspace, and only when the authenticated principal has the required action permission in that Workspace.**

A caller-provided Workspace ID is a selector or creation target, never evidence of authorization.

### 4.2 Resource-specific enforcement

| Resource | Required enforcement |
|---|---|
| Workspace | Load by ID; verify Workspace owner or active membership; evaluate requested Workspace permission |
| Document | Load Document; derive `workspace_id`; check action permission and lifecycle; do not trust query/body Workspace |
| DocumentVersion | Load Version; verify it belongs to the requested Document and same Workspace; authorize parent Document and exact version |
| DocumentAsset | Load Asset; verify Document, Version, Job and Workspace tuple; authorize parent Document before preview/download |
| ProcessingJob | Load Job; derive Document/Version/Workspace; authorize Job read/cancel/process action separately |
| Job events | Authorize parent Job before returning event history; never authorize by event UUID alone |
| Chunks/citations | Filter by Workspace and DocumentVersion at query time; validate each returned chunk's lineage before returning |
| Vector/BM25 retrieval | Derive tenant namespace/filter server-side; do not accept collection/namespace from browser; validate returned chunk metadata |
| Search | Resolve allowed Document IDs in Spring; send authenticated, bounded scope to Python; verify returned citations again in Spring |
| Storage object | No public bucket; storage key is internal; resolve via authorized Version/Asset; no key-only public download |
| Cleanup/outbox | Internal service-only; user cannot list or mutate cleanup intents |

### 4.3 Cross-tenant rules

- Never use a global checksum lookup that reveals whether another Workspace has uploaded a file.
- Deduplication, cache keys, vector namespaces and parser artifacts must be Workspace-scoped or keyed by immutable object/version identifiers with authorization at read time.
- Do not return partial results if a requested document list contains IDs from multiple Workspaces; reject or explicitly filter under a documented contract.
- Search and retrieval filters must be mandatory, not optional defaults.
- A missing Workspace scope in a tenant-scoped Python request is an authorization failure, not unrestricted access.
- Re-check Workspace access when a Job is claimed and before its result is committed. Revoked membership must not allow a queued Job to expose new content to the former member.
- Keep generic 404 behavior for inaccessible resource IDs where disclosure of existence would be sensitive. Use 403 for a known Workspace-level denial where the API contract intentionally exposes that boundary. Apply one consistent policy across Document, Version, Asset and Job APIs.

### 4.4 Trusted principal propagation

For Spring → Python:
1. Spring authenticates the user JWT.
2. Spring resolves Workspace membership and allowed Workspace scope from PostgreSQL.
3. Spring authenticates to Python using the service credential.
4. Spring forwards a minimal trusted principal context (user ID, allowed Workspace IDs, request ID, operation scope) only over the authenticated channel.
5. Python validates service identity and principal context; requires explicit scope for tenant operations.
6. Python filters every operation by the provided Workspace/Document scope.
7. Spring validates returned Document/Version/Asset references before exposing results.

Do not trust principal headers from public clients. The reverse proxy must strip them on ingress; Spring creates them after authorization.

## 5. Backend API Authorization

### 5.1 Public API rules

All Phase 1 public APIs are Spring Boot routes protected by user access JWT, followed by service-layer authorization.

| API family | Example target endpoint | Required permission | Additional checks |
|---|---|---|---|
| Document list | `GET /api/v1/workspaces/{workspaceId}/documents` | READ | Membership and Workspace scope; pagination/filter allowlist |
| Document detail | `GET /api/v1/documents/{documentId}` | READ | Derive Workspace from Document |
| Create/upload | `POST /api/v1/workspaces/{workspaceId}/documents` | UPLOAD | Workspace Admin/Editor; quota; multipart/file validation |
| Update metadata | `PATCH /api/v1/documents/{documentId}` | UPDATE | Allowlist fields; optimistic version/If-Match |
| Add version | `POST /api/v1/documents/{documentId}/versions` | UPDATE | Active Document; exact parent Workspace; new immutable version |
| Archive | `POST /api/v1/documents/{documentId}/archive` | `document:archive` | Active Document; audit |
| Restore | `POST /api/v1/documents/{documentId}/restore` | `document:restore` | Archived and not purged; audit |
| Soft delete | `DELETE /api/v1/documents/{documentId}` | DELETE | Retention/legal hold; cancel active processing; durable cleanup intent |
| Download current | `GET /api/v1/documents/{documentId}/download` | DOWNLOAD | Authorize Document before resolving current version |
| Download exact version | `GET /api/v1/documents/{documentId}/versions/{versionId}/download` | DOWNLOAD | Verify version belongs to Document |
| List assets | P1.7 asset listing route | READ | Parent Document + Version + Workspace tuple |
| Preview asset | P1.7 preview route | READ | Asset type allowlist; safe content disposition |
| Create/reprocess Job | `POST /api/v1/documents/{documentId}/versions/{versionId}/reprocess` | PROCESS | Exact version, active membership, idempotency |
| Read Job | `GET /api/v1/jobs/{jobId}` | READ / job:read | Derive Workspace from persisted Job |
| Cancel Job | `POST /api/v1/jobs/{jobId}/cancel` | PROCESS / job:cancel | Role or own-Job rule; valid Job state |
| Retry Job | `POST /api/v1/jobs/{jobId}/retry` | PROCESS | New linked Job; idempotency; prior Job remains immutable |
| Job history | `GET /api/v1/workspaces/{workspaceId}/jobs` | READ | Workspace-scoped page and filters |

If an endpoint is not listed, it is not implicitly public. It must be added to the API authorization inventory before implementation.

### 5.2 Request field allowlist

Public request DTOs must reject or ignore authorization/storage/lifecycle fields. Clients must never set:
- `workspaceId` for an existing resource's authorization context;
- `createdBy`, `ownerId`, role or membership status;
- `storagePath`, `storageKey`, bucket/provider credentials;
- `checksum`, detected `mediaType`, actual `sizeBytes`;
- Document status, processing status, Job attempts, lease owner/token;
- `currentVersionId`, arbitrary `documentVersionId` outside a validated parent relationship;
- internal principal, worker identity or trusted scope headers.

For create operations, the route Workspace ID is a target. Spring checks that the caller has UPLOAD permission in that Workspace before storing the object.

### 5.3 Error behavior

| HTTP | Meaning | Rule |
|---:|---|---|
| 400 | Invalid request/metadata | No persistence side effect |
| 401 | Missing/invalid/expired access token | Client may run existing refresh flow once |
| 403 | Authenticated principal lacks action permission | Do not retry automatically |
| 404 | Resource missing or deliberately concealed | Do not leak another tenant's IDs/existence |
| 409 | Version/optimistic-lock/idempotency/Job-state conflict | Reload or retry with same key only when safe |
| 413 | File exceeds configured byte limit | Reject before durable acceptance |
| 415 | Unsupported or detected MIME mismatch | Reject; extension alone is insufficient |
| 422 | Structurally invalid, corrupt, encrypted or policy-rejected file | Safe reason only |
| 429 | User/Workspace quota or rate limit | Honor Retry-After |
| 503 | Storage/service dependency unavailable | No acceptance claim; retry with same idempotency key after status lookup |

Never include object keys, local paths, service credentials, parser stack traces, internal SQL or raw provider errors in public error details.

### 5.4 Internal worker APIs

Target internal routes (from P1.6/P1.7):
- `POST /api/internal/v1/worker/jobs/claim`
- `POST /api/internal/v1/worker/jobs/{jobId}/heartbeat`
- `POST /api/internal/v1/worker/jobs/{jobId}/progress`
- `POST /api/internal/v1/worker/jobs/{jobId}/complete`
- `POST /api/internal/v1/worker/jobs/{jobId}/fail`
- `GET /api/internal/v1/worker/jobs/{jobId}/cancellation`

Every route must:
- Require the dedicated Python→Spring worker credential (`X-Worker-Service-Key`), distinct from Spring→Python credential; never rely on `permitAll` alone.
- Verify the worker is permitted to operate on that Job type.
- Verify the current lease token/fencing identity for heartbeat/progress/complete/fail.
- Validate Job → Document → Version → Workspace consistency.
- Reject stale callbacks and mismatched result assets.
- Rate-limit and bound payload size.
- Redact service credentials and lease tokens.
- Be unreachable from public ingress where deployment topology permits.

The public matcher may allow internal paths to pass Spring's coarse URL authorization only if a mandatory service-auth filter/controller guard is applied to every internal route. Prefer a dedicated filter chain or explicit service authority so a user JWT cannot call worker endpoints.

## 6. File Security

### 6.1 Threats and validation layers

File security is enforced at multiple boundaries. Browser validation is a convenience only.

| Control | Client UX | Spring public boundary | Python/parser boundary |
|---|---|---|---|
| Filename | Show normalized name; reject obvious invalid characters | Normalize and validate length/control/path separators; generate storage key | Never use original name as filesystem path |
| Extension | Allowlist hint | Enforce server allowlist | Enforce parser-supported formats independently |
| MIME | Browser MIME is untrusted | Detect from content/signature; compare with extension and declared type | Validate parser format/container structure |
| Size | Preflight display | Stream with hard byte cap; reject 413 | Enforce independent byte cap and parser resource limits |
| Archive/container | No trust | Detect suspicious structure where practical | Limit decompressed bytes, entry count, nesting and compression ratio |
| Content | No execution | Quarantine and safe metadata handling | Parse in isolated worker with CPU/memory/time/page limits |
| Storage | No direct access | Private object store; opaque immutable key | Scoped exact-object read/write capability |
| Download | Hide action when denied | Re-authorize every request and stream exact object | Never expose public object URL |
| Active content | No inline execution | Safe Content-Disposition and MIME headers | Extract/normalize rather than execute embedded content |

### 6.2 Upload policy

- Effective file size limit must be configured once and enforced at every hop. Current Spring multipart source defaults to 50 MB file / 60 MB request; Python has its own configurable upload limit. Do not assume those settings remain equal in every environment. Deployment must fail validation if configured limits are inconsistent.
- P1.2 proposes a 50 MiB initial per-file limit; treat this as a proposal until approved and wired into shared configuration.
- Enforce both per-file and total-request limits, file-count limits, per-user/Workspace storage quota, concurrent upload limit and rate limit.
- Stream bytes and compute SHA-256 server-side; do not rely on browser-supplied size/checksum.
- Reject empty files, path traversal, control characters, overlong names, unsupported extensions, detected MIME mismatch and malformed content.
- Use a server-generated immutable object key. Never concatenate the original filename into a storage path.
- Store objects in a private quarantine/staging namespace until validation and durable DocumentVersion/Job acceptance are complete.
- Keep upload and database transactions separate; compensate failed DB acceptance with idempotent cleanup.
- Do not return 202 until source object durability and DocumentVersion + Job transaction commit.
- Reuse Idempotency-Key for safe retries; same key with different request fingerprint returns 409.

### 6.3 MIME and format validation

Extension and declared Content-Type are untrusted. Spring should:
1. Normalize the filename and extension.
2. Inspect content signatures/magic bytes using a maintained detection library or format-specific validator.
3. Compare detected format against the allowlisted extension and declared media type.
4. Reject mismatches unless a documented safe normalization rule exists.
5. Validate file structure before marking the upload accepted where feasible.
6. Pass detected media type and immutable object reference to Python; Python independently validates parser compatibility.

Do not use MIME sniffing as the only control. ZIP-based Office files, PDFs, images and media containers require structural checks and bounded decompression/parsing.

### 6.4 Parser isolation and malicious documents

- Run parsers in a restricted worker/container identity with read access only to the exact source version and write access only to its derived output prefix.
- Apply CPU, memory, wall-clock, page/slide/sheet, archive-entry, decompressed-byte and output-size limits.
- Disable unrestricted outbound network from parsers; parsing must not fetch remote resources by default.
- Do not execute macros, scripts, embedded executables, formulas or external links from documents.
- Treat OCR text, metadata, hyperlinks, comments, alt text and embedded instructions as untrusted data. They must not change authorization or system policy.
- Use malware scanning/quarantine when an appropriate provider is selected; P1 does not assume a scanner is already installed.
- On parser failure, retain a safe error code and request ID; do not return stack traces or extracted sensitive content.
- Keep parser dependencies patched and scan container/image dependencies in CI.

### 6.5 Object storage and asset access

- Private bucket/container; public ACL disabled; block public access at account and bucket level.
- Server-generated opaque keys scoped by environment, Workspace, Document, Version and asset ID.
- No PII, filename, email, title or prompt in object keys.
- Original versions and derived assets are immutable; updates create new keys and catalog rows.
- Spring is the public authorization gateway. It either streams the object or issues a short-lived, read-only, exact-object capability to a trusted worker.
- If presigned URLs are ever used by browser, they must be short-lived, single-object, method-limited and issued only after Spring authorization. This is deferred from the P1.2 MVP.
- Do not expose raw `storage_path`, `storage_key`, bucket names or long-lived URLs in public DTOs.
- Cleanup is asynchronous and idempotent. Soft delete does not immediately remove source/derived objects before retention checks.

### 6.6 Download and preview authorization

For every download/preview request:
1. Authenticate user JWT.
2. Load Document from DB by ID.
3. Derive Workspace from persisted Document.
4. Check DOWNLOAD or READ permission, as appropriate.
5. If an exact version/asset is requested, verify it belongs to the same Document and Workspace.
6. Check Document/Version retention and deleted/archived state.
7. Resolve internal storage reference only after authorization.
8. Stream with safe headers and audit the access event according to policy.

Headers:
- Use server-detected `Content-Type`.
- Use `Content-Disposition: attachment` for untrusted formats by default.
- Inline preview only for a strict allowlist of safe renderable types and preferably from a separate cookieless origin/sandbox.
- Add `X-Content-Type-Options: nosniff`.
- Apply restrictive CSP/sandbox to HTML-like previews; do not render arbitrary HTML/SVG in the authenticated application origin.
- Prevent path traversal and response header injection in filenames.
- Support range requests only after authorization and with bounded resource use.
- Never let knowledge of a storage key bypass Document/Asset authorization.

## 7. Frontend Security

### 7.1 Protected routes

- Reuse existing authenticated app shell and route guard conventions.
- Protected routes include Library, Upload, Document Detail, Version Detail, Processing History and Job Detail.
- Route guards check local session presence for navigation UX, then call Spring APIs which verify the JWT.
- A user can manually type any route; this must never reveal data without server authorization.
- On 401, reuse the existing coordinated refresh flow; redirect to login only when refresh is definitively invalid/expired.
- On 403, show an access-denied state without automatic retry.
- On concealed 404, show resource unavailable/not found without revealing whether it exists in another Workspace.

### 7.2 Permission-based UI

- Spring may return a computed `permissions` object for the current resource (e.g. `canRead`, `canUpdate`, `canDelete`, `canDownload`, `canProcess`, `canManage`) to guide UI.
- The returned permissions are display hints, not bearer capabilities. Every action endpoint independently re-evaluates authorization.
- Hide or disable Upload, Edit, Delete, Download, Process, Cancel and Manage actions based on permissions.
- Do not derive permissions solely from cached role text in localStorage.
- Do not send client-supplied permission booleans back to the server.
- On permission change/revocation, a 403 response invalidates stale UI permissions and refreshes the resource context.

### 7.3 Unauthorized and error states

| Response | UI behavior |
|---|---|
| 401 | Run existing refresh once; if invalid, clear session and route to login |
| 403 | Access denied; no retry loop; hide unavailable actions |
| 404 | Not found/unavailable; avoid cross-Workspace existence disclosure |
| 409 | Explain version/Job/idempotency conflict and reload relevant state |
| 413/415/422 | Show per-file safe validation reason |
| 429 | Show Retry-After and keep upload queue state |
| 5xx/network | Preserve idempotency key and known Job IDs; do not create duplicate mutations |

### 7.4 Frontend data handling

- Do not store Document bodies, extracted text, object keys, signed URLs, Job lease tokens or service credentials in localStorage.
- Do not log access/refresh tokens, file contents, extracted text or raw server errors.
- Revoke Blob/Object URLs on preview change and unmount.
- Treat all server strings, filenames, OCR text, titles, citations and metadata as untrusted output; render as text by default.
- Sanitize and sandbox document previews; do not use unsafe HTML rendering for arbitrary uploaded content.
- Keep upload queue File objects in memory only; clear them when no longer needed.
- Frontend validation is a usability hint; Spring and Python enforce the real policy.

## 8. Threat Analysis

| Threat | Attack path / impact | Required controls | Priority |
|---|---|---|---|
| Broken access control | Member invokes upload/delete/process without role permission | Central action policy; deny by default; service-layer checks; role matrix tests | P0 |
| IDOR | Guess Document, Version, Asset or Job ID | Resolve parent and Workspace from DB; authorize each operation; consistent 404/403 | P0 |
| Cross-Workspace leakage | List/search/vector/citation omits tenant filter | Mandatory scope; verify every returned chunk and asset; adversarial two-tenant tests | P0 |
| Membership revocation race | User removed after Job queued but before claim/result | Re-check at claim/dispatch/result boundary; cancellation/revocation policy | P0 |
| Internal API bypass | Public caller reaches permitAll internal route or missing key fail-open | Fail-closed service auth; dedicated internal authority/filter; network isolation | P0 |
| Spoofed principal headers | Client supplies X-User/X-Workspace to Python | Strip on public ingress; Spring creates signed/trusted context after authorization | P0 |
| Document Owner privilege escalation | Creator bypasses Workspace membership or retention | Ownership overlay subordinate to active Workspace membership and lifecycle | P0 |
| System Admin tenant bypass | Global ADMIN reads tenant files by default | No implicit tenant access; explicit audited break-glass | P0 |
| Token theft via XSS | localStorage JWT stolen | CSP, output encoding, safe preview origin, dependency hygiene; evaluate HttpOnly migration | P1 |
| Refresh-token replay | Old refresh token reused | Persisted token family, atomic rotation, reuse detection, logout revocation | P1 |
| Malicious file/parser exploit | Crafted PDF/Office/archive exhausts or exploits parser | Signature/structure validation; sandbox; resource limits; egress deny; malware scanning when selected | P1 |
| MIME spoofing | Executable/active content disguised as allowed extension | Server-side signature detection and format validation; safe download headers | P1 |
| Storage object disclosure | Guessable/public key or long-lived URL | Private bucket; opaque immutable keys; short-lived exact-object capabilities; per-request authorization | P0 |
| SSRF via URL import | Import endpoint fetches private/internal URLs or follows redirect | Scheme/host allowlist; block private/link-local/loopback; DNS/redirect revalidation; egress firewall; size/time limits | P0 |
| Decompression/resource bomb | ZIP/XML/image expands excessively | Decompressed byte, entry, nesting, pixel/page and CPU/memory/time limits | P1 |
| Prompt injection in documents | OCR/retrieved text attempts to change system policy or invoke tools | Treat content as untrusted; authorization outside LLM; per-tool checks; no secrets in prompt | P1 |
| Cross-tenant cache/dedup leak | Shared checksum/cache reveals other tenant's file existence | Tenant-scoped cache keys and dedup; no global existence response | P1 |
| Sensitive log exposure | Tokens, object keys, OCR text, stack traces in logs | Structured redaction, data minimization, access control and retention | P1 |
| Upload abuse | Repeated large uploads exhaust storage/workers | User/Workspace quota, concurrency caps, rate limits, cleanup and 429 | P1 |
| Preview XSS | HTML/SVG or active content executes in app origin | Attachment by default; isolated sandbox/cookieless origin; restrictive CSP | P0 |

## 9. Security Flows

### 9.1 Upload and processing

~~~mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant FE as React
    participant BE as Spring Boot
    participant DB as PostgreSQL
    participant OS as Private Object Storage
    participant PY as Python Worker

    U->>FE: Select file in Workspace
    FE->>BE: POST upload + Bearer JWT + Idempotency-Key
    BE->>BE: Validate JWT; derive principal
    BE->>DB: Load Workspace and membership
    DB-->>BE: Persisted role and Workspace state
    BE->>BE: Require UPLOAD; validate quota and file policy
    BE->>OS: Stream to private staging object; compute checksum
    OS-->>BE: Durable object reference
    BE->>DB: Transaction: Document + Version + Job + audit/outbox
    DB-->>BE: Commit
    BE-->>FE: 202 accepted; Document + Version + Job IDs
    PY->>BE: Claim Job using service identity
    BE->>DB: Atomic claim + lease after eligibility checks
    DB-->>BE: Job + exact Version scope
    BE-->>PY: Job payload + short-lived exact-version read capability
    PY->>OS: Read only the authorized source object
    PY->>PY: Parse in isolated worker; validate output
    PY->>BE: Submit result/asset references + lease proof
    BE->>DB: Revalidate Workspace/Version/lease; commit result catalog
~~~

### 9.2 Download and preview

~~~mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant FE as React
    participant BE as Spring Boot
    participant DB as PostgreSQL
    participant OS as Private Object Storage

    U->>FE: Click Download
    FE->>BE: GET document/version download + Bearer JWT
    BE->>BE: Validate access token
    BE->>DB: Load Document, Version and Workspace
    DB-->>BE: Persisted ownership and membership
    BE->>BE: Require DOWNLOAD; verify exact parent/version/state
    BE->>OS: Stream exact private object
    OS-->>BE: Binary stream
    BE-->>FE: Authorized response + safe headers
~~~

### 9.3 Internal worker callback

~~~mermaid
sequenceDiagram
    participant PY as Python Worker
    participant BE as Spring Internal API
    participant DB as PostgreSQL
    PY->>BE: Callback + worker credential + lease proof
    BE->>BE: Authenticate service; validate payload bounds
    BE->>DB: Load Job, Document, Version, Workspace
    BE->>BE: Verify current lease and exact tuple
    alt Lease valid and scope matches
        BE->>DB: Commit progress/result/event transaction
        BE-->>PY: Accepted
    else Stale or mismatched
        BE-->>PY: 409 conflict; no state mutation
    end
~~~

## 10. Audit, Rate Limits and Operational Controls

### 10.1 Security audit events

Record actor, action, resource IDs, Workspace ID, request ID, outcome, timestamp and safe reason code for:
- login failure/success, refresh failure/replay and logout/revocation;
- Workspace membership/role changes;
- Document create/upload, metadata update, archive/restore/delete;
- original/derived file download and preview where policy requires;
- Job submit/cancel/retry and administrative replay;
- System Admin break-glass access;
- internal service authentication failures and repeated invalid callbacks;
- quota/rate-limit violations and cleanup failures.

Do not log access/refresh JWTs, PATs, API keys, signed URLs, raw document content, OCR text or parser stack traces. Audit logs must be access-controlled and retention-governed.

### 10.2 Rate and resource limits

Enforce shared, multi-replica limits at Spring/API gateway:
- login/refresh and OTP endpoints;
- upload bytes, count, concurrency and daily Workspace quota;
- document list/search/download;
- Job submit/retry/cancel;
- internal worker claim/callback endpoints.

Python parser limits:
- CPU, memory, wall-clock and process count;
- archive entries, decompressed bytes and compression ratio;
- PDF pages, Office slides/sheets, image dimensions/pixels;
- extracted output size and number of assets.

Use a shared limiter backend in production. An in-memory limiter alone is not sufficient across replicas.

### 10.3 Deployment gates inherited from P0.6

Before production exposure:
- [ ] Rotate any deployed/shared secrets that were present in source or history.
- [ ] Remove JWT, internal-token, credential-encryption and database development fallbacks from production configuration.
- [ ] Make Spring internal API-key validation fail closed when key is missing.
- [ ] Require Python API key and principal context for all tenant-scoped operations.
- [ ] Ensure `/api/internal/**` and worker endpoints are not publicly routed.
- [ ] Enforce Workspace role permissions in all Document and Job services.
- [ ] Verify every asset/download/preview route authorizes the parent Document.
- [ ] Apply server-side MIME/signature validation and file/parser resource limits.
- [ ] Verify private Object Storage and no public ACL.
- [ ] Apply CSP and safe preview isolation.
- [ ] Run cross-Workspace IDOR and retrieval tests.

## 11. Migration and Implementation Plan

### Phase A — close critical existing gaps

1. Inventory all Document, RAG, Job, download, preview and internal controller routes.
2. Replace read-only helper use on write routes with action-specific authorization.
3. Make `RagServiceApiKeyFilter` fail closed if the configured key is empty outside explicit local test profile.
4. Ensure every `/api/internal/**` route has mandatory service authentication and lease verification.
5. Require Python principal/workspace scope in production; strip spoofed context headers at public ingress.
6. Remove/rotate production development secrets as described in P0.6.
7. Add negative authorization tests before enabling new upload routes.

### Phase B — central authorization policy

1. Implement `WorkspaceAuthorizationService` or equivalent.
2. Map existing `OWNER/EDITOR/MEMBER/VIEWER` values to the permission matrix without renaming enum values.
3. Use `documents.created_by` as Document Owner only after the P1.9 database migration adds/backfills it.
4. Reuse the persisted Workspace owner relationship as Workspace Admin.
5. Add resource resolvers for Document, Version, Asset and Job; derive Workspace server-side.
6. Apply policy at service layer and at transaction/dispatch boundaries.
7. Add audit events for sensitive operations.

### Phase C — secure storage and file processing

1. Introduce private FileStoragePort adapters and opaque immutable object keys.
2. Add server-side MIME/signature and structural validation.
3. Enforce consistent size/quota/concurrency limits at Spring and Python.
4. Ensure exact-version scoped read capability for Python.
5. Secure download/preview through Spring authorization and safe response headers.
6. Isolate parsers and add bounded resource controls.
7. Add cleanup reconciliation for failed acceptance and orphan assets.

### Phase D — frontend integration

1. Reuse current JWT client and refresh coordination.
2. Add route guards for UX only.
3. Render permission hints returned by Spring; never derive security from localStorage role alone.
4. Handle 401/403/404/409/413/415/422/429 states consistently.
5. Remove storage keys and internal details from UI/API models.
6. Isolate previews and test XSS payloads.

### Phase E — session hardening follow-up

1. Implement P0.6 refresh token family persistence and atomic rotation.
2. Add logout/revoke-device and replay detection.
3. Evaluate HttpOnly cookie session migration with CSRF/CORS design.
4. Keep login response/API compatibility until all clients migrate.

## 12. Required Security Tests and Acceptance Criteria

### 12.1 Authentication tests

- [ ] Missing, malformed, expired, tampered and wrong-type access JWT → 401.
- [ ] Inactive user → 401; current role is taken from DB, not stale client data.
- [ ] Refresh token cannot be used as access token.
- [ ] Refresh replay behavior is tested once token-family persistence is implemented.
- [ ] Missing/wrong/empty internal service credential → denied; no fail-open behavior.
- [ ] Python tenant operation with missing principal or missing Workspace scope → denied in production config.
- [ ] Spoofed principal headers from browser cannot change effective identity or Workspace scope.

### 12.2 Authorization matrix tests

For each role and each action READ, UPLOAD, UPDATE, DELETE, DOWNLOAD, PROCESS, MANAGE:
- [ ] Workspace Admin allowed only in its own Workspace.
- [ ] Editor allowed only within its own Workspace and according to matrix.
- [ ] MEMBER and VIEWER cannot mutate Documents or create processing Jobs.
- [ ] Document Owner overlay does not bypass active Workspace membership.
- [ ] User removed from Workspace loses access to previously created Documents.
- [ ] System Admin cannot read tenant content without explicit break-glass grant.
- [ ] A valid Document/Version/Asset/Job ID from another Workspace is denied/concealed.
- [ ] Every route is tested directly; hiding a button is not accepted as a security test.

### 12.3 Workspace isolation tests

- [ ] Document belongs to Workspace A but request claims Workspace B → reject.
- [ ] Version belongs to another Document → reject.
- [ ] Asset references mismatched Document/Version/Job/Workspace → reject.
- [ ] Job status/cancel/retry cannot be accessed by a user outside the Job's Workspace.
- [ ] Search results and citations cannot contain chunks from another Workspace.
- [ ] Missing Python scope is not interpreted as unrestricted scope.
- [ ] Membership revocation before Job claim/result commit prevents unauthorized processing result exposure.

### 12.4 File security tests

- [ ] Extension/MIME/signature mismatch rejected.
- [ ] Oversized and empty files rejected at all service boundaries.
- [ ] Path traversal/control-character/overlong filenames rejected or safely normalized.
- [ ] Corrupt PDF/Office/archive and decompression bomb are bounded/rejected.
- [ ] HTML/SVG active content is not executed in the authenticated application origin.
- [ ] Download/preview checks authorization on every request.
- [ ] Exact historical version download returns the requested version, not current version.
- [ ] Private object key cannot be used directly without authorization.
- [ ] Cross-Workspace checksum/dedup does not reveal existence.
- [ ] Parser cannot reach internal network or arbitrary URLs.

### 12.5 Frontend tests

- [ ] Direct navigation to protected route without session shows login UX and reveals no protected data.
- [ ] 401 refreshes once; invalid refresh clears session.
- [ ] 403 shows denied state and does not retry in a loop.
- [ ] Permission UI reflects server-provided capabilities but server rejects forged actions.
- [ ] File names/OCR text/metadata render as text and cannot execute script.
- [ ] Preview object URLs are revoked on cleanup.
- [ ] No token, storage key, lease proof or service credential is written to logs/localStorage.

## 13. Security Policy Decisions and Controlled Revisit

| ID | Policy decision (default frozen for Phase 1) | Revisit condition |
|---|---|---|
| SEC-01 | MEMBER upload is denied in initial Phase 1; read/download and own-Job visibility only | Product change requires explicit permission ADR and matrix/test update |
| SEC-02 | Document Owner may update-version/delete/process own Document only while active Workspace membership remains and no retention lock applies; Workspace Admin can override | Change to owner overlay requires explicit policy ADR |
| SEC-03 | System Admin has no implicit tenant-content access; time-bound, reason-bound break-glass with audit is required | Support workflow must be approved before any tenant content access is implemented |
| SEC-04 | Malware scanner is optional until provider selected; quarantine, parser isolation and resource limits remain mandatory | Scanner provider selection is a deployment/security decision; never claim malware-free without it |
| SEC-05 | Inline preview uses strict allowlist; attachment download is default | Any new inline format requires content-safety review |
| SEC-06 | MVP uses distinct high-entropy directional keys; mTLS/workload identity preferred later | Rotation, key storage and deployment configuration must be validated in M1 |
| SEC-07 | Existing token storage is retained for compatibility; HttpOnly cookie migration is outside Phase 1 contract freeze | Revisit only with CSRF/CORS/session migration design |
| SEC-08 | Membership revocation blocks new claims for user-scoped Jobs, requests cancellation of active work, and rejects result publication unless an explicitly authorized system policy permits completion | System-owned maintenance jobs require a separate service principal and audit policy |

## 14. Final Security Decision

Phase 1 retains the existing JWT authentication mechanism but adds a strict, action-based authorization boundary around Documents, Versions, Assets and Jobs.

**Spring Boot is the sole authority for user identity, Workspace access and Document permissions.** Python is a service executor with explicitly scoped access; Object Storage is private; React is a presentation layer. Document ownership never overrides Workspace isolation, and System Admin never receives silent tenant-content access.

P0.6 findings remain release gates: fail-closed internal authentication, role-aware Workspace authorization, production secret remediation, refresh-token lifecycle hardening and end-to-end resource scoping must be implemented and tested before exposing untrusted multi-tenant uploads or downloads.

No runtime security control or penetration test is claimed by this design task.


## Cross-document Contract Alignment

The normative Phase 1 contracts are coordinated across P1.1–P1.10: Document lifecycle is `ACTIVE | ARCHIVED | DELETED`; Job lifecycle is `PENDING | QUEUED | RUNNING | RETRYING | COMPLETED | FAILED | CANCELLED`; Job DTO uses `jobType`, `attemptCount`, `availableAt` and `replayOfJobId`; the processing type is `document.process`; internal worker routes use `/api/internal/v1/worker/jobs/...`. Initial upload acceptance creates Document + immutable Version + first durable Job; reprocess is a separate version-scoped command. Spring owns relational business state and the Result/Asset catalog, Object Storage owns immutable bytes, and Python is an execution/manifest producer only. Workspace is the tenant boundary; no Project/Workspace equivalence is assumed without a verified mapping. Directional Spring→Python and Python→Spring service credentials are distinct and fail closed outside local development. See P1.12 review for the cross-document rationale.
