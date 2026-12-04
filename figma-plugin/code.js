// GetEmojicon Figma plugin: the main thread. The UI (ui.html) sends what to
// insert; this file adds it to the current page at the center of the view.
//   insert-svg   an icon or emoji as SVG text -> figma.createNodeFromSvg
//   insert-text  a Unicode symbol -> a text node (symbols are characters, not SVGs)
const INSERT_SIZE = 48;
const SVG_START = /^\s*<svg[\s>]/i;
// Noto Emoji files start with an XML declaration and sometimes a comment.
const PROLOG = /^\s*(<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*)*/;
const MAX_SVG = 2000000;

figma.showUI(__html__, { width: 380, height: 560, themeColors: true });

function place(node) {
  const center = figma.viewport.center;
  node.x = Math.round(center.x - node.width / 2);
  node.y = Math.round(center.y - node.height / 2);
  figma.currentPage.appendChild(node);
  figma.currentPage.selection = [node];
}

function cleanName(name, fallback) {
  const s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, 120);
  return s || fallback;
}

async function insert(msg) {
  const size = Number(msg.size) > 0 && Number(msg.size) <= 2048 ? Number(msg.size) : INSERT_SIZE;
  if (msg.type === 'insert-svg') {
    const svg = String(msg.svg || '').replace(PROLOG, '');
    if (!SVG_START.test(svg) || svg.length > MAX_SVG) throw new Error('That is not an SVG');
    const node = figma.createNodeFromSvg(svg);
    node.name = cleanName(msg.name, 'Icon');
    const longest = Math.max(node.width, node.height);
    if (longest > 0 && longest !== size) node.rescale(size / longest);
    place(node);
    return node;
  }
  if (msg.type === 'insert-text') {
    const text = String(msg.text || '');
    if (!text || text.length > 16) throw new Error('Nothing to insert');
    const font = { family: 'Inter', style: 'Regular' };
    await figma.loadFontAsync(font);
    const node = figma.createText();
    node.fontName = font;
    node.characters = text;
    node.fontSize = size;
    node.name = cleanName(msg.name, text);
    place(node);
    return node;
  }
  return null;
}

figma.ui.onmessage = async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'close') { figma.closePlugin(); return; }
  try {
    const node = await insert(msg);
    if (node) figma.notify('Inserted ' + node.name);
  } catch (err) {
    figma.notify('Could not insert: ' + (err && err.message ? err.message : err), { error: true });
  }
};
