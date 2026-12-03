# Laporan Review & Rekomendasi Optimasi VeloDocs Suite

Dokumen ini merangkum hasil review teknis menyeluruh terhadap arsitektur frontend (`React + Vite + TypeScript + Three.js + pdfjs-dist + web-ifc`), build *monolithic standalone HTML*, serta backend desktop Tauri (`Rust`) pada proyek **VeloDocs Suite**.

---

## Ringkasan Temuan Utama

| Prioritas | Area | Temuan Kunci | Dampak |
| :--- | :--- | :--- | :--- |
| **Tinggi** | Ukuran Bundle & HTML Monolit | Template `public/velodocs-monolith-template.txt` membengkak hingga **10.75 MB** (`11,005.3 KB`) karena ikut membundel `ManifestGenerator`, `web-ifc`, `glbBuilder`, `samplePackage`, dan duplikasi inline worker | Ukuran file HTML deliverable membesar ~3–4x lipat sebelum ditambah model GLB & PDF |
| **Tinggi** | IPC & Memori Tauri | `scan_package_folder` mengirim seluruh file biner (`.ifc`, `.pdf`, `.glb`) sebagai Base64 JSON di awal dan men-decode di main thread JS | Lonjakan RAM 3–4x ukuran proyek & UI *stutter* saat membuka folder besar |
| **Tinggi** | Kompresi Ganda Monolit | Payload GLB dikompresi gzip + Base64, lalu seluruh payload JSON (termasuk `modelGlbBase64` dan `embeddedPdfs`) dikompresi gzip + Base64 sekali lagi | Pemborosan CPU saat ekspor dan memperlambat waktu buka file HTML monolit |
| **Tinggi** | Anotasi PDF & Render SVG | `PdfWorkspace.tsx` memanggil `onChangeAnnotations` di state root `App.tsx` pada setiap `pointermove`; `SectionGridMapperModal.tsx` me-render semua elemen sebagai node `<rect><title>` SVG | Re-render seluruh aplikasi 60–120x/detik saat drag markup & lag parah pada model IFC ribuan elemen |
| **Sedang** | Performa WebGL 3D | `Viewport3D.tsx` meng-clone `MeshStandardMaterial` per grup elemen, memanggil `mat.needsUpdate = true` massal tiap seleksi, dan membuat 2 `CanvasTexture` identik per grid | Meningkatkan draw calls, shader recompilation, dan konsumsi VRAM pada model besar |
| **Sedang** | Offline-First & Keamanan | `index.html` dan `standalone.html` masih memuat font eksternal dari `fonts.googleapis.com`; `tauri.conf.json` menyetel `csp: null` | Delay/error jaringan saat benar-benar offline & permukaan keamanan desktop kurang ketat |
| **Rendah** | Kebersihan Kode & Dependensi | Dependensi tidak terpakai (`@google/genai`, `express`, `dotenv`, `motion`, `@types/express`) dan aset `public/assets/aistudio/` masih tersimpan | Menambah ukuran instalasi `node_modules` dan output `dist` |

---

## 1. Optimasi Ukuran Bundle & HTML Monolitis (Prioritas Tinggi)

### 1.1 Pemisahan Entry Point Standalone Viewer (`10.75 MB` → Target `~2–3 MB`)
* **Kondisi Saat Ini:**
  * `src/standaloneMain.tsx` me-render `src/App.tsx` yang sama dengan aplikasi utama (`src/main.tsx`).
  * Pada `vite.standalone.config.ts`, opsi `codeSplitting: false` dan `assetsInlineLimit: 100_000_000` menyatukan seluruh dependensi ke `standalone-CDhZfqZa.js` (**10,961.6 KB / 10.7 MB**) menghasilkan `public/velodocs-monolith-template.txt` sebesar **10.75 MB**.
  * Template HTML harus dibuat setelah Vite menyelesaikan output bundle. Jika dibuat terlalu dini, marker preload seperti `__VITE_PRELOAD__...` tertinggal di HTML dan menyebabkan `ReferenceError` saat dibuka sebagai file lokal, sehingga halaman tampak putih.
  * Padahal di mode monolit (`isEmbeddedDeliverable === true`), model sudah berbentuk `.glb` tersemat dan tab `Package Generator` disembunyikan. Namun kode `ManifestGenerator`, `ifcLoader.ts`, `ifcCore.ts` (`web-ifc-api.js` ~6.0 MB), `ifcParserWorker.ts?worker&inline`, `glbBuilder.ts` (`GLTFExporter` + `MeshoptSimplifier`), dan `samplePackage.ts` (`pdf-lib`) tetap ikut masuk ke bundle standalone.
