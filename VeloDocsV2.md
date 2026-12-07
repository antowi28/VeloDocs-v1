# VeloDocs v2 — Review Teknis dan Rencana Upgrade Engine

**Tanggal review:** 7 Desember 2026  
**Fokus:** beban saat membuka, menampilkan, dan mengekspor IFC berukuran >100 MB; rancangan v2 yang tetap mendukung workflow VeloDocs dan mode offline.

## Ringkasan eksekutif

Masalah performa pada IFC besar bersumber dari alur kerja yang memproses **seluruh model sekaligus** dan menggandakan representasinya di beberapa lapisan. Ukuran file IFC 100 MB bukan ukuran memori maksimum: proses saat ini membaca file utuh, mem-parsing dan men-tessellasi seluruh geometri, menyimpan buffer posisi/normal/indeks, membangun objek Three.js, lalu mengirim geometri ke GPU. Pada desktop, file IFC juga masih diubah menjadi Base64 saat pemindaian folder dan lewat IPC ke WebView. Puncak memori aktual belum diukur; perkiraan harus divalidasi pada file proyek nyata dan perangkat sasaran.

`InstancedMesh`, Web Worker, pemindahan buffer antarthread, cache LRU, pemotongan ukuran render PDF, serta rendering canvas pada pemetaan section sudah ada. Perubahan tersebut membantu, tetapi tidak membuat pipeline menjadi bertahap dan tidak membatasi jumlah geometri yang aktif. Karena itu mengganti renderer saja tidak akan menghilangkan akar masalah.

**Rekomendasi v2:** pisahkan UI dari pipeline impor IFC; konversi IFC menjadi paket model bertile/ber-LOD beserta indeks properti; tampilkan dan muat hanya tile yang diperlukan, dengan pelepasan tile di luar viewport. Untuk desktop Tauri, proses sumber berdasarkan path di backend lokal agar IFC tidak melewati serialisasi Base64. Pertahankan format HTML monolit untuk model kecil; deliverable model besar sebaiknya menjadi paket folder/ZIP yang berisi viewer, indeks, tile, dan PDF terpisah.

**Kandidat engine yang layak dibuktikan:** (A) pipeline web-ifc/Three.js yang menghasilkan tile glTF/GLB sebagai migrasi bertahap; (B) pipeline native berbasis IfcOpenShell dengan viewer BIM seperti xeokit/XKT. Jangan memutuskan pergantian engine sebelum kedua kandidat diuji pada model yang sama dan kompatibilitas lisensinya diperiksa.

## Ruang lingkup dan cara membaca temuan

Review mencakup kode first-party yang dilacak dalam `src/` dan `src-tauri/` (sekitar 16.100 baris), konfigurasi TypeScript/Vite/Tauri, entry HTML, manifest dependensi, README, dan `optimize.md`. Ini adalah review statis, bukan benchmark runtime atau audit keamanan formal. Tidak ditemukan file test/spec first-party dalam repo. `public/wasm/web-ifc.wasm` dan dependensi pihak ketiga tidak ditelaah isi binernya.

Beberapa angka pada `optimize.md` adalah snapshot lama dan tidak boleh dianggap sebagai ukuran build terkini. Saat review, file template monolit yang ada berukuran sekitar 3,75 MB; ukuran tersebut belum diverifikasi melalui build ulang. Temuan di bawah mengacu pada kode yang sekarang ada, bukan semua saran di catatan lama.

## Arsitektur saat ini

