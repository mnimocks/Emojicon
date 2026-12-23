// Browser-safe SVG optimizer for Pro Export Studio. Strips editor leftovers,
// including Illustrator DOCTYPE internal subsets and nested metadata trees,
// normalizes the viewBox, optionally rewrites a single-color drawing to
// currentColor, and reports byte savings.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SvgOptimize = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EDITOR_NS = /\sxmlns:(?:inkscape|sodipodi|sketch|figma|adobe|serif|dc|cc|rdf|i|x|graph)="[^"]*"/gi;
  const EDITOR_ATTR = /\s(?:inkscape|sodipodi|sketch|figma|adobe|serif|i|x|graph):[\w.-]+="[^"]*"/gi;
  const EDITOR_ATTR_SQ = /\s(?:inkscape|sodipodi|sketch|figma|adobe|serif|i|x|graph):[\w.-]+='[^']*'/gi;
  const PAINT_SKIP = /^(none|transparent|currentcolor|inherit|url\()/i;
  const EDITOR_TAGS = [
    'metadata',
    'rdf:RDF',
    'cc:Work',
    'sodipodi:namedview',
    'inkscape:path-effect',
    'inkscape:perspective',
    'inkscape:clipboard',
  ];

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

  function findDoctypeEnd(svg, start) {
    let i = start + 9;
    let quote = null;
    let bracket = 0;
    while (i < svg.length) {
      const ch = svg[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '[') {
        bracket += 1;
      } else if (ch === ']') {
        bracket = Math.max(0, bracket - 1);
      } else if (ch === '>' && bracket === 0) {
        return i + 1;
      }
      i += 1;
    }
    return svg.length;
  }

  function expandDoctypeEntities(svg) {
    const text = String(svg || '');
    const start = text.search(/<!DOCTYPE\b/i);
    if (start < 0) return text;
    const end = findDoctypeEnd(text, start);
    const block = text.slice(start, end);
    const entities = {};
    const re = /<!ENTITY\s+([A-Za-z_:][\w:.-]*)\s+"([^"]*)"\s*>/gi;
    let m;
    while ((m = re.exec(block))) entities[m[1]] = m[2];
    const reSq = /<!ENTITY\s+([A-Za-z_:][\w:.-]*)\s+'([^']*)'\s*>/gi;
    while ((m = reSq.exec(block))) entities[m[1]] = m[2];
    let out = text;
    for (const [name, value] of Object.entries(entities)) {
      out = out.split('&' + name + ';').join(value);
    }
    return out;
  }

  function stripDoctype(svg) {
    let out = String(svg || '');
    let start = out.search(/<!DOCTYPE\b/i);
    while (start >= 0) {
      const end = findDoctypeEnd(out, start);
      out = out.slice(0, start) + out.slice(end);
      start = out.search(/<!DOCTYPE\b/i);
    }
    return out.replace(/<!ENTITY\b[^>]*>/gi, '');
  }

  function stripElementTree(svg, tagName) {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const openRe = new RegExp('<' + escaped + '\\b[^>]*\\/?>', 'i');
    let out = String(svg || '');
    let guard = 0;
    while (guard < 500) {
      guard += 1;
      const open = openRe.exec(out);
      if (!open) break;
      const from = open.index;
      const token = open[0];
      if (/\/\s*>$/.test(token)) {
        out = out.slice(0, from) + out.slice(from + token.length);
        continue;
      }
      const closeRe = new RegExp('</' + escaped + '\\s*>', 'i');
      closeRe.lastIndex = from + token.length;
      const close = closeRe.exec(out);
      if (!close) {
        out = out.slice(0, from) + out.slice(from + token.length);
        continue;
      }
      out = out.slice(0, from) + out.slice(close.index + close[0].length);
    }
    return out;
  }

  function stripPrefixedTrees(svg, prefixes) {
    let out = String(svg || '');
    for (const prefix of prefixes) {
      const openRe = new RegExp('<' + prefix + ':[\\w-]+\\b[^>]*\\/?>', 'i');
      let guard = 0;
      while (guard < 500) {
        guard += 1;
        const open = openRe.exec(out);
        if (!open) break;
        const from = open.index;
        const token = open[0];
        const tag = token.match(/^<([^\s/>]+)/)[1];
        if (/\/\s*>$/.test(token)) {
          out = out.slice(0, from) + out.slice(from + token.length);
          continue;
        }
        const close = new RegExp('</' + tag.replace(':', '\\:') + '\\s*>', 'i');
        close.lastIndex = from + token.length;
        const found = close.exec(out);
        out = found
          ? out.slice(0, from) + out.slice(found.index + found[0].length)
          : out.slice(0, from) + out.slice(from + token.length);
      }
    }
    return out;
  }

  function stripCommentsAndProlog(svg) {
    return String(svg || '')
      .replace(/^\uFEFF/, '')
      .replace(/<\?xml[\s\S]*?\?>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  }

  function stripEditorMarkup(svg) {
    let out = expandDoctypeEntities(svg);
    out = stripCommentsAndProlog(out);
    out = stripDoctype(out);
    for (const tag of EDITOR_TAGS) out = stripElementTree(out, tag);
    out = stripPrefixedTrees(out, ['i', 'x', 'graph', 'sodipodi', 'inkscape']);
    out = out.replace(/<(?:sodipodi|inkscape):[\w-]+\b[^>]*\/>/gi, '');
    out = stripElementTree(out, 'sodipodi:namedview');
    out = out.replace(EDITOR_NS, '');
    out = out.replace(EDITOR_ATTR, '');
    out = out.replace(EDITOR_ATTR_SQ, '');
    out = out.replace(/\s(?:xml:space|enable-background)="[^"]*"/gi, '');
    out = out.replace(/\s(?:xml:space|enable-background)='[^']*'/gi, '');
    return out;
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

  function protectRegions(svg) {
    const held = [];
    const stash = (chunk) => {
      const token = '___SVGOPT' + held.length + '___';
      held.push(chunk);
      return token;
    };
    let out = String(svg || '');
    out = out.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) => stash(m));
    out = out.replace(/\sid\s*=\s*("[^"]*"|'[^']*')/gi, (m) => stash(m));
    out = out.replace(/url\(\s*#[^)]+\)/gi, (m) => stash(m));
    return { svg: out, held };
  }

  function restoreRegions(svg, held) {
    let out = svg;
    for (let i = held.length - 1; i >= 0; i--) {
      out = out.split('___SVGOPT' + i + '___').join(held[i]);
    }
    return out;
  }

  function declaredPrefixes(svg) {
    const prefixes = new Set(['xml', 'xmlns']);
    const re = /\sxmlns(?::([A-Za-z_][\w.-]*))?\s*=\s*("[^"]*"|'[^']*')/gi;
    let m;
    while ((m = re.exec(svg))) prefixes.add(m[1] || '');
    return prefixes;
  }

  function hasUnboundPrefix(svg) {
    const declared = declaredPrefixes(svg);
    const tagRe = /<\/?([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)\b/g;
    let m;
    while ((m = tagRe.exec(svg))) {
      if (!declared.has(m[1])) return true;
    }
    const attrRe = /\s([A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)\s*=/g;
    while ((m = attrRe.exec(svg))) {
      if (m[1] !== 'xmlns' && m[1] !== 'xml' && !declared.has(m[1])) return true;
    }
    return false;
  }

  function isWellFormedSvg(svg) {
    const text = String(svg || '').trim();
    if (!/^<svg\b/i.test(text) || !/<\/svg>\s*$/i.test(text)) return false;
    if (/<!DOCTYPE|<!ENTITY|<\?xml|<!--/i.test(text)) return false;
    const withoutCdata = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
    if (/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.test(withoutCdata)) return false;
    if (hasUnboundPrefix(text)) return false;
    if (typeof DOMParser !== 'undefined') {
      try {
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        if (doc.querySelector('parsererror')) return false;
      } catch (_) {
        return false;
      }
    }
    const stack = [];
    const re = /<\/?([A-Za-z_][\w:.-]*)\b[^>]*\/?>/g;
    let m;
    while ((m = re.exec(text))) {
      const raw = m[0];
      const name = m[1].toLowerCase();
      if (raw.startsWith('</')) {
        if (!stack.length || stack.pop() !== name) return false;
      } else if (!/\/\s*>$/.test(raw) && !/^<(?:path|circle|ellipse|rect|line|polyline|polygon|stop|use|image|br|hr|meta|link)\b/i.test(raw)) {
        stack.push(name);
      } else if (!/\/\s*>$/.test(raw)) {
        // void-looking SVG shapes may still be written with a close tag later
        const close = '</' + m[1] + '>';
        if (text.slice(re.lastIndex, re.lastIndex + close.length).toLowerCase() === close.toLowerCase()) {
          // leave for the close-tag branch
          stack.push(name);
        }
      }
    }
    return stack.length === 0;
  }

  function optimizeSvg(input, options) {
    const opts = options || {};
    const precision = Number.isFinite(opts.precision) ? Math.max(0, Math.min(6, opts.precision)) : 3;
    const beforeSvg = String(input || '');
    let svg = stripEditorMarkup(beforeSvg);

    svg = stripEmptyGroups(svg);
    svg = normalizeViewBox(svg);

    const held = protectRegions(svg);
    svg = held.svg.replace(/<([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g, (full, tag, attrs, close) => {
      let next = attrs;
      next = next.replace(/\s(d|points|viewBox|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|dx|dy|fx|fy|offset|stroke-width|stroke-dasharray|stroke-dashoffset|opacity|fill-opacity|stroke-opacity)\s*=\s*("([^"]*)"|'([^']*)')/gi,
        (attrFull, name, _q, dq, sq) => {
          const value = dq != null ? dq : sq;
          return ' ' + name + '="' + roundNumericText(value, precision) + '"';
        });
      return '<' + tag + next + close + '>';
    });
    svg = restoreRegions(svg, held.held);

    if (opts.currentColor) svg = toCurrentColor(svg);

    svg = svg.replace(/>\s+</g, '><');
    svg = svg.replace(/[ \t]{2,}/g, ' ');
    svg = svg.replace(/\s+\/>/g, '/>');
    svg = svg.trim();

    if (!isWellFormedSvg(svg)) {
      const cleanedOriginal = stripEditorMarkup(beforeSvg).trim();
      svg = isWellFormedSvg(cleanedOriginal) ? cleanedOriginal : beforeSvg.trim();
    }

    const before = byteLength(beforeSvg);
    let after = byteLength(svg);
    if (!opts.currentColor && after > before && isWellFormedSvg(beforeSvg.trim())) {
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
    stripDoctype,
    stripEditorMarkup,
    expandDoctypeEntities,
    isWellFormedSvg,
    stripCommentsAndProlog,
  };
});
