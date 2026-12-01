import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'three/addons/libs/fflate.module.js';
import { ManifestV1 } from '../types/velodocs';
import { base64ToUint8, uint8ToBase64 } from './glbBuilder';

export interface EmbeddedPdfEntry {
  name: string;
  relativePath: string;
  size: number;
  sha256?: string;
  base64: string;
}

export interface EmbeddedMonolithPayload {
  version: '1.0.0';
  manifest: ManifestV1;
  modelFileName: string;
  modelGlbBase64: string;
  modelGlbEncoding?: 'gzip' | 'raw';
  embeddedPdfs?: EmbeddedPdfEntry[];
  exportedAt: string;
}

interface CompressedMonolithEnvelope {
  encoding: 'gzip';
  data: string;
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
 * Compresses the entire JSON payload via fflate.gzipSync whenever it reduces HTML footprint.
 */
export async function buildMonolithicAnnotatorHtml(
  payload: EmbeddedMonolithPayload
): Promise<string> {
  const templateHtml = await loadMonolithTemplateHtml();
  const rawJson = JSON.stringify(payload);

  let serializedPayload = rawJson;
  try {
    const compressed = gzipSync(strToU8(rawJson), { level: 6 });
    const envelope: CompressedMonolithEnvelope = {
      encoding: 'gzip',
      data: uint8ToBase64(compressed),
    };
    const envelopeJson = JSON.stringify(envelope);
    if (envelopeJson.length < rawJson.length) {
      serializedPayload = envelopeJson;
    }
  } catch {
    // Fall back to raw JSON if gzip compression fails
  }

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

export function readEmbeddedMonolithPayload(): EmbeddedMonolithPayload | null {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById(EMBEDDED_PAYLOAD_SCRIPT_ID);
  if (!el || !el.textContent?.trim()) return null;
  try {
    const parsed = JSON.parse(el.textContent) as
      | EmbeddedMonolithPayload
      | CompressedMonolithEnvelope;

    if (
      parsed &&
      'encoding' in parsed &&
      parsed.encoding === 'gzip' &&
      typeof parsed.data === 'string'
    ) {
      const jsonStr = strFromU8(gunzipSync(base64ToUint8(parsed.data)));
      const unpacked = JSON.parse(jsonStr) as EmbeddedMonolithPayload;
      if (unpacked && unpacked.manifest && unpacked.modelGlbBase64) {
        return unpacked;
      }
      return null;
    }

    if (
      parsed &&
      'manifest' in parsed &&
      parsed.manifest &&
      'modelGlbBase64' in parsed &&
      parsed.modelGlbBase64
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}
