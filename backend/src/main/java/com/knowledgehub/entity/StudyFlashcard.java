package com.knowledgehub.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/**
 * Thẻ ghi nhớ có lịch ôn tập lặp lại ngắt quãng (SM-2). Thẻ được lưu theo
 * workspace + người học để thống kê tiến độ và phần yếu theo tài liệu.
 */
@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(name = "study_flashcards")
public class StudyFlashcard {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @Column(name = "workspace_id", nullable = false)
    private UUID workspaceId;

    @Column(name = "session_id")
    private UUID sessionId;

    @Column(name = "owner_id", nullable = false)
    private UUID ownerId;

    @Column(name = "document_id", length = 64)
    private String documentId;

    @Column(name = "source_chunk_id", length = 128)
    private String sourceChunkId;

    @Column(name = "source_file", length = 255)
    private String sourceFile;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String question;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String answer;

    @Column(name = "ease_factor", nullable = false)
    private double easeFactor = 2.5;

    @Column(name = "interval_days", nullable = false)
    private double intervalDays = 0;

    @Column(nullable = false)
    private int repetitions = 0;

    @Column(nullable = false)
    private int lapses = 0;

    @Column(nullable = false)
    private boolean learned = false;

    @Column(name = "due_at", nullable = false)
    private Instant dueAt;

    @Column(name = "last_reviewed_at")
    private Instant lastReviewedAt;

    @Column(name = "last_rating", length = 16)
    private String lastRating;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (createdAt == null) createdAt = Instant.now();
        if (dueAt == null) dueAt = Instant.now();
    }
}
