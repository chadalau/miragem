// native.js - transporte do renderer compartilhado: Electron (preload/IPC), Android (plugin Capacitor) ou Web fallback.
import { bytesToBase64, base64ToBytes, utf8Encode, utf8Decode, md5 } from './core/bytes.js';
import { getLocale, t } from './core/i18n.js';

function makePlugin() {
  try {
    const C = window.Capacitor;
    if (!C) return null;
    if (C.Plugins && C.Plugins.MiragemNative) return C.Plugins.MiragemNative;
    if (typeof C.registerPlugin === 'function') return C.registerPlugin('MiragemNative');
  } catch { /* ignore */ }
  return null;
}

function pluginErr(e) {
  const msg = e && (e.message || e.errorMessage || e.error || '') || String(e);
  const err = new Error(msg || t('nodeErrNative'));
  err.code = e && e.code;
  return err;
}

const electron = typeof window !== 'undefined' && window.MiragemNative && window.MiragemNative.platform === 'electron' ? window.MiragemNative : null;
const cap = !electron ? makePlugin() : null;

async function invoke(method, params = {}) {
  if (electron) return electron.call(method, { ...(params || {}), __locale: getLocale() });
  if (cap) {
    const fn = cap[method];
    if (typeof fn !== 'function') throw new Error('plugin Android sem metodo ' + method);
    try { return await fn.call(cap, params); } catch (e) { throw pluginErr(e); }
  }
  throw new Error('metodo nativo indisponivel neste ambiente: ' + method);
}

async function webFetchHttp({ method = 'GET', url, headers = {}, bodyBase64, timeoutMs = 15000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const body = bodyBase64 ? base64ToBytes(bodyBase64) : undefined;
    const r = await fetch(url, { method, headers, body: (method === 'GET' || method === 'HEAD') ? undefined : body, signal: ctrl.signal, cache: 'no-store', redirect: 'follow' });
    const ab = await r.arrayBuffer();
    const h = {};
    r.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
    return { status: r.status, statusText: r.statusText, headers: h, bodyBase64: bytesToBase64(new Uint8Array(ab)), url: r.url || url };
  } catch (e) {
    throw new Error(e && e.name === 'AbortError' ? `timeout apos ${timeoutMs} ms` : (e.message || String(e)));
  } finally { clearTimeout(timer); }
}

async function fetchResourceWeb(name) {
  const url = new URL('resources/' + encodeURIComponent(name), document.baseURI).toString();
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(t('nodeErrResource', { name, status: r.status }));
  const ab = await r.arrayBuffer();
  const bytes = new Uint8Array(ab);
  return { name, size: bytes.length, md5: md5(bytes), base64: bytesToBase64(bytes) };
}

function pickFileWeb({ multiple = false, filters = [], maxBytes = 300 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !!multiple;
    input.style.position = 'fixed'; input.style.left = '-9999px';
    let exts = [];
    for (const f of filters || []) for (const e of f.extensions || []) if (e !== '*') exts.push('.' + e);
    if (exts.length) input.accept = exts.join(',');
    let done = false;
    const finish = (val) => { if (done) return; done = true; try { input.remove(); } catch { /* ignore */ } resolve(val); };
    input.addEventListener('change', async () => {
      const files = [];
      for (const f of Array.from(input.files || [])) {
        if (f.size > maxBytes) { files.push({ name: f.name, size: f.size, error: `arquivo grande demais (${f.size} bytes)` }); continue; }
        const ab = await f.arrayBuffer();
        const bytes = new Uint8Array(ab);
        files.push({ name: f.name, size: bytes.length, md5: md5(bytes), base64: bytesToBase64(bytes) });
      }
      finish({ canceled: files.length === 0, files });
    });
    input.addEventListener('cancel', () => finish({ canceled: true, files: [] }));
    document.body.appendChild(input);
    input.click();
  });
}

function downloadWeb({ name = 'arquivo.bin', mime = 'application/octet-stream', base64 = '' }) {
  const bytes = base64ToBytes(base64);
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url); } catch { /* ignore */ } }, 1500);
  return { ok: true, path: `download:${name}`, bytes: bytes.length };
}

const lsKey = (k) => 'miragem.studio.secret.' + k;
const hasTcp = !!(electron || cap);

