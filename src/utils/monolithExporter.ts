import { ManifestV1 } from '../types/velodocs';
import { base64ToUint8, uint8ToBase64 } from './byteEncoding';
import { parseMonolithPayloadInWorker } from './monolithDecodeWorker';

export interface EmbeddedPdfEntry {
  name: string;
  relativePath: string;
  size: number;
  sha256?: string;
  base64: string;
}

export interface EmbeddedMonolithPayload {
  version: '1.0.0';
  manifest?: ManifestV1;
  manifestGzipBase64?: string;
  modelFileName: string;
  modelGlbBase64: string;
  modelGlbEncoding?: 'gzip' | 'raw';
  embeddedPdfs?: EmbeddedPdfEntry[];
  exportedAt: string;
}

export interface DecodedMonolithPayload extends EmbeddedMonolithPayload {
  manifest: ManifestV1;
}

interface CompressedMonolithEnvelope {
  encoding: 'gzip';
  data: string;
}

function isCompressedMonolithEnvelope(value: unknown): value is CompressedMonolithEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    'encoding' in value &&
    value.encoding === 'gzip' &&
    'data' in value &&
    typeof value.data === 'string'
  );
}

function isEmbeddedMonolithPayload(value: unknown): value is DecodedMonolithPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'manifest' in value &&
    typeof value.manifest === 'object' &&
    value.manifest !== null &&
    'modelFileName' in value &&
    typeof value.modelFileName === 'string' &&
    'modelGlbBase64' in value &&
    typeof value.modelGlbBase64 === 'string' &&
    value.modelGlbBase64.length > 0
  );
}

export const EMBEDDED_PAYLOAD_SCRIPT_ID = 'velodocs-embedded-payload';

let cachedTemplatePromise: Promise<string> | null = null;

export async function loadMonolithTemplateHtml(): Promise<string> {
  if (!cachedTemplatePromise) {
    cachedTemplatePromise = fetch('/velodocs-monolith-template.txt', {
      cache: 'no-store',
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(
            `Template HTML monolitis tidak ditemukan (HTTP ${response.status}). Pastikan build standalone telah dijalankan.`
          );
        }
        return response.text();
      })
      .catch((err) => {
        cachedTemplatePromise = null;
        throw err;
      });
  }
  return cachedTemplatePromise;
}

/**
 * Generates a self-contained monolithic HTML file whose UI is the exact VeloDocs+ Annotator
 * with manifest, binary 3D GLB model, and linked PDF drawings embedded directly inside the document.
 * Compresses only the manifest JSON via fflate.gzipSync when beneficial (avoiding double-gzip on GLB/PDFs).
 */
export async function buildMonolithicAnnotatorHtml(
  payload: EmbeddedMonolithPayload
): Promise<string> {
  const templateHtml = await loadMonolithTemplateHtml();
  let finalPayload: EmbeddedMonolithPayload = payload;

  if (payload.manifest) {
    const manifestJson = JSON.stringify(payload.manifest);
    if (manifestJson.length > 4096) {
      try {
        const { gzipSync, strToU8 } = await import('three/addons/libs/fflate.module.js');
        const compressedManifest = gzipSync(strToU8(manifestJson), { level: 6 });
        const manifestGzipBase64 = uint8ToBase64(compressedManifest);
        if (manifestGzipBase64.length + 24 < manifestJson.length) {
          const { manifest: _omitted, ...rest } = payload;
          finalPayload = {
            ...rest,
            manifestGzipBase64,
          };
        }
      } catch {
        // Fall back to inline JSON manifest if gzip compression fails
      }
    }
  }

  const serializedPayload = JSON.stringify(finalPayload);

  // Safely escape </script> sequences inside JSON so HTML parser never terminates early
  const safeJson = serializedPayload.replace(/<\/script/gi, '<\\/script');
  const payloadScriptTag = `<script id="${EMBEDDED_PAYLOAD_SCRIPT_ID}" type="application/json">${safeJson}</script>`;

  const marker = '<!--VELODOCS_EMBEDDED_PAYLOAD-->';
  if (templateHtml.includes(marker)) {
    return templateHtml.replace(marker, () => payloadScriptTag);
  }

  const bodyCloseIdx = templateHtml.lastIndexOf('</body>');
  if (bodyCloseIdx !== -1) {
    return (
      templateHtml.slice(0, bodyCloseIdx) +
      payloadScriptTag +
      '\n' +
      templateHtml.slice(bodyCloseIdx)
    );
  }

  return templateHtml + '\n' + payloadScriptTag;
}

export async function readEmbeddedMonolithPayload(): Promise<DecodedMonolithPayload | null> {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById(EMBEDDED_PAYLOAD_SCRIPT_ID);
  if (!el || !el.textContent?.trim()) return null;
  try {
    const text = el.textContent;
    let parsed = await parseMonolithPayloadInWorker(text);
    if (parsed === null) {
      parsed = JSON.parse(text) as unknown;
      if (isCompressedMonolithEnvelope(parsed)) {
        const { gunzipSync, strFromU8 } = await import(
          'three/addons/libs/fflate.module.js'
        );
        const jsonStr = strFromU8(gunzipSync(base64ToUint8(parsed.data)));
        parsed = JSON.parse(jsonStr) as unknown;
      }
      if (
        parsed &&
        typeof parsed === 'object' &&
        !('manifest' in parsed && (parsed as EmbeddedMonolithPayload).manifest) &&
        'manifestGzipBase64' in parsed &&
        typeof (parsed as EmbeddedMonolithPayload).manifestGzipBase64 === 'string'
      ) {
        const { gunzipSync, strFromU8 } = await import(
          'three/addons/libs/fflate.module.js'
        );
        const rawB64 = (parsed as EmbeddedMonolithPayload).manifestGzipBase64!;
        const manifestStr = strFromU8(gunzipSync(base64ToUint8(rawB64)));
        const obj = parsed as EmbeddedMonolithPayload;
        obj.manifest = JSON.parse(manifestStr) as ManifestV1;
        delete obj.manifestGzipBase64;
      }
    }

    if (isEmbeddedMonolithPayload(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}
