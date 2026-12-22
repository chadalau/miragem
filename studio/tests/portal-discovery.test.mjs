import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { md5, utf8Encode } from '../www/core/bytes.js';
import { parseDigestChallenge } from '../www/core/digest.js';
import { parseDeviceInfo, parseApps, getDeviceInfo, getApps, getActiveApp, ecpKeypress, ecpLaunch, isEcpForbidden } from '../www/core/ecp.js';
import { probeDevice, scanSubnet, rebuildChecks, deriveSubnet } from '../www/core/discovery.js';
import { probePortal, parsePortalResponse, installZipViaPortal } from '../www/core/portal.js';
import { getManagerStatus, getSuperroot, getSysinfo, getDiag, managerRemote, pollManagerStatus } from '../www/core/manager.js';
import { t, setLocale } from '../www/core/i18n.js';
import { nodeTransport, listen, closeServer, sleep } from './helpers.mjs';

setLocale('pt-BR');
const PORTAL_PASS = 'fixture-pass-123';

const DEVICE_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<device-info>
  <udn>28002000-0000-1000-8004-a429856c43fb</udn>
  <serial-number>TESTSERIAL0001</serial-number>
  <device-id>S19GD5CHNG21</device-id>
  <vendor-name>Philco</vendor-name>
  <model-name>PTV24G5YR2CP</model-name>
  <model-number>H536X</model-number>
  <friendly-device-name>24" Philco Roku TV</friendly-device-name>
  <is-tv>true</is-tv>
  <network-type>ethernet</network-type>
  <software-version>15.0.4</software-version>
  <software-build>5537</software-build>
  <build-number>G1G.04E05537A</build-number>
  <ui-software-version>15.0.4</ui-software-version>
  <ui-build-number>G1G.04E05537A</ui-build-number>
  <locale>pt_BR</locale>
  <power-mode>PowerOn</power-mode>
  <uptime>1303</uptime>
  <developer-enabled>true</developer-enabled>
  <keyed-developer-id />
</device-info>`;

const appsXml = (apps) => `<?xml version="1.0" encoding="UTF-8" ?><apps>\n${apps.map((a) => `  <app id="${a.id}" type="${a.type || 'appl'}" version="${a.version || '1.0.0'}">${a.name}</app>`).join('\n')}\n</apps>`;

function readBody(req) {
  return new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c))); });
}

function parseMultipart(body, contentType) {
  const m = /boundary=([^;]+)/i.exec(contentType || '');
  if (!m) return null;
  const boundary = m[1].replace(/^"|"$/g, '');
  const buf = Buffer.from(body);
  const p1 = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="mysubmit"\r\n\r\nInstall\r\n--${boundary}\r\nContent-Disposition: form-data; name="archive"; filename="`);
  const i = buf.indexOf(p1);
  if (i < 0) return { ok: false };
  const rest = buf.subarray(i + p1.length);
  const nameEnd = rest.indexOf(Buffer.from('"\r\n'));
  if (nameEnd < 0) return { ok: false };
  const filename = rest.subarray(0, nameEnd).toString('utf8');
  const hdrEnd = rest.indexOf(Buffer.from('\r\n\r\n'), nameEnd);
  if (hdrEnd < 0) return { ok: false };
  const dataStart = hdrEnd + 4;
  const trailer = Buffer.from(`\r\n--${boundary}--\r\n`);
  const dataEnd = rest.indexOf(trailer, dataStart);
  if (dataEnd < 0) return { ok: false };
  return { ok: true, filename, data: new Uint8Array(rest.subarray(dataStart, dataEnd)) };
}

