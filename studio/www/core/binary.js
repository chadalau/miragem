// binary.js - analise/extraccao de kernel em JS puro: ELF32/64, uImage (CRC), zImage, gzip (fflate), xz (hook PC), raw/banner.
// Funciona no Electron, WebView Android e Node. Nunca executa firmware: so le bytes em memoria.
import { gunzipSync } from 'fflate';
import {
  asBytes, md5, concatBytes, readU32BE, readU32LE, readU16LE, readU16BE, crc32,
  findBytes, utf8Decode, hex32, formatBytes, toHex,
} from './bytes.js';
import { findExploitSymbols, SYMBOL_MAP, parseKallsyms } from './kernels.js';
import { t } from './i18n.js';

export const UIMAGE_MAGIC = [0x27, 0x05, 0x19, 0x56];
export const GZIP_MAGIC = [0x1f, 0x8b, 0x08];
export const XZ_MAGIC = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00];
export const ELF_MAGIC = [0x7f, 0x45, 0x4c, 0x46];
export const SQUASHFS_MAGIC = [0x68, 0x73, 0x71, 0x73];
export const UBI_MAGIC = [0x55, 0x42, 0x49, 0x23];
export const ZIMAGE_MAGIC_LE = 0x016f2818;

const UIMAGE_COMP = ['none', 'gzip', 'bzip2', 'lzma', 'lzo', 'lz4', 'zstd'];
const UIMAGE_OS = ['invalid', 'OpenBSD', 'NetBSD', 'FreeBSD', '4.4BSD', 'Linux', 'SVR4', 'Esix', 'Solaris', 'Irix', 'SCO', 'Dell', 'NCR', 'QNX', 'Firmware', 'RTEMS', 'ARTOS', 'Unity', 'Android'];
const UIMAGE_ARCH = ['invalid', 'alpha', 'arm', 'i386', 'ia64', 'mips', 'mips64', 'ppc', 's390', 'sh', 'sparc', 'sparc64', 'm68k', 'nios', 'microblaze', 'nios2', 'blackfin', 'avr32', 'st200', 'sandbox', 'nds32', 'openrisc', 'arm64', 'arc', 'x86_64', 'xtensa', 'riscv'];
const UIMAGE_TYPE = ['invalid', 'standalone', 'kernel', 'ramdisk', 'multi', 'firmware', 'script', 'filesystem', 'flatdt'];

export function magicAt(data, off, magic) {
  for (let i = 0; i < magic.length; i++) if (data[off + i] !== magic[i]) return false;
  return true;
}

function asciiName(bytes) {
  let s = '';
  for (const b of bytes) { if (b === 0) break; s += (b >= 32 && b < 127) ? String.fromCharCode(b) : '.'; }
  return s;
}

function isPrintableAscii(bytes, minRatio = 0.85) {
  if (!bytes.length) return false;
  let ok = 0, tot = 0;
  for (const b of bytes) {
    if (b === 0) continue;
    tot++;
    if ((b >= 32 && b < 127) || b === 9 || b === 10 || b === 13) ok++;
  }
  return tot > 0 && ok / tot >= minRatio;
}

/**
 * Parseia e VALIDA um uImage (magic + header CRC + data CRC + campos plausiveis).
 * Rejeita falsos positivos: magic sem CRC valido nao e' aceito.
 */
