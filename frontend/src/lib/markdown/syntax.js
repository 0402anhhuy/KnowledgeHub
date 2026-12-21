// Syntax highlighter nhẹ cho editor Workbench — regex scanner, KHÔNG thêm
// dependency. Bảo mật: mỗi segment đều được escape HTML trước khi bọc <span>,
// nên nội dung file không thể chèn markup vào trang.

const escapeHtml = (text) =>
    text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

const span = (cls, text) => (cls ? `<span class="${cls}">${escapeHtml(text)}</span>` : escapeHtml(text));

// Từ khoá theo họ ngôn ngữ
const KEYWORDS = {
    clike:
        "break case catch class const continue default delete do else enum export extends " +
        "false finally for function if implements import in instanceof interface let new null " +
        "package private protected public return static super switch this throw true try typeof " +
        "var void while yield async await of from as abstract final native synchronized transient " +
        "volatile byte short int long float double char boolean throws assert strict",
    python:
        "and as assert async await break class continue def del elif else except False finally " +
        "for from global if import in is lambda None nonlocal not or pass raise return True try " +
        "while with yield self",
    sql:
        "select from where insert into values update set delete create table alter drop add " +
        "primary key foreign references join left right inner outer on group by order having " +
        "limit offset as and or not null distinct union all index view exists between like in is",
    shell:
        "if then else elif fi for while do done case esac function return in echo cd export " +
        "source local read exit set unset shift",
    yaml:
        "true false null yes no on off",
    c:
        "auto break case char const continue default do double else enum extern float for goto if " +
        "inline int long register return short signed sizeof static struct switch typedef union " +
        "unsigned void volatile while include define ifdef ifndef endif pragma bool true false",
    cpp:
        "auto break case catch class const constexpr continue default delete do double else enum " +
        "explicit extern float for friend goto if inline int long namespace new operator private " +
        "protected public return short signed sizeof static struct switch template this throw try " +
        "typedef typename union unsigned using virtual void volatile while bool true false nullptr " +
        "override final include",
    csharp:
        "abstract as async await base bool break byte case catch char class const continue decimal " +
        "default delegate do double else enum event explicit extern false finally fixed float for " +
        "foreach get goto if implicit in int interface internal is lock long namespace new null " +
        "object operator out override params private protected public readonly ref return sbyte " +
        "sealed set short sizeof static string struct switch this throw true try typeof uint ulong " +
        "unchecked unsafe ushort using var virtual void volatile while",
    go:
        "break case chan const continue default defer else fallthrough for func go goto if import " +
        "interface map package range return select struct switch type var nil true false make new len cap",
    rust:
        "as async await break const continue crate dyn else enum extern false fn for if impl in let " +
        "loop match mod move mut pub ref return self Self static struct super trait true type unsafe " +
        "use where while Some None Ok Err",
    ruby:
        "alias and begin break case class def defined do else elsif end ensure false for if in module " +
        "next nil not or redo rescue retry return self super then true undef unless until when while yield",
    php:
        "abstract and array as break callable case catch class clone const continue declare default " +
        "do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final " +
        "finally fn for foreach function global goto if implements include instanceof insteadof " +
        "interface isset list match namespace new null or print private protected public readonly " +
        "require return static switch throw trait true try unset use var while yield false",
    kotlin:
        "as break class continue do else false for fun if in interface is null object package return " +
        "super this throw true try typealias typeof val var when while by catch constructor delegate " +
        "dynamic field file finally get import init param property receiver set setparam where actual " +
        "abstract annotation companion const crossinline data enum expect external final infix inline " +
        "inner internal lateinit noinline open operator out override private protected public reified sealed suspend",
    swift:
        "associatedtype class deinit enum extension fileprivate func import init inout internal let " +
        "open operator private protocol public rethrows static struct subscript typealias var break " +
        "case continue default defer do else fallthrough for guard if in repeat return switch where " +
        "while as catch false is nil super self Self throw throws true try",
};

/**
 * Scanner "C-like": comment (//, /* *\/), string ('' "" ``), number, keyword,
 * Class, function-call, identifier. Trả về HTML đã escape.
 */
