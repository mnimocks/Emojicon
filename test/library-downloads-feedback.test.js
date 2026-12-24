const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { fileName, sizedSvg } = require('../download');
const { savedKind, cleanSavedName, buildSavedRow, ofKind } = require('../saved-library');
const { buildFeedbackRow } = require('../feedback');
const notify = require('../api/feedback-notify');
const { handleLibrary } = require('../api/library');
const { wrapIconSvg, wrapEmojiSvg } = require('../api/lib/svg');
const { applyIconAppearance } = require('../icon-appearance');

const read = (path) => fs.readFileSync(path, 'utf8');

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

// ── 1 and 3: saved library rows (icons and emojis), rename and delete ──────

test('saved rows: icons send no kind, emojis send kind emoji, names are cleaned', () => {
  const icon = buildSavedRow({ userId: 'u', name: '  cat   face ', svg: '<svg/>', kind: 'icon' });
  assert.deepEqual(icon, { user_id: 'u', name: 'cat face', svg: '<svg/>' });
  const emoji = buildSavedRow({ userId: 'u', name: '', svg: '<svg/>', kind: 'emoji' });
  assert.deepEqual(emoji, { user_id: 'u', name: 'Emoji', svg: '<svg/>', kind: 'emoji' });
  assert.equal(cleanSavedName('x'.repeat(300)).length, 120);
  assert.equal(cleanSavedName('   ', ''), '');
  assert.equal(savedKind({}), 'icon');
  assert.equal(savedKind({ kind: 'emoji' }), 'emoji');
  const rows = [{ id: 1 }, { id: 2, kind: 'emoji' }, { id: 3, kind: 'icon' }];
  assert.deepEqual(ofKind(rows, 'icon').map((r) => r.id), [1, 3]);
  assert.deepEqual(ofKind(rows, 'emoji').map((r) => r.id), [2]);
});

test('the SQL adds kind, a Pro update policy, and a Pro-only delete, and is not run by the app', () => {
  const sql = read('supabase/saved_library_edits.sql');
  assert.match(sql, /add column if not exists kind text not null default 'icon'/);
  assert.match(sql, /check \(kind in \('icon', 'emoji'\)\)/);
  assert.match(sql, /create policy saved_icons_update_pro[\s\S]*for update[\s\S]*auth\.uid\(\) = user_id[\s\S]*pro_lifetime/);
  assert.match(sql, /drop policy if exists saved_icons_delete_own/);
  assert.match(sql, /create policy saved_icons_delete_pro[\s\S]*for delete[\s\S]*pro_lifetime/);
  const home = read('index.html');
  assert.equal(home.includes('saved_library_edits'), true);            // only named in a comment
  assert.equal(/create policy|alter table|drop policy/i.test(home), false);  // the app changes no schema
});

