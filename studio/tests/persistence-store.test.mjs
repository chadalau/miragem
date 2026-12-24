import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  validateTargetEnvForDevice, evaluatePersistenceCapability, extractRootPersistScriptFromZip,
  buildPersistenceTweaksScript, parseTweaksRunResponse, runPersistenceAction, getPersistenceStatus,
  persistenceStateLabelKey, persistenceCapabilityLabelKey,
} from '../www/core/persistence.js';
import {
  parseStoreCatalog, normalizeStoreApp, resolveAppPackageUrl, storeBaseUrl, parseInstalledApps,
  parseSlotsPayload, filterSafeSlots, applyInstalledState, fetchStoreCatalog, getStoreManagerState,
  installStoreApp, removeStoreAppEndpoint, storeErrorKeyFromStatus, DEFAULT_STORE_URL,
} from '../www/core/store.js';
import { targetEnvFromTarget } from '../www/core/payload.js';
import { normalizePrivacyStatus, privacyStatusKey, privacyIsOn, privacyCanAct, fetchPrivacyStatus, runPrivacyAction } from '../www/core/privacy.js';
import { bytesToBase64, utf8Encode, utf8Decode, base64ToBytes } from '../www/core/bytes.js';
import { KERNELS, STUDIO_DIR } from './helpers.mjs';

