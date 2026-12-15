// Slack sends every slash command, shortcut and form submission here.
import { handleSlack } from '../../src/router.js';
import { getConfig, getBuffer, getSlack } from '../../src/runtime.js';

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('This is the Slack endpoint. It only takes POSTs from Slack.', { status: 200 });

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
    slack: getSlack(),
  });

  // Answer Slack now; keep working on uploads / Buffer queries after the reply goes out.
  if (result.background) context.waitUntil(result.background());

  return new Response(result.body, {
    status: result.status,
    headers: { 'Content-Type': result.contentType },
  });
};

export const config = { path: '/slack' };