1. **UI dan alur kerja** — React/TypeScript menggabungkan Package Generator, pemetaan drawing ke elemen, viewer 3D, PDF, anotasi, integritas paket, dan ekspor. State pemuatan paket dan alur utama berada di `App.tsx`; workspace viewer bersama berada di `AnnotatorWorkspace.tsx`. `ManifestGenerator.tsx`, `Viewport3D.tsx`, `PdfWorkspace.tsx`, dan `SectionGridMapperModal.tsx` adalah komponen besar yang juga memuat sebagian logika domain.
2. **Impor IFC** — Generator membaca IFC sebagai `Uint8Array`; `ifcLoader.ts` mengirim salinan buffer ke worker. `ifcCore.ts` menggunakan web-ifc untuk membuka model dan melakukan `StreamAllMeshes`, mengumpulkan metadata, lalu membentuk array geometri dan placement bagi seluruh model. Jika parsing utama gagal, generator mencoba parser teks STEP yang lebih sederhana.
3. **Scene dan render** — `buildIfcThreeScene` membuat buffer geometry dan mengelompokkan placement ke `THREE.InstancedMesh`. `Viewport3D` menormalkan model, mengelola seleksi/visibilitas, melakukan raycast, dan merender scene melalui WebGL.
4. **Ekspor model** — `glbBuilder.ts` membangun scene, menyederhanakan/menggabungkan/kuantisasi geometri, lalu menjalankan `GLTFExporter.parseAsync` untuk menghasilkan GLB. Ini merupakan tahap tambahan setelah seluruh scene IFC dibentuk.
5. **Desktop dan deliverable** — Tauri/Rust menyediakan pemindaian folder, pembacaan PDF secara lazy, dan ekspor. PDF hasil pemindaian folder sudah dikirim sebagai metadata/hash dan byte dibaca saat diperlukan; file relevan non-PDF, termasuk IFC, masih dibaca utuh dan dikirim sebagai Base64. Ekspor monolit menyematkan GLB dan PDF ke satu HTML.
6. **PDF dan pemetaan** — PDF.js memuat dokumen ketika dipilih, membatasi raster halaman ke sekitar 5 MP, dan membatasi cache PDF. Section mapper sudah menggambar footprint pada canvas dan menampilkan daftar elemen secara bertahap.

## Temuan utama

### P1 — IFC besar melewati Base64 IPC di jalur desktop

`collect_folder_recursive` membaca setiap file relevan non-PDF ke memori dan memasukkannya sebagai Base64 ke respons `scan_package_folder`. Ini mencakup IFC, ZIP, GLB/GLTF, dan JSON. Di sisi UI, `scanPackageFolderNative` mendekode Base64 menjadi buffer lagi. Setelah itu jalur IFC mengirim salinan buffer ke worker. Pada IFC 100 MB, Base64 saja sekitar 133 MB sebelum menghitung JSON/string, byte hasil decode, salinan transfer, WASM, buffer tessellation, dan GPU. Angka ini ilustrasi ekspansi Base64, bukan ukuran puncak RAM terukur.

PDF memiliki jalur yang lebih baik: metadata/hash saat scan dan pembacaan byte biner melalui IPC ketika PDF dibuka. Pola serupa perlu diterapkan untuk IFC dan file besar lainnya. Jangan mengirim Base64 atau seluruh byte IFC sebagai bagian respons pemindaian folder.

Rujukan: [`packaging.rs`](./src-tauri/src/packaging.rs), [`fileTransfer.ts`](./src/utils/fileTransfer.ts), [`App.tsx`](./src/App.tsx).

### P1 — Parser dan viewer mematerialisasi geometri seluruh model

Worker mencegah parsing web-ifc memblokir event loop UI, namun bukan pemrosesan bertahap untuk viewer. `extractAndTessellateIfcCore` memproses semua mesh, menyalin vertex ke array posisi/normal dan indeks, lalu mengembalikan seluruh geometri serta placement. Viewer selanjutnya membangun seluruh buffer geometry dan instance mesh. Semua ini meningkatkan penggunaan memori CPU/WASM dan GPU secara berurutan atau tumpang tindih.

`MAX_CACHED_IFC_MODELS = 3` menyimpan beberapa hasil parsing lengkap. Cache hit menghemat parse ulang, tetapi model besar dapat mengunci banyak memori dan batas jumlah item tidak mengikuti ukuran byte atau kapasitas perangkat. `InstancedMesh` mengurangi jumlah objek/draw call untuk geometri berulang; ia tidak mengurangi total geometri unik, jumlah segitiga, atau kebutuhan buffer model yang sedang dimuat.

Rujukan: [`ifcCore.ts`](./src/utils/ifcCore.ts), [`ifcLoader.ts`](./src/utils/ifcLoader.ts), [`ifcParserWorker.ts`](./src/workers/ifcParserWorker.ts), [`Viewport3D.tsx`](./src/components/Viewport3D.tsx).

### P1 — Ekspor GLB memerlukan scene penuh dan pekerjaan CPU besar

