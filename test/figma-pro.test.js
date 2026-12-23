// PR C: Pro Figma cloud sync, named Components with in-place swap, and
// browser-to-Figma SVG drag-and-drop.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const { handleLibrary, corsOrigin } = require('../api/library');
const { sanitizedSvg, savedItem, packItem, teamItem } = require('../lib/library-cloud');
const DragDrop = require('../drag-drop');
const { sanitizeLibrarySvg } = require('../svg-sanitize');
const { dragItem } = require('../saved-library');
const IconPackUi = require('../icon-pack-ui');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

const SAFE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/></svg>';
const DIRTY_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)"><script>alert(1)</script><circle cx="12" cy="12" r="6"/></svg>';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    ended: false,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { this.ended = true; return this; },
  };
}

function memoryClient({ saved = [], teams = [], members = [], items = [] } = {}) {
  return {
    from(table) {
      const state = { table, filters: [], inFilter: null };
      const chain = {
        select() { return chain; },
        eq(col, val) { state.filters.push([col, val]); return chain; },
        in(col, vals) { state.inFilter = [col, vals]; return chain; },
        then(resolve) {
          resolve(result());
        },
      };
      function result() {
        if (table === 'saved_icons') {
          const user = (state.filters.find((f) => f[0] === 'user_id') || [])[1];
          return { data: saved.filter((row) => !user || row.user_id === user), error: null };
        }
        if (table === 'team_members') {
          const user = (state.filters.find((f) => f[0] === 'user_id') || [])[1];
          return { data: members.filter((row) => !user || row.user_id === user), error: null };
        }
        if (table === 'team_items') {
          const ids = state.inFilter ? state.inFilter[1] : teams;
          return { data: items.filter((row) => ids.includes(row.team_id)), error: null };
        }
        return { data: [], error: null };
      }
      chain.maybeSingle = async () => result();
      return chain;
    },
  };
}

test('library CORS answers Figma null origin and preflight without a key', async () => {
  assert.equal(corsOrigin({ headers: { origin: 'null' } }), 'null');
  assert.equal(corsOrigin({ headers: {} }), '*');
  const preflight = mockRes();
  await handleLibrary({ method: 'OPTIONS', headers: { origin: 'null' }, query: {} }, preflight, {});
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers['Access-Control-Allow-Origin'], 'null');
  assert.match(preflight.headers['Access-Control-Allow-Headers'], /Authorization/);
  assert.match(preflight.headers['Access-Control-Allow-Methods'], /GET/);
});

test('library cloud types stay Pro-only and reject a missing or free key', async () => {
  const missing = mockRes();
  await handleLibrary({ method: 'GET', headers: { origin: 'null' }, query: { type: 'cloud' } }, missing, {});
  assert.equal(missing.statusCode, 401);
  assert.equal(missing.headers['Access-Control-Allow-Origin'], 'null');

  const denied = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_free', origin: 'null' }, query: { type: 'saved' } },
    denied,
    { lookup: async () => ({ userId: 'u', activePro: false, client: memoryClient() }) },
  );
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.body.error, 'Pro API key required.');
});

