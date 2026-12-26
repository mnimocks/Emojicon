// Client-side CSS-animated SVG builder for Pro Export Studio. Source markup
// is sanitized first (the sanitizer drops <style> and SMIL animation). Only
// then is a static, whitelisted @keyframes <style> block injected. Animated
// files are copy/download only; saving them back to the library would strip
// the animation styles.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AnimatedMicroIcons = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const PRESETS = {
    pulse: { id: 'pulse', label: 'Pulse' },
    spin: { id: 'spin', label: 'Spin' },
    bounce: { id: 'bounce', label: 'Bounce' },
    'draw-in': { id: 'draw-in', label: 'Draw-in' },
  };
  const SPEED_SECONDS = { slow: 1.6, normal: 1, fast: 0.5 };
  const MIN_DURATION = 0.2;
  const MAX_DURATION = 4;
  const DEFAULT_DURATION = 1;
  const SHAPE_TAGS = new Set(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon']);
  const ROOT_CLASS = 'ge-micro';
  const TARGET_CLASS = 'ge-micro-target';
  const DRAW_CLASS = 'ge-micro-draw';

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

  function resolvePreset(value) {
    const id = String(value || 'pulse').toLowerCase();
    return PRESETS[id] ? id : 'pulse';
  }

  function clampDuration(value) {
    if (typeof value === 'string' && SPEED_SECONDS[value.toLowerCase()] != null) {
      return SPEED_SECONDS[value.toLowerCase()];
    }
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_DURATION;
    return Math.max(MIN_DURATION, Math.min(MAX_DURATION, n));
  }

  function formatDuration(value) {
    const n = Math.round(clampDuration(value) * 100) / 100;
    return String(n) + 's';
  }

  function resolveLoop(options) {
    const opts = options || {};
    if (opts.iterations === 1 || opts.iterations === '1' || opts.iterations === 'once') return false;
    if (opts.loop === false || opts.loop === 'once' || opts.loop === 0) return false;
    if (opts.iterations === 'infinite' || opts.loop === true || opts.loop === 'infinite') return true;
    return opts.loop !== false;
  }

  function iterationCss(loop) {
    return loop ? 'infinite' : '1';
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

  function animatedFileName(name, preset) {
    return 'getemojicon-' + slugName(name) + '-' + resolvePreset(preset) + '.svg';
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

  function addClass(node, className) {
    const current = String(attrValue(node, 'class') || '').trim();
    const parts = current ? current.split(/\s+/) : [];
    if (!parts.includes(className)) parts.push(className);
    setAttr(node, 'class', parts.join(' '));
  }

  function paintIsVisible(value) {
    const v = String(value || '').trim().toLowerCase();
    return !!v && v !== 'none' && v !== 'transparent';
  }

  function strokeFromStyle(style) {
    const m = String(style || '').match(/(?:^|;)\s*stroke\s*:\s*([^;]+)/i);
    return m ? m[1].trim() : null;
  }

  function inheritedStroke(node, parentStroke) {
    const own = attrValue(node, 'stroke');
    if (own != null) return own;
    const fromStyle = strokeFromStyle(attrValue(node, 'style'));
    if (fromStyle != null) return fromStyle;
    return parentStroke;
  }

  function markDrawTargets(node, parentStroke, stats) {
    if (!node || node.type !== 'element') return;
    const tag = String(node.name || '').toLowerCase();
    const stroke = inheritedStroke(node, parentStroke);
    if (SHAPE_TAGS.has(tag) && (tag === 'line' || paintIsVisible(stroke))) {
      addClass(node, DRAW_CLASS);
      setAttr(node, 'pathLength', '1');
      stats.strokes += 1;
    }
    for (const child of node.children || []) markDrawTargets(child, stroke, stats);
  }

  function wrapAnimatedTarget(svgNode, preset, useDraw) {
    addClass(svgNode, ROOT_CLASS);
    addClass(svgNode, ROOT_CLASS + '-' + preset);
    setAttr(svgNode, 'overflow', 'visible');
    const group = {
      type: 'element',
      name: 'g',
      attrs: [{ name: 'class', value: TARGET_CLASS + (useDraw ? '' : ' ' + TARGET_CLASS + '-' + preset) }],
      children: svgNode.children || [],
    };
    if (useDraw) {
      const stats = { strokes: 0 };
      markDrawTargets(group, inheritedStroke(svgNode, null), stats);
      group.drawCount = stats.strokes;
    }
    svgNode.children = [group];
    return group;
  }

  function reducedMotionCss() {
    return [
      '@media (prefers-reduced-motion: reduce) {',
      '  .' + ROOT_CLASS + ', .' + TARGET_CLASS + ', .' + DRAW_CLASS + ' {',
      '    animation: none !important;',
      '    opacity: 1 !important;',
      '    transform: none !important;',
      '    stroke-dashoffset: 0 !important;',
      '  }',
      '}',
    ].join('\n');
  }

  function keyframesCss() {
    return [
      '@keyframes ge-micro-pulse {',
      '  0%, 100% { transform: scale(1); opacity: 1; }',
      '  50% { transform: scale(1.08); opacity: 0.72; }',
      '}',
      '@keyframes ge-micro-spin {',
      '  from { transform: rotate(0deg); }',
      '  to { transform: rotate(360deg); }',
      '}',
      '@keyframes ge-micro-bounce {',
      '  0%, 100% { transform: translateY(0); animation-timing-function: cubic-bezier(0.28, 0.84, 0.42, 1); }',
      '  40% { transform: translateY(-18%); animation-timing-function: cubic-bezier(0.55, 0.06, 0.68, 0.19); }',
      '  70% { transform: translateY(-6%); }',
      '}',
      '@keyframes ge-micro-draw {',
      '  from { stroke-dashoffset: 1; }',
      '  to { stroke-dashoffset: 0; }',
      '}',
      '@keyframes ge-micro-draw-fallback {',
      '  from { opacity: 0; transform: scale(0.86); }',
      '  to { opacity: 1; transform: scale(1); }',
      '}',
    ].join('\n');
  }

  function animationCss(preset, duration, loop, useDraw) {
    const time = formatDuration(duration);
    const iterations = iterationCss(loop);
    const fill = loop ? 'none' : 'forwards';
    const lines = [
      '.' + ROOT_CLASS + ' { overflow: visible; }',
      '.' + TARGET_CLASS + ' { transform-origin: center; transform-box: fill-box; }',
    ];
    if (preset === 'pulse') {
      lines.push('.' + TARGET_CLASS + '-pulse { animation: ge-micro-pulse ' + time + ' ease-in-out ' + iterations + '; }');
    } else if (preset === 'spin') {
      lines.push('.' + TARGET_CLASS + '-spin { animation: ge-micro-spin ' + time + ' linear ' + iterations + '; }');
    } else if (preset === 'bounce') {
      lines.push('.' + TARGET_CLASS + '-bounce { animation: ge-micro-bounce ' + time + ' ease-in-out ' + iterations + '; }');
    } else if (useDraw) {
      lines.push('.' + DRAW_CLASS + ' {');
      lines.push('  stroke-dasharray: 1;');
      lines.push('  stroke-dashoffset: 1;');
      lines.push('  animation: ge-micro-draw ' + time + ' ease-in-out ' + iterations + ' ' + fill + ';');
      lines.push('}');
    } else {
      lines.push('.' + TARGET_CLASS + '-draw-in { animation: ge-micro-draw-fallback ' + time + ' ease-out ' + iterations + ' ' + fill + '; }');
    }
    lines.push(keyframesCss());
    lines.push(reducedMotionCss());
    return lines.join('\n');
  }

  function resolveStandaloneDraw(opts, options) {
    if (opts.preset !== 'draw-in') return false;
    const raw = options || {};
    if (raw.fallback === true || raw.useDraw === false) return false;
    if (raw.useDraw === true) return true;
    return true;
  }

  function standaloneCss(options) {
    const opts = normalizeOptions(options);
    return [
      '/* GetEmojicon animated micro-icon. Inline the SVG in HTML so CSS animation can run. */',
      animationCss(opts.preset, opts.duration, opts.loop, resolveStandaloneDraw(opts, options)),
    ].join('\n');
  }

  function normalizeOptions(options) {
    const opts = options || {};
    return {
      preset: resolvePreset(opts.preset),
      duration: clampDuration(opts.duration != null ? opts.duration : opts.speed),
      loop: resolveLoop(opts),
      name: opts.name || 'icon',
    };
  }

  function injectStyle(svg, css) {
    const block = '<style>' + css + '</style>';
    if (/<svg\b[^>]*\/>/i.test(svg) && !/<svg\b[^>]*>[\s\S]*<\/svg>/i.test(svg)) {
      return svg.replace(/<svg\b([^>]*)\/>/i, '<svg$1>' + block + '</svg>');
    }
    return svg.replace(/<svg\b([^>]*)>/i, (full) => full + block);
  }

  function buildAnimatedSvg(svg, options) {
    const opts = normalizeOptions(options);
    const clean = sanitizeSource(svg);
    const api = sanitizeApi();
    if (!api || typeof api.parseMarkup !== 'function') {
      throw new Error('The SVG sanitizer failed to load. Refresh and try again.');
    }
    const tree = api.parseMarkup(clean);
    const svgNode = findSvg(tree);
    if (!svgNode) throw new Error('This SVG cannot be exported.');
    const wantsDraw = opts.preset === 'draw-in';
    const group = wrapAnimatedTarget(svgNode, opts.preset, wantsDraw);
    const useDraw = wantsDraw && group.drawCount > 0;
    if (wantsDraw && !useDraw) {
      addClass(group, TARGET_CLASS + '-draw-in');
    }
    const markup = serialize(svgNode);
    const css = animationCss(opts.preset, opts.duration, opts.loop, useDraw);
    const animated = injectStyle(markup, css);
    return {
      svg: animated,
      css,
      standaloneCss: standaloneCss(Object.assign({}, opts, { useDraw, fallback: wantsDraw && !useDraw })),
      preset: opts.preset,
      duration: opts.duration,
      durationCss: formatDuration(opts.duration),
      loop: opts.loop,
      iterations: iterationCss(opts.loop),
      drawIn: useDraw,
      fallback: wantsDraw && !useDraw,
      filename: animatedFileName(opts.name, opts.preset),
      sanitized: clean,
    };
  }

  return {
    PRESETS,
    SPEED_SECONDS,
    MIN_DURATION,
    MAX_DURATION,
    DEFAULT_DURATION,
    ROOT_CLASS,
    TARGET_CLASS,
    DRAW_CLASS,
    ensureViewBox,
    sanitizeSource,
    resolvePreset,
    clampDuration,
    formatDuration,
    resolveLoop,
    slugName,
    animatedFileName,
    reducedMotionCss,
    animationCss,
    standaloneCss,
    normalizeOptions,
    buildAnimatedSvg,
  };
});
