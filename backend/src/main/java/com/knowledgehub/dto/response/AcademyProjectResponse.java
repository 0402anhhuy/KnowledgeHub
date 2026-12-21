package com.knowledgehub.dto.response;

import com.knowledgehub.entity.WorkspaceHub;

import java.time.Instant;
import java.util.UUID;

/**
 * Một Academy Project (notebook) cùng số liệu tổng hợp để render card.
 *
 * <p>
 * Project được lưu bằng {@code Workspace} với {@code hub = ACADEMY}; DTO này
 * che đi chi tiết workspace để FE chỉ làm việc với khái niệm project.
 * </p>
 */
public record AcademyProjectResponse(
        UUID id,
        String name,
        String description,
        WorkspaceHub hub,
        String iconKey,
        String color,
        boolean pinned,
        boolean archived,
        UUID ownerId,
        Instant createdAt,
        Instant updatedAt,
        int sourceCount,
        int indexedSourceCount,
        int courseCount,
        int quizCount,
        int sessionCount,
        long noteCount,
        Instant lastActivity) {
}
