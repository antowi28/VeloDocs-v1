import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { gunzipSync, gzipSync } from 'three/addons/libs/fflate.module.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { DisciplineCode, LoadedFileEntry, ModelElementInfo } from '../types/velodocs';
import { buildProceduralBimScene } from './bimSceneBuilder';
import { buildIfcThreeScene } from './ifcLoader';

async function createConfiguredGltfLoader(): Promise<GLTFLoader> {
  const loader = new GLTFLoader();
  try {
    await MeshoptDecoder.ready;
    loader.setMeshoptDecoder(MeshoptDecoder);
  } catch {
    // Continue cleanly if MeshoptDecoder WASM is unavailable in current runtime
  }
  return loader;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(''));
}

export function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeGlbForMonolithPayload(glbBytes: Uint8Array): {
  base64: string;
  encoding: 'gzip' | 'raw';
} {
  try {
    const compressed = gzipSync(glbBytes, { level: 6 });
    if (compressed.byteLength > 0 && compressed.byteLength < glbBytes.byteLength) {
      return {
        base64: uint8ToBase64(compressed),
        encoding: 'gzip',
      };
    }
  } catch {
    // Fallback to raw GLB base64 if compression throws
  }
  return {
    base64: uint8ToBase64(glbBytes),
    encoding: 'raw',
  };
}

export function decodeGlbFromMonolithPayload(
  base64: string,
  encoding?: 'gzip' | 'raw'
): Uint8Array {
  const raw = base64ToUint8(base64);
  if (encoding === 'gzip') {
    return gunzipSync(raw);
  }
  return raw;
}

function disposeGroup(root: THREE.Object3D) {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      m.geometry?.dispose();
      if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
      else m.material?.dispose();
    }
  });
}

function estimateGeometryByteSize(geo: THREE.BufferGeometry): number {
  let total = geo.index ? geo.index.array.byteLength : 0;
  for (const name of Object.keys(geo.attributes)) {
    total += geo.attributes[name].array.byteLength;
  }
  return total;
}

function compactIndexAttribute(geo: THREE.BufferGeometry): void {
  const index = geo.getIndex();
  const pos = geo.getAttribute('position');
  if (!index || !pos) return;
  if (pos.count <= 65535 && !(index.array instanceof Uint16Array)) {
    const u16 = new Uint16Array(index.count);
    for (let i = 0; i < index.count; i++) {
      u16[i] = index.getX(i);
    }
    geo.setIndex(new THREE.BufferAttribute(u16, 1));
  }
}

function materialUsesTextures(mat: THREE.Material | THREE.Material[]): boolean {
  const list = Array.isArray(mat) ? mat : [mat];
  return list.some((m) => {
    const std = m as THREE.MeshStandardMaterial;
    return Boolean(
      std.map ||
        std.normalMap ||
        std.roughnessMap ||
        std.metalnessMap ||
        std.aoMap ||
        std.emissiveMap ||
        std.alphaMap ||
        std.bumpMap
    );
  });
}

function materialUsesVertexColors(mat: THREE.Material | THREE.Material[]): boolean {
  const list = Array.isArray(mat) ? mat : [mat];
  return list.some((m) => Boolean((m as THREE.Material & { vertexColors?: boolean }).vertexColors));
}

