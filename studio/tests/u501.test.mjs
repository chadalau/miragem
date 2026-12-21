import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { U501Client, U501Error, collectViaU501, dumpMtdReadonly, parseProcMtd, assertReadonlyExec, validateWritePath, validateReadonlyDevicePath } from '../www/core/u501.js';
import { base64ToBytes } from '../www/core/bytes.js';
import { listen, closeServer, nodeTransport, makeFixtureCollection, reportedFixture, KERNELS } from './helpers.mjs';
import { evaluateCollection, buildKernelDraft, validateDraftAgainstKernels } from '../www/core/kernels.js';

const FILES = {
  '/proc/version': Buffer.from('Linux version 4.9.118 (builder@host) #2 SMP PREEMPT armv7l\n'),
  '/etc/build-info': Buffer.from('DDG.04E05537A_@20251007_20:18\n'),
  '/etc/BUILD_PLID': Buffer.from('DD\n'),
  '/proc/cmdline': Buffer.from('console=ttyS0 root=/dev/mtdblock5\n'),
  '/proc/mtd': Buffer.from('dev:    size   erasesize  name\nmtd0: 00400000 00020000 "Boot"\nmtd5: 01000000 00020000 "PC"\n'),
  '/proc/kallsyms': Buffer.from('80100000 T _stext\n801e86c8 T current_chrooted\n802ea430 T rb_erase\n'),
  '/proc/modules': Buffer.from('module 1\n'),
  '/proc/self/maps': Buffer.from('00400000-00401000 r-xp 00000000 00:00 0\n'),
  '/bin/blob': Buffer.concat([Buffer.from([0, 1, 2, 255, 254]), Buffer.alloc(70000, 0xab)]),
};
const MTD = Buffer.alloc(300 * 1024);
for (let i = 0; i < MTD.length; i++) MTD[i] = (i * 31 + 7) & 255;

function startFakeU501() {
  const state = { writes: [], requests: [], putFiles: {}, violations: [] };
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let put = null;
    sock.write('U501SH ready uid=501 euid=501\n');
    const send = (b) => sock.write(b);
    const process = () => {
      for (;;) {
        if (put) {
          const take = Math.min(put.remain, buf.length);
          if (take > 0) { put.chunks.push(buf.subarray(0, take)); buf = buf.subarray(take); put.remain -= take; }
          if (put.remain > 0) return;
          const data = Buffer.concat(put.chunks);
          state.putFiles[put.path] = data;
          send(`OK ${data.length}\n`);
          put = null;
          continue;
        }
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        const line = buf.subarray(0, nl).toString('utf8').replace(/\r$/, '');
        buf = buf.subarray(nl + 1);
        if (!line) continue;
        state.requests.push(line);
        const [cmd, ...rest] = line.split(' ');
        if (cmd === 'PING') { send('PONG\n'); continue; }
        if (cmd === 'ID') { send('uid=501 euid=501 gid=501 egid=501 pid=123\n'); continue; }
        if (cmd === 'STAT') {
          const p = line.slice(5);
          const f = FILES[p];
          if (f) { send(`STAT mode=100644 uid=501 gid=501 size=${f.length} type=file\n`); continue; }
          if (p.startsWith('/dev/mtdblock')) { send('STAT mode=60660 uid=0 gid=501 size=0 type=blk\n'); continue; }
          if (p === '/dev/mtd' || p === '/nvram') { send('STAT mode=40755 uid=0 gid=501 size=0 type=dir\n'); continue; }
          send(`ERR stat ${p}: No such file or directory\n`);
          continue;
        }
        if (cmd === 'GET') {
          const p = line.slice(4);
          const f = FILES[p];
          if (!f) { send(`ERR open ${p}: No such file or directory\n`); continue; }
          send(`DATA ${f.length}\n`); send(f); send('END\n');
          continue;
        }
        if (cmd === 'HEAD') {
          const p = rest[0];
          const n = Number(rest[1] || 64);
          const f = FILES[p];
          if (!f) { send(`ERR open ${p}: No such file\n`); continue; }
          const slice = f.subarray(0, Math.min(n, f.length));
          send(`DATA ${slice.length}\n`); send(slice); send('END\n');
          continue;
        }
        if (cmd === 'READCHUNK') {
          const p = rest[0], off = Number(rest[1]), len = Number(rest[2]);
          let src = FILES[p];
          if (/^\/dev\/mtdblock_/.test(p)) src = MTD;
          if (!src) { send(`ERR open ${p}: No such file or directory\n`); continue; }
          const slice = src.subarray(off, Math.min(off + len, src.length));
          send(`DATA ${slice.length}\n`); send(slice); send('END\n');
          continue;
        }
        if (cmd === 'EXEC') {
          const c = line.slice(5);
          let out = '';
          if (c === 'uname -a') out = 'Linux XTEST 4.9.118 #2 SMP PREEMPT armv7l GNU/Linux\n';
          else if (c === 'id') out = 'uid=501 gid=501 euid=501';
          else out = `ran:${c}`;
          send(Buffer.concat([Buffer.from(out, 'utf8'), Buffer.from(`\n__U501SH_RC=0__\n`)]));
          continue;
        }
        if (cmd === 'PUT') {
          const p = rest[0], size = Number(rest[1]);
          state.writes.push(p);
          if (/^\/(dev|nvram|proc|sys|boot|etc)/.test(p)) { state.violations.push(p); send(`ERR open ${p}: Permission denied\n`); continue; }
          put = { path: p, remain: size, chunks: [] };
          continue;
        }
        if (cmd === 'QUIT') { send('BYE\n'); sock.end(); return; }
        send('ERR unknown (use HELP)\n');
      }
    };
    sock.on('data', (d) => { buf = Buffer.concat([buf, d]); process(); });
  });
  return { server, state };
}