const REPO = path.resolve(STUDIO_DIR, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const dec = new TextDecoder();
const enc = new TextEncoder();

function derivedTarget() {
  const tg = JSON.parse(JSON.stringify(KERNELS.targets.find((x) => x.ghostlock_version === 2)));
  tg.id = 'derived-test-99';
  tg.model = 'Derived TV';
  tg.os = '15.3.4.9999';
  tg.build = 'DDG.34E09999A';
  tg.build_suffix = '34E09999A';
  tg.kernel = '9.9.99';
  tg.arch = 'armv7';
  return tg;
}
function legacyTarget() {
  return JSON.parse(JSON.stringify(KERNELS.targets.find((x) => x.id === 'h536x-15.0.4.5537')));
}
function jsonResp(obj, status = 200) {
  return { status, headers: { 'content-type': 'application/json' }, bodyBase64: bytesToBase64(utf8Encode(typeof obj === 'string' ? obj : JSON.stringify(obj))), url: '' };
}

test('persistencia: validateTargetEnvForDevice valida alvo derivado (TODO/faixa/kernel/build/grsec bloqueiam)', () => {
  const t = derivedTarget();
  const env = targetEnvFromTarget(t);
  const dev = { kernel: '9.9.99', buildInfo: 'DDG.34E09999A_@20260101' };
  const ok = validateTargetEnvForDevice(env, dev);
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.id, 'derived-test-99');
  assert.equal(ok.env.ghostlock_version, '2');
  const cases = [
    env.replace('kernel=9.9.99', 'kernel=4.9.118'),
    env.replace('build=DDG.34E09999A', 'build=DDG.04E05537A').replace('build_suffix=34E09999A', 'build_suffix=04E05537A'),
    env.replace('_stext=0x80100000', '_stext=TODO'),
    env.replace(/task_cred=0x[0-9a-f]+/, 'task_cred=0x9000'),
    env.replace(/grsec_lock=0x[0-9a-f]+/, 'grsec_lock=0x8091e575'),
    env.replace(/page_offset=0x[0-9a-f]+/, 'page_offset=0x10000000'),
    env.replace(/thread_size=0x[0-9a-f]+/, 'thread_size=0x3000'),
    env.replace(/flag\.chroot_caps=0x[0-9a-f]+/, 'flag.chroot_caps=0x200000'),
    env.replace(/^ghost_buf=.*$/m, ''),
    env.replace(/^ghostlock_version=2$/m, 'ghostlock_version=1'),
    env.replace(/^ghostlock_version=2$/m, ''),
    env.replace(/^ghost_buf=0x8088aa2c$/m, 'ghost_buf=0x8088aa2d'),
    '',
  ];
  for (const bad of cases) {
    const v = validateTargetEnvForDevice(bad, dev);
    assert.equal(v.ok, false, bad.slice(0, 100));
  }
  assert.equal(validateTargetEnvForDevice(env.replace('id=derived-test-99', 'id=derived-test-99\n# TODO x'), dev).ok, false);
  // v1 legacy 15.0.4: aceito apenas com version=1 e sem campos v2
  const leg = legacyTarget();
  const legEnv = targetEnvFromTarget(leg);
  const legDev = { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007' };
  const lok = validateTargetEnvForDevice(legEnv, legDev);
  assert.equal(lok.ok, true, lok.reason);
  assert.equal(lok.env.ghostlock_version, '1');
  assert.equal(lok.env.offsets.ghost_buf, undefined);
  for (const bad of [
    legEnv.replace(/^ghostlock_version=1$/m, 'ghostlock_version=2'),
    legEnv.replace(/^ghostlock_version=1$/m, ''),
    legEnv + 'ghost_buf=0x8088aa2c\n',
    legEnv.replace('id=h536x-15.0.4.5537', 'id=outro-alvo'),
  ]) {
    const v = validateTargetEnvForDevice(bad, legDev);
    assert.equal(v.ok, false, bad.slice(0, 100));
  }
});

test('persistencia: capacidade por mecanismo (validated/experimental/needs_port/unsupported) e confirmacao experimental', () => {
  const base = { checks: { s20: true, s20_hook: true, s20_alloc: true, nvram_rw: true, nvram_yaffs: true, busybox: true, busybox_setsid: true, su_app: true }, root: true };
  const noMech = evaluatePersistenceCapability({ ...base, checks: { ...base.checks, s20: false }, kernel: '4.9.118', build_info: 'G1G.04E05537A' });
  assert.equal(noMech.mechanismPresent, false);
  assert.equal(noMech.state, 'unsupported');
  assert.equal(noMech.canEnable, false);

  const validated = evaluatePersistenceCapability({ ...base, kernel: '4.9.118', build_info: 'DDG.04E05537A_@20251007' });
  assert.equal(validated.state, 'validated');
  assert.equal(validated.targetValidated, true);
  assert.equal(validated.payloadAvailable, true);
  assert.equal(validated.canEnable, true);
  assert.equal(validated.requiresExperimentalConfirm, false);
  assert.equal(validated.hookPath, '');

  const t = derivedTarget();
  const exp = evaluatePersistenceCapability({ ...base, kernel: '9.9.99', build_info: 'DDG.34E09999A_@20260101', target_env: targetEnvFromTarget(t) });
  assert.equal(exp.state, 'experimental');
  assert.equal(exp.payloadAvailable, true);
  assert.equal(exp.targetId, 'derived-test-99');
  assert.equal(exp.requiresExperimentalConfirm, true);
  assert.equal(exp.canEnable, true);

  const expFromDerived = evaluatePersistenceCapability({ ...base, kernel: '9.9.99', build_info: 'DDG.34E09999A_@20260101' }, { derivedTarget: t });
  assert.equal(expFromDerived.state, 'experimental');
  assert.equal(expFromDerived.payloadSource, 'derived-target');

  const needsPort = evaluatePersistenceCapability({ ...base, kernel: '9.9.99', build_info: 'DDG.34E09999A_@20260101', target_env: targetEnvFromTarget(t).replace('kernel=9.9.99', 'kernel=4.9.118') });
  assert.equal(needsPort.state, 'needs_port');
  assert.equal(needsPort.canEnable, false);
  assert.match(needsPort.reason, /kernel|divergente/i);

  const noRoot = evaluatePersistenceCapability({ ...base, root: false, kernel: '4.9.118', build_info: 'DDG.04E05537A_@20251007' }, { root: false });
  assert.equal(noRoot.canEnable, false);
  assert.equal(noRoot.reasonKey, 'persistReasonNeedRoot');
  assert.ok(persistenceStateLabelKey('enabled').length > 3);
  assert.ok(persistenceCapabilityLabelKey('needs_port').length > 3);
});

test('persistencia: script embutido no ZIP, wrapper tweaks e fallback /api/persistence -> tweaks', async () => {
  const zip = path.join(STUDIO_DIR, 'www', 'resources', 'miragem-roku.zip');
  const bytes = new Uint8Array(fs.readFileSync(zip));
  const script = extractRootPersistScriptFromZip(bytes);
  assert.ok(script.includes('root_persist_tv.sh'));
  assert.ok(script.includes('MIRAGEM_RP_BASE'));
  assert.ok(script.includes('needs_port'));
  assert.ok(script.includes('experimental'));
  const b64 = buildPersistenceTweaksScript(script, { action: 'enable', allowExperimental: true });
  const full = utf8Decode(base64ToBytes(b64));
  assert.match(full, /MIRAGEM_RP_ACTION=enable/);
  assert.match(full, /MIRAGEM_RP_ALLOW_EXPERIMENTAL=1/);
  assert.match(full, /MIRAGEM_RP_PKG_ZIP=\/nvram\/incoming\/dev.zip/);
  const inner = { ok: true, state: 'validated', persist_state: 'enabled', mechanism_present: true, target_validated: true, payload_available: true, kernel: '4.9.118', build_info: 'DDG.04E05537A', attempts: 0, hook: 'enabled', root: true };
  const parsed = parseTweaksRunResponse({ ok: true, rc: 0, output: JSON.stringify(inner) });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.inner.state, 'validated');

  const calls = [];
  const stub = {
    async http(p) {
      calls.push(p);
      // miragemd antigo responde 200 {"ok":false,"msg":"acao desconhecida"}
      if (p.url.includes('/api/persistence')) return jsonResp({ ok: false, msg: 'acao desconhecida' }, 200);
      if (p.url.includes('/api/tweaks/run')) return jsonResp({ ok: true, rc: 0, output: JSON.stringify(inner) });
      return jsonResp({}, 404);
    },
  };
  const st = await getPersistenceStatus(stub, '127.0.0.1', { scriptText: script, root: true });
  assert.equal(st.ok, true);
  assert.equal(st.source, 'tweaks');
  assert.equal(st.capability.state, 'validated');
  assert.equal(st.capability.persistState, 'enabled');
  assert.equal(calls.some((c) => c.url.endsWith('/api/persistence')), true);
  assert.equal(calls.some((c) => c.url.endsWith('/api/tweaks/run') && c.method === 'POST'), true);
  const form = dec.decode(base64ToBytes(calls[calls.length - 1].bodyBase64));
  assert.match(form, /id=rootpersist-status/);
  assert.match(form, /kind=restore/);
  assert.match(form, /script=/);

  const act = await runPersistenceAction(stub, '127.0.0.1', { action: 'enable', scriptText: script, allowExperimental: true });
  assert.equal(act.ok, true);
  const form2 = dec.decode(base64ToBytes(calls[calls.length - 1].bodyBase64));
  assert.match(form2, /id=rootpersist&/);
  assert.match(form2, /kind=install/);
});

