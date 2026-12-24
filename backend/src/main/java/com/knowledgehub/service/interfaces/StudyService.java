package com.knowledgehub.service.interfaces;

import com.knowledgehub.dto.request.StudyMessageRequest;
import com.knowledgehub.dto.request.StudyNoteRequest;
import com.knowledgehub.dto.request.StudySearchRequest;
import com.knowledgehub.dto.request.StudySourceRequest;
import com.knowledgehub.dto.request.StudyStudioRequest;
import com.knowledgehub.dto.response.StudySessionSummaryResponse;
import com.knowledgehub.dto.response.StudyWorkspaceResponse;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Notebook học tập của tab Conversations (Academy Hub): nguồn tài liệu, tin
 * nhắn, ghi chú và công cụ Studio.
 */
public interface StudyService {

    /**
     * Catalog Studio tool đang bật (đọc từ DB).
     */
    List<StudyWorkspaceResponse.StudioTool> listTools();

    /**
     * Dữ liệu notebook của workspace. Nếu sessionId null, BE tự chọn
     * conversation mới nhất của owner trong workspace (hoặc tạo mới khi chưa
     * có).
     */
    StudyWorkspaceResponse getWorkspace(UUID ownerId, UUID workspaceId, UUID sessionId);

    List<StudySessionSummaryResponse> listSessions(UUID ownerId, UUID workspaceId);

    StudyWorkspaceResponse createSession(UUID ownerId, UUID workspaceId, String title);

    StudyWorkspaceResponse renameSession(UUID ownerId, UUID sessionId, String title);

    void deleteSession(UUID ownerId, UUID sessionId);

    StudyWorkspaceResponse addSource(UUID ownerId, UUID sessionId, StudySourceRequest request);

    StudyWorkspaceResponse removeSource(UUID ownerId, UUID sessionId, UUID attachmentId);

    StudyWorkspaceResponse setSourceChecked(UUID ownerId, UUID sessionId, UUID attachmentId, boolean checked);

    StudyWorkspaceResponse setAllSourcesChecked(UUID ownerId, UUID sessionId, boolean checked);

    /**
     * Gửi câu hỏi, trả về notebook đã có câu trả lời của trợ lý.
     */
    StudyWorkspaceResponse sendMessage(UUID ownerId, UUID sessionId, StudyMessageRequest request);

    /**
     * Lưu phản hồi 👍/👎 cho một câu trả lời của AI ("up" / "down" / rỗng để bỏ).
     */
    StudyWorkspaceResponse setMessageFeedback(
            UUID ownerId, UUID sessionId, UUID messageId, String rating);

    // Học tập: thẻ ghi nhớ (lặp lại ngắt quãng), bài kiểm tra, tiến độ, so sánh tài liệu.
    List<Map<String, Object>> generateFlashcards(UUID ownerId, UUID sessionId);

    List<Map<String, Object>> listFlashcards(UUID ownerId, UUID workspaceId, boolean dueOnly);

    Map<String, Object> reviewFlashcard(UUID ownerId, UUID cardId, String rating);

    Map<String, Object> setFlashcardLearned(UUID ownerId, UUID cardId, boolean learned);

    List<Map<String, Object>> generateQuiz(UUID ownerId, UUID sessionId);

    Map<String, Object> submitQuiz(
            UUID ownerId, UUID workspaceId, UUID sessionId, List<Map<String, Object>> items);

    Map<String, Object> getProgress(UUID ownerId, UUID workspaceId);

    /** Tìm các đoạn tài liệu liên quan trong notebook (proxy rag-service retrieval). */
    Map<String, Object> searchSources(UUID ownerId, StudySearchRequest request);

    Map<String, Object> compareDocuments(UUID ownerId, UUID sessionId);

    StudyWorkspaceResponse runTool(UUID ownerId, UUID sessionId, StudyStudioRequest request);

    StudyWorkspaceResponse addNote(UUID ownerId, UUID sessionId, StudyNoteRequest request);

    StudyWorkspaceResponse deleteNote(UUID ownerId, UUID sessionId, UUID noteId);
}
