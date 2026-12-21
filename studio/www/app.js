// app.js - UI compartilhada do Miragem Studio (Electron PC + Android Capacitor + Web fallback), com i18n PT-BR/EN/ES.
import transport from './native.js';
import { t, tn, setLocale, getLocale, detectLocale, applyStaticTranslations, LOCALES, STORAGE_KEY } from './core/i18n.js';
import { base64ToBytes, bytesToBase64, utf8Encode, utf8Decode, md5, formatBytes } from './core/bytes.js';
import { getDeviceInfo, getApps, getActiveApp, ecpKeypress, ecpLaunch, maskSerial } from './core/ecp.js';
import { probeDevice, rebuildChecks, scanSubnet, deriveSubnet, DEFAULT_PORTS, managerUrl, listApps } from './core/discovery.js';
import { installZipViaPortal } from './core/portal.js';
import { getManagerStatus, getSuperroot, getSysinfo, getDiag, pollManagerStatus } from './core/manager.js';
import { U501Client, collectViaU501, dumpMtdReadonly } from './core/u501.js';
import { parseKallsyms, evaluateCollection, buildKernelDraft, validateDraftAgainstKernels, summarizeCollection, SYMBOL_KEYS, OFFSET_KEYS } from './core/kernels.js';
import { analyzeKernelBytesAsync, analyzeSymbolsText, looksLikeSymbolsText, sanitizeBinaryAnalysis } from './core/binary.js';
import { buildPortReport, buildGithubIssuePayload, buildPublishFiles, bundleToJson, sendToGithub, fetchFromTransport, sanitizeForPublish } from './core/github.js';
import { DEFAULT_GITHUB_REPO, getGingaSteps, getParsejsonSteps, getEcpKeys, getBinaryFormatHelp, MIRAGEM_ZIP_NAME, GITHUB_RELEASES_API, GITHUB_ZIP_CANDIDATES, APP_VERSION } from './core/guides.js';

