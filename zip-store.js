// Uncompressed ZIP (store method). Used by Pro pack downloads. CRC-32 and the
// local / central / end-of-central-directory records follow PKZIP APPNOTE.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ZipStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CRC_TABLE = (function () {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    const data = asBytes(bytes);
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function asBytes(value) {
    if (value == null) return new Uint8Array(0);
    if (value instanceof Uint8Array) return value;
    if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Uint8Array(value);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer && Buffer.isBuffer(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (Array.isArray(value)) return Uint8Array.from(value);
    const text = String(value);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
    return Uint8Array.from(Buffer.from(text, 'utf8'));
  }

  function encodeName(name) {
    const cleaned = String(name || 'file')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\.\.\//g, '');
    return asBytes(cleaned || 'file');
  }

  function dosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0xf) << 5) | (d.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  function u16(view, offset, value) { view.setUint16(offset, value, true); }
  function u32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

  function zipStore(files, options) {
    const list = Array.isArray(files) ? files : [];
    const stamp = dosDateTime(options && options.date);
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const file of list) {
      if (!file || file.name == null) continue;
      const nameBytes = encodeName(file.name);
      const data = asBytes(file.data);
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length + data.length);
      const lv = new DataView(local.buffer);
      u32(lv, 0, 0x04034b50);
      u16(lv, 4, 20);
      u16(lv, 6, 0x0800); // UTF-8 names
      u16(lv, 8, 0); // store
      u16(lv, 10, stamp.dosTime);
      u16(lv, 12, stamp.dosDate);
      u32(lv, 14, crc);
      u32(lv, 18, data.length);
      u32(lv, 22, data.length);
      u16(lv, 26, nameBytes.length);
      u16(lv, 28, 0);
      local.set(nameBytes, 30);
      local.set(data, 30 + nameBytes.length);
      locals.push(local);

      const central = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(central.buffer);
      u32(cv, 0, 0x02014b50);
      u16(cv, 4, 20);
      u16(cv, 6, 20);
      u16(cv, 8, 0x0800);
      u16(cv, 10, 0);
      u16(cv, 12, stamp.dosTime);
      u16(cv, 14, stamp.dosDate);
      u32(cv, 16, crc);
      u32(cv, 20, data.length);
      u32(cv, 24, data.length);
      u16(cv, 28, nameBytes.length);
      u16(cv, 30, 0);
      u16(cv, 32, 0);
      u16(cv, 34, 0);
      u16(cv, 36, 0);
      u32(cv, 38, 0);
      u32(cv, 42, offset);
      central.set(nameBytes, 46);
      centrals.push(central);
      offset += local.length;
    }

    const cdSize = centrals.reduce((n, c) => n + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    u32(ev, 0, 0x06054b50);
    u16(ev, 4, 0);
    u16(ev, 6, 0);
    u16(ev, 8, locals.length);
    u16(ev, 10, locals.length);
    u32(ev, 12, cdSize);
    u32(ev, 16, offset);
    u16(ev, 20, 0);

    const total = offset + cdSize + eocd.length;
    const out = new Uint8Array(total);
    let p = 0;
    for (const chunk of locals) { out.set(chunk, p); p += chunk.length; }
    for (const chunk of centrals) { out.set(chunk, p); p += chunk.length; }
    out.set(eocd, p);
    return out;
  }

  function readU16(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }
  function readU32(bytes, offset) {
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  }

  // Minimal reader used by tests: lists stored entries from a ZIP produced here.
  function listEntries(zipBytes) {
    const bytes = asBytes(zipBytes);
    const entries = [];
    let i = 0;
    while (i + 4 <= bytes.length) {
      const sig = readU32(bytes, i);
      if (sig === 0x02014b50 || sig === 0x06054b50) break;
      if (sig !== 0x04034b50) break;
      const method = readU16(bytes, i + 8);
      const crc = readU32(bytes, i + 14);
      const size = readU32(bytes, i + 18);
      const nameLen = readU16(bytes, i + 26);
      const extraLen = readU16(bytes, i + 28);
      const nameStart = i + 30;
      const dataStart = nameStart + nameLen + extraLen;
      const name = typeof TextDecoder !== 'undefined'
        ? new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen))
        : Buffer.from(bytes.subarray(nameStart, nameStart + nameLen)).toString('utf8');
      const data = bytes.subarray(dataStart, dataStart + size);
      entries.push({ name, method, crc, size, data, localOffset: i });
      i = dataStart + size;
    }
    return entries;
  }

  return { crc32, zipStore, listEntries, asBytes };
});
