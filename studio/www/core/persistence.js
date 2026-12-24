// persistence.js - root persistente V2: deteccao de capacidade por mecanismo
// (nao por modelo), validacao estrita de target derivado e acoes via manager/TV.
import { unzipSync } from 'fflate';
import { asBytes, base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from './bytes.js';
import { parseTargetEnv, PAYLOAD_OFFSET_KEYS, PAYLOAD_V2_OFFSET_KEYS, validateDerivedTarget, targetEnvFromTarget } from './payload.js';
import { isLegacyH536xIdentity, targetGhostlockVersion, modelTokens, deviceModelIds, targetModelIds, modelMatchesTarget, h536xModelMetadataOk } from './kernels.js';
import { getPersistence, managerTweaksRun } from './manager.js';

export const PERSIST_SCRIPT_PATH = 'data/root_persist_tv.sh';
export const PERSIST_SCRIPT_FALLBACK = 'data/root_persist_boot.sh';
export const PERSIST_STATES = ['validated', 'experimental', 'needs_port', 'unsupported'];
export const PERSIST_ACTIONS = ['status', 'stage', 'enable', 'disable'];

const HEX32 = /^0x[0-9a-fA-F]{1,8}$/;
const hx = (v) => typeof v === 'string' && HEX32.test(v.trim());
const num = (v) => (hx(v) ? parseInt(v.trim().slice(2), 16) >>> 0 : null);
const truthy = (v) => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v ?? ''));

function buildMatches(buildInfo, build, suffix) {
  const bi = String(buildInfo || '');
  if (!bi) return true;
  const s = String(suffix || (build ? String(build).split('.').pop() : '')).trim();
  if (s && bi.includes(s)) return true;
  if (build && bi.includes(String(build).trim())) return true;
  return false;
}

