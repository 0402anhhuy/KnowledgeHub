package com.knowledgehub.service.interfaces;

import com.knowledgehub.dto.request.AcademyProjectCreateRequest;
import com.knowledgehub.dto.request.AcademyProjectUpdateRequest;
import com.knowledgehub.dto.response.AcademyProjectResponse;

import java.util.List;
import java.util.UUID;

/**
 * Academy Project = notebook độc lập (workspace hub ACADEMY).
 */
public interface AcademyProjectService {

    List<AcademyProjectResponse> list(UUID ownerId, boolean includeArchived);

    AcademyProjectResponse get(UUID ownerId, UUID projectId);

    AcademyProjectResponse create(UUID ownerId, AcademyProjectCreateRequest request);

    AcademyProjectResponse update(UUID ownerId, UUID projectId, AcademyProjectUpdateRequest request);

    void setArchived(UUID ownerId, UUID projectId, boolean archived);

    void delete(UUID ownerId, UUID projectId);
}
