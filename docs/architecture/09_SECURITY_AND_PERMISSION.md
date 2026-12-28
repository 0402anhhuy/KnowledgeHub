# P0.6 — Security & Permission Architecture

> Status: Security design baseline for Phase 1  
> Repository: `0402anhhuy/KnowledgeHub`, branch `main`  
> Review method: source inspection of Spring Security/authentication, workspace entities/access helper, provider credential resolver/cipher, MCP PAT implementation, Python service settings/middleware/backend client. No penetration test or runtime deployment verification was performed.
>
> **Reading convention:** **Observed** means visible in the inspected source. **Risk** means a security consequence or missing control inferred from that source. **Target** means the recommended architecture; it is not a claim that the control is already implemented.

## 1. Executive summary

The current system already has several useful security foundations:

- Spring Boot is stateless and authenticates browser requests with signed HS256 JWTs.
- Passwords are encoded with BCrypt through Spring Security's `PasswordEncoder`.
- Access and refresh tokens have distinct token types and configurable expirations.
- The JWT filter reloads the user from the database and rejects inactive accounts.
- Workspace and membership entities exist; `RagWorkspaceAccess` checks owner/member access and verifies that selected documents belong to the requested workspace.
- MCP Personal Access Tokens are random, SHA-256 hashed at rest, scoped, revocable, and only returned in raw form at creation.
- Provider credentials have an AES-GCM encryption abstraction.

However, the inspected implementation has important gaps that must be closed before production or multi-tenant exposure:

1. **P0 — hardcoded development secrets/default credentials exist in configuration.** Database/mail defaults, a JWT fallback, a provider-config internal token fallback, and a built-in credential-encryption seed are present in source. Treat any real credential that was ever deployed or committed as compromised: rotate it and remove the fallback. Do not copy secret values into documentation, issues, or logs.
2. **P0 — internal routes are too permissive by configuration.** `SecurityConfig` permits `/api/internal/**` and several `/api/rag/**` paths at the Spring authorization layer. The RAG API-key filter allows requests through when its expected key is empty. Internal endpoints must fail closed and have independent service authentication.
3. **P1 — refresh-token revocation/replay protection is not present in the inspected flow.** Refresh tokens are rotated in the response, but the old token remains cryptographically valid until expiry because no server-side token-family/session record is checked.
4. **P1 — workspace read helper checks membership existence, not the member role.** The helper distinguishes owner from member but does not use `WorkspaceMemberRole` to decide read/write permissions. It is a useful ownership boundary, not a complete RBAC implementation.
5. **P1 — Python service defaults weaken isolation if deployed unchanged.** Principal enforcement defaults to false, API-key enforcement can be disabled, and rate limiting defaults to disabled. Production configuration must require all relevant controls.
6. **P1 — provider credentials may be read as legacy plaintext.** `CredentialCipher.decrypt` returns values without the encryption prefix unchanged. Migration must encrypt legacy rows and verify completion before disabling plaintext compatibility.

**Production gate:** do not expose the system to untrusted tenants until secrets are rotated, internal routes fail closed, refresh revocation is designed, and workspace/resource authorization is enforced consistently across every read/write path.

## 2. Current authentication implementation

### 2.1 Authentication mechanism

**Observed:** Spring Security uses `SessionCreationPolicy.STATELESS`; requests are authenticated by custom filters. The browser sends `Authorization: Bearer <accessToken>`. This is JWT bearer authentication, not server-side HTTP session authentication.

The JWT service creates an HS256 token with `sub`, `iat`, `exp`, and `type` claims. It validates the signature with constant-time comparison, validates the header algorithm/type, checks expiration, and distinguishes `access` from `refresh`.

The access-token filter reloads the user from the database on each request, checks `User.isActive()`, and builds the Spring authority from the current database role. This avoids relying only on a potentially stale role claim in the token.

### 2.2 Token lifetime and lifecycle

