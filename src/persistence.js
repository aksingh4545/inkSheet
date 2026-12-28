/**
 * Local IndexedDB multi-project persistence for InkSheet.
 *
 * Splits heavy source PDF binaries (`projectFiles`) from lightweight metadata
 * (`projects`) and editor state (`projectStates`) so:
 *   - The Project Hub lists all projects instantly without loading PDF bytes.
 *   - Frequent auto-saves never rewrite the full PDF binary.
 *
 * Automatically migrates any legacy v1 single-document session (`sessions`)
 * into the new multi-project stores on first load.
 * All operations are async and fail-safe (never crash the editor if storage fails).
 */

const DB_NAME = 'inksheet-db';
const DB_VERSION = 2;

const LEGACY_STORE = 'sessions';
const LEGACY_PDF_KEY = 'current-pdf';
const LEGACY_STATE_KEY = 'current-state';

const PROJECTS_STORE = 'projects';
const FILES_STORE = 'projectFiles';
const STATES_STORE = 'projectStates';

let dbPromise = null;
let migrationPromise = null;

export function makeProjectId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `proj-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function stripPdfExtension(name) {
  return (name || 'Untitled').replace(/\.pdf$/i, '').trim() || 'Untitled';
}

function countElements(elementsByPage) {
  if (!elementsByPage || typeof elementsByPage !== 'object') return 0;
  let total = 0;
  for (const list of Object.values(elementsByPage)) {
    if (Array.isArray(list)) total += list.length;
  }
  return total;
}

function isIndexedDbSupported() {
  return typeof indexedDB !== 'undefined';
}

function openDb() {
  if (!isIndexedDbSupported()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
          db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(FILES_STORE)) {
          db.createObjectStore(FILES_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STATES_STORE)) {
          db.createObjectStore(STATES_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
          migrationPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function getRecord(db, storeName, id) {
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(storeName)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function getAllRecords(db, storeName) {
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(storeName)) {
        resolve([]);
        return;
      }
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function runWriteTransaction(db, storeNames, fn) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeNames, 'readwrite');
      fn(tx);
      tx.oncomplete = () => resolve({ ok: true });
      tx.onerror = () => {
        const errName = tx.error?.name || '';
        resolve({
          ok: false,
          reason: errName === 'QuotaExceededError' ? 'quota' : 'error',
          error: tx.error,
        });
      };
      tx.onabort = () => {
        const errName = tx.error?.name || '';
        resolve({
          ok: false,
          reason: errName === 'QuotaExceededError' ? 'quota' : 'abort',
          error: tx.error,
        });
      };
    } catch (err) {
      resolve({
        ok: false,
        reason: err?.name === 'QuotaExceededError' ? 'quota' : 'error',
        error: err,
      });
    }
  });
}

async function ensureMigrated() {
  const db = await openDb();
  if (!db) return null;

  if (!migrationPromise) {
    migrationPromise = (async () => {
      if (!db.objectStoreNames.contains(LEGACY_STORE)) return;
      const [existingProjects, legacyPdf, legacyState] = await Promise.all([
        getAllRecords(db, PROJECTS_STORE),
        getRecord(db, LEGACY_STORE, LEGACY_PDF_KEY),
        getRecord(db, LEGACY_STORE, LEGACY_STATE_KEY),
      ]);

      if (!legacyPdf?.bytes) return;

      if (existingProjects.length === 0) {
        const sourceBytes =
          legacyPdf.bytes instanceof Uint8Array
            ? legacyPdf.bytes.slice()
            : new Uint8Array(legacyPdf.bytes).slice();
        const fileName = legacyState?.fileName || legacyPdf.fileName || 'document.pdf';
        const now = legacyState?.updatedAt || legacyPdf.updatedAt || Date.now();
        const pages =
          Array.isArray(legacyState?.pages) && legacyState.pages.length > 0
            ? legacyState.pages
            : [];
        const elementsByPage =
          legacyState?.elementsByPage && typeof legacyState.elementsByPage === 'object'
            ? legacyState.elementsByPage
            : {};
        const projectId = `migrated-${now}`;

        await runWriteTransaction(
          db,
          [PROJECTS_STORE, FILES_STORE, STATES_STORE, LEGACY_STORE],
          (tx) => {
            tx.objectStore(PROJECTS_STORE).put({
              id: projectId,
              name: stripPdfExtension(fileName),
              fileName,
              createdAt: legacyPdf.updatedAt || now,
              updatedAt: now,
              pageCount: pages.length || 1,
              editCount: countElements(elementsByPage),
              currentPage: Number(legacyState?.currentPage) || 1,
              isBlank: fileName.toLowerCase() === 'untitled.pdf' && pages.length === 1 && pages[0]?.kind === 'blank',
              previewDataUrl: null,
            });
            tx.objectStore(FILES_STORE).put({
              id: projectId,
              fileName,
              bytes: sourceBytes,
              updatedAt: now,
            });
            tx.objectStore(STATES_STORE).put({
              id: projectId,
              pages,
              elementsByPage,
              currentPage: Number(legacyState?.currentPage) || 1,
              zoom:
                typeof legacyState?.zoom === 'number' &&
                legacyState.zoom >= 0.4 &&
                legacyState.zoom <= 3
                  ? legacyState.zoom
                  : null,
              scrollTop: 0,
              isDirty: Boolean(legacyState?.isDirty),
              updatedAt: now,
            });
            const legacyStore = tx.objectStore(LEGACY_STORE);
            legacyStore.delete(LEGACY_PDF_KEY);
            legacyStore.delete(LEGACY_STATE_KEY);
          }
        );
      } else {
        // Already migrated or user has projects — clear leftover legacy entries
        await runWriteTransaction(db, [LEGACY_STORE], (tx) => {
          const legacyStore = tx.objectStore(LEGACY_STORE);
          legacyStore.delete(LEGACY_PDF_KEY);
          legacyStore.delete(LEGACY_STATE_KEY);
        });
      }
    })();
  }

  await migrationPromise;
  return db;
}

/**
 * List all saved projects sorted by last modified (newest first).
 * Fast: only reads lightweight metadata records.
 */
export async function listProjects() {
  const db = await ensureMigrated();
  if (!db) return [];
  const items = await getAllRecords(db, PROJECTS_STORE);
  return items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/**
 * Create and persist a brand new project (metadata + PDF binary + initial state).
 */
export async function createProject({
  id = makeProjectId(),
  name,
  fileName,
  sourceBytes,
  pages = [],
  elementsByPage = {},
  currentPage = 1,
  zoom = null,
  isBlank = false,
  previewDataUrl = null,
}) {
  const db = await ensureMigrated();
  if (!db) return { ok: false, reason: 'unavailable' };
  if (!sourceBytes) return { ok: false, reason: 'empty' };

  const now = Date.now();
  const cleanFileName = fileName || (isBlank ? 'Untitled.pdf' : 'document.pdf');
  const cleanName = (name || '').trim() || stripPdfExtension(cleanFileName);
  const copy =
    sourceBytes instanceof Uint8Array
      ? sourceBytes.slice()
      : new Uint8Array(sourceBytes).slice();

  const meta = {
    id,
    name: cleanName,
    fileName: cleanFileName,
    createdAt: now,
    updatedAt: now,
    pageCount: pages.length || 1,
    editCount: countElements(elementsByPage),
    currentPage: Number(currentPage) || 1,
    isBlank: Boolean(isBlank),
    previewDataUrl: previewDataUrl || null,
  };

  const res = await runWriteTransaction(
    db,
    [PROJECTS_STORE, FILES_STORE, STATES_STORE],
    (tx) => {
      tx.objectStore(PROJECTS_STORE).put(meta);
      tx.objectStore(FILES_STORE).put({
        id,
        fileName: cleanFileName,
        bytes: copy,
        updatedAt: now,
      });
      tx.objectStore(STATES_STORE).put({
        id,
        pages: Array.isArray(pages) ? pages : [],
        elementsByPage: elementsByPage || {},
        currentPage: Number(currentPage) || 1,
        zoom: typeof zoom === 'number' ? zoom : null,
        scrollTop: 0,
        isDirty: false,
        updatedAt: now,
      });
    }
  );

  return res.ok ? { ok: true, project: meta } : res;
}

/**
 * Load a full project (metadata + source PDF bytes + saved editor state).
 * Returns null if not found or unreadable.
 */
export async function loadProject(projectId) {
  if (!projectId) return null;
  const db = await ensureMigrated();
  if (!db) return null;

  const [meta, fileRec, stateRec] = await Promise.all([
    getRecord(db, PROJECTS_STORE, projectId),
    getRecord(db, FILES_STORE, projectId),
    getRecord(db, STATES_STORE, projectId),
  ]);

  if (!meta || !fileRec?.bytes) return null;

  const sourceBytes =
    fileRec.bytes instanceof Uint8Array
      ? fileRec.bytes
      : new Uint8Array(fileRec.bytes);

  return {
    id: meta.id,
    name: meta.name || stripPdfExtension(meta.fileName),
    fileName: meta.fileName || fileRec.fileName || 'document.pdf',
    createdAt: meta.createdAt || meta.updatedAt || Date.now(),
    updatedAt: stateRec?.updatedAt || meta.updatedAt || Date.now(),
    isBlank: Boolean(meta.isBlank),
    previewDataUrl: meta.previewDataUrl || null,
    sourceBytes,
    pages:
      Array.isArray(stateRec?.pages) && stateRec.pages.length > 0
        ? stateRec.pages
        : null,
    elementsByPage:
      stateRec?.elementsByPage && typeof stateRec.elementsByPage === 'object'
        ? stateRec.elementsByPage
        : {},
    currentPage: Number(stateRec?.currentPage) || 1,
    zoom:
      typeof stateRec?.zoom === 'number' &&
      stateRec.zoom >= 0.4 &&
      stateRec.zoom <= 3
        ? stateRec.zoom
        : null,
    scrollTop:
      typeof stateRec?.scrollTop === 'number' && stateRec.scrollTop >= 0
        ? stateRec.scrollTop
        : 0,
    isDirty: Boolean(stateRec?.isDirty),
  };
}

/**
 * Save lightweight editor state & refresh metadata timestamps/counts for a project.
 * Never rewrites the heavy source PDF bytes.
 */
export async function saveProjectState(
  projectId,
  {
    name,
    fileName,
    pages,
    elementsByPage,
    currentPage,
    zoom,
    scrollTop = 0,
    isDirty = false,
    previewDataUrl = undefined,
    touchUpdatedAt = true,
  }
) {
  if (!projectId) return { ok: false, reason: 'missing-id' };
  const db = await ensureMigrated();
  if (!db) return { ok: false, reason: 'unavailable' };

  const existingMeta = await getRecord(db, PROJECTS_STORE, projectId);
  if (!existingMeta) return { ok: false, reason: 'not-found' };

  const now = touchUpdatedAt ? Date.now() : existingMeta.updatedAt || Date.now();
  const safePages = Array.isArray(pages) ? pages : [];
  const safeElements =
    elementsByPage && typeof elementsByPage === 'object' ? elementsByPage : {};
  const safePageNum = Math.max(1, Number(currentPage) || 1);

  const nextMeta = {
    ...existingMeta,
    name: typeof name === 'string' && name.trim() ? name.trim() : existingMeta.name,
    fileName: fileName || existingMeta.fileName,
    updatedAt: now,
    pageCount: safePages.length || existingMeta.pageCount || 1,
    editCount: countElements(safeElements),
    currentPage: safePageNum,
    ...(previewDataUrl !== undefined ? { previewDataUrl } : {}),
  };

  return runWriteTransaction(db, [PROJECTS_STORE, STATES_STORE], (tx) => {
    tx.objectStore(PROJECTS_STORE).put(nextMeta);
    tx.objectStore(STATES_STORE).put({
      id: projectId,
      pages: safePages,
      elementsByPage: safeElements,
      currentPage: safePageNum,
      zoom: typeof zoom === 'number' ? zoom : 1.1,
      scrollTop: typeof scrollTop === 'number' && scrollTop >= 0 ? scrollTop : 0,
      isDirty: Boolean(isDirty),
      updatedAt: now,
    });
  });
}

/**
 * Update just a project's thumbnail preview without bumping the user-facing modified timestamp.
 */
export async function updateProjectPreview(projectId, previewDataUrl) {
  if (!projectId) return { ok: false, reason: 'missing-id' };
  const db = await ensureMigrated();
  if (!db) return { ok: false, reason: 'unavailable' };
  const existing = await getRecord(db, PROJECTS_STORE, projectId);
  if (!existing) return { ok: false, reason: 'not-found' };
  return runWriteTransaction(db, [PROJECTS_STORE], (tx) => {
    tx.objectStore(PROJECTS_STORE).put({
      ...existing,
      previewDataUrl: previewDataUrl || null,
    });
  });
}

/**
 * Rename a saved project.
 */
export async function renameProject(projectId, newName) {
  if (!projectId) return { ok: false, reason: 'missing-id' };
  const trimmed = (newName || '').trim();
  if (!trimmed) return { ok: false, reason: 'empty-name' };

  const db = await ensureMigrated();
  if (!db) return { ok: false, reason: 'unavailable' };

  const existing = await getRecord(db, PROJECTS_STORE, projectId);
  if (!existing) return { ok: false, reason: 'not-found' };

  const updated = {
    ...existing,
    name: trimmed,
    updatedAt: Date.now(),
  };

  const res = await runWriteTransaction(db, [PROJECTS_STORE], (tx) => {
    tx.objectStore(PROJECTS_STORE).put(updated);
  });
  return res.ok ? { ok: true, project: updated } : res;
}

/**
 * Permanently delete a project and all of its stored state & PDF binary.
 */
export async function deleteProject(projectId) {
  if (!projectId) return { ok: false, reason: 'missing-id' };
  const db = await ensureMigrated();
  if (!db) return { ok: false, reason: 'unavailable' };

  return runWriteTransaction(
    db,
    [PROJECTS_STORE, FILES_STORE, STATES_STORE],
    (tx) => {
      tx.objectStore(PROJECTS_STORE).delete(projectId);
      tx.objectStore(FILES_STORE).delete(projectId);
      tx.objectStore(STATES_STORE).delete(projectId);
    }
  );
}
