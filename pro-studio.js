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
    exportCurrentColor: false,
    bundleBackground: 'brand-kit',
    bundleCustom: '#ffffff',
    bundlePadding: 0,
    bundleMaskable: '#ffffff',
    bundleName: '',
    packColor: '#18181b',
    packPadding: 0,
    packOptimize: true,
    packPng: true,
    packSource: 'favorites',
    emojiPrefix: '',
    emojiPadding: 10,
    emojiWebp: false,
    emojiSvg: true,
    packEmojiPrefix: '',
    packEmojiPadding: 10,
    packEmojiWebp: false,
    packEmojiSvg: true,
    animPreset: 'pulse',
    animDuration: 1,
    animLoop: true,
    variantAccent: '#6366f1',
    variantOpacity: 0.28,
    variantTone: 'light',
    variantAccentTouched: false,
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

  function brandKit() {
    if (host().brandKit) {
      try { return host().brandKit() || null; } catch (_) { return null; }
    }
    return null;
  }

  function componentSvg() {
    const svg = currentSvg();
    if (!svg) return '';
    const SvgOptimize = root.SvgOptimize;
    if (!SvgOptimize) return svg;
    return SvgOptimize.optimizeSvg(svg, { currentColor: state.exportCurrentColor }).svg;
  }

  function paintExportSnippets() {
    const ExportFormats = root.ExportFormats;
    const svg = componentSvg() || currentSvg();
    const jsx = el('studio-jsx');
    const tsx = el('studio-tsx');
    const vue = el('studio-vue');
    const svelte = el('studio-svelte');
    const tailwind = el('studio-tailwind');
    const css = el('studio-css');
    if (!ExportFormats) return;
    const opts = { currentColor: state.exportCurrentColor };
    try {
      if (jsx) jsx.value = svg ? ExportFormats.toJsx(svg, currentName(), opts) : '';
      if (tsx) tsx.value = svg ? ExportFormats.toTsx(svg, currentName(), opts) : '';
      if (vue) vue.value = svg ? ExportFormats.toVue(svg, currentName(), opts) : '';
      if (svelte) svelte.value = svg ? ExportFormats.toSvelte(svg, currentName(), opts) : '';
      if (tailwind) tailwind.value = ExportFormats.toTailwindSnippet(currentName(), opts);
      if (css) css.value = svg ? ExportFormats.toCssDataUri(svg, currentName()).css : '';
    } catch (err) {
      toast(err.message || 'Could not build the component export', 'error');
    }
  }

  function paintBundleControls() {
    const kit = brandKit();
    const FaviconBundle = root.FaviconBundle;
    const bg = el('studio-bundle-background');
    const custom = el('studio-bundle-custom');
    const pad = el('studio-bundle-padding');
    const mask = el('studio-bundle-maskable');
    const name = el('studio-bundle-name');
    if (bg && !bg.dataset.ready) {
      bg.dataset.ready = '1';
    }
    if (bg) bg.value = state.bundleBackground;
    if (custom) custom.value = state.bundleCustom;
    if (pad) pad.value = String(state.bundlePadding);
    if (mask) mask.value = state.bundleMaskable;
    if (name && !name.value) name.value = state.bundleName || currentName();
    const customWrap = el('studio-bundle-custom-wrap');
    if (customWrap) customWrap.classList.toggle('hidden', state.bundleBackground !== 'custom');
    if (FaviconBundle && kit && state.bundleBackground === 'brand-kit') {
      const hex = FaviconBundle.brandBackgroundHex(kit);
      if (hex && mask && mask.dataset.touched !== '1') mask.value = hex;
    }
    paintStyleLockBadges();
    paintBrandSwatches();
  }

  function paintStyleLockBadges() {
    if (typeof document === 'undefined') return;
    const kit = brandKit();
    const on = !!(kit && kit.styleLock);
    document.querySelectorAll('[data-style-lock-badge]').forEach((badge) => {
      badge.classList.toggle('hidden', !on);
    });
  }

  function paintBrandSwatches() {
    if (typeof document === 'undefined') return;
    const row = el('studio-variant-brand-swatches');
    if (!row) return;
    const kit = brandKit();
    const BrandKit = root.BrandKit;
    const colors = BrandKit && kit ? BrandKit.palette(kit) : [];
    row.innerHTML = '';
    colors.forEach((hex) => {
      const parsed = parseHex(hex);
      if (!parsed) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'w-7 h-7 rounded-full border border-zinc-600';
      button.style.background = parsed.hex;
      button.setAttribute('aria-label', 'Brand swatch ' + parsed.hex);
      button.onclick = () => {
        const accent = el('studio-variant-accent');
        if (accent) {
          accent.value = parsed.hex;
          accent.dataset.touched = '1';
        }
        state.variantAccentTouched = true;
        state.variantAccent = parsed.hex;
        paintVariantPreview();
      };
      row.appendChild(button);
    });
    row.classList.toggle('hidden', !colors.length);
  }

  function animApi() {
    return root.AnimatedMicroIcons || null;
  }

  function readAnimOptions() {
    const preset = el('studio-anim-preset');
    const duration = el('studio-anim-duration');
    const loop = el('studio-anim-loop');
    if (preset) state.animPreset = preset.value;
    if (duration) state.animDuration = duration.value === '' ? 1 : Number(duration.value);
    if (loop) state.animLoop = loop.value !== 'once';
    return {
      preset: state.animPreset,
      duration: state.animDuration,
      loop: state.animLoop,
      name: currentName(),
    };
  }

  function paintAnimControls() {
    const preset = el('studio-anim-preset');
    const duration = el('studio-anim-duration');
    const durationLabel = el('studio-anim-duration-label');
    const loop = el('studio-anim-loop');
    if (preset) preset.value = state.animPreset || 'pulse';
    if (duration) duration.value = String(state.animDuration == null ? 1 : state.animDuration);
    if (durationLabel) durationLabel.textContent = (state.animDuration == null ? 1 : state.animDuration) + 's';
    if (loop) loop.value = state.animLoop === false ? 'once' : 'infinite';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('[data-anim-speed]').forEach((btn) => {
        const speed = btn.getAttribute('data-anim-speed');
        const seconds = speed === 'slow' ? 1.6 : speed === 'fast' ? 0.5 : 1;
        const on = Number(state.animDuration) === seconds;
        btn.className = 'px-2.5 py-1 rounded-full text-xs font-medium ' + (on
          ? 'bg-indigo-500 text-white'
          : 'bg-zinc-800 text-zinc-300 border border-zinc-700');
      });
    }
  }

  function paintAnimPreview() {
    const well = el('studio-anim-preview');
    const note = el('studio-anim-status');
    const cssOut = el('studio-anim-css');
    const Animated = animApi();
    paintAnimControls();
    if (!well) return;
    well.innerHTML = '';
    const svg = currentSvg();
    if (!svg || !Animated) {
      if (note) note.textContent = 'Open an icon to preview pulse, spin, bounce, or draw-in.';
      if (cssOut) cssOut.value = '';
      return;
    }
    try {
      const built = Animated.buildAnimatedSvg(svg, readAnimOptions());
      well.innerHTML = built.svg;
      const node = well.querySelector('svg');
      if (node) {
        node.setAttribute('width', '80');
        node.setAttribute('height', '80');
        node.style.display = 'block';
      }
      if (cssOut) cssOut.value = built.standaloneCss;
      if (note) {
        const labels = { pulse: 'Pulse', spin: 'Spin', bounce: 'Bounce', 'draw-in': 'Draw-in' };
        const motion = built.fallback
          ? 'Draw-in fallback: this icon has no strokes, so opacity and scale are used.'
          : (built.preset === 'draw-in' ? 'Draw-in uses stroke dash animation.' : (labels[built.preset] || 'Pulse') + ' preview.');
        note.textContent = motion + ' Copy or download the animated SVG. Saving it to the library would strip the animation styles.';
        note.className = 'text-xs text-zinc-400';
      }
    } catch (err) {
      if (note) {
        note.textContent = err.message || 'Could not build the animated SVG';
        note.className = 'text-xs text-amber-400';
      }
    }
  }

  function setAnimSpeed(speed) {
    const Animated = animApi();
    const seconds = Animated && Animated.SPEED_SECONDS[speed] != null ? Animated.SPEED_SECONDS[speed] : 1;
    state.animDuration = seconds;
    paintAnimPreview();
  }

  async function copyAnimatedSvg() {
    const Animated = animApi();
    if (!Animated) { toast('Animated icon helper failed to load', 'error'); return; }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      const built = Animated.buildAnimatedSvg(svg, readAnimOptions());
      await copyText(built.svg);
      toast('Animated SVG copied');
    } catch (err) {
      toast('Animated SVG failed: ' + err.message, 'error');
    }
  }

  function downloadAnimatedSvg() {
    const Animated = animApi();
    if (!Animated) { toast('Animated icon helper failed to load', 'error'); return; }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      const built = Animated.buildAnimatedSvg(svg, readAnimOptions());
      saveBytes(built.svg, built.filename, 'image/svg+xml');
      toast('Animated SVG downloaded');
    } catch (err) {
      toast('Animated SVG failed: ' + err.message, 'error');
    }
  }

  async function copyAnimatedCss() {
    const Animated = animApi();
    if (!Animated) { toast('Animated icon helper failed to load', 'error'); return; }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      const built = Animated.buildAnimatedSvg(svg, readAnimOptions());
      await copyText(built.standaloneCss);
      toast('Animation CSS copied');
    } catch (err) {
      toast('Animation CSS failed: ' + err.message, 'error');
    }
  }

  function variantApi() {
    return root.VariantGenerator || null;
  }

  function variantCardBackground() {
    if (state.variantTone === 'dark') return state.dark || '#18181b';
    if (state.variantTone === 'neutral') return '#f4f4f5';
    return state.light || '#ffffff';
  }

  function previewSvgForTone(svg, tone) {
    if (tone !== 'dark') return svg;
    const background = variantCardBackground();
    let out = String(svg || '').replace(/\s(fill|stroke)\s*=\s*"([^"]+)"/gi, (full, name, value) => {
      const parsed = parseHex(value);
      if (!parsed) return full;
      if (contrastRatio(parsed.hex, background) >= 3) return full;
      return ' ' + name + '="#f4f4f5"';
    });
    out = out.replace(/\sfill-opacity\s*=\s*"([^"]+)"/gi, (full, value) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return full;
      return ' fill-opacity="' + Math.max(n, 0.55) + '"';
    });
    return out;
  }

  function readVariantOptions() {
    const accent = el('studio-variant-accent');
    const opacity = el('studio-variant-opacity');
    const tone = el('studio-variant-tone');
    if (accent && accent.dataset.touched === '1') state.variantAccent = accent.value;
    if (opacity) state.variantOpacity = opacity.value === '' ? 0.28 : Number(opacity.value) / 100;
    if (tone) state.variantTone = tone.value || 'light';
    const kit = brandKit();
    const Variants = variantApi();
    const accentColor = Variants
      ? Variants.resolveAccent({
        accentColor: state.variantAccentTouched ? state.variantAccent : null,
        brandKit: kit,
        brandColor: kit && kit.color,
        preferBrandAccent: !!(kit && kit.styleLock),
      })
      : (state.variantAccent || '#6366f1');
    if (!state.variantAccentTouched) state.variantAccent = accentColor;
    return {
      name: currentName(),
      accentColor,
      opacity: state.variantOpacity,
      brandKit: kit,
    };
  }

  function paintVariantControls() {
    const accent = el('studio-variant-accent');
    const opacity = el('studio-variant-opacity');
    const opacityLabel = el('studio-variant-opacity-label');
    const tone = el('studio-variant-tone');
    const opts = readVariantOptions();
    if (accent) accent.value = opts.accentColor;
    const pct = Math.round((opts.opacity > 1 ? opts.opacity / 100 : opts.opacity) * 100);
    if (opacity) opacity.value = String(Math.max(20, Math.min(35, pct || 28)));
    if (opacityLabel) opacityLabel.textContent = (opacity ? opacity.value : '28') + '%';
    if (tone) tone.value = state.variantTone || 'neutral';
  }

  function paintVariantPreview() {
    const Variants = variantApi();
    const note = el('studio-variant-status');
    paintVariantControls();
    const ids = ['thin', 'regular', 'bold', 'duotone'];
    const bg = variantCardBackground();
    ids.forEach((id) => {
      const well = el('studio-variant-preview-' + id);
      if (!well) return;
      well.style.background = bg;
      well.innerHTML = '';
    });
    const svg = currentSvg();
    if (!svg || !Variants) {
      if (note) {
        note.textContent = 'Open an icon to preview Thin, Regular, Bold, and Duotone.';
        note.className = 'text-xs text-zinc-400';
      }
      return;
    }
    try {
      const pack = Variants.generateAllVariants(svg, readVariantOptions());
      ids.forEach((id) => {
        const well = el('studio-variant-preview-' + id);
        if (!well) return;
        const preview = previewSvgForTone(pack.variants[id].svg, state.variantTone);
        well.innerHTML = Variants.scopePreviewIds ? Variants.scopePreviewIds(preview, 'vg-' + id) : preview;
        const node = well.querySelector('svg');
        if (node) {
          node.setAttribute('width', '64');
          node.setAttribute('height', '64');
          node.style.display = 'block';
        }
      });
      if (note) {
        const notes = pack.variants.thin.notes || [];
        note.textContent = notes.length
          ? notes.join(' ')
          : 'Thin 1.25 · Regular 2 · Bold 2.75 on 24×24, scaled to this icon’s viewBox. Duotone accent ' + pack.accentColor + ' at ' + Math.round(pack.opacity * 100) + '%.';
        note.className = 'text-xs text-zinc-400';
      }
    } catch (err) {
      if (note) {
        note.textContent = err.message || 'Could not build style variants';
        note.className = 'text-xs text-amber-400';
      }
    }
  }

  async function copyVariantSvg(variant) {
    const Variants = variantApi();
    if (!Variants) { toast('Variant helper failed to load', 'error'); return; }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      const built = Variants.generateVariant(svg, variant, readVariantOptions());
      await copyText(built.svg);
      toast((built.label || 'Variant') + ' SVG copied');
    } catch (err) {
      toast('Variant copy failed: ' + err.message, 'error');
    }
  }

  function downloadVariantSvg(variant) {
    const Variants = variantApi();
    if (!Variants) { toast('Variant helper failed to load', 'error'); return; }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      const built = Variants.generateVariant(svg, variant, readVariantOptions());
      saveBytes(built.svg, 'getemojicon-' + built.filename, 'image/svg+xml');
      toast((built.label || 'Variant') + ' SVG downloaded');
    } catch (err) {
      toast('Variant download failed: ' + err.message, 'error');
    }
  }

  function downloadVariantZip() {
    const Variants = variantApi();
    if (!Variants) { toast('Variant helper failed to load', 'error'); return; }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      const pack = Variants.buildVariantZip(svg, readVariantOptions());
      saveBytes(pack.zip, pack.filename, 'application/zip');
      toast('Variant ZIP downloaded');
    } catch (err) {
      toast('Variant ZIP failed: ' + err.message, 'error');
    }
  }

  function paintEmojiControls() {
    const prefix = el('studio-emoji-prefix');
    const pad = el('studio-emoji-padding');
    const webp = el('studio-emoji-webp');
    const svg = el('studio-emoji-svg');
    const packPrefix = el('studio-pack-emoji-prefix');
    const packPad = el('studio-pack-emoji-padding');
    const packWebp = el('studio-pack-emoji-webp');
    const packSvg = el('studio-pack-emoji-svg');
    if (prefix) prefix.value = state.emojiPrefix;
    if (pad) pad.value = String(state.emojiPadding);
    if (webp) webp.checked = !!state.emojiWebp;
    if (svg) svg.checked = state.emojiSvg !== false;
    if (packPrefix) packPrefix.value = state.packEmojiPrefix;
    if (packPad) packPad.value = String(state.packEmojiPadding);
    if (packWebp) packWebp.checked = !!state.packEmojiWebp;
    if (packSvg) packSvg.checked = state.packEmojiSvg !== false;
  }

  function readEmojiOptions(kind) {
    const pack = kind === 'pack';
    const prefix = el(pack ? 'studio-pack-emoji-prefix' : 'studio-emoji-prefix');
    const pad = el(pack ? 'studio-pack-emoji-padding' : 'studio-emoji-padding');
    const webp = el(pack ? 'studio-pack-emoji-webp' : 'studio-emoji-webp');
    const svg = el(pack ? 'studio-pack-emoji-svg' : 'studio-emoji-svg');
    if (pack) {
      if (prefix) state.packEmojiPrefix = prefix.value;
      if (pad) state.packEmojiPadding = pad.value === '' ? 10 : Number(pad.value);
      if (webp) state.packEmojiWebp = webp.checked;
      if (svg) state.packEmojiSvg = svg.checked;
      return {
        prefix: state.packEmojiPrefix,
        padding: state.packEmojiPadding,
        webp: state.packEmojiWebp,
        svg: state.packEmojiSvg,
        packName: state.packEmojiPrefix || 'pack',
        name: currentName(),
      };
    }
    if (prefix) state.emojiPrefix = prefix.value;
    if (pad) state.emojiPadding = pad.value === '' ? 10 : Number(pad.value);
    if (webp) state.emojiWebp = webp.checked;
    if (svg) state.emojiSvg = svg.checked;
    return {
      prefix: state.emojiPrefix,
      padding: state.emojiPadding,
      webp: state.emojiWebp,
      svg: state.emojiSvg,
      packName: state.emojiPrefix || currentName(),
      name: currentName(),
    };
  }

  function paintEmojiStatus(kind, pack) {
    const node = el(kind === 'pack' ? 'studio-pack-emoji-status' : 'studio-emoji-status');
    if (!node) return;
    if (!pack) {
      node.textContent = 'Slack 128 KB · Discord 256 KB · Notion 280×280';
      node.className = 'text-xs text-zinc-400';
      return;
    }
    if (pack.warnings && pack.warnings.length) {
      node.textContent = pack.warnings.join(' · ');
      node.className = 'text-xs text-amber-400';
      return;
    }
    const count = pack.manifest && pack.manifest.items ? pack.manifest.items.length : 0;
    node.textContent = count + ' icon' + (count === 1 ? '' : 's') + ' ready · every Slack/Discord file is within the size limit';
    node.className = 'text-xs text-emerald-400';
  }

  function readBundleOptions() {
    const kit = brandKit();
    const bg = el('studio-bundle-background');
    const custom = el('studio-bundle-custom');
    const pad = el('studio-bundle-padding');
    const mask = el('studio-bundle-maskable');
    const name = el('studio-bundle-name');
    if (bg) state.bundleBackground = bg.value;
    if (custom) state.bundleCustom = custom.value;
    if (pad) state.bundlePadding = Number(pad.value) || 0;
    if (mask) state.bundleMaskable = mask.value;
    if (name) state.bundleName = name.value;
    const mode = state.bundleBackground === 'custom' ? state.bundleCustom : state.bundleBackground;
    return {
      name: currentName(),
      appName: state.bundleName || currentName(),
      backgroundMode: mode,
      backgroundColor: state.bundleCustom,
      brandKit: kit,
      brandColor: kit && kit.color,
      padding: state.bundlePadding,
      maskableBackground: state.bundleMaskable,
    };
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
    if (tab === 'export') {
      paintExportSnippets();
      paintBundleControls();
      paintEmojiControls();
      paintAnimPreview();
      paintVariantPreview();
    }
    if (tab === 'pack') paintEmojiControls();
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

  function formatField(kind) {
    if (kind === 'jsx') return 'studio-jsx';
    if (kind === 'tsx') return 'studio-tsx';
    if (kind === 'vue') return 'studio-vue';
    if (kind === 'svelte') return 'studio-svelte';
    if (kind === 'tailwind') return 'studio-tailwind';
    return 'studio-css';
  }

  async function copyFormat(kind) {
    paintExportSnippets();
    const node = el(formatField(kind));
    if (!node) return;
    await copyText(node.value);
    toast((kind === 'tailwind' ? 'Tailwind snippet' : kind.toUpperCase()) + ' copied');
  }

  function downloadFormat(kind) {
    const ExportFormats = root.ExportFormats;
    paintExportSnippets();
    const node = el(formatField(kind));
    if (!node || !ExportFormats) return;
    const ext = kind === 'tsx' ? 'tsx' : kind === 'vue' ? 'vue' : kind === 'svelte' ? 'svelte' : 'jsx';
    const filename = ExportFormats.componentFileName(currentName(), ext);
    saveBytes(node.value, filename, 'text/plain');
    toast(filename + ' downloaded');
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

  async function downloadEmojiPack(platform) {
    const EmojiPack = root.EmojiPack;
    if (!EmojiPack) {
      toast('Emoji pack helper failed to load', 'error');
      return;
    }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      toast('Building emoji pack…', 'info');
      const pack = await EmojiPack.buildSingleEmojiPack(svg, Object.assign(readEmojiOptions('single'), { platform: platform || 'all' }));
      saveBytes(pack.zip, pack.filename, 'application/zip');
      paintEmojiStatus('single', pack);
      if (pack.warnings && pack.warnings.length) toast(pack.warnings[0], 'error');
      else toast('Emoji pack downloaded');
    } catch (err) {
      toast('Emoji pack failed: ' + err.message, 'error');
    }
  }

  async function downloadPackEmojiPack(platform) {
    const EmojiPack = root.EmojiPack;
    if (!EmojiPack) {
      toast('Emoji pack helper failed to load', 'error');
      return;
    }
    try {
      const items = await packItems();
      if (!items.length) { toast('Nothing to pack yet', 'info'); return; }
      toast('Building emoji pack…', 'info');
      const pack = await EmojiPack.buildEmojiPack(items, Object.assign(readEmojiOptions('pack'), { platform: platform || 'all' }));
      saveBytes(pack.zip, pack.filename, 'application/zip');
      paintEmojiStatus('pack', pack);
      if (pack.warnings && pack.warnings.length) toast(pack.warnings[0], 'error');
      else toast('Emoji pack downloaded');
    } catch (err) {
      toast('Emoji pack failed: ' + err.message, 'error');
    }
  }

  async function downloadAppIconBundle() {
    const FaviconBundle = root.FaviconBundle;
    if (!FaviconBundle) {
      toast('App icon bundle helper failed to load', 'error');
      return;
    }
    try {
      const svg = currentSvg();
      if (!svg) { toast('Nothing to export yet', 'info'); return; }
      toast('Building app icon bundle…', 'info');
      const pack = await FaviconBundle.buildFaviconBundle(svg, readBundleOptions());
      saveBytes(pack.zip, pack.filename, 'application/zip');
      toast('App icon bundle downloaded');
    } catch (err) {
      toast('App icon bundle failed: ' + err.message, 'error');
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
    });
    const exportColor = el('studio-export-current-color');
    if (exportColor) exportColor.addEventListener('change', () => {
      state.exportCurrentColor = exportColor.checked;
      paintExportSnippets();
    });
    const bundleBg = el('studio-bundle-background');
    if (bundleBg) bundleBg.addEventListener('change', () => {
      state.bundleBackground = bundleBg.value;
      paintBundleControls();
    });
    const bundleCustom = el('studio-bundle-custom');
    if (bundleCustom) bundleCustom.addEventListener('input', () => { state.bundleCustom = bundleCustom.value; });
    const bundlePad = el('studio-bundle-padding');
    if (bundlePad) bundlePad.addEventListener('change', () => { state.bundlePadding = Number(bundlePad.value) || 0; });
    const bundleMask = el('studio-bundle-maskable');
    if (bundleMask) bundleMask.addEventListener('input', () => {
      bundleMask.dataset.touched = '1';
      state.bundleMaskable = bundleMask.value;
    });
    const bundleName = el('studio-bundle-name');
    if (bundleName) bundleName.addEventListener('input', () => { state.bundleName = bundleName.value; });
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
    const emojiPrefix = el('studio-emoji-prefix');
    if (emojiPrefix) emojiPrefix.addEventListener('input', () => { state.emojiPrefix = emojiPrefix.value; });
    const emojiPad = el('studio-emoji-padding');
    if (emojiPad) emojiPad.addEventListener('change', () => { state.emojiPadding = emojiPad.value === '' ? 10 : Number(emojiPad.value); });
    const emojiWebp = el('studio-emoji-webp');
    if (emojiWebp) emojiWebp.addEventListener('change', () => { state.emojiWebp = emojiWebp.checked; });
    const emojiSvg = el('studio-emoji-svg');
    if (emojiSvg) emojiSvg.addEventListener('change', () => { state.emojiSvg = emojiSvg.checked; });
    const packEmojiPrefix = el('studio-pack-emoji-prefix');
    if (packEmojiPrefix) packEmojiPrefix.addEventListener('input', () => { state.packEmojiPrefix = packEmojiPrefix.value; });
    const packEmojiPad = el('studio-pack-emoji-padding');
    if (packEmojiPad) packEmojiPad.addEventListener('change', () => { state.packEmojiPadding = packEmojiPad.value === '' ? 10 : Number(packEmojiPad.value); });
    const packEmojiWebp = el('studio-pack-emoji-webp');
    if (packEmojiWebp) packEmojiWebp.addEventListener('change', () => { state.packEmojiWebp = packEmojiWebp.checked; });
    const packEmojiSvg = el('studio-pack-emoji-svg');
    if (packEmojiSvg) packEmojiSvg.addEventListener('change', () => { state.packEmojiSvg = packEmojiSvg.checked; });
    const animPreset = el('studio-anim-preset');
    if (animPreset) animPreset.addEventListener('change', () => { state.animPreset = animPreset.value; paintAnimPreview(); });
    const animDuration = el('studio-anim-duration');
    if (animDuration) animDuration.addEventListener('input', () => {
      state.animDuration = animDuration.value === '' ? 1 : Number(animDuration.value);
      paintAnimPreview();
    });
    const animLoop = el('studio-anim-loop');
    if (animLoop) animLoop.addEventListener('change', () => { state.animLoop = animLoop.value !== 'once'; paintAnimPreview(); });
    const variantAccent = el('studio-variant-accent');
    if (variantAccent) variantAccent.addEventListener('input', () => {
      variantAccent.dataset.touched = '1';
      state.variantAccentTouched = true;
      state.variantAccent = variantAccent.value;
      paintVariantPreview();
    });
    const variantOpacity = el('studio-variant-opacity');
    if (variantOpacity) variantOpacity.addEventListener('input', () => {
      state.variantOpacity = variantOpacity.value === '' ? 0.28 : Number(variantOpacity.value) / 100;
      paintVariantPreview();
    });
    const variantTone = el('studio-variant-tone');
    if (variantTone) variantTone.addEventListener('change', () => {
      state.variantTone = variantTone.value || 'neutral';
      paintVariantPreview();
    });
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
    state.bundleName = currentName();
    const kit = brandKit();
    if (kit && kit.styleLock) {
      state.bundleBackground = 'brand-kit';
      if (root.FaviconBundle) {
        const hex = root.FaviconBundle.brandBackgroundHex(kit);
        if (hex) state.bundleMaskable = hex;
      }
    } else if (kit && (kit.background === 'white' || kit.background === 'black')) {
      state.bundleBackground = 'brand-kit';
      if (root.FaviconBundle) {
        const hex = root.FaviconBundle.brandBackgroundHex(kit);
        if (hex) state.bundleMaskable = hex;
      }
    } else if (!state.bundleBackground) {
      state.bundleBackground = 'transparent';
    }
    if (!state.variantAccentTouched) {
      const BrandKit = root.BrandKit;
      const kitAccent = kit && kit.styleLock && BrandKit ? BrandKit.accentColor(kit) : (kit && kit.color);
      state.variantAccent = (root.VariantGenerator && root.VariantGenerator.parseHex(kitAccent))
        || kitAccent
        || state.variantAccent
        || '#6366f1';
    }
    bind();
    const modal = el('export-studio-modal');
    if (modal) modal.classList.add('open');
    showTab(state.tab || 'export');
    paintPreview();
    paintOptimize();
    paintExportSnippets();
    paintBundleControls();
    paintEmojiControls();
    paintAnimPreview();
    paintVariantPreview();
    paintStyleLockBadges();
    paintBrandSwatches();
    const nameField = el('studio-bundle-name');
    if (nameField) nameField.value = state.bundleName || currentName();
    const exportColor = el('studio-export-current-color');
    if (exportColor) exportColor.checked = !!state.exportCurrentColor;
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
    downloadFormat,
    downloadPngs,
    downloadIco,
    downloadAppIconBundle,
    downloadEmojiPack,
    downloadPackEmojiPack,
    paintAnimPreview,
    setAnimSpeed,
    copyAnimatedSvg,
    downloadAnimatedSvg,
    copyAnimatedCss,
    paintVariantPreview,
    paintStyleLockBadges,
    paintBrandSwatches,
    copyVariantSvg,
    downloadVariantSvg,
    downloadVariantZip,
    buildSprite,
    copySprite,
    downloadBrandedZip,
    downloadFigmaZip,
    downloadTextFavorites,
    setHost,
    state,
  };
});
