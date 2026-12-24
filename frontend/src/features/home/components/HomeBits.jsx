import { AlertCircle, Loader2, RotateCcw } from "lucide-react";

/** Vòng xoay nhỏ dùng cho trạng thái đang xử lý trong các nút Homepage. */
export const HomeSpinner = ({ size = 16 }) => (
    <Loader2 size={size} className="home-spin" aria-hidden="true" />
);

/** Báo lỗi trong đúng khối đó, kèm nút "Thử lại" — các khối khác vẫn dùng bình thường. */
export const BlockError = ({ message, onRetry, className = "" }) => (
    <div className={`home-block-error ${className}`.trim()} role="alert">
        <AlertCircle size={16} aria-hidden="true" />
        <span>{message || "Không tải được dữ liệu."}</span>
        {onRetry && (
            <button type="button" className="home-link-btn" onClick={onRetry}>
                <RotateCcw size={13} aria-hidden="true" />
                <span>Thử lại</span>
            </button>
        )}
    </div>
);

/** Skeleton đúng kích thước từng khối (chiều cao lấy từ class trong HomePage.css). */
export const BlockSkeleton = ({ variant = "rows", count = 3 }) => {
    if (variant === "cards") {
        return (
            <div className="home-sk-grid" aria-hidden="true">
                {Array.from({ length: count + 1 }).map((_, index) => (
                    <div key={index} className="home-sk-card" />
                ))}
            </div>
        );
    }
    if (variant === "stats") {
        return (
            <div className="home-sk-block" aria-hidden="true">
                <div className="home-sk-stat-row">
                    {Array.from({ length: 3 }).map((_, index) => (
                        <div key={index} className="home-sk-stat" />
                    ))}
                </div>
                <div className="home-sk-bar" />
                <div className="home-sk-bar home-sk-bar--short" />
            </div>
        );
    }
    if (variant === "tiles") {
        return (
            <div className="home-sk-tiles" aria-hidden="true">
                {Array.from({ length: count }).map((_, index) => (
                    <div key={index} className="home-sk-tile" />
                ))}
            </div>
        );
    }
    return (
        <div className="home-sk-rows" aria-hidden="true">
            {Array.from({ length: count }).map((_, index) => (
                <div key={index} className="home-sk-row" />
            ))}
        </div>
    );
};
