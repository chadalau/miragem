import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import {
  validateDerivedTarget, targetEnvFromTarget, parseTargetEnv, kernelsDocWithTarget,
  buildPatchedAppZip, sanitizeTestResult, testResultJson, buildTestResultMarkdown, buildTestResultIssueUrl,
} from '../www/core/payload.js';
import { KERNELS, STUDIO_DIR } from './helpers.mjs';

const BASE_ZIP = new Uint8Array(fs.readFileSync(path.join(STUDIO_DIR, 'www', 'resources', 'miragem-roku.zip')));
const dec = new TextDecoder();
const enc = new TextEncoder();

function newTarget() {
  const base = KERNELS.targets.find((x) => x.ghostlock_version === 2);
  const t = JSON.parse(JSON.stringify(base));
  t.id = 'teste-tv-15.3.4.9999';
  t.model = 'Test TV / Modelo X';
  t.os = '15.3.4.9999';
  t.build = 'DDG.34E09999A';
  t.build_suffix = '34E09999A';
  t.kernel = '4.9.118';
  t.arch = 'armv7';
  t.verified = [];
  t.superroot.flags.harden_ptrace = '0x60';
  return t;
}
function legacyTarget() {
  return JSON.parse(JSON.stringify(KERNELS.targets.find((x) => x.id === 'h536x-15.0.4.5537')));
}

test('payload: validacao bloqueia TODO/ausente/faixa/arch/grsec incoerente', () => {
  const ok = newTarget();
  assert.equal(validateDerivedTarget(ok).ok, true);
  assert.equal(validateDerivedTarget(ok).missing.length, 0);
  const cases = [];
  const a = newTarget(); a.offsets._stext = 'TODO'; cases.push(a);
  const b = newTarget(); delete b.offsets.task_cred; cases.push(b);
  const c = newTarget(); c.superroot.grsec_lock = '0x8091e575'; cases.push(c);
  const d = newTarget(); d.arch = 'x86_64'; cases.push(d);
  const e = newTarget(); e.offsets.thread_size = '0x3000'; cases.push(e);
  const f = newTarget(); f.os = 'TODO: confirmar na TV'; cases.push(f);
  const g = newTarget(); g._todos = [{ field: 'x', why: 'falhou' }]; cases.push(g);
  const h = newTarget(); h.superroot.flags = {}; cases.push(h);
  const v2missing = newTarget(); delete v2missing.offsets.ghost_buf; cases.push(v2missing);
  const v2ver1 = newTarget(); v2ver1.ghostlock_version = 1; cases.push(v2ver1);
  const legacyVer2 = legacyTarget(); legacyVer2.ghostlock_version = 2; cases.push(legacyVer2);
  const legacyV2Field = legacyTarget(); legacyV2Field.offsets.ghost_buf = '0x8088aa2c'; cases.push(legacyV2Field);
  const legacyNoVer = legacyTarget(); delete legacyNoVer.ghostlock_version; cases.push(legacyNoVer);
  const noModelIds = newTarget(); delete noModelIds.model_ids; cases.push(noModelIds);
  const genericModelIds = newTarget(); genericModelIds.model_ids = ['GENERIC']; cases.push(genericModelIds);
  const unaligned = newTarget(); unaligned.offsets.ghost_buf = '0x8088aa2d'; cases.push(unaligned);
  for (const x of cases) { const v = validateDerivedTarget(x); assert.equal(v.ok, false, JSON.stringify(x).slice(0, 140)); assert.ok(v.missing.length > 0 || v.errors.length > 0); }
  assert.throws(() => targetEnvFromTarget(a), /incompleto|invalido/);
  assert.throws(() => buildPatchedAppZip({ baseZipBytes: BASE_ZIP, target: a, kernelsDoc: KERNELS }), /incompleto|invalido/);
  const leg = legacyTarget();
  const lv = validateDerivedTarget(leg);
  assert.equal(lv.ok, true, lv.reason);
  assert.equal(validateDerivedTarget(leg).missing.length, 0);
});

