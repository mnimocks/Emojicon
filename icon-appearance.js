// Stroke color and background baked into an icon SVG. The copied file cannot
// use currentColor, because that follows whatever text color wraps it later.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.IconAppearance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_STROKE = '#18181b';
  const BACKGROUND_FILLS = {
    transparent: null,
    white: '#ffffff',
    black: '#000000',
  };

  function normalizeStroke(value) {
    const raw = String(value || '').trim();
    const six = raw.match(/^#?([0-9a-fA-F]{6})$/);
    if (six) return '#' + six[1].toLowerCase();
    const three = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (three) return '#' + three[1].split('').map((ch) => ch + ch).join('').toLowerCase();
    return DEFAULT_STROKE;
  }

  function normalizeBackground(value) {
    return value === 'white' || value === 'black' ? value : 'transparent';
  }

  function applyIconAppearance(svg, options) {
    const stroke = normalizeStroke(options && options.stroke);
    const background = normalizeBackground(options && options.background);
    let out = String(svg || '');
    if (!/<svg\b/i.test(out)) return out;

    out = out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs;
      if (/\sstroke="[^"]*"/.test(next)) {
        next = next.replace(/\sstroke="[^"]*"/, ` stroke="${stroke}"`);
      } else {
        next += ` stroke="${stroke}"`;
      }
      return `<svg${next}>`;
    });

    out = out.replace(/<rect\b[^>]*\bdata-icon-bg="1"[^>]*\/?>/gi, '');

    const fill = BACKGROUND_FILLS[background];
    if (fill) {
      const rect = `<rect width="24" height="24" fill="${fill}" stroke="none" data-icon-bg="1"/>`;
      out = out.replace(/(<svg\b[^>]*>)/i, `$1${rect}`);
    }
    return out;
  }

  function isSafeIconSvg(svg) {
    return typeof svg === 'string'
      && /^<svg\b/i.test(svg.trim())
      && !/<script\b|javascript:|\son[a-z]+\s*=/i.test(svg);
  }

  return {
    DEFAULT_STROKE,
    BACKGROUND_FILLS,
    normalizeStroke,
    normalizeBackground,
    applyIconAppearance,
    isSafeIconSvg,
  };
});
