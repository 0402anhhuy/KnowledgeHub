import { ArrowRight, FileText, Plus } from "lucide-react";
import { formatRelativeTime } from "../homeData.js";
import { BlockError, BlockSkeleton, HomeSpinner } from "./HomeBits.jsx";

const CARD_TONES = ["blue", "violet", "green"];

const ContinueLearning = ({
    chats = [],
    loading = false,
    error = "",
    onRetry,
    onNewChat,
    onOpenChat,
    onViewAll,
    creatingChat = false,
}) => (
    <section className="home-section" aria-labelledby="home-continue-title">
        <div className="home-section-head">
            <h2 id="home-continue-title">Tiếp tục học</h2>
            <button type="button" className="home-link-btn" onClick={onViewAll}>
                <span>Xem tất cả</span>
                <ArrowRight size={14} aria-hidden="true" />
            </button>
        </div>

        {loading && <BlockSkeleton variant="cards" count={3} />}

        {!loading && error && (
            <BlockError message={error} onRetry={onRetry} />
        )}

        {!loading && !error && (
            <div className="home-chat-grid">
                <button
                    type="button"
                    className="home-chat-card home-chat-card--new"
                    onClick={onNewChat}
                    disabled={creatingChat}
                >
                    <span className="home-card-icon home-tone--neutral" aria-hidden="true">
                        {creatingChat ? <HomeSpinner size={18} /> : <Plus size={18} />}
                    </span>
                    <span className="home-chat-card-copy">
                        <strong>Chat mới</strong>
                        <small>Bắt đầu trò chuyện với tài liệu của bạn</small>
                    </span>
                </button>

                {chats.slice(0, 3).map((chat, index) => (
                    <button
                        key={chat.id}
                        type="button"
                        className="home-chat-card"
                        onClick={() => onOpenChat(chat)}
                    >
                        <span
                            className={`home-card-icon home-tone--${
                                CARD_TONES[index % CARD_TONES.length]
                            }`}
                            aria-hidden="true"
                        >
                            <FileText size={18} />
                        </span>
                        <span className="home-chat-card-copy">
                            <strong title={chat.title}>{chat.title}</strong>
                            <small>
                                <span>{chat.sourceCount} nguồn</span>
                                <i aria-hidden="true">·</i>
                                <span>{formatRelativeTime(chat.updatedAt)}</span>
                            </small>
                        </span>
                    </button>
                ))}
            </div>
        )}
    </section>
);

export default ContinueLearning;
