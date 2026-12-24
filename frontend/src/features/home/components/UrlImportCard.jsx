import { useState } from "react";
import { Plus } from "lucide-react";
import { isValidSourceUrl } from "../homeData.js";
import { HomeSpinner } from "./HomeBits.jsx";

/**
 * Nhập tài liệu từ URL / YouTube: kiểm tra link hợp lệ trước khi gửi,
 * nút có spinner + khóa trong lúc nhập; kết quả báo bằng toast từ HomePage.
 */
const UrlImportCard = ({ onImport, importing = false }) => {
    const [url, setUrl] = useState("");
    const [touched, setTouched] = useState(false);

    const trimmed = url.trim();
    const valid = isValidSourceUrl(trimmed);
    const showError = touched && trimmed.length > 0 && !valid;
    const canSubmit = trimmed.length > 0 && valid && !importing;

    const handleSubmit = async (event) => {
        event.preventDefault();
        setTouched(true);
        if (!canSubmit) return;
        const ok = await onImport(trimmed);
        if (ok) {
            setUrl("");
            setTouched(false);
        }
    };

    return (
        <section className="home-card" aria-labelledby="home-url-title">
            <div className="home-card-head">
                <h2 id="home-url-title">Nhập từ URL / YouTube</h2>
            </div>

            <form className="home-url-form" onSubmit={handleSubmit} noValidate>
                <label htmlFor="home-url-input" className="home-sr-only">
                    Liên kết trang web hoặc YouTube
                </label>
                <div className="home-url-row">
                    <input
                        id="home-url-input"
                        type="url"
                        inputMode="url"
                        autoComplete="off"
                        className={`home-input${showError ? " is-invalid" : ""}`}
                        placeholder="https://... hoặc link YouTube"
                        value={url}
                        onChange={(event) => {
                            setUrl(event.target.value);
                            if (!touched) setTouched(true);
                        }}
                        onBlur={() => setTouched(true)}
                        disabled={importing}
                        aria-invalid={showError || undefined}
                        aria-describedby={showError ? "home-url-error" : undefined}
                    />
                    <button
                        type="submit"
                        className="home-btn home-btn--primary home-btn--sm"
                        disabled={!canSubmit}
                    >
                        {importing ? <HomeSpinner size={15} /> : <Plus size={15} />}
                        <span>{importing ? "Đang nhập…" : "Nhập"}</span>
                    </button>
                </div>
                {showError && (
                    <p id="home-url-error" className="home-field-error" role="alert">
                        Liên kết không hợp lệ. Dán link bắt đầu bằng http:// hoặc https://.
                    </p>
                )}
                <p className="home-url-hint">
                    Web lấy nội dung chính, YouTube lấy phụ đề; file ghi âm được chuyển thành văn
                    bản.
                </p>
            </form>
        </section>
    );
};

export default UrlImportCard;
