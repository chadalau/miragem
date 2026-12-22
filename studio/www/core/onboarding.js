// onboarding.js - estado do assistente de primeira vez ("wizard") e retorno.
// Puro JS: recebe um storage (localStorage) e devolve decisoes testaveis.

export const ONBOARDING_KEY = 'miragem.onboardingDone';
export const WIZARD_TOTAL_STEPS = 6;
export const WIZARD_STEPS = [1, 2, 3, 4, 5, 6];

export function isOnboardingDone(storage) {
  try { return !!storage && storage.getItem(ONBOARDING_KEY) === '1'; } catch { return false; }
}

export function markOnboardingDone(storage) {
  if (!storage) return false;
  try { storage.setItem(ONBOARDING_KEY, '1'); return true; } catch { return false; }
}

export function resetOnboarding(storage) {
  if (!storage) return false;
  try { storage.removeItem(ONBOARDING_KEY); return true; } catch { return false; }
}

/** 'wizard' no primeiro uso; 'return' (gate de IP+senha -> Manager) nos usos seguintes. */
export function initialScreen({ done }) {
  return done ? 'return' : 'wizard';
}

export function clampiStep(n) {
  const v = Number(n) || 1;
  return Math.max(1, Math.min(WIZARD_TOTAL_STEPS, Math.trunc(v)));
}

export function wizardStepMeta(step) {
  const n = clampiStep(step);
  const keys = {
    1: { titleKey: 'wizardWelcomeTitle', subKey: 'wizardStepWelcomeSub' },
    2: { titleKey: 'wizardDevTitle', subKey: 'wizardStepDevSub' },
    3: { titleKey: 'wizardConnectTitle', subKey: 'wizardStepConnectSub' },
    4: { titleKey: 'wizardInstallTitle', subKey: 'wizardStepInstallSub' },
    5: { titleKey: 'wizardSupportTitle', subKey: 'wizardStepSupportSub' },
    6: { titleKey: 'wizardFinishTitle', subKey: 'wizardStepFinishSub' },
  };
  return { number: n, total: WIZARD_TOTAL_STEPS, ...keys[n], progress: Math.round((n / WIZARD_TOTAL_STEPS) * 100) };
}

/** Passo 4 (app): pode seguir quando o app esta atual ou quando /query/apps respondeu 403 (nao verificavel). */
export function canContinueAppStep(appState) {
  if (!appState || appState.needsUpdate) return false;
  return appState.state === 'current' || appState.state === 'forbidden' || appState.forbidden === true;
}

/** Validacao do passo 3 (conectar): IP valido + senha obrigatoria (sem senha padrao). */
export function validIp(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
  if (!m) return false;
  return m.slice(1).every((x) => Number(x) >= 0 && Number(x) <= 255);
}

export function canConnectStep({ ip, password, online, portalReachable, portalAuthOk } = {}) {
  if (!validIp(ip)) return { ok: false, errorKey: 'detectInvalidIp' };
  if (!password) return { ok: false, errorKey: 'digestPassRequired' };
  if (!online) return { ok: false, errorKey: 'wizardConnectOffline' };
  if (portalReachable && !portalAuthOk) return { ok: false, errorKey: 'wizardConnectWrongPass' };
  return { ok: true, errorKey: '' };
}
