package com.knowledgehub.document.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.knowledgehub.document.domain.DocumentLifecycle;
import com.knowledgehub.document.domain.DocumentVersion;
import com.knowledgehub.document.domain.ProcessingStatus;
import com.knowledgehub.document.infrastructure.persistence.DocumentVersionRepository;
import com.knowledgehub.entity.Document;
import com.knowledgehub.entity.RagIngestJob;
import com.knowledgehub.repository.DocumentRepository;
import com.knowledgehub.repository.RagIngestJobRepository;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * Public DTO mapping for the v1 Document Management contract (P1.1 §6,
 * P1.13 envelope). Never emits storage path/key, absolute paths, stack traces
 * or internal metadata.
 */
@Component
public class DocumentApiMapper {

    private final DocumentVersionRepository versionRepository;
    private final RagIngestJobRepository jobRepository;
    private final DocumentProcessingProjector projector;
    private final ObjectMapper objectMapper;

    public DocumentApiMapper(
            DocumentVersionRepository versionRepository,
            RagIngestJobRepository jobRepository,
            DocumentProcessingProjector projector,
            ObjectMapper objectMapper) {
        this.versionRepository = versionRepository;
        this.jobRepository = jobRepository;
        this.projector = projector;
        this.objectMapper = objectMapper;
    }

    public Map<String, Object> toVersionDto(DocumentVersion version, boolean isCurrent) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", version.getId());
        dto.put("documentId", version.getDocument() != null ? version.getDocument().getId() : null);
        dto.put("versionNumber", version.getVersionNumber());
        dto.put("filename", version.getOriginalFilename());
        dto.put("originalFilename", version.getOriginalFilename());
        dto.put("mediaType", version.getMediaType());
        dto.put("extension", version.getExtension());
        dto.put("sizeBytes", version.getSizeBytes());
        dto.put("checksumSha256", version.getChecksumSha256());
        dto.put("storageState", version.getStorageState());
        dto.put("createdAt", version.getCreatedAt());
        dto.put("createdBy", version.getCreatedBy());
        dto.put("isCurrent", isCurrent);
        return dto;
    }

    public Map<String, Object> toCurrentVersionSummary(Document document) {
        if (document.getCurrentVersionId() == null) {
            return null;
        }
        DocumentVersion version = versionRepository.findById(document.getCurrentVersionId()).orElse(null);
        if (version == null) {
            return null;
        }
        Map<String, Object> current = new LinkedHashMap<>();
        current.put("id", version.getId());
        current.put("versionNumber", version.getVersionNumber());
        current.put("mediaType", version.getMediaType());
        current.put("sizeBytes", version.getSizeBytes());
        current.put("checksumSha256", version.getChecksumSha256());
        return current;
    }

    public Map<String, Object> toDocumentDto(Document document) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", document.getId());
        dto.put("workspaceId", document.getWorkspace() != null ? document.getWorkspace().getId() : null);
        dto.put("title", document.getTitle() != null ? document.getTitle() : document.getFilename());
        dto.put("filename", document.getFilename());
        dto.put("fileType", document.getFileType());
        dto.put("description", document.getDescription());
        dto.put("status", document.lifecycle().name());
        dto.put("currentVersion", toCurrentVersionSummary(document));
        dto.put("createdBy", document.getCreatedBy());
        dto.put("createdAt", document.getCreatedAt());
        dto.put("updatedAt", document.getUpdatedAt());
        dto.put("rowVersion", document.getRowVersion());
        return dto;
    }

    public Map<String, Object> toDocumentDetailDto(Document document, ProcessingStatus processingStatus) {
        Map<String, Object> dto = toDocumentDto(document);
        dto.put("metadata", readMetadata(document.getMetadata()));
        dto.put("archivedAt", document.getArchivedAt());
        dto.put("processing", processingDto(processingStatus));
        return dto;
    }

    public Map<String, Object> toListItemDto(Document document, ProcessingStatus processingStatus) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", document.getId());
        dto.put("title", document.getTitle() != null ? document.getTitle() : document.getFilename());
        dto.put("filename", document.getFilename());
        dto.put("fileType", document.getFileType());
        dto.put("sizeBytes", document.getFileSizeBytes());
        dto.put("status", document.lifecycle().name());
        dto.put("processingStatus", processingStatus == null ? null : processingStatus.name());
        int currentVersionNumber = 0;
        if (document.getCurrentVersionId() != null) {
            currentVersionNumber = versionRepository.findById(document.getCurrentVersionId())
                    .map(DocumentVersion::getVersionNumber)
                    .orElse(0);
        }
        dto.put("currentVersionNumber", currentVersionNumber);
        dto.put("createdAt", document.getCreatedAt());
        dto.put("updatedAt", document.getUpdatedAt());
        return dto;
    }

    public Map<String, Object> toProcessingSummary(Document document, ProcessingStatus processingStatus) {
        return processingDto(processingStatus);
    }

    public Map<String, Object> toJobDto(RagIngestJob job) {
        Map<String, Object> dto = new LinkedHashMap<>();
        String id = job.getId();
        String safeId = id == null || !id.matches("^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$")
                ? "job_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16)
                : id;
        dto.put("id", safeId);
        dto.put("jobType", job.getJobType() != null ? job.getJobType() : "document.process");
        dto.put("jobVersion", 1);
        dto.put("status", job.processingStatus() != null ? job.processingStatus().name() : null);
        dto.put("progress", job.getProgress());
        dto.put("attemptCount", Math.max(job.getAttemptCount(), job.getAttempts()));
        dto.put("maxAttempts", Math.max(job.getMaxAttempts(), 1));
        dto.put("documentId", job.getDocumentId());
        dto.put("documentVersionId", job.getDocumentVersionId());
        dto.put("availableAt", job.getAvailableAt());
        dto.put("replayOfJobId", job.getReplayOfJobId());
        dto.put("createdAt", job.getCreatedAt());
        dto.put("startedAt", job.getStartedAt());
        dto.put("finishedAt", job.getFinishedAt());
        if (job.getError() != null && !job.getError().isBlank()) {
            Map<String, Object> error = new LinkedHashMap<>();
            error.put("code", job.getErrorCode() != null ? job.getErrorCode() : "PROCESSING_FAILED");
            error.put("message", "Document processing failed");
            dto.put("error", error);
        } else {
            dto.put("error", null);
        }
        return dto;
    }

    public Map<String, Object> toUploadAccepted(Document document, DocumentVersion version, RagIngestJob job) {
        Map<String, Object> accepted = new LinkedHashMap<>();
        accepted.put("document", toDocumentDto(document));
        accepted.put("job", toJobDto(job));
        return accepted;
    }

    public Map<String, Object> toVersionAccepted(DocumentVersion version, RagIngestJob job) {
        Map<String, Object> accepted = new LinkedHashMap<>();
        accepted.put("version", toVersionDto(version, true));
        accepted.put("job", toJobDto(job));
        return accepted;
    }

    private Map<String, Object> processingDto(ProcessingStatus status) {
        Map<String, Object> processing = new LinkedHashMap<>();
        processing.put("status", status == null ? "PENDING" : status.name());
        return processing;
    }

    private JsonNode readMetadata(String raw) {
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode node = objectMapper.readTree(raw);
            return node == null ? objectMapper.createObjectNode() : node;
        } catch (Exception exception) {
            return objectMapper.createObjectNode();
        }
    }

    public DocumentProcessingProjector projector() {
        return projector;
    }
}