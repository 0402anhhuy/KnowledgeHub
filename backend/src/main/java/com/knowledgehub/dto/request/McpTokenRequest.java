package com.knowledgehub.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.List;

public record McpTokenRequest(
        @NotBlank(message = "name is required")
        @Size(max = 120)
        String name,
        List<String> scopes) {
}
