const Anthropic = require('@anthropic-ai/sdk');

const COLORS = ['#6366f1', '#a855f7', '#06b6d4', '#10b981'];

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
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: `You are an expert SVG icon designer specializing in Lucide-style icons. Generate 4 distinct icon variations for: "${prompt}".

Return ONLY valid JSON, no markdown, no explanation:
{
  "icons": [
    {"name": "icon-name", "paths": "<path d='...'/>"},
    {"name": "icon-name", "paths": "<path d='...'/>"},
    {"name": "icon-name", "paths": "<path d='...'/>"},
    {"name": "icon-name", "paths": "<path d='...'/>"}
  ]
}

Critical rules:
- ViewBox is 24x24. Center all content around (12,12). Use the full space x=2..22, y=2..22
- Lucide style: 2px stroke width, round linecaps, round linejoins, no fills
- No svg wrapper, no fill/stroke attributes, no script tags
- Use recognizable, literal shapes for the subject — if asked for a cat, draw pointed ears, whiskers, and a cat face
- Each of the 4 icons must be a clearly different interpretation or style variation
- Prefer simple geometric primitives that clearly communicate the concept
- For animals: include defining features (ears, snout, tail, distinctive markings)
- For objects: include key identifying details that make it unmistakable
- Paths must be clean and not overlap awkwardly`,
      }],
    });

    const text = message.content[0].text;
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON in response');

    const parsed = JSON.parse(jsonMatch[0]);
    const icons = Array.isArray(parsed.icons) ? parsed.icons : [];
    if (!icons.length) throw new Error('No icons returned');

    const svgs = icons.slice(0, 4).map((icon, i) => {
      const color = COLORS[i % COLORS.length];
      const paths = (icon.paths || '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\bon\w+="[^"]*"/gi, '');
      return `<svg width="100" height="100" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" rx="16" fill="${color}"/><g transform="translate(50,50) scale(3) translate(-12,-12)" fill="none" stroke="white" stroke-width="0.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
    });

    res.status(200).json({ svgs });
  } catch (err) {
    console.error('Claude error:', err.message);
    res.status(500).json({ error: err.message });
  }
};
