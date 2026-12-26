const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { crc32 } = require('../zip-store');
const { listEntries } = require('../zip-store');
const { parseIco } = require('../export-formats');
const {
  BUNDLE_ENTRIES,
  MASKABLE_SAFE_ZONE,
  MASKABLE_SAFE_SQUARE,
  brandBackgroundHex,
  resolveBackground,
  frameFor,
  contentBox,
  buildManifest,
  buildHeadSnippet,
  buildReadme,
  bundleZipName,
  buildFaviconBundle,
  sanitizeSvg,
  ensureViewBox,
} = require('../favicon-bundle');

const SAMPLE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#18181b"/></svg>';

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function encodePng(width, height, rgba) {
  const w = Math.max(1, width | 0);
  const h = Math.max(1, height | 0);
  const pixel = rgba || [24, 24, 27, 255];
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 4;
      raw[i] = pixel[0];
      raw[i + 1] = pixel[1];
      raw[i + 2] = pixel[2];
      raw[i + 3] = pixel[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngSize(bytes) {
  const buf = Buffer.from(bytes);
  assert.equal(buf[0], 0x89);
  assert.equal(buf[1], 0x50);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function entryMap(zip) {
  const map = new Map();
  for (const entry of listEntries(zip)) map.set(entry.name, entry);
  return map;
}

test('favicon bundle helpers resolve Brand Kit backgrounds and maskable safe zone', () => {
  assert.equal(brandBackgroundHex({ background: 'white' }), '#ffffff');
  assert.equal(brandBackgroundHex({ background: 'black' }), '#000000');
  assert.equal(brandBackgroundHex({ background: 'transparent' }), null);
  assert.equal(resolveBackground({ backgroundMode: 'brand-kit', brandKit: { background: 'white' } }), '#ffffff');
  assert.equal(resolveBackground({ backgroundMode: 'transparent' }), null);
  assert.equal(resolveBackground({ backgroundMode: 'custom', backgroundColor: '#abc' }), '#aabbcc');
  assert.equal(resolveBackground({ backgroundMode: 'brand', brandColor: '#6366f1' }), '#6366f1');
  const apple = frameFor('apple', { backgroundMode: 'transparent' });
  assert.equal(apple.background, '#ffffff');
  const mask = frameFor('maskable', { backgroundMode: 'white', maskableBackground: '#112233' });
  assert.equal(mask.background, '#112233');
  assert.equal(mask.maskable, true);
  const box = contentBox(512, { padding: 0, maskable: true });
  assert.equal(MASKABLE_SAFE_ZONE, 0.8);
  assert.ok(Math.abs(MASKABLE_SAFE_SQUARE - (0.8 / Math.SQRT2)) < 1e-12);
  assert.ok(box.inner <= 512 * MASKABLE_SAFE_SQUARE + 1);
  assert.ok(box.inner >= 512 * MASKABLE_SAFE_SQUARE - 1);
  assert.ok(box.inset >= (512 * (1 - MASKABLE_SAFE_SQUARE)) / 2 - 1);
  const paddedMask = contentBox(512, { padding: 30, maskable: true });
  assert.equal(paddedMask.inset, 512 * 0.3);
  const padded = contentBox(180, { padding: 10, maskable: false });
  assert.equal(padded.inset, 18);
  assert.equal(bundleZipName('Heart Icon'), 'getemojicon-heart-icon-app-icons.zip');
});

test('favicon bundle ZIP contains ICO, PNG sizes, manifest, snippet, and README', async () => {
  const seen = [];
  const pack = await buildFaviconBundle(SAMPLE, {
    name: 'Heart Icon',
    appName: 'Heart App',
    backgroundMode: 'white',
    padding: 8,
    maskableBackground: '#f4f4f5',
    rasterize: async (svg, size, frame) => {
      seen.push({ svg, size, frame });
      assert.match(svg, /<svg\b/);
      assert.equal(/script|onclick/i.test(svg), false);
      return encodePng(size, size, frame && frame.background ? [255, 255, 255, 255] : [0, 0, 0, 0]);
    },
  });
  assert.equal(pack.filename, 'getemojicon-heart-icon-app-icons.zip');
  const entries = entryMap(pack.zip);
  assert.deepEqual([...entries.keys()], BUNDLE_ENTRIES);
  for (const name of BUNDLE_ENTRIES) assert.ok(entries.has(name), name);

  const ico = parseIco(entries.get('favicon.ico').data);
  assert.equal(ico.count, 3);
  assert.deepEqual(ico.images.map((img) => img.width), [16, 32, 48]);
  assert.deepEqual(ico.images.map((img) => img.height), [16, 32, 48]);

  assert.deepEqual(pngSize(entries.get('favicon-16x16.png').data), { width: 16, height: 16 });
  assert.deepEqual(pngSize(entries.get('favicon-32x32.png').data), { width: 32, height: 32 });
  assert.deepEqual(pngSize(entries.get('apple-touch-icon.png').data), { width: 180, height: 180 });
  assert.deepEqual(pngSize(entries.get('android-chrome-192x192.png').data), { width: 192, height: 192 });
  assert.deepEqual(pngSize(entries.get('android-chrome-512x512.png').data), { width: 512, height: 512 });
  assert.deepEqual(pngSize(entries.get('android-chrome-maskable-512x512.png').data), { width: 512, height: 512 });

  const appleCall = seen.find((row) => row.size === 180);
  const maskCall = seen.find((row) => row.frame && row.frame.maskable);
  assert.equal(appleCall.frame.background, '#ffffff');
  assert.equal(maskCall.frame.background, '#f4f4f5');
  assert.equal(maskCall.size, 512);

  const manifest = JSON.parse(Buffer.from(entries.get('site.webmanifest').data).toString('utf8'));
  assert.equal(manifest.name, 'Heart App');
  assert.equal(manifest.short_name, 'Heart App');
  assert.equal(manifest.background_color, '#ffffff');
  assert.equal(manifest.icons.length, 3);
  assert.equal(manifest.icons[2].src, '/android-chrome-maskable-512x512.png');
  assert.equal(manifest.icons[2].purpose, 'maskable');
  assert.equal(manifest.icons[0].sizes, '192x192');
  assert.equal(manifest.icons[1].purpose, 'any');

  const snippet = Buffer.from(entries.get('head-snippet.html').data).toString('utf8');
  assert.match(snippet, /rel="icon" href="\/favicon\.ico"/);
  assert.match(snippet, /favicon-32x32\.png/);
  assert.match(snippet, /favicon-16x16\.png/);
  assert.match(snippet, /apple-touch-icon\.png/);
  assert.match(snippet, /site\.webmanifest/);
  assert.match(snippet, /theme-color/);

  const readme = Buffer.from(entries.get('README.txt').data).toString('utf8');
  assert.match(readme, /apple-touch-icon\.png/);
  assert.match(readme, /maskable safe circle/);
  assert.match(readme, /head-snippet\.html/);
});

test('favicon bundle sanitizes SVG before rasterizing and defaults opaque Apple/maskable fills', async () => {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onclick="alert(1)"><script>alert(1)</script><rect width="24" height="24" fill="#000"/></svg>';
  const clean = sanitizeSvg(dirty);
  assert.equal(/script|onclick/i.test(clean), false);
  const seen = [];
  const pack = await buildFaviconBundle(dirty, {
    name: 'Shield',
    backgroundMode: 'transparent',
    rasterize: async (svg, size, frame) => {
      seen.push({ svg, size, frame });
      return encodePng(size, size);
    },
  });
  assert.ok(seen.length >= 6);
  for (const row of seen) {
    assert.equal(/script|onclick/i.test(row.svg), false);
  }
  const apple = seen.find((row) => row.size === 180);
  const mask = seen.find((row) => row.frame && row.frame.maskable);
  const favicon = seen.find((row) => row.size === 16);
  assert.equal(favicon.frame.background, null);
  assert.equal(apple.frame.background, '#ffffff');
  assert.equal(mask.frame.background, '#ffffff');
  const manifest = buildManifest({ appName: 'Shield', backgroundMode: 'transparent' });
  assert.equal(manifest.background_color, '#ffffff');
  assert.match(buildHeadSnippet({ appName: 'Shield', themeColor: '#09090b' }), /content="#09090b"/);
  assert.match(buildReadme({ appName: 'Shield' }), /Shield/);
  const names = listEntries(pack.zip).map((e) => e.name);
  assert.ok(names.includes('android-chrome-maskable-512x512.png'));
});

test('favicon bundle uses Brand Kit white background when that mode is selected', async () => {
  const seen = [];
  await buildFaviconBundle(SAMPLE, {
    name: 'Kit',
    backgroundMode: 'brand-kit',
    brandKit: { color: '#6366f1', background: 'black' },
    rasterize: async (svg, size, frame) => {
      seen.push(frame);
      return encodePng(size, size);
    },
  });
  const favicon = seen.find((frame) => frame.size === 16);
  const apple = seen.find((frame) => frame.size === 180);
  assert.equal(favicon.background, '#000000');
  assert.equal(apple.background, '#000000');
});

test('favicon bundle adds a viewBox to SVGs that only declare width and height', async () => {
  const noViewBox = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#4f46e5"/></svg>';
  assert.equal(/viewBox=/i.test(noViewBox), false);
  assert.match(ensureViewBox(noViewBox), /viewBox="0 0 100 100"/);
  assert.match(sanitizeSvg(noViewBox), /viewBox="0 0 100 100"/);
  const seen = [];
  await buildFaviconBundle(noViewBox, {
    name: 'Square',
    backgroundMode: 'white',
    rasterize: async (svg, size, frame) => {
      seen.push({ svg, size, frame });
      assert.match(svg, /viewBox="0 0 100 100"/);
      return encodePng(size, size);
    },
  });
  assert.ok(seen.length >= 6);
  const missing = ensureViewBox('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="8"/></svg>');
  assert.match(missing, /viewBox="0 0 24 24"/);
});
