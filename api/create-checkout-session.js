const { defaultClient, signedInUser } = require('../lib/auth');
const { publicOrigin } = require('../lib/origin');
const {
  PRICE_MONTHLY,
  PRICE_ANNUAL,
  PRICE_LIFETIME,
  ALLOWED_PRICES,
  checkoutMode,
} = require('../lib/prices');

function send(res, status, body) {
  res.status(status).json(body);
}

function defaultStripe(env) {
  if (!env.STRIPE_SECRET_KEY) return null;
  return require('stripe')(env.STRIPE_SECRET_KEY);
}

async function handleCheckout(req, res, deps = {}) {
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

  let user;
  try {
    user = await signedInUser(req, client);
  } catch (err) {
    console.error('Checkout auth error:', err && err.message ? err.message : err);
    user = null;
  }
  if (!user) {
    send(res, 401, { error: 'Log in again first' });
    return;
  }

  const priceId = req.body && req.body.priceId;
  if (!priceId) {
    send(res, 400, { error: 'Missing priceId' });
    return;
  }
  if (!ALLOWED_PRICES.has(priceId)) {
    send(res, 400, { error: 'Unknown price' });
    return;
  }

  const stripe = deps.stripe || defaultStripe(env);
  if (!stripe) {
    send(res, 503, { error: 'Checkout is not set up on the server' });
    return;
  }

  const origin = publicOrigin(req, env);

  try {
    const session = await stripe.checkout.sessions.create({
      line_items: [{ price: priceId, quantity: 1 }],
      mode: checkoutMode(priceId),
      success_url: `${origin}/?payment=success`,
      cancel_url: `${origin}/?payment=cancelled`,
      client_reference_id: user.id,
      customer_email: user.email || undefined,
      metadata: { supabase_user_id: user.id },
    });

    send(res, 200, { url: session.url });
  } catch (err) {
    console.error('Stripe checkout error:', err && err.message ? err.message : err);
    send(res, 500, { error: 'Could not start checkout. Try again later.' });
  }
}

module.exports = handleCheckout;
module.exports.handleCheckout = handleCheckout;
module.exports.PRICE_MONTHLY = PRICE_MONTHLY;
module.exports.PRICE_ANNUAL = PRICE_ANNUAL;
module.exports.PRICE_LIFETIME = PRICE_LIFETIME;
module.exports.ALLOWED_PRICES = ALLOWED_PRICES;
