import { decodeBase64Payload } from './monolithDecodeWorker';

export async function decodeGlbFromMonolithPayload(
  base64: string,
  encoding?: 'gzip' | 'raw'
): Promise<Uint8Array> {
  return decodeBase64Payload(base64, encoding === 'gzip');
}
