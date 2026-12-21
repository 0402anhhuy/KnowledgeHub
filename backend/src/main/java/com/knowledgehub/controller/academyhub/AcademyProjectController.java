package com.knowledgehub.controller.academyhub;

import com.knowledgehub.dto.request.AcademyProjectCreateRequest;
import com.knowledgehub.dto.request.AcademyProjectUpdateRequest;
import com.knowledgehub.dto.response.AcademyProjectResponse;
import com.knowledgehub.entity.User;
import com.knowledgehub.service.interfaces.AcademyProjectService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * Project (notebook) của Academy Hub.
 *
 * <p>
 * Mỗi project tương ứng một workspace {@code hub = ACADEMY}; mọi tab Academy
 * nhận {@code projectId} này làm workspaceId để cô lập tài liệu/chat/quiz.
 * </p>
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/academy/projects")
public class AcademyProjectController {

    private final AcademyProjectService academyProjectService;

    @GetMapping
    public ResponseEntity<List<AcademyProjectResponse>> list(
            @AuthenticationPrincipal User user,
            @RequestParam(defaultValue = "false") boolean includeArchived) {
        return ResponseEntity.ok(academyProjectService.list(user.getId(), includeArchived));
    }

    @GetMapping("/{projectId}")
    public ResponseEntity<AcademyProjectResponse> get(
            @AuthenticationPrincipal User user,
            @PathVariable UUID projectId) {
        return ResponseEntity.ok(academyProjectService.get(user.getId(), projectId));
    }

    @PostMapping
    public ResponseEntity<AcademyProjectResponse> create(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody AcademyProjectCreateRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(academyProjectService.create(user.getId(), request));
    }

    @PatchMapping("/{projectId}")
    public ResponseEntity<AcademyProjectResponse> update(
            @AuthenticationPrincipal User user,
            @PathVariable UUID projectId,
            @Valid @RequestBody AcademyProjectUpdateRequest request) {
        return ResponseEntity.ok(academyProjectService.update(user.getId(), projectId, request));
    }

    @PostMapping("/{projectId}/archive")
    public ResponseEntity<Void> archive(
            @AuthenticationPrincipal User user,
            @PathVariable UUID projectId,
            @RequestParam(defaultValue = "true") boolean archived) {
        academyProjectService.setArchived(user.getId(), projectId, archived);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{projectId}")
    public ResponseEntity<Void> delete(
            @AuthenticationPrincipal User user,
            @PathVariable UUID projectId) {
        academyProjectService.delete(user.getId(), projectId);
        return ResponseEntity.noContent().build();
    }
}
