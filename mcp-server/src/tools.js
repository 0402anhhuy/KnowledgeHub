import { z } from "zod";

const truncate = (text, limit = 600) => {
    const value = String(text ?? "");
    if (value.length <= limit) return value;
    return `${value.slice(0, limit)}…`;
};

const textResult = (text) => ({ content: [{ type: "text", text }] });

const wrap = (handler) => async (args) => {
    try {
        const text = await handler(args ?? {});
        return textResult(text);
    } catch (err) {
        return {
            isError: true,
            content: [{ type: "text", text: err?.message || String(err) }],
        };
    }
};

export function lastAssistantMessage(workspace) {
    const messages = Array.isArray(workspace?.messages) ? workspace.messages : [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index];
        if (message?.sender === "ai") {
            return {
                text: String(message.text || "").trim(),
                citations: Array.isArray(message.citations) ? message.citations : [],
            };
        }
    }
    return null;
}

export function formatAnswer(reply, fallback = "Không có câu trả lời từ AI.") {
    if (!reply || !reply.text) return fallback;
    if (!reply.citations.length) return reply.text;
    const citations = reply.citations
        .map((citation, index) => {
            const name = citation.file_name || citation.document_id || "Tài liệu";
            const page = citation.page ? `, tr. ${citation.page}` : "";
            return `[${index + 1}] ${name}${page}`;
        })
        .join("\n");
    return `${reply.text}\n\nNguồn tham khảo:\n${citations}`;
}