async function simplifyDenseGeometry(geo: THREE.BufferGeometry): Promise<THREE.BufferGeometry> {
  const index = geo.getIndex();
  const posAttr = geo.getAttribute('position');
  if (!index || !posAttr || posAttr.count === 0) return geo;

  const triCount = Math.floor(index.count / 3);
  // Keep crisp low-poly architectural/structural prisms exact; simplify curved/dense meshes (> 120 tris)
  if (triCount <= 120 || !MeshoptSimplifier.supported) {
    return geo;
  }

  try {
    await MeshoptSimplifier.ready;

    const positions = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      positions[i * 3] = posAttr.getX(i);
      positions[i * 3 + 1] = posAttr.getY(i);
      positions[i * 3 + 2] = posAttr.getZ(i);
    }

    const srcIndices =
      index.array instanceof Uint32Array ? index.array : new Uint32Array(index.array);
    const targetTriCount = Math.max(16, Math.floor(triCount * 0.45));
    const targetIndexCount = Math.min(index.count, targetTriCount * 3);
    if (targetIndexCount >= index.count * 0.9) return geo;

    const normalAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    const attrStride = (normalAttr ? 3 : 0) + (uvAttr ? 2 : 0);

    let simplifiedIndices: Uint32Array;
    if (attrStride > 0) {
      const vertexAttrs = new Float32Array(posAttr.count * attrStride);
      const weights: number[] = [];
      if (normalAttr) weights.push(0.3, 0.3, 0.3);
      if (uvAttr) weights.push(0.5, 0.5);

      let offset = 0;
      for (let i = 0; i < posAttr.count; i++) {
        if (normalAttr) {
          vertexAttrs[offset++] = normalAttr.getX(i);
          vertexAttrs[offset++] = normalAttr.getY(i);
          vertexAttrs[offset++] = normalAttr.getZ(i);
        }
        if (uvAttr) {
          vertexAttrs[offset++] = uvAttr.getX(i);
          vertexAttrs[offset++] = uvAttr.getY(i);
        }
      }

      simplifiedIndices = MeshoptSimplifier.simplifyWithAttributes(
        srcIndices,
        positions,
        3,
        vertexAttrs,
        attrStride,
        weights,
        null,
        targetIndexCount,
        0.02
      )[0];
    } else {
      simplifiedIndices = MeshoptSimplifier.simplify(
        srcIndices,
        positions,
        3,
        targetIndexCount,
        0.02
      )[0];
    }

    if (
      simplifiedIndices.length < 12 ||
      simplifiedIndices.length >= index.count * 0.9 ||
      simplifiedIndices.length % 3 !== 0
    ) {
      return geo;
    }

    const compactSrc = new Uint32Array(simplifiedIndices);
    const [remap, unique] = MeshoptSimplifier.compactMesh(compactSrc);
    if (unique <= 0 || unique >= posAttr.count) {
      return geo;
    }

    const nextGeo = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) {
      const attr = geo.getAttribute(name);
      if (!attr || (attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) continue;
      const itemSize = attr.itemSize;
      const ArrayCtor = attr.array.constructor as new (len: number) => Float32Array;
      const nextAttr = new THREE.BufferAttribute(
        new ArrayCtor(unique * itemSize),
        itemSize,
        attr.normalized
      );
      for (let i = 0; i < remap.length; i++) {
        const target = remap[i];
        if (target === 0xffffffff) continue;
        for (let k = 0; k < itemSize; k++) {
          nextAttr.setComponent(target, k, attr.getComponent(i, k));
        }
      }
      nextGeo.setAttribute(name, nextAttr);
    }

    if (unique <= 65535) {
      const u16 = new Uint16Array(compactSrc.length);
      for (let i = 0; i < compactSrc.length; i++) u16[i] = compactSrc[i];
      nextGeo.setIndex(new THREE.BufferAttribute(u16, 1));
    } else {
      nextGeo.setIndex(new THREE.BufferAttribute(compactSrc, 1));
    }

    return nextGeo;
  } catch {
    return geo;
  }
}

