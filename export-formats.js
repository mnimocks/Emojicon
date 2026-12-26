// Multi-format export helpers for Pro Export Studio: JSX, Vue SFC, CSS data
// URI, PNG raster sizes, and a PNG-in-ICO favicon bundle. Canvas work stays
// in the browser; the string and ICO encoders run in Node tests too.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ExportFormats = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ATTR_CAMEL = {
    'accent-height': 'accentHeight',
    'alignment-baseline': 'alignmentBaseline',
    'baseline-shift': 'baselineShift',
    'clip-path': 'clipPath',
    'clip-rule': 'clipRule',
    'clipPathUnits': 'clipPathUnits',
    'color-interpolation': 'colorInterpolation',
    'color-interpolation-filters': 'colorInterpolationFilters',
    'dominant-baseline': 'dominantBaseline',
    'fill-opacity': 'fillOpacity',
    'fill-rule': 'fillRule',
    'flood-color': 'floodColor',
    'flood-opacity': 'floodOpacity',
    'font-family': 'fontFamily',
    'font-size': 'fontSize',
    'font-size-adjust': 'fontSizeAdjust',
    'font-stretch': 'fontStretch',
    'font-style': 'fontStyle',
    'font-variant': 'fontVariant',
    'font-weight': 'fontWeight',
    'glyph-orientation-horizontal': 'glyphOrientationHorizontal',
    'glyph-orientation-vertical': 'glyphOrientationVertical',
    'horiz-adv-x': 'horizAdvX',
    'horiz-origin-x': 'horizOriginX',
    'image-rendering': 'imageRendering',
    'letter-spacing': 'letterSpacing',
    'lighting-color': 'lightingColor',
    'marker-end': 'markerEnd',
    'marker-mid': 'markerMid',
    'marker-start': 'markerStart',
    'overline-position': 'overlinePosition',
    'overline-thickness': 'overlineThickness',
    'paint-order': 'paintOrder',
    'pointer-events': 'pointerEvents',
    'shape-rendering': 'shapeRendering',
    'stop-color': 'stopColor',
    'stop-opacity': 'stopOpacity',
    'strikethrough-position': 'strikethroughPosition',
    'strikethrough-thickness': 'strikethroughThickness',
    'stroke-dasharray': 'strokeDasharray',
    'stroke-dashoffset': 'strokeDashoffset',
    'stroke-linecap': 'strokeLinecap',
    'stroke-linejoin': 'strokeLinejoin',
    'stroke-miterlimit': 'strokeMiterlimit',
    'stroke-opacity': 'strokeOpacity',
    'stroke-width': 'strokeWidth',
    'text-anchor': 'textAnchor',
    'text-decoration': 'textDecoration',
    'text-rendering': 'textRendering',
    'underline-position': 'underlinePosition',
    'underline-thickness': 'underlineThickness',
    'unicode-bidi': 'unicodeBidi',
    'unicode-range': 'unicodeRange',
    'units-per-em': 'unitsPerEm',
    'v-alphabetic': 'vAlphabetic',
    'v-hanging': 'vHanging',
    'v-ideographic': 'vIdeographic',
    'v-mathematical': 'vMathematical',
    'vector-effect': 'vectorEffect',
    'vert-adv-y': 'vertAdvY',
    'vert-origin-x': 'vertOriginX',
    'vert-origin-y': 'vertOriginY',
    'word-spacing': 'wordSpacing',
    'writing-mode': 'writingMode',
    'xlink:href': 'xlinkHref',
    'xml:space': 'xmlSpace',
    'xmlns:xlink': 'xmlnsXlink',
    class: 'className',
    tabindex: 'tabIndex',
  };

  const ICO_SIZES = [16, 32, 48];
  const BASE_SIZES = [24, 32, 48, 64];

  function slugName(name) {
    return String(name || 'icon')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '') || 'icon';
  }

  function componentName(name) {
    const parts = String(name || 'Icon')
      .replace(/[^a-zA-Z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    let id = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
    if (!id) id = 'Icon';
    if (/^[0-9]/.test(id)) id = 'Icon' + id;
    if (id.toLowerCase() === 'svg') id = 'SvgIcon';
    return id;
  }

  function camelAttr(name) {
    if (ATTR_CAMEL[name]) return ATTR_CAMEL[name];
    if (name.indexOf(':') >= 0 || name.indexOf('-') >= 0) {
      return name.replace(/[:\-]([a-z])/gi, (_, ch) => ch.toUpperCase());
    }
    return name;
  }

  function optimizeApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-optimize'); } catch (_) { /* browser */ }
    }
    return typeof globalThis !== 'undefined' ? globalThis.SvgOptimize : null;
  }

  function sanitizeApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-sanitize'); } catch (_) { /* browser */ }
    }
    return typeof globalThis !== 'undefined' ? globalThis.SvgSanitize : null;
  }

  function sanitizeForExport(svg) {
    const api = sanitizeApi();
    if (!api) throw new Error('The SVG sanitizer failed to load. Refresh and try again.');
    const result = typeof api.sanitizeLibrarySvg === 'function'
      ? api.sanitizeLibrarySvg(svg)
      : api.sanitizeSvg(svg);
    if (!result || !result.ok || !result.svg) {
      throw new Error((result && result.error) || 'This SVG cannot be exported.');
    }
    return result.svg;
  }

  function cleanExportSvg(svg) {
    const opt = optimizeApi();
    let text = String(svg || '');
    if (opt && opt.stripEditorMarkup) text = opt.stripEditorMarkup(text);
    else {
      text = text.replace(/^\uFEFF/, '').replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    }
    const start = text.search(/<svg\b/i);
    return (start >= 0 ? text.slice(start) : text).trim();
  }

  function camelCaseSvg(svg) {
    return String(svg || '').replace(/<([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g, (full, tag, attrs, close) => {
      const next = attrs.replace(/([:@\w-]+)\s*=/g, (m, attr) => camelAttr(attr) + '=');
      return '<' + tag + next + close + '>';
    });
  }

  function jsxStyleProp(name) {
    const raw = String(name || '').trim();
    if (!raw) return '';
    if (raw.startsWith('--')) return raw;
    if (raw.startsWith('-')) {
      const rest = raw.slice(1).replace(/-([a-z])/gi, (_, ch) => ch.toUpperCase());
      return rest.charAt(0).toUpperCase() + rest.slice(1);
    }
    return raw.replace(/-([a-z])/gi, (_, ch) => ch.toUpperCase());
  }

  function styleStringToJsx(style) {
    const parts = [];
    for (const decl of String(style || '').split(';')) {
      const idx = decl.indexOf(':');
      if (idx < 0) continue;
      const prop = jsxStyleProp(decl.slice(0, idx));
      const value = decl.slice(idx + 1).trim();
      if (!prop) continue;
      const key = /^[A-Za-z_][\w]*$/.test(prop) ? prop : JSON.stringify(prop);
      parts.push(key + ': ' + JSON.stringify(value));
    }
    return parts.join(', ');
  }

  function convertJsxStyles(svg) {
    return String(svg || '').replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (full, _q, dq, sq) => {
      const raw = dq != null ? dq : sq;
      return ' style={{ ' + styleStringToJsx(raw) + ' }}';
    });
  }

  function ensureXmlns(svg) {
    return String(svg || '').replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs;
      if (!/\sxmlns=/.test(next)) next += ' xmlns="http://www.w3.org/2000/svg"';
      return '<svg' + next + '>';
    });
  }

  function stripRootSize(attrs) {
    return String(attrs || '').replace(/\s(?:width|height)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  function prepareComponentSvg(svg, options) {
    const opts = options || {};
    let text = sanitizeForExport(svg);
    const opt = optimizeApi();
    if (opts.currentColor && opt && typeof opt.optimizeSvg === 'function') {
      text = opt.optimizeSvg(text, { currentColor: true }).svg;
    } else {
      text = cleanExportSvg(text);
    }
    return ensureXmlns(text);
  }

  function rewriteSvgOpen(svg, buildOpen) {
    return String(svg || '').replace(/<svg\b([^>]*)>/i, (full, attrs) => buildOpen(attrs));
  }

  function toJsx(svg, name, options) {
    const ident = componentName(name);
    let body = camelCaseSvg(prepareComponentSvg(svg, options));
    body = convertJsxStyles(body);
    body = rewriteSvgOpen(body, (attrs) => '<svg width={size} height={size}' + stripRootSize(attrs) + ' {...props}>');
    return 'export function ' + ident + '({ size = 24, ...props } = {}) {\n  return (\n    ' + body + '\n  );\n}\n';
  }

  function toTsx(svg, name, options) {
    const ident = componentName(name);
    let body = camelCaseSvg(prepareComponentSvg(svg, options));
    body = convertJsxStyles(body);
    body = rewriteSvgOpen(body, (attrs) => '<svg width={size} height={size}' + stripRootSize(attrs) + ' {...props}>');
    return "import type { SVGProps } from 'react';\n\n"
      + 'export type ' + ident + 'Props = SVGProps<SVGSVGElement> & { size?: number | string };\n\n'
      + 'export function ' + ident + '({ size = 24, ...props }: ' + ident + 'Props) {\n'
      + '  return (\n    ' + body + '\n  );\n}\n';
  }

  function toVue(svg, name, options) {
    let body = prepareComponentSvg(svg, options);
    body = rewriteSvgOpen(body, (attrs) => '<svg :width="size" :height="size"' + stripRootSize(attrs) + ' v-bind="$attrs">');
    return '<script setup>\n'
      + 'defineProps({\n'
      + '  size: { type: [Number, String], default: 24 },\n'
      + '});\n'
      + '</script>\n\n'
      + '<template>\n  ' + body + '\n</template>\n';
  }

  function toSvelte(svg, name, options) {
    let body = prepareComponentSvg(svg, options);
    body = rewriteSvgOpen(body, (attrs) => '<svg width={size} height={size}' + stripRootSize(attrs) + ' {...$$restProps}>');
    return '<script>\n  export let size = 24;\n</script>\n\n' + body + '\n';
  }

  function toTailwindSnippet(name, options) {
    const ident = componentName(name);
    const current = options && options.currentColor;
    const cls = current ? 'w-6 h-6 text-indigo-500' : 'w-6 h-6';
    return '<' + ident + ' className="' + cls + '" />\n';
  }

  function componentFileName(name, ext) {
    return componentName(name) + '.' + String(ext || 'jsx').replace(/^\./, '');
  }

  function encodeSvgDataUri(svg) {
    const cleaned = ensureXmlns(String(svg || '').trim())
      .replace(/\s+/g, ' ')
      .replace(/"/g, "'");
    return 'data:image/svg+xml,' + encodeURIComponent(cleaned)
      .replace(/'/g, '%27')
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29');
  }

  function toCssDataUri(svg, className) {
    const uri = encodeSvgDataUri(svg);
    const cls = '.' + slugName(className || 'icon');
    return {
      uri,
      css: cls + ' {\n  background-image: url("' + uri + '");\n  background-repeat: no-repeat;\n  background-size: contain;\n}\n',
    };
  }

  function sizedSvg(svg, px) {
    const size = String(Math.max(1, Math.round(Number(px) || 24)));
    return ensureXmlns(svg).replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs.replace(/\s(?:width|height)="[^"]*"/g, '');
      return '<svg' + next + ' width="' + size + '" height="' + size + '">';
    });
  }

  function builtinSvg(entry, options) {
    const opts = options || {};
    const w = Number(entry && entry.w) || 24;
    const h = Number(entry && entry.h) || 24;
    const fill = opts.fill || '#18181b';
    const size = opts.size ? Math.max(1, Math.round(Number(opts.size))) : null;
    const path = String((entry && entry.path) || '');
    const dim = size ? ' width="' + size + '" height="' + size + '"' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '"' + dim + ' fill="' + fill + '"><path d="' + path.replace(/"/g, '') + '"/></svg>';
  }

  function u16(view, offset, value) { view.setUint16(offset, value, true); }
  function u32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer && Buffer.isBuffer(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return new Uint8Array(value || []);
  }

  // PNG-in-ICO: ICONDIR + ICONDIRENTRY per image + concatenated PNG payloads.
  function encodeIco(images) {
    const list = (images || []).map((img) => ({
      width: Math.max(1, Math.min(256, Math.round(Number(img.width) || 16))),
      height: Math.max(1, Math.min(256, Math.round(Number(img.height) || img.width || 16))),
      png: asBytes(img.png),
    })).filter((img) => img.png.length);
    const count = list.length;
    const headerSize = 6 + 16 * count;
    let payload = 0;
    for (const img of list) payload += img.png.length;
    const out = new Uint8Array(headerSize + payload);
    const view = new DataView(out.buffer);
    u16(view, 0, 0);
    u16(view, 2, 1);
    u16(view, 4, count);
    let offset = headerSize;
    list.forEach((img, i) => {
      const entry = 6 + i * 16;
      out[entry] = img.width >= 256 ? 0 : img.width;
      out[entry + 1] = img.height >= 256 ? 0 : img.height;
      out[entry + 2] = 0;
      out[entry + 3] = 0;
      u16(view, entry + 4, 1);
      u16(view, entry + 6, 32);
      u32(view, entry + 8, img.png.length);
      u32(view, entry + 12, offset);
      out.set(img.png, offset);
      offset += img.png.length;
    });
    return out;
  }

  function parseIco(bytes) {
    const data = asBytes(bytes);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const reserved = view.getUint16(0, true);
    const type = view.getUint16(2, true);
    const count = view.getUint16(4, true);
    const images = [];
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16;
      const width = data[entry] || 256;
      const height = data[entry + 1] || 256;
      const size = view.getUint32(entry + 8, true);
      const offset = view.getUint32(entry + 12, true);
      images.push({
        width,
        height,
        planes: view.getUint16(entry + 4, true),
        bitCount: view.getUint16(entry + 6, true),
        size,
        offset,
        png: data.subarray(offset, offset + size),
      });
    }
    return { reserved, type, count, images };
  }

  function rasterizeSvg(svg, size) {
    const px = Math.max(1, Math.round(Number(size) || 24));
    return new Promise((resolve, reject) => {
      if (typeof document === 'undefined') {
        reject(new Error('PNG export needs a browser canvas'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, px, px);
        ctx.drawImage(img, 0, 0, px, px);
        canvas.toBlob((blob) => {
          if (!blob) { reject(new Error('Could not make the PNG')); return; }
          resolve(blob);
        }, 'image/png');
      };
      img.onerror = () => reject(new Error('Could not read the SVG'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sizedSvg(svg, px));
    });
  }

  async function blobBytes(blob) {
    if (blob.arrayBuffer) return new Uint8Array(await blob.arrayBuffer());
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result));
      reader.onerror = () => reject(new Error('Could not read PNG bytes'));
      reader.readAsArrayBuffer(blob);
    });
  }

  async function rasterizePngSet(svg, baseSize) {
    const base = BASE_SIZES.includes(Number(baseSize)) ? Number(baseSize) : 24;
    const scales = [1, 2, 3];
    const out = [];
    for (const scale of scales) {
      const px = base * scale;
      const blob = await rasterizeSvg(svg, px);
      out.push({ scale, size: px, blob, nameSuffix: scale === 1 ? '' : '@' + scale + 'x' });
    }
    return out;
  }

  async function buildIco(svg, sizes) {
    const list = sizes && sizes.length ? sizes : ICO_SIZES;
    const images = [];
    for (const size of list) {
      const blob = await rasterizeSvg(svg, size);
      images.push({ width: size, height: size, png: await blobBytes(blob) });
    }
    return encodeIco(images);
  }

  return {
    ICO_SIZES,
    BASE_SIZES,
    slugName,
    componentName,
    camelAttr,
    camelCaseSvg,
    cleanExportSvg,
    convertJsxStyles,
    sanitizeForExport,
    prepareComponentSvg,
    toJsx,
    toTsx,
    toVue,
    toSvelte,
    toTailwindSnippet,
    componentFileName,
    encodeSvgDataUri,
    toCssDataUri,
    sizedSvg,
    builtinSvg,
    encodeIco,
    parseIco,
    rasterizeSvg,
    rasterizePngSet,
    buildIco,
    blobBytes,
  };
});
