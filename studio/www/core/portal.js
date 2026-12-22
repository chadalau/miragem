// portal.js - portal de desenvolvedor Roku (porta 80, Digest rokudev) e instalacao dev/sideload.
import { md5, formatBytes } from './bytes.js';
import { t } from './i18n.js';
import { httpSend, httpDigest, responseText } from './http.js';
import { buildMultipart } from './multipart.js';
import { ecpLaunchDev, getApps, isEcpForbidden } from './ecp.js';
import { getManagerStatus, pollManagerStatus } from './manager.js';

export function portalBase(host, port = 80) {
  return `http://${host}${port && Number(port) !== 80 ? ':' + port : ''}`;
}

export function stripHtml(html) {
  return String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d|font)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** Sonda o portal dev (GET /plugin_install) com e sem credenciais. Nao instala nada. */
export async function probePortal(transport, host, { portalPort = 80, username = 'rokudev', password = '', timeoutMs = 5000 } = {}) {
  const url = `${portalBase(host, portalPort)}/plugin_install`;
  const out = { ok: false, reachable: false, url, challenge: false, authenticated: false, status: 0, digestRealm: '', needsAuth: false, needsPassword: false, error: '' };
  const pass = password == null ? '' : String(password);
  try {
    const first = await httpSend(transport, { url, timeoutMs });
    out.status = first.status;
    out.reachable = true;
    if (first.status === 401) {
      out.needsAuth = true;
      const h = first.headers['www-authenticate'] || '';
      out.digestRealm = (/realm="([^"]*)"/i.exec(h) || [])[1] || '';
      if (pass !== '') {
        const d = await httpDigest(transport, { url, username, password: pass, timeoutMs });
        out.status = d.response.status;
        out.authenticated = d.authenticated && d.response.status >= 200 && d.response.status < 400;
        out.body = responseText(d.response);
        out.challenge = !!d.challenge;
        out.ok = out.authenticated;
        if (!out.authenticated) out.error = d.response.status === 401 ? t('probeErrCredentials') : t('portalErrHttp', { status: d.response.status });
        out.hint = /Plugin Installation/i.test(out.body) ? t('probeDoneHint') : '';
        return out;
      }
      out.needsPassword = true;
      out.error = t('probeErrPortalNeedsAuth');
      return out;
    }
    out.body = responseText(first);
    out.challenge = false;
    out.ok = first.status >= 200 && first.status < 400;
    out.authenticated = out.ok;
    if (!out.ok) out.error = t('portalErrHttp', { status: first.status });
    return out;
  } catch (e) {
    out.error = e.message || String(e);
    return out;
  }
}

/** Interpreta a resposta HTML/texto do portal apos POST /plugin_install. */
export function parsePortalResponse(html) {
  const text = stripHtml(html);
  const low = text.toLowerCase();
  const flags = {
    invalidAction: /invalid\s+action/.test(low),
    compilationFailed: /compilation\s+failed/.test(low),
    installFailure: /install(ation)?\s+fail(ed|ure)|install\s+error|failed\s+to\s+install/.test(low),
    received: /application\s+received|package\s+received|application\s+installed|install(ed)?\s+success|successfully\s+installed/.test(low),
    checkForUpdate: /check\s+for\s+update/.test(low),
    developerMode: /developer\s+mode|plugin\s+installation/.test(low),
    errorWord: /\berror\b/.test(low),
  };
  const hints = [];
  if (flags.checkForUpdate) hints.push(t('portalHintCheckUpdate'));
  if (flags.compilationFailed) hints.push(t('portalHintCompilation'));
  if (flags.invalidAction) hints.push(t('portalHintInvalid'));
  if (!flags.received && !flags.invalidAction && !flags.compilationFailed && !flags.installFailure) hints.push(t('portalHintUnknown'));
  let status = 'unknown';
  let message = t('portalMsgUnknown');
  if (flags.invalidAction) { status = 'error'; message = t('portalMsgInvalidAction'); }
  else if (flags.compilationFailed) { status = 'error'; message = t('portalMsgCompilation'); }
  else if (flags.installFailure && !flags.received) { status = 'error'; message = t('portalMsgInstallFailure'); }
  else if (flags.received && !flags.installFailure && !flags.errorWord) { status = 'success'; message = t('portalMsgSuccess'); }
  else if (flags.received) { status = 'maybe'; message = t('portalMsgMaybe'); }
  else if (flags.errorWord) { status = 'error'; message = t('portalMsgError'); }
  return { status, message, flags, hints, text: text.slice(0, 2000) };
}

