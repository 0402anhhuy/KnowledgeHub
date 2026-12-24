import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Layers, Search, X } from "lucide-react";
import "./SkillPicker.css";

const SkillPicker = ({
    skills = [],
    initialQuery = "",
    activeSkillId = null,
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

    const items = useMemo(() => {
        const auto = {
            id: "__auto__",
            name: "Auto",
            description: `Agent tự chọn skill phù hợp từ ${skills.length} package trong skills/.`,
            path: "skills/*/SKILL.md",
            fileCount: null,
            badge: "mode",
            isAuto: true,
        };
        const all = [
            auto,
            ...skills.map((skill) => ({
                id: skill.id,
                name: skill.id,
                description: String(skill.description || "").replace(/\s+/g, " ").trim(),
                path: skill.path || `skills/${skill.id}/SKILL.md`,
                fileCount:
                    typeof skill.fileCount === "number"
                        ? skill.fileCount
                        : Array.isArray(skill.files)
                          ? skill.files.length
                          : null,
                badge: "local skill",
                isAuto: false,
            })),
        ];
        const normalized = query.trim().toLowerCase();
        if (!normalized) return all;
        return all.filter((item) =>
            `${item.name} ${item.description} ${item.path}`.toLowerCase().includes(normalized),
        );
    }, [skills, query]);

    useEffect(() => {
        setHighlighted(0);
    }, [query]);

    useEffect(() => {
        itemRefs.current[highlighted]?.scrollIntoView?.({ block: "nearest" });
    }, [highlighted]);

    const pick = (item) => {
        if (!item) return;
        onPick?.(item.isAuto ? null : item.id);
    };

    const handleKeyDown = (event) => {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            setHighlighted((prev) => (items.length ? (prev + 1) % items.length : 0));
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setHighlighted((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
        } else if (event.key === "Enter") {
            event.preventDefault();
            pick(items[highlighted]);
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
            aria-label="Chọn skill"
            onKeyDown={handleKeyDown}
        >
            <div className="skill-picker-search-row">
                <Search size={15} className="skill-picker-search-icon" aria-hidden="true" />
                <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Filter skills..."
                    aria-label="Filter skills"
                />
                <button
                    type="button"
                    className="skill-picker-close"
                    onClick={() => onClose?.()}
                    aria-label="Đóng chọn skill"
                >
                    <X size={15} />
                </button>
            </div>
            <div className="skill-picker-hint">
                TYPE TO FILTER · ↑↓ NAVIGATE · ENTER PICK · ESC CLOSE
            </div>
            <div className="skill-picker-list" role="listbox">
                {items.map((item, index) => {
                    const isHighlighted = index === highlighted;
                    const isActive = item.isAuto ? !activeSkillId : item.id === activeSkillId;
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
                                isActive ? " is-active" : ""
                            }`}
                            onMouseDown={(event) => event.preventDefault()}
                            onMouseEnter={() => setHighlighted(index)}
                            onClick={() => pick(item)}
                        >
                            <span className="skill-picker-item-icon" aria-hidden="true">
                                <Layers size={15} />
                            </span>
                            <span className="skill-picker-item-body">
                                <span className="skill-picker-item-title">{item.name}</span>
                                {item.description && (
                                    <span className="skill-picker-item-desc">{item.description}</span>
                                )}
                                <span className="skill-picker-item-meta">
                                    {item.path}
                                    {item.fileCount != null ? ` · ${item.fileCount} files` : ""}
                                </span>
                            </span>
                            <span className="skill-picker-item-aside">
                                {item.badge && (
                                    <span
                                        className={`skill-picker-badge ${
                                            item.isAuto ? "is-mode" : "is-local"
                                        }`}
                                    >
                                        {item.badge}
                                    </span>
                                )}
                                {isActive && <Check size={14} className="skill-picker-check" />}
                            </span>
                        </button>
                    );
                })}
                {items.length === 0 && (
                    <div className="skill-picker-empty">Không có skill phù hợp</div>
                )}
            </div>
        </div>
    );
};

export default SkillPicker;
