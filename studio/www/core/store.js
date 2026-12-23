// store.js - Loja do Miragem Studio: catalogo GitHub (miragem-apps), slots
// seguros e acoes de instalar/remover via manager (miragemd 8090).
import { httpSend, responseText } from './http.js';
import { utf8Encode, asBytes, md5 } from './bytes.js';
import { managerGetJson, managerBase } from './manager.js';
import { t } from './i18n.js';

export const DEFAULT_STORE_URL = 'https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/index.json';
export const STORE_CATALOG_URL = DEFAULT_STORE_URL;

const SAFE_ID = /^[A-Za-z0-9_.-]{1,64}$/;

export function storeBaseUrl(storeUrl) {
  const clean = String(storeUrl || DEFAULT_STORE_URL).replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (/\/[^/]+\.[^/]+$/.test(clean) || /\/index\.json$/i.test(clean)) return clean.replace(/\/[^/]*$/, '');
  return clean;
}

export function resolveAppPackageUrl(app, baseUrl = '') {
  if (!app || typeof app !== 'object') return '';
  if (app._pkgUrl) return app._pkgUrl;
  const rel = app.url || app.package || '';
  if (!rel) return '';
  if (/^https?:\/\//i.test(rel)) return rel;
  const b = String(baseUrl || '').replace(/\/+$/, '');
  return b ? b + '/' + rel.replace(/^\/+/, '') : rel;
}

export function normalizeStoreApp(raw, { baseUrl = '', repoName = '', repoUrl = '' } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.app_id || '').trim();
  if (!id || id === '.' || id === '..' || !SAFE_ID.test(id)) return null;
  const app = {
    id,
    name: String(raw.name || raw.title || id),
    title: String(raw.title || raw.name || id),
    subtitle: String(raw.subtitle || ''),
    description: String(raw.description || ''),
    warning: String(raw.warning || ''),
    version: String(raw.version || ''),
    kind: String(raw.kind || ''),
    package: String(raw.package || ''),
    url: String(raw.url || ''),
    size: Number(raw.size || 0) || 0,
    md5: String(raw.md5 || ''),
    target: String(raw.target || 'auto'),
    target_hint: String(raw.target_hint || ''),
    entry: String(raw.entry || ''),
    author: String(raw.author || ''),
    experimental: !!raw.experimental,
    requires_root: !!raw.requires_root,
    compatible: raw.compatible !== undefined ? String(raw.compatible) : '',
    installed: false,
    live: false,
    slot: '',
    runtime_id: '',
    _repoName: repoName,
    _repoUrl: repoUrl,
    _base: baseUrl,
  };
  app._pkgUrl = resolveAppPackageUrl(app, baseUrl);
  return app;
}

export function parseStoreCatalog(text, { baseUrl = '', repoName = '', repoUrl = '' } = {}) {
  let doc = text;
  if (typeof text === 'string') {
    try { doc = JSON.parse(text); } catch (e) { return { ok: false, errorKey: 'storeErrInvalidJson', error: String(e.message || e), apps: [], meta: null, errors: [] }; }
  }
  if (!doc || typeof doc !== 'object') return { ok: false, errorKey: 'storeErrInvalidJson', error: 'catalogo invalido', apps: [], meta: null, errors: [] };
  const list = Array.isArray(doc.apps) ? doc.apps : [];
  if (!Array.isArray(doc.apps)) return { ok: false, errorKey: 'storeErrNoApps', error: t('storeErrNoApps'), apps: [], meta: null, errors: [] };
  const apps = [];
  const errors = [];
  const seen = new Set();
  for (const raw of list) {
    const app = normalizeStoreApp(raw, { baseUrl, repoName, repoUrl });
    if (!app) { errors.push(String(raw?.id || raw?.name || '?')); continue; }
    if (seen.has(app.id)) { errors.push(`${app.id} duplicado`); continue; }
    seen.add(app.id);
    apps.push(app);
  }
  return {
    ok: true,
    apps,
    errors,
    meta: {
      schema: doc.schema || 1,
      name: String(doc.name || 'Miragem Apps'),
      description: String(doc.description || ''),
      updated: String(doc.updated || ''),
      notes: String(doc.notes || ''),
    },
  };
}

