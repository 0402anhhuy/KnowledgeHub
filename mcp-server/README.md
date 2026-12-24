# RAG Hub MCP Server

MCP server đưa notebook, nguồn tài liệu, RAG chat, Studio tools và connector nhập
nguồn của **RAG Hub** cho các MCP client (Claude Desktop, Cursor, VS Code, MCP
Inspector).

## 1. Tạo token

Trong RAG Hub: **Account (góc dưới sidebar) → MCP tokens → Tạo token**.
Token chỉ hiển thị một lần (dạng `rhmcp_...`) — copy và lưu lại.

Quyền (scope):

| Scope | Cho phép |
|---|---|
| `read` | Đọc notebook, tài liệu, tìm kiếm, tiến độ học |
| `chat` | Hỏi đáp RAG |
| `study` | Tạo công cụ Studio (flashcards, quiz, mindmap…), tạo session |
| `sources:write` | Thêm nguồn từ URL / YouTube |

## 2. Cài đặt

```bash
cd mcp-server
npm install
```

Biến môi trường:

| Biến | Ý nghĩa |
|---|---|
| `RAG_HUB_API_URL` | Base URL backend (mặc định `http://localhost:8080/api`) |
| `RAG_HUB_MCP_TOKEN` | Token `rhmcp_...` (bắt buộc với stdio) |
| `RAG_HUB_NOTEBOOK_ID` | Notebook mặc định khi tool không truyền `notebookId` (tuỳ chọn) |
| `RAG_HUB_OBSIDIAN_VAULT` | Đường dẫn vault Obsidian cho connector local |
| `RAG_HUB_GOOGLE_ACCESS_TOKEN` | OAuth access token Google Drive |
| `RAG_HUB_NOTION_TOKEN` | Notion integration token |
| `RAG_HUB_MCP_HTTP_HOST` / `RAG_HUB_MCP_HTTP_PORT` | Host/port cho HTTP mode (mặc định `127.0.0.1:8787`) |

## 3. Cấu hình client (stdio)

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "rag-hub": {
      "command": "node",
      "args": ["D:/AnhHuy/Code/Project/RAG_Hub/mcp-server/src/index.js"],
      "env": {
        "RAG_HUB_API_URL": "http://localhost:8080/api",
        "RAG_HUB_MCP_TOKEN": "rhmcp_...",
        "RAG_HUB_NOTEBOOK_ID": "<workspace-id>"
      }
    }
  }
}
```

**Cursor / VS Code** (`.cursor/mcp.json` hoặc `.vscode/mcp.json`):

```json
{
  "mcpServers": {
    "rag-hub": {
      "command": "node",
      "args": ["D:/AnhHuy/Code/Project/RAG_Hub/mcp-server/src/index.js"],
      "env": {
        "RAG_HUB_API_URL": "http://localhost:8080/api",
        "RAG_HUB_MCP_TOKEN": "rhmcp_..."
      }
    }
  }
}
```

## 4. HTTP mode (Streamable HTTP, stateless)

```bash
npm run start:http
# POST http://127.0.0.1:8787/mcp
# Header: Authorization: Bearer rhmcp_...
```

Mỗi request dùng token của client (header) để gọi RAG Hub API — phù hợp khi
nhiều user dùng chung một server.

## 5. Tools

| Tool | Scope | Mô tả |
|---|---|---|
| `list_notebooks` | read | Notebook đang mở của user |
| `list_sources` | read | Tài liệu/nguồn trong notebook |
| `search_sources` | read / chat | Tìm đoạn liên quan (`POST /api/study/search`) |
| `ask_notebook` | read, chat, study | Hỏi RAG, trả lời kèm citation (session tạm, tự xoá) |
| `get_document` | read | Thông tin tài liệu |
| `add_url_source` | sources:write | Thêm nguồn từ URL / YouTube |
| `generate_study_set` | study | Tạo summary / flashcards / quiz / mindmap / presentation / datatable / compare |
| `get_study_progress` | read | Thẻ đã học, cần ôn, điểm quiz |
| `save_note` | study | Lưu ghi chú |
| `youtube_playlist_import` | sources:write | Nhập playlist/video YouTube qua RSS |
| `obsidian_import_vault` | sources:write | Nhập Markdown từ vault Obsidian local |
| `drive_import_folder` | sources:write | Nhập file trong thư mục Google Drive |
| `notion_import_page` | sources:write | Nhập trang Notion thành Markdown |

Resources: `notebook://{notebookId}/sources`.
Prompts: `tom-tat-tai-lieu`, `tao-10-cau-hoi`.

## 6. Kiểm thử

```bash
npm test
```

Test dùng SDK client + InMemoryTransport với API/fetch giả lập (không cần
backend). Để thử thật với backend, dùng MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node src/index.js
```

hoặc chạy `node src/index.js` sau khi set đủ biến môi trường.
