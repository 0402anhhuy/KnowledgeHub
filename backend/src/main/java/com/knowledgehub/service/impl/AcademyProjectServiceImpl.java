package com.knowledgehub.service.impl;

import com.knowledgehub.dto.request.AcademyProjectCreateRequest;
import com.knowledgehub.dto.request.AcademyProjectUpdateRequest;
import com.knowledgehub.dto.response.AcademyProjectResponse;
import com.knowledgehub.entity.ChatSession;
import com.knowledgehub.entity.Document;
import com.knowledgehub.entity.StudyNote;
import com.knowledgehub.entity.User;
import com.knowledgehub.entity.Workspace;
import com.knowledgehub.entity.WorkspaceHub;
import com.knowledgehub.repository.ChatMessageRepository;
import com.knowledgehub.repository.ChatSessionAttachmentRepository;
import com.knowledgehub.repository.ChatSessionRepository;
import com.knowledgehub.repository.DocumentRepository;
import com.knowledgehub.repository.StudyNoteRepository;
import com.knowledgehub.repository.UserRepository;
import com.knowledgehub.repository.WorkspaceMemberRepository;
import com.knowledgehub.repository.WorkspaceRepository;
import com.knowledgehub.service.exception.ServiceEntityNotFoundException;
import com.knowledgehub.service.interfaces.AcademyProjectService;
import com.knowledgehub.service.interfaces.DocumentService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

@Service
@Transactional
@RequiredArgsConstructor
public class AcademyProjectServiceImpl implements AcademyProjectService {

    private static final String DEFAULT_ICON = "book-open";
    private static final String DEFAULT_COLOR = "#3B82F6";

    private final WorkspaceRepository workspaceRepository;
    private final WorkspaceMemberRepository workspaceMemberRepository;
    private final UserRepository userRepository;
    private final DocumentRepository documentRepository;
    private final ChatSessionRepository chatSessionRepository;
    private final ChatMessageRepository chatMessageRepository;
    private final ChatSessionAttachmentRepository attachmentRepository;
    private final StudyNoteRepository studyNoteRepository;
    private final DocumentService documentService;

