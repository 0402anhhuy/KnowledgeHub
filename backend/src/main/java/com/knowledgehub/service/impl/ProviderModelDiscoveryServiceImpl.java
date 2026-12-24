package com.knowledgehub.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.entity.ProviderType;
import com.knowledgehub.service.interfaces.ProviderModelDiscoveryService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * Gọi API {@code /models} của provider để lấy danh sách model chat thật.
 * Kết quả cache theo (provider, baseUrl, key hash) trong vài phút; mọi lỗi
 * mạng/HTTP đều trả list rỗng để controller fallback về catalog tĩnh.
 */
@Service
public class ProviderModelDiscoveryServiceImpl implements ProviderModelDiscoveryService {

    private static final Logger log = LoggerFactory.getLogger(ProviderModelDiscoveryServiceImpl.class);
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(6);
    private static final Duration CACHE_TTL = Duration.ofMinutes(5);
    private static final String OPENROUTER_FREE_ROUTER = "openrouter/free";

    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final Clock clock;
    private final ConcurrentMap<String, CachedModels> cache = new ConcurrentHashMap<>();

    @Autowired
    public ProviderModelDiscoveryServiceImpl(ObjectMapper objectMapper) {
        this(
                objectMapper,
                HttpClient.newBuilder().connectTimeout(REQUEST_TIMEOUT).build(),
                Clock.systemUTC());
    }

    ProviderModelDiscoveryServiceImpl(ObjectMapper objectMapper, HttpClient httpClient, Clock clock) {
        this.objectMapper = objectMapper;
        this.httpClient = httpClient;
        this.clock = clock;
    }

    @Override
    public List<DiscoveredModel> discover(ProviderType provider, String apiKey, String baseUrl) {
        if (provider == null || baseUrl == null || baseUrl.isBlank()) {
            return List.of();
        }
        String normalizedBaseUrl = baseUrl.trim().replaceAll("/+$", "");
        String cacheKey = provider.name() + "|" + normalizedBaseUrl + "|" + fingerprint(apiKey);
        Instant now = clock.instant();
        CachedModels cached = cache.get(cacheKey);
        if (cached != null && cached.expiresAt().isAfter(now)) {
            return cached.models();
        }

        List<DiscoveredModel> models;
        try {
            models = fetch(provider, apiKey == null ? "" : apiKey.trim(), normalizedBaseUrl);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            log.warn("provider_model_discovery_interrupted provider={}", provider);
            return List.of();
        } catch (IOException | RuntimeException exception) {
            log.warn(
                    "provider_model_discovery_failed provider={} error={}",
                    provider,
                    exception.getClass().getSimpleName());
            return List.of();
        }

        if (!models.isEmpty()) {
            cache.put(cacheKey, new CachedModels(List.copyOf(models), now.plus(CACHE_TTL)));
        }
        return models;
    }

    private List<DiscoveredModel> fetch(ProviderType provider, String apiKey, String baseUrl)
            throws IOException, InterruptedException {
        return switch (provider) {
            case OPENAI -> fetchOpenAiCompatible(provider, apiKey, baseUrl, true);
            case GROQ, HUGGINGFACE, FPT_CLOUD -> fetchOpenAiCompatible(provider, apiKey, baseUrl, false);
            case OPENROUTER -> fetchOpenRouter(provider, apiKey, baseUrl);
            case ANTHROPIC -> fetchAnthropic(provider, apiKey, baseUrl);
            case GOOGLE -> fetchGemini(provider, apiKey, baseUrl);
        };
    }

