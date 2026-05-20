const Anthropic = require('@anthropic-ai/sdk');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }

  const { prompt } = req.body || {};
  if (!prompt) {
    res.status(400).json({ error: 'Missing prompt' });
    return;
  }

  const client = new Anthropic();

  try {
    const message = await client.messages.create({
      model: 'claude-sonnet-4-5',
      max_tokens: 2048,
      messages: [{
        role: 'user',
        content: `You are an expert emoji SVG designer. Generate 4 distinct emoji-style illustrations for: "${prompt}".

Return ONLY valid JSON, no markdown, no explanation:
{
  "icons": [
    {"name": "emoji-name", "paths": "<circle .../><path .../>"},
    {"name": "emoji-name", "paths": "<circle .../><path .../>"},
    {"name": "emoji-name", "paths": "<circle .../><path .../>"},
    {"name": "emoji-name", "paths": "<circle .../><path .../>"}
  ]
}

Critical rules:
- ViewBox is 100x100. Center all content within this space.
- Style must match Apple/Google emoji aesthetic — round, colorful, expressive, filled shapes
- Every emoji MUST start with a circular face base: <circle cx="50" cy="50" r="45" fill="#FFD93D"/> (use appropriate skin/color tone)
- Use filled shapes with bright colors, NOT line strokes
- Include expressive facial features: eyes (circles or ovals), mouth (path/arc), optional blush cheeks (pink circles, opacity 0.6)
- Each of the 4 must be a clearly different variation or expression of the concept
- For faces: vary the expression (happy, excited, loving, cool, etc.)
- For animals: include defining features (ears, snout, markings, tail elements if space allows)
- For objects/food: make them round, colorful, and emoji-like with shading/highlights
- Add a subtle highlight: <circle cx="35" cy="35" r="8" fill="white" opacity="0.3"/> for dimension
- Use rich, saturated colors. No dull or washed-out colors.
- Paths must only contain valid SVG shape elements (circle, ellipse, path, rect, polygon) — no svg wrapper, no script`,
      }],
    });

    const text = message.content[0].text;
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in response');

    const parsed = JSON.parse(jsonMatch[0]);
    const icons = Array.isArray(parsed.icons) ? parsed.icons : [];
    if (!icons.length) throw new Error('No emojis returned');

    const svgs = icons.slice(0, 4).map(icon => {
      const paths = (icon.paths || '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/\bon\w+="[^"]*"/gi, '');
      return `<svg width="100" height="100" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${paths}</svg>`;
    });

    res.status(200).json({ svgs });
  } catch (err) {
    console.error('Claude error:', err.message);
    res.status(500).json({ error: err.message });
  }
};
