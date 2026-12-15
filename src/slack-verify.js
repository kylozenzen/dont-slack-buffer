import { createHmac, timingSafeEqual } from 'node:crypto';

// Checks that a request really came from Slack (signing secret + timestamp).
export function verifySlackRequest({ signingSecret, rawBody, timestamp, signature, now = Date.now() }) {
  if (!signingSecret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 60 * 5) return false; // replay guard
  const expected = 'v0=' + createHmac('sha256', signingSecret).update(`v0:${timestamp}:${rawBody}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signForTest(signingSecret, rawBody, timestamp) {
  return 'v0=' + createHmac('sha256', signingSecret).update(`v0:${timestamp}:${rawBody}`).digest('hex');
}
