import { invoke } from '@tauri-apps/api/core';
import { save as tauriSaveDialog } from '@tauri-apps/plugin-dialog';
import { LoadedFileEntry, ManifestV1 } from '../types/velodocs';
import { computeSha256Hex, mapWithConcurrency } from './integrity';
import { uint8ToBase64 } from './byteEncoding';
import {
  isTauriRuntime,
  pickDirectoryPath,
  type RustWriteFileResult,
  triggerBrowserBlobDownload,
} from './fileTransfer';

export {
  exportOfflineZipDual,
  isTauriRuntime,
  openTextFileNative,
  pickDirectoryPath,
  saveBinaryFileDual,
  scanPackageFolderNative,
  type BinarySaveResult,
  type SaveDialogFilter,
} from './fileTransfer';

async function encodeGlbForMonolithPayload(glbBytes: Uint8Array) {
  const { encodeGlbForMonolithPayload: encode } = await import('./glbBuilder');
  return encode(glbBytes);
}

async function buildMonolithicAnnotatorHtml(
  payload: import('./monolithExporter').EmbeddedMonolithPayload
): Promise<string> {
  const { buildMonolithicAnnotatorHtml: build } = await import('./monolithExporter');
  return build(payload);
}

async function loadMonolithTemplateHtml(): Promise<string> {
  const { loadMonolithTemplateHtml: load } = await import('./monolithExporter');
  return load();
}

export interface HtmlExportResult {
  saved: boolean;
  cancelled?: boolean;
  path?: string;
  htmlBytes: number;
}

export interface ZipExportResult {
  saved: boolean;
  cancelled?: boolean;
  path?: string;
  zipBytes: number;
  htmlBytes: number;
}

export interface FolderExportResult {
  saved: boolean;
  cancelled?: boolean;
  outputDir?: string;
  filesWritten: number;
  htmlBytes: number;
}

interface RustExportZipResult {
  path: string;
  bytesWritten: number;
  htmlBytes: number;
}

interface RustExportFolderResult {
  outputDir: string;
  filesWritten: number;
  htmlBytes: number;
}

interface NativePdfPayload {
  name: string;
  relativePath: string;
  size: number;
  sha256?: string;
  sourcePath?: string;
  base64?: string;
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'VeloDocs_Deliverable';
}

function joinFsPath(baseDir: string, childName: string): string {
  const sep = baseDir.includes('\\') && !baseDir.includes('/') ? '\\' : '/';
  const cleanedBase = baseDir.replace(/[\\/]+$/, '');
  const cleanedChild = childName.replace(/^[\\/]+/, '');
  return `${cleanedBase}${sep}${cleanedChild}`;
}

async function prepareNativePdfs(pdfFiles: LoadedFileEntry[]): Promise<NativePdfPayload[]> {
  return mapWithConcurrency(pdfFiles, 6, async (pf) => {
    if (pf.sourcePath) {
      return {
        name: pf.name,
        relativePath: pf.relativePath || pf.name,
        size: pf.size,
        sha256: pf.sha256,
        sourcePath: pf.sourcePath,
      } satisfies NativePdfPayload;
    }
    return {
      name: pf.name,
      relativePath: pf.relativePath || pf.name,
      size: pf.size,
      sha256: pf.sha256 || (await computeSha256Hex(pf.bytes)),
      base64: uint8ToBase64(pf.bytes),
    } satisfies NativePdfPayload;
  });
}

