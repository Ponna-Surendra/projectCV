import crypto from 'crypto';

const COOKIE_NAME = 'sf_session';
const MAX_AGE_MS = 8 * 60 * 60 * 1000;

function deriveKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encryptPayload(data, secret) {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(data);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptPayload(token, secret) {
  try {
    const parts = String(token).split('.');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const key = deriveKey(secret);
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const encrypted = Buffer.from(dataB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function serializeCookie(name, value, { maxAgeSeconds, httpOnly, sameSite, secure }) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/'];
  if (typeof maxAgeSeconds === 'number') parts.push(`Max-Age=${maxAgeSeconds}`);
  if (httpOnly) parts.push('HttpOnly');
  if (sameSite) parts.push(`SameSite=${sameSite}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function createCookieSession({ secret, secure = false, sameSite = 'Lax' }) {
  return function cookieSessionMiddleware(req, res, next) {
    const cookies = parseCookies(req.headers.cookie);
    const initialData = cookies[COOKIE_NAME] ? decryptPayload(cookies[COOKIE_NAME], secret) : null;
    const data = initialData && typeof initialData === 'object' ? initialData : {};

    let destroyed = false;
    let committedSnapshot = JSON.stringify(data);
    let headerWritten = false;

    const writeCookieHeader = (cookieHeaderValue) => {
      if (res.headersSent) return;
      const existing = res.getHeader('Set-Cookie');
      if (!existing) {
        res.setHeader('Set-Cookie', cookieHeaderValue);
      } else if (Array.isArray(existing)) {
        res.setHeader('Set-Cookie', [...existing, cookieHeaderValue]);
      } else {
        res.setHeader('Set-Cookie', [existing, cookieHeaderValue]);
      }
    };

    const syncCookie = () => {
      if (headerWritten || res.headersSent) return;
      if (destroyed) {
        headerWritten = true;
        writeCookieHeader(
          serializeCookie(COOKIE_NAME, '', {
            maxAgeSeconds: 0,
            httpOnly: true,
            sameSite,
            secure,
          })
        );
        return;
      }

      const plain = {};
      for (const [k, v] of Object.entries(sessionObj)) {
        if (k !== 'save' && k !== 'destroy' && v !== undefined) {
          plain[k] = v;
        }
      }
      const nextSnapshot = JSON.stringify(plain);
      if (nextSnapshot !== committedSnapshot) {
        committedSnapshot = nextSnapshot;
        headerWritten = true;
        if (Object.keys(plain).length === 0) {
          writeCookieHeader(
            serializeCookie(COOKIE_NAME, '', {
              maxAgeSeconds: 0,
              httpOnly: true,
              sameSite,
              secure,
            })
          );
        } else {
          const encrypted = encryptPayload(plain, secret);
          writeCookieHeader(
            serializeCookie(COOKIE_NAME, encrypted, {
              maxAgeSeconds: Math.floor(MAX_AGE_MS / 1000),
              httpOnly: true,
              sameSite,
              secure,
            })
          );
        }
      }
    };

    const sessionObj = { ...data };
    Object.defineProperty(sessionObj, 'save', {
      enumerable: false,
      value(cb) {
        destroyed = false;
        headerWritten = false;
        syncCookie();
        if (cb) cb(null);
      },
    });
    Object.defineProperty(sessionObj, 'destroy', {
      enumerable: false,
      value(cb) {
        destroyed = true;
        headerWritten = false;
        for (const key of Object.keys(sessionObj)) {
          delete sessionObj[key];
        }
        syncCookie();
        if (cb) cb(null);
      },
    });

    req.session = sessionObj;

    const origWriteHead = res.writeHead;
    res.writeHead = function patchedWriteHead(...args) {
      syncCookie();
      return origWriteHead.apply(this, args);
    };

    const origEnd = res.end;
    res.end = function patchedEnd(...args) {
      syncCookie();
      return origEnd.apply(this, args);
    };

    next();
  };
}
