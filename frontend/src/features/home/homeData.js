/**
 * Dữ liệu, type (JSDoc) và fixture cho trang Homepage.
 *
 * Ghi chú API — mọi khối đều gọi API thật đã có trong repo, không tự bịa endpoint:
 * - Chat gần nhất : studyApi.listSessions(workspaceId)            -> GET  /api/study/sessions?workspaceId=
 * - Tiến độ học   : studyApi.getProgress(workspaceId)             -> GET  /api/study/progress?workspaceId=
 * - Nguồn tài liệu: documentApi.getByWorkspace(workspaceId)       -> GET  /api/documents?workspaceId=
 * - Model AI      : providerApi.availableModels()                 -> GET  /api/providers/models
 * - Catalog Studio: studyApi.listTools()                          -> GET  /api/study/tools
 * - Hỏi nhanh     : studyApi.createSession + studyApi.sendMessage -> POST /api/study/sessions, /messages
 * - Chat mới      : studyApi.createSession(workspaceId, title)    -> POST /api/study/sessions?workspaceId=
 * - Thêm nguồn    : studyApi.uploadSource + studyApi.addSource    -> POST /api/documents/upload, /study/sessions/{id}/sources
 * - Nhập URL      : studyApi.importUrlSource                      -> POST /api/documents/import-url + /study/sessions/{id}/sources
 * - Tạo Studio    : studyApi.runStudioTool(sessionId, toolId)     -> POST /api/study/sessions/{id}/studio
 * - Ôn thẻ / Quiz : FlashcardReviewModal, QuizModal (StudyModals) dùng studyApi flashcards/quiz
 */

/**
 * @typedef {Object} Chat
 * @property {string} id
 * @property {string} title
 * @property {number} sourceCount
 * @property {string} updatedAt  ISO timestamp
 */

/**
 * @typedef {Object} Source
 * @property {string} id
 * @property {string} name
 * @property {string} kind  pdf | docx | xlsx | pptx | md | txt | web | youtube | audio | file
 * @property {string} createdAt  ISO timestamp
 * @property {string} [chunkCount]
 */

/**
 * @typedef {Object} StudyProgress
 * @property {number} learnedCards
 * @property {number} totalCards
 * @property {number} dueCards
 * @property {number} quizAttempts
 * @property {number} quizAverage
 * @property {Array<Object>} [weakAreas]
 */

export const API_HOOKS = {
    recentChats: "studyApi.listSessions(workspaceId)",
    studyProgress: "studyApi.getProgress(workspaceId)",
    recentSources: "documentApi.getByWorkspace(workspaceId)",
    models: "providerApi.availableModels()",
    studioTools: "studyApi.listTools()",
    quickAsk: "studyApi.createSession + studyApi.sendMessage",
    newChat: "studyApi.createSession",
    uploadSource: "studyApi.uploadSource + studyApi.addSource",
    importUrl: "studyApi.importUrlSource",
    runStudioTool: "studyApi.runStudioTool",
};

/** 4 chip gợi ý trong khối "Hỏi nhanh". */
export const QUICK_SUGGESTIONS = [
    {
        id: "summary",
        label: "Tóm tắt tài liệu",
        prompt: "Tóm tắt những ý chính trong tài liệu của tôi",
    },
    {
        id: "quiz",
        label: "Tạo 10 câu hỏi",
        prompt: "Tạo 10 câu hỏi ôn tập từ các nguồn đã chọn",
    },
    {
        id: "mindmap",
        label: "Vẽ bản đồ tư duy",
        prompt: "Vẽ bản đồ tư duy về các khái niệm chính trong tài liệu",
    },
    {
        id: "flashcards",
        label: "Ôn thẻ ghi nhớ",
        prompt: "Tạo bộ thẻ ghi nhớ để ôn tập từ tài liệu của tôi",
    },
];

