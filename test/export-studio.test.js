const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { optimizeSvg, isWellFormedSvg } = require('../svg-optimize');
const {
  toJsx,
  toTsx,
  toVue,
  toSvelte,
  toTailwindSnippet,
  toCssDataUri,
  encodeIco,
  parseIco,
  componentName,
  camelCaseSvg,
  builtinSvg,
} = require('../export-formats');
const { crc32, zipStore, listEntries } = require('../zip-store');
const { buildSprite, escapeXml, uniqueId, figmaPack, brandedPack } = require('../sprite-pack');
const { contrastRatio, wcagLabel, contrastReport, parseHex, sanitizeSvgMarkup } = require('../pro-studio');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

const SAMPLE = `<?xml version="1.0"?>
<!-- Generator: Adobe Illustrator -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="24" height="24" inkscape:version="1.0">
  <metadata>secret</metadata>
  <g></g>
  <g>
    <path fill="#18181b" d="M1.23456 2.00000 L10.50000 20.25000 Z"/>
  </g>
</svg>`;

test('svg optimizer strips editor leftovers, rounds decimals, and reports savings', () => {
  const result = optimizeSvg(SAMPLE, { precision: 3 });
  assert.equal(result.svg.includes('<?xml'), false);
  assert.equal(result.svg.includes('<!--'), false);
  assert.equal(result.svg.includes('metadata'), false);
  assert.equal(result.svg.includes('inkscape'), false);
  assert.equal(result.svg.includes('<g></g>'), false);
  assert.match(result.svg, /viewBox="0 0 24 24"/);
  assert.match(result.svg, /1\.235/);
  assert.ok(result.after < result.before);
  const compact = optimizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M.7.2c0-.5.1-.2"/></svg>');
  assert.equal(compact.svg.includes('0.7'), false);
  assert.ok(compact.after <= compact.before);
  assert.ok(result.percent > 0);
  assert.equal(result.saved, result.before - result.after);
});

test('svg optimizer can rewrite a monochrome icon to currentColor', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#18181b" stroke="#18181b" d="M0 0h24v24H0z"/></svg>';
  const result = optimizeSvg(svg, { currentColor: true });
  assert.match(result.svg, /fill="currentColor"/);
  assert.match(result.svg, /stroke="currentColor"/);
  const multi = optimizeSvg('<svg viewBox="0 0 2 2"><path fill="#000" d="M0 0h1v1H0z"/><path fill="#f00" d="M1 1h1v1H1z"/></svg>', { currentColor: true });
  assert.equal(multi.svg.includes('currentColor'), false);
});

