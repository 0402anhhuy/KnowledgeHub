package com.knowledgehub.rag;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.dto.response.WorkbenchSkillResponse;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.http.client.MultipartBodyBuilder;
import org.springframework.stereotype.Service;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RagServiceClient {
    private static final ParameterizedTypeReference<Map<String, Object>> MAP_TYPE =
            new ParameterizedTypeReference<>() {};

    private final RestClient client;
    private final HttpClient streamClient;
    private final String baseUrl;
    private final String apiKey;
    private final int maxRetries;

    public RagServiceClient(
            @Value("${rag.service.base-url:http://localhost:8000}") String baseUrl,
            @Value("${rag.service.api-key:}") String apiKey,
            @Value("${rag.service.connect-timeout:PT2S}") Duration connectTimeout,
            @Value("${rag.service.read-timeout:PT5M}") Duration readTimeout,
            @Value("${rag.service.max-retries:2}") int maxRetries) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout((int) connectTimeout.toMillis());
        requestFactory.setReadTimeout((int) readTimeout.toMillis());
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.apiKey = apiKey;
        this.client = RestClient.builder()
                .baseUrl(this.baseUrl)
                .requestFactory(requestFactory)
                .defaultHeader("X-API-Key", apiKey)
                .build();
        this.streamClient = HttpClient.newBuilder()
                .connectTimeout(connectTimeout)
                .build();
        this.maxRetries = Math.max(0, Math.min(maxRetries, 3));
    }

    /** Trạng thái ingest + progress (0..1) của một document từ rag-service v2. */
    public Map<String, Object> documentStatus(String documentId, RagCallContext context) {
        Map<String, Object> response = execute(() -> requireBody(client.get()
                .uri("/api/v2/documents/{documentId}/status", documentId)
                .headers(principalHeaders(context))
                .retrieve()
                .body(MAP_TYPE)));
        Object raw = response.get("data");
        if (raw instanceof Map<?, ?> data) {
            Map<String, Object> result = new HashMap<>();
            data.forEach((key, value) -> result.put(String.valueOf(key), value));
            return result;
        }
        return Map.of();
    }

    public Map<String, Object> health() {
        return execute(() -> requireBody(client.get()
                .uri("/api/v1/health/readiness")
                .retrieve()
                .body(MAP_TYPE)));
    }

    /**
     * Skill packages scanned from the real {@code skills/} folder by rag-service.
     */
    public List<WorkbenchSkillResponse> listSkills() {
        Map<String, Object> response = execute(() -> requireBody(client.get()
                .uri("/api/v1/skills")
                .retrieve()
                .body(MAP_TYPE)));
        Object raw = response.get("data");
        if (!(raw instanceof List<?> items)) {
            return List.of();
        }
        ObjectMapper mapper = new ObjectMapper();
        return items.stream()
                .filter(Map.class::isInstance)
                .map(item -> mapper.convertValue(item, WorkbenchSkillResponse.class))
                .toList();
    }

    /**
     * Proxy a real agent SSE run. Lines are forwarded as they arrive so Spring's
     * response stays open while rag-service reads skills and streams the model.
     */
    public void streamAgent(String jsonBody, RagCallContext context, Consumer<String> onLine) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(
                        URI.create(baseUrl + "/api/v1/agent/stream"))
                .version(HttpClient.Version.HTTP_1_1)
                .timeout(Duration.ofMinutes(10))
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8));
        if (apiKey != null && !apiKey.isBlank()) {
            builder.header("X-API-Key", apiKey);
        }
        if (context != null) {
            if (context.hasUser()) {
                builder.header("X-User-Id", context.userId());
            }
            if (context.workspaceIds() != null && !context.workspaceIds().isEmpty()) {
                builder.header("X-User-Workspaces", String.join(",", context.workspaceIds()));
            }
        }

        try {
            HttpResponse<Stream<String>> response = streamClient.send(
                    builder.build(), HttpResponse.BodyHandlers.ofLines());
            try (Stream<String> lines = response.body()) {
                if (response.statusCode() != 200) {
                    String detail = lines.limit(8).reduce("", (left, right) -> left + right + "\n");
                    throw new ResponseStatusException(
                            HttpStatus.BAD_GATEWAY,
                            "RAG agent stream failed with status " + response.statusCode()
                                    + (detail.isBlank() ? "" : ": " + detail.trim()));
                }
                lines.forEach(onLine);
            }
        } catch (IOException exception) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_GATEWAY, "RAG agent stream was interrupted", exception);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE, "RAG agent stream was interrupted", exception);
        }
    }

    public Map<String, Object> sendMessage(
            String sessionId,
            String content,
            String workspaceId,
            List<String> documentIds,
            List<Map<String, String>> history) {
        return sendMessage(sessionId, content, workspaceId, documentIds, history, RagCallContext.none());
    }

    public Map<String, Object> sendMessage(
            String sessionId,
            String content,
            String workspaceId,
            List<String> documentIds,
            List<Map<String, String>> history,
            RagCallContext context) {
        return sendMessage(sessionId, content, workspaceId, documentIds, history, context, null, null);
    }

    public Map<String, Object> sendMessage(
            String sessionId,
            String content,
            String workspaceId,
            List<String> documentIds,
            List<Map<String, String>> history,
            RagCallContext context,
            String provider,
            String model) {
        return sendMessage(sessionId, content, workspaceId, documentIds, history, context, provider, model, false);
    }

    public Map<String, Object> sendMessage(
            String sessionId,
            String content,
            String workspaceId,
            List<String> documentIds,
            List<Map<String, String>> history,
            RagCallContext context,
            String provider,
            String model,
            boolean tutorMode) {
        Map<String, Object> body = new HashMap<>();
        body.put("query", content);
        body.put("workspaceId", workspaceId);
        body.put("conversation_id", sessionId);
        body.put("chat_history", history);
        if (context != null && context.projectId() != null) {
            body.put("projectId", context.projectId());
        }
        if (context != null && context.hasUser()) {
            body.put("userId", context.userId());
        }
        if (documentIds != null) {
            // Gửi cả danh sách rỗng: rag-service hiểu [] là chat không có nguồn,
            // còn bỏ trường này là truy xuất toàn workspace.
            body.put("documentIds", documentIds);
        }
        if (provider != null && !provider.isBlank()) {
            body.put("provider", provider.trim());
        }
        if (model != null && !model.isBlank()) {
            body.put("model", model.trim());
        }
        if (tutorMode) {
            body.put("tutorMode", true);
        }
        final String json;
        try {
            json = new ObjectMapper().writeValueAsString(body);
        } catch (com.fasterxml.jackson.core.JsonProcessingException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unable to encode RAG request", exception);
        }
        return execute(() -> requireBody(client.post()
                .uri("/api/v1/chat/completions")
                .contentType(MediaType.APPLICATION_JSON)
                .headers(principalHeaders(context))
                .body(json)
                .retrieve()
                .body(MAP_TYPE)));
    }

    public int indexDocument(
            byte[] content,
            String filename,
            String workspaceId,
            String documentId,
            String courseCode) {
        return indexDocument(content, filename, workspaceId, documentId, courseCode, RagCallContext.none());
    }

    public int indexDocument(
            byte[] content,
            String filename,
            String workspaceId,
            String documentId,
            String courseCode,
            RagCallContext context) {
        return indexDocument(content, filename, workspaceId, documentId, courseCode, null, context);
    }

    /**
     * Upload file lên rag-service v2 (async 202) và trả số chunk ban đầu.
     *
     * <p>
     * Khi rag-service trả 202 (đang xử lý nền), giá trị trả về là {@code null}
     * để caller biết document chưa sẵn sàng; trạng thái cuối được lấy qua
     * {@link #documentStatus(String, RagCallContext)}. Khi file trùng checksum
     * (200, deduplicated) hoặc đồng bộ cũ (ready) thì trả số chunk.
     * </p>
     */
    public Integer indexDocumentAsync(
            byte[] content,
            String filename,
            String workspaceId,
            String documentId,
            String courseCode,
            UUID sessionId,
            RagCallContext context) {
        ByteArrayResource file = new ByteArrayResource(content) {
            @Override
            public String getFilename() {
                return filename;
            }
        };
        MultipartBodyBuilder parts = new MultipartBodyBuilder();
        parts.part("file", file)
                .filename(filename)
                .contentType(MediaType.APPLICATION_OCTET_STREAM);
        parts.part("workspaceId", workspaceId);
        parts.part("documentId", documentId);
        parts.part("courseCode", courseCode);
        if (sessionId != null) {
            parts.part("sessionId", sessionId.toString());
        }
        Map<String, Object> response = execute(() -> requireBody(client.post()
                .uri("/api/v2/documents/upload")
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .headers(principalHeaders(context))
                .body(parts.build())
                .retrieve()
                .body(MAP_TYPE)));
        Object rawData = response.get("data");
        if (!(rawData instanceof Map<?, ?> data)) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned invalid upload response");
        }
        Object rawStatus = data.get("document_status");
        String status = rawStatus == null ? "" : rawStatus.toString();
        if ("needs_ocr".equals(status)) {
            throw new ResponseStatusException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "Tài liệu PDF không có lớp văn bản, cần OCR trước khi đọc được nội dung.");
        }
        if ("already_exists".equals(data.get("status")) || Boolean.TRUE.equals(data.get("deduplicated"))) {
            Object chunkCount = data.get("chunk_count");
            return chunkCount instanceof Number count ? count.intValue() : 0;
        }
        // 202 accepted: indexing continues in the background; no chunk count yet.
        if ("queued".equals(status) || "processing".equals(status) || "queued".equals(data.get("status"))) {
            return null;
        }
        Object chunkCount = data.get("chunk_count");
        if (chunkCount instanceof Number count) {
            return count.intValue();
        }
        return null;
    }

    public int indexDocument(
            byte[] content,
            String filename,
            String workspaceId,
            String documentId,
            String courseCode,
            UUID sessionId,
            RagCallContext context) {
        Integer chunkCount = indexDocumentAsync(
                content, filename, workspaceId, documentId, courseCode, sessionId, context);
        return chunkCount == null ? 0 : chunkCount;
    }

    /**
     * Nhập URL/YouTube phía rag-service (tải nội dung, chuyển markdown, index) và trả số chunk.
     */
    public int importUrl(
            String url,
            String workspaceId,
            String documentId,
            String courseCode,
            RagCallContext context) {
        Map<String, Object> body = new HashMap<>();
        body.put("url", url);
        body.put("workspaceId", workspaceId);
        body.put("documentId", documentId);
        if (courseCode != null && !courseCode.isBlank()) {
            body.put("courseCode", courseCode);
        }
        final String json;
        try {
            json = new ObjectMapper().writeValueAsString(body);
        } catch (com.fasterxml.jackson.core.JsonProcessingException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unable to encode URL import", exception);
        }
        Map<String, Object> response = execute(() -> requireBody(client.post()
                .uri("/api/v1/documents/import-url")
                .contentType(MediaType.APPLICATION_JSON)
                .headers(principalHeaders(context))
                .body(json)
                .retrieve()
                .body(MAP_TYPE)));
        Object rawData = response.get("data");
        if (!(rawData instanceof Map<?, ?> data) || !"ready".equals(data.get("document_status"))) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service did not finish document indexing");
        }
        Object chunkCount = data.get("chunk_count");
        if (!(chunkCount instanceof Number count)) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned no indexed chunk count");
        }
        return count.intValue();
    }

    public void deleteDocument(String documentId) {
        deleteDocument(documentId, RagCallContext.none());
    }

    public void deleteDocument(String documentId, RagCallContext context) {
        execute(() -> {
            client.delete()
                    .uri("/api/v1/documents/{documentId}", documentId)
                    .headers(principalHeaders(context))
                    .retrieve()
                    .toBodilessEntity();
            return Boolean.TRUE;
        });
    }

    public Map<String, Object> generateFlashcards(String workspaceId, List<String> documentIds, int maxItems) {
        return generateStudyItems("/api/v1/study/flashcards", workspaceId, documentIds, maxItems,
                RagCallContext.none());
    }

    public Map<String, Object> generateFlashcards(
            String workspaceId, List<String> documentIds, int maxItems, RagCallContext context) {
        return generateStudyItems("/api/v1/study/flashcards", workspaceId, documentIds, maxItems, context);
    }

    public Map<String, Object> generateExam(String workspaceId, List<String> documentIds, int maxItems) {
        return generateStudyItems("/api/v1/study/exams", workspaceId, documentIds, maxItems,
                RagCallContext.none());
    }

    public Map<String, Object> generateExam(
            String workspaceId, List<String> documentIds, int maxItems, RagCallContext context) {
        return generateStudyItems("/api/v1/study/exams", workspaceId, documentIds, maxItems, context);
    }

    /**
     * Tìm đoạn tài liệu liên quan (semantic + sparse) trong workspace.
     * documentIds rỗng nghĩa là tìm trên toàn bộ tài liệu của workspace.
     */
    public Map<String, Object> searchDocuments(
            String workspaceId,
            String query,
            List<String> documentIds,
            int limit,
            RagCallContext context) {
        Map<String, Object> body = new HashMap<>();
        body.put("query", query);
        body.put("workspaceId", workspaceId);
        body.put("limit", limit);
        if (documentIds != null && !documentIds.isEmpty()) {
            body.put("documentIds", documentIds);
        }
        if (context != null && context.projectId() != null) {
            body.put("projectId", context.projectId());
        }
        if (context != null && context.hasUser()) {
            body.put("userId", context.userId());
        }
        return execute(() -> requireBody(client.post()
                .uri("/api/v1/retrieval/search")
                .contentType(MediaType.APPLICATION_JSON)
                .headers(principalHeaders(context))
                .body(body)
                .retrieve()
                .body(MAP_TYPE)));
    }

    /**
     * So sánh nhiều tài liệu: rag-service trả về bảng JSON (columns + rows).
     */
    public Map<String, Object> compareDocuments(
            String workspaceId, List<String> documentIds, RagCallContext context) {
        Map<String, Object> body = new HashMap<>();
        body.put("workspaceId", workspaceId);
        body.put("documentIds", documentIds);
        if (context != null && context.projectId() != null) {
            body.put("projectId", context.projectId());
        }
        if (context != null && context.hasUser()) {
            body.put("userId", context.userId());
        }
        return execute(() -> requireBody(client.post()
                .uri("/api/v1/study/compare")
                .contentType(MediaType.APPLICATION_JSON)
                .headers(principalHeaders(context))
                .body(body)
                .retrieve()
                .body(MAP_TYPE)));
    }

    private Map<String, Object> generateStudyItems(
            String path,
            String workspaceId,
            List<String> documentIds,
            int maxItems,
            RagCallContext context) {
        Map<String, Object> body = new HashMap<>();
        body.put("workspaceId", workspaceId);
        body.put("documentIds", documentIds);
        body.put("maxItems", maxItems);
        if (context != null && context.projectId() != null) {
            body.put("projectId", context.projectId());
        }
        if (context != null && context.hasUser()) {
            body.put("userId", context.userId());
        }
        return execute(() -> requireBody(client.post()
                .uri(path)
                .contentType(MediaType.APPLICATION_JSON)
                .headers(principalHeaders(context))
                .body(body)
                .retrieve()
                .body(MAP_TYPE)));
    }

    /**
     * Header principal do Spring tự xác thực; RAG chỉ kiểm tra lại hình dạng và
     * allowlist workspace.
     */
    private static Consumer<HttpHeaders> principalHeaders(RagCallContext context) {
        return headers -> {
            if (context == null) {
                return;
            }
            if (context.hasUser()) {
                headers.set("X-User-Id", context.userId());
            }
            if (context.workspaceIds() != null && !context.workspaceIds().isEmpty()) {
                headers.set("X-User-Workspaces", String.join(",", context.workspaceIds()));
            }
        };
    }

    private <T> T execute(Supplier<T> request) {
        for (int attempt = 0; ; attempt++) {
            try {
                return request.get();
            } catch (RestClientResponseException exception) {
                int status = exception.getStatusCode().value();
                if (attempt < maxRetries && status >= 500) {
                    pause(attempt);
                    continue;
                }
                throw mapFailure(status, exception);
            } catch (ResourceAccessException exception) {
                if (attempt < maxRetries) {
                    pause(attempt);
                    continue;
                }
                throw new ResponseStatusException(
                        HttpStatus.BAD_GATEWAY, "RAG service is unavailable", exception);
            }
        }
    }

    private static Map<String, Object> requireBody(Map<String, Object> body) {
        if (body == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned an empty response");
        }
        return body;
    }

    private static ResponseStatusException mapFailure(int status, Exception cause) {
        if (status == 404) {
            return new ResponseStatusException(HttpStatus.NOT_FOUND, "RAG resource was not found", cause);
        }
        if (status == 422) {
            return new ResponseStatusException(HttpStatus.BAD_REQUEST, "RAG request was rejected", cause);
        }
        if (status == 429) {
            return new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS, "RAG service rate limit reached", cause);
        }
        if (status == 401 || status == 403 || status >= 500) {
            return new ResponseStatusException(
                    HttpStatus.BAD_GATEWAY, "RAG service request failed", cause);
        }
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service request failed", cause);
    }

    private static void pause(int attempt) {
        try {
            Thread.sleep(Math.min(1000L, 100L << attempt));
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE, "RAG request was interrupted", exception);
        }
    }
}
