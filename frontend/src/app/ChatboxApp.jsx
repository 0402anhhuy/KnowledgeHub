import { lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BookOpen, Menu } from "lucide-react";
import { academyProjectApi } from "@/api/academyProjects.js";
import { documentApi } from "@/api/documents.js";
import BrandLogo from "@/components/logo/BrandLogo.jsx";
import Snowfall from "@/components/effects/Snowfall.jsx";
import Breadcrumb from "@/components/ui/Breadcrumb.jsx";
import ChunkBoundary from "@/components/ui/ChunkBoundary.jsx";
import Spinner from "@/components/ui/Spinner.jsx";
import { useToast } from "@/context/ToastContext.jsx";
import { clearSession } from "@/lib/session";
import SidebarRail from "@/features/sidebar/SidebarRail.jsx";
import { SIDEBAR_NAV } from "@/features/sidebar/nav.js";

// Các màn hình được tách chunk riêng, chỉ tải khi tab tương ứng được mở.
const Conversation = lazy(() => import("@/features/chatbox/conversations/Conversation.jsx"));
const Documents = lazy(() => import("@/features/chatbox/documents/Documents.jsx"));
const HomePage = lazy(() => import("@/features/home/HomePage.jsx"));
const GalaxyView = lazy(() => import("@/features/galaxy/GalaxyView.jsx"));

import "@/features/chatbox/Chatbox.css";
import "@/app/ChatboxApp.css";

const DEFAULT_NOTEBOOK = {
    name: "My Notebook",
    description: "Sources, chats and studio tools for this notebook.",
    iconKey: "book-open",
    color: "#3B82F6",
};

const ROUTE_BY_TAB = {
    home: "/",
    chat: "/chat",
    sources: "/sources",
    galaxy: "/galaxy",
};

/**
 * Shell của RAG chatbox: sidebar (Home / Chat / Sources / Galaxy, Search, Theme,
 * Account, Menu collapse) + vùng nội dung tương ứng.
 *
 * <p>
 * Mọi API của BE đều scoped theo workspace (Academy project), nên app tự đảm bảo
 * user đã có đúng một notebook mở: lấy project đầu tiên, hoặc tạo "My Notebook"
 * nếu tài khoản còn trống.
 * </p>
 */
