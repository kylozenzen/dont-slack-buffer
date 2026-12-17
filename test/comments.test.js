import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memorySettings, routeFor, slackChannelsInUse, createSettings } from '../src/settings.js';
import { setupView, parseSetup, validateSetup, describeRouting, SETUP_ID } from '../src/setup-modal.js';
import { checkComments, commentCard, memoryCommentState, resetCommentState, MAX_POSTS_PER_RUN, createCommentState } from '../src/comments.js';
import { createBufferClient } from '../src/buffer.js';
import { memoryStore } from '../src/event-log.js';
import { handleSlack } from '../src/router.js';
import { signForTest } from '../src/slack-verify.js';
import { validateClients } from '../src/config.js';
import { parseBufferCommand } from '../src/commands.js';

const THREADS = '69c201e6af47dacb694af2ec';
const LINKEDIN = '5b5f2ae46e8b8ba5440939cf';
const bufferChannels = [
  { id: THREADS, name: 'bensoup', displayName: null, service: 'threads', isDisconnected: false },
  { id: LINKEDIN, name: 'bencampbell8', displayName: 'Ben Campbell', service: 'linkedin', isDisconnected: false },
  { id: 'x'.repeat(24), name: 'old', service: 'bluesky', isDisconnected: true },
];

// ---- settings + routing ----------------------------------------------------
test('routing: per-account channel wins, then default, nothing when off', () => {
  const s = { comments: { enabled: true, defaultChannel: 'CGEN', byBufferChannel: { [LINKEDIN]: 'CLINKEDIN' } } };
  assert.equal(routeFor(s, LINKEDIN), 'CLINKEDIN');
  assert.equal(routeFor(s, THREADS), 'CGEN');
  assert.equal(routeFor({ comments: { ...s.comments, enabled: false } }, THREADS), null);
  assert.deepEqual(slackChannelsInUse(s), ['CGEN', 'CLINKEDIN']);
});

test('settings survive storage and bad data', async () => {
  const st = createSettings(memoryStore());
  assert.equal((await st.get()).comments.enabled, false);
  await st.save({ comments: { enabled: true, defaultChannel: 'C1', byBufferChannel: { a: 'C2' } } });
  assert.deepEqual((await st.get()).comments, { enabled: true, defaultChannel: 'C1', byBufferChannel: { a: 'C2' } });
  const broken = createSettings({ async get() { throw new Error('down'); }, async setJSON() {} });
  assert.equal((await broken.get()).comments.enabled, false);
});

// ---- setup form -------------------------------------------------------------
test('setup form: one picker per connected account, current choices filled in', () => {
  const view = setupView({ settings: { comments: { enabled: true, defaultChannel: 'CGEN', byBufferChannel: { [LINKEDIN]: 'CLI' } } }, bufferChannels });
  assert.equal(view.callback_id, SETUP_ID);
  const ids = view.blocks.map((b) => b.block_id).filter(Boolean);
  assert.ok(ids.includes(`ch_${THREADS}`) && ids.includes(`ch_${LINKEDIN}`));
  assert.ok(!ids.includes(`ch_${'x'.repeat(24)}`)); // disconnected account left out
  assert.equal(view.blocks.find((b) => b.block_id === 'default').element.initial_conversation, 'CGEN');
  assert.equal(view.blocks.find((b) => b.block_id === `ch_${LINKEDIN}`).element.initial_conversation, 'CLI');
  assert.equal(view.blocks.find((b) => b.block_id === `ch_${LINKEDIN}`).label.text, 'LinkedIn · Ben Campbell');
  assert.equal(view.blocks.find((b) => b.block_id === 'enabled').element.initial_options.length, 1);
  assert.ok(view.blocks.length <= 100);
});

const submitted = (values) => ({ state: { values } });

test('setup form: saving reads every picker; on with no channel is an error', () => {
  const next = parseSetup(submitted({
    enabled: { enabled: { selected_options: [{ value: 'on' }] } },
    default: { default: { selected_conversation: 'CGEN' } },
    [`ch_${LINKEDIN}`]: { channel: { selected_conversation: 'CLI' } },
    [`ch_${THREADS}`]: { channel: { selected_conversation: null } },
  }), { other: 1, comments: {} });
  assert.deepEqual(next.comments, { enabled: true, defaultChannel: 'CGEN', byBufferChannel: { [LINKEDIN]: 'CLI' } });
  assert.equal(next.other, 1);
  assert.equal(validateSetup(next), null);

  const empty = parseSetup(submitted({ enabled: { enabled: { selected_options: [{ value: 'on' }] } } }), {});
  assert.ok(validateSetup(empty).errors.default);
  const off = parseSetup(submitted({ enabled: { enabled: { selected_options: [] } } }), {});
  assert.equal(validateSetup(off), null);
});

