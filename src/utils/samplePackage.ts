import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  IfcGridAxisInfo,
  LoadedFileEntry,
  ManifestDocument,
  ManifestV1,
  ModelBoundingBox,
  ModelElementInfo,
} from '../types/velodocs';
import { computeSha256Hex } from './integrity';
import { parseIso19650FileName } from './iso19650';

export const SAMPLE_BIM_ELEMENTS: ModelElementInfo[] = [
  {
    id: 'ST-FDN-01',
    name: 'Pile Cap & Foundation Raft L00',
    ifcClass: 'IfcFooting',
    discipline: 'ST',
    level: 'L00',
    storeyName: 'Level 00 (Foundation)',
    zone: 'Z01',
    material: 'Concrete K-350 / Fc 30 MPa',
    dimensions: '24.0m x 16.0m x 0.85m',
    bboxCenter: [0, -0.312, 0],
    bboxSize: [22, 0.875, 14],
    colorHex: '#64748b',
  },
  {
    id: 'ST-COL-L00',
    name: 'Ground Level Structural Columns',
    ifcClass: 'IfcColumn',
    discipline: 'ST',
    level: 'L00',
    storeyName: 'Level 00 (Ground)',
    zone: 'Z01',
    material: 'Reinforced Concrete 600x600mm',
    dimensions: '12 Columns · Grid A-D / 1-3',
    bboxCenter: [0, 1.898, 0],
    bboxSize: [18.9, 3.805, 11.9],
    colorHex: '#475569',
  },
  {
    id: 'AR-SLB-L01',
    name: 'Level 1 Architectural Floor Plate & Terrace',
    ifcClass: 'IfcSlab',
    discipline: 'AR',
    level: 'L01',
    storeyName: 'Level 01',
    zone: 'Z01',
    material: 'Polished Terrazzo / Concrete',
    dimensions: '22.0m x 14.0m x 0.25m',
    bboxCenter: [0, 3.73, 1.1],
    bboxSize: [21.4, 0.62, 15.6],
    colorHex: '#cbd5e1',
  },
  {
    id: 'AR-CW-L01',
    name: 'Level 1 Unitized Curtain Wall Facade',
    ifcClass: 'IfcCurtainWall',
    discipline: 'AR',
    level: 'L01',
    storeyName: 'Level 01',
    zone: 'Z01',
    material: 'Low-E Double Glazing + Anodized Mullions',
    dimensions: '3.8m Height · Perimeter North/South',
    bboxCenter: [0, 5.85, 0],
    bboxSize: [18.1, 3.7, 11.18],
    colorHex: '#38bdf8',
  },
  {
    id: 'AR-CORE-01',
    name: 'Central Lift & Staircase Shear Core',
    ifcClass: 'IfcWallStandardCase',
    discipline: 'AR',
    level: 'L01',
    storeyName: 'Level 01',
    zone: 'Z01',
    material: 'Cast-in-Place Concrete Core Wall',
    dimensions: '5.2m x 4.4m x 11.4m',
    bboxCenter: [0, 5.6, 0],
    bboxSize: [4.55, 11.2, 3.75],
    colorHex: '#94a3b8',
  },
  {
    id: 'ST-COL-L01',
    name: 'Upper Level Structural Columns & Bracing',
    ifcClass: 'IfcColumn',
    discipline: 'ST',
    level: 'L02',
    storeyName: 'Level 02',
    zone: 'Z01',
    material: 'Composite Steel-Concrete H-Beam',
    dimensions: '12 Columns · Elev +4.20m to +8.40m',
    bboxCenter: [0, 5.95, 0],
    bboxSize: [18.5, 3.8, 11.5],
    colorHex: '#334155',
  },
  {
    id: 'ST-BM-L02',
    name: 'Level 2 Primary Transfer Girders & Beams',
    ifcClass: 'IfcBeam',
    discipline: 'ST',
    level: 'L02',
    storeyName: 'Level 02',
    zone: 'Z01',
    material: 'Structural Steel WF 450x200',
    dimensions: 'Span 8.0m · Grid 1-3',
    bboxCenter: [0, 7.75, 0],
    bboxSize: [18.6, 0.48, 11.4],
    colorHex: '#1e293b',
  },
  {
    id: 'ST-SLB-L02',
    name: 'Level 2 Composite Metal Deck Slab',
    ifcClass: 'IfcSlab',
    discipline: 'ST',
    level: 'L02',
    storeyName: 'Level 02',
    zone: 'Z01',
    material: 'Bondek + Concrete Topping 150mm',
    dimensions: '22.0m x 14.0m',
    bboxCenter: [0, 8.1, 0],
    bboxSize: [21.4, 0.24, 13.4],
    colorHex: '#94a3b8',
  },
  {
    id: 'ME-DUCT-L02',
    name: 'Level 2 Supply & Return HVAC Ductwork',
    ifcClass: 'IfcDuctSegment',
    discipline: 'ME',
    level: 'L02',
    storeyName: 'Level 02',
    zone: 'Z01',
    material: 'Galvanized Steel Sheet 1.2mm Insulated',
    dimensions: '600x350mm Main Trunk',
    bboxCenter: [0, 8.75, 0.225],
    bboxSize: [16.5, 0.45, 5.85],
    colorHex: '#0284c7',
  },
  {
    id: 'EL-MDP-L01',
    name: 'Main Distribution Panel & Cable Ladder',
    ifcClass: 'IfcElectricDistributionBoard',
    discipline: 'EL',
    level: 'L01',
    storeyName: 'Level 01',
    zone: 'Z01',
    material: 'Powder-Coated Steel Enclosure IP54',
    dimensions: '2400x800x2100mm · 1250A',
    bboxCenter: [-0.075, 5.56, -1.8],
    bboxSize: [13.65, 3.22, 0.9],
    colorHex: '#d97706',
  },
  {
    id: 'ST-RF-TRUSS',
    name: 'Roof Steel Space Truss & Purlins',
    ifcClass: 'IfcRoof',
    discipline: 'ST',
    level: 'RF',
    storeyName: 'Roof (RF)',
    zone: 'Z01',
    material: 'Tubular Steel RHS 150x100',
    dimensions: '23.4m x 15.2m · Elev +11.80m',
    bboxCenter: [0, 10.45, 0],
    bboxSize: [19.2, 4.5, 11.8],
    colorHex: '#3b82f6',
  },
  {
    id: 'AR-RF-CLAD',
    name: 'Standing Seam Insulated Roof Cladding',
    ifcClass: 'IfcRoof',
    discipline: 'AR',
    level: 'RF',
    storeyName: 'Roof (RF)',
    zone: 'Z01',
    material: 'Zincalume 0.55mm + Rockwool 75mm',
    dimensions: 'Slope 6 deg · Area 355 m2',
    bboxCenter: [0, 12.15, 0],
    bboxSize: [21.6, 1.65, 13.6],
    colorHex: '#64748b',
  },
  {
    id: 'ME-CHLR-RF',
    name: 'Rooftop Packaged Chiller & AHU Plant',
    ifcClass: 'IfcChiller',
    discipline: 'ME',
    level: 'RF',
    storeyName: 'Roof (RF)',
    zone: 'Z01',
    material: 'Industrial Enamel Steel Housing',
    dimensions: '4.2m x 2.1m x 2.2m · 180 TR',
    bboxCenter: [5.5, 12.15, -2.6],
    bboxSize: [4.4, 1.95, 2.4],
    colorHex: '#0ea5e9',
  },
];