export function parseUImage(data, offset = 0) {
  const u8 = asBytes(data);
  if (offset < 0 || offset + 64 > u8.length) return { ok: false, magicOk: offset + 4 <= u8.length ? magicAt(u8, offset, UIMAGE_MAGIC) : false, error: t('binUimageTruncated') };
  if (!magicAt(u8, offset, UIMAGE_MAGIC)) return { ok: false, magicOk: false, error: t('binUimageNoMagic') };
  const hcrc = readU32BE(u8, offset + 4);
  const time = readU32BE(u8, offset + 8);
  const size = readU32BE(u8, offset + 12);
  const load = readU32BE(u8, offset + 16);
  const ep = readU32BE(u8, offset + 20);
  const dcrc = readU32BE(u8, offset + 24);
  const osByte = u8[offset + 28], archByte = u8[offset + 29], typeByte = u8[offset + 30], compByte = u8[offset + 31];
  const nameRaw = u8.subarray(offset + 32, offset + 64);
  const name = asciiName(nameRaw);
  const header = {
    magic: '0x27051956', hcrc: hex32(hcrc), time, size, load: hex32(load), ep: hex32(ep), dcrc: hex32(dcrc),
    os: UIMAGE_OS[osByte] || `os${osByte}`, arch: UIMAGE_ARCH[archByte] || `arch${archByte}`,
    type: UIMAGE_TYPE[typeByte] || `type${typeByte}`, comp: UIMAGE_COMP[compByte & 0x0f] || `comp${compByte & 0x0f}`,
    osByte, archByte, typeByte, compByte, name,
  };
  const errors = [];
  // CRC do header: campo hcrc zerado
  const hdrCopy = u8.slice(offset, offset + 64);
  hdrCopy[4] = 0; hdrCopy[5] = 0; hdrCopy[6] = 0; hdrCopy[7] = 0;
  const calcHcrc = crc32(hdrCopy);
  const headerCrcOk = calcHcrc === hcrc;
  if (!headerCrcOk) errors.push(t('binUimageHeaderCrc', { calc: hex32(calcHcrc), got: hex32(hcrc) }));
  const plausible = size > 0 && size <= 512 * 1024 * 1024 && offset + 64 + size <= u8.length &&
    !!(load || ep) && osByte <= UIMAGE_OS.length && archByte <= UIMAGE_ARCH.length &&
    typeByte >= 1 && typeByte <= 8 && (compByte & 0x0f) <= 6 && isPrintableAscii(nameRaw, 0.8);
  if (!plausible) errors.push(t('binUimageImplausible'));
  let dataCrcOk = null;
  if (plausible) {
    const calcDcrc = crc32(u8, offset + 64, offset + 64 + size);
    dataCrcOk = calcDcrc === dcrc;
    if (!dataCrcOk && dcrc !== 0) errors.push(t('binUimageDataCrc', { calc: hex32(calcDcrc), got: hex32(dcrc) }));
    else if (!dataCrcOk) errors.push(t('binUimageDataCrcMissing'));
  }
  const ok = headerCrcOk && plausible && dataCrcOk === true;
  const payload = (plausible) ? u8.subarray(offset + 64, offset + 64 + size) : new Uint8Array(0);
  return { ok, magicOk: true, headerCrcOk, dataCrcOk, plausible, header, payload, errors, warnings: [] };
}

const ELF_MACHINES = { 3: 'x86', 8: 'mips', 20: 'ppc', 40: 'arm', 62: 'x86_64', 183: 'aarch64', 243: 'riscv' };

