import { API_BASE_URL } from "@/api/config.js";
import { buildQuery, request, requestBlob, refreshSession, SESSION_EXPIRED_EVENT } from "@/api/client.js";
import { getSessionToken } from "@/lib/session";

// XHR upload (cần upload progress): gọi API_BASE_URL + endpoint.
const uploadXhr = (endpoint, formData, { onProgress, signal } = {}) => {
    const send = (token) =>
        new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open("POST", `${API_BASE_URL}${endpoint}`);
            if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable && typeof onProgress === "function") {
                    onProgress({
                        loaded: event.loaded,
                        total: event.total,
                        ratio: event.total ? event.loaded / event.total : 0,
                    });
                }
            };
            xhr.onerror = () => reject(new Error("Upload failed. Please try again."));
            xhr.onabort = () => {
                const error = new Error("Upload aborted");
                error.name = "AbortError";
                reject(error);
            };
            xhr.onload = () => {
                let payload = {};
                try {
                    payload = xhr.responseText ? JSON.parse(xhr.responseText) : {};
                } catch {
                    payload = {};
                }
                resolve({ status: xhr.status, payload });
            };
            if (signal) {
                if (signal.aborted) {
                    xhr.abort();
                    return;
                }
                signal.addEventListener("abort", () => xhr.abort(), { once: true });
            }
            xhr.send(formData);
        });

    return (async () => {
        let result = await send(getSessionToken());
        if (result.status === 401) {
            const renewed = await refreshSession();
            if (renewed) result = await send(renewed);
            if (result.status === 401) {
                window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
            }
        }
        if (result.status >= 200 && result.status < 300) return result.payload;
        const payload = result.payload || {};
        const error = new Error(
            payload?.message || payload?.error || payload?.detail || `Request failed with status ${result.status}`,
        );
        error.status = result.status;
        throw error;
    })();
};

export const documentApi = {
    getByWorkspace: (workspaceId, { courseCode, fileType, status } = {}) => {
        return request(`/documents${buildQuery({
            workspaceId: workspaceId,
            courseCode: courseCode && courseCode !== "all" ? courseCode : undefined,
            fileType: fileType && fileType !== "all" ? fileType : undefined,
            status: status,
        })}`);
    },

    getById: (id) => request(`/documents/${id}`),

    upload: (file, workspaceId, courseCode = "GEN", sessionId = null) => {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("workspaceId", workspaceId);
        formData.append("courseCode", courseCode);
        if (sessionId) formData.append("sessionId", sessionId);

        return request("/documents/upload", {
            method: "POST",
            body: formData,
        });
    },

    // Upload có theo dõi tiến độ byte (XHR). onProgress({ loaded, total, ratio }).
    uploadWithProgress: (file, workspaceId, courseCode = "GEN", { sessionId = null, onProgress, signal } = {}) => {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("workspaceId", workspaceId);
        formData.append("courseCode", courseCode);
        if (sessionId) formData.append("sessionId", sessionId);
        return uploadXhr("/documents/upload", formData, { onProgress, signal });
    },

    ingestStatus: (documentId) => request(`/documents/${documentId}/ingest-status`),

    importUrl: (url, workspaceId, courseCode = "GEN", sessionId = null) =>
        request("/documents/import-url", {
            method: "POST",
            body: JSON.stringify({ url, workspaceId, courseCode, ...(sessionId ? { sessionId } : {}) }),
        }),

    create: (workspaceId, documentData) =>
        request(`/documents?workspaceId=${workspaceId}`, {
            method: "POST",
            body: JSON.stringify(documentData),
        }),

    delete: (id) =>
        request(`/documents/${id}`, {
            method: "DELETE",
        }),

    getPreview: (id) => requestBlob(`/documents/${id}/preview`),

    getDownload: (id) => requestBlob(`/documents/${id}/download`),
};