Konversi IFC ke deliverable memanggil `buildIfcThreeScene`, kemudian reduksi geometri dan `GLTFExporter.parseAsync`. Tahapan ini membutuhkan scene/hasil ekspor berukuran besar dan sebagian operasi reduksi/serialisasi berjalan di runtime UI. `async` pada fungsi ekspor tidak dengan sendirinya memindahkan kerja sinkron yang berat dari main thread. Model yang berhasil dibuka belum tentu berhasil diekspor dengan memori yang sama.

Rujukan: [`glbBuilder.ts`](./src/utils/glbBuilder.ts), [`ManifestGenerator.tsx`](./src/components/ManifestGenerator.tsx).

### P2 — Operasi interaksi masih menyentuh seluruh instance/scene

Perubahan seleksi menelusuri element group dan memperbarui warna untuk tiap instance; perubahan level/disiplin mengiterasi placement untuk memperbarui matrix instance. Raycast klik dan hover menguji hierarki BIM secara rekursif. Pembaruan bounding box pada seleksi menjalankan `Box3.setFromObject` atas seluruh root model, bahkan saat overlay bounding box tidak aktif. Biaya ini mengikuti jumlah placement/mesh dan dapat membuat interaksi makin lambat setelah loading selesai.

Rujukan: [`Viewport3D.tsx`](./src/components/Viewport3D.tsx), [`ifcLoader.ts`](./src/utils/ifcLoader.ts).

### P2 — Browser dan arsip ZIP juga membaca banyak file sekaligus

Pemilihan folder pada browser mengubah file ke buffer penuh dengan concurrency 6; jalur ZIP mengekstrak seluruh entri ke buffer dan menyimpannya di map. Jadi jalur web juga dapat memiliki lonjakan memori, terutama ketika folder atau arsip berisi beberapa file besar. Jalur ini berbeda dari masalah IPC Tauri dan perlu punya batas konkurensi/ukuran serta strategi baca/ekstraksi bertahap.

Rujukan: [`App.tsx`](./src/App.tsx), [`monolithBootstrap.ts`](./src/utils/monolithBootstrap.ts).

### P2 — Format deliverable monolit membatasi skalabilitas model besar

GLB dan PDF yang disematkan membuat ukuran HTML sebanding dengan total payload dan memaksa browser membaca/mendekode konten untuk memulai aplikasi. Base64 menambah ukuran teks; JSON besar juga sulit diparse dan tidak cocok untuk memuat tile sesuai kebutuhan. Ini berlawanan dengan manfaat streaming/lazy-load yang diperlukan pada model besar. Monolit masih berguna untuk model kecil dan distribusi satu file; bukan format utama yang tepat untuk model IFC >100 MB.

Rujukan: [`monolithExporter.ts`](./src/utils/monolithExporter.ts), [`monolithBootstrap.ts`](./src/utils/monolithBootstrap.ts), [`platformExport.ts`](./src/utils/platformExport.ts), [`vite.standalone.config.ts`](./vite.standalone.config.ts).

### P3 — Fallback parser STEP dapat menggandakan penggunaan memori dan mengurangi kelengkapan data

Saat web-ifc gagal, generator mendekode seluruh IFC menjadi string. `parseIfcStepText` menormalkan seluruh teks dan membentuk array statement hasil split; file besar dapat memiliki beberapa salinan representasi teks sekaligus. Fallback ini membantu file STEP tertentu, tetapi tidak menggantikan parser geometri penuh dan dapat menghasilkan cakupan metadata/entitas berbeda. Kegagalan parser utama sebaiknya ditampilkan sebagai status diagnostik, bukan menyamarkan alasan fallback.

Rujukan: [`ManifestGenerator.tsx`](./src/components/ManifestGenerator.tsx), [`iso19650.ts`](./src/utils/iso19650.ts).

### Catatan yang sudah membaik sejak `optimize.md`

- Entry standalone sudah memakai `StandaloneApp.tsx` tersendiri, bukan `App.tsx` generator penuh.
- IFC parsing sudah memakai Web Worker pada runtime yang mendukungnya dan buffer hasil worker ditransfer.
- Scene IFC sudah mengelompokkan placement ke `InstancedMesh` dan memakai material bersama.
- Monolith JS menghindari kompresi ganda GLB/PDF; manifest dapat dikompresi terpisah.
- PDF folder Tauri sudah lazy-load melalui IPC biner; render halaman dibatasi; anotasi drag/freehand memakai draft lokal dan ambang jarak.
- Section mapper sudah memakai canvas dan pagination bertahap; `DynamicLinkIndex` sudah memoized dan menggunakan indeks relasi.

