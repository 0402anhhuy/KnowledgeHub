import { useEffect, useMemo, useRef, useState } from "react";
import {
    AdditiveBlending,
    BufferGeometry,
    CanvasTexture,
    Color,
    Group,
    Line,
    LineBasicMaterial,
    Mesh,
    MeshBasicMaterial,
    PerspectiveCamera,
    Raycaster,
    Scene,
    SphereGeometry,
    Sprite,
    SpriteMaterial,
    Vector2,
    Vector3,
    WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import "./GalaxyView.css";
import {
    ChevronDown,
    Folder,
    HelpCircle,
    PanelRight,
    RefreshCw,
    Search,
} from "lucide-react";

/**
 * Galaxy — bản đồ tri thức của notebook bằng Three.js (phiên bản RAG_Hub).
 *
 * Dữ liệu lấy từ danh sách tài liệu thật của workspace: Notebook chứa các
 * Document (tài liệu), mỗi document tỏa ra các Chunk (đoạn văn bản đã tách để
 * truy xuất). Node sáng theo số kết nối, kích thước theo loại node; camera
 * orbit/zoom bằng chuột, click node tài liệu/chunk để mở tài liệu tương ứng.
 */

const COLOR_NOTEBOOK = "#5AA9FF";
const COLOR_CHUNK = "#FF4D6D";
const COLOR_EDGE = 0x7c5cff;

// Giới hạn số node Chunk mỗi tài liệu để scene không quá nặng khi có tài liệu
// rất nhiều chunk (ví dụ PDF trăm chunk).
const MAX_CHUNKS_PER_DOC = 12;
const MAX_TOTAL_CHUNKS = 360;

const hash01 = (seed) => {
    const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return value - Math.floor(value);
};

const colorForDegree = (degree) => {
    if (degree >= 30) return "#4AA8FF";
    if (degree >= 12) return "#A78BFA";
    if (degree >= 4) return "#FF7A59";
    return COLOR_CHUNK;
};

const makeDotTexture = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 96;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.22, "rgba(255,255,255,0.85)");
    gradient.addColorStop(0.55, "rgba(255,255,255,0.22)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 96, 96);
    const texture = new CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
};

const extensionOf = (doc) => {
    const fromType = String(doc.fileType || "").replace(/^\./, "").toLowerCase();
    if (fromType) return fromType;
    const name = String(doc.filename || doc.title || "");
    return name.includes(".") ? name.split(".").pop().toLowerCase() : "txt";
};

