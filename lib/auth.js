// Shared Supabase session checks for browser-called API routes.
// The browser sends Authorization: Bearer <access_token>. The server
// verifies that token with the service role and uses the returned user.
const { bearerToken } = require('../api/lib/keys');

function defaultClient(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { createClient } = require('@supabase/supabase-js');
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function signedInUser(req, client) {
  const token = bearerToken(req.headers && (req.headers.authorization || req.headers.Authorization));
  if (!token || !client) return null;
  const { data, error } = await client.auth.getUser(token);
  if (error || !data || !data.user) return null;
  return data.user;
}

module.exports = { defaultClient, signedInUser };
