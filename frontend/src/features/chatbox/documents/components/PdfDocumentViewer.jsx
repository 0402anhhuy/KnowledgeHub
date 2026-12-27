import { useEffect, useRef, useState } from "react";
import { Document as PdfDocument, Page as PdfPage, pdfjs } from "react-pdf";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/** Số trang render mỗi bên vùng đang xem (giữ thêm để cuộn mượt). */
const PAGE_WINDOW = 1;

/**
 * Danh sách trang PDF cuộn liên tục, nhưng chỉ render canvas cho các trang
 * gần vùng đang xem (trang hiện tại ± PAGE_WINDOW). Các trang còn lại chỉ là
 * khung placeholder có chiều cao ước lượng → không vẽ hàng trăm canvas cùng
 * lúc, không tốn CPU/RAM.
 *
 * Trang đang xem được báo ngược lên qua `onPageChange` để các chức năng khác
 * (nút prev/next, badge "Page x / y") vẫn hoạt động như cũ.
 */
const PdfDocumentViewer = ({
    file,
    pageNumber,
    scale = 1.25,
    className = "",
    onDocumentLoadSuccess,
    onCurrentPageChange,
    onLoadError,
    error,
    loading,
}) => {
    const [numPages, setNumPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(() =>
        Math.max(1, pageNumber || 1),
    );
    // Kích thước trang mặc định (lấy từ tham số /MediaBox của trang đầu) để
    // mọi placeholder khớp chiều cao ngay từ đầu — tránh nhảy layout khi
    // từng trang bắt đầu render.
    const [defaultPageSize, setDefaultPageSize] = useState(null);
    const [pageSizes, setPageSizes] = useState({}); // pageNumber -> { width, height }
    // Bề rộng khung xem (viewport) để fit trang PDF vừa khung, không tràn ngang.
    const [viewportWidth, setViewportWidth] = useState(0);
    // Kích thước gốc (scale=1) của trang đầu — dùng để tính scale fit-width.
    const [basePageSize, setBasePageSize] = useState(null);
    const scrollRef = useRef(null);
    const pageRefs = useRef(new Map());
    const rafRef = useRef(0);
    const reportedPageRef = useRef(0);
    const pdfDocumentRef = useRef(null);

    // Đổi file → reset toàn bộ trạng thái trang (tránh dùng số trang/kích thước cũ).
    useEffect(() => {
        setNumPages(0);
        setPageSizes({});
        setDefaultPageSize(null);
        setBasePageSize(null);
        setCurrentPage(1);
        reportedPageRef.current = 0;
        pdfDocumentRef.current = null;
    }, [file]);

    // Theo dõi bề rộng khung xem để tính lại fit-width khi đổi kích thước.
    // Lưu ý: children của <PdfDocument> chỉ mount sau khi file load xong (numPages > 0),
    // nên effect phải phụ thuộc `numPages` để đo được khi scrollRef đã có.
    useEffect(() => {
        const root = scrollRef.current;
        if (!root) return undefined;
        // Khung xem thực = vùng chứa trang (`pdf-viewer-shell`) — đã trừ padding
        // của stage PDF, nên đây là bề rộng khả dụng cho trang.
        const scroller = root.closest(".pdf-viewer-shell") || root.parentElement || root;
        const apply = () => {
            const width = scroller.clientWidth;
            if (width > 0) setViewportWidth(width);
        };
        apply();
        const ro = new ResizeObserver(apply);
        ro.observe(scroller);
        return () => ro.disconnect();
    }, [numPages]);

    // Scale hiệu lực (fit-width):
    // - Khi zoom = 100% (parent truyền scale) → trang vừa bề ngang khung xem.
    // - Khi zoom > 100% → phóng to dựa trên mức vừa khung × hệ số zoom,
    //   nhờ vậy nút +/- vẫn có tác dụng, và không bao giờ nhỏ hơn zoom 100%.
    const fitScale = () => {
        if (!basePageSize?.width || !viewportWidth) return scale;
        const padding = 24; // chừa lề hai bên để trang không chạm mép
        const fitMax = Math.max(0.2, (viewportWidth - padding) / basePageSize.width);
        // Parent truyền scale = zoomLevel/100 * 1.25 (mặc định 100% = 1.25).
        // Với 100% ta căn fitMax; với zoom lớn hơn ta nhân theo tỷ lệ zoom.
        const zoomRatio = Math.max(1, scale / 1.25);
        return fitMax * zoomRatio;
    };
    const effectiveScale = fitScale();

    // Khi parent đổi trang (nút prev/next) → cuộn tới trang đó. Bỏ qua khi giá
    // trị đó do chính việc cuộn báo lên (tránh vòng lặp scroll ⇄ state).
    useEffect(() => {
        if (!numPages || !pageNumber) return;
        if (pageNumber === reportedPageRef.current) return;
        const clamped = Math.min(Math.max(1, pageNumber), numPages);
        const node = pageRefs.current.get(clamped);
        if (node && scrollRef.current) {
            node.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }, [pageNumber, numPages]);

    // Lắng nghe scroll của container cha (`.preview-scroll-viewport`).
    useEffect(() => {
        const root = scrollRef.current;
        if (!root) return undefined;
        const scroller =
            root.closest(".preview-scroll-viewport") ||
            document.scrollingElement ||
            document.documentElement;
        const onScroll = () => {
            if (rafRef.current) return;
            rafRef.current = window.requestAnimationFrame(() => {
                rafRef.current = 0;
                const anchor = scroller.getBoundingClientRect().top + 24;
                let best = 1;
                let bestDistance = Number.POSITIVE_INFINITY;
                pageRefs.current.forEach((node, pageIdx) => {
                    const rect = node.getBoundingClientRect();
                    const distance = Math.abs(rect.top - anchor);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        best = pageIdx;
                    }
                });
                if (best !== reportedPageRef.current) {
                    reportedPageRef.current = best;
                    setCurrentPage(best);
                    onCurrentPageChange?.(best);
                }
            });
        };
        scroller.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            scroller.removeEventListener("scroll", onScroll);
            if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
            rafRef.current = 0;
        };
    }, [numPages, onCurrentPageChange]);

    // Đo kích thước trang dầu tiên ngay khi tài liệu load xong, để placeholder
    // của mọi trang có cùng chiều cao (giữ vị trí cuộn ổn định).
    useEffect(() => {
        if (!numPages) return undefined;
        let cancelled = false;
        (async () => {
            try {
                const doc = await pdfDocumentRef.current;
                if (!doc || cancelled) return;
                const first = await doc.getPage(1);
                const base = first.getViewport({ scale: 1 });
                if (!cancelled && base?.width && base?.height) {
                    setBasePageSize({ width: base.width, height: base.height });
                }
                const viewport = first.getViewport({ scale: effectiveScale });
                if (!cancelled && viewport?.width && viewport?.height) {
                    setDefaultPageSize({ width: viewport.width, height: viewport.height });
                }
            } catch {
                // Không đo được: placeholder dùng minHeight mặc định.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [numPages, effectiveScale]);

    // Đổi scale hiệu lực (zoom/resize) → bỏ kích thước trang đã đo để đo lại.
    useEffect(() => {
        setPageSizes({});
    }, [effectiveScale]);

    const handlePageRenderSuccess = (page, pageIdx) => {
        // Ghi lại kích thước thật để placeholder các trang chưa render khớp chiều cao.
        const viewport = page?.getViewport?.({ scale: effectiveScale });
        if (viewport?.width && viewport?.height) {
            setPageSizes((prev) =>
                prev[pageIdx]
                    ? prev
                    : { ...prev, [pageIdx]: { width: viewport.width, height: viewport.height } },
            );
        }
    };

    return (
        <PdfDocument
            file={file}
            className={`pdf-document pdf-document--scroll ${className}`.trim()}
            suspense={false}
            error={error}
            onLoadSuccess={(doc) => {
                pdfDocumentRef.current = doc;
                setNumPages(doc.numPages);
                setCurrentPage((prev) => Math.min(Math.max(1, prev), doc.numPages));
                onDocumentLoadSuccess?.({ numPages: doc.numPages });
            }}
            onLoadError={onLoadError}
            loading={loading}
        >
            <div ref={scrollRef} className="pdf-scroll-viewport">
                {Array.from({ length: numPages }, (_, index) => {
                    const pageIdx = index + 1;
                    const nearView =
                        Math.abs(pageIdx - currentPage) <= PAGE_WINDOW;
                    const known = pageSizes[pageIdx] || defaultPageSize;
                    const placeholderStyle = known
                        ? { width: known.width, height: known.height }
                        : { width: "100%", minHeight: 1100 };

                    if (!nearView) {
                        return (
                            <div
                                key={pageIdx}
                                ref={(node) => {
                                    if (node) pageRefs.current.set(pageIdx, node);
                                    else pageRefs.current.delete(pageIdx);
                                }}
                                className="pdf-page pdf-page--placeholder"
                                style={placeholderStyle}
                                aria-label={`Page ${pageIdx}`}
                            />
                        );
                    }

                    return (
                        <div
                            key={pageIdx}
                            ref={(node) => {
                                if (node) pageRefs.current.set(pageIdx, node);
                                else pageRefs.current.delete(pageIdx);
                            }}
                            className="pdf-page pdf-page--active"
                        >
                            <PdfPage
                                pageNumber={pageIdx}
                                scale={effectiveScale}
                                className="pdf-page-canvas"
                                loading={
                                    <div
                                        className="pdf-page pdf-page--placeholder"
                                        style={placeholderStyle}
                                    />
                                }
                                renderAnnotationLayer={false}
                                onRenderSuccess={(page) =>
                                    handlePageRenderSuccess(page, pageIdx)
                                }
                            />
                        </div>
                    );
                })}
            </div>
        </PdfDocument>
    );
};

export default PdfDocumentViewer;