/**
 * 6 ô Studio hiển thị trên Homepage. `toolId` khớp id catalog của BE
 * (GET /api/study/tools) để gọi runStudioTool.
 */
export const STUDIO_TOOL_DEFS = [
    {
        id: "summary",
        toolId: "summary",
        label: "Tổng quan tài liệu",
        description: "Tóm tắt các ý chính từ nguồn đã chọn",
        icon: "file-text",
        tone: "blue",
    },
    {
        id: "flashcards",
        toolId: "flashcards",
        label: "Thẻ ghi nhớ",
        description: "Học nhanh bằng thẻ hỏi – đáp",
        icon: "layers",
        tone: "amber",
    },
    {
        id: "quiz",
        toolId: "quiz",
        label: "Bài kiểm tra",
        description: "Tạo câu hỏi trắc nghiệm để tự kiểm tra",
        icon: "list-checks",
        tone: "green",
    },
    {
        id: "mindmap",
        toolId: "mindmap",
        label: "Bản đồ tư duy",
        description: "Vẽ sơ đồ liên kết các khái niệm",
        icon: "network",
        tone: "violet",
    },
    {
        id: "presentation",
        toolId: "presentation",
        label: "Bản trình bày",
        description: "Dựng outline slide từ tài liệu",
        icon: "presentation",
        tone: "red",
    },
    {
        id: "datatable",
        toolId: "datatable",
        label: "Bảng dữ liệu",
        description: "So sánh thông tin thành bảng",
        icon: "table",
        tone: "teal",
    },
];

// ---------------------------------------------------------------- fixtures
// Dùng cho chế độ xem trước trạng thái: thêm ?homePreview=mock | new | error
// vào URL khi dev. Bình thường Homepage luôn lấy dữ liệu từ API thật.

/** @type {Chat[]} */
export const MOCK_CHATS = [
    {
        id: "mock-chat-1",
        title: "Ôn tập Chương 3 — Cấu trúc dữ liệu và giải thuật",
        sourceCount: 3,
        updatedAt: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    },
    {
        id: "mock-chat-2",
        title: "Tóm tắt giáo trình Kinh tế vĩ mô",
        sourceCount: 2,
        updatedAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
    },
    {
        id: "mock-chat-3",
        title: "Bản đồ tư duy về Machine Learning cơ bản",
        sourceCount: 4,
        updatedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
        id: "mock-chat-4",
        title: "Câu hỏi trắc nghiệm Lịch sử Việt Nam hiện đại",
        sourceCount: 1,
        updatedAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    },
];

/** @type {Source[]} */
export const MOCK_SOURCES = [
    {
        id: "mock-source-1",
        name: "Giao-trinh-Giai-thuat.pdf",
        kind: "pdf",
        createdAt: new Date(Date.now() - 40 * 60 * 1000).toISOString(),
    },
    {
        id: "mock-source-2",
        name: "Bài giảng trên YouTube: Hệ điều hành",
        kind: "youtube",
        createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    },
    {
        id: "mock-source-3",
        name: "Kinh tế vĩ mô — Tổng hợp web",
        kind: "web",
        createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(),
    },
    {
        id: "mock-source-4",
        name: "Ghi âm bài giảng tuần 5.mp3",
        kind: "audio",
        createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    },
];

/** @type {StudyProgress} */
export const MOCK_PROGRESS = {
    learnedCards: 24,
    totalCards: 60,
    dueCards: 12,
    quizAttempts: 3,
    quizAverage: 82.5,
    weakAreas: [],
};

// -------------------------------------------------------------- normalizers
const toIso = (value) => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
};

/** @returns {Chat} */
export const normalizeChat = (raw = {}) => ({
    id: raw.id || raw.sessionId || "",
    title: raw.title || "Chat mới",
    sourceCount: Number(raw.sourceCount ?? raw.sources ?? 0) || 0,
    updatedAt: toIso(raw.updatedAt || raw.createdAt),
});

