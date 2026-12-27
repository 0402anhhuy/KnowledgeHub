package com.knowledgehub.entity;

public enum DocumentStatus {
    PENDING,
    UPLOADED,
    PROCESSING,
    READY,
    FAILED,
    /** Tài liệu cần OCR (PDF scan) trước khi dùng làm nguồn hỏi đáp. */
    NEEDS_OCR
}
