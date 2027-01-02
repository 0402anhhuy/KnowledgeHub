package com.knowledgehub.document.application;

import com.knowledgehub.document.domain.DocumentLifecycle;
import com.knowledgehub.document.domain.DocumentLifecycleTransitions;
import com.knowledgehub.document.domain.DocumentPolicy;
import com.knowledgehub.document.domain.ProcessingStatus;
import com.knowledgehub.document.domain.WorkspaceAuthorizationService;
import com.knowledgehub.entity.Document;
import com.knowledgehub.entity.RagIngestJob;
import com.knowledgehub.repository.DocumentRepository;
import com.knowledgehub.repository.RagIngestJobRepository;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Archive / restore / soft-delete use cases (P1.1 §5.2, §5.3, §6.8).
 *
 * <p>Archive retains source bytes and derived assets; soft delete marks the
 * Document DELETED and leaves physical purge to a separate retention
 * operation. All actions resolve the Document by ID and derive authorization
 * from the persisted Workspace relationship.</p>
 */
@Service
public class DocumentLifecycleService {

    private final DocumentRepository documentRepository;
    private final RagIngestJobRepository jobRepository;
    private final WorkspaceAuthorizationService authorizationService;
    private final DocumentProcessingProjector projector;
    private final StorageCleanupWorker cleanupWorker;

    public DocumentLifecycleService(
            DocumentRepository documentRepository,
            RagIngestJobRepository jobRepository,
            WorkspaceAuthorizationService authorizationService,
            DocumentProcessingProjector projector,
            StorageCleanupWorker cleanupWorker) {
        this.documentRepository = documentRepository;
        this.jobRepository = jobRepository;
        this.authorizationService = authorizationService;
        this.projector = projector;
        this.cleanupWorker = cleanupWorker;
    }

    @Transactional
    public Document archive(UUID userId, UUID documentId) {
        Document document = requireDocument(documentId);
        authorizationService.requirePermission(
                userId, document.getWorkspace().getId(), DocumentPolicy.Action.ARCHIVE,
                userId.equals(document.getCreatedBy()));
        if (document.lifecycle() == DocumentLifecycle.DELETED) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Deleted document cannot be archived");
        }
        DocumentLifecycleTransitions.archive(document);
        return documentRepository.save(document);
    }

    @Transactional
    public Document restore(UUID userId, UUID documentId) {
        Document document = requireDocument(documentId);
        authorizationService.requirePermission(
                userId, document.getWorkspace().getId(), DocumentPolicy.Action.RESTORE,
                userId.equals(document.getCreatedBy()));
        DocumentLifecycleTransitions.restore(document);
        // Recompute legacy status from the current version's processing projection.
        List<RagIngestJob> jobs = jobRepository.findByDocumentIdOrderByCreatedAtDesc(document.getId());
        ProcessingStatus projection = projector.project(document, jobs);
        document.applyLegacyStatus(projection);
        return documentRepository.save(document);
    }

    @Transactional
    public Document softDelete(UUID userId, UUID documentId) {
        Document document = requireDocument(documentId);
        authorizationService.requirePermission(
                userId, document.getWorkspace().getId(), DocumentPolicy.Action.DELETE,
                userId.equals(document.getCreatedBy()));
        DocumentLifecycleTransitions.softDelete(document);
        Document saved = documentRepository.save(document);
        // P1.2 §6.2: record durable cleanup intent transactionally; physical
        // deletion is asynchronous and retention-gated (StorageCleanupWorker).
        if (document.getWorkspace() != null) {
            cleanupWorker.scheduleSoftDeleteCleanup(document.getId(), document.getWorkspace().getId());
        }
        return saved;
    }

    private Document requireDocument(UUID documentId) {
        return documentRepository.findById(documentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
    }
}