// Favorites live in localStorage under iconlyFavorites and, when signed in,
// in the Supabase favorites table. Guest favorites merge on login. Signed-in
// favorites are tagged with iconlyFavoritesOwner so another account on the
// same browser cannot absorb them.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Favorites = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STORAGE_KEY = 'iconlyFavorites';
  const OWNER_KEY = 'iconlyFavoritesOwner';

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

  function cleanOwner(value) {
    return String(value || '').trim();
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

  function readFavoritesOwner(storage) {
    if (!storage || typeof storage.getItem !== 'function') return '';
    return cleanOwner(storage.getItem(OWNER_KEY));
  }

  function writeFavoritesOwner(storage, userId) {
    if (!storage || typeof storage.setItem !== 'function') return;
    const owner = cleanOwner(userId);
    if (!owner) {
      clearFavoritesOwner(storage);
      return;
    }
    storage.setItem(OWNER_KEY, owner);
  }

  function clearFavoritesOwner(storage) {
    if (!storage) return;
    if (typeof storage.removeItem === 'function') storage.removeItem(OWNER_KEY);
    else if (typeof storage.setItem === 'function') storage.setItem(OWNER_KEY, '');
  }

  function clearLocalFavorites(storage) {
    if (!storage) return;
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(STORAGE_KEY);
      storage.removeItem(OWNER_KEY);
      return;
    }
    writeLocalFavorites(storage, []);
    clearFavoritesOwner(storage);
  }

  function canMergeLocalFavorites(owner, userId) {
    const current = cleanOwner(owner);
    if (!current) return true;
    return current === cleanOwner(userId);
  }

  function resolveSignInFavorites({ localKeys, owner, userId, cloudKeys } = {}) {
    const merge = canMergeLocalFavorites(owner, userId);
    const favorites = merge
      ? mergeFavoriteKeys(localKeys, cloudKeys)
      : mergeFavoriteKeys([], cloudKeys);
    return {
      merge,
      favorites,
      uploadKeys: merge ? keysMissingFromCloud(favorites, cloudKeys) : [],
      owner: cleanOwner(userId),
    };
  }

  function resolveSignOutFavorites() {
    return { favorites: [], owner: '' };
  }

  return {
    STORAGE_KEY,
    OWNER_KEY,
    parseStoredFavorites,
    mergeFavoriteKeys,
    keysMissingFromCloud,
    readLocalFavorites,
    writeLocalFavorites,
    readFavoritesOwner,
    writeFavoritesOwner,
    clearFavoritesOwner,
    clearLocalFavorites,
    canMergeLocalFavorites,
    resolveSignInFavorites,
    resolveSignOutFavorites,
  };
});
