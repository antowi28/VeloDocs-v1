# 🚀 Laporan Review Optimasi VeloDocs Suite (Target: PC Lokal)

**Tanggal review:** 2 Desember 2026
**Scope:** `src/` (React + Three.js + pdfjs-dist + web-ifc), `vite.config.ts`, `vite.standalone.config.ts`, `index.html`, `src-tauri/`

Aplikasi ini adalah **VeloDocs Suite** — generator & viewer BIM offline-first (IFC → GLB → HTML monolith).
Review difokuskan pada 3 dimensi kecepatan di PC lokal:

1. **Startup / load time** (seberapa cepat aplikasi tampil & interaktif)
2. **Runtime responsiveness** (navigasi 3D, buka PDF, scroll daftar dokumen)
3. **Throughput tugas berat** (parse IFC, build GLB, export ZIP/monolith HTML)

---

## Ringkasan Temuan (Prioritas)

| # | Bagian | File | Dampak | Upaya |
|---|--------|------|--------|-------|
| P1 | Semua dependency besar dibundel ke bundle utama tanpa code-splitting | `src/App.tsx`, `src/main.tsx` | 🔴 Tinggi | Sedang |
| P1 | Worker IFC di-inline sebagai base64 (`?worker&inline`) | `src/utils/ifcLoader.ts` | 🔴 Tinggi | Kecil |
| P1 | Konversi Base64 + gunzip GLB/PDF di main thread saat load monolith | `src/utils/glbBuilder.ts`, `monolithExporter.ts` | 🔴 Tinggi | Sedang |
| P2 | Render loop 3D selalu aktif (bukan on-demand penuh) | `src/components/Viewport3D.tsx` | 🟠 Sedang | Kecil |
| P2 | List dokumen/tanpa virtualisasi & tanpa `React.memo` | `DynamicLinkIndex.tsx`, `ManifestGenerator.tsx` | 🟠 Sedang | Sedang |
| P2 | Tidak ada cache persisten hasil parse IFC antar sesi | `src/utils/ifcLoader.ts` | 🟠 Sedang | Sedang |
| P3 | Font eksternal (Google Fonts) memblokir startup offline | `index.html` | 🟡 Rendah | Kecil |
| P3 | Build dua-pass untuk standalone, `assetsInlineLimit` ekstrem | `package.json`, `vite.standalone.config.ts` | 🟡 Rendah (build) | Kecil |
| P3 | SHA-256 via WebCrypto dengan fallback slicing bytes | `src/utils/integrity.ts` | 🟡 Rendah | Kecil |

---

## Detail Temuan & Rekomendasi

### P1.1 — Bundle utama menampung SEMUA library berat (tidak ada lazy loading)

**Bukti di kode:**
`src/App.tsx` mengimpor secara statis:
```ts
import JSZip from 'jszip';
import { Viewport3D } from './components/Viewport3D';   // → three (~600KB min)
import { PdfWorkspace } from './components/PdfWorkspace'; // → pdfjs-dist (~1MB+) + worker
import { ManifestGenerator } from './components/ManifestGenerator'; // → web-ifc glue, glbBuilder
```
dan `Viewport3D.tsx` mengimpor `three`, `OrbitControls`, `GLTFLoader`, `MeshoptDecoder/Simplifier` secara top-level; `PdfWorkspace.tsx` mengimpor `pdfjs-dist` top-level.

**Masalah:** Saat aplikasi dibuka di PC lokal, browser harus *download, parse, dan compile* seluruh three.js + pdfjs + jszip + web-ifc sebelum React bisa render apa pun — padahal user mungkin hanya ingin melihat daftar dokumen dulu. Ini penyebab #1 lambatnya FCP/TTI.

**Rekomendasi:**
```tsx
// App.tsx
const Viewport3D = React.lazy(() => import('./components/Viewport3D'));
const PdfWorkspace = React.lazy(() => import('./components/PdfWorkspace'));
const ManifestGenerator = React.lazy(() => import('./components/ManifestGenerator'));
// bungkus dengan <Suspense fallback={<Skeleton/>}> per tab/panel
```
- Pisahkan juga `lucide-react` agar hanya ikon yang dipakai yang ter-bundle (sudah tree-shakeable jika impor per-ikon, cek baris 3–23 App.tsx).
- Untuk mode **standalone/monolith** memang harus satu file (by design) — tapi untuk **aplikasi generator yang dijalankan dev/lokal**, splitting akan mempercepat startup drastis. Tambahkan `manualChunks` di `vite.config.ts`:
```ts
build: {
  rollupOptions: {
    output: { manualChunks: { three: ['three'], pdfjs: ['pdfjs-dist'], ifc: ['web-ifc'] } }
  }
}
```

### P1.2 — Worker IFC di-inline sebagai base64 string

