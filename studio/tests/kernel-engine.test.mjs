import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync } from 'fflate';
import {
  aes128CbcDecryptRaw, decryptUpdateRoku, inspectUpdateRoku, inspectTarUpdate, parseManifestText,
  parseUimage, parseAimage, parseZImageHeader, parseSquashfsHeader, analyzeBlobRecursive, analyzeKernelBlob,
  analyzeRawKernel, extractKallsyms, loadElf32, scanMtdKernel, makeTargetEntry, compareWithKnown,
  writePortOutputs, inspectLocalFile, ROKU_UPDATE_AES_KEY, APPLY_FLAGS, LEFT_ENABLED,
} from '../www/core/kernel_engine.js';
import { sha256, md5, crc32, utf8Encode, concatBytes } from '../www/core/bytes.js';
import { buildKernelDraft, validateDraftAgainstKernels } from '../www/core/kernels.js';
import { planAutoport } from '../www/core/autoport.js';
import { STUDIO_DIR, KERNELS } from './helpers.mjs';

const LZMA_B64 = 'XQAAgAD//////////wAmGknHiVWzH0c10h8uLYXPfO7Bz5fk3JTSRQ5wiEcez6FToQnwNUmjM1X1AkO+Hab04y99JVPPtcteL4xd/CrwON9iuZd61GopqEN0FzWp7Otul5QCKXsTX12bOT2M6ftxKgwdsxMRqN2jsXvdGImNFhK+28efnAV1zXq84UX/e20HIX+7KfCr7ca0jtkTW/NYSK/EuKe7QWg2vGaJkbJ/R1iAeShdutnOo/JU9r17FMs4lKIPrL6aBfoAQZ3mNfKekE8ESOXeV78tKYKH5jEsYYbT+3N0BV6a02RiCY2mFD/XIH5FyudmFGEV0MLSY8Xfc+n51ZSwjUTwVsMQN8wH3GROmeTkdOWcGjL9LkKM5Tp9HwfU1Ne22EHFZ0ONtwzSvLedL0eX2cnS5uWfQkNq+j69lxRwYqQ1maXf/pwkIA==';
const XZ_B64 = '/Td6WFoAAATm1rRGAgAhARYAAAB0L+Wj4ARbATtdACYaSceJVbMfRzXSHy4thc987sHPl+TclNJFDnCIRx7PoVOhCfA1SaMzVfUCQ74dpvTjL30lU8+1y14vjF38KvA432K5l3rUaimoQ3QXNans626XlAIpexNfXZs5PYzp+3EqDB2zExGo3aOxe90YiY0WEr7bx5+cBXXNerzhRf97bQchf7sp8KvtxrSO2RNb81hIr8S4p7tBaDa8ZomRsn9HWIB5KF262c6j8lT2vXsUyziUog+svpoF+gBBneY18p6QTwRI5d5Xvy0pgofmMSxhhtP7c3QFXprTZGIJjaYUP9cgfkXK52YUYRXQwtJjxd9z6fnVlLCNRPBWwxA3zAfcZE6Z5OR05ZwaMv0uQozlOn0fB9TU17bYQcVnQ423DNK8t50vR5fZydLm5Z9CQ2r6Pr2XFHBioaKEAAAA378SA2TrY28AAdcC3AgAALP8P9SxxGf7AgAAAAAEWVo=';
function b64(s) { return new Uint8Array(Buffer.from(s, 'base64')); }
function fakeRawKernel(tag = '') {
  return utf8Encode(`Linux version 4.9.118 (builder@host) (gcc version 14.2.0) #2 SMP PREEMPT Wed Aug 5 21:07:03 UTC 2026 ${tag}\n` + '\0' + 'Z'.repeat(600));
}
function put32be(buf, off, v) { buf[off] = (v >>> 24) & 255; buf[off + 1] = (v >>> 16) & 255; buf[off + 2] = (v >>> 8) & 255; buf[off + 3] = v & 255; }
function put32le(buf, off, v) { buf[off] = v & 255; buf[off + 1] = (v >>> 8) & 255; buf[off + 2] = (v >>> 16) & 255; buf[off + 3] = (v >>> 24) & 255; }
function makeUimage(payload, { comp = 1, load = 0x20208000, ep = 0x20208000, name = 'Linux 4.9.118', corruptHeader = false, corruptData = false } = {}) {
  const hdr = new Uint8Array(64);
  hdr[0] = 0x27; hdr[1] = 0x05; hdr[2] = 0x19; hdr[3] = 0x56;
  put32be(hdr, 8, 0x6a73a800); put32be(hdr, 12, payload.length); put32be(hdr, 16, load); put32be(hdr, 20, ep);
  put32be(hdr, 24, crc32(payload));
  hdr[28] = 5; hdr[29] = 2; hdr[30] = 2; hdr[31] = comp;
  const nb = utf8Encode(name); nb.subarray(0, 31).forEach((b, i) => { hdr[32 + i] = b; });
  let hcrc = crc32(hdr); if (corruptHeader) hcrc ^= 0x12345678; put32be(hdr, 4, hcrc);
  const out = concatBytes([hdr, payload]);
  if (corruptData) out[64 + 5] ^= 0xff;
  return out;
}
function makeAimage(sections) {
  const parts = [];
  sections.forEach(([kind, payload], idx) => {
    const hdr = new Uint8Array(256);
    hdr[8] = 0x69; hdr[9] = 0x6d; hdr[10] = 0x67; hdr[11] = 0x41; hdr[12] = 0x52; hdr[13] = 0x4d; hdr[14] = 0x63; hdr[15] = 0x43;
    const start = 0x100, length = start + payload.length;
    const fields = [0, 0, 0x41676d69, 0x43634d52, 0x646f7270, 0x53b22500, kind, length, payload.length, start, 0x20208000, 0, 1, 0x68e578bc, 0];
    fields.forEach((v, i) => put32le(hdr, i * 4, v));
    parts.push(hdr, payload);
  });
  return concatBytes(parts);
}
function tarHeader(name, size, type = '0') {
  const h = new Uint8Array(512);
  utf8Encode(name).subarray(0, 100).forEach((b, i) => { h[i] = b; });
  utf8Encode(size.toString(8).padStart(11, '0') + '\0').forEach((b, i) => { h[124 + i] = b; });
  h[156] = type.charCodeAt(0);
  utf8Encode('ustar\0').forEach((b, i) => { h[257 + i] = b; });
  utf8Encode('00').forEach((b, i) => { h[263 + i] = b; });
  return h;
}
function makeTar(members) {
  const parts = [];
  for (const [name, data] of members) {
    parts.push(tarHeader(name, data.length));
    parts.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(1024));
  return concatBytes(parts);
}
function encryptUpdate(clear, key = ROKU_UPDATE_AES_KEY) {
  const pad = 16 - (clear.length % 16);
  const padded = concatBytes([clear, new Uint8Array(pad).fill(pad)]);
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(key), Buffer.alloc(16));
  cipher.setAutoPadding(false);
  return new Uint8Array(Buffer.concat([cipher.update(Buffer.from(padded)), cipher.final()]));
}

