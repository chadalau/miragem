// kernels.js - /proc/kallsyms, selecao/validacao de alvos (kernels.json) e rascunho de kernels.draft.json.
// Puro JS: roda no Electron, WebView Android e testes Node.
import { formatBytes } from './bytes.js';
import { t } from './i18n.js';
import { makeTargetEntry } from './kernel_engine.js';

export const OFFSET_KEYS = [
  '_stext', 'init_cred', 'tcp_wmem_data', '__per_cpu_offset', 'runqueues', 'rb_erase', 'current_chrooted',
  'rq_curr', 'rq_idle', 'task_fs', 'task_nsproxy', 'task_real_cred', 'task_cred', 'fs_root',
  'mnt_namespace_root', 'page_offset', 'task_size', 'thread_size',
];
export const V2_OFFSET_KEYS = ['ghost_buf', 'init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops'];
export const ALL_OFFSET_KEYS = [...OFFSET_KEYS, ...V2_OFFSET_KEYS];

export function isLegacyH536xIdentity(target) {
  return !!(target && target.id === 'h536x-15.0.4.5537' &&
    String(target.kernel || '') === '4.9.118' &&
    String(target.build || '').includes('04E05537A'));
}
export function targetGhostlockVersion(target) {
  const v = Number(target?.ghostlock_version);
  return v === 1 || v === 2 ? v : 0;
}
export function offsetKeysForTarget(target) {
  return targetGhostlockVersion(target) === 1 ? OFFSET_KEYS : ALL_OFFSET_KEYS;
}
export function ghostlockMetadataErrors(target) {
  const errors = [];
  const ver = targetGhostlockVersion(target);
  const legacy = isLegacyH536xIdentity(target);
  if (!ver) errors.push('ghostlock_version ausente/invalido (use 1 legacy 15.0.4 ou 2)');
  if (target && target.id === 'h536x-15.0.4.5537' && !legacy) errors.push('id legacy 15.0.4 com kernel/build divergente');
  if (legacy) {
    if (ver && ver !== 1) errors.push('GhostLock v2 proibido no alvo legacy 15.0.4.5537');
    for (const k of V2_OFFSET_KEYS) {
      const v = target?.offsets?.[k];
      if (v !== undefined && v !== null && v !== '' && String(v) !== 'TODO') errors.push(`campo v2 proibido no legacy 15.0.4: ${k}`);
    }
  } else if (ver === 1) {
    errors.push('GhostLock v1 e somente o legacy H536X 15.0.4.5537');
  } else if (ver === 2) {
    for (const k of V2_OFFSET_KEYS) {
      const v = target?.offsets?.[k];
      if (v === undefined || v === null || v === '' || String(v) === 'TODO') errors.push(`campo v2 ausente: ${k}`);
    }
  }
  return errors;
}

export const SYMBOL_MAP = {
  _stext: ['_stext', 'stext'],
  init_cred: ['init_cred'],
  tcp_wmem_data: ['tcp_wmem_data', 'tcp_wmem'],
  __per_cpu_offset: ['__per_cpu_offset'],
  runqueues: ['runqueues'],
  rb_erase: ['rb_erase'],
  current_chrooted: ['current_chrooted'],
};

export const SYMBOL_KEYS = Object.keys(SYMBOL_MAP);
export const STRUCT_OFFSET_KEYS = OFFSET_KEYS.filter((k) => !SYMBOL_KEYS.includes(k));

const DEFAULT_SUPERROOT_APPLY = [
  'chroot_caps', 'chroot_deny_mount', 'chroot_deny_sysctl', 'chroot_deny_chmod', 'chroot_deny_chroot',
  'chroot_deny_mknod', 'chroot_deny_unix', 'chroot_deny_shmat', 'chroot_enforce_chdir',
  'chroot_restrict_nice', 'chroot_deny_bad_rename', 'chroot_findtask',
];
const DEFAULT_SUPERROOT_LEFT = ['chroot_deny_fchdir', 'chroot_deny_pivot', 'tpe', 'tpe_restrict_all', 'grsec_lock'];

export function hex32(n) {
  return '0x' + ((Number(n) >>> 0).toString(16).padStart(8, '0'));
}

/**
 * Parseia /proc/kallsyms (ou System.map/nm no mesmo formato).
 * @returns {{symbols: Map<string,{addr:number,type:string,name:string}>, all: Map<string, number>, count:number, zeroCount:number}}
 */
