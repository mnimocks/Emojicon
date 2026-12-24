const { createClient } = require('@supabase/supabase-js');
const { PRICE_ANNUAL } = require('../lib/prices');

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

function stripeObjectId(value) {
  if (typeof value === 'string') {
    const id = value.trim();
    return id || '';
  }
  if (value && typeof value === 'object' && typeof value.id === 'string') {
    const id = value.id.trim();
    return id || '';
  }
  return '';
}

function positiveUnixTimestamp(value) {
  if (typeof value === 'string' && value.trim() !== '') value = Number(value);
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function isoFromUnix(seconds) {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// Pre-basil Subscriptions keep current_period_end at the top level.
// 2025-03-31.basil+ (including 2026-04-22.dahlia) moved it onto items.
function getSubscriptionPeriodEnd(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const top = positiveUnixTimestamp(sub.current_period_end);
  if (top) return isoFromUnix(top);
  const items = sub.items && Array.isArray(sub.items.data) ? sub.items.data : [];
  let max = null;
  for (const item of items) {
    const end = positiveUnixTimestamp(item && item.current_period_end);
    if (end && (max == null || end > max)) max = end;
  }
  return max ? isoFromUnix(max) : null;
}

function invoiceLineSubscriptionId(line) {
  if (!line || typeof line !== 'object') return '';
  const fromLine = stripeObjectId(line.subscription);
  if (fromLine) return fromLine;
  const parent = line.parent;
  if (!parent || typeof parent !== 'object') return '';
  const itemDetails = parent.subscription_item_details;
  const fromItem = stripeObjectId(itemDetails && itemDetails.subscription);
  if (fromItem) return fromItem;
  const invoiceItemDetails = parent.invoice_item_details;
  const fromInvoiceItem = stripeObjectId(invoiceItemDetails && invoiceItemDetails.subscription);
  if (fromInvoiceItem) return fromInvoiceItem;
  const proration = invoiceItemDetails && invoiceItemDetails.proration_details;
  return stripeObjectId(proration && proration.subscription);
}

// Pre-basil invoices expose invoice.subscription. Basil/dahlia moved it to
// invoice.parent.subscription_details.subscription, with a line-item fallback.
function getInvoiceSubscriptionId(invoice) {
  if (!invoice || typeof invoice !== 'object') return '';
  const fromInvoice = stripeObjectId(invoice.subscription);
  if (fromInvoice) return fromInvoice;
  const parentDetails = invoice.parent && invoice.parent.subscription_details;
  const fromParent = stripeObjectId(parentDetails && parentDetails.subscription);
  if (fromParent) return fromParent;
  const lines = invoice.lines && Array.isArray(invoice.lines.data) ? invoice.lines.data : [];
  for (const line of lines) {
    const fromLine = invoiceLineSubscriptionId(line);
    if (fromLine) return fromLine;
  }
  return '';
}

function eventObject(event) {
  return (event && event.data && event.data.object) || null;
}

function priceIdFrom(value) {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && typeof value.id === 'string') return value.id.trim();
  return '';
}

function recurringIntervalFrom(sub) {
  if (!sub || typeof sub !== 'object') return '';
  const items = sub.items && Array.isArray(sub.items.data) ? sub.items.data : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const price = item.price;
    if (price && typeof price === 'object' && price.recurring && price.recurring.interval) {
      return String(price.recurring.interval);
    }
    if (item.plan && item.plan.interval) return String(item.plan.interval);
  }
  if (sub.plan && sub.plan.interval) return String(sub.plan.interval);
  return '';
}

function subscriptionPriceIds(sub) {
  const ids = [];
  if (!sub || typeof sub !== 'object') return ids;
  const items = sub.items && Array.isArray(sub.items.data) ? sub.items.data : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const fromPrice = priceIdFrom(item.price);
    if (fromPrice) ids.push(fromPrice);
    const fromPlan = priceIdFrom(item.plan);
    if (fromPlan) ids.push(fromPlan);
  }
  const fromSubPlan = priceIdFrom(sub.plan);
  if (fromSubPlan) ids.push(fromSubPlan);
  return ids;
}

