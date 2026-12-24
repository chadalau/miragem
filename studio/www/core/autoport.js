// autoport.js - plano/avaliacao do port automatico e retry seguro de root.
// IMPORTANTE: nunca autoriza executar GhostLock com offsets nao validados; o Studio nao executa GhostLock
// diretamente, so reinstala/relanca o app Miragem quando o alvo e' conhecido/validado em kernels.json.
import { t } from './i18n.js';
import { SYMBOL_KEYS, STRUCT_OFFSET_KEYS, OFFSET_KEYS, V2_OFFSET_KEYS, targetGhostlockVersion, offsetKeysForTarget, ghostlockMetadataErrors } from './kernels.js';

const TODO = 'TODO';

export function offsetsDerived(target) {
  if (!target || !target.offsets) return false;
  if (ghostlockMetadataErrors(target).some((e) => /ghostlock_version|legacy|campo v2/i.test(e))) return false;
  const keys = offsetKeysForTarget(target);
  return keys.every((k) => target.offsets[k] && target.offsets[k] !== TODO);
}

export function superrootDerived(target) {
  const sr = target && target.superroot;
  if (!sr || sr.grsec_block === TODO || sr.grsec_lock === TODO) return false;
  return !!sr.flags && typeof sr.flags === 'object' && Object.keys(sr.flags).length > 0;
}

export function autoportMissingFields({ draft, collection = null, analysis = null } = {}) {
  const target = draft?.targets?.[0] || null;
  const missing = [];
  if (!collection) missing.push(t('autoportMissingCollection'));
  if (!analysis || !analysis.kernelDetected) missing.push(t('autoportMissingKernel'));
  if (!target) { missing.push(t('autoportMissingDraft')); return missing; }
  for (const k of SYMBOL_KEYS) if (target.offsets?.[k] === TODO) missing.push(t('autoportMissingSymbol', { key: k }));
  for (const k of STRUCT_OFFSET_KEYS) if (target.offsets?.[k] === TODO) missing.push(t('autoportMissingStruct', { key: k }));
  if (targetGhostlockVersion(target) === 2) {
    for (const k of V2_OFFSET_KEYS) if (!target.offsets?.[k] || target.offsets?.[k] === TODO) missing.push(t('autoportMissingStruct', { key: k }));
  }
  for (const e of ghostlockMetadataErrors(target)) missing.push(e);
  if (!superrootDerived(target)) missing.push(t('autoportMissingGrsec'));
  return missing;
}

/**
 * Plano honesto de autoport.
 * - needs_u501: 2223 fechado e sem coleta -> instruir usuario a acionar fallback no app Roku.
 * - prepared: kernel analisado/port preparado; ainda faltam campos TODO ou validacao/payload -> NAO executar GhostLock.
 * - ready_payload: alvo conhecido de kernels.json validado (symbols/estrutura) -> pode relancar app (payload prebuilt).
 */
export function planAutoport({ draft = null, validation = null, evaluation = null, collection = null, analysis = null, portOpen = false } = {}) {
  const target = draft?.targets?.[0] || null;
  const missing = autoportMissingFields({ draft, collection, analysis });
  const matchedTargetId = validation?.matchedId || evaluation?.matchedTarget?.id || null;
  const validationOk = !!validation?.ok;
  const symsOk = !!(evaluation?.supported || validation?.matchedId);
  const offsetsAll = offsetsDerived(target);
  const srAll = superrootDerived(target);
  const derivedAll = offsetsAll && srAll;
  // Retry seguro: SOMENTE alvo conhecido (bateu em kernels.json), validado, com kernel/build reais (nao TODO).
  const canRetryRoot = !!(
    target && validationOk && matchedTargetId && symsOk &&
    target.kernel && target.kernel !== TODO && target.arch && target.arch !== TODO
  );
  let status, messageKey;
  if (!portOpen && !collection) {
    status = 'needs_u501';
    messageKey = 'autoportNeedsU501';
  } else if (!target) {
    status = 'prepared';
    messageKey = 'autoportPreparedIncomplete';
  } else if (canRetryRoot) {
    status = 'ready_payload';
    messageKey = 'autoportReadyPayload';
  } else if (offsetsAll && !validationOk) {
    status = 'prepared';
    messageKey = 'autoportPreparedNeedsPayload';
  } else if (validationOk) {
    status = 'prepared';
    messageKey = 'autoportPreparedNeedsPayload';
  } else {
    status = 'prepared';
    messageKey = 'autoportPreparedNeedsValidation';
  }
  return {
    status,
    messageKey,
    canRetryRoot,
    matchedTargetId,
    targetId: target?.id || null,
    kernel: target?.kernel || null,
    arch: target?.arch || null,
    derivedOffsets: target ? offsetKeysForTarget(target).filter((k) => target.offsets?.[k] !== TODO).length : 0,
    offsetsDerived: offsetsAll,
    superrootDerived: srAll,
    derivedAll,
    staticReady: !!(derivedAll && !canRetryRoot),
    totalOffsets: target ? offsetKeysForTarget(target).length : OFFSET_KEYS.length,
    todoCount: target?._todo?.length || 0,
    missing,
    safetyNoteKey: 'autoportSafetyNote',
    generatedDraft: draft || null,
  };
}

