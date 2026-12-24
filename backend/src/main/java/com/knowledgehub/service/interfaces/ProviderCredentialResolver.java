package com.knowledgehub.service.interfaces;

import com.knowledgehub.dto.response.ResolvedProviderResponse;
import com.knowledgehub.entity.ProviderType;

import java.util.List;
import java.util.UUID;

/**
 * Chọn provider/model/key theo thứ tự project → user → platform.
 */
public interface ProviderCredentialResolver {

    ResolvedProviderResponse resolve(UUID projectId, UUID userId, String purpose);

    /**
     * Resolve credential theo provider/model client chọn; null → giữ thứ tự mặc định.
     */
    ResolvedProviderResponse resolve(
            UUID projectId,
            UUID userId,
            String purpose,
            ProviderType requestedProvider,
            String requestedModel);

    /**
     * Các provider hiện có credential dùng được cho user/project này.
     */
    List<ProviderType> availableProviders(UUID projectId, UUID userId);

    /**
     * Trả credential (key + endpoint) đang dùng cho provider mà không cần
     * model catalog, phục vụ việc gọi API danh sách model của provider.
     */
    ResolvedProviderResponse resolveForModelDiscovery(UUID projectId, UUID userId, ProviderType provider);

    void invalidate(UUID projectId, UUID userId);
}