// ---------------------------------------------------------------------------
// Helpers DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function kv(k, v, cls = '') {
  return `<div class="kv ${cls}"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`;
}
function kvHtml(k, html, cls = '') {
  return `<div class="kv ${cls}"><div class="k">${esc(k)}</div><div class="v">${html}</div></div>`;
}
function lsGet(key, def = '') { try { return localStorage.getItem(key) ?? def; } catch { return def; } }
function lsSet(key, val) { try { localStorage.setItem(key, String(val)); } catch { /* ignore */ } }
let toastTimer = null;
function toast(msg, kind = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast show ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
const state = {
  view: 'connect',
  ip: lsGet('miragem.ip', '192.168.18.76'),
  digestUser: lsGet('miragem.digestUser', 'rokudev'),
  digestPass: lsGet('miragem.digestPass', ''),
  appInfo: null,
  localInfo: null,
  kernelsDoc: null,
  targetsDoc: null,
  device: null,
  zip: null,
  installController: null,
  lastInstallResult: null,
  collection: null,
  collectionEval: null,
  u501Client: null,
  selectedMtd: -1,
  mtdDump: null,
  mtdController: null,
  localFile: null,
  analysis: null,
  extraSymbols: null,
  draft: null,
  draftEval: null,
  draftValidation: null,
  draftText: '',
  collectLogLines: [],
  report: null,
  reportDraft: null,
  reportSummary: null,
  reportLogLines: [],
  issuePayload: null,
  bundle: null,
  globalLog: [],
  polling: false,
};

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------
function redactForLog(s) {
  return String(s ?? '').replace(/github_pat_[A-Za-z0-9_]+/g, '[REDACTED_TOKEN]').replace(/\bgh[pousr]_[A-Za-z0-9_]{10,}\b/g, '[REDACTED_TOKEN]');
}
function addGlobalLine(line) {
  state.globalLog.push(line);
  if (state.globalLog.length > 1200) state.globalLog.splice(0, state.globalLog.length - 1200);
  const box = $('global-log');
  try {
    const span = document.createElement('span');
    span.className = 'g-line g-' + (line.level || 'info');
    const time = document.createElement('span');
    time.className = 'g-time';
    time.textContent = line.time;
    span.appendChild(time);
    span.appendChild(document.createTextNode(line.msg));
    box.appendChild(span);
    while (box.children.length > 500) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  } catch { /* ignore */ }
  $('log-count').textContent = String(state.globalLog.length);
  $('log-badge').textContent = String(state.globalLog.length);
}
function log(msg, level = 'info') {
  const time = new Date().toLocaleTimeString(getLocale(), { hour12: false });
  addGlobalLine({ time, msg: redactForLog(msg), level });
}
function sectionLog(elId, msg, level = 'info', echoGlobal = true) {
  const box = $(elId);
  if (box) {
    const line = `[${new Date().toLocaleTimeString(getLocale(), { hour12: false })}] ${redactForLog(msg)}`;
    const span = document.createElement('span');
    span.className = 'l-' + level;
    span.textContent = line + '\n';
    box.appendChild(span);
    box.scrollTop = box.scrollHeight;
  }
  if (echoGlobal) log(msg, level);
}
function clearSectionLog(elId, greeting = null) { const box = $(elId); if (box) box.textContent = greeting ?? t('ready'); }
const ilog = (m, lv = 'info') => sectionLog('install-log', m, lv);
const glog = (m, lv = 'info') => sectionLog('ginga-log', m, lv);
const mlog = (m, lv = 'info') => sectionLog('manager-log', m, lv);
const klog = (m, lv = 'info') => { state.collectLogLines.push(redactForLog(m)); if (state.collectLogLines.length > 500) state.collectLogLines.shift(); sectionLog('kernel-log', m, lv); };
const gghLog = (m, lv = 'info') => sectionLog('gh-log', m, lv);

// ---------------------------------------------------------------------------
// Idioma / ambiente
// ---------------------------------------------------------------------------
function selectOption(id, val) {
  const el = $(id);
  if (!el) return;
  const opts = Array.from(el.querySelectorAll ? el.querySelectorAll('option') : []);
  let found = false;
  for (const o of opts) {
    if (o.value === val) { o.setAttribute('selected', ''); found = true; } else o.removeAttribute('selected');
  }
  if (!found && opts.length && typeof val === 'string') { opts[0].setAttribute('selected', ''); el.setAttribute('data-fallback', val); }
  try { el.value = val; } catch { /* DOM sem setter (linkedom) usa selected */ }
}
function setChecked(id, val) {
  const el = $(id);
  if (!el) return;
  try { el.checked = !!val; } catch { /* ignore */ }
  if (val) el.setAttribute('checked', ''); else el.removeAttribute('checked');
}
function renderLanguageSelect() {
  const sel = $('lang-select');
  if (!sel) return;
  const cur = getLocale();
  sel.innerHTML = LOCALES.map((l) => `<option value="${esc(l.id)}"${l.id === cur ? ' selected' : ''}>${esc(l.label)}</option>`).join('');
}
function platformLabel() {
  const ai = state.appInfo || {};
  const p = transport.platform;
  if (p === 'electron') return t('platformPc', { ver: ai.electron || '', os: ai.os || '', arch: ai.arch || '' });
  if (p === 'android') return t('platformAndroid');
  return t('platformWeb');
}
function setPlatformAndLocal() {
  const p = transport.platform;
  const li = state.localInfo || {};
  const label = platformLabel();
  const chip = $('platform-chip');
  chip.textContent = label;
  chip.className = 'side-chip ok';
  $('app-ver').textContent = t('appVer', { version: APP_VERSION, platform: p });
  const addrs = (li.addresses || []).map((a) => `${a.address}${a.name ? ' (' + a.name + ')' : ''}`);
  const tools = li.tools || {};
  const avail = Object.keys(tools).filter((k) => tools[k]);
  const repo = li.repo;
  let txt = t('localInfo', { label });
  if (addrs.length) txt += ' · ' + t('localInfoAddrs', { addrs: addrs.join(', ') });
  if (p === 'electron') txt += ' · ' + t('localInfoTools', { tools: avail.length ? avail.join(', ') : t('localInfoNoTools') }) + ' · ' + (repo ? t('localInfoRepo', { dir: repo.dir }) : t('localInfoNoRepo'));
  if (p === 'android') txt += ' · ' + t('localEcosystemA');
  $('local-info').textContent = txt;
  if (!$('subnet-input').value) {
    const first = (li.addresses || [])[0];
    const base = deriveSubnet(first?.address || state.ip);
    if (base) $('subnet-input').value = base;
  }
  const hasil = p === 'electron' && repo;
  if (hasil) {
    $('btn-ginga-servers').disabled = !repo.hasStartServers;
    $('btn-ginga-installer').disabled = !repo.hasInstaller;
    $('btn-fallback-run').classList.toggle('hidden', !repo.hasFallback);
    $('ginga-repo-hint').textContent = t('gingaRepoHintPc', { dir: repo.dir, start: repo.hasStartServers ? t('gingaOk') : t('gingaMissing'), installer: repo.hasInstaller ? t('gingaOk') : t('gingaMissing'), fallback: repo.hasFallback ? t('gingaOk') : t('gingaMissing') });
  } else if (p === 'electron') {
    $('ginga-repo-hint').textContent = t('gingaRepoHintPcMissing');
  } else {
    $('ginga-repo-hint').textContent = t('gingaRepoHintMobile');
  }
}
function renderStaticLists() {
  renderLanguageSelect();
  const gingaSteps = getGingaSteps();
  $('ginga-steps').innerHTML = gingaSteps.map((s) => `<li><div><b>${esc(s.title)}</b><span>${esc(s.desc || s.detail)}</span></div></li>`).join('');
  $('format-help').innerHTML = getBinaryFormatHelp().map(([k, v]) => `<div><b>${esc(k)}</b> — ${esc(v)}</div>`).join('');
  $('keypad').innerHTML = getEcpKeys().map((k) => `<button class="key-btn" data-key="${esc(k.key)}" title="${esc(k.key)}" aria-label="${esc(k.label)}"><span class="ic">${esc(k.icon)}</span><span class="lb">${esc(k.label)}</span></button>`).join('');
  renderMethodNotes();
}
function applyLocale(locale, { persist = true } = {}) {
  setLocale(locale);
  if (persist) lsSet(STORAGE_KEY, getLocale());
  applyStaticTranslations(document);
  renderLanguageSelect();
  renderStaticLists();
  setPlatformAndLocal();
  if (state.device) {
    if (state.device.quick) state.device.checks = makeQuickChecks(state.device);
    else if (state.device.shells?.ssh && state.device.checks) state.device.checks = rebuildChecks(state.device);
    // atualiza badge/chips com as chaves novas
    if (state.device.summary?.online) { const s = state.device.summary; $('conn-pill').textContent = t('pillOnline'); $('tv-chip').textContent = t('tvChipMeta', { model: s.modelNumber || s.model || 'TV', os: s.osFull || 'OS ?', state: s.root ? t('stateRootOn') : (s.devmode ? t('stateDevMode') : t('stateNoRoot')) }); }
    renderDetection(state.device);
  }
  renderZipInfo();
  renderInstallStatusGrid();
  renderMtdList();
  renderU501Summary();
  renderKernelValidation();
  if (state.analysis) renderAnalysis(state.analysis);
  if (state.draft) renderDraft();
  if (state.mtdDump && state.mtdDump.part) renderMtdDumpResult(state.mtdDump);
  if (state.draft) buildReport(true);
  updateViewHeader();
  log(t('appVer', { version: APP_VERSION, platform: transport.platform }), 'dim');
}

// ---------------------------------------------------------------------------
// Navegação
// ---------------------------------------------------------------------------
const VIEW_KEYS = {
  connect: ['viewConnectTitle', 'viewConnectSub'],
  install: ['viewInstallTitle', 'viewInstallSub'],
  manager: ['viewManagerTitle', 'viewManagerSub'],
  kernel: ['viewKernelTitle', 'viewKernelSub'],
  github: ['viewGithubTitle', 'viewGithubSub'],
};
function updateViewHeader() {
  const k = VIEW_KEYS[state.view] || VIEW_KEYS.connect;
  $('view-title').textContent = t(k[0]);
  $('view-sub').textContent = t(k[1]);
}
function showView(view) {
  if (!VIEW_KEYS[view]) return;
  state.view = view;
  $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  updateViewHeader();
  if (view === 'manager') renderManager();
  if (view === 'kernel') { renderKernelValidation(); renderMtdList(); }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ---------------------------------------------------------------------------
// CONECTAR
// ---------------------------------------------------------------------------
function reportedFromState() {
  const s = state.device?.summary;
  return {
    host: state.ip,
    model: s?.model || s?.modelNumber || 'unknown',
    modelNumber: s?.modelNumber || '',
    os: s?.osVersion || '',
    softwareBuild: s?.softwareBuild || '',
    buildNumber: s?.buildNumber || '',
  };
}
function makeQuickChecks(res) {
  const d = res.device?.ok ? res.device.data : null;
  const apps = res.apps || { ok: false, apps: [] };
  const miragem = res.miragemApp;
  return [
    { label: t('chkEcpLabel'), status: res.device?.ok ? 'ok' : 'off', detail: res.device?.ok ? t('chkEcpOk', { model: d?.modelNumber || '', os: `${d?.softwareVersion}.${d?.softwareBuild}`, build: d?.buildNumber || '' }) : (res.device?.error || t('mgrStatusOfflineWord')) },
    { label: t('chkDevmodeLabel'), status: d ? (d.developerEnabled ? 'ok' : 'warn') : 'off', detail: d ? (d.developerEnabled ? t('chkDevmodeOk') : t('chkDevmodeOff')) : t('chkDevmodeNa') },
    { label: t('chkMiragemLabel'), status: miragem ? 'ok' : (apps.ok ? 'warn' : 'off'), detail: miragem ? t('chkMiragemOk', { id: miragem.id, name: miragem.name, version: miragem.version }) : (apps.ok ? t('chkMiragemMissing') : t('chkMiragemOff')) },
  ];
}
function renderDetection(res) {
  state.device = res;
  const s = res?.summary;
  const pill = $('conn-pill');
  const chip = $('tv-chip');
  if (!res || !s || !s.online) {
    pill.className = 'pill err'; pill.textContent = t('pillNoResponse');
    chip.textContent = t('tvChipOffline', { ip: state.ip });
    chip.className = 'side-chip';
    $('tv-hero').classList.add('hidden');
    $('status-head').style.display = 'none';
    $('status-cards').innerHTML = '';
    $('device-detail-card').classList.add('hidden');
    return;
  }
  pill.className = 'pill ok'; pill.textContent = `${state.ip} ${t('pillOnline')}`;
  const stWord = s.root ? t('stateRootOn') : (s.devmode ? t('stateDevMode') : t('stateNoRoot'));
  chip.textContent = t('tvChipMeta', { model: s.modelNumber || s.model || 'TV', os: s.osFull || 'OS ?', state: stWord });
  chip.className = 'side-chip ' + (s.root ? 'ok' : 'warn');
  $('tv-hero').classList.remove('hidden');
  $('hero-title').textContent = t('heroModelLine', { vendor: s.vendor || '', model: s.model || s.modelNumber || t('heroTitleFallback') }).trim();
  $('hero-sub').textContent = t('heroSub', { friendly: s.friendlyName || '', ip: state.ip, os: s.osVersion || '?', build: s.buildNumber || '?', soft: s.softwareBuild || '?' });
  const badges = [];
  badges.push(`<span class="pill ${s.ecpOk ? 'ok' : 'err'}">${esc(t('badgeEcp', { state: s.ecpOk ? t('bOn') : t('bOff') }))}</span>`);
  badges.push(`<span class="pill ${s.developerEnabled ? 'ok' : 'warn'}">${esc(t('badgeDevMode', { state: s.developerEnabled === null ? t('bUnknown') : (s.developerEnabled ? t('bOnCap') : t('bOffCap')) }))}</span>`);
  badges.push(`<span class="pill ${s.portalAuthOk ? 'ok' : (s.portalReachable ? 'warn' : 'off')}">${esc(t('badgePortal', { state: s.portalAuthOk ? t('bAuthOk') : (s.portalReachable ? t('bNoAuth') : t('bOff')) }))}</span>`);
  badges.push(`<span class="pill ${s.managerOnline ? 'ok' : 'off'}">${esc(t('badgeManager', { state: s.managerOnline ? t('bOn') : t('bOff') }))}</span>`);
  badges.push(`<span class="pill ${s.root ? 'ok' : 'warn'}">${esc(t('badgeRoot', { state: s.root ? t('bOnCapRoot') : t('bOffCapRoot') }))}</span>`);
  badges.push(`<span class="pill ${s.superrootActive ? 'ok' : 'warn'}">${esc(t('badgeSuperroot', { state: s.superrootActive ? t('bOnCapRoot') : t('bOffCapRoot') }))}</span>`);
  badges.push(`<span class="pill ${s.miragemInstalled ? 'ok' : 'warn'}">${esc(t('badgeMiragem', { state: s.miragemInstalled ? t('bInstalled', { v: s.miragemApp?.version || '' }) : t('bNotDetected') }))}</span>`);
  badges.push(`<span class="pill ${s.sshOpen ? 'ok' : 'off'}">${esc(t('badgeSsh', { state: s.sshOpen ? t('bOpen') : t('bClosed') }))}</span>`);
  $('hero-badges').innerHTML = badges.join('');
  const dRaw = res.device?.data;
  $('hero-meta').innerHTML = [
    [t('heroMetaSerial'), s.serialMasked || '—'], [t('heroMetaBuild'), s.buildNumber || '—'],
    [t('heroMetaSoftware'), s.osFull || '—'], [t('heroMetaUptime'), dRaw?.uptime != null ? t('minutesShort', { n: Math.floor(dRaw.uptime / 60) }) : '—'],
  ].map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');

  $('status-head').style.display = '';
  $('status-time').textContent = t('statusUpdated', { time: new Date().toLocaleTimeString(getLocale(), { hour12: false }), ms: res.elapsedMs });
  $('status-cards').innerHTML = (res.checks || []).map((c) => {
    const st = c.status === 'ok' ? 'ok' : c.status === 'warn' ? 'warn' : c.status === 'error' ? 'error' : 'off';
    return `<div class="stat-card ${st}"><div class="stat-top"><span class="stat-label">${esc(c.label)}</span><span class="stat-dot"></span></div><div class="stat-detail">${esc(c.detail)}</div></div>`;
  }).join('');

  const d = res.device?.data;
  if (d) {
    $('device-detail-card').classList.remove('hidden');
    $('device-detail').innerHTML = [
      kv(t('dModelNumber'), d.modelNumber || '—'), kv(t('dModelName'), d.modelName || '—'), kv(t('dVendor'), d.vendorName || '—'),
      kv(t('dFriendlyName'), d.friendlyDeviceName || '—'), kv(t('dSoftwareVersion'), d.softwareVersion || '—'), kv(t('dSoftwareBuild'), d.softwareBuild || '—'),
      kv(t('dBuildNumber'), d.buildNumber || '—'), kv(t('dUiSoftware'), `${d.uiSoftwareVersion || ''} ${d.uiBuildNumber || ''}`.trim() || '—'),
      kv(t('dDevEnabled'), String(d.developerEnabled)), kv(t('dPowerMode'), d.powerMode || '—'),
      kv(t('dNetworkType'), d.networkType || '—'), kv(t('dLocale'), `${d.locale || ''} ${d.timeZone || ''}`.trim() || '—'),
      kv(t('dSerialMasked'), s.serialMasked || '—'), kv(t('dDeviceIdMasked'), d.deviceId ? d.deviceId.slice(0, 4) + '••••' + d.deviceId.slice(-3) : '—'),
      kv(t('dDigestRealm'), s.digestRealm || '—'), kv(t('dManagerVersion'), s.managerVersion || '—'),
      kv(t('dU501'), s.u501Active ? t('bOpen') : t('bClosed')), kv(t('dLegacyShell'), s.sshOpen ? t('dSshOpen') : (s.rootShellAvailable ? t('bOpen') : t('bClosed'))),
    ].join('');
  } else {
    $('device-detail-card').classList.add('hidden');
  }
  renderManager();
  renderInstallStatusGrid();
  if (state.collection) {
    state.collectionEval = evaluateCollection({ collection: state.collection, reported: reportedFromState(), kernelsDoc: state.kernelsDoc, extraSymbols: state.extraSymbols });
    renderKernelValidation();
    renderU501Summary();
  }
}

async function doDetect({ quick = false } = {}) {
  const ip = $('ip-input').value.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { toast(t('detectInvalidIp'), 'err'); return; }
  const pass = $('digest-pass').value;
  if (!pass) {
    toast(t('digestPassRequired'), 'err');
    log(t('digestPassRequired'), 'error');
    $('digest-pass').focus();
    return;
  }
  state.ip = ip; lsSet('miragem.ip', ip);
  state.digestUser = $('digest-user').value.trim() || 'rokudev';
  state.digestPass = pass;
  lsSet('miragem.digestUser', state.digestUser); lsSet('miragem.digestPass', state.digestPass);
  const btn = $('btn-detect'); btn.disabled = true; btn.textContent = t('detectingBtn');
  log(t('detectLogStart', { ip, quick: quick ? t('detectLogQuickSuffix') : '' }), 'dim');
  try {
    let res;
    if (quick) {
      const [dev, apps] = await Promise.all([getDeviceInfo(transport, ip, { port: 8060, timeoutMs: 4000 }), getApps(transport, ip, { port: 8060, timeoutMs: 4000 })]);
      const d = dev.ok ? dev.data : null;
      const miragemApp = apps.ok ? (apps.apps.find((a) => a.id === 'dev' || /miragem/i.test(a.name)) || null) : null;
      const summary = {
        host: ip, online: dev.ok || apps.ok, model: d ? `${d.modelNumber} / ${d.modelName}` : '', modelNumber: d?.modelNumber || '',
        friendlyName: d?.friendlyDeviceName || '', vendor: d?.vendorName || '', osVersion: d?.softwareVersion || '', softwareBuild: d?.softwareBuild || '',
        buildNumber: d?.buildNumber || '', osFull: d ? `${d.softwareVersion}.${d.softwareBuild}` : '', serialMasked: d ? maskSerial(d.serialNumber) : '',
        developerEnabled: d ? !!d.developerEnabled : null, ecpOk: dev.ok, portalReachable: false, portalAuthOk: false, digestRealm: '',
        managerOnline: false, root: false, tvsh: false, devmode: false, superrootActive: false, miragemInstalled: !!miragemApp,
        miragemApp, u501Active: false, sshOpen: false, rootShellAvailable: false,
      };
      res = { ok: summary.online, host: ip, elapsedMs: dev.ms || 0, summary, device: dev, apps, miragemApp, portal: { ok: false, reachable: false }, manager: { ok: false }, superroot: { ok: false }, shells: {}, quick: true };
      res.checks = makeQuickChecks(res);
      log(t('detectLogSummary', { ip, state: res.ok ? t('detectLogOk') : t('detectLogOffline'), model: summary.modelNumber || '?', os: summary.osFull || '?' }), res.ok ? 'ok' : 'error');
    } else {
      res = await probeDevice(transport, ip, { digestUser: state.digestUser, digestPass: state.digestPass, ports: DEFAULT_PORTS, timeoutMs: 4500, onLog: (m, lv) => log(m, lv || 'dim') });
      for (const c of res.checks || []) log(t('detectLogCheck', { mark: c.status === 'ok' ? '✓' : c.status === 'warn' ? '!' : '✗', label: c.label, detail: c.detail }), c.status === 'ok' ? 'ok' : c.status === 'warn' ? 'warn' : 'error');
    }
    renderDetection(res);
    if (!res.ok) toast(t('detectToastNoResponse', { ip }), 'err'); else toast(t('detectToastOk', { model: res.summary.model || ip }), 'ok');
  } catch (e) {
    log(t('detectLogFail', { err: e.message || e }), 'error'); toast(t('detectToastFail', { err: e.message || e }), 'err');
  } finally { btn.disabled = false; btn.textContent = t('detectBtn'); }
}

async function doScan() {
  const base = $('subnet-input').value.trim();
  if (!deriveSubnet(base + '.1')) { toast(t('scanInvalidSubnet'), 'err'); return; }
  if (!transport.scan) { toast(t('scanUnavailable'), 'err'); return; }
  const btn = $('btn-scan'); btn.disabled = true; btn.textContent = t('scanningBtn');
  const bar = $('scan-bar'); bar.classList.add('indeterminate'); bar.style.width = '35%';
  $('scan-results').innerHTML = `<div class="empty">${esc(t('scanRunning'))}</div>`;
  log(t('scanLogStart', { base }), 'dim');
  try {
    const res = await scanSubnet(transport, { base, ports: [8060, 8090], timeoutMs: 380 });
    bar.classList.remove('indeterminate'); bar.style.width = '100%';
    if (!res.ok) { $('scan-results').innerHTML = `<div class="empty">${esc(res.error || t('scanFail'))}</div>`; toast(res.error || t('scanFail'), 'err'); return; }
    const secs = (res.elapsedMs / 1000).toFixed(1);
    log(tn('scanLogDoneOne', 'scanLogDoneMany', res.hosts.length, { n: res.hosts.length, s: secs }), 'ok');
    if (!res.hosts.length) { $('scan-results').innerHTML = `<div class="empty">${esc(t('scanNone'))}</div>`; return; }
    $('scan-results').innerHTML = res.hosts.map((h) => `<div class="scan-item" data-host="${esc(h.host)}"><div><b>${esc(h.host)}</b></div><div class="ports">${h.ecp ? t('scanPortsEcp') : ''}${h.ecp && h.manager ? ' · ' : ''}${h.manager ? t('scanPortsManager') : ''}${!h.ecp && !h.manager ? t('scanPortsOpen') : ''}</div></div>`).join('');
  } catch (e) {
    bar.classList.remove('indeterminate'); bar.style.width = '0%';
    $('scan-results').innerHTML = `<div class="empty">${esc(t('scanError', { err: e.message || e }))}</div>`;
    log(t('scanLogFail', { err: e.message || e }), 'error');
  } finally { btn.disabled = false; btn.textContent = t('scanBtn'); }
}

// ---------------------------------------------------------------------------
// INSTALAR
// ---------------------------------------------------------------------------
function setMethod(method) {
  $$('.method-tab').forEach((b) => b.classList.toggle('active', b.dataset.method === method));
  $$('.method-panel').forEach((p) => p.classList.toggle('active', p.id === 'method-' + method));
}
function renderZipInfo() {
  const z = state.zip;
  if (!z) { $('zip-info').textContent = t('zipNoZip'); $('zip-tag').textContent = t('zipTagNoZip'); return; }
  $('zip-tag').textContent = z.sourceKey ? t(z.sourceKey, z.sourceVars || {}) : (z.source || 'ZIP');
  $('zip-info').innerHTML = t('zipInfo', { name: esc(z.name), size: esc(formatBytes(z.bytes.length)), bytes: z.bytes.length, md5: md5(z.bytes), source: esc(z.source || '—') });
}
function setZip(bytes, name, sourceKey, sourceVars = {}, sourceFallback = '') {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 4 || b[0] !== 0x50 || b[1] !== 0x4b) throw new Error(t('zipInvalidMagic'));
  const source = sourceKey ? t(sourceKey, sourceVars) : sourceFallback;
  state.zip = { name, bytes: b, source, sourceKey, sourceVars };
  renderZipInfo();
  log(t('zipSelectedLog', { name, size: formatBytes(b.length), md5: md5(b), source }), 'ok');
}
async function loadEmbeddedZip() {
  try {
    const r = await transport.readResource(MIRAGEM_ZIP_NAME);
    setZip(base64ToBytes(r.base64), MIRAGEM_ZIP_NAME, 'zipSourceEmbedded');
  } catch (e) {
    $('zip-info').textContent = t('zipUnavailable', { err: e.message || e });
    $('zip-tag').textContent = t('zipTagNoZip');
    log(t('zipUnavailable', { err: e.message || e }), 'warn');
  }
}
async function pickZip() {
  try {
    const r = await transport.openFile({ title: t('zipCardTitle'), filters: [{ name: 'ZIP', extensions: ['zip'] }], multiple: false });
    if (r.canceled || !r.files.length) return;
    const f = r.files[0];
    if (f.error) { toast(f.error, 'err'); log(f.error, 'error'); return; }
    setZip(base64ToBytes(f.base64), f.name, 'zipSourceLocal');
    toast(t('zipPickedToast'), 'ok');
  } catch (e) { toast(t('zipPickFail', { err: e.message || e }), 'err'); log(String(e.message || e), 'error'); }
}
async function downloadZipFromGithub() {
  const btn = $('btn-zip-github'); btn.disabled = true; btn.textContent = t('zipDownloadingBtn');
  const tryUrls = [];
  try {
    ilog(t('zipGithubReleasesLog'), 'dim');
    try {
      const r = await transport.http({ method: 'GET', url: GITHUB_RELEASES_API, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Miragem-Studio' }, timeoutMs: 12000 });
      if (r.status === 200) {
        const j = JSON.parse(utf8Decode(base64ToBytes(r.bodyBase64 || '')));
        for (const a of j.assets || []) if (/\.zip$/i.test(a.name) && /(miragem|roku|dev)/i.test(a.name)) tryUrls.push(a.browser_download_url);
      } else ilog(t('zipGithubApiWarn', { status: r.status }), 'warn');
    } catch (e) { ilog(t('zipGithubApiFail', { err: e.message || e }), 'warn'); }
    tryUrls.push(...GITHUB_ZIP_CANDIDATES);
    let lastErr = '';
    for (const url of tryUrls) {
      try {
        ilog(t('zipGithubDownloading', { url }), 'dim');
        const r = await transport.http({ method: 'GET', url, headers: { Accept: 'application/zip, application/octet-stream, */*', 'User-Agent': 'Miragem-Studio' }, timeoutMs: 60000, maxBytes: 64 * 1024 * 1024 });
        if (r.status !== 200) { lastErr = `HTTP ${r.status}`; continue; }
        const bytes = base64ToBytes(r.bodyBase64 || '');
        if (bytes.length < 1000) { lastErr = t('zipSmall'); continue; }
        const shortUrl = url.replace(/^https?:\/\//, '').slice(0, 60);
        setZip(bytes, 'miragem-roku.zip', 'zipSourceGithub', { url: shortUrl });
        ilog(t('zipGithubDone', { size: formatBytes(bytes.length), md5: md5(bytes) }), 'ok');
        toast(t('zipGithubToastOk'), 'ok');
        return;
      } catch (e) { lastErr = e.message || String(e); }
    }
    ilog(t('zipGithubNoUrl', { err: lastErr }), 'error');
    toast(t('zipGithubToastFail', { err: lastErr }), 'err');
  } finally { btn.disabled = false; btn.textContent = t('zipGithubBtn'); }
}
const STAGE_KEYS = { build: 'stepBuild', portal: 'stepPortal', parse: 'stepParse', verify: 'stepVerify', launch: 'stepLaunch', manager: 'stepManager', poll: 'stepPoll', done: 'stepDone' };
const STAGE_ORDER = ['build', 'portal', 'parse', 'verify', 'launch', 'manager', 'poll', 'done'];
function renderInstallStages() {
  $('install-stages').innerHTML = STAGE_ORDER.map((k) => `<span class="stage" data-stage="${k}">${esc(t(STAGE_KEYS[k]))}</span>`).join('');
}
function setInstallStage(stage, status) {
  const el = document.querySelector(`#install-stages .stage[data-stage="${stage}"]`);
  if (!el) return;
  if (status === 'active') el.className = 'stage active';
  else if (status === 'done') el.className = 'stage done';
  else if (status === 'fail') el.className = 'stage fail';
  const idx = STAGE_ORDER.indexOf(stage);
  const pct = status === 'done' ? Math.max(10, ((idx + 1) / STAGE_ORDER.length) * 100) : Math.max(5, ((idx + (status === 'active' ? 0.5 : 0)) / STAGE_ORDER.length) * 100);
  const bar = $('install-bar'); bar.classList.remove('indeterminate'); bar.style.width = Math.min(100, pct) + '%';
  if (status === 'active') {
    for (const p of STAGE_ORDER.slice(0, idx)) { const pe = document.querySelector(`#install-stages .stage[data-stage="${p}"]`); if (pe && pe.className === 'stage') pe.className = 'stage done'; }
  }
}
function renderInstallStatusGrid(extra = {}) {
  const r = state.lastInstallResult || {};
  const mgr = extra.manager || r.manager || null;
  const poll = extra.poll || null;
  const app = r.app || null;
  const rows = [
    [t('isGridZip'), state.zip ? `${state.zip.name} · ${formatBytes(state.zip.bytes.length)}` : '—'],
    [t('isGridMultipart'), r.multipart ? `${formatBytes(r.multipart.size)} · md5 ${r.multipart.zipMd5}` : '—'],
    [t('isGridPortalHttp'), r.portal ? `${r.portal.status}${r.dryRun ? t('isGridDrySuffix') : ''}` : '—'],
    [t('isGridPortalResp'), r.parsed ? `${r.parsed.message} [${r.parsed.status}]` : '—'],
    [t('isGridAppDev'), app ? `"${app.name}" v${app.version}` : (r.ok && !r.dryRun ? t('isGridNotConfirmed') : '—')],
    [t('isGridLaunched'), r.launched ? t('isGridYes') : (r.dryRun ? '—' : t('isGridNo'))],
    [t('isGridManagerRoot'), mgr ? `root=${!!mgr.root} tvsh=${!!mgr.tvsh} devmode=${!!mgr.devmode}` : (r.manager ? `root=${!!r.manager.root}` : t('mgrTagOffline'))],
    [t('isGridPoll'), poll ? (poll.ok ? t('isGridPollOk', { s: (poll.elapsedMs / 1000).toFixed(1) }) : (poll.cancelled ? t('isGridPollCancelled') : t('isGridPollTimeout'))) : '—'],
  ];
  $('install-status-grid').innerHTML = rows.map(([k, v]) => kv(k, v)).join('');
}
async function runInstall(dryRun = false) {
  if (!state.zip) { toast(t('installNoZipToast'), 'err'); return; }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(state.ip)) { toast(t('installInvalidIpToast'), 'err'); return; }
  const pass = $('digest-pass').value;
  if (!pass) {
    toast(t('digestPassRequired'), 'err');
    log(t('digestPassRequired'), 'error');
    $('digest-pass').focus();
    return;
  }
  state.ip = $('ip-input').value.trim() || state.ip;
  state.digestUser = $('digest-user').value.trim() || 'rokudev';
  state.digestPass = pass;
  lsSet('miragem.digestPass', pass);
  if (state.installController) state.installController.abort();
  state.installController = new AbortController();
  renderInstallStages();
  $('install-bar').style.width = '0%';
  $('btn-cancel-install').classList.toggle('hidden', dryRun);
  $('btn-install').disabled = true; $('btn-portal-dry').disabled = true;
  log(t('installLogStart', { mode: dryRun ? t('modeDryRun') : t('modeReal'), ip: state.ip, zip: state.zip.name }), 'info');
  ilog(t('installLogHeader', { mode: dryRun ? t('modeDryRun') : t('modeReal'), ip: state.ip, zip: state.zip.name, size: formatBytes(state.zip.bytes.length) }), 'info');
  try {
    const res = await installZipViaPortal(transport, {
      host: state.ip, zipBytes: state.zip.bytes, filename: state.zip.name,
      username: state.digestUser, password: state.digestPass,
      dryRun, verify: !dryRun, launch: !dryRun, verifyTimeoutMs: 12000,
      timeoutMs: 180000, signal: state.installController.signal,
      onStage: (s) => { if (s === 'done') setInstallStage('parse', 'done'); else setInstallStage(s, 'active'); },
      onLog: (m, lv) => ilog(m, lv || 'info'),
    });
    state.lastInstallResult = res;
    if (res.ok) {
      for (const st of ['build', 'portal', 'parse', 'verify', 'launch', 'manager']) if (res.stages.includes(st)) setInstallStage(st, 'done');
      setInstallStage('done', 'done'); $('install-bar').style.width = '100%';
    } else {
      setInstallStage(res.stages[res.stages.length - 1] || 'portal', 'fail');
    }
    renderInstallStatusGrid();
    ilog(res.ok ? (dryRun ? t('installLogDryDone') : t('installLogSent')) : t('installLogFail', { err: res.error || res.parsed?.message || '?' }), res.ok ? 'ok' : 'error');
    if (res.ok && !dryRun) {
      toast(t('installOkToast'), 'ok');
      await runPollRoot('install');
    } else if (res.ok) toast(t('installDryOkToast'), 'ok');
    else toast(t('installFailToast', { err: res.error || '?' }), 'err');
  } catch (e) {
    ilog(t('installLogUnexpected', { err: e.message || e }), 'error');
  } finally {
    $('btn-install').disabled = false; $('btn-portal-dry').disabled = false;
    $('btn-cancel-install').classList.add('hidden');
  }
}
async function runPollRoot(target = 'install') {
  if (state.polling) { toast(t('pollBusy'), 'warn'); return; }
  const ip = $('ip-input').value.trim() || state.ip;
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { toast(t('pollInvalidIp'), 'err'); return; }
  state.polling = true;
  const btn = target === 'ginga' ? $('btn-poll-root-ginga') : $('btn-poll-root');
  if (btn) btn.disabled = true;
  const out = target === 'ginga' ? glog : ilog;
  setInstallStage('poll', 'active');
  out(t('pollStartLog', { ip }), 'info');
  try {
    const res = await pollManagerStatus(transport, ip, {
      port: 8090, timeoutMs: 60000, intervalMs: 1500, untilRoot: true, untilSuperroot: false,
      onLog: (m, lv) => out(m, lv || 'info'),
      onStatus: (st) => { renderInstallStatusGrid({ manager: st.status, poll: { ok: false, elapsedMs: st.elapsedMs } }); },
    });
    if (res.ok) {
      setInstallStage('poll', 'done');
      out(t('pollRootOkLog', { tvsh: String(!!res.status.tvsh), devmode: String(!!res.status.devmode), agent: String(!!res.status.agent) }), 'ok');
      toast(t('pollRootOkToast'), 'ok');
      renderInstallStatusGrid({ manager: res.status, poll: res });
      if (state.device && state.device.summary) {
        Object.assign(state.device.summary, { managerOnline: true, root: true, tvsh: !!res.status.tvsh, devmode: !!res.status.devmode, managerVersion: res.status.version || '', rootShellAvailable: !!res.status.tvsh || !!state.device.summary.sshOpen });
        state.device.manager = { ok: true, data: res.status };
        const sr = await getSuperroot(transport, ip, { port: 8090, timeoutMs: 3000 });
        if (sr.ok) { state.device.superroot = { ok: true, data: sr.data }; Object.assign(state.device.summary, { superrootOnline: true, superrootActive: !!sr.data.active, superrootFindtask: sr.data.findtask, superrootLock: sr.data.lock, superrootTarget: sr.data.target || '' }); }
        if (state.device.quick) state.device.quick = false;
        if (state.device.shells?.ssh) state.device.checks = rebuildChecks(state.device);
        renderDetection(state.device);
        log(t('detectUpdatedLog'), 'dim');
      } else {
        await doDetect({ quick: false });
      }
    } else {
      setInstallStage('poll', res.cancelled ? 'active' : 'fail');
      out(res.cancelled ? t('pollCancelledLog') : t('pollTimeoutLog'), res.cancelled ? 'warn' : 'error');
      toast(res.cancelled ? t('pollCancelledToast') : t('pollTimeoutToast'), 'warn');
    }
  } catch (e) {
    out(t('pollFailLog', { err: e.message || e }), 'error');
  } finally { state.polling = false; if (btn) btn.disabled = false; }
}
async function verifyAppAndLaunch() {
  const ip = $('ip-input').value.trim() || state.ip;
  ilog(t('verifyAppLogChecking', { ip }), 'dim');
  try {
    const apps = await listApps(transport, ip, { port: 8060 });
    if (!apps.ok) { ilog(t('verifyAppLogFail', { err: apps.error || apps.status }), 'error'); toast(t('verifyAppToastFail'), 'err'); return; }
    const app = apps.apps.find((a) => a.id === 'dev') || apps.miragem;
    if (app) ilog(t('verifyAppFound', { id: app.id, name: app.name, version: app.version }), 'ok');
    else ilog(t('verifyAppNotFound'), 'warn');
    const lr = await ecpLaunch(transport, ip, app?.id || 'dev', { port: 8060 });
    ilog(lr.ok ? t('verifyAppLaunchOk', { id: app?.id || 'dev' }) : t('verifyAppLaunchFail', { err: lr.error || lr.status }), lr.ok ? 'ok' : 'error');
    if (lr.ok) toast(t('verifyAppToastOk'), 'ok');
  } catch (e) { ilog(t('verifyAppLogError', { err: e.message || e }), 'error'); }
}
async function gingaCheckRepo() {
  glog(t('gingaRepoChecking'), 'dim');
  try {
    state.localInfo = await transport.localInfo();
    setPlatformAndLocal();
    const li = state.localInfo;
    if (transport.platform !== 'electron') { glog(t('gingaMobileWarn'), 'warn'); toast(t('gingaMobileToast'), 'warn'); return; }
    if (!li.repo) { glog(t('gingaRepoMissingLog'), 'error'); toast(t('gingaRepoMissingToast'), 'err'); return; }
    glog(t('gingaRepoLog', { dir: li.repo.dir }), 'ok');
    glog(t('gingaRepoFilesLog', { start: li.repo.hasStartServers ? t('gingaOk') : t('gingaMissing'), installer: li.repo.hasInstaller ? t('gingaOk') : t('gingaMissing'), fallback: li.repo.hasFallback ? t('gingaOk') : t('gingaMissing') }), 'dim');
    const avail = Object.entries(li.tools || {}).filter(([, v]) => v).map(([k]) => k);
    glog(t('gingaToolsLog', { tools: avail.join(', ') || t('gingaToolsNone') }), 'dim');
  } catch (e) { glog(t('gingaCmdLog', { err: e.message || e }), 'error'); }
}
function gingaCmd(host) { return `ROKU_HOST=${host} ROKU_TARGET=h536x-15.0.4.5537 ROKU_STATE_DIR=/tmp/opencode bash tools/start_servers.sh`; }
async function gingaStartServers() {
  const ip = $('ip-input').value.trim() || state.ip;
  $('btn-ginga-servers').disabled = true;
  glog(t('gingaStartLog', { cmd: gingaCmd(ip) }), 'info');
  try {
    const r = await transport.startServers({ host: ip, target: 'h536x-15.0.4.5537' });
    for (const line of String(r.output || r.error || '').split(/\r?\n/)) if (line.trim()) glog('  ' + line, r.ok ? 'dim' : 'error');
    glog(r.ok ? t('gingaStartOut') : t('gingaStartErrCode', { code: r.code }), r.ok ? 'ok' : 'error');
    toast(r.ok ? t('gingaStartToastOk') : t('gingaStartToastFail'), r.ok ? 'ok' : 'err');
  } catch (e) { glog(t('gingaStartErr', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
  finally { if (transport.platform === 'electron' && state.localInfo?.repo?.hasStartServers) $('btn-ginga-servers').disabled = false; }
}
async function gingaOpenInstaller() {
  glog(t('gingaOpenLog'), 'dim');
  try {
    const r = await transport.openGingaInstaller();
    if (r.ok) { glog(t('gingaOpenOk', { path: r.path }), 'ok'); toast(t('gingaOpenToastOk'), 'ok'); }
    else { glog(t('gingaOpenFail', { err: r.error || '?' }), 'error'); toast(r.error || t('gingaOpenToastFail'), 'err'); }
  } catch (e) { glog(t('gingaCmdLog', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
}
function renderMethodNotes() {
  const panel = $('method-parsejson');
  if (!panel) return;
  let div = $('parsejson-steps');
  if (!div) { div = document.createElement('div'); div.id = 'parsejson-steps'; div.className = 'card'; panel.appendChild(div); }
  const steps = getParsejsonSteps();
  div.innerHTML = `<div class="card-head"><h2>${esc(t('parsejsonNotesTitle'))}</h2><span class="tag">${esc(t('parsejsonNotesTag'))}</span></div><div class="steps-inline" style="margin-bottom:8px">${steps.map((s) => `<span title="${esc(s.detail)}">${s.n}. ${esc(s.title)}</span>`).join('')}</div><div class="hint">${esc(t('parsejsonNotesHint'))}</div>`;
}

// ---------------------------------------------------------------------------
// MANAGER
// ---------------------------------------------------------------------------
function renderManager() {
  const d = state.device;
  const m = d?.manager;
  const sr = d?.superroot;
  $('manager-tag').textContent = m?.ok ? t('mgrTagOnline') : t('mgrTagOffline');
  if (m?.ok) {
    const x = m.data;
    $('manager-status').innerHTML = [
      kv(t('mgrKvOnline'), t('isGridYes'), 'ok'), kv(t('mgrKvRoot'), String(!!x.root), x.root ? 'ok' : 'warn'),
      kv(t('mgrKvTvsh'), `tvsh=${!!x.tvsh} · port=${x.port ?? '—'}`, x.tvsh ? 'ok' : ''),
      kv(t('mgrKvDevmode'), `devmode=${!!x.devmode} · devagree=${x.devagree ?? '—'}`), kv(t('mgrKvAgent'), String(!!x.agent)), kv(t('mgrKvModel'), x.model || '—'),
      kv(t('mgrKvVersion'), x.version || '—'), kv(t('mgrKvUptime'), x.uptime != null ? t('mgrKvUptimeValue', { s: x.uptime, min: Math.floor(x.uptime / 60) }) : '—'),
      kv(t('mgrKvHost'), `${state.ip}:8090`, 'wide'),
    ].join('');
    $('btn-manager-open').disabled = false; $('btn-manager-sysinfo').disabled = false; $('btn-manager-diag').disabled = false;
  } else {
    const extra = d ? t('mgrOfflineNoRoot') : t('mgrOfflineConnect');
    $('manager-status').innerHTML = `<div class="empty">${esc(t('mgrOfflineEmpty', { url: `http://${state.ip}:8090`, extra }))}</div>`;
    $('btn-manager-open').disabled = true; $('btn-manager-sysinfo').disabled = true; $('btn-manager-diag').disabled = true;
  }
  if (sr?.ok) {
    const x = sr.data;
    $('superroot-tag').textContent = x.active ? t('superrootTagActive') : t('superrootTagInactive');
    $('superroot-status').innerHTML = [
      kv(t('srKvActive'), String(!!x.active), x.active ? 'ok' : 'warn'), kv(t('srKvMatchSupported'), `match=${!!x.match} · supported=${!!x.supported}`, x.match ? 'ok' : 'warn'),
      kv(t('srKvFindtask'), String(x.findtask), x.findtask === 0 ? 'ok' : 'warn'), kv(t('srKvLock'), String(x.lock), x.lock === 0 ? 'ok' : 'warn'),
      kv(t('srKvTarget'), x.target || '—'), kv(t('srKvLockAddr'), x.lock_addr || '—'),
      kv(t('srKvBuildKernel'), `build=${!!x.build_ok} · kernel=${!!x.kernel_ok}`), kv(t('srKvLockOptional'), String(!!x.lock_optional)),
      kv(t('srKvPids'), `${x.pids ?? '—'} · ${x.binary ? t('srBinaryOk') : t('srNoBinary')} · ${x.path || '—'}`, 'wide'),
      kv(t('srKvOkMsg'), `${x.ok} ${x.msg || ''}`, 'wide'),
    ].join('');
  } else {
    $('superroot-tag').textContent = '—';
    $('superroot-status').innerHTML = `<div class="empty">${esc(t('superrootEmpty'))}</div>`;
  }
  const launchInput = $('launch-id');
  if (!launchInput.value) launchInput.value = d?.summary?.miragemInstalled ? 'dev' : '';
  renderApps(d?.apps);
}
function renderApps(apps) {
  const box = $('apps-list');
  if (!apps) return;
  if (!apps.ok) { box.innerHTML = `<div class="empty">${esc(t('appsOffline', { err: apps.error || '' }))}</div>`; $('apps-tag').textContent = t('mgrTagOffline'); return; }
  $('apps-tag').textContent = t('appsTagCount', { n: apps.apps.length });
  const miragem = apps.apps.find((a) => a.id === 'dev' || /miragem/i.test(a.name));
  box.innerHTML = apps.apps.map((a) => `<div class="app-row ${miragem && a.id === miragem.id ? 'miragem' : ''}"><div><div class="an">${esc(a.name || '?')}</div><div class="ai">${esc(t('appsRowMeta', { id: a.id, type: a.type, version: a.version }))}</div></div><button class="btn ghost sm" data-launch="${esc(a.id)}">${esc(t('appsLaunchBtn'))}</button></div>`).join('') || `<div class="empty">${esc(t('appsTagNoApps'))}</div>`;
}
async function refreshManager() {
  const ip = $('ip-input').value.trim() || state.ip;
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { toast(t('launchInvalidIp'), 'err'); return; }
  mlog(t('mgrRefreshStart', { ip }), 'dim');
  const [m, sr] = await Promise.all([getManagerStatus(transport, ip, { port: 8090 }), getSuperroot(transport, ip, { port: 8090 })]);
  if (!state.device) state.device = { host: ip, summary: { host: ip, model: '' }, checks: [], shells: {} };
  state.device.manager = m; state.device.superroot = sr;
  if (state.device.summary) {
    if (m.ok) Object.assign(state.device.summary, { online: true, managerOnline: true, root: !!m.data.root, tvsh: !!m.data.tvsh, devmode: !!m.data.devmode, managerVersion: m.data.version || '', rootShellAvailable: !!m.data.tvsh || !!state.device.summary.sshOpen });
    else Object.assign(state.device.summary, { managerOnline: false, superrootOnline: false, superrootActive: false });
    if (sr.ok) Object.assign(state.device.summary, { superrootOnline: true, superrootActive: !!sr.data.active, superrootFindtask: sr.data.findtask, superrootLock: sr.data.lock, superrootTarget: sr.data.target || '' });
  }
  if (state.device.shells?.ssh && state.device.checks) state.device.checks = rebuildChecks(state.device);
  renderManager();
  if (state.device.summary?.online) {
    const pill = $('conn-pill'); const chip = $('tv-chip');
    pill.className = 'pill ok'; pill.textContent = `${ip} ${t('pillOnline')}`;
    chip.textContent = t('tvChipMeta', { model: m.ok ? (m.data.model || 'TV') : (state.device.summary.model || 'TV'), os: m.ok ? (m.data.version || '') : (state.device.summary.osFull || ''), state: state.device.summary.root ? t('stateRootOn') : t('stateNoRoot') });
    chip.className = 'side-chip ' + (state.device.summary.root ? 'ok' : 'warn');
  }
  mlog(m.ok ? t('mgrRefreshOk', { root: String(!!m.data.root), tvsh: String(!!m.data.tvsh), devmode: String(!!m.data.devmode) }) : t('mgrRefreshOffline', { err: m.error || m.status }), m.ok ? 'ok' : 'warn');
  if (sr.ok) mlog(t('mgrRefreshSr', { active: String(!!sr.data.active), findtask: sr.data.findtask, lock: sr.data.lock, target: sr.data.target || '?' }), sr.data.active ? 'ok' : 'warn');
}

// ---------------------------------------------------------------------------
// KERNEL / OFFSETS
// ---------------------------------------------------------------------------
function setKernelBusy(busy, text = '') {
  $('kernel-bar').classList.toggle('indeterminate', !!busy);
  if (busy) $('kernel-bar').style.width = text || '35%';
  else $('kernel-bar').style.width = '0%';
}
function currentU501Port() { return Number($('u501-port').value) || 2223; }
async function ensureU501({ quiet = false } = {}) {
  const ip = $('ip-input').value.trim() || state.ip;
  const port = currentU501Port();
  if (state.u501Client && state.u501Client.sid != null && !state.u501Client.closed && state.u501Client.host === ip && state.u501Client.port === port) return state.u501Client;
  if (state.u501Client) { try { await state.u501Client.close(); } catch { /* ignore */ } state.u501Client = null; }
  if (!transport.hasNativeTcp) throw new Error(t('u501ErrNoTcp'));
  if (!quiet) klog(t('u501LogConnecting', { ip, port }), 'dim');
  const c = await U501Client.connect(transport, ip, port, { timeoutMs: 8000, connectTimeoutMs: 3500 });
  state.u501Client = c;
  klog(t('u501LogConnected', { banner: c.banner }), 'ok');
  return c;
}
function renderU501Steps(steps) {
  $('u501-steps').innerHTML = steps.map((s) => `<span class="stage ${s.state || ''}">${esc(s.label)}</span>`).join('');
}
async function u501Ping() {
  $('btn-u501-ping').disabled = true;
  try {
    const c = await ensureU501();
    const pong = await c.ping();
    const id = await c.id();
    klog(t('u501LogPingOk', { pong: pong.pong, id: id.raw }), 'ok');
    renderU501Steps([{ label: 'PING/PONG', state: 'done' }, { label: t('u501StepId', { uid: id.uid ?? '?', euid: id.euid ?? '?' }), state: 'done' }]);
    renderU501Summary();
    toast(t('u501ToastPingOk'), 'ok');
  } catch (e) {
    klog(t('u501LogPingFail', { err: e.message || e }), 'error');
    renderU501Steps([{ label: t('u501StepConnFail'), state: 'fail' }]);
    toast(t('u501ToastPingFail', { err: e.message || e }), 'err');
  } finally { $('btn-u501-ping').disabled = false; }
}
async function u501Collect() {
  $('btn-u501-collect').disabled = true; $('btn-u501-ping').disabled = true;
  setKernelBusy(true);
  const steps = [];
  const upd = (label, statev = '') => { const ex = steps.find((x) => x.label === label); if (ex) ex.state = statev; else steps.push({ label, state: statev }); renderU501Steps(steps); };
  try {
    const c = await ensureU501();
    upd(t('u501LogConnectedStep'), 'done');
    klog(t('u501CollectStart', { host: c.host, port: c.port, kallsyms: $('u501-kallsyms').checked, libs: $('u501-libs').checked }), 'info');
    const col = await collectViaU501(c, {
      getLibs: $('u501-libs').checked, includeKallsyms: $('u501-kallsyms').checked,
      onProgress: (p) => { if (p.step) { upd(p.step, p.done ? 'done' : 'fail'); if (!p.done) klog(`${p.step}: ${p.error || t('u501StatusFailed')}`, 'warn'); else if (p.size) klog(`${p.step}: ${formatBytes(p.size)}`, 'dim'); } },
    });
    state.collection = col;
    state.collectionEval = evaluateCollection({ collection: col, reported: reportedFromState(), kernelsDoc: state.kernelsDoc, extraSymbols: state.extraSymbols });
    const ev = state.collectionEval;
    klog(t('u501CollectMeta', { kernel: ev.meta.kernel || '?', arch: ev.meta.arch || '?', build: ev.meta.buildInfo || '?', plid: ev.meta.buildPlid || '?' }), 'info');
    klog(t('u501CollectKallsyms', { count: ev.kallsyms.count, zero: ev.kallsyms.zeroCount, target: ev.matchedTarget?.id || t('u501NoKnownTarget') }), ev.matchedTarget ? 'ok' : 'warn');
    for (const [k, v] of Object.entries(ev.symbols)) klog(t('u501CollectSymbol', { k, name: v.name, hex: v.hex }), 'dim');
    if (ev.missingSymbols.length) klog(t('u501CollectMissing', { list: ev.missingSymbols.join(', ') }), 'dim');
    for (const n of col.notes || []) klog(t('u501CollectNote', { note: n }), 'warn');
    klog(t('u501CollectDone', { s: (col.elapsedMs / 1000).toFixed(2), mtd: ev.meta.mtdCount }), 'ok');
    renderU501Summary();
    renderKernelValidation();
    renderMtdList();
    toast(t('u501CollectToastOk'), 'ok');
    generateDraft(true);
  } catch (e) {
    klog(t('u501CollectFail', { err: e.message || e }), 'error');
    toast(t('u501CollectToastFail', { err: e.message || e }), 'err');
  } finally { setKernelBusy(false); $('btn-u501-collect').disabled = false; $('btn-u501-ping').disabled = false; }
}
function renderU501Summary() {
  const col = state.collection;
  if (!col) { $('u501-summary').innerHTML = ''; return; }
  const ev = state.collectionEval || {};
  const meta = ev.meta || {};
  const syms = Object.entries(ev.symbols || {}).map(([k, v]) => t('u501KvSymsFmt', { k, hex: v.hex, name: v.name })).join(' · ');
  $('u501-summary').innerHTML = [
    kv(t('u501KvBanner'), col.banner || '—'), kv(t('u501KvCollectedAt'), col.ts || '—'),
    kv('uname', col.exec?.uname?.output?.trim() || '—', 'wide'),
    kv('id', col.exec?.id?.output?.trim() || '—', 'wide'),
    kv(t('u501KvKernel'), meta.kernel || '—', ev.matchedTarget ? 'ok' : ''), kv(t('u501KvArch'), meta.arch || '—'),
    kv(t('u501KvBuildInfo'), meta.buildInfo || '—'), kv(t('u501KvBuildPlid'), meta.buildPlid || '—'),
    kv(t('u501KvKallsyms'), ev.kallsyms ? t('u501KvKallsymsValue', { count: ev.kallsyms.count, zero: ev.kallsyms.zeroCount }) : '—'), kv(t('u501KvMtd'), t('u501KvMtdValue', { n: (col.mtd || []).length })),
    kv(t('u501KvSymbols'), syms || t('u501KvNone'), 'wide'),
    kv(t('u501KvMissing'), (ev.missingSymbols || []).join(', ') || t('u501KvNone'), 'wide'),
  ].join('');
}
function renderKernelValidation() {
  const box = $('kernel-validation');
  const tag = $('kernel-val-tag');
  const ev = state.collectionEval;
  const dv = state.draftValidation;
  if (!ev?.match && !dv) {
    tag.textContent = t('valTagWaiting');
    tag.style.color = '';
    box.innerHTML = `<div class="empty">${esc(t('valEmpty'))}</div>`;
    return;
  }
  const rows = [];
  const checkName = { kernel: t('valCheckNameKernel'), arch: t('valCheckNameArch'), os: t('valCheckNameOs'), build: t('valCheckNameBuild') };
  if (ev?.match) {
    const matched = ev.matchedTarget;
    tag.textContent = matched ? t('valTagCompatible', { id: matched.id }) : t('valTagIncompatible');
    tag.style.color = matched ? '#8ff0cd' : '#ffdc86';
    const headline = `<div class="val-title"><span class="pill ${matched ? 'ok' : 'warn'}">${esc(matched ? t('valHeadOk') : t('valHeadUnknown'))}</span> <span>${esc(t('valHeadKallsyms', { count: ev.kallsyms.count, found: Object.keys(ev.symbols).length, total: SYMBOL_KEYS.length }))}</span></div>`;
    for (const m of ev.match.results) {
      const tg = m.target;
      const chips = m.checks.map((c) => `<span class="val-chip ${c.ok ? 'ok' : 'bad'}">${esc(t('valChip', { name: c.name, state: c.ok ? t('valOk') : t('valDiverge'), actual: c.actual, expected: c.expected }))}</span>`).join('');
      let symHtml = '';
      if (m.matched && ev.symbolValidation) {
        symHtml = `<table class="sym-table"><thead><tr><th>${esc(t('valTableKey'))}</th><th>${esc(t('valTableExpected'))}</th><th>${esc(t('valTableActual'))}</th><th>${esc(t('valTableStatus'))}</th></tr></thead><tbody>` +
          ev.symbolValidation.checks.map((c) => `<tr><td>${esc(c.key)}</td><td>${esc(c.expected)}</td><td>${esc(c.actual)}</td><td>${c.status === 'compared' ? (c.ok ? t('valStatusCompared') : t('valStatusDiverge')) : c.status === 'not-found' ? t('valStatusNotFound') : t('valStatusExtra')}</td></tr>`).join('') +
          '</tbody></table>';
      }
      rows.push(`<div class="val-target ${m.matched ? 'match' : 'diff'}"><div class="val-title">${m.matched ? '✓' : '✗'} <span>${esc(tg.id)}</span> <span class="tag">${esc(tg.model || '')} · kernel ${esc(tg.kernel || '?')} · ${esc(tg.arch || '?')} · ${esc(tg.os || '')}</span></div><div class="val-checks">${chips}</div>${symHtml}</div>`);
    }
    if (!ev.match.results.length) rows.push(`<div class="empty">${esc(t('valNoKnownTarget'))}</div>`);
  } else {
    tag.textContent = dv.ok ? t('valTagCompatDraft') : (dv.matchedId ? t('valTagSymDiverge') : t('valTagIncompatible'));
    tag.style.color = dv.ok ? '#8ff0cd' : '#ffdc86';
    const headline = `<div class="val-title"><span class="pill ${dv.ok ? 'ok' : 'warn'}">${esc(dv.ok ? t('valTagCompatDraft') : t('valTagDraftNotYet'))}</span> <span>${esc(t('valKnownTarget', { id: dv.matchedId || t('valNoKnownTarget') }))}</span></div>`;
    for (const r of dv.checks || []) {
      const chips = r.checks.map((c) => `<span class="val-chip ${c.ok ? 'ok' : 'bad'}">${esc(t('valChip', { name: c.name, state: c.ok ? t('valOk') : t('valDiverge'), actual: c.actual, expected: c.expected }))}</span>`).join('');
      rows.push(`<div class="val-target ${r.matched ? 'match' : 'diff'}"><div class="val-title">${r.matched ? '✓' : '✗'} ${esc(r.id)}</div><div class="val-checks">${chips}</div></div>`);
    }
    if (dv.symbolValidation) {
      rows.push(`<table class="sym-table"><thead><tr><th>${esc(t('valTableKernelKey'))}</th><th>${esc(t('valTableKernelExpected'))}</th><th>${esc(t('valTableKernelActual'))}</th><th>${esc(t('valTableKernelStatus'))}</th></tr></thead><tbody>` + dv.symbolValidation.checks.map((c) => `<tr><td>${esc(c.key)}</td><td>${esc(c.expected)}</td><td>${esc(c.actual)}</td><td>${c.status === 'compared' ? (c.ok ? t('valStatusCompared') : t('valStatusDiverge')) : c.status === 'not-found' ? t('valStatusNotFound') : t('valStatusExtra')}</td></tr>`).join('') + '</tbody></table>');
    }
    let symTable = '';
    const syms = ev?.symbols || {};
    if (Object.keys(syms).length) {
      symTable = `<table class="sym-table"><thead><tr><th>${esc(t('valTableSymbolKey'))}</th><th>${esc(t('valTableSymbolName'))}</th><th>${esc(t('valTableSymbolAddr'))}</th></tr></thead><tbody>${Object.entries(syms).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v.name)}</td><td>${esc(v.hex)}</td></tr>`).join('')}</tbody></table>`;
    }
    box.innerHTML = headline + rows.join('') + symTable;
    return;
  }
  let symTable = '';
  const syms = ev?.symbols || {};
  if (Object.keys(syms).length) {
    symTable = `<table class="sym-table"><thead><tr><th>${esc(t('valTableSymbolKey'))}</th><th>${esc(t('valTableSymbolName'))}</th><th>${esc(t('valTableSymbolAddr'))}</th></tr></thead><tbody>${Object.entries(syms).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v.name)}</td><td>${esc(v.hex)}</td></tr>`).join('')}</tbody></table>`;
  }
  box.innerHTML = `<div class="val-title"><span class="pill ${ev.matchedTarget ? 'ok' : 'warn'}">${esc(ev.matchedTarget ? t('valHeadOk') : t('valHeadUnknown'))}</span> <span>${esc(t('valHeadKallsyms', { count: ev.kallsyms.count, found: Object.keys(ev.symbols).length, total: SYMBOL_KEYS.length }))}</span></div>` + rows.join('') + symTable;
}
function renderMtdList() {
  const parts = state.collection?.mtd || [];
  const box = $('mtd-list');
  if (!state.collection) { box.innerHTML = `<div class="empty">${esc(t('mtdEmptyNoCollection'))}</div>`; $('mtd-actions').style.display = 'none'; return; }
  if (!parts.length) { box.innerHTML = `<div class="empty">${esc(t('mtdEmptyNone'))}</div>`; $('mtd-actions').style.display = 'none'; return; }
  if (state.selectedMtd < 0 || state.selectedMtd >= parts.length) state.selectedMtd = 0;
  box.innerHTML = parts.map((p, i) => `<div class="mtd-item ${i === state.selectedMtd ? 'selected' : ''}" data-mtd="${i}"><div><div class="mn">${esc(p.name)} <span style="color:var(--dim);font-weight:400">(${esc(p.dev)})</span></div><div class="md">${esc(p.device)} · ${esc(formatBytes(p.size))} (${p.size} bytes)</div></div><span class="tag">${esc(i === state.selectedMtd ? t('mtdSelectedTag') : t('mtdSelectTag'))}</span></div>`).join('');
  $('mtd-actions').style.display = '';
  $('btn-mtd-dump').disabled = false;
}
function renderMtdDumpResult(res) {
  const part = res.part;
  let text;
  if (res.cancelled) text = t('mtdResultCancelled', { bytes: formatBytes(res.bytesRead), md5: res.md5 });
  else if (!res.complete) text = t('mtdResultIncomplete', { bytes: formatBytes(res.bytesRead), total: formatBytes(res.requestedSize), md5: res.md5 });
  else text = t('mtdResultComplete', { bytes: formatBytes(res.bytesRead), md5: res.md5, s: (res.elapsedMs / 1000).toFixed(1) });
  $('mtd-result').innerHTML = `<div>${esc(text)}</div><div class="btn-row"><button class="btn ghost sm" data-mtd-act="analyze" ${res.bytesRead ? '' : 'disabled'}>${esc(t('mtdBtnAnalyze'))}</button><button class="btn ghost sm" data-mtd-act="save" ${res.bytesRead ? '' : 'disabled'}>${esc(t('mtdBtnSave'))}</button></div>`;
}
async function runMtdDump() {
  const part = state.collection?.mtd?.[state.selectedMtd];
  if (!part) { toast(t('mtdErrSelect'), 'err'); return; }
  let c;
  try { c = await ensureU501(); } catch (e) { klog(t('mtdErrNoClient', { err: e.message || e }), 'error'); toast(t('mtdErrConnectToast'), 'err'); return; }
  state.mtdController = new AbortController();
  $('btn-mtd-dump').disabled = true; $('btn-mtd-cancel').classList.remove('hidden');
  $('mtd-bar').style.width = '0%'; $('mtd-result').textContent = t('mtdResultReading', { device: part.device, size: formatBytes(part.size) });
  klog(t('mtdLogStart', { device: part.device, name: part.name, size: part.size }), 'info');
  try {
    const res = await dumpMtdReadonly(c, {
      device: part.device, size: part.size, chunkSize: 1024 * 1024, signal: state.mtdController.signal,
      onProgress: (p) => { $('mtd-bar').style.width = p.pct.toFixed(1) + '%'; $('mtd-result').textContent = t('mtdResultProgress', { device: part.device, bytes: formatBytes(p.bytes), total: formatBytes(p.total), pct: p.pct.toFixed(1) }); },
    });
    state.mtdDump = { ...res, part };
    $('mtd-bar').style.width = '100%';
    renderMtdDumpResult(state.mtdDump);
    if (res.cancelled) klog(t('mtdLogCancelled', { bytes: res.bytesRead }), 'warn');
    else if (!res.complete) klog(t('mtdLogIncomplete', { bytes: res.bytesRead, total: res.requestedSize }), 'warn');
    else klog(t('mtdLogComplete', { bytes: formatBytes(res.bytesRead), md5: res.md5 }), 'ok');
    if (res.bytesRead && $('mtd-analyze').checked && !res.cancelled) await runKernelAnalysis(res.data, `mtd_${part.dev}_${part.name}.bin`, { origin: 'mtd' });
    toast(res.complete ? t('mtdToastComplete') : (res.cancelled ? t('mtdToastCancelled') : t('mtdToastIncomplete')), res.complete ? 'ok' : 'warn');
  } catch (e) {
    $('mtd-result').textContent = t('mtdSaveFail', { err: e.message || e });
    klog(t('mtdLogFail', { err: e.message || e }), 'error');
    toast(t('mtdToastFail', { err: e.message || e }), 'err');
  } finally { $('btn-mtd-dump').disabled = false; $('btn-mtd-cancel').classList.add('hidden'); state.mtdController = null; }
}
async function pickKernelFile() {
  try {
    const r = await transport.openFile({ title: t('fileCardTitle'), multiple: false, maxBytes: 320 * 1024 * 1024 });
    if (r.canceled || !r.files.length) return;
    const f = r.files[0];
    if (f.error) { $('file-info').textContent = t('fileInfoError', { err: f.error }); toast(f.error, 'err'); return; }
    const bytes = base64ToBytes(f.base64);
    state.localFile = { name: f.name, bytes, size: bytes.length, md5: md5(bytes) };
    $('file-info').innerHTML = t('fileInfo', { name: esc(f.name), size: esc(formatBytes(bytes.length)), bytes: bytes.length, md5: md5(bytes), path: esc(f.path || '') });
    $('btn-file-analyze').disabled = false;
    $('btn-file-pc').classList.toggle('hidden', transport.platform !== 'electron');
    $('btn-file-save-kernel').classList.add('hidden'); $('btn-file-save-report').classList.add('hidden');
    $('kernel-analysis').innerHTML = '';
    klog(t('fileSelectedLog', { name: f.name, size: formatBytes(bytes.length), md5: md5(bytes) }), 'info');
  } catch (e) { toast(t('filePickFail', { err: e.message || e }), 'err'); klog(String(e.message || e), 'error'); }
}
function renderAnalysis(res) {
  const box = $('kernel-analysis');
  if (!res) { box.innerHTML = ''; return; }
  const stages = (res.stages || []).map((s, i) => `<div class="kv full"><div class="k">${esc(t('anStage', { i, fmt: s.format, label: s.label && s.label !== 'root' ? ' · ' + s.label : '' }))}</div><div class="v">${esc(formatBytes(s.size))} · md5 ${esc(s.md5 || '')}${s.note ? ' · ' + esc(s.note) : ''}</div></div>`).join('');
  const elf = res.extracted?.elf || (res.rootFormat === 'ELF' ? res.extracted?.elf : null);
  const syms = Object.entries(res.symbols || {});
  const cards = [];
  cards.push(`<div class="kv"><div class="k">${esc(t('anFormat'))}</div><div class="v">${esc(res.rootFormat || '?')} · <span style="color:${res.kernelDetected ? '#8ff0cd' : '#ffdc86'}">${esc(res.kernelDetected ? t('anDetected') : t('anNotConfirmed'))}</span></div></div>`);
  cards.push(`<div class="kv"><div class="k">${esc(t('anFile'))}</div><div class="v">${esc(res.name)} · ${esc(formatBytes(res.size))} · md5 ${esc(res.md5)}</div></div>`);
  cards.push(`<div class="kv full"><div class="k">${esc(t('anBanner'))}</div><div class="v">${esc(res.banner || '—')}</div></div>`);
  if (res.extracted) cards.push(`<div class="kv full"><div class="k">${esc(t('anExtracted', { fmt: res.extractedFormat || res.extracted.format || '?' }))}</div><div class="v">${esc(formatBytes(res.extracted.size || 0))} · md5 ${esc(res.extracted.md5 || '')}${res.extracted.arch ? ' · arch ' + esc(res.extracted.arch) + ' · entry ' + esc(res.extracted.entry || '') : ''}</div></div>`);
  if (elf || res.rootFormat === 'ELF') {
    const e = elf || res;
    cards.push(`<div class="kv"><div class="k">${esc(t('anElf'))}</div><div class="v">ELF${esc(e.classBits || 32)} ${esc(e.endian || 'le')} · ${esc(e.machineName || '?')} · entry ${esc(e.entry || '?')} · ${e.sectionCount ?? (e.sections || []).length} ${esc(t('anSections'))} · ${e.symbolCount ?? '?'} ${esc(t('anSymbols'))}</div></div>`);
    cards.push(`<div class="kv"><div class="k">${esc(t('anExploitSyms'))}</div><div class="v">${syms.length ? syms.map(([k, v]) => `${esc(k)} ${v > 0 ? '0x' + (v >>> 0).toString(16) : esc(v)}`).join(' · ') : esc(t('anNone'))}</div></div>`);
    const secs = (e.sections || []).filter((s) => s.name).slice(0, 14);
    if (secs.length) cards.push(`<div class="kv full"><div class="k">${esc(t('anSections'))}</div><div class="v">${secs.map((s) => `${esc(s.name)}@0x${(s.addr >>> 0).toString(16)}(0x${(s.size >>> 0).toString(16)})`).join(' · ')}</div></div>`);
  }
  if (res.notes?.length) cards.push(`<div class="kv full"><div class="k">${esc(t('anNotes'))}</div><div class="v"><ul class="notes-list">${res.notes.slice(0, 24).map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div></div>`);
  box.innerHTML = cards.join('') + stages;
  $('btn-file-save-report').classList.remove('hidden');
  $('btn-file-save-kernel').classList.toggle('hidden', !res.extractedBytes);
}
async function runKernelAnalysis(bytes, name, { origin = 'file' } = {}) {
  if (!bytes || !bytes.length) { toast(t('fileEmptyToast'), 'err'); return; }
  setKernelBusy(true);
  $('btn-file-analyze').disabled = true; $('btn-file-pc').disabled = true;
  klog(t('fileAnalyzingLog', { name, size: formatBytes(bytes.length), md5: md5(bytes) }), 'info');
  try {
    if (looksLikeSymbolsText(bytes)) {
      const text = utf8Decode(bytes);
      const sym = analyzeSymbolsText(text);
      const extra = {};
      for (const v of Object.values(sym.symbols || {})) extra[v.name] = v.addr;
      state.extraSymbols = extra;
      state.analysis = { name, size: bytes.length, md5: md5(bytes), rootFormat: 'System.map/kallsyms', kernelDetected: false, notes: [t('fileSystemMapNote', { count: sym.count, zero: sym.zeroCount })], stages: [], symbols: extra, extracted: null, extractedBytes: null, banner: '' };
      for (const [k, v] of Object.entries(sym.symbols || {})) klog(t('fileSymbolLog', { k, name: v.name, hex: v.hex }), 'dim');
      klog(t('fileSystemMapLog', { count: sym.count, list: Object.keys(sym.symbols || {}).join(', ') || t('anNone') }), 'ok');
      renderAnalysis(state.analysis);
      generateDraft(true);
      toast(t('fileSystemMapToast'), 'ok');
      return;
    }
    const res = await analyzeKernelBytesAsync(bytes, {
      name,
      decompressXz: transport.platform === 'electron' ? (b) => transport.xzDecompress(b) : null,
      onLog: (m) => klog('  ' + m, 'dim'),
    });
    state.analysis = res;
    klog(t('fileResultLog', { fmt: res.rootFormat, detected: res.kernelDetected, extracted: res.extractedFormat || '—', ms: res.elapsedMs }), res.kernelDetected ? 'ok' : 'warn');
    if (res.banner) klog(t('fileBannerLog', { banner: res.banner }), 'info');
    if (res.extracted?.elf) klog(t('fileElfLog', { arch: res.extracted.elf.machineName, entry: res.extracted.elf.entry, sections: res.extracted.elf.sectionCount, symbols: res.extracted.elf.symbolCount }), 'info');
    renderAnalysis(res);
    if (res.kernelDetected || Object.keys(res.symbols || {}).length) generateDraft(true);
    toast(res.kernelDetected ? t('fileKernelOkToast') : t('fileKernelWarnToast'), res.kernelDetected ? 'ok' : 'warn');
  } catch (e) {
    klog(t('fileAnalysisFailLog', { err: e.message || e }), 'error'); toast(t('fileAnalysisFailToast', { err: e.message || e }), 'err');
  } finally { setKernelBusy(false); $('btn-file-analyze').disabled = !state.localFile; $('btn-file-pc').disabled = false; }
}
async function runPcTools() {
  if (!state.localFile) return;
  const btn = $('btn-file-pc'); btn.disabled = true;
  klog(t('filePcStart'), 'info');
  setKernelBusy(true);
  try {
    const r = await transport.pcAnalyze({ bytes: state.localFile.bytes, name: state.localFile.name });
    if (!r) { klog(t('filePcOnlyWarn'), 'warn'); return; }
    for (const line of (r.logs || []).slice(0, 80)) for (const l of String(line).split(/\r?\n/)) if (l.trim()) klog(t('filePcLine', { line: l.slice(0, 300) }), 'dim');
    klog(t('filePcToolsAvail', { tools: Object.entries(r.tools || {}).filter(([, v]) => v).map(([k]) => k).join(', ') || t('anNone') }), 'info');
    const kf = (r.extracted || []).filter((f) => f.kernelish);
    klog(t('filePcExtracted', { total: (r.extracted || []).length, kernel: kf.length }), kf.length ? 'ok' : 'warn');
    if (kf.length) {
      const f = kf[0];
      klog(t('filePcAnalyzing', { path: f.path, size: formatBytes(f.size) }), 'info');
      const bytes = base64ToBytes(f.base64);
      await runKernelAnalysis(bytes, f.path.split('/').pop(), { origin: 'pc-tools' });
    }
    toast(t('filePcDoneToast'), 'ok');
  } catch (e) { klog(t('filePcFail', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
  finally { btn.disabled = false; setKernelBusy(false); }
}
async function saveAnalysisJson() {
  if (!state.analysis) return;
  const clean = sanitizeBinaryAnalysis(state.analysis);
  const text = JSON.stringify(clean, null, 2) + '\n';
  try {
    const r = await transport.saveFile({ name: `kernel-analysis-${(state.analysis.md5 || 'res').slice(0, 8)}.json`, mime: 'application/json', base64: bytesToBase64(utf8Encode(text)) });
    if (r.canceled) return;
    klog(t('fileAnalysisExportedLog', { path: r.path || r.name || t('anFile') }), 'ok'); toast(t('fileAnalysisExportedToast'), 'ok');
  } catch (e) { toast(t('fileSaveFail', { err: e.message || e }), 'err'); }
}
async function saveExtractedKernel() {
  const res = state.analysis;
  if (!res?.extractedBytes) { toast(t('fileNothingExtracted'), 'warn'); return; }
  const ext = res.extractedFormat === 'ELF' ? '.elf' : '.bin';
  const name = `${(res.extractedName || 'kernel-extracted')}${ext}`;
  try {
    const r = await transport.saveFile({ name, mime: 'application/octet-stream', base64: bytesToBase64(res.extractedBytes) });
    if (r.canceled) return;
    klog(t('fileExtractedSavedLog', { path: r.path || r.name || name, size: formatBytes(res.extractedBytes.length) }), 'ok'); toast(t('fileExtractedSavedToast'), 'ok');
  } catch (e) { toast(t('fileSaveFail', { err: e.message || e }), 'err'); }
}
function generateDraft(auto = false) {
  if (!state.kernelsDoc) { if (!auto) toast(t('draftNeedKernelsToast'), 'err'); return; }
  if (!state.collection && !state.analysis) { if (!auto) toast(t('draftNeedDataToast'), 'warn'); return; }
  try {
    const res = buildKernelDraft({ collection: state.collection, reported: reportedFromState(), kernelsDoc: state.kernelsDoc, analysis: state.analysis, extraSymbols: state.extraSymbols });
    state.draftResult = res; state.draft = res.draft; state.draftText = JSON.stringify(res.draft, null, 2) + '\n';
    state.draftValidation = validateDraftAgainstKernels(state.draft, state.kernelsDoc);
    renderDraft();
    renderKernelValidation();
    const tg = res.draft.targets[0];
    const val = state.draftValidation.ok ? t('draftValOk', { id: state.draftValidation.matchedId }) : t('draftValNot');
    klog(t('draftLog', { id: tg.id, kernel: tg.kernel, arch: tg.arch, found: Object.keys(res.symbols).length, total: SYMBOL_KEYS.length, todos: tg._todo.length, val }), state.draftValidation.ok ? 'ok' : 'warn');
    if (auto) log(t('draftLogUpdated'), 'dim');
    if (state.view === 'github') buildReport(true);
  } catch (e) { klog(t('draftGenFailLog', { err: e.message || e }), 'error'); if (!auto) toast(String(e.message || e), 'err'); }
}
function renderDraft() {
  const d = state.draft;
  if (!d) { $('draft-tag').textContent = t('draftTagNone'); return; }
  const tg = d.targets[0];
  const todos = tg._todo || [];
  const symN = Object.keys(tg._symbolEvidence || {}).length;
  const derivedOffsets = Object.entries(tg.offsets || {}).filter(([, v]) => v !== 'TODO').length;
  $('draft-tag').textContent = t('draftTag', { todos: todos.length, derived: derivedOffsets });
  const dv = state.draftValidation;
  const valText = dv?.ok ? t('draftValOk', { id: dv.matchedId }) : (dv?.matchedId ? t('valDraftMatched', { id: dv.matchedId }) : t('valDraftNotMatched'));
  $('draft-summary').innerHTML = [
    kv(t('draftKvId'), tg.id), kv(t('draftKvModel'), tg.model), kv(t('draftKvOs'), tg.os), kv(t('draftKvBuild'), tg.build), kv(t('draftKvBuildSuffix'), tg.build_suffix),
    kv(t('draftKvKernel'), tg.kernel), kv(t('draftKvArch'), tg.arch), kv(t('draftKvUname'), tg.uname, 'wide'),
    kv(t('draftKvSymbols'), `${symN}/${SYMBOL_KEYS.length}`), kv(t('draftKvOffsets'), `${derivedOffsets}/${OFFSET_KEYS.length}`),
    kv(t('draftKvValidation'), valText, dv?.ok ? 'ok' : 'warn'),
    kv(t('draftKvSuperroot'), `${tg.superroot.grsec_block} / ${tg.superroot.grsec_lock}`, 'warn'),
  ].join('');
  $('draft-todos').innerHTML = todos.map((x) => `<div class="todo-item">${esc(x)}</div>`).join('');
  $('draft-preview').textContent = state.draftText;
  $('btn-draft-save').disabled = false; $('btn-draft-copy').disabled = false;
}
async function runFallbackKernel() {
  const ip = $('ip-input').value.trim() || state.ip;
  const btn = $('btn-fallback-run'); btn.disabled = true;
  klog(t('fallbackStart', { ip, port: currentU501Port() }), 'info');
  try {
    const r = await transport.runFallbackKernel({ host: ip, port: currentU501Port() });
    for (const line of String(r.output || r.error || '').split(/\r?\n/).slice(-80)) if (line.trim()) klog(t('filePcLine', { line: line.slice(0, 300) }), 'dim');
    if (r.ok) klog(t('fallbackDone', { dir: r.outDir }), 'ok'); else klog(t('fallbackFail', { code: r.code, timeout: r.timedOut ? t('fallbackTimeout') : '' }), 'error');
    if (r.draft) {
      state.draft = r.draft; state.draftText = JSON.stringify(r.draft, null, 2) + '\n';
      state.draftValidation = validateDraftAgainstKernels(r.draft, state.kernelsDoc);
      renderDraft(); renderKernelValidation();
      klog(t('fallbackLoaded'), 'ok');
    }
    toast(r.ok ? t('fallbackToastOk') : t('fallbackToastFail'), r.ok ? 'ok' : 'err');
  } catch (e) { klog(t('fallbackLocalFail', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
  finally { btn.disabled = false; }
}

// ---------------------------------------------------------------------------
// GITHUB
// ---------------------------------------------------------------------------
const GH_TOKEN_KEY = 'miragem_github_token';
function currentGithubSettings() {
  return {
    repo: ($('gh-repo').value.trim() || DEFAULT_GITHUB_REPO).replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, ''),
    mode: $('gh-mode').value || 'issue',
    token: $('gh-token').value.trim(),
    dryRun: $('gh-dry').checked,
    remember: $('gh-remember').checked,
  };
}
function buildReport(silent = false) {
  if (!state.draft) { if (!silent) toast(t('ghNeedDraftToast'), 'warn'); return false; }
  const repo = currentGithubSettings().repo || DEFAULT_GITHUB_REPO;
  const summary = state.collection ? summarizeCollection(state.collection, state.collectionEval) : {
    kernel: state.draft.targets[0].kernel, arch: state.draft.targets[0].arch, os: state.draft.targets[0].os, build: state.draft.targets[0].build,
    uname: state.draft.targets[0].uname, mtd: [], files: {}, symbols: {},
  };
  const logs = state.collectLogLines.slice();
  const extraSecrets = [];
  const tok = $('gh-token').value.trim();
  if (tok) extraSecrets.push(tok);
  const sanitized = sanitizeForPublish({ draft: state.draft, collectionSummary: summary, logLines: logs, extraSecrets });
  const report = buildPortReport({ draft: sanitized.draft, summary: sanitized.summary, logLines: sanitized.logLines, repo });
  const issue = buildGithubIssuePayload({ draft: sanitized.draft, report, repo });
  const bundle = buildPublishFiles({ draft: sanitized.draft, report, logLines: sanitized.logLines });
  state.reportDraft = sanitized.draft; state.reportSummary = sanitized.summary; state.reportLogLines = sanitized.logLines;
  state.report = report; state.issuePayload = issue; state.bundle = bundle;
  const tg = sanitized.draft.targets[0];
  const s = currentGithubSettings();
  $('gh-payload-tag').textContent = t('ghPayloadReady', { n: bundle.files.length });
  const sizeText = t('ghValueReportSize', { chars: report.length, trunc: issue.truncated ? t('ghValueTrunc', { n: issue.bodyForUrlLength }) : '' });
  $('gh-summary').innerHTML = [
    kv(t('ghKvTitle'), issue.title, 'wide'),
    kv(t('ghKvRepo'), repo), kv(t('ghKvMode'), s.mode === 'pr' ? t('ghValuePr') : t('ghValueIssue')),
    kv(t('ghKvTarget'), `${tg.model} · ${tg.kernel} · ${tg.os}`, 'wide'),
    kv(t('ghKvFiles'), bundle.files.map((f) => f.path).join(' · '), 'wide'),
    kv(t('ghKvReportSize'), sizeText),
    kv(t('ghKvContent'), t('ghValueTextOnly'), 'ok', 'wide'),
    kv(t('ghKvUrl'), issue.prefilledUrl.slice(0, 120) + (issue.prefilledUrl.length > 120 ? '…' : ''), 'wide'),
  ].join('');
  $('gh-preview').textContent = report.length > 8000 ? report.slice(0, 8000) + '\n' + t('ghPreviewTruncated', { n: report.length }) : report;
  for (const id of ['btn-gh-save-json', 'btn-gh-save-md', 'btn-gh-save-draft', 'btn-gh-copy-md']) $(id).disabled = false;
  if (!silent) log(t('ghGeneratedLog', { chars: report.length, files: bundle.files.length }), 'ok');
  return true;
}
async function sendGithub() {
  if (!state.draft) { toast(t('ghNeedDraftToast'), 'warn'); return; }
  if (!state.report) { if (!buildReport()) return; }
  const cfg = currentGithubSettings();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cfg.repo)) { toast(t('ghInvalidRepoToast'), 'err'); return; }
  if (!cfg.dryRun && !cfg.token) { toast(t('ghNeedTokenToast'), 'err'); return; }
  if (!cfg.dryRun) {
    const ok = confirm(t(cfg.mode === 'pr' ? 'ghConfirmPr' : 'ghConfirmIssue', { repo: cfg.repo }));
    if (!ok) { gghLog(t('ghSendCancelled'), 'warn'); return; }
  }
  const btn = $('btn-gh-send'); btn.disabled = true;
  gghLog(t('ghSendHeader', { mode: cfg.dryRun ? t('ghModeDryRun') : t('ghModeReal'), mode2: cfg.mode, repo: cfg.repo }), 'info');
  try {
    const res = await sendToGithub({
      token: cfg.token, repo: cfg.repo, mode: cfg.mode, draft: state.reportDraft, report: state.report, logLines: state.reportLogLines,
      dryRun: cfg.dryRun, fetchImpl: fetchFromTransport(transport), onLog: (m, lv) => gghLog(m, lv || 'info'),
    });
    state.githubResult = res;
    if (res.ok) {
      gghLog(t('ghResultOk', { state: res.simulated ? t('ghResultSimulated') : t('ghResultSent'), url: res.url || '' }), 'ok');
      toast(res.dryRun ? t('ghDryToast') : t('ghSentToast'), 'ok');
      if (!res.dryRun && cfg.remember && cfg.token) {
        try { const s = await transport.secretSet(GH_TOKEN_KEY, cfg.token); gghLog(t('ghTokenSavedLog', { kind: s.encrypted ? t('ghTokenSavedEncrypted') : t('ghTokenSavedPrivate') }), 'dim'); }
        catch (e) { gghLog(t('ghTokenSaveErrLog', { err: e.message || e }), 'warn'); }
      }
      if (!res.dryRun) $('gh-token').value = '';
    } else {
      gghLog(t('ghFailLog', { err: res.error || '?' }), 'error'); toast(t('ghFailToast', { err: res.error || '?' }), 'err');
    }
  } catch (e) { gghLog(t('ghErrorLog', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
  finally { btn.disabled = false; }
}
async function openPrefilledIssue() {
  if (!state.draft) { toast(t('ghNeedDraftToast'), 'warn'); return; }
  if (!state.report) buildReport();
  const s = currentGithubSettings();
  const url = buildGithubIssuePayload({ draft: state.reportDraft, report: state.report, repo: s.repo }).prefilledUrl;
  try {
    gghLog(t('ghOpeningIssueLog', { repo: s.repo, len: url.length }), 'dim');
    const r = await transport.openExternal(url);
    if (r && r.ok === false) throw new Error(r.error || 'fail');
    gghLog(t('ghIssueUrlOpened', { repo: s.repo }), 'ok');
    toast(t('ghIssueOpenedToast'), 'ok');
  } catch (e) { gghLog(t('ghOpenFailLog', { err: e.message || e }), 'error'); toast(t('ghOpenFailToast', { err: e.message || e }), 'err'); }
}
async function saveTextFile(name, text, mime = 'text/plain') {
  try {
    const r = await transport.saveFile({ name, mime, base64: bytesToBase64(utf8Encode(text)) });
    if (r.canceled) return;
    gghLog(t('ghSavedLog', { path: r.path || r.name || name, size: formatBytes(utf8Encode(text).length) }), 'ok'); toast(t('ghSavedToast'), 'ok');
  } catch (e) { gghLog(t('ghSaveFail', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || t('copiedToast'), 'ok'); }
  catch {
    try {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(okMsg || t('copiedToast'), 'ok');
    } catch { toast(t('logCopyFail'), 'err'); }
  }
}
async function tokenAction(action) {
  try {
    if (action === 'save') {
      const tok = $('gh-token').value.trim();
      if (!tok) { toast(t('ghTokenNeedToast'), 'err'); return; }
      const r = await transport.secretSet(GH_TOKEN_KEY, tok);
      gghLog(t('ghTokenSavedLog', { kind: r.encrypted ? t('ghTokenSavedEncrypted') : t('ghTokenSavedPrivate') }), 'ok'); toast(t('ghTokenSavedToast'), 'ok');
    } else if (action === 'load') {
      const r = await transport.secretGet(GH_TOKEN_KEY);
      if (r.value) { $('gh-token').value = r.value; gghLog(t('ghTokenLoadedLog'), 'ok'); toast(t('ghTokenLoadedToast'), 'ok'); }
      else { gghLog(t('ghTokenNoneLog'), 'warn'); toast(t('ghTokenNoneToast'), 'warn'); }
    } else if (action === 'del') {
      await transport.secretDel(GH_TOKEN_KEY); $('gh-token').value = ''; gghLog(t('ghTokenRemovedLog'), 'ok'); toast(t('ghTokenRemovedToast'), 'ok');
    }
  } catch (e) { gghLog(t('ghTokenOpFail', { err: e.message || e }), 'error'); toast(String(e.message || e), 'err'); }
}

// ---------------------------------------------------------------------------
// Binding de eventos
// ---------------------------------------------------------------------------
function bind() {
  $('nav').addEventListener('click', (e) => { const b = e.target.closest('.nav-btn'); if (b) showView(b.dataset.view); });
  $('lang-select').addEventListener('change', (e) => { applyLocale(e.target.value, { persist: true }); toast(t('languageLabel') + ': ' + e.target.value, 'ok'); });

  $('btn-log-toggle').onclick = () => $('log-drawer').classList.toggle('collapsed');
  $('btn-log-close').onclick = () => $('log-drawer').classList.toggle('collapsed');
  $('btn-log-copy').onclick = () => copyText(state.globalLog.map((l) => `[${l.time}] ${l.msg}`).join('\n'), t('logCopied'));
  $('btn-log-clear').onclick = () => { state.globalLog = []; $('global-log').innerHTML = ''; $('log-count').textContent = '0'; $('log-badge').textContent = '0'; };

  $('btn-detect').onclick = () => doDetect({ quick: false });
  $('btn-quick').onclick = () => doDetect({ quick: true });
  $('btn-scan').onclick = doScan;
  $('scan-results').addEventListener('click', (e) => {
    const it = e.target.closest('.scan-item'); if (!it) return;
    $('ip-input').value = it.dataset.host; $('subnet-input').value = deriveSubnet(it.dataset.host) || $('subnet-input').value;
    doDetect({ quick: false });
  });
  $('ip-input').addEventListener('change', () => { const b = deriveSubnet($('ip-input').value.trim()); if (b && !$('subnet-input').value) $('subnet-input').value = b; });
  $('ip-input').addEventListener('input', () => { const ip = $('ip-input').value.trim(); state.ip = ip; if (!state.device) $('tv-chip').textContent = t('tvChipPrefix', { ip: ip || '—' }); });

  $('method-tabs').addEventListener('click', (e) => { const b = e.target.closest('.method-tab'); if (b) setMethod(b.dataset.method); });
  $('btn-zip-embedded').onclick = loadEmbeddedZip;
  $('btn-zip-pick').onclick = pickZip;
  $('btn-zip-github').onclick = downloadZipFromGithub;
  $('btn-install').onclick = () => runInstall(false);
  $('btn-portal-dry').onclick = () => runInstall(true);
  $('btn-verify-app').onclick = verifyAppAndLaunch;
  $('btn-poll-root').onclick = () => runPollRoot('install');
  $('btn-cancel-install').onclick = () => { if (state.installController) state.installController.abort(); };
  $('btn-clear-install-log').onclick = () => clearSectionLog('install-log');
  $('btn-poll-root-ginga').onclick = () => runPollRoot('ginga');
  $('btn-ginga-copy').onclick = async () => {
    const text = [t('gingaCopyHeader'), ...getGingaSteps().map((s) => `${s.n}. ${s.title}\n   ${s.detail}`)].join('\n');
    try { await navigator.clipboard.writeText(text); toast(t('gingaStepsCopied'), 'ok'); } catch { toast(t('gingaCopyFail'), 'err'); }
  };
  $('btn-ginga-check').onclick = gingaCheckRepo;
  $('btn-ginga-servers').onclick = gingaStartServers;
  $('btn-ginga-installer').onclick = gingaOpenInstaller;

  $('btn-manager-refresh').onclick = refreshManager;
  $('btn-manager-open').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    try { await transport.openExternal(managerUrl(ip, 8090)); mlog(t('mgrOpenLogOk', { url: managerUrl(ip, 8090) }), 'ok'); }
    catch (e) { mlog(t('mgrOpenFail', { err: e.message || e }), 'error'); }
  };
  $('btn-manager-sysinfo').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    mlog(t('mgrSysinfoStart'), 'dim');
    const r = await getSysinfo(transport, ip, { port: 8090 });
    if (r.ok) { mlog(t('mgrSysinfoOk', { json: JSON.stringify(r.data, null, 2) }), 'ok'); toast(t('mgrSysinfoOkToast'), 'ok'); }
    else { mlog(t('mgrSysinfoFail', { err: r.error || r.status }), 'error'); toast(t('mgrSysinfoFailToast'), 'err'); }
  };
  $('btn-manager-diag').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    mlog(t('mgrDiagStart'), 'dim');
    const r = await getDiag(transport, ip, { port: 8090 });
    if (r.ok) {
      const j = r.data || {};
      mlog(t('mgrDiagSummary', { summary: JSON.stringify(j.summary || j).slice(0, 400) }), 'ok');
      for (const c of j.checks || []) mlog(t('mgrDiagCheck', { level: c.level || '?', name: c.name || c.id || '', detail: c.detail || '' }), c.level === 'ok' ? 'ok' : c.level === 'warn' ? 'warn' : 'error');
      toast(t('mgrDiagOkToast'), 'ok');
    } else { mlog(t('mgrDiagFail', { err: r.error || r.status }), 'error'); toast(t('mgrDiagFailToast'), 'err'); }
  };
  $('keypad').addEventListener('click', async (e) => {
    const b = e.target.closest('.key-btn'); if (!b) return;
    const ip = $('ip-input').value.trim() || state.ip;
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { toast(t('launchInvalidIp'), 'err'); return; }
    const r = await ecpKeypress(transport, ip, b.dataset.key, { port: 8060 });
    mlog(r.ok ? t('ecpKeyOk', { key: b.dataset.key }) : t('ecpKeyFail', { key: b.dataset.key, err: r.error || r.status }), r.ok ? 'ok' : 'error');
    if (!r.ok) toast(t('ecpKeyToastFail', { key: b.dataset.key }), 'err');
  });
  $('btn-launch').onclick = async () => {
    const id = $('launch-id').value.trim(); const ip = $('ip-input').value.trim() || state.ip;
    if (!id) { toast(t('launchEmptyToast'), 'err'); return; }
    const r = await ecpLaunch(transport, ip, id, { port: 8060 });
    mlog(r.ok ? t('ecpLaunchOk', { id }) : t('ecpLaunchFail', { id, err: r.error || r.status }), r.ok ? 'ok' : 'error');
    toast(r.ok ? t('ecpLaunchToastOk', { id }) : t('ecpLaunchToastFail'), r.ok ? 'ok' : 'err');
  };
  $('btn-active-app').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    const r = await getActiveApp(transport, ip, { port: 8060 });
    if (r.ok) { mlog(t('ecpActiveOk', { json: JSON.stringify(r.data) }), 'ok'); toast(t('ecpActiveToastOk', { name: r.data.name || r.data.id || '?' }), 'ok'); }
    else { mlog(t('ecpActiveFail', { err: r.error || r.status }), 'error'); toast(t('ecpActiveToastFail'), 'err'); }
  };
  $('btn-list-apps').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    mlog(t('appsListStart', { ip }), 'dim');
    try {
      const apps = await listApps(transport, ip, { port: 8060 });
      if (!state.device) state.device = { host: ip, summary: {}, shells: {} };
      state.device.apps = apps;
      renderApps(apps);
      mlog(apps.ok ? t('appsListOk', { n: apps.apps.length, miragem: apps.miragem ? `id=${apps.miragem.id} v${apps.miragem.version}` : t('appsListNone') }) : t('appsListFail', { err: apps.error || apps.status }), apps.ok ? 'ok' : 'error');
    } catch (e) { mlog(t('appsListErr', { err: e.message || e }), 'error'); }
  };
  $('apps-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-launch]'); if (!b) return;
    const ip = $('ip-input').value.trim() || state.ip;
    const r = await ecpLaunch(transport, ip, b.dataset.launch, { port: 8060 });
    mlog(r.ok ? t('ecpLaunchOk', { id: b.dataset.launch }) : t('ecpLaunchFail', { id: b.dataset.launch, err: r.error || r.status }), r.ok ? 'ok' : 'error');
    if (r.ok) toast(t('appsListToastOk'), 'ok');
  });
  $('btn-clear-manager-log').onclick = () => clearSectionLog('manager-log');

  $('btn-u501-ping').onclick = u501Ping;
  $('btn-u501-collect').onclick = u501Collect;
  $('mtd-list').addEventListener('click', (e) => { const it = e.target.closest('.mtd-item'); if (!it) return; state.selectedMtd = Number(it.dataset.mtd); renderMtdList(); });
  $('btn-mtd-dump').onclick = runMtdDump;
  $('btn-mtd-cancel').onclick = () => { if (state.mtdController) state.mtdController.abort(); };
  $('mtd-result').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-mtd-act]'); if (!b || !state.mtdDump?.data) return;
    if (b.dataset.mtdAct === 'analyze') { const d = state.mtdDump; await runKernelAnalysis(d.data, `mtd_${d.part.dev}_${d.part.name}.bin`, { origin: 'mtd' }); }
    else if (b.dataset.mtdAct === 'save') {
      const d = state.mtdDump;
      try {
        const r = await transport.saveFile({ name: `mtd_${d.part.dev}_${d.part.name}.bin`, mime: 'application/octet-stream', base64: bytesToBase64(d.data) });
        if (!r.canceled) { klog(t('mtdSavedLog', { path: r.path || r.name || '', size: formatBytes(d.data.length) }), 'ok'); toast(t('mtdSavedToast'), 'ok'); }
      } catch (err) { klog(t('mtdSaveFail', { err: err.message || err }), 'error'); toast(t('mtdSaveFailToast'), 'err'); }
    }
  });
  $('btn-file-pick').onclick = pickKernelFile;
  $('btn-file-analyze').onclick = () => { if (state.localFile) runKernelAnalysis(state.localFile.bytes, state.localFile.name, { origin: 'file' }); };
  $('btn-file-pc').onclick = runPcTools;
  $('btn-file-save-kernel').onclick = saveExtractedKernel;
  $('btn-file-save-report').onclick = saveAnalysisJson;
  $('btn-draft-generate').onclick = () => generateDraft(false);
  $('btn-draft-copy').onclick = () => copyText(state.draftText, t('draftCopiedToast'));
  $('btn-draft-save').onclick = () => { if (state.draftText) saveTextFile('kernels.draft.json', state.draftText, 'application/json'); };
  $('btn-fallback-run').onclick = runFallbackKernel;
  $('btn-clear-kernel-log').onclick = () => { state.collectLogLines = []; clearSectionLog('kernel-log'); };

  $('btn-gh-build').onclick = () => buildReport(false);
  $('btn-gh-send').onclick = sendGithub;
  $('btn-gh-open-url').onclick = openPrefilledIssue;
  $('btn-gh-save-json').onclick = () => { if (state.bundle) saveTextFile(`miragem-port-${state.bundle.slug}.json`, bundleToJson({ draft: state.reportDraft, report: state.report, logLines: state.reportLogLines }), 'application/json'); };
  $('btn-gh-save-md').onclick = () => { if (state.report) saveTextFile(`miragem-port-${state.bundle.slug}.md`, state.report, 'text/markdown'); };
  $('btn-gh-save-draft').onclick = () => { if (state.reportDraft) saveTextFile('kernels.draft.json', JSON.stringify(state.reportDraft, null, 2) + '\n', 'application/json'); };
  $('btn-gh-copy-md').onclick = () => copyText(state.report || '', t('copiedOk'));
  $('btn-gh-load-token').onclick = () => tokenAction('load');
  $('btn-gh-save-token').onclick = () => tokenAction('save');
  $('btn-gh-del-token').onclick = () => tokenAction('del');
  $('btn-clear-gh-log').onclick = () => clearSectionLog('gh-log');
  $('gh-remember').addEventListener('change', () => { if (!$('gh-remember').checked) tokenAction('del'); });
  $('gh-repo').addEventListener('change', () => { state.report = null; $('gh-payload-tag').textContent = t('ghPayloadChanged'); });
  $('gh-mode').addEventListener('change', () => { state.report = null; $('gh-payload-tag').textContent = t('ghPayloadChanged'); });
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
async function init() {
  const storedLang = lsGet(STORAGE_KEY, '');
  const initialLocale = detectLocale({ stored: storedLang || null, fallback: 'pt-BR' });
  setLocale(initialLocale);
  applyStaticTranslations(document);
  $('ip-input').value = state.ip;
  $('digest-pass').value = state.digestPass;
  $('digest-user').value = state.digestUser;
  $('subnet-input').value = deriveSubnet(state.ip) || '';
  $('gh-repo').value = lsGet('miragem.ghRepo', DEFAULT_GITHUB_REPO);
  $('gh-repo').addEventListener('change', () => lsSet('miragem.ghRepo', $('gh-repo').value.trim()));
  selectOption('gh-mode', lsGet('miragem.ghMode', 'issue'));
  $('gh-mode').addEventListener('change', () => lsSet('miragem.ghMode', $('gh-mode').value));
  setChecked('gh-dry', lsGet('miragem.ghDry', '1') !== '0');
  $('gh-dry').addEventListener('change', () => lsSet('miragem.ghDry', $('gh-dry').checked ? '1' : '0'));
  renderLanguageSelect();
  renderStaticLists();
  $('tv-chip').textContent = t('tvChipPrefix', { ip: state.ip });
  bind();

  try { state.appInfo = await transport.appInfo(); } catch { state.appInfo = { platform: transport.platform }; }
  try { state.localInfo = await transport.localInfo(); } catch { state.localInfo = { addresses: [], tools: {}, repo: null }; }
  setPlatformAndLocal();
  if (!$('subnet-input').value) { const base = deriveSubnet(state.localInfo?.addresses?.[0]?.address || '192.168.1.1'); if (base) $('subnet-input').value = base; }
  log(t('appVer', { version: APP_VERSION, platform: transport.platform }) + ` · appInfo=${JSON.stringify(state.appInfo).slice(0, 160)}`, 'info');

  try {
    const kr = await transport.readResource('kernels.json');
    state.kernelsDoc = JSON.parse(utf8Decode(base64ToBytes(kr.base64)));
    log(`kernels.json: ${state.kernelsDoc.targets?.length || 0} target(s) · md5=${kr.md5 || '?'}`, 'dim');
  } catch (e) { log(`kernels.json: ${e.message || e}`, 'warn'); }
  try {
    const tr = await transport.readResource('brightscript_targets.json');
    state.targetsDoc = JSON.parse(utf8Decode(base64ToBytes(tr.base64)));
    log(`brightscript_targets.json: ${state.targetsDoc.targets?.length || 0} target(s)`, 'dim');
  } catch (e) { log(`brightscript_targets.json: ${e.message || e}`, 'warn'); }
  await loadEmbeddedZip();
  renderZipInfo();
  renderInstallStages();
  renderInstallStatusGrid();
  renderKeypadReady();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('log-drawer').classList.add('collapsed'); });
}
function renderKeypadReady() { /* keypad e renderizado em renderStaticLists() */ }
init().catch((e) => { try { log('init: ' + (e.message || e), 'error'); } catch { /* ignore */ } });
