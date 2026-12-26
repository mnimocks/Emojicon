const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { sanitizeLibrarySvg } = require('../svg-sanitize');
const {
  PRESETS,
  SPEED_SECONDS,
  buildAnimatedSvg,
  clampDuration,
  formatDuration,
  resolvePreset,
  resolveLoop,
  ensureViewBox,
  animatedFileName,
  standaloneCss,
} = require('../animated-micro-icons');

const STROKE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.75"><circle cx="12" cy="12" r="8"/></svg>';
const FILL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#18181b"/></svg>';

test('animation presets cover pulse, spin, bounce, and draw-in', () => {
  assert.deepEqual(Object.keys(PRESETS), ['pulse', 'spin', 'bounce', 'draw-in']);
  const pulse = buildAnimatedSvg(FILL, { preset: 'pulse' });
  assert.match(pulse.svg, /@keyframes ge-micro-pulse/);
  assert.match(pulse.svg, /animation: ge-micro-pulse 1s ease-in-out infinite/);
  assert.match(pulse.svg, /scale\(1\.08\)/);
  const spin = buildAnimatedSvg(FILL, { preset: 'spin' });
  assert.match(spin.svg, /@keyframes ge-micro-spin/);
  assert.match(spin.svg, /rotate\(360deg\)/);
  assert.match(spin.svg, /transform-origin: center/);
  assert.match(spin.svg, /transform-box: fill-box/);
  const bounce = buildAnimatedSvg(FILL, { preset: 'bounce' });
  assert.match(bounce.svg, /@keyframes ge-micro-bounce/);
  assert.match(bounce.svg, /translateY\(-18%\)/);
  const draw = buildAnimatedSvg(STROKE, { preset: 'draw-in' });
  assert.equal(draw.drawIn, true);
  assert.equal(draw.fallback, false);
  assert.match(draw.svg, /@keyframes ge-micro-draw/);
  assert.match(draw.svg, /stroke-dasharray: 1/);
  assert.match(draw.svg, /stroke-dashoffset: 1/);
  assert.match(draw.svg, /class="[^"]*ge-micro-draw/);
  assert.match(draw.svg, /pathLength="1"/);
});

test('draw-in falls back to opacity and scale when the icon has no strokes', () => {
  const built = buildAnimatedSvg(FILL, { preset: 'draw-in' });
  assert.equal(built.drawIn, false);
  assert.equal(built.fallback, true);
  assert.match(built.svg, /@keyframes ge-micro-draw-fallback/);
  assert.match(built.svg, /ge-micro-target-draw-in/);
  assert.equal(built.svg.includes('ge-micro-draw"'), false);
  assert.equal(/pathLength=/.test(built.svg), false);
  assert.match(built.standaloneCss, /\.ge-micro-target-draw-in \{ animation: ge-micro-draw-fallback/);
  assert.equal(built.standaloneCss.includes('stroke-dasharray: 1'), false);
  assert.match(standaloneCss({ preset: 'draw-in', fallback: true }), /\.ge-micro-target-draw-in/);
  assert.match(standaloneCss({ preset: 'draw-in', useDraw: false }), /ge-micro-draw-fallback/);
  assert.match(standaloneCss({ preset: 'draw-in' }), /stroke-dasharray: 1/);
});

test('sanitizer runs before style injection and drops XSS payloads', () => {
  const dirty = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onclick="alert(1)">',
    '<style>@import url("https://evil.example/x.css"); body{background:url(javascript:alert(1))}</style>',
    '<script>alert(1)</script>',
    '<animate attributeName="href" values="javascript:alert(1)"/>',
    '<path d="M0 0h24v24H0z" fill="#18181b"/>',
    '</svg>',
  ].join('');
  const built = buildAnimatedSvg(dirty, {
    preset: 'pulse',
    duration: '1s; } body { background: url(javascript:alert(1))',
  });
  assert.equal(/script|onclick|javascript:|@import|<animate/i.test(built.svg), false);
  assert.equal((built.svg.match(/<style>/g) || []).length, 1);
  assert.match(built.svg, /<style>[\s\S]*@keyframes ge-micro-pulse/);
  assert.equal(built.svg.includes('evil.example'), false);
  assert.equal(built.durationCss, '1s');
  const stripped = sanitizeLibrarySvg(built.svg);
  assert.equal(stripped.ok, true);
  assert.equal(stripped.svg.includes('<style>'), false);
  assert.equal(stripped.svg.includes('@keyframes'), false);
});

