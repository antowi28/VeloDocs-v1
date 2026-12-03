import {
  DisciplineCode,
  IfcGridAxisInfo,
  Iso19650Meta,
  ManifestDocument,
  MappingRule,
  ModelBoundingBox,
  ModelElementInfo,
  SectionMappingConfig,
} from '../types/velodocs';
import { formatIfcClassName } from './ifcClassName';
import { filterElementsBySectionConfig, formatSectionSummaryLabel } from './sectionMapper';

export const DISCIPLINE_LABELS: Record<DisciplineCode, string> = {
  AR: 'Architecture',
  ST: 'Structural',
  ME: 'Mechanical / HVAC',
  EL: 'Electrical',
  PL: 'Plumbing & Fire',
  GN: 'General / Site',
};

export const DEFAULT_MAPPING_RULES: MappingRule[] = [
  {
    id: 'rule-substructure',
    name: 'Pondasi & Substructure (L00 / Pilecap)',
    pattern: '(L00|FDN|FND|PILE|SUB|PONDASI|BASEMENT|B1)',
    flags: 'i',
    targetDiscipline: 'ST',
    targetLevel: 'L00',
    targetElementIds: ['ST-FDN-01', 'ST-COL-L00'],
    enabled: true,
    priority: 1,
  },
  {
    id: 'rule-level1-arch',
    name: 'Denah & Fasad Arsitektur Lantai 1',
    pattern: '(L01|LT1|LANTAI.?1|GF|GROUND|CURTAIN|LOBBY|AR-1)',
    flags: 'i',
    targetDiscipline: 'AR',
    targetLevel: 'L01',
    targetElementIds: ['AR-SLB-L01', 'AR-CW-L01', 'AR-CORE-01'],
    enabled: true,
    priority: 2,
  },
  {
    id: 'rule-level2-struct',
    name: 'Balok, Kolom & Pelat Struktur Lantai 2',
    pattern: '(L02|LT2|LANTAI.?2|BEAM|BALOK|KOLOM|COL|SLAB|ST-2)',
    flags: 'i',
    targetDiscipline: 'ST',
    targetLevel: 'L02',
    targetElementIds: ['ST-COL-L01', 'ST-BM-L02', 'ST-SLB-L02'],
    enabled: true,
    priority: 3,
  },
  {
    id: 'rule-roof-truss',
    name: 'Rangka Atap Baja & Truss (RF)',
    pattern: '(RF|ROOF|ATAP|TRUSS|RANGKA|BAJA)',
    flags: 'i',
    targetDiscipline: 'ST',
    targetLevel: 'RF',
    targetElementIds: ['ST-RF-TRUSS', 'AR-RF-CLAD'],
    enabled: true,
    priority: 4,
  },
  {
    id: 'rule-mep-hvac',
    name: 'Sistem HVAC, Chiller & Ducting (ME)',
    pattern: '(HVAC|CHILLER|AHU|DUCT|MECH|ME-|M-|TATA.?UDARA)',
    flags: 'i',
    targetDiscipline: 'ME',
    targetLevel: 'RF',
    targetElementIds: ['ME-CHLR-RF', 'ME-DUCT-L02'],
    enabled: true,
    priority: 5,
  },
  {
    id: 'rule-electrical',
    name: 'Panel Listrik & Cable Tray (EL)',
    pattern: '(ELEC|EL-|MDP|PANEL|TRAY|LIGHTING|LISTRIK)',
    flags: 'i',
    targetDiscipline: 'EL',
    targetLevel: 'L01',
    targetElementIds: ['EL-MDP-L01', 'EL-TRAY-L02'],
    enabled: true,
    priority: 6,
  },
];

const ROLE_TO_DISCIPLINE: Record<string, DisciplineCode> = {
  A: 'AR',
  AR: 'AR',
  ARC: 'AR',
  S: 'ST',
  ST: 'ST',
  STR: 'ST',
  M: 'ME',
  ME: 'ME',
  MEP: 'ME',
  E: 'EL',
  EL: 'EL',
  ELE: 'EL',
  P: 'PL',
  PL: 'PL',
  PLB: 'PL',
  G: 'GN',
  GN: 'GN',
  GEN: 'GN',
};