const ChatboxApp = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const { showToast } = useToast();

    const [workspace, setWorkspace] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [conversationRequest, setConversationRequest] = useState(null);
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
    const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
    const [focusDocumentId, setFocusDocumentId] = useState(null);
    const [focusSearchTick, setFocusSearchTick] = useState(0);
    const [galaxyDocuments, setGalaxyDocuments] = useState([]);
    const [galaxyLoading, setGalaxyLoading] = useState(false);

    const activeTab = location.pathname.startsWith("/chat")
        ? "chat"
        : location.pathname.startsWith("/sources")
          ? "sources"
          : location.pathname.startsWith("/galaxy")
            ? "galaxy"
            : "home";

    const openNotebook = useCallback(async () => {
        const list = await academyProjectApi.list({ includeArchived: false });
        const active = (Array.isArray(list) ? list : []).filter((item) => !item.archived);
        if (active.length > 0) return active[0];
        return academyProjectApi.create(DEFAULT_NOTEBOOK);
    }, []);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                setLoading(true);
                const notebook = await openNotebook();
                if (!cancelled) setWorkspace(notebook);
            } catch (err) {
                if (!cancelled) setError(err.message || "Unable to open your notebook.");
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [openNotebook]);

    // Galaxy: danh sách tài liệu thật của workspace để dựng đồ thị.
    const loadGalaxyDocuments = useCallback(async () => {
        if (!workspace?.id) return;
        try {
            setGalaxyLoading(true);
            const data = await documentApi.getByWorkspace(workspace.id);
            setGalaxyDocuments(Array.isArray(data) ? data : []);
        } catch (err) {
            setGalaxyDocuments([]);
            showToast(err.message || "Unable to load documents.", "error");
        } finally {
            setGalaxyLoading(false);
        }
    }, [workspace?.id, showToast]);

    useEffect(() => {
        if (activeTab === "galaxy" && workspace?.id) {
            loadGalaxyDocuments();
        }
    }, [activeTab, workspace?.id, loadGalaxyDocuments]);

    const handleSelectTab = useCallback(
        (tabId) => {
            const route = ROUTE_BY_TAB[tabId] || "/";
            setIsMobileNavOpen(false);
            if (tabId === "chat") setConversationRequest(null);
            if (location.pathname !== route) navigate(route);
        },
        [location.pathname, navigate],
    );

    // Mở chat mới / chat đã chọn / hỏi nhanh xong -> chuyển sang trang Chat.
    // Nếu HomePage vừa tạo notebook mới thì chuyển luôn sang notebook đó.
    const handleStartChat = useCallback(
        ({ sessionId = null, prompt = "", workspace: nextWorkspace = null } = {}) => {
            if (nextWorkspace?.id) {
                setWorkspace(nextWorkspace);
                setFocusDocumentId(null);
            }
            setConversationRequest({ sessionId, prompt, id: Date.now() });
            navigate("/chat");
        },
        [navigate],
    );

    const triggerSearch = useCallback(() => {
        if (activeTab !== "sources") navigate("/sources");
        setFocusSearchTick((tick) => tick + 1);
    }, [activeTab, navigate]);

    // Ctrl/Cmd+K mở search tài liệu như gợi ý trên nút Search của sidebar.
    useEffect(() => {
        const onKeyDown = (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                triggerSearch();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [triggerSearch]);

    // Focus ô search của màn Sources sau khi nút Search (sidebar / Ctrl+K) được bấm.
    useEffect(() => {
        if (!focusSearchTick) return undefined;
        const timer = window.setTimeout(() => {
            const input = document.querySelector(".docs-search-bar input");
            input?.focus();
            input?.select?.();
        }, 80);
        return () => window.clearTimeout(timer);
    }, [focusSearchTick, activeTab]);

    const handleAskTutor = (document, prompt = "") => {
        setConversationRequest({ document, prompt, id: Date.now() });
        navigate("/chat");
    };

    const handleLaunchTool = () => {
        showToast("Studio tools run from the chat sidebar.", "info");
    };

    const handleOpenDocument = useCallback(
        (document) => {
            if (!document?.id) return;
            setFocusDocumentId(document.id);
            navigate("/sources");
        },
        [navigate],
    );

    const handleSignOut = () => {
        clearSession();
        navigate("/login", { replace: true });
    };

    const conversationKey = `chat-${workspace?.id || "pending"}-${conversationRequest?.id || "default"}`;

    const breadcrumbItems = useMemo(() => {
        if (activeTab === "home") return [{ label: "Home" }];
        const section =
            activeTab === "sources" ? "Sources" : activeTab === "galaxy" ? "Galaxy" : "Chat";
        return [{ label: "Home", to: "/" }, { label: section }];
    }, [activeTab]);

    const handleToggleSidebar = useCallback(() => {
        const isMobile =
            typeof window !== "undefined" &&
            window.matchMedia?.("(max-width: 767px)").matches;
        if (isMobile) {
            setIsSidebarCollapsed(false);
            setIsMobileNavOpen((prev) => !prev);
            return;
        }
        setIsSidebarCollapsed((prev) => !prev);
    }, []);

    return (
        <div className="sc-layout chatbox-app">
            <header className="chatbox-topbar">
                <Snowfall />
                <div className="chatbox-topbar-left">
                    <button
                        type="button"
                        className="chatbox-mobile-menu"
                        onClick={() => setIsMobileNavOpen(true)}
                        aria-label="Mở menu"
                        title="Mở menu"
                    >
                        <Menu size={18} />
                    </button>
                    <Link className="chatbox-brand" to="/">
                        <BrandLogo size="sm" showText={false} />
                        <span className="chatbox-brand-copy">
                            <strong>RAG Chatbox</strong>
                        </span>
                    </Link>
                </div>
            </header>

            <Breadcrumb className="chatbox-breadcrumb" items={breadcrumbItems} />

            <div className={`chatbox-body${isMobileNavOpen ? " is-nav-open" : ""}`}>
                {isMobileNavOpen && (
                    <button
                        type="button"
                        className="chatbox-nav-backdrop"
                        aria-label="Đóng menu"
                        onClick={() => setIsMobileNavOpen(false)}
                    />
                )}
                <SidebarRail
                    items={SIDEBAR_NAV}
                    activeId={activeTab}
                    onSelect={handleSelectTab}
                    collapsed={isSidebarCollapsed}
                    isMobileOpen={isMobileNavOpen}
                    onToggleCollapse={handleToggleSidebar}
                    searchLabel="Search"
                    onSearch={triggerSearch}
                    onSignOut={handleSignOut}
                />

                <main className="chatbox-main">
                    {loading && (
                        <div className="chatbox-state">
                            <Spinner label="" />
                            <span>Opening your notebook…</span>
                        </div>
                    )}

                    {!loading && error && (
                        <div className="chatbox-state chatbox-state--error">
                            <BookOpen size={22} />
                            <span>{error}</span>
                            <button type="button" onClick={() => window.location.reload()}>
                                Try again
                            </button>
                        </div>
                    )}

                    {!loading && !error && workspace && activeTab === "home" && (
                        <ChunkBoundary label="Đang mở trang chủ…">
                            <HomePage
                                workspace={workspace}
                                onStartChat={handleStartChat}
                                onOpenSources={() => navigate("/sources")}
                            />
                        </ChunkBoundary>
                    )}

                    {!loading && !error && workspace && activeTab === "chat" && (
                        <ChunkBoundary label="Đang mở chat…">
                            <Conversation
                                key={conversationKey}
                                workspaceId={workspace.id}
                                onLaunchTool={handleLaunchTool}
                                initialDocument={conversationRequest?.document || null}
                                initialPrompt={conversationRequest?.prompt || ""}
                                initialSessionId={conversationRequest?.sessionId || null}
                            />
                        </ChunkBoundary>
                    )}

                    {!loading && !error && workspace && activeTab === "sources" && (
                        <ChunkBoundary label="Đang mở tài liệu…">
                            <Documents
                                key={`sources-${workspace.id}`}
                                workspaceId={workspace.id}
                                onLaunchTool={handleLaunchTool}
                                onAskTutor={handleAskTutor}
                                focusDocumentId={focusDocumentId}
                            />
                        </ChunkBoundary>
                    )}

                    {!loading && !error && workspace && activeTab === "galaxy" && (
                        <ChunkBoundary label="Đang mở Galaxy…">
                            <GalaxyView
                                documents={galaxyDocuments}
                                onOpenDocument={handleOpenDocument}
                                onRefresh={loadGalaxyDocuments}
                                loading={galaxyLoading}
                            />
                        </ChunkBoundary>
                    )}
                </main>
            </div>
        </div>
    );
};

export default ChatboxApp;