Karena itu beberapa rekomendasi lama—misalnya membuat entry standalone terpisah, memindahkan pointer-move ke state lokal, atau mengganti footprint SVG dengan canvas—sudah bukan gap yang perlu dikerjakan ulang. Namun batas cache IFC, pemindaian Base64 IFC, dan pemrosesan seluruh model masih merupakan gap nyata.

## Rancangan target VeloDocs v2

```text
IFC sumber
   │
   ├─ Desktop: Tauri/backend lokal memproses path file, tanpa Base64 IPC
   └─ Browser: worker membaca/memproses file; beri progress dan pembatalan
           │
           ▼
 Pipeline impor / konversi (versioned, cache berdasarkan hash sumber + versi engine)
           │
           ├─ manifest/index entitas & properti
           ├─ bounds, level, disiplin, GlobalId, relasi ke drawing
           └─ geometri tiled + LOD + metadata tile
                       │
                       ▼
 Viewer Adapter → Engine 3D (load/unload tile sesuai kamera/level/filter)
                       │
                       └─ React UI: seleksi, properti, drawing index, PDF/anotasi
```

### Prinsip desain

1. **Jadikan IFC format impor, bukan format runtime viewer.** Simpan artefak konversi versioned agar buka ulang proyek tidak mengulang parsing IFC.
2. **Model dibagi ke tile spasial/level/disiplin dan LOD.** Buka tile yang terlihat/terpilih; lepas tile di luar batas memori. Pertahankan index GlobalId/expressId agar klik model tetap mengarah ke dokumen yang benar.
3. **Pisahkan data semantik dari geometri.** Properti, level, disiplin, bounds, dan mapping drawing dapat dibaca tanpa memuat semua vertex. Simpan indeks yang dicari cepat (SQLite atau format index lokal yang setara) dan chunk geometri terpisah.
4. **Tugas berat berada di luar UI thread.** Impor, konversi, ekspor, hash, dan unpack harus memberi progress, mendukung cancel, menangani error yang dapat ditindaklanjuti, serta melepas resource setelah selesai.
5. **Memori dikendalikan berdasarkan byte.** Cache geometri punya budget byte, jumlah worker dibatasi, dan buffer/texture/worker di-dispose saat proyek ditutup atau cache dieviction.
6. **Kontrak engine stabil.** UI bergantung pada adapter (`loadModel`, `loadTile`, `unloadTile`, `selectEntity`, `setVisibility`, `getProperties`, `fitBounds`), bukan API engine secara langsung. Pertahankan `GlobalId` sebagai identitas lintas proses.
7. **Offline adalah syarat arsitektur.** Converter, viewer, WASM, dan aset runtime harus tersedia lokal; model dan PDF tidak wajib diunggah ke server.

### Opsi engine

| Opsi | Perubahan | Kelebihan | Risiko/hal yang harus diuji |
|---|---|---|---|
| **A. Pertahankan web-ifc + Three.js, tambahkan konversi tiled GLB dan viewer streaming** | Menengah | Menggunakan kode dan interaksi Three.js yang sudah ada; dapat dilakukan bertahap; kontrol format/paket sendiri. | Perlu merancang converter, skema tile/LOD, pemetaan identitas elemen, culling, dan lifecycle cache. Parsing IFC awal tetap berat di browser kecuali memakai converter desktop. |
| **B. Converter desktop IfcOpenShell + viewer BIM xeokit/XKT** | Besar | Memisahkan parsing IFC dari WebView; kandidat format/viewer yang berorientasi BIM; berpotensi mengurangi pekerjaan kustom di sisi viewer. | Uji dukungan versi IFC/properti/GlobalId dan kebutuhan lisensi SDK/converter; bundling runtime lintas OS; integrasi seleksi, section mapping, serta eksportabilitas offline perlu dibuktikan. Jangan anggap XKT otomatis menjamin streaming tile sesuai kebutuhan. |
| **C. Pertahankan viewer Three.js, tetapi konversi IFC ke cache native tiled terlebih dulu** | Menengah-besar | Jalur transisi paling terkontrol; mengatasi Base64 IPC dan menyimpan hasil parse untuk buka ulang. | Perlu format pertukaran stabil, distribusi tile untuk mode browser, dan viewer chunk lifecycle. Tetap ada risiko geometri GPU bila terlalu banyak tile dimuat. |