test('kallsyms/ELF: extrai simbolos embutidos e rejeita imagem invalida', async () => {
  assert.throws(() => extractKallsyms(new Uint8Array(2048)), /kallsyms_token_table/);
  assert.throws(() => loadElf32(new Uint8Array(128)), /ELF nao e 32-bit/);
});

test('uImage: valida CRC header+data, gzip e lzma; rejeita corrupcao/truncado', async () => {
  const raw = fakeRawKernel();
  const gz = new Uint8Array(gzipSync(raw));
  const ui = makeUimage(gz, { comp: 1 });
  const p = await parseUimage(ui);
  assert.equal(p.header_crc_valid, true); assert.equal(p.data_crc_valid, true);
  assert.equal(p.compression, 'gzip'); assert.equal(p.arch, 2); assert.equal(p.os, 5); assert.equal(p.name, 'Linux 4.9.118');
  assert.deepEqual(Array.from(p.raw_kernel), Array.from(raw));
  assert.equal(p.date_utc, '2026-08-05T21:15:44+00:00'); // ts 0x6a73a800
  await assert.rejects(() => parseUimage(makeUimage(gz, { corruptHeader: true })), /header CRC/);
  await assert.rejects(() => parseUimage(makeUimage(gz, { corruptData: true })), /data CRC/);
  await assert.rejects(() => parseUimage(ui.subarray(0, 100)), /truncado/);
  // lzma (FORMAT_ALONE) + xz
  const lz = b64(LZMA_B64);
  const expectedRaw = concatBytes([utf8Encode('Linux version 4.9.118 (t@h) (gcc version 14.2.0) #2 SMP PREEMPT Wed Aug 5 21:07:03 UTC 2026\0'), new Uint8Array(Array.from({ length: 1024 }, (_, i) => i & 255))]);
  const uiLz = makeUimage(lz, { comp: 3, name: 'Linux 4.9.118' });
  const pLz = await parseUimage(uiLz);
  assert.equal(pLz.compression, 'lzma');
  assert.deepEqual(Array.from(pLz.raw_kernel.subarray(0, expectedRaw.length)), Array.from(expectedRaw));
  const lzRep = await analyzeBlobRecursive(lz, { origin: 'kernel.lzma' });
  assert.equal(lzRep.format, 'lzma/xz'); assert.equal(lzRep.kernels.length, 1);
  assert.equal(lzRep.kernels[0].kernel_info.version, '4.9.118');
  const xzRep = await analyzeBlobRecursive(b64(XZ_B64), { origin: 'kernel.xz' });
  assert.equal(xzRep.format, 'lzma/xz'); assert.equal(xzRep.kernels.length, 1);
  assert.equal(xzRep.kernels[0].kernel_info.version, '4.9.118');
});

