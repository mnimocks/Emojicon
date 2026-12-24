const assert = require('node:assert/strict');
const test = require('node:test');
const Stripe = require('stripe');
const handleWebhook = require('../api/webhook');
const { handleLibrary } = require('../api/library');

const PERIOD_END = 1767225600;
const PERIOD_ISO = '2026-01-01T00:00:00.000Z';
const LATER_END = 1769904000;
const LATER_ISO = '2026-02-01T00:00:00.000Z';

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

function memoryProfiles(initial = {}) {
  const rows = { ...initial };
  const calls = [];
  const api = {
    rows,
    calls,
    from(table) {
      assert.equal(table, 'profiles');
      const state = { filters: [] };
      const runSelect = () => {
        const idEq = state.filters.find((f) => f[0] === 'id');
        const customerEq = state.filters.find((f) => f[0] === 'stripe_customer_id');
        return Object.values(rows).find((item) => {
          if (idEq && item.id !== idEq[1]) return false;
          if (customerEq && item.stripe_customer_id !== customerEq[1]) return false;
          return true;
        }) || null;
      };
      const builder = {
        select() { return builder; },
        eq(column, value) { state.filters.push([column, value]); return builder; },
        async maybeSingle() {
          calls.push(['select', state.filters.slice()]);
          return { data: runSelect(), error: null };
        },
        async upsert(values) {
          calls.push(['upsert', values]);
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
  const retrieved = [];
  return {
    retrieved,
    subscriptions: {
      async retrieve(id) {
        retrieved.push(id);
        if (!subs[id]) throw new Error('missing subscription ' + id);
        return subs[id];
      },
    },
    webhooks: Stripe('sk_test_webhook').webhooks,
  };
}

async function postWebhook(event, { client, stripe, secret = 'whsec_test' } = {}) {
  const payload = Buffer.from(JSON.stringify(event));
  const stripeClient = stripe || webhookStripe({
    sub_1: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: PERIOD_END },
  });
  const header = stripeClient.webhooks.generateTestHeaderString({ payload: payload.toString(), secret });
  const res = mockRes();
  await handleWebhook({
    method: 'POST',
    headers: { 'stripe-signature': header },
    body: payload,
  }, res, {
    client,
    stripe: stripeClient,
    env: {
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: secret,
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service',
    },
  });
  return { res, stripe: stripeClient };
}

test('getSubscriptionPeriodEnd reads pre-basil top-level current_period_end', () => {
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({
    current_period_end: PERIOD_END,
  }), PERIOD_ISO);
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({
    current_period_end: String(PERIOD_END),
  }), PERIOD_ISO);
});

test('getSubscriptionPeriodEnd falls back to dahlia item periods and takes the max', () => {
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({
    items: { data: [{ current_period_end: PERIOD_END }] },
  }), PERIOD_ISO);
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({
    current_period_end: 0,
    items: { data: [{ current_period_end: PERIOD_END }, { current_period_end: LATER_END }] },
  }), LATER_ISO);
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({
    current_period_end: -1,
    items: { data: [{ current_period_end: 'nope' }, { current_period_end: PERIOD_END }] },
  }), PERIOD_ISO);
});

test('getSubscriptionPeriodEnd returns null for missing or invalid timestamps', () => {
  assert.equal(handleWebhook.getSubscriptionPeriodEnd(null), null);
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({}), null);
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({ current_period_end: 0 }), null);
  assert.equal(handleWebhook.getSubscriptionPeriodEnd({ items: { data: [{}] } }), null);
});

test('getInvoiceSubscriptionId reads pre-basil invoice.subscription strings and objects', () => {
  assert.equal(handleWebhook.getInvoiceSubscriptionId({ subscription: 'sub_legacy' }), 'sub_legacy');
  assert.equal(handleWebhook.getInvoiceSubscriptionId({ subscription: { id: 'sub_expanded' } }), 'sub_expanded');
});

test('getInvoiceSubscriptionId reads dahlia parent.subscription_details and line-item fallbacks', () => {
  assert.equal(handleWebhook.getInvoiceSubscriptionId({
    parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_parent' } },
  }), 'sub_parent');
  assert.equal(handleWebhook.getInvoiceSubscriptionId({
    parent: { type: 'subscription_details', subscription_details: { subscription: { id: 'sub_parent_obj' } } },
  }), 'sub_parent_obj');
  assert.equal(handleWebhook.getInvoiceSubscriptionId({
    lines: { data: [{ parent: { subscription_item_details: { subscription: 'sub_line' } } }] },
  }), 'sub_line');
  assert.equal(handleWebhook.getInvoiceSubscriptionId({
    lines: { data: [{ subscription: { id: 'sub_line_legacy' } }] },
  }), 'sub_line_legacy');
  assert.equal(handleWebhook.getInvoiceSubscriptionId({}), '');
  assert.equal(handleWebhook.getInvoiceSubscriptionId(null), '');
});