test('saved, packs, and team payloads drop unsafe SVG and keep clean shapes', async () => {
  const client = memoryClient({
    saved: [
      { id: '1', user_id: 'u', name: 'Cat', svg: SAFE_SVG, kind: 'icon' },
      { id: '2', user_id: 'u', name: 'Sun', svg: SAFE_SVG, kind: 'emoji' },
      { id: '3', user_id: 'u', name: 'Bad', svg: DIRTY_SVG, kind: 'icon' },
    ],
    members: [{ team_id: 't1', user_id: 'u' }],
    items: [
      { id: 'ti1', team_id: 't1', item_key: 'svg:1', item_type: 'svg', name: 'Team cat', svg: SAFE_SVG },
      { id: 'ti2', team_id: 't1', item_key: 'fa-solid fa-star', item_type: 'icon', name: 'Star' },
      { id: 'ti3', team_id: 't1', item_key: 'svg:bad', item_type: 'svg', name: 'Bad team', svg: DIRTY_SVG },
    ],
  });
  const lookup = async () => ({ userId: 'u', activePro: true, client });

  const saved = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_pro' }, query: { type: 'saved' } },
    saved,
    { lookup },
  );
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.body.items.map((item) => item.name).sort(), ['Bad', 'Cat', 'Sun']);
  for (const item of saved.body.items) {
    assert.equal(item.svg.includes('script'), false);
    assert.equal(/onload|javascript:/i.test(item.svg), false);
    assert.match(item.svg, /<circle\b/);
  }

  const packs = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_pro' }, query: { type: 'packs' } },
    packs,
    { lookup },
  );
  assert.deepEqual(packs.body.items.map((item) => item.name).sort(), ['Bad', 'Cat']);
  assert.equal(packs.body.items.every((item) => item.source === 'pack'), true);

  const team = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_pro' }, query: { type: 'team' } },
    team,
    { lookup },
  );
  assert.equal(team.body.items.some((item) => item.name === 'Star' && item.value === 'fa-solid fa-star'), true);
  const teamSvg = team.body.items.find((item) => item.name === 'Team cat');
  assert.match(teamSvg.svg, /<circle\b/);
  const dirtyTeam = team.body.items.find((item) => item.name === 'Bad team');
  assert.equal(dirtyTeam.svg.includes('<script'), false);

  const cloud = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_pro', origin: 'null' }, query: { type: 'cloud' } },
    cloud,
    { lookup },
  );
  assert.equal(cloud.statusCode, 200);
  assert.equal(cloud.body.saved.length, 3);
  assert.equal(cloud.body.packs.length, 2);
  assert.equal(cloud.body.team.length, 3);
  assert.equal(cloud.headers['Access-Control-Allow-Origin'], 'null');
});

test('cloud helpers refuse empty sanitizer output and keep built-in team keys', () => {
  assert.equal(sanitizedSvg('<script>alert(1)</script>'), '');
  assert.equal(savedItem({ name: 'Nope', svg: 'not-svg' }), null);
  assert.equal(packItem({ name: 'Sun', svg: SAFE_SVG, kind: 'emoji' }), null);
  assert.equal(teamItem({ item_type: 'icon', item_key: 'fa-solid fa-home', name: 'Home' }).value, 'fa-solid fa-home');
  const cleaned = sanitizeLibrarySvg(DIRTY_SVG);
  assert.equal(cleaned.ok, true);
  assert.equal(cleaned.svg.includes('script'), false);
});

function runPlugin(extra = {}) {
  const added = [];
  const notices = [];
  const posted = [];
  const store = extra.store || {};
  let seq = 0;
  const page = {
    id: '0:1',
    type: 'PAGE',
    selection: [],
    children: [],
    appendChild(node) {
      node.parent = page;
      node.removed = false;
      if (!page.children.includes(node)) page.children.push(node);
      added.push(node);
    },
    insertChild(index, node) {
      node.parent = page;
      node.removed = false;
      page.children.splice(index, 0, node);
      added.push(node);
    },
  };
  function makeNode(svg) {
    const vb = String(svg).match(/viewBox="0 0 (\d+) (\d+)"/);
    const node = {
      id: '1:' + (++seq),
      type: 'FRAME',
      svg,
      parent: null,
      removed: false,
      children: [],
      width: vb ? Number(vb[1]) : 24,
      height: vb ? Number(vb[2]) : 24,
      x: 0,
      y: 0,
      name: '',
      rescale(k) { this.width *= k; this.height *= k; },
      resize(w, h) { this.width = w; this.height = h; },
      appendChild(child) {
        child.parent = node;
        node.children.push(child);
      },
      remove() {
        this.removed = true;
        if (this.parent && this.parent.children) {
          this.parent.children = this.parent.children.filter((child) => child !== this);
        }
        this.parent = null;
      },
    };
    return node;
  }
  const figma = {
    showUI() {},
    ui: { postMessage(msg) { posted.push(msg); } },
    viewport: { center: { x: 500, y: 300 }, bounds: { x: 100, y: 0, width: 800, height: 600 } },
    currentPage: page,
    notify(text, opts) { notices.push([text, opts]); },
    closePlugin() {},
    getNodeById() {
      throw new Error('Cannot call with documentAccess: dynamic-page. Use figma.getNodeByIdAsync() instead.');
    },
    createNodeFromSvg(svg) { return makeNode(svg); },
    createComponentFromNode(node) {
      node.type = 'COMPONENT';
      node.createInstance = function () {
        const inst = makeNode(node.svg);
        inst.type = 'INSTANCE';
        inst.mainComponent = node;
        return inst;
      };
      return node;
    },
    async loadFontAsync() {},
    createText() {
      return { id: '1:' + (++seq), type: 'TEXT', width: 30, height: 58, parent: null, removed: false };
    },
    clientStorage: {
      async getAsync(key) { return store[key]; },
      async setAsync(key, value) { store[key] = value; },
      async deleteAsync(key) { delete store[key]; },
    },
    on() {},
  };
  const sandbox = {
    figma,
    __html__: '<p></p>',
    fetch: extra.fetch || (async () => ({ ok: false, json: async () => ({}) })),
    console,
  };
  vm.runInNewContext(read('figma-plugin/code.js'), sandbox);
  return { figma, added, notices, posted, page, store, sandbox };
}

