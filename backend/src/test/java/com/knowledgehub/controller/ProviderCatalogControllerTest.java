package com.knowledgehub.controller;

import com.knowledgehub.dto.response.ProviderModelOptionResponse;
import com.knowledgehub.dto.response.ResolvedProviderResponse;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.service.interfaces.ProviderCredentialResolver;
import com.knowledgehub.service.interfaces.ProviderModelDiscoveryService;
import com.knowledgehub.service.interfaces.ProviderModelDiscoveryService.DiscoveredModel;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ProviderCatalogControllerTest {

    private final ProviderCredentialResolver resolver = mock(ProviderCredentialResolver.class);
    private final ProviderModelDiscoveryService discovery = mock(ProviderModelDiscoveryService.class);
    private final ProviderCatalogController controller = new ProviderCatalogController(resolver, discovery);

    @Test
    void returnsLiveModelsAndMarksCatalogDefault() {
        when(resolver.availableProviders(null, null)).thenReturn(List.of(ProviderType.GROQ));
        when(resolver.resolveForModelDiscovery(null, null, ProviderType.GROQ)).thenReturn(
                new ResolvedProviderResponse(
                        ProviderType.GROQ,
                        "Groq",
                        "GROQ_STANDARD",
                        "https://api.groq.com/openai/v1",
                        "llama-3.3-70b-versatile",
                        "gsk-test",
                        "models",
                        List.of("models")));
        when(discovery.discover(
                        eq(ProviderType.GROQ),
                        eq("gsk-test"),
                        eq("https://api.groq.com/openai/v1")))
                .thenReturn(List.of(
                        new DiscoveredModel("qwen/qwen3-32b", "qwen/qwen3-32b", 0),
                        new DiscoveredModel("llama-3.3-70b-versatile", "llama-3.3-70b-versatile", 131072)));

        ResponseEntity<List<ProviderModelOptionResponse>> response = controller.availableModels(null, null);

        List<ProviderModelOptionResponse> groqModels = response.getBody().stream()
                .filter(model -> model.provider() == ProviderType.GROQ)
                .toList();
        assertEquals(2, groqModels.size());
        assertEquals("Groq", groqModels.get(0).providerLabel());
        assertFalse(groqModels.get(0).defaultModel());
        assertTrue(groqModels.get(1).defaultModel());
        assertEquals(131072, groqModels.get(1).contextWindow());
    }

    @Test
    void fallsBackToStaticCatalogWhenDiscoveryReturnsEmpty() {
        when(resolver.availableProviders(null, null)).thenReturn(List.of(ProviderType.GROQ));
        when(resolver.resolveForModelDiscovery(null, null, ProviderType.GROQ)).thenReturn(
                new ResolvedProviderResponse(
                        ProviderType.GROQ,
                        "Groq",
                        "GROQ_STANDARD",
                        "https://api.groq.com/openai/v1",
                        "llama-3.3-70b-versatile",
                        "gsk-test",
                        "models",
                        List.of("models")));
        when(discovery.discover(
                        eq(ProviderType.GROQ),
                        eq("gsk-test"),
                        eq("https://api.groq.com/openai/v1")))
                .thenReturn(List.of());

        List<ProviderModelOptionResponse> groqModels = controller.availableModels(null, null).getBody().stream()
                .filter(model -> model.provider() == ProviderType.GROQ)
                .toList();

        assertEquals(1, groqModels.size());
        assertEquals("llama-3.3-70b-versatile", groqModels.get(0).model());
        assertTrue(groqModels.get(0).defaultModel());
    }

    @Test
    void alwaysListsOpenRouterFreeModelsInOneDropdown() {
        when(resolver.availableProviders(null, null)).thenReturn(List.of());
        when(discovery.discover(
                        eq(ProviderType.OPENROUTER),
                        eq(""),
                        eq("https://openrouter.ai/api/v1")))
                .thenReturn(List.of(
                        new DiscoveredModel("openrouter/free", "OpenRouter Free Models Router", 200_000),
                        new DiscoveredModel("z-ai/glm-5.3:free", "Z.AI: GLM 5.3 (free)", 128_000),
                        new DiscoveredModel("google/gemma-4-31b-it:free", "Google: Gemma 4 31B (free)", 64_000)));

        List<ProviderModelOptionResponse> models = controller.availableModels(null, null).getBody();

        assertEquals(3, models.size());
        assertEquals("openrouter/free", models.get(0).model());
        assertTrue(models.get(0).defaultModel());
        assertEquals("z-ai/glm-5.3:free", models.get(1).model());
        assertEquals("OpenRouter", models.get(1).providerLabel());
    }
}
