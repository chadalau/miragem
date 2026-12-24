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

test('app Roku 1.2.11: slot picker so oculta seguros, nota/abrir app, reapply e i18n PT/EN', () => {
  const manifest = read('apps/miragem-roku/manifest');
  assert.ok(manifest.includes('build_version=11'));
  const brs = read('apps/miragem-roku/components/MiragemScene.brs');
  assert.ok(brs.includes('m.appVersion = "1.2.11"'));
  assert.ok(brs.includes('if not jsonFlag(sl, "safe") then skip = true'));
  assert.ok(brs.includes('"store_launch"'));
  assert.ok(brs.includes('sendRemote("launch", "", rt, "")'));
  assert.ok(brs.includes('/api/apps/reapply'));
  assert.ok(brs.includes('settings_reapply'));
  assert.ok(brs.includes('apps reapply manual start'));
  assert.equal(brs.includes('apps reapply start (manager root online)'), false, 'nao pode bloquear o status de persistencia no startup');
  for (const key of ['store_slot_note', 'store_slot_note_sub', 'store_launch', 'store_launch_sub']) {
    const count = (brs.match(new RegExp('\\b' + key + ':', 'g')) || []).length;
    assert.ok(count >= 2, `${key} deve existir em PT e EN`);
  }
  assert.ok(/store_slot_sub: "Automático/.test(brs));
  assert.ok(/store_slot_sub: "Automatic/.test(brs));
  // 1.2.10: root persistente V2 direto em rpTask (sem fila lenta) + strings PT/EN
  assert.ok(brs.includes('id="rpTask"') || read('apps/miragem-roku/components/MiragemScene.xml').includes('id="rpTask"'));
  assert.ok(brs.includes('onRpTaskPayload'));
  assert.ok(brs.includes('handleRootPersistResult'));
  assert.ok(brs.includes('m.rpTask.control = "RUN"'));
  assert.ok(brs.includes('/api/tweaks/run'));
  assert.ok(brs.includes('root_persist_tv.sh'));
  assert.ok(brs.includes('settings_rootpersist'));
  assert.ok(brs.includes('rootPersistRowAction'));
  assert.ok(brs.includes('queueRootPersist'));
  assert.ok(brs.includes('rp_confirm_enable_body'));
  assert.ok(brs.includes('rp_cap_validated'));
  assert.ok(brs.includes('rp_cap_experimental'));
  assert.ok(brs.includes('rp_cap_needs_port'));
  assert.ok(brs.includes('rp_state_not_installed'));
  for (const key of ['set_rp', 'rp_btn_enable', 'rp_btn_disable', 'rp_confirm_disable_title', 'rp_confirm_experimental_warn', 'rp_toast_enabled']) {
    const count = (brs.match(new RegExp('\\b' + key + ':', 'g')) || []).length;
    assert.ok(count >= 2, `${key} deve existir em PT e EN`);
  }
  assert.equal(brs.includes('m.appVersion = "1.2.8"'), false);
  assert.ok(brs.includes('rp_cap_needs_port') && brs.includes('needs_port'));
});

test('root persistente V2 portatil: boot/scripts/after_root/privacy auto/miragemd', () => {
  const boot = read('tools/root_persist_boot.sh');
  assert.ok(boot.includes('detect_mechanism'));
  assert.ok(boot.includes('target_env_ok'));
  assert.ok(boot.includes('experimental'));
  assert.ok(boot.includes('validated'));
  assert.ok(boot.includes('mechanism_present='));
  assert.ok(boot.includes('target_id='));
  assert.ok(boot.includes('MIRAGEM_ROOT_PERSIST_BOOT_V2'));
  assert.ok(boot.includes('settle=uptime_min'));
  assert.ok(boot.includes('SETTLE_UPTIME'));
  assert.ok(boot.includes('returning immediately'));
  assert.equal(boot.includes('timeout20s'), false, 'boot nao pode bloquear rcS (watchdog)');
  assert.equal(boot.includes('MIRAGEM_RP_FAST_BOOT'), false);
  assert.ok(boot.includes('restore_hook.sh'));
  assert.ok(boot.includes('exec /bin/busybox setsid "$APPX/gx_bind_soft" esc'));
  assert.ok(boot.includes('sleep 25'), 'worker deve ficar quieto durante GhostLock');
  assert.ok(boot.includes('install.done'));
  assert.ok(boot.includes('while [ -f "$BASE/ENABLED" ]'), 'watcher uid501 do hook');
  assert.ok(boot.includes('-lt 15'), 'watcher recria hook a cada 15s');
  const restore = read('tools/root_persist_restore_hook.sh');
  assert.ok(restore.includes('SharedObjectNumPages'));
  assert.ok(restore.includes('detect_mechanism') || restore.includes('/etc/init.d/S20nvram_sharedobject'));
  const pc = read('tools/root_persist.sh');
  assert.ok(pc.includes('validate_target_env'));
  assert.ok(pc.includes('target.env'));
  assert.ok(pc.includes('experimental'));
  assert.ok(pc.includes('validated'));
  assert.ok(pc.includes("mode=\"experimental\""));
  assert.ok(pc.includes('MIRAGEM_TV_KERNEL'));
  const tv = read('tools/root_persist_tv.sh');
  assert.ok(tv.includes('target_env_file'));
  assert.ok(tv.includes('validate_target_env_file'));
  assert.ok(tv.includes('needs_port'));
  assert.ok(tv.includes('experimental'));
  assert.ok(tv.includes('root_persist_boot.sh'));
  assert.ok(tv.includes('data/root_persist_restore_hook.sh'));
  assert.ok(tv.includes('SharedObjectNumPages'));
  assert.ok(tv.includes('root_persist_tv.sh status|stage|enable|disable'));
  assert.ok(pc.includes('cp -f "$out/appx/after_root_orig.sh" "$out/appx/after_root.sh"'), 'boot usa after_root.sh original direto');
  assert.equal(pc.includes('WRAP_EOF'), false, 'sem wrapper after_root no bundle');
  assert.ok(tv.includes('cp -f "$STAGE/appx/after_root_orig.sh" "$STAGE/appx/after_root.sh"'), 'bundle TV usa after_root.sh original direto');
  assert.equal(tv.includes('WRAPPER_TEXT'), false, 'sem wrapper after_root no bundle TV');
  assert.ok(boot.includes('/tmp/app_perf/start_app'), 'worker deve esperar Application');
  assert.ok(tv.includes('/tmp/app_perf/start_app'), 'TV script detecta start_app');
  assert.ok(boot.includes('ghostlock_version=1') && boot.includes('ghostlock_version=2'), 'boot valida versao GhostLock');
  assert.ok(boot.includes('findtask=0 lock=0 superroot=ok'), 'worker exige superroot ok');
  assert.ok(boot.includes('SUPERROOT FAIL'), 'worker detecta falha de superroot');
  assert.ok(boot.includes('stamp_mode'), 'boot valida stamp_mode');
  assert.ok(boot.includes('campo v2 proibido no legacy 15.0.4'), 'boot recusa campos v2 no legacy');
  assert.ok(pc.includes('ghostlock_version=1') && pc.includes('ghostlock_version=2'), 'PC valida versao GhostLock');
  assert.ok(pc.includes('data/targets/*.env') && pc.includes('data/targets/$tid.json'), 'PC escolhe env/json por alvo');
  assert.ok(tv.includes('data/targets/h536x-15.0.4.5537.env') && tv.includes('data/targets/$tid_env.json'), 'TV escolhe env/json por alvo');
  assert.ok(tv.includes('target.env experimental invalido/divergente') && tv.includes('target.env validated sem ghostlock_version=1'));
  for (const src of [boot, pc, tv]) {
    assert.ok(src.includes('/nvram/miragem/rootpersist/ENABLED') || src.includes('$BASE/ENABLED'), 'deve respeitar ENABLED');
  }
  // Privacy ELF integrado no boot nos dois after_root (config allowlist + migracao legado, nunca restore)
  for (const f of ['tools/roku_after_root.sh', 'tools/legacy_h536x/roku_after_root.sh']) {
    const ar = read(f);
    assert.ok(ar.includes('privacy_boot_autostart'), f);
    assert.ok(ar.includes('privacy_config_state'), f);
    assert.ok(ar.includes('/nvram/miragem/autostart.conf'), f);
    assert.ok(ar.includes('/nvram/miragem/bin/miragem-privacy'), f);
    assert.ok(ar.includes('miragemprivacy:/nvram/miragem/bin/miragem-privacy'), f);
    assert.ok(ar.includes('privacy_legacy_state'), f);
    assert.ok(ar.includes('/nvram/miragem/apps/privacy.meta'), f);
    assert.ok(ar.includes('/nvram/miragem/privacy/enabled'), f);
    assert.ok(ar.includes('privacy-boot.log'), f);
    assert.equal(ar.includes('privacy_auto_apply'), false, f + ' nao deve manter auto apply antigo');
    assert.equal(/"\$_pscript" restore/.test(ar), false, f + ' nao pode chamar restore no boot');
  }
  const c = read('tools/miragemd.c');
  assert.ok(c.includes('api_persistence'));
  assert.ok(c.includes('/api/persistence') || c.includes('"persistence"'));
  assert.ok(c.includes('persist_hook_path'));
  assert.ok(c.includes('SharedObjectNumPages'));
  // build do app inclui data/root_persist_*.sh (fora de bin/ -> bundle 31 arquivos com ELF)
  const buildPy = read('tools/build_parsejson_app.py');
  assert.ok(buildPy.includes('root_persist_tv.sh'));
  assert.ok(buildPy.includes('root_persist_boot.sh'));
  assert.ok(buildPy.includes('root_persist_restore_hook.sh'));
  assert.ok(buildPy.includes('"data/" + src_name'));
});

test('miragemd: buffers de /api/apps e /api/apps/slots suportam lista maior de slots', () => {
  const c = read('tools/miragemd.c');
  assert.ok(c.includes('char out[32768], sjs[16384], sljs[32768], body[65536];'));
  assert.ok(c.includes('char out[32768], sljs[32768], resp[40960];'));
  assert.ok(c.includes('apps/reapply'));
});
