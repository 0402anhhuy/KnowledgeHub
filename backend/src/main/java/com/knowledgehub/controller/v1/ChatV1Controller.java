package com.knowledgehub.controller.v1;

import com.knowledgehub.dto.request.CustomChatRequest;
import com.knowledgehub.service.interfaces.CustomChatService;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * Chat tới provider tùy chỉnh (prefix /api/v1 đặt tại {@link V1Router}).
 * Luôn trả SSE: {@code token}, {@code done} (kèm {@code providerId/providerName/model}),
 * hoặc {@code error}.
 */
@RestController
@RequestMapping("/chat")
public class ChatV1Controller {

    private final CustomChatService chatService;

    public ChatV1Controller(CustomChatService chatService) {
        this.chatService = chatService;
    }

    @PostMapping(produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public ResponseEntity<StreamingResponseBody> chat(@Valid @RequestBody CustomChatRequest request) {
        StreamingResponseBody body = chatService.stream(request);
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "event-stream", StandardCharsets.UTF_8))
                .header("Cache-Control", "no-cache")
                .header("X-Accel-Buffering", "no")
                .body(body);
    }
}