export const SAMPLE_GRID_AXES: IfcGridAxisInfo[] = [
  {
    id: 'sample-grid-U-A',
    axisTag: 'A',
    axisType: 'U',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [-9, -0.25, -8.5],
      [-9, -0.25, 8.5],
    ],
  },
  {
    id: 'sample-grid-U-B',
    axisTag: 'B',
    axisType: 'U',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [-3, -0.25, -8.5],
      [-3, -0.25, 8.5],
    ],
  },
  {
    id: 'sample-grid-U-C',
    axisTag: 'C',
    axisType: 'U',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [3, -0.25, -8.5],
      [3, -0.25, 8.5],
    ],
  },
  {
    id: 'sample-grid-U-D',
    axisTag: 'D',
    axisType: 'U',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [9, -0.25, -8.5],
      [9, -0.25, 8.5],
    ],
  },
  {
    id: 'sample-grid-V-1',
    axisTag: '1',
    axisType: 'V',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [-12.5, -0.25, -5.5],
      [12.5, -0.25, -5.5],
    ],
  },
  {
    id: 'sample-grid-V-2',
    axisTag: '2',
    axisType: 'V',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [-12.5, -0.25, 0],
      [12.5, -0.25, 0],
    ],
  },
  {
    id: 'sample-grid-V-3',
    axisTag: '3',
    axisType: 'V',
    sameSense: true,
    gridName: 'Structural Grid',
    points: [
      [-12.5, -0.25, 5.5],
      [12.5, -0.25, 5.5],
    ],
  },
];

