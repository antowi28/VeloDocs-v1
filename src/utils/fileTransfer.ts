import { invoke, isTauri } from '@tauri-apps/api/core';
import { open as tauriOpenDialog, save as tauriSaveDialog } from '@tauri-apps/plugin-dialog';
import { readTextFile as tauriReadTextFile, writeFile as tauriWriteFile } from '@tauri-apps/plugin-fs';
import { LoadedFileEntry } from '../types/velodocs';
import { base64ToUint8, uint8ToBase64 } from './byteEncoding';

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

export interface RustWriteFileResult {
  path: string;
  bytesWritten: number;
}

interface RustScannedFile {
  name: string;
  relativePath: string;
  sourcePath: string;
  size: number;
  sha256?: string | null;
  dataBase64?: string | null;
}

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTauri();
  } catch {
    return '__TAURI_INTERNALS__' in window;
  }
}

export function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    const isPdf = item.name.toLowerCase().endsWith('.pdf');
    if (item.dataBase64 == null && !isPdf) {
      throw new Error(`Data file "${item.relativePath}" tidak dikirim oleh pemindai folder.`);
    }
    const bytes =
      item.dataBase64 == null ? new Uint8Array() : base64ToUint8(item.dataBase64);
    return {
      name: item.name,
      relativePath: item.relativePath,
      sourcePath: item.sourcePath,
      size: item.size,
      type: isPdf ? 'application/pdf' : 'application/octet-stream',
      bytes,
      sha256: item.sha256 || undefined,
    } satisfies LoadedFileEntry;
  });
}

export async function readPdfBytes(entry: LoadedFileEntry): Promise<Uint8Array> {
  if (entry.bytes.byteLength > 0) return entry.bytes;
  if (!entry.sourcePath || !isTauriRuntime()) {
    throw new Error(`Byte file PDF "${entry.name}" tidak tersedia untuk dibaca.`);
  }
  const buffer = await invoke<ArrayBuffer>('read_pdf_file_native', {
    path: entry.sourcePath,
  });
  return new Uint8Array(buffer);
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

  const JSZip = (await import('jszip')).default;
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