test('paid monthly checkout accepts a pre-basil retrieved subscription', async () => {
  const client = memoryProfiles();
  const { res } = await postWebhook({
    id: 'evt_checkout_legacy',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_legacy',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
        subscription: 'sub_1',
      },
    },
  }, { client });
  assert.equal(res.statusCode, 200);
  assert.equal(client.rows['user-1'].tier, 'pro_monthly');
  assert.equal(client.rows['user-1'].tier_expires_at, PERIOD_ISO);
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_1');
});

test('paid monthly checkout accepts a dahlia retrieved subscription and expanded ids', async () => {
  const client = memoryProfiles();
  const stripe = webhookStripe({
    sub_1: {
      id: 'sub_1',
      customer: { id: 'cus_1' },
      status: 'active',
      items: { data: [{ current_period_end: LATER_END }] },
    },
  });
  const { res } = await postWebhook({
    id: 'evt_checkout_dahlia',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_dahlia',
        mode: 'subscription',
        payment_status: 'paid',
        metadata: { supabase_user_id: 'user-1' },
        customer: { id: 'cus_1' },
        subscription: { id: 'sub_1' },
      },
    },
  }, { client, stripe });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(stripe.retrieved, ['sub_1']);
  assert.equal(client.rows['user-1'].tier, 'pro_monthly');
  assert.equal(client.rows['user-1'].tier_expires_at, LATER_ISO);
  assert.equal(client.rows['user-1'].stripe_customer_id, 'cus_1');
  assert.equal(client.rows['user-1'].stripe_subscription_id, 'sub_1');
});

test('async checkout payment success grants monthly Pro from a dahlia subscription', async () => {
  const client = memoryProfiles();
  const stripe = webhookStripe({
    sub_1: {
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      items: { data: [{ current_period_end: PERIOD_END }] },
    },
  });
  const { res } = await postWebhook({
    id: 'evt_async_dahlia',
    type: 'checkout.session.async_payment_succeeded',
    data: {
      object: {
        id: 'cs_async',
        mode: 'subscription',
        payment_status: 'paid',
        client_reference_id: 'user-1',
        customer: 'cus_1',
        subscription: 'sub_1',
      },
    },
  }, { client, stripe });
  assert.equal(res.statusCode, 200);
  assert.equal(client.rows['user-1'].tier_expires_at, PERIOD_ISO);
});

test('invoice.payment_succeeded renews monthly Pro from a pre-basil invoice.subscription', async () => {
  const client = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
  });
  const stripe = webhookStripe({
    sub_1: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: LATER_END },
  });
  const { res } = await postWebhook({
    id: 'evt_inv_legacy',
    type: 'invoice.payment_succeeded',
    data: {
      object: {
        id: 'in_legacy',
        billing_reason: 'subscription_cycle',
        subscription: 'sub_1',
      },
    },
  }, { client, stripe });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(stripe.retrieved, ['sub_1']);
  assert.equal(client.rows['user-1'].tier_expires_at, LATER_ISO);
});

test('invoice.payment_succeeded renews from dahlia parent subscription ids in string and expanded form', async () => {
  for (const subscription of ['sub_1', { id: 'sub_1' }]) {
    const client = memoryProfiles({
      'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
    });
    const stripe = webhookStripe({
      sub_1: {
        id: 'sub_1',
        customer: 'cus_1',
        status: 'active',
        items: { data: [{ current_period_end: LATER_END }] },
      },
    });
    const { res } = await postWebhook({
      id: 'evt_inv_dahlia',
      type: 'invoice.payment_succeeded',
      data: {
        object: {
          id: 'in_dahlia',
          billing_reason: 'subscription_cycle',
          parent: {
            type: 'subscription_details',
            subscription_details: { subscription },
          },
        },
      },
    }, { client, stripe });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(stripe.retrieved, ['sub_1']);
    assert.equal(client.rows['user-1'].tier, 'pro_monthly');
    assert.equal(client.rows['user-1'].tier_expires_at, LATER_ISO);
  }
});

