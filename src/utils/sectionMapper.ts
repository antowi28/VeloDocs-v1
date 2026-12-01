import {
  IfcGridAxisInfo,
  ModelBoundingBox,
  ModelElementInfo,
  SectionMappingConfig,
} from '../types/velodocs';

export interface ElementAabb {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
}

export interface SectionFilterResult {
  matchedElements: ModelElementInfo[];
  matchedIds: string[];
  effectiveBBox: {
    min: [number, number, number];
    max: [number, number, number];
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function getElementWorldAabb(el: ModelElementInfo): ElementAabb | null {
  if (!el.bboxCenter || el.bboxCenter.length < 3) return null;
  const cx = Number(el.bboxCenter[0]);
  const cy = Number(el.bboxCenter[1]);
  const cz = Number(el.bboxCenter[2]);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return null;

  const sx = Math.max(0, Number(el.bboxSize?.[0] ?? 0));
  const sy = Math.max(0, Number(el.bboxSize?.[1] ?? 0));
  const sz = Math.max(0, Number(el.bboxSize?.[2] ?? 0));
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;

  return {
    min: [cx - hx, cy - hy, cz - hz],
    max: [cx + hx, cy + hy, cz + hz],
    center: [cx, cy, cz],
  };
}

export function computeEffectiveModelBBox(
  elements: ModelElementInfo[],
  explicitBBox?: ModelBoundingBox,
  gridAxes?: IfcGridAxisInfo[]
): ModelBoundingBox {
  if (
    explicitBBox &&
    explicitBBox.min.every(Number.isFinite) &&
    explicitBBox.max.every(Number.isFinite) &&
    explicitBBox.max[0] > explicitBBox.min[0] &&
    explicitBBox.max[2] > explicitBBox.min[2]
  ) {
    return explicitBBox;
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let hasAny = false;

  for (const el of elements) {
    const aabb = getElementWorldAabb(el);
    if (!aabb) continue;
    hasAny = true;
    minX = Math.min(minX, aabb.min[0]);
    minY = Math.min(minY, aabb.min[1]);
    minZ = Math.min(minZ, aabb.min[2]);
    maxX = Math.max(maxX, aabb.max[0]);
    maxY = Math.max(maxY, aabb.max[1]);
    maxZ = Math.max(maxZ, aabb.max[2]);
  }

  if (!hasAny && gridAxes && gridAxes.length > 0) {
    for (const axis of gridAxes) {
      for (const [x, y, z] of axis.points) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        hasAny = true;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        maxZ = Math.max(maxZ, z);
      }
    }
  }

  if (!hasAny) {
    return {
      min: [-12, -1, -12],
      max: [12, 15, 12],
      center: [0, 7, 0],
      size: [24, 16, 24],
    };
  }

  const sizeX = Math.max(0.5, maxX - minX);
  const sizeY = Math.max(0.5, maxY - minY);
  const sizeZ = Math.max(0.5, maxZ - minZ);
  return {
    min: [round3(minX), round3(minY), round3(minZ)],
    max: [round3(maxX), round3(maxY), round3(maxZ)],
    center: [round3((minX + maxX) * 0.5), round3((minY + maxY) * 0.5), round3((minZ + maxZ) * 0.5)],
    size: [round3(sizeX), round3(sizeY), round3(sizeZ)],
  };
}

function pointToSegmentDistanceSq2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-10) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const projX = ax + t * vx;
  const projZ = az + t * vz;
  const dx = px - projX;
  const dz = pz - projZ;
  return dx * dx + dz * dz;
}

function pointToRectDistanceSq2D(
  px: number,
  pz: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number
): number {
  const dx = px < minX ? minX - px : px > maxX ? px - maxX : 0;
  const dz = pz < minZ ? minZ - pz : pz > maxZ ? pz - maxZ : 0;
  return dx * dx + dz * dz;
}

/**
 * Liang-Barsky 2D segment vs AABB intersection test in XZ plan coordinates.
 */
function segmentIntersectsAabb2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) <= 1e-12) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, ax - minX) &&
    clip(dx, maxX - ax) &&
    clip(-dz, az - minZ) &&
    clip(dz, maxZ - az)
  );
}

/**
 * Exact minimum Euclidean distance in XZ plane between a 2D line segment AB and an axis-aligned rectangle.
 */
