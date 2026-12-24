const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { buildRequest, readText, parseIconList, createDrawing, cleanPrompt, MODEL } = require('../api/lib/claude');
const { wrapIconSvg, wrapEmojiSvg, ICON_STROKE_WIDTH } = require('../api/lib/svg');
const { applyIconAppearance, isSafeIconSvg } = require('../icon-appearance');
const { buildFeedbackRow } = require('../feedback');
const generateIcons = require('../api/generate-icons');
const generateEmojis = require('../api/generate-emojis');

function message(text, { thinkingFirst = false, stopReason = 'end_turn' } = {}) {
  const textBlock = { type: 'text', text };
  const thinking = { type: 'thinking', thinking: '', signature: 'sig' };
  return {
    stop_reason: stopReason,
    content: thinkingFirst ? [thinking, textBlock] : [textBlock],
  };
}

function fakeClient(responses) {
  const calls = [];
  let i = 0;
  return {
    calls,
    messages: {
      async create(params) {
        calls.push(params);
        const next = responses[Math.min(i, responses.length - 1)];
        i += 1;
        if (typeof next === 'function') return next(params);
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

function mockRes() {
  return {
    statusCode: null,
    body: null,
    ended: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
}

const CAT = `<circle cx="12" cy="13" r="6" stroke-width="0.5"/><path d="M7 9 L8 4 L11 8"/><path d="M17 9 L16 4 L13 8"/>`;

test('request uses Sonnet 5.5 without up-front thinking', () => {
  const params = buildRequest({ maxTokens: 8192, prompt: 'draw a cat' });
  assert.equal(params.model, MODEL);
  assert.equal(params.model, 'claude-sonnet-5-5');
  assert.equal(params.max_tokens, 8192);
  assert.deepEqual(params.thinking, { type: 'between_tools' });
  assert.equal(params.output_config.effort, 'medium');
  assert.equal(params.output_config.format.type, 'json_schema');
  assert.equal(params.output_config.format.schema.additionalProperties, false);
  assert.equal(params.temperature, undefined);
  assert.equal(params.top_p, undefined);
  assert.equal(params.top_k, undefined);
  assert.equal(params.messages.at(-1).role, 'user');
});

test('text is read from text blocks when a thinking block comes first', () => {
  const payload = '{"icons":[{"name":"cat","paths":"<circle cx=\\"12\\" cy=\\"12\\" r=\\"6\\"/>"}]}';
  const text = readText(message(payload, { thinkingFirst: true }));
  const icons = parseIconList(text);
  assert.equal(icons.length, 1);
  assert.match(icons[0].paths, /circle/);
});

test('missing text reports the stop reason instead of reading content[0].text', () => {
  assert.throws(
    () => readText({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '', signature: 'sig' }] }),
    /stop_reason: max_tokens/,
  );
});

test('fenced JSON still parses', () => {
  const icons = parseIconList('```json\n{"icons":[{"name":"cup","paths":"<rect x=\\"6\\" y=\\"8\\" width=\\"8\\" height=\\"8\\"/>"}]}\n```');
  assert.equal(icons[0].name, 'cup');
});

test('icon wrapper uses a 24 grid and a real stroke, and ignores model hairlines', () => {
  const svg = wrapIconSvg(`${CAT}<script>alert(1)</script><rect width="24" height="24" fill="#6366f1"/><g onmouseover="alert(1)" fill="#fff"><circle cx="10" cy="12" r="1"/></g>`);
  assert.match(svg, /viewBox="0 0 24 24"/);
  assert.match(svg, new RegExp(`stroke-width="${ICON_STROKE_WIDTH}"`));
  assert.match(svg, /stroke="#18181b"/);
  assert.equal(svg.includes('currentColor'), false);
  assert.match(svg, /fill="none"/);
  assert.equal(svg.includes('stroke-width="0.5"'), false);
  assert.equal(svg.includes('scale('), false);
  assert.equal(svg.includes('<script'), false);
  assert.equal(svg.includes('onmouseover'), false);
  assert.equal(svg.includes('#6366f1'), false);
  assert.equal(svg.includes('fill="#fff"'), false);
  assert.match(svg, /<circle cx="12" cy="13" r="6"/);
  assert.match(svg, /<circle cx="10" cy="12" r="1"/);
  const visualPx = ICON_STROKE_WIDTH * (100 / 24);
  assert.ok(visualPx > 5, `expected a visible stroke, got ${visualPx}px`);
});

test('emoji wrapper keeps fills and drops scripts', () => {
  const svg = wrapEmojiSvg('<circle cx="50" cy="50" r="40" fill="#FFD93D"/><script>bad()</script><path d="M30 55 Q50 75 70 55" fill="#333" onload="alert(1)"/>');
  assert.match(svg, /viewBox="0 0 100 100"/);
  assert.match(svg, /fill="#FFD93D"/);
  assert.match(svg, /fill="#333"/);
  assert.equal(svg.includes('<script'), false);
  assert.equal(svg.includes('onload'), false);
  assert.equal(svg.includes('stroke-width="1.75"'), false);
});

test('prompts ask for distinct literal drawings', () => {
  const icons = generateIcons.iconPrompt('a cat face with pointed ears');
  assert.match(icons, /a cat face with pointed ears/);
  assert.match(icons, /different drawings/);
  assert.match(icons, /two pointed ears/);
  assert.match(icons, /Do not draw a background rectangle/);
  assert.match(icons, /2\.5 units apart/);

  const emojis = generateEmojis.emojiPrompt('coffee cup');
  assert.match(emojis, /coffee cup/);
  assert.match(emojis, /Do not put it on a yellow smiley face/);
  assert.match(emojis, /filled shapes/);
});

test('prompts are trimmed and capped', () => {
  assert.equal(cleanPrompt('  cat   face \n'), 'cat face');
  assert.equal(cleanPrompt('a "cat"'), "a 'cat'");
  assert.equal(cleanPrompt(`x${'y'.repeat(500)}`).length, 400);
  assert.equal(cleanPrompt('   '), '');
});

test('icon generation reads past a leading thinking block and returns a thick icon', async () => {
  const body = JSON.stringify({
    icons: [
      { name: 'cat-front', paths: CAT },
      { name: 'cat-front-copy', paths: CAT },
      { name: 'rocket', paths: '<path d="M12 3 L16 14 L8 14 Z"/><path d="M9 14 L7 18 L12 16 L17 18 L15 14"/>' },
    ],
  });
  const client = fakeClient([message(body, { thinkingFirst: true })]);
  const svgs = await generateIcons.generateIconSvgs(client, 'cat');
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].model, 'claude-sonnet-5-5');
  assert.equal(client.calls[0].thinking.type, 'between_tools');
  assert.equal(client.calls[0].max_tokens, 8192);
  assert.equal(svgs.length, 2);
  assert.match(svgs[0], /stroke-width="1.75"/);
  assert.equal(svgs[0].includes('scale('), false);
});

test('a truncated first reply is retried once', async () => {
  const good = message(JSON.stringify({
    icons: [{ name: 'cup', paths: '<path d="M6 8 H16 V16 H6 Z"/><path d="M16 10 H18 A2 2 0 0 1 18 14 H16"/>' }],
  }));
  const client = fakeClient([
    message('{"icons":[{"name":"cup","paths":"', { stopReason: 'max_tokens' }),
    good,
  ]);
  const svgs = await generateEmojis.generateEmojiSvgs(client, 'coffee cup');
  assert.equal(client.calls.length, 2);
  assert.equal(svgs.length, 1);
  assert.match(svgs[0], /viewBox="0 0 100 100"/);
  assert.match(svgs[0], /<path d="M6 8 H16 V16 H6 Z"/);
});

test('request errors are not retried', async () => {
  const err = new Error('thinking.type disabled is not allowed');
  err.status = 400;
  const client = fakeClient([err]);
  await assert.rejects(
    () => createDrawing(client, { maxTokens: 8192, prompt: 'x', normalize: wrapIconSvg }),
    /not allowed/,
  );
  assert.equal(client.calls.length, 1);
});

test('exported icons carry an explicit stroke and the chosen background', () => {
  const base = wrapIconSvg('<circle cx="12" cy="12" r="6"/>');
  const transparent = applyIconAppearance(base, { stroke: '#6366f1', background: 'transparent' });
  assert.match(transparent, /stroke="#6366f1"/);
  assert.equal(transparent.includes('currentColor'), false);
  assert.equal(transparent.includes('data-icon-bg'), false);

  const white = applyIconAppearance(transparent, { stroke: 'fff', background: 'white' });
  assert.match(white, /stroke="#ffffff"/);
  assert.match(white, /<rect width="24" height="24" fill="#ffffff" stroke="none" data-icon-bg="1"\/>/);

  const black = applyIconAppearance(white, { stroke: '#000000', background: 'black' });
  assert.match(black, /stroke="#000000"/);
  assert.match(black, /fill="#000000"/);
  assert.equal(black.includes('fill="#ffffff"'), false);

  const cleared = applyIconAppearance(black, { stroke: 'not-a-color', background: 'nope' });
  assert.match(cleared, /stroke="#18181b"/);
  assert.equal(cleared.includes('data-icon-bg'), false);
  assert.equal(isSafeIconSvg(cleared), true);
  assert.equal(isSafeIconSvg(cleared.replace('<svg', '<svg onclick="alert(1)"')), false);
});

test('priority support is not advertised', () => {
  const home = fs.readFileSync('index.html', 'utf8');
  const pro = fs.readFileSync('emojicon-pro.html', 'utf8');
  assert.equal(home.includes('Priority support'), false);
  assert.equal(pro.includes('Priority feature requests'), false);
  assert.equal(/\$7(?!9)/.test(pro), false);
  assert.equal(pro.includes('$149'), false);
  assert.equal(pro.includes('7-day'), false);
  assert.equal(pro.includes('money-back'), false);
  assert.match(pro, /Brand Kit/);
  assert.match(pro, /\$5 \/ month/);
  assert.match(pro, /\$39 \/ year/);
  assert.match(pro, /\$79 once/);
  assert.match(home, /emojicon-pro\.html/);
  assert.match(home, /id="feedback-modal"/);
  assert.match(home, /FeedbackForm\.buildFeedbackRow/);
});

test('feedback rows are bug or feature text with no extra fields', () => {
  const row = buildFeedbackRow({
    kind: 'feature',
    body: '  Add a cat icon  ',
    pageUrl: 'https://www.getemojicon.com/',
    userId: '',
  });
  assert.deepEqual(row, {
    kind: 'feature',
    body: 'Add a cat icon',
    page_url: 'https://www.getemojicon.com/',
    user_id: null,
  });
  assert.throws(() => buildFeedbackRow({ kind: 'other', body: 'hi' }), /Choose bug/);
  assert.throws(() => buildFeedbackRow({ kind: 'bug', body: '   ' }), /details/);
  const long = buildFeedbackRow({ kind: 'bug', body: 'x'.repeat(5000), pageUrl: 'p'.repeat(800), userId: 'user-1' });
  assert.equal(long.body.length, 4000);
  assert.equal(long.page_url.length, 500);
  assert.equal(long.user_id, 'user-1');
});

test('handlers reject the wrong method and an empty prompt', async () => {
  const denied = mockRes();
  await generateIcons({ method: 'GET', body: { prompt: 'cat' } }, denied);
  assert.equal(denied.statusCode, 405);

  const missing = mockRes();
  await generateEmojis(
    { method: 'POST', headers: { authorization: 'Bearer good-token' }, body: {} },
    missing,
    {
      client: {
        auth: {
          async getUser() { return { data: { user: { id: 'user-1', email: 'a@b.c' } }, error: null }; },
        },
        from() {
          return {
            select() { return this; },
            eq() { return this; },
            async maybeSingle() { return { data: { tier: 'pro_lifetime' }, error: null }; },
          };
        },
      },
      limiter: { check() { return { ok: true, remaining: 9, retryAfterMs: 0 }; } },
    },
  );
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.body.error, 'Missing prompt');
});
