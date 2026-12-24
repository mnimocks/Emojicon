// Live Stripe Price IDs for the three Pro plans. Checkout allowlists these
// and nothing else. The previous $39 lifetime price is no longer sold.
const PRICE_MONTHLY = 'price_1TYtvU431kZmrI5QROa5vHhT';
const PRICE_ANNUAL = 'price_1Uq5yK431kZmrI5Q3GI12Cqw';
const PRICE_LIFETIME = 'price_1Uq5yK431kZmrI5Q2KIKb18K';
const PRICE_LIFETIME_LEGACY = 'price_1TYtvY431kZmrI5QzSj3CCoz';
const ALLOWED_PRICES = new Set([PRICE_MONTHLY, PRICE_ANNUAL, PRICE_LIFETIME]);

function checkoutMode(priceId) {
  return priceId === PRICE_LIFETIME ? 'payment' : 'subscription';
}

module.exports = {
  PRICE_MONTHLY,
  PRICE_ANNUAL,
  PRICE_LIFETIME,
  PRICE_LIFETIME_LEGACY,
  ALLOWED_PRICES,
  checkoutMode,
};