export const SAMPLE_MODEL_BOUNDING_BOX: ModelBoundingBox = {
  min: [-11, -0.75, -7],
  max: [11, 13.13, 8.9],
  center: [0, 6.19, 0.95],
  size: [22, 13.88, 15.9],
};

interface SampleDrawingBlueprint {
  fileName: string;
  relativePath: string;
  title: string;
  drawingNumber: string;
  discipline: 'AR' | 'ST' | 'ME' | 'EL';
  level: string;
  linkedElementIds: string[];
  notes: string[];
  gridLayout: 'plan' | 'section' | 'detail' | 'mep';
}

const SAMPLE_DRAWINGS: SampleDrawingBlueprint[] = [
  {
    fileName: 'VLD-STR-Z01-L00-DR-ST-001.pdf',
    relativePath: 'drawings/ST/VLD-STR-Z01-L00-DR-ST-001.pdf',
    title: 'Foundation Raft, Pile Cap & Ground Column Layout (L00)',
    drawingNumber: 'ST-L00-001',
    discipline: 'ST',
    level: 'L00',
    linkedElementIds: ['ST-FDN-01', 'ST-COL-L00'],
    notes: [
      '1. Concrete Grade K-350 (fc 30 MPa) for all pile caps & tie beams.',
      '2. Minimum rebar cover 75mm for soil-contact foundation faces.',
      '3. Verify pile cutoff elevation at -0.85m prior to lean concrete.',
    ],
    gridLayout: 'plan',
  },
  {
    fileName: 'VLD-ARC-Z01-L01-DR-AR-101.pdf',
    relativePath: 'drawings/AR/VLD-ARC-Z01-L01-DR-AR-101.pdf',
    title: 'Level 1 Architectural Floor Plan & Curtain Wall Schedule',
    drawingNumber: 'AR-L01-101',
    discipline: 'AR',
    level: 'L01',
    linkedElementIds: ['AR-SLB-L01', 'AR-CW-L01', 'AR-CORE-01'],
    notes: [
      '1. Floor finish: 20mm Terrazzo Slab over 50mm screed.',
      '2. Curtain wall mullions: Anodized Dark Slate, U-value <= 1.6 W/m2K.',
      '3. Fire-rated core wall 2-hr FRR around lift lobby & egress stair.',
    ],
    gridLayout: 'plan',
  },
  {
    fileName: 'VLD-STR-Z01-L02-DR-ST-201.pdf',
    relativePath: 'drawings/ST/VLD-STR-Z01-L02-DR-ST-201.pdf',
    title: 'Level 2 Structural Steel Framing & Composite Slab Plan',
    drawingNumber: 'ST-L02-201',
    discipline: 'ST',
    level: 'L02',
    linkedElementIds: ['ST-COL-L01', 'ST-BM-L02', 'ST-SLB-L02'],
    notes: [
      '1. Primary Girders: WF 450x200x9x14 ASTM A992 Steel.',
      '2. Shear studs 19mm dia x 100mm @ 300mm c/c along top flange.',
      '3. High-strength friction bolts M22 Grade 10.9 at moment connections.',
    ],
    gridLayout: 'section',
  },
  {
    fileName: 'VLD-ARC-Z01-RF-DR-AR-301.pdf',
    relativePath: 'drawings/AR/VLD-ARC-Z01-RF-DR-AR-301.pdf',
    title: 'Roof Truss Geometry, Cladding Slope & Drainage Details',
    drawingNumber: 'AR-RF-301',
    discipline: 'AR',
    level: 'RF',
    linkedElementIds: ['ST-RF-TRUSS', 'AR-RF-CLAD'],
    notes: [
      '1. Standing seam roof profile 6 deg pitch toward perimeter gutter.',
      '2. Thermal insulation: 75mm Rockwool 60 kg/m3 with vapor barrier.',
      '3. Roof truss camber +25mm at mid-span prior to cladding installation.',
    ],
    gridLayout: 'detail',
  },
  {
    fileName: 'VLD-MEP-Z01-L02-DR-ME-401.pdf',
    relativePath: 'drawings/ME/VLD-MEP-Z01-L02-DR-ME-401.pdf',
    title: 'HVAC Rooftop Chiller Plant & Level 2 Main Duct Routing',
    drawingNumber: 'ME-L02-401',
    discipline: 'ME',
    level: 'L02',
    linkedElementIds: ['ME-DUCT-L02', 'ME-CHLR-RF'],
    notes: [
      '1. Supply duct 600x350mm insulated with 25mm closed-cell elastomeric foam.',
      '2. Vibration isolators (spring type) required under 180 TR Chiller base.',
      '3. Maintain min 350mm clearance below structural WF 450 girders.',
    ],
    gridLayout: 'mep',
  },
  {
    fileName: 'VLD-ELE-Z01-L01-DR-EL-501.pdf',
    relativePath: 'drawings/EL/VLD-ELE-Z01-L01-DR-EL-501.pdf',
    title: 'Main Distribution Panel (MDP) & Cable Tray Riser Schematic',
    drawingNumber: 'EL-L01-501',
    discipline: 'EL',
    level: 'L01',
    linkedElementIds: ['EL-MDP-L01', 'AR-CORE-01'],
    notes: [
      '1. MDP 1250A 3-Phase 400V/230V located in Ground Utility Core.',
      '2. Perforated galvanized cable ladder 400mm wide at +3.45m AFFL.',
      '3. Separate HV/LV power trays from ELV data trunking by min 300mm.',
    ],
    gridLayout: 'detail',
  },
];

