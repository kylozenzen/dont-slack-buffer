// Turns one Slack HTTP request into (a) the immediate reply Slack needs within 3 seconds
// and (b) optional follow-up work that runs after that reply (Netlify's context.waitUntil).
import { verifySlackRequest } from './slack-verify.js';
import {
  SHORTCUT_ID, MODAL_ID, buildModal, parseSubmission, validateSubmission, runCatch, receiptText,
} from './catcher.js';
import { handleRetainer } from './retainer.js';
import { skipReason, handleReaction } from './reactions.js';

const ok = (body = '', contentType = 'text/plain') => ({ status: 200, body, contentType });
const json = (obj) => ok(JSON.stringify(obj), 'application/json');

function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}

// Looks up names for <@U123> mentions, but never holds up the 3-second window for long.
async function namesFor(slack, text) {
  const ids = [...new Set([...(text || '').matchAll(/<@([A-Z0-9]+)>/g)].map((m) => m[1]))].slice(0, 5);
  const names = {};
  const lookups = Promise.all(ids.map(async (id) => {
    try {
      const { user } = await slack.users.info({ user: id });
      names[id] = user.profile?.display_name || user.real_name || user.name;
    } catch { /* stays @someone */ }
  }));
  await withTimeout(lookups, 700, null);
  return names;
}

// Ephemeral note back where the person was, or a DM if that doesn't work.
export async function reply({ slack, fetchImpl, responseUrl, userId, text, blocks }) {
  if (responseUrl) {
    try {
      const res = await fetchImpl(responseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text, blocks }),
      });
      if (res.ok) return;
    } catch { /* fall through */ }
  }
  if (userId) await slack.chat.postMessage({ channel: userId, text, blocks });
}

export async function handleSlack({
  rawBody, headers, env, getConfig, getBuffer, slack, fetchImpl = globalThis.fetch, now = Date.now(), log = console,
}) {
  const verified = verifySlackRequest({
    signingSecret: env.SLACK_SIGNING_SECRET,
    rawBody,
    timestamp: headers['x-slack-request-timestamp'],
    signature: headers['x-slack-signature'],
    now,
  });
  if (!verified) return { status: 401, body: 'Not from Slack', contentType: 'text/plain' };

  // ---- Events API (JSON body): URL check + 📌 reactions -----------------------
  if (rawBody.trimStart().startsWith('{')) {
    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: 'Bad JSON', contentType: 'text/plain' };
    }
    if (body.type === 'url_verification') return json({ challenge: body.challenge });
    // Slack resends an event if we were slow; the first delivery is already being handled.
    if (headers['x-slack-retry-num']) return ok();
    if (body.type !== 'event_callback') return ok();
    const config = getConfig();
    const reason = skipReason(body.event, config);
    if (reason) return ok();
    return {
      ...ok(),
      background: async () => {
        try {
          await handleReaction({
            event: body.event,
            botUserId: body.authorizations?.[0]?.user_id,
            config,
            buffer: getBuffer(),
            slack,
            botToken: env.SLACK_BOT_TOKEN,
            fetchImpl,
            lookupNames: (text) => namesFor(slack, text),
          });
        } catch (e) {
          log.error(e);
        }
      },
    };
  }

  const params = new URLSearchParams(rawBody);
  if (params.get('ssl_check')) return ok();

  // ---- /retainer --------------------------------------------------------
  if (params.get('command') === '/retainer') {
    const responseUrl = params.get('response_url');
    const userId = params.get('user_id');
    const text = params.get('text') || '';
    return {
      ...ok(),
      background: async () => {
        try {
          const body = await handleRetainer({ text, config: getConfig(), buffer: getBuffer() });
          await reply({ slack, fetchImpl, responseUrl, userId, text: body.text, blocks: body.blocks });
        } catch (e) {
          log.error(e);
          await reply({ slack, fetchImpl, responseUrl, userId, text: `:x: Couldn't reach Buffer. ${e.message}` });
        }
      },
    };
  }

  if (!params.has('payload')) return ok();
  let payload;
  try {
    payload = JSON.parse(params.get('payload'));
  } catch {
    return { status: 400, body: 'Bad payload', contentType: 'text/plain' };
  }

  // ---- Send to Buffer: open the form ---------------------------------------
  if (payload.type === 'message_action' && payload.callback_id === SHORTCUT_ID) {
    try {
      const config = getConfig();
      const userNames = await namesFor(slack, payload.message?.text);
      const view = buildModal({
        config,
        slackChannelId: payload.channel.id,
        message: payload.message,
        userNames,
        metadata: {
          channelId: payload.channel.id,
          messageTs: payload.message_ts || payload.message?.ts,
          responseUrl: payload.response_url,
          userId: payload.user.id,
        },
      });
      await slack.views.open({ trigger_id: payload.trigger_id, view });
      return ok();
    } catch (e) {
      log.error(e);
      return {
        ...ok(),
        background: () => reply({
          slack, fetchImpl, responseUrl: payload.response_url, userId: payload.user?.id,
          text: `:x: Couldn't open Send to Buffer. ${e.message}`,
        }),
      };
    }
  }

  // ---- Send to Buffer: form submitted ----------------------------------------
  if (payload.type === 'view_submission' && payload.view?.callback_id === MODAL_ID) {
    const sub = parseSubmission(payload.view);
    const invalid = validateSubmission(sub);
    if (invalid) return json(invalid);
    const who = { responseUrl: sub.metadata.responseUrl, userId: sub.metadata.userId || payload.user?.id };
    return {
      ...ok(),
      background: async () => {
        try {
          const result = await runCatch({
            sub, config: getConfig(), buffer: getBuffer(), slack, botToken: env.SLACK_BOT_TOKEN, fetchImpl,
          });
          await reply({ slack, fetchImpl, ...who, text: receiptText(result) });
        } catch (e) {
          log.error(e);
          await reply({ slack, fetchImpl, ...who, text: `:x: Couldn't save that to Buffer. ${e.message}` });
        }
      },
    };
  }

  return ok();
}
