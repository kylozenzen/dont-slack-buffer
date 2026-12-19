// Front door for every Slack request. Hosted: find the workspace, load its tokens and settings,
// handle uninstalls. Self-hosted: the single workspace from env vars, exactly as before.
import { handleSlack } from './router.js';
import { verifySlackRequest } from './slack-verify.js';
import { createGuard } from './guard.js';
import { isHosted, teamIdFrom, tenantFromInstall } from './tenant.js';
import { createHostedExtensions } from './hosted.js';
import { isUninstallEvent } from './web.js';

const notInstalled = (appName) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({ response_type: 'ephemeral', text: `${appName} isn't fully installed in this workspace. Reinstall it from its home page with "Add to Slack".` }),
});

const warm = new Map();

export async function handleSlackHttp({
  rawBody, headers, env, origin, now = Date.now(), fetchImpl = globalThis.fetch,
  // self-hosted pieces
  single = null, // () => ({ slack, getConfig, getBuffer })
  // shared pieces
  openStores, installations = null, deleteTeamData = null, log = console,
  makeSlack = undefined, // tests pass a fake Slack client
}) {
  if (!isHosted(env)) {
    const { slack, getConfig, getBuffer, guard } = single();
    const stores = openStores(null);
    return { ...(await handleSlack({ rawBody, headers, env, getConfig, getBuffer, slack, fetchImpl, now, log, guard: guard || createGuard(slack), ...stores })), teamId: null };
  }

  // Signature first, so nobody can make us look things up for free.
  const isChallenge = rawBody.includes('"url_verification"');
  if (!isChallenge && !verifySlackRequest({
    signingSecret: env.SLACK_SIGNING_SECRET, rawBody,
    timestamp: headers['x-slack-request-timestamp'], signature: headers['x-slack-signature'], now,
  })) {
    return { status: 401, body: 'Not from Slack', contentType: 'text/plain' };
  }

  if (!isChallenge && rawBody.trimStart().startsWith('{')) {
    let body = null;
    try { body = JSON.parse(rawBody); } catch { /* router answers */ }
    if (body && isUninstallEvent(body)) {
      const teamId = body.team_id;
      return {
        status: 200, body: '', contentType: 'text/plain',
        background: async () => {
          try { await deleteTeamData(teamId, installations); log.log?.(`uninstalled: ${teamId}`); } catch (e) { log.error?.('uninstall cleanup failed', e); }
        },
      };
    }
  }

  const teamId = teamIdFrom(rawBody);
  const inst = teamId ? await installations.get(teamId) : null;

  if (!inst) {
    // The challenge Slack sends when you save the request URL has no workspace attached.
    if (isChallenge) return handleSlack({ rawBody, headers, env, getConfig: () => { throw new Error('none'); }, getBuffer: () => null, slack: null, now, log });
    log.error?.(`no install for team ${teamId}`);
    return notInstalled(env.APP_NAME || 'This bot');
  }

  const tenant = tenantFromInstall(inst, { installations, env, fetchImpl, ...(makeSlack ? { makeSlack } : {}) });
  // Reuse the Slack client + member cache while this function instance stays warm.
  const cached = warm.get(teamId);
  if (cached && cached.token === inst.botToken) tenant.slack = cached.slack;
  else warm.set(teamId, { token: inst.botToken, slack: tenant.slack, guard: createGuard(tenant.slack) });
  const guard = warm.get(teamId).guard;
  const stores = openStores(teamId);
  const result = await handleSlack({
    rawBody,
    headers,
    env: { ...env, SLACK_BOT_TOKEN: inst.botToken },
    getConfig: tenant.getConfig,
    getBuffer: tenant.getBuffer,
    slack: tenant.slack,
    fetchImpl,
    now,
    log,
    guard,
    ...stores,
    extensions: createHostedExtensions({ tenant, installations, origin, env, log }),
  });
  return { ...result, teamId };
}
