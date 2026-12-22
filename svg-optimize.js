// Browser-safe SVG optimizer for Pro Export Studio. Strips editor leftovers,
// normalizes the viewBox, optionally rewrites a single-color drawing to
// currentColor, and reports byte savings. No DOM parser required.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SvgOptimize = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EDITOR_NS = /\sxmlns:(?:inkscape|sodipodi|sketch|figma|adobe|serif|dc|cc|rdf|i)="[^"]*"/gi;
  const EDITOR_ATTR = /\s(?:inkscape|sodipodi|sketch|figma|adobe|serif):[\w.-]+="[^"]*"/gi;
  const EDITOR_ATTR_SQ = /\s(?:inkscape|sodipodi|sketch|figma|adobe|serif):[\w.-]+='[^']*'/gi;
  const PAINT_SKIP = /^(none|transparent|currentcolor|inherit|url\()/i;

  function byteLength(text) {
    const s = String(text || '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(s, 'utf8');
    return s.length;
  }

  function roundNumber(raw, precision) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    const factor = 10 ** precision;
    let rounded = Math.round(n * factor) / factor;
    if (Object.is(rounded, -0) || rounded === 0) return '0';
    let out = String(rounded);
    if (out.indexOf('e') === -1 && out.indexOf('.') >= 0) {
      out = out.replace(/0+$/, '').replace(/\.$/, '');
    }
    // Keep the shorter SVG form: .7 instead of 0.7, -.2 instead of -0.2.
    if (out.startsWith('0.')) out = out.slice(1);
    else if (out.startsWith('-0.')) out = '-' + out.slice(2);
    return out.length <= String(raw).length ? out : String(raw);
  }

  function roundNumericText(text, precision) {
    return String(text).replace(/-?(?:\d+\.\d+|\.\d+)(?:e[-+]?\d+)?/gi, (m) => roundNumber(m, precision));
  }

  function attr(tag, name) {
    const re = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i');
    const m = String(tag).match(re);
    return m ? (m[2] != null ? m[2] : m[3]) : null;
  }

  function setAttr(tag, name, value) {
    const re = new RegExp('\\s' + name + '\\s*=\\s*("[^"]*"|\'[^\']*\')', 'i');
    if (re.test(tag)) return tag.replace(re, ' ' + name + '="' + value + '"');
    return tag.replace(/\/?\s*>$/, (end) => ' ' + name + '="' + value + '"' + end);
  }

  function dropAttr(tag, name) {
    return tag.replace(new RegExp('\\s' + name + '\\s*=\\s*("[^"]*"|\'[^\']*\')', 'ig'), '');
  }

  function normalizeViewBox(svg) {
    return svg.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = '<svg' + attrs + '>';
      const viewBox = attr(next, 'viewBox');
      if (viewBox) {
        const parts = viewBox.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
          next = setAttr(next, 'viewBox', parts.join(' '));
        }
        return next;
      }
      const w = parseFloat(attr(next, 'width'));
      const h = parseFloat(attr(next, 'height'));
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        next = setAttr(next, 'viewBox', '0 0 ' + w + ' ' + h);
      } else {
        next = setAttr(next, 'viewBox', '0 0 24 24');
      }
      return next;
    });
  }

  function collectPaints(svg) {
    const paints = new Set();
    const re = /\s(?:fill|stroke|stop-color|flood-color|lighting-color)\s*=\s*("([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = re.exec(svg))) {
      const value = String(m[2] != null ? m[2] : m[3]).trim();
      if (!value || PAINT_SKIP.test(value)) continue;
      paints.add(value.toLowerCase());
    }
    const styleRe = /\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi;
    while ((m = styleRe.exec(svg))) {
      const style = String(m[2] != null ? m[2] : m[3]);
      for (const part of style.split(';')) {
        const kv = part.split(':');
        if (kv.length < 2) continue;
        const key = kv[0].trim().toLowerCase();
        if (key !== 'fill' && key !== 'stroke' && key !== 'stop-color') continue;
        const value = kv.slice(1).join(':').trim();
        if (!value || PAINT_SKIP.test(value)) continue;
        paints.add(value.toLowerCase());
      }
    }
    return paints;
  }

  function toCurrentColor(svg) {
    const paints = collectPaints(svg);
    if (paints.size !== 1) return svg;
    let out = svg.replace(
      /\s(fill|stroke|stop-color|flood-color|lighting-color)\s*=\s*("([^"]*)"|'([^']*)')/gi,
      (full, name, _q, dq, sq) => {
        const value = String(dq != null ? dq : sq).trim();
        if (!value || PAINT_SKIP.test(value)) return full;
        return ' ' + name + '="currentColor"';
      },
    );
    out = out.replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (full, _q, dq, sq) => {
      const style = String(dq != null ? dq : sq);
      const next = style.split(';').map((part) => {
        const idx = part.indexOf(':');
        if (idx < 0) return part;
        const key = part.slice(0, idx).trim().toLowerCase();
        const value = part.slice(idx + 1).trim();
        if ((key === 'fill' || key === 'stroke' || key === 'stop-color') && value && !PAINT_SKIP.test(value)) {
          return part.slice(0, idx) + ':currentColor';
        }
        return part;
      }).join(';');
      return ' style="' + next + '"';
    });
    return out;
  }

  function stripEmptyGroups(svg) {
    let prev;
    let out = svg;
    do {
      prev = out;
      out = out.replace(/<g\b[^>]*>\s*<\/g>/gi, '');
      out = out.replace(/<g\b[^>]*\/>/gi, '');
    } while (out !== prev);
    return out;
  }

  function optimizeSvg(input, options) {
    const opts = options || {};
    const precision = Number.isFinite(opts.precision) ? Math.max(0, Math.min(6, opts.precision)) : 3;
    const beforeSvg = String(input || '');
    let svg = beforeSvg;

    svg = svg.replace(/^\uFEFF/, '');
    svg = svg.replace(/<\?xml[\s\S]*?\?>/gi, '');
    svg = svg.replace(/<!DOCTYPE[\s\S]*?>/gi, '');
    svg = svg.replace(/<!--[\s\S]*?-->/g, '');
    svg = svg.replace(/<metadata\b[\s\S]*?<\/metadata>/gi, '');
    svg = svg.replace(/<(?:sodipodi|inkscape):[\w-]+\b[^>]*\/>/gi, '');
    svg = svg.replace(/<(?:sodipodi|inkscape):[\w-]+\b[^>]*>[\s\S]*?<\/(?:sodipodi|inkscape):[\w-]+>/gi, '');
    svg = svg.replace(EDITOR_NS, '');
    svg = svg.replace(EDITOR_ATTR, '');
    svg = svg.replace(EDITOR_ATTR_SQ, '');
    svg = svg.replace(/\s(?:xml:space|enable-background)="[^"]*"/gi, '');

    svg = stripEmptyGroups(svg);
    svg = normalizeViewBox(svg);

    svg = svg.replace(/<([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g, (full, tag, attrs, close) => {
      let next = attrs;
      next = next.replace(/\s(d|points|viewBox|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|dx|dy|fx|fy|offset|stroke-width|stroke-dasharray|stroke-dashoffset|opacity|fill-opacity|stroke-opacity)\s*=\s*("([^"]*)"|'([^']*)')/gi,
        (attrFull, name, _q, dq, sq) => {
          const value = dq != null ? dq : sq;
          return ' ' + name + '="' + roundNumericText(value, precision) + '"';
        });
      return '<' + tag + next + close + '>';
    });

    if (opts.currentColor) svg = toCurrentColor(svg);

    svg = svg.replace(/>\s+</g, '><');
    svg = svg.replace(/[ \t]{2,}/g, ' ');
    svg = svg.replace(/\s+\/>/g, '/>');
    svg = svg.trim();

    if (!/<svg\b/i.test(svg) && /<svg\b/i.test(beforeSvg)) svg = beforeSvg.trim();

    const before = byteLength(beforeSvg);
    let after = byteLength(svg);
    // Never hand back a larger file unless the caller asked for currentColor.
    if (!opts.currentColor && after > before) {
      svg = beforeSvg.trim();
      after = byteLength(svg);
    }
    const saved = Math.max(0, before - after);
    const percent = before ? Math.round((saved / before) * 1000) / 10 : 0;
    return { svg, before, after, saved, percent };
  }

  return {
    byteLength,
    optimizeSvg,
    normalizeViewBox,
    toCurrentColor,
    collectPaints,
  };
});
