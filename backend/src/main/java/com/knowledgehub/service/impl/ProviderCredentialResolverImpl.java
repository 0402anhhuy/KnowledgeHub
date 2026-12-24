package com.knowledgehub.service.impl;

import com.knowledgehub.dto.response.ResolvedProviderResponse;
import com.knowledgehub.entity.ProjectLlmCredential;
import com.knowledgehub.entity.ProjectSetting;
import com.knowledgehub.entity.ProviderEndpoint;
import com.knowledgehub.entity.ProviderModel;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.entity.UserLlmProvider;
import com.knowledgehub.repository.ProjectLlmCredentialRepository;
import com.knowledgehub.repository.ProjectSettingRepository;
import com.knowledgehub.repository.UserLlmProviderRepository;
import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import com.knowledgehub.service.interfaces.ProviderCredentialResolver;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Thứ tự chọn credential: key của project → key cá nhân của user (nếu project
 * cho phép) → platform default. Kết quả được cache ngắn để không query DB mỗi
 * lượt chat.
 */
@Service
public class ProviderCredentialResolverImpl implements ProviderCredentialResolver {

    private static final Logger log = LoggerFactory.getLogger(ProviderCredentialResolverImpl.class);
    private static final String PURPOSE_CHAT = "chat";
    private static final String PURPOSE_EMBEDDING = "embedding";

    private final ProjectLlmCredentialRepository projectCredentialRepository;
    private final UserLlmProviderRepository userProviderRepository;
    private final ProjectSettingRepository projectSettingRepository;
    private final Duration cacheTtl;
    private final Map<CacheKey, CachedValue> cache = new ConcurrentHashMap<>();

    private final ProviderType platformProvider;
    private final String platformApiKey;
    private final String platformEndpointCode;
    private final String platformModel;
    private final Map<ProviderType, String> providerEnvKeys;

    public ProviderCredentialResolverImpl(
            ProjectLlmCredentialRepository projectCredentialRepository,
            UserLlmProviderRepository userProviderRepository,
            ProjectSettingRepository projectSettingRepository,
            @Value("${app.provider-cache-ttl:PT60S}") Duration cacheTtl,
            @Value("${app.platform.provider:}") String platformProvider,
            @Value("${app.platform.api-key:}") String platformApiKey,
            @Value("${app.platform.endpoint-code:}") String platformEndpointCode,
            @Value("${app.platform.model:}") String platformModel,
            @Value("${OPENROUTER_API_KEY:}") String openrouterApiKey,
            @Value("${GROQ_API_KEY:}") String groqApiKey,
            @Value("${HF_TOKEN:}") String hfToken) {
        this.projectCredentialRepository = projectCredentialRepository;
        this.userProviderRepository = userProviderRepository;
        this.projectSettingRepository = projectSettingRepository;
        this.cacheTtl = cacheTtl;
        this.platformProvider = parseProvider(platformProvider);
        this.platformApiKey = platformApiKey;
        this.platformEndpointCode = platformEndpointCode;
        this.platformModel = platformModel;
        this.providerEnvKeys = new EnumMap<>(ProviderType.class);
        putEnvKey(ProviderType.OPENROUTER, openrouterApiKey);
        putEnvKey(ProviderType.GROQ, groqApiKey);
        putEnvKey(ProviderType.HUGGINGFACE, hfToken);
    }

    private void putEnvKey(ProviderType provider, String value) {
        if (value != null && !value.isBlank()) {
            providerEnvKeys.put(provider, value.trim());
        }
    }

    /**
     * Key của platform: ưu tiên PLATFORM_API_KEY; nếu trống thì lấy đúng biến
     * môi trường của provider đang chọn (OPENROUTER_API_KEY / GROQ_API_KEY /
     * HF_TOKEN) để nhiều key cùng tồn tại trong .env không đè nhầm nhau.
     */
    private String platformKey() {
        if (platformApiKey != null && !platformApiKey.isBlank()) {
            return platformApiKey;
        }
        if (platformProvider == null) {
            return "";
        }
        return providerEnvKeys.getOrDefault(platformProvider, "");
    }

    @Override
    public ResolvedProviderResponse resolve(UUID projectId, UUID userId, String purpose) {
        return resolve(projectId, userId, purpose, null, null);
    }