export function registerRagHubTools(server, { api, defaultNotebookId }) {
    const resolveNotebookId = (explicit) => {
        const workspaceId = (explicit || defaultNotebookId || "").trim();
        if (!workspaceId) {
            throw new Error(
                "Thiếu notebookId. Truyền notebookId hoặc set biến môi trường RAG_HUB_NOTEBOOK_ID.",
            );
        }
        return workspaceId;
    };

    const listReadyDocumentIds = async (workspaceId, limit = 20) => {
        const documents = await api.get("/documents", { workspaceId });
        return (Array.isArray(documents) ? documents : [])
            .filter((doc) => !doc.status || String(doc.status).toUpperCase() === "READY")
            .slice(0, limit)
            .map((doc) => doc.id)
            .filter(Boolean);
    };

    const attachDocuments = async (sessionId, documentIds) => {
        for (const documentId of documentIds) {
            try {
                await api.post(`/study/sessions/${sessionId}/sources`, {
                    documentId,
                    checked: true,
                });
            } catch {
                // Nguồn đã gắn trước đó hoặc không gắn được — bỏ qua, lỗi thật sẽ lộ khi chạy tool.
            }
        }
    };

    server.registerTool(
        "list_notebooks",
        {
            title: "List notebooks",
            description:
                "Liệt kê các notebook (Academy project) đang mở của người dùng trong RAG Hub.",
            inputSchema: {},
        },
        wrap(async () => {
            const projects = await api.get("/academy/projects", { includeArchived: false });
            const notebooks = (Array.isArray(projects) ? projects : [])
                .filter((project) => !project.archived)
                .map((project) => ({
                    id: project.id,
                    name: project.name,
                    description: project.description ?? "",
                    sourceCount: project.sourceCount ?? null,
                    updatedAt: project.updatedAt ?? null,
                }));
            if (!notebooks.length) return "Chưa có notebook nào.";
            return JSON.stringify(notebooks, null, 2);
        }),
    );

    server.registerTool(
        "list_sources",
        {
            title: "List notebook sources",
            description: "Liệt kê tài liệu/nguồn trong một notebook.",
            inputSchema: {
                notebookId: z.string().optional().describe("ID notebook; bỏ trống dùng RAG_HUB_NOTEBOOK_ID."),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const documents = await api.get("/documents", { workspaceId });
            const sources = (Array.isArray(documents) ? documents : []).map((doc) => ({
                id: doc.id,
                name: doc.title || doc.filename || doc.name || "Tài liệu",
                fileType: doc.fileType || doc.type || "",
                status: doc.status || "",
                chunkCount: doc.chunkCount ?? doc.chunks ?? null,
                createdAt: doc.createdAt || doc.uploadedAt || null,
            }));
            if (!sources.length) return "Notebook chưa có nguồn tài liệu nào.";
            return JSON.stringify(sources, null, 2);
        }),
    );

    server.registerTool(
        "search_sources",
        {
            title: "Search sources",
            description:
                "Tìm các đoạn tài liệu liên quan nhất trong notebook (semantic + keyword). Trả về citation và đoạn trích.",
            inputSchema: {
                notebookId: z.string().optional(),
                query: z.string().min(1).max(2000).describe("Nội dung cần tìm."),
                documentIds: z.array(z.string()).optional().describe("Giới hạn tìm trong vài tài liệu."),
                limit: z.number().int().min(1).max(50).optional(),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const payload = {
                workspaceId,
                query: args.query,
                ...(args.documentIds?.length ? { documentIds: args.documentIds } : {}),
                ...(args.limit ? { limit: args.limit } : {}),
            };
            const data = await api.post("/study/search", payload);
            const results = (Array.isArray(data?.results) ? data.results : []).map((item) => ({
                documentId: item.document_id,
                chunkId: item.chunk_id,
                source: item.source || item.file_name || "",
                page: item.page ?? null,
                score: typeof item.score === "number" ? Number(item.score.toFixed(4)) : item.score,
                text: truncate(item.text, 800),
            }));
            if (!results.length) return "Không tìm thấy đoạn tài liệu liên quan.";
            return JSON.stringify(results, null, 2);
        }),
    );

    server.registerTool(
        "ask_notebook",
        {
            title: "Ask notebook (RAG)",
            description:
                "Hỏi đáp dựa trên tài liệu của notebook, trả lời kèm nguồn tham khảo. Không cần chọn nguồn nếu muốn chat bằng kiến thức chung.",
            inputSchema: {
                notebookId: z.string().optional(),
                question: z.string().min(1).max(2000),
                documentIds: z.array(z.string()).optional().describe("Chỉ hỏi trong các tài liệu này."),
                provider: z.string().optional(),
                model: z.string().optional(),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const created = await api.post(
                "/study/sessions",
                { title: String(args.question).slice(0, 60) },
                { workspaceId },
            );
            const sessionId = created?.sessionId;
            if (!sessionId) throw new Error("Không tạo được phiên chat tạm thời.");
            try {
                if (args.documentIds?.length) {
                    await attachDocuments(sessionId, args.documentIds);
                }
                const workspace = await api.post(`/study/sessions/${sessionId}/messages`, {
                    message: args.question,
                    ...(args.provider ? { provider: args.provider } : {}),
                    ...(args.model ? { model: args.model } : {}),
                    ...(args.documentIds?.length ? { documentIds: args.documentIds } : {}),
                });
                return formatAnswer(lastAssistantMessage(workspace));
            } finally {
                try {
                    await api.delete(`/study/sessions/${sessionId}`);
                } catch {
                    // Không xoá được session tạm — không che lỗi chính.
                }
            }
        }),
    );

    server.registerTool(
        "get_document",
        {
            title: "Get document",
            description: "Lấy thông tin cơ bản của một tài liệu (tên, loại, trạng thái, số chunk).",
            inputSchema: {
                documentId: z.string().min(1),
            },
        },
        wrap(async (args) => {
            const doc = await api.get(`/documents/${args.documentId}`);
            return JSON.stringify(
                {
                    id: doc.id,
                    name: doc.title || doc.filename || doc.name || "",
                    fileType: doc.fileType || doc.type || "",
                    status: doc.status || "",
                    chunkCount: doc.chunkCount ?? doc.chunks ?? null,
                    courseCode: doc.courseCode ?? null,
                    createdAt: doc.createdAt || doc.uploadedAt || null,
                },
                null,
                2,
            );
        }),
    );

    server.registerTool(
        "add_url_source",
        {
            title: "Add URL source",
            description: "Thêm nguồn mới vào notebook từ URL trang web hoặc link YouTube.",
            inputSchema: {
                notebookId: z.string().optional(),
                url: z.string().url().describe("Link http(s) hoặc YouTube."),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const url = new URL(args.url);
            if (url.protocol !== "http:" && url.protocol !== "https:") {
                throw new Error("Chỉ hỗ trợ link http:// hoặc https://.");
            }
            const result = await api.post("/documents/import-url", {
                url: url.toString(),
                workspaceId,
                courseCode: "NOTEBOOK",
            });
            const document = result?.document || result || {};
            return `Đã thêm nguồn: ${document.title || document.filename || url.toString()} (id: ${document.id || "?"}, trạng thái: ${document.status || "đang xử lý"}).`;
        }),
    );

    server.registerTool(
        "generate_study_set",
        {
            title: "Generate study set",
            description:
                "Tạo công cụ Studio từ nguồn của notebook: summary, flashcards, quiz, mindmap, presentation, datatable hoặc compare (cần ≥2 nguồn).",
            inputSchema: {
                notebookId: z.string().optional(),
                tool: z.enum([
                    "summary",
                    "flashcards",
                    "quiz",
                    "mindmap",
                    "presentation",
                    "datatable",
                    "compare",
                ]),
                documentIds: z
                    .array(z.string())
                    .optional()
                    .describe("Nguồn sử dụng; bỏ trống dùng toàn bộ tài liệu READY."),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const documentIds = args.documentIds?.length
                ? args.documentIds
                : await listReadyDocumentIds(workspaceId);
            if (!documentIds.length) {
                throw new Error("Notebook chưa có tài liệu READY nào để chạy Studio.");
            }
            if (args.tool === "compare" && documentIds.length < 2) {
                throw new Error("Cần ít nhất 2 nguồn tài liệu để so sánh.");
            }
            const created = await api.post(
                "/study/sessions",
                { title: `Studio: ${args.tool}` },
                { workspaceId },
            );
            const sessionId = created?.sessionId;
            if (!sessionId) throw new Error("Không tạo được phiên chat tạm thời.");
            try {
                await attachDocuments(sessionId, documentIds);
                const workspace =
                    args.tool === "compare"
                        ? await api.post(`/study/sessions/${sessionId}/compare`, {})
                        : await api.post(`/study/sessions/${sessionId}/studio`, {
                              tool: args.tool,
                          });
                return formatAnswer(
                    lastAssistantMessage(workspace),
                    "Studio không trả về nội dung.",
                );
            } finally {
                try {
                    await api.delete(`/study/sessions/${sessionId}`);
                } catch {
                    // ignore cleanup failure
                }
            }
        }),
    );

    server.registerTool(
        "get_study_progress",
        {
            title: "Get study progress",
            description: "Xem tiến độ học của notebook: thẻ đã học, cần ôn, điểm quiz trung bình.",
            inputSchema: {
                notebookId: z.string().optional(),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const progress = await api.get("/study/progress", { workspaceId });
            return JSON.stringify(progress ?? {}, null, 2);
        }),
    );

    server.registerTool(
        "save_note",
        {
            title: "Save note",
            description: "Lưu ghi chú vào notebook (có thể gắn với một chat session).",
            inputSchema: {
                notebookId: z.string().optional(),
                sessionId: z.string().optional(),
                title: z.string().min(1).max(255),
                content: z.string().max(20000).optional(),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const body = {
                workspaceId,
                ...(args.sessionId ? { sessionId: args.sessionId } : {}),
                title: args.title,
                content: args.content ?? "",
            };
            const query = args.sessionId ? { sessionId: args.sessionId } : undefined;
            await api.post("/study/notes", body, query);
            return `Đã lưu ghi chú "${args.title}" vào notebook ${workspaceId}.`;
        }),
    );
}