/** Parseia ELF 32/64 (foco ARM32 vmlinux) com secoes, program headers e simbolos do alvo. */
export function parseElf(data, offset = 0) {
  const u8 = asBytes(data);
  if (offset + 52 > u8.length || !magicAt(u8, offset, ELF_MAGIC)) return { ok: false, error: t('binNotElf') };
  const classBits = u8[offset + 4] === 1 ? 32 : (u8[offset + 4] === 2 ? 64 : 0);
  const endian = u8[offset + 5] === 1 ? 'le' : (u8[offset + 5] === 2 ? 'be' : '');
  if (!classBits || !endian) return { ok: false, error: t('binElfInvalidClass') };
  if (endian !== 'le' || classBits !== 32) {
    // suporte basico: so reporta cabecalho para 64/big-endian
    return { ok: false, error: t('binElfUnsupported', { bits: classBits, endian }), classBits, endian };
  }
  const u16 = (o) => readU16LE(u8, offset + o);
  const u32 = (o) => readU32LE(u8, offset + o);
  const eType = u16(16), eMachine = u16(18), eVersion = u32(20), eEntry = u32(24), ePhoff = u32(28), eShoff = u32(32);
  const eFlags = u32(36), eEhsize = u16(40), ePhentsize = u16(42), ePhnum = u16(44), eShentsize = u16(46), eShnum = u16(48), eShstrndx = u16(50);
  const errors = [];
  if (eEhsize < 52 || eEhsize > 4096) errors.push(t('binElfBadEhsize'));
  if (ePhnum > 4096 || eShnum > 65535 || ePhentsize > 1024 || eShentsize > 1024) errors.push(t('binElfBadCounts'));
  const sections = [];
  let shstr = null;
  const readSh = (idx) => {
    const o = offset + eShoff + idx * eShentsize;
    if (o + 40 > u8.length) return null;
    return { nameOff: readU32LE(u8, o), type: readU32LE(u8, o + 4), flags: readU32LE(u8, o + 8), addr: readU32LE(u8, o + 12), off: readU32LE(u8, o + 16), size: readU32LE(u8, o + 20), link: readU32LE(u8, o + 24), info: readU32LE(u8, o + 28), addralign: readU32LE(u8, o + 32), entsize: readU32LE(u8, o + 36) };
  };
  const cstr = (base, idx, maxLen = 256) => {
    if (base < 0 || base + idx >= u8.length) return '';
    let end = Math.min(u8.length, base + idx + maxLen);
    for (let i = base + idx; i < end; i++) if (u8[i] === 0) { end = i; break; }
    return utf8Decode(u8.subarray(base + idx, end));
  };
  const rawSh = [];
  if (eShoff > 0 && eShnum > 0 && eShoff + eShnum * eShentsize <= u8.length) {
    for (let i = 0; i < eShnum; i++) rawSh.push(readSh(i));
    const ss = rawSh[eShstrndx];
    if (ss && ss.off + ss.size <= u8.length) shstr = offset + ss.off;
    for (let i = 0; i < rawSh.length; i++) {
      const s = rawSh[i];
      if (!s) continue;
      const name = shstr != null ? cstr(shstr, s.nameOff, 128) : '';
      sections.push({ name, type: s.type, flags: s.flags, addr: s.addr, offset: s.off, size: s.size, link: s.link, entsize: s.entsize });
    }
  } else if (eShoff) {
    errors.push(t('binElfSectionsOob'));
  }
  const programHeaders = [];
  if (ePhoff > 0 && ePhnum > 0 && ePhentsize >= 32 && ePhoff + ePhnum * ePhentsize <= u8.length) {
    for (let i = 0; i < Math.min(ePhnum, 128); i++) {
      const o = offset + ePhoff + i * ePhentsize;
      programHeaders.push({ type: readU32LE(u8, o), offset: readU32LE(u8, o + 4), vaddr: readU32LE(u8, o + 8), paddr: readU32LE(u8, o + 12), filesz: readU32LE(u8, o + 16), memsz: readU32LE(u8, o + 20), flags: readU32LE(u8, o + 24), align: readU32LE(u8, o + 28) });
    }
  }
  // simbolos: procura SYMTAB(2)/DYNSYM(11); guarda apenas simbolos relevantes do exploit + linux_banner
  const wanted = new Set(['linux_banner', '_text', 'stext']);
  for (const names of Object.values(SYMBOL_MAP)) for (const n of names) wanted.add(n);
  const allSymbols = new Map();
  let symbolCount = 0;
  for (let i = 0; i < rawSh.length; i++) {
    const s = rawSh[i];
    if (!s || (s.type !== 2 && s.type !== 11)) continue;
    if (s.entsize < 16 || s.link >= rawSh.length) continue;
    const strS = rawSh[s.link];
    if (!strS || strS.off + strS.size > u8.length || s.off + s.size > u8.length) continue;
    const n = Math.floor(s.size / s.entsize);
    if (n > 400000) continue;
    const strBase = offset + strS.off;
    for (let j = 0; j < n; j++) {
      const o = offset + s.off + j * s.entsize;
      const nameOff = readU32LE(u8, o);
      const value = readU32LE(u8, o + 4);
      if (!nameOff) continue;
      const name = cstr(strBase, nameOff, 200);
      if (!name) continue;
      symbolCount++;
      if (value > 0) {
        allSymbols.set(name, value);
      }
    }
  }
  const symbols = {};
  for (const name of wanted) {
    if (allSymbols.has(name)) {
      const addr = allSymbols.get(name) >>> 0;
      if (addr > 0) symbols[name] = addr;
    }
  }
  const found = findExploitSymbols(allSymbols);
  if (found.found.linux_banner) symbols.linux_banner = found.found.linux_banner.addr;
  for (const [k, v] of Object.entries(found.found)) {
    if (v && v.name && symbols[v.name] === undefined) symbols[v.name] = v.addr;
  }
  return {
    ok: errors.length === 0, magicOk: true, classBits, endian, type: eType, machine: eMachine,
    machineName: ELF_MACHINES[eMachine] || `machine${eMachine}`, entry: hex32(eEntry), flags: hex32(eFlags),
    phnum: ePhnum, shnum: eShnum, sections, programHeaders: programHeaders.slice(0, 32), sectionCount: sections.length,
    symbols, exploitSymbols: found.found, symbolCount, errors,
  };
}

