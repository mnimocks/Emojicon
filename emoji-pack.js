// Client-side Slack / Discord / Notion emoji pack builder for Pro Export
// Studio. Raster work stays in the browser; naming, size-budget checks,
// README/shortcode text, and ZIP assembly also run in Node tests.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EmojiPack = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const DEFAULT_PADDING = 10;
  const SLACK_MAX_BYTES = 128 * 1024;
  const DISCORD_MAX_BYTES = 256 * 1024;
  const DISCORD_NAME_MAX = 32;
  const SLACK_NAME_MAX = 100;
  const WEBP_QUALITIES = [0.92, 0.8, 0.68, 0.55, 0.42, 0.3];
  const PNG_POSTERIZE_BITS = [6, 5, 4, 3];

  const PLATFORMS = {
    slack: {
      id: 'slack',
      label: 'Slack',
      size: 128,
      maxBytes: SLACK_MAX_BYTES,
      formats: ['png', 'webp'],
      folder: 'slack',
      zipSuffix: 'slack-emojis',
    },
    discord: {
      id: 'discord',
      label: 'Discord',
      size: 128,
      maxBytes: DISCORD_MAX_BYTES,
      formats: ['png', 'webp'],
      folder: 'discord',
      zipSuffix: 'discord-emojis',
    },
    notion: {
      id: 'notion',
      label: 'Notion',
      size: 280,
      maxBytes: null,
      formats: ['png', 'svg'],
      folder: 'notion',
      zipSuffix: 'notion-icons',
    },
  };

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

  function clampPadding(value) {
    if (value == null || value === '') return DEFAULT_PADDING;
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_PADDING;
    return Math.max(0, Math.min(40, n));
  }

  function contentBox(size, padding) {
    const px = Math.max(1, Math.round(Number(size) || 1));
    const padPct = clampPadding(padding);
    let inset = (px * padPct) / 100;
    const maxInset = Math.max(0, (px - 1) / 2);
    inset = Math.min(inset, maxInset);
    const inner = Math.max(1, px - inset * 2);
    return { size: px, inset, inner, padding: padPct };
  }

  function nameSeparator(platform) {
    return platform === 'discord' ? '_' : '-';
  }

  function slugToken(value, fallback, separator) {
    if (separator === '_') {
      const text = String(value || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60)
        .replace(/_+$/g, '');
      return text || fallback || '';
    }
    const text = String(value || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/[-_]{2,}/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '')
      .slice(0, 60)
      .replace(/[-_]+$/g, '');
    return text || fallback || '';
  }

  function slugPrefix(prefix, platform) {
    return slugToken(prefix, '', nameSeparator(platform));
  }

  function slugEmojiName(name, platform) {
    return slugToken(name, 'emoji', nameSeparator(platform)) || 'emoji';
  }

  function platformNameMax(platform) {
    if (platform === 'discord') return DISCORD_NAME_MAX;
    if (platform === 'slack') return SLACK_NAME_MAX;
    return 80;
  }

  function trimName(name, max) {
    let text = String(name || '');
    if (text.length <= max) return text;
    text = text.slice(0, max).replace(/[-_]+$/g, '');
    return text || 'emoji';
  }

  function emojiFileBase(name, prefix, platform) {
    const sep = nameSeparator(platform);
    const base = slugEmojiName(name, platform);
    const pre = slugPrefix(prefix, platform);
    let combined = pre ? pre + sep + base : base;
    combined = combined.replace(/^[-_]+|[-_]+$/g, '') || 'emoji';
    const max = platformNameMax(platform);
    combined = trimName(combined, max);
    if (platform === 'discord' && combined.length < 2) combined = (combined + '_emoji').slice(0, DISCORD_NAME_MAX);
    return combined;
  }

  function uniqueFileBase(name, prefix, platform, used) {
    const taken = used || new Set();
    let base = emojiFileBase(name, prefix, platform);
    let fileBase = base;
    let n = 2;
    const max = platformNameMax(platform);
    const sep = nameSeparator(platform);
    while (taken.has(fileBase)) {
      const suffix = sep + n;
      fileBase = trimName(base, Math.max(1, max - suffix.length)) + suffix;
      n += 1;
    }
    taken.add(fileBase);
    return fileBase;
  }

  function shortcode(fileBase) {
    return ':' + String(fileBase || 'emoji') + ':';
  }

  function packSlug(options) {
    const opts = options || {};
    return slugPrefix(opts.prefix) || slugEmojiName(opts.packName || opts.name || 'pack') || 'pack';
  }

  function zipFileName(platform, options) {
    const slug = packSlug(options);
    if (!platform || platform === 'all') {
      return 'getemojicon-' + slug + '-emoji-pack.zip';
    }
    const spec = PLATFORMS[platform];
    const suffix = spec ? spec.zipSuffix : (platform + '-emojis');
    return 'getemojicon-' + slug + '-' + suffix + '.zip';
  }

  function resolvePlatforms(value) {
    if (!value || value === 'all') return ['slack', 'discord', 'notion'];
    if (Array.isArray(value)) {
      const list = value.map((id) => String(id || '').toLowerCase()).filter((id) => PLATFORMS[id]);
      return list.length ? list : ['slack', 'discord', 'notion'];
    }
    const id = String(value).toLowerCase();
    return PLATFORMS[id] ? [id] : ['slack', 'discord', 'notion'];
  }

  function byteLength(bytes) {
    if (!bytes) return 0;
    if (typeof bytes.length === 'number') return bytes.length;
    if (bytes.byteLength) return bytes.byteLength;
    return 0;
  }

  function checkSizeBudget(bytes, platform) {
    const spec = typeof platform === 'string' ? PLATFORMS[platform] : platform;
    const size = byteLength(bytes);
    const maxBytes = spec && spec.maxBytes != null ? spec.maxBytes : null;
    if (maxBytes == null) {
      return { ok: true, bytes: size, maxBytes: null, over: false, platform: spec && spec.id };
    }
    const over = size > maxBytes;
    return {
      ok: !over,
      bytes: size,
      maxBytes,
      over,
      remaining: maxBytes - size,
      platform: spec.id,
    };
  }

  function pngDimensions(bytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (data.length < 24) return null;
    if (data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4e || data[3] !== 0x47) return null;
    const width = ((data[16] << 24) | (data[17] << 16) | (data[18] << 8) | data[19]) >>> 0;
    const height = ((data[20] << 24) | (data[21] << 16) | (data[22] << 8) | data[23]) >>> 0;
    return { width, height };
  }

  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer && Buffer.isBuffer(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return new Uint8Array(value || []);
  }

  function applyViewBoxPadding(svg, padding) {
    const pad = clampPadding(padding);
    let out = ensureViewBox(svg);
    if (pad <= 0) return out;
    return out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      const vb = attrs.match(/\sviewBox\s*=\s*"([^"]+)"/i);
      let box = vb ? vb[1].trim().split(/[\s,]+/).map(Number) : [0, 0, 24, 24];
      if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) box = [0, 0, 24, 24];
      const growX = box[2] * (pad / 100);
      const growY = box[3] * (pad / 100);
      const nextBox = [
        box[0] - growX,
        box[1] - growY,
        box[2] + growX * 2,
        box[3] + growY * 2,
      ].join(' ');
      let next = attrs;
      if (vb) next = next.replace(/\sviewBox\s*=\s*"[^"]*"/i, ' viewBox="' + nextBox + '"');
      else next += ' viewBox="' + nextBox + '"';
      return '<svg' + next + '>';
    });
  }

  function sizedNotionSvg(svg, padding) {
    const ExportFormats = exportApi();
    const padded = applyViewBoxPadding(svg, padding);
    if (ExportFormats && ExportFormats.sizedSvg) return ExportFormats.sizedSvg(padded, PLATFORMS.notion.size);
    return padded.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      const next = attrs.replace(/\s(?:width|height)="[^"]*"/g, '');
      return '<svg' + next + ' width="280" height="280">';
    });
  }

  function defaultRasterize(svg, size, frame) {
    const ExportFormats = exportApi();
    if (!ExportFormats) return Promise.reject(new Error('PNG export helpers failed to load'));
    if (typeof document === 'undefined') {
      return Promise.reject(new Error('PNG export needs a browser canvas'));
    }
    const format = (frame && frame.format) || 'png';
    const quality = frame && frame.quality != null ? frame.quality : 0.92;
    const box = contentBox(size, frame && frame.padding);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = box.size;
          canvas.height = box.size;
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, box.size, box.size);
          ctx.drawImage(img, box.inset, box.inset, box.inner, box.inner);
          if (frame && frame.posterizeBits) posterizeCanvas(ctx, box.size, frame.posterizeBits);
          const mime = format === 'webp' ? 'image/webp' : 'image/png';
          const done = (blob) => {
            if (!blob) { reject(new Error('Could not make the ' + format.toUpperCase())); return; }
            const reader = blob.arrayBuffer
              ? blob.arrayBuffer().then((buf) => new Uint8Array(buf))
              : ExportFormats.blobBytes(blob);
            Promise.resolve(reader).then(resolve, reject);
          };
          if (format === 'webp') canvas.toBlob(done, mime, quality);
          else canvas.toBlob(done, mime);
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => reject(new Error('Could not read the SVG'));
      const sized = ExportFormats.sizedSvg(ensureViewBox(svg), Math.max(1, Math.round(box.inner)));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized);
    });
  }

  function posterizeCanvas(ctx, size, bits) {
    const levels = Math.max(2, Math.min(8, bits | 0));
    const shift = 8 - levels;
    const image = ctx.getImageData(0, 0, size, size);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (data[i] >> shift) << shift;
      data[i + 1] = (data[i + 1] >> shift) << shift;
      data[i + 2] = (data[i + 2] >> shift) << shift;
    }
    ctx.putImageData(image, 0, 0);
  }

  async function rasterBytes(svg, size, frame, rasterize) {
    const painter = typeof rasterize === 'function' ? rasterize : defaultRasterize;
    const bytes = await painter(svg, size, frame);
    if (!bytes) throw new Error('Could not make the image');
    return asBytes(bytes);
  }

  async function encodeWithinBudget(svg, platform, format, options) {
    const opts = options || {};
    const spec = PLATFORMS[platform];
    if (!spec) throw new Error('Unknown emoji platform');
    const padding = clampPadding(opts.padding);
    const rasterize = opts.rasterize;
    const compress = opts.compress;
    const frame = {
      padding,
      format,
      quality: format === 'webp' ? WEBP_QUALITIES[0] : undefined,
      background: null,
    };
    let bytes = await rasterBytes(svg, spec.size, frame, rasterize);
    let budget = checkSizeBudget(bytes, spec);
    let compressed = false;
    const attempts = [{ format, bytes: budget.bytes, quality: frame.quality, posterizeBits: 0 }];

    if (!budget.ok && spec.maxBytes != null) {
      if (format === 'webp') {
        for (let i = 1; i < WEBP_QUALITIES.length; i++) {
          const quality = WEBP_QUALITIES[i];
          if (typeof compress === 'function') {
            bytes = asBytes(await compress(bytes, { format, quality, platform, maxBytes: spec.maxBytes }));
          } else {
            bytes = await rasterBytes(svg, spec.size, Object.assign({}, frame, { quality }), rasterize);
          }
          compressed = true;
          budget = checkSizeBudget(bytes, spec);
          attempts.push({ format, bytes: budget.bytes, quality, posterizeBits: 0 });
          if (budget.ok) break;
        }
      } else if (format === 'png') {
        for (const bits of PNG_POSTERIZE_BITS) {
          if (typeof compress === 'function') {
            bytes = asBytes(await compress(bytes, { format, posterizeBits: bits, platform, maxBytes: spec.maxBytes }));
          } else {
            bytes = await rasterBytes(svg, spec.size, Object.assign({}, frame, { posterizeBits: bits }), rasterize);
          }
          compressed = true;
          budget = checkSizeBudget(bytes, spec);
          attempts.push({ format, bytes: budget.bytes, posterizeBits: bits });
          if (budget.ok) break;
        }
      }
    }

    return {
      bytes,
      budget,
      compressed,
      attempts,
      warning: budget.ok ? '' : (spec.label + ' file is ' + budget.bytes + ' bytes, over the ' + spec.maxBytes + ' byte limit'),
    };
  }

  function shortcodeLine(platform, file, name) {
    const label = name || file;
    if (platform === 'notion') return String(file || 'emoji') + '  ' + label;
    return shortcode(file) + '  ' + label;
  }

  function buildShortcodeSheet(entries, platforms) {
    const list = entries || [];
    const ids = resolvePlatforms(platforms);
    const lines = ['GetEmojicon shortcodes', ''];
    const multi = ids.length > 1 || (list[0] && Array.isArray(list[0].files));
    if (!multi && !(list[0] && list[0].files)) {
      const platform = ids[0];
      for (const entry of list) {
        lines.push(shortcodeLine(platform, entry.file, entry.name));
      }
      lines.push('');
      return lines.join('\n');
    }
    if (ids.length === 1) {
      const platform = ids[0];
      for (const entry of list) {
        const rec = (entry.files || []).find((file) => file.platform === platform) || entry;
        lines.push(shortcodeLine(platform, rec.file, entry.name || rec.name));
      }
      lines.push('');
      return lines.join('\n');
    }
    for (const platform of ids) {
      const spec = PLATFORMS[platform];
      lines.push(spec ? spec.label : platform);
      for (const entry of list) {
        const rec = (entry.files || []).find((file) => file.platform === platform);
        if (!rec) continue;
        lines.push(shortcodeLine(platform, rec.file, entry.name || rec.name));
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  function buildReadme(options) {
    const opts = options || {};
    const platforms = resolvePlatforms(opts.platform || opts.platforms);
    const prefix = slugPrefix(opts.prefix);
    const discordPrefix = slugPrefix(opts.prefix, 'discord');
    const count = Number(opts.count) || 0;
    const lines = [
      'GetEmojicon emoji pack',
      '',
      count + ' icon' + (count === 1 ? '' : 's') + ' exported for ' + platforms.map((id) => PLATFORMS[id].label).join(', ') + '.',
    ];
    if (platforms.length === 1 && platforms[0] === 'discord') {
      lines.push(discordPrefix ? 'Name prefix: ' + discordPrefix : 'Name prefix: none');
    } else {
      lines.push(prefix ? 'Name prefix: ' + prefix : 'Name prefix: none');
      if (platforms.includes('discord') && discordPrefix && discordPrefix !== prefix) {
        lines.push('Discord prefix: ' + discordPrefix);
      }
    }
    lines.push('Padding: ' + clampPadding(opts.padding) + '% on a transparent background.');
    lines.push('');
    if (platforms.includes('slack')) {
      lines.push('Slack');
      lines.push('  128×128 transparent PNG' + (opts.webp ? ' and WebP' : '') + '.');
      lines.push('  Each file is checked against Slack\'s 128 KB upload limit.');
      lines.push('  Upload from the emoji picker: Add Emoji → Upload Image.');
      lines.push('  Use the shortcode :prefix-name: from shortcodes.txt.');
      lines.push('');
    }
    if (platforms.includes('discord')) {
      lines.push('Discord');
      lines.push('  128×128 transparent PNG' + (opts.webp ? ' and WebP' : '') + '.');
      lines.push('  Each file is checked against Discord\'s 256 KB upload limit.');
      lines.push('  Server Settings → Emoji → Upload Emoji. Names are 2–32 characters and use underscores.');
      lines.push('  Use the shortcode :prefix_name: from shortcodes.txt.');
      lines.push('');
    }
    if (platforms.includes('notion')) {
      lines.push('Notion');
      lines.push('  280×280 transparent PNG' + (opts.svg ? ' plus SVG' : '') + ' for page and workspace icons.');
      lines.push('  Hover a page, choose Add icon, then Upload.');
      lines.push('');
    }
    if (opts.warnings && opts.warnings.length) {
      lines.push('Size warnings');
      for (const warning of opts.warnings) lines.push('  ' + warning);
      lines.push('');
    } else {
      lines.push('Every Slack and Discord file in this ZIP is within the platform size limit.');
      lines.push('');
    }
    lines.push('Files');
    lines.push('  README.txt         this note');
    lines.push('  shortcodes.txt     :name: cheat-sheet');
    lines.push('  manifest.json      names, sizes, byte counts, and any remaining warnings');
    lines.push('');
    return lines.join('\n');
  }

  function warningLine(item) {
    return item.platform + '/' + item.file + ' is ' + item.bytes + ' bytes (limit ' + item.maxBytes + ')';
  }

  async function buildEmojiPack(items, options) {
    const opts = options || {};
    const ZipStore = zipApi();
    if (!ZipStore) throw new Error('ZIP helper is missing');
    const list = (Array.isArray(items) ? items : [items]).filter((item) => item && item.svg);
    if (!list.length) throw new Error('Nothing to export yet');

    const platforms = resolvePlatforms(opts.platform || opts.platforms);
    const includeWebp = !!opts.webp;
    const includeSvg = opts.svg !== false;
    const padding = clampPadding(opts.padding);
    const prefix = slugPrefix(opts.prefix);
    const discordPrefix = slugPrefix(opts.prefix, 'discord');
    const multiFolder = platforms.length > 1;
    const files = [];
    const warnings = [];
    const manifest = {
      name: packSlug(opts),
      prefix: prefix || null,
      discordPrefix: discordPrefix || null,
      padding,
      platforms,
      webp: includeWebp,
      svg: includeSvg && platforms.includes('notion'),
      items: [],
      warnings: [],
    };

    const usedByPlatform = {};
    for (const id of platforms) usedByPlatform[id] = new Set();

    for (const item of list) {
      const clean = sanitizeSvg(item.svg);
      const entry = { name: item.name || 'emoji', files: [] };
      for (const platform of platforms) {
        const spec = PLATFORMS[platform];
        const fileBase = uniqueFileBase(item.name, prefix, platform, usedByPlatform[platform]);
        const folder = multiFolder ? spec.folder + '/' : '';
        const record = {
          platform,
          file: fileBase,
          shortcode: shortcode(fileBase),
          size: spec.size,
          outputs: [],
        };

        const png = await encodeWithinBudget(clean, platform, 'png', opts);
        const pngName = folder + fileBase + '.png';
        files.push({ name: pngName, data: png.bytes });
        record.outputs.push({
          path: pngName,
          format: 'png',
          bytes: png.budget.bytes,
          maxBytes: png.budget.maxBytes,
          ok: png.budget.ok,
          compressed: png.compressed,
          width: spec.size,
          height: spec.size,
        });
        if (!png.budget.ok) {
          const warning = warningLine({ platform, file: pngName, bytes: png.budget.bytes, maxBytes: png.budget.maxBytes });
          warnings.push(warning);
        }

        if (includeWebp && spec.formats.includes('webp')) {
          try {
            const webp = await encodeWithinBudget(clean, platform, 'webp', opts);
            const webpName = folder + fileBase + '.webp';
            files.push({ name: webpName, data: webp.bytes });
            record.outputs.push({
              path: webpName,
              format: 'webp',
              bytes: webp.budget.bytes,
              maxBytes: webp.budget.maxBytes,
              ok: webp.budget.ok,
              compressed: webp.compressed,
              width: spec.size,
              height: spec.size,
            });
            if (!webp.budget.ok) {
              warnings.push(warningLine({ platform, file: webpName, bytes: webp.budget.bytes, maxBytes: webp.budget.maxBytes }));
            }
          } catch (err) {
            warnings.push(platform + '/' + fileBase + '.webp skipped: ' + (err.message || 'WebP export failed'));
          }
        }

        if (platform === 'notion' && includeSvg) {
          const svgName = folder + fileBase + '.svg';
          const svgOut = sizedNotionSvg(clean, padding);
          files.push({ name: svgName, data: svgOut });
          record.outputs.push({
            path: svgName,
            format: 'svg',
            bytes: byteLength(typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(svgOut) : Buffer.from(svgOut)),
            maxBytes: null,
            ok: true,
            width: spec.size,
            height: spec.size,
          });
        }

        entry.files.push(record);
      }
      manifest.items.push(entry);
    }

    manifest.warnings = warnings.slice();
    files.push({ name: 'shortcodes.txt', data: buildShortcodeSheet(manifest.items, platforms) });
    files.push({
      name: 'README.txt',
      data: buildReadme({
        platform: platforms.length === 1 ? platforms[0] : 'all',
        prefix,
        padding,
        webp: includeWebp,
        svg: includeSvg,
        count: manifest.items.length,
        warnings,
      }),
    });
    files.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' });

    const platformKey = platforms.length === 1 ? platforms[0] : 'all';
    return {
      zip: ZipStore.zipStore(files),
      files,
      manifest,
      warnings,
      filename: zipFileName(platformKey, opts),
    };
  }

  async function buildSingleEmojiPack(svg, options) {
    const opts = options || {};
    return buildEmojiPack([{ name: opts.name || 'emoji', svg }], opts);
  }

  return {
    DEFAULT_PADDING,
    SLACK_MAX_BYTES,
    DISCORD_MAX_BYTES,
    DISCORD_NAME_MAX,
    SLACK_NAME_MAX,
    PLATFORMS,
    WEBP_QUALITIES,
    PNG_POSTERIZE_BITS,
    ensureViewBox,
    sanitizeSvg,
    clampPadding,
    contentBox,
    nameSeparator,
    slugPrefix,
    slugEmojiName,
    emojiFileBase,
    uniqueFileBase,
    shortcode,
    packSlug,
    zipFileName,
    resolvePlatforms,
    checkSizeBudget,
    pngDimensions,
    applyViewBoxPadding,
    sizedNotionSvg,
    encodeWithinBudget,
    buildShortcodeSheet,
    buildReadme,
    buildEmojiPack,
    buildSingleEmojiPack,
  };
});
