import * as THREE from 'three';
import IfcParserWorker from '../workers/ifcParserWorker?worker';
import { IfcGridAxisInfo, ModelBoundingBox, ModelElementInfo } from '../types/velodocs';
import { formatIfcClassName } from './ifcClassName';
import type { IfcStoreyInfo, SerializedIfcModel } from './ifcCore';

export { formatIfcClassName };
export type { IfcStoreyInfo };

const MAX_CACHED_IFC_MODELS = 3;
const parsedModelCache = new Map<string, SerializedIfcModel>();
const inFlightParseMap = new Map<string, Promise<SerializedIfcModel>>();

interface IfcInstanceHandle {
  mesh?: THREE.InstancedMesh;
  index: number;
  matrix: THREE.Matrix4;
  color: THREE.Color;
  bucketKey: string;
}

function computeIfcCacheKey(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  let hash = 0x811c9dc5 ^ len;
  const step = Math.max(1, Math.floor(len / 2048));
  for (let i = 0; i < len; i += step) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  const tailStart = Math.max(0, len - 64);
  for (let i = tailStart; i < len; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return `${len}:${hash >>> 0}`;
}

let workerSingleton: Worker | null = null;
let workerDisabled = false;
let nextWorkerReqId = 1;
const pendingWorkerRequests = new Map<
  number,
  { resolve: (res: SerializedIfcModel) => void; reject: (err: Error) => void }
>();

function getOrCreateIfcWorker(): Worker | null {
  if (
    workerDisabled ||
    typeof Worker === 'undefined' ||
    typeof window === 'undefined' ||
    window.location.protocol === 'file:'
  ) {
    return null;
  }
  if (!workerSingleton) {
    try {
      const worker = new IfcParserWorker();
      worker.onmessage = (
        event: MessageEvent<
          | { id: number; ok: true; result: SerializedIfcModel }
          | { id: number; ok: false; error: string }
        >
      ) => {
        const msg = event.data;
        const pending = pendingWorkerRequests.get(msg.id);
        if (!pending) return;
        pendingWorkerRequests.delete(msg.id);
        if (msg.ok) {
          pending.resolve(msg.result);
        } else {
          pending.reject(new Error(msg.error || 'Worker IFC gagal memproses model.'));
        }
      };
      worker.onerror = () => {
        workerDisabled = true;
        workerSingleton = null;
        for (const [id, pending] of pendingWorkerRequests.entries()) {
          pendingWorkerRequests.delete(id);
          pending.reject(new Error('IFC Web Worker error'));
        }
      };
      workerSingleton = worker;
    } catch {
      workerDisabled = true;
      return null;
    }
  }
  return workerSingleton;
}

async function runIfcParseInWorkerOrFallback(ifcBytes: Uint8Array): Promise<SerializedIfcModel> {
  const worker = getOrCreateIfcWorker();
  if (worker) {
    try {
      const wasmBaseUrl = new URL('/wasm/', window.location.origin).href;
      const reqId = nextWorkerReqId++;
      // Copy slice before transfer so caller's LoadedFileEntry.bytes remains valid
      const copy = ifcBytes.slice();
      return await new Promise<SerializedIfcModel>((resolve, reject) => {
        pendingWorkerRequests.set(reqId, { resolve, reject });
        worker.postMessage({ id: reqId, ifcBytes: copy, wasmBaseUrl }, [copy.buffer]);
      });
    } catch {
      // Fall back cleanly to main-thread web-ifc if worker fails (e.g. strict CSP/offline)
    }
  }
  const { extractAndTessellateIfcCore } = await import('./ifcCore');
  return extractAndTessellateIfcCore(ifcBytes, '/wasm/');
}

async function getOrParseIfcModel(ifcBytes: Uint8Array): Promise<SerializedIfcModel> {
  const key = computeIfcCacheKey(ifcBytes);
  const cached = parsedModelCache.get(key);
  if (cached) {
    // Refresh LRU order
    parsedModelCache.delete(key);
    parsedModelCache.set(key, cached);
    return cached;
  }

  let promise = inFlightParseMap.get(key);
  if (!promise) {
    promise = runIfcParseInWorkerOrFallback(ifcBytes)
      .then((model) => {
        if (parsedModelCache.size >= MAX_CACHED_IFC_MODELS) {
          const oldestKey = parsedModelCache.keys().next().value;
          if (oldestKey) parsedModelCache.delete(oldestKey);
        }
        parsedModelCache.set(key, model);
        return model;
      })
      .finally(() => {
        inFlightParseMap.delete(key);
      });
    inFlightParseMap.set(key, promise);
  }

  return promise;
}

/**
 * Extracts real BIM elements (matching actual 3D geometry expressIDs) from an uploaded .ifc file via web-ifc.
 * Runs in a Web Worker and caches tessellation buffers for zero-reparse 3D preview & GLB export.
 */
export async function extractIfcModelData(ifcBytes: Uint8Array): Promise<{
  elements: ModelElementInfo[];
  storeys: IfcStoreyInfo[];
  gridAxes: IfcGridAxisInfo[];
  boundingBox?: ModelBoundingBox;
}> {
  const parsed = await getOrParseIfcModel(ifcBytes);
  return {
    elements: parsed.elements,
    storeys: parsed.storeys,
    gridAxes: parsed.gridAxes || [],
    boundingBox: parsed.boundingBox,
  };
}

export async function extractIfcElements(ifcBytes: Uint8Array): Promise<ModelElementInfo[]> {
  const data = await extractIfcModelData(ifcBytes);
  return data.elements;
}

/**
 * Reconstructs a Three.js BIM scene from cached single-pass IFC tessellation buffers
 * (or runs Web Worker extraction+tessellation if not cached yet), preserving
 * elementId, level, discipline, colors, transforms, openings, gridAxes, and boundingBox.
 */
export async function buildIfcThreeScene(
  ifcBytes: Uint8Array,
  elements: ModelElementInfo[]
): Promise<{
  root: THREE.Group;
  elementGroups: Map<string, THREE.Object3D>;
  gridAxes: IfcGridAxisInfo[];
  boundingBox?: ModelBoundingBox;
}> {
  const parsed = await getOrParseIfcModel(ifcBytes);

  const root = new THREE.Group();
  root.name = 'VeloDocs_IFC_Model';
  const elementGroups = new Map<string, THREE.Object3D>();

  const byExpressId = new Map<number, ModelElementInfo>();
  for (const el of elements) {
    if (typeof el.expressId === 'number') {
      byExpressId.set(el.expressId, el);
    }
  }

  const geometryCache = new Map<number, THREE.BufferGeometry>();
  for (const g of parsed.geometries) {
    const bufferGeo = new THREE.BufferGeometry();
    bufferGeo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
    bufferGeo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
    bufferGeo.setIndex(new THREE.BufferAttribute(g.indices, 1));
    if (!g.hasNormal) {
      bufferGeo.computeVertexNormals();
    }
    bufferGeo.computeBoundingBox();
    geometryCache.set(g.geomId, bufferGeo);
  }

  const materialCache = new Map<string, THREE.MeshStandardMaterial>();
  const instanceBuckets = new Map<
    string,
    {
      geometry: THREE.BufferGeometry;
      material: THREE.MeshStandardMaterial;
      placements: Array<{
        elementId: string;
        matrix: THREE.Matrix4;
        color: THREE.Color;
      }>;
    }
  >();
  const _mat4 = new THREE.Matrix4();

  for (const grpData of parsed.elemGroups) {
    if (grpData.placements.length === 0) continue;

    const matched = byExpressId.get(grpData.expressId);
    const elementId = matched?.id || grpData.elementId;
    const ifcClass = matched?.ifcClass || grpData.ifcClass;
    const level = matched?.level || grpData.level;
    const discipline = matched?.discipline || grpData.discipline;

    let elemGroup = elementGroups.get(elementId);
    if (!elemGroup) {
      elemGroup = new THREE.Group();
      elemGroup.name = elementId;
      elemGroup.userData.elementId = elementId;
      elemGroup.userData.expressId = grpData.expressId;
      elemGroup.userData.ifcClass = ifcClass;
      elemGroup.userData.level = level;
      elemGroup.userData.discipline = discipline;
      elemGroup.userData.instanceHandles = [] as IfcInstanceHandle[];
      elementGroups.set(elementId, elemGroup);
      root.add(elemGroup);
    }

    for (const placed of grpData.placements) {
      const bufferGeo = geometryCache.get(placed.geomId);
      if (!bufferGeo) continue;

      const [r, g, b, opacity] = placed.color;
      const isTransparent = opacity < 0.99;
      const matKey = opacity.toFixed(3);

      let mat = materialCache.get(matKey);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: isTransparent ? 0.14 : 0.72,
          metalness: isTransparent ? 0.08 : 0.12,
          transparent: isTransparent,
          opacity,
          depthWrite: !isTransparent,
          side: THREE.DoubleSide,
        });
        materialCache.set(matKey, mat);
      }

      _mat4.fromArray(placed.matrix);
      const instanceMatrix = _mat4.clone();
      const baseColor = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
      const bucketKey = `${placed.geomId}:${matKey}`;
      let bucket = instanceBuckets.get(bucketKey);
      if (!bucket) {
        bucket = { geometry: bufferGeo, material: mat, placements: [] };
        instanceBuckets.set(bucketKey, bucket);
      }
      const instanceIndex = bucket.placements.length;
      bucket.placements.push({ elementId, matrix: instanceMatrix, color: baseColor });

      const instanceBounds = elemGroup.userData.instanceBounds as THREE.Box3 | undefined;
      if (bufferGeo.boundingBox) {
        const placementBounds = bufferGeo.boundingBox
          .clone()
          .applyMatrix4(instanceMatrix);
        if (instanceBounds) {
          instanceBounds.union(placementBounds);
        } else {
          elemGroup.userData.instanceBounds = placementBounds;
        }
      }
      (elemGroup.userData.instanceHandles as IfcInstanceHandle[]).push({
        index: instanceIndex,
        matrix: instanceMatrix,
        color: baseColor,
        bucketKey,
      });
    }
  }

  const instanceMeshByBucketKey = new Map<string, THREE.InstancedMesh>();
  for (const [bucketKey, bucket] of instanceBuckets) {
    const mesh = new THREE.InstancedMesh(
      bucket.geometry,
      bucket.material,
      bucket.placements.length
    );
    mesh.userData.instanceElementIds = bucket.placements.map(
      (placement) => placement.elementId
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bucket.placements.forEach((placement, index) => {
      mesh.setMatrixAt(index, placement.matrix);
      mesh.setColorAt(index, placement.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    root.add(mesh);
    instanceMeshByBucketKey.set(bucketKey, mesh);
  }

  for (const group of elementGroups.values()) {
    const handles = group.userData.instanceHandles as IfcInstanceHandle[];
    for (const handle of handles) {
      handle.mesh = instanceMeshByBucketKey.get(handle.bucketKey);
    }
  }

  return {
    root,
    elementGroups,
    gridAxes: parsed.gridAxes || [],
    boundingBox: parsed.boundingBox,
  };
}