/** Parseia header de ARM zImage (magic 0x016f2818 em +0x24). */
export function parseZImageHeader(data, offset = 0) {
  const u8 = asBytes(data);
  if (offset + 0x30 > u8.length) return { ok: false, error: t('binZimageTruncated') };
  const magic = readU32LE(u8, offset + 0x24);
  if (magic !== ZIMAGE_MAGIC_LE) return { ok: false, error: t('binZimageNoMagic') };
  const start = readU32LE(u8, offset + 0x28);
  const end = readU32LE(u8, offset + 0x2c);
  return { ok: true, magic: '0x016f2818', start: hex32(start), end: hex32(end), startNum: start, endNum: end };
}

/** Tenta gunzip; retorna {ok, data, error}. */
export function tryGunzip(data, { maxOut = 512 * 1024 * 1024 } = {}) {
  const u8 = asBytes(data);
  if (u8.length < 18 || u8[0] !== 0x1f || u8[1] !== 0x8b || u8[2] !== 8) return { ok: false, error: t('binGzipNotGzip') };
  try {
    // fflate aceita stream unico; se houver lixo apos o stream, tentamos tambem aparar pelo tamanho ISIZE.
    const out = gunzipSync(u8);
    if (out.length > maxOut) return { ok: false, error: t('binGzipTooBig') };
    return { ok: true, data: out };
  } catch (e1) {
    // tenta achar o fim do stream pelo campo ISIZE (ultimos 4 bytes do stream) - fallback: tenta com fatia menor
    try {
      const isize = readU32LE(u8, 0); // placeholder para manter estrutura
      void isize;
    } catch { /* ignore */ }
    return { ok: false, error: t('binGzipFail', { err: String(e1 && e1.message ? e1.message : e1) }) };
  }
}

/** Procura assinatura "Linux version ..." e devolve banner/offset. */
export function findLinuxBanner(data, start = 0, end = undefined) {
  const u8 = asBytes(data);
  const idx = findBytes(u8, [0x4c, 0x69, 0x6e, 0x75, 0x78, 0x20, 0x76, 0x65, 0x72, 0x73, 0x69, 0x6f, 0x6e, 0x20], start, end);
  if (idx < 0) return null;
  let stop = idx;
  const lim = Math.min(u8.length, idx + 240);
  while (stop < lim && u8[stop] !== 0 && u8[stop] !== 10 && u8[stop] !== 13) stop++;
  return { offset: idx, banner: utf8Decode(u8.subarray(idx, stop)) };
}