test('loja: catalogo 6 apps, URL de pacote, JSON invalido, 403 e offline', async () => {
  const apps = [
    { id: 'doom', name: 'Doom NDK', version: '1.0.4', package: 'doom.zip', url: 'packages/doom.zip', size: 10, md5: 'a'.repeat(32), requires_root: true, experimental: true },
    { id: 'miragem', name: 'Miragem NDK', version: '0.1.0', url: 'packages/miragem-ndk.zip' },
    { id: 'quake', name: 'Quake', version: '1.0.1', url: 'packages/quake.zip' },
    { id: 'fruitninja', name: 'Fruit Ninja', version: '1.0.1', url: 'packages/fruitninja.zip' },
    { id: 'xash3d', name: 'Half-Life (Xash3D)', version: '1.0.1', url: 'packages/xash3d.zip' },
    { id: 'retro', name: 'Retro Arcade', version: '1.0.0', kind: 'app', url: 'packages/retro.zip', size: 1234, md5: 'b'.repeat(32) },
    { id: 'bad id!', name: 'Bad' },
  ];
  const parsed = parseStoreCatalog(JSON.stringify({ schema: 1, name: 'Miragem Apps', updated: '2026-12-22', apps }), { baseUrl: 'https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main', repoName: 'GitHub', repoUrl: DEFAULT_STORE_URL });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.apps.length, 6);
  assert.deepEqual(parsed.apps.map((a) => a.id), ['doom', 'miragem', 'quake', 'fruitninja', 'xash3d', 'retro']);
  assert.equal(parsed.apps[0]._pkgUrl, 'https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/packages/doom.zip');
  assert.equal(parsed.apps[5]._pkgUrl, 'https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/packages/retro.zip');
  assert.equal(parsed.errors.length, 1);
  assert.equal(parseStoreCatalog('not-json').ok, false);
  assert.equal(parseStoreCatalog('{"name":"x"}').errorKey, 'storeErrNoApps');
  assert.equal(storeBaseUrl('https://x.dev/main/index.json'), 'https://x.dev/main');
  assert.equal(resolveAppPackageUrl({ url: 'packages/a.zip' }, 'https://x/main'), 'https://x/main/packages/a.zip');
  assert.equal(normalizeStoreApp({ id: '..', name: 'x' }), null);
  assert.equal(storeErrorKeyFromStatus(403), 'storeErr403');
  assert.equal(storeErrorKeyFromStatus(404), 'storeErr404');
  assert.equal(storeErrorKeyFromStatus(503), 'storeErrServer');

  const r403 = await fetchStoreCatalog({ async http() { return jsonResp('forbidden', 403); } }, { storeUrl: DEFAULT_STORE_URL });
  assert.equal(r403.ok, false);
  assert.equal(r403.forbidden, true);
  assert.equal(r403.errorKey, 'storeErr403');
  const off = await fetchStoreCatalog({ async http() { throw new Error('offline'); } }, { storeUrl: DEFAULT_STORE_URL });
  assert.equal(off.ok, false);
  assert.equal(off.offline, true);
  assert.equal(off.errorKey, 'storeErrOffline');
  const good = await fetchStoreCatalog({ async http() { return jsonResp({ apps }); } }, { storeUrl: DEFAULT_STORE_URL });
  assert.equal(good.ok, true);
  assert.equal(good.apps.length, 6);
});

