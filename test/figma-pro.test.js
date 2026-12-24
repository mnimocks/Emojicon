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
  function makePage(name, id) {
    const page = {
      id: id || ('0:' + (++seq)),
      type: 'PAGE',
      name: name || 'Page',
      selection: [],
      children: [],
      parent: null,
      locked: false,
      appendChild(node) {
        node.parent = page;
        node.removed = false;
        if (!page.children.includes(node)) page.children.push(node);
        if (page === figma.currentPage) added.push(node);
      },
      insertChild(index, node) {
        node.parent = page;
        node.removed = false;
        page.children.splice(index, 0, node);
        if (page === figma.currentPage) added.push(node);
      },
      async loadAsync() {},
    };
    return page;
  }
  function makeNode(svg) {
    const vb = String(svg).match(/viewBox="0 0 (\d+) (\d+)"/);
    const data = {};
    const node = {
      id: '1:' + (++seq),
      type: 'FRAME',
      svg,
      parent: null,
      removed: false,
      locked: false,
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
      setPluginData(key, value) { data[key] = String(value); },
      getPluginData(key) { return data[key] || ''; },
      remove() {
        if (this.removeThrows) throw new Error('remove failed');
        this.removed = true;
        if (this.parent && this.parent.children) {
          this.parent.children = this.parent.children.filter((child) => child !== this);
        }
        this.parent = null;
      },
    };
    return node;
  }
  const page = makePage('Page 1', '0:1');
  const root = { type: 'DOCUMENT', children: [page] };
  page.parent = root;
  const figma = {
    showUI() {},
    ui: { postMessage(msg) { posted.push(msg); } },
    viewport: { center: { x: 500, y: 300 }, bounds: { x: 100, y: 0, width: 800, height: 600 } },
    currentPage: page,
    root,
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
        inst.swapComponent = function (component) {
          if (extra.swapThrows) throw new Error('swap failed');
          this.mainComponent = component;
          this.svg = component.svg;
        };
        return inst;
      };
      return node;
    },
    createPage() {
      const next = makePage('Page ' + (root.children.length + 1));
      next.parent = root;
      root.children.push(next);
      return next;
    },
    async loadAllPagesAsync() {},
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
  return { figma, added, notices, posted, page, store, sandbox, root };
}

async function unlockPro(plugin) {
  await plugin.figma.ui.onmessage({ type: 'save-key', key: 'gk_pro' });
  await plugin.figma.ui.onmessage({ type: 'unlock-pro', key: 'gk_pro' });
}

function holdingPageOf(plugin) {
  return plugin.root.children.find((page) => page.name === 'Emojicon Components');
}

