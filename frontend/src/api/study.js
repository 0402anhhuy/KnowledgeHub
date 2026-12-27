import { buildQuery, request } from "@/api/client.js";
import { documentApi } from "@/api/documents.js";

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
    uploadSource: (file, workspaceId, sessionId = null) => {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("workspaceId", workspaceId);
        formData.append("courseCode", "NOTEBOOK");
        if (sessionId) formData.append("sessionId", sessionId);
        return request("/documents/upload", { method: "POST", body: formData });
    },

    addSource: (sessionId, source) =>
        request(`/study/sessions/${sessionId}/sources`, {
            method: "POST",
            body: JSON.stringify(source),
        }),

    // Gắn nguồn cho notebook (cần sessionId để dedup hash theo từng notebook).
    importUrlSource: async (sessionId, url, workspaceId) => {
        const uploaded = await documentApi.importUrl(url, workspaceId, "NOTEBOOK", sessionId);
        const document = uploaded?.document || uploaded;
        return request(`/study/sessions/${sessionId}/sources`, {
            method: "POST",
            body: JSON.stringify({ documentId: document.id, checked: true }),
        });
    },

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
                ...(options.tutorMode ? { tutorMode: true } : {}),
                ...(Array.isArray(options.documentIds) && options.documentIds.length > 0
                    ? { documentIds: options.documentIds }
                    : {}),
            }),
            ...(options.signal ? { signal: options.signal } : {}),
        }),

    generateFlashcards: (sessionId) =>
        request(`/study/sessions/${sessionId}/flashcards/generate`, { method: "POST" }),

    listFlashcards: (workspaceId, dueOnly = true) =>
        request(`/study/flashcards${buildQuery({ workspaceId, dueOnly })}`),

    reviewFlashcard: (cardId, rating) =>
        request(`/study/flashcards/${cardId}/review`, {
            method: "POST",
            body: JSON.stringify({ rating }),
        }),

    setFlashcardLearned: (cardId, learned) =>
        request(`/study/flashcards/${cardId}/learned?learned=${learned}`, { method: "PATCH" }),

    generateQuiz: (sessionId) =>
        request(`/study/sessions/${sessionId}/quiz/generate`, { method: "POST" }),

    submitQuiz: (workspaceId, sessionId, items) =>
        request("/study/quizzes/submit", {
            method: "POST",
            body: JSON.stringify({ workspaceId, sessionId, items }),
        }),

    getProgress: (workspaceId) => request(`/study/progress${buildQuery({ workspaceId })}`),

    compareDocuments: (sessionId) =>
        request(`/study/sessions/${sessionId}/compare`, { method: "POST" }),

    // Phản hồi 👍/👎 cho câu trả lời AI: rating "up" | "down" | "" (bỏ phản hồi)
    setMessageFeedback: (sessionId, messageId, rating) =>
        request(`/study/sessions/${sessionId}/messages/${messageId}/feedback`, {
            method: "PATCH",
            body: JSON.stringify({ rating }),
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
