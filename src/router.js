// Turns one Slack HTTP request into (a) the immediate reply Slack needs within 3 seconds
// and (b) optional follow-up work that runs after that reply (Netlify's context.waitUntil).
import { verifySlackRequest } from './slack-verify.js';
import {
  SHORTCUT_ID, MODAL_ID, buildModal, parseSubmission, validateSubmission, runCatch, receiptText,
} from './catcher.js';
import { handleRetainer } from './retainer.js';
import { skipReason, handleReaction } from './reactions.js';
import {
  BUFFER_HELP, parseBufferCommand, clientFor, buildUploadModal, saveTextIdea, findLastUpload,
} from './commands.js';
import { allowEveryone, NOT_ALLOWED } from './guard.js';
import { noEventLog } from './event-log.js';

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

let cachedBotUserId = null;
async function botUserId(slack) {
  if (!cachedBotUserId) {
    try { cachedBotUserId = (await slack.auth.test()).user_id; } catch { /* dedupe just won't apply */ }
  }
  return cachedBotUserId;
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
  if (userId) {
    try {
      await slack.chat.postMessage({ channel: userId, text, blocks });
    } catch { /* nowhere left to tell them */ }
  }
}

export async function handleSlack({
  rawBody, headers, env, getConfig, getBuffer, slack, fetchImpl = globalThis.fetch, now = Date.now(), log = console,
  guard = allowEveryone, eventLog = noEventLog,
}) {
  // Quick membership check for the 3-second paths; if Slack is slow, let it through.
  const quickCheck = (userId, config) => withTimeout(guard.check(userId, config), 900, { ok: true, reason: null });

  if (rawBody.includes('"url_verification"')) {
    try {
      const body = JSON.parse(rawBody);
      if (body.type === 'url_verification' && typeof body.challenge === 'string') {
        return json({ challenge: body.challenge });
      }
    } catch { /* not JSON; carry on */ }
  }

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
    if (body.type !== 'event_callback') return ok();
    const config = getConfig();
    const reason = skipReason(body.event, config);
    if (reason) return ok();
    return {
      ...ok(),
      background: async () => {
        // A resend from Slack is handled only if the first try failed or stalled.
        if (!(await eventLog.claim(body.event_id))) return;
        let okDone = true;
        try {
          const who = await guard.check(body.event.user, config);
          if (!who.ok) return; // outsiders and guests are ignored quietly
          const r = await handleReaction({
            event: body.event,
            botUserId: body.authorizations?.[0]?.user_id,
            config,
            buffer: getBuffer(),
            slack,
            botToken: env.SLACK_BOT_TOKEN,
            fetchImpl,
            lookupNames: (text) => namesFor(slack, text),
          });
          okDone = r.status !== 'failed';
        } catch (e) {
          okDone = false;
          log.error(e);
        } finally {
          await eventLog.finish(body.event_id, okDone);
        }
      },
    };
  }

  const params = new URLSearchParams(rawBody);
  if (params.get('ssl_check')) return ok();

  // ---- /buffer ----------------------------------------------------------
  if (params.get('command') === '/buffer') {
    const responseUrl = params.get('response_url');
    const userId = params.get('user_id');
    const channelId = params.get('channel_id');
    const say = (text) => reply({ slack, fetchImpl, responseUrl, userId, text });
    let config;
    try {
      config = getConfig();
    } catch (e) {
      return json({ response_type: 'ephemeral', text: `:x: ${e.message}` });
    }
    const cmd = parseBufferCommand(params.get('text'), config);

    if (cmd.mode === 'help') return json({ response_type: 'ephemeral', text: BUFFER_HELP });

    if (cmd.mode === 'form') {
      if (!(await quickCheck(userId, config)).ok) return json({ response_type: 'ephemeral', text: NOT_ALLOWED });
      try {
        const view = buildUploadModal({ config, channelId, metadata: { channelId, responseUrl, userId } });
        await slack.views.open({ trigger_id: params.get('trigger_id'), view });
        return ok();
      } catch (e) {
        log.error(e);
        return json({ response_type: 'ephemeral', text: `:x: Couldn't open the form. ${e.data?.error || e.message}` });
      }
    }

    if (cmd.mode === 'text') {
      const clientKey = clientFor(config, channelId, cmd.clientKey);
      if (!clientKey) {
        return json({
          response_type: 'ephemeral',
          text: "This channel isn't linked to a client. Start with the client's name (`/buffer acme your idea`), or run `/buffer` to pick one.",
        });
      }
      return {
        ...ok(),
        background: async () => {
          try {
            if (!(await guard.check(userId, config)).ok) { await say(NOT_ALLOWED); return; }
            await say(await saveTextIdea({ config, buffer: getBuffer(), clientKey, text: cmd.text }));
          } catch (e) {
            log.error(e);
            await say(`:x: Couldn't save that to Buffer. ${e.message}`);
          }
        },
      };
    }

    // last
    return {
      ...ok(),
      background: async () => {
        try {
          if (!(await guard.check(userId, config)).ok) { await say(NOT_ALLOWED); return; }
          let message;
          try {
            message = await findLastUpload(slack, channelId, userId);
          } catch (e) {
            await say(`:x: I can't read this channel yet. Run \`/invite @Solo Kit\` here first. (${e.data?.error || e.message})`);
            return;
          }
          if (!message) {
            await say("I couldn't find a recent file from you in this channel. Post one, then run `/buffer last` again — or just react :pushpin: to it.");
            return;
          }
          const r = await handleReaction({
            event: { type: 'reaction_added', user: userId, item: { type: 'message', channel: channelId, ts: message.ts } },
            botUserId: await botUserId(slack),
            config,
            buffer: getBuffer(),
            slack,
            botToken: env.SLACK_BOT_TOKEN,
            fetchImpl,
            lookupNames: (text) => namesFor(slack, text),
          });
          if (r.status === 'duplicate') await say(':white_check_mark: Your latest file here is already saved to Buffer.');
        } catch (e) {
          log.error(e);
          await say(`:x: Couldn't save that to Buffer. ${e.message}`);
        }
      },
    };
  }

  // ---- /retainer --------------------------------------------------------
  if (params.get('command') === '/retainer') {
    const responseUrl = params.get('response_url');
    const userId = params.get('user_id');
    const text = params.get('text') || '';
    return {
      ...ok(),
      background: async () => {
        try {
          const config = getConfig();
          if (!(await guard.check(userId, config)).ok) {
            await reply({ slack, fetchImpl, responseUrl, userId, text: NOT_ALLOWED });
            return;
          }
          const body = await handleRetainer({ text, config, buffer: getBuffer() });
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
      if (!(await quickCheck(payload.user?.id, config)).ok) {
        return {
          ...ok(),
          background: () => reply({ slack, fetchImpl, responseUrl: payload.response_url, userId: null, text: NOT_ALLOWED }),
        };
      }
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
