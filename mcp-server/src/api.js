export class RagHubApiError extends Error {
    constructor(message, status, payload) {
        super(message);
        this.name = "RagHubApiError";
        this.status = status;
        this.payload = payload;
    }
}

function errorMessage(payload, status) {
    if (payload && typeof payload === "object") {
        const message = payload.message || payload.error || payload.detail;
        if (typeof message === "string" && message.trim()) return message.trim();
    }
    if (typeof payload === "string" && payload.trim()) return payload.trim();
    if (status === 401) return "MCP token không hợp lệ hoặc đã hết hạn.";
    if (status === 403) return "MCP token không có quyền cho thao tác này.";
    if (status === 404) return "Không tìm thấy dữ liệu trong RAG Hub.";
    return `RAG Hub API lỗi (HTTP ${status}).`;
}

/** Client REST tới RAG Hub backend, xác thực bằng Personal Access Token (rhmcp_...). */
export function createApiClient({ baseUrl, token, fetchImpl = fetch }) {
    const base = baseUrl.replace(/\/+$/, "");
    const authToken = token || "";

    async function call(method, path, { query, body, formData } = {}) {
        if (!authToken) {
            throw new RagHubApiError(
                "Thiếu MCP token. Tạo token trong RAG Hub (Account → MCP tokens) rồi set RAG_HUB_MCP_TOKEN.",
                401,
            );
        }
        const url = new URL(`${base}${path}`);
        if (query) {
            for (const [key, value] of Object.entries(query)) {
                if (value !== undefined && value !== null && value !== "") {
                    url.searchParams.set(key, String(value));
                }
            }
        }
        const headers = {
            Accept: "application/json",
            Authorization: `Bearer ${authToken}`,
        };
        if (formData) {
            // FormData: để fetch tự set multipart boundary.
        } else if (body !== undefined) {
            headers["Content-Type"] = "application/json";
        }

        let response;
        try {
            response = await fetchImpl(url, {
                method,
                headers,
                body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
            });
        } catch (err) {
            throw new RagHubApiError(
                `Không kết nối được RAG Hub API tại ${base}: ${err?.message || err}`,
                0,
            );
        }

        const text = await response.text();
        let payload = null;
        if (text) {
            try {
                payload = JSON.parse(text);
            } catch {
                payload = text;
            }
        }
        if (!response.ok) {
            throw new RagHubApiError(errorMessage(payload, response.status), response.status, payload);
        }
        if (payload && typeof payload === "object" && "data" in payload) {
            return payload.data;
        }
        return payload;
    }

    return {
        get: (path, query) => call("GET", path, { query }),
        post: (path, body, query) => call("POST", path, { body: body ?? {}, query }),
        postForm: (path, formData, query) => call("POST", path, { formData, query }),
        delete: (path, query) => call("DELETE", path, { query }),
    };
}
