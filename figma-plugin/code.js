// BEGIN SVG SANITIZER (copied from svg-sanitize.js so the plugin can clean cloud SVG)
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

// END SVG SANITIZER
// GetEmojicon Figma plugin: the main thread. The UI (ui.html) sends what to
// insert; this file adds it to the current page.
//   insert-svg        an icon or emoji as SVG text -> figma.createNodeFromSvg
//   insert-text       a Unicode symbol -> a text node (symbols are characters, not SVGs)
//   insert-component  Pro: a named Component from sanitized SVG
//   swap-selection    Pro: replace the selected node in place
//   save-key / load-key / clear-key  Pro API key in figma.clientStorage
// The first insert in a session is centered in the view. Each later one sits
// GAP px to the right of the previous insert. When that spot would leave the
// view, it wraps to the next row. If the previous node was deleted, moved to
// another page, or scrolled/zoomed out of view, the next insert starts at the
// center of the view again.
const INSERT_SIZE = 48;
const GAP = 16;
const SVG_START = /^\s*<svg[\s>]/i;
// Noto Emoji files start with an XML declaration and sometimes a comment.
const PROLOG = /^\s*(<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*)*/;
const MAX_SVG = 2000000;
const KEY_STORE = 'proApiKey';
const API_ORIGIN = 'https://www.getemojicon.com';

figma.showUI(__html__, { width: 380, height: 640, themeColors: true });

// The node this session inserted last, and the left/bottom of its row.
// The manifest sets documentAccess to dynamic-page, and in that mode
// figma.getNodeById throws. Keep the node itself: `removed` is safe to read
// after a delete, and x/y/width/height are the page position for a node we
// appended to the current page. absoluteBoundingBox is only an override for
// a node that has since been nested in a frame; a null box is not a miss.
let lastRef = null;
let row = null;
let proUnlocked = false;

function sanitizer() {
  if (typeof SvgSanitize !== 'undefined' && SvgSanitize) return SvgSanitize;
  if (typeof globalThis !== 'undefined' && globalThis.SvgSanitize) return globalThis.SvgSanitize;
  return null;
}

function sanitizeCloudSvg(svg) {
  const api = sanitizer();
  if (!api || typeof api.sanitizeLibrarySvg !== 'function') {
    throw new Error('The SVG sanitizer failed to load');
  }
  const cleaned = api.sanitizeLibrarySvg(String(svg || '').replace(PROLOG, ''));
  if (!cleaned.ok) throw new Error(cleaned.error || 'That SVG cannot be used');
  return cleaned.svg;
}

function centerOfView(node) {
  const center = figma.viewport.center;
  return {
    x: Math.round(center.x - node.width / 2),
    y: Math.round(center.y - node.height / 2),
  };
}

function viewBounds() {
  const viewport = figma.viewport;
  if (!viewport) return null;
  const bounds = viewport.bounds;
  if (!bounds || typeof bounds.x !== 'number' || typeof bounds.y !== 'number' ||
      !(bounds.width > 0) || !(bounds.height > 0)) return null;
  // Bounds that do not contain the reported center are not usable. Ignoring
  // them means the next insert still steps aside instead of stacking.
  const center = viewport.center;
  if (center && typeof center.x === 'number' && typeof center.y === 'number') {
    const holdsCenter = center.x >= bounds.x && center.x <= bounds.x + bounds.width &&
      center.y >= bounds.y && center.y <= bounds.y + bounds.height;
    if (!holdsCenter) return null;
  }
  return bounds;
}

