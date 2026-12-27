import { Component, Suspense } from "react";
import Spinner from "@/components/ui/Spinner.jsx";
import "@/components/ui/ChunkBoundary.css";

/**
 * Bọc một component tải lười (React.lazy):
 * - Hiện fallback khi chunk đang tải.
 * - Bắt lỗi khi chunk tải thất bại (mất mạng, deploy mới làm hash đổi) và cho
 *   người dùng thử lại bằng cách remount thành phần con.
 *
 * Dùng như:
 *   <ChunkBoundary fallback={<Spinner label="" />}>
 *     <LazyScreen />
 *   </ChunkBoundary>
 */
class ChunkBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { failed: false, attempt: 0 };
    }

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch() {
        // Không log ồn ào: lỗi chunk đã được xử lý bằng UI thân thiện bên dưới.
    }

    handleRetry = () => {
        this.setState((prev) => ({ failed: false, attempt: prev.attempt + 1 }));
    };

    render() {
        const { fallback, children, label = "Đang tải nội dung…" } = this.props;
        const { failed, attempt } = this.state;

        if (failed) {
            return (
                <div
                    className="chunk-fallback chunk-fallback--error"
                    role="alert"
                >
                    <strong>Không tải được nội dung</strong>
                    <span>Vui lòng kiểm tra kết nối mạng rồi thử lại.</span>
                    <button type="button" onClick={this.handleRetry}>
                        Thử lại
                    </button>
                </div>
            );
        }

        return (
            <Suspense
                key={attempt}
                fallback={
                    fallback ?? (
                        <div className="chunk-fallback">
                            <Spinner label="" />
                            <span>{label}</span>
                        </div>
                    )
                }
            >
                {children}
            </Suspense>
        );
    }
}

export default ChunkBoundary;
