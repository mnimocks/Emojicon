// Drag and drop of built-in items (emoji, flag emoji, icon, symbol) and saved
// generated items onto Favorites or the current team collection. The page
// (index.html) wires the events; this file only builds and checks the data,
// so it can be tested without a browser.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DragDrop = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // A private type, so only drags that start on a GetEmojicon card are accepted.
  const DRAG_TYPE = 'application/x-getemojicon';
  const KINDS = ['emoji', 'icon', 'symbol', 'svg'];
  const NAME_MAX = 120;

  function cleanName(value, fallback) {
    const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
    return s || fallback;
  }

  // kind: 'emoji' (also flag emojis), 'icon', 'symbol' (key = the character
  // or the Font Awesome class, as favorites store them), or 'svg' (a saved
  // generated item: id, name, svg).
  function makePayload(item) {
    const kind = item && item.kind;
    if (!KINDS.includes(kind)) return null;
    if (kind === 'svg') {
      const id = String(item.id || '');
      if (!id || typeof item.svg !== 'string' || !item.svg) return null;
      return { kind, key: 'svg:' + id, name: cleanName(item.name, 'Saved item'), svg: item.svg };
    }
    const key = String(item.key || '');
    if (!key) return null;
    return { kind, key, name: cleanName(item.name, key) };
  }

  function encode(payload) { return JSON.stringify(payload); }

  function decode(text) {
    let raw;
    try { raw = JSON.parse(String(text || '')); } catch (err) { return null; }
    if (!raw || typeof raw !== 'object') return null;
    if (raw.kind === 'svg') {
      const id = String(raw.key || '').replace(/^svg:/, '');
      return String(raw.key || '').startsWith('svg:') ? makePayload({ kind: 'svg', id, name: raw.name, svg: raw.svg }) : null;
    }
    return makePayload(raw);
  }

  // What other apps get: the emoji or symbol itself, the icon's class, or the
  // saved item's SVG text.
  function plainText(payload) {
    return payload.kind === 'svg' ? payload.svg : payload.key;
  }

  // Favorites hold built-in items only (saved items are already in the library).
  // Returns 'added', 'already' or 'not-built-in'.
  function favoriteDrop(favorites, payload) {
    if (!payload || payload.kind === 'svg') return 'not-built-in';
    return favorites.has(payload.key) ? 'already' : 'added';
  }

  // The public.team_items row for a drop on a team (same shape as Share my favorites).
  function teamRow(payload, teamId, userId) {
    if (!payload || !teamId || !userId) return null;
    const row = { team_id: teamId, item_key: payload.key, item_type: payload.kind, name: payload.name, added_by: userId };
    if (payload.kind === 'svg') row.svg = payload.svg;
    return row;
  }

  return { DRAG_TYPE, makePayload, encode, decode, plainText, favoriteDrop, teamRow };
});
