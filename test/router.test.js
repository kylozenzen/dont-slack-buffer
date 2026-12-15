import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleSlack } from '../src/router.js';
import { verifySlackRequest, signForTest } from '../src/slack-verify.js';
import { validateClients, loadClients } from '../src/config.js';
import { checkReport } from '../src/check-report.js';
import { MODAL_ID } from '../src/catcher.js';

const SECRET = 'shh';
const NOW = 1_800_000_000_000;
const TS = String(Math.floor(NOW / 1000));
const env = { SLACK_SIGNING_SECRET: SECRET, SLACK_BOT_TOKEN: 'xoxb', BUFFER_API_KEY: 'k', BUFFER_ORG_ID: 'a'.repeat(24) };
const config = validateClients({
  timezone: 'America/Chicago',
  clients: { acme: { name: 'Acme Coffee', slackChannels: ['CACME'], bufferTag: 'Acme', postsPerMonth: 4 } },
});

const signed = (rawBody, ts = TS) => ({
  rawBody,
  headers: { 'x-slack-request-timestamp': ts, 'x-slack-signature': signForTest(SECRET, rawBody, ts) },
});

function harness() {
  const posted = [];
  const opened = [];
  const ideas = [];
  const slack = {
    views: { async open(args) { opened.push(args); return { ok: true }; } },
    users: { async info() { return { user: { profile: { display_name: 'Maya' } } }; } },
    files: { async info() { return { file: { id: 'F1', name: 'a.jpg', mimetype: 'image/jpeg', size: 10, url_private_download: 'https://files.slack.com/F1' } }; } },
    chat: {
      async getPermalink() { return { permalink: 'https://x.slack.com/p1' }; },
      async postMessage(m) { posted.push({ dm: m }); },
    },
  };
  const buffer = {
    async findTag() { return { id: 'tag1', name: 'Acme', color: '#000' }; },
    async listPosts() { return [{ status: 'sent', dueAt: '2027-01-05T16:00:00Z', sentAt: '2027-01-05T16:00:00Z', channelService: 'instagram', text: 'hi' }]; },
    async uploadFile() { return { id: 'asset1', status: 'ready' }; },
    async createIdea(c) { ideas.push(c); return { id: 'idea1' }; },
  };
  const fetchImpl = async (url, init) => {
    if (url.startsWith('https://hooks.slack.com')) { posted.push({ url, body: JSON.parse(init.body) }); return { ok: true }; }
    return { ok: true, headers: new Map([['content-type', 'image/jpeg']]), async arrayBuffer() { return new ArrayBuffer(3); } };
  };
  const deps = { env, getConfig: () => config, getBuffer: () => buffer, slack, fetchImpl, now: NOW, log: { error() {} } };
  return { deps, posted, opened, ideas };
}

test('signature check accepts Slack and rejects tampering or old requests', () => {
  const body = 'a=1';
  assert.ok(verifySlackRequest({ signingSecret: SECRET, rawBody: body, timestamp: TS, signature: signForTest(SECRET, body, TS), now: NOW }));
  assert.ok(!verifySlackRequest({ signingSecret: SECRET, rawBody: 'a=2', timestamp: TS, signature: signForTest(SECRET, body, TS), now: NOW }));
  const old = String(Number(TS) - 600);
  assert.ok(!verifySlackRequest({ signingSecret: SECRET, rawBody: body, timestamp: old, signature: signForTest(SECRET, body, old), now: NOW }));
  assert.ok(!verifySlackRequest({ signingSecret: SECRET, rawBody: body, timestamp: TS, signature: 'v0=nope', now: NOW }));
});

test('unsigned requests get 401', async () => {
  const h = harness();
  const res = await handleSlack({ ...h.deps, rawBody: 'command=%2Fretainer', headers: {} });
  assert.equal(res.status, 401);
});

test('/retainer answers empty right away, then posts the status to response_url', async () => {
  const h = harness();
  const body = new URLSearchParams({ command: '/retainer', text: 'acme', response_url: 'https://hooks.slack.com/cmd', user_id: 'U1' }).toString();
  const res = await handleSlack({ ...h.deps, ...signed(body) });
  assert.equal(res.status, 200);
  assert.equal(res.body, '');
  assert.equal(h.posted.length, 0);
  await res.background();
  assert.equal(h.posted[0].url, 'https://hooks.slack.com/cmd');
  assert.equal(h.posted[0].body.response_type, 'ephemeral');
  assert.match(JSON.stringify(h.posted[0].body.blocks), /Acme Coffee/);
});