async function createMockRoku() {
  const state = {
    nonce: 'nonce-' + Math.random().toString(36).slice(2),
    challenges: 0, authFailures: 0, getsAuth: 0, uploads: [], keys: [], launched: [], active: null,
    root: true, portalHtml: '<html><body><title>Roku Plugin Installation</title>Application Received. Check for Update if needed.</body></html>',
    autoAddApp: true, managerCalls: 0, remoteCalls: [], appsStatus: 0, launchStatus: 0,
    apps: [{ id: 'tvinput.hdmi1', name: 'Xbox', type: 'tvin' }, { id: '693751', name: 'Playlet', type: 'appl', version: '0.47.2' }],
  };
  const ecpServer = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET' && u.pathname === '/query/device-info') { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(DEVICE_XML); return; }
    if (req.method === 'GET' && u.pathname === '/query/apps') {
      if (state.appsStatus) { res.writeHead(state.appsStatus, { 'Content-Type': 'text/plain' }); res.end('ECP command not allowed in Limited mode.'); return; }
      res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(appsXml(state.apps)); return;
    }
    if (req.method === 'GET' && u.pathname === '/query/active-app') { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(`<active-app><app id="${state.active || ''}">${state.active || 'Home'}</app></active-app>`); return; }
    if (req.method === 'POST' && u.pathname.startsWith('/launch/')) {
      if (state.launchStatus) { res.writeHead(state.launchStatus, { 'Content-Type': 'text/plain' }); res.end('ECP command not allowed'); return; }
      const id = decodeURIComponent(u.pathname.slice(8)); state.launched.push(id); state.active = id; res.writeHead(204); res.end(); return;
    }
    if (req.method === 'POST' && u.pathname.startsWith('/keypress/')) { const k = decodeURIComponent(u.pathname.slice(10)); state.keys.push(k); res.writeHead(200); res.end(); return; }
    res.writeHead(404); res.end('not found');
  });
  const portalServer = http.createServer(async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/plugin_install') { res.writeHead(404); res.end(); return; }
    const auth = req.headers.authorization || '';
    if (!auth) {
      state.challenges++;
      res.writeHead(401, { 'WWW-Authenticate': `Digest qop="auth", realm="rokudev", nonce="${state.nonce}"` });
      res.end();
      return;
    }
    const m = {};
    for (const part of auth.replace(/^Digest\s+/i, '').split(',')) { const i = part.indexOf('='); if (i > 0) m[part.slice(0, i).trim()] = part.slice(i + 1).trim().replace(/^"|"$/g, ''); }
    const ha1 = md5(`rokudev:rokudev:${PORTAL_PASS}`);
    const ha2 = md5(`${req.method}:${m.uri}`);
    const expected = md5(`${ha1}:${m.nonce}:${m.nc}:${m.cnonce}:${m.qop}:${ha2}`);
    if (m.response !== expected) {
      state.authFailures++;
      res.writeHead(401, { 'WWW-Authenticate': `Digest qop="auth", realm="rokudev", nonce="${state.nonce}"` });
      res.end();
      return;
    }
    if (req.method === 'GET') {
      state.getsAuth++;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><head><title>Roku Plugin Installation</title></head><body><div id="plugin_install">Plugin Installation</div></body></html>');
      return;
    }
    const mp = parseMultipart(body, req.headers['content-type']);
    if (!mp || !mp.ok) { state.uploads.push({ bad: true, size: body.length }); res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><body>Invalid action</body></html>'); return; }
    state.uploads.push({ bad: false, filename: mp.filename, size: mp.data.length, md5: md5(mp.data), data: mp.data });
    if (state.autoAddApp && state.portalHtml.includes('Application Received')) state.apps.push({ id: 'dev', name: 'Miragem', version: '1.0.2', type: 'appl' });
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(state.portalHtml);
  });
  const managerServer = http.createServer(async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, 'http://x');
    state.managerCalls++;
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (url.pathname === '/api/status') return json({ root: state.root, tvsh: state.root, port: 2222, devmode: true, devagree: 'true', version: 'DDG.04E05537A_@20251007_20:18', model: 'MT5867', uptime: 1302, agent: false });
    if (url.pathname === '/api/superroot') return json({ ok: true, active: true, findtask: 0, lock: 0, pids: 422, pid1: 'init', binary: true, path: '/tmp/srpatch', target: 'h536x-15.0.4.5537', supported: true, build_ok: true, kernel_ok: true, match: true, lock_addr: '0x8091e574', lock_optional: true });
    if (url.pathname === '/api/sysinfo') return json({ ok: true, root: state.root, model: 'MT5867', firmware: 'DD' });
    if (url.pathname === '/api/diag') return json({ summary: { ok: 1, warn: 0, fail: 0 }, checks: [{ id: 'root', name: 'root', level: 'ok', detail: 'uid=0' }] });
    if (url.pathname === '/api/logs') return json({ lines: ['log1'] });
    if (url.pathname === '/api/remote' && req.method === 'POST') {
      const form = new URLSearchParams(body.toString('utf8'));
      const action = form.get('action'); state.remoteCalls.push({ action, key: form.get('key') });
      return json({ ok: true, action, rc: 0, output: 'ok' });
    }
    res.writeHead(404); res.end('{}');
  });
  const [ecpPort, portalPort, managerPort] = await Promise.all([listen(ecpServer), listen(portalServer), listen(managerServer)]);
  const throwaway = http.createServer((q, s) => s.end());
  const closedPort = await listen(throwaway);
  await closeServer(throwaway);
  return {
    state, ports: { ecpPort, portalPort, managerPort, closedPort },
    probePorts: { portal: portalPort, ecp: ecpPort, manager: managerPort, ssh: closedPort, legacyShell: closedPort, u501: closedPort, legacyAgent: closedPort, log: closedPort },
    async close() { await Promise.all([closeServer(ecpServer), closeServer(portalServer), closeServer(managerServer)]); },
  };
}

