const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { crc32, listEntries } = require('../zip-store');
const {
  PLATFORMS,
  SLACK_MAX_BYTES,
  DISCORD_MAX_BYTES,
  DEFAULT_PADDING,
  slugPrefix,
  slugEmojiName,
  emojiFileBase,
  uniqueFileBase,
  shortcode,
  zipFileName,
  buildShortcodeSheet,
  checkSizeBudget,
  clampPadding,
  contentBox,
  ensureViewBox,
  sanitizeSvg,
  pngDimensions,
  encodeWithinBudget,
  buildEmojiPack,
  buildSingleEmojiPack,
  sizedNotionSvg,
} = require('../emoji-pack');

const SAMPLE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#18181b"/></svg>';

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function encodePng(width, height, rgba) {
  const w = Math.max(1, width | 0);
  const h = Math.max(1, height | 0);
  const pixel = rgba || [24, 24, 27, 0];
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 4;
      raw[i] = pixel[0];
      raw[i + 1] = pixel[1];
      raw[i + 2] = pixel[2];
      raw[i + 3] = pixel[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function oversizedPng(width, height, minBytes) {
  const png = encodePng(width, height);
  if (png.length >= minBytes) return png;
  return Buffer.concat([png, Buffer.alloc(minBytes - png.length, 7)]);
}

function entryMap(zip) {
  const map = new Map();
  for (const entry of listEntries(zip)) map.set(entry.name, entry);
  return map;
}

function mockRasterize(seen) {
  return async (svg, size, frame) => {
    if (seen) seen.push({ svg, size, frame });
    assert.match(svg, /<svg\b/);
    assert.equal(/script|onclick/i.test(svg), false);
    if (frame && frame.format === 'webp') {
      return Buffer.from('RIFFWEBP' + size + '-' + (frame.quality || 0.92));
    }
    return encodePng(size, size);
  };
}

test('platform presets use Slack/Discord 128 and Notion 280 with strict byte budgets', () => {
  assert.equal(PLATFORMS.slack.size, 128);
  assert.equal(PLATFORMS.discord.size, 128);
  assert.equal(PLATFORMS.notion.size, 280);
  assert.equal(PLATFORMS.slack.maxBytes, 128 * 1024);
  assert.equal(PLATFORMS.discord.maxBytes, 256 * 1024);
  assert.equal(SLACK_MAX_BYTES, 131072);
  assert.equal(DISCORD_MAX_BYTES, 262144);
  assert.equal(PLATFORMS.notion.maxBytes, null);
  assert.equal(DEFAULT_PADDING, 10);
  assert.equal(clampPadding(undefined), 10);
  assert.equal(clampPadding(0), 0);
  assert.equal(clampPadding(99), 40);
  const box = contentBox(128, 10);
  assert.equal(box.inset, 12.8);
  assert.equal(box.inner, 128 - 25.6);
});

test('prefix slugification keeps Slack/Discord-safe lowercase names and shortcodes', () => {
  assert.equal(slugPrefix('Acme Co!'), 'acme-co');
  assert.equal(slugPrefix('--ACME--'), 'acme');
  assert.equal(slugPrefix('acme_labs'), 'acme_labs');
  assert.equal(slugPrefix(''), '');
  assert.equal(slugEmojiName('Rocket Ship'), 'rocket-ship');
  assert.equal(emojiFileBase('Rocket', 'acme', 'slack'), 'acme-rocket');
  assert.equal(emojiFileBase('Rocket', 'ACME!!', 'discord'), 'acme_rocket');
  assert.equal(emojiFileBase('Rocket', 'ACME!!', 'slack'), 'acme-rocket');
  assert.equal(shortcode('acme-rocket'), ':acme-rocket:');
  assert.equal(shortcode('acme_rocket'), ':acme_rocket:');
  assert.equal(zipFileName('slack', { prefix: 'acme' }), 'getemojicon-acme-slack-emojis.zip');
  assert.equal(zipFileName('discord', { prefix: 'acme' }), 'getemojicon-acme-discord-emojis.zip');
  assert.equal(zipFileName('notion', { name: 'Heart Icon' }), 'getemojicon-heart-icon-notion-icons.zip');
  assert.equal(zipFileName('all', { prefix: 'acme' }), 'getemojicon-acme-emoji-pack.zip');
  const long = emojiFileBase('a'.repeat(40), 'brand-prefix-name', 'discord');
  assert.ok(long.length <= 32);
  assert.match(long, /^[a-z0-9][a-z0-9_]*[a-z0-9]$/);
  assert.equal(long.includes('-'), false);
  const used = new Set();
  assert.equal(uniqueFileBase('Home', 'acme', 'slack', used), 'acme-home');
  assert.equal(uniqueFileBase('Home', 'acme', 'slack', used), 'acme-home-2');
  const discordUsed = new Set();
  assert.equal(uniqueFileBase('Home', 'acme', 'discord', discordUsed), 'acme_home');
  assert.equal(uniqueFileBase('Home', 'acme', 'discord', discordUsed), 'acme_home_2');
});

test('Discord names use underscores and shortcodes.txt matches each platform', async () => {
  assert.equal(slugPrefix('Acme Co!', 'discord'), 'acme_co');
  assert.equal(slugEmojiName('Rocket Ship', 'discord'), 'rocket_ship');
  assert.equal(emojiFileBase('Rocket Ship', 'acme', 'discord'), 'acme_rocket_ship');
  const discord = await buildSingleEmojiPack(SAMPLE, {
    name: 'Rocket Ship',
    prefix: 'Acme',
    platform: 'discord',
    rasterize: mockRasterize(),
  });
  const discordEntries = entryMap(discord.zip);
  assert.ok(discordEntries.has('acme_rocket_ship.png'));
  assert.equal(discordEntries.has('acme-rocket-ship.png'), false);
  const discordCodes = Buffer.from(discordEntries.get('shortcodes.txt').data).toString('utf8');
  assert.match(discordCodes, /:acme_rocket_ship:/);
  assert.equal(discordCodes.includes(':acme-rocket-ship:'), false);
  assert.match(Buffer.from(discordEntries.get('README.txt').data).toString('utf8'), /underscores/);

  const slack = await buildSingleEmojiPack(SAMPLE, {
    name: 'Rocket Ship',
    prefix: 'Acme',
    platform: 'slack',
    rasterize: mockRasterize(),
  });
  const slackCodes = Buffer.from(entryMap(slack.zip).get('shortcodes.txt').data).toString('utf8');
  assert.match(slackCodes, /:acme-rocket-ship:/);
  assert.equal(slackCodes.includes(':acme_rocket_ship:'), false);

  const all = await buildEmojiPack([
    { name: 'Rocket Ship', svg: SAMPLE },
  ], {
    prefix: 'acme',
    platform: 'all',
    rasterize: mockRasterize(),
  });
  const allEntries = entryMap(all.zip);
  assert.ok(allEntries.has('slack/acme-rocket-ship.png'));
  assert.ok(allEntries.has('discord/acme_rocket_ship.png'));
  assert.ok(allEntries.has('notion/acme-rocket-ship.png'));
  const allCodes = Buffer.from(allEntries.get('shortcodes.txt').data).toString('utf8');
  assert.match(allCodes, /Slack/);
  assert.match(allCodes, /Discord/);
  assert.match(allCodes, /Notion/);
  assert.match(allCodes, /:acme-rocket-ship:/);
  assert.match(allCodes, /:acme_rocket_ship:/);
  const sheet = buildShortcodeSheet(all.manifest.items, ['slack', 'discord', 'notion']);
  assert.match(sheet, /Discord\n:acme_rocket_ship:/);
});

test('size-limit checks flag Slack 128 KB and Discord 256 KB overruns', () => {
  const slackOk = checkSizeBudget(Buffer.alloc(SLACK_MAX_BYTES), 'slack');
  const slackOver = checkSizeBudget(Buffer.alloc(SLACK_MAX_BYTES + 1), 'slack');
  const discordOk = checkSizeBudget(Buffer.alloc(DISCORD_MAX_BYTES), 'discord');
  const discordOver = checkSizeBudget(Buffer.alloc(DISCORD_MAX_BYTES + 1), 'discord');
  const notion = checkSizeBudget(Buffer.alloc(DISCORD_MAX_BYTES + 50), 'notion');
  assert.equal(slackOk.ok, true);
  assert.equal(slackOver.ok, false);
  assert.equal(slackOver.over, true);
  assert.equal(discordOk.ok, true);
  assert.equal(discordOver.ok, false);
  assert.equal(notion.ok, true);
});

test('oversized Slack PNG is compressed when possible and warned when still over', async () => {
  const svg = SAMPLE;
  const compressed = await encodeWithinBudget(svg, 'slack', 'png', {
    padding: 10,
    rasterize: async () => oversizedPng(128, 128, SLACK_MAX_BYTES + 80),
    compress: async () => encodePng(128, 128),
  });
  assert.equal(compressed.compressed, true);
  assert.equal(compressed.budget.ok, true);
  assert.ok(compressed.bytes.length <= SLACK_MAX_BYTES);

  const stuck = await encodeWithinBudget(svg, 'slack', 'png', {
    padding: 10,
    rasterize: async () => oversizedPng(128, 128, SLACK_MAX_BYTES + 80),
  });
  assert.equal(stuck.budget.ok, false);
  assert.match(stuck.warning, /Slack file is/);
});

test('single-icon Slack ZIP uses 128×128 PNG, prefix names, README, and shortcodes', async () => {
  const seen = [];
  const pack = await buildSingleEmojiPack(SAMPLE, {
    name: 'Rocket',
    prefix: 'Acme',
    platform: 'slack',
    padding: 10,
    webp: true,
    rasterize: mockRasterize(seen),
  });
  assert.equal(pack.filename, 'getemojicon-acme-slack-emojis.zip');
  const entries = entryMap(pack.zip);
  assert.ok(entries.has('acme-rocket.png'));
  assert.ok(entries.has('acme-rocket.webp'));
  assert.ok(entries.has('README.txt'));
  assert.ok(entries.has('shortcodes.txt'));
  assert.ok(entries.has('manifest.json'));
  assert.deepEqual(pngDimensions(entries.get('acme-rocket.png').data), { width: 128, height: 128 });
  assert.ok(seen.every((row) => row.size === 128));
  assert.ok(seen.every((row) => row.frame.padding === 10));
  const readme = Buffer.from(entries.get('README.txt').data).toString('utf8');
  const codes = Buffer.from(entries.get('shortcodes.txt').data).toString('utf8');
  assert.match(readme, /128 KB/);
  assert.match(readme, /:prefix-name:/);
  assert.match(codes, /:acme-rocket:/);
  const manifest = JSON.parse(Buffer.from(entries.get('manifest.json').data).toString('utf8'));
  assert.equal(manifest.items[0].files[0].shortcode, ':acme-rocket:');
  assert.equal(manifest.items[0].files[0].outputs[0].ok, true);
  assert.equal(pack.warnings.length, 0);
});

test('Discord and Notion packs use their preset dimensions and ZIP names', async () => {
  const discord = await buildSingleEmojiPack(SAMPLE, {
    name: 'Heart',
    prefix: 'acme',
    platform: 'discord',
    rasterize: mockRasterize(),
  });
  assert.equal(discord.filename, 'getemojicon-acme-discord-emojis.zip');
  const discordEntries = entryMap(discord.zip);
  assert.deepEqual(pngDimensions(discordEntries.get('acme_heart.png').data), { width: 128, height: 128 });
  assert.match(Buffer.from(discordEntries.get('README.txt').data).toString('utf8'), /256 KB/);

  const notion = await buildSingleEmojiPack(SAMPLE, {
    name: 'Heart',
    prefix: 'acme',
    platform: 'notion',
    svg: true,
    rasterize: mockRasterize(),
  });
  assert.equal(notion.filename, 'getemojicon-acme-notion-icons.zip');
  const notionEntries = entryMap(notion.zip);
  assert.deepEqual(pngDimensions(notionEntries.get('acme-heart.png').data), { width: 280, height: 280 });
  const svg = Buffer.from(notionEntries.get('acme-heart.svg').data).toString('utf8');
  assert.match(svg, /width="280"/);
  assert.match(svg, /height="280"/);
  assert.match(svg, /viewBox=/);
});

test('all-platforms pack ZIP folders Slack, Discord, and Notion files together', async () => {
  const pack = await buildEmojiPack([
    { name: 'Rocket', svg: SAMPLE },
    { name: 'Heart', svg: SAMPLE },
  ], {
    prefix: 'acme',
    platform: 'all',
    webp: false,
    svg: true,
    packName: 'acme',
    rasterize: mockRasterize(),
  });
  assert.equal(pack.filename, 'getemojicon-acme-emoji-pack.zip');
  const names = listEntries(pack.zip).map((entry) => entry.name);
  assert.ok(names.includes('slack/acme-rocket.png'));
  assert.ok(names.includes('discord/acme_heart.png'));
  assert.ok(names.includes('notion/acme-rocket.png'));
  assert.ok(names.includes('notion/acme-rocket.svg'));
  assert.ok(names.includes('README.txt'));
  assert.ok(names.includes('shortcodes.txt'));
  assert.ok(names.includes('manifest.json'));
  const slack = listEntries(pack.zip).find((entry) => entry.name === 'slack/acme-rocket.png');
  const notion = listEntries(pack.zip).find((entry) => entry.name === 'notion/acme-heart.png');
  assert.deepEqual(pngDimensions(slack.data), { width: 128, height: 128 });
  assert.deepEqual(pngDimensions(notion.data), { width: 280, height: 280 });
  const codes = Buffer.from(entryMap(pack.zip).get('shortcodes.txt').data).toString('utf8');
  assert.match(codes, /:acme-rocket:/);
  assert.match(codes, /:acme-heart:/);
  assert.match(codes, /:acme_rocket:/);
  assert.match(codes, /:acme_heart:/);
});

test('emoji pack sanitizes SVG, adds a missing viewBox, and scales no-viewBox artwork', async () => {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onclick="alert(1)"><script>alert(1)</script><rect width="100" height="100" fill="#4f46e5"/></svg>';
  assert.equal(/viewBox=/i.test(dirty), false);
  const clean = sanitizeSvg(dirty);
  assert.equal(/script|onclick/i.test(clean), false);
  assert.match(clean, /viewBox="0 0 100 100"/);
  assert.match(ensureViewBox('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="8"/></svg>'), /viewBox="0 0 24 24"/);
  const seen = [];
  await buildSingleEmojiPack(dirty, {
    name: 'Square',
    platform: 'slack',
    rasterize: mockRasterize(seen),
  });
  assert.ok(seen.length >= 1);
  for (const row of seen) {
    assert.match(row.svg, /viewBox="0 0 100 100"/);
    assert.equal(/script|onclick/i.test(row.svg), false);
    assert.equal(row.size, 128);
  }
  const notionSvg = sizedNotionSvg(clean, 10);
  assert.match(notionSvg, /viewBox="/);
  assert.match(notionSvg, /width="280"/);
});

test('pack manifest records Slack oversize warnings after compression cannot fit', async () => {
  const pack = await buildSingleEmojiPack(SAMPLE, {
    name: 'Heavy',
    platform: 'slack',
    rasterize: async (svg, size) => oversizedPng(size, size, SLACK_MAX_BYTES + 32),
  });
  assert.ok(pack.warnings.length >= 1);
  assert.match(pack.warnings[0], /slack\/heavy\.png|heavy\.png/);
  const manifest = pack.manifest;
  assert.equal(manifest.items[0].files[0].outputs[0].ok, false);
  assert.ok(manifest.warnings.length >= 1);
  const readme = Buffer.from(entryMap(pack.zip).get('README.txt').data).toString('utf8');
  assert.match(readme, /Size warnings/);
});
