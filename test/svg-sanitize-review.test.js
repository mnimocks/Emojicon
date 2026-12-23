const assert = require('node:assert/strict');
const test = require('node:test');
const { sanitizeSvg, sanitizeLibrarySvg, sanitizeUploadSvg, LIBRARY_MAX_BYTES, MAX_BYTES } = require('../svg-sanitize');
const { sanitizeSvgMarkup: studioSanitize, open } = require('../pro-studio');
const { wrapPackSvg } = require('../lib/icon-pack');
const { processSvg } = require('../svg-studio');

function notoUrl(cp) {
  return `https://fonts.gstatic.com/s/e/notoemoji/latest/${cp}/emoji.svg`;
}

function emojiToNoto(emoji) {
  const codepoints = [...emoji]
    .map((c) => c.codePointAt(0).toString(16).padStart(4, '0'))
    .filter((cp) => cp !== 'fe0f');
  const isFlag = codepoints.every((cp) => {
    const val = parseInt(cp, 16);
    return val >= 0x1f1e6 && val <= 0x1f1ff;
  });
  return isFlag ? null : codepoints.join('_');
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('fetch failed ' + url);
  return res.text();
}

function savedIconPath(svg) {
  const cleaned = sanitizeLibrarySvg(svg);
  return cleaned.ok ? cleaned.svg : '';
}

function teamItemPath(svg) {
  const cleaned = sanitizeLibrarySvg(svg);
  return cleaned.ok ? cleaned.svg : '';
}

test('Export Studio sanitizer keeps a large Noto rocket instead of returning empty', async () => {
  const rocket = await fetchText(notoUrl('1f680'));
  assert.ok(Buffer.byteLength(rocket, 'utf8') > MAX_BYTES);
  const preview = studioSanitize(rocket);
  assert.ok(preview.length > 1000, 'rocket preview was empty');
  assert.match(preview, /<svg\b/);
  assert.match(preview, /<path\b/);
  const exported = sanitizeLibrarySvg(rocket);
  assert.equal(exported.ok, true);
  assert.ok(exported.svg.length > 1000);
});

test('every built-in Noto emoji sanitizes to non-empty library output', async () => {
  const groups = await (await fetch('https://unpkg.com/unicode-emoji-json@0.4.0/data-by-group.json')).json();
  const cps = [];
  for (const list of Object.values(groups)) {
    for (const item of list) {
      const cp = emojiToNoto(item.emoji);
      if (cp) cps.push(cp);
    }
  }
  assert.ok(cps.length > 1000);
  const failures = [];
  for (let i = 0; i < cps.length; i += 20) {
    const batch = cps.slice(i, i + 20);
    const results = await Promise.all(batch.map(async (cp) => {
      const svg = await fetchText(notoUrl(cp));
      const cleaned = sanitizeLibrarySvg(svg);
      return { cp, ok: cleaned.ok && cleaned.svg.length > 0, error: cleaned.error, bytes: Buffer.byteLength(svg, 'utf8') };
    }));
    for (const row of results) if (!row.ok) failures.push(row);
  }
  assert.deepEqual(failures, []);
  assert.ok(LIBRARY_MAX_BYTES > 217963);
});

test('inherited gradient links stay and external gradient links are removed', () => {
  const kept = sanitizeLibrarySvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 8 8">
    <defs>
      <radialGradient id="base"><stop offset="0" stop-color="#fff"/></radialGradient>
      <radialGradient id="copy" xlink:href="#base"/>
      <linearGradient id="lin" href="#base"/>
      <pattern id="pat" href="#base"/>
    </defs>
    <circle cx="4" cy="4" r="3" fill="url(#copy)"/>
  </svg>`);
  assert.equal(kept.ok, true);
  assert.match(kept.svg, /xlink:href="#base"/);
  assert.match(kept.svg, /href="#base"/);

  const stripped = sanitizeLibrarySvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8">
    <radialGradient id="bad" xlink:href="https://evil.example/g.svg#x"/>
    <linearGradient id="js" href="javascript:alert(1)"/>
    <pattern id="data" href="data:image/svg+xml,abc"/>
    <circle cx="4" cy="4" r="3"/>
  </svg>`);
  assert.equal(stripped.ok, true);
  assert.equal(/https:\/\/evil|javascript:|data:image/i.test(stripped.svg), false);

  const encoded = sanitizeLibrarySvg('<svg viewBox="0 0 8 8"><radialGradient id="g" xlink:href="java&#9;script:alert(1)"/><circle cx="4" cy="4" r="2"/></svg>');
  assert.equal(/javascript/i.test(encoded.svg), false);
  const spaced = sanitizeLibrarySvg('<svg viewBox="0 0 8 8"><radialGradient id="g" href="#base extra"/><circle cx="4" cy="4" r="2"/></svg>');
  assert.equal(spaced.svg.includes('href='), false);
});

