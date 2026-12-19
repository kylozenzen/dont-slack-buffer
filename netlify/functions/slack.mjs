// Slack sends every slash command, shortcut, form submission, 📌 reaction and uninstall here.
import { handleSlackHttp } from '../../src/slack-entry.js';
import { getConfig, getBuffer, getSlack } from '../../src/runtime.js';
import { createGuard } from '../../src/guard.js';
import { openStores, openInstallations, deleteTeamData } from '../../src/stores.js';
import { isHosted } from '../../src/tenant.js';

let singleGuard;

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('This is the Slack endpoint. It only takes POSTs from Slack.', { status: 200 });

  const rawBody = await req.text();
  const result = await handleSlackHttp({
    rawBody,
    headers: {
      'x-slack-request-timestamp': req.headers.get('x-slack-request-timestamp'),
      'x-slack-signature': req.headers.get('x-slack-signature'),
      'x-slack-retry-num': req.headers.get('x-slack-retry-num'),
    },
    env: process.env,
    origin: new URL(req.url).origin,
    single: () => {
      const slack = getSlack();
      singleGuard ||= createGuard(slack);
      return { slack, getConfig, getBuffer, guard: singleGuard };
    },
    openStores,
    installations: isHosted() ? openInstallations() : null,
    deleteTeamData,
  });

  // Answer Slack now; keep working on uploads / Buffer calls after the reply goes out.
  if (result.background) context.waitUntil(result.background());
  // A request that passed the signature check proves Slack can reach the bot (setup page).
  if (result.status !== 401 && !rawBody.includes('"url_verification"')) {
    context.waitUntil(openStores(result.teamId || null).health.slackReached());
  }

  return new Response(result.body, { status: result.status, headers: { 'Content-Type': result.contentType } });
};

export const config = { path: '/slack' };