    @Override
    @Transactional(readOnly = true)
    public List<AcademyProjectResponse> list(UUID ownerId, boolean includeArchived) {
        List<Workspace> workspaces = includeArchived
                ? workspaceRepository.findByOwnerIdAndHubOrderByPinnedDescUpdatedAtDesc(
                        ownerId, WorkspaceHub.ACADEMY)
                : workspaceRepository.findByOwnerIdAndHubAndArchivedFalseOrderByPinnedDescUpdatedAtDesc(
                        ownerId, WorkspaceHub.ACADEMY);
        return workspaces.stream().map(this::toResponse).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public AcademyProjectResponse get(UUID ownerId, UUID projectId) {
        return toResponse(requireProject(ownerId, projectId));
    }

    @Override
    public AcademyProjectResponse create(UUID ownerId, AcademyProjectCreateRequest request) {
        User owner = userRepository.findById(ownerId)
                .orElseThrow(() -> new ServiceEntityNotFoundException("User not found: " + ownerId));

        Workspace workspace = new Workspace();
        workspace.setName(request.name().trim());
        workspace.setDescription(trimToNull(request.description()));
        workspace.setHub(WorkspaceHub.ACADEMY);
        workspace.setIconKey(trimToNull(request.iconKey()) != null
                ? request.iconKey().trim()
                : DEFAULT_ICON);
        workspace.setColor(trimToNull(request.color()) != null
                ? request.color().trim()
                : DEFAULT_COLOR);
        workspace.setOwner(owner);

        return toResponse(workspaceRepository.save(workspace));
    }

    @Override
    public AcademyProjectResponse update(
            UUID ownerId, UUID projectId, AcademyProjectUpdateRequest request) {
        Workspace workspace = requireProject(ownerId, projectId);

        if (request.name() != null && !request.name().isBlank()) {
            workspace.setName(request.name().trim());
        }
        if (request.description() != null) {
            workspace.setDescription(trimToNull(request.description()));
        }
        if (request.iconKey() != null) {
            workspace.setIconKey(trimToNull(request.iconKey()));
        }
        if (request.color() != null) {
            workspace.setColor(trimToNull(request.color()));
        }
        if (request.pinned() != null) {
            workspace.setPinned(request.pinned());
        }
        if (request.archived() != null) {
            workspace.setArchived(request.archived());
        }
        return toResponse(workspaceRepository.save(workspace));
    }

    @Override
    public void setArchived(UUID ownerId, UUID projectId, boolean archived) {
        Workspace workspace = requireProject(ownerId, projectId);
        workspace.setArchived(archived);
        workspaceRepository.save(workspace);
    }

    @Override
    public void delete(UUID ownerId, UUID projectId) {
        Workspace workspace = requireProject(ownerId, projectId);

        // Xoá theo thứ tự con -> cha để không vi phạm khoá ngoại.
        // Notes có thể trỏ tới session, nên xoá notes trước.
        studyNoteRepository.deleteByWorkspaceId(projectId);
        for (ChatSession session : chatSessionRepository.findByWorkspaceId(projectId)) {
            chatMessageRepository.deleteBySessionId(session.getId());
            attachmentRepository.deleteBySessionId(session.getId());
            chatSessionRepository.delete(session);
        }

        for (Document document : documentRepository.findByWorkspaceId(projectId)) {
            documentService.delete(document.getId(), ownerId);
        }

        workspaceMemberRepository.deleteByWorkspaceId(projectId);
        workspaceRepository.delete(workspace);
    }

    private Workspace requireProject(UUID ownerId, UUID projectId) {
        Workspace workspace = workspaceRepository.findById(projectId)
                .orElseThrow(() -> new ServiceEntityNotFoundException(
                        "Project not found: " + projectId));
        if (workspace.getHub() != WorkspaceHub.ACADEMY
                || workspace.getOwner() == null
                || !ownerId.equals(workspace.getOwner().getId())) {
            throw new ServiceEntityNotFoundException("Project not found: " + projectId);
        }
        return workspace;
    }

    private AcademyProjectResponse toResponse(Workspace workspace) {
        UUID workspaceId = workspace.getId();
        List<Document> documents = documentRepository.findByWorkspaceId(workspaceId);
        List<ChatSession> sessions = chatSessionRepository.findByWorkspaceId(workspaceId);
        List<StudyNote> notes = studyNoteRepository.findByWorkspaceIdOrderByCreatedAtDesc(workspaceId);

        int indexedSources = (int) documents.stream()
                .filter(document -> document.getChunkCount() > 0)
                .count();

        Instant lastActivity = latest(
                workspace.getUpdatedAt(),
                documents.stream().map(Document::getCreatedAt).toList(),
                sessions.stream().map(ChatSession::getUpdatedAt).toList(),
                notes.stream().map(StudyNote::getUpdatedAt).toList());

        return new AcademyProjectResponse(
                workspaceId,
                workspace.getName(),
                workspace.getDescription(),
                workspace.getHub(),
                workspace.getIconKey(),
                workspace.getColor(),
                workspace.isPinned(),
                workspace.isArchived(),
                workspace.getOwner() != null ? workspace.getOwner().getId() : null,
                workspace.getCreatedAt(),
                workspace.getUpdatedAt(),
                documents.size(),
                indexedSources,
                0,
                0,
                sessions.size(),
                notes.size(),
                lastActivity);
    }

    @SafeVarargs
    private final Instant latest(Instant base, List<Instant>... groups) {
        return java.util.stream.Stream.concat(
                        java.util.stream.Stream.of(base),
                        java.util.Arrays.stream(groups)
                                .flatMap(List::stream))
                .filter(java.util.Objects::nonNull)
                .max(Comparator.naturalOrder())
                .orElse(null);
    }

    private String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
