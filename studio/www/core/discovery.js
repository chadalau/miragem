// discovery.js - descoberta da TV: ECP/device-info, portal dev, manager, superroot, SSH/shells, scan LAN.
import { base64ToBytes, latin1Decode } from './bytes.js';
import { t } from './i18n.js';
import { getDeviceInfo, getApps, maskSerial, isEcpForbidden } from './ecp.js';
import { probePortal, isMiragemApp } from './portal.js';
import { getManagerStatus, getSuperroot, managerBase } from './manager.js';

export const DEFAULT_PORTS = {
  portal: 80, ecp: 8060, manager: 8090, ssh: 22,
  legacyShell: 2222, u501: 2223, legacyAgent: 2323, log: 8085,
};

export function deriveSubnet(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim());
  if (!m) return null;
  if (m.slice(1).some((x) => Number(x) > 255)) return null;
  return `${m[1]}.${m[2]}.${m[3]}`;
}

export async function probeTcp(transport, host, port, timeoutMs = 600) {
  try {
    const r = await transport.probePort({ host, port: Number(port), timeoutMs });
    return !!r;
  } catch { return false; }
}

/** Le o banner de um servico TCP (SSH/u501sh) sem enviar comandos. */
export async function readBanner(transport, host, port, { timeoutMs = 900, maxBytes = 160 } = {}) {
  if (!transport.tcpOpen) return '';
  let id = null;
  try {
    id = await transport.tcpOpen({ host, port: Number(port), timeoutMs });
    const r = await transport.tcpRead({ id, timeoutMs: 450, maxBytes });
    if (!r || !r.dataBase64) return '';
    return latin1Decode(base64ToBytes(r.dataBase64)).split(/\r?\n/)[0].slice(0, 140);
  } catch {
    return '';
  } finally {
    if (id != null) { try { await transport.tcpClose({ id }); } catch { /* ignore */ } }
  }
}

/** Detecta tudo que da para ler sem root. */
export async function probeDevice(transport, host, {
  digestUser = 'rokudev', digestPass = '',
  ports = DEFAULT_PORTS, timeoutMs = 4500, onLog = () => {}, skipPortal = false,
} = {}) {
  const ip = String(host || '').trim();
  if (!deriveSubnet(ip) && !ip.includes('.')) throw new Error(t('nodeErrInvalidIp'));
  const t0 = Date.now();
  onLog(t('discLogDetect', { ip }), 'dim');

  const portalPromise = skipPortal
    ? Promise.resolve({ ok: false, reachable: false, skipped: true, needsAuth: true, needsPassword: true, status: 0, digestRealm: '', error: t('probeSkippedPassword') })
    : probePortal(transport, ip, { portalPort: ports.portal, username: digestUser, password: digestPass == null ? '' : String(digestPass), timeoutMs: 5000 });
  const [device, portal, manager, superroot] = await Promise.all([
    getDeviceInfo(transport, ip, { port: ports.ecp, timeoutMs }),
    portalPromise,
    getManagerStatus(transport, ip, { port: ports.manager, timeoutMs: 3500 }),
    getSuperroot(transport, ip, { port: ports.manager, timeoutMs: 3500 }),
  ]);

  const [sshOpen, legacyOpen, u501Open, agentOpen, logOpen] = await Promise.all([
    probeTcp(transport, ip, ports.ssh, 500),
    probeTcp(transport, ip, ports.legacyShell, 500),
    probeTcp(transport, ip, ports.u501, 500),
    probeTcp(transport, ip, ports.legacyAgent, 500),
    probeTcp(transport, ip, ports.log, 500),
  ]);
  const [sshBanner, u501Banner] = await Promise.all([
    sshOpen ? readBanner(transport, ip, ports.ssh, { timeoutMs: 700 }) : Promise.resolve(''),
    u501Open ? readBanner(transport, ip, ports.u501, { timeoutMs: 800 }) : Promise.resolve(''),
  ]);

  let apps = { ok: false, apps: [], error: 'ECP offline' };
  if (device.ok) apps = await getApps(transport, ip, { port: ports.ecp, timeoutMs: 4000 });
  const miragemApp = apps.ok ? apps.apps.find(isMiragemApp) || null : null;

  const d = device.ok ? device.data : null;
  const st = manager.ok ? manager.data : null;
  const sr = superroot.ok ? superroot.data : null;

  const shells = {
    ssh: { port: ports.ssh, open: sshOpen, banner: sshBanner },
    legacyShell: { port: ports.legacyShell, open: legacyOpen },
    u501: { port: ports.u501, open: u501Open, banner: u501Banner },
    legacyAgent: { port: ports.legacyAgent, open: agentOpen },
    log8085: { port: ports.log, open: logOpen },
  };
  const portsOpen = {
    [ports.portal]: portal.reachable || portal.ok,
    [ports.ecp]: device.ok,
    [ports.manager]: manager.ok,
    [ports.ssh]: sshOpen,
    [ports.legacyShell]: legacyOpen,
    [ports.u501]: u501Open,
    [ports.legacyAgent]: agentOpen,
    [ports.log]: logOpen,
  };

  const summary = {
    host: ip,
    online: device.ok || portal.ok || portal.reachable || manager.ok,
    model: d ? `${d.modelNumber || ''} / ${d.modelName || d.friendlyModelName || ''}`.replace(/^ \/ | \/$/g, '') : (st ? st.model || '' : ''),
    modelNumber: d?.modelNumber || '',
    friendlyName: d?.friendlyDeviceName || '',
    vendor: d?.vendorName || '',
    osVersion: d?.softwareVersion || '',
    softwareBuild: d?.softwareBuild || '',
    buildNumber: d?.buildNumber || '',
    osFull: d ? [d.softwareVersion, d.softwareBuild].filter(Boolean).join('.') : '',
    serialMasked: d ? maskSerial(d.serialNumber) : '',
    developerEnabled: d ? !!d.developerEnabled : null,
    ecpOk: device.ok,
    ecpForbidden: isEcpForbidden(device),
    ecpAppsOk: !!apps.ok,
    ecpAppsStatus: Number(apps.status) || 0,
    ecpAppsForbidden: isEcpForbidden(apps),
    portalReachable: !!portal.reachable,
    portalAuthOk: !!portal.ok,
    portalSkipped: !!portal.skipped,
    portalNeedsPassword: !!portal.needsPassword,
    digestRealm: portal.digestRealm || '',
    managerOnline: !!manager.ok,
    root: !!(st && st.root),
    tvsh: !!(st && st.tvsh),
    devmode: !!(st && st.devmode),
    managerVersion: st?.version || '',
    managerModel: st?.model || '',
    superrootOnline: !!superroot.ok,
    superrootActive: !!(sr && sr.active),
    superrootFindtask: sr ? sr.findtask : null,
    superrootLock: sr ? sr.lock : null,
    superrootTarget: sr?.target || '',
    superrootSupported: sr ? !!sr.supported : null,
    miragemInstalled: !!miragemApp,
    miragemApp,
    u501Active: u501Open,
    sshOpen,
    rootShellAvailable: sshOpen || legacyOpen || !!(st && st.tvsh),
  };

  const checks = buildChecks({ summary, device, portal, manager, superroot, shells, apps, ports });
  onLog(t('discLogDone', { ip, online: summary.online, root: summary.root, manager: summary.managerOnline, portal: summary.portalAuthOk }), summary.online ? 'ok' : 'error');

  return { ok: summary.online, host: ip, ts: Date.now(), elapsedMs: Date.now() - t0, summary, device, portal, manager, superroot, apps, miragemApp, shells, portsOpen, checks };
}

