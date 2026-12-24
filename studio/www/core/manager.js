// manager.js - API do gerenciador miragemd na TV (porta 8090).
import { httpSend, responseText } from './http.js';
import { utf8Encode } from './bytes.js';
import { t } from './i18n.js';

export function managerBase(host, port = 8090) {
  return `http://${host}:${port}`;
}

export async function managerGetJson(transport, host, path, { port = 8090, timeoutMs = 4000 } = {}) {
  const url = managerBase(host, port) + path;
  try {
    const r = await httpSend(transport, { url, timeoutMs, headers: { Accept: 'application/json' } });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* pagina html ou erro */ }
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json, text, url };
  } catch (e) {
    return { ok: false, error: e.message || String(e), url };
  }
}

export async function getManagerStatus(transport, host, { port = 8090, timeoutMs = 3500 } = {}) {
  const r = await managerGetJson(transport, host, '/api/status', { port, timeoutMs });
  if (r.ok && r.json) return { ok: true, status: r.status, data: r.json, url: r.url };
  return { ok: false, status: r.status, error: r.error || `HTTP ${r.status || '?'}`, url: r.url };
}

export async function getSuperroot(transport, host, { port = 8090, timeoutMs = 3500 } = {}) {
  const r = await managerGetJson(transport, host, '/api/superroot', { port, timeoutMs });
  if (r.ok && r.json) return { ok: true, status: r.status, data: r.json, url: r.url };
  return { ok: false, status: r.status, error: r.error || `HTTP ${r.status || '?'}`, url: r.url };
}

export async function getSysinfo(transport, host, { port = 8090, timeoutMs = 3500 } = {}) {
  const r = await managerGetJson(transport, host, '/api/sysinfo', { port, timeoutMs });
  if (r.ok && r.json) return { ok: true, status: r.status, data: r.json };
  return { ok: false, status: r.status, error: r.error || `HTTP ${r.status || '?'}` };
}

export async function getDiag(transport, host, { port = 8090, timeoutMs = 5000 } = {}) {
  const r = await managerGetJson(transport, host, '/api/diag', { port, timeoutMs });
  if (r.ok && r.json) return { ok: true, status: r.status, data: r.json };
  return { ok: false, status: r.status, error: r.error || `HTTP ${r.status || '?'}` };
}

export async function getLogs(transport, host, { port = 8090, timeoutMs = 5000 } = {}) {
  const r = await managerGetJson(transport, host, '/api/logs', { port, timeoutMs });
  if (r.ok) return { ok: true, status: r.status, data: r.json || r.text };
  return { ok: false, status: r.status, error: r.error || `HTTP ${r.status || '?'}` };
}

/** GET /api/persistence (miragemd novo): capacidade do hook + estado/target. */
export async function getPersistence(transport, host, { port = 8090, timeoutMs = 4500 } = {}) {
  const r = await managerGetJson(transport, host, '/api/persistence', { port, timeoutMs });
  // miragemd antigo responde 200 {"ok":false,"msg":"acao desconhecida"} para rota
  // desconhecida; so aceita payload real de persistencia.
  if (r.ok && r.json && r.json.ok !== false && (r.json.mechanism_present !== undefined || r.json.capability || r.json.persist_state)) {
    return { ok: true, status: r.status, data: r.json, url: r.url };
  }
  return { ok: false, status: r.status, error: (r.json && (r.json.msg || r.json.error)) || r.error || `HTTP ${r.status || '?'}`, url: r.url };
}

/** GET /api/privacy (Miragem Privacy ELF integrado no miragemd novo). */
export async function getPrivacy(transport, host, { port = 8090, timeoutMs = 8000 } = {}) {
  const r = await managerGetJson(transport, host, '/api/privacy', { port, timeoutMs });
  const j = r.json;
  if (r.ok && j && j.ok !== false && (j.implementation !== undefined || j.state !== undefined || j.applied !== undefined || j.boot_enabled !== undefined)) {
    return { ok: true, status: r.status, data: j, url: r.url };
  }
  // miragemd antigo responde 200 {"ok":false,"msg":"acao desconhecida"}
  const err = (j && (j.error || j.msg)) || r.error || `HTTP ${r.status || '?'}`;
  return { ok: false, status: r.status, error: err, data: j || null, url: r.url };
}

