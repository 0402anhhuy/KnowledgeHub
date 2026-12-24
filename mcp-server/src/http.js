#!/usr/bin/env node
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadConfig } from "./config.js";
import { createApiClient } from "./api.js";
import { createRagHubServer } from "./server.js";

const config = loadConfig();
const app = express();
app.use(express.json({ limit: "128kb" }));

const tokenFromRequest = (req) => {
    const header = req.headers.authorization || "";
    if (header.startsWith("Bearer ")) return header.slice(7).trim();
    return "";
};

app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "rag-hub-mcp" });
});

// Stateless Streamable HTTP: mỗi request dùng token riêng của client và một server instance riêng.
app.post("/mcp", async (req, res) => {
    const token = tokenFromRequest(req);
    if (!token) {
        res.status(401).json({
            error: "Missing Authorization: Bearer <RAG_HUB MCP token>",
        });
        return;
    }

    const api = createApiClient({ baseUrl: config.baseUrl, token });
    const server = createRagHubServer({ api, defaultNotebookId: config.defaultNotebookId });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

    res.on("close", () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
    });

    try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
    } catch (err) {
        console.error("[rag-hub-mcp] request failed:", err?.message || err);
        if (!res.headersSent) {
            res.status(500).json({
                jsonrpc: "2.0",
                error: { code: -32603, message: "Internal server error" },
                id: null,
            });
        }
    }
});

const methodNotAllowed = (_req, res) => {
    res.status(405).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed (stateless server)" },
        id: null,
    });
};
app.get("/mcp", methodNotAllowed);
app.delete("/mcp", methodNotAllowed);

app.listen(config.port, config.host, () => {
    console.error(`[rag-hub-mcp] http server on http://${config.host}:${config.port}/mcp`);
});