test('u501: protocolo completo PING/ID/STAT/GET/HEAD/READCHUNK/EXEC/PUT/QUIT em TCP fake', async () => {
  const { server, state } = startFakeU501();
  const port = await listen(server);
  const c = await U501Client.connect(nodeTransport(), '127.0.0.1', port, { timeoutMs: 4000 });
  try {
    assert.match(c.banner, /U501SH ready uid=501/);
    assert.equal((await c.ping()).pong, 'PONG');
    const id = await c.id();
    assert.equal(id.uid, 501); assert.equal(id.euid, 501);
    const st = await c.stat('/proc/kallsyms');
    assert.equal(st.ok, true); assert.equal(st.type, 'file'); assert.ok(st.sizeNum > 0);
    assert.equal((await c.stat('/nao-existe')).ok, false);
    const data = await c.get('/bin/blob');
    assert.equal(data.length, FILES['/bin/blob'].length);
    assert.deepEqual(data.subarray(0, 5), new Uint8Array([0, 1, 2, 255, 254]));
    assert.equal(data[100], 0xab);
    const head = await c.head('/bin/blob', 16);
    assert.equal(head.length, 16);
    const chunk = await c.readchunk('/bin/blob', 100, 1000);
    assert.equal(chunk.length, 1000);
    assert.deepEqual(chunk, new Uint8Array(FILES['/bin/blob'].subarray(100, 1100)));
    const ex1 = await c.exec('uname -a');
    assert.equal(ex1.rc, 0); assert.match(ex1.output, /4\.9\.118/); assert.ok(ex1.output.endsWith('\n'));
    const ex2 = await c.exec('id');
    assert.equal(ex2.rc, 0); assert.equal(ex2.output, 'uid=501 gid=501 euid=501');
    const up = await c.put('/tmp/miragem-test.bin', new Uint8Array([9, 8, 7, 6]));
    assert.equal(up.ok, true); assert.equal(up.bytes, 4);
    assert.deepEqual(new Uint8Array(state.putFiles['/tmp/miragem-test.bin']), new Uint8Array([9, 8, 7, 6]));
    await c.quit();
    assert.equal(c.closed, true);
  } finally { await c.close().catch(() => {}); await closeServer(server); }
});

