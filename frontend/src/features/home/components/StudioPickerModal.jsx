import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import Modal from "@/components/ui/Modal.jsx";
import CustomSelector from "@/components/selector/CustomSelector.jsx";
import { HomeSpinner } from "./HomeBits.jsx";

/**
 * Chọn nguồn tài liệu và chat trước khi tạo một công cụ Studio từ Homepage.
 * Xác nhận -> HomePage gắn nguồn đã chọn vào chat rồi gọi runStudioTool.
 */
const StudioPickerModal = ({
    open,
    tool,
    documents = [],
    sessions = [],
    busy = false,
    onClose,
    onConfirm,
}) => {
    const [selectedSessionId, setSelectedSessionId] = useState("");
    const [selectedDocIds, setSelectedDocIds] = useState(() => new Set());

    useEffect(() => {
        if (!open) return;
        setSelectedSessionId(sessions[0]?.id || "");
        setSelectedDocIds(new Set(documents.map((doc) => doc.id)));
        // Chỉ reset khi mở modal / đổi dữ liệu nền.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, tool?.id]);

    const toggleDoc = (docId) => {
        setSelectedDocIds((prev) => {
            const next = new Set(prev);
            if (next.has(docId)) next.delete(docId);
            else next.add(docId);
            return next;
        });
    };

    const sessionOptions = [
        { value: "", label: "Tạo chat mới" },
        ...sessions.map((session) => ({
            value: session.id,
            label: session.title || "Chat mới",
        })),
    ];

    const handleConfirm = () => {
        if (busy || !tool) return;
        onConfirm({
            tool,
            sessionId: selectedSessionId || null,
            documentIds: Array.from(selectedDocIds),
        });
    };

    return (
        <Modal
            isOpen={open}
            onClose={busy ? () => {} : onClose}
            title={tool ? `Tạo ${tool.label}` : "Tạo công cụ Studio"}
            subtitle="Chọn nguồn tài liệu hoặc chat để tạo trước khi chạy công cụ."
            size="md"
            footer={
                <>
                    <button
                        type="button"
                        className="home-btn home-btn--secondary"
                        onClick={onClose}
                        disabled={busy}
                    >
                        Hủy
                    </button>
                    <button
                        type="button"
                        className="home-btn home-btn--primary"
                        onClick={handleConfirm}
                        disabled={busy}
                    >
                        {busy && <HomeSpinner />}
                        <span>{busy ? "Đang tạo…" : `Tạo ${tool?.label || "công cụ"}`}</span>
                    </button>
                </>
            }
        >
            <div className="home-picker">
                <div className="home-picker-field">
                    <label htmlFor="home-studio-chat" className="home-picker-label">
                        Chat
                    </label>
                    <CustomSelector
                        className="home-picker-selector"
                        options={sessionOptions}
                        value={selectedSessionId}
                        onChange={setSelectedSessionId}
                        portal
                    />
                </div>

                <div className="home-picker-field">
                    <span className="home-picker-label">
                        Nguồn tài liệu ({selectedDocIds.size}/{documents.length})
                    </span>
                    {documents.length === 0 ? (
                        <p className="home-card-empty">
                            Chưa có nguồn nào trong notebook này. Bạn vẫn có thể tạo chat mới rồi
                            thêm nguồn sau.
                        </p>
                    ) : (
                        <ul className="home-picker-docs">
                            {documents.map((doc) => {
                                const checked = selectedDocIds.has(doc.id);
                                return (
                                    <li key={doc.id}>
                                        <label className="home-picker-doc">
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => toggleDoc(doc.id)}
                                                disabled={busy}
                                            />
                                            <span
                                                className="home-picker-check"
                                                aria-hidden="true"
                                            >
                                                {checked && <Check size={13} />}
                                            </span>
                                            <span className="home-picker-doc-name">
                                                {doc.name}
                                            </span>
                                        </label>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            </div>
        </Modal>
    );
};

export default StudioPickerModal;
