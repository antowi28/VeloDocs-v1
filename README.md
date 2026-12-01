# 🚀 VeloDocs Suite

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![OpenBIM](https://img.shields.io/badge/Standard-OpenBIM%20%7C%20IFC-00A86B.svg)
![Offline First](https://img.shields.io/badge/Architecture-Monolithic%20HTML%20%7C%20Offline--First-orange.svg)

**VeloDocs Suite** adalah platform *Engineering Information Delivery System* berbasis **OpenBIM (IFC)** yang dirancang untuk menjembatani kesenjangan komunikasi antara model visual 3D dengan dokumen gambar teknis/konstruksi resmi (*PDF Drawing*) secara **offline-first**, cepat, dan aman.

Dengan arsitektur **Single Generator Application**, VeloDocs Suite mengemas model 3D interaktif dan seluruh paket dokumen gambar kerja PDF ke dalam **satu file aplikasi HTML monolitis** yang mandiri (*self-contained*). Penerima paket (Owner maupun Kontraktor) tidak perlu lagi menginstal aplikasi CAD/BIM, tidak perlu mengunggah ulang model 3D, dan tidak perlu repot membuka file PDF secara terpisah—cukup klik dua kali file HTML tersebut di peramban (*browser*) manapun.

---

## 🎯 Latar Belakang Masalah (Why VeloDocs?)

Proyek ini lahir untuk menyelesaikan dua hambatan utama di lapangan konstruksi dan manajemen proyek:

1. **Hambatan Kontraktor / Aplikator:** Banyak tim lapangan hanya berpatokan pada model visual 3D (seperti SketchUp atau model LOD 300) dan enggan menelusuri detail teknis pada dokumen PDF. Hal ini sering memicu pertanyaan berulang, kesalahan fabrikasi, dan *rework*.
2. **Hambatan Perwakilan Owner:** Kesulitan atau keengganan menavigasi ribuan lembar gambar kerja 2D teknis sering membuat *owner* meminta rapat berulang kali hanya untuk meminta tim konsultan membacakan/menjelaskan isi gambar, yang menyita waktu produktif *engineering*.

---

## 💡 Filosofi Produk

* **Model 3D = Visual Navigator:** Berperan murni sebagai peta navigasi visual 3D yang ringan dan intuitif (**1-klik menuju dokumen** teknis terkait).
* **Dokumen PDF = Construction Document:** Tetap menjadi dokumen teknis resmi/kontraktual (LOD 350–400) yang terintegrasi langsung dengan daftar isi cerdas, *built-in PDF viewer*, dan alat anotasi di dalam satu paket.
* **Zero-Friction Delivery:** Satu file tunggal (*Monolithic HTML*) untuk distribusi proyek—bebas ketergantungan server, aman dari kebocoran data cloud, dan dapat dibuka selamanya secara lokal.

---

## ✨ Fitur Utama

### 🛠️ Untuk Konsultan / BIM Coordinator (Generator App)
* **Unified Package Generator:** Menggabungkan model 3D (IFC / GLB terkompresi) dan bundel gambar kerja PDF menjadi satu berkas `.html` tunggal siap kirim.
* **Interactive 3D-to-2D Linking:** Menautkan elemen/zona pada model 3D langsung ke nomor lembar gambar teknis PDF spesifik.
* **Structured Drawing Index:** Menyusun daftar isi gambar kerja (*Drawing Register*) terstruktur berdasarkan disiplin ilmu (Arsitektur, Struktur, MEP, Sipil) agar mudah dicari.

### 👷 Untuk Owner & Kontraktor (Monolithic HTML Viewer)
* **All-in-One Self-Contained File:** Cukup buka satu file HTML di browser (Chrome, Edge, Firefox, Safari) tanpa perlu *load* file model 3D atau PDF eksternal secara terpisah.
* **3D Visual Navigation:** Eksplorasi bangunan secara interaktif (orbit, pan, zoom, isolasi elemen) dan klik komponen untuk langsung membuka lembar gambar kerjanya.
* **Built-in PDF Viewer & Smart TOC:** Membaca gambar teknis resolusi tinggi lengkap dengan navigasi Daftar Isi PDF yang terintegrasi di layar yang sama.
* **Interactive PDF Annotation:** Memberikan catatan, *markup*, atau penandaan langsung pada dokumen PDF saat melakukan tinjauan lapangan maupun rapat koordinasi (*design review*).
* **100% Offline-First:** Berjalan mulus di area proyek dengan koneksi internet terbatas atau tanpa internet sama sekali.

---

## 🔄 Alur Kerja (Workflow)

```text
[Model BIM (IFC / GLB)]  +  [Bundel Gambar Kerja (PDF)]
                        │
                        ▼
         ┌─────────────────────────────┐
         │   VeloDocs Suite Generator  │
         │ (Linking 3D ↔ PDF + Index)  │
         └──────────────┬──────────────┘
                        │  Export
                        ▼
        📦 Paket_Proyek_VeloDocs.html
        (Single Monolithic HTML File)
                        │
        ┌───────────────┴───────────────┐
        ▼                               ▼
 [Perwakilan Owner]            [Tim Kontraktor]
  • Klik 3D → Lihat PDF         • Navigasi Daftar Isi
  • Review & Anotasi            • Cek Detail LOD 350-400
