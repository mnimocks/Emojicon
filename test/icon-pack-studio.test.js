const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const generateIcons = require('../api/generate-icons');
const { handleIconPack, validatePackBody, wrapPackSvg, PACK_TIMEOUT_MS, HOBBY_FUNCTION_TIMEOUT_MS, MAX_AI_CALLS } = require('../lib/icon-pack');
const { activePro, signedInPro } = require('../lib/pro');
const { createRateLimiter } = require('../lib/rate-limit');
const { sanitizeSvg, sanitizeSvgMarkup, decodeEntities } = require('../svg-sanitize');
const { processSvg, rewritePaint, normalizeStrokeWeight, normalizeViewBox } = require('../svg-studio');
const { sanitizeSvgMarkup: studioSanitize } = require('../pro-studio');
const { buildSavedRow } = require('../saved-library');
const PasswordReset = require('../lib/password-reset');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const USER = { id: 'user-1', email: 'pro@example.com' };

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

function profileClient({ user = USER, token = 'good-token', profile = { tier: 'pro_lifetime' } } = {}) {
  const calls = { ai: 0, profiles: 0 };
  return {
    calls,
    auth: {
      async getUser(given) {
        if (given !== token) return { data: { user: null }, error: { message: 'bad' } };
        return { data: { user }, error: null };
      },
    },
    from(table) {
      assert.equal(table, 'profiles');
      calls.profiles += 1;
      const builder = {
        select() { return builder; },
        eq() { return builder; },
        async maybeSingle() { return { data: profile, error: null }; },
      };
      return builder;
    },
  };
}

function packIconsPayload(count, style) {
  const icons = [];
  for (let i = 0; i < count; i++) {
    const paths = style === 'solid' || style === 'duotone' || style === 'pixel'
      ? `<rect x="4" y="4" width="16" height="16" fill="#18181b"/><circle cx="${6 + i}" cy="12" r="2" fill="#a1a1aa"/>`
      : `<circle cx="12" cy="12" r="${5 + (i % 3)}"/><path d="M8 12 H16"/>`;
    icons.push({ name: 'icon-' + (i + 1), paths });
  }
  return JSON.stringify({ icons });
}

function anthropicFor(count, style, { hang = false, fail = false, calls } = {}) {
  return {
    messages: {
      async create() {
        if (calls) calls.ai += 1;
        if (hang) return new Promise(() => {});
        if (fail) {
          const err = new Error('upstream exploded sk-ant-secret');
          err.status = 500;
          throw err;
        }
        return {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: packIconsPayload(count, style) }],
        };
      },
    },
  };
}

async function callPack(body, { token = 'good-token', client, anthropic, packLimiter, timeoutMs } = {}) {
  const res = mockRes();
  await generateIcons({
    method: 'POST',
    headers: token ? { authorization: 'Bearer ' + token } : {},
    body,
  }, res, {
    client: client || profileClient(),
    anthropic: anthropic || anthropicFor(body.count || 8, body.style || 'outline'),
    packLimiter: packLimiter || { check() { return { ok: true, remaining: 3, retryAfterMs: 0 }; } },
    timeoutMs,
    limiter: { check() { return { ok: true, remaining: 9, retryAfterMs: 0 }; } },
  });
  return res;
}

test('pack generation refuses signed-out users with 401 before any AI call', async () => {
  const client = profileClient();
  const anthropic = anthropicFor(8, 'outline', { calls: client.calls });
  const missing = await callPack({ mode: 'pack', theme: 'weather', count: 8, style: 'outline' }, { token: null, client, anthropic });
  assert.equal(missing.statusCode, 401);
  assert.match(missing.body.error, /Log in/);
  const forged = await callPack({ mode: 'pack', theme: 'weather', isPro: true, tier: 'pro_lifetime' }, { token: 'forged', client, anthropic });
  assert.equal(forged.statusCode, 401);
  assert.equal(client.calls.ai, 0);
});

test('pack generation refuses a Free user with an upgrade response and ignores a forged client flag', async () => {
  const client = profileClient({ profile: { tier: 'free' } });
  const anthropic = anthropicFor(8, 'outline', { calls: client.calls });
  const res = await callPack({
    mode: 'pack',
    theme: 'weather',
    count: 8,
    style: 'outline',
    isPro: true,
    tier: 'pro_lifetime',
    pro: true,
  }, { client, anthropic });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.upgrade, true);
  assert.match(res.body.error, /Pro/);
  assert.equal(client.calls.ai, 0);
  assert.equal(client.calls.profiles, 1);
});

