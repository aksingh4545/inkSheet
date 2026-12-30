import { PDFDocument, rgb, degrees, StandardFonts, LineCapStyle } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { getFontById } from './fonts.js';
import { computeEffectiveLayout } from './layoutUtils.js';
import { buildStyledSegments, getBaseTextStyle, hasInlineRuns } from './richTextUtils.js';

function hexToRgb(hex) {
  const clean = (hex || '#111111').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const num = parseInt(full, 16);
  return rgb(
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255
  );
}

/**
 * Convert a visual-page anchor + size (origin top-left, y down)
 * into pdf-lib page coordinates (origin bottom-left of box, y up)
 * accounting for CropBox offset and page rotation (0, 90, 180, 270).
 */
function visualRectToPdf(vx, vy, vw, vh, box, rotationDeg) {
  const rot = ((rotationDeg % 360) + 360) % 360;
  const { x: bx, y: by, width: bw, height: bh } = box;

  if (rot === 90) {
    // Anchor at visual bottom-left (vx, vy + vh)
    return {
      x: bx + vy + vh,
      y: by + vx,
      rotate: degrees(90),
    };
  }
  if (rot === 180) {
    return {
      x: bx + bw - vx,
      y: by + vy + vh,
      rotate: degrees(180),
    };
  }
  if (rot === 270) {
    return {
      x: bx + bw - vy - vh,
      y: by + bh - vx,
      rotate: degrees(270),
    };
  }
  // 0 degrees
  return {
    x: bx + vx,
    y: by + bh - vy - vh,
    rotate: degrees(0),
  };
}

function visualPointToPdf(vx, vy, box, rotationDeg) {
  return visualRectToPdf(vx, vy, 0, 0, box, rotationDeg);
}

async function fetchFontBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load font: ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Checks whether every printable character in text can be encoded by pdfFont.
 */
