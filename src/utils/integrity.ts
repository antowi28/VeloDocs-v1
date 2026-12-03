import {
  IntegrityReport,
  LoadedFileEntry,
  ManifestV1,
  MissingFileDetail,
} from '../types/velodocs';

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  try {
    const bufferInput =
      bytes.buffer instanceof ArrayBuffer &&
      bytes.byteOffset === 0 &&
      bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer;
    const hashBuffer = await crypto.subtle.digest('SHA-256', bufferInput);
    const hashArray = new Uint8Array(hashBuffer);
    let hex = '';
    for (let i = 0; i < hashArray.length; i++) {
      hex += hashArray[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return '';
  }
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function baseName(p: string): string {
  const norm = normalizePath(p);
  const parts = norm.split('/');
  return parts[parts.length - 1] || norm;
}

/**
 * Strict Fail-Safe Integrity Verification:
 * Every PDF listed in manifest.json MUST exist in the loaded local folder/package
 * with non-zero bytes (and matching SHA-256 if specified).
 * If even ONE PDF is missing, status = 'INCOMPLETE' and 3D Canvas is locked.
 */
export async function verifyPackageIntegrity(
  manifest: ManifestV1 | null,
  loadedFiles: Map<string, LoadedFileEntry>
): Promise<IntegrityReport> {
  const checkedAt = new Date().toISOString();

  if (!manifest || !Array.isArray(manifest.documents)) {
    return {
      status: 'INVALID_MANIFEST',
      totalRequired: 0,
      foundCount: 0,
      missingFiles: [],
      verifiedFiles: [],
      extraPdfFiles: [],
      checkedAt,
      summaryMessage: 'File manifest.json tidak ditemukan atau format skema tidak valid.',
    };
  }

  // Build lookup indexes by normalized relative path and lowercase filename
  const byRelPath = new Map<string, LoadedFileEntry>();
  const byBaseName = new Map<string, LoadedFileEntry>();

  loadedFiles.forEach((entry) => {
    byRelPath.set(normalizePath(entry.relativePath), entry);
    byBaseName.set(baseName(entry.name), entry);
  });

  const missingFiles: MissingFileDetail[] = [];
  const verifiedFiles: string[] = [];
  const matchedPaths = new Set<string>();

  for (const doc of manifest.documents) {
    const targetRel = normalizePath(doc.relativePath || doc.fileName);
    const targetBase = baseName(doc.fileName);
    const found = byRelPath.get(targetRel) || byBaseName.get(targetBase);

    if (!found) {
      missingFiles.push({
        id: doc.id,
        fileName: doc.fileName,
        relativePath: doc.relativePath || doc.fileName,
        title: doc.title,
        reason: 'MISSING_FILE',
        expectedBytes: doc.byteSize,
      });
      continue;
    }

    if (found.size === 0 || (found.bytes.byteLength === 0 && !found.sourcePath)) {
      missingFiles.push({
        id: doc.id,
        fileName: doc.fileName,
        relativePath: doc.relativePath || doc.fileName,
        title: doc.title,
        reason: 'EMPTY_FILE',
        expectedBytes: doc.byteSize,
        actualBytes: found.size,
      });
      continue;
    }

    if (doc.byteSize > 0 && found.size !== doc.byteSize) {
      missingFiles.push({
        id: doc.id,
        fileName: doc.fileName,
        relativePath: doc.relativePath || doc.fileName,
        title: doc.title,
        reason: 'SIZE_MISMATCH',
        expectedBytes: doc.byteSize,
        actualBytes: found.size,
      });
      continue;
    }

    if (
      doc.sha256 &&
      found.sha256 &&
      doc.sha256.toLowerCase() !== found.sha256.toLowerCase()
    ) {
      missingFiles.push({
        id: doc.id,
        fileName: doc.fileName,
        relativePath: doc.relativePath || doc.fileName,
        title: doc.title,
        reason: 'HASH_MISMATCH',
        expectedBytes: doc.byteSize,
        actualBytes: found.size,
      });
      continue;
    }

    verifiedFiles.push(doc.relativePath || doc.fileName);
    matchedPaths.add(normalizePath(found.relativePath || found.name));
  }

  const extraPdfFiles: string[] = [];
  loadedFiles.forEach((entry) => {
    const entryPath = normalizePath(entry.relativePath || entry.name);
    if (entry.name.toLowerCase().endsWith('.pdf') && !matchedPaths.has(entryPath)) {
      extraPdfFiles.push(entry.relativePath || entry.name);
    }
  });

  const totalRequired = manifest.documents.length;
  const foundCount = verifiedFiles.length;
  const isComplete = totalRequired > 0 && missingFiles.length === 0;

  return {
    status: isComplete ? 'VALID' : 'INCOMPLETE',
    totalRequired,
    foundCount,
    missingFiles,
    verifiedFiles,
    extraPdfFiles,
    checkedAt,
    summaryMessage: isComplete
      ? `Seluruh ${totalRequired} dokumen PDF terverifikasi lengkap dan sinkron dengan manifest.json.`
      : `Integritas Paket Gagal: ${missingFiles.length} dari ${totalRequired} file PDF tidak ditemukan atau rusak. 3D Viewport dikunci.`,
  };
}
