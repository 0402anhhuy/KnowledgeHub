package com.knowledgehub.repository;

import com.knowledgehub.entity.StudyQuizAttempt;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudyQuizAttemptRepository extends JpaRepository<StudyQuizAttempt, UUID> {
    List<StudyQuizAttempt> findByWorkspaceIdAndOwnerIdOrderByCreatedAtDesc(UUID workspaceId, UUID ownerId);
}