    @Override
    public ResolvedProviderResponse resolve(
            UUID projectId,
            UUID userId,
            String purpose,
            ProviderType requestedProvider,
            String requestedModel) {
        String normalizedPurpose = normalizePurpose(purpose);
        String providerKey = requestedProvider == null ? "" : requestedProvider.name();
        String modelKey = requestedModel == null ? "" : requestedModel.trim();
        CacheKey key = new CacheKey(projectId, userId, normalizedPurpose, providerKey, modelKey);
        CachedValue cached = cache.get(key);
        if (cached != null && cached.expiresAt().isAfter(Instant.now())) {
            return cached.value();
        }
        ResolvedProviderResponse resolved = doResolve(
                projectId, userId, normalizedPurpose, requestedProvider, modelKey);
        cache.put(key, new CachedValue(resolved, Instant.now().plus(cacheTtl)));
        return resolved;
    }

    @Override
    public List<ProviderType> availableProviders(UUID projectId, UUID userId) {
        LinkedHashSet<ProviderType> providers = new LinkedHashSet<>();
        if (projectId != null) {
            projectCredentialRepository.findByProjectIdOrderByProviderTypeAsc(projectId)
                    .forEach(credential -> providers.add(credential.getProviderType()));
        }
        if (userId != null && personalProvidersAllowed(projectId)) {
            userProviderRepository.findByUserIdOrderByProviderTypeAsc(userId)
                    .forEach(provider -> providers.add(provider.getProviderType()));
        }
        if (platformProvider != null && !platformKey().isBlank()) {
            providers.add(platformProvider);
        }
        // Key lẻ trong .env (OPENROUTER_API_KEY / GROQ_API_KEY / HF_TOKEN) cũng
        // là credential dùng được, kể cả khi chưa khai báo PLATFORM_PROVIDER.
        providers.addAll(providerEnvKeys.keySet());
        return List.copyOf(providers);
    }

    @Override
    public void invalidate(UUID projectId, UUID userId) {
        cache.entrySet().removeIf(entry -> {
            CacheKey key = entry.getKey();
            boolean projectMatches = projectId != null && projectId.equals(key.projectId());
            boolean userMatches = userId != null && userId.equals(key.userId());
            return projectMatches || userMatches;
        });
    }

    @Override
    public ResolvedProviderResponse resolveForModelDiscovery(
            UUID projectId, UUID userId, ProviderType provider) {
        if (provider == null) {
            throw new IllegalArgumentException("provider is required");
        }
        CacheKey key = new CacheKey(projectId, userId, "models", provider.name(), "");
        CachedValue cached = cache.get(key);
        if (cached != null && cached.expiresAt().isAfter(Instant.now())) {
            return cached.value();
        }
        Credential selected = collectCredentials(projectId, userId).stream()
                .filter(candidate -> candidate.provider() == provider)
                .findFirst()
                .orElseThrow(() -> new ServiceEntityNotFoundException(
                        "LLM provider is not configured: " + provider));
        ProviderEndpoint endpoint = endpoint(provider, selected.endpointCode());
        if (endpoint == null) {
            throw new IllegalStateException("Provider " + provider + " has no configured endpoint");
        }
        if (selected.apiKey() == null || selected.apiKey().isBlank()) {
            throw new IllegalStateException("Provider credential has no API key");
        }
        ResolvedProviderResponse response = new ResolvedProviderResponse(
                provider,
                label(provider),
                endpoint.name(),
                endpoint.getBaseUrl(),
                selected.model(),
                selected.apiKey(),
                "models",
                List.of("models"));
        cache.put(key, new CachedValue(response, Instant.now().plus(cacheTtl)));
        return response;
    }

    private List<Credential> collectCredentials(UUID projectId, UUID userId) {
        List<Credential> credentials = new ArrayList<>();
        if (projectId != null) {
            for (ProjectLlmCredential credential
                    : projectCredentialRepository.findByProjectIdOrderByProviderTypeAsc(projectId)) {
                credentials.add(new Credential(
                        credential.getProviderType(),
                        credential.getEndpointCode(),
                        credential.getModel(),
                        credential.getApiKey()));
            }
        }
        if (userId != null && personalProvidersAllowed(projectId)) {
            for (UserLlmProvider provider
                    : userProviderRepository.findByUserIdOrderByProviderTypeAsc(userId)) {
                credentials.add(new Credential(
                        provider.getProviderType(),
                        provider.getEndpointCode(),
                        provider.getModel(),
                        provider.getApiKey()));
            }
        }
        String envPlatformKey = platformKey();
        boolean platformAdded = false;
        if (platformProvider != null && !envPlatformKey.isBlank()) {
            credentials.add(new Credential(
                    platformProvider, platformEndpointCode, platformModel, envPlatformKey));
            platformAdded = true;
        }
        // Cho phép nhiều provider cùng tồn tại trong .env: provider nào có key
        // riêng thì cũng trở thành lựa chọn hợp lệ (sau platformProvider).
        for (Map.Entry<ProviderType, String> entry : providerEnvKeys.entrySet()) {
            if (platformAdded && entry.getKey() == platformProvider) {
                continue;
            }
            credentials.add(new Credential(entry.getKey(), null, null, entry.getValue()));
        }
        return credentials;
    }