export function parseKallsyms(text) {
  const symbols = new Map();
  let count = 0, zeroCount = 0;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([0-9a-fA-F]{4,16})\s+([A-Za-z?])\s+(\S+)/.exec(line);
    if (!m) continue;
    let addr = parseInt(m[1], 16);
    if (!Number.isFinite(addr)) continue;
    count++;
    if (addr === 0) zeroCount++;
    // simbolos de modulo vem como "name\t[module]" - o regex pega so o primeiro token
    if (!symbols.has(m[3]) || addr !== 0) symbols.set(m[3], { addr: addr >>> 0, type: m[2], name: m[3] });
  }
  const all = new Map();
  for (const [name, info] of symbols) all.set(name, info.addr);
  return { symbols, all, count, zeroCount };
}

/** Encontra simbolos do exploit num mapa nome->endereco (ou parseKallsyms().symbols). */
export function findExploitSymbols(symbolMap) {
  let get = null;
  if (symbolMap instanceof Map) get = (n) => {
    const v = symbolMap.get(n);
    if (v && typeof v === 'object') return v.addr;
    return typeof v === 'number' ? v : undefined;
  };
  else if (symbolMap && typeof symbolMap === 'object') get = (n) => (typeof symbolMap[n] === 'number' ? symbolMap[n] : undefined);
  const found = {};
  const missing = [];
  for (const [key, names] of Object.entries(SYMBOL_MAP)) {
    let hit = null;
    for (const n of names) {
      const a = get(n);
      if (typeof a === 'number' && a > 0) { hit = { name: n, addr: a >>> 0, hex: hex32(a) }; break; }
    }
    if (hit) found[key] = hit; else missing.push(key);
  }
  return { found, missing };
}

/** Extrai metadados do kernel/build de uma coleta u501 (ou de textos avulsos). */
export function extractKernelMeta(collection, reported = {}) {
  const ex = collection?.exec || {};
  const files = collection?.files || {};
  const textOf = (key, path) => files[path]?.text || files[path]?.output || '';
  const uname = (ex.uname?.output || reported.uname || '').trim();
  const procVersion = (textOf('proc_version', '/proc/version') || reported.procVersion || '').trim();
  const buildInfo = (textOf('build_info', '/etc/build-info') || reported.buildInfo || '').trim();
  const buildPlid = (textOf('build_plid', '/etc/BUILD_PLID') || reported.buildPlid || '').trim();
  const cmdline = (textOf('cmdline', '/proc/cmdline') || reported.cmdline || '').trim();
  const idOut = (ex.id?.output || reported.id || '').trim();
  const kernel = (/Linux version\s+([0-9][0-9A-Za-z.\-+]*)/.exec(procVersion) || /^Linux\s+\S+\s+([0-9][0-9A-Za-z.\-+]*)/m.exec(uname) || [])[1] || reported.kernel || '';
  let arch = reported.arch || '';
  const archMatch = /\b(armv7l?|armv8l?|aarch64|x86_64|i[3-6]86|mips\w*)\b/.exec(uname + ' ' + procVersion);
  if (!arch && archMatch) arch = archMatch[1].replace(/l$/, '').replace(/^armv8$/, 'armv8');
  if (arch === 'armv7l') arch = 'armv7';
  if (arch === 'armv8l') arch = 'armv8';
  const buildSuffixMatch = /\.([0-9A-Fa-f]{5,})_/.exec(buildInfo) || /\.([0-9A-Fa-f]{5,})/.exec(buildInfo);
  const buildSuffix = reported.buildSuffix || (buildSuffixMatch ? buildSuffixMatch[1] : '');
  const mtd = collection?.mtd || [];
  return {
    kernel, arch, uname, procVersion, buildInfo, buildPlid, cmdline, id: idOut, buildSuffix,
    model: reported.model || 'unknown',
    modelNumber: reported.modelNumber || '',
    os: reported.os || '',
    softwareBuild: reported.softwareBuild || '',
    buildNumber: reported.buildNumber || buildInfo,
    mtd, mtdCount: mtd.length,
    collectedAt: collection?.ts || '',
  };
}

function targetOsParts(target) {
  const os = String(target?.os || '');
  const m = /^(\d+\.\d+\.\d+)(?:\.(\d+))?/.exec(os);
  return { base: m ? m[1] : os, buildCode: m && m[2] ? m[2] : '' };
}