/** Valida target.env derivado contra kernel/build/modelo reais da TV (regras do payload.js). */
export function validateTargetEnvForDevice(envText, { kernel = '', buildInfo = '', model = '', modelNumber = '', modelName = '', modelDisplayName = '', hw = '' } = {}) {
  const raw = String(envText || '');
  const errors = [];
  if (!raw.trim()) return { ok: false, errors: ['target.env vazio'], missing: ['target.env'], id: '' };
  if (/TODO/i.test(raw)) errors.push('target.env contem TODO');
  const env = parseTargetEnv(raw);
  const missing = [];
  if (env.format !== '1') missing.push('format');
  if (String(env.supported) !== '1') missing.push('supported');
  if (!env.arch || !/arm/i.test(String(env.arch))) missing.push('arch');
  if (!env.kernel) missing.push('kernel');
  if (kernel && env.kernel && String(env.kernel) !== String(kernel)) errors.push(`kernel divergente: ${env.kernel} != ${kernel}`);
  if (!buildMatches(buildInfo, env.build, env.build_suffix)) errors.push(`build divergente: ${env.build_suffix || env.build || '?'}`);
  const envModelIds = modelTokens(env.model_ids || env.modelIds || '');
  const envModelNumbers = modelTokens(env.model_numbers || '');
  const envModelNames = modelTokens(env.model_names || '');
  if (!envModelIds.length) missing.push('model_ids');
  if (/^h536x/i.test(String(env.id || ''))) {
    const bad = [...envModelIds, ...envModelNumbers, ...envModelNames].some((id) => id === 'G000X' || id === 'E450AC58R');
    const metaTarget = { model_ids: envModelIds, model_numbers: envModelNumbers, model_names: envModelNames };
    if (bad || !h536xModelMetadataOk(metaTarget)) {
      errors.push('modelo/model_ids incompativel com alvo H536X (exige model_numbers=H536X + model_names=PTV24G5YR2CP; G000X/E450AC58R proibidos; H000X sozinho nao valida)');
    }
  }
  const devInfo = { model, hw, modelNumber, modelName, modelDisplayName };
  const devModelIds = deviceModelIds(devInfo);
  if (devModelIds.length) {
    const targetForModel = { model_ids: envModelIds, model_numbers: envModelNumbers, model_names: envModelNames };
    if (!modelMatchesTarget(devInfo, targetForModel)) {
      errors.push(`modelo/hardware divergente: TV=${devModelIds.join('/')} vs alvo=${[...envModelNumbers, ...envModelNames, ...envModelIds].join('/')}`);
    }
  }
  if (!env.apply || !env.apply.length) missing.push('apply');
  if (!Object.keys(env.flags || {}).length) missing.push('superroot.flags');
  const envTarget = {
    id: env.id || '', build: env.build || '', build_suffix: env.build_suffix || '',
    kernel: env.kernel || '', ghostlock_version: env.ghostlock_version,
  };
  const legacy = isLegacyH536xIdentity(envTarget);
  const glv = targetGhostlockVersion(envTarget);
  if (env.id === 'h536x-15.0.4.5537' && !legacy) errors.push('id legacy 15.0.4 com kernel/build divergente');
  const envStampMode = String(env.stamp_mode ?? '').trim().toLowerCase();
  if (envStampMode && envStampMode !== 'classic' && envStampMode !== 'v2') errors.push('stamp_mode invalido (use classic ou v2)');
  if (legacy && envStampMode === 'v2') errors.push('stamp_mode=v2 proibido no alvo legacy 15.0.4.5537');
  if (!glv) missing.push('ghostlock_version');
  if (legacy) {
    if (glv && glv !== 1) errors.push('GhostLock v2 proibido no alvo legacy 15.0.4.5537');
    for (const k of PAYLOAD_V2_OFFSET_KEYS) {
      if (env.offsets?.[k] !== undefined && String(env.offsets[k]) !== '') errors.push(`campo v2 proibido no legacy 15.0.4: ${k}`);
    }
  } else if (glv === 1) {
    errors.push('GhostLock v1 e somente o legacy H536X 15.0.4.5537');
  } else if (glv === 2) {
    for (const k of PAYLOAD_V2_OFFSET_KEYS) if (!hx(env.offsets?.[k])) missing.push(`offsets.${k}`);
  }
  const reqKeys = glv === 1 ? PAYLOAD_OFFSET_KEYS : [...PAYLOAD_OFFSET_KEYS, ...PAYLOAD_V2_OFFSET_KEYS];
  for (const k of reqKeys) if (!hx(env.offsets?.[k])) missing.push(`offsets.${k}`);
  if (!hx(env.grsec_block)) missing.push('superroot.grsec_block');
  if (!hx(env.grsec_lock)) missing.push('superroot.grsec_lock');
  for (const [k, v] of Object.entries(env.flags || {})) if (!hx(v)) missing.push(`superroot.flags.${k}`);
  if (!env.id) missing.push('id');
  if (!missing.length && !errors.length) {
    const po = num(env.offsets.page_offset), ts = num(env.offsets.task_size), th = num(env.offsets.thread_size);
    const block = num(env.grsec_block), lock = num(env.grsec_lock);
    if (!(po >= 0x40000000)) errors.push('page_offset invalido');
    if (!(ts > 0 && ts <= po)) errors.push('task_size invalido');
    if (!(th >= 0x1000 && th <= 0x10000 && (th & (th - 1)) === 0)) errors.push('thread_size invalido');
    for (const k of ['_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rb_erase', 'current_chrooted']) {
      const v = num(env.offsets[k]);
      if (!(v >= po && v < 0xfff00000)) errors.push(`${k} fora da faixa de kernel`);
    }
    for (const k of ['rq_curr', 'rq_idle', 'task_fs', 'task_nsproxy', 'task_real_cred', 'task_cred', 'fs_root', 'mnt_namespace_root']) {
      const v = num(env.offsets[k]);
      if (!(v > 0 && v < 0x2000)) errors.push(`${k} fora da faixa de struct`);
    }
    if (!(block >= po && block < 0xfff00000)) errors.push('grsec_block fora da faixa');
    if (!(lock >= po && lock < 0xfff00000)) errors.push('grsec_lock fora da faixa');
    const fl = num(env.flags?.['grsec_lock']);
    if (fl === null) errors.push('flag.grsec_lock ausente/invalida');
    else if (((block + fl) >>> 0) !== lock) errors.push('grsec_lock != grsec_block + flag.grsec_lock');
    for (const [k, v] of Object.entries(env.flags || {})) {
      const n = num(v);
      if (n === null || n >= 0x100000) errors.push(`flag ${k} fora da faixa`);
    }
    if (glv === 2) {
      for (const k of ['ghost_buf', 'init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops']) {
        const v = num(env.offsets[k]);
        if (!(v >= po && v < 0xfff00000)) errors.push(`${k} fora da faixa de kernel`);
        if (k === 'ghost_buf' && v !== null && (v & 3)) errors.push('ghost_buf desalinhado');
      }
    }
  }
  const all = [...new Set([...missing, ...errors])];
  return { ok: all.length === 0, missing: all, errors, reason: all.slice(0, 8).join(', '), id: env.id || '', env };
}

