import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  BoxSelect,
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  Grid3x3,
  Layers,
  Lock,
  RotateCcw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {
  DisciplineCode,
  IfcGridAxisInfo,
  IntegrityReport,
  LoadedFileEntry,
  ModelBoundingBox,
  ModelElementInfo,
} from '../types/velodocs';
import { buildProceduralBimScene } from '../utils/bimSceneBuilder';

export interface Viewport3DHandle {
  captureSnapshot: (caption?: string) => string | null;
  focusElement: (elementId: string) => void;
  resetCamera: () => void;
}

export interface IfcSceneLoadResult {
  root: THREE.Group;
  elementGroups: Map<string, THREE.Object3D>;
  gridAxes: IfcGridAxisInfo[];
  boundingBox?: ModelBoundingBox;
}

interface Viewport3DProps {
  elements: ModelElementInfo[];
  gridAxes?: IfcGridAxisInfo[];
  modelBoundingBox?: ModelBoundingBox;
  modelFile?: LoadedFileEntry | null;
  selectedElementId: string | null;
  onSelectElement: (elementId: string | null) => void;
  integrityReport: IntegrityReport;
  onRestoreMissingFiles: (files: FileList) => void;
  isPlusMode: boolean;
  onCaptureToPlus: (dataUrl: string, caption: string, elementId?: string) => void;
  onLoadIfcScene?: (
    ifcBytes: Uint8Array,
    elements: ModelElementInfo[]
  ) => Promise<IfcSceneLoadResult>;
}

type CameraPreset = 'iso' | 'top' | 'front';

interface InstancedElementHandle {
  mesh?: THREE.InstancedMesh;
  index: number;
  matrix: THREE.Matrix4;
  color: THREE.Color;
}

function getElementGroupBounds(group: THREE.Object3D): THREE.Box3 {
  const instanceBounds = group.userData.instanceBounds;
  if (instanceBounds instanceof THREE.Box3 && group.parent) {
    group.parent.updateWorldMatrix(true, false);
    return instanceBounds.clone().applyMatrix4(group.parent.matrixWorld);
  }
  return new THREE.Box3().setFromObject(group);
}

function disposeObjectResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !geometries.has(mesh.geometry)) {
      geometries.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const meshMaterials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const material of meshMaterials) {
      if (materials.has(material)) continue;
      materials.add(material);
      material.dispose();
    }
  });
}

const CAMERA_PRESETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  iso: { pos: [26, 18, 26], target: [0, 4.5, 0] },
  top: { pos: [0.01, 36, 0.01], target: [0, 3.5, 0] },
  front: { pos: [0, 7, 30], target: [0, 5, 0] },
};

const LEVEL_ORDER: Record<string, number> = {
  B2: -2,
  B1: -1,
  L00: 0,
  GF: 0,
  L01: 1,
  L02: 2,
  L03: 3,
  L04: 4,
  RF: 99,
};

function getCanonicalLevelRank(lvl: string): number {
  const u = lvl.trim().toUpperCase();
  if (u in LEVEL_ORDER) return LEVEL_ORDER[u];
  if (/(B2|BASEMENT\s*2)/.test(u)) return -2;
  if (/(B1|BASEMENT\s*1|BASEMENT)/.test(u)) return -1;
  if (/(L00|LEVEL\s*0\b|GROUND|\bGF\b|DASAR)/.test(u)) return 0;
  if (/(ROOF|ATAP|\bRF\b)/.test(u)) return 99;
  const m = u.match(/(?:LEVEL|FLOOR|LANTAI|LT\.?|FL|STOREY|L)\s*[-_.]?\s*0?(\d{1,2})\b/);
  if (m) return parseInt(m[1], 10);
  return 50;
}

function sortLevelsByElements(levels: string[], elements: ModelElementInfo[]): string[] {
  const elevMap = new Map<string, number>();
  for (const el of elements) {
    if (el.level && el.storeyElevation !== undefined && !elevMap.has(el.level)) {
      elevMap.set(el.level, el.storeyElevation);
    }
  }
  return [...levels].sort((a, b) => {
    const ea = elevMap.get(a);
    const eb = elevMap.get(b);
    if (ea !== undefined && eb !== undefined && ea !== eb) return ea - eb;
    if (ea !== undefined && eb === undefined) return -1;
    if (ea === undefined && eb !== undefined) return 1;
    const oa = getCanonicalLevelRank(a);
    const ob = getCanonicalLevelRank(b);
    if (oa !== ob) return oa - ob;
    return a.localeCompare(b);
  });
}

const _box = new THREE.Box3();
const _bboxSizeVec = new THREE.Vector3();
const _bboxCenterVec = new THREE.Vector3();

