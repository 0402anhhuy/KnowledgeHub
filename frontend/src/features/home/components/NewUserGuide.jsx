import { FolderPlus, MessageSquarePlus, Sparkles } from "lucide-react";

/** Hướng dẫn 3 bước cho người dùng mới: Thêm nguồn → Đặt câu hỏi → Ôn tập bằng Studio. */
const NewUserGuide = ({ onAddSource, onFocusAsk, onOpenStudio, uploading = false }) => (
    <section className="home-card home-guide" aria-labelledby="home-guide-title">
        <div className="home-card-head">
            <h2 id="home-guide-title">Bắt đầu trong 3 bước</h2>
        </div>

        <ol className="home-guide-steps">
            <li className="home-guide-step">
                <span className="home-guide-num" aria-hidden="true">
                    1
                </span>
                <div className="home-guide-copy">
                    <strong>Thêm nguồn</strong>
                    <p>Tải lên PDF, Word, slide hoặc dán link web / YouTube.</p>
                </div>
                <button
                    type="button"
                    className="home-btn home-btn--secondary home-btn--sm"
                    onClick={onAddSource}
                    disabled={uploading}
                >
                    <FolderPlus size={14} />
                    <span>Thêm nguồn</span>
                </button>
            </li>

            <li className="home-guide-step">
                <span className="home-guide-num" aria-hidden="true">
                    2
                </span>
                <div className="home-guide-copy">
                    <strong>Đặt câu hỏi</strong>
                    <p>Hỏi AI Tutor trực tiếp trong khung Hỏi nhanh ở trên.</p>
                </div>
                <button
                    type="button"
                    className="home-btn home-btn--secondary home-btn--sm"
                    onClick={onFocusAsk}
                >
                    <MessageSquarePlus size={14} />
                    <span>Hỏi ngay</span>
                </button>
            </li>

            <li className="home-guide-step">
                <span className="home-guide-num" aria-hidden="true">
                    3
                </span>
                <div className="home-guide-copy">
                    <strong>Ôn tập bằng Studio</strong>
                    <p>Tạo thẻ ghi nhớ, bài kiểm tra và bản đồ tư duy từ nguồn của bạn.</p>
                </div>
                <button
                    type="button"
                    className="home-btn home-btn--secondary home-btn--sm"
                    onClick={onOpenStudio}
                >
                    <Sparkles size={14} />
                    <span>Mở Studio</span>
                </button>
            </li>
        </ol>
    </section>
);

export default NewUserGuide;