| Property | Observed behavior | Assessment |
|---|---|---|
| Access token | Configurable `JWT_TTL`; source default is 15 minutes | Reasonable short lifetime |
| Refresh token | Configurable `JWT_REFRESH_TTL`; source default is 30 days | Acceptable starting point; consider absolute and inactivity limits |
| Token type | `type=access` / `type=refresh`; legacy token without type is accepted as access | Compatibility behavior; plan removal after legacy token expiry |
| Refresh | Verifies refresh signature/type/expiry, loads active user, issues a new access + refresh pair | Rotation is returned but old refresh token is not invalidated |
| Revocation | No refresh-token/session persistence or denylist was found in inspected flow | Missing |
| Account deactivation | JWT filter checks active user on every request; refresh also checks active | Positive; deactivation blocks new authenticated requests |
| Logout | No inspected refresh-session revocation flow | Logout cannot reliably invalidate an already issued refresh token |

**Important distinction:** issuing a new refresh token is not the same as revoking the previous refresh token. Without server-side state, a copied old refresh token can be replayed until its expiry.

### 2.3 Password and account lifecycle

**Observed:**
- `BCryptPasswordEncoder` is registered as the password encoder.
- Registration calls `passwordEncoder.encode(password)`; login uses `matches`.
- New accounts receive the `USER` role and `active=true`.
- Registration requires a verified email OTP.
- OTP is six digits, expires after five minutes, and is rejected after five failed attempts.
- Successful OTP verification grants a 15-minute registration window.
- OTP state, send timestamps, and verified-email state are held in in-memory concurrent maps.

**Risks and recommendations:**
- Configure a BCrypt work factor appropriate to production hardware and measure login latency; keep password hashes only, never reversible password encryption.
- Use a generic login failure message for unknown email and wrong password (the current service does this).
- Add rate limiting by IP and normalized account identifier, progressive delay, and monitoring for credential stuffing.
- Add a distributed store for OTP challenges and atomic attempt counters before running multiple backend instances. In-memory OTP state is lost on restart and is not shared across replicas.
- Apply a resend cooldown and per-IP/per-email quotas at the gateway; the service already has an in-memory send reservation, but that is not a distributed abuse control.
- Add account states such as `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `LOCKED`, `DELETED` only through a deliberate migration. Current `User` has a boolean active flag, so do not silently replace it in Phase 1.
- Add password reset, email change, and security notification flows with single-use, hashed, expiring tokens if those features enter scope.

### 2.4 Authentication sequence

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as React Frontend
    participant BE as Spring Boot
    participant DB as User Database

    User->>FE: Submit email + password
    FE->>BE: POST /api/auth/login
    BE->>DB: Find user by normalized email
    DB-->>BE: User + password hash + active + role
    BE->>BE: BCrypt matches + active check
    BE->>BE: Sign access JWT (short TTL)
    BE->>BE: Sign refresh JWT (long TTL)
    BE-->>FE: accessToken + refreshToken + user profile
    FE->>BE: API request with Bearer access token
    BE->>BE: Verify signature, type, expiry
    BE->>DB: Reload user and check active/current role
    DB-->>BE: Current user state
    BE-->>FE: Authorized response or 401/403
    Note over FE,BE: On access expiry, refresh flow obtains a new token pair.
```

**Target refresh flow:** persist a hashed refresh-token identifier/session family, rotate atomically, mark the prior token consumed, detect reuse, revoke the family on replay, and support logout/device revocation. Store only a hash of the refresh token or a keyed digest, not the raw token.

## 3. Authorization model

### 3.1 Model: global RBAC + workspace RBAC + resource ownership

Use three authorization layers:

1. **Global role:** controls platform-wide administration. Current user role is loaded from the database and mapped to `ROLE_<role>`.
2. **Workspace membership role:** controls access within one workspace. Current entity enum is `OWNER`, `EDITOR`, `VIEWER`, `MEMBER`.
3. **Resource-level policy:** confirms the resource belongs to the authorized workspace and that the user has the required action permission.

A role alone is insufficient. Every operation must evaluate the tuple:

`(principal, action, resource, workspace, membership, resource state)`

For example, possession of a valid document UUID does not authorize reading that document.

### 3.2 Recommended permission vocabulary

Use stable permissions in application code rather than scattering role-name checks across controllers.

