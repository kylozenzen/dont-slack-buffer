// Slack sends every slash command, shortcut, form submission and 📌 reaction here.
import { handleSlack } from '../../src/router.js';
import { getConfig, getBuffer, getSlack } from '../../src/runtime.js';
import { createGuard } from '../../src/guard.js';
import { openStores } from '../../src/stores.js';

let guard;

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('This is the Slack endpoint. It only takes POSTs from Slack.', { status: 200 });

  const slack = getSlack();
  guard ||= createGuard(slack);
  const { settings, commentState, eventLog, health } = openStores();
  const rawBody = await req.text();
  const result = await handleSlack({
    rawBody,
    headers: {
      'x-slack-request-timestamp': req.headers.get('x-slack-request-timestamp'),
      'x-slack-signature': req.headers.get('x-slack-signature'),
      'x-slack-retry-num': req.headers.get('x-slack-retry-num'),
    },
    env: process.env,
    getConfig,
    getBuffer,
    slack,
    guard,
    eventLog,
    settings,
    commentState,
  });

  // Answer Slack now; keep working on uploads / Buffer calls after the reply goes out.
  if (result.background) context.waitUntil(result.background());
  // A request that passed the signature check proves Slack can reach the bot (shown on the setup page).
  if (result.status !== 401 && !rawBody.includes('"url_verification"')) context.waitUntil(health.slackReached());

  return new Response(result.body, {
    status: result.status,
    headers: { 'Content-Type': result.contentType },
  });
};

export const config = { path: '/slack' };
