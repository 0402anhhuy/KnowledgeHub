import { useCallback, useEffect, useRef, useState } from "react";
import {
    Plus,
    Presentation,
    Send,
    Bot,
    User,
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
} from "lucide-react";
import { documentApi, providerApi, studyApi } from "@/api";
import DocumentTypeIcon from "@/components/document-icon/DocumentTypeIcon.jsx";
import ThinkingCard from "@/components/chat/ThinkingCard.jsx";
import CustomSelector from "@/components/selector/CustomSelector.jsx";
import { useToast } from "@/context/ToastContext.jsx";
import { useAsyncData } from "@/hooks/useAsyncData.js";
import "@/features/chatbox/conversations/Conversation.css";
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
};

const thinkingOf = (message) =>
    message?.thinking ?? message?.reasoning ?? message?.reasoningContent ?? "";

const SUGGESTED_PROMPTS = [
    "Tóm tắt những ý chính trong tài liệu",
    "Tạo 10 câu hỏi ôn tập từ nguồn đã chọn",
    "Giải thích khái niệm khó nhất trong tài liệu",
];

const Conversation = ({
    workspaceId = null,
    onLaunchTool,
    initialDocument = null,
    initialPrompt = "",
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

    // Kéo giãn độ rộng cột
    const [leftWidth, setLeftWidth] = useState(280);
    const [rightWidth, setRightWidth] = useState(290);
    const isDraggingRef = useRef(null);

    const messagesEndRef = useRef(null);
    const fileUploadRef = useRef(null);
    const composerRef = useRef(null);

    const sources = notebook?.sources || [];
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

    const { loading, reload: loadNotebook } = useAsyncData(
        () => studyApi.getWorkspace({ ownerId: sessionUser?.id, workspaceId }),
        [sessionUser?.id, workspaceId],
        {
            enabled: Boolean(sessionUser?.id || workspaceId),
            onSuccess: applyNotebook,
            onError: (err) => {
                setNotebook(null);
                showToast(err.message || "Unable to open the notebook.", "error");
            },
        },
    );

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
    const tools = (toolCatalog?.length ? toolCatalog : notebook?.tools) || [];

    // Model AI chọn được trong khung chat: lấy từ các provider đang cấu hình;
    // nếu chưa có provider nào thì fallback về catalog chat models để picker vẫn hiện.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const list = await providerApi.availableModels();
                let items = Array.isArray(list) ? list : [];
                if (items.length === 0) {
                    const catalog = await providerApi.catalog();
                    const providers = Array.isArray(catalog?.providers) ? catalog.providers : [];
                    items = providers.flatMap((entry) =>
                        (entry.models || [])
                            .filter((model) => model.kind === "CHAT")
                            .map((model) => ({
                                provider: entry.type,
                                providerLabel: entry.label,
                                model: model.id,
                                label: model.label,
                                defaultModel: model.defaultModel,
                            })),
                    );
                }
                if (cancelled) return;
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
                    prev && prev !== "auto" ? prev : preferred ? preferred.value : "auto",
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

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages.length, sending]);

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
            showToast(`Added ${file.name} as a source.`, "success");
        } catch (err) {
            showToast(err.message || "Unable to add the file as a source.", "error");
        }
    };

    const handleSendMessage = async (event) => {
        event?.preventDefault();
        const text = inputText.trim();
        if (!text) return;
        if (!requireSession()) return;
        if (activeSourceCount === 0) {
            showToast("Add at least one source before asking the tutor.", "info");
            return;
        }

        try {
            setSending(true);
            const data = await studyApi.sendMessage(notebook.sessionId, text, {
                provider: selectedModel?.provider,
                model: selectedModel?.model,
            });
            applyNotebook(data);
            setInputText("");
        } catch (err) {
            showToast(err.message || "Unable to send the message.", "error");
        } finally {
            setSending(false);
        }
    };

    const handleRunTool = async (tool) => {
        if (onLaunchTool && ["tutor", "exam_prep", "grader", "courseware"].includes(tool.id)) {
            onLaunchTool(tool.id);
            return;
        }
        if (!requireSession()) return;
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
                    <div className="chat-messages-scroll-area">
                        <div className="notebook-overview-card">
                            <div className="notebook-book-emblem">
                                <BookOpen size={20} />
                            </div>
                            <div className="overview-headings">
                                <h3>{notebook?.title || "Study Workspace"}</h3>
                                <p className="overview-meta-line">
                                    <span className="session-live-dot" aria-hidden="true" />
                                    {activeSourceCount} nguồn đang áp dụng · Đã kết nối với
                                    trợ lý học tập
                                </p>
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
                        </div>

                        <div className="chat-dialogue-stream" role="log" aria-live="polite">
                            {loading && messages.length === 0 && (
                                <div className="chat-bubble-row ai is-typing">
                                    <div className="bubble-avatar-box">
                                        <Bot size={15} />
                                    </div>
                                    <div className="bubble-body-column">
                                        <div className="bubble-meta-info">
                                            <strong>AI Tutor</strong>
                                            <span>đang mở notebook…</span>
                                        </div>
                                        <div className="typing-bubble" aria-label="Đang mở notebook">
                                            <span />
                                            <span />
                                            <span />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {!loading && messages.length === 0 && (
                                <div className="chat-empty-state">
                                    <div className="chat-empty-emblem">
                                        <BookOpen size={24} />
                                    </div>
                                    <h3>Sẵn sàng học cùng bạn</h3>
                                    <p>
                                        Thêm nguồn tài liệu ở cột bên phải rồi đặt câu hỏi. AI Tutor
                                        sẽ trả lời dựa trên đúng tài liệu của bạn.
                                    </p>
                                    <div className="chat-empty-suggestions">
                                        {SUGGESTED_PROMPTS.map((prompt) => (
                                            <button
                                                key={prompt}
                                                type="button"
                                                className="chat-suggestion-chip"
                                                onClick={() => handleSuggestion(prompt)}
                                            >
                                                <Sparkles size={12} />
                                                {prompt}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {messages.map((msg, index) => {
                                const isAi = msg.sender === "ai";
                                const isContinuation =
                                    index > 0 && messages[index - 1].sender === msg.sender;
                                return (
                                    <div
                                        key={msg.id}
                                        className={`chat-bubble-row ${msg.sender}${isContinuation ? " is-continuation" : ""}`}
                                    >
                                        <div className="bubble-avatar-box">
                                            {isAi ? <Bot size={15} /> : <User size={15} />}
                                        </div>
                                        <div className="bubble-body-column">
                                            <div className="bubble-meta-info">
                                                {isContinuation ? (
                                                    <span className="bubble-meta-time">
                                                        {msg.timestamp}
                                                    </span>
                                                ) : (
                                                    <>
                                                        <strong>{isAi ? "AI Tutor" : "Bạn"}</strong>
                                                        <span>{msg.timestamp}</span>
                                                    </>
                                                )}
                                            </div>
                                            <div
                                                className={`bubble-text-box ${isAi ? "is-ai" : "is-user"}`}
                                            >
                                                {thinkingOf(msg) ? (
                                                    <ThinkingCard
                                                        text={String(thinkingOf(msg))}
                                                        status="success"
                                                        className="bubble-thinking-card"
                                                    />
                                                ) : null}
                                                <p>{msg.text}</p>
                                                {msg.citations?.length > 0 && (
                                                    <div className="message-citations">
                                                        <div className="citations-heading">
                                                            <FileText size={12} />
                                                            <strong>Nguồn tham khảo</strong>
                                                        </div>
                                                        {msg.citations.map((citation, index) => (
                                                            <div
                                                                className="message-citation"
                                                                key={`${citation.chunk_id || citation.document_id || "source"}-${index}`}
                                                            >
                                                                <span>
                                                                    {citation.file_name || "Tài liệu"}
                                                                    {citation.page != null
                                                                        ? ` · trang ${citation.page}`
                                                                        : ""}
                                                                </span>
                                                                {citation.snippet && (
                                                                    <small>{citation.snippet}</small>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            {isAi && (
                                                <div className="message-actions">
                                                    <button
                                                        type="button"
                                                        className={`btn-message-action${copiedMsgId === msg.id ? " is-copied" : ""}`}
                                                        onClick={() =>
                                                            handleCopyText(msg.id, msg.text)
                                                        }
                                                        aria-label="Sao chép nội dung"
                                                    >
                                                        {copiedMsgId === msg.id ? (
                                                            <Check size={13} />
                                                        ) : (
                                                            <Copy size={13} />
                                                        )}
                                                        <span>
                                                            {copiedMsgId === msg.id
                                                                ? "Đã sao chép"
                                                                : "Sao chép"}
                                                        </span>
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}

                            {sending && (
                                <div className="chat-bubble-row ai is-typing">
                                    <div className="bubble-avatar-box">
                                        <Bot size={15} />
                                    </div>
                                    <div className="bubble-body-column">
                                        <div className="bubble-meta-info">
                                            <strong>AI Tutor</strong>
                                            <span>đang soạn…</span>
                                        </div>
                                        <div
                                            className="typing-bubble"
                                            aria-label="AI Tutor đang trả lời"
                                        >
                                            <span />
                                            <span />
                                            <span />
                                        </div>
                                    </div>
                                </div>
                            )}
                            <div ref={messagesEndRef} />
                        </div>
                    </div>

                    <div className="chat-bottom-dock">
                        <form className="chat-prompt-card" onSubmit={handleSendMessage}>
                            <textarea
                                ref={composerRef}
                                value={inputText}
                                onChange={(e) => setInputText(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter" && !e.shiftKey) {
                                        e.preventDefault();
                                        handleSendMessage();
                                    }
                                }}
                                placeholder="Đặt câu hỏi hoặc yêu cầu tạo nội dung từ tài liệu..."
                                rows={2}
                            />
                            <div className="prompt-controls-bar">
                                <div className="prompt-controls-left">
                                    <span className="active-sources-hint">
                                        <i className="source-status-dot" aria-hidden="true" />
                                        {activeSourceCount > 0
                                            ? `${activeSourceCount} sources active`
                                            : "Add a source to start chatting"}
                                    </span>
                                    {modelChoices.length > 0 && (
                                        <CustomSelector
                                            className="composer-model-selector"
                                            options={modelSelectorOptions}
                                            value={selectedModelValue}
                                            onChange={setSelectedModelValue}
                                            portal
                                            renderPrefix={() => (
                                                <Cpu size={12} className="composer-model-icon" />
                                            )}
                                        />
                                    )}
                                </div>
                                <div className="prompt-send-cluster">
                                    <span className="composer-shortcut-hint">
                                        <kbd>Enter</kbd> để gửi
                                    </span>
                                    <button
                                        type="submit"
                                        className="btn-submit-message"
                                        disabled={
                                            !inputText.trim() ||
                                            sending ||
                                            activeSourceCount === 0
                                        }
                                        aria-label="Gửi câu hỏi"
                                    >
                                        {sending ? (
                                            <Loader2 size={15} className="ws-spinner" />
                                        ) : (
                                            <Send size={15} />
                                        )}
                                    </button>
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
                        accept=".pdf,.txt,.md,.markdown,.rst,.log,.json,.csv"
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
                                sources.map((item) => (
                                    <div
                                        key={item.attachmentId}
                                        className={`source-card-item ${item.checked ? "selected" : ""}`}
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
                                ))
                            )}
                        </div>
                    </div>
                </aside>
            </div>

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
