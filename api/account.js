// Account actions for the signed-in user (the account modal calls these):
//
//   POST { action: "subscription" }          Pro Monthly status from Stripe
//   POST { action: "cancel-subscription" }   Pro Monthly stops renewing: it is
//        set to cancel at the end of the period already paid for. Stripe then
//        sends customer.subscription.deleted and api/webhook.js sets the
//        account back to Free. No refund is made.
//   POST { action: "delete-account", confirm: "DELETE" }
//        Cancels any Stripe subscription that could still charge (at once, no
//        refund), deletes the user's favorites and profile rows, then deletes
//        the Supabase auth user. Tables that reference auth.users with
//        "on delete cascade" (saved_icons, brand_kits, teams the user owns and
//        their members and items, team_members, api_keys) go with it;
//        feedback.user_id is "on delete set null", so past feedback stays.
//        favorites and profiles are deleted here explicitly because their
//        definitions are not in this repo, so their cascade is not known.
//
// The browser sends its Supabase access token (Authorization: Bearer ...).
// The server checks it with the service role. Keys used (Vercel only, never
// in the browser): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY.
const { bearerToken } = require('./lib/keys');

// Subscription states in which Stripe can still charge the customer.
const LIVE = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete']);
const RENEWING_TIERS = new Set(['pro_monthly', 'pro_annual']);

function send(res, status, body) {
  res.status(status).json(body);
}

function defaultClient(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createClient } = require('@supabase/supabase-js');
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function defaultStripe(env) {
  if (!env.STRIPE_SECRET_KEY) return null;
  return require('stripe')(env.STRIPE_SECRET_KEY);
}

async function signedInUser(req, client) {
  const token = bearerToken(req.headers && (req.headers.authorization || req.headers.Authorization));
  if (!token) return null;
  const { data, error } = await client.auth.getUser(token);
  if (error || !data || !data.user) return null;
  return data.user;
}

async function loadProfile(client, userId) {
  const first = await client
    .from('profiles')
    .select('tier, stripe_customer_id, stripe_subscription_id, free_ai_generations_used')
    .eq('id', userId)
    .maybeSingle();
  if (!first.error) return first.data || null;
  const fallback = await client
    .from('profiles')
    .select('tier, stripe_customer_id, stripe_subscription_id')
    .eq('id', userId)
    .maybeSingle();
  if (fallback.error) throw fallback.error;
  return fallback.data || null;
}

// Every subscription of this user that Stripe could still charge.
async function liveSubscriptions(stripe, profile) {
  if (!profile) return [];
  const found = new Map();
  if (profile.stripe_customer_id) {
    const list = await stripe.subscriptions.list({ customer: profile.stripe_customer_id, status: 'all', limit: 100 });
    for (const sub of (list && list.data) || []) if (LIVE.has(sub.status)) found.set(sub.id, sub);
  }
  if (profile.stripe_subscription_id && !found.has(profile.stripe_subscription_id)) {
    try {
      const sub = await stripe.subscriptions.retrieve(profile.stripe_subscription_id);
      if (sub && LIVE.has(sub.status)) found.set(sub.id, sub);
    } catch (err) {
      if (!(err && err.code === 'resource_missing')) throw err;
    }
  }
  return [...found.values()];
}

function describe(sub) {
  if (!sub) return null;
  return {
    status: sub.status,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    currentPeriodEnd: sub.current_period_end ? new Date(sub.current_period_end * 1000).toISOString() : null,
  };
}

function needsStripe(profile) {
  return Boolean(profile && (profile.stripe_customer_id || profile.stripe_subscription_id));
}

function isRenewingTier(profile) {
  return Boolean(profile && RENEWING_TIERS.has(profile.tier));
}

async function subscriptionStatus(stripe, profile) {
  if (!isRenewingTier(profile) || !needsStripe(profile)) return { subscription: null };
  const subs = await liveSubscriptions(stripe, profile);
  // The renewing one first, so the modal offers Cancel while any still renews.
  subs.sort((a, b) => Number(Boolean(a.cancel_at_period_end)) - Number(Boolean(b.cancel_at_period_end)));
  return { subscription: describe(subs[0]) };
}

async function cancelAtPeriodEnd(stripe, profile) {
  const subs = await liveSubscriptions(stripe, profile);
  if (!subs.length) return { subscription: null };
  let last = null;
  for (const sub of subs) {
    last = sub.cancel_at_period_end ? sub : await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });
  }
  return { subscription: describe(last) };
}

async function deleteAccount(stripe, client, user, profile) {
  // 1. Stop billing first. If Stripe fails, nothing is deleted, so the user
  //    is never left without an account while a subscription still renews.
  if (needsStripe(profile)) {
    for (const sub of await liveSubscriptions(stripe, profile)) {
      await stripe.subscriptions.cancel(sub.id);
    }
  }
  // 2. Rows whose cascade is not known from this repo.
  for (const [table, column] of [['favorites', 'user_id'], ['profiles', 'id']]) {
    const { error } = await client.from(table).delete().eq(column, user.id);
    if (error) throw error;
  }
  // 3. The login. Cascading tables go with it.
  const { error } = await client.auth.admin.deleteUser(user.id);
  if (error) throw error;
}

async function handleAccount(req, res, deps = {}) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const env = deps.env || process.env;
  const client = deps.client || defaultClient(env);
  if (!client) {
    send(res, 503, { error: 'Accounts are not set up on the server' });
    return;
  }
  const action = String((req.body && req.body.action) || '');
  if (!['subscription', 'cancel-subscription', 'delete-account'].includes(action)) {
    send(res, 400, { error: 'Unknown action' });
    return;
  }
  let user;
  try {
    user = await signedInUser(req, client);
  } catch (err) {
    user = null;
  }
  if (!user) {
    send(res, 401, { error: 'Log in again first' });
    return;
  }
  if (action === 'delete-account' && String((req.body && req.body.confirm) || '') !== 'DELETE') {
    send(res, 400, { error: 'Type DELETE to confirm' });
    return;
  }
  try {
    const profile = await loadProfile(client, user.id);
    const stripe = deps.stripe || (needsStripe(profile) ? defaultStripe(env) : null);
    if (needsStripe(profile) && !stripe) {
      send(res, 503, { error: 'Billing is not set up on the server, so nothing was changed' });
      return;
    }
    if (action === 'subscription') {
      send(res, 200, await subscriptionStatus(stripe, profile));
    } else if (action === 'cancel-subscription') {
      if (!isRenewingTier(profile)) {
        send(res, 400, { error: 'This account has no renewing Pro subscription to cancel' });
        return;
      }
      send(res, 200, await cancelAtPeriodEnd(stripe, profile));
    } else {
      await deleteAccount(stripe, client, user, profile);
      send(res, 200, { deleted: true });
    }
  } catch (err) {
    console.error('Account action failed:', action, err && err.message ? err.message : err);
    send(res, 502, { error: action === 'delete-account'
      ? 'Could not delete the account. Try again, or send Feedback if it keeps failing.'
      : 'Could not reach billing. Try again later.' });
  }
}

module.exports = handleAccount;
module.exports.handleAccount = handleAccount;
module.exports.liveSubscriptions = liveSubscriptions;
module.exports.LIVE = LIVE;
