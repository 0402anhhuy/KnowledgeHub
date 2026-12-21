import { renderAsync } from "docx-preview";
import JSZip from "jszip";
import * as XLSX from "xlsx";

/**
 * Các bộ đọc/parse định dạng Office tách khỏi Documents.jsx.
 * Mỗi hàm nhận Blob từ BE và trả về dữ liệu thuần (hoặc render vào container),
 * để component chính chỉ còn phần điều phối state.
 */

const MAX_SHEET_ROWS = 200;

const READABLE_LUMINANCE = 0.62;
const TARGET_LUMINANCE = 0.36;

/**
 * File .docx có thể khai báo màu chữ rất sáng (ví dụ #D6EAF8 dành cho nền tối)
 * nên gần như vô hình trên trang trắng của preview. Kéo các màu quá sáng xuống
 * tối hơn nhưng vẫn giữ sắc màu; màu vốn đã đủ tương phản thì giữ nguyên.
 */
const ensureReadableTextColors = (root) => {
    root.querySelectorAll(".docx, .docx *").forEach((element) => {
        const match = getComputedStyle(element).color.match(
            /^rgba?\((\d+),\s*(\d+),\s*(\d+)/,
        );
        if (!match) return;
        const [r, g, b] = match.slice(1, 4).map(Number);
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        if (luminance <= READABLE_LUMINANCE) return;
        const scale = TARGET_LUMINANCE / luminance;
        element.style.setProperty(
            "color",
            `rgb(${Math.round(r * scale)}, ${Math.round(g * scale)}, ${Math.round(b * scale)})`,
            "important",
        );
    });
};

/** Render file .docx vào container bằng docx-preview, trả về số trang đã render. */
export const renderDocxBlob = async (blob, container) => {
    if (!container) return 0;
    container.innerHTML = "";
    await renderAsync(blob, container, undefined, {
        inWrapper: true,
        ignoreWidth: false,
        ignoreHeight: false,
        experimental: true,
        useBase64URL: true,
    });
    ensureReadableTextColors(container);
    return container.querySelectorAll("section.docx").length;
};

/** Đọc .xls/.xlsx/.csv -> [{ name, rows }] (giới hạn số dòng để nhẹ DOM). */
export const parseSpreadsheet = async (blob) => {
    const buffer = await blob.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array" });
    const sheets = workbook.SheetNames.map((name) => {
        const sheet = workbook.Sheets[name];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
        return { name, rows: rows.slice(0, MAX_SHEET_ROWS) };
    });
    if (!sheets.length) throw new Error("Bảng tính không có dữ liệu.");
    return sheets;
};

/* ==========================================================================
   PPTX — dựng layout thật của từng slide (vị trí, màu, chữ, ảnh, bảng)
   ========================================================================== */

const EMU_PER_POINT = 12700;
const DEFAULT_SLIDE_WIDTH = 12192000;
const DEFAULT_SLIDE_HEIGHT = 6858000;

const THEME_ALIASES = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };

const DEFAULT_SCHEME_COLORS = {
    dk1: "#000000",
    lt1: "#ffffff",
    dk2: "#1f1f1f",
    lt2: "#f2f2f2",
    accent1: "#4472c4",
    accent2: "#ed7d31",
    accent3: "#a5a5a5",
    accent4: "#ffc000",
    accent5: "#5b9bd5",
    accent6: "#70ad47",
    hlink: "#0563c1",
    folHlink: "#954f72",
};

const IMAGE_MIME = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    webp: "image/webp",
    bmp: "image/bmp",
};

const nodes = (node, tag) =>
    node ? Array.from(node.getElementsByTagName(tag)) : [];
const firstNode = (node, tag) =>
    node ? node.getElementsByTagName(tag)[0] || null : null;
const attrOf = (node, name) => (node ? node.getAttribute(name) : null);

const readXml = async (zip, path) => {
    const file = zip.file(path);
    if (!file) return null;
    const text = await file.async("text");
    return new DOMParser().parseFromString(text, "text/xml");
};

const dirName = (path) => path.slice(0, path.lastIndexOf("/"));
const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

const resolveZipPath = (baseDir, target) => {
    if (!target) return null;
    const clean = target.replace(/\\/g, "/");
    if (clean.startsWith("/")) return clean.slice(1);
    const parts = baseDir ? baseDir.split("/").filter(Boolean) : [];
    clean.split("/").forEach((segment) => {
        if (!segment || segment === ".") return;
        if (segment === "..") parts.pop();
        else parts.push(segment);
    });
    return parts.join("/");
};