async function generateEngineeringPdfBytes(bp: SampleDrawingBlueprint): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  // Page 1: Landscape A3-proportioned engineering drawing (842 x 595 pt)
  const page1 = pdfDoc.addPage([842, 595]);
  const { width, height } = page1.getSize();

  const navy = rgb(0.06, 0.1, 0.2);
  const slate = rgb(0.35, 0.42, 0.52);
  const lightGrid = rgb(0.88, 0.91, 0.95);
  const blue = rgb(0.14, 0.39, 0.92);
  const accent =
    bp.discipline === 'ST'
      ? rgb(0.15, 0.38, 0.85)
      : bp.discipline === 'ME'
        ? rgb(0.02, 0.52, 0.78)
        : bp.discipline === 'EL'
          ? rgb(0.85, 0.47, 0.03)
          : rgb(0.12, 0.16, 0.24);

  // Outer drawing border & inner margin frame
  page1.drawRectangle({
    x: 20,
    y: 20,
    width: width - 40,
    height: height - 40,
    borderColor: navy,
    borderWidth: 1.8,
  });
  page1.drawRectangle({
    x: 26,
    y: 26,
    width: width - 52,
    height: height - 52,
    borderColor: slate,
    borderWidth: 0.6,
  });

  // Architectural drafting grid in main canvas area
  const drawAreaX = 48;
  const drawAreaY = 120;
  const drawAreaW = width - 96;
  const drawAreaH = height - 170;

  for (let gx = drawAreaX; gx <= drawAreaX + drawAreaW; gx += 40) {
    page1.drawLine({
      start: { x: gx, y: drawAreaY },
      end: { x: gx, y: drawAreaY + drawAreaH },
      color: lightGrid,
      thickness: 0.5,
    });
  }
  for (let gy = drawAreaY; gy <= drawAreaY + drawAreaH; gy += 40) {
    page1.drawLine({
      start: { x: drawAreaX, y: gy },
      end: { x: drawAreaX + drawAreaW, y: gy },
      color: lightGrid,
      thickness: 0.5,
    });
  }

  // Structural column grid lines (A, B, C, D and 1, 2, 3)
  const colXs = [150, 310, 470, 630];
  const colLabels = ['A', 'B', 'C', 'D'];
  colXs.forEach((cx, i) => {
    page1.drawLine({
      start: { x: cx, y: 150 },
      end: { x: cx, y: 500 },
      color: rgb(0.65, 0.72, 0.8),
      thickness: 0.8,
      dashArray: [6, 4],
    });
    page1.drawCircle({
      x: cx,
      y: 515,
      size: 11,
      borderColor: navy,
      borderWidth: 1,
    });
    page1.drawText(colLabels[i], {
      x: cx - 3.5,
      y: 511,
      size: 10,
      font: fontBold,
      color: navy,
    });
  });

  const rowYs = [200, 325, 450];
  const rowLabels = ['3', '2', '1'];
  rowYs.forEach((ry, i) => {
    page1.drawLine({
      start: { x: 100, y: ry },
      end: { x: 700, y: ry },
      color: rgb(0.65, 0.72, 0.8),
      thickness: 0.8,
      dashArray: [6, 4],
    });
    page1.drawCircle({
      x: 82,
      y: ry,
      size: 11,
      borderColor: navy,
      borderWidth: 1,
    });
    page1.drawText(rowLabels[i], {
      x: 78.5,
      y: ry - 3.5,
      size: 10,
      font: fontBold,
      color: navy,
    });
  });

  // Draw schematic geometry specific to discipline/layout
  if (bp.gridLayout === 'plan' || bp.gridLayout === 'mep') {
    // Perimeter structural outline
    page1.drawRectangle({
      x: 150,
      y: 200,
      width: 480,
      height: 250,
      borderColor: accent,
      borderWidth: 2.2,
    });
    // Central Shear Core
    page1.drawRectangle({
      x: 345,
      y: 285,
      width: 90,
      height: 80,
      color: rgb(0.92, 0.94, 0.97),
      borderColor: navy,
      borderWidth: 1.5,
    });
    page1.drawText('CORE', { x: 375, y: 321, size: 9, font: fontBold, color: navy });

    // Column markers at intersections
    colXs.forEach((cx) => {
      rowYs.forEach((ry) => {
        page1.drawRectangle({
          x: cx - 6,
          y: ry - 6,
          width: 12,
          height: 12,
          color: accent,
        });
      });
    });

    if (bp.gridLayout === 'mep') {
      // HVAC Main Ductwork Path
      page1.drawRectangle({
        x: 175,
        y: 380,
        width: 420,
        height: 18,
        color: rgb(0.82, 0.93, 0.99),
        borderColor: blue,
        borderWidth: 1.3,
      });
      page1.drawText('SUPPLY DUCT 600x350mm (ME-DUCT-L02)', {
        x: 230,
        y: 385,
        size: 8,
        font: fontBold,
        color: blue,
      });
      page1.drawRectangle({
        x: 520,
        y: 225,
        width: 90,
        height: 45,
        color: rgb(0.85, 0.94, 1),
        borderColor: blue,
        borderWidth: 1.5,
      });
      page1.drawText('CHILLER 180TR', { x: 531, y: 245, size: 8, font: fontBold, color: navy });
    }
  } else if (bp.gridLayout === 'section') {
    // Structural multi-level section elevation
    for (let lvl = 0; lvl < 3; lvl++) {
      const yBase = 190 + lvl * 95;
      page1.drawRectangle({
        x: 150,
        y: yBase,
        width: 480,
        height: 14,
        color: rgb(0.85, 0.89, 0.95),
        borderColor: accent,
        borderWidth: 1.5,
      });
      page1.drawText(`LEVEL L0${lvl} SLAB (+${(lvl * 4.2).toFixed(2)}m)`, {
        x: 642,
        y: yBase + 3,
        size: 7.5,
        font: fontMono,
        color: navy,
      });
    }
    colXs.forEach((cx) => {
      page1.drawRectangle({
        x: cx - 7,
        y: 190,
        width: 14,
        height: 204,
        color: rgb(0.75, 0.8, 0.88),
        borderColor: navy,
        borderWidth: 1,
      });
    });
  } else {
    // Roof / Detail elevation
    page1.drawLine({
      start: { x: 140, y: 240 },
      end: { x: 390, y: 390 },
      color: accent,
      thickness: 3,
    });
    page1.drawLine({
      start: { x: 390, y: 390 },
      end: { x: 640, y: 240 },
      color: accent,
      thickness: 3,
    });
    page1.drawLine({
      start: { x: 140, y: 240 },
      end: { x: 640, y: 240 },
      color: navy,
      thickness: 2,
    });
    for (let tx = 190; tx <= 590; tx += 50) {
      const peakY = 390 - Math.abs(tx - 390) * 0.6;
      page1.drawLine({
        start: { x: tx, y: 240 },
        end: { x: tx, y: peakY },
        color: slate,
        thickness: 1.2,
      });
    }
    page1.drawText('STEEL ROOF SPACE TRUSS ASSEMBLY (ST-RF-TRUSS)', {
      x: 245,
      y: 215,
      size: 9.5,
      font: fontBold,
      color: navy,
    });
  }

  // Dimension line annotation sample
  page1.drawLine({
    start: { x: 150, y: 165 },
    end: { x: 630, y: 165 },
    color: slate,
    thickness: 0.9,
  });
  page1.drawText('24,000 mm (3 BAYS @ 8,000 mm)', {
    x: 325,
    y: 153,
    size: 8.5,
    font: fontMono,
    color: navy,
  });

  // Title Block at bottom
  const tbY = 26;
  const tbH = 82;
  page1.drawRectangle({
    x: 26,
    y: tbY,
    width: width - 52,
    height: tbH,
    color: rgb(0.97, 0.98, 0.99),
    borderColor: navy,
    borderWidth: 1.2,
  });

  // General notes section inside left side of title block
  page1.drawText('ENGINEERING NOTES & LINKED BIM ELEMENTS:', {
    x: 38,
    y: tbY + tbH - 16,
    size: 7.5,
    font: fontBold,
    color: navy,
  });
  bp.notes.forEach((n, idx) => {
    page1.drawText(n, {
      x: 38,
      y: tbY + tbH - 30 - idx * 12,
      size: 7.5,
      font: fontRegular,
      color: slate,
    });
  });
  page1.drawText(`BIM IDs: ${bp.linkedElementIds.join(', ')}`, {
    x: 38,
    y: tbY + 10,
    size: 7.5,
    font: fontMono,
    color: blue,
  });

  // Right-side ISO 19650 title stamp box
  const stampX = width - 330;
  page1.drawLine({
    start: { x: stampX, y: tbY },
    end: { x: stampX, y: tbY + tbH },
    color: navy,
    thickness: 1.2,
  });
  page1.drawText('VELODOCS ENGINEERING DELIVERABLE', {
    x: stampX + 12,
    y: tbY + tbH - 16,
    size: 8,
    font: fontBold,
    color: blue,
  });
  page1.drawText(bp.title.slice(0, 48), {
    x: stampX + 12,
    y: tbY + tbH - 32,
    size: 9,
    font: fontBold,
    color: navy,
  });
  page1.drawText(`DOC NO: ${bp.fileName.replace('.pdf', '')}`, {
    x: stampX + 12,
    y: tbY + 26,
    size: 7.5,
    font: fontMono,
    color: slate,
  });
  page1.drawText(`DWG: ${bp.drawingNumber}   |   LEVEL: ${bp.level}   |   REV: P01`, {
    x: stampX + 12,
    y: tbY + 12,
    size: 8,
    font: fontMono,
    color: navy,
  });

  // Page 2: Schedule & Inspection Checklist Page
  const page2 = pdfDoc.addPage([842, 595]);
  page2.drawRectangle({
    x: 24,
    y: 24,
    width: width - 48,
    height: height - 48,
    borderColor: navy,
    borderWidth: 1.2,
  });
  page2.drawText(`${bp.drawingNumber} — BIM ELEMENT SCHEDULE & FIELD QA CHECKLIST`, {
    x: 48,
    y: height - 64,
    size: 13,
    font: fontBold,
    color: navy,
  });
  page2.drawText(`Source File: ${bp.fileName}  |  ISO 19650 Controlled Deliverable`, {
    x: 48,
    y: height - 84,
    size: 9,
    font: fontMono,
    color: slate,
  });

  let rowY = height - 130;
  page2.drawRectangle({
    x: 48,
    y: rowY - 6,
    width: width - 96,
    height: 24,
    color: rgb(0.93, 0.95, 0.98),
  });
  page2.drawText('ELEMENT ID', { x: 58, y: rowY + 2, size: 8.5, font: fontBold, color: navy });
  page2.drawText('COMPONENT DESCRIPTION', { x: 185, y: rowY + 2, size: 8.5, font: fontBold, color: navy });
  page2.drawText('LEVEL', { x: 520, y: rowY + 2, size: 8.5, font: fontBold, color: navy });
  page2.drawText('SPECIFICATION / MATERIAL', { x: 590, y: rowY + 2, size: 8.5, font: fontBold, color: navy });

  bp.linkedElementIds.forEach((eid) => {
    rowY -= 32;
    const el = SAMPLE_BIM_ELEMENTS.find((e) => e.id === eid);
    if (!el) return;
    page2.drawLine({
      start: { x: 48, y: rowY - 8 },
      end: { x: width - 48, y: rowY - 8 },
      color: lightGrid,
      thickness: 0.8,
    });
    page2.drawText(el.id, { x: 58, y: rowY, size: 8.5, font: fontMono, color: blue });
    page2.drawText(el.name, { x: 185, y: rowY, size: 8.5, font: fontRegular, color: navy });
    page2.drawText(el.level, { x: 520, y: rowY, size: 8.5, font: fontMono, color: slate });
    page2.drawText(el.material || '-', { x: 590, y: rowY, size: 8, font: fontRegular, color: slate });
  });

  return pdfDoc.save();
}

