// Pro style-locked icon packs. One bounded Claude call (plus one retry) draws
// 8 to 12 named icons that share stroke, corners, padding, and detail.
const Anthropic = require('@anthropic-ai/sdk');
const { MODEL, readText, parseIconList, cleanPrompt } = require('../api/lib/claude');
const { wrapIconSvg, ICON_STROKE_WIDTH } = require('../api/lib/svg');
const { DEFAULT_STROKE } = require('../icon-appearance');
const { defaultClient } = require('./auth');
const { signedInPro } = require('./pro');
const { createRateLimiter } = require('./rate-limit');
const { sanitizeSvg, sanitizeLibrarySvg, MAX_BYTES } = require('../svg-sanitize');

const STYLES = ['outline', 'duotone', 'solid', 'hand-drawn', 'pixel', 'match'];
const MIN_COUNT = 8;
const MAX_COUNT = 12;
const MAX_THEME_CHARS = 200;
const MAX_SUBJECTS = 12;
const MAX_SUBJECT_CHARS = 48;
const MAX_REFERENCE_CHARS = 24000;
const MAX_AI_CALLS = 2;
const PACK_TIMEOUT_MS = 90 * 1000;
const PACK_MAX_TOKENS = 16000;
const PACK_RATE_LIMIT = 4;
const PACK_RATE_WINDOW_MS = 10 * 60 * 1000;
// Hobby Fluid compute on this project is 300s. The pack call is capped well
// below that so a slow model still returns a JSON error instead of a platform 504.
const HOBBY_FUNCTION_TIMEOUT_MS = 300 * 1000;

const packLimiter = createRateLimiter({ limit: PACK_RATE_LIMIT, windowMs: PACK_RATE_WINDOW_MS });

const STYLE_RULES = {
  outline: [
    'Uniform-stroke outline family.',
    'fill="none" on every shape. One stroke weight of 1.75 on the 24 grid.',
    'Round caps and round joins. Corner radius about 2. Keep 2 units of padding (artwork inside x=2..22, y=2..22).',
    'Same level of detail on every icon: a few large shapes, no tiny marks under 2 units.',
  ].join(' '),
  duotone: [
    'Duotone family.',
    'Two fills only: a primary #18181b and a secondary #a1a1aa. No hairline strokes.',
    'Same padding (2 units), same corner treatment, same shape language and detail on every icon.',
  ].join(' '),
  solid: [
    'Solid glyph family.',
    'Filled silhouettes, fill="#18181b", no stroke. Same optical size, padding, and corner treatment.',
    'Keep counters and gaps at least 2 units so the glyph stays readable at 16px.',
  ].join(' '),
  'hand-drawn': [
    'Hand-drawn family.',
    'Slightly irregular stroke, still one weight near 1.75, round caps. No fills except small dots.',
    'Same wobble amount, padding, and detail on every icon so they read as one sketch set.',
  ].join(' '),
  pixel: [
    'Pixel family.',
    'Axis-aligned rectangles on a 16×16 pixel grid mapped into the 24 viewBox. fill="#18181b", no stroke, shape-rendering crispEdges.',
    'Same pixel size, padding, and silhouette weight on every icon.',
  ].join(' '),
  match: [
    'Match the reference icon exactly as a family.',
    'Copy its stroke weight, corner treatment, padding, fill vs stroke, and level of detail.',
    'Do not invent a new style. Every icon must look like it came from the same set as the reference.',
  ].join(' '),
};

function send(res, status, body) {
  res.status(status).json(body);
}

function clampCount(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return MIN_COUNT;
  return Math.max(MIN_COUNT, Math.min(MAX_COUNT, n));
}

function cleanSubject(value) {
  return cleanPrompt(value).slice(0, MAX_SUBJECT_CHARS);
}

function parseSubjects(body) {
  const raw = body && body.subjects;
  const list = Array.isArray(raw)
    ? raw
    : String(raw || '')
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  const subjects = [];
  for (const item of list) {
    const name = cleanSubject(item);
    if (name && !subjects.includes(name)) subjects.push(name);
    if (subjects.length >= MAX_SUBJECTS) break;
  }
  return subjects;
}

function parseStyle(value) {
  const style = String(value || 'outline').trim().toLowerCase();
  return STYLES.includes(style) ? style : null;
}

function isPackRequest(body) {
  return Boolean(body && (body.mode === 'pack' || body.pack === true));
}

function sanitizeReference(raw) {
  const text = String(raw || '');
  if (!text.trim()) return { ok: true, svg: '' };
  if (text.length > MAX_BYTES) {
    return { ok: false, error: 'The reference icon is too large. Keep files under 80 KB.' };
  }
  const cleaned = sanitizeSvg(text, { maxBytes: MAX_BYTES });
  if (!cleaned.ok) return { ok: false, error: cleaned.error || 'The reference icon could not be used.' };
  return { ok: true, svg: cleaned.svg, removed: cleaned.removed };
}

