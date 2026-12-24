import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import Modal from "@/components/ui/Modal.jsx";
import { mcpApi } from "@/api/mcp.js";
import { useToast } from "@/context/ToastContext.jsx";
import { HomeSpinner } from "@/features/home/components/HomeBits.jsx";
import "./McpTokensModal.css";

const SCOPE_OPTIONS = [
    { value: "read", label: "Đọc notebook & nguồn" },
    { value: "chat", label: "Hỏi đáp RAG" },
    { value: "study", label: "Tạo công cụ Studio" },
    { value: "sources:write", label: "Thêm nguồn từ URL" },
];
const DEFAULT_SCOPES = ["read", "chat", "study"];

const formatDate = (iso) => {
    if (!iso) return "—";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleDateString("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    });
};

/** Quản lý token truy cập cho MCP server (tạo / copy / thu hồi). */
const McpTokensModal = ({ open, onClose }) => {
    const { showToast } = useToast();
    const [tokens, setTokens] = useState([]);
    const [loading, setLoading] = useState(false);
    const [creating, setCreating] = useState(false);
    const [name, setName] = useState("");
    const [scopes, setScopes] = useState(() => new Set(DEFAULT_SCOPES));
    const [newToken, setNewToken] = useState("");
    const [revokingId, setRevokingId] = useState("");

    const loadTokens = useCallback(async () => {
        setLoading(true);
        try {
            const data = await mcpApi.listTokens();
            setTokens(Array.isArray(data) ? data : []);
        } catch (err) {
            showToast(err.message || "Không tải được danh sách MCP token.", "error");
        } finally {
            setLoading(false);
        }
    }, [showToast]);

    useEffect(() => {
        if (open) {
            setNewToken("");
            setName("");
            setScopes(new Set(DEFAULT_SCOPES));
            loadTokens();
        }
    }, [open, loadTokens]);

    const toggleScope = (value) => {
        setScopes((prev) => {
            const next = new Set(prev);
            if (next.has(value)) next.delete(value);
            else next.add(value);
            return next;
        });
    };

    const handleCreate = async (event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) {
            showToast("Nhập tên cho token.", "info");
            return;
        }
        if (creating) return;
        setCreating(true);
        try {
            const created = await mcpApi.createToken({
                name: trimmed,
                scopes: Array.from(scopes),
            });
            setNewToken(created?.token || "");
            setName("");
            showToast("Đã tạo MCP token. Copy ngay vì token chỉ hiện một lần.", "success");
            await loadTokens();
        } catch (err) {
            showToast(err.message || "Không tạo được MCP token.", "error");
        } finally {
            setCreating(false);
        }
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(newToken);
            showToast("Đã copy token.", "success");
        } catch {
            showToast("Không copy được token, hãy chọn và copy thủ công.", "error");
        }
    };

    const handleRevoke = async (tokenId) => {
        if (revokingId) return;
        setRevokingId(tokenId);
        try {
            await mcpApi.revokeToken(tokenId);
            showToast("Đã thu hồi token.", "success");
            await loadTokens();
        } catch (err) {
            showToast(err.message || "Không thu hồi được token.", "error");
        } finally {
            setRevokingId("");
        }
    };

    return (
        <Modal
            isOpen={open}
            onClose={onClose}
            title="MCP tokens"
            subtitle="Dùng token này để kết nối Claude Desktop, Cursor hoặc VS Code với notebook của bạn."
            size="md"
            footer={
                <button type="button" className="account-btn" onClick={onClose}>
                    Đóng
                </button>
            }
        >
            <div className="mcp-modal">
                <form className="mcp-create" onSubmit={handleCreate}>
                    <div className="mcp-field">
                        <label htmlFor="mcp-token-name" className="mcp-label">
                            Tên token
                        </label>
                        <input
                            id="mcp-token-name"
                            type="text"
                            className="mcp-input"
                            placeholder="Ví dụ: Claude Desktop — laptop"
                            maxLength={120}
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            disabled={creating}
                        />
                    </div>

                    <div className="mcp-field">
                        <span className="mcp-label">Quyền</span>
                        <div className="mcp-scopes">
                            {SCOPE_OPTIONS.map((option) => (
                                <label key={option.value} className="mcp-scope">
                                    <input
                                        type="checkbox"
                                        checked={scopes.has(option.value)}
                                        onChange={() => toggleScope(option.value)}
                                        disabled={creating}
                                    />
                                    <span>{option.label}</span>
                                </label>
                            ))}
                        </div>
                    </div>

                    <button
                        type="submit"
                        className="account-btn account-btn--primary mcp-create-btn"
                        disabled={creating}
                    >
                        {creating ? <HomeSpinner size={15} /> : <Plus size={15} />}
                        <span>{creating ? "Đang tạo…" : "Tạo token"}</span>
                    </button>
                </form>

                {newToken && (
                    <div className="mcp-new-token" role="status">
                        <div className="mcp-new-token-head">
                            <KeyRound size={14} />
                            <strong>Token mới — chỉ hiện một lần</strong>
                        </div>
                        <div className="mcp-new-token-row">
                            <code>{newToken}</code>
                            <button
                                type="button"
                                className="account-btn"
                                onClick={handleCopy}
                                aria-label="Copy token"
                            >
                                <Copy size={14} />
                                <span>Copy</span>
                            </button>
                        </div>
                    </div>
                )}

                <div className="mcp-list-head">
                    <strong>Token đã tạo</strong>
                    {loading && <HomeSpinner size={14} />}
                </div>

                {!loading && tokens.length === 0 && (
                    <p className="mcp-empty">Chưa có token nào.</p>
                )}

                {tokens.length > 0 && (
                    <ul className="mcp-token-list">
                        {tokens.map((token) => {
                            const revoked = Boolean(token.revokedAt);
                            return (
                                <li
                                    key={token.id}
                                    className={`mcp-token-row${revoked ? " is-revoked" : ""}`}
                                >
                                    <div className="mcp-token-copy">
                                        <strong>{token.name}</strong>
                                        <code>{token.tokenPrefix}••••</code>
                                        <small>
                                            {revoked
                                                ? "Đã thu hồi"
                                                : `Tạo ${formatDate(token.createdAt)} · Dùng gần nhất ${formatDate(token.lastUsedAt)}`}
                                        </small>
                                    </div>
                                    {!revoked && (
                                        <button
                                            type="button"
                                            className="mcp-revoke-btn"
                                            onClick={() => handleRevoke(token.id)}
                                            disabled={revokingId === token.id}
                                            aria-label={`Thu hồi token ${token.name}`}
                                            title="Thu hồi token"
                                        >
                                            {revokingId === token.id ? (
                                                <HomeSpinner size={14} />
                                            ) : (
                                                <Trash2 size={15} />
                                            )}
                                        </button>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </Modal>
    );
};

export default McpTokensModal;