test('AImage/update: secoes, metadata DDG, TAR manifest, AES-128-CBC IV zero PKCS7 e papeis main/rescue', async () => {
  const raw = fakeRawKernel('main');
  const ui = makeUimage(new Uint8Array(gzipSync(raw)), { comp: 1 });
  const dummyMain = concatBytes([new Uint8Array(0x400), utf8Encode('DDG.14E38300A_@20260805_21:14\0')]);
  const img = makeAimage([[0x0a, dummyMain], [0x18, ui]]);
  const rep = await parseAimage(img, { source: 'test.img' });
  assert.equal(rep.format, 'Roku AImage (imgARMcCprod)');
  assert.equal(rep.sections.length, 2);
  assert.equal(rep.sections[0].type, 'initfs_cramfs');
  assert.equal(rep.sections[1].kind, '0x18'); assert.equal(rep.sections[1].payload_size, ui.length);
  assert.equal(rep.sections[1].payload_md5, md5(ui));
  assert.equal(rep.metadata.build_ids[0], 'DDG.14E38300A');
  assert.deepEqual(rep.metadata.build_info, { id: 'DDG.14E38300A', date: '20260805', time: '21:14' });
  assert.equal(rep.kernels.length, 1);
  assert.equal(rep.kernels[0].kernel_info.version, '4.9.118');
  assert.equal(rep.kernels[0].aimage_metadata.build_ids[0], 'DDG.14E38300A');
  // TAR com manifest + main/rescue (AImage) e checks
  const rescue = makeAimage([[0x18, makeUimage(new Uint8Array(gzipSync(fakeRawKernel('rescue'))), { comp: 1 })]]);
  const mainHash = sha256(img), rescueHash = sha256(rescue);
  const manifest = concatBytes([
    utf8Encode('manifest_id=302\ndate=20260806\nupdate_name=miami_tcl_multiple_latam MLG.14E38300A --- 43 Testbuild\nmfr=miami_tcl_multiple_latam\nslot=46\n'),
    utf8Encode(`/dev/mtd2=./MAIN\nsha1(/dev/mtd2)=deadbeef\nsha256(/dev/mtd2)=${mainHash}\n/dev/mtd_Rescue=./RESC\nsha256(/dev/mtd_Rescue)=${rescueHash}\n`),
    utf8Encode('additional_data=1\x01\x02\n'),
  ]);
  const tar = makeTar([['manifest', manifest], ['MAIN', img], ['RESC', rescue]]);
  assert.equal(parseManifestText(manifest).update_name, 'miami_tcl_multiple_latam MLG.14E38300A --- 43 Testbuild');
  const trep = await inspectTarUpdate(tar, { tarName: 'update.tar' });
  assert.equal(trep.format, 'TAR (update.roku)');
  assert.equal(trep.manifest['/dev/mtd2'], './MAIN');
  assert.equal(trep.members.length, 3);
  assert.equal(trep.members[1].name, 'MAIN'); assert.equal(trep.members[1].sha256, mainHash);
  assert.equal(trep.main_member, 'MAIN'); assert.equal(trep.rescue_member, 'RESC');
  assert.equal(trep.kernels.length, 2);
  assert.deepEqual(trep.kernels.map((k) => k.role).sort(), ['main', 'rescue']);
  assert.equal(trep.images.length, 2);
  assert.equal(trep.metadata.build_info_id, 'DDG.14E38300A');
  assert.equal(trep.manifest_checks['/dev/mtd2'].match, true);
  assert.equal(trep.manifest_checks['/dev/mtd_Rescue'].match, true);
  // AES-128-CBC IV zero/PKCS7 ida e volta + inspectUpdateRoku
  const enc = encryptUpdate(tar);
  const clear2 = decryptUpdateRoku(enc);
  assert.deepEqual(Array.from(clear2), Array.from(tar));
  const inPlace = enc.slice();
  assert.deepEqual(Array.from(decryptUpdateRoku(inPlace, ROKU_UPDATE_AES_KEY, { inPlace: true })), Array.from(tar));
  assert.throws(() => decryptUpdateRoku(new Uint8Array(17)), /tamanho multiplo de 16/);
  const info = await inspectUpdateRoku(enc, { sourceName: 'update.roku.tcl.roku' });
  assert.equal(info.format, 'AES-128-CBC/IV-zero/PKCS7 -> TAR (analisado via TAR decriptado)');
  assert.equal(info.size, tar.length);
  assert.equal(info.sha256, sha256(tar)); assert.equal(info.md5, md5(tar));
  assert.equal(info.kernels.length, 2);
  assert.equal(info.original_outer.size, enc.length);
  assert.match(info.steps[1], /AES-128-CBC decriptado/);
  assert.match(info.steps[2], /MLG\.14E38300A|MAIN/);
  const local = await inspectLocalFile(enc, { name: 'update.roku.tcl.roku' });
  assert.equal(local.kernels.length, 2);
});