function wrapPackSvg(paths, style) {
  if (style === 'outline' || style === 'hand-drawn') {
    try {
      const wrapped = wrapIconSvg(paths);
      const cleanedOutline = sanitizeLibrarySvg(wrapped);
      if (cleanedOutline.ok) return cleanedOutline.svg;
    } catch (_) {
      // Fall through to the filled wrapper when the outline sanitizer finds no strokes.
    }
  }
  const cleaned = sanitizeLibrarySvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24">${paths}</svg>`,
  );
  if (!cleaned.ok) throw new Error(cleaned.error || 'Unusable icon');
  let svg = cleaned.svg;
  if (style === 'pixel') {
    svg = svg.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs;
      if (!/\sshape-rendering=/.test(next)) next += ' shape-rendering="crispEdges"';
      if (!/\sfill=/.test(next)) next += ` fill="${DEFAULT_STROKE}"`;
      return `<svg${next}>`;
    });
  } else if (style === 'solid' || style === 'duotone') {
    svg = svg.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs;
      if (!/\sfill=/.test(next)) next += ` fill="${DEFAULT_STROKE}"`;
      return `<svg${next}>`;
    });
  } else {
    svg = svg.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs;
      if (!/\sfill=/.test(next)) next += ' fill="none"';
      if (!/\sstroke=/.test(next)) next += ` stroke="${DEFAULT_STROKE}"`;
      if (!/\sstroke-width=/.test(next)) next += ` stroke-width="${ICON_STROKE_WIDTH}"`;
      if (!/\sstroke-linecap=/.test(next)) next += ' stroke-linecap="round"';
      if (!/\sstroke-linejoin=/.test(next)) next += ' stroke-linejoin="round"';
      return `<svg${next}>`;
    });
  }
  const again = sanitizeLibrarySvg(svg);
  if (!again.ok) throw new Error(again.error || 'Unusable icon');
  return again.svg;
}

function packPrompt({ theme, subjects, style, count, referenceSvg }) {
  const subjectLine = subjects.length
    ? `Draw exactly these subjects, one icon each, in this order: ${subjects.map((s, i) => `${i + 1}. ${s}`).join('; ')}.`
    : `Invent ${count} distinct subjects that belong to the theme "${theme}".`;
  const themeLine = theme ? `Theme: "${theme}".` : '';
  const refLine = referenceSvg
    ? `Match this reference icon. Its sanitized SVG is:\n${referenceSvg.slice(0, 4000)}`
    : '';
  return `Draw a cohesive icon pack of ${count} icons.

${themeLine}
${subjectLine}

Each item needs a short name and a "paths" string of inner SVG markup for a 24×24 grid (no <svg> element).

Style system:
${STYLE_RULES[style] || STYLE_RULES.outline}

Family rules for every icon:
- Same stroke weight, corner treatment, padding, and level of detail.
- Literal subjects, not metaphors or unrelated stars.
- Use only path, circle, ellipse, rect, line, polyline, and polygon.
- Do not draw a background rectangle. Do not include scripts, handlers, or external references.
- Names must be unique, lowercase, and 1 to 3 words.

${refLine}

Return JSON only.`;
}

function buildPackRequest(prompt) {
  return {
    model: MODEL,
    max_tokens: PACK_MAX_TOKENS,
    thinking: { type: 'between_tools' },
    output_config: {
      effort: 'medium',
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            icons: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  name: { type: 'string' },
                  paths: { type: 'string' },
                },
                required: ['name', 'paths'],
              },
            },
          },
          required: ['icons'],
        },
      },
    },
    messages: [{ role: 'user', content: prompt }],
  };
}

function cleanName(value, fallback) {
  const name = String(value || '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return name || fallback;
}

function iconsFromModel(text, style, count) {
  const parsed = parseIconList(text);
  const icons = [];
  const used = new Set();
  for (const item of parsed) {
    if (icons.length >= count) break;
    try {
      const svg = wrapPackSvg(item.paths, style);
      let name = cleanName(item.name, 'icon-' + (icons.length + 1));
      let unique = name;
      let n = 2;
      while (used.has(unique.toLowerCase())) {
        unique = name + ' ' + n;
        n += 1;
      }
      used.add(unique.toLowerCase());
      icons.push({ name: unique, svg });
    } catch (_) {
      // Skip a drawing that sanitized to nothing usable.
    }
  }
  return icons;
}

function isRetryable(err) {
  if (err && (err.code === 'PACK_TIMEOUT' || err.name === 'AbortError')) return false;
  const status = err && err.status;
  if (!status) return true;
  return status === 429 || status >= 500;
}

function timeoutError() {
  const err = new Error('Pack generation took too long. Try a smaller pack or try again.');
  err.code = 'PACK_TIMEOUT';
  return err;
}

async function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeoutError()), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function createPack(client, request, { timeoutMs = PACK_TIMEOUT_MS, maxCalls = MAX_AI_CALLS } = {}) {
  const params = buildPackRequest(request.prompt);
  let lastError;
  let calls = 0;
  const started = Date.now();
  while (calls < maxCalls) {
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0) throw timeoutError();
    calls += 1;
    try {
      const pending = client.messages.create(params, { timeout: remaining, maxRetries: 0 });
      const message = await withTimeout(Promise.resolve(pending), remaining);
      const icons = iconsFromModel(readText(message), request.style, request.count);
      return { icons, calls };
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || calls >= maxCalls) throw err;
    }
  }
  throw lastError;
}

