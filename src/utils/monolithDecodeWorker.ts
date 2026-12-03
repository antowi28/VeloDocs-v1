import { base64ToUint8 } from './byteEncoding';

const WORKER_SOURCE = `
self.onmessage = async (event) => {
  const { id, operation, value, gzip } = event.data;
  try {
    const decodeBase64 = (base64) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    };
    const gunzip = async (bytes) => {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('DecompressionStream is unavailable');
      }
      const stream = new Blob([bytes])
        .stream()
        .pipeThrough(new DecompressionStream('gzip'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    };

    if (operation === 'parse') {
      let payload = JSON.parse(value);
      if (
        payload &&
        payload.encoding === 'gzip' &&
        typeof payload.data === 'string'
      ) {
        const compressed = decodeBase64(payload.data);
        const decompressed = await gunzip(compressed);
        payload = JSON.parse(new TextDecoder().decode(decompressed));
      }
      if (
        payload &&
        !payload.manifest &&
        typeof payload.manifestGzipBase64 === 'string' &&
        payload.manifestGzipBase64.length > 0
      ) {
        const compressedManifest = decodeBase64(payload.manifestGzipBase64);
        const decompressedManifest = await gunzip(compressedManifest);
        payload.manifest = JSON.parse(new TextDecoder().decode(decompressedManifest));
        delete payload.manifestGzipBase64;
      }
      self.postMessage({ id, ok: true, result: payload });
      return;
    }

    let bytes = decodeBase64(value);
    if (gzip) bytes = await gunzip(bytes);
    self.postMessage({ id, ok: true, result: bytes.buffer }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
`;

type WorkerOperation = 'parse' | 'decode';
type WorkerResult = Record<string, unknown> | ArrayBuffer;

interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: WorkerResult;
  error?: string;
}

interface PendingRequest {
  resolve: (result: WorkerResult) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingRequest>();

function disableWorker(error: Error): void {
  workerDisabled = true;
  worker?.terminate();
  worker = null;
  for (const [id, request] of pendingRequests) {
    pendingRequests.delete(id);
    request.reject(error);
  }
}

function getWorker(): Worker | null {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (worker) return worker;

  let url: string | null = null;
  try {
    url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      const request = pendingRequests.get(response.id);
      if (!request) return;
      pendingRequests.delete(response.id);
      if (response.ok && response.result !== undefined) {
        request.resolve(response.result);
      } else {
        request.reject(new Error(response.error || 'Worker gagal memproses payload monolit.'));
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      disableWorker(new Error(event.message || 'Worker dekode monolit gagal.'));
    };
    worker.onmessageerror = () => {
      disableWorker(new Error('Respons worker dekode monolit tidak dapat dibaca.'));
    };
  } catch {
    workerDisabled = true;
    worker = null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
  return worker;
}

function runWorkerTask(
  operation: WorkerOperation,
  value: string,
  gzip = false
): Promise<WorkerResult> | null {
  const activeWorker = getWorker();
  if (!activeWorker) return null;

  const id = nextRequestId++;
  return new Promise<WorkerResult>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    try {
      activeWorker.postMessage({ id, operation, value, gzip });
    } catch (error) {
      pendingRequests.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

export async function decodeBase64Payload(
  base64: string,
  gzip = false
): Promise<Uint8Array> {
  try {
    const task = runWorkerTask('decode', base64, gzip);
    if (task) {
      const result = await task;
      if (!(result instanceof ArrayBuffer)) {
        throw new Error('Worker mengembalikan hasil dekode yang tidak valid.');
      }
      return new Uint8Array(result);
    }
  } catch {
    // Fall back for file:// restrictions, unsupported DecompressionStream, or worker failures.
  }

  const bytes = base64ToUint8(base64);
  if (!gzip) return bytes;
  const { gunzipSync } = await import('three/addons/libs/fflate.module.js');
  return gunzipSync(bytes);
}

export async function parseMonolithPayloadInWorker(text: string): Promise<unknown> {
  try {
    const task = runWorkerTask('parse', text);
    if (task) return await task;
  } catch {
    // Fall back to the main thread if worker execution is blocked by the runtime.
  }
  return null;
}