function targetBuildSuffix(target) {
  const b = String(target?.build || '');
  const m = /\.([0-9A-Fa-f]{5,})$/.exec(b);
  if (m) return m[1];
  const parts = b.split('.');
  return parts.length > 1 ? parts.slice(1).join('.') : b;
}

/**
 * Compara metadados reportados/coletados com cada alvo de kernels.json.
 */
export function matchTargets(meta, kernelsDoc) {
  const targets = kernelsDoc?.targets || [];
  const reportedOs = String(meta.os || ''); // pode ser "15.0.4" ou "15.0.4.5537"
  const swBuild = String(meta.softwareBuild || '');
  const buildInfo = String(meta.buildInfo || meta.buildNumber || '');
  const uname = String(meta.uname || '');
  const results = targets.map((target) => {
    const checks = [];
    const tp = targetOsParts(target);
    const tSuffix = targetBuildSuffix(target);
    checks.push({ name: 'kernel', expected: target.kernel, actual: meta.kernel || '?', ok: !!(meta.kernel && target.kernel && String(meta.kernel).includes(target.kernel)) });
    checks.push({ name: 'arch', expected: target.arch, actual: meta.arch || '?', ok: !!(meta.arch && target.arch && String(meta.arch) === String(target.arch) && (!uname || uname.includes('arm') || meta.arch.startsWith('arm') || meta.arch === 'aarch64')) });
    const osBaseOk = !!(reportedOs && (reportedOs === tp.base || reportedOs.startsWith(tp.base + '.') || reportedOs.startsWith(tp.base)));
    checks.push({ name: 'os', expected: target.os, actual: reportedOs || '?', ok: osBaseOk });
    const buildOk = !!(
      (swBuild && tp.buildCode && swBuild === tp.buildCode) ||
      (buildInfo && (buildInfo.includes(target.build) || (tSuffix && buildInfo.includes(tSuffix)))) ||
      (!swBuild && !buildInfo && tSuffix && reportedOs.endsWith('.' + tSuffix))
    );
    checks.push({ name: 'build', expected: target.build, actual: buildInfo || swBuild || '?', ok: buildOk });
    if (tSuffix && buildInfo && !buildInfo.includes(tSuffix) && !(swBuild && swBuild === tp.buildCode)) {
      const c = checks.find((x) => x.name === 'build');
      if (c) { c.ok = false; c.note = `sufixo esperado ${tSuffix}`; }
    }
    return { target, checks, matched: checks.every((c) => c.ok) };
  });
  const matched = results.filter((r) => r.matched);
  return { results, matched, best: matched[0] || null };
}

/**
 * Valida simbolos encontrados (kallsyms/ELF) contra offsets do alvo conhecido.
 * Simbolos de dados ausentes em kallsyms sao marcados "not-found" (esperado, nao falha).
 */
export function validateSymbolsAgainstTarget(foundSymbols, target) {
  const checks = [];
  for (const key of SYMBOL_KEYS) {
    const expected = target?.offsets?.[key];
    const got = foundSymbols?.[key];
    if (got && expected) {
      checks.push({ key, expected, actual: got.hex || hex32(got.addr), symbol: got.name, ok: String(expected).toLowerCase() === String(got.hex || hex32(got.addr)).toLowerCase(), status: 'compared' });
    } else if (got && !expected) {
      checks.push({ key, expected: '?', actual: got.hex || hex32(got.addr), symbol: got.name, ok: true, status: 'extra' });
    } else if (!got && expected) {
      checks.push({ key, expected, actual: 'ausente', symbol: '', ok: true, status: 'not-found' });
    }
  }
  const failed = checks.filter((c) => c.status === 'compared' && !c.ok);
  return { checks, ok: failed.length === 0, compared: checks.filter((c) => c.status === 'compared').length, failed: failed.length };
}

/**
 * Avalia uma coleta uid501 (+ reported da TV) contra kernels.json e kallsyms.
 */
