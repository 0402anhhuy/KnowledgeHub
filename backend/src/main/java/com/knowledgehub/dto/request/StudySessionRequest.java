package com.knowledgehub.dto.request;

import jakarta.validation.constraints.Size;

public record StudySessionRequest(
        @Size(max = 255) String title) {
}
