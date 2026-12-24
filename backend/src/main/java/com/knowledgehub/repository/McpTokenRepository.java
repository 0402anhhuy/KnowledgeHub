package com.knowledgehub.repository;

import com.knowledgehub.entity.McpToken;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface McpTokenRepository extends JpaRepository<McpToken, UUID> {
    Optional<McpToken> findByTokenHash(String tokenHash);

    List<McpToken> findByOwnerIdOrderByCreatedAtDesc(UUID ownerId);

    Optional<McpToken> findByIdAndOwnerId(UUID id, UUID ownerId);
}
