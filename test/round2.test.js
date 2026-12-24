// Round 2 (Dec 3, 2026): drag and drop, the Figma plugin, 1,284+ built-in
// icons, Delete account / Cancel subscription, and the Supabase webhook for
// feedback notices.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const DragDrop = require('../drag-drop');
const handleAccount = require('../api/account');
const notify = require('../api/feedback-notify');
const { iconItems } = require('../api/lib/catalog');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const ID = '6f1c2b0e-8a4d-4c1e-9b7a-2d3e4f5a6b7c';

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

function pageIcons() {
  const html = read('index.html');
  const start = html.indexOf('// BEGIN BUILT-IN ICONS');
  const block = html.slice(start, html.indexOf('// END BUILT-IN ICONS', start));
  return [...block.matchAll(/\{class:"([^"]+)",name:"([^"]+)"/g)].map((m) => ({ class: m[1], name: m[2] }));
}

// ---------------- 3. built-in icons ----------------

test('at least 1,284 built-in icons, each once, each named, the first 76 kept', () => {
  const icons = pageIcons();
  assert.ok(icons.length >= 1284, `only ${icons.length} icons`);
  assert.equal(new Set(icons.map((i) => i.class)).size, icons.length);
  for (const i of icons) {
    assert.match(i.class, /^fa-(solid|brands) fa-[a-z0-9-]+$/);
    assert.ok(i.name.trim(), i.class);
  }
  // the hand-written list comes first, unchanged (favorites store these classes)
  assert.deepEqual(icons[0], { class: 'fa-solid fa-home', name: 'Home' });
  assert.equal(icons.filter((i) => i.class.startsWith('fa-brands')).length, 17);
  assert.ok(icons.slice(0, 76).some((i) => i.class === 'fa-brands fa-css3-alt'));
  assert.match(read('index.html'), /HAND_PICKED = 76/);
  // an alias and its icon are not both listed (fa-home is kept, fa-house not added)
  assert.equal(icons.some((i) => i.class === 'fa-solid fa-house'), false);
  // no Font Awesome regular duplicates
  assert.equal(icons.some((i) => i.class.startsWith('fa-regular')), false);
});

test('the library API catalog and the Figma plugin have the same icons as the page', () => {
  const icons = pageIcons();
  assert.deepEqual(iconItems().map((i) => i.value), icons.map((i) => i.class));
  assert.deepEqual(iconItems().map((i) => i.name), icons.map((i) => i.name));
  const ui = read('figma-plugin/ui.html');
  const data = JSON.parse(ui.match(/const ICONS = (\[.*?\]);\n/s)[1]);
  assert.deepEqual(data.map((d) => d[1]), icons.map((i) => i.class));
  for (const d of data) {
    assert.ok(d[3] > 0 && d[4] > 0, d[1]);
    assert.match(d[5], /^M[\d .,\-a-zA-Z]+$/, d[1]);
  }
  const symbols = JSON.parse(ui.match(/const SYMBOLS = (\[.*?\]);\n/s)[1]);
  assert.equal(symbols.length, JSON.parse(read('data/catalog.json')).symbols.length);
});

test('icon search also matches Font Awesome search terms, and the grid is paged', () => {
  const html = read('index.html');
  assert.match(html, /\{class:"fa-solid fa-mug-hot",name:"Mug Hot",terms:"[^"]*coffee/);
  assert.match(html, /item\.terms && terms\.some\(t => item\.terms\.includes\(t\)\)/);
  assert.match(html, /const ICON_PAGE = 120;/);
  assert.match(html, /Show more icons/);
});

test('the Heroicons blog number is true now; no paid icon set is used', () => {
  assert.match(read('blog-emojicon-vs-heroicons.html'), /1,284\+/);
  assert.ok(pageIcons().length >= 1284);
  assert.equal(/fa-(light|thin|duotone|sharp)\b/.test(read('index.html').slice(read('index.html').indexOf('// BEGIN BUILT-IN ICONS'))), false);
});

// ---------------- 1. drag and drop ----------------

test('drag payloads: built-in items keep their favorite key; saved items carry their SVG', () => {
  const emoji = DragDrop.makePayload({ kind: 'emoji', key: '🇨🇦', name: 'Flag: Canada' });
  assert.deepEqual(DragDrop.decode(DragDrop.encode(emoji)), emoji);
  assert.equal(DragDrop.plainText(emoji), '🇨🇦');
  const icon = DragDrop.makePayload({ kind: 'icon', key: 'fa-solid fa-star', name: 'Star' });
  assert.equal(DragDrop.plainText(icon), 'fa-solid fa-star');
  const saved = DragDrop.makePayload({ kind: 'svg', id: 'abc', name: 'Rocket', svg: '<svg></svg>' });
  assert.deepEqual(saved, { kind: 'svg', key: 'svg:abc', name: 'Rocket', svg: '<svg></svg>' });
  assert.equal(DragDrop.plainText(saved), '<svg></svg>');
  assert.deepEqual(DragDrop.decode(DragDrop.encode(saved)), saved);
  for (const bad of ['', 'nope', '{"kind":"script","key":"x"}', '{"kind":"svg","key":"abc"}', 'null']) {
    assert.equal(DragDrop.decode(bad), null, bad);
  }
});

test('a drop on Favorites never duplicates; a drop on a team is one row per item', () => {
  const favs = new Set(['fa-solid fa-star']);
  const star = DragDrop.makePayload({ kind: 'icon', key: 'fa-solid fa-star', name: 'Star' });
  const sun = DragDrop.makePayload({ kind: 'symbol', key: '☀', name: 'Sun' });
  assert.equal(DragDrop.favoriteDrop(favs, star), 'already');
  assert.equal(DragDrop.favoriteDrop(favs, sun), 'added');
  assert.equal(DragDrop.favoriteDrop(favs, DragDrop.makePayload({ kind: 'svg', id: '1', name: 'x', svg: '<svg/>' })), 'not-built-in');
  assert.deepEqual(DragDrop.teamRow(sun, 'team-1', 'user-1'),
    { team_id: 'team-1', item_key: '☀', item_type: 'symbol', name: 'Sun', added_by: 'user-1' });
  assert.equal(DragDrop.teamRow(sun, null, 'user-1'), null);
  const html = read('index.html');
  // the page adds instead of toggling, and the team insert ignores a row that exists
  assert.match(html, /if \(result === 'already'\) \{ showToast\(payload\.name \+ ' is already in favorites'/);
  assert.match(html, /upsert\(row, \{ onConflict: 'team_id,item_key', ignoreDuplicates: true \}\)/);
  assert.match(html, /<script src="\/drag-drop\.js"><\/script>/);
  // click-to-copy and the heart are unchanged
  assert.match(html, /card\.onclick = \(\) => copyToClipboard\(item\.emoji, item\.name\);\n\s+makeDraggable\(card, \{ kind: 'emoji'/);
  assert.match(html, /heart\.onclick = e => \{ e\.stopImmediatePropagation\(\); toggleFavorite\(item\.class\); \};/);
});

// ---------------- 2. Figma plugin ----------------

function runPlugin() {
  const added = [];
  const notices = [];
  let fontLoaded = null;
  let seq = 0;
  const page = {
    id: '0:1',
    type: 'PAGE',
    selection: [],
    appendChild(node) {
      node.parent = page;
      node.removed = false;
      added.push(node);
    },
  };
  // 800×600 view whose midpoint is the center below. Inserts outside it count
  // as off-screen, which is how scroll and zoom are represented.
  const figma = {
    showUI() {},
    ui: {},
    viewport: { center: { x: 500, y: 300 }, bounds: { x: 100, y: 0, width: 800, height: 600 } },
    currentPage: page,
    notify(text, opts) { notices.push([text, opts]); },
    closePlugin() {},
    // Real shape: manifest documentAccess is dynamic-page, so the sync lookup
    // throws instead of returning the node. Placement must not call it.
    getNodeById() {
      throw new Error('Cannot call with documentAccess: dynamic-page. Use figma.getNodeByIdAsync() instead.');
    },
    createNodeFromSvg(svg) {
      const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
      const node = {
        id: '1:' + (++seq), svg, parent: null, removed: false,
        width: Number(vb[1]), height: Number(vb[2]),
        rescale(k) { this.width *= k; this.height *= k; },
      };
      return node;
    },
    async loadFontAsync(font) { fontLoaded = font; },
    createText() {
      return { id: '1:' + (++seq), width: 30, height: 58, parent: null, removed: false };
    },
  };
  vm.runInNewContext(read('figma-plugin/code.js'), { figma, __html__: '<p></p>' });
  return {
    figma, added, notices, page, font: () => fontLoaded,
    deleteNode(node) { node.removed = true; node.parent = null; },
  };
}

const SQUARE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M0 0"/></svg>';
const insertIcon = (p, name) => p.figma.ui.onmessage({ type: 'insert-svg', name, svg: SQUARE_SVG });

test('the Figma plugin is a real plugin: manifest, code, and a UI with the data', () => {
  const manifest = JSON.parse(read('figma-plugin/manifest.json'));
  assert.equal(manifest.main, 'code.js');
  assert.equal(manifest.ui, 'ui.html');
  assert.deepEqual(manifest.editorType, ['figma']);
  assert.ok(manifest.networkAccess.allowedDomains.includes('https://fonts.gstatic.com'));
  assert.match(read('figma-plugin/FONT-AWESOME-LICENSE.txt'), /CC BY 4\.0/);
  assert.match(read('figma-plugin/ui.html'), /Font Awesome Free 6\.5\.1 by Fonticons, Inc\./);
  assert.equal(read('figma-plugin/ui.html').includes('/*ICONS*/'), false);
  assert.match(read('figma-plugin-emojicon.html'), /This page is a mock-up, not the plugin\. The real Figma plugin is in the figma-plugin\/ folder/);
  assert.equal(read('index.html').includes('figma-plugin'), false);
});

test('the plugin inserts an icon SVG with createNodeFromSvg, scaled to 48 px, at the view center', async () => {
  const p = runPlugin();
  await p.figma.ui.onmessage({ type: 'insert-svg', name: 'House', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512"><path d="M0 0"/></svg>' });
  assert.equal(p.added.length, 1);
  const node = p.added[0];
  assert.equal(node.name, 'House');
  assert.equal(node.width, 48);
  assert.equal(node.x, 500 - 24);
  assert.equal(node.y, Math.round(300 - node.height / 2));
  assert.equal(p.page.selection.length, 1);
  assert.equal(p.page.selection[0], node);
  assert.equal(p.notices[0][0], 'Inserted House');
});

test('the plugin adds a symbol as text and refuses what is not an SVG', async () => {
  const p = runPlugin();
  await p.figma.ui.onmessage({ type: 'insert-text', name: 'Infinity', text: '∞' });
  assert.equal(p.added[0].characters, '∞');
  assert.equal(p.added[0].fontSize, 48);
  assert.deepEqual(JSON.parse(JSON.stringify(p.font())), { family: 'Inter', style: 'Regular' });
  // a Noto emoji file: XML declaration first
  await p.figma.ui.onmessage({ type: 'insert-svg', name: 'Grinning Face', svg: '<?xml version="1.0" encoding="UTF-8"?>' + '\n' + '<svg id="Geo" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><path d="M0 0"/></svg>' });
  assert.equal(p.added.length, 2);
  assert.equal(p.added[1].width, 48);
  // the emoji is the second insert, so it steps aside instead of covering the symbol
  assert.equal(p.added[1].x, p.added[0].x + p.added[0].width + 16);
  assert.equal(p.added[1].y, Math.round(p.added[0].y + (p.added[0].height - p.added[1].height) / 2));
  assert.match(read('figma-plugin/ui.html'), /const at = text\.indexOf\('<svg'\);/);
  await p.figma.ui.onmessage({ type: 'insert-svg', name: 'x', svg: '<script>alert(1)</script>' });
  assert.equal(p.added.length, 2);
  assert.equal(p.notices.at(-1)[1].error, true);
});

test('dynamic-page getNodeById throws, and the next inserts still step aside', async () => {
  const p = runPlugin();
  assert.throws(
    () => p.figma.getNodeById('1:2'),
    /Cannot call with documentAccess: dynamic-page\. Use figma\.getNodeByIdAsync\(\) instead\./
  );
  // The real-app failure: Home, then an emoji, then a symbol, all on the center.
  await insertIcon(p, 'Home');
  p.added[0].absoluteBoundingBox = null;
  await insertIcon(p, 'Grinning Face');
  await p.figma.ui.onmessage({ type: 'insert-text', name: 'Copyright', text: '©' });
  assert.equal(p.added[1].name, 'Grinning Face');
  assert.equal(p.added[1].x, p.added[0].x + p.added[0].width + 16);
  assert.equal(p.added[1].y, p.added[0].y);
  assert.equal(p.added[2].characters, '©');
  assert.equal(p.added[2].x, p.added[1].x + p.added[1].width + 16);
  assert.notEqual(p.added[1].x, p.added[0].x);
  assert.notEqual(p.added[2].x, p.added[0].x);
  assert.equal(p.page.selection[0], p.added[2]);
  assert.equal(p.notices.at(-1)[0], 'Inserted Copyright');
});

test('later inserts step 16 px to the right and keep the 48 px size, name, selection, and notice', async () => {
  const p = runPlugin();
  await insertIcon(p, 'One');
  await insertIcon(p, 'Two');
  await p.figma.ui.onmessage({ type: 'insert-text', name: 'Infinity', text: '∞' });
  const [a, b, c] = p.added;
  assert.deepEqual([a.x, a.y], [476, 276]);
  assert.equal(b.x, a.x + 48 + 16);
  assert.equal(b.y, a.y);
  assert.equal(b.width, 48);
  assert.equal(b.name, 'Two');
  // the symbol is taller than the icon; the two share a center line
  assert.equal(c.x, b.x + b.width + 16);
  assert.equal(c.y, Math.round(b.y + (b.height - c.height) / 2));
  assert.equal(c.fontSize, 48);
  assert.equal(c.characters, '∞');
  assert.equal(p.page.selection.length, 1);
  assert.equal(p.page.selection[0], c);
  assert.equal(p.notices.at(-1)[0], 'Inserted Infinity');

  // a rejected insert does not consume a spot
  await p.figma.ui.onmessage({ type: 'insert-svg', name: 'nope', svg: '<script>alert(1)</script>' });
  assert.equal(p.added.length, 3);
  assert.equal(p.notices.at(-1)[1].error, true);
  await insertIcon(p, 'Three');
  assert.equal(p.added[3].x, c.x + c.width + 16);
  assert.equal(p.added[3].width, 48);
  assert.equal(p.page.selection[0], p.added[3]);
  assert.equal(p.notices.at(-1)[0], 'Inserted Three');
});

test('a moved node is the anchor, and a node inside a frame uses its page bounds', async () => {
  const p = runPlugin();
  await insertIcon(p, 'One');
  p.added[0].x = 140;
  p.added[0].y = 80;
  await insertIcon(p, 'Two');
  assert.equal(p.added[1].x, 140 + 48 + 16);
  assert.equal(p.added[1].y, 80);

  // local x/y are the frame's origin; the visual spot is the absolute box
  p.added[1].x = 0;
  p.added[1].y = 0;
  p.added[1].absoluteBoundingBox = { x: 220, y: 90, width: 48, height: 48 };
  await insertIcon(p, 'Three');
  assert.equal(p.added[2].x, 220 + 48 + 16);
  assert.equal(p.added[2].y, 90);
});

test('an insert that would leave the view wraps to the next row, and gives up to the center when that row would not fit', async () => {
  const p = runPlugin();
  // room for two 48 px icons with a 16 px gap (112 px) but not a third
  p.figma.viewport.bounds = { x: 400, y: 200, width: 190, height: 220 };
  await insertIcon(p, 'One');
  await insertIcon(p, 'Two');
  await insertIcon(p, 'Three');
  await insertIcon(p, 'Four');
  assert.deepEqual(p.added.map((n) => [n.x, n.y]), [
    [476, 276],
    [540, 276],
    [476, 340],
    [540, 340],
  ]);

  const tight = runPlugin();
  tight.figma.viewport.bounds = { x: 450, y: 250, width: 120, height: 90 };
  await insertIcon(tight, 'One');
  await insertIcon(tight, 'Two');
  assert.deepEqual([tight.added[0].x, tight.added[0].y], [476, 276]);
  assert.deepEqual([tight.added[1].x, tight.added[1].y], [476, 276]);
});

test('a deleted, off-screen, scrolled, or zoomed-away node starts the next insert at the view center', async () => {
  const p = runPlugin();
  await insertIcon(p, 'One');
  p.deleteNode(p.added[0]);
  await insertIcon(p, 'Two');
  assert.deepEqual([p.added[1].x, p.added[1].y], [476, 276]);

  // dragged off the current view
  p.added[1].x = 5000;
  await insertIcon(p, 'Three');
  assert.deepEqual([p.added[2].x, p.added[2].y], [476, 276]);

  // A null absoluteBoundingBox is normal for some nodes. x/y still count,
  // so this one, sitting in the view, gets the next insert beside it.
  p.added[2].absoluteBoundingBox = null;
  await insertIcon(p, 'Four');
  assert.equal(p.added[3].x, p.added[2].x + p.added[2].width + 16);
  assert.equal(p.added[3].y, p.added[2].y);

  // scrolled to another part of the canvas
  p.figma.viewport.center = { x: 2400, y: 1800 };
  p.figma.viewport.bounds = { x: 2000, y: 1500, width: 800, height: 600 };
  await insertIcon(p, 'Five');
  assert.deepEqual([p.added[4].x, p.added[4].y], [2400 - 24, 1800 - 24]);

  // zoomed into a corner that does not show the previous insert
  p.figma.viewport.center = { x: -400, y: -300 };
  p.figma.viewport.bounds = { x: -500, y: -400, width: 200, height: 200 };
  await insertIcon(p, 'Six');
  assert.deepEqual([p.added[5].x, p.added[5].y], [-400 - 24, -300 - 24]);

  // the previous insert is on another page, even if the view would cover it
  const other = { selection: [], appendChild(node) { node.parent = other; } };
  p.figma.currentPage = other;
  p.figma.viewport.center = { x: -200, y: -300 };
  p.figma.viewport.bounds = { x: -500, y: -450, width: 600, height: 400 };
  await insertIcon(p, 'Seven');
  assert.equal(p.added.length, 6);
  assert.equal(other.selection[0].name, 'Seven');
  assert.deepEqual([other.selection[0].x, other.selection[0].y], [-200 - 24, -300 - 24]);
  assert.equal(other.selection.length, 1);
});

// ---------------- 4. delete account and cancel Pro Monthly ----------------

function fakeSupabase({ user = { id: 'user-1' }, profile = null, failDelete = null } = {}) {
  const log = [];
  const client = {
    log,
    auth: {
      async getUser(token) {
        log.push(['getUser', token]);
        return token === 'good-token' ? { data: { user }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } };
      },
      admin: { async deleteUser(id) { log.push(['deleteUser', id]); return { error: null }; } },
    },
    from(table) {
      const q = { table, filters: [] };
      const chain = {
        select(cols) { q.select = cols; return chain; },
        delete() { q.delete = true; return chain; },
        eq(col, val) { q.filters.push([col, val]); return chain; },
        async maybeSingle() { log.push(['read', table, q.filters]); return { data: profile, error: null }; },
        then(resolve) {
          log.push(['delete', table, q.filters]);
          resolve({ error: failDelete === table ? { message: 'no' } : null });
        },
      };
      return chain;
    },
  };
  return client;
}

function fakeStripe(subs, { failCancel = false } = {}) {
  const log = [];
  return {
    log,
    subscriptions: {
      async list(args) { log.push(['list', args.customer]); return { data: subs.filter((s) => s.customer === args.customer) }; },
      async retrieve(id) { log.push(['retrieve', id]); const s = subs.find((x) => x.id === id); if (!s) { const e = new Error('gone'); e.code = 'resource_missing'; throw e; } return s; },
      async update(id, args) { log.push(['update', id, args]); const s = subs.find((x) => x.id === id); Object.assign(s, { cancel_at_period_end: args.cancel_at_period_end }); return s; },
      async cancel(id) { log.push(['cancel', id]); if (failCancel) throw new Error('stripe down'); return { id, status: 'canceled' }; },
    },
  };
}

const call = async (body, deps, token = 'good-token') => {
  const res = mockRes();
  await handleAccount({ method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {}, body }, res, deps);
  return res;
};

const MONTHLY = { tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' };
const SUB = () => ({ id: 'sub_1', customer: 'cus_1', status: 'active', cancel_at_period_end: false, current_period_end: 1767225600 });

test('account actions need a signed-in session and DELETE typed for deletion', async () => {
  const client = fakeSupabase({ profile: MONTHLY });
  assert.equal((await call({ action: 'delete-account', confirm: 'DELETE' }, { client }, null)).statusCode, 401);
  assert.equal((await call({ action: 'delete-account', confirm: 'DELETE' }, { client }, 'forged')).statusCode, 401);
  const res = await call({ action: 'delete-account', confirm: 'delete' }, { client, stripe: fakeStripe([SUB()]) });
  assert.equal(res.statusCode, 400);
  assert.equal(client.log.some((l) => l[0] === 'deleteUser' || l[0] === 'delete'), false);
  assert.equal((await call({ action: 'refund' }, { client })).statusCode, 400);
  const get = mockRes();
  await handleAccount({ method: 'GET', headers: {}, body: {} }, get, { client });
  assert.equal(get.statusCode, 405);
});

test('deleting a Pro Monthly account cancels the subscription first, then deletes the rows and the login', async () => {
  const client = fakeSupabase({ profile: MONTHLY });
  const stripe = fakeStripe([SUB(), { id: 'sub_old', customer: 'cus_1', status: 'canceled' }]);
  const res = await call({ action: 'delete-account', confirm: 'DELETE' }, { client, stripe });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { deleted: true });
  assert.deepEqual(stripe.log.filter((l) => l[0] === 'cancel'), [['cancel', 'sub_1']]);   // not the canceled one
  const deletes = client.log.filter((l) => l[0] === 'delete' || l[0] === 'deleteUser');
  assert.deepEqual(deletes, [
    ['delete', 'favorites', [['user_id', 'user-1']]],
    ['delete', 'profiles', [['id', 'user-1']]],
    ['deleteUser', 'user-1'],
  ]);
});

test('if Stripe cannot cancel, nothing is deleted', async () => {
  const client = fakeSupabase({ profile: MONTHLY });
  const res = await call({ action: 'delete-account', confirm: 'DELETE' }, { client, stripe: fakeStripe([SUB()], { failCancel: true }) });
  assert.equal(res.statusCode, 502);
  assert.equal(client.log.some((l) => l[0] === 'delete' || l[0] === 'deleteUser'), false);
});

test('a lifetime or free account is deleted without Stripe; lifetime has nothing to cancel', async () => {
  for (const profile of [{ tier: 'pro_lifetime', stripe_customer_id: 'cus_9' }, { tier: 'free' }, null]) {
    const client = fakeSupabase({ profile });
    const stripe = fakeStripe([]);
    const res = await call({ action: 'delete-account', confirm: 'DELETE' }, { client, stripe });
    assert.equal(res.statusCode, 200);
    assert.equal(stripe.log.some((l) => l[0] === 'cancel'), false);
    assert.ok(client.log.some((l) => l[0] === 'deleteUser'));
  }
  const res = await call({ action: 'cancel-subscription' }, { client: fakeSupabase({ profile: { tier: 'pro_lifetime', stripe_customer_id: 'cus_9' } }), stripe: fakeStripe([]) });
  assert.equal(res.statusCode, 400);
});

test('Cancel subscription sets cancel at period end (no refund) and the status says so', async () => {
  const client = fakeSupabase({ profile: MONTHLY });
  const subs = [SUB()];
  const stripe = fakeStripe(subs);
  const before = await call({ action: 'subscription' }, { client, stripe });
  assert.deepEqual(before.body.subscription, { status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: '2026-01-01T00:00:00.000Z' });
  const res = await call({ action: 'cancel-subscription' }, { client, stripe });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(stripe.log.filter((l) => l[0] === 'update'), [['update', 'sub_1', { cancel_at_period_end: true }]]);
  assert.equal(stripe.log.some((l) => l[0] === 'cancel'), false);
  assert.equal(res.body.subscription.cancelAtPeriodEnd, true);
  assert.equal(client.log.some((l) => l[0] === 'delete' || l[0] === 'deleteUser'), false);
});

test('the page shows Cancel subscription only for Pro Monthly and never holds a server key', () => {
  const html = read('index.html');
  assert.match(html, />Delete account</);
  assert.match(html, /Type DELETE to confirm/);
  assert.match(html, /if \(!isRenewingPro\(\)\) \{ box\.style\.display = 'none'; return; \}/);
  for (const secret of [/service_role/i, /SERVICE_ROLE_KEY/, /sk_(live|test)_/, /STRIPE_SECRET/, /FEEDBACK_WEBHOOK_SECRET/]) {
    assert.equal(secret.test(html), false, String(secret));
  }
  const terms = read('terms.html');
  const privacy = read('privacy.html');
  for (const doc of [terms, privacy]) {
    assert.match(doc, /Delete account/);
    assert.match(doc, /Cancel subscription/);
    assert.equal(/refund|trial|guarantee|governing law/i.test(doc), false);
  }
  assert.equal(/Feedback[^.]*(delete|cancel)/i.test(privacy), false);
});

// ---------------- 5. feedback notice from a Supabase webhook ----------------

const MAIL = { RESEND_API_KEY: 're_test', FEEDBACK_EMAIL_FROM: 'GetEmojicon <a@example.com>', FEEDBACK_EMAIL_TO: 'owner@example.com' };

function feedbackClient(row) {
  const calls = [];
  let claimed = false;
  return {
    calls,
    from() {
      const q = { filters: [] };
      const chain = {
        update(v) { q.update = v; return chain; },
        eq(c, v) { q.filters.push(['eq', c, v]); return chain; },
        is(c, v) { q.filters.push(['is', c, v]); return chain; },
        gte(c, v) { q.filters.push(['gte', c, v]); return chain; },
        select() { return chain; },
        async maybeSingle() { calls.push(q); if (claimed) return { data: null, error: null }; claimed = true; return { data: row, error: null }; },
        then(resolve) { calls.push(q); resolve({ error: null }); },
      };
      return chain;
    },
  };
}

const hook = (record, extra = {}) => ({ type: 'INSERT', table: 'feedback', schema: 'public', record, old_record: null, ...extra });

test('the webhook path needs the shared secret; a wrong or missing one is refused before any read', async () => {
  const env = { ...MAIL, FEEDBACK_WEBHOOK_SECRET: 's3cret-value' };
  for (const [headers, e] of [[{}, env], [{ 'x-feedback-webhook-secret': 'wrong' }, env],
    [{ 'x-feedback-webhook-secret': '' }, { ...env, FEEDBACK_WEBHOOK_SECRET: '' }],
    [{ 'x-feedback-webhook-secret': 's3cret-value' }, MAIL]]) {
    const client = feedbackClient({ id: ID });
    const res = mockRes();
    await notify({ method: 'POST', headers, body: hook({ id: ID, body: 'forged text' }) }, res, { env: e, client, fetch: () => assert.fail('no mail') });
    assert.equal(res.statusCode, 401);
    assert.equal(client.calls.length, 0);
  }
  assert.equal(notify.secretMatches('a', 'a'), true);
  assert.equal(notify.secretMatches('a', 'ab'), false);
});

test('a webhook insert is emailed once, from the stored row, and the browser { id } still works', async () => {
  const env = { ...MAIL, FEEDBACK_WEBHOOK_SECRET: 's3cret-value' };
  const stored = { id: ID, kind: 'feature', body: 'Stored text', page_url: 'https://www.getemojicon.com/', user_id: null, created_at: '2026-12-03T10:00:00Z' };
  const client = feedbackClient(stored);
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push(JSON.parse(opts.body)); return { ok: true }; };
  const now = () => new Date('2026-12-03T10:01:00Z');
  const res = mockRes();
  await notify({ method: 'POST', headers: { 'x-feedback-webhook-secret': 's3cret-value' }, body: hook({ id: ID, body: 'forged text' }) },
    res, { env, client, fetch: fetchImpl, now });
  assert.equal(res.statusCode, 200);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Stored text/);
  assert.equal(sent[0].text.includes('forged'), false);
  assert.deepEqual(client.calls[0].filters.slice(0, 2), [['eq', 'id', ID], ['is', 'notified_at', null]]);
  // the browser's call for the same row finds it claimed: no second email
  const again = mockRes();
  await notify({ method: 'POST', headers: {}, body: { id: ID } }, again, { env, client, fetch: fetchImpl, now });
  assert.equal(again.statusCode, 202);
  assert.equal(sent.length, 1);
});

test('the webhook path handles only inserts into public.feedback', async () => {
  const env = { ...MAIL, FEEDBACK_WEBHOOK_SECRET: 's3cret-value' };
  const headers = { 'x-feedback-webhook-secret': 's3cret-value' };
  for (const body of [hook({ id: ID }, { type: 'UPDATE' }), hook({ id: ID }, { table: 'profiles' }), hook({ id: ID }, { schema: 'auth' }), hook({ id: 'x' })]) {
    const client = feedbackClient({ id: ID });
    const res = mockRes();
    await notify({ method: 'POST', headers, body }, res, { env, client, fetch: () => assert.fail('no mail') });
    assert.equal(res.statusCode, 400);
    assert.equal(client.calls.length, 0);
  }
  assert.equal(/FEEDBACK_WEBHOOK_SECRET\s*=\s*['"][^'"]+/.test(read('api/feedback-notify.js')), false);
});

// ---------------- what must not change ----------------

test('AI generators stay available to signed-in Free users and the three Pro prices are listed', () => {
  for (const name of ['api/generate-icons.js', 'api/generate-emojis.js']) {
    const src = read(name);
    assert.equal(/is_active_pro|requirePro|pro_lifetime|pro_monthly/i.test(src), false, name);
  }
  const html = read('index.html');
  assert.match(html, /Pro Monthly — \$5 \/ month/);
  assert.match(html, /Pro Annual — \$39 \/ year/);
  assert.match(html, /Best Value · ~35% off/);
  assert.match(html, /Pro Lifetime — \$79/);
  assert.match(html, /Log in to generate/);
});
