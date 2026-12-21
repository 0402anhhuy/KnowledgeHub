import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BookOpen, MessageSquare, FileText } from "lucide-react";
import { academyProjectApi } from "@/api/academyProjects.js";
import BrandLogo from "@/components/logo/BrandLogo.jsx";
import ThemePicker from "@/components/theme/ThemePicker.jsx";
import AccountMenu from "@/components/account/AccountMenu.jsx";
import Spinner from "@/components/ui/Spinner.jsx";
import { useToast } from "@/context/ToastContext.jsx";
import { clearSession } from "@/lib/session";
import Conversation from "@/features/chatbox/conversations/Conversation.jsx";
import Documents from "@/features/chatbox/documents/Documents.jsx";

import "@/features/chatbox/Chatbox.css";
import "@/app/ChatboxApp.css";

const DEFAULT_NOTEBOOK = {
    name: "My Notebook",
    description: "Sources, chats and studio tools for this notebook.",
    iconKey: "book-open",
    color: "#3B82F6",
};

/**
 * Shell của RAG chatbox: chỉ có hai màn hình là Chat và Sources.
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

    const activeTab = location.pathname.startsWith("/sources") ? "sources" : "chat";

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

    const handleAskTutor = (document, prompt = "") => {
        setConversationRequest({ document, prompt, id: Date.now() });
        navigate("/");
    };

    const handleLaunchTool = () => {
        showToast("Studio tools run from the chat sidebar.", "info");
    };

    const handleSignOut = () => {
        clearSession();
        navigate("/login", { replace: true });
    };

    const conversationKey = `chat-${workspace?.id || "pending"}-${conversationRequest?.id || "default"}`;

    return (
        <div className="chatbox-app">
            <header className="chatbox-topbar">
                <Link className="chatbox-brand" to="/">
                    <BrandLogo size="sm" showText={false} />
                    <span className="chatbox-brand-copy">
                        <strong>RAG Chatbox</strong>
                        <small>{workspace?.name || "Notebook"}</small>
                    </span>
                </Link>

                <nav className="chatbox-nav">
                    <button
                        type="button"
                        className={activeTab === "chat" ? "is-active" : ""}
                        onClick={() => navigate("/")}
                    >
                        <MessageSquare size={14} />
                        <span>Chat</span>
                    </button>
                    <button
                        type="button"
                        className={activeTab === "sources" ? "is-active" : ""}
                        onClick={() => navigate("/sources")}
                    >
                        <FileText size={14} />
                        <span>Sources</span>
                    </button>
                </nav>

                <div className="chatbox-topbar-actions">
                    <ThemePicker align="right" />
                    <AccountMenu onSignOut={handleSignOut} />
                </div>
            </header>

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

                {!loading && !error && workspace && activeTab === "chat" && (
                    <Conversation
                        key={conversationKey}
                        workspaceId={workspace.id}
                        onLaunchTool={handleLaunchTool}
                        initialDocument={conversationRequest?.document || null}
                        initialPrompt={conversationRequest?.prompt || ""}
                    />
                )}

                {!loading && !error && workspace && activeTab === "sources" && (
                    <Documents
                        key={`sources-${workspace.id}`}
                        workspaceId={workspace.id}
                        onLaunchTool={handleLaunchTool}
                        onAskTutor={handleAskTutor}
                    />
                )}
            </main>
        </div>
    );
};

export default ChatboxApp;