    private ResolvedProviderResponse doResolve(
            UUID projectId,
            UUID userId,
            String purpose,
            ProviderType requestedProvider,
            String requestedModel) {
        List<Credential> credentials = collectCredentials(projectId, userId);

        Credential selected = null;
        if (requestedProvider != null) {
            selected = credentials.stream()
                    .filter(candidate -> candidate.provider() == requestedProvider)
                    .findFirst()
                    .orElse(null);
            if (selected == null) {
                throw new ServiceEntityNotFoundException(
                        "LLM provider is not configured: " + requestedProvider);
            }
        } else if (!credentials.isEmpty()) {
            selected = credentials.get(0);
        }

        if (selected == null) {
            log.debug("No provider credential configured for project={} user={}", projectId, userId);
            throw new ServiceEntityNotFoundException(
                    "No LLM provider is configured for this project or user");
        }

        String model = requestedModel != null && !requestedModel.isBlank()
                ? requestedModel.trim()
                : selected.model();
        return build(
                selected.provider(),
                selected.endpointCode(),
                model,
                selected.apiKey(),
                purpose);
    }

    private ResolvedProviderResponse build(
            ProviderType provider,
            String endpointCode,
            String storedModel,
            String apiKey,
            String purpose) {
        ProviderEndpoint endpoint = endpoint(provider, endpointCode);
        String model = PURPOSE_EMBEDDING.equals(purpose)
                ? ProviderModel.defaultEmbeddingModel(provider)
                : ProviderModel.resolveChatModel(provider, storedModel);
        if (model == null || model.isBlank()) {
            throw new IllegalStateException(
                    "Provider " + provider + " has no " + purpose + " model in the catalog");
        }
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException("Provider credential has no API key");
        }
        return new ResolvedProviderResponse(
                provider,
                label(provider),
                endpoint != null ? endpoint.name() : null,
                endpoint != null ? endpoint.getBaseUrl() : null,
                model,
                apiKey,
                purpose,
                PURPOSE_EMBEDDING.equals(purpose) ? List.of("embedding") : List.of("chat", "streaming"));
    }

    private boolean personalProvidersAllowed(UUID projectId) {
        if (projectId == null) {
            return true;
        }
        Optional<ProjectSetting> setting = projectSettingRepository.findByProjectId(projectId);
        return setting.map(ProjectSetting::isAllowPersonalProviders).orElse(true);
    }

    private ProviderEndpoint endpoint(ProviderType provider, String endpointCode) {
        if (endpointCode != null && !endpointCode.isBlank()) {
            ProviderEndpoint endpoint = ProviderEndpoint.fromCode(endpointCode);
            if (endpoint != null && endpoint.getProviderType().equals(provider.name())) {
                return endpoint;
            }
        }
        return Arrays.stream(ProviderEndpoint.values())
                .filter(candidate -> candidate.getProviderType().equals(provider.name()))
                .findFirst()
                .orElse(null);
    }

    private static String normalizePurpose(String purpose) {
        if (purpose == null || purpose.isBlank()) {
            return PURPOSE_CHAT;
        }
        String normalized = purpose.trim().toLowerCase();
        if (!PURPOSE_CHAT.equals(normalized) && !PURPOSE_EMBEDDING.equals(normalized)) {
            throw new IllegalArgumentException("purpose must be 'chat' or 'embedding'");
        }
        return normalized;
    }

    private static ProviderType parseProvider(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return ProviderType.valueOf(value.trim().toUpperCase());
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException("Unknown app.platform.provider: " + value, exception);
        }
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

    private record Credential(
            ProviderType provider,
            String endpointCode,
            String model,
            String apiKey) {
    }

    private record CacheKey(
            UUID projectId,
            UUID userId,
            String purpose,
            String provider,
            String model) {
    }

    private record CachedValue(ResolvedProviderResponse value, Instant expiresAt) {
    }
}
