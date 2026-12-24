package com.knowledgehub.controller;

import com.knowledgehub.dto.request.StudyMessageRequest;
import com.knowledgehub.dto.request.StudyNoteRequest;
import com.knowledgehub.dto.request.StudySearchRequest;
import com.knowledgehub.dto.request.StudySessionRequest;
import com.knowledgehub.dto.request.StudySourceRequest;
import com.knowledgehub.dto.request.StudyStudioRequest;
import com.knowledgehub.dto.response.StudySessionSummaryResponse;
import com.knowledgehub.dto.response.StudyWorkspaceResponse;
import com.knowledgehub.entity.User;
import com.knowledgehub.rag.RagWorkspaceAccess;
import com.knowledgehub.service.interfaces.StudyService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Notebook học tập của một Academy Project (tab Chat).
 *
 * <p>
 * Mọi endpoint đều trả về toàn bộ {@link StudyWorkspaceResponse} để FE cập nhật
 * một lần; session/nguồn phải thuộc đúng project đang mở.
 * </p>
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/study")
public class StudyController {

    private final StudyService studyService;
    private final RagWorkspaceAccess workspaceAccess;

    @GetMapping("/tools")
    public ResponseEntity<List<StudyWorkspaceResponse.StudioTool>> listTools() {
        return ResponseEntity.ok(studyService.listTools());
    }

    /**
     * Mở notebook. sessionId bỏ trống thì BE chọn conversation mới nhất của
     * project (tạo mới nếu chưa có).
     */
    @GetMapping
    public ResponseEntity<StudyWorkspaceResponse> getWorkspace(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId,
            @RequestParam(required = false) UUID sessionId) {
        workspaceAccess.requireReadAccess(user.getId(), workspaceId, List.of());
        return ResponseEntity.ok(studyService.getWorkspace(user.getId(), workspaceId, sessionId));
    }

    @GetMapping("/sessions")
    public ResponseEntity<List<StudySessionSummaryResponse>> listSessions(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId) {
        return ResponseEntity.ok(studyService.listSessions(user.getId(), workspaceId));
    }

    /**
     * Tìm đoạn tài liệu liên quan trong notebook — dùng cho MCP server và tìm
     * kiếm nguồn (không tạo session, không ghi dữ liệu).
     */
    @PostMapping("/search")
    public ResponseEntity<Map<String, Object>> searchSources(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody StudySearchRequest request) {
        return ResponseEntity.ok(studyService.searchSources(user.getId(), request));
    }

    @PostMapping("/sessions")
    public ResponseEntity<StudyWorkspaceResponse> createSession(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId,
            @RequestBody(required = false) StudySessionRequest request) {
        String title = request == null ? null : request.title();
        return ResponseEntity.ok(studyService.createSession(user.getId(), workspaceId, title));
    }

    @PatchMapping("/sessions/{sessionId}")
    public ResponseEntity<StudyWorkspaceResponse> renameSession(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @Valid @RequestBody StudySessionRequest request) {
        return ResponseEntity.ok(
                studyService.renameSession(user.getId(), sessionId, request.title()));
    }

    @DeleteMapping("/sessions/{sessionId}")
    public ResponseEntity<Void> deleteSession(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId) {
        studyService.deleteSession(user.getId(), sessionId);
        return ResponseEntity.noContent().build();
    }

    // --------------------------------------------------------------- sources
    @PostMapping("/sessions/{sessionId}/sources")
    public ResponseEntity<StudyWorkspaceResponse> addSource(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @RequestBody StudySourceRequest request) {
        return ResponseEntity.ok(studyService.addSource(user.getId(), sessionId, request));
    }

    @DeleteMapping("/sessions/{sessionId}/sources/{attachmentId}")
    public ResponseEntity<StudyWorkspaceResponse> removeSource(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @PathVariable UUID attachmentId) {
        return ResponseEntity.ok(
                studyService.removeSource(user.getId(), sessionId, attachmentId));
    }

    @PatchMapping("/sessions/{sessionId}/sources/{attachmentId}")
    public ResponseEntity<StudyWorkspaceResponse> setSourceChecked(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @PathVariable UUID attachmentId,
            @RequestParam boolean checked) {
        return ResponseEntity.ok(
                studyService.setSourceChecked(user.getId(), sessionId, attachmentId, checked));
    }

    @PatchMapping("/sessions/{sessionId}/sources/select-all")
    public ResponseEntity<StudyWorkspaceResponse> setAllSourcesChecked(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @RequestParam boolean checked) {
        return ResponseEntity.ok(
                studyService.setAllSourcesChecked(user.getId(), sessionId, checked));
    }

