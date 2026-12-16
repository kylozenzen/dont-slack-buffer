import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventLog, memoryStore } from '../src/event-log.js';
import { createGuard, decide } from '../src/guard.js';
import { validateClients } from '../src/config.js';
import { createBufferClient, friendlyStatus } from '../src/buffer.js';
import { runCatch, fileProblem, MOVE_LIMIT } from '../src/catcher.js';
import { handleSlack } from '../src/router.js';
import { signForTest } from '../src/slack-verify.js';

const config = validateClients({ clients: { me: { name: 'My own brand', bufferChannelIds: 'all' } } });

// ---- retry-safe event log -------------------------------------------------
test('event log: first delivery runs, resend while running is skipped, resend after failure runs', async () => {
  let t = 0;
  const log = createEventLog(memoryStore(), { now: () => t, log: {} });
  assert.equal(await log.claim('E1'), true);
  assert.equal(await log.claim('E1'), false); // Slack resend while still working
  await log.finish('E1', true);
  assert.equal(await log.claim('E1'), false); // done = never again

  assert.equal(await log.claim('E2'), true);
  await log.finish('E2', false);
  assert.equal(await log.claim('E2'), true); // first try failed → resend gets handled

  assert.equal(await log.claim('E3'), true); // ...and the function died without finishing
  t = 61_000;
  assert.equal(await log.claim('E3'), true); // stale → handled
});

test('event log fails open if storage breaks', async () => {
  const broken = { async get() { throw new Error('down'); }, async setJSON() { throw new Error('down'); } };
  const log = createEventLog(broken, { log: {} });
  assert.equal(await log.claim('E1'), true);
  await log.finish('E1', true); // no throw
});

// ---- members-only guard ---------------------------------------------------
const home = { teamId: 'T1', enterpriseId: null };
test('guard decisions', () => {
  assert.deepEqual(decide({ team_id: 'T1' }, home, config), { ok: true, reason: null });
  assert.equal(decide({ team_id: 'T2' }, home, config).reason, 'outside this workspace');
  assert.equal(decide({ team_id: 'T1', is_stranger: true }, home, config).reason, 'outside this workspace');
  assert.equal(decide({ team_id: 'T1', is_restricted: true }, home, config).reason, 'guest');
  assert.equal(decide({ team_id: 'T1', is_ultra_restricted: true }, home, config).reason, 'guest');
  assert.equal(decide({ team_id: 'T1', is_bot: true }, home, config).reason, 'bot');
  const guests = validateClients({ allowGuests: true, clients: { me: { name: 'x' } } });
  assert.equal(decide({ team_id: 'T1', is_restricted: true }, home, guests).ok, true);
  assert.equal(decide({ team_id: 'T9', enterprise_user: { enterprise_id: 'E1' } }, { teamId: 'T1', enterpriseId: 'E1' }, config).ok, true);
});

function fakeSlackUsers(users, { infoError } = {}) {
  let calls = 0;
  return {
    calls: () => calls,
    auth: { async test() { return { team_id: 'T1', user_id: 'UBOT' }; } },
    users: {
      async info({ user }) {
        calls++;
        if (infoError) { const e = new Error('x'); e.data = { error: infoError }; throw e; }
        return { user: users[user] };
      },
    },
  };
}

test('guard: allowedUsers wins; unknown users are outsiders; Slack hiccups let members through; cached', async () => {
  const slack = fakeSlackUsers({ UBEN: { team_id: 'T1' }, UCLIENT: { team_id: 'T2' } });
  const g = createGuard(slack, { log: {} });
  assert.equal((await g.check('UBEN', config)).ok, true);
  assert.equal((await g.check('UBEN', config)).ok, true);
  assert.equal(slack.calls(), 1);
  assert.equal((await g.check('UCLIENT', config)).ok, false);

  const listed = validateClients({ allowedUsers: ['UBEN'], clients: { me: { name: 'x' } } });
  assert.equal((await createGuard(slack).check('UOTHER', listed)).ok, false);
  const legacy = validateClients({ reactionUsers: ['UBEN'], clients: { me: { name: 'x' } } });
  assert.deepEqual(legacy.allowedUsers, ['UBEN']);

  assert.equal((await createGuard(fakeSlackUsers({}, { infoError: 'user_not_found' }), { log: {} }).check('UX', config)).ok, false);
  assert.equal((await createGuard(fakeSlackUsers({}, { infoError: 'ratelimited' }), { log: {} }).check('UX', config)).ok, true);
});

// ---- Buffer: retries + plain-English errors ------------------------------
test('Buffer: retries a 429 then succeeds; gives up with a clear message', async () => {
  const replies = [
    { status: 429, json: {} },
    { status: 200, json: { data: { account: { organizations: [{ id: 'o1', name: 'Ben' }] } } } },
  ];
  const fetchImpl = async () => {
    const r = replies.shift();
    return { ok: r.status < 400, status: r.status, headers: new Map(), async json() { return r.json; } };
  };
  const b = createBufferClient({ apiKey: 'k', fetchImpl, sleep: async () => {} });
  assert.equal(await b.org(), 'o1');

  const always503 = async () => ({ ok: false, status: 503, headers: new Map(), async json() { throw new Error('html'); } });
  await assert.rejects(createBufferClient({ apiKey: 'k', fetchImpl: always503, sleep: async () => {} }).org(), /Buffer is having trouble/);

  const unauth = async () => ({ ok: true, status: 200, headers: new Map(), async json() { return { errors: [{ message: 'no', extensions: { code: 'UNAUTHENTICATED' } }] }; } });
  await assert.rejects(createBufferClient({ apiKey: 'k', fetchImpl: unauth }).org(), /rejected the API key.*BUFFER_API_KEY/);
});

