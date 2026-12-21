// node-io.mjs - transporte nativo do PC (Electron main e testes Node): HTTP(S), TCP persistente, scan LAN, arquivos, ferramentas locais.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bytesToBase64, base64ToBytes, asBytes, md5 } from '../www/core/bytes.js';
import { scanMarkers } from '../www/core/binary.js';
import { t } from '../www/core/i18n.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_DIR = path.resolve(MODULE_DIR, '..');
export const WWW_DIR = path.join(STUDIO_DIR, 'www');

// ---------- TCP persistente ------------------------------------------------
const tcpSessions = new Map();
let tcpSeq = 0;

function tcpNotify(s) {
  if (!s.waiters.length) return;
  const waiters = s.waiters.splice(0);
  for (const w of waiters) w();
}

export function tcpOpen({ host, port, timeoutMs = 4000 }) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port: Number(port) });
    sock.setNoDelay(true);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      sock.destroy();
      reject(new Error(t('nodeErrTcpTimeout', { host, port })));
    }, Math.max(100, timeoutMs));
    sock.once('connect', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const id = `t${++tcpSeq}`;
      const s = { id, socket: sock, chunks: [], buffered: 0, closed: false, error: null, waiters: [] };
      sock.on('data', (d) => { s.chunks.push(d); s.buffered += d.length; tcpNotify(s); });
      sock.on('close', () => { s.closed = true; tcpNotify(s); });
      sock.on('end', () => { s.closed = true; tcpNotify(s); });
      sock.on('error', (e) => { s.error = e; s.closed = true; tcpNotify(s); });
      tcpSessions.set(id, s);
      resolve(id);
    });
    sock.once('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(new Error(`${host}:${port}: ${e.code || e.message}`));
    });
  });
}

export function tcpWrite({ id, dataBase64 }) {
  const s = tcpSessions.get(id);
  if (!s || s.closed) return Promise.reject(new Error(t('u501ErrTcpClosed')));
  const buf = Buffer.from(dataBase64 || '', 'base64');
  return new Promise((resolve, reject) => {
    s.socket.write(buf, (err) => err ? reject(err) : resolve(true));
  });
}

function takeFromSession(s, maxBytes) {
  const chunks = [];
  let taken = 0;
  while (s.chunks.length && taken < maxBytes) {
    const first = s.chunks[0];
    const need = maxBytes - taken;
    if (first.length <= need) { chunks.push(first); s.chunks.shift(); taken += first.length; }
    else { chunks.push(first.subarray(0, need)); s.chunks[0] = first.subarray(need); taken += need; }
  }
  s.buffered -= taken;
  return chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
}

export function tcpRead({ id, timeoutMs = 3000, maxBytes = 65536 }) {
  const s = tcpSessions.get(id);
  if (!s) return Promise.resolve({ dataBase64: '', closed: true });
  if (s.chunks.length) {
    const buf = takeFromSession(s, Math.max(1, maxBytes));
    return Promise.resolve({ dataBase64: buf.toString('base64'), closed: s.closed && s.chunks.length === 0 });
  }
  if (s.closed) return Promise.resolve({ dataBase64: '', closed: true, error: s.error ? String(s.error.message) : undefined });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const i = s.waiters.indexOf(wake);
      if (i >= 0) s.waiters.splice(i, 1);
      resolve(r);
    };
    const wake = () => {
      if (settled) return;
      if (s.chunks.length) {
        const buf = takeFromSession(s, Math.max(1, maxBytes));
        finish({ dataBase64: buf.toString('base64'), closed: s.closed && s.chunks.length === 0 });
      } else if (s.closed) {
        finish({ dataBase64: '', closed: true, error: s.error ? String(s.error.message) : undefined });
      }
    };
    const timer = setTimeout(() => finish({ dataBase64: '', closed: false, timeout: true }), Math.max(20, timeoutMs));
    s.waiters.push(wake);
  });
}

export function tcpClose({ id }) {
  const s = tcpSessions.get(id);
  if (!s) return true;
  tcpSessions.delete(id);
  s.closed = true;
  try { s.socket.destroy(); } catch { /* ignore */ }
  tcpNotify(s);
  return true;
}

/** Fecha todas as sessoes TCP (usado ao encerrar o app/testes). */
export function tcpCloseAll() {
  for (const id of Array.from(tcpSessions.keys())) tcpClose({ id });
}