/** @returns {Source} */
export const normalizeSource = (raw = {}) => ({
    id: raw.id || raw.documentId || "",
    name: raw.title || raw.filename || raw.name || "Tài liệu không tên",
    kind: sourceKindOf(raw),
    createdAt: toIso(raw.createdAt || raw.uploadedAt || raw.updatedAt),
    chunkCount: raw.chunkCount ?? raw.chunks ?? null,
});

/** @returns {StudyProgress} */
export const normalizeProgress = (raw) => {
    if (!raw || typeof raw !== "object") return null;
    return {
        learnedCards: Number(raw.learnedCards) || 0,
        totalCards: Number(raw.totalCards) || 0,
        dueCards: Number(raw.dueCards) || 0,
        quizAttempts: Number(raw.quizAttempts) || 0,
        quizAverage: Number(raw.quizAverage) || 0,
        weakAreas: Array.isArray(raw.weakAreas) ? raw.weakAreas : [],
    };
};

/** Đoán loại nguồn để chọn icon: PDF/Word/…, web, YouTube hay âm thanh. */
export const sourceKindOf = (doc = {}) => {
    const raw = String(doc.fileType || doc.type || doc.ext || "")
        .trim()
        .toLowerCase()
        .replace(/^\./, "");
    const url = String(doc.sourceUrl || doc.url || doc.originalUrl || "").toLowerCase();
    const name = String(doc.filename || doc.title || doc.name || "");
    if (/youtube\.com|youtu\.be/.test(url) || raw.includes("youtube")) return "youtube";
    if (["web", "url", "article"].includes(raw) || /^https?:\/\//.test(url)) return "web";
    if (
        ["mp3", "wav", "m4a", "ogg", "flac", "webm", "audio"].includes(raw) ||
        raw.includes("audio")
    ) {
        return "audio";
    }
    if (raw) return raw;
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "file";
};

/** Kiểm tra link nhập nguồn: phải là http/https hợp lệ (kể cả link YouTube). */
export const isValidSourceUrl = (value) => {
    const text = String(value || "").trim();
    if (!text) return false;
    try {
        const url = new URL(text);
        return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch {
        return false;
    }
};

const RELATIVE_UNITS = [
    { unit: "year", seconds: 365 * 24 * 3600 },
    { unit: "month", seconds: 30 * 24 * 3600 },
    { unit: "week", seconds: 7 * 24 * 3600 },
    { unit: "day", seconds: 24 * 3600 },
    { unit: "hour", seconds: 3600 },
    { unit: "minute", seconds: 60 },
];

/** "25 phút trước", "2 ngày trước"… (tiếng Việt); không có ngày thì trả "—". */
export const formatRelativeTime = (iso) => {
    if (!iso) return "—";
    const time = new Date(iso).getTime();
    if (Number.isNaN(time)) return "—";
    const diffSeconds = Math.round((time - Date.now()) / 1000);
    const abs = Math.abs(diffSeconds);
    if (abs < 60) return "Vừa xong";
    try {
        const formatter = new Intl.RelativeTimeFormat("vi", { numeric: "auto" });
        for (const { unit, seconds } of RELATIVE_UNITS) {
            if (abs >= seconds) {
                return formatter.format(Math.round(diffSeconds / seconds), unit);
            }
        }
    } catch {
        // Intl không hỗ trợ -> rơi xuống định dạng ngày bên dưới.
    }
    return formatShortDate(iso);
};

/** Ngày dạng dd/MM/yyyy (tiếng Việt); không có ngày thì trả "—". */
export const formatShortDate = (iso) => {
    if (!iso) return "—";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    });
};

/** ?homePreview=mock | new | error — chỉ dùng để xem trước trạng thái khi dev. */
export const getHomePreviewMode = () => {
    if (typeof window === "undefined") return "";
    const mode = new URLSearchParams(window.location.search).get("homePreview");
    return ["mock", "new", "error"].includes(mode) ? mode : "";
};