test('u501: politicas de seguranca (EXEC somente leitura; PUT so /tmp; nunca MTD)', async () => {
  assert.doesNotThrow(() => assertReadonlyExec('cat /etc/build-info'));
  assert.doesNotThrow(() => assertReadonlyExec('uname -a'));
  assert.doesNotThrow(() => assertReadonlyExec('ls -la /'));
  for (const bad of ['rm -rf /', 'cat /etc/x > /tmp/y', 'cat /proc/version; reboot', 'echo x | tee /tmp/z', 'dd if=/dev/mtd0 of=/tmp/x', 'cat /dev/mtdblock0', 'reboot', '', 'echo `id`']) {
    assert.throws(() => assertReadonlyExec(bad), /EXEC/, `deveria recusar: ${bad}`);
  }
  assert.doesNotThrow(() => validateWritePath('/tmp/miragem/a.bin'));
  for (const bad of ['/dev/mtd0', '/dev/mtdblock_Firmware', '/nvram/x', '/etc/passwd', '/tmp/../dev/mtd0', 'relative']) {
    assert.throws(() => validateWritePath(bad), /PUT/, `deveria recusar: ${bad}`);
  }
  assert.throws(() => validateWritePath('/opt/x', { allowUnsafe: false }), /PUT/);
  assert.doesNotThrow(() => validateWritePath('/opt/x', { allowUnsafe: true }));
  assert.doesNotThrow(() => validateReadonlyDevicePath('/dev/mtdblock_Firmware'));
  assert.doesNotThrow(() => validateReadonlyDevicePath('/dev/mtdblock5'));
  assert.throws(() => validateReadonlyDevicePath('/dev/mtdblock_Firmware/x'), /dump/);
  assert.deepEqual(parseProcMtd('mtd0: 00400000 00020000 "Boot"\nmtd1: 00100000 00020000 "Rescue"\n')[1].name, 'Rescue');

  const { server, state } = startFakeU501();
  const port = await listen(server);
  const c = await U501Client.connect(nodeTransport(), '127.0.0.1', port, { timeoutMs: 4000 });
  try {
    await assert.rejects(() => c.exec('rm -rf /tmp/x'), /EXEC/);
    await assert.rejects(() => c.exec('cat /proc/version > /tmp/x'), /EXEC/);
    await assert.rejects(() => c.put('/dev/mtd0', new Uint8Array([1, 2, 3])), /PUT/);
    await assert.rejects(() => c.put('/nvram/x', new Uint8Array([1])), /PUT/);
    await assert.rejects(() => c.readchunk('/bin/blob', 0, 9 * 1024 * 1024), /READCHUNK/);
    assert.equal(state.writes.length, 0);
    assert.equal(state.violations.length, 0);
    assert.ok(!state.requests.some((r) => /^PUT \/(dev|nvram)/.test(r)));
    assert.ok(!state.requests.some((r) => r.includes('rm -rf')));
  } finally { await c.close().catch(() => {}); await closeServer(server); }
});