test('ECP XML: device-info, apps e entidades', () => {
  const d = parseDeviceInfo(DEVICE_XML);
  assert.equal(d.modelNumber, 'H536X');
  assert.equal(d.modelName, 'PTV24G5YR2CP');
  assert.equal(d.softwareVersion, '15.0.4');
  assert.equal(d.softwareBuild, '5537');
  assert.equal(d.buildNumber, 'G1G.04E05537A');
  assert.equal(d.developerEnabled, true);
  assert.equal(d.serialNumber, 'TESTSERIAL0001');
  assert.equal(d.uptime, 1303);
  assert.equal(d.isTv, true);
  assert.equal(d.raw['keyed-developer-id'], undefined);
  const apps = parseApps(`<apps><app id="dev" type="appl" version="1.0.2">Miragem &amp; Co</app><app id="x" type="appl" version="2">Foo &lt;bar&gt;</app></apps>`);
  assert.equal(apps.length, 2);
  assert.equal(apps[0].id, 'dev'); assert.equal(apps[0].name, 'Miragem & Co');
  assert.equal(apps[1].name, 'Foo <bar>');
  assert.deepEqual(parseApps('vazio'), []);
  assert.equal(deriveSubnet('192.168.18.76'), '192.168.18');
  assert.equal(deriveSubnet('192.168.18'), null);
});

test('descoberta: probeDevice com ECP+portal Digest+manager+superroot+apps (portas mock)', async () => {
  const mock = await createMockRoku();
  mock.state.apps.push({ id: 'dev', name: 'Miragem', version: '1.0.2', type: 'appl' });
  try {
    const t = nodeTransport();
    const logs = [];
    const res = await probeDevice(t, '127.0.0.1', { ports: mock.probePorts, digestPass: PORTAL_PASS, onLog: (m, lv) => logs.push([lv, m]) });
    assert.equal(res.ok, true);
    assert.equal(res.summary.ecpOk, true);
    assert.equal(res.summary.modelNumber, 'H536X');
    assert.equal(res.summary.osFull, '15.0.4.5537');
    assert.equal(res.summary.developerEnabled, true);
    assert.equal(res.summary.portalAuthOk, true);
    assert.equal(res.summary.portalReachable, true);
    assert.equal(res.summary.digestRealm, 'rokudev');
    assert.equal(res.summary.managerOnline, true);
    assert.equal(res.summary.root, true);
    assert.equal(res.summary.superrootActive, true);
    assert.equal(res.summary.superrootFindtask, 0);
    assert.equal(res.summary.superrootLock, 0);
    assert.equal(res.summary.superrootTarget, 'h536x-15.0.4.5537');
    assert.equal(res.summary.miragemInstalled, true);
    assert.equal(res.summary.miragemApp.id, 'dev');
    assert.equal(res.summary.serialMasked.includes('HNG21'), false);
    const st = Object.fromEntries(res.checks.map((c) => [c.id, c.status]));
    assert.equal(st.ecp, 'ok'); assert.equal(st.devmode, 'ok'); assert.equal(st.portal, 'ok'); assert.equal(st.manager, 'ok');
    assert.equal(st.superroot, 'ok'); assert.equal(st.ssh, 'off'); assert.equal(st.miragem, 'ok');
    assert.ok(res.checks.every((c) => typeof c.label === 'string' && c.label.length > 0 && c.detail.length > 0));
    assert.ok(logs.some(([lv]) => lv === 'ok'));
    // rebuildChecks depois de trocar idioma
    setLocale('en');
    const enChecks = rebuildChecks(res, mock.probePorts);
    assert.equal(enChecks.find((c) => c.id === 'manager').label, 'Manager :' + mock.ports.managerPort);
    assert.match(enChecks.find((c) => c.id === 'manager').detail, /online · root=true/);
    setLocale('es');
    const esChecks = rebuildChecks(res, mock.probePorts);
    assert.match(esChecks.find((c) => c.id === 'superroot').detail, /ACTIVO/);
    setLocale('pt-BR');
    // probePortal direto
    const p = await probePortal(t, '127.0.0.1', { portalPort: mock.ports.portalPort, password: PORTAL_PASS });
    assert.equal(p.ok, true); assert.equal(p.status, 200); assert.match(p.body, /Plugin Installation/);
    const bad = await probePortal(t, '127.0.0.1', { portalPort: mock.ports.portalPort, password: 'errada' });
    assert.equal(bad.ok, false); assert.equal(bad.status, 401);
  } finally { await mock.close(); }
});

