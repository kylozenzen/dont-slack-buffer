// Retainer Tracker: /retainer -> delivered vs. promised posts this month, per client.
import { monthRange, elapsedFraction, shortDate } from './dates.js';

const SERVICE_LABELS = {
  instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', threads: 'Threads',
  bluesky: 'Bluesky', twitter: 'X', tiktok: 'TikTok', youtube: 'YouTube', pinterest: 'Pinterest',
  googlebusiness: 'Google Business', mastodon: 'Mastodon', substack: 'Substack', startPage: 'Start Page',
  whatsapp: 'WhatsApp',
};
export const serviceLabel = (s) => SERVICE_LABELS[s] || s || 'Unknown';

// "/retainer acme recap last" -> { clientKey: 'acme', recap: true, monthsBack: 1 }
export function parseCommand(text) {
  const words = (text || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words[0] === 'help') return { help: true };
  const out = { clientKey: null, recap: false, monthsBack: 0 };
  for (const w of words) {
    if (w === 'recap') out.recap = true;
    else if (w === 'last') out.monthsBack = 1;
    else if (!out.clientKey) out.clientKey = w;
  }
  return out;
}

// Finds the client by key, or by a unique start of its key or name ("acm" -> acme).
export function matchClient(config, typed) {
  if (!typed) return null;
  if (config.clients[typed]) return typed;
  const hits = Object.entries(config.clients).filter(
    ([key, c]) => key.startsWith(typed) || c.name.toLowerCase().startsWith(typed),
  );
  return hits.length === 1 ? hits[0][0] : null;
}

// Resolves a client's Buffer filter. Returns { tagIds, channelIds, warning }.
export async function clientFilter(client, buffer) {
  const all = client.bufferChannelIds === 'all';
  const out = { tagIds: [], channelIds: all ? [] : client.bufferChannelIds || [], all, warning: null };
  if (client.bufferTag) {
    const tag = await buffer.findTag(client.bufferTag);
    if (tag) out.tagIds = [tag.id];
    else out.warning = `No Buffer tag named "${client.bufferTag}".`;
  }
  if (!out.all && !out.tagIds.length && !out.channelIds.length) {
    out.warning = out.warning || 'No bufferTag or bufferChannelIds set for this client.';
  }
  return out;
}

export async function fetchMonth({ client, buffer, range }) {
  const filter = await clientFilter(client, buffer);
  if (!filter.all && !filter.tagIds.length && !filter.channelIds.length) return { posts: [], warning: filter.warning };
  const posts = await buffer.listPosts({
    tagIds: filter.tagIds,
    channelIds: filter.channelIds,
    statuses: ['sent', 'sending', 'scheduled', 'error'],
    dueStart: range.start.toISOString(),
    dueEnd: range.end.toISOString(),
  });
  return { posts, warning: filter.warning };
}

// Pure: turns a month of posts into the numbers the message shows.
export function summarize({ posts, target, range, now }) {
  const delivered = posts.filter((p) => p.status === 'sent' || p.status === 'sending');
  const scheduled = posts.filter((p) => p.status === 'scheduled');
  const failed = posts.filter((p) => p.status === 'error');
  const monthOver = now.getTime() > range.end.getTime();
  const fraction = elapsedFraction(range, now);
  const expectedNow = target ? Math.floor(target * fraction) : null;
  const toSchedule = target ? Math.max(0, target - delivered.length - scheduled.length) : null;

  let state;
  if (!target) state = 'no-target';
  else if (delivered.length >= target) state = 'delivered';
  else if (monthOver) state = 'short';
  else if (delivered.length + scheduled.length >= target) state = 'covered';
  // One post of slack before calling it "behind", so a single late day doesn't go red.
  else if (delivered.length >= expectedNow - 1) state = 'on-pace';
  else state = 'behind';

  return {
    delivered: delivered.length,
    scheduled: scheduled.length,
    failed: failed.length,
    target,
    expectedNow,
    toSchedule,
    behindBy: target && expectedNow !== null ? Math.max(0, expectedNow - delivered.length) : 0,
    state,
    deliveredPosts: delivered,
    failedPosts: failed,
  };
}

const STATE_LINE = {
  delivered: (s) => `:white_check_mark: Delivered (${s.delivered} of ${s.target})`,
  covered: (s) => `:large_green_circle: Covered — ${s.delivered} out, ${s.scheduled} scheduled (${s.target} promised)`,
  'on-pace': (s) => `:large_yellow_circle: On pace — ${s.delivered} of ${s.target} out, ${s.scheduled} scheduled, *${s.toSchedule} still to schedule*`,
  behind: (s) => `:red_circle: Behind — ${s.delivered} of ${s.target} out (pace says ${s.expectedNow} by now), ${s.scheduled} scheduled, *${s.toSchedule} still to schedule*`,
  short: (s) => `:red_circle: Month closed at ${s.delivered} of ${s.target}`,
  'no-target': (s) => `:bar_chart: ${s.delivered} out, ${s.scheduled} scheduled (no monthly target set)`,
};