test('plugin stores, loads, and clears a Pro API key and keeps Free inserts working', async () => {
  const plugin = runPlugin();
  await plugin.figma.ui.onmessage({ type: 'insert-svg', name: 'House', svg: SAFE_SVG });
  assert.equal(plugin.added[0].name, 'House');
  assert.equal(plugin.added[0].type, 'FRAME');

  await plugin.figma.ui.onmessage({ type: 'save-key', key: 'gk_pro' });
  assert.equal(plugin.store.proApiKey, 'gk_pro');
  await plugin.figma.ui.onmessage({ type: 'load-key' });
  assert.equal(plugin.posted.at(-1).type, 'stored-key');
  assert.equal(plugin.posted.at(-1).key, 'gk_pro');

  await plugin.figma.ui.onmessage({ type: 'insert-component', name: 'Cat', svg: SAFE_SVG });
  assert.equal(plugin.notices.at(-1)[1].error, true);
  assert.match(plugin.notices.at(-1)[0], /Pro API key required/);

  await plugin.figma.ui.onmessage({ type: 'clear-key' });
  assert.equal('proApiKey' in plugin.store, false);
});

test('a verified Pro key unlocks named Components and in-place swap', async () => {
  const plugin = runPlugin({
    fetch: async (url, init) => {
      assert.match(String(url), /^https:\/\/www\.getemojicon\.com\/api\/library/);
      assert.equal(init.headers.Authorization, 'Bearer gk_pro');
      return { ok: true };
    },
  });
  await plugin.figma.ui.onmessage({ type: 'save-key', key: 'gk_pro' });
  await plugin.figma.ui.onmessage({ type: 'unlock-pro', key: 'gk_pro' });
  assert.equal(plugin.posted.at(-1).type, 'pro-unlocked');

  await plugin.figma.ui.onmessage({ type: 'insert-component', name: '  Cat   face ', svg: DIRTY_SVG });
  const component = plugin.added.at(-1);
  assert.equal(component.type, 'COMPONENT');
  assert.equal(component.name, 'Cat face');
  assert.equal(component.svg.includes('script'), false);
  assert.equal(/onload|javascript:/i.test(component.svg), false);

  component.x = 40;
  component.y = 80;
  component.resize(32, 32);
  plugin.page.selection = [component];
  const next = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40"/></svg>';
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Box', svg: next });
  assert.equal(component.name, 'Box');
  assert.equal(component.width, 32);
  assert.equal(component.height, 32);
  assert.equal(plugin.page.selection[0], component);

  const frame = plugin.figma.createNodeFromSvg(SAFE_SVG);
  frame.type = 'FRAME';
  frame.x = 12;
  frame.y = 18;
  frame.resize(20, 20);
  plugin.page.appendChild(frame);
  plugin.page.selection = [frame];
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Star', svg: SAFE_SVG });
  const swapped = plugin.page.selection[0];
  assert.equal(swapped.type, 'COMPONENT');
  assert.equal(swapped.name, 'Star');
  assert.equal(swapped.x, 12);
  assert.equal(swapped.y, 18);
  assert.equal(swapped.width, 20);
  assert.equal(swapped.height, 20);
  assert.equal(frame.removed, true);
});

