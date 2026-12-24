package com.knowledgehub.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(name = "chat_messages")
public class ChatMessage {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    @ManyToOne(optional = false)
    @JoinColumn(name = "session_id", nullable = false)
    private ChatSession session;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private MessageRole role;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String content;

    @Column(columnDefinition = "TEXT")
    private String sources;

    /**
     * Agent trace (thinking / tool / text parts) as JSON so the Stream and Graph
     * views can replay the real run after a reload. Null for classic RAG messages.
     */
    @Column(columnDefinition = "TEXT")
    private String parts;

    /**
     * Phản hồi của người học về câu trả lời AI: "up" | "down" | null. Dùng làm
     * bộ test đánh giá chất lượng RAG.
     */
    @Column(length = 16)
    private String feedback;

    @Column(name = "token_count", nullable = false)
    private long tokenCount;

    @Column(name = "cost", nullable = false)
    private double cost;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @PrePersist
    void onCreate() { createdAt = Instant.now(); }
}
