import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

const truncate = (value, limit) => {
    const text = String(value ?? "");
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
};

const wrap = (handler) => async (args) => {
    try {
        const text = await handler(args ?? {});
        return { content: [{ type: "text", text }] };
    } catch (err) {
        return { isError: true, content: [{ type: "text", text: err?.message || String(err) }] };
    }
};

const decodeXml = (text) =>
    String(text || "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");

/** Tách playlist id / video id khỏi URL YouTube. */
export function parseYoutubeUrl(rawUrl) {
    const url = new URL(rawUrl);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
        const id = url.pathname.replace(/^\/+/, "").split("/")[0];
        if (id) return { type: "video", id };
    }
    const list = url.searchParams.get("list");
    if (list) return { type: "playlist", id: list };
    const v = url.searchParams.get("v");
    if (v) return { type: "video", id: v };
    const shorts = url.pathname.match(/\/shorts\/([A-Za-z0-9_-]+)/);
    if (shorts) return { type: "video", id: shorts[1] };
    throw new Error("Link YouTube không hợp lệ (cần playlist list=... hoặc video v=...).");
}

export function parseYoutubeFeed(xml) {
    const videos = [];
    const entryPattern = /<entry>([\s\S]*?)<\/entry>/g;
    let match;
    while ((match = entryPattern.exec(xml)) !== null) {
        const entry = match[1];
        const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1];
        const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1];
        if (videoId) {
            videos.push({
                id: videoId.trim(),
                title: decodeXml(title || videoId).trim(),
                url: `https://www.youtube.com/watch?v=${videoId.trim()}`,
            });
        }
    }
    return videos;
}

/** Upload file (Buffer) vào workspace RAG Hub (multipart /documents/upload). */
export async function uploadBlobToNotebook(api, { buffer, filename, mimeType, workspaceId }) {
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: mimeType }), filename);
    form.append("workspaceId", String(workspaceId));
    form.append("courseCode", "NOTEBOOK");
    const uploaded = await api.postForm("/documents/upload", form);
    return uploaded?.document || uploaded;
}

const listMarkdownFiles = async (root, folder, limit) => {
    const results = [];
    const walk = async (dir) => {
        if (results.length >= limit) return;
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (results.length >= limit) break;
            if (entry.name.startsWith(".")) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await walk(full);
            } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
                results.push(full);
            }
        }
    };
    const start = folder ? path.resolve(root, folder) : path.resolve(root);
    const resolvedRoot = path.resolve(root);
    if (start !== resolvedRoot && !start.startsWith(resolvedRoot + path.sep)) {
        throw new Error("Thư mục con nằm ngoài vault được cấu hình.");
    }
    await walk(start);
    return results;
};

/**
 * Connector tools: kéo nguồn từ ngoài vào notebook RAG Hub.
 * - YouTube playlist qua RSS (không cần API key).
 * - Obsidian vault local (cấu hình RAG_HUB_OBSIDIAN_VAULT).
 * - Google Drive folder (cấu hình RAG_HUB_GOOGLE_ACCESS_TOKEN).
 * - Notion page (cấu hình RAG_HUB_NOTION_TOKEN).
 */
