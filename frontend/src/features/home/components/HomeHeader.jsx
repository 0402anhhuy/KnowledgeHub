import { BookOpen, FolderPlus, MessageSquarePlus } from "lucide-react";
import { HomeSpinner } from "./HomeBits.jsx";

const HomeHeader = ({ userName, onAddSource, onNewChat, uploading, creatingChat }) => (
    <header className="home-header">
        <div className="home-header-copy">
            <span className="home-header-badge" aria-hidden="true">
                <BookOpen size={22} />
            </span>
            <div className="home-header-text">
                <h1>Chào {userName}, hôm nay học gì?</h1>
                <p>Không gian nghiên cứu, tóm tắt và hỏi đáp tài liệu thông minh</p>
            </div>
        </div>

        <div className="home-header-actions">
            <button
                type="button"
                className="home-btn home-btn--secondary"
                onClick={onAddSource}
                disabled={uploading}
            >
                {uploading ? <HomeSpinner /> : <FolderPlus size={16} />}
                <span>{uploading ? "Đang tải lên…" : "Thêm nguồn"}</span>
            </button>
            <button
                type="button"
                className="home-btn home-btn--primary"
                onClick={onNewChat}
                disabled={creatingChat}
            >
                {creatingChat ? <HomeSpinner /> : <MessageSquarePlus size={16} />}
                <span>{creatingChat ? "Đang tạo…" : "Chat mới"}</span>
            </button>
        </div>
    </header>
);

export default HomeHeader;
