import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(REPO, p));

test('Privacy ELF integrado: C source, build artifact ARM estatico e ZIP do app', () => {
  for (const f of [
    'tools/privacy/privacy.h', 'tools/privacy/privacy_core.c', 'tools/privacy/main.c',
    'tools/privacy/build.sh', 'tools/privacy/test_privacy.py', 'tools/privacy/test_privacy.c',
    'tools/privacy/test_privacy_boot.py', 'tools/miragem-privacy.arm',
    'apps/miragem-roku/bin/miragem-privacy',
  ]) assert.ok(exists(f), `arquivo ausente: ${f}`);
  const core = read('tools/privacy/privacy_core.c');
  for (const s of [
    'logs.roku.com', 'wakeword4.cti.roku.com', 'ACR/Enabled', 'AdIdTrackingDisabled',
    'Bluetooth/AuxDataAutoUpdate', 'sinkhole_only', 'firewall_payload_unavailable', 'ipv6_unavailable',
    'implementation', 'PRIVACY_VERSION',
  ]) assert.ok(core.includes(s), `core sem ${s}`);
  for (const bad of ['flashcp', 'nandwrite', 'ubiformat', 'reboot', 'poweroff']) {
    assert.equal(core.includes(bad), false, `nao deve conter ${bad}`);
  }
  const hdr = read('tools/privacy/privacy.h');
  assert.ok(hdr.includes('miragemprivacy:/nvram/miragem/bin/miragem-privacy'));
  assert.ok(hdr.includes('/nvram/miragem/autostart.conf'));
  assert.ok(hdr.includes('/nvram/miragem/privacy/backup/linkdb.tsv'));
  for (const c of ['status', 'apply', 'restore', 'linkdb-apply', 'linkdb-restore', 'linkdb-status', 'version']) {
    // CLI aceita todos os comandos
    assert.ok(core.includes(`"${c}"`) || hdr.includes(c), `cli sem ${c}`);
  }
  const elf = fs.readFileSync(path.join(REPO, 'tools/miragem-privacy.arm'));
  assert.equal(elf.subarray(0, 4).toString('hex'), '7f454c46', 'ELF magic');
  assert.equal(elf[4], 1, 'ELF32');
  assert.equal(elf.readUInt16LE(18), 40, 'EM_ARM');
  assert.equal(elf.readUInt16LE(16), 2, 'ET_EXEC estatico');
  const md5 = (p) => execFileSync('md5sum', [path.join(REPO, p)]).toString().split(/\s+/)[0];
  assert.equal(md5('tools/miragem-privacy.arm'), md5('apps/miragem-roku/bin/miragem-privacy'));
  const zipPath = path.join(REPO, 'apps/miragem-roku/dist/miragem-roku.zip');
  if (fs.existsSync(zipPath)) {
    const list = execFileSync('unzip', ['-Z1', zipPath]).toString().split('\n');
    for (const f of ['bin/miragem-privacy', 'bin/miragemd', 'bin/after_root.sh',
      'bin/legacy_h536x/after_root.sh', 'data/root_persist_tv.sh',
      'data/root_persist_boot.sh', 'data/root_persist_restore_hook.sh']) {
      assert.ok(list.includes(f), `zip sem ${f}`);
    }
    const ar = execFileSync('unzip', ['-p', zipPath, 'bin/after_root.sh']).toString();
    assert.ok(ar.includes('privacy_boot_autostart'));
    assert.ok(ar.includes('/nvram/miragem/autostart.conf'));
    assert.ok(ar.includes('/nvram/miragem/bin/miragem-privacy'));
    assert.equal(ar.includes('privacy_auto_apply'), false);
    const arLegacy = execFileSync('unzip', ['-p', zipPath, 'bin/legacy_h536x/after_root.sh']).toString();
    assert.ok(arLegacy.includes('privacy_boot_autostart'));
  }
  // BUNDLE 31 arquivos (bin/miragem-privacy adicionado)
  const tv = read('tools/root_persist_tv.sh');
  assert.ok(tv.includes('REQUIRED_FILES=31'));
  assert.ok(tv.includes('miragem-privacy'));
  const boot = read('tools/root_persist_boot.sh');
  assert.ok(boot.includes('appx/miragem-privacy'));
  assert.ok(tv.includes('privacy_boot_autostart') || read('tools/roku_after_root.sh').includes('privacy_boot_autostart'));
});

test('Privacy ELF: config allowlist/seguranca no boot e apps.sh', () => {
  for (const f of ['tools/roku_after_root.sh', 'tools/legacy_h536x/roku_after_root.sh']) {
    const ar = read(f);
    assert.ok(ar.includes('privacy_boot_autostart'));
    assert.ok(ar.includes('SR_OK'));
    assert.ok(ar.includes('privacy_config_state'));
    assert.ok(ar.includes('miragemprivacy:/nvram/miragem/bin/miragem-privacy'));
    assert.ok(ar.includes('fail-closed'));
    assert.ok(ar.includes('privacy_legacy_state'));
    assert.ok(ar.includes('env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin'));
    assert.ok(ar.includes('privacy_stage_bin'));
    assert.ok(ar.includes('0:0:755'));
    assert.ok(ar.includes('0:0:644'));
    assert.equal(ar.includes('privacy_auto_apply'), false);
    assert.equal(ar.includes('privacy.sh'), false, 'boot novo nao chama mais privacy.sh');
  }
  const apps = read('tools/apps.sh');
  assert.ok(apps.includes('/nvram/miragem/autostart.conf'));
  assert.ok(apps.includes('/nvram/miragem/bin/miragem-privacy'));
  assert.ok(apps.includes('LinkDB/backup preservados'));
});

test('Privacy ELF: manager /api/privacy e UI MiragemScene', () => {
  const c = read('tools/miragemd.c');
  for (const s of [
    'api_privacy', 'api_privacy(c, method, body)', '"privacy"', 'PRIVACY_CONF', 'PRIVACY_LINE',
    'privacy_write_conf', 'privacy_atomic_text', 'privacy_stage_bin',
    'privacy_elf_shape', 'requer superroot ativo', 'priv_legacy', 'priv_conf_en',
  ]) assert.ok(c.includes(s), `miragemd.c sem ${s}`);
  const brs = read('apps/miragem-roku/components/MiragemScene.brs');
  for (const s of [
    'queuePrivacy', 'handlePrivacyResult', 'privacySummaryText', 'privacyRowAction',
    '/api/privacy', 'settings_privacy', 'pv_refresh', 'pv_enable', 'pv_disable',
    'pv_confirm_enable_body', 'pv_confirm_disable_body', 'pv_limited', 'pv_legacy',
  ]) assert.ok(brs.includes(s), `MiragemScene sem ${s}`);
  for (const key of ['set_privacy', 'pv_btn_enable', 'pv_btn_disable', 'pv_toast_enabled',
    'pv_toast_disabled', 'pv_requires_root', 'pv_unsupported_body']) {
    const n = (brs.match(new RegExp('\\b' + key + ':', 'g')) || []).length;
    assert.ok(n >= 2, `${key} deve existir em PT e EN`);
  }
  assert.ok(brs.includes('/api/privacy'), 'app fala com o manager, nao escreve em /nvram');
});
