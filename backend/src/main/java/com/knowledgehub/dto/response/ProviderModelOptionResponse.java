package com.knowledgehub.dto.response;

import com.knowledgehub.entity.ProviderType;

/**
 * Một model chat có thể chọn trong khung chat, thuộc provider đã cấu hình.
 */
public record ProviderModelOptionResponse(
        ProviderType provider,
        String providerLabel,
        String model,
        String label,
        int contextWindow,
        boolean defaultModel) {
}