* **Rekomendasi:**
  * Buat entry komponen khusus untuk mode deliverable, misalnya `StandaloneApp.tsx` (dipakai oleh `src/standaloneMain.tsx`), yang hanya mengimpor `Viewport3D`, `DynamicLinkIndex`, `PdfWorkspace`, `AboutModal`, serta utilitas dekode monolit.
  * Jangan impor `ManifestGenerator`, `ifcLoader`, `ifcCore`, `glbBuilder` (kecuali `encodeGlbForMonolithPayload` bila perlu — lebih baik pisahkan fungsi dekode/util ringan), atau `samplePackage` di `StandaloneApp.tsx`.

### 1.2 Eliminasi Duplikasi `web-ifc` antara Bundle Utama & Inline Worker
* **Kondisi Saat Ini:**
  * Di `dist/assets/` (build reguler `vite.config.ts`), chunk `ifcLoader-BiBOX0Pq.js` berukuran **7,112.8 KB (6.95 MB)**.
  * Penyebabnya: `src/utils/ifcLoader.ts` mengimpor **keduanya**: `IfcParserWorker from '../workers/ifcParserWorker?worker&inline'` (yang membungkus `ifcCore.ts` + `web-ifc` ke dalam inline worker) **sekaligus** mengimpor statis `extractAndTessellateIfcCore` dari `./ifcCore` untuk jalur fallback main-thread (`ifcLoader.ts` baris 2 & 6).
* **Rekomendasi:**
  * Muat `extractAndTessellateIfcCore` secara dinamis (`const { extractAndTessellateIfcCore } = await import('./ifcCore')`) **hanya** ketika worker gagal/tidak tersedia (mis. di `file://`), dan pisahkan `web-ifc` ke dalam `manualChunks` di `vite.config.ts`.
  * Untuk build web/Tauri reguler (`vite.config.ts`), pertimbangkan memakai worker module biasa (`?worker`, tanpa `&inline`) karena file worker sudah disajikan dari origin lokal/asset bundle Tauri, sehingga tidak membengkak sebagai base64/string di chunk `ifcLoader`.

### 1.3 Optimasi `vite.config.ts` & Chunking `pdf-lib`
* **Kondisi Saat Ini:** `vite.config.ts` sudah memisahkan `fflate`, `pdfjs`, `jszip`, dan `three`, namun `pdf-lib` dan `web-ifc` belum dipisahkan.
* **Rekomendasi:** Pisahkan `pdf-lib` ke chunk terpisah agar tidak masuk ke entry chunk `index-*.js` (**688.1 KB**), karena `pdf-lib` hanya dibutuhkan saat mengekspor PDF beranotasi (`PdfWorkspace`) atau membuat paket demo (`samplePackage`).

---

## 2. Optimasi Pipeline Data, IPC Tauri & Memori (Prioritas Tinggi)

### 2.1 Lazy-Load Byte PDF & Hindari Base64 Penuh di `scan_package_folder`
* **Kondisi Saat Ini:**
  * Di `src-tauri/src/packaging.rs` (`scan_package_folder`, baris 385–408), Rust membaca isi **semua** file `.ifc`, `.pdf`, `.glb`, `.zip` sekaligus ke RAM, meng-encode menjadi `data_base64`, lalu mengirim array JSON besar ke frontend.
  * Di `src/utils/platformExport.ts` (`scanPackageFolderNative`, baris 158–174), setiap item di-decode sinkron via `base64ToUint8` (loop `atob` + `charCodeAt`) di main thread.
  * Selain itu `write_binary_file_b64` dan `export_offline_zip_native` (bila tanpa `sourcePath`) juga melewati jalur serialisasi Base64 JSON.
