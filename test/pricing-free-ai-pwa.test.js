const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Stripe = require('stripe');
const handleCheckout = require('../api/create-checkout-session');
const handleWebhook = require('../api/webhook');
const generateIcons = require('../api/generate-icons');
const generateEmojis = require('../api/generate-emojis');
const { PRICE_MONTHLY, PRICE_ANNUAL, PRICE_LIFETIME, PRICE_LIFETIME_LEGACY } = require('../lib/prices');
const { activePro } = require('../lib/pro');

const USER = { id: 'user-1', email: 'buyer@example.com' };
const PERIOD_END = 1767225600;
const PERIOD_ISO = '2026-01-01T00:00:00.000Z';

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

function authClient(user) {
  return {
    auth: {
      async getUser(token) {
        if (token !== 'good-token') return { data: { user: null }, error: { message: 'invalid JWT' } };
        return { data: { user }, error: null };
      },
    },
  };
}

function checkoutStripe() {
  const calls = [];
  return {
    calls,
    checkout: {
      sessions: {
        async create(params) {
          calls.push(params);
          return { url: 'https://checkout.stripe.com/c/pay/cs_test' };
        },
      },
    },
  };
}

async function callCheckout(priceId) {
  const stripe = checkoutStripe();
  const res = mockRes();
  await handleCheckout({
    method: 'POST',
    headers: { host: 'www.getemojicon.com', authorization: 'Bearer good-token' },
    body: { priceId },
  }, res, {
    client: authClient(USER),
    stripe,
    env: { STRIPE_SECRET_KEY: 'sk_test_x' },
  });
  return { res, stripe };
}

function memoryProfiles(initial = {}) {
  const rows = { ...initial };
  const api = {
    rows,
    from(table) {
      assert.equal(table, 'profiles');
      const state = { filters: [] };
      const runSelect = () => Object.values(rows).find((item) => {
        const idEq = state.filters.find((f) => f[0] === 'id');
        const customerEq = state.filters.find((f) => f[0] === 'stripe_customer_id');
        if (idEq && item.id !== idEq[1]) return false;
        if (customerEq && item.stripe_customer_id !== customerEq[1]) return false;
        return true;
      }) || null;
      const builder = {
        select() { return builder; },
        eq(column, value) { state.filters.push([column, value]); return builder; },
        async maybeSingle() { return { data: runSelect(), error: null }; },
        async upsert(values) {
          rows[values.id] = { ...(rows[values.id] || {}), ...values };
          return { data: rows[values.id], error: null };
        },
        update(values) {
          const updateBuilder = {
            eq(column, value) {
              state.filters.push([column, value]);
              return updateBuilder;
            },
            then(resolve, reject) {
              return Promise.resolve().then(async () => {
                const row = runSelect();
                if (row) Object.assign(row, values);
                return { data: row, error: null };
              }).then(resolve, reject);
            },
          };
          return updateBuilder;
        },
      };
      return builder;
    },
  };
  return api;
}

function webhookStripe(subs = {}) {
  return {
    subscriptions: {
      async retrieve(id) {
        if (!subs[id]) throw new Error('missing subscription ' + id);
        return subs[id];
      },
    },
    webhooks: Stripe('sk_test_webhook').webhooks,
  };
}

async function postWebhook(event, { client, stripe } = {}) {
  const payload = Buffer.from(JSON.stringify(event));
  const stripeClient = stripe || webhookStripe();
  const header = stripeClient.webhooks.generateTestHeaderString({ payload: payload.toString(), secret: 'whsec_test' });
  const res = mockRes();
  await handleWebhook({
    method: 'POST',
    headers: { 'stripe-signature': header },
    body: payload,
  }, res, {
    client,
    stripe: stripeClient,
    env: { STRIPE_WEBHOOK_SECRET: 'whsec_test' },
  });
  return res;
}

