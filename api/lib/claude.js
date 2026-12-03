// claude-sonnet-4-5 retired on 2026-11-30. Its replacement is claude-sonnet-5-5.
// Sonnet 5.5 thinks before answering unless thinking.type is "between_tools"
// ("disabled" is a 400 on this model). max_tokens covers thinking plus text, so
// a small budget can stop before any SVG. Responses can also start with a
// thinking block, which has no .text.

const MODEL = 'claude-sonnet-5-5';
const MAX_PROMPT_CHARS = 400;

const DRAWING_SCHEMA = {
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
};

function cleanPrompt(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f]+/g, ' ')
    .replace(/["`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PROMPT_CHARS);
}

function buildRequest({ maxTokens, prompt }) {
  return {
    model: MODEL,
    max_tokens: maxTokens,
    // No up-front thinking. This model rejects thinking.type "disabled".
    // between_tools is valid at effort high and below, and takes no other fields.
    thinking: { type: 'between_tools' },
    output_config: {
      effort: 'medium',
      format: {
        type: 'json_schema',
        schema: DRAWING_SCHEMA,
      },
    },
    messages: [{ role: 'user', content: prompt }],
  };
}

function readText(message) {
  const blocks = message && Array.isArray(message.content) ? message.content : [];
  const text = blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
    .trim();
  if (!text) {
    const reason = message && message.stop_reason ? message.stop_reason : 'unknown';
    throw new Error(`Model returned no text (stop_reason: ${reason})`);
  }
  return text;
}

function parseJsonValue(text) {
  const stripped = String(text).replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(stripped);
  } catch (_) {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('No JSON in response');
    try {
      return JSON.parse(stripped.slice(start, end + 1));
    } catch (_) {
      throw new Error('Model returned invalid JSON');
    }
  }
}

function parseIconList(text) {
  const value = parseJsonValue(text);
  const icons = Array.isArray(value) ? value : value && value.icons;
  if (!Array.isArray(icons)) throw new Error('No drawings returned');
  return icons.filter((icon) => icon && typeof icon.paths === 'string' && icon.paths.trim());
}

function isRetryable(err) {
  const status = err && err.status;
  if (!status) return true;
  return status === 429 || status >= 500;
}

function svgsFromIcons(icons, normalize) {
  const svgs = [];
  for (const icon of icons) {
    try {
      const svg = normalize(icon.paths);
      if (!svgs.includes(svg)) svgs.push(svg);
    } catch (_) {
      // Skip a variation that sanitized to nothing usable.
    }
    if (svgs.length === 4) break;
  }
  return svgs;
}

async function createDrawing(client, { maxTokens, prompt, normalize }) {
  const params = buildRequest({ maxTokens, prompt });
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const message = await client.messages.create(params);
      const icons = parseIconList(readText(message));
      const svgs = svgsFromIcons(icons, normalize);
      if (!svgs.length) throw new Error('No usable drawings returned');
      return svgs;
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || attempt === 1) throw err;
    }
  }
  throw lastError;
}

module.exports = {
  MODEL,
  DRAWING_SCHEMA,
  cleanPrompt,
  buildRequest,
  readText,
  parseIconList,
  createDrawing,
};
