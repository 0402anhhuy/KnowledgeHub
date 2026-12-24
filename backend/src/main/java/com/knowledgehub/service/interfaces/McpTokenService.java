package com.knowledgehub.service.interfaces;

import com.knowledgehub.dto.request.McpTokenRequest;
import com.knowledgehub.dto.response.McpTokenResponse;
import com.knowledgehub.entity.User;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Quản lý Personal Access Token dùng cho MCP server.
 */
public interface McpTokenService {

    record TokenAuth(User user, UUID tokenId, List<String> scopes) {
    }

    /** Tạo token mới, trả về plaintext đúng một lần trong {@link McpTokenResponse#token()}. */
    McpTokenResponse create(User owner, McpTokenRequest request);

    List<McpTokenResponse> list(User owner);

    void revoke(User owner, UUID tokenId);

    /** Xác thực raw token; tự cập nhật lastUsedAt và kiểm tra revoke/expiry. */
    Optional<TokenAuth> authenticate(String rawToken);
}
