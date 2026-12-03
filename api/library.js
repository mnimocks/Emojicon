const { createClient } = require('@supabase/supabase-js');
const { hashToken, bearerToken } = require('./lib/keys');
const { filterByName, iconItems, symbolItems, emojiItems } = require('./lib/catalog');

const TYPES = ['emojis', 'icons', 'symbols', 'favorites', 'saved'];

function send(res, status, body) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.status(status).json(body);
}

function activePro(profile) {
  if (!profile) return false;
  if (profile.tier === 'pro_lifetime') return true;
  if (profile.tier === 'pro_monthly') {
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
    const { data, error } = await record.client
      .from('saved_icons')
      .select('*')
      .eq('user_id', record.userId);
    if (error) throw error;
    // kind is 'icon' or 'emoji' (supabase/saved_library_edits.sql); rows
    // without the column are icons.
    const items = (data || []).map((row) => ({
      name: row.name,
      value: row.svg,
      kind: row.kind === 'emoji' ? 'emoji' : 'icon',
    }));
    return filterByName(items, query);
  }
  return null;
}

async function handleLibrary(req, res, deps = {}) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.status(204).end();
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).end();
    return;
  }
  const token = bearerToken(req.headers.authorization || req.headers.Authorization);
  if (!token) {
    send(res, 401, { error: 'Missing API key. Create one under Pro tools in GetEmojicon.' });
    return;
  }
  try {
    const lookup = deps.lookup || defaultLookup;
    const record = await lookup(token);
    if (!record) {
      send(res, 403, { error: 'Unknown API key.' });
      return;
    }
    if (!record.activePro) {
      send(res, 403, { error: 'Pro API key required.' });
      return;
    }
    const type = String((req.query && req.query.type) || 'icons');
    if (!TYPES.includes(type)) {
      send(res, 400, { error: 'type must be emojis, icons, symbols, favorites, or saved.' });
      return;
    }
    const query = (req.query && req.query.q) || '';
    const result = await loadType(type, query, record, deps.fetch || fetch);
    send(res, 200, { type, count: result.items.length, total: result.total, truncated: result.truncated, items: result.items });
  } catch (err) {
    send(res, 500, { error: err.message || 'Library request failed' });
  }
}

module.exports = handleLibrary;
module.exports.handleLibrary = handleLibrary;
module.exports.activePro = activePro;
