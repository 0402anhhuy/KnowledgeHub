import { useCallback, useEffect, useMemo, useState } from "react";
import {
    BookOpen,
    CheckCircle2,
    Download,
    Layers,
    Loader2,
    RotateCcw,
    Sparkles,
    X,
    XCircle,
} from "lucide-react";
import { studyApi } from "@/api";
import { useToast } from "@/context/ToastContext.jsx";

// xlsx (~400KB) chỉ tải khi người dùng bấm xuất Excel ở bảng so sánh.
const loadXlsx = () => import("xlsx");

const ModalShell = ({ open, title, eyebrow, icon, onClose, wide = false, children }) => {
    if (!open) return null;
    return (
    <div className="study-modal-backdrop" onClick={onClose}>
        <div
            className={`study-modal-card${wide ? " is-wide" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={(event) => event.stopPropagation()}
        >
            <div className="study-modal-head">
                <div className="study-modal-title">
                    <span className="study-modal-icon">{icon}</span>
                    <div>
                        {eyebrow && <small>{eyebrow}</small>}
                        <h3>{title}</h3>
                    </div>
                </div>
                <button type="button" className="study-modal-close" onClick={onClose} aria-label="Đóng">
                    <X size={16} />
                </button>
            </div>
            <div className="study-modal-body">{children}</div>
        </div>
    </div>
    );
};

const isDue = (card) => !card.learned && (!card.dueAt || new Date(card.dueAt) <= new Date());

export const FlashcardReviewModal = ({ open, workspaceId, sessionId, onClose, onChanged }) => {
    const { showToast } = useToast();
    const [cards, setCards] = useState([]);
    const [totalCards, setTotalCards] = useState(0);
    const [flipped, setFlipped] = useState(false);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");

    const loadCards = useCallback(
        async ({ allowGenerate = false } = {}) => {
            if (!workspaceId) return;
            setLoading(true);
            setMessage("");
            try {
                let all = await studyApi.listFlashcards(workspaceId, false);
                if (!Array.isArray(all)) all = [];
                if (all.length === 0 && allowGenerate && sessionId) {
                    await studyApi.generateFlashcards(sessionId);
                    all = await studyApi.listFlashcards(workspaceId, false);
                }
                setTotalCards(all.length);
                setCards(all.filter(isDue));
                setFlipped(false);
            } catch (err) {
                setMessage(err.message || "Không tải được thẻ ghi nhớ.");
            } finally {
                setLoading(false);
            }
        },
        [workspaceId, sessionId],
    );

    useEffect(() => {
        if (!open) return;
        loadCards({ allowGenerate: true });
    }, [open, loadCards]);

    const current = cards[0];

    const regenerate = async () => {
        if (!sessionId) return;
        setBusy(true);
        setMessage("");
        try {
            await studyApi.generateFlashcards(sessionId);
            await loadCards();
            onChanged?.();
            showToast("Đã tạo bộ thẻ mới từ tài liệu.", "success");
        } catch (err) {
            setMessage(err.message || "Không tạo được thẻ ghi nhớ.");
        } finally {
            setBusy(false);
        }
    };

    const review = async (rating) => {
        if (!current || busy) return;
        setBusy(true);
        try {
            await studyApi.reviewFlashcard(current.id, rating);
            setCards((prev) => prev.slice(1));
            setFlipped(false);
            onChanged?.();
        } catch (err) {
            showToast(err.message || "Không lưu được kết quả ôn tập.", "error");
        } finally {
            setBusy(false);
        }
    };

    const markLearned = async () => {
        if (!current || busy) return;
        setBusy(true);
        try {
            await studyApi.setFlashcardLearned(current.id, true);
            setCards((prev) => prev.slice(1));
            setFlipped(false);
            onChanged?.();
            showToast("Đã đánh dấu thẻ là đã học.", "success");
        } catch (err) {
            showToast(err.message || "Không cập nhật được thẻ.", "error");
        } finally {
            setBusy(false);
        }
    };

    const reviewedCount = Math.max(0, totalCards - cards.length);
    const progress = totalCards > 0 ? Math.round((reviewedCount / totalCards) * 100) : 0;

    return (
        <ModalShell
            open={open}
            title="Ôn tập thẻ ghi nhớ"
            eyebrow="Lặp lại ngắt quãng · SM-2"
            icon={<Layers size={17} />}
            onClose={onClose}
        >
            {loading ? (
                <div className="study-modal-state">
                    <Loader2 size={20} className="ws-spinner" />
                    <span>Đang chuẩn bị thẻ…</span>
                </div>
            ) : message ? (
                <div className="study-modal-state is-error">
                    <XCircle size={20} />
                    <span>{message}</span>
                    <button type="button" className="btn-study-primary" onClick={regenerate}>
                        <Sparkles size={13} /> Tạo thẻ từ tài liệu
                    </button>
                </div>
            ) : !current ? (
                <div className="study-modal-state">
                    <CheckCircle2 size={22} className="is-success" />
                    <strong>
                        {totalCards === 0 ? "Chưa có thẻ ghi nhớ nào" : "Bạn đã ôn xong các thẻ đến hạn"}
                    </strong>
                    <span>
                        {totalCards === 0
                            ? "Tạo bộ thẻ đầu tiên từ các nguồn đang bật của cuộc trò chuyện."
                            : `Tổng ${totalCards} thẻ · thẻ hay quên sẽ xuất hiện lại sớm hơn.`}
                    </span>
                    <button
                        type="button"
                        className="btn-study-primary"
                        onClick={regenerate}
                        disabled={busy || !sessionId}
                    >
                        {busy ? <Loader2 size={13} className="ws-spinner" /> : <Sparkles size={13} />}
                        Tạo thêm thẻ từ tài liệu
                    </button>
                </div>
            ) : (
                <div className="flashcard-review">
                    <div className="flashcard-progress-row">
                        <span>
                            Còn <strong>{cards.length}</strong> thẻ đến hạn
                        </span>
                        <span className="flashcard-progress-track">
                            <i style={{ width: `${progress}%` }} />
                        </span>
                        <span>{progress}%</span>
                    </div>

                    <div className={`flashcard-tile${flipped ? " is-flipped" : ""}`}>
                        <div className="flashcard-source">
                            {current.sourceFile || "Tài liệu nguồn"}
                            {current.lapses > 0 && <span>· hay quên ({current.lapses})</span>}
                        </div>
                        <div className="flashcard-face">
                            <small>Mặt trước</small>
                            <p>{current.question}</p>
                        </div>
                        {flipped ? (
                            <div className="flashcard-answer">
                                <small>Mặt sau</small>
                                <p>{current.answer}</p>
                            </div>
                        ) : (
                            <button
                                type="button"
                                className="btn-study-primary flashcard-flip-btn"
                                onClick={() => setFlipped(true)}
                            >
                                Hiện đáp án
                            </button>
                        )}
                    </div>

                    {flipped && (
                        <div className="flashcard-ratings">
                            <button
                                type="button"
                                className="rating-btn again"
                                disabled={busy}
                                onClick={() => review("again")}
                            >
                                <strong>Quên</strong>
                                <small>10 phút</small>
                            </button>
                            <button
                                type="button"
                                className="rating-btn hard"
                                disabled={busy}
                                onClick={() => review("hard")}
                            >
                                <strong>Khó</strong>
                                <small>{Math.max(1, Math.round((current.intervalDays || 1) * 1.2))} ngày</small>
                            </button>
                            <button
                                type="button"
                                className="rating-btn good"
                                disabled={busy}
                                onClick={() => review("good")}
                            >
                                <strong>Được</strong>
                                <small>Tăng khoảng cách</small>
                            </button>
                            <button
                                type="button"
                                className="rating-btn easy"
                                disabled={busy}
                                onClick={() => review("easy")}
                            >
                                <strong>Dễ</strong>
                                <small>Khoảng cách dài hơn</small>
                            </button>
                        </div>
                    )}

                    <div className="flashcard-footer-actions">
                        <button
                            type="button"
                            className="btn-study-ghost"
                            disabled={busy}
                            onClick={markLearned}
                        >
                            <CheckCircle2 size={13} /> Đánh dấu đã học
                        </button>
                        <button
                            type="button"
                            className="btn-study-ghost"
                            onClick={() => loadCards()}
                            disabled={loading || busy}
                        >
                            <RotateCcw size={13} /> Tải lại
                        </button>
                    </div>
                </div>
            )}
        </ModalShell>
    );
};

export const QuizModal = ({ open, workspaceId, sessionId, onClose, onChanged }) => {
    const [questions, setQuestions] = useState([]);
    const [answers, setAnswers] = useState({});
    const [index, setIndex] = useState(0);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [result, setResult] = useState(null);

    const loadQuiz = useCallback(async () => {
        if (!sessionId) return;
        setLoading(true);
        setError("");
        setResult(null);
        setAnswers({});
        setIndex(0);
        try {
            const list = await studyApi.generateQuiz(sessionId);
            setQuestions(Array.isArray(list) ? list : []);
        } catch (err) {
            setError(err.message || "Không tạo được bài kiểm tra.");
        } finally {
            setLoading(false);
        }
    }, [sessionId]);

    useEffect(() => {
        if (open) loadQuiz();
    }, [open, loadQuiz]);

    const current = questions[index];
    const answeredCount = Object.keys(answers).length;

    const submit = async () => {
        if (!workspaceId || busy) return;
        setBusy(true);
        try {
            const items = questions.map((question) => ({
                question: question.question,
                documentId: question.documentId,
                fileName: question.fileName,
                correct: answers[question.id] === question.correctAnswer,
                chosen: answers[question.id] || null,
                correctAnswer: question.correctAnswer,
            }));
            const progress = await studyApi.submitQuiz(workspaceId, sessionId, items);
            setResult({
                correct: items.filter((item) => item.correct).length,
                total: items.length,
                progress,
            });
            onChanged?.(progress);
        } catch (err) {
            setError(err.message || "Không nộp được bài kiểm tra.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <ModalShell
            open={open}
            title="Bài kiểm tra"
            eyebrow="Chấm điểm & chỉ ra phần yếu"
            icon={<BookOpen size={17} />}
            onClose={onClose}
            wide
        >
            {loading ? (
                <div className="study-modal-state">
                    <Loader2 size={20} className="ws-spinner" />
                    <span>Đang tạo câu hỏi từ nguồn đã chọn…</span>
                </div>
            ) : error ? (
                <div className="study-modal-state is-error">
                    <XCircle size={20} />
                    <span>{error}</span>
                    <button type="button" className="btn-study-primary" onClick={loadQuiz}>
                        <RotateCcw size={13} /> Thử lại
                    </button>
                </div>
            ) : result ? (
                <div className="quiz-result">
                    <div className="quiz-score-ring">
                        <strong>{Math.round(result.progress?.quizAverage ?? 0)}%</strong>
                        <span>điểm trung bình</span>
                    </div>
                    <p className="quiz-result-line">
                        Lượt này đúng <strong>{result.correct}/{result.total}</strong> câu. Kết quả
                        đã được lưu vào tiến độ học tập.
                    </p>
                    {result.progress?.weakAreas?.length > 0 && (
                        <div className="weak-area-list">
                            <h4>Phần cần ôn thêm</h4>
                            {result.progress.weakAreas.map((area) => (
                                <div className="weak-area-row" key={area.documentId || area.fileName}>
                                    <span>{area.fileName}</span>
                                    <span className="weak-area-meter">
                                        <i style={{ width: `${Math.min(100, area.accuracy ?? 0)}%` }} />
                                    </span>
                                    <small>
                                        {area.total > 0
                                            ? `${area.accuracy}% đúng`
                                            : `${area.flashcardLapses} lần quên thẻ`}
                                    </small>
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="quiz-actions">
                        <button type="button" className="btn-study-ghost" onClick={onClose}>
                            Đóng
                        </button>
                        <button type="button" className="btn-study-primary" onClick={loadQuiz}>
                            <RotateCcw size={13} /> Làm bài mới
                        </button>
                    </div>
                </div>
            ) : questions.length === 0 ? (
                <div className="study-modal-state">
                    <BookOpen size={20} />
                    <span>Chưa có câu hỏi nào từ các nguồn đã chọn.</span>
                </div>
            ) : (
                <div className="quiz-flow">
                    <div className="quiz-progress-row">
                        <span>
                            Câu {index + 1}/{questions.length}
                        </span>
                        <span className="flashcard-progress-track">
                            <i style={{ width: `${Math.round((answeredCount / questions.length) * 100)}%` }} />
                        </span>
                        <span>
                            {current?.fileName || "Tài liệu nguồn"}
                            {current?.page != null ? ` · trang ${current.page}` : ""}
                        </span>
                    </div>
                    <h4 className="quiz-question">{current?.question}</h4>
                    <div className="quiz-options">
                        {["A", "B", "C", "D"].map((key) => {
                            const value = current?.options?.[key];
                            if (!value) return null;
                            const selected = answers[current.id] === key;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    className={`quiz-option${selected ? " is-selected" : ""}`}
                                    onClick={() =>
                                        setAnswers((prev) => ({ ...prev, [current.id]: key }))
                                    }
                                >
                                    <span className="quiz-option-key">{key}</span>
                                    <span>{value}</span>
                                </button>
                            );
                        })}
                    </div>
                    <div className="quiz-actions">
                        <button
                            type="button"
                            className="btn-study-ghost"
                            disabled={index === 0}
                            onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
                        >
                            Câu trước
                        </button>
                        {index < questions.length - 1 ? (
                            <button
                                type="button"
                                className="btn-study-primary"
                                onClick={() => setIndex((prev) => Math.min(questions.length - 1, prev + 1))}
                            >
                                Câu tiếp
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="btn-study-primary"
                                disabled={answeredCount < questions.length || busy}
                                onClick={submit}
                            >
                                {busy ? <Loader2 size={13} className="ws-spinner" /> : null}
                                Nộp bài ({answeredCount}/{questions.length})
                            </button>
                        )}
                    </div>
                </div>
            )}
        </ModalShell>
    );
};

export const CompareTableModal = ({ open, data, onClose }) => {
    const columns = useMemo(() => (Array.isArray(data?.columns) ? data.columns : []), [data]);
    const rows = useMemo(() => (Array.isArray(data?.rows) ? data.rows : []), [data]);

    const exportExcel = async () => {
        const XLSX = await loadXlsx();
        const sheet = XLSX.utils.aoa_to_sheet([columns, ...rows]);
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, sheet, "So sánh");
        XLSX.writeFile(book, "so-sanh-tai-lieu.xlsx");
    };

    const exportCsv = () => {
        const escapeCell = (cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`;
        const csv = [columns, ...rows]
            .map((row) => row.map(escapeCell).join(","))
            .join("\r\n");
        const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "so-sanh-tai-lieu.csv";
        link.click();
        URL.revokeObjectURL(url);
    };

    if (!open) return null;
    return (
        <ModalShell
            open={open}
            title="So sánh tài liệu"
            eyebrow={`${rows.length} tiêu chí · ${columns.length} cột`}
            icon={<Layers size={17} />}
            onClose={onClose}
            wide
        >
            {columns.length === 0 ? (
                <div className="study-modal-state">Chưa có dữ liệu so sánh.</div>
            ) : (
                <>
                    <div className="compare-table-wrap">
                        <table className="compare-table">
                            <thead>
                                <tr>
                                    {columns.map((column, index) => (
                                        <th key={`${column}-${index}`}>{column}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row, rowIndex) => (
                                    <tr key={rowIndex}>
                                        {columns.map((_, cellIndex) => (
                                            <td key={cellIndex}>{row[cellIndex] || "—"}</td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <div className="quiz-actions">
                        <button type="button" className="btn-study-ghost" onClick={onClose}>
                            Đóng
                        </button>
                        <button type="button" className="btn-study-ghost" onClick={exportCsv}>
                            <Download size={13} /> Xuất CSV
                        </button>
                        <button type="button" className="btn-study-primary" onClick={exportExcel}>
                            <Download size={13} /> Xuất Excel
                        </button>
                    </div>
                </>
            )}
        </ModalShell>
    );
};