test('u501: dump MTD somente leitura em chunks, progresso, cancelamento e integridade', async () => {
  const { server, state } = startFakeU501();
  const port = await listen(server);
  const c = await U501Client.connect(nodeTransport(), '127.0.0.1', port, { timeoutMs: 4000 });
  try {
    const progress = [];
    const res = await dumpMtdReadonly(c, { device: '/dev/mtdblock_PC', size: MTD.length, chunkSize: 64 * 1024, onProgress: (p) => progress.push(p.pct) });
    assert.equal(res.ok, true); assert.equal(res.cancelled, false); assert.equal(res.complete, true);
    assert.equal(res.bytesRead, MTD.length);
    assert.deepEqual(res.data, new Uint8Array(MTD));
    assert.ok(progress.length >= 4);
    assert.equal(progress[progress.length - 1], 100);
    // cancelamento apos o primeiro chunk
    const ac = new AbortController();
    const partial = await dumpMtdReadonly(c, { device: '/dev/mtdblock_PC', size: MTD.length, chunkSize: 64 * 1024, signal: ac.signal, onProgress: () => ac.abort() });
    assert.equal(partial.cancelled, true);
    assert.ok(partial.bytesRead >= 64 * 1024 && partial.bytesRead < MTD.length);
    assert.equal(partial.complete, false);
    // nunca houve PUT/escrita
    assert.equal(state.writes.length, 0);
    assert.ok(state.requests.filter((r) => r.startsWith('READCHUNK /dev/mtdblock_PC')).length >= 5);
    await assert.rejects(() => dumpMtdReadonly(c, { device: '/dev/mtdblock_PC', size: 0 }, {}), /partição|inválido|tamanho/i);
    await assert.rejects(() => dumpMtdReadonly(c, { device: '/etc/passwd', size: 10 }, {}), /dump|mtd/i);
    await assert.rejects(() => dumpMtdReadonly(c, { device: '/dev/mtdblock_PC', size: 1024 ** 3, maxBytes: 1024 }), /excede|limite/i);
  } finally { await c.close().catch(() => {}); await closeServer(server); }
});

test('u501: collectViaU501 + evaluateCollection + draft (H536X compativel, TODOs explicitos)', async () => {
  const { server } = startFakeU501();
  const port = await listen(server);
  const c = await U501Client.connect(nodeTransport(), '127.0.0.1', port, { timeoutMs: 4000 });
  try {
    const col = await collectViaU501(c, { getLibs: false, includeKallsyms: true });
    assert.match(col.exec.uname.output, /4\.9\.118/);
    assert.match(col.exec.id.output, /uid=501/);
    assert.ok(col.files['/proc/kallsyms'].text.includes('_stext'));
    assert.equal(col.mtd.length, 2);
    assert.equal(col.mtd[0].device, '/dev/mtdblock_Boot');
    const ev = evaluateCollection({ collection: col, reported: reportedFixture(), kernelsDoc: KERNELS });
    assert.equal(ev.meta.kernel, '4.9.118');
    assert.equal(ev.meta.arch, 'armv7');
    assert.equal(ev.matchedTarget.id, 'h536x-15.0.4.5537');
    assert.equal(ev.supported, true);
    assert.equal(ev.symbols._stext.hex, '0x80100000');
    assert.equal(ev.symbols.rb_erase.hex, '0x802ea430');
    assert.equal(ev.symbols.current_chrooted.hex, '0x801e86c8');
    const { draft, symbols } = buildKernelDraft({ collection: col, reported: reportedFixture(), kernelsDoc: KERNELS });
    assert.equal(draft._draft, true);
    assert.equal(draft.targets[0].offsets._stext, '0x80100000');
    assert.equal(draft.targets[0].offsets.rb_erase, '0x802ea430');
    assert.equal(draft.targets[0].offsets.current_chrooted, '0x801e86c8');
    for (const k of ['init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rq_curr', 'task_fs', 'fs_root']) {
      assert.equal(draft.targets[0].offsets[k], 'TODO', `${k} deve ser TODO`);
    }
    assert.equal(draft.targets[0].superroot.grsec_block, 'TODO');
    assert.equal(draft.targets[0].superroot.grsec_lock, 'TODO');
    assert.ok(draft.targets[0]._todo.some((x) => /struct/i.test(x)));
    assert.ok(draft.targets[0]._todo.some((x) => /superroot|grsec/i.test(x)));
    const val = validateDraftAgainstKernels(draft, KERNELS);
    assert.equal(val.ok, true);
    assert.equal(val.matchedId, 'h536x-15.0.4.5537');
    assert.ok(symbols._stext);
  } finally { await c.close().catch(() => {}); await closeServer(server); }
});
