import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { md5, md5Bytes, crc32, toHex, fromHex, bytesToBase64, base64ToBytes, utf8Encode, utf8Decode, concatBytes, formatBytes, readU32LE, readU32BE, hex32 } from '../www/core/bytes.js';
import { parseDigestChallenge, buildDigestAuthorization, getWwwAuthenticate } from '../www/core/digest.js';
import { buildMultipart, buildMultipartBase64, makeBoundary } from '../www/core/multipart.js';
import { httpSend, httpDigest, responseText } from '../www/core/http.js';
import { nodeTransport, listen, closeServer } from './helpers.mjs';

const PORTAL_PASS = 'fixture-pass-123';

test('MD5 vetores RFC 1321 e bytes binarios', () => {
  assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5('abc'), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(md5('The quick brown fox jumps over the lazy dog'), '9e107d9d372bb6826bd81d3542a419d6');
  assert.equal(md5(utf8Encode('ação')), md5('ação'));
  const big = new Uint8Array(10000).map((_, i) => (i * 37) & 255);
  assert.equal(md5(big), toHex(md5Bytes(big)));
  assert.equal(md5(big).length, 32);
});

test('CRC32 IEEE, hex, base64, formatBytes', () => {
  assert.equal(crc32(utf8Encode('123456789')).toString(16), 'cbf43926');
  assert.equal(toHex(fromHex('00ff10ab')), '00ff10ab');
  const data = new Uint8Array(1000).map((_, i) => (i * 13 + 7) & 255);
  assert.deepEqual(base64ToBytes(bytesToBase64(data)), data);
  assert.equal(bytesToBase64(new Uint8Array(0)), '');
  assert.equal(bytesToBase64(utf8Encode('a')), 'YQ==');
  assert.equal(bytesToBase64(utf8Encode('ab')), 'YWI=');
  assert.equal(bytesToBase64(utf8Encode('abc')), 'YWJj');
  assert.equal(base64ToBytes('').length, 0);
  assert.equal(formatBytes(2327219), '2.22 MiB');
  assert.equal(hex32(0x80100000), '0x80100000');
  const dv = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(readU32LE(dv, 0), 0x04030201);
  assert.equal(readU32BE(dv, 0), 0x01020304);
  assert.deepEqual(concatBytes([new Uint8Array([1, 2]), new Uint8Array([3])]), new Uint8Array([1, 2, 3]));
});

test('Digest: parse de desafio com opacos/aspas/qop e vetor RFC 2617', () => {
  const ch = parseDigestChallenge('Digest qop="auth,auth-int", realm="rokudev", nonce="1797824768", opaque="abc,def", algorithm=MD5');
  assert.equal(ch.realm, 'rokudev');
  assert.equal(ch.nonce, '1797824768');
  assert.equal(ch.qop, 'auth,auth-int');
  assert.equal(ch.opaque, 'abc,def');
  const rfc = parseDigestChallenge('Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"');
  const auth = buildDigestAuthorization({ username: 'Mufasa', password: 'Circle Of Life', method: 'GET', uri: '/dir/index.html', challenge: rfc, nc: 1, cnonce: '0a4f113b' });
  assert.match(auth, /response="6629fae49393a05397450978507c4ef1"/);
  assert.match(auth, /username="Mufasa"/);
  assert.match(auth, /uri="\/dir\/index.html"/);
  assert.match(auth, /nc=00000001/);
  assert.match(auth, /opaque="5ccc069c403ebaf9f0171e9517f40e41"/);
  assert.equal(getWwwAuthenticate({ 'WWW-Authenticate': 'Digest realm="x"' }), 'Digest realm="x"');
  assert.equal(parseDigestChallenge('Basic realm="x"'), null);
});

