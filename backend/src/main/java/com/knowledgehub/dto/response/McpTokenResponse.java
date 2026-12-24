package com.knowledgehub.dto.response;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Token MCP trả về client. {@code token} chỉ có giá trị duy nhất lần tạo đầu
 * tiên; các lần list sau trả null.
 */
public record McpTokenResponse(
        UUID id,
        String name,
        String tokenPrefix,
        List<String> scopes,
        Instant lastUsedAt,
        Instant expiresAt,
        Instant revokedAt,
        Instant createdAt,
        String token) {
}
