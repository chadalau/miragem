// main.mjs - processo principal do Miragem Studio (Electron, PC Linux/Windows/macOS).
import { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Menu } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import * as io from './node-io.mjs';
import { bytesToBase64, base64ToBytes, md5 } from '../www/core/bytes.js';
import { t, setLocale } from '../www/core/i18n.js';

const STUDIO_DIR = io.STUDIO_DIR;
const WWW_DIR = io.WWW_DIR;
let mainWindow = null;

function findRepo() {
  const cands = [];
  if (process.env.MIRAGEM_REPO) cands.push(process.env.MIRAGEM_REPO);
  cands.push(path.resolve(STUDIO_DIR, '..'));
  cands.push(process.cwd());
  cands.push(path.resolve(STUDIO_DIR, '..', '..'));
  const seen = new Set();
  for (const c of cands) {
    if (!c) continue;
    const dir = path.resolve(c);
    if (seen.has(dir)) continue;
    seen.add(dir);
    const hasTools = fs.existsSync(path.join(dir, 'tools', 'start_servers.sh'));
    const hasInstaller = fs.existsSync(path.join(dir, 'app', 'installer.html'));
    const hasFallback = fs.existsSync(path.join(dir, 'tools', 'fallback_kernel.py'));
    if (hasTools || hasInstaller || hasFallback) {
      return {
        dir,
        hasStartServers: hasTools, hasInstaller, hasFallback,
        installerPath: path.join(dir, 'app', 'installer.html'),
        startServersPath: path.join(dir, 'tools', 'start_servers.sh'),
        fallbackPath: path.join(dir, 'tools', 'fallback_kernel.py'),
      };
    }
  }
  return null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320, height: 880, minWidth: 960, minHeight: 640,
    backgroundColor: '#0d0a14',
    title: 'Miragem Studio',
    icon: path.join(WWW_DIR, 'assets', 'logo.png'),
    webPreferences: {
      preload: path.join(STUDIO_DIR, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
    },
  });
  mainWindow.loadFile(path.join(WWW_DIR, 'index.html'));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

// ---------- segredos (token GitHub) com safeStorage -------------------------
function secretsFile() { return path.join(app.getPath('userData'), 'secrets.json'); }
function readSecrets() {
  try { return JSON.parse(fs.readFileSync(secretsFile(), 'utf8')) || {}; } catch { return {}; }
}
function writeSecrets(obj) {
  const f = secretsFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(obj), { mode: 0o600 });
  try { fs.chmodSync(f, 0o600); } catch { /* ignore */ }
}