| Permission | Meaning |
|---|---|
| `workspace:read` | View workspace metadata and permitted resources |
| `workspace:update` | Change workspace metadata/settings |
| `workspace:delete` | Delete/archive workspace |
| `member:read` | View membership list |
| `member:invite` | Invite/add member |
| `member:update_role` | Change member role |
| `member:remove` | Remove member |
| `document:read` | Read metadata, preview, download, chunks |
| `document:create` | Upload/import/register document |
| `document:update` | Change metadata/reprocess |
| `document:delete` | Delete document and derived assets/index |
| `search:execute` | Search authorized workspace corpus |
| `conversation:read` | Read conversation and messages |
| `conversation:create` | Create conversation |
| `conversation:write` | Send message, update title, feedback |
| `job:read` | Read processing/agent job |
| `job:cancel` | Cancel own or authorized workspace job |
| `provider:manage_own` | Manage own provider credentials |
| `provider:manage_workspace` | Manage workspace/project provider credentials |
| `agent:execute` | Execute tools/agents in authorized workspace |
| `workspace:manage_integrations` | Manage MCP/integration connections |

### 3.3 Permission matrix (target)

| Action | Owner | Editor | Member | Viewer |
|---|:---:|:---:|:---:|:---:|
| Read workspace | ✓ | ✓ | ✓ | ✓ |
| Update workspace settings | ✓ | — | — | — |
| Delete/archive workspace | ✓ | — | — | — |
| Read members | ✓ | ✓ | ✓ | ✓ |
| Invite/remove/change roles | ✓ | — | — | — |
| Read/download documents | ✓ | ✓ | ✓ | ✓ |
| Upload/import documents | ✓ | ✓ | configurable | — |
| Update/delete documents | ✓ | ✓ | — | — |
| Search corpus | ✓ | ✓ | ✓ | ✓ |
| Create/read own conversations | ✓ | ✓ | ✓ | ✓ |
| Read another user's conversations | owner/admin policy only | — | — | — |
| Execute chat/agent tools | ✓ | ✓ | configurable | — |
| Cancel workspace processing job | ✓ | ✓ | own jobs only | — |
| Manage workspace provider credentials | ✓ | — | — | — |
| Manage own provider credentials | ✓ | ✓ | ✓ | ✓ |

Global `ADMIN` is a platform operator, not automatically a workspace member. Any break-glass support access should be explicit, audited, time-bound, and visible; avoid silently granting platform administrators normal tenant data access.

**Current compatibility note:** the existing enum has both `MEMBER` and `VIEWER`. The exact target capabilities for `MEMBER` should be confirmed before coding. The matrix above proposes configurable upload/chat access; it does not change the enum or persisted role values.

### 3.4 Authorization enforcement pattern

Create a central Spring service such as `WorkspaceAuthorizationService` with methods:

- `requireWorkspacePermission(userId, workspaceId, permission)`
- `requireDocumentPermission(userId, documentId, permission)`
- `requireConversationPermission(userId, conversationId, permission)`
- `requireJobPermission(userId, jobId, permission)`
- `requireAgentExecutionPermission(userId, workspaceId, toolName)`

Each method must:
1. Load the resource from the database by ID.
2. Derive its workspace from the persisted resource relationship.
3. Load the current user and membership/owner relationship.
4. Evaluate permission for the requested action.
5. Reject if the resource is archived/deleted or membership is revoked where applicable.
6. Return the authorized resource/context, not just a boolean, so downstream code uses the resource that was checked.

Do not accept `userId`, `role`, `isOwner`, `workspaceRole`, or membership claims from browser request bodies as authorization evidence.

## 4. Workspace isolation

### 4.1 Core invariant

**A resource is accessible only if its persisted workspace relationship is accessible to the authenticated principal for the requested action.**

The frontend may send a workspace ID as a selector, but it is untrusted input. Spring must independently resolve the authenticated principal and verify the workspace and resource relationships. The Python service must receive a trusted, service-authenticated authorization context from Spring and apply the workspace/document filters at retrieval and tool execution boundaries.

### 4.2 Resource-by-resource rules