export function distanceSegmentToAabb2D(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number
): number {
  if (segmentIntersectsAabb2D(ax, az, bx, bz, minX, minZ, maxX, maxZ)) {
    return 0;
  }
  const minDistSq = Math.min(
    pointToSegmentDistanceSq2D(minX, minZ, ax, az, bx, bz),
    pointToSegmentDistanceSq2D(maxX, minZ, ax, az, bx, bz),
    pointToSegmentDistanceSq2D(maxX, maxZ, ax, az, bx, bz),
    pointToSegmentDistanceSq2D(minX, maxZ, ax, az, bx, bz),
    pointToRectDistanceSq2D(ax, az, minX, minZ, maxX, maxZ),
    pointToRectDistanceSq2D(bx, bz, minX, minZ, maxX, maxZ)
  );
  return Math.sqrt(minDistSq);
}

export function distancePolylineToAabb2D(
  points: Array<[number, number, number]>,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number
): number {
  if (points.length === 0) return Infinity;
  if (points.length === 1) {
    return Math.sqrt(pointToRectDistanceSq2D(points[0][0], points[0][2], minX, minZ, maxX, maxZ));
  }
  let minDist = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const d = distanceSegmentToAabb2D(
      points[i][0],
      points[i][2],
      points[i + 1][0],
      points[i + 1][2],
      minX,
      minZ,
      maxX,
      maxZ
    );
    if (d === 0) return 0;
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function distancePolylineToPoint2D(
  points: Array<[number, number, number]>,
  px: number,
  pz: number
): number {
  if (points.length === 0) return Infinity;
  if (points.length === 1) {
    return Math.hypot(px - points[0][0], pz - points[0][2]);
  }
  let minDistSq = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const dSq = pointToSegmentDistanceSq2D(
      px,
      pz,
      points[i][0],
      points[i][2],
      points[i + 1][0],
      points[i + 1][2]
    );
    if (dSq < minDistSq) minDistSq = dSq;
  }
  return Math.sqrt(minDistSq);
}

interface AxisBandFrame {
  parallel: boolean;
  ox: number;
  oz: number;
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  minNormal: number;
  maxNormal: number;
  minLong: number;
  maxLong: number;
  fallbackMinX: number;
  fallbackMaxX: number;
  fallbackMinZ: number;
  fallbackMaxZ: number;
}

function getAxisDirection(axis: IfcGridAxisInfo): { dx: number; dz: number } | null {
  if (axis.points.length < 2) return null;
  const first = axis.points[0];
  const last = axis.points[axis.points.length - 1];
  let vx = last[0] - first[0];
  let vz = last[2] - first[2];
  let len = Math.hypot(vx, vz);
  if (len <= 1e-6) {
    for (let i = 1; i < axis.points.length; i++) {
      vx = axis.points[i][0] - axis.points[0][0];
      vz = axis.points[i][2] - axis.points[0][2];
      len = Math.hypot(vx, vz);
      if (len > 1e-6) break;
    }
  }
  if (len <= 1e-6) return null;
  return { dx: vx / len, dz: vz / len };
}

