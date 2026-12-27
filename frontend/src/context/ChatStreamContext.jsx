import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { studyApi } from "@/api";
import { SESSION_EXPIRED_EVENT } from "@/api/client.js";
import { useToast } from "@/context/ToastContext.jsx";

/**
 * ChatStreamContext — giữ trạng thái "AI Tutor đang trả lời" ở tầng trên phần
 * điều hướng (AppProviders) nên chuyển tab/trang hay chuyển chat KHÔNG làm mất
 * câu trả lời đang chạy.
 *
 * State được map **theo sessionId**:
 *   sessions[sessionId] = {
 *     notebook,          // StudyWorkspaceResponse gần nhất của session
 *     sending,           // đang chờ/đang nhận câu trả lời
 *     trace,             // các bước xử lý đang chạy (AgentRun live)
 *     traceByMessage,    // { messageId: { durationMs, chunks, logs, steps } }
 *     suggestions,       // gợi ý câu hỏi tiếp theo
 *     chatError,         // { message, retryText, retryDocIds, retryOptions }
 *   }
 *
 * Component Conversation chỉ đọc state này và render. Unmount không huỷ
 * request; chỉ huỷ khi: người dùng bấm Dừng, xoá chat, hoặc đăng xuất/hết phiên.
 */

const AGENT_STEP_DEFS = [
    { id: "think", label: "Suy nghĩ" },
    { id: "retrieve", label: "Tìm tài liệu" },
    { id: "read", label: "Đọc đoạn trích" },
    { id: "answer", label: "Trả lời" },
];

const TRACE_STAGE_LOGS = [
    null,
    [
        { tag: "Skill", text: "Đang lấy skill và ngữ cảnh hội thoại..." },
        {
            tag: "Retriever",
            text: "Đang tìm tài liệu liên quan trong các nguồn đã chọn...",
        },
    ],
    [
        {
            tag: "Grader",
            text: "Đang chấm điểm từng đoạn tài liệu để lọc nguồn phù hợp...",
        },
    ],
    [{ tag: "LLM", text: "Đang soạn câu trả lời từ ngữ cảnh đã chọn..." }],
];

const buildFinishedSteps = (trace, totalDurationMs) => {
    const stageTimes = trace?.stageTimes || [0];
    return AGENT_STEP_DEFS.map((def, index) => {
        const begin = stageTimes[index] ?? totalDurationMs;
        const end = stageTimes[index + 1] ?? totalDurationMs;
        return {
            ...def,
            status: "done",
            durationMs: Math.max(0, end - begin),
        };
    });
};

const friendlyErrorMessage = (err) => {
    const status = err?.status;
    const raw = String(err?.message || "");
    if (status === 429 || /429|rate limit|too many/i.test(raw)) {
        return "AI đang bận vì giới hạn tần suất. Đợi vài giây rồi thử lại nhé.";
    }
    if (
        status === 502 ||
        status === 503 ||
        status === 504 ||
        /502|503|504|failed to fetch|unavailable/i.test(raw)
    ) {
        return "Máy chủ AI chưa phản hồi. Kiểm tra kết nối hoặc thử lại.";
    }
    if (status === 401 || status === 403) {
        return "Phiên đăng nhập không hợp lệ hoặc bạn không có quyền gửi câu hỏi.";
    }
    if (!raw) return "Không gửi được câu hỏi. Vui lòng thử lại.";
    return `Không gửi được câu hỏi: ${raw}`;
};

const buildSuggestionsAfterAnswer = (question = "", sources = []) => {
    const trimmed = question.trim();
    const shortQuestion =
        trimmed.length > 42
            ? `${trimmed.slice(0, 42)}…`
            : trimmed || "câu hỏi trên";
    const sourceName = (sources || [])[0]?.name;
    return [
        "Giải thích chi tiết hơn ý chính vừa nêu",
        sourceName
            ? `Đoạn nào trong ${sourceName} hỗ trợ câu trả lời này?`
            : "Cho ví dụ minh hoạ từ tài liệu",
        `Tóm tắt câu trả lời về "${shortQuestion}" trong 3 gạch đầu dòng`,
    ];
};

