/**
 * Pure, non-destructive PDF page list mutation helpers.
 * Source PDF bytes are never mutated; logical edits remain attached to each page's stable `id`.
 */

const DEFAULT_PAGE_WIDTH = 595.28;
const DEFAULT_PAGE_HEIGHT = 841.89;

export function makePageId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `pg-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Resolve page dimensions (width/height in PDF points), preserving orientation.
 */
export function resolvePageSize(pageDesc, pageSizesMap, fallbackSize) {
  const tracked = pageDesc && pageSizesMap ? pageSizesMap[pageDesc.id] : null;
  const width = tracked?.width || pageDesc?.width || fallbackSize?.width || DEFAULT_PAGE_WIDTH;
  const height = tracked?.height || pageDesc?.height || fallbackSize?.height || DEFAULT_PAGE_HEIGHT;
  return { width, height };
}

/**
 * Create a blank page descriptor matching a reference page's dimensions/orientation.
 */
export function createBlankPageDescriptor(refSize, id = makePageId()) {
  return {
    id,
    kind: 'blank',
    sourcePageNumber: null,
    width: refSize?.width || DEFAULT_PAGE_WIDTH,
    height: refSize?.height || DEFAULT_PAGE_HEIGHT,
  };
}

/**
 * Insert a blank page 'before' or 'after' a target index (or at 'end').
 * Returns `{ pages, insertedPage, insertedPageNumber }`.
 */
export function insertBlankPage(
  pages,
  { placement = 'after', targetPageId = null, activePageNumber = 1, pageSizesMap = null, fallbackSize = null } = {}
) {
  if (!Array.isArray(pages) || pages.length === 0) {
    const newPage = createBlankPageDescriptor(fallbackSize);
    return { pages: [newPage], insertedPage: newPage, insertedPageNumber: 1 };
  }

  let refIdx = Math.max(0, Math.min(pages.length - 1, activePageNumber - 1));
  if (targetPageId) {
    const found = pages.findIndex((p) => p.id === targetPageId);
    if (found !== -1) refIdx = found;
  }

  if (placement === 'end') {
    refIdx = pages.length - 1;
  }

  const insertIdx =
    placement === 'before' ? refIdx : placement === 'end' ? pages.length : refIdx + 1;
  const refSize = resolvePageSize(pages[refIdx], pageSizesMap, fallbackSize);
  const newPage = createBlankPageDescriptor(refSize);

  const nextPages = [
    ...pages.slice(0, insertIdx),
    newPage,
    ...pages.slice(insertIdx),
  ];

  return {
    pages: nextPages,
    insertedPage: newPage,
    insertedPageNumber: insertIdx + 1,
  };
}

/**
 * Remove a page safely. Never removes the last remaining page.
 * Returns `{ ok: boolean, pages, removedPage, removedIndex, nextActivePageNumber }`.
 */
export function removePage(
  pages,
  { targetPageId = null, activePageNumber = 1 } = {}
) {
  if (!Array.isArray(pages) || pages.length <= 1) {
    return { ok: false, reason: 'last-page' };
  }

  let removeIdx = Math.max(0, Math.min(pages.length - 1, activePageNumber - 1));
  if (targetPageId) {
    const found = pages.findIndex((p) => p.id === targetPageId);
    if (found === -1) return { ok: false, reason: 'not-found' };
    removeIdx = found;
  }

  const removedPage = pages[removeIdx];
  const nextPages = pages.filter((_, idx) => idx !== removeIdx);
  const activeIdx = Math.max(0, Math.min(pages.length - 1, activePageNumber - 1));

  let nextActiveIdx;
  if (removeIdx < activeIdx) {
    nextActiveIdx = activeIdx - 1;
  } else if (removeIdx === activeIdx) {
    // Focus nearest valid adjacent page
    nextActiveIdx = Math.min(removeIdx, nextPages.length - 1);
  } else {
    nextActiveIdx = activeIdx;
  }

  return {
    ok: true,
    pages: nextPages,
    removedPage,
    removedIndex: removeIdx,
    nextActivePageNumber: nextActiveIdx + 1,
  };
}

/**
 * Move a page from `fromIndex` to `toIndex` while keeping the active logical page selected.
 * Returns `{ changed, pages, nextActivePageNumber }`.
 */
export function reorderPages(pages, fromIndex, toIndex, activePageNumber = 1) {
  if (
    !Array.isArray(pages) ||
    fromIndex < 0 ||
    fromIndex >= pages.length ||
    toIndex < 0 ||
    toIndex >= pages.length ||
    fromIndex === toIndex
  ) {
    return { changed: false, pages, nextActivePageNumber: activePageNumber };
  }

  const activeIdx = Math.max(0, Math.min(pages.length - 1, activePageNumber - 1));
  const activePageId = pages[activeIdx]?.id;

  const nextPages = pages.slice();
  const [moved] = nextPages.splice(fromIndex, 1);
  nextPages.splice(toIndex, 0, moved);

  const nextActiveIdx = nextPages.findIndex((p) => p.id === activePageId);
  return {
    changed: true,
    pages: nextPages,
    nextActivePageNumber: nextActiveIdx !== -1 ? nextActiveIdx + 1 : activePageNumber,
  };
}

/**
 * Accessible helper to move a page one position up (-1) or down (+1).
 */
export function movePageByOffset(pages, pageId, offset, activePageNumber = 1) {
  const fromIndex = pages.findIndex((p) => p.id === pageId);
  if (fromIndex === -1) {
    return { changed: false, pages, nextActivePageNumber: activePageNumber };
  }
  const toIndex = fromIndex + offset;
  return reorderPages(pages, fromIndex, toIndex, activePageNumber);
}