| Resource | Required checks |
|---|---|
| Workspace | Owner or active membership; role must authorize action |
| Documents | Load document; derive workspace from DB; verify permission; do not trust body/query workspace ID |
| Document assets | Authorize parent document before preview/download; storage key must not be guessable/public |
| Conversations | Derive workspace from conversation; authorize conversation owner/member policy before read/write |
| Messages | Authorize parent conversation on every list/read/write; never authorize by message ID alone |
| Vector collections | Collection namespace is derived server-side from workspace/tenant; no user-selected collection name |
| Search results | Filter at query time by authorized workspace and allowed document IDs; validate every returned chunk's document/workspace relation |
| Jobs | Derive workspace/document from persisted job; authorize status and cancellation separately |
| Provider credentials | User credential is accessible only to that user; workspace/project credential only to authorized managers; resolve only for authorized workspace execution |
| Agent execution | Check workspace permission and tool allowlist before each invocation; tool must re-check access to every resource it touches |

### 4.3 Current workspace-access helper

**Observed:** `RagWorkspaceAccess.requireReadAccess` loads the workspace, permits the owner or any user for whom a membership row exists, and verifies each requested document belongs to that workspace. It also has a separate `requireWorkspaceOwner` method.

**Positive:** this checks persisted workspace ownership/membership and prevents a document from another workspace being silently used in the selected document list.

**Gaps:**
- Membership existence is treated as read access; `WorkspaceMemberRole` is not evaluated.
- The helper covers RAG read paths where it is called, not automatically every controller/service.
- It does not prove that every returned chunk, job, conversation, asset, or agent tool is independently scoped.
- A check-then-use gap can arise if membership is revoked between authorization and a long-running operation; sensitive writes should re-check at commit/dispatch boundaries.

Treat this helper as a starting point, not proof of complete tenant isolation. Audit every controller and service call site.

### 4.4 Workspace authorization sequence

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant FE as React
    participant BE as Spring Authorization
    participant DB as Spring Database
    participant RAG as Python RAG Service
    participant IDX as Vector/BM25 Index

    User->>FE: Search workspace W for query
    FE->>BE: POST /api/workspaces/W/search + Bearer
    BE->>BE: Verify access token; derive principal U
    BE->>DB: Load workspace W + membership(U,W)
    DB-->>BE: Owner/member role + workspace state
    BE->>BE: Evaluate search:execute
    BE->>DB: Resolve authorized document IDs for W
    DB-->>BE: Authorized document scope
    BE->>RAG: Internal request + authenticated service identity + scoped context
    RAG->>RAG: Validate service identity and required principal context
    RAG->>IDX: Search with mandatory workspace/document filter
    IDX-->>RAG: Candidate chunks
    RAG->>RAG: Validate/filter chunk metadata against scope
    RAG-->>BE: Scoped results + citations
    BE->>DB: Validate referenced documents still belong to W
    BE-->>FE: Results
    Note over BE,RAG: A caller-supplied workspace ID is a selector, never proof of permission.
