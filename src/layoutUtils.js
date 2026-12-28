/**
 * Pure, non-destructive layout helpers shared between live rendering (PdfPage)
 * and PDF export (pdfExport) so spacing offsets and flow-aligned images
 * always match pixel-for-pixel without mutating base coordinates.
 */

export const FLOW_MARGIN_X = 40;
export const FLOW_TOP_Y = 48;
export const FLOW_GAP = 14;
export const MAX_SPACE_PT = 320;

export function clampSpace(value) {
  const n = Math.round(Number(value) || 0);
  return Math.max(0, Math.min(MAX_SPACE_PT, n));
}

/**
 * Estimates an element's visual height in PDF points for document-flow placement.
 */
export function estimateElementHeight(el) {
  if (!el) return 0;
  if (el.type === 'image' || el.type === 'cover') {
    return Math.max(0, Number(el.height) || 0);
  }
  const fontSize = Number(el.fontSize) || 18;
  const lineH = fontSize * 1.3;
  const lines = (el.text || '').split('\n').length || 1;
  return Math.max(lineH + 6, lines * lineH + 6);
}

/**
 * Computes effective vertical positions after applying non-destructive
 * `spaceBefore` / `spaceAfter` offsets in top-to-bottom order.
 *
 * Returns `{ byId: { [id]: { effectiveY, offsetY, spaceBefore, spaceAfter } }, totalOffset }`.
 */
export function computeEffectiveLayout(elements) {
  const byId = {};
  if (!elements || elements.length === 0) {
    return { byId, totalOffset: 0 };
  }

  let hasAnySpacing = false;
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if ((el.spaceBefore || 0) > 0 || (el.spaceAfter || 0) > 0) {
      hasAnySpacing = true;
      break;
    }
  }

  // Fast path: zero sorting overhead when no element uses spacing offsets
  if (!hasAnySpacing) {
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      byId[el.id] = {
        effectiveY: el.y,
        offsetY: 0,
        spaceBefore: 0,
        spaceAfter: 0,
      };
    }
    return { byId, totalOffset: 0 };
  }

  const sorted = elements
    .map((el, idx) => ({ el, idx }))
    .sort((a, b) => a.el.y - b.el.y || a.idx - b.idx);

  let runningOffset = 0;
  for (let i = 0; i < sorted.length; i++) {
    const el = sorted[i].el;
    const spaceBefore = clampSpace(el.spaceBefore);
    const spaceAfter = clampSpace(el.spaceAfter);
    runningOffset += spaceBefore;
    byId[el.id] = {
      effectiveY: el.y + runningOffset,
      offsetY: runningOffset,
      spaceBefore,
      spaceAfter,
    };
    runningOffset += spaceAfter;
  }

  return { byId, totalOffset: runningOffset };
}

/**
 * Computes a clean horizontal X position for flow-aligned elements.
 */
export function getAlignedX(pageWidth, elementWidth, align = 'center', margin = FLOW_MARGIN_X) {
  const pw = Number(pageWidth) || 595;
  const ew = Number(elementWidth) || 0;
  if (align === 'left') return Math.max(0, Math.min(margin, pw - ew));
  if (align === 'right') return Math.max(0, pw - margin - ew);
  return Math.max(0, (pw - ew) / 2);
}

/**
 * Finds the next non-overlapping Y coordinate below existing elements on a page
 * for inserting photos cleanly into the document flow.
 */
export function getNextFlowY(elements, pageHeight, itemHeight, gap = FLOW_GAP) {
  const ph = Number(pageHeight) || 842;
  if (!elements || elements.length === 0) {
    return Math.min(FLOW_TOP_Y, Math.max(16, ph - itemHeight - 24));
  }
  let maxBottom = FLOW_TOP_Y - gap;
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const bottom = (Number(el.y) || 0) + estimateElementHeight(el);
    if (bottom > maxBottom) maxBottom = bottom;
  }
  const candidate = maxBottom + gap;
  // Keep inside the page bottom edge with a small margin
  if (candidate + itemHeight > ph - 24) {
    return Math.max(24, Math.min(ph - itemHeight - 24, ph * 0.35));
  }
  return candidate;
}
