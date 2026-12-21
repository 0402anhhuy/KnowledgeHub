import { useCallback, useEffect, useRef, useState } from "react";
import { Document as PdfDocument, Page as PdfPage, pdfjs } from "react-pdf";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { ChevronLeft, ChevronRight, FileWarning, Loader2, Table2 } from "lucide-react";
import {
    parsePresentation,
    parseSpreadsheet,
    renderDocxBlob,
} from "@/features/chatbox/documents/helpers/preview.js";
import PptxSlideViewer from "@/features/chatbox/documents/components/PptxSlideViewer.jsx";
import PreviewErrorBoundary from "@/features/chatbox/documents/components/PreviewErrorBoundary.jsx";
import "@/features/chatbox/documents/Documents.css";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const Loading = ({ label }) => (
    <div className="docs-loading-placeholder">
        <Loader2 size={24} className="spin-animate" />
        <span>{label}</span>
    </div>
);

const StageError = ({ title, message }) => (
    <div className="office-preview-empty">
        <FileWarning size={30} />
        <strong>{title}</strong>
        <span>{message}</span>
    </div>
);

/**
 * Khung xem tài liệu Office/PDF dùng chung logic của tab Documents
 * (Academy Hub): PDF lật từng trang, Word render trang giấy, Excel xem bảng
 * tính, PPTX dựng lại đúng layout slide. Nhận Blob hoặc data URL base64.
 */
