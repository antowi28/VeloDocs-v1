import React, { useEffect } from 'react';
import { Info, X } from 'lucide-react';

interface AboutModalProps {
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ onClose }) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-velodocs-title"
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-slate-100 border border-slate-200 text-slate-900 shrink-0 mt-0.5">
              <Info className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="about-velodocs-title"
                className="font-display text-lg font-bold text-slate-900 leading-tight"
              >
                Tentang VeloDocs
              </h2>
              <p className="text-xs font-mono font-semibold text-blue-700 mt-0.5">
                Versi 0.1.1
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            title="Tutup"
            aria-label="Tutup jendela About"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-5 text-sm text-slate-700 leading-relaxed">
          <div className="space-y-3">
            <p>
              VeloDocs adalah aplikasi generator paket deliverable OpenBIM yang dirancang untuk menjembatani koordinasi antara model 3D bangunan dan gambar teknis 2D. Aplikasi ini mengemas model 3D interaktif yang telah dioptimasi (berbasis IFC ke GLB) beserta tautan langsung ke daftar isi, penampil (viewer), dan fitur anotasi gambar kerja PDF ke dalam satu ekosistem ringkas yang siap pakai tanpa memerlukan perangkat lunak BIM khusus.
            </p>
            <p>
              Dirancang untuk mempermudah proses peninjauan (review) desain di lapangan maupun kantor bagi owner, kontraktor, dan tim proyek dengan hambatan teknis seminimal mungkin.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Informasi Pengembang &amp; Lisensi
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Versi Aplikasi</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">0.1.0</div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Dikembangkan oleh</div>
                <div className="font-semibold text-slate-900 mt-0.5">Riyanto Wibowo</div>
              </div>
              <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                <div className="text-slate-500">Lisensi</div>
                <div className="font-semibold text-slate-900 mt-0.5">MIT License</div>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <pre className="p-4 rounded-xl bg-slate-900 text-slate-200 font-mono text-[11px] leading-relaxed whitespace-pre-wrap overflow-x-auto border border-slate-800">{`MIT License
Copyright (c) 2026 Riyanto Wibowo

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`}</pre>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white transition-colors"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
