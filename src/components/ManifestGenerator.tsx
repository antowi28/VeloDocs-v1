import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Download,
  FileText,
  FolderArchive,
  FolderOpen,
  Play,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DisciplineCode,
  IfcGridAxisInfo,
  LoadedFileEntry,
  ManifestDocument,
  ManifestV1,
  MappingRule,
  ModelBoundingBox,
  ModelElementInfo,
  SectionMappingConfig,
  SectionMappingMode,
} from '../types/velodocs';
import { computeSha256Hex, mapWithConcurrency } from '../utils/integrity';
import { buildEmbeddedGlbBytes } from '../utils/glbBuilder';
import { extractIfcModelData, IfcStoreyInfo } from '../utils/ifcLoader';
import {
  exportDeliverableZipDual,
  exportMonolithHtmlDual,
  isTauriRuntime,
  openTextFileNative,
  saveBinaryFileDual,
} from '../utils/platformExport';
import {
  autoMapDocumentsToElements,
  COMMON_IFC_CLASSES,
  DISCIPLINE_LABELS,
  extractIfcGridAxesFromStep,
  parseIfcStepText,
  parseIso19650FileName,
} from '../utils/iso19650';
import { ManualElementMapperModal } from './ManualElementMapperModal';
import { SectionGridMapperModal } from './SectionGridMapperModal';
import {
  computeEffectiveModelBBox,
  formatSectionSummaryLabel,
} from '../utils/sectionMapper';
import {
  mergeRulesLists,
  parseRulesTemplateJson,
  serializeRulesTemplate,
} from '../utils/rulesTemplate';
import {
  SAMPLE_BIM_ELEMENTS,
  SAMPLE_GRID_AXES,
  SAMPLE_MODEL_BOUNDING_BOX,
} from '../utils/samplePackage';

interface ManifestGeneratorProps {
  initialManifest: ManifestV1 | null;
  initialFiles: Map<string, LoadedFileEntry>;
  isDemoPackage: boolean;
  rules: MappingRule[];
  onChangeRules: (nextRules: MappingRule[]) => void;
  folderLoadNonce?: number;
  folderResetPending?: boolean;
  onConsumeFolderReset?: () => void;
  onClearPackage?: () => void;
  onOpenProjectFolder?: () => void;
  onLaunchInViewer: (
    manifest: ManifestV1,
    files: Map<string, LoadedFileEntry>,
    targetMode: 'plus'
  ) => void;
}

const DEMO_PROJECT_NAME = 'Menara Nusantara Commercial Hub — Phase 1';
const DEMO_PROJECT_CODE = 'VLD';

function findFirstIfcInFiles(files: Map<string, LoadedFileEntry>): LoadedFileEntry | null {
  for (const f of files.values()) {
    if (/\.ifc$/i.test(f.name)) return f;
  }
  return null;
}

function collectUniquePdfsFromFiles(files: Map<string, LoadedFileEntry>): LoadedFileEntry[] {
  const byRelPath = new Map<string, LoadedFileEntry>();
  files.forEach((f) => {
    if (f.name.toLowerCase().endsWith('.pdf')) {
      byRelPath.set((f.relativePath || f.name).toLowerCase(), f);
    }
  });
  return Array.from(byRelPath.values());
}

function pruneElementForHtml(el: ModelElementInfo): ModelElementInfo {
  const compact: ModelElementInfo = {
    id: el.id,
    name: el.name,
    ifcClass: el.ifcClass,
    discipline: el.discipline,
    level: el.level,
    zone: el.zone,
  };
  if (el.storeyName !== undefined) compact.storeyName = el.storeyName;
  if (el.storeyElevation !== undefined) compact.storeyElevation = el.storeyElevation;
  if (el.tag !== undefined) compact.tag = el.tag;
  if (el.expressId !== undefined) compact.expressId = el.expressId;
  if (el.dimensions !== undefined) compact.dimensions = el.dimensions;
  if (el.bboxCenter) {
    compact.bboxCenter = el.bboxCenter.map((v) => Math.round(v * 1000) / 1000) as [
      number,
      number,
      number,
    ];
  }
  if (el.bboxSize) {
    compact.bboxSize = el.bboxSize.map((v) => Math.round(v * 1000) / 1000) as [
      number,
      number,
      number,
    ];
  }
  return compact;
}

function deriveProjectMetaFromIfc(ifcFile: LoadedFileEntry | null): {
  name: string;
  code: string;
} {
  if (!ifcFile) {
    return { name: 'Proyek Deliverable BIM', code: 'PRJ' };
  }
  const baseTitle = ifcFile.name.replace(/\.ifc$/i, '').replace(/[_-]+/g, ' ').trim();
  const prefix = ifcFile.name.split(/[-_]/)[0]?.toUpperCase();
  return {
    name: baseTitle || 'Proyek Deliverable BIM',
    code: prefix && /^[A-Z0-9]{2,6}$/.test(prefix) ? prefix : 'PRJ',
  };
}