/**
 * Parses ISO 19650 naming convention:
 * [Project]-[Originator]-[Volume/System]-[Level/Location]-[Type]-[Role]-[Number]
 * Example: VLD-ARC-Z01-L01-DR-AR-0101.pdf
 */
export function parseIso19650FileName(fileName: string): Iso19650Meta {
  const base = fileName.replace(/\.pdf$/i, '').trim();
  // Strip trailing revision suffixes like _P01, -C02, _RevA
  const cleaned = base.replace(/([_-](Rev|P|C)\d+[A-Z]?)$/i, '');
  const tokens = cleaned.split(/[-_]/).filter(Boolean);

  if (tokens.length >= 6) {
    const [projectCode, originator, volume, levelRaw, type, roleRaw, ...rest] = tokens;
    const roleUpper = roleRaw.toUpperCase();
    const mappedRole = ROLE_TO_DISCIPLINE[roleUpper] || (roleUpper as DisciplineCode);
    const levelNorm = normalizeLevelToken(levelRaw);
    const isValidDiscipline = Object.prototype.hasOwnProperty.call(ROLE_TO_DISCIPLINE, roleUpper);
    const isValidLevel = /^(L\d{2}|B\d|RF|GF|XX|ZZ|ALL)$/i.test(levelNorm);

    if (isValidDiscipline || isValidLevel) {
      return {
        projectCode: projectCode.toUpperCase(),
        originator: originator.toUpperCase(),
        volume: volume.toUpperCase(),
        level: levelNorm,
        type: type.toUpperCase(),
        role: mappedRole,
        number: rest.join('-') || '001',
        isIsoCompliant: true,
      };
    }
  }

  return { isIsoCompliant: false };
}

function normalizeLevelToken(token: string): string {
  const upper = token.toUpperCase();
  if (upper === '00' || upper === 'GF' || upper === 'L0') return 'L00';
  if (upper === '01' || upper === 'L1') return 'L01';
  if (upper === '02' || upper === 'L2') return 'L02';
  if (upper === 'ROOF' || upper === 'R01') return 'RF';
  return upper;
}

export function extractRevision(fileName: string): string {
  const match = fileName.match(/[_-]((?:Rev|P|C)\d+[A-Z]?)\.pdf$/i);
  return match ? match[1].toUpperCase() : 'P01';
}

export function cleanDrawingTitle(fileName: string): string {
  const withoutExt = fileName.replace(/\.pdf$/i, '');
  return withoutExt.replace(/[_-]+/g, ' ').trim();
}

export const COMMON_IFC_CLASSES: string[] = [
  'IfcWall',
  'IfcWallStandardCase',
  'IfcCurtainWall',
  'IfcSlab',
  'IfcBeam',
  'IfcColumn',
  'IfcDoor',
  'IfcWindow',
  'IfcRoof',
  'IfcStair',
  'IfcStairFlight',
  'IfcRailing',
  'IfcFooting',
  'IfcPile',
  'IfcMember',
  'IfcPlate',
  'IfcDuctSegment',
  'IfcPipeSegment',
  'IfcElectricDistributionBoard',
  'IfcLightFixture',
  'IfcChiller',
  'IfcCovering',
  'IfcBuildingElementProxy',
];

export function normalizeStoreyToken(raw: string): string | null {
  const u = raw.trim().toUpperCase();
  if (!u) return null;
  if (/(B2|BASEMENT\s*2|BSMT\s*2)/.test(u)) return 'B2';
  if (/(B1|BASEMENT\s*1|BASEMENT|BSMT)/.test(u)) return 'B1';
  if (/(L00|LEVEL\s*0\b|GROUND|\bGF\b|LT\.?\s*0\b|LANTAI\s*DASAR|DASAR|FOUNDATION|PONDASI)/.test(u)) {
    return 'L00';
  }
  if (/(ROOF|ATAP|\bRF\b)/.test(u)) return 'RF';
  const lvlMatch =
    u.match(/(?:LEVEL|FLOOR|LANTAI|LT\.?|FL|STOREY|L)\s*[-_.]?\s*0?(\d{1,2})\b/) ||
    u.match(/^0?(\d{1,2})\s*(?:ST|ND|RD|TH)?\s*[-_.]?\s*(?:LEVEL|FLOOR|LANTAI|LT|FL|STOREY)\b/) ||
    u.match(/^0?(\d{1,2})$/);
  if (lvlMatch) {
    const num = parseInt(lvlMatch[1], 10);
    if (num === 0) return 'L00';
    return `L${String(num).padStart(2, '0')}`;
  }
  return null;
}