const parseRels = async (zip, path) => {
    const xml = await readXml(zip, path);
    const rels = {};
    nodes(xml, "Relationship").forEach((node) => {
        const id = attrOf(node, "Id");
        if (!id) return;
        rels[id] = {
            target: attrOf(node, "Target"),
            type: attrOf(node, "Type") || "",
        };
    });
    return rels;
};

const findRelByType = (rels, suffix) =>
    Object.values(rels).find((rel) => rel.type.endsWith(suffix)) || null;

const parseThemeColors = (themeXml) => {
    const colors = { ...DEFAULT_SCHEME_COLORS };
    const scheme = firstNode(themeXml, "a:clrScheme");
    if (!scheme) return colors;
    Array.from(scheme.children).forEach((node) => {
        if (node.nodeType !== 1) return;
        const srgb = firstNode(node, "a:srgbClr");
        const sys = firstNode(node, "a:sysClr");
        const value = attrOf(srgb, "val") || attrOf(sys, "lastClr");
        if (value) colors[node.localName] = `#${value}`;
    });
    return colors;
};

const colorFromFill = (node, themeColors) => {
    if (!node) return null;
    const srgb = firstNode(node, "a:srgbClr");
    if (srgb && attrOf(srgb, "val")) return `#${attrOf(srgb, "val")}`;
    const scheme = firstNode(node, "a:schemeClr");
    if (scheme) {
        const raw = attrOf(scheme, "val");
        const key = THEME_ALIASES[raw] || raw;
        if (themeColors[key]) return themeColors[key];
    }
    return null;
};

const parseBox = (xfrm) => {
    if (!xfrm) return null;
    const off = firstNode(xfrm, "a:off");
    const ext = firstNode(xfrm, "a:ext");
    if (!off || !ext) return null;
    return {
        x: Number(attrOf(off, "x")) || 0,
        y: Number(attrOf(off, "y")) || 0,
        w: Number(attrOf(ext, "cx")) || 0,
        h: Number(attrOf(ext, "cy")) || 0,
    };
};

const ALIGN_MAP = {
    l: "left",
    ctr: "center",
    r: "right",
    just: "justify",
    dist: "justify",
    thaiDist: "justify",
};

const ANCHOR_MAP = { t: "flex-start", ctr: "center", b: "flex-end" };

/**
 * Cỡ chữ mặc định của title/body lấy từ `<p:txStyles>` của slide master —
 * placeholder trên slide thường không khai báo `sz`.
 */
const parseMasterTextStyles = (masterXml) => {
    const styles = { title: 44, body: 18, other: 18 };
    const txStyles = firstNode(masterXml, "p:txStyles");
    if (!txStyles) return styles;
    const sizeOf = (styleTag) => {
        const defRPr = firstNode(
            firstNode(firstNode(txStyles, styleTag), "a:lvl1pPr"),
            "a:defRPr",
        );
        return Number(attrOf(defRPr, "sz")) / 100 || null;
    };
    styles.title = sizeOf("p:titleStyle") || styles.title;
    styles.body = sizeOf("p:bodyStyle") || styles.body;
    styles.other = sizeOf("p:otherStyle") || styles.other;
    return styles;
};

const placeholderStyleSize = (type, textStyles) => {
    if (!textStyles) return null;
    if (type === "body" || type === "subTitle" || type === "obj") {
        return textStyles.body;
    }
    if (/^(title|ctrTitle)$/i.test(type)) return textStyles.title;
    return textStyles.other;
};

/**
 * Placeholder trên slide thường không khai báo toạ độ/cỡ chữ mà thừa kế từ
 * slideLayout/slideMaster. Gom toạ độ + cỡ chữ mặc định theo idx/type để slide
 * render được cả khi `p:spPr` trống.
 */
const buildPlaceholderMap = (partXml, textStyles) => {
    const map = {};
    nodes(partXml, "p:sp").forEach((sp) => {
        const ph = firstNode(sp, "p:ph");
        if (!ph) return;
        const spPr = firstNode(sp, "p:spPr");
        const box = parseBox(firstNode(spPr, "a:xfrm"));
        const defRPr = firstNode(
            firstNode(firstNode(sp, "a:lstStyle"), "a:lvl1pPr"),
            "a:defRPr",
        );
        const type = attrOf(ph, "type") || "body";
        const size =
            Number(attrOf(defRPr, "sz")) / 100 ||
            placeholderStyleSize(type, textStyles) ||
            null;
        const entry = { box, size };
        const idx = attrOf(ph, "idx") || "0";
        map[`idx:${idx}`] = entry;
        if (!map[`type:${type}`]) map[`type:${type}`] = entry;
    });
    return map;
};

