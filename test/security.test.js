const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const Stripe = require('stripe');
const handleCheckout = require('../api/create-checkout-session');
const handleWebhook = require('../api/webhook');
const generateIcons = require('../api/generate-icons');
const generateEmojis = require('../api/generate-emojis');
const { createRateLimiter } = require('../lib/rate-limit');
const { publicOrigin } = require('../lib/origin');

const MONTHLY = handleCheckout.PRICE_MONTHLY;
const ANNUAL = handleCheckout.PRICE_ANNUAL;
const LIFETIME = handleCheckout.PRICE_LIFETIME;
const LEGACY_LIFETIME = 'price_1TYtvY431kZmrI5QzSj3CCoz';
const USER = { id: 'user-1', email: 'buyer@example.com' };

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    ended: false,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    end() { this.ended = true; return this; },
  };
}

function authClient(user, { fail = false } = {}) {
  return {
    auth: {
      async getUser(token) {
        if (fail || token !== 'good-token') return { data: { user: null }, error: { message: 'invalid JWT' } };
        return { data: { user }, error: null };
      },
    },
  };
}

function checkoutStripe({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    checkout: {
      sessions: {
        async create(params) {
          calls.push(params);
          if (fail) throw new Error('No such price: price_secret_live');
          return { url: 'https://checkout.stripe.com/c/pay/cs_test' };
        },
      },
    },
  };
}

async function callCheckout(body, { token, client, stripe, env, headers } = {}) {
  const res = mockRes();
  await handleCheckout({
    method: 'POST',
    headers: {
      host: 'www.getemojicon.com',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(headers || {}),
    },
    body,
  }, res, {
    client: client === undefined ? authClient(USER) : client,
    stripe: stripe === undefined ? checkoutStripe() : stripe,
    env: env || { STRIPE_SECRET_KEY: 'sk_test_x' },
  });
  return res;
}

test('checkout rejects a missing or invalid session with 401', async () => {
  const missing = await callCheckout({ priceId: MONTHLY, userId: 'attacker' }, { token: null });
  assert.equal(missing.statusCode, 401);
  assert.equal(missing.body.error, 'Log in again first');

  const forged = await callCheckout({ priceId: MONTHLY, userId: 'attacker' }, { token: 'forged' });
  assert.equal(forged.statusCode, 401);
});

test('checkout uses the verified user, not a client-supplied userId or email', async () => {
  const stripe = checkoutStripe();
  const res = await callCheckout({
    priceId: MONTHLY,
    userId: 'attacker-id',
    userEmail: 'attacker@evil.test',
  }, { token: 'good-token', stripe });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.url, 'https://checkout.stripe.com/c/pay/cs_test');
  assert.equal(stripe.calls.length, 1);
  assert.equal(stripe.calls[0].client_reference_id, USER.id);
  assert.equal(stripe.calls[0].customer_email, USER.email);
  assert.equal(stripe.calls[0].metadata.supabase_user_id, USER.id);
  assert.equal(stripe.calls[0].mode, 'subscription');
  assert.equal(stripe.calls[0].success_url, 'https://www.getemojicon.com/?payment=success');
});

test('checkout allowlists monthly, annual, and lifetime price IDs', async () => {
  const stripe = checkoutStripe();
  const denied = await callCheckout({ priceId: 'price_not_ours' }, { token: 'good-token', stripe });
  assert.equal(denied.statusCode, 400);
  assert.equal(denied.body.error, 'Unknown price');
  assert.equal(stripe.calls.length, 0);

  const legacy = await callCheckout({ priceId: LEGACY_LIFETIME }, { token: 'good-token', stripe });
  assert.equal(legacy.statusCode, 400);
  assert.equal(legacy.body.error, 'Unknown price');

  const annual = await callCheckout({ priceId: ANNUAL }, { token: 'good-token', stripe });
  assert.equal(annual.statusCode, 200);
  assert.equal(stripe.calls[0].mode, 'subscription');
  assert.equal(stripe.calls[0].line_items[0].price, ANNUAL);
  assert.equal(stripe.calls[0].subscription_data, undefined);

  const lifetime = await callCheckout({ priceId: LIFETIME }, { token: 'good-token', stripe });
  assert.equal(lifetime.statusCode, 200);
  assert.equal(stripe.calls[1].mode, 'payment');
  assert.equal(LIFETIME, 'price_1Uq5yK431kZmrI5Q2KIKb18K');
  assert.equal(ANNUAL, 'price_1Uq5yK431kZmrI5Q3GI12Cqw');
});

