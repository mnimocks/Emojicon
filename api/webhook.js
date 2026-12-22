const { createClient } = require('@supabase/supabase-js');

function defaultStripe(env) {
  if (!env.STRIPE_SECRET_KEY) return null;
  return require('stripe')(env.STRIPE_SECRET_KEY);
}

function defaultClient(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function headerValue(headers, name) {
  if (!headers) return '';
  const direct = headers[name] || headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0] || '';
  return direct || '';
}

async function readRawBody(req) {
  // Do not touch req.body first: Vercel's helper is a getter that parses JSON
  // and would consume the raw bytes Stripe signatures need.
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody);

  const canReadStream = req && typeof req.on === 'function' && req.readableEnded !== true && req.readable !== false;
  if (canReadStream) {
    const streamed = await new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
    if (streamed.length) return streamed;
  }

  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);

  const err = new Error('Raw body required for Stripe signature verification');
  err.code = 'raw_body';
  throw err;
}

function throwIfError(result, label) {
  if (result && result.error) {
    const err = new Error(label);
    err.cause = result.error;
    throw err;
  }
  return result;
}

function userIdFromSession(session) {
  return (session && (session.client_reference_id || (session.metadata && session.metadata.supabase_user_id))) || '';
}

const TERMINAL_SUB_STATUSES = new Set(['canceled', 'unpaid', 'incomplete_expired']);
const HOLD_SUB_STATUSES = new Set(['incomplete', 'paused']);
const PAYING_SUB_STATUSES = new Set(['active', 'trialing', 'past_due']);

async function loadProfileByCustomer(supabase, customerId) {
  if (!customerId) return null;
  const result = await supabase
    .from('profiles')
    .select('id, tier, stripe_customer_id, stripe_subscription_id')
    .eq('stripe_customer_id', customerId)
    .maybeSingle();
  throwIfError(result, 'Could not load profile');
  return result.data || null;
}

async function loadProfileById(supabase, userId) {
  if (!userId) return null;
  const result = await supabase
    .from('profiles')
    .select('id, tier, stripe_customer_id, stripe_subscription_id')
    .eq('id', userId)
    .maybeSingle();
  throwIfError(result, 'Could not load profile');
  return result.data || null;
}

async function fulfillCheckout(stripe, supabase, session) {
  const userId = userIdFromSession(session);
  if (!userId) {
    console.error('Checkout session missing user id', session && session.id);
    return;
  }
  const customerId = session.customer || null;

  if (session.mode === 'payment') {
    throwIfError(await supabase.from('profiles').upsert({
      id: userId,
      tier: 'pro_lifetime',
      tier_expires_at: null,
      stripe_customer_id: customerId,
    }, { onConflict: 'id' }), 'Could not grant lifetime Pro');
    return;
  }

  if (session.mode === 'subscription') {
    const existing = await loadProfileById(supabase, userId);
    const sub = await stripe.subscriptions.retrieve(session.subscription);
    if (existing && existing.tier === 'pro_lifetime') {
      throwIfError(await supabase.from('profiles').update({
        stripe_customer_id: customerId,
        stripe_subscription_id: session.subscription,
      }).eq('id', userId), 'Could not link monthly subscription for lifetime Pro');
      return;
    }
    const expiresAt = new Date(sub.current_period_end * 1000).toISOString();
    throwIfError(await supabase.from('profiles').upsert({
      id: userId,
      tier: 'pro_monthly',
      tier_expires_at: expiresAt,
      stripe_customer_id: customerId,
      stripe_subscription_id: session.subscription,
    }, { onConflict: 'id' }), 'Could not grant monthly Pro');
  }
}

