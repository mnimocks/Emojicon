// Expanded Pro Brand Kit: multi-color palette, saved stroke/style, and
// Style Lock defaults. Primary color and background still sync with the
// existing brand_kits row; extra fields persist in localStorage per user.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.BrandKit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const STORAGE_PREFIX = 'getemojicon-brand-kit';
  const MAX_SWATCHES = 4;
  const MIN_STROKE = 0.5;
  const MAX_STROKE = 4;
  const DEFAULT_COLOR = '#6366f1';
  const DEFAULT_BACKGROUND = 'transparent';
  const DEFAULT_STROKE = 1.75;
  const DEFAULT_STYLE = 'outline';
  const VISUAL_STYLES = ['outline', 'duotone', 'solid', 'hand-drawn', 'pixel'];
  const STROKE_PRESETS = {
    thin: 1.25,
    regular: 2,
    bold: 2.75,
  };
  const BACKGROUNDS = ['transparent', 'white', 'black'];

  function parseHex(value) {
    const raw = String(value || '').trim();
    const six = raw.match(/^#?([0-9a-fA-F]{6})$/);
    if (six) return '#' + six[1].toLowerCase();
    const three = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (three) return '#' + three[1].split('').map((ch) => ch + ch).join('').toLowerCase();
    return null;
  }

  function isValidHex(value) {
    return parseHex(value) != null;
  }

  function normalizeBackground(value) {
    return BACKGROUNDS.includes(value) ? value : DEFAULT_BACKGROUND;
  }

  function clampStrokeWeight(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_STROKE;
    const clamped = Math.max(MIN_STROKE, Math.min(MAX_STROKE, n));
    return Math.round(clamped * 100) / 100;
  }

  function normalizeVisualStyle(value) {
    const style = String(value || '').trim().toLowerCase();
    return VISUAL_STYLES.includes(style) ? style : DEFAULT_STYLE;
  }

  function normalizeSwatches(list) {
    const out = [];
    const seen = new Set();
    const source = Array.isArray(list) ? list : [];
    for (const item of source) {
      const hex = parseHex(item);
      if (!hex || seen.has(hex)) continue;
      seen.add(hex);
      out.push(hex);
      if (out.length >= MAX_SWATCHES) break;
    }
    return out;
  }

  function validateSwatches(list) {
    const source = Array.isArray(list) ? list : [];
    if (source.length > MAX_SWATCHES) {
      return { ok: false, swatches: [], error: 'Brand Kit supports up to 4 extra swatches.' };
    }
    const swatches = [];
    for (const item of source) {
      const raw = String(item == null ? '' : item).trim();
      if (!raw) continue;
      const hex = parseHex(raw);
      if (!hex) {
        return { ok: false, swatches: [], error: 'Each swatch must be a 3- or 6-digit hex color.' };
      }
      if (!swatches.includes(hex)) swatches.push(hex);
    }
    return { ok: true, swatches, error: '' };
  }

  function emptyKit() {
    return {
      color: DEFAULT_COLOR,
      background: DEFAULT_BACKGROUND,
      swatches: [],
      strokeWeight: DEFAULT_STROKE,
      visualStyle: DEFAULT_STYLE,
      styleLock: false,
    };
  }

  function normalizeKit(input) {
    const src = input && typeof input === 'object' ? input : {};
    const color = parseHex(src.color) || DEFAULT_COLOR;
    return {
      color,
      background: normalizeBackground(src.background),
      swatches: normalizeSwatches(src.swatches),
      strokeWeight: clampStrokeWeight(src.strokeWeight != null ? src.strokeWeight : DEFAULT_STROKE),
      visualStyle: normalizeVisualStyle(src.visualStyle),
      styleLock: src.styleLock === true || src.styleLock === 'true' || src.styleLock === 1,
    };
  }

  function storageKey(userId) {
    const id = String(userId || '').trim();
    return id ? STORAGE_PREFIX + ':' + id : STORAGE_PREFIX;
  }

  function memoryStorage() {
    const map = new Map();
    return {
      getItem(key) { return map.has(key) ? map.get(key) : null; },
      setItem(key, value) { map.set(String(key), String(value)); },
      removeItem(key) { map.delete(String(key)); },
    };
  }

  function resolveStorage(storage) {
    if (storage && typeof storage.getItem === 'function') return storage;
    try {
      if (root && root.localStorage) return root.localStorage;
    } catch (_) { /* blocked */ }
    return memoryStorage();
  }

  function readExtended(userId, storage) {
    const store = resolveStorage(storage);
    try {
      const raw = store.getItem(storageKey(userId));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        swatches: normalizeSwatches(parsed.swatches),
        strokeWeight: clampStrokeWeight(parsed.strokeWeight),
        visualStyle: normalizeVisualStyle(parsed.visualStyle),
        styleLock: parsed.styleLock === true,
        color: parseHex(parsed.color),
        background: BACKGROUNDS.includes(parsed.background) ? parsed.background : null,
      };
    } catch (_) {
      return null;
    }
  }

  function writeExtended(kit, userId, storage) {
    const store = resolveStorage(storage);
    const next = normalizeKit(kit);
    const payload = {
      color: next.color,
      background: next.background,
      swatches: next.swatches,
      strokeWeight: next.strokeWeight,
      visualStyle: next.visualStyle,
      styleLock: next.styleLock,
    };
    try {
      store.setItem(storageKey(userId), JSON.stringify(payload));
    } catch (_) { /* quota / private mode must not block the Brand Kit save */ }
    return payload;
  }

  function mergeKit(base, extended) {
    const primary = normalizeKit(base || {});
    if (!extended) return primary;
    return normalizeKit({
      color: parseHex(base && base.color) || extended.color || primary.color,
      background: (base && BACKGROUNDS.includes(base.background)) ? base.background : (extended.background || primary.background),
      swatches: extended.swatches,
      strokeWeight: extended.strokeWeight,
      visualStyle: extended.visualStyle,
      styleLock: extended.styleLock,
    });
  }

  function loadKit(base, userId, storage) {
    return mergeKit(base, readExtended(userId, storage));
  }

  function palette(kit) {
    const next = normalizeKit(kit);
    const colors = [next.color];
    next.swatches.forEach((hex) => {
      if (!colors.includes(hex)) colors.push(hex);
    });
    return colors;
  }

  function accentColor(kit) {
    const next = normalizeKit(kit);
    return next.swatches[0] || next.color;
  }

  function isStyleLockActive(kit) {
    return !!(kit && kit.styleLock);
  }

  function autoApplyDefaults(kit) {
    const next = normalizeKit(kit);
    const locked = next.styleLock === true;
    return {
      active: locked,
      color: next.color,
      background: next.background,
      swatches: next.swatches.slice(),
      palette: palette(next),
      strokeWeight: next.strokeWeight,
      visualStyle: next.visualStyle,
      accentColor: accentColor(next),
      bundleBackground: 'brand-kit',
    };
  }

  function generationGuidance(kit) {
    const next = normalizeKit(kit);
    if (!next.styleLock) return '';
    const accents = next.swatches.length ? ', accents ' + next.swatches.join(' ') : '';
    return 'Brand kit: color ' + next.color + accents
      + ', stroke ' + next.strokeWeight
      + ', style ' + next.visualStyle + '.';
  }

  function appendGuidance(text, kit, maxChars) {
    const base = String(text || '').trim();
    const guidance = generationGuidance(kit);
    if (!guidance) return base;
    const limit = Number(maxChars) > 0 ? Number(maxChars) : 400;
    const suffix = (base ? ' ' : '') + guidance;
    if (base.length + suffix.length <= limit) return base + suffix;
    const room = Math.max(0, limit - suffix.length);
    return (base.slice(0, room).trim() + suffix).slice(0, limit);
  }

  function collectFormSwatches(values) {
    return validateSwatches(values);
  }

  return {
    STORAGE_PREFIX,
    MAX_SWATCHES,
    MIN_STROKE,
    MAX_STROKE,
    DEFAULT_COLOR,
    DEFAULT_BACKGROUND,
    DEFAULT_STROKE,
    DEFAULT_STYLE,
    VISUAL_STYLES,
    STROKE_PRESETS,
    parseHex,
    isValidHex,
    normalizeBackground,
    clampStrokeWeight,
    normalizeVisualStyle,
    normalizeSwatches,
    validateSwatches,
    emptyKit,
    normalizeKit,
    storageKey,
    memoryStorage,
    readExtended,
    writeExtended,
    mergeKit,
    loadKit,
    palette,
    accentColor,
    isStyleLockActive,
    autoApplyDefaults,
    generationGuidance,
    appendGuidance,
    collectFormSwatches,
  };
});
