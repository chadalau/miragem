// http.js - camada HTTP/Digest sobre o transporte abstrato (Electron/Android/testes).
import { bytesToBase64, base64ToBytes, utf8Decode, concatBytes } from './bytes.js';
import { parseDigestChallenge, buildDigestAuthorization, getWwwAuthenticate } from './digest.js';
import { t } from './i18n.js';

export function normalizeHeaders(h) {
  const out = {};
  if (!h) return out;
  for (const k of Object.keys(h)) {
    const v = h[k];
    out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
  }
  return out;
}

export function headerValue(headers, name) {
  const n = name.toLowerCase();
  if (!headers) return '';
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === n) {
      const v = headers[k];
      return Array.isArray(v) ? v.join(', ') : String(v ?? '');
    }
  }
  return '';
}

/** Envia uma requisicao e devolve {status, headers(minusculos), body:Uint8Array, url}. */
export async function httpSend(transport, { method = 'GET', url, headers = {}, body = undefined, timeoutMs = 15000, maxBytes = 128 * 1024 * 1024 }) {
  const bodyBytes = body == null ? undefined : (body instanceof Uint8Array ? body : new Uint8Array(body));
  const payload = {
    method: String(method).toUpperCase(),
    url,
    headers: { ...headers },
    bodyBase64: bodyBytes && bodyBytes.length ? bytesToBase64(bodyBytes) : undefined,
    timeoutMs,
    maxBytes,
  };
  let raw;
  try {
    raw = await transport.http(payload);
  } catch (e) {
    const err = new Error(t('nodeErrHttpFail', { method: payload.method, url, err: e && e.message ? e.message : e }));
    err.cause = e;
    err.kind = 'http';
    throw err;
  }
  if (!raw || typeof raw.status !== 'number') throw new Error(t('nodeErrInvalidResp'));
  return {
    status: raw.status,
    headers: normalizeHeaders(raw.headers),
    body: base64ToBytes(raw.bodyBase64 || ''),
    url: raw.url || url,
    statusText: raw.statusText || '',
  };
}

export function responseText(resp) {
  return utf8Decode(resp.body || new Uint8Array(0));
}

/**
 * Requisicao com Digest: primeiro sonda (sem body) para obter o desafio 401;
 * se o servidor nao exigir auth, devolve a resposta da sonda. Depois envia a
 * requisicao real com Authorization (e repete uma vez se o nonce expirar).
 * @returns {{response, authenticated:boolean, challenge:object|null, attempts:number}}
 */
export async function httpDigest(transport, { method = 'GET', url, headers = {}, body = undefined, username, password, timeoutMs = 15000, maxBytes = 128 * 1024 * 1024, onStep = () => {} }) {
  const methodUp = String(method).toUpperCase();
  const u = new URL(url);
  const uri = u.pathname + u.search;
  const probeBody = methodUp === 'GET' || methodUp === 'HEAD' ? undefined : new Uint8Array(0);
  onStep && onStep(t('portalLogProbe', { method: methodUp, uri }));
  const probeHeaders = { ...headers };
  for (const k of Object.keys(probeHeaders)) {
    const lk = k.toLowerCase();
    if (lk === 'content-length' || lk === 'expect' || lk === 'content-type' || lk === 'transfer-encoding') delete probeHeaders[k];
  }
  if (probeBody) probeHeaders['Content-Length'] = '0';
  let probe = await httpSend(transport, { method: methodUp, url, headers: probeHeaders, body: probeBody, timeoutMs, maxBytes: 128 * 1024 * 1024 });
  if (probe.status !== 401) {
    return { response: probe, authenticated: false, challenge: null, attempts: 1 };
  }
  let challengeHeader = getWwwAuthenticate(probe.headers);
  let challenge = parseDigestChallenge(challengeHeader);
  if (!challenge) throw new Error(t('probeErrNoDigest'));
  let attempts = 1;
  let cnonce;
  for (let nc = 1; nc <= 2; nc++) {
    const auth = buildDigestAuthorization({ username, password, method: methodUp, uri, challenge, nc, cnonce });
    if (!cnonce) cnonce = /cnonce="([^"]+)"/.exec(auth)?.[1];
    onStep && onStep(t('portalLogSending', { method: methodUp, uri, user: username, attempt: nc }));
    const resp = await httpSend(transport, {
      method: methodUp, url,
      headers: { ...headers, Authorization: auth },
      body: methodUp === 'GET' || methodUp === 'HEAD' ? undefined : body,
      timeoutMs, maxBytes,
    });
    attempts++;
    if (resp.status !== 401) return { response: resp, authenticated: true, challenge, attempts };
    const h = getWwwAuthenticate(resp.headers);
    const next = parseDigestChallenge(h);
    if (!next) return { response: resp, authenticated: false, challenge, attempts };
    challenge = next;
  }
  const last = await httpSend(transport, {
    method: methodUp, url,
    headers: { ...headers, Authorization: buildDigestAuthorization({ username, password, method: methodUp, uri, challenge, nc: 3, cnonce }) },
    body: methodUp === 'GET' || methodUp === 'HEAD' ? undefined : body,
    timeoutMs, maxBytes,
  });
  return { response: last, authenticated: last.status !== 401, challenge, attempts: attempts + 1 };
}
