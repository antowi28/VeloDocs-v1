import {
  GEOM_TRIANGLES,
  IFCAXIS2PLACEMENT2D,
  IFCAXIS2PLACEMENT3D,
  IFCBUILDING,
  IFCBUILDINGSTOREY,
  IFCCARTESIANPOINT,
  IFCCARTESIANPOINTLIST2D,
  IFCCARTESIANPOINTLIST3D,
  IFCCIRCLE,
  IFCCONVERSIONBASEDUNIT,
  IFCDIRECTION,
  IFCELEMENTQUANTITY,
  IFCGRID,
  IFCGRIDAXIS,
  IFCINDEXEDPOLYCURVE,
  IFCLINE,
  IFCLOCALPLACEMENT,
  IFCMEASUREWITHUNIT,
  IFCPOLYLINE,
  IFCPROPERTYSET,
  IFCRELAGGREGATES,
  IFCRELASSIGNSTOGROUP,
  IFCRELASSOCIATESMATERIAL,
  IFCRELCONTAINEDINSPATIALSTRUCTURE,
  IFCRELDEFINESBYPROPERTIES,
  IFCRELDEFINESBYTYPE,
  IFCSIUNIT,
  IFCTRIMMEDCURVE,
  IFCUNITASSIGNMENT,
  IFCVECTOR,
  IFCZONE,
  IfcAPI,
  LogLevel,
} from 'web-ifc';
import {
  DisciplineCode,
  IfcGridAxisInfo,
  ModelBoundingBox,
  ModelElementInfo,
} from '../types/velodocs';

export interface IfcStoreyInfo {
  name: string;
  elevation?: number;
}

export interface SerializedIfcGeometry {
  geomId: number;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  hasNormal: boolean;
}

export interface SerializedIfcPlacement {
  geomId: number;
  matrix: number[];
  color: [number, number, number, number];
}

export interface SerializedIfcElementGroup {
  elementId: string;
  expressId: number;
  ifcClass: string;
  level: string;
  discipline: DisciplineCode;
  placements: SerializedIfcPlacement[];
}

export interface SerializedIfcModel {
  elements: ModelElementInfo[];
  storeys: IfcStoreyInfo[];
  gridAxes: IfcGridAxisInfo[];
  boundingBox?: ModelBoundingBox;
  geometries: SerializedIfcGeometry[];
  elemGroups: SerializedIfcElementGroup[];
}

const apiByWasmBase = new Map<string, Promise<IfcAPI>>();

export async function getIfcApiForWasm(wasmBaseUrl = '/wasm/'): Promise<IfcAPI> {
  const normalizedBase = wasmBaseUrl
    ? wasmBaseUrl.endsWith('/')
      ? wasmBaseUrl
      : `${wasmBaseUrl}/`
    : '';
  let promise = apiByWasmBase.get(normalizedBase);
  if (!promise) {
    promise = (async () => {
      const api = new IfcAPI();
      if (normalizedBase) {
        api.SetWasmPath(normalizedBase, true);
        await api.Init((fileName) => {
          if (fileName.endsWith('.wasm')) return `${normalizedBase}web-ifc.wasm`;
          return `${normalizedBase}${fileName}`;
        }, true);
      } else {
        await api.Init();
      }
      api.SetLogLevel(LogLevel.LOG_LEVEL_OFF);
      return api;
    })().catch((err) => {
      apiByWasmBase.delete(normalizedBase);
      throw err;
    });
    apiByWasmBase.set(normalizedBase, promise);
  }
  return promise;
}

export function formatIfcClassName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'IfcProduct';
  if (/^Ifc[A-Z][A-Za-z0-9_]*$/.test(trimmed)) return trimmed;
  const known: Record<string, string> = {
    IFCWALL: 'IfcWall',
    IFCWALLSTANDARDCASE: 'IfcWallStandardCase',
    IFCCURTAINWALL: 'IfcCurtainWall',
    IFCSLAB: 'IfcSlab',
    IFCBEAM: 'IfcBeam',
    IFCCOLUMN: 'IfcColumn',
    IFCDOOR: 'IfcDoor',
    IFCWINDOW: 'IfcWindow',
    IFCROOF: 'IfcRoof',
    IFCSTAIR: 'IfcStair',
    IFCSTAIRFLIGHT: 'IfcStairFlight',
    IFCRAMP: 'IfcRamp',
    IFCRAMPFLIGHT: 'IfcRampFlight',
    IFCRAILING: 'IfcRailing',
    IFCCOVERING: 'IfcCovering',
    IFCFOOTING: 'IfcFooting',
    IFCPILE: 'IfcPile',
    IFCMEMBER: 'IfcMember',
    IFCPLATE: 'IfcPlate',
    IFCDUCTSEGMENT: 'IfcDuctSegment',
    IFCDUCTFITTING: 'IfcDuctFitting',
    IFCPIPESEGMENT: 'IfcPipeSegment',
    IFCPIPEFITTING: 'IfcPipeFitting',
    IFCCHILLER: 'IfcChiller',
    IFCFAN: 'IfcFan',
    IFCPUMP: 'IfcPump',
    IFCELECTRICDISTRIBUTIONBOARD: 'IfcElectricDistributionBoard',
    IFCLIGHTFIXTURE: 'IfcLightFixture',
    IFCBUILDINGELEMENTPROXY: 'IfcBuildingElementProxy',
    IFCFURNISHINGELEMENT: 'IfcFurnishingElement',
    IFCPRODUCT: 'IfcProduct',
  };
  const upper = trimmed.toUpperCase();
  if (known[upper]) return known[upper];
  if (upper.startsWith('IFC')) {
    const rest = upper.slice(3);
    return `Ifc${rest.charAt(0)}${rest.slice(1).toLowerCase()}`;
  }
  return trimmed;
}

function detectCanonicalStoreyFallback(rawName: string): string | null {
  const u = rawName.toUpperCase();
  if (/(B2|BASEMENT\s*2|BSMT\s*2)/.test(u)) return 'B2';
  if (/(B1|BASEMENT\s*1|BASEMENT|BSMT)/.test(u)) return 'B1';
  if (/(L00|LEVEL\s*0\b|GROUND|GF|LT\.?\s*0|LANTAI\s*DASAR|FOUNDATION|PONDASI)/.test(u)) {
    return 'L00';
  }
  if (/(ROOF|ATAP|\bRF\b)/.test(u)) return 'RF';
  const lvlMatch = u.match(/(?:LEVEL|FLOOR|LANTAI|LT|FL|STOREY|L)\s*[-_.]?\s*0?(\d{1,2})\b/);
  if (lvlMatch) {
    const num = parseInt(lvlMatch[1], 10);
    if (num === 0) return 'L00';
    return `L${String(num).padStart(2, '0')}`;
  }
  return null;
}

