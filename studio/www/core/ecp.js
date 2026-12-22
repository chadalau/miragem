// ecp.js - External Control Protocol (Roku ECP, porta 8060): device-info, apps, keypress, launch.
import { httpSend, responseText } from './http.js';
import { t } from './i18n.js';

export function decodeXmlEntities(s) {
  return String(s ?? '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

export function xmlEscape(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Parser XML simples (tags folha do ECP Roku, inclusive aninhadas dentro de <device-info>). */
export function parseFlatXml(xml) {
  const out = {};
  const re = /<([A-Za-z_][\w:.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g;
  let m;
  while ((m = re.exec(String(xml ?? ''))) !== null) {
    const tag = m[1];
    if (tag.includes(':')) continue;
    const val = decodeXmlEntities(m[2].trim());
    out[tag] = val;
  }
  return out;
}

export function parseDeviceInfo(xml) {
  const f = parseFlatXml(xml);
  const bool = (v) => String(v).toLowerCase() === 'true' || v === '1';
  return {
    raw: f,
    modelNumber: f['model-number'] || f['modelNumber'] || '',
    modelName: f['model-name'] || f['friendly-model-name'] || '',
    vendorName: f['vendor-name'] || '',
    friendlyModelName: f['friendly-model-name'] || '',
    friendlyDeviceName: f['friendly-device-name'] || '',
    serialNumber: f['serial-number'] || '',
    deviceId: f['device-id'] || '',
    softwareVersion: f['software-version'] || f['ui-software-version'] || '',
    softwareBuild: f['software-build'] || '',
    buildNumber: f['build-number'] || '',
    uiBuildNumber: f['ui-build-number'] || '',
    developerEnabled: bool(f['developer-enabled']),
    powerMode: f['power-mode'] || '',
    uptime: f['uptime'] ? Number(f['uptime']) : null,
    networkType: f['network-type'] || '',
    country: f['country'] || '',
    locale: f['locale'] || '',
    timeZone: f['time-zone'] || '',
    isTv: f['is-tv'] === undefined ? null : bool(f['is-tv']),
    supportsEthernet: f['supports-ethernet'] === undefined ? null : bool(f['supports-ethernet']),
  };
}

export function parseApps(xml) {
  const apps = [];
  const re = /<app\b([^>]*)>([\s\S]*?)<\/app>/g;
  let m;
  while ((m = re.exec(String(xml ?? ''))) !== null) {
    const attrs = {};
    const are = /([\w:-]+)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = are.exec(m[1])) !== null) attrs[a[1]] = decodeXmlEntities(a[2]);
    apps.push({ id: attrs.id || '', type: attrs.type || '', version: attrs.version || '', name: decodeXmlEntities(m[2].trim()) });
  }
  return apps;
}

export function parseActiveApp(xml) {
  const f = parseFlatXml(xml);
  return { id: f.id || f.app || '', type: f.type || '', version: f.version || '', name: f.name || '' };
}

export function ecpBase(host, port = 8060) {
  return `http://${host}:${port}`;
}

/** true quando o ECP respondeu 403 (ex.: "Control by mobile apps" desativado/limitado). */
export function isEcpForbidden(res) {
  return !!res && (res.forbidden === true || Number(res.status) === 403);
}

export async function getDeviceInfo(transport, host, { port = 8060, timeoutMs = 4000 } = {}) {
  const url = `${ecpBase(host, port)}/query/device-info`;
  const t0 = Date.now();
  try {
    const r = await httpSend(transport, { url, timeoutMs });
    const text = responseText(r);
    if (r.status !== 200) return { ok: false, status: r.status, forbidden: r.status === 403, error: `HTTP ${r.status}`, text: text.slice(0, 300), ms: Date.now() - t0, url };
    const data = parseDeviceInfo(text);
    return { ok: true, status: r.status, data, ms: Date.now() - t0, url };
  } catch (e) {
    return { ok: false, error: e.message || String(e), ms: Date.now() - t0, url };
  }
}

export async function getApps(transport, host, { port = 8060, timeoutMs = 5000 } = {}) {
  const url = `${ecpBase(host, port)}/query/apps`;
  const t0 = Date.now();
  try {
    const r = await httpSend(transport, { url, timeoutMs });
    const text = responseText(r);
    if (r.status !== 200) return { ok: false, status: r.status, forbidden: r.status === 403, error: `HTTP ${r.status}`, text: text.slice(0, 300), ms: Date.now() - t0, url };
    return { ok: true, status: r.status, apps: parseApps(text), raw: text, ms: Date.now() - t0, url };
  } catch (e) {
    return { ok: false, error: e.message || String(e), ms: Date.now() - t0 };
  }
}

export async function getActiveApp(transport, host, { port = 8060, timeoutMs = 4000 } = {}) {
  try {
    const r = await httpSend(transport, { url: `${ecpBase(host, port)}/query/active-app`, timeoutMs });
    if (r.status !== 200) return { ok: false, status: r.status, forbidden: r.status === 403, error: `HTTP ${r.status}` };
    return { ok: true, status: r.status, data: parseActiveApp(responseText(r)) };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

/** keypress ECP: valida o token para nao injetar path/URL. */
export async function ecpKeypress(transport, host, key, { port = 8060, timeoutMs = 4000 } = {}) {
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(String(key))) return { ok: false, error: t('ecpErrInvalidKey') };
  const url = `${ecpBase(host, port)}/keypress/${encodeURIComponent(key)}`;
  try {
    const r = await httpSend(transport, { method: 'POST', url, headers: { 'Content-Length': '0' }, timeoutMs });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, forbidden: r.status === 403, key, url };
  } catch (e) {
    return { ok: false, error: e.message || String(e), key };
  }
}

export async function ecpKeydown(transport, host, key, { port = 8060, timeoutMs = 4000 } = {}) {
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(String(key))) return { ok: false, error: t('ecpErrInvalidKey') };
  try {
    const r = await httpSend(transport, { method: 'POST', url: `${ecpBase(host, port)}/keydown/${encodeURIComponent(key)}`, headers: { 'Content-Length': '0' }, timeoutMs });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, forbidden: r.status === 403 };
  } catch (e) { return { ok: false, error: e.message || String(e) }; }
}

export async function ecpKeyup(transport, host, key, { port = 8060, timeoutMs = 4000 } = {}) {
  if (!/^[A-Za-z0-9_.-]{1,40}$/.test(String(key))) return { ok: false, error: t('ecpErrInvalidKey') };
  try {
    const r = await httpSend(transport, { method: 'POST', url: `${ecpBase(host, port)}/keyup/${encodeURIComponent(key)}`, headers: { 'Content-Length': '0' }, timeoutMs });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, forbidden: r.status === 403 };
  } catch (e) { return { ok: false, error: e.message || String(e) }; }
}

/** POST /launch/<id> (id validado). */
export async function ecpLaunch(transport, host, id, { port = 8060, timeoutMs = 5000 } = {}) {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(String(id))) return { ok: false, error: t('ecpErrInvalidId') };
  const url = `${ecpBase(host, port)}/launch/${encodeURIComponent(id)}`;
  try {
    const r = await httpSend(transport, { method: 'POST', url, headers: { 'Content-Length': '0' }, timeoutMs });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, forbidden: r.status === 403, id };
  } catch (e) {
    return { ok: false, error: e.message || String(e), id };
  }
}

/** POST /launch/dev (atalho do sideload). */
export async function ecpLaunchDev(transport, host, opts = {}) {
  return ecpLaunch(transport, host, 'dev', opts);
}

export function maskSerial(s) {
  const v = String(s || '');
  if (v.length <= 4) return v ? '••••' : '';
  return v.slice(0, 3) + '••••' + v.slice(-3);
}

export function maskMac(s) {
  const v = String(s || '');
  if (v.length < 6) return v ? '••••' : '';
  return v.slice(0, 5) + ':••:••:••' + v.slice(-3);
}
