package com.knowledgehub.service.impl;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.dto.request.StudyMessageRequest;
import com.knowledgehub.dto.request.StudySearchRequest;
import com.knowledgehub.dto.request.StudyNoteRequest;
import com.knowledgehub.dto.request.StudySourceRequest;
import com.knowledgehub.dto.request.StudyStudioRequest;
import com.knowledgehub.dto.response.StudySessionSummaryResponse;
import com.knowledgehub.dto.response.StudyWorkspaceResponse;
import com.knowledgehub.entity.ChatMessage;
import com.knowledgehub.entity.ChatSession;
import com.knowledgehub.entity.ChatSessionAttachment;
import com.knowledgehub.entity.StudyTool;
import com.knowledgehub.entity.Document;
import com.knowledgehub.entity.DocumentStatus;
import com.knowledgehub.entity.MessageRole;
import com.knowledgehub.entity.StudyFlashcard;
import com.knowledgehub.entity.StudyNote;
import com.knowledgehub.entity.StudyQuizAttempt;
import com.knowledgehub.entity.User;
import com.knowledgehub.entity.Workspace;
import com.knowledgehub.repository.ChatMessageRepository;
import com.knowledgehub.repository.ChatSessionAttachmentRepository;
import com.knowledgehub.repository.ChatSessionRepository;
import com.knowledgehub.repository.DocumentRepository;
import com.knowledgehub.repository.StudyFlashcardRepository;
import com.knowledgehub.repository.StudyNoteRepository;
import com.knowledgehub.repository.StudyQuizAttemptRepository;
import com.knowledgehub.repository.StudyToolRepository;
import com.knowledgehub.repository.UserRepository;
import com.knowledgehub.repository.WorkspaceRepository;
import com.knowledgehub.rag.RagCallContext;
import com.knowledgehub.rag.RagUsageRecorder;
import com.knowledgehub.rag.RagServiceClient;
import com.knowledgehub.rag.RagWorkspaceAccess;
import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import com.knowledgehub.service.interfaces.StudyService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
@Transactional
@RequiredArgsConstructor
public class StudyServiceImpl implements StudyService {

    private static final String RAG_CITATIONS_PREFIX = "rag-citations:";
    private static final TypeReference<List<Map<String, Object>>> CITATIONS_TYPE = new TypeReference<>() {};
    private static final String DEFAULT_TITLE = "Vocabulary";
    private static final DateTimeFormatter DAY = DateTimeFormatter
            .ofPattern("d 'thg' M, yyyy", Locale.forLanguageTag("vi"));
    private static final DateTimeFormatter TIME = DateTimeFormatter
            .ofPattern("HH:mm")
            .withZone(ZoneId.systemDefault());

    private final ChatSessionRepository chatSessionRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final ChatSessionAttachmentRepository attachmentRepository;
    private final DocumentRepository documentRepository;
    private final StudyNoteRepository noteRepository;
    private final StudyToolRepository studyToolRepository;
    private final StudyFlashcardRepository flashcardRepository;
    private final StudyQuizAttemptRepository quizAttemptRepository;
    private final WorkspaceRepository workspaceRepository;
    private final UserRepository userRepository;
    private final RagServiceClient ragServiceClient;
    private final RagUsageRecorder ragUsageRecorder;
    private final RagWorkspaceAccess workspaceAccess;
    private final ObjectMapper objectMapper;

    private record RagResult(String answer, List<Map<String, Object>> citations, Map<String, Object> usage) {}

    // ------------------------------------------------------------------ tools
    /**
     * Catalog Studio tool đang bật, lấy từ DB (bảng {@code study_tools}).
     */
    @Override
    public List<StudyWorkspaceResponse.StudioTool> listTools() {
        return studyToolRepository.findByActiveTrueOrderBySortOrderAsc()
                .stream()
                .map(tool -> new StudyWorkspaceResponse.StudioTool(
                        tool.getCode(),
                        tool.getLabel(),
                        tool.getIcon(),
                        tool.getColor(),
                        tool.isActive()))
                .toList();
    }

    // ------------------------------------------------------------------ read
    /**
     * Không dùng readOnly: lần mở đầu tiên có thể phải tạo conversation, và
     * readOnly sẽ rollback insert đó khiến mỗi lần gọi sinh một session mới.
     */
    @Override
    public StudyWorkspaceResponse getWorkspace(UUID ownerId, UUID workspaceId, UUID sessionId) {
        ChatSession session = resolveSession(ownerId, workspaceId, sessionId, true);
        return toResponse(session);
    }

    @Override
    @Transactional(readOnly = true)
    public List<StudySessionSummaryResponse> listSessions(UUID ownerId, UUID workspaceId) {
        workspaceAccess.requireReadAccess(ownerId, workspaceId, List.of());
        return chatSessionRepository.findByWorkspaceIdOrderByUpdatedAtDesc(workspaceId).stream()
                .filter(session -> session.getOwner() != null
                        && ownerId.equals(session.getOwner().getId()))
                .map(session -> new StudySessionSummaryResponse(
                        session.getId(),
                        session.getTitle(),
                        (int) attachmentRepository.countBySessionIdAndCheckedTrue(session.getId()),
                        session.getUpdatedAt()))
                .toList();
    }

    @Override
    public StudyWorkspaceResponse createSession(UUID ownerId, UUID workspaceId, String title) {
        workspaceAccess.requireReadAccess(ownerId, workspaceId, List.of());
        Workspace workspace = workspaceRepository.findById(workspaceId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Workspace not found: " + workspaceId));
        User owner = userRepository.findById(ownerId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("User not found: " + ownerId));

        ChatSession session = new ChatSession();
        session.setTitle(title == null || title.isBlank() ? "New chat" : title.trim());
        session.setOwner(owner);
        session.setWorkspace(workspace);
        return toResponse(chatSessionRepository.save(session));
    }

    @Override
    public StudyWorkspaceResponse renameSession(UUID ownerId, UUID sessionId, String title) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        if (title != null && !title.isBlank()) {
            session.setTitle(title.trim());
        }
        return toResponse(chatSessionRepository.save(session));
    }

