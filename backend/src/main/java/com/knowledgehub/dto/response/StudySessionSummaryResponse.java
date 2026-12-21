package com.knowledgehub.dto.response;

import java.time.Instant;
import java.util.UUID;

/**
 * Một chat/notebook trong project, dùng cho danh sách session ở cột trái.
 */
public record StudySessionSummaryResponse(
        UUID id,
        String title,
        int sourceCount,
        Instant updatedAt) {
}
