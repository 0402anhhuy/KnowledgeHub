package com.knowledgehub.entity;

/**
 * Nhà cung cấp LLM mà người dùng có thể kết nối bằng API key cá nhân.
 */
public enum ProviderType {
    FPT_CLOUD,
    OPENAI,
    ANTHROPIC,
    GOOGLE,
    HUGGINGFACE,
    OPENROUTER,
    GROQ
}
