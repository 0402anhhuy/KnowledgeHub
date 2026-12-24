package com.knowledgehub.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

/**
 * Gửi câu hỏi trong notebook. Mặc định nguồn tham chiếu lấy từ sources đang bật;
 * nếu client gửi {@code documentIds} (@ tài liệu) thì chỉ hỏi trong đúng các
 * tài liệu đó cho riêng câu này, không phụ thuộc checkbox cột Nguồn.
 */
public record StudyMessageRequest(
        @NotBlank(message = "message is required")
        @Size(max = 2000)
        String message,
        @Size(max = 30)
        String provider,
        @Size(max = 120)
        String model,
        Boolean tutorMode,
        @Size(max = 20)
        List<UUID> documentIds) {

    public StudyMessageRequest(String message) {
        this(message, null, null, null, null);
    }

    public boolean isTutorMode() {
        return Boolean.TRUE.equals(tutorMode);
    }
}
