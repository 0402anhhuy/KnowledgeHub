package com.knowledgehub.common;

import com.knowledgehub.document.domain.DocumentDuplicateException;
import com.knowledgehub.document.domain.DocumentMetadataValidationException;
import com.knowledgehub.document.domain.DocumentVersionConflictException;
import com.knowledgehub.document.domain.InvalidDocumentStateException;
import com.knowledgehub.service.exception.ProviderUrlBlockedException;
import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import jakarta.servlet.http.HttpServletRequest;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.server.ResponseStatusException;

/**
 * Error handler for both the legacy API (flat {@code {"error": ...}} shape)
 * and the Phase 1 API (P1.13 {@code success/error/requestId} envelope).
 *
 * <p>P1.13 shape is emitted when the request is under {@code /api/v1/**} or
 * when the exception carries a canonical code. Legacy routes keep the existing
 * error shape so legacy clients do not break, while gaining the
 * {@code X-Request-ID} header from {@link RequestIdFilter}.</p>
 */
@RestControllerAdvice
public class ApiExceptionHandler {

    @ExceptionHandler(ServiceEntityNotFoundException.class)
    public ResponseEntity<Map<String, Object>> handleNotFound(
            ServiceEntityNotFoundException exception, HttpServletRequest request) {
        return error(request, HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND",
                exception.getMessage() == null ? "Resource not found" : exception.getMessage(),
                Map.of("retryable", false));
    }