test('checkout ignores a spoofed Host header and hides Stripe errors', async () => {
  const stripe = checkoutStripe();
  const spoofed = await callCheckout({ priceId: MONTHLY }, {
    token: 'good-token',
    stripe,
    headers: { host: 'evil.example', origin: 'https://evil.example' },
  });
  assert.equal(spoofed.statusCode, 200);
  assert.equal(stripe.calls[0].success_url, 'https://www.getemojicon.com/?payment=success');
  assert.equal(stripe.calls[0].cancel_url, 'https://www.getemojicon.com/?payment=cancelled');

  const failed = await callCheckout({ priceId: MONTHLY }, {
    token: 'good-token',
    stripe: checkoutStripe({ fail: true }),
  });
  assert.equal(failed.statusCode, 500);
  assert.equal(failed.body.error, 'Could not start checkout. Try again later.');
  assert.equal(String(failed.body.error).includes('price_secret_live'), false);
});

test('safe origin accepts the production host and SITE_URL, and falls back otherwise', () => {
  assert.equal(publicOrigin({ headers: { host: 'www.getemojicon.com' } }, {}), 'https://www.getemojicon.com');
  assert.equal(publicOrigin({ headers: { host: 'localhost:3000' } }, {}), 'http://localhost:3000');
  assert.equal(publicOrigin({ headers: { host: 'evil.example' } }, {}), 'https://www.getemojicon.com');
  assert.equal(publicOrigin({ headers: { host: 'preview.example' } }, { SITE_URL: 'https://www.getemojicon.com' }), 'https://www.getemojicon.com');
});

test('the page sends a Bearer token for checkout and generators, and never a client userId', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  assert.match(html, /fetch\('\/api\/create-checkout-session'[\s\S]*Authorization: 'Bearer ' \+ token/);
  assert.match(html, /body: JSON\.stringify\(\{ priceId \}\)/);
  assert.equal(html.includes('userId: currentUser.id, userEmail: currentUser.email'), false);
  assert.match(html, /fetch\('\/api\/generate-icons'[\s\S]*Authorization: 'Bearer ' \+ token/);
  assert.match(html, /fetch\('\/api\/generate-emojis'[\s\S]*Authorization: 'Bearer ' \+ token/);
  assert.match(html, /#auth-modal \{ z-index: 600; \}/);
});

function memoryProfiles(initial = {}) {
  const rows = { ...initial };
  const calls = [];
  let failNext = null;
  const api = {
    rows,
    calls,
    fail(message) { failNext = message; },
    from(table) {
      assert.equal(table, 'profiles');
      const state = { filters: [] };
      const runSelect = () => {
        const idEq = state.filters.find((f) => f[0] === 'id');
        const customerEq = state.filters.find((f) => f[0] === 'stripe_customer_id');
        const row = Object.values(rows).find((item) => {
          if (idEq && item.id !== idEq[1]) return false;
          if (customerEq && item.stripe_customer_id !== customerEq[1]) return false;
          return true;
        }) || null;
        return row;
      };
      const builder = {
        select() { return builder; },
        eq(column, value) { state.filters.push([column, value]); return builder; },
        async maybeSingle() {
          calls.push(['select', state.filters.slice()]);
          if (failNext) {
            const message = failNext;
            failNext = null;
            return { data: null, error: { message } };
          }
          return { data: runSelect(), error: null };
        },
        async upsert(values) {
          calls.push(['upsert', values]);
          if (failNext) {
            const message = failNext;
            failNext = null;
            return { data: null, error: { message } };
          }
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
                calls.push(['update', values, state.filters.slice()]);
                if (failNext) {
                  const message = failNext;
                  failNext = null;
                  return { data: null, error: { message } };
                }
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
        if (!subs[id]) throw new Error('missing subscription');
        return subs[id];
      },
    },
    webhooks: Stripe('sk_test_webhook').webhooks,
  };
}

async function postWebhook(event, { secret = 'whsec_test', client, stripe, sign = true, signature } = {}) {
  const payload = Buffer.from(JSON.stringify(event));
  const stripeClient = stripe || webhookStripe({
    sub_1: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 1767225600 },
  });
  const header = signature != null
    ? signature
    : (sign ? stripeClient.webhooks.generateTestHeaderString({ payload: payload.toString(), secret }) : 'bad');
  const res = mockRes();
  await handleWebhook({
    method: 'POST',
    headers: { 'stripe-signature': header },
    body: payload,
  }, res, {
    client,
    stripe: stripeClient,
    env: { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: secret, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service' },
  });
  return res;
}

test('webhook signature failure returns 400 and writes nothing', async () => {
  const client = memoryProfiles();
  const res = await postWebhook({ type: 'checkout.session.completed', data: { object: {} } }, { client, sign: false });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Webhook Error');
  assert.equal(client.calls.length, 0);
});

test('webhook returns 500 when a Supabase write fails so Stripe retries', async () => {
  const client = memoryProfiles();
  client.fail('db down');
  const res = await postWebhook({
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_1',
        mode: 'payment',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
      },
    },
  }, { client });
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'Internal error');
  assert.equal(client.rows['user-1'], undefined);
});

test('unpaid checkout.session.completed is skipped; paid and async success upgrade', async () => {
  const unpaidClient = memoryProfiles();
  const unpaid = await postWebhook({
    id: 'evt_unpaid',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_unpaid',
        mode: 'payment',
        payment_status: 'unpaid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
      },
    },
  }, { client: unpaidClient });
  assert.equal(unpaid.statusCode, 200);
  assert.equal(unpaidClient.calls.length, 0);

  const paidClient = memoryProfiles();
  const paid = await postWebhook({
    id: 'evt_paid',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_paid',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
        subscription: 'sub_1',
      },
    },
  }, { client: paidClient });
  assert.equal(paid.statusCode, 200);
  assert.equal(paidClient.rows['user-1'].tier, 'pro_monthly');
  assert.equal(paidClient.rows['user-1'].stripe_subscription_id, 'sub_1');

  const asyncClient = memoryProfiles();
  const asyncPaid = await postWebhook({
    id: 'evt_async',
    type: 'checkout.session.async_payment_succeeded',
    data: {
      object: {
        id: 'cs_async',
        mode: 'payment',
        payment_status: 'paid',
        client_reference_id: 'user-2',
        customer: 'cus_2',
      },
    },
  }, { client: asyncClient });
  assert.equal(asyncPaid.statusCode, 200);
  assert.equal(asyncClient.rows['user-2'].tier, 'pro_lifetime');
});