export async function createSampleDeliverablePackage(): Promise<{
  manifest: ManifestV1;
  files: Map<string, LoadedFileEntry>;
}> {
  const files = new Map<string, LoadedFileEntry>();
  const documents: ManifestDocument[] = [];

  for (let i = 0; i < SAMPLE_DRAWINGS.length; i++) {
    const bp = SAMPLE_DRAWINGS[i];
    const pdfBytes = await generateEngineeringPdfBytes(bp);
    const sha256 = await computeSha256Hex(pdfBytes);

    files.set(bp.relativePath, {
      name: bp.fileName,
      relativePath: bp.relativePath,
      size: pdfBytes.byteLength,
      type: 'application/pdf',
      bytes: pdfBytes,
      sha256,
    });

    documents.push({
      id: `doc-${i + 1}`,
      fileName: bp.fileName,
      relativePath: bp.relativePath,
      title: bp.title,
      discipline: bp.discipline,
      level: bp.level,
      drawingNumber: bp.drawingNumber,
      revision: 'P01',
      byteSize: pdfBytes.byteLength,
      sha256,
      linkedElementIds: bp.linkedElementIds,
      matchSource: 'ISO 19650',
      isoMeta: parseIso19650FileName(bp.fileName),
      defaultPage: 1,
    });
  }

  const manifest: ManifestV1 = {
    schemaVersion: '1.0.0',
    suite: 'VeloDocs',
    projectName: 'Menara Nusantara Commercial Hub — Phase 1',
    projectCode: 'VLD',
    generatedAt: new Date().toISOString(),
    namingStandard: 'ISO-19650',
    strictIntegrityCheck: true,
    model: {
      fileName: 'VLD-BIM-ALL-ZZ-M3-AR-001.ifc',
      format: 'PROCEDURAL_BIM',
      elementCount: SAMPLE_BIM_ELEMENTS.length,
      boundingBox: SAMPLE_MODEL_BOUNDING_BOX,
      gridAxes: SAMPLE_GRID_AXES,
      elements: SAMPLE_BIM_ELEMENTS,
    },
    documents,
  };

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  files.set('manifest.json', {
    name: 'manifest.json',
    relativePath: 'manifest.json',
    size: manifestBytes.byteLength,
    type: 'application/json',
    bytes: manifestBytes,
  });

  return { manifest, files };
}