* **Rekomendasi:**
  * Saat `scan_package_folder`, Rust cukup menghitung dan mengembalikan metadata (`name`, `relativePath`, `sourcePath`, `size`, `sha256`) untuk file `.pdf` tanpa mengirim `data_base64`! Pemeriksaan integritas (`verifyPackageIntegrity` di `src/utils/integrity.ts`) hanya membutuhkan keberadaan file, `size`, dan `sha256`.
  * Muat byte PDF secara *on-demand* (lazy) menggunakan `tauri-plugin-fs` (`readFile`) atau command Rust berbasis `tauri::ipc::Response` (binary raw tanpa Base64) hanya saat PDF tersebut benar-benar dibuka di `PdfWorkspace.tsx`. Saat ekspor paket, `packaging.rs` sudah bisa membaca langsung dari `source_path` di disk (`resolve_pdf_bytes_and_b64`).

### 2.2 Hilangkan Kompresi Gzip Ganda pada Payload Monolit
* **Kondisi Saat Ini:**
  * `encodeGlbForMonolithPayload` (`src/utils/glbBuilder.ts` baris 26–45) mengompresi `glbBytes` dengan `gzipSync`, lalu meng-encode ke Base64 (`modelGlbEncoding: 'gzip'`).
  * Selanjutnya `buildMonolithicAnnotatorHtml` (`src/utils/monolithExporter.ts` baris 84–104) dan `build_monolith_html_internal` (`src-tauri/src/packaging.rs` baris 304–319) mengompresi **seluruh JSON envelope** (yang berisi `modelGlbBase64` yang sudah di-gzip + Base64!) dengan gzip sekali lagi.
  * Akibatnya saat membuka HTML monolit (`App.tsx` baris 150–153 & `monolithExporter.ts` baris 128–153), browser harus melakukan **gunzip + base64 decode dua kali** untuk model 3D.
* **Rekomendasi:**
  * Jika seluruh payload HTML dibungkus dalam `CompressedMonolithEnvelope` (`encoding: 'gzip'`), simpan `modelGlbBase64` dengan `modelGlbEncoding: 'raw'` agar kompresi gzip hanya terjadi satu kali di level envelope (atau kompres biner GLB/PDF hanya bila envelope tidak dikompresi). Ini memangkas waktu ekspor dan mempercepat *Time-to-Interactive* saat membuka file HTML monolit.

### 2.3 Lazy Decode `embeddedPdfs` Saat Startup Monolit (`App.tsx`)
* **Kondisi Saat Ini:**
  * Di `src/App.tsx` baris 163–190, saat membuka HTML monolit, seluruh `embeddedPayload.embeddedPdfs` langsung di-decode dari Base64 ke `Uint8Array` di awal (`isLoadingPackage = true`), dan state `embeddedPayload` tetap memegang seluruh string `base64` asli di memori React!
* **Rekomendasi:**
  * Simpan daftar PDF tertanam sebagai entri lazy (atau decode bertahap setelah 3D viewport selesai render), dan **hapus/kosongkan** field `base64` dari state `embeddedPayload` setelah byte PDF masuk ke `loadedFiles` agar Garbage Collector dapat membebaskan string Base64 puluhan MB tersebut.

### 2.4 Pengelolaan Memori Cache Model IFC (`ifcLoader.ts` & `ifcCore.ts`)
* **Kondisi Saat Ini:**
  * `src/utils/ifcLoader.ts` menyimpan hingga `MAX_CACHED_IFC_MODELS = 3` `SerializedIfcModel` (berisi seluruh `Float32Array` posisi, normal, dan `Uint32Array` indeks) di `parsedModelCache`. Saat scene Three.js dibangun, buffer tersebut disalin lagi ke GPU / objek `THREE.BufferGeometry`, sementara `modelFile.bytes` juga tetap berada di state React.
  * Di `src/utils/ifcCore.ts`, `resolveLocalPlacementMatrix` (baris 843–870) dan `readCartesianPoint`/`readDirection` belum memiliki cache memoization per `expressId`, sehingga rantai placement induk (`Site -> Building -> Storey`) dibaca berulang dari `web-ifc`.
