// Works out which Slack workspace a request is for and builds its tools:
// its own bot token, its own Buffer sign-in, its own clients and settings.
// Self-hosted copies (no SLACK_CLIENT_ID) keep using the env-var tokens as before.
import { WebClient } from '@slack/web-api';
import { createBufferClient } from './buffer.js';
import { tokenSource } from './buffer-oauth.js';
import { validateClients } from './config.js';

export const isHosted = (env = process.env) => Boolean(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET && env.ENCRYPTION_KEY);

// Pull the workspace ID out of any Slack request body (events, commands, forms, shortcuts).
export function teamIdFrom(rawBody) {
  try {
    if (rawBody.trimStart().startsWith('{')) {
      const b = JSON.parse(rawBody);
      return b.team_id || b.authorizations?.[0]?.team_id || null;
    }
    const params = new URLSearchParams(rawBody);
    if (params.get('team_id')) return params.get('team_id');
    const payload = params.get('payload');
    if (payload) {
      const p = JSON.parse(payload);
      return p.team?.id || p.user?.team_id || p.view?.team_id || null;
    }
  } catch { /* unknown shape */ }
  return null;
}

export function defaultClients({ workspaceName, timezone }) {
  return {
    timezone: timezone || 'America/Chicago',
    reaction: 'pushpin',
    defaultClient: 'me',
    clients: { me: { name: workspaceName ? `${workspaceName}` : 'My brand', bufferChannelIds: 'all' } },
  };
}

// A Slack Web API client for one workspace. Rate limits come back as errors right away
// (instead of waiting a minute) so we can tell people what happened.
export const slackFor = (token) => new WebClient(token, { retryConfig: { retries: 1 }, rejectRateLimitedCalls: true });

export function tenantFromInstall(inst, { installations, env, fetchImpl, makeSlack = slackFor }) {
  const slack = makeSlack(inst.botToken);
  let config;
  const getConfig = () => {
    if (!config) config = validateClients(structuredClone(inst.clients || defaultClients({ workspaceName: inst.teamName })));
    return config;
  };
  let buffer;
  const getBuffer = () => {
    if (!buffer) {
      buffer = createBufferClient({
        organizationId: inst.buffer?.organizationId || null,
        getToken: inst.buffer?.accessToken
          ? tokenSource({ teamId: inst.teamId, installations, env, fetchImpl })
          : async () => { throw new Error("Buffer isn't connected yet. Run /buffer connect in Slack."); },
        ...(fetchImpl ? { fetchImpl } : {}),
      });
    }
    return buffer;
  };
  return {
    teamId: inst.teamId,
    install: inst,
    slack,
    botToken: inst.botToken,
    getConfig,
    getBuffer,
    bufferConnected: Boolean(inst.buffer?.accessToken) && inst.buffer?.status !== 'revoked',
  };
}
