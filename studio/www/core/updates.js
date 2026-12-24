// updates.js - comparacao de versoes, release do GitHub, atualizacao do app Miragem e suporte de kernel.
// Puro JS (Electron/Android/Web/Node). Nao faz rede aqui; checkStudioUpdate recebe o transporte.
import { base64ToBytes, utf8Decode } from './bytes.js';
import { t } from './i18n.js';
import { GITHUB_RELEASES_API, MIRAGEM_APP_VERSION, APP_VERSION } from './guides.js';
import { modelMatchesTarget } from './kernels.js';

export function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/i.exec(String(v ?? '').trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function normalizeVersionTag(tag) {
  const m = /v?(\d+\.\d+\.\d+)/i.exec(String(tag ?? ''));
  return m ? m[1] : '';
}

export function selectReleaseAsset(release, platform = 'web') {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const named = assets.map((a) => ({ name: String(a.name || ''), url: a.browser_download_url || a.url || '', size: a.size || 0 })).filter((a) => a.name && a.url);
  const pick = (res) => named.find((a) => res.test(a.name)) || null;
  let selected = null;
  if (platform === 'android') {
    selected = pick(/\.apk$/i);
  } else if (platform === 'win') {
    selected = pick(/win.*portable.*\.zip$/i) || pick(/win.*\.exe$/i) || pick(/\.exe$/i) || pick(/win.*\.zip$/i);
  } else if (platform === 'mac') {
    selected = pick(/\.dmg$/i) || pick(/mac.*\.zip$/i) || pick(/\.zip$/i);
  } else if (platform === 'linux') {
    selected = pick(/\.AppImage$/i) || pick(/\.deb$/i) || pick(/linux.*\.zip$/i);
  } else {
    selected = pick(/\.exe$/i) || pick(/\.apk$/i) || pick(/\.AppImage$/i);
  }
  return { selected, assets: named };
}

/** Interpreta a resposta de /releases/latest (tag_name, assets). */
export function parseGithubRelease(release, { currentVersion = APP_VERSION, platform = 'web' } = {}) {
  if (!release || typeof release !== 'object') return { ok: false, error: t('updateErrInvalidRelease'), silent: true };
  const version = normalizeVersionTag(release.tag_name || release.name || '');
  if (!version) return { ok: false, error: t('updateErrInvalidRelease'), silent: true };
  const { selected, assets } = selectReleaseAsset(release, platform);
  const available = compareVersions(version, currentVersion) > 0;
  return {
    ok: true,
    version,
    tag: release.tag_name || `v${version}`,
    name: release.name || release.tag_name || `v${version}`,
    htmlUrl: release.html_url || '',
    publishedAt: release.published_at || '',
    body: String(release.body || '').slice(0, 4000),
    currentVersion,
    platform,
    available,
    downloadUrl: selected?.url || release.html_url || '',
    selectedAsset: selected,
    assets,
  };
}

/** Consulta GitHub Releases; silencioso em offline/rate-limit/erro (nunca lanca). */
export async function checkStudioUpdate(transport, { currentVersion = APP_VERSION, platform = 'web', timeoutMs = 6000, apiUrl = GITHUB_RELEASES_API } = {}) {
  try {
    const r = await transport.http({ method: 'GET', url: apiUrl, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Miragem-Studio' }, timeoutMs });
    if (r.status !== 200) return { ok: false, silent: true, available: false, error: t('updateErrHttp', { status: r.status }) };
    let doc;
    try { doc = JSON.parse(utf8Decode(base64ToBytes(r.bodyBase64 || ''))); } catch { return { ok: false, silent: true, available: false, error: t('updateErrInvalidRelease') }; }
    const parsed = parseGithubRelease(doc, { currentVersion, platform });
    return parsed;
  } catch (e) {
    return { ok: false, silent: true, available: false, error: String(e && e.message ? e.message : e) };
  }
}

/** Estado do app Miragem na TV vs versao embutida no ZIP (guid: MIRAGEM_APP_VERSION 1.2.8). */
export function appUpdateState({ installedApp = null, embeddedVersion = MIRAGEM_APP_VERSION } = {}) {
  const installedVersion = installedApp?.version ? String(installedApp.version) : '';
  if (!installedApp || !installedVersion) {
    return { state: 'missing', needsUpdate: true, installedVersion: '', embeddedVersion, installedApp: null };
  }
  const cmp = compareVersions(installedVersion, embeddedVersion);
  if (installedVersion === embeddedVersion) {
    return { state: 'current', needsUpdate: false, installedVersion, embeddedVersion, installedApp };
  }
  if (cmp < 0) return { state: 'outdated', needsUpdate: true, installedVersion, embeddedVersion, installedApp };
  if (cmp > 0) return { state: 'mismatch', needsUpdate: true, installedVersion, embeddedVersion, installedApp };
  return { state: 'mismatch', needsUpdate: true, installedVersion, embeddedVersion, installedApp };
}

function targetOsBase(os) {
  const m = /^(\d+\.\d+\.\d+)(?:\.(\d+))?/.exec(String(os || ''));
  return { base: m ? m[1] : String(os || ''), buildCode: m && m[2] ? m[2] : '' };
}

/** Avalia suporte pelo device-info: kernels.json (root direto) e brightscript_targets.json (ParseJSON UAF). */
export function evaluateSupport({ summary = {}, deviceInfo = null, kernelsDoc = null, targetsDoc = null, u501Active = null } = {}) {
  const d = deviceInfo || {};
  const osVersion = String(summary.osVersion || d.softwareVersion || '');
  const softwareBuild = String(summary.softwareBuild || d.softwareBuild || '');
  const buildNumber = String(summary.buildNumber || d.buildNumber || '');
  const model = String(summary.modelNumber || d.modelNumber || summary.model || '');
  const modelName = String(summary.modelName || d.modelName || '');
  const modelInfo = {
    model: summary.model || d.model || '',
    hw: summary.hw || summary.hardware || d.hw || d.hardware || '',
    modelNumber: summary.modelNumber || d.modelNumber || '',
    modelName: summary.modelName || d.modelName || '',
    modelDisplayName: summary.modelDisplayName || d.modelDisplayName || '',
  };
  const osFull = [osVersion, softwareBuild].filter(Boolean).join('.');
  const kernelMatches = [];
  for (const tgt of (kernelsDoc?.targets || [])) {
    const { base, buildCode } = targetOsBase(tgt.os);
    const tgtSuffix = /\.([0-9A-Fa-f]{5,})$/.exec(String(tgt.build || ''))?.[1] || '';
    const osOk = !!(osVersion && base === osVersion);
    const buildOk = !!(
      (softwareBuild && buildCode && softwareBuild === buildCode) ||
      (buildNumber && (buildNumber === tgt.build || (tgtSuffix && buildNumber.includes(tgtSuffix))))
    );
    const modelOk = modelMatchesTarget(modelInfo, tgt);
    if (osOk && buildOk && modelOk) kernelMatches.push(tgt);
  }
  const uafMatches = [];
  for (const tgt of (targetsDoc?.targets || [])) {
    const osOk = !osVersion || String(tgt.os || '').startsWith(osVersion);
    const swOk = !softwareBuild || String(tgt.software_build || '') === softwareBuild;
    const suffix = String(tgt.build_suffix || '');
    const buildOk = !suffix || !buildNumber || buildNumber.includes(suffix);
    const modelOk = modelMatchesTarget(modelInfo, tgt);
    const archOk = !tgt.arch || String(tgt.arch).toLowerCase().startsWith('arm');
    if (osOk && swOk && buildOk && archOk && modelOk) uafMatches.push(tgt);
  }
  const supported = kernelMatches.length > 0;
  const uafKnown = uafMatches.length > 0;
  return {
    supported,
    kind: supported ? 'supported' : 'port',
    titleKey: supported ? 'supportSupportedTitle' : 'supportPortTitle',
    messageKey: supported ? 'supportSupportedMsg' : 'supportPortMsg',
    instructionKey: supported ? 'supportSupportedInstruction' : 'supportPortInstruction',
    targetIds: kernelMatches.map((x) => x.id),
    uafTargetId: uafMatches[0]?.id || null,
    uafKnown,
    kernelListed: supported,
    osVersion,
    softwareBuild,
    buildNumber,
    osFull,
    model,
    modelName,
    u501Active: u501Active === null ? !!(summary.u501Active) : !!u501Active,
    miragemWorks: true,
  };
}