export function evaluateCollection({ collection, reported = {}, kernelsDoc, extraSymbols = null }) {
  const meta = extractKernelMeta(collection, reported);
  const kallsymsText = collection?.files?.['/proc/kallsyms']?.text || '';
  const parsed = kallsymsText ? parseKallsyms(kallsymsText) : { symbols: new Map(), all: new Map(), count: 0, zeroCount: 0 };
  const symMap = parsed.symbols;
  if (extraSymbols) for (const [k, v] of Object.entries(extraSymbols)) {
    if (!symMap.has(k) && v) symMap.set(k, { addr: Number(v) >>> 0, type: '?', name: k });
  }
  const symFound = findExploitSymbols(symMap);
  const match = matchTargets(meta, kernelsDoc);
  let symbolValidation = null;
  if (match.best) symbolValidation = validateSymbolsAgainstTarget(symFound.found, match.best.target);
  return {
    meta, kallsyms: { count: parsed.count, zeroCount: parsed.zeroCount }, symbols: symFound.found, missingSymbols: symFound.missing,
    match, matchedTarget: match.best ? match.best.target : null,
    symbolValidation,
    supported: !!(match.best && symbolValidation && symbolValidation.ok),
  };
}

function slug(s) {
  return String(s || 'modelo').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'modelo';
}

function collectExtraSymbols(analysis) {
  const out = {};
  const add = (sym) => {
    if (!sym || typeof sym !== 'object') return;
    for (const [k, v] of Object.entries(sym)) {
      if (typeof v === 'number' && v > 0) out[k] = v >>> 0;
      else if (v && typeof v === 'object' && typeof v.addr === 'number' && v.addr > 0) out[k] = v.addr >>> 0;
    }
  };
  if (analysis) {
    add(analysis.symbols);
    if (analysis.extracted) {
      add(analysis.extracted.symbols);
      if (analysis.extracted.elf) add(analysis.extracted.elf.symbols);
      if (analysis.extracted.inner) add(analysis.extracted.inner.symbols);
    }
  }
  return out;
}

/**
 * Gera rascunho completo no schema de kernels.json com TODO explicito no que nao for derivavel
 * so por kallsyms/coleta (offsets de struct e bloco superroot/grsec).
 */
