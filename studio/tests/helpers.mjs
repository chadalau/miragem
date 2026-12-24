// helpers compartilhados dos testes Node (node --test).
import * as io from '../electron/node-io.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const STUDIO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KERNELS = JSON.parse(readFileSync(path.join(STUDIO_DIR, 'www/resources/kernels.json'), 'utf8'));
export const TARGETS = JSON.parse(readFileSync(path.join(STUDIO_DIR, 'www/resources/brightscript_targets.json'), 'utf8'));
const LOCAL_FIXTURE = path.resolve(STUDIO_DIR, '..', 'fixtures', 'fallback_test_final');
export const REAL_FALLBACK_DIR = process.env.MIRAGEM_FIXTURE_DIR || (existsSync(LOCAL_FIXTURE) ? LOCAL_FIXTURE : '/home/teogabriel/roku-2/brightscript-re/fallback_test_final');

export function nodeTransport() {
  return {
    http: io.httpRequest,
    tcpOpen: io.tcpOpen,
    tcpWrite: io.tcpWrite,
    tcpRead: io.tcpRead,
    tcpClose: io.tcpClose,
    probePort: io.probePort,
    scan: io.scan,
    localAddresses: io.localAddresses,
  };
}

export function makeFixtureCollection() {
  const kallsyms = [
    '80100000 T _stext',
    '801e86c8 T current_chrooted',
    '802ea430 T rb_erase',
    '802f0000 T schedule',
    '80300000 T do_exit',
    '00000000 A fixup',
  ].join('\n') + '\n';
  return {
    ts: '2026-12-21T00:00:00.000Z', host: '192.0.2.10', port: 2223, banner: 'U501SH ready uid=501 euid=501',
    exec: {
      uname: { cmd: 'uname -a', rc: 0, output: 'Linux XTEST0000001 4.9.118 #2 SMP PREEMPT armv7l GNU/Linux\n' },
      id: { cmd: 'id', rc: 0, output: 'uid=501 gid=501 euid=501 egid=501\n' },
    },
    files: {
      '/proc/version': { size: 190, md5: 'v', text: 'Linux version 4.9.118 (builder@host) (gcc version 14.2.0) #2 SMP PREEMPT Tue Oct 7 20:23:56 UTC 2025\n' },
      '/etc/build-info': { size: 30, md5: 'b', text: 'DDG.04E05537A_@20251007_20:18\n' },
      '/etc/BUILD_PLID': { size: 3, md5: 'p', text: 'DD\n' },
      '/proc/cmdline': { size: 40, md5: 'c', text: 'console=ttyS0 root=/dev/mtdblock5\n' },
      '/proc/mtd': { size: 120, md5: 'm', text: 'dev:    size   erasesize  name\nmtd0: 00400000 00020000 "Boot"\nmtd5: 01000000 00020000 "PC"\n' },
      '/proc/kallsyms': { size: kallsyms.length, md5: 'k', text: kallsyms },
      '/proc/self/maps': { size: 3, md5: 's', text: 'map' },
    },
    access: {},
    mtd: [
      { dev: 'mtd0', num: 0, name: 'Boot', size: 0x400000, eraseSize: 0x20000, device: '/dev/mtdblock_Boot', blockDevice: '/dev/mtdblock0' },
      { dev: 'mtd5', num: 5, name: 'PC', size: 0x1000000, eraseSize: 0x20000, device: '/dev/mtdblock_PC', blockDevice: '/dev/mtdblock5' },
    ],
    notes: [], elapsedMs: 12,
  };
}

export function reportedFixture() {
  return { host: '192.0.2.10', model: 'H536X / PTV24G5YR2CP', hw: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP', os: '15.0.4', softwareBuild: '5537', buildNumber: 'G1G.04E05537A' };
}

export function realCollectionAvailable() {
  return existsSync(path.join(REAL_FALLBACK_DIR, 'proc_kallsyms')) && existsSync(path.join(REAL_FALLBACK_DIR, 'proc_version.txt'));
}

export function loadRealCollection() {
  const d = REAL_FALLBACK_DIR;
  const rd = (f) => readFileSync(path.join(d, f), 'utf8');
  return {
    ts: '2026-12-20T17:31:00.000Z', host: '192.0.2.10', port: 2223, banner: 'U501SH ready uid=501 euid=501',
    exec: { uname: { cmd: 'uname -a', rc: 0, output: rd('cmd_uname.txt') }, id: { cmd: 'id', rc: 0, output: rd('cmd_id.txt') } },
    files: {
      '/proc/version': { size: 194, md5: 'v', text: rd('proc_version.txt') },
      '/etc/build-info': { size: 30, md5: 'b', text: rd('etc_build-info') },
      '/etc/BUILD_PLID': { size: 3, md5: 'p', text: rd('etc_BUILD_PLID') },
      '/proc/cmdline': { size: 1152, md5: 'c', text: rd('proc_cmdline.txt') },
      '/proc/mtd': { size: 387, md5: 'm', text: rd('proc_mtd') },
      '/proc/kallsyms': { size: 3162145, md5: 'k', text: rd('proc_kallsyms') },
      '/proc/self/maps': { size: 493, md5: 's', text: rd('proc_self_maps') },
    },
    access: {}, mtd: [], notes: [], elapsedMs: 100,
  };
}

export function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
export function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}
export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