**Bukti:** `src/utils/ifcLoader.ts` baris 2:
```ts
import IfcParserWorker from '../workers/ifcParserWorker?worker&inline';
```
Worker ini menarik seluruh modul `ifcCore.ts` (1.568 baris) + binding `web-ifc` ke dalam bundle utama sebagai blob base64.

**Masalah:**
- Menambah ukuran chunk utama (yang harus diparse main thread sebelum app jalan).
- Decode base64 → Blob terjadi saat startup meski user tidak pernah menyentuh fitur IFC.

**Rekomendasi:**
- Untuk build **dev/normal**: gunakan `?worker&url` atau default `new Worker(new URL(...))` agar worker jadi file terpisah yang dimuat paralel & di-cache Vite/browser.
- Pertahankan `&inline` **hanya** untuk build standalone monolith (via env flag), karena di sana memang tidak boleh ada file tambahan.
- Catatan positif: already ada singleton worker + LRU cache model (`MAX_CACHED_IFC_MODELS = 3`) — pertahankan.

### P1.3 — Dekode Base64 + gunzip berjalan di main thread saat load paket

**Bukti:** `glbBuilder.ts` menyimpan GLB sebagai gzip level 6 + base64 (`encodeGlbForEmbedding`), lalu `decodeGlbFromMonolithPayload` dan `base64ToUint8` (loop per-byte pakai `atob`) dipanggil dari UI thread saat membuka paket; `monolithExporter.ts:116` melakukan `gunzipSync(base64ToUint8(...))`.

**Masalah:** Pada PC lokal dengan paket berisi GLB puluhan MB + banyak PDF embedded, `atob` + `gunzipSync` sinkron memblokir thread → UI freeze beberapa detik setelah klik "Open Package".

**Rekomendasi:**
- Pindahkan `base64 → Uint8Array → gunzip` ke Web Worker (reuse pola worker IFC yang sudah ada).
- Ganti loop per-byte `uint8ToBase64/base64ToUint8` dengan `Blob.arrayBuffer()`/`TextDecoder` path atau `Uint8Array.from(atob(...), c => c.charCodeAt(0))` tetap lambat — paling baik: simpan payload sebagai **binary string per-chunk** atau gunakan Compression Streams API (`DecompressionStream('gzip')`) yang native & streaming:
```ts
const ds = new DecompressionStream('gzip');
const bytes = await new Response(blob.pipeThrough(ds)).arrayBuffer();
```
- `toDataURL('image/png')` pada snapshot 3D (`Viewport3D.tsx:258`) juga blocking — gunakan `canvas.convertToBlob()` async.

### P2.1 — Render loop 3D: render-on-demand belum penuh

**Bukti:** `Viewport3D.tsx` memiliki mekanisme `requestRender()` + `renderDirty` (bagus ✅), tetapi `controls.update()` dipanggil tiap frame selama animasi camera, dan transisi camera me-lerp terus-menerus; shadow map `PCFSoftShadowMap` aktif non-software-GL.

**Masalah:** Di GPU lemah/integrated graphics PC lokal, shadow soft + PMREM + lerp loop membuat fan berisik & battery drain walau layar diam.

**Rekomendasi:**
- Pastikan `animate` benar-benar berhenti total saat `!needsMore && !renderDirty` (audit jalur `controls.addEventListener('change', requestRender)`).
- Turunkan kualitas adaptif: `shadowMap.type = THREE.BasicShadowMap` atau matikan shadow bila elemen > N; sudah ada deteksi `isSoftwareGl` — perluas menjadi "low-power mode" (matikan tone mapping ACES + PMREM environment, ganti hemisphere light sederhana).
- Batasi `setPixelRatio(Math.min(devicePixelRatio, isSoftwareGl ? 1 : 1.5))` untuk layar HiDPI murah.

### P2.2 — Daftar dokumen panjang tanpa virtualisasi & komponen list tanpa memo

**Bukti:** `grep React.memo` pada `src/components/*.tsx` → **0 hasil**. `DynamicLinkIndex.tsx` (335 baris) me-render seluruh register drawing dengan `.map()` + filter per render; `ManifestGenerator.tsx` (2.246 baris, ~40+ `useState`) memicu re-render seluruh pohon tiap keystroke form.

**Masalah:** Paket ISO 19650 nyata berisi ratusan lembar gambar → setiap ketik 1 karakter di field proyek me-render ulang semua baris + kalkulasi mapping regex (`sectionMapper.ts`, `iso19650.ts`) → input lag di PC lokal.

**Rekomendasi:**
- Bungkus row list dengan `React.memo`, dan `useCallback` untuk handler per-baris (stabil).
- Virtualisasi: integrasikan rendering windowing sederhana (atau `@tanstack/react-virtual`) untuk Drawing Register & element list IFC (bisa ribuan `IfcWall` dll.).
- Debounce state pencarian/filter (`useDeferredValue` bawaan React 19 sangat cocok, mengingat project sudah React 19).
- Pecah `ManifestGenerator.tsx` menjadi sub-komponen agar state form tidak men-trigger render list.

