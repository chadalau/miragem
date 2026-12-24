import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'fflate';
import { crc32, md5, utf8Encode } from '../www/core/bytes.js';
import { parseUImage, parseElf, parseZImageHeader, tryGunzip, scanMarkers, analyzeKernelBytesAsync, analyzeSymbolsText, looksLikeSymbolsText, sanitizeBinaryAnalysis, UIMAGE_MAGIC, GZIP_MAGIC, XZ_MAGIC, ELF_MAGIC } from '../www/core/binary.js';
import { parseKallsyms, findExploitSymbols, evaluateCollection, buildKernelDraft, validateDraftAgainstKernels, matchTargets, summarizeCollection } from '../www/core/kernels.js';
import { KERNELS, makeFixtureCollection, reportedFixture, realCollectionAvailable, loadRealCollection, REAL_FALLBACK_DIR, STUDIO_DIR } from './helpers.mjs';
import { t, setLocale } from '../www/core/i18n.js';
import path from 'node:path';
import fs from 'node:fs';
import * as io from '../electron/node-io.mjs';

setLocale('pt-BR');

function w32be(buf, off, v) { buf[off] = (v >>> 24) & 255; buf[off + 1] = (v >>> 16) & 255; buf[off + 2] = (v >>> 8) & 255; buf[off + 3] = v & 255; }
function w32le(buf, off, v) { buf[off] = v & 255; buf[off + 1] = (v >>> 8) & 255; buf[off + 2] = (v >>> 16) & 255; buf[off + 3] = (v >>> 24) & 255; }
function w16le(buf, off, v) { buf[off] = v & 255; buf[off + 1] = (v >>> 8) & 255; }

function fakeKernelPayload(tag = '') {
  const head = Buffer.from(`\x00\x01\x02\x03Linux version 4.9.118 (ec2-user@host) (gcc version 14.2.0) #2 SMP PREEMPT Tue Oct 7 20:23:56 UTC 2025 ${tag}\n`);
  return new Uint8Array(Buffer.concat([head, Buffer.alloc(6000, 0x5a)]));
}

function makeUImage(payload, { comp = 1, name = 'Linux-4.9.118', corruptHeader = false, corruptData = false, os = 5, arch = 2, type = 2, load = 0x80008000, ep = 0x80008000 } = {}) {
  const hdr = Buffer.alloc(64, 0);
  hdr[0] = 0x27; hdr[1] = 0x05; hdr[2] = 0x19; hdr[3] = 0x56;
  w32be(hdr, 8, 0x65000000);
  w32be(hdr, 12, payload.length);
  w32be(hdr, 16, load); w32be(hdr, 20, ep);
  w32be(hdr, 24, crc32(payload));
  hdr[28] = os; hdr[29] = arch; hdr[30] = type; hdr[31] = comp;
  Buffer.from(name, 'ascii').copy(hdr, 32, 0, 31);
  let hcrc = crc32(hdr);
  if (corruptHeader) hcrc ^= 0x12345678;
  w32be(hdr, 4, hcrc);
  const data = Buffer.from(payload);
  if (corruptData) data[10] ^= 0xff;
  return new Uint8Array(Buffer.concat([hdr, data]));
}

function makeZImage(gzipPayload, { withGzip = true } = {}) {
  const h = Buffer.alloc(0x30 + 64, 0x11);
  w32le(h, 0x24, 0x016f2818);
  w32le(h, 0x28, 0);
  w32le(h, 0x2c, 0);
  if (withGzip) return new Uint8Array(Buffer.concat([h, Buffer.alloc(512, 0x22), gzipPayload]));
  return new Uint8Array(h);
}

