import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Lock } from 'lucide-react';
import { getFontById } from '../fonts.js';
import { clampSpace, computeEffectiveLayout } from '../layoutUtils.js';

const MAX_CANVAS_PIXELS = 12_000_000; // Cap per-page backing store (~48MB RGBA) to prevent memory hangs at high zoom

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
}) {
  const textareaRef = useRef(null);
  const fontMeta = getFontById(el.fontId);
  const lineHeight = el.fontSize * (fontMeta.lineHeight || 1.25);
  const [boxHeight, setBoxHeight] = useState(lineHeight + 4);

  // Auto-fit textarea height cleanly to match content
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    const nextH = Math.max(lineHeight + 4, ta.scrollHeight);
    ta.style.height = `${nextH}px`;
    setBoxHeight(nextH);
  }, [el.text, el.fontSize, el.fontId, el.width, el.bold, el.italic, lineHeight]);

  // Focus when entering edit mode
  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
      const len = textareaRef.current.value.length;
      textareaRef.current.setSelectionRange(len, len);
    }
  }, [isEditing]);

  const handlePaste = (e) => {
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
    onUpdate(el.id, { text: nextText });
    requestAnimationFrame(() => {
      ta.selectionStart = ta.selectionEnd = start + plain.length;
    });
  };

  return (
    <div
      className={`canvas-item text-item ${isSelected ? 'selected' : ''} ${isEditing ? 'editing' : ''}`}
      style={{
        left: el.x * zoom,
        top: effectiveY * zoom,
        width: el.width * zoom,
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (isEditing) return;
        onSelect(el.id);
        onDragStart(e, el);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onStartEdit(el.id);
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
        <textarea
          ref={textareaRef}
          className="pdf-textarea"
          value={el.text}
          readOnly={!isEditing}
          placeholder="Type or paste text…"
          rows={1}
          spellCheck={false}
          onChange={(e) => onUpdate(el.id, { text: e.target.value })}
          onPaste={handlePaste}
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
            }
          }}
          style={{
            fontFamily:
              fontMeta.id === 'my-handwriting'
                ? `"${fontMeta.family}", "Caveat", sans-serif`
                : `"${fontMeta.family}", sans-serif`,
            fontSize: `${el.fontSize}px`,
            lineHeight: `${lineHeight}px`,
            fontWeight: el.bold ? 700 : 400,
            fontStyle: el.italic ? 'italic' : 'normal',
            color: el.color || '#111111',
            textAlign: el.align || 'left',
            pointerEvents: isEditing ? 'auto' : 'none',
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

      {isSelected && (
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
  onDropImage,
  onDropComplete,
  onRegisterPageRef,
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

      if (el.type === 'image') {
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

      <div className="pdf-overlay" onMouseDown={handleOverlayMouseDown}>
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
            />
          );
        })}
      </div>

      <span className="page-pill-num">
        Page {pageNumber}
        {isBlankPage ? ' · Blank' : ''}
      </span>
    </div>
  );
});

export default PdfPage;
