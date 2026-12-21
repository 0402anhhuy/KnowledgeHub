package com.knowledgehub.dto.response;

import com.knowledgehub.entity.WorkspaceHub;

import java.time.Instant;
import java.util.UUID;

public record WorkspaceResponse(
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
        Instant updatedAt) {
}
