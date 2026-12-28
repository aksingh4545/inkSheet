/**
 * Local IndexedDB persistence for InkSheet.
 *
 * Splits the heavy source PDF binary (`current-pdf`) from lightweight editor state
 * (`current-state`) so frequent edits/autosaves never rewrite the full PDF binary.
 * All operations are async and fail-safe (never crash the editor if storage is unavailable).
 */

const DB_NAME = 'inksheet-db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';
const PDF_KEY = 'current-pdf';
const STATE_KEY = 'current-state';

let dbPromise = null;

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
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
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

function putRecord(record) {
  return openDb().then((db) => {
    if (!db) return { ok: false, reason: 'unavailable' };
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(record);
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
  });
}

function getRecord(id) {
  return openDb().then((db) => {
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

/**
 * Persist the raw source PDF bytes (called only when a new document is opened).
 */
export async function saveSourcePdf(bytes, fileName) {
  if (!bytes) return { ok: false, reason: 'empty' };
  // Copy into a plain Uint8Array backed by a clean ArrayBuffer for safe structured cloning
  const copy = bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes).slice();
  return putRecord({
    id: PDF_KEY,
    fileName: fileName || 'document.pdf',
    bytes: copy,
    updatedAt: Date.now(),
  });
}

/**
 * Persist lightweight editor state (pages, annotations, embedded images, view state).
 */
export async function saveDocumentState({
  fileName,
  pages,
  elementsByPage,
  currentPage,
  zoom,
  isDirty,
}) {
  return putRecord({
    id: STATE_KEY,
    fileName: fileName || 'document.pdf',
    pages: Array.isArray(pages) ? pages : [],
    elementsByPage: elementsByPage || {},
    currentPage: Number(currentPage) || 1,
    zoom: Number(zoom) || 1.1,
    isDirty: Boolean(isDirty),
    updatedAt: Date.now(),
  });
}

/**
 * Load the last saved document + state from IndexedDB.
 * Returns null if nothing is saved or if storage is unreadable.
 */
export async function loadSavedDocument() {
  const [pdfRec, stateRec] = await Promise.all([
    getRecord(PDF_KEY),
    getRecord(STATE_KEY),
  ]);
  if (!pdfRec?.bytes) return null;
  const sourceBytes =
    pdfRec.bytes instanceof Uint8Array
      ? pdfRec.bytes
      : new Uint8Array(pdfRec.bytes);

  return {
    sourceBytes,
    fileName: stateRec?.fileName || pdfRec.fileName || 'document.pdf',
    pages: Array.isArray(stateRec?.pages) && stateRec.pages.length > 0 ? stateRec.pages : null,
    elementsByPage: stateRec?.elementsByPage && typeof stateRec.elementsByPage === 'object'
      ? stateRec.elementsByPage
      : {},
    currentPage: Number(stateRec?.currentPage) || 1,
    zoom: typeof stateRec?.zoom === 'number' && stateRec.zoom >= 0.4 && stateRec.zoom <= 3
      ? stateRec.zoom
      : null,
    isDirty: Boolean(stateRec?.isDirty),
    updatedAt: stateRec?.updatedAt || pdfRec.updatedAt || null,
  };
}

/**
 * Clear all locally persisted document data.
 */
export async function clearSavedDocument() {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(PDF_KEY);
      store.delete(STATE_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
