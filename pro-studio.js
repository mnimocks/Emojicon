// Pro Export Studio UI: multi-format export, SVG optimizer, contrast preview,
// and pack builder. The page supplies gating, toasts, and the active item.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ProStudio = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const LIGHT_PRESETS = ['#ffffff', '#f4f4f5', '#e0e7ff', '#fef3c7'];
  const DARK_PRESETS = ['#09090b', '#18181b', '#1e1b4b', '#3f1d1d'];
  const PREVIEW_SIZES = [16, 24, 32, 64];

  function parseHex(value) {
    const raw = String(value || '').trim();
    const six = raw.match(/^#?([0-9a-fA-F]{6})$/);
    if (six) {
      const n = six[1];
      return { hex: '#' + n.toLowerCase(), r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16) };
    }
    const three = raw.match(/^#?([0-9a-fA-F]{3})$/);
    if (three) {
      const n = three[1].split('').map((ch) => ch + ch).join('');
      return { hex: '#' + n.toLowerCase(), r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16) };
    }
    return null;
  }

  function channel(c) {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }

  function relativeLuminance(hex) {
    const c = parseHex(hex);
    if (!c) return 0;
    return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  }

  function contrastRatio(a, b) {
    const l1 = relativeLuminance(a);
    const l2 = relativeLuminance(b);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
  }

  function wcagLabel(ratio) {
    if (ratio >= 7) return 'AAA';
    if (ratio >= 4.5) return 'AA';
    if (ratio >= 3) return 'AA large';
    return 'Fail';
  }

  function sanitizeApi() {
    if (root && root.SvgSanitize) return root.SvgSanitize;
    if (typeof module === 'object' && module.exports) {
      try { return require('./svg-sanitize'); } catch (_) { /* browser bundle */ }
    }
    return null;
  }

  function sanitizeResult(svg) {
    const api = sanitizeApi();
    if (!api) return { ok: false, svg: '', error: 'The SVG sanitizer failed to load. Refresh and try again.' };
    if (typeof api.sanitizeLibrarySvg === 'function') return api.sanitizeLibrarySvg(svg);
    if (typeof api.sanitizeSvg === 'function') return api.sanitizeSvg(svg, { maxBytes: api.LIBRARY_MAX_BYTES || 512 * 1024 });
    return { ok: false, svg: '', error: 'The SVG sanitizer failed to load. Refresh and try again.' };
  }

  function sanitizeSvgMarkup(svg) {
    const result = sanitizeResult(svg);
    return result.ok ? result.svg : '';
  }

  function paintFromSvg(svg) {
    const text = String(svg || '');
    const fills = [...text.matchAll(/\sfill="([^"]+)"/gi)].map((m) => m[1]).filter((v) => v && !/^(none|transparent|currentColor)$/i.test(v));
    const strokes = [...text.matchAll(/\sstroke="([^"]+)"/gi)].map((m) => m[1]).filter((v) => v && !/^(none|transparent|currentColor)$/i.test(v));
    const colors = [...new Set([...fills, ...strokes].map((v) => (parseHex(v) || {}).hex).filter(Boolean))];
    if (colors.length === 1) return colors[0];
    return null;
  }

  function contrastReport(svg, background) {
    const paint = paintFromSvg(svg);
    const bg = parseHex(background);
    if (!paint || !bg) {
      return { applicable: false, paint: paint, background: bg ? bg.hex : null, ratio: null, label: 'n/a' };
    }
    const ratio = contrastRatio(paint, bg.hex);
    return { applicable: true, paint, background: bg.hex, ratio, label: wcagLabel(ratio) };
  }

  function el(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function saveBytes(bytes, name, type) {
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: type || 'application/octet-stream' });
    if (root.FileDownload && typeof document !== 'undefined') {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
  }

  function copyText(text) {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      return navigator.clipboard.writeText(String(text || ''));
    }
    return Promise.resolve();
  }

  const state = {
    item: null,
    tab: 'export',
    light: '#ffffff',
    dark: '#18181b',
    baseSize: 24,
    currentColor: false,
    packColor: '#18181b',
    packPadding: 0,
    packOptimize: true,
    packPng: true,
    packSource: 'favorites',
    host: null,
  };

  function host() {
    return state.host || {};
  }

  function toast(message, type) {
    if (host().toast) host().toast(message, type);
  }

  function currentSvg() {
    const raw = state.item && state.item.svg ? state.item.svg : '';
    return raw ? sanitizeSvgMarkup(raw) : '';
  }

  function currentName() {
    return (state.item && state.item.name) || 'icon';
  }

  function optimized() {
    const SvgOptimize = root.SvgOptimize;
    if (!SvgOptimize) return { svg: currentSvg(), before: 0, after: 0, saved: 0, percent: 0 };
    return SvgOptimize.optimizeSvg(currentSvg(), { currentColor: state.currentColor });
  }

  function paintPreview() {
    const svg = currentSvg();
    const nameEl = el('studio-item-name');
    if (nameEl) nameEl.textContent = currentName();
    PREVIEW_SIZES.forEach((size) => {
      ['light', 'dark'].forEach((tone) => {
        ['studio-preview-' + tone + '-' + size, 'studio-contrast-' + tone + '-' + size].forEach((id) => {
          const well = el(id);
          if (!well) return;
          well.style.background = tone === 'light' ? state.light : state.dark;
          well.innerHTML = '';
          if (!svg && !(state.item && state.item.previewHtml)) return;
          if (state.item && state.item.previewHtml) {
            well.innerHTML = sanitizeSvgMarkup(state.item.previewHtml);
          } else if (svg) {
            well.innerHTML = svg;
          }
          const node = well.querySelector('svg, img, i, span');
          if (node) {
            if (node.tagName === 'svg' || node.tagName === 'IMG') {
              node.setAttribute('width', String(size));
              node.setAttribute('height', String(size));
              node.style.display = 'block';
            } else {
              node.style.fontSize = size + 'px';
              node.style.lineHeight = '1';
            }
          }
          if (host().bindFigmaDrag && svg) host().bindFigmaDrag(well, { name: currentName(), svg });
        });
      });
    });
    const lightReport = contrastReport(svg, state.light);
    const darkReport = contrastReport(svg, state.dark);
    const lightEl = el('studio-contrast-light');
    const darkEl = el('studio-contrast-dark');
    if (lightEl) {
      lightEl.textContent = lightReport.applicable
        ? lightReport.ratio.toFixed(2) + ':1 · ' + lightReport.label
        : 'Contrast n/a (multi-color or no solid paint)';
    }
    if (darkEl) {
      darkEl.textContent = darkReport.applicable
        ? darkReport.ratio.toFixed(2) + ':1 · ' + darkReport.label
        : 'Contrast n/a (multi-color or no solid paint)';
    }
    const lightHex = el('studio-light-hex');
    const darkHex = el('studio-dark-hex');
    const lightPick = el('studio-light-picker');
    const darkPick = el('studio-dark-picker');
    if (lightHex) lightHex.value = state.light;
    if (darkHex) darkHex.value = state.dark;
    if (lightPick) lightPick.value = state.light;
    if (darkPick) darkPick.value = state.dark;
  }

  function paintOptimize() {
    const result = optimized();
    const before = el('studio-opt-before');
    const after = el('studio-opt-after');
    const saved = el('studio-opt-saved');
    const out = el('studio-opt-output');
    if (before) before.textContent = result.before + ' B';
    if (after) after.textContent = result.after + ' B';
    if (saved) saved.textContent = result.saved + ' B (' + result.percent + '%)';
    if (out) out.value = result.svg;
  }

  function paintExportSnippets() {
    const ExportFormats = root.ExportFormats;
    const svg = optimized().svg || currentSvg();
    const jsx = el('studio-jsx');
    const vue = el('studio-vue');
    const css = el('studio-css');
    if (!ExportFormats) return;
    if (jsx) jsx.value = ExportFormats.toJsx(svg, currentName());
    if (vue) vue.value = ExportFormats.toVue(svg);
    if (css) css.value = ExportFormats.toCssDataUri(svg, currentName()).css;
  }

  function showTab(tab) {
    state.tab = tab;
    ['export', 'optimize', 'contrast', 'pack'].forEach((name) => {
      const panel = el('studio-tab-' + name);
      const button = el('studio-tab-btn-' + name);
      const on = name === tab;
      if (panel) panel.classList.toggle('hidden', !on);
      if (button) {
        button.className = 'px-3 py-1.5 rounded-full text-xs font-medium ' + (on
          ? 'bg-indigo-500 text-white'
          : 'bg-zinc-800 text-zinc-300 border border-zinc-700');
      }
    });
    if (tab === 'optimize') paintOptimize();
    if (tab === 'export') paintExportSnippets();
    if (tab === 'contrast' || tab === 'export') paintPreview();
  }

  function setBackground(tone, value) {
    const parsed = parseHex(value);
    if (!parsed) return;
    if (tone === 'light') state.light = parsed.hex;
    else state.dark = parsed.hex;
    paintPreview();
  }

  async function copyOptimized() {
    const result = optimized();
    await copyText(result.svg);
    toast('Optimized SVG copied');
  }

  function downloadOptimized() {
    const result = optimized();
    const name = (root.ExportFormats ? root.ExportFormats.slugName(currentName()) : 'icon') + '.svg';
    saveBytes(result.svg, 'getemojicon-' + name, 'image/svg+xml');
    toast('Optimized SVG downloaded');
  }

  async function copyFormat(kind) {
    paintExportSnippets();
    const field = kind === 'jsx' ? 'studio-jsx' : kind === 'vue' ? 'studio-vue' : 'studio-css';
    const node = el(field);
    if (!node) return;
    await copyText(node.value);
    toast(kind.toUpperCase() + ' copied');
  }

  async function downloadPngs() {
    const ExportFormats = root.ExportFormats;
    if (!ExportFormats) return;
    try {
      const svg = optimized().svg || currentSvg();
      const rasters = await ExportFormats.rasterizePngSet(svg, state.baseSize);
      const slug = ExportFormats.slugName(currentName());
      for (const raster of rasters) {
        saveBytes(raster.blob, 'getemojicon-' + slug + raster.nameSuffix + '.png', 'image/png');
      }
      toast('PNG @1x @2x @3x downloaded');
    } catch (err) {
      toast('PNG export failed: ' + err.message, 'error');
    }
  }

  async function downloadIco() {
    const ExportFormats = root.ExportFormats;
    if (!ExportFormats) return;
    try {
      const svg = optimized().svg || currentSvg();
      const ico = await ExportFormats.buildIco(svg);
      const slug = ExportFormats.slugName(currentName());
      saveBytes(ico, 'getemojicon-' + slug + '.ico', 'image/x-icon');
      toast('Favicon ICO downloaded');
    } catch (err) {
      toast('ICO export failed: ' + err.message, 'error');
    }
  }

  async function packItems() {
    if (host().collectPackItems) return host().collectPackItems(state.packSource);
    return state.item ? [state.item] : [];
  }

  async function buildSprite() {
    const SpritePack = root.SpritePack;
    const items = await packItems();
    if (!items.length) { toast('Nothing to pack yet', 'info'); return; }
    const sprite = SpritePack.buildSprite(items);
    const out = el('studio-sprite-output');
    const snip = el('studio-sprite-snippet');
    if (out) out.value = sprite.svg;
    if (snip) snip.value = sprite.snippet;
    toast('Sprite sheet ready (' + sprite.count + ' symbols)');
  }

  async function copySprite() {
    const out = el('studio-sprite-output');
    if (!out || !out.value) await buildSprite();
    if (out) await copyText(out.value);
    toast('Sprite sheet copied');
  }

  async function downloadBrandedZip() {
    const SpritePack = root.SpritePack;
    try {
      const items = await packItems();
      if (!items.length) { toast('Nothing to pack yet', 'info'); return; }
      toast('Building ZIP pack…', 'info');
      const pack = await SpritePack.brandedPack(items, {
        color: state.packColor,
        padding: state.packPadding,
        optimize: state.packOptimize,
        png: state.packPng,
        baseSize: state.baseSize,
      });
      saveBytes(pack.zip, 'getemojicon-pack.zip', 'application/zip');
      toast('Branded ZIP downloaded');
    } catch (err) {
      toast('Pack failed: ' + err.message, 'error');
    }
  }

  async function downloadFigmaZip() {
    const SpritePack = root.SpritePack;
    try {
      const items = await packItems();
      if (!items.length) { toast('Nothing to pack yet', 'info'); return; }
      const pack = SpritePack.figmaPack(items, {
        color: state.packColor,
        padding: state.packPadding,
        optimize: state.packOptimize,
      });
      saveBytes(pack.zip, 'getemojicon-figma-pack.zip', 'application/zip');
      toast('Figma ZIP downloaded');
    } catch (err) {
      toast('Figma pack failed: ' + err.message, 'error');
    }
  }

  async function downloadTextFavorites() {
    if (host().downloadTextFavorites) host().downloadTextFavorites();
  }

  function bind() {
    const modal = el('export-studio-modal');
    if (!modal || modal.dataset.bound === '1') return;
    modal.dataset.bound = '1';
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });
    const lightPick = el('studio-light-picker');
    const darkPick = el('studio-dark-picker');
    if (lightPick) lightPick.addEventListener('input', () => setBackground('light', lightPick.value));
    if (darkPick) darkPick.addEventListener('input', () => setBackground('dark', darkPick.value));
    const lightHex = el('studio-light-hex');
    const darkHex = el('studio-dark-hex');
    if (lightHex) lightHex.addEventListener('change', () => setBackground('light', lightHex.value));
    if (darkHex) darkHex.addEventListener('change', () => setBackground('dark', darkHex.value));
    const current = el('studio-current-color');
    if (current) current.addEventListener('change', () => {
      state.currentColor = current.checked;
      paintOptimize();
      paintExportSnippets();
    });
    const base = el('studio-base-size');
    if (base) base.addEventListener('change', () => { state.baseSize = Number(base.value) || 24; });
    const packColor = el('studio-pack-color');
    if (packColor) packColor.addEventListener('input', () => { state.packColor = packColor.value; });
    const packPad = el('studio-pack-padding');
    if (packPad) packPad.addEventListener('change', () => { state.packPadding = Number(packPad.value) || 0; });
    const packOpt = el('studio-pack-optimize');
    if (packOpt) packOpt.addEventListener('change', () => { state.packOptimize = packOpt.checked; });
    const packPng = el('studio-pack-png');
    if (packPng) packPng.addEventListener('change', () => { state.packPng = packPng.checked; });
    const packSource = el('studio-pack-source');
    if (packSource) packSource.addEventListener('change', () => { state.packSource = packSource.value; });
  }

  function open(item, options) {
    state.host = (options && options.host) || state.host;
    if (item && item.svg) {
      const cleaned = sanitizeResult(item.svg);
      if (!cleaned.ok) {
        toast(cleaned.error || 'This SVG cannot be opened in Export Studio.', 'error');
        item = Object.assign({}, item, { svg: '' });
      } else {
        item = Object.assign({}, item, { svg: cleaned.svg });
      }
    }
    state.item = item || state.item;
    if (options && options.tab) state.tab = options.tab;
    if (options && options.packSource) state.packSource = options.packSource;
    bind();
    const modal = el('export-studio-modal');
    if (modal) modal.classList.add('open');
    showTab(state.tab || 'export');
    paintPreview();
    paintOptimize();
    paintExportSnippets();
  }

  function close() {
    const modal = el('export-studio-modal');
    if (modal) modal.classList.remove('open');
  }

  function setHost(next) { state.host = next; }

  return {
    LIGHT_PRESETS,
    DARK_PRESETS,
    PREVIEW_SIZES,
    parseHex,
    relativeLuminance,
    contrastRatio,
    wcagLabel,
    paintFromSvg,
    contrastReport,
    sanitizeSvgMarkup,
    open,
    close,
    showTab,
    setBackground,
    copyOptimized,
    downloadOptimized,
    copyFormat,
    downloadPngs,
    downloadIco,
    buildSprite,
    copySprite,
    downloadBrandedZip,
    downloadFigmaZip,
    downloadTextFavorites,
    setHost,
    state,
  };
});
