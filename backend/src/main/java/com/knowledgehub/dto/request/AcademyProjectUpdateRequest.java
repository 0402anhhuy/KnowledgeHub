package com.knowledgehub.dto.request;

import jakarta.validation.constraints.Size;

public record AcademyProjectUpdateRequest(
        @Size(max = 150) String name,
        @Size(max = 2000) String description,
        @Size(max = 40) String iconKey,
        @Size(max = 20) String color,
        Boolean pinned,
        Boolean archived) {
}
