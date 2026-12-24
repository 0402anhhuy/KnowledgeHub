import { useEffect, useRef } from "react";
import * as THREE from "three";
import gsap from "gsap";

const GALAXY_RADIUS = 16;

/**
 * Bảng màu theo theme của app (light / dark / pink):
 * - additive = true cho nền tối, false cho nền sáng để hạt không bị "cháy trắng".
 * - galaxy: màu 3 lớp của thiên hà (lõi → giữa → rìa).
 */
const PALETTES = {
    light: {
        background: 0xeef7f2,
        fogDensity: 0.0052,
        additive: false,
        galaxy: { core: "#065f46", mid: "#0d9488", light: "#34d399", outer: "#64748b" },
        galaxyOpacity: 0.82,
        stars: { base: "#64748b", accent: "#10b981", opacity: 0.55 },
        coreGlow: { outer: "#34d399", inner: "#a7f3d0", outerOpacity: 0.3, innerOpacity: 0.5 },
    },
    dark: {
        background: 0x050908,
        fogDensity: 0.011,
        additive: true,
        galaxy: { core: "#ecfdf5", mid: "#34d399", light: "#a7f3d0", outer: "#94a3b8" },
        galaxyOpacity: 0.95,
        stars: { base: "#ffffff", accent: "#6ee7b7", opacity: 0.72 },
        coreGlow: { outer: "#34d399", inner: "#d1fae5", outerOpacity: 0.9, innerOpacity: 0.85 },
    },
    pink: {
        background: 0xfff2f8,
        fogDensity: 0.0052,
        additive: false,
        galaxy: { core: "#831843", mid: "#db2777", light: "#f472b6", outer: "#a3758c" },
        galaxyOpacity: 0.82,
        stars: { base: "#a0808f", accent: "#db2777", opacity: 0.55 },
        coreGlow: { outer: "#f472b6", inner: "#fbcfe8", outerOpacity: 0.34, innerOpacity: 0.55 },
    },
};

const resolveTheme = () => {
    const theme = document.documentElement.dataset.theme;
    return PALETTES[theme] ? theme : "light";
};

const makeDotTexture = () => {
    const size = 64;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(
        size / 2,
        size / 2,
        0,
        size / 2,
        size / 2,
        size / 2,
    );
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.25, "rgba(255,255,255,0.85)");
    gradient.addColorStop(0.6, "rgba(255,255,255,0.18)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
};

const makeGlowTexture = () => {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(
        size / 2,
        size / 2,
        0,
        size / 2,
        size / 2,
        size / 2,
    );
    gradient.addColorStop(0, "rgba(255,255,255,0.95)");
    gradient.addColorStop(0.18, "rgba(255,255,255,0.6)");
    gradient.addColorStop(0.45, "rgba(255,255,255,0.18)");
    gradient.addColorStop(0.74, "rgba(255,255,255,0.04)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
};

/** Thiên hà xoắn ốc 3 nhánh; lưu t + brightness để đổi màu theo theme. */
const buildGalaxy = (count, dotTexture) => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const radial = new Float32Array(count);
    const brightness = new Float32Array(count);

    for (let i = 0; i < count; i += 1) {
        const radius = Math.pow(Math.random(), 0.78) * GALAXY_RADIUS + 0.25;
        const branchAngle = ((i % 3) / 3) * Math.PI * 2;
        const spinAngle = radius * 0.46;

        const randomX =
            Math.pow(Math.random(), 3) * (Math.random() < 0.5 ? 1 : -1) * 1.35;
        const randomY =
            Math.pow(Math.random(), 3) * (Math.random() < 0.5 ? 1 : -1) * 0.55;
        const randomZ =
            Math.pow(Math.random(), 3) * (Math.random() < 0.5 ? 1 : -1) * 1.35;

        const angle = branchAngle + spinAngle;
        const index = i * 3;
        positions[index] = Math.cos(angle) * radius + randomX;
        positions[index + 1] = randomY * (1 - (radius / GALAXY_RADIUS) * 0.55);
        positions[index + 2] = Math.sin(angle) * radius + randomZ;

        radial[i] = radius / GALAXY_RADIUS;
        brightness[i] = 0.55 + Math.random() * 0.45;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
        size: 0.2,
        map: dotTexture,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        sizeAttenuation: true,
    });

    return {
        geometry,
        material,
        points: new THREE.Points(geometry, material),
        radial,
        brightness,
    };
};