export function buildKernelDraft({ collection, reported = {}, kernelsDoc, analysis = null, extraSymbols = null, full = null, opts: draftOpts = null } = {}) {
  const meta = extractKernelMeta(collection, reported);
  const kallsymsText = collection?.files?.['/proc/kallsyms']?.text || '';
  const parsed = kallsymsText ? parseKallsyms(kallsymsText) : { symbols: new Map(), count: 0, zeroCount: 0 };
  const symMap = new Map(parsed.symbols);
  const extra = { ...collectExtraSymbols(analysis), ...(extraSymbols || {}) };
  for (const [k, v] of Object.entries(extra)) {
    if (!symMap.has(k) && v > 0) symMap.set(k, { addr: v >>> 0, type: '?', name: k });
  }
  const symFound = findExploitSymbols(symMap);
  const evalRes = evaluateCollection({ collection, reported, kernelsDoc, extraSymbols: extra });
  const fullCand = full || (analysis && analysis.analysis && typeof analysis.analysis.offsets === 'object' && (analysis.raw_kernel_sha256 || analysis.kernel_info) ? analysis : null);
  if (fullCand) {
    const o = draftOpts || {};
    const osver = o.os_version || ([meta.os, meta.softwareBuild].filter(Boolean).join('.') || undefined);
    const build = o.build || meta.buildInfo || meta.buildNumber || undefined;
    const model = o.model || meta.model || 'unknown';
    const target = makeTargetEntry(fullCand, {
      ...o, model, os_version: osver, build, arch: o.arch || meta.arch || undefined,
    }, 0);
    if (meta.uname) target.uname = meta.uname.replace(/^(\S+\s+)\S+/, '$1<hostname>');
    target._symbolEvidence = Object.fromEntries(SYMBOL_KEYS.filter((k) => target.offsets[k] && target.offsets[k] !== 'TODO').map((k) => [k, { symbol: k, addr: target.offsets[k] }]));
    target._todo = Array.isArray(target._todos) ? target._todos.map((x) => x.why || JSON.stringify(x)) : [];
    delete target._todos;
    const osFull = [meta.os || '', meta.softwareBuild || ''].filter(Boolean).join('.') || target.os || 'TODO';
    if (!target.uname) target.uname = 'TODO';
    const draft = {
      schema: 1,
      updated: new Date().toISOString().slice(0, 10),
      _draft: true,
      _note: t('kdNote'),
      _source: {
        host: collection?.host || reported.host || '',
        collectedAt: meta.collectedAt || new Date().toISOString(),
        u501Banner: collection?.banner || '',
        kallsyms: collection?.files?.['/proc/kallsyms'] ? { size: collection.files['/proc/kallsyms'].size, md5: collection.files['/proc/kallsyms'].md5, symbols: parsed.count } : null,
        files: Object.fromEntries(Object.entries(collection?.files || {}).map(([p, f]) => [p, f.error ? { error: f.error } : { size: f.size, md5: f.md5 }])),
        mtd: (collection?.mtd || []).map((m) => ({ dev: m.dev, name: m.name, size: m.size, device: m.device })),
        kernelAnalysis: analysis ? { file: analysis.name || analysis.file || '', size: analysis.size, md5: analysis.md5, format: analysis.rootFormat || analysis.format || '', notes: (analysis.notes || []).slice(0, 20), stages: (analysis.stages || []).length } : null,
        full: { origin: fullCand.origin || '', container: fullCand.container || '', raw_kernel_sha256: fullCand.raw_kernel_sha256 || '', base: fullCand.base || '' },
      },
      _validation: evalRes.matchedTarget ? {
        matchedTargetId: evalRes.matchedTarget.id,
        checks: evalRes.symbolValidation?.checks || [],
        targetChecks: evalRes.match.best.checks,
        symbolsOk: evalRes.symbolValidation?.ok,
        supported: evalRes.supported,
      } : { matchedTargetId: null, why: t('kdUnknownReason'), targetChecks: evalRes.match.results.map((r) => ({ id: r.target.id, checks: r.checks })) },
      _offsetsDerived: Object.values(target.offsets || {}).every((v) => v !== 'TODO'),
      _superrootDerived: target.superroot?.grsec_block !== 'TODO' && target.superroot?.grsec_lock !== 'TODO' && Object.keys(target.superroot?.flags || {}).length > 0,
      targets: [target],
    };
    void osFull;
    return { draft, evaluation: evalRes, symbols: symFound.found, meta, full: fullCand };
  }
  const offsets = {};
  for (const key of ALL_OFFSET_KEYS) {
    if (SYMBOL_KEYS.includes(key)) offsets[key] = symFound.found[key] ? symFound.found[key].hex : 'TODO';
    else offsets[key] = 'TODO';
  }
  const todos = [];
  for (const key of SYMBOL_KEYS) {
    if (!symFound.found[key]) {
      if (key === 'rb_erase' || key === 'current_chrooted' || key === '_stext') todos.push(t('kdTodoSymMissing', { key }));
      else todos.push(t('kdTodoSymData', { key }));
    }
  }
  todos.push(t('kdTodoStruct', { keys: STRUCT_OFFSET_KEYS.join(', ') }));
  todos.push(t('kdTodoSuperroot'));
  todos.push(t('kdTodoValidate'));
  const osFull = [meta.os || '', meta.softwareBuild || ''].filter(Boolean).join('.') || 'TODO';
  const target = {
    id: `TODO-${slug(meta.modelNumber || meta.model)}-${meta.kernel || 'kernel'}`,
    ghostlock_version: 2,
    model: meta.model || 'unknown',
    os: osFull,
    build: meta.buildInfo || 'TODO',
    build_suffix: meta.buildSuffix || 'TODO',
    kernel: meta.kernel || 'TODO',
    uname: meta.uname ? meta.uname.replace(/^(\S+\s+)\S+/, '$1<hostname>') : 'TODO',
    arch: meta.arch || 'TODO',
    kimage: t('kdKimageTodo'),
    verified: [],
    offsets,
    superroot: {
      method: 'ghostlock-u32-write',
      grsec_block: 'TODO',
      grsec_lock: 'TODO',
      apply: DEFAULT_SUPERROOT_APPLY.slice(),
      flags: {},
      left_enabled: DEFAULT_SUPERROOT_LEFT.slice(),
      verified: [],
      lock_optional: true,
      note: t('kdSuperrootNote'),
    },
    _symbolEvidence: Object.fromEntries(Object.entries(symFound.found).map(([k, v]) => [k, { symbol: v.name, addr: v.hex }])),
    _todo: todos,
  };
  const draft = {
    schema: 1,
    updated: new Date().toISOString().slice(0, 10),
    _draft: true,
    _note: t('kdNote'),
    _source: {
      host: collection?.host || reported.host || '',
      collectedAt: meta.collectedAt || new Date().toISOString(),
      u501Banner: collection?.banner || '',
      kallsyms: collection?.files?.['/proc/kallsyms'] ? { size: collection.files['/proc/kallsyms'].size, md5: collection.files['/proc/kallsyms'].md5, symbols: parsed.count } : null,
      files: Object.fromEntries(Object.entries(collection?.files || {}).map(([p, f]) => [p, f.error ? { error: f.error } : { size: f.size, md5: f.md5 }])),
      mtd: (collection?.mtd || []).map((m) => ({ dev: m.dev, name: m.name, size: m.size, device: m.device })),
      kernelAnalysis: analysis ? { file: analysis.name || analysis.file || '', size: analysis.size, md5: analysis.md5, format: analysis.rootFormat || analysis.format || '', notes: (analysis.notes || []).slice(0, 20), stages: (analysis.stages || []).length } : null,
    },
    _validation: evalRes.matchedTarget ? {
      matchedTargetId: evalRes.matchedTarget.id,
      checks: evalRes.symbolValidation?.checks || [],
      targetChecks: evalRes.match.best.checks,
      symbolsOk: evalRes.symbolValidation?.ok,
      supported: evalRes.supported,
    } : { matchedTargetId: null, why: t('kdUnknownReason'), targetChecks: evalRes.match.results.map((r) => ({ id: r.target.id, checks: r.checks })) },
    targets: [target],
  };
  return { draft, evaluation: evalRes, symbols: symFound.found, meta };
}

