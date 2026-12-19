// Buffer sign-in (OAuth 2.0 with PKCE) and token refresh for hosted workspaces.
import { BufferError, RECONNECT } from './buffer.js';

export const AUTHORIZE_URL = 'https://auth.buffer.com/auth';
export const TOKEN_URL = 'https://auth.buffer.com/token';

// Least access this bot needs. Comments (engagements) aren't available to app clients yet.
export const BUFFER_SCOPES = [
  'account:read',
  'posts:read',
  'ideas:read',
  'ideas:write',
  'assets:read',
  'assets:write',
  'offline_access',
];

export function authorizeUrl({ clientId, redirectUri, state, challenge, scopes = BUFFER_SCOPES }) {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'consent',
  });
  return `${AUTHORIZE_URL}?${q}`;
}

async function tokenRequest(params, fetchImpl) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
  });
  let body = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !body.access_token) {
    const err = new BufferError(body.error_description || body.error || `Buffer sign-in failed (${res.status}).`);
    err.code = body.error || `http_${res.status}`;
    throw err;
  }
  return body;
}

const toTokens = (body, now) => ({
  accessToken: body.access_token,
  refreshToken: body.refresh_token || null,
  expiresAt: now + Math.max(60, Number(body.expires_in) || 3600) * 1000,
  scope: body.scope || null,
});

export async function exchangeCode({ clientId, clientSecret, code, redirectUri, verifier, fetchImpl = globalThis.fetch, now = Date.now() }) {
  const body = await tokenRequest({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  }, fetchImpl);
  return toTokens(body, now);
}

export async function refreshTokens({ clientId, clientSecret, refreshToken, fetchImpl = globalThis.fetch, now = Date.now() }) {
  const body = await tokenRequest({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  }, fetchImpl);
  return toTokens(body, now);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Returns a getToken({ refresh }) for one workspace: hands out the stored access token,
// refreshing it (one refresher at a time) when it's about to expire or Buffer rejects it.
export function tokenSource({ teamId, installations, env, fetchImpl = globalThis.fetch, wait = sleep, clock = () => Date.now() }) {
  return async function getToken({ refresh = false } = {}) {
    let inst = await installations.get(teamId);
    const b = inst?.buffer;
    if (!b?.accessToken) throw new BufferError("Buffer isn't connected yet. Run /buffer connect in Slack.");
    if (b.status === 'revoked') throw new BufferError(RECONNECT);
    if (!refresh && b.expiresAt - clock() > 120_000) return b.accessToken;
    if (!b.refreshToken) throw new BufferError(RECONNECT);

    const startedWith = b.accessToken;
    if (!(await installations.lockRefresh(teamId, clock()))) {
      // Someone else is refreshing right now: wait for their new token.
      for (let i = 0; i < 6; i++) {
        await wait(700);
        inst = await installations.get(teamId);
        if (inst?.buffer?.accessToken && inst.buffer.accessToken !== startedWith) return inst.buffer.accessToken;
      }
      throw new BufferError('Buffer is reconnecting. Try again in a moment.');
    }
    try {
      inst = await installations.get(teamId); // re-read: it may have been refreshed already
      if (inst.buffer.accessToken !== startedWith && inst.buffer.expiresAt - clock() > 120_000) return inst.buffer.accessToken;
      let fresh;
      try {
        fresh = await refreshTokens({
          clientId: env.BUFFER_CLIENT_ID,
          clientSecret: env.BUFFER_CLIENT_SECRET,
          refreshToken: inst.buffer.refreshToken,
          fetchImpl,
          now: clock(),
        });
      } catch (e) {
        if (e.code === 'invalid_grant' || e.code === 'http_400' || e.code === 'http_401') {
          await installations.update(teamId, (cur) => ({ ...cur, buffer: { ...cur.buffer, status: 'revoked' } }));
          throw new BufferError(RECONNECT);
        }
        throw e;
      }
      await installations.update(teamId, (cur) => ({
        ...cur,
        buffer: { ...cur.buffer, ...fresh, refreshToken: fresh.refreshToken || cur.buffer.refreshToken, status: 'ok' },
      }));
      return fresh.accessToken;
    } finally {
      await installations.unlockRefresh(teamId);
    }
  };
}
