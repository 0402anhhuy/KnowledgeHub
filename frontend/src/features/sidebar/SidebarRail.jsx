import { useEffect, useRef, useState } from "react";
import { KeyRound, LogOut, Menu, Pencil, Search } from "lucide-react";
import ThemePicker from "@/components/theme/ThemePicker.jsx";
import Modal from "@/components/ui/Modal.jsx";
import McpTokensModal from "@/features/settings/McpTokensModal.jsx";
import { useToast } from "@/context/ToastContext.jsx";
import { usersApi } from "@/api/users.js";
import { getSessionUser, updateSessionUser } from "@/lib/session";
import { validateEmail } from "@/lib/validators.js";
import { getAvatarStyle, getInitials } from "@/components/account/avatar.js";
import "@/components/account/AccountMenu.css";
import "./SidebarRail.css";

const ROLE_LABELS = { ADMIN: "Admin", USER: "Member" };

/**
 * Sidebar chính của app: Menu (collapse / uncollapse), ô Search, danh sách tab
 * (Home / Chat / Sources / Galaxy), ThemePicker và popup Account (sửa hồ sơ +
 * đăng xuất).
 */
const SidebarRail = ({
    items = [],
    activeId,
    onSelect,
    collapsed = false,
    isMobileOpen = false,
    onToggleCollapse,
    onSearch,
    searchLabel = "Search",
    onSignOut,
}) => {
    const { showToast } = useToast();
    const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [mcpTokensOpen, setMcpTokensOpen] = useState(false);
    const [user, setUser] = useState(() => getSessionUser());
    const [form, setForm] = useState({ name: "", email: "" });
    const [formError, setFormError] = useState("");
    const [saving, setSaving] = useState(false);

    const profileButtonRef = useRef(null);
    const accountPopoverRef = useRef(null);

    const displayName = user.name || "Your account";
    const email = user.email || "";
    const initials = getInitials(user.name, email);
    const avatarStyle = getAvatarStyle(user.id || email || user.name);
    const roleLabel = ROLE_LABELS[user.role] || user.role || "";
    const formInitials = getInitials(form.name, form.email);

    // Đóng popup tài khoản khi bấm ra ngoài hoặc nhấn Escape.
    useEffect(() => {
        if (!isAccountMenuOpen) return undefined;
        const handlePointerDown = (event) => {
            if (
                accountPopoverRef.current?.contains(event.target) ||
                profileButtonRef.current?.contains(event.target)
            ) {
                return;
            }
            setIsAccountMenuOpen(false);
        };
        const handleKeyDown = (event) => {
            if (event.key === "Escape") setIsAccountMenuOpen(false);
        };
        document.addEventListener("pointerdown", handlePointerDown);
        document.addEventListener("keydown", handleKeyDown);
        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            document.removeEventListener("keydown", handleKeyDown);
        };
    }, [isAccountMenuOpen]);

    const openProfile = () => {
        setForm({ name: user.name || "", email: user.email || "" });
        setFormError("");
        setIsAccountMenuOpen(false);
        setProfileOpen(true);
    };

    const closeProfile = () => {
        if (saving) return;
        setProfileOpen(false);
        setFormError("");
    };

    const handleSaveProfile = async (event) => {
        event.preventDefault();
        const name = form.name.trim();
        const nextEmail = form.email.trim();
        const nameError = !name
            ? "Please enter your name"
            : name.length > 120
              ? "Name must be at most 120 characters"
              : "";
        const emailError = validateEmail(nextEmail);
        if (nameError || emailError) {
            setFormError(nameError || emailError);
            return;
        }
        if (!user.id) {
            setFormError("Unable to identify your account.");
            return;
        }

        const changes = {};
        if (name !== (user.name || "")) changes.name = name;
        if (nextEmail !== (user.email || "")) changes.email = nextEmail;
        if (Object.keys(changes).length === 0) {
            setProfileOpen(false);
            return;
        }

        try {
            setSaving(true);
            setFormError("");
            const response = await usersApi.update(user.id, changes);
            const updated = response?.data ?? response ?? {};
            const merged = updateSessionUser({
                ...updated,
                name: updated.name ?? name,
                email: updated.email ?? nextEmail,
            });
            setUser(merged);
            setProfileOpen(false);
            showToast("Profile updated", "success");
        } catch (err) {
            setFormError(err.message || "Unable to update your profile.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <aside
            className={`ui-rail ${collapsed ? "is-collapsed" : ""} ${
                isMobileOpen ? "is-mobile-open" : ""
            }`}
        >
            <div className="ui-rail-brand">
                <button
                    type="button"
                    className="ui-rail-toggle"
                    onClick={onToggleCollapse}
                    title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                >
                    <Menu size={16} />
                    {!collapsed && <span>MENU</span>}
                </button>
            </div>

            {onSearch && (
                <button
                    type="button"
                    className={collapsed ? "ui-rail-search-mini" : "ui-rail-search"}
                    onClick={onSearch}
                    title={collapsed ? "Search (Ctrl+K)" : undefined}
                >
                    <Search size={collapsed ? 15 : 14} />
                    {!collapsed && (
                        <>
                            <span>{searchLabel}</span>
                            <kbd>Ctrl+K</kbd>
                        </>
                    )}
                </button>
            )}

            <nav className="ui-rail-nav">
                {items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeId === item.id;
                    return (
                        <div key={item.id} className="ui-rail-item-wrap">
                            <button
                                type="button"
                                className={`ui-rail-item ${isActive ? "active" : ""}`}
                                onClick={() => onSelect?.(item.id)}
                                title={collapsed ? item.label : undefined}
                            >
                                <Icon size={16} className="ui-rail-glyph" />
                                {!collapsed && <span>{item.label}</span>}
                            </button>
                        </div>
                    );
                })}
            </nav>

            <div className="ui-rail-footer">
                <ThemePicker
                    direction="up"
                    showLabel={!collapsed}
                    iconSize={14}
                    triggerClassName="ui-rail-footer-row"
                />

                <button
                    ref={profileButtonRef}
                    type="button"
                    className={`ui-rail-profile ${isAccountMenuOpen ? "open" : ""}`}
                    onClick={() => setIsAccountMenuOpen((prev) => !prev)}
                    title="Account menu"
                    aria-haspopup="menu"
                    aria-expanded={isAccountMenuOpen}
                >
                    <span className="ui-rail-avatar" style={avatarStyle}>
                        {initials}
                    </span>
                    {!collapsed && (
                        <span className="ui-rail-user">
                            <strong>{displayName}</strong>
                            <small>{email || roleLabel || "Member"}</small>
                        </span>
                    )}
                </button>

                {isAccountMenuOpen && (
                    <div
                        ref={accountPopoverRef}
                        className="ui-account-popover"
                        role="menu"
                        aria-label="Account menu"
                    >
                        <div className="ui-account-head">
                            <span
                                className="ui-account-avatar"
                                style={avatarStyle}
                            >
                                {initials}
                            </span>
                            <div className="ui-account-identity">
                                <strong>{displayName}</strong>
                                <small>{email || "No email on file"}</small>
                                {roleLabel && <em className="ui-account-role">{roleLabel}</em>}
                            </div>
                        </div>

                        <div className="ui-account-menu">
                            <button
                                type="button"
                                className="ui-account-item"
                                role="menuitem"
                                onClick={openProfile}
                            >
                                <Pencil size={15} />
                                <span>Edit profile</span>
                            </button>
                            <button
                                type="button"
                                className="ui-account-item"
                                role="menuitem"
                                onClick={() => {
                                    setIsAccountMenuOpen(false);
                                    setMcpTokensOpen(true);
                                }}
                            >
                                <KeyRound size={15} />
                                <span>MCP tokens</span>
                            </button>
                        </div>

                        {onSignOut && (
                            <div className="ui-account-footer">
                                <button
                                    type="button"
                                    className="ui-account-logout"
                                    role="menuitem"
                                    onClick={() => {
                                        setIsAccountMenuOpen(false);
                                        onSignOut();
                                    }}
                                >
                                    <LogOut size={15} />
                                    <span>Logout</span>
                                </button>
                            </div>
                        )}

                        <div className="ui-account-version">RAG Hub</div>
                    </div>
                )}
            </div>

            <Modal
                isOpen={profileOpen}
                onClose={closeProfile}
                title="Edit profile"
                subtitle="Update the name and email shown on your account."
                size="sm"
                footer={
                    <>
                        <button
                            type="button"
                            className="account-btn"
                            onClick={closeProfile}
                            disabled={saving}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            form="sc-account-profile-form"
                            className="account-btn account-btn--primary"
                            disabled={saving}
                        >
                            {saving ? "Saving…" : "Save changes"}
                        </button>
                    </>
                }
            >
                <form
                    id="sc-account-profile-form"
                    className="account-profile-form"
                    onSubmit={handleSaveProfile}
                >
                    <div className="account-profile-preview">
                        <span
                            className="account-avatar account-avatar--lg"
                            style={getAvatarStyle(user.id || email || form.name)}
                        >
                            {formInitials}
                        </span>
                        <div className="account-profile-preview-copy">
                            <strong>{form.name.trim() || "Your name"}</strong>
                            <span>{form.email.trim() || "your@email.com"}</span>
                        </div>
                    </div>

                    <div className="account-field">
                        <label htmlFor="sc-account-profile-name">Full name</label>
                        <input
                            id="sc-account-profile-name"
                            type="text"
                            value={form.name}
                            maxLength={120}
                            autoComplete="name"
                            placeholder="Your full name"
                            onChange={(event) =>
                                setForm((prev) => ({ ...prev, name: event.target.value }))
                            }
                            disabled={saving}
                        />
                    </div>

                    <div className="account-field">
                        <label htmlFor="sc-account-profile-email">Email address</label>
                        <input
                            id="sc-account-profile-email"
                            type="email"
                            value={form.email}
                            maxLength={255}
                            autoComplete="email"
                            placeholder="you@example.com"
                            onChange={(event) =>
                                setForm((prev) => ({ ...prev, email: event.target.value }))
                            }
                            disabled={saving}
                        />
                        <span className="account-field-hint">
                            Used to sign in to your account.
                        </span>
                    </div>

                    {formError && <p className="account-form-error">{formError}</p>}
                </form>
            </Modal>

            <McpTokensModal open={mcpTokensOpen} onClose={() => setMcpTokensOpen(false)} />
        </aside>
    );
};

export default SidebarRail;
