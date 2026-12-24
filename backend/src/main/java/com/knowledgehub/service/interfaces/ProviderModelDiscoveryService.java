package com.knowledgehub.service.interfaces;

import com.knowledgehub.entity.ProviderType;

import java.util.List;

/**
 * Lấy danh sách model chat thật từ API của provider đang có credential.
 */
public interface ProviderModelDiscoveryService {

    record DiscoveredModel(String id, String label, int contextWindow) {
    }

    /**
     * Gọi API danh sách model của provider. Lỗi mạng/HTTP trả list rỗng để
     * tầng gọi fallback sang catalog tĩnh thay vì làm hỏng dropdown.
     */
    List<DiscoveredModel> discover(ProviderType provider, String apiKey, String baseUrl);
}