* **Rekomendasi:**
  * Turunkan `MAX_CACHED_IFC_MODELS` ke `1` (atau bebaskan buffer geometri dari cache setelah `buildIfcThreeScene` dan ekspor GLB selesai jika tidak diperlukan lagi).
  * Tambahkan `Map<number, Mat4>` lokal di `extractAndTessellateIfcCore` untuk memoize `resolveLocalPlacementMatrix` guna mempercepat parsing IFC berskala besar.
  * Perkuat `computeIfcCacheKey` (`ifcLoader.ts` baris 18–32) atau gabungkan dengan nama file/timestamp jika file diunggah ulang agar menghindari potensi *hash collision* pada sampling 2048-byte.

### 2.5 Optimasi `byteEncoding.ts` & `glbBuilder.ts`
* **Kondisi Saat Ini:**
  * `src/utils/byteEncoding.ts` memakai `atob` + loop `charCodeAt` dan `btoa` + `String.fromCharCode(...sub)` di main thread.
  * `glbBuilder.ts` (`reduceBimRootForGlb` & `GLTFExporter.parseAsync`) berjalan penuh di main thread dan bisa membuat UI membeku pada model dengan ribuan mesh.
* **Rekomendasi:**
  * Gunakan Web Worker untuk operasi encoding Base64 besar atau manfaatkan API native modern (`Uint8Array.fromBase64` / `toBase64` bila didukung runtime, dengan fallback ke `byteEncoding.ts`).
  * Pada `glbBuilder.ts` (`extractElementsFromGlbBytes` & `Viewport3D.tsx` baris 1086), hindari menyalin `Uint8Array` bila `bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength` karena `GLTFLoader.parse(buffer, ...)` tidak melakukan *transfer ownership*.
  * Pindahkan proses simplifikasi / kuantisasi geometri atau beri `yieldToMain` (`setTimeout(0)` berkala) di dalam loop `reduceBimRootForGlb` agar UI menampilkan progress dan tidak freeze saat memproses ratusan mesh unik.

---

## 3. Optimasi Performa 3D Viewport (`Viewport3D.tsx` & `ifcLoader.ts`)

### 3.1 Kurangi Duplikasi Material & Hindari `mat.needsUpdate = true` Berlebihan
* **Kondisi Saat Ini:**
  * `Viewport3D.tsx` (`cloneMaterialsPerGroup`, baris 953–971) meng-clone `MeshStandardMaterial` untuk **setiap** `elementGroup`, sehingga pada model 3.000 elemen akan tercipta ribuan instance `THREE.Material` terpisah.
  * `updateHighlights` (baris 630–666) melakukan iterasi ke seluruh `elementGroups` dan menandai `mat.needsUpdate = true` pada setiap mesh di setiap pergantian seleksi. Dalam Three.js, `needsUpdate = true` memaksa pengecekan ulang shader/uniform secara mahal, apalagi saat `transparent` berubah bolak-balik.
* **Rekomendasi:**
  * Gunakan material bersama (*shared material pool*) untuk kondisi default dan satu set material *dimmed* bersama (atau `userData.originalMaterial` vs `sharedDimmedMaterial` + `highlightMaterial`). Hanya ubah referensi `mesh.material` saat seleksi aktif/berubah daripada meng-clone material tiap grup dan mengubah `mat.needsUpdate = true` secara massal.
  * Di `ifcLoader.ts`, pertimbangkan menggunakan `THREE.InstancedMesh` (atau *batched rendering*) untuk geometri `geomById` yang dipakai berulang (`placed` berjumlah banyak, seperti baut, kolom tipikal, mullion, atau furnitur) agar draw call turun drastis.