test('ECP 403 em /query/apps: device-info segue OK, checks localizados (PT/EN/ES) e portal/instalacao continuam', async () => {
  const mock = await createMockRoku();
  mock.state.appsStatus = 403;
  try {
    const t = nodeTransport();
    const apps = await getApps(t, '127.0.0.1', { port: mock.ports.ecpPort });
    assert.equal(apps.ok, false);
    assert.equal(apps.status, 403);
    assert.equal(apps.forbidden, true);
    assert.equal(isEcpForbidden(apps), true);

    const dev = await probeDevice(t, '127.0.0.1', { ports: mock.probePorts, digestPass: PORTAL_PASS });
    assert.equal(dev.ok, true);
    assert.equal(dev.summary.ecpOk, true);
    assert.equal(dev.summary.developerEnabled, true);
    assert.equal(dev.summary.ecpAppsForbidden, true);
    assert.equal(dev.summary.ecpAppsStatus, 403);
    assert.equal(dev.summary.miragemInstalled, false);
    const checks = Object.fromEntries(dev.checks.map((c) => [c.id, c]));
    assert.equal(checks.ecp.status, 'ok');
    assert.equal(checks.ecpApps.status, 'warn');
    assert.match(checks.ecpApps.detail, /403/);
    assert.match(checks.ecpApps.detail, /Control by mobile apps/);
    assert.match(checks.ecpApps.detail, /dev mode|portal/i);
    assert.equal(checks.miragem.status, 'warn');
    assert.match(checks.miragem.detail, /403/);
    assert.match(checks.miragem.detail, /Control by mobile apps/);

    setLocale('en');
    const en = Object.fromEntries(rebuildChecks(dev, mock.probePorts).map((c) => [c.id, c]));
    assert.equal(en.ecpApps.status, 'warn');
    assert.match(en.ecpApps.detail, /403/);
    assert.match(en.ecpApps.detail, /Control by mobile apps/);
    assert.match(en.ecpApps.detail, /dev mode/);
    setLocale('es');
    const es = Object.fromEntries(rebuildChecks(dev, mock.probePorts).map((c) => [c.id, c]));
    assert.equal(es.ecpApps.status, 'warn');
    assert.match(es.ecpApps.detail, /403/);
    assert.match(es.ecpApps.detail, /Control por apps móviles/);
    assert.match(es.miragem.detail, /403/);
    setLocale('pt-BR');

    mock.state.launchStatus = 403;
    const lr = await ecpLaunch(t, '127.0.0.1', 'dev', { port: mock.ports.ecpPort });
    assert.equal(lr.ok, false);
    assert.equal(lr.status, 403);
    assert.equal(lr.forbidden, true);
    assert.equal(isEcpForbidden(lr), true);
    mock.state.launchStatus = 0;

    const zip = new Uint8Array(2048).fill(9);
    const logs = [];
    const res = await installZipViaPortal(t, {
      host: '127.0.0.1', zipBytes: zip, filename: 'miragem-roku.zip', password: PORTAL_PASS,
      portalPort: mock.ports.portalPort, ecpPort: mock.ports.ecpPort, managerPort: mock.ports.managerPort,
      onLog: (m, lv) => logs.push([lv, m]), verifyTimeoutMs: 2500,
    });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.appVerified, false);
    assert.equal(res.appsForbidden, true);
    assert.equal(res.parsed.status, 'success');
    assert.equal(res.launched, true);
    assert.ok(logs.some(([, m]) => /403/.test(m) && /Control by mobile apps/.test(m)));
    assert.ok(logs.some(([, m]) => /portal respondeu HTTP 200|resposta do portal|Application Received/i.test(m)));

    mock.state.launchStatus = 403;
    const logs2 = [];
    const res2 = await installZipViaPortal(t, {
      host: '127.0.0.1', zipBytes: zip, filename: 'miragem-roku.zip', password: PORTAL_PASS,
      portalPort: mock.ports.portalPort, ecpPort: mock.ports.ecpPort, managerPort: mock.ports.managerPort,
      onLog: (m, lv) => logs2.push([lv, m]), verifyTimeoutMs: 2500,
    });
    assert.equal(res2.ok, true, res2.error);
    assert.equal(res2.launched, false);
    assert.equal(res2.launchForbidden, true);
    assert.ok(logs2.some(([, m]) => /403/.test(m) && /Control by mobile apps/.test(m)));
  } finally {
    setLocale('pt-BR');
    mock.state.appsStatus = 0;
    mock.state.launchStatus = 0;
    await mock.close();
  }
});