test('payload: target.env runtime completo e parser JS; kernelsDoc prepend/substitui sem mutar base', () => {
  const t = newTarget();
  const env = targetEnvFromTarget(t);
  const p = parseTargetEnv(env);
  assert.equal(p.format, '1');
  assert.equal(p.id, t.id); assert.equal(p.model, t.model); assert.equal(p.os, t.os); assert.equal(p.build, t.build);
  assert.equal(p.build_suffix, t.build_suffix); assert.equal(p.kernel, t.kernel); assert.equal(p.arch, t.arch);
  assert.equal(p.model_ids, 'H536X,PTV24G5YR2CP');
  assert.equal(p.model_numbers, 'H536X'); assert.equal(p.model_names, 'PTV24G5YR2CP'); assert.equal(p.hw_models, 'H000X');
  assert.equal(p.ghostlock_version, '2');
  assert.equal(p.supported, '1'); assert.equal(p.lock, t.superroot.grsec_lock);
  assert.equal(p.grsec_block, t.superroot.grsec_block); assert.equal(p.grsec_lock, t.superroot.grsec_lock);
  for (const k of Object.keys(t.offsets)) assert.equal(p.offsets[k], t.offsets[k], k);
  assert.equal(p.offsets.ghost_buf, t.offsets.ghost_buf);
  assert.equal(p.offsets.panic_on_oops, t.offsets.panic_on_oops);
  // legacy 15.0.4: target.env v1 explicito, sem os 5 campos v2
  const leg = legacyTarget();
  const lenv = targetEnvFromTarget(leg);
  const lp = parseTargetEnv(lenv);
  assert.equal(lp.id, 'h536x-15.0.4.5537');
  assert.equal(lp.model_ids, 'H536X,PTV24G5YR2CP');
  assert.equal(lp.model_numbers, 'H536X'); assert.equal(lp.model_names, 'PTV24G5YR2CP');
  assert.equal(lp.ghostlock_version, '1');
  assert.equal(lp.offsets.init_cred, '0x8092f2bc');
  for (const k of ['ghost_buf', 'init_task', 'init_fs', 'init_nsproxy', 'panic_on_oops']) {
    assert.equal(lp.offsets[k], undefined, 'legacy sem ' + k);
  }
  // default/latest do kernels.json = 15.3.4 e os tres alvos presentes
  assert.equal(KERNELS.default_target, 'h536x-15.3.4.2402');
  assert.deepEqual(KERNELS.targets.map((x) => x.id), ['h536x-15.0.4.5537', 'h536x-15.3.4.2402', '3940x2-16.0.4.853']);
  assert.equal(KERNELS.targets[0].ghostlock_version, 1);
  assert.equal(KERNELS.targets[1].ghostlock_version, 2);
  assert.equal(KERNELS.targets[2].ghostlock_version, 2);
  assert.equal(p.flags.harden_ptrace, '0x60');
  assert.equal(p.flags.grsec_lock, t.superroot.flags.grsec_lock);
  assert.deepEqual(p.apply, t.superroot.apply);
  assert.deepEqual(p.left_enabled, t.superroot.left_enabled);
  const base = JSON.stringify(KERNELS);
  const doc = kernelsDocWithTarget(KERNELS, t, { date: '2026-12-21' });
  assert.equal(JSON.stringify(KERNELS), base, 'base kernelsDoc nao pode ser mutado');
  assert.equal(doc.schema, 1); assert.equal(doc.updated, '2026-12-21');
  assert.equal(doc.targets[0].id, t.id);
  assert.equal(doc.targets[0]._draft, undefined);
  assert.equal(doc.targets.some((x) => x.id === 'h536x-15.0.4.5537'), true);
  const again = kernelsDocWithTarget(doc, { ...t, model: 'Test TV v2' }, { date: '2026-12-22' });
  assert.equal(again.targets.filter((x) => x.id === t.id).length, 1);
  assert.equal(again.targets[0].model, 'Test TV v2');
});

