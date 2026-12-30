import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Lock } from 'lucide-react';
import { getFontById } from '../fonts.js';
import { clampSpace, computeEffectiveLayout } from '../layoutUtils.js';
import {
  adjustRunsForTextChange,
  buildStyledSegments,
  getBaseTextStyle,
  handleListEnter,
  hasInlineRuns,
} from '../richTextUtils.js';

const MAX_CANVAS_PIXELS = 12_000_000; // Cap per-page backing store (~48MB RGBA) to prevent memory hangs at high zoom

function buildSmoothSvgPath(points) {
  if (!Array.isArray(points) || points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x.toFixed(2)} ${p.y.toFixed(2)} L ${(p.x + 0.01).toFixed(2)} ${p.y.toFixed(2)}`;
  }
  if (points.length === 2) {
    return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)} ${points[1].y.toFixed(2)}`;
  }
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  return d;
}

const SpacingControls = memo(function SpacingControls({
  spaceBefore,
  spaceAfter,
  zoom,
  onAdjustSpace,
}) {
  return (
    <>
      {spaceBefore > 0 && (
        <div
          className="space-guide space-guide-before"
          style={{
            height: Math.max(8, spaceBefore * zoom),
            top: -Math.max(8, spaceBefore * zoom) - 2,
          }}
        >
          <span>+{spaceBefore} pt</span>
        </div>
      )}
      {spaceAfter > 0 && (
        <div
          className="space-guide space-guide-after"
          style={{
            height: Math.max(8, spaceAfter * zoom),
            bottom: -Math.max(8, spaceAfter * zoom) - 2,
          }}
        >
          <span>+{spaceAfter} pt</span>
        </div>
      )}
      <button
        type="button"
        className="space-trigger space-trigger-before"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onAdjustSpace('spaceBefore', e.shiftKey ? -16 : 16);
        }}
        title="Add 16 pt space before (Shift+click to reduce)"
      >
        + Before
      </button>
      <button
        type="button"
        className="space-trigger space-trigger-after"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onAdjustSpace('spaceAfter', e.shiftKey ? -16 : 16);
        }}
        title="Add 16 pt space after (Shift+click to reduce)"
      >
        + After
      </button>
    </>
  );
});