function createGridAxisBubbleTexture(
  tag: string,
  ringColorHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    ctx.clearRect(0, 0, size, size);

    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();

    ctx.lineWidth = 8;
    ctx.strokeStyle = ringColorHex;
    ctx.stroke();

    const label = tag.trim() || '?';
    const fontSize = label.length >= 4 ? 32 : label.length === 3 ? 38 : 48;
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 5), cx, cy + 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(
  function Viewport3D(
    {
      elements,
      gridAxes,
      modelBoundingBox,
      modelFile,
      selectedElementId,
      onSelectElement,
      integrityReport,
      onRestoreMissingFiles,
      isPlusMode,
      onCaptureToPlus,
      onLoadIfcScene,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const restoreInputRef = useRef<HTMLInputElement | null>(null);

    const availableLevels = React.useMemo(() => {
      const set = new Set<string>();
      elements.forEach((el) => {
        if (el.level) set.add(el.level);
      });
      return set.size > 0 ? sortLevelsByElements(Array.from(set), elements) : [];
    }, [elements]);

    const [dockExpanded, setDockExpanded] = useState(true);
    const [activeLevels, setActiveLevels] = useState<Set<string>>(() => new Set(availableLevels));
    const [activeDisciplines, setActiveDisciplines] = useState<Set<DisciplineCode>>(
      () => new Set(['AR', 'ST', 'ME', 'EL', 'PL', 'GN'])
    );
    const [showGridAxes, setShowGridAxes] = useState(true);
    const [showBoundingBox, setShowBoundingBox] = useState(false);
    const [activeGridAxisCount, setActiveGridAxisCount] = useState(0);
    const [liveModelBboxSize, setLiveModelBboxSize] = useState<[number, number, number] | null>(null);
    const [liveSelectedBboxSize, setLiveSelectedBboxSize] = useState<[number, number, number] | null>(null);
    const [hoveredElementId, setHoveredElementId] = useState<string | null>(null);
    const [webglLost, setWebglLost] = useState(false);
    const [isLoadingModel, setIsLoadingModel] = useState(false);
    const [modelLoadError, setModelLoadError] = useState<string | null>(null);

    // Ensure newly loaded models reveal all their discovered levels by default
    useEffect(() => {
      setActiveLevels(new Set(availableLevels));
    }, [availableLevels]);

    const isLocked = integrityReport.status !== 'VALID';

    // Mutable refs so React state updates never recreate the WebGL context
    const isLockedRef = useRef(isLocked);
    isLockedRef.current = isLocked;
    const selectedIdRef = useRef(selectedElementId);
    selectedIdRef.current = selectedElementId;
    const onSelectRef = useRef(onSelectElement);
    onSelectRef.current = onSelectElement;
    const levelsRef = useRef(activeLevels);
    levelsRef.current = activeLevels;
    const availableLevelsRef = useRef<Set<string>>(new Set(availableLevels));
    availableLevelsRef.current = new Set(availableLevels);
    const disciplinesRef = useRef(activeDisciplines);
    disciplinesRef.current = activeDisciplines;
    const elementsRef = useRef(elements);
    elementsRef.current = elements;
    const gridAxesPropRef = useRef(gridAxes);
    gridAxesPropRef.current = gridAxes;
    const ifcExtractedGridAxesRef = useRef<IfcGridAxisInfo[]>([]);
    const showGridRef = useRef(showGridAxes);
    showGridRef.current = showGridAxes;
    const showBboxRef = useRef(showBoundingBox);
    showBboxRef.current = showBoundingBox;
    const modelBboxPropRef = useRef(modelBoundingBox);
    modelBboxPropRef.current = modelBoundingBox;
    const onCaptureRef = useRef(onCaptureToPlus);
    onCaptureRef.current = onCaptureToPlus;
    const onLoadIfcSceneRef = useRef(onLoadIfcScene);
    onLoadIfcSceneRef.current = onLoadIfcScene;

    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      controls: OrbitControls;
      bimRoot: THREE.Group;
      gridRoot: THREE.Group;
      bboxRoot: THREE.Group;
      elementGroups: Map<string, THREE.Object3D>;
      modelNorm: {
        scale: number;
        offset: [number, number, number];
        maxY: number;
      };
      camGoalPos: THREE.Vector3 | null;
      camGoalTarget: THREE.Vector3 | null;
      requestRender: () => void;
      updateHighlights: () => void;
      applyVisibility: () => void;
      rebuildGridOverlay: () => void;
      rebuildBboxOverlay: () => void;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      captureSnapshot: (customCaption?: string) => {
        const eng = engineRef.current;
        if (!eng || isLockedRef.current) return null;
        eng.renderer.render(eng.scene, eng.camera);
        const dataUrl = eng.renderer.domElement.toDataURL('image/png');
        const activeEl = elementsRef.current.find((e) => e.id === selectedIdRef.current);
        const caption =
          customCaption ||
          (activeEl
            ? `3D View: ${activeEl.ifcClass} — ${activeEl.name}`
            : '3D BIM Isometric Snapshot');
        if (dataUrl) {
          onCaptureRef.current(dataUrl, caption, activeEl?.id);
        }
        return dataUrl;
      },
      focusElement: (elementId: string) => {
        const eng = engineRef.current;
        if (!eng || isLockedRef.current) return;
        const targetGroup = eng.elementGroups.get(elementId);
        if (!targetGroup) return;
        _box.copy(getElementGroupBounds(targetGroup));
        if (_box.isEmpty()) return;
        const center = _box.getCenter(new THREE.Vector3());
        const size = _box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 4);
        eng.camGoalTarget = center.clone();
        eng.camGoalPos = center
          .clone()
          .add(new THREE.Vector3(maxDim * 1.4, maxDim * 1.0, maxDim * 1.4));
        eng.requestRender();
      },
      resetCamera: () => {
        const eng = engineRef.current;
        if (!eng) return;
        const { pos, target } = computePresetCamera(eng.bimRoot, 'iso');
        eng.camGoalPos = pos;
        eng.camGoalTarget = target;
        eng.requestRender();
      },
    }));

    const computePresetCamera = (
      bimRoot: THREE.Group,
      preset: CameraPreset
    ): { pos: THREE.Vector3; target: THREE.Vector3 } => {
      _box.setFromObject(bimRoot);
      if (_box.isEmpty()) {
        const p = CAMERA_PRESETS[preset];
        return {
          pos: new THREE.Vector3(...p.pos),
          target: new THREE.Vector3(...p.target),
        };
      }
      const center = _box.getCenter(new THREE.Vector3());
      const size = _box.getSize(new THREE.Vector3());
      const dist = Math.max(size.x, size.y, size.z, 8) * 1.45;
      if (preset === 'top') {
        return {
          pos: new THREE.Vector3(center.x + 0.01, center.y + dist * 1.35, center.z + 0.01),
          target: center,
        };
      }
      if (preset === 'front') {
        return {
          pos: new THREE.Vector3(center.x, center.y + dist * 0.2, center.z + dist * 1.25),
          target: center,
        };
      }
      return {
        pos: new THREE.Vector3(center.x + dist * 0.95, center.y + dist * 0.72, center.z + dist * 0.95),
        target: center,
      };
    };

    // Initialize WebGL Scene once
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = (() => {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      })();

      const width = Math.max(container.clientWidth, 320);
      const height = Math.max(container.clientHeight, 240);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0f172a);
      scene.fog = new THREE.FogExp2(0x0f172a, 0.0085);

      const camera = new THREE.PerspectiveCamera(44, width / height, 0.2, 350);
      camera.position.set(...CAMERA_PRESETS.iso.pos);

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';

      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setWebglLost(true);
      };
      const handleContextRestored = () => {
        setWebglLost(false);
        requestRender();
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      // Studio environment reflections
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmremGenerator.dispose();

      // 3-Point Warm/Cool Lighting Rig (with balanced bottom bounce so undersides stay legible)
      const hemi = new THREE.HemisphereLight(0xcbe4ff, 0x475569, 0.85);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.1);
      keyLight.position.set(22, 34, 18);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 90;
      keyLight.shadow.camera.left = -24;
      keyLight.shadow.camera.right = 24;
      keyLight.shadow.camera.top = 24;
      keyLight.shadow.camera.bottom = -24;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.85);
      rimLight.position.set(-22, 16, -24);
      scene.add(rimLight);

      // Ground Datum Grid & Contact Pad
      const groundGroup = new THREE.Group();
      const padGeo = new THREE.BoxGeometry(38, 0.2, 28);
      const padMat = new THREE.MeshStandardMaterial({
        color: 0x172033,
        roughness: 0.92,
        metalness: 0.05,
      });
      const padMesh = new THREE.Mesh(padGeo, padMat);
      padMesh.position.y = -0.95;
      padMesh.receiveShadow = true;
      groundGroup.add(padMesh);

      const gridHelper = new THREE.GridHelper(56, 28, 0x334155, 0x1e293b);
      gridHelper.position.y = -0.83;
      (gridHelper.material as THREE.Material).polygonOffset = true;
      (gridHelper.material as THREE.Material).polygonOffsetFactor = -1;
      (gridHelper.material as THREE.Material).polygonOffsetUnits = -1;
      groundGroup.add(gridHelper);
      scene.add(groundGroup);

      const bimRoot = new THREE.Group();
      scene.add(bimRoot);

      const gridRoot = new THREE.Group();
      gridRoot.name = 'VeloDocs_IfcGridAxis_Group';
      scene.add(gridRoot);

      const bboxRoot = new THREE.Group();
      bboxRoot.name = 'VeloDocs_BoundingBox_Group';
      scene.add(bboxRoot);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(...CAMERA_PRESETS.iso.target);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.07;
      controls.minPolarAngle = 0.02;
      controls.maxPolarAngle = Math.PI - 0.02;
      controls.minDistance = 6;
      controls.maxDistance = 80;
      controls.enabled = !isLockedRef.current;

      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let lastTime = performance.now();

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      const engineState = {
        scene,
        camera,
        renderer,
        controls,
        bimRoot,
        gridRoot,
        bboxRoot,
        elementGroups: new Map<string, THREE.Object3D>(),
        modelNorm: {
          scale: 1,
          offset: [0, 0, 0] as [number, number, number],
          maxY: 12,
        },
        camGoalPos: null as THREE.Vector3 | null,
        camGoalTarget: null as THREE.Vector3 | null,
        requestRender: () => {},
        updateHighlights: () => {},
        applyVisibility: () => {},
        rebuildGridOverlay: () => {},
        rebuildBboxOverlay: () => {},
      };

      const requestRender = () => {
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min((now - lastTime) / 1000, 0.1);
          lastTime = now;

          let needsMore = false;

          // Smooth camera preset / focus transition
          if (engineState.camGoalPos && engineState.camGoalTarget) {
            const alpha = 1 - Math.exp(-7.5 * dt);
            camera.position.lerp(engineState.camGoalPos, alpha);
            controls.target.lerp(engineState.camGoalTarget, alpha);
            if (
              camera.position.distanceTo(engineState.camGoalPos) < 0.06 &&
              controls.target.distanceTo(engineState.camGoalTarget) < 0.06
            ) {
              camera.position.copy(engineState.camGoalPos);
              controls.target.copy(engineState.camGoalTarget);
              engineState.camGoalPos = null;
              engineState.camGoalTarget = null;
            } else {
              needsMore = true;
            }
          }

          controls.update();
          padMesh.visible = camera.position.y > -0.78;
          renderer.render(scene, camera);

          const done = () => {
            renderBusy = false;
            if (renderDirty || needsMore) requestRender();
          };
          if (isSoftwareGl) afterDraw(done);
          else done();
        });
      };

      engineState.requestRender = requestRender;

      controls.addEventListener('start', () => {
        engineState.camGoalPos = null;
        engineState.camGoalTarget = null;
      });
      controls.addEventListener('change', requestRender);

      // Raycasting interaction
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      let pointerDownPos = { x: 0, y: 0 };
      let lastHoverCheck = 0;

      const findElementIdFromObject = (obj: THREE.Object3D | null): string | null => {
        let curr: THREE.Object3D | null = obj;
        while (curr) {
          if (curr.userData && typeof curr.userData.elementId === 'string') {
            return curr.userData.elementId;
          }
          curr = curr.parent;
        }
        return null;
      };

      const isObjectHierarchyVisible = (obj: THREE.Object3D | null): boolean => {
        let curr: THREE.Object3D | null = obj;
        while (curr) {
          if (!curr.visible) return false;
          curr = curr.parent;
        }
        return true;
      };

      const findElementIdFromHit = (hit: THREE.Intersection): string | null => {
        const instanceIds = hit.object.userData.instanceElementIds;
        if (Array.isArray(instanceIds) && typeof hit.instanceId === 'number') {
          const elementId = instanceIds[hit.instanceId];
          return typeof elementId === 'string' ? elementId : null;
        }
        return findElementIdFromObject(hit.object);
      };

      const isHitSelectable = (hit: THREE.Intersection): boolean => {
        if (!isObjectHierarchyVisible(hit.object)) return false;
        const eid = findElementIdFromHit(hit);
        if (!eid) return false;
        const grp = engineState.elementGroups.get(eid);
        return grp ? grp.visible : true;
      };

      const updatePointer = (ev: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      };

      const onPointerDown = (ev: PointerEvent) => {
        pointerDownPos = { x: ev.clientX, y: ev.clientY };
      };

      const onPointerUp = (ev: PointerEvent) => {
        if (isLockedRef.current) return;
        const dist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
        if (dist > 6) return;
        updatePointer(ev);
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster
          .intersectObjects(bimRoot.children, true)
          .filter(isHitSelectable);
        if (hits.length > 0) {
          const eid = findElementIdFromHit(hits[0]);
          onSelectRef.current(eid);
        } else {
          onSelectRef.current(null);
        }
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (isLockedRef.current) return;
        const now = performance.now();
        if (now - lastHoverCheck < 50) return;
        lastHoverCheck = now;
        updatePointer(ev);
        raycaster.setFromCamera(pointer, camera);
        const hits = raycaster
          .intersectObjects(bimRoot.children, true)
          .filter(isHitSelectable);
        const eid = hits.length > 0 ? findElementIdFromHit(hits[0]) : null;
        renderer.domElement.style.cursor = eid ? 'pointer' : 'grab';
        setHoveredElementId((prev) => (prev === eid ? prev : eid));
      };

      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointermove', onPointerMove);

      engineState.updateHighlights = () => {
        const selId = selectedIdRef.current;
        const instanceHighlightColor = new THREE.Color(0x2563eb);
        const dirtyInstanceMeshes = new Set<THREE.InstancedMesh>();
        engineState.elementGroups.forEach((grp, eid) => {
          const isSelected = selId === eid;
          const isDimmed = selId !== null && !isSelected;
          const instanceHandles = grp.userData.instanceHandles as
            | InstancedElementHandle[]
            | undefined;
          if (instanceHandles) {
            for (const handle of instanceHandles) {
              if (!handle.mesh) continue;
              const color = handle.color.clone();
              if (isSelected) {
                color.lerp(instanceHighlightColor, 0.72);
              } else if (isDimmed) {
                color.multiplyScalar(0.28);
              }
              handle.mesh.setColorAt(handle.index, color);
              dirtyInstanceMeshes.add(handle.mesh);
            }
            return;
          }
          grp.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              const mesh = child as THREE.Mesh;
              const mat = mesh.material as THREE.MeshStandardMaterial;
              if (!mat || !mat.isMeshStandardMaterial) return;
              if (mesh.userData.baseEmissive === undefined) {
                mesh.userData.baseEmissive = mat.emissive.getHex();
                mesh.userData.baseOpacity = mat.opacity;
                mesh.userData.baseTransparent = mat.transparent;
              }
              if (isSelected) {
                mat.emissive.setHex(0x2563eb);
                mat.emissiveIntensity = 0.55;
                mat.opacity = mesh.userData.baseOpacity;
                mat.transparent = mesh.userData.baseTransparent;
              } else if (isDimmed) {
                mat.emissive.setHex(mesh.userData.baseEmissive);
                mat.emissiveIntensity = 0.05;
                mat.transparent = true;
                mat.opacity = Math.min(mesh.userData.baseOpacity ?? 1, 0.28);
              } else {
                mat.emissive.setHex(mesh.userData.baseEmissive);
                mat.emissiveIntensity = 0.1;
                mat.opacity = mesh.userData.baseOpacity;
                mat.transparent = mesh.userData.baseTransparent;
              }
            }
          });
        });
        dirtyInstanceMeshes.forEach((mesh) => {
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        });
        requestRender();
      };

      engineState.applyVisibility = () => {
        const activeDiscs = disciplinesRef.current;
        const activeLvls = levelsRef.current;
        const knownLvls = availableLevelsRef.current;
        const hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
        const dirtyInstanceMeshes = new Set<THREE.InstancedMesh>();
        engineState.elementGroups.forEach((grp) => {
          const disc = grp.userData.discipline as DisciplineCode;
          const lvl = (grp.userData.level as string) || 'L01';
          const levelVisible = !knownLvls.has(lvl) || activeLvls.has(lvl);
          const isVisible = activeDiscs.has(disc) && levelVisible;
          grp.visible = isVisible;
          const instanceHandles = grp.userData.instanceHandles as
            | InstancedElementHandle[]
            | undefined;
          if (instanceHandles) {
            for (const handle of instanceHandles) {
              if (!handle.mesh) continue;
              handle.mesh.setMatrixAt(
                handle.index,
                isVisible ? handle.matrix : hiddenMatrix
              );
              dirtyInstanceMeshes.add(handle.mesh);
            }
          }
        });
        dirtyInstanceMeshes.forEach((mesh) => {
          mesh.instanceMatrix.needsUpdate = true;
        });
        requestRender();
      };

      const disposeOverlayGroup = (grp: THREE.Group) => {
        const disposedGeos = new Set<THREE.BufferGeometry>();
        const disposedMats = new Set<THREE.Material>();
        const disposedMaps = new Set<THREE.Texture>();
        while (grp.children.length > 0) {
          const child = grp.children[0];
          grp.remove(child);
          child.traverse((obj) => {
            const lineOrMesh = obj as THREE.Mesh & THREE.Line & THREE.Sprite;
            if (lineOrMesh.geometry && !disposedGeos.has(lineOrMesh.geometry)) {
              disposedGeos.add(lineOrMesh.geometry);
              lineOrMesh.geometry.dispose();
            }
            const mats = Array.isArray(lineOrMesh.material)
              ? lineOrMesh.material
              : lineOrMesh.material
                ? [lineOrMesh.material]
                : [];
            for (const mt of mats) {
              const map = (mt as THREE.SpriteMaterial).map;
              if (map && !disposedMaps.has(map)) {
                disposedMaps.add(map);
                map.dispose();
              }
              if (!disposedMats.has(mt)) {
                disposedMats.add(mt);
                mt.dispose();
              }
            }
          });
        }
      };

      engineState.rebuildGridOverlay = () => {
        disposeOverlayGroup(gridRoot);

        const propAxes = gridAxesPropRef.current;
        const resolvedAxes =
          propAxes && propAxes.length > 0 ? propAxes : ifcExtractedGridAxesRef.current;
        setActiveGridAxisCount(resolvedAxes.length);

        if (!showGridRef.current || resolvedAxes.length === 0) {
          requestRender();
          return;
        }

        const { scale, offset, maxY } = engineState.modelNorm;
        const [ox, oy, oz] = offset;
        const maxAniso = renderer.capabilities.getMaxAnisotropy();
        const bubbleSpriteMatCache = new Map<string, THREE.SpriteMaterial>();
        const getBubbleSpriteMaterial = (tag: string, colorHex: string) => {
          const key = `${tag.trim() || '?'}:${colorHex}`;
          let spriteMat = bubbleSpriteMatCache.get(key);
          if (!spriteMat) {
            const tex = createGridAxisBubbleTexture(tag, colorHex, maxAniso);
            spriteMat = new THREE.SpriteMaterial({
              map: tex,
              transparent: true,
              depthWrite: false,
            });
            bubbleSpriteMatCache.set(key, spriteMat);
          }
          return spriteMat;
        };

        for (const axis of resolvedAxes) {
          if (!axis.points || axis.points.length < 2) continue;
          const colorHex =
            axis.axisType === 'V'
              ? '#fbbf24'
              : axis.axisType === 'W'
                ? '#a78bfa'
                : '#38bdf8';
          const colorNum =
            axis.axisType === 'V'
              ? 0xfbbf24
              : axis.axisType === 'W'
                ? 0xa78bfa
                : 0x38bdf8;

          const pts = axis.points
            .filter(
              (pt) =>
                Array.isArray(pt) &&
                pt.length >= 3 &&
                Number.isFinite(pt[0]) &&
                Number.isFinite(pt[1]) &&
                Number.isFinite(pt[2])
            )
            .map((pt) => {
              const vx = pt[0] * scale + ox;
              let vy = pt[1] * scale + oy;
              const vz = pt[2] * scale + oz;
              // Clamp far eccentric Z=0 survey grids onto ground datum plane so grid remains visible
              if (vy < -3.5 || vy > maxY + 3.5) {
                vy = -0.78;
              }
              return new THREE.Vector3(vx, vy, vz);
            });
          if (pts.length < 2) continue;

          const first = pts[0];
          const second = pts[1];
          const last = pts[pts.length - 1];
          const prevLast = pts[pts.length - 2];

          const startDir = new THREE.Vector3().subVectors(first, second);
          if (startDir.lengthSq() > 1e-6) {
            startDir.normalize().multiplyScalar(0.55);
          }
          const endDir = new THREE.Vector3().subVectors(last, prevLast);
          if (endDir.lengthSq() > 1e-6) {
            endDir.normalize().multiplyScalar(0.55);
          }

          const linePts = [
            first.clone().add(startDir),
            ...pts.slice(1, -1),
            last.clone().add(endDir),
          ];

          const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
          const lineMat = new THREE.LineDashedMaterial({
            color: colorNum,
            dashSize: 0.45,
            gapSize: 0.22,
            transparent: true,
            opacity: 0.82,
          });
          const line = new THREE.Line(lineGeo, lineMat);
          line.computeLineDistances();
          line.renderOrder = 2;
          gridRoot.add(line);

          const startBubblePos = linePts[0].clone().add(startDir.clone().multiplyScalar(0.75));
          const endBubblePos = linePts[linePts.length - 1]
            .clone()
            .add(endDir.clone().multiplyScalar(0.75));

          const bubbleMat = getBubbleSpriteMaterial(axis.axisTag, colorHex);
          for (const bubblePos of [startBubblePos, endBubblePos]) {
            const sprite = new THREE.Sprite(bubbleMat);
            sprite.position.copy(bubblePos);
            sprite.scale.set(0.92, 0.92, 1);
            sprite.renderOrder = 3;
            gridRoot.add(sprite);
          }
        }

        requestRender();
      };

      engineState.rebuildBboxOverlay = () => {
        disposeOverlayGroup(bboxRoot);

        const invScale =
          engineState.modelNorm.scale > 1e-6 ? 1 / engineState.modelNorm.scale : 1;

        _box.setFromObject(bimRoot);
        if (!_box.isEmpty()) {
          _box.getSize(_bboxSizeVec);
          if (modelBboxPropRef.current) {
            setLiveModelBboxSize(modelBboxPropRef.current.size);
          } else {
            setLiveModelBboxSize([
              Math.round(_bboxSizeVec.x * invScale * 100) / 100,
              Math.round(_bboxSizeVec.y * invScale * 100) / 100,
              Math.round(_bboxSizeVec.z * invScale * 100) / 100,
            ]);
          }
        } else {
          setLiveModelBboxSize(modelBboxPropRef.current?.size ?? null);
        }

        const selId = selectedIdRef.current;
        const selGrp = selId ? engineState.elementGroups.get(selId) : undefined;
        let selBoxCopy: THREE.Box3 | null = null;
        if (selGrp) {
          const selBox = getElementGroupBounds(selGrp);
          if (!selBox.isEmpty()) {
            selBox.getSize(_bboxSizeVec);
            setLiveSelectedBboxSize([
              Math.round(_bboxSizeVec.x * invScale * 100) / 100,
              Math.round(_bboxSizeVec.y * invScale * 100) / 100,
              Math.round(_bboxSizeVec.z * invScale * 100) / 100,
            ]);
            selBoxCopy = selBox.clone().expandByScalar(0.03);
          } else {
            setLiveSelectedBboxSize(null);
          }
        } else {
          setLiveSelectedBboxSize(null);
        }

        if (showBboxRef.current) {
          if (!_box.isEmpty()) {
            const modelHelper = new THREE.Box3Helper(_box.clone().expandByScalar(0.05), 0x22d3ee);
            const mat = modelHelper.material as THREE.LineBasicMaterial;
            mat.transparent = true;
            mat.opacity = 0.7;
            modelHelper.renderOrder = 3;
            bboxRoot.add(modelHelper);
          }

          if (selBoxCopy) {
            const selHelper = new THREE.Box3Helper(selBoxCopy, 0xf59e0b);
            const mat = selHelper.material as THREE.LineBasicMaterial;
            mat.transparent = true;
            mat.opacity = 0.95;
            selHelper.renderOrder = 4;
            bboxRoot.add(selHelper);
          }
        }

        requestRender();
      };

      engineRef.current = engineState;

      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.max(entry.contentRect.width, 200);
          const h = Math.max(entry.contentRect.height, 200);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          requestRender();
        }
      });
      resizeObserver.observe(container);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      requestRender();

      return () => {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        disposeOverlayGroup(gridRoot);
        disposeOverlayGroup(bboxRoot);
        padGeo.dispose();
        padMat.dispose();
        gridHelper.geometry.dispose();
        (gridHelper.material as THREE.Material).dispose();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        controls.dispose();
        envTex.dispose();
        renderer.dispose();
        engineRef.current = null;
      };
    }, []);

    // Rebuild 3D geometry whenever elements or uploaded IFC/GLB model changes
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      let cancelled = false;

      const clearBimRoot = () => {
        disposeObjectResources(eng.bimRoot);
        while (eng.bimRoot.children.length > 0) {
          eng.bimRoot.remove(eng.bimRoot.children[0]);
        }
        eng.elementGroups.clear();
      };

      clearBimRoot();
      ifcExtractedGridAxesRef.current = [];
      setModelLoadError(null);

      const frameImmediately = () => {
        const { pos, target } = computePresetCamera(eng.bimRoot, 'iso');
        eng.camGoalPos = null;
        eng.camGoalTarget = null;
        eng.camera.position.copy(pos);
        eng.controls.target.copy(target);
        eng.controls.update();
      };

      const cloneMaterialsPerGroup = (grp: THREE.Object3D) => {
        const clonedByUuid = new Map<string, THREE.Material>();
        grp.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            if (mesh.material && !Array.isArray(mesh.material)) {
              const orig = mesh.material;
              let cloned = clonedByUuid.get(orig.uuid);
              if (!cloned) {
                cloned = orig.clone();
                clonedByUuid.set(orig.uuid, cloned);
              }
              mesh.material = cloned;
            }
          }
        });
      };

      const registerGroup = (
        id: string,
        level: string,
        discipline: DisciplineCode,
        grp: THREE.Object3D
      ) => {
        grp.userData.elementId = id;
        grp.userData.level = level;
        grp.userData.discipline = discipline;
        grp.traverse((child) => {
          child.userData.elementId = id;
        });
        cloneMaterialsPerGroup(grp);
        eng.bimRoot.add(grp);
        eng.elementGroups.set(id, grp);
      };

      const normalizeModelGroup = (targetModel: THREE.Object3D) => {
        _box.setFromObject(targetModel);
        if (_box.isEmpty()) {
          eng.modelNorm = { scale: 1, offset: [0, 0, 0], maxY: 12 };
          return;
        }
        _box.getCenter(_bboxCenterVec);
        _box.getSize(_bboxSizeVec);
        const maxDim = Math.max(_bboxSizeVec.x, _bboxSizeVec.y, _bboxSizeVec.z, 1);
        const scale = 18 / maxDim;
        const ox = -_bboxCenterVec.x * scale;
        const oy = -_box.min.y * scale - 0.8;
        const oz = -_bboxCenterVec.z * scale;
        targetModel.scale.setScalar(scale);
        targetModel.position.set(ox, oy, oz);
        eng.modelNorm = {
          scale,
          offset: [ox, oy, oz],
          maxY: _bboxSizeVec.y * scale - 0.8,
        };
      };

      const lowerName = modelFile?.name.toLowerCase() || '';
      const isGlbUpload =
        Boolean(modelFile) && (lowerName.endsWith('.glb') || lowerName.endsWith('.gltf'));
      const isIfcUpload = Boolean(modelFile) && lowerName.endsWith('.ifc');

      if (isIfcUpload && modelFile) {
        const loadIfcScene = onLoadIfcSceneRef.current;
        if (!loadIfcScene) {
          setIsLoadingModel(false);
          setModelLoadError(
            'Viewer standalone hanya mendukung model GLB/GLTF tertanam (bukan file .IFC mentah).'
          );
          eng.rebuildGridOverlay();
          eng.rebuildBboxOverlay();
          eng.requestRender();
        } else {
          setIsLoadingModel(true);
          (async () => {
            try {
              const { root, elementGroups, gridAxes: ifcAxes } = await loadIfcScene(
                modelFile.bytes,
                elements
              );
            if (cancelled) {
                disposeObjectResources(root);
              return;
            }

            ifcExtractedGridAxesRef.current = ifcAxes;

            if (root.children.length === 0) {
              setModelLoadError(
                'Model IFC berhasil dibaca, namun tidak memiliki geometri solid 3D.'
              );
              setIsLoadingModel(false);
              eng.rebuildGridOverlay();
              eng.rebuildBboxOverlay();
              eng.requestRender();
              return;
            }

            normalizeModelGroup(root);

            elementGroups.forEach((grp, eid) => {
              eng.elementGroups.set(eid, grp);
            });

            eng.bimRoot.add(root);
            frameImmediately();
            eng.applyVisibility();
            eng.updateHighlights();
            eng.rebuildGridOverlay();
            eng.rebuildBboxOverlay();
            eng.requestRender();
          } catch (err) {
            if (!cancelled) {
              setModelLoadError(
                err instanceof Error ? err.message : 'Gagal memuat geometri 3D IFC.'
              );
            }
            } finally {
              if (!cancelled) setIsLoadingModel(false);
            }
          })();
        }
      } else if (isGlbUpload && modelFile) {
        setIsLoadingModel(true);
        (async () => {
          const loader = new GLTFLoader();
          try {
            await MeshoptDecoder.ready;
            loader.setMeshoptDecoder(MeshoptDecoder);
          } catch {
            // Proceed even if MeshoptDecoder WASM initialization is skipped
          }
          if (cancelled) return;
          const copy = new Uint8Array(modelFile.bytes.byteLength);
          copy.set(modelFile.bytes);
          try {
            loader.parse(
              copy.buffer,
              '',
              (gltf) => {
                if (cancelled) {
                  disposeObjectResources(gltf.scene);
                  return;
                }
                const model = gltf.scene;
                normalizeModelGroup(model);

                const taggedGroups = new Map<string, THREE.Object3D>();
                model.traverse((child) => {
                  const eid = child.userData?.elementId;
                  if (typeof eid === 'string' && eid.length > 0 && !taggedGroups.has(eid)) {
                    taggedGroups.set(eid, child);
                  }
                });

                if (taggedGroups.size > 0) {
                  taggedGroups.forEach((grp, eid) => {
                    const matchedEl = elements.find((e) => e.id === eid);
                    if (!grp.userData.level) {
                      grp.userData.level = matchedEl?.level || 'L01';
                    }
                    if (!grp.userData.discipline) {
                      grp.userData.discipline = matchedEl?.discipline || 'AR';
                    }
                    cloneMaterialsPerGroup(grp);
                    eng.elementGroups.set(eid, grp);
                  });
                } else {
                  let meshIdx = 0;
                  model.traverse((child) => {
                    if ((child as THREE.Mesh).isMesh) {
                      const matchedEl = elements[meshIdx % Math.max(elements.length, 1)];
                      const eid = matchedEl ? matchedEl.id : child.name || `GLB-${meshIdx}`;
                      child.userData.elementId = eid;
                      child.userData.level = matchedEl?.level || 'L01';
                      child.userData.discipline = matchedEl?.discipline || 'AR';
                      cloneMaterialsPerGroup(child);
                      eng.elementGroups.set(eid, child);
                      meshIdx++;
                    }
                  });
                }
                eng.bimRoot.add(model);
                frameImmediately();
                eng.applyVisibility();
                eng.updateHighlights();
                eng.rebuildGridOverlay();
                eng.rebuildBboxOverlay();
                eng.requestRender();
                setIsLoadingModel(false);
              },
              () => {
                if (cancelled) return;
                setModelLoadError('Gagal mem-parsing berkas 3D GLB/GLTF.');
                setIsLoadingModel(false);
                eng.requestRender();
              }
            );
          } catch {
            if (!cancelled) {
              setModelLoadError('Gagal mem-parsing berkas 3D GLB/GLTF.');
              setIsLoadingModel(false);
              eng.requestRender();
            }
          }
        })();
      } else {
        setIsLoadingModel(false);
        buildProceduralBimScene(elements, registerGroup);
        _box.setFromObject(eng.bimRoot);
        const procMaxY = !_box.isEmpty() ? _box.max.y : 12;
        eng.modelNorm = { scale: 1, offset: [0, 0, 0], maxY: procMaxY };
        frameImmediately();
        eng.applyVisibility();
        eng.updateHighlights();
        eng.rebuildGridOverlay();
        eng.rebuildBboxOverlay();
        eng.requestRender();
      }

      return () => {
        cancelled = true;
      };
    }, [elements, modelFile]);

    // Sync lock state to OrbitControls
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.controls.enabled = !isLocked;
      eng.requestRender();
    }, [isLocked]);

    // Sync selected highlight & selected element bounding box
    useEffect(() => {
      engineRef.current?.updateHighlights();
      engineRef.current?.rebuildBboxOverlay();
    }, [selectedElementId]);

    // Sync IfcGridAxis overlay when prop or toggle changes
    useEffect(() => {
      engineRef.current?.rebuildGridOverlay();
    }, [gridAxes, showGridAxes]);

    // Sync Bounding Box overlay when toggle or modelBoundingBox prop changes
    useEffect(() => {
      engineRef.current?.rebuildBboxOverlay();
    }, [showBoundingBox, modelBoundingBox]);

    // Sync discipline and floor-level visibility
    useEffect(() => {
      engineRef.current?.applyVisibility();
    }, [activeDisciplines, activeLevels]);

    const toggleLevel = (lvl: string) => {
      setHoveredElementId(null);
      setActiveLevels((prev) => {
        const next = new Set(prev);
        if (next.has(lvl)) {
          next.delete(lvl);
          const selEl = elements.find((e) => e.id === selectedElementId);
          if (selEl && selEl.level === lvl) {
            onSelectElement(null);
          }
        } else {
          next.add(lvl);
        }
        return next;
      });
    };

    const showAllLevels = () => {
      setActiveLevels(new Set(availableLevels));
    };

    const toggleDiscipline = (disc: DisciplineCode) => {
      setHoveredElementId(null);
      setActiveDisciplines((prev) => {
        const next = new Set(prev);
        if (next.has(disc)) {
          if (next.size > 1) {
            next.delete(disc);
            const selEl = elements.find((e) => e.id === selectedElementId);
            if (selEl && selEl.discipline === disc) {
              onSelectElement(null);
            }
          }
        } else {
          next.add(disc);
        }
        return next;
      });
    };

    const setCameraPreset = (preset: CameraPreset) => {
      const eng = engineRef.current;
      if (!eng || isLocked) return;
      const { pos, target } = computePresetCamera(eng.bimRoot, preset);
      eng.camGoalPos = pos;
      eng.camGoalTarget = target;
      eng.requestRender();
    };

    const activeElement =
      elements.find((e) => e.id === selectedElementId) ||
      elements.find((e) => e.id === hoveredElementId) ||
      null;

    return (
      <div className="relative w-full h-full bg-slate-900 overflow-hidden select-none">
        {/* Isolated WebGL Mount Container */}
        <div
          ref={mountRef}
          className={`w-full h-full ${isLocked ? 'pointer-events-none opacity-45 grayscale' : ''}`}
        />

        {/* WebGL Context Lost Fallback */}
        {webglLost && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/90 text-slate-200 p-6">
            <div className="max-w-md text-center space-y-2">
              <p className="font-display text-lg font-semibold">WebGL Context Suspended</p>
              <p className="text-sm text-slate-400">
                Browser menunda konteks render perangkat keras. Pemulihan otomatis sedang berjalan.
              </p>
            </div>
          </div>
        )}

        {/* IFC / GLB Model Loading or Error Notice */}
        {!isLocked && (isLoadingModel || modelLoadError) && (
          <div className="absolute top-3 right-3 z-10 max-w-sm">
            <div
              className={`rounded-lg px-3.5 py-2 text-xs font-medium border shadow-lg ${
                modelLoadError
                  ? 'bg-red-950/90 border-red-500/60 text-red-200'
                  : 'bg-slate-950/90 border-blue-500/50 text-blue-200'
              }`}
            >
              {modelLoadError || 'Memproses geometri 3D model IFC...'}
            </div>
          </div>
        )}

        {/* Top-Left Minimal IFC Element Inspection Readout */}
        {!isLocked && (
          <div className="absolute top-3 left-3 z-10 pointer-events-none max-w-md">
            <div className="bg-slate-950/90 border border-slate-700/80 rounded-lg px-3.5 py-2.5 text-slate-100 shadow-lg">
              {activeElement ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
                    <span className="text-blue-400 font-semibold">{activeElement.ifcClass}</span>
                    {activeElement.expressId !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>#{activeElement.expressId}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{activeElement.storeyName || activeElement.level}</span>
                  </div>
                  <p className="text-sm font-medium text-white truncate">{activeElement.name}</p>
                  <div className="grid grid-cols-1 gap-0.5 text-[11px] text-slate-300 font-mono">
                    {activeElement.objectType && activeElement.objectType !== activeElement.name && (
                      <div className="truncate">
                        <span className="text-slate-500">ObjectType: </span>
                        <span>{activeElement.objectType}</span>
                      </div>
                    )}
                    {activeElement.tag && (
                      <div className="truncate">
                        <span className="text-slate-500">Tag: </span>
                        <span>{activeElement.tag}</span>
                      </div>
                    )}
                    {activeElement.material && (
                      <div className="truncate">
                        <span className="text-slate-500">Material: </span>
                        <span>{activeElement.material}</span>
                      </div>
                    )}
                    {activeElement.globalId && (
                      <div className="truncate">
                        <span className="text-slate-500">GlobalId: </span>
                        <span>{activeElement.globalId}</span>
                      </div>
                    )}
                    {(activeElement.bboxSize ||
                      (activeElement.id === selectedElementId && liveSelectedBboxSize)) && (() => {
                      const bs =
                        activeElement.bboxSize ||
                        (activeElement.id === selectedElementId ? liveSelectedBboxSize : null);
                      if (!bs) return null;
                      return (
                        <div className="truncate">
                          <span className="text-amber-400">BBox (P×L×T): </span>
                          <span>
                            {bs[0].toFixed(2)}m × {bs[2].toFixed(2)}m × {bs[1].toFixed(2)}m
                          </span>
                        </div>
                      );
                    })()}
                    {activeElement.ifcParameters &&
                      Object.entries(activeElement.ifcParameters)
                        .slice(0, 4)
                        .map(([k, v]) => (
                          <div key={k} className="truncate">
                            <span className="text-slate-500">{k}: </span>
                            <span>{typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v)}</span>
                          </div>
                        ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1 text-xs text-slate-300">
                  <div>
                    {elements.length === 0 && !modelFile
                      ? 'Belum ada model 3D yang dimuat. Unggah file .IFC di Package Generator.'
                      : 'Klik elemen 3D pada model untuk menyaring gambar kerja PDF terkait'}
                  </div>
                  {(activeGridAxisCount > 0 || (showBoundingBox && liveModelBboxSize)) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
                      {activeGridAxisCount > 0 && (
                        <span className="text-sky-400">IfcGridAxis: {activeGridAxisCount}</span>
                      )}
                      {showBoundingBox && liveModelBboxSize && (
                        <span className="text-cyan-300">
                          BBox Model: {liveModelBboxSize[0].toFixed(2)} ×{' '}
                          {liveModelBboxSize[2].toFixed(2)} × {liveModelBboxSize[1].toFixed(2)} m
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Collapsible Bottom Control Dock */}
        {!isLocked && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 w-auto max-w-[94%]">
            <div className="flex justify-center mb-1.5">
              <button
                type="button"
                onClick={() => setDockExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-black hover:bg-neutral-800 border border-neutral-700 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
              >
                {dockExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
                <span>{dockExpanded ? 'Sembunyikan Kontrol 3D' : 'Tampilkan Kontrol 3D'}</span>
              </button>
            </div>

            {dockExpanded && (
              <div className="bg-slate-950/95 border border-slate-700/80 rounded-xl px-4 py-2.5 shadow-xl flex flex-wrap items-center gap-4 text-xs text-slate-200">
                <details className="relative shrink-0">
                  <summary className="inline-flex list-none cursor-pointer items-center gap-1.5 rounded border border-slate-700 bg-black px-2.5 py-1 text-xs text-slate-200 transition-colors hover:bg-neutral-800 [&::-webkit-details-marker]:hidden">
                    <Layers className="w-3.5 h-3.5 text-blue-400" />
                    <span>Level ({activeLevels.size}/{availableLevels.length})</span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  </summary>
                  <div className="absolute bottom-full left-0 z-30 mb-1 flex max-h-60 min-w-36 flex-col gap-1 overflow-y-auto rounded-lg border border-slate-700 bg-slate-950 p-2 shadow-xl">
                    {availableLevels.map((lvl) => {
                      const visible = activeLevels.has(lvl);
                      return (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => toggleLevel(lvl)}
                          title={
                            visible
                              ? `Sembunyikan elemen ${lvl}`
                              : `Tampilkan elemen ${lvl}`
                          }
                          className={`w-full rounded border px-2 py-1 text-left font-mono text-xs transition-colors ${
                            visible
                              ? 'border-white/60 bg-black font-medium text-white'
                              : 'border-neutral-800 bg-neutral-900 text-white/45 line-through hover:text-white'
                          }`}
                        >
                          {lvl}
                        </button>
                      );
                    })}
                    {activeLevels.size < availableLevels.length && (
                      <button
                        type="button"
                        onClick={showAllLevels}
                        className="w-full whitespace-nowrap rounded border border-neutral-700 bg-black px-2 py-1 text-left text-xs font-medium text-white transition-colors hover:bg-neutral-800"
                      >
                        Semua
                      </button>
                    )}
                  </div>
                </details>

                <div className="h-5 w-px bg-slate-800 hidden sm:block" />

                <details className="relative shrink-0">
                  <summary className="inline-flex list-none cursor-pointer items-center gap-1.5 rounded border border-slate-700 bg-black px-2.5 py-1 text-xs text-slate-200 transition-colors hover:bg-neutral-800 [&::-webkit-details-marker]:hidden">
                    <Eye className="w-3.5 h-3.5 text-slate-400" />
                    <span>
                      Disiplin (
                      {(['AR', 'ST', 'ME', 'EL'] as DisciplineCode[]).filter((disc) =>
                        activeDisciplines.has(disc)
                      ).length}
                      /4)
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  </summary>
                  <div className="absolute bottom-full left-0 z-30 mb-1 flex min-w-36 flex-col gap-1 rounded-lg border border-slate-700 bg-slate-950 p-2 shadow-xl">
                    {(['AR', 'ST', 'ME', 'EL'] as DisciplineCode[]).map((disc) => {
                      const active = activeDisciplines.has(disc);
                      return (
                        <button
                          key={disc}
                          type="button"
                          onClick={() => toggleDiscipline(disc)}
                          className={`w-full rounded border px-2 py-1 text-left font-mono text-xs transition-colors ${
                            active
                              ? 'border-white/60 bg-black font-medium text-white'
                              : 'border-neutral-800 bg-neutral-900 text-white/45 hover:text-white'
                          }`}
                        >
                          {disc}
                        </button>
                      );
                    })}
                  </div>
                </details>

                <div className="h-5 w-px bg-slate-800 hidden sm:block" />

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCameraPreset('iso')}
                    className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 border border-neutral-700 text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Iso
                  </button>
                  <button
                    type="button"
                    onClick={() => setCameraPreset('top')}
                    className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 border border-neutral-700 text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Plan
                  </button>
                  <button
                    type="button"
                    onClick={() => setCameraPreset('front')}
                    className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 border border-neutral-700 text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Elevasi
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGridAxes((v) => !v)}
                    disabled={activeGridAxisCount === 0}
                    title={
                      activeGridAxisCount > 0
                        ? `Tampilkan / sembunyikan ${activeGridAxisCount} sumbu IfcGridAxis`
                        : 'Model ini tidak memiliki data IfcGridAxis'
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-mono text-xs border transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                      showGridAxes && activeGridAxisCount > 0
                        ? 'bg-black text-sky-300 border-sky-400/70 font-medium'
                        : 'bg-neutral-900 text-white/60 border-neutral-800 hover:text-white'
                    }`}
                  >
                    <Grid3x3 className="w-3.5 h-3.5" />
                    <span>Grid ({activeGridAxisCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBoundingBox((v) => !v)}
                    title="Tampilkan / sembunyikan Bounding Box 3D model dan elemen terpilih"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-mono text-xs border transition-colors whitespace-nowrap shrink-0 ${
                      showBoundingBox
                        ? 'bg-black text-cyan-300 border-cyan-400/70 font-medium'
                        : 'bg-neutral-900 text-white/60 border-neutral-800 hover:text-white'
                    }`}
                  >
                    <BoxSelect className="w-3.5 h-3.5" />
                    <span>BBox</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectElement(null);
                      setActiveLevels(new Set(availableLevels));
                      setActiveDisciplines(new Set(['AR', 'ST', 'ME', 'EL', 'PL', 'GN']));
                      setCameraPreset('iso');
                    }}
                    title="Reset tampilan 3D"
                    className="p-1.5 rounded bg-black hover:bg-neutral-800 border border-neutral-700 text-white transition-colors shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {isPlusMode && (
                  <>
                    <div className="h-5 w-px bg-slate-800 hidden sm:block" />
                    <button
                      type="button"
                      onClick={() => {
                        const eng = engineRef.current;
                        if (!eng) return;
                        eng.renderer.render(eng.scene, eng.camera);
                        const dataUrl = eng.renderer.domElement.toDataURL('image/png');
                        const el = elements.find((e) => e.id === selectedElementId);
                        const caption = el
                          ? `3D Snapshot: ${el.ifcClass} — ${el.name} (${el.storeyName || el.level})`
                          : '3D BIM Viewport Snapshot';
                        onCaptureToPlus(dataUrl, caption, el?.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-black hover:bg-neutral-800 border border-white/50 text-white font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Capture ke PDF+</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* STRICT FAIL-SAFE INTEGRITY LOCK OVERLAY */}
        {isLocked && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/90 p-6">
            <div className="w-full max-w-lg bg-slate-900 border border-red-500/60 rounded-xl p-6 text-slate-100 shadow-2xl space-y-4">
              <div className="flex items-start gap-3.5">
                <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-400 shrink-0">
                  <Lock className="w-6 h-6" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs font-mono text-red-400 font-semibold">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>PACKAGE INCOMPLETE · 3D CANVAS LOCKED</span>
                  </div>
                  <h3 className="font-display text-lg font-semibold text-white">
                    Validasi Integritas Paket Gagal
                  </h3>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {integrityReport.summaryMessage} Untuk mencegah penggunaan gambar kerja yang
                    tidak lengkap di lapangan, interaksi 3D dikunci hingga seluruh PDF tersedia.
                  </p>
                </div>
              </div>

              {integrityReport.missingFiles.length > 0 && (
                <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 max-h-44 overflow-y-auto space-y-2">
                  <p className="text-xs font-medium text-slate-400">
                    Daftar File PDF yang Hilang / Tidak Cocok ({integrityReport.missingFiles.length} file):
                  </p>
                  <ul className="space-y-1.5">
                    {integrityReport.missingFiles.map((mf) => (
                      <li
                        key={mf.id}
                        className="flex items-center justify-between gap-3 text-xs font-mono bg-red-950/30 border border-red-900/40 rounded px-2.5 py-1.5 text-red-200"
                      >
                        <span className="truncate">{mf.relativePath}</span>
                        <span className="text-red-400 shrink-0">{mf.reason}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  Terverifikasi: {integrityReport.foundCount}/{integrityReport.totalRequired} PDF
                </span>
                <input
                  ref={restoreInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.json,.ifc"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      onRestoreMissingFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-black hover:bg-neutral-800 border border-neutral-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  <span>Lengkapi File PDF yang Hilang</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);

