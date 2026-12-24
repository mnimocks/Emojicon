// Signed-in Free accounts get two AI generations in total, counted on the
// server. Pro skips the quota. The browser never writes the counter.
const { activePro } = require('./pro');

const FREE_AI_LIMIT = 2;
const SIGN_IN_MESSAGE = 'Sign in to get 2 free AI generations, or upgrade to Pro.';
const LIMIT_MESSAGE = 'You have used your 2 free AI generations. Upgrade to Pro to keep generating.';

function remainingFromUsed(used) {
  const n = Number(used);
  if (!Number.isFinite(n) || n < 0) return FREE_AI_LIMIT;
  return Math.max(0, FREE_AI_LIMIT - Math.floor(n));
}

function rpcRow(data) {
  if (Array.isArray(data)) return data[0] || null;
  if (data && typeof data === 'object') return data;
  return null;
}

async function loadGenerationProfile(client, userId) {
  const first = await client
    .from('profiles')
    .select('tier, tier_expires_at, free_ai_generations_used')
    .eq('id', userId)
    .maybeSingle();
  if (!first.error) return first.data || null;
  const fallback = await client
    .from('profiles')
    .select('tier, tier_expires_at')
    .eq('id', userId)
    .maybeSingle();
  if (fallback.error) throw fallback.error;
  return fallback.data || null;
}

async function consumeFreeGeneration(client, userId) {
  const { data, error } = await client.rpc('consume_free_ai_generation', {
    p_user_id: userId,
    p_limit: FREE_AI_LIMIT,
  });
  if (error) throw error;
  const row = rpcRow(data) || {};
  const used = Number(row.used);
  const reserved = row.reserved === true;
  return {
    reserved,
    used: Number.isFinite(used) ? used : FREE_AI_LIMIT,
    remaining: remainingFromUsed(Number.isFinite(used) ? used : FREE_AI_LIMIT),
  };
}

async function refundFreeGeneration(client, userId) {
  const { error } = await client.rpc('refund_free_ai_generation', { p_user_id: userId });
  if (error) throw error;
}

module.exports = {
  FREE_AI_LIMIT,
  SIGN_IN_MESSAGE,
  LIMIT_MESSAGE,
  remainingFromUsed,
  loadGenerationProfile,
  consumeFreeGeneration,
  refundFreeGeneration,
  activePro,
};