test('portal: parsePortalResponse classifica sucesso, Invalid action, Compilation Failed e Check for Update', () => {
  const ok = parsePortalResponse('<html><body>Application Received</body></html>');
  assert.equal(ok.status, 'success'); assert.match(ok.message, /Application Received/);
  const invalid = parsePortalResponse('<html><body><font color="red">Invalid action</font></body></html>');
  assert.equal(invalid.status, 'error'); assert.equal(invalid.message, 'Invalid action'); assert.ok(invalid.hints.length >= 1);
  const comp = parsePortalResponse('<html>Install Failure: Compilation Failed</html>');
  assert.equal(comp.status, 'error'); assert.match(comp.message, /Compilation Failed/);
  const chk = parsePortalResponse('<html><body>Check for Update</body></html>');
  assert.ok(chk.flags.checkForUpdate); assert.ok(chk.hints.some((h) => /Check for Update/.test(h)));
  const unk = parsePortalResponse('<html><body>???</body></html>');
  assert.equal(unk.status, 'unknown');
});

test('instalacao ParseJSON: POST multipart Digest real contra mock; /query/apps; /launch/dev; manager', async () => {
  const mock = await createMockRoku();
  const zip = new Uint8Array(50000).map((_, i) => (i * 7 + 1) & 255);
  try {
    const t = nodeTransport();
    const logs = [];
    const res = await installZipViaPortal(t, {
      host: '127.0.0.1', zipBytes: zip, filename: 'miragem-roku.zip', password: PORTAL_PASS,
      portalPort: mock.ports.portalPort, ecpPort: mock.ports.ecpPort, managerPort: mock.ports.managerPort,
      onLog: (m, lv) => logs.push([lv, m]), verifyTimeoutMs: 2500,
    });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.appVerified, true);
    assert.equal(res.app.id, 'dev'); assert.equal(res.app.name, 'Miragem');
    assert.equal(res.launched, true);
    assert.deepEqual(mock.state.launched, ['dev']);
    assert.equal(res.parsed.status, 'success');
    assert.equal(res.manager.root, true);
    assert.equal(mock.state.uploads.length, 1);
    assert.equal(mock.state.uploads[0].bad, false);
    assert.equal(mock.state.uploads[0].filename, 'miragem-roku.zip');
    assert.equal(mock.state.uploads[0].md5, md5(zip));
    assert.deepEqual(mock.state.uploads[0].data, zip);
    assert.equal(res.multipart.zipMd5, md5(zip));
    assert.ok(res.multipart.boundary.startsWith('----MiragemStudio'));
    assert.ok(mock.state.challenges >= 1);
    assert.equal(mock.state.authFailures, 0);
    assert.ok(logs.some(([lv, m]) => lv === 'ok' && /\/launch\/dev/.test(m)));
    assert.ok(logs.some(([lv, m]) => /Digest/.test(m)));
  } finally { await mock.close(); }
});

