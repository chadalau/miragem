import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseHTML } from 'linkedom';
import { MESSAGES, LOCALES, DEFAULT_LOCALE, compareLocales, hasKey, t, tn, setLocale, getLocale, detectLocale, normalizeLocale, applyStaticTranslations, STORAGE_KEY } from '../www/core/i18n.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(HERE, '..');
const HTML_PATH = path.join(STUDIO, 'www/index.html');

test('i18n: todas as chaves existem e sao identicas em pt-BR, en e es (sem faltantes/sobrando/vazias)', () => {
  const cmp = compareLocales();
  assert.deepEqual(cmp.en.missing, []);
  assert.deepEqual(cmp.en.extra, []);
  assert.deepEqual(cmp.es.missing, []);
  assert.deepEqual(cmp.es.extra, []);
  const keys = Object.keys(MESSAGES[DEFAULT_LOCALE]);
  assert.ok(keys.length > 900, 'base de traducoes substancial');
  assert.deepEqual(Object.keys(MESSAGES.en).sort(), keys.slice().sort());
  assert.deepEqual(Object.keys(MESSAGES.es).sort(), keys.slice().sort());
  assert.equal(LOCALES.length, 3);
  assert.deepEqual(LOCALES.map((l) => l.id), ['pt-BR', 'en', 'es']);
  for (const loc of Object.keys(MESSAGES)) {
    for (const [k, v] of Object.entries(MESSAGES[loc])) {
      assert.equal(typeof v, 'string', `${loc}.${k}`);
      assert.ok(v.trim().length > 0, `${loc}.${k} vazia`);
    }
  }
});

test('i18n: placeholders {vars} sao identicos entre idiomas', () => {
  const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(',');
  for (const k of Object.keys(MESSAGES['pt-BR'])) {
    const base = ph(MESSAGES['pt-BR'][k]);
    assert.equal(ph(MESSAGES.en[k]), base, `en.${k}`);
    assert.equal(ph(MESSAGES.es[k]), base, `es.${k}`);
  }
});

test('i18n: mensagens de HTTP 403 em /query/apps explicam Control by mobile apps nos 3 idiomas', () => {
  const keys = ['connectMobileAppsHint', 'chkAppsLabel', 'chkAppsOk', 'chkAppsOff', 'chkAppsForbidden', 'chkEcpForbidden', 'chkMiragemForbidden', 'appsForbidden403', 'appsListForbidden', 'verifyAppsForbidden', 'ecp403Short', 'portalLogAppsForbidden', 'portalLogAppNotConfirmedForbidden', 'wizardWelcomeBullet4', 'wizardDevStep5', 'wizardAppStatusForbidden', 'wizardAppStatusPortalOkForbidden', 'wizardAppsForbiddenHint', 'wizardLogAppsForbidden', 'appUpdateLogPortalOkUnverified', 'appUpdateToastDoneUnverified', 'mgrHubAppForbidden'];
  for (const loc of ['pt-BR', 'en', 'es']) {
    setLocale(loc);
    for (const k of keys) assert.ok(hasKey(k, loc), `${loc}.${k}`);
    assert.match(t('chkAppsForbidden'), /403/);
    assert.match(t('chkAppsForbidden'), /Control by mobile apps|Control por apps móviles/);
    assert.match(t('chkAppsForbidden'), /plugin_install/);
    assert.match(t('chkAppsForbidden'), /dev mode|portal/i);
    assert.match(t('wizardDevStep5'), /Control by mobile apps|Control por apps móviles/);
    assert.match(t('wizardAppsForbiddenHint'), /\/launch\/dev/);
    assert.match(t('appsForbidden403'), /403/);
  }
  setLocale('pt-BR');
});

test('i18n: interpolacao, plural (tn) e fallback', () => {
  setLocale('pt-BR');
  assert.equal(t('scanFoundOne', { n: 1, s: '1.0' }), 'Scan concluído: 1 host em 1.0 s');
  assert.equal(t('scanFoundMany', { n: 3, s: '1.0' }), 'Scan concluído: 3 hosts em 1.0 s');
  assert.equal(tn('scanFoundOne', 'scanFoundMany', 1, { n: 1, s: '2.0' }), 'Scan concluído: 1 host em 2.0 s');
  assert.equal(tn('scanFoundOne', 'scanFoundMany', 4, { n: 4, s: '2.0' }), 'Scan concluído: 4 hosts em 2.0 s');
  assert.equal(t('noExisteEssaChave'), 'noExisteEssaChave');
  setLocale('en');
  assert.equal(t('scanFoundOne', { n: 1, s: '1.0' }), 'Scan finished: 1 host in 1.0 s');
  assert.equal(tn('scanFoundOne', 'scanFoundMany', 4, { n: 4, s: '2.0' }), 'Scan finished: 4 hosts in 2.0 s');
  assert.equal(t('navGithub'), 'Send to GitHub');
  setLocale('es');
  assert.equal(t('navGithub'), 'Enviar a GitHub');
  assert.equal(tn('scanFoundOne', 'scanFoundMany', 4, { n: 4, s: '2.0' }), 'Escaneo terminado: 4 hosts en 2.0 s');
  // idioma invalido -> fallback pt-BR
  setLocale('fr-FR');
  assert.equal(getLocale(), 'pt-BR');
  assert.equal(t('navInstall'), 'Instalar Miragem');
  // interpolacao sem variavel mantem placeholder
  setLocale('en');
  assert.equal(t('scanFoundMany', { n: 2 }), 'Scan finished: 2 hosts in {s} s');
  setLocale('pt-BR');
});

