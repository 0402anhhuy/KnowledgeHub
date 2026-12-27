import { useEffect, useRef } from "react";
import "./Snowfall.css";

/**
 * Hiệu ứng tuyết rơi (canvas) phủ kín phần tử cha — dùng cho topbar.
 * - Mật độ hạt tính theo diện tích (navbar thấp nên dùng hệ số /1400).
 * - Tự đổi màu hạt theo CSS var `--snow-rgb` của theme hiện tại.
 * - Tôn trọng prefers-reduced-motion: không chạy animation, chỉ vẽ tĩnh.
 */
const Snowfall = ({ className = "" }) => {
    const canvasRef = useRef(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const host = canvas?.parentElement;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !host || !ctx) return undefined;

        const reduceMotion = window.matchMedia?.(
            "(prefers-reduced-motion: reduce)",
        ).matches;

        let width = 1;
        let height = 1;
        let flakes = [];
        let rafId = 0;
        let last = 0;
        let snowRgb = "255, 255, 255";

        const readColor = () => {
            const value = getComputedStyle(canvas)
                .getPropertyValue("--snow-rgb")
                .trim();
            if (value) snowRgb = value;
        };

        const newFlake = (y) => ({
            x: Math.random() * width,
            y: y ?? Math.random() * height,
            r: Math.random() * 1.3 + 0.4,
            speed: Math.random() * 25 + 10,
            sway: Math.random() * 12 + 4,
            phase: Math.random() * Math.PI * 2,
            alpha: Math.random() * 0.6 + 0.3,
        });

        const draw = () => {
            ctx.clearRect(0, 0, width, height);
            ctx.fillStyle = `rgb(${snowRgb})`;
            for (const flake of flakes) {
                ctx.globalAlpha = flake.alpha;
                ctx.beginPath();
                ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.globalAlpha = 1;
        };

        const tick = (now) => {
            const dt = Math.min((now - last) / 1000, 0.05);
            last = now;
            for (const flake of flakes) {
                flake.phase += dt;
                flake.y += flake.speed * dt;
                flake.x += Math.sin(flake.phase) * flake.sway * dt;
                if (flake.y > height + 5) {
                    Object.assign(flake, newFlake(-5));
                }
            }
            draw();
            rafId = window.requestAnimationFrame(tick);
        };

        const resize = () => {
            const rect = host.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = Math.max(1, Math.round(rect.width));
            height = Math.max(1, Math.round(rect.height));
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            const count = Math.min(160, Math.max(18, Math.floor((width * height) / 1400)));
            flakes = Array.from({ length: count }, () => newFlake());
            readColor();
            draw();
        };

        const start = () => {
            if (reduceMotion || rafId) return;
            last = performance.now();
            rafId = window.requestAnimationFrame(tick);
        };

        const stop = () => {
            if (rafId) window.cancelAnimationFrame(rafId);
            rafId = 0;
        };

        // Tạm dừng vòng lặp khi tab bị ẩn để không đốt CPU vô ích.
        const onVisibilityChange = () => {
            if (document.hidden) stop();
            else start();
        };

        const resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(host);

        const themeObserver = new MutationObserver(() => {
            readColor();
            draw();
        });
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["data-theme"],
        });

        window.addEventListener("resize", resize);
        document.addEventListener("visibilitychange", onVisibilityChange);
        resize();
        if (!document.hidden) start();

        return () => {
            stop();
            window.removeEventListener("resize", resize);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            resizeObserver.disconnect();
            themeObserver.disconnect();
        };
    }, []);

    return (
        <canvas
            ref={canvasRef}
            className={`snowfall-canvas ${className}`.trim()}
            aria-hidden="true"
        />
    );
};

export default Snowfall;
