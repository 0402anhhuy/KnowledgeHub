package com.knowledgehub.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.knowledgehub.dto.response.ResolvedProviderResponse;
import com.knowledgehub.entity.ProjectLlmCredential;
import com.knowledgehub.entity.ProjectSetting;
import com.knowledgehub.entity.ProviderEndpoint;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.entity.UserLlmProvider;
import com.knowledgehub.repository.ProjectLlmCredentialRepository;
import com.knowledgehub.repository.ProjectSettingRepository;
import com.knowledgehub.repository.UserLlmProviderRepository;
import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ProviderCredentialResolverImplTest {

    private final ProjectLlmCredentialRepository projectRepo = mock(ProjectLlmCredentialRepository.class);
    private final UserLlmProviderRepository userRepo = mock(UserLlmProviderRepository.class);
    private final ProjectSettingRepository settingRepo = mock(ProjectSettingRepository.class);

    private ProviderCredentialResolverImpl resolver(String platformProvider, String platformKey) {
        return new ProviderCredentialResolverImpl(
                projectRepo,
                userRepo,
                settingRepo,
                Duration.ofSeconds(60),
                platformProvider,
                platformKey,
                "",
                "");
    }

    @Test
    void prefersProjectCredential() {
        UUID projectId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        ProjectLlmCredential credential = new ProjectLlmCredential();
        credential.setProviderType(ProviderType.HUGGINGFACE);
        credential.setEndpointCode(ProviderEndpoint.HUGGINGFACE_ROUTER.name());
        credential.setApiKey("hf-project");
        when(projectRepo.findByProjectIdOrderByProviderTypeAsc(projectId)).thenReturn(List.of(credential));

        ResolvedProviderResponse resolved = resolver("", "").resolve(projectId, userId, "chat");

        assertEquals(ProviderType.HUGGINGFACE, resolved.provider());
        assertEquals("Qwen/Qwen4-35B-A3B", resolved.model());
        assertEquals("https://router.huggingface.co/v1", resolved.baseUrl());
        assertEquals("hf-project", resolved.apiKey());
    }

    @Test
    void fallsBackToUserProviderWhenProjectAllows() {
        UUID projectId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        ProjectSetting setting = new ProjectSetting();
        setting.setAllowPersonalProviders(true);
        UserLlmProvider provider = new UserLlmProvider();
        provider.setProviderType(ProviderType.HUGGINGFACE);
        provider.setEndpointCode(ProviderEndpoint.HUGGINGFACE_ROUTER.name());
        provider.setApiKey("hf-user");
        provider.setModel("Qwen/Qwen4-35B-A3B:openrouter");
        when(projectRepo.findByProjectIdOrderByProviderTypeAsc(projectId)).thenReturn(List.of());
        when(settingRepo.findByProjectId(projectId)).thenReturn(Optional.of(setting));
        when(userRepo.findByUserIdOrderByProviderTypeAsc(userId)).thenReturn(List.of(provider));

        ResolvedProviderResponse resolved = resolver("", "").resolve(projectId, userId, "chat");

        assertEquals(ProviderType.HUGGINGFACE, resolved.provider());
        assertEquals("Qwen/Qwen4-35B-A3B:openrouter", resolved.model());
    }

    @Test
    void blocksPersonalProviderWhenProjectDisallows() {
        UUID projectId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        ProjectSetting setting = new ProjectSetting();
        setting.setAllowPersonalProviders(false);
        when(projectRepo.findByProjectIdOrderByProviderTypeAsc(projectId)).thenReturn(List.of());
        when(settingRepo.findByProjectId(projectId)).thenReturn(Optional.of(setting));

        assertThrows(ServiceEntityNotFoundException.class,
                () -> resolver("", "").resolve(projectId, userId, "chat"));
    }

    @Test
    void usesPlatformFallback() {
        ResolvedProviderResponse resolved = resolver("HUGGINGFACE", "hf-platform")
                .resolve(null, null, "chat");

        assertEquals(ProviderType.HUGGINGFACE, resolved.provider());
        assertEquals("Qwen/Qwen4-35B-A3B", resolved.model());
        assertEquals("https://router.huggingface.co/v1", resolved.baseUrl());
    }

    @Test
    void usesOpenRouterPlatformFallbackWithFreeRouterModel() {
        ResolvedProviderResponse resolved = resolver("OPENROUTER", "or-platform")
                .resolve(null, null, "chat");

        assertEquals(ProviderType.OPENROUTER, resolved.provider());
        assertEquals("openrouter/free", resolved.model());
        assertEquals("https://openrouter.ai/api/v1", resolved.baseUrl());
        assertEquals("OPENROUTER_STANDARD", resolved.endpointCode());
    }

    @Test
    void cachesUntilInvalidated() {
        UUID projectId = UUID.randomUUID();
        ProjectLlmCredential credential = new ProjectLlmCredential();
        credential.setProviderType(ProviderType.HUGGINGFACE);
        credential.setEndpointCode(ProviderEndpoint.HUGGINGFACE_ROUTER.name());
        credential.setApiKey("hf-project");
        when(projectRepo.findByProjectIdOrderByProviderTypeAsc(projectId)).thenReturn(List.of(credential));
        ProviderCredentialResolverImpl resolver = resolver("", "");

        resolver.resolve(projectId, null, "chat");
        resolver.resolve(projectId, null, "chat");
        verify(projectRepo, times(1)).findByProjectIdOrderByProviderTypeAsc(projectId);

        resolver.invalidate(projectId, null);
        resolver.resolve(projectId, null, "chat");
        verify(projectRepo, times(2)).findByProjectIdOrderByProviderTypeAsc(projectId);
    }

    @Test
    void embeddingPurposeRequiresEmbeddingModelInCatalog() {
        UUID projectId = UUID.randomUUID();
        ProjectLlmCredential credential = new ProjectLlmCredential();
        credential.setProviderType(ProviderType.HUGGINGFACE);
        credential.setEndpointCode(ProviderEndpoint.HUGGINGFACE_ROUTER.name());
        credential.setApiKey("hf-project");
        when(projectRepo.findByProjectIdOrderByProviderTypeAsc(projectId)).thenReturn(List.of(credential));

        assertThrows(IllegalStateException.class,
                () -> resolver("", "").resolve(projectId, null, "embedding"));
    }
}