async function optimizeSingleGeometry(
  geo: THREE.BufferGeometry,
  keepUv: boolean,
  keepColor: boolean,
  hasMultiMaterial: boolean
): Promise<THREE.BufferGeometry> {
  if ((hasMultiMaterial && geo.groups.length > 0) || !geo.getAttribute('position')) {
    return geo;
  }

  let working = geo.clone();
  if (!hasMultiMaterial && working.groups.length > 0) {
    working.clearGroups();
  }
  if (!keepUv) {
    working.deleteAttribute('uv');
    working.deleteAttribute('uv1');
    working.deleteAttribute('tangent');
  }
  if (!keepColor) {
    working.deleteAttribute('color');
  }
  if (!working.getAttribute('normal')) {
    working.computeVertexNormals();
  }

  // Remove any InterleavedBufferAttribute before welding/merging
  for (const attrName of Object.keys(working.attributes)) {
    const attr = working.getAttribute(attrName);
    if ((attr as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) {
      const itemSize = attr.itemSize;
      const flat = new Float32Array(attr.count * itemSize);
      for (let i = 0; i < attr.count; i++) {
        for (let k = 0; k < itemSize; k++) {
          flat[i * itemSize + k] = attr.getComponent(i, k);
        }
      }
      working.setAttribute(attrName, new THREE.BufferAttribute(flat, itemSize, attr.normalized));
    }
  }

  try {
    const welded = mergeVertices(working, 1e-4);
    if (welded && welded !== working) {
      working.dispose();
      working = welded;
    }
  } catch {
    // Keep non-welded clone if mergeVertices rejects unusual attribute layout
  }

  compactIndexAttribute(working);

  const simplified = await simplifyDenseGeometry(working);
  if (simplified !== working) {
    working.dispose();
    working = simplified;
    compactIndexAttribute(working);
  }

  if (estimateGeometryByteSize(working) < estimateGeometryByteSize(geo)) {
    return working;
  }

  working.dispose();
  return geo;
}

function normalizeForMerge(
  geo: THREE.BufferGeometry,
  includeUv: boolean,
  includeColor: boolean
): THREE.BufferGeometry {
  const cloned = geo.clone();
  if (cloned.groups.length > 0) {
    cloned.clearGroups();
  }
  if (!includeUv) {
    cloned.deleteAttribute('uv');
    cloned.deleteAttribute('uv1');
    cloned.deleteAttribute('tangent');
  }
  if (!includeColor) {
    cloned.deleteAttribute('color');
  }
  if (!cloned.getAttribute('normal')) {
    cloned.computeVertexNormals();
  }
  if (!cloned.getIndex()) {
    const pos = cloned.getAttribute('position');
    const idx = new Uint32Array(pos.count);
    for (let i = 0; i < pos.count; i++) idx[i] = i;
    cloned.setIndex(new THREE.BufferAttribute(idx, 1));
  } else if (!(cloned.getIndex()!.array instanceof Uint32Array)) {
    const oldIdx = cloned.getIndex()!;
    const u32 = new Uint32Array(oldIdx.count);
    for (let i = 0; i < oldIdx.count; i++) u32[i] = oldIdx.getX(i);
    cloned.setIndex(new THREE.BufferAttribute(u32, 1));
  }
  return cloned;
}

/**
 * Reduces GLB footprint before export while preserving all `userData` (`elementId`, `level`, `discipline`)
 * and keeping instanced geometry deduplication across repeated elements intact:
 * 1. Strips unused attributes (`uv`/`color`) on untextured BIM materials
 * 2. Welds duplicate vertices (`mergeVertices`) while preserving sharp CAD normals
 * 3. Simplifies dense/curved meshes (> 120 triangles) via offline WASM `MeshoptSimplifier`
 * 4. Downcasts 32-bit index buffers to `Uint16Array` whenever `vertexCount <= 65535`
 * 5. Merges unshared multi-part sub-meshes within the same element & material
 */
export async function reduceBimRootForGlb(root: THREE.Group): Promise<void> {
  root.updateMatrixWorld(true);

  const usageCount = new Map<THREE.BufferGeometry, number>();
  const needsUv = new Map<THREE.BufferGeometry, boolean>();
  const needsColor = new Map<THREE.BufferGeometry, boolean>();
  const hasMultiMaterialMap = new Map<THREE.BufferGeometry, boolean>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    usageCount.set(mesh.geometry, (usageCount.get(mesh.geometry) || 0) + 1);
    if (Array.isArray(mesh.material)) {
      hasMultiMaterialMap.set(mesh.geometry, true);
    }
    if (materialUsesTextures(mesh.material)) {
      needsUv.set(mesh.geometry, true);
    }
    if (materialUsesVertexColors(mesh.material)) {
      needsColor.set(mesh.geometry, true);
    }
  });

  // 1. Optimize each unique BufferGeometry once (preserves instancing across repeated elements)
  const optimizedCache = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  for (const geo of usageCount.keys()) {
    const opt = await optimizeSingleGeometry(
      geo,
      Boolean(needsUv.get(geo)),
      Boolean(needsColor.get(geo)),
      Boolean(hasMultiMaterialMap.get(geo))
    );
    optimizedCache.set(geo, opt);
  }

  const replacedOriginals = new Set<THREE.BufferGeometry>();
  const optUsageCount = new Map<THREE.BufferGeometry, number>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const orig = mesh.geometry;
    const opt = optimizedCache.get(orig) || orig;
    if (opt !== orig) {
      mesh.geometry = opt;
      replacedOriginals.add(orig);
    }
    optUsageCount.set(mesh.geometry, (optUsageCount.get(mesh.geometry) || 0) + 1);
  });

  replacedOriginals.forEach((g) => g.dispose());

  // 2. Merge unshared sub-meshes inside the same element container that share the same material
  const invParentMatrix = new THREE.Matrix4();
  const relMatrix = new THREE.Matrix4();

  for (const child of [...root.children]) {
    const elementId =
      typeof child.userData?.elementId === 'string' && child.userData.elementId.length > 0
        ? String(child.userData.elementId)
        : null;
    if (!elementId || (child as THREE.Mesh).isMesh) continue;

    // Collect direct/descendant unshared meshes belonging to this element
    const candidateBuckets = new Map<string, { material: THREE.Material; meshes: THREE.Mesh[] }>();
    child.traverse((desc) => {
      const m = desc as THREE.Mesh;
      if (!m.isMesh || !m.geometry || Array.isArray(m.material)) return;
      if ((optUsageCount.get(m.geometry) || 0) !== 1) return;
      const descId = m.userData?.elementId;
      if (typeof descId === 'string' && descId.length > 0 && descId !== elementId) return;

      const matKey = m.material.uuid;
      const bucket = candidateBuckets.get(matKey) || { material: m.material, meshes: [] };
      bucket.meshes.push(m);
      candidateBuckets.set(matKey, bucket);
    });

    child.updateMatrixWorld(true);
    invParentMatrix.copy(child.matrixWorld).invert();

    for (const bucket of candidateBuckets.values()) {
      if (bucket.meshes.length < 2) continue;

      const allHaveUv = bucket.meshes.every((m) => Boolean(m.geometry.getAttribute('uv')));
      const allHaveColor = bucket.meshes.every((m) => Boolean(m.geometry.getAttribute('color')));
      const bakedGeos: THREE.BufferGeometry[] = [];

      for (const m of bucket.meshes) {
        const baked = normalizeForMerge(m.geometry, allHaveUv, allHaveColor);
        relMatrix.multiplyMatrices(invParentMatrix, m.matrixWorld);
        baked.applyMatrix4(relMatrix);
        bakedGeos.push(baked);
      }

      const merged = mergeGeometries(bakedGeos, false);
      bakedGeos.forEach((g) => g.dispose());

      if (!merged) continue;
      compactIndexAttribute(merged);

      // Remove old meshes from their parents and attach single merged mesh to element group
      for (const m of bucket.meshes) {
        m.parent?.remove(m);
        m.geometry.dispose();
      }

      const mergedMesh = new THREE.Mesh(merged, bucket.material);
      mergedMesh.userData.elementId = elementId;
      if (child.userData.level) mergedMesh.userData.level = child.userData.level;
      if (child.userData.discipline) mergedMesh.userData.discipline = child.userData.discipline;
      child.add(mergedMesh);
    }
  }

  // 3. Apply KHR_mesh_quantization (Int16 normalized POSITION + Int8 normalized NORMAL)
  quantizeBimRootAttributes(root);
}

