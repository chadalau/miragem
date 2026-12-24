import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import {
  modelTokens, deviceModelIds, deviceModelNumberIds, deviceModelNameIds, targetModelIds,
  targetModelNumbers, targetModelNames, targetHwModels, modelMatchesTarget, matchTargets, targetGhostlockVersion,
} from '../www/core/kernels.js';
import { targetEnvFromTarget, validateDerivedTarget } from '../www/core/payload.js';
import { validateTargetEnvForDevice, evaluatePersistenceCapability } from '../www/core/persistence.js';
import { evaluateSupport } from '../www/core/updates.js';
import { KERNELS, TARGETS, STUDIO_DIR } from './helpers.mjs';

const REPO = path.resolve(STUDIO_DIR, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const dec = new TextDecoder();
const BASE_ZIP = new Uint8Array(fs.readFileSync(path.join(STUDIO_DIR, 'www', 'resources', 'miragem-roku.zip')));

function dev(overrides = {}) {
  return { kernel: '4.9.118', arch: 'armv7', uname: 'Linux X 4.9.118 armv7l', ...overrides };
}
const hwH = { model: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP' };
const hwG = { model: 'G000X', modelNumber: 'G000X', modelName: 'E450AC58R' };
const hwTcl = { model: 'H000X', modelNumber: 'TCL43S41', modelName: 'TCL 43S41' };

test('modelo especifico: H536X + PTV24G5YR2CP casa; H000X sozinho, TCL e G000X/Element NAO', () => {
  // H536X real (roDeviceInfo H000X + ECP model-number H536X + model-name PTV24G5YR2CP)
  const h53 = dev({ os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', ...hwH });
  const m53 = matchTargets(h53, KERNELS);
  assert.equal(m53.matched.length, 1);
  assert.equal(m53.best.target.id, 'h536x-15.0.4.5537');
  assert.equal(targetGhostlockVersion(m53.best.target), 1);
  assert.equal(m53.best.checks.find((c) => c.name === 'model').expected, 'H536X+PTV24G5YR2CP');
  const h534 = dev({ os: '15.3.4', softwareBuild: '2402', buildInfo: 'DDG.34E02402A_@20260822', ...hwH });
  const m534 = matchTargets(h534, KERNELS);
  assert.equal(m534.matched.length, 1);
  assert.equal(m534.best.target.id, 'h536x-15.3.4.2402');
  assert.equal(targetGhostlockVersion(m534.best.target), 2);

  // H000X sozinho (varios modelos Roku TV retornam H000X) NAO pode aprovar H536X
  const h000 = dev({ os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', model: 'H000X' });
  const mH000 = matchTargets(h000, KERNELS);
  assert.equal(mH000.matched.length, 0);
  assert.equal(mH000.results.every((r) => r.checks.find((c) => c.name === 'model').ok === false), true);
  // TCL com H000X + modelNumber/modelName diferentes NAO casa
  const mTcl = matchTargets(dev({ os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', ...hwTcl }), KERNELS);
  assert.equal(mTcl.matched.length, 0);
  // H536X sem modelName (ECP offline/ambiguo) NAO confirma
  const mNoName = matchTargets(dev({ os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', model: 'H000X', modelNumber: 'H536X' }), KERNELS);
  assert.equal(mNoName.matched.length, 0);
  // modelNumber/modelName vazios/ECP 403 NAO confirmam
  assert.equal(matchTargets(dev({ os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', model: 'H000X', modelNumber: '', modelName: '' }), KERNELS).matched.length, 0);
  // G000X/Element com MESMO OS/build tambem NAO casa
  const g53 = dev({ os: '15.0.4', softwareBuild: '5537', buildInfo: 'G1G.04E05537A_@20251007', ...hwG });
  const mg53 = matchTargets(g53, KERNELS);
  assert.equal(mg53.matched.length, 0);
  assert.equal(mg53.results.every((r) => r.checks.find((c) => c.name === 'model').ok === false), true);
  // modelo vazio/generico conservador
  assert.equal(matchTargets({ ...h53, model: '', modelNumber: '', modelName: '', hw: '' }, KERNELS).matched.length, 0);
  assert.equal(matchTargets({ ...h53, model: 'Roku TV', modelNumber: 'UNKNOWN', modelName: 'generic' }, KERNELS).matched.length, 0);
  // sem metadata especifica no alvo: fail closed
  assert.equal(modelMatchesTarget({ model: 'H536X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP' }, { id: 'x', model: 'H536X / PTV24G5YR2CP' }), false);
  assert.equal(modelMatchesTarget(hwH, { id: 'x', model_ids: ['H536X'], model_numbers: ['H536X'] }), false);
  assert.deepEqual(modelTokens('H536X / PTV24G5YR2CP'), ['H536X', 'PTV24G5YR2CP']);
  assert.deepEqual(deviceModelNumberIds(hwH), ['H536X']);
  assert.deepEqual(deviceModelNameIds(hwH), ['PTV24G5YR2CP']);
  assert.deepEqual(deviceModelIds(hwH).sort(), ['H000X', 'H536X', 'PTV24G5YR2CP']);
  assert.deepEqual(targetModelIds(KERNELS.targets[0]), ['H536X', 'PTV24G5YR2CP']);
  assert.deepEqual(targetModelNumbers(KERNELS.targets[0]), ['H536X']);
  assert.deepEqual(targetModelNames(KERNELS.targets[0]), ['PTV24G5YR2CP']);
  assert.deepEqual(targetHwModels(KERNELS.targets[0]), ['H000X']);
  // schema/recurso exige model_ids/model_numbers/model_names no alvo H536X
  const bad = JSON.parse(JSON.stringify(KERNELS.targets[0]));
  delete bad.model_ids;
  assert.equal(validateDerivedTarget(bad).ok, false);
  assert.ok(validateDerivedTarget(bad).missing.includes('model_ids'));
  const badNoPair = JSON.parse(JSON.stringify(KERNELS.targets[0]));
  delete badNoPair.model_numbers;
  assert.equal(validateDerivedTarget(badNoPair).ok, false);
  const badG = JSON.parse(JSON.stringify(KERNELS.targets[0]));
  badG.model_numbers = ['G000X'];
  assert.equal(validateDerivedTarget(badG).ok, false);
  const badStamp = JSON.parse(JSON.stringify(KERNELS.targets[1]));
  badStamp.stamp_mode = 'foo';
  assert.equal(validateDerivedTarget(badStamp).ok, false);
  const legacyStampV2 = JSON.parse(JSON.stringify(KERNELS.targets[0]));
  legacyStampV2.stamp_mode = 'v2';
  assert.equal(validateDerivedTarget(legacyStampV2).ok, false);
  // 3940X2 / 3940BR2 (Roku Express 4K, OS 16.0.4.853): tambem exige par/ids especificos
  const hwN = { model: '3940X2', modelNumber: '3940BR2', modelName: 'Roku Express 4K' };
  const nMeta = dev({ kernel: '4.9.185-grsec', os: '16.0.4', softwareBuild: '853', buildInfo: 'E4H.04E00853A_@20261028_02:10', ...hwN });
  const mN = matchTargets(nMeta, KERNELS);
  assert.equal(mN.matched.length, 1);
  assert.equal(mN.best.target.id, '3940x2-16.0.4.853');
  assert.equal(targetGhostlockVersion(mN.best.target), 2);
  assert.deepEqual(targetModelIds(mN.best.target), ['3940X2', '3940BR2']);
  assert.deepEqual(targetModelNumbers(mN.best.target), ['3940BR2']);
  assert.deepEqual(targetModelNames(mN.best.target), ['EXPRESS', '4K']);
  assert.deepEqual(targetHwModels(mN.best.target), []);
  assert.equal(validateDerivedTarget(mN.best.target).ok, true);
  const nEnv = targetEnvFromTarget(mN.best.target);
  assert.match(nEnv, /^id=3940x2-16\.0\.4\.853$/m);
  assert.match(nEnv, /^ghostlock_version=2$/m);
  assert.match(nEnv, /^stamp_mode=classic$/m);
  assert.match(nEnv, /^model_ids=3940X2,3940BR2$/m);
  assert.match(nEnv, /^model_numbers=3940BR2$/m);
  assert.match(nEnv, /^model_names=ROKU EXPRESS 4K$/m);
  assert.match(nEnv, /^ghost_buf=0xc0a1b84c$/m);
  assert.match(nEnv, /^panic_on_oops=0xc0a4e76c$/m);
  // H536X/PTV, vazio ou model-name errado NAO casam o alvo 16.0.4.853
  assert.equal(matchTargets({ ...nMeta, model: 'H000X', modelNumber: 'H536X', modelName: 'PTV24G5YR2CP' }, KERNELS).matched.length, 0);
  assert.equal(matchTargets({ ...nMeta, modelNumber: '', modelName: '' }, KERNELS).matched.length, 0);
  assert.equal(matchTargets({ ...nMeta, modelNumber: '3940BR2', modelName: '' }, KERNELS).matched.length, 0);
  assert.equal(matchTargets({ ...nMeta, modelNumber: '3940BR2', modelName: 'Roku TV' }, KERNELS).matched.length, 0);
});

test('Studio/discovery/persistencia: G000X/TCL/H000X nao recebem GhostLock; H536X v1/v2 seguem e target.env leva modelo especifico', () => {
  const leg = KERNELS.targets.find((x) => x.id === 'h536x-15.0.4.5537');
  const v2 = KERNELS.targets.find((x) => x.id === 'h536x-15.3.4.2402');
  const legEnv = targetEnvFromTarget(leg);
  const v2Env = targetEnvFromTarget(v2);
  for (const env of [legEnv, v2Env]) {
    assert.match(env, /^model_ids=H536X,PTV24G5YR2CP$/m);
    assert.match(env, /^model_numbers=H536X$/m);
    assert.match(env, /^model_names=PTV24G5YR2CP$/m);
    assert.match(env, /^hw_models=H000X$/m);
    assert.equal(/^model_ids=.*H000X/m.test(env), false);
    assert.equal(legEnv.includes('\nghost_buf='), false);
    assert.equal(legEnv.includes('\nstamp_mode='), false);
    assert.match(v2Env, /^ghostlock_version=2$/m);
    assert.match(v2Env, /^stamp_mode=v2$/m);
  }
  assert.equal(validateTargetEnvForDevice(legEnv, { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007', ...hwH }).ok, true);
  for (const badDev of [hwG, hwTcl, { model: 'H000X' }, { model: 'H000X', modelNumber: 'H536X' }, { model: 'H000X', modelName: 'PTV24G5YR2CP' }]) {
    const v = validateTargetEnvForDevice(legEnv, { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007', ...badDev });
    assert.equal(v.ok, false, JSON.stringify(badDev));
  }
  assert.equal(validateTargetEnvForDevice(legEnv.replace(/^model_numbers=.*$/m, ''), { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007', ...hwH }).ok, false);
  assert.equal(validateTargetEnvForDevice(legEnv.replace(/^model_names=.*$/m, ''), { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007', ...hwH }).ok, false);
  assert.equal(validateTargetEnvForDevice(legEnv.replace(/^hw_models=.*$/m, ''), { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007', ...hwH }).ok, true);
  assert.equal(validateTargetEnvForDevice(v2Env.replace(/^stamp_mode=.*$/m, 'stamp_mode=foo'), { kernel: '4.9.118', buildInfo: 'DDG.34E02402A_@20260822', ...hwH }).ok, false);
  assert.equal(validateTargetEnvForDevice(legEnv + 'stamp_mode=v2\n', { kernel: '4.9.118', buildInfo: 'G1G.04E05537A_@20251007', ...hwH }).ok, false);

  const base = { checks: { s20: true, s20_hook: true, s20_alloc: true, nvram_rw: true, nvram_yaffs: true, busybox: true, busybox_setsid: true, su_app: true }, root: true };
  // raw validated (legacy) com modelo divergente nao pode continuar validated
  const rawBad = evaluatePersistenceCapability({ ...base, kernel: '4.9.118', build_info: 'G1G.04E05537A_@20251007', target_validated: true, ...hwG });
  assert.equal(rawBad.state, 'needs_port');
  const rawH000Only = evaluatePersistenceCapability({ ...base, kernel: '4.9.118', build_info: 'G1G.04E05537A_@20251007', target_validated: true, model: 'H000X' });
  assert.equal(rawH000Only.state, 'needs_port');
  const rawOk = evaluatePersistenceCapability({ ...base, kernel: '4.9.118', build_info: 'G1G.04E05537A_@20251007', target_validated: true, ...hwH });
  assert.equal(rawOk.state, 'validated');

  const expOk = evaluatePersistenceCapability({ ...base, kernel: '4.9.118', build_info: 'DDG.34E02402A_@20260822', target_env: v2Env, ...hwH });
  assert.equal(expOk.state, 'experimental');
  assert.equal(expOk.targetId, 'h536x-15.3.4.2402');
  for (const badDev of [hwG, hwTcl, { model: 'H000X' }]) {
    const expBad = evaluatePersistenceCapability({ ...base, kernel: '4.9.118', build_info: 'DDG.34E02402A_@20260822', target_env: v2Env, ...badDev });
    assert.equal(expBad.state, 'needs_port', JSON.stringify(badDev));
    assert.match(expBad.reason, /modelo/);
  }

  const supH = evaluateSupport({ summary: { ...hwH, osVersion: '15.0.4', softwareBuild: '5537', buildNumber: 'G1G.04E05537A' }, kernelsDoc: KERNELS, targetsDoc: TARGETS });
  assert.equal(supH.supported, true);
  assert.deepEqual(supH.targetIds, ['h536x-15.0.4.5537']);
  for (const badDev of [hwG, hwTcl, { model: 'H000X' }]) {
    const supBad = evaluateSupport({ summary: { ...badDev, osVersion: '15.0.4', softwareBuild: '5537', buildNumber: 'G1G.04E05537A' }, kernelsDoc: KERNELS, targetsDoc: TARGETS });
    assert.equal(supBad.supported, false, JSON.stringify(badDev));
    assert.deepEqual(supBad.targetIds, []);
    assert.equal(supBad.uafTargetId, null);
    assert.equal(supBad.uafKnown, false);
  }
});

test('app BRS: le modelo especifico (roDeviceInfo+ECP pelo IP), H000X sozinho nao valida e cai em coleta segura sem GhostLock', () => {
  const brs = read('apps/miragem-roku/components/MiragemScene.brs');
  // leitura do modelo real via roDeviceInfo/ECP e diagnostico
  assert.ok(brs.includes('di.GetModel()'));
  assert.ok(brs.includes('di.GetModelDetails()'));
  assert.ok(brs.includes('di.GetModelDisplayName()'));
  assert.ok(brs.includes('res.hw = res.model'));
  assert.ok(brs.includes('devinfo raw model='));
  assert.ok(brs.includes('hw='));
  assert.ok(brs.includes('modelNumber='));
  assert.ok(brs.includes('modelName='));
  assert.ok(brs.includes('friendlyModelName='));
  assert.ok(brs.includes('modelDisplay='));
  // ECP pelo IP da TV (nao loopback 127.0.0.1:8060) lendo model-number/model-name/friendly/vendor/hardware
  assert.ok(brs.includes('ecpUrl = "http://" + m.tvIp + ":8060/query/device-info"'));
  assert.equal(brs.includes('http://127.0.0.1:8060/query/device-info'), false);
  assert.ok(brs.includes('xmlValue(body, "model-number")'));
  assert.ok(brs.includes('xmlValue(body, "model-name")'));
  assert.ok(brs.includes('xmlValue(body, "friendly-model-name")'));
  assert.ok(brs.includes('xmlValue(body, "vendor-name")'));
  // matching estrito: par model_numbers+model_names; H000X sozinho/ECP offline nao basta
  assert.ok(brs.includes('function targetModelCompatible'));
  assert.ok(brs.includes('function deviceModelNumberTokens'));
  assert.ok(brs.includes('function deviceModelNameTokens'));
  assert.ok(brs.includes('function targetModelNumbers'));
  assert.ok(brs.includes('function targetModelNames'));
  assert.ok(brs.includes('function targetHasH536xModel'));
  assert.ok(brs.includes('if nums.Count() = 0 or names.Count() = 0 then return false'));
  assert.ok(brs.includes('return tokenListsIntersect(dnums, nums) and tokenListsIntersect(dnames, names)'));
  assert.ok(brs.includes('if not tokenListsIntersect(nums, ["H536X"]) then return false'));
  assert.ok(brs.includes('if not tokenListsIntersect(names, ["PTV24G5YR2CP"]) then return false'));
  assert.ok(brs.includes('if id = "G000X" or id = "E450AC58R" then return false'));
  // alvos estaticos/legacy/GhostLock so casam com modelo compativel
  const fpj = brs.slice(brs.indexOf('function findParseJsonTarget'), brs.indexOf('function findKernelTarget'));
  assert.ok(fpj.includes('modelOk = targetModelCompatible(t, info)'));
  assert.ok(fpj.includes('if osOk and buildOk and modelOk then'));
  assert.ok(fpj.includes('OS/build iguais NAO bastam'));
  const fkt = brs.slice(brs.indexOf('function findKernelTarget'), brs.indexOf('sub resetInstallerLog'));
  assert.ok(fkt.includes('modelOk = targetModelCompatible(kt, info)'));
  assert.ok(fkt.includes('if kernelOk and archOk and buildOk and osOk and modelOk then'));
  assert.ok(fkt.includes('OS/build/kernel iguais NAO bastam'));
  assert.ok(brs.includes('function isLegacyH536xIdentity'));
  // fluxo seguro: aviso de modelo nao validado + coleta uid501, sem GhostLock
  const st = brs.slice(brs.indexOf('sub startParseJsonInstall'), brs.indexOf('sub installerWaitTick'));
  assert.ok(st.includes('deviceModelMatchesAny'));
  assert.ok(st.includes('Modelo especifico nao validado/ambiguo'));
  assert.ok(st.includes('talvez compativel'));
  assert.ok(st.includes('sem GhostLock/offsets estaticos ate modelNumber+modelName+kernel+build casarem'));
  assert.ok(st.includes('info2 = getDeviceInfo()'));
  assert.ok(st.includes('VERSION=" + kvLine(ktxt, "VERSION")'));
  assert.ok(st.includes('UNAME=" + kvLine(ktxt, "UNAME")'));
  assert.ok(st.includes('BUILD=" + kvLine(ktxt, "BUILD")'));
  assert.ok(st.includes('startU501Cmd()'));
  assert.ok(st.includes('if kt = invalid then'));
  assert.ok(st.includes('if not targetModelCompatible(kt, info2) then'));
  assert.ok(st.includes('coleta segura uid501 (uname/kernel/build) e GhostLock NAO executado'));
  assert.ok(st.includes('if not dynOk and tgt <> invalid then'));
  // autoApplyRoot espera ECP pelo IP antes de decidir alvo estatico
  assert.ok(brs.includes('autoRootWaitEcp'));
  // target.env grava modelo especifico e nao inclui G000X/Element
  assert.ok(brs.includes('lines.Push("model_numbers=" + modelListCsv(targetModelNumbers(kt)))'));
  assert.ok(brs.includes('lines.Push("model_names=" + modelListCsv(targetModelNames(kt)))'));
  assert.ok(brs.includes('lines.Push("hw_models=" + modelListCsv(targetHwModels(kt)))'));
  for (const f of ['kernels.json', 'brightscript_targets.json', 'apps/miragem-roku/targets.json', 'apps/miragem-roku/bin/targets.json', 'apps/miragem-roku/bin/kernels.json', 'studio/www/resources/kernels.json', 'studio/www/resources/brightscript_targets.json']) {
    const doc = JSON.parse(read(f));
    for (const t of doc.targets.filter((x) => String(x.id).startsWith('h536x-'))) {
      assert.deepEqual(t.model_ids, ['H536X', 'PTV24G5YR2CP'], f + ':' + t.id);
      assert.deepEqual(t.model_numbers, ['H536X'], f + ':' + t.id);
      assert.deepEqual(t.model_names, ['PTV24G5YR2CP'], f + ':' + t.id);
      assert.deepEqual(t.hw_models, ['H000X'], f + ':' + t.id);
      assert.equal(t.model_ids.includes('H000X') || t.model_ids.includes('G000X') || t.model_ids.includes('E450AC58R'), false, f + ':' + t.id);
    }
    const n = doc.targets.find((x) => x.id === '3940x2-16.0.4.853');
    if (n) {
      assert.deepEqual(n.model_ids, ['3940X2', '3940BR2'], f + ':' + n.id);
      assert.deepEqual(n.model_numbers, ['3940BR2'], f + ':' + n.id);
      assert.deepEqual(n.model_names, ['ROKU EXPRESS 4K'], f + ':' + n.id);
      assert.equal(n.model_ids.includes('H000X') || n.model_ids.includes('G000X') || n.model_ids.includes('E450AC58R'), false, f + ':' + n.id);
    }
  }
  // zip embutido atualizado (manifest 1.2.10 preservado)
  const files = unzipSync(BASE_ZIP);
  assert.match(dec.decode(files['manifest']), /build_version=11/);
  assert.equal(dec.decode(files['components/MiragemScene.brs']), brs);
  for (const f of ['bin/kernels.json', 'bin/targets.json', 'targets.json', 'bin/target.env', 'data/targets/h536x-15.0.4.5537.env', 'data/targets/h536x-15.3.4.2402.env', 'data/targets/3940x2-16.0.4.853.env', 'data/targets/3940x2-16.0.4.853.json']) {
    assert.ok(files[f], 'zip contem ' + f);
  }
  const zt = JSON.parse(dec.decode(files['targets.json']));
  assert.deepEqual(zt.targets[0].model_ids, ['H536X', 'PTV24G5YR2CP']);
  assert.deepEqual(zt.targets[0].model_numbers, ['H536X']);
  assert.deepEqual(zt.targets[0].model_names, ['PTV24G5YR2CP']);
  const legEnv = dec.decode(files['data/targets/h536x-15.0.4.5537.env']);
  assert.match(legEnv, /^model_ids=H536X,PTV24G5YR2CP$/m);
  assert.match(dec.decode(files['data/targets/3940x2-16.0.4.853.env']), /^stamp_mode=classic$/m);
  assert.match(legEnv, /^model_numbers=H536X$/m);
  assert.match(legEnv, /^model_names=PTV24G5YR2CP$/m);
  assert.equal(legEnv.includes('\nghost_buf='), false);
});