export function statusLine(clientName, s) {
  let line = `*${clientName}* · ${STATE_LINE[s.state](s)}`;
  if (s.failed) line += ` · :warning: ${s.failed} failed`;
  return line;
}

// Blocks for "/retainer" (every client) or "/retainer acme" (one client).
export function statusBlocks({ rows, range }) {
  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: `Retainers · ${range.label}` } },
  ];
  for (const r of rows) {
    const text = r.error
      ? `*${r.name}* · :warning: ${r.error}`
      : statusLine(r.name, r.summary) + (r.warning ? `\n_${r.warning}_` : '');
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text } });
  }
  blocks.push({
    type: 'context',
    elements: [{ type: 'mrkdwn', text: 'Counts Buffer posts by client tag or channel. `/retainer <client> recap` for an invoice-ready list.' }],
  });
  return blocks;
}

// Plain text you can paste into an invoice or a client email.
export function recapText({ clientName, s, range, timeZone }) {
  const lines = [];
  lines.push(`${clientName} — ${range.label} social recap`);
  lines.push(
    s.target
      ? `Delivered ${s.delivered} of ${s.target} posts${s.scheduled ? ` (${s.scheduled} more scheduled)` : ''}.`
      : `Delivered ${s.delivered} posts${s.scheduled ? ` (${s.scheduled} more scheduled)` : ''}.`,
  );
  const byService = {};
  for (const p of s.deliveredPosts) {
    const k = serviceLabel(p.channelService);
    byService[k] = (byService[k] || 0) + 1;
  }
  const split = Object.entries(byService).map(([k, n]) => `${k} ${n}`).join(' · ');
  if (split) lines.push(split);
  lines.push('');
  for (const p of s.deliveredPosts) {
    const snippet = (p.text || '').replace(/\s+/g, ' ').trim();
    const short = snippet.length > 70 ? `${snippet.slice(0, 69)}…` : snippet;
    lines.push(`• ${shortDate(p.sentAt || p.dueAt, timeZone)} · ${serviceLabel(p.channelService)} · ${short || '(media only)'}`);
  }
  return lines.join('\n');
}

export function recapBlocks({ clientName, s, range, timeZone, warning }) {
  const text = recapText({ clientName, s, range, timeZone });
  // Slack section text caps at 3000 chars; a code block keeps it copyable.
  const chunks = [];
  for (let i = 0; i < text.length; i += 2900) chunks.push(text.slice(i, i + 2900));
  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: `${clientName} · ${range.label} recap` } },
    { type: 'section', text: { type: 'mrkdwn', text: statusLine(clientName, s) } },
    ...chunks.map((c) => ({ type: 'section', text: { type: 'mrkdwn', text: '```' + c + '```' } })),
  ];
  if (warning) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: `_${warning}_` }] });
  return { blocks, text };
}

export const HELP = [
  '*/retainer* — every client, this month',
  '*/retainer acme* — one client, this month',
  '*/retainer acme recap* — invoice-ready list of what went out',
  '*/retainer acme recap last* — same, for last month',
].join('\n');

// Handles the whole command. Returns a Slack response body (ephemeral).
export async function handleRetainer({ text, config, buffer, now = new Date() }) {
  const cmd = parseCommand(text);
  if (cmd.help) return { response_type: 'ephemeral', text: HELP };

  const range = monthRange(now, config.timezone, cmd.monthsBack);

  if (cmd.clientKey) {
    const key = matchClient(config, cmd.clientKey);
    if (!key) {
      const known = Object.keys(config.clients).join(', ');
      return { response_type: 'ephemeral', text: `I don't know a client called "${cmd.clientKey}". Try one of: ${known}` };
    }
    const client = config.clients[key];
    const { posts, warning } = await fetchMonth({ client, buffer, range });
    const s = summarize({ posts, target: client.postsPerMonth, range, now });
    if (cmd.recap) {
      const { blocks, text: fallback } = recapBlocks({ clientName: client.name, s, range, timeZone: config.timezone, warning });
      return { response_type: 'ephemeral', text: fallback, blocks };
    }
    const blocks = statusBlocks({ rows: [{ name: client.name, summary: s, warning }], range });
    return { response_type: 'ephemeral', text: statusLine(client.name, s), blocks };
  }

  if (cmd.recap) {
    return { response_type: 'ephemeral', text: 'Which client? Try `/retainer acme recap`.' };
  }

  const rows = [];
  for (const [, client] of Object.entries(config.clients)) {
    try {
      const { posts, warning } = await fetchMonth({ client, buffer, range });
      rows.push({ name: client.name, summary: summarize({ posts, target: client.postsPerMonth, range, now }), warning });
    } catch (e) {
      rows.push({ name: client.name, error: e.message });
    }
  }
  return { response_type: 'ephemeral', text: `Retainers · ${range.label}`, blocks: statusBlocks({ rows, range }) };
}