/**
 * Quantizes vertex POSITION (Float32 -> normalized Int16, -50% bytes) and NORMAL
 * (Float32 -> normalized Int8, -75% bytes) so GLTFExporter automatically writes
 * standard KHR_mesh_quantization accessors while preserving exact world-space geometry.
 */
function quantizeBimRootAttributes(root: THREE.Group): void {
  const meshesByGeo = new Map<THREE.BufferGeometry, THREE.Mesh[]>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const list = meshesByGeo.get(mesh.geometry) || [];
    list.push(mesh);
    meshesByGeo.set(mesh.geometry, list);
  });

  const qCenter = new THREE.Vector3();
  const qScale = new THREE.Vector3();
  const qIdentity = new THREE.Quaternion();
  const qMatrix = new THREE.Matrix4();

  for (const [geo, meshes] of meshesByGeo.entries()) {
    if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) continue;

    // 1. Quantize NORMAL -> normalized Int16Array (6 bytes/vertex vs 12 bytes; meets glTF 0.0005 unit-length tolerance)
    const normAttr = geo.getAttribute('normal');
    if (
      normAttr &&
      normAttr.itemSize === 3 &&
      normAttr.array instanceof Float32Array &&
      !normAttr.normalized &&
      normAttr.count > 0
    ) {
      const int16Norm = new Int16Array(normAttr.count * 3);
      for (let i = 0; i < normAttr.count; i++) {
        let nx = normAttr.getX(i);
        let ny = normAttr.getY(i);
        let nz = normAttr.getZ(i);
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-6) {
          nx /= len;
          ny /= len;
          nz /= len;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }
        int16Norm[i * 3] = Math.max(-32767, Math.min(32767, Math.round(nx * 32767)));
        int16Norm[i * 3 + 1] = Math.max(-32767, Math.min(32767, Math.round(ny * 32767)));
        int16Norm[i * 3 + 2] = Math.max(-32767, Math.min(32767, Math.round(nz * 32767)));
      }
      geo.setAttribute('normal', new THREE.BufferAttribute(int16Norm, 3, true));
    }

    // 2. Quantize POSITION -> normalized Int16Array (6 bytes/vertex vs 12 bytes)
    // Skip if any referencing mesh has child objects whose transforms would be shifted.
    if (meshes.some((m) => m.children.length > 0)) continue;

    const posAttr = geo.getAttribute('position');
    if (
      !posAttr ||
      posAttr.itemSize !== 3 ||
      !(posAttr.array instanceof Float32Array) ||
      posAttr.normalized ||
      posAttr.count === 0
    ) {
      continue;
    }

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let valid = true;

    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        valid = false;
        break;
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    if (!valid) continue;

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const hx = Math.max((maxX - minX) * 0.5, 1e-5);
    const hy = Math.max((maxY - minY) * 0.5, 1e-5);
    const hz = Math.max((maxZ - minZ) * 0.5, 1e-5);

    const int16 = new Int16Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      int16[i * 3] = Math.max(-32767, Math.min(32767, Math.round(((x - cx) / hx) * 32767)));
      int16[i * 3 + 1] = Math.max(-32767, Math.min(32767, Math.round(((y - cy) / hy) * 32767)));
      int16[i * 3 + 2] = Math.max(-32767, Math.min(32767, Math.round(((z - cz) / hz) * 32767)));
    }

    geo.setAttribute('position', new THREE.BufferAttribute(int16, 3, true));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    qCenter.set(cx, cy, cz);
    qScale.set(hx, hy, hz);
    qMatrix.compose(qCenter, qIdentity, qScale);

    for (const m of meshes) {
      m.updateMatrix();
      m.matrix.multiply(qMatrix);
      m.matrix.decompose(m.position, m.quaternion, m.scale);
      m.updateMatrixWorld(true);
    }
  }
}

