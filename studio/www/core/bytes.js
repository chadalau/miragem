import { t } from './i18n.js';
// bytes.js - utilitarios puros (sem Node/browser APIs): UTF-8, hex, base64, MD5, CRC32.
// Compartilhado entre Electron, WebView Android e testes Node.

export function utf8Encode(str) {
  if (typeof str !== 'string') str = String(str);
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(++i);
      c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}

export function utf8Decode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: false }).decode(u8);
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  try { return decodeURIComponent(escape(s)); } catch { return s; }
}

export function latin1Decode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) {
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + CH)));
  }
  return s;
}

export function asBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === 'string') return utf8Encode(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new TypeError(t('bytesErrType'));
}

export function concatBytes(parts) {
  let total = 0;
  const list = [];
  for (const p of parts) {
    const b = asBytes(p);
    list.push(b);
    total += b.length;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const b of list) { out.set(b, off); off += b.length; }
  return out;
}

export function bytesEqual(a, b) {
  const x = asBytes(a), y = asBytes(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

export function toHex(bytes, sep = '') {
  const u8 = asBytes(bytes);
  const hex = new Array(u8.length);
  for (let i = 0; i < u8.length; i++) hex[i] = u8[i].toString(16).padStart(2, '0');
  return hex.join(sep);
}

export function fromHex(hex) {
  const clean = String(hex).replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const t = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  t[45] = 62; // '-' url-safe
  t[95] = 63; // '_'
  return t;
})();

export function bytesToBase64(data) {
  const u8 = asBytes(data);
  if (!u8.length) return '';
  const CH = 3 * 0x4000; // multiplo de 3
  const chunks = [];
  for (let start = 0; start < u8.length; start += CH) {
    const end = Math.min(u8.length, start + CH);
    let out = '';
    let i = start;
    for (; i + 2 < end; i += 3) {
      const n = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
    }
    const rem = end - i;
    if (rem === 1) {
      const n = u8[i];
      out += B64[n >> 2] + B64[(n & 3) << 4] + '==';
    } else if (rem === 2) {
      const n = (u8[i] << 8) | u8[i + 1];
      out += B64[n >> 10] + B64[(n >> 4) & 63] + B64[(n & 15) << 2] + '=';
    }
    chunks.push(out);
  }
  return chunks.join('');
}

export function base64ToBytes(b64) {
  if (b64 == null) return new Uint8Array(0);
  if (typeof b64 !== 'string') b64 = String(b64);
  const clean = b64.replace(/[\r\n\s]/g, '');
  let pad = 0;
  if (clean.endsWith('==')) pad = 2;
  else if (clean.endsWith('=')) pad = 1;
  const len = clean.length;
  const outLen = Math.max(0, ((len * 3) >> 2) - pad);
  const out = new Uint8Array(outLen);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = B64_LOOKUP[clean.charCodeAt(i) & 255];
    const c1 = B64_LOOKUP[clean.charCodeAt(i + 1) & 255];
    const c2 = i + 2 < len ? B64_LOOKUP[clean.charCodeAt(i + 2) & 255] : -1;
    const c3 = i + 3 < len ? B64_LOOKUP[clean.charCodeAt(i + 3) & 255] : -1;
    if (c0 < 0 || c1 < 0) throw new Error(t('bytesErrBase64'));
    if (o < outLen) out[o++] = (c0 << 2) | (c1 >> 4);
    if (c2 >= 0 && o < outLen) out[o++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (c3 >= 0 && o < outLen) out[o++] = ((c2 & 3) << 6) | c3;
  }
  return out;
}

export function bytesToDataUrl(data, mime = 'application/octet-stream') {
  return `data:${mime};base64,${bytesToBase64(data)}`;
}

// ---- MD5 (RFC 1321) em JS puro -------------------------------------------
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = (() => {
  const k = new Uint32Array(64);
  for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  return k;
})();

function md5Words(input) {
  const u8 = asBytes(input);
  const origLen = u8.length;
  const bitLen = origLen * 8;
  const withPad = ((origLen + 8) >> 6) + 1;
  const total = withPad * 64;
  const msg = new Uint8Array(total);
  msg.set(u8);
  msg[origLen] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(total - 8, bitLen >>> 0, true);
  dv.setUint32(total - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      const tmp = (F + A + MD5_K[i] + M[g]) >>> 0;
      const rot = (tmp << MD5_S[i]) | (tmp >>> (32 - MD5_S[i]));
      A = D; D = C; C = B;
      B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0, true); odv.setUint32(4, b0, true);
  odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
  return out;
}

export function md5(data) {
  return toHex(md5Words(data));
}

export function md5Bytes(data) {
  return md5Words(data);
}

export function hmacMd5(key, data) {
  let k = asBytes(key);
  if (k.length > 64) k = md5Words(k);
  const ipad = new Uint8Array(64 + asBytes(data).length);
  const opad = new Uint8Array(64 + 16);
  const kpad = new Uint8Array(64);
  kpad.set(k);
  for (let i = 0; i < 64; i++) { ipad[i] = kpad[i] ^ 0x36; opad[i] = kpad[i] ^ 0x5c; }
  ipad.set(asBytes(data), 64);
  const inner = md5Words(ipad);
  opad.set(inner, 64);
  return md5Words(opad);
}

// ---- CRC32 (IEEE 802.3, mesmo usado por mkimage/uImage) -------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data, start = 0, end = undefined) {
  const u8 = asBytes(data);
  if (end === undefined) end = u8.length;
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function readU32BE(b, off) {
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}
export function readU32LE(b, off) {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}
export function readU16LE(b, off) {
  return b[off] | (b[off + 1] << 8);
}
export function readU16BE(b, off) {
  return (b[off] << 8) | b[off + 1];
}
export function readU64LE(b, off) {
  return readU32LE(b, off) + readU32LE(b, off + 4) * 0x100000000;
}
export function hex32(n) {
  return '0x' + ((n >>> 0).toString(16).padStart(8, '0'));
}

export function formatBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(/\.0$/, '') + ' KiB';
  if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + ' MiB';
  return (n / 1073741824).toFixed(2) + ' GiB';
}

export function findBytes(haystack, needle, from = 0, to = undefined) {
  const h = asBytes(haystack), n = asBytes(needle);
  if (!n.length) return -1;
  if (to === undefined || to > h.length) to = h.length;
  const first = n[0];
  const limit = to - n.length;
  for (let i = from; i <= limit; i++) {
    if (h[i] !== first) continue;
    let ok = true;
    for (let j = 1; j < n.length; j++) if (h[i + j] !== n[j]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}