### 3.2 Cache Tekstur Bubble `IfcGridAxis`
* **Kondisi Saat Ini:** Di `Viewport3D.tsx` (`rebuildGridOverlay`, baris 793–805), setiap sumbu membuat **2** `<canvas>` 128×128 dan 2 `THREE.CanvasTexture` terpisah (titik awal dan titik akhir) meskipun label `axis.axisTag` dan warna `colorHex`-nya sama persis.
* **Rekomendasi:** Cache `SpriteMaterial` / `CanvasTexture` berdasarkan kunci `${axis.axisTag}:${colorHex}` di dalam `rebuildGridOverlay`, dan hanya dispose saat `gridRoot` dibersihkan (dengan memastikan setiap tekstur unik hanya di-dispose sekali).

### 3.3 Hindari Perhitungan `Box3` Seluruh Scene saat Seleksi Elemen
* **Kondisi Saat Ini:**
  * `useEffect` pada `selectedElementId` (`Viewport3D.tsx` baris 1194–1197) memanggil `rebuildBboxOverlay()`, yang selalu mengeksekusi `_box.setFromObject(bimRoot)` pada seluruh scene 3D dan `disposeOverlayGroup(bboxRoot)` **meskipun** `showBoundingBox === false`.
  * Di render body (`Viewport3D.tsx` baris 1263–1266), `elements.find(...)` dijalankan 2x setiap kali hover/select berubah.
* **Rekomendasi:**
  * Hitung `liveModelBboxSize` cukup satu kali setelah model dimuat (atau hanya saat `showBoundingBox` dinyalakan), dan pisahkan helper BBox elemen terpilih dari BBox model keseluruhan.
  * Gunakan `useMemo` untuk `elementById: Map<string, ModelElementInfo>` agar lookup elemen hover/select berjalan dalam O(1).

### 3.4 Akselerasi Raycasting Hover pada Model Besar
* **Kondisi Saat Ini:** `onPointerMove` (`Viewport3D.tsx` baris 611–624) menjalankan `raycaster.intersectObjects(bimRoot.children, true)` setiap 50ms terhadap seluruh mesh anak.
* **Rekomendasi:** Nonaktifkan hover raycasting saat kamera sedang di-drag (`OrbitControls` aktif), dan untuk model dengan jumlah triangle besar pertimbangkan `three-mesh-bvh` atau pre-check `Box3` per grup elemen sebelum memeriksa triangle.

---

## 4. Optimasi PDF Viewer, Anotasi & Modal Pemetaan

### 4.1 Hentikan Update State Root `App.tsx` di Setiap `pointermove` (`PdfWorkspace.tsx`)
* **Kondisi Saat Ini:**
  * State `annotations` berada di `App.tsx` (baris 88). Ketika pengguna menggeser atau me-resize anotasi di `PdfWorkspace.tsx` (baris 393–435), `handleOverlayPointerMove` memanggil `onChangeAnnotations((prev) => prev.map(...))` pada **setiap event `pointermove`**.
  * Hal ini memaksa `App.tsx` (dan seluruh tree di bawahnya termasuk `DynamicLinkIndex` yang tidak di-memoize) ikut me-render ulang puluhan kali per detik.
  * Selain itu, alat `freehand` (baris 443–445) menambahkan titik baru pada setiap `pointermove` tanpa *distance threshold*, memperbesar ukuran SVG dan jumlah panggilan `page.drawLine()` di `pdfExport.ts`.
* **Rekomendasi:**
  * Simpan posisi drag sementara di state lokal `PdfWorkspace` (seperti mekanisme `draftAnn` yang sudah dipakai saat menggambar baru), dan panggil `onChangeAnnotations` **hanya satu kali** pada `handleOverlayPointerUp`.
  * Terapkan *minimum Euclidean distance threshold* (mis. `>= 0.0025` dalam koordinat ternormalisasi) saat merekam titik `freehand` dan gunakan `React.memo` untuk `DynamicLinkIndex` serta `Viewport3D`.
  * Pre-compute jumlah anotasi per dokumen (`annotationCountByDocId`) menggunakan `useMemo` alih-alih memanggil `annotations.filter(...)` di dalam `documents.map(...)` (`PdfWorkspace.tsx` baris 610).
  * Di `src/utils/pdfExport.ts` (baris 69–70), sematkan `StandardFonts.HelveticaBold` dan `StandardFonts.Helvetica` secara kondisional hanya jika terdapat anotasi `text` atau `capture3d`.

