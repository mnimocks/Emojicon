# GetEmojicon Figma plugin

A development plugin that runs inside Figma. It lists the GetEmojicon built-in
icons (Font Awesome Free 6.5.1, the same 1,407 as the site), the emojis (the
same list the site loads, with the same pictures), and the 47 symbols. Click
an item to add it to the current page. The first insert in a session is placed
at the center of the view. Each later insert sits 16 px to the right of the
previous one, and wraps onto the next row when that spot would fall outside
the view. If the previous node was deleted, or scrolling or zooming has moved
it out of view, the next insert starts at the center of the view again.

- Icons and emojis are added as vectors with `figma.createNodeFromSvg`, scaled
  so the longest side is 48 px. Icons use the color picked in the plugin.
- Symbols are Unicode characters, not pictures, so they are added as a text
  layer (Inter Regular, 48 px).
- Emojis need the network: the list comes from unpkg.com, the pictures from
  fonts.gstatic.com (Noto Emoji) and cdnjs.cloudflare.com (Twemoji, flags).
  Icons and symbols are bundled and work offline.
- Pro users can save a Pro API key in the plugin, sync saved icons, packs, and
  team icons from `https://www.getemojicon.com/api/library`, insert a named
  Component, and swap the current selection in place. Disconnect clears the key.
  Cloud SVG is sanitized before it is drawn. Free users keep the built-in
  insert workflow.

## Load it in Figma

It is not published to the Figma Community.

1. Use the Figma desktop app (development plugins cannot be imported in the browser).
2. Menu > Plugins > Development > Import plugin from manifest…
3. Pick `figma-plugin/manifest.json` from this repository.
4. Run it from Plugins > Development > GetEmojicon.

## Files

- `manifest.json`: plugin settings and the domains it may fetch from.
- `code.js`: runs in Figma and adds the nodes.
- `ui.src.html`: the plugin window. Edit this one.
- `ui.html`: built from `ui.src.html` by `scripts/build-icons.js` with the icon
  SVGs, the symbols, and the shared SVG sanitizer filled in (a plugin window is
  a single file). Do not edit it by hand.
- `FONT-AWESOME-LICENSE.txt`: the Font Awesome Free license. The icons are
  CC BY 4.0; the plugin window credits Font Awesome by Fonticons, Inc.