const highlightCLike = (code, keywordSet) => {
    const pattern = new RegExp(
        [
            "(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*)", // 1 comment
            "(`(?:\\\\.|[^`\\\\])*`|\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*')", // 2 string
            "(\\b0[xXbBoO][\\da-fA-F_]+\\b|\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b)", // 3 number
            "(\\b[A-Za-z_$][\\w$]*\\b)", // 4 word
        ].join("|"),
        "g",
    );
    const keywords = new Set(keywordSet.split(/\s+/));

    let html = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1]) {
            html += span("syn-comment", match[1]);
        } else if (match[2]) {
            html += span("syn-string", match[2]);
        } else if (match[3]) {
            html += span("syn-number", match[3]);
        } else if (match[4]) {
            const word = match[4];
            const after = code.slice(last).match(/^\s*\(/);
            if (keywords.has(word)) {
                html += span("syn-keyword", word);
            } else if (after) {
                html += span("syn-func", word);
            } else if (/^[A-Z]/.test(word)) {
                html += span("syn-tag", word);
            } else {
                html += escapeHtml(word);
            }
        }
    }
    html += escapeHtml(code.slice(last));
    return html;
};

const highlightPython = (code) => {
    const pattern = new RegExp(
        [
            "(#[^\\n]*)", // 1 comment
            "([rbf]{0,2}\"\"\"[\\s\\S]*?\"\"\"|[rbf]{0,2}'''[\\s\\S]*?'''|[rbf]{0,2}\"(?:\\\\.|[^\"\\\\\\n])*\"|[rbf]{0,2}'(?:\\\\.|[^'\\\\\\n])*')", // 2 string
            "(\\b\\d[\\d_]*(?:\\.\\d+)?\\b)", // 3 number
            "([A-Za-z_][\\w]*)", // 4 word
        ].join("|"),
        "g",
    );
    const keywords = new Set(KEYWORDS.python.split(/\s+/));

    let html = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1]) {
            html += span("syn-comment", match[1]);
        } else if (match[2]) {
            html += span("syn-string", match[2]);
        } else if (match[3]) {
            html += span("syn-number", match[3]);
        } else if (match[4]) {
            const word = match[4];
            const before = code.slice(Math.max(0, match.index - 8), match.index);
            if (keywords.has(word)) {
                html += span("syn-keyword", word);
            } else if (/\b(def|class)\s+$/.test(before)) {
                html += span("syn-func", word);
            } else {
                html += escapeHtml(word);
            }
        }
    }
    html += escapeHtml(code.slice(last));
    return html;
};

const highlightCss = (code) => {
    const pattern = new RegExp(
        [
            "(\\/\\*[\\s\\S]*?\\*\\/)", // 1 comment
            "([.#][A-Za-z_-][\\w-]*|&:[a-z-]+|:{1,2}[a-z-]+)", // 2 selector fragment
            "([A-Za-z-]+(?=\\s*:))", // 3 property
            "(\"[^\"]*\"|'[^']*')", // 4 string
            "(#[0-9a-fA-F]{3,8}\\b|\\b\\d[\\d.]*(?:px|rem|em|%|vh|vw|s|ms|fr|deg)?\\b)", // 5 number/color
            "(@[a-z-]+)", // 6 at-rule
        ].join("|"),
        "g",
    );

    let html = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1]) html += span("syn-comment", match[1]);
        else if (match[2]) html += span("syn-tag", match[2]);
        else if (match[3]) html += span("syn-attr", match[3]);
        else if (match[4]) html += span("syn-string", match[4]);
        else if (match[5]) html += span("syn-number", match[5]);
        else if (match[6]) html += span("syn-keyword", match[6]);
    }
    html += escapeHtml(code.slice(last));
    return html;
};

const highlightJson = (code) => {
    const pattern = new RegExp(
        [
            "(\"(?:\\\\.|[^\"\\\\])*\")(\\s*:)?", // 1 string, 2 optional colon → key
            "(-?\\b\\d[\\d.eE+-]*\\b)", // 3 number
            "\\b(true|false|null)\\b", // 4 literal
        ].join("|"),
        "g",
    );

    let html = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1] && match[2]) html += span("syn-attr", match[1]) + escapeHtml(match[2]);
        else if (match[1]) html += span("syn-string", match[1]);
        else if (match[3]) html += span("syn-number", match[3]);
        else if (match[4]) html += span("syn-keyword", match[4]);
    }
    html += escapeHtml(code.slice(last));
    return html;
};

