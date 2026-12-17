// Comment checker: finds new comments on your social posts through Buffer and posts them in Slack.
// Runs every few minutes (netlify/functions/comments-check.mjs). Read-only for now.
import { routeFor } from './settings.js';
import { serviceName } from './setup-modal.js';

const STATE_KEY = 'comments-state-v1';
const OVERLAP_MS = 6 * 60 * 60 * 1000; // re-scan the last 6 hours; `seen` stops repeats
const MAX_SEEN = 1500;
const MAX_CARDS = 500;
export const MAX_POSTS_PER_RUN = 15; // more than this → one summary line instead of a flood

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function createCommentState(store) {
  return {
    async get() {
      try {
        const v = await store.get(STATE_KEY, { type: 'json' });
        return { startedAt: v?.startedAt || null, since: v?.since || null, seen: v?.seen || [], cards: v?.cards || {} };
      } catch {
        return { startedAt: null, since: null, seen: [], cards: {} };
      }
    },
    async save(state) {
      const seen = state.seen.slice(-MAX_SEEN);
      const cardIds = Object.keys(state.cards).slice(-MAX_CARDS);
      const cards = Object.fromEntries(cardIds.map((id) => [id, state.cards[id]]));
      await store.setJSON(STATE_KEY, { startedAt: state.startedAt, since: state.since, seen, cards });
    },
  };
}

export function memoryCommentState(initial) {
  let v = { startedAt: null, since: null, seen: [], cards: {}, ...initial };
  return {
    async get() { return structuredClone(v); },
    async save(s) { v = structuredClone(s); },
  };
}

// One Slack card for one comment.
export function commentCard(comment, { postText, now = Date.now() } = {}) {
  const who = comment.author?.username ? `@${comment.author.username}` : 'Someone';
  const named = comment.author?.name && comment.author.name !== comment.author.username ? ` (${esc(comment.author.name)})` : '';
  const network = serviceName(comment.serviceType);
  const kind = comment.parentId ? 'replied in a thread' : 'commented';
  const body = comment.text ? clip(comment.text, 1500) : '_(photo or media only)_';
  const when = comment.publishedAt ? Math.floor(new Date(comment.publishedAt).getTime() / 1000) : Math.floor(now / 1000);

  const blocks = [
    { type: 'section', text: { type: 'mrkdwn', text: `:speech_balloon: *${esc(who)}*${named} ${kind} on *${esc(network)}*\n>${esc(body).replace(/\n/g, '\n>')}` } },
  ];
  const context = [];
  if (postText) context.push(`On your post: “${esc(clip(postText, 90))}”`);
  context.push(`<!date^${when}^{date_short_pretty} at {time}|${new Date(when * 1000).toISOString()}>`);
  if (comment.publicUrl) context.push(`<${comment.publicUrl}|View on ${esc(network)}>`);
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: context.join(' · ') }] });

  const suggestion = comment.suggestions?.find((s) => s?.text)?.text;
  if (suggestion) {
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: `:bulb: Buffer suggests: “${esc(clip(suggestion, 200))}”` }] });
  }

  return {
    text: `${who} ${kind} on ${network}: ${clip(comment.text || '(media)', 140)}`,
    blocks,
    unfurl_links: false,
    unfurl_media: false,
  };
}

// Call when alerts are switched on: only comments from this moment on get posted.
export async function resetCommentState(state, now = Date.now()) {
  const st = await state.get();
  const iso = new Date(now).toISOString();
  await state.save({ ...st, startedAt: iso, since: iso });
}

// The whole check. Returns a summary for logs and tests.
export async function checkComments({ buffer, slack, settings, state, now = Date.now(), deadline = Date.now() + 22_000, log = console }) {
  const s = await settings.get();
  if (!s.comments.enabled) return { status: 'off', posted: 0 };

  const st = await state.get();
  // First run after turning alerts on: start from now, so old comments don't flood Slack.
  if (!st.startedAt || !st.since) {
    await resetCommentState(state, now);
    return { status: 'started', posted: 0 };
  }

  const from = new Date(Math.min(new Date(st.since).getTime(), now) - OVERLAP_MS).toISOString();
  const comments = await buffer.listComments({ since: from, deadline });
  const seen = new Set(st.seen);
  const startMs = new Date(st.startedAt).getTime();

  const fresh = comments
    .filter((c) => !seen.has(c.id))
    .filter((c) => !c.isOwnEngagement) // your own replies
    .filter((c) => !c.publishedAt || new Date(c.publishedAt).getTime() >= startMs) // nothing from before alerts were on
    .sort((a, b) => new Date(a.publishedAt || 0) - new Date(b.publishedAt || 0)); // oldest first

  const postTexts = new Map();
  let posted = 0;
  let skipped = 0;
  const errors = [];
  const overflow = {}; // slack channel → count beyond the per-run cap

  for (const c of fresh) {
    seen.add(c.id); // even if we can't post it, don't retry forever
    const target = routeFor(s, c.channelId);
    if (!target) { skipped++; continue; }
    if (posted >= MAX_POSTS_PER_RUN || deadline - Date.now() < 3000) {
      overflow[target] = (overflow[target] || 0) + 1;
      continue;
    }
    let postText = '';
    if (c.postId) {
      if (!postTexts.has(c.postId)) {
        try { postTexts.set(c.postId, await buffer.postText(c.postId)); } catch { postTexts.set(c.postId, ''); }
      }
      postText = postTexts.get(c.postId);
    }
    try {
      const res = await slack.chat.postMessage({ channel: target, ...commentCard(c, { postText, now }) });
      st.cards[c.id] = { channel: target, ts: res.ts, status: c.status };
      posted++;
    } catch (e) {
      errors.push(`${target}: ${e.data?.error || e.message}`);
      log.error?.('comment card failed', e);
    }
  }

  for (const [target, n] of Object.entries(overflow)) {
    try {
      await slack.chat.postMessage({
        channel: target,
        text: `:speech_balloon: ${n} more new comment${n === 1 ? '' : 's'}. Open Buffer's Community tab to see ${n === 1 ? 'it' : 'them'} all.`,
      });
    } catch { /* already logged above if the channel is unreachable */ }
  }

  st.seen = [...seen];
  st.since = new Date(now).toISOString();
  await state.save(st);
  return { status: 'checked', found: comments.length, posted, skipped, overflow: Object.values(overflow).reduce((a, b) => a + b, 0), errors };
}
