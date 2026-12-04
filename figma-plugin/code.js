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

// Last node this session inserted, and the left/bottom of the row it belongs
// to. The row is what wrapping aligns to; the node's live bounds decide the
// next spot, so a node the user dragged still gets the next insert beside it.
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
  const bounds = figma.viewport && figma.viewport.bounds;
  if (!bounds || typeof bounds.x !== 'number' || !(bounds.width > 0) || !(bounds.height > 0)) return null;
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

function onCurrentPage(node) {
  const page = figma.currentPage;
  if (!page) return true;
  // A stand-in that never records parents is treated as still on the page.
  if (!('parent' in node)) return true;
  let current = node;
  for (let i = 0; i < 64 && current; i++) {
    if (current === page) return true;
    current = current.parent;
  }
  return false;
}

// Page coordinates. absoluteBoundingBox follows frames and rotation; x/y are
// only right for a node that still sits directly on the page. Null means the
// node is hidden or not in the document.
function pageBox(node) {
  try {
    const abs = node.absoluteBoundingBox;
    if (abs && typeof abs.x === 'number' && typeof abs.width === 'number') return abs;
    if (abs === null) return null;
  } catch (err) {
    return null;
  }
  try {
    if (typeof node.x !== 'number' || typeof node.width !== 'number') return null;
    return { x: node.x, y: node.y, width: node.width, height: node.height };
  } catch (err) {
    return null;
  }
}

function lastNode() {
  const ref = lastRef;
  if (!ref) return null;
  // getNodeById returns null once the node is deleted, and it never touches a
  // removed node (reading most properties of one throws).
  if (typeof figma.getNodeById === 'function' && ref.id != null) {
    let node;
    try { node = figma.getNodeById(ref.id); } catch (err) { return null; }
    if (!node || node.removed || !onCurrentPage(node)) return null;
    return node;
  }
  if (ref.removed || ref.parent === null || !onCurrentPage(ref)) return null;
  return ref;
}

function place(node) {
  const at = centerOfView(node);
  const view = viewBounds();
  const prev = lastNode();
  const box = prev && pageBox(prev);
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