export function rebuildChecks(result, ports = DEFAULT_PORTS) {
  if (!result || !result.summary) return [];
  return buildChecks({ summary: result.summary, device: result.device || { ok: false }, portal: result.portal || { ok: false, reachable: false }, manager: result.manager || { ok: false }, superroot: result.superroot || { ok: false }, shells: result.shells || { ssh: { open: false }, legacyShell: { open: false }, u501: { open: false }, legacyAgent: { open: false } }, apps: result.apps || { ok: false }, ports });
}

function buildChecks({ summary, device, portal, manager, superroot, shells, apps, ports }) {
  const c = [];
  const yn = (v) => String(!!v);
  c.push({
    id: 'ecp', label: t('chkEcpLabel'),
    status: device.ok ? 'ok' : (isEcpForbidden(device) ? 'warn' : 'off'),
    detail: device.ok
      ? t('chkEcpOk', { model: device.data.modelNumber || device.data.modelName || '', os: `${device.data.softwareVersion}.${device.data.softwareBuild}`, build: device.data.buildNumber || '' })
      : (isEcpForbidden(device) ? t('chkEcpForbidden', { port: ports.ecp }) : t('chkEcpOff', { port: ports.ecp, err: device.error || t('mgrStatusOfflineWord') })),
  });
  c.push({
    id: 'devmode', label: t('chkDevmodeLabel'),
    status: device.ok ? (device.data.developerEnabled ? 'ok' : 'warn') : 'off',
    detail: device.ok ? (device.data.developerEnabled ? t('chkDevmodeOk') : t('chkDevmodeOff')) : t('chkDevmodeNa'),
  });
  const appsForbidden = isEcpForbidden(apps);
  c.push({
    id: 'ecpApps', label: t('chkAppsLabel'),
    status: apps.ok ? 'ok' : (appsForbidden ? 'warn' : (device.ok ? 'warn' : 'off')),
    detail: apps.ok
      ? t('chkAppsOk', { n: apps.apps.length })
      : (appsForbidden ? t('chkAppsForbidden') : t('chkAppsOff', { err: apps.error || apps.status || t('mgrStatusOfflineWord') })),
  });
  c.push({
    id: 'portal', label: t('chkPortalLabel', { port: ports.portal }),
    status: portal.skipped ? 'warn' : (portal.ok ? 'ok' : (portal.reachable ? 'warn' : 'off')),
    detail: portal.skipped
      ? t('probeSkippedPassword')
      : (portal.ok
        ? t('chkPortalOk', { status: portal.status, realm: portal.digestRealm || 'rokudev' })
        : (portal.reachable ? t('chkPortalWarn', { err: portal.error || t('bNoAuth') }) : t('chkPortalOff', { err: portal.error || t('mgrStatusOfflineWord') }))),
  });
  c.push({
    id: 'manager', label: t('chkManagerLabel', { port: ports.manager }),
    status: manager.ok ? 'ok' : 'off',
    detail: manager.ok
      ? t('chkManagerOk', { root: yn(manager.data.root), tvsh: yn(manager.data.tvsh), devmode: yn(manager.data.devmode), model: manager.data.model || '', version: manager.data.version || '' })
      : t('chkManagerOff', { err: manager.error || t('mgrStatusOfflineWord') }),
  });
  const sr = superroot.ok ? superroot.data : null;
  c.push({
    id: 'superroot', label: t('chkSuperrootLabel'),
    status: !superroot.ok ? 'off' : (sr.active ? 'ok' : 'warn'),
    detail: superroot.ok
      ? t(sr.active ? 'chkSuperrootOk' : 'chkSuperrootWarn', { findtask: sr.findtask, lock: sr.lock, target: sr.target || '?', supported: sr.supported, lockopt: sr.lock_optional })
      : t('chkSuperrootOff'),
  });
  c.push({
    id: 'ssh', label: t('chkSshLabel'),
    status: shells.ssh.open ? 'ok' : 'off',
    detail: shells.ssh.open ? t('chkSshOk', { banner: shells.ssh.banner || t('chkSshFallback') }) : t('chkSshOff'),
  });
  c.push({
    id: 'shells', label: t('chkShellsLabel'),
    status: (shells.legacyShell.open || shells.u501.open || shells.legacyAgent.open) ? 'ok' : 'off',
    detail: t('chkShellsDetail', {
      s2222: shells.legacyShell.open ? t('shellOpen') : t('shellClosed'),
      s2223: shells.u501.open ? (shells.u501.banner || t('shellOpen')) : t('shellClosed'),
      s2323: shells.legacyAgent.open ? t('shellOpen') : t('shellClosed'),
    }),
  });
  c.push({
    id: 'miragem', label: t('chkMiragemLabel'),
    status: summary.miragemInstalled ? 'ok' : (appsForbidden ? 'warn' : (apps.ok ? 'warn' : 'off')),
    detail: summary.miragemInstalled
      ? t('chkMiragemOk', { id: summary.miragemApp.id, name: summary.miragemApp.name, version: summary.miragemApp.version })
      : (appsForbidden ? t('chkMiragemForbidden') : (apps.ok ? t('chkMiragemMissing') : t('chkMiragemOff'))),
  });
  return c;
}

