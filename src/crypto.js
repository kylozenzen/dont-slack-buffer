// Encryption for stored tokens, and signed short-lived links for the install flow.
// Both use ENCRYPTION_KEY (any long random string; a key is derived from it).
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function keyFrom(secret, purpose) {
  if (!secret || String(secret).length < 16) {
    throw new Error('ENCRYPTION_KEY is missing or too short. Set a long random value (32+ characters) in Netlify.');
  }
  return createHash('sha256').update(`${purpose}:${secret}`).digest();
}

// "v1.<iv>.<tag>.<ciphertext>" (AES-256-GCM)
export function encrypt(plain, secret) {
  if (plain == null) return null;
  const key = keyFrom(secret, 'enc');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return `v1.${b64url(iv)}.${b64url(cipher.getAuthTag())}.${b64url(data)}`;
}

export function decrypt(boxed, secret) {
  if (boxed == null) return null;
  const [v, iv, tag, data] = String(boxed).split('.');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Stored token is in an unknown format.');
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret, 'enc'), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

// Signed, expiring token for links like "connect Buffer for this workspace".
export function sign(payload, secret, { ttlSeconds = 1800, now = Date.now() } = {}) {
  const body = b64url(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + ttlSeconds }));
  const mac = createHmac('sha256', keyFrom(secret, 'sign')).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verify(token, secret, { now = Date.now() } = {}) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = createHmac('sha256', keyFrom(secret, 'sign')).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!payload.exp || payload.exp * 1000 < now) return null;
  return payload;
}

export const randomId = (bytes = 24) => b64url(randomBytes(bytes));

// PKCE pair for Buffer sign-in.
export function pkcePair() {
  const verifier = randomId(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}