function buildAxisRangeFrame(
  axisStart: IfcGridAxisInfo,
  axisEnd: IfcGridAxisInfo,
  padding: number,
  constrainLongitudinal: boolean
): AxisBandFrame | null {
  const dir1 = getAxisDirection(axisStart);
  const dir2 = getAxisDirection(axisEnd);

  let fallbackMinX = Infinity;
  let fallbackMaxX = -Infinity;
  let fallbackMinZ = Infinity;
  let fallbackMaxZ = -Infinity;
  for (const pt of [...axisStart.points, ...axisEnd.points]) {
    fallbackMinX = Math.min(fallbackMinX, pt[0]);
    fallbackMaxX = Math.max(fallbackMaxX, pt[0]);
    fallbackMinZ = Math.min(fallbackMinZ, pt[2]);
    fallbackMaxZ = Math.max(fallbackMaxZ, pt[2]);
  }
  if (!Number.isFinite(fallbackMinX)) return null;

  if (!dir1 || !dir2) {
    return {
      parallel: false,
      ox: 0,
      oz: 0,
      dx: 1,
      dz: 0,
      nx: 0,
      nz: 1,
      minNormal: 0,
      maxNormal: 0,
      minLong: -Infinity,
      maxLong: Infinity,
      fallbackMinX: fallbackMinX - padding,
      fallbackMaxX: fallbackMaxX + padding,
      fallbackMinZ: fallbackMinZ - padding,
      fallbackMaxZ: fallbackMaxZ + padding,
    };
  }

  const nx1 = -dir1.dz;
  const nz1 = dir1.dx;
  const nx2 = -dir2.dz;
  const nz2 = dir2.dx;
  const dotN = Math.abs(nx1 * nx2 + nz1 * nz2);

  if (dotN < 0.7) {
    return {
      parallel: false,
      ox: 0,
      oz: 0,
      dx: 1,
      dz: 0,
      nx: 0,
      nz: 1,
      minNormal: 0,
      maxNormal: 0,
      minLong: -Infinity,
      maxLong: Infinity,
      fallbackMinX: fallbackMinX - padding,
      fallbackMaxX: fallbackMaxX + padding,
      fallbackMinZ: fallbackMinZ - padding,
      fallbackMaxZ: fallbackMaxZ + padding,
    };
  }

  const ox = axisStart.points[0][0];
  const oz = axisStart.points[0][2];

  let minN = Infinity;
  let maxN = -Infinity;
  let minT = Infinity;
  let maxT = -Infinity;
  for (const pt of [...axisStart.points, ...axisEnd.points]) {
    const rx = pt[0] - ox;
    const rz = pt[2] - oz;
    const nVal = rx * nx1 + rz * nz1;
    const tVal = rx * dir1.dx + rz * dir1.dz;
    minN = Math.min(minN, nVal);
    maxN = Math.max(maxN, nVal);
    minT = Math.min(minT, tVal);
    maxT = Math.max(maxT, tVal);
  }

  const longPad = Math.max(padding, 1.5);
  return {
    parallel: true,
    ox,
    oz,
    dx: dir1.dx,
    dz: dir1.dz,
    nx: nx1,
    nz: nz1,
    minNormal: minN - padding,
    maxNormal: maxN + padding,
    minLong: constrainLongitudinal ? minT - longPad : -Infinity,
    maxLong: constrainLongitudinal ? maxT + longPad : Infinity,
    fallbackMinX: fallbackMinX - padding,
    fallbackMaxX: fallbackMaxX + padding,
    fallbackMinZ: fallbackMinZ - padding,
    fallbackMaxZ: fallbackMaxZ + padding,
  };
}

function testAabbAgainstAxisFrame(
  aabb: ElementAabb,
  frame: AxisBandFrame,
  containment: 'intersects' | 'center'
): boolean {
  if (!frame.parallel) {
    if (containment === 'center') {
      const [cx, , cz] = aabb.center;
      return (
        cx >= frame.fallbackMinX &&
        cx <= frame.fallbackMaxX &&
        cz >= frame.fallbackMinZ &&
        cz <= frame.fallbackMaxZ
      );
    }
    return (
      aabb.max[0] >= frame.fallbackMinX &&
      aabb.min[0] <= frame.fallbackMaxX &&
      aabb.max[2] >= frame.fallbackMinZ &&
      aabb.min[2] <= frame.fallbackMaxZ
    );
  }

  if (containment === 'center') {
    const rx = aabb.center[0] - frame.ox;
    const rz = aabb.center[2] - frame.oz;
    const nVal = rx * frame.nx + rz * frame.nz;
    const tVal = rx * frame.dx + rz * frame.dz;
    return (
      nVal >= frame.minNormal &&
      nVal <= frame.maxNormal &&
      tVal >= frame.minLong &&
      tVal <= frame.maxLong
    );
  }

  // Project all 4 XZ corners of element AABB onto (n, d)
  const corners: Array<[number, number]> = [
    [aabb.min[0], aabb.min[2]],
    [aabb.max[0], aabb.min[2]],
    [aabb.max[0], aabb.max[2]],
    [aabb.min[0], aabb.max[2]],
  ];
  let elMinN = Infinity;
  let elMaxN = -Infinity;
  let elMinT = Infinity;
  let elMaxT = -Infinity;
  for (const [cx, cz] of corners) {
    const rx = cx - frame.ox;
    const rz = cz - frame.oz;
    const nVal = rx * frame.nx + rz * frame.nz;
    const tVal = rx * frame.dx + rz * frame.dz;
    elMinN = Math.min(elMinN, nVal);
    elMaxN = Math.max(elMaxN, nVal);
    elMinT = Math.min(elMinT, tVal);
    elMaxT = Math.max(elMaxT, tVal);
  }

  return (
    elMaxN >= frame.minNormal &&
    elMinN <= frame.maxNormal &&
    elMaxT >= frame.minLong &&
    elMinT <= frame.maxLong
  );
}