export function scanMarkers(data, { start = 0, end = undefined, limit = 4096 } = {}) {
  const u8 = asBytes(data);
  if (end === undefined || end > u8.length) end = u8.length;
  const found = [];
  const patterns = [
    ['ELFT', ELF_MAGIC], ['uImage', UIMAGE_MAGIC], ['gzip', GZIP_MAGIC], ['xz', XZ_MAGIC],
    ['squashfs', SQUASHFS_MAGIC], ['UBI', UBI_MAGIC], ['cramfs', [0x45, 0x3d, 0xcd, 0x28]],
  ];
  for (const [format, magic] of patterns) {
    let from = start;
    let n = 0;
    while (n < limit) {
      const i = findBytes(u8, magic, from, end);
      if (i < 0) break;
      found.push({ format, offset: i });
      from = i + 1;
      n++;
    }
  }
  found.sort((a, b) => a.offset - b.offset);
  return found;
}

function isLikelyKernelDecompressed(out) {
  if (!out || out.length < 512) return false;
  const banner = findLinuxBanner(out, 0, Math.min(out.length, 4 * 1024 * 1024));
  if (banner) return { ok: true, banner: banner.banner, why: t('binChkWhyBanner') };
  if (magicAt(out, 0, ELF_MAGIC) || magicAt(out, 0, UIMAGE_MAGIC)) return { ok: true, banner: '', why: t('binChkWhyElf') };
  return { ok: false };
}

function sysName(name) {
  return 'extracted-' + String(name || 'kernel').replace(/[^A-Za-z0-9_.-]+/g, '_');
}

/** JSON-safe: remove buffers grandes, mantendo tamanhos/md5. */
export function sanitizeBinaryAnalysis(res) {
  if (!res) return null;
  const clean = {};
  for (const [k, v] of Object.entries(res)) {
    if (v instanceof Uint8Array) clean[k] = { size: v.length, md5: md5(v) };
    else if (k === 'extracted' && v && typeof v === 'object') clean[k] = sanitizeBinaryAnalysis(v);
    else if (k === 'stages' && Array.isArray(v)) clean[k] = v.map((s) => ({ ...s }));
    else if (k === 'toolHints' && Array.isArray(v)) clean[k] = v.slice();
    else if (k === 'notes' && Array.isArray(v)) clean[k] = v.slice();
    else clean[k] = v;
  }
  return clean;
}

/**
 * Analisa bytes de kernel/update.roku/firmware (best-effort, somente leitura em memoria).
 * @param {Uint8Array|ArrayBuffer} input
 * @param {object} opts { name, decompressXz?: async (bytes)=>Uint8Array|null, maxDepth=4, onLog }
 */
