// Live setup checks for the setup page: does each piece actually work, not just "is a value set".
import { buildManifest } from './manifest.js';

const HEALTH_KEY = 'health-v1';
const CACHE_MS = 20_000;

export const REQUIRED_SCOPES = buildManifest('https://x').oauth_config.scopes.bot;

// Remembers the last time Slack reached the bot with a valid signature
// (proves the request URL and signing secret are both right).
export function createHealthLog(store) {
  return {
    async slackReached(now = Date.now()) {
      try { await store.setJSON(HEALTH_KEY, { lastSlackAt: new Date(now).toISOString() }); } catch { /* best effort */ }
    },
    async get() {
      try { return (await store.get(HEALTH_KEY, { type: 'json' })) || {}; } catch { return {}; }
    },
  };
}
export const memoryHealthLog = () => {
  let v = {};
  return { async slackReached(now = Date.now()) { v = { lastSlackAt: new Date(now).toISOString() }; }, async get() { return v; } };
};

async function checkBuffer(env, getBuffer) {
  if (!env.BUFFER_API_KEY) return { set: false, ok: false };
  try {
    const buffer = getBuffer();
    const id = await buffer.org();
    const orgs = await buffer.listOrganizations().catch(() => []);
    return { set: true, ok: true, orgName: orgs.find((o) => o.id === id)?.name || null };
  } catch (e) {
    return { set: true, ok: false, error: e.message };
  }
}

async function checkSlack(env, slack) {
  const out = { tokenSet: Boolean(env.SLACK_BOT_TOKEN), secretSet: Boolean(env.SLACK_SIGNING_SECRET), ok: false };
  if (!out.tokenSet) return out;
  try {
    const auth = await slack.auth.test();
    out.ok = true;
    out.team = auth.team || null;
    out.botName = auth.user || null;
    const granted = auth.response_metadata?.scopes || [];
    out.scopesKnown = granted.length > 0;
    out.missingScopes = out.scopesKnown ? REQUIRED_SCOPES.filter((s) => !granted.includes(s)) : [];
    if (auth.bot_id) {
      try { out.appId = (await slack.bots.info({ bot: auth.bot_id })).bot?.app_id || null; } catch { /* links fall back to the apps list */ }
    }
  } catch (e) {
    out.error = e.data?.error === 'invalid_auth' || e.data?.error === 'not_authed'
      ? "Slack didn't accept the bot token. Copy it again from your Slack app's OAuth & Permissions page."
      : e.data?.error === 'account_inactive' || e.data?.error === 'token_revoked'
        ? 'This bot token was revoked, usually because the app was reinstalled or removed. Copy the new token from OAuth & Permissions.'
        : `Slack: ${e.data?.error || e.message}`;
  }
  return out;
}

let cache = null; // { at, value }

// Everything the setup page needs. `detailed` adds names (workspace, Buffer org).
export async function setupStatus({ env, getBuffer, slack, health, settings, version = '', detailed = false, now = Date.now(), useCache = true }) {
  let full;
  if (useCache && cache && now - cache.at < CACHE_MS) {
    full = cache.value;
  } else {
    const [buffer, slackStatus, h, s] = await Promise.all([
      checkBuffer(env, getBuffer),
      checkSlack(env, slack),
      health.get(),
      settings.get().catch(() => ({ comments: { enabled: false } })),
    ]);
    full = {
      version,
      buffer,
      slack: slackStatus,
      reaching: { lastSlackAt: h.lastSlackAt || null },
      comments: { enabled: Boolean(s.comments?.enabled) },
      checkKeySet: Boolean(env.CHECK_KEY),
    };
    cache = { at: now, value: full };
  }
  if (detailed) return full;
  // Public view: whether things work, without naming the workspace or Buffer account.
  return {
    ...full,
    buffer: { set: full.buffer.set, ok: full.buffer.ok, error: full.buffer.error ? 'Buffer rejected the key or is unreachable. Enter your check password below for details.' : undefined },
    slack: { ...full.slack, team: undefined, botName: undefined },
  };
}

export function resetStatusCache() { cache = null; }

// Which step someone is on. Steps are done in order; comments are optional.
export function stepStates(st) {
  const done = {
    buffer: st.buffer.ok,
    createApp: st.slack.tokenSet,
    connectSlack: st.slack.ok && st.slack.secretSet,
    upToDate: st.slack.ok && (st.slack.missingScopes || []).length === 0,
    reaching: Boolean(st.reaching.lastSlackAt),
    comments: st.comments.enabled,
  };
  const order = ['buffer', 'createApp', 'connectSlack', 'upToDate', 'reaching', 'comments'];
  const current = order.find((k) => !done[k]) || null;
  const required = order.filter((k) => k !== 'comments');
  return { done, current, ready: required.every((k) => done[k]), count: order.filter((k) => done[k]).length, total: order.length };
}