### 4.2 Optimasi `SectionGridMapperModal.tsx` (SVG Footprint & List DOM)
* **Kondisi Saat Ini:**
  * Pada `SectionGridMapperModal.tsx` baris 379–399, **seluruh** elemen di `elements` di-render menjadi elemen SVG `<rect>` beserta `<title>` di dalam React, dan `getElementWorldAabb(el)` + `planView.toSvg(...)` dipanggil ulang untuk semua elemen di setiap perubahan input/filter `config`.
  * Di panel kanan (`SectionGridMapperModal.tsx` baris 942–966), **semua** `filterResult.matchedElements` di-render ke DOM tanpa batas (berbeda dengan `ManualElementMapperModal.tsx` yang membatasi `.slice(0, 400)`).
* **Rekomendasi:**
  * Ganti rendering footprint ribuan elemen dari SVG DOM ke `<canvas>` 2D (1 layer statis untuk semua elemen yang hanya digambar ulang saat `elements` / `planView` berubah, dan 1 layer highlight atau gambar ulang cepat di canvas untuk elemen terpilih), sementara SVG/interaksi cukup untuk `IfcGridAxis` dan kotak section overlay.
  * Terapkan pagination / virtualisasi atau `.slice(0, 300)` + tombol *"Tampilkan lebih banyak"* pada daftar `matchedElements` di panel kanan.

### 4.3 Optimasi Pencarian & Lookup di `DynamicLinkIndex.tsx` dan `ManifestGenerator.tsx`
* **Kondisi Saat Ini:**
  * `DynamicLinkIndex.tsx` baris 59 melakukan scan linear `doc.linkedElementIds.includes(selectedElementId)` untuk setiap dokumen saat elemen 3D dipilih, dan membangun string `hay` baru untuk setiap dokumen di setiap ketikan `searchQuery`.
  * `ManifestGenerator.tsx` baris 2142 juga memanggil `doc.linkedElementIds.includes(el.id)` di dalam render tabel matriks.
  * Di `ManifestGenerator.tsx`, beberapa handler (`handleAddRule`, `handlePdfUpload`, checkbox ISO 19650, hapus PDF) menjalankan `runAutoMapping` secara sinkron di main thread.
* **Rekomendasi:**
  * Buat `Map<string, Set<string>>` (`docIdsByElementId` atau `linkedSetByDocId`) dan `searchHaystackByDocId` via `useMemo` di `DynamicLinkIndex.tsx` dan `ManifestGenerator.tsx`.
  * Gunakan `useDeferredValue` pada `searchQuery` di `DynamicLinkIndex.tsx` dan `ManualElementMapperModal.tsx` agar ketikan pengguna tetap responsif pada dataset besar.
  * Ekstrak helper bersama untuk parsing IFC di `ManifestGenerator.tsx` (menghilangkan duplikasi antara `useEffect` baris 324–352 dan `handleModelUpload` baris 526–550).
  * Di `iso19650.ts` (`parseIfcStepText`, baris 551–555), hindari `ifcText.replace(/\r?\n/g, ' ').split(';')` yang mengalokasikan array string masif untuk file STEP besar; proses secara streaming per baris / chunk atau di dalam Web Worker.

---

## 5. Optimasi Build, Konfigurasi Offline & Kebersihan Proyek

1. **Hapus Ketergantungan Font Eksternal untuk Mode "100% Offline-First":**
   * `index.html` (baris 18–23) dan `standalone.html` (baris 11–16) masih menyertakan `<link href="https://fonts.googleapis.com/css2?..." rel="stylesheet" />`. Saat dibuka tanpa internet (khususnya file HTML monolit di lapangan), browser akan menunggu koneksi ke Google Fonts gagal sebelum fallback ke font sistem.
   * **Saran:** Bundel font lokal (`@fontsource/plus-jakarta-sans`, `@fontsource/outfit`, `@fontsource/jetbrains-mono` atau file `.woff2` subset) — atau gunakan system font stack bersih untuk build standalone agar nol request jaringan eksternal.
