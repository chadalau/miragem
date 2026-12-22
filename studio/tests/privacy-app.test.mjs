import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_DIR } from './helpers.mjs';

const REPO = path.resolve(STUDIO_DIR, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(REPO, p));

test('Miragem Privacy: app BrightScript/SceneGraph com agente root e i18n PT/EN/ES', () => {
  for (const f of [
    'apps/miragem-privacy/manifest',
    'apps/miragem-privacy/source/main.brs',
    'apps/miragem-privacy/components/PrivacyScene.xml',
    'apps/miragem-privacy/components/PrivacyScene.brs',
    'apps/miragem-privacy/components/PrivacyTask.xml',
    'apps/miragem-privacy/components/PrivacyTask.brs',
    'apps/miragem-privacy/make_assets.py',
    'apps/miragem-privacy/package.py',
    'tools/privacy.sh',
    'tools/build_privacy_app.py',
    'docs/PRIVACY.md',
  ]) {
    assert.ok(exists(f), `arquivo ausente: ${f}`);
  }
  const manifest = read('apps/miragem-privacy/manifest');
  assert.match(manifest, /^title=Miragem Privacy$/m);
  assert.match(manifest, /^major_version=1$/m);
  assert.match(manifest, /^ui_resolutions=fhd,hd$/m);
  const scene = read('apps/miragem-privacy/components/PrivacyScene.brs');
  for (const k of ['pt:', 'en:', 'es:']) assert.ok(scene.includes(k), `i18n ${k}`);
  assert.ok(scene.includes('/api/tweaks/run'));
  assert.ok(scene.includes('GetCurrentLocale'));
  assert.ok(scene.includes('startAction("apply")'));
  assert.ok(scene.includes('startAction("restore")'));
  assert.ok(scene.includes('m.appVersion = "1.0.1"'));
  const task = read('apps/miragem-privacy/components/PrivacyTask.brs');
  assert.ok(task.includes('AsyncPostFromString'));
  assert.ok(task.includes('privacy-resp-body.txt'));
  assert.ok(!task.includes('tmp:/privacy-debug.txt'));
});

test('tools/privacy.sh: dominios/patterns, idempotencia e restore sem firmware/MTD', () => {
  const sh = read('tools/privacy.sh');
  for (const d of [
    'logs.roku.com', 'liberty.logs.roku.com', 'scribe.logs.roku.com',
    'sw-update.cs.roku.com', 'update.roku.com', 'component-cdn.cs.roku.com',
    'lat-services.api.data.roku.com', 'i.ads.roku.com', 'identity.ads.roku.com',
    'liberty.cores.roku.com', 'giga.cores.roku.com', 'voice.roku.com',
    'voice-service.voice.roku.com', 'hints.voice.roku.com',
    'wakeword4.cti.roku.com', 'samples.voice.cti.roku.com',
  ]) assert.ok(sh.includes(d), `dominio ausente: ${d}`);
  for (const k of [
    'ACR/Enabled=false', 'ACR/Authorize=false', 'ACR/AutoSuggestEnabled=false',
    'ACR/Backoff=false', 'ACR/DAI/Enabled=false', 'ACR/DAI/Authorize=false',
    'AdIdTrackingDisabled=true', 'IsOptOutVoice=true', 'HbbTVDoNotTrack=true',
    'Bluetooth/AutoUpdate=false', 'Bluetooth/AuxDataAutoUpdate=false',
  ]) assert.ok(sh.includes(k), `chave LinkDB ausente: ${k}`);
  assert.ok(sh.includes('MIRAGEM_PRIVACY'));
  assert.ok(sh.includes('MIRAGEM_PRIVACY6'));
  assert.ok(sh.includes('mount --bind'));
  assert.ok(sh.includes('kill -HUP'));
  assert.ok(sh.includes('/nvram/miragem/privacy'));
  assert.ok(sh.includes('linkdb.tsv'));
  assert.ok(sh.includes('REJECT --reject-with tcp-reset'));
  assert.ok(sh.includes('string --algo bm'));
  // nunca executa comandos de flash/MTD/reboot (cita MTD apenas em comentario)
  assert.ok(!/\b(flashcp|nandwrite|ubiformat|mtd_debug|reboot|poweroff)\b/i.test(sh));
});

test('tools/apps.sh: app SDK em slot de tema recebe SDKLauncherSupported=1 e restore rawstr', () => {
  const apps = read('tools/apps.sh');
  assert.ok(apps.includes('SDKLauncherSupported'));
  assert.ok(apps.includes('rawstr 0x%s 1'));
  assert.ok(apps.includes('"$_pid" rawstr "0x$_lvstr" "$_ov"'));
  assert.ok(apps.includes('_wp_ndk'));
  assert.ok(apps.includes('if [ -z "$_wp_ndk" ] && _wp_has SDKLauncherSupported'));
  assert.ok(apps.includes('if [ -z "$_ndk" ] && grep -q "key=\'SDKLauncherSupported\'"'));
  assert.ok(apps.includes('reapply)'));
  assert.ok(apps.includes('cmd_reapply'));
});

test('catalogo/pacote: entrada privacy e ZIP final conferem tamanho/md5', () => {
  const idx = JSON.parse(read('store/index.json'));
  const app = idx.apps.find((a) => a.id === 'privacy');
  assert.ok(app, 'entrada privacy ausente em store/index.json');
  assert.equal(app.kind, 'app');
  assert.equal(app.requires_root, true);
  assert.equal(app.package, 'miragem-privacy.zip');
  assert.equal(app.url, 'packages/miragem-privacy.zip');
  assert.equal(app.size, 337930);
  assert.equal(app.version, '1.0.1');
  assert.equal(app.md5, '29fa309b906dea231dded4dfdbd1e142');
  const zipPath = path.join(REPO, 'store/packages/miragem-privacy.zip');
  assert.ok(fs.existsSync(zipPath), 'store/packages/miragem-privacy.zip ausente');
  const raw = fs.readFileSync(zipPath);
  assert.equal(raw.length, app.size);
  assert.equal(crypto.createHash('md5').update(raw).digest('hex'), app.md5);
  // dist/ e' saida de build ignorada pelo git; em clone limpo o pacote versionado
  // e' store/packages/miragem-privacy.zip (validado acima). Se o build local
  // existir, confere que e' identico.
  const dist = path.join(REPO, 'apps/miragem-privacy/dist/miragem-privacy.zip');
  if (fs.existsSync(dist)) {
    assert.equal(fs.statSync(dist).size, app.size);
    assert.equal(crypto.createHash('md5').update(fs.readFileSync(dist)).digest('hex'), app.md5);
  }
});
