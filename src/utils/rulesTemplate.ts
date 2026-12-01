import {
  DisciplineCode,
  MappingRule,
  SectionMappingConfig,
} from '../types/velodocs';

export interface RegExRulesTemplateV1 {
  schemaVersion: '1.0.0';
  suite: 'VeloDocs';
  kind: 'REGEX_MAPPING_RULES_TEMPLATE';
  templateName: string;
  companyCode?: string;
  exportedAt: string;
  rules: MappingRule[];
}

export interface ParsedRulesTemplateResult {
  templateName: string;
  companyCode?: string;
  rules: MappingRule[];
  skippedCount: number;
}

const VALID_DISCIPLINES = new Set<DisciplineCode>(['AR', 'ST', 'ME', 'EL', 'PL', 'GN']);

function sanitizeStringArray(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const list = val
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

function sanitizeNumberTuple3(val: unknown): [number, number, number] | undefined {
  if (!Array.isArray(val) || val.length < 3) return undefined;
  const a = Number(val[0]);
  const b = Number(val[1]);
  const c = Number(val[2]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return undefined;
  return [a, b, c];
}

function sanitizeSectionBounds(raw: unknown): SectionMappingConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const mode = obj.mode;
  if (mode !== 'grid_corridor' && mode !== 'grid_range' && mode !== 'bbox') {
    return undefined;
  }

  const out: SectionMappingConfig = { mode };
  if (typeof obj.axisId === 'string' && obj.axisId.trim()) out.axisId = obj.axisId.trim();
  if (typeof obj.corridorHalfWidth === 'number' && Number.isFinite(obj.corridorHalfWidth)) {
    out.corridorHalfWidth = Math.max(0.05, obj.corridorHalfWidth);
  }
  if (typeof obj.rangeAxisStartId === 'string' && obj.rangeAxisStartId.trim()) {
    out.rangeAxisStartId = obj.rangeAxisStartId.trim();
  }
  if (typeof obj.rangeAxisEndId === 'string' && obj.rangeAxisEndId.trim()) {
    out.rangeAxisEndId = obj.rangeAxisEndId.trim();
  }
  if (typeof obj.crossAxisStartId === 'string' && obj.crossAxisStartId.trim()) {
    out.crossAxisStartId = obj.crossAxisStartId.trim();
  }
  if (typeof obj.crossAxisEndId === 'string' && obj.crossAxisEndId.trim()) {
    out.crossAxisEndId = obj.crossAxisEndId.trim();
  }
  if (typeof obj.rangePadding === 'number' && Number.isFinite(obj.rangePadding)) {
    out.rangePadding = Math.max(0, obj.rangePadding);
  }
  const bboxMin = sanitizeNumberTuple3(obj.bboxMin);
  const bboxMax = sanitizeNumberTuple3(obj.bboxMax);
  if (bboxMin) out.bboxMin = bboxMin;
  if (bboxMax) out.bboxMax = bboxMax;
  if (typeof obj.yMin === 'number' && Number.isFinite(obj.yMin)) out.yMin = obj.yMin;
  if (typeof obj.yMax === 'number' && Number.isFinite(obj.yMax)) out.yMax = obj.yMax;
  if (obj.containment === 'intersects' || obj.containment === 'center') {
    out.containment = obj.containment;
  }
  if (
    obj.disciplineFilter === 'ALL' ||
    (typeof obj.disciplineFilter === 'string' &&
      VALID_DISCIPLINES.has(obj.disciplineFilter as DisciplineCode))
  ) {
    out.disciplineFilter = obj.disciplineFilter as DisciplineCode | 'ALL';
  }
  if (typeof obj.ifcClassFilter === 'string' && obj.ifcClassFilter.trim()) {
    out.ifcClassFilter = obj.ifcClassFilter.trim();
  }
  if (typeof obj.summaryLabel === 'string' && obj.summaryLabel.trim()) {
    out.summaryLabel = obj.summaryLabel.trim();
  }
  return out;
}

function normalizeSingleRule(raw: unknown, fallbackIndex: number): MappingRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const pattern = typeof obj.pattern === 'string' ? obj.pattern.trim() : '';
  if (!name || !pattern) return null;

  const rawFlags = typeof obj.flags === 'string' && obj.flags.trim() ? obj.flags.trim() : 'i';
  const safeFlags = rawFlags.replace(/[^gimsuy]/g, '') || 'i';

  // Ensure pattern compiles as a valid RegExp
  try {
    new RegExp(pattern, safeFlags);
  } catch {
    return null;
  }

  const discRaw =
    typeof obj.targetDiscipline === 'string'
      ? (obj.targetDiscipline.trim().toUpperCase() as DisciplineCode)
      : undefined;
  const targetDiscipline = discRaw && VALID_DISCIPLINES.has(discRaw) ? discRaw : undefined;

  const targetLevel =
    typeof obj.targetLevel === 'string' && obj.targetLevel.trim()
      ? obj.targetLevel.trim()
      : undefined;

  const targetZone =
    typeof obj.targetZone === 'string' && obj.targetZone.trim()
      ? obj.targetZone.trim().toUpperCase()
      : undefined;

  const targetIfcClasses = sanitizeStringArray(obj.targetIfcClasses);
  const targetElementIds = sanitizeStringArray(obj.targetElementIds) || [];
  const sectionBounds = sanitizeSectionBounds(obj.sectionBounds);

  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `rule-tpl-${Date.now()}-${fallbackIndex}`;

  const priority =
    typeof obj.priority === 'number' && Number.isFinite(obj.priority)
      ? obj.priority
      : fallbackIndex + 1;

  return {
    id,
    name,
    pattern,
    flags: safeFlags,
    targetDiscipline,
    targetLevel,
    targetZone,
    targetIfcClasses,
    targetElementIds,
    sectionBounds,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    priority,
  };
}

