const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { sanitizeLibrarySvg } = require('../svg-sanitize');
const { listEntries } = require('../zip-store');
const {
  VARIANT_IDS,
  generateVariant,
  generateAllVariants,
  buildVariantZip,
  strokeWidthFor,
  clampOpacity,
  resolveAccent,
  variantFileName,
  zipFileName,
  ensureViewBox,
} = require('../variant-generator');

const STROKE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/></svg>';
const FILL = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#18181b"/></svg>';
const MIXED = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#18181b"/><path d="M4 12h16" fill="none" stroke="#18181b" stroke-width="1.5" stroke-linecap="round"/></svg>';

function strokeWidths(svg) {
  return [...String(svg).matchAll(/\sstroke-width="([^"]+)"/gi)].map((m) => m[1]);
}

test('stroke icons get Thin, Regular, and Bold weights and keep line caps', () => {
  assert.deepEqual(VARIANT_IDS, ['thin', 'regular', 'bold', 'duotone']);
  const thin = generateVariant(STROKE, 'thin', { name: 'Ring' });
  const regular = generateVariant(STROKE, 'regular', { name: 'Ring' });
  const bold = generateVariant(STROKE, 'bold', { name: 'Ring' });
  assert.equal(thin.kind, 'stroke');
  assert.equal(thin.fillOnly, false);
  assert.equal(thin.strokeWidth, '1.25');
  assert.equal(regular.strokeWidth, '2');
  assert.equal(bold.strokeWidth, '2.75');
  assert.ok(strokeWidths(thin.svg).every((w) => w === '1.25'));
  assert.ok(strokeWidths(regular.svg).every((w) => w === '2'));
  assert.ok(strokeWidths(bold.svg).every((w) => w === '2.75'));
  assert.match(bold.svg, /stroke-linecap="round"/);
  assert.match(bold.svg, /stroke-linejoin="round"/);
  assert.match(thin.svg, /viewBox="0 0 24 24"/);
  assert.equal(thin.filename, 'ring-thin.svg');
});

test('fill-only icons convert to a matching stroke outline instead of an empty SVG', () => {
  const thin = generateVariant(FILL, 'thin', { name: 'Dot' });
  const bold = generateVariant(FILL, 'bold', { name: 'Dot' });
  assert.equal(thin.kind, 'fill');
  assert.equal(thin.fillOnly, true);
  assert.match(thin.svg, /<circle\b/);
  assert.match(thin.svg, /<circle\b[^>]*fill="none"/);
  assert.equal(thin.svg.includes('fill="#18181b"'), false);
  assert.match(thin.svg, /stroke="#18181b"/);
  assert.match(thin.svg, /stroke-width="1.25"/);
  assert.match(bold.svg, /stroke-width="2.75"/);
  assert.match(thin.notes.join(' '), /fill-only/);
  assert.equal(/<svg\b[^>]*>\s*<\/svg>/.test(thin.svg), false);
});

test('mixed icons rewrite stroke weights and keep filled shapes', () => {
  const regular = generateVariant(MIXED, 'regular', { name: 'Badge' });
  assert.equal(regular.kind, 'mixed');
  assert.match(regular.svg, /fill="#18181b"/);
  assert.match(regular.svg, /stroke-width="2"/);
  assert.equal(regular.svg.includes('stroke-width="1.5"'), false);
  const duo = generateVariant(MIXED, 'duotone', { name: 'Badge', accentColor: '#4f46e5', opacity: 0.3 });
  assert.match(duo.svg, /fill="#4f46e5"/);
  assert.match(duo.svg, /fill-opacity="0.3"/);
  assert.match(duo.svg, /stroke="#18181b"/);
});

test('duotone tints closed shapes with a clamped accent opacity', () => {
  const duo = generateVariant(STROKE, 'duotone', {
    name: 'Ring',
    accentColor: '#22c55e',
    opacity: 0.9,
    brandKit: { color: '#f97316' },
  });
  assert.equal(duo.accentColor, '#22c55e');
  assert.equal(duo.opacity, 0.35);
  assert.match(duo.svg, /fill="#22c55e"/);
  assert.match(duo.svg, /fill-opacity="0.35"/);
  assert.match(duo.svg, /stroke="#18181b"/);
  assert.equal(clampOpacity(0.1), 0.2);
  assert.equal(clampOpacity(28), 0.28);
  assert.equal(resolveAccent({ brandKit: { color: '#0ea5e9' } }), '#0ea5e9');
  const branded = generateVariant(FILL, 'duotone', { brandKit: { color: '#0ea5e9' } });
  assert.equal(branded.accentColor, '#0ea5e9');
  assert.match(branded.svg, /fill="#0ea5e9"/);
  assert.match(branded.svg, /stroke="#18181b"/);
  const fillDuo = generateVariant(FILL, 'duotone', { accentColor: '#6366f1', opacity: 0.28 });
  assert.match(fillDuo.svg, /fill="#6366f1"/);
  assert.match(fillDuo.svg, /stroke="#18181b"/);
});

