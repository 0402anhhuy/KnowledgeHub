import { Component } from "react";

/**
 * Chặn lỗi render của trình xem tài liệu (file hỏng) để không làm sập cả trang.
 * Truyền `key` khác nhau cho từng file để boundary tự reset khi mở file khác.
 */
class PreviewErrorBoundary extends Component {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    render() {
        return this.state.failed ? this.props.fallback : this.props.children;
    }
}

export default PreviewErrorBoundary;
