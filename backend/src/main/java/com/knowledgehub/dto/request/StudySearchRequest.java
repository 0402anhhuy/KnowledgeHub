package com.knowledgehub.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.util.List;
import java.util.UUID;

/** Tìm đoạn tài liệu liên quan trong một notebook (dùng cho MCP / tìm kiếm). */
public record StudySearchRequest(
        @NotNull UUID workspaceId,
        @NotBlank @Size(max = 2000) String query,
        @Size(max = 100) List<UUID> documentIds,
        @Min(1) @Max(50) Integer limit) {
}