test('export formats emit JSX, Vue, and a CSS data URI', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#18181b" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="6"/></svg>';
  const jsx = toJsx(svg, 'magnifying glass');
  assert.match(jsx, /export function MagnifyingGlass\(\{ size = 24, \.\.\.props \} = \{\}\)/);
  assert.match(jsx, /width=\{size\} height=\{size\}/);
  const jsxOpen = jsx.match(/<svg\b[^>]*>/)[0];
  assert.ok(jsxOpen.indexOf('width={size}') < jsxOpen.indexOf('{...props}'));
  assert.ok(jsxOpen.indexOf('height={size}') < jsxOpen.indexOf('{...props}'));
  assert.match(jsx, /strokeWidth="1.75"/);
  assert.match(jsx, /strokeLinecap="round"/);
  assert.equal(jsx.includes('stroke-width'), false);
  const vue = toVue(svg, 'magnifying glass');
  assert.match(vue, /<script setup>/);
  assert.match(vue, /default: 24/);
  assert.match(vue, /:width="size" :height="size"/);
  assert.match(vue, /stroke-width="1.75"/);
  assert.match(vue, /<\/template>\n$/);
  const tsx = toTsx(svg, 'magnifying glass');
  assert.match(tsx, /SVGProps<SVGSVGElement>/);
  assert.match(tsx, /size\?: number \| string/);
  const svelte = toSvelte(svg, 'magnifying glass');
  assert.match(svelte, /export let size = 24/);
  assert.match(svelte, /\{\.\.\.\$\$restProps\}/);
  assert.match(toTailwindSnippet('magnifying glass', { currentColor: true }), /text-indigo-500/);
  const css = toCssDataUri(svg, 'Search Icon');
  assert.match(css.uri, /^data:image\/svg\+xml,/);
  assert.match(css.css, /background-image: url\("data:image\/svg\+xml,/);
  assert.equal(componentName('123 go'), 'Icon123Go');
  assert.match(camelCaseSvg('<svg stroke-width="2" class="x"></svg>'), /strokeWidth="2"/);
  assert.match(camelCaseSvg('<svg stroke-width="2" class="x"></svg>'), /className="x"/);
});

test('ICO encoder writes a PNG-in-ICO directory for 16, 32, and 48', () => {
  const png = (tag) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, tag]);
  const ico = encodeIco([
    { width: 16, height: 16, png: png(16) },
    { width: 32, height: 32, png: png(32) },
    { width: 48, height: 48, png: png(48) },
  ]);
  const parsed = parseIco(ico);
  assert.equal(parsed.reserved, 0);
  assert.equal(parsed.type, 1);
  assert.equal(parsed.count, 3);
  assert.deepEqual(parsed.images.map((img) => img.width), [16, 32, 48]);
  for (const img of parsed.images) {
    assert.equal(img.planes, 1);
    assert.equal(img.bitCount, 32);
    assert.equal(img.png[0], 0x89);
    assert.equal(img.png[1], 0x50);
    assert.equal(img.offset >= 6 + 16 * 3, true);
  }
  assert.equal(ico[0], 0);
  assert.equal(ico[1], 0);
  assert.equal(ico[2], 1);
  assert.equal(ico[3], 0);
});

test('ZIP store writes local headers, CRC32, and readable entries', () => {
  assert.equal(crc32('123456789'), 0xcbf43926);
  const zip = zipStore([
    { name: 'svg/home.svg', data: '<svg></svg>' },
    { name: 'README.txt', data: 'hello pack' },
  ], { date: new Date('2026-01-02T03:04:06Z') });
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  const entries = listEntries(zip);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'svg/home.svg');
  assert.equal(entries[0].method, 0);
  assert.equal(entries[0].crc, crc32('<svg></svg>'));
  assert.equal(Buffer.from(entries[0].data).toString('utf8'), '<svg></svg>');
  assert.equal(entries[1].name, 'README.txt');
  const eocd = zip.length - 22;
  assert.equal(zip[eocd], 0x50);
  assert.equal(zip[eocd + 1], 0x4b);
  assert.equal(zip[eocd + 2], 0x05);
  assert.equal(zip[eocd + 3], 0x06);
});

