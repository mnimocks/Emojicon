const { createDrawing } = require('./lib/claude');
const { wrapIconSvg } = require('./lib/svg');
const { handleGenerate } = require('../lib/generate');
const { handleIconPack, isPackRequest } = require('../lib/icon-pack');

function iconPrompt(subject) {
  return `Draw 4 different icons of "${subject}".

Each "paths" string is inner SVG markup for a 24×24 grid (no <svg> element).

Draw every icon in the same monoline style:
- Keep the artwork inside x=2..22 and y=2..22, centered on the subject.
- Use only path, circle, ellipse, rect, line, polyline, and polygon.
- Do not set fill, stroke, stroke-width, color, opacity, style, class, or transform. A 1.75px round stroke and no fill are applied for you. Do not draw a background rectangle.
- Closed outlines for solid parts (head, cup, body, fins). Short lines for thin parts (whiskers, steam, flame).
- Make the subject obvious at a glance. Use a few large shapes, not a scribble of tiny strokes. Details must be big enough to survive a thick stroke (eyes and windows at least 2 units across). Keep parallel lines at least 2.5 units apart so they do not fuse.

The four icons must be different drawings, not the same drawing repeated:
1. Front view with the features that identify the subject.
2. A different angle or state.
3. A more detailed version.
4. A simpler version made of fewer, bolder shapes.

Literal subjects, not metaphors:
- A cat has two pointed ears, a round head, two eyes, a nose, and whiskers.
- A rocket has a nose, a body, fins, and a window or flame.
- A coffee cup has a cup, an open rim, and a handle.
- For anything else, draw that object. Do not substitute a star, a circle, or an unrelated symbol.`;
}

async function generateIconSvgs(client, prompt) {
  return createDrawing(client, {
    maxTokens: 8192,
    prompt: iconPrompt(prompt),
    normalize: wrapIconSvg,
  });
}

async function handler(req, res, deps) {
  if (isPackRequest(req && req.body)) {
    return handleIconPack(req, res, deps || {});
  }
  return handleGenerate(req, res, { generate: generateIconSvgs, deps: deps || {} });
}

module.exports = handler;
module.exports.iconPrompt = iconPrompt;
module.exports.generateIconSvgs = generateIconSvgs;
module.exports.handleIconPack = handleIconPack;
