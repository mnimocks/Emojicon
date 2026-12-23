// Recolor, stroke-weight, and viewBox helpers for the Pro SVG studio.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SvgStudio = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const SKIP_PAINT = /^(none|transparent|currentcolor|inherit)$/i;

  function sanitizeApi() {
    if (root && root.SvgSanitize) return root.SvgSanitize;
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-sanitize'); } catch (_) { /* browser */ }
    }
    return null;
  }

  function parseHex(value) {
    const raw = String(value || '').trim();
    const six = raw.match(/^#?([0-9a-fA-F]{6})$/);
    if (six) return '#' + six[1].toLowerCase();
    const three = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (three) return '#' + three[1].split('').map((ch) => ch + ch).join('').toLowerCase();
    return null;
  }

  function attr(tag, name) {
    const re = new RegExp('\\s' + name.replace(':', '\\:') + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i');
    const m = String(tag).match(re);
    return m ? (m[2] != null ? m[2] : m[3]) : null;
  }

  function setAttr(tag, name, value) {
    const re = new RegExp('\\s' + name.replace(':', '\\:') + '\\s*=\\s*("[^"]*"|\'[^\']*\')', 'i');
    if (re.test(tag)) return tag.replace(re, ' ' + name + '="' + value + '"');
    return tag.replace(/\/?\s*>$/, (end) => ' ' + name + '="' + value + '"' + end);
  }

  function rewritePaint(svg, color) {
    const hex = parseHex(color);
    if (!hex) return String(svg || '');
    let out = String(svg || '');
    out = out.replace(/\s(fill|stroke|stop-color)\s*=\s*("([^"]*)"|'([^']*)')/gi, (full, name, _q, dq, sq) => {
      const value = String(dq != null ? dq : sq).trim();
      if (!value || SKIP_PAINT.test(value) || /^url\(/i.test(value)) return full;
      return ' ' + name + '="' + hex + '"';
    });
    out = out.replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (full, _q, dq, sq) => {
      const style = String(dq != null ? dq : sq);
      const next = style.split(';').map((part) => {
        const idx = part.indexOf(':');
        if (idx < 0) return part;
        const key = part.slice(0, idx).trim().toLowerCase();
        const value = part.slice(idx + 1).trim();
        if ((key === 'fill' || key === 'stroke' || key === 'stop-color') && value && !SKIP_PAINT.test(value) && !/^url\(/i.test(value)) {
          return part.slice(0, idx) + ':' + hex;
        }
        return part;
      }).join(';');
      return ' style="' + next + '"';
    });
    out = out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = '<svg' + attrs + '>';
      if (/\sstroke="/i.test(next) && !/\sstroke="none"/i.test(next)) next = setAttr(next, 'stroke', hex);
      if (/\sfill="/i.test(next) && !/\sfill="none"/i.test(next) && !/\sfill="url\(/i.test(next)) next = setAttr(next, 'fill', hex);
      return next;
    });
    return out;
  }

  function normalizeStrokeWeight(svg, width) {
    const stroke = Math.max(0.25, Math.min(8, Number(width) || 1.75));
    const value = String(Math.round(stroke * 100) / 100);
    let out = String(svg || '');
    out = out.replace(/<svg\b([^>]*)>/i, (full) => setAttr(full, 'stroke-width', value));
    out = out.replace(/<(path|circle|ellipse|rect|line|polyline|polygon|g)\b([^>]*?)(\/?)>/gi, (full, tag, attrs, close) => {
      let next = '<' + tag + attrs + close + '>';
      const hasStroke = /\sstroke\s*=\s*("(?!none)[^"]*"|'(?!none)[^']*')/i.test(next) || /\sstroke-width\s*=/i.test(next);
      if (hasStroke || /\sstroke-width\s*=/i.test(attrs)) next = setAttr(next, 'stroke-width', value);
      return next;
    });
    return out;
  }

  function parseViewBox(svg) {
    const open = String(svg || '').match(/<svg\b([^>]*)>/i);
    if (!open) return null;
    const viewBox = attr('<svg' + open[1] + '>', 'viewBox');
    if (viewBox) {
      const parts = viewBox.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
        return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
      }
    }
    const w = parseFloat(attr('<svg' + open[1] + '>', 'width'));
    const h = parseFloat(attr('<svg' + open[1] + '>', 'height'));
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return { x: 0, y: 0, w, h };
    return { x: 0, y: 0, w: 24, h: 24 };
  }

  function normalizeViewBox(svg, options) {
    const opts = options || {};
    const box = parseViewBox(svg) || { x: 0, y: 0, w: 24, h: 24 };
    let out = String(svg || '');
    if (opts.fit24) {
      const sx = 24 / box.w;
      const sy = 24 / box.h;
      const tx = -box.x * sx;
      const ty = -box.y * sy;
      out = out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
        let next = '<svg' + attrs + '>';
        next = setAttr(next, 'viewBox', '0 0 24 24');
        next = setAttr(next, 'width', '100');
        next = setAttr(next, 'height', '100');
        return next;
      });
      if (box.x !== 0 || box.y !== 0 || box.w !== 24 || box.h !== 24) {
        out = out.replace(/(<svg\b[^>]*>)([\s\S]*)(<\/svg>)/i, (full, open, inner, close) => {
          if (/data-studio-fit="1"/.test(inner)) return full;
          return open + '<g data-studio-fit="1" transform="translate(' + tx + ' ' + ty + ') scale(' + sx + ' ' + sy + ')">' + inner + '</g>' + close;
        });
      }
      return out;
    }
    return out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = '<svg' + attrs + '>';
      next = setAttr(next, 'viewBox', [box.x, box.y, box.w, box.h].join(' '));
      return next;
    });
  }

  function applyBackground(svg, background) {
    let out = String(svg || '').replace(/<rect\b[^>]*\bdata-icon-bg="1"[^>]*\/?>/gi, '');
    const fill = background === 'white' ? '#ffffff' : background === 'black' ? '#000000' : null;
    if (!fill) return out;
    const box = parseViewBox(out) || { x: 0, y: 0, w: 24, h: 24 };
    const rect = '<rect x="' + box.x + '" y="' + box.y + '" width="' + box.w + '" height="' + box.h + '" fill="' + fill + '" stroke="none" data-icon-bg="1"/>';
    return out.replace(/(<svg\b[^>]*>)/i, '$1' + rect);
  }

  function processSvg(input, options) {
    const opts = options || {};
    const sanitizer = sanitizeApi();
    const cleaned = sanitizer
      ? (sanitizer.sanitizeUploadSvg ? sanitizer.sanitizeUploadSvg(input) : sanitizer.sanitizeSvg(input))
      : { ok: false, svg: '', removed: [], error: 'Sanitizer is missing' };
    if (!cleaned.ok) return cleaned;
    let svg = cleaned.svg;
    svg = normalizeViewBox(svg, { fit24: opts.fit24 !== false });
    if (opts.strokeWidth != null && opts.strokeWidth !== '') svg = normalizeStrokeWeight(svg, opts.strokeWidth);
    if (opts.color) svg = rewritePaint(svg, opts.color);
    if (opts.background) svg = applyBackground(svg, opts.background);
    const again = sanitizer
      ? (sanitizer.sanitizeUploadSvg ? sanitizer.sanitizeUploadSvg(svg) : sanitizer.sanitizeSvg(svg))
      : { ok: false, svg: '', removed: [], error: 'Sanitizer is missing' };
    if (!again.ok) return again;
    return {
      ok: true,
      svg: again.svg,
      removed: cleaned.removed.concat(again.removed.filter((note) => !cleaned.removed.includes(note))),
      error: '',
    };
  }

  return {
    parseHex,
    rewritePaint,
    normalizeStrokeWeight,
    normalizeViewBox,
    parseViewBox,
    applyBackground,
    processSvg,
  };
});
