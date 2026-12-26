// Client-side App Icon & Favicon Bundle for Pro Export Studio. Builds a ZIP
// of favicon.ico, PNG sizes, a maskable Android icon, site.webmanifest,
// a <head> snippet, and a README. Canvas raster work stays in the browser;
// the ZIP, manifest, and snippet helpers also run in Node tests.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FaviconBundle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const MASKABLE_SAFE_ZONE = 0.8;
  // Inscribed square of the W3C 80% diameter safe circle, so corners stay
  // inside circular Android masks instead of clipping an 80% square.
  const MASKABLE_SAFE_SQUARE = MASKABLE_SAFE_ZONE / Math.SQRT2;
  const OPAQUE_FALLBACK = '#ffffff';
  const ICO_SIZES = [16, 32, 48];
  const PNG_FILES = [
    { name: 'favicon-16x16.png', size: 16, kind: 'any' },
    { name: 'favicon-32x32.png', size: 32, kind: 'any' },
    { name: 'apple-touch-icon.png', size: 180, kind: 'apple' },
    { name: 'android-chrome-192x192.png', size: 192, kind: 'any' },
    { name: 'android-chrome-512x512.png', size: 512, kind: 'any' },
    { name: 'android-chrome-maskable-512x512.png', size: 512, kind: 'maskable' },
  ];
  const BUNDLE_ENTRIES = [
    'favicon.ico',
    'favicon-16x16.png',
    'favicon-32x32.png',
    'apple-touch-icon.png',
    'android-chrome-192x192.png',
    'android-chrome-512x512.png',
    'android-chrome-maskable-512x512.png',
    'site.webmanifest',
    'head-snippet.html',
    'README.txt',
  ];

  function zipApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./zip-store'); } catch (_) { /* browser bundle */ }
    }
    return root && root.ZipStore;
  }

  function exportApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./export-formats'); } catch (_) { /* browser bundle */ }
    }
    return root && root.ExportFormats;
  }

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

  // Match svg-optimize.js normalizeViewBox: keep a valid viewBox, otherwise
  // derive one from width/height, or fall back to 0 0 24 24.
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

  function parseHex(value) {
    const raw = String(value || '').trim();
    const six = raw.match(/^#?([0-9a-fA-F]{6})$/);
    if (six) return '#' + six[1].toLowerCase();
    const three = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (three) return '#' + three[1].split('').map((ch) => ch + ch).join('').toLowerCase();
    return null;
  }

  function slugName(name) {
    const ExportFormats = exportApi();
    if (ExportFormats && ExportFormats.slugName) return ExportFormats.slugName(name);
    return String(name || 'icon')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '') || 'icon';
  }

  function sanitizeSvg(svg) {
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

  function brandBackgroundHex(brandKit) {
    const bg = brandKit && brandKit.background;
    if (bg === 'white') return '#ffffff';
    if (bg === 'black') return '#000000';
    return null;
  }

  function resolveBackground(options) {
    const opts = options || {};
    const mode = String(opts.backgroundMode || opts.background || '').trim().toLowerCase();
    if (mode === 'transparent' || mode === 'none') return null;
    if (mode === 'white') return '#ffffff';
    if (mode === 'black') return '#000000';
    if (mode === 'brand' || mode === 'brand-color') {
      return parseHex(opts.brandColor || (opts.brandKit && opts.brandKit.color)) || OPAQUE_FALLBACK;
    }
    if (mode === 'brand-kit' || mode === 'kit') {
      return brandBackgroundHex(opts.brandKit);
    }
    const custom = parseHex(opts.backgroundColor || opts.background);
    if (custom) return custom;
    if (opts.brandKit) return brandBackgroundHex(opts.brandKit);
    return null;
  }

  function resolveOpaqueBackground(color, fallback) {
    return parseHex(color) || parseHex(fallback) || OPAQUE_FALLBACK;
  }

  function clampPadding(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(40, n));
  }

  function frameFor(kind, options) {
    const opts = options || {};
    const padding = clampPadding(opts.padding);
    const background = resolveBackground(opts);
    if (kind === 'apple') {
      return {
        size: 180,
        padding,
        maskable: false,
        background: resolveOpaqueBackground(opts.appleBackground || background, background),
      };
    }
    if (kind === 'maskable') {
      return {
        size: 512,
        padding,
        maskable: true,
        background: resolveOpaqueBackground(opts.maskableBackground, background),
      };
    }
    return {
      size: 0,
      padding,
      maskable: false,
      background,
    };
  }

  function contentBox(size, frame) {
    const px = Math.max(1, Math.round(Number(size) || 1));
    const padPct = clampPadding(frame && frame.padding);
    let inset = (px * padPct) / 100;
    if (frame && frame.maskable) {
      const safeInset = (px * (1 - MASKABLE_SAFE_SQUARE)) / 2;
      inset = Math.max(inset, safeInset);
    }
    const maxInset = Math.max(0, (px - 1) / 2);
    inset = Math.min(inset, maxInset);
    const inner = Math.max(1, px - inset * 2);
    return { size: px, inset, inner };
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function appName(options) {
    const opts = options || {};
    const raw = String(opts.appName || opts.name || 'App').trim();
    return raw || 'App';
  }

  function shortName(name) {
    const text = String(name || 'App').trim() || 'App';
    return text.length <= 12 ? text : text.slice(0, 12).trim();
  }

  function themeColor(options, background) {
    const opts = options || {};
    return parseHex(opts.themeColor)
      || parseHex(opts.brandColor || (opts.brandKit && opts.brandKit.color))
      || parseHex(background)
      || '#18181b';
  }

  function buildManifest(options) {
    const opts = options || {};
    const name = appName(opts);
    const background = resolveOpaqueBackground(
      opts.manifestBackground || resolveBackground(opts),
      resolveBackground(opts),
    );
    const theme = themeColor(opts, background);
    return {
      name,
      short_name: shortName(opts.shortName || name),
      icons: [
        { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/android-chrome-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
      theme_color: theme,
      background_color: background,
      display: 'standalone',
    };
  }

  function buildHeadSnippet(options) {
    const opts = options || {};
    const manifest = opts.manifest || buildManifest(opts);
    const theme = manifest.theme_color || themeColor(opts);
    return ''
      + '<link rel="icon" href="/favicon.ico" sizes="48x48">\n'
      + '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n'
      + '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">\n'
      + '<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n'
      + '<link rel="manifest" href="/site.webmanifest">\n'
      + '<meta name="theme-color" content="' + escapeHtml(theme) + '">\n';
  }

  function buildReadme(options) {
    const opts = options || {};
    const name = appName(opts);
    return 'GetEmojicon app icon bundle\n\n'
      + name + '\n\n'
      + 'Copy these files to the site root (or update the paths in head-snippet.html):\n'
      + '  favicon.ico                 16, 32, and 48 px PNG-in-ICO\n'
      + '  favicon-16x16.png\n'
      + '  favicon-32x32.png\n'
      + '  apple-touch-icon.png        180×180, opaque background for iOS\n'
      + '  android-chrome-192x192.png\n'
      + '  android-chrome-512x512.png\n'
      + '  android-chrome-maskable-512x512.png\n'
      + '                              icon fitted inside the 80% diameter maskable safe circle\n'
      + '  site.webmanifest\n'
      + '  head-snippet.html           paste into <head>\n\n'
      + '1. Upload the PNG, ICO, and manifest files.\n'
      + '2. Paste the tags from head-snippet.html into the document <head>.\n'
      + '3. If the site is not served from /, prefix every href with the public path.\n';
  }

  function bundleZipName(name) {
    return 'getemojicon-' + slugName(name) + '-app-icons.zip';
  }

  function defaultRasterize(svg, size, frame) {
    const ExportFormats = exportApi();
    if (!ExportFormats) return Promise.reject(new Error('PNG export helpers failed to load'));
    if (typeof document === 'undefined') {
      return Promise.reject(new Error('PNG export needs a browser canvas'));
    }
    const box = contentBox(size, frame);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = box.size;
          canvas.height = box.size;
          const ctx = canvas.getContext('2d');
          if (frame && frame.background) {
            ctx.fillStyle = frame.background;
            ctx.fillRect(0, 0, box.size, box.size);
          } else {
            ctx.clearRect(0, 0, box.size, box.size);
          }
          ctx.drawImage(img, box.inset, box.inset, box.inner, box.inner);
          canvas.toBlob((blob) => {
            if (!blob) { reject(new Error('Could not make the PNG')); return; }
            const reader = blob.arrayBuffer
              ? blob.arrayBuffer().then((buf) => new Uint8Array(buf))
              : ExportFormats.blobBytes(blob);
            Promise.resolve(reader).then(resolve, reject);
          }, 'image/png');
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('Could not read the SVG'));
      const sized = ExportFormats.sizedSvg(ensureViewBox(svg), Math.max(1, Math.round(box.inner)));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized);
    });
  }

  async function rasterPng(svg, size, frame, rasterize) {
    const painter = typeof rasterize === 'function' ? rasterize : defaultRasterize;
    const bytes = await painter(svg, size, frame);
    if (!bytes) throw new Error('Could not make the PNG');
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }

  async function buildFaviconBundle(svg, options) {
    const opts = options || {};
    const ZipStore = zipApi();
    const ExportFormats = exportApi();
    if (!ZipStore) throw new Error('ZIP helper is missing');
    if (!ExportFormats) throw new Error('Export helpers are missing');

    const clean = sanitizeSvg(svg);
    const rasterize = opts.rasterize;
    const pngs = {};
    const files = [];

    const icoImages = [];
    for (const size of ICO_SIZES) {
      const frame = Object.assign(frameFor('any', opts), { size });
      const png = await rasterPng(clean, size, frame, rasterize);
      icoImages.push({ width: size, height: size, png });
      if (size === 16) pngs['favicon-16x16.png'] = png;
      if (size === 32) pngs['favicon-32x32.png'] = png;
    }
    files.push({ name: 'favicon.ico', data: ExportFormats.encodeIco(icoImages) });
    files.push({ name: 'favicon-16x16.png', data: pngs['favicon-16x16.png'] });
    files.push({ name: 'favicon-32x32.png', data: pngs['favicon-32x32.png'] });

    for (const spec of PNG_FILES) {
      if (spec.size === 16 || spec.size === 32) continue;
      const frame = Object.assign(frameFor(spec.kind, opts), { size: spec.size });
      const png = await rasterPng(clean, spec.size, frame, rasterize);
      files.push({ name: spec.name, data: png });
    }

    const manifest = buildManifest(opts);
    const snippet = buildHeadSnippet(Object.assign({}, opts, { manifest }));
    files.push({ name: 'site.webmanifest', data: JSON.stringify(manifest, null, 2) + '\n' });
    files.push({ name: 'head-snippet.html', data: snippet });
    files.push({ name: 'README.txt', data: buildReadme(opts) });

    return {
      zip: ZipStore.zipStore(files),
      files,
      manifest,
      snippet,
      filename: bundleZipName(opts.name || opts.appName),
      svg: clean,
    };
  }

  return {
    MASKABLE_SAFE_ZONE,
    MASKABLE_SAFE_SQUARE,
    OPAQUE_FALLBACK,
    ICO_SIZES,
    PNG_FILES,
    BUNDLE_ENTRIES,
    parseHex,
    slugName,
    sanitizeSvg,
    ensureViewBox,
    brandBackgroundHex,
    resolveBackground,
    resolveOpaqueBackground,
    clampPadding,
    frameFor,
    contentBox,
    buildManifest,
    buildHeadSnippet,
    buildReadme,
    bundleZipName,
    buildFaviconBundle,
  };
});
