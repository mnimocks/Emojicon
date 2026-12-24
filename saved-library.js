// Rows of public.saved_icons. Since supabase/saved_library_edits.sql a row is
// a generated icon or a generated emoji (kind). Rows saved before that script
// have no kind and are icons.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SavedLibrary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const NAME_MAX = 120;

  function savedKind(row) {
    return row && row.kind === 'emoji' ? 'emoji' : 'icon';
  }

  function cleanSavedName(value, fallback) {
    const name = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
    if (name) return name;
    return fallback === undefined ? 'Icon' : fallback;
  }

  // The insert row. kind is sent only for emojis, so saving an icon keeps
  // working on a database that does not have the kind column yet.
  function buildSavedRow({ userId, name, svg, kind }) {
    const emoji = kind === 'emoji';
    const row = {
      user_id: userId,
      name: cleanSavedName(name, emoji ? 'Emoji' : 'Icon'),
      svg,
    };
    if (emoji) row.kind = 'emoji';
    return row;
  }

  function ofKind(rows, kind) {
    return (rows || []).filter((row) => savedKind(row) === kind);
  }

  function dragItem(row, svg) {
    if (!row) return null;
    return {
      kind: 'svg',
      id: String(row.id || ''),
      name: cleanSavedName(row.name, savedKind(row) === 'emoji' ? 'Emoji' : 'Icon'),
      svg: svg || row.svg,
    };
  }

  return { NAME_MAX, savedKind, cleanSavedName, buildSavedRow, ofKind, dragItem };
});