function canFontEncode(pdfFont, text) {
  try {
    const clean = text.replace(/\r/g, '').replace(/\n/g, '');
    if (!clean) return true;
    pdfFont.encodeText(clean);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sanitize smart punctuation ONLY as a fallback when a font lacks those glyphs.
 */
function replaceUnsupportedPunctuation(text) {
  return text
    .replace(/\u2018|\u2019|\u2032/g, "'")
    .replace(/\u201C|\u201D|\u2033/g, '"')
    .replace(/\u2013/g, '-')
    .replace(/\u2014/g, '--')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/\u200B/g, '');
}

/**
 * Wraps text into visual lines matching the box width.
 */
function wrapText(text, maxWidth, measureFn) {
  const paragraphs = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const lines = [];

  for (const para of paragraphs) {
    if (para === '') {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';

    for (const token of words) {
      const candidate = current + token;
      if (measureFn(candidate) <= maxWidth || current === '') {
        // If a single long word exceeds maxWidth, break it character by character
        if (current === '' && measureFn(token) > maxWidth) {
          let chunk = '';
          for (const ch of Array.from(token)) {
            if (chunk && measureFn(chunk + ch) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = candidate;
        }
      } else {
        lines.push(current.replace(/\s+$/, ''));
        current = token.replace(/^\s+/, '');
      }
    }
    lines.push(current.replace(/\s+$/, ''));
  }

  return lines;
}

/**
 * Splits styled segments into wrapped visual lines while preserving per-run bold/italic/color/highlight.
 */
function wrapStyledSegments(segments, maxWidth, measureFn) {
  const lines = [[]];
  let lineWidth = 0;

  // Tokenize into newline, whitespace, and word pieces preserving style
  const tokens = [];
  for (const seg of segments) {
    const parts = seg.text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/(\n|\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (part === '\n') {
        tokens.push({ isNewline: true });
      } else {
        tokens.push({
          text: part,
          isSpace: /^\s+$/.test(part),
          bold: seg.bold,
          italic: seg.italic,
          color: seg.color,
          highlight: seg.highlight,
        });
      }
    }
  }

  const pushToken = (tok) => {
    const cur = lines[lines.length - 1];
    const w = measureFn(tok.text, tok);
    cur.push({ ...tok, width: w });
    lineWidth += w;
  };

  for (const tok of tokens) {
    if (tok.isNewline) {
      lines.push([]);
      lineWidth = 0;
      continue;
    }

    const tokW = measureFn(tok.text, tok);
    if (lineWidth + tokW <= maxWidth || lines[lines.length - 1].length === 0) {
      if (lines[lines.length - 1].length === 0 && tokW > maxWidth && !tok.isSpace) {
        // Break overly long word character by character
        let chunk = '';
        for (const ch of Array.from(tok.text)) {
          const test = chunk + ch;
          if (chunk && measureFn(test, tok) > maxWidth) {
            pushToken({ ...tok, text: chunk });
            lines.push([]);
            lineWidth = 0;
            chunk = ch;
          } else {
            chunk = test;
          }
        }
        if (chunk) pushToken({ ...tok, text: chunk });
      } else {
        pushToken(tok);
      }
    } else if (tok.isSpace) {
      // Wrap trailing whitespace cleanly onto next line start dropped
      lines.push([]);
      lineWidth = 0;
    } else {
      // Trim trailing whitespace from previous line
      const prevLine = lines[lines.length - 1];
      while (prevLine.length > 0 && prevLine[prevLine.length - 1].isSpace) {
        lineWidth -= prevLine.pop().width;
      }
      lines.push([]);
      lineWidth = 0;
      if (tokW > maxWidth) {
        let chunk = '';
        for (const ch of Array.from(tok.text)) {
          const test = chunk + ch;
          if (chunk && measureFn(test, tok) > maxWidth) {
            pushToken({ ...tok, text: chunk });
            lines.push([]);
            lineWidth = 0;
            chunk = ch;
          } else {
            chunk = test;
          }
        }
        if (chunk) pushToken({ ...tok, text: chunk });
      } else {
        pushToken(tok);
      }
    }
  }

  return lines;
}

/**
 * Renders a text element onto a high-DPI transparent canvas PNG.
 * Used seamlessly for inline rich runs (bold/italic/color/highlight), faux-bold/faux-italic,
 * or non-Latin/emoji text so PDF export matches the editor pixel-for-pixel.
 */
async function rasterizeTextElement(el, fontMeta, scale = 3) {
  const padX = 4;
  const padY = 2;
  const fontSize = el.fontSize || 20;
  const lineHeight = fontSize * (fontMeta.lineHeight || 1.25);
  const fallbackFamily = fontMeta.id === 'my-handwriting' ? ', "Caveat"' : '';
  const buildCssFont = (bold, italic) => {
    const weight = bold ? '700' : '400';
    const style = italic ? 'italic' : 'normal';
    return `${style} ${weight} ${fontSize}px "${fontMeta.family}"${fallbackFamily}, sans-serif`;
  };

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  const measureSeg = (text, seg) => {
    mctx.font = buildCssFont(seg.bold, seg.italic);
    return mctx.measureText(text).width;
  };

  const contentWidth = Math.max(20, el.width - padX * 2);
  const baseStyle = getBaseTextStyle(el);
  const segments = buildStyledSegments(el.text || '', baseStyle, el.runs);
  const styledLines = wrapStyledSegments(segments, contentWidth, measureSeg);
  const totalHeight = Math.max(lineHeight, styledLines.length * lineHeight) + padY * 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(el.width * scale);
  canvas.height = Math.ceil(totalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const align = el.align || 'left';
  const verticalNudge = (lineHeight - fontSize) * 0.45;
  const highlightTopOffset = Math.max(0, (lineHeight - fontSize * 1.15) * 0.35);
  const highlightH = Math.min(lineHeight, fontSize * 1.18);

  styledLines.forEach((lineTokens, idx) => {
    if (!lineTokens.length) return;
    const totalW = lineTokens.reduce((sum, t) => sum + t.width, 0);
    let startX = padX;
    if (align === 'center') startX = (el.width - totalW) / 2;
    else if (align === 'right') startX = el.width - padX - totalW;

    const lineY = padY + idx * lineHeight;

    // Pass 1: Draw semi-transparent highlights behind text
    let hx = startX;
    for (const tok of lineTokens) {
      if (tok.highlight && tok.width > 0) {
        ctx.fillStyle = tok.highlight;
        ctx.fillRect(hx, lineY + highlightTopOffset, tok.width, highlightH);
      }
      hx += tok.width;
    }

    // Pass 2: Draw text runs with exact per-span bold/italic/color
    let tx = startX;
    for (const tok of lineTokens) {
      ctx.font = buildCssFont(tok.bold, tok.italic);
      ctx.fillStyle = tok.color || baseStyle.color;
      ctx.fillText(tok.text, tx, lineY + verticalNudge);
      tx += tok.width;
    }
  });

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, width: el.width, height: totalHeight };
}

/**
 * Converts any image data URL (PNG, JPEG, WebP, GIF, SVG) into embeddable PNG or JPEG bytes.
 */
async function prepareImageBytes(dataUrl) {
  const isJpeg = /^data:image\/jpe?g/i.test(dataUrl);
  const isPng = /^data:image\/png/i.test(dataUrl);

  if (isJpeg || isPng) {
    const base64 = dataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, kind: isJpeg ? 'jpeg' : 'png' };
  }

  // Convert WebP / GIF / SVG / BMP to crisp PNG via offscreen canvas
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 400;
  canvas.height = img.naturalHeight || 400;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'png' };
}

export async function createBlankPdfBytes() {
  const pdfDoc = await PDFDocument.create();
  // Standard A4 portrait in points (595.28 x 841.89)
  pdfDoc.addPage([595.28, 841.89]);
  return await pdfDoc.save();
}

export async function exportEditedPdf(sourceBytes, pagesSpec, elementsByPage) {
  const srcDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
  const srcPageCount = srcDoc.getPageCount();

  // Backwards-compatible fallback if called with only (sourceBytes, elementsByPage)
  const isLegacyCall = !Array.isArray(pagesSpec);
  const effectivePages = isLegacyCall
    ? Array.from({ length: srcPageCount }, (_, i) => ({
        id: i + 1,
        kind: 'source',
        sourcePageNumber: i + 1,
      }))
    : pagesSpec;
  const effectiveElementsByPage = isLegacyCall ? pagesSpec : elementsByPage || {};

  // Build output document non-destructively (never mutating sourceBytes)
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const sourceIndicesToCopy = [];
  const sourceCopyMap = new Map();
  for (const p of effectivePages) {
    if (p.kind === 'source' && p.sourcePageNumber >= 1 && p.sourcePageNumber <= srcPageCount) {
      const idx = p.sourcePageNumber - 1;
      sourceCopyMap.set(p.id, sourceIndicesToCopy.length);
      sourceIndicesToCopy.push(idx);
    }
  }

  const copiedPages =
    sourceIndicesToCopy.length > 0
      ? await pdfDoc.copyPages(srcDoc, sourceIndicesToCopy)
      : [];

  for (const p of effectivePages) {
    if (p.kind === 'blank') {
      pdfDoc.addPage([p.width || 595.28, p.height || 841.89]);
    } else if (sourceCopyMap.has(p.id)) {
      pdfDoc.addPage(copiedPages[sourceCopyMap.get(p.id)]);
    }
  }

  const fontCache = new Map();
  const imageCache = new Map();

  async function getEmbeddedFont(fontMeta, bold, italic) {
    let url = fontMeta.file;
    let isExactStyle = true;

    if (bold && fontMeta.boldFile) {
      url = fontMeta.boldFile;
    } else if (bold && !fontMeta.boldFile) {
      isExactStyle = false;
    }

    if (italic && fontMeta.italicFile) {
      url = fontMeta.italicFile;
    } else if (italic && !fontMeta.italicFile) {
      isExactStyle = false;
    }

    if (!fontCache.has(url)) {
      try {
        const bytes = await fetchFontBytes(url);
        const embedded = await pdfDoc.embedFont(bytes, { subset: true });
        fontCache.set(url, embedded);
      } catch {
        const fallback = await pdfDoc.embedFont(StandardFonts.Helvetica);
        fontCache.set(url, fallback);
      }
    }
    return { font: fontCache.get(url), isExactStyle };
  }

  const pages = pdfDoc.getPages();

  for (let i = 0; i < effectivePages.length; i++) {
    const pageDescriptor = effectivePages[i];
    const elements = effectiveElementsByPage[pageDescriptor.id];
    if (!elements || elements.length === 0) continue;

    const page = pages[i];
    if (!page) continue;
    const cropBox = page.getCropBox() || page.getMediaBox();
    const rotationDeg = page.getRotation().angle || 0;
    const layout = computeEffectiveLayout(elements);

    for (const el of elements) {
      const renderY = layout.byId[el.id]?.effectiveY ?? el.y;

      if (el.type === 'cover') {
        const pos = visualRectToPdf(el.x, renderY, el.width, el.height, cropBox, rotationDeg);
        page.drawRectangle({
          x: pos.x,
          y: pos.y,
          width: el.width,
          height: el.height,
          rotate: pos.rotate,
          color: hexToRgb(el.color || '#FFFFFF'),
        });
        continue;
      }

      if (el.type === 'image') {
        let embeddedImg = imageCache.get(el.src);
        if (!embeddedImg) {
          const { bytes, kind } = await prepareImageBytes(el.src);
          embeddedImg =
            kind === 'jpeg' ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes);
          imageCache.set(el.src, embeddedImg);
        }
        const pos = visualRectToPdf(el.x, renderY, el.width, el.height, cropBox, rotationDeg);
        page.drawImage(embeddedImg, {
          x: pos.x,
          y: pos.y,
          width: el.width,
          height: el.height,
          rotate: pos.rotate,
          opacity: el.opacity ?? 1,
        });
        continue;
      }

      if (el.type === 'drawing') {
        const pts = Array.isArray(el.points) ? el.points : [];
        if (pts.length === 0) continue;
        const vbW = el.viewBoxW || el.width || 1;
        const vbH = el.viewBoxH || el.height || 1;
        const sx = vbW > 0 ? (el.width || vbW) / vbW : 1;
        const sy = vbH > 0 ? (el.height || vbH) / vbH : 1;
        const strokeScale = (sx + sy) / 2;
        const color = hexToRgb(el.color || '#111111');
        const thickness = Math.max(0.5, (el.strokeWidth || 2.5) * strokeScale);
        const opacity = el.opacity ?? 1;

        if (pts.length === 1) {
          const pos = visualPointToPdf(
            el.x + pts[0].x * sx,
            renderY + pts[0].y * sy,
            cropBox,
            rotationDeg
          );
          page.drawCircle({
            x: pos.x,
            y: pos.y,
            size: thickness / 2,
            color,
            opacity,
          });
          continue;
        }

        for (let k = 0; k < pts.length - 1; k++) {
          const p1 = visualPointToPdf(
            el.x + pts[k].x * sx,
            renderY + pts[k].y * sy,
            cropBox,
            rotationDeg
          );
          const p2 = visualPointToPdf(
            el.x + pts[k + 1].x * sx,
            renderY + pts[k + 1].y * sy,
            cropBox,
            rotationDeg
          );
          page.drawLine({
            start: { x: p1.x, y: p1.y },
            end: { x: p2.x, y: p2.y },
            thickness,
            color,
            opacity,
            lineCap: LineCapStyle.Round,
          });
        }
        continue;
      }

      if (el.type === 'text') {
        const rawText = (el.text || '').replace(/\r\n/g, '\n');
        if (!rawText.trim()) continue;

        const fontMeta = getFontById(el.fontId);
        const usesRichRuns = hasInlineRuns(el.runs);
        const { font, isExactStyle } = await getEmbeddedFont(fontMeta, el.bold, el.italic);

        let textToDraw = rawText;
        let canVector = !usesRichRuns && isExactStyle && canFontEncode(font, textToDraw);
        if (!canVector && !usesRichRuns && isExactStyle) {
          const cleaned = replaceUnsupportedPunctuation(rawText);
          if (canFontEncode(font, cleaned)) {
            textToDraw = cleaned;
            canVector = true;
          }
        }

        if (!canVector) {
          // Seamless raster path for inline styles (bold/color/highlight), faux styles, or special glyphs
          const { bytes, width, height } = await rasterizeTextElement(el, fontMeta, 3);
          const png = await pdfDoc.embedPng(bytes);
          const pos = visualRectToPdf(el.x, renderY, width, height, cropBox, rotationDeg);
          page.drawImage(png, {
            x: pos.x,
            y: pos.y,
            width,
            height,
            rotate: pos.rotate,
          });
          continue;
        }

        const padX = 4;
        const padY = 2;
        const fontSize = el.fontSize || 20;
        const lineHeight = fontSize * (fontMeta.lineHeight || 1.25);
        const contentWidth = Math.max(20, el.width - padX * 2);
        const lines = wrapText(textToDraw, contentWidth, (s) =>
          font.widthOfTextAtSize(s, fontSize)
        );
        const color = hexToRgb(el.color || '#111111');
        const align = el.align || 'left';
        const ascent = font.heightAtSize(fontSize, { descender: false });
        const topOffset = (lineHeight - fontSize) * 0.45 + ascent * 0.86;

        lines.forEach((line, lineIdx) => {
          if (!line) return;
          const lineW = font.widthOfTextAtSize(line, fontSize);
          let vx = el.x + padX;
          if (align === 'center') vx = el.x + (el.width - lineW) / 2;
          else if (align === 'right') vx = el.x + el.width - padX - lineW;

          const baselineVy = renderY + padY + lineIdx * lineHeight + topOffset;
          const pos = visualPointToPdf(vx, baselineVy, cropBox, rotationDeg);

          page.drawText(line, {
            x: pos.x,
            y: pos.y,
            size: fontSize,
            font,
            color,
            rotate: pos.rotate,
          });
        });
      }
    }
  }

  return await pdfDoc.save();
}
