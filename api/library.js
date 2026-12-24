const { createClient } = require('@supabase/supabase-js');
const { hashToken, bearerToken } = require('./lib/keys');
const { filterByName, iconItems, symbolItems, emojiItems } = require('./lib/catalog');
const { CLOUD_TYPES, loadSaved, loadPacks, loadTeam, loadCloud } = require('../lib/library-cloud');

const TYPES = ['emojis', 'icons', 'symbols', 'favorites', 'saved', 'packs', 'team', 'cloud'];

function requestOrigin(req) {
  const headers = (req && req.headers) || {};
  return headers.origin || headers.Origin || '';
}

function corsOrigin(req) {
  const origin = String(requestOrigin(req) || '');
  // Figma plugin UI iframes send Origin: null. Echo that, otherwise allow *.
  if (!origin || origin === 'null') return origin === 'null' ? 'null' : '*';
  return '*';
}

function applyCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', corsOrigin(req));
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Vary', 'Origin');
}

function send(req, res, status, body) {
  applyCors(req, res);
  res.status(status).json(body);
}

function activePro(profile) {
  if (!profile) return false;
  if (profile.tier === 'pro_lifetime') return true;
  if (profile.tier === 'pro_monthly' || profile.tier === 'pro_annual') {
    if (!profile.tier_expires_at) return true;
    return new Date(profile.tier_expires_at) > new Date();
  }
  return false;
}

async function defaultLookup(token) {
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data: keyRow, error } = await supabase
    .from('api_keys')
    .select('user_id')
    .eq('key_hash', hashToken(token))
    .maybeSingle();
  if (error) throw error;
  if (!keyRow) return null;
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('tier, tier_expires_at')
    .eq('id', keyRow.user_id)
    .maybeSingle();
  if (profileError) throw profileError;
  return { userId: keyRow.user_id, activePro: activePro(profile), client: supabase };
}

async function loadType(type, query, record, fetchImpl) {
  if (type === 'icons') return filterByName(iconItems(), query);
  if (type === 'symbols') return filterByName(symbolItems(), query);
  if (type === 'emojis') return filterByName(await emojiItems(fetchImpl), query);
  if (type === 'favorites') {
    const { data, error } = await record.client
      .from('favorites')
      .select('item_key, item_type')
      .eq('user_id', record.userId);
    if (error) throw error;
    const items = (data || []).map((row) => ({
      name: row.item_key,
      value: row.item_key,
      item_type: row.item_type,
    }));
    return filterByName(items, query);
  }
  if (type === 'saved') {
    const items = await loadSaved(record, query);
    return { items, total: items.length, truncated: false };
  }
  if (type === 'packs') {
    const items = await loadPacks(record, query);
    return { items, total: items.length, truncated: false };
  }
  if (type === 'team') {
    const items = await loadTeam(record, query);
    return { items, total: items.length, truncated: false };
  }
  return null;
}

async function handleLibrary(req, res, deps = {}) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  const token = bearerToken(req.headers.authorization || req.headers.Authorization);
  if (!token) {
    send(req, res, 401, { error: 'Missing API key. Create one under Pro tools in GetEmojicon.' });
    return;
  }
  try {
    const lookup = deps.lookup || defaultLookup;
    const record = await lookup(token);
    if (!record) {
      send(req, res, 403, { error: 'Unknown API key.' });
      return;
    }
    if (!record.activePro) {
      send(req, res, 403, { error: 'Pro API key required.' });
      return;
    }
    const type = String((req.query && req.query.type) || 'icons');
    if (!TYPES.includes(type)) {
      send(req, res, 400, { error: 'type must be emojis, icons, symbols, favorites, saved, packs, team, or cloud.' });
      return;
    }
    const query = (req.query && req.query.q) || '';
    if (type === 'cloud') {
      const bundle = await loadCloud(record, query);
      send(req, res, 200, {
        type,
        saved: bundle.saved,
        packs: bundle.packs,
        team: bundle.team,
        count: bundle.saved.length + bundle.packs.length + bundle.team.length,
      });
      return;
    }
    const result = await loadType(type, query, record, deps.fetch || fetch);
    send(req, res, 200, { type, count: result.items.length, total: result.total, truncated: result.truncated, items: result.items });
  } catch (err) {
    console.error('Library request failed:', err && err.message ? err.message : err);
    send(req, res, 500, { error: 'Internal server error' });
  }
}

module.exports = handleLibrary;
module.exports.handleLibrary = handleLibrary;
module.exports.activePro = activePro;
module.exports.corsOrigin = corsOrigin;
module.exports.CLOUD_TYPES = CLOUD_TYPES;
