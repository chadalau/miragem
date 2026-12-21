// github.js - relatorio portavel + envio GitHub (issue/PR via REST API) com dry-run e redacao.
// Nunca inclui firmware/dumps/chaves/token no payload; somente texto (JSON/Markdown).
import { md5, utf8Encode, bytesToBase64, base64ToBytes, utf8Decode } from './bytes.js';
import { t } from './i18n.js';

export const DEFAULT_GITHUB_REPO = 'teogabrielofc/miragem';
export const DEFAULT_GITHUB_BRANCH = 'main';

export function redactText(text, secrets = []) {
  let s = String(text ?? '');
  for (const sec of secrets) {
    if (sec && String(sec).length >= 4) s = s.split(String(sec)).join('[REDACTED]');
  }
  s = s.replace(/gh[pousr]_[A-Za-z0-9_]{20,}/g, '[REDACTED_TOKEN]');
  s = s.replace(/github_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED_TOKEN]');
  return s;
}

export function sanitizeForPublish({ draft, collectionSummary = null, logLines = [], extraSecrets = [] } = {}) {
  const secrets = [...extraSecrets];
  let copy;
  try { copy = JSON.parse(JSON.stringify(draft)); } catch { copy = null; }
  const scrub = (obj, depth = 0) => {
    if (!obj || typeof obj !== 'object' || depth > 12) return;
    if (Array.isArray(obj)) { for (const x of obj) scrub(x, depth + 1); return; }
    for (const k of Object.keys(obj)) {
      if (/^(firmware|firmwareBase64|base64|dataBase64|bodyBase64|rawBytes|zipBytes|dumpData|firmwareData)$/i.test(k) || /token|password|secret|serial/i.test(k)) { delete obj[k]; continue; }
      if (typeof obj[k] === 'string' && obj[k].length > 200000) { delete obj[k]; continue; }
      scrub(obj[k], depth + 1);
    }
  };
  if (copy) {
    if (copy._source) {
      const src = copy._source;
      const safeSrc = {};
      for (const k of ['collectedAt', 'kallsyms', 'files', 'mtd', 'kernelAnalysis']) if (src[k] !== undefined) safeSrc[k] = src[k];
      copy._source = safeSrc;
    }
    scrub(copy);
  }
  let summary = null;
  if (collectionSummary) {
    summary = JSON.parse(JSON.stringify(collectionSummary));
    delete summary.host;
    delete summary.serial;
    delete summary.serialNumber;
    delete summary.deviceId;
    delete summary.mac;
  }
  const lines = (logLines || []).map((l) => redactText(typeof l === 'string' ? l : (l.msg || JSON.stringify(l)), secrets))
    .map((l) => l.replace(/\b([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b/g, '<mac>'))
    .map((l) => l.replace(/\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]{10,20}\b/g, '<serial>'))
    .map((l) => l.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip-tv>'));
  if (copy) copy = JSON.parse(redactText(JSON.stringify(copy), secrets));
  return { draft: copy, summary, logLines: lines, secrets };
}

function targetSlug(tg) {
  return String(`${tg.model || 'alvo'}-${tg.kernel || 'kernel'}-${tg.os || ''}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'port';
}

export function buildPortReport({ draft, summary = null, logLines = [], repo = DEFAULT_GITHUB_REPO } = {}) {
  const tg = draft?.targets?.[0] || {};
  const val = draft?._validation || {};
  const lines = [];
  lines.push(t('reportHeading', { model: tg.model || t('reportUnknown') }));
  lines.push('');
  lines.push(t('reportNote1'));
  lines.push(t('reportNote2'));
  lines.push('');
  lines.push(t('reportTargetTitle'));
  lines.push(`| ${t('reportColField')} | ${t('reportColValue')} |`);
  lines.push('|---|---|');
  lines.push(`| model | ${tg.model || 'TODO'} |`);
  lines.push(`| os | ${tg.os || 'TODO'} |`);
  lines.push(`| build | ${tg.build || 'TODO'} |`);
  lines.push(`| build_suffix | ${tg.build_suffix || 'TODO'} |`);
  lines.push(`| kernel | ${tg.kernel || 'TODO'} |`);
  lines.push(`| arch | ${tg.arch || 'TODO'} |`);
  lines.push(`| uname | ${tg.uname || 'TODO'} |`);
  lines.push(`| kimage | ${tg.kimage || 'TODO'} |`);
  lines.push('');
  lines.push(t('reportSymbolsTitle'));
  lines.push(`| ${t('reportColKey')} | ${t('reportColSymbol')} | ${t('reportColAddress')} |`);
  lines.push('|---|---|---|');
  const ev = tg._symbolEvidence || {};
  if (Object.keys(ev).length) for (const [k, v] of Object.entries(ev)) lines.push(`| ${k} | ${v.symbol} | ${v.addr} |`);
  else lines.push(t('reportNoSymbols'));
  lines.push('');
  lines.push(t('reportOffsetsTitle'));
  lines.push(`| ${t('reportColKey')} | ${t('reportColOffset')} |`);
  lines.push('|---|---|');
  for (const [k, v] of Object.entries(tg.offsets || {})) lines.push(`| ${k} | ${v} |`);
  lines.push('');
  lines.push(t('reportValidationTitle'));
  if (val.matchedTargetId) {
    lines.push(t('reportKnownTarget', { id: val.matchedTargetId }));
    lines.push(t('reportSymbolsMatch', { state: val.symbolsOk ? t('reportYes') : t('reportNo') }));
    for (const c of val.checks || []) {
      const status = c.status === 'compared' ? (c.ok ? t('reportStatusOk') : t('reportStatusDiverge')) : c.status;
      lines.push(t('reportCheckLine', { key: c.key, expected: c.expected, actual: c.actual, status }));
    }
  } else {
    lines.push(t('reportNoKnownTarget'));
  }
  lines.push('');
  lines.push(t('reportTodoTitle'));
  for (const td of tg._todo || []) lines.push(`- [ ] ${td}`);
  lines.push('');
  lines.push(t('reportSuperrootTitle'));
  lines.push('```json');
  lines.push(JSON.stringify(tg.superroot || {}, null, 2));
  lines.push('```');
  lines.push('');
  if (summary) {
    lines.push(t('reportCollectTitle'));
    lines.push(t('reportUname', { value: summary.uname || '?' }));
    lines.push(t('reportId', { value: summary.id || '?' }));
    lines.push(t('reportKallsyms', { count: summary.kallsyms?.count ?? '?', zero: summary.kallsyms?.zeroCount ?? '?' }));
    lines.push(t('reportMtd', { mtd: (summary.mtd || []).map((m) => `${m.dev}:${m.name}(${m.size})`).join(', ') || t('reportMtdNone') }));
    lines.push('');
  }
  if (logLines && logLines.length) {
    lines.push(t('reportLogTitle'));
    lines.push('```');
    for (const l of logLines.slice(-80)) lines.push(l);
    lines.push('```');
    lines.push('');
  }
  lines.push(t('reportGeneratedAt', { date: new Date().toISOString(), repo }));
  return lines.join('\n');
}

/** Monta payload de issue + URL pre-preenchida (fallback sem token). */
export function buildGithubIssuePayload({ draft, report, repo = DEFAULT_GITHUB_REPO, labels = ['kernel-port'], bodyLimit = 6500 } = {}) {
  const tg = draft?.targets?.[0] || {};
  const title = t('reportTitle', { model: tg.model || t('reportModelUnknown'), os: tg.os || '?', kernel: tg.kernel || '?' });
  let body = report || buildPortReport({ draft, repo });
  let bodyForUrl = body;
  let truncated = false;
  if (bodyForUrl.length > bodyLimit) {
    bodyForUrl = bodyForUrl.slice(0, bodyLimit) + t('reportTruncatedNote');
    truncated = true;
  }
  const q = `title=${encodeURIComponent(title)}&body=${encodeURIComponent(bodyForUrl)}&labels=${encodeURIComponent(labels.join(','))}`;
  const prefilledUrl = `https://github.com/${repo}/issues/new?${q}`;
  return { title, body, labels, prefilledUrl, truncated, bodyForUrlLength: bodyForUrl.length, repo };
}

/** Arquivos texto do pacote (nunca binarios). */
export function buildPublishFiles({ draft, report, logLines = [] } = {}) {
  const tg = draft?.targets?.[0] || {};
  const slug = targetSlug(tg);
  const draftText = JSON.stringify(draft, null, 2) + '\n';
  const reportText = report || '';
  const logText = logLines.join('\n') + (logLines.length ? '\n' : '');
  const base = `ports/${slug}`;
  return {
    slug,
    files: [
      { path: `${base}/kernels.draft.json`, content: draftText, encoding: 'utf-8', kind: 'json' },
      { path: `${base}/report.md`, content: reportText, encoding: 'utf-8', kind: 'markdown' },
      { path: `${base}/collect.log`, content: logText, encoding: 'utf-8', kind: 'log' },
    ],
    manifest: {
      schema: 1, generatedAt: new Date().toISOString(), slug, base,
      files: [
        { path: `${base}/kernels.draft.json`, size: draftText.length, md5: md5(draftText) },
        { path: `${base}/report.md`, size: reportText.length, md5: md5(reportText) },
        { path: `${base}/collect.log`, size: logText.length, md5: md5(logText) },
      ],
      containsFirmware: false, containsKeys: false, containsDumps: false,
    },
  };
}

export function bundleToJson({ draft, report, logLines } = {}) {
  const b = buildPublishFiles({ draft, report, logLines });
  return JSON.stringify({ manifest: b.manifest, files: b.files.map((f) => ({ path: f.path, kind: f.kind, content: f.content })) }, null, 2);
}

export async function githubApi(fetchImpl, { token, method = 'GET', path, body = undefined, timeoutMs = 20000 } = {}) {
  const url = path.startsWith('http') ? path : `https://api.github.com${path}`;
  const headers = {
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Miragem-Studio',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  let r;
  try {
    r = await fetchImpl(url, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), timeoutMs });
  } catch (e) {
    const msg = redactText(String(e && e.message ? e.message : e), [token]);
    return { ok: false, status: 0, error: t('ghLogNetFail', { msg }) };
  }
  const status = Number(r.status || 0);
  let data = null;
  let text = '';
  try {
    text = typeof r.text === 'function' ? await r.text() : String(r.body || '');
    try { data = JSON.parse(text); } catch { data = null; }
  } catch { /* ignore */ }
  if (status >= 200 && status < 300) return { ok: true, status, data, text };
  const msg = (data && data.message) ? data.message : (text || `HTTP ${status}`);
  return { ok: false, status, data, error: redactText(t('ghLogGithubHttp', { status, msg }), [token]) };
}

/**
 * Envia issue ou PR via API do GitHub. dryRun=true NAO faz rede: devolve o plano simulado.
 * Nunca loga token; o corpo e' montado a partir de arquivos texto (sem firmware/dumps).
 */
export async function sendToGithub({
  token = '', repo = DEFAULT_GITHUB_REPO, base = DEFAULT_GITHUB_BRANCH, mode = 'issue',
  draft, report, logLines = [], dryRun = true, fetchImpl = null, branch = null,
  issueLabels = ['kernel-port'], onLog = () => {},
} = {}) {
  const logs = [];
  const log = (msg, level = 'info') => { const m = redactText(msg, [token]); logs.push({ msg: m, level }); try { onLog(m, level); } catch { /* ignore */ } };
  const filesBundle = buildPublishFiles({ draft, report, logLines });
  const issue = buildGithubIssuePayload({ draft, report, repo, labels: issueLabels });
  const branchName = branch || `miragem-studio/port-${filesBundle.slug}-${new Date().toISOString().slice(0, 10)}`;
  const tg = draft?.targets?.[0] || {};
  const prTitle = t('reportPrTitle', { model: tg.model || t('reportModelUnknown'), kernel: tg.kernel || '?' });
  const prBody = (report || issue.body) + '\n\n' + t('reportPrFilesTitle') + '\n' +
    filesBundle.files.map((f) => t('reportPrFileLine', { path: f.path, size: f.size ?? f.content.length })).join('\n') +
    '\n\n' + t('reportPrNote') + '\n';
  const out = {
    ok: false, dryRun: !!dryRun, mode, repo, base, branch: branchName, simulated: !!dryRun,
    logs, steps: [], url: '', error: '', issue, files: filesBundle.files.map((f) => ({ path: f.path, size: f.content.length, md5: md5(f.content) })),
  };

  const plan = [];
  if (mode === 'issue') {
    plan.push({ step: 'create-issue', method: 'POST', path: `/repos/${repo}/issues`, body: { title: issue.title, body: issue.body, labels: issueLabels } });
  } else if (mode === 'pr') {
    plan.push({ step: 'get-ref', method: 'GET', path: `/repos/${repo}/git/ref/heads/${base}` });
    plan.push({ step: 'get-commit', method: 'GET', path: `/repos/${repo}/git/commits/{baseSha}` });
    for (const f of filesBundle.files) plan.push({ step: 'create-blob', method: 'POST', path: `/repos/${repo}/git/blobs`, body: { content: f.content, encoding: 'utf-8' }, file: f.path });
    plan.push({ step: 'create-tree', method: 'POST', path: `/repos/${repo}/git/trees`, body: { base_tree: '{baseTreeSha}', tree: filesBundle.files.map((f, i) => ({ path: f.path, mode: '100644', type: 'blob', sha: `{blobSha${i}}` })) } });
    plan.push({ step: 'create-commit', method: 'POST', path: `/repos/${repo}/git/commits`, body: { message: t('reportCommitMsg', { slug: filesBundle.slug }), tree: '{newTreeSha}', parents: ['{baseSha}'] } });
    plan.push({ step: 'create-ref', method: 'POST', path: `/repos/${repo}/git/refs`, body: { ref: `refs/heads/${branchName}`, sha: '{commitSha}' } });
    plan.push({ step: 'create-pr', method: 'POST', path: `/repos/${repo}/pulls`, body: { title: prTitle, head: branchName, base, body: prBody } });
  } else {
    out.error = t('ghErrInvalidMode');
    return out;
  }
  out.steps = plan.map((p) => ({ step: p.step, method: p.method, path: p.path, file: p.file || undefined }));

  if (dryRun) {
    log(t('ghLogDryRun', { mode, repo, count: plan.length }), 'warn');
    for (const p of plan) log(t('ghLogPlan', { method: p.method, path: p.path, file: p.file ? ` [${p.file}]` : '' }), 'dim');
    log(t('ghLogPayload', { files: filesBundle.files.length, bytes: out.files.reduce((a, f) => a + f.size, 0) }), 'dim');
    out.ok = true;
    out.url = mode === 'issue' ? issue.prefilledUrl : `https://github.com/${repo}/compare/${base}...${encodeURIComponent(branchName)}?expand=1`;
    out.response = { simulated: true, status: 201, data: { html_url: out.url, number: 0, title: mode === 'issue' ? issue.title : prTitle } };
    return out;
  }

  if (!token) { out.error = t('ghErrNoToken'); log(out.error, 'error'); return out; }
  if (!fetchImpl) { out.error = t('ghErrNoFetch'); log(out.error, 'error'); return out; }

  try {
    if (mode === 'issue') {
      log(t('ghLogCreatingIssue', { repo }));
      const r = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/issues`, body: { title: issue.title, body: issue.body, labels: issueLabels } });
      if (!r.ok && r.status === 422) {
        log(t('ghLogLabelsRetry'), 'warn');
        const r2 = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/issues`, body: { title: issue.title, body: issue.body } });
        if (r2.ok) { out.ok = true; out.url = r2.data?.html_url || ''; out.response = { status: r2.status, data: r2.data }; log(t('ghLogIssueCreated', { url: out.url }), 'ok'); return out; }
        out.error = r2.error || r.error; log(out.error, 'error'); return out;
      }
      if (!r.ok) { out.error = r.error; log(out.error, 'error'); return out; }
      out.ok = true; out.url = r.data?.html_url || ''; out.response = { status: r.status, data: r.data };
      log(t('ghLogIssueCreated', { url: out.url }), 'ok');
      return out;
    }
    const ref = await githubApi(fetchImpl, { token, method: 'GET', path: `/repos/${repo}/git/ref/heads/${encodeURIComponent(base)}` });
    if (!ref.ok) { out.error = t('ghLogRefBase', { err: ref.error }); log(out.error, 'error'); return out; }
    const baseSha = ref.data?.object?.sha;
    if (!baseSha) { out.error = t('ghLogRefNoSha'); log(out.error, 'error'); return out; }
    const commit = await githubApi(fetchImpl, { token, method: 'GET', path: `/repos/${repo}/git/commits/${baseSha}` });
    if (!commit.ok) { out.error = t('ghLogCommitBase', { err: commit.error }); log(out.error, 'error'); return out; }
    const baseTree = commit.data?.tree?.sha;
    if (!baseTree) { out.error = t('ghLogCommitNoTree'); log(out.error, 'error'); return out; }
    const treeEntries = [];
    for (const f of filesBundle.files) {
      const blob = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/git/blobs`, body: { content: f.content, encoding: 'utf-8' } });
      if (!blob.ok) { out.error = t('ghLogBlobErr', { path: f.path, err: blob.error }); log(out.error, 'error'); return out; }
      treeEntries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.data?.sha });
      log(t('ghLogBlob', { path: f.path, sha: String(blob.data?.sha || '').slice(0, 10) }), 'dim');
    }
    const tree = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/git/trees`, body: { base_tree: baseTree, tree: treeEntries } });
    if (!tree.ok) { out.error = t('ghLogTreeErr', { err: tree.error }); log(out.error, 'error'); return out; }
    const newCommit = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/git/commits`, body: { message: t('reportCommitMsg', { slug: filesBundle.slug }), tree: tree.data?.sha, parents: [baseSha] } });
    if (!newCommit.ok) { out.error = t('ghLogCommitErr', { err: newCommit.error }); log(out.error, 'error'); return out; }
    const newRef = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/git/refs`, body: { ref: `refs/heads/${branchName}`, sha: newCommit.data?.sha } });
    if (!newRef.ok) { out.error = t('ghLogRefErr', { err: newRef.error }); log(out.error, 'error'); return out; }
    const pr = await githubApi(fetchImpl, { token, method: 'POST', path: `/repos/${repo}/pulls`, body: { title: prTitle, head: branchName, base, body: prBody } });
    if (!pr.ok) { out.error = t('ghLogPrErr', { err: pr.error }); log(out.error, 'error'); return out; }
    out.ok = true; out.url = pr.data?.html_url || ''; out.response = { status: pr.status, data: pr.data };
    log(t('ghLogPrCreated', { url: out.url }), 'ok');
    return out;
  } catch (e) {
    out.error = redactText(String(e && e.message ? e.message : e), [token]);
    log(out.error, 'error');
    return out;
  }
}

/** fetch baseado no transporte abstrato (funciona em Electron e Android sem CORS). */
export function fetchFromTransport(transport) {
  return async (url, { method = 'GET', headers = {}, body } = {}) => {
    const bodyBytes = body === undefined || body === null ? undefined : (body instanceof Uint8Array ? body : utf8Encode(String(body)));
    const r = await transport.http({
      method, url, headers,
      bodyBase64: bodyBytes ? bytesToBase64(bodyBytes) : undefined,
      timeoutMs: 25000,
    });
    const text = utf8Decode(base64ToBytes(r.bodyBase64 || ''));
    return { status: r.status, text: async () => text, json: async () => JSON.parse(text) };
  };
}
