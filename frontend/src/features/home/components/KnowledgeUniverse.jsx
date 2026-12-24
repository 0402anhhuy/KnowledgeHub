import { Component, Suspense, lazy, useState } from "react";
import { useTheme } from "@/context/ThemeContext.jsx";
import "./KnowledgeUniverse.css";

// three.js + gsap nằm trong chunk riêng, chỉ tải khi khung "Hỏi nhanh" được render.
const LazyUniverseCanvas = lazy(() => import("./KnowledgeUniverseCanvas.jsx"));

const hasWebGL = () => {
    if (typeof window === "undefined") return false;
    try {
        const canvas = document.createElement("canvas");
        return Boolean(
            window.WebGLRenderingContext &&
                (canvas.getContext("webgl2") ||
                    canvas.getContext("webgl") ||
                    canvas.getContext("experimental-webgl")),
        );
    } catch {
        return false;
    }
};

const StaticUniverse = () => <div className="ku-fallback" aria-hidden="true" />;

/** Nếu vẽ 3D gặp lỗi giữa chừng, vẫn giữ nền tĩnh để ô hỏi dùng bình thường. */
class UniverseErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { failed: false };
    }

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch() {
        // Rơi xuống nền tĩnh, không chặn UI.
    }

    render() {
        return this.state.failed ? this.props.fallback : this.props.children;
    }
}

/**
 * "Vũ trụ tri thức" — nền thiên hà xoắn ốc bằng three.js cho khung Hỏi nhanh.
 * Không chặn click (pointer-events: none), có nền tĩnh khi không WebGL.
 */
const KnowledgeUniverse = () => {
    const { theme } = useTheme();
    const [webgl] = useState(hasWebGL);
    const [failed, setFailed] = useState(false);

    if (!webgl || failed) {
        return (
            <div className="knowledge-universe">
                <StaticUniverse />
            </div>
        );
    }

    return (
        <div className="knowledge-universe" aria-hidden="true">
            <UniverseErrorBoundary fallback={<StaticUniverse />}>
                <Suspense fallback={<StaticUniverse />}>
                    <LazyUniverseCanvas theme={theme} onError={() => setFailed(true)} />
                </Suspense>
            </UniverseErrorBoundary>
        </div>
    );
};

export default KnowledgeUniverse;
