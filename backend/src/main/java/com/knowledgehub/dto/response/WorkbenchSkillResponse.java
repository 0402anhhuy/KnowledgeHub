package com.knowledgehub.dto.response;

/**
 * A skill package discovered on disk at {@code skills/<id>/SKILL.md}.
 */
public record WorkbenchSkillResponse(
        String id,
        String name,
        String description,
        String path,
        int fileCount) {

}
