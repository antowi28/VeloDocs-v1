import React, { useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { ManifestDocument, ModelElementInfo } from '../types/velodocs';

interface ManualElementMapperModalProps {
  doc: ManifestDocument;
  elements: ModelElementInfo[];
  onSetLinkedElements: (
    docId: string,
    elementIds: string[],
    source?: ManifestDocument['matchSource']
  ) => void;
  onReAutoMapDoc: (docId: string) => void;
  onClose: () => void;
}

export const ManualElementMapperModal: React.FC<ManualElementMapperModalProps> = ({
  doc,
  elements,
  onSetLinkedElements,
  onReAutoMapDoc,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('ALL');
  const [levelFilter, setLevelFilter] = useState('ALL');
  const [linkFilter, setLinkFilter] = useState<'ALL' | 'LINKED' | 'UNLINKED'>('ALL');

  const linkedSet = useMemo(() => new Set(doc.linkedElementIds), [doc.linkedElementIds]);

  const availableClasses = useMemo(() => {
    const set = new Set<string>();
    elements.forEach((e) => set.add(e.ifcClass));
    return Array.from(set).sort();
  }, [elements]);

  const availableLevels = useMemo(() => {
    const elevByLevel = new Map<string, number | undefined>();
    elements.forEach((e) => {
      const lvl = e.storeyName || e.level;
      if (lvl && !elevByLevel.has(lvl)) {
        elevByLevel.set(lvl, e.storeyElevation);
      }
    });
    return Array.from(elevByLevel.entries())
      .sort((a, b) => {
        if (a[1] !== undefined && b[1] !== undefined && a[1] !== b[1]) return a[1] - b[1];
        if (a[1] !== undefined && b[1] === undefined) return -1;
        if (a[1] === undefined && b[1] !== undefined) return 1;
        return a[0].localeCompare(b[0]);
      })
      .map(([name]) => name);
  }, [elements]);

  const filteredElements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return elements.filter((el) => {
      if (classFilter !== 'ALL' && el.ifcClass !== classFilter) return false;
      if (levelFilter !== 'ALL' && (el.storeyName || el.level) !== levelFilter) return false;
      if (linkFilter === 'LINKED' && !linkedSet.has(el.id)) return false;
      if (linkFilter === 'UNLINKED' && linkedSet.has(el.id)) return false;
      if (q) {
        const hay = [
          el.ifcClass,
          el.name,
          el.tag,
          el.objectType,
          el.storeyName,
          el.level,
          el.zone,
          el.material,
          el.globalId,
          el.expressId ? `#${el.expressId}` : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [elements, classFilter, levelFilter, linkFilter, search, linkedSet]);

  const toggleOne = (id: string) => {
    const next = new Set(linkedSet);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSetLinkedElements(doc.id, Array.from(next), 'Manual');
  };

  const selectAllFiltered = () => {
    const next = new Set(linkedSet);
    filteredElements.forEach((el) => next.add(el.id));
    onSetLinkedElements(doc.id, Array.from(next), 'Manual');
  };

  const clearAllFiltered = () => {
    const drop = new Set(filteredElements.map((el) => el.id));
    const next = doc.linkedElementIds.filter((id) => !drop.has(id));
    onSetLinkedElements(doc.id, next, 'Manual');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-4xl max-h-[88vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-blue-700 font-semibold">
              <span>MAPPING MANUAL ELEMEN IFC</span>
              <span>·</span>
              <span>{doc.drawingNumber}</span>
              {doc.zone && (
                <>
                  <span>·</span>
                  <span>Zona {doc.zone}</span>
                </>
              )}
              {doc.drawingType && (
                <>
                  <span>·</span>
                  <span>Jenis {doc.drawingType}</span>
                </>
              )}
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 truncate">
              {doc.fileName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-black hover:bg-neutral-800 text-white shrink-0 transition-colors"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filters */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <div className="sm:col-span-5 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari IfcClass, Nama, Tag, Material, GlobalId..."
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-md"
            />
          </div>
          <div className="sm:col-span-3">
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            >
              <option value="ALL">Semua Kelas IFC ({elements.length})</option>
              {availableClasses.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono"
            >
              <option value="ALL">Semua Level</option>
              {availableLevels.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <select
              value={linkFilter}
              onChange={(e) => setLinkFilter(e.target.value as 'ALL' | 'LINKED' | 'UNLINKED')}
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
            >
              <option value="ALL">Semua ({elements.length})</option>
              <option value="LINKED">Tertaut ({doc.linkedElementIds.length})</option>
              <option value="UNLINKED">Belum Tertaut</option>
            </select>
          </div>
        </div>

        {/* Bulk Controls */}
        <div className="px-5 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-600 font-mono tabular-nums">
            Menampilkan {filteredElements.length} elemen ·{' '}
            <strong className="text-blue-700">{doc.linkedElementIds.length} tertaut</strong>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={selectAllFiltered}
              className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 font-medium text-white transition-colors"
            >
              Pilih Tersaring ({filteredElements.length})
            </button>
            <button
              type="button"
              onClick={clearAllFiltered}
              className="px-2.5 py-1 rounded bg-black hover:bg-neutral-800 font-medium text-white transition-colors"
            >
              Lepas Tersaring
            </button>
            <button
              type="button"
              onClick={() => onReAutoMapDoc(doc.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-black hover:bg-neutral-800 font-medium text-white transition-colors"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Reset ke Auto-Map</span>
            </button>
          </div>
        </div>

        {/* Element List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filteredElements.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Tidak ada elemen IFC yang sesuai filter.
            </div>
          ) : (
            filteredElements.slice(0, 400).map((el) => {
              const checked = linkedSet.has(el.id);
              return (
                <label
                  key={el.id}
                  className={`px-5 py-2.5 flex items-center justify-between gap-4 cursor-pointer text-xs ${
                    checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleOne(el.id)}
                      className="accent-blue-600 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-blue-700">
                          {el.ifcClass}
                        </span>
                        {el.expressId !== undefined && (
                          <span className="font-mono text-slate-400">#{el.expressId}</span>
                        )}
                        <span className="font-medium text-slate-900 truncate">{el.name}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono truncate">
                        {el.objectType ? `${el.objectType} · ` : ''}
                        {el.tag ? `Tag ${el.tag} · ` : ''}
                        {el.material || el.globalId || el.id}
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] text-slate-500 shrink-0">
                    <div>{el.storeyName || el.level}</div>
                    <div>Zona: {el.zone}</div>
                  </div>
                </label>
              );
            })
          )}
          {filteredElements.length > 400 && (
            <div className="px-5 py-2 text-center text-[11px] text-slate-500 bg-slate-50">
              Menampilkan 400 dari {filteredElements.length} elemen. Gunakan pencarian atau filter kelas IFC untuk mempersempit hasil.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-black hover:bg-neutral-800 text-white text-xs font-semibold transition-colors"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
};
