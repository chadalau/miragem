import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { STUDIO_DIR } from './helpers.mjs';

const REPO = path.resolve(STUDIO_DIR, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const BRS_REL = 'apps/miragem-roku/components/MiragemScene.brs';

function declIndex(src, name) {
  let best = -1;
  for (const prefix of ['function ', 'sub ']) {
    const i = src.indexOf(prefix + name + '(');
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

function fnBody(src, name, nextName) {
  const start = declIndex(src, name);
  assert.ok(start >= 0, 'funcao/sub ausente: ' + name);
  let end = -1;
  if (nextName) {
    for (const prefix of ['function ', 'sub ']) {
      const i = src.indexOf(prefix + nextName + '(', start + 1);
      if (i > start && (end < 0 || i < end)) end = i;
    }
  }
  return src.slice(start, end > start ? end : start + 12000);
}

test('descoberta ParseJSON (issue #3): diagnostico de alinhamento/leitura curta, guardas e sem escrita', () => {
  const brs = read(BRS_REL);

  // Bucket 256B: nao assumir 4K, nao mascarar para 4K.
  assert.ok(brs.includes('function dynAlignLabel(addr as LongInteger) as String'));
  // P-spray marker (0x5050505A) seen on second run in same session/16.0.4: never accept as classHigh3
  assert.ok(brs.includes('h <> &h505050'));
  assert.ok(brs.includes('high3 <> &h505050'));
  assert.ok(brs.includes('marcador P-spray 0x505050'));
  assert.ok(brs.includes('if (addr and &hfff) = 0 then return "4K"'));
  assert.ok(brs.includes('if (addr and 255) = 0 then return "256B"'));
  assert.ok(brs.includes('page = (leak >> 8) * 256'), 'bucket 256B deve continuar sendo classHigh3 << 8');
  const prep = fnBody(brs, 'dynPrepareParseJson', 'findParseJsonTarget');
  assert.ok(prep.includes('align = dynAlignLabel(page)'));
  assert.ok(prep.includes('nao exigir alinhamento 4K'));
  assert.ok(prep.includes('st["discPageAlign"] = align'));
  assert.equal(/Int\(page\s*\/\s*4096\)\s*\*\s*4096/.test(prep), false, 'nao pode arredondar o bucket de classes para 4K');

  // Leituras curtas/NUL: contar em vez de exigir Count()=12 silenciosamente.
  assert.equal(brs.includes('if b.Count() = 12 then'), false, 'varredura nao pode exigir exatamente 12 bytes');
  assert.ok(prep.includes('if cnt >= 12 then'));
  assert.ok(prep.includes('scanShort = scanShort + 1'));
  assert.ok(prep.includes('scanEmpty = scanEmpty + 1'));
  assert.ok(prep.includes('scanNameShort = scanNameShort + 1'));
  assert.ok(prep.includes('scanMaxLen'));
  assert.ok(prep.includes('curtos/NUL='));
  assert.ok(prep.includes('leituras curtas/NUL impedem header de 12B'));
  assert.ok(prep.includes('st["dynScan"] = { bucket: page, align: align'));
  assert.ok(brs.includes('sub dynNote(st as Object, msg as String)'));
  assert.ok(brs.includes('function dynWalkSummary(st as Object) as String'));
  assert.ok(brs.includes('function dynLibScanSummary(st as Object) as String'));
  assert.ok(brs.includes('MIRAGEM: dyn diag '));

  // Walk: nunca GetSignedLong antes de Count() >= 12; motivo de saida e ciclo.
  const walk = fnBody(brs, 'dynFindClassByName', 'dynFindLibBaseByReader');
  assert.ok(walk.includes('if bh < 12 then'));
  assert.ok(walk.indexOf('if bh < 12 then') < walk.indexOf('b.GetSignedLong(1)'), 'guard de header antes de GetSignedLong');
  assert.ok(walk.includes('exitWhy = "name_ptr_invalid"'));
  assert.ok(walk.includes('exitWhy = "short_header('));
  assert.ok(walk.includes('exitWhy = "header_empty"'));
  assert.ok(walk.includes('exitWhy = "cycle"'));
  assert.ok(walk.includes('exitWhy = "step_limit"'));
  assert.ok(walk.includes('exitWhy = "next_out_of_region"'));
  assert.ok(walk.includes('st["dynWalk"] = {'));
  assert.ok(walk.includes('maxHeaderLen'));
  assert.equal(/GetSignedLong\(2\)/.test(walk.slice(0, walk.indexOf('if bh < 12 then'))), false);

  // Reader: setup invalido e vazio nao viram resultado stale/crash.
  const setup = fnBody(brs, 'dynSetupReader', 'dynFakeRead');
  assert.ok(setup.includes('st["readerOk"] = false'));
  assert.ok(setup.includes('if j = invalid then'));
  assert.ok(setup.includes('st["rJ"] = invalid'));
  const fakeRead = fnBody(brs, 'dynFakeRead', 'dynCleanupReader');
  assert.ok(fakeRead.includes('if rys = invalid then'));
  assert.ok(fakeRead.includes('if rj = invalid then'));
  assert.ok(fakeRead.includes('if v = invalid or (type(v) <> "String" and type(v) <> "roString") then'));
  assert.ok(fakeRead.includes('return CreateObject("roByteArray")'));

  // Scan ELF: limite de leituras vazias consecutivas e resumo.
  const libscan = fnBody(brs, 'dynFindLibBaseByReader', 'dynFullFakeGroom');
  assert.ok(libscan.includes('if emptyStreak >= 128 then'));
  assert.ok(libscan.includes('exitWhy = "empty_streak_128"'));
  assert.ok(libscan.includes('st["dynLibScan"] = {'));

  // Resumo do instalador mostra diagnostico, nao mascara falha.
  assert.ok(prep.includes('dynFailSummary(st,'));
  assert.ok(brs.includes('sub dynFailSummary(st as Object, msg as String)'));
  const startInst = brs.slice(brs.indexOf('sub startParseJsonInstall()'));
  assert.ok(startInst.includes('stD["dynDiag"]'));
  assert.ok(startInst.includes('instLogLine("  " + stD["dynDiag"][iD])'));

  // A descoberta nao pode ganhar escrita/GhostLock (Val("1") so resolve o binding
  // de strtod depois de ELF/GOT/libc validados; nao e escrita na GOT/kernel).
  for (const forbidden of ['SetEntry(', 'gx_bind', 'GhostLock', 'applySysGot']) {
    assert.equal(prep.includes(forbidden), false, 'dynPrepareParseJson nao deve chamar ' + forbidden);
  }
  const groom = fnBody(brs, 'dynFullFakeGroom', 'dynFaByte');
  assert.ok(groom.includes('fake groom recusado: ponteiro com byte zero'));
});

test('docs issue #3: relato 16.0.4 build 853 honesto (nao validado, sem corrigir, proximos experimentos)', () => {
  const uaf = read('docs/PARSEJSON-UAF.md');
  assert.match(uaf, /16\.0\.4 build 853/);
  assert.match(uaf, /issue #3/i);
  assert.match(uaf, /não validado/i);
  assert.match(uaf, /não corrigido/i);
  assert.match(uaf, /0x455D9B/i);
  assert.match(uaf, /0x455D9BD4/i);
  assert.match(uaf, /não 4K-alinhado|não.*4K/i);
  assert.match(uaf, /NUL/i);
  assert.match(uaf, /name_ptr_invalid/);
  assert.match(uaf, /previous/i);
  assert.match(uaf, /big-endian/i);
  assert.match(uaf, /proveniência/i);
  assert.match(uaf, /não[\s>]*atualize/i);
  assert.equal(/(foi corrigido|está suportado|suportado plenamente|resolve o 16\.0\.4)/i.test(uaf), false);

  for (const [file, label] of [
    ['docs/PORTING.md', 'PORTING'],
    ['docs/TESTERS.md', 'TESTERS'],
    ['README.md', 'README'],
    ['apps/miragem-roku/README.md', 'app README'],
  ]) {
    const txt = read(file);
    assert.match(txt, /16\.0\.4 build 853/, label + ' deve citar 16.0.4 build 853');
    assert.match(txt, /issue #3/i, label + ' deve citar issue #3');
    assert.match(txt, /não\s+(é\s+)?(validado|suportado)/i, label + ' deve dizer nao validado/suportado');
  }
  const porting = read('docs/PORTING.md');
  assert.match(porting, /leituras curtas\/NUL|leituras.*NUL/i);
  assert.match(porting, /previous/);
  assert.match(porting, /256B|256 B/);
});

test('zip local do app (quando presente): 1.2.10 preservado e contem MiragemScene atualizado', (t) => {
  const zipPath = path.join(REPO, 'apps/miragem-roku/dist/miragem-roku.zip');
  if (!fs.existsSync(zipPath)) {
    t.skip('apps/miragem-roku/dist/miragem-roku.zip ausente (rode build_parsejson_app.py --no-compile)');
    return;
  }
  const files = unzipSync(new Uint8Array(fs.readFileSync(zipPath)));
  const dec = new TextDecoder();
  const manifest = dec.decode(files['manifest']);
  assert.match(manifest, /major_version=1/);
  assert.match(manifest, /minor_version=2/);
  assert.match(manifest, /build_version=10/, 'app deve continuar 1.2.10');
  const brs = dec.decode(files['components/MiragemScene.brs']);
  assert.equal(brs, read(BRS_REL), 'ZIP deve conter o MiragemScene.brs atual');
  assert.ok(brs.includes('m.appVersion = "1.2.10"'));
  for (const f of ['discovery_class.json', 'discovery_split.json', 'discovery_fake_lib.json', 'discovery_fake_libc.json']) {
    assert.ok(files[f] && files[f].length > 100, 'ZIP contem ' + f);
  }
});
