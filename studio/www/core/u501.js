// u501.js - cliente do protocolo u501sh (shell uid=501, porta 2223) sobre transporte TCP abstrato.
// PING / ID / STAT / GET / HEAD / READCHUNK / EXEC / PUT / QUIT.
// Seguranca: EXEC e' somente leitura por padrao; PUT so em /tmp e nunca em MTD/NVRAM.
import { asBytes, utf8Encode, utf8Decode, base64ToBytes, bytesToBase64, latin1Decode, md5, concatBytes, formatBytes } from './bytes.js';
import { t } from './i18n.js';

export class U501Error extends Error {
  constructor(message, code) { super(message); this.name = 'U501Error'; this.code = code; }
}

const READONLY_COMMANDS = new Set(['id', 'uname', 'cat', 'ls', 'head', 'tail', 'md5sum', 'stat', 'df', 'uptime', 'free', 'ps', 'echo']);
const READONLY_FORBIDDEN = /[`$;&|><\n\r\\(){}*?\[\]]/;

export function assertReadonlyExec(cmd) {
  const s = String(cmd ?? '').trim();
  if (!s) throw new U501Error(t('u501ErrEmptyExec'), 'POLICY');
  if (READONLY_FORBIDDEN.test(s)) throw new U501Error(t('u501ErrMeta'), 'POLICY');
  if (/--output|-o\s|\btee\b|\brm\b|\bmv\b|\bcp\b|\bdd\b|\bmtd\b|\bflash\b|\breboot\b|\bupdate\b/i.test(s)) {
    throw new U501Error(t('u501ErrReadonly'), 'POLICY');
  }
  const prog = s.split(/\s+/)[0];
  if (!READONLY_COMMANDS.has(prog)) throw new U501Error(t('u501ErrProg', { prog }), 'POLICY');
  if (/\/dev\/mtd|\/dev\/block|\/nvram|\/boot\//.test(s) && !/^cat\s+\/proc\/mtd$/.test(s)) {
    if (!/^ls\s/.test(s) && !/^stat\s/.test(s)) throw new U501Error(t('u501ErrMtdExec'), 'POLICY');
  }
  return s;
}

export function validateWritePath(path, { allowUnsafe = false } = {}) {
  const p = String(path ?? '');
  if (!/^\/[A-Za-z0-9_./-]+$/.test(p)) throw new U501Error(t('u501ErrPath'), 'POLICY');
  if (p.includes('..') || /\/\//.test(p)) throw new U501Error(t('u501ErrPathDots'), 'POLICY');
  if (/^\/(dev|proc|sys|nvram|boot|etc|lib|bin|sbin|usr|var)(\/|$)/.test(p)) {
    throw new U501Error(t('u501ErrWriteProtected'), 'POLICY');
  }
  if (!allowUnsafe && !p.startsWith('/tmp/')) throw new U501Error(t('u501ErrWriteTmp'), 'POLICY');
  return p;
}

export function validateReadonlyDevicePath(path) {
  const p = String(path ?? '');
  if (/^\/dev\/mtdblock(_[A-Za-z0-9_]+|\d+)$/.test(p)) return p;
  if (/^\/dev\/mtd\d+$/.test(p)) return p;
  throw new U501Error(t('u501ErrDevPath'), 'POLICY');
}

export function parseProcMtd(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^(mtd\d+):\s*([0-9a-fA-F]+)\s*([0-9a-fA-F]+)\s*"([^"]+)"/.exec(line.trim());
    if (m) out.push({ dev: m[1], num: Number(m[1].slice(3)), size: parseInt(m[2], 16), eraseSize: parseInt(m[3], 16), name: m[4], device: `/dev/mtdblock_${m[4]}`, blockDevice: `/dev/mtdblock${m[1].slice(3)}` });
  }
  return out;
}

export function parseStatLine(line) {
  const s = String(line ?? '').trim();
  if (s.startsWith('ERR')) return { ok: false, error: s, raw: s };
  const m = /^STAT\s+(.*)$/.exec(s);
  if (!m) return { ok: false, error: t('u501ErrStat', { line: s }), raw: s };
  const o = { ok: true, raw: s };
  for (const kv of m[1].split(/\s+/)) {
    const i = kv.indexOf('=');
    if (i > 0) o[kv.slice(0, i)] = kv.slice(i + 1);
  }
  if (o.mode) o.modeOctal = o.mode;
  if (o.size !== undefined) o.sizeNum = Number(o.size);
  if (o.uid !== undefined) { o.uid = Number(o.uid); o.gid = Number(o.gid); }
  return o;
}

/**
 * Cliente u501sh persistente. Abra com await U501Client.connect(transport,{host,port}).
 */
export class U501Client {
  constructor(transport, host, port = 2223, { timeoutMs = 8000 } = {}) {
    this.transport = transport;
    this.host = host;
    this.port = Number(port);
    this.timeoutMs = timeoutMs;
    this.sid = null;
    this.buf = new Uint8Array(0);
    this.closed = false;
    this.banner = '';
    this.nr = 0;
  }

  static async connect(transport, host, port = 2223, opts = {}) {
    const c = new U501Client(transport, host, port, opts);
    await c.open(opts.connectTimeoutMs || 4000);
    return c;
  }

  async open(connectTimeoutMs = 4000) {
    this.sid = await this.transport.tcpOpen({ host: this.host, port: this.port, timeoutMs: connectTimeoutMs });
    const line = await this.readLine(this.timeoutMs);
    this.banner = line.replace(/\r?\n$/, '');
    return this.banner;
  }

  _append(chunk) {
    if (!chunk || !chunk.length) return;
    this.buf = this.buf.length ? concatBytes([this.buf, chunk]) : chunk;
  }

  async _readMore(timeoutMs, maxBytes = 65536) {
    if (this.closed) return { closed: true, n: 0 };
    const deadline = Date.now() + Math.max(50, timeoutMs);
    while (true) {
      const remain = deadline - Date.now();
      if (remain <= 0) throw new U501Error(t('u501ErrTimeout'), 'TIMEOUT');
      const r = await this.transport.tcpRead({ id: this.sid, timeoutMs: remain, maxBytes });
      const data = r && r.dataBase64 ? base64ToBytes(r.dataBase64) : new Uint8Array(0);
      if (data.length) { this._append(data); if (r && r.closed) this.closed = true; return { closed: !!(r && r.closed), n: data.length }; }
      if (r && r.closed) { this.closed = true; return { closed: true, n: 0 }; }
    }
  }

  async readLine(timeoutMs = this.timeoutMs) {
    const needle = 10;
    while (true) {
      const idx = this.buf.indexOf(needle);
      if (idx >= 0) {
        const line = this.buf.subarray(0, idx + 1);
        this.buf = this.buf.subarray(idx + 1);
        return latin1Decode(line);
      }
      if (this.buf.length > 1024 * 1024) throw new U501Error(t('u501ErrLineBig'));
      if (this.closed) throw new U501Error(t('u501ErrClosed'), 'CLOSED');
      const r = await this._readMore(timeoutMs, 16384);
      if (r.closed && this.buf.length === 0) throw new U501Error(t('u501ErrClosed'), 'CLOSED');
    }
  }

  async readExact(n, timeoutMs = this.timeoutMs) {
    n = Number(n);
    if (n < 0) throw new U501Error(t('u501ErrNeg'));
    const parts = [];
    let got = 0;
    if (this.buf.length) {
      const take = Math.min(this.buf.length, n);
      parts.push(this.buf.subarray(0, take));
      this.buf = this.buf.subarray(take);
      got += take;
    }
    const deadline = Date.now() + Math.max(1000, timeoutMs);
    while (got < n) {
      const remain = deadline - Date.now();
      if (remain <= 0) throw new U501Error(t('u501ErrTimeout') + ` (${got}/${n})`, 'TIMEOUT');
      const want = Math.min(262144, n - got);
      const r = await this.transport.tcpRead({ id: this.sid, timeoutMs: Math.min(remain, 5000), maxBytes: want });
      const data = r && r.dataBase64 ? base64ToBytes(r.dataBase64) : new Uint8Array(0);
      if (data.length) {
        if (data.length > n - got) {
          parts.push(data.subarray(0, n - got));
          this._append(data.subarray(n - got));
          got = n;
          break;
        }
        parts.push(data);
        got += data.length;
      }
      if (r && r.closed) this.closed = true;
      if (got < n && r && r.closed) throw new U501Error(t('u501ErrClosedMid', { got, n }), 'CLOSED');
    }
    return parts.length === 1 ? parts[0] : concatBytes(parts);
  }

  async _send(str) {
    if (this.sid == null) throw new U501Error(t('u501ErrNotConn'), 'CLOSED');
    await this.transport.tcpWrite({ id: this.sid, dataBase64: bytesToBase64(utf8Encode(str)) });
  }

  async _readDataBlock(timeoutMs = this.timeoutMs) {
    const line = (await this.readLine(timeoutMs)).trim();
    if (line.startsWith('ERR')) throw new U501Error(line, 'REMOTE');
    const m = /^DATA\s+(\d+)$/.exec(line);
    if (!m) throw new U501Error(t('u501ErrUnexpected', { line: line.slice(0, 120) }));
    const n = Number(m[1]);
    if (n > 64 * 1024 * 1024) throw new U501Error(t('u501ErrDataBig'));
    const data = n > 0 ? await this.readExact(n, timeoutMs) : new Uint8Array(0);
    const tail = (await this.readLine(timeoutMs)).trim();
    if (tail !== 'END') throw new U501Error(t('u501ErrNoEnd', { tail: tail.slice(0, 80) }));
    return data;
  }

  async ping(timeoutMs = 3000) {
    await this._send('PING\n');
    const line = (await this.readLine(timeoutMs)).trim();
    if (line !== 'PONG') throw new U501Error(t('u501ErrPing', { line }));
    return { ok: true, pong: line };
  }

  async id() {
    await this._send('ID\n');
    const line = (await this.readLine()).trim();
    if (line.startsWith('ERR')) throw new U501Error(line);
    const out = { raw: line };
    for (const kv of line.split(/\s+/)) {
      const i = kv.indexOf('=');
      if (i > 0) out[kv.slice(0, i)] = /^\d+$/.test(kv.slice(i + 1)) ? Number(kv.slice(i + 1)) : kv.slice(i + 1);
    }
    return out;
  }

  async stat(path) {
    if (!path || /[\r\n]/.test(path)) throw new U501Error(t('u501ErrInvalidPath'));
    await this._send(`STAT ${path}\n`);
    return parseStatLine(await this.readLine());
  }

  async get(path, { timeoutMs = this.timeoutMs } = {}) {
    if (!path || /[\r\n]/.test(path)) throw new U501Error(t('u501ErrInvalidPath'));
    await this._send(`GET ${path}\n`);
    return this._readDataBlock(timeoutMs);
  }

  async head(path, n = 64, { timeoutMs = this.timeoutMs } = {}) {
    if (!path || /[\r\n]/.test(path)) throw new U501Error(t('u501ErrInvalidPath'));
    await this._send(`HEAD ${path} ${Math.max(0, Math.floor(Number(n) || 0))}\n`);
    return this._readDataBlock(timeoutMs);
  }

  async readchunk(path, off, len, { timeoutMs = this.timeoutMs } = {}) {
    if (!path || /[\r\n]/.test(path)) throw new U501Error(t('u501ErrInvalidPath'));
    off = Number(off); len = Number(len);
    if (!Number.isFinite(off) || off < 0 || !Number.isFinite(len) || len < 0) throw new U501Error(t('u501ErrOffLen'));
    if (len > 8 * 1024 * 1024) throw new U501Error(t('u501ErrChunkMax'));
    await this._send(`READCHUNK ${path} ${Math.floor(off)} ${Math.floor(len)}\n`);
    return this._readDataBlock(timeoutMs);
  }

  /**
   * EXEC com politica somente-leitura por padrao. Retorna {output, text, rc, bytes}.
   */
  async exec(cmd, { timeoutMs = 20000, maxBytes = 8 * 1024 * 1024, policy = 'readonly' } = {}) {
    if (/[\r\n]/.test(cmd)) throw new U501Error(t('u501ErrExecNewline'), 'POLICY');
    if (policy === 'readonly') assertReadonlyExec(cmd);
    else if (policy !== 'raw-explicit') throw new U501Error(t('u501ErrPolicy'), 'POLICY');
    await this._send(`EXEC ${cmd}\n`);
    const marker = /\n__U501SH_RC=(-?\d+)__\n/;
    const t0 = Date.now();
    while (true) {
      const txt = latin1Decode(this.buf); // marker e' ASCII; latin1 preserva indices = bytes
      const m = marker.exec(txt);
      if (m) {
        const outLen = m.index;
        const endIdx = m.index + m[0].length;
        const outBytes = this.buf.slice(0, outLen);
        this.buf = this.buf.subarray(endIdx);
        return { output: utf8Decode(outBytes), text: utf8Decode(outBytes), rc: Number(m[1]), bytes: outBytes, ms: Date.now() - t0 };
      }
      if (this.buf.length > maxBytes) throw new U501Error(t('u501ErrExecBig'));
      if (Date.now() - t0 > timeoutMs) throw new U501Error(t('u501ErrExecTimeout'), 'TIMEOUT');
      if (this.closed) throw new U501Error(t('u501ErrExecClosed'), 'CLOSED');
      await this._readMore(Math.min(2000, Math.max(100, timeoutMs - (Date.now() - t0))), 65536);
    }
  }

  /** PUT restrito: somente /tmp por padrao; nunca /dev, /nvram, /proc, /sys, /boot, /etc. */
  async put(path, data, { allowUnsafe = false, timeoutMs = 30000 } = {}) {
    const p = validateWritePath(path, { allowUnsafe });
    const bytes = asBytes(data);
    if (bytes.length > 64 * 1024 * 1024) throw new U501Error(t('u501ErrPutMax'));
    await this._send(`PUT ${p} ${bytes.length}\n`);
    if (bytes.length) await this.transport.tcpWrite({ id: this.sid, dataBase64: bytesToBase64(bytes) });
    const line = (await this.readLine(timeoutMs)).trim();
    const m = /^OK\s+(\d+)$/.exec(line);
    if (!m) throw new U501Error(t('u501ErrPutFail', { line: line.slice(0, 120) }));
    return { ok: true, path: p, bytes: Number(m[1]) };
  }

  async quit() {
    try { await this._send('QUIT\n'); await this.readLine(1500); } catch { /* ignore */ }
    await this.close();
  }

  async close() {
    if (this.sid != null) {
      const id = this.sid;
      this.sid = null;
      try { await this.transport.tcpClose({ id }); } catch { /* ignore */ }
    }
    this.closed = true;
  }
}

/**
 * Dump SOMENTE LEITURA de particao MTD via READCHUNK, com progresso e cancelamento (AbortSignal).
 * Nunca escreve/flasha. path precisa ser /dev/mtdblock_<Nome>, /dev/mtdblockN ou /dev/mtdN.
 */
export async function dumpMtdReadonly(client, { device, size, chunkSize = 1024 * 1024, onProgress = () => {}, signal = null, maxBytes = 512 * 1024 * 1024 } = {}) {
  const path = validateReadonlyDevicePath(device);
  size = Number(size);
  if (!Number.isFinite(size) || size <= 0) throw new U501Error(t('u501ErrMtdSize'));
  if (size > maxBytes) throw new U501Error(t('u501ErrMtdBig', { size: formatBytes(size), max: formatBytes(maxBytes) }));
  const chunk = Math.max(4096, Math.min(4 * 1024 * 1024, Number(chunkSize) || 1024 * 1024));
  const parts = [];
  let off = 0;
  let cancelled = false;
  const t0 = Date.now();
  while (off < size) {
    if (signal && signal.aborted) { cancelled = true; break; }
    const want = Math.min(chunk, size - off);
    const data = await client.readchunk(path, off, want);
    if (!data || !data.length) break;
    parts.push(data);
    off += data.length;
    onProgress({ bytes: off, total: size, pct: Math.min(100, (off / size) * 100), elapsedMs: Date.now() - t0 });
    if (data.length < want) break;
  }
  const out = concatBytes(parts);
  return {
    ok: !cancelled && out.length === size, cancelled, device: path, requestedSize: size,
    bytesRead: out.length, complete: out.length === size, md5: md5(out), data: out,
    elapsedMs: Date.now() - t0,
  };
}

/**
 * Coleta uid501 (somente leitura): uname/id via EXEC readonly + arquivos via GET.
 */
export async function collectViaU501(client, { getLibs = false, includeKallsyms = true, onProgress = () => {}, signal = null } = {}) {
  const files = {};
  const execs = {};
  const notes = [];
  const t0 = Date.now();
  const checks = [
    ['uname', 'uname -a'], ['id', 'id'],
  ];
  for (const [key, cmd] of checks) {
    if (signal && signal.aborted) break;
    try {
      const r = await client.exec(cmd, { policy: 'readonly', timeoutMs: 8000 });
      execs[key] = { cmd, rc: r.rc, output: r.output };
      onProgress({ step: key, done: true });
    } catch (e) {
      execs[key] = { cmd, rc: -1, error: e.message };
      onProgress({ step: key, done: false, error: e.message });
    }
  }
  let paths = [
    ['proc_version', '/proc/version'], ['build_info', '/etc/build-info'], ['build_plid', '/etc/BUILD_PLID'],
    ['cmdline', '/proc/cmdline'], ['proc_mtd', '/proc/mtd'], ['proc_modules', '/proc/modules'], ['self_maps', '/proc/self/maps'],
  ];
  if (includeKallsyms) paths.push(['kallsyms', '/proc/kallsyms']);
  if (getLibs) paths.push(['libBrightScript', '/lib/libBrightScript.so'], ['libc', '/lib/libc.so.6']);
  for (const [key, path] of paths) {
    if (signal && signal.aborted) break;
    try {
      const data = await client.get(path, { timeoutMs: 30000 });
      const isText = !/libBrightScript|libc$/.test(key);
      files[path] = { key, bytes: data, size: data.length, md5: md5(data), text: isText ? utf8Decode(data) : undefined };
      onProgress({ step: path, done: true, size: data.length });
    } catch (e) {
      notes.push(`GET ${path}: ${e.message}`);
      files[path] = { key, error: e.message };
      onProgress({ step: path, done: false, error: e.message });
    }
  }
  // /dev/mtd* acessibilidade (somente STAT/HEAD)
  const access = {};
  const statPaths = ['/dev/mtd', '/dev/mtd0', '/dev/mtdblock0', '/dev/mtdblock_Firmware', '/dev/mtdblock_Boot', '/dev/mtdblock_Rescue', '/nvram', '/proc/kcore', '/boot'];
  for (const p of statPaths) {
    try {
      const st = await client.stat(p);
      access[p] = st;
      if (st.ok && (st.type === 'chr' || st.type === 'blk')) {
        try { const h = await client.head(p, 16); access[p].headHex = Array.from(h, (b) => b.toString(16).padStart(2, '0')).join(''); } catch (e) { access[p].headError = e.message; }
      }
    } catch (e) { access[p] = { ok: false, error: e.message }; }
  }
  const procMtdText = files['/proc/mtd']?.text || '';
  return {
    ts: new Date().toISOString(), host: client.host, port: client.port, banner: client.banner,
    exec: execs, files, access, mtd: parseProcMtd(procMtdText), notes, elapsedMs: Date.now() - t0,
  };
}