function inferDisciplineFromLabel(label: string): DisciplineCode {
  const u = label.toUpperCase();
  if (/(COL|BEAM|SLAB|FDN|FOOTING|PILE|TRUSS|STR|\bST[-_])/.test(u)) return 'ST';
  if (/(DUCT|HVAC|CHILLER|AHU|MECH|\bME[-_])/.test(u)) return 'ME';
  if (/(ELEC|PANEL|MDP|TRAY|LIGHT|\bEL[-_])/.test(u)) return 'EL';
  if (/(PIPE|PLUMB|PUMP|\bPL[-_])/.test(u)) return 'PL';
  return 'AR';
}

function inferLevelFromLabel(label: string): string {
  const u = label.toUpperCase();
  if (/(B2|BASEMENT\s*2)/.test(u)) return 'B2';
  if (/(B1|BASEMENT)/.test(u)) return 'B1';
  if (/(L00|GROUND|\bGF\b|FOUNDATION|PONDASI)/.test(u)) return 'L00';
  if (/(ROOF|ATAP|\bRF\b)/.test(u)) return 'RF';
  const m = u.match(/(?:L|LEVEL|LT|FL)\s*0?(\d{1,2})\b/);
  if (m) {
    const n = parseInt(m[1], 10);
    return n === 0 ? 'L00' : `L${String(n).padStart(2, '0')}`;
  }
  return 'L01';
}

/**
 * Extracts ModelElementInfo entries directly from an uploaded .glb or .gltf binary.
 */
export async function extractElementsFromGlbBytes(
  bytes: Uint8Array,
  _fileName: string
): Promise<ModelElementInfo[]> {
  const loader = await createConfiguredGltfLoader();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(copy.buffer, '', resolve, reject);
  });

  const elements: ModelElementInfo[] = [];
  const seenIds = new Set<string>();

  gltf.scene.traverse((obj) => {
    const ud = obj.userData || {};
    const hasTag = typeof ud.elementId === 'string' && ud.elementId.length > 0;
    const isMesh = (obj as THREE.Mesh).isMesh;

    if (!hasTag && !isMesh) return;

    const rawId = hasTag ? String(ud.elementId) : obj.name || `GLB-${elements.length + 1}`;
    if (seenIds.has(rawId)) return;
    seenIds.add(rawId);

    const label = `${rawId} ${obj.name || ''}`;
    const discipline =
      (ud.discipline as DisciplineCode) || inferDisciplineFromLabel(label);
    const level = (ud.level as string) || inferLevelFromLabel(label);

    elements.push({
      id: rawId,
      name: obj.name || rawId,
      ifcClass: 'IFCPRODUCT',
      discipline,
      level,
      zone: 'Z01',
      material: 'GLB 3D Mesh',
    });
  });

  disposeGroup(gltf.scene);
  return elements;
}

