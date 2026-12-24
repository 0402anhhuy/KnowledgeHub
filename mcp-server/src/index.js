#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createApiClient } from "./api.js";
import { createRagHubServer } from "./server.js";

const config = loadConfig();
if (!config.token) {
    console.error(
        "[rag-hub-mcp] Cảnh báo: thiếu RAG_HUB_MCP_TOKEN. Tạo token trong RAG Hub (Account → MCP tokens) rồi set biến môi trường.",
    );
}

const api = createApiClient({ baseUrl: config.baseUrl, token: config.token });
const server = createRagHubServer({ api, defaultNotebookId: config.defaultNotebookId });
const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[rag-hub-mcp] stdio ready (API: ${config.baseUrl})`);