test('sprite builder unique-ifies ids, escapes, and deduplicates identical SVGs', () => {
  const home = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#18181b"><path d="M0 0h24v24H0z"/></svg>';
  const sprite = buildSprite([
    { name: 'Home', svg: home },
    { name: 'Home', svg: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>' },
    { name: 'Home copy', svg: home },
    { name: 'A&B <icon>', svg: '<svg viewBox="0 0 8 8"><rect width="8" height="8"/></svg>' },
  ]);
  assert.equal(sprite.count, 3);
  assert.match(sprite.svg, /<symbol id="icon-home"/);
  assert.match(sprite.svg, /<symbol id="icon-home-2"/);
  assert.match(sprite.svg, /id="icon-a-b-icon"/);
  assert.equal(sprite.symbols.filter((s) => s.duplicate).length, 1);
  assert.match(sprite.snippet, /<use href="#icon-home"><\/use>/);
  assert.equal(escapeXml('A&B<"'), 'A&amp;B&lt;&quot;');
  const used = new Set(['icon-star']);
  assert.equal(uniqueId('Star', used), 'icon-star-2');
});

test('figma and branded packs contain named SVG folders and a manifest', async () => {
  const items = [
    { name: 'Home', svg: builtinSvg({ w: 576, h: 512, path: 'M0 0h10v10H0z' }, { fill: '#18181b' }) },
    { name: 'Home', svg: builtinSvg({ w: 24, h: 24, path: 'M1 1h2v2H1z' }, { fill: '#18181b' }) },
  ];
  const figma = figmaPack(items, { optimize: true });
  const figmaEntries = listEntries(figma.zip).map((e) => e.name);
  assert.ok(figmaEntries.includes('24/home.svg'));
  assert.ok(figmaEntries.includes('48/home.svg'));
  assert.ok(figmaEntries.includes('24/home-2.svg'));
  assert.ok(figmaEntries.includes('README.txt'));
  const branded = await brandedPack(items, { optimize: true, png: false, color: '#18181b' });
  const names = listEntries(branded.zip).map((e) => e.name);
  assert.ok(names.includes('svg/home.svg'));
  assert.ok(names.includes('manifest.json'));
  assert.ok(names.includes('README.txt'));
  assert.equal(branded.manifest.items.length, 2);
});

test('icon-paths.json covers every built-in icon on the page', () => {
  const html = read('index.html');
  const start = html.indexOf('// BEGIN BUILT-IN ICONS');
  const block = html.slice(start, html.indexOf('// END BUILT-IN ICONS', start));
  const classes = [...block.matchAll(/\{class:"([^"]+)",name:"([^"]+)"/g)].map((m) => m[1]);
  const doc = JSON.parse(read('data/icon-paths.json'));
  assert.equal(doc.version, '6.5.1');
  assert.equal(doc.icons.length, classes.length);
  assert.deepEqual(doc.icons.map((i) => i.class), classes);
  for (const icon of doc.icons) {
    assert.ok(icon.w > 0 && icon.h > 0, icon.class);
    assert.match(icon.path, /^M[\d .,\-a-zA-Z]+$/, icon.class);
  }
  const home = doc.icons.find((i) => i.class === 'fa-solid fa-home');
  assert.ok(home);
  const svg = builtinSvg(home, { fill: '#6366f1' });
  assert.match(svg, /viewBox="0 0 576 512"/);
  assert.match(svg, /fill="#6366f1"/);
});

test('Pro Export Studio is gated and free copy/download stays open', () => {
  const home = read('index.html');
  assert.match(home, /id="export-studio-modal"/);
  assert.match(home, /Pro Export Studio/);
  assert.match(home, /function requireStudio\(\) \{\s*if \(!currentUser\) \{ showAuthModal\(\); return false; \}\s*if \(!isPro\(\)\) \{ showProModal\(\); return false; \}/);
  assert.match(home, /Export · Pro/);
  assert.match(home, /id="export-studio-btn"/);
  assert.match(home, /<script src="\/svg-optimize\.js"><\/script>/);
  assert.match(home, /<script src="\/export-formats\.js"><\/script>/);
  assert.match(home, /<script src="\/zip-store\.js"><\/script>/);
  assert.match(home, /<script src="\/favicon-bundle\.js"><\/script>/);
  assert.match(home, /<script src="\/emoji-pack\.js"><\/script>/);
  assert.match(home, /<script src="\/animated-micro-icons\.js"><\/script>/);
  assert.match(home, /<script src="\/brand-kit\.js"><\/script>/);
  assert.match(home, /<script src="\/variant-generator\.js"><\/script>/);
  assert.match(home, /<script src="\/sprite-pack\.js"><\/script>/);
  assert.match(home, /<script src="\/pro-studio\.js"><\/script>/);
  assert.match(home, /Download App Icon Bundle/);
  assert.match(home, /downloadEmojiPack\('slack'\)/);
  assert.match(home, /downloadPackEmojiPack\('all'\)/);
  assert.match(home, /id="studio-emoji-prefix"/);
  assert.match(home, /id="studio-pack-emoji-prefix"/);
  assert.match(home, /id="studio-anim-preset"/);
  assert.match(home, /Copy Animated SVG/);
  assert.match(home, /id="studio-variant-grid"/);
  assert.match(home, /Download All Variants ZIP/);
  assert.match(home, /id="studio-export-current-color"/);
  assert.match(home, /ProStudio.downloadFormat\('tsx'\)/);
  assert.match(home, /ProStudio.downloadFormat\('svelte'\)/);
  assert.match(home, /fetch\('\/data\/icon-paths\.json'\)/);
  const actions = home.slice(home.indexOf('function appendResultActions'), home.indexOf('async function saveGeneratedItem'));
  assert.match(actions, /FileDownload\.downloadSvg/);
  assert.match(actions, /FileDownload\.downloadPng/);
  assert.equal(/requirePro|showProModal/.test(actions.replace(/saveGeneratedItem\(svg, name, kind\)/, '')), false);
  const vercel = JSON.parse(read('vercel.json'));
  const blocked = (vercel.routes || []).map((r) => r.src).join(' ');
  assert.equal(blocked.includes('/data'), false);
  assert.equal(read('.vercelignore').includes('data'), false);
  const apiFiles = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else apiFiles.push(full);
    }
  };
  walk(path.join(ROOT, 'api'));
  assert.ok(apiFiles.length <= 12, 'api has ' + apiFiles.length + ' files');
});

const ILLUSTRATOR = `<?xml version="1.0" encoding="iso-8859-1"?>
<!-- Generator: Adobe Illustrator -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
	<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">
	<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">
]>
<svg version="1.1" id="Layer_2" xmlns:x="&ns_extend;" xmlns:i="&ns_ai;" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128">
	<g i:extraneous="self"><path fill="#FFFFFF" d="M17.3,29.7c-1.2,1.2-1.3,3.1,0.1,4.2z"/></g>
	<i:aipgf><![CDATA[abc]]></i:aipgf>
</svg>`;

const INKSCAPE_META = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://www.w3.org/2000/svg" width="700" height="500">
  <metadata id="metadata13">
    <rdf:RDF>
      <cc:Work rdf:about="">
        <dc:format>image/svg+xml</dc:format>
      </cc:Work>
    </rdf:RDF>
  </metadata>
  <path style="fill:#e41e20" d="M 700,0 0,0 l 0,500 700,0 z"/>
</svg>`;

const GRADIENT_EMOJI = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128">
  <defs>
    <radialGradient id="radial-gradient"><stop offset=".5" stop-color="#fde030"/></radialGradient>
  </defs>
  <path id="face" class="emoji-face" style="fill: url(#radial-gradient); stroke-width: 0;" d="M10 10h20v20H10z"/>
</svg>`;

test('optimizer strips Illustrator DOCTYPE subsets and nested metadata trees', () => {
  const illustrator = optimizeSvg(ILLUSTRATOR);
  assert.equal(illustrator.svg.includes('<!DOCTYPE'), false);
  assert.equal(illustrator.svg.includes('<!ENTITY'), false);
  assert.equal(illustrator.svg.includes('<?xml'), false);
  assert.equal(illustrator.svg.includes('i:aipgf'), false);
  assert.equal(isWellFormedSvg(illustrator.svg), true);
  const meta = optimizeSvg(INKSCAPE_META);
  assert.equal(meta.svg.includes('metadata'), false);
  assert.equal(meta.svg.includes('cc:Work'), false);
  assert.equal(meta.svg.includes('rdf:RDF'), false);
  assert.equal(isWellFormedSvg(meta.svg), true);
  const guarded = optimizeSvg('<svg viewBox="0 0 8 8"><style>.a{fill:#12345678}</style><path id="face.123456" d="M.7.2h1"/></svg>');
  assert.match(guarded.svg, /id="face.123456"/);
  assert.match(guarded.svg, /#12345678/);
});

test('sprite sheets keep emoji namespaces and prefix internal ids', () => {
  const sprite = buildSprite([
    { name: 'Rocket', svg: ILLUSTRATOR },
    { name: 'Grin', svg: GRADIENT_EMOJI },
    { name: 'Grin copy', svg: GRADIENT_EMOJI.replace('emoji-face', 'emoji-face-2') },
  ]);
  assert.equal(isWellFormedSvg(sprite.svg), true);
  assert.match(sprite.svg, /xmlns:xlink="http:\/\/www.w3.org\/1999\/xlink"/);
  assert.equal(sprite.svg.includes('id="radial-gradient"'), false);
  assert.match(sprite.svg, /id="icon-grin-radial-gradient"/);
  assert.match(sprite.svg, /url\(#icon-grin-radial-gradient\)/);
  assert.match(sprite.svg, /id="icon-grin-copy-radial-gradient"/);
  assert.equal((sprite.svg.match(/id="icon-grin-radial-gradient"/g) || []).length, 1);
  const flags = buildSprite([
    { name: 'AU', svg: '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><polygon id="Star7"/><use id="αCrucis" xlink:href="#Star7"/><use id="βCrucis" xlink:href="#Star7"/></svg>' },
  ]);
  const flagIds = [...flags.svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(flagIds).size, flagIds.length);
  assert.match(flags.svg, /xlink:href="#icon-au-Star7"/);
});

test('JSX and Vue exports strip prologs and emit valid React attributes', () => {
  const jsx = toJsx(GRADIENT_EMOJI + ILLUSTRATOR, 'Grin Face');
  assert.equal(jsx.includes('<?xml'), false);
  assert.equal(jsx.includes('<!DOCTYPE'), false);
  assert.match(jsx, /className="emoji-face"/);
  assert.match(jsx, /style=\{\{\s*fill: "url\(#radial-gradient\)", strokeWidth: "0"\s*\}\}/);
  assert.equal(/style="/.test(jsx), false);
  const vue = toVue(ILLUSTRATOR);
  assert.equal(vue.includes('<?xml'), false);
  assert.equal(vue.includes('<!DOCTYPE'), false);
  assert.equal(vue.includes('<!ENTITY'), false);
  assert.match(vue, /<template>\n  <svg /);
  const dirty = toJsx('<svg onclick="alert(1)"><script>alert(1)<\/script><path d="M0 0h8v8H0z"/></svg>', 'Dirty');
  assert.equal(/script|onclick/i.test(dirty), false);
});

test('studio sanitizer strips scripts, handlers, javascript URLs, and foreignObject', () => {
  const dirty = '<svg onclick="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)"></a><foreignObject><div>x</div></foreignObject><path d="M0 0"/></svg>';
  const clean = sanitizeSvgMarkup(dirty);
  assert.equal(/script|onclick|javascript:|foreignObject/i.test(clean), false);
  assert.match(clean, /<path d="M0 0"\/>/);
  const home = read('index.html');
  assert.match(home, /sanitizeLibraryResult\(item\.svg\)/);
});

test('WCAG contrast readout uses relative luminance', () => {
  assert.equal(parseHex('#fff').hex, '#ffffff');
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(wcagLabel(21), 'AAA');
  assert.equal(wcagLabel(4.5), 'AA');
  assert.equal(wcagLabel(3), 'AA large');
  assert.equal(wcagLabel(2.9), 'Fail');
  const report = contrastReport('<svg fill="#18181b"><path d="M0 0"/></svg>', '#ffffff');
  assert.equal(report.applicable, true);
  assert.ok(report.ratio > 10);
  const multi = contrastReport('<svg><path fill="#000"/><path fill="#f00"/></svg>', '#ffffff');
  assert.equal(multi.applicable, false);
});
