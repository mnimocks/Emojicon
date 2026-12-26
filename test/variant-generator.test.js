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
  scopePreviewIds,
  collectSvgIds,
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
  assert.equal(resolveAccent({ brandKit: { color: '#0ea5e9', swatches: ['#22c55e'], styleLock: true } }), '#22c55e');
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

test('clipPath and mask fills survive Thin/Regular/Bold conversion', () => {
  const clipped = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">',
    '<defs>',
    '<clipPath id="clip-a"><circle cx="12" cy="12" r="8" fill="#000000"/></clipPath>',
    '<mask id="mask-a"><rect width="24" height="24" fill="#ffffff"/></mask>',
    '</defs>',
    '<circle cx="12" cy="12" r="10" fill="#18181b" clip-path="url(#clip-a)" mask="url(#mask-a)"/>',
    '</svg>',
  ].join('');
  const thin = generateVariant(clipped, 'thin', { name: 'Clipped' });
  const bold = generateVariant(clipped, 'bold', { name: 'Clipped' });
  assert.match(thin.svg, /<clipPath\b[^>]*id="clip-a"/);
  assert.match(thin.svg, /<mask\b[^>]*id="mask-a"/);
  assert.match(thin.svg, /<clipPath id="clip-a"><circle\b[^>]*fill="#000000"/);
  assert.match(thin.svg, /<mask id="mask-a"><rect\b[^>]*fill="#ffffff"/);
  assert.equal(/<clipPath id="clip-a"><circle\b[^>]*fill="none"/.test(thin.svg), false);
  assert.equal(/<mask id="mask-a"><rect\b[^>]*fill="none"/.test(thin.svg), false);
  assert.match(thin.svg, /clip-path="url\(#clip-a\)"/);
  assert.match(bold.svg, /stroke-width="2.75"/);
  assert.match(thin.svg, /<circle\b[^>]*r="10"[^>]*fill="#18181b"/);
  assert.equal(/<circle\b[^>]*r="10"[^>]*fill="none"/.test(thin.svg), false);
  const inherited = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#18181b"><defs><clipPath id="clip-b"><circle cx="12" cy="12" r="7"/></clipPath></defs><rect width="24" height="24" clip-path="url(#clip-b)"/></svg>';
  const kept = generateVariant(inherited, 'regular', { name: 'Inherited' });
  assert.match(kept.svg, /<clipPath id="clip-b"><circle\b[^>]*fill="#18181b"/);
  assert.match(kept.svg, /<rect\b[^>]*fill="#18181b"[^>]*clip-path="url\(#clip-b\)"|<rect\b[^>]*clip-path="url\(#clip-b\)"[^>]*fill="#18181b"/);
});

test('clipped or masked fill rects keep their fill in Thin Regular and Bold', () => {
  const clippedRect = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><clipPath id="c1"><circle cx="12" cy="12" r="6"/></clipPath></defs><rect width="24" height="24" fill="#333" clip-path="url(#c1)"/></svg>';
  const thin = generateVariant(clippedRect, 'thin', { name: 'Clip rect' });
  const regular = generateVariant(clippedRect, 'regular', { name: 'Clip rect' });
  const bold = generateVariant(clippedRect, 'bold', { name: 'Clip rect' });
  for (const built of [thin, regular, bold]) {
    assert.match(built.svg, /<rect\b[^>]*fill="#333(?:333)?"/);
    assert.equal(/<rect\b[^>]*fill="none"/.test(built.svg), false);
    assert.match(built.svg, /clip-path="url\(#c1\)"/);
    assert.match(built.svg, /<clipPath id="c1"><circle\b/);
  }
  const styled = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><clipPath id="c1"><circle cx="12" cy="12" r="6"/></clipPath></defs><rect width="24" height="24" fill="#333333" style="clip-path: url(#c1)"/></svg>';
  const styledThin = generateVariant(styled, 'thin');
  assert.match(styledThin.svg, /<rect\b[^>]*fill="#333333"/);
  assert.match(styledThin.svg, /clip-path:\s*url\(#c1\)/);
  const grouped = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><clipPath id="c1"><circle cx="12" cy="12" r="6"/></clipPath><mask id="m1"><rect width="24" height="24" fill="#ffffff"/></mask></defs><g clip-path="url(#c1)" mask="url(#m1)"><rect width="24" height="24" fill="#333333"/></g></svg>';
  const groupedBold = generateVariant(grouped, 'bold');
  assert.match(groupedBold.svg, /<g\b[^>]*clip-path="url\(#c1\)"/);
  assert.match(groupedBold.svg, /<rect\b[^>]*fill="#333333"/);
  assert.equal(/<g[\s\S]*<rect\b[^>]*fill="none"/.test(groupedBold.svg), false);
});

test('preview defs IDs are scoped per variant card so url(#id) never collide', () => {
  const source = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">',
    '<defs>',
    '<linearGradient id="grad"><stop offset="0" stop-color="#fff"/></linearGradient>',
    '<clipPath id="c"><rect width="4" height="4"/></clipPath>',
    '</defs>',
    '<rect width="24" height="24" fill="url(#grad)" clip-path="url(#c)"/>',
    '<use href="#c"/>',
    '<use xlink:href="#grad"/>',
    '</svg>',
  ].join('');
  assert.deepEqual(collectSvgIds(source).sort(), ['c', 'grad']);
  const thin = scopePreviewIds(source, 'vg-thin');
  const bold = scopePreviewIds(source, 'vg-bold');
  assert.match(thin, /id="vg-thin-grad"/);
  assert.match(thin, /id="vg-thin-c"/);
  assert.match(thin, /url\(#vg-thin-grad\)/);
  assert.match(thin, /url\(#vg-thin-c\)/);
  assert.match(thin, /href="#vg-thin-c"/);
  assert.match(thin, /xlink:href="#vg-thin-grad"/);
  assert.equal(thin.includes('id="grad"'), false);
  assert.equal(thin.includes('url(#grad)'), false);
  assert.match(bold, /id="vg-bold-grad"/);
  assert.equal(bold.includes('vg-thin-'), false);
  const ids = [...thin.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
    .concat([...bold.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  assert.equal(new Set(ids).size, ids.length);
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
  assert.match(studio, /scopePreviewIds/);
});