const TextItem = memo(function TextItem({
  el,
  effectiveY,
  spaceBefore,
  spaceAfter,
  zoom,
  isSelected,
  isEditing,
  onSelect,
  onStartEdit,
  onStopEdit,
  onUpdate,
  onCommitHistory,
  onDragStart,
  onResizeStart,
  onAdjustSpace,
  onTextSelectionChange,
  typingStyleRef,
  pendingSelection,
  onConsumePendingSelection,
}) {
  const textareaRef = useRef(null);
  const richLayerRef = useRef(null);
  const fontMeta = getFontById(el.fontId);
  const lineHeight = el.fontSize * (fontMeta.lineHeight || 1.25);
  const [boxHeight, setBoxHeight] = useState(lineHeight + 4);
  const isLocked = Boolean(el.locked);
  const useRichLayer = hasInlineRuns(el.runs) && (el.text || '').length > 0;
  const fontFamilyCss =
    fontMeta.id === 'my-handwriting'
      ? `"${fontMeta.family}", "Caveat", sans-serif`
      : `"${fontMeta.family}", sans-serif`;

  const richSegments = useMemo(() => {
    if (!useRichLayer) return null;
    return buildStyledSegments(el.text || '', getBaseTextStyle(el), el.runs);
  }, [useRichLayer, el.text, el.bold, el.italic, el.color, el.runs]);

  const emitSelection = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta || !isEditing) return;
    onTextSelectionChange?.({
      elementId: el.id,
      start: ta.selectionStart ?? 0,
      end: ta.selectionEnd ?? 0,
    });
  }, [el.id, isEditing, onTextSelectionChange]);

  // Auto-fit textarea height cleanly to match both textarea and rich mirror layer
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const richH = richLayerRef.current?.scrollHeight || 0;
    const nextH = Math.max(lineHeight + 4, ta.scrollHeight, richH);
    ta.style.height = `${nextH}px`;
    setBoxHeight(nextH);
  }, [el.text, el.fontSize, el.fontId, el.width, el.bold, el.italic, el.runs, lineHeight, useRichLayer]);

  // Focus when entering edit mode
  useEffect(() => {
    if (isEditing && textareaRef.current && !isLocked) {
      const ta = textareaRef.current;
      ta.focus();
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
      onTextSelectionChange?.({ elementId: el.id, start: len, end: len });
    }
  }, [isEditing, isLocked, el.id, onTextSelectionChange]);

  // Restore selection/caret after toolbar formatting or list toggling
  useEffect(() => {
    if (!pendingSelection || pendingSelection.elementId !== el.id) return;
    const ta = textareaRef.current;
    if (ta && isEditing) {
      requestAnimationFrame(() => {
        ta.focus();
        const max = ta.value.length;
        const s = Math.max(0, Math.min(max, pendingSelection.start ?? 0));
        const e = Math.max(s, Math.min(max, pendingSelection.end ?? s));
        ta.setSelectionRange(s, e);
        onTextSelectionChange?.({ elementId: el.id, start: s, end: e });
      });
    }
    onConsumePendingSelection?.(pendingSelection.seq);
  }, [pendingSelection, el.id, isEditing, onConsumePendingSelection, onTextSelectionChange]);

  const handlePaste = (e) => {
    if (isLocked) return;
    // Allow pasting an image onto the page even if focused inside a text box
    const items = Array.from(e.clipboardData?.items || []);
    const hasText = items.some((it) => it.type === 'text/plain');
    const hasImage = items.some((it) => it.type.startsWith('image/'));
    if (hasImage && !hasText) {
      return; // Bubble to global paste handler
    }
    // Force plain-text paste so copied text inherits the chosen handwriting/document font cleanly!
    e.preventDefault();
    e.stopPropagation();
    const plain = e.clipboardData.getData('text/plain');
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? el.text.length;
    const end = ta.selectionEnd ?? el.text.length;
    const nextText = el.text.slice(0, start) + plain + el.text.slice(end);
    const activeTypingStyle =
      typingStyleRef?.current?.elementId === el.id ? typingStyleRef.current.style : null;
    const nextRuns = adjustRunsForTextChange(el.text, nextText, el.runs, activeTypingStyle);
    const patch = { text: nextText };
    if (hasInlineRuns(el.runs) || hasInlineRuns(nextRuns)) patch.runs = nextRuns;
    onUpdate(el.id, patch);
    requestAnimationFrame(() => {
      const nextPos = start + plain.length;
      ta.selectionStart = ta.selectionEnd = nextPos;
      onTextSelectionChange?.({ elementId: el.id, start: nextPos, end: nextPos });
    });
  };

  const sharedTypographyStyle = {
    fontFamily: fontFamilyCss,
    fontSize: `${el.fontSize}px`,
    lineHeight: `${lineHeight}px`,
    fontWeight: el.bold ? 700 : 400,
    fontStyle: el.italic ? 'italic' : 'normal',
    textAlign: el.align || 'left',
  };

  return (
    <div
      className={`canvas-item text-item ${isSelected ? 'selected' : ''} ${isEditing && !isLocked ? 'editing' : ''} ${isLocked ? 'locked' : ''}`}
      style={{
        left: el.x * zoom,
        top: effectiveY * zoom,
        width: el.width * zoom,
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (isEditing && !isLocked) return;
        onSelect(el.id);
        if (!isLocked) {
          onDragStart(e, el);
        }
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!isLocked) {
          onStartEdit(el.id);
        }
      }}
    >
      <div
        className="text-scale-box"
        style={{
          width: el.width,
          transform: `scale(${zoom})`,
          transformOrigin: 'top left',
        }}
      >
        {useRichLayer && richSegments && (
          <div
            ref={richLayerRef}
            className="text-rich-layer"
            aria-hidden="true"
            style={sharedTypographyStyle}
          >
            {richSegments.map((seg, idx) => (
              <span
                key={idx}
                className={seg.highlight ? 'rich-highlight' : undefined}
                style={{
                  fontWeight: seg.bold ? 700 : 400,
                  fontStyle: seg.italic ? 'italic' : 'normal',
                  color: seg.color || el.color || '#111111',
                  backgroundColor: seg.highlight || undefined,
                }}
              >
                {seg.text}
              </span>
            ))}
            {(el.text || '').endsWith('\n') ? '\u200b' : null}
          </div>
        )}
        <textarea
          ref={textareaRef}
          className={`pdf-textarea ${useRichLayer ? 'has-rich-layer' : ''}`}
          value={el.text}
          readOnly={!isEditing || isLocked}
          placeholder="Type or paste text…"
          rows={1}
          spellCheck={false}
          onChange={(e) => {
            if (isLocked) return;
            const nextText = e.target.value;
            const activeTypingStyle =
              typingStyleRef?.current?.elementId === el.id ? typingStyleRef.current.style : null;
            const nextRuns = adjustRunsForTextChange(el.text, nextText, el.runs, activeTypingStyle);
            const patch = { text: nextText };
            if (hasInlineRuns(el.runs) || hasInlineRuns(nextRuns)) patch.runs = nextRuns;
            onUpdate(el.id, patch);
            emitSelection();
          }}
          onPaste={handlePaste}
          onSelect={emitSelection}
          onKeyUp={emitSelection}
          onMouseUp={emitSelection}
          onFocus={emitSelection}
          onBlur={() => {
            if (isEditing) {
              onStopEdit();
              onCommitHistory();
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onStopEdit();
              onCommitHistory();
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && isEditing && !isLocked) {
              const ta = textareaRef.current;
              if (!ta) return;
              const listResult = handleListEnter(
                el.text,
                el.runs,
                ta.selectionStart,
                ta.selectionEnd
              );
              if (listResult) {
                e.preventDefault();
                const patch = { text: listResult.text };
                if (hasInlineRuns(el.runs) || hasInlineRuns(listResult.runs)) {
                  patch.runs = listResult.runs;
                }
                onUpdate(el.id, patch);
                requestAnimationFrame(() => {
                  ta.selectionStart = ta.selectionEnd = listResult.caret;
                  onTextSelectionChange?.({
                    elementId: el.id,
                    start: listResult.caret,
                    end: listResult.caret,
                  });
                });
              }
            }
          }}
          style={{
            ...sharedTypographyStyle,
            color: useRichLayer ? 'transparent' : (el.color || '#111111'),
            caretColor: el.color || '#111111',
            pointerEvents: isEditing && !isLocked ? 'auto' : 'none',
          }}
        />
      </div>

      {/* Height spacer so the selection border wraps the scaled text box cleanly */}
      <div
        className="text-spacer"
        style={{
          height: boxHeight * zoom,
        }}
      />

      {isLocked && (
        <span
          className="image-lock-badge"
          aria-label="Locked text block"
          title="Locked — click Unlock in toolbar to move, edit, resize, or delete"
        >
          <Lock size={11} strokeWidth={2.2} />
        </span>
      )}

      {isSelected && !isLocked && (
        <>
          <div
            className="resize-handle handle-e"
            onMouseDown={(e) => {
              e.stopPropagation();
              onResizeStart(e, el, 'e');
            }}
            title="Drag to resize width"
          />
          <div
            className="resize-handle handle-w"
            onMouseDown={(e) => {
              e.stopPropagation();
              onResizeStart(e, el, 'w');
            }}
            title="Drag to resize width"
          />
          {!isEditing && (
            <SpacingControls
              spaceBefore={spaceBefore}
              spaceAfter={spaceAfter}
              zoom={zoom}
              onAdjustSpace={(key, delta) => onAdjustSpace(el.id, key, delta)}
            />
          )}
        </>
      )}
    </div>
  );
});