test('plugin UI, manifest, and docs describe Pro sync, Components, and sanitized cloud SVG', () => {
  const manifest = JSON.parse(read('figma-plugin/manifest.json'));
  assert.ok(manifest.networkAccess.allowedDomains.includes('https://www.getemojicon.com'));
  const ui = read('figma-plugin/ui.html');
  assert.match(ui, /Save key/);
  assert.match(ui, /Sync library/);
  assert.match(ui, /Disconnect/);
  assert.match(ui, /insert-component/);
  assert.match(ui, /swap-selection/);
  assert.match(ui, /sanitizeLibrarySvg/);
  assert.match(ui, /https:\/\/www\.getemojicon\.com/);
  assert.equal(ui.includes('/*ICONS*/'), false);
  const code = read('figma-plugin/code.js');
  assert.match(code, /figma\.clientStorage/);
  assert.match(code, /createComponentFromNode/);
  assert.match(code, /sanitizeCloudSvg/);
  const docs = read('figma-plugin-emojicon.html');
  assert.match(docs, /Cloud sync/);
  assert.match(docs, /Named Components/);
  assert.match(docs, /Drag and drop/);
  assert.match(docs, /\$5 a month or \$39 lifetime/);
});

test('Figma drag payloads are Pro-only and strip scripts, handlers, and javascript links', () => {
  const payload = DragDrop.makePayload({ kind: 'svg', id: 'abc', name: 'Rocket', svg: SAFE_SVG });
  assert.equal(DragDrop.figmaDragPayload(payload, { pro: false, svg: SAFE_SVG }), null);
  const pack = DragDrop.figmaDragPayload(payload, { pro: true, svg: DIRTY_SVG, name: 'Rocket' });
  assert.ok(pack);
  assert.equal(pack.svg.includes('script'), false);
  assert.equal(/onload|javascript:/i.test(pack.svg), false);
  assert.match(pack.svg, /<circle\b/);
  assert.equal(DragDrop.sanitizeDragSvg(DIRTY_SVG).includes('<script'), false);

  const store = {};
  const transfer = {
    data: store,
    items: { add() {} },
    setData(type, value) { store[type] = value; },
  };
  assert.equal(DragDrop.applyFigmaTransfer(transfer, payload, { pro: false, svg: SAFE_SVG }), null);
  assert.equal(store[DragDrop.FIGMA_SVG_TYPE], undefined);
  DragDrop.applyFigmaTransfer(transfer, payload, { pro: true, svg: SAFE_SVG, name: 'Rocket' });
  assert.match(store[DragDrop.FIGMA_SVG_TYPE], /<svg\b/);
  assert.match(store[DragDrop.FIGMA_HTML_TYPE], /<svg\b/);

  const home = read('index.html');
  assert.match(home, /if \(isPro\(\)\) \{/);
  assert.match(home, /DragDrop\.applyFigmaTransfer/);
  assert.match(home, /Pro: drop onto the Figma canvas/);
  assert.match(home, /id="drop-figma-hint"/);
  assert.match(home, /SavedLibrary\.dragItem/);
  assert.match(home, /IconPackUi\.dragItem/);
  assert.equal(DragDrop.plainText(payload), SAFE_SVG);
  assert.deepEqual(dragItem({ id: 'abc', name: 'Rocket', svg: SAFE_SVG }).id, 'abc');
  assert.equal(IconPackUi.dragItem({ name: 'Pack star', svg: SAFE_SVG }, 0).kind, 'svg');
});

test('Free drag payloads stay the same and the Hobby function count stays at 11', () => {
  const emoji = DragDrop.makePayload({ kind: 'emoji', key: '🇨🇦', name: 'Flag: Canada' });
  assert.equal(DragDrop.plainText(emoji), '🇨🇦');
  const icon = DragDrop.makePayload({ kind: 'icon', key: 'fa-solid fa-star', name: 'Star' });
  assert.equal(DragDrop.plainText(icon), 'fa-solid fa-star');
  const html = read('index.html');
  assert.match(html, /e\.dataTransfer\.setData\(DragDrop\.DRAG_TYPE, DragDrop\.encode\(next\)\)/);
  assert.match(html, /e\.dataTransfer\.setData\('text\/plain', DragDrop\.plainText\(next\)\)/);
  const apiFiles = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else apiFiles.push(full);
    }
  };
  walk(path.join(ROOT, 'api'));
  assert.equal(apiFiles.length, 11);
});
