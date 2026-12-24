package com.knowledgehub.controller;

import com.knowledgehub.dto.response.ProviderCatalogResponse;
import com.knowledgehub.dto.response.ProviderModelOptionResponse;
import com.knowledgehub.dto.response.ResolvedProviderResponse;
import com.knowledgehub.entity.ProviderEndpoint;
import com.knowledgehub.entity.ProviderModel;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.entity.User;
import com.knowledgehub.service.interfaces.ProviderCredentialResolver;
import com.knowledgehub.service.interfaces.ProviderModelDiscoveryService;
import com.knowledgehub.service.interfaces.ProviderModelDiscoveryService.DiscoveredModel;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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
 * Catalog provider/model để UI Settings và resolver dùng chung.
 */
@RestController
@RequestMapping("/api/providers")
public class ProviderCatalogController {

    private static final Logger log = LoggerFactory.getLogger(ProviderCatalogController.class);

    private final ProviderCredentialResolver credentialResolver;
    private final ProviderModelDiscoveryService modelDiscoveryService;

    public ProviderCatalogController(
            ProviderCredentialResolver credentialResolver,
            ProviderModelDiscoveryService modelDiscoveryService) {
        this.credentialResolver = credentialResolver;
        this.modelDiscoveryService = modelDiscoveryService;
    }

    @GetMapping("/catalog")
    public ResponseEntity<ProviderCatalogResponse> catalog() {
        return ResponseEntity.ok(ProviderCatalogResponse.all());
    }

    /**
     * Model chat của các provider đang có credential dùng được (project → user → platform).
     * Danh sách lấy động từ API của provider; nếu không gọi được thì fallback sang
     * catalog tĩnh để dropdown vẫn hoạt động.
     */
    @GetMapping("/models")
    public ResponseEntity<List<ProviderModelOptionResponse>> availableModels(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) UUID projectId) {
        UUID userId = user != null ? user.getId() : null;
        List<ProviderType> available = credentialResolver.availableProviders(projectId, userId);
        boolean openRouterWithoutCredential = !available.contains(ProviderType.OPENROUTER);
        List<ProviderType> providers = new ArrayList<>(available);
        if (openRouterWithoutCredential) {
            // Catalog OpenRouter là public (không cần key) nên luôn đưa danh sách
            // model free vào dropdown để người dùng chọn ngay.
            providers.add(0, ProviderType.OPENROUTER);
        }
        List<ProviderModelOptionResponse> models = new ArrayList<>();
        for (ProviderType provider : providers) {
            models.addAll(modelsForProvider(
                    provider, projectId, userId, available.contains(provider)));
        }
        return ResponseEntity.ok(models);
    }

    private List<ProviderModelOptionResponse> modelsForProvider(
            ProviderType provider, UUID projectId, UUID userId, boolean hasCredential) {
        String providerLabel = label(provider);
        String catalogDefault = ProviderModel.defaultChatModel(provider);
        List<DiscoveredModel> discovered = List.of();
        try {
            if (hasCredential) {
                ResolvedProviderResponse credential =
                        credentialResolver.resolveForModelDiscovery(projectId, userId, provider);
                discovered = modelDiscoveryService.discover(provider, credential.apiKey(), credential.baseUrl());
            } else if (provider == ProviderType.OPENROUTER) {
                discovered = modelDiscoveryService.discover(
                        provider, "", ProviderEndpoint.OPENROUTER_STANDARD.getBaseUrl());
            }
        } catch (RuntimeException exception) {
            log.warn(
                    "provider_model_resolution_failed provider={} error={}",
                    provider,
                    exception.getClass().getSimpleName());
        }

        if (!discovered.isEmpty()) {
            boolean defaultPresent = discovered.stream()
                    .anyMatch(model -> model.id().equals(catalogDefault));
            List<ProviderModelOptionResponse> options = new ArrayList<>(discovered.size());
            for (int index = 0; index < discovered.size(); index++) {
                DiscoveredModel model = discovered.get(index);
                boolean isDefault = defaultPresent
                        ? model.id().equals(catalogDefault)
                        : index == 0;
                options.add(new ProviderModelOptionResponse(
                        provider,
                        providerLabel,
                        model.id(),
                        model.label(),
                        model.contextWindow(),
                        isDefault));
            }
            return options;
        }

        return ProviderModel.forProvider(provider, ProviderModel.Kind.CHAT).stream()
                .map(model -> new ProviderModelOptionResponse(
                        provider,
                        providerLabel,
                        model.getId(),
                        model.getLabel(),
                        model.getContextWindow(),
                        model.isDefaultModel()))
                .toList();
    }

    private static String label(ProviderType providerType) {
        return switch (providerType) {
            case FPT_CLOUD -> "FPT Smart Cloud";
            case OPENAI -> "OpenAI";
            case ANTHROPIC -> "Anthropic Claude";
            case GOOGLE -> "Google Gemini";
            case HUGGINGFACE -> "Hugging Face";
            case OPENROUTER -> "OpenRouter";
            case GROQ -> "Groq";
        };
    }
}
