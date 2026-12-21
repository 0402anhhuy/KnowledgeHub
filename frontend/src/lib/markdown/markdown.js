// Render markdown (README, docs, mô tả task...) thành HTML để xem ở tab Preview.
// An toàn: escape toàn bộ HTML trước khi áp dụng cú pháp markdown, nên nội dung
// file không thể chèn thẻ/script vào trang.
// Code block trong ``` được tô màu bằng highlighter chung (syntax.js), dùng đúng
// palette --syn-* của app nên sáng/tối đều khớp.

import "./markdown.css";
import { highlightCode } from "./syntax.js";

const escapeHtml = (text) =>
    text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

// Tên fence → ngôn ngữ của highlighter. Fence lạ → plaintext (chỉ escape).
const FENCE_LANGUAGES = {
    js: "javascript",
    cjs: "javascript",
    mjs: "javascript",
    jsx: "javascript",
    ts: "typescript",
    tsx: "typescript",
    py: "python",
    sh: "shell",
    bash: "shell",
    zsh: "shell",
    console: "shell",
    yml: "yaml",
    md: "markdown",
    htm: "html",
    vue: "html",
    svelte: "html",
    scss: "css",
    less: "css",
    toml: "properties",
    ini: "properties",
    env: "properties",
    "c++": "clike",
    cpp: "clike",
    cs: "clike",
    csharp: "clike",
    go: "clike",
    kotlin: "clike",
    kt: "clike",
    swift: "clike",
    rs: "clike",
    rust: "clike",
    php: "clike",
    java: "clike",
};

// Fence không ghi ngôn ngữ → clike (không tô gì thêm, chỉ escape). Fence ghi
// ngôn ngữ chưa hỗ trợ → plaintext (chỉ escape).
// `code` là nội dung RAW (chưa escape): highlightCode tự escape từng segment,
// nếu đưa text đã escape vào sẽ bị escape hai lần (`&quot;` hiện literal).
const renderCodeBlock = (info, code) => {
    const label = info.trim() || "text";
    const language =
        label === "text" ? "clike" : FENCE_LANGUAGES[label.toLowerCase()] || "plaintext";
    return (
        `<div class="md-codeblock" data-lang="${escapeHtml(label)}">` +
        `<div class="md-codeblock__head"><span>${escapeHtml(label)}</span></div>` +
        `<pre><code class="md-codeblock__code hljs">${highlightCode(code, language)}</code></pre>` +
        `</div>`
    );
};

