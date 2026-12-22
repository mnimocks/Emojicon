// Favorites live in localStorage under iconlyFavorites and, when signed in,
// in the Supabase favorites table. On login the two lists are merged so
// items hearted before sign-in are kept.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Favorites = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STORAGE_KEY = 'iconlyFavorites';

  function asKeyList(value) {
    if (!value) return [];
    if (value instanceof Set) return [...value];
    if (Array.isArray(value)) return value;
    return [];
  }

  function cleanKey(value) {
    if (typeof value !== 'string') return '';
    return value;
  }

  function parseStoredFavorites(raw) {
    if (raw == null || raw === '') return [];
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return mergeFavoriteKeys(parsed, []);
    } catch (_) {
      return [];
    }
  }

  function mergeFavoriteKeys(localKeys, cloudKeys) {
    const merged = [];
    const seen = new Set();
    for (const key of [...asKeyList(cloudKeys), ...asKeyList(localKeys)]) {
      const clean = cleanKey(key);
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      merged.push(clean);
    }
    return merged;
  }

  function keysMissingFromCloud(mergedKeys, cloudKeys) {
    const cloud = new Set(asKeyList(cloudKeys).map(cleanKey).filter(Boolean));
    return asKeyList(mergedKeys).map(cleanKey).filter((key) => key && !cloud.has(key));
  }

  function readLocalFavorites(storage) {
    if (!storage || typeof storage.getItem !== 'function') return [];
    return parseStoredFavorites(storage.getItem(STORAGE_KEY));
  }

  function writeLocalFavorites(storage, keys) {
    if (!storage || typeof storage.setItem !== 'function') return;
    storage.setItem(STORAGE_KEY, JSON.stringify(mergeFavoriteKeys(keys, [])));
  }

  return {
    STORAGE_KEY,
    parseStoredFavorites,
    mergeFavoriteKeys,
    keysMissingFromCloud,
    readLocalFavorites,
    writeLocalFavorites,
  };
});
