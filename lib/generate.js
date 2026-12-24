// Shared auth, rate limiting, free-tier quota, and safe errors for the AI
// generators. Signed-out callers must sign in. Active Pro is unlimited.
// Signed-in Free accounts get two generations in total across both endpoints.
const Anthropic = require('@anthropic-ai/sdk');
const { cleanPrompt } = require('../api/lib/claude');
const { defaultClient, signedInUser } = require('./auth');
const { sharedLimiter } = require('./rate-limit');
const { activePro } = require('./pro');
const {
  SIGN_IN_MESSAGE,
  LIMIT_MESSAGE,
  loadGenerationProfile,
  consumeFreeGeneration,
  refundFreeGeneration,
} = require('./free-ai');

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
    send(res, 401, { error: SIGN_IN_MESSAGE });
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

  let profile;
  try {
    profile = await loadGenerationProfile(client, user.id);
  } catch (err) {
    console.error('Generator profile error:', err && err.message ? err.message : err);
    send(res, 503, { error: 'Could not check generation access. Try again later.' });
    return;
  }

  const pro = activePro(profile);
  let reservedFree = false;
  let remaining = null;

  if (!pro) {
    try {
      const slot = await consumeFreeGeneration(client, user.id);
      if (!slot.reserved) {
        send(res, 403, {
          error: LIMIT_MESSAGE,
          code: 'FREE_AI_LIMIT_REACHED',
          freeGenerationsRemaining: 0,
        });
        return;
      }
      reservedFree = true;
      remaining = slot.remaining;
    } catch (err) {
      console.error('Free generation quota error:', err && err.message ? err.message : err);
      send(res, 503, { error: 'Could not check generation access. Try again later.' });
      return;
    }
  }

  try {
    const anthropic = deps.anthropic || new Anthropic();
    const svgs = await generate(anthropic, prompt);
    const body = { svgs };
    if (!pro) body.freeGenerationsRemaining = remaining;
    send(res, 200, body);
  } catch (err) {
    if (reservedFree) {
      try {
        await refundFreeGeneration(client, user.id);
      } catch (refundErr) {
        console.error('Free generation refund error:', refundErr && refundErr.message ? refundErr.message : refundErr);
      }
    }
    console.error('Claude error:', err && err.message ? err.message : err);
    send(res, 500, { error: 'Could not generate drawings. Try again later.' });
  }
}

module.exports = { handleGenerate };