// ---------- HTTP(S) ---------------------------------------------------------
function rawHttpOnce({ method, url, headers, body, timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(new Error(t('nodeErrUrl', { url }))); return; }
    const lib = u.protocol === 'https:' ? https : (u.protocol === 'http:' ? http : null);
    if (!lib) { reject(new Error(t('nodeErrProto', { proto: u.protocol }))); return; }
    const hdrs = { ...headers };
    if (body && body.length) {
      if (!Object.keys(hdrs).some((k) => k.toLowerCase() === 'content-length')) hdrs['Content-Length'] = String(body.length);
    }
    const req = lib.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method, headers: hdrs, agent: false,
    }, (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (d) => {
        total += d.length;
        if (total > maxBytes) { req.destroy(new Error(t('nodeErrHttpBig'))); return; }
        chunks.push(d);
      });
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), statusText: res.statusMessage || '',
      }));
      res.on('error', reject);
    });
    req.on('error', (e) => reject(new Error(e.code ? `${e.code} ${e.message}` : e.message)));
    req.setTimeout(Math.max(50, timeoutMs), () => req.destroy(new Error(t('nodeErrHttpTimeout', { ms: timeoutMs }))));
    if (body && body.length) req.write(body);
    req.end();
  });
}

export async function httpRequest({ method = 'GET', url, headers = {}, bodyBase64, timeoutMs = 15000, maxBytes = 128 * 1024 * 1024, maxRedirects = 5 }) {
  let curUrl = url;
  let curMethod = String(method).toUpperCase();
  let curHeaders = { ...headers };
  let body = bodyBase64 ? Buffer.from(bodyBase64, 'base64') : undefined;
  for (let i = 0; i <= maxRedirects; i++) {
    const r = await rawHttpOnce({ method: curMethod, url: curUrl, headers: curHeaders, body, timeoutMs, maxBytes });
    const loc = r.headers && r.headers.location;
    if (loc && [301, 302, 303, 307, 308].includes(r.status) && i < maxRedirects) {
      const next = new URL(loc, curUrl).toString();
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && curMethod === 'POST')) { curMethod = 'GET'; body = undefined; }
      // remove headers especificos do host anterior
      curHeaders = { ...curHeaders };
      for (const k of Object.keys(curHeaders)) {
        if (/^(host|authorization|cookie|content-length|content-type)$/i.test(k)) {
          if (/^authorization$/i.test(k) && !next.startsWith(new URL(curUrl).origin)) delete curHeaders[k];
          else if (!/^authorization$/i.test(k)) delete curHeaders[k];
        }
      }
      curUrl = next;
      continue;
    }
    return { status: r.status, statusText: r.statusText, headers: r.headers, bodyBase64: r.body.toString('base64'), url: curUrl };
  }
  throw new Error(t('nodeErrRedirects'));
}

// ---------- Scan LAN / portas ----------------------------------------------
export function probePort({ host, port, timeoutMs = 500 }) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port: Number(port) });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), Math.max(50, timeoutMs));
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

export async function scan({ hosts = [], ports = [8060, 8090], timeoutMs = 350, concurrency = 64 } = {}) {
  const tasks = [];
  for (const host of hosts) for (const port of ports) tasks.push({ host, port: Number(port) });
  const open = [];
  let idx = 0;
  async function worker() {
    while (true) {
      const my = idx++;
      if (my >= tasks.length) return;
      const t = tasks[my];
      if (await probePort({ host: t.host, port: t.port, timeoutMs })) open.push({ host: t.host, port: t.port });
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()));
  open.sort((a, b) => a.host.localeCompare(b.host, undefined, { numeric: true }) || a.port - b.port);
  return open;
}

// ---------- Rede local / ferramentas ---------------------------------------
export function localAddresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifs)) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, address: a.address, netmask: a.netmask, cidr: a.cidr || '' });
    }
  }
  return out;
}

export function findTool(name) {
  const paths = (process.env.PATH || '').split(path.delimiter).concat(['/usr/local/bin', '/usr/bin', '/bin']);
  for (const d of paths) {
    if (!d) continue;
    const p = path.join(d, name);
    try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch { /* next */ }
  }
  return null;
}

export function listTools() {
  const names = ['python3', 'bash', 'git', 'gh', 'binwalk', 'unsquashfs', 'xz', 'nm', 'readelf', 'dd', 'ssh', 'scp'];
  const out = {};
  for (const n of names) out[n] = findTool(n);
  return out;
}

export function runCommand(cmd, args = [], { env = {}, input = null, timeoutMs = 30000, cwd = undefined, maxBytes = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { env: { ...process.env, ...env }, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { resolve({ code: -1, stdout: '', stderr: String(e.message || e), error: String(e.message || e) }); return; }
    const out = [], err = [];
    let outLen = 0, errLen = 0, timedOut = false, settled = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* ignore */ } }, Math.max(100, timeoutMs));
    child.stdout.on('data', (d) => { if (outLen < maxBytes) { out.push(d); outLen += d.length; } });
    child.stderr.on('data', (d) => { if (errLen < maxBytes) { err.push(d); errLen += d.length; } });
    child.on('error', (e) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ code: -1, stdout: Buffer.concat(out).toString('utf8'), stderr: String(e.message || e), error: String(e.message || e) }); });
    child.on('close', (code) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ code: code == null ? -1 : code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut }); });
    if (input) { try { child.stdin.write(input); } catch { /* ignore */ } }
    try { child.stdin.end(); } catch { /* ignore */ }
  });
}

