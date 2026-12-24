import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseVersion, compareVersions, normalizeVersionTag, selectReleaseAsset, parseGithubRelease,
  checkStudioUpdate, appUpdateState, evaluateSupport,
} from '../www/core/updates.js';
import {
  ONBOARDING_KEY, isOnboardingDone, markOnboardingDone, resetOnboarding, initialScreen, wizardStepMeta, canConnectStep, canContinueAppStep, validIp,
} from '../www/core/onboarding.js';
import { planAutoport, canSafelyRetryRoot, offsetsDerived, buildPortReportJson } from '../www/core/autoport.js';
import { buildKernelDraft, validateDraftAgainstKernels, evaluateCollection } from '../www/core/kernels.js';
import { bytesToBase64, utf8Encode } from '../www/core/bytes.js';
import { t, setLocale, hasKey } from '../www/core/i18n.js';
import { APP_VERSION, MIRAGEM_APP_VERSION } from '../www/core/guides.js';
import { KERNELS, TARGETS, makeFixtureCollection, reportedFixture, STUDIO_DIR, nodeTransport } from './helpers.mjs';

setLocale('pt-BR');

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}
function stubTransport(body, status = 200) {
  return {
    async http() {
      return { status, headers: {}, bodyBase64: bytesToBase64(utf8Encode(typeof body === 'string' ? body : JSON.stringify(body))) };
    },
  };
}

test('versoes: parse, compare e normalizacao de tag', () => {
  assert.deepEqual(parseVersion('v1.0.2'), [1, 0, 2]);
  assert.deepEqual(parseVersion('1.2.0-beta.1'), [1, 2, 0]);
  assert.equal(parseVersion('abc'), null);
  assert.equal(compareVersions('1.0.1', '1.0.2'), -1);
  assert.equal(compareVersions('1.0.2', '1.0.2'), 0);
  assert.equal(compareVersions('1.10.0', '1.2.0'), 1);
  assert.equal(compareVersions('bad', '1.0.2'), 0);
  assert.equal(normalizeVersionTag('v1.0.2'), '1.0.2');
  assert.equal(normalizeVersionTag('release-1.2.3'), '1.2.3');
  assert.equal(normalizeVersionTag('x'), '');
  assert.equal(APP_VERSION, '1.1.1');
  assert.equal(MIRAGEM_APP_VERSION, '1.2.10');
});

test('release do GitHub: seleciona asset por plataforma e detecta versao nova', () => {
  const rel = {
    tag_name: 'v1.0.3', name: 'Miragem Studio 1.0.3', html_url: 'https://github.com/teogabrielofc/miragem/releases/tag/v1.0.3',
    assets: [
      { name: 'Miragem-Studio-1.0.3-win-x64.exe', browser_download_url: 'https://x/win.exe', size: 1 },
      { name: 'Miragem-Studio-1.0.3-win-x64-portable.zip', browser_download_url: 'https://x/win-portable.zip', size: 2 },
      { name: 'Miragem-Studio-1.0.3-android.apk', browser_download_url: 'https://x/app.apk' },
      { name: 'Miragem-Studio-1.0.3-mac-arm64.dmg', browser_download_url: 'https://x/mac.dmg' },
      { name: 'Miragem-Studio-1.0.3-linux-x86_64.AppImage', browser_download_url: 'https://x/linux.AppImage' },
    ],
  };
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.3', platform: 'win' }).available, false);
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.1', platform: 'win' }).available, true);
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.1', platform: 'win' }).downloadUrl, 'https://x/win-portable.zip');
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.1', platform: 'android' }).downloadUrl, 'https://x/app.apk');
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.1', platform: 'mac' }).downloadUrl, 'https://x/mac.dmg');
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.1', platform: 'linux' }).downloadUrl, 'https://x/linux.AppImage');
  assert.equal(parseGithubRelease(rel, { currentVersion: '1.0.1', platform: 'web' }).selectedAsset.name, 'Miragem-Studio-1.0.3-win-x64.exe');
  assert.equal(parseGithubRelease({ tag_name: 'v1.0.4' }, { currentVersion: '1.0.3', platform: 'win' }).downloadUrl, '');
  assert.equal(parseGithubRelease({}, {}).ok, false);
  assert.equal(parseGithubRelease(null, {}).ok, false);
  assert.equal(selectReleaseAsset({}, 'win').selected, null);
});

