import { markdownToHtml } from "@/lib/markdown/markdown.js";

const escapeAttr = (value) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

const CITATION_RE = /\[(\d{1,2})\]/g;

const COPY_ICON =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';

const addCodeCopyButtons = (html) =>
    html.replace(
        /(<div class="md-codeblock__head"><span>[^<]*<\/span>)(<\/div>)/g,
        `$1<button type="button" class="md-code-copy" aria-label="Sao chép mã" title="Sao chép mã">${COPY_ICON}</button>$2`,
    );

/**
 * Render an AI answer as safe markdown, turn inline [1], [2]... markers into
 * clickable citation chips with a hover excerpt tooltip, and add copy buttons
 * to fenced code blocks.
 */
export const renderAnswerHtml = (text = "", citations = []) => {
    let html = addCodeCopyButtons(markdownToHtml(text || ""));
    if (!Array.isArray(citations) || citations.length === 0) return html;
    return html.replace(CITATION_RE, (match, rawIndex) => {
        const index = Number(rawIndex) - 1;
        if (index < 0 || index >= citations.length) return match;
        const citation = citations[index] || {};
        const title = `${citation.file_name || "Nguồn"}${citation.page != null ? ` · trang ${citation.page}` : ""}`;
        const snippet = String(citation.snippet || "").replace(/\s+/g, " ").slice(0, 160);
        const tip = snippet ? `${title}\n${snippet}` : title;
        return (
            `<button type="button" class="citation-ref" data-citation="${index}"` +
            ` data-tip="${escapeAttr(tip)}" title="${escapeAttr(title)}"` +
            ` aria-label="Mở nguồn ${Number(rawIndex)}: ${escapeAttr(title)}">` +
            `${Number(rawIndex)}</button>`
        );
    });
};

export default renderAnswerHtml;
