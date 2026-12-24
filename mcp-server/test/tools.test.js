import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createRagHubServer } from "../src/server.js";
import { createApiClient, RagHubApiError } from "../src/api.js";

function createFakeApi() {
    const calls = [];
    let sessionCounter = 0;
    const workspace = (sessionId, messages = []) => ({
        sessionId,
        workspaceId: "nb-1",
        title: "Test",
        sources: [],
        messages,
        notes: [],
        tools: [],
        activeSourceCount: 0,
    });

    return {
        calls,
        async get(path, query) {
            calls.push({ method: "GET", path, query });
            if (path === "/academy/projects") {
                return [{ id: "nb-1", name: "Notebook A", description: "", archived: false }];
            }
            if (path === "/documents") {
                return [
                    { id: "doc-1", title: "Slide 1.pdf", fileType: "pdf", status: "READY", chunkCount: 5 },
                ];
            }
            if (path === "/study/progress") {
                return { learnedCards: 3, totalCards: 10, dueCards: 2, quizAttempts: 1, quizAverage: 80 };
            }
            if (path.startsWith("/documents/")) {
                return { id: "doc-1", title: "Slide 1.pdf", status: "READY", chunkCount: 5 };
            }
            throw new Error(`Unexpected GET ${path}`);
        },
        async post(path, body, query) {
            calls.push({ method: "POST", path, body, query });
            if (path === "/study/sessions") {
                sessionCounter += 1;
                return workspace(`s-${sessionCounter}`);
            }
            if (path === "/study/search") {
                return {
                    workspaceId: "nb-1",
                    query: body.query,
                    results: [
                        {
                            document_id: "doc-1",
                            chunk_id: "chunk-1",
                            source: "Slide 1.pdf",
                            page: 2,
                            score: 0.91,
                            text: "Nội dung liên quan",
                        },
                    ],
                };
            }
            if (path.endsWith("/messages")) {
                return workspace("s-1", [
                    { sender: "user", text: body.message },
                    {
                        sender: "ai",
                        text: "Câu trả lời mẫu",
                        citations: [{ file_name: "Slide 1.pdf", page: 2 }],
                    },
                ]);
            }
            if (path.endsWith("/studio")) {
                return workspace("s-1", [
                    { sender: "ai", text: "Bộ thẻ ghi nhớ mẫu", citations: [] },
                ]);
            }
            if (path === "/documents/import-url") {
                return { document: { id: "doc-2", title: "Web", status: "PENDING" } };
            }
            if (path === "/study/notes") {
                return workspace("s-1");
            }
            if (path.includes("/sources")) {
                return workspace("s-1");
            }
            throw new Error(`Unexpected POST ${path}`);
        },
        async delete(path) {
            calls.push({ method: "DELETE", path });
            return null;
        },
    };
}

async function connectClient(api = createFakeApi()) {
    const server = createRagHubServer({ api, defaultNotebookId: "nb-1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "rag-hub-test", version: "1.0.0" });
    await client.connect(clientTransport);
    return { api, client, server };
}

test("lists all RAG Hub MCP tools", async () => {
    const { client, server } = await connectClient();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [
        "add_url_source",
        "ask_notebook",
        "drive_import_folder",
        "generate_study_set",
        "get_document",
        "get_study_progress",
        "list_notebooks",
        "list_sources",
        "notion_import_page",
        "obsidian_import_vault",
        "save_note",
        "search_sources",
        "youtube_playlist_import",
    ]);
    await client.close();
    await server.close();
});

test("list_notebooks returns notebooks", async () => {
    const { client, server } = await connectClient();
    const result = await client.callTool({ name: "list_notebooks", arguments: {} });
    assert.match(result.content[0].text, /Notebook A/);
    await client.close();
    await server.close();
});

test("ask_notebook creates, asks and cleans up an ephemeral session", async () => {
    const { api, client, server } = await connectClient();
    const result = await client.callTool({
        name: "ask_notebook",
        arguments: { question: "Tài liệu nói gì?" },
    });
    const text = result.content[0].text;
    assert.match(text, /Câu trả lời mẫu/);
    assert.match(text, /Slide 1\.pdf/);
    assert.ok(api.calls.some((call) => call.method === "POST" && call.path.endsWith("/messages")));
    assert.ok(api.calls.some((call) => call.method === "DELETE" && call.path === "/study/sessions/s-1"));
    await client.close();
    await server.close();
});

test("search_sources proxies retrieval results", async () => {
    const { client, server } = await connectClient();
    const result = await client.callTool({
        name: "search_sources",
        arguments: { query: "liên quan" },
    });
    const parsed = JSON.parse(result.content[0].text);
    assert.equal(parsed[0].documentId, "doc-1");
    assert.equal(parsed[0].page, 2);
    await client.close();
    await server.close();
});

test("generate_study_set runs studio tool with ready documents", async () => {
    const { api, client, server } = await connectClient();
    const result = await client.callTool({
        name: "generate_study_set",
        arguments: { tool: "flashcards" },
    });
    assert.match(result.content[0].text, /Bộ thẻ ghi nhớ mẫu/);
    assert.ok(
        api.calls.some(
            (call) =>
                call.method === "POST" &&
                call.path === "/study/sessions/s-1/sources" &&
                call.body.documentId === "doc-1",
        ),
    );
    await client.close();
    await server.close();
});

test("api client unwraps envelope and surfaces API errors", async () => {
    const fetchImpl = async () =>
        new Response(JSON.stringify({ success: true, data: [{ id: "nb-1" }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        });
    const api = createApiClient({ baseUrl: "http://example.test/api", token: "rhmcp_x", fetchImpl });
    const data = await api.get("/academy/projects");
    assert.equal(data[0].id, "nb-1");

    const failingFetch = async () =>
        new Response(JSON.stringify({ message: "Bật ít nhất một nguồn" }), { status: 400 });
    const failingApi = createApiClient({ baseUrl: "http://example.test/api", token: "rhmcp_x", fetchImpl: failingFetch });
    await assert.rejects(
        () => failingApi.post("/study/search", { query: "x" }),
        (err) => err instanceof RagHubApiError && /Bật ít nhất một nguồn/.test(err.message),
    );
});
