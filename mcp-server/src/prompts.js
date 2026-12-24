import { z } from "zod";

/** Prompt mẫu để client (Claude/Cursor) chèn nhanh vào cuộc hội thoại. */
export function registerRagHubPrompts(server, { defaultNotebookId }) {
    const notebookArg = z
        .string()
        .optional()
        .describe("ID notebook; bỏ trống dùng RAG_HUB_NOTEBOOK_ID.");

    server.registerPrompt(
        "tom-tat-tai-lieu",
        {
            title: "Tóm tắt tài liệu",
            description: "Tóm tắt các ý chính của một notebook trong RAG Hub.",
            argsSchema: { notebookId: notebookArg },
        },
        ({ notebookId }) => {
            const id = notebookId || defaultNotebookId || "<notebookId>";
            return {
                messages: [
                    {
                        role: "user",
                        content: {
                            type: "text",
                            text: `Hãy dùng tool ask_notebook với notebookId="${id}" để tóm tắt những ý chính trong tài liệu của notebook này. Nêu rõ nguồn tham khảo.`,
                        },
                    },
                ],
            };
        },
    );

    server.registerPrompt(
        "tao-10-cau-hoi",
        {
            title: "Tạo 10 câu hỏi",
            description: "Tạo 10 câu hỏi ôn tập từ nguồn tài liệu của notebook.",
            argsSchema: { notebookId: notebookArg },
        },
        ({ notebookId }) => {
            const id = notebookId || defaultNotebookId || "<notebookId>";
            return {
                messages: [
                    {
                        role: "user",
                        content: {
                            type: "text",
                            text: `Hãy dùng tool generate_study_set với notebookId="${id}" và tool="quiz" để tạo 10 câu hỏi ôn tập từ nguồn tài liệu của notebook này, kèm đáp án.`,
                        },
                    },
                ],
            };
        },
    );
}