export function isMiragemApp(app) {
  if (!app) return false;
  return app.id === 'dev' || /miragem/i.test(app.name || '');
}

/**
 * Instala um ZIP no slot dev via POST multipart /plugin_install (Digest).
 * dryRun=true nao envia o ZIP: apenas valida o multipart e testa o Digest com GET.
 */
export async function installZipViaPortal(transport, {
  host, zipBytes, filename = 'miragem-roku.zip', username = 'rokudev', password = '',
  portalPort = 80, ecpPort = 8060, managerPort = 8090, timeoutMs = 180000,
  dryRun = false, verify = true, verifyTimeoutMs = 12000, launch = true,
  onLog = () => {}, onStage = () => {}, onStatus = () => {}, signal = null,
} = {}) {
  const logs = [];
  const t0 = Date.now();
  const log = (msg, level = 'info') => {
    const entry = { t: Date.now() - t0, level, msg };
    logs.push(entry);
    try { onLog(msg, level, entry); } catch { /* ignore */ }
  };
  const stage = (s) => { try { onStage(s); } catch { /* ignore */ } };
  const checkAbort = () => { if (signal && signal.aborted) { const e = new Error(t('portalErrCancelled')); e.cancelled = true; throw e; } };
  const result = { ok: false, dryRun, logs, stages: [], multipart: null, portal: null, parsed: null, appVerified: false, appsForbidden: false, app: null, launched: false, launchForbidden: false, manager: null, error: '' };
  const pass = password == null ? '' : String(password);
  try {
    if (!host) throw new Error(t('portalErrNoHost'));
    if (!pass) throw new Error(t('digestPassRequired'));
    if (!zipBytes || !zipBytes.length) throw new Error(t('portalErrEmptyZip'));
    const zip = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
    stage('build'); result.stages.push('build');
    const mp = buildMultipart({
      fields: [{ name: 'mysubmit', value: 'Install' }],
      file: { field: 'archive', filename, contentType: 'application/zip', data: zip },
    });
    result.multipart = { size: mp.size, boundary: mp.boundary, contentType: mp.contentType, zipSize: zip.length, zipMd5: md5(zip), filename };
    log(t('portalLogZip', { filename, size: formatBytes(zip.length), md5: md5(zip) }));
    log(t('portalLogMultipart', { size: formatBytes(mp.size), filename }));
    checkAbort();

    stage('portal'); result.stages.push('portal');
    const portalUrl = `${portalBase(host, portalPort)}/plugin_install`;
    if (dryRun) {
      const probe = await probePortal(transport, host, { portalPort, username, password: pass, timeoutMs: 6000 });
      result.portal = probe;
      log(probe.ok ? t('portalLogDryPortalOk', { status: probe.status }) : t('portalLogDryPortalFail', { err: probe.error }), probe.ok ? 'ok' : 'error');
      log(t('portalLogDryNoSend'), 'warn');
      result.ok = !!probe.ok;
      if (!probe.ok) result.error = probe.error || '?';
      stage('done');
      return result;
    }

    log(t('portalLogPost', { url: portalUrl, user: username }));
    const d = await httpDigest(transport, {
      method: 'POST', url: portalUrl, username, password: pass, timeoutMs, maxBytes: 4 * 1024 * 1024,
      headers: {
        'Content-Type': mp.contentType,
        'Content-Length': String(mp.size),
        'Connection': 'close',
      },
      body: mp.body,
      onStep: (s) => log(s, 'dim'),
    });
    result.portal = { status: d.response.status, authenticated: d.authenticated, challenge: d.challenge, attempts: d.attempts };
    const bodyText = responseText(d.response);
    log(t('portalLogResp', { status: d.response.status, bytes: bodyText.length }));
    if (d.response.status === 401) throw Object.assign(new Error(t('portalErrDigest401')), { kind: 'auth' });
    if (d.response.status < 200 || d.response.status >= 300) throw new Error(t('portalErrHttp', { status: d.response.status }));
    checkAbort();

    stage('parse'); result.stages.push('parse');
    const parsed = parsePortalResponse(bodyText);
    result.parsed = parsed;
    log(t('portalLogRespClass', { msg: parsed.message, status: parsed.status }), parsed.status === 'error' ? 'error' : (parsed.status === 'success' ? 'ok' : 'warn'));
    for (const h of parsed.hints) log(t('portalLogHint', { hint: h }), 'dim');
    if (parsed.text) log(t('portalLogSnippet', { snippet: parsed.text.replace(/\s+/g, ' ').slice(0, 300) }), 'dim');
    if (parsed.status === 'error') throw new Error(t('portalLogRespClass', { msg: parsed.message, status: parsed.status }));

    if (verify) {
      stage('verify'); result.stages.push('verify');
      const vt0 = Date.now();
      let found = null;
      while (Date.now() - vt0 < Math.max(1000, verifyTimeoutMs)) {
        checkAbort();
        const apps = await getApps(transport, host, { port: ecpPort, timeoutMs: 4000 });
        if (apps.ok) {
          found = apps.apps.find((a) => a.id === 'dev') || apps.apps.find((a) => /miragem/i.test(a.name));
          if (found) { log(t('portalLogAppsFound', { id: found.id, name: found.name, version: found.version }), 'ok'); break; }
          log(t('portalLogAppsWaiting'), 'dim');
        } else if (isEcpForbidden(apps)) {
          result.appsForbidden = true;
          log(t('portalLogAppsForbidden'), 'warn');
          break;
        } else {
          log(t('portalLogAppsFail', { err: apps.error || apps.status }), 'dim');
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (found) { result.appVerified = true; result.app = found; }
      else { log(t(result.appsForbidden ? 'portalLogAppNotConfirmedForbidden' : 'portalLogAppNotConfirmed'), 'warn'); }
    }

    if (launch) {
      stage('launch'); result.stages.push('launch');
      const lr = await ecpLaunchDev(transport, host, { port: ecpPort, timeoutMs: 5000 });
      result.launched = !!lr.ok;
      result.launchForbidden = isEcpForbidden(lr);
      log(lr.ok ? t('portalLogLaunchOk') : t('portalLogLaunchFail', { err: isEcpForbidden(lr) ? t('ecp403Short') : (lr.error || lr.status) }), lr.ok ? 'ok' : 'error');
    }

    if (verify) {
      stage('manager'); result.stages.push('manager');
      const st = await getManagerStatus(transport, host, { port: managerPort, timeoutMs: 2500 });
      result.manager = st.ok ? st.data : null;
      if (st.ok) log(t('portalLogManagerOnline', { root: !!st.data.root, tvsh: !!st.data.tvsh, devmode: !!st.data.devmode }), 'ok');
      else log(t('portalLogManagerOffline'), 'dim');
      if (st.ok && !st.data.root) log(t('portalLogManagerWaitRoot'), 'info');
    }
    result.ok = result.appVerified || parsed.status === 'success' || parsed.status === 'maybe';
    if (parsed.status === 'unknown' && result.appVerified) result.ok = true;
    stage('done');
    return result;
  } catch (e) {
    result.error = e.message || String(e);
    if (e.cancelled) log(t('portalLogCancelled'), 'warn');
    else log(t('portalLogError', { err: result.error }), 'error');
    return result;
  }
}

/** Poll do manager 8090 ate root=true, apos /launch/dev. */
export async function waitForRoot(transport, host, { managerPort = 8090, timeoutMs = 60000, intervalMs = 1500, onLog = () => {}, onStatus = () => {}, signal = null } = {}) {
  return pollManagerStatus(transport, host, {
    port: managerPort, timeoutMs, intervalMs, untilRoot: true, untilSuperroot: false,
    onLog: (m, lv) => onLog(m, lv), onStatus, signal,
  });
}