const parseTextBody = (txBody, themeColors, fallbackSize = null) => {
    if (!txBody) return null;
    const bodyPr = firstNode(txBody, "a:bodyPr");
    const anchor = ANCHOR_MAP[attrOf(bodyPr, "anchor")] || "flex-start";
    const listStyleSize =
        Number(
            attrOf(
                firstNode(
                    firstNode(firstNode(txBody, "a:lstStyle"), "a:lvl1pPr"),
                    "a:defRPr",
                ),
                "sz",
            ),
        ) /
            100 || 0;
    const bodyFallback = fallbackSize || listStyleSize || 18;

    const paragraphs = [];
    nodes(txBody, "a:p").forEach((paragraph) => {
        const pPr = firstNode(paragraph, "a:pPr");
        const align = ALIGN_MAP[attrOf(pPr, "algn")] || "left";
        const defRPr = firstNode(pPr, "a:defRPr");
        const defaultSize =
            Number(attrOf(defRPr, "sz")) / 100 || bodyFallback;
        const defaultColor = colorFromFill(
            firstNode(defRPr, "a:solidFill"),
            themeColors,
        );

        let bullet = "";
        const bulletChar = firstNode(pPr, "a:buChar");
        if (bulletChar) bullet = `${attrOf(bulletChar, "char") || "•"} `;
        else if (firstNode(pPr, "a:buAutoNum")) bullet = "• ";

        const items = [];
        Array.from(paragraph.childNodes).forEach((node) => {
            if (node.nodeType !== 1) return;
            if (node.localName === "br") {
                items.push({ break: true });
                return;
            }
            if (node.localName !== "r") return;
            const rPr = firstNode(node, "a:rPr");
            const text = nodes(node, "a:t")
                .map((part) => part.textContent)
                .join("");
            if (!text) return;
            items.push({
                text,
                size: Number(attrOf(rPr, "sz")) / 100 || defaultSize,
                bold:
                    attrOf(rPr, "b") === "1" || attrOf(rPr, "b") === "true",
                italic:
                    attrOf(rPr, "i") === "1" || attrOf(rPr, "i") === "true",
                underline:
                    Boolean(attrOf(rPr, "u")) && attrOf(rPr, "u") !== "none",
                color:
                    colorFromFill(firstNode(rPr, "a:solidFill"), themeColors) ||
                    defaultColor,
            });
        });

        const plainText = items
            .map((item) => (item.break ? "\n" : item.text))
            .join("");
        if (!plainText.trim()) return;
        paragraphs.push({ align, bullet, items, plainText });
    });

    if (!paragraphs.length) return null;
    return {
        anchor,
        paragraphs,
        plainText: paragraphs
            .map(
                (paragraph) =>
                    paragraph.bullet +
                    paragraph.items
                        .map((item) => (item.break ? "\n" : item.text))
                        .join(""),
            )
            .join("\n"),
    };
};

const isLightColor = (color) => {
    const match = /^#([0-9a-f]{6})$/i.exec(color || "");
    if (!match) return false;
    const value = match[1];
    const [r, g, b] = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.72;
};

const parseTable = (table, themeColors) => {
    const cols = nodes(table, "a:gridCol").map(
        (col) => Number(attrOf(col, "w")) || 0,
    );
    const firstRowStyled = attrOf(firstNode(table, "a:tblPr"), "firstRow") === "1";
    const rows = nodes(table, "a:tr").map((row, rowIndex) =>
        nodes(row, "a:tc").map((cell) => {
            const body = parseTextBody(
                firstNode(cell, "a:txBody"),
                themeColors,
            );
            const textColor = body
                ? body.paragraphs[0]?.items[0]?.color || null
                : null;
            const fill = colorFromFill(
                firstNode(firstNode(cell, "a:tcPr"), "a:solidFill"),
                themeColors,
            );
            // Bảng dùng table-style (không có fill từng ô): tô header bằng accent
            // để chữ trắng của dòng tiêu đề không bị chìm vào nền trắng.
            const headerFill =
                rowIndex === 0 && firstRowStyled && !fill && isLightColor(textColor)
                    ? themeColors.accent1
                    : null;
            return {
                text: body ? body.plainText : "",
                colSpan: Number(attrOf(cell, "gridSpan")) || 1,
                rowSpan: Number(attrOf(cell, "rowSpan")) || 1,
                hidden:
                    attrOf(cell, "hMerge") === "1" ||
                    attrOf(cell, "vMerge") === "1",
                fill: fill || headerFill,
                bold: body
                    ? body.paragraphs.some((paragraph) =>
                          paragraph.items.some((item) => item.bold),
                      )
                    : false,
                color: textColor,
            };
        }),
    );
    return { cols, rows };
};