const buildGalaxyGraph = (documents = [], workspaceName = "") => {
    const nodes = [];
    const edges = [];
    const nodeById = new Map();

    const docs = documents.filter(Boolean);
    const chunkCap = docs.length
        ? Math.max(1, Math.min(MAX_CHUNKS_PER_DOC, Math.floor(MAX_TOTAL_CHUNKS / docs.length)))
        : MAX_CHUNKS_PER_DOC;

    const notebook = {
        id: "notebook",
        type: "Notebook",
        label: workspaceName || "Notebook",
        path: "/notebook",
        folderTop: null,
        fileType: "",
        degree: docs.length,
        x: 0,
        y: 0,
        z: 0,
        size: 2.6,
        color: COLOR_NOTEBOOK,
        file: null,
    };
    nodes.push(notebook);
    nodeById.set(notebook.id, notebook);

    const ring = Math.max(7.6, Math.min(16, 6 + docs.length * 0.45));

    docs.forEach((doc, index) => {
        const angle = (index / Math.max(1, docs.length)) * Math.PI * 2;
        const filename = String(doc.filename || doc.title || "document");
        const title = String(doc.title || doc.filename || "Untitled");
        const extension = extensionOf(doc);
        const course = doc.courseCode || "notebook";
        const chunkCount = Math.max(0, Number(doc.chunkCount ?? doc.chunks) || 0);
        const docPath = `${course}/${filename}`;

        const docNode = {
            id: `doc:${doc.id}`,
            type: "Document",
            label: title,
            path: docPath,
            folderTop: course,
            fileType: extension,
            degree: chunkCount,
            chunkCount,
            x: Math.cos(angle) * ring,
            y: (hash01(index + 1) - 0.5) * 4.2,
            z: Math.sin(angle) * ring * 0.55,
            size: 0.9 + Math.min(0.9, Math.log2(chunkCount + 1) * 0.12),
            color: colorForDegree(chunkCount),
            file: doc,
        };
        nodes.push(docNode);
        nodeById.set(docNode.id, docNode);
        edges.push({
            id: `edge:notebook:${docNode.id}`,
            source: notebook.id,
            target: docNode.id,
            type: "contains_document",
        });

        const shownChunks = Math.min(chunkCount, chunkCap);
        for (let chunkIndex = 0; chunkIndex < shownChunks; chunkIndex += 1) {
            const radius = 1.35 + hash01(index * 17 + chunkIndex * 3) * 1.9;
            const spin =
                (chunkIndex / Math.max(1, shownChunks)) * Math.PI * 2 +
                hash01(index * 31 + chunkIndex * 7) * 0.9;
            const chunkNode = {
                id: `chunk:${doc.id}:${chunkIndex}`,
                type: "Chunk",
                label: `Chunk ${chunkIndex + 1}`,
                path: `${docPath}#chunk-${chunkIndex + 1}`,
                folderTop: course,
                fileType: extension,
                degree: 1,
                chunkIndex,
                x: docNode.x + Math.cos(spin) * radius,
                y:
                    docNode.y +
                    Math.sin(spin) * radius * 0.62 +
                    (hash01(chunkIndex + 5) - 0.5),
                z: docNode.z + (hash01(index * 13 + chunkIndex * 11) - 0.5) * 2.6,
                size: 0.42,
                color: COLOR_CHUNK,
                file: doc,
            };
            nodes.push(chunkNode);
            nodeById.set(chunkNode.id, chunkNode);
            edges.push({
                id: `edge:${docNode.id}:${chunkNode.id}`,
                source: docNode.id,
                target: chunkNode.id,
                type: "has_chunk",
            });
        }
    });

    const nodeTypeCounts = { Notebook: 0, Document: 0, Chunk: 0 };
    const edgeTypeCounts = { contains_document: 0, has_chunk: 0 };
    const fileTypeCounts = {};
    const folderCounts = {};
    nodes.forEach((node) => {
        nodeTypeCounts[node.type] = (nodeTypeCounts[node.type] || 0) + 1;
        if (node.type === "Document") {
            fileTypeCounts[node.fileType] = (fileTypeCounts[node.fileType] || 0) + 1;
            folderCounts[node.folderTop] = (folderCounts[node.folderTop] || 0) + 1;
        }
    });
    edges.forEach((edge) => {
        edgeTypeCounts[edge.type] = (edgeTypeCounts[edge.type] || 0) + 1;
    });

    return {
        nodes,
        edges,
        nodeById,
        nodeTypeCounts,
        edgeTypeCounts,
        fileTypeCounts,
        folderCounts,
    };
};

const NODE_DOT_TYPE_LABEL = {
    Notebook: "Notebook",
    Document: "Document",
    Chunk: "Chunk",
};

