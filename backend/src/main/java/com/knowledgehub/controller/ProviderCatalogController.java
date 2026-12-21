package com.knowledgehub.controller;

import com.knowledgehub.dto.response.ProviderCatalogResponse;
import com.knowledgehub.dto.response.ProviderModelOptionResponse;
import com.knowledgehub.entity.ProviderModel;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.entity.User;
import com.knowledgehub.service.interfaces.ProviderCredentialResolver;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Catalog provider/model tĩnh để UI Settings và resolver dùng chung.
 */
@RestController
@RequestMapping("/api/providers")
public class ProviderCatalogController {

    private final ProviderCredentialResolver credentialResolver;

    public ProviderCatalogController(ProviderCredentialResolver credentialResolver) {
        this.credentialResolver = credentialResolver;
    }

    @GetMapping("/catalog")
    public ResponseEntity<ProviderCatalogResponse> catalog() {
        return ResponseEntity.ok(ProviderCatalogResponse.all());
    }

    /**
     * Model chat của các provider đang có credential dùng được (project → user → platform),
     * dùng cho dropdown chọn model trong khung chat.
     */
    @GetMapping("/models")
    public ResponseEntity<List<ProviderModelOptionResponse>> availableModels(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) UUID projectId) {
        UUID userId = user != null ? user.getId() : null;
        List<ProviderModelOptionResponse> models = new ArrayList<>();
        for (ProviderType provider : credentialResolver.availableProviders(projectId, userId)) {
            for (ProviderModel model : ProviderModel.forProvider(provider, ProviderModel.Kind.CHAT)) {
                models.add(new ProviderModelOptionResponse(
                        provider,
                        label(provider),
                        model.getId(),
                        model.getLabel(),
                        model.getContextWindow(),
                        model.isDefaultModel()));
            }
        }
        return ResponseEntity.ok(models);
    }

    private static String label(ProviderType providerType) {
        return switch (providerType) {
            case FPT_CLOUD -> "FPT Smart Cloud";
            case OPENAI -> "OpenAI";
            case ANTHROPIC -> "Anthropic Claude";
            case GOOGLE -> "Google Gemini";
            case HUGGINGFACE -> "Hugging Face";
            case OPENROUTER -> "OpenRouter";
        };
    }
}
