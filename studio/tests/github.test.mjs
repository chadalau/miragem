import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKernelDraft, validateDraftAgainstKernels, summarizeCollection, evaluateCollection } from '../www/core/kernels.js';
import { sanitizeForPublish, buildPortReport, buildGithubIssuePayload, buildPublishFiles, bundleToJson, sendToGithub, githubApi, fetchFromTransport, redactText } from '../www/core/github.js';
import { bytesToBase64, utf8Encode, md5 } from '../www/core/bytes.js';
import { t, setLocale } from '../www/core/i18n.js';
import { KERNELS, makeFixtureCollection, reportedFixture } from './helpers.mjs';

setLocale('pt-BR');

function fixture() {
  const collection = makeFixtureCollection();
  const ev = evaluateCollection({ collection, reported: reportedFixture(), kernelsDoc: KERNELS });
  const { draft } = buildKernelDraft({ collection, reported: reportedFixture(), kernelsDoc: KERNELS });
  const summary = summarizeCollection(collection, ev);
  const token = 'ghp_TESTTOKEN1234567890abcdefghijklmnop';
  const logs = [
    'coleta uid501 em 192.168.18.76:2223',
    'serial TESTSERIAL0001 detectado',
    `Authorization: Bearer ${token}`,
    'kallsyms: 6 símbolos',
    `token solto ${token}`,
  ];
  return { collection, ev, draft, summary, logs, token };
}

test('sanitizacao: remove host/serial/MAC/token/IP e nunca inclui firmware/dumps', () => {
  const { draft, summary, logs, token } = fixture();
  draft._source.serial = 'TESTSERIAL0001';
  draft._source.firmware = { base64: 'AAAA'.repeat(100) };
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: logs, extraSecrets: [token] });
  const draftStr = JSON.stringify(san.draft);
  assert.equal(draftStr.includes('192.0.2.10'), false);
  assert.equal(draftStr.includes('TESTSERIAL0001'), false);
  assert.equal(draftStr.includes(token), false);
  assert.equal(draftStr.includes('AAAA'.repeat(10)), false);
  assert.equal(Object.prototype.hasOwnProperty.call(san.summary, 'host'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(san.summary, 'serialNumber'), false);
  for (const l of san.logLines) {
    assert.equal(l.includes(token), false);
    assert.equal(l.includes('192.168.18.76'), false);
    assert.equal(l.includes('TESTSERIAL0001'), false);
  }
  assert.ok(san.logLines.some((l) => l.includes('<ip-tv>')));
  assert.ok(san.logLines.some((l) => l.includes('[REDACTED]')));
  assert.equal(redactText('ghp_abcdefghijklmnopqrstuvwxyz0123456789', []).includes('ghp_'), false);
  assert.equal(redactText('github_pat_11ABCDEFG_abcdefghijklmnopqrstuvwxyz', []).includes('github_pat_'), false);
});

test('relatorio markdown: alvo, simbolos, validacao, TODOs e superroot; sem segredos', () => {
  const { draft, summary, logs, token } = fixture();
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: logs, extraSecrets: [token] });
  const md = buildPortReport({ draft: san.draft, summary: san.summary, logLines: san.logLines, repo: 'teogabrielofc/miragem' });
  assert.match(md, /## Miragem Studio — rascunho de port/);
  assert.match(md, /H536X/);
  assert.match(md, /4\.9\.118/);
  assert.match(md, /0x80100000/);
  assert.match(md, /TODO/);
  assert.match(md, /superroot\/grsec/);
  assert.match(md, /kernels\.json/);
  assert.match(md, /Validação contra kernels\.json/);
  assert.match(md, /Alvo conhecido compatível/);
  assert.equal(md.includes(token), false);
  assert.equal(md.includes('TESTSERIAL0001'), false);
  assert.equal(md.includes('192.168.18.76'), false);
  // ingles
  setLocale('en');
  const en = buildPortReport({ draft: san.draft, summary: san.summary, logLines: [], repo: 'teogabrielofc/miragem' });
  assert.match(en, /port draft/);
  assert.match(en, /Validation against kernels\.json/);
  // espanhol
  setLocale('es');
  const es = buildPortReport({ draft: san.draft, summary: san.summary, logLines: [], repo: 'teogabrielofc/miragem' });
  assert.match(es, /borrador de port/);
  assert.match(es, /Validación contra kernels\.json/);
  setLocale('pt-BR');
});

test('issue payload: titulo, URL pre-preenchida e truncamento', () => {
  const { draft, summary, logs } = fixture();
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: logs });
  const md = buildPortReport({ draft: san.draft, summary: san.summary, logLines: [] });
  const p = buildGithubIssuePayload({ draft: san.draft, report: md, repo: 'teogabrielofc/miragem' });
  assert.match(p.title, /^\[Port rascunho\] H536X/);
  assert.ok(p.prefilledUrl.startsWith('https://github.com/teogabrielofc/miragem/issues/new?title='));
  assert.ok(p.prefilledUrl.includes('labels=kernel-port'));
  assert.equal(p.truncated, false);
  const big = buildGithubIssuePayload({ draft: san.draft, report: 'x'.repeat(10000), repo: 'a/b', bodyLimit: 1000 });
  assert.equal(big.truncated, true);
  assert.ok(big.prefilledUrl.length < 4000);
  assert.ok(big.prefilledUrl.includes('truncado'));
});

