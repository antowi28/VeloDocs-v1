export type SuiteModule = 'plus' | 'generator';

export type ViewerTab = 'split' | 'pdf';

export type DisciplineCode = 'AR' | 'ST' | 'ME' | 'EL' | 'PL' | 'GN';

export type IntegrityStatus = 'VALID' | 'INCOMPLETE' | 'INVALID_MANIFEST' | 'UNLOADED';

export interface Iso19650Meta {
  projectCode?: string;
  originator?: string;
  volume?: string;
  level?: string;
  type?: string;
  role?: DisciplineCode | string;
  number?: string;
  isIsoCompliant: boolean;
}

export type SectionMappingMode = 'grid_corridor' | 'grid_range' | 'bbox';

export interface SectionMappingConfig {
  mode: SectionMappingMode;
  axisId?: string;
  corridorHalfWidth?: number;
  rangeAxisStartId?: string;
  rangeAxisEndId?: string;
  crossAxisStartId?: string;
  crossAxisEndId?: string;
  rangePadding?: number;
  bboxMin?: [number, number, number];
  bboxMax?: [number, number, number];
  yMin?: number;
  yMax?: number;
  containment?: 'intersects' | 'center';
  disciplineFilter?: DisciplineCode | 'ALL';
  ifcClassFilter?: string;
  summaryLabel?: string;
}

export interface ManifestDocument {
  id: string;
  fileName: string;
  relativePath: string;
  title: string;
  discipline: DisciplineCode;
  level: string;
  zone?: string;
  drawingType?: string;
  drawingNumber: string;
  revision: string;
  byteSize: number;
  sha256?: string;
  linkedElementIds: string[];
  matchSource: 'ISO 19650' | 'RegEx Rule' | 'Manual' | 'Section Grid/BBox';
  matchedRuleName?: string;
  sectionFilter?: SectionMappingConfig;
  isoMeta?: Iso19650Meta;
  defaultPage?: number;
}

export interface ModelElementInfo {
  id: string;
  expressId?: number;
  globalId?: string;
  name: string;
  ifcClass: string;
  objectType?: string;
  tag?: string;
  predefinedType?: string;
  description?: string;
  discipline: DisciplineCode;
  level: string;
  storeyName?: string;
  storeyElevation?: number;
  zone: string;
  material?: string;
  dimensions?: string;
  ifcParameters?: Record<string, string | number | boolean>;
  bboxCenter?: [number, number, number];
  bboxSize?: [number, number, number];
  colorHex?: string;
}

export interface MappingRule {
  id: string;
  name: string;
  pattern: string;
  flags: string;
  targetDiscipline?: DisciplineCode;
  targetLevel?: string;
  targetZone?: string;
  targetIfcClasses?: string[];
  targetElementIds: string[];
  sectionBounds?: SectionMappingConfig;
  enabled: boolean;
  priority: number;
}

export interface IfcGridAxisInfo {
  id: string;
  expressId?: number;
  axisTag: string;
  axisType: 'U' | 'V' | 'W';
  sameSense?: boolean;
  /** 3D polyline points in Three.js Y-up meter space matching tessellated model coordinates */
  points: Array<[number, number, number]>;
  gridName?: string;
}

export interface ModelBoundingBox {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
}

export interface ManifestV1 {
  schemaVersion: '1.0.0';
  suite: 'VeloDocs';
  projectName: string;
  projectCode: string;
  generatedAt: string;
  namingStandard: 'ISO-19650' | 'REGEX-HYBRID';
  strictIntegrityCheck: boolean;
  model: {
    fileName: string;
    format: 'GLB' | 'GLTF' | 'IFC' | 'PROCEDURAL_BIM';
    elementCount: number;
    storeys?: Array<{ name: string; elevation?: number }>;
    boundingBox?: ModelBoundingBox;
    gridAxes?: IfcGridAxisInfo[];
    elements: ModelElementInfo[];
  };
  documents: ManifestDocument[];
}

export interface MissingFileDetail {
  id: string;
  fileName: string;
  relativePath: string;
  title: string;
  reason: 'MISSING_FILE' | 'SIZE_MISMATCH' | 'HASH_MISMATCH' | 'EMPTY_FILE';
  expectedBytes?: number;
  actualBytes?: number;
}

export interface IntegrityReport {
  status: IntegrityStatus;
  totalRequired: number;
  foundCount: number;
  missingFiles: MissingFileDetail[];
  verifiedFiles: string[];
  extraPdfFiles: string[];
  checkedAt: string;
  summaryMessage: string;
}

export interface LoadedFileEntry {
  name: string;
  relativePath: string;
  sourcePath?: string;
  size: number;
  type: string;
  bytes: Uint8Array;
  sha256?: string;
}

export type AnnotationTool =
  | 'select'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'cloud'
  | 'freehand'
  | 'text'
  | 'capture3d';

export interface BaseAnnotation {
  id: string;
  docId: string;
  page: number;
  color: string;
  strokeWidth: number;
  createdAt: string;
  author: string;
}

export interface LineAnnotation extends BaseAnnotation {
  kind: 'line' | 'arrow';
  x1: number; // normalized 0..1
  y1: number;
  x2: number;
  y2: number;
}

export interface RectAnnotation extends BaseAnnotation {
  kind: 'rect' | 'cloud';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FreehandAnnotation extends BaseAnnotation {
  kind: 'freehand';
  points: Array<{ x: number; y: number }>;
}

export interface TextAnnotation extends BaseAnnotation {
  kind: 'text';
  x: number;
  y: number;
  text: string;
  fontSize: number; // relative to PDF page height or pt
}

export interface Capture3DAnnotation extends BaseAnnotation {
  kind: 'capture3d';
  x: number;
  y: number;
  w: number;
  h: number;
  dataUrl: string;
  caption: string;
  elementId?: string;
}

export type AnnotationItem =
  | LineAnnotation
  | RectAnnotation
  | FreehandAnnotation
  | TextAnnotation
  | Capture3DAnnotation;

export interface Captured3DSnapshot {
  id: string;
  dataUrl: string;
  caption: string;
  elementId?: string;
  capturedAt: string;
}
