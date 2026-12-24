// payload.js - gera o app Roku com alvo derivado (kernels.json + target.env runtime) e valida o payload.
// Puro JS (fflate): roda em Electron/Android/WebView e testes Node. Nao contem firmware/dumps/chaves.
import { unzipSync, zipSync } from 'fflate';
import { asBytes, md5 } from './bytes.js';
import { V2_OFFSET_KEYS, isLegacyH536xIdentity, targetGhostlockVersion, h536xModelMetadataOk } from './kernels.js';

export const PAYLOAD_OFFSET_KEYS = [
  '_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rb_erase', 'current_chrooted',
  'rq_curr', 'rq_idle', 'task_fs', 'task_nsproxy', 'task_real_cred', 'task_cred', 'fs_root',
  'mnt_namespace_root', 'page_offset', 'task_size', 'thread_size',
];
export const PAYLOAD_V2_OFFSET_KEYS = V2_OFFSET_KEYS.slice();
export const PAYLOAD_ALL_OFFSET_KEYS = [...PAYLOAD_OFFSET_KEYS, ...PAYLOAD_V2_OFFSET_KEYS];

const HEX_RE = /^0x[0-9a-fA-F]{1,8}$/;
export function isHex32(v) { return typeof v === 'string' && HEX_RE.test(v.trim()); }
function targetModelIdList(target) {
  const raw = target?.model_ids ?? target?.modelIds;
  const parts = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(',') : []);
  const out = [];
  for (const x of parts) {
    const v = String(x ?? '').trim();
    if (v && !/^TODO$/i.test(v) && !['?', 'UNKNOWN', 'GENERIC', 'ROKU', 'TV'].includes(v.toUpperCase())) out.push(v);
  }
  return [...new Set(out)];
}
function targetModelList(target, key, alias) {
  const raw = target?.[key] ?? target?.[alias];
  const parts = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(/[,\s/]+/) : []);
  return [...new Set(parts.map((x) => String(x ?? '').trim()).filter((v) => v && !/^TODO$/i.test(v) && !['?', 'UNKNOWN', 'GENERIC'].includes(v.toUpperCase())))];
}
export function hex32Num(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v >>> 0;
  if (!isHex32(v)) return null;
  return parseInt(v.trim().slice(2), 16) >>> 0;
}
function isTodo(v) { return typeof v === 'string' && /TODO/i.test(v); }
function envClean(v) { return String(v ?? '').replace(/[\r\n]+/g, ' ').trim(); }

/**
 * Valida um alvo derivado antes de gerar/aplicar GhostLock.
 * Nunca autoriza campos TODO/ausentes, arch nao-ARM, faixas absurdas ou flags incoerentes.
 */