test('pacote: somente 3 arquivos texto e manifest sem firmware/chaves/dumps', () => {
  const { draft, summary, logs } = fixture();
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: logs });
  const md = buildPortReport({ draft: san.draft, summary: san.summary, logLines: san.logLines });
  const b = buildPublishFiles({ draft: san.draft, report: md, logLines: san.logLines });
  assert.equal(b.files.length, 3);
  assert.ok(b.files.every((f) => typeof f.content === 'string' && f.path.startsWith('ports/') && f.encoding === 'utf-8'));
  assert.equal(b.manifest.containsFirmware, false);
  assert.equal(b.manifest.containsKeys, false);
  assert.equal(b.manifest.containsDumps, false);
  for (const f of b.files) for (const mf of b.manifest.files) if (mf.path === f.path) { assert.equal(mf.md5, md5(f.content)); assert.equal(mf.size, f.content.length); }
  const json = JSON.parse(bundleToJson({ draft: san.draft, report: md, logLines: san.logLines }));
  assert.equal(json.manifest.schema, 1);
  assert.equal(json.files.length, 3);
  assert.equal(JSON.stringify(json).includes('base64'), false);
});

test('sendToGithub dry-run (issue e PR): sem rede, com plano, sem vazar token', async () => {
  const { draft, summary, logs, token } = fixture();
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: logs, extraSecrets: [token] });
  const report = buildPortReport({ draft: san.draft, summary: san.summary, logLines: san.logLines });
  let called = 0;
  const boomFetch = async () => { called++; throw new Error('nao deveria chamar fetch em dry-run'); };
  const issue = await sendToGithub({ token, repo: 'teogabrielofc/miragem', mode: 'issue', draft: san.draft, report, logLines: san.logLines, dryRun: true, fetchImpl: boomFetch });
  assert.equal(called, 0);
  assert.equal(issue.ok, true); assert.equal(issue.simulated, true); assert.equal(issue.dryRun, true);
  assert.match(issue.steps[0].path, /\/repos\/teogabrielofc\/miragem\/issues$/);
  assert.ok(issue.url.startsWith('https://github.com/teogabrielofc/miragem/issues/new?'));
  const pr = await sendToGithub({ token, repo: 'teogabrielofc/miragem', mode: 'pr', draft: san.draft, report, logLines: san.logLines, dryRun: true, fetchImpl: boomFetch });
  assert.equal(called, 0);
  assert.equal(pr.ok, true);
  assert.equal(pr.steps.length, 9);
  assert.ok(pr.steps.some((s) => s.path.endsWith('/pulls')));
  assert.ok(pr.steps.some((s) => s.path.endsWith('/git/blobs')));
  for (const r of [issue, pr]) {
    assert.equal(JSON.stringify(r.logs).includes(token), false);
    assert.equal(r.url.includes(token), false);
    assert.equal(r.files.length, 3);
  }
  // sem token em modo real falha antes da rede
  const noTok = await sendToGithub({ token: '', mode: 'issue', draft: san.draft, report, dryRun: false, fetchImpl: boomFetch });
  assert.equal(noTok.ok, false); assert.equal(called, 0); assert.match(noTok.error, /token/i);
});

