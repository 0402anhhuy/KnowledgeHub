import { buildQuery, request } from "@/api/client.js";

// Notebook học tập của tab Conversations (Academy Hub). Mọi endpoint đều trả về
// đầy đủ StudyWorkspaceResponse để cập nhật cả 3 cột trong một lần.
export const studyApi = {
    // Catalog Studio tool (DB-backed) để render grid công cụ + icon.
    listTools: () => request("/study/tools"),

    // sessionId bỏ trống => BE chọn conversation mới nhất (tạo mới nếu chưa có)
    getWorkspace: ({ ownerId, workspaceId, sessionId } = {}) => {
        return request(`/study${buildQuery({
            ownerId: ownerId,
            workspaceId: workspaceId,
            sessionId: sessionId,
        })}`);
    },

    listSessions: (workspaceId) =>
        request(`/study/sessions${buildQuery({ workspaceId })}`),

    createSession: (workspaceId, title) =>
        request(`/study/sessions${buildQuery({ workspaceId })}`, {
            method: "POST",
            body: JSON.stringify({ title }),
        }),

    renameSession: (sessionId, title) =>
        request(`/study/sessions/${sessionId}`, {
            method: "PATCH",
            body: JSON.stringify({ title }),
        }),

    deleteSession: (sessionId) =>
        request(`/study/sessions/${sessionId}`, {
            method: "DELETE",
        }),

    // Upload file vào workspace của notebook (courseCode = NOTEBOOK để tách khỏi
    // tài liệu khóa học), rồi gắn document vừa tạo làm nguồn.
    uploadSource: (file, workspaceId) => {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("workspaceId", workspaceId);
        formData.append("courseCode", "NOTEBOOK");
        return request("/documents/upload", { method: "POST", body: formData });
    },

    addSource: (sessionId, source) =>
        request(`/study/sessions/${sessionId}/sources`, {
            method: "POST",
            body: JSON.stringify(source),
        }),

    removeSource: (sessionId, attachmentId) =>
        request(`/study/sessions/${sessionId}/sources/${attachmentId}`, {
            method: "DELETE",
        }),

    setSourceChecked: (sessionId, attachmentId, checked) =>
        request(`/study/sessions/${sessionId}/sources/${attachmentId}?checked=${checked}`, {
            method: "PATCH",
        }),

    // "Chọn tất cả"
    setAllSourcesChecked: (sessionId, checked) =>
        request(`/study/sessions/${sessionId}/sources/select-all?checked=${checked}`, {
            method: "PATCH",
        }),

    sendMessage: (sessionId, message, options = {}) =>
        request(`/study/sessions/${sessionId}/messages`, {
            method: "POST",
            body: JSON.stringify({
                message,
                ...(options.provider ? { provider: options.provider } : {}),
                ...(options.model ? { model: options.model } : {}),
            }),
        }),

    runStudioTool: (sessionId, tool) =>
        request(`/study/sessions/${sessionId}/studio`, {
            method: "POST",
            body: JSON.stringify({ tool }),
        }),

    addNote: (ownerId, sessionId, note) => {
        return request(`/study/notes${buildQuery({
            ownerId: ownerId,
            sessionId: sessionId,
        })}`, {
            method: "POST",
            body: JSON.stringify(note),
        });
    },

    deleteNote: (sessionId, noteId) =>
        request(`/study/sessions/${sessionId}/notes/${noteId}`, {
            method: "DELETE",
        }),
};