function rectsMeet(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

function rectContains(outer, x, y, w, h) {
  return x >= outer.x && y >= outer.y &&
    x + w <= outer.x + outer.width && y + h <= outer.y + outer.height;
}

function samePage(node) {
  const page = figma.currentPage;
  if (!page) return true;
  try {
    let current = node;
    for (let i = 0; i < 64 && current; i++) {
      if (current === page) return true;
      if (page.id != null && current.id != null && current.id === page.id) return true;
      current = current.parent;
    }
  } catch (err) {
    // Parent isn't readable. The node is still the one we inserted, so keep it
    // rather than stacking the next insert on the center.
    return true;
  }
  return false;
}

// Page position of a node we still hold. A null absoluteBoundingBox just means
// "use x/y"; those are numbers for every scene node that has not been removed.
function geometry(node) {
  try {
    const abs = node.absoluteBoundingBox;
    if (abs && typeof abs.x === 'number' && typeof abs.y === 'number' &&
        typeof abs.width === 'number' && typeof abs.height === 'number') {
      return { x: abs.x, y: abs.y, width: abs.width, height: abs.height };
    }
  } catch (err) {}
  try {
    if (typeof node.x !== 'number' || typeof node.y !== 'number' ||
        typeof node.width !== 'number' || typeof node.height !== 'number') return null;
    return { x: node.x, y: node.y, width: node.width, height: node.height };
  } catch (err) {
    return null;
  }
}

function previousBox() {
  const node = lastRef;
  if (!node) return null;
  try {
    if (node.removed) return null;
  } catch (err) {
    return null;
  }
  if (!samePage(node)) return null;
  return geometry(node);
}

function place(node) {
  const at = centerOfView(node);
  const view = viewBounds();
  const box = previousBox();
  const inView = !!(box && (!view || rectsMeet(box, view)));

  if (inView) {
    const x = Math.round(box.x + box.width + GAP);
    const y = Math.round(box.y + (box.height - node.height) / 2);
    const floor = Math.max(row ? row.bottom : box.y + box.height, box.y + box.height);
    const fitsBeside = !view || rectContains(view, x, y, node.width, node.height);
    if (fitsBeside) {
      at.x = x;
      at.y = y;
      row = { x: row ? row.x : box.x, bottom: Math.max(floor, at.y + node.height) };
    } else {
      const wx = Math.round(row ? row.x : box.x);
      const wy = Math.round(floor + GAP);
      const fitsBelow = !view || rectContains(view, wx, wy, node.width, node.height);
      if (fitsBelow) {
        at.x = wx;
        at.y = wy;
        row = { x: at.x, bottom: at.y + node.height };
      } else {
        row = null;
      }
    }
  } else {
    row = null;
  }

  if (!row) row = { x: at.x, bottom: at.y + node.height };
  node.x = at.x;
  node.y = at.y;
  figma.currentPage.appendChild(node);
  figma.currentPage.selection = [node];
  lastRef = node;
}

function cleanName(name, fallback) {
  const s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 120);
  return s || fallback;
}

function requirePro() {
  if (!proUnlocked) throw new Error('Pro API key required');
}

function sizedSvgNode(svg, size) {
  const node = figma.createNodeFromSvg(svg);
  const longest = Math.max(node.width, node.height);
  if (longest > 0 && longest !== size) node.rescale(size / longest);
  return node;
}

function asComponent(node, name) {
  if (typeof figma.createComponentFromNode !== 'function') {
    throw new Error('This Figma version cannot create components');
  }
  const component = figma.createComponentFromNode(node);
  component.name = name;
  return component;
}

function parentIndex(node) {
  const parent = node && node.parent;
  if (!parent || !parent.children) return { parent: figma.currentPage, index: (figma.currentPage.children || []).length };
  const index = parent.children.indexOf(node);
  return { parent, index: index < 0 ? parent.children.length : index };
}

function resizeTo(node, width, height) {
  if (!(width > 0) || !(height > 0)) return;
  if (typeof node.resize === 'function') {
    node.resize(width, height);
    return;
  }
  const longestNow = Math.max(node.width, node.height);
  const longestWanted = Math.max(width, height);
  if (longestNow > 0 && typeof node.rescale === 'function') node.rescale(longestWanted / longestNow);
}