/**
 * Ensures we always produce a reduced binary .glb Uint8Array to embed inside
 * the monolithic VeloDocs+ Annotator HTML deliverable.
 */
export async function buildEmbeddedGlbBytes(
  elements: ModelElementInfo[],
  modelFile: LoadedFileEntry | null
): Promise<{ glbBytes: Uint8Array; glbFileName: string }> {
  const exporter = new GLTFExporter();

  // 1. If user provided a .glb binary, attempt geometry reduction and keep the smaller binary
  if (modelFile && modelFile.name.toLowerCase().endsWith('.glb')) {
    try {
      const loader = await createConfiguredGltfLoader();
      const copy = new Uint8Array(modelFile.bytes.byteLength);
      copy.set(modelFile.bytes);
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        loader.parse(copy.buffer, '', resolve, reject);
      });
      await reduceBimRootForGlb(gltf.scene);
      const buffer = await exporter.parseAsync(gltf.scene, { binary: true });
      disposeGroup(gltf.scene);
      const reducedBytes = new Uint8Array(buffer as ArrayBuffer);
      return {
        glbBytes: reducedBytes.byteLength < modelFile.bytes.byteLength ? reducedBytes : modelFile.bytes,
        glbFileName: modelFile.name,
      };
    } catch {
      return {
        glbBytes: modelFile.bytes,
        glbFileName: modelFile.name,
      };
    }
  }

  // 2. If user provided a .gltf JSON, parse, reduce, and pack as binary .glb
  if (modelFile && modelFile.name.toLowerCase().endsWith('.gltf')) {
    const loader = await createConfiguredGltfLoader();
    const copy = new Uint8Array(modelFile.bytes.byteLength);
    copy.set(modelFile.bytes);
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(copy.buffer, '', resolve, reject);
    });
    await reduceBimRootForGlb(gltf.scene);
    const buffer = await exporter.parseAsync(gltf.scene, { binary: true });
    disposeGroup(gltf.scene);
    return {
      glbBytes: new Uint8Array(buffer as ArrayBuffer),
      glbFileName: modelFile.name.replace(/\.gltf$/i, '.glb'),
    };
  }

  // 3. If user provided an .ifc file, tessellate 3D IFC geometry via web-ifc, reduce, and pack as .glb
  if (modelFile && modelFile.name.toLowerCase().endsWith('.ifc')) {
    const { root } = await buildIfcThreeScene(modelFile.bytes, elements);
    if (root.children.length > 0) {
      await reduceBimRootForGlb(root);
      const buffer = await exporter.parseAsync(root, { binary: true });
      disposeGroup(root);
      return {
        glbBytes: new Uint8Array(buffer as ArrayBuffer),
        glbFileName: modelFile.name.replace(/\.ifc$/i, '.glb'),
      };
    }
    disposeGroup(root);
  }

  // 4. Otherwise serialize the procedural BIM 3D assembly (with elementId/level/discipline in extras) as reduced binary .glb
  const root = new THREE.Group();
  root.name = 'VeloDocs_BIM_Model';

  buildProceduralBimScene(elements, (id, level, discipline, grp) => {
    grp.name = id;
    grp.userData.elementId = id;
    grp.userData.level = level;
    grp.userData.discipline = discipline;
    grp.traverse((child) => {
      child.userData.elementId = id;
      child.userData.level = level;
      child.userData.discipline = discipline;
    });
    root.add(grp);
  });

  await reduceBimRootForGlb(root);
  const buffer = await exporter.parseAsync(root, { binary: true });
  disposeGroup(root);

  const baseName = modelFile
    ? modelFile.name.replace(/\.(ifc|gltf|glb)$/i, '')
    : 'VeloDocs_BIM_Model';

  return {
    glbBytes: new Uint8Array(buffer as ArrayBuffer),
    glbFileName: `${baseName}.glb`,
  };
}
