// Shared auth, rate limiting, and safe errors for the AI generators.
// Both stay free: a signed-in account is required, Pro is not.
const Anthropic = require('@anthropic-ai/sdk');
const { cleanPrompt } = require('../api/lib/claude');
const { defaultClient, signedInUser } = require('./auth');
const { sharedLimiter } = require('./rate-limit');

function send(res, status, body) {
  res.status(status).json(body);
}

async function handleGenerate(req, res, { generate, deps = {} } = {}) {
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
    console.error('Generator auth error:', err && err.message ? err.message : err);
    user = null;
  }
  if (!user) {
    send(res, 401, { error: 'Log in to use the AI generators' });
    return;
  }

  const prompt = cleanPrompt(req.body && req.body.prompt);
  if (!prompt) {
    send(res, 400, { error: 'Missing prompt' });
    return;
  }

  const limiter = deps.limiter || sharedLimiter;
  const gate = limiter.check(user.id);
  if (!gate.ok) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(Math.ceil((gate.retryAfterMs || 0) / 1000) || 1));
    }
    send(res, 429, { error: 'Too many generations. Try again in a few minutes.' });
    return;
  }

  try {
    const anthropic = deps.anthropic || new Anthropic();
    const svgs = await generate(anthropic, prompt);
    send(res, 200, { svgs });
  } catch (err) {
    console.error('Claude error:', err && err.message ? err.message : err);
    send(res, 500, { error: 'Could not generate drawings. Try again later.' });
  }
}

module.exports = { handleGenerate };