const paintGalaxy = (galaxy, palette) => {
    const cCore = new THREE.Color(palette.galaxy.core);
    const cMid = new THREE.Color(palette.galaxy.mid);
    const cLight = new THREE.Color(palette.galaxy.light);
    const cOuter = new THREE.Color(palette.galaxy.outer);
    const color = new THREE.Color();
    const attr = galaxy.geometry.getAttribute("color");
    const array = attr.array;

    for (let i = 0; i < galaxy.radial.length; i += 1) {
        const t = galaxy.radial[i];
        if (t < 0.3) color.copy(cCore).lerp(cMid, t / 0.3);
        else if (t < 0.72) color.copy(cMid).lerp(cLight, (t - 0.3) / 0.42);
        else color.copy(cLight).lerp(cOuter, (t - 0.72) / 0.28);
        const b = galaxy.brightness[i];
        const index = i * 3;
        array[index] = color.r * b;
        array[index + 1] = color.g * b;
        array[index + 2] = color.b * b;
    }
    attr.needsUpdate = true;
};

/** Lớp sao nền ở xa để tạo chiều sâu; cũng đổi màu theo theme. */
const buildStars = (count, dotTexture) => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const brightness = new Float32Array(count);
    const accent = new Uint8Array(count);
    const direction = new THREE.Vector3();

    for (let i = 0; i < count; i += 1) {
        direction.randomDirection();
        const radius = 55 + Math.random() * 95;
        const index = i * 3;
        positions[index] = direction.x * radius;
        positions[index + 1] = direction.y * radius * 0.7;
        positions[index + 2] = direction.z * radius;

        brightness[i] = 0.35 + Math.random() * 0.6;
        accent[i] = Math.random() < 0.2 ? 1 : 0;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
        size: 0.62,
        map: dotTexture,
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        sizeAttenuation: true,
    });

    return {
        geometry,
        material,
        points: new THREE.Points(geometry, material),
        brightness,
        accent,
    };
};

const paintStars = (stars, palette) => {
    const base = new THREE.Color(palette.stars.base);
    const accentColor = new THREE.Color(palette.stars.accent);
    const attr = stars.geometry.getAttribute("color");
    const array = attr.array;

    for (let i = 0; i < stars.brightness.length; i += 1) {
        const color = stars.accent[i] ? accentColor : base;
        const b = stars.brightness[i];
        const index = i * 3;
        array[index] = color.r * b;
        array[index + 1] = color.g * b;
        array[index + 2] = color.b * b;
    }
    attr.needsUpdate = true;
};

/**
 * Canvas 3D của "Vũ trụ tri thức": thiên hà xoắn ốc 3 nhánh + lõi phát sáng +
 * sao nền; màu đổi theo theme (light / dark / pink). GSAP lo intro và tilt theo
 * chuột; tạm dừng khi tab ẩn hoặc khung ra khỏi màn hình; dispose toàn bộ tài
 * nguyên khi unmount.
 */
