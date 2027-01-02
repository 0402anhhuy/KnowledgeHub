package com.knowledgehub.controller.v1;

import com.knowledgehub.entity.User;
import com.knowledgehub.security.V1ApiKeyCodec;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Cấp X-API-Key ngắn hạn cho user đã đăng nhập (JWT). Nhóm {@code /api/v1/**}
 * (trừ chính endpoint này) yêu cầu cặp header X-User-Id + X-API-Key. Frontend
 * cũng có alias không version {@code GET /api/auth/api-key}.
 */
@RestController
@RequestMapping("/auth")
public class AuthV1Controller {

    private final V1ApiKeyCodec codec;

    public AuthV1Controller(V1ApiKeyCodec codec) {
        this.codec = codec;
    }

    @GetMapping("/api-key")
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