test('shortcut opens the modal before replying', async () => {
  const h = harness();
  const payload = {
    type: 'message_action', callback_id: 'send_to_buffer', trigger_id: 'T1',
    channel: { id: 'CACME' }, user: { id: 'U1' }, message_ts: '1.2', response_url: 'https://hooks.slack.com/sc',
    message: { text: 'Launch Friday <@U2>', files: [{ id: 'F1', name: 'a.jpg', mimetype: 'image/jpeg', size: 10 }] },
  };
  const res = await handleSlack({ ...h.deps, ...signed(new URLSearchParams({ payload: JSON.stringify(payload) }).toString()) });
  assert.equal(res.status, 200);
  assert.equal(res.background, undefined);
  assert.equal(h.opened[0].trigger_id, 'T1');
  assert.equal(h.opened[0].view.callback_id, MODAL_ID);
  assert.match(JSON.stringify(h.opened[0].view), /@Maya/);
});

const submission = (values) => ({
  type: 'view_submission',
  user: { id: 'U1' },
  view: {
    callback_id: MODAL_ID,
    private_metadata: JSON.stringify({ channelId: 'CACME', messageTs: '1.2', responseUrl: 'https://hooks.slack.com/sc', userId: 'U1' }),
    state: { values },
  },
});

test('invalid form comes back as field errors in the response itself', async () => {
  const h = harness();
  const p = submission({ client: { client: { selected_option: null } }, title: { title: { value: 'x' } } });
  const res = await handleSlack({ ...h.deps, ...signed(new URLSearchParams({ payload: JSON.stringify(p) }).toString()) });
  assert.equal(res.contentType, 'application/json');
  assert.deepEqual(JSON.parse(res.body), { response_action: 'errors', errors: { client: 'Pick a client.' } });
  assert.equal(res.background, undefined);
});

test('valid form closes right away, then uploads, saves the idea and sends a receipt', async () => {
  const h = harness();
  const p = submission({
    client: { client: { selected_option: { value: 'acme' } } },
    title: { title: { value: 'Latte launch' } },
    files: { files: { selected_options: [{ value: 'F1' }] } },
  });
  const res = await handleSlack({ ...h.deps, ...signed(new URLSearchParams({ payload: JSON.stringify(p) }).toString()) });
  assert.equal(res.status, 200);
  assert.equal(res.body, '');
  await res.background();
  assert.equal(h.ideas[0].title, 'Latte launch');
  assert.deepEqual(h.ideas[0].media, [{ id: 'asset1', type: 'image', alt: undefined }]);
  assert.match(h.posted[0].body.text, /Saved to Buffer Ideas for \*Acme Coffee\* with 1 file/);
});

test('receipt falls back to a DM if response_url fails', async () => {
  const h = harness();
  h.deps.fetchImpl = async (url) => {
    if (url.startsWith('https://hooks.slack.com')) return { ok: false };
    return { ok: true, headers: new Map([['content-type', 'image/jpeg']]), async arrayBuffer() { return new ArrayBuffer(3); } };
  };
  const p = submission({ client: { client: { selected_option: { value: 'acme' } } }, title: { title: { value: 'x' } } });
  const res = await handleSlack({ ...h.deps, ...signed(new URLSearchParams({ payload: JSON.stringify(p) }).toString()) });
  await res.background();
  assert.equal(h.posted[0].dm.channel, 'U1');
});

test('clients: env var wins, file is copied, bad JSON explains itself', () => {
  const file = { clients: { me: { name: 'Me' } } };
  const c = loadClients(file, undefined);
  assert.equal(c.clients.me.name, 'Me');
  assert.equal(file.clients.me.slackChannels, undefined); // original untouched
  assert.equal(loadClients(file, '{"clients":{"x":{"name":"X"}}}').clients.x.name, 'X');
  assert.throws(() => loadClients(file, '{nope'), /CLIENTS_JSON/);
});

test('check report flags missing settings without calling Buffer', async () => {
  const r = await checkReport({ env: { SLACK_BOT_TOKEN: 'x' }, getConfig: () => config, getBuffer: () => { throw new Error('should not be called'); } });
  assert.equal(r.ok, false);
  assert.match(r.text, /✗ SLACK_SIGNING_SECRET is missing/);
});

test('check report runs through clients', async () => {
  const h = harness();
  h.deps.getBuffer().listTags = async () => [{ name: 'Acme' }];
  h.deps.getBuffer().org = async () => 'a'.repeat(24);
  h.deps.getBuffer().listOrganizations = async () => [{ id: 'a'.repeat(24), name: 'Ben' }];
  const r = await checkReport({ env, getConfig: () => config, getBuffer: h.deps.getBuffer, now: new Date(NOW) });
  assert.ok(r.ok, r.text);
  assert.match(r.text, /\[acme\] Acme Coffee/);
});