function derivedMatchesDevice(target, { kernel, buildInfo, model = '', modelNumber = '', modelName = '', modelDisplayName = '', hw = '' }) {
  if (!target) return false;
  const v = validateDerivedTarget(target);
  if (!v.ok) return false;
  if (kernel && target.kernel && String(target.kernel) !== String(kernel)) return false;
  if (!buildMatches(buildInfo, target.build, target.build_suffix)) return false;
  const devInfo = { model, hw, modelNumber, modelName, modelDisplayName };
  const devIds = deviceModelIds(devInfo);
  if (devIds.length && !modelMatchesTarget(devInfo, target)) return false;
  return targetModelIds(target).length > 0;
}

function mechanismFromRaw(raw = {}) {
  if (raw.mechanism_present !== undefined) return truthy(raw.mechanism_present);
  const cap = raw.capability || {};
  if (cap.mechanism_present !== undefined) return truthy(cap.mechanism_present);
  const c = raw.checks || {};
  if (Object.keys(c).length) {
    return ['s20', 's20_hook', 's20_alloc', 'nvram_rw', 'nvram_yaffs', 'busybox', 'busybox_setsid', 'su_app'].every((k) => truthy(c[k]));
  }
  return false;
}

/** Avalia capacidade de persistencia: validated | experimental | needs_port | unsupported. */
export function evaluatePersistenceCapability(raw = {}, { derivedTarget = null, root = null } = {}) {
  const cap = raw.capability || raw || {};
  const kernel = String(raw.kernel || cap.kernel || raw.kernelRelease || raw.summary?.kernel || '');
  const buildInfo = String(raw.build_info || cap.build_info || raw.buildInfo || raw.firmware || '');
  const device = {
    model: raw.model || raw.summary?.model || '',
    hw: raw.hw || raw.hardware || raw.hardwareId || raw.summary?.hw || '',
    modelNumber: raw.modelNumber || raw.model_number || raw.summary?.modelNumber || '',
    modelName: raw.modelName || raw.model_name || raw.summary?.modelName || '',
    modelDisplayName: raw.modelDisplayName || raw.modelDisplay || '',
  };
  const mechanismPresent = mechanismFromRaw(raw);
  const legacyModel = { id: 'h536x-15.0.4.5537', model_ids: ['H536X', 'PTV24G5YR2CP'], model_numbers: ['H536X'], model_names: ['PTV24G5YR2CP'] };
  const rawDevIds = deviceModelIds(device);
  const legacyModelOk = !rawDevIds.length || modelMatchesTarget(device, legacyModel);
  const rawValidated = raw.target_validated !== undefined
    ? truthy(raw.target_validated)
    : (cap.target_validated !== undefined ? truthy(cap.target_validated) : (kernel === '4.9.118' && /04E05537A/.test(buildInfo)));
  const targetValidated = rawValidated && legacyModelOk;
  let payloadAvailable = false;
  let payloadSource = 'none';
  let targetId = String(raw.target_id || cap.target_id || '');
  let envValid = null;

  if (targetValidated) {
    payloadAvailable = true;
    payloadSource = 'validated-h536x-legacy';
    if (!targetId) targetId = 'h536x-15.0.4.5537';
  } else if (derivedTarget && derivedMatchesDevice(derivedTarget, { kernel, buildInfo, ...device })) {
    payloadAvailable = true;
    payloadSource = 'derived-target';
    targetId = String(derivedTarget.id || targetId);
  } else if (typeof raw.target_env === 'string' && raw.target_env.trim()) {
    envValid = validateTargetEnvForDevice(raw.target_env, { kernel, buildInfo, ...device });
    if (envValid.ok) { payloadAvailable = true; payloadSource = 'runtime-target.env'; targetId = envValid.id || targetId; }
  } else if (raw.state === 'experimental' && truthy(raw.payload_available)) {
    // saida confiavel do script TV (ja validou target.env/target.json)
    payloadAvailable = true;
    payloadSource = raw.target_source || raw.capability?.payload_source || 'runtime-target.env';
  } else if (raw.state === 'validated' && truthy(raw.payload_available)) {
    payloadAvailable = true;
    payloadSource = raw.target_source || 'validated-h536x-legacy';
  }

  let state;
  if (!mechanismPresent) state = 'unsupported';
  else if (targetValidated) state = 'validated';
  else if (payloadAvailable) state = 'experimental';
  else state = 'needs_port';

  const rootOk = root === null || root === undefined ? raw.root !== false : !!root;
  const canEnable = !!rootOk && (state === 'validated' || state === 'experimental');
  let reasonKey = '';
  if (state === 'unsupported') reasonKey = 'persistReasonUnsupported';
  else if (state === 'needs_port') reasonKey = 'persistReasonNeedsPort';
  else if (state === 'experimental') reasonKey = 'persistReasonExperimental';
  else if (state === 'validated') reasonKey = 'persistReasonValidated';
  if (!rootOk && state !== 'unsupported' && state !== 'needs_port') reasonKey = 'persistReasonNeedRoot';

  return {
    state,
    mechanismPresent,
    targetValidated,
    payloadAvailable,
    payloadSource,
    targetId,
    canEnable,
    requiresExperimentalConfirm: state === 'experimental',
    kernel,
    buildInfo,
    initScript: String(raw.init_script || cap.init_script || ''),
    hookPath: String(raw.hook_path || cap.hook_path || ''),
    reasonKey,
    reason: String(raw.reason || cap.reason || '') || (envValid && !envValid.ok ? envValid.reason : ''),
    checks: raw.checks || {},
    persistState: String(raw.persist_state || raw.persistState || 'not_installed'),
    hook: String(raw.hook || 'disabled'),
    enabledFile: truthy(raw.enabled_file),
    attempts: Number(raw.attempts || 0) || 0,
    staged: truthy(raw.staged),
    manifestOk: raw.manifest_ok === undefined ? null : truthy(raw.manifest_ok),
    files: Number(raw.files || 0) || 0,
    mode: String(raw.mode || (state === 'validated' ? 'validated' : state === 'experimental' ? 'experimental' : '')),
    privacy: raw.privacy || null,
    raw,
  };
}

