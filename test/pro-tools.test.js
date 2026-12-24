const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { hashToken, bearerToken } = require('../api/lib/keys');
const { filterByName, iconItems } = require('../api/lib/catalog');
const { handleLibrary, activePro } = require('../api/library');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}

test('API token hash is sha256 and bearer is parsed', () => {
  assert.equal(hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(bearerToken('Bearer gk_abc'), 'gk_abc');
  assert.equal(bearerToken(''), '');
});

test('catalog search finds Home and caps nothing for a short list', () => {
  const result = filterByName(iconItems(), 'home');
  assert.ok(result.items.some((item) => item.value === 'fa-solid fa-home'));
  assert.equal(result.truncated, false);
});

test('library route rejects a missing key and serves a Pro catalog', async () => {
  const missing = mockRes();
  await handleLibrary({ method: 'GET', headers: {}, query: {} }, missing, {});
  assert.equal(missing.statusCode, 401);

  const denied = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_nope' }, query: { type: 'icons', q: 'star' } },
    denied,
    { lookup: async () => ({ userId: 'u', activePro: false }) },
  );
  assert.equal(denied.statusCode, 403);

  const ok = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_yes' }, query: { type: 'icons', q: 'star' } },
    ok,
    { lookup: async () => ({ userId: 'u', activePro: true, client: null }) },
  );
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.type, 'icons');
  assert.ok(ok.body.items.some((item) => item.name === 'Star'));
});

test('expired monthly Pro is not active', () => {
  assert.equal(activePro({ tier: 'pro_lifetime' }), true);
  assert.equal(activePro({ tier: 'pro_monthly', tier_expires_at: '2000-01-01T00:00:00Z' }), false);
  assert.equal(activePro({ tier: 'pro_annual', tier_expires_at: '2000-01-01T00:00:00Z' }), false);
  assert.equal(activePro({ tier: 'pro_annual', tier_expires_at: '2999-01-01T00:00:00Z' }), true);
  assert.equal(activePro({ tier: 'free' }), false);
});

test('account plan no longer calls the text export a ZIP', () => {
  const home = fs.readFileSync('index.html', 'utf8');
  const pro = fs.readFileSync('emojicon-pro.html', 'utf8');
  assert.equal(home.includes('Bulk export as ZIP'), false);
  assert.match(home, /Favorites export \(text file\)/);
  assert.match(home, /id="pro-tools-modal"/);
  assert.match(pro, /Brand Kit/);
  assert.match(pro, /Team collection/);
  assert.match(pro, /API access/);
  assert.equal(pro.includes('7-day'), false);
  assert.equal(pro.includes('money-back'), false);
  assert.equal(pro.includes('$149'), false);
});
