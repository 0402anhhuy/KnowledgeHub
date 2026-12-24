import { useState } from "react";
import {
    AlertCircle,
    BookOpen,
    Brain,
    Check,
    ChevronDown,
    FileText,
    Loader2,
    Search,
} from "lucide-react";

const STEP_DEFS = [
    { id: "think", label: "Suy nghĩ", Icon: Brain },
    { id: "retrieve", label: "Tìm tài liệu", Icon: Search },
    { id: "read", label: "Đọc đoạn trích", Icon: BookOpen },
    { id: "answer", label: "Trả lời", Icon: FileText },
];

const ICONS = Object.fromEntries(STEP_DEFS.map((step) => [step.id, step.Icon]));

const formatDuration = (durationMs) => {
    if (!Number.isFinite(durationMs) || durationMs < 0) return null;
    if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
    return `${(durationMs / 1000).toFixed(1)}s`;
};

const tagClass = (tag = "") => {
    const normalized = String(tag).toLowerCase();
    if (normalized.includes("skill")) return "skill";
    if (normalized.includes("retriev")) return "retriever";
    if (normalized.includes("grad") || normalized.includes("read")) return "grader";
    if (normalized.includes("llm") || normalized.includes("tutor")) return "llm";
    if (normalized.includes("source") || normalized.includes("cit")) return "source";
    return "agent";
};

/**
 * Public shape used by the chat UI (kept independent from the sync endpoint;
 * a future SSE backend can fill the same fields):
 *   AgentStep = { id, label, status: "pending"|"running"|"done"|"error", durationMs? }
 *   AgentRun  = { status, steps: AgentStep[], logs, chunks?, durationMs? }
 */

const buildSteps = (status, activeStage) => {
    if (status === "done") {
        return STEP_DEFS.map((step) => ({ id: step.id, label: step.label, status: "done" }));
    }
    return STEP_DEFS.map((step, index) => ({
        id: step.id,
        label: step.label,
        status:
            status === "error" && index === activeStage
                ? "error"
                : index < activeStage
                  ? "done"
                  : index === activeStage
                    ? "running"
                    : "pending",
    }));
};

const AgentRun = ({
    variant = "live",
    status = "running",
    steps = [],
    activeStage = 0,
    chunks = null,
    durationMs = null,
    logs = [],
}) => {
    const live = variant === "live";
    const [expanded, setExpanded] = useState(live);
    const resolvedSteps = steps.length > 0 ? steps : buildSteps(status, activeStage);
    const logEntries = Array.isArray(logs) ? logs : [];
    const runningStep = resolvedSteps.find((step) => step.status === "running");

    let summary;
    if (status === "error") {
        summary = "Agent gặp lỗi khi xử lý";
    } else if (live && status === "running") {
        summary = `Đang chạy · ${runningStep?.label || resolvedSteps[0]?.label || "Suy nghĩ"}`;
    } else if (Number.isFinite(chunks)) {
        const time = formatDuration(durationMs);
        const countText =
            chunks > 0 ? `Đã tìm ${chunks} đoạn` : "Không tìm thấy đoạn phù hợp";
        summary = time ? `${countText} · ${time}` : countText;
    } else {
        const time = formatDuration(durationMs);
        summary = time ? `Đã trả lời · ${time}` : "Đã trả lời";
    }

    return (
        <div
            className={`agent-run is-${variant} is-${status}${expanded ? " is-expanded" : ""}`}
        >
            <button
                type="button"
                className="agent-run-summary"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
            >
                <span className="agent-run-summary-icon" aria-hidden="true">
                    {status === "running" ? (
                        <Loader2 size={13} className="agent-run-spin" />
                    ) : status === "error" ? (
                        <AlertCircle size={13} />
                    ) : (
                        <Check size={13} strokeWidth={3} />
                    )}
                </span>
                <span className="agent-run-summary-text">{summary}</span>
                <ChevronDown size={14} className="agent-run-chevron" aria-hidden="true" />
            </button>

            {expanded && (
                <div className="agent-run-panel">
                    <ol className="agent-steps-list" aria-label="Các bước của agent">
                        {resolvedSteps.map((step) => {
                            const Icon = ICONS[step.id] || Brain;
                            const time = formatDuration(step.durationMs);
                            return (
                                <li className={`agent-step is-${step.status}`} key={step.id}>
                                    <span className="agent-step-icon" aria-hidden="true">
                                        <Icon size={13} />
                                    </span>
                                    <span className="agent-step-label">{step.label}</span>
                                    <span className="agent-step-state">
                                        {time && <span className="agent-step-time">{time}</span>}
                                        {step.status === "running" ? (
                                            <span
                                                className="agent-step-badge is-running"
                                                aria-label="Đang chạy"
                                            >
                                                <Loader2 size={11} className="agent-run-spin" />
                                            </span>
                                        ) : step.status === "error" ? (
                                            <span
                                                className="agent-step-badge is-error"
                                                aria-label="Lỗi"
                                            >
                                                <AlertCircle size={11} />
                                            </span>
                                        ) : step.status === "done" ? (
                                            <span
                                                className="agent-step-badge is-done"
                                                aria-label="Hoàn thành"
                                            >
                                                <Check size={11} strokeWidth={3} />
                                            </span>
                                        ) : (
                                            <span
                                                className="agent-step-badge is-pending"
                                                aria-label="Chờ"
                                            />
                                        )}
                                    </span>
                                </li>
                            );
                        })}
                    </ol>

                    {logEntries.length > 0 && (
                        <div
                            className="agent-run-logs"
                            role="log"
                            aria-label="Nhật ký agent"
                        >
                            {logEntries.map((entry, index) => {
                                const raw =
                                    typeof entry === "string"
                                        ? { tag: "Agent", text: entry }
                                        : entry;
                                const tag = raw.tag || "Agent";
                                return (
                                    <div className="trace-log-line" key={`${index}-${tag}`}>
                                        {Number.isFinite(raw.ts) && (
                                            <span className="trace-log-time">
                                                +{(raw.ts / 1000).toFixed(2)}s
                                            </span>
                                        )}
                                        <span className={`trace-log-tag tag-${tagClass(tag)}`}>
                                            [{tag}]
                                        </span>
                                        <span className="trace-log-text">{raw.text}</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default AgentRun;
