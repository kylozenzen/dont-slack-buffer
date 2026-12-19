// "Add to Slack": the install link, the callback that saves the workspace, and the welcome DM.
import { BOT_SCOPES } from './manifest.js';
import { defaultClients, slackFor } from './tenant.js';
import { connectLink } from './hosted.js';

export function slackInstallUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ client_id: clientId, scope: BOT_SCOPES.join(','), redirect_uri: redirectUri, state });
  return `https://slack.com/oauth/v2/authorize?${q}`;
}

export async function exchangeSlackCode({ clientId, clientSecret, code, redirectUri, fetchImpl = globalThis.fetch }) {
  const res = await fetchImpl('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }).toString(),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(`Slack said: ${body.error || res.status}`);
  if (body.is_enterprise_install) throw new Error('Org-wide (Enterprise Grid) installs aren’t supported yet. Install it to a single workspace.');
  if (!body.access_token || !body.team?.id) throw new Error('Slack didn’t send back a bot token.');
  return body;
}

// Saves (or refreshes) the workspace record. A reinstall keeps the Buffer connection and clients.
export async function saveSlackInstall({ oauth, installations, slack = slackFor(oauth.access_token), now = Date.now() }) {
  const teamId = oauth.team.id;
  const existing = await installations.get(teamId);
  let timezone = existing?.timezone || null;
  if (!timezone && oauth.authed_user?.id) {
    try { timezone = (await slack.users.info({ user: oauth.authed_user.id })).user?.tz || null; } catch { /* default later */ }
  }
  const inst = {
    ...(existing || {}),
    teamId,
    teamName: oauth.team.name,
    appId: oauth.app_id,
    botToken: oauth.access_token,
    botUserId: oauth.bot_user_id,
    scopes: oauth.scope,
    installedBy: oauth.authed_user?.id || null,
    installedAt: existing?.installedAt || new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    timezone: timezone || 'America/Chicago',
    clients: existing?.clients || defaultClients({ workspaceName: oauth.team.name, timezone }),
    buffer: existing?.buffer || null,
  };
  await installations.save(inst);
  return { inst, reinstall: Boolean(existing) };
}

export async function welcome({ inst, slack, origin, env }) {
  if (!inst.installedBy) return;
  const url = connectLink({ origin, env, teamId: inst.teamId, userId: inst.installedBy });
  const connected = Boolean(inst.buffer?.accessToken);
  const steps = [
    `:wave: *I'm installed in ${inst.teamName}.*`,
    connected ? ':large_green_circle: Buffer is already connected.' : '*1.* Connect Buffer (button below).',
    `*${connected ? '1' : '2'}.* In any channel, react :pushpin: to a message or photo. It lands in Buffer Ideas. (In private channels, \`/invite\` me first.)`,
    `*${connected ? '2' : '3'}.* Try \`/buffer\` to upload files, \`/buffer your idea\` for a quick text idea, or \`/retainer\` for this month's posts.`,
    'Freelancer with clients? `/buffer client add` links a client to their Slack channel and Buffer channels.',
  ];
  const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: steps.join('\n') } }];
  if (!connected) {
    blocks.push({ type: 'actions', elements: [{ type: 'button', style: 'primary', text: { type: 'plain_text', text: 'Connect Buffer' }, url, action_id: 'open_connect' }] });
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: 'Link expired? Run `/buffer connect` for a fresh one.' }] });
  }
  try {
    await slack.chat.postMessage({ channel: inst.installedBy, text: `I'm installed in ${inst.teamName}.`, blocks });
  } catch (e) {
    console.error('welcome DM failed', e.data?.error || e.message);
  }
}