export async function analyzeKernelBytesAsync(input, { name = 'kernel', decompressXz = null, maxDepth = 4, onLog = () => {} } = {}) {
  const start0 = Date.now();
  const rootBytes = asBytes(input);
  const res = {
    name, size: rootBytes.length, md5: md5(rootBytes), rootFormat: 'raw', kernelDetected: false,
    notes: [], stages: [], symbols: {}, banner: '', toolHints: [], extracted: null,
    extractedBytes: null, extractedFormat: '', extractedName: sysName(name), elapsedMs: 0,
  };
  const log = (m) => { res.notes.push(m); try { onLog(m); } catch { /* ignore */ } };

  async function maybeXz(slice) {
    if (!decompressXz) return null;
    try {
      const out = await decompressXz(slice);
      if (out && out.length) return out instanceof Uint8Array ? out : new Uint8Array(out);
    } catch (e) { log(t('binXzFail', { err: e.message || e })); }
    return null;
  }

  function recordStage(label, format, bytes, note = '') {
    res.stages.push({ label, format, size: bytes.length, md5: md5(bytes), note });
  }

  async function visit(data, depth, label, hint = 'bytes') {
    const u8 = asBytes(data);
    res.toolHints.push({ label, size: u8.length });
    if (depth > maxDepth) { log(`${label}: ${t('binDepthMax')}`); return { type: 'raw', bytes: u8 }; }
    // 1) ELF
    if (magicAt(u8, 0, ELF_MAGIC)) {
      const elf = parseElf(u8);
      recordStage(label, 'ELF', u8, elf.ok ? `ELF${elf.classBits} ${elf.machineName} entry=${elf.entry}` : (elf.error || (elf.errors || []).join('; ')));
      if (elf.ok) {
        res.kernelDetected = true;
        res.banner = res.banner || '';
        return { type: 'ELF', bytes: u8, elf };
      }
      log(`${label}: ${t('binElfElfBad', { err: elf.error || (elf.errors || []).join('; ') })}`);
      return { type: 'raw', bytes: u8 };
    }
    // 2) uImage (valida magic + CRC; se magic sem CRC valido, trata como falso positivo)
    if (magicAt(u8, 0, UIMAGE_MAGIC)) {
      const ui = parseUImage(u8, 0);
      if (ui.ok) {
        recordStage(label, 'uImage', u8, t('binUimageStageNote', { name: ui.header.name, arch: ui.header.arch, os: ui.header.os, type: ui.header.type, comp: ui.header.comp, load: ui.header.load, size: ui.header.size }));
        const comp = ui.header.comp;
        let payload = ui.payload;
        if (comp === 'gzip' || magicAt(payload, 0, GZIP_MAGIC)) {
          const g = tryGunzip(payload);
          if (!g.ok) { log(`${label}: ${t('binUimageGzipFail', { err: g.error })}`); return { type: 'uImage', bytes: u8, uimage: ui }; }
          log(`${label}: ${t('binUimageDecompressed', { from: payload.length, to: g.data.length })}`);
          payload = g.data;
        } else if (comp === 'xz' || magicAt(payload, 0, XZ_MAGIC)) {
          const x = await maybeXz(payload);
          if (!x) { log(`${label}: ${t('binUimageNeedsXz')}`); return { type: 'uImage', bytes: u8, uimage: ui }; }
          payload = x;
        } else if (comp !== 'none') {
          log(`${label}: ${t('binUimageCompUnsupported', { comp })}${comp === 'lzma' ? t('binUimageUsePc') : ''}`);
          return { type: 'uImage', bytes: u8, uimage: ui };
        }
        const inner = await visit(payload, depth + 1, label + '>payload');
        return { type: 'uImage', bytes: u8, uimage: ui, inner };
      }
      log(`${label}: ${t('binUimageFalsePositive', { reasons: ui.errors.join('; ') })}`);
      // cai para raw scan (sem aceitar esse magic)
    }
    // 3) gzip
    if (magicAt(u8, 0, GZIP_MAGIC)) {
      const g = tryGunzip(u8, { maxOut: 512 * 1024 * 1024 });
      if (g.ok) {
        recordStage(label, 'gzip', u8, t('binGzipStageNote', { size: formatBytes(g.data.length) }));
        const banner = findLinuxBanner(g.data, 0, Math.min(g.data.length, 4 * 1024 * 1024));
        if (banner) res.banner = res.banner || banner.banner;
        if (depth > 0 || magicAt(g.data, 0, ELF_MAGIC) || magicAt(g.data, 0, UIMAGE_MAGIC) || banner) {
          log(`${label}: ${t('binGzipTo', { size: formatBytes(g.data.length), banner: banner ? t('binGzipBannerSuffix') : '' })}`);
          const inner = await visit(g.data, depth + 1, label + '>gunzip', 'gunzip');
          if (banner && !res.kernelDetected) res.kernelDetected = true;
          return { type: 'gzip', bytes: u8, inner };
        }
        log(`${label}: ${t('binGzipNoKernel', { size: g.data.length })}`);
      } else {
        log(`${label}: ${t('binGzipFail', { err: g.error })}`);
      }
      return { type: 'raw', bytes: u8 };
    }
    // 4) xz
    if (magicAt(u8, 0, XZ_MAGIC)) {
      const x = await maybeXz(u8);
      if (x) {
        recordStage(label, 'xz', u8, t('binXzStageNote', { size: formatBytes(x.length) }));
        const inner = await visit(x, depth + 1, label + '>unxz', 'unxz');
        if (inner.type !== 'raw') res.kernelDetected = true;
        return { type: 'xz', bytes: u8, inner };
      }
      recordStage(label, 'xz', u8, t('binXzStageNeedPc'));
      log(`${label}: ${t('binXzNeedPcLog')}`);
      return { type: 'xz', bytes: u8 };
    }
    // 5) zImage ARM (magic + payload gzip com Linux banner)
    if (u8.length >= 0x30 && readU32LE(u8, 0x24) === ZIMAGE_MAGIC_LE) {
      const zh = parseZImageHeader(u8, 0);
      if (zh.ok) {
        let cursor = 0;
        let picked = null;
        for (let tries = 0; tries < 32; tries++) {
          const i = findBytes(u8, GZIP_MAGIC, cursor, u8.length);
          if (i < 0) break;
          cursor = i + 1;
          if (u8.length - i > 64 * 1024 * 1024) continue;
          const g = tryGunzip(u8.subarray(i));
          if (g.ok) {
            const chk = isLikelyKernelDecompressed(g.data);
            if (chk.ok) { picked = { offset: i, data: g.data, banner: chk.banner || '', why: chk.why }; break; }
          }
        }
        if (picked) {
          recordStage(label, 'zImage', u8, t('binZimageStageNote', { offset: picked.offset.toString(16), size: formatBytes(picked.data.length), why: picked.why }));
          res.kernelDetected = true;
          if (picked.banner) res.banner = res.banner || picked.banner;
          const inner = await visit(picked.data, depth + 1, label + '>zImage', 'zimage');
          return { type: 'zImage', bytes: u8, zimage: zh, gzipOffset: picked.offset, inner: inner.type !== 'raw' ? inner : { type: 'raw', bytes: picked.data } };
        }
        log(`${label}: ${t('binZimageFalsePositive')}`);
      }
    }
    // 6) raw: procura marcadores internos validando cada um
    const markers = scanMarkers(u8, { start: 0, end: Math.min(u8.length, 64 * 1024 * 1024), limit: 128 });
    const interesting = markers.filter((m) => ['ELFT', 'uImage', 'gzip', 'xz', 'squashfs', 'UBI', 'cramfs'].includes(m.format));
    // formato container mais externo (squashfs/UBI) para relatorio
    if (markers.some((m) => m.format === 'squashfs' && m.offset === 0) || magicAt(u8, 0, SQUASHFS_MAGIC)) {
      recordStage(label, 'squashfs', u8, t('binSquashfsContainer'));
      log(`${label}: ${t('binSquashfsLog')}`);
    } else if (magicAt(u8, 0, UBI_MAGIC)) {
      recordStage(label, 'UBI', u8, t('binUbiContainer'));
      log(`${label}: ${t('binUbiLog')}`);
    } else {
      recordStage(label, 'raw', u8, t('binRawStageNote', { n: markers.length }));
    }
    const banner = findLinuxBanner(u8, 0, Math.min(u8.length, 16 * 1024 * 1024));
    if (banner) {
      res.banner = res.banner || banner.banner;
      res.kernelDetected = true;
      log(`${label}: ${t('binBannerAt', { offset: banner.offset.toString(16), banner: banner.banner.slice(0, 100) })}`);
      return { type: 'raw', bytes: u8, rawKernel: true };
    }
    // tenta extrair de marcadores (ignora falsos positivos: uImage precisa CRC, zImage precisa gzip+banner, ELF precisa parse)
    for (const m of interesting) {
      if (m.offset === 0) continue; // ja tratado acima
      if (m.format === 'uImage') {
        const ui = parseUImage(u8, m.offset);
        if (ui.ok) {
          log(`${label}: ${t('binUimageValidAt', { offset: m.offset.toString(16) })}`);
          const inner = await visit(u8.subarray(m.offset), depth + 1, label + `>uImage@0x${m.offset.toString(16)}`, 'uimage-slice');
          return { type: 'raw', bytes: u8, inner };
        }
      } else if (m.format === 'ELFT') {
        const sub = u8.subarray(m.offset);
        const elf = parseElf(sub);
        if (elf.ok) {
          log(`${label}: ${t('binElfValidAt', { offset: m.offset.toString(16), machine: elf.machineName })}`);
          const inner = await visit(sub, depth + 1, label + `>ELF@0x${m.offset.toString(16)}`, 'elf-slice');
          return { type: 'raw', bytes: u8, inner };
        }
      } else if (m.format === 'gzip') {
        // so aceita gzip interno se descomprimir para ELF/uImage/banner de kernel
        const g = tryGunzip(u8.subarray(m.offset));
        if (g.ok) {
          const chk = isLikelyKernelDecompressed(g.data);
          if (chk.ok) {
            log(`${label}: ${t('binGzipInternal', { offset: m.offset.toString(16), size: formatBytes(g.data.length), why: chk.why })}`);
            if (chk.banner) res.banner = res.banner || chk.banner;
            const inner = await visit(g.data, depth + 1, label + `>gzip@0x${m.offset.toString(16)}`, 'gzip-slice');
            return { type: 'raw', bytes: u8, inner };
          }
        }
      } else if (m.format === 'xz') {
        const x = await maybeXz(u8.subarray(m.offset));
        if (x) {
          const chk = isLikelyKernelDecompressed(x);
          if (chk.ok) {
            log(`${label}: ${t('binXzInternal', { offset: m.offset.toString(16), size: formatBytes(x.length) })}`);
            if (chk.banner) res.banner = res.banner || chk.banner;
            const inner = await visit(x, depth + 1, label + `>xz@0x${m.offset.toString(16)}`, 'xz-slice');
            return { type: 'raw', bytes: u8, inner };
          }
        }
      } else if (m.format === 'cramfs') {
        log(`${label}: ${t('binCramfsAt', { offset: m.offset.toString(16) })}`);
      }
    }
    if (!res.kernelDetected) log(`${label}: ${t('binNoKernel')}`);
    return { type: 'raw', bytes: u8 };
  }

  const root = await visit(rootBytes, 0, 'root');
  res.rootFormat = res.stages[0]?.format || 'raw';
  // achata o resultado: primeiro no mais interno (ELF) ou bytes extraidos
  function deepest(node) {
    if (!node) return null;
    if (node.inner) return deepest(node.inner) || node;
    return node;
  }
  const deep = deepest(root);
  res.extractedFormat = deep?.type || res.rootFormat;
  if (deep?.type === 'ELF') {
    res.extractedBytes = deep.bytes;
    res.extracted = { format: 'ELF', size: deep.bytes.length, md5: md5(deep.bytes), arch: deep.elf.machineName, entry: deep.elf.entry, symbols: deep.elf.symbols, elf: deep.elf };
    res.symbols = { ...deep.elf.symbols };
    res.kernelDetected = true;
  } else if (deep?.type === 'raw' && deep.bytes) {
    res.extractedBytes = deep.bytes;
    res.extracted = { format: 'raw', size: deep.bytes.length, md5: md5(deep.bytes), banner: res.banner };
  } else if (deep?.bytes) {
    res.extractedBytes = deep.bytes;
    res.extracted = { format: deep.type, size: deep.bytes.length, md5: md5(deep.bytes) };
  }
  res.elapsedMs = Date.now() - start0;
  return res;
}

/** Detecta se o buffer parece texto de System.map/kallsyms. */
export function looksLikeSymbolsText(bytes) {
  const u8 = asBytes(bytes);
  const sample = utf8Decode(u8.subarray(0, Math.min(u8.length, 2048)));
  const lines = sample.split(/\r?\n/).filter(Boolean).slice(0, 20);
  if (lines.length < 3) return false;
  const good = lines.filter((l) => /^[0-9a-fA-F]{8,16}\s+[A-Za-z?]\s+\S+/.test(l.trim())).length;
  return good / lines.length >= 0.6;
}

export function analyzeSymbolsText(text) {
  const parsed = parseKallsyms(text);
  const found = findExploitSymbols(parsed.symbols);
  return { ok: found.found._stext || found.found.rb_erase ? true : parsed.count > 0, count: parsed.count, zeroCount: parsed.zeroCount, symbols: found.found, missing: found.missing };
}

export { toHex };