const DocumentPreviewStage = ({ kind, source, zoom = 100 }) => {
    const viewportRef = useRef(null);
    const docxRef = useRef(null);

    const [loaded, setLoaded] = useState({ blob: null, source: null });
    const [sourceError, setSourceError] = useState("");
    const blob = loaded.blob;
    // Chỉ dùng blob khi nó được tạo từ đúng source hiện tại, tránh parse nhầm
    // nội dung file trước đó trong lúc file mới đang tải.
    const blobReady = Boolean(blob) && loaded.source === source;

    const [pdfUrl, setPdfUrl] = useState("");
    const [pdfNumPages, setPdfNumPages] = useState(0);
    const [pdfPage, setPdfPage] = useState(1);
    const [pdfError, setPdfError] = useState("");

    const [docxLoading, setDocxLoading] = useState(false);
    const [docxError, setDocxError] = useState("");
    const [docxPageCount, setDocxPageCount] = useState(0);
    const [docxPage, setDocxPage] = useState(1);

    const [sheetLoading, setSheetLoading] = useState(false);
    const [sheetError, setSheetError] = useState("");
    const [sheets, setSheets] = useState([]);
    const [activeSheetName, setActiveSheetName] = useState("");

    const [slideLoading, setSlideLoading] = useState(false);
    const [slideError, setSlideError] = useState("");
    const [slides, setSlides] = useState([]);
    const [slideSize, setSlideSize] = useState({
        width: 12192000,
        height: 6858000,
        widthInPoints: 960,
    });
    const [slideIndex, setSlideIndex] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setLoaded({ blob: null, source: null });
        setSourceError("");
        setPdfUrl("");
        setPdfNumPages(0);
        setPdfPage(1);
        setPdfError("");
        setDocxLoading(false);
        setDocxError("");
        setDocxPageCount(0);
        setDocxPage(1);
        setSheetLoading(false);
        setSheetError("");
        setSheets([]);
        setActiveSheetName("");
        setSlideLoading(false);
        setSlideError("");
        setSlides([]);
        setSlideIndex(0);
        viewportRef.current?.scrollTo({ top: 0 });
        if (!source || !kind) return undefined;

        const normalize =
            typeof source === "string"
                ? fetch(source).then((response) => response.blob())
                : Promise.resolve(source);
        normalize
            .then((nextBlob) => {
                if (!cancelled) setLoaded({ blob: nextBlob, source });
            })
            .catch((error) => {
                if (!cancelled) {
                    setSourceError(error?.message || "Unable to read this file.");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [source, kind]);

    useEffect(() => {
        if (kind !== "pdf" || !blobReady) return undefined;
        let cancelled = false;
        let objectUrl = "";
        setPdfUrl("");
        setPdfNumPages(0);
        setPdfPage(1);
        setPdfError("");

        // Chặn sớm file .pdf bị hỏng (ví dụ bản cũ từng lưu dạng text):
        // react-pdf sẽ ném InvalidPDFException làm sập cả cây component.
        blob.slice(0, 1024)
            .text()
            .then((head) => {
                if (cancelled) return;
                if (!head.includes("%PDF-")) {
                    setPdfError(
                        "This file is not a valid PDF (it may have been corrupted by an old upload). Upload the original file again.",
                    );
                    return;
                }
                objectUrl = URL.createObjectURL(blob);
                setPdfUrl(objectUrl);
            })
            .catch((error) => {
                if (!cancelled) {
                    setPdfError(error?.message || "Unable to read this PDF.");
                }
            });

        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [blob, blobReady, kind]);

    useEffect(() => {
        if (!blobReady) return undefined;
        let cancelled = false;

        if (kind === "word") {
            setDocxLoading(true);
            setDocxError("");
            setDocxPageCount(0);
            setDocxPage(1);
            renderDocxBlob(blob, docxRef.current)
                .then((pageCount) => {
                    if (!cancelled) setDocxPageCount(pageCount || 1);
                })
                .catch((error) => {
                    if (!cancelled) {
                        setDocxError(error?.message || "Unable to read this document.");
                    }
                })
                .finally(() => {
                    if (!cancelled) setDocxLoading(false);
                });
        }

        if (kind === "excel") {
            setSheetLoading(true);
            setSheetError("");
            setSheets([]);
            parseSpreadsheet(blob)
                .then((list) => {
                    if (cancelled) return;
                    setSheets(list || []);
                    setActiveSheetName(list?.[0]?.name || "");
                })
                .catch((error) => {
                    if (!cancelled) {
                        setSheetError(error?.message || "Unable to read this spreadsheet.");
                    }
                })
                .finally(() => {
                    if (!cancelled) setSheetLoading(false);
                });
        }

        if (kind === "slides") {
            setSlideLoading(true);
            setSlideError("");
            setSlides([]);
            setSlideIndex(0);
            parsePresentation(blob)
                .then((presentation) => {
                    if (cancelled) return;
                    setSlides(presentation.slides || []);
                    setSlideSize({
                        width: presentation.width,
                        height: presentation.height,
                        widthInPoints: presentation.widthInPoints,
                    });
                })
                .catch((error) => {
                    if (!cancelled) {
                        setSlideError(error?.message || "Unable to read this presentation.");
                    }
                })
                .finally(() => {
                    if (!cancelled) setSlideLoading(false);
                });
        }

        return () => {
            cancelled = true;
        };
    }, [blob, blobReady, kind]);

    // Trang/slide đang xem (gần mép trên viewport nhất) để hiện badge "Page x / y".
    const handleViewportScroll = useCallback(() => {
        const scroller = viewportRef.current;
        if (!scroller) return;
        const isSlides = kind === "slides";
        if (kind !== "word" && !isSlides) return;
        const pages = Array.from(
            scroller.querySelectorAll(
                isSlides
                    ? ".slides-page[data-slide-index]"
                    : ".docx-render-container .docx",
            ),
        );
        if (!pages.length) return;
        const anchor = scroller.getBoundingClientRect().top + (isSlides ? 60 : 90);
        let bestIndex = 0;
        let bestDistance = Number.POSITIVE_INFINITY;
        pages.forEach((page, index) => {
            const rect = page.getBoundingClientRect();
            const distance =
                rect.top > anchor
                    ? rect.top - anchor
                    : rect.bottom < anchor
                      ? anchor - rect.bottom + (isSlides ? 600 : 1200)
                      : 0;
            if (distance < bestDistance) {
                bestDistance = distance;
                bestIndex = index;
            }
        });
        if (isSlides) {
            setSlideIndex(bestIndex);
        } else {
            setDocxPage(bestIndex + 1);
        }
    }, [kind]);

    const activeSheet =
        sheets.find((sheet) => sheet.name === activeSheetName) || sheets[0];

    const pageLabel =
        kind === "pdf" && pdfNumPages
            ? `Page ${pdfPage} / ${pdfNumPages}`
            : kind === "word" && docxPageCount
              ? `Page ${docxPage} / ${docxPageCount}`
              : kind === "slides" && slides.length
                ? `Page ${Math.min(slideIndex + 1, slides.length)} / ${slides.length}`
                : "";

    const stageClass =
        kind === "pdf"
            ? "stage-pdf"
            : kind === "excel"
              ? "stage-excel"
              : "stage-office";

    return (
        <div className="doc-viewer-frame">
            <div
                ref={viewportRef}
                className={`preview-scroll-viewport viewer-${kind || "binary"}`}
                onScroll={handleViewportScroll}
            >
                <div className={`doc-viewer-stage ${stageClass}`}>
                    {sourceError && (
                        <StageError
                            title="Unable to read this file"
                            message={sourceError}
                        />
                    )}

                    {!sourceError && kind === "pdf" && (
                        <div className="pdf-viewer-shell">
                            {pdfError ? (
                                <StageError
                                    title="PDF preview unavailable"
                                    message={pdfError}
                                />
                            ) : pdfUrl ? (
                                <PreviewErrorBoundary
                                    key={pdfUrl}
                                    fallback={
                                        <StageError
                                            title="PDF preview unavailable"
                                            message="This PDF could not be rendered. Upload the original file again."
                                        />
                                    }
                                >
                                    <PdfDocument
                                        file={pdfUrl}
                                        className="pdf-document"
                                        suspense={false}
                                        error={
                                            <StageError
                                                title="PDF preview unavailable"
                                                message="This PDF could not be rendered. Upload the original file again."
                                            />
                                        }
                                        onLoadSuccess={({ numPages }) => {
                                            setPdfNumPages(numPages);
                                            setPdfPage((prev) =>
                                                Math.min(Math.max(1, prev), numPages),
                                            );
                                        }}
                                        onLoadError={(error) => {
                                            setPdfError(
                                                error?.message ||
                                                    "Unable to render this PDF.",
                                            );
                                        }}
                                        loading={<Loading label="Opening PDF..." />}
                                    >
                                        <PdfPage
                                            pageNumber={pdfPage}
                                            scale={(zoom / 100) * 1.25}
                                            className="pdf-page"
                                            loading=""
                                            renderAnnotationLayer={false}
                                        />
                                    </PdfDocument>
                                </PreviewErrorBoundary>
                            ) : (
                                <Loading label="Opening PDF..." />
                            )}
                        </div>
                    )}

                    {!sourceError && kind === "word" && (
                        <div className="docx-surface">
                            <div
                                className="docx-outer-wrapper"
                                style={{
                                    transform: `scale(${zoom / 100})`,
                                    transformOrigin: "top center",
                                }}
                            >
                                {docxLoading && (
                                    <Loading label="Opening Word document..." />
                                )}
                                {docxError ? (
                                    <StageError
                                        title="Word preview unavailable"
                                        message={docxError}
                                    />
                                ) : (
                                    <div
                                        ref={docxRef}
                                        className="docx-render-container"
                                        style={{
                                            display: docxLoading ? "none" : "block",
                                        }}
                                    />
                                )}
                            </div>
                        </div>
                    )}

                    {!sourceError && kind === "excel" && (
                        <div className="office-preview-shell force-light">
                            {sheetLoading ? (
                                <Loading label="Opening spreadsheet..." />
                            ) : sheetError ? (
                                <StageError
                                    title="Spreadsheet preview unavailable"
                                    message={sheetError}
                                />
                            ) : (
                                <div className="spreadsheet-preview">
                                    <div className="office-preview-heading">
                                        <div>
                                            <span className="office-preview-kicker">
                                                <Table2 size={13} /> Spreadsheet preview
                                            </span>
                                            <strong>
                                                {sheets.length} sheet
                                                {sheets.length === 1 ? "" : "s"}
                                            </strong>
                                        </div>
                                        <span className="office-preview-note">
                                            Showing up to 200 rows
                                        </span>
                                    </div>
                                    <div className="spreadsheet-tabs">
                                        {sheets.map((sheet) => (
                                            <button
                                                key={sheet.name}
                                                type="button"
                                                className={
                                                    activeSheet?.name === sheet.name
                                                        ? "active"
                                                        : ""
                                                }
                                                onClick={() =>
                                                    setActiveSheetName(sheet.name)
                                                }
                                            >
                                                {sheet.name}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="spreadsheet-table-viewport">
                                        {activeSheet?.rows?.length ? (
                                            <table className="spreadsheet-table">
                                                <thead>
                                                    <tr>
                                                        <th className="row-number-cell">
                                                            #
                                                        </th>
                                                        {activeSheet.rows[0].map(
                                                            (cell, index) => (
                                                                <th key={`head-${index}`}>
                                                                    {cell ||
                                                                        `Column ${index + 1}`}
                                                                </th>
                                                            ),
                                                        )}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {activeSheet.rows
                                                        .slice(1)
                                                        .map((row, rowIndex) => (
                                                            <tr key={`row-${rowIndex}`}>
                                                                <td className="row-number-cell">
                                                                    {rowIndex + 1}
                                                                </td>
                                                                {activeSheet.rows[0].map(
                                                                    (_, columnIndex) => (
                                                                        <td
                                                                            key={`cell-${rowIndex}-${columnIndex}`}
                                                                        >
                                                                            {row[columnIndex] !==
                                                                            undefined
                                                                                ? String(
                                                                                      row[
                                                                                          columnIndex
                                                                                      ],
                                                                                  )
                                                                                : ""}
                                                                        </td>
                                                                    ),
                                                                )}
                                                            </tr>
                                                        ))}
                                                </tbody>
                                            </table>
                                        ) : (
                                            <div className="office-preview-empty">
                                                <span>This sheet is empty.</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {!sourceError && kind === "slides" && (
                        <div className="office-preview-shell slides-shell">
                            {slideLoading ? (
                                <Loading label="Opening presentation..." />
                            ) : slideError ? (
                                <StageError
                                    title="Presentation preview unavailable"
                                    message={slideError}
                                />
                            ) : slides.length ? (
                                <PptxSlideViewer
                                    slides={slides}
                                    size={slideSize}
                                />
                            ) : (
                                <div className="office-preview-empty">
                                    <span>No slides found in this presentation.</span>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {pageLabel && <div className="viewer-page-badge">{pageLabel}</div>}

            {kind === "pdf" && pdfNumPages > 1 && (
                <div className="viewer-nav-floating">
                    <button
                        type="button"
                        disabled={pdfPage <= 1}
                        onClick={() => setPdfPage((prev) => Math.max(1, prev - 1))}
                        title="Previous page"
                    >
                        <ChevronLeft size={14} />
                    </button>
                    <span>
                        {pdfPage} / {pdfNumPages}
                    </span>
                    <button
                        type="button"
                        disabled={pdfPage >= pdfNumPages}
                        onClick={() =>
                            setPdfPage((prev) => Math.min(pdfNumPages, prev + 1))
                        }
                        title="Next page"
                    >
                        <ChevronRight size={14} />
                    </button>
                </div>
            )}
        </div>
    );
};

export default DocumentPreviewStage;