export const ManifestGenerator: React.FC<ManifestGeneratorProps> = ({
  initialManifest,
  initialFiles,
  isDemoPackage,
  rules,
  onChangeRules,
  folderLoadNonce = 0,
  folderResetPending = false,
  onConsumeFolderReset,
  onClearPackage,
  onOpenProjectFolder,
  onLaunchInViewer,
}) => {
  const initialIfcFile = findFirstIfcInFiles(initialFiles);
  const initialDerivedMeta = deriveProjectMetaFromIfc(initialIfcFile);

  const [projectName, setProjectName] = useState(() => {
    if (folderResetPending) return initialDerivedMeta.name;
    return initialManifest?.projectName || 'Proyek Deliverable BIM — Paket 01';
  });
  const [projectCode, setProjectCode] = useState(() => {
    if (folderResetPending) return initialDerivedMeta.code;
    return initialManifest?.projectCode || 'VLD';
  });
  const [useIso19650, setUseIso19650] = useState<boolean>(
    initialManifest?.namingStandard !== 'REGEX-HYBRID'
  );
  const [strictIntegrityCheck, setStrictIntegrityCheck] = useState(
    initialManifest?.strictIntegrityCheck ?? true
  );

  const [modelFile, setModelFile] = useState<LoadedFileEntry | null>(() => initialIfcFile);
  const [isDemoModel, setIsDemoModel] = useState<boolean>(() => {
    if (folderResetPending) return false;
    return (
      !initialIfcFile &&
      (isDemoPackage || initialManifest?.model.format === 'PROCEDURAL_BIM')
    );
  });
  const [modelElements, setModelElements] = useState<ModelElementInfo[]>(() => {
    if (folderResetPending) return [];
    if (initialManifest?.model.elements && initialManifest.model.elements.length > 0) {
      return initialManifest.model.elements;
    }
    return isDemoPackage ? SAMPLE_BIM_ELEMENTS : [];
  });
  const [modelStoreys, setModelStoreys] = useState<IfcStoreyInfo[]>(() =>
    folderResetPending ? [] : initialManifest?.model.storeys || []
  );
  const [modelGridAxes, setModelGridAxes] = useState<IfcGridAxisInfo[]>(() => {
    if (folderResetPending) return [];
    if (initialManifest?.model.gridAxes && initialManifest.model.gridAxes.length > 0) {
      return initialManifest.model.gridAxes;
    }
    return isDemoPackage ? SAMPLE_GRID_AXES : [];
  });
  const [modelBoundingBox, setModelBoundingBox] = useState<ModelBoundingBox | undefined>(() => {
    if (folderResetPending) return undefined;
    if (initialManifest?.model.boundingBox) return initialManifest.model.boundingBox;
    return isDemoPackage ? SAMPLE_MODEL_BOUNDING_BOX : undefined;
  });

  const [pdfFiles, setPdfFiles] = useState<LoadedFileEntry[]>(() =>
    collectUniquePdfsFromFiles(initialFiles)
  );
  const [hasDemoPdfs, setHasDemoPdfs] = useState<boolean>(() => {
    if (folderResetPending || !isDemoPackage) return false;
    return collectUniquePdfsFromFiles(initialFiles).length > 0;
  });

  const [documents, setDocuments] = useState<ManifestDocument[]>(() =>
    folderResetPending ? [] : initialManifest?.documents || []
  );
  const [manualModalDocId, setManualModalDocId] = useState<string | null>(null);
  const [sectionModalDocId, setSectionModalDocId] = useState<string | null>(null);

  const [newRuleName, setNewRuleName] = useState('');
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleDiscipline, setNewRuleDiscipline] = useState<DisciplineCode>('ST');
  const [newRuleLevel, setNewRuleLevel] = useState('ALL');
  const [newRuleZone, setNewRuleZone] = useState('ALL');
  const [newRuleIfcClass, setNewRuleIfcClass] = useState('ALL');

  const [enableRuleSectionBounds, setEnableRuleSectionBounds] = useState(false);
  const [ruleSectionMode, setRuleSectionMode] = useState<SectionMappingMode>('grid_corridor');
  const [ruleSectionAxisId, setRuleSectionAxisId] = useState('');
  const [ruleSectionCorridorHalfWidth, setRuleSectionCorridorHalfWidth] = useState(2);
  const [ruleSectionRangeStartId, setRuleSectionRangeStartId] = useState('');
  const [ruleSectionRangeEndId, setRuleSectionRangeEndId] = useState('');
  const [ruleSectionCrossStartId, setRuleSectionCrossStartId] = useState('');
  const [ruleSectionCrossEndId, setRuleSectionCrossEndId] = useState('');
  const [ruleSectionRangePadding, setRuleSectionRangePadding] = useState(0.5);
  const [ruleSectionBboxMin, setRuleSectionBboxMin] = useState<[number, number, number]>([-10, -1, -10]);
  const [ruleSectionBboxMax, setRuleSectionBboxMax] = useState<[number, number, number]>([10, 15, 10]);
  const [ruleSectionYMin, setRuleSectionYMin] = useState('');
  const [ruleSectionYMax, setRuleSectionYMax] = useState('');
  const [ruleSectionContainment, setRuleSectionContainment] = useState<'intersects' | 'center'>(
    'intersects'
  );

  const [isParsingModel, setIsParsingModel] = useState(false);
  const [isBuildingHtml, setIsBuildingHtml] = useState(false);
  const [isPackagingZip, setIsPackagingZip] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [rulesTemplateNotice, setRulesTemplateNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [pendingRulesTemplate, setPendingRulesTemplate] = useState<{
    fileName: string;
    templateName: string;
    rules: MappingRule[];
    skippedCount: number;
  } | null>(null);
  const [lastHtmlInfo, setLastHtmlInfo] = useState<{
    fileName: string;
    htmlBytes: number;
    glbBytes: number;
    glbName: string;
    savedPath?: string;
    archiveBytes?: number;
  } | null>(null);

  const modelInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const rulesTemplateInputRef = useRef<HTMLInputElement | null>(null);
  const parsedModelRef = useRef<LoadedFileEntry | null>(
    !folderResetPending &&
      initialIfcFile &&
      initialManifest?.model.elements &&
      initialManifest.model.elements.length > 0
      ? initialIfcFile
      : null
  );

  // When a folder is opened via "Buka Folder Paket", purge demo state & reset RegEx rules and matrix
  useEffect(() => {
    if (!folderResetPending) return;
    const foundIfc = findFirstIfcInFiles(initialFiles);
    const foundPdfs = collectUniquePdfsFromFiles(initialFiles);
    const meta = deriveProjectMetaFromIfc(foundIfc);

    setIsDemoModel(false);
    setHasDemoPdfs(false);
    setModelFile(foundIfc);
    setModelElements([]);
    setModelStoreys([]);
    setModelGridAxes([]);
    setModelBoundingBox(undefined);
    setPdfFiles(foundPdfs);
    setDocuments([]);
    setNewRuleLevel('ALL');
    setLastHtmlInfo(null);
    setExportError(null);
    setProjectName(meta.name);
    setProjectCode(meta.code);
    setStrictIntegrityCheck(true);
    parsedModelRef.current = null;
    onConsumeFolderReset?.();
  }, [folderLoadNonce, folderResetPending, initialFiles, onConsumeFolderReset]);

  // Parse an .IFC file loaded from "Buka Folder Paket" without auto-populating the cleared matrix
  useEffect(() => {
    if (!modelFile || isDemoModel) return;
    if (parsedModelRef.current === modelFile) return;

    parsedModelRef.current = modelFile;
    let cancelled = false;

    (async () => {
      setIsParsingModel(true);
      setExportError(null);
      let extracted: ModelElementInfo[] = [];
      let extractedStoreys: IfcStoreyInfo[] = [];
      let extractedGridAxes: IfcGridAxisInfo[] = [];
      let extractedBoundingBox: ModelBoundingBox | undefined;
      try {
        try {
          const parsed = await extractIfcModelData(modelFile.bytes);
          extracted = parsed.elements;
          extractedStoreys = parsed.storeys;
          extractedGridAxes = parsed.gridAxes;
          extractedBoundingBox = parsed.boundingBox;
        } catch {
          const text = new TextDecoder().decode(modelFile.bytes);
          extracted = parseIfcStepText(text);
          extractedGridAxes = extractIfcGridAxesFromStep(text);
          const byName = new Map<string, number | undefined>();
          extracted.forEach((el) => {
            const sName = el.storeyName || el.level;
            if (sName && !byName.has(sName)) byName.set(sName, el.storeyElevation);
          });
          extractedStoreys = Array.from(byName.entries())
            .map(([name, elevation]) => ({ name, elevation }))
            .sort((a, b) => {
              if (
                a.elevation !== undefined &&
                b.elevation !== undefined &&
                a.elevation !== b.elevation
              ) {
                return a.elevation - b.elevation;
              }
              return a.name.localeCompare(b.name);
            });
        }
        if (cancelled) return;
        setModelElements(extracted);
        setModelStoreys(extractedStoreys);
        setModelGridAxes(extractedGridAxes);
        setModelBoundingBox(extractedBoundingBox);
        setNewRuleLevel((prev) =>
          prev === 'ALL' || extractedStoreys.some((s) => s.name === prev) ? prev : 'ALL'
        );
        if (extracted.length === 0) {
          setExportError(
            `File "${modelFile.name}" dimuat, tetapi tidak ditemukan geometri atau entitas IFC bangunan yang terbaca.`
          );
        }
      } catch (err) {
        if (!cancelled) {
          setExportError(
            err instanceof Error
              ? err.message
              : `Gagal memproses file model "${modelFile.name}".`
          );
        }
      } finally {
        if (!cancelled) setIsParsingModel(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [modelFile, isDemoModel]);

  const effectiveModelBBox = useMemo(
    () => computeEffectiveModelBBox(modelElements, modelBoundingBox, modelGridAxes),
    [modelElements, modelBoundingBox, modelGridAxes]
  );

  useEffect(() => {
    if (modelGridAxes.length > 0) {
      setRuleSectionAxisId((prev) =>
        prev && modelGridAxes.some((g) => g.id === prev) ? prev : modelGridAxes[0].id
      );
      setRuleSectionRangeStartId((prev) =>
        prev && modelGridAxes.some((g) => g.id === prev) ? prev : modelGridAxes[0].id
      );
      setRuleSectionRangeEndId((prev) => {
        if (prev && modelGridAxes.some((g) => g.id === prev)) return prev;
        return modelGridAxes[1]?.id || modelGridAxes[0].id;
      });
    } else {
      setRuleSectionMode('bbox');
    }
  }, [modelGridAxes]);

  useEffect(() => {
    setRuleSectionBboxMin([
      Math.round(effectiveModelBBox.min[0] * 100) / 100,
      Math.round(effectiveModelBBox.min[1] * 100) / 100,
      Math.round(effectiveModelBBox.min[2] * 100) / 100,
    ]);
    setRuleSectionBboxMax([
      Math.round(effectiveModelBBox.max[0] * 100) / 100,
      Math.round(effectiveModelBBox.max[1] * 100) / 100,
      Math.round(effectiveModelBBox.max[2] * 100) / 100,
    ]);
  }, [effectiveModelBBox]);

  const runAutoMapping = (
    nextPdfs: LoadedFileEntry[] = pdfFiles,
    nextElements: ModelElementInfo[] = modelElements,
    nextRules: MappingRule[] = rules,
    nextUseIso: boolean = useIso19650,
    nextGridAxes: IfcGridAxisInfo[] = modelGridAxes,
    nextModelBoundingBox: ModelBoundingBox | undefined = modelBoundingBox
  ) => {
    const mapped = autoMapDocumentsToElements(
      nextPdfs.map((f) => ({
        name: f.name,
        relativePath: f.relativePath,
        size: f.size,
        sha256: f.sha256,
      })),
      nextElements,
      nextRules,
      nextUseIso,
      nextGridAxes,
      nextModelBoundingBox
    );
    setDocuments(mapped);
  };

  const availableStoreys = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const st of modelStoreys) {
      if (st.name && !seen.has(st.name)) {
        seen.add(st.name);
        list.push(st.name);
      }
    }
    const fromElements = new Map<string, number | undefined>();
    for (const el of modelElements) {
      const label = el.storeyName || el.level;
      if (label && !seen.has(label) && !fromElements.has(label)) {
        fromElements.set(label, el.storeyElevation);
      }
    }
    const sortedExtras = Array.from(fromElements.entries())
      .sort((a, b) => {
        if (a[1] !== undefined && b[1] !== undefined && a[1] !== b[1]) return a[1] - b[1];
        return a[0].localeCompare(b[0]);
      })
      .map(([name]) => name);
    return [...list, ...sortedExtras];
  }, [modelStoreys, modelElements]);

  const handleClearAllFiles = () => {
    parsedModelRef.current = null;
    setIsDemoModel(false);
    setHasDemoPdfs(false);
    setModelFile(null);
    setModelElements([]);
    setModelStoreys([]);
    setModelGridAxes([]);
    setModelBoundingBox(undefined);
    setNewRuleLevel('ALL');
    setPdfFiles([]);
    setDocuments([]);
    onChangeRules([]);
    setLastHtmlInfo(null);
    setExportError(null);
    setPendingRulesTemplate(null);
    setRulesTemplateNotice(null);
    if (projectName === DEMO_PROJECT_NAME) {
      setProjectName('Proyek Deliverable BIM');
    }
    if (projectCode === DEMO_PROJECT_CODE) {
      setProjectCode('PRJ');
    }
    onClearPackage?.();
  };

  const handleModelUpload = async (fileList: FileList) => {
    const file = fileList[0];
    if (!file) return;
    setExportError(null);
    setLastHtmlInfo(null);

    if (!file.name.toLowerCase().endsWith('.ifc')) {
      setExportError(
        `Format file "${file.name}" tidak didukung. Unggah hanya file model 3D berformat .IFC.`
      );
      return;
    }

    const buf = new Uint8Array(await file.arrayBuffer());
    const entry: LoadedFileEntry = {
      name: file.name,
      relativePath: file.name,
      size: file.size,
      type: file.type || 'application/x-step',
      bytes: buf,
    };

    // Purge demo 3D model and extract strictly from the uploaded .ifc file
    parsedModelRef.current = entry;
    setIsDemoModel(false);
    setModelFile(entry);

    let extracted: ModelElementInfo[] = [];
    let extractedStoreys: IfcStoreyInfo[] = [];
    let extractedGridAxes: IfcGridAxisInfo[] = [];
    let extractedBoundingBox: ModelBoundingBox | undefined;
    setIsParsingModel(true);
    try {
      try {
        const parsed = await extractIfcModelData(buf);
        extracted = parsed.elements;
        extractedStoreys = parsed.storeys;
        extractedGridAxes = parsed.gridAxes;
        extractedBoundingBox = parsed.boundingBox;
      } catch {
        const text = new TextDecoder().decode(buf);
        extracted = parseIfcStepText(text);
        extractedGridAxes = extractIfcGridAxesFromStep(text);
        const byName = new Map<string, number | undefined>();
        extracted.forEach((el) => {
          const sName = el.storeyName || el.level;
          if (sName && !byName.has(sName)) byName.set(sName, el.storeyElevation);
        });
        extractedStoreys = Array.from(byName.entries())
          .map(([name, elevation]) => ({ name, elevation }))
          .sort((a, b) => {
            if (a.elevation !== undefined && b.elevation !== undefined && a.elevation !== b.elevation) {
              return a.elevation - b.elevation;
            }
            return a.name.localeCompare(b.name);
          });
      }
      if (extracted.length === 0) {
        setExportError(
          `File "${file.name}" dimuat, tetapi tidak ditemukan geometri atau entitas IFC bangunan yang terbaca.`
        );
      }
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : `Gagal memproses file model "${file.name}".`
      );
    } finally {
      setIsParsingModel(false);
    }
    setModelElements(extracted);
    setModelStoreys(extractedStoreys);
    setModelGridAxes(extractedGridAxes);
    setModelBoundingBox(extractedBoundingBox);
    setNewRuleLevel((prev) =>
      prev === 'ALL' || extractedStoreys.some((s) => s.name === prev) ? prev : 'ALL'
    );

    // Update demo project defaults to match the user's IFC model
    const baseModelTitle = file.name.replace(/\.ifc$/i, '').replace(/[_-]+/g, ' ').trim();
    if (projectName === DEMO_PROJECT_NAME && baseModelTitle) {
      setProjectName(baseModelTitle);
    }
    if (projectCode === DEMO_PROJECT_CODE) {
      const prefix = file.name.split(/[-_]/)[0]?.toUpperCase();
      setProjectCode(prefix && /^[A-Z0-9]{2,6}$/.test(prefix) ? prefix : 'PRJ');
    }

    // Remove all demo PDFs if any are still present
    let nextPdfs = pdfFiles;
    if (hasDemoPdfs) {
      nextPdfs = [];
      setPdfFiles([]);
      setHasDemoPdfs(false);
      setDocuments([]);
    }

    if (nextPdfs.length > 0) {
      runAutoMapping(
        nextPdfs,
        extracted,
        rules,
        useIso19650,
        extractedGridAxes,
        extractedBoundingBox
      );
    }
  };

  const handlePdfUpload = async (fileList: FileList) => {
    setExportError(null);
    setLastHtmlInfo(null);

    const pdfCandidates = Array.from(fileList).filter((file) =>
      file.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfCandidates.length === 0) return;

    const added = await mapWithConcurrency(pdfCandidates, 6, async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = await computeSha256Hex(bytes);
      const rel =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        `drawings/${file.name}`;
      return {
        name: file.name,
        relativePath: rel,
        size: file.size,
        type: 'application/pdf',
        bytes,
        sha256,
      } satisfies LoadedFileEntry;
    });
    if (added.length === 0) return;

    // Remove all demo PDFs immediately when user loads their own PDFs
    const basePdfs = hasDemoPdfs ? [] : pdfFiles;
    if (hasDemoPdfs) {
      setHasDemoPdfs(false);
    }

    // Remove demo 3D model if user hasn't uploaded a real .IFC yet
    let activeElements = modelElements;
    let activeGridAxes = modelGridAxes;
    let activeBoundingBox = modelBoundingBox;
    if (isDemoModel) {
      setIsDemoModel(false);
      setModelFile(null);
      setModelElements([]);
      setModelStoreys([]);
      setModelGridAxes([]);
      setModelBoundingBox(undefined);
      activeElements = [];
      activeGridAxes = [];
      activeBoundingBox = undefined;
    }

    if (projectName === DEMO_PROJECT_NAME) {
      const firstIso = useIso19650 ? parseIso19650FileName(added[0].name) : null;
      if (firstIso?.isIsoCompliant && firstIso.projectCode) {
        setProjectName(`Proyek ${firstIso.projectCode}`);
        if (projectCode === DEMO_PROJECT_CODE) {
          setProjectCode(firstIso.projectCode);
        }
      } else {
        setProjectName('Proyek Deliverable BIM');
        if (projectCode === DEMO_PROJECT_CODE) {
          setProjectCode('PRJ');
        }
      }
    }

    const mergedMap = new Map<string, LoadedFileEntry>();
    basePdfs.forEach((f) => mergedMap.set((f.relativePath || f.name).toLowerCase(), f));
    added.forEach((f) => mergedMap.set((f.relativePath || f.name).toLowerCase(), f));
    const nextList = Array.from(mergedMap.values());
    setPdfFiles(nextList);
    runAutoMapping(
      nextList,
      activeElements,
      rules,
      useIso19650,
      activeGridAxes,
      activeBoundingBox
    );
  };

  const handleAddRule = () => {
    if (!newRuleName.trim() || !newRulePattern.trim()) return;
    try {
      new RegExp(newRulePattern.trim(), 'i');
    } catch {
      setRulesTemplateNotice({
        type: 'error',
        message: `Pola RegEx "${newRulePattern.trim()}" tidak valid. Periksa tanda kurung atau karakter khusus.`,
      });
      return;
    }
    const targetIfcClasses = newRuleIfcClass !== 'ALL' ? [newRuleIfcClass] : undefined;
    const targetZone = newRuleZone.trim() && newRuleZone !== 'ALL' ? newRuleZone.trim().toUpperCase() : undefined;

    let sectionBounds: SectionMappingConfig | undefined;
    if (enableRuleSectionBounds) {
      const yMinParsed = ruleSectionYMin.trim() !== '' ? Number(ruleSectionYMin) : undefined;
      const yMaxParsed = ruleSectionYMax.trim() !== '' ? Number(ruleSectionYMax) : undefined;
      const draftConfig: SectionMappingConfig = {
        mode: ruleSectionMode,
        axisId: ruleSectionMode === 'grid_corridor' ? ruleSectionAxisId : undefined,
        corridorHalfWidth:
          ruleSectionMode === 'grid_corridor' ? ruleSectionCorridorHalfWidth : undefined,
        rangeAxisStartId: ruleSectionMode === 'grid_range' ? ruleSectionRangeStartId : undefined,
        rangeAxisEndId: ruleSectionMode === 'grid_range' ? ruleSectionRangeEndId : undefined,
        crossAxisStartId:
          ruleSectionMode === 'grid_range' && ruleSectionCrossStartId
            ? ruleSectionCrossStartId
            : undefined,
        crossAxisEndId:
          ruleSectionMode === 'grid_range' && ruleSectionCrossEndId
            ? ruleSectionCrossEndId
            : undefined,
        rangePadding: ruleSectionMode === 'grid_range' ? ruleSectionRangePadding : undefined,
        bboxMin: ruleSectionMode === 'bbox' ? [...ruleSectionBboxMin] : undefined,
        bboxMax: ruleSectionMode === 'bbox' ? [...ruleSectionBboxMax] : undefined,
        yMin: Number.isFinite(yMinParsed) ? yMinParsed : undefined,
        yMax: Number.isFinite(yMaxParsed) ? yMaxParsed : undefined,
        containment: ruleSectionContainment,
        disciplineFilter: newRuleDiscipline,
        ifcClassFilter: newRuleIfcClass !== 'ALL' ? newRuleIfcClass : undefined,
      };
      draftConfig.summaryLabel = formatSectionSummaryLabel(draftConfig, modelGridAxes);
      sectionBounds = draftConfig;
    }

    const rule: MappingRule = {
      id: `rule-${Date.now()}`,
      name: newRuleName.trim(),
      pattern: newRulePattern.trim(),
      flags: 'i',
      targetDiscipline: newRuleDiscipline,
      targetLevel: newRuleLevel,
      targetZone,
      targetIfcClasses,
      targetElementIds: [],
      sectionBounds,
      enabled: true,
      priority: rules.length + 1,
    };
    const nextRules = [...rules, rule];
    onChangeRules(nextRules);
    setNewRuleName('');
    setNewRulePattern('');
    setRulesTemplateNotice(null);
    runAutoMapping(pdfFiles, modelElements, nextRules, useIso19650);
  };

  const handleSaveRulesTemplate = async () => {
    if (rules.length === 0) return;
    setRulesTemplateNotice(null);
    try {
      const jsonText = serializeRulesTemplate(rules, {
        templateName: `Template Aturan ${projectCode || 'Perusahaan'}`,
        companyCode: projectCode || undefined,
      });
      const bytes = new TextEncoder().encode(jsonText);
      const defaultFileName = `${projectCode || 'VLD'}_Template_Aturan_RegEx.json`;
      const res = await saveBinaryFileDual({
        defaultFileName,
        mimeType: 'application/json;charset=utf-8',
        dialogTitle: 'Simpan Template Aturan RegEx Perusahaan (.json)',
        filters: [{ name: 'Template Aturan VeloDocs (JSON)', extensions: ['json'] }],
        bytes,
      });
      if (!res.saved) return;
      setRulesTemplateNotice({
        type: 'success',
        message: `Template perusahaan disimpan (${rules.length} aturan) ke "${res.path || defaultFileName}".`,
      });
    } catch (err) {
      setRulesTemplateNotice({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Gagal menyimpan template aturan RegEx.',
      });
    }
  };

  const processLoadedRulesTemplate = (jsonText: string, fileName: string) => {
    try {
      const parsed = parseRulesTemplateJson(jsonText, fileName);
      if (rules.length === 0) {
        onChangeRules(parsed.rules);
        if (pdfFiles.length > 0) {
          runAutoMapping(pdfFiles, modelElements, parsed.rules, useIso19650);
        }
        const skippedSuffix =
          parsed.skippedCount > 0 ? ` (${parsed.skippedCount} entri tidak valid dilewati)` : '';
        setRulesTemplateNotice({
          type: 'success',
          message: `Template "${parsed.templateName}" dimuat (${parsed.rules.length} aturan)${skippedSuffix}${pdfFiles.length > 0 ? ' dan langsung dipetakan ke PDF.' : '.'}`,
        });
        setPendingRulesTemplate(null);
      } else {
        setRulesTemplateNotice(null);
        setPendingRulesTemplate({
          fileName,
          templateName: parsed.templateName,
          rules: parsed.rules,
          skippedCount: parsed.skippedCount,
        });
      }
    } catch (err) {
      setPendingRulesTemplate(null);
      setRulesTemplateNotice({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Gagal membaca file template aturan RegEx.',
      });
    }
  };

  const handleLoadRulesTemplateClick = async () => {
    setRulesTemplateNotice(null);
    if (isTauriRuntime()) {
      try {
        const res = await openTextFileNative({
          dialogTitle: 'Muat Template Aturan RegEx Perusahaan (.json)',
          filters: [{ name: 'Template Aturan VeloDocs (JSON)', extensions: ['json'] }],
        });
        if (res.cancelled || res.text === undefined) return;
        processLoadedRulesTemplate(res.text, res.name || 'Template.json');
      } catch (err) {
        setRulesTemplateNotice({
          type: 'error',
          message:
            err instanceof Error ? err.message : 'Gagal membuka file template aturan RegEx.',
        });
      }
      return;
    }
    rulesTemplateInputRef.current?.click();
  };

  const handleApplyPendingRulesTemplate = (mode: 'replace' | 'merge') => {
    if (!pendingRulesTemplate) return;
    let nextRules: MappingRule[];
    let summaryText: string;

    if (mode === 'replace') {
      nextRules = pendingRulesTemplate.rules;
      summaryText = `Template "${pendingRulesTemplate.templateName}" diterapkan (${nextRules.length} aturan menggantikan aturan lama).`;
    } else {
      const merged = mergeRulesLists(rules, pendingRulesTemplate.rules);
      nextRules = merged.merged;
      summaryText = `Template "${pendingRulesTemplate.templateName}" digabungkan (+${merged.addedCount} baru, ${merged.updatedCount} diperbarui · total ${nextRules.length} aturan).`;
    }

    onChangeRules(nextRules);
    if (pdfFiles.length > 0) {
      runAutoMapping(pdfFiles, modelElements, nextRules, useIso19650);
    }
    setPendingRulesTemplate(null);
    setRulesTemplateNotice({
      type: 'success',
      message: summaryText,
    });
  };

  const toggleElementLink = (docId: string, elementId: string) => {
    setDocuments((prev) =>
      prev.map((d) => {
        if (d.id !== docId) return d;
        const exists = d.linkedElementIds.includes(elementId);
        return {
          ...d,
          matchSource: 'Manual',
          sectionFilter: undefined,
          linkedElementIds: exists
            ? d.linkedElementIds.filter((x) => x !== elementId)
            : [...d.linkedElementIds, elementId],
        };
      })
    );
  };

  const handleSetLinkedElements = (
    docId: string,
    elementIds: string[],
    source: ManifestDocument['matchSource'] = 'Manual'
  ) => {
    setDocuments((prev) =>
      prev.map((d) =>
        d.id === docId
          ? {
              ...d,
              matchSource: source,
              sectionFilter: source === 'Manual' ? undefined : d.sectionFilter,
              linkedElementIds: elementIds,
            }
          : d
      )
    );
  };

  const handleApplySectionMapping = (
    docId: string,
    elementIds: string[],
    config: SectionMappingConfig,
    applyMode: 'replace' | 'merge'
  ) => {
    setDocuments((prev) =>
      prev.map((d) => {
        if (d.id !== docId) return d;
        const nextIds =
          applyMode === 'merge'
            ? Array.from(new Set([...d.linkedElementIds, ...elementIds]))
            : elementIds;
        return {
          ...d,
          matchSource: 'Section Grid/BBox',
          matchedRuleName: undefined,
          drawingType: d.drawingType || 'Section',
          sectionFilter: config,
          linkedElementIds: nextIds,
        };
      })
    );
  };

  const handleReAutoMapDoc = (docId: string) => {
    const targetDoc = documents.find((d) => d.id === docId);
    if (!targetDoc) return;
    const targetRelLower = (targetDoc.relativePath || targetDoc.fileName).toLowerCase();
    const pf =
      pdfFiles.find((f) => (f.relativePath || f.name).toLowerCase() === targetRelLower) ||
      pdfFiles.find((f) => f.name === targetDoc.fileName);
    const single = autoMapDocumentsToElements(
      [
        {
          name: targetDoc.fileName,
          relativePath: targetDoc.relativePath,
          size: pf?.size ?? targetDoc.byteSize,
          sha256: pf?.sha256 ?? targetDoc.sha256,
        },
      ],
      modelElements,
      rules,
      useIso19650,
      modelGridAxes,
      modelBoundingBox
    )[0];
    if (!single) return;
    setDocuments((prev) =>
      prev.map((d) => (d.id === docId ? { ...single, id: d.id } : d))
    );
  };

  const buildCurrentManifest = (): ManifestV1 => {
    const modelName =
      modelFile?.name || (isDemoModel ? 'VLD-BIM-ALL-ZZ-M3-AR-001.ifc' : '');
    const format = modelFile ? 'IFC' : 'PROCEDURAL_BIM';

    return {
      schemaVersion: '1.0.0',
      suite: 'VeloDocs',
      projectName,
      projectCode,
      generatedAt: new Date().toISOString(),
      namingStandard: useIso19650 ? 'ISO-19650' : 'REGEX-HYBRID',
      strictIntegrityCheck,
      model: {
        fileName: modelName,
        format,
        elementCount: modelElements.length,
        storeys:
          availableStoreys.length > 0
            ? availableStoreys.map((name) => ({
                name,
                elevation: modelStoreys.find((s) => s.name === name)?.elevation,
              }))
            : undefined,
        boundingBox: modelBoundingBox,
        gridAxes: modelGridAxes.length > 0 ? modelGridAxes : undefined,
        elements: modelElements,
      },
      documents,
    };
  };

  const prepareDeliverableArtifacts = async () => {
    const { glbBytes, glbFileName } = await buildEmbeddedGlbBytes(modelElements, modelFile);
    const currentManifest = buildCurrentManifest();
    const updatedManifest: ManifestV1 = {
      ...currentManifest,
      model: {
        ...currentManifest.model,
        fileName: glbFileName,
        format: 'GLB',
      },
    };
    const htmlManifest: ManifestV1 = {
      ...updatedManifest,
      model: {
        ...updatedManifest.model,
        elements: updatedManifest.model.elements.map(pruneElementForHtml),
      },
    };
    const htmlFileName = `${projectCode || 'VeloDocs'}_VeloDocs_Plus.html`;
    return {
      glbBytes,
      glbFileName,
      updatedManifest,
      htmlManifest,
      htmlFileName,
    };
  };

  const handleDownloadMonolithHtml = async () => {
    setIsBuildingHtml(true);
    setExportError(null);
    try {
      const { glbBytes, glbFileName, htmlManifest, htmlFileName } =
        await prepareDeliverableArtifacts();
      const res = await exportMonolithHtmlDual({
        defaultFileName: htmlFileName,
        htmlManifest,
        modelFileName: glbFileName,
        glbBytes,
        pdfFiles,
      });
      if (!res.saved) return;
      setLastHtmlInfo({
        fileName: htmlFileName,
        htmlBytes: res.htmlBytes,
        glbBytes: glbBytes.byteLength,
        glbName: glbFileName,
        savedPath: res.path,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Gagal membuat file HTML monolitis.'
      );
    } finally {
      setIsBuildingHtml(false);
    }
  };

  const handleExportZipPackage = async () => {
    setIsPackagingZip(true);
    setExportError(null);
    try {
      const { glbBytes, glbFileName, updatedManifest, htmlManifest, htmlFileName } =
        await prepareDeliverableArtifacts();
      const defaultZipName = `${projectCode || 'VeloDocs'}_Deliverable_Package.zip`;
      const res = await exportDeliverableZipDual({
        defaultZipName,
        htmlFileName,
        updatedManifest,
        htmlManifest,
        modelFileName: glbFileName,
        glbBytes,
        pdfFiles,
      });
      if (!res.saved) return;
      setLastHtmlInfo({
        fileName: defaultZipName,
        htmlBytes: res.htmlBytes,
        glbBytes: glbBytes.byteLength,
        glbName: glbFileName,
        savedPath: res.path,
        archiveBytes: res.zipBytes,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Gagal mengemas paket deliverable ZIP.'
      );
    } finally {
      setIsPackagingZip(false);
    }
  };

  const handleLaunch = async (mode: 'plus') => {
    const map = new Map<string, LoadedFileEntry>();
    if (modelFile) map.set(modelFile.relativePath, modelFile);
    pdfFiles.forEach((pf) => map.set(pf.relativePath, pf));
    const currentManifest = buildCurrentManifest();
    const manifestBytes = new TextEncoder().encode(JSON.stringify(currentManifest, null, 2));
    map.set('manifest.json', {
      name: 'manifest.json',
      relativePath: 'manifest.json',
      size: manifestBytes.byteLength,
      type: 'application/json',
      bytes: manifestBytes,
    });
    onLaunchInViewer(currentManifest, map, mode);
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50">
      <div className="max-w-7xl mx-auto p-6 space-y-6">
        {/* Intro & Primary Output Actions */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-mono text-blue-700 font-semibold">
              <span>VELODOCS PACKAGE GENERATOR</span>
              <span aria-hidden="true">·</span>
              <span>MONOLITHIC HTML + EMBEDDED GLB</span>
            </div>
            <h1 className="font-display text-xl font-semibold text-slate-900">
              Pemetaan Otomatis Model 3D (.IFC) ke Aplikasi HTML Monolitis VeloDocs+
            </h1>
            <p className="text-sm text-slate-600">
              Ekstrak elemen IFC, petakan otomatis menggunakan standar ISO 19650 atau aturan RegEx (serta pilihan manual per dokumen), lalu hasilkan satu file <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">{projectCode || 'VLD'}_VeloDocs_Plus.html</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {onOpenProjectFolder && (
              <button
                type="button"
                onClick={onOpenProjectFolder}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-4 h-4 text-white" />
                <span>Buka Folder Paket</span>
              </button>
            )}
            {(isDemoModel || hasDemoPdfs || modelFile || pdfFiles.length > 0) && (
              <button
                type="button"
                onClick={handleClearAllFiles}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                title="Keluarkan semua file demo dan bersihkan daftar berkas"
              >
                <Trash2 className="w-3.5 h-3.5 text-white" />
                <span>{isDemoModel || hasDemoPdfs ? 'Keluarkan Demo' : 'Reset Berkas'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadMonolithHtml}
              disabled={documents.length === 0 || isBuildingHtml}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4 text-white" />
              <span>
                {isBuildingHtml ? 'Membangun HTML...' : 'Unduh Aplikasi HTML (.html)'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleExportZipPackage}
              disabled={documents.length === 0 || isPackagingZip}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <FolderArchive className="w-4 h-4 text-white" />
              <span>{isPackagingZip ? 'Mengekspor Paket...' : 'Export Paket (.zip)'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleLaunch('plus')}
              disabled={documents.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4 text-white" />
              <span>Buka di VeloDocs+</span>
            </button>
          </div>
        </div>

        {(exportError || lastHtmlInfo) && (
          <div
            className={`border rounded-xl px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
              exportError
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            {exportError ? (
              <span className="font-medium">{exportError}</span>
            ) : lastHtmlInfo ? (
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span className="font-semibold">
                  {lastHtmlInfo.savedPath || lastHtmlInfo.fileName}
                </span>
                <span>·</span>
                <span>HTML {(lastHtmlInfo.htmlBytes / 1024 / 1024).toFixed(2)} MB</span>
                {lastHtmlInfo.archiveBytes !== undefined && (
                  <>
                    <span>·</span>
                    <span>ZIP {(lastHtmlInfo.archiveBytes / 1024 / 1024).toFixed(2)} MB</span>
                  </>
                )}
                <span>·</span>
                <span>
                  Embedded GLB: {lastHtmlInfo.glbName} ({(lastHtmlInfo.glbBytes / 1024).toFixed(1)} KB)
                </span>
              </div>
            ) : null}
          </div>
        )}

        {/* Step 1 & 2: Project Config + Input Files */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Project Settings */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-blue-600" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                1. Konfigurasi Proyek & Standar
              </h2>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nama Proyek
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kode Proyek (Prefix Perusahaan)
                </label>
                <input
                  type="text"
                  value={projectCode}
                  onChange={(e) => setProjectCode(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useIso19650}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setUseIso19650(next);
                    if (pdfFiles.length > 0) {
                      runAutoMapping(pdfFiles, modelElements, rules, next);
                    }
                  }}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-xs text-slate-700">
                  <strong className="block font-semibold text-slate-900">
                    Gunakan Standar ISO 19650
                  </strong>
                  Ekstrak Disiplin, Level &amp; Zona otomatis dari pola ISO 19650 sebelum menerapkan aturan RegEx.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictIntegrityCheck}
                  onChange={(e) => setStrictIntegrityCheck(e.target.checked)}
                  className="mt-0.5 accent-blue-600"
                />
                <span className="text-xs text-slate-700">
                  <strong className="block font-semibold text-slate-900">
                    Validasi Ketat (Fail-Safe Lock)
                  </strong>
                  Kunci 3D Canvas di VeloDocs+ jika ada satu pun PDF yang hilang di lapangan.
                </span>
              </label>
            </div>
          </div>

          {/* 3D Model Loader */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Box className="w-4 h-4 text-blue-600" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    2. Sumber Model 3D (.IFC)
                  </h2>
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {modelElements.length} elemen
                </span>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="text-xs font-mono font-semibold text-slate-800 truncate">
                  {modelFile
                    ? modelFile.name
                    : isDemoModel
                      ? 'VLD-BIM-ALL-ZZ-M3-AR-001.ifc (Model Demo)'
                      : 'Belum ada model .IFC dimuat'}
                </div>
                <div className="text-xs text-slate-500">
                  {modelFile
                    ? `${(modelFile.size / 1024).toFixed(1)} KB · Dimuat dari file .IFC lokal`
                    : isDemoModel
                      ? 'Model demo — otomatis dikeluarkan saat unggah file .IFC atau PDF lokal'
                      : 'Unggah file .IFC lokal Anda'}
                </div>
                {availableStoreys.length > 0 && (
                  <div className="pt-1 text-[11px] font-mono text-blue-700 truncate" title={availableStoreys.join(', ')}>
                    IfcBuildingStorey ({availableStoreys.length}): {availableStoreys.join(', ')}
                  </div>
                )}
                {modelGridAxes.length > 0 && (
                  <div
                    className="text-[11px] font-mono text-sky-700 truncate"
                    title={modelGridAxes.map((g) => g.axisTag).join(', ')}
                  >
                    IfcGridAxis ({modelGridAxes.length}): {modelGridAxes.map((g) => g.axisTag).join(', ')}
                  </div>
                )}
                {modelBoundingBox && (
                  <div className="text-[11px] font-mono text-slate-600 truncate">
                    Bounding Box: {modelBoundingBox.size[0].toFixed(2)}m ×{' '}
                    {modelBoundingBox.size[2].toFixed(2)}m × {modelBoundingBox.size[1].toFixed(2)}m
                  </div>
                )}
              </div>

              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {modelElements.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    Belum ada elemen IFC. Unggah file .IFC lokal.
                  </div>
                ) : (
                  <>
                    {modelElements.slice(0, 8).map((el) => (
                      <div
                        key={el.id}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-blue-700">
                            {el.ifcClass}
                          </span>
                          <span className="text-slate-700 ml-1.5 truncate">{el.name}</span>
                        </div>
                        <span className="text-slate-500 font-mono shrink-0">
                          {el.storeyName || el.level}
                          {el.expressId ? ` · #${el.expressId}` : ''}
                        </span>
                      </div>
                    ))}
                    {modelElements.length > 8 && (
                      <div className="px-2.5 py-1 text-[11px] text-slate-500 text-center">
                        +{modelElements.length - 8} elemen IFC lainnya
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div>
              <input
                ref={modelInputRef}
                type="file"
                accept=".ifc"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handleModelUpload(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => modelInputRef.current?.click()}
                disabled={isParsingModel}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
              >
                <Upload className="w-4 h-4 text-white" />
                <span>
                  {isParsingModel ? 'Membaca Parameter & Geometri .IFC...' : 'Unggah File .IFC Lokal'}
                </span>
              </button>
            </div>
          </div>

          {/* PDF Drawings Loader */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    3. Kumpulan PDF Gambar Kerja
                  </h2>
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {pdfFiles.length} file PDF
                </span>
              </div>

              {hasDemoPdfs && (
                <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                  Menampilkan file PDF demo — otomatis dikeluarkan saat Anda mengunggah file PDF atau .IFC lokal.
                </div>
              )}

              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {pdfFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada file PDF. Unggah sekumpulan file PDF gambar kerja untuk dipetakan.
                  </div>
                ) : (
                  pdfFiles.map((pf) => {
                    const pfKey = pf.relativePath || pf.name;
                    return (
                      <div
                        key={pfKey}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-medium text-slate-800 truncate">
                            {pf.name}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                            {(pf.size / 1024).toFixed(1)} KB
                            {pf.relativePath && pf.relativePath !== pf.name
                              ? ` · ${pf.relativePath}`
                              : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const next = pdfFiles.filter(
                              (x) => (x.relativePath || x.name) !== pfKey
                            );
                            setPdfFiles(next);
                            if (next.length === 0) setHasDemoPdfs(false);
                            runAutoMapping(next, modelElements, rules, useIso19650);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 shrink-0"
                          title="Hapus PDF"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <input
                ref={pdfInputRef}
                type="file"
                multiple
                accept=".pdf"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handlePdfUpload(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => pdfInputRef.current?.click()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white transition-colors"
              >
                <Upload className="w-4 h-4 text-white" />
                <span>Tambah PDF Gambar</span>
              </button>
            </div>
          </div>
        </div>

        {/* Custom RegEx / Keyword Mapping Rules */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Aturan Kata Kunci & RegEx Otomatis
              </h2>
              <p className="text-xs text-slate-500">
                Dipakai untuk memetakan nama file non-ISO atau memperkaya relasi elemen 3D secara otomatis. Simpan atau muat sebagai template perusahaan (.json).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={rulesTemplateInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    const text = await file.text();
                    processLoadedRulesTemplate(text, file.name);
                  } catch (err) {
                    setRulesTemplateNotice({
                      type: 'error',
                      message:
                        err instanceof Error
                          ? err.message
                          : 'Gagal membaca file template JSON.',
                    });
                  }
                }}
              />
              <button
                type="button"
                onClick={handleLoadRulesTemplateClick}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 text-xs font-semibold transition-colors whitespace-nowrap"
                title="Muat file template aturan kata kunci & RegEx perusahaan (.json)"
              >
                <FolderOpen className="w-3.5 h-3.5 text-slate-700" />
                <span>Muat Template (.json)</span>
              </button>
              <button
                type="button"
                onClick={handleSaveRulesTemplate}
                disabled={rules.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                title="Simpan daftar aturan saat ini sebagai file template perusahaan (.json)"
              >
                <Save className="w-3.5 h-3.5 text-white" />
                <span>Simpan Template (.json)</span>
              </button>
            </div>
          </div>

          {pendingRulesTemplate && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="text-blue-950">
                Template <strong className="font-semibold">"{pendingRulesTemplate.templateName}"</strong>{' '}
                ({pendingRulesTemplate.rules.length} aturan
                {pendingRulesTemplate.skippedCount > 0
                  ? `, ${pendingRulesTemplate.skippedCount} dilewati`
                  : ''}
                ) siap dimuat. Pilih cara penerapan terhadap {rules.length} aturan yang sudah ada:
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleApplyPendingRulesTemplate('replace')}
                  className="px-3 py-1 rounded-md bg-black hover:bg-neutral-800 text-white font-semibold"
                >
                  Ganti Semua
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyPendingRulesTemplate('merge')}
                  className="px-3 py-1 rounded-md bg-white hover:bg-slate-100 text-slate-900 border border-slate-300 font-semibold"
                >
                  Gabungkan
                </button>
                <button
                  type="button"
                  onClick={() => setPendingRulesTemplate(null)}
                  className="px-2.5 py-1 rounded-md text-slate-600 hover:text-slate-900 font-medium"
                >
                  Batal
                </button>
              </div>
            </div>
          )}

          {rulesTemplateNotice && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                rulesTemplateNotice.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <span>{rulesTemplateNotice.message}</span>
              <button
                type="button"
                onClick={() => setRulesTemplateNotice(null)}
                className="text-[11px] font-semibold underline shrink-0"
              >
                Tutup
              </button>
            </div>
          )}

          {rules.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center text-xs text-slate-500">
              Belum ada aturan kata kunci &amp; RegEx. Tambahkan aturan baru di bawah ini, atau gunakan standar ISO 19650 / pilih manual pada matriks.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                    rule.enabled ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-semibold text-slate-900 cursor-pointer truncate">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={() => {
                          const next = rules.map((r) =>
                            r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                          );
                          onChangeRules(next);
                          runAutoMapping(pdfFiles, modelElements, next, useIso19650);
                        }}
                        className="accent-blue-600"
                      />
                      <span className="truncate">{rule.name}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const next = rules.filter((r) => r.id !== rule.id);
                        onChangeRules(next);
                        runAutoMapping(pdfFiles, modelElements, next, useIso19650);
                      }}
                      className="text-slate-400 hover:text-red-600 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="font-mono text-[11px] bg-slate-100 px-2 py-1 rounded text-slate-700 truncate">
                    /{rule.pattern}/{rule.flags}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono truncate">
                    Target: {rule.targetDiscipline || 'ANY'} · {rule.targetLevel || 'ALL'}
                    {rule.targetZone ? ` · ${rule.targetZone}` : ''}
                    {rule.targetIfcClasses && rule.targetIfcClasses.length > 0
                      ? ` · ${rule.targetIfcClasses.join(',')}`
                      : ''}
                  </div>
                  {rule.sectionBounds && (
                    <div
                      className="text-[10px] font-mono text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 truncate"
                      title={rule.sectionBounds.summaryLabel}
                    >
                      Section: {rule.sectionBounds.summaryLabel || rule.sectionBounds.mode}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Add New RegEx Rule Form */}
          <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Nama Aturan
              </label>
              <input
                type="text"
                value={newRuleName}
                onChange={(e) => setNewRuleName(e.target.value)}
                placeholder="Mis. Balok Lt. 2"
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Pola RegEx / Kata Kunci
              </label>
              <input
                type="text"
                value={newRulePattern}
                onChange={(e) => setNewRulePattern(e.target.value)}
                placeholder="(STAIR|TANGGA|CORE)"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Disiplin
              </label>
              <select
                value={newRuleDiscipline}
                onChange={(e) => setNewRuleDiscipline(e.target.value as DisciplineCode)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
              >
                {Object.entries(DISCIPLINE_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {k} — {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Level (IfcBuildingStorey)
              </label>
              <select
                value={newRuleLevel}
                onChange={(e) => setNewRuleLevel(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
              >
                <option value="ALL">ALL (Semua Lantai)</option>
                {availableStoreys.map((storey) => (
                  <option key={storey} value={storey}>
                    {storey}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-1">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Zona
              </label>
              <input
                type="text"
                value={newRuleZone}
                onChange={(e) => setNewRuleZone(e.target.value.toUpperCase())}
                placeholder="ALL"
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                IfcBuildingElement
              </label>
              <select
                value={newRuleIfcClass}
                onChange={(e) => setNewRuleIfcClass(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
              >
                <option value="ALL">Semua Kelas IFC</option>
                {COMMON_IFC_CLASSES.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-12 space-y-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableRuleSectionBounds}
                  onChange={(e) => setEnableRuleSectionBounds(e.target.checked)}
                  className="accent-blue-600"
                />
                <Scissors className="w-3.5 h-3.5 text-blue-600" />
                <span>
                  Batasi elemen secara spasial untuk gambar Section (IfcGridAxis / Bounding Box 3D)
                </span>
              </label>

              {enableRuleSectionBounds && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Mode Batas Section
                      </label>
                      <select
                        value={ruleSectionMode}
                        onChange={(e) => setRuleSectionMode(e.target.value as SectionMappingMode)}
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                      >
                        <option value="grid_corridor" disabled={modelGridAxes.length === 0}>
                          Koridor Sumbu IfcGridAxis
                        </option>
                        <option value="grid_range" disabled={modelGridAxes.length < 2}>
                          Rentang Antar IfcGridAxis
                        </option>
                        <option value="bbox">Bounding Box 3D (Meter)</option>
                      </select>
                    </div>

                    {ruleSectionMode === 'grid_corridor' && (
                      <>
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Sumbu Grid
                          </label>
                          <select
                            value={ruleSectionAxisId}
                            onChange={(e) => setRuleSectionAxisId(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          >
                            {modelGridAxes.map((ax) => (
                              <option key={ax.id} value={ax.id}>
                                Grid {ax.axisTag} ({ax.axisType})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Lebar (±m)
                          </label>
                          <input
                            type="number"
                            step={0.25}
                            min={0.1}
                            value={ruleSectionCorridorHalfWidth}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v) && v >= 0.05) {
                                setRuleSectionCorridorHalfWidth(v);
                              }
                            }}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          />
                        </div>
                      </>
                    )}

                    {ruleSectionMode === 'grid_range' && (
                      <>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Grid Awal
                          </label>
                          <select
                            value={ruleSectionRangeStartId}
                            onChange={(e) => setRuleSectionRangeStartId(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          >
                            {modelGridAxes.map((ax) => (
                              <option key={ax.id} value={ax.id}>
                                Grid {ax.axisTag}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Grid Akhir
                          </label>
                          <select
                            value={ruleSectionRangeEndId}
                            onChange={(e) => setRuleSectionRangeEndId(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          >
                            {modelGridAxes.map((ax) => (
                              <option key={ax.id} value={ax.id}>
                                Grid {ax.axisTag}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Silang Awal
                          </label>
                          <select
                            value={ruleSectionCrossStartId}
                            onChange={(e) => setRuleSectionCrossStartId(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          >
                            <option value="">--</option>
                            {modelGridAxes.map((ax) => (
                              <option key={ax.id} value={ax.id}>
                                Grid {ax.axisTag}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Silang Akhir
                          </label>
                          <select
                            value={ruleSectionCrossEndId}
                            onChange={(e) => setRuleSectionCrossEndId(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          >
                            <option value="">--</option>
                            {modelGridAxes.map((ax) => (
                              <option key={ax.id} value={ax.id}>
                                Grid {ax.axisTag}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-1">
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Pad (m)
                          </label>
                          <input
                            type="number"
                            step={0.25}
                            min={0}
                            value={ruleSectionRangePadding}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v) && v >= 0) {
                                setRuleSectionRangePadding(v);
                              }
                            }}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          />
                        </div>
                      </>
                    )}

                    {ruleSectionMode === 'bbox' && (
                      <div className="sm:col-span-9 grid grid-cols-3 sm:grid-cols-6 gap-2">
                        <div>
                          <label className="block text-[10px] font-mono text-slate-500">X Min</label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionBboxMin[0]}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v)) {
                                setRuleSectionBboxMin(([_, y, z]) => [v, y, z]);
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-slate-500">X Max</label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionBboxMax[0]}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v)) {
                                setRuleSectionBboxMax(([_, y, z]) => [v, y, z]);
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-slate-500">Y Min</label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionBboxMin[1]}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v)) {
                                setRuleSectionBboxMin(([x, _, z]) => [x, v, z]);
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-slate-500">Y Max</label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionBboxMax[1]}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v)) {
                                setRuleSectionBboxMax(([x, _, z]) => [x, v, z]);
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-slate-500">Z Min</label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionBboxMin[2]}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v)) {
                                setRuleSectionBboxMin(([x, y]) => [x, y, v]);
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-slate-500">Z Max</label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionBboxMax[2]}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value);
                              if (Number.isFinite(v)) {
                                setRuleSectionBboxMax(([x, y]) => [x, y, v]);
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                          />
                        </div>
                      </div>
                    )}

                    {ruleSectionMode !== 'bbox' && (
                      <>
                        <div className="sm:col-span-1">
                          <label className="block text-[10px] font-mono text-slate-500 mb-1">
                            Y Min (m)
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionYMin}
                            placeholder="Min"
                            onChange={(e) => setRuleSectionYMin(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] font-mono text-slate-500 mb-1">
                            Y Max (m)
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            value={ruleSectionYMax}
                            placeholder="Max"
                            onChange={(e) => setRuleSectionYMax(e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                    <div className="flex items-center gap-3 text-[11px] text-slate-600">
                      <span>Uji Spasial:</span>
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name="rule-section-containment"
                          checked={ruleSectionContainment === 'intersects'}
                          onChange={() => setRuleSectionContainment('intersects')}
                          className="accent-blue-600"
                        />
                        <span>Bersinggungan BBox</span>
                      </label>
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="radio"
                          name="rule-section-containment"
                          checked={ruleSectionContainment === 'center'}
                          onChange={() => setRuleSectionContainment('center')}
                          className="accent-blue-600"
                        />
                        <span>Titik Pusat Elemen</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleAddRule}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-md bg-black hover:bg-neutral-800 text-white text-xs font-semibold transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Aturan RegEx</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Mapping Matrix Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Matriks Relasi Dokumen ke Elemen 3D
                </h2>
                <p className="text-[11px] text-slate-500">
                  Hasil pemetaan otomatis dapat disesuaikan kapan saja secara manual per dokumen.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {documents.length} entri
                </span>
                <button
                  type="button"
                  onClick={() => runAutoMapping(pdfFiles, modelElements, rules, useIso19650)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white transition-colors"
                  title="Jalankan ulang pemetaan otomatis"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-white" />
                  <span>Re-Map</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">File PDF</th>
                    <th className="py-2.5 px-3 font-semibold">Zona · Level · Disiplin · Jenis</th>
                    <th className="py-2.5 px-3 font-semibold">Metode</th>
                    <th className="py-2.5 px-3 font-semibold">Elemen IFC Tertaut (Otomatis &amp; Manual)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {documents.map((doc) => (
                    <tr key={doc.id} className="hover:bg-slate-50 align-top">
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-900">
                          {doc.drawingNumber}
                        </div>
                        <div className="text-slate-500 font-mono text-[11px] truncate max-w-[185px]">
                          {doc.fileName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                        <div>
                          {doc.zone || 'Z01'} · {doc.level} · {doc.discipline}
                        </div>
                        {doc.drawingType && (
                          <div className="text-blue-700 font-semibold">
                            Jenis: {doc.drawingType}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        <div className="font-medium whitespace-nowrap">{doc.matchSource}</div>
                        {doc.matchedRuleName && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                            {doc.matchedRuleName}
                          </div>
                        )}
                        {doc.sectionFilter?.summaryLabel && (
                          <div
                            className="mt-0.5 text-[10px] font-mono text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5 truncate max-w-[180px]"
                            title={doc.sectionFilter.summaryLabel}
                          >
                            {doc.sectionFilter.summaryLabel}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 space-y-1.5">
                        <div className="flex flex-wrap gap-1">
                          {modelElements.slice(0, 5).map((el) => {
                            const linked = doc.linkedElementIds.includes(el.id);
                            const chipLabel = el.tag
                              ? `${el.ifcClass} · ${el.tag}`
                              : el.expressId
                                ? `${el.ifcClass} #${el.expressId}`
                                : `${el.ifcClass} (${el.id})`;
                            return (
                              <button
                                key={el.id}
                                type="button"
                                title={`${el.ifcClass} | ${el.name} | Storey: ${el.storeyName || el.level}${el.material ? ` | ${el.material}` : ''}`}
                                onClick={() => toggleElementLink(doc.id, el.id)}
                                className={`px-1.5 py-0.5 rounded font-mono text-[10px] border transition-colors ${
                                  linked
                                    ? 'bg-black text-white border-black font-semibold'
                                    : 'bg-neutral-700 text-white/80 border-neutral-600 hover:bg-black hover:text-white'
                                }`}
                              >
                                {chipLabel}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] text-slate-600 font-mono">
                            {doc.linkedElementIds.length} elemen tertaut
                          </span>
                          <button
                            type="button"
                            disabled={modelElements.length === 0}
                            onClick={() => setManualModalDocId(doc.id)}
                            className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 disabled:opacity-40 text-[11px] font-semibold text-white transition-colors"
                          >
                            Pilih Manual...
                          </button>
                          <button
                            type="button"
                            disabled={modelElements.length === 0}
                            onClick={() => setSectionModalDocId(doc.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-black hover:bg-neutral-800 disabled:opacity-40 text-[11px] font-semibold text-white transition-colors"
                            title="Petakan dokumen gambar section berdasarkan batas IfcGridAxis & Bounding Box 3D"
                          >
                            <Scissors className="w-3 h-3" />
                            <span>Section Grid/BBox...</span>
                          </button>
                          {(doc.matchSource === 'Manual' ||
                            doc.matchSource === 'Section Grid/BBox') && (
                            <button
                              type="button"
                              onClick={() => handleReAutoMapDoc(doc.id)}
                              className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 text-[11px] font-semibold text-white transition-colors"
                            >
                              Auto-Map
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {documents.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-500">
                        {pdfFiles.length > 0
                          ? 'Matriks relasi masih kosong. Atur ISO 19650 / aturan RegEx lalu klik tombol Re-Map untuk memetakan PDF ke elemen 3D.'
                          : 'Unggah file PDF atau buka Folder Paket untuk mulai memetakan dokumen.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
        </div>
      </div>

      {manualModalDocId && (() => {
        const targetDoc = documents.find((d) => d.id === manualModalDocId);
        if (!targetDoc) return null;
        return (
          <ManualElementMapperModal
            doc={targetDoc}
            elements={modelElements}
            onSetLinkedElements={handleSetLinkedElements}
            onReAutoMapDoc={handleReAutoMapDoc}
            onClose={() => setManualModalDocId(null)}
          />
        );
      })()}

      {sectionModalDocId && (() => {
        const targetDoc = documents.find((d) => d.id === sectionModalDocId);
        if (!targetDoc) return null;
        return (
          <SectionGridMapperModal
            doc={targetDoc}
            elements={modelElements}
            gridAxes={modelGridAxes}
            modelBoundingBox={modelBoundingBox}
            onApplySectionMapping={handleApplySectionMapping}
            onClose={() => setSectionModalDocId(null)}
          />
        );
      })()}
    </div>
  );
};
