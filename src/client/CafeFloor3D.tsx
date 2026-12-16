import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Bookmark, Coffee, Move, RotateCcw, Save, Settings2, X } from "lucide-react";

const ACTIVE_ORDER_STATES = ["open", "sent", "preparing", "ready", "served"];

/**
 * Spatial coordinates for the 16 dining tables across the Café floor plan
 * (Row 1: Tables 1-8 along back wall; Row 2: Tables 9-16 along front aisle).
 */
export const CAFE_FLOOR_16_SLOTS: ReadonlyArray<{ x: number; y: number }> = [
  // Back Row (T1-T8)
  { x: 10, y: 28 },
  { x: 20, y: 28 },
  { x: 30, y: 28 },
  { x: 40, y: 28 },
  { x: 60, y: 28 },
  { x: 70, y: 28 },
  { x: 80, y: 28 },
  { x: 90, y: 28 },
  // Front Row (T9-T16)
  { x: 10, y: 72 },
  { x: 20, y: 72 },
  { x: 30, y: 72 },
  { x: 40, y: 72 },
  { x: 60, y: 72 },
  { x: 70, y: 72 },
  { x: 80, y: 72 },
  { x: 90, y: 72 },
];

// Tables rendered with round oak tops by default (matching IMG_0055 reference)
const DEFAULT_ROUND_INDICES = new Set([1, 3, 9, 11, 13]);

export interface CafeFloor3DProps {
  tables: any[];
  orderMap: Map<number, any>;
  reservedSet: Set<number>;
  selectedTableId: string;
  onSelectTable: (tableId: string) => void;
  onToggleReserve: (tableId: number) => void;
  fmt: (amount: number, currency?: string) => string;
  currency: string;
  lang: string;
  text: (key: string) => string;
  statusFilter?: "all" | "free" | "occupied" | "reserved";
  canEditLayout?: boolean;
  editLayoutMode?: boolean;
  draftPositions?: Record<number, { posX: number; posY: number }>;
  onUpdateTablePos?: (tableId: number, posX: number, posY: number) => void;
  onSaveLayout?: () => void;
  onResetLayout?: () => void;
  onExitEditLayout?: () => void;
  onOpenTableManager?: () => void;
  layoutBusy?: boolean;
}

export type FloorTableHotspot = {
  slotIndex: number;
  tableId: number;
  labelNum: string;
  x: number;
  y: number;
  shape: "round" | "square";
  state: "free" | "occupied" | "reserved";
  selected: boolean;
  active: boolean;
  dimmed: boolean;
  orderTotal: number;
  itemCount: number;
  currency: string;
};

function tableNumericOrder(table: any, fallbackIndex: number): number {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  const match = raw.match(/(\d+)/);
  if (match) return Number(match[1]);
  return fallbackIndex + 1;
}

function tableNumberText(table: any, fallbackIndex: number): string {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? "").trim();
  if (/^\d+$/.test(raw)) return raw;
  const match = raw.match(/^(?:table|طاولة|t)\s*#?\s*(\d+)$/i);
  if (match) return match[1]!;
  return raw || String(fallbackIndex + 1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function buildCafeFloorHotspots(params: {
  tables: any[];
  orderMap: Map<number, any>;
  reservedSet: Set<number>;
  selectedTableId: string;
  statusFilter?: "all" | "free" | "occupied" | "reserved";
  currency: string;
  editLayoutMode?: boolean;
  draftPositions?: Record<number, { posX: number; posY: number }>;
}): FloorTableHotspot[] {
  const {
    tables,
    orderMap,
    reservedSet,
    selectedTableId,
    statusFilter = "all",
    currency,
    editLayoutMode = false,
    draftPositions,
  } = params;

  const sorted = [...(tables || [])].sort(
    (a, b) => tableNumericOrder(a, 0) - tableNumericOrder(b, 0) || Number(a.id) - Number(b.id),
  );

  return sorted.slice(0, 16).map((table, idx) => {
    const tid = Number(table.id);
    const slot = CAFE_FLOOR_16_SLOTS[idx] || CAFE_FLOOR_16_SLOTS[CAFE_FLOOR_16_SLOTS.length - 1]!;
    const draft = editLayoutMode ? draftPositions?.[tid] : undefined;
    const savedX = table.posX ?? table.pos_x;
    const savedY = table.posY ?? table.pos_y;
    const baseX =
      Number.isFinite(Number(savedX)) && Number(savedX) > 0 ? clamp(Number(savedX), 6, 94) : slot.x;
    const baseY =
      Number.isFinite(Number(savedY)) && Number(savedY) > 0
        ? clamp(Number(savedY), 14, 92)
        : slot.y;
    const x = draft && Number.isFinite(draft.posX) ? clamp(draft.posX, 6, 94) : baseX;
    const y = draft && Number.isFinite(draft.posY) ? clamp(draft.posY, 14, 92) : baseY;

    const optOrder = orderMap.get(tid);
    const occupied = optOrder
      ? Boolean(ACTIVE_ORDER_STATES.includes(optOrder.status) && (optOrder.items?.length || 0) > 0)
      : Boolean(table.status === "occupied" || table.occupied);
    const isReserved =
      !occupied && Boolean(table.active) && (reservedSet.has(tid) || Boolean(table.reserved));
    const state: "free" | "occupied" | "reserved" = occupied
      ? "occupied"
      : isReserved
        ? "reserved"
        : "free";
    const matchesFilter = statusFilter === "all" || statusFilter === state;
    const orderTotal = optOrder
      ? Number(optOrder.totalMinor || 0)
      : Number(table.orderTotalMinor ?? table.activeOrderTotalMinor ?? table.orderDueMinor ?? 0);
    const itemCount = optOrder
      ? (optOrder.items || []).reduce(
          (sum: number, item: any) => sum + Number(item.quantity || 0),
          0,
        )
      : Number(table.activeOrderItemCount || 0);
    const shape: "round" | "square" =
      table.shape === "round"
        ? "round"
        : table.shape === "square"
          ? "square"
          : DEFAULT_ROUND_INDICES.has(idx)
            ? "round"
            : "square";

    return {
      slotIndex: idx,
      tableId: tid,
      labelNum: tableNumberText(table, idx),
      x,
      y,
      shape,
      state,
      selected: selectedTableId === String(table.id),
      active: Boolean(table.active),
      dimmed: !matchesFilter || !table.active,
      orderTotal,
      itemCount,
      currency: table.currency || currency,
    };
  });
}

// Coordinate conversion between normalized floor % (x: 6..94, y: 14..92) and Three.js room coordinates
const ROOM_W = 24.4;
const ROOM_D = 10.6;
const FLOOR_MARGIN_X = 2.0;
const FLOOR_MARGIN_Z = 1.6;

function pctToWorld(xPct: number, yPct: number): { wx: number; wz: number } {
  const nx = (clamp(xPct, 6, 94) - 50) / 44; // -1..+1
  const nz = (clamp(yPct, 14, 92) - 53) / 39; // -1..+1
  return {
    wx: nx * (ROOM_W / 2 - FLOOR_MARGIN_X),
    wz: nz * (ROOM_D / 2 - FLOOR_MARGIN_Z),
  };
}

function worldToPct(wx: number, wz: number): { posX: number; posY: number } {
  const halfX = ROOM_W / 2 - FLOOR_MARGIN_X;
  const halfZ = ROOM_D / 2 - FLOOR_MARGIN_Z;
  const posX = clamp(Math.round((50 + (wx / halfX) * 44) * 10) / 10, 8, 92);
  const posY = clamp(Math.round((53 + (wz / halfZ) * 39) * 10) / 10, 18, 86);
  return { posX, posY };
}

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "") : "";
    const lose = gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
    return /SwiftShader|llvmpipe|Software|Basic Render Driver/i.test(renderer);
  } catch {
    return true;
  }
}

function createOakPlankTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#E5CBA5";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const rows = 12;
    const rowH = canvas.height / rows;
    const tones = ["#E6CCA6", "#DFC197", "#ECD3AF", "#D9BA8E", "#E3C79E"];
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r % 3) * 140;
      const plankW = 256;
      for (let x = -offset; x < canvas.width + plankW; x += plankW) {
        const tone = tones[(r * 3 + Math.abs(Math.floor(x / plankW))) % tones.length]!;
        ctx.fillStyle = tone;
        ctx.fillRect(x, y, plankW - 2, rowH - 1.5);

        // Subtle wood grain fibers
        ctx.strokeStyle = "rgba(138, 98, 52, 0.08)";
        ctx.lineWidth = 1;
        for (let g = 0; g < 4; g++) {
          const gy = y + ((g + 0.5) / 4) * rowH;
          ctx.beginPath();
          ctx.moveTo(x + 4, gy);
          ctx.bezierCurveTo(
            x + plankW * 0.35,
            gy + 1.5,
            x + plankW * 0.65,
            gy - 1.5,
            x + plankW - 4,
            gy,
          );
          ctx.stroke();
        }
        // Plank end joint
        ctx.fillStyle = "rgba(125, 92, 54, 0.16)";
        ctx.fillRect(x + plankW - 2, y, 2, rowH);
      }
      // Horizontal plank seam
      ctx.fillStyle = "rgba(120, 86, 48, 0.14)";
      ctx.fillRect(0, y + rowH - 1.5, canvas.width, 1.5);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.2, 2.2);
  return tex;
}

function buildPottedPlant(scale = 1): THREE.Group {
  const g = new THREE.Group();
  const potMat = new THREE.MeshStandardMaterial({
    color: 0xc2986b,
    roughness: 0.72,
    metalness: 0.04,
  });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.95 });
  const leafDark = new THREE.MeshStandardMaterial({ color: 0x3b6e3c, roughness: 0.65 });
  const leafBright = new THREE.MeshStandardMaterial({ color: 0x528f48, roughness: 0.6 });

  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28 * scale, 0.21 * scale, 0.42 * scale, 14),
    potMat,
  );
  pot.position.y = 0.21 * scale;
  g.add(pot);

  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25 * scale, 0.25 * scale, 0.05 * scale, 12),
    soilMat,
  );
  soil.position.y = 0.41 * scale;
  g.add(soil);

  const clusters: Array<[number, number, number, number, boolean]> = [
    [0, 0.66, 0, 0.26, true],
    [0.14, 0.58, 0.1, 0.19, false],
    [-0.15, 0.59, -0.08, 0.2, false],
    [0.08, 0.78, -0.1, 0.17, true],
    [-0.08, 0.74, 0.12, 0.18, true],
  ];
  for (const [cx, cy, cz, r, bright] of clusters) {
    const leaf = new THREE.Mesh(
      new THREE.DodecahedronGeometry(r * scale, 1),
      bright ? leafBright : leafDark,
    );
    leaf.position.set(cx * scale, cy * scale, cz * scale);
    leaf.scale.set(1, 1.25, 1);
    g.add(leaf);
  }
  return g;
}

