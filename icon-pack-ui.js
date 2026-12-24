// Browser UI helpers for Pro icon packs. The page supplies gating, auth, and toasts.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.IconPackUi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const STYLES = [
    { id: 'outline', label: 'Outline' },
    { id: 'duotone', label: 'Duotone' },
    { id: 'solid', label: 'Solid' },
    { id: 'hand-drawn', label: 'Hand-drawn' },
    { id: 'pixel', label: 'Pixel' },
    { id: 'match', label: 'Match an icon' },
  ];

  function el(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function styledSvg(svg, options) {
    const opts = options || {};
    const appearance = root.IconAppearance;
    const studio = root.SvgStudio;
    let out = String(svg || '');
    if (studio && opts.color) out = studio.rewritePaint(out, opts.color);
    if (appearance) {
      out = appearance.applyIconAppearance(out, {
        stroke: opts.color || appearance.DEFAULT_STROKE,
        background: opts.background || 'transparent',
      });
    }
    return out;
  }

  function paintStyleChips(active) {
    const row = el('pack-style-chips');
    if (!row) return;
    row.innerHTML = '';
    STYLES.forEach((style) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ai-style-chip' + (style.id === active ? ' active' : '');
      button.dataset.style = style.id;
      button.textContent = style.label;
      button.setAttribute('aria-pressed', style.id === active ? 'true' : 'false');
      button.onclick = () => {
        if (root.IconPackUi && root.IconPackUi.setStyle) root.IconPackUi.setStyle(style.id);
      };
      row.appendChild(button);
    });
  }

  function fillReferenceOptions(items, selected) {
    const select = el('pack-reference');
    if (!select) return;
    const current = selected || select.value;
    select.innerHTML = '';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = 'Choose a generated or saved icon';
    select.appendChild(empty);
    (items || []).forEach((item, index) => {
      if (!item || !item.svg) return;
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = item.name || ('Icon ' + (index + 1));
      select.appendChild(option);
    });
    if (current) select.value = current;
  }

  function dragItem(icon, index) {
    if (!icon || !icon.svg) return null;
    return {
      kind: 'svg',
      id: 'pack-' + String(index == null ? icon.name : index),
      name: icon.name || 'Pack icon',
      svg: icon.svg,
    };
  }

  return {
    STYLES,
    styledSvg,
    paintStyleChips,
    fillReferenceOptions,
    dragItem,
  };
});