test('payload: gera miragem-roku.zip em memoria com kernels.json/target.env/target.json/config autoApplyRoot e preserva o resto', () => {
  const t = newTarget();
  const out = buildPatchedAppZip({ baseZipBytes: BASE_ZIP, target: t, kernelsDoc: KERNELS, autoApplyRoot: true, date: '2026-12-21' });
  assert.ok(out.zipBytes.length > 1000000);
  assert.equal(out.size, out.zipBytes.length);
  assert.match(out.md5, /^[0-9a-f]{32}$/);
  assert.notEqual(out.md5, '08197f4163ed649a8458cc357fa841d1');
  const files = unzipSync(out.zipBytes);
  const baseFiles = unzipSync(BASE_ZIP);
  for (const must of ['manifest', 'components/MiragemScene.brs', 'source/main.brs', 'bin/gx_bind_soft', 'bin/srpatch', 'bin/sroot_tool', 'bin/sudo_absent_placeholder']) {
    if (must.endsWith('placeholder')) continue;
    assert.ok(files[must], 'zip contem ' + must);
  }
  assert.deepEqual(Array.from(files['manifest']), Array.from(baseFiles['manifest']), 'manifest do app base preservado');
  const doc = JSON.parse(dec.decode(files['bin/kernels.json']));
  assert.equal(doc.targets[0].id, t.id);
  assert.equal(doc.targets[0].superroot.flags.harden_ptrace, '0x60');
  const env = parseTargetEnv(dec.decode(files['bin/target.env']));
  assert.equal(env.id, t.id); assert.equal(env.ghostlock_version, '2'); assert.equal(env.offsets.init_cred, t.offsets.init_cred); assert.equal(env.offsets.ghost_buf, t.offsets.ghost_buf); assert.equal(env.flags.chroot_caps, t.superroot.flags.chroot_caps);
  const tj = JSON.parse(dec.decode(files['bin/target.json']));
  assert.equal(tj.id, t.id); assert.equal(tj.offsets._stext, t.offsets._stext);
  const cfg = JSON.parse(dec.decode(files['config.json']));
  assert.equal(cfg.autoApplyRoot, true); assert.equal(cfg.targetId, t.id);
  assert.ok(cfg.manager, 'config manager preservado'); assert.ok(cfg.store, 'config store preservado');
  // app base resource contem o app 1.2.10 com runtime-config e default H536X
  const baseManifest = dec.decode(baseFiles['manifest']);
  assert.match(baseManifest, /major_version=1/); assert.match(baseManifest, /minor_version=2/); assert.match(baseManifest, /build_version=11/);
  const baseEnv = parseTargetEnv(dec.decode(baseFiles['bin/target.env']));
  assert.equal(baseEnv.id, 'h536x-15.3.4.2402', 'default/latest do ZIP = 15.3.4');
  assert.equal(baseEnv.ghostlock_version, '2');
  assert.equal(baseEnv.offsets.init_cred, '0x8082a9fc');
  assert.equal(baseEnv.offsets.ghost_buf, '0x8088aa2c');
  assert.ok(Object.keys(baseEnv.flags).length >= 19);
  // por alvo: legacy v1 15.0.4 fica explicito em data/targets e nao herda campos v2
  const legEnvRaw = dec.decode(baseFiles['data/targets/h536x-15.0.4.5537.env']);
  const legEnv = parseTargetEnv(legEnvRaw);
  assert.equal(legEnv.model_ids, 'H536X,PTV24G5YR2CP');
  assert.equal(legEnv.model_numbers, 'H536X'); assert.equal(legEnv.model_names, 'PTV24G5YR2CP'); assert.equal(legEnv.hw_models, 'H000X');
  assert.equal(parseTargetEnv(dec.decode(baseFiles['bin/target.env'])).model_ids, 'H536X,PTV24G5YR2CP');
  assert.equal(legEnv.id, 'h536x-15.0.4.5537');
  assert.equal(legEnv.ghostlock_version, '1');
  assert.equal(legEnv.offsets.init_cred, '0x8092f2bc');
  assert.equal(legEnv.offsets.ghost_buf, undefined);
  assert.equal(/^(ghost_buf|init_task|init_fs|init_nsproxy|panic_on_oops)=/m.test(legEnvRaw), false);
  const v2EnvRaw = dec.decode(baseFiles['data/targets/h536x-15.3.4.2402.env']);
  assert.match(v2EnvRaw, /^ghostlock_version=2$/m);
  assert.match(v2EnvRaw, /^ghost_buf=0x8088aa2c$/m);
  assert.equal(parseTargetEnv(v2EnvRaw).id, 'h536x-15.3.4.2402');
  assert.equal(JSON.parse(dec.decode(baseFiles['data/targets/h536x-15.0.4.5537.json'])).ghostlock_version, 1);
  assert.equal(JSON.parse(dec.decode(baseFiles['data/targets/h536x-15.3.4.2402.json'])).ghostlock_version, 2);
  const baseCfg = JSON.parse(dec.decode(baseFiles['config.json']));
  assert.equal(baseCfg.autoApplyRoot, undefined, 'zip base nao auto-aplica root sem Studio');
});