async function insert(msg) {
  const size = Number(msg.size) > 0 && Number(msg.size) <= 2048 ? Number(msg.size) : INSERT_SIZE;
  if (msg.type === 'insert-svg') {
    const svg = String(msg.svg || '').replace(PROLOG, '');
    if (!SVG_START.test(svg) || svg.length > MAX_SVG) throw new Error('That is not an SVG');
    const node = sizedSvgNode(svg, size);
    node.name = cleanName(msg.name, 'Icon');
    place(node);
    return node;
  }
  if (msg.type === 'insert-text') {
    const text = String(msg.text || '');
    if (!text || text.length > 16) throw new Error('Nothing to insert');
    const font = { family: 'Inter', style: 'Regular' };
    await figma.loadFontAsync(font);
    const node = figma.createText();
    node.fontName = font;
    node.characters = text;
    node.fontSize = size;
    node.name = cleanName(msg.name, text);
    place(node);
    return node;
  }
  if (msg.type === 'insert-component') {
    requirePro();
    const svg = sanitizeCloudSvg(msg.svg);
    if (!SVG_START.test(svg) || svg.length > MAX_SVG) throw new Error('That is not an SVG');
    const frame = sizedSvgNode(svg, size);
    const name = cleanName(msg.name, 'Icon');
    const component = asComponent(frame, name);
    place(component);
    return component;
  }
  return null;
}

const HOLDING_PAGE = 'Emojicon Components';

function makeReplacement(svg, name, width, height) {
  const frame = figma.createNodeFromSvg(svg);
  resizeTo(frame, width, height);
  const component = asComponent(frame, name);
  resizeTo(component, width, height);
  stampComponent(component, name, svg);
  return component;
}

