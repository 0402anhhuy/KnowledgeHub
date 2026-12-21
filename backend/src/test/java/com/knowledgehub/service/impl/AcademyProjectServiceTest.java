package com.knowledgehub.service.impl;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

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
import com.knowledgehub.service.interfaces.DocumentService;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class AcademyProjectServiceTest {

    @Test
    void rejectsProjectOwnedByAnotherUser() {
        WorkspaceRepository workspaces = mock(WorkspaceRepository.class);
        UUID projectId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        UUID otherUserId = UUID.randomUUID();

        User owner = new User();
        owner.setId(ownerId);

        Workspace workspace = new Workspace();
        workspace.setId(projectId);
        workspace.setHub(WorkspaceHub.ACADEMY);
        workspace.setOwner(owner);

        when(workspaces.findById(projectId)).thenReturn(Optional.of(workspace));

        AcademyProjectServiceImpl service = new AcademyProjectServiceImpl(
                workspaces,
                mock(WorkspaceMemberRepository.class),
                mock(UserRepository.class),
                mock(DocumentRepository.class),
                mock(ChatSessionRepository.class),
                mock(ChatMessageRepository.class),
                mock(ChatSessionAttachmentRepository.class),
                mock(StudyNoteRepository.class),
                mock(DocumentService.class));

        assertThrows(
                ServiceEntityNotFoundException.class,
                () -> service.get(otherUserId, projectId));
    }

    @Test
    void rejectsGeneralWorkspaceAsAcademyProject() {
        WorkspaceRepository workspaces = mock(WorkspaceRepository.class);
        UUID projectId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();

        User owner = new User();
        owner.setId(ownerId);

        Workspace workspace = new Workspace();
        workspace.setId(projectId);
        workspace.setHub(WorkspaceHub.GENERAL);
        workspace.setOwner(owner);

        when(workspaces.findById(projectId)).thenReturn(Optional.of(workspace));

        AcademyProjectServiceImpl service = new AcademyProjectServiceImpl(
                workspaces,
                mock(WorkspaceMemberRepository.class),
                mock(UserRepository.class),
                mock(DocumentRepository.class),
                mock(ChatSessionRepository.class),
                mock(ChatMessageRepository.class),
                mock(ChatSessionAttachmentRepository.class),
                mock(StudyNoteRepository.class),
                mock(DocumentService.class));

        assertThrows(
                ServiceEntityNotFoundException.class,
                () -> service.get(ownerId, projectId));
    }
}

