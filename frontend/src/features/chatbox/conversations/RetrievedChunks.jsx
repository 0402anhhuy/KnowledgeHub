import { Layers, ChevronDown } from "lucide-react";

const formatScore = (value) => {
    if (typeof value !== "number" || Number.isNaN(value)) return "—";
    if (Math.abs(value) >= 100) return value.toFixed(0);
    return value.toFixed(3);
};

const meterWidth = (value) => {
    if (typeof value !== "number" || Number.isNaN(value)) return 0;
    return Math.max(0, Math.min(1, value)) * 100;
};

const ScoreMeter = ({ label, value, tone = "accent" }) => (
    <div className="score-meter">
        <span className="score-meter-label">{label}</span>
        <span className="score-meter-track" aria-hidden="true">
            <i style={{ width: `${meterWidth(value)}%` }} className={`tone-${tone}`} />
        </span>
        <span className="score-meter-value">{formatScore(value)}</span>
    </div>
);

/**
 * Retrieved chunks debug list for one AI answer. Each card shows the chunk
 * snippet, page and the BM25 / vector / rerank scores when available.
 */
const RetrievedChunks = ({ citations = [], activeIndex = null, onSelect }) => {
    if (!citations.length) return null;
    return (
        <ul className="retrieved-chunks" aria-label="Các đoạn đã truy xuất">
            {citations.map((citation, index) => {
                const isActive = activeIndex === index;
                return (
                    <li key={`${citation.chunk_id || citation.document_id || index}-${index}`}>
                        <button
                            type="button"
                            className={`retrieved-chunk-card${isActive ? " is-active" : ""}`}
                            onClick={() => onSelect?.(index, citation)}
                        >
                            <span className="retrieved-chunk-head">
                                <span className="retrieved-chunk-rank">[{index + 1}]</span>
                                <span className="retrieved-chunk-file">
                                    {citation.file_name || "Tài liệu"}
                                </span>
                                {citation.page != null && (
                                    <span className="retrieved-chunk-page">
                                        trang {citation.page}
                                    </span>
                                )}
                                <span className="retrieved-chunk-score">
                                    tổng {formatScore(citation.score)}
                                </span>
                            </span>
                            <span className="retrieved-chunk-snippet">
                                {citation.snippet || "(đoạn không có nội dung)"}
                            </span>
                            <span className="retrieved-chunk-meters">
                                <ScoreMeter
                                    label="BM25"
                                    value={citation.bm25_score}
                                    tone="amber"
                                />
                                <ScoreMeter
                                    label="Vector"
                                    value={citation.vector_score}
                                    tone="accent"
                                />
                                <ScoreMeter
                                    label="Rerank"
                                    value={citation.rerank_score}
                                    tone="violet"
                                />
                            </span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
};

export const RetrievedChunksToggle = ({ count, expanded, onToggle }) => (
    <button
        type="button"
        className={`btn-retrieved-toggle${expanded ? " is-open" : ""}`}
        aria-expanded={expanded}
        onClick={onToggle}
    >
        <Layers size={12} />
        <span>
            {expanded ? "Ẩn đoạn đã truy xuất" : `Xem ${count} đoạn đã truy xuất`}
        </span>
        <ChevronDown size={12} className="toggle-chevron" />
    </button>
);

export default RetrievedChunks;