test('checkStudioUpdate: sucesso, HTTP diferente e offline sao silenciosos', async () => {
  const rel = { tag_name: 'v1.0.4', html_url: 'https://gh/rel', assets: [{ name: 'Miragem-Studio-1.0.4-win-x64.exe', browser_download_url: 'https://dl/exe' }] };
  const ok = await checkStudioUpdate(stubTransport(rel), { currentVersion: '1.0.3', platform: 'win' });
  assert.equal(ok.ok, true); assert.equal(ok.available, true); assert.equal(ok.version, '1.0.4'); assert.equal(ok.downloadUrl, 'https://dl/exe');
  const same = await checkStudioUpdate(stubTransport({ ...rel, tag_name: 'v1.0.3' }), { currentVersion: '1.0.3', platform: 'win' });
  assert.equal(same.ok, true); assert.equal(same.available, false);
  const httpFail = await checkStudioUpdate(stubTransport('rate limited', 403), { currentVersion: '1.0.3' });
  assert.equal(httpFail.ok, false); assert.equal(httpFail.silent, true); assert.equal(httpFail.available, false);
  const badJson = await checkStudioUpdate(stubTransport('not-json'), { currentVersion: '1.0.3' });
  assert.equal(badJson.ok, false); assert.equal(badJson.available, false);
  const offline = await checkStudioUpdate({ async http() { throw new Error('offline'); } }, { currentVersion: '1.0.3' });
  assert.equal(offline.ok, false); assert.equal(offline.silent, true); assert.equal(offline.available, false);
  // tambem funciona com o transporte real node-io contra servidor local
  const http = await import('node:http');
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(rel)); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const real = await checkStudioUpdate(nodeTransport(), { currentVersion: '1.0.3', platform: 'win', apiUrl: `http://127.0.0.1:${port}/releases/latest` });
    assert.equal(real.ok, true); assert.equal(real.version, '1.0.4');
  } finally { await new Promise((r) => srv.close(r)); }
});

test('appUpdateState: ausente, atualizado, desatualizado e versao diferente', () => {
  const e = '1.2.3';
  assert.equal(appUpdateState({ installedApp: null, embeddedVersion: e }).state, 'missing');
  assert.equal(appUpdateState({ installedApp: null, embeddedVersion: e }).needsUpdate, true);
  const cur = appUpdateState({ installedApp: { id: 'dev', version: '1.2.3' }, embeddedVersion: e });
  assert.equal(cur.state, 'current'); assert.equal(cur.needsUpdate, false);
  const old = appUpdateState({ installedApp: { id: 'dev', version: '1.1.0' }, embeddedVersion: e });
  assert.equal(old.state, 'outdated'); assert.equal(old.needsUpdate, true); assert.equal(old.installedVersion, '1.1.0');
  const mis = appUpdateState({ installedApp: { id: 'dev', version: '1.3.0' }, embeddedVersion: e });
  assert.equal(mis.state, 'mismatch'); assert.equal(mis.needsUpdate, true);
  assert.equal(appUpdateState({ installedApp: { id: 'dev', version: '' }, embeddedVersion: e }).state, 'missing');
});

