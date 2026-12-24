package com.knowledgehub.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/**
 * Kết quả một lượt làm bài kiểm tra. {@code details} là JSON danh sách câu trả
 * lời kèm documentId + đúng/sai để gộp vào báo cáo phần yếu.
 */
@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(name = "study_quiz_attempts")
public class StudyQuizAttempt {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "workspace_id", nullable = false)
    private UUID workspaceId;

    @Column(name = "session_id")
    private UUID sessionId;

    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;

    @Column(nullable = false)
    private int total;

    @Column(nullable = false)
    private int correct;

    @Column(nullable = false)
    private double score;

    @Column(columnDefinition = "TEXT")
    private String details;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (createdAt == null) createdAt = Instant.now();
    }
}