test('loja: slots seguros (exclui protegidos/visiveis/volateis/dev), estado de apps e acoes via manager', async () => {
  const slotsPayload = { ok: true, slots: [
    { value: '696778', title: 'Hidden theme', kind: 'theme', hidden: true, safe: true, recommended: true, protected: false, used_by: '' },
    { value: '5534', title: 'Clock', kind: 'screensaver', hidden: false, safe: true, protected: false, used_by: '' },
    { value: '709724', title: 'Protected', kind: 'app', hidden: true, safe: true, protected: true, used_by: '' },
    { value: '1001', title: 'Used', kind: 'ndk', hidden: true, safe: true, protected: false, used_by: 'Doom' },
    { value: 'dev', title: 'Dev', kind: 'app', hidden: true, safe: true, protected: false, used_by: '' },
  ] };
  const slots = parseSlotsPayload(slotsPayload);
  const safe = filterSafeSlots(slots);
  assert.deepEqual(safe.map((s) => s.value), ['696778']);
  const installed = parseInstalledApps({ ok: true, status: { installed: [
    { id: 'retro', slot: '709724', live: true, title: 'Retro Arcade', version: '1.0.0' },
    { id: 'doom', slot: '696778', live: false },
  ] }, slots: slotsPayload.slots });
  assert.equal(installed.retro.live, true);
  assert.equal(installed.retro.slot, '709724');
  assert.equal(installed.doom.live, false);
  const app = normalizeStoreApp({ id: 'retro', name: 'Retro Arcade', url: 'packages/retro.zip', size: 1234, md5: 'b'.repeat(32) }, { baseUrl: 'https://x/main' });
  const merged = applyInstalledState([app], installed);
  assert.equal(merged[0].installed, true);
  assert.equal(merged[0].slot, '709724');

  const calls = [];
  const zipBytes = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
  const { md5 } = await import('../www/core/bytes.js');
  app.md5 = md5(zipBytes);
  app.size = zipBytes.length;
  const stub = {
    async http(p) {
      calls.push(p);
      if (p.url.includes('/api/store/package/retro')) return jsonResp({ ok: true, id: 'retro', bytes: zipBytes.length, path: '/tmp/miragem/store/packages/retro.zip' });
      if (p.url.includes('/api/apps/install/retro')) return jsonResp({ ok: true, id: 'retro', kind: 'install', slot: '696778', rc: 0, output: JSON.stringify({ ok: true, slot: '696778', already: false }) });
      if (p.url.includes('/api/apps/remove/retro')) return jsonResp({ ok: true, id: 'retro', kind: 'remove', rc: 0, output: JSON.stringify({ ok: true, slot: '709724' }) });
      if (p.url.includes('/api/apps')) return jsonResp({ ok: true, helper: true, status: { installed: [{ id: 'retro', slot: '709724', live: true }] }, slots: slotsPayload.slots });
      if (p.url.endsWith('packages/retro.zip')) return { status: 200, headers: {}, bodyBase64: bytesToBase64(zipBytes) };
      return jsonResp({}, 404);
    },
  };
  const logs = [];
  const res = await installStoreApp(stub, '127.0.0.1', { app, slot: '', onProgress: (m, lv) => logs.push([lv, m]) });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.slot, '696778');
  assert.equal(res.pkgBytes, zipBytes.length);
  assert.equal(calls.some((c) => c.url.endsWith('/api/store/package/retro') && c.method === 'POST'), true);
  const installCall = calls.find((c) => c.url.includes('/api/apps/install/retro'));
  assert.ok(installCall);
  assert.equal(installCall.url.includes('?slot='), false);
  assert.ok(logs.some(([lv, m]) => lv === 'ok' && /instalad/i.test(m)));
  // slot invalido/protegido bloqueia antes de rede
  const bad = await installStoreApp(stub, '127.0.0.1', { app, slot: 'dev' });
  assert.equal(bad.ok, false);
  const rm = await removeStoreAppEndpoint(stub, '127.0.0.1', { id: 'retro' });
  assert.equal(rm.ok, true);
  const state = await getStoreManagerState(stub, '127.0.0.1');
  assert.equal(state.ok, true);
  assert.equal(state.installed.retro.live, true);
  assert.equal(filterSafeSlots(state.slots).length, 1);
  // download 403/offline tratados
  const app403 = { ...app, _pkgUrl: 'https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main/packages/retro.zip', _base: 'https://raw.githubusercontent.com/teogabrielofc/miragem-apps/main' };
  const stub403 = { async http(p) { if (p.url.includes('raw.githubusercontent.com')) return jsonResp('forbidden', 403); return jsonResp({}, 500); } };
  const r403 = await installStoreApp(stub403, '127.0.0.1', { app: app403, slot: '' });
  assert.equal(r403.ok, false);
  assert.equal(r403.errorKey, 'storeErr403');
});

