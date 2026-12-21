package com.knowledgehub.repository;

import com.knowledgehub.entity.Workspace;
import com.knowledgehub.entity.WorkspaceHub;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface WorkspaceRepository extends JpaRepository<Workspace, UUID> {
    List<Workspace> findByOwnerIdOrderByCreatedAtDesc(UUID ownerId);

    List<Workspace> findByOwnerId(UUID ownerId);

    List<Workspace> findByOwnerIdAndHubOrderByPinnedDescUpdatedAtDesc(UUID ownerId, WorkspaceHub hub);

    List<Workspace> findByOwnerIdAndHubAndArchivedFalseOrderByPinnedDescUpdatedAtDesc(
            UUID ownerId, WorkspaceHub hub);

    List<Workspace> findByOwnerIdAndHubAndArchivedOrderByUpdatedAtDesc(
            UUID ownerId, WorkspaceHub hub, boolean archived);

    long countByOwnerIdAndHub(UUID ownerId, WorkspaceHub hub);
}
