#!/usr/bin/env node
// Writes the PWA PNG icons from the same indigo circle + sparkle mark as the
// site favicon. No extra image libraries: PNG bytes are encoded with zlib.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'icons');

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function setPixel(rgba, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const i = (y * size + x) * 4;
  rgba[i] = r;
  rgba[i + 1] = g;
  rgba[i + 2] = b;
  rgba[i + 3] = a;
}

function inSparkle(nx, ny) {
  // Four-point sparkle centered at 0,0 in a -1..1 square.
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const diamond = ax / 0.18 + ay / 0.72;
  const diamond2 = ax / 0.72 + ay / 0.18;
  return diamond <= 1 || diamond2 <= 1;
}

function drawIcon(size, { maskable = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const bg = maskable ? [9, 9, 11, 255] : [0, 0, 0, 0];
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = bg[3];
  }

  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * (maskable ? 0.32 : 0.45);
  const sparkleScale = radius * 0.95;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= radius) {
        setPixel(rgba, size, x, y, 99, 102, 241, 255);
        if (inSparkle(dx / sparkleScale, dy / sparkleScale)) {
          setPixel(rgba, size, x, y, 255, 255, 255, 255);
        }
      } else if (dist <= radius + 1.2) {
        const t = Math.max(0, 1 - (dist - radius) / 1.2);
        const i = (y * size + x) * 4;
        const srcA = Math.round(255 * t);
        if (bg[3] === 0) {
          setPixel(rgba, size, x, y, 99, 102, 241, srcA);
        } else {
          rgba[i] = Math.round(99 * t + bg[0] * (1 - t));
          rgba[i + 1] = Math.round(102 * t + bg[1] * (1 - t));
          rgba[i + 2] = Math.round(241 * t + bg[2] * (1 - t));
          rgba[i + 3] = 255;
        }
      }
    }
  }
  return encodePng(size, size, rgba);
}

function writeIcons() {
  fs.mkdirSync(OUT, { recursive: true });
  const files = [
    ['icon-192.png', 192, {}],
    ['icon-512.png', 512, {}],
    ['icon-512-maskable.png', 512, { maskable: true }],
    ['apple-touch-icon.png', 180, {}],
  ];
  for (const [name, size, opts] of files) {
    fs.writeFileSync(path.join(OUT, name), drawIcon(size, opts));
  }
}

if (require.main === module) writeIcons();

module.exports = { writeIcons, drawIcon, encodePng };
