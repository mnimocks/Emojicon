// GetEmojicon Figma plugin: the main thread. The UI (ui.html) sends what to
// insert; this file adds it to the current page.
//   insert-svg   an icon or emoji as SVG text -> figma.createNodeFromSvg
//   insert-text  a Unicode symbol -> a text node (symbols are characters, not SVGs)
// The first insert in a session is centered in the view. Each later one sits
// GAP px to the right of the previous insert. When that spot would leave the
// view, it wraps to the next row. If the previous node was deleted, moved to
// another page, or scrolled/zoomed out of view, the next insert starts at the
// center of the view again.
const INSERT_SIZE = 48;
const GAP = 16;
const SVG_START = /^\s*<svg[\s>]/i;
// Noto Emoji files start with an XML declaration and sometimes a comment.
const PROLOG = /^\s*(<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*)*/;
const MAX_SVG = 2000000;

figma.showUI(__html__, { width: 380, height: 560, themeColors: true });

// The node this session inserted last, and the left/bottom of its row.
// The manifest sets documentAccess to dynamic-page, and in that mode
// figma.getNodeById throws. Keep the node itself: `removed` is safe to read
// after a delete, and x/y/width/height are the page position for a node we
// appended to the current page. absoluteBoundingBox is only an override for
// a node that has since been nested in a frame; a null box is not a miss.
let lastRef = null;
let row = null;

function centerOfView(node) {
  const center = figma.viewport.center;
  return {
    x: Math.round(center.x - node.width / 2),
    y: Math.round(center.y - node.height / 2),
  };
}

function viewBounds() {
  const viewport = figma.viewport;
  if (!viewport) return null;
  const bounds = viewport.bounds;
  if (!bounds || typeof bounds.x !== 'number' || typeof bounds.y !== 'number' ||
      !(bounds.width > 0) || !(bounds.height > 0)) return null;
  // Bounds that do not contain the reported center are not usable. Ignoring
  // them means the next insert still steps aside instead of stacking.
  const center = viewport.center;
  if (center && typeof center.x === 'number' && typeof center.y === 'number') {
    const holdsCenter = center.x >= bounds.x && center.x <= bounds.x + bounds.width &&
      center.y >= bounds.y && center.y <= bounds.y + bounds.height;
    if (!holdsCenter) return null;
  }
  return bounds;
}

function rectsMeet(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

function rectContains(outer, x, y, w, h) {
  return x >= outer.x && y >= outer.y &&
    x + w <= outer.x + outer.width && y + h <= outer.y + outer.height;
}

function samePage(node) {
  const page = figma.currentPage;
  if (!page) return true;
  try {
    let current = node;
    for (let i = 0; i < 64 && current; i++) {
      if (current === page) return true;
      if (page.id != null && current.id != null && current.id === page.id) return true;
      current = current.parent;
    }
  } catch (err) {
    // Parent isn't readable. The node is still the one we inserted, so keep it
    // rather than stacking the next insert on the center.
    return true;
  }
  return false;
}

// Page position of a node we still hold. A null absoluteBoundingBox just means
// "use x/y"; those are numbers for every scene node that has not been removed.
function geometry(node) {
  try {
    const abs = node.absoluteBoundingBox;
    if (abs && typeof abs.x === 'number' && typeof abs.y === 'number' &&
        typeof abs.width === 'number' && typeof abs.height === 'number') {
      return { x: abs.x, y: abs.y, width: abs.width, height: abs.height };
    }
  } catch (err) {}
  try {
    if (typeof node.x !== 'number' || typeof node.y !== 'number' ||
        typeof node.width !== 'number' || typeof node.height !== 'number') return null;
    return { x: node.x, y: node.y, width: node.width, height: node.height };
  } catch (err) {
    return null;
  }
}

function previousBox() {
  const node = lastRef;
  if (!node) return null;
  try {
    if (node.removed) return null;
  } catch (err) {
    return null;
  }
  if (!samePage(node)) return null;
  return geometry(node);
}

function place(node) {
  const at = centerOfView(node);
  const view = viewBounds();
  const box = previousBox();
  const inView = !!(box && (!view || rectsMeet(box, view)));

  if (inView) {
    const x = Math.round(box.x + box.width + GAP);
    const y = Math.round(box.y + (box.height - node.height) / 2);
    const floor = Math.max(row ? row.bottom : box.y + box.height, box.y + box.height);
    const fitsBeside = !view || rectContains(view, x, y, node.width, node.height);
    if (fitsBeside) {
      at.x = x;
      at.y = y;
      row = { x: row ? row.x : box.x, bottom: Math.max(floor, at.y + node.height) };
    } else {
      const wx = Math.round(row ? row.x : box.x);
      const wy = Math.round(floor + GAP);
      const fitsBelow = !view || rectContains(view, wx, wy, node.width, node.height);
      if (fitsBelow) {
        at.x = wx;
        at.y = wy;
        row = { x: at.x, bottom: at.y + node.height };
      } else {
        row = null;
      }
    }
  } else {
    row = null;
  }

  if (!row) row = { x: at.x, bottom: at.y + node.height };
  node.x = at.x;
  node.y = at.y;
  figma.currentPage.appendChild(node);
  figma.currentPage.selection = [node];
  lastRef = node;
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
