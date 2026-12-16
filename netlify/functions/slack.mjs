// Slack sends every slash command, shortcut, form submission and 📌 reaction here.
import { getStore } from '@netlify/blobs';
import { handleSlack } from '../../src/router.js';
import { getConfig, getBuffer, getSlack } from '../../src/runtime.js';
import { createGuard } from '../../src/guard.js';
import { createEventLog, noEventLog } from '../../src/event-log.js';

let guard;
function eventLog() {
  try {
    // Netlify's built-in storage; remembers which Slack events were already handled.
    return createEventLog(getStore({ name: 'slack-events', consistency: 'strong' }));
  } catch (e) {
    console.error('Netlify Blobs unavailable; handling every delivery', e);
    return noEventLog;
  }
}

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('This is the Slack endpoint. It only takes POSTs from Slack.', { status: 200 });

  const slack = getSlack();
  guard ||= createGuard(slack);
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
    eventLog: eventLog(),
  });

  // Answer Slack now; keep working on uploads / Buffer calls after the reply goes out.
  if (result.background) context.waitUntil(result.background());

  return new Response(result.body, {
    status: result.status,
    headers: { 'Content-Type': result.contentType },
  });
};

export const config = { path: '/slack' };