test('test-result: sanitiza token/IP/MAC/serial, json/markdown/issue sem vazamentos', () => {
  const t = newTarget();
  const result = {
    schema: 1, kind: 'miragem-studio-test-result', result: 'success', studioVersion: '1.1.1', appVersion: '1.2.10',
    target: { ...t, offsets: t.offsets, superroot: t.superroot },
    device: { model: 'Test TV', modelNumber: 'X1', os: '15.0.4.9999', build: 'G1G.04E09999A' },
    payload: { name: `miragem-roku-payload-${t.id}.zip`, size: 2530000, md5: '0123456789abcdef0123456789abcdef', appVersion: '1.2.10' },
    checks: { root: true, manager: true, superroot: true, ssh: true },
    phases: [{ name: 'install_app', ok: true, at: '2026-12-21T12:00:00Z' }],
    log: [
      'ghp_SECRETTOKEN1234567890abcdefghijklmnop',
      'portal http://192.168.18.76:80/plugin_install',
      'mac aa:bb:cc:dd:ee:ff serial TESTSERIAL0001',
      'build G1G.04E09999A offsets OK',
    ],
    token: 'ghp_SECRETTOKEN1234567890abcdefghijklmnop', password: 'fixture-pass-123', serial: 'TESTSERIAL0001', host: '192.168.18.76',
  };
  const clean = sanitizeTestResult(result);
  assert.equal(clean.token, undefined); assert.equal(clean.password, undefined); assert.equal(clean.serial, undefined); assert.equal(clean.host, undefined);
  const json = testResultJson(result);
  for (const bad of ['ghp_SECRET', 'fixture-pass-123', 'TESTSERIAL0001', 'aa:bb:cc:dd:ee:ff', '192.168.18.76']) assert.equal(json.includes(bad), false, bad);
  assert.ok(json.includes('G1G.04E09999A'));
  assert.equal(JSON.parse(json).target.offsets._stext, '0x80100000');
  const md = buildTestResultMarkdown(result, { repo: 'teogabrielofc/miragem' });
  assert.match(md, /Teste de TV/); assert.match(md, /Test TV/); assert.match(md, /4\.9\.118/);
  assert.match(md, /0x80100000/); assert.match(md, /grsec_block/); assert.match(md, /Resultado:\*\* success/);
  for (const bad of ['ghp_SECRET', 'fixture-pass-123', 'TESTSERIAL0001', 'aa:bb:cc:dd:ee:ff', '192.168.18.76']) assert.equal(md.includes(bad), false, bad);
  const issue = buildTestResultIssueUrl(result, { repo: 'teogabrielofc/miragem' });
  assert.match(issue.title, /^\[Teste de TV\] Test TV \/ Modelo X · 4\.9\.118/);
  assert.match(issue.prefilledUrl, /^https:\/\/github\.com\/teogabrielofc\/miragem\/issues\/new\?title=/);
  assert.ok(issue.prefilledUrl.includes('labels=teste-de-tv%2Ckernel-port') || issue.prefilledUrl.includes('labels=teste-de-tv,kernel-port'));
  const big = buildTestResultIssueUrl({ ...result, log: Array(200).fill('x'.repeat(100)) }, { bodyLimit: 1000 });
  assert.equal(big.truncated, true);
  assert.ok(big.prefilledUrl.length < 5000);
});