test('i18n: deteccao inicial (storage > navigator > fallback pt-BR)', () => {
  assert.equal(normalizeLocale('pt'), 'pt-BR');
  assert.equal(normalizeLocale('pt-PT'), 'pt-BR');
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('es_AR'), 'es');
  assert.equal(normalizeLocale('fr'), '');
  assert.equal(detectLocale({ stored: 'es', navigatorLang: 'en-US' }), 'es');
  assert.equal(detectLocale({ stored: 'xx', navigatorLang: 'en-GB' }), 'en');
  assert.equal(detectLocale({ stored: null, navigatorLang: 'es-MX' }), 'es');
  assert.equal(detectLocale({ stored: null, navigatorLang: 'pt-BR' }), 'pt-BR');
  assert.equal(detectLocale({ stored: null, navigatorLang: 'pt-PT' }), 'pt-BR');
  assert.equal(detectLocale({ stored: null, navigatorLang: 'fr-FR' }), 'pt-BR');
  assert.equal(detectLocale({ stored: null, navigatorLang: '' }), 'pt-BR');
  assert.equal(detectLocale({ stored: null, navigatorLang: 'fr-FR', fallback: 'en' }), 'en');
});

test('i18n: todas as chaves usadas em t()/tn()/data-i18n existem nos 3 idiomas', () => {
  const files = [
    'www/index.html', 'www/app.js', 'www/native.js',
    'www/core/portal.js', 'www/core/discovery.js', 'www/core/manager.js', 'www/core/kernels.js', 'www/core/binary.js',
    'www/core/u501.js', 'www/core/github.js', 'www/core/http.js', 'www/core/ecp.js', 'www/core/digest.js', 'www/core/bytes.js', 'www/core/guides.js',
    'www/core/updates.js', 'www/core/onboarding.js', 'www/core/autoport.js', 'www/core/kernel_engine.js', 'www/core/payload.js', 'www/core/persistence.js', 'www/core/privacy.js', 'www/core/store.js',
    'electron/node-io.mjs', 'electron/main.mjs',
  ];
  const used = new Set();
  for (const rel of files) {
    const s = fs.readFileSync(path.join(STUDIO, rel), 'utf8');
    for (const m of s.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)) used.add(m[1]);
    for (const m of s.matchAll(/\btn\('([A-Za-z0-9_]+)',\s*'([A-Za-z0-9_]+)'/g)) { used.add(m[1]); used.add(m[2]); }
    for (const m of s.matchAll(/data-i18n(?:-ph|-title|-aria|-html|-option)?="([A-Za-z0-9_]+)"/g)) used.add(m[1]);
  }
  assert.ok(used.size > 250, `chaves detectadas: ${used.size}`);
  const missing = [];
  for (const k of used) for (const loc of ['pt-BR', 'en', 'es']) if (!hasKey(k, loc)) missing.push(`${loc}:${k}`);
  assert.deepEqual(missing, []);
  // guias dinamicos (steps, ecp keys, format help)
  for (let n = 1; n <= 6; n++) for (const loc of ['pt-BR', 'en', 'es']) { assert.ok(hasKey(`gingaStep${n}Title`, loc)); assert.ok(hasKey(`gingaStep${n}Desc`, loc)); }
  for (let n = 1; n <= 5; n++) for (const loc of ['pt-BR', 'en', 'es']) { assert.ok(hasKey(`pjStep${n}Title`, loc)); assert.ok(hasKey(`pjStep${n}Desc`, loc)); }
});

