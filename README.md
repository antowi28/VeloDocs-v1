# 🚀 VeloDocs Suite

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![OpenBIM](https://img.shields.io/badge/Standard-OpenBIM%20%7C%20IFC-00A86B.svg)
![Offline First](https://img.shields.io/badge/Architecture-Monolithic%203D%20HTML%20%7C%20Offline--First-orange.svg)

**VeloDocs Suite** adalah platform *Engineering Information Delivery System* berbasis **OpenBIM (IFC)** yang dirancang untuk menjembatani kesenjangan komunikasi antara model visual 3D dengan dokumen gambar teknis/konstruksi resmi (*PDF Drawing*) secara **offline-first**, cepat, dan aman.

Dengan arsitektur **Single Generator Application**, VeloDocs Suite mengonversi model IFC menjadi **GLB terkompresi** yang disematkan langsung (*embedded*) ke dalam **satu file aplikasi HTML monolitis** lengkap dengan *3D viewer*, daftar isi gambar, dan *PDF viewer*/anotasi terintegrasi—sementara **file PDF gambar teknis tetap tersedia utuh** sebagai berkas pendamping resmi dalam paket pengiriman. Penerima paket (Owner maupun Kontraktor) tidak perlu lagi menginstal aplikasi CAD/BIM atau memuat ulang file 3D secara terpisah; cukup buka file HTML tersebut di peramban (*browser*) manapun untuk menavigasi model 3D yang langsung terhubung ke lembar PDF terkait.

---

## 🎯 Latar Belakang Masalah (Why VeloDocs?)

Proyek ini lahir untuk menyelesaikan dua hambatan utama di lapangan konstruksi dan manajemen proyek:

1. **Hambatan Kontraktor / Aplikator:** Banyak tim lapangan hanya berpatokan pada model visual 3D (seperti SketchUp atau model LOD 300) dan enggan menelusuri detail teknis pada dokumen PDF. Hal ini sering memicu pertanyaan berulang, kesalahan fabrikasi, dan *rework*.
2. **Hambatan Perwakilan Owner:** Kesulitan atau keengganan menavigasi ribuan lembar gambar kerja 2D teknis sering membuat *owner* meminta rapat berulang kali hanya untuk meminta tim konsultan membacakan/menjelaskan isi gambar, yang menyita waktu produktif *engineering*.

---

## 💡 Filosofi Produk

* **Model 3D = Visual Navigator:** Berperan murni sebagai peta navigasi visual 3D yang ringan dan intuitif (**1-klik menuju dokumen** teknis terkait).
* **Dokumen PDF = Construction Document:** Tetap dipertahankan sebagai berkas PDF resmi/kontraktual (LOD 350–400) yang fleksibel untuk dibuka langsung, dicetak, maupun diakses melalui *built-in PDF viewer* dan alat anotasi di dalam aplikasi.
* **Lightweight & Zero-Friction Delivery:** Model 3D dikompresi ke format GLB dan ditanam langsung di dalam satu file HTML monolitis—bebas ketergantungan server, aman dari kebocoran data cloud, dan dapat dibuka secara lokal kapan saja.

---

## ✨ Fitur Utama

### 🛠️ Untuk Konsultan / BIM Coordinator (Generator App)
* **IFC-to-GLB Embedded Generator:** Mengonversi model OpenBIM (`.ifc`) menjadi model 3D **GLB terkompresi** dan menyematkannya langsung ke dalam satu file `.html` monolitis siap kirim, sementara berkas PDF gambar kerja tetap tersusun rapi sebagai file terpisah di dalam folder paket.
* **Interactive 3D-to-2D Linking:** Menautkan elemen atau zona pada model 3D langsung ke file dan nomor lembar gambar teknis PDF spesifik.
* **Structured Drawing Index:** Menyusun daftar isi gambar kerja (*Drawing Register*) terstruktur berdasarkan disiplin ilmu (Arsitektur, Struktur, MEP, Sipil) agar mudah ditelusuri.

### 👷 Untuk Owner & Kontraktor (Monolithic HTML Viewer)
* **No Separate 3D File Loading:** Model 3D sudah tertanam di dalam file HTML—cukup buka di browser (Chrome, Edge, Firefox, Safari) tanpa perlu mengunggah atau memuat file `.ifc`/`.glb` secara manual.
* **3D Visual Navigation:** Eksplorasi bangunan secara interaktif (orbit, pan, zoom, isolasi elemen) dan klik komponen untuk langsung membuka dokumen PDF terkait.
* **Built-in PDF Viewer & Smart TOC:** Membaca berkas gambar teknis PDF lengkap dengan navigasi Daftar Isi di layar yang sama, sekaligus tetap memiliki akses langsung ke file PDF aslinya untuk kebutuhan cetak (*plotting*).
* **Interactive PDF Annotation:** Memberikan catatan, *markup*, atau penandaan pada dokumen PDF saat melakukan tinjauan lapangan maupun rapat koordinasi (*design review*).
* **100% Offline-First:** Berjalan mulus di area proyek dengan koneksi internet terbatas atau tanpa internet sama sekali.

---

Unduh di sini https://github.com/antowi28/VeloDocs-v1/releases/tag/v0.1.0-beta
https://github.com/antowi28/VeloDocs-v1/releases/download/v0.1.0-beta/VeloDocs.Suite_0.1.0_x64-setup.exe

## 🔄 Alur Kerja (Workflow)

```text
[Model BIM (.IFC)]  +  [File Gambar Kerja (.PDF)]
         │                         │
         ▼                         │ (Tetap sebagai file PDF terpisah)
┌─────────────────────────┐        │
│ VeloDocs Suite Generator│        │
│ • Convert IFC → GLB     │        │
│ • Embed GLB ke HTML     │        │
│ • Link 3D ↔ File PDF    │        │
└────────────┬────────────┘        │
             │ Export              │
             ▼                     ▼
      📦 Berkas zip Paket Pengiriman Proyek
      ├── VeloDocs_Viewer.html  (Berisi Embedded 3D GLB + Viewer + TOC)
      └── Drawings/             (Berkas Resmi Gambar Kerja .PDF)
                        │
        ┌───────────────┴───────────────┐
        ▼                               ▼
 [Perwakilan Owner]            [Tim Kontraktor]
  • Klik 3D → Lihat PDF         • Navigasi Daftar Isi
  • Review & Anotasi            • Cetak / Buka PDF Asli (LOD 350-400)
