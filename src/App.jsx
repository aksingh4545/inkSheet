import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileUp, FilePlus2 } from 'lucide-react';
import Toolbar from './components/Toolbar.jsx';
import Inspector from './components/Inspector.jsx';
import PageThumbnails from './components/PageThumbnails.jsx';
import PdfPage from './components/PdfPage.jsx';
import BottomBar from './components/BottomBar.jsx';
import AuthModal from './components/AuthModal.jsx';
import { DEFAULT_FONT_ID } from './fonts.js';
import { subscribeToAuthChanges, signOutUser } from './firebase.js';
import { FLOW_MARGIN_X, getAlignedX, getNextFlowY } from './layoutUtils.js';
import {
  insertBlankPage as insertBlankPageOp,
  removePage as removePageOp,
  reorderPages as reorderPagesOp,
  movePageByOffset as movePageByOffsetOp,
} from './pageOperations.js';
import {
  saveSourcePdf,
  saveDocumentState,
  loadSavedDocument,
} from './persistence.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const EMPTY_ELEMENTS = [];

const makeId = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function createHistorySnapshot(pagesList, elementsMap) {
  return {
    pages: pagesList.slice(),
    elements: snapshotMap(elementsMap),
  };
}
function snapshotMap(obj) {
  const copy = {};
  for (const [k, list] of Object.entries(obj)) {
    copy[k] = list.slice();
  }
  return copy;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function measureImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 300, h: img.naturalHeight || 200 });
    img.onerror = reject;
    img.src = src;
  });
}