function ifcClassToDiscipline(cls: string): DisciplineCode {
  const u = cls.toUpperCase();
  if (
    u.includes('COLUMN') ||
    u.includes('BEAM') ||
    u.includes('FOOTING') ||
    u.includes('PILE') ||
    u.includes('MEMBER') ||
    u.includes('PLATE')
  ) {
    return 'ST';
  }
  if (
    u.includes('DUCT') ||
    u.includes('CHILLER') ||
    u.includes('BOILER') ||
    u.includes('FAN') ||
    u.includes('FLOW') ||
    u.includes('EQUIPMENT')
  ) {
    return 'ME';
  }
  if (u.includes('ELECTRIC') || u.includes('LIGHT')) {
    return 'EL';
  }
  if (u.includes('PIPE') || u.includes('PUMP')) {
    return 'PL';
  }
  return 'AR';
}

function readStrProp(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.value !== undefined && obj.value !== null) return String(obj.value).trim();
    if (obj._representationValue !== undefined && obj._representationValue !== null) {
      return String(obj._representationValue).trim();
    }
    if (obj._internalValue !== undefined && obj._internalValue !== null) {
      return String(obj._internalValue).trim();
    }
  }
  return '';
}

function readScalarProp(val: unknown): string | number | boolean | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const raw =
      obj.value !== undefined
        ? obj.value
        : obj._representationValue !== undefined
          ? obj._representationValue
          : obj._internalValue;
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw === 'number') return Number.isFinite(raw) ? Number(raw.toFixed(4)) : undefined;
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (!s || s === '$') return undefined;
      return s;
    }
  }
  return undefined;
}

interface SpatialMapResult {
  levelById: Map<number, string>;
  storeyNameById: Map<number, string>;
  storeyElevationById: Map<number, number>;
  zoneById: Map<number, string>;
  storeys: IfcStoreyInfo[];
}

