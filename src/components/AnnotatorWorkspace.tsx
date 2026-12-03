import React, { lazy, Suspense, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  FileText,
  FolderArchive,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  AnnotationItem,
  Captured3DSnapshot,
  IntegrityReport,
  LoadedFileEntry,
  ManifestDocument,
  ManifestV1,
  ViewerTab,
} from '../types/velodocs';
import { DynamicLinkIndex } from './DynamicLinkIndex';
import type { IfcSceneLoadResult, Viewport3DHandle } from './Viewport3D';

const Viewport3D = lazy(() =>
  import('./Viewport3D').then((module) => ({ default: module.Viewport3D }))
);
const PdfWorkspace = lazy(() =>
  import('./PdfWorkspace').then((module) => ({ default: module.PdfWorkspace }))
);

const EMPTY_ELEMENTS: ManifestV1['model']['elements'] = [];
const EMPTY_DOCS: ManifestDocument[] = [];

interface AnnotatorWorkspaceProps {
  manifest: ManifestV1 | null;
  loadedFiles: Map<string, LoadedFileEntry>;
  integrityReport: IntegrityReport;
  isEmbeddedDeliverable: boolean;
  modelFileEntry: LoadedFileEntry | null;
  viewerTab: ViewerTab;
  onChangeViewerTab: (tab: ViewerTab) => void;
  hasVisitedPdf: boolean;
  selectedElementId: string | null;
  onSelectElement: (id: string | null) => void;
  activeDoc: ManifestDocument | null;
  onSelectDoc: (doc: ManifestDocument | null) => void;
  annotations: AnnotationItem[];
  onChangeAnnotations: React.Dispatch<React.SetStateAction<AnnotationItem[]>>;
  captures: Captured3DSnapshot[];
  onCaptureToPlus: (dataUrl: string, caption: string, elementId?: string) => void;
  onRestoreMissingFiles: (files: FileList) => void;
  onToggleIntegritySimulation?: () => void;
  onDownloadOfflineZip: () => void;
  onNotify: (msg: string) => void;
  onLoadIfcScene?: (
    ifcBytes: Uint8Array,
    elements: ManifestV1['model']['elements']
  ) => Promise<IfcSceneLoadResult>;
}