function validatePackBody(body) {
  const theme = cleanPrompt(body && body.theme).slice(0, MAX_THEME_CHARS);
  const subjects = parseSubjects(body || {});
  const style = parseStyle(body && body.style);
  if (!style) return { ok: false, error: 'Choose outline, duotone, solid, hand-drawn, pixel, or match.' };
  const count = subjects.length >= MIN_COUNT ? Math.min(MAX_COUNT, subjects.length) : clampCount(body && body.count);
  if (!theme && subjects.length < MIN_COUNT && style !== 'match') {
    return { ok: false, error: 'Describe a theme, or list 8 to 12 subjects.' };
  }
  if (style === 'match' && !(body && body.referenceSvg) && !theme && subjects.length < MIN_COUNT) {
    return { ok: false, error: 'Lock onto an icon, or describe the pack you want.' };
  }
  if (subjects.length && subjects.length < MIN_COUNT && !theme) {
    return { ok: false, error: 'List 8 to 12 subjects, or add a theme so the pack can be filled out.' };
  }
  const reference = sanitizeReference(body && body.referenceSvg);
  if (!reference.ok) return reference;
  if (style === 'match' && !reference.svg) {
    return { ok: false, error: 'Choose a generated or saved icon to match.' };
  }
  return {
    ok: true,
    theme,
    subjects: subjects.slice(0, count),
    style,
    count,
    referenceSvg: reference.svg,
    removed: reference.removed || [],
  };
}

async function handleIconPack(req, res, deps = {}) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const env = deps.env || process.env;
  const client = deps.client || defaultClient(env);
  if (!client) {
    send(res, 503, { error: 'Accounts are not set up on the server' });
    return;
  }

  const access = await signedInPro(req, client);
  if (!access.ok) {
    const body = { error: access.error };
    if (access.upgrade) body.upgrade = true;
    send(res, access.status, body);
    return;
  }

  const limiter = deps.packLimiter || packLimiter;
  const gate = limiter.check(access.user.id);
  if (!gate.ok) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(Math.ceil((gate.retryAfterMs || 0) / 1000) || 1));
    }
    send(res, 429, { error: 'Too many icon packs. Try again in a few minutes.' });
    return;
  }

  const parsed = validatePackBody(req.body || {});
  if (!parsed.ok) {
    send(res, 400, { error: parsed.error });
    return;
  }

  const timeoutMs = deps.timeoutMs || PACK_TIMEOUT_MS;
  try {
    const anthropic = deps.anthropic || new Anthropic();
    const prompt = packPrompt(parsed);
    const result = await createPack(anthropic, { ...parsed, prompt }, {
      timeoutMs,
      maxCalls: deps.maxAiCalls || MAX_AI_CALLS,
    });
    if (!result.icons.length) {
      send(res, 502, { error: 'The model did not return a usable pack. Try again.' });
      return;
    }
    const partial = result.icons.length < parsed.count;
    send(res, 200, {
      icons: result.icons,
      style: parsed.style,
      count: result.icons.length,
      requested: parsed.count,
      partial,
      message: partial
        ? `Generated ${result.icons.length} of ${parsed.count} icons. You can keep this partial pack or try again.`
        : '',
      referenceNotes: parsed.removed,
    });
  } catch (err) {
    if (err && err.code === 'PACK_TIMEOUT') {
      send(res, 504, { error: 'Pack generation took too long. Try a smaller pack or try again.' });
      return;
    }
    console.error('Icon pack error:', err && err.message ? err.message : err);
    send(res, 502, { error: 'Could not generate the icon pack. Try again later.' });
  }
}

module.exports = {
  STYLES,
  MIN_COUNT,
  MAX_COUNT,
  MAX_THEME_CHARS,
  MAX_SUBJECTS,
  MAX_REFERENCE_CHARS,
  MAX_AI_CALLS,
  PACK_TIMEOUT_MS,
  PACK_RATE_LIMIT,
  HOBBY_FUNCTION_TIMEOUT_MS,
  packLimiter,
  isPackRequest,
  parseSubjects,
  parseStyle,
  clampCount,
  validatePackBody,
  sanitizeReference,
  packPrompt,
  wrapPackSvg,
  createPack,
  handleIconPack,
};
