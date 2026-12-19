// 📌 reaction → Buffer idea, no form. Uses the message's own text and files.
import { clientForSlackChannel } from './config.js';
import { slackToPlain, suggestTitle, fileProblem, runCatch, receiptText } from './catcher.js';

export const DONE_EMOJI = 'white_check_mark';
const FAIL_EMOJI = 'x';

// Should this event trigger a save? Returns a reason string if not.
export function skipReason(event, config) {
  if (event?.type !== 'reaction_added') return 'not a reaction';
  if (event.item?.type !== 'message') return 'not on a message';
  const name = String(event.reaction || '').split('::')[0]; // drop skin tone
  if (name !== config.reaction) return 'different emoji';
  if (config.allowedUsers.length && !config.allowedUsers.includes(event.user)) return 'user not allowed';
  return null;
}

// Finds the message the reaction was added to (top-level or in a thread).
export async function fetchMessage(slack, channel, ts) {
  const hist = await slack.conversations.history({ channel, latest: ts, oldest: ts, inclusive: true, limit: 1 });
  const top = (hist.messages || []).find((m) => m.ts === ts);
  if (top) return top;
  const replies = await slack.conversations.replies({ channel, ts, latest: ts, oldest: ts, inclusive: true, limit: 1 });
  return (replies.messages || []).find((m) => m.ts === ts) || null;
}

// True if this bot already marked the message ✅ (a second 📌, or Slack retrying the event).
export function alreadySaved(message, botUserId) {
  return (message.reactions || []).some(
    (r) => r.name === DONE_EMOJI && botUserId && (r.users || []).includes(botUserId),
  );
}

async function tell(slack, channel, user, text, threadTs) {
  try {
    await slack.chat.postEphemeral({ channel, user, text, thread_ts: threadTs });
  } catch {
    try { await slack.chat.postMessage({ channel: user, text }); } catch { /* nowhere to say it */ }
  }
}

async function react(slack, channel, ts, name) {
  try { await slack.reactions.add({ channel, timestamp: ts, name }); } catch { /* already there, or no access */ }
}

export async function handleReaction({ event, botUserId, config, buffer, slack, botToken, fetchImpl, lookupNames = async () => ({}) }) {
  const channel = event.item.channel;
  const ts = event.item.ts;

  let message;
  try {
    message = await fetchMessage(slack, channel, ts);
  } catch (e) {
    const limited = e.code === 'slack_webapi_rate_limited_error' || e.data?.error === 'ratelimited';
    await tell(slack, channel, event.user, limited
      ? ":hourglass: Slack only lets this bot read about one message a minute in your workspace. Give it a minute, then remove and re-add the reaction."
      : `:x: I can't read that channel yet. Run \`/invite @Solo Kit\` there, then react again. (${e.data?.error || e.message})`);
    return { status: 'no-access' };
  }
  if (!message) {
    await tell(slack, channel, event.user, ":x: I couldn't find that message. Try ⋯ → Send to Buffer instead.");
    return { status: 'not-found' };
  }
  if (alreadySaved(message, botUserId)) return { status: 'duplicate' };

  const clientKey = clientForSlackChannel(config, channel) || config.defaultClient;
  if (!clientKey) {
    await tell(slack, channel, event.user, ":thinking_face: This channel isn't linked to a client yet. Add its ID to a client's `slackChannels` in clients.json, set a `defaultClient`, or use ⋯ → Send to Buffer to pick one.", message.thread_ts);
    return { status: 'no-client' };
  }

  const plain = slackToPlain(message.text || '', await lookupNames(message.text || ''));
  const files = (message.files || []).filter((f) => !fileProblem(f));
  const sub = {
    clientKey,
    title: suggestTitle(plain),
    text: plain,
    fileIds: files.map((f) => f.id),
    date: null,
    services: [],
    metadata: { channelId: channel, messageTs: ts },
  };

  try {
    const result = await runCatch({ sub, config, buffer, slack, botToken, fetchImpl });
    await react(slack, channel, ts, DONE_EMOJI);
    const skipped = (message.files || []).filter((f) => fileProblem(f));
    for (const f of skipped) result.failures.push(`${f.name || 'a file'}: ${fileProblem(f)}`);
    await tell(slack, channel, event.user, receiptText(result), message.thread_ts);
    return { status: 'saved', result };
  } catch (e) {
    await react(slack, channel, ts, FAIL_EMOJI);
    await tell(slack, channel, event.user, `:x: Couldn't save that to Buffer. ${e.message}`, message.thread_ts);
    return { status: 'failed', error: e.message };
  }
}
