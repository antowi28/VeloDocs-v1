import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ArrowUpRight,
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  FileText,
  Image as ImageIcon,
  Minus,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AnnotationItem,
  AnnotationTool,
  Capture3DAnnotation,
  Captured3DSnapshot,
  IntegrityReport,
  LoadedFileEntry,
  ManifestDocument,
} from '../types/velodocs';
import { exportAnnotatedPdfBytes } from '../utils/pdfExport';
import { readPdfBytes, saveBinaryFileDual } from '../utils/fileTransfer';
import { computeSha256Hex } from '../utils/integrity';

function resolvePdfWorkerSrc(url: string): string {
  if (typeof window === 'undefined' || !url.startsWith('data:')) return url;
  try {
    const commaIdx = url.indexOf(',');
    if (commaIdx === -1) return url;
    const meta = url.slice(5, commaIdx);
    const payload = url.slice(commaIdx + 1);
    const text = meta.includes(';base64') ? atob(payload) : decodeURIComponent(payload);
    const blob = new Blob([text], { type: 'text/javascript' });
    return URL.createObjectURL(blob);
  } catch {
    return url;
  }
}

pdfjsLib.GlobalWorkerOptions.workerSrc = resolvePdfWorkerSrc(pdfWorkerUrl);

interface PdfWorkspaceProps {
  documents: ManifestDocument[];
  files: Map<string, LoadedFileEntry>;
  activeDoc: ManifestDocument | null;
  onSelectDoc: (doc: ManifestDocument) => void;
  onJumpToElement3D: (elementId: string) => void;
  integrityReport: IntegrityReport;
  isPlusMode: boolean;
  annotations: AnnotationItem[];
  onChangeAnnotations: (updater: (prev: AnnotationItem[]) => AnnotationItem[]) => void;
  captures: Captured3DSnapshot[];
  onRequestLive3DCapture: () => string | null;
  onNotify?: (msg: string) => void;
}

const MARKUP_COLORS = [
  { hex: '#dc2626', label: 'Merah Revisi' },
  { hex: '#2563eb', label: 'Biru Teknik' },
  { hex: '#d97706', label: 'Kuning Catatan' },
  { hex: '#16a34a', label: 'Hijau Verifikasi' },
  { hex: '#0f172a', label: 'Hitam Tinta' },
];

