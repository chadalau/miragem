// app.js - UI compartilhada do Miragem Studio (Electron PC + Android Capacitor + Web fallback), com i18n PT-BR/EN/ES.
import transport from './native.js';
import { t, tn, setLocale, getLocale, detectLocale, applyStaticTranslations, LOCALES, STORAGE_KEY } from './core/i18n.js';
import { base64ToBytes, bytesToBase64, utf8Encode, utf8Decode, md5, formatBytes } from './core/bytes.js';
import { getDeviceInfo, getApps, getActiveApp, ecpKeypress, ecpLaunch, maskSerial, isEcpForbidden } from './core/ecp.js';
import { probeDevice, rebuildChecks, scanSubnet, deriveSubnet, DEFAULT_PORTS, managerUrl, listApps } from './core/discovery.js';
import { installZipViaPortal } from './core/portal.js';
import { getManagerStatus, getSuperroot, getSysinfo, getDiag, pollManagerStatus, getPersistence } from './core/manager.js';
import { U501Client, collectViaU501, dumpMtdReadonly } from './core/u501.js';
import { parseKallsyms, evaluateCollection, buildKernelDraft, validateDraftAgainstKernels, summarizeCollection, SYMBOL_KEYS, OFFSET_KEYS } from './core/kernels.js';
import { analyzeKernelBytesAsync, analyzeSymbolsText, looksLikeSymbolsText, sanitizeBinaryAnalysis } from './core/binary.js';
import { initKernelEngine, analyzeBlobRecursive, inspectUpdateRoku, looksLikeTarBytes, scanMtdKernel, writePortOutputs } from './core/kernel_engine.js';
import { buildPortReport, buildGithubIssuePayload, buildPublishFiles, bundleToJson, sendToGithub, fetchFromTransport, sanitizeForPublish } from './core/github.js';
import { checkStudioUpdate, appUpdateState, evaluateSupport } from './core/updates.js';
import { isOnboardingDone, markOnboardingDone, resetOnboarding, initialScreen, wizardStepMeta, canConnectStep, canContinueAppStep } from './core/onboarding.js';
import { readPersistenceScript, getPersistenceStatus, runPersistenceAction, evaluatePersistenceCapability, extractRootPersistScriptFromZip, persistenceStateLabelKey, persistenceCapabilityLabelKey } from './core/persistence.js';
import { DEFAULT_STORE_URL, fetchStoreCatalog, getStoreManagerState, applyInstalledState, filterSafeSlots, installStoreApp, removeStoreApp, fetchStoreRepos, resolveAppPackageUrl } from './core/store.js';
import { planAutoport, canSafelyRetryRoot, buildPortReportJson } from './core/autoport.js';
import { normalizePrivacyStatus, privacyStatusKey, privacyCanAct, privacyIsOn, fetchPrivacyStatus, runPrivacyAction } from './core/privacy.js';
import { validateDerivedTarget, buildPatchedAppZip, testResultJson, buildTestResultIssueUrl, sanitizeTestResult } from './core/payload.js';
import { DEFAULT_GITHUB_REPO, getGingaSteps, getParsejsonSteps, getEcpKeys, getBinaryFormatHelp, MIRAGEM_ZIP_NAME, GITHUB_RELEASES_API, GITHUB_ZIP_CANDIDATES, APP_VERSION, MIRAGEM_APP_VERSION } from './core/guides.js';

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
function ecpErrText(r) {
  if (isEcpForbidden(r)) return t('ecp403Short');
  if (r && typeof r === 'object') return r.error || (r.status ? String(r.status) : '?');
  return String(r ?? '?');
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
  onboarding: {
    active: false, step: 1, busy: false, waitingU501: false, autoportRunning: false, autoportDone: false,
    autoInstallTried: false, autoportTried: false, support: null, appState: null, appBusy: false,
    connectMessage: '', connectKind: '', autoportPlan: null,
    persistChoice: lsGet('miragem.persistChoice', 'no') === 'yes', privacyChoice: lsGet('miragem.privacyChoice', 'no') === 'yes',
    step6Loaded: false, step6Busy: false,
  },
  persistence: { loaded: false, loading: false, busy: false, capability: null, raw: null, error: '', source: '', script: '' },
  privacy: { status: null, persistence: null, loaded: false, loading: false, busy: false, error: '', lastAction: '', pending: lsGet('miragem.privacyPending', 'no') === 'yes', pendingBusy: false },
  store: {
    url: lsGet('miragem.storeUrl', DEFAULT_STORE_URL), apps: [], meta: null, loading: false, online: false,
    errorKey: '', error: '', installed: {}, slots: [], selectedId: '', busy: false, busyMsg: '',
    managerOnline: false, helper: false, detailInstalled: false,
  },
  support: null,
  appUpdate: null,
  studioUpdate: null,
  studioUpdateDismissed: false,
  autoport: null,
  fullCandidate: null,
  fullReport: null,
  fullKernels: [],
  fullUpdate: null,
  pyGenerated: null,
  pyReport: null,
  patchedZip: null,
  applyRunning: false,
  applyLog: [],
  testResult: null,
  wizardPollTimer: null,
  wizardPollBusy: false,
  returnErrorKey: '',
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
function fillLangSelect(id) {
  const sel = $(id);
  if (!sel) return;
  const cur = getLocale();
  sel.innerHTML = LOCALES.map((l) => `<option value="${esc(l.id)}"${l.id === cur ? ' selected' : ''}>${esc(l.label)}</option>`).join('');
}
function renderLanguageSelect() {
  fillLangSelect('lang-select');
  fillLangSelect('wizard-lang-select');
  fillLangSelect('return-lang-select');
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
  if (typeof renderWizard === 'function') renderWizard();
  if (typeof renderReturnError === 'function') renderReturnError();
  if (typeof renderManagerHub === 'function') renderManagerHub();
  if (typeof renderPersistenceUi === 'function') renderPersistenceUi();
  if (typeof renderPrivacyUi === 'function') renderPrivacyUi();
  if (typeof renderStore === 'function') renderStore();
  if (typeof renderWizardStep6 === 'function') renderWizardStep6();
  if (typeof renderStudioUpdateBanner === 'function') renderStudioUpdateBanner();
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
  store: ['viewStoreTitle', 'viewStoreSub'],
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
  if (view === 'manager') { renderManager(); loadPersistenceForUi(false); loadStoreSummary(); }
  if (view === 'store') { renderStore(); if (!state.store.apps.length && !state.store.loading) loadStoreCatalog(false); loadStoreManagerState(false); }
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
    model: s?.model || [s?.modelNumber, s?.modelName].filter(Boolean).join(' / ') || s?.modelNumber || 'unknown',
    modelNumber: s?.modelNumber || '',
    modelName: s?.modelName || '',
    os: s?.osVersion || '',
    softwareBuild: s?.softwareBuild || '',
    buildNumber: s?.buildNumber || '',
    buildInfo: s?.buildInfo || '',
    arch: s?.arch || '',
  };
}
function draftOptsFromState() {
  const rep = reportedFromState();
  const os = [rep.os, rep.softwareBuild].filter(Boolean).join('.') || undefined;
  return {
    model: rep.model && rep.model !== 'unknown' ? rep.model : undefined,
    os_version: os,
    build: rep.buildNumber || rep.buildInfo || undefined,
    arch: rep.arch || undefined,
  };
}
let kernelEnginePromise = null;
async function ensureKernelEngine() {
  if (!kernelEnginePromise) {
    kernelEnginePromise = (async () => {
      try {
        const r = await transport.readResource('capstone.wasm');
        if (r && r.base64) return await initKernelEngine({ wasmBinary: base64ToBytes(r.base64) });
      } catch { /* tenta loader padrao (Node/browser) */ }
      return await initKernelEngine();
    })();
  }
  try { return await kernelEnginePromise; }
  catch (e) { kernelEnginePromise = null; throw e; }
}
function pickMainKernel(kernels) {
  if (!kernels || !kernels.length) return null;
  return kernels.find((k) => k.role === 'main') ||
    kernels.find((k) => k.analysis && k.analysis.offsets && typeof k.analysis.offsets.init_cred === 'number') ||
    kernels[0];
}
function fullAnalysisView({ name, bytes, report, info = null }) {
  const kernels = report?.kernels || info?.kernels || [];
  const main = pickMainKernel(kernels);
  const offs = main?.analysis?.offsets || {};
  const symbols = {};
  const symKeys = ['_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rb_erase', 'current_chrooted'];
  for (const k of symKeys) if (typeof offs[k] === 'number') symbols[k] = offs[k] >>> 0;
  const warnings = (report?.warnings || info?.warnings || []).slice(0, 30);
  const notes = [];
  if (info?.steps?.length) notes.push(...info.steps.slice(0, 12));
  notes.push(...warnings);
  if (main) notes.push(`full: kernel ${main.kernel_info?.version || '?'} base=${main.base || '?'} offsets=${Object.values(offs).filter((v) => v !== 'TODO').length}/${Object.keys(offs).length}`);
  else if (report?.uimage_scan) notes.push(`uImage scan: hits=${report.uimage_scan.magic_hits || 0} crc=${report.uimage_scan.crc_valid || 0} rejeitados=${(report.uimage_scan.rejected || []).length}`);
  const byteLen = bytes?.length || main?.raw_kernel_size || 0;
  const byteMd5 = bytes?.length ? md5(bytes) : (main?.raw_kernel_md5 || '');
  const res = {
    name, size: byteLen, md5: byteMd5, rootFormat: report?.format || info?.format || 'raw',
    kernelDetected: !!main, notes,
    stages: [{ label: 'full', format: report?.format || info?.format || 'raw', size: byteLen, md5: byteMd5, note: main ? `kernel ${main.kernel_info?.version || '?'} · ${Object.keys(offs).filter((k) => offs[k] !== 'TODO').length} offsets` : 'sem kernel/offsets' }],
    extracted: report ? { format: report.format || 'full', size: byteLen, md5: byteMd5 } : null,
    extractedBytes: bytes && main && (main.container === 'raw' || main.container === 'ELF') && main.raw_kernel_size === bytes.length ? bytes : null,
    extractedFormat: report?.format || '', banner: main?.kernel_info?.linux_version || main?.kernel_info?.build_line || '',
    symbols, full: main, fullReport: report || null, fullKernels: kernels, fullInfo: info || null,
  };
  return { res, main, kernels };
}
function makeQuickChecks(res) {
  const d = res.device?.ok ? res.device.data : null;
  const apps = res.apps || { ok: false, apps: [] };
  const miragem = res.miragemApp;
  const appsForbidden = isEcpForbidden(apps);
  const ecpForbidden = isEcpForbidden(res.device);
  return [
    { label: t('chkEcpLabel'), status: res.device?.ok ? 'ok' : (ecpForbidden ? 'warn' : 'off'), detail: res.device?.ok ? t('chkEcpOk', { model: d?.modelNumber || '', os: `${d?.softwareVersion}.${d?.softwareBuild}`, build: d?.buildNumber || '' }) : (ecpForbidden ? t('chkEcpForbidden', { port: 8060 }) : (res.device?.error || t('mgrStatusOfflineWord'))) },
    { label: t('chkDevmodeLabel'), status: d ? (d.developerEnabled ? 'ok' : 'warn') : 'off', detail: d ? (d.developerEnabled ? t('chkDevmodeOk') : t('chkDevmodeOff')) : t('chkDevmodeNa') },
    { label: t('chkAppsLabel'), status: apps.ok ? 'ok' : (appsForbidden ? 'warn' : (res.device?.ok ? 'warn' : 'off')), detail: apps.ok ? t('chkAppsOk', { n: apps.apps.length }) : (appsForbidden ? t('chkAppsForbidden') : t('chkAppsOff', { err: apps.error || apps.status || t('mgrStatusOfflineWord') })) },
    { label: t('chkMiragemLabel'), status: miragem ? 'ok' : (appsForbidden ? 'warn' : (apps.ok ? 'warn' : 'off')), detail: miragem ? t('chkMiragemOk', { id: miragem.id, name: miragem.name, version: miragem.version }) : (appsForbidden ? t('chkMiragemForbidden') : (apps.ok ? t('chkMiragemMissing') : t('chkMiragemOff'))) },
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
  badges.push(`<span class="pill ${s.miragemInstalled ? 'ok' : 'warn'}">${esc(t('badgeMiragem', { state: s.miragemInstalled ? t('bInstalled', { v: s.miragemApp?.version || '' }) : (s.ecpAppsForbidden ? t('bNotVerified403') : t('bNotDetected')) }))}</span>`);
  if (s.ecpAppsForbidden || s.ecpForbidden) badges.push(`<span class="pill warn">${esc(t('bAppsForbidden'))}</span>`);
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
        developerEnabled: d ? !!d.developerEnabled : null, ecpOk: dev.ok, ecpForbidden: isEcpForbidden(dev),
        ecpAppsOk: !!apps.ok, ecpAppsStatus: Number(apps.status) || 0, ecpAppsForbidden: isEcpForbidden(apps),
        portalReachable: false, portalAuthOk: false, digestRealm: '',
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
    let app = null;
    if (!apps.ok) {
      if (isEcpForbidden(apps)) {
        ilog(t('verifyAppsForbidden'), 'warn');
        toast(t('ecp403Short'), 'warn');
      } else {
        ilog(t('verifyAppLogFail', { err: ecpErrText(apps) }), 'error');
        toast(t('verifyAppToastFail'), 'err');
        return;
      }
    } else {
      app = apps.apps.find((a) => a.id === 'dev') || apps.miragem;
      if (app) ilog(t('verifyAppFound', { id: app.id, name: app.name, version: app.version }), 'ok');
      else ilog(t('verifyAppNotFound'), 'warn');
    }
    const lr = await ecpLaunch(transport, ip, app?.id || 'dev', { port: 8060 });
    ilog(lr.ok ? t('verifyAppLaunchOk', { id: app?.id || 'dev' }) : t('verifyAppLaunchFail', { err: ecpErrText(lr) }), lr.ok ? 'ok' : 'error');
    if (lr.ok) toast(t('verifyAppToastOk'), 'ok');
    else if (isEcpForbidden(lr)) toast(t('ecp403Short'), 'err');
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
  renderManagerHub();
}
function renderApps(apps) {
  const box = $('apps-list');
  if (!apps) return;
  if (!apps.ok) {
    const forbidden = isEcpForbidden(apps);
    box.innerHTML = `<div class="empty">${esc(forbidden ? t('appsForbidden403') : t('appsOffline', { err: apps.error || '' }))}</div>`;
    $('apps-tag').textContent = forbidden ? t('appsForbiddenTag') : t('mgrTagOffline');
    return;
  }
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
    tag.style.color = matched ? 'var(--ok)' : 'var(--gold)';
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
    tag.style.color = dv.ok ? 'var(--ok)' : 'var(--gold)';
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
  cards.push(`<div class="kv"><div class="k">${esc(t('anFormat'))}</div><div class="v">${esc(res.rootFormat || '?')} · <span style="color:${res.kernelDetected ? 'var(--ok)' : 'var(--gold)'}">${esc(res.kernelDetected ? t('anDetected') : t('anNotConfirmed'))}</span></div></div>`);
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
  if (res.full) {
    const fa = res.full.analysis || {};
    const offs = fa.offsets || {};
    const sr = fa.superroot || {};
    const fmtOffs = Object.entries(offs).map(([k, v]) => `${k}=${typeof v === 'number' ? '0x' + (v >>> 0).toString(16) : v}`).join(' · ');
    const flags = Object.entries(sr.flags || {}).map(([k, v]) => `${k}=${typeof v === 'number' ? '0x' + (v >>> 0).toString(16) : v}`).join(' · ');
    cards.push(`<div class="kv full"><div class="k">${esc(t('anFullTitle'))}</div><div class="v">${esc(t('anFullBase', { base: res.full.base || '?', container: res.full.container || '?', origin: res.full.origin || '?' }))}</div></div>`);
    cards.push(`<div class="kv full"><div class="k">${esc(t('anFullOffsets'))}</div><div class="v">${esc(fmtOffs)}</div></div>`);
    cards.push(`<div class="kv full"><div class="k">${esc(t('anFullSuperroot'))}</div><div class="v">grsec_block=${esc(typeof sr.grsec_block === 'number' ? '0x' + (sr.grsec_block >>> 0).toString(16) : String(sr.grsec_block ?? '—'))} · grsec_lock=${esc(typeof sr.grsec_lock === 'number' ? '0x' + (sr.grsec_lock >>> 0).toString(16) : String(sr.grsec_lock ?? '—'))}${flags ? ' · ' + esc(t('anFullFlags')) + ': ' + esc(flags) : ''}</div></div>`);
    if (sr.note) cards.push(`<div class="kv full"><div class="k">${esc(t('anFullEvidence'))}</div><div class="v">${esc(sr.note)}</div></div>`);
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
      state.fullCandidate = null; state.fullReport = null; state.fullKernels = []; state.fullUpdate = null; state.pyGenerated = null; state.pyReport = null;
      state.analysis = { name, size: bytes.length, md5: md5(bytes), rootFormat: 'System.map/kallsyms', kernelDetected: false, notes: [t('fileSystemMapNote', { count: sym.count, zero: sym.zeroCount })], stages: [], symbols: extra, extracted: null, extractedBytes: null, banner: '' };
      for (const [k, v] of Object.entries(sym.symbols || {})) klog(t('fileSymbolLog', { k, name: v.name, hex: v.hex }), 'dim');
      klog(t('fileSystemMapLog', { count: sym.count, list: Object.keys(sym.symbols || {}).join(', ') || t('anNone') }), 'ok');
      renderAnalysis(state.analysis);
      generateDraft(true);
      toast(t('fileSystemMapToast'), 'ok');
      return;
    }
    await ensureKernelEngine();
    const xzHook = transport.platform === 'electron' ? (b) => transport.xzDecompress(b) : null;
    const t0full = Date.now();
    let report = null, info = null;
    const lowerName = String(name || '').toLowerCase();
    if (lowerName.endsWith('.roku') || looksLikeTarBytes(bytes.subarray(0, Math.min(4096, bytes.length)))) {
      info = await inspectUpdateRoku(bytes, { sourceName: name, log: (m) => klog('  ' + m, 'dim'), decompressXz: xzHook });
      report = info.report;
      klog(`update: ${info.format || info.error || '?'}`, (info.kernels || []).length ? 'ok' : 'warn');
      for (const st of (info.steps || []).slice(0, 12)) klog('  ' + st, 'dim');
      for (const w of (info.warnings || []).slice(0, 12)) klog('  ' + w, 'warn');
    } else {
      report = await analyzeBlobRecursive(bytes, { origin: name, log: (m) => klog('  ' + m, 'dim'), decompressXz: xzHook });
      for (const w of (report.warnings || []).slice(0, 12)) klog('  ' + w, 'warn');
    }
    const view = fullAnalysisView({ name, bytes, report, info });
    let res = view.res;
    if (!view.main) {
      // fallback para formatos de UI legados (zImage/banner/ELF/raw) quando o porte nao confirmou kernel
      try {
        const old = await analyzeKernelBytesAsync(bytes, { name, decompressXz: xzHook, onLog: (m) => klog('  ' + m, 'dim') });
        if (old.kernelDetected || Object.keys(old.symbols || {}).length) {
          old.full = null; old.fullReport = report; old.fullInfo = info;
          res = old;
        }
      } catch { /* mantem view */ }
    }
    state.fullCandidate = view.main;
    state.fullReport = report;
    state.fullKernels = view.kernels;
    state.fullUpdate = info;
    state.fullInputs = info
      ? [{ kind: 'update_roku', path: name, size: info.original_outer?.size || bytes.length, sha256: info.original_outer?.sha256 || '', md5: info.original_outer?.md5 || '', format: info.format, steps: info.steps || [] }]
      : [{ kind: 'local_file', path: name, size: bytes.length, format: report?.format || res.rootFormat || '' }];
    res.elapsedMs = Date.now() - t0full;
    state.analysis = res;
    klog(t('fileResultLog', { fmt: res.rootFormat, detected: res.kernelDetected, extracted: res.extractedFormat || '—', ms: res.elapsedMs }), res.kernelDetected ? 'ok' : 'warn');
    if (view.main) {
      const offs = view.main.analysis?.offsets || {};
      const sr = view.main.analysis?.superroot || {};
      const derivedN = Object.values(offs).filter((v) => v !== 'TODO').length;
      klog(t('autoportDerivedSummary', { offsets: derivedN, total: OFFSET_KEYS.length, block: typeof sr.grsec_block === 'number' ? '0x' + (sr.grsec_block >>> 0).toString(16) : (sr.grsec_block || '—'), lock: typeof sr.grsec_lock === 'number' ? '0x' + (sr.grsec_lock >>> 0).toString(16) : (sr.grsec_lock || '—'), flags: Object.keys(sr.flags || {}).length }), sr.grsec_block !== 'TODO' ? 'ok' : 'warn');
      const tg = (view.main.analysis?.todos || []).length;
      klog(`todos=${tg} kernels=${view.kernels.length} role=${view.main.role || '—'} base=${view.main.base || '?'}`, tg ? 'warn' : 'ok');
    }
    if (res.banner) klog(t('fileBannerLog', { banner: res.banner }), 'info');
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
    const fullCand = state.fullCandidate || state.analysis?.full || null;
    const opts = draftOptsFromState();
    const res = buildKernelDraft({ collection: state.collection, reported: reportedFromState(), kernelsDoc: state.kernelsDoc, analysis: state.analysis, extraSymbols: state.extraSymbols, full: fullCand, opts });
    state.draftResult = res; state.draft = res.draft;
    state.draftValidation = validateDraftAgainstKernels(state.draft, state.kernelsDoc);
    let exported = res.draft;
    if (fullCand) {
      const py = writePortOutputs({
        candidates: state.fullKernels?.length ? state.fullKernels : [fullCand],
        inputsReport: state.fullInputs || [], summary: state.collection || null, opts, knownKernels: state.kernelsDoc,
      });
      state.pyGenerated = py.generated; state.pyReport = py.report;
      state.draftText = JSON.stringify(py.generated, null, 2) + '\n';
      exported = py.generated;
    } else {
      state.pyGenerated = null; state.pyReport = null;
      state.draftText = JSON.stringify(res.draft, null, 2) + '\n';
    }
    renderDraft();
    renderKernelValidation();
    const tg = exported.targets?.[0] || res.draft.targets[0];
    const val = state.draftValidation.ok ? t('draftValOk', { id: state.draftValidation.matchedId }) : t('draftValNot');
    const todoN = (tg._todo || res.draft.targets[0]._todo || []).length;
    klog(t('draftLog', { id: tg.id, kernel: tg.kernel, arch: tg.arch, found: Object.keys(res.symbols || {}).length, total: SYMBOL_KEYS.length, todos: todoN, val }), state.draftValidation.ok ? 'ok' : 'warn');
    if (fullCand) {
      const offs = tg.offsets || {};
      const sr = tg.superroot || {};
      const derivedN = Object.values(offs).filter((v) => v !== 'TODO').length;
      klog(t('autoportDerivedSummary', { offsets: derivedN, total: OFFSET_KEYS.length, block: sr.grsec_block || '—', lock: sr.grsec_lock || '—', flags: Object.keys(sr.flags || {}).length }), sr.grsec_block !== 'TODO' ? 'ok' : 'warn');
    }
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
  const fullReady = tg._offsetsDerived && tg._superrootDerived;
  const readyNote = fullReady && state.draft._offsetsDerived ? `<div class="todo-item ok">${esc(t('draftReadyStatic'))}</div>` : '';
  $('draft-todos').innerHTML = readyNote + todos.map((x) => `<div class="todo-item">${esc(x)}</div>`).join('');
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
// Payload GhostLock para kernel novo derivado (runtime target.env) + aplicar root
// ---------------------------------------------------------------------------
function alog(msg, level = 'info') {
  const safe = redactForLog(msg);
  state.applyLog.push(safe);
  if (state.applyLog.length > 400) state.applyLog.shift();
  log(safe, level);
  if (state.onboarding.active) wlog(safe, level);
}
function currentDerivedTarget() {
  return state.pyGenerated?.targets?.[0] || state.draft?.targets?.[0] || null;
}
function renderAutoportApplyUi() {
  const info = $('autoport-apply-info');
  const btn = $('btn-autoport-apply');
  const saveBtn = $('btn-autoport-save-result');
  const sendBtn = $('btn-autoport-send-result');
  const tile = $('autoport-apply-tile');
  const target = currentDerivedTarget();
  const val = target ? validateDerivedTarget(target) : { ok: false, reason: '' };
  if (info) {
    let msg = t('autoportApplyNoTarget');
    if (state.applyRunning) msg = t('autoportApplyRunning');
    else if (target && val.ok) msg = t('autoportApplyReady', { model: target.model || target.id, kernel: target.kernel || '?', id: target.id || '?' });
    else if (target) msg = t('autoportApplyBlocked', { reason: val.reason || '?' });
    info.textContent = msg;
  }
  if (tile) tile.className = 'hub-tile ' + (state.testResult ? (state.testResult.result === 'success' ? 'good' : 'alert') : (target && val.ok ? 'alert' : ''));
  if (btn) {
    btn.classList.toggle('hidden', !(target && val.ok));
    btn.disabled = !!state.applyRunning;
  }
  if (saveBtn) { saveBtn.classList.toggle('hidden', !state.testResult); saveBtn.disabled = !!state.applyRunning; }
  if (sendBtn) { sendBtn.classList.toggle('hidden', !state.testResult); sendBtn.disabled = !!state.applyRunning; }
}
async function probePortStatus(port, timeoutMs = 700) {
  try {
    if (!transport.probePort) return false;
    const r = await transport.probePort({ host: state.ip, port, timeoutMs });
    return !!(r && (typeof r === 'object' ? (r.open ?? r.ok ?? true) : r));
  } catch { return false; }
}
async function pollRootAfterApply(timeoutMs = 90000) {
  const checks = { root: false, manager: false, superroot: false, ssh: false };
  const t0 = Date.now();
  let attempt = 0;
  let lastLog = 0;
  while (Date.now() - t0 < timeoutMs) {
    attempt++;
    try {
      const st = await getManagerStatus(transport, state.ip, { port: 8090, timeoutMs: 2500 });
      checks.manager = !!st.ok;
      checks.root = !!(st.ok && st.data && st.data.root);
      if (st.ok && st.data) {
        if (state.device?.summary) Object.assign(state.device.summary, { managerOnline: true, root: !!st.data.root, tvsh: !!st.data.tvsh, devmode: !!st.data.devmode });
      }
      const sr = await getSuperroot(transport, state.ip, { port: 8090, timeoutMs: 2500 });
      checks.superroot = !!(sr.ok && sr.data && sr.data.active);
      if (sr.ok && state.device?.summary) Object.assign(state.device.summary, { superrootActive: !!sr.data.active });
      if (checks.root || checks.manager || attempt % 3 === 0) checks.ssh = await probePortStatus(22, 700);
      if (state.testResult) state.testResult.checks = { ...checks };
      const now = Date.now();
      if (now - lastLog >= 6000) {
        lastLog = now;
        alog(t('autoportApplyPoll', { n: attempt, root: String(checks.root), manager: String(checks.manager), superroot: String(checks.superroot), ssh: String(checks.ssh) }), checks.root ? 'ok' : 'dim');
      }
      if (checks.root && checks.manager && checks.superroot) {
        // SSH pode levar ~1-2s extra para abrir; espera curta sem bloquear sucesso
        if (!checks.ssh) {
          for (let i = 0; i < 3 && !checks.ssh; i++) { await new Promise((r) => setTimeout(r, 700)); checks.ssh = await probePortStatus(22, 700); }
          if (state.testResult) state.testResult.checks = { ...checks };
        }
        return checks;
      }
    } catch { /* continua poll */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return checks;
}
async function finalizeApplyResult({ result, failure = '', from = 'manager' } = {}) {
  if (state.testResult) {
    state.testResult.result = result;
    state.testResult.failure = failure || '';
    state.testResult.finishedAt = new Date().toISOString();
    state.testResult.log = state.applyLog.slice(-240);
    state.testResult = sanitizeTestResult(state.testResult);
    try { lsSet('miragem.lastTestResult', JSON.stringify(state.testResult)); } catch { /* ignore */ }
  }
  state.applyRunning = false;
  renderManagerHub();
  renderWizard();
  renderAutoportApplyUi();
  if (result === 'success') {
    toast(t('autoportApplySuccessToast'), 'ok');
    alog(t('autoportApplySuccessLog'), 'ok');
    if (from === 'wizard') {
      markOnboardingDone(localStorage);
      stopWizardTimers();
      hideOnboardingUi();
      enterManagerScreen();
    } else {
      refreshManager();
      detectManagerApp({ manual: false });
    }
  } else {
    const msg = `${t('autoportApplyFailToast')}${failure ? ' · ' + failure : ''}`;
    toast(t('autoportApplyFailToast'), 'err');
    alog(msg, 'error');
  }
}
async function applyDerivedTargetRoot({ from = 'manager' } = {}) {
  if (state.applyRunning) return;
  const target = currentDerivedTarget();
  const v = validateDerivedTarget(target);
  if (!v.ok) {
    const msg = `${t('autoportPayloadBlocked')} · ${v.reason || '?'}`;
    log(msg, 'error'); if (from === 'wizard') wlog(msg, 'error'); toast(t('autoportPayloadBlocked'), 'err');
    return;
  }
  if (!state.ip) { toast(t('detectInvalidIp'), 'err'); log(t('detectInvalidIp'), 'error'); return; }
  if (!state.digestPass) { const msg = t('digestPassRequired'); log(msg, 'error'); if (from === 'wizard') wlog(msg, 'error'); toast(msg, 'err'); return; }
  if (!confirm(t('autoportApplyConfirm', { model: target.model || target.id, kernel: target.kernel || '?' }))) return;
  state.applyRunning = true;
  state.applyLog = [];
  state.patchedZip = null;
  const devSum = state.device?.summary || {};
  const devData = state.device?.device?.data || {};
  state.testResult = {
    schema: 1, kind: 'miragem-studio-test-result', startedAt: new Date().toISOString(), result: 'pending',
    studioVersion: APP_VERSION, appVersion: MIRAGEM_APP_VERSION,
    target: {
      id: target.id || '', model: target.model || '', os: target.os || '', build: target.build || '', build_suffix: target.build_suffix || '',
      kernel: target.kernel || '', arch: target.arch || '', offsets: { ...(target.offsets || {}) },
      superroot: JSON.parse(JSON.stringify(target.superroot || {})),
    },
    device: {
      model: devSum.model || target.model || '',
      modelNumber: devSum.modelNumber || devData.modelNumber || '',
      os: devSum.osFull || [devSum.osVersion, devSum.softwareBuild].filter(Boolean).join('.') || target.os || '',
      build: devSum.buildNumber || devData.buildNumber || target.build || '',
    },
    payload: null, phases: [], checks: { root: false, manager: false, superroot: false, ssh: false }, log: [], failure: '',
  };
  const phase = (name, ok, note = '') => {
    const rec = { name, ok: !!ok, note: String(note || ''), at: new Date().toISOString() };
    state.testResult.phases.push(rec);
    return rec;
  };
  renderManagerHub(); renderWizard(); renderAutoportApplyUi();
  try {
    alog(t('autoportApplyPhaseBuild', { id: target.id }), 'info');
    let baseBytes = null;
    try {
      const z = await transport.readResource(MIRAGEM_ZIP_NAME);
      if (z && z.base64) baseBytes = base64ToBytes(z.base64);
    } catch { /* fallback state.zip */ }
    if (!baseBytes) {
      if (!state.zip) await loadEmbeddedZip();
      if (state.zip?.bytes?.length) baseBytes = state.zip.bytes;
    }
    if (!baseBytes?.length) throw new Error(t('autoportApplyNoBaseZip'));
    let kernelsDoc = state.kernelsDoc;
    if (!kernelsDoc || !Array.isArray(kernelsDoc.targets)) {
      try { const kr = await transport.readResource('kernels.json'); kernelsDoc = JSON.parse(utf8Decode(base64ToBytes(kr.base64))); state.kernelsDoc = kernelsDoc; } catch { kernelsDoc = { schema: 1, targets: [] }; }
    }
    const built = buildPatchedAppZip({ baseZipBytes: baseBytes, target, kernelsDoc, autoApplyRoot: true });
    state.patchedZip = { ...built, name: `miragem-roku-payload-${target.id}.zip` };
    state.testResult.payload = { name: state.patchedZip.name, size: built.size, md5: built.md5, changed: built.changed, appVersion: MIRAGEM_APP_VERSION };
    phase('build_payload', true, `${built.size} B md5=${built.md5} files=${built.changed.join(',')}`);
    alog(t('autoportApplyPayloadBuilt', { size: formatBytes(built.size), md5: built.md5, files: built.changed.join(', ') }), 'ok');

    alog(t('autoportApplyPhaseInstall'), 'info');
    const installRes = await installZipViaPortal(transport, {
      host: state.ip, zipBytes: built.zipBytes, filename: 'miragem-roku.zip', username: state.digestUser || 'rokudev', password: state.digestPass,
      verify: true, verifyTimeoutMs: 12000, launch: false,
      onLog: (m, lv) => { alog(m, lv || 'info'); },
    });
    state.testResult.install = { ok: !!installRes.ok, status: installRes.status || 0, parsed: installRes.parsed?.kind || '', error: installRes.error || '' };
    phase('install_app', installRes.ok, installRes.error || `status=${installRes.status || '?'}`);
    if (!installRes.ok) {
      await finalizeApplyResult({ result: 'failed', failure: `${t('autoportApplyInstallFail')}: ${installRes.error || '?'}`, from });
      return;
    }
    alog(t('autoportApplyInstalled'), 'ok');

    alog(t('autoportApplyPhaseLaunch'), 'info');
    const launch = await ecpLaunch(transport, state.ip, 'dev', { port: 8060 });
    state.testResult.launch = { ok: !!launch.ok, status: launch.status || 0, error: launch.error || '' };
    phase('launch_app', launch.ok, launch.error || `status=${launch.status || '?'}`);
    if (!launch.ok) {
      await finalizeApplyResult({ result: 'failed', failure: `${t('autoportApplyLaunchFail')}: ${launch.error || '?'}`, from });
      return;
    }
    alog(t('autoportApplyTvInstruction'), 'warn');

    alog(t('autoportApplyWait'), 'info');
    phase('wait_root', true, 'waiting manager/root/superroot/ssh');
    const checks = await pollRootAfterApply(85000);
    state.testResult.checks = { ...checks };
    if (checks.root && checks.manager && checks.superroot) {
      phase('verify_root_superroot', true, `root=${checks.root} manager=${checks.manager} superroot=${checks.superroot} ssh=${checks.ssh}`);
      state.onboarding.autoportApplied = true;
      await finalizeApplyResult({ result: 'success', from });
    } else {
      const why = t('autoportApplyTimeout', { root: String(checks.root), manager: String(checks.manager), superroot: String(checks.superroot), ssh: String(checks.ssh) });
      phase('verify_root_superroot', false, why);
      await finalizeApplyResult({ result: 'timeout', failure: why, from });
    }
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    state.testResult.phases.push({ name: 'error', ok: false, note: msg, at: new Date().toISOString() });
    await finalizeApplyResult({ result: 'failed', failure: msg, from });
  }
}
async function saveTestResultJson() {
  if (!state.testResult) { toast(t('autoportApplyNoResult'), 'warn'); return; }
  try {
    const text = testResultJson(state.testResult);
    const r = await transport.saveFile({ name: 'test-result.json', mime: 'application/json', base64: bytesToBase64(utf8Encode(text)) });
    if (r.canceled) return;
    log(t('autoportApplyResultSaved', { path: r.path || r.name || 'test-result.json' }), 'ok');
    toast(t('autoportApplyResultSaved', { path: r.path || r.name || 'test-result.json' }), 'ok');
  } catch (e) { log(t('fileSaveFail', { err: e.message || e }), 'error'); toast(t('fileSaveFail', { err: e.message || e }), 'err'); }
}
async function sendTestResultGithub() {
  if (!state.testResult) { toast(t('autoportApplyNoResult'), 'warn'); return; }
  try {
    const repoTxt = ($('gh-repo')?.value || DEFAULT_GITHUB_REPO).trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
    const repo = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoTxt) ? repoTxt : DEFAULT_GITHUB_REPO;
    const p = buildTestResultIssueUrl(state.testResult, { repo });
    const r = await transport.openExternal(p.prefilledUrl);
    if (r && r.ok === false) throw new Error(r.error || 'open failed');
    log(t('autoportApplyResultIssueOpened', { repo }), 'ok');
    toast(t('autoportApplyResultIssueOpened', { repo }), 'ok');
  } catch (e) { log(t('ghOpenFailLog', { err: e.message || e }), 'error'); toast(t('ghOpenFailToast', { err: e.message || e }), 'err'); }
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
  for (const sid of ['lang-select', 'wizard-lang-select', 'return-lang-select']) {
    const selEl = $(sid);
    if (selEl) selEl.addEventListener('change', (e) => { applyLocale(e.target.value, { persist: true }); toast(t('languageLabel') + ': ' + e.target.value, 'ok'); });
  }
  $('wizard-actions').addEventListener('click', (e) => { const b = e.target.closest('[data-wact]'); if (b && !b.disabled) wizardAction(b.dataset.wact); });
  $('btn-wiz-scan').onclick = wizardScan;
  $('wiz-scan-results').addEventListener('click', (e) => { const it = e.target.closest('.scan-item'); if (!it) return; $('wiz-ip').value = it.dataset.host; const sub = deriveSubnet(it.dataset.host); if (sub) $('wiz-subnet').value = sub; });
  $('btn-ret-connect').onclick = returnConnect;
  $('btn-ret-redo').onclick = () => { openWizard({ reset: true }); };
  $('btn-redo-wizard').onclick = () => { if (confirm(t('mgrHubRedoConfirm'))) openWizard({ reset: true }); };
  $('btn-app-update').onclick = () => updateMiragemApp({ from: 'manager' });
  $('btn-app-launch2').onclick = () => launchMiragemApp('manager');
  $('btn-app-check').onclick = () => detectManagerApp({ manual: true });
  $('btn-autoport-apply').onclick = () => applyDerivedTargetRoot({ from: 'manager' });
  $('btn-autoport-save-result').onclick = saveTestResultJson;
  $('btn-autoport-send-result').onclick = sendTestResultGithub;
  $('btn-studio-check').onclick = () => runStudioUpdateCheck({ silent: false });
  $('btn-studio-download').onclick = downloadStudioUpdate;
  $('btn-studio-update-download').onclick = downloadStudioUpdate;
  $('btn-studio-update-dismiss').onclick = () => { state.studioUpdateDismissed = true; renderStudioUpdateBanner(); };
  if ($('btn-persist-refresh')) $('btn-persist-refresh').onclick = () => loadPersistenceForUi(true);
  if ($('btn-persist-enable')) $('btn-persist-enable').onclick = () => runPersistenceActionUi('enable');
  if ($('btn-persist-disable')) $('btn-persist-disable').onclick = () => runPersistenceActionUi('disable');
  if ($('btn-privacy-refresh')) $('btn-privacy-refresh').onclick = async () => { log(t('privacyLogRefreshing'), 'info'); await loadPrivacyState(true); };
  if ($('btn-privacy-enable')) $('btn-privacy-enable').onclick = () => runPrivacyActionUi('enable');
  if ($('btn-privacy-disable')) $('btn-privacy-disable').onclick = () => runPrivacyActionUi('disable');
  if ($('btn-store-open')) $('btn-store-open').onclick = () => showView('store');
  if ($('btn-store-refresh')) $('btn-store-refresh').onclick = async () => { await loadStoreCatalog(true); await loadStoreManagerState(true); };
  if ($('btn-store-manager')) $('btn-store-manager').onclick = () => loadStoreManagerState(true);
  if ($('store-list')) $('store-list').addEventListener('click', (e) => { const it = e.target.closest('[data-store-app]'); if (!it) return; state.store.selectedId = it.dataset.storeApp; renderStore(); });
  if ($('btn-store-install')) $('btn-store-install').onclick = storeInstallSelected;
  if ($('btn-store-remove')) $('btn-store-remove').onclick = storeRemoveSelected;
  if ($('btn-store-launch')) $('btn-store-launch').onclick = storeLaunchSelected;
  if ($('btn-clear-store-log')) $('btn-clear-store-log').onclick = () => clearSectionLog('store-log');
  if ($('store-url')) $('store-url').addEventListener('change', () => { state.store.url = $('store-url').value.trim() || DEFAULT_STORE_URL; lsSet('miragem.storeUrl', state.store.url); });
  if ($('wiz-persist-check')) $('wiz-persist-check').addEventListener('change', (e) => { state.onboarding.persistChoice = !!e.target.checked; lsSet('miragem.persistChoice', e.target.checked ? 'yes' : 'no'); renderWizardStep6(); });
  if ($('wiz-privacy-check')) $('wiz-privacy-check').addEventListener('change', (e) => { state.onboarding.privacyChoice = !!e.target.checked; lsSet('miragem.privacyChoice', e.target.checked ? 'yes' : 'no'); renderWizardStep6(); });
  if ($('btn-wiz-persist-refresh')) $('btn-wiz-persist-refresh').onclick = () => loadWizardStep6Data(true);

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
    mlog(r.ok ? t('ecpKeyOk', { key: b.dataset.key }) : t('ecpKeyFail', { key: b.dataset.key, err: ecpErrText(r) }), r.ok ? 'ok' : 'error');
    if (!r.ok) toast(isEcpForbidden(r) ? t('ecp403Short') : t('ecpKeyToastFail', { key: b.dataset.key }), 'err');
  });
  $('btn-launch').onclick = async () => {
    const id = $('launch-id').value.trim(); const ip = $('ip-input').value.trim() || state.ip;
    if (!id) { toast(t('launchEmptyToast'), 'err'); return; }
    const r = await ecpLaunch(transport, ip, id, { port: 8060 });
    mlog(r.ok ? t('ecpLaunchOk', { id }) : t('ecpLaunchFail', { id, err: ecpErrText(r) }), r.ok ? 'ok' : 'error');
    toast(r.ok ? t('ecpLaunchToastOk', { id }) : (isEcpForbidden(r) ? t('ecp403Short') : t('ecpLaunchToastFail')), r.ok ? 'ok' : 'err');
  };
  $('btn-active-app').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    const r = await getActiveApp(transport, ip, { port: 8060 });
    if (r.ok) { mlog(t('ecpActiveOk', { json: JSON.stringify(r.data) }), 'ok'); toast(t('ecpActiveToastOk', { name: r.data.name || r.data.id || '?' }), 'ok'); }
    else { mlog(t('ecpActiveFail', { err: ecpErrText(r) }), 'error'); toast(isEcpForbidden(r) ? t('ecp403Short') : t('ecpActiveToastFail'), 'err'); }
  };
  $('btn-list-apps').onclick = async () => {
    const ip = $('ip-input').value.trim() || state.ip;
    mlog(t('appsListStart', { ip }), 'dim');
    try {
      const apps = await listApps(transport, ip, { port: 8060 });
      if (!state.device) state.device = { host: ip, summary: {}, shells: {} };
      state.device.apps = apps;
      renderApps(apps);
      if (!apps.ok && isEcpForbidden(apps)) {
        mlog(t('appsListForbidden'), 'warn');
        toast(t('ecp403Short'), 'warn');
      } else {
        mlog(apps.ok ? t('appsListOk', { n: apps.apps.length, miragem: apps.miragem ? `id=${apps.miragem.id} v${apps.miragem.version}` : t('appsListNone') }) : t('appsListFail', { err: ecpErrText(apps) }), apps.ok ? 'ok' : 'error');
      }
    } catch (e) { mlog(t('appsListErr', { err: e.message || e }), 'error'); }
  };
  $('apps-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-launch]'); if (!b) return;
    const ip = $('ip-input').value.trim() || state.ip;
    const r = await ecpLaunch(transport, ip, b.dataset.launch, { port: 8060 });
    mlog(r.ok ? t('ecpLaunchOk', { id: b.dataset.launch }) : t('ecpLaunchFail', { id: b.dataset.launch, err: ecpErrText(r) }), r.ok ? 'ok' : 'error');
    if (r.ok) toast(t('appsListToastOk'), 'ok');
    else if (isEcpForbidden(r)) toast(t('ecp403Short'), 'err');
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
// Assistente (primeira vez), retorno, atualizações e autoport
// ---------------------------------------------------------------------------
function wlog(m, lv = 'info') { sectionLog('wizard-log', m, lv); }
function stopWizardTimers() {
  if (state.wizardPollTimer) { clearInterval(state.wizardPollTimer); state.wizardPollTimer = null; }
}
function currentReleasePlatform() {
  if (transport.platform === 'android') return 'android';
  const os = String(state.appInfo?.os || '').toLowerCase();
  if (os.includes('win')) return 'win';
  if (os.includes('darwin') || os.includes('mac')) return 'mac';
  if (os.includes('linux')) return 'linux';
  return transport.platform === 'electron' ? 'win' : 'web';
}
function saveConnection(ip, user, pass) {
  state.ip = ip; state.digestUser = user || 'rokudev'; state.digestPass = pass;
  lsSet('miragem.ip', state.ip); lsSet('miragem.digestUser', state.digestUser); lsSet('miragem.digestPass', state.digestPass);
  if ($('ip-input')) $('ip-input').value = state.ip;
  if ($('digest-user')) $('digest-user').value = state.digestUser;
  if ($('digest-pass')) $('digest-pass').value = '';
}
function showReturnErrorKey(key) { state.returnErrorKey = key || ''; renderReturnError(); }
function renderReturnError() {
  const el = $('return-error'); if (!el) return;
  if (state.returnErrorKey) { el.textContent = t(state.returnErrorKey); el.classList.remove('hidden'); }
  else { el.textContent = ''; el.classList.add('hidden'); }
}
function hideOnboardingUi() {
  stopWizardTimers();
  state.onboarding.active = false;
  if ($('onboarding-overlay')) $('onboarding-overlay').classList.add('hidden');
  if ($('return-gate')) $('return-gate').classList.add('hidden');
}
function showReturnGate() {
  stopWizardTimers();
  state.onboarding.active = false;
  if ($('onboarding-overlay')) $('onboarding-overlay').classList.add('hidden');
  if ($('return-gate')) $('return-gate').classList.remove('hidden');
  if ($('ret-ip')) $('ret-ip').value = state.ip || '';
  if ($('ret-pass')) $('ret-pass').value = '';
  showReturnErrorKey('');
}
function openWizard({ reset = false } = {}) {
  stopWizardTimers();
  if (reset) resetOnboarding(localStorage);
  closeWizardClient();
  state.onboarding = {
    active: true, step: 1, busy: false, waitingU501: false, autoportRunning: false, autoportDone: false,
    autoInstallTried: false, autoportTried: false, support: null, appState: null, appBusy: false,
    connectMessageKey: '', connectKind: '', autoportPlan: null,
    persistChoice: lsGet('miragem.persistChoice', 'no') === 'yes',
    privacyChoice: lsGet('miragem.privacyChoice', 'no') === 'yes',
    step6Loaded: false, step6Busy: false, rootReached: false,
  };
  state.support = null; state.autoport = null; state.wizardPollBusy = false;
  clearSectionLog('wizard-log');
  wlog(t('wizardLogStart', { version: APP_VERSION }), 'info');
  if (reset) wlog(t('wizardLogRedo'), 'info');
  if ($('return-gate')) $('return-gate').classList.add('hidden');
  if ($('onboarding-overlay')) $('onboarding-overlay').classList.remove('hidden');
  if ($('wiz-ip')) $('wiz-ip').value = state.ip || '';
  if ($('wiz-pass')) $('wiz-pass').value = '';
  if ($('wiz-subnet')) $('wiz-subnet').value = deriveSubnet(state.ip) || deriveSubnet(state.localInfo?.addresses?.[0]?.address || '') || '';
  if ($('wiz-scan-results')) $('wiz-scan-results').innerHTML = '';
  renderWizard();
}
function closeWizardClient() {
  if (state.u501Client) { try { state.u501Client.close(); } catch { /* ignore */ } }
}
function renderWizardSequence() {
  const el = $('wiz-dev-sequence'); if (!el) return;
  const seq = [t('ecpHome'), t('ecpHome'), t('ecpHome'), t('ecpUp'), t('ecpUp'), t('ecpRight'), t('ecpLeft'), t('ecpRight'), t('ecpLeft'), t('ecpRight')];
  el.innerHTML = seq.map((k) => `<kbd>${esc(k)}</kbd>`).join('');
}
function renderWizardAppStatus() {
  const box = $('wiz-app-status'); if (!box) return;
  const au = state.onboarding.appState;
  if (!au) { box.innerHTML = `<div>${esc(t('wizardAppChecking'))}</div>`; return; }
  let msg = t('wizardAppChecking');
  const forbidden = au.state === 'forbidden' || au.forbidden === true;
  if (au.state === 'current') msg = t('wizardAppStatusCurrent', { version: au.installedVersion });
  else if (au.state === 'missing') msg = t('wizardAppStatusMissing', { embedded: au.embeddedVersion });
  else if (au.state === 'outdated') msg = t('wizardAppStatusOutdated', { installed: au.installedVersion, embedded: au.embeddedVersion });
  else if (au.state === 'mismatch') msg = t('wizardAppStatusMismatch', { installed: au.installedVersion, embedded: au.embeddedVersion });
  else if (forbidden) msg = t(au.portalOk ? 'wizardAppStatusPortalOkForbidden' : 'wizardAppStatusForbidden');
  else if (au.state === 'error') msg = t('appsListFail', { err: au.error || '?' });
  box.innerHTML = `<h3>${esc(t('mgrHubAppTitle'))}</h3><p>${esc(msg)}</p>` +
    (forbidden ? `<div class="wizard-callout">${esc(t('wizardAppsForbiddenHint'))}</div>` : '') +
    (au.needsUpdate ? `<div class="hint">${esc(t('wizardInstallDesc'))}</div>` : '') +
    (state.onboarding.appBusy ? `<div class="hint">${esc(t('wizardAppUpdating'))}</div>` : '');
}
function renderWizardSupport() {
  const box = $('wiz-support'); if (!box) return;
  if (!state.onboarding.support) { box.innerHTML = `<div class="wizard-callout">${esc(t('wizardSupportEvaluating'))}</div>`; return; }
  const sup = state.onboarding.support;
  const parts = [];
  parts.push(`<div class="wizard-status-card"><h3>${esc(t(sup.titleKey))}</h3><p>${esc(t(sup.messageKey))}</p><div class="wizard-callout ${sup.supported ? 'ok' : ''}">${esc(t(sup.instructionKey))}</div>`);
  if (sup.targetIds?.length) parts.push(`<div class="hint">${esc(t('wizardSupportTargets', { ids: sup.targetIds.join(', ') }))}</div>`);
  if (sup.supported) {
    parts.push(`<div class="wizard-callout ok">${esc(t('supportSupportedInstruction'))}</div>`);
  } else {
    parts.push(`<div class="hint">${esc(sup.uafTargetId ? t('wizardSupportUafKnown', { id: sup.uafTargetId }) : t('wizardSupportUafUnknown'))}</div>`);
    const plan = state.onboarding.autoportPlan;
    if (state.onboarding.autoportRunning) parts.push(`<div class="wizard-callout">${esc(t('wizardLogAutoportStart'))}</div>`);
    else if (plan) {
      parts.push(`<div class="wizard-callout ${plan.canRetryRoot ? 'ok' : (plan.derivedAll ? 'ok' : 'err')}">${esc(t(plan.messageKey))}</div>`);
      if (plan.derivedOffsets || plan.derivedAll) parts.push(`<div class="hint">${esc(t('autoportDerivedCounts', { offsets: plan.derivedOffsets, total: plan.totalOffsets, superroot: plan.derivedAll ? t('autoportYes') : t('autoportNo') }))}</div>`);
      if (plan.derivedAll && plan.staticReady) parts.push(`<div class="wizard-callout">${esc(t('autoportStaticReady'))}</div>`);
      if (plan.derivedAll) parts.push(`<div class="wizard-callout err">${esc(t('autoportRiskWarning'))}</div>`);
      if (plan.derivedAll && validateDerivedTarget(currentDerivedTarget()).ok) parts.push(`<div class="hint">${esc(t('autoportTestersHint'))}</div>`);
      if (plan.missing?.length) parts.push(`<div class="hint">${esc(t('autoportMissingTitle'))}</div><ul>${plan.missing.slice(0, 14).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
      parts.push(`<div class="hint">${esc(t(plan.safetyNoteKey))}</div>`);
    } else if (state.onboarding.waitingU501 || state.onboarding.autoportTried) {
      parts.push(`<div class="wizard-callout">${esc(t('autoportNeedsU501'))}</div>`);
    } else {
      parts.push(`<div class="hint">${esc(t('supportPortInstruction'))}</div>`);
    }
  }
  parts.push('</div>');
  box.innerHTML = parts.join('');
  if (state.onboarding.support?.supported) {
    // mantém o texto de instrução visível e re-renderiza quando o idioma muda
    const seq = $('wiz-summary');
    if (seq) seq.innerHTML = `<h3>${esc(t('supportSupportedTitle'))}</h3><p>${esc(t('supportSupportedInstruction'))}</p>`;
  }
}
function wizardActionsHtml() {
  const ob = state.onboarding;
  const busy = ob.busy || ob.appBusy || ob.autoportRunning || state.applyRunning;
  const group = [];
  group.push(`<button class="btn ghost sm" data-wact="back" ${ob.step <= 1 || busy ? 'disabled' : ''}>${esc(t('wizardBackBtn'))}</button>`);
  const right = [];
  if (ob.step === 1) right.push(`<button class="btn primary" data-wact="next">${esc(t('wizardNextBtn'))}</button>`);
  else if (ob.step === 2) right.push(`<button class="btn primary" data-wact="next">${esc(t('wizardDevActivatedBtn'))}</button>`);
  else if (ob.step === 3) right.push(`<button class="btn primary" data-wact="connect" ${busy ? 'disabled' : ''}>${esc(ob.busy ? t('wizardConnectChecking') : t('wizardConnectBtn'))}</button>`);
  else if (ob.step === 4) {
    const au = ob.appState;
    const forbidden = au && (au.state === 'forbidden' || au.forbidden === true);
    const label = forbidden ? t('wizardAppInstallBtn') : (au?.needsUpdate ? (au.state === 'missing' ? t('wizardAppInstallBtn') : t('wizardAppUpdateBtn')) : t('mgrHubAppReinstallBtn'));
    right.push(`<button class="btn ghost sm" data-wact="app-recheck" ${busy ? 'disabled' : ''}>${esc(t('wizardAppRecheckBtn'))}</button>`);
    right.push(`<button class="btn ghost sm" data-wact="app-launch" ${busy ? 'disabled' : ''}>${esc(t('wizardAppLaunchBtn'))}</button>`);
    right.push(`<button class="btn primary sm" data-wact="app-update" ${busy ? 'disabled' : ''}>${esc(label)}</button>`);
    const ready = canContinueAppStep(au);
    right.push(`<button class="btn primary" data-wact="next" ${(!ready || busy) ? 'disabled' : ''}>${esc(t('wizardNextBtn'))}</button>`);
  } else if (ob.step === 5) {
    if (ob.support?.supported) {
      right.push(`<button class="btn ghost sm" data-wact="app-launch" ${busy ? 'disabled' : ''}>${esc(t('wizardAppLaunchBtn'))}</button>`);
      right.push(`<button class="btn ghost sm" data-wact="check-root" ${busy ? 'disabled' : ''}>${esc(t('wizardCheckRootBtn'))}</button>`);
      right.push(`<button class="btn primary" data-wact="next" ${busy ? 'disabled' : ''}>${esc(t('wizardNextBtn'))}</button>`);
    } else {
      const plan = ob.autoportPlan;
      right.push(`<button class="btn ghost sm" data-wact="app-launch" ${busy ? 'disabled' : ''}>${esc(t('wizardAppLaunchBtn'))}</button>`);
      if (!plan || state.onboarding.waitingU501) right.push(`<button class="btn primary sm" data-wact="auto-port" ${busy ? 'disabled' : ''}>${esc(t('wizardAutoPortBtn'))}</button>`);
      if (plan) {
        const canApply = !!(plan.derivedAll && validateDerivedTarget(currentDerivedTarget()).ok);
        if (canApply) right.push(`<button class="btn primary sm" data-wact="apply-root" ${busy ? 'disabled' : ''}>${esc(t('autoportApplyBtn'))}</button>`);
        right.push(`<button class="btn ghost sm" data-wact="export-draft">${esc(t('wizardExportDraftBtn'))}</button>`);
        right.push(`<button class="btn ghost sm" data-wact="export-report">${esc(t('wizardExportReportBtn'))}</button>`);
        right.push(`<button class="btn ghost sm" data-wact="goto-github">${esc(t('wizardGithubBtn'))}</button>`);
        if (plan.canRetryRoot) right.push(`<button class="btn primary sm" data-wact="retry-root" ${busy ? 'disabled' : ''}>${esc(t('wizardRetryRootBtn'))}</button>`);
      }
      if (state.testResult) {
        right.push(`<button class="btn ghost sm" data-wact="save-result" ${busy ? 'disabled' : ''}>${esc(t('autoportSaveResultBtn'))}</button>`);
        right.push(`<button class="btn ghost sm" data-wact="send-test" ${busy ? 'disabled' : ''}>${esc(t('autoportSendResultBtn'))}</button>`);
      }
      right.push(`<button class="btn primary" data-wact="next" ${busy ? 'disabled' : ''}>${esc(t('wizardNextBtn'))}</button>`);
    }
  } else if (ob.step === 6) {
    right.push(`<button class="btn primary" data-wact="finish" ${(ob.step6Busy || state.persistence.busy || state.privacy.busy) ? 'disabled' : ''}>${esc(t('wizardDoneBtn'))}</button>`);
  }
  return `<div class="group">${group.join('')}</div><div class="spacer"></div><div class="group">${right.join('')}</div>`;
}
function renderWizard() {
  if (!$('onboarding-overlay')) return;
  renderWizardSequence();
  const step = state.onboarding.step || 1;
  $$('.wizard-step').forEach((el) => el.classList.toggle('active', Number(el.getAttribute('data-wstep')) === step));
  const meta = wizardStepMeta(step);
  const fill = $('wizard-progress-fill'); if (fill) fill.style.width = `${meta.progress}%`;
  const dots = $('wizard-step-dots'); if (dots) dots.textContent = t('wizardStepLabel', { n: meta.number, total: meta.total });
  const status = $('wiz-connect-status');
  if (status) {
    const key = state.onboarding.connectMessageKey;
    if (key) { status.textContent = t(key); status.className = `wizard-callout ${state.onboarding.connectKind || ''}`; status.classList.remove('hidden'); }
    else status.classList.add('hidden');
  }
  renderWizardAppStatus();
  renderWizardSupport();
  const actions = $('wizard-actions'); if (actions) actions.innerHTML = wizardActionsHtml();
  if (step === 6) {
    renderWizardStep6();
    const sum = $('wiz-summary'); if (sum && state.device?.summary) {
      const s = state.device.summary;
      sum.innerHTML = `<h3>${esc(t('wizardFinishTitle'))}</h3><div class="kv-grid">${kv(t('mgrKvModel'), s.model || '—')}${kv(t('mgrKvRoot'), s.root ? t('stateRootOn') : t('stateNoRoot'), s.root ? 'ok' : 'warn')}${kv(t('draftKvKernel'), s.kernel || (state.collectionEval?.meta?.kernel || '—'))}${kv(t('mgrHubStudioCurrent', { version: APP_VERSION }), 'v' + APP_VERSION)}</div>`;
    }
  }
}
async function wizardScan() {
  const base = $('wiz-subnet').value.trim();
  if (!deriveSubnet(base + '.1')) { toast(t('scanInvalidSubnet'), 'err'); return; }
  if (!transport.scan) { toast(t('scanUnavailable'), 'err'); return; }
  const btn = $('btn-wiz-scan'); btn.disabled = true; btn.textContent = t('scanningBtn');
  $('wiz-scan-results').innerHTML = `<div class="empty">${esc(t('scanRunning'))}</div>`;
  try {
    const res = await scanSubnet(transport, { base, ports: [8060, 8090], timeoutMs: 380 });
    if (!res.ok) { $('wiz-scan-results').innerHTML = `<div class="empty">${esc(res.error || t('scanFail'))}</div>`; return; }
    if (!res.hosts.length) { $('wiz-scan-results').innerHTML = `<div class="empty">${esc(t('scanNone'))}</div>`; return; }
    $('wiz-scan-results').innerHTML = res.hosts.map((h) => `<div class="scan-item" data-host="${esc(h.host)}"><div><b>${esc(h.host)}</b></div><div class="ports">${h.ecp ? t('scanPortsEcp') : ''}${h.ecp && h.manager ? ' · ' : ''}${h.manager ? t('scanPortsManager') : ''}${!h.ecp && !h.manager ? t('scanPortsOpen') : ''}</div></div>`).join('');
  } catch (e) { $('wiz-scan-results').innerHTML = `<div class="empty">${esc(t('scanError', { err: e.message || e }))}</div>`; }
  finally { btn.disabled = false; btn.textContent = t('wizardScanLanBtn'); }
}
function setWizardConnectStatus(key, kind = '') {
  state.onboarding.connectMessageKey = key || '';
  state.onboarding.connectKind = kind;
  renderWizard();
}
async function wizardConnect() {
  const ip = $('wiz-ip').value.trim();
  const pass = $('wiz-pass').value;
  if (!canConnectStep({ ip, password: pass, online: true, portalReachable: false, portalAuthOk: true }).ok) {
    const chk = canConnectStep({ ip, password: pass, online: true, portalReachable: false, portalAuthOk: true });
    setWizardConnectStatus(chk.errorKey, 'err');
    toast(t(chk.errorKey), 'err');
    return;
  }
  state.onboarding.busy = true;
  state.onboarding.connectMessageKey = '';
  renderWizard();
  wlog(t('discLogDetect', { ip }), 'dim');
  try {
    const res = await probeDevice(transport, ip, { digestUser: 'rokudev', digestPass: pass, ports: DEFAULT_PORTS, timeoutMs: 4500, onLog: (m, lv) => wlog(m, lv || 'dim') });
    const chk = canConnectStep({ ip, password: pass, online: res.ok, portalReachable: res.summary.portalReachable, portalAuthOk: res.summary.portalAuthOk });
    if (!chk.ok) {
      setWizardConnectStatus(chk.errorKey, 'err');
      toast(t(chk.errorKey), 'err');
      return;
    }
    saveConnection(ip, 'rokudev', pass);
    renderDetection(res);
    wlog(t('wizardLogConnectOk', { model: res.summary.model || res.summary.modelNumber || ip, os: res.summary.osFull || '?', build: res.summary.buildNumber || '?' }), 'ok');
    if (res.summary.ecpAppsForbidden) wlog(t('wizardLogAppsForbidden'), 'warn');
    state.onboarding.connectMessageKey = '';
    state.onboarding.step = 4;
    renderWizard();
    await checkWizardAppState({ autoInstall: true });
  } catch (e) {
    wlog(t('wizardLogConnectFail', { err: e.message || e }), 'error');
    setWizardConnectStatus('wizardConnectOffline', 'err');
    toast(t('wizardConnectOffline'), 'err');
  } finally {
    state.onboarding.busy = false;
    renderWizard();
  }
}
async function checkWizardAppState({ autoInstall = false } = {}) {
  if (!state.ip) return;
  const firstTry = !state.onboarding.appState;
  state.onboarding.appState = null;
  renderWizard();
  wlog(t('wizardLogAppCheck', { ip: state.ip }), 'dim');
  try {
    const apps = await listApps(transport, state.ip, { port: 8060 });
    if (!apps.ok) {
      if (isEcpForbidden(apps)) {
        if (state.device) { state.device.apps = apps; if (state.device.summary) Object.assign(state.device.summary, { ecpAppsOk: false, ecpAppsStatus: 403, ecpAppsForbidden: true }); }
        renderApps(apps);
        state.appUpdate = { state: 'forbidden', needsUpdate: false, forbidden: true, installedVersion: '', embeddedVersion: MIRAGEM_APP_VERSION, error: apps.error || 'HTTP 403' };
        state.onboarding.appState = state.appUpdate;
        wlog(t('wizardLogAppsForbidden'), 'warn');
        renderManagerHub(); renderWizard();
        if (autoInstall && !state.onboarding.autoInstallTried && firstTry) {
          state.onboarding.autoInstallTried = true;
          await updateMiragemApp({ from: 'wizard' });
        }
        return;
      }
      state.appUpdate = { state: 'error', needsUpdate: true, installedVersion: '', embeddedVersion: MIRAGEM_APP_VERSION, error: apps.error || apps.status };
      state.onboarding.appState = state.appUpdate;
      wlog(t('appsListFail', { err: apps.error || apps.status }), 'warn');
      renderManagerHub(); renderWizard();
      return;
    }
    if (state.device) state.device.apps = apps;
    renderApps(apps);
    const miragem = apps.apps.find((a) => a.id === 'dev' || /miragem/i.test(a.name)) || null;
    state.appUpdate = appUpdateState({ installedApp: miragem, embeddedVersion: MIRAGEM_APP_VERSION });
    state.onboarding.appState = state.appUpdate;
    wlog(t('wizardLogDetectedApp', { state: state.appUpdate.state, installed: state.appUpdate.installedVersion || '—', embedded: state.appUpdate.embeddedVersion }), state.appUpdate.needsUpdate ? 'warn' : 'ok');
    if (!state.appUpdate.needsUpdate) wlog(t('wizardLogAppCurrent', { version: state.appUpdate.installedVersion, embedded: state.appUpdate.embeddedVersion }), 'ok');
    else wlog(t('wizardLogAppNeeds', { installed: state.appUpdate.installedVersion || '—', embedded: state.appUpdate.embeddedVersion }), 'info');
    renderManagerHub();
    renderWizard();
    if (autoInstall && state.appUpdate.needsUpdate && !state.onboarding.autoInstallTried && firstTry) {
      state.onboarding.autoInstallTried = true;
      await updateMiragemApp({ from: 'wizard' });
    }
  } catch (e) {
    state.appUpdate = { state: 'error', needsUpdate: true, installedVersion: '', embeddedVersion: MIRAGEM_APP_VERSION, error: e.message || String(e) };
    state.onboarding.appState = state.appUpdate;
    wlog(t('appsListFail', { err: e.message || e }), 'error');
    renderManagerHub(); renderWizard();
  }
}
async function updateMiragemApp({ from = 'manager' } = {}) {
  if (!state.zip) await loadEmbeddedZip();
  if (!state.zip) { toast(t('installNoZipToast'), 'err'); return { ok: false, error: t('installNoZipToast') }; }
  const pass = state.digestPass || '';
  if (!pass) {
    toast(t('appUpdateWrongPass'), 'err');
    if (from === 'wizard') wlog(t('appUpdateWrongPass'), 'error');
    return { ok: false, error: t('appUpdateWrongPass') };
  }
  const log = from === 'wizard' ? wlog : mlog;
  state.onboarding.appBusy = from === 'wizard';
  if (from === 'wizard') { wlog(t('wizardAppUpdating'), 'info'); renderWizard(); }
  else mlog(t('mgrHubAppUpdatingLog', { embedded: MIRAGEM_APP_VERSION }), 'info');
  log(t('appUpdateLogStart', { action: from, embedded: MIRAGEM_APP_VERSION }), 'dim');
  try {
    const res = await installZipViaPortal(transport, {
      host: state.ip, zipBytes: state.zip.bytes, filename: state.zip.name, username: state.digestUser || 'rokudev', password: pass,
      verify: true, verifyTimeoutMs: 12000, launch: false, onLog: (m, lv) => log(m, lv || 'info'),
    });
    state.lastInstallResult = res;
    renderInstallStatusGrid();
    if (res.ok) {
      const apps = await listApps(transport, state.ip, { port: 8060 });
      if (state.device) state.device.apps = apps;
      renderApps(apps);
      if (isEcpForbidden(apps)) {
        state.appUpdate = { state: 'forbidden', needsUpdate: false, forbidden: true, portalOk: true, installedVersion: '', embeddedVersion: MIRAGEM_APP_VERSION, error: apps.error || 'HTTP 403' };
        state.onboarding.appState = state.appUpdate;
        log(t('appUpdateLogPortalOkUnverified'), 'warn');
        if (from === 'wizard') wlog(t('wizardAppStatusPortalOkForbidden'), 'warn');
        else toast(t('appUpdateToastDoneUnverified'), 'warn');
        if (state.device?.summary) Object.assign(state.device.summary, { ecpAppsOk: false, ecpAppsStatus: 403, ecpAppsForbidden: true, miragemInstalled: false, miragemApp: null });
      } else {
        const miragem = apps.ok ? (apps.apps.find((a) => a.id === 'dev' || /miragem/i.test(a.name)) || null) : null;
        state.appUpdate = appUpdateState({ installedApp: miragem, embeddedVersion: MIRAGEM_APP_VERSION });
        state.onboarding.appState = state.appUpdate;
        log(t('appUpdateLogDone', { installed: state.appUpdate.installedVersion || res.app?.version || '?' }), 'ok');
        if (from === 'wizard') { wlog(t('wizardAppUpdateDone'), 'ok'); }
        else { toast(t('appUpdateToastDone'), 'ok'); }
        if (state.device?.summary) Object.assign(state.device.summary, { miragemInstalled: !!miragem, miragemApp: miragem });
      }
    } else {
      log(t('appUpdateLogFail', { err: res.error || '?' }), 'error');
      if (from === 'manager') toast(t('appUpdateToastFail', { err: res.error || '?' }), 'err');
      else wlog(t('wizardAppUpdateFail', { err: res.error || '?' }), 'error');
    }
    renderManagerHub();
    renderWizard();
    return res;
  } catch (e) {
    log(t('appUpdateLogFail', { err: e.message || e }), 'error');
    if (from === 'manager') toast(t('appUpdateToastFail', { err: e.message || e }), 'err');
    return { ok: false, error: e.message || String(e) };
  } finally {
    state.onboarding.appBusy = false;
    if (from === 'wizard') renderWizard(); else renderManagerHub();
  }
}
async function detectManagerApp({ manual = false } = {}) {
  if (!state.ip) return;
  try {
    const apps = await listApps(transport, state.ip, { port: 8060 });
    if (!apps.ok) {
      if (isEcpForbidden(apps)) {
        if (!state.device) state.device = { host: state.ip, summary: {}, checks: [], shells: {} };
        state.device.apps = apps;
        if (state.device.summary) Object.assign(state.device.summary, { ecpAppsOk: false, ecpAppsStatus: 403, ecpAppsForbidden: true });
        renderApps(apps);
        state.appUpdate = { state: 'forbidden', needsUpdate: false, forbidden: true, installedVersion: '', embeddedVersion: MIRAGEM_APP_VERSION, error: apps.error || 'HTTP 403' };
        state.onboarding.appState = state.appUpdate;
        mlog(t('appsListForbidden'), 'warn');
        if (manual) toast(t('ecp403Short'), 'warn');
        renderManagerHub();
        return;
      }
      if (manual) { toast(t('appsListFail', { err: apps.error || apps.status }), 'warn'); mlog(t('appsListFail', { err: apps.error || apps.status }), 'warn'); }
      return;
    }
    if (!state.device) state.device = { host: state.ip, summary: {}, checks: [], shells: {} };
    state.device.apps = apps;
    renderApps(apps);
    const miragem = apps.apps.find((a) => a.id === 'dev' || /miragem/i.test(a.name)) || null;
    state.appUpdate = appUpdateState({ installedApp: miragem, embeddedVersion: MIRAGEM_APP_VERSION });
    if (state.device.summary) Object.assign(state.device.summary, { miragemInstalled: !!miragem, miragemApp: miragem });
    log(t('appUpdateDetectLog', { state: state.appUpdate.state, installed: state.appUpdate.installedVersion || '—', embedded: state.appUpdate.embeddedVersion }), 'dim');
    if (manual) {
      if (state.appUpdate.state === 'current') toast(t('mgrHubAppUpToDateToast'), 'ok');
      else if (state.appUpdate.state === 'missing') toast(t('mgrHubAppMissingToast'), 'warn');
      else toast(t('wizardAppUpdateBtn'), 'warn');
    }
    renderManagerHub();
  } catch (e) { if (manual) toast(t('appsListErr', { err: e.message || e }), 'err'); }
}
async function launchMiragemApp(where = 'manager') {
  const r = await ecpLaunch(transport, state.ip, 'dev', { port: 8060 });
  const log = where === 'wizard' ? wlog : mlog;
  log(r.ok ? t('ecpLaunchOk', { id: 'dev' }) : t('ecpLaunchFail', { id: 'dev', err: ecpErrText(r) }), r.ok ? 'ok' : 'error');
  if (r.ok) toast(t('appsListToastOk'), 'ok');
  else toast(isEcpForbidden(r) ? t('ecp403Short') : t('ecpLaunchToastFail'), 'err');
  return r;
}
// ---------------------------------------------------------------------------
// Persistencia de root V2 (capacidade/hook) + Privacy + Loja
// ---------------------------------------------------------------------------
function currentDerivedForPersistence() {
  return state.pyGenerated?.targets?.[0] || state.draft?.targets?.[0] || null;
}
function managerRootActive() {
  return !!(state.device?.summary?.root || state.device?.manager?.data?.root || state.persistence.raw?.root || state.onboarding.rootReached);
}
function persistLog(msg, lv = 'info') {
  log(msg, lv);
  if (state.view === 'store') storeLog(msg, lv);
}
function persistenceSummaryText() {
  const p = state.persistence;
  if (p.loading) return t('persistLoading');
  if (p.error && !p.capability) return t('persistStatusError', { err: p.error });
  const cap = p.capability;
  if (!cap) return t('persistNotLoaded');
  const stKey = persistenceStateLabelKey(cap.persistState);
  const capKey = persistenceCapabilityLabelKey(cap.state);
  let s = `${t(stKey)} · ${t(capKey)}`;
  if (cap.targetId) s += ` · ${cap.targetId}`;
  if (cap.kernel) s += ` · kernel ${cap.kernel}`;
  if (cap.persistState === 'enabled' || cap.persistState === 'partial') s += ` · ${t('persistAttemptsShort', { n: cap.attempts })}`;
  return s;
}
function persistenceReasonText(cap) {
  if (!cap) return '';
  const vars = { kernel: cap.kernel || '?', build: cap.buildInfo || '?', target: cap.targetId || '?' };
  if (cap.state === 'needs_port') return t('persistReasonNeedsPort', vars) + (cap.reason ? ` (${cap.reason})` : '');
  if (cap.state === 'unsupported') return t('persistReasonUnsupported', vars) + (cap.reason ? ` (${cap.reason})` : '');
  if (cap.state === 'experimental') return t('persistReasonExperimental', vars);
  if (cap.state === 'validated') return t('persistReasonValidated', vars);
  return cap.reason || '';
}
function renderPersistenceUi() {
  const info = $('persist-info');
  if (!info) return;
  const cap = state.persistence.capability;
  info.textContent = persistenceSummaryText() + (cap && (cap.state === 'needs_port' || cap.state === 'unsupported') ? ' · ' + persistenceReasonText(cap) : '');
  const tile = $('persist-tile');
  if (tile) tile.className = 'hub-tile ' + (cap ? (cap.state === 'validated' ? 'good' : cap.state === 'experimental' ? 'alert' : '') : '');
  const btnE = $('btn-persist-enable');
  const btnD = $('btn-persist-disable');
  const btnR = $('btn-persist-refresh');
  const busy = state.persistence.loading || state.persistence.busy;
  if (btnE) {
    btnE.disabled = busy || !cap || !cap.canEnable || cap.persistState === 'enabled' || cap.persistState === 'partial' || cap.persistState === 'foreign';
    btnE.classList.toggle('hidden', !!(cap && (cap.persistState === 'enabled' || cap.persistState === 'partial')));
  }
  if (btnD) {
    btnD.disabled = busy || !cap || !(cap.persistState === 'enabled' || cap.persistState === 'partial');
    btnD.classList.toggle('hidden', !(cap && (cap.persistState === 'enabled' || cap.persistState === 'partial')));
  }
  if (btnR) btnR.disabled = busy;
  renderStoreSummary();
}
async function ensurePersistenceScript() {
  if (state.persistence.script) return state.persistence.script;
  try {
    state.persistence.script = await readPersistenceScript(transport);
  } catch (e) {
    try {
      const z = await transport.readResource(MIRAGEM_ZIP_NAME);
      if (z?.base64) state.persistence.script = extractRootPersistScriptFromZip(base64ToBytes(z.base64));
    } catch { /* sem zip/script */ }
  }
  return state.persistence.script || '';
}
function applyPrivacyFromRaw(raw) {
  const pr = raw?.privacy;
  if (!pr) return false;
  state.privacy.persistence = {
    mode: String(pr.mode || 'legacy'),
    elf: pr.elf === true || pr.elf === 'true' || pr.elf === 1,
    config: pr.config === true || pr.config === 'true' || pr.config === 1,
    configEnabled: pr.config_enabled === true || pr.config_enabled === 'true' || pr.config_enabled === 1,
    legacy: pr.legacy === true || pr.legacy === 'true' || pr.legacy === 1,
    installed: pr.installed === true || pr.installed === 'true' || pr.installed === 1,
    enabled: String(pr.enabled ?? ''),
  };
  return true;
}
async function loadPersistenceForUi(manual = false, { silent = false } = {}) {
  if (state.persistence.loading || state.persistence.busy) return state.persistence.capability;
  if (!state.ip) { if (manual) toast(t('detectInvalidIp'), 'err'); return null; }
  state.persistence.loading = true;
  state.persistence.error = '';
  renderPersistenceUi(); renderWizardStep6();
  try {
    const scriptText = await ensurePersistenceScript();
    const root = managerRootActive();
    const res = await getPersistenceStatus(transport, state.ip, {
      scriptText, derivedTarget: currentDerivedForPersistence(), root, pkgZip: '/nvram/incoming/dev.zip',
    });
    if (res.ok) {
      state.persistence.capability = res.capability;
      state.persistence.raw = res.raw;
      state.persistence.source = res.source;
      state.persistence.loaded = true;
      if (!applyPrivacyFromRaw(res.raw)) { /* privacy lida via /api/privacy */ }
      if (manual && !silent) {
        persistLog(t('persistLogStatus', { state: persistenceSummaryText(), source: res.source }), res.capability.state === 'unsupported' || res.capability.state === 'needs_port' ? 'warn' : 'ok');
        toast(persistenceSummaryText(), res.capability.canEnable ? 'ok' : 'warn');
      }
    } else {
      state.persistence.capability = res.capability || evaluatePersistenceCapability({}, { derivedTarget: currentDerivedForPersistence(), root });
      state.persistence.error = res.error || '?';
      if (manual) {
        persistLog(t('persistLogStatusFail', { err: state.persistence.error }), 'error');
        toast(t('persistLogStatusFail', { err: state.persistence.error }), 'err');
      }
    }
  } catch (e) {
    state.persistence.error = e.message || String(e);
    if (manual) { persistLog(t('persistLogStatusFail', { err: state.persistence.error }), 'error'); toast(t('persistLogStatusFail', { err: state.persistence.error }), 'err'); }
  } finally {
    state.persistence.loading = false;
    renderPersistenceUi(); renderWizardStep6();
  }
  return state.persistence.capability;
}
async function runPersistenceActionUi(action, { from = 'manager', skipConfirm = false } = {}) {
  if (state.persistence.loading || state.persistence.busy) return { ok: false, error: t('persistBusy') };
  const cap = state.persistence.capability;
  if (!cap) { await loadPersistenceForUi(true); return { ok: false, error: t('persistNotLoaded') }; }
  if (!state.ip) return { ok: false, error: t('detectInvalidIp') };
  if (action === 'enable') {
    if (!cap.canEnable) {
      const msg = persistenceReasonText(cap) || t('persistUnavailable');
      persistLog(msg, 'warn'); toast(msg, 'warn');
      return { ok: false, error: msg };
    }
    if (!skipConfirm) {
      const msg = cap.state === 'experimental'
        ? t('persistConfirmExperimental', { target: cap.targetId || '?', kernel: cap.kernel || '?', build: cap.buildInfo || '?' })
        : t('persistConfirmEnable', { target: cap.targetId || '?', kernel: cap.kernel || '?' });
      if (!confirm(msg)) return { ok: false, canceled: true };
    }
  } else if (action === 'disable') {
    if (!skipConfirm && !confirm(t('persistConfirmDisable'))) return { ok: false, canceled: true };
  }
  state.persistence.busy = true;
  renderPersistenceUi(); renderWizardStep6();
  const logf = from === 'wizard' ? wlog : persistLog;
  logf(action === 'enable' ? t('persistLogEnabling') : t('persistLogDisabling'), 'info');
  try {
    const scriptText = await ensurePersistenceScript();
    const res = await runPersistenceAction(transport, state.ip, {
      action: action === 'enable' ? 'enable' : 'disable', scriptText, allowExperimental: true, pkgZip: '/nvram/incoming/dev.zip',
    });
    if (res.ok && res.inner) {
      const raw = res.inner;
      state.persistence.raw = raw;
      state.persistence.capability = evaluatePersistenceCapability(raw, { derivedTarget: currentDerivedForPersistence(), root: managerRootActive() });
      state.persistence.loaded = true;
      state.persistence.error = '';
      applyPrivacyFromRaw(raw);
      const msg = action === 'enable' ? t('persistToastEnabled') : t('persistToastDisabled');
      logf(msg + ' ' + persistenceSummaryText(), 'ok');
      toast(msg, 'ok');
      // confirma estado real
      setTimeout(() => { loadPersistenceForUi(false, { silent: true }); }, 1500);
      renderPersistenceUi(); renderWizardStep6(); renderManagerHub();
      return { ok: true, inner: raw, capability: state.persistence.capability };
    }
    const err = res.error || res.inner?.error || t('persistActionFail');
    logf(t('persistLogActionFail', { err }), 'error');
    toast(t('persistLogActionFail', { err }), 'err');
    if (from !== 'wizard' && typeof alert === 'function') alert(err);
    return { ok: false, error: err, inner: res.inner };
  } catch (e) {
    const err = e.message || String(e);
    logf(t('persistLogActionFail', { err }), 'error');
    toast(t('persistLogActionFail', { err }), 'err');
    return { ok: false, error: err };
  } finally {
    state.persistence.busy = false;
    renderPersistenceUi(); renderWizardStep6();
  }
}
function privacyStatusText() {
  const p = state.privacy;
  if (p.loading) return t('privacyLoading');
  if (!p.status) return p.error ? t('privacyErrorDetail', { err: p.error }) : t('privacyNotLoaded');
  const st = p.status;
  if (!st.available) {
    let out = t('privacyStateUnavailable');
    const fb = st.fallback || p.persistence;
    if (fb) {
      if (fb.configEnabled) out += ' · ' + t('privacyBootOn');
      else if (fb.config) out += ' · ' + t('privacyBootOff');
      if (fb.legacy) out += ' · ' + t('privacyLegacy');
      if (fb.mode === 'elf') out += ' · ELF';
    }
    if (st.error) out += ' · ' + st.error;
    return out;
  }
  const parts = [t(privacyStatusKey(st))];
  if (st.legacy) parts.push(t('privacyLegacy'));
  if (st.firewall.mode === 'sinkhole_only') parts.push(t('privacyFirewallSinkhole'));
  else if (st.firewall.mode === 'payload') parts.push(t('privacyFirewallPayload'));
  if (st.linkdb.total > 0) parts.push(t('privacyLinkdb', { matched: st.linkdb.matched, total: st.linkdb.total }));
  parts.push(st.bootEnabled ? t('privacyBootOn') : t('privacyBootOff'));
  if (st.error) parts.push(t('privacyErrorDetail', { err: st.error }));
  return parts.join(' · ');
}
function renderPrivacyUi() {
  const p = state.privacy;
  const st = p.status;
  const info = $('privacy-info');
  if (info) info.textContent = privacyStatusText();
  const tile = $('privacy-tile');
  if (tile) {
    let cls = 'hub-tile';
    if (st) {
      if (st.available && st.state === 'active') cls += st.limited ? ' alert' : ' good';
      else if (!st.available || st.state === 'partial' || st.state === 'error') cls += ' alert';
    }
    tile.className = cls;
  }
  const bR = $('btn-privacy-refresh');
  const bE = $('btn-privacy-enable');
  const bD = $('btn-privacy-disable');
  const busy = p.loading || p.busy;
  const usable = privacyCanAct(st);
  const on = privacyIsOn(st);
  if (bR) bR.disabled = busy;
  if (bE) {
    bE.disabled = busy || !usable || on;
    bE.classList.toggle('hidden', on);
  }
  if (bD) {
    bD.disabled = busy || !usable || !on;
    bD.classList.toggle('hidden', !on);
  }
  renderWizardStep6();
}
async function loadPrivacyState(force = false) {
  const p = state.privacy;
  if (p.loading || p.busy) return p.status;
  if (!state.ip) return p.status;
  if (p.loaded && !force) return p.status;
  p.loading = true;
  p.error = '';
  renderPrivacyUi();
  try {
    const res = await fetchPrivacyStatus(transport, state.ip, { port: 8090, timeoutMs: 12000, persistenceFallback: true });
    p.status = res.status;
    p.loaded = true;
    if (res.fallback) p.persistence = res.fallback;
    if (res.ok) p.error = '';
    else p.error = res.error || res.status?.error || '?';
  } catch (e) {
    p.error = e.message || String(e);
    if (!p.status) p.status = normalizePrivacyStatus({ ok: false, state: 'unavailable', error: p.error });
  } finally {
    p.loading = false;
    renderPrivacyUi();
    renderStoreSummary();
    renderWizardStep6();
    if (!state.onboarding.active && p.pending && !p.busy && !p.pendingBusy) {
      maybeApplyPendingPrivacy().catch(() => {});
    }
  }
  return p.status;
}
function clearPrivacyPending() {
  lsSet('miragem.privacyPending', 'no');
  state.privacy.pending = false;
}
async function runPrivacyActionUi(action, { from = 'manager', skipConfirm = false } = {}) {
  const p = state.privacy;
  if (p.loading || p.busy) return { ok: false, error: t('privacyActionFail', { err: t('persistBusy') }) };
  if (!state.ip) return { ok: false, error: t('detectInvalidIp') };
  const act = String(action || '').toLowerCase();
  const isEnable = act === 'enable' || act === 'apply';
  const isDisable = act === 'disable' || act === 'off' || act === 'restore';
  if (isEnable && !skipConfirm && !confirm(t('privacyConfirmEnable'))) return { ok: false, canceled: true };
  if (isDisable && !skipConfirm && !confirm(t('privacyConfirmDisable'))) return { ok: false, canceled: true };
  p.busy = true;
  p.lastAction = act;
  renderPrivacyUi();
  renderWizardStep6();
  renderManagerHub();
  const logf = from === 'wizard' ? wlog : (state.view === 'store' ? storeLog : log);
  logf(t(isEnable ? 'privacyLogEnabling' : (isDisable ? 'privacyLogDisabling' : 'privacyLogRefreshing')), 'info');
  try {
    const res = await runPrivacyAction(transport, state.ip, act, { port: 8090, timeoutMs: 35000 });
    if (res.status) {
      p.status = res.status;
      p.loaded = true;
    }
    if (res.ok) {
      p.error = '';
      if (isEnable) {
        logf(t('privacyEnabledToast'), 'ok');
        toast(t('privacyEnabledToast'), 'ok');
        clearPrivacyPending();
      } else if (isDisable) {
        logf(t('privacyDisabledToast'), 'ok');
        toast(t('privacyDisabledToast'), 'ok');
      }
      p.busy = false;
      await loadPrivacyState(true);
      return { ok: true, status: p.status, raw: res.raw };
    }
    const err = res.error || t('privacyActionFail', { err: '?' });
    p.error = err;
    const msg = t('privacyActionFail', { err });
    logf(msg, 'error');
    toast(msg, 'err');
    return { ok: false, error: err, status: p.status, raw: res.raw };
  } catch (e) {
    const err = e.message || String(e);
    p.error = err;
    const msg = t('privacyActionFail', { err });
    logf(msg, 'error');
    toast(msg, 'err');
    return { ok: false, error: err };
  } finally {
    p.busy = false;
    renderPrivacyUi();
    renderWizardStep6();
    renderManagerHub();
    renderStoreSummary();
  }
}
async function maybeApplyPendingPrivacy() {
  const p = state.privacy;
  if (!p.pending || p.pendingBusy || p.busy || p.loading) return;
  if (!state.ip) return;
  p.pendingBusy = true;
  try {
    if (!p.loaded || !p.status) await loadPrivacyState(true);
    const st = p.status;
    if (!st || !st.available || !st.superroot) return;
    if (privacyIsOn(st)) { clearPrivacyPending(); return; }
    const r = await runPrivacyActionUi('enable', { from: 'manager', skipConfirm: true });
    if (r.ok) {
      clearPrivacyPending();
      log(t('privacyDeferredApplied'), 'ok');
    }
  } finally {
    p.pendingBusy = false;
  }
}

// ---- Loja (catalogo GitHub + estado manager + acoes) ----------------------
function storeLog(msg, lv = 'info') {
  const safe = redactForLog(msg);
  const box = $('store-log');
  if (box) {
    const span = document.createElement('span');
    span.className = 'l-' + lv;
    span.textContent = `[${new Date().toLocaleTimeString(getLocale(), { hour12: false })}] ${safe}\n`;
    box.appendChild(span);
    box.scrollTop = box.scrollHeight;
  }
  log(safe, lv);
}
function selectedStoreApp() {
  const s = state.store;
  return s.apps.find((a) => a.id === s.selectedId) || (s.selectedId && s.installed[s.selectedId] ? { id: s.selectedId, name: s.installed[s.selectedId].name || s.selectedId, ...s.installed[s.selectedId] } : null);
}
function storeAppInstalled(app) {
  if (!app) return null;
  return state.store.installed[app.id] || null;
}
function storeErrorText() {
  const s = state.store;
  if (s.errorKey) {
    const base = t(s.errorKey);
    return s.error && !base.includes(s.error) ? `${base} (${s.error})` : base;
  }
  return s.error || '';
}
async function loadStoreCatalog(manual = false, { silent = false } = {}) {
  const s = state.store;
  if (s.loading) return;
  const urlInput = $('store-url');
  if (urlInput && urlInput.value.trim()) s.url = urlInput.value.trim();
  lsSet('miragem.storeUrl', s.url);
  s.loading = true; s.errorKey = ''; s.error = '';
  renderStore();
  try {
    const res = await fetchStoreCatalog(transport, { storeUrl: s.url, timeoutMs: 12000 });
    if (res.ok) {
      s.apps = res.apps; s.meta = res.meta; s.online = true;
      log(t('storeLogCatalogOk', { n: res.apps.length, updated: res.meta?.updated || '—' }), 'ok');
      if (manual) toast(t('storeLogCatalogOk', { n: res.apps.length, updated: res.meta?.updated || '—' }), 'ok');
    } else {
      s.online = false; s.errorKey = res.errorKey || 'storeErrOffline'; s.error = res.error || '';
      if (!silent) { storeLog(t('storeLogCatalogFail', { err: storeErrorText() }), 'error'); toast(storeErrorText(), 'err'); }
    }
  } catch (e) {
    s.online = false; s.errorKey = 'storeErrOffline'; s.error = e.message || String(e);
    if (!silent) { storeLog(t('storeLogCatalogFail', { err: storeErrorText() }), 'error'); toast(storeErrorText(), 'err'); }
  } finally {
    s.loading = false;
    renderStore(); renderStoreSummary();
  }
}
async function loadStoreManagerState(manual = false, { silent = false } = {}) {
  const s = state.store;
  if (!state.ip) return;
  try {
    const res = await getStoreManagerState(transport, state.ip, { port: 8090, timeoutMs: manual ? 120000 : 45000 });
    if (res.ok) {
      s.installed = res.installed || {};
      s.slots = res.slots || [];
      s.helper = res.helper !== false;
      s.managerOnline = true;
      if (manual) { log(t('storeLogManagerOk', { installed: Object.keys(s.installed).length, slots: filterSafeSlots(s.slots).length }), 'ok'); toast(t('storeLogManagerOk', { installed: Object.keys(s.installed).length, slots: filterSafeSlots(s.slots).length }), 'ok'); }
      // repos (opcional)
      fetchStoreRepos(transport, state.ip, { port: 8090, timeoutMs: 3500 }).then((r) => { if (r.ok) { s.repos = r.repos; renderStore(); renderStoreSummary(); } }).catch(() => {});
    } else {
      s.managerOnline = false;
      if (manual || !silent) { log(t('storeLogManagerFail', { err: res.error || res.status || '?' }), 'warn'); if (manual) toast(t('storeLogManagerFail', { err: res.error || res.status || '?' }), 'warn'); }
    }
  } catch (e) {
    s.managerOnline = false;
    if (manual || !silent) log(t('storeLogManagerFail', { err: e.message || e }), 'warn');
  }
  renderStore(); renderStoreSummary(); renderPrivacyUi();
}
function renderStoreSummary() {
  const el = $('store-summary-info');
  if (!el) return;
  const s = state.store;
  const installed = Object.keys(s.installed || {});
  const parts = [];
  if (s.loading) parts.push(t('storeLoading'));
  else if (s.online) parts.push(t('storeSummaryCatalog', { n: s.apps.length, updated: s.meta?.updated || '—' }));
  else if (s.errorKey) parts.push(storeErrorText());
  else parts.push(t('storeNotLoaded'));
  if (s.managerOnline) parts.push(t('storeSummaryManagerOn', { n: installed.length }));
  else parts.push(t('storeSummaryManagerOff'));
  el.textContent = parts.join(' · ');
}
function renderStore() {
  const s = state.store;
  const list = $('store-list');
  const tag = $('store-tag');
  const meta = $('store-meta');
  const status = $('store-status');
  const busyEl = $('store-busy');
  if (!list) return;
  if (tag) tag.textContent = s.loading ? t('storeLoading') : (s.online ? t('storeTagCount', { n: s.apps.length }) : (s.errorKey ? t('storeTagError') : t('storeTag')));
  if (meta) {
    meta.textContent = s.meta ? `${s.meta.name || 'Miragem Apps'} · ${t('storeUpdatedLabel')} ${s.meta.updated || '—'}${s.meta.description ? ' · ' + s.meta.description : ''}` : '';
  }
  if (status) {
    const safe = filterSafeSlots(s.slots).length;
    let txt = s.managerOnline ? t('storeManagerOnline', { installed: Object.keys(s.installed || {}).length, safe }) : t('storeManagerOffline');
    if (s.online === false && s.errorKey) txt += ' · ' + storeErrorText();
    if (s.repos?.length) txt += ' · ' + t('storeReposCount', { n: s.repos.length });
    status.textContent = txt;
  }
  if (busyEl) {
    busyEl.classList.toggle('hidden', !s.busy);
    busyEl.textContent = s.busy ? (s.busyMsg || t('storeBusy')) : '';
  }
  if (s.loading && !s.apps.length) {
    list.innerHTML = `<div class="empty">${esc(t('storeLoading'))}</div>`;
  } else if (s.errorKey && !s.apps.length) {
    list.innerHTML = `<div class="empty">${esc(storeErrorText())}</div>`;
  } else if (!s.apps.length) {
    list.innerHTML = `<div class="empty">${esc(t('storeEmpty'))}</div>`;
  } else {
    const merged = applyInstalledState(s.apps, s.installed);
    list.innerHTML = merged.map((app) => {
      const inf = storeAppInstalled(app);
      const badges = [];
      if (app.experimental) badges.push(`<span class="tag warn">${esc(t('storeBadgeExperimental'))}</span>`);
      if (app.requires_root) badges.push(`<span class="tag">${esc(t('storeBadgeRoot'))}</span>`);
      if (inf) badges.push(`<span class="tag ok">${esc(t('storeBadgeInstalled'))}${inf.live ? ' · ' + esc(t('storeBadgeLive')) : ''}${inf.slot ? ' · ' + esc(t('storeSlotShort', { slot: inf.slot })) : ''}</span>`);
      else badges.push(`<span class="tag">${esc(t('storeBadgeAvailable'))}</span>`);
      return `<div class="store-item ${s.selectedId === app.id ? 'selected' : ''}" data-store-app="${esc(app.id)}">
        <div class="store-item-main"><b>${esc(app.name)}</b> <small>v${esc(app.version || '?')}</small><div class="hint">${esc(app.subtitle || app.description || '')}</div><div class="store-badges">${badges.join(' ')}</div></div>
      </div>`;
    }).join('');
  }
  const app = selectedStoreApp();
  const detail = $('store-detail');
  const dTag = $('store-detail-tag');
  const slotArea = $('store-slot-area');
  const btnI = $('btn-store-install'), btnR = $('btn-store-remove'), btnL = $('btn-store-launch');
  if (dTag) dTag.textContent = app ? app.id : '—';
  if (detail) {
    if (!app) detail.innerHTML = `<div class="empty">${esc(t('storeDetailEmpty'))}</div>`;
    else {
      const inf = storeAppInstalled(app);
      const rows = [
        kv(t('storeKvName'), app.name), kv(t('storeKvId'), app.id), kv(t('storeKvVersion'), app.version || '—'),
        kv(t('storeKvKind'), app.kind || '—'), kv(t('storeKvAuthor'), app.author || '—'),
        kv(t('storeKvPackage'), resolveAppPackageUrl(app, app._base || storeBaseUrl(s.url)) || '—', 'wide'),
        kv(t('storeKvSize'), app.size ? formatBytes(app.size) : '—'), kv(t('storeKvMd5'), app.md5 || '—', 'wide'),
        kv(t('storeKvRequiresRoot'), app.requires_root ? t('storeYes') : t('storeNo')),
        kv(t('storeKvStatus'), inf ? t('storeInstalledWithSlot', { live: inf.live ? t('storeLive') : t('storeNotLive'), slot: inf.slot || '—' }) : t('storeAvailable'), inf ? 'ok' : ''),
      ];
      if (app.description) rows.push(kv(t('storeKvDescription'), app.description, 'wide'));
      if (app.warning) rows.push(kv(t('storeKvWarning'), app.warning, 'wide warn'));
      if (app.target_hint) rows.push(kv(t('storeKvTargetHint'), app.target_hint, 'wide'));
      detail.innerHTML = `<div class="kv-grid">${rows.join('')}</div>`;
    }
  }
  if (slotArea) {
    slotArea.classList.toggle('hidden', !app || !!storeAppInstalled(app));
    const sel = $('store-slot');
    if (sel && app && !storeAppInstalled(app)) {
      const safe = filterSafeSlots(s.slots);
      const cur = sel.value || '';
      sel.innerHTML = `<option value="">${esc(t('storeSlotAuto'))}</option>` + safe.map((sl) => `<option value="${esc(sl.value)}">${esc(`${sl.title || sl.value} · slot ${sl.value}${sl.kind ? ' · ' + sl.kind : ''}${sl.recommended ? ' · ' + t('storeSlotRecommended') : ''}`)}</option>`).join('');
      if (cur && (cur === '' || safe.some((sl) => sl.value === cur))) selectOption('store-slot', cur);
      else selectOption('store-slot', '');
    }
  }
  const offline = !s.managerOnline;
  if (btnI) btnI.disabled = !app || s.busy || offline || !!storeAppInstalled(app);
  if (btnR) btnR.disabled = !app || s.busy || offline || !storeAppInstalled(app);
  if (btnL) btnL.disabled = !app || s.busy || !storeAppInstalled(app);
  renderStoreSummary();
}
async function storeInstallSelected() {
  const app = selectedStoreApp();
  if (!app) return;
  if (!state.store.managerOnline) { toast(t('storeManagerOffline'), 'err'); return; }
  if (!confirm(t('storeConfirmInstall', { name: app.name || app.id }))) return;
  const sel = $('store-slot');
  const slot = sel ? sel.value : '';
  const s = state.store;
  s.busy = true; s.busyMsg = t('storeBusyInstall', { name: app.name || app.id });
  renderStore(); renderStoreSummary();
  storeLog(t('storeLogInstallStart', { name: app.name || app.id, slot: slot || t('storeSlotAuto') }), 'info');
  try {
    const res = await installStoreApp(transport, state.ip, {
      app, slot, port: 8090,
      onProgress: (m, lv) => storeLog(m, lv || 'info'),
      onLog: (m, lv) => { storeLog(m, lv || 'info'); log(m, lv || 'info'); },
    });
    if (res.ok) {
      const msg = t('storeToastInstalled', { name: app.name || app.id, slot: res.slot || slot || t('storeSlotAuto') });
      storeLog(msg + (res.already ? ' · ' + t('storeAlready') : ''), 'ok'); toast(msg, 'ok');
      await loadStoreManagerState(false, { silent: true });
    } else {
      const err = res.error || '?';
      storeLog(t('storeLogInstallFail', { err }), 'error'); toast(t('storeLogInstallFail', { err }), 'err');
      alert(t('storeFailTitle') + '\n\n' + err);
    }
  } catch (e) {
    const err = e.message || String(e);
    storeLog(t('storeLogInstallFail', { err }), 'error'); toast(t('storeLogInstallFail', { err }), 'err');
  } finally {
    s.busy = false; s.busyMsg = '';
    renderStore(); renderStoreSummary(); renderPrivacyUi();
  }
}
async function storeRemoveSelected() {
  const app = selectedStoreApp();
  if (!app) return;
  if (!state.store.managerOnline) { toast(t('storeManagerOffline'), 'err'); return; }
  if (!confirm(t('storeConfirmRemove', { name: app.name || app.id }))) return;
  const s = state.store;
  s.busy = true; s.busyMsg = t('storeBusyRemove', { name: app.name || app.id });
  renderStore(); renderStoreSummary();
  try {
    const res = await removeStoreApp(transport, state.ip, { app, id: app.id, port: 8090, onLog: (m, lv) => storeLog(m, lv || 'info') });
    if (res.ok) {
      const msg = t('storeToastRemoved', { name: app.name || app.id });
      storeLog(msg, 'ok'); toast(msg, 'ok');
      await loadStoreManagerState(false, { silent: true });
    } else {
      const err = res.error || '?';
      storeLog(t('storeLogRemoveFail', { name: app.name || app.id, err }), 'error'); toast(t('storeLogRemoveFail', { name: app.name || app.id, err }), 'err');
      alert(t('storeFailTitle') + '\n\n' + err);
    }
  } catch (e) {
    const err = e.message || String(e);
    storeLog(t('storeLogRemoveFail', { name: app.name || app.id, err }), 'error'); toast(t('storeLogRemoveFail', { name: app.name || app.id, err }), 'err');
  } finally {
    s.busy = false; s.busyMsg = '';
    renderStore(); renderStoreSummary();
  }
}
async function storeLaunchSelected() {
  const app = selectedStoreApp();
  if (!app) return;
  const inf = storeAppInstalled(app);
  const id = inf?.runtime_id || inf?.slot || app.id;
  const r = await ecpLaunch(transport, state.ip, id, { port: 8060 });
  storeLog(r.ok ? t('ecpLaunchOk', { id }) : t('ecpLaunchFail', { id, err: ecpErrText(r) }), r.ok ? 'ok' : 'error');
  toast(r.ok ? t('ecpLaunchToastOk', { id }) : (isEcpForbidden(r) ? t('ecp403Short') : t('ecpLaunchToastFail')), r.ok ? 'ok' : 'err');
}
async function loadStoreSummary() {
  if (!state.ip) { renderStoreSummary(); return; }
  if (!state.store.apps.length && !state.store.loading) loadStoreCatalog(false, { silent: true });
  loadPrivacyState(false);
}

function renderManagerHub() {
  const info = $('app-update-info'); if (!info) return;
  const au = state.appUpdate;
  let appMsg = t('wizardAppChecking');
  if (au) {
    if (au.state === 'current') appMsg = t('mgrHubAppCurrent', { installed: au.installedVersion, embedded: au.embeddedVersion });
    else if (au.state === 'missing') appMsg = t('mgrHubAppMissing', { embedded: au.embeddedVersion });
    else if (au.state === 'outdated') appMsg = t('mgrHubAppOutdated', { installed: au.installedVersion, embedded: au.embeddedVersion });
    else if (au.state === 'mismatch') appMsg = t('mgrHubAppMismatch', { installed: au.installedVersion, embedded: au.embeddedVersion });
    else if (au.state === 'forbidden' || au.forbidden === true) appMsg = t('mgrHubAppForbidden');
    else if (au.state === 'error') appMsg = t('appsListFail', { err: au.error || '?' });
  }
  info.textContent = appMsg;
  const tileApp = $('app-update-tile');
  if (tileApp) tileApp.className = 'hub-tile ' + (au ? ((au.needsUpdate || au.state === 'forbidden') ? 'alert' : 'good') : '');
  const btnApp = $('btn-app-update');
  if (btnApp) btnApp.textContent = t(au?.state === 'forbidden' || au?.forbidden ? 'wizardAppInstallBtn' : (au?.needsUpdate ? (au.state === 'missing' ? 'wizardAppInstallBtn' : 'mgrHubAppUpdateBtn') : 'mgrHubAppReinstallBtn'));

  const st = state.studioUpdate;
  const infoS = $('studio-update-info');
  if (infoS) {
    let msg = t('mgrHubStudioCurrent', { version: APP_VERSION });
    if (st && st.ok) msg += ' · ' + (st.available ? t('mgrHubStudioAvailable', { version: st.version }) : t('mgrHubStudioUpToDate', { version: st.version }));
    else if (st && !st.ok) msg += ' · ' + t('mgrHubStudioOffline');
    infoS.textContent = msg;
  }
  const dl = $('btn-studio-download');
  if (dl) dl.classList.toggle('hidden', !(st && st.ok && st.available));
  const tileS = $('studio-update-tile');
  if (tileS) tileS.className = 'hub-tile ' + (st?.ok ? (st.available ? 'alert' : 'good') : '');
  renderStudioUpdateBanner();
  renderAutoportApplyUi();
  renderPersistenceUi();
  renderPrivacyUi();
  renderStoreSummary();
}
function renderStudioUpdateBanner() {
  const el = $('studio-update-banner'); if (!el) return;
  const st = state.studioUpdate;
  if (st && st.ok && st.available && !state.studioUpdateDismissed) {
    el.classList.remove('hidden');
    const txt = $('studio-update-text'); if (txt) txt.textContent = t('studioUpdateBanner', { version: st.version });
  } else el.classList.add('hidden');
}
async function runStudioUpdateCheck({ silent = true } = {}) {
  if (!transport.platform) return;
  const res = await checkStudioUpdate(transport, { currentVersion: APP_VERSION, platform: currentReleasePlatform(), timeoutMs: 6000 });
  state.studioUpdate = res;
  if (res.ok) {
    if (!silent) log(t('mgrHubStudioCurrent', { version: APP_VERSION }) + ' · ' + (res.available ? t('mgrHubStudioAvailable', { version: res.version }) : t('mgrHubStudioUpToDate', { version: res.version })), 'ok');
    if (res.available && !silent) toast(t('studioUpdateBanner', { version: res.version }), 'ok');
  } else if (!silent) {
    log(t('mgrHubStudioOffline'), 'warn');
    toast(t('mgrHubStudioOffline'), 'warn');
  }
  renderManagerHub();
  renderStudioUpdateBanner();
  return res;
}
async function downloadStudioUpdate() {
  const url = state.studioUpdate?.downloadUrl || state.studioUpdate?.htmlUrl || '';
  if (!url) { toast(t('studioUpdateNoUrl'), 'warn'); return; }
  try {
    const r = await transport.openExternal(url);
    if (r && r.ok === false) throw new Error(r.error || 'open failed');
    log(t('studioUpdateOpened', { url }), 'ok');
    toast(t('studioUpdateOpened', { url }), 'ok');
  } catch (e) {
    log(t('studioUpdateOpenFail', { err: e.message || e }), 'error');
    toast(t('studioUpdateOpenFail', { err: e.message || e }), 'err');
  }
}
function startWizardPolling() {
  stopWizardTimers();
  state.wizardPollTimer = setInterval(() => { pollWizardStatus(); }, 3000);
  pollWizardStatus();
}
async function pollWizardStatus() {
  if (!state.onboarding.active || state.onboarding.step !== 5 || state.wizardPollBusy) return;
  state.wizardPollBusy = true;
  try {
    const st = await getManagerStatus(transport, state.ip, { port: 8090, timeoutMs: 2500 });
    if (st.ok && st.data.root) {
      if (state.device?.summary) Object.assign(state.device.summary, { managerOnline: true, root: true, tvsh: !!st.data.tvsh, devmode: !!st.data.devmode, managerVersion: st.data.version || '' });
      wlog(t('wizardLogRoot'), 'ok');
      state.onboarding.rootReached = true;
      stopWizardTimers();
      await enterStep6();
      return;
    }
    if (state.onboarding.support && !state.onboarding.support.supported && !state.onboarding.autoportRunning && !state.onboarding.autoportDone) {
      if (state.onboarding.waitingU501 && transport.probePort) {
        const open = await transport.probePort({ host: state.ip, port: 2223, timeoutMs: 500 });
        if (open) { state.onboarding.waitingU501 = false; runWizardAutoport(); }
      }
    }
  } catch { /* silencioso */ }
  finally { state.wizardPollBusy = false; }
}
async function enterStep5() {
  state.onboarding.step = 5;
  const sup = evaluateSupport({ summary: state.device?.summary || {}, deviceInfo: state.device?.device?.data || null, kernelsDoc: state.kernelsDoc, targetsDoc: state.targetsDoc, u501Active: state.device?.summary?.u501Active });
  state.support = sup; state.onboarding.support = sup;
  wlog(t('wizardLogSupport', { kind: sup.kind, targets: sup.targetIds.join(', ') || '—', uaf: sup.uafTargetId || '—' }), sup.supported ? 'ok' : 'warn');
  renderWizard();
  startWizardPolling();
  if (!sup.supported) {
    // fluxo automatico de port: tenta u501sh; se fechado, aguarda e instrui
    if (!state.onboarding.autoportTried && !state.onboarding.autoportRunning) runWizardAutoport();
  }
}
async function enterStep6() {
  const ob = state.onboarding;
  ob.step = 6;
  ob.step6Loaded = false;
  ob.rootReached = true;
  stopWizardTimers();
  renderWizard();
  await loadWizardStep6Data(true);
}
async function loadWizardStep6Data(force = false) {
  const ob = state.onboarding;
  if (ob.step6Busy) return;
  if (ob.step6Loaded && !force) return;
  ob.step6Busy = true;
  renderWizardStep6();
  try {
    const scriptText = await ensurePersistenceScript();
    const capRes = await getPersistenceStatus(transport, state.ip, {
      scriptText, derivedTarget: currentDerivedForPersistence(), root: true, pkgZip: '/nvram/incoming/dev.zip',
    });
    if (capRes.ok) {
      state.persistence.capability = capRes.capability;
      state.persistence.raw = capRes.raw;
      state.persistence.source = capRes.source;
      state.persistence.loaded = true;
      state.persistence.error = '';
      applyPrivacyFromRaw(capRes.raw);
      wlog(t('persistLogStatus', { state: persistenceSummaryText(), source: capRes.source }), capRes.capability.state === 'unsupported' || capRes.capability.state === 'needs_port' ? 'warn' : 'ok');
    } else {
      state.persistence.capability = capRes.capability;
      state.persistence.error = capRes.error || '?';
      wlog(t('persistLogStatusFail', { err: state.persistence.error }), 'warn');
    }
    await loadPrivacyState(true);
    ob.step6Loaded = true;
  } catch (e) {
    state.persistence.error = e.message || String(e);
    wlog(t('persistLogStatusFail', { err: state.persistence.error }), 'warn');
  } finally {
    ob.step6Busy = false;
    renderWizardStep6();
    renderPersistenceUi();
    renderPrivacyUi();
  }
}
function renderWizardStep6() {
  const box = $('wiz-persist-info');
  if (!box) return;
  const ob = state.onboarding;
  const cap = state.persistence.capability;
  const pTag = $('wiz-persist-tag');
  const pInfo = $('wiz-persist-info');
  const pCheck = $('wiz-persist-check');
  const pWarn = $('wiz-persist-warn');
  if (ob.step6Busy && !cap) {
    pInfo.textContent = t('persistLoading');
  } else if (!cap) {
    pInfo.textContent = state.persistence.error ? t('persistStatusError', { err: state.persistence.error }) : t('persistNotLoaded');
  } else {
    let txt = persistenceSummaryText() + ' · ' + persistenceReasonText(cap);
    pInfo.textContent = txt;
    const allowed = cap.state === 'validated' || cap.state === 'experimental';
    const active = cap.persistState === 'enabled' || cap.persistState === 'partial';
    if (pTag) pTag.textContent = allowed ? t(active ? 'wizPersistTagActive' : 'wizPersistTagAvailable') : t('wizPersistTagUnavailable');
    if (pCheck) {
      pCheck.disabled = !allowed || active || ob.step6Busy;
      setChecked('wiz-persist-check', allowed && (active || ob.persistChoice));
    }
    if (pWarn) pWarn.textContent = cap.state === 'experimental'
      ? t('persistExperimentalWarn', { target: cap.targetId || '?', kernel: cap.kernel || '?', build: cap.buildInfo || '?' })
      : t('wizPersistWarn');
  }
  const prTag = $('wiz-privacy-tag');
  const prInfo = $('wiz-privacy-info');
  const prCheck = $('wiz-privacy-check');
  if (prInfo) {
    const ps = state.privacy;
    const st = ps.status;
    if (ps.loading) {
      prInfo.textContent = t('privacyLoading');
      if (prTag) prTag.textContent = t('wizPrivacyTag');
      if (prCheck) prCheck.disabled = !!ob.step6Busy;
    } else if (st && st.available) {
      prInfo.textContent = privacyStatusText();
      const active = privacyIsOn(st);
      const usable = privacyCanAct(st);
      if (active) {
        if (prTag) prTag.textContent = t('wizPrivacyTagActive');
        if (prCheck) { prCheck.disabled = true; setChecked('wiz-privacy-check', true); }
      } else if (usable) {
        if (prTag) prTag.textContent = t('wizPrivacyTagAvailable');
        if (prInfo) prInfo.textContent = privacyStatusText() + ' · ' + t('wizPrivacyInfoAvailable');
        if (prCheck) { prCheck.disabled = !!ob.step6Busy; setChecked('wiz-privacy-check', !!ob.privacyChoice); }
      } else {
        if (prTag) prTag.textContent = t('wizPrivacyTagUnavailable');
        prInfo.textContent = privacyStatusText() + ' · ' + t('privacyRequiresRoot');
        if (prCheck) { prCheck.disabled = !!ob.step6Busy; setChecked('wiz-privacy-check', !!ob.privacyChoice); }
      }
    } else {
      // manager antigo/sem /api/privacy ou erro: permite salvar a escolha e aplicar depois
      const err = ps.error || st?.error || '';
      prInfo.textContent = (err ? t('privacyErrorDetail', { err }) : t('privacyNotLoaded')) + ' · ' + t('wizPrivacyInfoUnavailable');
      if (prTag) prTag.textContent = t('wizPrivacyTagUnavailable');
      if (prCheck) { prCheck.disabled = !!ob.step6Busy; setChecked('wiz-privacy-check', !!ob.privacyChoice); }
    }
  }
}
async function runWizardAutoport() {
  if (state.onboarding.autoportRunning) return;
  state.onboarding.autoportRunning = true; state.onboarding.waitingU501 = false; state.onboarding.autoportTried = true;
  wlog(t('wizardLogAutoportStart'), 'info');
  renderWizard();
  let client = null;
  try {
    try {
      client = await U501Client.connect(transport, state.ip, 2223, { timeoutMs: 6000, connectTimeoutMs: 3000 });
    } catch (e) {
      state.onboarding.waitingU501 = true;
      wlog(t('wizardLogAutoportWaiting'), 'warn');
      toast(t('autoportNeedsU501'), 'warn');
      return;
    }
    state.u501Client = client;
    wlog(t('wizardLogAutoportConnected', { banner: client.banner }), 'ok');
    const col = await collectViaU501(client, {
      getLibs: false, includeKallsyms: true,
      onProgress: (p) => { if (p.step && p.done) wlog('  ' + p.step, 'dim'); },
    });
    state.collection = col;
    state.collectionEval = evaluateCollection({ collection: col, reported: reportedFromState(), kernelsDoc: state.kernelsDoc, extraSymbols: state.extraSymbols });
    await ensureKernelEngine();
    let liveSyms = null;
    try {
      const kt = col.files?.['/proc/kallsyms']?.text || '';
      if (kt) {
        const parsed = parseKallsyms(kt);
        liveSyms = {};
        for (const [nm, info] of parsed.symbols) if (info && typeof info.addr === 'number') liveSyms[nm] = info.addr >>> 0;
      }
    } catch { liveSyms = null; }
    let analysis = null;
    const allKernels = [];
    const inputsReport = [];
    const rank = (n) => /firmware/i.test(n) ? 0 : /boot/i.test(n) ? 1 : /kernel/i.test(n) ? 2 : /rescue/i.test(n) ? 3 : 4;
    const candidates = (col.mtd || []).slice().sort((a, b) => rank(a.name) - rank(b.name) || b.size - a.size);
    for (const part of candidates) {
      if (!part.size || part.size <= 0) continue;
      wlog(t('wizardLogAutoportMtd', { name: part.name, size: formatBytes(part.size) }), 'info');
      let scans = [];
      try {
        scans = await scanMtdKernel(client, col, [part.name], {
          chunkSize: 1024 * 1024, maxBytes: 0, liveSyms,
          log: (m) => wlog('  ' + m, 'dim'),
          onProgress: (p) => { if (p.phase === 'section' && p.off) { /* progress discreto */ } },
        });
      } catch (e) { wlog(t('mtdLogFail', { err: e.message || e }), 'warn'); }
      let got = false;
      for (const sc of scans) {
        const { kernels: ks, ...meta } = sc;
        inputsReport.push(meta);
        if (ks && ks.length) {
          allKernels.push(...ks);
          got = true;
          const main = pickMainKernel(ks);
          if (main) {
            const view = fullAnalysisView({ name: `mtd_${part.dev}_${part.name}.bin`, bytes: null, report: { format: 'MTD AImage/uImage', kernels: ks, warnings: sc.warnings || [] } });
            view.main = main; view.res.full = main; view.res.fullKernels = ks;
            analysis = view.res;
          }
        }
        const nBytes = sc.bytes_read || 0;
        wlog(t('wizardLogScanMtdDone', { name: sc.name, read: formatBytes(nBytes), sections: (sc.sections || []).length, kernels: (ks || []).length, s: (sc.seconds || 0).toFixed(1) }), (ks || []).length ? 'ok' : 'warn');
      }
      if (got) break;
    }
    if (!allKernels.length) wlog(t('wizardLogAutoportNoMtd'), 'warn');
    state.fullCandidate = pickMainKernel(allKernels);
    state.fullKernels = allKernels;
    state.fullReport = analysis?.fullReport || null;
    state.fullUpdate = null;
    state.fullInputs = inputsReport;
    if (analysis) { state.analysis = analysis; renderAnalysis(analysis); }
    const opts = draftOptsFromState();
    const res = buildKernelDraft({ collection: col, reported: reportedFromState(), kernelsDoc: state.kernelsDoc, analysis, extraSymbols: state.extraSymbols, full: state.fullCandidate, opts });
    state.draft = res.draft; state.draftResult = res;
    state.draftValidation = validateDraftAgainstKernels(state.draft, state.kernelsDoc);
    if (state.fullCandidate) {
      const py = writePortOutputs({ candidates: allKernels, inputsReport, summary: col, opts, knownKernels: state.kernelsDoc, knownKernelsPath: 'kernels.json' });
      state.pyGenerated = py.generated; state.pyReport = py.report;
      state.draftText = JSON.stringify(py.generated, null, 2) + '\n';
    } else {
      state.pyGenerated = null; state.pyReport = null;
      state.draftText = JSON.stringify(res.draft, null, 2) + '\n';
    }
    renderDraft(); renderKernelValidation(); renderU501Summary(); renderMtdList();
    const plan = planAutoport({ draft: state.draft, validation: state.draftValidation, evaluation: state.collectionEval, collection: col, analysis, portOpen: true });
    const ts = new Date().toISOString();
    const legacyReport = buildPortReportJson({ plan, draft: state.draft, evaluation: state.collectionEval, collection: col, analysis, device: state.device?.summary, ts });
    const report = state.pyReport || legacyReport;
    state.autoport = { plan, draft: state.draft, report, legacyReport, generated: state.pyGenerated, analysis, collection: col, ts, candidates: allKernels };
    state.onboarding.autoportPlan = plan; state.onboarding.autoportDone = true;
    if (state.fullCandidate) {
      const tg = state.draft.targets[0];
      const sr = tg.superroot || {};
      const offs = tg.offsets || {};
      wlog(t('autoportDerivedSummary', { offsets: Object.values(offs).filter((v) => v !== 'TODO').length, total: OFFSET_KEYS.length, block: sr.grsec_block || '—', lock: sr.grsec_lock || '—', flags: Object.keys(sr.flags || {}).length }), sr.grsec_block !== 'TODO' ? 'ok' : 'warn');
    }
    wlog(t('wizardLogAutoportDone', { msg: t(plan.messageKey) }), plan.canRetryRoot ? 'ok' : 'warn');
    toast(t(plan.messageKey), plan.canRetryRoot ? 'ok' : 'warn');
    try { await client.quit(); } catch { /* ignore */ }
    client = null; state.u501Client = null;
  } catch (e) {
    wlog(t('wizardLogAutoportFail', { err: e.message || e }), 'error');
    if (client) { try { await client.close(); } catch { /* ignore */ } }
    state.u501Client = null;
  } finally {
    state.onboarding.autoportRunning = false;
    renderWizard();
  }
}
async function retryRootSafe() {
  const knownTargetIds = (state.kernelsDoc?.targets || []).map((x) => x.id);
  const plan = state.autoport?.plan || state.onboarding.autoportPlan;
  const chk = canSafelyRetryRoot({ plan, knownTargetIds });
  if (!chk.allowed) { wlog(t(chk.reasonKey), 'warn'); toast(t(chk.reasonKey), 'warn'); return; }
  wlog(t('autoportRetryAllowed'), 'info');
  await launchMiragemApp('wizard');
  pollWizardStatus();
}
async function exportWizardJson(name, text, toastKey) {
  try {
    const r = await transport.saveFile({ name, mime: 'application/json', base64: bytesToBase64(utf8Encode(text)) });
    if (r.canceled) return;
    wlog(t('wizardLogExport', { path: r.path || r.name || name }), 'ok');
    toast(t('wizardLogExport', { path: r.path || r.name || name }), 'ok');
  } catch (e) { wlog(t('wizardLogExportFail', { err: e.message || e }), 'error'); toast(t('wizardLogExportFail', { err: e.message || e }), 'err'); }
}
async function exportWizardDraft() {
  if (!state.draft) { wlog(t('wizardLogNoData'), 'warn'); toast(t('wizardLogNoData'), 'warn'); return; }
  await exportWizardJson('kernels.generated.json', state.draftText || (JSON.stringify(state.draft, null, 2) + '\n'));
}
async function exportWizardReport() {
  if (!state.autoport) { wlog(t('wizardLogNoData'), 'warn'); toast(t('wizardLogNoData'), 'warn'); return; }
  await exportWizardJson('port-report.json', JSON.stringify(state.autoport.report, null, 2) + '\n');
}
function gotoGithubFromWizard() {
  stopWizardTimers();
  markOnboardingDone(localStorage);
  hideOnboardingUi();
  showView('github');
  if (state.draft && !state.report) buildReport(false);
}
async function finishWizard() {
  const ob = state.onboarding;
  ob.step6Busy = true;
  renderWizard();
  try {
    const persistChecked = $('wiz-persist-check') ? !!$('wiz-persist-check').checked : !!ob.persistChoice;
    const privacyChecked = $('wiz-privacy-check') ? !!$('wiz-privacy-check').checked : !!ob.privacyChoice;
    lsSet('miragem.persistChoice', persistChecked ? 'yes' : 'no');
    lsSet('miragem.privacyChoice', privacyChecked ? 'yes' : 'no');
    ob.persistChoice = persistChecked;
    ob.privacyChoice = privacyChecked;
    const cap = state.persistence.capability;
    const persistAlready = cap && (cap.persistState === 'enabled' || cap.persistState === 'partial');
    if (persistChecked && cap && !persistAlready) {
      if (cap.state === 'validated' || cap.state === 'experimental') {
        if (cap.state === 'experimental') {
          const ok = confirm(t('persistConfirmExperimental', { target: cap.targetId || '?', kernel: cap.kernel || '?', build: cap.buildInfo || '?' }));
          if (!ok) { ob.step6Busy = false; renderWizard(); return; }
        }
        const r = await runPersistenceActionUi('enable', { from: 'wizard', skipConfirm: true });
        if (!r.ok && !r.canceled) { ob.step6Busy = false; renderWizard(); return; }
      } else {
        wlog(persistenceReasonText(cap) || t('persistUnavailable'), 'warn');
      }
    } else if (persistAlready) {
      wlog(t('persistLogAlreadyEnabled'), 'ok');
    } else if (!persistChecked) {
      wlog(t('wizardLogPersistSkipped'), 'dim');
    }
    if (privacyChecked) {
      lsSet('miragem.privacyPending', 'yes');
      state.privacy.pending = true;
      const st = state.privacy.status;
      if (privacyIsOn(st)) {
        clearPrivacyPending();
        wlog(t('wizardLogPrivacyAlready'), 'ok');
      } else {
        const r = await runPrivacyActionUi('enable', { from: 'wizard', skipConfirm: true });
        if (r.ok) {
          clearPrivacyPending();
          wlog(t('wizardLogPrivacyEnabled'), 'ok');
        } else {
          wlog(t('wizardLogPrivacyDeferred', { err: r.error || '?' }), 'warn');
        }
      }
    } else {
      clearPrivacyPending();
      wlog(t('wizardLogPrivacySkipped'), 'dim');
    }
  } finally {
    ob.step6Busy = false;
  }
  markOnboardingDone(localStorage);
  stopWizardTimers();
  wlog(t('wizardLogDone'), 'ok');
  hideOnboardingUi();
  enterManagerScreen();
}
async function enterManagerScreen() {
  hideOnboardingUi();
  showView('manager');
  refreshManager();
  detectManagerApp();
  if (!state.studioUpdate) runStudioUpdateCheck({ silent: true });
  else { renderManagerHub(); renderStudioUpdateBanner(); }
}
async function wizardAction(action) {
  const ob = state.onboarding;
  if (action === 'back') { if (ob.step > 1 && !ob.busy && !ob.appBusy && !ob.autoportRunning) { ob.step -= 1; renderWizard(); if (ob.step < 5) stopWizardTimers(); } return; }
  if (action === 'next') {
    if (ob.step === 1) { ob.step = 2; renderWizard(); return; }
    if (ob.step === 2) { ob.step = 3; renderWizard(); return; }
    if (ob.step === 4) { if (!canContinueAppStep(ob.appState)) return; await enterStep5(); return; }
    if (ob.step === 5) { await enterStep6(); return; }
    return;
  }
  if (action === 'connect') { await wizardConnect(); return; }
  if (action === 'app-update') { await updateMiragemApp({ from: 'wizard' }); return; }
  if (action === 'app-recheck') { ob.autoInstallTried = false; await checkWizardAppState({ autoInstall: false }); return; }
  if (action === 'app-launch') { await launchMiragemApp('wizard'); return; }
  if (action === 'check-root') { await pollWizardStatus(); return; }
  if (action === 'auto-port') { await runWizardAutoport(); return; }
  if (action === 'retry-root') { await retryRootSafe(); return; }
  if (action === 'apply-root') { await applyDerivedTargetRoot({ from: 'wizard' }); return; }
  if (action === 'save-result') { await saveTestResultJson(); return; }
  if (action === 'send-test') { await sendTestResultGithub(); return; }
  if (action === 'export-draft') { await exportWizardDraft(); return; }
  if (action === 'export-report') { await exportWizardReport(); return; }
  if (action === 'goto-github') { gotoGithubFromWizard(); return; }
  if (action === 'finish') { await finishWizard(); return; }
}
async function returnConnect() {
  const ip = $('ret-ip')?.value.trim() || '';
  const pass = $('ret-pass')?.value || '';
  showReturnErrorKey('');
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) { showReturnErrorKey('detectInvalidIp'); return; }
  if (!pass) { showReturnErrorKey('digestPassRequired'); toast(t('digestPassRequired'), 'err'); return; }
  const btn = $('btn-ret-connect'); if (btn) { btn.disabled = true; btn.textContent = t('returnConnecting'); }
  try {
    const res = await probeDevice(transport, ip, { digestUser: 'rokudev', digestPass: pass, ports: DEFAULT_PORTS, timeoutMs: 4500, onLog: (m, lv) => log(m, lv || 'dim') });
    const chk = canConnectStep({ ip, password: pass, online: res.ok, portalReachable: res.summary.portalReachable, portalAuthOk: res.summary.portalAuthOk });
    if (!chk.ok) { showReturnErrorKey(chk.errorKey); toast(t(chk.errorKey), 'err'); return; }
    saveConnection(ip, 'rokudev', pass);
    renderDetection(res);
    showReturnErrorKey('');
    if ($('return-gate')) $('return-gate').classList.add('hidden');
    await enterManagerScreen();
  } catch (e) {
    showReturnErrorKey('wizardConnectOffline'); toast(t('wizardConnectOffline'), 'err');
  } finally { if (btn) { btn.disabled = false; btn.textContent = t('returnConnectBtn'); } }
}

function showInitialScreen() {
  renderWizardSequence();
  const done = isOnboardingDone(localStorage);
  if (initialScreen({ done }) === 'return') showReturnGate();
  else openWizard({ reset: false });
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
  $('digest-pass').value = '';
  $('digest-user').value = state.digestUser;
  if ($('wiz-ip')) $('wiz-ip').value = state.ip;
  if ($('wiz-pass')) $('wiz-pass').value = '';
  if ($('ret-ip')) $('ret-ip').value = state.ip;
  if ($('ret-pass')) $('ret-pass').value = '';
  if ($('wizard-ver')) $('wizard-ver').textContent = 'v' + APP_VERSION;
  if ($('return-ver')) $('return-ver').textContent = 'v' + APP_VERSION;
  $('subnet-input').value = deriveSubnet(state.ip) || '';
  if ($('store-url')) $('store-url').value = state.store.url;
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
  renderWizardSequence();
  renderManagerHub();
  showInitialScreen();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('log-drawer').classList.add('collapsed'); });
}
function renderKeypadReady() { /* keypad e renderizado em renderStaticLists() */ }
init().catch((e) => { try { log('init: ' + (e.message || e), 'error'); } catch { /* ignore */ } });