test('sendToGithub real (mock): issue com retry 422 -> sem labels; PR completo via Git Data API', async () => {
  const { draft, summary, logs, token } = fixture();
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: logs, extraSecrets: [token] });
  const report = buildPortReport({ draft: san.draft, summary: san.summary, logLines: san.logLines });

  const calls = [];
  let issueCalls = 0;
  const issueFetch = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
    issueCalls++;
    if (issueCalls === 1) return { status: 422, text: async () => JSON.stringify({ message: 'Validation Failed' }) };
    return { status: 201, text: async () => JSON.stringify({ html_url: 'https://github.com/teogabrielofc/miragem/issues/123', number: 123 }) };
  };
  const is = await sendToGithub({ token, repo: 'teogabrielofc/miragem', mode: 'issue', draft: san.draft, report, logLines: san.logLines, dryRun: false, fetchImpl: issueFetch });
  assert.equal(is.ok, true);
  assert.equal(is.url, 'https://github.com/teogabrielofc/miragem/issues/123');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].body.labels.includes('kernel-port'));
  assert.equal(calls[1].body.labels, undefined);
  assert.equal(calls[0].headers.Authorization, `Bearer ${token}`);
  assert.match(calls[0].body.title, /Port rascunho/);
  assert.match(calls[0].body.body, /rascunho de port|TODO/);
  assert.equal(JSON.stringify(is.logs).includes(token), false);

  // PR
  const pcalls = [];
  let blobN = 0;
  const prFetch = async (url, opts) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    pcalls.push({ url, method: opts.method, body, auth: opts.headers.Authorization });
    const p = new URL(url).pathname;
    if (opts.method === 'GET' && p.includes('/git/ref/heads/')) return { status: 200, text: async () => JSON.stringify({ object: { sha: 'basesha' } }) };
    if (opts.method === 'GET' && p.includes('/git/commits/basesha')) return { status: 200, text: async () => JSON.stringify({ tree: { sha: 'basetree' } }) };
    if (opts.method === 'POST' && p.endsWith('/git/blobs')) { blobN++; return { status: 201, text: async () => JSON.stringify({ sha: 'blob' + blobN }) }; }
    if (opts.method === 'POST' && p.endsWith('/git/trees')) return { status: 201, text: async () => JSON.stringify({ sha: 'newtree' }) };
    if (opts.method === 'POST' && p.endsWith('/git/commits')) return { status: 201, text: async () => JSON.stringify({ sha: 'newcommit' }) };
    if (opts.method === 'POST' && p.endsWith('/git/refs')) return { status: 201, text: async () => JSON.stringify({ ref: body.ref }) };
    if (opts.method === 'POST' && p.endsWith('/pulls')) return { status: 201, text: async () => JSON.stringify({ html_url: 'https://github.com/teogabrielofc/miragem/pull/9', number: 9 }) };
    return { status: 404, text: async () => '{}' };
  };
  const pr = await sendToGithub({ token, repo: 'teogabrielofc/miragem', mode: 'pr', draft: san.draft, report, logLines: san.logLines, dryRun: false, fetchImpl: prFetch, branch: 'miragem-studio/port-test' });
  assert.equal(pr.ok, true, pr.error);
  assert.equal(pr.url, 'https://github.com/teogabrielofc/miragem/pull/9');
  assert.equal(pcalls.length, 9); // ref, commit, 3 blobs, tree, commit, ref, pull
  const blobCalls = pcalls.filter((c) => c.url.endsWith('/git/blobs'));
  assert.equal(blobCalls.length, 3);
  assert.ok(blobCalls.every((c) => c.body.encoding === 'utf-8' && typeof c.body.content === 'string'));
  assert.ok(blobCalls.some((c) => c.body.content.includes('"schema": 1')));
  assert.ok(blobCalls.every((c) => !c.body.content.includes(token)));
  const treeCall = pcalls.find((c) => c.url.endsWith('/git/trees'));
  assert.equal(treeCall.body.base_tree, 'basetree');
  assert.equal(treeCall.body.tree.length, 3);
  assert.equal(treeCall.body.tree[0].mode, '100644');
  const commitCall = pcalls.find((c) => c.url.endsWith('/git/commits') && c.method === 'POST');
  assert.deepEqual(commitCall.body.parents, ['basesha']);
  assert.equal(commitCall.body.tree, 'newtree');
  const pullCall = pcalls.find((c) => c.url.endsWith('/pulls'));
  assert.equal(pullCall.body.head, 'miragem-studio/port-test');
  assert.equal(pullCall.body.base, 'main');
  assert.ok(pullCall.body.body.includes('Arquivos'));
  assert.ok(pcalls.every((c) => c.auth === `Bearer ${token}`));
  assert.equal(JSON.stringify(pr.logs).includes(token), false);
});

test('githubApi: erro HTTP e falha de rede redigem token', async () => {
  const token = 'ghp_SECRETSECRET1234567890abcdefghijkl';
  const r1 = await githubApi(async () => ({ status: 401, text: async () => JSON.stringify({ message: `Bad credentials for ${token}` }) }), { token, path: '/x' });
  assert.equal(r1.ok, false);
  assert.equal(r1.error.includes(token), false);
  assert.match(r1.error, /REDACTED/);
  const r2 = await githubApi(async () => { throw new Error('network fail ' + token); }, { token, path: '/x' });
  assert.equal(r2.ok, false);
  assert.equal(r2.error.includes(token), false);
  // falha no meio do PR retorna erro sem token
  const { draft, summary } = fixture();
  const san = sanitizeForPublish({ draft, collectionSummary: summary, logLines: [] });
  const pr = await sendToGithub({ token, mode: 'pr', draft: san.draft, report: 'r', dryRun: false, fetchImpl: async () => ({ status: 500, text: async () => JSON.stringify({ message: `oops ${token}` }) }) });
  assert.equal(pr.ok, false);
  assert.equal(pr.error.includes(token), false);
  assert.equal(JSON.stringify(pr.logs).includes(token), false);
});

test('fetchFromTransport: adaptador HTTP abstrato devolve texto/json', async () => {
  let seen = null;
  const stub = { async http(p) { seen = p; return { status: 201, headers: {}, bodyBase64: bytesToBase64(utf8Encode(JSON.stringify({ ok: true, got: p.method }))) }; } };
  const f = fetchFromTransport(stub);
  const r = await f('https://api.github.com/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: 1 }) });
  assert.equal(r.status, 201);
  assert.equal(seen.bodyBase64, bytesToBase64(utf8Encode('{"a":1}')));
  assert.deepEqual(await r.json(), { ok: true, got: 'POST' });
  assert.equal(await r.text(), '{"ok":true,"got":"POST"}');
});