    @ExceptionHandler(DocumentDuplicateException.class)
    public ResponseEntity<Map<String, Object>> handleDuplicate(
            DocumentDuplicateException exception, HttpServletRequest request) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("retryable", false);
        details.put("duplicateDocumentId", exception.documentId());
        details.put("duplicateVersionId", exception.versionId());
        details.put("duplicateJobId", exception.jobId());
        return error(request, HttpStatus.CONFLICT, "DUPLICATE_CONTENT",
                exception.getMessage(), details);
    }

    @ExceptionHandler(DocumentVersionConflictException.class)
    public ResponseEntity<Map<String, Object>> handleVersionConflict(
            DocumentVersionConflictException exception, HttpServletRequest request) {
        return error(request, HttpStatus.CONFLICT, "VERSION_CONFLICT",
                exception.getMessage(), Map.of("retryable", false, "resource", "document"));
    }

    @ExceptionHandler(InvalidDocumentStateException.class)
    public ResponseEntity<Map<String, Object>> handleInvalidState(
            InvalidDocumentStateException exception, HttpServletRequest request) {
        return error(request, HttpStatus.CONFLICT, "INVALID_STATE_TRANSITION",
                exception.getMessage(), Map.of("retryable", false, "resource", "document"));
    }

    @ExceptionHandler(DocumentMetadataValidationException.class)
    public ResponseEntity<Map<String, Object>> handleMetadataValidation(
            DocumentMetadataValidationException exception, HttpServletRequest request) {
        return error(request, HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                exception.getMessage(), Map.of("retryable", false));
    }

    @ExceptionHandler({IllegalArgumentException.class, IllegalStateException.class})
    public ResponseEntity<Map<String, Object>> handleBadRequest(
            RuntimeException exception, HttpServletRequest request) {
        return error(request, HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                exception.getMessage(), Map.of("retryable", false));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, Object>> handleValidation(
            MethodArgumentNotValidException exception, HttpServletRequest request) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("retryable", false);
        details.put("fieldErrors", exception.getBindingResult().getFieldErrors().stream()
                .map(fieldError -> Map.of(
                        "field", fieldError.getField(),
                        "code", fieldError.getCode() == null ? "INVALID" : fieldError.getCode(),
                        "message", fieldError.getDefaultMessage() == null
                                ? "Invalid value" : fieldError.getDefaultMessage()))
                .toList());
        return error(request, HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                "Request validation failed", details);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, Object>> handleUnreadable(
            HttpMessageNotReadableException exception, HttpServletRequest request) {
        return error(request, HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                "Request body is invalid or contains unsupported fields", Map.of("retryable", false));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, Object>> handleResponseStatus(
            ResponseStatusException exception, HttpServletRequest request) {
        HttpStatus status = HttpStatus.resolve(exception.getStatusCode().value());
        String code = switch (status == null ? HttpStatus.INTERNAL_SERVER_ERROR : status) {
            case BAD_REQUEST -> "VALIDATION_ERROR";
            case UNAUTHORIZED -> "UNAUTHENTICATED";
            case FORBIDDEN -> "FORBIDDEN";
            case NOT_FOUND -> "RESOURCE_NOT_FOUND";
            case CONFLICT -> exception.getReason() != null && exception.getReason().contains("Idempotency-Key")
                    ? "IDEMPOTENCY_CONFLICT" : "INVALID_STATE_TRANSITION";
            case PAYLOAD_TOO_LARGE -> "FILE_TOO_LARGE";
            case UNSUPPORTED_MEDIA_TYPE -> "UNSUPPORTED_MEDIA_TYPE";
            case UNPROCESSABLE_ENTITY -> "FILE_REJECTED";
            case TOO_MANY_REQUESTS -> "UPLOAD_QUOTA_EXCEEDED";
            case BAD_GATEWAY -> "UPSTREAM_INVALID_RESPONSE";
            case SERVICE_UNAVAILABLE -> "STORAGE_UNAVAILABLE";
            case GATEWAY_TIMEOUT -> "UPSTREAM_TIMEOUT";
            default -> "INTERNAL_ERROR";
        };
        String message = exception.getReason() != null && !exception.getReason().isBlank()
                ? exception.getReason()
                : defaultMessage(status);
        boolean retryable = status == HttpStatus.TOO_MANY_REQUESTS || status == HttpStatus.SERVICE_UNAVAILABLE;
        return error(request, status, code, message, Map.of("retryable", retryable));
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, Object>> handleMaxUploadSize(
            MaxUploadSizeExceededException exception, HttpServletRequest request) {
        return error(request, HttpStatus.PAYLOAD_TOO_LARGE, "FILE_TOO_LARGE",
                "Tệp vượt quá dung lượng tối đa cho phép (50MB).", Map.of("retryable", false));
    }

    @ExceptionHandler(MultipartException.class)
    public ResponseEntity<Map<String, Object>> handleMultipart(
            MultipartException exception, HttpServletRequest request) {
        return error(request, HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                "Không đọc được tệp tải lên. Vui lòng thử lại.", Map.of("retryable", false));
    }

    @ExceptionHandler(ProviderUrlBlockedException.class)
    public ResponseEntity<Map<String, Object>> handleProviderUrlBlocked(
            ProviderUrlBlockedException exception, HttpServletRequest request) {
        return error(request, HttpStatus.BAD_REQUEST, "PROVIDER_URL_BLOCKED",
                exception.getMessage() == null ? "Provider URL is not allowed" : exception.getMessage(),
                Map.of("retryable", false));
    }

    private ResponseEntity<Map<String, Object>> error(
            HttpServletRequest request, HttpStatus status, String code, String message,
            Map<String, Object> details) {
        String requestId = RequestIdFilter.current(request);
        boolean v1 = request != null && request.getRequestURI() != null
                && request.getRequestURI().startsWith("/api/v1");
        Map<String, Object> body = new LinkedHashMap<>();
        if (v1) {
            Map<String, Object> error = new LinkedHashMap<>();
            error.put("code", code);
            error.put("message", message);
            error.put("details", details == null ? Map.of() : details);
            body.put("success", false);
            body.put("error", error);
            body.put("requestId", requestId);
        } else {
            body.put("error", message);
        }
        return ResponseEntity.status(status)
                .header(RequestIdFilter.HEADER, requestId)
                .body(body);
    }

    private static String defaultMessage(HttpStatus status) {
        return status == null ? "Yêu cầu không hợp lệ" : status.getReasonPhrase();
    }
}