test('an expired monthly plan is treated as Free for packs', async () => {
  const client = profileClient({ profile: { tier: 'pro_monthly', tier_expires_at: '2000-01-01T00:00:00Z' } });
  const anthropic = anthropicFor(8, 'outline', { calls: client.calls });
  const res = await callPack({ mode: 'pack', theme: 'weather', style: 'outline' }, { client, anthropic });
  assert.equal(res.statusCode, 403);
  assert.equal(client.calls.ai, 0);
  assert.equal(activePro({ tier: 'pro_monthly', tier_expires_at: '2000-01-01T00:00:00Z' }), false);
});

test('a Pro user can generate a named pack in the chosen style and size', async () => {
  const res = await callPack({ mode: 'pack', theme: 'weather UI', count: 8, style: 'outline' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.icons.length, 8);
  assert.equal(res.body.style, 'outline');
  assert.equal(res.body.partial, false);
  for (const icon of res.body.icons) {
    assert.ok(icon.name);
    assert.match(icon.svg, /<svg\b/);
    assert.match(icon.svg, /viewBox="0 0 24 24"/);
  }
  const solid = await callPack({
    mode: 'pack',
    subjects: ['home', 'search', 'user', 'bell', 'lock', 'mail', 'calendar', 'settings', 'star'],
    count: 9,
    style: 'solid',
  }, { anthropic: anthropicFor(9, 'solid') });
  assert.equal(solid.statusCode, 200);
  assert.equal(solid.body.icons.length, 9);
  assert.equal(solid.body.style, 'solid');
});

test('pack input is bounded and a hostile reference SVG is sanitized before the prompt', async () => {
  const tooBig = validatePackBody({ theme: 'x'.repeat(500), style: 'outline', count: 99 });
  assert.equal(tooBig.ok, true);
  assert.equal(tooBig.theme.length <= 200, true);
  assert.equal(tooBig.count, 12);
  const badStyle = validatePackBody({ theme: 'weather', style: 'neon' });
  assert.equal(badStyle.ok, false);
  const dirty = validatePackBody({
    theme: 'brand',
    style: 'match',
    referenceSvg: '<svg onload="alert(1)"><script>alert(1)</script><circle cx="12" cy="12" r="6"/></svg>',
  });
  assert.equal(dirty.ok, true);
  assert.equal(dirty.referenceSvg.includes('script'), false);
  assert.equal(dirty.referenceSvg.includes('onload'), false);
  const huge = validatePackBody({ theme: 'brand', style: 'match', referenceSvg: '<svg>' + 'x'.repeat(30000) + '</svg>' });
  assert.equal(huge.ok, false);
});

test('the free 4-icon mode stays unchanged for a signed-in user', async () => {
  const res = mockRes();
  const client = {
    auth: {
      async getUser() { return { data: { user: USER }, error: null }; },
    },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: { tier: 'pro_lifetime' }, error: null }; },
      };
    },
  };
  await generateIcons({
    method: 'POST',
    headers: { authorization: 'Bearer good-token' },
    body: { prompt: 'cat' },
  }, res, {
    client,
    limiter: { check() { return { ok: true, remaining: 9, retryAfterMs: 0 }; } },
    anthropic: {
      messages: {
        async create() {
          return {
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: '{"icons":[{"name":"cat","paths":"<circle cx=\\"12\\" cy=\\"12\\" r=\\"6\\"/>"}]}' }],
          };
        },
      },
    },
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body), ['svgs']);
  assert.equal(res.body.svgs.length, 1);
  assert.match(res.body.svgs[0], /stroke-width="1.75"/);
  const src = read('api/generate-icons.js');
  assert.equal(/pro_lifetime|pro_monthly|requirePro/.test(src), false);
});

test('packs use a tighter rate limit than the free generator', async () => {
  const packLimiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 1_000 });
  const first = await callPack({ mode: 'pack', theme: 'weather', style: 'outline', count: 8 }, { packLimiter });
  assert.equal(first.statusCode, 200);
  const blocked = await callPack({ mode: 'pack', theme: 'weather', style: 'outline', count: 8 }, { packLimiter });
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.body.error, /packs/);
});

