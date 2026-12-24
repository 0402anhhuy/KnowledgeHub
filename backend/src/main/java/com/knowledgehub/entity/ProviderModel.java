package com.knowledgehub.entity;

import java.util.Arrays;
import java.util.List;
import java.util.Optional;

/**
 * Catalog model tĩnh cho từng provider. DB chỉ lưu model id; catalog cung cấp
 * nhãn, context window và default để UI/Resolver dùng thống nhất.
 */
public enum ProviderModel {
    // Placeholder duy nhất cho model Hugging Face; đổi id ở đây hoặc override bằng PLATFORM_MODEL.
    HUGGINGFACE_PLACEHOLDER(
            ProviderType.HUGGINGFACE,
            "Qwen/Qwen4-35B-A3B",
            "Qwen4 35B A3B",
            Kind.CHAT,
            128_000,
            true),
    // Router tự chọn model :free đang hoạt động; rag-service dò slug cụ thể từ
    // https://openrouter.ai/api/v1/models nếu cấu hình là alias này.
    OPENROUTER_FREE_ROUTER(
            ProviderType.OPENROUTER,
            "openrouter/free",
            "OpenRouter Free Models Router",
            Kind.CHAT,
            200_000,
            true),
    // Model mặc định của Groq (free tier có rate limit); có thể đổi sang model
    // Groq khác bằng cách truyền model khi chat/PUT provider.
    GROQ_LLAMA_3_3_70B(
            ProviderType.GROQ,
            "llama-3.3-70b-versatile",
            "Llama 3.3 70B Versatile",
            Kind.CHAT,
            131_072,
            true);

    public enum Kind {
        CHAT,
        EMBEDDING
    }

    private final ProviderType provider;
    private final String id;
    private final String label;
    private final Kind kind;
    private final int contextWindow;
    private final boolean defaultModel;

    ProviderModel(
            ProviderType provider,
            String id,
            String label,
            Kind kind,
            int contextWindow,
            boolean defaultModel) {
        this.provider = provider;
        this.id = id;
        this.label = label;
        this.kind = kind;
        this.contextWindow = contextWindow;
        this.defaultModel = defaultModel;
    }

    public ProviderType getProvider() {
        return provider;
    }

    public String getId() {
        return id;
    }

    public String getLabel() {
        return label;
    }

    public Kind getKind() {
        return kind;
    }

    public int getContextWindow() {
        return contextWindow;
    }

    public boolean isDefaultModel() {
        return defaultModel;
    }

    public static List<ProviderModel> forProvider(ProviderType provider, Kind kind) {
        return Arrays.stream(values())
                .filter(model -> model.provider == provider && model.kind == kind)
                .toList();
    }

    public static List<ProviderModel> forProvider(ProviderType provider) {
        return Arrays.stream(values())
                .filter(model -> model.provider == provider)
                .toList();
    }

    public static Optional<ProviderModel> find(ProviderType provider, String modelId) {
        if (provider == null || modelId == null || modelId.isBlank()) {
            return Optional.empty();
        }
        String normalized = modelId.trim();
        return Arrays.stream(values())
                .filter(model -> model.provider == provider && model.id.equalsIgnoreCase(normalized))
                .findFirst();
    }

    public static String defaultChatModel(ProviderType provider) {
        return Arrays.stream(values())
                .filter(model -> model.provider == provider && model.kind == Kind.CHAT && model.defaultModel)
                .map(ProviderModel::getId)
                .findFirst()
                .orElse(null);
    }

    public static String defaultEmbeddingModel(ProviderType provider) {
        return Arrays.stream(values())
                .filter(model -> model.provider == provider && model.kind == Kind.EMBEDDING && model.defaultModel)
                .map(ProviderModel::getId)
                .findFirst()
                .orElse(null);
    }

    /**
     * Model do client gửi lên: bỏ trống → default; có giá trị lạ vẫn được chấp
     * nhận (deployment có thể dùng model mới trước khi cập nhật catalog).
     */
    public static String resolveChatModel(ProviderType provider, String requested) {
        if (requested != null && !requested.isBlank()) {
            return requested.trim();
        }
        return defaultChatModel(provider);
    }
}
