// Shared SVG sanitizer for model output. Icons and emojis keep different paint
// rules: icons inherit one stroke from the wrapper, emojis keep their fills.

const { DEFAULT_STROKE } = require('../../icon-appearance');

const SHAPE = /<(?:path|circle|ellipse|rect|line|polyline|polygon)\b/i;

// 1.75 on a 24 grid is between Heroicons outline (1.5) and Lucide (2).
// Drawn at 100px that is about 7px, instead of the old 1.5px hairline
// (stroke-width 0.5 on a group scaled by 3).
const ICON_STROKE_WIDTH = 1.75;

function stripDangerous(raw) {
  let s = String(raw || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<\?xml[\s\S]*?\?>/gi, '');
  s = s.replace(/<!DOCTYPE[\s\S]*?>/gi, '');
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<\/?(?:script|style|foreignObject|iframe|image|use|object|embed|svg|link|meta|animate|set|mpath)\b[^>]*\/?>/gi, '');
  s = s.replace(/<\/?(?:fe[A-Za-z]+|filter|clipPath|mask|pattern|marker|symbol|defs)\b[^>]*\/?>/gi, '');
  s = s.replace(/\s+on[a-z][\w:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s+(?:href|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/javascript:/gi, '');
  return s;
}

function attrNumber(attrs, name) {
  const match = String(attrs).match(new RegExp(`\\b${name}\\s*=\\s*["']([\\d.]+)`));
  return match ? parseFloat(match[1]) : null;
}

function isBackdropRect(tag, attrs) {
  if (String(tag).toLowerCase() !== 'rect') return false;
  const width = attrNumber(attrs, 'width');
  const height = attrNumber(attrs, 'height');
  return width !== null && height !== null && width >= 20 && height >= 20;
}

function rewriteTags(markup, { dropTag, dropAttr } = {}) {
  return markup.replace(/<([a-zA-Z][\w:-]*)([^<>]*?)>/g, (full, tag, rawAttrs) => {
    const selfClosing = /\/\s*$/.test(rawAttrs);
    const attrs = rawAttrs.replace(/\/\s*$/, '');
    if (dropTag && dropTag(tag, attrs)) return '';
    const kept = [];
    const re = /([:@\w-]+)\s*=\s*("(?:[^"]*)"|'(?:[^']*)'|[^\s"'>]+)/g;
    let match;
    while ((match = re.exec(attrs))) {
      if (dropAttr && dropAttr(match[1], match[2])) continue;
      kept.push(`${match[1]}=${match[2]}`);
    }
    const body = kept.length ? ` ${kept.join(' ')}` : '';
    return `<${tag}${body}${selfClosing ? ' /' : ''}>`;
  });
}

function unquote(rawValue) {
  return String(rawValue).replace(/^['"]|['"]$/g, '').trim().toLowerCase();
}

function dropIconAttr(name, rawValue) {
  const attr = String(name).toLowerCase();
  if (attr === 'fill') return unquote(rawValue) !== 'none';
  if (attr === 'fill-rule' || attr === 'clip-rule') return false;
  if (attr === 'stroke' || attr.startsWith('stroke-')) return true;
  if (attr === 'style' || attr === 'class' || attr === 'id' || attr === 'transform' || attr === 'opacity' || attr === 'color' || attr === 'filter') {
    return true;
  }
  if (attr.startsWith('on') || attr === 'href' || attr === 'xlink:href') return true;
  return false;
}

function dropEmojiAttr(name) {
  const attr = String(name).toLowerCase();
  if (attr === 'style' || attr === 'class' || attr === 'id' || attr === 'filter') return true;
  if (attr.startsWith('on') || attr === 'href' || attr === 'xlink:href') return true;
  return false;
}

function normalizeIconMarkup(raw) {
  return rewriteTags(stripDangerous(raw), {
    dropTag: isBackdropRect,
    dropAttr: dropIconAttr,
  }).trim();
}

function normalizeEmojiMarkup(raw) {
  return rewriteTags(stripDangerous(raw), {
    dropAttr: dropEmojiAttr,
  }).trim();
}

function assertShapes(markup, label) {
  if (!SHAPE.test(markup)) throw new Error(`${label} markup had no shapes`);
  return markup;
}

function wrapIconSvg(shapes) {
  const inner = assertShapes(normalizeIconMarkup(shapes), 'Icon');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 24 24" fill="none" stroke="${DEFAULT_STROKE}" stroke-width="${ICON_STROKE_WIDTH}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}

function wrapEmojiSvg(shapes) {
  const inner = assertShapes(normalizeEmojiMarkup(shapes), 'Emoji');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">${inner}</svg>`;
}

module.exports = {
  ICON_STROKE_WIDTH,
  normalizeIconMarkup,
  normalizeEmojiMarkup,
  wrapIconSvg,
  wrapEmojiSvg,
};
