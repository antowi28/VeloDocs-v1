import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Crosshair, Grid, Layers, Move3d, Plus, Scissors, X } from 'lucide-react';
import {
  DisciplineCode,
  IfcGridAxisInfo,
  ManifestDocument,
  ModelBoundingBox,
  ModelElementInfo,
  SectionMappingConfig,
  SectionMappingMode,
} from '../types/velodocs';
import { DISCIPLINE_LABELS } from '../utils/iso19650';
import {
  computeEffectiveModelBBox,
  filterElementsBySectionConfig,
  formatSectionSummaryLabel,
  getElementWorldAabb,
} from '../utils/sectionMapper';

interface SectionGridMapperModalProps {
  doc: ManifestDocument;
  elements: ModelElementInfo[];
  gridAxes: IfcGridAxisInfo[];
  modelBoundingBox?: ModelBoundingBox;
  onApplySectionMapping: (
    docId: string,
    elementIds: string[],
    config: SectionMappingConfig,
    applyMode: 'replace' | 'merge'
  ) => void;
  onClose: () => void;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const SectionGridMapperModal: React.FC<SectionGridMapperModalProps> = ({
  doc,
  elements,
  gridAxes,
  modelBoundingBox,
  onApplySectionMapping,
  onClose,
}) => {
  const effectiveModelBBox = useMemo(
    () => computeEffectiveModelBBox(elements, modelBoundingBox, gridAxes),
    [elements, modelBoundingBox, gridAxes]
  );

  const elementsWithBBoxCount = useMemo(
    () => elements.filter((e) => getElementWorldAabb(e) !== null).length,
    [elements]
  );

  const availableClasses = useMemo(() => {
    const s = new Set<string>();
    elements.forEach((e) => s.add(e.ifcClass));
    return Array.from(s).sort();
  }, [elements]);

  const initialConfig: SectionMappingConfig = useMemo(() => {
    if (doc.sectionFilter) {
      return {
        ...doc.sectionFilter,
        bboxMin: doc.sectionFilter.bboxMin || [...effectiveModelBBox.min],
        bboxMax: doc.sectionFilter.bboxMax || [...effectiveModelBBox.max],
      };
    }
    const firstAxis = gridAxes[0];
    const secondAxis = gridAxes.find(
      (a, idx) => idx > 0 && a.axisType === firstAxis?.axisType
    ) || gridAxes[1];

    return {
      mode: gridAxes.length > 0 ? 'grid_corridor' : 'bbox',
      axisId: firstAxis?.id || '',
      corridorHalfWidth: 2.0,
      rangeAxisStartId: firstAxis?.id || '',
      rangeAxisEndId: secondAxis?.id || firstAxis?.id || '',
      crossAxisStartId: '',
      crossAxisEndId: '',
      rangePadding: 0.5,
      bboxMin: [
        round2(effectiveModelBBox.min[0]),
        round2(effectiveModelBBox.min[1]),
        round2(effectiveModelBBox.min[2]),
      ],
      bboxMax: [
        round2(effectiveModelBBox.max[0]),
        round2(effectiveModelBBox.max[1]),
        round2(effectiveModelBBox.max[2]),
      ],
      containment: 'intersects',
      disciplineFilter: 'ALL',
      ifcClassFilter: '',
    };
  }, [doc.sectionFilter, effectiveModelBBox, gridAxes]);

  const [config, setConfig] = useState<SectionMappingConfig>(initialConfig);
  const [rangePickTarget, setRangePickTarget] = useState<'start' | 'end'>('start');
  const [visibleMatchedCount, setVisibleMatchedCount] = useState(300);
  const footprintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const matchedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const resolvedSummary = useMemo(
    () => formatSectionSummaryLabel(config, gridAxes),
    [config, gridAxes]
  );

  const filterResult = useMemo(
    () => filterElementsBySectionConfig(elements, config, gridAxes, effectiveModelBBox),
    [elements, config, gridAxes, effectiveModelBBox]
  );

  const matchedSet = useMemo(
    () => new Set(filterResult.matchedIds),
    [filterResult.matchedIds]
  );

  // Compute SVG viewport framing across model BBox and all gridAxes points
  const planView = useMemo(() => {
    let minX = effectiveModelBBox.min[0];
    let maxX = effectiveModelBBox.max[0];
    let minZ = effectiveModelBBox.min[2];
    let maxZ = effectiveModelBBox.max[2];

    for (const axis of gridAxes) {
      for (const [x, , z] of axis.points) {
        if (Number.isFinite(x) && Number.isFinite(z)) {
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
        }
      }
    }

    const spanX = Math.max(2, maxX - minX);
    const spanZ = Math.max(2, maxZ - minZ);
    const padX = spanX * 0.14;
    const padZ = spanZ * 0.14;
    const worldMinX = minX - padX;
    const worldMaxX = maxX + padX;
    const worldMinZ = minZ - padZ;
    const worldMaxZ = maxZ + padZ;

    const svgW = 460;
    const svgH = 300;
    const scale = Math.min(svgW / (worldMaxX - worldMinX), svgH / (worldMaxZ - worldMinZ));
    const drawnW = (worldMaxX - worldMinX) * scale;
    const drawnH = (worldMaxZ - worldMinZ) * scale;
    const offsetX = (svgW - drawnW) * 0.5;
    const offsetY = (svgH - drawnH) * 0.5;

    const toSvg = (x: number, z: number): [number, number] => [
      offsetX + (x - worldMinX) * scale,
      offsetY + (z - worldMinZ) * scale,
    ];

    return { svgW, svgH, scale, toSvg };
  }, [effectiveModelBBox, gridAxes]);

  const planFootprints = useMemo(
    () =>
      elements.flatMap((el) => {
        const aabb = getElementWorldAabb(el);
        if (!aabb) return [];
        const [x0, y0] = planView.toSvg(aabb.min[0], aabb.min[2]);
        const [x1, y1] = planView.toSvg(aabb.max[0], aabb.max[2]);
        return [{
          id: el.id,
          x: Math.min(x0, x1),
          y: Math.min(y0, y1),
          width: Math.max(2, Math.abs(x1 - x0)),
          height: Math.max(2, Math.abs(y1 - y0)),
        }];
      }),
    [elements, planView]
  );

  const matchedFootprints = useMemo(
    () => planFootprints.filter((footprint) => matchedSet.has(footprint.id)),
    [planFootprints, matchedSet]
  );

  useEffect(() => {
    const renderFootprints = (
      canvas: HTMLCanvasElement | null,
      footprints: typeof planFootprints,
      matched: boolean
    ) => {
      if (!canvas) return () => {};
      const context = canvas.getContext('2d');
      if (!context) return () => {};
      const redraw = () => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const pixelRatio = window.devicePixelRatio || 1;
        canvas.width = Math.round(rect.width * pixelRatio);
        canvas.height = Math.round(rect.height * pixelRatio);
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, canvas.width, canvas.height);

        const scale = Math.min(
          canvas.width / planView.svgW,
          canvas.height / planView.svgH
        );
        const offsetX = (canvas.width - planView.svgW * scale) / 2;
        const offsetY = (canvas.height - planView.svgH * scale) / 2;
        context.setTransform(scale, 0, 0, scale, offsetX, offsetY);
        context.lineWidth = matched ? 1.4 : 0.7;
        context.fillStyle = matched ? 'rgba(56, 189, 248, 0.28)' : 'rgba(148, 163, 184, 0.08)';
        context.strokeStyle = matched ? '#38bdf8' : '#475569';
        for (const footprint of footprints) {
          context.fillRect(footprint.x, footprint.y, footprint.width, footprint.height);
          context.strokeRect(footprint.x, footprint.y, footprint.width, footprint.height);
        }
      };
      const observer = new ResizeObserver(redraw);
      observer.observe(canvas);
      redraw();
      return () => observer.disconnect();
    };

    const cleanupBase = renderFootprints(footprintCanvasRef.current, planFootprints, false);
    const cleanupMatched = renderFootprints(matchedCanvasRef.current, matchedFootprints, true);
    return () => {
      cleanupBase();
      cleanupMatched();
    };
  }, [planFootprints, matchedFootprints, planView]);

  useEffect(() => {
    setVisibleMatchedCount(300);
  }, [config]);

  const visibleMatchedElements = filterResult.matchedElements.slice(0, visibleMatchedCount);

  const setMode = (mode: SectionMappingMode) => {
    setConfig((prev) => ({
      ...prev,
      mode,
      axisId: prev.axisId || gridAxes[0]?.id || '',
      rangeAxisStartId: prev.rangeAxisStartId || gridAxes[0]?.id || '',
      rangeAxisEndId: prev.rangeAxisEndId || gridAxes[1]?.id || gridAxes[0]?.id || '',
      bboxMin: prev.bboxMin || [...effectiveModelBBox.min],
      bboxMax: prev.bboxMax || [...effectiveModelBBox.max],
    }));
  };

  const updateBboxCoord = (bound: 'bboxMin' | 'bboxMax', axisIdx: 0 | 1 | 2, rawVal: string) => {
    const parsed = parseFloat(rawVal);
    if (!Number.isFinite(parsed)) return;
    setConfig((prev) => {
      const baseMin: [number, number, number] = [
        ...(prev.bboxMin || effectiveModelBBox.min),
      ] as [number, number, number];
      const baseMax: [number, number, number] = [
        ...(prev.bboxMax || effectiveModelBBox.max),
      ] as [number, number, number];
      if (bound === 'bboxMin') baseMin[axisIdx] = parsed;
      else baseMax[axisIdx] = parsed;
      return { ...prev, bboxMin: baseMin, bboxMax: baseMax };
    });
  };

  const handleCopyBoundsToBBox = () => {
    const b = filterResult.effectiveBBox;
    setConfig((prev) => ({
      ...prev,
      mode: 'bbox',
      bboxMin: [round2(b.min[0]), round2(b.min[1]), round2(b.min[2])],
      bboxMax: [round2(b.max[0]), round2(b.max[1]), round2(b.max[2])],
    }));
  };

  const handleResetModelBBox = () => {
    setConfig((prev) => ({
      ...prev,
      bboxMin: [
        round2(effectiveModelBBox.min[0]),
        round2(effectiveModelBBox.min[1]),
        round2(effectiveModelBBox.min[2]),
      ],
      bboxMax: [
        round2(effectiveModelBBox.max[0]),
        round2(effectiveModelBBox.max[1]),
        round2(effectiveModelBBox.max[2]),
      ],
    }));
  };

  const handleAxisPlanClick = (axisId: string) => {
    if (config.mode === 'grid_corridor') {
      setConfig((prev) => ({ ...prev, axisId }));
      return;
    }
    if (config.mode === 'grid_range') {
      if (rangePickTarget === 'start') {
        setConfig((prev) => ({ ...prev, rangeAxisStartId: axisId }));
        setRangePickTarget('end');
      } else {
        setConfig((prev) => ({ ...prev, rangeAxisEndId: axisId }));
        setRangePickTarget('start');
      }
    }
  };

  const handleSubmit = (applyMode: 'replace' | 'merge') => {
    const finalConfig: SectionMappingConfig = {
      ...config,
      summaryLabel: resolvedSummary,
    };
    onApplySectionMapping(doc.id, filterResult.matchedIds, finalConfig, applyMode);
    onClose();
  };

  const activeCorridorAxis = gridAxes.find(
    (a) => a.id === config.axisId || a.axisTag === config.axisId
  );

  const bboxMin = config.bboxMin || effectiveModelBBox.min;
  const bboxMax = config.bboxMax || effectiveModelBBox.max;

  const ySpanMin = effectiveModelBBox.min[1];
  const ySpanMax = Math.max(ySpanMin + 0.5, effectiveModelBBox.max[1]);
  const activeYMin =
    config.mode === 'bbox'
      ? Math.min(bboxMin[1], bboxMax[1])
      : config.yMin !== undefined && Number.isFinite(config.yMin)
        ? config.yMin
        : ySpanMin;
  const activeYMax =
    config.mode === 'bbox'
      ? Math.max(bboxMin[1], bboxMax[1])
      : config.yMax !== undefined && Number.isFinite(config.yMax)
        ? config.yMax
        : ySpanMax;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <div className="w-full max-w-6xl max-h-[92vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-blue-700 font-semibold">
              <Scissors className="w-3.5 h-3.5" />
              <span>PEMETAAN SECTION (IfcGridAxis &amp; BOUNDING BOX)</span>
              <span>·</span>
              <span>{doc.drawingNumber}</span>
              <span>·</span>
              <span>{doc.level}</span>
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900 truncate">
              {doc.fileName}
            </h3>
            <p className="text-xs text-slate-500">
              Pilih batas potongan gambar section berdasarkan koridor sumbu <code className="font-mono">IfcGridAxis</code>, rentang antar dua grid, atau kotak pemotong 3D (Bounding Box).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: 2-Column Layout */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Column: Visual 2D Plan + Spatial Controls */}
          <div className="lg:col-span-7 p-5 space-y-4">
            {/* Mode Tabs */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setMode('grid_corridor')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  config.mode === 'grid_corridor'
                    ? 'bg-black text-white border-black'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Koridor Sumbu Grid</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('grid_range')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  config.mode === 'grid_range'
                    ? 'bg-black text-white border-black'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Rentang Antar Grid</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('bbox')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  config.mode === 'bbox'
                    ? 'bg-black text-white border-black'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>Bounding Box 3D</span>
              </button>
            </div>

            {elementsWithBBoxCount === 0 && (
              <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                Elemen pada model belum memiliki koordinat Bounding Box. Unggah ulang file .IFC untuk mengekstrak bounding box elemen secara otomatis.
              </div>
            )}

            {/* 2D Plan SVG Preview (XZ) */}
            <div className="bg-slate-950 rounded-xl border border-slate-800 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                <span>DENAH RENCANA (SUMBU X-Z · METER)</span>
                <span className="text-sky-300">
                  {gridAxes.length > 0
                    ? config.mode === 'grid_range'
                      ? `Klik garis grid di denah → pilih ${rangePickTarget === 'start' ? 'Grid Awal' : 'Grid Akhir'}`
                      : 'Klik garis grid di denah untuk memilih sumbu'
                    : 'Tidak ada IfcGridAxis (gunakan mode Bounding Box)'}
                </span>
              </div>

              <div className="relative w-full h-56 bg-slate-900 rounded-lg border border-slate-800 overflow-hidden select-none">
                <canvas
                  ref={footprintCanvasRef}
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                />
                <canvas
                  ref={matchedCanvasRef}
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                />
                <svg
                  viewBox={`0 0 ${planView.svgW} ${planView.svgH}`}
                  className="absolute inset-0 w-full h-full"
                >
                {/* Overall Model BBox Outline */}
                {(() => {
                  const [x0, y0] = planView.toSvg(effectiveModelBBox.min[0], effectiveModelBBox.min[2]);
                  const [x1, y1] = planView.toSvg(effectiveModelBBox.max[0], effectiveModelBBox.max[2]);
                  return (
                    <rect
                      x={Math.min(x0, x1)}
                      y={Math.min(y0, y1)}
                      width={Math.max(1, Math.abs(x1 - x0))}
                      height={Math.max(1, Math.abs(y1 - y0))}
                      fill="none"
                      stroke="#334155"
                      strokeWidth={1}
                      strokeDasharray="4 3"
                    />
                  );
                })()}

                {/* Active Section Overlay */}
                {config.mode === 'grid_corridor' && activeCorridorAxis && activeCorridorAxis.points.length >= 2 && (
                  <polyline
                    points={activeCorridorAxis.points
                      .map(([x, , z]) => planView.toSvg(x, z).join(','))
                      .join(' ')}
                    fill="none"
                    stroke="rgba(250, 204, 21, 0.28)"
                    strokeWidth={Math.max(6, (config.corridorHalfWidth ?? 2) * 2 * planView.scale)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {config.mode !== 'grid_corridor' && (() => {
                  const box = filterResult.effectiveBBox;
                  const [x0, y0] = planView.toSvg(box.min[0], box.min[2]);
                  const [x1, y1] = planView.toSvg(box.max[0], box.max[2]);
                  return (
                    <rect
                      x={Math.min(x0, x1)}
                      y={Math.min(y0, y1)}
                      width={Math.max(2, Math.abs(x1 - x0))}
                      height={Math.max(2, Math.abs(y1 - y0))}
                      fill="rgba(250, 204, 21, 0.16)"
                      stroke="#facc15"
                      strokeWidth={1.8}
                      strokeDasharray="6 3"
                    />
                  );
                })()}

                {/* IfcGridAxis Polylines & Bubbles */}
                {gridAxes.map((axis) => {
                  if (axis.points.length < 2) return null;
                  const isActive =
                    (config.mode === 'grid_corridor' &&
                      (axis.id === config.axisId || axis.axisTag === config.axisId)) ||
                    (config.mode === 'grid_range' &&
                      (axis.id === config.rangeAxisStartId ||
                        axis.axisTag === config.rangeAxisStartId ||
                        axis.id === config.rangeAxisEndId ||
                        axis.axisTag === config.rangeAxisEndId ||
                        axis.id === config.crossAxisStartId ||
                        axis.id === config.crossAxisEndId));
                  const ptsStr = axis.points
                    .map(([x, , z]) => planView.toSvg(x, z).join(','))
                    .join(' ');
                  const [bx, by] = planView.toSvg(axis.points[0][0], axis.points[0][2]);
                  return (
                    <g
                      key={axis.id}
                      onClick={() => handleAxisPlanClick(axis.id)}
                      className="cursor-pointer"
                    >
                      <polyline
                        points={ptsStr}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={12}
                      />
                      <polyline
                        points={ptsStr}
                        fill="none"
                        stroke={isActive ? '#facc15' : '#38bdf8'}
                        strokeWidth={isActive ? 2.2 : 1}
                        strokeDasharray={isActive ? undefined : '5 4'}
                        opacity={isActive ? 1 : 0.75}
                      />
                      <circle
                        cx={bx}
                        cy={by}
                        r={9}
                        fill={isActive ? '#facc15' : '#0f172a'}
                        stroke={isActive ? '#fef08a' : '#38bdf8'}
                        strokeWidth={1.4}
                      />
                      <text
                        x={bx}
                        y={by + 3.2}
                        textAnchor="middle"
                        fontSize={9}
                        fontFamily="monospace"
                        fontWeight="bold"
                        fill={isActive ? '#0f172a' : '#e0f2fe'}
                      >
                        {axis.axisTag.slice(0, 3)}
                      </text>
                    </g>
                  );
                })}
                </svg>
              </div>

              {/* Vertical Y Elevation Slice Bar */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>POTONGAN ELEVASI VERTIKAL (Y)</span>
                  <span>
                    Model: {round2(ySpanMin)}m .. {round2(ySpanMax)}m · Aktif:{' '}
                    <strong className="text-amber-300">
                      {round2(activeYMin)}m .. {round2(activeYMax)}m
                    </strong>
                  </span>
                </div>
                <div className="relative h-3 bg-slate-900 border border-slate-800 rounded overflow-hidden">
                  {(() => {
                    const total = Math.max(0.5, ySpanMax - ySpanMin);
                    const leftPct = Math.max(0, Math.min(100, ((activeYMin - ySpanMin) / total) * 100));
                    const rightPct = Math.max(
                      leftPct,
                      Math.min(100, ((activeYMax - ySpanMin) / total) * 100)
                    );
                    return (
                      <div
                        className="absolute top-0 bottom-0 bg-amber-400/75 border-x border-amber-200"
                        style={{
                          left: `${leftPct}%`,
                          width: `${Math.max(2, rightPct - leftPct)}%`,
                        }}
                      />
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Mode-Specific Controls */}
            {config.mode === 'grid_corridor' && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                {gridAxes.length === 0 ? (
                  <div className="text-xs text-slate-600">
                    Model tidak memiliki <code className="font-mono">IfcGridAxis</code>. Beralih ke tab{' '}
                    <button
                      type="button"
                      onClick={() => setMode('bbox')}
                      className="underline font-semibold text-blue-700"
                    >
                      Bounding Box 3D
                    </button>{' '}
                    untuk membatasi area section.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-6">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Pilih Sumbu IfcGridAxis
                      </label>
                      <select
                        value={config.axisId || ''}
                        onChange={(e) => setConfig((prev) => ({ ...prev, axisId: e.target.value }))}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                      >
                        {gridAxes.map((ax) => (
                          <option key={ax.id} value={ax.id}>
                            Grid {ax.axisTag} ({ax.axisType}-Axis{ax.gridName ? ` · ${ax.gridName}` : ''})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Setengah Lebar (±m)
                      </label>
                      <input
                        type="number"
                        step={0.25}
                        min={0.1}
                        value={config.corridorHalfWidth ?? 2}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.05) {
                            setConfig((prev) => ({ ...prev, corridorHalfWidth: v }));
                          }
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <button
                        type="button"
                        onClick={handleCopyBoundsToBBox}
                        className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800"
                        title="Konversi batas grid ini ke kotak Bounding Box 3D agar dapat diedit bebas"
                      >
                        <Move3d className="w-3.5 h-3.5" />
                        <span>Salin ke BBox</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {config.mode === 'grid_range' && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                {gridAxes.length < 2 ? (
                  <div className="text-xs text-slate-600">
                    Membutuhkan minimal 2 sumbu <code className="font-mono">IfcGridAxis</code> untuk rentang antar grid.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Grid Utama Awal
                        </label>
                        <select
                          value={config.rangeAxisStartId || ''}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, rangeAxisStartId: e.target.value }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                        >
                          {gridAxes.map((ax) => (
                            <option key={ax.id} value={ax.id}>
                              Grid {ax.axisTag} ({ax.axisType})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Grid Utama Akhir
                        </label>
                        <select
                          value={config.rangeAxisEndId || ''}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, rangeAxisEndId: e.target.value }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                        >
                          {gridAxes.map((ax) => (
                            <option key={ax.id} value={ax.id}>
                              Grid {ax.axisTag} ({ax.axisType})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Padding (m)
                        </label>
                        <input
                          type="number"
                          step={0.25}
                          min={0}
                          value={config.rangePadding ?? 0.5}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v) && v >= 0) {
                              setConfig((prev) => ({ ...prev, rangePadding: v }));
                            }
                          }}
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <button
                          type="button"
                          onClick={handleCopyBoundsToBBox}
                          className="w-full inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800"
                          title="Salin batas rentang grid ini ke Bounding Box 3D"
                        >
                          <Move3d className="w-3.5 h-3.5" />
                          <span>Ke BBox</span>
                        </button>
                      </div>
                    </div>

                    {/* Optional Cross-Grid Bay */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Bay Silang Awal (Opsional)
                        </label>
                        <select
                          value={config.crossAxisStartId || ''}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, crossAxisStartId: e.target.value }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                        >
                          <option value="">-- Tidak dibatasi silang --</option>
                          {gridAxes.map((ax) => (
                            <option key={ax.id} value={ax.id}>
                              Grid {ax.axisTag} ({ax.axisType})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Bay Silang Akhir (Opsional)
                        </label>
                        <select
                          value={config.crossAxisEndId || ''}
                          onChange={(e) =>
                            setConfig((prev) => ({ ...prev, crossAxisEndId: e.target.value }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                        >
                          <option value="">-- Tidak dibatasi silang --</option>
                          {gridAxes.map((ax) => (
                            <option key={ax.id} value={ax.id}>
                              Grid {ax.axisTag} ({ax.axisType})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {config.mode === 'bbox' && (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Koordinat Bounding Box 3D (Meter, Y-Up)
                  </span>
                  <button
                    type="button"
                    onClick={handleResetModelBBox}
                    className="text-[11px] font-semibold text-blue-700 hover:underline"
                  >
                    Reset ke Penuh Model
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-mono text-slate-500">X Min</label>
                    <input
                      type="number"
                      step={0.5}
                      value={bboxMin[0]}
                      onChange={(e) => updateBboxCoord('bboxMin', 0, e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-500">X Max</label>
                    <input
                      type="number"
                      step={0.5}
                      value={bboxMax[0]}
                      onChange={(e) => updateBboxCoord('bboxMax', 0, e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-500">
                      Y Min (Elevasi)
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      value={bboxMin[1]}
                      onChange={(e) => updateBboxCoord('bboxMin', 1, e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-500">
                      Y Max (Elevasi)
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      value={bboxMax[1]}
                      onChange={(e) => updateBboxCoord('bboxMax', 1, e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-500">Z Min</label>
                    <input
                      type="number"
                      step={0.5}
                      value={bboxMin[2]}
                      onChange={(e) => updateBboxCoord('bboxMin', 2, e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-500">Z Max</label>
                    <input
                      type="number"
                      step={0.5}
                      value={bboxMax[2]}
                      onChange={(e) => updateBboxCoord('bboxMax', 2, e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Shared Attribute & Elevation Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              {config.mode !== 'bbox' && (
                <>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Elevasi Y Min (m)
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      value={config.yMin ?? ''}
                      placeholder={String(round2(effectiveModelBBox.min[1]))}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        setConfig((prev) => ({
                          ...prev,
                          yMin: raw === '' ? undefined : Number(raw),
                        }));
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Elevasi Y Max (m)
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      value={config.yMax ?? ''}
                      placeholder={String(round2(effectiveModelBBox.max[1]))}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        setConfig((prev) => ({
                          ...prev,
                          yMax: raw === '' ? undefined : Number(raw),
                        }));
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                </>
              )}

              <div className={config.mode !== 'bbox' ? 'sm:col-span-3' : 'sm:col-span-4'}>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Disiplin
                </label>
                <select
                  value={config.disciplineFilter || 'ALL'}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      disciplineFilter: e.target.value as DisciplineCode | 'ALL',
                    }))
                  }
                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="ALL">Semua Disiplin</option>
                  {Object.entries(DISCIPLINE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {k} — {lbl}
                    </option>
                  ))}
                </select>
              </div>

              <div className={config.mode !== 'bbox' ? 'sm:col-span-3' : 'sm:col-span-4'}>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Kelas IFC
                </label>
                <select
                  value={config.ifcClassFilter || ''}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, ifcClassFilter: e.target.value }))
                  }
                  className="w-full px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Semua Kelas IFC</option>
                  {availableClasses.map((cls) => (
                    <option key={cls} value={cls}>
                      {cls}
                    </option>
                  ))}
                </select>
              </div>

              <div className={config.mode !== 'bbox' ? 'sm:col-span-12' : 'sm:col-span-4'}>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Uji Spasial Elemen
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, containment: 'intersects' }))}
                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border ${
                      (config.containment || 'intersects') === 'intersects'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Bersinggungan BBox</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, containment: 'center' }))}
                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border ${
                      config.containment === 'center'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    <span>Titik Pusat Dalam Batas</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Live Matched Elements Preview */}
          <div className="lg:col-span-5 p-5 flex flex-col min-h-0 space-y-3 bg-slate-50/60">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-display text-sm font-semibold text-slate-900">
                  Elemen Terpotong / Dalam Batas
                </h4>
                <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-xs font-semibold tabular-nums">
                  {filterResult.matchedElements.length} / {elements.length}
                </span>
              </div>
              <div className="text-[11px] font-mono text-blue-700 bg-blue-50 border border-blue-200 rounded-md px-2.5 py-1.5 break-all">
                {resolvedSummary}
              </div>
            </div>

            <div className="flex-1 min-h-[260px] max-h-[420px] overflow-y-auto border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
              {filterResult.matchedElements.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Tidak ada elemen yang masuk ke dalam batas section saat ini. Coba perlebar koridor, tambah padding grid, atau sesuaikan rentang Bounding Box 3D.
                </div>
              ) : (
                visibleMatchedElements.map((el) => {
                  const aabb = getElementWorldAabb(el);
                  return (
                    <div key={el.id} className="px-3 py-2 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-blue-700 truncate">
                          {el.ifcClass}
                          {el.tag ? ` · ${el.tag}` : el.expressId ? ` #${el.expressId}` : ''}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">
                          {el.discipline} · {el.storeyName || el.level}
                        </span>
                      </div>
                      <div className="text-slate-800 font-medium truncate">{el.name}</div>
                      {aabb && (
                        <div className="text-[10px] font-mono text-slate-400">
                          Pusat: ({round2(aabb.center[0])}, {round2(aabb.center[1])},{' '}
                          {round2(aabb.center[2])})m · Ukuran: (
                          {round2(aabb.max[0] - aabb.min[0])}×{round2(aabb.max[1] - aabb.min[1])}×
                          {round2(aabb.max[2] - aabb.min[2])})m
                        </div>
                      )}
                      {visibleMatchedElements.length < filterResult.matchedElements.length && (
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleMatchedCount((count) =>
                              Math.min(count + 300, filterResult.matchedElements.length)
                            )
                          }
                          className="w-full px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50"
                        >
                          Tampilkan {Math.min(300, filterResult.matchedElements.length - visibleMatchedElements.length)} elemen berikutnya
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Saat diterapkan, dokumen ini akan ditandai sebagai{' '}
            <span className="font-mono font-semibold text-slate-900">Section Grid/BBox</span> dan menyimpan parameter batas section ke dalam manifest.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={filterResult.matchedIds.length === 0}
              onClick={() => handleSubmit('merge')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-900 bg-white hover:bg-slate-100 disabled:opacity-40 text-xs font-semibold text-slate-900"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Gabungkan ({filterResult.matchedIds.length})</span>
            </button>
            <button
              type="button"
              onClick={() => handleSubmit('replace')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-black hover:bg-neutral-800 text-xs font-semibold text-white"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Terapkan Batas Section ({filterResult.matchedIds.length})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