test('partial packs, model errors, and timeouts return clear messages', async () => {
  const partial = await callPack(
    { mode: 'pack', theme: 'weather', style: 'outline', count: 8 },
    { anthropic: anthropicFor(3, 'outline') },
  );
  assert.equal(partial.statusCode, 200);
  assert.equal(partial.body.partial, true);
  assert.equal(partial.body.icons.length, 3);
  assert.match(partial.body.message, /3 of 8/);

  const failed = await callPack(
    { mode: 'pack', theme: 'weather', style: 'outline', count: 8 },
    { anthropic: anthropicFor(8, 'outline', { fail: true }) },
  );
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.body.error, 'Could not generate the icon pack. Try again later.');
  assert.equal(String(failed.body.error).includes('sk-ant-secret'), false);

  const timed = await callPack(
    { mode: 'pack', theme: 'weather', style: 'outline', count: 8 },
    { anthropic: anthropicFor(8, 'outline', { hang: true }), timeoutMs: 40 },
  );
  assert.equal(timed.statusCode, 504);
  assert.match(timed.body.error, /too long/);
  assert.ok(PACK_TIMEOUT_MS < HOBBY_FUNCTION_TIMEOUT_MS);
  assert.equal(MAX_AI_CALLS, 2);
});

test('sanitizer drops scripts, handlers, foreignObject, animation, entities, and external refs', () => {
  const dirty = `<!DOCTYPE svg [<!ENTITY xxe "javascript:alert(1)">]>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)">
      <script>alert(1)</script>
      <foreignObject><div>x</div></foreignObject>
      <a href="javascript:alert(1)"><circle cx="2" cy="2" r="1"/></a>
      <use href="https://evil.example/x.svg#a"/>
      <use href="#ok"/>
      <circle id="ok" cx="12" cy="12" r="6"/>
      <animate attributeName="href" to="javascript:alert(1)"/>
      <set attributeName="onload" to="alert(1)"/>
      <path d="M0 0" style="fill:url(https://evil.example/x); background:url(javascript:alert(1))"/>
      <path d="M1 1" fill="url(#grad)"/>
      <defs>
        <linearGradient id="grad"><stop offset="0" stop-color="#fff"/></linearGradient>
        <clipPath id="c"><rect width="4" height="4"/></clipPath>
        <mask id="m"><rect width="4" height="4" fill="#fff"/></mask>
      </defs>
      <rect width="4" height="4" clip-path="url(#c)" mask="url(#m)"/>
    </svg>`;
  const result = sanitizeSvg(dirty);
  assert.equal(result.ok, true);
  assert.equal(/script|onload|foreignObject|javascript:|animate|<set|<!DOCTYPE|<!ENTITY|https:\/\/evil/i.test(result.svg), false);
  assert.match(result.svg, /linearGradient/);
  assert.match(result.svg, /clipPath/);
  assert.match(result.svg, /<mask /);
  assert.match(result.svg, /href="#ok"/);
  assert.ok(result.removed.length > 0);
  const plated = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#ffffff" stroke="none" data-icon-bg="1"/><circle cx="12" cy="12" r="6"/></svg>');
  assert.equal(plated.ok, true);
  assert.match(plated.svg, /data-icon-bg="1"/);

  const encoded = sanitizeSvg('<svg viewBox="0 0 8 8"><a href="javascript&#58;alert(1)"></a><circle cx="4" cy="4" r="2"/></svg>');
  assert.equal(encoded.ok, true);
  assert.equal(/javascript/i.test(encoded.svg), false);
  assert.equal(decodeEntities('javascript&#58;alert(1)').includes('javascript:'), true);

  const nested = '<svg>' + '<g>'.repeat(40) + '<circle cx="1" cy="1" r="1"/>' + '</g>'.repeat(40) + '</svg>';
  const deep = sanitizeSvg(nested);
  assert.equal(deep.ok, false);
  assert.match(deep.error, /nested too deeply/);

  const huge = sanitizeSvg('<svg>' + 'x'.repeat(90 * 1024) + '</svg>');
  assert.equal(huge.ok, false);
  assert.match(huge.error, /too large/);
});