export function storeErrorKeyFromStatus(status) {
  if (status === 403) return 'storeErr403';
  if (status === 404) return 'storeErr404';
  if (status === 429) return 'storeErr429';
  if (status >= 500) return 'storeErrServer';
  return 'storeErrHttp';
}

/** Busca o catalogo GitHub via transporte (Electron/Android/Web/Node). */
export async function fetchStoreCatalog(transport, { storeUrl = DEFAULT_STORE_URL, timeoutMs = 12000 } = {}) {
  const url = String(storeUrl || DEFAULT_STORE_URL);
  const baseUrl = storeBaseUrl(url);
  let r;
  try {
    r = await httpSend(transport, {
      method: 'GET', url, timeoutMs, maxBytes: 4 * 1024 * 1024,
      headers: { Accept: 'application/json', 'User-Agent': 'Miragem-Studio' },
    });
  } catch (e) {
    return { ok: false, offline: true, errorKey: 'storeErrOffline', error: e.message || String(e), apps: [], meta: null, errors: [] };
  }
  const text = responseText(r);
  if (r.status < 200 || r.status >= 300) {
    const key = storeErrorKeyFromStatus(r.status);
    return { ok: false, status: r.status, forbidden: r.status === 403, errorKey: key, error: `HTTP ${r.status}`, apps: [], meta: null, errors: [], text: text.slice(0, 400) };
  }
  const parsed = parseStoreCatalog(text, { baseUrl, repoName: 'GitHub', repoUrl: url });
  return { ...parsed, status: r.status, url };
}

export function parseInstalledApps(statusPayload) {
  const installed = {};
  let src = statusPayload;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch { src = null; } }
  if (src && typeof src === 'object' && !Array.isArray(src) && src.status !== undefined) {
    let st = src.status;
    if (typeof st === 'string') { try { st = JSON.parse(st); } catch { st = null; } }
    if (st && typeof st === 'object') src = st;
  }
  if (!src || typeof src !== 'object') return installed;
  const keys = ['installed', 'installed_apps', 'custom', 'custom_apps', 'enabled', 'apps'];
  let container = null;
  for (const k of keys) { if (src[k] !== undefined) { container = src[k]; break; } }
  if (!container) return installed;
  const add = (obj, fallbackId = '') => {
    if (typeof obj === 'string') { if (obj) installed[obj] = { id: obj }; return; }
    if (!obj || typeof obj !== 'object') return;
    if (obj.installed === false || obj.enabled === false) return;
    const id = String(obj.id || obj.app_id || obj.app || fallbackId || '').trim();
    if (!id) return;
    installed[id] = {
      ...obj,
      id,
      slot: String(obj.slot || obj.runtime_id || ''),
      runtime_id: String(obj.runtime_id || obj.slot || ''),
      live: obj.live === true || obj.live === 1 || /^(1|true)$/i.test(String(obj.live ?? '')),
      hidden: obj.hidden === true || obj.hidden === 1 || /^(1|true)$/i.test(String(obj.hidden ?? '')),
    };
  };
  if (Array.isArray(container)) {
    for (const it of container) add(it);
  } else if (typeof container === 'object') {
    for (const [k, v] of Object.entries(container)) {
      if (v && typeof v === 'object') add(v, k);
      else if (v === true || typeof v === 'string' || typeof v === 'number') add({ id: k }, k);
    }
  }
  return installed;
}