const mediaToDataUrl = async (ctx, path) => {
    if (!path) return null;
    if (ctx.media.has(path)) return ctx.media.get(path);
    ctx.media.set(path, null);
    const file = ctx.zip.file(path);
    const ext = path.split(".").pop()?.toLowerCase();
    const mime = IMAGE_MIME[ext];
    if (!file || !mime) return null;
    const base64 = await file.async("base64");
    const url = `data:${mime};base64,${base64}`;
    ctx.media.set(path, url);
    return url;
};

const parseShapeTree = async (spTree, ctx) => {
    const elements = [];
    for (const node of Array.from(spTree.children)) {
        if (node.nodeType !== 1) continue;
        if (node.localName === "sp") {
            const spPr = firstNode(node, "p:spPr");
            const ph = firstNode(node, "p:ph");
            const idxEntry = ph
                ? ctx.placeholders?.[`idx:${attrOf(ph, "idx") || "0"}`]
                : null;
            const typeEntry = ph
                ? ctx.placeholders?.[`type:${attrOf(ph, "type") || "body"}`]
                : null;
            const placeholder =
                idxEntry || typeEntry
                    ? {
                          box: idxEntry?.box || typeEntry?.box || null,
                          size: idxEntry?.size || typeEntry?.size || null,
                      }
                    : null;
            const box =
                parseBox(firstNode(spPr, "a:xfrm") || firstNode(spPr, "p:xfrm")) ||
                placeholder?.box ||
                null;
            if (!box) continue;
            const fill = colorFromFill(
                firstNode(spPr, "a:solidFill"),
                ctx.themeColors,
            );
            const textBody = parseTextBody(
                firstNode(node, "p:txBody"),
                ctx.themeColors,
                placeholder?.size,
            );
            if (textBody) {
                elements.push({ type: "text", ...box, fill, ...textBody });
            } else if (fill) {
                elements.push({ type: "rect", ...box, fill });
            }
        } else if (node.localName === "pic") {
            const spPr = firstNode(node, "p:spPr");
            const box = parseBox(firstNode(spPr, "a:xfrm"));
            if (!box) continue;
            const blip = firstNode(node, "a:blip");
            const embed = attrOf(blip, "r:embed") || attrOf(blip, "r:link");
            const rel = embed ? ctx.rels[embed] : null;
            if (!rel) continue;
            const src = await mediaToDataUrl(
                ctx,
                resolveZipPath(ctx.partDir, rel.target),
            );
            if (src) elements.push({ type: "image", ...box, src });
        } else if (node.localName === "graphicFrame") {
            const box = parseBox(firstNode(node, "p:xfrm"));
            const table = firstNode(node, "a:tbl");
            if (!box || !table) continue;
            elements.push({
                type: "table",
                ...box,
                ...parseTable(table, ctx.themeColors),
            });
        } else if (node.localName === "grpSp") {
            elements.push(...(await parseShapeTree(node, ctx)));
        }
    }
    return elements;
};

const parseBackground = async (partXml, ctx) => {
    const bg = firstNode(partXml, "p:bg");
    if (!bg) return null;
    const bgPr = firstNode(bg, "p:bgPr");
    if (!bgPr) return null;
    const color = colorFromFill(bgPr, ctx.themeColors);
    if (color) return { color };
    const blip = firstNode(bgPr, "a:blip");
    const embed = attrOf(blip, "r:embed");
    const rel = embed ? ctx.rels[embed] : null;
    if (!rel) return null;
    const src = await mediaToDataUrl(
        ctx,
        resolveZipPath(ctx.partDir, rel.target),
    );
    return src ? { image: src } : null;
};

