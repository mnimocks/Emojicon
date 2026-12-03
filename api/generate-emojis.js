const Anthropic = require('@anthropic-ai/sdk');
const { cleanPrompt, createDrawing } = require('./lib/claude');
const { wrapEmojiSvg } = require('./lib/svg');

function emojiPrompt(subject) {
  return `Draw 4 different emoji illustrations of "${subject}".

Each "paths" string is inner SVG markup for a 100×100 viewBox (no <svg> element).

Style:
- Round, colorful, filled shapes in the Apple/Google emoji style. Not thin line art.
- Use only circle, ellipse, rect, path, and polygon.
- Put a solid fill on every shape. fill-opacity is allowed for blush and highlights. No gradients, filters, images, scripts, or style blocks.
- Keep shapes inside a margin of about 6 units.
- Add one soft white highlight (opacity about 0.35) so the form has volume.
- Use saturated colors.

What to draw:
- If the subject is a face, person, animal, or character, start with a round base and add ears, eyes, a mouth, and optional blush. Make the 4 expressions different (happy, excited, content, playful).
- If the subject is an object, food, vehicle, or place, draw that object itself. Do not put it on a yellow smiley face unless the prompt asks for a face.
- A cat needs pointed ears, eyes, and whiskers. A rocket needs a body, fins, a window, and a flame. A coffee cup needs a cup, a handle, and a drink or steam.

The 4 illustrations must differ in expression, angle, or which details are included. Do not repeat one drawing.`;
}

async function generateEmojiSvgs(client, prompt) {
  return createDrawing(client, {
    maxTokens: 8192,
    prompt: emojiPrompt(prompt),
    normalize: wrapEmojiSvg,
  });
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const prompt = cleanPrompt(req.body && req.body.prompt);
  if (!prompt) {
    res.status(400).json({ error: 'Missing prompt' });
    return;
  }

  try {
    const svgs = await generateEmojiSvgs(new Anthropic(), prompt);
    res.status(200).json({ svgs });
  } catch (err) {
    console.error('Claude error:', err.message);
    res.status(500).json({ error: err.message });
  }
}

module.exports = handler;
module.exports.emojiPrompt = emojiPrompt;
module.exports.generateEmojiSvgs = generateEmojiSvgs;