test('studio and preview sanitizers share the hardened cleaner', () => {
  const dirty = '<svg viewBox="0 0 8 8"><animate attributeName="href" to="javascript&#58;alert(1)"/><set attributeName="onclick" to="alert(1)"/><circle cx="4" cy="4" r="2"/></svg>';
  const clean = studioSanitize(dirty);
  assert.equal(/animate|<set|javascript/i.test(clean), false);
  assert.match(clean, /<circle /);
  assert.equal(sanitizeSvgMarkup(dirty), clean);
  const home = read('index.html');
  assert.match(home, /svg-sanitize\.js/);
  assert.match(read('pro-studio.js'), /SvgSanitize/);
});

test('recoloring and stroke normalization rewrite paint and stroke-width', () => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><path d="M4 4 H20" stroke="#000" stroke-width="4" fill="none"/><rect x="8" y="8" width="8" height="8" fill="#f00"/></svg>';
  const painted = rewritePaint(source, '#6366f1');
  assert.match(painted, /stroke="#6366f1"/);
  assert.match(painted, /fill="#6366f1"/);
  const stroked = normalizeStrokeWeight(painted, 1.75);
  assert.match(stroked, /stroke-width="1.75"/);
  assert.equal(stroked.includes('stroke-width="4"'), false);
  const boxed = normalizeViewBox(source, { fit24: true });
  assert.match(boxed, /viewBox="0 0 24 24"/);
  const processed = processSvg(source, { color: '#10b981', strokeWidth: 2, fit24: true, background: 'transparent' });
  assert.equal(processed.ok, true);
  assert.match(processed.svg, /#10b981/);
  assert.match(processed.svg, /stroke-width="2"/);
  assert.match(processed.svg, /viewBox="0 0 24 24"/);
});

test('uploaded SVGs save as kind icon using the existing saved_icons row shape', () => {
  const row = buildSavedRow({
    userId: 'user-1',
    name: 'Uploaded mark',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/></svg>',
    kind: 'icon',
  });
  assert.equal(row.kind, undefined);
  assert.equal(row.user_id, 'user-1');
  assert.equal(row.name, 'Uploaded mark');
  assert.match(row.svg, /<svg/);
  const sql = read('supabase/saved_icons.sql') + read('supabase/saved_library_edits.sql');
  assert.match(sql, /kind in \('icon', 'emoji'\)/);
  const home = read('index.html');
  assert.match(home, /saveGeneratedItem\(safeStudio, document\.getElementById\('svg-studio-name'\)\.value, 'icon'\)/);
  assert.match(home, /SavedLibrary\.buildSavedRow\(\{ userId: currentUser\.id, name, svg: toSave, kind \}\)/);
});

test('a malformed auth hash does not throw during redirect parsing', () => {
  assert.doesNotThrow(() => PasswordReset.readAuthRedirectError({ hash: '#error=%ZZ&error_description=%E0%A4%A' }));
  const info = PasswordReset.readAuthRedirectError({ hash: '#error=access_denied&error_description=bad%ZZvalue' });
  assert.equal(info.error, 'access_denied');
  assert.equal(typeof info.description, 'string');
  const home = read('index.html');
  assert.match(home, /PasswordReset\.readAuthRedirectError\(window\.location\)/);
});

test('free users see pack and studio with a Pro badge and the existing upgrade path', () => {
  const home = read('index.html');
  assert.match(home, /id="icon-pack-open-btn"/);
  assert.match(home, /id="svg-studio-open-btn"/);
  assert.match(home, /Icon Pack/);
  assert.match(home, /SVG Studio/);
  assert.match(home, /function requirePackFeature\(\) \{\s*if \(!currentUser\) \{ showAuthModal\(\); return false; \}\s*if \(!isPro\(\)\) \{ showProModal\(\); return false; \}/);
  assert.match(home, /mode: 'pack'/);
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

test('signedInPro reads the stored profile rather than a request flag', async () => {
  const client = profileClient({ profile: { tier: 'free' } });
  const denied = await signedInPro({ headers: { authorization: 'Bearer good-token' }, body: { isPro: true } }, client);
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  const allowed = await signedInPro({ headers: { authorization: 'Bearer good-token' } }, profileClient());
  assert.equal(allowed.ok, true);
});

test('outline pack wrapping keeps the shared 24 grid stroke', () => {
  const svg = wrapPackSvg('<circle cx="12" cy="12" r="6"/>', 'outline');
  assert.match(svg, /stroke-width="1.75"/);
  assert.match(svg, /viewBox="0 0 24 24"/);
});
