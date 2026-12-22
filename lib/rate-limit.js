// In-memory per-user limiter for the AI generators. Serverless instances do
// not share memory, so this is a best-effort brake, not a global quota.

const DEFAULT_LIMIT = 10;
const DEFAULT_WINDOW_MS = 10 * 60 * 1000;

function createRateLimiter({ limit = DEFAULT_LIMIT, windowMs = DEFAULT_WINDOW_MS, now = () => Date.now() } = {}) {
  const hits = new Map();

  function prune(userId, t) {
    const recent = (hits.get(userId) || []).filter((stamp) => t - stamp < windowMs);
    hits.set(userId, recent);
    return recent;
  }

  return {
    limit,
    windowMs,
    check(userId) {
      const t = now();
      const recent = prune(String(userId), t);
      if (recent.length >= limit) {
        const retryAfterMs = Math.max(0, windowMs - (t - recent[0]));
        return { ok: false, remaining: 0, retryAfterMs };
      }
      recent.push(t);
      hits.set(String(userId), recent);
      return { ok: true, remaining: limit - recent.length, retryAfterMs: 0 };
    },
    reset() {
      hits.clear();
    },
  };
}

const sharedLimiter = createRateLimiter();

module.exports = { createRateLimiter, sharedLimiter, DEFAULT_LIMIT, DEFAULT_WINDOW_MS };
