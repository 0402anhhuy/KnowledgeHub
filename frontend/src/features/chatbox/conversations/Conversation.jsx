import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Plus,
    Presentation,
    Send,
    Bot,
    Sparkles,
    BookOpen,
    FileText,
    ListChecks,
    Layers,
    Network,
    Table2,
    Share2,
    CheckSquare,
    Square,
    Globe,
    MoreVertical,
    Pencil,
    FileCheck,
    Check,
    Copy,
    RotateCcw,
    Loader2,
    Trash2,
    X,
    Cpu,
    ThumbsUp,
    ThumbsDown,
    Quote,
    ArrowDown,
    AlertCircle,
    Save,
    Lightbulb,
} from "lucide-react";
import { documentApi, providerApi, skillApi, studyApi } from "@/api";
import DocumentTypeIcon from "@/components/document-icon/DocumentTypeIcon.jsx";
import ThinkingCard from "@/components/chat/ThinkingCard.jsx";
import CustomSelector from "@/components/selector/CustomSelector.jsx";
import SkillPicker from "@/components/skill-picker/SkillPicker.jsx";
import ComposerPicker from "@/components/composer-picker/ComposerPicker.jsx";
import { useToast } from "@/context/ToastContext.jsx";
import { useAsyncData } from "@/hooks/useAsyncData.js";
import "@/features/chatbox/conversations/Conversation.css";
import AgentRun from "@/features/chatbox/conversations/ResearchTrace.jsx";
import RetrievedChunks, {
    RetrievedChunksToggle,
} from "@/features/chatbox/conversations/RetrievedChunks.jsx";
import {
    CompareTableModal,
    FlashcardReviewModal,
    QuizModal,
} from "@/features/chatbox/conversations/StudyModals.jsx";
import { renderAnswerHtml } from "@/features/chatbox/conversations/answerMarkdown.js";
import { getSessionUser } from "@/lib/session";

// Icon theo đúng chức năng của từng Studio tool. Key theo id (hợp đồng với BE)
// và cả tên icon BE trả về để không lệch khi BE đổi tên.
const TOOL_ICONS = {
    summary: FileText,
    "file-text": FileText,
    flashcards: Layers,
    layers: Layers,
    quiz: ListChecks,
    "list-checks": ListChecks,
    mindmap: Network,
    network: Network,
    presentation: Presentation,
    datatable: Table2,
    table: Table2,
    compare: Table2,
    graduation: BookOpen,
};

const toolIconOf = (tool, size = 13) => {
    if (!tool) return null;
    const Icon = TOOL_ICONS[tool.icon] || TOOL_ICONS[tool.id] || Sparkles;
    return <Icon size={size} />;
};

const documentExtOf = (doc) => {
    const raw = doc?.fileType || doc?.type || doc?.ext || "";
    if (raw) return String(raw).toLowerCase().replace(/^\./, "");
    const filename = doc?.filename || doc?.name || "";
    const dot = filename.lastIndexOf(".");
    return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
};

const thinkingOf = (message) =>
    message?.thinking ?? message?.reasoning ?? message?.reasoningContent ?? "";

const SUGGESTED_PROMPTS = [
    "Tóm tắt những ý chính trong tài liệu",
    "Tạo 10 câu hỏi ôn tập từ nguồn đã chọn",
    "Giải thích khái niệm khó nhất trong tài liệu",
    "Lập bảng so sánh các nguồn tài liệu",
];

const SUGGESTION_ICONS = [FileText, ListChecks, Lightbulb, Layers];

const AGENT_STEP_DEFS = [
    { id: "think", label: "Suy nghĩ" },
    { id: "retrieve", label: "Tìm tài liệu" },
    { id: "read", label: "Đọc đoạn trích" },
    { id: "answer", label: "Trả lời" },
];

// Interface cho backend tương lai: mỗi AgentStep nên có {id, label, status,
// durationMs}; hiện tại thời lượng từng bước được tính từ mốc thời gian thật
// ghi nhận ở client trong lúc chờ phản hồi đồng bộ.
const buildLiveSteps = (trace) => {
    const stageTimes = trace?.stageTimes || [0];
    const active = Math.min(trace?.activeStage || 0, AGENT_STEP_DEFS.length - 1);
    const elapsed = trace?.startedAt ? Math.round(performance.now() - trace.startedAt) : 0;
    return AGENT_STEP_DEFS.map((def, index) => {
        const status = index < active ? "done" : index === active ? "running" : "pending";
        let durationMs = null;
        if (status === "done") {
            const begin = stageTimes[index];
            const end = stageTimes[index + 1];
            if (Number.isFinite(begin) && Number.isFinite(end)) durationMs = Math.max(0, end - begin);
        } else if (status === "running") {
            const begin = stageTimes[index];
            if (Number.isFinite(begin)) durationMs = Math.max(0, elapsed - begin);
        }
        return { ...def, status, durationMs };
    });
};

const buildFinishedSteps = (trace, totalDurationMs) => {
    const stageTimes = trace?.stageTimes || [0];
    return AGENT_STEP_DEFS.map((def, index) => {
        const begin = stageTimes[index] ?? totalDurationMs;
        const end = stageTimes[index + 1] ?? totalDurationMs;
        return {
            ...def,
            status: "done",
            durationMs: Math.max(0, end - begin),
        };
    });
};

const derivedDoneSteps = () =>
    AGENT_STEP_DEFS.map((def) => ({ ...def, status: "done" }));

const friendlyErrorMessage = (err) => {
    const status = err?.status;
    const raw = String(err?.message || "");
    if (status === 429 || /429|rate limit|too many/i.test(raw)) {
        return "AI đang bận vì giới hạn tần suất. Đợi vài giây rồi thử lại nhé.";
    }
    if (status === 502 || status === 503 || status === 504 || /502|503|504|failed to fetch|unavailable/i.test(raw)) {
        return "Máy chủ AI chưa phản hồi. Kiểm tra kết nối hoặc thử lại.";
    }
    if (status === 401 || status === 403) {
        return "Phiên đăng nhập không hợp lệ hoặc bạn không có quyền gửi câu hỏi.";
    }
    if (!raw) return "Không gửi được câu hỏi. Vui lòng thử lại.";
    return `Không gửi được câu hỏi: ${raw}`;
};

const SLASH_SKILL_TRIGGER = /(?:^|\s)\/([A-Za-z0-9._-]*)$/;
const MENTION_DOC_TRIGGER = /(?:^|\s)@([^\s@]*)$/;
const TOOL_PICKER_TRIGGER = /(?:^|\s)\$([A-Za-z0-9._-]*)$/;

const buildSuggestionsAfterSources = (sources = [], highlight = null) => {
    const names = (sources || []).map((source) => source.name).filter(Boolean);
    const focus = highlight || names[0] || "tài liệu đã chọn";
    const items = [
        `Tóm tắt những ý chính của ${focus}`,
        `Giải thích các khái niệm quan trọng trong ${focus}`,
        `Tạo 5 câu hỏi ôn tập từ ${focus}`,
    ];
    if (names.length > 1) {
        items.push(`So sánh nội dung giữa ${names[0]} và ${names[1]}`);
    } else {
        items.push("Tài liệu này có những mốc nội dung quan trọng nào?");
    }
    return items.slice(0, 4);
};

const TRACE_STAGE_LOGS = [
    null,
    [
        { tag: "Skill", text: "Đang lấy skill và ngữ cảnh hội thoại..." },
        { tag: "Retriever", text: "Đang tìm tài liệu liên quan trong các nguồn đã chọn..." },
    ],
    [{ tag: "Grader", text: "Đang chấm điểm từng đoạn tài liệu để lọc nguồn phù hợp..." }],
    [{ tag: "LLM", text: "Đang soạn câu trả lời từ ngữ cảnh đã chọn..." }],
];

const buildSuggestionsAfterAnswer = (question = "", sources = []) => {
    const trimmed = question.trim();
    const shortQuestion = trimmed.length > 42 ? `${trimmed.slice(0, 42)}…` : trimmed || "câu hỏi trên";
    const sourceName = (sources || [])[0]?.name;
    return [
        "Giải thích chi tiết hơn ý chính vừa nêu",
        sourceName
            ? `Đoạn nào trong ${sourceName} hỗ trợ câu trả lời này?`
            : "Cho ví dụ minh hoạ từ tài liệu",
        `Tóm tắt câu trả lời về "${shortQuestion}" trong 3 gạch đầu dòng`,
    ];
};