test('stroke weights scale with a non-24 viewBox and missing viewBox is filled in', () => {
  assert.equal(strokeWidthFor('thin', 48), '2.5');
  assert.equal(strokeWidthFor('regular', 48), '4');
  assert.equal(strokeWidthFor('bold', 48), '5.5');
  const raw = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" fill="none" stroke="#18181b" stroke-width="3"><circle cx="24" cy="24" r="16"/></svg>';
  assert.equal(/viewBox=/i.test(raw), false);
  const thin = generateVariant(raw, 'thin');
  assert.match(thin.sanitized, /viewBox="0 0 48 48"/);
  assert.match(thin.svg, /viewBox="0 0 48 48"/);
  assert.equal(thin.strokeWidth, '2.5');
  assert.match(thin.svg, /stroke-width="2.5"/);
  assert.match(ensureViewBox('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="8"/></svg>'), /viewBox="0 0 24 24"/);
});

test('sanitizer runs before variant generation and drops XSS payloads', () => {
  const dirty = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onclick="alert(1)">',
    '<style>@import url("https://evil.example/x.css"); body{background:url(javascript:alert(1))}</style>',
    '<script>alert(1)</script>',
    '<animate attributeName="href" values="javascript:alert(1)"/>',
    '<path d="M0 0h24v24H0z" fill="#18181b"/>',
    '</svg>',
  ].join('');
  const built = generateVariant(dirty, 'bold', {
    name: '"; } * { color: red } /*',
    accentColor: 'javascript:alert(1)',
  });
  assert.equal(/script|onclick|javascript:|@import|<animate|<style/i.test(built.svg), false);
  assert.equal(built.svg.includes('evil.example'), false);
  assert.equal(built.accentColor, '#6366f1');
  const again = sanitizeLibrarySvg(built.svg);
  assert.equal(again.ok, true);
  assert.equal(/script|onclick|javascript:/i.test(again.svg), false);
  const pack = generateAllVariants(dirty, { name: 'Safe Icon' });
  for (const id of VARIANT_IDS) {
    assert.equal(/script|onclick|javascript:/i.test(pack.variants[id].svg), false);
    assert.match(pack.variants[id].svg, /viewBox=/);
  }
});

test('variant ZIP contains four SVGs and a README', () => {
  const pack = buildVariantZip(STROKE, { name: 'Heart Icon', accentColor: '#6366f1', opacity: 0.28 });
  assert.equal(pack.filename, 'getemojicon-heart-icon-variants.zip');
  assert.equal(zipFileName('Heart Icon'), 'getemojicon-heart-icon-variants.zip');
  assert.equal(variantFileName('Heart Icon', 'duotone'), 'heart-icon-duotone.svg');
  const entries = listEntries(pack.zip);
  assert.deepEqual(entries.map((e) => e.name), [
    'heart-icon-thin.svg',
    'heart-icon-regular.svg',
    'heart-icon-bold.svg',
    'heart-icon-duotone.svg',
    'README.txt',
  ]);
  const byName = new Map(entries.map((e) => [e.name, Buffer.from(e.data).toString('utf8')]));
  assert.match(byName.get('heart-icon-thin.svg'), /stroke-width="1.25"/);
  assert.match(byName.get('heart-icon-regular.svg'), /stroke-width="2"/);
  assert.match(byName.get('heart-icon-bold.svg'), /stroke-width="2.75"/);
  assert.match(byName.get('heart-icon-duotone.svg'), /fill-opacity="0.28"/);
  assert.match(byName.get('README.txt'), /GetEmojicon style variants/);
  assert.match(byName.get('README.txt'), /heart-icon-thin\.svg/);
});

test('Export Studio loads the variant helper and stays Pro gated', () => {
  const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(home, /<script src="\/variant-generator\.js"><\/script>/);
  assert.match(home, /id="studio-variant-grid"/);
  assert.match(home, /id="studio-variant-accent"/);
  assert.match(home, /id="studio-variant-opacity"/);
  assert.match(home, /Download All Variants ZIP/);
  assert.match(home, /ProStudio\.copyVariantSvg\('thin'\)/);
  assert.match(home, /ProStudio\.downloadVariantZip\(\)/);
  assert.match(home, /function requireStudio\(\)/);
  const studio = fs.readFileSync(path.join(__dirname, '..', 'pro-studio.js'), 'utf8');
  assert.match(studio, /paintVariantPreview/);
  assert.match(studio, /downloadVariantZip/);
});
