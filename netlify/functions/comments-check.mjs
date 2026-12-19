// Every 5 minutes: look for new comments on your social posts and post them in Slack.
// Does nothing until comment alerts are switched on with /buffer setup or /buffer comments here.
// Hosted: Buffer doesn't let app sign-ins read comments yet, so only workspaces that turned
// alerts on (none, for now) are checked. It switches on by itself once Buffer allows it.
import { checkComments } from '../../src/comments.js';
import { getBuffer, getSlack } from '../../src/runtime.js';
import { openStores, openInstallations } from '../../src/stores.js';
import { isHosted, tenantFromInstall } from '../../src/tenant.js';

async function runOne(label, { buffer, slack, settings, commentState }) {
  try {
    const result = await checkComments({ buffer, slack, settings, state: commentState });
    if (result.status !== 'off') console.log('comments check', label, JSON.stringify(result));
  } catch (e) {
    console.error('comments check failed', label, e.message);
  }
}

export default async () => {
  if (!isHosted()) {
    if (!process.env.BUFFER_API_KEY || !process.env.SLACK_BOT_TOKEN) return;
    const { settings, commentState } = openStores();
    await runOne('self-hosted', { buffer: getBuffer(), slack: getSlack(), settings, commentState });
    return;
  }
  const installations = openInstallations();
  const teamIds = await installations.listTeamIds();
  for (const teamId of teamIds) {
    const { settings, commentState } = openStores(teamId);
    if (!(await settings.get()).comments?.enabled) continue;
    const inst = await installations.get(teamId);
    if (!inst?.buffer?.accessToken) continue;
    const tenant = tenantFromInstall(inst, { installations, env: process.env });
    await runOne(teamId, { buffer: tenant.getBuffer(), slack: tenant.slack, settings, commentState });
  }
};

export const config = { schedule: '*/5 * * * *' };