export function validateDerivedTarget(target) {
  const missing = [];
  if (!target || typeof target !== 'object') return { ok: false, missing: ['target'], errors: ['alvo ausente'] };
  const offsets = target.offsets || {};
  const glv = targetGhostlockVersion(target);
  const legacyId = target.id === 'h536x-15.0.4.5537';
  const legacy = isLegacyH536xIdentity(target);
  if (!glv) missing.push('ghostlock_version');
  if (legacyId && !legacy) missing.push('legacy_identity');
  const requiredKeys = glv === 1 ? PAYLOAD_OFFSET_KEYS : PAYLOAD_ALL_OFFSET_KEYS;
  for (const k of requiredKeys) {
    if (!isHex32(offsets[k])) missing.push(`offsets.${k}`);
  }
  for (const k of ['id', 'model', 'os', 'build', 'kernel', 'arch']) {
    if (!target[k] || isTodo(target[k])) missing.push(k);
  }
  if (!targetModelIdList(target).length) missing.push('model_ids');
  if (/^h536x/i.test(String(target.id || ''))) {
    const ids = targetModelIdList(target).map((x) => x.toUpperCase());
    const nums = targetModelList(target, 'model_numbers', 'modelNumbers').map((x) => x.toUpperCase());
    const names = targetModelList(target, 'model_names', 'modelNames').map((x) => x.toUpperCase());
    if (!h536xModelMetadataOk(target) || nums.some((x) => ['G000X', 'E450AC58R'].includes(x)) || names.some((x) => ['G000X', 'E450AC58R'].includes(x))) {
      missing.push('model_numbers/model_names');
    }
    if (ids.some((x) => ['G000X', 'E450AC58R'].includes(x))) missing.push('model_ids');
  }
  if (target.arch && !/arm/i.test(String(target.arch))) missing.push('arch');
  const sr = target.superroot || {};
  if (!isHex32(sr.grsec_block)) missing.push('superroot.grsec_block');
  if (!isHex32(sr.grsec_lock)) missing.push('superroot.grsec_lock');
  const flags = sr.flags && typeof sr.flags === 'object' ? sr.flags : {};
  if (!Object.keys(flags).length) missing.push('superroot.flags');
  for (const [k, v] of Object.entries(flags)) if (!isHex32(v)) missing.push(`superroot.flags.${k}`);
  if (!Array.isArray(sr.apply) || !sr.apply.length) missing.push('superroot.apply');
  if (Array.isArray(target._todos) && target._todos.length) missing.push('_todos');
  if (Array.isArray(target._todo) && target._todo.length) missing.push('_todo');

  const errors = [];
  if (glv && legacy && glv !== 1) errors.push('GhostLock v2 proibido no alvo legacy 15.0.4.5537');
  if (glv === 1 && !legacy) errors.push('GhostLock v1 e somente o legacy H536X 15.0.4.5537');
  if (glv === 2 && legacy) errors.push('GhostLock v2 proibido no alvo legacy 15.0.4.5537');
  const stampMode = String(target.stamp_mode ?? '').trim().toLowerCase();
  if (stampMode && stampMode !== 'classic' && stampMode !== 'v2') errors.push('stamp_mode invalido (use classic ou v2)');
  if (legacy && stampMode === 'v2') errors.push('stamp_mode=v2 proibido no alvo legacy 15.0.4.5537');
  if (legacy && glv === 1) {
    for (const k of PAYLOAD_V2_OFFSET_KEYS) {
      if (offsets[k] !== undefined && offsets[k] !== null && String(offsets[k]) !== 'TODO') errors.push(`campo v2 proibido no legacy 15.0.4: ${k}`);
    }
  }
  if (!missing.length) {
    const po = hex32Num(offsets.page_offset);
    const ts = hex32Num(offsets.task_size);
    const th = hex32Num(offsets.thread_size);
    const block = hex32Num(sr.grsec_block);
    const lock = hex32Num(sr.grsec_lock);
    if (!(po >= 0x40000000)) errors.push('page_offset invalido');
    if (!(ts > 0 && ts <= po)) errors.push('task_size invalido');
    if (!(th >= 0x1000 && th <= 0x10000 && (th & (th - 1)) === 0)) errors.push('thread_size invalido');
    const addrKeys = ['_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rb_erase', 'current_chrooted'];
    for (const k of addrKeys) {
      const a = hex32Num(offsets[k]);
      if (!(a >= po && a < 0xfff00000)) errors.push(`${k} fora da faixa de kernel`);
    }
    const smallKeys = ['rq_curr', 'rq_idle', 'task_fs', 'task_nsproxy', 'task_real_cred', 'task_cred', 'fs_root', 'mnt_namespace_root'];
    for (const k of smallKeys) {
      const a = hex32Num(offsets[k]);
      if (!(a > 0 && a < 0x2000)) errors.push(`${k} fora da faixa de struct`);
    }
    if (!(block >= po && block < 0xfff00000)) errors.push('grsec_block fora da faixa');
    if (!(lock >= po && lock < 0xfff00000)) errors.push('grsec_lock fora da faixa');
    if (isHex32(flags.grsec_lock) && hex32Num(flags.grsec_lock) !== null) {
      const computed = (block + hex32Num(flags.grsec_lock)) >>> 0;
      if (computed !== lock) errors.push('grsec_lock != grsec_block + flags.grsec_lock');
    }
    for (const [k, v] of Object.entries(flags)) {
      const n = hex32Num(v);
      if (n === null || n >= 0x100000) errors.push(`flag ${k} offset invalido`);
    }
    if (glv === 2) {
      for (const k of ['init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops']) {
        const a = hex32Num(offsets[k]);
        if (!(a >= po && a < 0xfff00000)) errors.push(`${k} fora da faixa de kernel`);
      }
      const gb = hex32Num(offsets.ghost_buf);
      if (!(gb >= po && gb < 0xfff00000)) errors.push('ghost_buf fora da faixa de kernel');
      else if (gb & 3) errors.push('ghost_buf desalinhado');
    }
  }
  const all = [...missing, ...errors];
  return {
    ok: all.length === 0,
    missing: all,
    errors,
    reason: all.length ? `alvo incompleto/invalido: ${all.slice(0, 12).join(', ')}` : '',
  };
}

