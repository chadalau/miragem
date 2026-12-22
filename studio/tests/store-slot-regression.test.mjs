import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_DIR } from './helpers.mjs';

const REPO = path.resolve(STUDIO_DIR, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');

test('apps.sh: retag mantem ID original, id_order lexicografico, espelho SdkLauncher e restore de attr/json/symlink', () => {
  const apps = read('tools/apps.sh');
  const rid = apps.slice(apps.indexOf('runtime_id_for()'), apps.indexOf('attr_dump_to()'));
  const same = rid.indexOf('find_used_runtime "$_src"');
  const suffix = rid.indexOf('for _suf in mir m m1');
  assert.ok(same >= 0 && suffix > same, 'runtime_id_for deve preferir o mesmo ID antes do sufixo *mir');
  assert.ok(!rid.includes('696778mir'), 'sem atalho hardcoded para 696778mir');
  assert.ok(apps.includes('($0 "") > (s "")'), 'id_order_ok deve comparar strings no awk (nao numerico)');
  assert.ok(apps.includes('mirror_overlays_to_sdk'), 'deve espelhar overlays no chroot do SdkLauncher');
  assert.ok(apps.includes('sdk_chroot_roots'), 'deve descobrir chroot do SdkLauncher');
  assert.ok(apps.includes('original.attr.json'), 'remove deve restaurar attr json em /tmp/ipc/plugins');
  assert.ok(apps.includes('write_patched_attr_json'), 'install deve sincronizar attr json em /tmp/ipc/plugins com o attr em memoria');
  assert.ok(apps.includes('reapply)'), 'apps.sh deve ter comando reapply');
  assert.ok(apps.includes('app_is_applied'), 'install/status/remove devem detectar se o attr vivo e o app ou o slot original homonimo');
  assert.ok(apps.includes('nao esta aplicado nesta sessao'), 'remove deve pular restore quando o app nao esta aplicado');
  assert.ok(apps.includes('cmd_reapply'), 'apps.sh deve reaplicar apps do registro');
  assert.ok(apps.includes('attr_file_volatile'), 'deve detectar slot screensaver/tema ativo (Roku restaura o original)');
  assert.ok(apps.includes('meta_slot_volatile'), 'reapply deve checar volatilidade pelo backup/meta do slot');
  assert.ok(apps.includes('migrado slot'), 'reapply deve migrar app de slot volatil para slot oculto seguro');
  assert.ok(apps.includes('screensaver/tema ativo'), 'install deve recusar slot screensaver/tema ativo');
  for (const f of ['tools/roku_after_root.sh', 'tools/legacy_h536x/roku_after_root.sh']) {
    const ar = read(f);
    assert.ok(ar.includes('apps.sh reapply'), f + ' deve chamar apps.sh reapply apos o root');
    assert.ok(ar.includes('/nvram/miragem/apps.sh'), f + ' deve persistir apps.sh atualizado');
  }
  assert.ok(apps.includes('attr json atualizado'), 'install deve logar atualizacao do attr json');
  assert.ok(apps.includes('ln -s "$PLUG_REAL/$_src.zip"'), 'remove deve devolver symlink original na plugin_view');
  const wp = apps.slice(apps.indexOf('write_patch_script()'), apps.indexOf('got_patch_start()'));
  assert.ok(wp.includes('clip_attr_sso "$_title"'), 'title do patch attr deve caber em SSO (<=15) para nao corromper backup');
  assert.ok(wp.includes('clip_attr_sso "$_desc"'), 'description do patch attr deve caber em SSO (<=15)');
  assert.ok(!/\bexp\s*=/.test(apps), 'nao usar nome de funcao builtin awk (exp) como variavel');
});

test('app Roku 1.2.8: slot picker so oculta seguros, nota/abrir app, reapply e i18n PT/EN', () => {
  const manifest = read('apps/miragem-roku/manifest');
  assert.ok(manifest.includes('build_version=8'));
  const brs = read('apps/miragem-roku/components/MiragemScene.brs');
  assert.ok(brs.includes('m.appVersion = "1.2.8"'));
  assert.ok(brs.includes('if not jsonFlag(sl, "safe") then skip = true'));
  assert.ok(brs.includes('"store_launch"'));
  assert.ok(brs.includes('sendRemote("launch", "", rt, "")'));
  assert.ok(brs.includes('/api/apps/reapply'));
  assert.ok(brs.includes('apps reapply start'));
  for (const key of ['store_slot_note', 'store_slot_note_sub', 'store_launch', 'store_launch_sub']) {
    const count = (brs.match(new RegExp('\\b' + key + ':', 'g')) || []).length;
    assert.ok(count >= 2, `${key} deve existir em PT e EN`);
  }
  assert.ok(/store_slot_sub: "Automático/.test(brs));
  assert.ok(/store_slot_sub: "Automatic/.test(brs));
});

test('miragemd: buffers de /api/apps e /api/apps/slots suportam lista maior de slots', () => {
  const c = read('tools/miragemd.c');
  assert.ok(c.includes('char out[32768], sjs[16384], sljs[32768], body[65536];'));
  assert.ok(c.includes('char out[32768], sljs[32768], resp[40960];'));
  assert.ok(c.includes('apps/reapply'));
});
