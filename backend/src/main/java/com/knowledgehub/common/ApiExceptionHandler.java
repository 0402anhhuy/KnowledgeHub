package com.knowledgehub.common;

import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
public class ApiExceptionHandler {
    @ExceptionHandler(ServiceEntityNotFoundException.class)
    public ResponseEntity<Map<String, String>> handleNotFound(ServiceEntityNotFoundException exception) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(Map.of("error", exception.getMessage()));
    }

    @ExceptionHandler({IllegalArgumentException.class, IllegalStateException.class})
    public ResponseEntity<Map<String, String>> handleBadRequest(RuntimeException exception) {
        return ResponseEntity.badRequest()
                .body(Map.of("error", exception.getMessage()));
    }

    /**
     * Giữ nguyên status code (4xx/5xx) và trả reason rõ ràng để FE hiển thị đúng lỗi
     * thay vì "Request failed with status 400".
     */
    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<Map<String, String>> handleResponseStatus(ResponseStatusException exception) {
        String reason = exception.getReason() != null && !exception.getReason().isBlank()
                ? exception.getReason()
                : "Yêu cầu không hợp lệ";
        return ResponseEntity.status(exception.getStatusCode())
                .body(Map.of("error", reason));
    }

    /**
     * File vượt quá spring.servlet.multipart.max-file-size. Không bắt thì Spring trả
     * 500 "Internal Server Error" trần trụi, frontend không biết vì sao.
     */
    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, String>> handleMaxUploadSize(MaxUploadSizeExceededException exception) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(Map.of("error", "Tệp vượt quá dung lượng tối đa cho phép (50MB)."));
    }

    @ExceptionHandler(MultipartException.class)
    public ResponseEntity<Map<String, String>> handleMultipart(MultipartException exception) {
        return ResponseEntity.badRequest()
                .body(Map.of("error", "Không đọc được tệp tải lên. Vui lòng thử lại."));
    }
}
