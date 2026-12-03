import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import {
  AnnotationItem,
  Captured3DSnapshot,
  IntegrityReport,
  LoadedFileEntry,
  ManifestDocument,
  ManifestV1,
  MappingRule,
  SuiteModule,
  ViewerTab,
} from './types/velodocs';
import { computeSha256Hex, mapWithConcurrency, verifyPackageIntegrity } from './utils/integrity';
import { DEFAULT_MAPPING_RULES } from './utils/iso19650';
import { createSampleDeliverablePackage } from './utils/samplePackage';
import { decodeGlbFromMonolithPayload } from './utils/glbPayload';
import {
  readEmbeddedMonolithPayload,
  type DecodedMonolithPayload,
} from './utils/monolithExporter';
import { buildFilesFromEmbeddedPayload, mergeRestoredFiles } from './utils/monolithBootstrap';
import {
  exportOfflineZipDual,
  isTauriRuntime,
  pickDirectoryPath,
  scanPackageFolderNative,
} from './utils/fileTransfer';
import { AnnotatorWorkspace, WorkspaceLoading } from './components/AnnotatorWorkspace';

const ManifestGenerator = lazy(() =>
  import('./components/ManifestGenerator').then((module) => ({
    default: module.ManifestGenerator,
  }))
);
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

export default function App() {
  const [embeddedPayload, setEmbeddedPayload] = useState<DecodedMonolithPayload | null>(null);
  const [isEmbeddedPayloadLoading, setIsEmbeddedPayloadLoading] = useState(true);
  const isEmbeddedDeliverable = Boolean(embeddedPayload);

  const [suiteModule, setSuiteModule] = useState<SuiteModule>('plus');
  const [viewerTab, setViewerTab] = useState<ViewerTab>('split');

  const [manifest, setManifest] = useState<ManifestV1 | null>(null);
  const [loadedFiles, setLoadedFiles] = useState<Map<string, LoadedFileEntry>>(new Map());
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport>(INITIAL_INTEGRITY);
  const [isLoadingPackage, setIsLoadingPackage] = useState(true);
  const [isDemoPackage, setIsDemoPackage] = useState(false);
  const [packageNotice, setPackageNotice] = useState<string | null>(null);
  const [mappingRules, setMappingRules] = useState<MappingRule[]>(DEFAULT_MAPPING_RULES);
  const [folderLoadNonce, setFolderLoadNonce] = useState(0);
  const [folderResetPending, setFolderResetPending] = useState(false);

  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<ManifestDocument | null>(null);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [hasVisitedPdf, setHasVisitedPdf] = useState(false);

  // VeloDocs+ Annotations & 3D Viewport Captures
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [captures, setCaptures] = useState<Captured3DSnapshot[]>([]);

  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    readEmbeddedMonolithPayload()
      .then((payload) => {
        if (mounted) setEmbeddedPayload(payload);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setPackageNotice(
          error instanceof Error
            ? `Gagal membaca payload monolit: ${error.message}`
            : 'Gagal membaca payload monolit.'
        );
      })
      .finally(() => {
        if (mounted) setIsEmbeddedPayloadLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (viewerTab === 'pdf') setHasVisitedPdf(true);
  }, [viewerTab]);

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

  // Bootstrap Embedded Monolith Payload OR default Offline-First Sample Deliverable Package
  useEffect(() => {
    if (isEmbeddedPayloadLoading) return;
    let mounted = true;
    (async () => {
      try {
        if (embeddedPayload) {
          const initialMap = await buildFilesFromEmbeddedPayload(embeddedPayload);
          if (!mounted) return;
          setIsDemoPackage(false);
          await applyPackageState(embeddedPayload.manifest, initialMap);
        } else {
          const pkg = await createSampleDeliverablePackage();
          if (!mounted) return;
          setIsDemoPackage(true);
          await applyPackageState(pkg.manifest, pkg.files);
        }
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
  }, [applyPackageState, embeddedPayload, isEmbeddedPayloadLoading]);

  const showNotice = useCallback((msg: string) => {
    setPackageNotice(msg);
    setTimeout(() => {
      setPackageNotice((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const ingestFileEntries = async (entries: LoadedFileEntry[]) => {
    setIsLoadingPackage(true);
    try {
      // Unpack .zip deliverable only if no loose .ifc or .pdf files are already present
      const hasDirectBimOrPdf = entries.some((e) => /\.(ifc|pdf)$/i.test(e.name));
      const zipEntry = !hasDirectBimOrPdf
        ? entries.find((e) => e.name.toLowerCase().endsWith('.zip'))
        : undefined;
      if (zipEntry) {
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(zipEntry.bytes);
        const zipEntries = Object.entries(zip.files).filter(([, zipObj]) => !zipObj.dir);
        entries = await mapWithConcurrency(zipEntries, 6, async ([relPath, zipObj]) => {
          const bytes = await zipObj.async('uint8array');
          const fileName = relPath.split('/').pop() || relPath;
          const sha256 = fileName.toLowerCase().endsWith('.pdf')
            ? await computeSha256Hex(bytes)
            : undefined;
          return {
            name: fileName,
            relativePath: relPath,
            size: bytes.byteLength,
            type: fileName.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
            bytes,
            sha256,
          } satisfies LoadedFileEntry;
        });
      }

      const fileMap = new Map<string, LoadedFileEntry>();
      let parsedManifest: ManifestV1 | null = null;
      let hasExternalModel = false;

      for (const item of entries) {
        fileMap.set(item.relativePath, item);
        if (/\.ifc$/i.test(item.name) || (Boolean(embeddedPayload) && /\.(glb|gltf)$/i.test(item.name))) {
          hasExternalModel = true;
        }
        if (item.name.toLowerCase() === 'manifest.json') {
          try {
            const txt = new TextDecoder().decode(item.bytes);
            parsedManifest = JSON.parse(txt) as ManifestV1;
          } catch {
            parsedManifest = null;
          }
        }
      }

      if (embeddedPayload) {
        if (!parsedManifest) {
          parsedManifest = embeddedPayload.manifest;
        }
        if (!hasExternalModel) {
          const glbBytes = await decodeGlbFromMonolithPayload(
            embeddedPayload.modelGlbBase64,
            embeddedPayload.modelGlbEncoding
          );
          fileMap.set(embeddedPayload.modelFileName, {
            name: embeddedPayload.modelFileName,
            relativePath: embeddedPayload.modelFileName,
            size: glbBytes.byteLength,
            type: 'model/gltf-binary',
            bytes: glbBytes,
          });
        }
      }

      if (!embeddedPayload) {
        setIsDemoPackage(false);
        setAnnotations([]);
        setCaptures([]);
        setMappingRules([]);
        setFolderLoadNonce((n) => n + 1);
        setFolderResetPending(true);
      }

      // When opening a folder in Package Generator, purge demo/prior manifest so RegEx rules & Matrix reset empty
      const nextManifest =
        !embeddedPayload && suiteModule === 'generator' ? null : parsedManifest;
      await applyPackageState(nextManifest, fileMap);

      if (!embeddedPayload && suiteModule === 'generator') {
        const ifcCount = entries.filter((f) => /\.ifc$/i.test(f.name)).length;
        const pdfCount = entries.filter((f) => /\.pdf$/i.test(f.name)).length;
        showNotice(
          `Folder paket dibuka (${ifcCount} IFC, ${pdfCount} PDF). Demo dikeluarkan serta Aturan RegEx & Matriks Relasi direset kosong.`
        );
      } else {
        showNotice(
          parsedManifest
            ? `Paket "${parsedManifest.projectName}" dimuat (${entries.length} berkas).`
            : 'Folder dimuat, namun manifest paket tidak valid atau tidak ditemukan.'
        );
      }
    } finally {
      setIsLoadingPackage(false);
    }
  };

  // Native Tauri folder picker -> File System Access API -> webkitdirectory fallback
  const handleOpenProjectFolder = async () => {
    if (isTauriRuntime()) {
      try {
        const selectedDir = await pickDirectoryPath('Pilih Folder Paket VeloDocs');
        if (!selectedDir) return;
        setIsLoadingPackage(true);
        const collected = await scanPackageFolderNative(selectedDir);
        await ingestFileEntries(collected);
        return;
      } catch (err) {
        setIsLoadingPackage(false);
        showNotice(
          err instanceof Error
            ? `Gagal membaca folder: ${err.message}`
            : 'Gagal membaca folder paket di desktop.'
        );
        return;
      }
    }

    const win = window as Window & {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    };

    const isPackageRelevantFile = (name: string) =>
      /\.(ifc|pdf|json|zip|glb|gltf)$/i.test(name);

    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await win.showDirectoryPicker();
        const pendingFiles: Array<{
          handle: FileSystemFileHandle;
          name: string;
          rel: string;
        }> = [];

        const walk = async (handle: FileSystemDirectoryHandle, prefix: string) => {
          const dir = handle as FileSystemDirectoryHandle & {
            entries: () => AsyncIterable<[string, FileSystemHandle]>;
          };
          for await (const [name, child] of dir.entries()) {
            const rel = prefix ? `${prefix}/${name}` : name;
            if (child.kind === 'file') {
              if (!isPackageRelevantFile(name)) continue;
              pendingFiles.push({
                handle: child as FileSystemFileHandle,
                name,
                rel,
              });
            } else if (child.kind === 'directory') {
              await walk(child as FileSystemDirectoryHandle, rel);
            }
          }
        };

        await walk(dirHandle, '');
        const collected = await mapWithConcurrency(pendingFiles, 6, async ({ handle, name, rel }) => {
          const file = await handle.getFile();
          const bytes = new Uint8Array(await file.arrayBuffer());
          const sha256 = name.toLowerCase().endsWith('.pdf')
            ? await computeSha256Hex(bytes)
            : undefined;
          return {
            name,
            relativePath: rel,
            size: file.size,
            type: file.type,
            bytes,
            sha256,
          } satisfies LoadedFileEntry;
        });
        await ingestFileEntries(collected);
        return;
      } catch (err) {
        // User cancelled or iframe blocked directory picker -> fallback to input
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    folderInputRef.current?.click();
  };

  const handleFolderInputChange = async (fileList: FileList) => {
    const relevant = Array.from(fileList).filter((file) =>
      /\.(ifc|pdf|json|zip|glb|gltf)$/i.test(file.name)
    );
    const collected = await mapWithConcurrency(relevant, 6, async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const rel =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      // Strip root folder prefix if webkitRelativePath includes top folder name
      const parts = rel.split('/');
      const cleanRel = parts.length > 1 ? parts.slice(1).join('/') : rel;
      const sha256 = file.name.toLowerCase().endsWith('.pdf')
        ? await computeSha256Hex(bytes)
        : undefined;
      return {
        name: file.name,
        relativePath: cleanRel,
        size: file.size,
        type: file.type,
        bytes,
        sha256,
      } satisfies LoadedFileEntry;
    });
    await ingestFileEntries(collected);
  };

  // Restore missing PDF files directly onto the current loaded package
  const handleRestoreMissingFiles = useCallback(
    async (fileList: FileList) => {
      const { nextManifest, nextMap } = await mergeRestoredFiles(fileList, loadedFiles, manifest);
      await applyPackageState(nextManifest, nextMap);
      showNotice('Berkas PDF ditambahkan — pemeriksaan integritas dijalankan ulang.');
    },
    [loadedFiles, manifest, applyPackageState, showNotice]
  );

  // Simulate missing PDF to test Fail-Safe Integrity Lock, or restore full sample package
  const handleToggleIntegritySimulation = useCallback(async () => {
    if (integrityReport.status === 'VALID' && manifest && manifest.documents.length > 1) {
      // Remove one PDF from loadedFiles to trigger Package Incomplete lock
      const targetDoc = manifest.documents[1];
      const nextMap = new Map(loadedFiles);
      for (const [key, entry] of nextMap.entries()) {
        if (entry.name.toLowerCase() === targetDoc.fileName.toLowerCase()) {
          nextMap.delete(key);
        }
      }
      await applyPackageState(manifest, nextMap);
      showNotice(`Simulasi: File "${targetDoc.fileName}" dihapus untuk menguji kunci 3D.`);
    } else {
      setIsLoadingPackage(true);
      const pkg = await createSampleDeliverablePackage();
      setIsDemoPackage(true);
      setMappingRules(DEFAULT_MAPPING_RULES);
      setFolderResetPending(false);
      await applyPackageState(pkg.manifest, pkg.files);
      setIsLoadingPackage(false);
      showNotice('Paket sampel dipulihkan lengkap dan terverifikasi.');
    }
  }, [integrityReport.status, manifest, loadedFiles, applyPackageState, showNotice]);

  const handleDownloadSampleZip = useCallback(async () => {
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

  const handleLoadIfcScene = useCallback(
    async (ifcBytes: Uint8Array, elems: ManifestV1['model']['elements']) => {
      const { buildIfcThreeScene } = await import('./utils/ifcLoader');
      return buildIfcThreeScene(ifcBytes, elems);
    },
    []
  );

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

      // Automatically insert onto active PDF page and switch to Tab 2 if desired, or notify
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
    [activeDoc]
  );

  const modelFileEntry = React.useMemo(() => {
    for (const f of loadedFiles.values()) {
      if (/\.ifc$/i.test(f.name) || (isEmbeddedDeliverable && /\.(glb|gltf)$/i.test(f.name))) {
        return f;
      }
    }
    return null;
  }, [loadedFiles, isEmbeddedDeliverable]);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* Hidden Folder / ZIP Input */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleFolderInputChange(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* TOP BAR CONTRACT: 1 row, 3 clean zones separated by gap-8 */}
      <header className="h-14 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-8 shrink-0">
        {/* Zone 1: Single text element wordmark */}
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          VeloDocs Suite
        </span>

        {/* Zone 2: Clean single-line navigation tabs (Light theme: white bg, black text) */}
        <nav className="flex items-center gap-2 text-sm font-medium overflow-x-auto">
          <button
            type="button"
            onClick={() => setSuiteModule('plus')}
            className={`px-3.5 py-1.5 rounded-t-md bg-white text-black transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              suiteModule === 'plus'
                ? 'border-black font-semibold'
                : 'border-transparent hover:border-slate-300 opacity-70 hover:opacity-100'
            }`}
          >
            VeloDocs+ Annotator
          </button>
          {!isEmbeddedDeliverable && (
            <button
              type="button"
              onClick={() => setSuiteModule('generator')}
              className={`px-3.5 py-1.5 rounded-t-md bg-white text-black transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                suiteModule === 'generator'
                  ? 'border-black font-semibold'
                  : 'border-transparent hover:border-slate-300 opacity-70 hover:opacity-100'
              }`}
            >
              Package Generator
            </button>
          )}
        </nav>

        {/* Zone 3: About trigger */}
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

      {/* Subtle transient feedback banner */}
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

      {/* Main Content Workspace */}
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
        ) : suiteModule === 'generator' ? (
          <Suspense fallback={<WorkspaceLoading label="Memuat Generator..." />}>
            <ManifestGenerator
              initialManifest={manifest}
              initialFiles={loadedFiles}
              isDemoPackage={isDemoPackage}
              rules={mappingRules}
              onChangeRules={setMappingRules}
              folderLoadNonce={folderLoadNonce}
              folderResetPending={folderResetPending}
              onConsumeFolderReset={() => setFolderResetPending(false)}
              onClearPackage={async () => {
                setIsDemoPackage(false);
                setMappingRules([]);
                setFolderResetPending(false);
                await applyPackageState(null, new Map());
              }}
              onOpenProjectFolder={handleOpenProjectFolder}
              onLaunchInViewer={async (nextManifest, nextFiles, targetMode) => {
                if (isDemoPackage) {
                  setAnnotations([]);
                  setCaptures([]);
                }
                setIsDemoPackage(false);
                setFolderResetPending(false);
                await applyPackageState(nextManifest, nextFiles);
                setSuiteModule(targetMode);
                setViewerTab('split');
                showNotice(
                  `Paket proyek (${nextManifest.documents.length} PDF, ${nextManifest.model.elementCount} elemen 3D) dimuat ke VeloDocs+ Annotator.`
                );
              }}
            />
          </Suspense>
        ) : (
          <AnnotatorWorkspace
            manifest={manifest}
            loadedFiles={loadedFiles}
            integrityReport={integrityReport}
            isEmbeddedDeliverable={isEmbeddedDeliverable}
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
            onToggleIntegritySimulation={handleToggleIntegritySimulation}
            onDownloadOfflineZip={handleDownloadSampleZip}
            onNotify={showNotice}
            onLoadIfcScene={handleLoadIfcScene}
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