function quotaClient({ user = USER, token = 'good-token', profile }) {
  const state = {
    profile: { id: user.id, free_ai_generations_used: 0, ...(profile || { tier: 'free' }) },
    consumeCalls: 0,
    refundCalls: 0,
  };
  const client = {
    state,
    auth: {
      async getUser(given) {
        if (given !== token) return { data: { user: null }, error: { message: 'bad' } };
        return { data: { user }, error: null };
      },
    },
    from(table) {
      assert.equal(table, 'profiles');
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: { ...state.profile }, error: null }; },
      };
    },
    async rpc(name, args) {
      if (name === 'consume_free_ai_generation') {
        state.consumeCalls += 1;
        const limit = (args && args.p_limit) || 2;
        if (state.profile.free_ai_generations_used >= limit) {
          return {
            data: [{ reserved: false, used: state.profile.free_ai_generations_used, remaining: 0 }],
            error: null,
          };
        }
        state.profile.free_ai_generations_used += 1;
        return {
          data: [{
            reserved: true,
            used: state.profile.free_ai_generations_used,
            remaining: Math.max(0, limit - state.profile.free_ai_generations_used),
          }],
          error: null,
        };
      }
      if (name === 'refund_free_ai_generation') {
        state.refundCalls += 1;
        state.profile.free_ai_generations_used = Math.max(0, state.profile.free_ai_generations_used - 1);
        return { data: state.profile.free_ai_generations_used, error: null };
      }
      throw new Error('unexpected rpc ' + name);
    },
  };
  return client;
}

function okAnthropic() {
  return {
    messages: {
      async create() {
        return {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: '{"icons":[{"name":"cat","paths":"<circle cx=\\"12\\" cy=\\"12\\" r=\\"6\\"/>"}]}' }],
        };
      },
    },
  };
}

async function callGenerate(handler, { token = 'good-token', client, anthropic, body = { prompt: 'cat' } } = {}) {
  const res = mockRes();
  await handler({
    method: 'POST',
    headers: token ? { authorization: 'Bearer ' + token } : {},
    body,
  }, res, {
    client,
    limiter: { check() { return { ok: true, remaining: 9, retryAfterMs: 0 }; } },
    anthropic: anthropic || okAnthropic(),
  });
  return res;
}

function pngSize(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true, file);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

test('checkout accepts the three live prices and rejects unknown or retired IDs', async () => {
  const monthly = await callCheckout(PRICE_MONTHLY);
  assert.equal(monthly.res.statusCode, 200);
  assert.equal(monthly.stripe.calls[0].mode, 'subscription');
  assert.equal(monthly.stripe.calls[0].subscription_data, undefined);

  const annual = await callCheckout(PRICE_ANNUAL);
  assert.equal(annual.res.statusCode, 200);
  assert.equal(annual.stripe.calls[0].mode, 'subscription');
  assert.equal(annual.stripe.calls[0].line_items[0].price, PRICE_ANNUAL);

  const lifetime = await callCheckout(PRICE_LIFETIME);
  assert.equal(lifetime.res.statusCode, 200);
  assert.equal(lifetime.stripe.calls[0].mode, 'payment');

  for (const priceId of [PRICE_LIFETIME_LEGACY, 'price_old', '']) {
    const denied = await callCheckout(priceId);
    assert.equal(denied.res.statusCode, 400);
  }
});

test('webhook grants pro_annual for yearly subscriptions in pre-basil and dahlia shapes', async () => {
  const legacyClient = memoryProfiles();
  const legacyStripe = webhookStripe({
    sub_year: {
      id: 'sub_year',
      customer: 'cus_1',
      status: 'active',
      current_period_end: PERIOD_END,
      items: { data: [{ price: { id: PRICE_ANNUAL, recurring: { interval: 'year' } } }] },
    },
  });
  const legacy = await postWebhook({
    type: 'checkout.session.completed',
    data: {
      object: {
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
        subscription: 'sub_year',
      },
    },
  }, { client: legacyClient, stripe: legacyStripe });
  assert.equal(legacy.statusCode, 200);
  assert.equal(legacyClient.rows['user-1'].tier, 'pro_annual');
  assert.equal(legacyClient.rows['user-1'].tier_expires_at, PERIOD_ISO);

  const dahliaClient = memoryProfiles();
  const dahliaStripe = webhookStripe({
    sub_year: {
      id: 'sub_year',
      customer: { id: 'cus_1' },
      status: 'active',
      items: {
        data: [{
          current_period_end: PERIOD_END,
          price: { id: PRICE_ANNUAL, recurring: { interval: 'year' } },
        }],
      },
    },
  });
  const dahlia = await postWebhook({
    type: 'checkout.session.completed',
    data: {
      object: {
        mode: 'subscription',
        payment_status: 'paid',
        metadata: { supabase_user_id: 'user-1' },
        customer: { id: 'cus_1' },
        subscription: { id: 'sub_year' },
      },
    },
  }, { client: dahliaClient, stripe: dahliaStripe });
  assert.equal(dahlia.statusCode, 200);
  assert.equal(dahliaClient.rows['user-1'].tier, 'pro_annual');
  assert.equal(handleWebhook.subscriptionTier({
    items: { data: [{ plan: { interval: 'year' } }] },
  }), 'pro_annual');
});

