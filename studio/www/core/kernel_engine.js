// kernel_engine.js - porte JS compartilhado (Electron/Android WebView/Node) de tools/fallback_kernel.py.
// Analise estatica read-only: kallsyms embutido, ELF32, uImage (CRC32), AImage, TAR/update.roku
// (AES-128-CBC IV zero + PKCS7), kallsyms/ELF + Capstone Thumb-2 (WASM) + ctl_table -> offsets e superroot.
// NUNCA escreve/flasha na TV; nao executa GhostLock nem gera payload compilado.
import { gunzipSync } from 'fflate';
import { asBytes, concatBytes, crc32, md5, sha256, readU32BE, readU32LE, readU16LE, latin1Decode, utf8Decode, utf8Encode, findBytes, toHex } from './bytes.js';
import MCapstone from '../vendor/capstone.js';
import LZMA from '../vendor/lzma.js';

export const DEFAULT_PORT = 2223;
export const ROKU_UPDATE_AES_KEY = Uint8Array.from([0x2a,0x54,0xa5,0x30,0xe0,0x09,0xa3,0xdc,0x03,0xfb,0xc3,0x5e,0x23,0xa2,0xc1,0x0d]);
export const UIMAGE_MAGIC = Uint8Array.from([0x27,0x05,0x19,0x56]);
export const AIMAGE_TYPES = {
  2: 'bloader', 3: 'slaveloader', 6: 'bootdata', 10: 'initfs_cramfs',
  13: 'appfs_cramfs', 14: 'firmware_blob', 24: 'uimage',
  27: 'initfs_squashfs', 0x101: 'cramfs_auth',
};
export const APPLY_FLAGS = [
  'chroot_caps', 'chroot_deny_mount', 'chroot_deny_sysctl',
  'chroot_deny_chmod', 'chroot_deny_chroot', 'chroot_deny_mknod',
  'chroot_deny_unix', 'chroot_deny_shmat', 'chroot_enforce_chdir',
  'chroot_restrict_nice', 'chroot_deny_bad_rename', 'chroot_findtask',
];
export const LEFT_ENABLED = ['chroot_deny_fchdir', 'chroot_deny_pivot', 'tpe', 'tpe_restrict_all', 'grsec_lock'];
export const SYMBOL_MAP = {
  _stext: ['_stext'], init_cred: ['init_cred'], tcp_wmem_data: ['tcp_wmem', 'tcp_wmem_data'],
  __per_cpu_offset: ['__per_cpu_offset'], runqueues: ['runqueues'], rb_erase: ['rb_erase'],
  current_chrooted: ['current_chrooted'],
};

const OFFSET_FIELDS_V1 = [
  '_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues',
  'rq_curr', 'rq_idle', 'task_fs', 'task_nsproxy', 'task_real_cred', 'task_cred', 'fs_root',
  'mnt_namespace_root', 'rb_erase', 'current_chrooted', 'page_offset', 'task_size', 'thread_size',
];
const OFFSET_FIELDS_V2 = ['ghost_buf', 'init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops'];
const OFFSET_FIELDS = [...OFFSET_FIELDS_V1, ...OFFSET_FIELDS_V2];

const _analysisCache = {};
let _capstoneMod = null;
let _capstonePromise = null;

const hex0 = (n) => '0x' + (Number(n) >>> 0).toString(16);
const hex8 = (n) => '0x' + (Number(n) >>> 0).toString(16).padStart(8, '0');
const oct = (n) => '0o' + Number(n).toString(8);

export function utcFromTs(ts) {
  try {
    const n = Number(ts);
    if (!Number.isFinite(n)) return null;
    const d = new Date(n * 1000);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().replace(/\.\d{3}Z$/, '+00:00');
  } catch { return null; }
}