test('instalacao: dry-run nao envia zip; senha errada 401; resposta Invalid action falha sem launch', async () => {
  const mock = await createMockRoku();
  const zip = new Uint8Array(4000).fill(7);
  try {
    const t = nodeTransport();
    const ports = { portalPort: mock.ports.portalPort, ecpPort: mock.ports.ecpPort, managerPort: mock.ports.managerPort };
    const dry = await installZipViaPortal(t, { host: '127.0.0.1', zipBytes: zip, password: PORTAL_PASS, dryRun: true, ...ports });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(mock.state.uploads.length, 0);
    assert.ok(mock.state.getsAuth >= 1);
    assert.equal(mock.state.launched.length, 0);
    assert.ok(dry.logs.some((l) => /DRY-RUN/.test(l.msg)));

    const bad = await installZipViaPortal(t, { host: '127.0.0.1', zipBytes: zip, password: 'senha-errada', ...ports });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /401|Digest/);
    assert.equal(mock.state.uploads.length, 0);

    mock.state.portalHtml = '<html><body><font color="red">Invalid action</font></body></html>';
    mock.state.autoAddApp = false;
    const inv = await installZipViaPortal(t, { host: '127.0.0.1', zipBytes: zip, password: PORTAL_PASS, ...ports, verifyTimeoutMs: 1000 });
    assert.equal(inv.ok, false);
    assert.equal(inv.parsed.status, 'error');
    assert.match(inv.error, /Invalid action/);
    assert.equal(mock.state.launched.length, 0);
    assert.equal(mock.state.uploads.length, 1);

    mock.state.portalHtml = '<html><body>Install Failure: Compilation Failed</body></html>';
    const cf = await installZipViaPortal(t, { host: '127.0.0.1', zipBytes: zip, password: PORTAL_PASS, ...ports, verifyTimeoutMs: 1000 });
    assert.equal(cf.ok, false);
    assert.match(cf.parsed.message, /Compilation Failed/);
  } finally { await mock.close(); }
});

