import { useCallback, useEffect, useRef, useState } from "react";
import { Cpu, Send, Sparkles } from "lucide-react";
import CustomSelector from "@/components/selector/CustomSelector.jsx";
import { HomeSpinner } from "./HomeBits.jsx";
import KnowledgeUniverse from "./KnowledgeUniverse.jsx";

/**
 * Hỏi nhanh — điểm nhấn của Homepage: gõ câu hỏi, chọn model, gửi.
 * Enter gửi, Shift+Enter xuống dòng. Gửi xong HomePage tạo chat mới + chuyển /chat.
 * Nền "Vũ trụ tri thức" (three.js, lazy load) nằm sau nội dung, không chặn click.
 */
const QUICK_ASK_DRAFT_KEY = "rag:home-quick-ask-draft";

const readDraft = () => {
    try {
        return window.sessionStorage.getItem(QUICK_ASK_DRAFT_KEY) || "";
    } catch {
        return "";
    }
};

const QuickAskCard = ({ models = [], onSend }) => {
    // Giữ nháp câu hỏi qua các lần rời/mở lại trang Home (trang giờ được lazy + unmount).
    const [text, setText] = useState(readDraft);
    const [modelValue, setModelValue] = useState("auto");
    const [sending, setSending] = useState(false);
    const textareaRef = useRef(null);

    useEffect(() => {
        try {
            if (text) window.sessionStorage.setItem(QUICK_ASK_DRAFT_KEY, text);
            else window.sessionStorage.removeItem(QUICK_ASK_DRAFT_KEY);
        } catch {
            // sessionStorage có thể bị chặn; nháp chỉ sống trong lần mount hiện tại.
        }
    }, [text]);

    useEffect(() => {
        setModelValue((prev) =>
            prev && prev !== "auto" && models.some((item) => item.value === prev)
                ? prev
                : "auto",
        );
    }, [models]);

    const modelOptions = [
        { value: "auto", label: "Auto model", icon: <Sparkles size={13} /> },
        ...models,
    ];

    const submit = useCallback(async () => {
        const prompt = text.trim();
        if (!prompt || sending) return;
        setSending(true);
        try {
            const ok = await onSend(prompt, modelValue);
            if (ok) setText("");
        } finally {
            setSending(false);
        }
    }, [modelValue, onSend, sending, text]);

    const canSend = text.trim().length > 0 && !sending;

    return (
        <section className="home-ask-section" aria-labelledby="home-ask-title">
            <div className="home-ask home-ask--universe">
                <KnowledgeUniverse />
                <div className="home-ask-content">
                    <h2 id="home-ask-title" className="home-ask-title">
                        Hỏi nhanh
                    </h2>

                    <form
                        className="home-ask-form"
                        onSubmit={(event) => {
                            event.preventDefault();
                            submit();
                        }}
                    >
                        <label htmlFor="home-quick-ask-input" className="home-sr-only">
                            Hỏi AI Tutor
                        </label>
                        <div className="home-ask-composer">
                            <textarea
                                ref={textareaRef}
                                id="home-quick-ask-input"
                                className="home-ask-input"
                                rows={2}
                                value={text}
                                placeholder="Hỏi AI Tutor… Gõ @ để chọn tài liệu, $ để chọn công cụ Studio"
                                onChange={(event) => setText(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.nativeEvent?.isComposing) return;
                                    if (event.key === "Enter" && !event.shiftKey) {
                                        event.preventDefault();
                                        submit();
                                    }
                                }}
                                disabled={sending}
                            />

                            <div className="home-ask-controls">
                                <div className="home-ask-controls-left">
                                    <CustomSelector
                                        className="home-model-selector"
                                        options={modelOptions}
                                        value={modelValue}
                                        onChange={setModelValue}
                                        portal
                                        searchable
                                        searchPlaceholder="Tìm model..."
                                        renderPrefix={() => (
                                            <Cpu size={13} className="home-model-icon" />
                                        )}
                                    />
                                    <span className="home-ask-hotkey" aria-hidden="true">
                                        Enter để gửi · Shift+Enter xuống dòng
                                    </span>
                                </div>

                                <button
                                    type="submit"
                                    className="home-send-btn"
                                    disabled={!canSend}
                                    aria-label={sending ? "Đang gửi câu hỏi" : "Gửi câu hỏi"}
                                    title="Gửi (Enter)"
                                >
                                    {sending ? <HomeSpinner size={17} /> : <Send size={17} />}
                                </button>
                            </div>
                        </div>
                    </form>
                </div>
            </div>
        </section>
    );
};

export default QuickAskCard;
