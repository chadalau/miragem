#!/usr/bin/env node
// test-tv.mjs - teste READ-ONLY contra a TV (ECP 8060, portal dev 80 com Digest, manager 8090 se ativo).
// Nunca instala, nunca envia /launch, nunca roda chaves/root/reboot. Apenas GETs/leituras.
// A senha do portal dev NAO tem default: informe --password <senha> ou ROKU_PORTAL_PASS.
// Sem senha, o teste pula o Digest/portal e testa apenas ECP/manager/portas (somente leitura).
// Uso: node scripts/test-tv.mjs [--host 192.168.18.76] [--password <senha-do-portal-dev>] [--lang pt-BR|en|es] [--json]
import * as io from '../electron/node-io.mjs';
import { t, setLocale, detectLocale } from '../www/core/i18n.js';
import { probeDevice, DEFAULT_PORTS } from '../www/core/discovery.js';

function parseArgs(argv) {
  const out = { host: process.env.ROKU_HOST || '192.168.18.76', password: process.env.ROKU_PORTAL_PASS || '', user: 'rokudev', lang: '', json: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--host') out.host = argv[++i];
    else if (a === '--password') out.password = argv[++i];
    else if (a === '--user') out.user = argv[++i];
    else if (a === '--lang') out.lang = argv[++i];
    else if (a === '--json') out.json = true;
    else if (a === '--help' || a === '-h') { out.help = true; }
  }
  return out;
}

const args = parseArgs(process.argv);
if (args.help) {
  console.log('Uso: node scripts/test-tv.mjs [--host IP] [--password <senha-do-portal-dev>] [--lang pt-BR|en|es] [--json]');
  console.log('A senha do portal dev e definida pelo usuario no dev mode da TV; o app nao tem senha padrao.');
  console.log('Informe --password <senha> ou a variavel de ambiente ROKU_PORTAL_PASS para testar o Digest/portal.');
  console.log('Sem senha, o teste pula o Digest/portal e segue somente leitura em ECP/manager/portas.');
  console.log('Nunca instala, nao envia /launch/teclas/root/reboot e nao altera a TV.');
  process.exit(0);
}
if (args.lang) setLocale(args.lang); else setLocale(detectLocale({ fallback: 'pt-BR' }));

const hasPassword = !!args.password;
const transport = {
  http: io.httpRequest,
  tcpOpen: io.tcpOpen, tcpWrite: io.tcpWrite, tcpRead: io.tcpRead, tcpClose: io.tcpClose,
  probePort: io.probePort, scan: io.scan, localAddresses: io.localAddresses,
};

const logs = [];
const res = await probeDevice(transport, args.host, {
  digestUser: args.user, digestPass: args.password, skipPortal: !hasPassword, ports: DEFAULT_PORTS, timeoutMs: 3500,
  onLog: (m, lv) => logs.push({ level: lv || 'info', msg: m }),
});
io.tcpCloseAll();

const summary = res.summary;
const checks = res.checks || [];
const out = {
  ts: new Date().toISOString(), host: res.host, elapsedMs: res.elapsedMs,
  online: !!summary.online, summary, checks,
  portalTestSkipped: !hasPassword,
  portal: { reachable: !!res.portal?.reachable, authenticated: !!res.portal?.ok, skipped: !!res.portal?.skipped, needsPassword: !!res.portal?.needsPassword, status: res.portal?.status || 0, digestRealm: res.portal?.digestRealm || '', error: res.portal?.error || '' },
  manager: { online: !!res.manager?.ok, root: !!summary.root, tvsh: !!summary.tvsh, devmode: !!summary.devmode, version: summary.managerVersion || '' },
  superroot: { online: !!res.superroot?.ok, active: !!summary.superrootActive, target: summary.superrootTarget || '', findtask: summary.superrootFindtask, lock: summary.superrootLock, supported: summary.superrootSupported },
  shells: { ssh: res.shells?.ssh?.open || false, legacyShell: res.shells?.legacyShell?.open || false, u501: res.shells?.u501?.open || false, legacyAgent: res.shells?.legacyAgent?.open || false },
  apps: { ok: !!res.apps?.ok, forbidden: res.apps?.status === 403, status: res.apps?.status || 0, error: res.apps?.error || '', count: res.apps?.apps?.length || 0, miragemInstalled: !!summary.miragemInstalled, miragem: res.miragemApp || null },
  readOnly: true, logs,
};

if (args.json) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(t('discLogDetect', { ip: res.host }));
  if (!hasPassword) console.log('portal Digest: pulado (informe --password <senha-do-portal-dev> ou ROKU_PORTAL_PASS; o app nao tem senha padrao).');
  if (!summary.online) {
    console.log(t('detectToastNoResponse', { ip: res.host }));
    for (const l of logs) console.log(`[${l.level}] ${l.msg}`);
    process.exitCode = 2;
  } else {
    console.log(t('discLogDone', { ip: res.host, online: summary.online, root: summary.root, manager: summary.managerOnline, portal: summary.portalAuthOk }));
    for (const c of checks) {
      const mark = c.status === 'ok' ? 'OK ' : c.status === 'warn' ? '!  ' : 'x  ';
      console.log(`[${mark}] ${c.label}: ${c.detail}`);
    }
    console.log(`apps: ${out.apps.count} (Miragem: ${out.apps.miragemInstalled ? 'id=' + out.apps.miragem.id + ' "' + out.apps.miragem.name + '" v' + out.apps.miragem.version : t('appsListNone')})`);
    if (out.apps.forbidden) console.log(`aviso: ${t('appsListForbidden')}`);
    console.log(`shells: ssh22=${out.shells.ssh} 2222=${out.shells.legacyShell} u501(2223)=${out.shells.u501} 2323=${out.shells.legacyAgent}`);
    if (!out.manager.online && !out.superroot.online) console.log('nota: manager 8090 offline/root inativo — teste seguiu apenas com ECP/portal (read-only).');
    if (!hasPassword) console.log('nota: teste do portal dev (Digest) pulado por falta de senha; informe --password ou ROKU_PORTAL_PASS para testa-lo.');
    console.log('modo: somente leitura — nenhum POST de instalacao, launch, tecla, root ou reboot foi enviado.');
  }
}
process.exitCode = process.exitCode || 0;
