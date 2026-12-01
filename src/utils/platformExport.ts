import JSZip from 'jszip';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { open as tauriOpenDialog, save as tauriSaveDialog } from '@tauri-apps/plugin-dialog';
import { readTextFile as tauriReadTextFile, writeFile as tauriWriteFile } from '@tauri-apps/plugin-fs';
import { LoadedFileEntry, ManifestV1 } from '../types/velodocs';
import { computeSha256Hex, mapWithConcurrency } from './integrity';
import {
  base64ToUint8,
  encodeGlbForMonolithPayload,
  uint8ToBase64,
} from './glbBuilder';
import {
  buildMonolithicAnnotatorHtml,
  loadMonolithTemplateHtml,
} from './monolithExporter';

export interface SaveDialogFilter {
  name: string;
  extensions: string[];
}

export interface BinarySaveResult {
  saved: boolean;
  cancelled?: boolean;
  path?: string;
  bytesWritten: number;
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

interface RustWriteFileResult {
  path: string;
  bytesWritten: number;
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

interface RustScannedFile {
  name: string;
  relativePath: string;
  sourcePath: string;
  size: number;
  sha256?: string | null;
  dataBase64: string;
}

interface NativePdfPayload {
  name: string;
  relativePath: string;
  size: number;
  sha256?: string;
  sourcePath?: string;
  base64?: string;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri();
  } catch {
    return '__TAURI_INTERNALS__' in window;
  }
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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

export async function pickDirectoryPath(title: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await tauriOpenDialog({
    directory: true,
    multiple: false,
    title,
  });
  if (typeof selected === 'string' && selected.trim().length > 0) {
    return selected;
  }
  return null;
}

export async function scanPackageFolderNative(rootDir: string): Promise<LoadedFileEntry[]> {
  const scanned = await invoke<RustScannedFile[]>('scan_package_folder', { rootDir });
  return scanned.map((item) => {
    const bytes = base64ToUint8(item.dataBase64);
    return {
      name: item.name,
      relativePath: item.relativePath,
      sourcePath: item.sourcePath,
      size: item.size || bytes.byteLength,
      type: item.name.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'application/octet-stream',
      bytes,
      sha256: item.sha256 || undefined,
    } satisfies LoadedFileEntry;
  });
}

export async function openTextFileNative(options: {
  dialogTitle: string;
  filters: SaveDialogFilter[];
}): Promise<{ cancelled: boolean; path?: string; name?: string; text?: string }> {
  if (!isTauriRuntime()) {
    return { cancelled: true };
  }
  const selected = await tauriOpenDialog({
    directory: false,
    multiple: false,
    title: options.dialogTitle,
    filters: options.filters,
  });
  if (typeof selected !== 'string' || !selected.trim()) {
    return { cancelled: true };
  }
  const fileName = selected.split(/[\\/]/).pop() || selected;
  try {
    const text = await tauriReadTextFile(selected);
    return { cancelled: false, path: selected, name: fileName, text };
  } catch {
    const text = await invoke<string>('read_text_file_native', { path: selected });
    return { cancelled: false, path: selected, name: fileName, text };
  }
}

export async function saveBinaryFileDual(options: {
  defaultFileName: string;
  mimeType: string;
  dialogTitle: string;
  filters: SaveDialogFilter[];
  bytes: Uint8Array;
}): Promise<BinarySaveResult> {
  const { defaultFileName, mimeType, dialogTitle, filters, bytes } = options;

  if (isTauriRuntime()) {
    const targetPath = await tauriSaveDialog({
      title: dialogTitle,
      defaultPath: defaultFileName,
      filters,
    });
    if (!targetPath) {
      return { saved: false, cancelled: true, bytesWritten: 0 };
    }

    try {
      await tauriWriteFile(targetPath, bytes);
      return {
        saved: true,
        path: targetPath,
        bytesWritten: bytes.byteLength,
      };
    } catch {
      const res = await invoke<RustWriteFileResult>('write_binary_file_b64', {
        path: targetPath,
        dataBase64: uint8ToBase64(bytes),
      });
      return {
        saved: true,
        path: res.path,
        bytesWritten: res.bytesWritten,
      };
    }
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  triggerBrowserBlobDownload(blob, defaultFileName);
  return {
    saved: true,
    path: defaultFileName,
    bytesWritten: bytes.byteLength,
  };
}

export async function exportMonolithHtmlDual(options: {
  defaultFileName: string;
  htmlManifest: ManifestV1;
  modelFileName: string;
  glbBytes: Uint8Array;
  pdfFiles: LoadedFileEntry[];
}): Promise<HtmlExportResult> {
  const { defaultFileName, htmlManifest, modelFileName, glbBytes, pdfFiles } = options;
  const { base64: glbBase64, encoding: glbEncoding } = encodeGlbForMonolithPayload(glbBytes);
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
        glbBase64,
        glbEncoding,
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
  const { base64: glbBase64, encoding: glbEncoding } = encodeGlbForMonolithPayload(glbBytes);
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
        glbBase64,
        glbEncoding,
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
  const { base64: glbBase64, encoding: glbEncoding } = encodeGlbForMonolithPayload(glbBytes);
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
        glbBase64,
        glbEncoding,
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

export async function exportOfflineZipDual(
  defaultZipName: string,
  loadedFiles: Map<string, LoadedFileEntry>
): Promise<{ saved: boolean; cancelled?: boolean; path?: string; bytesWritten: number }> {
  if (isTauriRuntime()) {
    const targetPath = await tauriSaveDialog({
      title: 'Simpan Paket Offline (.zip)',
      defaultPath: defaultZipName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (!targetPath) {
      return { saved: false, cancelled: true, bytesWritten: 0 };
    }

    const entries = Array.from(loadedFiles.values()).map((entry) => {
      const rel = entry.relativePath || entry.name;
      const isPdfOrZip = /\.(pdf|zip)$/i.test(entry.name);
      if (entry.sourcePath) {
        return {
          relativePath: rel,
          sourcePath: entry.sourcePath,
          compress: !isPdfOrZip,
        };
      }
      return {
        relativePath: rel,
        dataBase64: uint8ToBase64(entry.bytes),
        compress: !isPdfOrZip,
      };
    });

    const res = await invoke<RustWriteFileResult>('export_offline_zip_native', {
      req: {
        outputPath: targetPath,
        entries,
      },
    });

    return {
      saved: true,
      path: res.path,
      bytesWritten: res.bytesWritten,
    };
  }

  const zip = new JSZip();
  loadedFiles.forEach((entry) => {
    const isPdfOrZip = /\.(pdf|zip)$/i.test(entry.name);
    zip.file(entry.relativePath || entry.name, entry.bytes, {
      compression: isPdfOrZip ? 'STORE' : 'DEFLATE',
      compressionOptions: isPdfOrZip ? undefined : { level: 6 },
    });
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
    bytesWritten: blob.size,
  };
}