const PdfPage = memo(function PdfPage({
  pageId,
  pdfDoc,
  pageNumber,
  sourcePageNumber,
  defaultPageSize,
  zoom,
  tool,
  elements,
  selectedId,
  editingId,
  onSelectElement,
  onStartEdit,
  onStopEdit,
  onUpdateElement,
  onCommitHistory,
  onAddTextAt,
  onAddCoverAt,
  onAddDrawing,
  penSettings,
  onDropImage,
  onDropComplete,
  onRegisterPageRef,
  onTextSelectionChange,
  typingStyleRef,
  pendingTextSelection,
  onConsumePendingSelection,
}) {
  const isBlankPage = sourcePageNumber == null;
  const layout = useMemo(() => computeEffectiveLayout(elements), [elements]);
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const canvasRef = useRef(null);
  const pageContainerRef = useRef(null);
  const pageProxyRef = useRef(null);
  const hasRenderedRef = useRef(false);
  const [size, setSize] = useState(
    () => defaultPageSize || { width: 595, height: 842 }
  );
  const [isNearView, setIsNearView] = useState(pageNumber <= 2);
  const [isInView, setIsInView] = useState(pageNumber <= 1);
  const [isDragOver, setIsDragOver] = useState(false);

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const onUpdateElementRef = useRef(onUpdateElement);
  onUpdateElementRef.current = onUpdateElement;
  const penSettingsRef = useRef(penSettings);
  penSettingsRef.current = penSettings;
  const onAddDrawingRef = useRef(onAddDrawing);
  onAddDrawingRef.current = onAddDrawing;
  const livePathRef = useRef(null);

  // Reset cached page proxy when document or source page changes
  useEffect(() => {
    pageProxyRef.current = null;
    hasRenderedRef.current = false;
    if (defaultPageSize) {
      setSize(defaultPageSize);
    }
  }, [pdfDoc, sourcePageNumber, defaultPageSize]);

  // Virtualize PDF canvas rendering: render visible pages first, prefetch nearby pages gently
  useEffect(() => {
    const node = pageContainerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsNearView(true);
      setIsInView(true);
      return;
    }
    const nearObserver = new IntersectionObserver(
      (entries) => {
        setIsNearView(!!entries[0]?.isIntersecting);
      },
      { rootMargin: '550px 0px' }
    );
    const viewObserver = new IntersectionObserver(
      (entries) => {
        setIsInView(!!entries[0]?.isIntersecting);
      },
      { rootMargin: '80px 0px' }
    );
    nearObserver.observe(node);
    viewObserver.observe(node);
    return () => {
      nearObserver.disconnect();
      viewObserver.disconnect();
    };
  }, []);

  // Release GPU/RAM for canvases scrolled far out of view
  useEffect(() => {
    if (isNearView) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.width > 0) {
      canvas.width = 0;
      canvas.height = 0;
      hasRenderedRef.current = false;
    }
  }, [isNearView]);

  // Render PDF page with double buffering (zero white flash on zoom), capped pixels, & rapid-zoom debounce
  useEffect(() => {
    if (isBlankPage) {
      const canvas = canvasRef.current;
      if (canvas && canvas.width > 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
      hasRenderedRef.current = true;
      return;
    }
    if (!isNearView) return;
    let cancelled = false;
    let renderTask = null;
    let debounceTimer = null;

    async function render() {
      let page = pageProxyRef.current;
      if (!page) {
        page = await pdfDoc.getPage(sourcePageNumber);
        if (cancelled) return;
        pageProxyRef.current = page;
        const baseViewport = page.getViewport({ scale: 1 });
        setSize((prev) =>
          Math.abs(prev.width - baseViewport.width) < 0.5 &&
          Math.abs(prev.height - baseViewport.height) < 0.5
            ? prev
            : { width: baseViewport.width, height: baseViewport.height }
        );
      }

      const viewport = page.getViewport({ scale: zoom });
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rawPixels = viewport.width * viewport.height * dpr * dpr;
      if (rawPixels > MAX_CANVAS_PIXELS) {
        dpr *= Math.sqrt(MAX_CANVAS_PIXELS / rawPixels);
      }
      const targetW = Math.max(1, Math.floor(viewport.width * dpr));
      const targetH = Math.max(1, Math.floor(viewport.height * dpr));

      const canvas = canvasRef.current;
      if (!canvas) return;

      // Render to offscreen canvas first so existing page pixels stay crisp with no white flicker
      const offscreen = document.createElement('canvas');
      offscreen.width = targetW;
      offscreen.height = targetH;
      const offCtx = offscreen.getContext('2d', { alpha: false });
      offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      offCtx.fillStyle = '#FFFFFF';
      offCtx.fillRect(0, 0, viewport.width, viewport.height);

      renderTask = page.render({ canvasContext: offCtx, viewport });
      try {
        await renderTask.promise;
        if (cancelled) return;
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.drawImage(offscreen, 0, 0);
        hasRenderedRef.current = true;
      } catch {
        // Cancelled when zoom changes or page scrolls far away
      } finally {
        offscreen.width = 0;
        offscreen.height = 0;
      }
    }

    if (!hasRenderedRef.current) {
      if (isInView) {
        render();
      } else {
        // Let visible pages render first before prefetching adjacent pages
        debounceTimer = setTimeout(render, 120);
      }
    } else {
      // Smoothly scale existing canvas via CSS during rapid Ctrl+Wheel, then snap crisp
      debounceTimer = setTimeout(render, 120);
    }

    return () => {
      cancelled = true;
      clearTimeout(debounceTimer);
      renderTask?.cancel?.();
    };
  }, [pdfDoc, sourcePageNumber, isBlankPage, zoom, isNearView, isInView]);

  useEffect(() => {
    onRegisterPageRef?.(pageId, pageContainerRef.current, size);
    return () => {
      onRegisterPageRef?.(pageId, null, null);
    };
  }, [pageId, size, onRegisterPageRef]);

  // Direct GPU-accelerated drag (zero React re-renders during drag; commits once on mouseup)
  const startDrag = useCallback((e, el) => {
    if (e.button !== 0 || el.locked) return;
    const itemEl = e.currentTarget;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x;
    const origY = el.y;
    const curZoom = zoomRef.current;
    const curSize = sizeRef.current;
    let moved = false;
    let finalX = origX;
    let finalY = origY;
    let rafId = null;
    let latestEvent = null;

    itemEl.style.willChange = 'transform';

    const flushMove = () => {
      rafId = null;
      if (!latestEvent) return;
      const dx = (latestEvent.clientX - startX) / curZoom;
      const dy = (latestEvent.clientY - startY) / curZoom;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moved = true;
      finalX = Math.max(-20, Math.min(curSize.width - 20, origX + dx));
      finalY = Math.max(-20, Math.min(curSize.height - 16, origY + dy));
      const tx = (finalX - origX) * curZoom;
      const ty = (finalY - origY) * curZoom;
      itemEl.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    };

    const handleMove = (ev) => {
      latestEvent = ev;
      if (rafId == null) {
        rafId = requestAnimationFrame(flushMove);
      }
    };

    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        flushMove();
      }
      if (moved) {
        flushSync(() => {
          onUpdateElementRef.current(pageId, el.id, { x: finalX, y: finalY }, true);
        });
      }
      itemEl.style.transform = '';
      itemEl.style.willChange = '';
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  }, [pageId]);

  // Direct DOM resize (zero React re-renders per frame; commits once on mouseup)
  const startResize = useCallback((e, el, handle) => {
    if (e.button !== 0 || el.locked) return;
    const itemEl = e.currentTarget.parentElement;
    const scaleBox = el.type === 'text' ? itemEl?.querySelector('.text-scale-box') : null;
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = el.x;
    const origY = el.y;
    const origW = el.width;
    const origH = el.height || 0;
    const offsetY = Number(itemEl?.dataset?.offsetY) || 0;
    const aspect = origH > 0 ? origW / origH : 1;
    const curZoom = zoomRef.current;
    let changed = false;
    let lastPatch = null;
    let rafId = null;
    let latestEvent = null;

    const flushResize = () => {
      rafId = null;
      const ev = latestEvent;
      if (!ev) return;
      const dx = (ev.clientX - startX) / curZoom;
      const dy = (ev.clientY - startY) / curZoom;
      changed = true;

      if (el.type === 'text') {
        if (handle === 'e') {
          const newW = Math.max(60, origW + dx);
          lastPatch = { width: newW };
          if (itemEl) itemEl.style.width = `${newW * curZoom}px`;
          if (scaleBox) scaleBox.style.width = `${newW}px`;
        } else if (handle === 'w') {
          const newW = Math.max(60, origW - dx);
          const newX = origX + (origW - newW);
          lastPatch = { x: newX, width: newW };
          if (itemEl) {
            itemEl.style.left = `${newX * curZoom}px`;
            itemEl.style.width = `${newW * curZoom}px`;
          }
          if (scaleBox) scaleBox.style.width = `${newW}px`;
        }
        return;
      }

      if (el.type === 'image' || el.type === 'drawing') {
        const keepAspect = !ev.shiftKey;
        let newX = origX;
        let newY = origY;
        let newW = origW;
        let newH = origH;

        if (handle === 'se') {
          newW = Math.max(24, origW + dx);
          newH = keepAspect ? newW / aspect : Math.max(24, origH + dy);
        } else if (handle === 'sw') {
          newW = Math.max(24, origW - dx);
          newH = keepAspect ? newW / aspect : Math.max(24, origH + dy);
          newX = origX + (origW - newW);
        } else if (handle === 'ne') {
          newW = Math.max(24, origW + dx);
          newH = keepAspect ? newW / aspect : Math.max(24, origH - dy);
          newY = origY + (origH - newH);
        } else if (handle === 'nw') {
          newW = Math.max(24, origW - dx);
          newH = keepAspect ? newW / aspect : Math.max(24, origH - dy);
          newX = origX + (origW - newW);
          newY = origY + (origH - newH);
        }
        lastPatch = { x: newX, y: newY, width: newW, height: newH };
        if (itemEl) {
          itemEl.style.left = `${newX * curZoom}px`;
          itemEl.style.top = `${(newY + offsetY) * curZoom}px`;
          itemEl.style.width = `${newW * curZoom}px`;
          itemEl.style.height = `${newH * curZoom}px`;
        }
        return;
      }

      // Cover rectangle: free resize
      let newX = origX;
      let newY = origY;
      let newW = origW;
      let newH = origH;
      if (handle.includes('e')) newW = Math.max(12, origW + dx);
      if (handle.includes('s')) newH = Math.max(10, origH + dy);
      if (handle.includes('w')) {
        newW = Math.max(12, origW - dx);
        newX = origX + (origW - newW);
      }
      if (handle.includes('n')) {
        newH = Math.max(10, origH - dy);
        newY = origY + (origH - newH);
      }
      lastPatch = { x: newX, y: newY, width: newW, height: newH };
      if (itemEl) {
        itemEl.style.left = `${newX * curZoom}px`;
        itemEl.style.top = `${(newY + offsetY) * curZoom}px`;
        itemEl.style.width = `${newW * curZoom}px`;
        itemEl.style.height = `${newH * curZoom}px`;
      }
    };

    const handleMove = (ev) => {
      latestEvent = ev;
      if (rafId == null) {
        rafId = requestAnimationFrame(flushResize);
      }
    };

    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      if (rafId != null) {
        cancelAnimationFrame(rafId);
        flushResize();
      }
      if (changed && lastPatch) {
        flushSync(() => {
          onUpdateElementRef.current(pageId, el.id, lastPatch, true);
        });
      }
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  }, [pageId]);

  const handleTextUpdate = useCallback((id, patch) => {
    onUpdateElementRef.current(pageId, id, patch, false);
  }, [pageId]);

  const handleAdjustSpace = useCallback((id, key, delta) => {
    const el = elementsRef.current.find((item) => item.id === id);
    if (!el || el.locked) return;
    const nextVal = clampSpace((el[key] || 0) + delta);
    onUpdateElementRef.current(pageId, id, { [key]: nextVal }, true);
  }, [pageId]);

  const handleOverlayMouseDown = (e) => {
    if (e.button !== 0) return;
    if (tool === 'pen') return; // Handled via onPointerDown for mouse/trackpad/stylus
    const rect = pageContainerRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;

    if (tool === 'text') {
      e.preventDefault();
      onAddTextAt(pageId, x, y, size);
      return;
    }

    if (tool === 'cover') {
      e.preventDefault();
      onAddCoverAt(pageId, x, y);
      return;
    }

    // Select tool on empty page area clears selection
    onSelectElement(null);
  };

  // Smooth freehand pen writing (mouse, trackpad, stylus, or touch)
  const handleOverlayPointerDown = (e) => {
    if (tool !== 'pen') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const container = pageContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const curZoom = zoomRef.current;
    const curSize = sizeRef.current;
    const curPen = penSettingsRef.current || { color: '#111111', strokeWidth: 2.5, opacity: 1 };

    const toPagePt = (ev) => ({
      x: Math.max(0, Math.min(curSize.width, (ev.clientX - rect.left) / curZoom)),
      y: Math.max(0, Math.min(curSize.height, (ev.clientY - rect.top) / curZoom)),
    });

    const points = [toPagePt(e)];
    const pathEl = livePathRef.current;
    if (pathEl) {
      pathEl.setAttribute('stroke', curPen.color || '#111111');
      pathEl.setAttribute('stroke-width', String(curPen.strokeWidth || 2.5));
      pathEl.setAttribute('stroke-opacity', String(curPen.opacity ?? 1));
      pathEl.setAttribute('d', buildSmoothSvgPath(points));
    }

    let rafId = null;
    const renderLive = () => {
      rafId = null;
      if (livePathRef.current) {
        livePathRef.current.setAttribute('d', buildSmoothSvgPath(points));
      }
    };

    const handleMove = (ev) => {
      const next = toPagePt(ev);
      const prev = points[points.length - 1];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      if (dx * dx + dy * dy < 0.7) return;
      points.push(next);
      if (rafId == null) rafId = requestAnimationFrame(renderLive);
    };

    const finishStroke = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finishStroke);
      window.removeEventListener('pointercancel', finishStroke);
      if (rafId != null) cancelAnimationFrame(rafId);
      if (livePathRef.current) livePathRef.current.setAttribute('d', '');

      const sw = curPen.strokeWidth || 2.5;
      const pad = Math.max(4, sw + 1);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }

      const x = Math.max(0, minX - pad);
      const y = Math.max(0, minY - pad);
      const width = Math.max(pad * 2, maxX + pad - x);
      const height = Math.max(pad * 2, maxY + pad - y);
      const relPoints = points.map((p) => ({
        x: +(p.x - x).toFixed(2),
        y: +(p.y - y).toFixed(2),
      }));

      onAddDrawingRef.current?.(pageId, {
        x,
        y,
        width,
        height,
        viewBoxW: width,
        viewBoxH: height,
        points: relPoints,
        color: curPen.color || '#111111',
        strokeWidth: sw,
        opacity: curPen.opacity ?? 1,
        locked: false,
        spaceBefore: 0,
        spaceAfter: 0,
      });
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finishStroke);
    window.addEventListener('pointercancel', finishStroke);
  };

  const handleDragOver = (e) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (types.includes('Files')) {
      e.preventDefault();
      setIsDragOver(true);
    }
  };

  const handleDrop = (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    const imgFile = files.find((f) => f.type.startsWith('image/'));
    if (!imgFile) {
      setIsDragOver(false);
      return; // Let App handle PDF drops
    }
    e.preventDefault();
    e.stopPropagation();
    try {
      const rect = pageContainerRef.current.getBoundingClientRect();
      const x = (e.clientX - rect.left) / zoom;
      const y = (e.clientY - rect.top) / zoom;
      onDropImage(pageId, imgFile, x, y, size);
    } finally {
      setIsDragOver(false);
      onDropComplete?.();
    }
  };

  return (
    <div
      ref={pageContainerRef}
      data-page={pageNumber}
      className={`pdf-page ${isBlankPage ? 'is-blank' : ''} tool-${tool} ${isDragOver ? 'drag-over' : ''}`}
      style={{
        width: size.width * zoom,
        height: size.height * zoom,
      }}
      onDragOver={handleDragOver}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      <canvas
        ref={canvasRef}
        className="pdf-canvas"
        style={{ width: '100%', height: '100%' }}
      />

      <div
        className="pdf-overlay"
        onMouseDown={handleOverlayMouseDown}
        onPointerDown={handleOverlayPointerDown}
      >
        {elements.map((el) => {
          const isSelected = el.id === selectedId;
          const pos = layout.byId[el.id] || {
            effectiveY: el.y,
            offsetY: 0,
            spaceBefore: 0,
            spaceAfter: 0,
          };

          if (el.type === 'cover') {
            return (
              <div
                key={el.id}
                data-offset-y={pos.offsetY}
                className={`canvas-item cover-item ${isSelected ? 'selected' : ''}`}
                style={{
                  left: el.x * zoom,
                  top: pos.effectiveY * zoom,
                  width: el.width * zoom,
                  height: el.height * zoom,
                  backgroundColor: el.color || '#FFFFFF',
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  onSelectElement(el.id);
                  startDrag(e, el);
                }}
              >
                {isSelected && (
                  <>
                    {['nw', 'ne', 'sw', 'se'].map((h) => (
                      <div
                        key={h}
                        className={`resize-handle handle-${h}`}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          startResize(e, el, h);
                        }}
                      />
                    ))}
                    <SpacingControls
                      spaceBefore={pos.spaceBefore}
                      spaceAfter={pos.spaceAfter}
                      zoom={zoom}
                      onAdjustSpace={(key, delta) => handleAdjustSpace(el.id, key, delta)}
                    />
                  </>
                )}
              </div>
            );
          }

          if (el.type === 'image') {
            const isLocked = Boolean(el.locked);
            return (
              <div
                key={el.id}
                data-offset-y={pos.offsetY}
                className={`canvas-item image-item ${el.flow === 'flow' ? 'in-flow' : ''} ${isSelected ? 'selected' : ''} ${isLocked ? 'locked' : ''}`}
                style={{
                  left: el.x * zoom,
                  top: pos.effectiveY * zoom,
                  width: el.width * zoom,
                  height: el.height * zoom,
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  onSelectElement(el.id);
                  if (!isLocked) {
                    startDrag(e, el);
                  }
                }}
                onDragStart={(e) => {
                  if (isLocked) e.preventDefault();
                }}
              >
                <img
                  src={el.src}
                  alt="Inserted"
                  draggable={false}
                  decoding="async"
                  style={{ opacity: el.opacity ?? 1 }}
                />
                {isLocked && (
                  <span
                    className="image-lock-badge"
                    aria-label="Locked image"
                    title="Locked — click Unlock in toolbar to move, resize, or delete"
                  >
                    <Lock size={11} strokeWidth={2.2} />
                  </span>
                )}
                {isSelected && !isLocked && (
                  <>
                    {['nw', 'ne', 'sw', 'se'].map((h) => (
                      <div
                        key={h}
                        className={`resize-handle handle-${h}`}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          startResize(e, el, h);
                        }}
                      />
                    ))}
                    <SpacingControls
                      spaceBefore={pos.spaceBefore}
                      spaceAfter={pos.spaceAfter}
                      zoom={zoom}
                      onAdjustSpace={(key, delta) => handleAdjustSpace(el.id, key, delta)}
                    />
                  </>
                )}
              </div>
            );
          }

          if (el.type === 'drawing') {
            const isLocked = Boolean(el.locked);
            const vbW = el.viewBoxW || el.width || 1;
            const vbH = el.viewBoxH || el.height || 1;
            return (
              <div
                key={el.id}
                data-offset-y={pos.offsetY}
                className={`canvas-item drawing-item ${isSelected ? 'selected' : ''} ${isLocked ? 'locked' : ''}`}
                style={{
                  left: el.x * zoom,
                  top: pos.effectiveY * zoom,
                  width: el.width * zoom,
                  height: el.height * zoom,
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  onSelectElement(el.id);
                  if (!isLocked) {
                    startDrag(e, el);
                  }
                }}
              >
                <svg
                  className="drawing-svg"
                  viewBox={`0 0 ${vbW} ${vbH}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d={buildSmoothSvgPath(el.points)}
                    fill="none"
                    stroke={el.color || '#111111'}
                    strokeWidth={el.strokeWidth || 2.5}
                    strokeOpacity={el.opacity ?? 1}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {isLocked && (
                  <span
                    className="image-lock-badge"
                    aria-label="Locked drawing"
                    title="Locked — click Unlock in toolbar to move, resize, or delete"
                  >
                    <Lock size={11} strokeWidth={2.2} />
                  </span>
                )}
                {isSelected && !isLocked && (
                  <>
                    {['nw', 'ne', 'sw', 'se'].map((h) => (
                      <div
                        key={h}
                        className={`resize-handle handle-${h}`}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          startResize(e, el, h);
                        }}
                      />
                    ))}
                  </>
                )}
              </div>
            );
          }

          return (
            <TextItem
              key={el.id}
              el={el}
              effectiveY={pos.effectiveY}
              spaceBefore={pos.spaceBefore}
              spaceAfter={pos.spaceAfter}
              zoom={zoom}
              isSelected={isSelected}
              isEditing={el.id === editingId}
              onSelect={onSelectElement}
              onStartEdit={onStartEdit}
              onStopEdit={onStopEdit}
              onUpdate={handleTextUpdate}
              onCommitHistory={onCommitHistory}
              onDragStart={startDrag}
              onResizeStart={startResize}
              onAdjustSpace={handleAdjustSpace}
              onTextSelectionChange={onTextSelectionChange}
              typingStyleRef={typingStyleRef}
              pendingSelection={pendingTextSelection}
              onConsumePendingSelection={onConsumePendingSelection}
            />
          );
        })}
        <svg
          className="pen-live-layer"
          viewBox={`0 0 ${size.width} ${size.height}`}
          aria-hidden="true"
        >
          <path
            ref={livePathRef}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>

      <span className="page-pill-num">
        Page {pageNumber}
        {isBlankPage ? ' · Blank' : ''}
      </span>
    </div>
  );
});

export default PdfPage;
