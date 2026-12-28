# P0.9 — Observability & Error Handling Architecture

> **Status:** Architecture proposal grounded in the current KnowledgeHub source tree  
> **Scope:** Structured logs, distributed tracing, application/RAG/job metrics, error taxonomy, dashboards, alerts and operational controls  
> **Design principle:** Instrument the existing services first. Do not introduce a new monitoring platform until deployment scale and operational requirements justify it.

---

## 1. Executive Summary

KnowledgeHub consists of a React frontend, Spring Boot backend, Python FastAPI RAG Service and external AI providers. The services already have a partial observability foundation, but correlation and coverage are inconsistent across the full request path.

### 1.1 Current-state assessment

| Area | Current implementation evidence | Assessment |
|---|---|---|
| Python structured logging | \`app/core/logging.py\` provides JSON and text formatters, UTC timestamp, level, logger, event and request ID; recursively redacts selected secret keys and token-like patterns | Useful foundation; add service/environment, trace and domain correlation fields |
| Python request correlation | \`RequestContextMiddleware\` validates or generates UUID \`X-Request-ID\`, returns it in response header and stores it in a ContextVar | Request correlation exists inside Python only; it is not distributed tracing |
| Python error handling | \`app/core/errors.py\` defines ApiError and a small ErrorCode enum; validation/HTTP/unexpected exceptions have handlers | Good starting point; expand taxonomy and align contract with Spring |
| Python metrics | \`app/core/metrics.py\` has in-process counters/histograms and request count/latency middleware; \`/api/v1/metrics\` exposes Prometheus text format behind API-key dependency | Useful initial metrics, but memory-only, reset at startup and not aggregated across replicas |
| Python health probes | \`/api/v1/health/liveness\` and \`/api/v1/health/readiness\` exist | Keep liveness and readiness distinct |
| Spring logging | Standard application logging is present; no common cross-service log schema was established in inspected configuration | Normalize fields and ensure request context is available to all request logs |
| Spring metrics/tracing | \`backend/pom.xml\` includes Web, Validation, JPA and Security starters; Actuator/Micrometer/OTel instrumentation was not found in the inspected dependency list | No confirmed Spring metrics/tracing endpoint or distributed trace exporter |
| Frontend error handling | \`frontend/src/api/client.js\` converts failed HTTP responses into Error objects with status and message | No request/trace correlation propagation or centralized telemetry contract was found in this client |
| Docker topology | Compose currently defines PostgreSQL, Spring Boot and RAG Service; no Prometheus/Grafana/collector service is defined | Do not assume a monitoring server is already deployed |
| Cross-service trace | Python accepts \`X-Request-ID\`; no W3C \`traceparent\` propagation or OpenTelemetry setup was identified | Main observability gap |

This is a source inspection, not a production deployment audit. Absence from the inspected files does not prove that an external hosting platform does not collect container logs or metrics.

### 1.2 Target architecture

- **Logs:** JSON to stdout/stderr; platform/container runtime collects and retains them.
- **Correlation:** W3C Trace Context (\`traceparent\`, optional \`tracestate\`) plus a separate application \`request_id\`.
- **Tracing:** OpenTelemetry API/SDK instrumentation at service boundaries; exporter/collector can be enabled when an OTLP destination exists.
- **Metrics:** Keep Python Prometheus exposition and extend it; add Spring Micrometer instrumentation when required. Scrape/aggregate outside the application when the deployment needs it.
- **Errors:** Stable machine-readable error code/category, safe public message, retryability and correlation IDs.
- **Operations:** Health probes, service dashboards, SLO-oriented alerts and runbooks.

---

## 2. Logging Architecture

### 2.1 Structured log schema

All services should emit one JSON object per event. Use UTC RFC 3339 timestamps and lowercase snake_case field names.

| Field | Required | Meaning / rule |
|---|---|---|
| timestamp | Yes | UTC event timestamp, ISO-8601/RFC 3339 |
| level | Yes | TRACE/DEBUG/INFO/WARN/ERROR |
| service_name | Yes | \`frontend\`, \`spring-backend\`, \`rag-service\`, \`mcp-server\` |
| environment | Yes | development, test, staging or production |
| event | Yes | Stable event name, not an interpolated sentence |
| logger | Recommended | Logger/module/class name |
| request_id | When request-scoped | Application request correlation ID |
| trace_id | When tracing enabled | W3C/OpenTelemetry trace ID |
| span_id | When tracing enabled | Current span ID |
| parent_span_id | Optional | Parent span when useful |
| http_method | HTTP events | HTTP method |
| http_route | HTTP events | Route template, never raw URL with identifiers/query |
| http_status_code | HTTP events | Final response status |
| duration_ms | Timed events | Elapsed time |
| workspace_id | When needed | Internal operational correlation only; never use as a metric label |
| user_id | Usually omit | If essential, use internal opaque ID or keyed pseudonym; never email/name |
| document_id | When needed | Resource correlation |
| job_id | Job events | Durable job correlation |
| agent_execution_id | Agent events | Agent run correlation |
| provider_name | Provider events | Provider identifier, not credentials |
| model_name | Provider events | Model identifier, subject to cardinality controls |
| error_code | Error events | Stable normalized code |
| error_category | Error events | validation, authorization, business, provider, infrastructure, internal |
| retryable | Error events | Boolean decision |
| attempt | Job/provider retry events | Attempt number |
| exception_type | Internal errors | Exception class only by default |
| stack_trace | Sampled internal errors only | Restricted access; never return to clients |

Use event names such as \`http_request_completed\`, \`rag_retrieval_completed\`, \`provider_request_failed\`, \`job_attempt_started\`, \`job_completed\` and \`authorization_denied\`.

### 2.2 Example log record

~~~json
{
  "timestamp": "2026-12-29T10:15:30.123Z",
  "level": "INFO",
  "service_name": "rag-service",
  "environment": "production",
  "event": "rag_retrieval_completed",
  "request_id": "8d0d7b20-9f18-4d64-89a9-4e6c7f4a2a10",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "span_id": "00f067aa0ba902b7",
  "workspace_id": "workspace-opaque-id",
  "document_id": "document-opaque-id",
  "duration_ms": 184.6,
  "retrieval_mode": "hybrid",
  "result_count": 8
}
~~~

Values above are illustrative. Do not copy identifiers from a real user session into examples.

### 2.3 Correlation ID rules

- Generate a cryptographically random UUID when no valid request ID is supplied.
- Validate incoming \`X-Request-ID\` length and character set; do not accept arbitrary log-injection strings.
- Return \`X-Request-ID\` on every API response, including errors.
- Spring should create/validate the request ID at the public API boundary and forward it to Python and other internal services.
- Python should preserve a valid upstream request ID rather than replacing it with a new one.
- A client-supplied request ID is for correlation only; it is not an identity, permission or trust assertion.
- A retry of the same HTTP request may keep the request ID, while each attempt gets a distinct span ID.
- A durable background job must persist its submission request ID and trace context separately from the worker's own execution ID.

### 2.4 Secret and sensitive-data policy

Never log:

- API keys, provider tokens, JWT access/refresh tokens, MCP PATs, passwords, encryption keys or authorization headers.
- Raw request/response bodies by default.
- Uploaded documents, extracted text, prompts containing user content, embeddings or full agent transcripts.
- Email addresses, names or other direct identifiers unless a documented operational/legal need exists.
- Full filesystem paths, private object-storage URLs or signed URLs.

Implementation requirements:

1. Use allowlisted structured fields rather than serializing arbitrary request objects.
2. Redact sensitive keys recursively and redact common token formats as a secondary safeguard.
3. Do not rely on regex redaction as the only control; secrets can appear in unknown formats.
4. Log exception class and normalized error code; keep stack traces in restricted internal logs with sampling.
5. Apply retention, access control and encryption to log storage.
6. Add tests that inject fake secrets into headers, payloads and exceptions and assert they do not appear in output.

### 2.5 Service-specific guidance

- **React:** Send request ID and trace context where browser tracing is enabled; capture sanitized client errors and route context, not local storage/session contents.
- **Spring Boot:** Use a servlet filter/interceptor to bind request ID and trace/span IDs to MDC; clear MDC in finally blocks, including async dispatch.
- **Python:** Extend existing ContextVar-based request context and JSON formatter; ensure context is propagated into worker tasks and background threads.
- **MCP server:** Log tool name, transport, duration, outcome and correlation IDs. Never log PATs, Authorization headers, raw tool arguments or imported vault/document contents.

---

## 3. Distributed Tracing Architecture

### 3.1 End-to-end flow

~~~mermaid
flowchart LR
    Browser[React Browser]
    Gateway[Spring Boot API]
    Rag[Python RAG Service]
    Retriever[Retrieval / Reranker]
    Provider[External LLM / Embedding Provider]

    Browser -->|traceparent + X-Request-ID| Gateway
    Gateway -->|traceparent + X-Request-ID| Rag
    Rag --> Retriever
    Retriever -->|client span| Provider

    subgraph Trace[One distributed trace]
      S1[HTTP client span: Browser]
      S2[HTTP server span: Spring]
      S3[HTTP client span: Spring to RAG]
      S4[HTTP server span: RAG]
      S5[retrieval / embedding / rerank spans]
      S6[provider client span]
    end
~~~

The diagram is conceptual: browser and provider spans are emitted only when the relevant instrumentation is enabled. External providers do not have to participate in trace propagation for KnowledgeHub to measure the outbound call.

### 3.2 Trace context propagation

Use the W3C Trace Context standard:

- \`traceparent\`: carries trace ID, parent span ID and trace flags.
- \`tracestate\`: optional vendor-specific trace state.
- \`baggage\`: do not use for secrets, user data or unrestricted workspace metadata.

Rules:

1. Browser instrumentation creates or continues a trace for a user interaction.
2. Spring extracts incoming context and creates a server span.
3. Spring HTTP client injects context into the Python request.
4. FastAPI extracts context and creates a server span.
5. Python HTTP clients inject context into provider/backend calls where appropriate.
6. Provider calls create client spans with provider/model attributes, duration, status and token usage if available.
7. Propagate \`X-Request-ID\` separately for human-friendly log correlation. Do not treat it as a substitute for \`traceparent\`.
8. If incoming trace context is malformed, start a new trace; never fail a business request solely because trace headers are invalid.
9. Do not forward internal baggage or trusted identity headers to arbitrary third-party providers.

### 3.3 Instrumentation boundaries

| Boundary | Span | Useful attributes |
|---|---|---|
| Browser → Spring | HTTP client/server | route template, method, status, duration |
| Spring → Python | HTTP client/server | operation, service target, status, duration |
| RAG orchestration | Internal span | workflow name, retrieval mode, stage |
| Query rewriting | Internal/provider span | provider, model, duration, outcome |
| Dense retrieval | Internal span | vector backend, top_k, result count |
| Sparse retrieval | Internal span | BM25 mode, result count |
| Hybrid fusion | Internal span | fusion strategy, candidate count |
| Reranking | Internal/provider span | reranker, candidate count, duration |
| LLM generation | Provider client span | provider, model, input/output token counts, finish outcome |
| Job execution | Worker span | job type, attempt, stage, outcome |
| MCP tool call | Internal/client span | tool name, transport, outcome, duration |

Do not attach prompt text, document contents, full URLs with secrets, raw tool arguments or credential values as span attributes.

### 3.4 Asynchronous job traces

A job may run minutes after its submission request. Do not keep the HTTP request span open for the entire job.

At submission:

- Persist \`traceparent\`, optional \`tracestate\`, \`request_id\` and correlation ID in restricted job metadata.
- Do not persist baggage by default.
- Return HTTP 202 after durable job acceptance.

At execution:

- Start a new worker trace.
- Link the worker trace to the submission span/context (or create a span link) rather than pretending the worker execution is a synchronous child that remained open.
- Include \`job_id\`, \`job_type\`, \`attempt\` and \`stage\` in internal spans/logs.
- Each retry starts a new execution span/trace linked to the original submission and prior attempt where supported.

### 3.5 Sampling

- Development/test: high or 100% sampling for debugging.
- Production: parent-based head sampling with a conservative configurable rate.
- Always retain error traces and slow traces where the tracing backend supports tail sampling; otherwise use a higher sample rate for critical routes.
- Never sample based on raw user/document content.
- Keep metrics as the source for aggregate rates; sampled traces are diagnostic, not exact counters.

---

## 4. Metrics Architecture

### 4.1 Naming and label conventions

Use Prometheus-compatible names:

- Counters end in \`_total\`.
- Durations use \`_seconds\` histograms.
- Current values use gauges.
- Labels must be bounded and low-cardinality.

Allowed labels typically include \`service\`, \`route\` (route template), \`method\`, \`status_class\`, \`job_type\`, \`provider\`, \`model_family\`, \`error_category\` and \`outcome\`.

Never use \`user_id\`, \`workspace_id\`, \`document_id\`, \`job_id\`, request ID, trace ID, filename, raw exception message or full URL as metric labels.

### 4.2 Application metrics

| Metric | Type | Labels | Purpose |
|---|---|---|---|
| http_server_requests_total | Counter | service, method, route, status | Request count |
| http_server_request_duration_seconds | Histogram | service, method, route | Latency percentiles |
| http_server_active_requests | Gauge | service | In-flight requests |
| http_server_errors_total | Counter | service, route, error_category | Error rate |
| http_client_requests_total | Counter | caller, target, status | Internal dependency calls |
| http_client_request_duration_seconds | Histogram | caller, target | Dependency latency |
| process_cpu_seconds_total | Counter | service, instance | Process CPU time |
| process_resident_memory_bytes | Gauge | service, instance | Process memory |
| runtime_gc_pause_seconds | Histogram | service, runtime | GC pauses where available |

Report throughput as the rate of request counters over time rather than maintaining a separate mutable throughput gauge.

### 4.3 RAG metrics

| Metric | Type | Labels | Notes |
|---|---|---|---|
| rag_retrieval_duration_seconds | Histogram | retrieval_mode, outcome | End-to-end retrieval |
| rag_embedding_duration_seconds | Histogram | provider, model_family, outcome | Batch and query embedding |
| rag_reranking_duration_seconds | Histogram | provider, model_family, outcome | Reranking stage |
| rag_llm_request_duration_seconds | Histogram | provider, model_family, outcome | Generation latency |
| rag_llm_requests_total | Counter | provider, model_family, outcome | Provider call count |
| rag_llm_tokens_total | Counter | provider, model_family, direction | Input/output token usage |
| rag_retrieval_results | Histogram | retrieval_mode | Number of retrieved candidates |
| rag_retrieval_empty_total | Counter | retrieval_mode | Empty retrieval outcomes |
| rag_provider_retries_total | Counter | provider, error_category | Provider retry count |
| rag_provider_fallback_total | Counter | primary_provider, fallback_provider | Fallback usage |

Token usage should use provider-reported usage when available. If usage is estimated, expose a separate estimated metric or mark it in the event; do not present estimates as exact provider billing data.

### 4.4 Job metrics

| Metric | Type | Labels | Purpose |
|---|---|---|---|
| jobs_submitted_total | Counter | job_type | Accepted jobs |
| jobs_active | Gauge | job_type, status | Current queue/running population |
| jobs_queue_wait_seconds | Histogram | job_type | Submission-to-start delay |
| jobs_execution_duration_seconds | Histogram | job_type, outcome | Worker execution duration |
| jobs_completed_total | Counter | job_type, outcome | Completed/failed/cancelled totals |
| jobs_retries_total | Counter | job_type, error_category | Retry activity |
| jobs_lease_expired_total | Counter | job_type | Lost worker leases |
| jobs_oldest_queued_age_seconds | Gauge | job_type | Queue freshness |
| jobs_payload_missing_total | Counter | job_type | Missing input artifacts |

Derive queue length from durable job state, not a process-local counter. The database remains the source of truth.

### 4.5 Infrastructure metrics

| Area | Metrics | Collection |
|---|---|---|
| CPU / memory | CPU utilization, RSS/heap, GC | Runtime/container metrics |
| PostgreSQL | Active/idle connections, pool wait, query latency, locks, DB size | PostgreSQL exporter or platform database metrics |
| Storage | Used bytes, free bytes, upload count, object read/write failures | Storage provider metrics |
| Vector store | Request latency, failures, collection size, index status | Backend-native metrics |
| Worker | Active workers, heartbeat age, task concurrency | Application metrics |
| Network | Internal request latency, timeout and connection errors | HTTP client instrumentation |

Infrastructure metrics should come from the platform/runtime or a compatible exporter, not be approximated from application request counters.

### 4.6 Existing metrics gap

Python currently implements an in-memory Prometheus registry and exposes \`/api/v1/metrics\` behind API-key authentication. Its counters/histograms are reset in the FastAPI lifespan at startup. Consequences:

- Restart loses accumulated metric history.
- Each replica reports only its own in-memory observations.
- A scraper must discover and scrape each replica.
- The existing middleware covers HTTP request count and latency, not all RAG/job/provider stage metrics.

Keep the current endpoint as the first instrumentation surface, but add stage-specific metrics and a scrape-safe deployment configuration. Spring currently has no confirmed Micrometer/Actuator dependency in the inspected \`pom.xml\`; add it when Spring metrics are required rather than building a custom metrics framework.

---

## 5. Error Taxonomy and API Contract

### 5.1 Error categories

| Category | Examples | Retryable by default | Typical HTTP status |
|---|---|---:|---:|
| VALIDATION | Missing field, invalid type, unsupported file, malformed payload | No | 400 / 422 |
| AUTHENTICATION | Missing/expired/invalid access token or service credential | No | 401 |
| AUTHORIZATION | Workspace access denied, role insufficient | No | 403 |
| NOT_FOUND | Resource/job/document does not exist or is not visible | No | 404 |
| CONFLICT | Duplicate operation, stale version, invalid state transition | Depends on code | 409 |
| RATE_LIMIT | User/provider quota or request throttling | Yes, after delay if policy allows | 429 |
| BUSINESS_RULE | Resource not in a valid state, quota/policy restriction | Usually no | 400 / 409 |
| PROVIDER | Provider timeout, 5xx, invalid model response, provider quota | Depends on subtype | 502 / 503 / 504 |
| INFRASTRUCTURE | Database/storage/vector backend unavailable | Often yes, bounded | 503 / 500 |
| INTERNAL | Unexpected application defect | No automatic client retry | 500 |
| CANCELLED | User/system requested cancellation | No | Job terminal state; HTTP 200/202 for accepted cancellation |

HTTP status alone is not sufficient to decide retryability. Clients and workers must use the stable error code and retry metadata.

### 5.2 Stable error code catalogue

Use namespaced, stable codes. Do not expose provider-specific raw error messages as public codes.

| Code | Category | HTTP | Retryable | User-facing message |
|---|---|---:|---:|---|
| VALIDATION_ERROR | VALIDATION | 400/422 | No | The request contains invalid data. |
| AUTHENTICATION_REQUIRED | AUTHENTICATION | 401 | No | Please sign in to continue. |
| TOKEN_EXPIRED | AUTHENTICATION | 401 | No | Your session has expired. |
| PERMISSION_DENIED | AUTHORIZATION | 403 | No | You do not have permission to perform this action. |
| RESOURCE_NOT_FOUND | NOT_FOUND | 404 | No | The requested resource could not be found. |
| RESOURCE_CONFLICT | CONFLICT | 409 | Depends | The resource has changed or the operation conflicts with its current state. |
| RATE_LIMITED | RATE_LIMIT | 429 | Yes, delayed | Too many requests. Please try again later. |
| PROVIDER_TIMEOUT | PROVIDER | 504 | Yes, bounded | The AI provider took too long to respond. |
| PROVIDER_UNAVAILABLE | PROVIDER | 503 | Yes, bounded | The AI provider is temporarily unavailable. |
| PROVIDER_QUOTA_EXCEEDED | PROVIDER | 429/503 | Depends | The selected AI provider is temporarily unavailable for this request. |
| PROVIDER_INVALID_RESPONSE | PROVIDER | 502 | Usually no | The AI provider returned an invalid response. |
| STORAGE_UNAVAILABLE | INFRASTRUCTURE | 503 | Yes, bounded | File storage is temporarily unavailable. |
| DATABASE_UNAVAILABLE | INFRASTRUCTURE | 503 | Yes, bounded | The service is temporarily unavailable. |
| VECTOR_STORE_UNAVAILABLE | INFRASTRUCTURE | 503 | Yes, bounded | Search is temporarily unavailable. |
| JOB_NOT_RETRYABLE | BUSINESS_RULE | 409 | No | This task cannot be retried automatically. |
| JOB_CANCELLED | BUSINESS_RULE | 409 | No | This task was cancelled. |
| INTERNAL_ERROR | INTERNAL | 500 | No | An unexpected error occurred. Please try again later. |

The catalogue is a proposal. Preserve existing codes as compatibility aliases until frontend, Spring and Python clients are migrated.

### 5.3 Standard error response

Use one envelope across Spring and Python. The current Python error response is \`success=false\` with nested \`error.code/message/details/request_id\`; frontend currently accepts several message shapes. Normalize the contract without breaking existing clients.

~~~json
{
  "success": false,
  "error": {
    "code": "PROVIDER_TIMEOUT",
    "category": "PROVIDER",
    "message": "The AI provider took too long to respond.",
    "retryable": true,
    "retry_after_seconds": 3,
    "details": {},
    "request_id": "8d0d7b20-9f18-4d64-89a9-4e6c7f4a2a10",
    "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736"
  }
}
~~~

Rules:

- \`message\` is safe for the end user.
- \`details\` contains only allowlisted, non-sensitive validation/context information.
- \`retry_after_seconds\` is optional and only present when the server can recommend a delay.
- \`request_id\` and \`trace_id\` are correlation values, not credentials.
- Internal exception, stack trace, SQL, provider response body and raw prompt are never returned.
- For streaming endpoints, define an in-band structured error event if headers have already been committed; do not attempt to replace a partially streamed response with a new HTTP status.

### 5.4 Internal exception model

Internally, represent failures with:

- \`code\`: stable error code.
- \`category\`: normalized category.
- \`http_status\`: public boundary status where applicable.
- \`retryable\`: explicit policy decision.
- \`retry_after\`: optional provider/server hint.
- \`user_message\`: safe display text.
- \`internal_cause\`: original exception, retained only in restricted logs/traces.
- \`correlation_id\`: request/job/trace context.

Map library/provider exceptions at the adapter boundary. Do not let arbitrary SDK exception classes leak through domain/application layers.

### 5.5 Retry ownership

- Frontend: retry only safe/idempotent reads or explicitly idempotent requests; do not blindly retry writes.
- Spring → Python: bounded retries for connection setup/transient failures; avoid retrying non-idempotent commands without an idempotency key.
- Provider adapter: small bounded retries for transient 429/5xx/timeouts, respecting Retry-After.
- Durable job: owns job-level retries and backoff. Do not multiply retries independently at every layer.
- Authorization, validation, unsupported capability and permanent input failures are not retryable.

---

## 6. Monitoring Strategy

### 6.1 Dashboards

Start with a small number of operational dashboards rather than one dashboard per service.

#### Dashboard A — Platform Overview

- Request rate by service and route group.
- 4xx/5xx rate.
- p50/p95/p99 request latency.
- Active requests and process CPU/memory.
- Dependency error rate and latency.
- Current readiness status.

#### Dashboard B — RAG Quality and Performance

- Retrieval latency and empty-result rate.
- Dense/sparse candidate counts.
- Embedding and reranking latency.
- LLM latency by provider/model family.
- Input/output token usage and provider error rate.
- Fallback rate and timeout rate.

Do not treat retrieval latency as a direct measure of answer quality. Quality evaluation remains a separate offline/online evaluation concern.

#### Dashboard C — Job Operations

- Queue depth and oldest queued age.
- Queue wait and execution duration.
- Active workers and concurrency.
- Completed/failed/cancelled totals.
- Retry and lease-expiry rates.
- Jobs by type and stage.

#### Dashboard D — Infrastructure

- PostgreSQL connections, query latency, locks and storage.
- Container CPU/memory/restarts.
- Object storage usage and failures.
- Vector store latency, availability and collection size.

### 6.2 Health endpoints

Keep liveness and readiness semantically separate:

- **Liveness:** process/event loop is alive; should not fail solely because a downstream provider is unavailable.
- **Readiness:** instance can accept its intended traffic; verify required local initialization and critical dependencies.
- **Dependency health:** report database, vector store and provider status separately where possible.

Do not make an optional LLM provider outage fail the entire RAG Service readiness if the service can still serve other routes or fallback providers. Readiness dependencies should be defined per service role.

The current Python readiness probe checks application readiness and backend catalog reachability. Keep this behavior explicit and avoid expensive full-index scans in health probes.

### 6.3 SLO candidates

Set initial objectives only after measuring a representative baseline. Candidate service-level indicators:

| SLI | Measurement |
|---|---|
| API availability | Successful eligible requests / total eligible requests |
| API latency | p95 and p99 by route class |
| RAG latency | Time to first token and total generation latency |
| Retrieval latency | Retrieval stage duration |
| Ingest completion | Accepted-to-terminal job duration |
| Job freshness | Oldest queued job age |
| Provider reliability | Successful provider calls / eligible provider calls |

Do not define one global latency SLO for every endpoint. Upload, chat streaming, metadata reads and batch jobs have different performance characteristics.

---

## 7. Alerting Rules

Thresholds below are initial examples for staging and should be tuned from measured production baselines. Use multi-window burn-rate alerts for mature SLOs where available.

| Priority | Alert | Initial condition | Response |
|---|---|---|---|
| P0 | Public API unavailable | Health/readiness fails across all instances or sustained 5xx outage | Check deployment, database and service dependencies; restore traffic |
| P0 | Data/security exposure | Confirmed secret or sensitive user content appears in logs/traces | Restrict log access, contain exposure, rotate affected credentials and investigate |
| P1 | API error spike | 5xx rate exceeds 5% for 5 minutes with meaningful traffic | Inspect trace exemplars and dependency health |
| P1 | Database unavailable | Connection failures or pool exhaustion sustained for 2 minutes | Check PostgreSQL health, connection pool and query/lock pressure |
| P1 | RAG provider outage | Provider failures exceed 20% for 5 minutes or all configured providers unavailable | Check provider status/quota, fallback and circuit-breaker state |
| P1 | Ingest backlog | Oldest queued job exceeds 10 minutes or queue grows continuously for 10 minutes | Check worker availability, storage, provider and database |
| P1 | Worker lease expiry spike | Lease expirations exceed baseline or repeated expiry for same job type | Inspect worker crashes, long operations and heartbeat |
| P2 | Latency degradation | API/RAG p95 exceeds agreed SLO for 10 minutes | Inspect slow spans, model choice, retrieval and database |
| P2 | Retry storm | Retry rate exceeds 2x baseline for 10 minutes | Check transient dependency, backoff and concurrency caps |
| P2 | Resource pressure | CPU > 85% or memory > 85% for 10 minutes | Inspect workload, memory growth and scale limits |
| P2 | Storage capacity | Free storage below 15% or growth forecast crosses retention window | Apply retention/cleanup or expand capacity |
| P3 | Observability pipeline degraded | Metrics/log export failures while service remains healthy | Repair telemetry pipeline; application traffic may continue |

Alert design rules:

- Alert on user impact or a meaningful leading indicator, not every isolated exception.
- Group alerts by service/dependency and suppress duplicates during an active incident.
- Include dashboard, runbook and owner links.
- Do not include tokens, raw payloads or sensitive identifiers in alert notifications.
- Define maintenance windows and recovery notifications.

---

## 8. Security and Privacy Considerations

1. Treat logs, traces and metrics as sensitive operational data.
2. Never store credentials in logs, metric labels, trace attributes, error details or baggage.
3. Do not record request/response bodies by default.
4. Restrict workspace/user identifiers to internal logs where operationally necessary; prefer opaque or pseudonymous IDs.
5. Do not expose metrics endpoints publicly. Keep scrape access internal or protected by the platform.
6. Trace context is untrusted input and must never be used for authorization.
7. Sanitize untrusted strings before logging to prevent newline/control-character injection.
8. Use TLS for telemetry export and encrypt telemetry storage.
9. Apply role-based access and retention limits to logs, traces and dashboards.
10. Keep high-cardinality identifiers out of metric labels.
11. Avoid capturing third-party provider response bodies; they may contain user content or secrets.
12. Ensure deletion/retention workflows account for stored document content in logs/traces; ideally, content should never have been logged.
13. Sample debug/stack traces carefully and keep them in restricted sinks.
14. Audit access to production logs and trace search.

---

## 9. Implementation Roadmap

### Phase A — Normalize current behavior

1. Define shared structured log schema and event naming.
2. Preserve \`X-Request-ID\` across React → Spring → Python.
3. Add request ID to Spring response headers and error envelope.
4. Extend Python JSON logs with service/environment and correlation fields.
5. Align Spring/Python public error response contract with compatibility aliases.
6. Add tests for secret redaction and error sanitization.

### Phase B — Metrics coverage

1. Extend Python metrics for retrieval, embedding, reranking, LLM and jobs.
2. Ensure route labels use route templates and bounded values.
3. Add Spring Micrometer instrumentation/Actuator only when deployment needs Spring scrape metrics.
4. Add PostgreSQL/container/storage metrics through existing hosting/platform capabilities first.
5. Protect metrics endpoints and verify each replica can be scraped.

### Phase C — Distributed tracing

1. Add OpenTelemetry instrumentation to Spring inbound/outbound HTTP.
2. Add OpenTelemetry instrumentation to FastAPI and Python HTTP clients.
3. Propagate W3C trace context through service-to-service calls.
4. Instrument provider adapters and RAG stages.
5. Persist submission trace context for jobs and create linked worker traces.
6. Configure an OTLP exporter only when a collector/backend endpoint is available.

### Phase D — Dashboards and alerts

1. Define service SLIs and establish baseline.
2. Create overview, RAG, job and infrastructure dashboards in the selected hosting/monitoring platform.
3. Add P0/P1 alerts first, then tune P2/P3.
4. Add incident runbooks and ownership.
5. Review noise, cardinality and telemetry cost monthly.

---

## 10. Trade-offs and Decisions

| Decision | Benefit | Cost / limitation | Decision |
|---|---|---|---|
| JSON logs to stdout | Works with containers and most hosting platforms | Requires platform log collection/retention | Adopt |
| Separate request ID and trace ID | Human-friendly request correlation plus standard distributed tracing | Two identifiers to propagate | Adopt |
| W3C Trace Context | Vendor-neutral propagation | Requires instrumentation across clients/services | Adopt |
| OpenTelemetry | Common instrumentation API and export format | Additional libraries/configuration | Adopt incrementally |
| Existing Python Prometheus registry | No new service required for initial metrics | In-memory and per-replica only | Keep and extend short term |
| Micrometer for Spring | Standard Spring/JVM metrics | Add dependency and endpoint security | Add when Spring metrics are required |
| Prometheus/Grafana deployment | Flexible metrics and dashboards | Operational footprint | Defer until platform metrics are insufficient |
| OTEL Collector | Central filtering/export/retry | Additional component | Optional when multiple exporters/services justify it |
| Log full request bodies | Potentially easier debugging | High privacy/security risk | Prohibit by default |
| High-cardinality metric labels | Fine-grained filtering | Memory/storage explosion | Prohibit |
| Tail sampling | Retains slow/error traces | Requires collector/backend support | Enable when available |

**No immediate requirement** to add Elasticsearch, Loki, Prometheus, Grafana, Jaeger or a hosted APM product to the application Compose stack. First make instrumentation vendor-neutral and use the logging/metrics facilities already supplied by the deployment platform.

---

## 11. Operational Acceptance Criteria

### Logging

- [ ] Every service emits structured logs with timestamp, level, service name, environment and event.
- [ ] Request-scoped logs contain request ID; traced logs contain trace/span IDs.
- [ ] Spring forwards request ID to Python and returns it on success and error responses.
- [ ] Workspace/document/job/agent IDs are included only when necessary and never as metric labels.
- [ ] Secret-redaction tests cover authorization headers, API keys, passwords, tokens and nested payload fields.
- [ ] Raw documents, prompts, provider bodies and full agent transcripts are not logged by default.
- [ ] Logs are accessible through the deployment platform with documented retention and access control.

### Tracing

- [ ] A trace can be followed across React (when browser tracing is enabled), Spring and Python.
- [ ] W3C \`traceparent\` is propagated on internal HTTP calls.
- [ ] Provider calls have spans with provider/model, duration and outcome but no credentials or prompt content.
- [ ] Background job execution creates a separate trace linked to submission context.
- [ ] Invalid trace headers do not break business requests.
- [ ] Sampling policy and trace retention are documented.

### Metrics and monitoring

- [ ] Application request count, error rate and latency are measurable by service and route template.
- [ ] RAG retrieval, embedding, reranking and LLM latency metrics are available.
- [ ] Token usage distinguishes provider-reported and estimated values.
- [ ] Job queue age, duration, failures, retries and active count are measurable.
- [ ] Infrastructure metrics are collected from runtime/database/storage sources.
- [ ] Metric labels are bounded and exclude user/workspace/document/job/request/trace IDs.
- [ ] Metrics endpoints are not publicly exposed.
- [ ] Dashboards show platform health, RAG performance, job operations and infrastructure.

### Error handling

- [ ] Spring and Python return a compatible error envelope.
- [ ] Every public error has a stable code, category, safe message and correlation ID.
- [ ] Retryability is explicit and not inferred from HTTP status alone.
- [ ] Internal exception/stack trace/provider body never appears in public responses.
- [ ] Retry policy has one clear owner at each layer and avoids retry multiplication.
- [ ] Streaming endpoints define a structured in-band error event after response headers are committed.

### Alerting and operations

- [ ] P0/P1 alerts exist for outage, sensitive-data exposure, database outage, provider outage and ingest backlog.
- [ ] Alerts link to a dashboard and runbook.
- [ ] Thresholds are tuned using observed baseline and traffic volume.
- [ ] Incident response includes credential rotation and log/trace access review where exposure is suspected.

---

## 12. Final Architecture Decision

Adopt **structured JSON logs + request correlation + W3C Trace Context/OpenTelemetry + Prometheus-compatible metrics + a shared error taxonomy**.

Implement in this order:

1. Normalize request IDs and error envelopes across Spring and Python.
2. Harden structured logging and secret redaction.
3. Extend the existing Python metrics for RAG and jobs; add Spring Micrometer when needed.
4. Add OpenTelemetry tracing across Spring, Python and provider clients.
5. Use the deployment platform's current log/metric facilities before operating new monitoring infrastructure.
6. Add dashboards, alert rules and runbooks based on measured service baselines.

**P0.9 outcome:** every user request, RAG execution and background job can be correlated and diagnosed without exposing secrets or introducing an unnecessary observability platform.