test('zImage/squashfs/formatos e saidas writePortOutputs/compareWithKnown', async () => {
  const raw = fakeRawKernel('zimg');
  const gz = new Uint8Array(gzipSync(raw));
  const zh = new Uint8Array(0x100 + gz.length);
  put32le(zh, 0x24, 0x016f2818); put32le(zh, 0x28, 0); put32le(zh, 0x2c, 0);
  zh.set(new Uint8Array(gz), 0x100);
  const zhp = parseZImageHeader(zh);
  assert.equal(zhp.ok, true); assert.equal(zhp.magic, '0x016f2818');
  const zrep = await analyzeBlobRecursive(zh, { origin: 'zImage' });
  assert.equal(zrep.format, 'zImage'); assert.equal(zrep.kernels.length, 1);
  assert.equal(zrep.kernels[0].kernel_info.version, '4.9.118');
  const sq = new Uint8Array(128); sq[0] = 0x68; sq[1] = 0x73; sq[2] = 0x71; sq[3] = 0x73; put32le(sq, 4, 10); put32le(sq, 12, 131072);
  assert.equal(parseSquashfsHeader(sq).ok, true);
  const sqrep = await analyzeBlobRecursive(sq, { origin: 'root.sqfs' });
  assert.equal(sqrep.format, 'squashfs'); assert.equal(sqrep.kernels.length, 0);
  assert.ok(sqrep.steps[0].includes('best-effort'));
  const ubirep = await analyzeBlobRecursive(utf8Encode('UBI#xxxx'), { origin: 'ubi' });
  assert.equal(ubirep.format, 'UBI'); assert.ok(ubirep.warnings[0].includes('UBI'));
  // target builder com candidato sintetico (offsets do H536X conhecido) + known compare
  const offs = {
    _stext: 2148532224, rb_erase: 2150540336, current_chrooted: 2149484232, tcp_wmem_data: 2157475084,
    init_cred: 2157114044, __per_cpu_offset: 2157044452, runqueues: 2156638656, rq_curr: 1184, rq_idle: 1188,
    task_real_cred: 1228, task_cred: 1296, task_fs: 1100, task_nsproxy: 1108, fs_root: 20, mnt_namespace_root: 16,
    thread_size: 8192, page_offset: 2147483648, task_size: 2124414976,
    ghost_buf: 0x8088aa2c, init_task: 0x80823400, init_fs: 0x80831014, init_nsproxy: 0x8082a948, panic_on_oops: 0x8087d32c,
  };
  const cand = {
    origin: 'synthetic', container: 'raw', role: 'main', raw_kernel_size: 100, raw_kernel_sha256: 'abc', raw_kernel_md5: 'def',
    kernel_info: { version: '4.9.118' }, base: '0x80008000',
    analysis: { offsets: offs, superroot: { method: 'ghostlock-u32-write', grsec_block: 2157045016, grsec_lock: 2157045108,
      apply: APPLY_FLAGS.slice(), flags: { chroot_findtask: 24, chroot_deny_unix: 28, chroot_deny_mount: 32, chroot_deny_fchdir: 36,
        chroot_deny_shmat: 40, chroot_deny_chroot: 44, chroot_deny_pivot: 48, chroot_enforce_chdir: 52, chroot_deny_chmod: 56,
        chroot_deny_mknod: 60, chroot_restrict_nice: 64, chroot_caps: 68, chroot_deny_bad_rename: 72, chroot_deny_sysctl: 76,
        tpe: 80, tpe_gid: 84, tpe_restrict_all: 88, grsec_lock: 92, romount_protect: 148 }, left_enabled: LEFT_ENABLED.slice(), verified: [], lock_optional: false, note: 'n' },
      evidence: {}, todos: [], details: { grsec_entries: [] } },
  };
  const target = makeTargetEntry(cand, { target_id: 'h536x-15.0.4.5537', model: 'H536X / PTV24G5YR2CP', os_version: '15.0.4.5537', build: 'G1G.04E05537A', kimage: 'no KASLR', verified: ['read', 'root', 'chroot-escape'] }, 0);
  assert.equal(target._draft, undefined); assert.equal(target.verified[0], 'read');
  assert.equal(target.ghostlock_version, 1, '15.0.4 legacy v1');
  assert.equal(target.offsets._stext, '0x80100000'); assert.equal(target.superroot.grsec_block, '0x8091e518');
  assert.equal(target.superroot.flags.romount_protect, '0x94');
  assert.equal(target.offsets.ghost_buf, undefined, 'legacy 15.0.4 nao carrega campos v2');
  const unverified = makeTargetEntry(cand, { model: 'Novo Modelo', build: 'X1.ABC12345Z' }, 0);
  assert.equal(unverified._draft, true); assert.equal(unverified._unverified, true);
  assert.equal(unverified.build_suffix, 'ABC12345Z');
  assert.match(unverified.id, /^novo-modelo-/);
  assert.equal(unverified.ghostlock_version, 2);
  assert.equal(unverified.offsets.ghost_buf, '0x8088aa2c');
  assert.throws(() => makeTargetEntry(cand, { target_id: 'h536x-15.0.4.5537', build: 'G1G.04E05537A', ghostlock_version: 2 }, 0), /GhostLock v2 proibido/);
  assert.throws(() => makeTargetEntry(cand, { target_id: 'outro', build: 'X1.ABC12345Z', ghostlock_version: 1 }, 0), /somente/);
  const cmp = compareWithKnown(cand, KERNELS);
  assert.equal(cmp[0].known_target, 'h536x-15.0.4.5537');
  assert.equal(cmp[0].offsets_mismatches.length, 0);
  // writePortOutputs: dedupe, main selection e relatorio
  const dup = { ...cand, origin: 'synthetic2' };
  const out = writePortOutputs({ candidates: [cand, dup], inputsReport: [{ kind: 'test' }], opts: { target_id: 'h536x-15.0.4.5537', model: 'H536X / PTV24G5YR2CP', os_version: '15.0.4.5537', build: 'G1G.04E05537A' }, knownKernels: KERNELS });
  assert.equal(out.generated.schema, 1); assert.equal(out.generated.targets.length, 1);
  assert.equal(out.report.candidates.length, 1); assert.deepEqual(out.report.candidates[0].also_origins, ['synthetic2']);
  assert.equal(out.report.generated_targets[0], 'h536x-15.0.4.5537');
  assert.equal(out.report.known_kernels_compare[0].exact_match, true);
  // integracao autoport: draft completo (offsets + superroot) sem TODOs de derivacao e status estatico honesto
  const reported = { model: 'Outro Modelo', os: '9.9.9', softwareBuild: '0000', buildNumber: 'Z1G.00000000A', kernel: '4.9.118', arch: 'armv7', uname: 'Linux X 4.9.118 armv7l' };
  const fullDraft = buildKernelDraft({ collection: null, reported, kernelsDoc: KERNELS, full: cand, opts: { target_id: 'outro-modelo-teste', model: 'Outro Modelo', os_version: '9.9.9.0000', build: 'Z1G.00000000A' } });
  const tg = fullDraft.draft.targets[0];
  assert.equal(tg.offsets._stext, '0x80100000');
  assert.equal(tg.offsets.thread_size, '0x2000');
  assert.equal(tg.superroot.grsec_block, '0x8091e518');
  assert.equal(tg.superroot.flags.chroot_findtask, '0x18');
  assert.equal(tg._todo.length, 0);
  assert.equal(fullDraft.draft._offsetsDerived, true);
  assert.equal(fullDraft.draft._superrootDerived, true);
  assert.equal(fullDraft.draft._draft, true);
  const valU = validateDraftAgainstKernels(fullDraft.draft, KERNELS);
  assert.equal(valU.ok, false);
  const planFull = planAutoport({ draft: fullDraft.draft, validation: valU, evaluation: null, collection: { files: {}, mtd: [] }, analysis: { kernelDetected: true }, portOpen: true });
  assert.equal(planFull.derivedAll, true);
  assert.equal(planFull.staticReady, true);
  assert.equal(planFull.canRetryRoot, false);
  assert.equal(planFull.messageKey, 'autoportPreparedNeedsPayload');
  assert.equal(planFull.missing.some((x) => /grsec/i.test(x)), false);
});