/**
 * Computes an axis-aligned 3D bounding box representation from a SectionMappingConfig.
 * Used both for "Salin Batas ke BBox 3D" UI conversion and 2D plan overlay previews.
 */
export function computeBBoxFromGridConfig(
  config: SectionMappingConfig,
  gridAxes: IfcGridAxisInfo[],
  modelBBox: ModelBoundingBox
): { min: [number, number, number]; max: [number, number, number] } {
  const yMin = config.yMin !== undefined && Number.isFinite(config.yMin) ? config.yMin : modelBBox.min[1];
  const yMax = config.yMax !== undefined && Number.isFinite(config.yMax) ? config.yMax : modelBBox.max[1];
  const orderedYMin = Math.min(yMin, yMax);
  const orderedYMax = Math.max(yMin, yMax);

  if (config.mode === 'bbox') {
    const rawMin = config.bboxMin || modelBBox.min;
    const rawMax = config.bboxMax || modelBBox.max;
    return {
      min: [
        round3(Math.min(rawMin[0], rawMax[0])),
        round3(Math.min(rawMin[1], rawMax[1])),
        round3(Math.min(rawMin[2], rawMax[2])),
      ],
      max: [
        round3(Math.max(rawMin[0], rawMax[0])),
        round3(Math.max(rawMin[1], rawMax[1])),
        round3(Math.max(rawMin[2], rawMax[2])),
      ],
    };
  }

  if (config.mode === 'grid_corridor') {
    const axis = gridAxes.find((a) => a.id === config.axisId || a.axisTag === config.axisId);
    const halfWidth = Math.max(0.05, Number(config.corridorHalfWidth ?? 2));
    if (!axis || axis.points.length === 0) {
      return {
        min: [modelBBox.min[0], orderedYMin, modelBBox.min[2]],
        max: [modelBBox.max[0], orderedYMax, modelBBox.max[2]],
      };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, , z] of axis.points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    return {
      min: [round3(minX - halfWidth), round3(orderedYMin), round3(minZ - halfWidth)],
      max: [round3(maxX + halfWidth), round3(orderedYMax), round3(maxZ + halfWidth)],
    };
  }

  // grid_range
  const axisStart = gridAxes.find(
    (a) => a.id === config.rangeAxisStartId || a.axisTag === config.rangeAxisStartId
  );
  const axisEnd = gridAxes.find(
    (a) => a.id === config.rangeAxisEndId || a.axisTag === config.rangeAxisEndId
  );
  const crossStart = gridAxes.find(
    (a) => a.id === config.crossAxisStartId || a.axisTag === config.crossAxisStartId
  );
  const crossEnd = gridAxes.find(
    (a) => a.id === config.crossAxisEndId || a.axisTag === config.crossAxisEndId
  );
  const padding = Math.max(0, Number(config.rangePadding ?? 0.5));

  if (!axisStart || !axisEnd) {
    return {
      min: [modelBBox.min[0], orderedYMin, modelBBox.min[2]],
      max: [modelBBox.max[0], orderedYMax, modelBBox.max[2]],
    };
  }

  const primaryFrame = buildAxisRangeFrame(axisStart, axisEnd, padding, false);
  const crossFrame =
    crossStart && crossEnd ? buildAxisRangeFrame(crossStart, crossEnd, padding, false) : null;

  // Compute XZ polygon/AABB bounds from available points
  let minX = primaryFrame ? primaryFrame.fallbackMinX : modelBBox.min[0];
  let maxX = primaryFrame ? primaryFrame.fallbackMaxX : modelBBox.max[0];
  let minZ = primaryFrame ? primaryFrame.fallbackMinZ : modelBBox.min[2];
  let maxZ = primaryFrame ? primaryFrame.fallbackMaxZ : modelBBox.max[2];

  if (crossFrame) {
    minX = Math.max(minX, crossFrame.fallbackMinX);
    maxX = Math.min(maxX, crossFrame.fallbackMaxX);
    minZ = Math.max(minZ, crossFrame.fallbackMinZ);
    maxZ = Math.min(maxZ, crossFrame.fallbackMaxZ);
    if (minX > maxX) {
      minX = Math.min(primaryFrame?.fallbackMinX ?? modelBBox.min[0], crossFrame.fallbackMinX);
      maxX = Math.max(primaryFrame?.fallbackMaxX ?? modelBBox.max[0], crossFrame.fallbackMaxX);
    }
    if (minZ > maxZ) {
      minZ = Math.min(primaryFrame?.fallbackMinZ ?? modelBBox.min[2], crossFrame.fallbackMinZ);
      maxZ = Math.max(primaryFrame?.fallbackMaxZ ?? modelBBox.max[2], crossFrame.fallbackMaxZ);
    }
  }

  return {
    min: [round3(minX), round3(orderedYMin), round3(minZ)],
    max: [round3(maxX), round3(orderedYMax), round3(maxZ)],
  };
}