    private List<DiscoveredModel> fetchOpenAiCompatible(
            ProviderType provider, String apiKey, String baseUrl, boolean filterChatModels)
            throws IOException, InterruptedException {
        HttpRequest.Builder builder = requestBuilder(baseUrl + "/models");
        if (!apiKey.isBlank()) {
            builder.header("Authorization", "Bearer " + apiKey);
        }
        JsonNode root = getJson(provider, builder.GET().build());
        if (root == null) {
            return List.of();
        }

        List<DiscoveredModel> models = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        JsonNode data = root.path("data");
        if (data.isArray()) {
            for (JsonNode entry : data) {
                String id = entry.path("id").asText("").trim();
                if (id.isEmpty() || !seen.add(id)) {
                    continue;
                }
                if (filterChatModels && !looksLikeChatModel(id)) {
                    continue;
                }
                if (provider == ProviderType.HUGGINGFACE && !isTextChat(entry)) {
                    continue;
                }
                String label = entry.path("name").asText("").trim();
                if (label.isEmpty()) {
                    label = id;
                }
                int contextWindow = firstPositiveInt(
                        entry, "context_length", "context_window", "max_context_window");
                if (contextWindow == 0) {
                    contextWindow = maxProviderContext(entry);
                }
                models.add(new DiscoveredModel(id, label, contextWindow));
            }
        }
        return models;
    }

    private List<DiscoveredModel> fetchOpenRouter(ProviderType provider, String apiKey, String baseUrl)
            throws IOException, InterruptedException {
        HttpRequest.Builder builder = requestBuilder(baseUrl + "/models");
        if (!apiKey.isBlank()) {
            builder.header("Authorization", "Bearer " + apiKey);
        }
        JsonNode root = getJson(provider, builder.GET().build());
        if (root == null) {
            return List.of();
        }

        List<DiscoveredModel> models = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        models.add(new DiscoveredModel(OPENROUTER_FREE_ROUTER, "OpenRouter Free Models Router", 200_000));
        seen.add(OPENROUTER_FREE_ROUTER);

        JsonNode data = root.path("data");
        if (data.isArray()) {
            for (JsonNode entry : data) {
                String id = entry.path("id").asText("").trim();
                if (id.isEmpty() || seen.contains(id) || !isFreeModel(entry) || !isTextChat(entry)) {
                    continue;
                }
                seen.add(id);
                String label = entry.path("name").asText("").trim();
                if (label.isEmpty()) {
                    label = id;
                }
                int contextWindow = firstPositiveInt(entry, "context_length");
                models.add(new DiscoveredModel(id, label, contextWindow));
            }
        }
        return models;
    }

    private List<DiscoveredModel> fetchAnthropic(ProviderType provider, String apiKey, String baseUrl)
            throws IOException, InterruptedException {
        HttpRequest request = requestBuilder(baseUrl + "/models?limit=1000")
                .header("x-api-key", apiKey)
                .header("anthropic-version", "2023-06-01")
                .GET()
                .build();
        JsonNode root = getJson(provider, request);
        if (root == null) {
            return List.of();
        }

        List<DiscoveredModel> models = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        JsonNode data = root.path("data");
        if (data.isArray()) {
            for (JsonNode entry : data) {
                String id = entry.path("id").asText("").trim();
                if (id.isEmpty() || !seen.add(id)) {
                    continue;
                }
                String label = entry.path("display_name").asText("").trim();
                if (label.isEmpty()) {
                    label = id;
                }
                int contextWindow = firstPositiveInt(entry, "context_window", "max_input_tokens");
                models.add(new DiscoveredModel(id, label, contextWindow));
            }
        }
        return models;
    }

    private List<DiscoveredModel> fetchGemini(ProviderType provider, String apiKey, String baseUrl)
            throws IOException, InterruptedException {
        HttpRequest request = requestBuilder(baseUrl + "/models")
                .header("x-goog-api-key", apiKey)
                .GET()
                .build();
        JsonNode root = getJson(provider, request);
        if (root == null) {
            return List.of();
        }

        List<DiscoveredModel> models = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        JsonNode entries = root.path("models");
        if (entries.isArray()) {
            for (JsonNode entry : entries) {
                String name = entry.path("name").asText("").trim();
                String id = name.startsWith("models/") ? name.substring("models/".length()) : name;
                if (id.isEmpty() || !seen.add(id) || !supportsGenerateContent(entry)) {
                    continue;
                }
                String label = entry.path("displayName").asText("").trim();
                if (label.isEmpty()) {
                    label = id;
                }
                int contextWindow = firstPositiveInt(entry, "inputTokenLimit");
                models.add(new DiscoveredModel(id, label, contextWindow));
            }
        }
        return models;
    }