**Pilihan awal yang disarankan:** prototipe A dan B memakai adapter yang sama; pilih B hanya jika terbukti unggul pada benchmark dan lisensinya dapat diterima. Jika belum, lanjutkan C sebagai target transisi. Dengan begitu pemilihan engine tidak mengunci desain produk atau mewajibkan migrasi sekaligus.

### Format distribusi

- **Model kecil:** tetap izinkan HTML monolit satu file untuk kemudahan kirim; tetapkan batas ukuran yang berasal dari pengujian.
- **Model besar:** paket folder/ZIP berisi viewer offline, manifest/index semantik, chunk geometri, dan PDF sebagai file pendamping. Tauri membaca paket lokal melalui backend; browser dapat membuka folder melalui File System Access API atau memakai local static host yang disediakan produk.
- Jangan mengemas file besar ke satu string JSON/Base64. Arsip ZIP hanya menjadi wadah distribusi, bukan alasan untuk meng-ekstrak semua geometri sekaligus ke memori.

## Roadmap upgrade

### Tahap 0 — Baseline dan dataset uji

- Kumpulkan IFC proyek representatif dengan ukuran file, jumlah entitas, jumlah placement, jumlah segitiga, ukuran geometri unik, jumlah PDF, serta kompleksitas yang berbeda. Sertakan file sekitar 50, 100, dan >100 MB jika tersedia.
- Catat spesifikasi mesin rujukan (RAM, GPU, OS/browser) dan ukur waktu buka file, parsing, first render, ekspor GLB, peak RAM proses, ukuran cache/GPU bila tersedia, FPS saat orbit, dan waktu respons seleksi.
- Pisahkan waktu transfer IPC, parse IFC, tessellation, build scene, upload GPU, dan ekspor agar akar bottleneck dapat dibandingkan.
- Tetapkan target numerik setelah baseline. Usulan kriteria produk: UI tetap responsif selama impor; progress dan cancel tersedia; first view tidak menunggu semua tile selesai; penggunaan memori runtime dibatasi budget tile; interaksi mencapai sekurangnya 30 FPS pada mesin rujukan dan subset model yang telah disepakati.

### Tahap 1 — Containment pada v1 (risiko rendah)

- Ubah hasil `scan_package_folder` menjadi metadata/path untuk IFC, GLB, ZIP, dan file besar; jangan Base64-kan data model melalui IPC. Hindari juga pembacaan file besar berulang selama satu sesi.
- Batasi cache IFC berdasarkan byte, default maksimal satu model besar, dan sediakan evict/clear yang melepas seluruh typed array, object geometry, material, tekstur, worker, serta resource GPU yang tidak lagi dipakai.
- Batasi konkurensi pembacaan folder/ZIP; sediakan batas ukuran dan pesan kegagalan/progress. Jangan melakukan ekstraksi seluruh ZIP tanpa kontrol memori.
- Tambahkan progres/cancel tahap parsing dan ekspor; pastikan error web-ifc dan fallback STEP dibedakan di UI/log diagnostik.
- Hindari menghitung ulang bounds global dan raycast seluruh scene pada setiap perubahan kecil; gunakan bounds hierarkis/indeks spasial yang dapat dipakai ulang.
- Tetapkan batas ukuran HTML monolit dan arahkan model yang melampaui batas ke paket folder.

### Tahap 2 — Proof of concept engine (berdasarkan data yang sama)

- Buat converter/eksperimen tiled dengan kandidat A dan B; hitung konversi sekali, buka cache lagi, muat/unload tile, seleksi GlobalId, filter level/disiplin, dan tampilkan properti.
- Bandingkan time-to-first-view, peak memory, FPS, akurasi geometri/warna, kesetiaan properti, ukuran cache/output, waktu ekspor, serta kualitas pada browser dan desktop offline.
- Pastikan elemen tetap terhubung ke drawing yang benar. Verifikasi kasus duplicate/missing GlobalId, geometri tanpa properti lengkap, storey/placement bersarang, dan model IFC yang memiliki variasi skema nyata.
- Putuskan engine dan format setelah benchmark, review lisensi, dukungan target OS, dan uji aksesibilitas pemrosesan offline.

### Tahap 3 — Implementasi v2