function be32(b, o) { return (((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0); }
function be16(b, o) { return ((b[o] << 8) | b[o + 1]) & 0xffff; }
function u32le(b, o) { return ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0); }
function u16le(b, o) { return (b[o] | (b[o + 1] << 8)) & 0xffff; }
function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
function mlength(o) { return o && typeof o === 'object' ? Object.keys(o).length : 0; }
function truthyDict(o) { return !!o && mlength(o) > 0; }
function eqAddr(a, b) { return typeof a === 'number' && typeof b === 'number' && (a >>> 0) === (b >>> 0); }

// ---------------- Capstone WASM (ARM Thumb-2 com detail) ----------------
export async function initKernelEngine({ wasmBinary = null, wasmUrl = null, fetchImpl = null } = {}) {
  if (_capstoneMod) return _capstoneMod;
  if (!_capstonePromise) {
    _capstonePromise = (async () => {
      let binary = wasmBinary;
      if (!binary) {
        try {
          if (typeof process !== 'undefined' && process.versions && process.versions.node) {
            const fs = await import('node:fs');
            binary = fs.readFileSync(new URL('../resources/capstone.wasm', import.meta.url));
          }
        } catch { /* tenta fetch */ }
      }
      if (!binary && typeof fetch === 'function') {
        const f = fetchImpl || fetch;
        const url = wasmUrl || new URL('../resources/capstone.wasm', import.meta.url).toString();
        const r = await f(url);
        if (r && r.ok !== false) binary = new Uint8Array(await r.arrayBuffer());
      }
      if (!binary) throw new Error('capstone.wasm ausente (use initKernelEngine({wasmBinary}))');
      const mod = await MCapstone({ wasmBinary: binary });
      if (!mod || !mod.Capstone) throw new Error('falha ao inicializar Capstone WASM');
      _capstoneMod = mod;
      return mod;
    })();
  }
  try { return await _capstonePromise; }
  catch (e) { _capstonePromise = null; throw e; }
}

// ---------------- kallsyms embutido (Linux 4.9 ARM, base-relative) ----------------
export function extractKallsyms(rawInput, log = () => {}) {
  const raw = asBytes(rawInput);
  const N = raw.length;
  const u32 = (off) => u32le(raw, off);
  const tokIsPrint = (c) => c >= 32 && c < 127;
  let tt = null, ti = null, tokens = null;
  outerTok:
  for (let off = 0; off < Math.max(0, N - 512); off += 2) {
    if (raw[off] !== 0 || raw[off + 1] !== 0) continue;
    if (off + 512 > N) break;
    const vals = new Array(256);
    for (let i = 0; i < 256; i++) vals[i] = u16le(raw, off + i * 2);
    if (vals[0] !== 0) continue;
    let prev = 0, ok = true;
    for (let i = 1; i < 256; i++) {
      const v = vals[i];
      if (!(prev < v && v <= prev + 64 && v < 5000)) { ok = false; break; }
      prev = v;
    }
    if (!ok) continue;
    const stop = Math.max(off - 16, -1);
    for (let candEnd = off; candEnd > stop; candEnd--) {
      if (candEnd <= 0 || raw[candEnd - 1] !== 0) continue;
      const j = candEnd - 1;
      let k = j - 1;
      while (k >= 0 && tokIsPrint(raw[k])) k--;
      if (k >= 0 && raw[k] !== 0) continue;
      const tokstart = k + 1;
      const start = tokstart - vals[255];
      if (start < 0 || start > off) continue;
      let valid = true;
      for (let i = 0; i < 256; i++) {
        const p = start + vals[i];
        if (!(p >= 0 && p < off && raw[p] >= 32 && raw[p] < 127)) { valid = false; break; }
      }
      if (!valid) continue;
      let end = start + vals[255];
      while (end < raw.length && raw[end] !== 0) end++;
      if (end + 1 === candEnd) {
        tt = start; ti = off;
        tokens = vals.map((v) => {
          const s = start + v;
          let e = raw.indexOf(0, s);
          if (e < 0) e = raw.length;
          return latin1Decode(raw.subarray(s, e));
        });
        break outerTok;
      }
    }
  }
  if (tt === null) throw new Error('kallsyms_token_table/index nao encontrado');

  let markers = null, mstart = null;
  for (let pad = 0; pad < 16; pad += 4) {
    const end = tt - pad;
    if (end < 4 || (end % 4) !== 0) continue;
    const idx = end - 4;
    if (u32(idx) === 0) continue;
    let cur = idx;
    const vals = [u32(cur)];
    while (cur - 4 >= 0 && u32(cur - 4) < u32(cur)) { cur -= 4; vals.push(u32(cur)); }
    vals.reverse();
    let ok = vals.length >= 2 && vals[0] === 0;
    for (let i = 0; ok && i < vals.length - 1; i++) if (!(vals[i] < vals[i + 1])) ok = false;
    if (ok) { mstart = cur; markers = vals; break; }
  }
  if (markers === null) throw new Error('kallsyms_markers nao encontrado');
  const M = markers.length;
  const lo = (M - 1) * 256 + 1;
  const hi = M * 256;
  let found = null;
  const startScan = Math.floor((mstart - 4) / 16) * 16;
  const minScan = Math.max(-1, mstart - 8 * 1024 * 1024);
  for (let nsOff = startScan; nsOff > minScan; nsOff -= 16) {
    if (nsOff < 0 || nsOff + 4 > N) continue;
    const num = u32(nsOff);
    if (!(lo <= num && num <= hi)) continue;
    const namesStart = Math.floor((nsOff + 4 + 15) / 16) * 16;
    let ok = true, off = 0;
    for (let i = 0; i < num; i++) {
      if (namesStart + off >= mstart || (((i & 0xff) === 0) && markers[i >> 8] !== off)) { ok = false; break; }
      const ln = raw[namesStart + off];
      off++;
      if (ln === 0 || ln > 127 || namesStart + off + ln > mstart) { ok = false; break; }
      if (i < 8 || i === num - 1) {
        try {
          let s = '';
          for (let q = 0; q < ln; q++) s += tokens[raw[namesStart + off + q]];
          if (s.length < 2 || !(isAlnumLatin1(s[0]) || s[0] === '?')) { ok = false; break; }
        } catch { ok = false; break; }
      }
      off += ln;
    }
    if (!ok) continue;
    const names = [];
    off = 0; ok = true;
    for (let i = 0; i < num; i++) {
      if (((i & 0xff) === 0) && markers[i >> 8] !== off) { ok = false; break; }
      if (namesStart + off >= raw.length) { ok = false; break; }
      const ln = raw[namesStart + off];
      off++;
      if (namesStart + off + ln > raw.length) { ok = false; break; }
      let s = '';
      for (let q = 0; q < ln; q++) s += tokens[raw[namesStart + off + q]];
      off += ln;
      if (!s || !(isAlnumLatin1(s[0]) || s[0] === '?')) { ok = false; break; }
      names.push(s);
    }
    if (!ok) continue;
    if (!(mstart - (namesStart + off) >= 0 && mstart - (namesStart + off) <= 15)) continue;
    found = { nsOff, namesStart, num, names, namesLen: off };
    break;
  }
  if (!found) throw new Error('kallsyms_num_syms/kallsyms_names nao encontrado');
  const { nsOff, namesStart, num, names } = found;
  let rb = null, rbOff = null;
  for (let cand = nsOff - 16; cand < nsOff; cand += 4) {
    if (cand < 0) continue;
    const v = u32(cand);
    if (v >= 0x80000000 && v < 0x90000000) { rb = v; rbOff = cand; break; }
  }
  if (rb === null) throw new Error('kallsyms_relative_base nao encontrado');
  const arrAlign = Math.ceil((num * 4) / 16) * 16;
  const arrOff = rbOff - arrAlign;
  if (arrOff < 0) throw new Error('kallsyms_offsets fora da imagem');
  const addrs = new Array(num);
  for (let i = 0; i < num; i++) {
    const o = u32(arrOff + 4 * i);
    if (o & 0x80000000) addrs[i] = ((rb - 1 - o) >>> 0);
    else addrs[i] = ((rb + o) >>> 0);
  }
  for (let i = 0; i < addrs.length - 1; i++) if (!(addrs[i] <= addrs[i + 1])) throw new Error('kallsyms_offsets nao ordenados');
  const syms = {}, types = {};
  for (let i = 0; i < num; i++) {
    const nm = names[i], addr = addrs[i];
    const name = nm.slice(1), typ = nm[0];
    if (!hasOwn(syms, name)) { syms[name] = addr; types[name] = typ; }
  }
  const meta = {
    token_table_off: hex0(tt), token_index_off: hex0(ti), markers_off: hex0(mstart), markers_count: M,
    num_syms_off: hex0(nsOff), num_syms: num, names_off: hex0(namesStart), relative_base_off: hex0(rbOff),
    relative_base: hex0(rb), offsets_off: hex0(arrOff),
  };
  void log;
  return { symbols: syms, types, meta, relative_base: rb };
}

function isAlnumLatin1(ch) {
  const c = ch.charCodeAt(0);
  if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return true;
  return false;
}

// ---------------- ELF32 little-endian ARM minimo ----------------
export function loadElf32(dataInput) {
  const data = asBytes(dataInput);
  if (data.length < 52 || data[0] !== 0x7f || data[1] !== 0x45 || data[2] !== 0x4c || data[3] !== 0x46 || data[4] !== 1 || data[5] !== 1) {
    throw new Error('ELF nao e 32-bit little-endian');
  }
  const ePhoff = u32le(data, 28), eShoff = u32le(data, 32);
  const eEhsize = u16le(data, 40), ePhentsize = u16le(data, 42), ePhnum = u16le(data, 44);
  const eShentsize = u16le(data, 46), eShnum = u16le(data, 48), eShstrndx = u16le(data, 50);
  void eEhsize; void eShstrndx;
  const segs = [];
  for (let i = 0; i < ePhnum; i++) {
    const o = ePhoff + i * ePhentsize;
    if (o + 32 > data.length) break;
    const pType = u32le(data, o), pOffset = u32le(data, o + 4), pVaddr = u32le(data, o + 8);
    const pFilesz = u32le(data, o + 16); // p_paddr o+12, p_memsz o+20, flags o+24, align o+28
    if (pType === 1 && pFilesz > 0) segs.push([pVaddr, pOffset, pFilesz]);
  }
  const shdrs = [];
  for (let i = 0; i < eShnum; i++) {
    const o = eShoff + i * eShentsize;
    if (o + 40 > data.length) break;
    shdrs.push({
      name: u32le(data, o), type: u32le(data, o + 4), flags: u32le(data, o + 8), addr: u32le(data, o + 12),
      offset: u32le(data, o + 16), size: u32le(data, o + 20), link: u32le(data, o + 24),
      info: u32le(data, o + 28), align: u32le(data, o + 32), entsize: u32le(data, o + 36),
    });
  }
  if (!segs.length) {
    for (const sh of shdrs) if ((sh.flags & 2) && sh.type === 1 && sh.size > 0 && sh.addr) segs.push([sh.addr, sh.offset, sh.size]);
  }
  if (!segs.length) throw new Error('ELF sem segmentos carregaveis');
  const base = Math.min(...segs.map((s) => s[0]));
  const end = Math.max(...segs.map((s) => s[0] + s[2]));
  const image = new Uint8Array(end - base);
  for (const [v, off, sz] of segs) {
    const chunk = data.subarray(off, Math.min(data.length, off + sz));
    image.set(chunk.subarray(0, Math.min(chunk.length, image.length - (v - base))), v - base);
  }
  const syms = {}, symTypes = {}, funcs = [];
  for (const sh of shdrs) {
    if (sh.type !== 2) continue;
    const strtab = sh.link < shdrs.length ? shdrs[sh.link] : null;
    if (!strtab) continue;
    const st = data.subarray(strtab.offset, Math.min(data.length, strtab.offset + strtab.size));
    const n = Math.floor(sh.size / 16);
    for (let i = 0; i < n; i++) {
      const o = sh.offset + i * 16;
      if (o + 16 > data.length) break;
      const stName = u32le(data, o), stValue = u32le(data, o + 4);
      const stInfo = data[o + 12];
      if (stName === 0 || stName >= st.length) continue;
      let e = st.indexOf(0, stName);
      if (e < 0) continue;
      const name = latin1Decode(st.subarray(stName, e));
      const typ = stInfo & 0xf;
      if (stValue) {
        syms[name] = stValue; symTypes[name] = typ;
        if (typ === 2 || typ === 10) funcs.push([stValue, name]);
      }
    }
  }
  if (!funcs.length) {
    for (const [k, v] of Object.entries(syms)) if (v >= base && v < end) funcs.push([v, k]);
  }
  funcs.sort((a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return { image, base, syms, symTypes, funcs };
}

// ---------------- AES-128-CBC (IV zero, PKCS7) e SHA/aux para update.roku ----------------
const AES_SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
]);
const AES_INV_SBOX = (() => { const t = new Uint8Array(256); for (let i = 0; i < 256; i++) t[AES_SBOX[i]] = i; return t; })();
const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
function aesXtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
function aesMul(a, b) { let r = 0; while (b) { if (b & 1) r ^= a; a = aesXtime(a); b >>= 1; } return r; }
const AES_TD0 = new Uint32Array(256), AES_TD1 = new Uint32Array(256), AES_TD2 = new Uint32Array(256), AES_TD3 = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  const s = AES_INV_SBOX[i];
  const w = ((aesMul(s, 0x0e) << 24) | (aesMul(s, 0x09) << 16) | (aesMul(s, 0x0d) << 8) | aesMul(s, 0x0b)) >>> 0;
  AES_TD0[i] = w;
  AES_TD1[i] = ((w >>> 8) | (w << 24)) >>> 0;
  AES_TD2[i] = ((w >>> 16) | (w << 16)) >>> 0;
  AES_TD3[i] = ((w >>> 24) | (w << 8)) >>> 0;
}
function aesInvMixWord(w) {
  const b0 = (w >>> 24) & 255, b1 = (w >>> 16) & 255, b2 = (w >>> 8) & 255, b3 = w & 255;
  const r0 = (aesMul(b0, 0x0e) ^ aesMul(b1, 0x0b) ^ aesMul(b2, 0x0d) ^ aesMul(b3, 0x09)) & 255;
  const r1 = (aesMul(b0, 0x09) ^ aesMul(b1, 0x0e) ^ aesMul(b2, 0x0b) ^ aesMul(b3, 0x0d)) & 255;
  const r2 = (aesMul(b0, 0x0d) ^ aesMul(b1, 0x09) ^ aesMul(b2, 0x0e) ^ aesMul(b3, 0x0b)) & 255;
  const r3 = (aesMul(b0, 0x0b) ^ aesMul(b1, 0x0d) ^ aesMul(b2, 0x09) ^ aesMul(b3, 0x0e)) & 255;
  return ((r0 << 24) | (r1 << 16) | (r2 << 8) | r3) >>> 0;
}
function aesExpandKey(key) {
  const rk = new Uint32Array(44);
  for (let i = 0; i < 4; i++) rk[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
  for (let i = 4; i < 44; i++) {
    let t = rk[i - 1];
    if (i % 4 === 0) {
      t = ((t << 8) | (t >>> 24)) >>> 0;
      t = ((AES_SBOX[(t >>> 24) & 255] << 24) | (AES_SBOX[(t >>> 16) & 255] << 16) | (AES_SBOX[(t >>> 8) & 255] << 8) | AES_SBOX[t & 255]) >>> 0;
      t = (t ^ ((AES_RCON[(i / 4) - 1] || 0) << 24)) >>> 0;
    }
    rk[i] = (rk[i - 4] ^ t) >>> 0;
  }
  return rk;
}
function aesMakeDecKeys(rk) {
  const dk = new Uint32Array(44);
  for (let i = 0; i < 4; i++) dk[i] = rk[40 + i];
  for (let r = 1; r <= 9; r++) {
    const src = (10 - r) * 4;
    for (let c = 0; c < 4; c++) dk[r * 4 + c] = aesInvMixWord(rk[src + c]);
  }
  for (let i = 0; i < 4; i++) dk[40 + i] = rk[i];
  return dk;
}

/** AES-128-CBC decrypt (IV zero) em JS puro; inPlace=true reutiliza o buffer de entrada. */
export function aes128CbcDecryptRaw(dataInput, keyInput = ROKU_UPDATE_AES_KEY, { inPlace = false } = {}) {
  const data = asBytes(dataInput);
  const key = asBytes(keyInput);
  if (data.length % 16 !== 0) throw new Error('AES-CBC requer tamanho multiplo de 16');
  if (key.length !== 16) throw new Error('AES-128 requer chave de 16 bytes');
  const out = inPlace ? data : new Uint8Array(data);
  const rk = aesExpandKey(key), dk = aesMakeDecKeys(rk);
  let p0 = 0, p1 = 0, p2 = 0, p3 = 0;
  const len = out.length;
  for (let off = 0; off < len; off += 16) {
    const c0 = ((out[off] << 24) | (out[off + 1] << 16) | (out[off + 2] << 8) | out[off + 3]) >>> 0;
    const c1 = ((out[off + 4] << 24) | (out[off + 5] << 16) | (out[off + 6] << 8) | out[off + 7]) >>> 0;
    const c2 = ((out[off + 8] << 24) | (out[off + 9] << 16) | (out[off + 10] << 8) | out[off + 11]) >>> 0;
    const c3 = ((out[off + 12] << 24) | (out[off + 13] << 16) | (out[off + 14] << 8) | out[off + 15]) >>> 0;
    let s0 = (c0 ^ dk[0]) >>> 0, s1 = (c1 ^ dk[1]) >>> 0, s2 = (c2 ^ dk[2]) >>> 0, s3 = (c3 ^ dk[3]) >>> 0;
    for (let r = 1; r <= 9; r++) {
      const k = r * 4;
      const t0 = (AES_TD0[s0 >>> 24] ^ AES_TD1[(s3 >>> 16) & 255] ^ AES_TD2[(s2 >>> 8) & 255] ^ AES_TD3[s1 & 255] ^ dk[k]) >>> 0;
      const t1 = (AES_TD0[s1 >>> 24] ^ AES_TD1[(s0 >>> 16) & 255] ^ AES_TD2[(s3 >>> 8) & 255] ^ AES_TD3[s2 & 255] ^ dk[k + 1]) >>> 0;
      const t2 = (AES_TD0[s2 >>> 24] ^ AES_TD1[(s1 >>> 16) & 255] ^ AES_TD2[(s0 >>> 8) & 255] ^ AES_TD3[s3 & 255] ^ dk[k + 2]) >>> 0;
      const t3 = (AES_TD0[s3 >>> 24] ^ AES_TD1[(s2 >>> 16) & 255] ^ AES_TD2[(s1 >>> 8) & 255] ^ AES_TD3[s0 & 255] ^ dk[k + 3]) >>> 0;
      s0 = t0; s1 = t1; s2 = t2; s3 = t3;
    }
    const f0 = ((((AES_INV_SBOX[s0 >>> 24] << 24) | (AES_INV_SBOX[(s3 >>> 16) & 255] << 16) | (AES_INV_SBOX[(s2 >>> 8) & 255] << 8) | AES_INV_SBOX[s1 & 255]) ^ dk[40]) ^ p0) >>> 0;
    const f1 = ((((AES_INV_SBOX[s1 >>> 24] << 24) | (AES_INV_SBOX[(s0 >>> 16) & 255] << 16) | (AES_INV_SBOX[(s3 >>> 8) & 255] << 8) | AES_INV_SBOX[s2 & 255]) ^ dk[41]) ^ p1) >>> 0;
    const f2 = ((((AES_INV_SBOX[s2 >>> 24] << 24) | (AES_INV_SBOX[(s1 >>> 16) & 255] << 16) | (AES_INV_SBOX[(s0 >>> 8) & 255] << 8) | AES_INV_SBOX[s3 & 255]) ^ dk[42]) ^ p2) >>> 0;
    const f3 = ((((AES_INV_SBOX[s3 >>> 24] << 24) | (AES_INV_SBOX[(s2 >>> 16) & 255] << 16) | (AES_INV_SBOX[(s1 >>> 8) & 255] << 8) | AES_INV_SBOX[s0 & 255]) ^ dk[43]) ^ p3) >>> 0;
    p0 = c0; p1 = c1; p2 = c2; p3 = c3;
    out[off] = (f0 >>> 24) & 255; out[off + 1] = (f0 >>> 16) & 255; out[off + 2] = (f0 >>> 8) & 255; out[off + 3] = f0 & 255;
    out[off + 4] = (f1 >>> 24) & 255; out[off + 5] = (f1 >>> 16) & 255; out[off + 6] = (f1 >>> 8) & 255; out[off + 7] = f1 & 255;
    out[off + 8] = (f2 >>> 24) & 255; out[off + 9] = (f2 >>> 16) & 255; out[off + 10] = (f2 >>> 8) & 255; out[off + 11] = f2 & 255;
    out[off + 12] = (f3 >>> 24) & 255; out[off + 13] = (f3 >>> 16) & 255; out[off + 14] = (f3 >>> 8) & 255; out[off + 15] = f3 & 255;
  }
  return out;
}

export function decryptUpdateRoku(dataInput, key = ROKU_UPDATE_AES_KEY, { inPlace = false } = {}) {
  const data = asBytes(dataInput);
  if (data.length < 32 || data.length % 16 !== 0) {
    throw new Error(`update.roku criptografado deve ter tamanho multiplo de 16 (got ${data.length})`);
  }
  const plain = aes128CbcDecryptRaw(data, key, { inPlace });
  const pad = plain[plain.length - 1];
  if (!(pad >= 1 && pad <= 16)) throw new Error('padding PKCS7 invalido apos decriptar (chave errada?)');
  for (let i = plain.length - pad; i < plain.length; i++) {
    if (plain[i] !== pad) throw new Error('padding PKCS7 invalido apos decriptar (chave errada?)');
  }
  return plain.subarray(0, plain.length - pad);
}

export function looksLikeTarBytes(dataInput) {
  const data = asBytes(dataInput);
  if (data.length < 512) return false;
  if (latin1Decode(data.subarray(257, 262)) === 'ustar') return true;
  return latin1Decode(data.subarray(0, 8)) === 'manifest';
}

// ---------------- descompressao gzip/lzma/xz ----------------
function toUint8Result(out) {
  if (out instanceof Uint8Array) return out;
  if (typeof out === 'string') return utf8Encode(out);
  if (Array.isArray(out)) return Uint8Array.from(out, (v) => Number(v) & 255);
  if (out && out.buffer instanceof ArrayBuffer) return new Uint8Array(out.buffer, out.byteOffset || 0, out.byteLength ?? out.length);
  throw new Error('resultado de descompressao invalido');
}
function lzmaDecompressSync(payload) {
  const out = LZMA.decompress(payload);
  if (out instanceof Promise) throw new Error('lzma assincrono inesperado');
  return toUint8Result(out);
}
async function xzDecompressAsync(payload, hook = null) {
  let err = null;
  if (typeof hook === 'function') {
    try { const r = await hook(payload); if (r && r.length) return toUint8Result(r); } catch (e) { err = e; }
  }
  try {
    const { XzReadableStream } = await import('../vendor/xz-decompress.js');
    const input = payload.slice ? payload.slice() : new Uint8Array(payload);
    const stream = new Blob([input]).stream();
    const decompressed = new XzReadableStream(stream);
    const ab = await new Response(decompressed).arrayBuffer();
    return new Uint8Array(ab);
  } catch (e) { err = err || e; }
  throw new Error(String(err && err.message ? err.message : err));
}

// ---------------- analise estatica de offsets (Capstone Thumb-2 + ctl_table) ----------------
function bisectRight(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (x < arr[mid]) hi = mid; else lo = mid + 1; }
  return lo;
}