test('exported CSS always includes prefers-reduced-motion and never interpolates raw user strings', () => {
  const built = buildAnimatedSvg(STROKE, {
    preset: 'spin',
    duration: 0.8,
    loop: true,
    name: '"; } * { color: red } /*',
  });
  assert.match(built.svg, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(built.svg, /animation: none !important/);
  assert.match(built.standaloneCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.equal(built.svg.includes('color: red'), false);
  assert.equal(built.svg.includes('} * {'), false);
  assert.match(built.filename, /^getemojicon-[a-z0-9-]+\.svg$/);
  assert.match(standaloneCss({ preset: 'bounce', duration: 'fast', loop: false }), /prefers-reduced-motion: reduce/);
});

test('duration, speed presets, and loop options land in the animation shorthand', () => {
  assert.equal(SPEED_SECONDS.slow, 1.6);
  assert.equal(SPEED_SECONDS.normal, 1);
  assert.equal(SPEED_SECONDS.fast, 0.5);
  assert.equal(clampDuration('slow'), 1.6);
  assert.equal(clampDuration(99), 4);
  assert.equal(clampDuration(0), 0.2);
  assert.equal(formatDuration('fast'), '0.5s');
  assert.equal(resolvePreset('SPIN'), 'spin');
  assert.equal(resolvePreset('nope'), 'pulse');
  assert.equal(resolveLoop({ loop: false }), false);
  assert.equal(resolveLoop({ iterations: 'once' }), false);
  const slow = buildAnimatedSvg(FILL, { preset: 'pulse', duration: 'slow', loop: true });
  assert.match(slow.svg, /animation: ge-micro-pulse 1.6s ease-in-out infinite/);
  const once = buildAnimatedSvg(FILL, { preset: 'bounce', duration: 0.5, iterations: 'once' });
  assert.equal(once.loop, false);
  assert.match(once.svg, /animation: ge-micro-bounce 0.5s ease-in-out 1/);
  const custom = buildAnimatedSvg(STROKE, { preset: 'draw-in', duration: 2.4, loop: false });
  assert.match(custom.svg, /animation: ge-micro-draw 2.4s ease-in-out 1 forwards/);
});

test('animated export adds a missing viewBox from width and height', () => {
  const raw = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#4f46e5"/></svg>';
  assert.equal(/viewBox=/i.test(raw), false);
  const built = buildAnimatedSvg(raw, { preset: 'pulse' });
  assert.match(built.sanitized, /viewBox="0 0 100 80"/);
  assert.match(built.svg, /viewBox="0 0 100 80"/);
  assert.match(ensureViewBox('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="8"/></svg>'), /viewBox="0 0 24 24"/);
  assert.equal(animatedFileName('Heart Icon', 'spin'), 'getemojicon-heart-icon-spin.svg');
});

test('Export Studio loads the animated micro-icon helper and stays Pro gated', () => {
  const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(home, /<script src="\/animated-micro-icons\.js"><\/script>/);
  assert.match(home, /Copy Animated SVG/);
  assert.match(home, /Download \.svg/);
  assert.match(home, /id="studio-anim-preset"/);
  assert.match(home, /id="studio-anim-preview"/);
  assert.match(home, /ProStudio\.copyAnimatedSvg\(\)/);
  assert.match(home, /function requireStudio\(\)/);
});
