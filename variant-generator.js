// Client-side Thin / Regular / Bold / Duotone SVG variants for Pro Export
// Studio. Source markup is sanitized and given a viewBox before any rewrite.
// Fill-only icons keep their fill and gain a matching stroke outline so
// weight variants never collapse to an empty drawing.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.VariantGenerator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const VARIANTS = {
    thin: { id: 'thin', label: 'Thin', stroke24: 1.25 },
    regular: { id: 'regular', label: 'Regular', stroke24: 2 },
    bold: { id: 'bold', label: 'Bold', stroke24: 2.75 },
    duotone: { id: 'duotone', label: 'Duotone', stroke24: 2 },
  };
  const VARIANT_IDS = ['thin', 'regular', 'bold', 'duotone'];
  const SHAPE_TAGS = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);
  const CLOSED_TAGS = new Set(['circle', 'ellipse', 'rect', 'polygon']);
  const DEFAULT_ACCENT = '#6366f1';
  const DEFAULT_PRIMARY = '#18181b';
  const DEFAULT_OPACITY = 0.28;
  const MIN_OPACITY = 0.2;
  const MAX_OPACITY = 0.35;
  const BASE_VIEWBOX = 24;

  function sanitizeApi() {
    if (root && root.SvgSanitize) return root.SvgSanitize;
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-sanitize'); } catch (_) { /* browser bundle */ }
    }
    return null;
  }

  function optimizeApi() {
    if (root && root.SvgOptimize) return root.SvgOptimize;
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-optimize'); } catch (_) { /* browser bundle */ }
    }
    return null;
  }

  function zipApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./zip-store'); } catch (_) { /* browser bundle */ }
    }
    return root && root.ZipStore;
  }

  function svgAttr(tag, name) {
    const re = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i');
    const m = String(tag).match(re);
    return m ? (m[2] != null ? m[2] : m[3]) : null;
  }

  function setSvgAttr(tag, name, value) {
    const re = new RegExp('\\s' + name + '\\s*=\\s*("[^"]*"|\'[^\']*\')', 'i');
    if (re.test(tag)) return tag.replace(re, ' ' + name + '="' + value + '"');
    return tag.replace(/\/?\s*>$/, (end) => ' ' + name + '="' + value + '"' + end);
  }

  function ensureViewBox(svg) {
    const opt = optimizeApi();
    if (opt && typeof opt.normalizeViewBox === 'function') {
      return opt.normalizeViewBox(String(svg || ''));
    }
    return String(svg || '').replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = '<svg' + attrs + '>';
      const viewBox = svgAttr(next, 'viewBox');
      if (viewBox) {
        const parts = viewBox.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
          next = setSvgAttr(next, 'viewBox', parts.join(' '));
        }
        return next;
      }
      const w = parseFloat(svgAttr(next, 'width'));
      const h = parseFloat(svgAttr(next, 'height'));
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        next = setSvgAttr(next, 'viewBox', '0 0 ' + w + ' ' + h);
      } else {
        next = setSvgAttr(next, 'viewBox', '0 0 24 24');
      }
      return next;
    });
  }

  function sanitizeSource(svg) {
    const api = sanitizeApi();
    if (!api) throw new Error('The SVG sanitizer failed to load. Refresh and try again.');
    const result = typeof api.sanitizeLibrarySvg === 'function'
      ? api.sanitizeLibrarySvg(svg)
      : api.sanitizeSvg(svg, { maxBytes: api.LIBRARY_MAX_BYTES || 512 * 1024 });
    if (!result || !result.ok || !result.svg) {
      throw new Error((result && result.error) || 'This SVG cannot be exported.');
    }
    return ensureViewBox(result.svg);
  }

  function sanitizeOutput(svg) {
    const api = sanitizeApi();
    if (!api) throw new Error('The SVG sanitizer failed to load. Refresh and try again.');
    const result = typeof api.sanitizeLibrarySvg === 'function'
      ? api.sanitizeLibrarySvg(svg)
      : api.sanitizeSvg(svg, { maxBytes: api.LIBRARY_MAX_BYTES || 512 * 1024 });
    if (!result || !result.ok || !result.svg) {
      throw new Error((result && result.error) || 'This variant could not be cleaned.');
    }
    return ensureViewBox(result.svg);
  }

  function parseHex(value) {
    const raw = String(value || '').trim();
    const six = raw.match(/^#?([0-9a-fA-F]{6})$/);
    if (six) return '#' + six[1].toLowerCase();
    const three = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (three) return '#' + three[1].split('').map((ch) => ch + ch).join('').toLowerCase();
    return null;
  }

  function slugName(name) {
    return String(name || 'icon')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '') || 'icon';
  }

  function variantFileName(name, variant) {
    return slugName(name) + '-' + resolveVariant(variant) + '.svg';
  }

  function zipFileName(name) {
    return 'getemojicon-' + slugName(name) + '-variants.zip';
  }

  function resolveVariant(value) {
    const id = String(value || 'regular').toLowerCase();
    return VARIANTS[id] ? id : 'regular';
  }

  function clampOpacity(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_OPACITY;
    const unit = n > 1 ? n / 100 : n;
    return Math.round(Math.max(MIN_OPACITY, Math.min(MAX_OPACITY, unit)) * 100) / 100;
  }

  function formatNumber(value) {
    const n = Math.round(Number(value) * 100) / 100;
    if (!Number.isFinite(n)) return '0';
    return String(n);
  }

  function resolveAccent(options) {
    const opts = options || {};
    const kit = opts.brandKit || {};
    const swatch = Array.isArray(kit.swatches) ? parseHex(kit.swatches[0]) : null;
    const preferAccent = opts.preferBrandAccent === true || kit.styleLock === true;
    return parseHex(opts.accentColor)
      || (preferAccent ? swatch : null)
      || parseHex(opts.brandColor)
      || parseHex(kit.color)
      || swatch
      || DEFAULT_ACCENT;
  }

  function sanitizeIdPrefix(prefix) {
    const raw = String(prefix || 'p').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return raw || 'p';
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function collectSvgIds(svg) {
    const ids = [];
    const seen = new Set();
    const re = /\sid\s*=\s*("([^"]*)"|'([^']*)')/gi;
    let match;
    while ((match = re.exec(String(svg || '')))) {
      const id = String(match[2] != null ? match[2] : match[3] || '').trim();
      if (!id || seen.has(id)) continue;
      if (!/^[A-Za-z_][\w:.-]*$/.test(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  }

  function scopePreviewIds(svg, prefix) {
    const text = String(svg || '');
    const safe = sanitizeIdPrefix(prefix);
    const ids = collectSvgIds(text).sort((a, b) => b.length - a.length);
    if (!ids.length) return text;
    let out = text;
    ids.forEach((id) => {
      if (id.indexOf(safe + '-') === 0) return;
      const next = safe + '-' + id;
      const escaped = escapeRegExp(id);
      out = out.replace(new RegExp('\\sid\\s*=\\s*(["\'])' + escaped + '\\1', 'gi'), ' id="' + next + '"');
      out = out.replace(new RegExp('url\\(\\s*(["\']?)#' + escaped + '\\1\\s*\\)', 'gi'), 'url(#' + next + ')');
      out = out.replace(new RegExp('\\s(href|xlink:href)\\s*=\\s*(["\'])#' + escaped + '\\2', 'gi'), ' $1="#' + next + '"');
    });
    return out;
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
    if (node.type === 'element' && String(node.name).toLowerCase() === 'svg') return node;
    for (const child of node.children || []) {
      const found = findSvg(child);
      if (found) return found;
    }
    return null;
  }

  function attrValue(node, name) {
    const lower = String(name).toLowerCase();
    for (const attr of node.attrs || []) {
      if (String(attr.name).toLowerCase() === lower) return attr.value;
    }
    return null;
  }

  function setAttr(node, name, value) {
    const lower = String(name).toLowerCase();
    for (const attr of node.attrs || []) {
      if (String(attr.name).toLowerCase() === lower) {
        attr.value = value;
        return;
      }
    }
    node.attrs = node.attrs || [];
    node.attrs.push({ name, value });
  }

  function styleProp(style, name) {
    const re = new RegExp('(?:^|;)\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*([^;]+)', 'i');
    const m = String(style || '').match(re);
    return m ? m[1].trim() : null;
  }

  function setStyleProp(node, name, value) {
    const current = String(attrValue(node, 'style') || '');
    if (!current) return;
    const re = new RegExp('(?:^|;)\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*[^;]*', 'i');
    let next;
    if (re.test(current)) {
      next = current.replace(re, (full) => (full.startsWith(';') ? '; ' : '') + name + ': ' + value);
    } else {
      next = current.replace(/;?\s*$/, '') + '; ' + name + ': ' + value;
    }
    setAttr(node, 'style', next.replace(/^;\s*/, ''));
  }

  function paintValue(node, name) {
    const own = attrValue(node, name);
    if (own != null) return own;
    return styleProp(attrValue(node, 'style'), name);
  }

  function paintIsVisible(value) {
    const v = String(value || '').trim().toLowerCase();
    return !!v && v !== 'none' && v !== 'transparent';
  }

  function inheritedPaint(node, name, parentValue, fallback) {
    const own = paintValue(node, name);
    if (own != null) return own;
    if (parentValue != null) return parentValue;
    return fallback;
  }

  function viewBoxSize(svgNode) {
    const viewBox = attrValue(svgNode, 'viewBox');
    if (viewBox) {
      const parts = viewBox.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
        return Math.min(parts[2], parts[3]);
      }
    }
    const w = parseFloat(attrValue(svgNode, 'width'));
    const h = parseFloat(attrValue(svgNode, 'height'));
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return Math.min(w, h);
    return BASE_VIEWBOX;
  }

  function strokeWidthFor(variant, size) {
    const spec = VARIANTS[resolveVariant(variant)] || VARIANTS.regular;
    const scale = (Number(size) > 0 ? Number(size) : BASE_VIEWBOX) / BASE_VIEWBOX;
    return formatNumber(spec.stroke24 * scale);
  }

  function pathIsClosed(d) {
    return /[zZ]\s*$/.test(String(d || '').trim()) || /[zZ]/.test(String(d || ''));
  }

  function isClosedShape(node) {
    const tag = String(node.name || '').toLowerCase();
    if (CLOSED_TAGS.has(tag)) return true;
    if (tag === 'path') return pathIsClosed(attrValue(node, 'd'));
    if (tag === 'polyline') {
      const pts = String(attrValue(node, 'points') || '').trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
      return pts.length >= 6 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1];
    }
    return false;
  }

  function firstPaintColor(value, fallback) {
    const hex = parseHex(value);
    if (hex) return hex;
    const raw = String(value || '').trim();
    if (!raw || /^(none|transparent)$/i.test(raw)) return fallback;
    if (/^currentcolor$/i.test(raw)) return 'currentColor';
    if (/^url\(/i.test(raw)) return fallback;
    return raw;
  }

  function isClipOrMask(tag) {
    return tag === 'clippath' || tag === 'mask';
  }

  function hasClipOrMaskRef(node) {
    const clip = paintValue(node, 'clip-path');
    const mask = paintValue(node, 'mask');
    const clipOn = clip != null && String(clip).trim() !== '' && !/^none$/i.test(String(clip).trim());
    const maskOn = mask != null && String(mask).trim() !== '' && !/^none$/i.test(String(mask).trim());
    return clipOn || maskOn;
  }

  function preserveClipMaskPaint(svgNode) {
    function walk(node, parentFill, parentStroke, inside) {
      if (!node || node.type !== 'element') return;
      const tag = String(node.name || '').toLowerCase();
      const nowInside = inside || isClipOrMask(tag);
      const fill = inheritedPaint(node, 'fill', parentFill, parentFill);
      const stroke = inheritedPaint(node, 'stroke', parentStroke, parentStroke);
      if (nowInside && (SHAPE_TAGS.has(tag) || tag === 'g' || tag === 'use')) {
        if (paintValue(node, 'fill') == null && fill != null) setAttr(node, 'fill', fill);
        if (paintValue(node, 'stroke') == null && stroke != null && stroke !== 'none') setAttr(node, 'stroke', stroke);
      }
      for (const child of node.children || []) walk(child, fill, stroke, nowInside);
    }
    const rootFill = inheritedPaint(svgNode, 'fill', null, '#000000');
    const rootStroke = inheritedPaint(svgNode, 'stroke', null, 'none');
    walk(svgNode, rootFill, rootStroke, false);
  }

  function preserveClippedShapePaint(svgNode) {
    function walk(node, parentFill, parentStroke, clipped) {
      if (!node || node.type !== 'element') return;
      const tag = String(node.name || '').toLowerCase();
      if (isClipOrMask(tag)) return;
      const nowClipped = clipped || hasClipOrMaskRef(node);
      const fill = inheritedPaint(node, 'fill', parentFill, parentFill);
      const stroke = inheritedPaint(node, 'stroke', parentStroke, parentStroke);
      if (nowClipped && (SHAPE_TAGS.has(tag) || tag === 'g' || tag === 'use')) {
        if (paintValue(node, 'fill') == null && fill != null) setAttr(node, 'fill', fill);
        if (paintValue(node, 'stroke') == null && stroke != null && stroke !== 'none') setAttr(node, 'stroke', stroke);
      }
      for (const child of node.children || []) walk(child, fill, stroke, nowClipped);
    }
    const rootFill = inheritedPaint(svgNode, 'fill', null, '#000000');
    const rootStroke = inheritedPaint(svgNode, 'stroke', null, 'none');
    walk(svgNode, rootFill, rootStroke, hasClipOrMaskRef(svgNode));
  }

  function classifyTree(svgNode) {
    const stats = {
      shapes: 0,
      stroked: 0,
      filled: 0,
      closed: 0,
      primary: null,
    };
    function walk(node, parentFill, parentStroke) {
      if (!node || node.type !== 'element') return;
      const tag = String(node.name || '').toLowerCase();
      if (isClipOrMask(tag)) return;
      const fill = inheritedPaint(node, 'fill', parentFill, tag === 'svg' ? '#000000' : parentFill);
      const stroke = inheritedPaint(node, 'stroke', parentStroke, tag === 'svg' ? 'none' : parentStroke);
      if (SHAPE_TAGS.has(tag)) {
        stats.shapes += 1;
        const stroked = tag === 'line' || paintIsVisible(stroke);
        const filled = tag !== 'line' && paintIsVisible(fill);
        if (stroked) {
          stats.stroked += 1;
          if (!stats.primary) stats.primary = firstPaintColor(stroke, null);
        }
        if (filled) {
          stats.filled += 1;
          if (!stats.primary) stats.primary = firstPaintColor(fill, null);
        }
        if (isClosedShape(node)) stats.closed += 1;
      }
      for (const child of node.children || []) walk(child, fill, stroke);
    }
    walk(svgNode, null, null);
    const fillOnly = stats.filled > 0 && stats.stroked === 0;
    const strokeOnly = stats.stroked > 0 && stats.filled === 0;
    const mixed = stats.stroked > 0 && stats.filled > 0;
    return {
      shapes: stats.shapes,
      stroked: stats.stroked,
      filled: stats.filled,
      closed: stats.closed,
      fillOnly,
      strokeOnly,
      mixed,
      kind: fillOnly ? 'fill' : mixed ? 'mixed' : strokeOnly ? 'stroke' : 'empty',
      primary: stats.primary || DEFAULT_PRIMARY,
    };
  }

  function ensureStrokeCaps(node) {
    if (!paintValue(node, 'stroke-linecap') && !styleProp(attrValue(node, 'style'), 'stroke-linecap')) {
      setAttr(node, 'stroke-linecap', 'round');
    }
    if (!paintValue(node, 'stroke-linejoin') && !styleProp(attrValue(node, 'style'), 'stroke-linejoin')) {
      setAttr(node, 'stroke-linejoin', 'round');
    }
  }

  function applyStrokeWidth(node, width) {
    setAttr(node, 'stroke-width', width);
    if (styleProp(attrValue(node, 'style'), 'stroke-width') != null) {
      setStyleProp(node, 'stroke-width', width);
    }
  }

  function applyWeight(svgNode, variant, info, size) {
    preserveClipMaskPaint(svgNode);
    preserveClippedShapePaint(svgNode);
    const width = strokeWidthFor(variant, size);
    const fillOnly = info.fillOnly;
    if (paintIsVisible(inheritedPaint(svgNode, 'stroke', null, 'none')) || attrValue(svgNode, 'stroke-width') != null || fillOnly) {
      applyStrokeWidth(svgNode, width);
    }
    if (fillOnly) {
      const outline = firstPaintColor(info.primary, DEFAULT_PRIMARY);
      setAttr(svgNode, 'fill', 'none');
      if (!paintIsVisible(paintValue(svgNode, 'stroke'))) setAttr(svgNode, 'stroke', outline);
      ensureStrokeCaps(svgNode);
    } else if (paintIsVisible(inheritedPaint(svgNode, 'stroke', null, 'none'))) {
      ensureStrokeCaps(svgNode);
    }

    function walk(node, parentFill, parentStroke, clipped) {
      if (!node || node.type !== 'element') return;
      const tag = String(node.name || '').toLowerCase();
      if (isClipOrMask(tag)) return;
      const nowClipped = clipped || hasClipOrMaskRef(node);
      const fill = inheritedPaint(node, 'fill', parentFill, parentFill);
      const stroke = inheritedPaint(node, 'stroke', parentStroke, parentStroke);
      if (SHAPE_TAGS.has(tag)) {
        const stroked = tag === 'line' || paintIsVisible(stroke);
        const filled = tag !== 'line' && paintIsVisible(fill);
        if (fillOnly && filled && nowClipped) {
          if (paintValue(node, 'fill') == null && fill != null) setAttr(node, 'fill', fill);
        } else if (fillOnly && filled) {
          const color = firstPaintColor(paintValue(node, 'fill') || fill, info.primary);
          setAttr(node, 'fill', 'none');
          if (styleProp(attrValue(node, 'style'), 'fill') != null) setStyleProp(node, 'fill', 'none');
          setAttr(node, 'stroke', color);
          applyStrokeWidth(node, width);
          ensureStrokeCaps(node);
        } else if (stroked) {
          applyStrokeWidth(node, width);
          ensureStrokeCaps(node);
        } else if (attrValue(node, 'stroke-width') != null || styleProp(attrValue(node, 'style'), 'stroke-width') != null) {
          applyStrokeWidth(node, width);
        }
      } else if (tag === 'g' && (attrValue(node, 'stroke-width') != null || paintIsVisible(paintValue(node, 'stroke')))) {
        applyStrokeWidth(node, width);
      }
      for (const child of node.children || []) walk(child, fill, stroke, nowClipped);
    }

    const rootFill = inheritedPaint(svgNode, 'fill', null, '#000000');
    const rootStroke = inheritedPaint(svgNode, 'stroke', null, fillOnly ? firstPaintColor(info.primary, DEFAULT_PRIMARY) : 'none');
    for (const child of svgNode.children || []) walk(child, rootFill, rootStroke, hasClipOrMaskRef(svgNode));
    return width;
  }

  function applyDuotone(svgNode, info, size, accent, opacity) {
    preserveClipMaskPaint(svgNode);
    const primary = firstPaintColor(info.primary, DEFAULT_PRIMARY);
    const width = strokeWidthFor('regular', size);
    applyStrokeWidth(svgNode, width);
    if (!paintIsVisible(paintValue(svgNode, 'stroke')) && info.fillOnly) {
      setAttr(svgNode, 'stroke', primary);
    }
    ensureStrokeCaps(svgNode);

    function walk(node, parentFill, parentStroke) {
      if (!node || node.type !== 'element') return;
      const tag = String(node.name || '').toLowerCase();
      if (isClipOrMask(tag)) return;
      const fill = inheritedPaint(node, 'fill', parentFill, parentFill);
      const stroke = inheritedPaint(node, 'stroke', parentStroke, parentStroke);
      if (SHAPE_TAGS.has(tag)) {
        const closed = isClosedShape(node);
        const stroked = tag === 'line' || paintIsVisible(stroke);
        const filled = tag !== 'line' && paintIsVisible(fill);
        if (closed && (filled || stroked || info.fillOnly)) {
          setAttr(node, 'fill', accent);
          setAttr(node, 'fill-opacity', formatNumber(opacity));
          if (styleProp(attrValue(node, 'style'), 'fill') != null) setStyleProp(node, 'fill', accent);
          if (styleProp(attrValue(node, 'style'), 'fill-opacity') != null) setStyleProp(node, 'fill-opacity', formatNumber(opacity));
          if (!stroked) {
            setAttr(node, 'stroke', primary);
          } else if (!paintIsVisible(paintValue(node, 'stroke')) && paintIsVisible(stroke)) {
            setAttr(node, 'stroke', firstPaintColor(stroke, primary));
          }
          applyStrokeWidth(node, width);
          ensureStrokeCaps(node);
        } else if (stroked) {
          if (!paintIsVisible(paintValue(node, 'stroke'))) setAttr(node, 'stroke', firstPaintColor(stroke, primary));
          applyStrokeWidth(node, width);
          ensureStrokeCaps(node);
        }
      }
      for (const child of node.children || []) walk(child, fill, stroke);
    }

    const rootFill = inheritedPaint(svgNode, 'fill', null, '#000000');
    const rootStroke = inheritedPaint(svgNode, 'stroke', null, info.fillOnly ? primary : 'none');
    for (const child of svgNode.children || []) walk(child, rootFill, rootStroke);
    return width;
  }

  function notesFor(info, variant) {
    const notes = [];
    if (info.fillOnly && variant !== 'duotone') {
      notes.push('This icon is fill-only, so Thin / Regular / Bold convert it to a matching stroke outline.');
    }
    if (info.fillOnly && variant === 'duotone') {
      notes.push('This icon is fill-only, so Duotone tints the filled shapes and outlines them in the primary color.');
    }
    if (info.kind === 'empty') {
      notes.push('No drawable stroke or fill was found; the sanitized source is kept so the SVG stays usable.');
    }
    if (info.mixed) {
      notes.push('Mixed icon: stroke weights are rewritten and fills are preserved.');
    }
    return notes;
  }

  function hasDrawable(svg) {
    return /<(?:path|circle|ellipse|rect|line|polyline|polygon|use)\b/i.test(String(svg || ''));
  }

  function normalizeOptions(options) {
    const opts = options || {};
    return {
      name: opts.name || 'icon',
      accentColor: resolveAccent(opts),
      opacity: clampOpacity(opts.opacity != null ? opts.opacity : opts.accentOpacity),
      brandKit: opts.brandKit || null,
    };
  }

  function parseCleanTree(svg) {
    const clean = sanitizeSource(svg);
    const api = sanitizeApi();
    if (!api || typeof api.parseMarkup !== 'function') {
      throw new Error('The SVG sanitizer failed to load. Refresh and try again.');
    }
    const tree = api.parseMarkup(clean);
    const svgNode = findSvg(tree);
    if (!svgNode) throw new Error('This SVG cannot be exported.');
    return { clean, svgNode };
  }

  function generateVariant(svg, variant, options) {
    const id = resolveVariant(variant);
    const opts = normalizeOptions(options);
    const parsed = parseCleanTree(svg);
    const info = classifyTree(parsed.svgNode);
    const size = viewBoxSize(parsed.svgNode);
    let width = strokeWidthFor(id === 'duotone' ? 'regular' : id, size);
    if (info.kind !== 'empty') {
      if (id === 'duotone') width = applyDuotone(parsed.svgNode, info, size, opts.accentColor, opts.opacity);
      else width = applyWeight(parsed.svgNode, id, info, size);
    }
    let markup = serialize(parsed.svgNode);
    if (!hasDrawable(markup)) markup = parsed.clean;
    const cleanOut = sanitizeOutput(markup);
    if (!hasDrawable(cleanOut)) {
      throw new Error('This variant would be empty after cleaning.');
    }
    return {
      id,
      label: VARIANTS[id].label,
      svg: cleanOut,
      sanitized: parsed.clean,
      strokeWidth: width,
      viewBoxSize: size,
      kind: info.kind,
      fillOnly: info.fillOnly,
      mixed: info.mixed,
      primary: info.primary,
      accentColor: opts.accentColor,
      opacity: opts.opacity,
      notes: notesFor(info, id),
      filename: variantFileName(opts.name, id),
    };
  }

  function generateAllVariants(svg, options) {
    const opts = normalizeOptions(options);
    const variants = {};
    for (const id of VARIANT_IDS) variants[id] = generateVariant(svg, id, opts);
    return {
      variants,
      name: opts.name,
      slug: slugName(opts.name),
      accentColor: opts.accentColor,
      opacity: opts.opacity,
      zipName: zipFileName(opts.name),
    };
  }

  function buildReadme(pack) {
    const first = pack.variants.thin;
    const lines = [
      'GetEmojicon style variants',
      '',
      'Icon: ' + pack.slug,
      'Source kind: ' + first.kind,
      'Duotone accent: ' + pack.accentColor,
      'Duotone opacity: ' + Math.round(pack.opacity * 100) + '%',
      '',
      'Files',
      '- ' + pack.slug + '-thin.svg — light stroke (~1.25 on 24×24, scaled to the viewBox)',
      '- ' + pack.slug + '-regular.svg — standard stroke (~2 on 24×24)',
      '- ' + pack.slug + '-bold.svg — heavy stroke (~2.75 on 24×24)',
      '- ' + pack.slug + '-duotone.svg — primary strokes/shapes plus a translucent accent fill',
      '',
    ];
    const notes = [];
    for (const id of VARIANT_IDS) {
      for (const note of pack.variants[id].notes || []) {
        if (!notes.includes(note)) notes.push(note);
      }
    }
    if (notes.length) {
      lines.push('Notes');
      for (const note of notes) lines.push('- ' + note);
      lines.push('');
    }
    lines.push('These SVGs were sanitized in the browser. Re-sanitize if you edit them by hand.');
    lines.push('');
    return lines.join('\n');
  }

  function buildVariantZip(svg, options) {
    const ZipStore = zipApi();
    if (!ZipStore || typeof ZipStore.zipStore !== 'function') {
      throw new Error('The ZIP helper failed to load. Refresh and try again.');
    }
    const pack = generateAllVariants(svg, options);
    const files = VARIANT_IDS.map((id) => ({
      name: pack.variants[id].filename,
      data: pack.variants[id].svg,
    }));
    files.push({ name: 'README.txt', data: buildReadme(pack) });
    return {
      zip: ZipStore.zipStore(files),
      filename: pack.zipName,
      files,
      pack,
      readme: files[files.length - 1].data,
    };
  }

  return {
    VARIANTS,
    VARIANT_IDS,
    DEFAULT_ACCENT,
    DEFAULT_OPACITY,
    MIN_OPACITY,
    MAX_OPACITY,
    ensureViewBox,
    sanitizeSource,
    parseHex,
    slugName,
    resolveVariant,
    clampOpacity,
    resolveAccent,
    strokeWidthFor,
    variantFileName,
    zipFileName,
    classifyTree,
    generateVariant,
    generateAllVariants,
    buildReadme,
    buildVariantZip,
    normalizeOptions,
    scopePreviewIds,
    collectSvgIds,
  };
});