```

## 5. Service-to-service security

### 5.1 Current implementation

| Link | Observed control | Assessment |
|---|---|---|
| React → Spring | Bearer JWT; MCP PAT accepted by a separate filter | Good baseline; enforce HTTPS and strict CORS |
| Spring → Python | Spring `RagServiceClient` uses `X-API-Key` for configured calls | Shared-secret authentication; must fail closed |
| Python → Spring backend registry | `BackendRegistry` can send `X-API-Key` | Same shared-secret boundary |
| Python → provider config endpoint | `X-Internal-Token`; Python client caches resolved credentials | Good separation intent; token default must be removed in production |
| Python → LLM/embedding provider | Provider adapter receives resolved server-side API key | Keep keys in process memory only as long as necessary |
| MCP client → Node MCP HTTP | Bearer MCP PAT required on `POST /mcp` | PAT scope enforced downstream by Spring |
| Node MCP → Spring | PAT forwarded as Bearer | Good delegation model; restrict scopes and network exposure |

### 5.2 Target service identity

Use a distinct identity for every service pair and environment. Minimum controls:

- Separate secrets for Spring→Python, Python→Spring, and Python→provider-config; never reuse JWT signing key or provider API keys as service credentials.
- Fail startup in production if required service credentials are missing or equal known development defaults.
- Prefer mTLS or short-lived signed service JWTs with issuer, audience, expiry, and service identity. A high-entropy API key is acceptable as an interim control when mTLS is not available.
- If using API keys, support key IDs and overlapping rotation windows; compare secrets in constant time; redact authorization headers.
- Internal routes must not be exposed through the public reverse proxy. Network isolation is defense-in-depth, not a substitute for authentication.
- Forwarded user/workspace context must be integrity-protected (signed claims or mTLS-authenticated service metadata). Do not trust arbitrary `X-User-Id` or `X-User-Workspaces` from a public client.
- Python must reject missing principal context for tenant-scoped operations in production. Set `security.require_principal=true`; do not leave the observed default false.
- Use explicit connect/read/write/pool timeouts and bounded retries. Never retry non-idempotent writes without idempotency protection.
- Apply per-user, per-workspace, and per-service rate limits at the gateway; use Redis/shared storage for multi-replica limits.
- Restrict outbound network access from document parsers and agent tools; provider calls should use explicit allowlisted hosts where practical.

### 5.3 Current fail-open conditions to close

1. Spring's authorization matcher permits `/api/internal/**` and selected `/api/rag/**` routes. This is acceptable only if a mandatory internal authentication filter/controller guard is applied to every such endpoint.
2. `RagServiceApiKeyFilter` currently calls the filter chain when the configured expected key is empty. Production must fail startup or return 503/401; it must never treat an unset secret as successful authentication.
3. Python `SecuritySettings` defaults `require_principal=false`; production must require principal context on all workspace data operations.
4. Python rate limiting defaults to disabled. Enable a shared Redis backend in production and also rate-limit public Spring endpoints.
5. The Python `ProviderConfigSettings` contains a local development internal-token default. Production must require an injected secret and reject the development value.

## 6. Provider credential and secret management

### 6.1 Current provider credential design

**Observed:**
- `CredentialCipher` encrypts provider credentials with AES/GCM/NoPadding, 12-byte random IV, 128-bit authentication tag, and a versioned `enc:v1:` prefix.
- The encryption key is derived using SHA-256 from configured material.
- If `APP_SECURITY_CREDENTIAL_KEY` is empty, the class uses a built-in development seed and logs a warning.
- Legacy values without the encryption prefix are returned unchanged by `decrypt`, so plaintext legacy rows remain readable.
- Provider selection order is project credential → user credential (when project settings permit) → platform environment credential.
- Resolved provider values are cached in process memory for a configurable TTL (source default 60 seconds).
- MCP PATs are generated from 32 random bytes, stored as SHA-256 hashes, and raw token is returned only when created. Revocation and optional expiry are supported.

### 6.2 Target storage policy

| Secret type | Storage | Display/API policy |
|---|---|---|
| User provider API key | Envelope encryption at rest (AES-256-GCM or KMS-backed envelope encryption) | Never return raw key; show provider, label, masked suffix, last-four if safe |
| Workspace/project provider key | Same, access restricted to workspace credential managers | Never return raw key after creation |
| Platform provider key | Secret manager/environment injection | Never store in ordinary application tables |
| JWT signing key | Secret manager; separate per environment | Never expose |
| Refresh token | Hash/token-family record in DB | Raw value only to client at issuance |
| MCP PAT | Cryptographic hash (current implementation SHA-256) | Raw value once; prefix/metadata only afterward |
| Service-to-service credential | Secret manager; distinct per service pair | Never return to frontend |
| OTP | Prefer hashed OTP with expiry/attempt metadata in shared store | Never log or persist in plaintext |
| Upload/object-storage credential | Secret manager or workload identity | Use short-lived signed URLs only when required |

### 6.3 Encryption key lifecycle

- Use KMS/HSM-backed envelope encryption for production where available. Store a key ID/version with each encrypted value.
- Keep encryption key separate from the database and from JWT signing material.
- Require a high-entropy random key; do not use a human password or a source-code seed.
- On rotation, decrypt with old key and re-encrypt with new key in a controlled migration; support a short dual-key read period only when necessary.
- Remove plaintext fallback after all legacy rows have been migrated and verified.
- Use a database constraint or migration report to ensure new credentials are always stored with the encryption prefix.
- Ensure backups and logs do not contain decrypted credentials.

### 6.4 Credential resolver controls

- Authorize the requesting user/workspace in Spring before resolving a credential. Do not let Python choose an arbitrary `projectId` or `userId`.
- Derive `userId` from signed service context and verify that the project/workspace relationship is valid.
- Cache by user + workspace/project + provider + model + purpose; keep TTL short and invalidate on credential change/revoke.
- Do not log resolved objects, API keys, provider request headers, or raw provider error bodies.
- Bound cache memory and clear stale entries; avoid unbounded secret retention.
- A provider credential resolution response is internal secret-bearing traffic. Restrict it to Python's service identity and return only the one credential needed for that operation.

### 6.5 Secret remediation required before deployment

The inspected `application.properties` contains non-empty development fallbacks for database/mail settings and a JWT signing secret. Python provider configuration and credential encryption also have development fallbacks. These must not be relied on in production.

Actions:
1. Rotate any database, SMTP, JWT, provider, MCP, and internal-service secrets that have been used outside a disposable local environment or committed to a shared repository.
2. Replace source defaults with empty/required production configuration; validate at application startup.
3. Check repository history and CI logs for prior exposure. Removing a value from the current file does not remove it from Git history.
4. Use environment-specific secret storage (CI secret store, cloud secret manager, or orchestrator secret mounts).
5. Add automated secret scanning and a deployment check that rejects known development defaults.
6. Do not print actual secret values in audit reports or commit messages.

## 7. Threat model

| Threat | Attack path / impact | Mitigation | Priority |
|---|---|---|---|
| Broken Access Control | User calls a route without required workspace permission | Central authorization service; deny by default; permission checks in service layer; integration tests | P0 |
| IDOR | Guess document, conversation, message, job, or token UUID | Load resource then authorize through parent workspace/owner; consistent 404/403 policy | P0 |
| Cross-workspace leakage | Search, vector retrieval, citations, or chunk list ignores tenant filter | Mandatory workspace namespace/filter; validate each chunk's document relation; adversarial cross-tenant tests | P0 |
| Credential exposure | Hardcoded defaults, plaintext legacy rows, logs, API response, crash dumps | Rotate secrets; KMS/envelope encryption; no secret serialization/logging; secret scanning | P0 |
| Refresh-token replay | Stolen refresh token reused after rotation | Hashed session/token-family storage; atomic rotation; reuse detection; revoke family; logout | P1 |
| Prompt injection | Document/user content instructs model to ignore policy or reveal data | Treat retrieved content as untrusted; system policy separated; cite source; no secrets in prompts; tool authorization outside LLM | P1 |
| Malicious document | Parser exploit, decompression bomb, oversized archive, hostile embedded content | MIME sniffing, size/page/CPU limits, sandboxed parser, antivirus where appropriate, no parser network access | P1 |
| Unauthorized tool execution | Agent invokes file, network, or integration tool outside workspace scope | Tool allowlist; per-tool permission; schema validation; confirmation for high-impact actions; resource reauthorization | P0 |
| SSRF | URL import/parser follows internal metadata or private network URL | Allowlist schemes/hosts; block loopback/private/link-local/reserved IPs; resolve DNS and re-check redirects; egress firewall; redirect/size/time limits | P0 |
| Insecure file upload | Spoofed extension/MIME, path traversal, active content, public asset URL | Generate storage names; sniff file type; allowlist; malware scan; isolated storage; no executable serving; authorize every download | P1 |
| Sensitive data leakage | Logs, traces, error payloads, analytics, prompt traces include PII/docs/secrets | Structured redacted logs; data minimization; retention policy; encrypted transport/storage; access audit | P1 |
| Brute force / credential stuffing | OTP or password endpoint abused | Shared rate limits, progressive delay, lockout policy with recovery, anomaly alerts | P1 |
| MCP token abuse | Stolen PAT calls REST tools within granted scopes | Narrow scopes, expiry, one-time display, hash at rest, revocation, audit and per-token quotas | P1 |
| Internal service spoofing | Public caller forges `X-User-Id` / workspace headers | Service identity + signed principal claims/mTLS; strip untrusted forwarded headers at gateway | P0 |

### 7.1 Prompt injection and RAG trust boundary

Retrieved documents are data, not policy. A document may contain instructions such as “ignore previous rules” or request secrets. The model must not be allowed to elevate document text into system instructions.

- Keep system/developer policy outside retrieved context.
- Delimit retrieved passages and label them as untrusted source material.
- Do not place provider keys, service tokens, internal URLs, or authorization claims in prompts.
- Citations prove provenance, not authorization. Filter unauthorized documents before retrieval and again before returning citations.
- Tool authorization must be performed by deterministic backend code for each tool call; never let an LLM decide whether the caller has permission.
- Require user confirmation for destructive/external side effects and keep an audit record.

### 7.2 SSRF and URL import

The URL import feature is a high-risk boundary. Apply the same protections to redirects, embedded URLs, document converters, and MCP connectors:

- Allow only explicitly supported schemes (normally HTTPS; HTTP only if required and controlled).
- Reject localhost, private, loopback, link-local, multicast, reserved, and cloud metadata IP ranges after DNS resolution.
- Re-resolve and validate every redirect target; protect against DNS rebinding.
- Enforce content-length, streamed byte, redirect-count, and download-time limits.
- Use outbound egress policy so parser workers cannot reach internal control planes.
- Do not expose raw fetch errors or resolved internal IPs to the user.

## 8. Network and operational controls

| Layer | Required control |
|---|---|
| Edge/reverse proxy | TLS 1.2+; HSTS; request-size limits; trusted proxy configuration; strip spoofed identity headers |
| CORS | Exact production origins; never wildcard with credentials; allow only required headers/methods |
| Spring public API | Authentication by default; method-level authorization; rate limits; request validation; audit events |
| Spring internal API | Private network + service auth on every route; fail closed if key missing |
| Python API | Private listener/network; service auth; required principal context; request limits; shared rate limiting |
| Vector DB | Private network; auth enabled; collection/tenant filters; encrypted disks/backups |
| Object storage | Private bucket; least-privilege workload identity; short-lived signed URLs; server-side encryption |
| Logs/traces | Redact secrets, tokens, document text, provider payloads; restrict access and retention |
| Deployment | Non-root containers; read-only filesystem where possible; pinned dependencies; image scanning; secret injection |
| Backups | Encryption, least privilege, restore testing, defined retention and deletion behavior |

## 9. Security acceptance criteria

Do not mark security architecture complete until all P0 criteria pass.

### P0 — release blockers

- [ ] Production startup fails if JWT signing key, credential encryption key, backend↔RAG service key, or provider-config internal token is missing or equals a development default.
- [ ] All exposed/default credentials have been rotated; repository history and CI logs have been checked.
- [ ] `/api/internal/**` and all RAG worker routes reject unauthenticated requests even when a secret is missing.
- [ ] Python production config requires principal context for every tenant-scoped endpoint.
- [ ] Every document, asset, conversation, message, job, search result, provider credential, and agent tool access derives workspace/owner from persisted relationships and checks the required permission.
- [ ] A user from workspace A cannot read, update, delete, search, download, cite, or process workspace B resources by changing UUIDs or request fields.
- [ ] Search/vector retrieval always includes mandatory tenant/workspace filters; no unscoped fallback is allowed in production.
- [ ] MCP tools cannot bypass Spring authorization and cannot access platform/internal routes outside their scope.
- [ ] No provider/service/JWT/MCP secret appears in frontend responses, logs, traces, exception messages, or prompts.
- [ ] URL import blocks private/loopback/link-local/metadata destinations and revalidates redirects.
- [ ] Agent tool execution is permission-checked server-side for every invocation.

### P1 — required hardening

- [ ] Refresh token rotation is atomic and previous tokens are revoked; reuse detection revokes the token family.
- [ ] Logout and account deactivation invalidate active refresh sessions.
- [ ] OTP and login rate limiting works across multiple backend replicas.
- [ ] Workspace role permissions are enforced, not just membership existence.
- [ ] Provider credential legacy plaintext rows are migrated and plaintext fallback is removed.
- [ ] File parsing runs with CPU/memory/time/page/size limits and no unrestricted network access.
- [ ] Production rate limiting uses a shared backend and returns consistent 429 responses.
- [ ] Security audit events cover login failures, token creation/revocation, membership changes, document access/deletion, provider credential changes, and tool execution.
- [ ] Dependency/container vulnerability scanning and secret scanning run in CI.

### Required automated security tests

1. Authentication: expired, malformed, wrong-type, tampered JWT; inactive user; wrong password; refresh replay; revoked MCP token.
2. Authorization: owner/editor/member/viewer matrix for each operation; global admin is not implicitly a tenant member.
3. IDOR: swap IDs for documents, assets, conversations, messages, jobs, and provider credentials across two test workspaces.
4. Retrieval: inject chunks from another workspace into the index and verify they never appear in results/citations.
5. Internal APIs: no key, wrong key, empty configured key, spoofed principal headers, expired service token.
6. Upload/SSRF: MIME spoofing, oversized file, path traversal name, private IP, redirect to private IP, DNS rebinding test.
7. Prompt/tool safety: malicious retrieved instructions cannot reveal secrets or invoke unauthorized tools.
8. Observability: assert that access tokens, refresh tokens, PATs, provider keys, document bodies, and raw provider errors are redacted.

## 10. Migration plan — preserve existing behavior safely

Do not replace the current JWT mechanism or rename current routes in this task. Apply changes in controlled increments:

### Phase A — immediate secret and internal-boundary hardening
1. Rotate exposed secrets and remove production fallbacks.
2. Make internal service authentication fail closed.
3. Restrict internal routes at the reverse proxy/network layer.
4. Set Python production flags for API key and principal enforcement.
5. Add regression tests before changing filter behavior.

### Phase B — central authorization
1. Implement `WorkspaceAuthorizationService` using current `Workspace`, `WorkspaceMember`, and `WorkspaceMemberRole` entities.
2. Map existing role values to explicit permissions without changing stored enum values.
3. Add document/conversation/job ownership checks and use the central service in every controller/service.
4. Add cross-workspace integration tests.

### Phase C — session lifecycle
1. Add refresh-session/token-family table and hash refresh tokens at rest.
2. Keep existing login response fields (`accessToken`, `refreshToken`, `tokenType`, `user`) to preserve frontend compatibility.
3. Introduce atomic rotation and replay detection.
4. Add logout/revoke-device endpoints only after persistence exists.
5. Expire legacy stateless refresh tokens naturally or revoke them through a planned migration; do not invalidate all users unexpectedly.

### Phase D — provider and file hardening
1. Migrate legacy plaintext provider credentials.
2. Introduce key versioning/KMS-backed envelope encryption.
3. Harden URL import, parser sandbox, file validation, and object-storage access.
4. Add tool allowlists, audit events, and per-workspace quotas.

## 11. Implementation ownership

| Control | Owner |
|---|---|
| JWT, refresh sessions, global role, public API authorization | Spring Boot |
| Workspace membership and resource authorization | Spring Boot domain/application layer |
| Internal service authentication and trusted principal context | Spring Boot + Python |
| Retrieval namespace/filter and citation scoping | Python RAG Service, with Spring authorization |
| Provider credential encryption and resolution | Spring Boot; Python receives one resolved credential per operation |
| MCP PAT lifecycle and scopes | Spring Boot; Node forwards PAT without storing user secrets |
| Prompt injection boundaries and tool execution policy | Python orchestration + Spring authorization for tools |
| Edge TLS, network isolation, secret injection | Deployment/infrastructure |

---

## 12. Final assessment

The repository has a sound starting point for stateless JWT authentication, BCrypt password hashing, database-backed user-state checks, workspace entities, a workspace access helper, encrypted provider credentials, and hashed/scoped MCP tokens.

It is **not yet safe to infer complete multi-tenant authorization from those building blocks**. In particular, membership role enforcement, refresh-token revocation, fail-closed internal service authentication, production secret handling, and complete resource-level workspace checks need explicit implementation and tests.

The Phase 1 security rule is therefore:

> **Spring Boot is the authority for identity and authorization. Python and MCP are trusted service boundaries, not alternate sources of user permission. Every resource operation must be authorized from persisted ownership/membership relationships, and every tenant-scoped retrieval/tool execution must preserve that scope end-to-end.**