test('evaluateSupport: H536X suportada, kernel desconhecido vira port positivo (Miragem funciona)', () => {
  const summary = { modelNumber: 'H536X', modelName: 'PTV24G5YR2CP', osVersion: '15.0.4', softwareBuild: '5537', buildNumber: 'G1G.04E05537A' };
  const sup = evaluateSupport({ summary, kernelsDoc: KERNELS, targetsDoc: TARGETS });
  assert.equal(sup.supported, true); assert.equal(sup.kind, 'supported');
  assert.deepEqual(sup.targetIds, ['h536x-15.0.4.5537']);
  assert.equal(sup.titleKey, 'supportSupportedTitle');
  assert.equal(sup.instructionKey, 'supportSupportedInstruction');
  assert.equal(sup.miragemWorks, true);

  const sup153 = evaluateSupport({
    summary: { modelNumber: 'H536X', modelName: 'PTV24G5YR2CP', osVersion: '15.3.4', softwareBuild: '2402', buildNumber: 'DDG.34E02402A' },
    kernelsDoc: KERNELS, targetsDoc: TARGETS,
  });
  assert.equal(sup153.supported, true); assert.equal(sup153.kind, 'supported');
  assert.deepEqual(sup153.targetIds, ['h536x-15.3.4.2402']);

  const unknown = evaluateSupport({
    summary: { modelNumber: 'OTHER', osVersion: '15.0.4', softwareBuild: '9999', buildNumber: 'G1G.04E09999A' },
    kernelsDoc: KERNELS, targetsDoc: TARGETS,
  });
  assert.equal(unknown.supported, false); assert.equal(unknown.kind, 'port');
  assert.equal(unknown.titleKey, 'supportPortTitle'); assert.equal(unknown.messageKey, 'supportPortMsg');
  assert.equal(unknown.miragemWorks, true); assert.equal(unknown.uafKnown, false);

  // build conhecida no brightscript_targets mas kernel ainda nao validado
  const buildOnly = evaluateSupport({
    summary: { model: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP', osVersion: '15.0.4', softwareBuild: '5537', buildNumber: 'G1G.04E05537A' },
    kernelsDoc: { targets: [] }, targetsDoc: TARGETS,
  });
  assert.equal(buildOnly.supported, false); assert.equal(buildOnly.uafKnown, true);
  assert.equal(buildOnly.targetIds.length, 0);

  // textos positivos nos 3 idiomas (nao dizem que o Miragem nao funciona)
  for (const loc of ['pt-BR', 'en', 'es']) {
    setLocale(loc);
    for (const k of ['supportPortTitle', 'supportPortMsg', 'supportSupportedInstruction']) assert.ok(hasKey(k, loc));
    const msg = t('supportPortMsg').toLowerCase();
    assert.ok(/funciona|works/.test(msg), `${loc}: ${msg}`);
    assert.equal(/não funciona|nao funciona|does not work|no funciona/.test(msg), false, loc);
  }
  setLocale('pt-BR');
});

test('onboarding: primeira vez x retorno, mark/reset e validacao do passo 3', () => {
  const st = memStorage();
  assert.equal(isOnboardingDone(st), false);
  assert.equal(initialScreen({ done: isOnboardingDone(st) }), 'wizard');
  assert.equal(markOnboardingDone(st), true);
  assert.equal(st.getItem(ONBOARDING_KEY), '1');
  assert.equal(isOnboardingDone(st), true);
  assert.equal(initialScreen({ done: isOnboardingDone(st) }), 'return');
  assert.equal(resetOnboarding(st), true);
  assert.equal(isOnboardingDone(st), false);
  assert.equal(isOnboardingDone(null), false);
  assert.equal(markOnboardingDone(null), false);
  assert.equal(wizardStepMeta(1).progress, 17);
  assert.equal(wizardStepMeta(6).progress, 100);
  assert.equal(wizardStepMeta(99).number, 6);
  assert.equal(validIp('192.168.18.76'), true);
  assert.equal(validIp('999.1.1.1'), false);
  assert.equal(validIp('abc'), false);
  assert.equal(canConnectStep({ ip: '192.168.18.76', password: '', online: true }).errorKey, 'digestPassRequired');
  assert.equal(canConnectStep({ ip: 'x', password: 'p', online: true }).errorKey, 'detectInvalidIp');
  assert.equal(canConnectStep({ ip: '192.168.18.76', password: 'p', online: false }).errorKey, 'wizardConnectOffline');
  assert.equal(canConnectStep({ ip: '192.168.18.76', password: 'p', online: true, portalReachable: true, portalAuthOk: false }).errorKey, 'wizardConnectWrongPass');
  assert.equal(canConnectStep({ ip: '192.168.18.76', password: 'p', online: true, portalReachable: true, portalAuthOk: true }).ok, true);
  // passo 4: current segue; 403 (/query/apps) vira aviso e nao bloqueia; erro/atualizacao pendente bloqueia
  assert.equal(canContinueAppStep(null), false);
  assert.equal(canContinueAppStep({ state: 'missing', needsUpdate: true }), false);
  assert.equal(canContinueAppStep({ state: 'error', needsUpdate: true }), false);
  assert.equal(canContinueAppStep({ state: 'current', needsUpdate: false }), true);
  assert.equal(canContinueAppStep({ state: 'forbidden', needsUpdate: false, forbidden: true }), true);
  assert.equal(canContinueAppStep({ state: 'forbidden', needsUpdate: true, forbidden: true }), false);
});

test('autoport: alvo conhecido pode retry seguro; kernel desconhecido fica prepared e NUNCA autoriza GhostLock', () => {
  const col = makeFixtureCollection();
  const ev = evaluateCollection({ collection: col, reported: reportedFixture(), kernelsDoc: KERNELS });
  const { draft } = buildKernelDraft({ collection: col, reported: reportedFixture(), kernelsDoc: KERNELS });
  const val = validateDraftAgainstKernels(draft, KERNELS);
  assert.equal(offsetsDerived(draft.targets[0]), false);
  const knownPlan = planAutoport({ draft, validation: val, evaluation: ev, collection: col, analysis: { kernelDetected: true }, portOpen: true });
  assert.equal(knownPlan.status, 'ready_payload');
  assert.equal(knownPlan.canRetryRoot, true);
  assert.equal(knownPlan.matchedTargetId, 'h536x-15.0.4.5537');
  assert.equal(canSafelyRetryRoot({ plan: knownPlan, knownTargetIds: ['h536x-15.0.4.5537'] }).allowed, true);
  assert.equal(canSafelyRetryRoot({ plan: knownPlan, knownTargetIds: [] }).allowed, false);
  assert.equal(canSafelyRetryRoot({ plan: knownPlan, knownTargetIds: ['outro'] }).allowed, false);

  // coleta de kernel desconhecido: nao casa com kernels.json -> prepared + sem retry
  const colU = makeFixtureCollection();
  colU.files['/proc/version'].text = 'Linux version 4.9.200 (builder@host) #1 SMP PREEMPT armv7l\n';
  colU.files['/etc/build-info'].text = 'DDG.04E09999A_@20260101_00:00\n';
  const reportedU = { ...reportedFixture(), os: '15.0.4', softwareBuild: '9999', buildNumber: 'G1G.04E09999A' };
  const evU = evaluateCollection({ collection: colU, reported: reportedU, kernelsDoc: KERNELS });
  const { draft: draftU } = buildKernelDraft({ collection: colU, reported: reportedU, kernelsDoc: KERNELS });
  const valU = validateDraftAgainstKernels(draftU, KERNELS);
  assert.equal(valU.ok, false);
  const planU = planAutoport({ draft: draftU, validation: valU, evaluation: evU, collection: colU, analysis: { kernelDetected: true }, portOpen: true });
  assert.equal(planU.status, 'prepared');
  assert.equal(planU.canRetryRoot, false);
  assert.match(planU.messageKey, /^autoportPrepared/);
  assert.ok(planU.missing.length > 0);
  assert.equal(canSafelyRetryRoot({ plan: planU, knownTargetIds: [] }).allowed, false);
  assert.equal(canSafelyRetryRoot({ plan: planU, knownTargetIds: ['h536x-15.0.4.5537'] }).allowed, false);

  // sem porta e sem coleta -> needs_u501 (instruir fallback)
  const noPort = planAutoport({ portOpen: false, collection: null });
  assert.equal(noPort.status, 'needs_u501');
  assert.equal(noPort.canRetryRoot, false);

  // offsets completos mas sem validacao/payload -> prepared honesto
  const complete = JSON.parse(JSON.stringify(draft));
  for (const k of Object.keys(complete.targets[0].offsets)) if (complete.targets[0].offsets[k] === 'TODO') complete.targets[0].offsets[k] = '0x80000000';
  complete.targets[0].superroot.grsec_block = '0x80900000'; complete.targets[0].superroot.grsec_lock = '0x80900010';
  assert.equal(offsetsDerived(complete.targets[0]), true);
  const planPayload = planAutoport({ draft: complete, validation: { ok: false, matchedId: null }, evaluation: null, collection: col, analysis: { kernelDetected: true }, portOpen: true });
  assert.equal(planPayload.status, 'prepared');
  assert.equal(planPayload.messageKey, 'autoportPreparedNeedsPayload');
  assert.equal(planPayload.canRetryRoot, false);

  // relatorio port-report e seguro (sem hostname/serial) e com plano
  const report = buildPortReportJson({ plan: planU, draft: draftU, evaluation: evU, collection: colU, analysis: { name: 'dump', kernelDetected: true }, device: { modelNumber: 'H536X', osFull: '15.0.4.9999' } });
  assert.equal(report.schema, 1); assert.equal(report.kind, 'miragem-studio-port-report');
  const js = JSON.stringify(report);
  assert.equal(js.includes('TESTSERIAL0001'), false);
  assert.equal(report.plan.canRetryRoot, false);
  assert.equal(js.includes('ghp_'), false);
});

test('runner de testes: package.json usa scripts/run-tests.mjs (nao descobre scripts/test-tv.mjs no CI)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(STUDIO_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.1.1');
  assert.equal(pkg.scripts.test, 'node scripts/run-tests.mjs');
  const runner = fs.readFileSync(path.join(STUDIO_DIR, 'scripts/run-tests.mjs'), 'utf8');
  assert.match(runner, /tests\/\*\.test\.mjs|\.test\.mjs/);
  assert.equal(runner.includes('test-tv.mjs'), false);
  assert.equal(pkg.build.win.target.includes('portable'), false);
  assert.equal(pkg.build.mac.identity, null);
  assert.equal(pkg.build.mac.notarize, false);
  const wf = fs.readFileSync(path.join(STUDIO_DIR, '..', '.github/workflows/studio-desktop.yml'), 'utf8');
  assert.match(wf, /npm test/);
  assert.match(wf, /--linux AppImage dir/);
  assert.match(wf, /--mac dmg zip/);
  assert.match(wf, /--win nsis/);
  assert.match(wf, /CSC_IDENTITY_AUTO_DISCOVERY/);
  assert.match(wf, /portable\.zip/);
});