test('the app wires rename, delete, and emoji saving to saved_icons, Pro-gated', () => {
  const home = read('index.html');
  assert.match(home, /async function renameSavedItem\(item\) \{\s*if \(!requirePro\(\)\) return;/);
  assert.match(home, /async function deleteSavedItem\(item\) \{\s*if \(!requirePro\(\)\) return;/);
  assert.match(home, /\.update\(\{ name \}\)[\s\S]{0,120}\.eq\('user_id', currentUser\.id\)/);
  assert.match(home, /\.delete\(\)[\s\S]{0,120}\.eq\('user_id', currentUser\.id\)/);
  assert.match(home, /appendResultActions\(wrap, safeEmoji, prompt, 'emoji'\)/);
  assert.match(home, /appendResultActions\(wrap, safeStyled, iconResultName, 'icon'\)/);
  assert.match(home, /async function saveGeneratedItem\(svg, name, kind\) \{[\s\S]{0,80}if \(!isPro\(\)\) \{ showProModal\(\); return; \}/);
  assert.match(home, /renderSavedCards\(container, [^;]*'emoji'\)/);
  assert.match(home, /renderSavedCards\(container, [^;]*'icon'\)/);
  // Brand kit recolors saved icons only, never saved emojis
  assert.match(home, /for \(const icon of SavedLibrary\.ofKind\(savedIcons, 'icon'\)\)/);
});

test('the library API labels saved items as icon or emoji', async () => {
  const rows = [{ name: 'cat', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/></svg>' }, { name: 'sun', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>', kind: 'emoji' }];
  const client = {
    from(table) {
      assert.equal(table, 'saved_icons');
      return { select() { return { eq: async () => ({ data: rows, error: null }) }; } };
    },
  };
  const res = mockRes();
  await handleLibrary(
    { method: 'GET', headers: { authorization: 'Bearer gk_x' }, query: { type: 'saved' } },
    res,
    { lookup: async () => ({ userId: 'u', activePro: true, client }) },
  );
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.items.map((i) => [i.name, i.kind]), [['cat', 'icon'], ['sun', 'emoji']]);
});

// ── 2: SVG and PNG downloads ──────────────────────────────────────────────

test('download file names are safe slugs', () => {
  assert.equal(fileName('Cat face with whiskers!', 'svg'), 'getemojicon-cat-face-with-whiskers.svg');
  assert.equal(fileName('', 'png'), 'getemojicon-image.png');
  assert.equal(fileName('../../etc/passwd', 'svg'), 'getemojicon-etc-passwd.svg');
  assert.ok(fileName('a'.repeat(200), 'png').length <= 'getemojicon-'.length + 60 + 4);
});

test('the PNG source keeps the chosen stroke and background and is drawn full size', () => {
  const icon = applyIconAppearance(wrapIconSvg('<circle cx="12" cy="12" r="6"/>'), { stroke: '#f43f5e', background: 'black' });
  const sized = sizedSvg(icon, 512);
  assert.match(sized, /^<svg[^>]* width="512" height="512">/);
  assert.equal((sized.match(/\swidth="/g) || []).length, 2);          // the root and the background rect
  assert.match(sized, /viewBox="0 0 24 24"/);
  assert.match(sized, /stroke="#f43f5e"/);
  assert.match(sized, /fill="#000000"/);
  const emoji = sizedSvg(wrapEmojiSvg('<circle cx="50" cy="50" r="40" fill="#FFD93D"/>'), 256);
  assert.match(emoji, /width="256" height="256"/);
  assert.match(emoji, /fill="#FFD93D"/);
});

test('downloads are offered on both generators and are not Pro-gated', () => {
  const home = read('index.html');
  assert.match(home, /<script src="\/download\.js"><\/script>/);
  assert.match(home, /\['SVG', \(\) => FileDownload\.downloadSvg\(svg, name\)\]/);
  assert.match(home, /\['PNG', \(\) => FileDownload\.downloadPng\(svg, name\)\]/);
  const actions = home.slice(home.indexOf('function appendResultActions'), home.indexOf('async function saveGeneratedItem'));
  assert.ok(actions.length > 100);
  assert.equal(/requirePro|showProModal/.test(actions.replace(/saveGeneratedItem\(svg, name, kind\)/, '')), false);
});

// ── 4: feedback email, server side ────────────────────────────────────────

const ID = '6f1c1d36-9a0b-4c55-8d2e-0f6a1b2c3d4e';
const ENV = {
  RESEND_API_KEY: 're_test',
  FEEDBACK_EMAIL_FROM: 'GetEmojicon <feedback@example.com>',
  FEEDBACK_EMAIL_TO: 'owner@example.com',
};

function fakeFeedbackClient(row) {
  const calls = [];
  let claimed = false;
  const client = {
    calls,
    from(table) {
      assert.equal(table, 'feedback');
      const q = { table, filters: [] };
      const chain = {
        update(values) { q.update = values; return chain; },
        eq(col, val) { q.filters.push(['eq', col, val]); return chain; },
        is(col, val) { q.filters.push(['is', col, val]); return chain; },
        gte(col, val) { q.filters.push(['gte', col, val]); return chain; },
        select(cols) { q.select = cols; return chain; },
        async maybeSingle() {
          calls.push(q);
          if (!row || claimed) return { data: null, error: null };
          claimed = true;
          return { data: row, error: null };
        },
        then(resolve) { calls.push(q); if (q.update && q.update.notified_at === null) claimed = false; resolve({ error: null }); },
      };
      return chain;
    },
  };
  return client;
}

test('feedback rows can carry a browser-made id; a bad id is dropped', () => {
  assert.equal(buildFeedbackRow({ kind: 'bug', body: 'x', id: ID }).id, ID);
  assert.equal('id' in buildFeedbackRow({ kind: 'bug', body: 'x', id: 'nope' }), false);
});

test('feedback notice is off until the three mail settings exist', async () => {
  const client = fakeFeedbackClient({ id: ID });
  for (const env of [{}, { RESEND_API_KEY: 'k' }, { ...ENV, FEEDBACK_EMAIL_TO: ' ' }]) {
    const res = mockRes();
    await notify({ method: 'POST', body: { id: ID } }, res, { env, client, fetch: () => assert.fail('no mail') });
    assert.equal(res.statusCode, 202);
    assert.equal(res.body.sent, false);
  }
  assert.equal(client.calls.length, 0);
});

test('feedback notice rejects the wrong method and a bad id', async () => {
  const wrong = mockRes();
  await notify({ method: 'GET' }, wrong, { env: ENV });
  assert.equal(wrong.statusCode, 405);
  const bad = mockRes();
  await notify({ method: 'POST', body: { id: 'x' } }, bad, { env: ENV });
  assert.equal(bad.statusCode, 400);
});

test('a stored row is emailed once, to the owner only, with the stored text', async () => {
  const row = { id: ID, kind: 'feature', body: 'Add a cat icon', page_url: 'https://www.getemojicon.com/', user_id: null, created_at: '2026-12-03T10:00:00Z' };
  const client = fakeFeedbackClient(row);
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, init }); return { ok: true }; };
  const now = () => new Date('2026-12-03T10:05:00Z');

  const first = mockRes();
  await notify({ method: 'POST', body: { id: ID, body: 'spoofed text' } }, first, { env: ENV, client, fetch: fetchImpl, now });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].init.headers.Authorization, 'Bearer re_test');
  const mail = JSON.parse(sent[0].init.body);
  assert.deepEqual(mail.to, ['owner@example.com']);
  assert.equal(mail.from, ENV.FEEDBACK_EMAIL_FROM);
  assert.equal(mail.subject, 'GetEmojicon feature request');
  assert.match(mail.text, /Add a cat icon/);
  assert.equal(mail.text.includes('spoofed'), false);
  assert.equal('reply_to' in mail || 'cc' in mail || 'bcc' in mail, false);

  const claim = client.calls[0];
  assert.deepEqual(claim.filters, [
    ['eq', 'id', ID],
    ['is', 'notified_at', null],
    ['gte', 'created_at', new Date(now().getTime() - notify.MAX_AGE_MS).toISOString()],
  ]);
  assert.equal(claim.update.notified_at, now().toISOString());

  const again = mockRes();
  await notify({ method: 'POST', body: { id: ID } }, again, { env: ENV, client, fetch: fetchImpl, now });
  assert.equal(again.statusCode, 202);
  assert.equal(sent.length, 1);
});

