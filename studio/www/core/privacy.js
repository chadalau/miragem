// privacy.js - Miragem Privacy ELF integrado: normalizacao de status e acoes
// via GET/POST /api/privacy do miragemd (sem app/zip antigo).
import { getPrivacy, managerPrivacyAction, getPersistence } from './manager.js';

export const PRIVACY_ACTIONS = ['status', 'enable', 'disable', 'apply', 'restore'];

const truthy = (v) => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v ?? ''));

/** Normaliza o JSON de /api/privacy (ou fallback de /api/persistence). */
export function normalizePrivacyStatus(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const fw = r.firewall || {};
  const ld = r.linkdb || {};
  const cfg = r.config || {};
  const available = r.ok !== false && (r.implementation !== undefined || r.state !== undefined || r.applied !== undefined || r.boot_enabled !== undefined);
  return {
    ok: r.ok !== false,
    available,
    implementation: String(r.implementation || ''),
    version: String(r.version || ''),
    state: String(r.state || (available ? 'inactive' : 'unavailable')),
    applied: truthy(r.applied),
    pref: String(r.pref || ''),
    superroot: truthy(r.superroot),
    limited: truthy(r.limited),
    limitations: Array.isArray(r.limitations) ? r.limitations.map(String) : [],
    legacy: truthy(r.legacy),
    bootEnabled: truthy(r.boot_enabled),
    config: {
      path: String(cfg.path || '/nvram/miragem/autostart.conf'),
      exists: truthy(cfg.exists),
      valid: truthy(cfg.valid),
      enabled: truthy(cfg.enabled),
      binaryOk: truthy(cfg.binary_ok),
      error: String(cfg.error || ''),
    },
    firewall: {
      v4: truthy(fw.v4),
      v6: truthy(fw.v6),
      rules: Number(fw.rules || 0) || 0,
      hits: Number(fw.hits || 0) || 0,
      mode: String(fw.mode || 'inactive'),
      payload: truthy(fw.payload),
      target: String(fw.target || 'none'),
      v4Supported: truthy(fw.v4_supported),
      v6Supported: truthy(fw.v6_supported),
    },
    linkdb: {
      ok: truthy(ld.ok),
      matched: Number(ld.matched || 0) || 0,
      total: Number(ld.total || 0) || 0,
      persisted: truthy(ld.persisted),
      realAccess: truthy(ld.real_access),
    },
    error: String(r.error || cfg.error || ''),
    fallback: r._fallback || null,
  };
}

/** Chave i18n do estado principal (ativo/limitado/desligado/parcial/erro). */
export function privacyStatusKey(st) {
  if (!st || !st.available) return 'privacyStateUnavailable';
  switch (st.state) {
    case 'active': return st.limited ? 'privacyStateActiveLimited' : 'privacyStateActive';
    case 'disabled': return 'privacyStateDisabled';
    case 'partial': return 'privacyStatePartial';
    case 'inactive': return 'privacyStateInactive';
    default: return st.error ? 'privacyStateError' : 'privacyStateInactive';
  }
}

/** Pode mandar enable/disable para o manager agora? */
export function privacyCanAct(st) {
  return !!(st && st.available && st.superroot);
}

/** Privacy ativo ou configurado para o boot (nao mostrar "Ativar" de novo). */
export function privacyIsOn(st) {
  if (!st || !st.available) return false;
  return st.state === 'active' || st.state === 'partial' || st.bootEnabled;
}

/** GET /api/privacy com fallback informativo de /api/persistence (manager antigo). */
export async function fetchPrivacyStatus(transport, host, { port = 8090, timeoutMs = 12000, persistenceFallback = true } = {}) {
  if (!host) return { ok: false, status: normalizePrivacyStatus({ ok: false, state: 'unavailable', error: 'IP ausente' }), error: 'IP ausente', source: 'none' };
  const r = await getPrivacy(transport, host, { port, timeoutMs });
  if (r.ok && r.data) {
    return { ok: true, status: normalizePrivacyStatus(r.data), raw: r.data, source: 'privacy' };
  }
  let fallback = null;
  let perr = '';
  if (persistenceFallback) {
    const ep = await getPersistence(transport, host, { port, timeoutMs: Math.min(timeoutMs, 4500) });
    if (ep.ok && ep.data && ep.data.privacy) {
      const pr = ep.data.privacy;
      fallback = {
        mode: String(pr.mode || 'legacy'),
        elf: truthy(pr.elf),
        config: truthy(pr.config),
        configEnabled: truthy(pr.config_enabled),
        legacy: truthy(pr.legacy),
        installed: truthy(pr.installed),
        enabled: String(pr.enabled ?? ''),
      };
    } else if (!ep.ok && ep.error) {
      perr = ep.error;
    }
  }
  const err = r.error || r.data?.error || r.data?.msg || perr || 'HTTP ?';
  const status = normalizePrivacyStatus({
    ok: false,
    state: 'unavailable',
    error: err,
    _fallback: fallback,
  });
  return { ok: false, status, fallback, error: err, source: 'unavailable' };
}

/** POST /api/privacy action=enable|disable|apply|restore|status. */
export async function runPrivacyAction(transport, host, action = 'status', { port = 8090, timeoutMs = 35000 } = {}) {
  const act = String(action || '').toLowerCase();
  if (!PRIVACY_ACTIONS.includes(act)) return { ok: false, action: act, error: 'action invalida' };
  if (act === 'status') {
    const s = await fetchPrivacyStatus(transport, host, { port, timeoutMs });
    return { ok: s.ok, action: act, status: s.status, error: s.error || '', raw: s.raw };
  }
  const r = await managerPrivacyAction(transport, host, act, { port, timeoutMs });
  const data = r.json || null;
  const status = data && data.status ? normalizePrivacyStatus(data.status) : null;
  const ok = r.ok && data && data.ok !== false && (data.rc === undefined || data.rc === 0 || data.rc === null);
  const err = !ok ? (data?.error || data?.msg || r.error || `HTTP ${r.status || '?'}`) : '';
  return {
    ok: !!ok,
    action: act,
    command: data?.command || act,
    rc: data?.rc ?? null,
    configWritten: truthy(data?.config_written),
    status,
    error: err,
    raw: data,
    response: r,
  };
}
