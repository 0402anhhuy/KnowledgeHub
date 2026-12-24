package com.knowledgehub.controller;

import com.knowledgehub.dto.request.McpTokenRequest;
import com.knowledgehub.dto.response.McpTokenResponse;
import com.knowledgehub.entity.User;
import com.knowledgehub.service.interfaces.McpTokenService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * Quản lý token truy cập cho MCP server (chỉ gọi được bằng phiên đăng nhập
 * thường, không dùng chính token MCP để quản lý token).
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/mcp/tokens")
public class McpTokenController {

    private final McpTokenService tokenService;

    @GetMapping
    public ResponseEntity<List<McpTokenResponse>> list(@AuthenticationPrincipal User user) {
        return ResponseEntity.ok(tokenService.list(user));
    }

    @PostMapping
    public ResponseEntity<McpTokenResponse> create(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody McpTokenRequest request) {
        return ResponseEntity.ok(tokenService.create(user, request));
    }

    @DeleteMapping("/{tokenId}")
    public ResponseEntity<Void> revoke(
            @AuthenticationPrincipal User user,
            @PathVariable UUID tokenId) {
        tokenService.revoke(user, tokenId);
        return ResponseEntity.noContent().build();
    }
}