function classMatchesFilter(elClass: string, filterRaw?: string): boolean {
  if (!filterRaw || !filterRaw.trim() || filterRaw.trim().toUpperCase() === 'ALL') return true;
  const targets = filterRaw
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (targets.length === 0) return true;
  const elUpper = elClass.trim().toUpperCase();
  return targets.some((t) => {
    if (t === '*' || t === 'ALL') return true;
    if (elUpper === t) return true;
    if (t === 'IFCWALL' && elUpper === 'IFCWALLSTANDARDCASE') return true;
    if (t === 'IFCSTAIR' && elUpper === 'IFCSTAIRFLIGHT') return true;
    if (t === 'IFCRAMP' && elUpper === 'IFCRAMPFLIGHT') return true;
    return false;
  });
}

export function formatSectionSummaryLabel(
  config: SectionMappingConfig,
  gridAxes: IfcGridAxisInfo[] = []
): string {
  const findTag = (id?: string): string => {
    if (!id) return '?';
    const found = gridAxes.find((a) => a.id === id || a.axisTag === id);
    return found ? found.axisTag : id;
  };

  const parts: string[] = [];
  if (config.mode === 'grid_corridor') {
    const tag = findTag(config.axisId);
    const hw = config.corridorHalfWidth ?? 2;
    parts.push(`Koridor Grid ${tag} (±${round3(hw)}m)`);
  } else if (config.mode === 'grid_range') {
    const a1 = findTag(config.rangeAxisStartId);
    const a2 = findTag(config.rangeAxisEndId);
    const pad = config.rangePadding ?? 0.5;
    let label = `Grid ${a1}–${a2}`;
    if (config.crossAxisStartId && config.crossAxisEndId) {
      const c1 = findTag(config.crossAxisStartId);
      const c2 = findTag(config.crossAxisEndId);
      label += ` × ${c1}–${c2}`;
    }
    if (pad > 0) label += ` (+${round3(pad)}m)`;
    parts.push(label);
  } else {
    const min = config.bboxMin || [0, 0, 0];
    const max = config.bboxMax || [0, 0, 0];
    parts.push(
      `BBox X[${round3(min[0])}..${round3(max[0])}] Y[${round3(min[1])}..${round3(max[1])}] Z[${round3(min[2])}..${round3(max[2])}]`
    );
  }

  if (config.mode !== 'bbox' && (config.yMin !== undefined || config.yMax !== undefined)) {
    const y0 = config.yMin !== undefined ? round3(config.yMin) : '-∞';
    const y1 = config.yMax !== undefined ? round3(config.yMax) : '+∞';
    parts.push(`Elev [${y0}..${y1}m]`);
  }

  if (config.disciplineFilter && config.disciplineFilter !== 'ALL') {
    parts.push(config.disciplineFilter);
  }
  if (config.ifcClassFilter && config.ifcClassFilter.trim()) {
    parts.push(config.ifcClassFilter.trim());
  }

  return parts.join(' · ');
}