test('a canceled yearly subscription does not downgrade a lifetime user', async () => {
  const client = memoryProfiles({
    'user-9': { id: 'user-9', tier: 'pro_lifetime', stripe_customer_id: 'cus_9', stripe_subscription_id: 'sub_year' },
  });
  const res = await postWebhook({
    type: 'customer.subscription.deleted',
    data: {
      object: {
        id: 'sub_year',
        customer: 'cus_9',
        status: 'canceled',
        items: { data: [{ price: { recurring: { interval: 'year' } }, current_period_end: PERIOD_END }] },
      },
    },
  }, { client });
  assert.equal(res.statusCode, 200);
  assert.equal(client.rows['user-9'].tier, 'pro_lifetime');
});

test('annual Pro is active until tier_expires_at, same as monthly', () => {
  assert.equal(activePro({ tier: 'pro_annual' }), true);
  assert.equal(activePro({ tier: 'pro_annual', tier_expires_at: '2999-01-01T00:00:00Z' }), true);
  assert.equal(activePro({ tier: 'pro_annual', tier_expires_at: '2000-01-01T00:00:00Z' }), false);
});

test('signed-out generators return 401 asking the caller to sign in', async () => {
  for (const handler of [generateIcons, generateEmojis]) {
    const res = await callGenerate(handler, { token: null, client: quotaClient({ profile: { tier: 'free' } }) });
    assert.equal(res.statusCode, 401);
    assert.match(res.body.error, /Sign in to get 2 free AI generations/);
  }
});

test('a Free user gets two generations, then 403 FREE_AI_LIMIT_REACHED', async () => {
  const client = quotaClient({ profile: { tier: 'free', free_ai_generations_used: 0 } });
  const first = await callGenerate(generateIcons, { client });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.freeGenerationsRemaining, 1);

  const second = await callGenerate(generateEmojis, { client });
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.freeGenerationsRemaining, 0);

  const third = await callGenerate(generateIcons, { client });
  assert.equal(third.statusCode, 403);
  assert.equal(third.body.code, 'FREE_AI_LIMIT_REACHED');
  assert.equal(third.body.freeGenerationsRemaining, 0);
  assert.equal(client.state.profile.free_ai_generations_used, 2);
});

test('an Anthropic failure refunds the reserved free try', async () => {
  const client = quotaClient({ profile: { tier: 'free', free_ai_generations_used: 0 } });
  const res = await callGenerate(generateIcons, {
    client,
    anthropic: {
      messages: {
        async create() { throw new Error('upstream down'); },
      },
    },
  });
  assert.equal(res.statusCode, 500);
  assert.equal(client.state.refundCalls, 1);
  assert.equal(client.state.profile.free_ai_generations_used, 0);
});

test('an active Pro user bypasses the free quota, including annual', async () => {
  for (const tier of ['pro_monthly', 'pro_annual', 'pro_lifetime']) {
    const client = quotaClient({
      profile: { tier, tier_expires_at: '2999-01-01T00:00:00Z', free_ai_generations_used: 2 },
    });
    const res = await callGenerate(generateIcons, { client });
    assert.equal(res.statusCode, 200, tier);
    assert.equal(res.body.freeGenerationsRemaining, undefined);
    assert.equal(client.state.consumeCalls, 0, tier);
  }
});