// Yearly subscriptions become pro_annual. Everything else that is still a
// paid recurring plan stays pro_monthly.
function subscriptionTier(sub) {
  if (recurringIntervalFrom(sub) === 'year') return 'pro_annual';
  if (subscriptionPriceIds(sub).includes(PRICE_ANNUAL)) return 'pro_annual';
  return 'pro_monthly';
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
  if (!session || typeof session !== 'object') {
    console.error('Checkout session missing');
    return;
  }
  const userId = userIdFromSession(session);
  if (!userId) {
    console.error('Checkout session missing user id', session && session.id);
    return;
  }
  const customerId = stripeObjectId(session.customer) || null;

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
    const subscriptionId = stripeObjectId(session.subscription);
    if (!subscriptionId) {
      const err = new Error('Checkout session missing subscription');
      throw err;
    }
    const existing = await loadProfileById(supabase, userId);
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    if (!sub) {
      const err = new Error('Could not load subscription');
      throw err;
    }
    if (existing && existing.tier === 'pro_lifetime') {
      throwIfError(await supabase.from('profiles').update({
        stripe_customer_id: customerId,
        stripe_subscription_id: subscriptionId,
      }).eq('id', userId), 'Could not link monthly subscription for lifetime Pro');
      return;
    }
    const expiresAt = getSubscriptionPeriodEnd(sub);
    const tier = subscriptionTier(sub);
    throwIfError(await supabase.from('profiles').upsert({
      id: userId,
      tier,
      tier_expires_at: expiresAt,
      stripe_customer_id: customerId,
      stripe_subscription_id: subscriptionId,
    }, { onConflict: 'id' }), tier === 'pro_annual' ? 'Could not grant annual Pro' : 'Could not grant monthly Pro');
  }
}

async function applySubscriptionState(supabase, sub, { downgrade, missingProfile = 'retry' }) {
  if (!sub || typeof sub !== 'object') {
    const err = new Error('Subscription payload missing');
    throw err;
  }
  const customerId = stripeObjectId(sub.customer);
  const profile = await loadProfileByCustomer(supabase, customerId);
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
    const expiresAt = getSubscriptionPeriodEnd(sub);
    const tier = subscriptionTier(sub);
    throwIfError(await supabase.from('profiles').update({
      tier,
      tier_expires_at: expiresAt,
      stripe_subscription_id: sub.id,
    }).eq('id', profile.id), tier === 'pro_annual' ? 'Could not update annual Pro' : 'Could not update monthly Pro');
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
    const object = eventObject(event);

    if (event.type === 'checkout.session.completed') {
      if (object && object.payment_status === 'paid') {
        await fulfillCheckout(stripe, supabase, object);
      }
    }

    if (event.type === 'checkout.session.async_payment_succeeded') {
      if (object) await fulfillCheckout(stripe, supabase, object);
    }

    if (event.type === 'invoice.payment_succeeded') {
      const invoice = object;
      const subscriptionId = getInvoiceSubscriptionId(invoice);
      if (subscriptionId && invoice.billing_reason !== 'subscription_create') {
        const sub = await stripe.subscriptions.retrieve(subscriptionId);
        await applySubscriptionState(supabase, sub, { downgrade: false });
      }
    }

    if (event.type === 'customer.subscription.updated') {
      if (object) {
        await applySubscriptionState(supabase, object, {
          downgrade: TERMINAL_SUB_STATUSES.has(object.status),
          missingProfile: 'retry',
        });
      }
    }

    if (event.type === 'customer.subscription.deleted') {
      if (object) {
        await applySubscriptionState(supabase, object, {
          downgrade: true,
          missingProfile: 'ok',
        });
      }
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
module.exports.getSubscriptionPeriodEnd = getSubscriptionPeriodEnd;
module.exports.getInvoiceSubscriptionId = getInvoiceSubscriptionId;
module.exports.stripeObjectId = stripeObjectId;
module.exports.subscriptionTier = subscriptionTier;
module.exports.config = { api: { bodyParser: false } };