function makeElf32Arm(symbols) {
  const buf = Buffer.alloc(0x600, 0);
  // ELF header
  Buffer.from(ELF_MAGIC).copy(buf, 0);
  buf[4] = 1; buf[5] = 1; buf[6] = 1;
  w16le(buf, 16, 2); w16le(buf, 18, 40); w32le(buf, 20, 1);
  w32le(buf, 24, 0x80100000); w32le(buf, 28, 0);
  const shoff = 0x100; w32le(buf, 32, shoff);
  w32le(buf, 36, 0x05000000); w16le(buf, 40, 52); w16le(buf, 42, 0); w16le(buf, 44, 0);
  w16le(buf, 46, 40); w16le(buf, 48, 5); w16le(buf, 50, 1);
  const shstr = '\0.shstrtab\0.strtab\0.symtab\0.text\0';
  const strtab = '\0' + Object.keys(symbols).join('\0') + '\0';
  const shstrOff = 0x200, strOff = 0x240, symOff = 0x300, textOff = 0x500;
  buf.write(shstr, shstrOff, 'latin1');
  buf.write(strtab, strOff, 'latin1');
  // symbols (16 bytes each)
  let sOff = symOff + 16;
  for (const [name, value] of Object.entries(symbols)) {
    const nameOff = strtab.indexOf(name);
    w32le(buf, sOff, nameOff); w32le(buf, sOff + 4, value); w32le(buf, sOff + 8, 0x20); buf[sOff + 12] = 0x12; buf[sOff + 13] = 0; w16le(buf, sOff + 14, 4);
    sOff += 16;
  }
  const symSize = sOff - symOff;
  // section headers helper
  const sh = (idx, nameOff, type, flags, addr, off, size, link, info, align, entsize) => {
    const o = shoff + idx * 40;
    w32le(buf, o, nameOff); w32le(buf, o + 4, type); w32le(buf, o + 8, flags); w32le(buf, o + 12, addr);
    w32le(buf, o + 16, off); w32le(buf, o + 20, size); w32le(buf, o + 24, link); w32le(buf, o + 28, info);
    w32le(buf, o + 32, align); w32le(buf, o + 36, entsize);
  };
  sh(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  sh(1, 1, 3, 0, 0, shstrOff, shstr.length, 0, 0, 1, 0);
  sh(2, 11, 3, 0, 0, strOff, strtab.length, 0, 0, 1, 0);
  sh(3, 19, 2, 0, 0, symOff, symSize, 2, 1, 4, 16);
  sh(4, 27, 1, 6, 0x80100000, textOff, 0x40, 0, 0, 4, 0);
  return new Uint8Array(buf);
}

test('kallsyms: parse, enderecos completos/zero, simbolos do exploit', () => {
  const text = '80100000 T _stext\n802ea430 T rb_erase\n801e86c8 T current_chrooted\n00000000 A fixup\n8092f2bc D init_cred\n8098750c d tcp_wmem\n8091e2e4 D __per_cpu_offset\n808bb1c0 D runqueues\n';
  const p = parseKallsyms(text);
  assert.equal(p.count, 8);
  assert.equal(p.zeroCount, 1);
  assert.equal(p.symbols.get('_stext').addr, 0x80100000);
  const f = findExploitSymbols(p.symbols);
  assert.equal(f.found._stext.hex, '0x80100000');
  assert.equal(f.found.init_cred.hex, '0x8092f2bc');
  assert.equal(f.found.tcp_wmem_data.hex, '0x8098750c');
  assert.equal(f.found.__per_cpu_offset.hex, '0x8091e2e4');
  assert.equal(f.found.runqueues.hex, '0x808bb1c0');
  assert.equal(f.missing.length, 0);
  const onlyZero = parseKallsyms('00000000 T foo\n');
  assert.equal(onlyZero.zeroCount, 1);
  assert.equal(findExploitSymbols(onlyZero.symbols).missing.length, 7);
});

test('uImage: header CRC + data CRC + gzip payload; rejeita falsos positivos e corrupcao', async () => {
  const raw = fakeKernelPayload();
  const gz = new Uint8Array(gzipSync(raw));
  const ui = makeUImage(gz, { comp: 1 });
  const p = parseUImage(ui);
  assert.equal(p.ok, true, p.errors.join('; '));
  assert.equal(p.headerCrcOk, true);
  assert.equal(p.dataCrcOk, true);
  assert.equal(p.header.arch, 'arm');
  assert.equal(p.header.os, 'Linux');
  assert.equal(p.header.type, 'kernel');
  assert.equal(p.header.comp, 'gzip');
  assert.equal(p.header.name, 'Linux-4.9.118');
  assert.equal(p.header.size, gz.length);
  // corrupcoes
  const badH = parseUImage(makeUImage(gz, { corruptHeader: true }));
  assert.equal(badH.ok, false); assert.equal(badH.headerCrcOk, false);
  const badD = parseUImage(makeUImage(gz, { corruptData: true }));
  assert.equal(badD.ok, false); assert.equal(badD.dataCrcOk, false);
  const fakeMagic = new Uint8Array(256).fill(0xaa); fakeMagic[0] = 0x27; fakeMagic[1] = 0x05; fakeMagic[2] = 0x19; fakeMagic[3] = 0x56;
  const fp = parseUImage(fakeMagic);
  assert.equal(fp.ok, false);
  assert.equal(fp.headerCrcOk, false);
  // analise completa
  const res = await analyzeKernelBytesAsync(ui, { name: 'uImage-test' });
  assert.equal(res.kernelDetected, true);
  assert.equal(res.rootFormat, 'uImage');
  assert.match(res.banner, /Linux version 4\.9\.118/);
  assert.equal(res.stages[0].format, 'uImage');
  assert.match(res.stages[0].note, /CRC header\+data OK/);
  assert.ok(res.extractedBytes && res.extractedBytes.length === raw.length);
  assert.equal(md5(res.extractedBytes), md5(raw));
  // falso positivo com magic no inicio nao vira kernel
  const fpRes = await analyzeKernelBytesAsync(fakeMagic, { name: 'fake' });
  assert.equal(fpRes.kernelDetected, false);
  assert.ok(fpRes.notes.some((n) => /falso positivo/i.test(n)));
});

test('ELF32 ARM: secoes, symbol table e simbolos do exploit', async () => {
  const elfBytes = makeElf32Arm({ _stext: 0x80100000, init_cred: 0x8092f2bc, rb_erase: 0x802ea430, current_chrooted: 0x801e86c8, linux_banner: 0x80400000 });
  const e = parseElf(elfBytes);
  assert.equal(e.ok, true, (e.errors || []).join('; '));
  assert.equal(e.classBits, 32); assert.equal(e.endian, 'le');
  assert.equal(e.machine, 40); assert.equal(e.machineName, 'arm');
  assert.equal(e.entry, '0x80100000');
  assert.equal(e.sections.length, 5);
  assert.ok(e.sections.some((s) => s.name === '.symtab'));
  assert.ok(e.sections.some((s) => s.name === '.text' && s.addr === 0x80100000));
  assert.equal(e.sectionCount, 5);
  assert.ok(e.symbolCount >= 5);
  assert.equal(e.symbols._stext, 0x80100000);
  assert.equal(e.symbols.init_cred, 0x8092f2bc);
  assert.equal(e.symbols.linux_banner, 0x80400000);
  assert.equal(e.exploitSymbols.tcp_wmem_data, undefined);
  const bad = parseElf(new Uint8Array(64));
  assert.equal(bad.ok, false);
  const res = await analyzeKernelBytesAsync(elfBytes, { name: 'vmlinux-test' });
  assert.equal(res.kernelDetected, true);
  assert.equal(res.rootFormat, 'ELF');
  assert.equal(res.extractedFormat, 'ELF');
  assert.equal(res.extracted.elf.machineName, 'arm');
  assert.equal(res.symbols.init_cred, 0x8092f2bc);
  assert.deepEqual(res.extractedBytes, elfBytes);
  const clean = sanitizeBinaryAnalysis(res);
  assert.equal(JSON.stringify(clean).includes('extractedBytes":['), false);
  assert.equal(clean.extractedBytes.size, elfBytes.length);
});

test('gzip, zImage, xz (hook PC) e raw com marcadores', async () => {
  const raw = fakeKernelPayload();
  const gz = new Uint8Array(gzipSync(raw));
  assert.equal(GZIP_MAGIC.every((b, i) => gz[i] === b), true);
  const g = await analyzeKernelBytesAsync(gz, { name: 'kernel.gz' });
  assert.equal(g.kernelDetected, true);
  assert.equal(g.rootFormat, 'gzip');
  assert.match(g.banner, /Linux version 4\.9\.118/);
  assert.equal(md5(g.extractedBytes), md5(raw));
  // gzip pequeno sem assinatura de kernel e' ignorado
  const junkGz = new Uint8Array(gzipSync(new Uint8Array(900).fill(0x41)));
  const jg = await analyzeKernelBytesAsync(junkGz, { name: 'junk.gz' });
  assert.equal(jg.kernelDetected, false);
  // gunzip direto
  const t = tryGunzip(gz);
  assert.equal(t.ok, true); assert.equal(t.data.length, raw.length);
  assert.equal(tryGunzip(new Uint8Array([1, 2, 3])).ok, false);
  // zImage com gzip interno + banner
  const zi = makeZImage(gz);
  const zh = parseZImageHeader(zi);
  assert.equal(zh.ok, true); assert.equal(zh.magic, '0x016f2818');
  const zr = await analyzeKernelBytesAsync(zi, { name: 'zImage' });
  assert.equal(zr.kernelDetected, true);
  assert.equal(zr.rootFormat, 'zImage');
  assert.match(zr.banner, /Linux version 4\.9\.118/);
  // zImage so com magic, sem gzip valido -> nao e' kernel
  const zf = await analyzeKernelBytesAsync(makeZImage(gz, { withGzip: false }), { name: 'fake-zimage' });
  assert.equal(zf.kernelDetected, false);
  // xz: sem hook (Android) avisa; com hook (PC) descomprime e detecta
  const xz = new Uint8Array([...XZ_MAGIC, 1, 2, 3, 4, 5, 6, 7, 8]);
  const xrNo = await analyzeKernelBytesAsync(xz, { name: 'kernel.xz' });
  assert.equal(xrNo.kernelDetected, false);
  assert.ok(xrNo.notes.some((n) => /xz/i.test(n)));
  const xrPc = await analyzeKernelBytesAsync(xz, { name: 'kernel.xz', decompressXz: async () => raw });
  assert.equal(xrPc.kernelDetected, true);
  assert.equal(xrPc.rootFormat, 'xz');
  assert.match(xrPc.banner, /Linux version 4\.9\.118/);
  // raw com uImage valido em offset > 0
  const prefix = new Uint8Array(1024).fill(0x33);
  const embedded = new Uint8Array(Buffer.concat([prefix, Buffer.from(makeUImage(gz))]));
  const er = await analyzeKernelBytesAsync(embedded, { name: 'update.roku' });
  assert.equal(er.kernelDetected, true);
  assert.match(er.banner, /Linux version 4\.9\.118/);
  assert.ok(er.notes.some((n) => /uImage válido/i.test(n)));
  // raw sem kernel
  const nr = await analyzeKernelBytesAsync(new Uint8Array(4096).fill(0), { name: 'zero.bin' });
  assert.equal(nr.kernelDetected, false);
  // marcadores
  const mk = scanMarkers(new Uint8Array([...ELF_MAGIC, 0, ...UIMAGE_MAGIC, 0, ...GZIP_MAGIC]));
  assert.ok(mk.some((m) => m.format === 'ELFT' && m.offset === 0));
  assert.ok(mk.some((m) => m.format === 'uImage' && m.offset === 5));
  assert.ok(mk.some((m) => m.format === 'gzip' && m.offset === 10));
  // System.map
  const smap = '80100000 T _stext\n802ea430 T rb_erase\n801e86c8 T current_chrooted\n';
  assert.equal(looksLikeSymbolsText(utf8Encode(smap)), true);
  assert.equal(looksLikeSymbolsText(new Uint8Array(32)), false);
  const sy = analyzeSymbolsText(smap);
  assert.equal(sy.ok, true); assert.equal(sy.symbols._stext.hex, '0x80100000');
});

test('kernels.json: split explicito GhostLock v1 legacy 15.0.4 x v2 15.3.4 x v2 3940X2 16.0.4 e default/latest', () => {
  assert.equal(KERNELS.default_target, 'h536x-15.3.4.2402');
  assert.equal(KERNELS.targets.length, 3);
  const leg = KERNELS.targets.find((t) => t.id === 'h536x-15.0.4.5537');
  const v2 = KERNELS.targets.find((t) => t.id === 'h536x-15.3.4.2402');
  const t3940 = KERNELS.targets.find((t) => t.id === '3940x2-16.0.4.853');
  assert.equal(leg.ghostlock_version, 1);
  assert.equal(v2.ghostlock_version, 2);
  assert.equal(t3940.ghostlock_version, 2);
  assert.equal(t3940.stamp_mode, 'classic');
  assert.equal(v2.stamp_mode, 'v2');
  assert.equal(leg.stamp_mode, undefined);
  const v2keys = ['ghost_buf', 'init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops'];
  for (const k of v2keys) {
    assert.equal(leg.offsets[k], undefined, 'legacy 15.0.4 sem ' + k);
    assert.ok(/^0x[0-9a-fA-F]+$/.test(v2.offsets[k]), 'v2 15.3.4 tem ' + k);
    assert.ok(/^0x[0-9a-fA-F]+$/.test(t3940.offsets[k]), 'v2 3940X2 tem ' + k);
  }
  assert.equal(t3940.os, '16.0.4.853');
  assert.equal(t3940.build, 'E4H.04E00853A');
  assert.equal(t3940.kernel, '4.9.185-grsec');
  assert.deepEqual(t3940.model_ids, ['3940X2', '3940BR2']);
  assert.deepEqual(t3940.model_numbers, ['3940BR2']);
  assert.deepEqual(t3940.model_names, ['ROKU EXPRESS 4K']);
  assert.deepEqual(t3940.hw_models, []);
  assert.equal(t3940.superroot.lock_optional, true);
  assert.equal(t3940.offsets.ghost_buf, '0xc0a1b84c');
  assert.equal(t3940.offsets.panic_on_oops, '0xc0a4e76c');
  assert.equal(leg.offsets.init_cred, '0x8092f2bc');
  assert.equal(v2.offsets.init_cred, '0x8082a9fc');
  assert.equal(leg.superroot.grsec_block, '0x8091e518');
  assert.equal(v2.superroot.grsec_block, '0x8081d50c');
  assert.deepEqual(leg.model_ids, ['H536X', 'PTV24G5YR2CP']);
  assert.deepEqual(leg.model_numbers, ['H536X']);
  assert.deepEqual(leg.model_names, ['PTV24G5YR2CP']);
  assert.deepEqual(leg.hw_models, ['H000X']);
  assert.deepEqual(v2.model_ids, ['H536X', 'PTV24G5YR2CP']);
  assert.deepEqual(v2.model_numbers, ['H536X']);
  assert.deepEqual(v2.model_names, ['PTV24G5YR2CP']);
  // matching por OS/build + modelo/hardware: cada TV cai no alvo certo (nunca mistura 15.0.4 com v2)
  const hwH = { model: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP' };
  const m153 = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.3.4', softwareBuild: '2402', buildInfo: 'DDG.34E02402A_@20260822', uname: 'Linux X 4.9.118 armv7l', ...hwH }, KERNELS);
  assert.equal(m153.matched.length, 1);
  assert.equal(m153.best.target.id, 'h536x-15.3.4.2402');
  assert.equal(m153.best.target.ghostlock_version, 2);
  const m150 = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', uname: 'Linux X 4.9.118 armv7l', ...hwH }, KERNELS);
  assert.equal(m150.matched.length, 1);
  assert.equal(m150.best.target.id, 'h536x-15.0.4.5537');
  assert.equal(m150.best.target.ghostlock_version, 1);
  // Roku Express 4K 3940X2/3940BR2 (OS 16.0.4.853, 4.9.185-grsec) casa o alvo v2 novo
  const hw3940 = { model: '3940X2', modelNumber: '3940BR2', modelName: 'Roku Express 4K' };
  const m3940 = matchTargets({ kernel: '4.9.185-grsec', arch: 'armv7', os: '16.0.4', softwareBuild: '853', buildInfo: 'E4H.04E00853A_@20261028_02:10', uname: 'Linux X 4.9.185-grsec armv7l', ...hw3940 }, KERNELS);
  assert.equal(m3940.matched.length, 1);
  assert.equal(m3940.best.target.id, '3940x2-16.0.4.853');
  assert.equal(m3940.best.target.ghostlock_version, 2);
  assert.ok(m3940.best.checks.every((c) => c.ok));
  // mesmo OS/build/kernel com modelo H536X ou vazio NAO casa o 3940X2
  const m3940Wrong = matchTargets({ kernel: '4.9.185-grsec', arch: 'armv7', os: '16.0.4', softwareBuild: '853', buildInfo: 'E4H.04E00853A_@20261028_02:10', uname: 'Linux X 4.9.185-grsec armv7l', model: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP' }, KERNELS);
  assert.equal(m3940Wrong.matched.length, 0);
  assert.equal(matchTargets({ kernel: '4.9.185-grsec', arch: 'armv7', os: '16.0.4', softwareBuild: '853', buildInfo: 'E4H.04E00853A_@20261028_02:10', uname: 'Linux X 4.9.185-grsec armv7l', model: '' }, KERNELS).matched.length, 0);
  // G000X (Element E450AC58R) com MESMO OS 15.0.4 build 5537 NAO pode casar H536X
  const mSameOsWrongModel = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', uname: 'Linux X 4.9.118 armv7l', model: 'G000X', modelNumber: 'G000X', modelName: 'E450AC58R' }, KERNELS);
  assert.equal(mSameOsWrongModel.matched.length, 0);
  assert.ok(mSameOsWrongModel.results.every((r) => !r.checks.find((c) => c.name === 'model').ok));
  // H000X e' generico (varios modelos): sozinho NAO aprova H536X
  const mH000xOnly = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', uname: 'Linux X 4.9.118 armv7l', model: 'H000X' }, KERNELS);
  assert.equal(mH000xOnly.matched.length, 0);
  // TCL com H000X + modelNumber/modelName diferentes tambem NAO casa
  const mTcl = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', uname: 'Linux X 4.9.118 armv7l', model: 'H000X', modelNumber: 'TCL43S41', modelName: 'TCL 43S41' }, KERNELS);
  assert.equal(mTcl.matched.length, 0);
  // modelo vazio/generico: conservador, nao casa alvo estatico
  const mNoModel = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', uname: 'Linux X 4.9.118 armv7l', model: '' }, KERNELS);
  assert.equal(mNoModel.matched.length, 0);
  const mGenericModel = matchTargets({ kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', uname: 'Linux X 4.9.118 armv7l', model: 'Roku TV' }, KERNELS);
  assert.equal(mGenericModel.matched.length, 0);
  // Studio resources espelham a mesma tabela (3 alvos + default)
  const res = JSON.parse(fs.readFileSync(path.join(STUDIO_DIR, 'www/resources/kernels.json'), 'utf8'));
  assert.equal(res.default_target, 'h536x-15.3.4.2402');
  assert.deepEqual(res.targets.map((t) => [t.id, t.ghostlock_version]), [['h536x-15.0.4.5537', 1], ['h536x-15.3.4.2402', 2], ['3940x2-16.0.4.853', 2]]);
});

test('kernels.json: matching de alvos, mismatch de kernel/build e validacao de simbolos', () => {
  const meta = { kernel: '4.9.118', arch: 'armv7', os: '15.0.4', softwareBuild: '5537', buildInfo: 'DDG.04E05537A_@20251007_20:18', uname: 'Linux X 4.9.118 armv7l', model: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP' };
  const m = matchTargets(meta, KERNELS);
  assert.equal(m.best.target.id, 'h536x-15.0.4.5537');
  assert.ok(m.best.checks.every((c) => c.ok));
  const wrongKernel = matchTargets({ ...meta, kernel: '4.9.999' }, KERNELS);
  assert.equal(wrongKernel.matched.length, 0);
  const wrongBuild = matchTargets({ ...meta, softwareBuild: '1234', buildInfo: 'DDG.04E01234A' }, KERNELS);
  assert.equal(wrongBuild.matched.length, 0);
  const wrongOs = matchTargets({ ...meta, os: '16.0.0' }, KERNELS);
  assert.equal(wrongOs.matched.length, 0);
  const wrongArch = matchTargets({ ...meta, arch: 'aarch64' }, KERNELS);
  assert.equal(wrongArch.matched.length, 0);
});

test('dados reais da coleta H536X (brightscript-re/fallback_test_final): 4.9.118, simbolos e draft batem', (t) => {
  if (!realCollectionAvailable()) { t.skip('fixture real ausente'); return; }
  const col = loadRealCollection();
  const ev = evaluateCollection({ collection: col, reported: reportedFixture(), kernelsDoc: KERNELS });
  assert.equal(ev.meta.kernel, '4.9.118');
  assert.equal(ev.meta.arch, 'armv7');
  assert.equal(ev.meta.buildSuffix, '04E05537A');
  assert.equal(ev.matchedTarget.id, 'h536x-15.0.4.5537');
  assert.equal(ev.supported, true);
  assert.equal(ev.kallsyms.zeroCount, 0);
  assert.ok(ev.kallsyms.count > 50000);
  assert.equal(ev.symbols._stext.hex, '0x80100000');
  assert.equal(ev.symbols.rb_erase.hex, '0x802ea430');
  assert.equal(ev.symbols.current_chrooted.hex, '0x801e86c8');
  assert.equal(ev.symbols.init_cred, undefined);
  const { draft } = buildKernelDraft({ collection: col, reported: reportedFixture(), kernelsDoc: KERNELS });
  assert.equal(draft.schema, 1);
  assert.equal(draft._draft, true);
  assert.equal(draft.targets[0].offsets._stext, '0x80100000');
  assert.equal(draft.targets[0].offsets.init_cred, 'TODO');
  assert.equal(draft.targets[0].superroot.grsec_block, 'TODO');
  assert.equal(draft.targets[0]._todo.length >= 5, true);
  const v = validateDraftAgainstKernels(draft, KERNELS);
  assert.equal(v.ok, true);
  assert.equal(v.matchedId, 'h536x-15.0.4.5537');
  const sum = summarizeCollection(col, ev);
  assert.equal(sum.kernel, '4.9.118');
  assert.equal(sum.symbols._stext, '0x80100000');
  assert.equal(JSON.stringify(sum).includes('TESTSERIAL0001'), false);
  assert.equal(JSON.stringify(draft).includes('TESTSERIAL0001'), false);
});

test('dump MTD real (mtd5 PC 512K, sem kernel): analise honesta nao inventa kernel', async (t) => {
  const f = path.join(REAL_FALLBACK_DIR, 'mtd_mtd5_PC.bin');
  if (!fs.existsSync(f)) { t.skip('dump real ausente'); return; }
  const res = await analyzeKernelBytesAsync(new Uint8Array(fs.readFileSync(f)), { name: 'mtd_mtd5_PC.bin' });
  assert.equal(res.rootFormat, 'raw');
  assert.equal(res.kernelDetected, false);
  assert.ok(res.notes.some((n) => /nenhum kernel/i.test(n)));
});

test('ELF real (binario ARM do repo) e analise de update.roku real (best-effort sem inventar)', async (t) => {
  const elfPath = path.join(STUDIO_DIR, 'www/resources/../..', '..', 'apps/miragem-roku/bin/u501sh');
  if (fs.existsSync(elfPath)) {
    const res = await analyzeKernelBytesAsync(new Uint8Array(fs.readFileSync(elfPath)), { name: 'u501sh' });
    assert.equal(res.rootFormat, 'ELF');
    assert.equal(res.extracted.elf.machineName, 'arm');
    assert.ok(res.extracted.elf.sectionCount > 3);
  }
  const localUpd = path.join(STUDIO_DIR, '..', 'fixtures', 'update.roku');
  const upd = process.env.MIRAGEM_UPDATE_ROKU || (fs.existsSync(localUpd) ? localUpd : '/home/teogabriel/roku-2/roku/update.roku');
  if (!fs.existsSync(upd)) { t.skip('update.roku real ausente'); return; }
  const bytes = new Uint8Array(fs.readFileSync(upd));
  const res = await analyzeKernelBytesAsync(bytes, { name: 'update.roku', decompressXz: async (b) => io.xzDecompressStream(b) });
  assert.equal(res.size, bytes.length);
  assert.equal(res.md5, md5(bytes));
  // imagem real e' um container cifrado/opaco: nao pode alegar kernel sem assinatura validada
  if (!res.kernelDetected) assert.equal(res.extractedFormat, 'raw');
  assert.ok(res.notes.every((n) => typeof n === 'string'));
});