test('manager API + poll ate root=true / timeout / cancelamento; ECP keys/launch', async () => {
  const mock = await createMockRoku();
  try {
    const t = nodeTransport();
    const base = { port: mock.ports.managerPort, timeoutMs: 2000 };
    assert.equal((await getManagerStatus(t, '127.0.0.1', base)).data.root, true);
    assert.equal((await getSuperroot(t, '127.0.0.1', base)).data.active, true);
    assert.equal((await getSysinfo(t, '127.0.0.1', base)).data.model, 'MT5867');
    assert.equal((await getDiag(t, '127.0.0.1', base)).data.checks.length, 1);
    const rr = await managerRemote(t, '127.0.0.1', 'key', { key: 'Home', port: mock.ports.managerPort });
    assert.equal(rr.ok, true); assert.deepEqual(mock.state.remoteCalls[0], { action: 'key', key: 'Home' });

    const ecp = nodeTransport();
    assert.equal((await getActiveApp(ecp, '127.0.0.1', { port: mock.ports.ecpPort })).ok, true);
    assert.equal((await ecpKeypress(ecp, '127.0.0.1', 'Home', { port: mock.ports.ecpPort })).ok, true);
    assert.deepEqual(mock.state.keys, ['Home']);
    assert.equal((await ecpKeypress(ecp, '127.0.0.1', '../x', { port: mock.ports.ecpPort })).ok, false);
    assert.equal((await ecpLaunch(ecp, '127.0.0.1', 'dev', { port: mock.ports.ecpPort })).ok, true);
    assert.deepEqual(mock.state.launched, ['dev']);

    mock.state.root = false;
    setTimeout(() => { mock.state.root = true; }, 180);
    const logs = [];
    const poll = await pollManagerStatus(t, '127.0.0.1', { port: mock.ports.managerPort, timeoutMs: 1500, intervalMs: 60, onLog: (m, lv) => logs.push([lv, m]) });
    assert.equal(poll.ok, true);
    assert.equal(poll.status.root, true);
    assert.ok(poll.attempts >= 2);
    assert.ok(logs.some(([, m]) => /#1/.test(m)));

    mock.state.root = false;
    const to = await pollManagerStatus(t, '127.0.0.1', { port: mock.ports.managerPort, timeoutMs: 200, intervalMs: 60 });
    assert.equal(to.ok, false); assert.equal(to.timeout, true);
    const ac = new AbortController(); ac.abort();
    const c = await pollManagerStatus(t, '127.0.0.1', { port: mock.ports.managerPort, timeoutMs: 500, signal: ac.signal });
    assert.equal(c.cancelled, true);
  } finally { await mock.close(); }
});

test('senha do portal e obrigatoria: probePortal/probeDevice/installZip sem senha e skipPortal', async () => {
  const mock = await createMockRoku();
  const zip = new Uint8Array(2048).fill(5);
  try {
    const t = nodeTransport();
    const ports = { portalPort: mock.ports.portalPort, ecpPort: mock.ports.ecpPort, managerPort: mock.ports.managerPort };
    const ch0 = mock.state.challenges;
    const pp = await probePortal(t, '127.0.0.1', { portalPort: mock.ports.portalPort, password: '' });
    assert.equal(pp.ok, false);
    assert.equal(pp.reachable, true);
    assert.equal(pp.needsAuth, true);
    assert.equal(pp.needsPassword, true);
    assert.match(pp.error, /senha|password/i);
    assert.equal(mock.state.authFailures, 0);
    assert.equal(mock.state.getsAuth, 0);
    assert.ok(mock.state.challenges > ch0);

    const beforeUploads = mock.state.uploads.length;
    const ins = await installZipViaPortal(t, { host: '127.0.0.1', zipBytes: zip, ...ports });
    assert.equal(ins.ok, false);
    assert.match(ins.error, /senha|password/i);
    assert.equal(mock.state.uploads.length, beforeUploads);
    assert.equal(mock.state.launched.length, 0);
    const dry = await installZipViaPortal(t, { host: '127.0.0.1', zipBytes: zip, dryRun: true, ...ports });
    assert.equal(dry.ok, false);
    assert.match(dry.error, /senha|password/i);
    assert.equal(mock.state.uploads.length, beforeUploads);

    const dev = await probeDevice(t, '127.0.0.1', { ports: mock.probePorts, digestPass: '' });
    assert.equal(dev.summary.online, true);
    assert.equal(dev.summary.portalAuthOk, false);
    assert.equal(dev.summary.portalNeedsPassword, true);
    assert.equal(dev.portal.needsPassword, true);
    assert.equal(dev.portal.reachable, true);
    const pc = dev.checks.find((c) => c.id === 'portal');
    assert.equal(pc.status, 'warn');
    assert.match(pc.detail, /senha|password/i);

    const chSkip = mock.state.challenges;
    const skipped = await probeDevice(t, '127.0.0.1', { ports: mock.probePorts, digestPass: '', skipPortal: true });
    assert.equal(skipped.portal.skipped, true);
    assert.equal(skipped.summary.portalSkipped, true);
    assert.equal(skipped.checks.find((c) => c.id === 'portal').status, 'warn');
    assert.match(skipped.checks.find((c) => c.id === 'portal').detail, /pulado|omitida|skipped/i);
    assert.equal(mock.state.challenges, chSkip);
  } finally { await mock.close(); }
});

test('scanSubnet agrupa hosts e ordena ECP primeiro (mock + LAN localhost)', async () => {
  const fake = { scan: async ({ hosts, ports }) => { assert.equal(hosts.length, 254); assert.deepEqual(ports, [8060, 8090]); return [{ host: '192.168.18.20', port: 8090 }, { host: '192.168.18.76', port: 8060 }, { host: '192.168.18.76', port: 8090 }]; } };
  const r = await scanSubnet(fake, { base: '192.168.18' });
  assert.equal(r.ok, true);
  assert.equal(r.hosts.length, 2);
  assert.equal(r.hosts[0].host, '192.168.18.76');
  assert.deepEqual(r.hosts[0].ports, [8060, 8090]);
  assert.equal(r.hosts[0].ecp, true);
  assert.equal(r.hosts[1].host, '192.168.18.20');
  const bad = await scanSubnet(fake, { base: 'x' });
  assert.equal(bad.ok, false);
  // scan real em localhost usando node-io
  const mock = await createMockRoku();
  try {
    const res = await scanSubnet(nodeTransport(), { hosts: ['127.0.0.1'], ports: [mock.ports.ecpPort, mock.ports.closedPort], timeoutMs: 300 });
    assert.equal(res.ok, true);
    assert.equal(res.hosts.length, 1);
    assert.ok(res.hosts[0].ports.includes(mock.ports.ecpPort));
    assert.ok(!res.hosts[0].ports.includes(mock.ports.closedPort));
  } finally { await mock.close(); }
});
