// SVG sprite sheets and branded / Figma ZIP packs for Pro Export Studio.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SpritePack = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  function zipApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./zip-store'); } catch (_) { /* browser bundle */ }
    }
    return root && root.ZipStore;
  }

  function optimizeApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-optimize'); } catch (_) { /* browser bundle */ }
    }
    return root && root.SvgOptimize;
  }

  function exportApi() {
    if (typeof module === 'object' && module.exports) {
      try { return require('./export-formats'); } catch (_) { /* browser bundle */ }
    }
    return root && root.ExportFormats;
  }

  function escapeXml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function slug(name) {
    return String(name || 'icon')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/g, '') || 'icon';
  }

  function uniqueId(name, used) {
    const base = 'icon-' + slug(name);
    let id = base;
    let n = 2;
    while (used.has(id)) {
      id = base + '-' + n;
      n += 1;
    }
    used.add(id);
    return id;
  }

  function cleanSourceSvg(svg) {
    const opt = optimizeApi();
    let text = String(svg || '');
    if (opt && opt.stripEditorMarkup) text = opt.stripEditorMarkup(text);
    else {
      text = text.replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
    }
    return text.trim();
  }

  function collectXmlns(attrs) {
    const found = [];
    const re = /\s(xmlns(?::[A-Za-z_][\w.-]*)?)\s*=\s*("([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = re.exec(attrs))) {
      const value = m[3] != null ? m[3] : m[4];
      found.push({ name: m[1], value });
    }
    return found;
  }

  function prefixSymbolIds(inner, symbolId) {
    const ids = [];
    const idRe = /\sid\s*=\s*("([^"]+)"|'([^']+)')/gi;
    let m;
    while ((m = idRe.exec(inner))) ids.push(m[2] != null ? m[2] : m[3]);
    const unique = [...new Set(ids)].sort((a, b) => b.length - a.length);
    const taken = new Set();
    const mapped = new Map();
    for (const oldId of unique) {
      let nextId = symbolId + '-' + (oldId.replace(/[^\p{L}\p{N}_.:-]+/gu, '-') || 'id');
      let n = 2;
      while (taken.has(nextId)) {
        nextId = symbolId + '-' + (oldId.replace(/[^\p{L}\p{N}_.:-]+/gu, '-') || 'id') + '-' + n;
        n += 1;
      }
      taken.add(nextId);
      mapped.set(oldId, nextId);
    }
    let out = inner;
    for (const oldId of unique) {
      const nextId = mapped.get(oldId);
      const escaped = oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp('\\sid\\s*=\\s*(["\'])' + escaped + '\\1', 'g'), ' id="' + nextId + '"');
      out = out.replace(new RegExp('url\\(\\s*#' + escaped + '\\s*\\)', 'g'), 'url(#' + nextId + ')');
      out = out.replace(new RegExp('\\shref\\s*=\\s*(["\'])#' + escaped + '\\1', 'g'), ' href="#' + nextId + '"');
      out = out.replace(new RegExp('\\sxlink:href\\s*=\\s*(["\'])#' + escaped + '\\1', 'g'), ' xlink:href="#' + nextId + '"');
    }
    return out;
  }

  function parseSvg(svg) {
    const text = cleanSourceSvg(svg);
    const open = text.match(/<svg\b([^>]*)>/i);
    if (!open) return null;
    const attrs = open[1] || '';
    const viewBoxMatch = attrs.match(/\sviewBox\s*=\s*("([^"]*)"|'([^']*)')/i);
    let viewBox = viewBoxMatch ? (viewBoxMatch[2] != null ? viewBoxMatch[2] : viewBoxMatch[3]) : '';
    if (!viewBox) {
      const wMatch = attrs.match(/\swidth\s*=\s*("([^"]*)"|'([^']*)')/i);
      const hMatch = attrs.match(/\sheight\s*=\s*("([^"]*)"|'([^']*)')/i);
      const w = parseFloat(wMatch ? (wMatch[2] != null ? wMatch[2] : wMatch[3]) : '');
      const h = parseFloat(hMatch ? (hMatch[2] != null ? hMatch[2] : hMatch[3]) : '');
      viewBox = (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) ? ('0 0 ' + w + ' ' + h) : '0 0 24 24';
    }
    let inner = text.replace(/^[\s\S]*?<svg\b[^>]*>/i, '').replace(/<\/svg>\s*$/i, '');
    inner = inner.replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '');
    const fillMatch = attrs.match(/\sfill\s*=\s*("([^"]*)"|'([^']*)')/i);
    const strokeMatch = attrs.match(/\sstroke\s*=\s*("([^"]*)"|'([^']*)')/i);
    return {
      viewBox: viewBox.trim() || '0 0 24 24',
      inner: inner.trim(),
      fill: fillMatch ? (fillMatch[2] != null ? fillMatch[2] : fillMatch[3]) : null,
      stroke: strokeMatch ? (strokeMatch[2] != null ? strokeMatch[2] : strokeMatch[3]) : null,
      xmlns: collectXmlns(attrs),
    };
  }

  function fingerprint(svg) {
    return String(svg || '').replace(/\s+/g, ' ').trim();
  }

  function buildSprite(items) {
    const used = new Set();
    const seen = new Map();
    const symbols = [];
    const mapping = [];
    const xmlns = new Map([['xmlns', 'http://www.w3.org/2000/svg']]);
    for (const item of items || []) {
      if (!item || !item.svg) continue;
      const parsed = parseSvg(item.svg);
      if (!parsed) continue;
      const key = fingerprint(item.svg);
      if (seen.has(key)) {
        mapping.push({ name: item.name, id: seen.get(key), duplicate: true });
        continue;
      }
      const id = uniqueId(item.name || item.id || 'icon', used);
      seen.set(key, id);
      for (const ns of parsed.xmlns || []) {
        if (ns.name && ns.value && !xmlns.has(ns.name)) xmlns.set(ns.name, ns.value);
      }
      const paint = [];
      if (parsed.fill) paint.push('fill="' + escapeXml(parsed.fill) + '"');
      if (parsed.stroke) paint.push('stroke="' + escapeXml(parsed.stroke) + '"');
      const inner = prefixSymbolIds(parsed.inner, id);
      symbols.push(
        '<symbol id="' + escapeXml(id) + '" viewBox="' + escapeXml(parsed.viewBox) + '"'
        + (paint.length ? ' ' + paint.join(' ') : '')
        + '>' + inner + '</symbol>',
      );
      mapping.push({ name: item.name, id, duplicate: false });
    }
    const nsAttrs = [...xmlns.entries()].map(([name, value]) => name + '="' + escapeXml(value) + '"').join(' ');
    const svg = '<svg ' + nsAttrs + ' style="display:none">' + symbols.join('') + '</svg>';
    const first = mapping.find((m) => !m.duplicate) || mapping[0];
    const snippet = first
      ? '<svg width="24" height="24" aria-hidden="true"><use href="#' + first.id + '"></use></svg>'
      : '';
    return { svg, symbols: mapping, snippet, count: symbols.length };
  }

  function applyPackStyle(svg, options) {
    const opts = options || {};
    const color = opts.color || '';
    const padding = Math.max(0, Number(opts.padding) || 0);
    let out = String(svg || '');
    if (color && /^#[0-9a-fA-F]{3,8}$/.test(color)) {
      out = out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
        let next = attrs;
        if (/\sfill="(?!none)[^"]*"/i.test(next)) next = next.replace(/\sfill="(?!none)[^"]*"/i, ' fill="' + color + '"');
        else if (!/\sfill=/.test(next)) next += ' fill="' + color + '"';
        if (/\sstroke="(?!none)[^"]*"/i.test(next)) next = next.replace(/\sstroke="(?!none)[^"]*"/i, ' stroke="' + color + '"');
        return '<svg' + next + '>';
      });
    }
    if (padding > 0) {
      out = out.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
        const vb = attrs.match(/\sviewBox\s*=\s*"([^"]+)"/i);
        let box = vb ? vb[1].trim().split(/[\s,]+/).map(Number) : [0, 0, 24, 24];
        if (box.length !== 4 || box.some((n) => !Number.isFinite(n))) box = [0, 0, 24, 24];
        const nextBox = [
          box[0] - padding,
          box[1] - padding,
          box[2] + padding * 2,
          box[3] + padding * 2,
        ].join(' ');
        let next = attrs;
        if (vb) next = next.replace(/\sviewBox\s*=\s*"[^"]*"/i, ' viewBox="' + nextBox + '"');
        else next += ' viewBox="' + nextBox + '"';
        return '<svg' + next + '>';
      });
    }
    return out;
  }

  function maybeOptimize(svg, enabled) {
    if (!enabled) return svg;
    const opt = optimizeApi();
    if (!opt) return svg;
    return opt.optimizeSvg(svg).svg;
  }

  function readmeText(kind, count) {
    if (kind === 'figma') {
      return 'GetEmojicon Figma pack\n\n'
        + count + ' icons as SVG.\n'
        + 'Drag the 24/ or 48/ folder into Figma to place the vectors.\n'
        + 'Each file is named after the icon.\n';
    }
    return 'GetEmojicon branded pack\n\n'
      + count + ' icons.\n'
      + 'svg/ holds the vector files.\n'
      + 'png/ holds @1x, @2x, and @3x rasters when they were included.\n'
      + 'manifest.json lists every file name.\n';
  }

  async function brandedPack(items, options) {
    const opts = options || {};
    const ZipStore = zipApi();
    const ExportFormats = exportApi();
    if (!ZipStore) throw new Error('ZIP helper is missing');
    const files = [];
    const manifest = { name: 'getemojicon-pack', items: [] };
    const used = new Set();
    for (const item of items || []) {
      if (!item || !item.svg) continue;
      let base = slug(item.name);
      let fileBase = base;
      let n = 2;
      while (used.has(fileBase)) { fileBase = base + '-' + n; n += 1; }
      used.add(fileBase);
      let svg = applyPackStyle(item.svg, opts);
      svg = maybeOptimize(svg, opts.optimize !== false);
      files.push({ name: 'svg/' + fileBase + '.svg', data: svg });
      const entry = { name: item.name, file: fileBase, svg: 'svg/' + fileBase + '.svg', png: [] };
      if (opts.png !== false && ExportFormats && typeof ExportFormats.rasterizePngSet === 'function' && typeof document !== 'undefined') {
        const rasters = await ExportFormats.rasterizePngSet(svg, opts.baseSize || 24);
        for (const raster of rasters) {
          const bytes = await ExportFormats.blobBytes(raster.blob);
          const pngName = 'png/' + fileBase + raster.nameSuffix + '.png';
          files.push({ name: pngName, data: bytes });
          entry.png.push(pngName);
        }
      }
      manifest.items.push(entry);
    }
    files.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) + '\n' });
    files.push({ name: 'README.txt', data: readmeText('branded', manifest.items.length) });
    return { zip: ZipStore.zipStore(files), files, manifest };
  }

  function figmaPack(items, options) {
    const opts = options || {};
    const ZipStore = zipApi();
    const ExportFormats = exportApi();
    if (!ZipStore) throw new Error('ZIP helper is missing');
    const files = [];
    const used = new Set();
    let count = 0;
    for (const item of items || []) {
      if (!item || !item.svg) continue;
      let base = slug(item.name);
      let fileBase = base;
      let n = 2;
      while (used.has(fileBase)) { fileBase = base + '-' + n; n += 1; }
      used.add(fileBase);
      let svg = applyPackStyle(item.svg, opts);
      svg = maybeOptimize(svg, opts.optimize !== false);
      const svg24 = ExportFormats ? ExportFormats.sizedSvg(svg, 24) : svg;
      const svg48 = ExportFormats ? ExportFormats.sizedSvg(svg, 48) : svg;
      files.push({ name: '24/' + fileBase + '.svg', data: svg24 });
      files.push({ name: '48/' + fileBase + '.svg', data: svg48 });
      count += 1;
    }
    files.push({ name: 'README.txt', data: readmeText('figma', count) });
    return { zip: ZipStore.zipStore(files), files, count };
  }

  return {
    escapeXml,
    slug,
    uniqueId,
    parseSvg,
    buildSprite,
    buildSpriteSheet: buildSprite,
    prefixSymbolIds,
    applyPackStyle,
    brandedPack,
    figmaPack,
  };
});
