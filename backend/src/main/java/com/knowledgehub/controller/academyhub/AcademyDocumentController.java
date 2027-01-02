package com.knowledgehub.controller.academyhub;

import com.knowledgehub.document.domain.DocumentPolicy;
import com.knowledgehub.document.domain.WorkspaceAuthorizationService;
import com.knowledgehub.dto.request.DocumentCreateRequest;
import com.knowledgehub.dto.request.DocumentUpdateRequest;
import com.knowledgehub.dto.response.DocumentResponse;
import com.knowledgehub.entity.Document;
import com.knowledgehub.entity.DocumentStatus;
import com.knowledgehub.entity.User;
import com.knowledgehub.rag.RagCallContext;
import com.knowledgehub.rag.RagServiceClient;
import com.knowledgehub.repository.DocumentRepository;
import com.knowledgehub.service.interfaces.DocumentService;
import jakarta.validation.Valid;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.Resource;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

/**
 * Legacy {@code /api/documents} compatibility adapter (P1.1 §2.2, §6.1).
 *
 * <p>Behavior is preserved for existing clients while write paths now use the
 * action-based Workspace policy instead of the membership-only read helper.
 * New features live under {@code /api/v1}.</p>
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/documents")
public class AcademyDocumentController {

    private final DocumentService documentService;
    private final WorkspaceAuthorizationService authorizationService;
    private final DocumentRepository documentRepository;
    private final RagServiceClient ragServiceClient;

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<DocumentResponse> uploadDocument(
            @AuthenticationPrincipal User user,
            @RequestParam("file") MultipartFile file,
            @RequestParam("workspaceId") UUID workspaceId,
            @RequestParam(value = "courseCode", defaultValue = "GEN") String courseCode,
            @RequestParam(value = "sessionId", required = false) UUID sessionId) throws IOException {
        requireUser(user);
        authorizationService.requirePermission(user.getId(), workspaceId, DocumentPolicy.Action.UPLOAD);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(documentService.upload(file, workspaceId, courseCode, user.getId(), sessionId));
    }

    @PostMapping("/import-url")
    public ResponseEntity<DocumentResponse> importUrl(
            @AuthenticationPrincipal User user,
            @Valid @RequestBody ImportUrlRequest request) {
        requireUser(user);
        authorizationService.requirePermission(user.getId(), request.workspaceId(), DocumentPolicy.Action.UPLOAD);
        String courseCode = request.courseCode() == null || request.courseCode().isBlank()
                ? "GEN"
                : request.courseCode();
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(documentService.importUrl(request.url(), request.workspaceId(), courseCode, user.getId()));
    }

    public record ImportUrlRequest(
            @jakarta.validation.constraints.NotBlank String url,
            @jakarta.validation.constraints.NotNull UUID workspaceId,
            String courseCode) {}

    @PostMapping
    public ResponseEntity<DocumentResponse> create(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId,
            @Valid @RequestBody DocumentCreateRequest request) {
        requireUser(user);
        authorizationService.requirePermission(user.getId(), workspaceId, DocumentPolicy.Action.UPLOAD);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(documentService.create(request, workspaceId));
    }

    @GetMapping("/{id}")
    public ResponseEntity<DocumentResponse> getById(@AuthenticationPrincipal User user, @PathVariable UUID id) {
        requireDocumentAccess(user, id, DocumentPolicy.Action.READ);
        return ResponseEntity.ok(documentService.getById(id));
    }

    @GetMapping
    public ResponseEntity<List<DocumentResponse>> getByWorkspace(
            @AuthenticationPrincipal User user,
            @RequestParam UUID workspaceId,
            @RequestParam(required = false) String courseCode,
            @RequestParam(required = false) String fileType,
            @RequestParam(required = false) DocumentStatus status) {
        requireUser(user);
        authorizationService.requirePermission(user.getId(), workspaceId, DocumentPolicy.Action.READ);
        if (status != null) {
            return ResponseEntity.ok(documentService.getByWorkspaceAndStatus(workspaceId, status));
        }
        return ResponseEntity.ok(documentService.getByWorkspace(workspaceId, courseCode, fileType));
    }

    @GetMapping("/{id}/download")
    public ResponseEntity<Resource> downloadDocument(@AuthenticationPrincipal User user, @PathVariable UUID id) {
        requireDocumentAccess(user, id, DocumentPolicy.Action.DOWNLOAD);
        Resource resource = documentService.loadAsResource(id);
        return ResponseEntity.ok()
                .contentType(MediaTypeFactory.getMediaType(resource.getFilename())
                        .orElse(MediaType.APPLICATION_OCTET_STREAM))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + resource.getFilename() + "\"")
                .header("X-Content-Type-Options", "nosniff")
                .body(resource);
    }

    @GetMapping("/{id}/preview")
    public ResponseEntity<Resource> previewDocument(@AuthenticationPrincipal User user, @PathVariable UUID id) {
        requireDocumentAccess(user, id, DocumentPolicy.Action.DOWNLOAD);
        Resource resource = documentService.loadAsResource(id);
        String filename = resource.getFilename();

        MediaType mediaType = MediaTypeFactory.getMediaType(filename)
                .orElse(MediaType.APPLICATION_OCTET_STREAM);

        return ResponseEntity.ok()
                .contentType(mediaType)
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + filename + "\"")
                .header("X-Content-Type-Options", "nosniff")
                .body(resource);
    }

    @GetMapping("/{id}/ingest-status")
    public ResponseEntity<Map<String, Object>> ingestStatus(
            @AuthenticationPrincipal User user, @PathVariable UUID id) {
        requireDocumentAccess(user, id, DocumentPolicy.Action.READ);
        DocumentResponse document = documentService.getById(id);
        UUID workspaceId = document.workspaceId();
        RagCallContext context = RagCallContext.of(user.getId(), null, workspaceId);
        Map<String, Object> status = ragServiceClient.documentStatus(id.toString(), context);
        Object rawStatus = status.get("status");
        Object rawChunks = status.get("total_chunks");
        Integer chunkCount = rawChunks instanceof Number number ? number.intValue() : null;
        // Đồng bộ trạng thái cuối vào Document để danh sách tài liệu hiển thị đúng.
        if (rawStatus != null) {
            documentService.syncIngestStatus(id, rawStatus.toString(), chunkCount);
        }
        return ResponseEntity.ok(status);
    }

    @PatchMapping("/{id}")
    public ResponseEntity<DocumentResponse> update(
            @AuthenticationPrincipal User user,
            @PathVariable UUID id,
            @Valid @RequestBody DocumentUpdateRequest changes) {
        requireDocumentAccess(user, id, DocumentPolicy.Action.UPDATE);
        return ResponseEntity.ok(documentService.update(id, changes));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal User user, @PathVariable UUID id) {
        requireDocumentAccess(user, id, DocumentPolicy.Action.DELETE);
        documentService.delete(id, user.getId());
        return ResponseEntity.noContent().build();
    }

    private void requireDocumentAccess(User user, UUID documentId, DocumentPolicy.Action action) {
        requireUser(user);
        Document document = documentRepository.findById(documentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found"));
        if (document.isDeleted() && action != DocumentPolicy.Action.READ) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Document not found");
        }
        authorizationService.requirePermission(
                user.getId(), document.getWorkspace().getId(), action,
                user.getId().equals(document.getCreatedBy()));
    }

    private static void requireUser(User user) {
        if (user == null || user.getId() == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication is required");
        }
    }
}