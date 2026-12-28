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
    Spherical,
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

// Hiệu ứng vòng sáng trắng khi focus một node: tỏa ra rồi tan biến.
const PULSE_DURATION_MS = 700;
const PULSE_SCALE_FROM = 0.55;
const PULSE_SCALE_TO = 2.1;

// Focus camera: thời lượng bay (ms), ngưỡng phân biệt click với kéo xoay (px),
// phần tối đa còn mờ (0 = giữ nguyên) cho node không liên quan khi có node được chọn,
// và khoảng cách camera theo loại node.
const FOCUS_DURATION_MS = 800;
const CLICK_SLOP_PX = 5;
const DIM_OPACITY = 0.16;
const FOCUS_DISTANCE = { Notebook: 30, Document: 11, Chunk: 4.6 };
const PANORAMA_KEY = "notebook";
// Cạnh tối thiểu (CSS px) của vùng bấm một node — node chunk rất nhỏ nhưng vẫn
// dễ bấm trúng, không phải zoom sát mới click được.
const MIN_HIT_PX = 18;

const easeInOutCubic = (t) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const GalaxyView = ({
    documents = [],
    workspaceName = "",
    onRefresh,
    loading = false,
}) => {
    const canvasRef = useRef(null);
    const labelLayerRef = useRef(null);
    const apiRef = useRef({});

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
        const panoramaSnapshot = {
            position: camera.position.clone(),
            target: new Vector3(0, 0, 0),
        };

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
        // Hit-box trong suốt để node nhỏ vẫn dễ bấm trúng. Dùng Sprite (không
        // plane) để vùng bấm luôn hướng về camera, không bị bẹp khi xoay nghiêng;
        // không tái sử dụng texture dot vì nhân bản alpha sẽ làm vùng bấm sáng lên.
        // Kích thước được tính lại mỗi frame theo khoảng cách camera để luôn đủ
        // MIN_HIT_PX trên màn hình.
        const hitCanvas = document.createElement("canvas");
        hitCanvas.width = 16;
        hitCanvas.height = 16;
        // Tô đặc pixel trắng: SpriteMaterial không có map thì mặc định vẫn vẽ
        // hình vuông đầy nhưng map tường minh cho chắc (raycast dựa vào hình học
        // sprite nên vùng bấm luôn là cả ô vuông, không phụ thuộc alpha).
        const hitCtx = hitCanvas.getContext("2d");
        hitCtx.fillStyle = "#ffffff";
        hitCtx.fillRect(0, 0, 16, 16);
        const hitTexture = new CanvasTexture(hitCanvas);
        hitTexture.needsUpdate = true;
        const nodeHitMaterial = new SpriteMaterial({
            map: hitTexture,
            transparent: true,
            opacity: 0,
            depthWrite: false,
        });
        // Vòng sáng trắng khi focus một node: dùng Sprite (billboard) nên luôn quay
        // mặt về camera. Khi bấm node, vòng tỏa ra một lần rồi mờ dần biến mất
        // (xem updateFocusPulse), không còn vòng trắng nào sót lại sau đó.
        const ringCanvas = document.createElement("canvas");
        ringCanvas.width = 128;
        ringCanvas.height = 128;
        const ringCtx = ringCanvas.getContext("2d");
        ringCtx.strokeStyle = "rgba(255,255,255,0.95)";
        ringCtx.lineWidth = 5;
        ringCtx.shadowColor = "rgba(255,255,255,0.6)";
        ringCtx.shadowBlur = 8;
        ringCtx.beginPath();
        ringCtx.arc(64, 64, 50, 0, Math.PI * 2);
        ringCtx.stroke();
        const ringTexture = new CanvasTexture(ringCanvas);
        ringTexture.needsUpdate = true;
        const ringMaterial = new SpriteMaterial({
            map: ringTexture,
            transparent: true,
            opacity: 0,
            blending: AdditiveBlending,
            depthWrite: false,
        });
        const focusPulse = new Sprite(ringMaterial);
        focusPulse.visible = false;
        focusPulse.renderOrder = 2;
        group.add(focusPulse);
        const pulseState = { active: false, startTime: 0, nodeId: null };
        const pulse = (nodeId) => {
            pulseState.active = true;
            pulseState.startTime = performance.now();
            pulseState.nodeId = nodeId;
            focusPulse.visible = true;
            focusPulse.material.opacity = 0.95;
            const object = objects.get(nodeId);
            if (object) {
                focusPulse.position.copy(object.sprite.position);
                focusPulse.scale.setScalar(object.node.size * PULSE_SCALE_FROM);
            }
        };
        const updateFocusPulse = () => {
            if (!pulseState.active) return;
            const object = objects.get(pulseState.nodeId);
            if (!object) {
                pulseState.active = false;
                focusPulse.visible = false;
                return;
            }
            const t = Math.min(
                1,
                Math.max(0, (performance.now() - pulseState.startTime) / PULSE_DURATION_MS),
            );
            const eased = 1 - (1 - t) * (1 - t);
            focusPulse.position.copy(object.sprite.position);
            focusPulse.scale.setScalar(
                object.node.size * (PULSE_SCALE_FROM + (PULSE_SCALE_TO - PULSE_SCALE_FROM) * eased),
            );
            focusPulse.material.opacity = 0.95 * (1 - t);
            if (t >= 1) {
                pulseState.active = false;
                focusPulse.visible = false;
            }
        };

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

            const hit = new Sprite(nodeHitMaterial);
            hit.position.copy(sprite.position);
            hit.scale.setScalar(node.size * 1.25);
            hit.userData.nodeId = node.id;
            hit.visible = false;
            hit.renderOrder = 10;
            group.add(hit);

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

            objects.set(node.id, {
                node,
                sprite,
                core,
                hit,
                labelEl,
                labelVisible: false,
            });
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
        const tempVec = new Vector3();
        const focusTargetVec = new Vector3();
        const focusStartPos = new Vector3();
        const focusEndPos = new Vector3();
        const focusStartTarget = new Vector3();
        const focusEndTarget = new Vector3();
        let hoveredId = null;
        let selectedId = null;
        let pointerInside = false;
        let rafId = 0;
        let pointerDown = null;

        const view = {
            visibleNodeIds: new Set(),
            visibleEdgeIds: new Set(),
            showLabels: false,
            query: "",
        };

        const adjacency = new Map();
        graph.edges.forEach((edge) => {
            if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
            if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
            adjacency.get(edge.source).add(edge.target);
            adjacency.get(edge.target).add(edge.source);
        });

        // Camera bay mượt: chỉ chạy bên trong vòng render sẵn có (không tạo loop mới).
        // Lưu dạng position/target tuyệt đối để khi bay sang node khác thì bắt đầu
        // từ vị trí hiện tại, không giật. Node đang di chuyển thì start/end cùng
        // dịch theo node, nên tâm luôn bám node.
        const focusState = {
            active: false,
            startTime: 0,
            startPos: new Vector3(),
            startTarget: new Vector3(),
            endPos: new Vector3(),
            endTarget: new Vector3(),
            // nodeId của node đích; null = đang bay về toàn cảnh (Notebook).
            nodeId: null,
            // Vị trí thực của node lúc bắt đầu bay (để offset khi node di chuyển).
            nodeOrigin: new Vector3(),
        };

        // Node đang chọn có thể di chuyển (sprite.position đổi theo thời gian):
        // giữ "neo" là vị trí node ở frame trước; mỗi frame nếu node dịch delta
        // thì camera và target cùng dịch theo, khoảng cách và hướng nhìn không đổi.
        const anchorPos = new Vector3();
        let hasAnchor = false;

        const cameraOffsetFor = (distance) => {
            // Giữ nguyên hướng nhìn hiện tại; nếu gần trục đứng thì hơi nghiêng để
            // camera.lookAt không bị lật.
            tempVec.copy(camera.position).sub(controls.target);
            const offset = new Spherical().setFromVector3(tempVec);
            offset.radius = distance;
            if (offset.phi < 0.15) offset.phi = 0.15;
            else if (offset.phi > Math.PI - 0.15) offset.phi = Math.PI - 0.15;
            // Không đổi theta (góc ngang) nên camera không xoay vòng, không lật.
            return new Vector3().setFromSpherical(offset);
        };

        const folderBounds = new Map();
        graph.nodes.forEach((node) => {
            if (node.type === "Notebook") return;
            const parentId =
                node.type === "Chunk" ? `doc:${node.file?.id}` : node.id;
            if (!folderBounds.has(parentId)) folderBounds.set(parentId, new Set());
            folderBounds.get(parentId).add(node.id);
        });

        // Khoảng cách để thấy toàn bộ các node con của một Document (kể cả chunk).
        const subtreeRadiusAround = (node) => {
            const ids = folderBounds.get(node.id);
            if (!ids) return 0;
            let maxRadius = 0;
            ids.forEach((id) => {
                const other = graph.nodeById.get(id);
                if (!other) return;
                maxRadius = Math.max(
                    maxRadius,
                    Math.hypot(other.x - node.x, other.y - node.y, other.z - node.z),
                );
            });
            return maxRadius;
        };

        const halfFov = (camera.fov * Math.PI) / 360;
        const fitDistance = (radius) => {
            if (radius <= 0) return 0;
            const aspect = container.clientWidth / Math.max(1, container.clientHeight);
            const vertical = radius / Math.tan(halfFov);
            const horizontal = radius / (Math.tan(halfFov) * Math.max(0.35, aspect));
            return Math.max(vertical, horizontal);
        };

        const panoramaDistance = () => {
            const notebook = graph.nodeById.get(PANORAMA_KEY);
            if (!notebook) return FOCUS_DISTANCE.Notebook;
            let maxRadius = 0;
            graph.nodes.forEach((other) => {
                if (other.type !== "Document") return;
                maxRadius = Math.max(
                    maxRadius,
                    Math.hypot(other.x - notebook.x, other.y - notebook.y, other.z - notebook.z),
                );
            });
            const fit = fitDistance(maxRadius);
            return Math.min(controls.maxDistance, Math.max(FOCUS_DISTANCE.Notebook, fit * 1.15));
        };

        const cameraDistanceFor = (node) => {
            if (node.type === "Notebook") return panoramaDistance();
            if (node.type === "Document") {
                // Đủ xa để thấy cả cụm chunk con, nhưng tối thiểu đủ gần để thấy document.
                const fit = fitDistance(subtreeRadiusAround(node));
                return Math.min(controls.maxDistance, Math.max(FOCUS_DISTANCE.Document, fit));
            }
            return FOCUS_DISTANCE.Chunk;
        };

        const setSelection = (nodeId) => {
            selectedId = nodeId;
            hasAnchor = false;
        };

        const stopFocus = () => {
            focusState.active = false;
            focusState.nodeId = null;
        };

        // Dọn quán tính còn sót của OrbitControls (damping) để camera không bị
        // trôi ngay sau khi focus. Chỉ chạm vào các trường nội bộ của controls —
        // nếu bản three khác không có thì bỏ qua an toàn.
        const clearControlInertia = () => {
            if (controls._sphericalDelta?.set) {
                controls._sphericalDelta.theta = 0;
                controls._sphericalDelta.phi = 0;
            }
            if (controls._panOffset?.set) controls._panOffset.set(0, 0, 0);
        };

        // startFocus(nodeId, targetPosition, positionOffset): bắt đầu bay từ vị
        // trí camera hiện tại đến targetPosition + positionOffset và lấy
        // targetPosition làm tâm xoay mới. nodeId = null nghĩa là bay về toàn
        // cảnh (không bám theo node động).
        const startFocus = (nodeId, targetPosition, positionOffset) => {
            clearControlInertia();
            focusState.active = true;
            focusState.startTime = performance.now();
            focusState.startPos.copy(camera.position);
            focusState.startTarget.copy(controls.target);
            focusState.endTarget.copy(targetPosition);
            focusState.endPos.copy(targetPosition).add(positionOffset);
            focusState.nodeId = nodeId;
            focusState.nodeOrigin.copy(targetPosition);
        };

        const handleNodeClick = (nodeId) => {
            const object = objects.get(nodeId);
            if (!object) return;
            const node = object.node;
            const isNotebook = node.type === "Notebook";

            if (isNotebook) {
                // Click Notebook = về toàn cảnh, Notebook ở giữa.
                setSelection(null);
                startFocus(null, focusTargetVec.copy(node), panoramaSnapshot.position);
                controls.target.copy(object.sprite.position);
                applyView(view);
                return;
            }

            // Node Document/Chunk: chỉ focus camera (bay tới node và lấy nó làm tâm),
            // không chuyển sang tab Sources.
            const distance = cameraOffsetFor(cameraDistanceFor(node));
            setSelection(node.id);
            startFocus(node.id, focusTargetVec.copy(object.sprite.position), distance);
            controls.target.copy(object.sprite.position);
            pulse(node.id);
            applyView(view);
        };

        const applyView = (nextView) => {
            if (nextView !== view) Object.assign(view, nextView);
            const relatedIds = selectedId ? new Set([selectedId, ...(adjacency.get(selectedId) || [])]) : null;
            const labelsOn = view.showLabels || Boolean(view.query);
            objects.forEach((object, id) => {
                const isVisible = view.visibleNodeIds.has(id);
                const inFocus = !relatedIds || relatedIds.has(id);
                object.sprite.visible = isVisible;
                if (object.core) object.core.visible = isVisible;
                if (object.hit) object.hit.visible = isVisible;
                const dimmed = Boolean(relatedIds) && !inFocus;
                const baseOpacity = object.node.type === "Chunk" ? 0.88 : 1;
                const isHovered = hoveredId === id;
                const isSelected = selectedId === id;
                object.sprite.material.opacity = isHovered
                    ? 1
                    : dimmed
                      ? baseOpacity * DIM_OPACITY
                      : baseOpacity;
                if (object.core) {
                    // Quả cầu đặc của Notebook/Document: dùng material tường minh
                    // để hạ alpha đồng bộ với sprite khi bị làm mờ.
                    const coreMaterial = object.core.material;
                    if (!coreMaterial.transparent) {
                        coreMaterial.transparent = true;
                        coreMaterial.depthWrite = false;
                    }
                    coreMaterial.opacity = dimmed ? DIM_OPACITY : 1;
                }
                const scaleFactor = isHovered || isSelected ? 1.45 : 1;
                object.sprite.scale.setScalar(object.node.size * scaleFactor);
                object.labelVisible =
                    isVisible &&
                    ((labelsOn && inFocus) ||
                        object.node.type !== "Chunk" ||
                        Boolean(view.query && object.node.path.toLowerCase().includes(view.query)) ||
                        isHovered ||
                        isSelected);
                object.labelEl.classList.toggle("is-hovered", isHovered && labelsOn);
                object.labelEl.classList.toggle("is-selected", isSelected);
            });
            edgeObjects.forEach(({ edge, line }) => {
                const shows =
                    view.visibleEdgeIds.has(edge.id) &&
                    view.visibleNodeIds.has(edge.source) &&
                    view.visibleNodeIds.has(edge.target);
                const inFocus = !selectedId || edge.source === selectedId || edge.target === selectedId;
                line.visible = shows;
                line.material.opacity = inFocus ? 0.55 : 0.1;
            });
            canvas.style.cursor = hoveredId ? "pointer" : "grab";
        };

        const setHovered = (id) => {
            if (hoveredId === id) return;
            hoveredId = id;
            applyView(view);
            canvas.style.cursor = hoveredId ? "pointer" : "grab";
        };

        const updateFocus = () => {
            if (!focusState.active) return;
            const object = focusState.nodeId ? objects.get(focusState.nodeId) : null;
            if (focusState.nodeId && !object) {
                stopFocus();
                return;
            }
            const t = Math.min(1, Math.max(0, (performance.now() - focusState.startTime) / FOCUS_DURATION_MS));
            const k = easeInOutCubic(t);
            // Nội suy tuyến tính trong hệ toạ độ thế giới (không dùng góc cầu nên
            // không thể lật hay xoay vòng ngang).
            //
            // Node đích còn di chuyển trong lúc bay: drift = vị trí node hiện tại
            // − vị trí lúc bắt đầu (nodeOrigin). Dịch CẢ điểm đầu lẫn điểm cuối
            // theo drift; vì lerp tuyến tính:
            //   camera(t) = lerp(startPos + drift, endPos + drift, k)
            //   target(t) = lerp(startTarget + drift, endTarget + drift, k)
            //             = vị trí node hiện tại
            // nên tâm xoay luôn bám đúng node hiện tại và camera giữ nguyên
            // khoảng cách, hướng nhìn tương đối so với node (không giật, không
            // lệch). Không có node động thì start/end giữ nguyên như bình thường.
            if (object) {
                const drift = tempVec.copy(object.sprite.position).sub(focusState.nodeOrigin);
                focusStartPos.copy(focusState.startPos).add(drift);
                focusEndPos.copy(focusState.endPos).add(drift);
                focusStartTarget.copy(focusState.startTarget).add(drift);
                focusEndTarget.copy(focusState.endTarget).add(drift);
                camera.position.lerpVectors(focusStartPos, focusEndPos, k);
                controls.target.lerpVectors(focusStartTarget, focusEndTarget, k);
            } else {
                camera.position.lerpVectors(focusState.startPos, focusState.endPos, k);
                controls.target.lerpVectors(focusState.startTarget, focusState.endTarget, k);
            }
            if (t >= 1) {
                stopFocus();
            }
        };

        // Node đang chọn có di chuyển SAU khi đã focus (ví dụ data refresh/relayout
        // đổi vị trí sprite): tịnh tiến camera và target cùng delta — khoảng cách
        // và hướng nhìn không đổi, node vẫn nằm giữa màn hình và là tâm xoay.
        const syncSelectedAnchor = () => {
            if (focusState.active || !selectedId) {
                hasAnchor = false;
                return;
            }
            const object = objects.get(selectedId);
            if (!object) {
                hasAnchor = false;
                return;
            }
            if (!hasAnchor) {
                anchorPos.copy(object.sprite.position);
                hasAnchor = true;
                return;
            }
            const delta = tempVec.copy(object.sprite.position).sub(anchorPos);
            if (delta.lengthSq() < 1e-12) return;
            camera.position.add(delta);
            controls.target.add(delta);
            anchorPos.copy(object.sprite.position);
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

        // Hit-box phải luôn đủ lớn để bấm trúng trên màn hình dù camera ở xa.
        // Tính lại mỗi frame từ khoảng cách thực camera → node.
        const updateHitBoxes = () => {
            const height = Math.max(1, container.clientHeight);
            const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
            objects.forEach((object) => {
                const hit = object.hit;
                if (!hit || !hit.visible) return;
                const distance = camera.position.distanceTo(object.sprite.position);
                const worldPerPx = (2 * distance * tanHalfFov) / height;
                const minWorld = MIN_HIT_PX * worldPerPx;
                hit.scale.setScalar(Math.max(object.node.size * 1.25, minWorld));
            });
        };

        const render = () => {
            rafId = 0;
            if (document.hidden) return;
            rafId = window.requestAnimationFrame(render);
            updateFocus();
            controls.update();
            updateHitBoxes();
            syncSelectedAnchor();
            updateFocusPulse();
            if (pointerInside) {
                raycaster.setFromCamera(pointer, camera);
                const candidates = [];
                objects.forEach((object) => {
                    if (object.hit?.visible) candidates.push(object.hit);
                    else if (object.sprite.visible) candidates.push(object.sprite);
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

        const setPointerFromEvent = (event) => {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        };

        // Raycast theo vị trí con trỏ ngay lúc bấm (không phụ thuộc frame hover).
        const pickNodeAt = (event) => {
            setPointerFromEvent(event);
            raycaster.setFromCamera(pointer, camera);
            const candidates = [];
            objects.forEach((object) => {
                if (object.hit?.visible) candidates.push(object.hit);
                else if (object.sprite.visible) candidates.push(object.sprite);
            });
            const hit = raycaster.intersectObjects(candidates, false)[0];
            return hit?.object?.userData?.nodeId || null;
        };

        const onPointerMove = (event) => {
            setPointerFromEvent(event);
            pointerInside = true;
            if (pointerDown && !pointerDown.dragged) {
                const dx = event.clientX - pointerDown.x;
                const dy = event.clientY - pointerDown.y;
                if (Math.hypot(dx, dy) > CLICK_SLOP_PX) {
                    pointerDown.dragged = true;
                }
            }
        };

        const onPointerDown = (event) => {
            if (event.button !== 0) return;
            pointerDown = {
                x: event.clientX,
                y: event.clientY,
                pointerId: event.pointerId,
                nodeId: pickNodeAt(event),
                dragged: false,
            };
        };

        const onPointerUp = (event) => {
            const down = pointerDown;
            pointerDown = null;
            if (!down || down.dragged) return;
            if (event.button !== undefined && event.button !== 0) return;
            if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP_PX) {
                return;
            }
            if (down.nodeId) {
                handleNodeClick(down.nodeId);
            } else if (selectedId) {
                // Click vùng trống: chỉ quay về toàn cảnh khi đang có node được
                // chọn; nếu không thì để thao tác bình thường (không bay).
                returnPanorama();
            }
        };

        const onPointerLeave = () => {
            pointerInside = false;
            setHovered(null);
        };

        const onPointerCancel = () => {
            pointerDown = null;
        };

        const returnPanorama = () => {
            const notebook = graph.nodeById.get(PANORAMA_KEY);
            const hadSelection = Boolean(selectedId) || focusState.active;
            setSelection(null);
            applyView(view);
            if (!hadSelection || !notebook) {
                if (hadSelection) stopFocus();
                return;
            }
            const notebookObject = objects.get(notebook.id);
            // Về đúng góc nhìn ban đầu; tâm xoay là Notebook để toàn cảnh ở giữa.
            startFocus(null, focusTargetVec.copy(notebook), panoramaSnapshot.position);
            if (notebookObject) {
                controls.target.copy(notebookObject.sprite.position);
            }
        };

        // Người dùng kéo để xoay hoặc cuộn chuột để zoom: dừng bay ngay, camera
        // giữ vị trí hiện tại, phần còn lại của hành trình (nếu có) được bỏ.
        const onControlStart = () => {
            if (focusState.active) {
                stopFocus();
            }
            hasAnchor = false;
        };

        const onWheel = () => {
            if (focusState.active) {
                stopFocus();
            }
            hasAnchor = false;
        };

        const onKeyDown = (event) => {
            if (event.key !== "Escape") return;
            const target = event.target;
            if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
            // Esc luôn đưa về toàn cảnh (dù đang chọn node hay vừa bay xong).
            // Nếu camera vốn đã ở toàn cảnh thì returnPanorama tự bỏ qua.
            returnPanorama();
        };

        const observer = new ResizeObserver(resize);
        observer.observe(container);
        resize();
        applyView(view);
        canvas.style.cursor = "grab";
        canvas.addEventListener("pointermove", onPointerMove);
        canvas.addEventListener("pointerleave", onPointerLeave);
        canvas.addEventListener("pointerdown", onPointerDown);
        window.addEventListener("pointerup", onPointerUp);
        window.addEventListener("pointercancel", onPointerCancel);
        canvas.addEventListener("wheel", onWheel, { passive: true });
        document.addEventListener("visibilitychange", onVisibilityChange);
        window.addEventListener("keydown", onKeyDown);
        controls.addEventListener("start", onControlStart);
        startRender();

        apiRef.current = { applyView };

        return () => {
            window.cancelAnimationFrame(rafId);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("pointerup", onPointerUp);
            window.removeEventListener("pointercancel", onPointerCancel);
            controls.removeEventListener("start", onControlStart);
            observer.disconnect();
            canvas.removeEventListener("pointermove", onPointerMove);
            canvas.removeEventListener("pointerleave", onPointerLeave);
            canvas.removeEventListener("pointerdown", onPointerDown);
            canvas.removeEventListener("wheel", onWheel);
            controls.dispose();
            labelEls.forEach((labelEl) => labelEl.remove());
            objects.forEach((object) => {
                object.sprite.material.dispose();
                if (object.core) {
                    object.core.geometry.dispose();
                    object.core.material.dispose();
                }
            });
            nodeHitMaterial.dispose();
            hitTexture.dispose();
            ringMaterial.dispose();
            ringTexture.dispose();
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