    private HttpRequest.Builder requestBuilder(String url) {
        return HttpRequest.newBuilder(URI.create(url))
                .timeout(REQUEST_TIMEOUT)
                .header("Accept", "application/json");
    }

    private JsonNode getJson(ProviderType provider, HttpRequest request)
            throws IOException, InterruptedException {
        HttpResponse<String> response =
                httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        if (response.statusCode() != 200) {
            log.warn(
                    "provider_model_discovery_http_error provider={} status={}",
                    provider,
                    response.statusCode());
            return null;
        }
        return objectMapper.readTree(response.body());
    }

    private static boolean looksLikeChatModel(String id) {
        String lower = id.toLowerCase(Locale.ROOT);
        return !(lower.contains("embedding")
                || lower.contains("moderation")
                || lower.contains("whisper")
                || lower.contains("tts")
                || lower.contains("dall-e")
                || lower.contains("audio")
                || lower.contains("realtime")
                || lower.contains("transcribe")
                || lower.contains("image")
                || lower.contains("sora"));
    }

    private static boolean isFreeModel(JsonNode entry) {
        JsonNode pricing = entry.path("pricing");
        if (!pricing.isObject()) {
            return false;
        }
        JsonNode prompt = pricing.path("prompt");
        JsonNode completion = pricing.path("completion");
        if (prompt.isMissingNode() || completion.isMissingNode()) {
            return false;
        }
        try {
            return Double.parseDouble(prompt.asText()) == 0.0
                    && Double.parseDouble(completion.asText()) == 0.0;
        } catch (NumberFormatException exception) {
            return false;
        }
    }

    private static boolean isTextChat(JsonNode entry) {
        JsonNode architecture = entry.path("architecture");
        if (!architecture.isObject()) {
            return true;
        }
        JsonNode outputs = architecture.path("output_modalities");
        if (outputs.isArray() && !outputs.isEmpty()) {
            for (JsonNode modality : outputs) {
                if (!"text".equals(modality.asText())) {
                    return false;
                }
            }
        }
        JsonNode inputs = architecture.path("input_modalities");
        if (inputs.isArray() && !inputs.isEmpty()) {
            for (JsonNode modality : inputs) {
                if ("text".equals(modality.asText())) {
                    return true;
                }
            }
            return false;
        }
        return true;
    }

    private static boolean supportsGenerateContent(JsonNode entry) {
        JsonNode methods = entry.path("supportedGenerationMethods");
        if (!methods.isArray() || methods.isEmpty()) {
            return true;
        }
        for (JsonNode method : methods) {
            if ("generateContent".equals(method.asText())) {
                return true;
            }
        }
        return false;
    }

    private static int maxProviderContext(JsonNode entry) {
        JsonNode providers = entry.path("providers");
        if (!providers.isArray()) {
            return 0;
        }
        int max = 0;
        for (JsonNode provider : providers) {
            int context = firstPositiveInt(provider, "context_length", "context_window");
            if (context > max) {
                max = context;
            }
        }
        return max;
    }

    private static int firstPositiveInt(JsonNode entry, String... fields) {
        for (String field : fields) {
            JsonNode value = entry.path(field);
            if (value.isNumber() && value.asInt() > 0) {
                return value.asInt();
            }
        }
        return 0;
    }

    private static String fingerprint(String apiKey) {
        if (apiKey == null || apiKey.isBlank()) {
            return "none";
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(apiKey.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is not available", exception);
        }
    }

    private record CachedModels(List<DiscoveredModel> models, Instant expiresAt) {
    }
}
