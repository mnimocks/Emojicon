const catalog = require('../../data/catalog.json');

const EMOJI_URL = 'https://unpkg.com/unicode-emoji-json@0.4.0/data-by-group.json';
const PAGE_SIZE = 500;

let emojiCache = null;

function filterByName(items, query) {
  const q = String(query || '').trim().toLowerCase();
  const matched = q
    ? items.filter((item) => String(item.name || '').toLowerCase().includes(q))
    : items.slice();
  return {
    items: matched.slice(0, PAGE_SIZE),
    truncated: matched.length > PAGE_SIZE,
    total: matched.length,
  };
}

function iconItems() {
  return catalog.icons.map((icon) => ({ name: icon.name, value: icon.class }));
}

function symbolItems() {
  return catalog.symbols.map((symbol) => ({ name: symbol.name, value: symbol.symbol }));
}

async function emojiItems(fetchImpl) {
  if (!emojiCache) {
    const res = await fetchImpl(EMOJI_URL);
    if (!res.ok) throw new Error('Emoji catalog is unavailable');
    const groups = await res.json();
    const items = [];
    for (const list of Object.values(groups)) {
      for (const entry of list) {
        items.push({
          name: String(entry.name || '').replace(/\b\w/g, (ch) => ch.toUpperCase()),
          value: entry.emoji,
        });
      }
    }
    emojiCache = items;
  }
  return emojiCache;
}

module.exports = {
  EMOJI_URL,
  PAGE_SIZE,
  filterByName,
  iconItems,
  symbolItems,
  emojiItems,
};
