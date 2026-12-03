import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  AnnotationItem,
  Captured3DSnapshot,
  IntegrityReport,
  LoadedFileEntry,
  ManifestDocument,
  ManifestV1,
  ViewerTab,
} from './types/velodocs';
import { verifyPackageIntegrity } from './utils/integrity';
import { readEmbeddedMonolithPayload } from './utils/monolithExporter';
import { buildFilesFromEmbeddedPayload, mergeRestoredFiles } from './utils/monolithBootstrap';
import { exportOfflineZipDual } from './utils/fileTransfer';
import { AnnotatorWorkspace } from './components/AnnotatorWorkspace';

const AboutModal = lazy(() =>
  import('./components/AboutModal').then((module) => ({ default: module.AboutModal }))
);

const INITIAL_INTEGRITY: IntegrityReport = {
  status: 'UNLOADED',
  totalRequired: 0,
  foundCount: 0,
  missingFiles: [],
  verifiedFiles: [],
  extraPdfFiles: [],
  checkedAt: '',
  summaryMessage: 'Memuat paket proyek...',
};

export default function StandaloneApp() {
  const [viewerTab, setViewerTab] = useState<ViewerTab>('split');
  const [manifest, setManifest] = useState<ManifestV1 | null>(null);
  const [loadedFiles, setLoadedFiles] = useState<Map<string, LoadedFileEntry>>(new Map());
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport>(INITIAL_INTEGRITY);
  const [isLoadingPackage, setIsLoadingPackage] = useState(true);
  const [packageNotice, setPackageNotice] = useState<string | null>(null);

  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<ManifestDocument | null>(null);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [hasVisitedPdf, setHasVisitedPdf] = useState(false);

  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [captures, setCaptures] = useState<Captured3DSnapshot[]>([]);

  useEffect(() => {
    if (viewerTab === 'pdf') setHasVisitedPdf(true);
  }, [viewerTab]);

  const showNotice = useCallback((msg: string) => {
    setPackageNotice(msg);
    setTimeout(() => {
      setPackageNotice((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const applyPackageState = useCallback(
    async (nextManifest: ManifestV1 | null, nextFiles: Map<string, LoadedFileEntry>) => {
      setManifest(nextManifest);
      setLoadedFiles(nextFiles);
      const report = await verifyPackageIntegrity(nextManifest, nextFiles);
      setIntegrityReport(report);

      if (nextManifest && nextManifest.documents.length > 0) {
        setActiveDoc((prev) => {
          if (prev && nextManifest.documents.some((d) => d.id === prev.id)) return prev;
          return nextManifest.documents[0];
        });
      } else {
        setActiveDoc(null);
      }

      if (report.status !== 'VALID') {
        setSelectedElementId(null);
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const payload = await readEmbeddedMonolithPayload();
        if (!mounted) return;
        if (!payload) {
          await applyPackageState(null, new Map());
          setPackageNotice('Payload monolit tidak ditemukan atau tidak valid.');
          return;
        }
        const initialMap = await buildFilesFromEmbeddedPayload(payload);
        if (!mounted) return;
        await applyPackageState(payload.manifest, initialMap);
      } catch (error) {
        if (mounted) {
          setPackageNotice(
            error instanceof Error
              ? `Gagal mendekode paket monolit: ${error.message}`
              : 'Gagal mendekode paket monolit.'
          );
        }
      } finally {
        if (mounted) setIsLoadingPackage(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [applyPackageState]);

  const handleRestoreMissingFiles = useCallback(
    async (fileList: FileList) => {
      const { nextManifest, nextMap } = await mergeRestoredFiles(fileList, loadedFiles, manifest);
      await applyPackageState(nextManifest, nextMap);
      showNotice('Berkas PDF ditambahkan — pemeriksaan integritas dijalankan ulang.');
    },
    [loadedFiles, manifest, applyPackageState, showNotice]
  );

  const handleDownloadOfflineZip = useCallback(async () => {
    if (!manifest) return;
    try {
      const defaultZipName = `${manifest.projectCode || 'VeloDocs'}_Offline_Deliverable.zip`;
      const res = await exportOfflineZipDual(defaultZipName, loadedFiles);
      if (res.saved) {
        showNotice(`Paket offline tersimpan ke "${res.path || defaultZipName}".`);
      }
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Gagal mengekspor paket offline (.zip).'
      );
    }
  }, [manifest, loadedFiles, showNotice]);

  const handleCaptureToPlus = useCallback(
    (dataUrl: string, caption: string, elementId?: string) => {
      const snap: Captured3DSnapshot = {
        id: `snap-${Date.now()}`,
        dataUrl,
        caption,
        elementId,
        capturedAt: new Date().toISOString(),
      };
      setCaptures((prev) => [snap, ...prev]);

      if (activeDoc) {
        const autoItem: AnnotationItem = {
          id: `cap3d-${Date.now()}`,
          docId: activeDoc.id,
          page: activeDoc.defaultPage || 1,
          kind: 'capture3d',
          x: 0.62,
          y: 0.1,
          w: 0.32,
          h: 0.28,
          dataUrl,
          caption,
          elementId,
          color: '#2563eb',
          strokeWidth: 2,
          createdAt: new Date().toISOString(),
          author: 'VeloDocs+ 3D Capture',
        };
        setAnnotations((prev) => [...prev, autoItem]);
        setViewerTab('pdf');
        showNotice(`Snapshot 3D disisipkan ke halaman PDF "${activeDoc.drawingNumber}".`);
      }
    },
    [activeDoc, showNotice]
  );

  const modelFileEntry = useMemo(() => {
    for (const f of loadedFiles.values()) {
      if (/\.(glb|gltf)$/i.test(f.name)) {
        return f;
      }
    }
    return null;
  }, [loadedFiles]);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      <header className="h-14 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-8 shrink-0">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          VeloDocs Suite
        </span>

        <nav className="flex items-center gap-2 text-sm font-medium overflow-x-auto">
          <span className="px-3.5 py-1.5 rounded-t-md bg-white text-black whitespace-nowrap shrink-0 border-b-2 border-black font-semibold">
            VeloDocs+ Annotator
          </span>
        </nav>

        <div className="shrink-0 flex items-center">
          <button
            type="button"
            onClick={() => setShowAboutModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-semibold transition-colors whitespace-nowrap"
            title="Tentang VeloDocs"
          >
            <Info className="w-3.5 h-3.5 text-slate-700" />
            <span>About</span>
          </button>
        </div>
      </header>

      {packageNotice && (
        <div className="bg-slate-900 text-white px-6 py-2 text-xs flex items-center justify-between shrink-0">
          <span>{packageNotice}</span>
          <button
            type="button"
            onClick={() => setPackageNotice(null)}
            className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 text-white border border-neutral-700 ml-4"
          >
            Tutup
          </button>
        </div>
      )}

      <main className="flex-1 min-h-0 relative">
        {isLoadingPackage ? (
          <div className="h-full w-full flex items-center justify-center bg-slate-50">
            <div className="text-center space-y-2">
              <p className="font-display text-base font-semibold text-slate-900">
                Memeriksa Integritas Paket VeloDocs...
              </p>
              <p className="text-xs text-slate-500">
                Memvalidasi manifest paket dan seluruh dokumen PDF gambar kerja.
              </p>
            </div>
          </div>
        ) : (
          <AnnotatorWorkspace
            manifest={manifest}
            loadedFiles={loadedFiles}
            integrityReport={integrityReport}
            isEmbeddedDeliverable={true}
            modelFileEntry={modelFileEntry}
            viewerTab={viewerTab}
            onChangeViewerTab={setViewerTab}
            hasVisitedPdf={hasVisitedPdf}
            selectedElementId={selectedElementId}
            onSelectElement={setSelectedElementId}
            activeDoc={activeDoc}
            onSelectDoc={setActiveDoc}
            annotations={annotations}
            onChangeAnnotations={setAnnotations}
            captures={captures}
            onCaptureToPlus={handleCaptureToPlus}
            onRestoreMissingFiles={handleRestoreMissingFiles}
            onDownloadOfflineZip={handleDownloadOfflineZip}
            onNotify={showNotice}
          />
        )}
      </main>

      {showAboutModal && (
        <Suspense fallback={null}>
          <AboutModal onClose={() => setShowAboutModal(false)} />
        </Suspense>
      )}
    </div>
  );
}