function pageComponents(page) {
  return (page.children || []).filter((node) => node.type === 'COMPONENT' && !node.removed);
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
  assert.match(docs, /\$5 a month, \$39 a year, or \$79 lifetime/);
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

test('swapping an Instance reuses a Component or stores a new one on the holding page', async () => {
  const plugin = runPlugin({
    fetch: async () => ({ ok: true }),
  });
  await unlockPro(plugin);

  await plugin.figma.ui.onmessage({ type: 'insert-component', name: 'Cat', svg: SAFE_SVG });
  const original = plugin.page.children.find((node) => node.type === 'COMPONENT');
  const instance = original.createInstance();
  instance.x = 24;
  instance.y = 36;
  instance.resize(32, 32);
  plugin.page.appendChild(instance);
  plugin.page.selection = [instance];

  const before = pageComponents(plugin.page).length;
  const next = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40"/></svg>';
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Box', svg: next });
  assert.equal(pageComponents(plugin.page).length, before);
  const holding = holdingPageOf(plugin);
  assert.ok(holding);
  assert.equal(pageComponents(holding).length, 1);
  assert.equal(instance.mainComponent, pageComponents(holding)[0]);
  assert.equal(instance.x, 24);
  assert.equal(instance.y, 36);
  assert.equal(plugin.page.selection[0], instance);

  const other = original.createInstance();
  plugin.page.appendChild(other);
  plugin.page.selection = [other];
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Box', svg: next });
  assert.equal(pageComponents(plugin.page).length, before);
  assert.equal(pageComponents(holding).length, 1);
  assert.equal(other.mainComponent, instance.mainComponent);
});

test('swap refuses locked nodes, locked parents, and instance children without leaving leftovers', async () => {
  const plugin = runPlugin({
    fetch: async () => ({ ok: true }),
  });
  await unlockPro(plugin);

  const locked = plugin.figma.createNodeFromSvg(SAFE_SVG);
  locked.locked = true;
  locked.x = 10;
  locked.y = 10;
  plugin.page.appendChild(locked);
  plugin.page.selection = [locked];
  const beforeLocked = plugin.page.children.length;
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Nope', svg: SAFE_SVG });
  assert.equal(plugin.page.children.length, beforeLocked);
  assert.equal(locked.removed, false);
  assert.match(plugin.notices.at(-1)[0], /locked/);
  assert.equal(plugin.notices.at(-1)[1].error, true);

  const parent = plugin.figma.createNodeFromSvg(SAFE_SVG);
  parent.locked = true;
  const child = plugin.figma.createNodeFromSvg(SAFE_SVG);
  parent.appendChild(child);
  plugin.page.appendChild(parent);
  plugin.page.selection = [child];
  const beforeParent = plugin.page.children.length;
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Nope', svg: SAFE_SVG });
  assert.equal(plugin.page.children.length, beforeParent);
  assert.equal(child.removed, false);
  assert.match(plugin.notices.at(-1)[0], /locked layer/);

  await plugin.figma.ui.onmessage({ type: 'insert-component', name: 'Host', svg: SAFE_SVG });
  const host = plugin.page.children.filter((node) => node.type === 'COMPONENT').at(-1);
  const nested = plugin.figma.createNodeFromSvg(SAFE_SVG);
  host.appendChild(nested);
  const instance = host.createInstance();
  plugin.page.appendChild(instance);
  const inner = plugin.figma.createNodeFromSvg(SAFE_SVG);
  instance.appendChild(inner);
  plugin.page.selection = [inner];
  const beforeInner = plugin.page.children.length;
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Nope', svg: SAFE_SVG });
  assert.equal(plugin.page.children.length, beforeInner);
  assert.equal(inner.removed, false);
  assert.match(plugin.notices.at(-1)[0], /inside an instance/);
});

test('a failed remove rolls back the replacement so the canvas is not left with both nodes', async () => {
  const plugin = runPlugin({
    fetch: async () => ({ ok: true }),
  });
  await unlockPro(plugin);
  const frame = plugin.figma.createNodeFromSvg(SAFE_SVG);
  frame.type = 'FRAME';
  frame.x = 8;
  frame.y = 9;
  frame.removeThrows = true;
  plugin.page.appendChild(frame);
  plugin.page.selection = [frame];
  const before = plugin.page.children.length;
  await plugin.figma.ui.onmessage({ type: 'swap-selection', name: 'Star', svg: SAFE_SVG });
  assert.equal(frame.removed, false);
  assert.equal(plugin.page.children.length, before);
  assert.equal(plugin.page.children.includes(frame), true);
  assert.equal(plugin.page.children.some((node) => node !== frame && node.type === 'COMPONENT' && !node.removed), false);
  assert.match(plugin.notices.at(-1)[0], /Could not swap/);
});

function makeUiDom() {
  const nodes = new Map();
  function el(id) {
    if (!nodes.has(id)) {
      const node = {
        id,
        value: '',
        textContent: '',
        children: [],
        dataset: {},
        style: {},
        classList: { toggle() {} },
        appendChild(child) { this.children.push(child); return child; },
        setAttribute(name, value) { this[name] = value; },
        addEventListener() {},
        onclick: null,
      };
      let html = '';
      Object.defineProperty(node, 'innerHTML', {
        get() { return html; },
        set(value) {
          html = String(value || '');
          if (!html) node.children = [];
        },
      });
      nodes.set(id, node);
    }
    return nodes.get(id);
  }
  ['q', 'status', 'grid', 'more', 'color', 'api-key', 'pro-gate', 'save-key', 'sync-cloud', 'clear-key', 'mode-insert', 'mode-component', 'mode-swap'].forEach(el);
  el('color').value = '#18181b';
  el('grid').innerHTML = '';
  const tabs = ['icons', 'emojis', 'symbols', 'saved', 'packs', 'team'].map((tab) => {
    const button = el('tab-' + tab);
    button.dataset.tab = tab;
    button.className = 'tab';
    return button;
  });
  const document = {
    getElementById: el,
    createElement(tag) {
      const node = {
        tagName: String(tag).toUpperCase(),
        className: '',
        title: '',
        type: '',
        children: [],
        dataset: {},
        style: {},
        innerHTML: '',
        textContent: '',
        loading: '',
        alt: '',
        src: '',
        draggable: false,
        firstChild: null,
        appendChild(child) {
          this.children.push(child);
          if (!this.firstChild) this.firstChild = child;
          return child;
        },
        setAttribute() {},
        addEventListener() {},
        onclick: null,
      };
      return node;
    },
    querySelectorAll(selector) {
      if (selector === '.tab[data-tab]') return tabs;
      return [];
    },
  };
  return { document, el, nodes, tabs };
}

async function runPluginUi(options = {}) {
  const ui = read('figma-plugin/ui.html');
  const scripts = [...ui.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  const dom = makeUiDom();
  const posted = [];
  const fetches = [];
  const sandbox = {
    document: dom.document,
    parent: { postMessage(msg) { posted.push(msg); } },
    fetch: async (url) => {
      fetches.push(String(url));
      if (options.fetch) return options.fetch(url);
      return { ok: true, text: async () => SAFE_SVG, json: async () => ({}) };
    },
    onmessage: null,
    console,
  };
  sandbox.SvgSanitize = undefined;
  vm.runInNewContext(scripts.join('\n'), sandbox);
  return { sandbox, posted, fetches, dom };
}

test('clicking a Team tab emoji loads and inserts its SVG', async () => {
  const ui = await runPluginUi({
    fetch: async (url) => {
      if (String(url).includes('emoji.svg') || String(url).includes('/svg/')) {
        return { ok: true, text: async () => '<?xml version="1.0"?>' + SAFE_SVG };
      }
      return {
        ok: true,
        json: async () => ({
          saved: [],
          packs: [],
          team: [{ name: 'Grinning Face', kind: 'emoji', value: '😀', item_type: 'emoji', item_key: '😀' }],
        }),
      };
    },
  });
  ui.sandbox.onmessage({ data: { pluginMessage: { type: 'key-saved', key: 'gk_pro' } } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const teamTab = ui.dom.tabs.find((tab) => tab.dataset.tab === 'team');
  assert.equal(typeof teamTab.onclick, 'function');
  teamTab.onclick();
  const cell = ui.dom.el('grid').children.find((node) => node.title === 'Grinning Face');
  assert.ok(cell);
  assert.equal(typeof cell.onclick, 'function');
  await cell.onclick();
  const insert = ui.posted.map((msg) => msg.pluginMessage).filter(Boolean).find((msg) => msg.type === 'insert-svg');
  assert.ok(insert);
  assert.equal(insert.name, 'Grinning Face');
  assert.match(insert.svg, /<svg\b/);
  assert.ok(ui.fetches.some((url) => url.includes('1f600') || url.includes('emoji.svg')));
});

test('hostile item.svg is sanitized before the plugin UI writes innerHTML', async () => {
  const src = read('figma-plugin/ui.src.html');
  const ui = read('figma-plugin/ui.html');
  for (const file of [src, ui]) {
    assert.match(file, /function paintSafeSvg\(svg\)/);
    assert.match(file, /box\.innerHTML = safe/);
    assert.equal(/innerHTML = item\.svg/.test(file), false);
    assert.equal(/innerHTML = svg;/.test(file), false);
  }
  const runtime = await runPluginUi();
  const cleaned = runtime.sandbox.SvgSanitize
    ? runtime.sandbox.SvgSanitize.sanitizeLibrarySvg(DIRTY_SVG)
    : require('../svg-sanitize').sanitizeLibrarySvg(DIRTY_SVG);
  assert.equal(cleaned.ok, true);
  assert.equal(cleaned.svg.includes('<script'), false);
  assert.equal(/onload|javascript:/i.test(cleaned.svg), false);
  const painted = runtime.sandbox.paintSafeSvg
    ? runtime.sandbox.paintSafeSvg(DIRTY_SVG)
    : null;
  if (painted) {
    assert.equal(painted.svg.includes('<script'), false);
    assert.equal(/onload/.test(painted.svg), false);
  } else {
    assert.match(src, /const painted = rawSvg \? paintSafeSvg\(rawSvg\) : null/);
  }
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
