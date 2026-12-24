import { useMemo } from "react";
import {
    FileText,
    Layers,
    ListChecks,
    Network,
    Presentation,
    Table2,
} from "lucide-react";
import { STUDIO_TOOL_DEFS } from "../homeData.js";
import { HomeSpinner } from "./HomeBits.jsx";

const TOOL_ICONS = {
    "file-text": FileText,
    layers: Layers,
    "list-checks": ListChecks,
    network: Network,
    presentation: Presentation,
    table: Table2,
};

/** Lưới 3×2 các công cụ Studio; bấm vào sẽ mở modal chọn nguồn / chat trước khi tạo. */
const StudioGrid = ({ tools = [], onPick, busyToolId = "" }) => {
    const availableById = useMemo(() => {
        const map = new Map();
        (Array.isArray(tools) ? tools : []).forEach((tool) => {
            if (tool?.id) map.set(tool.id, tool);
        });
        return map;
    }, [tools]);

    return (
        <section className="home-section" id="home-studio" aria-labelledby="home-studio-title">
            <div className="home-section-head">
                <h2 id="home-studio-title">Studio</h2>
                <span className="home-section-note">
                    Chọn công cụ, rồi chọn nguồn hoặc chat trước khi tạo
                </span>
            </div>

            <div className="home-studio-grid">
                {STUDIO_TOOL_DEFS.map((tool) => {
                    const Icon = TOOL_ICONS[tool.icon] || FileText;
                    const catalogTool = availableById.get(tool.toolId);
                    const unavailable =
                        catalogTool && catalogTool.available === false;
                    const busy = busyToolId === tool.id;
                    return (
                        <button
                            key={tool.id}
                            type="button"
                            className="home-studio-tile"
                            onClick={() => onPick?.(tool)}
                            disabled={unavailable || Boolean(busyToolId)}
                            title={
                                unavailable
                                    ? "Công cụ này chưa khả dụng trong notebook"
                                    : undefined
                            }
                        >
                            <span
                                className={`home-card-icon home-tone--${tool.tone}`}
                                aria-hidden="true"
                            >
                                {busy ? <HomeSpinner size={18} /> : <Icon size={18} />}
                            </span>
                            <span className="home-studio-tile-copy">
                                <strong>{tool.label}</strong>
                                <small>{tool.description}</small>
                            </span>
                        </button>
                    );
                })}
            </div>
        </section>
    );
};

export default StudioGrid;