export function normalizeSlot(raw) {
  if (typeof raw === 'string') return { value: raw, id: raw, title: raw, kind: '', hidden: false, safe: false, recommended: false, ndk: false, protected: false, used_by: '' };
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.value || raw.id || raw.slot || raw.plugin || '').trim();
  if (!id) return null;
  const flag = (v) => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v ?? ''));
  return {
    value: id,
    id,
    title: String(raw.title || raw.name || raw.label || raw.description || id),
    kind: String(raw.kind || ''),
    hidden: flag(raw.hidden),
    safe: flag(raw.safe),
    recommended: flag(raw.recommended),
    ndk: flag(raw.ndk),
    protected: flag(raw.protected),
    used_by: String(raw.used_by || ''),
    raw,
  };
}

export function parseSlotsPayload(payload) {
  const out = [];
  const seen = new Set();
  const add = (it) => {
    const s = normalizeSlot(it);
    if (!s || seen.has(s.value)) return;
    seen.add(s.value);
    out.push(s);
  };
  let src = payload;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch { return out; } }
  if (src && typeof src === 'object' && !Array.isArray(src) && src.slots !== undefined) src = src.slots;
  if (Array.isArray(src)) {
    for (const it of src) {
      if (it && typeof it === 'object' && Array.isArray(it.slots)) for (const x of it.slots) add(x);
      else add(it);
    }
  }
  return out;
}

/** Slots seguros: safe + hidden, nunca protegidos/em uso/dev/sistema. */
export function filterSafeSlots(slots) {
  const list = (slots || []).map(normalizeSlot).filter(Boolean);
  return list.filter((s) => {
    if (!s.safe) return false;
    if (s.protected) return false;
    if (s.used_by) return false;
    if (s.value === 'dev') return false;
    if (!s.hidden) return false;
    return true;
  });
}

/** Le estado de apps + slots do manager (/api/apps). */
export async function getStoreManagerState(transport, host, { port = 8090, timeoutMs = 45000 } = {}) {
  const r = await managerGetJson(transport, host, '/api/apps', { port, timeoutMs });
  if (!r.ok || !r.json) return { ok: false, error: r.error || `HTTP ${r.status || '?'}`, status: r.status || 0, installed: {}, slots: [] };
  const installed = parseInstalledApps(r.json);
  let slots = parseSlotsPayload(r.json);
  if (!slots.length) {
    const rawStatus = typeof r.json.status === 'string' ? (() => { try { return JSON.parse(r.json.status); } catch { return null; } })() : r.json.status;
    if (rawStatus) slots = parseSlotsPayload(rawStatus);
  }
  return { ok: true, installed, slots, raw: r.json, helper: r.json.helper !== false };
}

export function applyInstalledState(apps, installedMap = {}) {
  const installed = installedMap || {};
  const list = Array.isArray(apps) ? apps : [];
  return list.map((a) => {
    const inf = installed[a.id];
    if (!inf) return { ...a, installed: false, live: false, slot: '', runtime_id: '' };
    return {
      ...a,
      installed: true,
      live: !!inf.live,
      slot: String(inf.slot || ''),
      runtime_id: String(inf.runtime_id || inf.slot || ''),
      installedInfo: inf,
    };
  });
}

function parseAppsActionResponse(r, fallback = {}) {
  let outer = r.json;
  if (!outer && typeof r.text === 'string') { try { outer = JSON.parse(r.text); } catch { outer = null; } }
  let inner = null;
  let ok = !!(r.status >= 200 && r.status < 300 && outer && outer.ok !== false);
  let err = '';
  let raw = '';
  if (outer) {
    const out = outer.output !== undefined ? String(outer.output) : '';
    if (out) {
      raw = out;
      try { inner = JSON.parse(out.trim()); } catch { inner = null; }
    }
    if (inner && typeof inner === 'object') {
      if (inner.ok === false) ok = false;
      if (!ok) err = String(inner.error || inner.msg || '');
    }
    if (!ok && !err) err = String(outer.msg || outer.error || rawsafe(r.text, 200) || '');
    if (ok && inner && inner.ok !== false) {
      // inner ok true
    }
  } else {
    ok = false;
    err = r.error || `HTTP ${r.status || '?'}`;
  }
  return {
    ok,
    slot: String(inner?.slot || outer?.slot || fallback.slot || ''),
    already: !!inner?.already,
    inner,
    outer,
    output: raw || r.text || '',
    error: ok ? '' : (err || r.error || `HTTP ${r.status || '?'}`),
    status: r.status || 0,
  };
}

