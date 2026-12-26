const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const BrandKit = require('../brand-kit');

test('Brand Kit parses strict hex colors and rejects unsafe values', () => {
  assert.equal(BrandKit.parseHex('#6366F1'), '#6366f1');
  assert.equal(BrandKit.parseHex('22c55e'), '#22c55e');
  assert.equal(BrandKit.parseHex('#0af'), '#00aaff');
  assert.equal(BrandKit.parseHex('javascript:alert(1)'), null);
  assert.equal(BrandKit.parseHex('#fff" onclick="alert(1)'), null);
  assert.equal(BrandKit.parseHex('rgb(1,2,3)'), null);
  assert.equal(BrandKit.parseHex('#12345'), null);
  assert.equal(BrandKit.isValidHex('#18181b'), true);
  assert.equal(BrandKit.isValidHex('red'), false);
});

test('swatches are validated, deduped, and capped at four', () => {
  const ok = BrandKit.validateSwatches(['#22c55e', '0ea5e9', '#22C55E', '#f43f5e']);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.swatches, ['#22c55e', '#0ea5e9', '#f43f5e']);
  const bad = BrandKit.validateSwatches(['#22c55e', 'not-a-color']);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /hex/);
  const tooMany = BrandKit.validateSwatches(['#111111', '#222222', '#333333', '#444444', '#555555']);
  assert.equal(tooMany.ok, false);
  assert.deepEqual(BrandKit.normalizeSwatches(['#111111', '#222222', '#333333', '#444444', '#555555']), [
    '#111111', '#222222', '#333333', '#444444',
  ]);
});

test('stroke weight clamps to 0.5–4 and style lock defaults stay in range', () => {
  assert.equal(BrandKit.clampStrokeWeight(1.25), 1.25);
  assert.equal(BrandKit.clampStrokeWeight(2), 2);
  assert.equal(BrandKit.clampStrokeWeight(2.75), 2.75);
  assert.equal(BrandKit.clampStrokeWeight(0.1), 0.5);
  assert.equal(BrandKit.clampStrokeWeight(9), 4);
  assert.equal(BrandKit.clampStrokeWeight('nope'), BrandKit.DEFAULT_STROKE);
  assert.equal(BrandKit.STROKE_PRESETS.thin, 1.25);
  assert.equal(BrandKit.STROKE_PRESETS.regular, 2);
  assert.equal(BrandKit.STROKE_PRESETS.bold, 2.75);
  assert.equal(BrandKit.normalizeVisualStyle('PIXEL'), 'pixel');
  assert.equal(BrandKit.normalizeVisualStyle('match'), 'outline');
});

test('extended Brand Kit persists in localStorage scoped per user', () => {
  const storage = BrandKit.memoryStorage();
  const kit = BrandKit.normalizeKit({
    color: '#4f46e5',
    background: 'white',
    swatches: ['#22c55e', '#f97316'],
    strokeWeight: 2.75,
    visualStyle: 'duotone',
    styleLock: true,
  });
  BrandKit.writeExtended(kit, 'user-a', storage);
  BrandKit.writeExtended(BrandKit.normalizeKit({ color: '#111111', styleLock: false }), 'user-b', storage);
  const loadedA = BrandKit.loadKit({ color: '#4f46e5', background: 'white' }, 'user-a', storage);
  const loadedB = BrandKit.loadKit({ color: '#111111', background: 'black' }, 'user-b', storage);
  assert.equal(BrandKit.storageKey('user-a'), 'getemojicon-brand-kit:user-a');
  assert.deepEqual(loadedA.swatches, ['#22c55e', '#f97316']);
  assert.equal(loadedA.strokeWeight, 2.75);
  assert.equal(loadedA.visualStyle, 'duotone');
  assert.equal(loadedA.styleLock, true);
  assert.equal(loadedA.color, '#4f46e5');
  assert.equal(loadedB.styleLock, false);
  assert.equal(loadedB.color, '#111111');
  const anon = BrandKit.readExtended('', storage);
  assert.equal(anon, null);
  const throwing = {
    getItem() { return null; },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  const survived = BrandKit.writeExtended(kit, 'user-a', throwing);
  assert.equal(survived.color, '#4f46e5');
  assert.equal(survived.styleLock, true);
});

test('Style Lock helper builds auto-apply defaults and generation guidance', () => {
  const kit = BrandKit.normalizeKit({
    color: '#6366f1',
    background: 'black',
    swatches: ['#22c55e', '#f59e0b'],
    strokeWeight: 1.25,
    visualStyle: 'hand-drawn',
    styleLock: true,
  });
  const defaults = BrandKit.autoApplyDefaults(kit);
  assert.equal(defaults.active, true);
  assert.equal(defaults.color, '#6366f1');
  assert.equal(defaults.background, 'black');
  assert.equal(defaults.strokeWeight, 1.25);
  assert.equal(defaults.visualStyle, 'hand-drawn');
  assert.equal(defaults.accentColor, '#22c55e');
  assert.equal(defaults.bundleBackground, 'brand-kit');
  assert.deepEqual(BrandKit.palette(kit), ['#6366f1', '#22c55e', '#f59e0b']);
  assert.equal(BrandKit.accentColor({ color: '#6366f1', swatches: [] }), '#6366f1');
  const guidance = BrandKit.generationGuidance(kit);
  assert.match(guidance, /#6366f1/);
  assert.match(guidance, /#22c55e/);
  assert.match(guidance, /stroke 1.25/);
  assert.match(guidance, /style hand-drawn/);
  assert.equal(BrandKit.generationGuidance({ ...kit, styleLock: false }), '');
  const appended = BrandKit.appendGuidance('coffee cup', kit, 400);
  assert.match(appended, /^coffee cup Brand kit:/);
  const tight = BrandKit.appendGuidance('x'.repeat(390), kit, 400);
  assert.equal(tight.length <= 400, true);
  assert.match(tight, /Brand kit:/);
});

test('Brand Kit UI is Pro gated and wired into studio defaults', () => {
  const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(home, /<script src="\/brand-kit\.js"><\/script>/);
  assert.match(home, /id="brand-swatch-list"/);
  assert.match(home, /id="brand-style-lock"/);
  assert.match(home, /Style Lock \/ Auto-apply Brand Kit/);
  assert.match(home, /Style Lock Active/);
  assert.match(home, /function disableStyleLock\(\)/);
  assert.match(home, /id="svg-studio-brand-swatches"/);
  assert.match(home, /id="studio-variant-brand-swatches"/);
  assert.match(home, /BrandKit\.appendGuidance\(prompt, brandKit, 400\)/);
  assert.match(home, /function persistBrandKitLocal\(kit\) \{\s*if \(!window\.BrandKit\) return;\s*try \{\s*BrandKit\.writeExtended\(kit, brandUserId\(\)\);/);
  assert.match(home, /event === 'SIGNED_OUT'[\s\S]*brandKit = null;\s*if \(typeof paintStyleLockBadges === 'function'\) paintStyleLockBadges\(\);/);
  assert.match(home, /function requirePro\(\)/);
  assert.match(home, /function requireStudio\(\)/);
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.match(sw, /getemojicon-static-v8/);
  assert.match(sw, /\/brand-kit\.js/);
});
