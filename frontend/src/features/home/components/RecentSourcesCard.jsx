import { ArrowRight, AudioLines, Globe, MonitorPlay } from "lucide-react";
import DocumentTypeIcon from "@/components/document-icon/DocumentTypeIcon.jsx";
import { formatShortDate } from "../homeData.js";
import { BlockError, BlockSkeleton } from "./HomeBits.jsx";

const KIND_ICONS = {
    youtube: { Icon: MonitorPlay, tone: "red" },
    web: { Icon: Globe, tone: "blue" },
    audio: { Icon: AudioLines, tone: "teal" },
};

const SourceIcon = ({ source }) => {
    const branch = KIND_ICONS[source.kind];
    if (branch) {
        const Icon = branch.Icon;
        return (
            <span
                className={`home-source-icon home-tone--${branch.tone}`}
                aria-hidden="true"
            >
                <Icon size={16} />
            </span>
        );
    }
    return (
        <span className="home-source-icon home-source-icon--doc" aria-hidden="true">
            <DocumentTypeIcon ext={source.kind} size={24} />
        </span>
    );
};

/** 4 nguồn mới thêm gần đây (documentApi.getByWorkspace, sắp xếp theo ngày tạo). */
const RecentSourcesCard = ({
    sources = [],
    loading = false,
    error = "",
    onRetry,
    onViewAll,
}) => (
    <section className="home-card" aria-labelledby="home-sources-title">
        <div className="home-card-head">
            <h2 id="home-sources-title">Nguồn mới thêm</h2>
            <button type="button" className="home-link-btn" onClick={onViewAll}>
                <span>Xem tất cả</span>
                <ArrowRight size={14} aria-hidden="true" />
            </button>
        </div>

        {loading && <BlockSkeleton variant="rows" count={4} />}

        {!loading && error && <BlockError message={error} onRetry={onRetry} />}

        {!loading && !error && sources.length === 0 && (
            <p className="home-card-empty">Chưa có nguồn nào. Thêm tài liệu hoặc dán link ở dưới.</p>
        )}

        {!loading && !error && sources.length > 0 && (
            <ul className="home-source-list">
                {sources.slice(0, 4).map((source) => (
                    <li key={source.id}>
                        <button
                            type="button"
                            className="home-source-row"
                            onClick={onViewAll}
                            title={source.name}
                        >
                            <SourceIcon source={source} />
                            <span className="home-source-copy">
                                <strong>{source.name}</strong>
                                <small>{formatShortDate(source.createdAt)}</small>
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        )}
    </section>
);

export default RecentSourcesCard;