const resolveBackground = async (partXml, ctx, depth = 0) => {
    const own = await parseBackground(partXml, ctx);
    if (own) return own;
    if (depth >= 2) return null;
    const parentRel =
        findRelByType(ctx.rels, "slideLayout") ||
        findRelByType(ctx.rels, "slideMaster");
    if (!parentRel) return null;
    const parentPath = resolveZipPath(ctx.partDir, parentRel.target);
    const parentXml = await readXml(ctx.zip, parentPath);
    if (!parentXml) return null;
    const parentDir = dirName(parentPath);
    const parentRels = await parseRels(
        ctx.zip,
        `${parentDir}/_rels/${baseName(parentPath)}.rels`,
    );
    return resolveBackground(
        parentXml,
        { ...ctx, partDir: parentDir, rels: parentRels },
        depth + 1,
    );
};

/**
 * Đọc .pptx -> { width, height, slides: [{ number, background, elements }] }.
 * Mỗi element giữ toạ độ EMU, text runs (size/bold/italic/color) và ảnh nhúng
 * để Documents.jsx dựng lại đúng bố cục slide thay vì chỉ trích text.
 */
export const parsePresentation = async (blob) => {
    const zip = await JSZip.loadAsync(blob);
    const media = new Map();

    const presentationXml = await readXml(zip, "ppt/presentation.xml");
    const presentationRels = await parseRels(
        zip,
        "ppt/_rels/presentation.xml.rels",
    );

    const sizeNode = firstNode(presentationXml, "p:sldSz");
    const width = Number(attrOf(sizeNode, "cx")) || DEFAULT_SLIDE_WIDTH;
    const height = Number(attrOf(sizeNode, "cy")) || DEFAULT_SLIDE_HEIGHT;

    const themeXml = await readXml(zip, "ppt/theme/theme1.xml");
    const themeColors = parseThemeColors(themeXml);

    let slidePaths = nodes(presentationXml, "p:sldId")
        .map((node) => {
            const rel = presentationRels[attrOf(node, "r:id")];
            return rel ? resolveZipPath("ppt", rel.target) : null;
        })
        .filter(Boolean);

    if (!slidePaths.length) {
        slidePaths = Object.keys(zip.files)
            .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
            .sort(
                (first, second) =>
                    Number(first.match(/slide(\d+)/i)[1]) -
                    Number(second.match(/slide(\d+)/i)[1]),
            );
    }
    if (!slidePaths.length) throw new Error("Không tìm thấy slide nào.");

    const slides = [];
    for (let index = 0; index < slidePaths.length; index += 1) {
        const path = slidePaths[index];
        const xml = await readXml(zip, path);
        if (!xml) continue;
        const partDir = dirName(path);
        const rels = await parseRels(
            zip,
            `${partDir}/_rels/${baseName(path)}.rels`,
        );

        // Placeholder kế thừa vị trí/cỡ chữ từ layout rồi master.
        const layoutRel = findRelByType(rels, "slideLayout");
        let placeholders = {};
        if (layoutRel) {
            const layoutPath = resolveZipPath(partDir, layoutRel.target);
            const layoutXml = await readXml(zip, layoutPath);
            const layoutDir = dirName(layoutPath);
            const layoutRels = await parseRels(
                zip,
                `${layoutDir}/_rels/${baseName(layoutPath)}.rels`,
            );
            const masterRel = findRelByType(layoutRels, "slideMaster");
            let textStyles = null;
            if (masterRel) {
                const masterXml = await readXml(
                    zip,
                    resolveZipPath(layoutDir, masterRel.target),
                );
                textStyles = parseMasterTextStyles(masterXml);
                placeholders = buildPlaceholderMap(masterXml, textStyles);
            }
            const layoutPlaceholders = buildPlaceholderMap(
                layoutXml,
                textStyles,
            );
            Object.entries(layoutPlaceholders).forEach(([key, entry]) => {
                const inherited = placeholders[key] || {};
                placeholders[key] = {
                    box: entry.box || inherited.box || null,
                    size: entry.size || inherited.size || null,
                };
            });
        }

        const ctx = { zip, partDir, rels, themeColors, media, placeholders };
        const cSld = firstNode(xml, "p:cSld");
        const spTree = cSld ? firstNode(cSld, "p:spTree") : null;
        const elements = spTree ? await parseShapeTree(spTree, ctx) : [];
        const background = await resolveBackground(xml, ctx);
        slides.push({ number: index + 1, background, elements });
    }

    return {
        width,
        height,
        widthInPoints: width / EMU_PER_POINT,
        slides,
    };
};