export async function exportMonolithHtmlDual(options: {
  defaultFileName: string;
  htmlManifest: ManifestV1;
  modelFileName: string;
  glbBytes: Uint8Array;
  pdfFiles: LoadedFileEntry[];
}): Promise<HtmlExportResult> {
  const { defaultFileName, htmlManifest, modelFileName, glbBytes, pdfFiles } = options;
  const exportedAt = new Date().toISOString();

  if (isTauriRuntime()) {
    const targetPath = await tauriSaveDialog({
      title: 'Simpan Aplikasi HTML Monolitis (.html)',
      defaultPath: defaultFileName,
      filters: [{ name: 'HTML Deliverable', extensions: ['html', 'htm'] }],
    });
    if (!targetPath) {
      return { saved: false, cancelled: true, htmlBytes: 0 };
    }

    const [templateHtml, nativePdfs] = await Promise.all([
      loadMonolithTemplateHtml(),
      prepareNativePdfs(pdfFiles),
    ]);

    const res = await invoke<RustWriteFileResult>('export_monolith_html_native', {
      req: {
        outputPath: targetPath,
        templateHtml,
        manifestJson: JSON.stringify(htmlManifest),
        modelFileName,
        glbBase64: uint8ToBase64(glbBytes),
        glbEncoding: 'raw',
        pdfs: nativePdfs,
        exportedAt,
      },
    });

    return {
      saved: true,
      path: res.path,
      htmlBytes: res.bytesWritten,
    };
  }

  const { base64: glbBase64, encoding: glbEncoding } =
    await encodeGlbForMonolithPayload(glbBytes);

  const embeddedPdfs = await mapWithConcurrency(pdfFiles, 6, async (pf) => ({
    name: pf.name,
    relativePath: pf.relativePath || pf.name,
    size: pf.size,
    sha256: pf.sha256 || (await computeSha256Hex(pf.bytes)),
    base64: uint8ToBase64(pf.bytes),
  }));

  const htmlString = await buildMonolithicAnnotatorHtml({
    version: '1.0.0',
    manifest: htmlManifest,
    modelFileName,
    modelGlbBase64: glbBase64,
    modelGlbEncoding: glbEncoding,
    embeddedPdfs,
    exportedAt,
  });

  const blob = new Blob([htmlString], { type: 'text/html;charset=utf-8' });
  triggerBrowserBlobDownload(blob, defaultFileName);

  return {
    saved: true,
    path: defaultFileName,
    htmlBytes: blob.size,
  };
}