function buildBoothDivider(): THREE.Group {
  const g = new THREE.Group();
  const oakMat = new THREE.MeshStandardMaterial({
    color: 0xd9b98c,
    roughness: 0.62,
    metalness: 0.04,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xb68d5c, roughness: 0.55 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: 0xf4eee4, roughness: 0.85 });

  // Tall wooden planter divider wall
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.46, 1.28, 3.0), oakMat);
  wall.position.set(0, 0.64, 0);
  g.add(wall);

  const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.08, 3.06), trimMat);
  topCap.position.set(0, 1.3, 0);
  g.add(topCap);

  // Built-in cream bench seat along one side
  const benchBase = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.42, 2.7), oakMat);
  benchBase.position.set(-0.52, 0.21, 0);
  g.add(benchBase);

  const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 2.66), cushionMat);
  cushion.position.set(-0.52, 0.46, 0);
  g.add(cushion);

  // Lush planter greenery along top of divider
  for (let i = -1; i <= 1; i++) {
    const plant = buildPottedPlant(0.72);
    plant.position.set(0, 1.05, i * 0.88);
    g.add(plant);
  }
  return g;
}

function buildDiningChair(
  woodMat: THREE.Material,
  seatMat: THREE.Material,
  backMat: THREE.Material,
): THREE.Group {
  const chair = new THREE.Group();

  // Four slim oak legs
  const legGeo = new THREE.CylinderGeometry(0.026, 0.022, 0.46, 8);
  const legOffsets: Array<[number, number]> = [
    [-0.17, -0.17],
    [0.17, -0.17],
    [-0.17, 0.17],
    [0.17, 0.17],
  ];
  for (const [lx, lz] of legOffsets) {
    const leg = new THREE.Mesh(legGeo, woodMat);
    leg.position.set(lx, 0.23, lz);
    chair.add(leg);
  }

  // Seat cushion
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), seatMat);
  seat.position.set(0, 0.48, 0);
  chair.add(seat);

  // Curved-feel backrest
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.06), backMat);
  back.position.set(0, 0.72, -0.18);
  back.rotation.x = -0.08;
  chair.add(back);

  return chair;
}

interface TableMeshRecord {
  tableId: number;
  group: THREE.Group;
  ringMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  pedestalMat: THREE.MeshStandardMaterial;
  topMat: THREE.MeshStandardMaterial;
  hitMesh: THREE.Mesh;
}

function buildTableSet(
  spot: FloorTableHotspot,
  sharedMats: {
    wood: THREE.MeshStandardMaterial;
    chairWood: THREE.MeshStandardMaterial;
    chairSeat: THREE.MeshStandardMaterial;
    chairBack: THREE.MeshStandardMaterial;
    shadowMat: THREE.MeshBasicMaterial;
  },
  castShadows: boolean,
): TableMeshRecord {
  const group = new THREE.Group();
  group.userData.tableId = spot.tableId;

  const pedestalMat = new THREE.MeshStandardMaterial({
    color: 0x1e3a6e,
    roughness: 0.42,
    metalness: 0.25,
  });
  const topMat = sharedMats.wood.clone();

  // Soft floor contact shadow disc
  const contactShadow = new THREE.Mesh(new THREE.CircleGeometry(1.08, 24), sharedMats.shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.008;
  group.add(contactShadow);

  // Selection / Status Glowing Ring on Floor
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
  });
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(1.16, 1.32, 36), ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.025;
  group.add(ringMesh);

  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
  });
  const haloMesh = new THREE.Mesh(new THREE.CircleGeometry(1.16, 36), haloMat);
  haloMesh.rotation.x = -Math.PI / 2;
  haloMesh.position.y = 0.018;
  group.add(haloMesh);

  // Navy circular base plate + cylindrical pedestal
  const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.06, 20), pedestalMat);
  basePlate.position.y = 0.04;
  group.add(basePlate);

  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 0.74, 16), pedestalMat);
  column.position.y = 0.42;
  group.add(column);

  // Tabletop (round or square oak)
  let tableTop: THREE.Mesh;
  if (spot.shape === "round") {
    tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.74, 0.08, 28), topMat);
  } else {
    tableTop = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.08, 1.24), topMat);
  }
  tableTop.position.y = 0.82;
  if (castShadows) {
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
  }
  group.add(tableTop);

  // 4 realistic chairs tucked neatly around the table (left/right pairs like IMG_0055)
  const chairPositions: Array<{ x: number; z: number; ry: number }> =
    spot.shape === "round"
      ? [
          { x: -0.86, z: -0.24, ry: Math.PI / 2.2 },
          { x: -0.86, z: 0.28, ry: Math.PI / 1.85 },
          { x: 0.86, z: -0.24, ry: -Math.PI / 2.2 },
          { x: 0.86, z: 0.28, ry: -Math.PI / 1.85 },
        ]
      : [
          { x: -0.84, z: -0.32, ry: Math.PI / 2 },
          { x: -0.84, z: 0.32, ry: Math.PI / 2 },
          { x: 0.84, z: -0.32, ry: -Math.PI / 2 },
          { x: 0.84, z: 0.32, ry: -Math.PI / 2 },
        ];

  for (const cp of chairPositions) {
    const chair = buildDiningChair(
      sharedMats.chairWood,
      sharedMats.chairSeat,
      sharedMats.chairBack,
    );
    chair.position.set(cp.x, 0, cp.z);
    chair.rotation.y = cp.ry;
    group.add(chair);
  }

  // Invisible generous hit-target cylinder for reliable click & drag raycasting
  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1.12, 1.12, 1.1, 16),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  hitMesh.position.y = 0.55;
  hitMesh.userData.tableId = spot.tableId;
  group.add(hitMesh);

  return { tableId: spot.tableId, group, ringMesh, haloMesh, pedestalMat, topMat, hitMesh };
}

