import { lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { documentApi, providerApi, studyApi } from "@/api";
import { academyProjectApi } from "@/api/academyProjects.js";
import { useToast } from "@/context/ToastContext.jsx";
import { useChatStream } from "@/context/ChatStreamContext.jsx";
import { useAsyncData } from "@/hooks/useAsyncData.js";
import { getSessionUser } from "@/lib/session";
import ChunkBoundary from "@/components/ui/ChunkBoundary.jsx";
import HomeHeader from "./components/HomeHeader.jsx";
import QuickAskCard from "./components/QuickAskCard.jsx";
import ContinueLearning from "./components/ContinueLearning.jsx";
import StudioGrid from "./components/StudioGrid.jsx";
import StudyProgressCard from "./components/StudyProgressCard.jsx";
import RecentSourcesCard from "./components/RecentSourcesCard.jsx";
import UrlImportCard from "./components/UrlImportCard.jsx";
import NewUserGuide from "./components/NewUserGuide.jsx";
import StudioPickerModal from "./components/StudioPickerModal.jsx";

// Modal học tập chỉ tải khi người dùng mở (tránh kéo StudyModals vào chunk HomePage).
const FlashcardReviewModal = lazy(() =>
    import("@/features/chatbox/conversations/StudyModals.jsx").then((mod) => ({
        default: mod.FlashcardReviewModal,
    })),
);
const QuizModal = lazy(() =>
    import("@/features/chatbox/conversations/StudyModals.jsx").then((mod) => ({
        default: mod.QuizModal,
    })),
);
import {
    MOCK_CHATS,
    MOCK_PROGRESS,
    MOCK_SOURCES,
    getHomePreviewMode,
    normalizeChat,
    normalizeProgress,
    normalizeSource,
} from "./homeData.js";
import "./HomePage.css";

const UPLOAD_ACCEPT =
    ".pdf,.docx,.xlsx,.pptx,.txt,.md,.markdown,.rst,.log,.json,.csv,.png,.jpg,.jpeg,.webp,.bmp,.tiff,.mp3,.wav,.m4a,.ogg,.flac,.webm";

const titleFromPrompt = (prompt) => {
    const clean = prompt.replace(/\s+/g, " ").trim();
    return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean || "New chat";
};

const parseModelValue = (value) => {
    if (!value || value === "auto") return {};
    const [provider, ...rest] = value.split("::");
    return { provider, model: rest.join("::") };
};

const byUpdatedDesc = (a, b) =>
    new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();

const byCreatedDesc = (a, b) =>
    new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();

/**
 * Homepage của RAG Chatbox: Hỏi nhanh, Tiếp tục học, Studio, Tiến độ học,
 * Nguồn mới thêm và Nhập từ URL. Mọi số liệu lấy từ API thật; thiếu số liệu
 * hiển thị "—", không dùng số giả.
 */
const HomePage = ({ workspace, onStartChat, onOpenSources }) => {
    const workspaceId = workspace?.id || null;
    const { showToast } = useToast();
    const { sendPrompt, patchSession } = useChatStream();
    const sessionUser = getSessionUser();
    const previewMode = useMemo(() => getHomePreviewMode(), []);
    const fileInputRef = useRef(null);

    const userName = (sessionUser?.name || "").trim() || "bạn";

    // ------------------------------------------------------------ data loads
    const chatsAsync = useAsyncData(
        () => {
            if (previewMode === "mock") return Promise.resolve(MOCK_CHATS);
            if (previewMode === "new") return Promise.resolve([]);
            if (previewMode === "error") {
                return Promise.reject(new Error("Không tải được danh sách chat."));
            }
            return studyApi
                .listSessions(workspaceId)
                .then((list) => (Array.isArray(list) ? list.map(normalizeChat) : []));
        },
        [workspaceId, previewMode],
        {
            enabled: Boolean(workspaceId),
            initialData: [],
            errorMessage: "Không tải được danh sách chat.",
        },
    );

    const sourcesAsync = useAsyncData(
        () => {
            if (previewMode === "mock") return Promise.resolve(MOCK_SOURCES);
            if (previewMode === "new") return Promise.resolve([]);
            if (previewMode === "error") {
                return Promise.reject(new Error("Không tải được nguồn tài liệu."));
            }
            return documentApi
                .getByWorkspace(workspaceId)
                .then((list) => (Array.isArray(list) ? list.map(normalizeSource) : []));
        },
        [workspaceId, previewMode],
        {
            enabled: Boolean(workspaceId),
            initialData: [],
            errorMessage: "Không tải được nguồn tài liệu.",
        },
    );

    const progressAsync = useAsyncData(
        () => {
            if (previewMode === "mock") return Promise.resolve(MOCK_PROGRESS);
            if (previewMode === "new") return Promise.resolve(null);
            if (previewMode === "error") {
                return Promise.reject(new Error("Không tải được tiến độ học."));
            }
            return studyApi
                .getProgress(workspaceId)
                .then((raw) => normalizeProgress(raw));
        },
        [workspaceId, previewMode],
        {
            enabled: Boolean(workspaceId),
            initialData: null,
            errorMessage: "Không tải được tiến độ học.",
        },
    );

    const { data: toolCatalog } = useAsyncData(
        () => studyApi.listTools(),
        [workspaceId],
        { enabled: Boolean(workspaceId) && previewMode !== "mock", initialData: [] },
    );

    const [models, setModels] = useState([]);
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const list = await providerApi.availableModels();
                if (cancelled) return;
                const options = (Array.isArray(list) ? list : []).map((item) => ({
                    value: `${item.provider}::${item.model}`,
                    provider: item.provider,
                    model: item.model,
                    label: item.providerLabel
                        ? `${item.label || item.model} · ${item.providerLabel}`
                        : item.label || item.model,
                }));
                setModels(options);
            } catch {
                // Không có danh sách model -> vẫn dùng được "Auto model".
                if (!cancelled) setModels([]);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    const chats = useMemo(
        () => [...(Array.isArray(chatsAsync.data) ? chatsAsync.data : [])].sort(byUpdatedDesc),
        [chatsAsync.data],
    );
    const sources = useMemo(
        () =>
            [...(Array.isArray(sourcesAsync.data) ? sourcesAsync.data : [])].sort(
                byCreatedDesc,
            ),
        [sourcesAsync.data],
    );
    const progress = useMemo(
        () => normalizeProgress(progressAsync.data),
        [progressAsync.data],
    );

    const isNewUser =
        previewMode !== "mock" &&
        !chatsAsync.loading &&
        !chatsAsync.error &&
        !sourcesAsync.loading &&
        !sourcesAsync.error &&
        chats.length === 0 &&
        sources.length === 0;

    const latestSessionId = chats[0]?.id || null;

    // --------------------------------------------------------------- actions
    const [creatingChat, setCreatingChat] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [importingUrl, setImportingUrl] = useState(false);
    const [studioTool, setStudioTool] = useState(null);
    const [studioBusy, setStudioBusy] = useState(false);
    const [studyModal, setStudyModal] = useState(null);

    const ensureSessionId = useCallback(async () => {
        if (latestSessionId) return latestSessionId;
        const created = await studyApi.createSession(workspaceId, "New chat");
        return created?.sessionId || created?.id || null;
    }, [latestSessionId, workspaceId]);

    const handleNewChat = async () => {
        if (!workspaceId || creatingChat) return;
        setCreatingChat(true);
        try {
            const created = await studyApi.createSession(workspaceId, "New chat");
            const sessionId = created?.sessionId || created?.id || null;
            if (!sessionId) throw new Error("Không tạo được chat mới.");
            onStartChat?.({ sessionId });
        } catch (err) {
            showToast(err.message || "Không tạo được chat mới.", "error");
        } finally {
            setCreatingChat(false);
        }
    };

    const handleAsk = async (prompt, modelValue) => {
        if (!workspaceId) return false;
        try {
            const title = titleFromPrompt(prompt);
            // Hỏi nhanh luôn mở một notebook mới, không cần nguồn tài liệu sẵn có.
            const notebook = await academyProjectApi.create({
                name: title,
                description: "Notebook mới từ Hỏi nhanh",
                iconKey: "book-open",
                color: "#3B82F6",
            });
            const nextWorkspaceId = notebook?.id;
            if (!nextWorkspaceId) throw new Error("Không tạo được notebook mới.");

            const created = await studyApi.createSession(nextWorkspaceId, title);
            const sessionId = created?.sessionId || created?.id || null;
            if (!sessionId) throw new Error("Không tạo được chat mới.");

            const { provider, model } = parseModelValue(modelValue);
            // Nếu createSession đã trả về StudyWorkspaceResponse của session mới,
            // đặt luôn làm snapshot ban đầu để Chat hiển thị được ngay (kể cả khi
            // câu trả lời còn đang chạy nền).
            if (created?.sessionId) patchSession(sessionId, { notebook: created });
            const result = await sendPrompt(sessionId, { text: prompt, provider, model });
            if (!result?.ok && !result?.aborted) {
                throw result?.error || new Error("Không gửi được câu hỏi.");
            }
            onStartChat?.({ sessionId, workspace: notebook });
            return true;
        } catch (err) {
            showToast(err.message || "Không gửi được câu hỏi.", "error");
            return false;
        }
    };

    const handleFilePicked = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || !workspaceId || uploading) return;
        setUploading(true);
        try {
            const sessionId = await ensureSessionId();
            if (!sessionId) throw new Error("Không mở được chat để gắn nguồn.");
            const uploaded = await studyApi.uploadSource(file, workspaceId);
            const document = uploaded?.document || uploaded;
            if (!document?.id) throw new Error("Không tải được tài liệu lên.");
            await studyApi.addSource(sessionId, {
                documentId: document.id,
                checked: true,
            });
            showToast(
                `Đã thêm nguồn "${document.title || document.filename || file.name}".`,
                "success",
            );
            sourcesAsync.reload();
            chatsAsync.reload();
        } catch (err) {
            showToast(err.message || "Không thêm được nguồn.", "error");
        } finally {
            setUploading(false);
        }
    };

    const handleImportUrl = async (url) => {
        if (!workspaceId || importingUrl) return false;
        setImportingUrl(true);
        try {
            const sessionId = await ensureSessionId();
            if (!sessionId) throw new Error("Không mở được chat để gắn nguồn.");
            await studyApi.importUrlSource(sessionId, url, workspaceId);
            showToast("Đã nhập nguồn từ liên kết.", "success");
            sourcesAsync.reload();
            chatsAsync.reload();
            return true;
        } catch (err) {
            showToast(err.message || "Không nhập được liên kết.", "error");
            return false;
        } finally {
            setImportingUrl(false);
        }
    };

    const handleStudioConfirm = async ({ tool, sessionId, documentIds }) => {
        if (!workspaceId || studioBusy || !tool) return;
        setStudioBusy(true);
        try {
            let targetSessionId = sessionId;
            if (!targetSessionId) {
                const created = await studyApi.createSession(
                    workspaceId,
                    latestSessionId ? `Studio: ${tool.label}` : "New chat",
                );
                targetSessionId = created?.sessionId || created?.id || null;
            }
            if (!targetSessionId) throw new Error("Không tạo được chat.");
            for (const documentId of documentIds) {
                try {
                    await studyApi.addSource(targetSessionId, {
                        documentId,
                        checked: true,
                    });
                } catch {
                    // Nguồn đã gắn vào chat trước đó — bỏ qua để tiếp tục chạy tool.
                }
            }
            await studyApi.runStudioTool(targetSessionId, tool.toolId || tool.id);
            setStudioTool(null);
            onStartChat?.({ sessionId: targetSessionId });
        } catch (err) {
            showToast(err.message || "Không tạo được công cụ Studio.", "error");
        } finally {
            setStudioBusy(false);
        }
    };

    const focusQuickAsk = () => {
        document.getElementById("home-quick-ask-input")?.focus();
    };

    const scrollToStudio = () => {
        const target = document.getElementById("home-studio");
        if (!target) return;
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        target.scrollIntoView({
            behavior: reduce ? "auto" : "smooth",
            block: "start",
        });
    };

    const handleOpenChat = (chat) => onStartChat?.({ sessionId: chat?.id || null });
    const handleOpenChatPage = () => onStartChat?.({});

    return (
        <div className="home-page">
            <input
                ref={fileInputRef}
                type="file"
                hidden
                accept={UPLOAD_ACCEPT}
                onChange={handleFilePicked}
            />

            <HomeHeader
                userName={userName}
                uploading={uploading}
                creatingChat={creatingChat}
                onAddSource={() => fileInputRef.current?.click()}
                onNewChat={handleNewChat}
            />

            <div className="home-grid">
                <div className="home-col-main">
                    <QuickAskCard models={models} onSend={handleAsk} />

                    {isNewUser ? (
                        <NewUserGuide
                            uploading={uploading}
                            onAddSource={() => fileInputRef.current?.click()}
                            onFocusAsk={focusQuickAsk}
                            onOpenStudio={scrollToStudio}
                        />
                    ) : (
                        <ContinueLearning
                            chats={chats}
                            loading={chatsAsync.loading}
                            error={chatsAsync.error}
                            onRetry={chatsAsync.reload}
                            creatingChat={creatingChat}
                            onNewChat={handleNewChat}
                            onOpenChat={handleOpenChat}
                            onViewAll={handleOpenChatPage}
                        />
                    )}

                    <StudioGrid
                        tools={toolCatalog}
                        busyToolId={studioBusy ? studioTool?.id || "" : ""}
                        onPick={(tool) => setStudioTool(tool)}
                    />
                </div>

                <aside className="home-col-side" aria-label="Tiến độ và nguồn tài liệu">
                    {!isNewUser && (
                        <>
                            <StudyProgressCard
                                progress={progress}
                                loading={progressAsync.loading}
                                error={progressAsync.error}
                                onRetry={progressAsync.reload}
                                onReviewCards={() => setStudyModal("flashcards")}
                                onQuiz={() => setStudyModal("quiz")}
                            />
                            <RecentSourcesCard
                                sources={sources}
                                loading={sourcesAsync.loading}
                                error={sourcesAsync.error}
                                onRetry={sourcesAsync.reload}
                                onViewAll={onOpenSources}
                            />
                        </>
                    )}

                    <UrlImportCard onImport={handleImportUrl} importing={importingUrl} />
                </aside>
            </div>

            <StudioPickerModal
                open={Boolean(studioTool)}
                tool={studioTool}
                documents={sources}
                sessions={chats}
                busy={studioBusy}
                onClose={() => setStudioTool(null)}
                onConfirm={handleStudioConfirm}
            />

            {studyModal === "flashcards" && (
                <ChunkBoundary label="Đang mở thẻ ghi nhớ…">
                    <FlashcardReviewModal
                        open
                        workspaceId={workspaceId}
                        sessionId={latestSessionId}
                        onClose={() => setStudyModal(null)}
                        onChanged={progressAsync.reload}
                    />
                </ChunkBoundary>
            )}

            {studyModal === "quiz" && (
                <ChunkBoundary label="Đang mở quiz…">
                    <QuizModal
                        open
                        workspaceId={workspaceId}
                        sessionId={latestSessionId}
                        onClose={() => setStudyModal(null)}
                        onChanged={progressAsync.reload}
                    />
                </ChunkBoundary>
            )}
        </div>
    );
};

export default HomePage;