test('runtime-config C/app: target_config parser, binarios usam CFG, after_root valida primitiva, app 1.2.10 autoApplyRoot', async () => {
  const hdr = fs.readFileSync(path.join(STUDIO_DIR, '..', 'exploit', 'parsejson', 'target_config.h'), 'utf8');
  assert.match(hdr, /tcfg_load\(/); assert.match(hdr, /tcfg_validate\(/); assert.match(hdr, /tcfg_matches_defaults\(/);
  assert.match(hdr, /0x8092f2bcu/); assert.match(hdr, /0x8091e574u/); assert.match(hdr, /grsec_block/); assert.match(hdr, /flag\./);
  const gxb = fs.readFileSync(path.join(STUDIO_DIR, '..', 'exploit', 'parsejson', 'gx_bind_local.c'), 'utf8');
  for (const k of ['CFG.per_cpu_offset', 'CFG.runqueues', 'CFG.rq_curr', 'CFG.rq_idle', 'CFG.task_fs', 'CFG.task_real_cred', 'CFG.task_cred', 'CFG.init_cred', 'CFG.tcp_wmem_data']) assert.ok(gxb.includes(k), k);
  assert.equal(gxb.includes('K_INIT_CRED'), false); assert.equal(gxb.includes('K_TCPWMEM_DATA'), false);
  const srp = fs.readFileSync(path.join(STUDIO_DIR, '..', 'exploit', 'parsejson', 'srpatch_soft.c'), 'utf8');
  assert.ok(srp.includes('CFG.tcp_wmem_data')); assert.ok(srp.includes('CFG.grsec_block')); assert.ok(srp.includes('CFG.grsec_lock')); assert.ok(srp.includes('init_feats'));
  const srt = fs.readFileSync(path.join(STUDIO_DIR, '..', 'exploit', 'parsejson', 'sroot_tool.c'), 'utf8');
  assert.ok(srt.includes('tcfg_load')); assert.ok(srt.includes('cfg.apply'));
  const after = fs.readFileSync(path.join(STUDIO_DIR, '..', 'tools', 'roku_after_root.sh'), 'utf8');
  assert.ok(after.includes('step grsec_lock --no-prim --allow-lock'));
  assert.equal(/step grsec_lock --allow-lock/.test(after), false, 'sem --no-prim nao pode (dobra GhostLock)');
  assert.ok(hdr.includes('has_lock')); assert.ok(hdr.includes('c->nflags > d.nflags')); assert.ok(hdr.includes('grsec_lock != grsec_block+flag.grsec_lock'));
  assert.ok(hdr.includes('ghostlock_version')); assert.ok(hdr.includes('GhostLock v2 nunca no alvo legacy 15.0.4'));
  assert.ok(gxb.includes('CFG.use_v2 && CFG.ghostlock_version == 2'));
  assert.ok(srp.includes('CFG.use_v2 && CFG.ghostlock_version == 2'));
  assert.ok(gxb.includes('CFG.rq_idle == CFG.rq_curr + 4'), 'H536X le curr+idle em 1 corrida');
  assert.ok(gxb.includes('if (use_v2() && !classic_stamp())'), 'stamp v2 respeita stamp_mode (nao quebra CMA)');
  assert.ok(srp.includes('if (use_v2() && !classic_stamp())'), 'srpatch stamp v2 respeita stamp_mode');
  assert.equal(gxb.includes('access("/proc/CMA_threshold"'), false, 'nao decide stamp por access ao proc');
  const selfmd5 = fs.readFileSync(path.join(STUDIO_DIR, '..', 'exploit', 'parsejson', 'self_md5.h'), 'utf8');
  assert.ok(selfmd5.includes('self_md5_exe') && selfmd5.includes('smd5_final'));
  for (const src of [gxb, srp]) {
    assert.ok(src.includes('while (!S->g_stamped) { }'), 'classic espera o stamp em spin puro (timeout ~3s do futex)');
    assert.ok(src.includes('while (!S->g_stamped && spins++ < 200000) usleep(50);'), 'caminho CMA/v2 preserva espera original');
    for (const bad of ['SIGKILL', 'stop_roles', '50000000UL', 'polls++']) assert.equal(src.includes(bad), false, 'classic sem polling/kill perigoso: ' + bad);
    assert.ok(src.includes('#include "self_md5.h"'), 'binario loga md5 proprio');
    assert.ok(src.includes('MIRAGEM_BUILD_REV'), 'rev de build no log');
    assert.ok(src.includes('bin_md5=%s'), 'log de startup com md5 do executavel');
    assert.ok(src.includes('"version"') && src.includes('"--version"'));
    assert.ok(src.includes('syscall(__NR_clock_gettime, CLOCK_MONOTONIC, &kts)'), 'classic usa timespec 32-bit compativel com futex do kernel 4.9');
    assert.ok(src.includes('clock_gettime(CLOCK_MONOTONIC,&ts); ts.tv_sec += 3;'), 'caminho CMA/v2 preserva timeout original');
    assert.ok(src.includes('pin_role_best') && src.includes('pin_checked'), 'pin com fallback/log de erro');
  }
  assert.ok(srp.includes('pin_checked(0, "main")') && gxb.includes('pin_checked(0, "main")'));
  assert.ok(srp.includes('logline("start rev=%s bin_md5=%s'), 'srpatch grava rev/md5 no sr_log');
  assert.ok(gxb.includes('[ghost] no stamp'), 'diagnostico de timeout do stamp');
  assert.ok(srt.includes('!tcfg_matches_defaults(&cfg)'), 'H536X usa ordem antiga default_flags');
  const brs = fs.readFileSync(path.join(STUDIO_DIR, '..', 'apps', 'miragem-roku', 'components', 'MiragemScene.brs'), 'utf8');
  assert.ok(brs.includes('m.appVersion = "1.2.11"')); assert.ok(brs.includes('autoApplyRoot')); assert.ok(brs.includes('startParseJsonInstall()'));
  assert.ok(brs.includes('targetGhostlockOk')); assert.ok(brs.includes('isV2GhostlockTarget')); assert.ok(brs.includes('hasAnyV2Offset'));
  assert.ok(brs.includes('lines.Push("stamp_mode=" + sm)'), 'targetEnvText grava stamp_mode explicito');
  assert.ok(brs.includes('ghostlock_version='));
  assert.ok(brs.includes('function targetEnvText(kt as Object) as String'));
  assert.ok(brs.includes('if ver = 2 then keys.Push("ghost_buf")'), 'targetEnvText so inclui os 5 campos v2 no alvo v2');
  assert.ok(brs.includes('if hasAnyV2Offset(kt) then return false'), 'legacy 15.0.4 recusa campos v2');
  assert.ok(brs.includes('if not v2OffsetsPresent(kt) then return false'), 'v2 15.3.4 exige os 5 campos v2');
  assert.ok(brs.includes('if isLegacyH536xIdentity(kt) then return false'), 'identidade legacy nao pode virar v2');
  assert.ok(brs.includes('LEGACY_ENV_BAD')); assert.ok(brs.includes('TARGET_ENV_OK'));
  // zip base tem binarios recompilados e config runtime; default/latest = 15.3.4 v2
  const z = unzipSync(BASE_ZIP);
  assert.ok(z['bin/gx_bind_soft'] && z['bin/srpatch'] && z['bin/sroot_tool'] && z['bin/target.env'] && z['bin/target.json']);
  {
    const { md5: md5fn } = await import('../www/core/bytes.js');
    for (const name of ['gx_bind_soft', 'srpatch']) {
      const onDisk = fs.readFileSync(path.join(STUDIO_DIR, '..', 'apps', 'miragem-roku', 'bin', name));
      assert.equal(md5fn(z['bin/' + name]), md5fn(onDisk), 'ZIP embutido sincronizado com bin/' + name);
      assert.ok(Buffer.from(z['bin/' + name]).includes(Buffer.from('2026-12-24-classic-spin+diag1')), 'binario novo com rev no ZIP: ' + name);
    }
  }
  assert.ok(z['bin/kernels.json'] && z['data/targets/h536x-15.0.4.5537.env'] && z['data/targets/h536x-15.3.4.2402.env'] && z['data/targets/3940x2-16.0.4.853.env'] && z['data/targets/3940x2-16.0.4.853.json']);
  assert.ok(dec.decode(z['bin/kernels.json']).includes('"model_ids"'));
  assert.ok(dec.decode(z['targets.json']).includes('"model_ids"'));
  const envTxt = dec.decode(z['bin/target.env']);
  assert.ok(envTxt.includes('id=h536x-15.3.4.2402')); assert.ok(envTxt.includes('ghostlock_version=2')); assert.ok(envTxt.includes('stamp_mode=v2'));
  assert.ok(envTxt.includes('grsec_block=0x8081d50c')); assert.ok(envTxt.includes('task_cred=0x500')); assert.ok(envTxt.includes('flag.grsec_lock=0x5c'));
  assert.ok(envTxt.includes('ghost_buf=0x8088aa2c'));
  const legTxt = dec.decode(z['data/targets/h536x-15.0.4.5537.env']);
  assert.ok(legTxt.includes('id=h536x-15.0.4.5537')); assert.ok(legTxt.includes('ghostlock_version=1'));
  assert.ok(legTxt.includes('grsec_block=0x8091e518')); assert.ok(legTxt.includes('task_cred=0x510'));
  assert.equal(/^ghost_buf=/m.test(legTxt), false);
  assert.equal(/^stamp_mode=/m.test(legTxt), false);
  const t3940Txt = dec.decode(z['data/targets/3940x2-16.0.4.853.env']);
  assert.ok(t3940Txt.includes('id=3940x2-16.0.4.853') && t3940Txt.includes('stamp_mode=classic'));
  const binAfter = dec.decode(z['bin/after_root.sh']);
  assert.ok(binAfter.includes('step grsec_lock --no-prim --allow-lock'));
  assert.equal(/step grsec_lock --allow-lock/.test(binAfter), false);
  assert.ok(binAfter.includes('SUPERROOT FAIL') && binAfter.includes('superroot=$srword'), 'after_root exige superroot ok para DONE/install.done');
  // H536X legacy validado (1.2.0): arquivos embutidos e selecao no app
  for (const [name, md5] of [['gx_bind_soft','99f5bbc5174afe917fd04425ad389003'],['srpatch','68fb42c4f8d10097e0bae69b3c221862'],['sroot_tool','8fe1ddc5b90b1c0375a2f1976ade05f4']]) {
    assert.ok(z['bin/legacy_h536x/' + name], 'legacy ' + name);
    const { md5: md5fn } = await import('../www/core/bytes.js');
    assert.equal(md5fn(z['bin/legacy_h536x/' + name]), md5, 'legacy md5 ' + name);
  }
  const legAfter = dec.decode(z['bin/legacy_h536x/after_root.sh']);
  assert.ok(legAfter.includes('step grsec_lock --no-prim --allow-lock'));
  assert.ok(brs.includes('isLegacyH536xTarget')); assert.ok(brs.includes('legacyPayloadCmd')); assert.ok(brs.includes('pkg:/bin/legacy_h536x'));
  assert.ok(brs.includes('if writeSelectedTargetFiles(kt) then'));
  assert.equal(brs.includes('if not isLegacyH536xTarget(kt) then\n        if writeSelectedTargetFiles(kt)'), false, 'legacy tambem precisa gravar target.env v1');
});