export const PdfWorkspace: React.FC<PdfWorkspaceProps> = ({
  documents,
  files,
  activeDoc,
  onSelectDoc,
  onJumpToElement3D,
  integrityReport,
  isPlusMode,
  annotations,
  onChangeAnnotations,
  captures,
  onRequestLive3DCapture,
  onNotify,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pageNumber, setPageNumber] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [zoom, setZoom] = useState(1.0);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: 842,
    height: 595,
  });
  const [renderError, setRenderError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  // VeloDocs+ Markup State
  const [activeTool, setActiveTool] = useState<AnnotationTool>('select');
  const [activeColor, setActiveColor] = useState('#dc2626');
  const [strokeWidth, setStrokeWidth] = useState(2.5);
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
  const [draftAnn, setDraftAnn] = useState<AnnotationItem | null>(null);
  const [dragPreviewAnn, setDragPreviewAnn] = useState<AnnotationItem | null>(null);
  const [pendingTextPos, setPendingTextPos] = useState<{ x: number; y: number } | null>(null);
  const [pendingTextValue, setPendingTextValue] = useState('');
  const [showCaptureTray, setShowCaptureTray] = useState(false);

  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [loadedPdf, setLoadedPdf] = useState<{
    fileKey: string;
    proxy: pdfjsLib.PDFDocumentProxy;
  } | null>(null);
  const [activePdfBytes, setActivePdfBytes] = useState<{
    fileKey: string;
    bytes: Uint8Array;
  } | null>(null);

  // Dragging / Resizing existing annotation in select mode
  const dragStateRef = useRef<{
    annId: string;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    origAnn: AnnotationItem;
    latestAnn?: AnnotationItem;
  } | null>(null);

  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const proxyCacheRef = useRef<Map<string, pdfjsLib.PDFDocumentProxy>>(new Map());
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const missingIds = useMemo(
    () => new Set(integrityReport.missingFiles.map((m) => m.id)),
    [integrityReport]
  );

  // Locate actual file entry for activeDoc (prefer exact relativePath over filename)
  const activeFileEntry = useMemo(() => {
    if (!activeDoc) return null;
    const normTarget = (activeDoc.relativePath || activeDoc.fileName).toLowerCase();
    for (const entry of files.values()) {
      if (entry.relativePath.toLowerCase() === normTarget) {
        return entry;
      }
    }
    const targetName = activeDoc.fileName.toLowerCase();
    for (const entry of files.values()) {
      if (entry.name.toLowerCase() === targetName) {
        return entry;
      }
    }
    return null;
  }, [activeDoc, files]);

  const loadVerifiedPdfBytes = useCallback(
    async (entry: LoadedFileEntry, doc: ManifestDocument | null) => {
      const bytes = await readPdfBytes(entry);
      if (bytes.byteLength === 0) {
        throw new Error(`File PDF "${entry.name}" kosong.`);
      }
      if (entry.size > 0 && bytes.byteLength !== entry.size) {
        throw new Error(`Ukuran file PDF "${entry.name}" berubah sejak pemindaian folder.`);
      }
      const expectedHash = doc?.sha256 || entry.sha256;
      if (expectedHash) {
        const actualHash = await computeSha256Hex(bytes);
        if (actualHash.toLowerCase() !== expectedHash.toLowerCase()) {
          throw new Error(`Hash file PDF "${entry.name}" tidak cocok dengan manifest.`);
        }
      }
      return bytes;
    },
    []
  );

  // Cleanup all cached PDF proxies only on component unmount
  useEffect(() => {
    const cache = proxyCacheRef.current;
    return () => {
      renderTaskRef.current?.cancel();
      cache.forEach((proxy) => {
        const destroyable = proxy as pdfjsLib.PDFDocumentProxy & { destroy?: () => Promise<void> };
        if (typeof destroyable.destroy === 'function') {
          destroyable.destroy().catch(() => {});
        } else {
          proxy.cleanup().catch(() => {});
        }
      });
      cache.clear();
    };
  }, []);

  // Load PDF Document with pdfjs-dist whenever activeFileEntry changes (with LRU proxy cache)
  useEffect(() => {
    let cancelled = false;
    setRenderError(null);
    setSelectedAnnId(null);
    dragStateRef.current = null;
    setDragPreviewAnn(null);
    setDraftAnn(null);

    setActivePdfBytes(null);
    if (
      !activeFileEntry ||
      activeFileEntry.size === 0 ||
      (activeFileEntry.bytes.byteLength === 0 && !activeFileEntry.sourcePath)
    ) {
      setLoadedPdf(null);
      setIsRenderingPage(false);
      setNumPages(1);
      setPageNumber(1);
      return;
    }

    const fileKey = `${activeFileEntry.relativePath}:${activeFileEntry.size}:${activeFileEntry.sha256 || ''}`;
    const cachedProxy = proxyCacheRef.current.get(fileKey);
    if (cachedProxy) {
      // Refresh LRU insertion order
      proxyCacheRef.current.delete(fileKey);
      proxyCacheRef.current.set(fileKey, cachedProxy);
      if (activeFileEntry.bytes.byteLength > 0) {
        setActivePdfBytes({ fileKey, bytes: activeFileEntry.bytes });
      }
      setLoadedPdf({ fileKey, proxy: cachedProxy });
      setNumPages(cachedProxy.numPages);
      setPageNumber(Math.min(activeDoc?.defaultPage || 1, cachedProxy.numPages));
      return;
    }

    const loadDoc = async () => {
      setIsRenderingPage(true);
      try {
        const pdfBytes = await loadVerifiedPdfBytes(activeFileEntry, activeDoc);
        if (cancelled) return;
        setActivePdfBytes({ fileKey, bytes: pdfBytes });
        // Always slice bytes so pdfjs-dist worker transfer never detaches our stored Uint8Array
        const copy = pdfBytes.slice();
        const loadingTask = pdfjsLib.getDocument({
          data: copy,
          disableAutoFetch: true,
          disableStream: true,
        });
        const proxy = await loadingTask.promise;
        if (cancelled) {
          const destroyable = proxy as pdfjsLib.PDFDocumentProxy & { destroy?: () => Promise<void> };
          if (typeof destroyable.destroy === 'function') {
            destroyable.destroy().catch(() => {});
          } else {
            proxy.cleanup().catch(() => {});
          }
          return;
        }

        // Maintain bounded cache of up to 12 parsed PDFs for instant switching
        const cache = proxyCacheRef.current;
        if (cache.size >= 12) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey) {
            const oldestProxy = cache.get(oldestKey) as
              | (pdfjsLib.PDFDocumentProxy & { destroy?: () => Promise<void> })
              | undefined;
            cache.delete(oldestKey);
            if (typeof oldestProxy?.destroy === 'function') {
              oldestProxy.destroy().catch(() => {});
            } else {
              oldestProxy?.cleanup().catch(() => {});
            }
          }
        }
        cache.set(fileKey, proxy);

        setLoadedPdf({ fileKey, proxy });
        setNumPages(proxy.numPages);
        setPageNumber(Math.min(activeDoc?.defaultPage || 1, proxy.numPages));
      } catch (err) {
        if (!cancelled) {
          setLoadedPdf(null);
          setIsRenderingPage(false);
          setRenderError(err instanceof Error ? err.message : 'Gagal memuat file PDF.');
        }
      }
    };

    loadDoc();
    return () => {
      cancelled = true;
    };
  }, [activeFileEntry, activeDoc, loadVerifiedPdfBytes]);

  // Render current PDF page onto canvas whenever loadedPdf, pageNumber, or zoom changes
  useEffect(() => {
    let cancelled = false;
    const proxy = loadedPdf?.proxy;
    const canvas = pdfCanvasRef.current;
    if (!proxy || !canvas) return;

    const renderPage = async () => {
      setIsRenderingPage(true);
      try {
        if (renderTaskRef.current) {
          const prevTask = renderTaskRef.current;
          renderTaskRef.current = null;
          prevTask.cancel();
          await prevTask.promise.catch(() => {});
        }
        if (cancelled) return;

        const targetPage = Math.max(1, Math.min(pageNumber, proxy.numPages));
        const page = await proxy.getPage(targetPage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: zoom });
        const desiredScale = Math.min(window.devicePixelRatio || 1, 2);
        // Cap raster area at 5 MP so large A0/A1 CAD sheets render rapidly without stalling GPU/2D canvas
        const basePixels = Math.max(1, viewport.width * viewport.height);
        const maxSafeScale = Math.sqrt(5_000_000 / basePixels);
        const outputScale = Math.max(0.75, Math.min(desiredScale, maxSafeScale));

        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        setPageDims({ width: cssW, height: cssH });

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const task = page.render({
          canvas,
          canvasContext: ctx,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
          viewport,
          background: 'rgb(255,255,255)',
        });
        renderTaskRef.current = task;
        await task.promise;
        if (renderTaskRef.current === task) {
          renderTaskRef.current = null;
        }
        if (!cancelled) {
          setIsRenderingPage(false);
        }
      } catch (err: unknown) {
        if (
          err &&
          typeof err === 'object' &&
          'name' in err &&
          (err as { name: string }).name === 'RenderingCancelledException'
        ) {
          return;
        }
        if (!cancelled) {
          setIsRenderingPage(false);
          setRenderError('Gagal merender halaman PDF.');
        }
      }
    };

    renderPage();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [loadedPdf, pageNumber, zoom]);

  const currentPageAnnotations = useMemo(() => {
    if (!activeDoc) return [];
    return annotations.filter((a) => a.docId === activeDoc.id && a.page === pageNumber);
  }, [annotations, activeDoc, pageNumber]);

  const getNormalizedCoords = useCallback((clientX: number, clientY: number) => {
    const el = overlayRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y };
  }, []);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPlusMode || !activeDoc) return;
    if (activeTool === 'select') {
      // Clicked background -> deselect
      if (e.target === overlayRef.current || (e.target as HTMLElement).dataset.bg === 'true') {
        setSelectedAnnId(null);
      }
      return;
    }

    const pt = getNormalizedCoords(e.clientX, e.clientY);

    if (activeTool === 'text') {
      setPendingTextPos(pt);
      setPendingTextValue('');
      return;
    }

    const base = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      docId: activeDoc.id,
      page: pageNumber,
      color: activeColor,
      strokeWidth,
      createdAt: new Date().toISOString(),
      author: 'VeloDocs+ Engineer',
    };

    if (activeTool === 'line' || activeTool === 'arrow') {
      setDraftAnn({ ...base, kind: activeTool, x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
    } else if (activeTool === 'rect' || activeTool === 'cloud') {
      setDraftAnn({ ...base, kind: activeTool, x: pt.x, y: pt.y, w: 0, h: 0 });
    } else if (activeTool === 'freehand') {
      setDraftAnn({ ...base, kind: 'freehand', points: [pt] });
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPlusMode) return;
    const pt = getNormalizedCoords(e.clientX, e.clientY);

    if (dragStateRef.current) {
      const { mode, startX, startY, origAnn } = dragStateRef.current;
      const dx = pt.x - startX;
      const dy = pt.y - startY;

      let updated: AnnotationItem = origAnn;
      if (origAnn.kind === 'rect' || origAnn.kind === 'cloud' || origAnn.kind === 'capture3d') {
        if (mode === 'move') {
          updated = {
            ...origAnn,
            x: Math.max(0, Math.min(1 - origAnn.w, origAnn.x + dx)),
            y: Math.max(0, Math.min(1 - origAnn.h, origAnn.y + dy)),
          };
        } else {
          updated = {
            ...origAnn,
            w: Math.max(0.06, Math.min(1 - origAnn.x, origAnn.w + dx)),
            h: Math.max(0.05, Math.min(1 - origAnn.y, origAnn.h + dy)),
          };
        }
      } else if (origAnn.kind === 'text') {
        updated = {
          ...origAnn,
          x: Math.max(0.01, Math.min(0.92, origAnn.x + dx)),
          y: Math.max(0.02, Math.min(0.96, origAnn.y + dy)),
        };
      } else if (origAnn.kind === 'line' || origAnn.kind === 'arrow') {
        updated = {
          ...origAnn,
          x1: origAnn.x1 + dx,
          y1: origAnn.y1 + dy,
          x2: origAnn.x2 + dx,
          y2: origAnn.y2 + dy,
        };
      }

      dragStateRef.current.latestAnn = updated;
      setDragPreviewAnn(updated);
      return;
    }

    if (!draftAnn) return;

    if (draftAnn.kind === 'line' || draftAnn.kind === 'arrow') {
      setDraftAnn({ ...draftAnn, x2: pt.x, y2: pt.y });
    } else if (draftAnn.kind === 'rect' || draftAnn.kind === 'cloud') {
      setDraftAnn({ ...draftAnn, w: pt.x - draftAnn.x, h: pt.y - draftAnn.y });
    } else if (draftAnn.kind === 'freehand') {
      const pts = draftAnn.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.0025) {
        setDraftAnn({ ...draftAnn, points: [...pts, pt] });
      }
    }
  };

  const handleOverlayPointerUp = () => {
    if (dragStateRef.current) {
      const committed = dragStateRef.current.latestAnn;
      dragStateRef.current = null;
      setDragPreviewAnn(null);
      if (committed) {
        onChangeAnnotations((prev) =>
          prev.map((a) => (a.id === committed.id ? committed : a))
        );
      }
      return;
    }
    if (!draftAnn) return;

    let normalized: AnnotationItem | null = draftAnn;
    if (draftAnn.kind === 'rect' || draftAnn.kind === 'cloud') {
      const x = draftAnn.w < 0 ? draftAnn.x + draftAnn.w : draftAnn.x;
      const y = draftAnn.h < 0 ? draftAnn.y + draftAnn.h : draftAnn.y;
      const w = Math.abs(draftAnn.w);
      const h = Math.abs(draftAnn.h);
      normalized = w > 0.01 && h > 0.01 ? { ...draftAnn, x, y, w, h } : null;
    } else if (draftAnn.kind === 'line' || draftAnn.kind === 'arrow') {
      const len = Math.hypot(draftAnn.x2 - draftAnn.x1, draftAnn.y2 - draftAnn.y1);
      normalized = len > 0.01 ? draftAnn : null;
    } else if (draftAnn.kind === 'freehand') {
      normalized = draftAnn.points.length >= 2 ? draftAnn : null;
    }

    if (normalized) {
      onChangeAnnotations((prev) => [...prev, normalized!]);
      setSelectedAnnId(normalized.id);
    }
    setDraftAnn(null);
  };

  // Ensure drag/draw operations finish cleanly even if pointerup occurs outside overlayRef
  const pointerUpHandlerRef = useRef(handleOverlayPointerUp);
  pointerUpHandlerRef.current = handleOverlayPointerUp;
  useEffect(() => {
    const finishInteraction = () => {
      if (dragStateRef.current || draftAnn) {
        pointerUpHandlerRef.current();
      }
    };
    window.addEventListener('pointerup', finishInteraction);
    window.addEventListener('pointercancel', finishInteraction);
    return () => {
      window.removeEventListener('pointerup', finishInteraction);
      window.removeEventListener('pointercancel', finishInteraction);
    };
  }, [draftAnn]);

  const insert3DCaptureOntoPage = (snap: {
    dataUrl: string;
    caption: string;
    elementId?: string;
  }) => {
    if (!activeDoc) return;
    const item: Capture3DAnnotation = {
      id: `cap3d-${Date.now()}`,
      docId: activeDoc.id,
      page: pageNumber,
      kind: 'capture3d',
      x: 0.62,
      y: 0.1,
      w: 0.32,
      h: 0.28,
      dataUrl: snap.dataUrl,
      caption: snap.caption,
      elementId: snap.elementId,
      color: '#2563eb',
      strokeWidth: 2,
      createdAt: new Date().toISOString(),
      author: 'VeloDocs+ 3D Capture',
    };
    onChangeAnnotations((prev) => [...prev, item]);
    setSelectedAnnId(item.id);
    setActiveTool('select');
    setShowCaptureTray(false);
  };

  const handleCaptureLive3DAndInsert = () => {
    const dataUrl = onRequestLive3DCapture();
    if (!dataUrl) return;
    insert3DCaptureOntoPage({
      dataUrl,
      caption: `3D BIM View — ${activeDoc?.drawingNumber || 'Snapshot'}`,
    });
  };

  const handleConfirmTextNote = () => {
    if (!activeDoc || !pendingTextPos || !pendingTextValue.trim()) {
      setPendingTextPos(null);
      return;
    }
    const item: AnnotationItem = {
      id: `txt-${Date.now()}`,
      docId: activeDoc.id,
      page: pageNumber,
      kind: 'text',
      x: pendingTextPos.x,
      y: pendingTextPos.y,
      text: pendingTextValue.trim(),
      fontSize: 13,
      color: activeColor,
      strokeWidth: 2,
      createdAt: new Date().toISOString(),
      author: 'VeloDocs+ Engineer',
    };
    onChangeAnnotations((prev) => [...prev, item]);
    setSelectedAnnId(item.id);
    setPendingTextPos(null);
    setPendingTextValue('');
    setActiveTool('select');
  };

  const handleExportPdf = async () => {
    if (!activeDoc || !activeFileEntry) return;
    setIsExporting(true);
    setRenderError(null);
    try {
      const docAnnotations = annotations.filter((a) => a.docId === activeDoc.id);
      const fileKey = `${activeFileEntry.relativePath}:${activeFileEntry.size}:${activeFileEntry.sha256 || ''}`;
      const pdfBytes =
        activePdfBytes?.fileKey === fileKey
          ? activePdfBytes.bytes
          : await loadVerifiedPdfBytes(activeFileEntry, activeDoc);
      const outBytes = await exportAnnotatedPdfBytes(pdfBytes, docAnnotations);
      const defaultName = activeDoc.fileName.replace(/\.pdf$/i, '_annotated.pdf');
      const result = await saveBinaryFileDual({
        defaultFileName: defaultName,
        mimeType: 'application/pdf',
        dialogTitle: 'Simpan PDF Beranotasi',
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
        bytes: outBytes,
      });
      if (result.saved) {
        onNotify?.(`PDF beranotasi berhasil disimpan ke "${result.path || defaultName}".`);
      }
    } catch (err) {
      setRenderError(
        err instanceof Error ? err.message : 'Gagal mengekspor file PDF beranotasi.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  const allRenderAnns = useMemo(() => {
    const base = dragPreviewAnn
      ? currentPageAnnotations.map((a) => (a.id === dragPreviewAnn.id ? dragPreviewAnn : a))
      : currentPageAnnotations;
    return draftAnn ? [...base, draftAnn] : base;
  }, [currentPageAnnotations, dragPreviewAnn, draftAnn]);

  return (
    <div className="flex h-full bg-slate-800 overflow-hidden">
      {/* Left Document Register Drawer */}
      {sidebarOpen && (
        <aside className="w-72 bg-white border-r border-slate-200 flex flex-col shrink-0">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <span className="font-display text-sm font-semibold text-slate-900">
              Daftar Gambar Kerja
            </span>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="p-1.5 rounded bg-black hover:bg-neutral-800 text-white transition-colors"
              title="Tutup panel daftar PDF"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {documents.map((doc) => {
              const isMissing = missingIds.has(doc.id);
              const isSelected = activeDoc?.id === doc.id;
              const annCount = annotations.filter((a) => a.docId === doc.id).length;
              return (
                <button
                  key={doc.id}
                  type="button"
                  disabled={isMissing}
                  onClick={() => onSelectDoc(doc)}
                  className={`w-full text-left px-3.5 py-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50 text-blue-900'
                      : isMissing
                        ? 'opacity-50 cursor-not-allowed bg-red-50/40'
                        : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono">
                    <span className="font-semibold">{doc.drawingNumber}</span>
                    {annCount > 0 && isPlusMode && (
                      <span className="text-blue-700 font-medium">{annCount} notasi</span>
                    )}
                  </div>
                  <div className="text-xs font-medium mt-0.5 line-clamp-2">{doc.title}</div>
                  <div className="text-[11px] text-slate-500 font-mono truncate mt-1">
                    {isMissing ? 'File PDF Hilang' : doc.fileName}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      )}

      {/* Main Fullscreen PDF + Markup Stage */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Toolbar */}
        <div className="bg-slate-900 border-b border-slate-700 px-3 py-2 flex flex-wrap items-center justify-between gap-3 text-slate-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-1.5 rounded bg-black hover:bg-neutral-800 border border-neutral-700 text-white shrink-0 transition-colors"
                title="Buka daftar PDF"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
                <span className="text-blue-400 font-semibold">
                  {activeDoc?.drawingNumber || 'NO FILE'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[260px]">{activeDoc?.fileName}</span>
              </div>
            </div>
          </div>

          {/* Page & Zoom Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center bg-black rounded-lg border border-neutral-700">
              <button
                type="button"
                disabled={pageNumber <= 1}
                onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                className="p-1.5 bg-black hover:bg-neutral-800 text-white disabled:opacity-40 rounded-l-lg transition-colors"
                title="Halaman sebelumnya"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2.5 text-xs font-mono tabular-nums whitespace-nowrap text-white">
                Hal {pageNumber} / {numPages}
              </span>
              <button
                type="button"
                disabled={pageNumber >= numPages}
                onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                className="p-1.5 bg-black hover:bg-neutral-800 text-white disabled:opacity-40 rounded-r-lg transition-colors"
                title="Halaman berikutnya"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center bg-black rounded-lg border border-neutral-700">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))}
                className="p-1.5 bg-black hover:bg-neutral-800 text-white rounded-l-lg transition-colors"
                title="Zoom Out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="px-2.5 text-xs font-mono tabular-nums whitespace-nowrap text-white">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.15).toFixed(2)))}
                className="p-1.5 bg-black hover:bg-neutral-800 text-white rounded-r-lg transition-colors"
                title="Zoom In"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>

            {/* Jump back to linked 3D Element */}
            {activeDoc && activeDoc.linkedElementIds.length > 0 && (
              <button
                type="button"
                onClick={() => onJumpToElement3D(activeDoc.linkedElementIds[0])}
                disabled={integrityReport.status !== 'VALID'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <Box className="w-3.5 h-3.5 text-white" />
                <span>Sorot di 3D</span>
              </button>
            )}
          </div>
        </div>

        {/* VeloDocs+ Annotation Toolbar */}
        {isPlusMode && activeDoc && activeFileEntry && (
          <div className="bg-slate-950 border-b border-slate-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'select', label: 'Pilih', icon: MousePointer2 },
                  { id: 'line', label: 'Garis', icon: Minus },
                  { id: 'arrow', label: 'Panah', icon: ArrowUpRight },
                  { id: 'rect', label: 'Kotak', icon: Square },
                  { id: 'cloud', label: 'Awan Revisi', icon: Cloud },
                  { id: 'freehand', label: 'Coret', icon: Pencil },
                  { id: 'text', label: 'Teks', icon: Type },
                ] as const
              ).map((tool) => {
                const Icon = tool.icon;
                const active = activeTool === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => setActiveTool(tool.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-black text-white border border-white font-semibold'
                        : 'bg-neutral-900 hover:bg-black text-white/75 hover:text-white border border-neutral-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tool.label}</span>
                  </button>
                );
              })}

              <div className="h-5 w-px bg-slate-800 mx-1" />

              {/* Color Swatches */}
              <div className="flex items-center gap-1.5">
                {MARKUP_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    title={c.label}
                    onClick={() => setActiveColor(c.hex)}
                    style={{ backgroundColor: c.hex }}
                    className={`w-5 h-5 rounded border transition-transform ${
                      activeColor === c.hex
                        ? 'border-white scale-110 ring-2 ring-blue-500'
                        : 'border-slate-600'
                    }`}
                  />
                ))}
              </div>

              <select
                value={strokeWidth}
                onChange={(e) => setStrokeWidth(parseFloat(e.target.value))}
                aria-label="Ketebalan garis"
                className="ml-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200"
              >
                <option value={1.5}>Tipis</option>
                <option value={2.5}>Sedang</option>
                <option value={4.5}>Tebal</option>
              </select>

              <div className="h-5 w-px bg-slate-800 mx-1" />

              {/* Insert 3D Viewport Capture */}
              <button
                type="button"
                onClick={handleCaptureLive3DAndInsert}
                disabled={integrityReport.status !== 'VALID'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-black hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700 text-white font-semibold transition-colors whitespace-nowrap shrink-0"
                title="Ambil tangkapan layar 3D saat ini dan sisipkan langsung ke halaman PDF"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Sisipkan Capture 3D</span>
              </button>

              {captures.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowCaptureTray((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-black hover:bg-neutral-800 border border-neutral-700 text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-white" />
                    <span>Galeri 3D ({captures.length})</span>
                  </button>
                  {showCaptureTray && (
                    <div className="absolute left-0 top-full mt-2 w-72 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl p-3 z-40 space-y-2">
                      <p className="text-xs font-medium text-slate-300">
                        Klik snapshot 3D untuk disisipkan ke halaman ini:
                      </p>
                      <div className="max-h-60 overflow-y-auto space-y-2">
                        {captures.map((snap) => (
                          <button
                            key={snap.id}
                            type="button"
                            onClick={() => insert3DCaptureOntoPage(snap)}
                            className="w-full text-left p-2 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 transition-colors space-y-1"
                          >
                            <img
                              src={snap.dataUrl}
                              alt={snap.caption}
                              className="w-full h-24 object-cover rounded"
                            />
                            <p className="text-[11px] text-slate-300 truncate">{snap.caption}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {selectedAnnId && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeAnnotations((prev) => prev.filter((a) => a.id !== selectedAnnId));
                    setSelectedAnnId(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-black hover:bg-neutral-800 border border-neutral-700 text-white transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus</span>
                </button>
              )}
              <button
                type="button"
                disabled={currentPageAnnotations.length === 0}
                onClick={() => {
                  const last = currentPageAnnotations[currentPageAnnotations.length - 1];
                  if (last) {
                    onChangeAnnotations((prev) => prev.filter((a) => a.id !== last.id));
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-black hover:bg-neutral-800 disabled:opacity-40 border border-neutral-700 text-white transition-colors whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-black hover:bg-neutral-800 disabled:opacity-50 border border-neutral-700 text-white font-semibold transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExporting ? 'Mengekspor...' : 'Ekspor PDF+'}</span>
              </button>
            </div>
          </div>
        )}

        {/* PDF Drafting Board Viewport */}
        <div className="flex-1 overflow-auto p-6 flex items-start justify-center bg-slate-800">
          {!activeDoc ? (
            <div className="m-auto text-center text-slate-300 space-y-2 max-w-sm">
              <FileText className="w-10 h-10 text-slate-500 mx-auto" />
              <p className="font-display text-base font-semibold">Pilih Dokumen PDF</p>
              <p className="text-xs text-slate-400">
                Pilih gambar kerja dari daftar di sebelah kiri atau dari Dynamic Link Index di Tab 1.
              </p>
            </div>
          ) : !activeFileEntry ? (
            <div className="m-auto bg-slate-900 border border-red-500/50 rounded-xl p-6 max-w-md text-center space-y-2">
              <p className="font-display text-base font-semibold text-red-400">
                Berkas PDF Tidak Tersedia
              </p>
              <p className="text-xs text-slate-300 font-mono">{activeDoc.relativePath}</p>
              <p className="text-xs text-slate-400">
                File PDF ini hilang dari folder paket. Lengkapi paket untuk membukanya.
              </p>
            </div>
          ) : renderError ? (
            <div className="m-auto bg-slate-900 border border-red-500/50 rounded-xl p-6 max-w-md text-center space-y-2 text-red-300">
              <p className="font-semibold text-sm">{renderError}</p>
            </div>
          ) : (
            <div
              className="relative shadow-2xl bg-white"
              style={{ width: pageDims.width, height: pageDims.height }}
            >
              <canvas ref={pdfCanvasRef} className="block" />
              {isRenderingPage && (
                <div className="absolute top-3 right-3 z-20 px-2.5 py-1 rounded bg-black/80 text-white text-[11px] font-mono pointer-events-none">
                  Merender halaman PDF...
                </div>
              )}

              {/* Interactive SVG & 3D Capture Annotation Overlay */}
              <div
                ref={overlayRef}
                data-bg="true"
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                onPointerCancel={handleOverlayPointerUp}
                className={`absolute inset-0 ${
                  isPlusMode && activeTool !== 'select' ? 'cursor-crosshair' : 'cursor-default'
                }`}
              >
                <svg
                  className="w-full h-full pointer-events-none"
                  viewBox={`0 0 ${pageDims.width} ${pageDims.height}`}
                >
                  <defs>
                    {MARKUP_COLORS.map((c) => (
                      <marker
                        key={c.hex}
                        id={`arrow-${c.hex.replace('#', '')}`}
                        markerWidth="10"
                        markerHeight="10"
                        refX="8"
                        refY="3"
                        orient="auto"
                      >
                        <path d="M0,0 L0,6 L9,3 z" fill={c.hex} />
                      </marker>
                    ))}
                  </defs>

                  {allRenderAnns.map((ann) => {
                    const isSel = selectedAnnId === ann.id;
                    if (ann.kind === 'line' || ann.kind === 'arrow') {
                      const x1 = ann.x1 * pageDims.width;
                      const y1 = ann.y1 * pageDims.height;
                      const x2 = ann.x2 * pageDims.width;
                      const y2 = ann.y2 * pageDims.height;
                      return (
                        <g
                          key={ann.id}
                          className="pointer-events-auto cursor-pointer"
                          onPointerDown={(ev) => {
                            if (!isPlusMode || activeTool !== 'select') return;
                            ev.stopPropagation();
                            setSelectedAnnId(ann.id);
                            const pt = getNormalizedCoords(ev.clientX, ev.clientY);
                            dragStateRef.current = {
                              annId: ann.id,
                              mode: 'move',
                              startX: pt.x,
                              startY: pt.y,
                              origAnn: ann,
                            };
                          }}
                        >
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke="transparent"
                            strokeWidth={14}
                          />
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke={ann.color}
                            strokeWidth={ann.strokeWidth * zoom}
                            strokeDasharray={isSel ? '4 2' : undefined}
                            markerEnd={
                              ann.kind === 'arrow'
                                ? `url(#arrow-${ann.color.replace('#', '')})`
                                : undefined
                            }
                          />
                        </g>
                      );
                    }

                    if (ann.kind === 'rect' || ann.kind === 'cloud') {
                      const rx = ann.x * pageDims.width;
                      const ry = ann.y * pageDims.height;
                      const rw = ann.w * pageDims.width;
                      const rh = ann.h * pageDims.height;
                      return (
                        <rect
                          key={ann.id}
                          x={rx}
                          y={ry}
                          width={rw}
                          height={rh}
                          fill={isSel ? 'rgba(37, 99, 235, 0.08)' : 'transparent'}
                          stroke={ann.color}
                          strokeWidth={ann.strokeWidth * zoom}
                          strokeDasharray={ann.kind === 'cloud' ? '8 5' : undefined}
                          rx={ann.kind === 'cloud' ? 12 : 2}
                          className="pointer-events-auto cursor-move"
                          onPointerDown={(ev) => {
                            if (!isPlusMode || activeTool !== 'select') return;
                            ev.stopPropagation();
                            setSelectedAnnId(ann.id);
                            const pt = getNormalizedCoords(ev.clientX, ev.clientY);
                            dragStateRef.current = {
                              annId: ann.id,
                              mode: 'move',
                              startX: pt.x,
                              startY: pt.y,
                              origAnn: ann,
                            };
                          }}
                        />
                      );
                    }

                    if (ann.kind === 'freehand') {
                      const pts = ann.points
                        .map((p) => `${p.x * pageDims.width},${p.y * pageDims.height}`)
                        .join(' ');
                      return (
                        <polyline
                          key={ann.id}
                          points={pts}
                          fill="none"
                          stroke={ann.color}
                          strokeWidth={ann.strokeWidth * zoom}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="pointer-events-auto cursor-pointer"
                          onClick={(ev) => {
                            if (!isPlusMode || activeTool !== 'select') return;
                            ev.stopPropagation();
                            setSelectedAnnId(ann.id);
                          }}
                        />
                      );
                    }

                    return null;
                  })}
                </svg>

                {/* HTML Layer for Text Notes & Resizable 3D Viewport Captures */}
                {allRenderAnns.map((ann) => {
                  const isSel = selectedAnnId === ann.id;
                  if (ann.kind === 'text') {
                    return (
                      <div
                        key={ann.id}
                        onPointerDown={(ev) => {
                          if (!isPlusMode || activeTool !== 'select') return;
                          ev.stopPropagation();
                          setSelectedAnnId(ann.id);
                          const pt = getNormalizedCoords(ev.clientX, ev.clientY);
                          dragStateRef.current = {
                            annId: ann.id,
                            mode: 'move',
                            startX: pt.x,
                            startY: pt.y,
                            origAnn: ann,
                          };
                        }}
                        style={{
                          left: `${ann.x * 100}%`,
                          top: `${ann.y * 100}%`,
                          color: ann.color,
                          borderColor: ann.color,
                          fontSize: `${Math.max(11, ann.fontSize * zoom)}px`,
                        }}
                        className={`absolute px-2 py-1 rounded bg-amber-50/95 border font-semibold shadow-sm cursor-move select-none ${
                          isSel ? 'ring-2 ring-blue-500' : ''
                        }`}
                      >
                        {ann.text}
                      </div>
                    );
                  }

                  if (ann.kind === 'capture3d') {
                    return (
                      <div
                        key={ann.id}
                        onPointerDown={(ev) => {
                          if (!isPlusMode || activeTool !== 'select') return;
                          ev.stopPropagation();
                          setSelectedAnnId(ann.id);
                          const pt = getNormalizedCoords(ev.clientX, ev.clientY);
                          dragStateRef.current = {
                            annId: ann.id,
                            mode: 'move',
                            startX: pt.x,
                            startY: pt.y,
                            origAnn: ann,
                          };
                        }}
                        style={{
                          left: `${ann.x * 100}%`,
                          top: `${ann.y * 100}%`,
                          width: `${ann.w * 100}%`,
                          height: `${ann.h * 100}%`,
                        }}
                        className={`absolute bg-white border-2 border-blue-600 rounded shadow-lg overflow-hidden flex flex-col cursor-move ${
                          isSel ? 'ring-2 ring-blue-400' : ''
                        }`}
                      >
                        <img
                          src={ann.dataUrl}
                          alt={ann.caption}
                          className="w-full flex-1 object-cover pointer-events-none"
                        />
                        <div className="px-2 py-1 bg-slate-900 text-white text-[10px] font-mono truncate flex items-center justify-between">
                          <span className="truncate">{ann.caption}</span>
                        </div>
                        {isPlusMode && isSel && (
                          <div
                            onPointerDown={(ev) => {
                              ev.stopPropagation();
                              const pt = getNormalizedCoords(ev.clientX, ev.clientY);
                              dragStateRef.current = {
                                annId: ann.id,
                                mode: 'resize',
                                startX: pt.x,
                                startY: pt.y,
                                origAnn: ann,
                              };
                            }}
                            title="Tarik untuk mengubah ukuran"
                            className="absolute bottom-0 right-0 w-4 h-4 bg-blue-600 cursor-nwse-resize flex items-center justify-center"
                          >
                            <Plus className="w-2.5 h-2.5 text-white rotate-45" />
                          </div>
                        )}
                      </div>
                    );
                  }

                  return null;
                })}

                {/* Inline Text Annotation Prompt (No window.prompt) */}
                {pendingTextPos && (
                  <div
                    style={{
                      left: `${Math.min(72, pendingTextPos.x * 100)}%`,
                      top: `${Math.min(82, pendingTextPos.y * 100)}%`,
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute z-30 bg-white border border-slate-300 rounded-lg shadow-xl p-2.5 w-64 space-y-2"
                  >
                    <label className="block text-xs font-semibold text-slate-800">
                      Tambah Catatan Lapangan
                    </label>
                    <input
                      type="text"
                      autoFocus
                      value={pendingTextValue}
                      onChange={(e) => setPendingTextValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleConfirmTextNote();
                        if (e.key === 'Escape') setPendingTextPos(null);
                      }}
                      placeholder="Contoh: Cek elevasi balok WF 450..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 text-slate-900"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPendingTextPos(null)}
                        className="px-2.5 py-1 rounded text-xs font-medium bg-neutral-800 hover:bg-black text-white transition-colors"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmTextNote}
                        className="px-2.5 py-1 rounded text-xs font-semibold bg-black hover:bg-neutral-800 text-white transition-colors"
                      >
                        Sisipkan
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
