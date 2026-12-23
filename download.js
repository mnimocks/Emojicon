// Download a generated icon or emoji as an SVG or PNG file. Available on the
// free plan. The SVG passed in is the one the user sees, so an icon keeps its
// stroke color and background.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FileDownload = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PNG_SIZE = 512;

  function fileName(name, ext) {
    const slug = String(name || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/g, '');
    return `getemojicon-${slug || 'image'}.${ext}`;
  }

  // Sets the outer width and height so a PNG is drawn at full size instead of
  // the 100px preview size. The viewBox is unchanged.
  function sizedSvg(svg, px) {
    const size = String(Math.max(1, Math.round(Number(px) || PNG_SIZE)));
    return String(svg || '').replace(/<svg\b([^>]*)>/i, (full, attrs) => {
      let next = attrs.replace(/\s(?:width|height)="[^"]*"/g, '');
      if (!/\sxmlns="/.test(next)) next += ' xmlns="http://www.w3.org/2000/svg"';
      return `<svg${next} width="${size}" height="${size}">`;
    });
  }

  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function sanitizedDownloadSvg(svg) {
    const api = typeof SvgSanitize !== 'undefined' ? SvgSanitize : null;
    if (!api || typeof api.sanitizeLibrarySvg !== 'function') {
      throw new Error('The SVG sanitizer failed to load. Refresh and try again.');
    }
    const cleaned = api.sanitizeLibrarySvg(svg);
    if (!cleaned.ok) throw new Error(cleaned.error || 'This SVG cannot be downloaded.');
    return cleaned.svg;
  }

  function downloadSvg(svg, name) {
    saveBlob(new Blob([sanitizedDownloadSvg(svg)], { type: 'image/svg+xml' }), fileName(name, 'svg'));
  }

  function downloadPng(svg, name, px) {
    const size = Math.max(1, Math.round(Number(px) || PNG_SIZE));
    const safe = sanitizedDownloadSvg(svg);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        canvas.getContext('2d').drawImage(img, 0, 0, size, size);
        canvas.toBlob((blob) => {
          if (!blob) { reject(new Error('Could not make the PNG')); return; }
          saveBlob(blob, fileName(name, 'png'));
          resolve();
        }, 'image/png');
      };
      img.onerror = () => reject(new Error('Could not read the SVG'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sizedSvg(safe, size));
    });
  }

  return { PNG_SIZE, fileName, sizedSvg, downloadSvg, downloadPng };
});
