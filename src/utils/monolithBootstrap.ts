import { LoadedFileEntry, ManifestV1 } from '../types/velodocs';
import { decodeGlbFromMonolithPayload } from './glbPayload';
import { computeSha256Hex, mapWithConcurrency } from './integrity';
import { decodeBase64Payload } from './monolithDecodeWorker';
import type { DecodedMonolithPayload } from './monolithExporter';

/**
 * Decodes embedded GLB & PDF payloads from a monolithic HTML deliverable into a
 * LoadedFileEntry map, and clears large base64 strings from the payload object afterwards.
 */
export async function buildFilesFromEmbeddedPayload(
  embeddedPayload: DecodedMonolithPayload
): Promise<Map<string, LoadedFileEntry>> {
  const glbBytes = await decodeGlbFromMonolithPayload(
    embeddedPayload.modelGlbBase64,
    embeddedPayload.modelGlbEncoding
  );
  const initialMap = new Map<string, LoadedFileEntry>();
  initialMap.set(embeddedPayload.modelFileName, {
    name: embeddedPayload.modelFileName,
    relativePath: embeddedPayload.modelFileName,
    size: glbBytes.byteLength,
    type: 'model/gltf-binary',
    bytes: glbBytes,
  });

  if (Array.isArray(embeddedPayload.embeddedPdfs)) {
    const decodedPdfs = await mapWithConcurrency(
      embeddedPayload.embeddedPdfs,
      2,
      async (pdf) => {
        if (!pdf?.base64) return null;
        const pdfBytes = await decodeBase64Payload(pdf.base64);
        // Release base64 string reference once decoded into Uint8Array
        pdf.base64 = '';
        return {
          pdf,
          pdfBytes,
          sha256: pdf.sha256 || (await computeSha256Hex(pdfBytes)),
        };
      }
    );
    for (const decoded of decodedPdfs) {
      if (!decoded) continue;
      const { pdf, pdfBytes, sha256 } = decoded;
      const relKey = pdf.relativePath || pdf.name;
      initialMap.set(relKey, {
        name: pdf.name,
        relativePath: relKey,
        size: pdf.size || pdfBytes.byteLength,
        type: 'application/pdf',
        bytes: pdfBytes,
        sha256,
      });
    }
  }

  // Fallback for sibling PDFs when hosted over HTTP(S) without embedded PDF payloads
  if (typeof window !== 'undefined' && window.location.protocol !== 'file:') {
    for (const doc of embeddedPayload.manifest.documents) {
      const targetKey = doc.relativePath || doc.fileName;
      const targetKeyLower = targetKey.toLowerCase();
      const alreadyLoaded = Array.from(initialMap.values()).some(
        (entry) =>
          entry.relativePath.toLowerCase() === targetKeyLower ||
          (!doc.relativePath && entry.name.toLowerCase() === doc.fileName.toLowerCase())
      );
      if (alreadyLoaded) continue;
      for (const candidateUrl of [targetKey, doc.fileName]) {
        try {
          const res = await fetch(encodeURI(candidateUrl));
          const ct = res.headers.get('content-type') || '';
          if (res.ok && !ct.includes('text/html')) {
            const ab = await res.arrayBuffer();
            if (ab.byteLength > 0) {
              const pdfBytes = new Uint8Array(ab);
              initialMap.set(targetKey, {
                name: doc.fileName,
                relativePath: targetKey,
                size: pdfBytes.byteLength,
                type: 'application/pdf',
                bytes: pdfBytes,
                sha256: await computeSha256Hex(pdfBytes),
              });
              break;
            }
          }
        } catch {
          // ignore unreachable sibling URL
        }
      }
    }
  }

  return initialMap;
}

/**
 * Merges user-selected missing PDF files (and optional manifest.json) into the active package map.
 */
export async function mergeRestoredFiles(
  fileList: FileList,
  loadedFiles: Map<string, LoadedFileEntry>,
  manifest: ManifestV1 | null
): Promise<{ nextManifest: ManifestV1 | null; nextMap: Map<string, LoadedFileEntry> }> {
  const nextMap = new Map(loadedFiles);
  let nextManifest = manifest;

  const processed = await mapWithConcurrency(Array.from(fileList), 6, async (file) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = file.name.toLowerCase().endsWith('.pdf')
      ? await computeSha256Hex(bytes)
      : undefined;
    return { file, bytes, sha256 };
  });

  for (const { file, bytes, sha256 } of processed) {
    if (file.name.toLowerCase() === 'manifest.json') {
      try {
        nextManifest = JSON.parse(new TextDecoder().decode(bytes)) as ManifestV1;
      } catch {
        // ignore invalid manifest override
      }
    }
    nextMap.set(file.name, {
      name: file.name,
      relativePath: file.name,
      size: file.size,
      type: file.type,
      bytes,
      sha256,
    });
  }

  return { nextManifest, nextMap };
}