test('customer.subscription.updated refreshes monthly Pro and keeps Lifetime', async () => {
  const monthly = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
  });
  const updated = await postWebhook({
    id: 'evt_upd',
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 1769904000 } },
  }, { client: monthly });
  assert.equal(updated.statusCode, 200);
  assert.equal(monthly.rows['user-1'].tier, 'pro_monthly');
  assert.equal(monthly.rows['user-1'].tier_expires_at, '2026-02-01T00:00:00.000Z');

  const lifetime = memoryProfiles({
    'user-9': { id: 'user-9', tier: 'pro_lifetime', stripe_customer_id: 'cus_9', stripe_subscription_id: 'sub_9' },
  });
  const kept = await postWebhook({
    id: 'evt_life',
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_9', customer: 'cus_9', status: 'canceled', current_period_end: 1769904000 } },
  }, { client: lifetime });
  assert.equal(kept.statusCode, 200);
  assert.equal(lifetime.rows['user-9'].tier, 'pro_lifetime');
});

test('incomplete subscription.updated after paid checkout keeps monthly Pro', async () => {
  const client = memoryProfiles();
  const paid = await postWebhook({
    id: 'evt_paid_then_incomplete',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_paid_inc',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
        subscription: 'sub_1',
      },
    },
  }, { client });
  assert.equal(paid.statusCode, 200);
  assert.equal(client.rows['user-1'].tier, 'pro_monthly');
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_1');

  const incomplete = await postWebhook({
    id: 'evt_incomplete',
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_1', customer: 'cus_1', status: 'incomplete', current_period_end: 1767225600 } },
  }, { client });
  assert.equal(incomplete.statusCode, 200);
  assert.equal(client.rows['user-1'].tier, 'pro_monthly');
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_1');

  const paused = await postWebhook({
    id: 'evt_paused',
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_1', customer: 'cus_1', status: 'paused', current_period_end: 1767225600 } },
  }, { client });
  assert.equal(paused.statusCode, 200);
  assert.equal(client.rows['user-1'].tier, 'pro_monthly');
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_1');
});

test('subscription.deleted with no profile returns 200; early updated still retries', async () => {
  const missing = memoryProfiles();
  const deleted = await postWebhook({
    id: 'evt_del_missing',
    type: 'customer.subscription.deleted',
    data: { object: { id: 'sub_gone', customer: 'cus_gone', status: 'canceled' } },
  }, { client: missing });
  assert.equal(deleted.statusCode, 200);
  assert.equal(missing.calls.some((call) => call[0] === 'update'), false);

  const early = await postWebhook({
    id: 'evt_upd_missing',
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 1767225600 } },
  }, { client: memoryProfiles() });
  assert.equal(early.statusCode, 500);
});

test('subscription.deleted does not downgrade a newer linked subscription', async () => {
  const client = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_new' },
  });
  const res = await postWebhook({
    id: 'evt_del_old',
    type: 'customer.subscription.deleted',
    data: { object: { id: 'sub_old', customer: 'cus_1', status: 'canceled' } },
  }, { client });
  assert.equal(res.statusCode, 200);
  assert.equal(client.rows['user-1'].tier, 'pro_monthly');
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_new');
});