export class KernelAnalyzer {
  constructor(rawInput, base, syms, symTypes = {}, funcs = null, mod = null, log = () => {}) {
    this.raw = asBytes(rawInput);
    this.base = base >>> 0;
    this.syms = Object.assign({}, syms);
    this.symTypes = symTypes || {};
    this.log = log;
    if (!funcs) {
      funcs = Object.entries(this.syms)
        .filter(([k]) => [2, 10, 0].includes(this.symTypes[k] ?? 2))
        .map(([k, v]) => [v >>> 0, k]);
    }
    funcs = funcs.map(([a, n]) => [a >>> 0, n]).sort((a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    this.funcs = funcs;
    this.addrs = funcs.map((f) => f[0]);
    this._regCache = new Map();
    this.mod = mod;
    this.cs = null;
    this.capError = '';
    if (mod) {
      try {
        this.cs = new mod.Capstone(mod.ARCH_ARM, mod.MODE_THUMB);
        this.cs.option(mod.OPT_DETAIL, mod.OPT_ON);
      } catch (e) { this.cs = null; this.capError = String(e && e.message ? e.message : e); }
    } else this.capError = 'capstone ausente';
  }
  close() { try { if (this.cs) this.cs.close(); } catch { /* ignore */ } this.cs = null; }
  u32(off) { return u32le(this.raw, off); }
  u16(off) { return u16le(this.raw, off); }
  vaOff(va) { return (Number(va) >>> 0) - this.base; }
  cstr(va) {
    const o = this.vaOff(va);
    if (o < 0 || o >= this.raw.length) return null;
    let e = this.raw.indexOf(0, o);
    if (e < 0) e = this.raw.length;
    return latin1Decode(this.raw.subarray(o, e));
  }
  findStr(s) {
    const pat = typeof s === 'string' ? utf8Encode(s) : asBytes(s);
    const needle = new Uint8Array(pat.length + 1);
    needle.set(pat);
    const o = findBytes(this.raw, needle, 0);
    return o >= 0 ? ((this.base + o) >>> 0) : null;
  }
  ptrHits(va) {
    const pat = new Uint8Array(4);
    pat[0] = va & 255; pat[1] = (va >>> 8) & 255; pat[2] = (va >>> 16) & 255; pat[3] = (va >>> 24) & 255;
    const out = [];
    let from = 0;
    while (true) {
      const i = findBytes(this.raw, pat, from);
      if (i < 0) break;
      out.push(i);
      from = i + 1;
    }
    return out;
  }
  regName(id) {
    if (this._regCache.has(id)) return this._regCache.get(id);
    let name = '';
    try { name = this.cs ? this.cs.reg_name(id) : ''; } catch { name = ''; }
    this._regCache.set(id, name);
    return name;
  }
  funcRange(name, limit = 0x400) {
    if (!hasOwn(this.syms, name)) return null;
    const va = this.syms[name] >>> 0;
    const i = bisectRight(this.addrs, va);
    let nxt = i < this.funcs.length ? this.funcs[i][0] : va + limit;
    if (nxt <= va) nxt = va + limit;
    return [va, Math.min(nxt, va + limit)];
  }
  disasm(name, limit = 0x400) {
    if (!this.cs || !hasOwn(this.syms, name)) return [];
    const fr = this.funcRange(name, limit);
    if (!fr) return [];
    const [va, end] = fr;
    const o = this.vaOff(va);
    if (o < 0) return [];
    const code = this.raw.subarray(o, o + Math.max(0, end - va));
    let insns = [];
    try { insns = this.cs.disasm(code, va, 0); }
    catch { return []; }
    return insns.map((ins) => ({
      id: ins.id,
      address: Number(ins.address),
      size: ins.size,
      bytes: ins.bytes,
      mnemonic: ins.mnemonic || '',
      op_str: ins.op_str || '',
      operands: (ins.detail && Array.isArray(ins.detail.op)) ? ins.detail.op : [],
    }));
  }
  lit(ins) {
    for (const op of ins.operands || []) {
      if (op.type === 3 && op.mem && op.mem.base === 11) {
        const ea = ((((ins.address + 4) & ~3) >>> 0) + (op.mem.disp | 0)) >>> 0;
        const o = this.vaOff(ea);
        if (o >= 0 && o <= this.raw.length - 4) return this.u32(o);
      }
    }
    return null;
  }
  mem(ins) {
    for (const op of ins.operands || []) {
      if (op.type === 3 && op.mem && op.mem.base !== 0) return [this.regName(op.mem.base), op.mem.disp];
    }
    return null;
  }
  branchTargets(ins) {
    for (const op of ins.operands || []) if (op.type === 2) return (Number(op.imm) >>> 0);
    return null;
  }
  _looksLikeCred(va) {
    const o = this.vaOff(va);
    if (o < 0 || o > this.raw.length - 0x48) return false;
    const usage = this.u32(o);
    if (!(usage > 0 && usage < 100)) return false;
    for (let i = 4; i < 0x24; i += 4) if (this.u32(o + i) !== 0) return false;
    const caps = [];
    for (let i = 0x30; i < 0x48; i += 4) caps.push(this.u32(o + i));
    return caps.length === 6 && caps.every((v, idx) => v === [0xffffffff, 0x3f, 0xffffffff, 0x3f, 0xffffffff, 0x3f][idx]);
  }
  analyze() {
    const offsets = {}, evidence = {}, todos = [], details = {};
    let superroot = null;
    if (!this.cs) {
      for (const k of OFFSET_FIELDS) offsets[k] = 'TODO';
      return {
        offsets,
        superroot: { method: 'ghostlock-u32-write', grsec_block: 'TODO', grsec_lock: 'TODO', flags: {}, apply: APPLY_FLAGS.slice() },
        evidence, todos: [{ field: '*', why: 'capstone ausente: ' + this.capError }], details,
      };
    }
    const markTodo = (field, e, method = '') => {
      offsets[field] = 'TODO';
      todos.push({ field, method, why: `derivacao estatica falhou: ${e && e.message ? e.message : e}` });
      try { this.log(`[warn] ${field}: ${e && e.message ? e.message : e}`); } catch { /* ignore */ }
    };
    const errMsg = (e) => (e && e.message ? e.message : String(e));

    // simbolos de funcao basicos
    for (const key of ['_stext', 'rb_erase', 'current_chrooted']) {
      if (hasOwn(this.syms, key)) {
        offsets[key] = this.syms[key] >>> 0;
        evidence[key] = `simbolo de funcao '${key}' no kallsyms/ELF: ${hex0(offsets[key])}`;
      } else markTodo(key, new Error('simbolo ausente no kallsyms'), 'simbolo');
    }

    // tcp_wmem ctl_table
    try {
      const tcpVa = this.findStr('tcp_wmem');
      if (!tcpVa) throw new Error('string tcp_wmem ausente');
      let tcpEntry = null;
      for (const h of this.ptrHits(tcpVa)) {
        if (h + 22 > this.raw.length) continue;
        const maxlen = this.u32(h + 8);
        const mode = this.u16(h + 12);
        const handler = this.u32(h + 20);
        const hClean = (handler & 0xfffffffe) >>> 0;
        const a = hasOwn(this.syms, 'proc_dointvec') ? (this.syms.proc_dointvec >>> 0) : null;
        const b = hasOwn(this.syms, 'proc_dointvec_minmax') ? (this.syms.proc_dointvec_minmax >>> 0) : null;
        if (maxlen === 12 && mode === 0o644 && (eqAddr(hClean, a) || eqAddr(hClean, b))) { tcpEntry = h; break; }
      }
      if (tcpEntry === null) throw new Error('entrada ctl_table tcp_wmem nao encontrada');
      offsets.tcp_wmem_data = (this.base + tcpEntry + 4) >>> 0;
      evidence.tcp_wmem_data = `ctl_table 'tcp_wmem' @${hex0((this.base + tcpEntry) >>> 0)} (maxlen=12, mode=0644, handler=${hex0(this.u32(tcpEntry + 20))}); campo data (+4) @${hex0(offsets.tcp_wmem_data)}`;
    } catch (e) { markTodo('tcp_wmem_data', e, 'ctl_table via string tcp_wmem + validacao maxlen/mode/handler'); }

    // superroot: ctl_table 'grsecurity' -> filho com handler proc_dointvec_secure
    try {
      const grVa = this.findStr('grsecurity');
      let child = null, grEntry = null;
      for (const h of this.ptrHits(grVa || 0)) {
        if (grVa && this.u32(h) === grVa && this.u32(h + 4) === 0 && this.u32(h + 8) === 0) {
          const ch = this.u32(h + 16);
          if (ch >= this.base && ch < this.base + this.raw.length) { child = ch; grEntry = h; break; }
        }
      }
      if (child === null) throw new Error("entrada ctl_table 'grsecurity' com child nao encontrada");
      const secure = hasOwn(this.syms, 'proc_dointvec_secure') ? (this.syms.proc_dointvec_secure >>> 0) : undefined;
      const entries = [];
      const offArr = this.vaOff(child);
      for (let i = 0; i < 64; i++) {
        const e = offArr + i * 0x24;
        if (e + 24 > this.raw.length) break;
        const pn = this.u32(e), data = this.u32(e + 4), maxlen = this.u32(e + 8);
        const mode = this.u16(e + 12), handler = this.u32(e + 20);
        if (pn === 0 && data === 0 && maxlen === 0 && mode === 0 && handler === 0) break;
        entries.push({ name: pn ? this.cstr(pn) : null, data, maxlen, mode, handler, entry: (this.base + e) >>> 0 });
      }
      const isSecureHandler = (e) => secure !== undefined && ((e.handler & 0xfffffffe) >>> 0) === secure;
      const sec = entries.filter((e) => e.name && isSecureHandler(e));
      if (!sec.length) throw new Error('nenhuma entrada grsec com proc_dointvec_secure');
      const grsecBlock = Math.min(...sec.map((e) => e.data));
      const flagEntries = entries.filter((e) => e.name && (isSecureHandler(e) || e.name === 'romount_protect'));
      const flags = {};
      for (const e of flagEntries) flags[e.name] = e.data - grsecBlock;
      const lockE = entries.find((e) => e.name === 'grsec_lock');
      if (!lockE) throw new Error('grsec_lock ausente na tabela');
      const grsecLock = lockE.data;
      superroot = {
        method: 'ghostlock-u32-write',
        grsec_block: grsecBlock,
        grsec_lock: grsecLock,
        apply: APPLY_FLAGS.slice(),
        flags,
        left_enabled: LEFT_ENABLED.slice(),
        verified: [],
        lock_optional: false,
        note: `derivado estaticamente da ctl_table grsecurity @${hex0((this.base + grEntry) >>> 0)} (child @${hex0(child)}, handler proc_dointvec_secure); NAO validado na TV; escrever 0 (u32) em grsec_block+offset, uma flag por corrida (docs/SUPERROOT.md)`,
      };
      evidence.superroot = {
        grsecurity_entry: hex0((this.base + grEntry) >>> 0),
        ctl_table_child: hex0(child),
        entries_count: entries.length,
        entries: entries.filter((e) => e.name).map((e) => ({
          name: e.name, data: hex0(e.data), offset_from_block: hex0(e.data - grsecBlock),
          handler: hex0(e.handler), mode: oct(e.mode),
        })),
      };
      details.grsec_entries = entries;
    } catch (e) {
      superroot = {
        method: 'ghostlock-u32-write', grsec_block: 'TODO', grsec_lock: 'TODO',
        apply: APPLY_FLAGS.slice(), flags: {}, left_enabled: LEFT_ENABLED.slice(), verified: [], lock_optional: false,
        note: 'TODO: ctl_table grsecurity nao derivada automaticamente',
      };
      markTodo('superroot', e, 'ctl_table grsecurity + proc_dointvec_secure');
    }

    // init_cred
    try {
      if (hasOwn(this.syms, 'init_cred') && this._looksLikeCred(this.syms.init_cred)) {
        const ic = this.syms.init_cred >>> 0;
        evidence.init_cred = `simbolo init_cred no ELF: ${hex0(ic)} (validado struct cred)`;
        offsets.init_cred = ic;
      } else {
        const cands = new Map();
        for (const ins of this.disasm('prepare_kernel_cred', 0x220)) {
          const l = this.lit(ins);
          if (l && l >= 0x80000000 && l < 0x81000000 && this._looksLikeCred(l)) cands.set(l, ins.address);
        }
        if (cands.size !== 1) throw new Error(`candidatos init_cred=[${Array.from(cands.keys()).map(hex0).join(', ')}]`);
        const [ic, src] = cands.entries().next().value;
        offsets.init_cred = ic;
        evidence.init_cred = `literal de prepare_kernel_cred @${hex0(src)} (branch daemon==NULL) aponta ${hex0(ic)}; validado struct cred (usage>0, uids/gids=0, caps completas)`;
      }
    } catch (e) { markTodo('init_cred', e, 'literal de prepare_kernel_cred + validacao struct cred'); }

    // init_idle -> __per_cpu_offset, runqueues, rq_curr/rq_idle
    let runqReg = null;
    try {
      const insns = this.disasm('init_idle', 0x180);
      let percpu = null, runq = null, idxIns = null;
      for (let idx = 0; idx < insns.length; idx++) {
        const ins = insns[idx];
        if (ins.mnemonic.startsWith('ldr')) {
          const lit = this.lit(ins);
          if (lit && lit >= 0x80000000 && lit < 0x81000000) {
            const dest = ins.operands[0] && ins.operands[0].type === 1 ? this.regName(ins.operands[0].reg) : null;
            for (let j = idx + 1; j < Math.min(idx + 16, insns.length); j++) {
              const in2 = insns[j];
              if (in2.mnemonic.startsWith('ldr')) {
                for (const op of in2.operands) {
                  if (op.type === 3 && op.mem && op.mem.base !== 0 && op.mem.index !== 0 && this.regName(op.mem.base) === dest) {
                    percpu = lit; idxIns = j; break;
                  }
                }
              }
              if (percpu !== null) break;
            }
          }
        }
        if (percpu !== null) break;
      }
      if (percpu === null || idxIns === null) throw new Error('literal __per_cpu_offset/ldr indexado ausente em init_idle');
      const idxInsObj = insns[idxIns];
      const idDest = this.regName(idxInsObj.operands[0].reg);
      for (let k = idxIns + 1; k < Math.min(idxIns + 20, insns.length); k++) {
        const ins = insns[k];
        if (ins.mnemonic.startsWith('ldr')) {
          const lit = this.lit(ins);
          if (lit && lit >= 0x80000000 && lit < 0x81000000) {
            const dest = ins.operands[0] && ins.operands[0].type === 1 ? this.regName(ins.operands[0].reg) : null;
            for (let j = k + 1; j < Math.min(k + 10, insns.length); j++) {
              const in2 = insns[j];
              if (in2.mnemonic.startsWith('add')) {
                const regs = in2.operands.filter((op) => op.type === 1).map((op) => this.regName(op.reg));
                if (regs.length && regs[0] === dest && regs.slice(1).includes(idDest)) { runq = lit; runqReg = dest; break; }
              }
            }
          }
        }
        if (runq !== null) break;
      }
      if (percpu === null || runq === null) throw new Error('literais __per_cpu_offset/runqueues nao identificados');
      offsets.__per_cpu_offset = percpu;
      offsets.runqueues = runq;
      evidence.__per_cpu_offset = `literal em init_idle (ldr indexado lsl #2) = ${hex0(percpu)}`;
      evidence.runqueues = `literal em init_idle somado a __per_cpu_offset[cpu] (per-cpu runqueues) = ${hex0(runq)}`;
      const st = [];
      for (const ins of insns) {
        if (ins.mnemonic.startsWith('str')) {
          const m = this.mem(ins);
          if (m && m[0] === runqReg) {
            const src = ins.operands[0] && ins.operands[0].type === 1 ? this.regName(ins.operands[0].reg) : null;
            st.push([m[1], src]);
          }
        }
      }
      const pairs = [];
      for (let i = 0; i < st.length; i++) {
        for (const [o2, s2] of st.slice(i + 1)) {
          const [o1, s1] = st[i];
          if (s1 === s2 && o1 !== o2 && Math.abs(o1 - o2) === 4 && 0x200 < Math.min(o1, o2) && Math.min(o1, o2) < 0x800) {
            pairs.push([Math.min(o1, o2), Math.max(o1, o2)]);
          }
        }
      }
      if (!pairs.length) throw new Error(`stores rq->curr/idle nao encontrados em init_idle: ${JSON.stringify(st)}`);
      const [c, idl] = pairs[0];
      offsets.rq_curr = c; offsets.rq_idle = idl;
      evidence.rq_curr = `init_idle: store do task idle em rq+${hex0(c)} (campo curr de struct rq)`;
      evidence.rq_idle = `init_idle: store do task idle em rq+${hex0(idl)} (campo idle, vizinho +4)`;
    } catch (e) {
      markTodo('__per_cpu_offset', e, 'literal + ldr indexado em init_idle');
      markTodo('runqueues', e, 'literal somado a per_cpu_offset em init_idle');
      markTodo('rq_curr', e, 'store em init_idle');
      markTodo('rq_idle', e, 'store em init_idle');
    }

    let taskFs = null, taskNs = null;
    // task_real_cred / task_cred via commit_creds
    try {
      const insns = this.disasm('commit_creds', 0x260);
      const cti = hasOwn(this.syms, 'current_thread_info') ? this.syms.current_thread_info : null;
      let taskreg = null;
      for (let idx = 0; idx < insns.length && !taskreg; idx++) {
        const ins = insns[idx];
        if (ins.mnemonic.startsWith('bl') && cti !== null && eqAddr(this.branchTargets(ins), cti)) {
          for (let j = idx + 1; j < Math.min(idx + 10, insns.length); j++) {
            const in2 = insns[j];
            if (in2.mnemonic.startsWith('ldr')) {
              for (const op of in2.operands) {
                if (op.type === 3 && op.mem && op.mem.disp === 0xc) {
                  taskreg = this.regName(in2.operands[0].reg); break;
                }
              }
            }
            if (taskreg) break;
          }
        }
      }
      if (!taskreg) throw new Error('taskreg (current_thread_info()->task +0xc) nao encontrado');
      const stores = {};
      for (const ins of insns) {
        if (ins.mnemonic.startsWith('str')) {
          const m = this.mem(ins);
          if (m && m[0] === taskreg) {
            const src = ins.operands[0] && ins.operands[0].type === 1 ? this.regName(ins.operands[0].reg) : null;
            (stores[src] = stores[src] || []).push(m[1]);
          }
        }
      }
      let credpair = null;
      for (const offs of Object.values(stores)) {
        if (offs.length === 2 && Math.abs(offs[0] - offs[1]) > 4 && 0x200 < Math.min(...offs) && Math.max(...offs) < 0x900) {
          credpair = [Math.min(...offs), Math.max(...offs)]; break;
        }
      }
      if (!credpair) throw new Error(`pares de store de cred nao encontrados: ${JSON.stringify(stores)}`);
      offsets.task_real_cred = credpair[0]; offsets.task_cred = credpair[1];
      evidence.task_real_cred = `commit_creds: store do novo cred em task+${hex0(credpair[0])} (real_cred; menor offset)`;
      evidence.task_cred = `commit_creds: store do novo cred em task+${hex0(credpair[1])} (cred; maior offset)`;
    } catch (e) {
      markTodo('task_real_cred', e, 'stores de cred em commit_creds');
      markTodo('task_cred', e, 'stores de cred em commit_creds');
    }

    const taskAliasOffset = (fname) => {
      const insns = this.disasm(fname, 0x1a0);
      const aliases = new Set(['r0']);
      for (const ins of insns.slice(0, 12)) {
        if (ins.mnemonic.startsWith('mov') && ins.operands.length === 2 && ins.operands[1].type === 1) {
          const src = this.regName(ins.operands[1].reg), dst = this.regName(ins.operands[0].reg);
          if (aliases.has(src)) aliases.add(dst);
        }
      }
      const loads = new Set(), stores = new Set();
      for (const ins of insns) {
        const m = this.mem(ins);
        if (m && aliases.has(m[0]) && 0x200 < m[1] && m[1] < 0x900) {
          if (ins.mnemonic.startsWith('ldr')) loads.add(m[1]);
          if (ins.mnemonic.startsWith('str')) stores.add(m[1]);
        }
      }
      return Array.from(loads).filter((x) => stores.has(x));
    };
    try {
      const cand = taskAliasOffset('exit_fs');
      if (cand.length !== 1) throw new Error(`candidatos task_fs=[${cand.slice().sort((a,b)=>a-b).join(', ')}]`);
      taskFs = cand[0];
      offsets.task_fs = taskFs;
      evidence.task_fs = `exit_fs: ldr/str do ponteiro fs em task+${hex0(taskFs)}`;
    } catch (e) { markTodo('task_fs', e, 'load/store em exit_fs'); }
    try {
      const cand = taskAliasOffset('switch_task_namespaces');
      if (cand.length !== 1) throw new Error(`candidatos task_nsproxy=[${cand.slice().sort((a,b)=>a-b).join(', ')}]`);
      taskNs = cand[0];
      offsets.task_nsproxy = taskNs;
      evidence.task_nsproxy = `switch_task_namespaces: ldr/str de nsproxy em task+${hex0(taskNs)}`;
    } catch (e) { markTodo('task_nsproxy', e, 'load/store em switch_task_namespaces'); }

    // GhostLock v2: init_task/init_fs/init_nsproxy (refs de init_cred em task_real_cred/task_cred)
    try {
      const ic = offsets.init_cred, trc = offsets.task_real_cred, tc = offsets.task_cred;
      if (!(typeof ic === 'number' && typeof trc === 'number' && typeof tc === 'number')) {
        throw new Error('init_cred/task_real_cred/task_cred ausentes');
      }
      const cands = new Map();
      for (const off of this.ptrHits(ic)) {
        const va = (this.base + off) >>> 0;
        for (const [key, disp] of [['task_real_cred', trc], ['task_cred', tc]]) {
          const b = (va - disp) >>> 0;
          if (b >= this.base && b < 0xfff00000 && (b & 3) === 0) {
            const set = cands.get(b) || new Set();
            set.add(key);
            cands.set(b, set);
          }
        }
      }
      const good = [];
      const tfs = offsets.task_fs, tns = offsets.task_nsproxy;
      for (const b of Array.from(cands.keys()).sort((a, c) => a - c)) {
        const keys = cands.get(b);
        if (keys.size !== 2 || !keys.has('task_real_cred') || !keys.has('task_cred')) continue;
        let fs = null, ns = null;
        for (const [key, which] of [['task_fs', 'fs'], ['task_nsproxy', 'ns']]) {
          const off = offsets[key];
          if (typeof off === 'number') {
            const o = this.vaOff(b + off);
            if (o >= 0 && o <= this.raw.length - 4) {
              const v = this.u32(o);
              if (which === 'fs') fs = v; else ns = v;
            }
          }
        }
        if (typeof fs === 'number' && fs >= this.base && fs < 0xfff00000 &&
            typeof ns === 'number' && ns >= this.base && ns < 0xfff00000) {
          good.push([b, fs, ns]);
        }
      }
      if (good.length !== 1) throw new Error(`candidatos init_task=[${good.map((x) => hex0(x[0])).join(', ')}]`);
      const [it, fs, ns] = good[0];
      offsets.init_task = it; offsets.init_fs = fs; offsets.init_nsproxy = ns;
      evidence.init_task = `init_task derivado dos ponteiros para init_cred(${hex0(ic)}) em task+${hex0(trc)} e task+${hex0(tc)}: ${hex0(it)}`;
      evidence.init_fs = `init_task(${hex0(it)})+task_fs(${hex0(tfs)}) = ${hex0(fs)}`;
      evidence.init_nsproxy = `init_task(${hex0(it)})+task_nsproxy(${hex0(tns)}) = ${hex0(ns)}`;
    } catch (e) {
      markTodo('init_task', e, 'refs de init_cred em task_real_cred/task_cred');
      markTodo('init_fs', e, 'init_task+task_fs');
      markTodo('init_nsproxy', e, 'init_task+task_nsproxy');
    }

    // GhostLock v2: ghost_buf (buffer estatico de 20 B em write_CMA_threshold_proc)
    try {
      if (!hasOwn(this.syms, 'write_CMA_threshold_proc')) throw new Error('simbolo write_CMA_threshold_proc ausente');
      const memzero = this.syms.__memzero || this.syms.memset;
      const insns = this.disasm('write_CMA_threshold_proc', 0x400);
      let gb = null;
      for (let i = 0; i < insns.length && gb === null; i++) {
        const ins = insns[i];
        if (!(ins.mnemonic.startsWith('bl') && memzero && this.branchTargets(ins) === memzero)) continue;
        for (let j = i - 1; j >= Math.max(0, i - 14); j--) {
          const y = insns[j];
          const compact = String(y.op_str || '').replace(/\s+/g, '');
          if (!y.mnemonic.startsWith('mov') || !compact.startsWith('r0,')) continue;
          const reg = compact.split(',')[1] ? compact.split(',')[1].trim() : '';
          if (!reg.startsWith('r') || reg === 'r0') break;
          for (let k = j - 1; k >= Math.max(0, j - 14); k--) {
            const x = insns[k];
            const l = this.lit(x);
            if (l && l >= this.base && l < 0xfff00000) {
              try {
                if (x.mnemonic.startsWith('ldr') && x.operands[0] && x.operands[0].type === 1 &&
                    this.regName(x.operands[0].reg) === reg) { gb = l; break; }
              } catch { /* ignore */ }
            }
          }
          if (gb !== null) break;
        }
      }
      if (gb === null) throw new Error('literal do buffer de 20 bytes nao localizado em write_CMA_threshold_proc');
      if (gb & 3) throw new Error(`ghost_buf desalinhado: ${hex0(gb)}`);
      offsets.ghost_buf = gb;
      evidence.ghost_buf = `write_CMA_threshold_proc: buffer estatico de 20 bytes (__memzero(...,0x14)) @${hex0(gb)}`;
    } catch (e) {
      markTodo('ghost_buf', e, 'literal em write_CMA_threshold_proc + __memzero 0x14');
    }

    // GhostLock v2: panic_on_oops (ldr literal; ldr [reg]; cbz apos oops_exit em die)
    try {
      const insns = this.disasm('die', 0x400);
      const ox = hasOwn(this.syms, 'oops_exit') ? this.syms.oops_exit : null;
      let po = null;
      for (let i = 0; i < insns.length && po === null; i++) {
        const ins = insns[i];
        if (!(ox !== null && ins.mnemonic.startsWith('bl') && this.branchTargets(ins) === ox)) continue;
        for (let j = i + 1; j < Math.min(i + 48, insns.length - 2); j++) {
          const x = insns[j];
          const l = this.lit(x);
          if (!l || !(l >= this.base && l < 0xfff00000)) continue;
          const y = insns[j + 1], z = insns[j + 2];
          if (!(y.mnemonic.startsWith('ldr') && z.mnemonic.startsWith('cbz'))) continue;
          try {
            const m = this.mem(y);
            const xd = x.operands[0] && x.operands[0].type === 1 ? this.regName(x.operands[0].reg) : null;
            if (m && m[1] === 0 && m[0] === xd) { po = l; break; }
          } catch { /* ignore */ }
        }
      }
      if (po === null) throw new Error('variavel de panic_on_oops nao localizada em die');
      offsets.panic_on_oops = po;
      evidence.panic_on_oops = `die(): apos oops_exit, ldr literal ${hex0(po)} -> ldr [rX] -> cbz decide panic()`;
    } catch (e) {
      markTodo('panic_on_oops', e, 'padrao ldr literal/ldr/cbz em die apos oops_exit');
    }

    // current_chrooted -> task->nsproxy->mnt_ns->root, fs_root
    try {
      const insns = this.disasm('current_chrooted', 0x1a0);
      const cti = hasOwn(this.syms, 'current_thread_info') ? this.syms.current_thread_info : null;
      let tiReg = null, idx0 = null;
      for (let idx = 0; idx < insns.length && !tiReg; idx++) {
        const ins = insns[idx];
        if (ins.mnemonic.startsWith('bl') && cti !== null && eqAddr(this.branchTargets(ins), cti)) {
          for (let j = idx + 1; j < Math.min(idx + 14, insns.length); j++) {
            const in2 = insns[j];
            if (in2.mnemonic.startsWith('ldr')) {
              for (const op of in2.operands) {
                if (op.type === 3 && op.mem && op.mem.disp === 0xc && this.regName(op.mem.base) === 'r0') {
                  tiReg = this.regName(in2.operands[0].reg); idx0 = j; break;
                }
              }
            }
            if (tiReg) break;
          }
        }
      }
      if (!tiReg) throw new Error('task nao localizado em current_chrooted');
      let reg = tiReg;
      const chain = [];
      let start = idx0 + 1;
      for (let step = 0; step < 4; step++) {
        let found = null;
        for (let k = start; k < insns.length; k++) {
          const in2 = insns[k];
          if (in2.mnemonic.startsWith('ldr')) {
            const m = this.mem(in2);
            if (m && m[0] === reg) { found = [k, this.regName(in2.operands[0].reg), m[1]]; break; }
          }
        }
        if (!found) break;
        const [k, dest, disp] = found;
        chain.push([disp, dest]);
        reg = dest; start = k + 1;
      }
      if (chain.length >= 3 && taskNs !== null && chain[0][0] === taskNs) {
        offsets.mnt_namespace_root = chain[2][0];
        evidence.mnt_namespace_root = `current_chrooted: task->nsproxy(+${hex0(chain[0][0])})->mnt_ns(+${hex0(chain[1][0])})->root(+${hex0(chain[2][0])})`;
      } else {
        throw new Error(`cadeia nsproxy/mnt_ns/root inesperada: ${JSON.stringify(chain)}`);
      }
      let fsreg = null;
      for (const in2 of insns) {
        if (in2.mnemonic.startsWith('ldr') && taskFs !== null) {
          const m = this.mem(in2);
          if (m && m[1] === taskFs) { fsreg = this.regName(in2.operands[0].reg); break; }
        }
      }
      if (!fsreg) throw new Error('registrador fs nao localizado em current_chrooted');
      const fsOffs = [];
      for (const in2 of insns) {
        if (in2.mnemonic.startsWith('ldr')) {
          const m = this.mem(in2);
          if (m && m[0] === fsreg && m[1] > 0 && m[1] < 0x80) fsOffs.push(m[1]);
        }
      }
      const pair = [];
      for (const x of fsOffs) for (const y of fsOffs) if (y === x + 4) pair.push([x, y]);
      if (!pair.length) throw new Error(`par fs->root nao encontrado: ${JSON.stringify(fsOffs)}`);
      let fr = pair[0][0];
      for (const p of pair) if (Math.min(...p) < fr) fr = Math.min(...p);
      offsets.fs_root = fr;
      evidence.fs_root = `current_chrooted: current->fs lido em task+${hex0(taskFs)}; fs->root em fs+${hex0(fr)} (+dentry em +${hex0(fr + 4)})`;
    } catch (e) {
      if (!hasOwn(offsets, 'mnt_namespace_root')) markTodo('mnt_namespace_root', e, 'cadeia task->nsproxy->mnt_ns->root em current_chrooted');
      if (!hasOwn(offsets, 'fs_root')) markTodo('fs_root', e, 'par de loads fs->root em current_chrooted');
    }

    // thread_size via current_thread_info
    try {
      const insns = this.disasm('current_thread_info', 0x100);
      const shLsr = new Set(), shLsl = new Set();
      for (const ins of insns) {
        const m = /#(0x[0-9a-f]+|\d+)/.exec(ins.op_str);
        if (!m) continue;
        const n = parseInt(m[1], 0);
        if (n >= 8 && n <= 16) {
          if (ins.mnemonic.startsWith('lsr')) shLsr.add(n);
          if (ins.mnemonic.startsWith('lsl')) shLsl.add(n);
        }
      }
      const both = Array.from(shLsr).filter((x) => shLsl.has(x));
      if (both.length !== 1) throw new Error(`shifts current_thread_info=${Array.from(shLsr).join(',')}/${Array.from(shLsl).join(',')}`);
      const shift = both[0];
      offsets.thread_size = 1 << shift;
      evidence.thread_size = `current_thread_info mascara stack com lsr/lsl #${shift} => THREAD_SIZE=${hex0(1 << shift)}`;
    } catch (e) { markTodo('thread_size', e, 'shifts lsr/lsl em current_thread_info'); }

    // page_offset / task_size
    try {
      const pageOffset = (this.base & ~0x0fffffff) >>> 0;
      offsets.page_offset = pageOffset;
      evidence.page_offset = `base da imagem ${hex0(this.base)} arredondada a 16MiB (ARM PAGE_OFFSET; consiste com _stext ${offsets._stext !== undefined ? hex0(offsets._stext) : '0'})`;
      const lits = [];
      for (const ins of this.disasm('arch_get_unmapped_area', 0x300)) {
        const l = this.lit(ins);
        if (l && l >= pageOffset - 0x08000000 && l < pageOffset) lits.push(l);
      }
      if (!lits.length) throw new Error('literal de TASK_SIZE nao encontrado em arch_get_unmapped_area');
      const counts = new Map();
      let best = null, bestCount = 0;
      for (const l of lits) {
        const c = (counts.get(l) || 0) + 1;
        counts.set(l, c);
        if (c > bestCount) { bestCount = c; best = l; }
      }
      offsets.task_size = best;
      evidence.task_size = `literal ${hex0(best)} em arch_get_unmapped_area (limite de endereco user-space; equivalente a TASK_SIZE deste kernel)`;
    } catch (e) {
      if (!hasOwn(offsets, 'page_offset')) markTodo('page_offset', e, 'base da imagem');
      if (!hasOwn(offsets, 'task_size')) markTodo('task_size', e, 'literal em arch_get_unmapped_area');
    }

    for (const k of OFFSET_FIELDS) if (!hasOwn(offsets, k)) offsets[k] = 'TODO';
    return { offsets, superroot, evidence, todos, details: { grsec_entries: details.grsec_entries || [] } };
  }
}

export async function analyzeRawKernel(rawInput, { origin = 'kernel', log = () => {}, baseHint = null, liveSyms = null } = {}) {
  const raw = asBytes(rawInput);
  let image, base, syms, types, funcs, tabmeta;
  if (raw.length >= 4 && raw[0] === 0x7f && raw[1] === 0x45 && raw[2] === 0x4c && raw[3] === 0x46) {
    const elf = loadElf32(raw);
    image = elf.image; base = elf.base; syms = elf.syms; types = elf.symTypes; funcs = elf.funcs;
    tabmeta = { source: 'ELF .symtab', symbols: Object.keys(syms).length };
  } else {
    try {
      const tab = extractKallsyms(raw, log);
      syms = tab.symbols; types = tab.types; funcs = null; base = tab.relative_base;
      if (baseHint !== null && Math.abs(base - baseHint) > 0x100000) base = baseHint >>> 0;
      image = raw;
      tabmeta = Object.assign({}, tab.meta);
      if (truthyDict(liveSyms)) {
        tabmeta.live_syms_available = Object.keys(liveSyms).length;
        for (const [k, v] of Object.entries(liveSyms)) {
          if (!hasOwn(syms, k) && typeof v === 'number' && Number.isInteger(v)) {
            syms[k] = v >>> 0;
            if (!hasOwn(types, k)) types[k] = 'T';
          }
        }
      }
    } catch (e0) {
      if (!truthyDict(liveSyms)) throw e0;
      syms = {}; types = {};
      for (const [k, v] of Object.entries(liveSyms)) if (typeof v === 'number' && Number.isInteger(v)) syms[k] = v >>> 0;
      for (const k of Object.keys(syms)) types[k] = 'T';
      funcs = Object.entries(syms).map(([k, v]) => [v, k]).sort((a, b) => (a[0] - b[0]) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      base = baseHint ? (baseHint >>> 0) : 0x80008000;
      image = raw;
      tabmeta = { source: '/proc/kallsyms (live fallback)', symbols: Object.keys(syms).length, embedded_error: String(e0 && e0.message ? e0.message : e0) };
    }
  }
  const mod = await initKernelEngine();
  const an = new KernelAnalyzer(image, base, syms, types, funcs, mod, log);
  let res;
  try { res = an.analyze(); } finally { an.close(); }
  return { analysis: res, base, kallsyms: tabmeta, symbols_count: Object.keys(syms).length, image_size: image.length };
}

// ---------------- uImage / AImage / deteccao / analise recursiva ----------------
export async function parseUimage(blobInput, { decompressXz = null } = {}) {
  const blob = asBytes(blobInput);
  if (blob.length < 64 || blob[0] !== 0x27 || blob[1] !== 0x05 || blob[2] !== 0x19 || blob[3] !== 0x56) {
    throw new Error('magic uImage ausente');
  }
  const hcrc = be32(blob, 4), dtime = be32(blob, 8), usize = be32(blob, 12), load = be32(blob, 16);
  const ep = be32(blob, 20), dcrc = be32(blob, 24);
  const osByte = blob[28], arch = blob[29], itype = blob[30], comp = blob[31];
  const nameRaw = blob.subarray(32, 64);
  const hdr = blob.slice(0, 64);
  hdr[4] = 0; hdr[5] = 0; hdr[6] = 0; hdr[7] = 0;
  const hcrcCalc = crc32(hdr);
  if (hcrcCalc !== hcrc) throw new Error(`uImage header CRC invalido (${hex8(hcrcCalc)} != ${hex8(hcrc)})`);
  if (64 + usize > blob.length) throw new Error(`uImage truncado (${blob.length} < ${64 + usize})`);
  const payload = blob.subarray(64, 64 + usize);
  const dcrcCalc = crc32(payload);
  if (dcrcCalc !== dcrc) throw new Error(`uImage data CRC invalido (${hex8(dcrcCalc)} != ${hex8(dcrc)})`);
  const compName = ({ 0: 'none', 1: 'gzip', 2: 'bzip2', 3: 'lzma', 4: 'lzo', 5: 'lz4' })[comp & 0x0f] || String(comp);
  let raw = null;
  if ((comp === 1 || comp === 2) && payload[0] === 0x1f && payload[1] === 0x8b) {
    try { raw = new Uint8Array(gunzipSync(payload)); }
    catch (e) { throw new Error(`gzip do uImage falhou: ${e && e.message ? e.message : e}`); }
  } else if (comp === 2 && payload[0] === 0x42 && payload[1] === 0x5a) {
    throw new Error('bzip2 do uImage falhou: bzip2 nao suportado no JS');
  } else if (comp === 3 || payload[0] === 0x5d || (payload.length >= 6 && payload[0] === 0xfd && payload[1] === 0x37 && payload[2] === 0x7a && payload[3] === 0x58 && payload[4] === 0x5a && payload[5] === 0x00)) {
    const isXz = payload.length >= 6 && payload[0] === 0xfd && payload[1] === 0x37 && payload[2] === 0x7a && payload[3] === 0x58 && payload[4] === 0x5a && payload[5] === 0x00;
    try {
      if (isXz) raw = await xzDecompressAsync(payload, decompressXz);
      else raw = lzmaDecompressSync(payload);
    } catch (e) {
      try { raw = await xzDecompressAsync(payload, decompressXz); }
      catch (e2) { throw new Error(`lzma/xz do uImage falhou: ${e && e.message ? e.message : e} / ${e2 && e2.message ? e2.message : e2}`); }
    }
  } else if (comp === 0) {
    raw = payload;
  } else {
    throw new Error(`compressao uImage nao suportada: ${compName}`);
  }
  let nameEnd = nameRaw.indexOf(0);
  if (nameEnd < 0) nameEnd = nameRaw.length;
  return {
    header_crc: hex8(hcrc), header_crc_valid: true, data_crc: hex8(dcrc), data_crc_valid: true,
    compression: compName, size: usize, load: hex8(load), entry: hex8(ep), os: osByte, arch, type: itype,
    name: latin1Decode(nameRaw.subarray(0, nameEnd)), date_ts: dtime, date_utc: utcFromTs(dtime),
    compressed_sha256: sha256(payload), raw_kernel: raw,
  };
}

export function detectKernelVersion(rawInput) {
  const raw = asBytes(rawInput);
  const text = latin1Decode(raw);
  const info = {};
  const m = /Linux version ([0-9][^\s]*) \(([^)]*)\) \(gcc version ([^)]*)\) ([^\x00\n]*)/.exec(text);
  if (m) {
    info.version = m[1];
    info.compiler_user = m[2];
    info.gcc = m[3];
    info.build_line = m[4];
    info.linux_version = m[0];
  }
  if (!hasOwn(info, 'build_line')) {
    const m2 = /([0-9]+\.[0-9]+\.[0-9]+[^\x00\n]*?) (SMP[^\x00\n]*)/.exec(text);
    if (m2) info.build_line = m2[0];
  }
  const bids = new Set();
  for (const mm of text.matchAll(/[A-Z]{3}\.[0-9A-F]{8,}[A-Z]/g)) bids.add(mm[0]);
  if (bids.size) info.build_ids = Array.from(bids).sort().slice(0, 10);
  const b = /DDG\.([0-9A-F]{8,}[A-Z])_@([0-9]{8})_([0-9]{2}:[0-9]{2})/.exec(text);
  if (b) {
    const full = b[0];
    const id = full.slice(0, full.indexOf('_@'));
    info.build_info = { id, date: b[2], time: b[3] };
  }
  const dates = new Set();
  for (const mm of text.matchAll(/20[0-9]{6}/g)) dates.add(mm[0]);
  if (dates.size) info.date_strings = Array.from(dates).sort().slice(0, 10);
  return info;
}

function scanDdgIds(data) {
  const ids = new Set();
  let firstStart = -1, firstEnd = -1, firstId = null;
  const len = data.length;
  for (let i = 0; i + 4 <= len; i++) {
    if (data[i] !== 68 || data[i + 1] !== 68 || data[i + 2] !== 71 || data[i + 3] !== 46) continue;
    const sampleEnd = Math.min(len, i + 80);
    const s = latin1Decode(data.subarray(i, sampleEnd));
    const m = /^DDG\.([0-9A-F]{8,}[A-Z])/.exec(s);
    if (!m) continue;
    ids.add('DDG.' + m[1]);
    if (firstId === null) { firstId = 'DDG.' + m[1]; firstStart = i; firstEnd = i + m[0].length; }
    i += m[0].length - 1;
  }
  return { ids: Array.from(ids).sort(), firstId, firstStart, firstEnd };
}

function metadataFromAimageOrBlob(dataInput) {
  const data = asBytes(dataInput);
  const out = {};
  const scanned = scanDdgIds(data);
  if (scanned.ids.length) {
    out.build_ids = scanned.ids;
    const m = /^DDG\.([0-9A-F]{8,}[A-Z])/.exec(scanned.firstId || '');
    if (m) {
      const win = latin1Decode(data.subarray(Math.max(0, scanned.firstStart - 32), Math.min(data.length, scanned.firstEnd + 512)));
      const d = /20[0-9]{6}/.exec(win);
      const tm = /(?:^|[^0-9])([0-2][0-9]:[0-5][0-9])(?![0-9])/.exec(win);
      const bi = { id: scanned.firstId };
      if (d) bi.date = d[0];
      if (tm) bi.time = tm[1];
      out.build_info = bi;
    }
  }
  return out;
}

export async function parseAimage(dataInput, { source = 'aimage', role = null, context = null, log = () => {}, liveSyms = null, decompressXz = null } = {}) {
  const data = asBytes(dataInput);
  const report = {
    source, format: 'Roku AImage (imgARMcCprod)', sections: [], kernels: [], warnings: [], metadata: {},
  };
  Object.assign(report.metadata, metadataFromAimageOrBlob(data));
  let off = 0, idx = 0;
  while (off + 256 <= data.length) {
    if (latin1Decode(data.subarray(off + 8, off + 16)) !== 'imgARMcC') break;
    const f = [];
    for (let i = 0; i < 15; i++) f.push(u32le(data, off + i * 4));
    const release = f[4], platform = f[5], kind = f[6], length = f[7], dlen = f[8], start = f[9];
    const link = f[10], entry = f[11], flags = f[12], ts = f[13];
    const sec = {
      index: idx, offset: hex0(off), kind: hex0(kind), type: AIMAGE_TYPES[kind] || 'unknown',
      length: hex0(length), data_length: hex0(dlen), start: hex0(start), link: hex0(link), entry: hex0(entry),
      flags: hex0(flags), encryption_field: (flags >> 6) & 7, timestamp: ts, time_utc: utcFromTs(ts),
      release_id: hex0(release), platform_id: hex0(platform),
    };
    if (length < 256 || off + length > data.length || start < 0 || start >= length) {
      report.warnings.push(`secao AImage invalida em offset ${hex0(off)} (len=${hex0(length)} start=${hex0(start)})`);
      break;
    }
    const payload = data.subarray(off + start, off + length);
    sec.payload_size = payload.length;
    sec.payload_sha256 = sha256(payload);
    sec.payload_md5 = md5(payload);
    report.sections.push(sec);
    if (kind === 24 || (payload.length >= 4 && findBytes(payload, UIMAGE_MAGIC, 0, 4) === 0)) {
      try {
        const ui = await parseUimage(payload, { decompressXz });
        const raw = ui.raw_kernel;
        delete ui.raw_kernel;
        sec.uimage = ui;
        const verdict = await analyzeKernelBlob(raw, {
          origin: `${source} section${idx} kind=0x18`, role, container: 'Roku AImage/uImage', log, liveSyms, decompressXz,
        });
        verdict.aimage_metadata = report.metadata;
        report.kernels.push(verdict);
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        report.warnings.push(`secao ${idx} kind=${hex0(kind)} candidata a kernel rejeitada: ${msg}`);
        sec.kernel_error = msg;
      }
    }
    off += length;
    idx++;
  }
  report.parsed_end = hex0(off);
  report.remaining_bytes = data.length - off;
  return report;
}

export async function analyzeKernelBlob(rawInput, { origin = 'kernel', role = null, container = 'raw', uimageInfo = null, log = () => {}, liveSyms = null, baseHint = null, decompressXz = null } = {}) {
  const raw = asBytes(rawInput);
  const key = sha256(raw);
  const hasLive = truthyDict(liveSyms);
  let cached = _analysisCache[key];
  try {
    if (!cached || (hasLive && !cached.live_checked)) {
      const an = await analyzeRawKernel(raw, { origin, log, baseHint, liveSyms });
      cached = {
        analysis: an.analysis, base: an.base, kallsyms: an.kallsyms, symbols_count: an.symbols_count,
        image_size: an.image_size, live_checked: hasLive,
      };
      _analysisCache[key] = cached;
    }
    let uinfo = null;
    if (uimageInfo) {
      uinfo = Object.assign({}, uimageInfo);
      delete uinfo.raw_kernel;
    }
    const verdict = {
      origin, container, role, raw_kernel_size: raw.length, raw_kernel_sha256: key,
      raw_kernel_md5: md5(raw), kernel_info: detectKernelVersion(raw),
    };
    if (uinfo) verdict.uimage = uinfo;
    verdict.base = hex0(cached.base);
    verdict.kallsyms = cached.kallsyms;
    verdict.symbols_count = cached.symbols_count;
    verdict.analysis = cached.analysis;
    if (hasLive) {
      const offs = cached.analysis.offsets || {};
      const chk = { matches: [], mismatches: [], checked: [] };
      for (const k of ['_stext', 'rb_erase', 'current_chrooted']) {
        if (hasOwn(liveSyms, k) && typeof offs[k] === 'number') {
          chk.checked.push(k);
          if ((offs[k] >>> 0) === (liveSyms[k] >>> 0)) chk.matches.push(k);
          else chk.mismatches.push({ field: k, image: hex0(offs[k]), live: hex0(liveSyms[k]) });
        }
      }
      verdict.live_kallsyms_check = chk;
    }
    return verdict;
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    let uinfo = null;
    if (uimageInfo) {
      uinfo = Object.assign({}, uimageInfo);
      delete uinfo.raw_kernel;
    }
    const errv = {
      origin, container, role, raw_kernel_size: raw.length, raw_kernel_sha256: key,
      raw_kernel_md5: md5(raw), kernel_info: detectKernelVersion(raw),
      error: `analise de simbolos/offsets falhou: ${msg}`,
      analysis: {
        offsets: {}, superroot: { grsec_block: 'TODO', grsec_lock: 'TODO', flags: {} }, evidence: {},
        todos: [{ field: '*', why: msg }],
      },
    };
    if (uinfo) errv.uimage = uinfo;
    return errv;
  }
}

export async function scanBlobForUimages(dataInput, { origin = 'blob', role = null, log = () => {}, maxCandidates = 8, decompressXz = null } = {}) {
  const data = asBytes(dataInput);
  const rep = {
    source: origin, format: 'raw blob/particao', sections: [], kernels: [], warnings: [],
    uimage_scan: { magic_hits: 0, crc_valid: 0, rejected: [] },
  };
  const hits = [];
  let i = 0;
  while (true) {
    i = findBytes(data, UIMAGE_MAGIC, i);
    if (i < 0) break;
    hits.push(i);
    if (hits.length >= 128) break;
    i += 1;
  }
  rep.uimage_scan.magic_hits = hits.length;
  const seen = new Set();
  for (const off of hits) {
    try {
      if (off + 64 > data.length) continue;
      const hdr = data.subarray(off, off + 64);
      const usize = be32(hdr, 12);
      if (usize === 0 || usize > data.length) throw new Error('tamanho invalido');
      const uiBlob = data.subarray(off, off + 64 + usize);
      const ui = await parseUimage(uiBlob, { decompressXz });
      rep.uimage_scan.crc_valid++;
      const raw = ui.raw_kernel;
      delete ui.raw_kernel;
      const key = sha256(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      if (rep.kernels.length >= maxCandidates) break;
      const v = await analyzeKernelBlob(raw, {
        origin: `${origin}+${hex0(off)}`, role, container: 'uImage(em blob)', uimageInfo: ui, log, decompressXz,
      });
      v.uimage = v.uimage || {};
      v.uimage.offset = hex0(off);
      rep.kernels.push(v);
    } catch (e) {
      if (rep.uimage_scan.rejected.length < 20) {
        rep.uimage_scan.rejected.push({ offset: hex0(off), reason: e && e.message ? e.message : String(e) });
      }
    }
  }
  if (!rep.kernels.length) rep.warnings.push('nenhum uImage valido (CRC32 cabecalho+dados) no blob');
  return rep;
}

export async function analyzeBlobRecursive(dataInput, { origin = 'blob', role = null, context = null, log = () => {}, depth = 0, liveSyms = null, decompressXz = null } = {}) {
  const data = asBytes(dataInput);
  if (depth > 3) return { source: origin, format: 'limite de recursao', kernels: [], warnings: [] };
  if (data.length >= 16 && latin1Decode(data.subarray(8, 16)) === 'imgARMcC') {
    return parseAimage(data, { source: origin, role, context, log, liveSyms, decompressXz });
  }
  if (data.length >= 4 && data[0] === 0x27 && data[1] === 0x05 && data[2] === 0x19 && data[3] === 0x56) {
    const rep = { source: origin, format: 'uImage', sections: [], kernels: [], warnings: [] };
    try {
      const ui = await parseUimage(data, { decompressXz });
      const raw = ui.raw_kernel;
      delete ui.raw_kernel;
      const v = await analyzeKernelBlob(raw, { origin, role, container: 'uImage', uimageInfo: ui, log, liveSyms, decompressXz });
      rep.kernels.push(v);
    } catch (e) { rep.warnings.push(`uImage rejeitado: ${e && e.message ? e.message : e}`); }
    return rep;
  }
  if (data.length >= 4 && data[0] === 0x7f && data[1] === 0x45 && data[2] === 0x4c && data[3] === 0x46) {
    const v = await analyzeKernelBlob(data, { origin, role, container: 'ELF', log, liveSyms, decompressXz });
    return { source: origin, format: 'ELF', sections: [], kernels: [v], warnings: [] };
  }
  if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) {
    try {
      const raw = new Uint8Array(gunzipSync(data));
      const v = await analyzeKernelBlob(raw, { origin, role, container: 'gzip', log, liveSyms, decompressXz });
      return { source: origin, format: 'gzip', sections: [], kernels: [v], warnings: [] };
    } catch (e) {
      return { source: origin, format: 'gzip', sections: [], kernels: [], warnings: [`gzip falhou: ${e && e.message ? e.message : e}`] };
    }
  }
  if (data.length >= 0x30 && u32le(data, 0x24) === 0x016f2818) {
    const zh = parseZImageHeader(data);
    let cursor = 0, picked = null;
    const gz = Uint8Array.from([0x1f, 0x8b, 0x08]);
    for (let tries = 0; tries < 32; tries++) {
      const gi = findBytes(data, gz, cursor);
      if (gi < 0) break;
      cursor = gi + 1;
      if (data.length - gi > 64 * 1024 * 1024) continue;
      try {
        const raw = new Uint8Array(gunzipSync(data.subarray(gi)));
        if (raw.length >= 512 && (findBytes(raw, utf8Encode('Linux version'), 0, Math.min(raw.length, 4 * 1024 * 1024)) >= 0 || (raw[0] === 0x7f && raw[1] === 0x45) || (raw[0] === 0x27 && raw[1] === 0x05))) {
          picked = { offset: gi, raw };
          break;
        }
      } catch { /* tenta proximo */ }
    }
    if (picked) {
      const v = await analyzeKernelBlob(picked.raw, { origin, role, container: 'zImage', log, liveSyms, decompressXz });
      return {
        source: origin, format: 'zImage', sections: [], warnings: [],
        metadata: { zimage: { magic: '0x016f2818', start: zh.start, end: zh.end, gzip_offset: hex0(picked.offset), raw_kernel_size: picked.raw.length } },
        kernels: [v],
      };
    }
    return { source: origin, format: 'zImage', sections: [], kernels: [], warnings: ['zImage sem gzip de kernel valido'] };
  }
  const isXz = data.length >= 6 && data[0] === 0xfd && data[1] === 0x37 && data[2] === 0x7a && data[3] === 0x58 && data[4] === 0x5a && data[5] === 0x00;
  if (isXz || data[0] === 0x5d) {
    try {
      let raw;
      if (isXz) raw = await xzDecompressAsync(data, decompressXz);
      else {
        try { raw = lzmaDecompressSync(data); }
        catch { raw = await xzDecompressAsync(data, decompressXz); }
      }
      const v = await analyzeKernelBlob(raw, { origin, role, container: 'lzma/xz', log, liveSyms, decompressXz });
      return { source: origin, format: 'lzma/xz', sections: [], kernels: [v], warnings: [] };
    } catch (e) {
      return { source: origin, format: 'lzma/xz', sections: [], kernels: [], warnings: [`lzma/xz falhou: ${e && e.message ? e.message : e}`] };
    }
  }
  if (data.length >= 4 && data[0] === 0x68 && data[1] === 0x73 && data[2] === 0x71 && data[3] === 0x73) {
    return {
      source: origin, format: 'squashfs', sections: [], kernels: [], warnings: [],
      steps: ['squashfs: extracao best-effort no Studio PC via pcAnalyze/unsquashfs; passe kernels extraidos como --kernel/arquivo local'],
    };
  }
  if (data.length >= 4 && data[0] === 0x55 && data[1] === 0x42 && data[2] === 0x49 && data[3] === 0x23) {
    return {
      source: origin, format: 'UBI', sections: [], kernels: [],
      warnings: ['UBI detectado; extraia/analise as imagens (ubidump/ubireader) e passe --kernel'],
    };
  }
  if (data.length >= 4 && data[0] === 0x01 && data[1] === 0x90 && data[2] === 0x8f && data[3] === 0xe2) {
    const v = await analyzeKernelBlob(data, { origin, role, container: 'raw', log, liveSyms, decompressXz });
    return { source: origin, format: 'raw kernel', sections: [], kernels: [v], warnings: [] };
  }
  if (data.length > 2 * 1024 * 1024 && findBytes(data, utf8Encode('Linux version'), 0, Math.min(data.length, 16 * 1024 * 1024)) >= 0) {
    const v = await analyzeKernelBlob(data, { origin, role, container: 'raw', log, liveSyms, decompressXz });
    return { source: origin, format: 'raw kernel', sections: [], kernels: [v], warnings: [] };
  }
  return scanBlobForUimages(data, { origin, role, log, decompressXz });
}

// ---------------- update.roku (AES-128-CBC -> TAR -> manifest/AImage/uImage) ----------------
export function parseManifestText(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput : latin1Decode(asBytes(rawInput));
  const info = {};
  for (const rawLine of text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85]/)) {
    const line = rawLine.replace(/\r/g, '');
    const m = /^([A-Za-z0-9_/()\-\.]+)=(.*)$/.exec(line);
    if (!m) continue;
    const k = m[1], v = m[2];
    if (k.toLowerCase() === 'additional_data') { info[k] = v.slice(0, 64); break; }
    let printable = true;
    for (let i = 0; i < v.length; i++) {
      const c = v.charCodeAt(i);
      if (!((c >= 32 && c < 127) || c === 9)) { printable = false; break; }
    }
    if (printable) info[k] = v;
  }
  return info;
}

