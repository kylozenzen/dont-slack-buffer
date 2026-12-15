import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClients } from '../src/config.js';
import { skipReason, alreadySaved, handleReaction, DONE_EMOJI } from '../src/reactions.js';
import { handleSlack } from '../src/router.js';
import { signForTest } from '../src/slack-verify.js';

const BOT = 'UBOT';
const one = validateClients({ clients: { me: { name: 'My own brand' } } });
const two = validateClients({
  clients: {
    acme: { name: 'Acme Coffee', slackChannels: ['CACME'], bufferTag: 'Acme' },
    me: { name: 'My own brand' },
  },
});

const ev = (over = {}) => ({
  type: 'reaction_added', user: 'UBEN', reaction: 'pushpin',
  item: { type: 'message', channel: 'CGEN', ts: '111.222' }, ...over,
});

test('config defaults: 📌, and the only client is the default', () => {
  assert.equal(one.reaction, 'pushpin');
  assert.equal(one.defaultClient, 'me');
  assert.equal(two.defaultClient, null);
  assert.equal(validateClients({ reaction: ':buffer:', clients: { me: { name: 'x' } } }).reaction, 'buffer');
  assert.throws(() => validateClients({ defaultClient: 'nope', clients: { me: { name: 'x' } } }), /defaultClient/);
});

test('which reactions count', () => {
  assert.equal(skipReason(ev(), one), null);
  assert.equal(skipReason(ev({ reaction: 'pushpin::skin-tone-2' }), one), null);
  assert.equal(skipReason(ev({ reaction: 'tada' }), one), 'different emoji');
  assert.equal(skipReason(ev({ item: { type: 'file' } }), one), 'not on a message');
  const locked = validateClients({ reactionUsers: ['UBEN'], clients: { me: { name: 'x' } } });
  assert.equal(skipReason(ev({ user: 'UCLIENT' }), locked), 'user not allowed');
  assert.equal(skipReason(ev(), locked), null);
});

test('already saved = this bot has put ✅ on it', () => {
  assert.equal(alreadySaved({ reactions: [{ name: DONE_EMOJI, users: [BOT] }] }, BOT), true);
  assert.equal(alreadySaved({ reactions: [{ name: DONE_EMOJI, users: ['USOMEONE'] }] }, BOT), false);
  assert.equal(alreadySaved({}, BOT), false);
});

function fakeSlack(message, { historyError } = {}) {
  const calls = { ephemeral: [], reactions: [], dms: [] };
  const slack = {
    conversations: {
      async history() { if (historyError) { const e = new Error('x'); e.data = { error: historyError }; throw e; } return { messages: message && !message.thread_ts ? [message] : [] }; },
      async replies() { return { messages: message?.thread_ts ? [message] : [] }; },
    },
    files: { async info({ file }) { return { file: (message.files || []).find((f) => f.id === file) }; } },
    chat: {
      async getPermalink() { return { permalink: 'https://x.slack.com/p111' }; },
      async postEphemeral(m) { calls.ephemeral.push(m); },
      async postMessage(m) { calls.dms.push(m); },
    },
    reactions: { async add(r) { calls.reactions.push(r.name); } },
  };
  return { slack, calls };
}

function fakeBuffer() {
  const ideas = [];
  return {
    ideas,
    async findTag(n) { return n === 'Acme' ? { id: 't', name: 'Acme', color: '#000' } : null; },
    async uploadFile({ filename }) { return { id: `a-${filename}`, status: 'ready' }; },
    async createIdea(c) { ideas.push(c); return { id: 'i1' }; },
  };
}

const okFetch = async () => ({ ok: true, headers: new Map([['content-type', 'image/png']]), async arrayBuffer() { return new ArrayBuffer(4); } });
const photoMsg = {
  ts: '111.222', text: 'Test post idea',
  files: [
    { id: 'F1', name: 'slack-buffer-test.png', mimetype: 'image/png', size: 5000, url_private_download: 'https://files.slack.com/F1' },
    { id: 'F2', name: 'notes.zip', mimetype: 'application/zip', size: 10 },
  ],
};

test('📌 on a photo saves it with the image, marks ✅ and tells only the reactor', async () => {
  const { slack, calls } = fakeSlack(photoMsg);
  const buffer = fakeBuffer();
  const r = await handleReaction({ event: ev(), botUserId: BOT, config: one, buffer, slack, botToken: 'x', fetchImpl: okFetch });
  assert.equal(r.status, 'saved');
  assert.equal(buffer.ideas[0].title, 'Test post idea');
  assert.deepEqual(buffer.ideas[0].media, [{ id: 'a-slack-buffer-test.png', type: 'image', alt: undefined }]);
  assert.match(buffer.ideas[0].text, /From Slack: https:\/\/x\.slack\.com\/p111/);
  assert.deepEqual(calls.reactions, [DONE_EMOJI]);
  assert.equal(calls.ephemeral[0].user, 'UBEN');
  assert.match(calls.ephemeral[0].text, /My own brand\* with 1 file/);
  assert.match(calls.ephemeral[0].text, /notes\.zip: not an image/);
});