test('invoice.payment_succeeded uses a line-item subscription fallback and skips subscription_create', async () => {
  const client = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
  });
  const stripe = webhookStripe({
    sub_1: {
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      items: { data: [{ current_period_end: LATER_END }] },
    },
  });
  const renewed = await postWebhook({
    id: 'evt_inv_line',
    type: 'invoice.payment_succeeded',
    data: {
      object: {
        id: 'in_line',
        billing_reason: 'subscription_cycle',
        lines: {
          data: [{ parent: { type: 'subscription_item_details', subscription_item_details: { subscription: 'sub_1' } } }],
        },
      },
    },
  }, { client, stripe });
  assert.equal(renewed.res.statusCode, 200);
  assert.equal(client.rows['user-1'].tier_expires_at, LATER_ISO);

  const skippedClient = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', tier_expires_at: PERIOD_ISO },
  });
  const skippedStripe = webhookStripe({
    sub_1: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: LATER_END },
  });
  const skipped = await postWebhook({
    id: 'evt_inv_create',
    type: 'invoice.payment_succeeded',
    data: {
      object: {
        id: 'in_create',
        billing_reason: 'subscription_create',
        parent: { subscription_details: { subscription: 'sub_1' } },
      },
    },
  }, { client: skippedClient, stripe: skippedStripe });
  assert.equal(skipped.res.statusCode, 200);
  assert.deepEqual(skippedStripe.retrieved, []);
  assert.equal(skippedClient.rows['user-1'].tier_expires_at, PERIOD_ISO);
});

test('customer.subscription.updated reads dahlia item period end and expanded customer ids', async () => {
  const monthly = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
  });
  const updated = await postWebhook({
    id: 'evt_upd_dahlia',
    type: 'customer.subscription.updated',
    data: {
      object: {
        id: 'sub_1',
        customer: { id: 'cus_1' },
        status: 'active',
        items: { data: [{ current_period_end: PERIOD_END }, { current_period_end: LATER_END }] },
      },
    },
  }, { client: monthly });
  assert.equal(updated.res.statusCode, 200);
  assert.equal(monthly.rows['user-1'].tier, 'pro_monthly');
  assert.equal(monthly.rows['user-1'].tier_expires_at, LATER_ISO);
});

test('customer.subscription.deleted still downgrades a dahlia payload without a top-level period', async () => {
  const monthly = memoryProfiles({
    'user-1': { id: 'user-1', tier: 'pro_monthly', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1' },
  });
  const deleted = await postWebhook({
    id: 'evt_del_dahlia',
    type: 'customer.subscription.deleted',
    data: {
      object: {
        id: 'sub_1',
        customer: 'cus_1',
        status: 'canceled',
        items: { data: [{ current_period_end: PERIOD_END }] },
      },
    },
  }, { client: monthly });
  assert.equal(deleted.res.statusCode, 200);
  assert.equal(monthly.rows['user-1'].tier, 'free');
  assert.equal(monthly.rows['user-1'].stripe_subscription_id, null);
});

test('webhook handlers ignore a signed event with a missing data object', async () => {
  const client = memoryProfiles();
  const { res } = await postWebhook({
    id: 'evt_empty',
    type: 'invoice.payment_succeeded',
    data: {},
  }, { client });
  assert.equal(res.statusCode, 200);
  assert.equal(client.calls.length, 0);
});

test('library 500 responses hide raw internal error strings', async () => {
  const leaked = 'relation "api_keys" does not exist: supabase secret';
  const errors = [];
  const original = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(' ')); };
  try {
    const lookupFail = mockRes();
    await handleLibrary(
      { method: 'GET', headers: { authorization: 'Bearer gk_yes' }, query: { type: 'icons' } },
      lookupFail,
      { lookup: async () => { throw new Error(leaked); } },
    );
    assert.equal(lookupFail.statusCode, 500);
    assert.deepEqual(lookupFail.body, { error: 'Internal server error' });
    assert.equal(JSON.stringify(lookupFail.body).includes(leaked), false);
    assert.equal(JSON.stringify(lookupFail.body).includes('supabase secret'), false);

    const loadFail = mockRes();
    await handleLibrary(
      { method: 'GET', headers: { authorization: 'Bearer gk_yes' }, query: { type: 'favorites' } },
      loadFail,
      {
        lookup: async () => ({
          userId: 'u',
          activePro: true,
          client: {
            from() {
              return {
                select() {
                  return {
                    eq: async () => ({ data: null, error: { message: leaked } }),
                  };
                },
              };
            },
          },
        }),
      },
    );
    assert.equal(loadFail.statusCode, 500);
    assert.deepEqual(loadFail.body, { error: 'Internal server error' });
    assert.equal(JSON.stringify(loadFail.body).includes(leaked), false);
    assert.ok(errors.some((line) => line.includes(leaked)));
  } finally {
    console.error = original;
  }
});
