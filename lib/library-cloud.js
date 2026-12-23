// Cloud library payloads for GET /api/library. Saved icons, pack icons, and
// team items go through the same SVG sanitizer the site uses, so a stored
// script or handler cannot reach the Figma plugin or another API client.
const { sanitizeLibrarySvg } = require('../svg-sanitize');

const CLOUD_TYPES = ['saved', 'packs', 'team', 'cloud'];

function cleanName(value, fallback) {
  const name = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  return name || fallback;
}

function sanitizedSvg(svg) {
  const cleaned = sanitizeLibrarySvg(svg);
  return cleaned.ok ? cleaned.svg : '';
}

function savedItem(row, source) {
  const kind = row && row.kind === 'emoji' ? 'emoji' : 'icon';
  const svg = sanitizedSvg(row && row.svg);
  if (!svg) return null;
  return {
    id: row.id || null,
    name: cleanName(row.name, kind === 'emoji' ? 'Emoji' : 'Icon'),
    value: svg,
    svg,
    kind,
    source: source || 'saved',
  };
}

function packItem(row) {
  if (row && row.kind === 'emoji') return null;
  return savedItem(row, 'pack');
}

function teamItem(row) {
  if (!row) return null;
  const itemType = String(row.item_type || '');
  const name = cleanName(row.name, itemType || 'Item');
  if (itemType === 'svg') {
    const svg = sanitizedSvg(row.svg);
    if (!svg) return null;
    return {
      id: row.id || null,
      name,
      value: svg,
      svg,
      kind: 'svg',
      item_type: 'svg',
      item_key: row.item_key || '',
      team_id: row.team_id || null,
      source: 'team',
    };
  }
  if (itemType === 'emoji' || itemType === 'icon' || itemType === 'symbol') {
    const key = String(row.item_key || '');
    if (!key) return null;
    return {
      id: row.id || null,
      name,
      value: key,
      kind: itemType,
      item_type: itemType,
      item_key: key,
      team_id: row.team_id || null,
      source: 'team',
    };
  }
  return null;
}

function filterNamed(items, query) {
  const q = String(query || '').trim().toLowerCase();
  const matched = q
    ? items.filter((item) => String(item.name || '').toLowerCase().includes(q))
    : items.slice();
  return matched;
}

async function loadSavedRows(record) {
  const { data, error } = await record.client
    .from('saved_icons')
    .select('*')
    .eq('user_id', record.userId);
  if (error) throw error;
  return data || [];
}

async function loadSaved(record, query) {
  const items = (await loadSavedRows(record)).map((row) => savedItem(row, 'saved')).filter(Boolean);
  return filterNamed(items, query);
}

async function loadPacks(record, query) {
  const items = (await loadSavedRows(record)).map(packItem).filter(Boolean);
  return filterNamed(items, query);
}

async function loadTeam(record, query) {
  const memberships = await record.client
    .from('team_members')
    .select('team_id')
    .eq('user_id', record.userId);
  if (memberships.error) throw memberships.error;
  const teamIds = (memberships.data || []).map((row) => row.team_id).filter(Boolean);
  if (!teamIds.length) return [];
  const listed = await record.client
    .from('team_items')
    .select('id, team_id, item_key, item_type, name, svg')
    .in('team_id', teamIds);
  if (listed.error) throw listed.error;
  const items = (listed.data || []).map(teamItem).filter(Boolean);
  return filterNamed(items, query);
}

async function loadCloud(record, query) {
  const [saved, packs, team] = await Promise.all([
    loadSaved(record, query),
    loadPacks(record, query),
    loadTeam(record, query),
  ]);
  return { saved, packs, team };
}

module.exports = {
  CLOUD_TYPES,
  sanitizedSvg,
  savedItem,
  packItem,
  teamItem,
  loadSaved,
  loadPacks,
  loadTeam,
  loadCloud,
};