    @Override
    public void deleteSession(UUID ownerId, UUID sessionId) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        // Notes thuộc workspace chứ không thuộc chat: giữ lại và bỏ liên kết session.
        for (StudyNote note : noteRepository.findBySessionId(sessionId)) {
            note.setSession(null);
            noteRepository.save(note);
        }
        chatMessageRepository.deleteBySessionId(sessionId);
        attachmentRepository.deleteBySessionId(sessionId);
        chatSessionRepository.delete(session);
    }

    // --------------------------------------------------------------- sources
    @Override
    public StudyWorkspaceResponse addSource(UUID ownerId, UUID sessionId, StudySourceRequest request) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        Document document = resolveDocument(session, request);
        workspaceAccess.requireReadAccess(ownerId, session.getWorkspace().getId(), List.of(document.getId()));

        ChatSessionAttachment attachment = attachmentRepository
                .findBySessionIdAndDocumentId(sessionId, document.getId())
                .orElseGet(() -> {
                    ChatSessionAttachment created = new ChatSessionAttachment();
                    created.setSession(session);
                    created.setDocument(document);
                    return created;
                });
        if (request != null && request.checked() != null) {
            attachment.setChecked(request.checked());
        }
        attachmentRepository.save(attachment);

        return toResponse(session);
    }

    @Override
    public StudyWorkspaceResponse removeSource(UUID ownerId, UUID sessionId, UUID attachmentId) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        ChatSessionAttachment attachment = attachmentRepository
                .findByIdAndSessionId(attachmentId, sessionId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Source not found: " + attachmentId));
        attachmentRepository.delete(attachment);
        return toResponse(session);
    }

    @Override
    public StudyWorkspaceResponse setSourceChecked(
            UUID ownerId, UUID sessionId, UUID attachmentId, boolean checked) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        ChatSessionAttachment attachment = attachmentRepository
                .findByIdAndSessionId(attachmentId, sessionId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Source not found: " + attachmentId));
        attachment.setChecked(checked);
        attachmentRepository.save(attachment);
        return toResponse(session);
    }

    @Override
    public StudyWorkspaceResponse setAllSourcesChecked(UUID ownerId, UUID sessionId, boolean checked) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        List<ChatSessionAttachment> attachments = attachmentRepository
                .findBySessionIdOrderByCreatedAtAsc(sessionId);
        attachments.forEach(attachment -> attachment.setChecked(checked));
        attachmentRepository.saveAll(attachments);
        return toResponse(session);
    }

    // -------------------------------------------------------------- messages
    @Override
    public StudyWorkspaceResponse sendMessage(UUID ownerId, UUID sessionId, StudyMessageRequest request) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        String question = request == null || request.message() == null ? "" : request.message().trim();
        if (question.isEmpty()) {
            throw new IllegalArgumentException("message is required");
        }
        if (question.length() > 2000) {
            throw new IllegalArgumentException("message must not exceed 2000 characters");
        }

        // Không bắt buộc chọn nguồn: danh sách rỗng nghĩa là chat thường
        // (rag-service trả lời bằng kiến thức chung, không truy xuất tài liệu).
        List<ChatSessionAttachment> sources = checkedSources(sessionId);
        List<UUID> requestedDocIds = request.documentIds();
        List<String> documentIds;
        if (requestedDocIds != null && !requestedDocIds.isEmpty()) {
            if (session.getWorkspace() == null) {
                throw new IllegalArgumentException("Conversation has no workspace for RAG requests");
            }
            workspaceAccess.requireReadAccess(
                    ownerId, session.getWorkspace().getId(), requestedDocIds);
            List<String> ids = new ArrayList<>();
            for (UUID docId : requestedDocIds) {
                Document document = documentRepository.findById(docId)
                        .orElseThrow(() -> new ServiceEntityNotFoundException(
                                "Document not found: " + docId));
                if (document.getStatus() != DocumentStatus.READY) {
                    throw new IllegalArgumentException(
                            "Tài liệu chưa sẵn sàng để hỏi: " + document.getFilename());
                }
                ids.add(docId.toString());
            }
            documentIds = ids;
        } else {
            documentIds = sources.stream()
                    .map(source -> source.getDocument().getId().toString())
                    .toList();
        }
        List<ChatMessage> previousMessages = chatMessageRepository.findBySessionIdOrderByCreatedAtAsc(sessionId);
        List<Map<String, String>> history = previousMessages
                .stream()
                .skip(Math.max(0, previousMessages.size() - 20L))
                .map(message -> Map.of(
                        "role",
                        message.getRole() == MessageRole.ASSISTANT ? "assistant" : "user",
                        "content",
                        Objects.toString(message.getContent(), "")))
                .toList();

        String provider = request.provider() == null ? null : request.provider().trim();
        String model = request.model() == null ? null : request.model().trim();

        saveMessage(session, MessageRole.USER, question);
        RagResult result = askRag(
                ownerId, session, question, documentIds, history, provider, model, request.isTutorMode());
        saveAssistantMessage(session, result);

        return toResponse(session);
    }

    @Override
    public StudyWorkspaceResponse setMessageFeedback(
            UUID ownerId, UUID sessionId, UUID messageId, String rating) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        ChatMessage message = chatMessageRepository.findById(messageId)
                .orElseThrow(() -> new ServiceEntityNotFoundException(
                        "Message not found: " + messageId));
        if (message.getSession() == null || !sessionId.equals(message.getSession().getId())) {
            throw new ServiceEntityNotFoundException("Message not found: " + messageId);
        }
        String normalized = rating == null ? "" : rating.trim().toLowerCase(Locale.ROOT);
        if (!normalized.isEmpty() && !normalized.equals("up") && !normalized.equals("down")) {
            throw new IllegalArgumentException("rating must be 'up', 'down' or empty");
        }
        message.setFeedback(normalized.isEmpty() ? null : normalized);
        chatMessageRepository.save(message);
        return toResponse(session);
    }

    // ------------------------------------------------------- spaced repetition
    @Override
    public List<Map<String, Object>> generateFlashcards(UUID ownerId, UUID sessionId) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        if (session.getWorkspace() == null) {
            throw new IllegalArgumentException("Conversation has no workspace for RAG requests");
        }
        List<ChatSessionAttachment> sources = checkedSources(sessionId);
        if (sources.isEmpty()) {
            throw new IllegalArgumentException("Bật ít nhất một nguồn tài liệu để tạo thẻ ghi nhớ.");
        }
        UUID workspaceId = session.getWorkspace().getId();
        List<String> documentIds = sources.stream()
                .map(source -> source.getDocument().getId().toString())
                .toList();
        Map<String, String> filenames = new HashMap<>();
        sources.forEach(source -> filenames.put(
                source.getDocument().getId().toString(), source.getDocument().getFilename()));
        RagCallContext context = RagCallContext.of(
                ownerId,
                session.getProject() != null ? session.getProject().getId() : null,
                workspaceId);
        Map<String, Object> response = ragServiceClient.generateFlashcards(
                workspaceId.toString(), documentIds, 20, context);
        Map<String, Object> data = objectMap(response.get("data"), "RAG study response data");
        Object rawItems = data.get("flashcards");
        if (!(rawItems instanceof List<?> items)) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned invalid flashcards");
        }
        Set<String> existingQuestions = new HashSet<>();
        flashcardRepository.findByWorkspaceIdAndOwnerIdOrderByDueAtAsc(workspaceId, ownerId)
                .forEach(card -> existingQuestions.add(card.getQuestion().trim().toLowerCase(Locale.ROOT)));
        List<StudyFlashcard> created = new ArrayList<>();
        for (Object raw : items) {
            Map<String, Object> item = objectMap(raw, "RAG flashcard item");
            String question = Objects.toString(item.get("question"), "").trim();
            String answer = Objects.toString(item.get("answer"), "").trim();
            if (question.isEmpty() || answer.isEmpty()) continue;
            String key = question.toLowerCase(Locale.ROOT);
            if (!existingQuestions.add(key)) continue;
            StudyFlashcard card = new StudyFlashcard();
            card.setWorkspaceId(workspaceId);
            card.setSessionId(sessionId);
            card.setOwnerId(ownerId);
            String documentId = Objects.toString(item.get("document_id"), "");
            card.setDocumentId(documentId.isBlank() ? null : documentId);
            String chunkId = Objects.toString(item.get("chunk_id"), "");
            card.setSourceChunkId(chunkId.isBlank() ? null : chunkId);
            card.setSourceFile(filenames.getOrDefault(documentId, "Tài liệu nguồn"));
            card.setQuestion(question);
            card.setAnswer(answer);
            card.setDueAt(Instant.now());
            created.add(flashcardRepository.save(card));
        }
        return created.stream().map(this::toFlashcardMap).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listFlashcards(UUID ownerId, UUID workspaceId, boolean dueOnly) {
        workspaceAccess.requireReadAccess(ownerId, workspaceId, List.of());
        Instant now = Instant.now();
        return flashcardRepository.findByWorkspaceIdAndOwnerIdOrderByDueAtAsc(workspaceId, ownerId)
                .stream()
                .filter(card -> !dueOnly || (!card.isLearned() && !card.getDueAt().isAfter(now)))
                .map(this::toFlashcardMap)
                .toList();
    }

    @Override
    public Map<String, Object> reviewFlashcard(UUID ownerId, UUID cardId, String rating) {
        StudyFlashcard card = findOwnedFlashcard(ownerId, cardId);
        String normalized = rating == null ? "good" : rating.trim().toLowerCase(Locale.ROOT);
        if (!Set.of("again", "hard", "good", "easy").contains(normalized)) {
            throw new IllegalArgumentException("rating must be again, hard, good or easy");
        }
        Instant now = Instant.now();
        int repetitions = card.getRepetitions();
        double interval = card.getIntervalDays();
        double ease = card.getEaseFactor();
        switch (normalized) {
            case "again" -> {
                repetitions = 0;
                interval = 0;
                ease = Math.max(1.3, ease - 0.2);
                card.setLapses(card.getLapses() + 1);
                card.setLearned(false);
                card.setDueAt(now.plus(Duration.ofMinutes(10)));
            }
            case "hard" -> {
                repetitions += 1;
                interval = repetitions <= 1 ? 1.0 : Math.max(1.0, interval * 1.2);
                ease = Math.max(1.3, ease - 0.05);
                card.setDueAt(now.plus(Duration.ofSeconds(Math.round(interval * 86_400))));
            }
            case "easy" -> {
                repetitions += 1;
                interval = repetitions == 1 ? 2.0 : repetitions == 2 ? 5.0
                        : Math.max(1.0, interval * ease * 1.3);
                ease = Math.min(3.0, ease + 0.15);
                card.setDueAt(now.plus(Duration.ofSeconds(Math.round(interval * 86_400))));
            }
            default -> { // good
                repetitions += 1;
                interval = repetitions == 1 ? 1.0 : repetitions == 2 ? 3.0
                        : Math.max(1.0, interval * ease);
                card.setDueAt(now.plus(Duration.ofSeconds(Math.round(interval * 86_400))));
            }
        }
        card.setRepetitions(repetitions);
        card.setIntervalDays(interval);
        card.setEaseFactor(ease);
        card.setLastRating(normalized);
        card.setLastReviewedAt(now);
        if (!"again".equals(normalized) && repetitions >= 2) {
            card.setLearned(true);
        }
        flashcardRepository.save(card);
        return toFlashcardMap(card);
    }

    @Override
    public Map<String, Object> setFlashcardLearned(UUID ownerId, UUID cardId, boolean learned) {
        StudyFlashcard card = findOwnedFlashcard(ownerId, cardId);
        card.setLearned(learned);
        if (learned) {
            card.setDueAt(Instant.now().plus(Duration.ofDays(30)));
        } else {
            card.setDueAt(Instant.now());
        }
        flashcardRepository.save(card);
        return toFlashcardMap(card);
    }

    @Override
    public List<Map<String, Object>> generateQuiz(UUID ownerId, UUID sessionId) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        if (session.getWorkspace() == null) {
            throw new IllegalArgumentException("Conversation has no workspace for RAG requests");
        }
        List<ChatSessionAttachment> sources = checkedSources(sessionId);
        if (sources.isEmpty()) {
            throw new IllegalArgumentException("Bật ít nhất một nguồn tài liệu để tạo bài kiểm tra.");
        }
        UUID workspaceId = session.getWorkspace().getId();
        List<String> documentIds = sources.stream()
                .map(source -> source.getDocument().getId().toString())
                .toList();
        Map<String, String> filenames = new HashMap<>();
        sources.forEach(source -> filenames.put(
                source.getDocument().getId().toString(), source.getDocument().getFilename()));
        RagCallContext context = RagCallContext.of(
                ownerId,
                session.getProject() != null ? session.getProject().getId() : null,
                workspaceId);
        Map<String, Object> response = ragServiceClient.generateExam(
                workspaceId.toString(), documentIds, 10, context);
        Map<String, Object> data = objectMap(response.get("data"), "RAG study response data");
        Object rawItems = data.get("questions");
        if (!(rawItems instanceof List<?> items)) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned invalid questions");
        }
        List<Map<String, Object>> questions = new ArrayList<>();
        int index = 0;
        for (Object raw : items) {
            Map<String, Object> item = objectMap(raw, "RAG quiz item");
            String question = Objects.toString(item.get("question"), "").trim();
            if (question.isEmpty()) continue;
            Map<String, Object> mapped = new LinkedHashMap<>();
            mapped.put("id", "q-" + (index++));
            mapped.put("question", question);
            mapped.put("options", optionalMap(item.get("options")));
            mapped.put("correctAnswer", Objects.toString(item.get("correct_answer"), ""));
            String documentId = Objects.toString(item.get("document_id"), "");
            mapped.put("documentId", documentId);
            mapped.put("sourceChunkId", Objects.toString(item.get("chunk_id"), ""));
            mapped.put("page", item.get("page"));
            mapped.put("fileName", filenames.getOrDefault(documentId, "Tài liệu nguồn"));
            questions.add(mapped);
        }
        return questions;
    }

    @Override
    public Map<String, Object> submitQuiz(
            UUID ownerId, UUID workspaceId, UUID sessionId, List<Map<String, Object>> items) {
        workspaceAccess.requireReadAccess(ownerId, workspaceId, List.of());
        List<Map<String, Object>> details = items == null ? List.of() : items;
        int total = details.size();
        int correct = 0;
        for (Map<String, Object> item : details) {
            if (Boolean.TRUE.equals(item.get("correct"))) correct += 1;
        }
        StudyQuizAttempt attempt = new StudyQuizAttempt();
        attempt.setWorkspaceId(workspaceId);
        attempt.setSessionId(sessionId);
        attempt.setOwnerId(ownerId);
        attempt.setTotal(total);
        attempt.setCorrect(correct);
        attempt.setScore(total == 0 ? 0 : Math.round((correct * 1000.0) / total) / 10.0);
        try {
            attempt.setDetails(objectMapper.writeValueAsString(details));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not persist quiz result", exception);
        }
        quizAttemptRepository.save(attempt);
        return getProgress(ownerId, workspaceId);
    }

    @Override
    @Transactional(readOnly = true)
    public Map<String, Object> getProgress(UUID ownerId, UUID workspaceId) {
        workspaceAccess.requireReadAccess(ownerId, workspaceId, List.of());
        Instant now = Instant.now();
        List<StudyFlashcard> cards = flashcardRepository
                .findByWorkspaceIdAndOwnerIdOrderByDueAtAsc(workspaceId, ownerId);
        int learned = (int) cards.stream().filter(StudyFlashcard::isLearned).count();
        int due = (int) cards.stream()
                .filter(card -> !card.isLearned() && !card.getDueAt().isAfter(now))
                .count();
        double avgEase = cards.stream().mapToDouble(StudyFlashcard::getEaseFactor).average().orElse(2.5);

        List<StudyQuizAttempt> attempts = quizAttemptRepository
                .findByWorkspaceIdAndOwnerIdOrderByCreatedAtDesc(workspaceId, ownerId);
        double quizAverage = attempts.stream().mapToDouble(StudyQuizAttempt::getScore).average().orElse(0.0);

        Map<String, Map<String, Object>> weak = new LinkedHashMap<>();
        for (StudyQuizAttempt attempt : attempts.stream().limit(10).toList()) {
            if (attempt.getDetails() == null || attempt.getDetails().isBlank()) continue;
            List<Map<String, Object>> details;
            try {
                details = objectMapper.readValue(attempt.getDetails(), CITATIONS_TYPE);
            } catch (JsonProcessingException exception) {
                continue;
            }
            for (Map<String, Object> item : details) {
                String documentId = Objects.toString(item.get("documentId"), "");
                if (documentId.isBlank()) continue;
                String fileName = Objects.toString(item.get("fileName"), "Tài liệu nguồn");
                Map<String, Object> row = weak.computeIfAbsent(documentId, key -> {
                    Map<String, Object> created = new LinkedHashMap<>();
                    created.put("documentId", key);
                    created.put("fileName", fileName);
                    created.put("missed", 0);
                    created.put("total", 0);
                    created.put("flashcardLapses", 0);
                    return created;
                });
                row.put("total", ((Number) row.get("total")).intValue() + 1);
                if (!Boolean.TRUE.equals(item.get("correct"))) {
                    row.put("missed", ((Number) row.get("missed")).intValue() + 1);
                }
            }
        }
        for (StudyFlashcard card : cards) {
            if (card.getDocumentId() == null || card.getDocumentId().isBlank() || card.getLapses() == 0) continue;
            Map<String, Object> row = weak.computeIfAbsent(card.getDocumentId(), key -> {
                Map<String, Object> created = new LinkedHashMap<>();
                created.put("documentId", key);
                created.put("fileName", card.getSourceFile() == null ? "Tài liệu nguồn" : card.getSourceFile());
                created.put("missed", 0);
                created.put("total", 0);
                created.put("flashcardLapses", 0);
                return created;
            });
            row.put("flashcardLapses", ((Number) row.get("flashcardLapses")).intValue() + card.getLapses());
        }
        List<Map<String, Object>> weakAreas = weak.values().stream()
                .peek(row -> {
                    int total = ((Number) row.get("total")).intValue();
                    int missed = ((Number) row.get("missed")).intValue();
                    double accuracy = total == 0 ? 0.0 : Math.round(((total - missed) * 1000.0) / total) / 10.0;
                    row.put("accuracy", accuracy);
                    row.put("weakness",
                            (total == 0 ? 100.0 : Math.round((missed * 1000.0) / total) / 10.0)
                                    + Math.min(50, ((Number) row.get("flashcardLapses")).intValue() * 5));
                })
                .sorted(Comparator.<Map<String, Object>>comparingDouble(
                        row -> -((Number) row.get("weakness")).doubleValue()))
                .limit(8)
                .toList();

        Map<String, Object> progress = new LinkedHashMap<>();
        progress.put("totalCards", cards.size());
        progress.put("learnedCards", learned);
        progress.put("dueCards", due);
        progress.put("averageEase", Math.round(avgEase * 100.0) / 100.0);
        progress.put("quizAttempts", attempts.size());
        progress.put("quizAverage", Math.round(quizAverage * 10.0) / 10.0);
        progress.put("weakAreas", weakAreas);
        return progress;
    }

    private StudyFlashcard findOwnedFlashcard(UUID ownerId, UUID cardId) {
        StudyFlashcard card = flashcardRepository.findById(cardId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Flashcard not found: " + cardId));
        if (!ownerId.equals(card.getOwnerId())) {
            throw new ServiceEntityNotFoundException("Flashcard not found: " + cardId);
        }
        return card;
    }

    private Map<String, Object> toFlashcardMap(StudyFlashcard card) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", card.getId());
        map.put("question", card.getQuestion());
        map.put("answer", card.getAnswer());
        map.put("documentId", card.getDocumentId());
        map.put("sourceChunkId", card.getSourceChunkId());
        map.put("sourceFile", card.getSourceFile());
        map.put("easeFactor", Math.round(card.getEaseFactor() * 100.0) / 100.0);
        map.put("intervalDays", card.getIntervalDays());
        map.put("repetitions", card.getRepetitions());
        map.put("lapses", card.getLapses());
        map.put("learned", card.isLearned());
        map.put("dueAt", card.getDueAt() == null ? null : card.getDueAt().toString());
        map.put("lastReviewedAt", card.getLastReviewedAt() == null ? null : card.getLastReviewedAt().toString());
        map.put("lastRating", card.getLastRating());
        return map;
    }

    @Override
    public Map<String, Object> searchSources(UUID ownerId, StudySearchRequest request) {
        UUID workspaceId = request.workspaceId();
        List<UUID> documentIds = request.documentIds() == null ? List.of() : request.documentIds();
        workspaceAccess.requireReadAccess(ownerId, workspaceId, documentIds);
        int limit = request.limit() == null ? 8 : Math.max(1, Math.min(50, request.limit()));
        RagCallContext context = RagCallContext.of(ownerId, null, workspaceId);
        Map<String, Object> response = ragServiceClient.searchDocuments(
                workspaceId.toString(),
                request.query(),
                documentIds.stream().map(UUID::toString).toList(),
                limit,
                context);
        List<Map<String, Object>> results = new ArrayList<>();
        if (response.get("data") instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> raw) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    raw.forEach((key, value) -> row.put(String.valueOf(key), value));
                    results.add(row);
                }
            }
        }
        if (results.size() > limit) {
            results = new ArrayList<>(results.subList(0, limit));
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("workspaceId", workspaceId);
        payload.put("query", request.query());
        payload.put("results", results);
        return payload;
    }

    @Override
    public Map<String, Object> compareDocuments(UUID ownerId, UUID sessionId) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        if (session.getWorkspace() == null) {
            throw new IllegalArgumentException("Conversation has no workspace for RAG requests");
        }
        List<ChatSessionAttachment> sources = checkedSources(sessionId);
        if (sources.size() < 2) {
            throw new IllegalArgumentException("Chọn ít nhất 2 nguồn tài liệu để so sánh.");
        }
        UUID workspaceId = session.getWorkspace().getId();
        List<String> documentIds = sources.stream()
                .map(source -> source.getDocument().getId().toString())
                .toList();
        RagCallContext context = RagCallContext.of(
                ownerId,
                session.getProject() != null ? session.getProject().getId() : null,
                workspaceId);
        Map<String, Object> response = ragServiceClient.compareDocuments(
                workspaceId.toString(), documentIds, context);
        Map<String, Object> data = objectMap(response.get("data"), "RAG compare response data");
        Object rawColumns = data.get("columns");
        Object rawRows = data.get("rows");
        if (!(rawColumns instanceof List<?> columns) || !(rawRows instanceof List<?> rows)) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned invalid comparison");
        }
        List<String> header = columns.stream().map(String::valueOf).toList();
        List<List<String>> bodyRows = new ArrayList<>();
        for (Object rawRow : rows) {
            if (!(rawRow instanceof List<?> cells)) continue;
            bodyRows.add(cells.stream().map(String::valueOf).toList());
        }
        StringBuilder markdown = new StringBuilder();
        markdown.append("| ").append(String.join(" | ", header)).append(" |\n");
        markdown.append("| ").append(String.join(" | ", header.stream().map(col -> "---").toList())).append(" |\n");
        for (List<String> row : bodyRows) {
            markdown.append("| ").append(String.join(" | ", row)).append(" |\n");
        }
        List<Map<String, Object>> citations = new ArrayList<>();
        for (ChatSessionAttachment source : sources) {
            Map<String, Object> citation = new LinkedHashMap<>();
            citation.put("document_id", source.getDocument().getId().toString());
            citation.put("chunk_id", null);
            citation.put("page", null);
            citation.put("score", 0);
            citation.put("file_name", source.getDocument().getFilename());
            citations.add(citation);
        }
        saveAssistantMessage(session, new RagResult(markdown.toString().trim(), citations, Map.of()));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("columns", header);
        result.put("rows", bodyRows);
        result.put("markdown", markdown.toString().trim());
        return result;
    }

    @Override
    public StudyWorkspaceResponse runTool(UUID ownerId, UUID sessionId, StudyStudioRequest request) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        String toolCode = request == null ? "" : request.tool().trim();
        StudyTool tool = studyToolRepository.findByCodeIgnoreCase(toolCode)
                .filter(StudyTool::isActive)
                .orElseThrow(() -> new IllegalArgumentException("Unknown studio tool: " + toolCode));

        List<ChatSessionAttachment> selectedSources = checkedSources(sessionId);
        if (selectedSources.isEmpty()) {
            throw new IllegalArgumentException("Bật ít nhất một nguồn tài liệu trước khi chạy công cụ này.");
        }
        if (session.getWorkspace() == null) {
            throw new IllegalArgumentException("Conversation has no workspace for RAG requests");
        }

        saveMessage(session, MessageRole.USER, tool.getPrompt());
        List<String> documentIds = selectedSources.stream()
                .map(source -> source.getDocument().getId().toString())
                .toList();
        RagCallContext context = RagCallContext.of(
                ownerId,
                session.getProject() != null ? session.getProject().getId() : null,
                session.getWorkspace().getId());
        RagResult result = switch (tool.getCode()) {
            case "flashcards" -> generateStudyItems(
                    ragServiceClient.generateFlashcards(
                            session.getWorkspace().getId().toString(), documentIds, 20, context),
                    "flashcards",
                    selectedSources,
                    session);
            case "quiz" -> generateStudyItems(
                    ragServiceClient.generateExam(
                            session.getWorkspace().getId().toString(), documentIds, 20, context),
                    "questions",
                    selectedSources,
                    session);
            default -> askRag(
                    ownerId,
                    session,
                    tool.getPrompt(),
                    documentIds,
                    List.of(),
                    null,
                    null,
                    false);
        };
        saveAssistantMessage(session, result);
        return toResponse(session);
    }

    // ----------------------------------------------------------------- notes
    @Override
    public StudyWorkspaceResponse addNote(UUID ownerId, UUID sessionId, StudyNoteRequest request) {
        ChatSession session = resolveSession(ownerId, request != null ? request.workspaceId() : null,
                sessionId, false);
        if (request == null || request.title() == null || request.title().isBlank()) {
            throw new IllegalArgumentException("title is required");
        }

        StudyNote note = new StudyNote();
        note.setWorkspace(session.getWorkspace());
        note.setSession(session);
        note.setTitle(request.title().trim());
        note.setContent(request.content());
        noteRepository.save(note);

        return toResponse(session);
    }

    @Override
    public StudyWorkspaceResponse deleteNote(UUID ownerId, UUID sessionId, UUID noteId) {
        ChatSession session = findAuthorizedSession(ownerId, sessionId);
        StudyNote note = noteRepository.findById(noteId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Note not found: " + noteId));
        if (note.getSession() == null || !sessionId.equals(note.getSession().getId())) {
            throw new ServiceEntityNotFoundException("Note not found: " + noteId);
        }
        noteRepository.delete(note);
        return toResponse(session);
    }

    // --------------------------------------------------------------- answers
    // ---------------------------------------------------------------- helpers
    private RagResult askRag(
            UUID ownerId,
            ChatSession session,
            String query,
            List<String> documentIds,
            List<Map<String, String>> history,
            String provider,
            String model,
            boolean tutorMode) {
        if (session.getWorkspace() == null) {
            throw new IllegalArgumentException("Conversation has no workspace for RAG requests");
        }
        RagCallContext context = RagCallContext.of(
                ownerId,
                session.getProject() != null ? session.getProject().getId() : null,
                session.getWorkspace().getId());
        Map<String, Object> response = ragServiceClient.sendMessage(
                session.getId().toString(),
                query,
                session.getWorkspace().getId().toString(),
                documentIds,
                history,
                context,
                provider,
                model,
                tutorMode);
        Map<String, Object> data = objectMap(response.get("data"), "RAG response data");
        String answer = Objects.toString(data.get("answer"), "").trim();
        if (answer.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned an empty answer");
        }
        Map<String, Object> usage = optionalMap(response.get("usage"));
        recordUsage(ownerId, session, usage);
        return new RagResult(answer, citationList(data.get("citations"), "RAG citations"), usage);
    }

    private RagResult generateStudyItems(
            Map<String, Object> response,
            String itemsKey,
            List<ChatSessionAttachment> sources,
            ChatSession session) {
        Map<String, Object> data = objectMap(response.get("data"), "RAG study response data");
        Object rawItems = data.get(itemsKey);
        if (!(rawItems instanceof List<?> items)) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "RAG service returned invalid study items");
        }
        Map<String, String> filenamesById = new HashMap<>();
        sources.forEach(source -> filenamesById.put(
                source.getDocument().getId().toString(), source.getDocument().getFilename()));
        List<Map<String, Object>> citations = new ArrayList<>();
        StringBuilder answer = new StringBuilder();
        for (int index = 0; index < items.size(); index++) {
            Map<String, Object> item = objectMap(items.get(index), "RAG study item");
            answer.append(index + 1).append(". ").append(Objects.toString(item.get("question"), "")).append('\n');
            if ("flashcards".equals(itemsKey)) {
                answer.append("   ").append(Objects.toString(item.get("answer"), "")).append('\n');
            } else {
                Map<String, Object> options = objectMap(item.get("options"), "RAG exam options");
                for (String option : List.of("A", "B", "C", "D")) {
                    if (options.containsKey(option)) {
                        answer.append("   ").append(option).append(". ")
                                .append(Objects.toString(options.get(option), "")).append('\n');
                    }
                }
                answer.append("   Đáp án: ").append(Objects.toString(item.get("correct_answer"), "")).append('\n');
            }
            String documentId = Objects.toString(item.get("document_id"), "");
            Map<String, Object> citation = new HashMap<>();
            citation.put("document_id", documentId);
            citation.put("chunk_id", item.get("chunk_id"));
            citation.put("page", item.get("page"));
            citation.put("file_name", filenamesById.getOrDefault(documentId, "Tài liệu nguồn"));
            citations.add(citation);
            answer.append('\n');
        }
        if (items.isEmpty()) {
            answer.append("Không tạo được nội dung từ các nguồn đã chọn.");
        }
        Map<String, Object> usage = optionalMap(response.get("usage"));
        recordUsage(session.getOwner() != null ? session.getOwner().getId() : null, session, usage);
        return new RagResult(answer.toString().trim(), citations, usage);
    }

    /**
     * RAG trả usage của provider; ghi thành UsageEvent nếu conversation thuộc project.
     * Lỗi ghi usage không được làm hỏng câu trả lời.
     */
    private void recordUsage(UUID userId, ChatSession session, Map<String, Object> usage) {
        if (session.getProject() == null || usage == null || usage.isEmpty()) {
            return;
        }
        ragUsageRecorder.record(session.getProject().getId(), userId, Map.of("usage", usage));
    }

    private static Map<String, Object> optionalMap(Object value) {
        if (!(value instanceof Map<?, ?> map)) {
            return Map.of();
        }
        Map<String, Object> result = new HashMap<>();
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (entry.getKey() instanceof String key) {
                result.put(key, entry.getValue());
            }
        }
        return result;
    }

    private Map<String, Object> objectMap(Object value, String fieldName) {
        if (!(value instanceof Map<?, ?> map)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_GATEWAY, "RAG service returned invalid " + fieldName);
        }
        Map<String, Object> result = new HashMap<>();
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (entry.getKey() instanceof String key) {
                result.put(key, entry.getValue());
            }
        }
        return result;
    }

    private List<Map<String, Object>> citationList(Object value, String fieldName) {
        if (value == null) {
            return List.of();
        }
        if (!(value instanceof List<?> list)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_GATEWAY, "RAG service returned invalid " + fieldName);
        }
        return list.stream().map(item -> objectMap(item, fieldName)).toList();
    }

    private void saveAssistantMessage(ChatSession session, RagResult result) {
        ChatMessage message = new ChatMessage();
        message.setSession(session);
        message.setRole(MessageRole.ASSISTANT);
        message.setContent(result.answer());
        message.setSources(serializeCitations(result.citations()));
        message.setTokenCount(0L);
        message.setCost(0d);
        chatMessageRepository.save(message);
    }

    private String serializeCitations(List<Map<String, Object>> citations) {
        if (citations.isEmpty()) {
            return null;
        }
        try {
            return RAG_CITATIONS_PREFIX + objectMapper.writeValueAsString(citations);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not persist RAG citations", exception);
        }
    }

    private List<Map<String, Object>> readCitations(ChatMessage message) {
        String sources = message.getSources();
        if (sources == null || !sources.startsWith(RAG_CITATIONS_PREFIX)) {
            return List.of();
        }
        try {
            return objectMapper.readValue(sources.substring(RAG_CITATIONS_PREFIX.length()), CITATIONS_TYPE);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Stored RAG citations are invalid", exception);
        }
    }

    private List<ChatSessionAttachment> checkedSources(UUID sessionId) {
        List<ChatSessionAttachment> sources = attachmentRepository.findBySessionIdOrderByCreatedAtAsc(sessionId)
                .stream()
                .filter(ChatSessionAttachment::isChecked)
                .toList();
        if (sources.stream().anyMatch(source -> source.getDocument().getStatus() != DocumentStatus.READY)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "A selected document is not ready for RAG");
        }
        return sources;
    }

    private ChatSession findAuthorizedSession(UUID ownerId, UUID sessionId) {
        ChatSession session = findSession(sessionId);
        requireSessionAccess(ownerId, session);
        return session;
    }

    private void requireSessionAccess(UUID ownerId, ChatSession session) {
        if (session.getOwner() == null || !ownerId.equals(session.getOwner().getId())) {
            throw new ServiceEntityNotFoundException("Conversation not found: " + session.getId());
        }
        if (session.getWorkspace() != null) {
            workspaceAccess.requireReadAccess(ownerId, session.getWorkspace().getId(), List.of());
        }
    }

    private void saveMessage(ChatSession session, MessageRole role, String content) {
        ChatMessage message = new ChatMessage();
        message.setSession(session);
        message.setRole(role);
        message.setContent(content);
        message.setTokenCount(0L);
        message.setCost(0d);
        chatMessageRepository.save(message);
    }

    private StudyWorkspaceResponse toResponse(ChatSession session) {
        UUID workspaceId = session.getWorkspace() != null ? session.getWorkspace().getId() : null;

        List<StudyWorkspaceResponse.Source> sources = attachmentRepository
                .findBySessionIdOrderByCreatedAtAsc(session.getId())
                .stream()
                .map(this::toSource)
                .toList();

        List<StudyWorkspaceResponse.Message> messages = chatMessageRepository
                .findBySessionIdOrderByCreatedAtAsc(session.getId())
                .stream()
                .map(this::toMessage)
                .toList();

        List<StudyWorkspaceResponse.Note> notes = workspaceId == null
                ? List.of()
                : noteRepository.findByWorkspaceIdOrderByCreatedAtDesc(workspaceId)
                        .stream()
                        .map(this::toNote)
                        .toList();

        List<StudyWorkspaceResponse.StudioTool> tools = listTools();

        int activeSourceCount = (int) sources.stream().filter(StudyWorkspaceResponse.Source::checked).count();

        return new StudyWorkspaceResponse(
                session.getId(),
                workspaceId,
                session.getTitle() != null && !session.getTitle().isBlank() ? session.getTitle() : DEFAULT_TITLE,
                sources,
                messages,
                notes,
                tools,
                activeSourceCount);
    }

    private StudyWorkspaceResponse.Source toSource(ChatSessionAttachment attachment) {
        Document document = attachment.getDocument();
        return new StudyWorkspaceResponse.Source(
                attachment.getId(),
                document.getId(),
                document.getFilename(),
                document.getFileType() == null ? "txt" : document.getFileType().toLowerCase(Locale.ROOT),
                document.getFileSizeFormatted() != null && !document.getFileSizeFormatted().isBlank()
                ? document.getFileSizeFormatted()
                : formatSize(document.getFileSizeBytes()),
                attachment.isChecked(),
                document.getStoragePath() != null && !document.getStoragePath().isBlank(),
                document.getStatus() == null ? null : document.getStatus().name());
    }

    private StudyWorkspaceResponse.Message toMessage(ChatMessage message) {
        boolean assistant = message.getRole() == MessageRole.ASSISTANT;
        Instant createdAt = message.getCreatedAt();
        String timestamp = createdAt == null
                ? ""
                : TIME.format(createdAt);

        return new StudyWorkspaceResponse.Message(
                message.getId(),
                assistant ? "ai" : "user",
                message.getContent() == null ? "" : message.getContent(),
                timestamp,
                readCitations(message),
                message.getFeedback());
    }

    private StudyWorkspaceResponse.Note toNote(StudyNote note) {
        Instant created = note.getCreatedAt();
        String label;
        if (created == null) {
            label = "";
        } else {
            var date = created.atZone(ZoneId.systemDefault()).toLocalDate();
            var today = java.time.LocalDate.now();
            label = date.equals(today) ? "Hôm nay" : DAY.format(date);
        }
        return new StudyWorkspaceResponse.Note(note.getId(), note.getTitle(), note.getContent(), label);
    }

    private String formatSize(Long bytes) {
        if (bytes == null || bytes <= 0) {
            return "—";
        }
        if (bytes < 1024 * 1024) {
            return String.format("%.1f KB", bytes / 1024.0);
        }
        return String.format("%.1f MB", bytes / (1024.0 * 1024.0));
    }

    /**
     * Chọn conversation cho notebook: theo id nếu có, ngược lại conversation
     * mới nhất trong workspace. Chưa có thì tạo mới khi createIfMissing = true.
     */
    private ChatSession resolveSession(UUID ownerId, UUID workspaceId, UUID sessionId, boolean createIfMissing) {
        if (sessionId != null) {
            ChatSession session = findAuthorizedSession(ownerId, sessionId);
            if (workspaceId != null
                    && (session.getWorkspace() == null || !workspaceId.equals(session.getWorkspace().getId()))) {
                throw new ServiceEntityNotFoundException("Conversation not found: " + sessionId);
            }
            return session;
        }
        if (workspaceId == null) {
            workspaceId = resolveWorkspaceId(ownerId);
        }
        if (workspaceId == null) {
            throw new IllegalArgumentException("ownerId or workspaceId is required");
        }
        workspaceAccess.requireReadAccess(ownerId, workspaceId, List.of());

        UUID targetWorkspaceId = workspaceId;
        List<ChatSession> sessions = chatSessionRepository.findByWorkspaceIdOrderByUpdatedAtDesc(targetWorkspaceId)
                .stream()
                .filter(session -> session.getOwner() != null && ownerId.equals(session.getOwner().getId()))
                .toList();
        if (!sessions.isEmpty()) {
            return sessions.get(0);
        }
        if (!createIfMissing) {
            throw new ServiceEntityNotFoundException("No conversation in this workspace yet");
        }

        Workspace workspace = workspaceRepository.findById(targetWorkspaceId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Workspace not found: " + targetWorkspaceId));
        User owner = ownerId != null
                ? userRepository.findById(ownerId).orElse(null)
                : workspace.getOwner();
        if (owner == null) {
            owner = workspace.getOwner();
        }

        ChatSession created = new ChatSession();
        created.setTitle(DEFAULT_TITLE);
        created.setOwner(owner);
        created.setWorkspace(workspace);
        return chatSessionRepository.save(created);
    }

    private UUID resolveWorkspaceId(UUID ownerId) {
        if (ownerId == null) {
            return null;
        }
        List<Workspace> owned = workspaceRepository.findByOwnerIdOrderByCreatedAtDesc(ownerId);
        return owned.isEmpty() ? null : owned.get(0).getId();
    }

    private Document resolveDocument(ChatSession session, StudySourceRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("documentId or filename is required");
        }
        Document document;
        if (request.documentId() != null) {
            document = documentRepository.findById(request.documentId())
                    .orElseThrow(() -> new ServiceEntityNotFoundException(
                            "Document not found: " + request.documentId()));
        } else {
            if (request.filename() == null || request.filename().isBlank()) {
                throw new IllegalArgumentException("documentId or filename is required");
            }
            if (session.getWorkspace() == null) {
                throw new IllegalArgumentException("Conversation has no workspace to attach documents from");
            }

            String filename = request.filename().trim();
            document = documentRepository.findByWorkspaceIdOrderByCreatedAtDesc(session.getWorkspace().getId())
                    .stream()
                    .filter(item -> item.getFilename() != null && item.getFilename().equalsIgnoreCase(filename))
                    .findFirst()
                    .orElseThrow(() -> new ServiceEntityNotFoundException(
                            "No document named " + filename + " in this workspace"));
        }
        if (session.getWorkspace() == null
                || document.getWorkspace() == null
                || !session.getWorkspace().getId().equals(document.getWorkspace().getId())) {
            throw new ServiceEntityNotFoundException("Document not found in this workspace");
        }
        return document;
    }

    private ChatSession findSession(UUID sessionId) {
        if (sessionId == null) {
            throw new IllegalArgumentException("sessionId is required");
        }
        return chatSessionRepository.findById(sessionId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("Conversation not found: " + sessionId));
    }
}