interface ProjectedLabel {
  tableId: number;
  leftPx: number;
  topPx: number;
  visible: boolean;
}

export function CafeFloor3D({
  tables,
  orderMap,
  reservedSet,
  selectedTableId,
  onSelectTable,
  onToggleReserve,
  fmt,
  currency,
  lang,
  statusFilter = "all",
  canEditLayout = false,
  editLayoutMode = false,
  draftPositions,
  onUpdateTablePos,
  onSaveLayout,
  onResetLayout,
  onExitEditLayout,
  onOpenTableManager,
  layoutBusy = false,
}: CafeFloor3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglReady, setWebglReady] = useState(true);
  const [projectedLabels, setProjectedLabels] = useState<Record<number, ProjectedLabel>>({});
  const [hoveredTableId, setHoveredTableId] = useState<number | null>(null);
  const [draggingTableId, setDraggingTableId] = useState<number | null>(null);

  const hotspots = useMemo(
    () =>
      buildCafeFloorHotspots({
        tables,
        orderMap,
        reservedSet,
        selectedTableId,
        statusFilter,
        currency,
        editLayoutMode,
        draftPositions,
      }),
    [
      tables,
      orderMap,
      reservedSet,
      selectedTableId,
      statusFilter,
      currency,
      editLayoutMode,
      draftPositions,
    ],
  );

  // Keep fresh refs for event handlers inside the single Three.js lifecycle
  const hotspotsRef = useRef(hotspots);
  hotspotsRef.current = hotspots;
  const editLayoutRef = useRef(editLayoutMode);
  editLayoutRef.current = editLayoutMode;
  const onSelectTableRef = useRef(onSelectTable);
  onSelectTableRef.current = onSelectTable;
  const onUpdatePosRef = useRef(onUpdateTablePos);
  onUpdatePosRef.current = onUpdateTablePos;

  // Store Three.js scene API ref for reactive prop syncing without recreating the WebGL context
  const sceneCtrlRef = useRef<{
    syncTables: (spots: FloorTableHotspot[]) => void;
    requestRender: () => void;
  } | null>(null);

  const selectedHotspot = useMemo(() => hotspots.find((h) => h.selected) || null, [hotspots]);

  const counts = useMemo(() => {
    let free = 0;
    let occupied = 0;
    let reserved = 0;
    for (const h of hotspots) {
      if (!h.active) continue;
      if (h.state === "occupied") occupied += 1;
      else if (h.state === "reserved") reserved += 1;
      else free += 1;
    }
    return { free, occupied, reserved };
  }, [hotspots]);

  // Initialize Three.js architectural Café scene once per mount
  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === "undefined") {
      setWebglReady(false);
      return;
    }

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: isSoftwareGl ? "default" : "high-performance",
      });
    } catch {
      setWebglReady(false);
      return;
    }

    setWebglReady(true);
    const maxDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(maxDpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = renderer.domElement;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    container.innerHTML = "";
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.background = null;

    // Studio environment lighting via RoomEnvironment so wood & navy pedestals look rich and crisp
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    // Fixed comfortable elevated architectural perspective (ZERO mouse-wheel zoom)
    const width = Math.max(320, container.clientWidth || 960);
    const height = Math.max(240, container.clientHeight || 360);
    const camera = new THREE.PerspectiveCamera(31, width / height, 0.5, 120);
    camera.position.set(0, 15.2, 16.5);
    camera.lookAt(0, 0.25, 0.35);
    renderer.setSize(width, height, false);

    // Warm Café architectural lighting
    const hemi = new THREE.HemisphereLight(0xfff9ee, 0xd8c3a5, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6e5, 1.35);
    keyLight.position.set(7, 18, 10);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 42;
      keyLight.shadow.camera.left = -16;
      keyLight.shadow.camera.right = 16;
      keyLight.shadow.camera.top = 10;
      keyLight.shadow.camera.bottom = -10;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe4f0ff, 0.45);
    fillLight.position.set(-10, 11, -6);
    scene.add(fillLight);

    // --- Architectural Room Shell (Reference IMG_0055) ---
    const roomGroup = new THREE.Group();
    const oakTex = createOakPlankTexture();
    oakTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const floorMat = new THREE.MeshStandardMaterial({
      map: oakTex,
      roughness: 0.56,
      metalness: 0.04,
    });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(ROOM_W, 0.24, ROOM_D), floorMat);
    floor.position.set(0, -0.12, 0);
    floor.receiveShadow = !isSoftwareGl;
    roomGroup.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xf7f2e8,
      roughness: 0.88,
      metalness: 0.02,
    });
    const wallEdgeMat = new THREE.MeshStandardMaterial({ color: 0xebe3d5, roughness: 0.8 });
    const windowGlassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff8eb,
      emissiveIntensity: 0.55,
      roughness: 0.15,
    });
    const windowFrameMat = new THREE.MeshStandardMaterial({ color: 0xd8cfc0, roughness: 0.65 });

    const wallH = 2.75;
    const wallT = 0.26;
    // Back wall
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(ROOM_W + wallT * 2, wallH, wallT),
      wallMat,
    );
    backWall.position.set(0, wallH / 2 - 0.1, -ROOM_D / 2 - wallT / 2);
    backWall.receiveShadow = !isSoftwareGl;
    roomGroup.add(backWall);

    // Left & Right recessed walls with sunlit windows
    for (const side of [-1, 1] as const) {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, wallH, ROOM_D), wallMat);
      sideWall.position.set(side * (ROOM_W / 2 + wallT / 2), wallH / 2 - 0.1, 0);
      roomGroup.add(sideWall);

      const topTrim = new THREE.Mesh(
        new THREE.BoxGeometry(wallT + 0.04, 0.08, ROOM_D + 0.2),
        wallEdgeMat,
      );
      topTrim.position.set(side * (ROOM_W / 2 + wallT / 2), wallH - 0.08, 0);
      roomGroup.add(topTrim);

      // Two bright framed architectural windows on each side wall
      for (const wz of [-2.2, 1.5]) {
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.55, 2.2), windowFrameMat);
        winFrame.position.set(side * (ROOM_W / 2 - 0.02), 1.38, wz);
        roomGroup.add(winFrame);

        const winPane = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.36, 1.98), windowGlassMat);
        winPane.position.set(side * (ROOM_W / 2 - 0.01), 1.38, wz);
        roomGroup.add(winPane);
      }
    }

    // Back wall top molding & oak baseboard
    const backTrim = new THREE.Mesh(
      new THREE.BoxGeometry(ROOM_W + wallT * 2, 0.08, wallT + 0.06),
      wallEdgeMat,
    );
    backTrim.position.set(0, wallH - 0.08, -ROOM_D / 2 - wallT / 2);
    roomGroup.add(backTrim);

    // Two wooden booth divider planters in back row (between T2/T3 and T6/T7 like IMG_0055)
    for (const bx of [-5.8, 5.8]) {
      const booth = buildBoothDivider();
      booth.position.set(bx, 0, -2.55);
      if (bx > 0) booth.rotation.y = Math.PI;
      roomGroup.add(booth);
    }

    // Lush corner & back-wall potted plants
    const plantCoords: Array<[number, number, number]> = [
      [-11.3, -4.4, 1.0],
      [-7.9, -4.5, 0.92],
      [-1.5, -4.5, 0.95],
      [1.5, -4.5, 0.95],
      [7.9, -4.5, 0.92],
      [11.3, -4.4, 1.0],
      [-11.4, 4.3, 1.08],
      [11.4, 4.3, 1.08],
    ];
    for (const [px, pz, sc] of plantCoords) {
      const plant = buildPottedPlant(sc);
      plant.position.set(px, 0, pz);
      roomGroup.add(plant);
    }

    scene.add(roomGroup);

    // Shared materials for tables & chairs
    const sharedMats = {
      wood: new THREE.MeshStandardMaterial({ color: 0xdec299, roughness: 0.48, metalness: 0.04 }),
      chairWood: new THREE.MeshStandardMaterial({ color: 0xc9a87c, roughness: 0.56 }),
      chairSeat: new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.82 }),
      chairBack: new THREE.MeshStandardMaterial({ color: 0xede5d8, roughness: 0.78 }),
      shadowMat: new THREE.MeshBasicMaterial({
        color: 0x42301e,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      }),
    };

    const tablesRoot = new THREE.Group();
    scene.add(tablesRoot);
    const tableRecords = new Map<number, TableMeshRecord>();
    let disposed = false;
    let rafId = 0;

    const projectAllLabels = () => {
      const w = container.clientWidth || width;
      const h = container.clientHeight || height;
      const nextLabels: Record<number, ProjectedLabel> = {};
      const vec = new THREE.Vector3();

      for (const spot of hotspotsRef.current) {
        const rec = tableRecords.get(spot.tableId);
        if (!rec) continue;
        vec.set(rec.group.position.x, 1.25, rec.group.position.z);
        vec.project(camera);
        const visible = vec.z >= -1 && vec.z <= 1;
        nextLabels[spot.tableId] = {
          tableId: spot.tableId,
          leftPx: (vec.x * 0.5 + 0.5) * w,
          topPx: (-vec.y * 0.5 + 0.5) * h,
          visible,
        };
      }
      setProjectedLabels(nextLabels);
    };

    const afterDraw = () => {
      if (!isSoftwareGl) return;
      const gl = renderer.getContext();
      if (
        gl &&
        "fenceSync" in gl &&
        typeof (gl as WebGL2RenderingContext).fenceSync === "function"
      ) {
        const gl2 = gl as WebGL2RenderingContext;
        const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (sync) {
          gl2.flush();
          gl2.clientWaitSync(sync, 0, 50_000_000);
          gl2.deleteSync(sync);
        }
      }
    };

    const renderFrame = () => {
      rafId = 0;
      if (disposed) return;
      renderer.render(scene, camera);
      afterDraw();
      projectAllLabels();
    };

    const requestRender = () => {
      if (disposed || rafId) return;
      rafId = window.requestAnimationFrame(renderFrame);
    };

    const syncTables = (spots: FloorTableHotspot[]) => {
      const nextIds = new Set(spots.map((s) => s.tableId));
      // Remove stale table meshes
      for (const [id, rec] of tableRecords.entries()) {
        if (!nextIds.has(id)) {
          tablesRoot.remove(rec.group);
          rec.pedestalMat.dispose();
          rec.topMat.dispose();
          (rec.ringMesh.material as THREE.Material).dispose();
          (rec.haloMesh.material as THREE.Material).dispose();
          tableRecords.delete(id);
        }
      }

      for (const spot of spots) {
        let rec = tableRecords.get(spot.tableId);
        if (!rec) {
          rec = buildTableSet(spot, sharedMats, !isSoftwareGl);
          tablesRoot.add(rec.group);
          tableRecords.set(spot.tableId, rec);
        }
        const { wx, wz } = pctToWorld(spot.x, spot.y);
        rec.group.position.set(wx, 0, wz);
        rec.group.visible = true;

        // Visual dimming for filtered-out or inactive tables
        rec.topMat.color.setHex(spot.dimmed ? 0xcfc7bc : 0xdec299);
        rec.topMat.opacity = spot.dimmed ? 0.55 : 1;
        rec.topMat.transparent = spot.dimmed;

        // Pedestal & floor status/selection ring colors
        const ringMat = rec.ringMesh.material as THREE.MeshBasicMaterial;
        const haloMat = rec.haloMesh.material as THREE.MeshBasicMaterial;
        if (spot.selected) {
          rec.pedestalMat.color.setHex(0x1656c7);
          ringMat.color.setHex(0x38bdf8);
          ringMat.opacity = 0.96;
          haloMat.color.setHex(0x38bdf8);
          haloMat.opacity = 0.22;
        } else if (spot.state === "occupied") {
          rec.pedestalMat.color.setHex(0x1b3b75);
          ringMat.color.setHex(0x1b3b75);
          ringMat.opacity = spot.dimmed ? 0.08 : 0.35;
          haloMat.opacity = 0;
        } else if (spot.state === "reserved") {
          rec.pedestalMat.color.setHex(0xc25544);
          ringMat.color.setHex(0xd96b52);
          ringMat.opacity = spot.dimmed ? 0.08 : 0.42;
          haloMat.opacity = 0;
        } else {
          rec.pedestalMat.color.setHex(0x1f4d43);
          ringMat.color.setHex(0x22c55e);
          ringMat.opacity = spot.dimmed ? 0.05 : 0.24;
          haloMat.opacity = 0;
        }
      }
      requestRender();
    };

    sceneCtrlRef.current = { syncTables, requestRender };
    syncTables(hotspotsRef.current);

    // --- Raycasting Click & Edit-Mode Drag Interaction (ZERO Wheel Interception) ---
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const dragIntersect = new THREE.Vector3();
    let activeDragId: number | null = null;
    let dragMoved = false;

    const updatePointer = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickTableId = (ev: PointerEvent): number | null => {
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const hitMeshes = [...tableRecords.values()].map((r) => r.hitMesh);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const tid = Number(hits[0]!.object.userData.tableId);
        return Number.isFinite(tid) ? tid : null;
      }
      return null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const tid = pickTableId(ev);
      if (tid === null) return;
      if (editLayoutRef.current && onUpdatePosRef.current) {
        activeDragId = tid;
        dragMoved = false;
        setDraggingTableId(tid);
        try {
          canvas.setPointerCapture(ev.pointerId);
        } catch {
          /* ignore */
        }
      } else {
        const spot = hotspotsRef.current.find((s) => s.tableId === tid);
        if (spot?.active) onSelectTableRef.current(String(tid));
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (activeDragId !== null && editLayoutRef.current && onUpdatePosRef.current) {
        updatePointer(ev);
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(groundPlane, dragIntersect)) {
          dragMoved = true;
          const { posX, posY } = worldToPct(dragIntersect.x, dragIntersect.z);
          onUpdatePosRef.current(activeDragId, posX, posY);
        }
        return;
      }
      const tid = pickTableId(ev);
      setHoveredTableId((prev) => (prev === tid ? prev : tid));
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (activeDragId !== null) {
        const tid = activeDragId;
        activeDragId = null;
        setDraggingTableId(null);
        try {
          canvas.releasePointerCapture(ev.pointerId);
        } catch {
          /* ignore */
        }
        if (!dragMoved) {
          const spot = hotspotsRef.current.find((s) => s.tableId === tid);
          if (spot?.active) onSelectTableRef.current(String(tid));
        }
      }
    };

    const onPointerLeave = () => {
      if (activeDragId === null) setHoveredTableId(null);
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);

    // WebGL context loss resilience
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglReady(false);
    };
    const onContextRestored = () => {
      setWebglReady(true);
      requestRender();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    // Responsive ResizeObserver
    const resize = () => {
      if (disposed || !container) return;
      const w = Math.max(300, container.clientWidth);
      const h = Math.max(220, container.clientHeight);
      camera.aspect = w / h;
      // Slightly step back camera on narrow mobile/tablet screens so all 16 tables stay framed
      const narrowBoost = w < 640 ? 4.4 : w < 900 ? 2.1 : 0;
      camera.position.set(0, 15.2 + narrowBoost * 0.72, 16.5 + narrowBoost);
      camera.lookAt(0, 0.25, 0.35);
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestRender();
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(container);
    resize();

    return () => {
      disposed = true;
      sceneCtrlRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      oakTex.dispose();
      envTarget.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material?.dispose();
        }
      });
      renderer.dispose();
    };
  }, []);

  // Re-sync 3D table meshes whenever hotspots, selection, orders, or drag positions change
  useEffect(() => {
    sceneCtrlRef.current?.syncTables(hotspots);
  }, [hotspots]);

  const row1Left = hotspots.slice(0, 4);
  const row1Right = hotspots.slice(4, 8);
  const row2Left = hotspots.slice(8, 12);
  const row2Right = hotspots.slice(12, 16);

  const renderFallbackTableBtn = (spot: FloorTableHotspot) => {
    const statusText =
      spot.state === "occupied"
        ? lang === "ar"
          ? "مشغولة"
          : "Occupied"
        : spot.state === "reserved"
          ? lang === "ar"
            ? "محجوزة"
            : "Reserved"
          : lang === "ar"
            ? "متاحة"
            : "Available";

    return (
      <button
        key={spot.tableId}
        type="button"
        disabled={!spot.active}
        className={`cafe-table-3d-btn state-${spot.state}${spot.selected ? " is-selected" : ""}${spot.dimmed ? " is-dimmed" : ""}`}
        aria-pressed={spot.selected}
        aria-label={`${lang === "ar" ? "طاولة" : "Table"} T${spot.labelNum} — ${statusText}`}
        onClick={() => {
          if (spot.active) onSelectTable(String(spot.tableId));
        }}
      >
        <span className="cafe-table-3d-top">
          <span className="cafe-table-3d-status-dot" aria-hidden="true" />
          <span className="cafe-table-3d-num">T{spot.labelNum}</span>
        </span>
        {spot.state === "occupied" ? (
          <>
            <span className="cafe-table-3d-total">{fmt(spot.orderTotal, spot.currency)}</span>
            <span className="cafe-table-3d-sub">
              {spot.itemCount} {lang === "ar" ? "أصناف" : "items"}
            </span>
          </>
        ) : (
          <span className="cafe-table-3d-sub">{statusText}</span>
        )}
      </button>
    );
  };

  return (
    <div className="cafe-floor-3d-shell">
      {/* Compact Header: Status Legend + Edit Layout Actions + Table Manager (Mouse-wheel zoom disabled) */}
      <div className="cafe-floor-img-header">
        <div
          className="cafe-floor-legend-row"
          aria-label={lang === "ar" ? "حالة الطاولات" : "Table status legend"}
        >
          <span className="cafe-floor-legend-item">
            <span className="cafe-floor-legend-dot" style={{ background: "#2E9E6B" }} />
            {lang === "ar" ? `متاحة (${counts.free})` : `Available (${counts.free})`}
          </span>
          <span className="cafe-floor-legend-item">
            <span className="cafe-floor-legend-dot" style={{ background: "#1B3B75" }} />
            {lang === "ar" ? `مشغولة (${counts.occupied})` : `Occupied (${counts.occupied})`}
          </span>
          <span className="cafe-floor-legend-item">
            <span className="cafe-floor-legend-dot" style={{ background: "#C9614B" }} />
            {lang === "ar" ? `محجوزة (${counts.reserved})` : `Reserved (${counts.reserved})`}
          </span>
          <span className="cafe-floor-legend-item">
            <span className="cafe-floor-legend-dot" style={{ background: "#1D72E8" }} />
            {lang === "ar" ? "المحددة" : "Selected"}
          </span>
        </div>

        <div className="inline-actions" style={{ gap: 6 }}>
          {editLayoutMode && (
            <>
              <span className="badge badge-warning">
                <Move size={13} />
                {lang === "ar" ? "اسحب الطاولات لتعديل الترتيب" : "Drag tables to rearrange"}
              </span>
              {onResetLayout && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={layoutBusy}
                  onClick={onResetLayout}
                  style={{ minHeight: 32, padding: "4px 10px", fontSize: "0.75rem" }}
                >
                  <RotateCcw size={13} />
                  {lang === "ar" ? "افتراضي" : "Reset"}
                </button>
              )}
              {onSaveLayout && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={layoutBusy}
                  onClick={onSaveLayout}
                  style={{ minHeight: 32, padding: "4px 12px", fontSize: "0.75rem" }}
                >
                  <Save size={13} />
                  {lang === "ar" ? "حفظ المخطط" : "Save Layout"}
                </button>
              )}
              {onExitEditLayout && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={layoutBusy}
                  onClick={onExitEditLayout}
                  style={{ minHeight: 32, padding: "4px 10px", fontSize: "0.75rem" }}
                >
                  <X size={13} />
                  {lang === "ar" ? "إغلاق" : "Done"}
                </button>
              )}
            </>
          )}
          {canEditLayout && onOpenTableManager && !editLayoutMode && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={onOpenTableManager}
              style={{ minHeight: 34, padding: "5px 12px", fontSize: "0.76rem" }}
            >
              <Settings2 size={14} />
              {lang === "ar" ? "إعداد الطاولات" : "Manage Tables"}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Three.js 3D Café Floor Plan (with graceful 2D fallback if WebGL unavailable) */}
      {webglReady ? (
        <div
          className={`cafe-3d-webgl-stage${editLayoutMode ? " is-editing" : ""}${draggingTableId ? " is-dragging" : ""}`}
          dir="ltr"
          role="region"
          aria-label={
            lang === "ar" ? "مخطط المقهى ثلاثي الأبعاد التفاعلي" : "Interactive 3D Café Floor Plan"
          }
          style={{
            cursor: draggingTableId
              ? "grabbing"
              : hoveredTableId
                ? editLayoutMode
                  ? "grab"
                  : "pointer"
                : "default",
          }}
        >
          <div ref={mountRef} className="cafe-3d-canvas-mount" />

          {/* Semantic DOM Table Labels Synced to 3D Projected Coordinates (ZERO backdrop-filter) */}
          <div className="cafe-3d-dom-overlay">
            {hotspots.map((spot) => {
              const proj = projectedLabels[spot.tableId];
              if (!proj || !proj.visible) return null;
              const statusText =
                spot.state === "occupied"
                  ? lang === "ar"
                    ? "مشغولة"
                    : "Occupied"
                  : spot.state === "reserved"
                    ? lang === "ar"
                      ? "محجوزة"
                      : "Reserved"
                    : lang === "ar"
                      ? "متاحة"
                      : "Available";

              const labelText = spot.selected
                ? `T${spot.labelNum} · ${lang === "ar" ? "محددة" : "SELECTED"}`
                : spot.state === "reserved"
                  ? `T${spot.labelNum} · ${lang === "ar" ? "محجوزة" : "Reserved"}`
                  : `T${spot.labelNum}`;

              return (
                <button
                  key={spot.tableId}
                  type="button"
                  disabled={!spot.active}
                  className={`cafe-3d-table-tag is-${spot.state}${spot.selected ? " is-selected" : ""}${spot.dimmed ? " is-dimmed" : ""}`}
                  style={{
                    transform: `translate3d(${proj.leftPx.toFixed(1)}px, ${proj.topPx.toFixed(1)}px, 0) translate(-50%, -100%)`,
                  }}
                  aria-pressed={spot.selected}
                  aria-label={`${lang === "ar" ? "طاولة" : "Table"} T${spot.labelNum} — ${statusText}${spot.orderTotal > 0 ? ` · ${fmt(spot.orderTotal, spot.currency)}` : ""}`}
                  title={`T${spot.labelNum} · ${statusText}${spot.orderTotal > 0 ? ` · ${fmt(spot.orderTotal, spot.currency)}` : ""}`}
                  onClick={() => {
                    if (spot.active) onSelectTable(String(spot.tableId));
                  }}
                >
                  <span className="cafe-3d-tag-code">{labelText}</span>
                  {spot.state === "occupied" && spot.orderTotal > 0 && (
                    <span className="cafe-3d-tag-amt">{fmt(spot.orderTotal, spot.currency)}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div
          className="cafe-floor-3d-board"
          dir="ltr"
          role="region"
          aria-label={lang === "ar" ? "طاولات المقهى التفاعلية" : "Interactive Café Tables"}
        >
          <div className="cafe-floor-zone-row">
            {row1Left.map(renderFallbackTableBtn)}
            <div className="cafe-floor-aisle" aria-hidden="true" />
            {row1Right.map(renderFallbackTableBtn)}
          </div>
          <div className="cafe-floor-zone-row">
            {row2Left.map(renderFallbackTableBtn)}
            <div className="cafe-floor-aisle" aria-hidden="true" />
            {row2Right.map(renderFallbackTableBtn)}
          </div>
        </div>
      )}

      {/* Selected Table Quick Summary & Reserve Action Bar */}
      {selectedHotspot && (
        <div className="cafe-floor-selection-bar">
          <div className="inline-actions" style={{ gap: 10 }}>
            <span
              className={`badge badge-${selectedHotspot.state === "occupied" ? "danger" : selectedHotspot.state === "reserved" ? "warning" : "success"}`}
            >
              <Coffee size={13} />
              {lang === "ar"
                ? `طاولة T${selectedHotspot.labelNum}`
                : `Table T${selectedHotspot.labelNum}`}
            </span>
            <span style={{ fontSize: "0.82rem", fontWeight: 750, color: "var(--foreground)" }}>
              {selectedHotspot.state === "occupied"
                ? lang === "ar"
                  ? `فاتورة مفتوحة · ${selectedHotspot.itemCount} أصناف · ${fmt(selectedHotspot.orderTotal, selectedHotspot.currency)}`
                  : `Open invoice · ${selectedHotspot.itemCount} items · ${fmt(selectedHotspot.orderTotal, selectedHotspot.currency)}`
                : selectedHotspot.state === "reserved"
                  ? lang === "ar"
                    ? "طاولة محجوزة حالياً"
                    : "Currently reserved"
                  : lang === "ar"
                    ? "طاولة متاحة لطلب جديد"
                    : "Available for a new order"}
            </span>
          </div>

          {selectedHotspot.state !== "occupied" && (
            <button
              type="button"
              className={`btn ${selectedHotspot.state === "reserved" ? "btn-secondary" : "btn-quiet"}`}
              style={{ minHeight: 34, padding: "5px 12px", fontSize: "0.76rem" }}
              onClick={() => onToggleReserve(selectedHotspot.tableId)}
            >
              <Bookmark size={14} />
              {selectedHotspot.state === "reserved"
                ? lang === "ar"
                  ? "إلغاء الحجز"
                  : "Release Reservation"
                : lang === "ar"
                  ? "حجز الطاولة"
                  : "Reserve Table"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
