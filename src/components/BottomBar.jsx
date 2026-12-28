import { memo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  PanelLeft,
  Maximize2,
  FilePlus2,
  Trash2,
} from 'lucide-react';

const BottomBar = memo(function BottomBar({
  currentPage,
  pageCount,
  zoom,
  onZoomChange,
  onFitWidth,
  onPageJump,
  onInsertBlankPage,
  onRemoveCurrentPage,
  showSidebar,
  onToggleSidebar,
  isVisible = true,
}) {
  return (
    <div
      className={`bottom-bar ${!isVisible ? 'hidden' : ''}`}
      role="navigation"
      aria-label="Page and zoom controls"
    >
      <button
        type="button"
        className={`bar-icon-btn ${showSidebar ? 'active' : ''}`}
        onClick={onToggleSidebar}
        title="Toggle page thumbnails"
        aria-label="Toggle page thumbnails"
      >
        <PanelLeft size={15} />
      </button>

      <span className="bar-sep" />

      <div className="page-nav">
        <button
          type="button"
          className="bar-icon-btn"
          onClick={() => onPageJump(Math.max(1, currentPage - 1))}
          disabled={currentPage <= 1}
          title="Previous page"
          aria-label="Previous page"
        >
          <ChevronLeft size={15} />
        </button>
        <span className="page-readout">
          <input
            type="number"
            min={1}
            max={pageCount}
            value={currentPage}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!Number.isNaN(v) && v >= 1 && v <= pageCount) {
                onPageJump(v);
              }
            }}
            aria-label="Current page"
          />
          <span className="page-total">/ {pageCount}</span>
        </span>
        <button
          type="button"
          className="bar-icon-btn"
          onClick={() => onPageJump(Math.min(pageCount, currentPage + 1))}
          disabled={currentPage >= pageCount}
          title="Next page"
          aria-label="Next page"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <span className="bar-sep" />

      <div className="page-manage-nav">
        <button
          type="button"
          className="bar-icon-btn"
          onClick={onInsertBlankPage}
          title="Insert blank page after current page"
          aria-label="Insert blank page"
        >
          <FilePlus2 size={14} />
        </button>
        <button
          type="button"
          className="bar-icon-btn danger"
          onClick={onRemoveCurrentPage}
          disabled={pageCount <= 1}
          title={pageCount > 1 ? 'Remove current page (undoable)' : 'At least one page required'}
          aria-label="Remove current page"
        >
          <Trash2 size={14} />
        </button>
      </div>

      <span className="bar-sep" />

      <div className="zoom-nav">
        <button
          type="button"
          className="bar-icon-btn"
          onClick={() => onZoomChange(Math.max(0.4, +(zoom - 0.15).toFixed(2)))}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          className="zoom-pct"
          onClick={() => onZoomChange(1)}
          title="Reset to 100%"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          className="bar-icon-btn"
          onClick={() => onZoomChange(Math.min(3, +(zoom + 0.15).toFixed(2)))}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className="bar-icon-btn"
          onClick={onFitWidth}
          title="Fit page width"
          aria-label="Fit page width"
        >
          <Maximize2 size={13} />
        </button>
      </div>
    </div>
  );
});

export default BottomBar;