export default function App() {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [defaultPageSize, setDefaultPageSize] = useState({ width: 595, height: 842 });
  const sourceBytesRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [pages, setPages] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const pageCount = pages.length;
  const [zoom, setZoom] = useState(1.1);
  const [showSidebar, setShowSidebar] = useState(false);
  const [toolbarPinned, setToolbarPinned] = useState(false);
  const [topReveal, setTopReveal] = useState(false);
  const [bottomReveal, setBottomReveal] = useState(false);

  const [tool, setTool] = useState('select');
  const [elementsByPage, setElementsByPage] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [isDirty, setIsDirty] = useState(false);

  // Unified undo / redo history stack (atomic snapshots of pages + elements, zero drift)
  const [historyState, setHistoryState] = useState(() => ({
    stack: [{ pages: [], elements: {} }],
    index: 0,
  }));
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const elementsRef = useRef(elementsByPage);
  elementsRef.current = elementsByPage;
  const historyRef = useRef(historyState);
  historyRef.current = historyState;
  const pdfDocRef = useRef(null);
  const currentPageRef = useRef(1);
  currentPageRef.current = currentPage;
  const topRevealRef = useRef(false);
  topRevealRef.current = topReveal;
  const bottomRevealRef = useRef(false);
  bottomRevealRef.current = bottomReveal;
  const isDirtyRef = useRef(false);
  isDirtyRef.current = isDirty;

  // Remember user's last-chosen text style for effortless continuity
  const lastTextStyleRef = useRef({
    fontId: DEFAULT_FONT_ID,
    fontSize: 18,
    color: '#111111',
    align: 'left',
    bold: false,
    italic: false,
  });

  const [isExporting, setIsExporting] = useState(false);
  // Drag overlay state is intentionally kept separate from document state
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragCounterRef = useRef(0);
  const [toast, setToast] = useState('');
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const hasHydratedRef = useRef(false);
  const saveTimerRef = useRef(null);
  const quotaWarnedRef = useRef(false);
  const [user, setUser] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const pdfInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const replaceImageInputRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const pageRefs = useRef({});
  const pageSizesRef = useRef({});
  const toastTimerRef = useRef(null);
  const topHideTimerRef = useRef(null);
  const bottomHideTimerRef = useRef(null);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2200);
  }, []);

  const pushHistory = useCallback((nextElementsMap, nextPagesList = pagesRef.current) => {
    const snap = createHistorySnapshot(nextPagesList, nextElementsMap);
    const prev = historyRef.current;
    const trimmed = prev.stack.slice(0, prev.index + 1);
    trimmed.push(snap);
    if (trimmed.length > 60) trimmed.shift();
    const nextState = { stack: trimmed, index: trimmed.length - 1 };
    historyRef.current = nextState;
    setHistoryState(nextState);
    if (!isDirtyRef.current) {
      isDirtyRef.current = true;
      setIsDirty(true);
    }
  }, []);

  const commitCurrentHistory = useCallback(() => {
    pushHistory(elementsRef.current, pagesRef.current);
  }, [pushHistory]);

  const handleUndo = useCallback(() => {
    const prev = historyRef.current;
    if (prev.index <= 0) return;
    const nextIdx = prev.index - 1;
    const nextState = { stack: prev.stack, index: nextIdx };
    const snap = prev.stack[nextIdx];
    historyRef.current = nextState;
    setHistoryState(nextState);
    pagesRef.current = snap.pages.slice();
    setPages(pagesRef.current);
    setElementsByPage(snapshotMap(snap.elements));
    setCurrentPage((p) => Math.max(1, Math.min(p, Math.max(1, snap.pages.length))));
    setSelectedId(null);
    setEditingId(null);
    if (!isDirtyRef.current) {
      isDirtyRef.current = true;
      setIsDirty(true);
    }
  }, []);

  const handleRedo = useCallback(() => {
    const prev = historyRef.current;
    if (prev.index >= prev.stack.length - 1) return;
    const nextIdx = prev.index + 1;
    const nextState = { stack: prev.stack, index: nextIdx };
    const snap = prev.stack[nextIdx];
    historyRef.current = nextState;
    setHistoryState(nextState);
    pagesRef.current = snap.pages.slice();
    setPages(pagesRef.current);
    setElementsByPage(snapshotMap(snap.elements));
    setCurrentPage((p) => Math.max(1, Math.min(p, Math.max(1, snap.pages.length))));
    setSelectedId(null);
    setEditingId(null);
    if (!isDirtyRef.current) {
      isDirtyRef.current = true;
      setIsDirty(true);
    }
  }, []);

  const totalEditCount = useMemo(
    () => Object.values(elementsByPage).reduce((sum, list) => sum + list.length, 0),
    [elementsByPage]
  );

  // Locate selected element & its stable pageId
  const selectedInfo = useMemo(() => {
    if (!selectedId) return null;
    for (const [pageId, list] of Object.entries(elementsByPage)) {
      const idx = list.findIndex((el) => el.id === selectedId);
      if (idx !== -1) {
        return { pageId, element: list[idx], index: idx };
      }
    }
    return null;
  }, [elementsByPage, selectedId]);

  const registerPageRef = useCallback((pageId, domNode, size) => {
    if (domNode) pageRefs.current[pageId] = domNode;
    else delete pageRefs.current[pageId];
    if (size) pageSizesRef.current[pageId] = size;
  }, []);

  const getCurrentPageDescriptor = useCallback(() => {
    const list = pagesRef.current;
    if (!list.length) return null;
    const idx = Math.max(0, Math.min(list.length - 1, currentPageRef.current - 1));
    return list[idx] || null;
  }, []);

  const fitWidthForPage = useCallback((pageWidthPt) => {
    const container = scrollContainerRef.current;
    const available = (container?.clientWidth || window.innerWidth) - (showSidebar ? 240 : 120);
    const ideal = Math.max(0.5, Math.min(1.65, available / (pageWidthPt || 595)));
    return +ideal.toFixed(2);
  }, [showSidebar]);

  // Clean up pdf.js worker document on unmount
  useEffect(() => {
    return () => {
      pdfDocRef.current?.destroy?.();
      pdfDocRef.current = null;
      clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadPdfBytes = useCallback(async (bytes, name, restored = null) => {
    const copyForStorage = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const loadingTask = pdfjsLib.getDocument({ data: copyForStorage.slice() });
    let doc;
    try {
      doc = await loadingTask.promise;
    } catch (err) {
      loadingTask.destroy?.();
      throw err;
    }

    const firstPage = await doc.getPage(1);
    const vp = firstPage.getViewport({ scale: 1 });
    const prevDoc = pdfDocRef.current;
    pdfDocRef.current = doc;
    if (prevDoc && prevDoc !== doc) {
      prevDoc.destroy?.();
    }

    const initialPages =
      restored?.pages && restored.pages.length > 0
        ? restored.pages
        : Array.from({ length: doc.numPages }, (_, i) => ({
            id: makeId(),
            kind: 'source',
            sourcePageNumber: i + 1,
            width: vp.width,
            height: vp.height,
          }));
    const initialElements = restored?.elementsByPage || {};
    const initialPageNum = Math.max(
      1,
      Math.min(initialPages.length, restored?.currentPage || 1)
    );
    const initialDirty = Boolean(restored?.isDirty);
    const initialZoom =
      restored?.zoom ??
      +Math.max(0.6, Math.min(1.25, (window.innerWidth - 120) / vp.width)).toFixed(2);

    pageRefs.current = {};
    pageSizesRef.current = {};
    setPdfDoc(doc);
    setDefaultPageSize({ width: vp.width, height: vp.height });
    sourceBytesRef.current = copyForStorage;
    setFileName(name);
    pagesRef.current = initialPages;
    setPages(initialPages);
    currentPageRef.current = initialPageNum;
    setCurrentPage(initialPageNum);
    setShowSidebar(false);
    setToolbarPinned(false);
    setTopReveal(false);
    setBottomReveal(false);
    setElementsByPage(initialElements);
    const initialHistory = {
      stack: [createHistorySnapshot(initialPages, initialElements)],
      index: 0,
    };
    historyRef.current = initialHistory;
    setHistoryState(initialHistory);
    setSelectedId(null);
    setEditingId(null);
    setTool('select');
    isDirtyRef.current = initialDirty;
    setIsDirty(initialDirty);
    setZoom(initialZoom);

    // Persist newly opened PDF binary once (separate from lightweight state autosaves)
    if (!restored) {
      quotaWarnedRef.current = false;
      saveSourcePdf(copyForStorage, name).then((res) => {
        if (!res.ok && res.reason === 'quota' && !quotaWarnedRef.current) {
          quotaWarnedRef.current = true;
          showToast('Local storage full — save PDF to disk');
        }
      });
      saveDocumentState({
        fileName: name,
        pages: initialPages,
        elementsByPage: initialElements,
        currentPage: initialPageNum,
        zoom: initialZoom,
        isDirty: initialDirty,
      });
    }
  }, [showToast]);

  // Restore last locally saved document from IndexedDB on startup (non-blocking)
  useEffect(() => {
    let cancelled = false;
    loadSavedDocument()
      .then(async (saved) => {
        if (cancelled || pdfDocRef.current) return;
        if (!saved?.sourceBytes) {
          hasHydratedRef.current = true;
          return;
        }
        try {
          if (pdfDocRef.current) return;
          await loadPdfBytes(saved.sourceBytes, saved.fileName, saved);
          if (!cancelled) {
            const editCount = Object.values(saved.elementsByPage || {}).reduce(
              (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
              0
            );
            showToast(
              editCount > 0
                ? `Restored ${saved.fileName} (${editCount} edit${editCount === 1 ? '' : 's'})`
                : `Restored ${saved.fileName}`
            );
          }
        } catch {
          // Corrupt saved record — start clean without crashing
        } finally {
          hasHydratedRef.current = true;
        }
      })
      .catch(() => {
        hasHydratedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [loadPdfBytes, showToast]);

  // Debounced autosave of lightweight document state (pages, edits, embedded images, view)
  useEffect(() => {
    if (!pdfDoc || !hasHydratedRef.current) return;
    clearTimeout(saveTimerRef.current);
    const snapshot = {
      fileName,
      pages,
      elementsByPage,
      currentPage,
      zoom,
      isDirty,
    };
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      saveDocumentState(snapshot).then((res) => {
        if (!res.ok && res.reason === 'quota' && !quotaWarnedRef.current) {
          quotaWarnedRef.current = true;
          showToast('Local storage full — save PDF to disk');
        }
      });
    }, 400);
    return () => clearTimeout(saveTimerRef.current);
  }, [pdfDoc, fileName, pages, elementsByPage, currentPage, zoom, isDirty, showToast]);

  // Flush any pending save right before the tab hides or unloads
  useEffect(() => {
    const flushSave = () => {
      if (!pdfDocRef.current || !hasHydratedRef.current) return;
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      saveDocumentState({
        fileName,
        pages: pagesRef.current,
        elementsByPage: elementsRef.current,
        currentPage: currentPageRef.current,
        zoom,
        isDirty: isDirtyRef.current,
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSave();
    };
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushSave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fileName, zoom]);

  // Track online/offline status & announce once Service Worker caches the app
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      showToast('Back online');
    };
    const handleOffline = () => {
      setIsOnline(false);
      showToast('Offline mode — edits stay saved locally');
    };
    const handleOfflineReady = () => {
      showToast('Ready to use offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('inksheet:offline-ready', handleOfflineReady);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('inksheet:offline-ready', handleOfflineReady);
    };
  }, [showToast]);

  // Subscribe to Firebase Authentication state (persists across reloads via browserLocalPersistence)
  useEffect(() => {
    const unsubscribe = subscribeToAuthChanges((nextUser) => {
      setUser(nextUser || null);
    });
    return () => unsubscribe();
  }, []);

  const handleOpenAuthModal = useCallback(() => {
    setAuthModalOpen(true);
  }, []);

  const handleCloseAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const handleSignedIn = useCallback(
    (signedInUser) => {
      showToast(`Signed in as ${signedInUser?.displayName || signedInUser?.email || 'account'}`);
    },
    [showToast]
  );

  const handleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      showToast('Signed out');
    } catch {
      showToast('Could not sign out right now');
    }
  }, [showToast]);

  const handleOpenPdfFile = useCallback(async (file) => {
    if (!file) return;
    if (isDirtyRef.current) {
      const ok = window.confirm('Open a new PDF? Any unsaved changes on the current PDF will be lost.');
      if (!ok) return;
    }
    try {
      const buffer = await file.arrayBuffer();
      await loadPdfBytes(new Uint8Array(buffer), file.name);
      showToast('Reading mode — move cursor to top edge for tools');
    } catch {
      showToast('Could not open that PDF file');
    }
  }, [loadPdfBytes, showToast]);

  const handleNewBlankPdf = useCallback(async () => {
    if (isDirtyRef.current) {
      const ok = window.confirm('Start a blank page? Unsaved changes on the current PDF will be lost.');
      if (!ok) return;
    }
    const { createBlankPdfBytes } = await import('./pdfExport.js');
    const bytes = await createBlankPdfBytes();
    await loadPdfBytes(bytes, 'Untitled.pdf');
    setToolbarPinned(false);
    showToast('Blank page — press T to type or move to top edge for tools');
  }, [loadPdfBytes, showToast]);

  // Auto-hide top toolbar and bottom bar while reading; reveal smoothly at screen edges
  useEffect(() => {
    if (!pdfDoc) return;

    const onMouseMove = (e) => {
      const y = e.clientY;
      const h = window.innerHeight;

      // Fast path when pointer is in the middle of the screen
      if (y > 96 && y < h - 104) {
        if (topRevealRef.current && !topHideTimerRef.current) {
          topHideTimerRef.current = setTimeout(() => {
            topHideTimerRef.current = null;
            setTopReveal(false);
          }, 220);
        }
        if (bottomRevealRef.current && !bottomHideTimerRef.current) {
          bottomHideTimerRef.current = setTimeout(() => {
            bottomHideTimerRef.current = null;
            setBottomReveal(false);
          }, 220);
        }
        return;
      }

      const inMenu = !!e.target?.closest?.('.font-menu, .toolbar, .inspector');
      const inBottomBar = !!e.target?.closest?.('.bottom-bar');

      if (y <= 64 || inMenu) {
        clearTimeout(topHideTimerRef.current);
        topHideTimerRef.current = null;
        if (!topRevealRef.current) setTopReveal(true);
      } else if (y > 96 && topRevealRef.current && !topHideTimerRef.current) {
        topHideTimerRef.current = setTimeout(() => {
          topHideTimerRef.current = null;
          setTopReveal(false);
        }, 220);
      }

      if (y >= h - 68 || inBottomBar) {
        clearTimeout(bottomHideTimerRef.current);
        bottomHideTimerRef.current = null;
        if (!bottomRevealRef.current) setBottomReveal(true);
      } else if (y < h - 104 && bottomRevealRef.current && !bottomHideTimerRef.current) {
        bottomHideTimerRef.current = setTimeout(() => {
          bottomHideTimerRef.current = null;
          setBottomReveal(false);
        }, 220);
      }
    };

    const onMouseLeave = () => {
      clearTimeout(topHideTimerRef.current);
      clearTimeout(bottomHideTimerRef.current);
      topHideTimerRef.current = null;
      bottomHideTimerRef.current = null;
      if (topRevealRef.current) setTopReveal(false);
      if (bottomRevealRef.current) setBottomReveal(false);
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
      clearTimeout(topHideTimerRef.current);
      clearTimeout(bottomHideTimerRef.current);
      topHideTimerRef.current = null;
      bottomHideTimerRef.current = null;
    };
  }, [pdfDoc]);

  const isTopBarVisible =
    !pdfDoc ||
    toolbarPinned ||
    topReveal ||
    showSidebar ||
    !!selectedId ||
    !!editingId ||
    tool !== 'select';

  const isBottomBarVisible =
    toolbarPinned || bottomReveal || showSidebar;

  // Track visible page & hide edge chrome via a single rAF-throttled scroll listener
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller || !pageCount) return;

    let rafId = null;
    const updateOnScroll = () => {
      rafId = null;
      if (topRevealRef.current) setTopReveal(false);
      if (bottomRevealRef.current) setBottomReveal(false);

      const viewCenter = scroller.scrollTop + scroller.clientHeight * 0.35;
      const curPages = pagesRef.current;
      // Binary search over vertically ordered pages: O(log N) layout reads instead of scanning every page
      let lo = 0;
      let hi = curPages.length - 1;
      let bestPage = Math.max(1, Math.min(curPages.length, currentPageRef.current));
      let bestDist = Infinity;
      while (lo <= hi) {
        const midIdx = (lo + hi) >> 1;
        const pageDesc = curPages[midIdx];
        const node = pageDesc ? pageRefs.current[pageDesc.id] : null;
        if (!node) {
          lo = midIdx + 1;
          continue;
        }
        const mid = node.offsetTop + node.offsetHeight / 2;
        const dist = Math.abs(mid - viewCenter);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = midIdx + 1;
        }
        if (mid < viewCenter) {
          lo = midIdx + 1;
        } else {
          hi = midIdx - 1;
        }
      }
      if (bestPage !== currentPageRef.current) {
        currentPageRef.current = bestPage;
        setCurrentPage(bestPage);
      }
    };

    const onScroll = () => {
      if (rafId == null) {
        rafId = requestAnimationFrame(updateOnScroll);
      }
    };

    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId != null) cancelAnimationFrame(rafId);
    };
  }, [pageCount]);

  // Ctrl + wheel smooth zooming
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((z) => Math.max(0.4, Math.min(3, +(z + delta).toFixed(2))));
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [pdfDoc]);

  const jumpToPage = useCallback((pageNum) => {
    const curPages = pagesRef.current;
    const clamped = Math.max(1, Math.min(curPages.length, pageNum));
    const desc = curPages[clamped - 1];
    const node = desc ? pageRefs.current[desc.id] : null;
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setCurrentPage(clamped);
  }, []);

  // Non-destructive page management: insert blank page before/after target or at end
  const handleInsertBlankPage = useCallback((targetPageId = null, placement = 'after') => {
    const curPages = pagesRef.current;
    if (!curPages.length) return;
    const { pages: nextPages, insertedPage, insertedPageNumber } = insertBlankPageOp(curPages, {
      placement,
      targetPageId,
      activePageNumber: currentPageRef.current,
      pageSizesMap: pageSizesRef.current,
      fallbackSize: defaultPageSize,
    });
    pagesRef.current = nextPages;
    setPages(nextPages);
    pushHistory(elementsRef.current, nextPages);
    currentPageRef.current = insertedPageNumber;
    setCurrentPage(insertedPageNumber);
    showToast(`Blank page added at page ${insertedPageNumber}`);
    requestAnimationFrame(() => {
      const node = pageRefs.current[insertedPage.id];
      node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, [defaultPageSize, pushHistory, showToast]);

  // Non-destructive page removal (confirms if page has edits; Undo restores page + edits)
  const handleRemovePage = useCallback((targetPageId = null) => {
    const curPages = pagesRef.current;
    if (curPages.length <= 1) {
      showToast('A document must have at least one page');
      return;
    }

    const preview = removePageOp(curPages, {
      targetPageId,
      activePageNumber: currentPageRef.current,
    });
    if (!preview.ok) {
      if (preview.reason === 'last-page') {
        showToast('A document must have at least one page');
      }
      return;
    }

    const { pages: nextPages, removedPage, removedIndex, nextActivePageNumber } = preview;
    const editCountOnPage = (elementsRef.current[removedPage.id] || []).length;
    if (editCountOnPage > 0) {
      const ok = window.confirm(
        `Page ${removedIndex + 1} has ${editCountOnPage} edit${editCountOnPage === 1 ? '' : 's'}. Remove this page? (You can undo with Ctrl+Z.)`
      );
      if (!ok) return;
    }

    pagesRef.current = nextPages;
    setPages(nextPages);
    delete pageRefs.current[removedPage.id];
    delete pageSizesRef.current[removedPage.id];

    // History snapshot retains previous elements map so Undo restores page + all edits atomically
    const nextElements = { ...elementsRef.current };
    const removedElementIds = new Set((nextElements[removedPage.id] || []).map((el) => el.id));
    delete nextElements[removedPage.id];
    setElementsByPage(nextElements);
    pushHistory(nextElements, nextPages);

    if (removedElementIds.size > 0) {
      setSelectedId((prev) => (prev && removedElementIds.has(prev) ? null : prev));
      setEditingId((prev) => (prev && removedElementIds.has(prev) ? null : prev));
    }
    currentPageRef.current = nextActivePageNumber;
    setCurrentPage(nextActivePageNumber);
    showToast(`Page ${removedIndex + 1} removed (Ctrl+Z to undo)`);
  }, [pushHistory, showToast]);

  // Non-destructive page reordering (all edits stay bound to logical page.id)
  const handleReorderPage = useCallback((fromIndex, toIndex) => {
    const result = reorderPagesOp(pagesRef.current, fromIndex, toIndex, currentPageRef.current);
    if (!result.changed) return;
    pagesRef.current = result.pages;
    setPages(result.pages);
    pushHistory(elementsRef.current, result.pages);
    currentPageRef.current = result.nextActivePageNumber;
    setCurrentPage(result.nextActivePageNumber);
    showToast(`Moved page ${fromIndex + 1} to ${toIndex + 1}`);
  }, [pushHistory, showToast]);

  const handleMovePage = useCallback((pageId, offset) => {
    const result = movePageByOffsetOp(pagesRef.current, pageId, offset, currentPageRef.current);
    if (!result.changed) return;
    pagesRef.current = result.pages;
    setPages(result.pages);
    pushHistory(elementsRef.current, result.pages);
    currentPageRef.current = result.nextActivePageNumber;
    setCurrentPage(result.nextActivePageNumber);
  }, [pushHistory]);

  const addElement = useCallback((pageId, el, startEditingText = false) => {
    setElementsByPage((prev) => {
      const next = {
        ...prev,
        [pageId]: [...(prev[pageId] || []), el],
      };
      pushHistory(next, pagesRef.current);
      return next;
    });
    setSelectedId(el.id);
    if (startEditingText) setEditingId(el.id);
    else setEditingId(null);
    setTool('select');
  }, [pushHistory]);

  const updateElement = useCallback((pageId, id, patch, recordHistory = true) => {
    setElementsByPage((prev) => {
      const list = prev[pageId];
      if (!list) return prev;
      const nextList = list.map((el) => {
        if (el.id !== id) return el;
        const updated = { ...el, ...patch };
        if (updated.type === 'text') {
          lastTextStyleRef.current = {
            fontId: updated.fontId,
            fontSize: updated.fontSize,
            color: updated.color,
            align: updated.align || 'left',
            bold: !!updated.bold,
            italic: !!updated.italic,
          };
        }
        return updated;
      });
      const next = { ...prev, [pageId]: nextList };
      if (recordHistory) pushHistory(next, pagesRef.current);
      else if (!isDirtyRef.current) {
        isDirtyRef.current = true;
        setIsDirty(true);
      }
      return next;
    });
  }, [pushHistory]);

  const handleAddTextAt = useCallback((pageId, x, y, pageSize, initialText = '') => {
    const style = lastTextStyleRef.current;
    const width = Math.min(260, Math.max(140, (pageSize?.width || 595) - x - 24));
    const el = {
      id: makeId(),
      type: 'text',
      text: initialText,
      x: Math.max(12, Math.min(x, (pageSize?.width || 595) - width)),
      y: Math.max(12, Math.min(y - 8, (pageSize?.height || 842) - 40)),
      width,
      spaceBefore: 0,
      spaceAfter: 0,
      ...style,
    };
    addElement(pageId, el, !initialText);
  }, [addElement]);

  const handleAddCoverAt = useCallback((pageId, x, y) => {
    const el = {
      id: makeId(),
      type: 'cover',
      x: Math.max(0, x - 60),
      y: Math.max(0, y - 14),
      width: 120,
      height: 28,
      color: '#FFFFFF',
      spaceBefore: 0,
      spaceAfter: 0,
    };
    addElement(pageId, el, false);
  }, [addElement]);

  const insertImageFile = useCallback(async (pageId, file, dropX, dropY, options = {}) => {
    if (!file || !file.type.startsWith('image/') || !pageId) return;
    try {
      const src = await readFileAsDataUrl(file);
      const { w, h } = await measureImage(src);
      const pageSize = pageSizesRef.current[pageId] || { width: 595, height: 842 };

      const maxW = options.inFlow ? pageSize.width - FLOW_MARGIN_X * 2 : pageSize.width * 0.55;
      const maxH = pageSize.height * 0.45;
      let width = w;
      let height = h;
      const scale = Math.min(1, maxW / width, maxH / height);
      width = Math.max(40, width * scale);
      height = Math.max(30, height * scale);

      const flow = options.inFlow ? 'flow' : 'free';
      const align = options.align || 'center';
      const existingList = elementsRef.current[pageId] || EMPTY_ELEMENTS;

      const x =
        dropX != null
          ? Math.max(0, Math.min(dropX - width / 2, pageSize.width - width))
          : options.inFlow
            ? getAlignedX(pageSize.width, width, align)
            : (pageSize.width - width) / 2;

      const y =
        dropY != null
          ? Math.max(0, Math.min(dropY - height / 2, pageSize.height - height))
          : options.inFlow
            ? getNextFlowY(existingList, pageSize.height, height)
            : Math.max(40, (pageSize.height - height) * 0.35);

      addElement(pageId, {
        id: makeId(),
        type: 'image',
        src,
        x,
        y,
        width,
        height,
        opacity: 1,
        flow,
        align,
        spaceBefore: options.inFlow ? 12 : 0,
        spaceAfter: options.inFlow ? 12 : 0,
      });
      if (!options.silent) {
        showToast(options.inFlow ? 'Image placed in flow' : 'Image added');
      }
    } catch {
      showToast('Could not read that image');
    }
  }, [addElement, showToast]);

  const handleReplaceSelectedImage = useCallback(async (file) => {
    if (!selectedInfo || selectedInfo.element.type !== 'image' || !file || !file.type.startsWith('image/')) {
      return;
    }
    try {
      const src = await readFileAsDataUrl(file);
      const { w, h } = await measureImage(src);
      const el = selectedInfo.element;
      const newHeight = w > 0 ? Math.max(24, (el.width / w) * h) : el.height;
      updateElement(selectedInfo.pageId, el.id, { src, height: newHeight }, true);
      showToast('Image replaced');
    } catch {
      showToast('Could not read that image');
    }
  }, [selectedInfo, updateElement, showToast]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedInfo) return;
    const { pageId, element } = selectedInfo;
    const clone = {
      ...element,
      id: makeId(),
      x: element.x + 16,
      y: element.y + 16,
    };
    addElement(pageId, clone, false);
  }, [selectedInfo, addElement]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedInfo) return;
    const { pageId, element } = selectedInfo;
    setElementsByPage((prev) => {
      const next = {
        ...prev,
        [pageId]: (prev[pageId] || []).filter((e) => e.id !== element.id),
      };
      pushHistory(next, pagesRef.current);
      return next;
    });
    setSelectedId(null);
    setEditingId(null);
  }, [selectedInfo, pushHistory]);

  const handleReorderSelected = useCallback((dir) => {
    if (!selectedInfo) return;
    const { pageId, index } = selectedInfo;
    setElementsByPage((prev) => {
      const list = [...(prev[pageId] || [])];
      const targetIdx = dir === 'up' ? index + 1 : index - 1;
      if (targetIdx < 0 || targetIdx >= list.length) return prev;
      [list[index], list[targetIdx]] = [list[targetIdx], list[index]];
      const next = { ...prev, [pageId]: list };
      pushHistory(next, pagesRef.current);
      return next;
    });
  }, [selectedInfo, pushHistory]);

  const handleExport = useCallback(async () => {
    const sourceBytes = sourceBytesRef.current;
    if (!sourceBytes || isExporting) return;
    setIsExporting(true);
    setEditingId(null);
    try {
      const { exportEditedPdf } = await import('./pdfExport.js');
      const outBytes = await exportEditedPdf(sourceBytes, pagesRef.current, elementsByPage);
      const blob = new Blob([outBytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const base = (fileName || 'document.pdf').replace(/\.pdf$/i, '');
      a.href = url;
      a.download = `${base}-edited.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      isDirtyRef.current = false;
      setIsDirty(false);
      showToast('PDF saved');
    } catch (err) {
      console.error(err);
      showToast('Export failed — please check your items');
    } finally {
      setIsExporting(false);
    }
  }, [elementsByPage, fileName, isExporting, showToast]);

  // Global clipboard paste (Ctrl+V) for images and text
  useEffect(() => {
    if (!pdfDoc) return;

    const onPaste = async (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imageItem = items.find((it) => it.type.startsWith('image/'));
      const plainText = e.clipboardData?.getData('text/plain');
      const activeTag = document.activeElement?.tagName;
      const inInput = activeTag === 'TEXTAREA' || activeTag === 'INPUT';
      const targetPageDesc = getCurrentPageDescriptor();
      const targetPageId = targetPageDesc?.id;
      if (!targetPageId) return;

      // If user pasted an image (screenshot, copied graphic, etc.)
      if (imageItem && (!inInput || !plainText)) {
        e.preventDefault();
        const blob = imageItem.getAsFile();
        if (blob) {
          await insertImageFile(targetPageId, blob, null, null, { inFlow: true, silent: true });
          showToast('Image pasted into flow');
        }
        return;
      }

      // If user pasted text while NOT focused inside an editor input
      if (!inInput && plainText && plainText.trim()) {
        e.preventDefault();
        const pageSize = pageSizesRef.current[targetPageId] || { width: 595, height: 842 };
        const style = lastTextStyleRef.current;
        const width = Math.min(340, Math.max(180, pageSize.width * 0.56));
        addElement(
          targetPageId,
          {
            id: makeId(),
            type: 'text',
            text: plainText,
            x: (pageSize.width - width) / 2,
            y: Math.max(60, pageSize.height * 0.3),
            width,
            spaceBefore: 0,
            spaceAfter: 0,
            ...style,
          },
          false
        );
        showToast('Text pasted — pick any font above');
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [pdfDoc, getCurrentPageDescriptor, insertImageFile, addElement, showToast]);

  // Keyboard shortcuts tailored for laptop editing
  useEffect(() => {
    if (!pdfDoc) return;

    const onKeyDown = (e) => {
      const activeTag = document.activeElement?.tagName;
      const typing = activeTag === 'TEXTAREA' || activeTag === 'INPUT';
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleExport();
        return;
      }

      if (typing) return;

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'y') || (mod && e.shiftKey && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd' && selectedId) {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }

      if (e.key === 'Escape') {
        setSelectedId(null);
        setEditingId(null);
        setTool('select');
        return;
      }

      if (!mod) {
        if (e.key.toLowerCase() === 'v') setTool('select');
        else if (e.key.toLowerCase() === 't') setTool('text');
        else if (e.key.toLowerCase() === 'c') setTool('cover');
        else if (e.key.toLowerCase() === 'i') imageInputRef.current?.click();
      }

      // Arrow keys nudge selected element smoothly
      if (selectedInfo && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const { pageId, element } = selectedInfo;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        updateElement(pageId, element.id, { x: element.x + dx, y: element.y + dy }, true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    pdfDoc,
    selectedId,
    selectedInfo,
    handleExport,
    handleUndo,
    handleRedo,
    handleDuplicateSelected,
    handleDeleteSelected,
    updateElement,
  ]);

  // Warn before closing with unsaved edits (handled cleanly by Electron will-prevent-unload)
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Stable UI callbacks so memoized child components avoid unnecessary re-renders
  const handleSelectElement = useCallback((id) => {
    setSelectedId(id);
    setEditingId((prev) => (prev === id ? prev : null));
  }, []);

  const handleStartEdit = useCallback((id) => {
    setSelectedId(id);
    setEditingId(id);
  }, []);

  const handleStopEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleDropImage = useCallback(
    (pg, file, x, y) => insertImageFile(pg, file, x, y),
    [insertImageFile]
  );

  const handleToolChange = useCallback((t) => {
    setTool(t);
    setEditingId(null);
  }, []);

  const handleAddImageClick = useCallback(() => {
    imageInputRef.current?.click();
  }, []);

  const handleOpenClick = useCallback(() => {
    pdfInputRef.current?.click();
  }, []);

  const handleTogglePin = useCallback(() => {
    setToolbarPinned((v) => !v);
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setShowSidebar((v) => !v);
  }, []);

  const handleFitWidth = useCallback(() => {
    const desc = getCurrentPageDescriptor();
    const size = desc ? pageSizesRef.current[desc.id] : null;
    setZoom(fitWidthForPage(size?.width));
  }, [fitWidthForPage, getCurrentPageDescriptor]);

  const handleInspectorChange = useCallback(
    (patch) => {
      if (!selectedInfo) return;
      const { pageId, element } = selectedInfo;
      const pageSize = pageSizesRef.current[pageId] || defaultPageSize;

      // Support flow alignment & fit-width helpers cleanly for images
      if (element.type === 'image') {
        const nextPatch = { ...patch };
        if (patch.__fitWidth) {
          delete nextPatch.__fitWidth;
          const targetW = Math.max(80, pageSize.width - FLOW_MARGIN_X * 2);
          const ratio = element.width > 0 ? element.height / element.width : 1;
          nextPatch.width = targetW;
          nextPatch.height = Math.max(40, Math.min(pageSize.height - 64, targetW * ratio));
          nextPatch.x = getAlignedX(pageSize.width, targetW, element.align || 'center');
        } else if (patch.align) {
          nextPatch.x = getAlignedX(pageSize.width, element.width, patch.align);
        } else if (patch.flow === 'flow') {
          const targetAlign = element.align || 'center';
          nextPatch.align = targetAlign;
          nextPatch.x = getAlignedX(pageSize.width, element.width, targetAlign);
          if ((element.spaceBefore || 0) === 0 && (element.spaceAfter || 0) === 0) {
            nextPatch.spaceBefore = 12;
            nextPatch.spaceAfter = 12;
          }
        }
        updateElement(pageId, element.id, nextPatch, true);
        return;
      }

      updateElement(pageId, element.id, patch, true);
    },
    [selectedInfo, defaultPageSize, updateElement]
  );

  const handleReplaceImageClick = useCallback(() => {
    replaceImageInputRef.current?.click();
  }, []);

  const handleInsertBlankAtCurrent = useCallback(() => {
    handleInsertBlankPage(null);
  }, [handleInsertBlankPage]);

  const handleRemoveCurrentPage = useCallback(() => {
    handleRemovePage(null);
  }, [handleRemovePage]);

  const selectedPageId = selectedInfo?.pageId ?? null;

  const resetDragOverlay = useCallback(() => {
    dragCounterRef.current = 0;
    setIsDraggingFile(false);
  }, []);

  // Fallback: reset drag counter & hide overlay if a drag finishes outside the drop zone
  useEffect(() => {
    window.addEventListener('dragend', resetDragOverlay);
    return () => {
      window.removeEventListener('dragend', resetDragOverlay);
    };
  }, [resetDragOverlay]);

  // Window-wide drag and drop for PDFs (and images when a doc is open)
  const handleWindowDragEnter = (e) => {
    if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
      e.preventDefault();
      dragCounterRef.current += 1;
      setIsDraggingFile(true);
    }
  };

  const handleWindowDragOver = (e) => {
    if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
      e.preventDefault();
      if (!isDraggingFile) setIsDraggingFile(true);
    }
  };

  const handleWindowDragLeave = (e) => {
    if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsDraggingFile(false);
      }
    }
  };

  const handleWindowDrop = (e) => {
    e.preventDefault();
    try {
      const files = Array.from(e.dataTransfer?.files || []);
      const pdfFile = files.find(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (pdfFile) {
        handleOpenPdfFile(pdfFile);
        return;
      }
      const imgFile = files.find((f) => f.type.startsWith('image/'));
      if (imgFile && pdfDoc) {
        const desc = getCurrentPageDescriptor();
        if (desc) insertImageFile(desc.id, imgFile, null, null, { inFlow: true });
      }
    } finally {
      dragCounterRef.current = 0;
      setIsDraggingFile(false);
    }
  };

  return (
    <div
      className={`app-shell ${isDraggingFile ? 'dragging-file' : ''} ${pdfDoc && !isTopBarVisible ? 'reading-mode' : ''}`}
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
    >
      {/* Hidden file inputs */}
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          handleOpenPdfFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={async (e) => {
          const files = Array.from(e.target.files || []);
          const desc = getCurrentPageDescriptor();
          if (files.length && desc) {
            for (const f of files) {
              await insertImageFile(desc.id, f, null, null, { inFlow: true, silent: files.length > 1 });
            }
            if (files.length > 1) showToast(`${files.length} images placed in flow`);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={replaceImageInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleReplaceSelectedImage(f);
          e.target.value = '';
        }}
      />

      <Toolbar
        fileName={fileName}
        hasDoc={!!pdfDoc}
        tool={tool}
        onToolChange={handleToolChange}
        onAddImageClick={handleAddImageClick}
        onOpenClick={handleOpenClick}
        onNewBlank={handleNewBlankPdf}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={historyState.index > 0}
        canRedo={historyState.index < historyState.stack.length - 1}
        onExport={handleExport}
        isExporting={isExporting}
        editCount={totalEditCount}
        isVisible={isTopBarVisible}
        isPinned={toolbarPinned}
        onTogglePin={handleTogglePin}
        user={user}
        onSignInClick={handleOpenAuthModal}
        onSignOutClick={handleSignOut}
      />

      {pdfDoc && !isTopBarVisible && (
        <div className="top-whisper" aria-hidden="true">
          <span />
        </div>
      )}

      {pdfDoc ? (
        <>
          {selectedInfo && (
            <div className="inspector-host">
              <Inspector
                element={selectedInfo.element}
                onChange={handleInspectorChange}
                onDuplicate={handleDuplicateSelected}
                onDelete={handleDeleteSelected}
                onReorder={handleReorderSelected}
                onReplaceImage={handleReplaceImageClick}
              />
            </div>
          )}

          <div className="workspace">
            {showSidebar && (
              <PageThumbnails
                pdfDoc={pdfDoc}
                pages={pages}
                defaultPageSize={defaultPageSize}
                currentPage={currentPage}
                elementsByPage={elementsByPage}
                onSelectPage={jumpToPage}
                onInsertBlank={handleInsertBlankPage}
                onRemovePage={handleRemovePage}
                onReorderPage={handleReorderPage}
                onMovePage={handleMovePage}
              />
            )}

            <main
              ref={scrollContainerRef}
              className="canvas-scroll"
              onMouseDown={(e) => {
                if (e.target === scrollContainerRef.current) {
                  setSelectedId(null);
                  setEditingId(null);
                }
              }}
            >
              {pages.map((pageDesc, idx) => {
                const pageNum = idx + 1;
                const isPageSelected = selectedPageId === pageDesc.id;
                return (
                  <PdfPage
                    key={pageDesc.id}
                    pageId={pageDesc.id}
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    sourcePageNumber={pageDesc.sourcePageNumber}
                    defaultPageSize={
                      pageDesc.width && pageDesc.height
                        ? { width: pageDesc.width, height: pageDesc.height }
                        : defaultPageSize
                    }
                    zoom={zoom}
                    tool={tool}
                    elements={elementsByPage[pageDesc.id] || EMPTY_ELEMENTS}
                    selectedId={isPageSelected ? selectedId : null}
                    editingId={isPageSelected ? editingId : null}
                    onSelectElement={handleSelectElement}
                    onStartEdit={handleStartEdit}
                    onStopEdit={handleStopEdit}
                    onUpdateElement={updateElement}
                    onCommitHistory={commitCurrentHistory}
                    onAddTextAt={handleAddTextAt}
                    onAddCoverAt={handleAddCoverAt}
                    onDropImage={handleDropImage}
                    onDropComplete={resetDragOverlay}
                    onRegisterPageRef={registerPageRef}
                  />
                );
              })}
            </main>
          </div>

          <BottomBar
            currentPage={currentPage}
            pageCount={pageCount}
            zoom={zoom}
            onZoomChange={setZoom}
            onFitWidth={handleFitWidth}
            onPageJump={jumpToPage}
            onInsertBlankPage={handleInsertBlankAtCurrent}
            onRemoveCurrentPage={handleRemoveCurrentPage}
            showSidebar={showSidebar}
            onToggleSidebar={handleToggleSidebar}
            isVisible={isBottomBarVisible}
          />
        </>
      ) : (
        <main className="empty-state">
          <div className="drop-card">
            <div className="drop-icon">
              <FileUp size={26} strokeWidth={1.8} />
            </div>
            <h1 className="drop-title">Drop a PDF here</h1>
            <p className="drop-sub">
              A quiet space to type, paste text in handwriting fonts, and paste images onto any PDF.
            </p>
            <div className="drop-actions">
              <button
                type="button"
                className="drop-primary"
                onClick={() => pdfInputRef.current?.click()}
              >
                <FileUp size={16} />
                Open PDF
              </button>
              <button type="button" className="drop-secondary" onClick={handleNewBlankPdf}>
                <FilePlus2 size={16} />
                Blank Page
              </button>
            </div>
            <div className="drop-hints">
              <span>
                <span className="kbd">Ctrl+V</span> Paste image or text
              </span>
              <span>
                <span className="kbd">T</span> Add text
              </span>
              <span>
                <span className="kbd">Ctrl+S</span> Save
              </span>
            </div>
          </div>
        </main>
      )}

      <AuthModal
        isOpen={authModalOpen}
        onClose={handleCloseAuthModal}
        onSignedIn={handleSignedIn}
      />

      {!isOnline && (
        <div className="offline-pill" role="status" aria-live="polite">
          Offline · saved locally
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