/** Descomprime um fluxo xz usando o binario xz do PC (--single-stream ignora lixo apos o stream). */
export async function xzDecompressStream(bytes) {
  const xz = findTool('xz');
  if (!xz) return null;
  const r = await new Promise((resolve) => {
    const child = spawn(xz, ['-dc', '--single-stream'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [], err = [];
    let outLen = 0;
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 120000);
    child.stdout.on('data', (d) => { outLen += d.length; if (outLen > 512 * 1024 * 1024) { try { child.kill('SIGKILL'); } catch { /* ignore */ } } else out.push(d); });
    child.stderr.on('data', (d) => err.push(d));
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8') }); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: Buffer.alloc(0), err: e.message }); });
    child.stdin.on('error', () => { /* EPIPE */ });
    try { child.stdin.end(Buffer.from(bytes)); } catch { /* ignore */ }
  });
  if (r.code !== 0 || !r.out.length) return null;
  return new Uint8Array(r.out);
}

function walkFiles(dir, base = dir, out = [], depth = 0) {
  if (depth > 6 || out.length > 200) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(full, base, out, depth + 1);
    else if (e.isFile()) out.push({ path: path.relative(base, full), full, size: fs.statSync(full).size });
  }
  return out;
}

/**
 * PC: roda binwalk e, se houver SquashFS, unsquashfs em diretorio temporario (nunca no repo).
 * Devolve logs + arquivos com cara de kernel (<=24 MiB) em base64 para analise no app.
 */
export async function pcAnalyze({ bytes, name = 'firmware.bin' } = {}) {
  const tools = listTools();
  const data = asBytes(bytes);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'miragem-studio-'));
  const result = { ok: true, tools: { binwalk: !!tools.binwalk, unsquashfs: !!tools.unsquashfs, xz: !!tools.xz }, logs: [], extracted: [], tmp };
  try {
    const main = path.join(tmp, name.replace(/[^A-Za-z0-9_.-]/g, '_'));
    fs.writeFileSync(main, Buffer.from(data));
    if (tools.binwalk) {
      const r = await runCommand(tools.binwalk, [main], { timeoutMs: 90000, maxBytes: 1024 * 1024 });
      result.logs.push('$ binwalk ' + path.basename(main));
      result.logs.push((r.stdout || r.stderr || '').split('\n').slice(0, 120).join('\n'));
    } else result.logs.push(t('pcLogBinwalkMissing'));
    if (tools.unsquashfs) {
      const markers = scanMarkers(data, { end: Math.min(data.length, 256 * 1024 * 1024), limit: 16 }).filter((m) => m.format === 'squashfs');
      result.logs.push(t('pcLogSquashMarkers', { n: markers.length }));
      for (const m of markers.slice(0, 2)) {
        const sq = path.join(tmp, `squashfs_${m.offset}.bin`);
        fs.writeFileSync(sq, Buffer.from(data.subarray(m.offset)));
        const outDir = path.join(tmp, `unsquashfs_${m.offset}`);
        const r = await runCommand(tools.unsquashfs, ['-q', '-f', '-d', outDir, sq], { timeoutMs: 180000, maxBytes: 512 * 1024 });
        result.logs.push('$ ' + t('pcLogSquashfsResult', { offset: m.offset.toString(16), code: r.code, err: r.stderr ? r.stderr.split('\n')[0] : '' }));
        if (r.code === 0 && fs.existsSync(outDir)) {
          const files = walkFiles(outDir).filter((f) => f.size > 0 && f.size <= 24 * 1024 * 1024);
          const kernelish = files.filter((f) => /(uimage|zimage|vmlinux|^image$|kernel|boot\.img|linux)/i.test(path.basename(f.path)));
          const chosen = kernelish.length ? kernelish : files.filter((f) => /(etc\/build-info|etc\/BUILD_PLID|lib\/modules|proc)/i.test(f.path)).slice(0, 8);
          for (const f of chosen.slice(0, 10)) {
            const b = fs.readFileSync(f.full);
            result.extracted.push({ path: f.path, size: b.length, md5: md5(b), base64: bytesToBase64(b), kernelish: /(uimage|zimage|vmlinux|^image$|kernel|boot\.img|linux)/i.test(path.basename(f.path)) });
            result.logs.push(t('pcLogExtracted', { path: f.path, size: b.length }));
          }
          if (!chosen.length) result.logs.push(t('pcLogNoKernel'));
        }
      }
    } else result.logs.push(t('pcLogUnsquashMissing'));
    return result;
  } catch (e) {
    result.ok = false; result.error = e.message || String(e); result.logs.push(t('pcLogError', { err: result.error }));
    return result;
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export function readResourceFile(resourcesDir, name) {
  const safe = path.basename(String(name || ''));
  if (!safe || safe !== String(name)) throw new Error(t('nodeErrInvalidName'));
  const p = path.join(resourcesDir, safe);
  return fs.readFileSync(p);
}

export function defaultResourcesDir() {
  return path.join(WWW_DIR, 'resources');
}
