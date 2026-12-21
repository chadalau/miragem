// digest.js - HTTP Digest Auth (RFC 2617/7616 subset MD5 + qop=auth), em JS puro.
// O WebView/portal Roku usa Digest realm="rokudev", qop="auth", algorithm MD5.
import { md5 } from './bytes.js';
import { t } from './i18n.js';

/** Faz parse de um header WWW-Authenticate: Digest ... em objeto (chaves minusculas). */
export function parseDigestChallenge(header) {
  if (!header) return null;
  let s = String(header).trim();
  const m = /^Digest\s+/i.exec(s);
  if (!m) return null;
  s = s.slice(m[0].length);
  const out = {};
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
    if (i >= s.length) break;
    const kStart = i;
    while (i < s.length && s[i] !== '=' && !/[\s,]/.test(s[i])) i++;
    const key = s.slice(kStart, i).trim().toLowerCase();
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] !== '=') { // token sem valor: pula
      while (i < s.length && s[i] !== ',') i++;
      continue;
    }
    i++;
    while (i < s.length && /\s/.test(s[i])) i++;
    let val = '';
    if (s[i] === '"') {
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length) i++;
        val += s[i++];
      }
      if (s[i] === '"') i++;
    } else {
      const vStart = i;
      while (i < s.length && s[i] !== ',') i++;
      val = s.slice(vStart, i).trim();
    }
    if (key) out[key] = val;
  }
  return out;
}

/** Busca WWW-Authenticate em headers (objeto com qualquer caixa). */
export function getWwwAuthenticate(headers) {
  if (!headers) return '';
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === 'www-authenticate') {
      const v = headers[k];
      return Array.isArray(v) ? v.join(', ') : String(v ?? '');
    }
  }
  return '';
}

/** Hash hex MD5 de string (usado no Digest; tambem exportado para testes). */
export function hashHex(str) {
  return md5(String(str));
}

/**
 * Monta o header Authorization: Digest.
 * @param {object} p {username, password, method, uri, challenge, nc=1, cnonce}
 */
export function buildDigestAuthorization({ username, password, method = 'GET', uri, challenge, nc = 1, cnonce }) {
  const ch = typeof challenge === 'string' ? parseDigestChallenge(challenge) : challenge;
  if (!ch || !ch.nonce || !ch.realm) throw new Error(t('digestErrInvalid'));
  const realm = ch.realm;
  const nonce = ch.nonce;
  let algorithm = (ch.algorithm || 'MD5').toUpperCase();
  let qop = '';
  if (ch.qop) {
    const opts = String(ch.qop).split(',').map((x) => x.trim().toLowerCase());
    if (opts.includes('auth')) qop = 'auth';
    else if (opts.length) qop = opts[0];
  }
  const ncStr = (typeof nc === 'number' ? nc.toString(16) : String(nc)).padStart(8, '0').slice(-8);
  const cn = cnonce || randomCnonce();
  const ha1Base = `${username}:${realm}:${password}`;
  let ha1 = md5(ha1Base);
  if (algorithm === 'MD5-SESS') ha1 = md5(`${ha1}:${nonce}:${cn}`);
  const ha2 = md5(`${String(method).toUpperCase()}:${uri}`);
  let response;
  if (qop) response = md5(`${ha1}:${nonce}:${ncStr}:${cn}:${qop}:${ha2}`);
  else response = md5(`${ha1}:${nonce}:${ha2}`);

  const parts = [
    `username="${username}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${uri}"`,
    `response="${response}"`,
    `algorithm=${algorithm === 'MD5-SESS' ? 'MD5-sess' : algorithm}`,
  ];
  if (ch.opaque) parts.push(`opaque="${ch.opaque}"`);
  if (qop) parts.push(`qop=${qop}`, `nc=${ncStr}`, `cnonce="${cn}"`);
  return 'Digest ' + parts.join(', ');
}

export function randomCnonce() {
  const b = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
