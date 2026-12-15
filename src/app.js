import bolt from '@slack/bolt';
import { loadClients, requireEnv } from './config.js';
import { createBufferClient } from './buffer.js';
import {
  SHORTCUT_ID, MODAL_ID, buildModal, parseSubmission, validateSubmission, runCatch, receiptText,
} from './catcher.js';
import { handleRetainer } from './retainer.js';

const { App, LogLevel } = bolt;

requireEnv(['SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN', 'BUFFER_API_KEY', 'BUFFER_ORG_ID']);
const config = loadClients();
const buffer = createBufferClient({
  apiKey: process.env.BUFFER_API_KEY,
  organizationId: process.env.BUFFER_ORG_ID,
});

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  appToken: process.env.SLACK_APP_TOKEN,
  socketMode: true,
  logLevel: process.env.DEBUG ? LogLevel.DEBUG : LogLevel.INFO,
});

// Best-effort @name lookup so mentions read as names in Buffer, not IDs.
async function namesFor(client, text) {
  const ids = [...new Set([...(text || '').matchAll(/<@([A-Z0-9]+)>/g)].map((m) => m[1]))].slice(0, 10);
  const names = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const { user } = await client.users.info({ user: id });
      names[id] = user.profile?.display_name || user.real_name || user.name;
    } catch { /* leave it as @someone */ }
  }));
  return names;
}

// Tells the person how it went: ephemeral in the channel, or a DM if that fails.
async function reply(client, { responseUrl, userId }, text) {
  if (responseUrl) {
    try {
      const res = await fetch(responseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text }),
      });
      if (res.ok) return;
    } catch { /* fall through to DM */ }
  }
  await client.chat.postMessage({ channel: userId, text });
}

// ---- Asset Catcher --------------------------------------------------------
app.shortcut(SHORTCUT_ID, async ({ ack, shortcut, client, logger }) => {
  await ack();
  try {
    const userNames = await namesFor(client, shortcut.message?.text);
    const view = buildModal({
      config,
      slackChannelId: shortcut.channel.id,
      message: shortcut.message,
      userNames,
      metadata: {
        channelId: shortcut.channel.id,
        messageTs: shortcut.message_ts || shortcut.message?.ts,
        responseUrl: shortcut.response_url,
        userId: shortcut.user.id,
      },
    });
    await client.views.open({ trigger_id: shortcut.trigger_id, view });
  } catch (e) {
    logger.error(e);
  }
});

app.view(MODAL_ID, async ({ ack, view, body, client, logger }) => {
  const sub = parseSubmission(view);
  const invalid = validateSubmission(sub);
  if (invalid) {
    await ack(invalid);
    return;
  }
  await ack();
  const who = { responseUrl: sub.metadata.responseUrl, userId: sub.metadata.userId || body.user.id };
  try {
    const result = await runCatch({
      sub, config, buffer, slack: client, botToken: process.env.SLACK_BOT_TOKEN,
    });
    await reply(client, who, receiptText(result));
  } catch (e) {
    logger.error(e);
    await reply(client, who, `:x: Couldn't save that to Buffer. ${e.message}`);
  }
});

// ---- Retainer Tracker -----------------------------------------------------
app.command('/retainer', async ({ ack, command, respond, logger }) => {
  await ack();
  try {
    await respond(await handleRetainer({ text: command.text, config, buffer }));
  } catch (e) {
    logger.error(e);
    await respond({ response_type: 'ephemeral', text: `:x: Couldn't reach Buffer. ${e.message}` });
  }
});

await app.start();
console.log(`⚡ Running with ${Object.keys(config.clients).length} client(s). Time zone: ${config.timezone}.`);