test('UI/wiring Studio 1.1.1: aba Loja, wizard passo 6 com persistencia/Privacy, card no Manager', () => {
  const html = read('studio/www/index.html');
  const app = read('studio/www/app.js');
  const pkg = JSON.parse(read('studio/package.json'));
  const guides = read('studio/www/core/guides.js');
  assert.equal(pkg.version, '1.1.1');
  assert.ok(guides.includes("APP_VERSION = '1.1.1'"));
  assert.ok(guides.includes("MIRAGEM_APP_VERSION = '1.2.11'"));
  assert.ok(html.includes('data-view="store"'));
  assert.ok(html.includes('id="view-store"'));
  assert.ok(html.includes('id="store-list"'));
  assert.ok(html.includes('id="store-slot"'));
  assert.ok(html.includes('id="persist-tile"'));
  assert.ok(html.includes('id="privacy-tile"'));
  assert.ok(html.includes('id="store-hub-tile"'));
  assert.ok(html.includes('id="wiz-persist-check"'));
  assert.ok(html.includes('id="wiz-privacy-check"'));
  assert.ok(app.includes('loadStoreCatalog'));
  assert.ok(app.includes('storeInstallSelected'));
  assert.ok(app.includes('storeRemoveSelected'));
  assert.ok(app.includes('filterSafeSlots'));
  assert.ok(app.includes('runPersistenceActionUi'));
  assert.ok(app.includes('runPrivacyActionUi'));
  assert.ok(app.includes('loadPrivacyState'));
  assert.ok(app.includes('maybeApplyPendingPrivacy'));
  assert.ok(html.includes('id="btn-privacy-enable"'));
  assert.ok(html.includes('id="btn-privacy-disable"'));
  assert.ok(html.includes('id="btn-privacy-refresh"'));
  assert.ok(app.includes('enterStep6'));
  assert.ok(app.includes('loadWizardStep6Data'));
  const managerJs = read('studio/www/core/manager.js');
  assert.ok(managerJs.includes('getPrivacy'));
  assert.ok(managerJs.includes('managerPrivacyAction'));
  assert.ok(managerJs.includes('/api/privacy'));
  const privJs = read('studio/www/core/privacy.js');
  assert.ok(privJs.includes('normalizePrivacyStatus'));
  assert.ok(privJs.includes('/api/privacy') || privJs.includes('runPrivacyAction'));
  // fluxo antigo de app/zip removido do Studio
  for (const src of [html, app, read('studio/www/core/privacy.js'), read('studio/www/core/locales/pt-BR.js'), read('studio/www/core/locales/en.js'), read('studio/www/core/locales/es.js')]) {
    assert.equal(src.includes('installPrivacyApp'), false);
    assert.equal(src.includes('miragem-privacy.zip'), false);
    assert.equal(src.includes('Dumb TV'), false);
  }
  // after_root dos dois fluxos com Privacy ELF (config allowlist + legado)
  for (const f of ['tools/roku_after_root.sh', 'tools/legacy_h536x/roku_after_root.sh']) {
    const ar = read(f);
    assert.ok(ar.includes('privacy_boot_autostart'));
    assert.ok(ar.includes('autostart.conf'));
    assert.ok(ar.includes('/nvram/miragem/bin/miragem-privacy'));
  }
  // versao C/Android bump ja no working tree
  assert.match(read('studio/android/app/build.gradle'), /versionCode 14/);
  assert.match(read('studio/android/app/build.gradle'), /versionName "1\.1\.1"/);
});

