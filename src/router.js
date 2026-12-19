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
import { memorySettings, slackChannelsInUse } from './settings.js';
import {
  SETUP_ID, loadingView, errorView, setupView, parseSetup, validateSetup, describeRouting,
} from './setup-modal.js';
import { memoryCommentState, resetCommentState } from './comments.js';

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

const botIds = new WeakMap(); // one bot per workspace in hosted mode
async function botUserId(slack) {
  if (!botIds.has(slack)) {
    try { botIds.set(slack, (await slack.auth.test()).user_id); } catch { return null; /* dedupe just won't apply */ }
  }
  return botIds.get(slack);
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
  settings = memorySettings(), commentState = memoryCommentState(),
  // Hosted mode adds commands (/buffer connect, clients…) and forms of its own.
  extensions = null,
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
    if (extensions?.bufferCommand) {
      const handled = await extensions.bufferCommand({ text: params.get('text') || '', params, config, say, quickCheck });
      if (handled) return handled;
    }
    const cmd = parseBufferCommand(params.get('text'), config);

    if (cmd.mode === 'help') return json({ response_type: 'ephemeral', text: BUFFER_HELP });

    if (cmd.mode === 'setup') {
      if (!(await quickCheck(userId, config)).ok) return json({ response_type: 'ephemeral', text: NOT_ALLOWED });
      let opened;
      try {
        opened = await slack.views.open({ trigger_id: params.get('trigger_id'), view: loadingView() });
      } catch (e) {
        log.error(e);
        return json({ response_type: 'ephemeral', text: `:x: Couldn't open setup. ${e.data?.error || e.message}` });
      }
      return {
        ...ok(),
        background: async () => {
          const viewId = opened.view?.id;
          try {
            const [current, bufferChannels] = await Promise.all([settings.get(), getBuffer().listChannels()]);
            await slack.views.update({ view_id: viewId, hash: opened.view?.hash, view: setupView({ settings: current, bufferChannels }) });
          } catch (e) {
            log.error(e);
            try { await slack.views.update({ view_id: viewId, view: errorView(`Couldn't load your Buffer channels. ${e.message}`) }); } catch { /* closed */ }
          }
        },
      };
    }

    if (cmd.mode === 'comments') {
      return {
        ...ok(),
        background: async () => {
          try {
            if (!(await guard.check(userId, config)).ok) { await say(NOT_ALLOWED); return; }
            const current = await settings.get();
            if (cmd.action === 'status') {
              let bufferChannels = [];
              try { bufferChannels = await getBuffer().listChannels(); } catch { /* names are optional */ }
              await say(describeRouting(current, bufferChannels));
              return;
            }
            if (cmd.action === 'off') {
              current.comments.enabled = false;
              await settings.save(current);
              await say(':no_bell: Comment alerts are off. `/buffer comments here` turns them back on.');
              return;
            }
            // here
            const wasOn = current.comments.enabled;
            current.comments.enabled = true;
            current.comments.defaultChannel = channelId;
            try {
              await slack.chat.postMessage({ channel: channelId, text: ':speech_balloon: New comments on your social posts will show up in this channel.' });
            } catch (e) {
              await say(`:x: I can't post in this channel yet${e.data?.error === 'not_in_channel' || e.data?.error === 'channel_not_found' ? '. Run `/invite @Solo Kit` here first' : ` (${e.data?.error || e.message})`}, then try again.`);
              return;
            }
            await settings.save(current);
            if (!wasOn) await resetCommentState(commentState);
            await say(`:white_check_mark: Comments will show up here, starting now. Use \`/buffer setup\` to send some accounts to other channels.`);
          } catch (e) {
            log.error(e);
            await say(`:x: Couldn't change comment alerts. ${e.message}`);
          }
        },
      };
    }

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

  if (extensions?.interaction) {
    const handled = await extensions.interaction({ payload });
    if (handled) return handled;
  }

  // ---- /buffer setup: saved -------------------------------------------------
  if (payload.type === 'view_submission' && payload.view?.callback_id === SETUP_ID) {
    const previous = await settings.get();
    const next = parseSetup(payload.view, previous);
    const invalid = validateSetup(next);
    if (invalid) return json(invalid);
    const userId = payload.user?.id;
    return {
      ...ok(),
      background: async () => {
        try {
          await settings.save(next);
          const turnedOn = !previous.comments.enabled && next.comments.enabled;
          if (turnedOn) await resetCommentState(commentState);
          const problems = [];
          if (next.comments.enabled) {
            for (const ch of slackChannelsInUse(next)) {
              const changed = !slackChannelsInUse(previous).includes(ch) || turnedOn;
              if (!changed) continue;
              try {
                await slack.chat.postMessage({ channel: ch, text: ':speech_balloon: New comments on your social posts will show up in this channel.' });
              } catch (e) {
                problems.push(`<#${ch}>: ${e.data?.error === 'not_in_channel' || e.data?.error === 'channel_not_found' ? 'invite the bot there with `/invite @Solo Kit`' : e.data?.error || e.message}`);
              }
            }
          }
          let bufferChannels = [];
          try { bufferChannels = await getBuffer().listChannels(); } catch { /* names optional */ }
          const lines = [':white_check_mark: Setup saved.', describeRouting(next, bufferChannels)];
          if (problems.length) lines.push(`:warning: I couldn't post in:\n${problems.map((p) => `• ${p}`).join('\n')}`);
          if (userId) await slack.chat.postMessage({ channel: userId, text: lines.join('\n\n') });
        } catch (e) {
          log.error(e);
          if (userId) {
            try { await slack.chat.postMessage({ channel: userId, text: `:x: Couldn't save setup. ${e.message}` }); } catch { /* nowhere to say it */ }
          }
        }
      },
    };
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
