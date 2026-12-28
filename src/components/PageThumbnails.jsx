import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, FilePlus2, GripVertical, Plus, Trash2 } from 'lucide-react';

const REORDER_MIME = 'application/x-inksheet-page';

// Serialize thumbnail renders (1 at a time) so opening the sidebar on a large PDF never freezes the main thread.
const thumbQueue = [];
let thumbRunning = false;

function enqueueThumbRender(job) {
  thumbQueue.push(job);
  drainThumbQueue();
  return () => {
    const idx = thumbQueue.indexOf(job);
    if (idx !== -1) thumbQueue.splice(idx, 1);
  };
}

async function drainThumbQueue() {
  if (thumbRunning) return;
  thumbRunning = true;
  while (thumbQueue.length > 0) {
    const job = thumbQueue.shift();
    try {
      await job();
    } catch {
      // Ignore cancelled/failed thumbnail jobs
    }
    // Yield a macrotask between thumbnails to keep scrolling and input buttery smooth
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  thumbRunning = false;
}

const ThumbnailItem = memo(function ThumbnailItem({
  pdfDoc,
  pageId,
  pageIndex,
  pageNumber,
  totalPages,
  sourcePageNumber,
  pageSize,
  isActive,
  editCount,
  canRemove,
  isDragging,
  dropPosition,
  onSelectPage,
  onInsertBlank,
  onRemovePage,
  onMovePage,
  onDragStartItem,
  onDragOverItem,
  onDropItem,
  onDragEndItem,
}) {
  const isBlank = sourcePageNumber == null;
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [isVisible, setIsVisible] = useState(pageNumber <= 6);
  const renderedRef = useRef(false);

  const aspect =
    pageSize && pageSize.width > 0 ? pageSize.height / pageSize.width : 842 / 595;
  const thumbW = 104;
  const thumbH = Math.round(thumbW * aspect);

  useEffect(() => {
    if (isBlank) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setIsVisible(true);
        }
      },
      { rootMargin: '200px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [isBlank]);

  useEffect(() => {
    renderedRef.current = false;
  }, [pdfDoc, sourcePageNumber]);

  useEffect(() => {
    if (isBlank || !isVisible || renderedRef.current) return;
    let cancelled = false;
    let renderTask = null;

    const dequeue = enqueueThumbRender(async () => {
      if (cancelled || renderedRef.current) return;
      const page = await pdfDoc.getPage(sourcePageNumber);
      if (cancelled) return;
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = thumbW / baseViewport.width;
      const viewport = page.getViewport({ scale });
      // Keep thumbnails at 1x DPR for fast, low-memory sidebar rendering
      const dpr = 1;

      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, viewport.width, viewport.height);

      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
        if (!cancelled) renderedRef.current = true;
      } catch {
        // Cancelled on unmount / doc swap
      }
    });

    return () => {
      cancelled = true;
      dequeue();
      renderTask?.cancel?.();
    };
  }, [pdfDoc, sourcePageNumber, isBlank, isVisible]);

  // Release canvas GPU/RAM backing store cleanly on unmount
  useEffect(() => {
    return () => {
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  const canMoveUp = pageIndex > 0;
  const canMoveDown = pageIndex < totalPages - 1;

  return (
    <div
      ref={containerRef}
      draggable
      onDragStart={(e) => onDragStartItem(e, pageIndex)}
      onDragOver={(e) => onDragOverItem(e, pageIndex)}
      onDrop={(e) => onDropItem(e, pageIndex)}
      onDragEnd={onDragEndItem}
      className={`thumb-item ${isActive ? 'active' : ''} ${isDragging ? 'is-dragging' : ''} ${dropPosition ? `drop-${dropPosition}` : ''}`}
      data-page-index={pageIndex}
    >
      <button
        type="button"
        className="thumb-select-btn"
        onClick={() => onSelectPage(pageNumber)}
        aria-label={`Go to page ${pageNumber}`}
      >
        <div
          className={`thumb-frame ${isBlank ? 'is-blank' : ''}`}
          style={{ minWidth: thumbW + 6, minHeight: thumbH + 6 }}
        >
          {isBlank ? (
            <div className="thumb-blank-sheet" style={{ width: thumbW, height: thumbH }}>
              <span>Blank</span>
            </div>
          ) : (
            <canvas ref={canvasRef} style={{ width: thumbW, height: thumbH }} />
          )}
          {editCount > 0 && <span className="thumb-badge">{editCount}</span>}
          <span className="thumb-grip" aria-hidden="true" title="Drag to reorder">
            <GripVertical size={12} />
          </span>
        </div>
      </button>

      <div className="thumb-meta">
        <span className="thumb-label">{pageNumber}</span>
        <div className="thumb-actions">
          <button
            type="button"
            className="thumb-act-btn"
            onClick={() => onMovePage(pageId, -1)}
            disabled={!canMoveUp}
            title="Move page up"
            aria-label={`Move page ${pageNumber} up`}
          >
            <ArrowUp size={10} />
          </button>
          <button
            type="button"
            className="thumb-act-btn"
            onClick={() => onMovePage(pageId, 1)}
            disabled={!canMoveDown}
            title="Move page down"
            aria-label={`Move page ${pageNumber} down`}
          >
            <ArrowDown size={10} />
          </button>
          <button
            type="button"
            className="thumb-act-btn"
            onClick={() => onInsertBlank(pageId, 'after')}
            title="Insert blank page after"
            aria-label={`Insert blank page after page ${pageNumber}`}
          >
            <Plus size={11} />
          </button>
          <button
            type="button"
            className="thumb-act-btn danger"
            onClick={() => onRemovePage(pageId)}
            disabled={!canRemove}
            title={canRemove ? 'Remove page' : 'At least one page required'}
            aria-label={`Remove page ${pageNumber}`}
          >
            <Trash2 size={10} />
          </button>
        </div>
      </div>
    </div>
  );
});

const PageThumbnails = memo(function PageThumbnails({
  pdfDoc,
  pages,
  defaultPageSize,
  currentPage,
  elementsByPage,
  onSelectPage,
  onInsertBlank,
  onRemovePage,
  onReorderPage,
  onMovePage,
}) {
  const canRemove = pages.length > 1;
  const [dragIndex, setDragIndex] = useState(null);
  const [dropTarget, setDropTarget] = useState(null); // { index, position: 'before' | 'after' }
  const dragIndexRef = useRef(null);

  const clearReorderState = useCallback(() => {
    dragIndexRef.current = null;
    setDragIndex(null);
    setDropTarget(null);
  }, []);

  const handleDragStartItem = useCallback((e, index) => {
    dragIndexRef.current = index;
    setDragIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(REORDER_MIME, String(index));
    e.dataTransfer.setData('text/plain', `page:${index}`);
  }, []);

  const handleDragOverItem = useCallback((e, index) => {
    // Only intercept internal page reorder drags; let OS file drops bubble cleanly to App
    const types = Array.from(e.dataTransfer?.types || []);
    if (!types.includes(REORDER_MIME) && dragIndexRef.current == null) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    const rect = e.currentTarget.getBoundingClientRect();
    const isAfter = e.clientY >= rect.top + rect.height / 2;
    const position = isAfter ? 'after' : 'before';
    setDropTarget((prev) =>
      prev && prev.index === index && prev.position === position ? prev : { index, position }
    );
  }, []);

  const handleDropItem = useCallback(
    (e, targetIndex) => {
      const types = Array.from(e.dataTransfer?.types || []);
      const isReorder = types.includes(REORDER_MIME) || dragIndexRef.current != null;
      if (!isReorder) return;

      e.preventDefault();
      e.stopPropagation();

      try {
        const raw = e.dataTransfer.getData(REORDER_MIME);
        const fromIndex = dragIndexRef.current ?? (raw !== '' ? parseInt(raw, 10) : -1);
        if (fromIndex < 0 || Number.isNaN(fromIndex)) return;

        const rect = e.currentTarget.getBoundingClientRect();
        const isAfter = e.clientY >= rect.top + rect.height / 2;
        let toIndex = targetIndex + (isAfter ? 1 : 0);
        if (fromIndex < toIndex) toIndex -= 1;

        if (fromIndex !== toIndex) {
          onReorderPage(fromIndex, toIndex);
        }
      } finally {
        clearReorderState();
      }
    },
    [onReorderPage, clearReorderState]
  );

  return (
    <aside className="thumb-sidebar" aria-label="Page thumbnails">
      <div className="thumb-add-panel">
        <div className="thumb-add-title">
          <FilePlus2 size={12} />
          <span>Add Blank Page</span>
        </div>
        <div className="thumb-add-row">
          <button
            type="button"
            className="thumb-add-chip"
            onClick={() => onInsertBlank(null, 'before')}
            title="Insert blank page before the active page"
          >
            Before
          </button>
          <button
            type="button"
            className="thumb-add-chip"
            onClick={() => onInsertBlank(null, 'after')}
            title="Insert blank page after the active page"
          >
            After
          </button>
          <button
            type="button"
            className="thumb-add-chip"
            onClick={() => onInsertBlank(null, 'end')}
            title="Add blank page at the end of the document"
          >
            End
          </button>
        </div>
      </div>

      <div className="thumb-list" onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDropTarget(null);
      }}>
        {pages.map((pageDesc, idx) => {
          const pageNum = idx + 1;
          const size =
            pageDesc.width && pageDesc.height
              ? { width: pageDesc.width, height: pageDesc.height }
              : defaultPageSize;
          const dropPosition =
            dropTarget && dropTarget.index === idx && dragIndex !== idx
              ? dropTarget.position
              : null;

          return (
            <ThumbnailItem
              key={pageDesc.id}
              pdfDoc={pdfDoc}
              pageId={pageDesc.id}
              pageIndex={idx}
              pageNumber={pageNum}
              totalPages={pages.length}
              sourcePageNumber={pageDesc.sourcePageNumber}
              pageSize={size}
              isActive={currentPage === pageNum}
              editCount={(elementsByPage[pageDesc.id] || []).length}
              canRemove={canRemove}
              isDragging={dragIndex === idx}
              dropPosition={dropPosition}
              onSelectPage={onSelectPage}
              onInsertBlank={onInsertBlank}
              onRemovePage={onRemovePage}
              onMovePage={onMovePage}
              onDragStartItem={handleDragStartItem}
              onDragOverItem={handleDragOverItem}
              onDropItem={handleDropItem}
              onDragEndItem={clearReorderState}
            />
          );
        })}
      </div>
    </aside>
  );
});

export default PageThumbnails;