test('scan MTD inteligente via uid501 READCHUNK: AImage le so cabecalhos/secao uImage (sem dump inteiro)', async () => {
  const ui = makeUimage(new Uint8Array(gzipSync(fakeRawKernel('mtd'))), { comp: 1 });
  const img = makeAimage([[0x0a, new Uint8Array(0x3f00)], [0x18, ui]]);
  const reads = [];
  const client = {
    async stat(p) { return { ok: true, raw: `STAT type=blk size=${img.length}` }; },
    async readchunk(p, off, len) {
      reads.push([off, len]);
      if (!p.startsWith('/dev/mtdblock_')) throw new Error('path proibido ' + p);
      return img.slice(off, Math.min(img.length, off + len));
    },
  };
  const summary = {
    exec: { proc_mtd: { out: 'dev: size erasesize name\nmtd1: 01000000 00020000 "Firmware"\nmtd2: 00400000 00020000 "Rescue"\n' } },
    mtd: [{ dev: 'mtd1', name: 'Firmware', size: img.length, device: '/dev/mtdblock_Firmware' }],
  };
  const res = await scanMtdKernel(client, summary, ['Firmware'], { chunkSize: 1024 * 1024, log: () => {} });
  assert.equal(res.length, 1);
  const info = res[0];
  assert.equal(info.role, 'main'); assert.equal(info.sections.length, 2);
  assert.equal(info.sections[1].kind, '0x18'); assert.equal(info.sections[1].payload_sha256, sha256(ui));
  assert.equal(info.kernels.length, 1);
  assert.equal(info.kernels[0].partition, 'Firmware');
  assert.ok(info.bytes_read < img.length, `leu ${info.bytes_read} < ${img.length}`);
  assert.ok(info.bytes_read <= ui.length + 2048, `bytes=${info.bytes_read}`);
  assert.ok(reads.every(([o, l]) => l <= 1024 * 1024));
  assert.equal(summary.mtd_scans.length, 1);
  // fallback sem AImage: varredura encontra uImage valido por CRC
  const blob = concatBytes([new Uint8Array(1000), ui, new Uint8Array(500)]);
  const reads2 = [];
  const client2 = {
    async stat() { return { ok: true, raw: 'STAT type=blk' }; },
    async readchunk(p, off, len) { reads2.push([off, len]); return blob.slice(off, Math.min(blob.length, off + len)); },
  };
  const sum2 = { exec: { proc_mtd: { out: `mtd0: ${blob.length.toString(16)} 00020000 "RawPart"\n` } }, mtd: [] };
  const res2 = await scanMtdKernel(client2, sum2, ['RawPart'], { chunkSize: 2048, log: () => {} });
  assert.equal(res2[0].kernels.length, 1);
  assert.equal(res2[0].kernels[0].role, null);
  assert.ok(res2[0].bytes_read < blob.length + 2048);
});

