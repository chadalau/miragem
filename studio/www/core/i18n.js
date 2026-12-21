// i18n.js - sistema de traducoes do Miragem Studio (PT-BR, EN, ES), puro (Electron/Android/Node).
import ptBR from './locales/pt-BR.js';
import en from './locales/en.js';
import es from './locales/es.js';

export const LOCALES = [
  { id: 'pt-BR', short: 'PT', label: 'Português (Brasil)' },
  { id: 'en', short: 'EN', label: 'English' },
  { id: 'es', short: 'ES', label: 'Español' },
];
export const DEFAULT_LOCALE = 'pt-BR';
export const MESSAGES = { 'pt-BR': ptBR, 'en': en, 'es': es };
export const STORAGE_KEY = 'miragem.lang';

let currentLocale = DEFAULT_LOCALE;

export function normalizeLocale(lang) {
  const s = String(lang || '').trim().toLowerCase().replace('_', '-');
  if (!s) return '';
  if (s === 'pt' || s === 'pt-br' || s === 'pt-pt' || s.startsWith('pt-')) return 'pt-BR';
  if (s === 'en' || s.startsWith('en-')) return 'en';
  if (s === 'es' || s.startsWith('es-')) return 'es';
  return '';
}

/** Idioma inicial: storage valido > navigator.language > fallback pt-BR. */
export function detectLocale({ stored = null, navigatorLang = null, fallback = DEFAULT_LOCALE } = {}) {
  const s = normalizeLocale(stored);
  if (s) return s;
  let nav = navigatorLang;
  if (nav == null) {
    try { nav = (typeof navigator !== 'undefined' && (navigator.languages?.[0] || navigator.language)) || ''; } catch { nav = ''; }
  }
  const n = normalizeLocale(nav);
  if (n) return n;
  return fallback;
}

export function setLocale(locale) {
  const n = normalizeLocale(locale);
  currentLocale = n || DEFAULT_LOCALE;
  return currentLocale;
}

export function getLocale() { return currentLocale; }

export function hasKey(key, locale = currentLocale) {
  const d = MESSAGES[locale];
  return !!(d && Object.prototype.hasOwnProperty.call(d, key));
}

/** Traduz chave com interpolacao {nome}. Fallback: locale atual -> pt-BR -> chave. */
export function t(key, vars = null) {
  const dict = MESSAGES[currentLocale] || MESSAGES[DEFAULT_LOCALE];
  let s = dict[key];
  if (s === undefined) s = MESSAGES[DEFAULT_LOCALE][key];
  if (s === undefined) s = key;
  if (vars && typeof s === 'string') {
    s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  }
  return s;
}

/** Plural simples: escolhe singKey se n===1 senao plurKey. */
export function tn(singKey, plurKey, n, vars = {}) {
  return t(Number(n) === 1 ? singKey : plurKey, { n, ...vars });
}

/** Aplica traducoes a elementos estaticos do DOM (data-i18n, data-i18n-ph, data-i18n-title, data-i18n-aria). */
export function applyStaticTranslations(root) {
  const doc = root || (typeof document !== 'undefined' ? document : null);
  if (!doc) return;
  const q = (sel) => (doc.querySelectorAll ? doc.querySelectorAll(sel) : []);
  q('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
  q('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.getAttribute('data-i18n-html')); });
  q('[data-i18n-ph]').forEach((el) => { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'))); });
  q('[data-i18n-title]').forEach((el) => { el.setAttribute('title', t(el.getAttribute('data-i18n-title'))); });
  q('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
  q('[data-i18n-option]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n-option')); });
  if (doc.documentElement) doc.documentElement.lang = currentLocale;
}

/** Lista de chaves faltantes/sobrando entre locales (para testes). */
export function compareLocales() {
  const base = Object.keys(MESSAGES[DEFAULT_LOCALE]).sort();
  const out = {};
  for (const loc of Object.keys(MESSAGES)) {
    if (loc === DEFAULT_LOCALE) continue;
    const keys = new Set(Object.keys(MESSAGES[loc]));
    out[loc] = { missing: base.filter((k) => !keys.has(k)), extra: Array.from(keys).filter((k) => !base.includes(k)).sort() };
  }
  return out;
}