test('monthly checkout does not downgrade an existing Lifetime profile', async () => {
  const client = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_lifetime', stripe_customer_id: 'cus_old', stripe_subscription_id: null },
  });
  const res = await postWebhook({
    id: 'evt_life_month',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_life_month',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
        subscription: 'sub_1',
      },
    },
  }, { client });
  assert.equal(res.statusCode, 200);
  assert.equal(client.rows['user-1'].tier, 'pro_lifetime');
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_1');
});

test('customer.subscription.deleted does not downgrade a Lifetime user', async () => {
  const lifetime = memoryProfiles({
    'user-9': { id: 'user-9', tier: 'pro_lifetime', stripe_customer_id: 'cus_9', stripe_subscription_id: 'sub_9' },
  });
  const kept = await postWebhook({
    id: 'evt_del_life',
    type: 'customer.subscription.deleted',
    data: { object: { id: 'sub_9', customer: 'cus_9', status: 'canceled' } },
  }, { client: lifetime });
  assert.equal(kept.statusCode, 200);
  assert.equal(lifetime.rows['user-9'].tier, 'pro_lifetime');
  assert.equal(lifetime.rows['user-9'].stripe_subscription_id, null);

  const monthly = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
  });
  const downgraded = await postWebhook({
    id: 'evt_del_month',
    type: 'customer.subscription.deleted',
    data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled' } },
  }, { client: monthly });
  assert.equal(downgraded.statusCode, 200);
  assert.equal(monthly.rows['user-1'].tier, 'free');
});

test('webhook still reads a streamed raw body for signature checks', async () => {
  const StripeLib = require('stripe');
  const secret = 'whsec_stream';
  const event = {
    id: 'evt_stream',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_stream',
        mode: 'payment',
        payment_status: 'unpaid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
      },
    },
  };
  const payload = JSON.stringify(event);
  const header = StripeLib('sk_test_webhook').webhooks.generateTestHeaderString({ payload, secret });
  const { Readable } = require('stream');
  const req = Readable.from([payload]);
  req.method = 'POST';
  req.headers = { 'stripe-signature': header };
  const res = mockRes();
  const client = memoryProfiles();
  await handleWebhook(req, res, {
    client,
    stripe: webhookStripe(),
    env: { STRIPE_WEBHOOK_SECRET: secret },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(handleWebhook.config.api.bodyParser, false);
});

function generatorDeps({ user = USER, token = 'good-token', limiter, anthropic, profile = { tier: 'pro_lifetime' } } = {}) {
  return {
    client: {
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
          async maybeSingle() { return { data: profile, error: null }; },
        };
      },
      async rpc() { throw new Error('Pro generator tests should not consume a free try'); },
    },
    limiter: limiter || { check() { return { ok: true, remaining: 9, retryAfterMs: 0 }; } },
    anthropic: anthropic || {
      messages: {
        async create() {
          return {
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: '{"icons":[{"name":"cat","paths":"<circle cx=\\"12\\" cy=\\"12\\" r=\\"6\\"/>"}]}' }],
          };
        },
      },
    },
  };
}

test('AI generators reject a missing or invalid session with 401', async () => {
  for (const handler of [generateIcons, generateEmojis]) {
    const missing = mockRes();
    await handler({ method: 'POST', headers: {}, body: { prompt: 'cat' } }, missing, generatorDeps());
    assert.equal(missing.statusCode, 401);
    assert.match(missing.body.error, /Sign in to get 2 free AI generations/);

    const forged = mockRes();
    await handler({ method: 'POST', headers: { authorization: 'Bearer forged' }, body: { prompt: 'cat' } }, forged, generatorDeps());
    assert.equal(forged.statusCode, 401);
  }
});

test('AI generators enforce a per-user rate limit', async () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => 1_000 });
  const deps = generatorDeps({ limiter });
  for (let i = 0; i < 2; i++) {
    const res = mockRes();
    await generateIcons({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { prompt: 'cat' } }, res, deps);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.svgs.length, 1);
  }
  const blocked = mockRes();
  await generateEmojis({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { prompt: 'cat' } }, blocked, deps);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.body.error, 'Too many generations. Try again in a few minutes.');
});

test('AI generators hide upstream error text from the client', async () => {
  const deps = generatorDeps({
    anthropic: {
      messages: {
        async create() {
          const err = new Error('invalid x-api-key sk-ant-secret');
          err.status = 401;
          throw err;
        },
      },
    },
  });
  const res = mockRes();
  await generateIcons({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { prompt: 'cat' } }, res, deps);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'Could not generate drawings. Try again later.');
  assert.equal(String(res.body.error).includes('sk-ant-secret'), false);
});
