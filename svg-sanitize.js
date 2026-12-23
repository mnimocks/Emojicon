// Hardened SVG sanitizer for untrusted uploads, studio previews, and pack
// references. Parses markup into a tree (not regular expressions alone), then
// keeps an allow-list of tags and attributes. Scripts, handlers, foreignObject,
// external references, CSS url()/@import, encoded javascript: URLs, animation
// elements that can rewrite href or handlers, and DOCTYPE/entities are removed.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SvgSanitize = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_BYTES = 80 * 1024;
  const LIBRARY_MAX_BYTES = 512 * 1024;
  const MAX_DEPTH = 32;
  const MAX_NODES = 2500;
  const MAX_ATTRS = 40;
  const HREF_TAGS = new Set(['use', 'lineargradient', 'radialgradient', 'pattern']);

  const ALLOWED_TAGS = new Set([
    'svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon',
    'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask',
    'use', 'symbol', 'title', 'desc', 'pattern',
  ]);

  const DROP_WITH_CHILDREN = new Set([
    'script', 'style', 'foreignobject', 'iframe', 'object', 'embed', 'image',
    'video', 'audio', 'canvas', 'link', 'meta', 'animate', 'animatetransform',
    'animatemotion', 'set', 'mpath', 'handler', 'listener',
  ]);

  const ALLOWED_ATTRS = new Set([
    'id', 'class', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
    'width', 'height', 'points', 'viewbox', 'fill', 'stroke', 'stroke-width',
    'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
    'stroke-dashoffset', 'stroke-opacity', 'fill-opacity', 'fill-rule', 'clip-rule',
    'opacity', 'transform', 'gradientunits', 'gradienttransform', 'spreadmethod',
    'offset', 'stop-color', 'stop-opacity', 'fx', 'fy', 'clippathunits',
    'maskunits', 'maskcontentunits', 'patternunits', 'patterncontentunits',
    'patterntransform', 'preserveaspectratio', 'xmlns', 'xmlns:xlink', 'href',
    'xlink:href', 'clip-path', 'mask', 'style', 'dx', 'dy', 'overflow',
    'color', 'display', 'visibility', 'paint-order', 'vector-effect',
    'shape-rendering', 'stroke-miterlimit', 'xml:space', 'role', 'aria-hidden',
    'focusable', 'data-icon-bg', 'data-studio-fit',
  ]);

  const PAINT_ATTRS = new Set([
    'fill', 'stroke', 'stop-color', 'clip-path', 'mask', 'filter',
  ]);

  const NAMED_ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  };

  function byteLength(text) {
    const s = String(text || '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(s, 'utf8');
    return s.length;
  }

  function decodeEntities(value) {
    return String(value || '').replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]+);/g, (full, body) => {
      if (body[0] === '#') {
        const hex = body[1] === 'x' || body[1] === 'X';
        const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
        try { return String.fromCodePoint(code); } catch (_) { return ''; }
      }
      const named = NAMED_ENTITIES[body.toLowerCase()];
      return named != null ? named : '';
    });
  }

  function escapeAttr(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeText(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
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

  function stripDoctypeAndEntities(svg, removed) {
    let out = String(svg || '');
    let start = out.search(/<!DOCTYPE\b/i);
    let stripped = false;
    while (start >= 0) {
      const end = findDoctypeEnd(out, start);
      out = out.slice(0, start) + out.slice(end);
      stripped = true;
      start = out.search(/<!DOCTYPE\b/i);
    }
    if (/<!ENTITY\b/i.test(out)) {
      out = out.replace(/<!ENTITY\b[^>]*>/gi, '');
      stripped = true;
    }
    if (stripped) removed.push('Removed a DOCTYPE or entity declaration');
    return out;
  }

  function stripCommentsAndProlog(svg) {
    return String(svg || '')
      .replace(/^\uFEFF/, '')
      .replace(/<\?xml[\s\S]*?\?>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  }

  function localName(name) {
    const raw = String(name || '');
    const cut = raw.indexOf(':');
    return (cut >= 0 ? raw.slice(cut + 1) : raw).toLowerCase();
  }

  function isSafeId(value) {
    return /^[\p{L}_][\p{L}\p{N}_:.-]{0,120}$/u.test(String(value || ''));
  }

  function isInternalRef(value) {
    const decoded = decodeEntities(value).trim();
    if (/[\u0000-\u001f\u007f\s]/.test(decoded)) return false;
    return /^#[\p{L}_][\p{L}\p{N}_:.-]{0,120}$/u.test(decoded);
  }

  function looksDangerousUrl(value) {
    const decoded = decodeEntities(value).replace(/[\u0000-\u001f\s]+/g, '').toLowerCase();
    if (!decoded) return false;
    if (decoded.startsWith('#') && isInternalRef(decoded)) return false;
    if (/^(javascript|vbscript|data|blob|file|http|https|ftp):/.test(decoded)) return true;
    if (decoded.includes('javascript:') || decoded.includes('vbscript:')) return true;
    if (decoded.startsWith('//')) return true;
    return /[:/\\]/.test(decoded);
  }

  function decodeCssEscapes(value) {
    return String(value || '').replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex, ch) => {
      if (hex) {
        const code = parseInt(hex, 16);
        if (!Number.isFinite(code) || code === 0) return '';
        try { return String.fromCodePoint(code); } catch (_) { return ''; }
      }
      return ch || '';
    });
  }

  function sanitizeCssValue(value, removed) {
    let css = decodeCssEscapes(decodeEntities(value)).replace(/\/\*[\s\S]*?\*\//g, '');
    if (css.includes('\\')) {
      removed.push('Removed unsafe CSS');
      return '';
    }
    if (/@import/i.test(css) || /expression\s*\(/i.test(css) || /javascript\s*:/i.test(css) || /vbscript\s*:/i.test(css) || /behavior\s*:/i.test(css) || /-moz-binding/i.test(css)) {
      removed.push('Removed unsafe CSS');
      return '';
    }
    if (/(?:-webkit-)?image-set\s*\(|cross-fade\s*\(|(?:^|[^-\w])src\s*\(/i.test(css)) {
      removed.push('Removed unsafe CSS');
      return '';
    }
    css = css.replace(/url\s*\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, _q, inner) => {
      const ref = decodeEntities(inner);
      if (isInternalRef(ref)) return 'url(' + ref + ')';
      removed.push('Removed an external CSS url()');
      return 'none';
    });
    if (/url\s*\(/i.test(css) && !/url\(#[\p{L}_][\p{L}\p{N}_:.-]*\)/iu.test(css)) {
      removed.push('Removed an external CSS url()');
      return '';
    }
    return css.trim();
  }

  function sanitizePaint(value, removed) {
    const decoded = decodeEntities(value).trim();
    if (!decoded) return '';
    if (/^url\s*\(/i.test(decoded)) {
      const inner = decoded.replace(/^url\s*\(\s*(['"]?)([^'")]+)\1\s*\)$/i, '$2');
      if (isInternalRef(inner)) return 'url(' + inner + ')';
      removed.push('Removed an external paint reference');
      return 'none';
    }
    if (looksDangerousUrl(decoded) && !/^#([0-9a-f]{3,8})$/i.test(decoded)) {
      removed.push('Removed an unsafe paint value');
      return 'none';
    }
    return decoded;
  }

  function parseAttributes(source) {
    const attrs = [];
    const re = /([:@A-Za-z_][:\w.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match;
    while ((match = re.exec(source))) {
      const value = match[2] != null ? match[2] : match[3] != null ? match[3] : match[4] != null ? match[4] : '';
      attrs.push({ name: match[1], value });
      if (attrs.length > MAX_ATTRS) break;
    }
    return attrs;
  }

  function parseMarkup(input) {
    const text = String(input || '');
    const root = { type: 'root', name: '#root', attrs: [], children: [] };
    const stack = [root];
    let i = 0;
    let nodes = 0;

    function current() { return stack[stack.length - 1]; }

    while (i < text.length) {
      if (text[i] !== '<') {
        const next = text.indexOf('<', i);
        const chunk = text.slice(i, next < 0 ? text.length : next);
        if (chunk) current().children.push({ type: 'text', value: chunk });
        i = next < 0 ? text.length : next;
        continue;
      }
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4);
        i = end < 0 ? text.length : end + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', i)) {
        const end = text.indexOf(']]>', i + 9);
        const value = text.slice(i + 9, end < 0 ? text.length : end);
        current().children.push({ type: 'text', value });
        i = end < 0 ? text.length : end + 3;
        continue;
      }
      if (text.startsWith('<?', i) || text.startsWith('<!', i)) {
        const end = text.indexOf('>', i + 2);
        i = end < 0 ? text.length : end + 1;
        continue;
      }
      const close = text[i + 1] === '/';
      const start = i + (close ? 2 : 1);
      let j = start;
      while (j < text.length && /[:A-Za-z0-9._-]/.test(text[j])) j += 1;
      const name = text.slice(start, j);
      if (!name) {
        current().children.push({ type: 'text', value: '<' });
        i += 1;
        continue;
      }
      if (close) {
        const end = text.indexOf('>', j);
        i = end < 0 ? text.length : end + 1;
        for (let s = stack.length - 1; s > 0; s--) {
          if (localName(stack[s].name) === localName(name)) {
            stack.length = s;
            break;
          }
        }
        continue;
      }
      let selfClosing = false;
      let attrSrc = '';
      let k = j;
      let quote = null;
      while (k < text.length) {
        const ch = text[k];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          break;
        }
        k += 1;
      }
      const raw = text.slice(j, k);
      if (/\/\s*$/.test(raw)) selfClosing = true;
      attrSrc = raw.replace(/\/\s*$/, '');
      const node = { type: 'element', name, attrs: parseAttributes(attrSrc), children: [] };
      current().children.push(node);
      nodes += 1;
      if (nodes > MAX_NODES) {
        const err = new Error('SVG has too many elements');
        err.code = 'TOO_MANY_NODES';
        throw err;
      }
      i = k < text.length ? k + 1 : text.length;
      if (!selfClosing) {
        if (stack.length >= MAX_DEPTH) {
          const err = new Error('SVG is nested too deeply');
          err.code = 'TOO_DEEP';
          throw err;
        }
        stack.push(node);
      }
    }
    return root;
  }

  function sanitizeAttr(tag, attr, removed) {
    const name = String(attr.name || '');
    const lower = name.toLowerCase();
    if (!name || lower.startsWith('on')) {
      if (lower.startsWith('on')) removed.push('Removed an event handler');
      else removed.push('Removed an unnamed attribute');
      return null;
    }
    if (lower === 'xmlns:xlink') {
      return { name: 'xmlns:xlink', value: 'http://www.w3.org/1999/xlink' };
    }
    if (!ALLOWED_ATTRS.has(lower)) {
      removed.push('Removed attribute ' + name);
      return null;
    }
    let value = decodeEntities(attr.value);
    if (lower === 'id') {
      if (!isSafeId(value)) {
        removed.push('Removed an unsafe id');
        return null;
      }
      return { name: 'id', value };
    }
    if (lower === 'href' || lower === 'xlink:href') {
      if (!HREF_TAGS.has(tag) || !isInternalRef(value)) {
        removed.push('Removed an external or unsafe reference');
        return null;
      }
      return { name: lower === 'href' ? 'href' : 'xlink:href', value };
    }
    if (lower === 'style') {
      const css = sanitizeCssValue(value, removed);
      if (!css) return null;
      return { name: 'style', value: css };
    }
    if (PAINT_ATTRS.has(lower)) {
      const paint = sanitizePaint(value, removed);
      if (!paint) return null;
      return { name: lower, value: paint };
    }
    if (looksDangerousUrl(value) && lower !== 'xmlns') {
      removed.push('Removed an unsafe attribute value');
      return null;
    }
    if (lower === 'class') {
      value = value.replace(/[^\w\s:-]/g, '').trim();
      if (!value) return null;
    }
    return { name: name.indexOf(':') >= 0 ? lower : name, value };
  }

  function sanitizeNode(node, depth, stats, removed) {
    if (node.type === 'text') {
      return { type: 'text', value: node.value };
    }
    const tag = localName(node.name);
    if (DROP_WITH_CHILDREN.has(tag) || !ALLOWED_TAGS.has(tag)) {
      removed.push('Removed <' + tag + '>');
      stats.dropped += 1;
      return null;
    }
    if (depth > MAX_DEPTH) {
      const err = new Error('SVG is nested too deeply');
      err.code = 'TOO_DEEP';
      throw err;
    }
    const next = { type: 'element', name: tag === 'lineargradient' ? 'linearGradient' : tag === 'radialgradient' ? 'radialGradient' : tag === 'clippath' ? 'clipPath' : tag, attrs: [], children: [] };
    const seen = new Set();
    for (const attr of node.attrs || []) {
      const clean = sanitizeAttr(tag, attr, removed);
      if (!clean) continue;
      const key = clean.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      next.attrs.push(clean);
    }
    if (tag === 'use') {
      const hasRef = next.attrs.some((a) => a.name === 'href' || a.name === 'xlink:href');
      if (!hasRef) {
        removed.push('Removed a <use> without an internal reference');
        return null;
      }
    }
    for (const child of node.children || []) {
      const kept = sanitizeNode(child, depth + 1, stats, removed);
      if (!kept) continue;
      if (Array.isArray(kept)) next.children.push(...kept);
      else next.children.push(kept);
    }
    stats.kept += 1;
    return next;
  }

  function serialize(node) {
    if (!node) return '';
    if (node.type === 'text') return escapeText(node.value);
    if (node.type === 'root') return (node.children || []).map(serialize).join('');
    const attrs = (node.attrs || []).map((attr) => ' ' + attr.name + '="' + escapeAttr(attr.value) + '"').join('');
    if (!node.children || !node.children.length) return '<' + node.name + attrs + '/>';
    return '<' + node.name + attrs + '>' + node.children.map(serialize).join('') + '</' + node.name + '>';
  }

  function findSvg(node) {
    if (!node) return null;
    if (node.type === 'element' && localName(node.name) === 'svg') return node;
    for (const child of node.children || []) {
      const found = findSvg(child);
      if (found) return found;
    }
    return null;
  }

  function uniqueNotes(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  }

  function sanitizeSvg(input, options) {
    const opts = options || {};
    const removed = [];
    const raw = String(input == null ? '' : input);
    if (!raw.trim()) {
      return { ok: false, svg: '', removed, error: 'Paste or choose an SVG first.' };
    }
    const maxBytes = Number.isFinite(opts.maxBytes) ? opts.maxBytes : MAX_BYTES;
    if (byteLength(raw) > maxBytes) {
      const error = maxBytes <= MAX_BYTES
        ? 'This SVG is too large to use. Keep files under 80 KB.'
        : 'This SVG is too large to use.';
      return { ok: false, svg: '', removed, error };
    }
    let text = stripCommentsAndProlog(raw);
    text = stripDoctypeAndEntities(text, removed);
    if (/<!\[CDATA\[/i.test(text)) {
      text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
      removed.push('Removed a CDATA block');
    }
    let tree;
    try {
      tree = parseMarkup(text);
    } catch (err) {
      return { ok: false, svg: '', removed: uniqueNotes(removed), error: err && err.message ? err.message : 'This SVG could not be parsed.' };
    }
    const stats = { kept: 0, dropped: 0 };
    let svgNode;
    try {
      const cleanedRoot = { type: 'root', children: [] };
      for (const child of tree.children) {
        const kept = sanitizeNode(child, 1, stats, removed);
        if (kept) cleanedRoot.children.push(kept);
      }
      svgNode = findSvg(cleanedRoot);
    } catch (err) {
      return { ok: false, svg: '', removed: uniqueNotes(removed), error: err && err.message ? err.message : 'This SVG could not be used.' };
    }
    if (!svgNode) {
      return { ok: false, svg: '', removed: uniqueNotes(removed), error: 'This file is not a usable SVG.' };
    }
    if (!svgNode.attrs.some((a) => a.name.toLowerCase() === 'xmlns')) {
      svgNode.attrs.unshift({ name: 'xmlns', value: 'http://www.w3.org/2000/svg' });
    }
    const svg = serialize(svgNode);
    if (!/<svg\b/i.test(svg) || !/(<\/svg>|\/>)\s*$/i.test(svg)) {
      return { ok: false, svg: '', removed: uniqueNotes(removed), error: 'This file is not a usable SVG.' };
    }
    if (!/<(?:path|circle|ellipse|rect|line|polyline|polygon|use)\b/i.test(svg)) {
      return { ok: false, svg: '', removed: uniqueNotes(removed), error: 'This SVG has no drawable shapes left after cleaning.' };
    }
    return {
      ok: true,
      svg,
      removed: uniqueNotes(removed),
      error: '',
    };
  }

  function sanitizeLibrarySvg(input, options) {
    return sanitizeSvg(input, Object.assign({ maxBytes: LIBRARY_MAX_BYTES }, options || {}));
  }

  function sanitizeUploadSvg(input, options) {
    return sanitizeSvg(input, Object.assign({ maxBytes: MAX_BYTES }, options || {}));
  }

  function sanitizeSvgMarkup(svg, options) {
    const result = sanitizeSvg(svg, options);
    return result.ok ? result.svg : '';
  }

  function sanitizeLibraryMarkup(svg) {
    const result = sanitizeLibrarySvg(svg);
    return result.ok ? result.svg : '';
  }

  return {
    MAX_BYTES,
    LIBRARY_MAX_BYTES,
    MAX_DEPTH,
    MAX_NODES,
    decodeEntities,
    parseMarkup,
    sanitizeSvg,
    sanitizeLibrarySvg,
    sanitizeUploadSvg,
    sanitizeSvgMarkup,
    sanitizeLibraryMarkup,
    byteLength,
  };
});