export function registerConnectorTools(
    server,
    { api, defaultNotebookId, env = process.env, fetchImpl = fetch },
) {
    const resolveNotebookId = (explicit) => {
        const workspaceId = (explicit || defaultNotebookId || "").trim();
        if (!workspaceId) {
            throw new Error(
                "Thiếu notebookId. Truyền notebookId hoặc set biến môi trường RAG_HUB_NOTEBOOK_ID.",
            );
        }
        return workspaceId;
    };

    server.registerTool(
        "youtube_playlist_import",
        {
            title: "Import YouTube playlist",
            description:
                "Nhập các video trong playlist YouTube (hoặc video lẻ) vào notebook dưới dạng nguồn âm thanh/transcript.",
            inputSchema: {
                notebookId: z.string().optional(),
                url: z.string().url().describe("Link playlist (list=...) hoặc video YouTube."),
                maxItems: z.number().int().min(1).max(30).optional(),
            },
        },
        wrap(async (args) => {
            const workspaceId = resolveNotebookId(args.notebookId);
            const parsed = parseYoutubeUrl(args.url);
            const maxItems = Math.min(30, Math.max(1, args.maxItems || 10));
            const items =
                parsed.type === "video"
                    ? [{ url: `https://www.youtube.com/watch?v=${parsed.id}`, title: parsed.id }]
                    : parseYoutubeFeed(
                          await fetchImpl(
                              `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(parsed.id)}`,
                          ).then((res) => {
                              if (!res.ok) throw new Error(`Không đọc được playlist YouTube (HTTP ${res.status}).`);
                              return res.text();
                          }),
                      );
            if (!items.length) return "Playlist không có video nào.";
            const imported = [];
            for (const item of items.slice(0, maxItems)) {
                const result = await api.post("/documents/import-url", {
                    url: item.url,
                    workspaceId,
                    courseCode: "NOTEBOOK",
                });
                const doc = result?.document || result || {};
                imported.push(`- ${item.title} (${doc.id || "đang xử lý"})`);
            }
            return `Đã thêm ${imported.length} video vào notebook:\n${imported.join("\n")}`;
        }),
    );

    server.registerTool(
        "obsidian_import_vault",
        {
            title: "Import Obsidian vault",
            description:
                "Nhập các file Markdown trong Obsidian vault (đường dẫn cấu hình ở RAG_HUB_OBSIDIAN_VAULT) vào notebook.",
            inputSchema: {
                notebookId: z.string().optional(),
                folder: z.string().optional().describe("Thư mục con trong vault."),
                maxFiles: z.number().int().min(1).max(50).optional(),
            },
        },
        wrap(async (args) => {
            const vault = (env.RAG_HUB_OBSIDIAN_VAULT || "").trim();
            if (!vault) {
                throw new Error("Chưa cấu hình RAG_HUB_OBSIDIAN_VAULT (đường dẫn thư mục vault).");
            }
            const workspaceId = resolveNotebookId(args.notebookId);
            const maxFiles = Math.min(50, Math.max(1, args.maxFiles || 10));
            const files = await listMarkdownFiles(vault, args.folder || "", maxFiles);
            if (!files.length) return "Không tìm thấy file Markdown nào trong vault.";
            const imported = [];
            for (const file of files) {
                const buffer = await fs.readFile(file);
                if (buffer.length > 5 * 1024 * 1024) continue;
                const doc = await uploadBlobToNotebook(api, {
                    buffer,
                    filename: path.basename(file),
                    mimeType: "text/markdown",
                    workspaceId,
                });
                imported.push(`- ${path.basename(file)} (${doc?.id || "đang xử lý"})`);
            }
            return `Đã thêm ${imported.length} ghi chú từ Obsidian:\n${imported.join("\n")}`;
        }),
    );

    server.registerTool(
        "drive_import_folder",
        {
            title: "Import Google Drive folder",
            description:
                "Nhập tối đa vài file trong một thư mục Google Drive vào notebook (cần RAG_HUB_GOOGLE_ACCESS_TOKEN).",
            inputSchema: {
                notebookId: z.string().optional(),
                folderId: z.string().min(1).describe("ID thư mục Google Drive."),
                maxFiles: z.number().int().min(1).max(20).optional(),
            },
        },
        wrap(async (args) => {
            const token = (env.RAG_HUB_GOOGLE_ACCESS_TOKEN || "").trim();
            if (!token) {
                throw new Error("Chưa cấu hình RAG_HUB_GOOGLE_ACCESS_TOKEN (OAuth access token Drive).");
            }
            const workspaceId = resolveNotebookId(args.notebookId);
            const maxFiles = Math.min(20, Math.max(1, args.maxFiles || 5));
            const query = encodeURIComponent(`'${args.folderId}' in parents and trashed = false`);
            const listUrl = `https://www.googleapis.com/drive/v3/files?q=${query}&pageSize=${maxFiles}&fields=files(id,name,mimeType)`;
            const listResponse = await fetchImpl(listUrl, {
                headers: { Authorization: `Bearer ${token}` },
            });
            if (!listResponse.ok) {
                throw new Error(`Google Drive API lỗi (HTTP ${listResponse.status}).`);
            }
            const data = await listResponse.json();
            const files = Array.isArray(data.files) ? data.files.slice(0, maxFiles) : [];
            if (!files.length) return "Thư mục Drive trống.";
            const imported = [];
            for (const file of files) {
                const isGoogleDoc = String(file.mimeType || "").startsWith("application/vnd.google-apps.");
                let buffer;
                let filename = file.name;
                let mimeType = file.mimeType || "application/octet-stream";
                if (isGoogleDoc) {
                    const exportUrl = `https://www.googleapis.com/drive/v3/files/${file.id}/export?mimeType=text%2Fplain`;
                    const exportRes = await fetchImpl(exportUrl, {
                        headers: { Authorization: `Bearer ${token}` },
                    });
                    if (!exportRes.ok) continue;
                    buffer = Buffer.from(await exportRes.arrayBuffer());
                    filename = `${file.name}.txt`;
                    mimeType = "text/plain";
                } else {
                    const downloadUrl = `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`;
                    const downloadRes = await fetchImpl(downloadUrl, {
                        headers: { Authorization: `Bearer ${token}` },
                    });
                    if (!downloadRes.ok) continue;
                    buffer = Buffer.from(await downloadRes.arrayBuffer());
                }
                if (buffer.length > 10 * 1024 * 1024) continue;
                const doc = await uploadBlobToNotebook(api, {
                    buffer,
                    filename,
                    mimeType,
                    workspaceId,
                });
                imported.push(`- ${filename} (${doc?.id || "đang xử lý"})`);
            }
            return `Đã thêm ${imported.length} file từ Google Drive:\n${imported.join("\n")}`;
        }),
    );

    server.registerTool(
        "notion_import_page",
        {
            title: "Import Notion page",
            description:
                "Nhập một trang Notion thành Markdown vào notebook (cần RAG_HUB_NOTION_TOKEN).",
            inputSchema: {
                notebookId: z.string().optional(),
                pageUrlOrId: z.string().min(1).describe("URL trang Notion hoặc page id."),
            },
        },
        wrap(async (args) => {
            const token = (env.RAG_HUB_NOTION_TOKEN || "").trim();
            if (!token) {
                throw new Error("Chưa cấu hình RAG_HUB_NOTION_TOKEN (Notion integration token).");
            }
            const workspaceId = resolveNotebookId(args.notebookId);
            const hex = String(args.pageUrlOrId).match(/[0-9a-fA-F]{32}/)?.[0];
            if (!hex) throw new Error("Không đọc được page id Notion từ URL.");
            const blocksRes = await fetchImpl(
                `https://api.notion.com/v1/blocks/${hex}/children?page_size=100`,
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Notion-Version": "2022-06-28",
                    },
                },
            );
            if (!blocksRes.ok) throw new Error(`Notion API lỗi (HTTP ${blocksRes.status}).`);
            const blocks = await blocksRes.json();
            const lines = (blocks.results || []).map((block) => {
                const rich = block?.[block?.type]?.rich_text || [];
                const text = rich.map((part) => part.plain_text || "").join("");
                if (!text.trim()) return "";
                if (block.type === "heading_1") return `# ${text}`;
                if (block.type === "heading_2") return `## ${text}`;
                if (block.type === "heading_3") return `### ${text}`;
                if (block.type === "bulleted_list_item") return `- ${text}`;
                if (block.type === "numbered_list_item") return `1. ${text}`;
                if (block.type === "quote") return `> ${text}`;
                return text;
            });
            const markdown = lines.filter(Boolean).join("\n\n");
            if (!markdown.trim()) return "Trang Notion không có nội dung văn bản.";
            const doc = await uploadBlobToNotebook(api, {
                buffer: Buffer.from(markdown, "utf-8"),
                filename: `Notion-${hex.slice(0, 8)}.md`,
                mimeType: "text/markdown",
                workspaceId,
            });
            return `Đã thêm trang Notion vào notebook (id: ${doc?.id || "đang xử lý"}). ${truncate(markdown, 200)}`;
        }),
    );
}