export function serializeRulesTemplate(
  rules: MappingRule[],
  meta: { templateName?: string; companyCode?: string } = {}
): string {
  const payload: RegExRulesTemplateV1 = {
    schemaVersion: '1.0.0',
    suite: 'VeloDocs',
    kind: 'REGEX_MAPPING_RULES_TEMPLATE',
    templateName:
      meta.templateName?.trim() ||
      `Template Aturan ${meta.companyCode?.trim() || 'Perusahaan'}`,
    companyCode: meta.companyCode?.trim() || undefined,
    exportedAt: new Date().toISOString(),
    rules: rules.map((r, idx) => ({
      ...r,
      priority: idx + 1,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseRulesTemplateJson(
  jsonText: string,
  fallbackName = 'Template Perusahaan'
): ParsedRulesTemplateResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('File template bukan format JSON yang valid.');
  }

  let rawRules: unknown[] | null = null;
  let templateName = fallbackName.replace(/\.json$/i, '');
  let companyCode: string | undefined;

  if (Array.isArray(parsed)) {
    rawRules = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.rules)) {
      rawRules = obj.rules;
      if (typeof obj.templateName === 'string' && obj.templateName.trim()) {
        templateName = obj.templateName.trim();
      }
      if (typeof obj.companyCode === 'string' && obj.companyCode.trim()) {
        companyCode = obj.companyCode.trim();
      }
    }
  }

  if (!rawRules) {
    throw new Error(
      'Struktur template tidak dikenali. Pastikan file JSON memiliki daftar "rules" VeloDocs.'
    );
  }

  const validRules: MappingRule[] = [];
  let skippedCount = 0;

  for (let i = 0; i < rawRules.length; i++) {
    const normalized = normalizeSingleRule(rawRules[i], i);
    if (normalized) {
      validRules.push(normalized);
    } else {
      skippedCount++;
    }
  }

  if (validRules.length === 0) {
    throw new Error('Tidak ditemukan aturan kata kunci / RegEx yang valid di dalam file template.');
  }

  return {
    templateName,
    companyCode,
    rules: validRules.map((r, idx) => ({ ...r, priority: idx + 1 })),
    skippedCount,
  };
}

export function mergeRulesLists(
  existingRules: MappingRule[],
  incomingRules: MappingRule[]
): { merged: MappingRule[]; addedCount: number; updatedCount: number } {
  const existingIds = new Set(existingRules.map((r) => r.id));
  const result = existingRules.map((r) => ({ ...r }));
  let addedCount = 0;
  let updatedCount = 0;

  for (const incoming of incomingRules) {
    // Match by exact id or case-insensitive rule name
    const incomingNameLower = incoming.name.trim().toLowerCase();
    const matchIdx = result.findIndex(
      (r) =>
        r.id === incoming.id ||
        r.name.trim().toLowerCase() === incomingNameLower
    );

    if (matchIdx >= 0) {
      result[matchIdx] = {
        ...incoming,
        id: result[matchIdx].id,
      };
      updatedCount++;
    } else {
      let uniqueId = incoming.id;
      let suffix = 1;
      while (existingIds.has(uniqueId)) {
        uniqueId = `${incoming.id}-${suffix++}`;
      }
      existingIds.add(uniqueId);
      result.push({
        ...incoming,
        id: uniqueId,
      });
      addedCount++;
    }
  }

  return {
    merged: result.map((r, idx) => ({ ...r, priority: idx + 1 })),
    addedCount,
    updatedCount,
  };
}
