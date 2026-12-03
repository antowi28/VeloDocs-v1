import { extractAndTessellateIfcCore, SerializedIfcModel } from '../utils/ifcCore';

interface ParseRequestMessage {
  id: number;
  ifcBytes: Uint8Array;
  wasmBaseUrl: string;
}

type ParseResponseMessage =
  | { id: number; ok: true; result: SerializedIfcModel }
  | { id: number; ok: false; error: string };

interface MinimalWorkerScope {
  onmessage: ((event: MessageEvent<ParseRequestMessage>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const workerScope =
  typeof self !== 'undefined' ? (self as unknown as MinimalWorkerScope) : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<ParseRequestMessage>) => {
  const { id, ifcBytes, wasmBaseUrl } = event.data;
  try {
    const result = await extractAndTessellateIfcCore(ifcBytes, wasmBaseUrl);
    const transferSet = new Set<ArrayBuffer>();
    for (const g of result.geometries) {
      if (g.positions.buffer instanceof ArrayBuffer) transferSet.add(g.positions.buffer);
      if (g.normals.buffer instanceof ArrayBuffer) transferSet.add(g.normals.buffer);
      if (g.indices.buffer instanceof ArrayBuffer) transferSet.add(g.indices.buffer);
    }
    const response: ParseResponseMessage = { id, ok: true, result };
    workerScope.postMessage(response, Array.from(transferSet));
  } catch (err) {
    const response: ParseResponseMessage = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal memproses file IFC di Web Worker.',
    };
    workerScope.postMessage(response);
  }
  };
}