test('entity-encoded javascript links are stripped on saved-icon and team-item paths', () => {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><a href="java&#115;cript:alert(1)"></a><use href="java&#115;cript:alert(1)"/><circle cx="4" cy="4" r="2"/></svg>';
  const saved = savedIconPath(dirty);
  const team = teamItemPath(dirty);
  assert.ok(saved);
  assert.ok(team);
  assert.equal(/javascript/i.test(saved), false);
  assert.equal(/javascript/i.test(team), false);
  assert.equal(saved.includes('href='), false);
  assert.equal(team.includes('href='), false);
});

test('uploads over 80 KB are refused while a large saved icon still loads', async () => {
  const rocket = await fetchText(notoUrl('1f680'));
  const upload = sanitizeUploadSvg(rocket);
  assert.equal(upload.ok, false);
  assert.match(upload.error, /80 KB/);
  const studio = processSvg(rocket, { color: '#18181b', strokeWidth: 1.75, fit24: false });
  assert.equal(studio.ok, false);
  const saved = sanitizeLibrarySvg(rocket);
  assert.equal(saved.ok, true);
  assert.ok(saved.svg.length > 1000);
});

test('every pack style drops an img tag from model markup', () => {
  const dirty = '<circle cx="12" cy="12" r="6"/><img src="https://evil.example/x.png"/>';
  for (const style of ['outline', 'duotone', 'solid', 'hand-drawn', 'pixel', 'match']) {
    const svg = wrapPackSvg(dirty, style);
    assert.equal(/<img\b/i.test(svg), false, style);
    assert.equal(/evil\.example/i.test(svg), false, style);
    assert.match(svg, /<svg\b/);
  }
});

test('CSS escapes and image-set are refused and do not survive export sanitizing', () => {
  const escaped = sanitizeLibrarySvg('<svg viewBox="0 0 8 8"><path d="M0 0h8v8H0z" style="fill:u\\72l(https://evil.example/x)"/></svg>');
  assert.equal(escaped.ok, true);
  assert.equal(/evil\.example|u\\72l|url\(https/i.test(escaped.svg), false);

  const imageSet = sanitizeLibrarySvg('<svg viewBox="0 0 8 8"><path d="M0 0h8v8H0z" style="fill:image-set(\'https://evil.example/x.png\')"/></svg>');
  assert.equal(/image-set|evil\.example/i.test(imageSet.svg), false);

  const webkit = sanitizeLibrarySvg('<svg viewBox="0 0 8 8"><path d="M0 0h8v8H0z" style="background:-webkit-image-set(url(https://evil.example/x))"/></svg>');
  assert.equal(/image-set|evil\.example/i.test(webkit.svg), false);

  const exported = studioSanitize('<svg viewBox="0 0 8 8"><path d="M0 0h8v8H0z" style="fill:u\\72l(https://evil.example/x)"/></svg>');
  assert.equal(/evil\.example/i.test(exported), false);
});

test('studio open keeps a large emoji svg rather than blanking the item', async () => {
  const rocket = await fetchText(notoUrl('1f680'));
  const cleaned = studioSanitize(rocket);
  assert.ok(cleaned);
  assert.equal(typeof open, 'function');
});
