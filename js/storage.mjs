import { STORAGE_PREFIX, STORAGE_VERSION } from './config.mjs';

const keyOf = (name) => `${STORAGE_PREFIX}${name}:${STORAGE_VERSION}`;

export function createStorage(backend = globalThis.localStorage) {
  function read(name, fallback) {
    try {
      const raw = backend?.getItem?.(keyOf(name));
      if (!raw) return structuredClone(fallback);
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...structuredClone(fallback), ...parsed };
      }
      return structuredClone(fallback);
    } catch {
      return structuredClone(fallback);
    }
  }

  function write(name, value) {
    try {
      backend?.setItem?.(keyOf(name), JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function clearAllScoped() {
    try {
      if (!backend || typeof backend.length !== 'number') return 0;
      const toRemove = [];
      for (let i = 0; i < backend.length; i++) {
        const k = backend.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) toRemove.push(k);
      }
      toRemove.forEach((k) => backend.removeItem(k));
      return toRemove.length;
    } catch {
      return 0;
    }
  }

  return { keyOf, read, write, clearAllScoped };
}

export function boardKeyOf({ ex, mode, limit, level }) {
  return `${ex}|${mode}${limit || 0}|${level}`;
}

export function addBoardEntry(board, key, entry, { lowerWins = false, maxEntries = 10 } = {}) {
  const list = Array.isArray(board[key]) ? [...board[key]] : [];
  list.push(entry);
  list.sort((a, b) => (lowerWins ? a.v - b.v : b.v - a.v));
  const trimmed = list.slice(0, maxEntries);
  board[key] = trimmed;
  const idx = trimmed.indexOf(entry);
  return idx >= 0 ? idx + 1 : null;
}
