package com.knowledgehub.service.impl;

import com.knowledgehub.dto.request.McpTokenRequest;
import com.knowledgehub.dto.response.McpTokenResponse;
import com.knowledgehub.entity.McpToken;
import com.knowledgehub.entity.User;
import com.knowledgehub.repository.McpTokenRepository;
import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import com.knowledgehub.service.interfaces.McpTokenService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
@Transactional
@RequiredArgsConstructor
public class McpTokenServiceImpl implements McpTokenService {

    public static final String TOKEN_PREFIX = "rhmcp_";
    private static final int PREFIX_LENGTH = 12;
    private static final Duration LAST_USED_THROTTLE = Duration.ofSeconds(60);
    private static final List<String> ALLOWED_SCOPES = List.of("read", "chat", "study", "sources:write");
    private static final List<String> DEFAULT_SCOPES = List.of("read", "chat", "study");

    private final McpTokenRepository tokenRepository;
    private final SecureRandom secureRandom = new SecureRandom();

    @Override
    public McpTokenResponse create(User owner, McpTokenRequest request) {
        if (owner == null || owner.getId() == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication is required");
        }
        String name = request == null || request.name() == null ? "" : request.name().trim();
        if (name.isEmpty()) {
            throw new IllegalArgumentException("name is required");
        }
        List<String> scopes = normalizeScopes(request.scopes());

        byte[] randomBytes = new byte[32];
        secureRandom.nextBytes(randomBytes);
        String rawToken = TOKEN_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes);

        McpToken token = new McpToken();
        token.setOwner(owner);
        token.setName(name);
        token.setTokenPrefix(rawToken.substring(0, Math.min(PREFIX_LENGTH, rawToken.length())));
        token.setTokenHash(hash(rawToken));
        token.setScopes(String.join(",", scopes));
        token = tokenRepository.save(token);

        return toResponse(token, rawToken);
    }

    @Override
    @Transactional(readOnly = true)
    public List<McpTokenResponse> list(User owner) {
        return tokenRepository.findByOwnerIdOrderByCreatedAtDesc(owner.getId())
                .stream()
                .map(token -> toResponse(token, null))
                .toList();
    }

    @Override
    public void revoke(User owner, UUID tokenId) {
        McpToken token = tokenRepository.findByIdAndOwnerId(tokenId, owner.getId())
                .orElseThrow(() -> new ServiceEntityNotFoundException("MCP token not found: " + tokenId));
        if (token.getRevokedAt() == null) {
            token.setRevokedAt(Instant.now());
            tokenRepository.save(token);
        }
    }

    @Override
    public Optional<TokenAuth> authenticate(String rawToken) {
        if (rawToken == null || !rawToken.startsWith(TOKEN_PREFIX)) return Optional.empty();
        Optional<McpToken> found = tokenRepository.findByTokenHash(hash(rawToken));
        if (found.isEmpty()) return Optional.empty();

        McpToken token = found.get();
        Instant now = Instant.now();
        if (token.getRevokedAt() != null) return Optional.empty();
        if (token.getExpiresAt() != null && token.getExpiresAt().isBefore(now)) return Optional.empty();
        User owner = token.getOwner();
        if (owner == null || !owner.isActive()) return Optional.empty();

        if (token.getLastUsedAt() == null
                || token.getLastUsedAt().isBefore(now.minus(LAST_USED_THROTTLE))) {
            token.setLastUsedAt(now);
            tokenRepository.save(token);
        }
        return Optional.of(new TokenAuth(owner, token.getId(), parseScopes(token.getScopes())));
    }

    private List<String> normalizeScopes(List<String> requested) {
        if (requested == null || requested.isEmpty()) return DEFAULT_SCOPES;
        Set<String> cleaned = new LinkedHashSet<>();
        for (String scope : requested) {
            if (scope == null) continue;
            String value = scope.trim().toLowerCase();
            if (value.isEmpty()) continue;
            if (!ALLOWED_SCOPES.contains(value)) {
                throw new IllegalArgumentException("Unsupported MCP scope: " + scope);
            }
            cleaned.add(value);
        }
        if (cleaned.isEmpty()) return DEFAULT_SCOPES;
        return new ArrayList<>(cleaned);
    }

    private static List<String> parseScopes(String scopes) {
        if (scopes == null || scopes.isBlank()) return DEFAULT_SCOPES;
        List<String> result = new ArrayList<>();
        for (String part : scopes.split(",")) {
            String value = part.trim().toLowerCase();
            if (!value.isEmpty() && ALLOWED_SCOPES.contains(value)) result.add(value);
        }
        return result;
    }

    private static McpTokenResponse toResponse(McpToken token, String rawToken) {
        return new McpTokenResponse(
                token.getId(),
                token.getName(),
                token.getTokenPrefix(),
                parseScopes(token.getScopes()),
                token.getLastUsedAt(),
                token.getExpiresAt(),
                token.getRevokedAt(),
                token.getCreatedAt(),
                rawToken);
    }

    private static String hash(String rawToken) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(rawToken.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }
}