test('routing summary', () => {
  assert.match(describeRouting({ comments: { enabled: false, byBufferChannel: {} } }), /off/);
  const txt = describeRouting({ comments: { enabled: true, defaultChannel: 'CGEN', byBufferChannel: { [LINKEDIN]: 'CLI' } } }, bufferChannels);
  assert.match(txt, /Default: <#CGEN>/);
  assert.match(txt, /LinkedIn · Ben Campbell → <#CLI>/);
});

test('/buffer comments parsing', () => {
  const cfg = validateClients({ clients: { me: { name: 'x' } } });
  assert.deepEqual(parseBufferCommand('setup', cfg), { mode: 'setup' });
  assert.deepEqual(parseBufferCommand('comments here', cfg), { mode: 'comments', action: 'here' });
  assert.deepEqual(parseBufferCommand('Comments OFF', cfg), { mode: 'comments', action: 'off' });
  assert.deepEqual(parseBufferCommand('comments', cfg), { mode: 'comments', action: 'status' });
  assert.equal(parseBufferCommand('comments are great', cfg).mode, 'text');
});

// ---- the card ---------------------------------------------------------------
const comment = (over = {}) => ({
  __typename: 'Comment',
  id: `e${Math.random().toString(36).slice(2)}`,
  text: 'Those pull ups are a crutch',
  status: 'unreplied',
  publishedAt: '2026-12-16T15:00:00.000Z',
  publicUrl: 'https://www.threads.com/@wiggles_winnie/post/Dg-STvBhY_y',
  channelId: THREADS,
  serviceType: 'threads',
  isOwnEngagement: false,
  parentId: null,
  author: { name: null, username: 'wiggles_winnie' },
  suggestions: [{ text: 'Ha, fair! What would you swap in?' }],
  postId: 'p1',
  ...over,
});

test('card shows who, where, what, the post, a link and Buffer\'s suggestion; escapes text', () => {
  const card = commentCard(comment({ text: 'a <b> & c' }), { postText: 'Pull-up progress week 3' });
  const json = JSON.stringify(card.blocks);
  assert.match(json, /@wiggles_winnie\*/);
  assert.match(json, /commented on \*Threads\*/);
  assert.match(json, /a &lt;b&gt; &amp; c/);
  assert.match(json, /On your post: “Pull-up progress week 3”/);
  assert.match(json, /View on Threads/);
  assert.match(json, /Buffer suggests: “Ha, fair!/);
  assert.equal(card.unfurl_links, false);
  assert.match(JSON.stringify(commentCard(comment({ parentId: 'x', text: null }))), /replied in a thread[\s\S]*media only/);
});

// ---- the checker ------------------------------------------------------------
function rig({ comments = [], settings, startedAt = '2026-12-16T12:00:00.000Z' } = {}) {
  const posted = [];
  const slack = { chat: { async postMessage(m) { posted.push(m); if (m.channel === 'CBROKEN') { const e = new Error('x'); e.data = { error: 'not_in_channel' }; throw e; } return { ts: `${posted.length}.000` }; } } };
  const calls = [];
  const buffer = {
    async listComments(args) { calls.push(args); return comments; },
    async postText(id) { return `post ${id}`; },
  };
  const s = memorySettings(settings ?? { comments: { enabled: true, defaultChannel: 'CGEN', byBufferChannel: {} } });
  const state = memoryCommentState(startedAt ? { startedAt, since: startedAt } : {});
  return { posted, slack, buffer, calls, settings: s, state };
}
const NOW = new Date('2026-12-16T16:00:00.000Z').getTime();

test('off → does nothing', async () => {
  const r = rig({ settings: { comments: { enabled: false } } });
  assert.equal((await checkComments({ ...r, now: NOW })).status, 'off');
  assert.equal(r.calls.length, 0);
});

test('first run after switching on: posts nothing, starts the clock', async () => {
  const r = rig({ comments: [comment()], startedAt: null });
  assert.equal((await checkComments({ ...r, now: NOW })).status, 'started');
  assert.equal(r.posted.length, 0);
  assert.equal((await r.state.get()).startedAt, new Date(NOW).toISOString());
});

test('posts new comments once, oldest first, skips own replies and anything from before switch-on', async () => {
  const a = comment({ id: 'a', publishedAt: '2026-12-16T15:30:00.000Z', text: 'second' });
  const b = comment({ id: 'b', publishedAt: '2026-12-16T13:00:00.000Z', text: 'first' });
  const own = comment({ id: 'own', isOwnEngagement: true });
  const old = comment({ id: 'old', publishedAt: '2026-12-16T09:00:00.000Z' });
  const r = rig({ comments: [a, own, b, old] });
  const res = await checkComments({ ...r, now: NOW });
  assert.equal(res.posted, 2);
  assert.match(r.posted[0].text, /first/);
  assert.match(r.posted[1].text, /second/);
  assert.equal(r.posted[0].channel, 'CGEN');
  assert.equal(r.calls[0].since, new Date(new Date('2026-12-16T12:00:00.000Z').getTime() - 6 * 3600e3).toISOString());
  const st = await r.state.get();
  assert.deepEqual(st.cards.b, { channel: 'CGEN', ts: '1.000', status: 'unreplied' });

  // next run: same comments come back from Buffer → nothing new
  await checkComments({ ...r, now: NOW + 300e3 });
  assert.equal(r.posted.length, 2);
});

test('routes by account; unrouted comments are skipped; a broken channel doesn\'t stop the rest', async () => {
  const r = rig({
    comments: [comment({ id: 'li', channelId: LINKEDIN, serviceType: 'linkedin' }), comment({ id: 'th' }), comment({ id: 'bs', channelId: 'BSKY' })],
    settings: { comments: { enabled: true, defaultChannel: null, byBufferChannel: { [LINKEDIN]: 'CBROKEN', [THREADS]: 'CTHREADS' } } },
  });
  const res = await checkComments({ ...r, now: NOW, log: {} });
  assert.equal(res.posted, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.errors.length, 1);
  assert.ok((await r.state.get()).seen.includes('li')); // not retried forever
});

test('a flood becomes cards plus one summary line', async () => {
  const many = Array.from({ length: MAX_POSTS_PER_RUN + 4 }, (_, i) => comment({ id: `m${i}`, publishedAt: new Date(NOW - (i + 1) * 60e3).toISOString() }));
  const r = rig({ comments: many });
  const res = await checkComments({ ...r, now: NOW });
  assert.equal(res.posted, MAX_POSTS_PER_RUN);
  assert.equal(res.overflow, 4);
  assert.match(r.posted.at(-1).text, /4 more new comments/);
});

test('turning alerts back on resets the clock', async () => {
  const state = memoryCommentState({ startedAt: '2026-01-01T00:00:00.000Z', since: '2026-01-01T00:00:00.000Z', seen: ['x'] });
  await resetCommentState(state, NOW);
  const st = await state.get();
  assert.equal(st.startedAt, new Date(NOW).toISOString());
  assert.deepEqual(st.seen, ['x']);
});

test('comment state trims itself in storage', async () => {
  const st = createCommentState(memoryStore());
  await st.save({ startedAt: 'a', since: 'b', seen: Array.from({ length: 2000 }, (_, i) => `s${i}`), cards: {} });
  assert.equal((await st.get()).seen.length, 1500);
});

// ---- Buffer queries ---------------------------------------------------------
test('Buffer comments query: org, comment type, published-from filter, pages', async () => {
  const bodies = [];
  const pages = [
    { edges: [{ node: { id: 'a' } }], pageInfo: { hasNextPage: true, endCursor: 'c1' } },
    { edges: [{ node: { id: 'b' } }], pageInfo: { hasNextPage: false, endCursor: null } },
  ];
  const fetchImpl = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, headers: new Map(), async json() { return { data: { engagementInboxByChannelIds: pages.shift() } }; } };
  };
  const b = createBufferClient({ apiKey: 'k', organizationId: 'o'.repeat(24), fetchImpl });
  const got = await b.listComments({ since: '2026-12-16T00:00:00.000Z' });
  assert.deepEqual(got.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(bodies[0].variables.input, { organizationId: 'o'.repeat(24), engagementType: 'comment', filters: { publishedAt: { from: '2026-12-16T00:00:00.000Z' } } });
  assert.equal(bodies[1].variables.after, 'c1');
  assert.match(bodies[0].query, /\.\.\. on Comment \{ postId \}/);
});

// ---- through the router -------------------------------------------------------
const SECRET = 's';
const RNOW = 1_800_000_000_000;
const TS = String(RNOW / 1000);
const form = (fields) => {
  const rawBody = new URLSearchParams(fields).toString();
  return { rawBody, headers: { 'x-slack-request-timestamp': TS, 'x-slack-signature': signForTest(SECRET, rawBody, TS) } };
};
function routerDeps() {
  const said = [];
  const opened = [];
  const updated = [];
  const posted = [];
  const slack = {
    views: {
      async open(a) { opened.push(a); return { view: { id: 'V1', hash: 'h' } }; },
      async update(a) { updated.push(a); },
    },
    chat: { async postMessage(m) { posted.push(m); if (m.channel === 'CPRIV') { const e = new Error('x'); e.data = { error: 'not_in_channel' }; throw e; } return { ts: '1' }; } },
  };
  const settings = memorySettings();
  const commentState = memoryCommentState();
  const buffer = { async listChannels() { return bufferChannels; } };
  return {
    said, opened, updated, posted, settings, commentState,
    d: {
      env: { SLACK_SIGNING_SECRET: SECRET }, getConfig: () => validateClients({ clients: { me: { name: 'x' } } }), getBuffer: () => buffer,
      slack, now: RNOW, log: { error() {} }, settings, commentState,
      fetchImpl: async (u, init) => { said.push(JSON.parse(init.body).text); return { ok: true }; },
    },
  };
}
const cmd = { command: '/buffer', response_url: 'https://hooks.slack.com/x', user_id: 'UBEN', channel_id: 'CGEN', trigger_id: 'T1' };

test('/buffer setup: opens a loading form right away, then fills in Buffer accounts', async () => {
  const h = routerDeps();
  const r = await handleSlack({ ...h.d, ...form({ ...cmd, text: 'setup' }) });
  assert.equal(h.opened[0].view.callback_id, SETUP_ID);
  await r.background();
  assert.equal(h.updated[0].view_id, 'V1');
  assert.ok(h.updated[0].view.blocks.some((b) => b.block_id === `ch_${THREADS}`));
});

test('saving setup stores it, starts the clock, test-posts new channels, DMs a summary', async () => {
  const h = routerDeps();
  const payload = {
    type: 'view_submission', user: { id: 'UBEN' },
    view: {
      callback_id: SETUP_ID,
      state: { values: {
        enabled: { enabled: { selected_options: [{ value: 'on' }] } },
        default: { default: { selected_conversation: 'CGEN' } },
        [`ch_${LINKEDIN}`]: { channel: { selected_conversation: 'CPRIV' } },
      } },
    },
  };
  const r = await handleSlack({ ...h.d, ...form({ payload: JSON.stringify(payload) }) });
  assert.equal(r.body, '');
  await r.background();
  const saved = await h.settings.get();
  assert.equal(saved.comments.enabled, true);
  assert.equal(saved.comments.byBufferChannel[LINKEDIN], 'CPRIV');
  assert.ok((await h.commentState.get()).startedAt);
  const dm = h.posted.find((m) => m.channel === 'UBEN');
  assert.match(dm.text, /Setup saved/);
  assert.match(dm.text, /<#CPRIV>: invite the bot/);
});

test('/buffer comments here turns alerts on in this channel; off turns them off', async () => {
  const h = routerDeps();
  await (await handleSlack({ ...h.d, ...form({ ...cmd, text: 'comments here' }) })).background();
  let s = await h.settings.get();
  assert.equal(s.comments.enabled, true);
  assert.equal(s.comments.defaultChannel, 'CGEN');
  assert.match(h.said.at(-1), /Comments will show up here/);

  await (await handleSlack({ ...h.d, ...form({ ...cmd, text: 'comments off' }) })).background();
  s = await h.settings.get();
  assert.equal(s.comments.enabled, false);

  await (await handleSlack({ ...h.d, ...form({ ...cmd, channel_id: 'CPRIV', text: 'comments here' }) })).background();
  assert.match(h.said.at(-1), /invite @Solo Kit/);
  assert.equal((await h.settings.get()).comments.enabled, false); // not switched on if it can't post there
});