const highlightMarkdownLite = (code) => {
    const escape = /(^`[^`\n]*`)|(^#{1,6} )|(^> )|(^\s*[-*+] )|(^\s*\d+\. )/gm;
    let html = "";
    let last = 0;
    let match;
    while ((match = escape.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = escape.lastIndex;
        if (match[1]) html += span("syn-string", match[1]);
        else if (match[2]) html += span("syn-keyword", match[2]);
        else if (match[3]) html += span("syn-comment", match[3]);
        else html += span("syn-tag", match[0]);
    }
    html += escapeHtml(code.slice(last));
    return html;
};

// ---- Markdown source (tô màu ngay trong lúc gõ ở tab Edit) ----------------

const MD_INLINE = new RegExp(
    [
        "(`[^`\\n]+`)", // 1 inline code
        "(\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__)", // 2 bold
        "(?<![\\w*])(\\*[^*\\s\\n](?:[^*\\n]*[^*\\s\\n])?\\*|_[^_\\s\\n](?:[^_\\n]*[^_\\s\\n])?_)(?![\\w*])", // 3 italic
        "(~~[^~\\n]+~~)", // 4 strikethrough
        "(!\\[[^\\]\\n]*\\]\\([^)\\s]+\\))", // 5 image
        "(\\[[^\\]\\n]+\\]\\([^)\\s]+\\))", // 6 link
    ].join("|"),
    "g",
);

const highlightMdInline = (text) => {
    let html = "";
    let last = 0;
    let match;
    MD_INLINE.lastIndex = 0;
    while ((match = MD_INLINE.exec(text)) !== null) {
        html += escapeHtml(text.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1]) html += span("syn-string", match[1]);
        else if (match[2]) html += span("syn-md-strong", match[2]);
        else if (match[3]) html += span("syn-md-em", match[3]);
        else if (match[4]) html += span("syn-md-strike", match[4]);
        else if (match[5]) html += span("syn-md-image", match[5]);
        else if (match[6]) html += span("syn-md-link", match[6]);
    }
    html += escapeHtml(text.slice(last));
    return html;
};

/**
 * Tô màu MÃ NGUỒN markdown (khác `highlightMarkdown` chỉ bắt marker đầu dòng).
 * Dùng cho overlay của textarea: heading, bold/italic, code, link, quote, list,
 * fenced code, hr.
 */