const KnowledgeUniverseCanvas = ({ theme: themeProp, onError }) => {
    const canvasRef = useRef(null);
    const onErrorRef = useRef(onError);
    const applyThemeRef = useRef(null);
    const themePropRef = useRef(themeProp);
    onErrorRef.current = onError;
    themePropRef.current = themeProp;

    // Đổi theme qua ThemeContext -> đổi luôn bảng màu của cảnh 3D.
    useEffect(() => {
        if (!themeProp) return;
        applyThemeRef.current?.(themeProp);
    }, [themeProp]);

    useEffect(() => {
        const canvas = canvasRef.current;
        const host = canvas?.parentElement;
        const frame = host?.parentElement;
        if (!canvas || !host) return undefined;

        const requestedTheme = themePropRef.current;
        const initialTheme = PALETTES[requestedTheme] ? requestedTheme : resolveTheme();
        const initialPalette = PALETTES[initialTheme];

        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({
                canvas,
                antialias: true,
                alpha: false,
                powerPreference: "high-performance",
            });
        } catch {
            onErrorRef.current?.();
            return undefined;
        }

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setClearColor(initialPalette.background, 1);

        const scene = new THREE.Scene();
        scene.fog = new THREE.FogExp2(
            initialPalette.background,
            initialPalette.fogDensity,
        );

        const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 400);
        camera.position.set(0, 11, 27);
        camera.lookAt(0, 0, 0);

        const reduceMotion = Boolean(
            window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
        );
        const isMobile = Boolean(window.matchMedia?.("(max-width: 767px)").matches);

        const dotTexture = makeDotTexture();
        const glowTexture = makeGlowTexture();

        // ---- Thiên hà xoắn ốc 3 nhánh ----
        const galaxyGroup = new THREE.Group();
        galaxyGroup.position.y = 2.4;
        const galaxy = buildGalaxy(isMobile ? 6000 : 16000, dotTexture);
        galaxyGroup.add(galaxy.points);

        const coreMaterial = new THREE.SpriteMaterial({
            map: glowTexture,
            color: initialPalette.coreGlow.outer,
            transparent: true,
            opacity: initialPalette.coreGlow.outerOpacity,
            depthWrite: false,
        });
        const core = new THREE.Sprite(coreMaterial);
        core.scale.setScalar(12.5);
        galaxyGroup.add(core);

        const coreInnerMaterial = new THREE.SpriteMaterial({
            map: glowTexture,
            color: initialPalette.coreGlow.inner,
            transparent: true,
            opacity: initialPalette.coreGlow.innerOpacity,
            depthWrite: false,
        });
        const coreInner = new THREE.Sprite(coreInnerMaterial);
        coreInner.scale.setScalar(5);
        galaxyGroup.add(coreInner);

        scene.add(galaxyGroup);

        // ---- Sao nền xa ----
        const starsGroup = new THREE.Group();
        const stars = buildStars(isMobile ? 700 : 1600, dotTexture);
        starsGroup.add(stars.points);
        scene.add(starsGroup);

        // ---- Đổi màu theo theme của app ----
        const applyPalette = (theme) => {
            const palette = PALETTES[theme] || PALETTES.light;
            const blending = palette.additive
                ? THREE.AdditiveBlending
                : THREE.NormalBlending;

            renderer.setClearColor(palette.background, 1);
            scene.fog.color.setHex(palette.background);
            scene.fog.density = palette.fogDensity;

            paintGalaxy(galaxy, palette);
            galaxy.material.blending = blending;
            galaxy.material.opacity = palette.galaxyOpacity;
            galaxy.material.needsUpdate = true;

            paintStars(stars, palette);
            stars.material.blending = blending;
            stars.material.opacity = palette.stars.opacity;
            stars.material.needsUpdate = true;

            coreMaterial.color.set(palette.coreGlow.outer);
            coreMaterial.opacity = palette.coreGlow.outerOpacity;
            coreMaterial.blending = blending;
            coreMaterial.needsUpdate = true;

            coreInnerMaterial.color.set(palette.coreGlow.inner);
            coreInnerMaterial.opacity = palette.coreGlow.innerOpacity;
            coreInnerMaterial.blending = blending;
            coreInnerMaterial.needsUpdate = true;
        };

        // ---- GSAP state: intro + tilt theo chuột ----
        const anim = { intro: reduceMotion ? 1 : 0, rotate: reduceMotion ? 1 : 0 };
        const tilt = { x: 0, y: 0 };

        const applyScene = (dt) => {
            galaxyGroup.rotation.y += dt * 0.052 * anim.rotate;
            starsGroup.rotation.y -= dt * 0.008 * anim.rotate;

            const scale = 0.88 + anim.intro * 0.12;
            galaxyGroup.scale.setScalar(scale);
            starsGroup.scale.setScalar(0.94 + anim.intro * 0.06);

            camera.position.x = tilt.x * 4.4;
            camera.position.y = 11 - tilt.y * 2.8;
            camera.position.z = 27;
            camera.lookAt(0, 0, 0);
        };

        const renderScene = () => renderer.render(scene, camera);

        // ---- Vòng lặp render, tạm dừng khi ẩn tab / ngoài màn hình ----
        let rafId = 0;
        let lastTime = 0;
        let inView = true;
        let pageVisible = !document.hidden;

        const frameLoop = (now) => {
            rafId = 0;
            if (!inView || !pageVisible) return;
            const dt = Math.min((now - lastTime) / 1000, 0.05);
            lastTime = now;
            applyScene(dt);
            renderScene();
            rafId = window.requestAnimationFrame(frameLoop);
        };

        const startLoop = () => {
            if (reduceMotion || rafId || !inView || !pageVisible) return;
            lastTime = performance.now();
            rafId = window.requestAnimationFrame(frameLoop);
        };

        const stopLoop = () => {
            if (rafId) window.cancelAnimationFrame(rafId);
            rafId = 0;
        };

        const resize = () => {
            const rect = host.getBoundingClientRect();
            const width = Math.max(1, Math.round(rect.width));
            const height = Math.max(1, Math.round(rect.height));
            renderer.setSize(width, height, false);
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
            if (reduceMotion || !rafId) {
                applyScene(0);
                renderScene();
            }
        };

        const resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(host);

        const intersectionObserver = new IntersectionObserver(
            (entries) => {
                inView = Boolean(entries[0]?.isIntersecting);
                if (inView) startLoop();
                else stopLoop();
            },
            { threshold: 0.01 },
        );
        intersectionObserver.observe(host);

        const onVisibilityChange = () => {
            pageVisible = !document.hidden;
            if (pageVisible) startLoop();
            else stopLoop();
        };
        document.addEventListener("visibilitychange", onVisibilityChange);

        const themeObserver = new MutationObserver(() => {
            applyPalette(resolveTheme());
            applyScene(0);
            renderScene();
        });
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["data-theme"],
        });

        applyThemeRef.current = (nextTheme) => {
            const theme = PALETTES[nextTheme] ? nextTheme : resolveTheme();
            applyPalette(theme);
            applyScene(0);
            renderScene();
        };

        // ---- Tilt nhẹ theo chuột (nghe trên khung cha vì canvas không nhận click) ----
        const pointerTarget = frame || host;
        const onPointerMove = (event) => {
            const rect = pointerTarget.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const nx = Math.max(
                -1,
                Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1),
            );
            const ny = Math.max(
                -1,
                Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1),
            );
            gsap.to(tilt, {
                x: nx,
                y: ny,
                duration: 1.1,
                ease: "power3.out",
                overwrite: true,
            });
        };
        const onPointerLeave = () => {
            gsap.to(tilt, {
                x: 0,
                y: 0,
                duration: 1.4,
                ease: "power3.out",
                overwrite: true,
            });
        };

        applyPalette(initialTheme);
        resize();

        if (reduceMotion) {
            canvas.style.opacity = "1";
            applyScene(0);
            renderScene();
        } else {
            pointerTarget.addEventListener("pointermove", onPointerMove);
            pointerTarget.addEventListener("pointerleave", onPointerLeave);
            gsap.fromTo(
                canvas,
                { opacity: 0 },
                { opacity: 1, duration: 1.1, ease: "power2.out" },
            );
            gsap.to(anim, { intro: 1, duration: 1.7, ease: "power3.out" });
            gsap.to(anim, { rotate: 1, duration: 1.2, ease: "power2.out" });
            startLoop();
        }

        return () => {
            stopLoop();
            applyThemeRef.current = null;
            resizeObserver.disconnect();
            intersectionObserver.disconnect();
            themeObserver.disconnect();
            document.removeEventListener("visibilitychange", onVisibilityChange);
            pointerTarget.removeEventListener("pointermove", onPointerMove);
            pointerTarget.removeEventListener("pointerleave", onPointerLeave);
            gsap.killTweensOf(anim);
            gsap.killTweensOf(tilt);
            gsap.killTweensOf(canvas);

            galaxy.geometry.dispose();
            galaxy.material.dispose();
            stars.geometry.dispose();
            stars.material.dispose();
            coreMaterial.dispose();
            coreInnerMaterial.dispose();
            dotTexture.dispose();
            glowTexture.dispose();
            renderer.dispose();
        };
    }, []);

    return <canvas ref={canvasRef} className="ku-canvas" aria-hidden="true" />;
};

export default KnowledgeUniverseCanvas;