2. **Perketat Keamanan Desktop Tauri (`src-tauri/tauri.conf.json`):**
   * Saat ini `"csp": null` (`tauri.conf.json` baris 24). Tetapkan kebijakan CSP yang jelas (membatasi `default-src 'self'`, mengizinkan `'wasm-unsafe-eval'` untuk `web-ifc.wasm` dan `blob:`/`data:` seperlunya untuk worker & PDF canvas).
3. **Bersihkan Dependensi & Aset Mati:**
   * Di `package.json`, paket `@google/genai`, `express`, `dotenv`, `motion`, dan `@types/express` tidak digunakan sama sekali di seluruh kode sumber (`src/`, `index.html`, `standalone.html`, config Vite). Menghapusnya akan mempercepat `npm install` dan merampingkan `node_modules`.
   * Hapus folder aset tidak terpakai `public/assets/aistudio/` (`image_41d79662.png`, `image_9c784b91.png`, `image_b31604b7.png`, total ~94.7 KB) agar tidak ikut tersalin ke `dist/` dan `.vite-standalone-tmp/`.
   * Seragamkan lockfile (pilih satu antara `bun.lock` atau `package-lock.json`) dan ganti script `"clean": "rm -rf dist .vite-standalone-tmp server.js"` di `package.json` dengan skrip Node lintas platform agar berjalan mulus di Windows maupun Linux/macOS.
4. **Hapus Pemanggilan `setTimeout` untuk Fokus 3D (`App.tsx` baris 898–900):**
   * `setTimeout(() => { viewport3DRef.current?.focusElement(eid); }, 50)` tidak diperlukan karena `Viewport3D` selalu tetap mounted di Tab 1; fokus bisa langsung dijalankan atau dijadwalkan via `requestAnimationFrame` agar transisi kamera lebih deterministik.

---

## 6. Urutan Eksekusi yang Disarankan (Roadmap Cepat)

1. **Quick Wins (Risiko Rendah, Dampak Langsung):**
   * Perbaiki state drag lokal di `PdfWorkspace.tsx` + tambah `React.memo` pada `DynamicLinkIndex`.
   * Tambahkan threshold titik `freehand` di `PdfWorkspace.tsx` dan cache `CanvasTexture` grid di `Viewport3D.tsx`.
   * Hapus `mat.needsUpdate = true` yang tidak perlu saat highlight 3D & lookup O(1) di `DynamicLinkIndex.tsx`.
   * Hapus dependensi mati di `package.json`, aset `public/assets/aistudio/`, dan link Google Fonts eksternal di `standalone.html`.
2. **Optimasi Arsitektur Bundle (Dampak Terbesar pada Output HTML):**
   * Buat `StandaloneApp.tsx` terpisah untuk `standaloneMain.tsx` sehingga `web-ifc`, `ManifestGenerator`, dan `glbBuilder` tidak masuk ke `velodocs-monolith-template.txt`.
   * Hilangkan duplikasi `web-ifc` pada `ifcLoader.ts` + `ifcParserWorker.ts` dan hilangkan double-gzip di `monolithExporter.ts` / `packaging.rs`.
3. **Skalabilitas Model Besar (IFC >5.000 Elemen & Folder Proyek Besar):**
   * Selesai: `SectionGridMapperModal.tsx` merender footprint elemen pada dua layer `<canvas>` dan membatasi daftar awal ke 300 elemen dengan tombol untuk menampilkan lebih banyak; overlay sumbu/grid tetap SVG.
   * Selesai: `scan_package_folder` mengirim metadata dan hash PDF tanpa Base64. Byte PDF dibaca lewat IPC biner hanya saat PDF dibuka, lalu diverifikasi ukuran dan SHA-256.
   * Selesai: `ifcLoader.ts` menggabungkan instance berdasarkan geometri dan opasitas dengan material bersama; `Viewport3D.tsx` mempertahankan seleksi, highlight, visibilitas, bounds, dan disposal per instance.
