package com.knowledgehub.controller;

import com.knowledgehub.dto.response.WorkbenchSkillResponse;
import com.knowledgehub.rag.RagServiceClient;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Skills on disk (read by rag-service) for the composer "/" skill picker.
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/skills")
public class SkillController {

    private final RagServiceClient ragServiceClient;

    @GetMapping
    public ResponseEntity<List<WorkbenchSkillResponse>> listSkills() {
        return ResponseEntity.ok(ragServiceClient.listSkills());
    }
}