function tarCstr(buf, off, len) {
  let end = off;
  const stop = Math.min(buf.length, off + len);
  while (end < stop && buf[end] !== 0) end++;
  return latin1Decode(buf.subarray(off, end));
}

function parseTarNumber(buf, off, len) {
  // base-256 ou octal; tar normal usa octal NUL/espaco
  if (buf[off] & 0x80) {
    let n = 0;
    for (let i = 1; i < len; i++) n = n * 256 + buf[off + i];
    return n;
  }
  const s = tarCstr(buf, off, len).trim();
  if (!s) return 0;
  const n = parseInt(s, 8);
  return Number.isFinite(n) ? n : 0;
}

function* iterTarMembers(data) {
  let off = 0;
  let longName = null;
  let guard = 0;
  while (off + 512 <= data.length && guard++ < 100000) {
    const hdr = data.subarray(off, off + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) if (hdr[i] !== 0) { allZero = false; break; }
    if (allZero) break;
    let name = tarCstr(hdr, 0, 100);
    const prefix = tarCstr(hdr, 345, 155);
    if (prefix) name = prefix + '/' + name;
    const size = parseTarNumber(hdr, 124, 12);
    const type = hdr[156];
    const dataOff = off + 512;
    const padded = Math.ceil(size / 512) * 512;
    if (type === 0x4c) { // GNU longname
      longName = latin1Decode(data.subarray(dataOff, dataOff + size)).replace(/\0+$/, '');
      off = dataOff + padded;
      continue;
    }
    const isFile = type === 0 || type === 48 || type === 0; // REGTYPE/AREGTYPE
    const rec = { name: longName || name, size, tar_offset: off, tar_data_offset: dataOff, _isFile: isFile };
    longName = null;
    off = dataOff + padded;
    yield rec;
  }
}

