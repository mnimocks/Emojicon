// Server-side Pro check. The browser session is verified with the service
// role, then profiles.tier is read from the database. Client flags are ignored.
const { signedInUser } = require('./auth');

function activePro(profile) {
  if (!profile) return false;
  if (profile.tier === 'pro_lifetime') return true;
  if (profile.tier === 'pro_monthly' || profile.tier === 'pro_annual') {
    if (!profile.tier_expires_at) return true;
    return new Date(profile.tier_expires_at) > new Date();
  }
  return false;
}

async function loadProfile(client, userId) {
  const { data, error } = await client
    .from('profiles')
    .select('tier, tier_expires_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

async function signedInPro(req, client) {
  let user;
  try {
    user = await signedInUser(req, client);
  } catch (_) {
    user = null;
  }
  if (!user) {
    return { ok: false, status: 401, error: 'Log in to use this Pro feature' };
  }
  let profile;
  try {
    profile = await loadProfile(client, user.id);
  } catch (err) {
    return { ok: false, status: 503, error: 'Could not check Pro status. Try again later.' };
  }
  if (!activePro(profile)) {
    return {
      ok: false,
      status: 403,
      error: 'Icon packs and the SVG studio are Pro features. Upgrade to continue.',
      upgrade: true,
      user,
    };
  }
  return { ok: true, user, profile };
}

module.exports = { activePro, loadProfile, signedInPro };