function buildSpatialLevelMap(api: IfcAPI, modelID: number): SpatialMapResult {
  const storeyInfoById = new Map<number, { level: string; rawName: string; elevation?: number }>();
  const storeys: IfcStoreyInfo[] = [];
  const storeyIds = api.GetLineIDsWithType(modelID, IFCBUILDINGSTOREY);
  for (let i = 0; i < storeyIds.size(); i++) {
    const sid = storeyIds.get(i);
    try {
      const line = api.GetLine(modelID, sid, false);
      const rawName =
        readStrProp(line?.Name) ||
        readStrProp(line?.LongName) ||
        readStrProp(line?.Description) ||
        `Storey #${sid}`;
      const elevRaw = readScalarProp(line?.Elevation);
      const elevation = typeof elevRaw === 'number' ? elevRaw : undefined;
      storeyInfoById.set(sid, {
        level: rawName,
        rawName,
        elevation,
      });
      storeys.push({ name: rawName, elevation });
    } catch {
      const fallbackName = `Storey #${sid}`;
      storeyInfoById.set(sid, { level: fallbackName, rawName: fallbackName });
      storeys.push({ name: fallbackName });
    }
  }

  const dedupStoreys = new Map<string, IfcStoreyInfo>();
  for (const st of storeys) {
    const existing = dedupStoreys.get(st.name);
    if (!existing || (existing.elevation === undefined && st.elevation !== undefined)) {
      dedupStoreys.set(st.name, st);
    }
  }
  const sortedStoreys = Array.from(dedupStoreys.values()).sort((a, b) => {
    if (a.elevation !== undefined && b.elevation !== undefined && a.elevation !== b.elevation) {
      return a.elevation - b.elevation;
    }
    if (a.elevation !== undefined && b.elevation === undefined) return -1;
    if (a.elevation === undefined && b.elevation !== undefined) return 1;
    return a.name.localeCompare(b.name);
  });

  const buildingNameById = new Map<number, string>();
  const buildingIds = api.GetLineIDsWithType(modelID, IFCBUILDING);
  for (let i = 0; i < buildingIds.size(); i++) {
    const bid = buildingIds.get(i);
    try {
      const line = api.GetLine(modelID, bid, false);
      const bName = readStrProp(line?.Name) || readStrProp(line?.LongName);
      if (bName) buildingNameById.set(bid, bName);
    } catch {
      // ignore
    }
  }

  const zoneNameByGroupId = new Map<number, string>();
  const zoneIds = api.GetLineIDsWithType(modelID, IFCZONE);
  for (let i = 0; i < zoneIds.size(); i++) {
    const zid = zoneIds.get(i);
    try {
      const line = api.GetLine(modelID, zid, false);
      const zName = readStrProp(line?.Name) || readStrProp(line?.LongName);
      if (zName) zoneNameByGroupId.set(zid, zName);
    } catch {
      // ignore
    }
  }

  const levelById = new Map<number, string>();
  const storeyNameById = new Map<number, string>();
  const storeyElevationById = new Map<number, number>();
  const zoneById = new Map<number, string>();

  const relAggIds = api.GetLineIDsWithType(modelID, IFCRELAGGREGATES);
  const storeyZoneById = new Map<number, string>();
  for (let i = 0; i < relAggIds.size(); i++) {
    try {
      const rel = api.GetLine(modelID, relAggIds.get(i), false);
      const parentId = rel?.RelatingObject?.value;
      const bName = typeof parentId === 'number' ? buildingNameById.get(parentId) : undefined;
      if (!bName || !Array.isArray(rel?.RelatedObjects)) continue;
      for (const child of rel.RelatedObjects) {
        if (typeof child?.value === 'number' && !storeyZoneById.has(child.value)) {
          storeyZoneById.set(child.value, bName);
        }
      }
    } catch {
      // ignore
    }
  }

  const relContainedIds = api.GetLineIDsWithType(modelID, IFCRELCONTAINEDINSPATIALSTRUCTURE);
  for (let i = 0; i < relContainedIds.size(); i++) {
    const rid = relContainedIds.get(i);
    try {
      const rel = api.GetLine(modelID, rid, false);
      const hostId = rel?.RelatingStructure?.value;
      const info = typeof hostId === 'number' ? storeyInfoById.get(hostId) : undefined;
      const hostZone =
        typeof hostId === 'number'
          ? storeyZoneById.get(hostId) || buildingNameById.get(hostId)
          : undefined;
      if (!Array.isArray(rel?.RelatedElements)) continue;
      for (const item of rel.RelatedElements) {
        if (typeof item?.value === 'number') {
          if (info) {
            levelById.set(item.value, info.level);
            storeyNameById.set(item.value, info.rawName);
            if (info.elevation !== undefined) {
              storeyElevationById.set(item.value, info.elevation);
            }
          }
          if (hostZone && !zoneById.has(item.value)) {
            zoneById.set(item.value, hostZone);
          }
        }
      }
    } catch {
      // ignore malformed relation
    }
  }

  const relGroupIds = api.GetLineIDsWithType(modelID, IFCRELASSIGNSTOGROUP);
  for (let i = 0; i < relGroupIds.size(); i++) {
    try {
      const rel = api.GetLine(modelID, relGroupIds.get(i), false);
      const grpId = rel?.RelatingGroup?.value;
      const zName = typeof grpId === 'number' ? zoneNameByGroupId.get(grpId) : undefined;
      if (!zName || !Array.isArray(rel?.RelatedObjects)) continue;
      for (const obj of rel.RelatedObjects) {
        if (typeof obj?.value === 'number') {
          zoneById.set(obj.value, zName);
        }
      }
    } catch {
      // ignore
    }
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < relAggIds.size(); i++) {
      const rid = relAggIds.get(i);
      try {
        const rel = api.GetLine(modelID, rid, false);
        const parentId = rel?.RelatingObject?.value;
        if (typeof parentId !== 'number') continue;
        const parentLvl =
          levelById.get(parentId) || storeyInfoById.get(parentId)?.level;
        const parentStorey =
          storeyNameById.get(parentId) || storeyInfoById.get(parentId)?.rawName;
        const parentElev =
          storeyElevationById.get(parentId) ?? storeyInfoById.get(parentId)?.elevation;
        const parentZone = zoneById.get(parentId) || storeyZoneById.get(parentId);
        if (!Array.isArray(rel?.RelatedObjects)) continue;
        for (const child of rel.RelatedObjects) {
          if (typeof child?.value !== 'number') continue;
          if (parentLvl && !levelById.has(child.value)) {
            levelById.set(child.value, parentLvl);
            if (parentStorey) storeyNameById.set(child.value, parentStorey);
            if (parentElev !== undefined) storeyElevationById.set(child.value, parentElev);
          }
          if (parentZone && !zoneById.has(child.value)) {
            zoneById.set(child.value, parentZone);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  return { levelById, storeyNameById, storeyElevationById, zoneById, storeys: sortedStoreys };
}

interface IfcModelMetaMaps {
  materialById: Map<number, string>;
  typeNameById: Map<number, string>;
  paramsById: Map<number, Record<string, string | number | boolean>>;
}

function resolveMaterialName(
  api: IfcAPI,
  modelID: number,
  matExpressId: number,
  cache: Map<number, string>,
  depth = 0
): string {
  if (depth > 4) return '';
  const cached = cache.get(matExpressId);
  if (cached !== undefined) return cached;

  let resolved = '';
  try {
    const line = api.GetLine(modelID, matExpressId, false);
    const directName = readStrProp(line?.Name) || readStrProp(line?.LayerSetName);
    if (directName) {
      resolved = directName;
    } else if (typeof line?.ForLayerSet?.value === 'number') {
      resolved = resolveMaterialName(api, modelID, line.ForLayerSet.value, cache, depth + 1);
    } else if (typeof line?.ForProfileSet?.value === 'number') {
      resolved = resolveMaterialName(api, modelID, line.ForProfileSet.value, cache, depth + 1);
    } else if (Array.isArray(line?.MaterialLayers)) {
      const names = line.MaterialLayers.map((ml: { value?: number }) => {
        if (typeof ml?.value !== 'number') return '';
        const layer = api.GetLine(modelID, ml.value, false);
        const mRef = layer?.Material?.value;
        return typeof mRef === 'number'
          ? resolveMaterialName(api, modelID, mRef, cache, depth + 1)
          : '';
      }).filter(Boolean);
      if (names.length > 0) resolved = Array.from(new Set(names)).join(' / ');
    } else if (Array.isArray(line?.Materials)) {
      const names = line.Materials.map((m: { value?: number }) =>
        typeof m?.value === 'number'
          ? resolveMaterialName(api, modelID, m.value, cache, depth + 1)
          : ''
      ).filter(Boolean);
      if (names.length > 0) resolved = Array.from(new Set(names)).join(' / ');
    } else if (Array.isArray(line?.MaterialConstituents)) {
      const names = line.MaterialConstituents.map((mc: { value?: number }) => {
        if (typeof mc?.value !== 'number') return '';
        const c = api.GetLine(modelID, mc.value, false);
        const mRef = c?.Material?.value;
        return typeof mRef === 'number'
          ? resolveMaterialName(api, modelID, mRef, cache, depth + 1)
          : readStrProp(c?.Name);
      }).filter(Boolean);
      if (names.length > 0) resolved = Array.from(new Set(names)).join(' / ');
    } else if (Array.isArray(line?.MaterialProfiles)) {
      const names = line.MaterialProfiles.map((mp: { value?: number }) => {
        if (typeof mp?.value !== 'number') return '';
        const p = api.GetLine(modelID, mp.value, false);
        const mRef = p?.Material?.value;
        return typeof mRef === 'number'
          ? resolveMaterialName(api, modelID, mRef, cache, depth + 1)
          : readStrProp(p?.Name);
      }).filter(Boolean);
      if (names.length > 0) resolved = Array.from(new Set(names)).join(' / ');
    }
  } catch {
    // ignore malformed material graph
  }

  cache.set(matExpressId, resolved);
  return resolved;
}

function readPropertySetPairs(
  api: IfcAPI,
  modelID: number,
  defExpressId: number,
  cache: Map<number, Record<string, string | number | boolean>>
): Record<string, string | number | boolean> {
  const cached = cache.get(defExpressId);
  if (cached) return cached;

  const pairs: Record<string, string | number | boolean> = {};
  try {
    const defType = api.GetLineType(modelID, defExpressId);
    const line = api.GetLine(modelID, defExpressId, false);
    if (defType === IFCPROPERTYSET && Array.isArray(line?.HasProperties)) {
      for (const pRef of line.HasProperties) {
        if (typeof pRef?.value !== 'number') continue;
        try {
          const propLine = api.GetLine(modelID, pRef.value, false);
          const key = readStrProp(propLine?.Name);
          if (!key) continue;
          const val =
            readScalarProp(propLine?.NominalValue) ??
            (Array.isArray(propLine?.EnumerationValues)
              ? readScalarProp(propLine.EnumerationValues[0])
              : undefined);
          if (val !== undefined && val !== '') {
            pairs[key] = val;
          }
        } catch {
          // skip single property error
        }
      }
    } else if (defType === IFCELEMENTQUANTITY && Array.isArray(line?.Quantities)) {
      for (const qRef of line.Quantities) {
        if (typeof qRef?.value !== 'number') continue;
        try {
          const qLine = api.GetLine(modelID, qRef.value, false);
          const key = readStrProp(qLine?.Name);
          if (!key) continue;
          const val =
            readScalarProp(qLine?.LengthValue) ??
            readScalarProp(qLine?.AreaValue) ??
            readScalarProp(qLine?.VolumeValue) ??
            readScalarProp(qLine?.WeightValue) ??
            readScalarProp(qLine?.CountValue);
          if (val !== undefined && val !== '') {
            pairs[key] = val;
          }
        } catch {
          // skip quantity error
        }
      }
    }
  } catch {
    // skip property set error
  }

  cache.set(defExpressId, pairs);
  return pairs;
}

function mergeConciseParams(
  target: Record<string, string | number | boolean>,
  incoming: Record<string, string | number | boolean>,
  maxKeys = 12
) {
  for (const [k, v] of Object.entries(incoming)) {
    if (Object.keys(target).length >= maxKeys) break;
    if (!(k in target)) {
      target[k] = v;
    }
  }
}

function buildIfcModelMetaMaps(api: IfcAPI, modelID: number): IfcModelMetaMaps {
  const materialById = new Map<number, string>();
  const typeNameById = new Map<number, string>();
  const paramsById = new Map<number, Record<string, string | number | boolean>>();

  const matCache = new Map<number, string>();
  const psetCache = new Map<number, Record<string, string | number | boolean>>();

  const relMatIds = api.GetLineIDsWithType(modelID, IFCRELASSOCIATESMATERIAL);
  for (let i = 0; i < relMatIds.size(); i++) {
    try {
      const rel = api.GetLine(modelID, relMatIds.get(i), false);
      const matId = rel?.RelatingMaterial?.value;
      if (typeof matId !== 'number' || !Array.isArray(rel?.RelatedObjects)) continue;
      const matName = resolveMaterialName(api, modelID, matId, matCache);
      if (!matName) continue;
      for (const obj of rel.RelatedObjects) {
        if (typeof obj?.value === 'number' && !materialById.has(obj.value)) {
          materialById.set(obj.value, matName);
        }
      }
    } catch {
      // ignore
    }
  }

  const relTypeIds = api.GetLineIDsWithType(modelID, IFCRELDEFINESBYTYPE);
  for (let i = 0; i < relTypeIds.size(); i++) {
    try {
      const rel = api.GetLine(modelID, relTypeIds.get(i), false);
      const typeId = rel?.RelatingType?.value;
      if (typeof typeId !== 'number' || !Array.isArray(rel?.RelatedObjects)) continue;
      const typeLine = api.GetLine(modelID, typeId, false);
      const typeName =
        readStrProp(typeLine?.Name) ||
        readStrProp(typeLine?.ElementType) ||
        readStrProp(typeLine?.PredefinedType);
      const typeMat = materialById.get(typeId);
      const typePsets: Record<string, string | number | boolean> = {};
      if (Array.isArray(typeLine?.HasPropertySets)) {
        for (const psRef of typeLine.HasPropertySets) {
          if (typeof psRef?.value === 'number') {
            mergeConciseParams(typePsets, readPropertySetPairs(api, modelID, psRef.value, psetCache));
          }
        }
      }

      for (const obj of rel.RelatedObjects) {
        const oid = obj?.value;
        if (typeof oid !== 'number') continue;
        if (typeName && !typeNameById.has(oid)) typeNameById.set(oid, typeName);
        if (typeMat && !materialById.has(oid)) materialById.set(oid, typeMat);
        if (Object.keys(typePsets).length > 0) {
          const cur = paramsById.get(oid) || {};
          mergeConciseParams(cur, typePsets);
          paramsById.set(oid, cur);
        }
      }
    } catch {
      // ignore
    }
  }

  const relPropIds = api.GetLineIDsWithType(modelID, IFCRELDEFINESBYPROPERTIES);
  for (let i = 0; i < relPropIds.size(); i++) {
    try {
      const rel = api.GetLine(modelID, relPropIds.get(i), false);
      const defId = rel?.RelatingPropertyDefinition?.value;
      if (typeof defId !== 'number' || !Array.isArray(rel?.RelatedObjects)) continue;
      const pairs = readPropertySetPairs(api, modelID, defId, psetCache);
      if (Object.keys(pairs).length === 0) continue;
      for (const obj of rel.RelatedObjects) {
        const oid = obj?.value;
        if (typeof oid !== 'number') continue;
        const cur = paramsById.get(oid) || {};
        mergeConciseParams(cur, pairs);
        paramsById.set(oid, cur);
      }
    } catch {
      // ignore
    }
  }

  return { materialById, typeNameById, paramsById };
}

function resolveElementMeta(
  api: IfcAPI,
  modelID: number,
  expressID: number,
  spatialMap: SpatialMapResult,
  metaMaps?: IfcModelMetaMaps
): ModelElementInfo {
  let ifcClass = 'IfcProduct';
  let name = '';
  let globalId = '';
  let objectType = '';
  let tag = '';
  let predefinedType = '';
  let description = '';

  try {
    const typeCode = api.GetLineType(modelID, expressID);
    const rawTypeName = api.GetNameFromTypeCode(typeCode) || 'IfcProduct';
    ifcClass = formatIfcClassName(rawTypeName);
    const line = api.GetLine(modelID, expressID, false);
    globalId = readStrProp(line?.GlobalId);
    name = readStrProp(line?.Name);
    objectType = readStrProp(line?.ObjectType) || metaMaps?.typeNameById.get(expressID) || '';
    tag = readStrProp(line?.Tag);
    predefinedType = readStrProp(line?.PredefinedType);
    description = readStrProp(line?.Description);
  } catch {
    // keep fallbacks
  }

  if (!name) {
    name = objectType || tag || `${ifcClass} #${expressID}`;
  }

  const discipline = ifcClassToDiscipline(ifcClass);
  const id = globalId || `#${expressID}`;
  const storeyName = spatialMap.storeyNameById.get(expressID);
  const storeyElevation = spatialMap.storeyElevationById.get(expressID);
  const level =
    spatialMap.levelById.get(expressID) ||
    storeyName ||
    detectCanonicalStoreyFallback(`${name} ${objectType}`) ||
    'Unassigned';
  const material = metaMaps?.materialById.get(expressID);
  const ifcParameters = metaMaps?.paramsById.get(expressID);
  const psetZone =
    ifcParameters &&
    (ifcParameters.Zone ?? ifcParameters.Zona ?? ifcParameters.Area ?? ifcParameters.Sector);
  const zone =
    (psetZone !== undefined && String(psetZone).trim()) ||
    spatialMap.zoneById.get(expressID) ||
    'Z01';

  return {
    id,
    expressId: expressID,
    globalId: globalId || undefined,
    name,
    ifcClass,
    objectType: objectType || undefined,
    tag: tag || undefined,
    predefinedType: predefinedType && predefinedType !== 'NOTDEFINED' ? predefinedType : undefined,
    description: description || undefined,
    discipline,
    level,
    storeyName: storeyName || undefined,
    storeyElevation,
    zone,
    material: material || undefined,
    ifcParameters:
      ifcParameters && Object.keys(ifcParameters).length > 0 ? ifcParameters : undefined,
  };
}

type Vec3 = [number, number, number];
type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

function identityMat4(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = identityMat4();
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function transformPointMat4(m: readonly number[], p: Vec3): Vec3 {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function normalizeVec3(v: Vec3, fallback: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-9 || !Number.isFinite(len)) return fallback;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function readNumArray(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const nums: number[] = [];
  for (const item of raw) {
    const v = readScalarProp(item);
    if (typeof v === 'number' && Number.isFinite(v)) {
      nums.push(v);
    }
  }
  return nums;
}

function readCartesianPoint(api: IfcAPI, modelID: number, expressId: number): Vec3 | null {
  try {
    const line = api.GetLine(modelID, expressId, false);
    const coords = readNumArray(line?.Coordinates);
    if (coords.length >= 2) {
      return [coords[0], coords[1], coords[2] ?? 0];
    }
  } catch {
    // ignore invalid point
  }
  return null;
}

function readDirection(api: IfcAPI, modelID: number, expressId: number): Vec3 | null {
  try {
    const line = api.GetLine(modelID, expressId, false);
    const ratios = readNumArray(line?.DirectionRatios);
    if (ratios.length >= 2) {
      return [ratios[0], ratios[1], ratios[2] ?? 0];
    }
  } catch {
    // ignore invalid direction
  }
  return null;
}

function readAxis2PlacementMatrix(api: IfcAPI, modelID: number, placementId: number): Mat4 {
  try {
    const lineType = api.GetLineType(modelID, placementId);
    const line = api.GetLine(modelID, placementId, false);
    const locId = line?.Location?.value;
    const origin: Vec3 =
      typeof locId === 'number' ? readCartesianPoint(api, modelID, locId) ?? [0, 0, 0] : [0, 0, 0];

    if (lineType === IFCAXIS2PLACEMENT2D) {
      const refId = line?.RefDirection?.value;
      const rawX: Vec3 =
        typeof refId === 'number' ? readDirection(api, modelID, refId) ?? [1, 0, 0] : [1, 0, 0];
      const xAxis = normalizeVec3([rawX[0], rawX[1], 0], [1, 0, 0]);
      const zAxis: Vec3 = [0, 0, 1];
      const yAxis = normalizeVec3(crossVec3(zAxis, xAxis), [0, 1, 0]);
      return [
        xAxis[0], xAxis[1], xAxis[2], 0,
        yAxis[0], yAxis[1], yAxis[2], 0,
        zAxis[0], zAxis[1], zAxis[2], 0,
        origin[0], origin[1], origin[2], 1,
      ];
    }

    if (lineType === IFCAXIS2PLACEMENT3D) {
      const axisId = line?.Axis?.value;
      const refId = line?.RefDirection?.value;
      const rawZ: Vec3 =
        typeof axisId === 'number' ? readDirection(api, modelID, axisId) ?? [0, 0, 1] : [0, 0, 1];
      const zAxis = normalizeVec3(rawZ, [0, 0, 1]);
      const fallbackX: Vec3 =
        Math.abs(dotVec3(zAxis, [1, 0, 0])) > 0.99 ? [0, 1, 0] : [1, 0, 0];
      const rawX: Vec3 =
        typeof refId === 'number' ? readDirection(api, modelID, refId) ?? fallbackX : fallbackX;
      const proj = dotVec3(rawX, zAxis);
      const orthoX: Vec3 = [
        rawX[0] - proj * zAxis[0],
        rawX[1] - proj * zAxis[1],
        rawX[2] - proj * zAxis[2],
      ];
      const xAxis = normalizeVec3(orthoX, fallbackX);
      const yAxis = normalizeVec3(crossVec3(zAxis, xAxis), [0, 1, 0]);
      return [
        xAxis[0], xAxis[1], xAxis[2], 0,
        yAxis[0], yAxis[1], yAxis[2], 0,
        zAxis[0], zAxis[1], zAxis[2], 0,
        origin[0], origin[1], origin[2], 1,
      ];
    }
  } catch {
    // fallback identity
  }
  return identityMat4();
}

function resolveLocalPlacementMatrix(
  api: IfcAPI,
  modelID: number,
  placementId: number,
  depth = 0
): Mat4 {
  if (depth > 16) return identityMat4();
  try {
    const lineType = api.GetLineType(modelID, placementId);
    if (lineType !== IFCLOCALPLACEMENT) {
      return readAxis2PlacementMatrix(api, modelID, placementId);
    }
    const line = api.GetLine(modelID, placementId, false);
    const parentId = line?.PlacementRelTo?.value;
    const relId = line?.RelativePlacement?.value;
    const parentMat =
      typeof parentId === 'number'
        ? resolveLocalPlacementMatrix(api, modelID, parentId, depth + 1)
        : identityMat4();
    const localMat =
      typeof relId === 'number'
        ? readAxis2PlacementMatrix(api, modelID, relId)
        : identityMat4();
    return mulMat4(parentMat, localMat);
  } catch {
    return identityMat4();
  }
}

function resolveProjectLengthScale(api: IfcAPI, modelID: number): number {
  const prefixScale = (prefix?: string): number => {
    switch ((prefix || '').toUpperCase()) {
      case 'EXA': return 1e18;
      case 'PETA': return 1e15;
      case 'TERA': return 1e12;
      case 'GIGA': return 1e9;
      case 'MEGA': return 1e6;
      case 'KILO': return 1e3;
      case 'HECTO': return 1e2;
      case 'DECA': return 1e1;
      case 'DECI': return 1e-1;
      case 'CENTI': return 1e-2;
      case 'MILLI': return 1e-3;
      case 'MICRO': return 1e-6;
      case 'NANO': return 1e-9;
      default: return 1;
    }
  };

  const resolveUnitFactor = (unitId: number): number | null => {
    try {
      const utype = api.GetLineType(modelID, unitId);
      const uline = api.GetLine(modelID, unitId, false);
      const unitKind = readStrProp(uline?.UnitType).toUpperCase();
      if (unitKind && !unitKind.includes('LENGTHUNIT')) return null;

      if (utype === IFCSIUNIT) {
        const name = readStrProp(uline?.Name).toUpperCase();
        if (!name.includes('METRE') && !name.includes('METER')) return null;
        const prefix = readStrProp(uline?.Prefix);
        return prefixScale(prefix);
      }

      if (utype === IFCCONVERSIONBASEDUNIT) {
        const name = readStrProp(uline?.Name).toUpperCase();
        const convRef = uline?.ConversionFactor?.value;
        if (typeof convRef === 'number') {
          const mwType = api.GetLineType(modelID, convRef);
          if (mwType === IFCMEASUREWITHUNIT) {
            const mwLine = api.GetLine(modelID, convRef, false);
            const val = readScalarProp(mwLine?.ValueComponent);
            const baseUnitId = mwLine?.UnitComponent?.value;
            const baseFactor =
              typeof baseUnitId === 'number' ? resolveUnitFactor(baseUnitId) ?? 1 : 1;
            if (typeof val === 'number' && val > 0) {
              return val * baseFactor;
            }
          }
        }
        if (name.includes('FOOT') || name.includes('FEET')) return 0.3048;
        if (name.includes('INCH')) return 0.0254;
        if (name.includes('YARD')) return 0.9144;
        if (name.includes('MILE')) return 1609.344;
      }
    } catch {
      // ignore malformed unit
    }
    return null;
  };

  try {
    const assignIds = api.GetLineIDsWithType(modelID, IFCUNITASSIGNMENT);
    for (let i = 0; i < assignIds.size(); i++) {
      const line = api.GetLine(modelID, assignIds.get(i), false);
      if (!Array.isArray(line?.Units)) continue;
      for (const uRef of line.Units) {
        if (typeof uRef?.value !== 'number') continue;
        const factor = resolveUnitFactor(uRef.value);
        if (factor !== null && Number.isFinite(factor) && factor > 0) {
          return factor;
        }
      }
    }
  } catch {
    // fallback to meters
  }
  return 1;
}

function readTrimEndpoint(
  api: IfcAPI,
  modelID: number,
  trimList: unknown
): { point?: Vec3; param?: number } {
  if (!Array.isArray(trimList)) return {};
  let param: number | undefined;
  let point: Vec3 | undefined;
  for (const item of trimList) {
    if (item && typeof item === 'object') {
      const obj = item as { type?: number; value?: unknown; name?: string };
      if (obj.type === 5 && typeof obj.value === 'number') {
        const pt = readCartesianPoint(api, modelID, obj.value);
        if (pt) point = pt;
      } else {
        const scalar = readScalarProp(item);
        if (typeof scalar === 'number' && Number.isFinite(scalar)) {
          param = scalar;
        }
      }
    }
  }
  return { point, param };
}

function extractIfcCurvePoints(
  api: IfcAPI,
  modelID: number,
  curveId: number,
  depth = 0
): Vec3[] {
  if (depth > 6) return [];
  try {
    const curveType = api.GetLineType(modelID, curveId);
    const line = api.GetLine(modelID, curveId, false);

    if (curveType === IFCPOLYLINE && Array.isArray(line?.Points)) {
      const pts: Vec3[] = [];
      for (const pRef of line.Points) {
        if (typeof pRef?.value === 'number') {
          const pt = readCartesianPoint(api, modelID, pRef.value);
          if (pt) pts.push(pt);
        }
      }
      return pts;
    }

    if (curveType === IFCLINE) {
      const pntId = line?.Pnt?.value;
      const vecId = line?.Dir?.value;
      const origin: Vec3 =
        typeof pntId === 'number' ? readCartesianPoint(api, modelID, pntId) ?? [0, 0, 0] : [0, 0, 0];
      let dir: Vec3 = [1, 0, 0];
      let mag = 1;
      if (typeof vecId === 'number') {
        const vecLine = api.GetLine(modelID, vecId, false);
        const oriId = vecLine?.Orientation?.value;
        if (typeof oriId === 'number') {
          dir = normalizeVec3(readDirection(api, modelID, oriId) ?? [1, 0, 0], [1, 0, 0]);
        }
        const rawMag = readScalarProp(vecLine?.Magnitude);
        if (typeof rawMag === 'number' && Math.abs(rawMag) > 1e-9) {
          mag = rawMag;
        }
      }
      return [
        origin,
        [origin[0] + dir[0] * mag, origin[1] + dir[1] * mag, origin[2] + dir[2] * mag],
      ];
    }

    if (curveType === IFCTRIMMEDCURVE) {
      const basisId = line?.BasisCurve?.value;
      if (typeof basisId !== 'number') return [];
      const basisType = api.GetLineType(modelID, basisId);
      const t1 = readTrimEndpoint(api, modelID, line?.Trim1);
      const t2 = readTrimEndpoint(api, modelID, line?.Trim2);

      if (basisType === IFCLINE) {
        const basisLine = api.GetLine(modelID, basisId, false);
        const pntId = basisLine?.Pnt?.value;
        const vecId = basisLine?.Dir?.value;
        const origin: Vec3 =
          typeof pntId === 'number' ? readCartesianPoint(api, modelID, pntId) ?? [0, 0, 0] : [0, 0, 0];
        let dir: Vec3 = [1, 0, 0];
        let mag = 1;
        if (typeof vecId === 'number') {
          const vecLine = api.GetLine(modelID, vecId, false);
          const oriId = vecLine?.Orientation?.value;
          if (typeof oriId === 'number') {
            dir = normalizeVec3(readDirection(api, modelID, oriId) ?? [1, 0, 0], [1, 0, 0]);
          }
          const rawMag = readScalarProp(vecLine?.Magnitude);
          if (typeof rawMag === 'number' && Math.abs(rawMag) > 1e-9) {
            mag = rawMag;
          }
        }
        const pStart =
          t1.point ??
          (t1.param !== undefined
            ? ([
                origin[0] + dir[0] * mag * t1.param,
                origin[1] + dir[1] * mag * t1.param,
                origin[2] + dir[2] * mag * t1.param,
              ] as Vec3)
            : origin);
        const pEnd =
          t2.point ??
          (t2.param !== undefined
            ? ([
                origin[0] + dir[0] * mag * t2.param,
                origin[1] + dir[1] * mag * t2.param,
                origin[2] + dir[2] * mag * t2.param,
              ] as Vec3)
            : ([
                origin[0] + dir[0] * mag,
                origin[1] + dir[1] * mag,
                origin[2] + dir[2] * mag,
              ] as Vec3));
        return [pStart, pEnd];
      }

      if (basisType === IFCCIRCLE) {
        const circleLine = api.GetLine(modelID, basisId, false);
        const posId = circleLine?.Position?.value;
        const radius = readScalarProp(circleLine?.Radius);
        if (typeof radius === 'number' && radius > 0) {
          const cMat =
            typeof posId === 'number' ? readAxis2PlacementMatrix(api, modelID, posId) : identityMat4();
          const invAngle = (pt: Vec3): number => {
            const dx = pt[0] - cMat[12];
            const dy = pt[1] - cMat[13];
            const dz = pt[2] - cMat[14];
            const lx = dx * cMat[0] + dy * cMat[1] + dz * cMat[2];
            const ly = dx * cMat[4] + dy * cMat[5] + dz * cMat[6];
            return Math.atan2(ly, lx);
          };
          const toRad = (degOrRad: number): number =>
            Math.abs(degOrRad) > Math.PI * 2 + 0.01 ? (degOrRad * Math.PI) / 180 : degOrRad;

          let a1 = t1.point ? invAngle(t1.point) : t1.param !== undefined ? toRad(t1.param) : 0;
          let a2 =
            t2.point
              ? invAngle(t2.point)
              : t2.param !== undefined
                ? toRad(t2.param)
                : Math.PI * 2;
          const sense = line?.SenseAgreement !== false;
          if (sense && a2 < a1) a2 += Math.PI * 2;
          if (!sense && a2 > a1) a2 -= Math.PI * 2;
          const steps = 24;
          const arcPts: Vec3[] = [];
          for (let s = 0; s <= steps; s++) {
            const theta = a1 + ((a2 - a1) * s) / steps;
            arcPts.push(
              transformPointMat4(cMat, [Math.cos(theta) * radius, Math.sin(theta) * radius, 0])
            );
          }
          return arcPts;
        }
      }

      const basisPts = extractIfcCurvePoints(api, modelID, basisId, depth + 1);
      if (basisPts.length >= 2) return basisPts;
      if (t1.point && t2.point) return [t1.point, t2.point];
    }

    if (curveType === IFCINDEXEDPOLYCURVE) {
      const ptListId = line?.Points?.value;
      if (typeof ptListId === 'number') {
        const ptListType = api.GetLineType(modelID, ptListId);
        if (ptListType === IFCCARTESIANPOINTLIST2D || ptListType === IFCCARTESIANPOINTLIST3D) {
          const ptListLine = api.GetLine(modelID, ptListId, false);
          if (Array.isArray(ptListLine?.CoordList)) {
            const rawCoords: Vec3[] = [];
            for (const row of ptListLine.CoordList) {
              const nums = readNumArray(row);
              if (nums.length >= 2) {
                rawCoords.push([nums[0], nums[1], nums[2] ?? 0]);
              }
            }
            if (Array.isArray(line?.Segments) && line.Segments.length > 0) {
              const segPts: Vec3[] = [];
              for (const seg of line.Segments) {
                const segNums = readNumArray(seg?.value ?? seg);
                for (const idx1 of segNums) {
                  const pt = rawCoords[Math.round(idx1) - 1];
                  if (pt) segPts.push(pt);
                }
              }
              if (segPts.length >= 2) return segPts;
            }
            return rawCoords;
          }
        }
      }
    }
  } catch {
    // ignore unsupported curve
  }
  return [];
}

function extractIfcGridAxes(
  api: IfcAPI,
  modelID: number,
  lengthScale: number,
  coordMatrix: readonly number[]
): IfcGridAxisInfo[] {
  const axes: IfcGridAxisInfo[] = [];
  const seenAxisIds = new Set<number>();

  const toSceneCoords = (ptIfc: Vec3, gridPlacementMat: Mat4): Vec3 => {
    const placed = transformPointMat4(gridPlacementMat, ptIfc);
    const mx = placed[0] * lengthScale;
    const my = placed[1] * lengthScale;
    const mz = placed[2] * lengthScale;
    // IFC Z-up -> Three.js Y-up
    const yUp: Vec3 = [mx, mz, -my];
    const world =
      coordMatrix.length >= 16 ? transformPointMat4(coordMatrix, yUp) : yUp;
    return [round3(world[0]), round3(world[1]), round3(world[2])];
  };

  const pushAxis = (
    axisId: number,
    axisType: 'U' | 'V' | 'W',
    gridMat: Mat4,
    gridName?: string
  ) => {
    if (seenAxisIds.has(axisId)) return;
    seenAxisIds.add(axisId);
    try {
      const axisLine = api.GetLine(modelID, axisId, false);
      const axisTag = readStrProp(axisLine?.AxisTag) || `${axisType}${axes.length + 1}`;
      const curveId = axisLine?.AxisCurve?.value;
      if (typeof curveId !== 'number') return;
      const rawPts = extractIfcCurvePoints(api, modelID, curveId);
      if (rawPts.length < 2) return;
      const transformedPts = rawPts.map((pt) => toSceneCoords(pt, gridMat));
      // Filter degenerate zero-length axes
      const first = transformedPts[0];
      const last = transformedPts[transformedPts.length - 1];
      const totalSpan = transformedPts.reduce((acc, pt, idx) => {
        if (idx === 0) return 0;
        const prev = transformedPts[idx - 1];
        return acc + Math.hypot(pt[0] - prev[0], pt[1] - prev[1], pt[2] - prev[2]);
      }, 0);
      if (totalSpan < 1e-4 && Math.hypot(last[0] - first[0], last[2] - first[2]) < 1e-4) {
        return;
      }
      const sameSenseProp = readScalarProp(axisLine?.SameSense);
      axes.push({
        id: `grid-${axisType}-${axisId}`,
        expressId: axisId,
        axisTag,
        axisType,
        sameSense: typeof sameSenseProp === 'boolean' ? sameSenseProp : undefined,
        points: transformedPts,
        gridName: gridName || undefined,
      });
    } catch {
      // skip malformed grid axis
    }
  };

  try {
    const gridIds = api.GetLineIDsWithType(modelID, IFCGRID);
    for (let i = 0; i < gridIds.size(); i++) {
      const gid = gridIds.get(i);
      try {
        const gridLine = api.GetLine(modelID, gid, false);
        const gridName = readStrProp(gridLine?.Name) || readStrProp(gridLine?.LongName);
        const placementId = gridLine?.ObjectPlacement?.value;
        const gridMat =
          typeof placementId === 'number'
            ? resolveLocalPlacementMatrix(api, modelID, placementId)
            : identityMat4();

        const processList = (list: unknown, axisType: 'U' | 'V' | 'W') => {
          if (!Array.isArray(list)) return;
          for (const ref of list) {
            if (typeof ref?.value === 'number') {
              pushAxis(ref.value, axisType, gridMat, gridName);
            }
          }
        };

        processList(gridLine?.UAxes, 'U');
        processList(gridLine?.VAxes, 'V');
        processList(gridLine?.WAxes, 'W');
      } catch {
        // ignore malformed IfcGrid
      }
    }

    // Fallback for orphan IfcGridAxis entities not referenced by UAxes/VAxes/WAxes
    const allAxisIds = api.GetLineIDsWithType(modelID, IFCGRIDAXIS);
    const idMat = identityMat4();
    for (let i = 0; i < allAxisIds.size(); i++) {
      const aid = allAxisIds.get(i);
      if (!seenAxisIds.has(aid)) {
        pushAxis(aid, 'U', idMat);
      }
    }
  } catch {
    // ignore if schema lacks grid entities
  }

  return axes;
}

/**
 * Single-pass IFC parser + tessellator: extracts all BIM element metadata, storeys,
 * IfcGridAxis axes, element/model bounding boxes, deduplicated vertex/index buffers,
 * and mesh placements in one `OpenModel` cycle.
 */
export async function extractAndTessellateIfcCore(
  ifcBytes: Uint8Array,
  wasmBaseUrl = '/wasm/'
): Promise<SerializedIfcModel> {
  const api = await getIfcApiForWasm(wasmBaseUrl);
  const modelID = api.OpenModel(ifcBytes, { COORDINATE_TO_ORIGIN: true });
  if (modelID < 0) {
    throw new Error('File IFC tidak valid atau gagal dibuka oleh parser web-ifc.');
  }

  try {
    const lengthScale = resolveProjectLengthScale(api, modelID);
    const spatialMap = buildSpatialLevelMap(api, modelID);
    const metaMaps = buildIfcModelMetaMaps(api, modelID);

    const elementByExpressId = new Map<number, ModelElementInfo>();
    const usedElementIds = new Set<string>();
    const elements: ModelElementInfo[] = [];

    const geomById = new Map<number, SerializedIfcGeometry>();
    const geomLocalBounds = new Map<
      number,
      { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
    >();
    const elemWorldBounds = new Map<
      string,
      { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
    >();
    const groupByElementId = new Map<string, SerializedIfcElementGroup>();

    api.StreamAllMeshes(
      modelID,
      (flatMesh) => {
        const expressID = flatMesh.expressID;
        const geomCount = flatMesh.geometries.size();
        if (geomCount === 0) {
          (flatMesh as { delete?: () => void }).delete?.();
          return;
        }

        let info = elementByExpressId.get(expressID);
        if (!info) {
          info = resolveElementMeta(api, modelID, expressID, spatialMap, metaMaps);
          if (usedElementIds.has(info.id)) {
            info.id = `${info.id}-${expressID}`;
          }
          usedElementIds.add(info.id);
          elementByExpressId.set(expressID, info);
          elements.push(info);
        }

        let elemGroup = groupByElementId.get(info.id);
        if (!elemGroup) {
          elemGroup = {
            elementId: info.id,
            expressId: expressID,
            ifcClass: info.ifcClass,
            level: info.level,
            discipline: info.discipline,
            placements: [],
          };
          groupByElementId.set(info.id, elemGroup);
        }

        for (let i = 0; i < geomCount; i++) {
          const placed = flatMesh.geometries.get(i);
          if (placed.geomType !== GEOM_TRIANGLES) continue;

          let cachedGeom = geomById.get(placed.geometryExpressID);
          if (!cachedGeom) {
            const ifcGeom = api.GetGeometry(modelID, placed.geometryExpressID);
            const vData = api.GetVertexArray(
              ifcGeom.GetVertexData(),
              ifcGeom.GetVertexDataSize()
            );
            const iData = api.GetIndexArray(
              ifcGeom.GetIndexData(),
              ifcGeom.GetIndexDataSize()
            );

            if (vData.length === 0 || iData.length === 0) {
              (ifcGeom as { delete?: () => void }).delete?.();
              continue;
            }

            const vCount = Math.floor(vData.length / 6);
            const positions = new Float32Array(vCount * 3);
            const normals = new Float32Array(vCount * 3);
            let hasNormal = false;
            let lMinX = Infinity;
            let lMinY = Infinity;
            let lMinZ = Infinity;
            let lMaxX = -Infinity;
            let lMaxY = -Infinity;
            let lMaxZ = -Infinity;

            for (let k = 0; k < vCount; k++) {
              const src = k * 6;
              const dst = k * 3;
              const px = vData[src];
              const py = vData[src + 1];
              const pz = vData[src + 2];
              positions[dst] = px;
              positions[dst + 1] = py;
              positions[dst + 2] = pz;
              if (px < lMinX) lMinX = px;
              if (py < lMinY) lMinY = py;
              if (pz < lMinZ) lMinZ = pz;
              if (px > lMaxX) lMaxX = px;
              if (py > lMaxY) lMaxY = py;
              if (pz > lMaxZ) lMaxZ = pz;

              const nx = vData[src + 3];
              const ny = vData[src + 4];
              const nz = vData[src + 5];
              if (nx !== 0 || ny !== 0 || nz !== 0) hasNormal = true;
              normals[dst] = nx;
              normals[dst + 1] = ny;
              normals[dst + 2] = nz;
            }

            const indices = new Uint32Array(iData.length);
            indices.set(iData);

            cachedGeom = {
              geomId: placed.geometryExpressID,
              positions,
              normals,
              indices,
              hasNormal,
            };
            geomById.set(placed.geometryExpressID, cachedGeom);
            if (Number.isFinite(lMinX)) {
              geomLocalBounds.set(placed.geometryExpressID, {
                minX: lMinX,
                minY: lMinY,
                minZ: lMinZ,
                maxX: lMaxX,
                maxY: lMaxY,
                maxZ: lMaxZ,
              });
            }
            (ifcGeom as { delete?: () => void }).delete?.();
          }

          const flatT = Array.from(placed.flatTransformation);
          const lb = geomLocalBounds.get(placed.geometryExpressID);
          if (lb && flatT.length >= 16) {
            let eb = elemWorldBounds.get(info.id);
            if (!eb) {
              eb = {
                minX: Infinity,
                minY: Infinity,
                minZ: Infinity,
                maxX: -Infinity,
                maxY: -Infinity,
                maxZ: -Infinity,
              };
              elemWorldBounds.set(info.id, eb);
            }
            for (let c = 0; c < 8; c++) {
              const cx = c & 1 ? lb.maxX : lb.minX;
              const cy = c & 2 ? lb.maxY : lb.minY;
              const cz = c & 4 ? lb.maxZ : lb.minZ;
              const [wx, wy, wz] = transformPointMat4(flatT, [cx, cy, cz]);
              if (wx < eb.minX) eb.minX = wx;
              if (wy < eb.minY) eb.minY = wy;
              if (wz < eb.minZ) eb.minZ = wz;
              if (wx > eb.maxX) eb.maxX = wx;
              if (wy > eb.maxY) eb.maxY = wy;
              if (wz > eb.maxZ) eb.maxZ = wz;
            }
          }

          const col = placed.color;
          const opacity = col.w <= 0.02 ? 1.0 : Math.min(1, col.w);
          const r = placed.hasColor ? col.x : 0.76;
          const g = placed.hasColor ? col.y : 0.8;
          const b = placed.hasColor ? col.z : 0.85;

          elemGroup.placements.push({
            geomId: placed.geometryExpressID,
            matrix: flatT,
            color: [r, g, b, opacity],
          });
        }

        (flatMesh as { delete?: () => void }).delete?.();
      },
      true
    );

    let mMinX = Infinity;
    let mMinY = Infinity;
    let mMinZ = Infinity;
    let mMaxX = -Infinity;
    let mMaxY = -Infinity;
    let mMaxZ = -Infinity;

    for (const el of elements) {
      const eb = elemWorldBounds.get(el.id);
      if (!eb || !Number.isFinite(eb.minX)) continue;
      const sx = Math.max(0, eb.maxX - eb.minX);
      const sy = Math.max(0, eb.maxY - eb.minY);
      const sz = Math.max(0, eb.maxZ - eb.minZ);
      el.bboxCenter = [
        round3((eb.minX + eb.maxX) * 0.5),
        round3((eb.minY + eb.maxY) * 0.5),
        round3((eb.minZ + eb.maxZ) * 0.5),
      ];
      el.bboxSize = [round3(sx), round3(sy), round3(sz)];
      if (!el.dimensions && (sx > 0 || sy > 0 || sz > 0)) {
        el.dimensions = `${sx.toFixed(2)}m x ${sz.toFixed(2)}m x ${sy.toFixed(2)}m`;
      }

      if (eb.minX < mMinX) mMinX = eb.minX;
      if (eb.minY < mMinY) mMinY = eb.minY;
      if (eb.minZ < mMinZ) mMinZ = eb.minZ;
      if (eb.maxX > mMaxX) mMaxX = eb.maxX;
      if (eb.maxY > mMaxY) mMaxY = eb.maxY;
      if (eb.maxZ > mMaxZ) mMaxZ = eb.maxZ;
    }

    const boundingBox: ModelBoundingBox | undefined = Number.isFinite(mMinX)
      ? {
          min: [round3(mMinX), round3(mMinY), round3(mMinZ)],
          max: [round3(mMaxX), round3(mMaxY), round3(mMaxZ)],
          center: [
            round3((mMinX + mMaxX) * 0.5),
            round3((mMinY + mMaxY) * 0.5),
            round3((mMinZ + mMaxZ) * 0.5),
          ],
          size: [
            round3(Math.max(0, mMaxX - mMinX)),
            round3(Math.max(0, mMaxY - mMinY)),
            round3(Math.max(0, mMaxZ - mMinZ)),
          ],
        }
      : undefined;

    const coordMatrix = api.GetCoordinationMatrix(modelID);
    const gridAxes = extractIfcGridAxes(api, modelID, lengthScale, coordMatrix);

    return {
      elements,
      storeys: spatialMap.storeys,
      gridAxes,
      boundingBox,
      geometries: Array.from(geomById.values()),
      elemGroups: Array.from(groupByElementId.values()),
    };
  } finally {
    api.CloseModel(modelID);
  }
}