const transport = {
  platform: electron ? 'electron' : (cap ? 'android' : 'web'),
  hasNativeTcp: hasTcp,
  async http(params) {
    if (electron) return electron.call('http', { ...params, __locale: getLocale() });
    if (cap) { try { const p = { ...params, headersJson: JSON.stringify(params.headers || {}) }; return await cap.request(p); } catch (e) { throw pluginErr(e); } }
    return webFetchHttp(params);
  },
  async tcpOpen(params) { if (!hasTcp) throw new Error('TCP nativo indisponivel (roda no app PC/Android)'); return invoke('tcpOpen', params); },
  async tcpWrite(params) { if (!hasTcp) throw new Error('TCP nativo indisponivel'); return invoke('tcpWrite', params); },
  async tcpRead(params) { if (!hasTcp) throw new Error('TCP nativo indisponivel'); return invoke('tcpRead', params); },
  async tcpClose(params) { if (!hasTcp) return true; return invoke('tcpClose', params); },
  async probePort(params) {
    if (electron) return invoke('probePort', params);
    if (cap) { try { const r = await cap.probePort(params); return !!(r && r.open); } catch { return false; } }
    return false;
  },
  async scan(params) {
    if (electron) return invoke('scan', params);
    if (cap) { try { const r = await cap.scan({ hostsJson: JSON.stringify(params.hosts || []), portsJson: JSON.stringify(params.ports || []), timeoutMs: params.timeoutMs || 350 }); return (r && r.open) || []; } catch (e) { throw pluginErr(e); } }
    throw new Error('scan de LAN disponivel apenas no app PC/Android');
  },
  async localAddresses() {
    if (electron) return invoke('localAddresses', {});
    if (cap) { try { const r = await cap.localAddresses({}); return (r && r.addresses) || []; } catch { return []; } }
    return [];
  },
  async localInfo() {
    if (electron) return invoke('localInfo', {});
    if (cap) {
      let addresses = [];
      try { const r = await cap.localAddresses({}); addresses = (r && r.addresses) || []; } catch { /* ignore */ }
      return { platform: 'android', addresses: addresses || [], tools: {}, repo: null };
    }
    return { platform: 'web', addresses: [], tools: {}, repo: null };
  },
  async readResource(name) {
    if (electron) return invoke('resourceRead', { name });
    return fetchResourceWeb(name);
  },
  async openFile(opts = {}) {
    if (electron) return invoke('fileOpen', opts);
    return pickFileWeb(opts);
  },
  async saveFile({ name, mime = 'application/octet-stream', base64 = '' }) {
    if (electron) return invoke('fileSave', { name, mime, base64 });
    if (cap) { try { return await cap.saveFile({ name, mime, base64 }); } catch (e) { throw pluginErr(e); } }
    return downloadWeb({ name, mime, base64 });
  },
  async openExternal(url) {
    if (electron) return invoke('openExternal', { url });
    if (cap) { try { return await cap.openExternal({ url }); } catch (e) { throw pluginErr(e); } }
    window.open(url, '_blank', 'noopener');
    return { ok: true };
  },
  async secretSet(key, value) {
    if (electron) return invoke('secretSet', { key, value });
    if (cap) { try { return await cap.secretSet({ key, value }); } catch (e) { throw pluginErr(e); } }
    if (value) localStorage.setItem(lsKey(key), value); else localStorage.removeItem(lsKey(key));
    return { ok: true, encrypted: false };
  },
  async secretGet(key) {
    if (electron) return invoke('secretGet', { key });
    if (cap) { try { return await cap.secretGet({ key }); } catch (e) { throw pluginErr(e); } }
    const v = localStorage.getItem(lsKey(key));
    return v ? { ok: true, value: v } : { ok: false, value: '' };
  },
  async secretDel(key) {
    if (electron) return invoke('secretDel', { key });
    if (cap) { try { return await cap.secretDel({ key }); } catch (e) { throw pluginErr(e); } }
    localStorage.removeItem(lsKey(key));
    return { ok: true };
  },
  async xzDecompress(bytes) {
    if (!electron) return null;
    const r = await invoke('xzDecompress', { base64: bytesToBase64(bytes) });
    return r && r.ok ? base64ToBytes(r.base64) : null;
  },
  async pcAnalyze({ bytes, name }) {
    if (!electron) return null;
    return invoke('pcAnalyze', { base64: bytesToBase64(bytes), name });
  },
  async appInfo() {
    if (electron) return invoke('appInfo', {});
    if (cap) { try { return await cap.appInfo({}); } catch { return { platform: 'android', version: '1.0.11' }; } }
    return { platform: 'web', version: '1.0.11', os: navigator.platform || 'web' };
  },
  async startServers(params) {
    if (!electron) throw new Error('iniciar servidores locais esta disponivel apenas no app de PC');
    return invoke('startServers', params);
  },
  async runFallbackKernel(params) {
    if (!electron) throw new Error('fallback_kernel.py local esta disponivel apenas no app de PC');
    return invoke('runFallbackKernel', params);
  },
  async openGingaInstaller() {
    if (!electron) throw new Error('abrir installer local esta disponivel apenas no app de PC');
    return invoke('openGingaInstaller', {});
  },
};

window.MiragemTransport = transport;
export default transport;
