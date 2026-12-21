package com.knowledgehub.entity;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.util.UUID;

/**
 * Công cụ Studio của tab Conversations (Academy Hub).
 *
 * <p>
 * Catalog được lưu trong DB (thay cho list hardcode trước đây) để có thể thêm /
 * chỉnh tool, prompt và icon mà không phải build lại. FE lấy danh sách qua
 * {@code GET /api/study/tools}.
 * </p>
 */
@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(
        name = "study_tools",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_study_tool_code",
                columnNames = "code"))
public class StudyTool {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    /**
     * Mã tool, khớp {@code activeSubTool} của AcademyHub và request chạy tool
     * (summary, flashcards, quiz, mindmap, presentation, datatable).
     */
    @Column(nullable = false, length = 64)
    private String code;

    @Column(nullable = false, length = 160)
    private String label;

    /**
     * Tên icon để FE map sang Lucide: file-text | layers | list-checks | network
     * | presentation | table.
     */
    @Column(nullable = false, length = 64)
    private String icon;

    /** Accent color của tile: blue | amber | green | purple | rose | teal. */
    @Column(nullable = false, length = 32)
    private String color;

    /**
     * Prompt gửi sang RAG service khi chạy tool.
     */
    @Column(columnDefinition = "TEXT")
    private String prompt;

    @Column(name = "sort_order", nullable = false)
    private int sortOrder;

    @Column(nullable = false)
    private boolean active = true;
}
