export function loadConfig(env = process.env) {
    const baseUrl = (env.RAG_HUB_API_URL || "http://localhost:8080/api").replace(
        /\/+$/,
        "",
    );
    const token = (env.RAG_HUB_MCP_TOKEN || "").trim();
    const defaultNotebookId = (env.RAG_HUB_NOTEBOOK_ID || "").trim() || null;
    const port = Number(env.RAG_HUB_MCP_HTTP_PORT || env.PORT || 8787);
    const host = env.RAG_HUB_MCP_HTTP_HOST || "127.0.0.1";
    return { baseUrl, token, defaultNotebookId, port, host };
}