test('Digest: fluxo HTTP real 401 -> 200 e senha errada', async () => {
  const nonce = 'abc123nonce';
  const expected = (auth) => {
    const m = {};
    for (const part of auth.replace(/^Digest\s+/i, '').split(',')) {
      const [k, ...rest] = part.trim().split('=');
      m[k.trim()] = rest.join('=').replace(/^"|"$/g, '');
    }
    const ha1 = md5(`rokudev:rokudev:${PORTAL_PASS}`);
    const ha2 = md5(`GET:/plugin_install`);
    m.expected = md5(`${ha1}:${m.nonce}:${m.nc}:${m.cnonce}:${m.qop}:${ha2}`);
    return m;
  };
  const server = http.createServer((req, res) => {
    if (!req.headers.authorization) {
      res.writeHead(401, { 'WWW-Authenticate': `Digest qop="auth", realm="rokudev", nonce="${nonce}"` });
      res.end();
      return;
    }
    const m = expected(req.headers.authorization);
    if (m.response === m.expected) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Roku Plugin Installation</title>ok'); }
    else { res.writeHead(401, { 'WWW-Authenticate': `Digest qop="auth", realm="rokudev", nonce="${nonce}"` }); res.end(); }
  });
  const port = await listen(server);
  try {
    const transport = nodeTransport();
    const ok = await httpDigest(transport, { url: `http://127.0.0.1:${port}/plugin_install`, username: 'rokudev', password: PORTAL_PASS, timeoutMs: 3000 });
    assert.equal(ok.response.status, 200);
    assert.equal(ok.authenticated, true);
    assert.equal(ok.attempts, 2);
    const bad = await httpDigest(transport, { url: `http://127.0.0.1:${port}/plugin_install`, username: 'rokudev', password: 'errada', timeoutMs: 3000 });
    assert.equal(bad.response.status, 401);
    assert.equal(bad.authenticated, false);
    const direct = await httpSend(transport, { url: `http://127.0.0.1:${port}/plugin_install`, timeoutMs: 3000 });
    assert.equal(direct.status, 401);
  } finally { await closeServer(server); }
});

test('multipart: campos, binario, boundary e trailer', () => {
  const boundary = '----MiragemStudioTEST';
  const data = new Uint8Array(1000).map((_, i) => (i * 29 + 3) & 255);
  const mp = buildMultipart({ fields: [{ name: 'mysubmit', value: 'Install' }], file: { field: 'archive', filename: 'miragem-roku.zip', contentType: 'application/zip', data }, boundary });
  const text = Buffer.from(mp.body).toString('latin1');
  assert.ok(text.startsWith(`--${boundary}\r\nContent-Disposition: form-data; name="mysubmit"\r\n\r\nInstall\r\n`));
  assert.ok(text.includes(`Content-Disposition: form-data; name="archive"; filename="miragem-roku.zip"\r\nContent-Type: application/zip\r\n\r\n`));
  assert.ok(text.endsWith(`\r\n--${boundary}--\r\n`));
  assert.equal(mp.contentType, `multipart/form-data; boundary=${boundary}`);
  const start = Buffer.from(mp.body).indexOf(Buffer.from(data));
  assert.ok(start > 0);
  assert.deepEqual(new Uint8Array(Buffer.from(mp.body).subarray(start, start + data.length)), data);
  assert.equal(mp.size, mp.body.length);
  const b64 = buildMultipartBase64({ fields: [{ name: 'a', value: 'b' }] });
  assert.equal(b64.md5, md5(base64ToBytes(b64.bodyBase64)));
  assert.notEqual(makeBoundary(), makeBoundary());
});

test('respostas de texto e erros de transporte', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('olá'); return; }
    if (req.url === '/redir') { res.writeHead(302, { Location: '/txt' }); res.end(); return; }
    if (req.url === '/slow') { setTimeout(() => { res.writeHead(200); res.end('late'); }, 250); return; }
    res.writeHead(404); res.end('no');
  });
  const port = await listen(server);
  try {
    const t = nodeTransport();
    const r = await httpSend(t, { url: `http://127.0.0.1:${port}/redir` });
    assert.equal(responseText(r), 'olá');
    const nf = await httpSend(t, { url: `http://127.0.0.1:${port}/nope` });
    assert.equal(nf.status, 404);
    await assert.rejects(() => httpSend(t, { url: `http://127.0.0.1:${port}/slow`, timeoutMs: 30 }), /HTTP|timeout/i);
  } finally { await closeServer(server); }
});