/** Extrai data/root_persist_tv.sh do ZIP embutido do app (para acoes via /api/tweaks/run). */
export function extractRootPersistScriptFromZip(zipBytes) {
  const raw = zipBytes && zipBytes.base64 ? base64ToBytes(zipBytes.base64) : asBytes(zipBytes);
  const files = unzipSync(raw);
  const entry = files[PERSIST_SCRIPT_PATH] || files[PERSIST_SCRIPT_FALLBACK];
  if (!entry) throw new Error('script de persistencia ausente no ZIP do app');
  return utf8Decode(entry);
}

/** Monta o script base64 para POST /api/tweaks/run (env + acao + script TV). */
export function buildPersistenceTweaksScript(scriptText, { action = 'status', allowExperimental = false, pkgZip = '/nvram/incoming/dev.zip' } = {}) {
  const pre = [];
  pre.push(`MIRAGEM_RP_ACTION=${action}`);
  pre.push(`export MIRAGEM_RP_ACTION`);
  if (pkgZip) { pre.push(`MIRAGEM_RP_PKG_ZIP=${pkgZip}`); pre.push('export MIRAGEM_RP_PKG_ZIP'); }
  if (allowExperimental) { pre.push('MIRAGEM_RP_ALLOW_EXPERIMENTAL=1'); pre.push('export MIRAGEM_RP_ALLOW_EXPERIMENTAL'); }
  const full = pre.join('\n') + '\n' + String(scriptText || '');
  return bytesToBase64(utf8Encode(full));
}