function rawsafe(s, n = 200) { return String(s || '').replace(/\s+/g, ' ').slice(0, n); }

/** Download do ZIP do app (com limite/opcional md5) e upload ao manager. */
export async function downloadStorePackage(transport, app, { timeoutMs = 120000, onProgress = () => {} } = {}) {
  const url = app._pkgUrl || resolveAppPackageUrl(app, app._base || '');
  if (!url) return { ok: false, errorKey: 'storeErrNoPkg', error: t('storeErrNoPkg') };
  onProgress(t('storeLogDownloading', { name: app.name || app.id }), 'info');
  let r;
  try {
    r = await httpSend(transport, { method: 'GET', url, timeoutMs, maxBytes: 40 * 1024 * 1024, headers: { 'User-Agent': 'Miragem-Studio' } });
  } catch (e) {
    return { ok: false, offline: true, errorKey: 'storeErrDownloadOffline', error: e.message || String(e) };
  }
  if (r.status < 200 || r.status >= 300) {
    const key = storeErrorKeyFromStatus(r.status);
    return { ok: false, status: r.status, forbidden: r.status === 403, errorKey: key, error: `HTTP ${r.status}` };
  }
  const bytes = asBytes(r.body || new Uint8Array(0));
  if (!bytes.length) return { ok: false, errorKey: 'storeErrEmptyPkg', error: t('storeErrEmptyPkg') };
  if (app.size && Number(app.size) > 0 && bytes.length !== Number(app.size)) {
    return { ok: false, errorKey: 'storeErrSize', error: t('storeErrSize', { got: bytes.length, exp: app.size }) };
  }
  const gotMd5 = md5(bytes);
  if (app.md5 && String(app.md5).toLowerCase() !== gotMd5) {
    return { ok: false, errorKey: 'storeErrMd5', error: t('storeErrMd5', { got: gotMd5, exp: app.md5 }) };
  }
  onProgress(t('storeLogDownloaded', { name: app.name || app.id, size: bytes.length, md5: gotMd5 }), 'ok');
  return { ok: true, bytes, size: bytes.length, md5: gotMd5, url };
}

export async function uploadStorePackage(transport, host, { id, bytes, port = 8090, timeoutMs = 120000 } = {}) {
  if (!SAFE_ID.test(String(id || ''))) return { ok: false, error: 'id invalido' };
  const url = managerBase(host, port) + '/api/store/package/' + encodeURIComponent(id);
  try {
    const r = await httpSend(transport, {
      method: 'POST', url, timeoutMs, maxBytes: 1024 * 1024,
      headers: { 'Content-Type': 'application/octet-stream' },
      body: asBytes(bytes),
    });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if (r.status < 200 || r.status >= 300 || !json || json.ok === false) {
      return { ok: false, status: r.status, error: json?.msg || json?.error || rawsafe(text) || `HTTP ${r.status}`, json };
    }
    return { ok: true, bytes: Number(json.bytes || 0), path: String(json.path || ''), json };
  } catch (e) {
    return { ok: false, offline: true, error: e.message || String(e) };
  }
}

export async function installStoreAppEndpoint(transport, host, { id, slot = '', port = 8090, timeoutMs = 210000 } = {}) {
  if (!SAFE_ID.test(String(id || ''))) return { ok: false, error: 'id invalido' };
  if (slot && !SAFE_ID.test(String(slot))) return { ok: false, error: 'slot invalido' };
  const q = slot ? ('?slot=' + encodeURIComponent(slot)) : '';
  const url = managerBase(host, port) + '/api/apps/install/' + encodeURIComponent(id) + q;
  const form = new URLSearchParams();
  if (slot) form.set('slot', slot);
  try {
    const r = await httpSend(transport, {
      method: 'POST', url, timeoutMs, maxBytes: 2 * 1024 * 1024,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: utf8Encode(form.toString()),
    });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return parseAppsActionResponse({ status: r.status, json, text }, { slot });
  } catch (e) {
    return { ok: false, error: e.message || String(e), offline: true };
  }
}

