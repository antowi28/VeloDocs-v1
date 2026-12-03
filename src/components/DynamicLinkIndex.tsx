import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Filter,
  Search,
  X,
} from 'lucide-react';
import {
  DisciplineCode,
  IntegrityReport,
  ManifestDocument,
  ModelElementInfo,
} from '../types/velodocs';
import { DISCIPLINE_LABELS } from '../utils/iso19650';

interface DynamicLinkIndexProps {
  documents: ManifestDocument[];
  elements: ModelElementInfo[];
  selectedElementId: string | null;
  onClearElementFilter: () => void;
  onOpenDocument: (doc: ManifestDocument) => void;
  integrityReport: IntegrityReport;
  activeDocId: string | null;
}

export const DynamicLinkIndex: React.FC<DynamicLinkIndexProps> = React.memo(({
  documents,
  elements,
  selectedElementId,
  onClearElementFilter,
  onOpenDocument,
  integrityReport,
  activeDocId,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [disciplineFilter, setDisciplineFilter] = useState<'ALL' | DisciplineCode>('ALL');

  const elementById = useMemo(() => {
    const map = new Map<string, ModelElementInfo>();
    elements.forEach((el) => map.set(el.id, el));
    return map;
  }, [elements]);

  const docIdsByElementId = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const doc of documents) {
      for (const eid of doc.linkedElementIds) {
        let docSet = map.get(eid);
        if (!docSet) {
          docSet = new Set<string>();
          map.set(eid, docSet);
        }
        docSet.add(doc.id);
      }
    }
    return map;
  }, [documents]);

  const selectedElement = useMemo(
    () => (selectedElementId ? elementById.get(selectedElementId) || null : null),
    [elementById, selectedElementId]
  );

  const missingSet = useMemo(
    () => new Set(integrityReport.missingFiles.map((m) => m.id)),
    [integrityReport]
  );

  const filteredDocs = useMemo(() => {
    const matchingDocIds = selectedElementId ? docIdsByElementId.get(selectedElementId) : null;
    if (selectedElementId && !matchingDocIds) {
      return [];
    }
    const q = searchQuery.trim().toLowerCase();

    return documents.filter((doc) => {
      if (matchingDocIds && !matchingDocIds.has(doc.id)) {
        return false;
      }
      if (disciplineFilter !== 'ALL' && doc.discipline !== disciplineFilter) {
        return false;
      }
      if (q) {
        const linkedText = doc.linkedElementIds
          .slice(0, 20)
          .map((eid) => {
            const el = elementById.get(eid);
            return el ? `${el.ifcClass} ${el.name} ${el.tag || ''} ${el.storeyName || ''}` : eid;
          })
          .join(' ');
        const hay =
          `${doc.fileName} ${doc.title} ${doc.drawingNumber} ${doc.level} ${doc.zone || ''} ${doc.drawingType || ''} ${doc.discipline} ${doc.sectionFilter?.summaryLabel || ''} ${linkedText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [documents, selectedElementId, docIdsByElementId, disciplineFilter, searchQuery, elementById]);

  return (
    <div className="flex flex-col h-full bg-white border-l border-slate-200">
      <div className="px-4 py-3.5 border-b border-slate-200 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Dynamic Link Index
            </h2>
            <p className="text-xs text-slate-500 tabular-nums">
              Relasi 3D BIM ke dokumen PDF ({filteredDocs.length} dari {documents.length})
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
              integrityReport.status === 'VALID' ? 'text-emerald-700' : 'text-red-600'
            }`}
          >
            {integrityReport.status === 'VALID' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {integrityReport.status === 'VALID' ? 'Paket Lengkap' : 'Paket Tidak Lengkap'}
            </span>
          </span>
        </div>

        {selectedElement && (
          <div className="px-3 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="font-mono font-semibold text-blue-700 truncate">
                  {selectedElement.ifcClass}
                  {selectedElement.expressId !== undefined ? ` #${selectedElement.expressId}` : ''}
                </div>
                <div className="text-sm font-medium text-slate-900 truncate">
                  {selectedElement.name}
                </div>
              </div>
              <button
                type="button"
                onClick={onClearElementFilter}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-black hover:bg-neutral-800 text-white font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1.5 border-t border-blue-200/70 text-[11px]">
              <div className="truncate">
                <span className="text-slate-500">Storey: </span>
                <span className="font-mono font-medium text-slate-800">
                  {selectedElement.storeyName || selectedElement.level}
                </span>
              </div>
              {selectedElement.tag && (
                <div className="truncate">
                  <span className="text-slate-500">Tag: </span>
                  <span className="font-mono font-medium text-slate-800">
                    {selectedElement.tag}
                  </span>
                </div>
              )}
              {selectedElement.objectType && (
                <div className="col-span-2 truncate">
                  <span className="text-slate-500">ObjectType: </span>
                  <span className="font-mono text-slate-800">{selectedElement.objectType}</span>
                </div>
              )}
              {selectedElement.predefinedType && (
                <div className="truncate">
                  <span className="text-slate-500">PredefinedType: </span>
                  <span className="font-mono text-slate-800">{selectedElement.predefinedType}</span>
                </div>
              )}
              {selectedElement.material && (
                <div className="col-span-2 truncate">
                  <span className="text-slate-500">Material: </span>
                  <span className="font-mono text-slate-800">{selectedElement.material}</span>
                </div>
              )}
              {selectedElement.globalId && (
                <div className="col-span-2 truncate">
                  <span className="text-slate-500">GlobalId: </span>
                  <span className="font-mono text-slate-700">{selectedElement.globalId}</span>
                </div>
              )}
              {selectedElement.ifcParameters &&
                Object.entries(selectedElement.ifcParameters)
                  .slice(0, 6)
                  .map(([k, v]) => (
                    <div key={k} className="truncate">
                      <span className="text-slate-500">{k}: </span>
                      <span className="font-mono text-slate-800">
                        {typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v)}
                      </span>
                    </div>
                  ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nomor gambar, level, atau nama file..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            <Filter className="w-3.5 h-3.5 text-slate-400 mr-1 shrink-0" />
            {(['ALL', 'AR', 'ST', 'ME', 'EL'] as const).map((disc) => (
              <button
                key={disc}
                type="button"
                onClick={() => setDisciplineFilter(disc)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  disciplineFilter === disc
                    ? 'bg-black text-white font-semibold ring-1 ring-black'
                    : 'bg-neutral-800 text-white/75 hover:bg-black hover:text-white'
                }`}
              >
                {disc === 'ALL' ? 'Semua' : disc}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {filteredDocs.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">
              Tidak ada dokumen PDF yang cocok
            </p>
            <p className="text-xs text-slate-500">
              Ubah kata kunci pencarian atau reset filter elemen 3D.
            </p>
            {selectedElementId && (
              <button
                type="button"
                onClick={onClearElementFilter}
                className="mt-2 px-3 py-1.5 rounded-md bg-black hover:bg-neutral-800 text-white text-xs font-medium transition-colors"
              >
                Tampilkan Semua Dokumen
              </button>
            )}
          </div>
        ) : (
          filteredDocs.map((doc) => {
            const isMissing = missingSet.has(doc.id);
            const isActive = activeDocId === doc.id;
            return (
              <div
                key={doc.id}
                className={`p-3.5 transition-colors ${
                  isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono">
                      <span className="font-semibold text-slate-800">{doc.drawingNumber}</span>
                      <span aria-hidden="true">·</span>
                      <span>{DISCIPLINE_LABELS[doc.discipline]}</span>
                      {doc.zone && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{doc.zone}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{doc.level}</span>
                      {doc.drawingType && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{doc.drawingType}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>Rev {doc.revision}</span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                      {doc.title}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-mono truncate max-w-[230px]">{doc.fileName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.matchSource}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.linkedElementIds.length} Elemen 3D</span>
                    </div>

                    {doc.sectionFilter?.summaryLabel && (
                      <div className="text-[11px] font-mono text-blue-700 bg-blue-50 border border-blue-200 rounded px-2 py-0.5 inline-block max-w-full truncate">
                        Section: {doc.sectionFilter.summaryLabel}
                      </div>
                    )}

                    {isMissing ? (
                      <p className="text-xs font-medium text-red-600">
                        File PDF hilang dari folder lokal
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400 font-mono truncate">
                        IFC:{' '}
                        {doc.linkedElementIds.length === 0
                          ? '-'
                          : doc.linkedElementIds
                              .slice(0, 3)
                              .map((eid) => {
                                const el = elementById.get(eid);
                                return el ? `${el.ifcClass}(${el.name})` : eid;
                              })
                              .join(', ') +
                            (doc.linkedElementIds.length > 3
                              ? ` +${doc.linkedElementIds.length - 3} lainnya`
                              : '')}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isMissing}
                    onClick={() => onOpenDocument(doc)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      isMissing
                        ? 'bg-neutral-800/50 text-white/50 cursor-not-allowed'
                        : 'bg-black hover:bg-neutral-800 text-white'
                    }`}
                  >
                    <span>Buka PDF</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});