export function elementMatchesTargetLevel(el: ModelElementInfo, targetLevel?: string): boolean {
  if (!targetLevel || targetLevel === 'ALL' || targetLevel === 'XX' || targetLevel === 'ZZ') {
    return true;
  }
  const tUpper = targetLevel.trim().toUpperCase();
  const elLevelUpper = (el.level || '').trim().toUpperCase();
  const elStoreyUpper = (el.storeyName || '').trim().toUpperCase();

  if (elLevelUpper === tUpper || (elStoreyUpper && elStoreyUpper === tUpper)) {
    return true;
  }

  // Canonical code matching (e.g. ISO 19650 'L02' matching IFC storey 'Level 2' or 'Lantai 2')
  if (/^(?:L\d{2}|B\d|RF|GF)$/i.test(tUpper)) {
    const normTarget = normalizeStoreyToken(tUpper);
    const normEl = normalizeStoreyToken(el.storeyName || el.level || '');
    if (normTarget && normEl && normTarget === normEl) {
      return true;
    }
  }
  return false;
}

interface IndexedElement {
  el: ModelElementInfo;
  levelUpper: string;
  storeyUpper: string;
  normalizedLevel: string | null;
  zoneUpper: string;
  zoneHaystackUpper: string;
  ifcClassUpper: string;
}

const CANONICAL_LEVEL_PATTERN = /^(?:L\d{2}|B\d|RF|GF)$/i;

function indexedElementMatchesLevel(
  idx: IndexedElement,
  targetUpper: string | null,
  normalizedTarget: string | null
): boolean {
  if (!targetUpper || targetUpper === 'ALL' || targetUpper === 'XX' || targetUpper === 'ZZ') {
    return true;
  }
  if (
    idx.levelUpper === targetUpper ||
    (idx.storeyUpper && idx.storeyUpper === targetUpper)
  ) {
    return true;
  }
  return Boolean(normalizedTarget && idx.normalizedLevel && normalizedTarget === idx.normalizedLevel);
}

function indexedElementMatchesZone(idx: IndexedElement, zoneUpper: string | null): boolean {
  if (!zoneUpper || zoneUpper === 'ALL' || zoneUpper === 'XX' || zoneUpper === 'ZZ') return true;
  if (idx.zoneUpper === zoneUpper) return true;
  return idx.zoneHaystackUpper.includes(zoneUpper);
}

function ifcClassMatchesUpperList(elClassUpper: string, targetClassesUpper?: string[]): boolean {
  if (!targetClassesUpper || targetClassesUpper.length === 0) return true;
  for (let i = 0; i < targetClassesUpper.length; i++) {
    const t = targetClassesUpper[i];
    if (!t || t === '*' || t === 'ALL') return true;
    if (elClassUpper === t) return true;
    if (t === 'IFCWALL' && elClassUpper === 'IFCWALLSTANDARDCASE') return true;
    if (t === 'IFCSTAIR' && elClassUpper === 'IFCSTAIRFLIGHT') return true;
    if (t === 'IFCRAMP' && elClassUpper === 'IFCRAMPFLIGHT') return true;
  }
  return false;
}

