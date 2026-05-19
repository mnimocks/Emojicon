const Stripe = require('stripe');

const PRICE_LIFETIME = 'price_1TYuUUKS4YmKUzv3wjY1d1Il';

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

  const { priceId, userId, userEmail } = req.body || {};

  if (!priceId || !userId) {
    res.status(400).json({ error: 'Missing priceId or userId' });
    return;
  }

  const baseUrl = `https://${req.headers.host}`;
  const isLifetime = priceId === PRICE_LIFETIME;

  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{ price: priceId, quantity: 1 }],
      mode: isLifetime ? 'payment' : 'subscription',
      success_url: `${baseUrl}/?payment=success`,
      cancel_url: `${baseUrl}/?payment=cancelled`,
      client_reference_id: userId,
      customer_email: userEmail || undefined,
    });

    res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Stripe error:', err.message);
    res.status(500).json({ error: err.message });
  }
};
