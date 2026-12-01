import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { AnnotationItem } from '../types/velodocs';

function hexToRgbColor(hex: string) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(isNaN(r) ? 0.85 : r, isNaN(g) ? 0.15 : g, isNaN(b) ? 0.15 : b);
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizeWinAnsiText(input: string): string {
  const replaced = input
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/↔/g, '<->')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/≠/g, '!=')
    .replace(/±/g, '+/-')
    .replace(/×/g, 'x')
    .replace(/÷/g, '/')
    .replace(/㎡/g, 'm2')
    .replace(/㎥/g, 'm3')
    .replace(/[✓✔]/g, '[OK]')
    .replace(/[✗✘]/g, '[X]')
    .replace(/•/g, '*')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...');

  let out = '';
  for (let i = 0; i < replaced.length; i++) {
    const code = replaced.charCodeAt(i);
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += replaced[i];
    }
  }
  return out.trim();
}

/**
 * Burns VeloDocs+ annotations (lines, arrows, rectangles, revision clouds, freehand ink, text notes,
 * and embedded 3D Viewport Capture images) directly into the original PDF bytes using pdf-lib.
 */
export async function exportAnnotatedPdfBytes(
  originalPdfBytes: Uint8Array,
  annotations: AnnotationItem[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalPdfBytes);
  const pages = pdfDoc.getPages();
  if (pages.length === 0) {
    return pdfDoc.save();
  }

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (const ann of annotations) {
    const pageIndex = Math.max(0, Math.min(pages.length - 1, ann.page - 1));
    const page = pages[pageIndex];
    const { width, height } = page.getSize();
    const color = hexToRgbColor(ann.color);

    if (ann.kind === 'line' || ann.kind === 'arrow') {
      if (![ann.x1, ann.y1, ann.x2, ann.y2].every(Number.isFinite)) continue;
      const startX = ann.x1 * width;
      const startY = (1 - ann.y1) * height;
      const endX = ann.x2 * width;
      const endY = (1 - ann.y2) * height;

      page.drawLine({
        start: { x: startX, y: startY },
        end: { x: endX, y: endY },
        color,
        thickness: Math.max(1.5, ann.strokeWidth),
      });

      if (ann.kind === 'arrow') {
        const angle = Math.atan2(endY - startY, endX - startX);
        const headLen = 12;
        page.drawLine({
          start: { x: endX, y: endY },
          end: {
            x: endX - headLen * Math.cos(angle - Math.PI / 6),
            y: endY - headLen * Math.sin(angle - Math.PI / 6),
          },
          color,
          thickness: Math.max(1.5, ann.strokeWidth),
        });
        page.drawLine({
          start: { x: endX, y: endY },
          end: {
            x: endX - headLen * Math.cos(angle + Math.PI / 6),
            y: endY - headLen * Math.sin(angle + Math.PI / 6),
          },
          color,
          thickness: Math.max(1.5, ann.strokeWidth),
        });
      }
    } else if (ann.kind === 'rect' || ann.kind === 'cloud') {
      if (![ann.x, ann.y, ann.w, ann.h].every(Number.isFinite) || ann.w <= 0 || ann.h <= 0) {
        continue;
      }
      const rx = ann.x * width;
      const ry = (1 - (ann.y + ann.h)) * height;
      const rw = ann.w * width;
      const rh = ann.h * height;
      page.drawRectangle({
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        borderColor: color,
        borderWidth: Math.max(1.5, ann.strokeWidth),
        borderDashArray: ann.kind === 'cloud' ? [6, 4] : undefined,
      });
    } else if (ann.kind === 'freehand') {
      if (!ann.points || ann.points.length < 2) continue;
      for (let i = 1; i < ann.points.length; i++) {
        const p0 = ann.points[i - 1];
        const p1 = ann.points[i];
        if (![p0.x, p0.y, p1.x, p1.y].every(Number.isFinite)) continue;
        page.drawLine({
          start: { x: p0.x * width, y: (1 - p0.y) * height },
          end: { x: p1.x * width, y: (1 - p1.y) * height },
          color,
          thickness: Math.max(1.5, ann.strokeWidth),
        });
      }
    } else if (ann.kind === 'text') {
      if (![ann.x, ann.y].every(Number.isFinite)) continue;
      const tx = ann.x * width;
      const ty = (1 - ann.y) * height;
      const fontSize = Math.max(10, ann.fontSize);
      const label = sanitizeWinAnsiText(ann.text || 'Note') || 'Note';
      const maxAvailW = Math.max(24, width - tx - 16);
      const approxW = Math.min(maxAvailW, Math.max(80, label.length * fontSize * 0.56 + 14));
      page.drawRectangle({
        x: tx - 4,
        y: ty - 6,
        width: approxW,
        height: fontSize + 10,
        color: rgb(1, 0.99, 0.94),
        borderColor: color,
        borderWidth: 1,
      });
      page.drawText(label, {
        x: tx + 3,
        y: ty,
        size: fontSize,
        font: fontBold,
        color,
      });
    } else if (ann.kind === 'capture3d') {
      try {
        if (![ann.x, ann.y, ann.w, ann.h].every(Number.isFinite) || ann.w <= 0 || ann.h <= 0) {
          continue;
        }
        const pngBytes = dataUrlToUint8Array(ann.dataUrl);
        if (pngBytes.byteLength === 0) continue;
        const pngImage = await pdfDoc.embedPng(pngBytes);
        const ix = ann.x * width;
        const iw = ann.w * width;
        const ih = ann.h * height;
        const iy = (1 - (ann.y + ann.h)) * height;

        // Frame around 3D snapshot
        page.drawRectangle({
          x: ix - 3,
          y: iy - 16,
          width: iw + 6,
          height: ih + 20,
          color: rgb(0.98, 0.99, 1),
          borderColor: rgb(0.14, 0.39, 0.92),
          borderWidth: 1.5,
        });
        page.drawImage(pngImage, {
          x: ix,
          y: iy,
          width: iw,
          height: ih,
        });
        const caption =
          sanitizeWinAnsiText(ann.caption || '3D BIM Viewport Capture') ||
          '3D BIM Viewport Capture';
        page.drawText(caption, {
          x: ix + 2,
          y: iy - 12,
          size: 7.5,
          font: fontRegular,
          color: rgb(0.1, 0.16, 0.28),
        });
      } catch (err) {
        console.error('Failed to embed 3D capture image in PDF:', err);
      }
    }
  }

  return pdfDoc.save();
}
