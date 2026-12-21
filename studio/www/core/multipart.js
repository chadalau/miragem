// multipart.js - montagem de multipart/form-data (portal Roku /plugin_install).
import { asBytes, utf8Encode, concatBytes, bytesToBase64, md5, toHex } from './bytes.js';

export function makeBoundary() {
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return '----MiragemStudio' + toHex(b);
}

/**
 * buildMultipart({fields:[{name,value}], file:{field, filename, contentType, data}, boundary})
 * Retorna {body: Uint8Array, contentType, boundary, size}.
 */
export function buildMultipart({ fields = [], file = null, boundary = makeBoundary() }) {
  const parts = [];
  const CRLF = '\r\n';
  for (const f of fields) {
    parts.push(utf8Encode(
      `--${boundary}${CRLF}` +
      `Content-Disposition: form-data; name="${escapeParam(f.name)}"${CRLF}${CRLF}` +
      `${f.value}${CRLF}`
    ));
  }
  if (file) {
    const fname = escapeParam(file.filename || 'archive.zip');
    parts.push(utf8Encode(
      `--${boundary}${CRLF}` +
      `Content-Disposition: form-data; name="${escapeParam(file.field || 'archive')}"; filename="${fname}"${CRLF}` +
      `Content-Type: ${file.contentType || 'application/octet-stream'}${CRLF}${CRLF}`
    ));
    parts.push(asBytes(file.data));
    parts.push(utf8Encode(CRLF));
  }
  parts.push(utf8Encode(`--${boundary}--${CRLF}`));
  const body = concatBytes(parts);
  return {
    body,
    boundary,
    contentType: `multipart/form-data; boundary=${boundary}`,
    size: body.length,
  };
}

function escapeParam(s) {
  return String(s).replace(/[\r\n"]/g, '_');
}

/** Helper para uso no renderer: body em base64 para o transporte nativo. */
export function buildMultipartBase64(opts) {
  const mp = buildMultipart(opts);
  return {
    contentType: mp.contentType,
    boundary: mp.boundary,
    size: mp.size,
    md5: md5(mp.body),
    bodyBase64: bytesToBase64(mp.body),
  };
}
