package com.knowledgehub.repository;

import com.knowledgehub.entity.StudyFlashcard;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudyFlashcardRepository extends JpaRepository<StudyFlashcard, UUID> {
    List<StudyFlashcard> findByWorkspaceIdAndOwnerIdOrderByDueAtAsc(UUID workspaceId, UUID ownerId);
}
