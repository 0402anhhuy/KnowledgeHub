import { buildQuery, request } from "@/api/client.js";

export const academyProjectApi = {
    list: ({ includeArchived = false } = {}) =>
        request(`/academy/projects${buildQuery({ includeArchived })}`),

    get: (projectId) => request(`/academy/projects/${projectId}`),

    create: (payload) =>
        request("/academy/projects", {
            method: "POST",
            body: JSON.stringify(payload),
        }),

    update: (projectId, changes) =>
        request(`/academy/projects/${projectId}`, {
            method: "PATCH",
            body: JSON.stringify(changes),
        }),

    archive: (projectId, archived = true) =>
        request(`/academy/projects/${projectId}/archive?archived=${archived}`, {
            method: "POST",
        }),

    remove: (projectId) =>
        request(`/academy/projects/${projectId}`, {
            method: "DELETE",
        }),
};
