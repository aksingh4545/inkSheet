import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import Toolbar from './components/Toolbar.jsx';
import Inspector from './components/Inspector.jsx';
import PageThumbnails from './components/PageThumbnails.jsx';
import PdfPage from './components/PdfPage.jsx';
import BottomBar from './components/BottomBar.jsx';
import AuthModal from './components/AuthModal.jsx';
import ProjectHub from './components/ProjectHub.jsx';
import CreateProjectModal from './components/CreateProjectModal.jsx';
import { DEFAULT_FONT_ID } from './fonts.js';
import { subscribeToAuthChanges, signOutUser } from './firebase.js';
import { FLOW_MARGIN_X, getAlignedX, getNextFlowY } from './layoutUtils.js';
import {
  applyStyleToRange,
  clearAllHighlights,
  getActiveListType,
  getBaseTextStyle,
  getSelectionStyleState,
  toggleInlineStyleOnRange,
  toggleListOnSelection,
} from './richTextUtils.js';
import {
  insertBlankPage as insertBlankPageOp,
  removePage as removePageOp,
  reorderPages as reorderPagesOp,
  movePageByOffset as movePageByOffsetOp,
} from './pageOperations.js';
import {
  listProjects,
  createProject,
  loadProject,
  saveProjectState,
  renameProject,
  deleteProject,
  makeProjectId,
  stripPdfExtension,
} from './persistence.js';
import { generateProjectPreview } from './previewUtils.js';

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
  const [view, setView] = useState('hub'); // 'hub' | 'editor'
  const [projects, setProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [activeProjectId, setActiveProjectId] = useState(null);
  const [projectName, setProjectName] = useState('');
  const [saveStatus, setSaveStatus] = useState('saved'); // 'saved' | 'saving' | 'error'
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createModalFile, setCreateModalFile] = useState(null);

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
  const [penSettings, setPenSettings] = useState({
    color: '#111111',
    strokeWidth: 2.5,
    opacity: 1,
  });
  const [elementsByPage, setElementsByPage] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [textSelection, setTextSelection] = useState(null); // { elementId, start, end }
  const textSelectionRef = useRef(null);
  const typingStyleRef = useRef(null); // { elementId, style: { bold?, italic?, color?, highlight? } }
  const [typingStyleTick, setTypingStyleTick] = useState(0);
  const [pendingTextSelection, setPendingTextSelection] = useState(null);
  const selectionSeqRef = useRef(0);
  const [isDirty, setIsDirty] = useState(false);

  // Unified undo / redo history stack (atomic snapshots of pages + elements, zero drift)
  const [historyState, setHistoryState] = useState(() => ({
    stack: [{ pages: [], elements: {} }],
    index: 0,
  }));
  const activeProjectIdRef = useRef(null);
  activeProjectIdRef.current = activeProjectId;
  const projectNameRef = useRef('');
  projectNameRef.current = projectName;
  const fileNameRef = useRef('');
  fileNameRef.current = fileName;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const elementsRef = useRef(elementsByPage);
  elementsRef.current = elementsByPage;
  const historyRef = useRef(historyState);
  historyRef.current = historyState;
  const pdfDocRef = useRef(null);
  const currentPageRef = useRef(1);
  currentPageRef.current = currentPage;
  const zoomRef = useRef(1.1);
  zoomRef.current = zoom;
  const scrollTopRef = useRef(0);
  const pendingRestoreRef = useRef(null); // { scrollTop, currentPage }
  const defaultPageSizeRef = useRef({ width: 595, height: 842 });
  defaultPageSizeRef.current = defaultPageSize;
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
  const isHydratingProjectRef = useRef(false);
  const saveTimerRef = useRef(null);
  const scrollSaveTimerRef = useRef(null);
  const quotaWarnedRef = useRef(false);
  const [user, setUser] = useState(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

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

  const refreshProjects = useCallback(async () => {
    try {
      const items = await listProjects();
      setProjects(items);
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  // Load project list on initial startup (runs v1 -> v2 IndexedDB migration automatically)
  useEffect(() => {
    refreshProjects();
  }, [refreshProjects]);

  const persistSnapshot = useCallback(
    async ({ projectId, updatePreview = false, touchUpdatedAt = true } = {}) => {
      const id = projectId || activeProjectIdRef.current;
      if (!id || !pdfDocRef.current) return { ok: false, reason: 'inactive' };

      const curPages = pagesRef.current;
      const curElements = elementsRef.current;
      const curPage = currentPageRef.current;
      const curZoom = zoomRef.current;
      const curScrollTop = scrollContainerRef.current?.scrollTop ?? scrollTopRef.current ?? 0;
      scrollTopRef.current = curScrollTop;

      let previewDataUrl = undefined;
      if (updatePreview && curPages.length > 0) {
        const firstPage = curPages[0];
        const firstPageEls = curElements[firstPage.id] || [];
        const isEmptyBlankFirst =
          firstPage.sourcePageNumber == null && firstPageEls.length === 0;
        previewDataUrl = isEmptyBlankFirst
          ? null
          : await generateProjectPreview(
              pdfDocRef.current,
              firstPage,
              firstPageEls,
              defaultPageSizeRef.current
            );
      }

      const res = await saveProjectState(id, {
        name: projectNameRef.current,
        fileName: fileNameRef.current,
        pages: curPages,
        elementsByPage: curElements,
        currentPage: curPage,
        zoom: curZoom,
        scrollTop: curScrollTop,
        isDirty: isDirtyRef.current,
        previewDataUrl,
        touchUpdatedAt,
      });

      if (res.ok) {
        setSaveStatus('saved');
      } else if (res.reason === 'quota') {
        setSaveStatus('error');
        if (!quotaWarnedRef.current) {
          quotaWarnedRef.current = true;
          showToast('Local storage full — save PDF to disk');
        }
      } else if (res.reason !== 'not-found') {
        setSaveStatus('error');
      }
      return res;
    },
    [showToast]
  );

  const flushCurrentProject = useCallback(
    async ({ updatePreview = false, touchUpdatedAt = null } = {}) => {
      const hadPendingSave = saveTimerRef.current != null;
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = null;
      if (!activeProjectIdRef.current || !pdfDocRef.current || isHydratingProjectRef.current) {
        return { ok: false, reason: 'inactive' };
      }
      const shouldTouch = touchUpdatedAt === null ? hadPendingSave : touchUpdatedAt;
      return persistSnapshot({ updatePreview, touchUpdatedAt: shouldTouch });
    },
    [persistSnapshot]
  );

  const scheduleScrollSave = useCallback(() => {
    clearTimeout(scrollSaveTimerRef.current);
    scrollSaveTimerRef.current = setTimeout(() => {
      scrollSaveTimerRef.current = null;
      if (!activeProjectIdRef.current || !pdfDocRef.current || isHydratingProjectRef.current) return;
      persistSnapshot({ updatePreview: false, touchUpdatedAt: false });
    }, 450);
  }, [persistSnapshot]);

  const loadPdfBytes = useCallback(
    async (
      bytes,
      { projectId, name, fileName: docFileName, isBlank = false, restored = null, deferHydrationRelease = false }
    ) => {
      isHydratingProjectRef.current = true;
      const copyForStorage = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      const loadingTask = pdfjsLib.getDocument({ data: copyForStorage.slice() });
      let doc;
      try {
        doc = await loadingTask.promise;
      } catch (err) {
        isHydratingProjectRef.current = false;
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
              kind: isBlank ? 'blank' : 'source',
              sourcePageNumber: isBlank ? null : i + 1,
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
      const initialScrollTop =
        typeof restored?.scrollTop === 'number' && restored.scrollTop >= 0
          ? restored.scrollTop
          : 0;

      pageRefs.current = {};
      pageSizesRef.current = {};
      activeProjectIdRef.current = projectId;
      setActiveProjectId(projectId);
      projectNameRef.current = name || stripPdfExtension(docFileName);
      setProjectName(projectNameRef.current);
      fileNameRef.current = docFileName || 'document.pdf';
      setFileName(fileNameRef.current);

      setPdfDoc(doc);
      defaultPageSizeRef.current = { width: vp.width, height: vp.height };
      setDefaultPageSize({ width: vp.width, height: vp.height });
      sourceBytesRef.current = copyForStorage;
      pagesRef.current = initialPages;
      setPages(initialPages);
      currentPageRef.current = initialPageNum;
      setCurrentPage(initialPageNum);
      zoomRef.current = initialZoom;
      setZoom(initialZoom);
      scrollTopRef.current = initialScrollTop;
      pendingRestoreRef.current =
        restored && (initialScrollTop > 0 || initialPageNum > 1)
          ? { scrollTop: initialScrollTop, currentPage: initialPageNum }
          : null;

      setShowSidebar(false);
      setToolbarPinned(false);
      setTopReveal(false);
      setBottomReveal(false);
      elementsRef.current = initialElements;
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
      quotaWarnedRef.current = false;
      setSaveStatus('saved');
      setView('editor');

      // Allow autosave effects to settle after React commits the restored state
      if (!deferHydrationRelease) {
        requestAnimationFrame(() => {
          isHydratingProjectRef.current = false;
        });
      }

      return { doc, initialPages, pageSize: { width: vp.width, height: vp.height } };
    },
    []
  );

  // Restore exact scroll offset / active page once editor pages mount
  useEffect(() => {
    if (view !== 'editor' || !pdfDoc || !pages.length) return;
    const pending = pendingRestoreRef.current;
    if (!pending) return;
    pendingRestoreRef.current = null;

    const rafId = requestAnimationFrame(() => {
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      if (pending.scrollTop > 0) {
        scroller.scrollTop = pending.scrollTop;
        scrollTopRef.current = pending.scrollTop;
      } else if (pending.currentPage > 1) {
        const desc = pagesRef.current[pending.currentPage - 1];
        const node = desc ? pageRefs.current[desc.id] : null;
        if (node) {
          node.scrollIntoView({ behavior: 'auto', block: 'start' });
          scrollTopRef.current = scroller.scrollTop;
        }
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [view, pdfDoc, pages.length]);

  // Debounced autosave whenever project state changes inside the editor
  useEffect(() => {
    if (view !== 'editor' || !pdfDoc || !activeProjectId || isHydratingProjectRef.current) return;
    setSaveStatus('saving');
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      persistSnapshot({ updatePreview: false, touchUpdatedAt: true });
    }, 400);
    return () => clearTimeout(saveTimerRef.current);
  }, [view, pdfDoc, activeProjectId, projectName, fileName, pages, elementsByPage, currentPage, zoom, isDirty, persistSnapshot]);

  // Flush any pending save right before the tab hides or unloads
  useEffect(() => {
    const flushOnLeave = () => {
      if (!activeProjectIdRef.current || !pdfDocRef.current || isHydratingProjectRef.current) return;
      const hadPendingSave = saveTimerRef.current != null;
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = null;
      persistSnapshot({ updatePreview: false, touchUpdatedAt: hadPendingSave });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushOnLeave();
    };
    window.addEventListener('pagehide', flushOnLeave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushOnLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistSnapshot]);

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

  const handleOpenCreateModal = useCallback((file = null) => {
    setCreateModalFile(file || null);
    setCreateModalOpen(true);
  }, []);

  const handleCloseCreateModal = useCallback(() => {
    setCreateModalOpen(false);
    setCreateModalFile(null);
  }, []);

  const handleReturnToHub = useCallback(async () => {
    setEditingId(null);
    setSelectedId(null);
    if (activeProjectIdRef.current && pdfDocRef.current) {
      setSaveStatus('saving');
      await flushCurrentProject({ updatePreview: true });
    }
    const prevDoc = pdfDocRef.current;
    pdfDocRef.current = null;
    if (prevDoc) prevDoc.destroy?.();

    activeProjectIdRef.current = null;
    setActiveProjectId(null);
    projectNameRef.current = '';
    setProjectName('');
    fileNameRef.current = '';
    setFileName('');
    sourceBytesRef.current = null;
    setPdfDoc(null);
    pagesRef.current = [];
    setPages([]);
    elementsRef.current = {};
    setElementsByPage({});
    setShowSidebar(false);
    setToolbarPinned(false);
    setTopReveal(false);
    setBottomReveal(false);
    setTool('select');
    isDirtyRef.current = false;
    setIsDirty(false);
    setView('hub');
    refreshProjects();
  }, [flushCurrentProject, refreshProjects]);

  const handleOpenProject = useCallback(
    async (projectId) => {
      if (!projectId) return;
      if (activeProjectIdRef.current && pdfDocRef.current) {
        await flushCurrentProject({ updatePreview: true });
      }
      try {
        const saved = await loadProject(projectId);
        if (!saved?.sourceBytes) {
          showToast('Could not load that project');
          await refreshProjects();
          return;
        }
        await loadPdfBytes(saved.sourceBytes, {
          projectId: saved.id,
          name: saved.name,
          fileName: saved.fileName,
          isBlank: saved.isBlank,
          restored: saved,
        });
        const editCount = Object.values(saved.elementsByPage || {}).reduce(
          (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
          0
        );
        if (editCount > 0) {
          showToast(
            `Resumed ${saved.name} · page ${saved.currentPage} (${editCount} edit${editCount === 1 ? '' : 's'})`
          );
        } else if (saved.currentPage > 1) {
          showToast(`Resumed ${saved.name} · page ${saved.currentPage}`);
        } else {
          showToast(`Opened ${saved.name}`);
        }
      } catch {
        showToast('Could not open that project');
      }
    },
    [flushCurrentProject, loadPdfBytes, refreshProjects, showToast]
  );

  const handleCreateProject = useCallback(
    async ({ name, mode, file }) => {
      if (activeProjectIdRef.current && pdfDocRef.current) {
        await flushCurrentProject({ updatePreview: true });
      }

      const isBlank = mode === 'blank';
      let bytes;
      let docFileName;
      if (isBlank) {
        const { createBlankPdfBytes } = await import('./pdfExport.js');
        bytes = await createBlankPdfBytes();
        docFileName = `${name.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'Untitled'}.pdf`;
      } else {
        const buffer = await file.arrayBuffer();
        bytes = new Uint8Array(buffer);
        docFileName = file.name || `${name}.pdf`;
      }

      const projectId = makeProjectId();
      const loaded = await loadPdfBytes(bytes, {
        projectId,
        name,
        fileName: docFileName,
        isBlank,
        restored: null,
        deferHydrationRelease: true,
      });

      try {
        const firstPage = loaded.initialPages[0];
        const previewDataUrl = isBlank
          ? null
          : await generateProjectPreview(loaded.doc, firstPage, [], loaded.pageSize);

        const saved = await createProject({
          id: projectId,
          name,
          fileName: docFileName,
          sourceBytes: bytes,
          pages: loaded.initialPages,
          elementsByPage: {},
          currentPage: 1,
          zoom: zoomRef.current,
          isBlank,
          previewDataUrl,
        });

        if (!saved.ok && saved.reason === 'quota') {
          quotaWarnedRef.current = true;
          setSaveStatus('error');
          showToast('Local storage full — save PDF to disk');
        } else {
          setSaveStatus('saved');
          showToast(
            isBlank
              ? `Created "${name}" — press T to type or move to top edge for tools`
              : `Created "${name}" — move cursor to top edge for tools`
          );
        }
      } finally {
        requestAnimationFrame(() => {
          isHydratingProjectRef.current = false;
        });
      }

      refreshProjects();
    },
    [flushCurrentProject, loadPdfBytes, refreshProjects, showToast]
  );

  const handleRenameProject = useCallback(
    async (projectId, newName) => {
      const res = await renameProject(projectId, newName);
      if (!res.ok) {
        showToast('Could not rename project');
        return;
      }
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, name: res.project.name, updatedAt: res.project.updatedAt } : p))
      );
      if (activeProjectIdRef.current === projectId) {
        projectNameRef.current = res.project.name;
        setProjectName(res.project.name);
      }
      showToast(`Renamed to "${res.project.name}"`);
    },
    [showToast]
  );

  const handleDeleteProject = useCallback(
    async (project) => {
      if (!project) return;
      const ok = window.confirm(
        `Delete "${project.name}"?\nThis permanently removes the project and all its saved annotations.`
      );
      if (!ok) return;
      const res = await deleteProject(project.id);
      if (!res.ok) {
        showToast('Could not delete project');
        return;
      }
      setProjects((prev) => prev.filter((p) => p.id !== project.id));
      showToast(`Deleted "${project.name}"`);
    },
    [showToast]
  );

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
      scrollTopRef.current = scroller.scrollTop;
      scheduleScrollSave();
      if (rafId == null) {
        rafId = requestAnimationFrame(updateOnScroll);
      }
    };

    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId != null) cancelAnimationFrame(rafId);
    };
  }, [pageCount, scheduleScrollSave]);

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
      locked: false,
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

  // Stay in Pen mode after lifting mouse so user can write continuously
  const handleAddDrawing = useCallback((pageId, drawingData) => {
    const el = {
      id: makeId(),
      type: 'drawing',
      ...drawingData,
    };
    setElementsByPage((prev) => {
      const next = {
        ...prev,
        [pageId]: [...(prev[pageId] || []), el],
      };
      pushHistory(next, pagesRef.current);
      return next;
    });
  }, [pushHistory]);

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
        locked: false,
        spaceBefore: 0,
        spaceAfter: 0,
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
    if (selectedInfo.element.locked) {
      showToast('Image is locked — unlock it first');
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
      ...(element.type === 'image' || element.type === 'text' || element.type === 'drawing'
        ? { locked: false }
        : {}),
      ...(Array.isArray(element.runs) ? { runs: element.runs.map((r) => ({ ...r })) } : {}),
      ...(Array.isArray(element.points) ? { points: element.points.map((p) => ({ ...p })) } : {}),
    };
    addElement(pageId, clone, false);
  }, [selectedInfo, addElement]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedInfo) return;
    const { pageId, element } = selectedInfo;
    if (element.locked) {
      showToast(
        element.type === 'text'
          ? 'Text block is locked — unlock it first to delete'
          : 'Image is locked — unlock it first to delete'
      );
      return;
    }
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
  }, [selectedInfo, pushHistory, showToast]);

  const handleReorderSelected = useCallback((dir) => {
    if (!selectedInfo) return;
    const { pageId, element, index } = selectedInfo;
    if (element.locked) {
      showToast(
        element.type === 'text'
          ? 'Text block is locked — unlock it first'
          : 'Image is locked — unlock it first'
      );
      return;
    }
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
      const base = (projectNameRef.current || fileName || 'document.pdf').replace(/\.pdf$/i, '');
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
            locked: false,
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
        else if (e.key.toLowerCase() === 'p') {
          setSelectedId(null);
          setEditingId(null);
          setTool('pen');
        }
        else if (e.key.toLowerCase() === 'c') setTool('cover');
        else if (e.key.toLowerCase() === 'i') imageInputRef.current?.click();
      }

      // Arrow keys nudge selected element smoothly
      if (selectedInfo && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const { pageId, element } = selectedInfo;
        if (element.locked) return;
        const step = e.shiftKey ? 10 : 1;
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

  // Warn before closing ONLY if auto-save failed (e.g., quota full)
  useEffect(() => {
    if (view !== 'editor' || saveStatus !== 'error') return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [view, saveStatus]);

  // Stable UI callbacks so memoized child components avoid unnecessary re-renders
  const handleSelectElement = useCallback((id) => {
    setSelectedId(id);
    setEditingId((prev) => (prev === id ? prev : null));
    if (textSelectionRef.current?.elementId !== id) {
      textSelectionRef.current = null;
      setTextSelection(null);
      typingStyleRef.current = null;
    }
  }, []);

  const handleStartEdit = useCallback((id) => {
    // Prevent entering edit mode on locked text blocks
    for (const list of Object.values(elementsRef.current)) {
      const found = list.find((el) => el.id === id);
      if (found) {
        if (found.locked) return;
        break;
      }
    }
    setSelectedId(id);
    setEditingId(id);
  }, []);

  const handleStopEdit = useCallback(() => {
    setEditingId(null);
    typingStyleRef.current = null;
  }, []);

  const handleTextSelectionChange = useCallback((nextSel) => {
    if (!nextSel) {
      textSelectionRef.current = null;
      setTextSelection(null);
      return;
    }
    const prev = textSelectionRef.current;
    if (
      prev &&
      prev.elementId === nextSel.elementId &&
      prev.start === nextSel.start &&
      prev.end === nextSel.end
    ) {
      return;
    }
    textSelectionRef.current = nextSel;
    setTextSelection(nextSel);
    // Reset pending typing style when caret moves or selection changes
    if (
      prev &&
      typingStyleRef.current?.elementId === nextSel.elementId &&
      (prev.start !== nextSel.start || prev.end !== nextSel.end)
    ) {
      typingStyleRef.current = null;
      setTypingStyleTick((t) => t + 1);
    }
  }, []);

  const handleConsumePendingSelection = useCallback((seq) => {
    setPendingTextSelection((prev) => (prev && prev.seq === seq ? null : prev));
  }, []);

  const handleDropImage = useCallback(
    (pg, file, x, y) => insertImageFile(pg, file, x, y),
    [insertImageFile]
  );

  const handleToolChange = useCallback((t) => {
    setTool(t);
    setEditingId(null);
    if (t === 'pen') {
      setSelectedId(null);
    }
  }, []);

  const handlePenSettingsChange = useCallback((patch) => {
    setPenSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleAddImageClick = useCallback(() => {
    imageInputRef.current?.click();
  }, []);

  const handleOpenClick = useCallback(() => {
    handleOpenCreateModal(null);
  }, [handleOpenCreateModal]);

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

      // Support flow alignment, fit-width & lock helpers cleanly for images
      if (element.type === 'image') {
        if (Object.prototype.hasOwnProperty.call(patch, 'locked')) {
          const nextLocked = Boolean(patch.locked);
          updateElement(pageId, element.id, { locked: nextLocked }, true);
          showToast(nextLocked ? 'Image locked' : 'Image unlocked');
          return;
        }
        if (element.locked) {
          return;
        }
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
        }
        updateElement(pageId, element.id, nextPatch, true);
        return;
      }

      if (element.type === 'text') {
        if (Object.prototype.hasOwnProperty.call(patch, 'locked')) {
          const nextLocked = Boolean(patch.locked);
          updateElement(pageId, element.id, { locked: nextLocked }, true);
          if (nextLocked) {
            setEditingId((prev) => (prev === element.id ? null : prev));
            typingStyleRef.current = null;
          }
          showToast(nextLocked ? 'Text block locked' : 'Text block unlocked');
          return;
        }
        if (element.locked) {
          return;
        }
      }

      if (element.type === 'drawing') {
        if (Object.prototype.hasOwnProperty.call(patch, 'locked')) {
          const nextLocked = Boolean(patch.locked);
          updateElement(pageId, element.id, { locked: nextLocked }, true);
          showToast(nextLocked ? 'Drawing locked' : 'Drawing unlocked');
          return;
        }
        if (element.locked) {
          return;
        }
      }

      updateElement(pageId, element.id, patch, true);
    },
    [selectedInfo, defaultPageSize, updateElement, showToast]
  );

  // Inline-only text formatting handler (Bold, Italic, Font Color, Highlighter)
  const handleTextFormat = useCallback(
    (action) => {
      if (!selectedInfo || selectedInfo.element.type !== 'text') return;
      const { pageId, element } = selectedInfo;
      if (element.locked) {
        showToast('Text block is locked — unlock it first');
        return;
      }

      const sel = textSelectionRef.current;
      const hasRange =
        sel && sel.elementId === element.id && sel.end > sel.start && (element.text || '').length > 0;
      const baseStyle = getBaseTextStyle(element);

      // 1. Active inline selection: style ONLY the highlighted characters [start, end)
      if (hasRange) {
        let nextRuns = element.runs || [];
        if (action.toggle === 'bold' || action.toggle === 'italic') {
          const res = toggleInlineStyleOnRange(
            element.text,
            baseStyle,
            element.runs,
            sel.start,
            sel.end,
            action.toggle
          );
          nextRuns = res.runs;
        } else {
          nextRuns = applyStyleToRange(
            element.text,
            baseStyle,
            element.runs,
            sel.start,
            sel.end,
            action
          );
        }
        updateElement(pageId, element.id, { runs: nextRuns }, true);
        setPendingTextSelection({
          elementId: element.id,
          start: sel.start,
          end: sel.end,
          seq: ++selectionSeqRef.current,
        });
        return;
      }

      // 2. Actively editing with collapsed caret: set style for next typed characters without altering surrounding text
      if (editingId === element.id) {
        const curStyle =
          typingStyleRef.current?.elementId === element.id
            ? { ...typingStyleRef.current.style }
            : (() => {
                const probe = getSelectionStyleState(
                  element.text,
                  baseStyle,
                  element.runs,
                  sel?.start ?? 0,
                  sel?.end ?? 0
                );
                return {
                  bold: probe.bold,
                  italic: probe.italic,
                  color: probe.color,
                  highlight: probe.highlight,
                };
              })();

        if (action.toggle === 'bold') curStyle.bold = !curStyle.bold;
        else if (action.toggle === 'italic') curStyle.italic = !curStyle.italic;
        else if (action.color) curStyle.color = action.color;
        else if (Object.prototype.hasOwnProperty.call(action, 'highlight')) {
          if (action.highlight === null) {
            curStyle.highlight = null;
          } else {
            curStyle.highlight = action.highlight;
          }
        }
        typingStyleRef.current = { elementId: element.id, style: curStyle };
        setTypingStyleTick((t) => t + 1);
        return;
      }

      // 3. Whole block selected (not editing): update default block style or clear all highlights
      if (Object.prototype.hasOwnProperty.call(action, 'highlight')) {
        if (action.highlight === null) {
          const cleared = clearAllHighlights(element.runs, (element.text || '').length);
          updateElement(pageId, element.id, { runs: cleared }, true);
          showToast('Highlights cleared');
        } else {
          showToast('Double-click and highlight text to apply highlighter');
        }
        return;
      }
      if (action.toggle === 'bold') {
        updateElement(pageId, element.id, { bold: !element.bold }, true);
      } else if (action.toggle === 'italic') {
        updateElement(pageId, element.id, { italic: !element.italic }, true);
      } else if (action.color) {
        updateElement(pageId, element.id, { color: action.color }, true);
      }
    },
    [selectedInfo, editingId, updateElement, showToast]
  );

  // Numbered (1. 2. 3.) & Bullet (• ) list toggle handler for text blocks
  const handleToggleList = useCallback(
    (listType) => {
      if (!selectedInfo || selectedInfo.element.type !== 'text') return;
      const { pageId, element } = selectedInfo;
      if (element.locked) {
        showToast('Text block is locked — unlock it first');
        return;
      }

      const text = element.text || '';
      const isEditingThis = editingId === element.id;
      const sel = textSelectionRef.current;
      const start =
        isEditingThis && sel?.elementId === element.id ? sel.start : 0;
      const end =
        isEditingThis && sel?.elementId === element.id ? sel.end : text.length;

      const res = toggleListOnSelection(text, element.runs, start, end, listType);
      const patch = { text: res.text };
      if ((element.runs && element.runs.length > 0) || res.runs.length > 0) {
        patch.runs = res.runs;
      }
      if (element.type === 'drawing') {
        if (Object.prototype.hasOwnProperty.call(patch, 'locked')) {
          const nextLocked = Boolean(patch.locked);
          updateElement(pageId, element.id, { locked: nextLocked }, true);
          showToast(nextLocked ? 'Drawing locked' : 'Drawing unlocked');
          return;
        }
        if (element.locked) {
          return;
        }
      }

      updateElement(pageId, element.id, patch, true);

      if (isEditingThis) {
        setPendingTextSelection({
          elementId: element.id,
          start: res.selectionStart,
          end: res.selectionEnd,
          seq: ++selectionSeqRef.current,
        });
      }
    },
    [selectedInfo, editingId, updateElement, showToast]
  );

  const activeTextStyle = useMemo(() => {
    if (!selectedInfo || selectedInfo.element.type !== 'text') return null;
    const el = selectedInfo.element;
    if (
      editingId === el.id &&
      typingStyleRef.current?.elementId === el.id
    ) {
      return {
        ...typingStyleRef.current.style,
        hasSelection: false,
      };
    }
    const sel =
      textSelection && textSelection.elementId === el.id
        ? textSelection
        : { start: 0, end: 0 };
    return getSelectionStyleState(el.text, getBaseTextStyle(el), el.runs, sel.start, sel.end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedInfo, editingId, textSelection, typingStyleTick]);

  const activeListType = useMemo(() => {
    if (!selectedInfo || selectedInfo.element.type !== 'text') return null;
    const el = selectedInfo.element;
    const sel =
      editingId === el.id && textSelection && textSelection.elementId === el.id
        ? textSelection
        : { start: 0, end: (el.text || '').length };
    return getActiveListType(el.text, sel.start, sel.end);
  }, [selectedInfo, editingId, textSelection]);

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
        handleOpenCreateModal(pdfFile);
        return;
      }
      const imgFile = files.find((f) => f.type.startsWith('image/'));
      if (imgFile && view === 'editor' && pdfDoc) {
        const desc = getCurrentPageDescriptor();
        if (desc) insertImageFile(desc.id, imgFile, null, null, { inFlow: true });
      }
    } finally {
      dragCounterRef.current = 0;
      setIsDraggingFile(false);
    }
  };

  const hasDoc = view === 'editor' && !!pdfDoc;

  return (
    <div
      className={`app-shell ${isDraggingFile ? 'dragging-file' : ''} ${hasDoc && !isTopBarVisible ? 'reading-mode' : ''}`}
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
    >
      {/* Hidden file inputs */}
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
        projectName={projectName}
        fileName={fileName}
        hasDoc={hasDoc}
        tool={tool}
        onToolChange={handleToolChange}
        onAddImageClick={handleAddImageClick}
        onOpenClick={handleOpenClick}
        onGoHome={handleReturnToHub}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={historyState.index > 0}
        canRedo={historyState.index < historyState.stack.length - 1}
        onExport={handleExport}
        isExporting={isExporting}
        editCount={totalEditCount}
        saveStatus={saveStatus}
        isVisible={isTopBarVisible}
        isPinned={toolbarPinned}
        onTogglePin={handleTogglePin}
        user={user}
        onSignInClick={handleOpenAuthModal}
        onSignOutClick={handleSignOut}
      />

      {hasDoc && !isTopBarVisible && (
        <div className="top-whisper" aria-hidden="true">
          <span />
        </div>
      )}

      {hasDoc ? (
        <>
          {(selectedInfo || tool === 'pen') && (
            <div className="inspector-host">
              <Inspector
                element={selectedInfo?.element || null}
                tool={tool}
                penSettings={penSettings}
                onPenSettingsChange={handlePenSettingsChange}
                onChange={handleInspectorChange}
                onTextFormat={handleTextFormat}
                onToggleList={handleToggleList}
                activeTextStyle={activeTextStyle}
                activeListType={activeListType}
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
                    onAddDrawing={handleAddDrawing}
                    penSettings={penSettings}
                    onDropImage={handleDropImage}
                    onDropComplete={resetDragOverlay}
                    onRegisterPageRef={registerPageRef}
                    onTextSelectionChange={handleTextSelectionChange}
                    typingStyleRef={typingStyleRef}
                    pendingTextSelection={pendingTextSelection}
                    onConsumePendingSelection={handleConsumePendingSelection}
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
        <ProjectHub
          projects={projects}
          isLoading={projectsLoading}
          onCreateNew={handleOpenCreateModal}
          onOpenProject={handleOpenProject}
          onRenameProject={handleRenameProject}
          onDeleteProject={handleDeleteProject}
        />
      )}

      <CreateProjectModal
        isOpen={createModalOpen}
        initialFile={createModalFile}
        onClose={handleCloseCreateModal}
        onCreate={handleCreateProject}
      />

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
