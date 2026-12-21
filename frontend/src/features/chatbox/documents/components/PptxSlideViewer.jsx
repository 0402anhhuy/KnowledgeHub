/**
 * Dựng một phần tử trên slide PowerPoint theo đúng toạ độ trong file.
 * Dùng chung cho tab Documents (Academy Hub) và viewer trong IDE (Dev Hub).
 */
const renderSlideElement = (element, index, size) => {
    const style = {
        left: `${(element.x / size.width) * 100}%`,
        top: `${(element.y / size.height) * 100}%`,
        width: `${(element.w / size.width) * 100}%`,
        height: `${(element.h / size.height) * 100}%`,
    };

    if (element.type === "image") {
        return (
            <img
                key={`slide-el-${index}`}
                className="pptx-el pptx-image"
                style={style}
                src={element.src}
                alt=""
            />
        );
    }

    if (element.type === "rect") {
        return (
            <div
                key={`slide-el-${index}`}
                className="pptx-el"
                style={{ ...style, backgroundColor: element.fill }}
            />
        );
    }

    if (element.type === "table") {
        const totalWidth = element.cols.reduce((sum, width) => sum + width, 0);
        return (
            <div
                key={`slide-el-${index}`}
                className="pptx-el pptx-table-wrap"
                style={style}
            >
                <table className="pptx-table">
                    {totalWidth > 0 && (
                        <colgroup>
                            {element.cols.map((width, colIndex) => (
                                <col
                                    key={`slide-col-${colIndex}`}
                                    style={{ width: `${(width / totalWidth) * 100}%` }}
                                />
                            ))}
                        </colgroup>
                    )}
                    <tbody>
                        {element.rows.map((row, rowIndex) => (
                            <tr key={`slide-row-${rowIndex}`}>
                                {row.map((cell, cellIndex) =>
                                    cell.hidden ? null : (
                                        <td
                                            key={`slide-cell-${rowIndex}-${cellIndex}`}
                                            colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                                            rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                                            style={{
                                                backgroundColor: cell.fill || undefined,
                                                fontWeight: cell.bold ? 600 : 400,
                                                color: cell.color || undefined,
                                            }}
                                        >
                                            {cell.text}
                                        </td>
                                    ),
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        );
    }

    return (
        <div
            key={`slide-el-${index}`}
            className="pptx-el pptx-text"
            style={{
                ...style,
                backgroundColor: element.fill || "transparent",
                justifyContent: element.anchor,
            }}
        >
            {element.paragraphs.map((paragraph, paragraphIndex) => (
                <p
                    key={`slide-p-${paragraphIndex}`}
                    style={{ textAlign: paragraph.align }}
                >
                    {paragraph.bullet && (
                        <span className="pptx-bullet">{paragraph.bullet}</span>
                    )}
                    {paragraph.items.map((item, runIndex) =>
                        item.break ? (
                            <br key={`slide-br-${runIndex}`} />
                        ) : (
                            <span
                                key={`slide-run-${runIndex}`}
                                style={{
                                    fontSize: `${(item.size / size.widthInPoints) * 100}cqw`,
                                    fontWeight: item.bold ? 700 : 400,
                                    fontStyle: item.italic ? "italic" : "normal",
                                    textDecoration: item.underline ? "underline" : "none",
                                    color: item.color || "#1f2328",
                                }}
                            >
                                {item.text}
                            </span>
                        ),
                    )}
                </p>
            ))}
        </div>
    );
};

/**
 * Trải phẳng toàn bộ slide theo chiều dọc (như các trang Word) để người dùng
 * cuộn xuống xem liên tục, thay vì lật từng slide bằng thanh điều hướng.
 * Mỗi slide là một "trang" 16:9 kèm số thứ tự; trang đang xem được tính từ
 * vị trí cuộn ở component cha.
 */
const PptxSlideViewer = ({ slides = [], size }) => {
    if (!slides.length) return null;

    return (
        <div className="slides-viewer">
            {slides.map((slide, index) => (
                <div
                    className="slides-page"
                    key={`slide-page-${index}`}
                    data-slide-index={index}
                >
                    <div
                        className="pptx-slide-canvas"
                        style={{
                            aspectRatio: `${size.width} / ${size.height}`,
                            backgroundColor: slide.background?.color || "#ffffff",
                        }}
                    >
                        {slide.background?.image && (
                            <img
                                className="pptx-slide-bg"
                                src={slide.background.image}
                                alt=""
                            />
                        )}
                        {slide.elements.map((element, elementIndex) =>
                            renderSlideElement(element, elementIndex, size),
                        )}
                    </div>
                    <span className="slides-page-number">Slide {index + 1}</span>
                </div>
            ))}
        </div>
    );
};

export default PptxSlideViewer;
