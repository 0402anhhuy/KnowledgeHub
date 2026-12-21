package com.knowledgehub.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Gửi câu hỏi trong notebook. Nguồn tham chiếu lấy từ sources đang bật của
 * conversation, không cần client gửi lại. provider/model bỏ trống → dùng
 * provider/model mặc định đã cấu hình.
 */
public record StudyMessageRequest(
        @NotBlank(message = "message is required")
        @Size(max = 2000)
        String message,
        @Size(max = 30)
        String provider,
        @Size(max = 120)
        String model) {

    public StudyMessageRequest(String message) {
        this(message, null, null);
    }
}