test('a failed send releases the row so a later notice can retry', async () => {
  const client = fakeFeedbackClient({ id: ID, kind: 'bug', body: 'broken' });
  const res = mockRes();
  const errors = console.error; console.error = () => {};
  try {
    await notify({ method: 'POST', body: { id: ID } }, res, {
      env: ENV, client, fetch: async () => ({ ok: false, status: 403, text: async () => 'domain not verified' }),
    });
  } finally { console.error = errors; }
  assert.equal(res.statusCode, 502);
  assert.deepEqual(client.calls.at(-1).update, { notified_at: null });
  assert.deepEqual(client.calls.at(-1).filters, [['eq', 'id', ID]]);
});

test('the feedback SQL adds notified_at and visitors cannot set it', () => {
  const sql = read('supabase/feedback_email.sql');
  assert.match(sql, /add column if not exists notified_at timestamptz/);
  assert.match(sql, /and notified_at is null\s*\);/);
});

test('no mail credentials or mail calls in browser code or the repo', () => {
  const browser = ['index.html', 'feedback.js', 'download.js', 'saved-library.js'].map(read).join('\n');
  assert.equal(browser.includes('api.resend.com'), false);
  assert.equal(/RESEND_API_KEY|re_[A-Za-z0-9]{16,}/.test(browser), false);
  assert.match(read('index.html'), /fetch\('\/api\/feedback-notify'/);
  assert.equal(/re_[A-Za-z0-9]{16,}/.test(read('api/feedback-notify.js')), false);
});

// ── 5: the three stale pages ──────────────────────────────────────────────

test('the stale pages use $5, $39, and $79 and drop the claims that are not real', () => {
  for (const page of ['figma-plugin-emojicon.html', 'blog-emojicon-vs-emojipedia.html', 'blog-emojicon-vs-heroicons.html']) {
    const html = read(page);
    for (const bad of ['$149', 'Pro Pack', 'Smart Search', 'high-res', 'High-res', 'Unlimited', 'unlimited', 'AI-powered']) {
      assert.equal(html.includes(bad), false, `${page} still says ${bad}`);
    }
    assert.equal(/\$7(?!9)/.test(html), false, `${page} still says $7`);
    assert.match(html, /\$5/, page);
    assert.match(html, /\$39/, page);
    assert.match(html, /\$79/, page);
  }
  const figma = read('figma-plugin-emojicon.html');
  assert.equal(figma.includes("localStorage.setItem('emojiconPro'"), false);   // no fake Pro activation
  const home = read('index.html');
  for (const page of ['figma-plugin-emojicon.html', 'blog-emojicon-vs-emojipedia.html', 'blog-emojicon-vs-heroicons.html']) {
    assert.equal(home.includes(page), false, `${page} must stay unlinked from the app`);
  }
});

// ── 6: privacy and terms ─────────────────────────────────────────────────

test('privacy and terms are linked from the app footer and invent nothing', () => {
  const home = read('index.html');
  const footer = home.slice(home.indexOf('<footer'), home.indexOf('</footer>'));
  assert.match(footer, /href="privacy\.html"/);
  assert.match(footer, /href="terms\.html"/);
  for (const page of ['privacy.html', 'terms.html']) {
    const html = read(page).toLowerCase();
    for (const bad of ['free trial', 'trial', 'refund', 'money-back', 'guarantee', 'street', 'suite', 'llc', 'inc.', 'governing law', '$149', 'priority support']) {
      assert.equal(html.includes(bad), false, `${page} says ${bad}`);
    }
    assert.equal(/\$7(?!9)/.test(html), false, `${page} says $7`);
  }
  const terms = read('terms.html');
  assert.match(terms, /\$5 a month/);
  assert.match(terms, /\$39 a year/);
  assert.match(terms, /\$79, paid once/);
  const privacy = read('privacy.html');
  for (const fact of ['Supabase', 'Anthropic', 'Stripe', 'Feedback', 'saved', 'local storage']) {
    assert.match(privacy, new RegExp(fact), fact);
  }
});