const EMPTY_SESSION = Object.freeze({
    notebook: null,
    sending: false,
    trace: null,
    traceByMessage: {},
    suggestions: [],
    chatError: null,
});

const ChatStreamContext = createContext(null);

export const ChatStreamProvider = ({ children }) => {
    const { showToast } = useToast();
    const [sessions, setSessions] = useState({});
    // sessionId gần nhất vừa gửi câu hỏi / đang stream — sống lâu hơn component nên
    // không mất khi Conversation unmount (đổi tab/chat) rồi mount lại.
    const [lastSessionId, setLastSessionId] = useState(null);

    // Map theo sessionId để các callback chạy nền đọc state mới nhất mà không
    // phụ thuộc vào render của component đã unmount.
    const sessionsRef = useRef({});
    sessionsRef.current = sessions;

    // AbortController theo sessionId — chỉ dùng khi Dừng / xoá chat / đăng xuất.
    const controllersRef = useRef(new Map());
    // Timer của trace theo sessionId.
    const traceTimersRef = useRef(new Map());
    // Timer tự đẩy activeStage khi đang chờ (giống hành vi cũ của Conversation).
    const traceRef = useRef(new Map());

    const patchSession = useCallback((sessionId, patch) => {
        if (!sessionId) return;
        setSessions((prev) => {
            const current = prev[sessionId] || EMPTY_SESSION;
            const next =
                typeof patch === "function"
                    ? patch(current)
                    : { ...current, ...patch };
            return { ...prev, [sessionId]: next };
        });
    }, []);

    const getSession = useCallback((sessionId) => {
        if (!sessionId) return EMPTY_SESSION;
        return sessionsRef.current[sessionId] || EMPTY_SESSION;
    }, []);

    // ------------------------------------------------------------ trace helpers
    const clearTraceTimers = useCallback((sessionId) => {
        const list = traceTimersRef.current.get(sessionId) || [];
        list.forEach((timer) => clearTimeout(timer));
        traceTimersRef.current.delete(sessionId);
        traceRef.current.delete(sessionId);
    }, []);

    const startTrace = useCallback(
        (sessionId, { tutorMode = false } = {}) => {
            clearTraceTimers(sessionId);
            const startedAt = performance.now();
            const initialLogs = [
                {
                    tag: "Agent",
                    text: "Đang kiểm tra thông tin câu hỏi...",
                    ts: 0,
                },
            ];
            if (tutorMode) {
                initialLogs.push({
                    tag: "Tutor",
                    text: "Chế độ gia sư: chuẩn bị câu hỏi gợi mở từng bước...",
                    ts: 0,
                });
            }
            const initial = {
                startedAt,
                activeStage: 0,
                stageTimes: [0],
                logs: initialLogs,
            };
            traceRef.current.set(sessionId, initial);
            patchSession(sessionId, { trace: initial });

            const timers = [350, 1100, 2000].map((delay, index) =>
                setTimeout(() => {
                    // Session có thể đã bị xoá/hết stream.
                    const prev = traceRef.current.get(sessionId);
                    if (!prev) return;
                    const elapsed = Math.round(
                        performance.now() - prev.startedAt,
                    );
                    const additions = (TRACE_STAGE_LOGS[index + 1] || []).map(
                        (entry) => ({
                            ...entry,
                            ts: elapsed,
                        }),
                    );
                    const stageTimes = [...(prev.stageTimes || [0])];
                    stageTimes[index + 1] = elapsed;
                    const next = {
                        ...prev,
                        activeStage: Math.max(prev.activeStage, index + 1),
                        stageTimes,
                        logs: [...prev.logs, ...additions],
                    };
                    traceRef.current.set(sessionId, next);
                    patchSession(sessionId, { trace: next });
                }, delay),
            );
            traceTimersRef.current.set(sessionId, timers);
        },
        [clearTraceTimers, patchSession],
    );

    // ----------------------------------------------------------- stream actions
    /**
     * Gửi câu hỏi và ghi kết quả vào state của sessionId. Hàm chạy độc lập với
     * vòng đời của component: khi Conversation unmount, promise vẫn tiếp tục,
     * response vẫn được lưu vào sessions[sessionId].
     *
     * @returns {Promise<{ok: boolean, aborted?: boolean, error?: Error}>}
     */
    const sendPrompt = useCallback(
        async (
            sessionId,
            {
                text: rawText,
                documentIds,
                provider,
                model,
                tutorMode = false,
                onSuccess,
            } = {},
        ) => {
            const text = (rawText || "").trim();
            if (!sessionId || !text) return { ok: false };
            if (sessionsRef.current[sessionId]?.sending) return { ok: false };
            setLastSessionId(sessionId);

            const current = sessionsRef.current[sessionId] || EMPTY_SESSION;
            const previousIds = new Set(
                (current.notebook?.messages || []).map((item) => item.id),
            );
            const controller = new AbortController();
            controllersRef.current.set(sessionId, controller);
            const startedAt = performance.now();

            patchSession(sessionId, {
                sending: true,
                suggestions: [],
                chatError: null,
            });
            startTrace(sessionId, { tutorMode });

            try {
                const data = await studyApi.sendMessage(sessionId, text, {
                    provider,
                    model,
                    tutorMode,
                    documentIds,
                    signal: controller.signal,
                });
                const durationMs = Math.max(
                    1,
                    Math.round(performance.now() - startedAt),
                );
                const traceSnapshot = traceRef.current.get(sessionId);
                const traceLogs = traceSnapshot?.logs || [];
                const finishedSteps = buildFinishedSteps(
                    traceSnapshot,
                    durationMs,
                );
                clearTraceTimers(sessionId);

                const nextMessages = Array.isArray(data?.messages)
                    ? data.messages
                    : [];
                const newAnswer =
                    [...nextMessages]
                        .reverse()
                        .find(
                            (item) =>
                                item.sender === "ai" &&
                                !previousIds.has(item.id),
                        ) ||
                    [...nextMessages]
                        .reverse()
                        .find((item) => item.sender === "ai");

                const nextTraceByMessage = {
                    ...(sessionsRef.current[sessionId]?.traceByMessage || {}),
                };
                if (newAnswer) {
                    const citations = newAnswer.citations || [];
                    const finalLogs = [
                        ...traceLogs,
                        {
                            tag: "Agent",
                            text:
                                citations.length > 0
                                    ? `Đã tìm được ${citations.length} đoạn nguồn phù hợp.`
                                    : "Không tìm thấy đoạn nguồn phù hợp.",
                            ts: durationMs,
                        },
                        ...citations.slice(0, 4).map((citation, index) => ({
                            tag: "Source",
                            text: `[${index + 1}] ${citation.file_name || "Tài liệu"}${citation.page != null ? ` · trang ${citation.page}` : ""}`,
                            ts: durationMs,
                        })),
                        {
                            tag: "Agent",
                            text: `Hoàn tất câu trả lời trong ${(durationMs / 1000).toFixed(1)}s.`,
                            ts: durationMs,
                        },
                    ];
                    nextTraceByMessage[newAnswer.id] = {
                        durationMs,
                        chunks: citations.length,
                        steps: finishedSteps,
                        logs: finalLogs,
                    };
                }

                patchSession(sessionId, (prev) => ({
                    ...prev,
                    notebook: data || prev.notebook,
                    trace: null,
                    traceByMessage: nextTraceByMessage,
                    suggestions: buildSuggestionsAfterAnswer(
                        text,
                        data?.sources || [],
                    ),
                    sending: false,
                    chatError: null,
                }));

                onSuccess?.(data);
                return { ok: true, data };
            } catch (err) {
                clearTraceTimers(sessionId);
                if (err?.name === "AbortError" || controller.signal.aborted) {
                    patchSession(sessionId, { trace: null, sending: false });
                    return { ok: false, aborted: true };
                }
                patchSession(sessionId, {
                    trace: null,
                    sending: false,
                    chatError: {
                        message: friendlyErrorMessage(err),
                        retryText: text,
                        retryDocIds: documentIds || [],
                        retryOptions: { provider, model, tutorMode },
                    },
                });
                return { ok: false, error: err };
            } finally {
                if (controllersRef.current.get(sessionId) === controller) {
                    controllersRef.current.delete(sessionId);
                }
            }
        },
        [clearTraceTimers, patchSession, startTrace],
    );

    /** Huỷ stream của 1 session (nút Dừng). */
    const stopSession = useCallback((sessionId) => {
        const controller = controllersRef.current.get(sessionId);
        if (!controller) return;
        controller.abort();
        controllersRef.current.delete(sessionId);
    }, []);

    /** Xoá chat: huỷ stream đang chạy và xoá state của session đó. */
    const forgetSession = useCallback(
        (sessionId) => {
            if (!sessionId) return;
            const controller = controllersRef.current.get(sessionId);
            if (controller) {
                controller.abort();
                controllersRef.current.delete(sessionId);
            }
            clearTraceTimers(sessionId);
            setSessions((prev) => {
                if (!(sessionId in prev)) return prev;
                const next = { ...prev };
                delete next[sessionId];
                return next;
            });
            setLastSessionId((prev) => (prev === sessionId ? null : prev));
        },
        [clearTraceTimers],
    );

    /** Đăng xuất / hết phiên: huỷ toàn bộ stream và xoá state. */
    const abortAll = useCallback(() => {
        controllersRef.current.forEach((controller) => {
            try {
                controller.abort();
            } catch {
                /* ignore */
            }
        });
        controllersRef.current.clear();
        traceTimersRef.current.forEach((timers) =>
            timers.forEach((t) => clearTimeout(t)),
        );
        traceTimersRef.current.clear();
        traceRef.current.clear();
        setSessions({});
        setLastSessionId(null);
    }, []);

    // Hết phiên (refresh token hết hạn) hoặc người dùng đăng xuất → huỷ stream,
    // tránh tin nhắn chạy nền sau khi đã bị đẩy về /login.
    useEffect(() => {
        const onExpired = () => abortAll();
        window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
        window.addEventListener("rag:session-cleared", onExpired);
        return () => {
            window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
            window.removeEventListener("rag:session-cleared", onExpired);
        };
    }, [abortAll]);

    // Dọn timer khi provider unmount (app đóng).
    useEffect(
        () => () => {
            controllersRef.current.forEach((controller) => controller.abort());
            controllersRef.current.clear();
            traceTimersRef.current.forEach((timers) =>
                timers.forEach((t) => clearTimeout(t)),
            );
            traceTimersRef.current.clear();
        },
        [],
    );

    const value = useMemo(
        () => ({
            sessions,
            lastSessionId,
            getSession,
            patchSession,
            sendPrompt,
            stopSession,
            forgetSession,
            abortAll,
            showToast,
        }),
        [
            sessions,
            lastSessionId,
            getSession,
            patchSession,
            sendPrompt,
            stopSession,
            forgetSession,
            abortAll,
            showToast,
        ],
    );

    return (
        <ChatStreamContext.Provider value={value}>
            {children}
        </ChatStreamContext.Provider>
    );
};

export const useChatStream = () => {
    const context = useContext(ChatStreamContext);
    if (!context) {
        throw new Error(
            "useChatStream must be used within a ChatStreamProvider",
        );
    }
    return context;
};