test('Free users cannot start a Pro icon pack on a free try', async () => {
  const client = quotaClient({ profile: { tier: 'free', free_ai_generations_used: 0 } });
  const res = await callGenerate(generateIcons, {
    client,
    body: { mode: 'pack', theme: 'weather', style: 'outline', count: 8 },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(client.state.consumeCalls, 0);
});

test('the SQL migration allows pro_annual and locks free-generation helpers to service_role', () => {
  const sql = fs.readFileSync('supabase/pricing_annual_free_ai.sql', 'utf8');
  assert.match(sql, /pro_annual/);
  assert.match(sql, /free_ai_generations_used integer not null default 0/);
  assert.match(sql, /consume_free_ai_generation/);
  assert.match(sql, /refund_free_ai_generation/);
  assert.match(sql, /revoke all on function public\.consume_free_ai_generation\(uuid, integer\) from public/);
  assert.match(sql, /revoke all on function public\.consume_free_ai_generation\(uuid, integer\) from anon/);
  assert.match(sql, /revoke all on function public\.consume_free_ai_generation\(uuid, integer\) from authenticated/);
  assert.match(sql, /grant execute on function public\.consume_free_ai_generation\(uuid, integer\) to service_role/);
  assert.match(sql, /p\.tier in \('pro_monthly', 'pro_annual'\)/);
});

test('PWA manifest is valid JSON and points at real PNG icons', () => {
  const manifest = JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'));
  assert.equal(manifest.name, 'GetEmojicon');
  assert.equal(manifest.short_name, 'GetEmojicon');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.theme_color);
  assert.ok(manifest.background_color);
  const sizes = new Set(manifest.icons.map((icon) => icon.sizes + ':' + (icon.purpose || 'any')));
  assert.equal(sizes.has('192x192:any'), true);
  assert.equal(sizes.has('512x512:any'), true);
  assert.equal([...manifest.icons].some((icon) => icon.sizes === '512x512' && String(icon.purpose).includes('maskable')), true);
  for (const icon of manifest.icons) {
    const file = icon.src.replace(/^\//, '');
    assert.equal(fs.existsSync(file), true, file);
    const size = pngSize(file);
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(size.width, w);
    assert.equal(size.height, h);
  }
  const apple = pngSize('icons/apple-touch-icon.png');
  assert.deepEqual(apple, { width: 180, height: 180 });

  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /rel="manifest"/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(html, /apple-touch-icon/);
  assert.match(html, /serviceWorker\.register\('\/sw\.js'\)/);
});

function icoSizes(file) {
  const data = fs.readFileSync(file);
  assert.equal(data.readUInt16LE(0), 0, file);
  assert.equal(data.readUInt16LE(2), 1, file);
  const count = data.readUInt16LE(4);
  const sizes = [];
  for (let i = 0; i < count; i += 1) {
    const offset = 6 + i * 16;
    sizes.push({
      width: data[offset] || 256,
      height: data[offset + 1] || 256,
    });
  }
  return sizes;
}

test('browser-tab favicons match the 4-icon PWA logo', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.equal(html.includes('data:image/svg+xml'), false);
  assert.equal(html.includes('%E2%9C%A8'), false);
  assert.match(html, /rel="icon" href="\/favicon\.ico"/);
  assert.match(html, /href="\/favicon-32x32\.png"/);
  assert.match(html, /href="\/favicon-16x16\.png"/);

  assert.deepEqual(pngSize('favicon-16x16.png'), { width: 16, height: 16 });
  assert.deepEqual(pngSize('favicon-32x32.png'), { width: 32, height: 32 });
  assert.deepEqual(icoSizes('favicon.ico'), [
    { width: 16, height: 16 },
    { width: 32, height: 32 },
    { width: 48, height: 48 },
  ]);

  const sw = fs.readFileSync('sw.js', 'utf8');
  assert.match(sw, /getemojicon-static-v8/);
  assert.match(sw, /\/favicon\.ico/);
  assert.match(sw, /\/favicon-16x16\.png/);
  assert.match(sw, /\/favicon-32x32\.png/);
  assert.match(sw, /\/favicon-bundle\.js/);
  assert.match(sw, /\/emoji-pack\.js/);
  assert.match(sw, /\/animated-micro-icons\.js/);
  assert.match(sw, /\/variant-generator\.js/);
  assert.match(sw, /\/brand-kit\.js/);
});

test('the service worker skips API, non-GET, and cross-origin requests', () => {
  const src = fs.readFileSync('sw.js', 'utf8');
  assert.match(src, /request\.method !== 'GET'/);
  assert.match(src, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(src, /url\.origin !== self\.location\.origin/);
  assert.match(src, /network-first|fetch\(request\)/);
  const apiDir = fs.readdirSync('api').filter((name) => name.endsWith('.js'));
  assert.deepEqual(apiDir.sort(), [
    'account.js',
    'create-checkout-session.js',
    'feedback-notify.js',
    'generate-emojis.js',
    'generate-icons.js',
    'library.js',
    'webhook.js',
  ]);
});