/** POST /api/privacy (form action=enable|disable|off|restore|apply|status). */
export async function managerPrivacyAction(transport, host, action, { port = 8090, timeoutMs = 35000 } = {}) {
  const url = managerBase(host, port) + '/api/privacy';
  const form = new URLSearchParams();
  form.set('action', String(action || 'status'));
  try {
    const r = await httpSend(transport, {
      method: 'POST', url, timeoutMs,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: utf8Encode(form.toString()),
    });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    const okHttp = r.status >= 200 && r.status < 300;
    const ok = okHttp && !!json && json.ok !== false;
    const error = !ok ? (json?.error || json?.msg || `HTTP ${r.status || '?'}`) : '';
    return { ok, status: r.status, json, text, error, url };
  } catch (e) {
    return { ok: false, error: e.message || String(e), url };
  }
}

/** POST /api/tweaks/run (script base64) - usado para status/enable/disable V2 na TV. */
export async function managerTweaksRun(transport, host, { id = 'rootpersist-status', kind = 'restore', scriptB64 = '', port = 8090, timeoutMs = 60000 } = {}) {
  const url = managerBase(host, port) + '/api/tweaks/run';
  const form = new URLSearchParams();
  form.set('id', id);
  form.set('kind', kind);
  form.set('script', scriptB64);
  try {
    const r = await httpSend(transport, {
      method: 'POST', url, timeoutMs,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: utf8Encode(form.toString()),
    });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { ok: r.status >= 200 && r.status < 300 && (!json || json.ok !== false), status: r.status, json, text, url };
  } catch (e) {
    return { ok: false, error: e.message || String(e), url };
  }
}

/** POST /api/remote (form urlencoded) - acoes seguras: key, launch, query, reload. */
export async function managerRemote(transport, host, action, { key, id, path, port = 8090, timeoutMs = 8000 } = {}) {
  const form = new URLSearchParams();
  form.set('action', action);
  if (key) form.set('key', key);
  if (id) form.set('id', id);
  if (path) form.set('path', path);
  const url = managerBase(host, port) + '/api/remote';
  try {
    const r = await httpSend(transport, {
      method: 'POST', url, timeoutMs,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new TextEncoder().encode(form.toString()),
    });
    const text = responseText(r);
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { ok: r.status >= 200 && r.status < 300 && (!json || json.ok !== false), status: r.status, json, text };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

export async function pollManagerStatus(transport, host, {
  port = 8090, timeoutMs = 60000, intervalMs = 1500, untilRoot = true, untilSuperroot = false,
  onStatus = () => {}, onLog = () => {}, signal = null,
} = {}) {
  const t0 = Date.now();
  let last = null;
  let n = 0;
  while (Date.now() - t0 < timeoutMs) {
    if (signal && signal.aborted) { onLog(t('mgrPollCancelled'), 'warn'); return { ok: false, cancelled: true, last }; }
    n++;
    const st = await getManagerStatus(transport, host, { port, timeoutMs: 2500 });
    last = st;
    if (st.ok) {
      const sr = untilSuperroot ? await getSuperroot(transport, host, { port, timeoutMs: 2500 }) : null;
      onStatus({ status: st.data, superroot: sr && sr.ok ? sr.data : null, attempt: n, elapsedMs: Date.now() - t0 });
      onLog(t('mgrPollLine', { n, root: String(!!st.data.root), tvsh: String(!!st.data.tvsh), devmode: String(!!st.data.devmode), sr: sr && sr.ok ? t('mgrPollSrSuffix', { active: String(!!sr.data.active) }) : '' }), 'info');
      const rootReached = !untilRoot || !!st.data.root;
      const srReached = !untilSuperroot || !!(sr && sr.ok && sr.data.active);
      if (rootReached && srReached) return { ok: true, status: st.data, superroot: sr && sr.ok ? sr.data : null, attempts: n, elapsedMs: Date.now() - t0 };
    } else {
      onLog(t('mgrPollOffline', { n, err: st.error || st.status }), 'dim');
    }
    await new Promise((res) => setTimeout(res, intervalMs));
  }
  return { ok: false, timeout: true, last, elapsedMs: Date.now() - t0 };
}