export function autoMapDocumentsToElements(
  files: Array<{ name: string; relativePath: string; size: number; sha256?: string }>,
  elements: ModelElementInfo[],
  rules: MappingRule[],
  useIso19650: boolean,
  gridAxes: IfcGridAxisInfo[] = [],
  modelBoundingBox?: ModelBoundingBox
): ManifestDocument[] {
  // 1. Pre-index all BIM elements once (O(E)) instead of re-computing inside every PDF x Rule pair
  const elementById = new Map<string, ModelElementInfo>();
  const indexedElements: IndexedElement[] = new Array(elements.length);
  const byDiscipline = new Map<DisciplineCode, IndexedElement[]>();

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    elementById.set(el.id, el);
    const hayParts = [
      el.zone,
      el.storeyName,
      el.name,
      el.objectType,
      el.tag,
      ...(el.ifcParameters ? Object.values(el.ifcParameters).map(String) : []),
    ];
    const idxItem: IndexedElement = {
      el,
      levelUpper: (el.level || '').trim().toUpperCase(),
      storeyUpper: (el.storeyName || '').trim().toUpperCase(),
      normalizedLevel: normalizeStoreyToken(el.storeyName || el.level || ''),
      zoneUpper: (el.zone || '').toUpperCase(),
      zoneHaystackUpper: hayParts.filter(Boolean).join(' ').toUpperCase(),
      ifcClassUpper: el.ifcClass.toUpperCase(),
    };
    indexedElements[i] = idxItem;
    let bucket = byDiscipline.get(el.discipline);
    if (!bucket) {
      bucket = [];
      byDiscipline.set(el.discipline, bucket);
    }
    bucket.push(idxItem);
  }

  // 2. Pre-compile RegEx patterns and normalize targets once per enabled rule
  const compiledRules = [...rules]
    .filter((r) => r.enabled && r.pattern.trim().length > 0)
    .sort((a, b) => a.priority - b.priority)
    .flatMap((rule) => {
      try {
        const regex = new RegExp(rule.pattern, rule.flags || 'i');
        const targetLevelUpper = rule.targetLevel ? rule.targetLevel.trim().toUpperCase() : null;
        const normalizedRuleLevel =
          targetLevelUpper && CANONICAL_LEVEL_PATTERN.test(targetLevelUpper)
            ? normalizeStoreyToken(targetLevelUpper)
            : null;
        const targetZoneUpper =
          rule.targetZone && rule.targetZone !== 'ALL'
            ? rule.targetZone.trim().toUpperCase()
            : null;
        const targetClassesUpper = rule.targetIfcClasses
          ?.map((c) => c.trim().toUpperCase())
          .filter(Boolean);
        const validTargetIds = rule.targetElementIds.filter((id) => elementById.has(id));
        const candidatePool = rule.targetDiscipline
          ? byDiscipline.get(rule.targetDiscipline) || []
          : indexedElements;

        let sectionMatchedSet: Set<string> | undefined;
        let resolvedSectionConfig: SectionMappingConfig | undefined;
        if (rule.sectionBounds) {
          const sectionRes = filterElementsBySectionConfig(
            elements,
            rule.sectionBounds,
            gridAxes,
            modelBoundingBox
          );
          sectionMatchedSet = new Set(sectionRes.matchedIds);
          resolvedSectionConfig = {
            ...rule.sectionBounds,
            summaryLabel:
              rule.sectionBounds.summaryLabel ||
              formatSectionSummaryLabel(rule.sectionBounds, gridAxes),
          };
        }

        return [
          {
            rule,
            regex,
            targetLevelUpper,
            normalizedRuleLevel,
            targetZoneUpper,
            targetClassesUpper,
            validTargetIds,
            candidatePool,
            sectionMatchedSet,
            resolvedSectionConfig,
          },
        ];
      } catch {
        return [];
      }
    });

  // Cache zone existence checks per normalized zone string across files
  const zonePresenceCache = new Map<string, boolean>();
  const hasZoneMatchInModel = (zoneUpper: string): boolean => {
    const cached = zonePresenceCache.get(zoneUpper);
    if (cached !== undefined) return cached;
    const found = indexedElements.some((idx) => indexedElementMatchesZone(idx, zoneUpper));
    zonePresenceCache.set(zoneUpper, found);
    return found;
  };

  return files.map((file, index) => {
    const isoMeta = useIso19650 ? parseIso19650FileName(file.name) : { isIsoCompliant: false };
    const linkedSet = new Set<string>();
    let discipline: DisciplineCode = 'GN';
    let level = 'ALL';
    let zone: string | undefined;
    let matchSource: ManifestDocument['matchSource'] = 'Manual';
    let matchedRuleName: string | undefined;
    let activeSectionFilter: SectionMappingConfig | undefined;
    const sectionBoundIds = new Set<string>();

    if (isoMeta.isIsoCompliant) {
      matchSource = 'ISO 19650';
      discipline =
        isoMeta.role && DISCIPLINE_LABELS[isoMeta.role as DisciplineCode]
          ? (isoMeta.role as DisciplineCode)
          : 'GN';
      level = isoMeta.level || 'ALL';
      zone = isoMeta.volume;

      const isoLevelUpper = level.trim().toUpperCase();
      const isoNormLevel = CANONICAL_LEVEL_PATTERN.test(isoLevelUpper)
        ? normalizeStoreyToken(isoLevelUpper)
        : null;
      const zoneUpper = zone ? zone.trim().toUpperCase() : null;
      const anyZoneMatchInModel =
        zoneUpper && zoneUpper !== 'ALL' && zoneUpper !== 'XX' && zoneUpper !== 'ZZ'
          ? hasZoneMatchInModel(zoneUpper)
          : false;

      const discPool =
        discipline === 'GN' ? indexedElements : byDiscipline.get(discipline) || [];

      for (let i = 0; i < discPool.length; i++) {
        const idx = discPool[i];
        if (
          indexedElementMatchesLevel(idx, isoLevelUpper, isoNormLevel) &&
          (!anyZoneMatchInModel || indexedElementMatchesZone(idx, zoneUpper))
        ) {
          linkedSet.add(idx.el.id);
        }
      }

      // Fallback: if no element matched level + discipline (+ zone), match discipline alone
      if (linkedSet.size === 0) {
        for (let i = 0; i < discPool.length; i++) {
          linkedSet.add(discPool[i].el.id);
        }
      } else {
        // Reflect the actual IfcBuildingStorey name from the uploaded IFC when unambiguous
        const matchedStoreys = new Set<string>();
        for (const id of linkedSet) {
          const el = elementById.get(id);
          if (el) matchedStoreys.add(el.storeyName || el.level);
        }
        if (matchedStoreys.size === 1) {
          level = Array.from(matchedStoreys)[0];
        }
      }
    }

    // Apply pre-compiled RegEx rules either when not ISO compliant or to enrich/bound links
    for (let r = 0; r < compiledRules.length; r++) {
      const cr = compiledRules[r];
      const { rule } = cr;
      if (cr.regex.test(file.name) || cr.regex.test(file.relativePath)) {
        const hasSectionBounds = Boolean(cr.sectionMatchedSet && cr.resolvedSectionConfig);
        if (!isoMeta.isIsoCompliant || hasSectionBounds) {
          matchSource = hasSectionBounds ? 'Section Grid/BBox' : 'RegEx Rule';
          matchedRuleName =
            isoMeta.isIsoCompliant && hasSectionBounds ? `ISO + ${rule.name}` : rule.name;
          if (rule.targetDiscipline) discipline = rule.targetDiscipline;
          if (rule.targetLevel) level = rule.targetLevel;
          if (rule.targetZone && rule.targetZone !== 'ALL') zone = rule.targetZone;
        } else if (!matchedRuleName) {
          matchedRuleName = `ISO + ${rule.name}`;
        }

        if (hasSectionBounds && cr.resolvedSectionConfig) {
          activeSectionFilter = cr.resolvedSectionConfig;
          for (let t = 0; t < cr.validTargetIds.length; t++) {
            sectionBoundIds.add(cr.validTargetIds[t]);
          }
          const pool = cr.candidatePool;
          for (let i = 0; i < pool.length; i++) {
            const idx = pool[i];
            if (
              cr.sectionMatchedSet!.has(idx.el.id) &&
              indexedElementMatchesLevel(idx, cr.targetLevelUpper, cr.normalizedRuleLevel) &&
              indexedElementMatchesZone(idx, cr.targetZoneUpper) &&
              ifcClassMatchesUpperList(idx.ifcClassUpper, cr.targetClassesUpper)
            ) {
              sectionBoundIds.add(idx.el.id);
            }
          }
        } else {
          for (let t = 0; t < cr.validTargetIds.length; t++) {
            linkedSet.add(cr.validTargetIds[t]);
          }

          const pool = cr.candidatePool;
          for (let i = 0; i < pool.length; i++) {
            const idx = pool[i];
            if (
              indexedElementMatchesLevel(idx, cr.targetLevelUpper, cr.normalizedRuleLevel) &&
              indexedElementMatchesZone(idx, cr.targetZoneUpper) &&
              ifcClassMatchesUpperList(idx.ifcClassUpper, cr.targetClassesUpper)
            ) {
              linkedSet.add(idx.el.id);
            }
          }
        }
      }
    }

    const finalLinkedIds = activeSectionFilter
      ? Array.from(sectionBoundIds)
      : Array.from(linkedSet);

    const baseDrawingNumber = isoMeta.isIsoCompliant
      ? `${isoMeta.role || discipline}-${isoMeta.level || level}-${isoMeta.number || String(index + 1).padStart(3, '0')}`
      : `${discipline}-${String(index + 1).padStart(3, '0')}`;

    return {
      id: `doc-${index + 1}-${file.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`,
      fileName: file.name,
      relativePath: file.relativePath || file.name,
      title: cleanDrawingTitle(file.name),
      discipline,
      level,
      zone,
      drawingType: isoMeta.type || (activeSectionFilter ? 'Section' : undefined),
      drawingNumber: baseDrawingNumber,
      revision: extractRevision(file.name),
      byteSize: file.size,
      sha256: file.sha256,
      linkedElementIds: finalLinkedIds,
      matchSource,
      matchedRuleName,
      sectionFilter: activeSectionFilter,
      isoMeta: isoMeta.isIsoCompliant ? isoMeta : undefined,
      defaultPage: 1,
    };
  });
}