export function filterElementsBySectionConfig(
  elements: ModelElementInfo[],
  config: SectionMappingConfig,
  gridAxes: IfcGridAxisInfo[],
  explicitModelBBox?: ModelBoundingBox
): SectionFilterResult {
  const modelBBox = computeEffectiveModelBBox(elements, explicitModelBBox, gridAxes);
  const containment: 'intersects' | 'center' = config.containment || 'intersects';
  const effectiveBBox = computeBBoxFromGridConfig(config, gridAxes, modelBBox);

  let corridorAxis: IfcGridAxisInfo | undefined;
  let corridorHalfWidth = 2;
  let primaryRangeFrame: AxisBandFrame | null = null;
  let crossRangeFrame: AxisBandFrame | null = null;
  let isSpatialValid = true;

  if (config.mode === 'grid_corridor') {
    corridorAxis = gridAxes.find(
      (a) => a.id === config.axisId || a.axisTag === config.axisId
    );
    corridorHalfWidth = Math.max(0.05, Number(config.corridorHalfWidth ?? 2));
    if (!corridorAxis || corridorAxis.points.length === 0) {
      isSpatialValid = false;
    }
  } else if (config.mode === 'grid_range') {
    const axisStart = gridAxes.find(
      (a) => a.id === config.rangeAxisStartId || a.axisTag === config.rangeAxisStartId
    );
    const axisEnd = gridAxes.find(
      (a) => a.id === config.rangeAxisEndId || a.axisTag === config.rangeAxisEndId
    );
    const crossStart = gridAxes.find(
      (a) => a.id === config.crossAxisStartId || a.axisTag === config.crossAxisStartId
    );
    const crossEnd = gridAxes.find(
      (a) => a.id === config.crossAxisEndId || a.axisTag === config.crossAxisEndId
    );
    const padding = Math.max(0, Number(config.rangePadding ?? 0.5));
    if (!axisStart || !axisEnd) {
      isSpatialValid = false;
    } else {
      const hasCross = Boolean(crossStart && crossEnd);
      primaryRangeFrame = buildAxisRangeFrame(axisStart, axisEnd, padding, !hasCross);
      if (crossStart && crossEnd) {
        crossRangeFrame = buildAxisRangeFrame(crossStart, crossEnd, padding, true);
      }
      if (!primaryRangeFrame) isSpatialValid = false;
    }
  }

  if (!isSpatialValid) {
    return { matchedElements: [], matchedIds: [], effectiveBBox };
  }

  const bboxMin = effectiveBBox.min;
  const bboxMax = effectiveBBox.max;
  const hasYFilter = config.yMin !== undefined || config.yMax !== undefined;
  const yLow =
    config.mode === 'bbox'
      ? bboxMin[1]
      : config.yMin !== undefined && Number.isFinite(config.yMin)
        ? config.yMin
        : -Infinity;
  const yHigh =
    config.mode === 'bbox'
      ? bboxMax[1]
      : config.yMax !== undefined && Number.isFinite(config.yMax)
        ? config.yMax
        : Infinity;
  const orderedYLow = Math.min(yLow, yHigh);
  const orderedYHigh = Math.max(yLow, yHigh);

  const matchedElements: ModelElementInfo[] = [];
  const matchedIds: string[] = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (
      config.disciplineFilter &&
      config.disciplineFilter !== 'ALL' &&
      el.discipline !== config.disciplineFilter
    ) {
      continue;
    }
    if (!classMatchesFilter(el.ifcClass, config.ifcClassFilter)) {
      continue;
    }

    const aabb = getElementWorldAabb(el);
    if (!aabb) continue;

    // Elevation Y check
    if (config.mode === 'bbox' || hasYFilter) {
      const passY =
        containment === 'center'
          ? aabb.center[1] >= orderedYLow && aabb.center[1] <= orderedYHigh
          : aabb.max[1] >= orderedYLow && aabb.min[1] <= orderedYHigh;
      if (!passY) continue;
    }

    let passPlan = false;
    if (config.mode === 'bbox') {
      passPlan =
        containment === 'center'
          ? aabb.center[0] >= bboxMin[0] &&
            aabb.center[0] <= bboxMax[0] &&
            aabb.center[2] >= bboxMin[2] &&
            aabb.center[2] <= bboxMax[2]
          : aabb.max[0] >= bboxMin[0] &&
            aabb.min[0] <= bboxMax[0] &&
            aabb.max[2] >= bboxMin[2] &&
            aabb.min[2] <= bboxMax[2];
    } else if (config.mode === 'grid_corridor' && corridorAxis) {
      const dist =
        containment === 'center'
          ? distancePolylineToPoint2D(corridorAxis.points, aabb.center[0], aabb.center[2])
          : distancePolylineToAabb2D(
              corridorAxis.points,
              aabb.min[0],
              aabb.min[2],
              aabb.max[0],
              aabb.max[2]
            );
      passPlan = dist <= corridorHalfWidth + 1e-6;
    } else if (config.mode === 'grid_range' && primaryRangeFrame) {
      const passPrimary = testAabbAgainstAxisFrame(aabb, primaryRangeFrame, containment);
      const passCross = crossRangeFrame
        ? testAabbAgainstAxisFrame(aabb, crossRangeFrame, containment)
        : true;
      passPlan = passPrimary && passCross;
    }

    if (passPlan) {
      matchedElements.push(el);
      matchedIds.push(el.id);
    }
  }

  return {
    matchedElements,
    matchedIds,
    effectiveBBox,
  };
}