// Gắn class vào các thẻ kết quả để CSS của từng nơi (preview, chat) tô được.
// Đoạn mã trong `code` được giữ riêng và KHÔNG chạy markdown bên trong, nên
// bold/italic/link không phá nội dung code — vì vậy dùng callback thay vì "$1".
const renderInline = (text) => {
    const codes = [];
    const guard = (code) => {
        codes.push(`<code class="md-code">${code}</code>`);
        // \u0000 không thể xuất hiện trong markdown đã escape → placeholder an toàn
        return `\u0000${codes.length - 1}\u0000`;
    };

    const html = text
        // `code` / ``code`với backtick bên trong``
        .replace(/``([^`]+)``/g, (_, code) => guard(code))
        .replace(/`([^`\n]+)`/g, (_, code) => guard(code))
        // images ![alt](src) — chỉ http(s)/data
        .replace(
            /!\[([^\]]*)\]\((https?:\/\/[^)\s]+|data:image\/[^)\s]+)\)/g,
            '<img class="md-image" alt="$1" src="$2" />',
        )
        // links [text](url) — chỉ http(s)
        .replace(
            /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
            '<a class="md-link" href="$2" target="_blank" rel="noreferrer noopener">$1</a>',
        )
        // **bold**, __bold__, ~~strike~~
        .replace(/\*\*([^*]+)\*\*/g, '<strong class="md-strong">$1</strong>')
        .replace(/__([^_]+)__/g, '<strong class="md-strong">$1</strong>')
        .replace(/~~([^~]+)~~/g, '<del class="md-strike">$1</del>')
        // *italic* / _italic_: mở đầu phải không dính chữ, và KHÔNG cho "2 * 3 * 4"
        // thành italic → ký tự sau dấu * mở phải không phải khoảng trắng
        .replace(
            /(^|[^\w*])(\*|_)(?!\s)([^\n]+?)(?<!\s)\2(?![\w*])/g,
            '$1<em class="md-em">$3</em>',
        );

    return html.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
};

// Dòng bắt đầu một block khác → dùng để cắt đoạn văn (so trên bản gốc).
const BLOCK_START =
    /^(#{1,6}\s|```|~~~|>|\s*[-*+]\s|\s*\d+[.)]\s|\s*([-*_])(\s*\2){2,}\s*$)/;

// `lines` = bản đã escape (để dựng HTML an toàn), `rawLines` = bản gốc.
// Code fence và blockquote cần bản gốc: highlighter tự escape, còn '>' đã thành
// '&gt;' nên không còn nhận ra dấu quote.
const renderBlocks = (lines, rawLines) => {
    const html = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];

        // Fenced code block (``` hoặc ~~~, có thể kèm info string = ngôn ngữ)
        const fence = line.match(/^\s*(```+|~~~+)\s*([^`]*)$/);
        if (fence) {
            const marker = fence[1][0];
            const info = fence[2] || "";
            // Lấy nguyên văn (chưa escape) — highlighter sẽ tự escape
            const code = [];
            i += 1;
            while (
                i < lines.length &&
                !new RegExp(`^\\s*${marker}{${fence[1].length},}\\s*$`).test(
                    rawLines[i],
                )
            ) {
                code.push(rawLines[i]);
                i += 1;
            }
            i += 1;
            html.push(renderCodeBlock(info, code.join("\n")));
            continue;
        }

        // Heading
        const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
        if (heading) {
            const level = heading[1].length;
            html.push(
                `<h${level} class="md-h${level}">${renderInline(heading[2])}</h${level}>`,
            );
            i += 1;
            continue;
        }

        // Horizontal rule
        if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) {
            html.push('<hr class="md-hr" />');
            i += 1;
            continue;
        }

        // Table (đầu bảng: | a | b |  +  | --- | --- |)
        if (
            line.includes("|") &&
            i + 1 < lines.length &&
            /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])
        ) {
            const splitRow = (row) =>
                row
                    .replace(/^\s*\|/, "")
                    .replace(/\|\s*$/, "")
                    .split("|")
                    .map((cell) => cell.trim());

            const headCells = splitRow(line);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
                rows.push(splitRow(lines[i]));
                i += 1;
            }

            const thead = `<thead><tr>${headCells
                .map((cell) => `<th>${renderInline(cell)}</th>`)
                .join("")}</tr></thead>`;
            const tbody = rows.length
                ? `<tbody>${rows
                      .map(
                          (cells) =>
                              `<tr>${headCells
                                  .map((_, idx) => `<td>${renderInline(cells[idx] || "")}</td>`)
                                  .join("")}</tr>`,
                      )
                      .join("")}</tbody>`
                : "";
            html.push(`<div class="md-table"><table>${thead}${tbody}</table></div>`);
            continue;
        }

        // Blockquote (dùng bản gốc để nhận dấu '>')
        if (rawLines[i].trimStart().startsWith(">")) {
            const quote = [];
            const quoteRaw = [];
            while (i < lines.length && rawLines[i].trimStart().startsWith(">")) {
                quoteRaw.push(rawLines[i].replace(/^\s*>\s?/, ""));
                quote.push(lines[i].replace(/^\s*&gt;\s?/, ""));
                i += 1;
            }
            html.push(
                `<blockquote class="md-quote">${renderBlocks(quote, quoteRaw)}</blockquote>`,
            );
            continue;
        }

        // Lists (ul / ol) — item con thụt lề được gom vào item cha
        const ulMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
        const olMatch = line.match(/^(\s*)\d+[.)]\s+(.*)$/);
        if (ulMatch || olMatch) {
            const isUl = Boolean(ulMatch);
            const tag = isUl ? "ul" : "ol";
            const items = [];
            // Không trộn task với bullet: item thường và task nằm ở hai <ul> riêng,
            // nếu không `list-style: none` của task sẽ làm mất bullet của cả list.
            let plain = [];
            let tasks = [];
            const flushPlain = () => {
                if (!plain.length) return;
                items.push(`<${tag} class="md-list${isUl ? "" : " md-list--ordered"}">${plain.join("")}</${tag}>`);
                plain = [];
            };
            const flushTasks = () => {
                if (!tasks.length) return;
                items.push(`<ul class="md-list md-list--tasks">${tasks.join("")}</ul>`);
                tasks = [];
            };
            const itemPattern = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;

            while (i < lines.length) {
                const itemMatch = lines[i].match(itemPattern);
                if (!itemMatch) break;
                let body = itemMatch[2];
                i += 1;

                // Gom các dòng tiếp nối (thụt lề) vào cùng item
                while (
                    i < lines.length &&
                    lines[i].trim() &&
                    !itemPattern.test(lines[i]) &&
                    /^\s{2,}/.test(lines[i])
                ) {
                    body += ` ${lines[i].trim()}`;
                    i += 1;
                }

                // Task list: - [ ] / - [x]
                const task = body.match(/^\[([ xX])\]\s+(.*)$/);
                if (task) {
                    flushPlain();
                    const checked = task[1].toLowerCase() === "x";
                    tasks.push(
                        `<li class="md-task${checked ? " is-done" : ""}">` +
                            `<input type="checkbox" disabled${checked ? " checked" : ""} />` +
                            `<span>${renderInline(task[2])}</span></li>`,
                    );
                    continue;
                }

                flushTasks();
                plain.push(`<li>${renderInline(body)}</li>`);
            }

            flushPlain();
            flushTasks();
            html.push(items.join(""));
            continue;
        }

        // Bỏ qua dòng trống
        if (!line.trim()) {
            i += 1;
            continue;
        }

        // Đoạn văn: gom các dòng liên tiếp
        const paragraph = [];
        while (
            i < lines.length &&
            lines[i].trim() &&
            !BLOCK_START.test(rawLines[i])
        ) {
            paragraph.push(lines[i].trim());
            i += 1;
        }
        html.push(`<p class="md-p">${renderInline(paragraph.join(" "))}</p>`);
    }

    return html.join("");
};

export const markdownToHtml = (markdown = "") => {
    const raw = markdown.replace(/\r\n/g, "\n");
    return renderBlocks(escapeHtml(raw).split("\n"), raw.split("\n"));
};