const H_KERNEL_PATH = process.env.MIRAGEM_H536X_KERNEL ||
  [path.resolve(STUDIO_DIR, '..', 'local-fixtures', 'kernel.arm.bin'), '/home/teogabriel/roku-2/roku/analysis/kernel.arm.bin'].find((p) => fs.existsSync(p));
test('paridade H536X: kernel ARM real deriva os mesmos 18 offsets + superroot/flags do Python', { timeout: 60000 }, async (t) => {
  if (!H_KERNEL_PATH) { t.skip('kernel H536X local ausente'); return; }
  const raw = fs.readFileSync(H_KERNEL_PATH);
  assert.equal(sha256(raw), 'c3ccd36c8703ea44b22b0a847397aee6e4f34fad3fb46a1acbacc08c916caee1');
  const cand = await analyzeKernelBlob(raw, { origin: 'H536X', role: 'main', container: 'raw' });
  assert.equal(cand.raw_kernel_md5, 'b20ebf84aa9ced2be584288e0d88a659');
  assert.equal(cand.base, '0x80008000');
  assert.equal(cand.symbols_count, 32687);
  assert.deepEqual(cand.kernel_info, {
    version: '4.9.118', compiler_user: 'ec2-user@ip-10-215-112-40.us-west-2.compute.internal',
    gcc: '14.2.0 (crosstool-NG 1.26.0 - Roku GCC toolchain 20241120',
    build_line: ') #2 SMP PREEMPT Tue Oct 7 20:23:56 UTC 2025',
    linux_version: 'Linux version 4.9.118 (ec2-user@ip-10-215-112-40.us-west-2.compute.internal) (gcc version 14.2.0 (crosstool-NG 1.26.0 - Roku GCC toolchain 20241120) ) #2 SMP PREEMPT Tue Oct 7 20:23:56 UTC 2025',
    date_strings: ['20190410', '20201013', '20241120', '20304050', '20313233', '20326003', '20419003'],
  });
  assert.deepEqual(cand.analysis.offsets, {
    _stext: 0x80100000, rb_erase: 0x802ea430, current_chrooted: 0x801e86c8, tcp_wmem_data: 0x8098750c,
    init_cred: 0x8092f2bc, __per_cpu_offset: 0x8091e2e4, runqueues: 0x808bb1c0, rq_curr: 0x4a0, rq_idle: 0x4a4,
    task_real_cred: 0x4cc, task_cred: 0x510, task_fs: 0x44c, task_nsproxy: 0x454, fs_root: 0x14,
    mnt_namespace_root: 0x10, thread_size: 0x2000, page_offset: 0x80000000, task_size: 0x7ea00000,
    ghost_buf: 0x8099d8ec, init_task: 0x80927e80, init_fs: 0x80937014, init_nsproxy: 0x8092f208, panic_on_oops: 0x8099016c,
  });
  assert.deepEqual(cand.analysis.todos, []);
  assert.deepEqual(cand.analysis.superroot, {
    method: 'ghostlock-u32-write', grsec_block: 0x8091e518, grsec_lock: 0x8091e574,
    apply: APPLY_FLAGS, flags: {
      linking_restrictions: 4, deter_bruteforce: 8, fifo_restrictions: 16, rwxmap_logging: 0,
      chroot_deny_shmat: 40, chroot_deny_unix: 28, chroot_deny_mount: 32, chroot_deny_fchdir: 36,
      chroot_deny_chroot: 44, chroot_deny_pivot: 48, chroot_enforce_chdir: 52, chroot_deny_chmod: 56,
      chroot_deny_mknod: 60, chroot_restrict_nice: 64, chroot_caps: 68, chroot_deny_bad_rename: 72,
      chroot_deny_sysctl: 76, tpe: 80, tpe_gid: 84, tpe_restrict_all: 88, dmesg: 12, chroot_findtask: 24,
      resource_logging: 20, grsec_lock: 92, romount_protect: 148,
    },
    left_enabled: LEFT_ENABLED, verified: [], lock_optional: false,
    note: 'derivado estaticamente da ctl_table grsecurity @0x8092e500 (child @0x80946264, handler proc_dointvec_secure); NAO validado na TV; escrever 0 (u32) em grsec_block+offset, uma flag por corrida (docs/SUPERROOT.md)',
  });
  assert.equal(cand.analysis.details.grsec_entries.length, 27);
  const cmp = compareWithKnown(cand, KERNELS);
  assert.equal(cmp[0].exact_match, true);
});