### P2.3 — Tidak ada cache persisten hasil tessellasi IFC

**Bukti:** `ifcLoader.ts` hanya cache in-memory (`parsedModelCache` Map, max 3). Setiap sesi baru → parse+tessellate IFC dari nol (ini operasi paling mahal, hitungan menit untuk model besar via WASM).

**Rekomendasi:**
- Simpan `SerializedIfcModel` (atau GLB hasil build) di **IndexedDB** dengan key = `computeIfcCacheKey(bytes)` yang sudah ada. Load kedua kali instan.
- Di Tauri, manfaatkan plugin `fs`/app-data dir untuk cache file `.glb` di disk (sudah ada `src-tauri/src/packaging.rs` sebagai fondasi).

### P3.1 — Google Fonts blocking di `index.html`

**Bukti:** `<link href="https://fonts.googleapis.com/css2?...">` tanpa `media="print" onload` / `font-display: swap` kustom.

**Masalah:** Klaim produk adalah *offline-first*, tapi di PC lokal tanpa internet, request font bisa menunda first paint (terutama lewat proxy korporat dengan timeout panjang).

**Rekomendasi:** Self-host 3 font keluarga tersebut di `public/fonts/` + `@font-face` dengan `font-display: swap`, atau minimal tambahkan `preconnect` (sudah ada) + fallback stack yang rapat. Bonus: menghilangkan 3 DNS handshake saat online.

### P3.2 — Pipeline build dua-pass & inline limit ekstrem

**Bukti:** `"build": "vite build --config vite.standalone.config.ts && vite build"` dengan `assetsInlineLimit: 100_000_000` dan `inlineDynamicImports: true`; plugin `inlineMonolithHtmlPlugin` menggabungkan semua JS/CSS ke satu HTML raksasa (ratusan MB bila asset ikut).

**Masalah:** Waktu build lama & bundler memory spike; bukan masalah runtime, tapi memperlambat iterasi dev di PC lokal.

**Rekomendasi:**
- Jalankan build standalone hanya via script terpisah (`build:standalone`), jangan default `npm run build`.
- Gunakan esbuild target `esnext` & `minify: 'esbuild'` eksplisit; aktifkan `build.chunkSizeWarningLimit` hanya untuk CI.
- WASM web-ifc di `public/wasm` (1.7MB) sebaiknya di-*preload* hanya saat tab generator dibuka (`<link rel="modulepreload">` kondisional / dynamic import).

### P3.3 — Integrity check SHA-256 pada load paket

**Bukti:** `platformExport.ts` memanggil `computeSha256Hex` untuk setiap PDF (concurrency 6 — bagus ✅), tetapi `bytes.slice().buffer` pada `integrity.ts:35` menduplikasi memori penuh file bila buffer tidak aligned → lonjakan RAM sesaat × jumlah file.

**Rekomendasi:** Hindari slice dengan membaca via `new Blob([bytes]).arrayBuffer()` (tetap salin tapi streamed) atau hash incremental (WebCrypto belum mendukung; alternatif: jalankan hashing di worker yang sama dengan pipeline decode P1.3, sehingga transferable `bytes.buffer` langsung di-move, tanpa copy).

---

## Quick Wins (< 1 jam, dampak terasa)

1. `React.lazy` + `Suspense` untuk `Viewport3D`, `PdfWorkspace`, `ManifestGenerator` di `App.tsx`.
2. Ganti `?worker&inline` → `?worker` untuk build dev/normal.
3. Tambahkan `manualChunks` (three/pdfjs/web-ifc/jszip) di `vite.config.ts`.
4. Self-host font atau `font-display: swap`.
5. `useDeferredValue` untuk input pencarian di DynamicLinkIndex.
6. Pisahkan script `build:standalone` dari `build` default.

## roadmap Bertahap

| Fase | Item | Estimasi efek di PC lokal |
|------|------|---------------------------|
| 1 | P1.1, P1.2, quick wins | Startup 2–4× lebih cepat |
| 2 | P1.3 (worker decode + CompressionStream), P2.2 (memo/virtual) | Hilangkan freeze saat buka paket & ketik form |
| 3 | P2.3 (cache IndexedDB/disk), P2.1 (low-power mode) | Buka model yang sama = instan; GPU/ram lebih ringan |
| 4 | P3.x | Build & memory hygiene |

---

## Catatan Positif (Sudah Baik, Pertahankan)

- Web Worker untuk parsing/tessellasi IFC dengan transferables (`ifcParserWorker.ts`) ✅
- Singleton worker + dedupe request in-flight + LRU cache model ✅
- Render-on-demand skeleton (`requestRender`/`renderDirty`) di Viewport3D ✅
- Deteksi software WebGL + penurunan pixel ratio/shadow ✅
- `mapWithConcurrency` untuk hashing/export PDF, cap raster canvas 5MP di PdfWorkspace ✅
- Path ekspor native Tauri (menghindari bridge base64 besar) ✅