export async function inspectTarUpdate(dataInput, { tarName = 'update.roku', log = () => {}, decompressXz = null } = {}) {
  const data = asBytes(dataInput);
  const report = {
    source: tarName, format: 'TAR (update.roku)', manifest: {}, members: [], images: [], kernels: [], warnings: [], metadata: {},
  };
  let manifest = {};
  for (const m of iterTarMembers(data)) {
    if (!m._isFile) continue;
    const rec = { name: m.name, size: m.size, tar_offset: m.tar_offset, tar_data_offset: m.tar_data_offset };
    report.members.push(rec);
    const headLimit = Math.min(4096, m.size);
    const head = data.subarray(m.tar_data_offset, m.tar_data_offset + headLimit);
    const looksManifest = m.name === 'manifest' || (m.size < 4096 && latin1Decode(head).includes('manifest_id='));
    if (looksManifest) {
      const raw = m.size < 64 * 1024 ? data.subarray(m.tar_data_offset, m.tar_data_offset + m.size) : new Uint8Array(0);
      rec.sha256 = sha256(raw);
      manifest = parseManifestText(raw);
      report.manifest = manifest;
      const fullText = latin1Decode(raw);
      const cut = fullText.split('additional_data=')[0];
      report.manifest_text = cut.replace(/[^\x00-\x7f]/g, '?');
      continue;
    }
    const memberData = data.subarray(m.tar_data_offset, m.tar_data_offset + m.size);
    rec.sha256 = sha256(memberData);
    const isElf = head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46;
    const isUi = head.length >= 4 && head[0] === 0x27 && head[1] === 0x05 && head[2] === 0x19 && head[3] === 0x56;
    const isGz = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
    const isAi = head.length >= 16 && latin1Decode(head.subarray(8, 16)) === 'imgARMcC';
    if (isElf || isUi || isGz || isAi) {
      if (memberData.length > 128 * 1024 * 1024) {
        report.warnings.push(`membro ${m.name} grande demais (${memberData.length} B) para carregar`);
        continue;
      }
      const ch = await analyzeBlobRecursive(memberData, { origin: `${tarName}:${m.name}`, role: null, log, decompressXz });
      rec.analysis_format = ch.format;
      rec.sections = ch.sections || [];
      rec.warnings = ch.warnings || [];
      report.images.push({
        member: m.name, format: ch.format, sections: ch.sections || [], metadata: ch.metadata || {}, warnings: ch.warnings || [],
      });
      for (const k of ch.kernels || []) {
        k.member = m.name;
        report.kernels.push(k);
      }
    } else if (m.name.endsWith('.tar')) {
      rec.note = 'TAR aninhado (plugins); ignorado para kernel';
    } else if (isAi) {
      // ja tratado
    } else {
      rec.note = `membro sem kernel/container reconhecido (head=${toHex(head.subarray(0, 16))})`;
    }
  }
  const normMember = (s) => String(s || '').replace(/^.*[\\/]/, '').replace(/^\.\//, '').replace(/^\/+/, '');
  const mainMember = normMember(manifest['/dev/mtd2']);
  let rescueMember = null;
  for (const [k, v] of Object.entries(manifest)) {
    if (k.startsWith('/dev/') && k.includes('Rescue') && typeof v === 'string') rescueMember = normMember(v);
  }
  report.main_member = mainMember;
  report.rescue_member = rescueMember;
  for (const k of report.kernels) {
    const mem = normMember(k.member);
    if (mem && mem === mainMember && k.role == null) k.role = 'main';
    else if (mem && mem === rescueMember && k.role == null) k.role = 'rescue';
  }
  const buildIds = new Set();
  const buildInfos = [];
  for (const im of report.images) {
    const md = im.metadata || {};
    for (const bid of md.build_ids || []) buildIds.add(bid);
    if (md.build_info) {
      buildInfos.push(md.build_info);
      if (md.build_info.id) buildIds.add(md.build_info.id);
    }
  }
  for (const k of report.kernels) {
    for (const bid of (k.kernel_info && k.kernel_info.build_ids) || []) buildIds.add(bid);
    const md = k.aimage_metadata || {};
    for (const bid of md.build_ids || []) buildIds.add(bid);
    if (md.build_info) buildInfos.push(md.build_info);
  }
  if (manifest.update_name) {
    const mm = /([A-Z0-9]{3}\.[0-9A-F]{8,}[A-Z])/.exec(String(manifest.update_name));
    if (mm) buildIds.add(mm[1]);
  }
  const sortedIds = Array.from(buildIds).sort();
  report.metadata.build_ids = sortedIds;
  if (buildInfos.length) report.metadata.build_info = buildInfos[0];
  if (sortedIds.length) report.metadata.build_info_id = sortedIds.find((x) => x.startsWith('DDG.')) || sortedIds[0];
  const checks = {};
  for (const [k, v] of Object.entries(manifest)) {
    const m = /^sha256\(([^)]+)\)$/.exec(k);
    if (!m) continue;
    const target = manifest[m[1]] || manifest[m[1].replace('/dev/', '/dev/mtd_')];
    checks[m[1]] = { expected: v, file: target };
  }
  for (const c of Object.values(checks)) {
    const t = String(c.file || '').replace(/^[.\/]+/, '');
    for (const mem of report.members) {
      if (mem.name === t) { c.actual = mem.sha256; c.match = mem.sha256 === c.expected; }
    }
  }
  report.manifest_checks = checks;
  return report;
}