const Conversation = ({
    workspaceId = null,
    onLaunchTool,
    initialDocument = null,
    initialPrompt = "",
    initialSessionId = null,
}) => {
    const sessionUser = getSessionUser();
    const { showToast } = useToast();

    const [notebook, setNotebook] = useState(null);
    const [sessions, setSessions] = useState([]);
    const [sessionBusy, setSessionBusy] = useState(false);
    const [projectDocuments, setProjectDocuments] = useState([]);
    const [sending, setSending] = useState(false);
    const [busySourceId, setBusySourceId] = useState(null);
    const [runningTool, setRunningTool] = useState(false);
    const [inputText, setInputText] = useState(initialPrompt || "");

    // Modal state
    const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
    const [noteTitle, setNoteTitle] = useState("");
    const [noteContent, setNoteContent] = useState("");
    const [savingNote, setSavingNote] = useState(false);

    const [copiedMsgId, setCopiedMsgId] = useState(null);
    const [webKeyword, setWebKeyword] = useState("");
    const [modelChoices, setModelChoices] = useState([]);
    const [selectedModelValue, setSelectedModelValue] = useState("auto");
    const [skills, setSkills] = useState([]);
    const [skillPickerOpen, setSkillPickerOpen] = useState(false);
    const [skillFilterSeed, setSkillFilterSeed] = useState("");
    const [activeSkillId, setActiveSkillId] = useState(null);

    // Picker "@" chọn tài liệu cho riêng câu hỏi và "$" chọn Studio tool.
    const [docPickerOpen, setDocPickerOpen] = useState(false);
    const [docFilterSeed, setDocFilterSeed] = useState("");
    const [docInsertPosition, setDocInsertPosition] = useState(null);
    const [mentionedDocs, setMentionedDocs] = useState([]);
    const [toolPickerOpen, setToolPickerOpen] = useState(false);
    const [toolFilterSeed, setToolFilterSeed] = useState("");
    const [toolInsertPosition, setToolInsertPosition] = useState(null);
    const [attachedTool, setAttachedTool] = useState(null);

    // Research trace + citation/debug UI state
    const [trace, setTrace] = useState(null);
    const [traceByMessage, setTraceByMessage] = useState({});
    const [focusedCitation, setFocusedCitation] = useState(null);
    const [expandedChunks, setExpandedChunks] = useState({});
    const [suggestions, setSuggestions] = useState([]);
    const [promptHistory, setPromptHistory] = useState([]);
    const [historyIndex, setHistoryIndex] = useState(null);

    // Học tập: modal thẻ/quiz, bảng so sánh, tiến độ, nhập URL, chế độ gia sư.
    const [studyModal, setStudyModal] = useState(null);
    const [compareData, setCompareData] = useState(null);
    const [progress, setProgress] = useState(null);
    const [importUrl, setImportUrl] = useState("");
    const [importingUrl, setImportingUrl] = useState(false);
    const [tutorMode, setTutorMode] = useState(false);
    const [chatError, setChatError] = useState(null);
    const [pinnedToBottom, setPinnedToBottom] = useState(true);
    const traceTimersRef = useRef([]);
    const scrollRef = useRef(null);
    const abortRef = useRef(null);
    const traceRef = useRef(null);
    const sourceRefs = useRef(new Map());
    const historyDraftRef = useRef("");

    // Kéo giãn độ rộng cột
    const [leftWidth, setLeftWidth] = useState(280);
    const [rightWidth, setRightWidth] = useState(290);
    const isDraggingRef = useRef(null);

    const fileUploadRef = useRef(null);
    const composerRef = useRef(null);
    const skillInsertPositionRef = useRef(null);

    useEffect(
        () => () => {
            traceTimersRef.current.forEach((timer) => clearTimeout(timer));
            traceTimersRef.current = [];
        },
        [],
    );

    // Lịch sử prompt của khung chat (ArrowUp/ArrowDown), lưu theo workspace.
    const historyStorageKey = workspaceId ? `rag:chat-prompt-history:${workspaceId}` : null;
    useEffect(() => {
        setHistoryIndex(null);
        historyDraftRef.current = "";
        if (!historyStorageKey) {
            setPromptHistory([]);
            return;
        }
        try {
            const raw = window.localStorage.getItem(historyStorageKey);
            const parsed = raw ? JSON.parse(raw) : [];
            setPromptHistory(
                Array.isArray(parsed)
                    ? parsed.filter((item) => typeof item === "string" && item.trim())
                    : [],
            );
        } catch {
            setPromptHistory([]);
        }
    }, [historyStorageKey]);

    const rememberPrompt = useCallback(
        (text) => {
            const trimmed = (text || "").trim();
            if (!trimmed) return;
            setPromptHistory((prev) => {
                if (prev[prev.length - 1] === trimmed) return prev;
                const next = [...prev, trimmed].slice(-50);
                if (historyStorageKey) {
                    try {
                        window.localStorage.setItem(historyStorageKey, JSON.stringify(next));
                    } catch {
                        // Storage có thể bị chặn; lịch sử phiên hiện tại vẫn hoạt động.
                    }
                }
                return next;
            });
        },
        [historyStorageKey],
    );

    const movePromptHistory = (direction) => {
        if (promptHistory.length === 0) return false;
        if (direction === "up") {
            if (historyIndex === null) {
                historyDraftRef.current = inputText;
            }
            const nextIndex =
                historyIndex === null ? promptHistory.length - 1 : Math.max(0, historyIndex - 1);
            setHistoryIndex(nextIndex);
            setInputText(promptHistory[nextIndex]);
            requestAnimationFrame(() => {
                const el = composerRef.current;
                if (el) el.setSelectionRange(el.value.length, el.value.length);
            });
            return true;
        }
        if (historyIndex === null) return false;
        if (historyIndex < promptHistory.length - 1) {
            const nextIndex = historyIndex + 1;
            setHistoryIndex(nextIndex);
            setInputText(promptHistory[nextIndex]);
        } else {
            setHistoryIndex(null);
            setInputText(historyDraftRef.current || "");
        }
        requestAnimationFrame(() => {
            const el = composerRef.current;
            if (el) el.setSelectionRange(el.value.length, el.value.length);
        });
        return true;
    };

    const sources = useMemo(() => notebook?.sources || [], [notebook?.sources]);
    const messages = notebook?.messages || [];
    const notes = notebook?.notes || [];
    const activeSourceCount = notebook?.activeSourceCount || 0;
    const isAllSelected = sources.length > 0 && sources.every((source) => source.checked);

    // Xử lý Resizer cột
    const handleMouseDown = (resizerType) => (e) => {
        e.preventDefault();
        isDraggingRef.current = {
            type: resizerType,
            startX: e.clientX,
            startLeft: leftWidth,
            startRight: rightWidth,
        };
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
    };

    useEffect(() => {
        const handleMouseMove = (e) => {
            if (!isDraggingRef.current) return;
            const { type, startX, startLeft, startRight } = isDraggingRef.current;
            const deltaX = e.clientX - startX;

            if (type === "left") {
                const newWidth = Math.min(Math.max(startLeft + deltaX, 200), 450);
                setLeftWidth(newWidth);
            } else if (type === "right") {
                const newWidth = Math.min(Math.max(startRight - deltaX, 220), 450);
                setRightWidth(newWidth);
            }
        };

        const handleMouseUp = () => {
            if (isDraggingRef.current) {
                isDraggingRef.current = null;
                document.body.style.cursor = "";
                document.body.style.userSelect = "";
            }
        };

        window.addEventListener("mousemove", handleMouseMove);
        window.addEventListener("mouseup", handleMouseUp);
        return () => {
            window.removeEventListener("mousemove", handleMouseMove);
            window.removeEventListener("mouseup", handleMouseUp);
        };
    }, []);

    // Đóng Modal bằng phím Escape
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === "Escape" && isNoteModalOpen) {
                setIsNoteModalOpen(false);
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [isNoteModalOpen]);

    const applyNotebook = useCallback((data) => {
        if (data) setNotebook(data);
    }, []);

    const reloadProgress = useCallback(async () => {
        if (!workspaceId) return;
        try {
            const data = await studyApi.getProgress(workspaceId);
            setProgress(data || null);
        } catch {
            // Tiến độ là thông tin phụ; lỗi không được chặn chat.
        }
    }, [workspaceId]);

    const { loading, reload: loadNotebook } = useAsyncData(
        () =>
            studyApi.getWorkspace({
                ownerId: sessionUser?.id,
                workspaceId,
                sessionId: initialSessionId || undefined,
            }),
        [sessionUser?.id, workspaceId, initialSessionId],
        {
            enabled: Boolean(sessionUser?.id || workspaceId),
            onSuccess: applyNotebook,
            onError: (err) => {
                setNotebook(null);
                showToast(err.message || "Unable to open the notebook.", "error");
            },
        },
    );

    useEffect(() => {
        reloadProgress();
    }, [reloadProgress, notebook?.sources?.length, notebook?.sessionId]);

    const refreshSessions = useCallback(async () => {
        if (!workspaceId) return;
        try {
            const list = await studyApi.listSessions(workspaceId);
            setSessions(Array.isArray(list) ? list : []);
        } catch {
            setSessions([]);
        }
    }, [workspaceId]);

    useEffect(() => {
        refreshSessions();
    }, [refreshSessions, notebook?.sessionId, notebook?.sources?.length]);

    useEffect(() => {
        if (!workspaceId) {
            setProjectDocuments([]);
            return;
        }
        documentApi
            .getByWorkspace(workspaceId)
            .then((list) => setProjectDocuments(Array.isArray(list) ? list : []))
            .catch(() => setProjectDocuments([]));
    }, [workspaceId, notebook?.sessionId, notebook?.sources?.length]);

    // Catalog tool lấy từ API riêng (DB-backed); fallback về tools trong
    // notebook để grid vẫn hiện ngay khi request catalog chưa xong.
    const { data: toolCatalog } = useAsyncData(
        () => studyApi.listTools(),
        [sessionUser?.id],
        { enabled: Boolean(sessionUser?.id) },
    );
    const tools = useMemo(
        () => (toolCatalog?.length ? toolCatalog : notebook?.tools) || [],
        [toolCatalog, notebook?.tools],
    );

    const docPickerItems = useMemo(() => {
        const map = new Map();
        (sources || []).forEach((source) => {
            const ext = documentExtOf(source);
            map.set(source.documentId, {
                id: source.documentId,
                title: source.name || "Tài liệu",
                description: source.checked
                    ? "Đang bật trong cột Nguồn"
                    : "Chưa bật ở cột Nguồn — vẫn hỏi riêng câu này được",
                meta: `${(ext || "file").toUpperCase()}${
                    source.size ? ` · ${source.size}` : ""
                }`,
                badge: "nguồn chat",
                active: mentionedDocs.some((doc) => doc.documentId === source.documentId),
                iconClass: "is-doc",
                icon: <DocumentTypeIcon ext={ext} size={17} />,
            });
        });
        (projectDocuments || []).forEach((doc) => {
            if (map.has(doc.id)) return;
            const ext = documentExtOf(doc);
            map.set(doc.id, {
                id: doc.id,
                title: doc.title || doc.filename || "Tài liệu",
                description: "Tài liệu trong project",
                meta: `${(ext || "file").toUpperCase()}${
                    doc.fileSizeFormatted || doc.size
                        ? ` · ${doc.fileSizeFormatted || doc.size}`
                        : ""
                }`,
                badge: "project",
                active: mentionedDocs.some((item) => item.documentId === doc.id),
                iconClass: "is-doc",
                icon: <DocumentTypeIcon ext={ext} size={17} />,
            });
        });
        return Array.from(map.values());
    }, [sources, projectDocuments, mentionedDocs]);

    const toolPickerItems = useMemo(
        () =>
            tools.map((tool) => ({
                id: tool.id,
                title: tool.label || tool.id,
                description: tool.prompt || "Công cụ Studio",
                meta: `$${tool.id}`,
                badge: tool.color || "studio",
                tone: tool.color || "blue",
                active: attachedTool?.id === tool.id,
                icon: toolIconOf(tool, 15),
            })),
        [tools, attachedTool?.id],
    );

    // Model AI chọn được trong khung chat: backend trả về toàn bộ model khả dụng
    // (với OpenRouter là danh sách model free lấy động từ API) trong một dropdown.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const list = await providerApi.availableModels();
                if (cancelled) return;
                const items = Array.isArray(list) ? list : [];
                const options = items.map((item) => ({
                    value: `${item.provider}::${item.model}`,
                    provider: item.provider,
                    providerLabel: item.providerLabel,
                    model: item.model,
                    label: item.providerLabel
                        ? `${item.label || item.model} · ${item.providerLabel}`
                        : item.label || item.model,
                    defaultModel: Boolean(item.defaultModel),
                }));
                setModelChoices(options);
                const preferred = options.find((option) => option.defaultModel) || options[0];
                setSelectedModelValue((prev) =>
                    prev && prev !== "auto" && options.some((option) => option.value === prev)
                        ? prev
                        : preferred
                          ? preferred.value
                          : "auto",
                );
            } catch {
                if (!cancelled) setModelChoices([]);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    const modelSelectorOptions = [
        { value: "auto", label: "Auto model", icon: <Sparkles size={12} /> },
        ...modelChoices,
    ];
    const selectedModel = modelChoices.find((option) => option.value === selectedModelValue) || null;

    // Skill picker: gõ "/" trong composer để mở panel chọn skill (command palette).
    useEffect(() => {
        let cancelled = false;
        skillApi
            .listSkills()
            .then((list) => {
                if (!cancelled) setSkills(Array.isArray(list) ? list : []);
            })
            .catch(() => {
                if (!cancelled) setSkills([]);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const closeComposerPickers = useCallback(({ focusComposer = true } = {}) => {
        setSkillPickerOpen(false);
        setDocPickerOpen(false);
        setToolPickerOpen(false);
        skillInsertPositionRef.current = null;
        setDocInsertPosition(null);
        setToolInsertPosition(null);
        if (focusComposer) {
            requestAnimationFrame(() => {
                composerRef.current?.focus();
            });
        }
    }, []);
    const closeSkillPicker = closeComposerPickers;

    const chooseSkill = (skillId) => {
        if (!skillId) {
            setActiveSkillId(null);
            closeComposerPickers();
            return;
        }
        const skill = skills.find((item) => item.id === skillId);
        if (!skill) {
            closeComposerPickers();
            return;
        }
        const position = Math.max(
            0,
            Math.min(skillInsertPositionRef.current ?? inputText.length, inputText.length),
        );
        const before = inputText.slice(0, position);
        const after = inputText.slice(position);
        const inserted = `/${skill.id} `;
        const nextText = `${before}${inserted}${after}`;
        setInputText(nextText);
        setHistoryIndex(null);
        setActiveSkillId(skill.id);
        closeComposerPickers();
        const nextCaret = before.length + inserted.length;
        requestAnimationFrame(() => {
            composerRef.current?.focus();
            composerRef.current?.setSelectionRange(nextCaret, nextCaret);
        });
    };

    const removeMention = (documentId) => {
        setMentionedDocs((prev) => prev.filter((doc) => doc.documentId !== documentId));
    };

    const chooseDocument = (documentId) => {
        const item = docPickerItems.find((entry) => entry.id === documentId);
        if (!item) {
            closeComposerPickers();
            return;
        }
        const sourceDoc =
            sources.find((source) => source.documentId === documentId) ||
            projectDocuments.find((doc) => doc.id === documentId);
        setMentionedDocs((prev) =>
            prev.some((doc) => doc.documentId === documentId)
                ? prev.filter((doc) => doc.documentId !== documentId)
                : [
                      ...prev,
                      {
                          documentId,
                          name: item.title,
                          ext: documentExtOf(sourceDoc),
                      },
                  ],
        );
        const caret = docInsertPosition;
        setDocPickerOpen(false);
        setDocInsertPosition(null);
        requestAnimationFrame(() => {
            const el = composerRef.current;
            el?.focus();
            const pos = Math.min(caret ?? el?.value.length ?? 0, el?.value.length ?? 0);
            el?.setSelectionRange(pos, pos);
        });
    };

    const chooseTool = (toolId) => {
        const tool = tools.find((item) => item.id === toolId);
        const caret = toolInsertPosition;
        setToolPickerOpen(false);
        setToolInsertPosition(null);
        setAttachedTool((prev) => (prev?.id === toolId ? null : tool || null));
        requestAnimationFrame(() => {
            const el = composerRef.current;
            el?.focus();
            const pos = Math.min(caret ?? el?.value.length ?? 0, el?.value.length ?? 0);
            el?.setSelectionRange(pos, pos);
        });
    };

    const handleComposerChange = (event) => {
        const value = event.target.value;
        const caret = event.target.selectionStart ?? value.length;
        const before = value.slice(0, caret);

        const docMatch = before.match(MENTION_DOC_TRIGGER);
        if (docMatch) {
            const full = docMatch[0];
            const prefix = full.startsWith("@") ? "" : full[0];
            const start = before.length - full.length;
            const cleanedBefore = before.slice(0, start) + prefix;
            const nextValue = cleanedBefore + value.slice(caret);
            setInputText(nextValue);
            setHistoryIndex(null);
            setSkillPickerOpen(false);
            setToolPickerOpen(false);
            setDocInsertPosition(cleanedBefore.length);
            setDocFilterSeed(docMatch[1] || "");
            setDocPickerOpen(true);
            if (activeSkillId && !nextValue.includes(`/${activeSkillId}`)) {
                setActiveSkillId(null);
            }
            return;
        }

        const toolMatch = before.match(TOOL_PICKER_TRIGGER);
        if (toolMatch) {
            const full = toolMatch[0];
            const prefix = full.startsWith("$") ? "" : full[0];
            const start = before.length - full.length;
            const cleanedBefore = before.slice(0, start) + prefix;
            const nextValue = cleanedBefore + value.slice(caret);
            setInputText(nextValue);
            setHistoryIndex(null);
            setSkillPickerOpen(false);
            setDocPickerOpen(false);
            setToolInsertPosition(cleanedBefore.length);
            setToolFilterSeed(toolMatch[1] || "");
            setToolPickerOpen(true);
            if (activeSkillId && !nextValue.includes(`/${activeSkillId}`)) {
                setActiveSkillId(null);
            }
            return;
        }

        const match = before.match(SLASH_SKILL_TRIGGER);
        if (match) {
            const full = match[0];
            const prefix = full.startsWith("/") ? "" : full[0];
            const start = before.length - full.length;
            const cleanedBefore = before.slice(0, start) + prefix;
            const nextValue = cleanedBefore + value.slice(caret);
            setInputText(nextValue);
            setHistoryIndex(null);
            setDocPickerOpen(false);
            setToolPickerOpen(false);
            skillInsertPositionRef.current = cleanedBefore.length;
            setSkillFilterSeed(match[1] || "");
            setSkillPickerOpen(true);
            if (activeSkillId && !nextValue.includes(`/${activeSkillId}`)) {
                setActiveSkillId(null);
            }
            return;
        }
        setInputText(value);
        setHistoryIndex(null);
        if (activeSkillId && !value.includes(`/${activeSkillId}`)) {
            setActiveSkillId(null);
        }
    };

    const attachedDocumentId = initialDocument?.id || null;
    useEffect(() => {
        if (!attachedDocumentId || !notebook?.sessionId) return;
        const already = (notebook.sources || []).some(
            (source) => source.documentId === attachedDocumentId,
        );
        if (already) return;
        (async () => {
            try {
                const data = await studyApi.addSource(notebook.sessionId, {
                    documentId: attachedDocumentId,
                    checked: true,
                });
                applyNotebook(data);
                showToast("Document added to this notebook.", "success");
            } catch (err) {
                showToast(err.message || "Unable to attach the document.", "error");
            }
        })();
    }, [attachedDocumentId, notebook?.sessionId, notebook?.sources, applyNotebook, showToast]);

    const scrollToBottom = useCallback((behavior = "smooth") => {
        const el = scrollRef.current;
        if (!el) return;
        el.scrollTo({ top: el.scrollHeight, behavior });
        setPinnedToBottom(true);
    }, []);

    const handleChatScroll = () => {
        const el = scrollRef.current;
        if (!el) return;
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        setPinnedToBottom(distance < 72);
    };

    useEffect(() => {
        if (!pinnedToBottom) return;
        const el = scrollRef.current;
        if (!el) return;
        el.scrollTop = el.scrollHeight;
    }, [messages.length, sending, trace?.logs?.length, trace?.activeStage, pinnedToBottom]);

    // Textarea tự giãn tối đa 6 dòng.
    useEffect(() => {
        const el = composerRef.current;
        if (!el) return;
        el.style.height = "auto";
        const maxHeight = 6 * 24 + 18;
        el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
        el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
    }, [inputText]);

    const requireSession = () => {
        if (!notebook?.sessionId) {
            showToast("Notebook is still loading. Try again in a moment.", "info");
            return false;
        }
        return true;
    };

    const handleToggleSource = async (source) => {
        if (!requireSession()) return;
        try {
            setBusySourceId(source.attachmentId);
            const data = await studyApi.setSourceChecked(
                notebook.sessionId,
                source.attachmentId,
                !source.checked,
            );
            applyNotebook(data);
        } catch (err) {
            showToast(err.message || "Unable to update the source.", "error");
        } finally {
            setBusySourceId(null);
        }
    };

    const handleToggleAll = async () => {
        if (!requireSession()) return;
        try {
            const data = await studyApi.setAllSourcesChecked(notebook.sessionId, !isAllSelected);
            applyNotebook(data);
        } catch (err) {
            showToast(err.message || "Unable to update sources.", "error");
        }
    };

    const handleRemoveSource = async (source) => {
        if (!requireSession()) return;
        try {
            setBusySourceId(source.attachmentId);
            const data = await studyApi.removeSource(notebook.sessionId, source.attachmentId);
            applyNotebook(data);
            showToast("Source removed.", "success");
        } catch (err) {
            showToast(err.message || "Unable to remove the source.", "error");
        } finally {
            setBusySourceId(null);
        }
    };

    const handleFileUpload = async (event) => {
        const input = event.target;
        const file = input.files?.[0];
        input.value = "";
        if (!file || !requireSession()) return;

        try {
            const uploaded = await studyApi.uploadSource(file, notebook.workspaceId);
            const data = await studyApi.addSource(notebook.sessionId, {
                documentId: uploaded.id,
                checked: true,
            });
            applyNotebook(data);
            setSuggestions(buildSuggestionsAfterSources(data?.sources || sources, file.name));
            showToast(`Added ${file.name} as a source.`, "success");
        } catch (err) {
            showToast(err.message || "Unable to add the file as a source.", "error");
        }
    };

    const clearTraceTimers = useCallback(() => {
        traceTimersRef.current.forEach((timer) => clearTimeout(timer));
        traceTimersRef.current = [];
    }, []);

    const startTrace = useCallback(() => {
        clearTraceTimers();
        const startedAt = performance.now();
        const initialLogs = [{ tag: "Agent", text: "Đang kiểm tra thông tin câu hỏi...", ts: 0 }];
        if (tutorMode) {
            initialLogs.push({
                tag: "Tutor",
                text: "Chế độ gia sư: chuẩn bị câu hỏi gợi mở từng bước...",
                ts: 0,
            });
        }
        const initial = {
            startedAt,
            activeStage: 0,
            stageTimes: [0],
            logs: initialLogs,
        };
        traceRef.current = initial;
        setTrace(initial);
        [350, 1100, 2000].forEach((delay, index) => {
            traceTimersRef.current.push(
                setTimeout(() => {
                    const prev = traceRef.current;
                    if (!prev) return;
                    const elapsed = Math.round(performance.now() - prev.startedAt);
                    const additions = (TRACE_STAGE_LOGS[index + 1] || []).map((entry) => ({
                        ...entry,
                        ts: elapsed,
                    }));
                    const stageTimes = [...(prev.stageTimes || [0])];
                    stageTimes[index + 1] = elapsed;
                    const next = {
                        ...prev,
                        activeStage: Math.max(prev.activeStage, index + 1),
                        stageTimes,
                        logs: [...prev.logs, ...additions],
                    };
                    traceRef.current = next;
                    setTrace(next);
                }, delay),
            );
        });
    }, [clearTraceTimers, tutorMode]);

    const handleCitationClick = (message, index) => {
        const citation = message?.citations?.[index];
        if (!citation) return;
        setFocusedCitation({ messageId: message.id, index, citation });
        const matchingSource = sources.find(
            (source) =>
                source.documentId === citation.document_id || source.name === citation.file_name,
        );
        requestAnimationFrame(() => {
            if (!matchingSource) return;
            const node = sourceRefs.current.get(matchingSource.attachmentId);
            node?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
    };

    const toggleChunks = (messageId) => {
        setExpandedChunks((prev) => ({ ...prev, [messageId]: !prev[messageId] }));
    };

    const handleFeedback = async (msg, rating) => {
        if (!notebook?.sessionId) return;
        const next = msg.feedback === rating ? "" : rating;
        const applyLocal = (value) => {
            setNotebook((prev) =>
                prev
                    ? {
                          ...prev,
                          messages: (prev.messages || []).map((item) =>
                              item.id === msg.id ? { ...item, feedback: value || null } : item,
                          ),
                      }
                    : prev,
            );
        };
        applyLocal(next);
        try {
            const data = await studyApi.setMessageFeedback(notebook.sessionId, msg.id, next);
            applyNotebook(data);
            showToast(
                next === "up"
                    ? "Đã lưu phản hồi hữu ích."
                    : next === "down"
                      ? "Đã lưu phản hồi chưa tốt."
                      : "Đã bỏ phản hồi.",
                "success",
            );
        } catch (err) {
            applyLocal(msg.feedback || "");
            showToast(err.message || "Không thể lưu phản hồi.", "error");
        }
    };

    const runPrompt = async (rawText, explicitDocumentIds = null) => {
        const text = (rawText || "").trim();
        if (!text || sending || abortRef.current) return;
        if (!requireSession()) return;
        const documentIds =
            explicitDocumentIds ?? mentionedDocs.map((doc) => doc.documentId);

        const startedAt = performance.now();
        const previousIds = new Set(messages.map((item) => item.id));
        const controller = new AbortController();
        abortRef.current = controller;
        rememberPrompt(text);
        setInputText("");
        setHistoryIndex(null);
        historyDraftRef.current = "";
        setMentionedDocs([]);
        setChatError(null);
        try {
            setSending(true);
            setSuggestions([]);
            setFocusedCitation(null);
            startTrace();
            const data = await studyApi.sendMessage(notebook.sessionId, text, {
                provider: selectedModel?.provider,
                model: selectedModel?.model,
                tutorMode,
                documentIds,
                signal: controller.signal,
            });
            const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
            const traceSnapshot = traceRef.current;
            const traceLogs = traceSnapshot?.logs || [];
            const finishedSteps = buildFinishedSteps(traceSnapshot, durationMs);
            clearTraceTimers();
            traceRef.current = null;
            setTrace(null);
            applyNotebook(data);
            setSkillPickerOpen(false);
            setActiveSkillId(null);
            skillInsertPositionRef.current = null;

            const nextMessages = Array.isArray(data?.messages) ? data.messages : [];
            const newAnswer =
                [...nextMessages]
                    .reverse()
                    .find((item) => item.sender === "ai" && !previousIds.has(item.id)) ||
                [...nextMessages].reverse().find((item) => item.sender === "ai");
            if (newAnswer) {
                const citations = newAnswer.citations || [];
                const finalLogs = [
                    ...traceLogs,
                    {
                        tag: "Agent",
                        text:
                            citations.length > 0
                                ? `Đã tìm được ${citations.length} đoạn nguồn phù hợp.`
                                : "Không tìm thấy đoạn nguồn phù hợp.",
                        ts: durationMs,
                    },
                    ...citations.slice(0, 4).map((citation, index) => ({
                        tag: "Source",
                        text: `[${index + 1}] ${citation.file_name || "Tài liệu"}${citation.page != null ? ` · trang ${citation.page}` : ""}`,
                        ts: durationMs,
                    })),
                    {
                        tag: "Agent",
                        text: `Hoàn tất câu trả lời trong ${(durationMs / 1000).toFixed(1)}s.`,
                        ts: durationMs,
                    },
                ];
                setTraceByMessage((prev) => ({
                    ...prev,
                    [newAnswer.id]: {
                        durationMs,
                        chunks: citations.length,
                        logs: finalLogs,
                        steps: finishedSteps,
                    },
                }));
            }
            setSuggestions(buildSuggestionsAfterAnswer(text, data?.sources || sources));
        } catch (err) {
            clearTraceTimers();
            traceRef.current = null;
            setTrace(null);
            if (err?.name === "AbortError") {
                showToast("Đã dừng tạo câu trả lời.", "info");
            } else {
                setChatError({
                    message: friendlyErrorMessage(err),
                    retryText: text,
                    retryDocIds: documentIds,
                });
            }
        } finally {
            abortRef.current = null;
            setSending(false);
        }
    };

    const handleSendMessage = async (event) => {
        event?.preventDefault();
        if (sending) return;
        if (attachedTool) {
            if (!requireSession()) return;
            const tool = attachedTool;
            setAttachedTool(null);
            setInputText("");
            setHistoryIndex(null);
            await handleRunTool(tool);
            return;
        }
        await runPrompt(
            inputText,
            mentionedDocs.map((doc) => doc.documentId),
        );
    };

    const handleStop = () => {
        abortRef.current?.abort();
    };

    const handleRegenerate = (msg) => {
        if (sending) return;
        const idx = messages.findIndex((item) => item.id === msg.id);
        const previousUser = [...messages.slice(0, idx < 0 ? messages.length : idx)]
            .reverse()
            .find((item) => item.sender === "user");
        if (!previousUser) {
            showToast("Không tìm thấy câu hỏi trước đó để tạo lại.", "info");
            return;
        }
        runPrompt(previousUser.text);
    };

    const handleSaveNote = async (msg) => {
        if (!notebook?.sessionId) return;
        const plain = String(msg.text || "")
            .replace(/[#*`>|_-]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        const title = (plain.slice(0, 60) || "Ghi chú từ AI Tutor").trim();
        try {
            const data = await studyApi.addNote(sessionUser?.id, notebook.sessionId, {
                workspaceId: notebook.workspaceId || workspaceId,
                sessionId: notebook.sessionId,
                title,
                content: msg.text,
            });
            applyNotebook(data);
            showToast("Đã lưu câu trả lời thành ghi chú.", "success");
        } catch (err) {
            showToast(err.message || "Không lưu được ghi chú.", "error");
        }
    };

    const handleAnswerClick = (event, msg) => {
        const copyButton = event.target.closest?.(".md-code-copy");
        if (copyButton) {
            const code = copyButton.closest(".md-codeblock")?.querySelector("code")?.textContent ?? "";
            navigator.clipboard
                .writeText(code)
                .then(() => {
                    copyButton.classList.add("is-copied");
                    setTimeout(() => copyButton.classList.remove("is-copied"), 1400);
                })
                .catch(() => showToast("Không sao chép được mã.", "error"));
            return;
        }
        const citationTrigger = event.target.closest?.("[data-citation]");
        if (citationTrigger) {
            handleCitationClick(msg, Number(citationTrigger.dataset.citation));
        }
    };

    const handleImportUrl = async (event) => {
        event?.preventDefault();
        const url = importUrl.trim();
        if (!url) return;
        if (!requireSession()) return;
        setImportingUrl(true);
        try {
            const data = await studyApi.importUrlSource(
                notebook.sessionId,
                url,
                notebook.workspaceId || workspaceId,
            );
            applyNotebook(data);
            setImportUrl("");
            setSuggestions(buildSuggestionsAfterSources(data?.sources || sources));
            showToast("Đã nhập nguồn từ URL.", "success");
            reloadProgress();
        } catch (err) {
            showToast(err.message || "Không nhập được URL này.", "error");
        } finally {
            setImportingUrl(false);
        }
    };

    const handleRunTool = async (tool) => {
        if (onLaunchTool && ["tutor", "exam_prep", "grader", "courseware"].includes(tool.id)) {
            onLaunchTool(tool.id);
            return;
        }
        if (!requireSession()) return;
        if (tool.id === "flashcards") {
            setStudyModal("flashcards");
            return;
        }
        if (tool.id === "quiz") {
            setStudyModal("quiz");
            return;
        }
        if (tool.id === "compare") {
            const checked = sources.filter((source) => source.checked).length;
            if (checked < 2) {
                showToast("Chọn ít nhất 2 nguồn tài liệu để so sánh.", "info");
                return;
            }
            try {
                setRunningTool(true);
                const table = await studyApi.compareDocuments(notebook.sessionId);
                setCompareData(table || null);
                await loadNotebook();
            } catch (err) {
                showToast(err.message || "Không so sánh được tài liệu.", "error");
            } finally {
                setRunningTool(false);
            }
            return;
        }
        try {
            setRunningTool(true);
            const data = await studyApi.runStudioTool(notebook.sessionId, tool.id);
            applyNotebook(data);
            showToast(`${tool.label} generated.`, "success");
        } catch (err) {
            showToast(err.message || "Unable to run this tool.", "error");
        } finally {
            setRunningTool(false);
        }
    };

    const handleAddNote = async () => {
        const title = noteTitle.trim();
        if (!title) {
            showToast("Vui lòng nhập tiêu đề ghi chú.", "info");
            return;
        }
        try {
            setSavingNote(true);
            const data = await studyApi.addNote(sessionUser?.id, notebook?.sessionId, {
                workspaceId: notebook?.workspaceId,
                sessionId: notebook?.sessionId,
                title,
                content: noteContent.trim() || null,
            });
            applyNotebook(data);
            setNoteTitle("");
            setNoteContent("");
            setIsNoteModalOpen(false);
            showToast("Ghi chú đã được lưu.", "success");
        } catch (err) {
            showToast(err.message || "Không thể lưu ghi chú.", "error");
        } finally {
            setSavingNote(false);
        }
    };

    const handleDeleteNote = async (note) => {
        if (!requireSession()) return;
        try {
            const data = await studyApi.deleteNote(notebook.sessionId, note.id);
            applyNotebook(data);
            showToast("Đã xóa ghi chú.", "success");
        } catch (err) {
            showToast(err.message || "Không thể xóa ghi chú.", "error");
        }
    };

    const handleSuggestion = (text) => {
        setInputText(text);
        setHistoryIndex(null);
        setSkillPickerOpen(false);
        setActiveSkillId(null);
        skillInsertPositionRef.current = null;
        composerRef.current?.focus();
    };

    const handleCopyText = async (id, text) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedMsgId(id);
            setTimeout(() => setCopiedMsgId(null), 1800);
        } catch {
            showToast("Unable to copy to the clipboard.", "error");
        }
    };

    const handleShare = async () => {
        const url = window.location.href;
        try {
            await navigator.clipboard.writeText(url);
            showToast("Link copied to clipboard.", "success");
        } catch {
            showToast("Unable to copy the link.", "error");
        }
    };

    const handleReload = () => {
        loadNotebook();
        showToast("Notebook refreshed.", "info");
    };

    const openSession = async (session) => {
        if (!workspaceId || !session?.id || session.id === notebook?.sessionId) return;
        try {
            setSessionBusy(true);
            const data = await studyApi.getWorkspace({
                ownerId: sessionUser?.id,
                workspaceId,
                sessionId: session.id,
            });
            applyNotebook(data);
        } catch (err) {
            showToast(err.message || "Unable to open this chat.", "error");
        } finally {
            setSessionBusy(false);
        }
    };

    const createSession = async () => {
        if (!workspaceId) return;
        try {
            setSessionBusy(true);
            const data = await studyApi.createSession(workspaceId, "New chat");
            applyNotebook(data);
            await refreshSessions();
        } catch (err) {
            showToast(err.message || "Unable to create a chat.", "error");
        } finally {
            setSessionBusy(false);
        }
    };

    const renameSession = async (session) => {
        const nextTitle = window.prompt("Rename chat", session.title || "New chat");
        if (!nextTitle || !nextTitle.trim()) return;
        try {
            const data = await studyApi.renameSession(session.id, nextTitle.trim());
            applyNotebook(data);
            await refreshSessions();
        } catch (err) {
            showToast(err.message || "Unable to rename this chat.", "error");
        }
    };

    const deleteSession = async (session) => {
        if (!window.confirm(`Delete chat "${session.title}"? This cannot be undone.`)) return;
        try {
            setSessionBusy(true);
            await studyApi.deleteSession(session.id);
            await refreshSessions();
            if (session.id === notebook?.sessionId) {
                const data = await studyApi.getWorkspace({
                    ownerId: sessionUser?.id,
                    workspaceId,
                });
                applyNotebook(data);
            }
        } catch (err) {
            showToast(err.message || "Unable to delete this chat.", "error");
        } finally {
            setSessionBusy(false);
        }
    };

    const addExistingSource = async (documentId) => {
        if (!notebook?.sessionId || !documentId) return;
        try {
            const data = await studyApi.addSource(notebook.sessionId, {
                documentId,
                checked: true,
            });
            applyNotebook(data);
            const added = (data?.sources || []).find((source) => source.documentId === documentId);
            setSuggestions(buildSuggestionsAfterSources(data?.sources || sources, added?.name));
            showToast("Source added to this chat.", "success");
        } catch (err) {
            showToast(err.message || "Unable to add this source.", "error");
        }
    };

    const getFileIcon = (type) => <DocumentTypeIcon ext={(type || "").toLowerCase()} size={18} />;

    const sourceOptions = sources.map((source) => ({
        value: source.attachmentId,
        label: source.name,
    }));

    const attachedDocumentIds = new Set(sources.map((source) => source.documentId));
    const attachableDocuments = projectDocuments.filter(
        (document) => !attachedDocumentIds.has(document.id),
    );

    return (
        <div className="conversations-tab-bounds">
            {/* Header banner */}
            <div className="conversations-header-banner">
                <div className="banner-left-info">
                    <div className="studio-brand-badge">
                        <BookOpen size={18} />
                    </div>
                    <div>
                        <h2>{notebook?.title || "Study Workspace"}</h2>
                        <span>Không gian nghiên cứu, tóm tắt và hỏi đáp tài liệu thông minh</span>
                    </div>
                </div>

                <div className="banner-action-cluster">
                    <button
                        type="button"
                        className="btn-header-secondary"
                        onClick={() => setIsNoteModalOpen(true)}
                    >
                        <Plus size={14} />
                        <span>Tạo ghi chú</span>
                    </button>
                    <button type="button" className="btn-header-secondary" onClick={handleShare}>
                        <Share2 size={14} />
                        <span>Chia sẻ</span>
                    </button>
                </div>
            </div>

            {/* Bố cục 3 Cột có Resizer co giãn linh hoạt */}
            <div className="notebook-studio-grid">
                {/* 1. CỘT TRÁI: STUDIO TOOLS */}
                <aside
                    className="studio-column left-tools-panel"
                    style={{ width: `${leftWidth}px`, flexShrink: 0 }}
                >
                    <div className="chat-sessions-block">
                        <div className="chat-sessions-head">
                            <h3>Chats</h3>
                            <button
                                type="button"
                                className="btn-chat-new"
                                onClick={createSession}
                                disabled={sessionBusy || !workspaceId}
                            >
                                <Plus size={12} /> New chat
                            </button>
                        </div>
                        <div className="chat-session-list">
                            {sessions.length === 0 ? (
                                <p className="empty-subtext">No chat in this project yet.</p>
                            ) : (
                                sessions.map((session) => (
                                    <div
                                        key={session.id}
                                        className={`chat-session-item ${
                                            session.id === notebook?.sessionId ? "active" : ""
                                        }`}
                                        onClick={() => openSession(session)}
                                    >
                                        <div className="chat-session-copy">
                                            <strong>{session.title || "New chat"}</strong>
                                            <small>{session.sourceCount} sources</small>
                                        </div>
                                        <div className="chat-session-actions">
                                            <button
                                                type="button"
                                                title="Rename chat"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    renameSession(session);
                                                }}
                                            >
                                                <Pencil size={11} />
                                            </button>
                                            <button
                                                type="button"
                                                title="Delete chat"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    deleteSession(session);
                                                }}
                                            >
                                                <Trash2 size={11} />
                                            </button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    <div className="column-panel-header">
                        <h3>Studio</h3>
                        <span className="panel-badge-count">
                            {tools.length} công cụ
                            {runningTool && <Loader2 size={11} className="ws-spinner" />}
                        </span>
                    </div>

                    <div className="tools-buttons-grid">
                        {tools.map((tool) => {
                            const Icon =
                                TOOL_ICONS[tool.icon] || TOOL_ICONS[tool.id] || Sparkles;
                            return (
                                <button
                                    key={tool.id}
                                    type="button"
                                    className={`studio-tool-tile ${tool.color}`}
                                    onClick={() => handleRunTool(tool)}
                                    disabled={runningTool}
                                >
                                    <Icon size={17} className="tile-icon" />
                                    <span className="tile-label">{tool.label}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="study-progress-card">
                        <div className="study-progress-head">
                            <span>Tiến độ học</span>
                            <button
                                type="button"
                                onClick={reloadProgress}
                                title="Tải lại tiến độ"
                                aria-label="Tải lại tiến độ"
                            >
                                <RotateCcw size={11} />
                            </button>
                        </div>
                        <div className="study-progress-stats">
                            <div>
                                <strong>
                                    {progress ? `${progress.learnedCards}/${progress.totalCards}` : "—"}
                                </strong>
                                <small>thẻ đã học</small>
                            </div>
                            <div>
                                <strong>{progress?.dueCards ?? "—"}</strong>
                                <small>cần ôn</small>
                            </div>
                            <div>
                                <strong>
                                    {progress && progress.quizAttempts > 0
                                        ? `${progress.quizAverage}%`
                                        : "—"}
                                </strong>
                                <small>điểm quiz</small>
                            </div>
                        </div>
                        {progress?.weakAreas?.length > 0 && (
                            <div className="study-weak-list">
                                {progress.weakAreas.slice(0, 2).map((area) => (
                                    <div className="study-weak-row" key={area.documentId || area.fileName}>
                                        <span title={area.fileName}>{area.fileName}</span>
                                        <small>
                                            {area.total > 0
                                                ? `${area.accuracy}% đúng`
                                                : `${area.flashcardLapses} lần quên`}
                                        </small>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="study-progress-actions">
                            <button
                                type="button"
                                className="btn-study-mini"
                                onClick={() => setStudyModal("flashcards")}
                            >
                                <Layers size={12} /> Ôn thẻ
                            </button>
                            <button
                                type="button"
                                className="btn-study-mini"
                                onClick={() => setStudyModal("quiz")}
                            >
                                <ListChecks size={12} /> Kiểm tra
                            </button>
                        </div>
                    </div>

                    <div className="saved-notes-subcontainer">
                        <div className="subcontainer-header">
                            <h4>Ghi chú đã lưu ({notes.length})</h4>
                            <button
                                type="button"
                                className="btn-quick-add-note"
                                onClick={() => setIsNoteModalOpen(true)}
                            >
                                <Plus size={12} /> Thêm
                            </button>
                        </div>

                        <div className="notes-list-scroll">
                            {notes.length === 0 ? (
                                <p className="empty-subtext">Chưa có ghi chú nào.</p>
                            ) : (
                                notes.map((note) => (
                                    <div key={note.id} className="note-item-tile">
                                        <div className="note-tile-content">
                                            <FileCheck size={14} className="note-glyph" />
                                            <div>
                                                <strong>{note.title}</strong>
                                                <small>{note.date}</small>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            className="btn-note-context"
                                            title="Xoá ghi chú"
                                            onClick={() => handleDeleteNote(note)}
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </aside>

                {/* Thanh kéo Resizer bên trái */}
                <div
                    className="studio-resizer"
                    onMouseDown={handleMouseDown("left")}
                    title="Kéo để thay đổi độ rộng"
                />

                {/* 2. CỘT GIỮA: CHAT ARENA */}
                <main className="studio-column center-chat-panel">
                    <div
                        className="chat-stage-scroll"
                        ref={scrollRef}
                        onScroll={handleChatScroll}
                    >
                        <div className="chat-stage-inner">
                            <header className="chat-thread-head">
                                <div className="chat-thread-title">
                                    <span className="chat-thread-avatar" aria-hidden="true">
                                        <BookOpen size={15} />
                                    </span>
                                    <div>
                                        <h2>{notebook?.title || "Study Workspace"}</h2>
                                        <p>
                                            <span className="session-live-dot" aria-hidden="true" />
                                            {activeSourceCount} nguồn đang áp dụng · AI Tutor
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="btn-session-refresh"
                                    title="Tải lại notebook"
                                    aria-label="Tải lại notebook"
                                    onClick={handleReload}
                                >
                                    <RotateCcw size={14} />
                                </button>
                            </header>

                            <div className="chat-thread-stream" role="log" aria-live="polite">
                                {loading && messages.length === 0 && (
                                    <article className="chat-turn ai is-running">
                                        <div className="turn-avatar" aria-hidden="true">
                                            <Bot size={15} />
                                        </div>
                                        <div className="turn-body">
                                            <div className="turn-head">
                                                <strong>AI Tutor</strong>
                                                <span className="turn-pending-label">
                                                    đang mở notebook…
                                                </span>
                                            </div>
                                            <div
                                                className="typing-bubble"
                                                aria-label="Đang mở notebook"
                                            >
                                                <span />
                                                <span />
                                                <span />
                                            </div>
                                        </div>
                                    </article>
                                )}

                                {!loading && messages.length === 0 && (
                                    <section className="chat-welcome">
                                        <div className="chat-welcome-emblem">
                                            <BookOpen size={26} />
                                        </div>
                                        <h2>Xin chào! Mình có thể giúp gì cho bạn?</h2>
                                        <p>
                                            Hỏi trực tiếp hoặc chọn một gợi ý bên dưới — thêm
                                            nguồn ở cột bên phải để câu trả lời bám tài liệu
                                            của bạn.
                                        </p>
                                        <div className="chat-welcome-grid">
                                            {(suggestions.length > 0
                                                ? suggestions.slice(0, 4)
                                                : SUGGESTED_PROMPTS
                                            ).map((prompt, cardIndex) => {
                                                const Icon =
                                                    SUGGESTION_ICONS[
                                                        cardIndex % SUGGESTION_ICONS.length
                                                    ];
                                                return (
                                                    <button
                                                        key={prompt}
                                                        type="button"
                                                        className="chat-welcome-card"
                                                        onClick={() => handleSuggestion(prompt)}
                                                    >
                                                        <span className="chat-welcome-card-icon">
                                                            <Icon size={16} />
                                                        </span>
                                                        <span>{prompt}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </section>
                                )}

                                {messages.map((msg, index) => {
                                    const isAi = msg.sender === "ai";
                                    const isLast = index === messages.length - 1;
                                    if (!isAi) {
                                        return (
                                            <article className="chat-turn user" key={msg.id}>
                                                <div className="turn-body">
                                                    <time className="turn-time">
                                                        {msg.timestamp}
                                                    </time>
                                                    <div className="user-bubble">
                                                        {msg.text}
                                                    </div>
                                                </div>
                                            </article>
                                        );
                                    }

                                    const traceMeta = traceByMessage[msg.id];
                                    const citations = msg.citations || [];
                                    const derivedLogs = traceMeta?.logs || [
                                        {
                                            tag: "Agent",
                                            text:
                                                citations.length > 0
                                                    ? `Đã truy xuất ${citations.length} đoạn nguồn phù hợp.`
                                                    : "Đã trả lời câu hỏi.",
                                        },
                                        ...citations.slice(0, 4).map((citation, i) => ({
                                            tag: "Source",
                                            text: `[${i + 1}] ${citation.file_name || "Tài liệu"}${citation.page != null ? ` · trang ${citation.page}` : ""}`,
                                        })),
                                        {
                                            tag: "LLM",
                                            text: "Đã trả lời từ ngữ cảnh đã chọn.",
                                        },
                                    ];

                                    return (
                                        <article className="chat-turn ai" key={msg.id}>
                                            <div className="turn-avatar" aria-hidden="true">
                                                <Bot size={15} />
                                            </div>
                                            <div className="turn-body">
                                                <div className="turn-head">
                                                    <strong>AI Tutor</strong>
                                                    <time className="turn-time">
                                                        {msg.timestamp}
                                                    </time>
                                                </div>

                                                <AgentRun
                                                    variant="compact"
                                                    status="done"
                                                    steps={
                                                        traceMeta?.steps ||
                                                        derivedDoneSteps()
                                                    }
                                                    chunks={
                                                        traceMeta
                                                            ? traceMeta.chunks
                                                            : citations.length
                                                    }
                                                    durationMs={
                                                        traceMeta?.durationMs ?? null
                                                    }
                                                    logs={derivedLogs}
                                                />

                                                {thinkingOf(msg) ? (
                                                    <ThinkingCard
                                                        text={String(thinkingOf(msg))}
                                                        status="success"
                                                        className="bubble-thinking-card"
                                                    />
                                                ) : null}

                                                <div
                                                    className="turn-answer md-preview"
                                                    onClick={(event) =>
                                                        handleAnswerClick(event, msg)
                                                    }
                                                    dangerouslySetInnerHTML={{
                                                        __html: renderAnswerHtml(
                                                            String(msg.text ?? ""),
                                                            citations,
                                                        ),
                                                    }}
                                                />

                                                {citations.length > 0 && (
                                                    <div className="message-debug-block">
                                                        <RetrievedChunksToggle
                                                            count={citations.length}
                                                            expanded={Boolean(
                                                                expandedChunks[msg.id],
                                                            )}
                                                            onToggle={() =>
                                                                toggleChunks(msg.id)
                                                            }
                                                        />
                                                        {expandedChunks[msg.id] && (
                                                            <RetrievedChunks
                                                                citations={citations}
                                                                activeIndex={
                                                                    focusedCitation?.messageId ===
                                                                    msg.id
                                                                        ? focusedCitation.index
                                                                        : null
                                                                }
                                                                onSelect={(citationIndex) =>
                                                                    handleCitationClick(
                                                                        msg,
                                                                        citationIndex,
                                                                    )
                                                                }
                                                            />
                                                        )}
                                                    </div>
                                                )}

                                                <div className="turn-actions">
                                                    <button
                                                        type="button"
                                                        className={`turn-action-btn${copiedMsgId === msg.id ? " is-active" : ""}`}
                                                        onClick={() =>
                                                            handleCopyText(msg.id, msg.text)
                                                        }
                                                        aria-label="Sao chép câu trả lời"
                                                        title="Sao chép"
                                                    >
                                                        {copiedMsgId === msg.id ? (
                                                            <Check size={15} />
                                                        ) : (
                                                            <Copy size={15} />
                                                        )}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="turn-action-btn"
                                                        onClick={() =>
                                                            handleRegenerate(msg)
                                                        }
                                                        disabled={sending}
                                                        aria-label="Tạo lại câu trả lời"
                                                        title="Tạo lại"
                                                    >
                                                        <RotateCcw size={15} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={`turn-action-btn${msg.feedback === "up" ? " is-active up" : ""}`}
                                                        onClick={() =>
                                                            handleFeedback(msg, "up")
                                                        }
                                                        aria-pressed={msg.feedback === "up"}
                                                        aria-label="Đánh giá hữu ích"
                                                        title="Hữu ích"
                                                    >
                                                        <ThumbsUp size={15} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={`turn-action-btn${msg.feedback === "down" ? " is-active down" : ""}`}
                                                        onClick={() =>
                                                            handleFeedback(msg, "down")
                                                        }
                                                        aria-pressed={msg.feedback === "down"}
                                                        aria-label="Đánh giá chưa tốt"
                                                        title="Chưa tốt"
                                                    >
                                                        <ThumbsDown size={15} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="turn-action-btn"
                                                        onClick={() => handleSaveNote(msg)}
                                                        aria-label="Lưu thành ghi chú"
                                                        title="Lưu thành ghi chú"
                                                    >
                                                        <Save size={15} />
                                                    </button>
                                                </div>

                                                {isLast && suggestions.length > 0 && (
                                                    <div
                                                        className="turn-followups"
                                                        aria-label="Gợi ý câu hỏi tiếp theo"
                                                    >
                                                        <span className="turn-followups-label">
                                                            <Sparkles size={12} />
                                                            Hỏi tiếp
                                                        </span>
                                                        <div className="turn-followups-list">
                                                            {suggestions
                                                                .slice(0, 3)
                                                                .map((prompt) => (
                                                                    <button
                                                                        key={prompt}
                                                                        type="button"
                                                                        className="turn-followup-chip"
                                                                        onClick={() =>
                                                                            handleSuggestion(
                                                                                prompt,
                                                                            )
                                                                        }
                                                                    >
                                                                        {prompt}
                                                                    </button>
                                                                ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </article>
                                    );
                                })}

                                {sending && (
                                    <article className="chat-turn ai is-running">
                                        <div className="turn-avatar" aria-hidden="true">
                                            <Bot size={15} />
                                        </div>
                                        <div className="turn-body">
                                            <div className="turn-head">
                                                <strong>AI Tutor</strong>
                                                <span className="turn-pending-label">
                                                    đang soạn…
                                                </span>
                                            </div>
                                            <AgentRun
                                                variant="live"
                                                status="running"
                                                steps={buildLiveSteps(trace)}
                                                activeStage={trace?.activeStage ?? 0}
                                                logs={trace?.logs || []}
                                            />
                                            <div
                                                className="typing-bubble"
                                                aria-label="AI Tutor đang trả lời"
                                            >
                                                <span />
                                                <span />
                                                <span />
                                            </div>
                                        </div>
                                    </article>
                                )}

                                {chatError && !sending && (
                                    <div className="chat-error-card" role="alert">
                                        <span className="chat-error-icon" aria-hidden="true">
                                            <AlertCircle size={17} />
                                        </span>
                                        <div className="chat-error-copy">
                                            <strong>Chưa gửi được câu hỏi</strong>
                                            <p>{chatError.message}</p>
                                        </div>
                                        <button
                                            type="button"
                                            className="chat-error-retry"
                                            onClick={() =>
                                                runPrompt(
                                                    chatError.retryText,
                                                    chatError.retryDocIds || [],
                                                )
                                            }
                                        >
                                            <RotateCcw size={13} />
                                            <span>Thử lại</span>
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {!pinnedToBottom && (
                        <button
                            type="button"
                            className="chat-scroll-bottom"
                            onClick={() => scrollToBottom("smooth")}
                            aria-label="Xuống cuối cuộc trò chuyện"
                            title="Xuống cuối"
                        >
                            <ArrowDown size={15} />
                        </button>
                    )}

                    <div className="chat-bottom-dock">
                        {(skillPickerOpen || docPickerOpen || toolPickerOpen) && (
                            <div className="skill-picker-anchor">
                                {skillPickerOpen && (
                                    <SkillPicker
                                        skills={skills}
                                        initialQuery={skillFilterSeed}
                                        activeSkillId={activeSkillId}
                                        onPick={chooseSkill}
                                        onClose={closeSkillPicker}
                                    />
                                )}
                                {docPickerOpen && (
                                    <ComposerPicker
                                        items={docPickerItems}
                                        initialQuery={docFilterSeed}
                                        placeholder="Tìm tài liệu để hỏi riêng câu này…"
                                        hint="TYPE TO FILTER · ↑↓ NAVIGATE · ENTER CHỌN · ESC CLOSE"
                                        emptyText="Không có tài liệu phù hợp"
                                        ariaLabel="Chọn tài liệu cho câu hỏi"
                                        onPick={chooseDocument}
                                        onClose={closeComposerPickers}
                                    />
                                )}
                                {toolPickerOpen && (
                                    <ComposerPicker
                                        items={toolPickerItems}
                                        initialQuery={toolFilterSeed}
                                        placeholder="Tìm công cụ Studio…"
                                        hint="TYPE TO FILTER · ↑↓ NAVIGATE · ENTER CHẠY · ESC CLOSE"
                                        emptyText="Không có công cụ phù hợp"
                                        ariaLabel="Chọn công cụ Studio"
                                        onPick={chooseTool}
                                        onClose={closeComposerPickers}
                                    />
                                )}
                            </div>
                        )}
                        <form className="chat-prompt-card" onSubmit={handleSendMessage}>
                            {(mentionedDocs.length > 0 || attachedTool) && (
                                <div
                                    className="composer-mentions-row"
                                    aria-label="Tài liệu và công cụ đã gắn cho câu này"
                                >
                                    {mentionedDocs.map((doc) => (
                                        <span
                                            className="composer-mention-chip is-doc"
                                            key={doc.documentId}
                                            title={doc.name}
                                        >
                                            <span className="composer-mention-icon">
                                                <DocumentTypeIcon
                                                    ext={doc.ext || ""}
                                                    size={14}
                                                />
                                            </span>
                                            <span>{doc.name}</span>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    removeMention(doc.documentId)
                                                }
                                                aria-label={`Bỏ ${doc.name}`}
                                                title="Bỏ tài liệu"
                                            >
                                                <X size={11} />
                                            </button>
                                        </span>
                                    ))}
                                    {attachedTool && (
                                        <span
                                            className={`composer-mention-chip is-tool tone-${attachedTool.color || "blue"}`}
                                            title={attachedTool.label || attachedTool.id}
                                        >
                                            <span className="composer-mention-icon">
                                                {toolIconOf(attachedTool, 13)}
                                            </span>
                                            <span>{attachedTool.label || attachedTool.id}</span>
                                            <button
                                                type="button"
                                                onClick={() => setAttachedTool(null)}
                                                aria-label={`Bỏ công cụ ${attachedTool.label || attachedTool.id}`}
                                                title="Bỏ công cụ"
                                            >
                                                <X size={11} />
                                            </button>
                                        </span>
                                    )}
                                </div>
                            )}
                            <textarea
                                ref={composerRef}
                                value={inputText}
                                onChange={handleComposerChange}
                                rows={1}
                                onFocus={() => {
                                    if (skillPickerOpen) {
                                        setSkillPickerOpen(false);
                                        skillInsertPositionRef.current = null;
                                    }
                                }}
                                onKeyDown={(e) => {
                                    if (e.nativeEvent?.isComposing) return;
                                    if (e.key === "Enter" && !e.shiftKey) {
                                        e.preventDefault();
                                        handleSendMessage();
                                        return;
                                    }
                                    const target = e.target;
                                    const caretStart =
                                        target.selectionStart === 0 && target.selectionEnd === 0;
                                    const caretEnd =
                                        target.selectionStart === target.value.length &&
                                        target.selectionEnd === target.value.length;
                                    const noModifier =
                                        !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
                                    if (
                                        e.key === "ArrowUp" &&
                                        noModifier &&
                                        (inputText.length === 0 ||
                                            caretStart ||
                                            historyIndex !== null) &&
                                        movePromptHistory("up")
                                    ) {
                                        e.preventDefault();
                                    } else if (
                                        e.key === "ArrowDown" &&
                                        noModifier &&
                                        historyIndex !== null &&
                                        caretEnd &&
                                        movePromptHistory("down")
                                    ) {
                                        e.preventDefault();
                                    }
                                }}
                                placeholder="Hỏi AI Tutor… Gõ @ để chọn tài liệu, $ để chọn công cụ Studio"
                            />
                            <div className="prompt-controls-bar">
                                <div className="prompt-controls-left">
                                    <span
                                        className="active-sources-hint"
                                        title={
                                            activeSourceCount > 0
                                                ? `${activeSourceCount} nguồn đang bật`
                                                : "Chưa bật nguồn nào — chat bằng kiến thức chung"
                                        }
                                    >
                                        <i className="source-status-dot" aria-hidden="true" />
                                        {activeSourceCount > 0
                                            ? `${activeSourceCount} nguồn`
                                            : "Không nguồn"}
                                    </span>
                                    <CustomSelector
                                        className="composer-model-selector"
                                        options={modelSelectorOptions}
                                        value={selectedModelValue}
                                        onChange={setSelectedModelValue}
                                        portal
                                        searchable
                                        searchPlaceholder="Tìm model..."
                                        renderPrefix={() => (
                                            <Cpu size={12} className="composer-model-icon" />
                                        )}
                                    />
                                    <button
                                        type="button"
                                        className={`btn-tutor-toggle${tutorMode ? " is-active" : ""}`}
                                        aria-pressed={tutorMode}
                                        aria-label="Chế độ gia sư"
                                        onClick={() => setTutorMode((prev) => !prev)}
                                        title="Chế độ gia sư: hỏi gợi mở từng bước"
                                    >
                                        <Sparkles size={13} />
                                    </button>
                                </div>
                                <div className="prompt-send-cluster">
                                    {sending ? (
                                        <button
                                            type="button"
                                            className="btn-submit-message is-stop"
                                            onClick={handleStop}
                                            aria-label="Dừng trả lời"
                                            title="Dừng trả lời"
                                        >
                                            <Square size={13} fill="currentColor" />
                                        </button>
                                    ) : (
                                        <button
                                            type="submit"
                                            className="btn-submit-message"
                                            disabled={!inputText.trim() && !attachedTool}
                                            aria-label={
                                                attachedTool
                                                    ? `Chạy công cụ ${attachedTool.label || attachedTool.id}`
                                                    : "Gửi câu hỏi"
                                            }
                                            title={
                                                attachedTool
                                                    ? `Chạy ${attachedTool.label || attachedTool.id}`
                                                    : "Gửi (Enter)"
                                            }
                                        >
                                            <Send size={15} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </form>
                        <small className="ai-notice-line">
                            AI Tutor có thể mắc sai sót, bạn hãy xác minh lại các thông tin quan
                            trọng.
                        </small>
                    </div>
                </main>

                {/* Thanh kéo Resizer bên phải */}
                <div
                    className="studio-resizer"
                    onMouseDown={handleMouseDown("right")}
                    title="Kéo để thay đổi độ rộng"
                />

                {/* 3. CỘT PHẢI: NGUỒN TÀI LIỆU */}
                <aside
                    className="studio-column right-sources-panel"
                    style={{ width: `${rightWidth}px`, flexShrink: 0 }}
                >
                    <div className="column-panel-header">
                        <h3>Nguồn</h3>
                        <span className="panel-badge-count">{sources.length} tệp</span>
                    </div>

                    <button
                        type="button"
                        className="btn-add-source-trigger"
                        onClick={() => fileUploadRef.current?.click()}
                    >
                        <Plus size={15} />
                        <span>Thêm nguồn</span>
                    </button>
                    <input
                        ref={fileUploadRef}
                        type="file"
                        accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.markdown,.rst,.log,.json,.csv,.png,.jpg,.jpeg,.webp,.bmp,.tiff,.mp3,.wav,.m4a,.ogg,.flac,.webm"
                        hidden
                        onChange={handleFileUpload}
                    />

                    {attachableDocuments.length > 0 && (
                        <div className="source-selector-wrapper">
                            <CustomSelector
                                options={attachableDocuments.map((document) => ({
                                    value: document.id,
                                    label: document.title || document.filename,
                                }))}
                                value=""
                                onChange={addExistingSource}
                                placeholder="Add a source from this project"
                                portal
                            />
                        </div>
                    )}

                    {sourceOptions.length > 0 && (
                        <div className="source-selector-wrapper">
                            <CustomSelector
                                options={sourceOptions}
                                value={""}
                                onChange={(value) => {
                                    const source = sources.find(
                                        (item) => item.attachmentId === value,
                                    );
                                    if (source) handleToggleSource(source);
                                }}
                                placeholder="Chọn nguồn để bật/tắt"
                            />
                        </div>
                    )}

                    <div className="web-source-discovery-card">
                        <span>Tìm nguồn mới trên web</span>
                        <div className="web-input-wrapper">
                            <Globe size={13} />
                            <input
                                type="text"
                                placeholder="Nhập liên kết hoặc từ khóa..."
                                value={webKeyword}
                                onChange={(event) => setWebKeyword(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key !== "Enter" || !webKeyword.trim()) return;
                                    event.preventDefault();
                                    const url = webKeyword.trim();
                                    window.open(
                                        /^https?:\/\//i.test(url)
                                            ? url
                                            : `https://www.google.com/search?q=${encodeURIComponent(url)}`,
                                        "_blank",
                                    );
                                    showToast("Opened the search in a new tab.", "info");
                                }}
                            />
                        </div>
                    </div>

                    <form className="url-import-card" onSubmit={handleImportUrl}>
                        <span>Nhập từ URL / YouTube</span>
                        <div className="url-import-row">
                            <input
                                type="url"
                                placeholder="https://... hoặc link YouTube"
                                value={importUrl}
                                onChange={(event) => setImportUrl(event.target.value)}
                                disabled={importingUrl}
                            />
                            <button
                                type="submit"
                                disabled={!importUrl.trim() || importingUrl || !notebook?.sessionId}
                            >
                                {importingUrl ? (
                                    <Loader2 size={13} className="ws-spinner" />
                                ) : (
                                    <Plus size={13} />
                                )}
                                <span>Nhập</span>
                            </button>
                        </div>
                        <small>
                            Web lấy nội dung chính, YouTube lấy phụ đề; ảnh/PDF scan được OCR, file
                            ghi âm được chuyển thành văn bản.
                        </small>
                    </form>

                    {focusedCitation && (
                        <div className="citation-inspector" role="region" aria-label="Trích dẫn đang xem">
                            <div className="citation-inspector-head">
                                <span className="citation-inspector-eyebrow">
                                    <Quote size={11} />
                                    Trích dẫn [{focusedCitation.index + 1}]
                                </span>
                                <button
                                    type="button"
                                    className="btn-close-inspector"
                                    onClick={() => setFocusedCitation(null)}
                                    aria-label="Đóng trích dẫn"
                                >
                                    <X size={12} />
                                </button>
                            </div>
                            <strong className="citation-inspector-file">
                                {focusedCitation.citation.file_name || "Tài liệu"}
                            </strong>
                            <div className="citation-inspector-meta">
                                {focusedCitation.citation.page != null && (
                                    <span className="citation-page-pill">
                                        Trang {focusedCitation.citation.page}
                                    </span>
                                )}
                                {typeof focusedCitation.citation.score === "number" && (
                                    <span className="citation-score-pill">
                                        điểm {focusedCitation.citation.score.toFixed(3)}
                                    </span>
                                )}
                            </div>
                            <blockquote className="citation-inspector-snippet">
                                {focusedCitation.citation.snippet ||
                                    "(đoạn trích không có nội dung)"}
                            </blockquote>
                            <p className="citation-inspector-hint">
                                Đoạn này là nguồn cho câu trả lời [{focusedCitation.index + 1}].
                                Nguồn tương ứng được đánh dấu bên dưới.
                            </p>
                        </div>
                    )}

                    <div className="sources-list-block">
                        <div className="sources-selection-toolbar">
                            <button
                                type="button"
                                className="btn-toggle-all-sources"
                                onClick={handleToggleAll}
                                disabled={sources.length === 0}
                            >
                                {isAllSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                                <span>Chọn tất cả ({activeSourceCount})</span>
                            </button>
                        </div>

                        <div className="sources-scroll-track">
                            {sources.length === 0 ? (
                                <p className="empty-subtext">Chưa có nguồn tài liệu nào.</p>
                            ) : (
                                sources.map((item) => {
                                    const cited =
                                        focusedCitation &&
                                        (focusedCitation.citation.document_id ===
                                            item.documentId ||
                                            focusedCitation.citation.file_name === item.name);
                                    return (
                                        <div
                                            key={item.attachmentId}
                                            ref={(node) => {
                                                if (node) {
                                                    sourceRefs.current.set(
                                                        item.attachmentId,
                                                        node,
                                                    );
                                                } else {
                                                    sourceRefs.current.delete(item.attachmentId);
                                                }
                                            }}
                                            className={`source-card-item ${item.checked ? "selected" : ""}${cited ? " is-cited" : ""}`}
                                            onClick={() => handleToggleSource(item)}
                                        >
                                        <div className="source-icon-wrap">
                                            {getFileIcon(item.type)}
                                        </div>
                                        <div className="source-info-col">
                                            <strong title={item.name}>{item.name}</strong>
                                            <small>{item.size}</small>
                                        </div>
                                        <div className="source-checkbox-col">
                                            {busySourceId === item.attachmentId ? (
                                                <Loader2 size={15} className="ws-spinner" />
                                            ) : item.checked ? (
                                                <CheckSquare
                                                    size={15}
                                                    className="checkbox-glyph checked"
                                                />
                                            ) : (
                                                <Square size={15} className="checkbox-glyph" />
                                            )}
                                        </div>
                                        <button
                                            type="button"
                                            className="btn-note-context"
                                            title="Xoá nguồn"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                handleRemoveSource(item);
                                            }}
                                        >
                                            <MoreVertical size={13} />
                                        </button>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </aside>
            </div>

            <FlashcardReviewModal
                open={studyModal === "flashcards"}
                workspaceId={workspaceId || notebook?.workspaceId}
                sessionId={notebook?.sessionId}
                onClose={() => setStudyModal(null)}
                onChanged={reloadProgress}
            />
            <QuizModal
                open={studyModal === "quiz"}
                workspaceId={workspaceId || notebook?.workspaceId}
                sessionId={notebook?.sessionId}
                onClose={() => setStudyModal(null)}
                onChanged={reloadProgress}
            />
            <CompareTableModal
                open={Boolean(compareData)}
                data={compareData}
                onClose={() => setCompareData(null)}
            />

            {/* MODAL TẠO GHI CHÚ */}
            {isNoteModalOpen && (
                <div className="modal-backdrop-overlay" onClick={() => setIsNoteModalOpen(false)}>
                    <div className="modal-note-container" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-note-header">
                            <div className="modal-note-title-cluster">
                                <FileCheck size={18} color="var(--success)" />
                                <h3>Tạo ghi chú mới</h3>
                            </div>
                            <button
                                type="button"
                                className="btn-modal-close"
                                onClick={() => setIsNoteModalOpen(false)}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="modal-note-body">
                            <div className="modal-form-group">
                                <label>
                                    Tiêu đề ghi chú <span className="req-star">*</span>
                                </label>
                                <input
                                    type="text"
                                    className="modal-input-control"
                                    placeholder="e.g. Định nghĩa cấu trúc giải thuật..."
                                    value={noteTitle}
                                    onChange={(e) => setNoteTitle(e.target.value)}
                                    autoFocus
                                />
                            </div>

                            <div className="modal-form-group">
                                <label>Nội dung ghi chú</label>
                                <textarea
                                    className="modal-textarea-control"
                                    placeholder="Ghi lại các ý chính, câu hỏi cần nhớ hoặc phân tích từ tài liệu..."
                                    rows={6}
                                    value={noteContent}
                                    onChange={(e) => setNoteContent(e.target.value)}
                                />
                            </div>
                        </div>

                        <div className="modal-note-footer">
                            <button
                                type="button"
                                className="btn-modal-secondary"
                                onClick={() => setIsNoteModalOpen(false)}
                            >
                                Hủy bỏ
                            </button>
                            <button
                                type="button"
                                className="btn-modal-primary"
                                onClick={handleAddNote}
                                disabled={savingNote || !noteTitle.trim()}
                            >
                                {savingNote ? (
                                    <Loader2 size={14} className="ws-spinner" />
                                ) : (
                                    <Plus size={14} />
                                )}
                                <span>Lưu ghi chú</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Conversation;