export async function removeStoreAppEndpoint(transport, host, { id, port = 8090, timeoutMs = 210000 } = {}) {
  if (!SAFE_ID.test(String(id || ''))) return { ok: false, error: 'id invalido' };
  const url = managerBase(host, port) + '/api/apps/remove/' + encodeURIComponent(id);
  try {
    const r = await httpSend(transport, {
      method: 'POST', url, timeoutMs, maxBytes: 2 * 1024 * 1024,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new Uint8Array(0),
    });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return parseAppsActionResponse({ status: r.status, json, text }, {});
  } catch (e) {
    return { ok: false, error: e.message || String(e), offline: true };
  }
}

/** Fluxo completo: baixar ZIP, validar, enviar ao manager e instalar no slot. */
export async function installStoreApp(transport, host, { app, slot = '', port = 8090, onProgress = () => {}, onLog = () => {} } = {}) {
  const log = (m, lv = 'info') => { try { onLog(m, lv); } catch { /* ignore */ } try { onProgress(m, lv); } catch { /* ignore */ } };
  if (!app) return { ok: false, error: 'app invalido' };
  if (slot) {
    if (!SAFE_ID.test(slot) || slot === 'dev') return { ok: false, error: 'slot protegido/invalido' };
  }
  log(t('storeLogInstallStart', { name: app.name || app.id, slot: slot || t('storeSlotAuto') }), 'info');
  const dl = await downloadStorePackage(transport, app, { onProgress: log });
  if (!dl.ok) { log(t('storeLogFail', { err: dl.error || dl.errorKey || '?' }), 'error'); return dl; }
  const up = await uploadStorePackage(transport, host, { id: app.id, bytes: dl.bytes, port });
  if (!up.ok) { log(t('storeLogUploadFail', { err: up.error || '?' }), 'error'); return { ok: false, stage: 'upload', error: up.error, status: up.status }; }
  log(t('storeLogUploaded', { id: app.id, bytes: up.bytes }), 'ok');
  const inst = await installStoreAppEndpoint(transport, host, { id: app.id, slot, port });
  if (!inst.ok) { log(t('storeLogInstallFail', { err: inst.error || '?' }), 'error'); return { ...inst, stage: 'install', pkgBytes: dl.size, pkgMd5: dl.md5 }; }
  log(t('storeLogInstalled', { name: app.name || app.id, slot: inst.slot || slot || 'auto', already: inst.already ? t('storeAlready') : '' }), 'ok');
  return { ...inst, pkgBytes: dl.size, pkgMd5: dl.md5 };
}

export async function removeStoreApp(transport, host, { app, id = '', port = 8090, onLog = () => {} } = {}) {
  const aid = id || app?.id || '';
  const name = app?.name || aid;
  onLog(t('storeLogRemoveStart', { name }), 'info');
  const res = await removeStoreAppEndpoint(transport, host, { id: aid, port });
  if (res.ok) onLog(t('storeLogRemoved', { name }), 'ok');
  else onLog(t('storeLogRemoveFail', { name, err: res.error || '?' }), 'error');
  return res;
}

export async function fetchStoreRepos(transport, host, { port = 8090, timeoutMs = 4000 } = {}) {
  const r = await managerGetJson(transport, host, '/api/store/repos', { port, timeoutMs });
  if (r.ok && r.json) return { ok: true, repos: Array.isArray(r.json.repos) ? r.json.repos : [] };
  return { ok: false, repos: [], error: r.error || `HTTP ${r.status || '?'}` };
}