export async function inspectUpdateRoku(dataInput, { sourceName = 'update.roku', inPlace = false, log = () => {}, decompressXz = null } = {}) {
  const data = asBytes(dataInput);
  const baseInfo = {
    path: sourceName, size: data.length, sha256: sha256(data), md5: md5(data),
    steps: [], warnings: [], kernels: [], report: null,
  };
  const head = data.subarray(0, Math.min(4096, data.length));
  const isElf = head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46;
  const isUi = head.length >= 4 && head[0] === 0x27 && head[1] === 0x05 && head[2] === 0x19 && head[3] === 0x56;
  const isGz = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  const isAi = head.length >= 16 && latin1Decode(head.subarray(8, 16)) === 'imgARMcC';
  if (isElf || isUi || isAi || isGz) {
    const rep = await analyzeBlobRecursive(data, { origin: sourceName, log, decompressXz });
    baseInfo.report = rep;
    baseInfo.kernels = rep.kernels || [];
    baseInfo.format = rep.format;
    return baseInfo;
  }
  if (looksLikeTarBytes(head)) {
    baseInfo.steps.push('TAR em claro detectado');
    const rep = await inspectTarUpdate(data, { tarName: sourceName, log, decompressXz });
    baseInfo.report = rep;
    baseInfo.kernels = rep.kernels || [];
    baseInfo.format = 'TAR';
    return baseInfo;
  }
  baseInfo.steps.push('conteudo externo nao e TAR/kernel claro; tentando AES-128-CBC (IV zero, chave publica Unixtract)');
  let dec = null;
  try {
    dec = decryptUpdateRoku(data, ROKU_UPDATE_AES_KEY, { inPlace });
  } catch (e) {
    baseInfo.warnings.push(`falha ao decriptar/extrair: ${e && e.message ? e.message : e}`);
    baseInfo.instructions = 'Se o update.roku nao for extraido automaticamente, extraia TAR/AImage/uImage (binwalk/unsquashfs/uImage) e passe o kernel como arquivo local. NUNCA faca flash/MTD/U-Boot.';
    return baseInfo;
  }
  const decInf = {
    path: sourceName, size: dec.length, sha256: sha256(dec), md5: md5(dec),
  };
  const decHead = dec.subarray(0, Math.min(4096, dec.length));
  if (looksLikeTarBytes(decHead)) {
    const rep = await inspectTarUpdate(dec, { tarName: sourceName, log, decompressXz });
    const mainMem = rep.main_member || (rep.kernels.find((k) => k.role === 'main') || {}).member || null;
    const rescueMem = rep.rescue_member || (rep.kernels.find((k) => k.role === 'rescue') || {}).member || null;
    const checksOk = Object.values(rep.manifest_checks || {}).every((c) => c.match !== false);
    const steps = [
      'TAR em claro detectado',
      'AES-128-CBC decriptado com chave publica Unixtract (IV zero, PKCS7) para TAR',
    ];
    if (mainMem || rescueMem) {
      const parts = ['manifest'];
      if (mainMem) parts.push(`${mainMem} (main)`);
      if (rescueMem) parts.push(`${rescueMem} (rescue)`);
      steps.push(`TAR contem ${parts.join(' + ')}${checksOk ? '; hashes conferem com o manifest' : ''}`);
    }
    const info = {
      path: sourceName,
      size: dec.length, sha256: decInf.sha256, md5: decInf.md5,
      steps, warnings: rep.warnings || [],
      kernels: rep.kernels || [], report: rep,
      format: 'AES-128-CBC/IV-zero/PKCS7 -> TAR (analisado via TAR decriptado)',
      original_outer: {
        path: sourceName, size: data.length, sha256: baseInfo.sha256, md5: baseInfo.md5,
        outer_format: 'AES-128-CBC, IV zero, PKCS7; chave publica Unixtract 2A54A530E009A3DC03FBC35E23A2C10D',
        decrypted_tar_size: dec.length, decrypted_tar_sha256: decInf.sha256,
      },
    };
    void mainMem; void rescueMem;
    return info;
  }
  const rep = await analyzeBlobRecursive(dec, { origin: sourceName, log, decompressXz });
  baseInfo.report = rep;
  baseInfo.kernels = rep.kernels || [];
  baseInfo.base_steps = baseInfo.steps.slice();
  baseInfo.steps.push('AES-128-CBC decriptado');
  baseInfo.format = 'AES/' + String(rep.format);
  baseInfo.decrypted_tar_size = dec.length;
  baseInfo.decrypted_tar_sha256 = decInf.sha256;
  return baseInfo;
}