const S_UPDATE_PATH = process.env.MIRAGEM_SEMP_UPDATE ||
  [path.resolve(STUDIO_DIR, '..', 'local-fixtures', 'update.roku.tcl.roku')].find((p) => fs.existsSync(p));
test('paridade Semp S42R: update.roku real AES/TAR -> AImage -> main/rescue iguais ao Python', { timeout: 180000 }, async (t) => {
  if (!S_UPDATE_PATH) { t.skip('update.roku real ausente (local-fixtures)'); return; }
  const raw = fs.readFileSync(S_UPDATE_PATH);
  assert.equal(raw.length, 499906672);
  const info = await inspectUpdateRoku(raw, { sourceName: 'update.roku.tcl.roku', inPlace: true });
  assert.equal(info.format, 'AES-128-CBC/IV-zero/PKCS7 -> TAR (analisado via TAR decriptado)');
  assert.equal(info.size, 499906664);
  assert.equal(info.sha256, 'e9b4cfac6fa2e4152e9710517c15576920d2223b235bf58beab1e1c298c5b51f');
  assert.equal(info.md5, '2ba497014291fbcc2561bb816cd839ff');
  assert.equal(info.kernels.length, 2);
  const main = info.kernels.find((k) => k.role === 'main');
  const rescue = info.kernels.find((k) => k.role === 'rescue');
  assert.ok(main && rescue);
  assert.equal(main.raw_kernel_sha256, 'f2c43d566bbeb58140dc8c39f0236fa5902897efecbb1d460ccfc179b2b84db2');
  assert.equal(rescue.raw_kernel_sha256, '58c1f94c261d12d288e6b82e689881c279b0a687fd7f7d4be4b948ab00bcfa64');
  assert.deepEqual(main.analysis.offsets, {
    _stext: 0x80100000, rb_erase: 0x802eb390, current_chrooted: 0x801e95a0, tcp_wmem_data: 0x80986b8c,
    init_cred: 0x8092f2fc, __per_cpu_offset: 0x8091e2e4, runqueues: 0x808bb200, rq_curr: 0x4a0, rq_idle: 0x4a4,
    task_real_cred: 0x4cc, task_cred: 0x510, task_fs: 0x44c, task_nsproxy: 0x454, fs_root: 0x14,
    mnt_namespace_root: 0x10, thread_size: 0x2000, page_offset: 0x80000000, task_size: 0x7ea00000,
  });
  assert.deepEqual(rescue.analysis.offsets, {
    _stext: 0x80100000, rb_erase: 0x802a2dfc, current_chrooted: 0x801b7348, tcp_wmem_data: 0x8086d44c,
    init_cred: 0x80825fc0, __per_cpu_offset: 0x8081b264, runqueues: 0x80751e00, rq_curr: 0x464, rq_idle: 0x468,
    task_real_cred: 0x46c, task_cred: 0x4e4, task_fs: 0x3ec, task_nsproxy: 0x3f4, fs_root: 0x14,
    mnt_namespace_root: 0x10, thread_size: 0x2000, page_offset: 0x80000000, task_size: 0x7ea00000,
  });
  assert.equal(main.analysis.superroot.grsec_block, 0x8091e518);
  assert.equal(main.analysis.superroot.grsec_lock, 0x8091e574);
  assert.equal(Object.keys(main.analysis.superroot.flags).length, 25);
  assert.equal(rescue.analysis.superroot.grsec_block, 0x8081b3ec);
  assert.equal(rescue.analysis.superroot.grsec_lock, 0x8081b44c);
  assert.equal(Object.keys(rescue.analysis.superroot.flags).length, 26);
  assert.equal(rescue.analysis.superroot.flags.harden_ptrace, 4);
  assert.equal(info.report.main_member, 'MLG.14E38300A');
  assert.equal(info.report.rescue_member, 'MLG.14R38300A');
  assert.equal(info.report.manifest_checks['/dev/mtd2'].match, true);
  assert.equal(info.report.manifest_checks['/dev/mtd_Rescue'].match, true);
  const target = makeTargetEntry(main, { target_id: 'semp-s42r-mlg.14e38300a', model: 'Semp S42R (TCL miami_tcl_multiple_latam)', os_version: 'TODO: confirmar na TV (manifest 43 Testbuild)', build: 'MLG.14E38300A' }, 0);
  assert.equal(target._draft, true); assert.equal(target.offsets._stext, '0x80100000');
  assert.equal(target.superroot.flags.romount_protect, '0x94');
  assert.deepEqual(target.build_info_image, { id: 'DDG.14E38300A', date: '20260805', time: '21:14' });
});