    // -------------------------------------------------------------- messages
    @PostMapping("/sessions/{sessionId}/messages")
    public ResponseEntity<StudyWorkspaceResponse> sendMessage(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @Valid @RequestBody StudyMessageRequest request) {
        return ResponseEntity.ok(studyService.sendMessage(user.getId(), sessionId, request));
    }

    @PatchMapping("/sessions/{sessionId}/messages/{messageId}/feedback")
    public ResponseEntity<StudyWorkspaceResponse> setMessageFeedback(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @PathVariable UUID messageId,
            @RequestBody(required = false) StudyMessageFeedbackRequest request) {
        String rating = request == null ? null : request.rating();
        return ResponseEntity.ok(
                studyService.setMessageFeedback(user.getId(), sessionId, messageId, rating));
    }

    public record StudyMessageFeedbackRequest(String rating) {}

    // ------------------------------------------------------- learning / study
    @PostMapping("/sessions/{sessionId}/flashcards/generate")
    public ResponseEntity<List<java.util.Map<String, Object>>> generateFlashcards(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId) {
        return ResponseEntity.ok(studyService.generateFlashcards(user.getId(), sessionId));
    }

    @GetMapping("/flashcards")
    public ResponseEntity<List<java.util.Map<String, Object>>> listFlashcards(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId,
            @RequestParam(defaultValue = "true") boolean dueOnly) {
        return ResponseEntity.ok(studyService.listFlashcards(user.getId(), workspaceId, dueOnly));
    }

    @PostMapping("/flashcards/{cardId}/review")
    public ResponseEntity<java.util.Map<String, Object>> reviewFlashcard(
            @AuthenticationPrincipal User user,
            @PathVariable UUID cardId,
            @RequestBody(required = false) FlashcardReviewRequest request) {
        String rating = request == null ? "good" : request.rating();
        return ResponseEntity.ok(studyService.reviewFlashcard(user.getId(), cardId, rating));
    }

    @PatchMapping("/flashcards/{cardId}/learned")
    public ResponseEntity<java.util.Map<String, Object>> setFlashcardLearned(
            @AuthenticationPrincipal User user,
            @PathVariable UUID cardId,
            @RequestParam boolean learned) {
        return ResponseEntity.ok(studyService.setFlashcardLearned(user.getId(), cardId, learned));
    }

    @PostMapping("/sessions/{sessionId}/quiz/generate")
    public ResponseEntity<List<java.util.Map<String, Object>>> generateQuiz(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId) {
        return ResponseEntity.ok(studyService.generateQuiz(user.getId(), sessionId));
    }

    @PostMapping("/quizzes/submit")
    public ResponseEntity<java.util.Map<String, Object>> submitQuiz(
            @AuthenticationPrincipal User user,
            @RequestBody QuizSubmitRequest request) {
        return ResponseEntity.ok(studyService.submitQuiz(
                user.getId(), request.workspaceId(), request.sessionId(), request.items()));
    }

    @GetMapping("/progress")
    public ResponseEntity<java.util.Map<String, Object>> getProgress(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId) {
        return ResponseEntity.ok(studyService.getProgress(user.getId(), workspaceId));
    }

    @PostMapping("/sessions/{sessionId}/compare")
    public ResponseEntity<java.util.Map<String, Object>> compareDocuments(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId) {
        return ResponseEntity.ok(studyService.compareDocuments(user.getId(), sessionId));
    }

    public record FlashcardReviewRequest(String rating) {}

    public record QuizSubmitRequest(
            @jakarta.validation.constraints.NotNull UUID workspaceId,
            UUID sessionId,
            List<java.util.Map<String, Object>> items) {}

    @PostMapping("/sessions/{sessionId}/studio")
    public ResponseEntity<StudyWorkspaceResponse> runTool(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @Valid @RequestBody StudyStudioRequest request) {
        return ResponseEntity.ok(studyService.runTool(user.getId(), sessionId, request));
    }

    // ----------------------------------------------------------------- notes
    @PostMapping("/notes")
    public ResponseEntity<StudyWorkspaceResponse> addNote(
            @AuthenticationPrincipal User user,
            @RequestParam(required = false) UUID sessionId,
            @Valid @RequestBody StudyNoteRequest request) {
        return ResponseEntity.ok(studyService.addNote(user.getId(), sessionId, request));
    }

    @DeleteMapping("/sessions/{sessionId}/notes/{noteId}")
    public ResponseEntity<StudyWorkspaceResponse> deleteNote(
            @AuthenticationPrincipal User user,
            @PathVariable UUID sessionId,
            @PathVariable UUID noteId) {
        return ResponseEntity.ok(studyService.deleteNote(user.getId(), sessionId, noteId));
    }
}