test('i18n: HTML estatico nao tem texto PT hardcoded fora de data-i18n (marca/icones permitidos)', () => {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const { document } = parseHTML(html);
  const allowed = new Set(['Miragem', 'STUDIO', 'Miragem Studio', '·', '—', '→', '▾', '●', '◉', '⇩', '✦', '⌬', '↗', '▦']);
  const offenders = [];
  const walk = (node, covered) => {
    if (node.nodeType === 1) {
      const tag = node.tagName.toLowerCase();
      if (['script', 'style', 'head'].includes(tag)) return;
      const cov = covered || node.hasAttribute('data-i18n') || node.hasAttribute('data-i18n-html');
      for (const ch of node.childNodes) walk(ch, cov);
      return;
    }
    if (node.nodeType === 3) {
      if (covered) return;
      const txt = node.textContent.trim();
      if (!txt) return;
      if (/^[\d\s.,:;!?()\-–—/|+%#&]+$/.test(txt)) return;
      if (allowed.has(txt)) return;
      // valores tecnicos iniciais de campos/selects
      if (/^[0-9.]+$/.test(txt)) return;
      offenders.push(txt.slice(0, 80));
    }
  };
  walk(document.documentElement, false);
  assert.deepEqual(offenders, [], 'textos visiveis sem data-i18n: ' + offenders.join(' | '));
  // todo data-i18n aponta para chave existente
  for (const el of document.querySelectorAll('[data-i18n],[data-i18n-html],[data-i18n-ph],[data-i18n-title],[data-i18n-aria],[data-i18n-option]')) {
    for (const attr of ['data-i18n', 'data-i18n-html', 'data-i18n-ph', 'data-i18n-title', 'data-i18n-aria', 'data-i18n-option']) {
      const v = el.getAttribute(attr);
      if (v) assert.ok(hasKey(v, 'pt-BR') && hasKey(v, 'en') && hasKey(v, 'es'), `${attr}=${v}`);
    }
  }
});

test('i18n: applyStaticTranslations atualiza a UI estatica ao alternar pt-BR/en/es', () => {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const { document } = parseHTML(html);
  setLocale('en');
  applyStaticTranslations(document);
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.querySelector('[data-view="connect"] b').textContent, 'Connect');
  assert.equal(document.querySelector('[data-view="install"] b').textContent, 'Install Miragem');
  assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Send to GitHub');
  assert.equal(document.getElementById('view-title').textContent, 'Connect');
  assert.equal(document.getElementById('btn-detect').textContent, 'Detect TV');
  assert.equal(document.getElementById('btn-scan').textContent, 'Scan LAN');
  assert.equal(document.getElementById('ip-input').getAttribute('placeholder'), '192.168.18.76');
  assert.equal(document.getElementById('digest-user').getAttribute('placeholder'), null);
  assert.match(document.querySelector('[data-i18n-html="installHint"]').innerHTML, /Check for Update/);
  assert.equal(document.querySelector('[data-i18n-html="installHint"]').textContent.includes('Se o portal'), false);
  assert.equal(document.getElementById('btn-gh-send').textContent, 'Send via API');
  assert.equal(document.getElementById('digest-pass').getAttribute('placeholder'), '••••••••');
  setLocale('es');
  applyStaticTranslations(document);
  assert.equal(document.documentElement.lang, 'es');
  assert.equal(document.querySelector('[data-view="connect"] b').textContent, 'Conectar');
  assert.equal(document.querySelector('[data-view="install"] b').textContent, 'Instalar Miragem');
  assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Enviar a GitHub');
  assert.equal(document.getElementById('btn-detect').textContent, 'Detectar TV');
  assert.equal(document.getElementById('btn-scan').textContent, 'Escanear LAN');
  assert.equal(document.getElementById('view-sub').textContent, 'Descubre la TV en la red y consulta root, portal dev, manager y shells.');
  setLocale('pt-BR');
  applyStaticTranslations(document);
  assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Enviar pro GitHub');
  assert.equal(document.getElementById('btn-detect').textContent, 'Detectar TV');
  assert.match(document.querySelector('[data-i18n-html="installHint"]').innerHTML, /Se o portal responder/);
});

test('i18n: app.js ao vivo (linkedom) alterna idioma pelo seletor, persiste e atualiza UI dinamica', async () => {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const { window, document } = parseHTML(html);
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  localStorage.setItem(STORAGE_KEY, 'pt-BR');
  // stubs de ambiente web para o app rodar no linkedom (fallback sem transporte nativo)
  window.localStorage = localStorage;
  Object.defineProperty(window.navigator, 'language', { value: 'pt-BR', configurable: true });
  window.scrollTo = () => {};
  const prev = { window: globalThis.window, document: globalThis.document, localStorage: globalThis.localStorage, navigator: globalThis.navigator };
  globalThis.window = window;
  globalThis.document = document;
  try { Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true, writable: true }); } catch { globalThis.localStorage = localStorage; }
  try {
    const appUrl = pathToFileURL(path.join(STUDIO, 'www/app.js')).href + '?i18n-test=' + Date.now();
    await import(appUrl);
    for (let i = 0; i < 80 && !document.querySelectorAll('#lang-select option').length; i++) await new Promise((r) => setTimeout(r, 25));
    const sel = document.getElementById('lang-select');
    assert.equal(sel.querySelectorAll('option').length, 3);
    for (let i = 0; i < 80 && document.getElementById('onboarding-overlay').classList.contains('hidden'); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(sel.value, 'pt-BR');
    const pick = (v) => { for (const o of sel.querySelectorAll('option')) { if (o.value === v) o.setAttribute('selected', ''); else o.removeAttribute('selected'); } };
    // estado inicial em pt-BR (primeiro uso: wizard visivel)
    assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Enviar pro GitHub');
    assert.equal(document.getElementById('view-title').textContent, 'Conectar');
    assert.equal(document.getElementById('onboarding-overlay').classList.contains('hidden'), false);
    assert.equal(document.querySelector('#onboarding-overlay .wizard-step[data-wstep="1"] h1').textContent, 'Bem-vindo ao Miragem Studio');
    assert.equal(document.querySelectorAll('#wizard-lang-select option').length, 3);
    assert.ok(document.querySelector('#wizard-actions [data-wact="next"]'));
    // campo de senha vazio por padrao; conectar sem senha exige preenchimento
    assert.equal(document.getElementById('digest-pass').value, '');
    document.getElementById('ip-input').value = '127.0.0.1';
    document.getElementById('btn-detect').click();
    await new Promise((r) => setTimeout(r, 20));
    assert.match(document.getElementById('toast').textContent, /senha do portal dev/i);
    assert.match(document.getElementById('toast').textContent, /não tem senha padr/i);
    // troca para ingles via seletor
    pick('en');
    sel.dispatchEvent(new window.Event('change'));
    assert.equal(sel.value, 'en');
    assert.equal(store.get(STORAGE_KEY), 'en');
    assert.equal(document.querySelector('[data-view="connect"] b').textContent, 'Connect');
    assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Send to GitHub');
    assert.equal(document.querySelector('[data-view="kernel"] b').textContent, 'Kernel / Offsets');
    assert.equal(document.getElementById('view-title').textContent, 'Connect');
    assert.equal(document.getElementById('btn-detect').textContent, 'Detect TV');
    assert.equal(document.getElementById('btn-copy')?.textContent || document.querySelector('#btn-log-copy').textContent, 'Copy');
    assert.equal(document.querySelector('#ginga-steps li b').textContent, 'Make sure the TV has Ginga (DTV Play)');
    assert.match(document.querySelector('[data-i18n="sideWarn"]').textContent, /Research on your own TV/);
    assert.equal(document.getElementById('btn-file-pick').textContent, 'Choose file...');
    assert.equal(document.getElementById('btn-gh-send').textContent, 'Send via API');
    assert.equal(document.querySelector('#onboarding-overlay .wizard-step[data-wstep="1"] h1').textContent, 'Welcome to Miragem Studio');
    assert.equal(document.querySelector('#onboarding-overlay .wizard-action, #wizard-actions [data-wact="next"]').textContent, 'Continue');
    assert.equal(document.getElementById('apps-list').textContent.trim(), 'Click "List apps".');
    // troca para espanhol
    pick('es');
    sel.dispatchEvent(new window.Event('change'));
    assert.equal(store.get(STORAGE_KEY), 'es');
    assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Enviar a GitHub');
    assert.equal(document.getElementById('btn-detect').textContent, 'Detectar TV');
    assert.equal(document.querySelector('#ginga-steps li b').textContent, 'Confirma que la TV tiene Ginga (DTV Play)');
    assert.equal(document.getElementById('btn-gh-send').textContent, 'Enviar vía API');
    assert.equal(document.querySelector('#onboarding-overlay .wizard-step[data-wstep="1"] h1').textContent, 'Bienvenido a Miragem Studio');
    // troca de volta para pt-BR
    pick('pt-BR');
    sel.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelector('[data-view="github"] b').textContent, 'Enviar pro GitHub');
    assert.equal(document.querySelector('#ginga-steps li b').textContent, 'Confirme que a TV tem Ginga (DTV Play)');
    assert.equal(document.getElementById('btn-detect').textContent, 'Detectar TV');
    // fallback: setLocale invalido cai para pt-BR
    setLocale('de-DE');
    assert.equal(getLocale(), 'pt-BR');
  } finally {
    globalThis.window = prev.window;
    globalThis.document = prev.document;
    if (prev.localStorage === undefined) { try { delete globalThis.localStorage; } catch { /* ignore */ } } else { try { Object.defineProperty(globalThis, 'localStorage', { value: prev.localStorage, configurable: true, writable: true }); } catch { /* ignore */ } }
    setLocale('pt-BR');
  }
});