export const highlightMarkdownSource = (code = "") => {
    let inFence = false;

    return code
        .split("\n")
        .map((line) => {
            if (/^\s*(```|~~~)/.test(line)) {
                inFence = !inFence;
                return span("syn-fence", line);
            }
            if (inFence) return span("syn-code-block", line);
            if (!line.trim()) return "";

            const heading = line.match(/^(\s*#{1,6})(\s+)(.*)$/);
            if (heading) {
                return (
                    span("syn-md-heading-mark", heading[1]) +
                    escapeHtml(heading[2]) +
                    span("syn-md-heading", heading[3])
                );
            }

            if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return span("syn-md-hr", line);

            const quote = line.match(/^(\s*>+\s?)(.*)$/);
            if (quote) {
                return span("syn-md-quote-mark", quote[1]) + highlightMdInline(quote[2]);
            }

            const list = line.match(/^(\s*(?:[-*+]|\d+[.)]))(\s+)(.*)$/);
            if (list) {
                return (
                    span("syn-md-list-mark", list[1]) +
                    escapeHtml(list[2]) +
                    highlightMdInline(list[3])
                );
            }

            return highlightMdInline(line);
        })
        .join("\n");
};

const highlightMarkup = (code) => {
    const pattern = new RegExp(
        [
            "(<!--[\\s\\S]*?-->)", // 1 comment
            "(<\\/?[A-Za-z][\\w:-]*)", // 2 tag open/close
            "([A-Za-z-]+)(=)", // 3 attr, 4 =
            "(\"[^\"]*\"|'[^']*')", // 5 string
        ].join("|"),
        "g",
    );

    let html = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1]) html += span("syn-comment", match[1]);
        else if (match[2]) html += span("syn-keyword", match[2]);
        else if (match[3]) html += span("syn-attr", match[3]) + escapeHtml(match[4]);
        else if (match[5]) html += span("syn-string", match[5]);
    }
    html += escapeHtml(code.slice(last));
    return html;
};

const highlightKeyValue = (code, commentToken) => {
    const pattern = new RegExp(
        [
            `(${commentToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\n]*)`, // 1 comment
            "(^\\s*[A-Za-z_][\\w.-]*)(\\s*[:=])", // 2 key, 3 separator
            "(\"[^\"]*\"|'[^']*')", // 4 string
            "(\\b\\d[\\d.]*\\b)", // 5 number
        ].join("|"),
        "gm",
    );

    let html = "";
    let last = 0;
    let match;
    while ((match = pattern.exec(code)) !== null) {
        html += escapeHtml(code.slice(last, match.index));
        last = match.index + match[0].length;

        if (match[1]) html += span("syn-comment", match[1]);
        else if (match[2]) html += span("syn-attr", match[2]) + escapeHtml(match[3]);
        else if (match[4]) html += span("syn-string", match[4]);
        else if (match[5]) html += span("syn-number", match[5]);
    }
    html += escapeHtml(code.slice(last));
    return html;
};

const HIGHLIGHTERS = {
    clike: (code) => highlightCLike(code, KEYWORDS.clike),
    python: highlightPython,
    css: highlightCss,
    json: highlightJson,
    markdown: highlightMarkdownLite,
    markup: highlightMarkup,
    sql: (code) => highlightCLike(code, KEYWORDS.sql),
    shell: (code) => highlightKeyValue(code, "#"),
    yaml: (code) => highlightKeyValue(code, "#"),
    properties: (code) => highlightKeyValue(code, "#"),
    c: (code) => highlightCLike(code, KEYWORDS.c),
    cpp: (code) => highlightCLike(code, KEYWORDS.cpp),
    csharp: (code) => highlightCLike(code, KEYWORDS.csharp),
    go: (code) => highlightCLike(code, KEYWORDS.go),
    rust: (code) => highlightCLike(code, KEYWORDS.rust),
    ruby: (code) => highlightCLike(code, KEYWORDS.ruby),
    php: (code) => highlightCLike(code, KEYWORDS.php),
    kotlin: (code) => highlightCLike(code, KEYWORDS.kotlin),
    swift: (code) => highlightCLike(code, KEYWORDS.swift),
    graphql: (code) => highlightKeyValue(code, "#"),
};

const LANGUAGE_KIND = {
    javascript: "clike",
    typescript: "clike",
    java: "clike",
    sql: "sql",
    python: "python",
    css: "css",
    json: "json",
    markdown: "markdown",
    html: "markup",
    xml: "markup",
    svg: "markup",
    vue: "markup",
    yaml: "yaml",
    shell: "shell",
    properties: "properties",
    scss: "css",
    less: "css",
    sass: "css",
    c: "c",
    cpp: "cpp",
    csharp: "csharp",
    go: "go",
    rust: "rust",
    ruby: "ruby",
    perl: "ruby",
    php: "php",
    kotlin: "kotlin",
    swift: "swift",
    dart: "clike",
    lua: "clike",
    r: "clike",
    scala: "clike",
    elixir: "ruby",
    erlang: "ruby",
    clojure: "clike",
    hcl: "clike",
    docker: "shell",
    toml: "properties",
    graphql: "graphql",
    svelte: "markup",
};

/**
 * Trả về HTML đã escape + bọc span theo cú pháp. Ngôn ngữ chưa hỗ trợ
 * (plaintext...) chỉ escape thuần.
 */
export const highlightCode = (code, language = "plaintext") => {
    const highlighter = HIGHLIGHTERS[LANGUAGE_KIND[language]];
    return highlighter ? highlighter(code) : escapeHtml(code);
};