test('second 📌 after ✅ does nothing', async () => {
  const { slack, calls } = fakeSlack({ ...photoMsg, reactions: [{ name: DONE_EMOJI, users: [BOT] }] });
  const buffer = fakeBuffer();
  const r = await handleReaction({ event: ev(), botUserId: BOT, config: one, buffer, slack, botToken: 'x', fetchImpl: okFetch });
  assert.equal(r.status, 'duplicate');
  assert.equal(buffer.ideas.length, 0);
  assert.equal(calls.ephemeral.length, 0);
});

test('mapped channel picks that client and tag; unmapped with several clients asks', async () => {
  const buffer = fakeBuffer();
  const a = fakeSlack(photoMsg);
  await handleReaction({ event: ev({ item: { type: 'message', channel: 'CACME', ts: '111.222' } }), botUserId: BOT, config: two, buffer, slack: a.slack, botToken: 'x', fetchImpl: okFetch });
  assert.deepEqual(buffer.ideas[0].tags, [{ id: 't', name: 'Acme', color: '#000' }]);
  const b = fakeSlack(photoMsg);
  const r = await handleReaction({ event: ev(), botUserId: BOT, config: two, buffer, slack: b.slack, botToken: 'x', fetchImpl: okFetch });
  assert.equal(r.status, 'no-client');
  assert.match(b.calls.ephemeral[0].text, /isn't linked to a client/);
});

test('thread replies are found too', async () => {
  const { slack } = fakeSlack({ ...photoMsg, thread_ts: '100.000' });
  const buffer = fakeBuffer();
  const r = await handleReaction({ event: ev(), botUserId: BOT, config: one, buffer, slack, botToken: 'x', fetchImpl: okFetch });
  assert.equal(r.status, 'saved');
});

test('bot not in channel → asks for /invite', async () => {
  const { slack, calls } = fakeSlack(photoMsg, { historyError: 'not_in_channel' });
  const r = await handleReaction({ event: ev(), botUserId: BOT, config: one, buffer: fakeBuffer(), slack, botToken: 'x', fetchImpl: okFetch });
  assert.equal(r.status, 'no-access');
  assert.match(calls.ephemeral[0].text, /\/invite @Solo Kit/);
});

test('Buffer failure marks ❌ and explains', async () => {
  const { slack, calls } = fakeSlack(photoMsg);
  const buffer = fakeBuffer();
  buffer.createIdea = async () => { throw new Error('Idea limit reached'); };
  const r = await handleReaction({ event: ev(), botUserId: BOT, config: one, buffer, slack, botToken: 'x', fetchImpl: okFetch });
  assert.equal(r.status, 'failed');
  assert.deepEqual(calls.reactions, ['x']);
  assert.match(calls.ephemeral[0].text, /Idea limit reached/);
});

// ---- through the router (signed JSON events) ----
const SECRET = 's';
const NOW = 1_800_000_000_000;
const TS = String(NOW / 1000);
const signed = (obj, extra = {}) => {
  const rawBody = JSON.stringify(obj);
  return { rawBody, headers: { 'x-slack-request-timestamp': TS, 'x-slack-signature': signForTest(SECRET, rawBody, TS), ...extra } };
};

test('router: URL verification, retries ignored, 📌 queued, other emoji ignored', async () => {
  const { slack } = fakeSlack(photoMsg);
  const buffer = fakeBuffer();
  const deps = { env: { SLACK_SIGNING_SECRET: SECRET, SLACK_BOT_TOKEN: 'x' }, getConfig: () => one, getBuffer: () => buffer, slack, fetchImpl: okFetch, now: NOW, log: { error() {} } };

  const v = await handleSlack({ ...deps, ...signed({ type: 'url_verification', challenge: 'abc' }) });
  assert.deepEqual(JSON.parse(v.body), { challenge: 'abc' });

  const cb = { type: 'event_callback', authorizations: [{ user_id: BOT }], event: ev() };
  const retry = await handleSlack({ ...deps, ...signed(cb, { 'x-slack-retry-num': '1' }) });
  assert.equal(retry.background, undefined);

  const tada = await handleSlack({ ...deps, ...signed({ ...cb, event: ev({ reaction: 'tada' }) }) });
  assert.equal(tada.background, undefined);

  const pin = await handleSlack({ ...deps, ...signed(cb) });
  assert.equal(pin.status, 200);
  await pin.background();
  assert.equal(buffer.ideas.length, 1);

  const unsigned = await handleSlack({ ...deps, rawBody: JSON.stringify(cb), headers: {} });
  assert.equal(unsigned.status, 401);
});