- Ekstrak `ModelImportService`, `ModelCache`, dan `ViewerAdapter` dari komponen UI besar; buat kontrak versi cache berdasarkan hash file, versi converter, serta versi skema.
- Implementasikan konverter latar belakang yang menghasilkan indeks entitas, metadata tile, bounds/LOD, dan chunk geometri. Pada Tauri, proses path sumber di backend lokal; UI menerima status/progress dan hasil indeks, bukan payload IFC Base64.
- Implementasikan tile scheduler: prioritaskan tile di viewport/level aktif, deduplikasi permintaan, batasi memori, cancel request tak terpakai, dan dispose tile saat unload.
- Migrasikan fungsi viewer satu per satu—pilih elemen, sembunyikan level/disiplin, zoom ke elemen, buka daftar drawing—dengan adapter dan identitas entitas yang stabil.
- Implementasikan paket folder/ZIP offline untuk model besar dan pertahankan ekspor monolit sebagai jalur kecil/legacy.

### Tahap 4 — Validasi, migrasi, dan rilis

- Tambahkan benchmark otomatis yang mencatat regression pada ukuran, time-to-first-view, peak memory, dan FPS; tambahkan fixture IFC uji kecil untuk validasi fungsional/metadata.
- Uji Windows dan Linux Tauri, browser modern, file offline, proyek dengan banyak PDF, serta pemulihan setelah cancel/kegagalan parser/kekurangan memori.
- Pertahankan pembaca paket v1; sediakan migrasi terpisah untuk manifest dan mapping. Jangan memaksa konversi ulang semua proyek sampai pengguna membuka atau memilih migrate.
- Uji integritas hash file/chunk dan kompatibilitas cache antarrilis. Cache lama harus dapat dihapus dan dibangun ulang dari IFC sumber.

## Kriteria penerimaan v2

- IFC >100 MB dapat diimpor tanpa mengirim payload IFC Base64 melalui IPC Tauri.
- Progress, cancel, dan kegagalan parser ditampilkan secara eksplisit; UI tetap menerima input selama pemrosesan.
- Model dapat mulai ditinjau sebelum semua tile/LOD selesai diproses atau dimuat, sesuai kemampuan engine terpilih.
- Jumlah tile dan konsumsi cache aktif tidak meningkat tanpa batas saat kamera bergerak; tile di luar budget dapat dilepas.
- Pilih elemen melalui 3D tetap menampilkan properti dan drawing yang terkait, dan filter level/disiplin tetap konsisten dengan manifest.
- PDF tetap dapat dibuka dan dianotasi offline; paket besar tidak perlu meng-embed semua PDF/mesh ke satu HTML.
- Benchmark pada mesin rujukan melaporkan waktu first-view, peak memory, FPS, waktu ekspor, dan ukuran output terhadap baseline v1.

## Risiko dan keputusan yang belum ditetapkan

- Ukuran IFC tidak cukup untuk mengestimasi berat geometri; jumlah tessellation, placement, dan pengulangan geometri dapat jauh lebih menentukan. Hindari batas produk berdasarkan MB saja sebelum menguji dataset nyata.
- Converter native menambah pekerjaan distribusi, dukungan lintas OS, serta risiko lisensi/dependency. Tinjau ketentuan lisensi setiap SDK/converter sebelum memilih.
- Chunking/LOD dapat mengubah presisi, penampilan transparansi, dan perilaku seleksi. Validasi geometri dan semantik BIM pada model dengan detail tinggi.
- Mempertahankan satu-file HTML untuk model besar dan sekaligus memperoleh streaming/lazy-load memiliki batasan teknis. Produk perlu menetapkan paket terpisah sebagai workflow resmi untuk proyek besar.
- Saat ini belum ada benchmark/test suite first-party yang dapat mengukur regresi performa. Tahap 0 wajib sebelum menjanjikan angka throughput atau kapasitas maksimum.

## Kesimpulan

Prioritas v2 bukan sekadar mengganti Three.js atau menambah worker. Akar masalahnya adalah representasi geometri penuh yang dirakit serentak, duplikasi byte pada jalur desktop, dan format deliverable monolit. Upgrade yang paling tahan lama adalah **pipeline konversi/cache + geometri tiled/LOD + viewer yang memuat berdasarkan kebutuhan**, dengan native processing untuk Tauri dan paket offline bertile untuk model besar. Pilih xeokit/XKT atau pertahankan Three.js setelah proof of concept pada model nyata, bukan dari ukuran file atau asumsi benchmark sintetis saja.
