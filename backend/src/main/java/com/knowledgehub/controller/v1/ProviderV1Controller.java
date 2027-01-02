package com.knowledgehub.controller.v1;

import com.knowledgehub.dto.request.CustomProviderRequest;
import com.knowledgehub.dto.request.ProviderTestRequest;
import com.knowledgehub.dto.response.CustomProviderResponse;
import com.knowledgehub.dto.response.ProviderTestResponse;
import com.knowledgehub.service.interfaces.CustomProviderService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Quản lý AI provider tùy chỉnh — phiên bản API v1 (prefix đặt tại
 * {@link V1Router}). Mọi user đã đăng nhập (USER/ADMIN) đều dùng được,
 * xác thực bằng X-User-Id + X-API-Key.
 */
@RestController
@RequestMapping("/providers")
public class ProviderV1Controller {

    private final CustomProviderService providerService;

    public ProviderV1Controller(CustomProviderService providerService) {
        this.providerService = providerService;
    }

    @GetMapping
    public ResponseEntity<List<CustomProviderResponse>> list() {
        return ResponseEntity.ok(providerService.list());
    }

    @PostMapping
    public ResponseEntity<CustomProviderResponse> create(@Valid @RequestBody CustomProviderRequest request) {
        return ResponseEntity.status(201).body(providerService.create(request));
    }

    @GetMapping("/{id}")
    public ResponseEntity<CustomProviderResponse> get(@PathVariable UUID id) {
        return ResponseEntity.ok(providerService.get(id));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<CustomProviderResponse> update(
            @PathVariable UUID id, @Valid @RequestBody CustomProviderRequest request) {
        return ResponseEntity.ok(providerService.update(id, request));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable UUID id) {
        providerService.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/test")
    public ResponseEntity<ProviderTestResponse> test(@Valid @RequestBody ProviderTestRequest request) {
        ProviderTestResponse result = providerService.test(request);
        // Lỗi kết nối provider trả trong body với ok=false (HTTP 200) để UI hiện thông điệp dễ hiểu;
        // lỗi validate/SSRF ở đây cũng trả ok=false.
        return ResponseEntity.ok(result);
    }
}
