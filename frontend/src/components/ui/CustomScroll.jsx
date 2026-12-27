import { useCallback, useEffect, useRef, useState } from "react";
import "./CustomScroll.css";

/**
 * Khung cuộn có thanh cuộn **tự vẽ** (không dùng scrollbar của trình duyệt).
 *
 * - Ẩn scrollbar native, vẽ thumb bằng div bên phải khung.
 * - Kéo thumb để cuộn; ẩn khi nội dung không tràn; hiện khi hover / cuộn.
 * - Hỗ trợ chuột (wheel vẫn hoạt động vì khung vẫn là scroll container thật).
 * - Thumb và khung dùng biến CSS của app nên tự đổi theo theme.
 *
 * Dùng:
 *   <CustomScroll className="my-panel"> ...nội dung dài... </CustomScroll>
 * Kích thước khung quy định bởi class của cha (flex: 1 / height / max-height).
 */
const CustomScroll = ({ className = "", children, ...rest }) => {
    const viewportRef = useRef(null);
    const contentRef = useRef(null);

    const [metrics, setMetrics] = useState({
        scrollTop: 0,
        scrollHeight: 0,
        clientHeight: 0,
    });
    const [scrollable, setScrollable] = useState(false);
    const [dragging, setDragging] = useState(false);

    const measure = useCallback(() => {
        const el = viewportRef.current;
        if (!el) return;
        const { scrollTop, scrollHeight, clientHeight } = el;
        const overflow = scrollHeight > clientHeight + 1;
        setScrollable(overflow);
        setMetrics({ scrollTop, scrollHeight, clientHeight });
    }, []);

    useEffect(() => {
        const el = viewportRef.current;
        const content = contentRef.current;
        if (!el || !content) return undefined;

        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        ro.observe(content);

        const onScroll = () => measure();
        el.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            ro.disconnect();
            el.removeEventListener("scroll", onScroll);
        };
    }, [measure]);

    // Kéo thumb (bắt pointer window-wide để kéo nhanh không rơi).
    const onThumbPointerDown = (event) => {
        event.preventDefault();
        event.stopPropagation();
        const el = viewportRef.current;
        if (!el) return;
        const startY = event.clientY;
        const startScrollTop = el.scrollTop;
        const trackHeight =
            event.currentTarget.parentElement?.clientHeight || 1;
        const thumbElHeight =
            event.currentTarget.getBoundingClientRect().height || 1;
        const maxTrack = Math.max(1, trackHeight - thumbElHeight);
        const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);

        const onMove = (moveEvent) => {
            const delta = moveEvent.clientY - startY;
            const next = startScrollTop + (delta / maxTrack) * maxScroll;
            el.scrollTop = Math.min(maxScroll, Math.max(0, next));
        };
        const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            setDragging(false);
        };
        setDragging(true);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
    };

    // Bấm vào track (ngoài thumb) → cuộn theo trang một chiều.
    const onTrackPointerDown = (event) => {
        const el = viewportRef.current;
        if (!el) return;
        const trackRect = event.currentTarget.getBoundingClientRect();
        const clickY = event.clientY - trackRect.top;
        const thumbRatio =
            metrics.clientHeight / Math.max(1, metrics.scrollHeight);
        const thumbHeight = Math.max(24, trackRect.height * thumbRatio);
        const thumbTop =
            (metrics.scrollTop /
                Math.max(1, metrics.scrollHeight - metrics.clientHeight || 1)) *
            (trackRect.height - thumbHeight);
        const direction = clickY < thumbTop ? -1 : 1;
        el.scrollBy({
            top: direction * el.clientHeight * 0.85,
            behavior: "smooth",
        });
    };

    const thumbHeight = scrollable
        ? Math.max(
              24,
              (metrics.clientHeight / Math.max(1, metrics.scrollHeight)) * 100,
          )
        : 0;
    const maxScroll = Math.max(1, metrics.scrollHeight - metrics.clientHeight);
    const thumbTopPercent = scrollable
        ? (metrics.scrollTop / maxScroll) *
          (100 -
              (metrics.clientHeight / Math.max(1, metrics.scrollHeight)) * 100)
        : 0;

    return (
        <div
            className={`custom-scroll${dragging ? " is-dragging" : ""} ${className}`.trim()}
            {...rest}
        >
            <div
                ref={viewportRef}
                className="custom-scroll-viewport"
                tabIndex={-1}
            >
                <div ref={contentRef} className="custom-scroll-content">
                    {children}
                </div>
            </div>
            {scrollable && (
                <div
                    className="custom-scroll-track"
                    onPointerDown={onTrackPointerDown}
                    aria-hidden="true"
                >
                    <div
                        className="custom-scroll-thumb"
                        style={{
                            height: `${thumbHeight}%`,
                            transform: `translateY(${(thumbTopPercent / Math.max(0.0001, 100 - thumbHeight)) * 100}%)`,
                        }}
                        onPointerDown={onThumbPointerDown}
                    />
                </div>
            )}
        </div>
    );
};

export default CustomScroll;