function cleanTarget(target) {
  const copy = JSON.parse(JSON.stringify(target));
  for (const k of Object.keys(copy)) if (k.startsWith('_')) delete copy[k];
  return copy;
}

/** target.env consumido pelos binarios C runtime-config (target_config.h) e pelo manager/SSH. */
export function targetEnvFromTarget(target) {
  const v = validateDerivedTarget(target);
  if (!v.ok) throw new Error(v.reason);
  const sr = target.superroot || {};
  const offs = target.offsets || {};
  const glv = targetGhostlockVersion(target);
  const lines = [
    'format=1',
    `id=${envClean(target.id)}`,
    `ghostlock_version=${glv}`,
  ];
  if (glv === 2) lines.push(`stamp_mode=${String(target.stamp_mode || 'v2').trim().toLowerCase()}`);
  lines.push(
    `model=${envClean(target.model)}`,
    `model_ids=${targetModelIdList(target).map(envClean).join(',')}`,
    `model_numbers=${targetModelList(target, 'model_numbers', 'modelNumbers').map(envClean).join(',')}`,
    `model_names=${targetModelList(target, 'model_names', 'modelNames').map(envClean).join(',')}`,
    `hw_models=${targetModelList(target, 'hw_models', 'hwModels').map(envClean).join(',')}`,
    `os=${envClean(target.os)}`,
    `build=${envClean(target.build)}`,
    `build_suffix=${envClean(target.build_suffix || String(target.build).split('.').slice(1).join('.'))}`,
    `kernel=${envClean(target.kernel)}`,
    `arch=${envClean(target.arch)}`,
    'supported=1',
    `lock_optional=${sr.lock_optional ? 1 : 0}`,
    `lock=${envClean(sr.grsec_lock)}`,
    `grsec_block=${envClean(sr.grsec_block)}`,
    `grsec_lock=${envClean(sr.grsec_lock)}`,
  );
  const offsetKeys = glv === 1 ? PAYLOAD_OFFSET_KEYS : PAYLOAD_ALL_OFFSET_KEYS;
  for (const k of offsetKeys) lines.push(`${k}=${envClean(offs[k])}`);
  lines.push(`apply=${(sr.apply || []).map(envClean).join(',')}`);
  lines.push(`left_enabled=${(sr.left_enabled || []).map(envClean).join(',')}`);
  const flags = Object.entries(sr.flags || {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, off] of flags) lines.push(`flag.${envClean(name)}=${envClean(off)}`);
  return lines.join('\n') + '\n';
}

/** Parser JS do target.env (para testes/diagnostico; mesma semantica do C). */
export function parseTargetEnv(text) {
  const out = { offsets: {}, flags: {}, apply: [], left_enabled: [] };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (PAYLOAD_ALL_OFFSET_KEYS.includes(k)) out.offsets[k] = v;
    else if (k.startsWith('flag.')) out.flags[k.slice(5)] = v;
    else if (k.startsWith('flags.')) out.flags[k.slice(6)] = v;
    else if (k === 'apply') out.apply = v ? v.split(',').map((s) => s.trim()).filter(Boolean) : [];
    else if (k === 'left_enabled') out.left_enabled = v ? v.split(',').map((s) => s.trim()).filter(Boolean) : [];
    else out[k] = v;
  }
  return out;
}