export async function exportDeliverableZipDual(options: {
  defaultZipName: string;
  htmlFileName: string;
  updatedManifest: ManifestV1;
  htmlManifest: ManifestV1;
  modelFileName: string;
  glbBytes: Uint8Array;
  pdfFiles: LoadedFileEntry[];
}): Promise<ZipExportResult> {
  const {
    defaultZipName,
    htmlFileName,
    updatedManifest,
    htmlManifest,
    modelFileName,
    glbBytes,
    pdfFiles,
  } = options;
  const exportedAt = new Date().toISOString();

  if (isTauriRuntime()) {
    const targetPath = await tauriSaveDialog({
      title: 'Simpan Paket Deliverable (.zip)',
      defaultPath: defaultZipName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (!targetPath) {
      return { saved: false, cancelled: true, zipBytes: 0, htmlBytes: 0 };
    }

    const [templateHtml, nativePdfs] = await Promise.all([
      loadMonolithTemplateHtml(),
      prepareNativePdfs(pdfFiles),
    ]);

    const res = await invoke<RustExportZipResult>('export_deliverable_zip_native', {
      req: {
        outputPath: targetPath,
        htmlFileName,
        templateHtml,
        manifestJson: JSON.stringify(updatedManifest, null, 2),
        htmlManifestJson: JSON.stringify(htmlManifest),
        modelFileName,
        glbBase64: uint8ToBase64(glbBytes),
        glbEncoding: 'raw',
        pdfs: nativePdfs,
        exportedAt,
      },
    });

    return {
      saved: true,
      path: res.path,
      zipBytes: res.bytesWritten,
      htmlBytes: res.htmlBytes,
    };
  }

  const { base64: glbBase64, encoding: glbEncoding } =
    await encodeGlbForMonolithPayload(glbBytes);

  const embeddedPdfs = await mapWithConcurrency(pdfFiles, 6, async (pf) => ({
    name: pf.name,
    relativePath: pf.relativePath || pf.name,
    size: pf.size,
    sha256: pf.sha256 || (await computeSha256Hex(pf.bytes)),
    base64: uint8ToBase64(pf.bytes),
  }));

  const htmlString = await buildMonolithicAnnotatorHtml({
    version: '1.0.0',
    manifest: htmlManifest,
    modelFileName,
    modelGlbBase64: glbBase64,
    modelGlbEncoding: glbEncoding,
    embeddedPdfs,
    exportedAt,
  });

  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file(htmlFileName, htmlString, {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  zip.file('manifest.json', JSON.stringify(updatedManifest, null, 2), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  pdfFiles.forEach((pf) => {
    // PDFs are already internally compressed; STORE skips wasted CPU re-deflating
    zip.file(pf.relativePath || pf.name, pf.bytes, { compression: 'STORE' });
  });

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  triggerBrowserBlobDownload(blob, defaultZipName);

  return {
    saved: true,
    path: defaultZipName,
    zipBytes: blob.size,
    htmlBytes: new TextEncoder().encode(htmlString).byteLength,
  };
}

export async function exportDeliverableFolderDual(options: {
  defaultFolderName: string;
  htmlFileName: string;
  updatedManifest: ManifestV1;
  htmlManifest: ManifestV1;
  modelFileName: string;
  glbBytes: Uint8Array;
  pdfFiles: LoadedFileEntry[];
}): Promise<FolderExportResult> {
  const {
    defaultFolderName,
    htmlFileName,
    updatedManifest,
    htmlManifest,
    modelFileName,
    glbBytes,
    pdfFiles,
  } = options;
  const exportedAt = new Date().toISOString();
  const safeFolderName = sanitizeSegment(defaultFolderName);

  if (isTauriRuntime()) {
    const parentDir = await pickDirectoryPath(
      'Pilih Direktori Induk untuk Output Folder Paket VeloDocs'
    );
    if (!parentDir) {
      return { saved: false, cancelled: true, filesWritten: 0, htmlBytes: 0 };
    }

    const outputDir = await invoke<string>('ensure_output_directory', {
      dirPath: joinFsPath(parentDir, safeFolderName),
    });

    const [templateHtml, nativePdfs] = await Promise.all([
      loadMonolithTemplateHtml(),
      prepareNativePdfs(pdfFiles),
    ]);

    const res = await invoke<RustExportFolderResult>('export_deliverable_folder_native', {
      req: {
        outputDir,
        htmlFileName,
        templateHtml,
        manifestJson: JSON.stringify(updatedManifest, null, 2),
        htmlManifestJson: JSON.stringify(htmlManifest),
        modelFileName,
        glbBase64: uint8ToBase64(glbBytes),
        glbEncoding: 'raw',
        pdfs: nativePdfs,
        exportedAt,
      },
    });

    return {
      saved: true,
      outputDir: res.outputDir,
      filesWritten: res.filesWritten,
      htmlBytes: res.htmlBytes,
    };
  }

  // Browser File System Access API fallback (Chromium/Edge)
  const win = window as Window & {
    showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error(
      'Ekspor folder langsung memerlukan Tauri Desktop atau peramban berbasis Chromium dengan akses direktori. Gunakan Ekspor Paket (.zip).'
    );
  }

  let parentHandle: FileSystemDirectoryHandle;
  try {
    parentHandle = await win.showDirectoryPicker();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { saved: false, cancelled: true, filesWritten: 0, htmlBytes: 0 };
    }
    throw err;
  }

  const outHandle = await parentHandle.getDirectoryHandle(safeFolderName, { create: true });

  const { base64: glbBase64, encoding: glbEncoding } =
    await encodeGlbForMonolithPayload(glbBytes);

  const embeddedPdfs = await mapWithConcurrency(pdfFiles, 6, async (pf) => ({
    name: pf.name,
    relativePath: pf.relativePath || pf.name,
    size: pf.size,
    sha256: pf.sha256 || (await computeSha256Hex(pf.bytes)),
    base64: uint8ToBase64(pf.bytes),
  }));

  const htmlString = await buildMonolithicAnnotatorHtml({
    version: '1.0.0',
    manifest: htmlManifest,
    modelFileName,
    modelGlbBase64: glbBase64,
    modelGlbEncoding: glbEncoding,
    embeddedPdfs,
    exportedAt,
  });

  const writeHandleFile = async (
    rootDirHandle: FileSystemDirectoryHandle,
    relPath: string,
    content: string | Uint8Array
  ) => {
    const segments = relPath.replace(/\\/g, '/').split('/').filter(Boolean);
    const fileName = segments.pop();
    if (!fileName) return;
    let cur = rootDirHandle;
    for (const seg of segments) {
      cur = await cur.getDirectoryHandle(seg, { create: true });
    }
    const fh = await cur.getFileHandle(fileName, { create: true });
    const writable = await fh.createWritable();
    if (typeof content === 'string') {
      await writable.write(content);
    } else {
      const copy = new Uint8Array(content.byteLength);
      copy.set(content);
      await writable.write(copy);
    }
    await writable.close();
  };

  await writeHandleFile(outHandle, htmlFileName, htmlString);
  await writeHandleFile(outHandle, 'manifest.json', JSON.stringify(updatedManifest, null, 2));
  for (const pf of pdfFiles) {
    await writeHandleFile(outHandle, pf.relativePath || pf.name, pf.bytes);
  }

  return {
    saved: true,
    outputDir: safeFolderName,
    filesWritten: 2 + pdfFiles.length,
    htmlBytes: new TextEncoder().encode(htmlString).byteLength,
  };
}
