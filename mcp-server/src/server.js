import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRagHubTools } from "./tools.js";
import { registerRagHubPrompts } from "./prompts.js";
import { registerConnectorTools } from "./connectors.js";

/** Tạo McpServer dùng API client đã cấu hình (token stdio hoặc token trong request HTTP). */
export function createRagHubServer({ api, defaultNotebookId = null, env = process.env, fetchImpl = fetch }) {
    const server = new McpServer(
        { name: "rag-hub", version: "0.1.0" },
        {
            capabilities: {
                tools: {},
                resources: {},
                prompts: {},
            },
        },
    );

    registerRagHubTools(server, { api, defaultNotebookId });
    registerConnectorTools(server, { api, defaultNotebookId, env, fetchImpl });
    registerRagHubPrompts(server, { defaultNotebookId });

    // Resource đọc trực tiếp danh sách nguồn của một notebook.
    server.registerResource(
        "notebook-sources",
        new ResourceTemplate("notebook://{notebookId}/sources", { list: undefined }),
        {
            title: "Notebook sources",
            description: "Danh sách nguồn tài liệu của notebook trong RAG Hub.",
            mimeType: "application/json",
        },
        async (uri, variables) => {
            const notebookId = variables?.notebookId || defaultNotebookId;
            if (!notebookId) {
                throw new Error("Thiếu notebookId trong URI.");
            }
            const documents = await api.get("/documents", { workspaceId: notebookId });
            return {
                contents: [
                    {
                        uri: uri.href,
                        mimeType: "application/json",
                        text: JSON.stringify(Array.isArray(documents) ? documents : [], null, 2),
                    },
                ],
            };
        },
    );

    return server;
}