/**
 * Offline IFC STEP ASCII parser to extract real BIM entities (IFCWALL, IFCCOLUMN, IFCBEAM, IFCSLAB,
 * IFCROOF, IFCDOOR, IFCCURTAINWALL, IFCMEMBER, MEP/HVAC/PLUMBING, etc.) and storey levels.
 */
export function parseIfcStepText(ifcText: string): ModelElementInfo[] {
  // Normalize STEP statements across line breaks
  const statements = ifcText
    .replace(/\r?\n/g, ' ')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('#'));

  const storeyInfoByStepId = new Map<
    string,
    { level: string; rawName: string; elevation?: number }
  >();
  const elementLevelByStepId = new Map<string, string>();
  const elementStoreyNameByStepId = new Map<string, string>();
  const elementStoreyElevByStepId = new Map<string, number>();

  // Pass 1: Extract IFCBUILDINGSTOREY definitions (preserving exact Name & Elevation)
  const storeyRegex = /^#(\d+)\s*=\s*IFCBUILDINGSTOREY\s*\((.*)\)$/i;
  for (const stmt of statements) {
    const m = stmt.match(storeyRegex);
    if (!m) continue;
    const [, stepId, params] = m;
    const strings = Array.from(params.matchAll(/'([^']*)'/g)).map((x) => x[1]);
    const storeyLabel = strings[1] || strings[3] || strings[0] || `Storey #${stepId}`;
    const elevMatch = params.match(/,\s*([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s*$/);
    const elevation = elevMatch ? parseFloat(elevMatch[1]) : undefined;
    storeyInfoByStepId.set(`#${stepId}`, {
      level: storeyLabel,
      rawName: storeyLabel,
      elevation: Number.isFinite(elevation) ? elevation : undefined,
    });
  }

  // Pass 2: Extract IFCRELCONTAINEDINSPATIALSTRUCTURE(#id, ..., (#elem1, #elem2), #storeyId)
  const relRegex = /^#\d+\s*=\s*IFCRELCONTAINEDINSPATIALSTRUCTURE\s*\((.*)\)$/i;
  for (const stmt of statements) {
    const m = stmt.match(relRegex);
    if (!m) continue;
    const params = m[1];
    const listMatch = params.match(/\(([^()]+)\)\s*,\s*(#\d+)\s*$/);
    if (!listMatch) continue;
    const [, elemListRaw, containerId] = listMatch;
    const storeyInfo = storeyInfoByStepId.get(containerId);
    if (!storeyInfo) continue;
    const refs = elemListRaw.match(/#\d+/g) || [];
    for (const ref of refs) {
      elementLevelByStepId.set(ref, storeyInfo.level);
      elementStoreyNameByStepId.set(ref, storeyInfo.rawName);
      if (storeyInfo.elevation !== undefined) {
        elementStoreyElevByStepId.set(ref, storeyInfo.elevation);
      }
    }
  }

  // Pass 3: Extract BIM building product entities
  const entityRegex =
    /^#(\d+)\s*=\s*(IFC(?:WALL|WALLSTANDARDCASE|CURTAINWALL|COLUMN|BEAM|SLAB|ROOF|MEMBER|PLATE|DOOR|WINDOW|STAIR|STAIRFLIGHT|RAMP|RAMPFLIGHT|RAILING|COVERING|DUCTSEGMENT|DUCTFITTING|PIPESEGMENT|PIPEFITTING|PIPE|FLOWTERMINAL|FLOWSEGMENT|FLOWFITTING|FLOWCONTROLLER|EQUIPMENTELEMENT|EQUIPMENT|ELECTRICAPPLIANCE|ELECTRICDISTRIBUTIONBOARD|LIGHTFIXTURE|CHILLER|BOILER|FAN|PUMP|FOOTING|PILE|BUILDINGELEMENTPROXY|FURNISHINGELEMENT)[A-Z0-9_]*)\s*\((.*)\)$/i;

  const classToDiscipline = (cls: string): DisciplineCode => {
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
  };

  const elements: ModelElementInfo[] = [];
  const usedIds = new Set<string>();

  for (const stmt of statements) {
    const match = stmt.match(entityRegex);
    if (!match) continue;
    const [, stepIdStr, rawClass, paramsRaw] = match;
    const expressId = parseInt(stepIdStr, 10);
    const ifcClass = formatIfcClassName(rawClass);
    const strings = Array.from(paramsRaw.matchAll(/'([^']*)'/g)).map((m) => m[1]);
    const guid = strings[0] || '';
    const name = strings[1] || `${ifcClass} #${stepIdStr}`;
    const objectType = strings[3] || undefined;
    const tag = strings[4] || undefined;
    const disc = classToDiscipline(ifcClass);

    const mappedLevel = elementLevelByStepId.get(`#${stepIdStr}`);
    const storeyName = elementStoreyNameByStepId.get(`#${stepIdStr}`);
    const storeyElevation = elementStoreyElevByStepId.get(`#${stepIdStr}`);
    const level =
      mappedLevel ||
      storeyName ||
      normalizeStoreyToken(`${name} ${strings.slice(1).join(' ')}`) ||
      'Unassigned';

    let id = guid || `#${stepIdStr}`;
    if (usedIds.has(id)) {
      id = `${id}-${stepIdStr}`;
    }
    usedIds.add(id);

    elements.push({
      id,
      expressId,
      globalId: guid || undefined,
      name,
      ifcClass,
      objectType,
      tag,
      discipline: disc,
      level,
      storeyName,
      storeyElevation,
      zone: 'Z01',
    });

    if (elements.length >= 100000) break;
  }

  return elements;
}

/**
 * Offline IFC STEP ASCII fallback extractor for IFCGRID / IFCGRIDAXIS / IFCPOLYLINE.
 */
export function extractIfcGridAxesFromStep(ifcText: string): IfcGridAxisInfo[] {
  const statements = ifcText
    .replace(/\r?\n/g, ' ')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('#'));

  let lengthScale = 1;
  const pointsById = new Map<string, [number, number, number]>();
  const polylinesById = new Map<string, string[]>();
  const axisById = new Map<string, { tag: string; curveRef: string; sameSense: boolean }>();
  const gridEntries: Array<{
    name?: string;
    uRefs: string[];
    vRefs: string[];
    wRefs: string[];
  }> = [];

  for (const stmt of statements) {
    if (/IFCSIUNIT\s*\(.*\.LENGTHUNIT\./i.test(stmt)) {
      if (/\.MILLI\./i.test(stmt)) lengthScale = 0.001;
      else if (/\.CENTI\./i.test(stmt)) lengthScale = 0.01;
      else if (/\.DECI\./i.test(stmt)) lengthScale = 0.1;
      continue;
    }

    const ptMatch = stmt.match(/^#(\d+)\s*=\s*IFCCARTESIANPOINT\s*\(\s*\(([^)]+)\)\s*\)$/i);
    if (ptMatch) {
      const nums = ptMatch[2]
        .split(',')
        .map((n) => parseFloat(n.trim()))
        .filter((n) => Number.isFinite(n));
      if (nums.length >= 2) {
        pointsById.set(`#${ptMatch[1]}`, [nums[0], nums[1], nums[2] ?? 0]);
      }
      continue;
    }

    const polyMatch = stmt.match(/^#(\d+)\s*=\s*IFCPOLYLINE\s*\(\s*\(([^)]+)\)\s*\)$/i);
    if (polyMatch) {
      const refs = polyMatch[2].match(/#\d+/g) || [];
      if (refs.length >= 2) {
        polylinesById.set(`#${polyMatch[1]}`, refs);
      }
      continue;
    }

    const trimMatch = stmt.match(
      /^#(\d+)\s*=\s*IFCTRIMMEDCURVE\s*\(\s*#\d+\s*,\s*\(\s*(#\d+)\s*\)\s*,\s*\(\s*(#\d+)\s*\)/i
    );
    if (trimMatch) {
      polylinesById.set(`#${trimMatch[1]}`, [trimMatch[2], trimMatch[3]]);
      continue;
    }

    const axisMatch = stmt.match(
      /^#(\d+)\s*=\s*IFCGRIDAXIS\s*\(\s*'([^']*)'\s*,\s*(#\d+)\s*,\s*(\.[TF]\.)\s*\)$/i
    );
    if (axisMatch) {
      axisById.set(`#${axisMatch[1]}`, {
        tag: axisMatch[2] || axisMatch[1],
        curveRef: axisMatch[3],
        sameSense: axisMatch[4].toUpperCase() === '.T.',
      });
      continue;
    }

    const gridMatch = stmt.match(/^#(\d+)\s*=\s*IFCGRID\s*\((.*)\)$/i);
    if (gridMatch) {
      const params = gridMatch[2];
      const strList = Array.from(params.matchAll(/'([^']*)'/g)).map((m) => m[1]);
      const name = strList[1] || undefined;
      const refGroups = Array.from(params.matchAll(/\(([^()]*#\d+[^()]*)\)/g)).map(
        (m) => m[1].match(/#\d+/g) || []
      );
      gridEntries.push({
        name,
        uRefs: refGroups[0] || [],
        vRefs: refGroups[1] || [],
        wRefs: refGroups[2] || [],
      });
    }
  }

  const out: IfcGridAxisInfo[] = [];
  const seen = new Set<string>();
  const push = (ref: string, axisType: 'U' | 'V' | 'W', gridName?: string) => {
    if (seen.has(ref)) return;
    seen.add(ref);
    const axis = axisById.get(ref);
    if (!axis) return;
    const ptRefs = polylinesById.get(axis.curveRef);
    if (!ptRefs || ptRefs.length < 2) return;
    const pts = ptRefs
      .map((r) => pointsById.get(r))
      .filter((p): p is [number, number, number] => Boolean(p))
      .map(
        ([x, y, z]) =>
          [
            Math.round(x * lengthScale * 1000) / 1000,
            Math.round(z * lengthScale * 1000) / 1000,
            Math.round(-y * lengthScale * 1000) / 1000,
          ] as [number, number, number]
      );
    if (pts.length < 2) return;
    out.push({
      id: `grid-${axisType}-${ref.slice(1)}`,
      expressId: parseInt(ref.slice(1), 10),
      axisTag: axis.tag,
      axisType,
      sameSense: axis.sameSense,
      points: pts,
      gridName,
    });
  };

  for (const g of gridEntries) {
    g.uRefs.forEach((r) => push(r, 'U', g.name));
    g.vRefs.forEach((r) => push(r, 'V', g.name));
    g.wRefs.forEach((r) => push(r, 'W', g.name));
  }
  for (const ref of axisById.keys()) {
    push(ref, 'U');
  }

  return out;
}