/** Valida um draft/alvo contra kernels.json (para exibir no relatorio). */
export function validateDraftAgainstKernels(draft, kernelsDoc) {
  const t = draft?.targets?.[0];
  if (!t) return { ok: false, error: 'draft sem targets' };
  const meta = { kernel: t.kernel, arch: t.arch, os: (t.os || '').split('.').slice(0, 3).join('.'), softwareBuild: (String(t.os || '').split('.')[3] || ''), buildInfo: t.build, buildNumber: t.build, uname: t.uname || '' };
  const match = matchTargets(meta, kernelsDoc);
  const out = { ok: !!match.best, matchedId: match.best?.target?.id || null, checks: match.results.map((r) => ({ id: r.target.id, matched: r.matched, checks: r.checks })) };
  if (match.best) {
    const syms = {};
    for (const [k, v] of Object.entries(t.offsets || {})) {
      if (SYMBOL_KEYS.includes(k) && /^0x[0-9a-f]+$/i.test(String(v))) syms[k] = { addr: parseInt(v, 16), hex: String(v), name: k };
    }
    const sv = validateSymbolsAgainstTarget(syms, match.best.target);
    out.symbolValidation = sv;
    out.ok = match.best.matched && sv.ok;
  }
  return out;
}

/** Resumo seguro (sem serial/MAC/firmware) para relatorios/UI/JSON. */
export function summarizeCollection(collection, evaluation) {
  const ex = collection?.exec || {};
  const out = {
    collectedAt: collection?.ts || new Date().toISOString(),
    uname: (ex.uname?.output?.trim() || '').replace(/^(\S+\s+)\S+/, '$1<hostname>'),
    id: ex.id?.output?.trim() || '',
    files: {},
    mtd: (collection?.mtd || []).map((m) => ({ dev: m.dev, name: m.name, size: m.size, device: m.device })),
  };
  for (const [p, f] of Object.entries(collection?.files || {})) {
    out.files[p] = f.error ? { error: f.error } : { size: f.size, md5: f.md5 };
  }
  if (evaluation) {
    out.kernel = evaluation.meta.kernel;
    out.arch = evaluation.meta.arch;
    out.os = [evaluation.meta.os, evaluation.meta.softwareBuild].filter(Boolean).join('.');
    out.build = evaluation.meta.buildInfo;
    out.symbols = Object.fromEntries(Object.entries(evaluation.symbols).map(([k, v]) => [k, v.hex]));
    out.kallsyms = evaluation.kallsyms;
    out.matchedTargetId = evaluation.matchedTarget?.id || null;
    out.supported = evaluation.supported;
    out.symbolValidation = evaluation.symbolValidation;
  }
  return out;
}

export function describeFile(path, f) {
  if (!f) return '';
  if (f.error) return `${path}: ${t('u501StatusFailed').toUpperCase()} ${f.error}`;
  return `${path}: ${formatBytes(f.size)} md5=${f.md5}`;
}