/** Copia do kernels.json com o alvo derivado em primeiro lugar (e substituindo mesmo id/os+build). */
export function kernelsDocWithTarget(baseDoc, target, { date = new Date().toISOString().slice(0, 10) } = {}) {
  const v = validateDerivedTarget(target);
  if (!v.ok) throw new Error(v.reason);
  const clean = cleanTarget(target);
  const base = baseDoc && Array.isArray(baseDoc.targets) ? JSON.parse(JSON.stringify(baseDoc)) : { schema: 1, updated: date, targets: [] };
  const rest = (base.targets || []).filter((t) => !(t && (t.id === clean.id || (t.os === clean.os && t.build === clean.build))));
  return { schema: 1, updated: date, targets: [clean, ...rest] };
}

function isExecZipPath(rel) {
  if (!rel.startsWith('bin/')) return false;
  const name = rel.slice(4);
  if (name.includes('/')) return false;
  return !name.includes('.') || name.endsWith('.sh');
}

/**
 * Gera em memoria um miragem-roku.zip com o alvo novo:
 * bin/kernels.json (app Roku casa kernel/build/OS), bin/target.env (C runtime-config),
 * bin/target.json (diagnostico) e config.json com autoApplyRoot=true.
 */
export function buildPatchedAppZip({ baseZipBytes, target, kernelsDoc = null, autoApplyRoot = true, date = new Date().toISOString().slice(0, 10) } = {}) {
  const v = validateDerivedTarget(target);
  if (!v.ok) throw new Error(v.reason);
  if (!baseZipBytes || !baseZipBytes.length) throw new Error('zip base miragem-roku ausente');
  const filesIn = unzipSync(asBytes(baseZipBytes));
  const outDoc = kernelsDocWithTarget(kernelsDoc, target, { date });
  const envText = targetEnvFromTarget(target);
  const clean = cleanTarget(target);
  const setFile = (name, text) => { filesIn[name] = new TextEncoder().encode(text); };
  setFile('bin/kernels.json', JSON.stringify(outDoc, null, 2) + '\n');
  setFile('bin/target.env', envText);
  setFile('bin/target.json', JSON.stringify(clean, null, 2) + '\n');
  let cfg = {};
  try { if (filesIn['config.json']) cfg = JSON.parse(new TextDecoder().decode(filesIn['config.json'])) || {}; } catch { cfg = {}; }
  if (autoApplyRoot) cfg.autoApplyRoot = true;
  cfg.targetId = clean.id;
  setFile('config.json', JSON.stringify(cfg, null, 2) + '\n');
  const zippable = {};
  for (const name of Object.keys(filesIn).sort()) {
    const mode = isExecZipPath(name) ? 0o755 : 0o644;
    const data = filesIn[name];
    if (!data || typeof data.length !== 'number') continue;
    zippable[name] = [data, { os: 3, attrs: (0o100000 | mode) << 16, mtime: new Date(date + 'T00:00:00Z') }];
  }
  const zipBytes = zipSync(zippable, { level: 6 });
  return {
    zipBytes, envText, kernelsDoc: outDoc, target: clean,
    config: cfg,
    changed: ['bin/kernels.json', 'bin/target.env', 'bin/target.json', 'config.json'],
    size: zipBytes.length, md5: md5(zipBytes),
  };
}

/** Sanitiza test-result/logs: remove tokens/senhas/serial-like keys, IP/MAC em texto. */
export function sanitizeTestResult(result) {
  const scrub = (v, key = '') => {
    if (/^(token|password|pass|secret|serial|serialNumber|deviceId|host|hostname|mac|authorization)$/i.test(key)) return undefined;
    if (Array.isArray(v)) return v.map((x) => scrub(x, key)).filter((x) => x !== undefined);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        const x = scrub(val, k);
        if (x !== undefined) out[k] = x;
      }
      return out;
    }
    if (typeof v === 'string') {
      let out = v
        .replace(/github_pat_[A-Za-z0-9_]+/g, '[REDACTED_TOKEN]')
        .replace(/\bgh[pousr]_[A-Za-z0-9_]{10,}\b/g, '[REDACTED_TOKEN]')
        .replace(/\b([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b/g, '<mac>')
        .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip-tv>');
      if (/^(log|logs|lines)$/i.test(key)) out = out.replace(/\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{10,20}\b/g, '<serial>');
      return out;
    }
    return v;
  };
  return scrub(result);
}

