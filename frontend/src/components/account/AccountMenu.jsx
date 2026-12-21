import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Copy, LogOut, Pencil, ShieldCheck } from "lucide-react";
import { useTheme } from "@/context/ThemeContext.jsx";
import { useToast } from "@/context/ToastContext.jsx";
import { THEMES, themeMeta } from "@/components/theme/themeMeta.jsx";
import { getSessionUser, updateSessionUser } from "@/lib/session";
import { validateEmail } from "@/lib/validators.js";
import { usersApi } from "@/api/users.js";
import Modal from "@/components/ui/Modal.jsx";
import { getAvatarStyle, getInitials } from "@/components/account/avatar.js";
import "@/components/account/AccountMenu.css";

const ROLE_LABELS = { ADMIN: "Admin", USER: "Member" };

/**
 * Avatar tròn tài khoản + popup: thông tin user, đổi nhanh theme, sửa hồ sơ
 * (tên/email) và đăng xuất.
 */
const AccountMenu = ({ onSignOut }) => {
    const { theme, setTheme } = useTheme();
    const { showToast } = useToast();
    const [user, setUser] = useState(getSessionUser);
    const [open, setOpen] = useState(false);
    const [profileOpen, setProfileOpen] = useState(false);
    const [form, setForm] = useState({ name: "", email: "" });
    const [formError, setFormError] = useState("");
    const [saving, setSaving] = useState(false);
    const rootRef = useRef(null);
    const triggerRef = useRef(null);

    const displayName = user.name || "Your account";
    const email = user.email || "";
    const initials = getInitials(user.name, email);
    const avatarStyle = getAvatarStyle(user.id || email || user.name);
    const roleLabel = ROLE_LABELS[user.role] || user.role || "";
    const formInitials = getInitials(form.name, form.email);

    useEffect(() => {
        if (!open) return undefined;
        const onOutside = (event) => {
            if (rootRef.current && !rootRef.current.contains(event.target)) {
                setOpen(false);
            }
        };
        const onKeyDown = (event) => {
            if (event.key === "Escape") {
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        document.addEventListener("mousedown", onOutside);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onOutside);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [open]);

    const handleCopyEmail = async () => {
        if (!email) return;
        try {
            await navigator.clipboard.writeText(email);
            showToast("Email copied to clipboard", "success");
        } catch {
            showToast("Unable to copy email", "error");
        }
    };

    const openProfile = () => {
        setForm({ name: user.name || "", email: user.email || "" });
        setFormError("");
        setOpen(false);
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

    const handleSignOut = () => {
        setOpen(false);
        onSignOut?.();
    };

    return (
        <div className="account-menu" ref={rootRef}>
            <button
                ref={triggerRef}
                type="button"
                className={`account-menu-trigger ${open ? "open" : ""}`}
                onClick={() => setOpen((value) => !value)}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`Account menu: ${displayName}`}
                title={displayName}
            >
                <span className="account-avatar" style={avatarStyle}>
                    {initials}
                </span>
            </button>

            {open && (
                <div className="account-menu-pop" role="menu" aria-label="Account menu">
                    <div className="account-menu-head">
                        <span className="account-avatar account-avatar--lg" style={avatarStyle}>
                            {initials}
                        </span>
                        <div className="account-menu-ident">
                            <strong className="account-menu-name" title={displayName}>
                                {displayName}
                            </strong>
                            <span className="account-menu-email" title={email}>
                                {email || "No email on file"}
                            </span>
                            {roleLabel && (
                                <span className="account-menu-meta">
                                    <span
                                        className={`account-role ${
                                            user.role === "ADMIN" ? "account-role--admin" : ""
                                        }`}
                                    >
                                        {user.role === "ADMIN" && <ShieldCheck size={10} />}
                                        {roleLabel}
                                    </span>
                                </span>
                            )}
                        </div>
                        {email && (
                            <button
                                type="button"
                                className="account-copy-btn"
                                onClick={handleCopyEmail}
                                aria-label="Copy email address"
                                title="Copy email"
                            >
                                <Copy size={13} />
                            </button>
                        )}
                    </div>

                    <div className="account-menu-divider" />

                    <div className="account-menu-section">
                        <span className="account-menu-section-title">Appearance</span>
                        <div className="account-theme-row" role="radiogroup" aria-label="Color theme">
                            {THEMES.map((value) => {
                                const meta = themeMeta(value);
                                const Icon = meta.icon;
                                const active = theme === value;
                                return (
                                    <button
                                        key={value}
                                        type="button"
                                        role="radio"
                                        aria-checked={active}
                                        className={`account-theme-option ${active ? "active" : ""}`}
                                        onClick={() => setTheme(value)}
                                        title={meta.title}
                                    >
                                        <Icon size={15} />
                                        <span>{meta.name}</span>
                                        {active && <Check size={10} className="account-theme-check" />}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="account-menu-divider" />

                    <div className="account-menu-actions">
                        <button
                            type="button"
                            role="menuitem"
                            className="account-menu-item"
                            onClick={openProfile}
                        >
                            <Pencil size={15} />
                            <span>Edit profile</span>
                            <ChevronRight size={14} className="account-menu-chevron" />
                        </button>
                        <button
                            type="button"
                            role="menuitem"
                            className="account-menu-item account-menu-item--danger"
                            onClick={handleSignOut}
                        >
                            <LogOut size={15} />
                            <span>Sign out</span>
                        </button>
                    </div>
                </div>
            )}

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
                            form="account-profile-form"
                            className="account-btn account-btn--primary"
                            disabled={saving}
                        >
                            {saving ? "Saving…" : "Save changes"}
                        </button>
                    </>
                }
            >
                <form
                    id="account-profile-form"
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
                        <label htmlFor="account-profile-name">Full name</label>
                        <input
                            id="account-profile-name"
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
                        <label htmlFor="account-profile-email">Email address</label>
                        <input
                            id="account-profile-email"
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
        </div>
    );
};

export default AccountMenu;
