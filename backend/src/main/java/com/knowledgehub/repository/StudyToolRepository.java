package com.knowledgehub.repository;

import com.knowledgehub.entity.StudyTool;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface StudyToolRepository extends JpaRepository<StudyTool, UUID> {

    List<StudyTool> findByActiveTrueOrderBySortOrderAsc();

    Optional<StudyTool> findByCodeIgnoreCase(String code);
}