export const AnnotatorWorkspace: React.FC<AnnotatorWorkspaceProps> = ({
  manifest,
  loadedFiles,
  integrityReport,
  isEmbeddedDeliverable,
  modelFileEntry,
  viewerTab,
  onChangeViewerTab,
  hasVisitedPdf,
  selectedElementId,
  onSelectElement,
  activeDoc,
  onSelectDoc,
  annotations,
  onChangeAnnotations,
  captures,
  onCaptureToPlus,
  onRestoreMissingFiles,
  onToggleIntegritySimulation,
  onDownloadOfflineZip,
  onNotify,
  onLoadIfcScene,
}) => {
  const viewport3DRef = useRef<Viewport3DHandle | null>(null);

  const handleClearElementFilter = useCallback(() => {
    onSelectElement(null);
  }, [onSelectElement]);

  const handleOpenDocument = useCallback(
    (doc: ManifestDocument) => {
      onSelectDoc(doc);
      onChangeViewerTab('pdf');
    },
    [onSelectDoc, onChangeViewerTab]
  );

  const handleRequestLive3DCaptureFromPdf = useCallback(() => {
    if (!viewport3DRef.current) return null;
    return viewport3DRef.current.captureSnapshot();
  }, []);

  const handleJumpToElement3D = useCallback(
    (eid: string) => {
      onSelectElement(eid);
      onChangeViewerTab('split');
      requestAnimationFrame(() => {
        viewport3DRef.current?.focusElement(eid);
      });
    },
    [onSelectElement, onChangeViewerTab]
  );

  return (
    <div className="h-full w-full flex flex-col min-h-0">
      {/* Workspace Secondary Bar (2-Tab Switcher + Integrity Status) */}
      <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeViewerTab('split')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-colors whitespace-nowrap shrink-0 bg-white text-black ${
                viewerTab === 'split'
                  ? 'font-semibold border border-black shadow-sm'
                  : 'font-medium border border-transparent opacity-70 hover:opacity-100 hover:border-slate-300'
              }`}
            >
              <Box className="w-3.5 h-3.5 text-black" />
              <span>Tab 1: 3D Viewer + Link Index</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewerTab('pdf')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-colors whitespace-nowrap shrink-0 bg-white text-black ${
                viewerTab === 'pdf'
                  ? 'font-semibold border border-black shadow-sm'
                  : 'font-medium border border-transparent opacity-70 hover:opacity-100 hover:border-slate-300'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-black" />
              <span>Tab 2: PDF Viewer + Notasi</span>
            </button>
          </div>

          {manifest && (
            <div className="hidden lg:flex items-center gap-2 text-xs text-slate-600 min-w-0">
              <span className="font-semibold text-slate-900 truncate max-w-[320px]">
                {manifest.projectName}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div
            className={`inline-flex items-center gap-1.5 text-xs font-medium tabular-nums ${
              integrityReport.status === 'VALID' ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {integrityReport.status === 'VALID' ? (
              <ShieldCheck className="w-4 h-4 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0" />
            )}
            <span>
              {integrityReport.status === 'VALID'
                ? `Terverifikasi (${integrityReport.foundCount}/${integrityReport.totalRequired} PDF)`
                : `Terkunci (${integrityReport.foundCount}/${integrityReport.totalRequired} PDF)`}
            </span>
          </div>

          {!isEmbeddedDeliverable && onToggleIntegritySimulation && (
            <button
              type="button"
              onClick={onToggleIntegritySimulation}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {integrityReport.status === 'VALID' ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  <span>Simulasi PDF Hilang</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Pulihkan Paket Lengkap</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onDownloadOfflineZip}
            disabled={loadedFiles.size === 0}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
          >
            <FolderArchive className="w-3.5 h-3.5 text-white" />
            <span>Unduh Paket Offline (.zip)</span>
          </button>
        </div>
      </div>

      {/* Main Split / PDF Workspace */}
      <div className="flex-1 min-h-0 relative">
        {/* TAB 1: Split Screen 3D Viewer + Dynamic Link Index */}
        <div
          className={`absolute inset-0 grid grid-cols-1 lg:grid-cols-12 ${
            viewerTab === 'split'
              ? 'opacity-100 pointer-events-auto z-10'
              : 'opacity-0 pointer-events-none z-0'
          }`}
        >
          <div className="lg:col-span-8 h-full min-h-[340px]">
            <Suspense fallback={<WorkspaceLoading label="Memuat Viewer 3D..." />}>
              <Viewport3D
                ref={viewport3DRef}
                elements={manifest?.model.elements || EMPTY_ELEMENTS}
                gridAxes={manifest?.model.gridAxes}
                modelBoundingBox={manifest?.model.boundingBox}
                modelFile={modelFileEntry}
                selectedElementId={selectedElementId}
                onSelectElement={onSelectElement}
                integrityReport={integrityReport}
                onRestoreMissingFiles={onRestoreMissingFiles}
                isPlusMode={true}
                onCaptureToPlus={onCaptureToPlus}
                onLoadIfcScene={onLoadIfcScene}
              />
            </Suspense>
          </div>

          <div className="lg:col-span-4 h-full min-h-[280px] overflow-hidden">
            <DynamicLinkIndex
              documents={manifest?.documents || EMPTY_DOCS}
              elements={manifest?.model.elements || EMPTY_ELEMENTS}
              selectedElementId={selectedElementId}
              onClearElementFilter={handleClearElementFilter}
              onOpenDocument={handleOpenDocument}
              integrityReport={integrityReport}
              activeDocId={activeDoc?.id || null}
            />
          </div>
        </div>

        {/* TAB 2: Fullscreen PDF Viewer (+ VeloDocs+ Annotation & 3D Capture Layer) */}
        <div
          className={`absolute inset-0 ${
            viewerTab === 'pdf'
              ? 'opacity-100 pointer-events-auto z-20'
              : 'opacity-0 pointer-events-none z-0'
          }`}
          aria-hidden={viewerTab !== 'pdf'}
        >
          {hasVisitedPdf && (
            <Suspense fallback={<WorkspaceLoading label="Memuat PDF..." />}>
              <PdfWorkspace
                documents={manifest?.documents || EMPTY_DOCS}
                files={loadedFiles}
                activeDoc={activeDoc}
                onSelectDoc={onSelectDoc}
                onJumpToElement3D={handleJumpToElement3D}
                integrityReport={integrityReport}
                isPlusMode={true}
                annotations={annotations}
                onChangeAnnotations={onChangeAnnotations}
                captures={captures}
                onRequestLive3DCapture={handleRequestLive3DCaptureFromPdf}
                onNotify={onNotify}
              />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
};

export function WorkspaceLoading({ label }: { label: string }) {
  return (
    <div className="h-full w-full flex items-center justify-center bg-slate-50 text-sm text-slate-500">
      {label}
    </div>
  );
}
