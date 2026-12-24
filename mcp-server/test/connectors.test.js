import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createRagHubServer } from "../src/server.js";
import { parseYoutubeFeed, parseYoutubeUrl } from "../src/connectors.js";

function createFakeApi() {
    const uploads = [];
    const posts = [];
    return {
        uploads,
        posts,
        async post(url, body) {
            posts.push({ url, body });
            return { document: { id: "doc-url-1", title: body?.url || "url" } };
        },
        async postForm(url, formData) {
            const file = formData.get("file");
            uploads.push({
                url,
                filename: file?.name || "",
                size: file?.size || 0,
                workspaceId: formData.get("workspaceId"),
            });
            return { document: { id: `doc-up-${uploads.length}` } };
        },
        async get() {
            return [];
        },
        async delete() {
            return null;
        },
    };
}

async function connect({ api, env = {}, fetchImpl } = {}) {
    const server = createRagHubServer({
        api: api || createFakeApi(),
        defaultNotebookId: "nb-1",
        env,
        fetchImpl: fetchImpl || fetch,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "rag-hub-connector-test", version: "1.0.0" });
    await client.connect(clientTransport);
    return { client, server };
}

const FEED_XML = `<?xml version="1.0"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <entry><yt:videoId>vid1</yt:videoId><title>Bài 1</title></entry>
  <entry><yt:videoId>vid2</yt:videoId><title>Bài 2</title></entry>
</feed>`;

test("parses youtube playlist and video URLs", () => {
    assert.deepEqual(parseYoutubeUrl("https://www.youtube.com/playlist?list=PL123"), {
        type: "playlist",
        id: "PL123",
    });
    assert.deepEqual(parseYoutubeUrl("https://youtu.be/abc"), { type: "video", id: "abc" });
    const feed = parseYoutubeFeed(FEED_XML);
    assert.equal(feed.length, 2);
    assert.equal(feed[0].url, "https://www.youtube.com/watch?v=vid1");
});

test("youtube_playlist_import sends each video to import-url", async () => {
    const api = createFakeApi();
    const fetchImpl = async (url) => {
        assert.match(String(url), /feeds\/videos\.xml\?playlist_id=PL123/);
        return new Response(FEED_XML, { status: 200 });
    };
    const { client, server } = await connect({ api, fetchImpl });
    const result = await client.callTool({
        name: "youtube_playlist_import",
        arguments: { url: "https://www.youtube.com/playlist?list=PL123" },
    });
    assert.match(result.content[0].text, /Đã thêm 2 video/);
    assert.equal(api.posts.length, 2);
    assert.deepEqual(api.posts[0].body, {
        url: "https://www.youtube.com/watch?v=vid1",
        workspaceId: "nb-1",
        courseCode: "NOTEBOOK",
    });
    await client.close();
    await server.close();
});

test("obsidian_import_vault uploads markdown files from configured vault", async () => {
    const vault = mkdtempSync(path.join(tmpdir(), "rag-vault-"));
    try {
        mkdirSync(path.join(vault, "sub"), { recursive: true });
        writeFileSync(path.join(vault, "a.md"), "# Note A", "utf-8");
        writeFileSync(path.join(vault, "sub", "b.md"), "# Note B", "utf-8");
        writeFileSync(path.join(vault, "ignore.txt"), "no", "utf-8");

        const api = createFakeApi();
        const { client, server } = await connect({ api, env: { RAG_HUB_OBSIDIAN_VAULT: vault } });
        const result = await client.callTool({
            name: "obsidian_import_vault",
            arguments: { maxFiles: 5 },
        });
        assert.match(result.content[0].text, /Đã thêm 2 ghi chú/);
        assert.deepEqual(
            api.uploads.map((item) => item.filename).sort(),
            ["a.md", "b.md"],
        );
        assert.equal(api.uploads[0].workspaceId, "nb-1");

        const missing = await client.callTool({
            name: "obsidian_import_vault",
            arguments: { folder: "../../etc" },
        });
        assert.equal(missing.isError, true);
        await client.close();
        await server.close();
    } finally {
        rmSync(vault, { recursive: true, force: true });
    }
});

test("connectors require their tokens and explain how to configure", async () => {
    const { client, server } = await connect({ env: {} });
    const drive = await client.callTool({
        name: "drive_import_folder",
        arguments: { folderId: "folder-1" },
    });
    assert.equal(drive.isError, true);
    assert.match(drive.content[0].text, /RAG_HUB_GOOGLE_ACCESS_TOKEN/);

    const notion = await client.callTool({
        name: "notion_import_page",
        arguments: { pageUrlOrId: "https://www.notion.so/Page-0123456789abcdef0123456789abcdef" },
    });
    assert.equal(notion.isError, true);
    assert.match(notion.content[0].text, /RAG_HUB_NOTION_TOKEN/);
    await client.close();
    await server.close();
});