test('upload permission error explains what the key needs', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, headers: new Map(), async json() { return {}; } });
  const b = createBufferClient({ apiKey: 'k', organizationId: 'a'.repeat(24), fetchImpl });
  await assert.rejects(b.uploadFile({ bytes: new Uint8Array([1]), filename: 'a.png' }), /isn't allowed to upload files/);
  assert.match(friendlyStatus(429), /rate-limiting/);
});

// ---- time budget ------------------------------------------------------------
test('files too big to move in time are flagged up front', () => {
  assert.match(fileProblem({ mimetype: 'video/mp4', size: MOVE_LIMIT + 1 }), /too big for the bot to move in time/);
  assert.equal(fileProblem({ mimetype: 'video/mp4', size: MOVE_LIMIT - 1 }), null);
});

test('out of time: saves the idea with what made it and lists the rest', async () => {
  const ideas = [];
  const buffer = {
    async findTag() { return null; },
    async uploadFile() { return { id: 'a1', status: 'ready' }; },
    async createIdea(c) { ideas.push(c); return { id: 'i' }; },
  };
  const slack = {
    files: { async info({ file }) { return { file: { id: file, name: `${file}.jpg`, mimetype: 'image/jpeg', size: 10, url_private_download: 'https://f' } }; } },
    chat: { async getPermalink() { return { permalink: 'https://p' }; } },
  };
  const fetchImpl = async () => ({ ok: true, headers: new Map([['content-type', 'image/jpeg']]), async arrayBuffer() { return new ArrayBuffer(1); } });
  const sub = { clientKey: 'me', title: 't', text: '', fileIds: ['F1', 'F2', 'F3'], services: [], date: null, metadata: { channelId: 'C', messageTs: '1' } };
  const r = await runCatch({ sub, config, buffer, slack, botToken: 'x', fetchImpl, deadline: Date.now() + 5000 });
  assert.equal(r.attached, 0);
  assert.match(r.failures[0], /3 more files: ran out of time/);
  assert.equal(ideas.length, 1); // the idea itself still saved
});

// ---- router: guard + retry log wired in -----------------------------------
const SECRET = 's';
const NOW = 1_800_000_000_000;
const TS = String(NOW / 1000);
const signed = (obj) => {
  const rawBody = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return { rawBody, headers: { 'x-slack-request-timestamp': TS, 'x-slack-signature': signForTest(SECRET, rawBody, TS) } };
};

test('router: an outsider\'s 📌 does nothing; a resend of a handled event does nothing', async () => {
  const ideas = [];
  const slack = {
    conversations: { async history() { return { messages: [{ ts: '1.1', text: 'hi' }] }; } },
    chat: { async getPermalink() { return { permalink: 'https://p' }; }, async postEphemeral() {}, async postMessage() {} },
    reactions: { async add() {} },
  };
  const buffer = { async findTag() { return null; }, async createIdea(c) { ideas.push(c); return { id: 'i' }; } };
  const memberOnly = { async check(u) { return { ok: u === 'UBEN', reason: null }; } };
  const log = createEventLog(memoryStore(), { log: {} });
  const deps = { env: { SLACK_SIGNING_SECRET: SECRET, SLACK_BOT_TOKEN: 'x' }, getConfig: () => config, getBuffer: () => buffer, slack, now: NOW, log: { error() {} }, guard: memberOnly, eventLog: log };
  const ev = (user, id) => ({ type: 'event_callback', event_id: id, authorizations: [{ user_id: 'UBOT' }], event: { type: 'reaction_added', user, reaction: 'pushpin', item: { type: 'message', channel: 'C', ts: '1.1' } } });

  await (await handleSlack({ ...deps, ...signed(ev('UCLIENT', 'E1')) })).background();
  assert.equal(ideas.length, 0);

  await (await handleSlack({ ...deps, ...signed(ev('UBEN', 'E2')) })).background();
  assert.equal(ideas.length, 1);
  await (await handleSlack({ ...deps, ...signed(ev('UBEN', 'E2')) })).background(); // Slack resend
  assert.equal(ideas.length, 1);
});

test('router: outsider gets a polite no for /retainer', async () => {
  const posted = [];
  const deps = {
    env: { SLACK_SIGNING_SECRET: SECRET }, getConfig: () => config, getBuffer: () => ({}), slack: {}, now: NOW, log: { error() {} },
    guard: { async check() { return { ok: false, reason: 'outside this workspace' }; } },
    fetchImpl: async (u, init) => { posted.push(JSON.parse(init.body)); return { ok: true }; },
  };
  const body = new URLSearchParams({ command: '/retainer', text: '', response_url: 'https://hooks.slack.com/x', user_id: 'UCLIENT' }).toString();
  await (await handleSlack({ ...deps, ...signed(body) })).background();
  assert.match(posted[0].text, /only works for members/);
});