// ---------------- alvos novos / comparacao com kernels.json ----------------
export function compareWithKnown(candidate, known) {
  if (!known) return null;
  const offs = (candidate.analysis && candidate.analysis.offsets) || {};
  const sr = (candidate.analysis && candidate.analysis.superroot) || {};
  const out = [];
  const fields = ['_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rq_curr', 'rq_idle',
    'task_fs', 'task_nsproxy', 'task_real_cred', 'task_cred', 'fs_root', 'mnt_namespace_root', 'rb_erase',
    'current_chrooted', 'page_offset', 'task_size', 'thread_size',
    'ghost_buf', 'init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops'];
  const v2fields = new Set(OFFSET_FIELDS_V2);
  for (const t of known.targets || []) {
    const ko = t.offsets || {}, ks = t.superroot || {};
    const matches = [], mismatches = [], missing = [];
    for (const k of fields) {
      let a = offs[k] === undefined ? 'TODO' : offs[k];
      let b = ko[k];
      if (typeof a === 'number') a = hex0(a);
      if (typeof b === 'number') b = hex0(b);
      if (v2fields.has(k) && b === undefined) continue;
      if (typeof a !== 'string' || a === 'TODO') missing.push(k);
      else if (String(a).toLowerCase() === String(b).toLowerCase()) matches.push(k);
      else mismatches.push({ field: k, generated: String(a), known: String(b) });
    }
    const srMatches = [], srMismatches = [];
    for (const k of ['grsec_block', 'grsec_lock']) {
      let a = sr[k] === undefined ? 'TODO' : sr[k];
      const b = ks[k];
      if (typeof a === 'number') a = hex0(a);
      if (String(a).toLowerCase() === String(b).toLowerCase()) srMatches.push(k);
      else srMismatches.push({ field: k, generated: String(a), known: String(b) });
    }
    const kflags = ks.flags || {}, gflags = sr.flags || {};
    for (const [f, expected] of Object.entries(kflags)) {
      let got = gflags[f];
      if (typeof got === 'number') got = hex0(got);
      if (got === undefined) srMismatches.push({ field: 'flags.' + f, generated: null, known: expected });
      else if (String(got).toLowerCase() !== String(expected).toLowerCase()) srMismatches.push({ field: 'flags.' + f, generated: got, known: expected });
      else srMatches.push('flags.' + f);
    }
    out.push({
      known_target: t.id, offsets_matches: matches, offsets_mismatches: mismatches, offsets_missing: missing,
      superroot_matches: srMatches, superroot_mismatches: srMismatches,
      exact_match: !mismatches.length && !missing.length && !srMismatches.length,
    });
  }
  return out;
}

function isLegacyH536xTargetLocal(id, build, kernel) {
  return id === 'h536x-15.0.4.5537' && kernel === '4.9.118' && String(build || '').includes('04E05537A');
}

const H536X_MODEL_IDS = ['H536X', 'PTV24G5YR2CP'];
const H536X_MODEL_NUMBERS = ['H536X'];
const H536X_MODEL_NAMES = ['PTV24G5YR2CP'];
const H536X_HW_MODELS = ['H000X'];
const GENERIC = new Set(['', '?', 'TODO', 'UNKNOWN', 'UNKNOWNMODEL', 'GENERIC', 'ROKU', 'TV', 'NONE', 'N/A', 'NA']);
function deriveList(raw) {
  const list = [];
  const add = (v) => {
    const s = String(v ?? '').trim().toUpperCase();
    if (s && !GENERIC.has(s) && s !== 'MODELO') list.push(s);
  };
  if (Array.isArray(raw)) for (const x of raw) add(x);
  else if (typeof raw === 'string') for (const x of raw.split(/[,/\s]+/)) add(x);
  return [...new Set(list)];
}
function deriveModelMeta(model, opts = {}) {
  const tokens = model && model !== 'TODO'
    ? String(model).toUpperCase().split(/[^A-Z0-9._-]+/).filter((x) => x && !GENERIC.has(x))
    : [];
  const modelIds = deriveList(opts.model_ids ?? opts.modelIds);
  const knownH536x = tokens.includes('H536X') || tokens.includes('PTV24G5YR2CP') ||
    modelIds.includes('H536X') || modelIds.includes('PTV24G5YR2CP');
  const modelNumbers = deriveList(opts.model_numbers ?? opts.modelNumbers ?? (knownH536x ? H536X_MODEL_NUMBERS : []));
  const modelNames = deriveList(opts.model_names ?? opts.modelNames ?? (knownH536x ? H536X_MODEL_NAMES : []));
  const hwModels = deriveList(opts.hw_models ?? opts.hwModels ?? (knownH536x ? H536X_HW_MODELS : []));
  let ids = modelIds;
  if (!ids.length) {
    if (knownH536x) ids = H536X_MODEL_IDS.slice();
    else if (modelNumbers.length && modelNames.length) ids = [...modelNumbers, ...modelNames];
    else ids = tokens;
  }
  return { model_ids: [...new Set(ids)], model_numbers: modelNumbers, model_names: modelNames, hw_models: hwModels };
}

export function makeTargetEntry(candidate, opts = {}, index = 0) {
  void index;
  const info = candidate.kernel_info || {};
  const ana = candidate.analysis || {};
  const offs = ana.offsets || {};
  const sr = ana.superroot || {};
  let build = opts.build || candidate.member || '';
  let suffix = '';
  if (build && build.includes('.')) suffix = build.slice(build.indexOf('.') + 1);
  const bids = info.build_ids || [];
  if (!build && bids.length) build = bids[0];
  if (!build) build = 'TODO';
  const osver = opts.os_version || 'TODO (nao esta em claro no update/MTD; confirmar na TV)';
  const model = opts.model || 'TODO';
  let tid = opts.target_id;
  if (!tid) {
    const safeModel = String(model).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const safeBuild = String(build).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '');
    tid = `${safeModel && model !== 'TODO' ? safeModel : 'novo-alvo'}-${safeBuild}`;
  }
  const kernelVer = info.version || 'TODO';
  let glv = opts.ghostlock_version === undefined || opts.ghostlock_version === null ? null : Number(opts.ghostlock_version);
  if (glv === null) glv = isLegacyH536xTargetLocal(tid, build, kernelVer) ? 1 : 2;
  if (glv !== 1 && glv !== 2) throw new Error(`ghostlock_version invalido: ${opts.ghostlock_version}`);
  const legacyTarget = isLegacyH536xTargetLocal(tid, build, kernelVer);
  if (glv === 1 && !legacyTarget) throw new Error('ghostlock_version=1 somente para h536x-15.0.4.5537/4.9.118/04E05537A');
  if (glv === 2 && legacyTarget) throw new Error('GhostLock v2 proibido no alvo legacy h536x-15.0.4.5537');
  const normOffs = {};
  const offsetKeys = glv === 1 ? OFFSET_FIELDS_V1 : OFFSET_FIELDS;
  for (const k of offsetKeys) {
    let v = offs[k] === undefined ? 'TODO' : offs[k];
    if (typeof v === 'number') v = hex0(v);
    normOffs[k] = v;
  }
  const normFlags = {};
  for (const [k, v] of Object.entries(sr.flags || {})) normFlags[k] = typeof v === 'number' ? hex0(v) : String(v);
  let grsecBlock = sr.grsec_block === undefined ? 'TODO' : sr.grsec_block;
  let grsecLock = sr.grsec_lock === undefined ? 'TODO' : sr.grsec_lock;
  if (typeof grsecBlock === 'number') grsecBlock = hex0(grsecBlock);
  if (typeof grsecLock === 'number') grsecLock = hex0(grsecLock);
  const modelMeta = deriveModelMeta(model, opts);
  const entry = {
    id: tid,
    ghostlock_version: glv,
    model,
    model_ids: modelMeta.model_ids,
    model_numbers: modelMeta.model_numbers,
    model_names: modelMeta.model_names,
    hw_models: modelMeta.hw_models,
    os: osver,
    build,
    build_suffix: opts.build_suffix || suffix,
    kernel: kernelVer,
    arch: opts.arch || 'armv7',
    kimage: opts.kimage || `TODO: validar KASLR na TV (imagem estatica base=${candidate.base === undefined ? 'TODO' : candidate.base}; _stext=${normOffs._stext === undefined ? 'TODO' : normOffs._stext})`,
    verified: Array.isArray(opts.verified) ? opts.verified.slice() : [],
    offsets: normOffs,
    superroot: {
      method: sr.method || 'ghostlock-u32-write',
      grsec_block: grsecBlock,
      grsec_lock: grsecLock,
      apply: APPLY_FLAGS.slice(),
      flags: normFlags,
      left_enabled: LEFT_ENABLED.slice(),
      verified: Array.isArray(opts.superroot_verified) ? opts.superroot_verified.slice() : [],
      lock_optional: !!opts.lock_optional,
      note: opts.superroot_note || 'offsets/flags derivados estaticamente por tools/fallback_kernel.py; NAO testados na TV. Validar read/root/chroot-escape/superroot em docs/PORTING.md e docs/SUPERROOT.md antes de considerar o alvo verificado.',
    },
  };
  if (!entry.verified.length) { entry._draft = true; entry._unverified = true; }
  const bi = (candidate.kernel_info && candidate.kernel_info.build_info) || (candidate.aimage_metadata && candidate.aimage_metadata.build_info);
  if (bi) entry.build_info_image = bi;
  if (ana.todos && ana.todos.length) entry._todos = ana.todos;
  return entry;
}

export function writePortOutputs({ candidates = [], inputsReport = [], summary = null, opts = {}, knownKernels = null, knownKernelsPath = null, generatedAt = null, date = null } = {}) {
  const uniq = [];
  const bySha = {};
  for (const c of candidates) {
    const sha = c.raw_kernel_sha256;
    if (sha && bySha[sha]) {
      const ex = bySha[sha];
      ex.also_origins = ex.also_origins || [];
      ex.also_origins.push(c.origin);
      continue;
    }
    if (sha) bySha[sha] = c;
    uniq.push(c);
  }
  let main = uniq.find((c) => c.role === 'main') || null;
  if (!main) main = uniq.find((c) => c.analysis && c.analysis.offsets && c.analysis.offsets.init_cred !== 'TODO' && c.analysis.offsets.init_cred !== undefined) || null;
  if (!main && uniq.length) main = uniq[0];
  const targets = main ? [makeTargetEntry(main, opts, 0)] : [];
  const today = date || new Date().toISOString().slice(0, 10);
  const generated = { schema: 1, updated: today, targets };
  const nowStr = generatedAt || new Date().toISOString().slice(0, 19).replace('T', ' ');
  const report = {
    tool: 'tools/fallback_kernel.py',
    generated_at: nowStr,
    host_collection: null,
    inputs: inputsReport,
    candidates: [],
    generated_targets: targets.map((t) => t.id),
    known_kernels_compare: [],
    notes: [
      'Derivacao estaticamente por kallsyms embutido + disassembly Thumb-2 + ctl_table.',
      'Um alvo gerado NUNCA e verificado na TV por este script; _draft/_unverified=true.',
    ],
  };
  if (summary) {
    report.host_collection = {
      host: summary.host, port: summary.port, banner: summary.banner, time: summary.time || summary.ts,
      files: Object.fromEntries(Object.entries(summary.files || {}).map(([p, f]) => [p, f && f.error ? { error: f.error } : { bytes: f?.bytes ?? f?.size ?? 0, md5: f?.md5 || '' }])),
      exec_summary: Object.fromEntries(Object.entries(summary.exec || {}).map(([k, v]) => [k, { rc: v.rc, error: v.error }])),
      kallsyms_symbols: summary.kallsyms_symbols || {},
      mtd_dumps: summary.mtd_dumps || [],
      mtd_scans: summary.mtd_scans || [],
    };
  }
  for (const c of uniq) {
    const cr = {};
    for (const [k, v] of Object.entries(c)) if (k !== 'analysis' && k !== 'kallsyms') cr[k] = v;
    cr.kallsyms = c.kallsyms;
    cr.analysis = c.analysis;
    cr.known_compare = compareWithKnown(c, knownKernels);
    report.candidates.push(cr);
  }
  if (main) report.known_kernels_compare = compareWithKnown(main, knownKernels) || [];
  if (knownKernels) report.known_kernels_file = knownKernelsPath || 'kernels.json';
  report.warnings = [];
  if (!main) report.warnings.push('nenhum candidato de kernel encontrado/analisado');
  else if (opts.target_id && uniq.some((c) => c.role === 'rescue')) report.warnings.push('alvo principal gerado so para o kernel main; rescue fica no relatorio');
  return { generated, report };
}