async function applySubscriptionState(supabase, sub, { downgrade, missingProfile = 'retry' }) {
  const profile = await loadProfileByCustomer(supabase, sub.customer);
  if (!profile) {
    if (missingProfile === 'ok') return;
    const err = new Error('No profile for Stripe customer');
    throw err;
  }

  if (HOLD_SUB_STATUSES.has(sub.status) && !downgrade) return;

  if (
    downgrade
    && profile.stripe_subscription_id
    && sub.id
    && profile.stripe_subscription_id !== sub.id
  ) {
    return;
  }

  if (profile.tier === 'pro_lifetime') {
    const patch = {};
    if (downgrade || TERMINAL_SUB_STATUSES.has(sub.status)) patch.stripe_subscription_id = null;
    else if (sub.id && PAYING_SUB_STATUSES.has(sub.status)) patch.stripe_subscription_id = sub.id;
    if (Object.keys(patch).length) {
      throwIfError(await supabase.from('profiles').update(patch).eq('id', profile.id), 'Could not update lifetime profile');
    }
    return;
  }

  if (!downgrade && PAYING_SUB_STATUSES.has(sub.status)) {
    const expiresAt = sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null;
    throwIfError(await supabase.from('profiles').update({
      tier: 'pro_monthly',
      tier_expires_at: expiresAt,
      stripe_subscription_id: sub.id,
    }).eq('id', profile.id), 'Could not update monthly Pro');
    return;
  }

  if (downgrade || TERMINAL_SUB_STATUSES.has(sub.status)) {
    throwIfError(await supabase.from('profiles').update({
      tier: 'free',
      tier_expires_at: null,
      stripe_subscription_id: null,
    }).eq('id', profile.id), 'Could not downgrade profile');
  }
}

async function handleWebhook(req, res, deps = {}) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const env = deps.env || process.env;
  const stripe = deps.stripe || defaultStripe(env);
  const supabase = deps.client || defaultClient(env);
  if (!stripe || !supabase) {
    res.status(503).json({ error: 'Webhook is not set up on the server' });
    return;
  }

  let rawBody;
  try {
    rawBody = deps.rawBody != null ? deps.rawBody : await readRawBody(req);
  } catch (err) {
    console.error('Webhook body error:', err && err.message ? err.message : err);
    res.status(400).json({ error: 'Webhook Error' });
    return;
  }

  let event;
  try {
    const construct = deps.constructEvent || ((body, sig, secret) => stripe.webhooks.constructEvent(body, sig, secret));
    event = construct(rawBody, headerValue(req.headers, 'stripe-signature'), env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature error:', err && err.message ? err.message : err);
    res.status(400).json({ error: 'Webhook Error' });
    return;
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      if (session.payment_status === 'paid') {
        await fulfillCheckout(stripe, supabase, session);
      }
    }

    if (event.type === 'checkout.session.async_payment_succeeded') {
      await fulfillCheckout(stripe, supabase, event.data.object);
    }

    if (event.type === 'invoice.payment_succeeded') {
      const invoice = event.data.object;
      if (invoice.subscription && invoice.billing_reason !== 'subscription_create') {
        const sub = await stripe.subscriptions.retrieve(invoice.subscription);
        await applySubscriptionState(supabase, sub, { downgrade: false });
      }
    }

    if (event.type === 'customer.subscription.updated') {
      const sub = event.data.object;
      await applySubscriptionState(supabase, sub, {
        downgrade: TERMINAL_SUB_STATUSES.has(sub.status),
        missingProfile: 'retry',
      });
    }

    if (event.type === 'customer.subscription.deleted') {
      await applySubscriptionState(supabase, event.data.object, {
        downgrade: true,
        missingProfile: 'ok',
      });
    }
  } catch (err) {
    console.error('Webhook handler error:', err && err.message ? err.message : err);
    res.status(500).json({ error: 'Internal error' });
    return;
  }

  res.status(200).json({ received: true });
}

module.exports = handleWebhook;
module.exports.handleWebhook = handleWebhook;
module.exports.readRawBody = readRawBody;
module.exports.config = { api: { bodyParser: false } };