// ---------- IPC unico --------------------------------------------------------
async function handleCall(method, params = {}) {
  switch (method) {
    case 'appInfo':
      return {
        platform: 'electron', version: app.getVersion(), os: process.platform, arch: process.arch,
        electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
        isPackaged: app.isPackaged, resourcesDir: path.join(WWW_DIR, 'resources'),
      };
    // transporte
    case 'http': return io.httpRequest(params);
    case 'tcpOpen': return io.tcpOpen(params);
    case 'tcpWrite': return io.tcpWrite(params);
    case 'tcpRead': return io.tcpRead(params);
    case 'tcpClose': return io.tcpClose(params);
    case 'probePort': return io.probePort(params);
    case 'scan': return io.scan(params);
    case 'localAddresses': return io.localAddresses();
    case 'resourceRead': {
      const buf = io.readResourceFile(path.join(WWW_DIR, 'resources'), params.name);
      return { name: params.name, size: buf.length, md5: md5(buf), base64: bytesToBase64(buf) };
    }
    // arquivos
    case 'fileOpen': {
      const filters = Array.isArray(params.filters) && params.filters.length ? params.filters : [
        { name: t('filterKernelFirmware'), extensions: ['roku', 'bin', 'img', 'elf', 'uimage', 'zimage', 'gz', 'xz', 'zip', 'map', 'txt'] },
        { name: t('filterAll'), extensions: ['*'] },
      ];
      const r = await dialog.showOpenDialog(mainWindow || undefined, {
        title: params.title || t('dialogOpenTitle'), properties: params.multiple ? ['openFile', 'multiSelections'] : ['openFile'], filters,
      });
      if (r.canceled || !r.filePaths.length) return { canceled: true, files: [] };
      const maxBytes = params.maxBytes || 300 * 1024 * 1024;
      const files = [];
      for (const fp of r.filePaths) {
        const st = fs.statSync(fp);
        if (st.size > maxBytes) { files.push({ name: path.basename(fp), path: fp, size: st.size, error: t('nodeErrFileBig', { size: st.size }) }); continue; }
        const buf = fs.readFileSync(fp);
        files.push({ name: path.basename(fp), path: fp, size: buf.length, md5: md5(buf), base64: bytesToBase64(buf) });
      }
      return { canceled: false, files };
    }
    case 'fileSave': {
      const r = await dialog.showSaveDialog(mainWindow || undefined, {
        title: params.title || t('dialogSaveTitle'), defaultPath: params.name || t('defaultFileName'),
        filters: params.filters || [{ name: t('filterAll'), extensions: ['*'] }],
      });
      if (r.canceled || !r.filePath) return { canceled: true };
      fs.writeFileSync(r.filePath, Buffer.from(params.base64 || '', 'base64'));
      return { canceled: false, path: r.filePath, bytes: fs.statSync(r.filePath).size };
    }
    // links externos
    case 'openExternal': {
      const url = String(params.url || '');
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: t('mainErrOnlyHttp') };
      await shell.openExternal(url);
      return { ok: true, url };
    }
    case 'openGingaInstaller': {
      const repo = findRepo();
      if (!repo || !repo.hasInstaller) return { ok: false, error: t('nodeErrGingaMissing') };
      const url = pathToFileURL(repo.installerPath).toString();
      await shell.openExternal(url);
      return { ok: true, path: repo.installerPath, url };
    }
    // segredos
    case 'secretSet': {
      const key = String(params.key || '');
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) throw new Error(t('mainErrInvalidKey'));
      const store = readSecrets();
      const value = String(params.value || '');
      if (!value) { delete store[key]; writeSecrets(store); return { ok: true, removed: true }; }
      let enc = false, stored = value;
      try {
        if (safeStorage.isEncryptionAvailable()) { stored = safeStorage.encryptString(value).toString('base64'); enc = true; }
      } catch { /* fallback: arquivo 600 sem log */ }
      store[key] = { v: stored, enc, ts: Date.now() };
      writeSecrets(store);
      return { ok: true, encrypted: enc };
    }
    case 'secretGet': {
      const key = String(params.key || '');
      const store = readSecrets();
      const rec = store[key];
      if (!rec) return { ok: false, value: '' };
      try {
        if (rec.enc) return { ok: true, value: safeStorage.decryptString(Buffer.from(rec.v, 'base64')) };
        return { ok: true, value: String(rec.v || '') };
      } catch (e) { return { ok: false, value: '', error: t('mainErrSecretDecrypt') }; }
    }
    case 'secretDel': {
      const key = String(params.key || '');
      const store = readSecrets();
      delete store[key]; writeSecrets(store);
      return { ok: true };
    }
    // ferramentas/PC
    case 'localInfo': {
      const repo = findRepo();
      return {
        platform: process.platform, arch: process.arch, hostname: os.hostname(),
        addresses: io.localAddresses(), tools: io.listTools(),
        repo: repo ? { dir: repo.dir, hasStartServers: repo.hasStartServers, hasInstaller: repo.hasInstaller, hasFallback: repo.hasFallback } : null,
      };
    }
    case 'startServers': {
      const repo = findRepo();
      if (!repo || !repo.hasStartServers) return { ok: false, error: t('mainErrStartMissing') };
      const host = String(params.host || '');
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { ok: false, error: t('mainErrInvalidIp') };
      const env = {
        ROKU_HOST: host,
        ROKU_TARGET: params.target || 'h536x-15.0.4.5537',
        ROKU_STATE_DIR: params.stateDir || process.env.ROKU_STATE_DIR || '/tmp/opencode',
      };
      if (params.pcIp) env.ROKU_PC_IP = String(params.pcIp);
      const r = await io.runCommand('bash', [repo.startServersPath], { env, timeoutMs: 60000, maxBytes: 1024 * 1024 });
      return { ok: r.code === 0, code: r.code, timedOut: !!r.timedOut, output: (r.stdout || '') + (r.stderr || ''), script: repo.startServersPath, env: { ...env, ROKU_PC_IP: env.ROKU_PC_IP || '(auto)' } };
    }
    case 'runFallbackKernel': {
      const repo = findRepo();
      if (!repo || !repo.hasFallback) return { ok: false, error: t('mainErrFallbackMissing') };
      const host = String(params.host || '');
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { ok: false, error: t('mainErrInvalidIp') };
      const port = Number(params.port) || 2223;
      const out = fs.mkdtempSync(path.join(os.tmpdir(), 'miragem-studio-fallback-'));
      const python = io.findTool('python3') || 'python3';
      const r = await io.runCommand(python, [repo.fallbackPath, '--host', host, '--port', String(port), '--out', out], { timeoutMs: 240000, maxBytes: 2 * 1024 * 1024 });
      const output = (r.stdout || '') + (r.stderr || '');
      let collect = null, draft = null;
      try { collect = JSON.parse(fs.readFileSync(path.join(out, 'collect.json'), 'utf8')); } catch { /* ignore */ }
      try { draft = JSON.parse(fs.readFileSync(path.join(out, 'kernels.draft.json'), 'utf8')); } catch { /* ignore */ }
      return { ok: r.code === 0, code: r.code, timedOut: !!r.timedOut, output: output.slice(-12000), outDir: out, collect, draft };
    }
    case 'xzDecompress': {
      const out = await io.xzDecompressStream(base64ToBytes(params.base64 || ''));
      if (!out) return { ok: false, base64: '' };
      return { ok: true, base64: bytesToBase64(out), size: out.length };
    }
    case 'pcAnalyze': {
      const r = await io.pcAnalyze({ bytes: base64ToBytes(params.base64 || ''), name: params.name || 'firmware.bin' });
      return r;
    }
    case 'toolsList': return io.listTools();
    default:
      throw new Error(t('nodeErrUnknownIpc', { method }));
  }
}

const gotLock = app.requestSingleInstanceLock ? app.requestSingleInstanceLock() : true;
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.whenReady().then(() => {
    app.setName('Miragem Studio');
    Menu.setApplicationMenu(null);
    ipcMain.handle('miragem:call', async (_event, method, params) => {
      try {
        if (params && params.__locale) setLocale(params.__locale);
        return await handleCall(method, params);
      }
      catch (e) { return { __error: String(e && e.message ? e.message : e) }; }
    });
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { io.tcpCloseAll(); if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { io.tcpCloseAll(); });
}