/** Interpreta o JSON de /api/tweaks/run (output pode conter o JSON do script). */
export function parseTweaksRunResponse(bodyOrJson) {
  let outer = bodyOrJson;
  if (typeof bodyOrJson === 'string') { try { outer = JSON.parse(bodyOrJson); } catch { outer = null; } }
  if (!outer || typeof outer !== 'object') return { ok: false, inner: null, error: 'JSON invalido do manager' };
  const out = outer.output ? String(outer.output) : '';
  let inner = null;
  if (out) { try { inner = JSON.parse(out.trim()); } catch { inner = null; } }
  if (!inner) inner = outer;
  const ok = !!outer.ok && outer.ok !== false && (inner?.ok !== false);
  const error = (!ok && (inner?.error || outer.msg || outer.error || out.slice(0, 200))) || '';
  return { ok, inner, outer, error };
}

export function persistenceStateLabelKey(state) {
  return { enabled: 'rpStateEnabled', disabled: 'rpStateDisabled', partial: 'rpStatePartial', foreign: 'rpStateForeign', not_installed: 'rpStateNotInstalled' }[state] || 'rpStateNotInstalled';
}
export function persistenceCapabilityLabelKey(state) {
  return { validated: 'rpCapValidated', experimental: 'rpCapExperimental', needs_port: 'rpCapNeedsPort', unsupported: 'rpCapUnsupported' }[state] || 'rpCapUnsupported';
}

export function capabilityFromTweaksInner(inner, opts = {}) {
  return evaluatePersistenceCapability(inner || {}, opts);
}

let cachedScript = '';
/** Le o ZIP embutido do app e extrai data/root_persist_tv.sh (cache em memoria). */
export async function readPersistenceScript(transport) {
  if (cachedScript) return cachedScript;
  const res = await transport.readResource('miragem-roku.zip');
  if (!res || !res.base64) throw new Error('ZIP embutido miragem-roku.zip ausente');
  cachedScript = extractRootPersistScriptFromZip(base64ToBytes(res.base64));
  return cachedScript;
}

/** Roda acao do script V2 via /api/tweaks/run (manager root). */
export async function runPersistenceAction(transport, host, {
  action = 'status', scriptText = '', allowExperimental = false, pkgZip = '/nvram/incoming/dev.zip', port = 8090, timeoutMs = 60000,
} = {}) {
  if (!scriptText) return { ok: false, error: 'script de persistencia ausente' };
  const isStatus = action === 'status';
  const id = isStatus ? 'rootpersist-status' : 'rootpersist';
  const kind = action === 'enable' ? 'install' : 'restore';
  const scriptB64 = buildPersistenceTweaksScript(scriptText, { action, allowExperimental: !!allowExperimental, pkgZip });
  const r = await managerTweaksRun(transport, host, { id, kind, scriptB64, port, timeoutMs });
  if (!r.ok && !r.text) return { ok: false, error: r.error || 'manager offline', status: r.status || 0 };
  const parsed = parseTweaksRunResponse(r.json || r.text || '');
  const inner = parsed.inner;
  if (!parsed.ok || !inner || inner.ok === false) {
    return { ok: false, error: parsed.error || inner?.error || r.error || 'falha no script de persistencia', inner, outer: parsed.outer, status: r.status || 0 };
  }
  return { ok: true, inner, outer: parsed.outer, status: r.status || 0 };
}

/** Status real de persistencia: GET /api/persistence (novo) ou script via tweaks (compat). */
export async function getPersistenceStatus(transport, host, {
  port = 8090, timeoutMs = 4500, scriptText = '', derivedTarget = null, root = null, pkgZip = '/nvram/incoming/dev.zip',
} = {}) {
  let ep = await getPersistence(transport, host, { port, timeoutMs });
  if (ep.ok && ep.data) {
    const cap = evaluatePersistenceCapability(ep.data, { derivedTarget, root });
    return { ok: true, source: 'endpoint', capability: cap, raw: ep.data };
  }
  if (scriptText) {
    const run = await runPersistenceAction(transport, host, { action: 'status', scriptText, pkgZip, port, timeoutMs: 15000 });
    if (run.ok && run.inner) {
      const cap = evaluatePersistenceCapability(run.inner, { derivedTarget, root });
      return { ok: true, source: 'tweaks', capability: cap, raw: run.inner };
    }
    return { ok: false, source: 'tweaks', error: run.error || 'falha ao consultar persistencia', capability: evaluatePersistenceCapability({}, { derivedTarget, root }) };
  }
  return { ok: false, source: 'none', error: ep.error || `HTTP ${ep.status || '?'}`, capability: evaluatePersistenceCapability({}, { derivedTarget, root }) };
}