function svgHash(svg) {
  let hash = 2166136261;
  const text = String(svg || '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function componentKey(name, svg) {
  return cleanName(name, 'Icon') + '\n' + svgHash(svg);
}

function stampComponent(component, name, svg) {
  if (!component || typeof component.setPluginData !== 'function') return;
  try { component.setPluginData('emojicon-key', componentKey(name, svg)); } catch (err) {}
}

function pluginKey(node) {
  if (!node || typeof node.getPluginData !== 'function') return '';
  try { return String(node.getPluginData('emojicon-key') || ''); } catch (err) { return ''; }
}

function discardNode(node) {
  if (!node) return;
  try {
    if (!node.removed && typeof node.remove === 'function') node.remove();
  } catch (err) {}
}

function swapBlockReason(node) {
  if (!node) return 'Select an icon, component, or instance to swap';
  if (node.type === 'COMPONENT_SET') return 'A component set cannot be swapped in place';
  let current = node;
  for (let i = 0; i < 64 && current; i++) {
    try {
      if (current.locked) {
        return current === node ? 'That selection is locked' : 'That selection is inside a locked layer';
      }
    } catch (err) {}
    if (current !== node && current.type === 'INSTANCE') {
      return 'A layer inside an instance cannot be swapped';
    }
    current = current.parent;
  }
  return '';
}

function walkNodes(node, visit) {
  if (!node) return;
  visit(node);
  const kids = node.children || [];
  for (let i = 0; i < kids.length; i++) walkNodes(kids[i], visit);
}

async function loadPages() {
  if (typeof figma.loadAllPagesAsync === 'function') {
    try { await figma.loadAllPagesAsync(); } catch (err) {}
  }
}

async function holdingPage() {
  await loadPages();
  const root = figma.root;
  if (!root || !root.children) throw new Error('Cannot store swap Components off the canvas');
  for (let i = 0; i < root.children.length; i++) {
    const page = root.children[i];
    if (page && page.name === HOLDING_PAGE) {
      if (typeof page.loadAsync === 'function') {
        try { await page.loadAsync(); } catch (err) {}
      }
      return page;
    }
  }
  if (typeof figma.createPage !== 'function') throw new Error('Cannot store swap Components off the canvas');
  const page = figma.createPage();
  page.name = HOLDING_PAGE;
  return page;
}

async function findExistingComponent(name, svg) {
  await loadPages();
  const key = componentKey(name, svg);
  const root = figma.root;
  const pages = root && root.children ? root.children : (figma.currentPage ? [figma.currentPage] : []);
  let found = null;
  for (let i = 0; i < pages.length && !found; i++) {
    const page = pages[i];
    if (page && typeof page.loadAsync === 'function') {
      try { await page.loadAsync(); } catch (err) {}
    }
    walkNodes(page, (node) => {
      if (found || !node || node.removed || node.type !== 'COMPONENT') return;
      if (pluginKey(node) === key) found = node;
    });
  }
  return found;
}

async function componentForSwap(svg, name, width, height) {
  const existing = await findExistingComponent(name, svg);
  if (existing) return { component: existing, created: false };
  const page = await holdingPage();
  const component = makeReplacement(svg, name, width, height);
  page.appendChild(component);
  return { component, created: true };
}

async function swapSelection(msg) {
  requirePro();
  const selection = (figma.currentPage && figma.currentPage.selection) || [];
  if (!selection.length) throw new Error('Select an icon, component, or instance to swap');
  const target = selection[0];
  const blocked = swapBlockReason(target);
  if (blocked) throw new Error(blocked);
  const svg = sanitizeCloudSvg(msg.svg);
  const name = cleanName(msg.name, target.name || 'Icon');
  const box = geometry(target) || { x: target.x || 0, y: target.y || 0, width: target.width || INSERT_SIZE, height: target.height || INSERT_SIZE };
  const slot = parentIndex(target);

  if (target.type === 'INSTANCE') {
    if (typeof target.swapComponent !== 'function') {
      throw new Error('This instance cannot be swapped');
    }
    const prepared = await componentForSwap(svg, name, box.width, box.height);
    try {
      target.swapComponent(prepared.component);
      resizeTo(target, box.width, box.height);
      target.name = name;
      figma.currentPage.selection = [target];
      lastRef = target;
      return target;
    } catch (err) {
      if (prepared.created) discardNode(prepared.component);
      throw err;
    }
  }

  if (target.type === 'COMPONENT' && target.children && typeof target.appendChild === 'function') {
    const frame = figma.createNodeFromSvg(svg);
    const oldKids = (target.children || []).slice();
    const incoming = (frame.children || []).slice();
    try {
      for (let i = 0; i < oldKids.length; i++) {
        if (typeof oldKids[i].remove === 'function') oldKids[i].remove();
      }
      for (let i = 0; i < incoming.length; i++) target.appendChild(incoming[i]);
      if (typeof frame.remove === 'function') frame.remove();
      target.name = name;
      resizeTo(target, box.width, box.height);
      target.x = typeof target.x === 'number' ? target.x : box.x;
      target.y = typeof target.y === 'number' ? target.y : box.y;
      stampComponent(target, name, svg);
      figma.currentPage.selection = [target];
      lastRef = target;
      return target;
    } catch (err) {
      discardNode(frame);
      throw err;
    }
  }

  const replacement = makeReplacement(svg, name, box.width, box.height);
  try {
    if (slot.parent && typeof slot.parent.insertChild === 'function') {
      slot.parent.insertChild(slot.index, replacement);
    } else {
      figma.currentPage.appendChild(replacement);
    }
    replacement.x = typeof target.x === 'number' ? target.x : box.x;
    replacement.y = typeof target.y === 'number' ? target.y : box.y;
    resizeTo(replacement, box.width, box.height);
    if (typeof target.remove === 'function') target.remove();
    figma.currentPage.selection = [replacement];
    lastRef = replacement;
    return replacement;
  } catch (err) {
    discardNode(replacement);
    throw err;
  }
}

function postUi(message) {
  if (figma.ui && typeof figma.ui.postMessage === 'function') figma.ui.postMessage(message);
}

async function readStoredKey() {
  if (!figma.clientStorage || typeof figma.clientStorage.getAsync !== 'function') return '';
  const value = await figma.clientStorage.getAsync(KEY_STORE);
  return typeof value === 'string' ? value : '';
}

async function saveKey(key) {
  const token = String(key || '').trim();
  if (!token) throw new Error('Paste a Pro API key first');
  if (figma.clientStorage && typeof figma.clientStorage.setAsync === 'function') {
    await figma.clientStorage.setAsync(KEY_STORE, token);
  }
  return token;
}

async function clearKey() {
  proUnlocked = false;
  if (figma.clientStorage && typeof figma.clientStorage.deleteAsync === 'function') {
    await figma.clientStorage.deleteAsync(KEY_STORE);
  }
}

async function verifyProKey(token) {
  const fetchImpl = typeof fetch === 'function' ? fetch : null;
  if (!fetchImpl) return false;
  const res = await fetchImpl(API_ORIGIN + '/api/library?type=saved', {
    headers: { Authorization: 'Bearer ' + token },
  });
  return !!(res && res.ok);
}

function svgFromDrop(event) {
  const items = (event && event.items) || [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    if (item.type === 'image/svg+xml' || item.type === 'text/html' || item.type === 'text/plain') {
      const data = String(item.data || '');
      const at = data.indexOf('<svg');
      if (at >= 0) return data.slice(at);
    }
  }
  return '';
}

async function handleDrop(event) {
  const raw = svgFromDrop(event);
  if (!raw) return true;
  try {
    const svg = sanitizer() ? sanitizeCloudSvg(raw) : String(raw).replace(PROLOG, '');
    if (!SVG_START.test(svg)) return true;
    const name = cleanName(event && event.dropMetadata && event.dropMetadata.name, 'Icon');
    let node;
    if (proUnlocked && typeof figma.createComponentFromNode === 'function') {
      node = asComponent(sizedSvgNode(svg, INSERT_SIZE), name);
    } else {
      node = sizedSvgNode(svg, INSERT_SIZE);
      node.name = name;
    }
    const parent = event.node && typeof event.node.appendChild === 'function' ? event.node : figma.currentPage;
    parent.appendChild(node);
    node.x = typeof event.x === 'number' ? event.x : 0;
    node.y = typeof event.y === 'number' ? event.y : 0;
    figma.currentPage.selection = [node];
    lastRef = node;
    figma.notify('Inserted ' + node.name);
    return false;
  } catch (err) {
    figma.notify('Could not drop: ' + (err && err.message ? err.message : err), { error: true });
    return false;
  }
}

if (typeof figma.on === 'function') {
  figma.on('drop', handleDrop);
}

figma.ui.onmessage = async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'close') { figma.closePlugin(); return; }
  try {
    if (msg.type === 'load-key') {
      const key = await readStoredKey();
      postUi({ type: 'stored-key', key });
      return;
    }
    if (msg.type === 'save-key') {
      const key = await saveKey(msg.key);
      postUi({ type: 'key-saved', key });
      return;
    }
    if (msg.type === 'clear-key') {
      await clearKey();
      postUi({ type: 'key-cleared' });
      return;
    }
    if (msg.type === 'unlock-pro') {
      const key = String(msg.key || await readStoredKey() || '').trim();
      if (!key) throw new Error('Pro API key required');
      const ok = await verifyProKey(key);
      if (!ok) {
        proUnlocked = false;
        throw new Error('Pro API key required');
      }
      proUnlocked = true;
      postUi({ type: 'pro-unlocked' });
      return;
    }
    if (msg.type === 'swap-selection') {
      const node = await swapSelection(msg);
      if (node) figma.notify('Swapped ' + node.name);
      return;
    }
    const node = await insert(msg);
    if (node) figma.notify((msg.type === 'insert-component' ? 'Inserted component ' : 'Inserted ') + node.name);
  } catch (err) {
    const prefix = msg.type === 'swap-selection' ? 'Could not swap: ' : 'Could not insert: ';
    figma.notify(prefix + (err && err.message ? err.message : err), { error: true });
    postUi({ type: 'plugin-error', error: err && err.message ? err.message : String(err) });
  }
};
