// Chess Review Pro - IndexedDB Report Cache + Tiny localStorage Settings
// Namespace: crp_v1_ (isolated from Train and Grow, while reading tg_pending_review_pgn handoff)
(function (global) {
  'use strict';

  const DB_NAME = 'crp_v1_db';
  const DB_VERSION = 1;
  const STORE_REPORTS = 'reports';
  const SETTINGS_KEY = 'crp_v1_settings';
  const HANDOFF_KEY = 'tg_pending_review_pgn';
  const MAX_SAVED_REPORTS = 80;

  const DEFAULT_SETTINGS = {
    mode: 'balanced', // 'fast' | 'balanced' | 'deep'
    soundEnabled: true,
    showEvalBar: true,
    showArrows: true,
    boardOrientation: 'auto', // 'auto' | 'w' | 'b'
  };

  function hashPgn(pgn, mode) {
    const str = String(mode || 'balanced') + '::' + String(pgn || '').trim();
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'crp_' + (h >>> 0).toString(36);
  }

  function loadSettings() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(SETTINGS_KEY);
      if (!raw) return Object.assign({}, DEFAULT_SETTINGS);
      return Object.assign({}, DEFAULT_SETTINGS, JSON.parse(raw));
    } catch (_) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function saveSettings(patch) {
    const next = Object.assign(loadSettings(), patch || {});
    try {
      if (global.localStorage) {
        global.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      }
    } catch (_) {
      // Ignore quota errors on private browsing
    }
    return next;
  }

  function consumePendingHandoffPgn() {
    try {
      if (!global.localStorage) return null;
      const pgn = global.localStorage.getItem(HANDOFF_KEY);
      if (pgn && pgn.trim()) {
        global.localStorage.removeItem(HANDOFF_KEY);
        return pgn.trim();
      }
    } catch (_) {
      // Ignore
    }
    return null;
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_REPORTS)) {
          const store = db.createObjectStore(STORE_REPORTS, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    });
  }

  async function saveReport(report) {
    try {
      const db = await openDb();
      if (!db) return false;
      const record = Object.assign({}, report, {
        id: report.id || hashPgn(report.pgn, report.mode),
        updatedAt: Date.now(),
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_REPORTS, 'readwrite');
        tx.objectStore(STORE_REPORTS).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      await pruneOldReports(db);
      db.close();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function pruneOldReports(db) {
    try {
      const all = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_REPORTS, 'readonly');
        const req = tx.objectStore(STORE_REPORTS).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      if (all.length <= MAX_SAVED_REPORTS) return;
      all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      const toDelete = all.slice(MAX_SAVED_REPORTS);
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_REPORTS, 'readwrite');
        const store = tx.objectStore(STORE_REPORTS);
        for (const item of toDelete) {
          store.delete(item.id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // Ignore cleanup errors
    }
  }

  async function getReport(id) {
    try {
      const db = await openDb();
      if (!db) return null;
      const rec = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_REPORTS, 'readonly');
        const req = tx.objectStore(STORE_REPORTS).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return rec;
    } catch (_) {
      return null;
    }
  }

  async function listReports(limit) {
    try {
      const db = await openDb();
      if (!db) return [];
      const all = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_REPORTS, 'readonly');
        const req = tx.objectStore(STORE_REPORTS).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return typeof limit === 'number' ? all.slice(0, limit) : all;
    } catch (_) {
      return [];
    }
  }

  async function deleteReport(id) {
    try {
      const db = await openDb();
      if (!db) return false;
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_REPORTS, 'readwrite');
        tx.objectStore(STORE_REPORTS).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return true;
    } catch (_) {
      return false;
    }
  }

  const api = {
    DB_NAME,
    SETTINGS_KEY,
    HANDOFF_KEY,
    DEFAULT_SETTINGS,
    hashPgn,
    loadSettings,
    saveSettings,
    consumePendingHandoffPgn,
    saveReport,
    getReport,
    listReports,
    deleteReport,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.CRP_STORAGE = api;
})(typeof window !== 'undefined' ? window : globalThis);