test('Privacy ELF: /api/privacy status/acoes e fallback /api/persistence (manager antigo)', async () => {
  const sample = {
    ok: true, implementation: 'elf', version: '2.0.0', applied: true, pref: 'on', state: 'active',
    superroot: true, limited: true, limitations: ['firewall_payload_unavailable', 'ipv6_unavailable'],
    firewall: { v4: true, v6: false, rules: 8, hits: 0, mode: 'sinkhole_only', payload: false, target: 'drop', v4_supported: true, v6_supported: false },
    dns: { system_hosts: true, dnsmasq_hosts: true, dnsmasq: true },
    linkdb: { ok: true, matched: 11, total: 11, persisted: true, real_access: true },
    config: { path: '/nvram/miragem/autostart.conf', exists: true, valid: true, enabled: true, binary_ok: true, error: '' },
    legacy: false, boot_enabled: true,
  };
  const calls = [];
  const stub = {
    async http(p) {
      calls.push(p);
      if (p.url.endsWith('/api/privacy') && (!p.method || p.method === 'GET')) return jsonResp(sample);
      if (p.url.endsWith('/api/privacy') && p.method === 'POST') {
        const body = dec.decode(base64ToBytes(p.bodyBase64 || ''));
        if (body.includes('action=disable')) return jsonResp({ ok: true, action: 'disable', command: 'restore', rc: 0, config_written: true, status: { ...sample, applied: false, state: 'disabled', pref: 'off', boot_enabled: false } });
        return jsonResp({ ok: true, action: 'enable', command: 'apply', rc: 0, config_written: true, status: sample });
      }
      return jsonResp({}, 404);
    },
  };
  const got = await fetchPrivacyStatus(stub, '127.0.0.1');
  assert.equal(got.ok, true);
  assert.equal(got.status.available, true);
  assert.equal(got.status.limited, true);
  assert.equal(privacyStatusKey(got.status), 'privacyStateActiveLimited');
  assert.equal(privacyIsOn(got.status), true);
  assert.equal(privacyCanAct(got.status), true);
  assert.equal(got.status.firewall.mode, 'sinkhole_only');
  assert.equal(got.status.linkdb.matched, 11);
  assert.equal(got.status.bootEnabled, true);
  assert.equal(privacyStatusKey(normalizePrivacyStatus({ ok: true, state: 'active', limited: false })), 'privacyStateActive');
  assert.equal(privacyStatusKey(normalizePrivacyStatus({ ok: true, state: 'disabled' })), 'privacyStateDisabled');
  assert.equal(privacyStatusKey(normalizePrivacyStatus({ ok: true, state: 'partial' })), 'privacyStatePartial');

  const en = await runPrivacyAction(stub, '127.0.0.1', 'enable');
  assert.equal(en.ok, true);
  assert.equal(en.action, 'enable');
  assert.equal(en.configWritten, true);
  assert.equal(en.status.state, 'active');
  const post = calls.find((c) => c.url.endsWith('/api/privacy') && c.method === 'POST');
  assert.ok(post);
  const body = dec.decode(base64ToBytes(post.bodyBase64 || ''));
  assert.match(body, /action=enable/);

  const dis = await runPrivacyAction(stub, '127.0.0.1', 'disable');
  assert.equal(dis.ok, true);
  assert.equal(dis.status.state, 'disabled');
  assert.equal(privacyIsOn(dis.status), false);

  // manager antigo: /api/privacy responde {"ok":false,msg}; fallback /api/persistence
  const oldCalls = [];
  const oldStub = {
    async http(p) {
      oldCalls.push(p);
      if (p.url.endsWith('/api/privacy')) return jsonResp({ ok: false, msg: 'acao desconhecida' });
      if (p.url.endsWith('/api/persistence')) return jsonResp({ ok: true, mechanism_present: true, privacy: { mode: 'elf', elf: true, config: true, config_enabled: true, legacy: false, installed: false, enabled: '1' } });
      return jsonResp({}, 404);
    },
  };
  const old = await fetchPrivacyStatus(oldStub, '127.0.0.1');
  assert.equal(old.ok, false);
  assert.equal(old.status.available, false);
  assert.equal(privacyStatusKey(old.status), 'privacyStateUnavailable');
  assert.equal(old.fallback.mode, 'elf');
  assert.equal(old.fallback.configEnabled, true);
  assert.equal(oldCalls.some((c) => c.url.endsWith('/api/privacy')), true);
  assert.equal(oldCalls.some((c) => c.url.endsWith('/api/persistence')), true);
});