/** Scan de LAN /24 (ou lista de hosts) em portas selecionadas. */
export async function scanSubnet(transport, { base, hosts, ports = [8060, 8090], timeoutMs = 350, onProgress = () => {} } = {}) {
  if (!transport.scan) return { ok: false, error: t('scanUnavailable'), results: [], hosts: [] };
  let hostList = hosts;
  if (!hostList) {
    const b = deriveSubnet(/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(String(base || '')) ? base : `${base}.1`);
    if (!b) return { ok: false, error: t('scanInvalidSubnet'), results: [], hosts: [] };
    hostList = [];
    for (let i = 1; i <= 254; i++) hostList.push(`${b}.${i}`);
  }
  const t0 = Date.now();
  onProgress({ phase: 'start', total: hostList.length * ports.length });
  const res = await transport.scan({ hosts: hostList, ports, timeoutMs, onProgress });
  const open = Array.isArray(res) ? res : (res && res.open) || [];
  const byHost = new Map();
  for (const o of open) {
    if (!byHost.has(o.host)) byHost.set(o.host, []);
    byHost.get(o.host).push(o.port);
  }
  const found = Array.from(byHost.entries()).map(([host, ps]) => ({
    host, ports: ps.sort((a, b) => a - b),
    ecp: ps.includes(8060), manager: ps.includes(8090),
  })).sort((a, b) => (b.ecp ? 1 : 0) - (a.ecp ? 1 : 0) || a.host.localeCompare(b.host, undefined, { numeric: true }));
  onProgress({ phase: 'done', found: found.length });
  return { ok: true, results: open, hosts: found, scanned: hostList.length, ports, elapsedMs: Date.now() - t0 };
}

export function managerUrl(host, port = 8090) {
  return managerBase(host, port) + '/';
}

/** Lista apps via ECP e marca o Miragem. */
export async function listApps(transport, host, { port = 8060 } = {}) {
  const r = await getApps(transport, host, { port });
  if (!r.ok) return r;
  return { ...r, miragem: r.apps.find(isMiragemApp) || null };
}
