package com.knowledgehub.document.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.knowledgehub.document.domain.DocumentLifecycle;
import com.knowledgehub.document.domain.DocumentVersion;
import com.knowledgehub.document.domain.UploadIdempotencyRecord;
import com.knowledgehub.document.infrastructure.persistence.DocumentVersionRepository;
import com.knowledgehub.document.infrastructure.persistence.UploadIdempotencyRepository;
import com.knowledgehub.document.infrastructure.storage.StorageProperties;
import com.knowledgehub.entity.Document;
import com.knowledgehub.entity.DocumentStatus;
import com.knowledgehub.entity.RagIngestJob;
import com.knowledgehub.entity.RagIngestJobStatus;
import com.knowledgehub.entity.Workspace;
import com.knowledgehub.repository.DocumentRepository;
import com.knowledgehub.repository.RagIngestJobRepository;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Transactional commit phase of upload acceptance (P1.2 §3.4 step 10–12).
 *
 * <p>Runs in one DB transaction after the immutable object is durable: creates
 * (or updates) the Document, inserts the immutable DocumentVersion, inserts
 * the durable Job and records the idempotency tuple. Never performs I/O
 * outside the database.</p>
 */
@Service
public class DocumentAcceptanceTransaction {

    private final DocumentRepository documentRepository;
    private final DocumentVersionRepository versionRepository;
    private final RagIngestJobRepository jobRepository;
    private final UploadIdempotencyRepository idempotencyRepository;
    private final DocumentVersionSequence versionSequence;
    private final StorageProperties storageProperties;

    public DocumentAcceptanceTransaction(
            DocumentRepository documentRepository,
            DocumentVersionRepository versionRepository,
            RagIngestJobRepository jobRepository,
            UploadIdempotencyRepository idempotencyRepository,
            DocumentVersionSequence versionSequence,
            StorageProperties storageProperties) {
        this.documentRepository = documentRepository;
        this.versionRepository = versionRepository;
        this.jobRepository = jobRepository;
        this.idempotencyRepository = idempotencyRepository;
        this.versionSequence = versionSequence;
        this.storageProperties = storageProperties;
    }

    @Transactional
    public DocumentUploadService.AcceptedDocument commit(CommitCommand command) {
        Document document;
        int nextVersion;
        if (command.existingDocument() == null) {
            document = new Document();
            document.setId(command.documentId());
            document.setFilename(command.originalFilename());
            document.setTitle(command.title() != null && !command.title().isBlank()
                    ? command.title().trim() : command.originalFilename());
            document.setDescription(command.description());
            document.setFileType(command.extension());
            document.setCourseCode("GEN");
            document.setWorkspace(command.workspace());
            document.setCreatedBy(command.userId());
            document.setLifecycle(DocumentLifecycle.ACTIVE);
            document.setStatus(DocumentStatus.PENDING);
            document.setMetadata(command.metadata() != null && !command.metadata().isNull()
                    ? command.metadata().toString() : "{}");
            nextVersion = 1;
        } else {
            document = command.existingDocument();
            if (command.title() != null && !command.title().isBlank()) {
                document.setTitle(command.title().trim());
            }
            if (command.description() != null) {
                document.setDescription(command.description());
            }
            if (command.metadata() != null && !command.metadata().isNull()) {
                document.setMetadata(command.metadata().toString());
            }
            nextVersion = versionSequence.next(
                    document.getId(), versionRepository.findMaxVersionNumber(document.getId()));
        }

        DocumentVersion version = new DocumentVersion();
        version.setId(command.versionId());
        version.setDocument(document);
        version.setVersionNumber(nextVersion);
        version.setOriginalFilename(command.originalFilename());
        version.setMediaType(command.mediaType());
        version.setMediaTypeDetected(command.mediaType());
        version.setExtension(command.extension());
        version.setSizeBytes(command.sizeBytes());
        version.setChecksumSha256(command.checksumSha256());
        version.setStorageProvider(command.storageProvider());
        version.setStorageKey(command.storageKey());
        version.setStorageObjectVersion(command.storageObjectVersion());
        version.setStorageState(DocumentVersion.STATE_AVAILABLE);
        version.setEncryptionMode(command.encryptionMode());
        version.setCreatedBy(command.userId());

        document.setCurrentVersionId(version.getId());
        document.setFileSizeBytes(command.sizeBytes());
        document.setFileSizeFormatted(formatSize(command.sizeBytes()));
        document.setFileType(command.extension());
        document.setFilename(command.originalFilename());
        document.setStatus(DocumentStatus.UPLOADED);

        // Save the Document first when new so the version FK is satisfied.
        document = documentRepository.save(document);
        version = versionRepository.save(version);

        String jobId = createProcessingJob(document, version, command.workspaceId());
        documentRepository.save(document);

        if (command.idempotencyKey() != null && !command.idempotencyKey().isBlank()) {
            UploadIdempotencyRecord record = new UploadIdempotencyRecord();
            record.setPrincipalId(command.userId());
            record.setWorkspaceId(command.workspaceId());
            record.setEndpoint(command.idempotencyEndpoint());
            record.setIdempotencyKey(command.idempotencyKey().trim());
            record.setFingerprint(command.fingerprint());
            record.setDocumentId(document.getId());
            record.setDocumentVersionId(version.getId());
            record.setJobId(jobId);
            record.setExpiresAt(Instant.now().plus(durationOr(storageProperties.getIdempotencyTtl())));
            idempotencyRepository.save(record);
        }
        return new DocumentUploadService.AcceptedDocument(document, version, jobId);
    }

    private String createProcessingJob(Document document, DocumentVersion version, UUID workspaceId) {
        RagIngestJob previous = jobRepository
                .findFirstByDocumentIdOrderByCreatedAtDesc(document.getId())
                .orElse(null);
        RagIngestJob job = new RagIngestJob();
        job.setId("job_" + UUID.randomUUID().toString().replace("-", ""));
        job.setDocumentId(document.getId());
        job.setWorkspaceId(workspaceId);
        job.setDocumentVersionId(version.getId());
        job.setJobType("document.process");
        job.setSourcePath(version.getStorageKey());
        job.setChecksum(version.getChecksumSha256());
        job.setStatus(RagIngestJobStatus.QUEUED);
        job.setProgress(0d);
        job.setAttempts(0);
        job.setAttemptCount(0);
        job.setMaxAttempts(3);
        job.setAvailableAt(Instant.now());
        if (previous != null) {
            job.setReplayOfJobId(previous.getId());
        }
        jobRepository.save(job);
        return job.getId();
    }

    private static Duration durationOr(Duration value) {
        return value == null || value.isNegative() || value.isZero() ? Duration.ofHours(24) : value;
    }

    private static String formatSize(long bytes) {
        if (bytes < 1024) {
            return bytes + " B";
        }
        if (bytes < 1024 * 1024) {
            return String.format("%.1f KB", bytes / 1024.0);
        }
        return String.format("%.1f MB", bytes / (1024.0 * 1024.0));
    }

    public record CommitCommand(
            UUID userId,
            UUID workspaceId,
            UUID documentId,
            Document existingDocument,
            Workspace workspace,
            UUID versionId,
            String originalFilename,
            String extension,
            String mediaType,
            long sizeBytes,
            String checksumSha256,
            String storageProvider,
            String storageKey,
            String storageObjectVersion,
            String encryptionMode,
            String title,
            String description,
            JsonNode metadata,
            String idempotencyKey,
            String idempotencyEndpoint,
            String fingerprint) {
    }
}