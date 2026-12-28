import { getFontById } from './fonts.js';

/**
 * Load an image from a data URL for lightweight thumbnail compositing.
 */
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Render a compact JPEG preview (data URL) of a project's first page,
 * including lightweight overlays for cover boxes, pasted images, and text annotations.
 * Safe and non-throwing: returns null if rendering fails.
 */
export async function generateProjectPreview(
  pdfDoc,
  firstPageDesc,
  elementsOnFirstPage = [],
  defaultSize = { width: 595, height: 842 }
) {
  if (typeof document === 'undefined') return null;

  try {
    const targetWidth = 280;
    const isBlank = !firstPageDesc || firstPageDesc.sourcePageNumber == null;
    const pageW = firstPageDesc?.width || defaultSize?.width || 595;
    const pageH = firstPageDesc?.height || defaultSize?.height || 842;

    const canvas = document.createElement('canvas');
    let scale = targetWidth / pageW;
    let width = Math.max(1, Math.round(pageW * scale));
    let height = Math.max(1, Math.round(pageH * scale));
    // Guard against unusually tall pages blowing up thumbnail size
    if (height > 440) {
      scale = 440 / pageH;
      width = Math.max(1, Math.round(pageW * scale));
      height = 440;
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    if (!isBlank && pdfDoc) {
      const page = await pdfDoc.getPage(firstPageDesc.sourcePageNumber);
      const vp = page.getViewport({ scale: 1 });
      const renderScale = width / vp.width;
      const viewport = page.getViewport({ scale: renderScale });
      if (Math.abs(viewport.height - height) > 2) {
        height = Math.max(1, Math.round(viewport.height));
        canvas.height = height;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
      }
      scale = renderScale;
      await page.render({ canvasContext: ctx, viewport }).promise;
    }

    // Composite lightweight annotations on page 1 so previews reflect saved edits
    if (Array.isArray(elementsOnFirstPage) && elementsOnFirstPage.length > 0) {
      for (const el of elementsOnFirstPage) {
        if (!el) continue;
        if (el.type === 'cover') {
          ctx.save();
          ctx.fillStyle = el.color || '#FFFFFF';
          ctx.fillRect(
            (el.x || 0) * scale,
            (el.y || 0) * scale,
            (el.width || 0) * scale,
            (el.height || 0) * scale
          );
          ctx.restore();
        } else if (el.type === 'image' && el.src) {
          try {
            const img = await loadImage(el.src);
            ctx.save();
            ctx.globalAlpha = typeof el.opacity === 'number' ? el.opacity : 1;
            ctx.drawImage(
              img,
              (el.x || 0) * scale,
              (el.y || 0) * scale,
              (el.width || 0) * scale,
              (el.height || 0) * scale
            );
            ctx.restore();
          } catch {
            // Skip unreadable image overlay
          }
        } else if (el.type === 'text' && el.text) {
          ctx.save();
          const fontMeta = getFontById(el.fontId);
          const fontSizePx = Math.max(3, (el.fontSize || 18) * scale);
          const weight = el.bold ? '700' : '400';
          const style = el.italic ? 'italic' : 'normal';
          const family = fontMeta?.family ? `'${fontMeta.family}', sans-serif` : 'sans-serif';
          ctx.font = `${style} ${weight} ${fontSizePx}px ${family}`;
          ctx.fillStyle = el.color || '#111111';
          ctx.textBaseline = 'top';
          const lineHeight = fontSizePx * 1.3;
          const x = ((el.x || 0) + 4) * scale;
          const maxW = Math.max(12, ((el.width || 200) - 8) * scale);
          let y = ((el.y || 0) + 2) * scale;
          const rawLines = String(el.text).split('\n').slice(0, 18);
          for (const rawLine of rawLines) {
            const words = rawLine.split(/\s+/);
            let line = '';
            for (const word of words) {
              const test = line ? `${line} ${word}` : word;
              if (ctx.measureText(test).width > maxW && line) {
                ctx.fillText(line, x, y);
                y += lineHeight;
                line = word;
                if (y > height) break;
              } else {
                line = test;
              }
            }
            if (line && y <= height) {
              ctx.fillText(line, x, y);
              y += lineHeight;
            }
            if (y > height) break;
          }
          ctx.restore();
        }
      }
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    // Release backing store immediately
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
  } catch {
    return null;
  }
}