// ---------------- STREAMING (puro para CLI/dump local) ----------------
export function inspectLocalBlobSyncHashes(input) {
  const data = asBytes(input);
  return { size: data.length, md5: md5(data), sha256: sha256(data) };
}

// ---------------- scan MTD inteligente via uid501 READCHUNK (somente leitura) ----------------
async function readU501Chunks(client, path, off, n, chunkSize, signal = null) {
  const parts = [];
  let got = 0;
  while (got < n) {
    if (signal && signal.aborted) throw new Error('cancelado');
    const want = Math.min(chunkSize, n - got);
    const d = await client.readchunk(path, off + got, want);
    if (!d || !d.length) break;
    parts.push(d);
    got += d.length;
    if (d.length < want) break;
  }
  return parts.length === 1 ? parts[0] : concatBytes(parts);
}

function mtdPartsFromSummary(summary) {
  const parts = {}, byName = {};
  let text = '';
  if (summary && summary.exec && summary.exec.proc_mtd && typeof summary.exec.proc_mtd.out === 'string') text = summary.exec.proc_mtd.out;
  else if (summary && summary.files && summary.files['/proc/mtd'] && typeof summary.files['/proc/mtd'].text === 'string') text = summary.files['/proc/mtd'].text;
  if (text) {
    for (const rawLine of text.split(/\r?\n/)) {
      const m = /^(mtd\d+):\s+([0-9a-fA-F]+)\s+([0-9a-fA-F]+)\s+"([^"]+)"/.exec(rawLine.trim());
      if (m) {
        parts[m[1]] = { size: parseInt(m[2], 16), name: m[4] };
        byName[m[4]] = m[1];
      }
    }
  }
  if (!Object.keys(parts).length && summary && Array.isArray(summary.mtd)) {
    for (const m of summary.mtd) {
      if (!m || !m.dev) continue;
      parts[m.dev] = { size: Number(m.size) || 0, name: m.name || m.dev };
      if (!hasOwn(byName, parts[m.dev].name)) byName[parts[m.dev].name] = m.dev;
    }
  }
  return { parts, byName };
}

/**
 * Porte de scan_mtd_kernel: le somente cabecalhos de secao + payload da secao uImage (kind=0x18)
 * via READCHUNK read-only; se nao for AImage faz varredura streaming validando CRC32.
 */
export async function scanMtdKernel(client, summary, names, {
  chunkSize = 4 * 1024 * 1024, maxBytes = 0, onProgress = () => {}, signal = null,
  log = () => {}, liveSyms = null, decompressXz = null,
} = {}) {
  const chunk = Math.max(1, Math.min(8 * 1024 * 1024, Number(chunkSize) || 4 * 1024 * 1024));
  const { parts, byName } = mtdPartsFromSummary(summary);
  const results = [];
  for (const want of names || []) {
    const dev = hasOwn(parts, want) ? want : (byName[want] || byName[String(want)] || null);
    if (!dev) { log(`[mtd ] nao existe: ${want}`); continue; }
    const name = parts[dev].name;
    const size = parts[dev].size;
    const limit = maxBytes ? Math.min(size, maxBytes) : size;
    const path = '/dev/mtdblock_' + name;
    const t0 = Date.now();
    let bytesRead = 0;
    const info = {
      dev, name, path, size, limit, method: 'u501-READCHUNK read-only', sections: [], kernels: [], warnings: [],
      role: name.toLowerCase() === 'firmware' ? 'main' : (name.toLowerCase() === 'rescue' ? 'rescue' : null),
    };
    try {
      const st = await client.stat(path);
      info.stat = st && st.raw ? st.raw : st;
      const head = await readU501Chunks(client, path, 0, Math.min(256, limit), chunk, signal);
      bytesRead += head.length;
      if (head.length >= 256 && latin1Decode(head.subarray(8, 16)) === 'imgARMcC') {
        log(`[mtd ] ${name}: AImage detectado; lendo cabecalhos/secoes via uid501`);
        let off = 0, idx = 0;
        while (off + 256 <= limit) {
          if (signal && signal.aborted) throw new Error('cancelado');
          const hdr = await readU501Chunks(client, path, off, 256, chunk, signal);
          bytesRead += hdr.length;
          if (hdr.length < 256 || latin1Decode(hdr.subarray(8, 16)) !== 'imgARMcC') break;
          const f = [];
          for (let i = 0; i < 15; i++) f.push(u32le(hdr, i * 4));
          const release = f[4], platform = f[5], kind = f[6], length = f[7], dlen = f[8], start = f[9];
          const flags = f[12], ts = f[13];
          const sec = {
            index: idx, offset: hex0(off), kind: hex0(kind), type: AIMAGE_TYPES[kind] || 'unknown',
            length: hex0(length), data_length: hex0(dlen), start: hex0(start), flags: hex0(flags),
            encryption_field: (flags >> 6) & 7, timestamp: ts, time_utc: utcFromTs(ts),
            release_id: hex0(release), platform_id: hex0(platform),
          };
          if (length < 256 || off + length > limit || start < 0 || start >= length) {
            info.warnings.push(`secao invalida em ${hex0(off)}`);
            break;
          }
          info.sections.push(sec);
          if (kind === 24) {
            const plen = length - start;
            log(`[mtd ] ${name} secao ${idx} kind=0x18 uImage em ${hex0(off + start)} (${plen} B); READCHUNK kernel...`);
            const payload = await readU501Chunks(client, path, off + start, plen, chunk, signal);
            bytesRead += payload.length;
            sec.payload_sha256 = sha256(payload);
            try {
              const ui = await parseUimage(payload, { decompressXz });
              const raw = ui.raw_kernel;
              delete ui.raw_kernel;
              const ls = info.role === 'main' ? liveSyms : null;
              const v = await analyzeKernelBlob(raw, {
                origin: `${path}:${name}+${hex0(off + start)}`, role: info.role,
                container: 'MTD AImage/uImage', uimageInfo: ui, log, liveSyms: ls, decompressXz,
              });
              v.partition = name;
              info.kernels.push(v);
              log(`[mtd ] kernel uImage OK: compressed=${ui.compression} raw=${raw.length} sha256=${String(v.raw_kernel_sha256 || '').slice(0, 16)}`);
            } catch (e) {
              info.warnings.push(`uImage da secao ${idx} rejeitado: ${e && e.message ? e.message : e}`);
            }
          }
          off += length;
          idx++;
          onProgress({ name, phase: 'section', idx, off, limit, bytesRead, percent: limit ? Math.min(100, (bytesRead / limit) * 100) : 0 });
        }
        log(`[mtd ] ${name}: ${info.sections.length} secoes, ${info.kernels.length} kernel(s), ${bytesRead} bytes lidos via uid501 em ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      } else {
        log(`[mtd ] ${name}: sem AImage; varrendo uImages validos (limite ${limit} B)`);
        const overlap = 64;
        let buf = new Uint8Array(0);
        let baseOff = 0;
        const processed = new Set();
        while (baseOff < limit) {
          if (signal && signal.aborted) throw new Error('cancelado');
          const n = Math.min(chunk, limit - baseOff);
          const cdata = await readU501Chunks(client, path, baseOff, n, chunk, signal);
          if (!cdata.length) break;
          bytesRead += cdata.length;
          const data = concatBytes([buf, cdata]);
          const dataBase = baseOff - buf.length;
          let i = 0;
          while (true) {
            i = findBytes(data, UIMAGE_MAGIC, i);
            if (i < 0) break;
            const absOff = dataBase + i;
            i++;
            if (processed.has(absOff)) continue;
            processed.add(absOff);
            try {
              const hdr = await readU501Chunks(client, path, absOff, 64, chunk, signal);
              bytesRead += hdr.length;
              if (hdr.length < 64) continue;
              const usize = be32(hdr, 12);
              if (usize === 0 || usize > 64 * 1024 * 1024 || absOff + 64 + usize > size) throw new Error('tamanho invalido');
              const hb = hdr.slice();
              hb[4] = 0; hb[5] = 0; hb[6] = 0; hb[7] = 0;
              if (crc32(hb) !== be32(hdr, 4)) throw new Error('header CRC invalido');
              const payload = await readU501Chunks(client, path, absOff + 64, usize, chunk, signal);
              bytesRead += payload.length;
              const ui = await parseUimage(concatBytes([hdr, payload]), { decompressXz });
              const raw = ui.raw_kernel;
              delete ui.raw_kernel;
              const ls = info.role === 'main' ? liveSyms : null;
              const v = await analyzeKernelBlob(raw, {
                origin: `${path}:${name}+${hex0(absOff)}`, role: info.role,
                container: 'MTD uImage scan', uimageInfo: ui, log, liveSyms: ls, decompressXz,
              });
              v.partition = name;
              ui.offset = hex0(absOff);
              info.kernels.push(v);
              log(`[mtd ] kernel uImage valido em ${hex0(absOff)} (${ui.name}) via uid501`);
            } catch (e) {
              if (info.warnings.length < 40) info.warnings.push(`uImage magic ${hex0(absOff)} rejeitado: ${e && e.message ? e.message : e}`);
            }
          }
          buf = data.length >= overlap ? data.slice(data.length - overlap) : data.slice();
          baseOff += cdata.length;
          onProgress({ name, phase: 'scan', bytesRead, limit, percent: limit ? Math.min(100, (baseOff / limit) * 100) : 0 });
        }
      }
      info.bytes_read = bytesRead;
      info.seconds = Math.round((Date.now() - t0) / 100) / 10;
      results.push(info);
      if (summary) {
        if (!Array.isArray(summary.mtd_scans)) summary.mtd_scans = [];
        summary.mtd_scans.push({
          dev, name, path, size, method: info.method, bytes_read: bytesRead, seconds: info.seconds,
          sections: info.sections,
          kernels: info.kernels.map((c) => {
            const o = {};
            for (const [k, v] of Object.entries(c)) if (k !== 'analysis' && k !== 'kallsyms') o[k] = v;
            return o;
          }),
          warnings: info.warnings,
        });
      }
    } catch (e) {
      info.error = e && e.message ? e.message : String(e);
      info.bytes_read = bytesRead;
      results.push(info);
      log(`[mtd ] erro em ${name}: ${info.error}`);
    }
  }
  return results;
}


export function parseZImageHeader(dataInput, offset = 0) {
  const data = asBytes(dataInput);
  if (offset + 0x30 > data.length) return { ok: false, error: 'zImage truncado' };
  const magic = u32le(data, offset + 0x24);
  if (magic !== 0x016f2818) return { ok: false, error: 'magic zImage ausente' };
  const start = u32le(data, offset + 0x28), end = u32le(data, offset + 0x2c);
  return { ok: true, magic: '0x016f2818', start: hex8(start), end: hex8(end), start_num: start, end_num: end };
}

export function parseSquashfsHeader(dataInput) {
  const data = asBytes(dataInput);
  if (data.length < 96 || latin1Decode(data.subarray(0, 4)) !== 'hsqs') return { ok: false };
  return {
    ok: true, magic: 'hsqs', inodes: u32le(data, 4), mkfs_time: u32le(data, 8), block_size: u32le(data, 12),
    fragments: u32le(data, 16), compression: u32le(data, 20), block_log: u16le(data, 22), flags: u16le(data, 24),
    no_ids: u16le(data, 26), major: u16le(data, 28), minor: u16le(data, 30), root_inode: u32le(data, 32),
  };
}

/** Equivalente a inspect_local_file: decide pelo magic/extensao e analisa (somente leitura em memoria). */
export async function inspectLocalFile(dataInput, { name = 'kernel.bin', log = () => {}, liveSyms = null, decompressXz = null, inPlace = false } = {}) {
  const data = asBytes(dataInput);
  const base = String(name).split(/[\\/]/).pop();
  const head = data.subarray(0, Math.min(4096, data.length));
  const isAi = head.length >= 16 && latin1Decode(head.subarray(8, 16)) === 'imgARMcC';
  const isElf = head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46;
  const isUi = head.length >= 4 && head[0] === 0x27 && head[1] === 0x05 && head[2] === 0x19 && head[3] === 0x56;
  const isGz = head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  const isXz = head.length >= 6 && head[0] === 0xfd && head[1] === 0x37 && head[2] === 0x7a && head[3] === 0x58 && head[4] === 0x5a && head[5] === 0x00;
  const isLz = head.length >= 1 && head[0] === 0x5d;
  const isSq = head.length >= 4 && latin1Decode(head.subarray(0, 4)) === 'hsqs';
  const isUbi = head.length >= 4 && latin1Decode(head.subarray(0, 4)) === 'UBI#';
  const isRawArm = head.length >= 4 && head[0] === 0x01 && head[1] === 0x90 && head[2] === 0x8f && head[3] === 0xe2;
  const isTar = looksLikeTarBytes(head);
  const isZimg = head.length >= 0x30 && u32le(head, 0x24) === 0x016f2818;
  const knownMagic = isAi || isElf || isUi || isGz || isSq || isUbi || isXz || isLz || isRawArm || isTar || isZimg;
  if (String(name).toLowerCase().endsWith('.roku') && !knownMagic) {
    const info = await inspectUpdateRoku(data, { sourceName: name, inPlace, log, decompressXz });
    return { path: name, file: base, size: data.length, sha256: sha256(data), md5: md5(data), format: info.format, report: info.report, kernels: info.kernels || [], info };
  }
  if (knownMagic || data.length <= 160 * 1024 * 1024) {
    const rep = await analyzeBlobRecursive(data, { origin: name, log, liveSyms, decompressXz });
    return { path: name, file: base, size: data.length, sha256: sha256(data), md5: md5(data), format: rep.format, report: rep, kernels: rep.kernels || [] };
  }
  const info = await inspectUpdateRoku(data, { sourceName: name, inPlace, log, decompressXz });
  return { path: name, file: base, size: data.length, sha256: sha256(data), md5: md5(data), format: info.format, report: info.report, kernels: info.kernels || [], info };
}
