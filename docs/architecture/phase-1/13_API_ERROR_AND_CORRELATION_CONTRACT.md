# M0.5 — API Error Envelope & Correlation Contract

**Status:** Normative Phase 1 target contract  
**Applies to:** Public Spring API, Spring↔Python worker calls, Python processing pipeline and React API client  
**Contract version:** 1.0.0  
**Important:** This document specifies the target contract. It does not claim the runtime currently implements it.

## 1. Goals and invariants

1. Each HTTP request has one canonical request identifier named `requestId`. A durable Job ID is the business correlation key across asynchronous processing.
2. Every HTTP response emits `X-Request-ID`; every JSON success/error envelope repeats the same value as `requestId`.
3. The public error envelope is stable and safe for clients. Raw exceptions and diagnostics remain in protected logs.
4. HTTP status expresses transport/API outcome; stable `error.code` expresses machine-readable domain outcome.
5. Retryability is explicit and never inferred solely from HTTP status.
6. Internal service authentication and resource authorization failures must not reveal tenant data.
7. A request ID is correlation metadata, not authentication, authorization, idempotency or a trace ID.

## 2. Canonical public error envelope

All non-2xx JSON responses from Spring use this shape:

~~~json
{
  "success": false,
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "The document version has changed. Refresh and try again.",
    "details": {
      "retryable": false,
      "resource": "document"
    }
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

### 2.1 Field rules

| Field | Required | Rule |
|---|---:|---|
| success | yes | Always `false` for an error response |
| error.code | yes | Stable SCREAMING_SNAKE_CASE identifier; never localized |
| error.message | yes | Safe, concise, user-displayable message; no internal diagnostics |
| error.details | yes | Object; may be empty. Only allowlisted structured context |
| error.details.retryable | recommended | Boolean; tells client whether an identical operation may be retried |
| error.details.fieldErrors | optional | Array of {field, code, message}; no rejected raw payload |
| error.details.resource | optional | Safe resource kind, never a hidden tenant identifier |
| requestId | yes | Same UUID as response header `X-Request-ID` |

Do not put stack traces, exception class names, SQL, object keys, bucket names, signed URLs, tokens, file contents, OCR text, provider response bodies or secret configuration in this envelope.

A successful JSON response keeps the existing envelope:

~~~json
{
  "success": true,
  "data": {},
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

Paginated responses put `items`, `page`, `size`, `totalElements`, `totalPages` and `hasNext` inside `data`. A 204 response has no body but MUST still emit `X-Request-ID`. Binary streams are not wrapped in JSON; they still emit the header.

### 2.2 Internal worker error response (explicit no-wrapper rule)

The private Spring worker API uses a deliberately smaller machine-to-machine error object and does **not** wrap it in the public `success/error` envelope:

~~~json
{
  "code": "STALE_LEASE",
  "message": "The Job lease is no longer current.",
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

- The response header `X-Request-ID` MUST match `requestId`.
- The schema is `InternalError` in [internal-worker-api.yaml](../../openapi/phase-1/internal-worker-api.yaml).
- Internal errors never expose stack traces, object keys, signed capabilities, source contents, worker secrets or SQL.
- Worker clients branch on stable `code` and HTTP status; they must not parse free-form `message`.
- This no-wrapper rule applies only to the private worker API. All public Spring JSON errors use §2. 

## 3. Request ID and trace propagation

### 3.1 Inbound behavior

- Header: `X-Request-ID`.
- Canonical format: UUID string.
- If absent, generate a cryptographically random UUID.
- If malformed, oversized or contains invalid characters, replace it; do not echo untrusted content.
- Response header always contains the server-accepted ID.
- The value must be bounded and must not be accepted as proof of identity or authorization.

### 3.2 Service-to-service propagation

Spring forwards the accepted `X-Request-ID` to Python and internal worker calls. Python preserves it in logs and callbacks. If a background Job outlives the original HTTP request, each worker HTTP request has its own requestId and also records stable `jobId`, `attemptCount` and `documentVersionId` as structured correlation fields. `correlationId` is optional and reserved for grouping multiple Jobs in one higher-level operation (for example a batch); it is not a synonym for requestId or traceId.

Do not reuse the upload requestId as the only identifier for all future Job polling/callbacks. Job identity (`jobId`) is the durable business correlation key; `requestId` is per HTTP request.

### 3.3 W3C trace context

- `traceparent` and optional `tracestate` are tracing metadata, not authorization.
- Propagate valid W3C trace context when tracing is enabled.
- Do not fabricate trace IDs from requestId.
- If tracing is not configured, requestId propagation remains mandatory and sufficient for request-level log correlation.
- Never claim distributed tracing is active until instrumentation and collector/backend are deployed.

### 3.4 Logging

Structured logs SHOULD include: `timestamp`, `level`, `service`, `environment`, `requestId`, `traceId` when available, `jobId`, `attemptCount`, `documentId`, `documentVersionId`, `stage`, `errorCode`, `durationMs`. Include `correlationId` only for a multi-Job operation such as a batch.

Do not use requestId, jobId, documentId, userId, filename or workspaceId as metric labels. They create high-cardinality metrics and may leak sensitive relationships.

## 4. Canonical HTTP and error-code mapping

| HTTP | Canonical code | Retryable by default | Client behavior |
|---:|---|---:|---|
| 400 | VALIDATION_ERROR | no | Correct request |
| 401 | UNAUTHENTICATED | no (refresh/sign-in flow is separate) | Refresh once or sign in |
| 403 | FORBIDDEN | no | Do not retry automatically |
| 404 | RESOURCE_NOT_FOUND | no | Treat as unavailable; may conceal cross-Workspace existence |
| 409 | VERSION_CONFLICT | no | Refresh resource and reconcile |
| 409 | IDEMPOTENCY_CONFLICT | no | Do not reuse key with a different payload |
| 409 | INVALID_STATE_TRANSITION | no | Refresh state |
| 409 | STALE_LEASE | no | Worker must stop publishing; do not retry callback with stale lease |
| 413 | FILE_TOO_LARGE | no | Select a file within policy |
| 415 | UNSUPPORTED_MEDIA_TYPE | no | Select supported format |
| 422 | FILE_REJECTED | no | Correct or replace input |
| 422 | NORMALIZED_SCHEMA_INVALID | no | Contract defect; preserve diagnostics |
| 429 | RATE_LIMITED | yes, after Retry-After | Honor Retry-After and bounded backoff |
| 502 | UPSTREAM_INVALID_RESPONSE | conditional | Retry only if operation is idempotent |
| 503 | SERVICE_UNAVAILABLE | conditional | Check Job/idempotency state before resubmitting |
| 504 | UPSTREAM_TIMEOUT | conditional | Treat mutation outcome as ambiguous; query Job first |
| 500 | INTERNAL_ERROR | no by default | Surface requestId for support; no blind retry |

Additional stable codes emitted by the processing worker are catalogued in `14_PARSER_STAGE_AND_ERROR_CATALOG.md`. They are Job failure codes, not automatically HTTP responses.

### 4.1 Upload/storage-specific codes

| HTTP | Canonical code | Compatibility aliases / meaning |
|---:|---|---|
| 404 | RESOURCE_NOT_FOUND | Legacy `DOCUMENT_NOT_FOUND` maps here |
| 409 | DUPLICATE_CONTENT | Accessible same-Workspace duplicate when product policy returns a conflict; never reveal cross-Workspace existence |
| 413 | FILE_TOO_LARGE | Streamed bytes exceed configured limit |
| 415 | UNSUPPORTED_MEDIA_TYPE | Extension/MIME/signature mismatch or unsupported format |
| 422 | FILE_REJECTED | Legacy structural rejection; use a more specific parser code when available |
| 429 | RATE_LIMITED | Legacy `UPLOAD_QUOTA_EXCEEDED` maps here; include Retry-After when temporary |
| 500 | STORAGE_INTEGRITY_ERROR | Storage adapter reports impossible/integrity state; alert and do not blind-retry |
| 503 | STORAGE_UNAVAILABLE | Temporary object-store outage; retry same idempotency key after state lookup |
| 503 | UPLOAD_ACCEPTANCE_UNAVAILABLE | Source may exist but durable Document/Version/Job acceptance is unavailable; query idempotency state before retry |

## 5. Error details and field validation

Field validation example:

~~~json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields are invalid.",
    "details": {
      "retryable": false,
      "fieldErrors": [
        {
          "field": "title",
          "code": "MAX_LENGTH",
          "message": "Title must not exceed 255 characters."
        }
      ]
    }
  },
  "requestId": "a7e0f3b2-7c11-4c9b-8b4c-88c71d80f3b2"
}
~~~

Rules:
- Field names refer to public contract properties, not Java/Python stack or internal field paths.
- Do not echo submitted secrets or full invalid values.
- Validation ordering must be deterministic enough for stable tests.
- Unknown internal exceptions map to `INTERNAL_ERROR`; preserve stack and cause only in protected logs.

## 6. Mapping legacy service errors

| Existing behavior/code | Canonical public/worker mapping |
|---|---|
| Python `AUTH_ERROR` | Internal auth failure; map to HTTP 401/403 at service boundary, never forward raw |
| Python `request_id` | Wire response/header `X-Request-ID` and `requestId`; snake_case remains internal only |
| Raw parser exception | Stable parser error code from P1.11 catalog |
| Spring validation exception | `VALIDATION_ERROR` |
| Missing or concealed resource | `RESOURCE_NOT_FOUND` |
| Current lease mismatch | `STALE_LEASE` / HTTP 409 |
| Unknown exception | `INTERNAL_ERROR` |

Compatibility adapters may accept legacy shapes during migration, but canonical v1 responses MUST use the envelope above. Do not silently change legacy endpoints until their clients and deprecation window are verified.

## 7. React client behavior

- Read `X-Request-ID` on every response and attach it to client-side error telemetry.
- Parse the standard envelope first; use a safe fallback for malformed/legacy responses.
- Show `error.message`; never show raw stack or provider diagnostics.
- Retry only when `retryable=true` and the operation's idempotency semantics allow it.
- Honor `Retry-After` for 429/503.
- On timeout after upload/reprocess/retry, query known idempotency key or Job before creating another mutation.
- Do not treat a new requestId as a new business operation.

## 8. Acceptance checklist

- [ ] Spring creates or validates one UUID requestId and returns it in X-Request-ID.
- [ ] Every JSON success/error response includes matching requestId.
- [ ] 204 and binary responses include X-Request-ID.
- [ ] Spring→Python and Python→Spring propagate requestId without trusting it for auth.
- [ ] Public and internal error schemas are versioned and tested.
- [ ] No raw exception, secret, object key or document content leaks to client/log labels.
- [ ] React parses canonical errors and handles legacy fallback safely.
- [ ] Retry-After and idempotency behavior are contract-tested.
- [ ] Correlation tests cover upload → Job → worker callback → result registration.

**Decision:** Use `X-Request-ID` + JSON `requestId` as the canonical request correlation contract. W3C trace context is additive and does not replace it.
