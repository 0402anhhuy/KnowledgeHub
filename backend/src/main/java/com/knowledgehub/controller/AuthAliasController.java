package com.knowledgehub.controller;

import com.knowledgehub.entity.User;
import com.knowledgehub.security.V1ApiKeyCodec;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Alias không version của {@code GET /api/v1/auth/api-key}: cùng dữ liệu, dùng
 * JWT hiện có trong Security context. Frontend gọi đường dẫn này (không bị
 * {@code ApiKeyAuthFilter} bắt) và tự set header X-User-Id + X-API-Key cho /api/v1.
 */
@RestController
public class AuthAliasController {

    private final V1ApiKeyCodec codec;

    public AuthAliasController(V1ApiKeyCodec codec) {
        this.codec = codec;
    }

    @GetMapping("/api/auth/api-key")
    public ResponseEntity<Map<String, Object>> apiKey(@AuthenticationPrincipal User user) {
        if (user == null) {
            return ResponseEntity.status(401).build();
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("userId", user.getId().toString());
        data.put("apiKey", codec.issue(user.getId().toString()));
        data.put("role", user.getRole().name());
        return ResponseEntity.ok(data);
    }
}