const GalaxyView = ({
    documents = [],
    workspaceName = "",
    onOpenDocument,
    onRefresh,
    loading = false,
}) => {
    const canvasRef = useRef(null);
    const labelLayerRef = useRef(null);
    const apiRef = useRef({});
    const openRef = useRef(onOpenDocument);
    openRef.current = onOpenDocument;

    const graph = useMemo(
        () => buildGalaxyGraph(documents, workspaceName),
        [documents, workspaceName],
    );

    const [hiddenNodeTypes, setHiddenNodeTypes] = useState(() => new Set());
    const [hiddenEdgeTypes, setHiddenEdgeTypes] = useState(() => new Set());
    const [hiddenFileTypes, setHiddenFileTypes] = useState(() => new Set());
    const [searchQuery, setSearchQuery] = useState("");
    const [showLabels, setShowLabels] = useState(false);
    const [activeFolder, setActiveFolder] = useState(null);
    const [isFiltersOpen, setIsFiltersOpen] = useState(true);

    const query = searchQuery.trim().toLowerCase();

    const fileTypeList = useMemo(
        () =>
            Object.entries(graph.fileTypeCounts)
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .map(([type, count]) => ({ type, count })),
        [graph.fileTypeCounts],
    );
    const folderList = useMemo(
        () =>
            Object.entries(graph.folderCounts)
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                .map(([folder, count]) => ({ folder, count })),
        [graph.folderCounts],
    );

    const visible = useMemo(() => {
        const nodeIds = new Set();
        const edgeIds = new Set();
        const matches = (node) =>
            !query ||
            node.label.toLowerCase().includes(query) ||
            node.path.toLowerCase().includes(query);
        const folderOk = (node) => !activeFolder || node.folderTop === activeFolder;

        const docVisible = new Set();
        graph.nodes.forEach((node) => {
            if (node.type !== "Document") return;
            if (hiddenNodeTypes.has("Document")) return;
            if (hiddenFileTypes.has(node.fileType)) return;
            if (!folderOk(node)) return;
            if (!matches(node)) return;
            docVisible.add(node.id);
        });

        graph.nodes.forEach((node) => {
            if (node.type === "Notebook") {
                if (!hiddenNodeTypes.has("Notebook")) nodeIds.add(node.id);
                return;
            }
            if (node.type === "Document") {
                if (docVisible.has(node.id)) nodeIds.add(node.id);
                return;
            }
            if (node.type === "Chunk") {
                if (hiddenNodeTypes.has("Chunk")) return;
                if (hiddenFileTypes.has(node.fileType)) return;
                if (!folderOk(node)) return;
                const parentId = `doc:${node.file?.id}`;
                if (!docVisible.has(parentId)) return;
                if (!matches(node)) return;
                nodeIds.add(node.id);
            }
        });

        graph.edges.forEach((edge) => {
            if (hiddenEdgeTypes.has(edge.type)) return;
            if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
                edgeIds.add(edge.id);
            }
        });

        return { nodeIds, edgeIds };
    }, [
        graph,
        hiddenNodeTypes,
        hiddenEdgeTypes,
        hiddenFileTypes,
        activeFolder,
        query,
    ]);

    // Build the Three.js scene once per data set; filters are applied by reference.
    useEffect(() => {
        const canvas = canvasRef.current;
        const labelLayer = labelLayerRef.current;
        const container = canvas?.parentElement;
        if (!canvas || !labelLayer || !container) return undefined;

        const scene = new Scene();
        const camera = new PerspectiveCamera(50, 1, 0.1, 300);
        camera.position.set(0, 3.4, 23);

        const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setClearColor(0x050508, 1);

        const controls = new OrbitControls(camera, canvas);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.minDistance = 4;
        controls.maxDistance = 70;
        controls.autoRotate = false;

        const group = new Group();
        scene.add(group);

        const dotTexture = makeDotTexture();
        const objects = new Map();
        const labelEls = [];

        graph.nodes.forEach((node) => {
            const isChunk = node.type === "Chunk";
            const material = new SpriteMaterial({
                map: dotTexture,
                color: new Color(node.color),
                transparent: true,
                opacity: isChunk ? 0.88 : 1,
                blending: AdditiveBlending,
                depthWrite: false,
            });
            const sprite = new Sprite(material);
            sprite.position.set(node.x, node.y, node.z);
            sprite.scale.setScalar(node.size);
            sprite.userData.nodeId = node.id;
            group.add(sprite);

            let core = null;
            if (!isChunk) {
                core = new Mesh(
                    new SphereGeometry(node.type === "Notebook" ? 0.62 : 0.34, 20, 20),
                    new MeshBasicMaterial({ color: new Color(node.color) }),
                );
                core.position.copy(sprite.position);
                group.add(core);
            }

            const labelEl = document.createElement("div");
            labelEl.className = `wb-galaxy-label is-${node.type.toLowerCase()}`;
            labelEl.textContent = node.label;
            labelEl.style.display = "none";
            labelLayer.appendChild(labelEl);
            labelEls.push(labelEl);

            objects.set(node.id, { node, sprite, core, labelEl, labelVisible: false });
        });

        const edgeObjects = graph.edges.map((edge) => {
            const source = graph.nodeById.get(edge.source);
            const target = graph.nodeById.get(edge.target);
            const geometry = new BufferGeometry().setFromPoints([
                new Vector3(source.x, source.y, source.z),
                new Vector3(target.x, target.y, target.z),
            ]);
            const material = new LineBasicMaterial({
                color: COLOR_EDGE,
                transparent: true,
                opacity: 0.32,
                blending: AdditiveBlending,
                depthWrite: false,
            });
            const line = new Line(geometry, material);
            line.userData.edgeId = edge.id;
            group.add(line);
            return { edge, line, geometry, material };
        });

        const pointer = new Vector2(-10, -10);
        const raycaster = new Raycaster();
        const projected = new Vector3();
        let hoveredId = null;
        let pointerInside = false;
        let rafId = 0;

        const view = {
            visibleNodeIds: new Set(),
            visibleEdgeIds: new Set(),
            showLabels: false,
            query: "",
        };

        const applyView = (nextView) => {
            Object.assign(view, nextView);
            objects.forEach((object, id) => {
                const isVisible = view.visibleNodeIds.has(id);
                object.sprite.visible = isVisible;
                if (object.core) object.core.visible = isVisible;
                object.labelVisible =
                    isVisible &&
                    (view.showLabels ||
                        object.node.type !== "Chunk" ||
                        Boolean(view.query && object.node.path.toLowerCase().includes(view.query)) ||
                        hoveredId === id);
            });
            edgeObjects.forEach(({ edge, line }) => {
                line.visible =
                    view.visibleEdgeIds.has(edge.id) &&
                    view.visibleNodeIds.has(edge.source) &&
                    view.visibleNodeIds.has(edge.target);
            });
        };

        const setHovered = (id) => {
            if (hoveredId === id) return;
            if (hoveredId) {
                const previous = objects.get(hoveredId);
                if (previous) {
                    previous.sprite.scale.setScalar(previous.node.size);
                    previous.sprite.material.opacity =
                        previous.node.type === "Chunk" ? 0.88 : 1;
                    previous.labelEl.classList.remove("is-hovered");
                }
            }
            hoveredId = id;
            if (hoveredId) {
                const current = objects.get(hoveredId);
                if (current) {
                    current.sprite.scale.setScalar(current.node.size * 1.45);
                    current.sprite.material.opacity = 1;
                    current.labelEl.classList.add("is-hovered");
                }
            }
            applyView(view);
            canvas.style.cursor = hoveredId ? "pointer" : "grab";
        };

        const updateLabels = () => {
            const width = container.clientWidth;
            const height = container.clientHeight;
            objects.forEach((object) => {
                const { sprite, labelEl, labelVisible } = object;
                if (!labelVisible || !sprite.visible) {
                    labelEl.style.display = "none";
                    return;
                }
                projected.copy(sprite.position).project(camera);
                if (projected.z < -1 || projected.z > 1) {
                    labelEl.style.display = "none";
                    return;
                }
                const x = (projected.x * 0.5 + 0.5) * width;
                const y = (-projected.y * 0.5 + 0.5) * height;
                labelEl.style.display = "block";
                labelEl.style.transform = `translate(-50%, -50%) translate(${x}px, ${
                    y + 14 + object.node.size * 2
                }px)`;
            });
        };

        const render = () => {
            rafId = 0;
            if (document.hidden) return;
            rafId = window.requestAnimationFrame(render);
            controls.update();
            if (pointerInside) {
                raycaster.setFromCamera(pointer, camera);
                const candidates = [];
                objects.forEach((object) => {
                    if (object.sprite.visible) candidates.push(object.sprite);
                });
                const hit = raycaster.intersectObjects(candidates, false)[0];
                setHovered(hit?.object?.userData?.nodeId || null);
            }
            renderer.render(scene, camera);
            updateLabels();
        };

        const startRender = () => {
            if (!rafId && !document.hidden) {
                rafId = window.requestAnimationFrame(render);
            }
        };

        // Tạm dừng vòng lặp render khi tab bị ẩn — tránh đốt GPU/CPU vô ích.
        const onVisibilityChange = () => {
            if (document.hidden) {
                if (rafId) window.cancelAnimationFrame(rafId);
                rafId = 0;
            } else {
                startRender();
            }
        };

        const resize = () => {
            const width = container.clientWidth;
            const height = container.clientHeight;
            if (!width || !height) return;
            renderer.setSize(width, height, false);
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
        };

        const onPointerMove = (event) => {
            const rect = canvas.getBoundingClientRect();
            pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
            pointerInside = true;
        };

        const onPointerLeave = () => {
            pointerInside = false;
            setHovered(null);
        };

        const onClick = () => {
            if (!hoveredId) return;
            const object = objects.get(hoveredId);
            if (object?.node.file) {
                openRef.current?.(object.node.file, object.node);
            } else if (object) {
                controls.target.set(object.node.x, object.node.y, object.node.z);
            }
        };

        const observer = new ResizeObserver(resize);
        observer.observe(container);
        resize();
        applyView(view);
        canvas.style.cursor = "grab";
        canvas.addEventListener("pointermove", onPointerMove);
        canvas.addEventListener("pointerleave", onPointerLeave);
        canvas.addEventListener("pointerdown", onClick);
        document.addEventListener("visibilitychange", onVisibilityChange);
        startRender();

        apiRef.current = { applyView };

        return () => {
            window.cancelAnimationFrame(rafId);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            observer.disconnect();
            canvas.removeEventListener("pointermove", onPointerMove);
            canvas.removeEventListener("pointerleave", onPointerLeave);
            canvas.removeEventListener("pointerdown", onClick);
            controls.dispose();
            labelEls.forEach((labelEl) => labelEl.remove());
            objects.forEach((object) => {
                object.sprite.material.dispose();
                if (object.core) {
                    object.core.geometry.dispose();
                    object.core.material.dispose();
                }
            });
            edgeObjects.forEach(({ geometry, material }) => {
                geometry.dispose();
                material.dispose();
            });
            dotTexture.dispose();
            renderer.dispose();
            apiRef.current = {};
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [graph]);

    useEffect(() => {
        apiRef.current.applyView?.({
            visibleNodeIds: visible.nodeIds,
            visibleEdgeIds: visible.edgeIds,
            showLabels,
            query,
        });
    }, [visible, showLabels, query]);

    const toggleSet = (setter, value) => {
        setter((prev) => {
            const next = new Set(prev);
            if (next.has(value)) next.delete(value);
            else next.add(value);
            return next;
        });
    };

    const selectAll = () => {
        setHiddenNodeTypes(new Set());
        setHiddenEdgeTypes(new Set());
        setHiddenFileTypes(new Set());
        setActiveFolder(null);
    };
    const selectNone = () => {
        setHiddenNodeTypes(new Set(["Notebook", "Document", "Chunk"]));
        setHiddenEdgeTypes(new Set(Object.keys(graph.edgeTypeCounts)));
        setHiddenFileTypes(new Set(Object.keys(graph.fileTypeCounts)));
    };

    return (
        <div className="wb-galaxy-page">
            {isFiltersOpen && (
                <aside className="wb-galaxy-filters">
                    <div className="wb-galaxy-filters-head">
                        <strong>FILTERS</strong>
                        <div>
                            <button type="button" onClick={selectAll}>
                                All
                            </button>
                            <span />
                            <button type="button" onClick={selectNone}>
                                None
                            </button>
                        </div>
                    </div>

                    <div className="wb-galaxy-filter-scroll">
                        <div className="wb-galaxy-filter-group">
                            <div className="wb-galaxy-group-head">
                                <button type="button">
                                    <ChevronDown size={11} /> Nodes
                                </button>
                                <span>all</span>
                            </div>
                            <div className="wb-galaxy-chip-row">
                                {Object.entries(graph.nodeTypeCounts).map(([type, count]) => (
                                    <button
                                        key={type}
                                        type="button"
                                        className={`wb-galaxy-chip ${
                                            hiddenNodeTypes.has(type) ? "is-off" : ""
                                        }`}
                                        onClick={() => toggleSet(setHiddenNodeTypes, type)}
                                    >
                                        <i className={`dot ${type.toLowerCase()}`} />
                                        {NODE_DOT_TYPE_LABEL[type]}
                                        <b>{count}</b>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="wb-galaxy-filter-group">
                            <div className="wb-galaxy-group-head">
                                <button type="button">
                                    <ChevronDown size={11} /> Edges
                                </button>
                                <span>all</span>
                            </div>
                            <div className="wb-galaxy-chip-row">
                                {Object.entries(graph.edgeTypeCounts).map(([type, count]) => (
                                    <button
                                        key={type}
                                        type="button"
                                        className={`wb-galaxy-chip edge ${
                                            hiddenEdgeTypes.has(type) ? "is-off" : ""
                                        }`}
                                        onClick={() => toggleSet(setHiddenEdgeTypes, type)}
                                    >
                                        <i className="dot edge" />
                                        {type.replace(/_/g, " ")}
                                        <b>{count}</b>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="wb-galaxy-filter-group">
                            <div className="wb-galaxy-group-head">
                                <button type="button">
                                    <ChevronDown size={11} /> File types
                                </button>
                                <span>all</span>
                            </div>
                            <div className="wb-galaxy-chip-row">
                                {fileTypeList.map(({ type, count }) => (
                                    <button
                                        key={type}
                                        type="button"
                                        className={`wb-galaxy-chip filetype ${
                                            hiddenFileTypes.has(type) ? "is-off" : ""
                                        }`}
                                        onClick={() => toggleSet(setHiddenFileTypes, type)}
                                    >
                                        {type}
                                        <b>{count}</b>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <label className="wb-galaxy-show-labels">
                            <input
                                type="checkbox"
                                checked={showLabels}
                                onChange={(event) => setShowLabels(event.target.checked)}
                            />
                            Show labels
                        </label>

                        <div className="wb-galaxy-search">
                            <Search size={13} />
                            <input
                                type="text"
                                placeholder="Search documents or chunks..."
                                value={searchQuery}
                                onChange={(event) => setSearchQuery(event.target.value)}
                            />
                        </div>

                        <div className="wb-galaxy-folder-list">
                            {folderList.map(({ folder, count }) => (
                                <button
                                    key={folder}
                                    type="button"
                                    className={`wb-galaxy-folder ${
                                        activeFolder === folder ? "is-active" : ""
                                    }`}
                                    onClick={() =>
                                        setActiveFolder((prev) =>
                                            prev === folder ? null : folder,
                                        )
                                    }
                                    title={folder}
                                >
                                    <Folder size={12} />
                                    <span>{folder}</span>
                                    <b>{count}</b>
                                </button>
                            ))}
                        </div>
                    </div>
                </aside>
            )}

            <section className="wb-galaxy-main">
                <header className="wb-galaxy-topbar">
                    <div className="wb-galaxy-topbar-left">
                        <button
                            type="button"
                            className="wb-galaxy-icon-btn"
                            title={isFiltersOpen ? "Hide filters" : "Show filters"}
                            onClick={() => setIsFiltersOpen((open) => !open)}
                        >
                            <PanelRight size={15} />
                        </button>
                        <span className="wb-galaxy-crumb">
                            <span>Galaxy</span>
                            <b>/{workspaceName || "notebook"}</b>
                        </span>
                    </div>
                    <button
                        type="button"
                        className="wb-galaxy-icon-btn"
                        title="Refresh documents graph"
                        onClick={() => onRefresh?.()}
                    >
                        <RefreshCw size={15} />
                    </button>
                </header>

                <div className="wb-galaxy-canvas-wrap">
                    <canvas ref={canvasRef} className="wb-galaxy-canvas" />
                    <div ref={labelLayerRef} className="wb-galaxy-label-layer" />

                    <div className="wb-galaxy-node-count">
                        {visible.nodeIds.size} nodes / {visible.edgeIds.size} edges
                    </div>

                    {loading && (
                        <div className="wb-galaxy-loading">Loading documents…</div>
                    )}

                    <button
                        type="button"
                        className="wb-galaxy-help"
                        title="Drag to orbit · scroll to zoom · click a document or chunk to open it"
                    >
                        <HelpCircle size={20} />
                    </button>

                    <div className="wb-galaxy-footer-legend">
                        <div>
                            <span>connections</span>
                            <i style={{ background: "#FF4D6D" }} />
                            <i style={{ background: "#FF7A59" }} />
                            <i style={{ background: "#A78BFA" }} />
                            <i style={{ background: "#4AA8FF" }} />
                            <span>few → many</span>
                        </div>
                        <small>color &amp; glow = chunks · size = node type</small>
                    </div>
                </div>
            </section>
        </div>
    );
};

export default GalaxyView;