export function testResultJson(result) {
  return JSON.stringify(sanitizeTestResult(result), null, 2) + '\n';
}

export function buildTestResultMarkdown(result, { repo = 'teogabrielofc/miragem' } = {}) {
  const r = sanitizeTestResult(result) || {};
  const tg = r.target || {};
  const offs = tg.offsets || {};
  const sr = tg.superroot || {};
  const checks = r.checks || {};
  const lines = [];
  lines.push(`# Teste de TV — ${tg.model || '?'} · kernel ${tg.kernel || '?'}`);
  lines.push('');
  lines.push(`- **Resultado:** ${r.result || '?'}`);
  lines.push(`- **Miragem Studio:** v${r.studioVersion || '?'} (app Roku v${r.appVersion || '?'})`);
  lines.push(`- **TV:** ${r.device?.model || tg.model || '?'} · OS ${r.device?.os || tg.os || '?'} · build ${r.device?.build || tg.build || '?'}`);
  lines.push(`- **Alvo:** ${tg.id || '?'} · kernel ${tg.kernel || '?'} · arch ${tg.arch || '?'} · build ${tg.build || '?'}`);
  lines.push(`- **Payload:** ${r.payload?.name || '?'} · ${r.payload?.size || 0} B · md5 ${r.payload?.md5 || '?'}`);
  lines.push(`- **Root/Manager:** ${String(!!checks.root)}/${String(!!checks.manager)} · **Superroot:** ${String(!!checks.superroot)} · **SSH:** ${String(!!checks.ssh)}`);
  if (r.failure) lines.push(`- **Falha:** ${r.failure}`);
  lines.push('');
  lines.push('## Offsets derivados');
  lines.push('| Campo | Valor |');
  lines.push('|---|---|');
  for (const [k, v] of Object.entries(offs)) lines.push(`| ${k} | ${v} |`);
  lines.push('');
  lines.push('## Superroot/grsec');
  lines.push(`- grsec_block: ${sr.grsec_block || '?'} · grsec_lock: ${sr.grsec_lock || '?'} · flags: ${Object.keys(sr.flags || {}).length}`);
  lines.push(`- apply: ${(sr.apply || []).join(', ')}`);
  lines.push('');
  lines.push('## Fases');
  for (const p of (r.phases || [])) lines.push(`- ${p.at || ''} ${p.name || ''}: ${p.ok === undefined ? '' : (p.ok ? 'OK' : 'FALHOU')} ${p.note || ''}`);
  lines.push('');
  if ((r.log || []).length) {
    lines.push('## Log (redigido)');
    lines.push('```');
    for (const l of r.log.slice(-80)) lines.push(String(l));
    lines.push('```');
    lines.push('');
  }
  lines.push('> Aviso: GhostLock pode causar panic/reboot se o offset derivado estiver errado. O Studio nunca faz flash/MTD write/update/reboot; root/superroot são por sessão.');
  lines.push(`> Relatório gerado para ${repo}; sem firmware/dumps/senha/token/serial.`);
  return lines.join('\n');
}

export function buildTestResultIssueUrl(result, { repo = 'teogabrielofc/miragem', labels = ['teste-de-tv', 'kernel-port'], bodyLimit = 6000 } = {}) {
  const tg = result?.target || {};
  const title = `[Teste de TV] ${tg.model || '?'} · ${tg.kernel || '?'} · ${tg.build || '?'} — ${result?.result || '?'}`;
  const body = buildTestResultMarkdown(result, { repo });
  const truncated = body.length > bodyLimit;
  const bodyCut = truncated ? body.slice(0, bodyLimit) + '\n\n_(corpo truncado)_' : body;
  const url = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(bodyCut)}&labels=${encodeURIComponent(labels.join(','))}`;
  return { title, body, truncated, prefilledUrl: url, repo, labels };
}
