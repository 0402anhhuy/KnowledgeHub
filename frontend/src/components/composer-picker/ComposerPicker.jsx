import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import "@/components/skill-picker/SkillPicker.css";
import "./ComposerPicker.css";

/**
 * Generic command palette used by the chat composer for "@" documents and
 * "$" studio tools. Mirrors the "/" skill picker look & keyboard behaviour.
 */
const ComposerPicker = ({
    items = [],
    initialQuery = "",
    placeholder = "Lọc...",
    hint = "TYPE TO FILTER · ↑↓ NAVIGATE · ENTER PICK · ESC CLOSE",
    emptyText = "Không có kết quả",
    ariaLabel = "Chọn mục",
    onPick,
    onClose,
}) => {
    const [query, setQuery] = useState(initialQuery);
    const [highlighted, setHighlighted] = useState(0);
    const inputRef = useRef(null);
    const panelRef = useRef(null);
    const itemRefs = useRef([]);

    useEffect(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        const length = input.value.length;
        input.setSelectionRange(length, length);
    }, []);

    useEffect(() => {
        const handlePointerDown = (event) => {
            if (panelRef.current && !panelRef.current.contains(event.target)) {
                onClose?.({ focusComposer: false });
            }
        };
        document.addEventListener("mousedown", handlePointerDown);
        return () => document.removeEventListener("mousedown", handlePointerDown);
    }, [onClose]);

    const filtered = useMemo(() => {
        const normalized = query.trim().toLowerCase();
        if (!normalized) return items;
        return items.filter((item) =>
            `${item.title} ${item.description || ""} ${item.meta || ""} ${
                item.badge || ""
            }`
                .toLowerCase()
                .includes(normalized),
        );
    }, [items, query]);

    useEffect(() => {
        setHighlighted(0);
    }, [query]);

    useEffect(() => {
        itemRefs.current[highlighted]?.scrollIntoView?.({ block: "nearest" });
    }, [highlighted]);

    const pick = (item) => {
        if (!item) return;
        onPick?.(item.id);
    };

    const handleKeyDown = (event) => {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setHighlighted((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setHighlighted((prev) =>
                filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0,
            );
        } else if (event.key === "Enter") {
            event.preventDefault();
            pick(filtered[highlighted]);
        } else if (event.key === "Escape") {
            event.preventDefault();
            onClose?.();
        }
    };

    return (
        <div
            ref={panelRef}
            className="skill-picker-panel"
            role="dialog"
            aria-label={ariaLabel}
            onKeyDown={handleKeyDown}
        >
            <div className="skill-picker-search-row">
                <Search size={15} className="skill-picker-search-icon" aria-hidden="true" />
                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={placeholder}
                    aria-label={placeholder}
                />
                <button
                    type="button"
                    className="skill-picker-close"
                    onClick={() => onClose?.()}
                    aria-label={`Đóng ${ariaLabel}`}
                >
                    <X size={15} />
                </button>
            </div>
            <div className="skill-picker-hint">{hint}</div>
            <div className="skill-picker-list" role="listbox">
                {filtered.map((item, index) => {
                    const isHighlighted = index === highlighted;
                    return (
                        <button
                            key={item.id}
                            ref={(element) => {
                                itemRefs.current[index] = element;
                            }}
                            type="button"
                            role="option"
                            aria-selected={isHighlighted}
                            className={`skill-picker-item${isHighlighted ? " is-highlighted" : ""}${
                                item.active ? " is-active" : ""
                            }`}
                            onMouseDown={(event) => event.preventDefault()}
                            onMouseEnter={() => setHighlighted(index)}
                            onClick={() => pick(item)}
                        >
                            <span
                                className={`skill-picker-item-icon${
                                    item.iconClass ? ` ${item.iconClass}` : ""
                                }${item.tone ? ` tone-${item.tone}` : ""}`}
                                aria-hidden="true"
                            >
                                {item.icon}
                            </span>
                            <span className="skill-picker-item-body">
                                <span className="skill-picker-item-title">{item.title}</span>
                                {item.description && (
                                    <span className="skill-picker-item-desc">
                                        {item.description}
                                    </span>
                                )}
                                {item.meta && (
                                    <span className="skill-picker-item-meta">{item.meta}</span>
                                )}
                            </span>
                            <span className="skill-picker-item-aside">
                                {item.badge && (
                                    <span
                                        className={`skill-picker-badge is-local${
                                            item.tone ? ` tone-${item.tone}` : ""
                                        }`}
                                    >
                                        {item.badge}
                                    </span>
                                )}
                                {item.active && <Check size={14} className="skill-picker-check" />}
                            </span>
                        </button>
                    );
                })}
                {filtered.length === 0 && (
                    <div className="skill-picker-empty">{emptyText}</div>
                )}
            </div>
        </div>
    );
};

export default ComposerPicker;