/** Decisao final de retry (segunda trava): exige alvo conhecido + plano que permite retry. */
export function canSafelyRetryRoot({ plan = null, knownTargetIds = [] } = {}) {
  if (!plan || !plan.canRetryRoot) return { allowed: false, reasonKey: 'autoportRetryBlocked' };
  if (!plan.matchedTargetId || !Array.isArray(knownTargetIds) || !knownTargetIds.includes(plan.matchedTargetId)) {
    return { allowed: false, reasonKey: 'autoportRetryBlocked' };
  }
  return { allowed: true, reasonKey: 'autoportRetryAllowed' };
}

/** Monta o port-report.json (texto/dados) para exportar/enviar. */
export function buildPortReportJson({ plan = null, draft = null, evaluation = null, collection = null, analysis = null, device = null, ts = new Date().toISOString() } = {}) {
  return {
    schema: 1,
    kind: 'miragem-studio-port-report',
    ts,
    device: device ? {
      model: device.modelNumber || device.model || '',
      modelName: device.modelName || '',
      osVersion: device.osVersion || '',
      softwareBuild: device.softwareBuild || '',
      buildNumber: device.buildNumber || '',
      osFull: device.osFull || '',
    } : null,
    plan: plan ? {
      status: plan.status, messageKey: plan.messageKey, canRetryRoot: plan.canRetryRoot, matchedTargetId: plan.matchedTargetId,
      targetId: plan.targetId, kernel: plan.kernel, arch: plan.arch, derivedOffsets: plan.derivedOffsets, totalOffsets: plan.totalOffsets,
      todoCount: plan.todoCount, missing: plan.missing, safetyNoteKey: plan.safetyNoteKey,
    } : null,
    evaluation: evaluation ? {
      kernel: evaluation.meta?.kernel || '', arch: evaluation.meta?.arch || '', build: evaluation.meta?.buildInfo || '',
      matchedTargetId: evaluation.matchedTarget?.id || null, supported: !!evaluation.supported,
      symbols: Object.fromEntries(Object.entries(evaluation.symbols || {}).map(([k, v]) => [k, v.hex])),
    } : null,
    collection: collection ? {
      banner: collection.banner || '', uname: (collection.exec?.uname?.output || '').replace(/^(\S+\s+)\S+/, '$1<hostname>'), id: collection.exec?.id?.output || '',
      mtd: (collection.mtd || []).map((m) => ({ dev: m.dev, name: m.name, size: m.size })),
      files: Object.fromEntries(Object.entries(collection.files || {}).map(([p, f]) => [p, f.error ? { error: f.error } : { size: f.size, md5: f.md5 }])),
    } : null,
    analysis: analysis ? {
      name: analysis.name || '', size: analysis.size || 0, md5: analysis.md5 || '', rootFormat: analysis.rootFormat || '',
      kernelDetected: !!analysis.kernelDetected, extractedFormat: analysis.extractedFormat || '', banner: analysis.banner || '',
      notes: (analysis.notes || []).slice(0, 30),
    } : null,
    kernelDraft: draft || null,
    note: 'Rascunho/port preparado pelo Miragem Studio. NAO usar no GhostLock sem validar na TV e gerar payload compilado. Sem firmware/dumps/chaves.',
  };
}
