import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt, sign, verify, pkcePair } from '../src/crypto.js';
import { createInstallations, memoryBlobStore, prefixedStore } from '../src/installations.js';
import { tokenSource, authorizeUrl, BUFFER_SCOPES } from '../src/buffer-oauth.js';
import { createBufferClient, RECONNECT } from '../src/buffer.js';
import { slackOAuthCallback, slackInstall, bufferConnect, bufferCallback, isUninstallEvent } from '../src/web.js';
import { handleSlackHttp } from '../src/slack-entry.js';
import { signForTest } from '../src/slack-verify.js';
import { teamIdFrom, isHosted, defaultClients } from '../src/tenant.js';
import { applyClient, removeClient, parseClientModal, rawClients, slugify } from '../src/hosted.js';
import { createSettings } from '../src/settings.js';
import { createCommentState } from '../src/comments.js';
import { createEventLog } from '../src/event-log.js';
import { createHealthLog } from '../src/health.js';
import { landingPage, privacyPage } from '../src/pages.js';

const KEY = 'k'.repeat(40);
const env = {
  SLACK_CLIENT_ID: 'cid', SLACK_CLIENT_SECRET: 'csec', SLACK_SIGNING_SECRET: 'shh', ENCRYPTION_KEY: KEY,
  BUFFER_CLIENT_ID: 'bid', BUFFER_CLIENT_SECRET: 'bsec',
};
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// ---- crypto ---------------------------------------------------------------
test('tokens encrypt and decrypt; tampering or a different key fails', () => {
  const boxed = encrypt('xoxb-very-secret', KEY);
  assert.ok(!boxed.includes('secret'));
  assert.equal(decrypt(boxed, KEY), 'xoxb-very-secret');
  const parts = boxed.split('.');
  parts[3] = Buffer.from('nope').toString('base64url');
  assert.throws(() => decrypt(parts.join('.'), KEY));
  assert.throws(() => decrypt(boxed, 'x'.repeat(40)));
  assert.throws(() => encrypt('a', 'short'), /ENCRYPTION_KEY/);
});

test('signed links verify, expire, and reject edits', () => {
  const t = sign({ teamId: 'T1' }, KEY, { ttlSeconds: 60, now: 1_000_000 });
  assert.equal(verify(t, KEY, { now: 1_000_000 }).teamId, 'T1');
  assert.equal(verify(t, KEY, { now: 1_000_000 + 61_000 }), null);
  const [body, mac] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ teamId: 'T2', exp: 9e9 })).toString('base64url');
  assert.equal(verify(`${forged}.${mac}`, KEY), null);
  assert.equal(verify(`${body}.${mac}x`, KEY), null);
  assert.equal(verify('garbage', KEY), null);
});

test('PKCE challenge is the S256 of the verifier', async () => {
  const { verifier, challenge } = pkcePair();
  const { createHash } = await import('node:crypto');
  assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  assert.ok(verifier.length >= 43);
});

// ---- installations ------------------------------------------------------------
function installStore() {
  const raw = memoryBlobStore();
  return { raw, installs: createInstallations(raw, KEY) };
}
const baseInstall = (over = {}) => ({
  teamId: 'T1', teamName: 'Acme Co', appId: 'A1', botToken: 'xoxb-1', installedBy: 'U1',
  clients: defaultClients({ workspaceName: 'Acme Co' }), buffer: null, ...over,
});

test('installs are stored encrypted and read back whole', async () => {
  const { raw, installs } = installStore();
  await installs.save(baseInstall({ buffer: { accessToken: 'at-1', refreshToken: 'rt-1', expiresAt: 1 } }));
  const stored = JSON.stringify([...raw._map.values()]);
  assert.ok(!stored.includes('xoxb-1') && !stored.includes('at-1') && !stored.includes('rt-1'));
  const back = await installs.get('T1');
  assert.equal(back.botToken, 'xoxb-1');
  assert.equal(back.buffer.refreshToken, 'rt-1');
  assert.deepEqual(await installs.listTeamIds(), ['T1']);
});

test('only one refresh lock at a time; stale locks clear', async () => {
  const { installs } = installStore();
  assert.equal(await installs.lockRefresh('T1', 1000), true);
  assert.equal(await installs.lockRefresh('T1', 2000), false);
  assert.equal(await installs.lockRefresh('T1', 1000 + 25_000), true); // stuck lock from a crash
  await installs.unlockRefresh('T1');
  assert.equal(await installs.lockRefresh('T1', 50_000), true);
});

// ---- Buffer token refresh -------------------------------------------------------
test('fresh token is reused; expired token refreshes once and saves the rotated refresh token', async () => {
  const { installs } = installStore();
  let clock = 1_000_000;
  await installs.save(baseInstall({ buffer: { accessToken: 'at-1', refreshToken: 'rt-1', expiresAt: clock + 3_600_000, status: 'ok' } }));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(Object.fromEntries(new URLSearchParams(init.body)));
    return jsonRes({ access_token: `at-${calls.length + 1}`, refresh_token: `rt-${calls.length + 1}`, expires_in: 3600 });
  };
  const getToken = tokenSource({ teamId: 'T1', installations: installs, env, fetchImpl, clock: () => clock, wait: async () => {} });
  assert.equal(await getToken(), 'at-1');
  assert.equal(calls.length, 0);
  clock += 3_600_000;
  assert.equal(await getToken(), 'at-2');
  assert.deepEqual(calls[0], { client_id: 'bid', client_secret: 'bsec', grant_type: 'refresh_token', refresh_token: 'rt-1' });
  assert.equal((await installs.get('T1')).buffer.refreshToken, 'rt-2');
  assert.equal(await getToken(), 'at-2');
  assert.equal(calls.length, 1);
});

test('two requests refreshing at once only spend the refresh token once', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ buffer: { accessToken: 'old', refreshToken: 'rt-1', expiresAt: 0, status: 'ok' } }));
  let refreshes = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const fetchImpl = async () => {
    refreshes++;
    await gate;
    return jsonRes({ access_token: 'new', refresh_token: 'rt-2', expires_in: 3600 });
  };
  const waits = [];
  const wait = async () => { waits.push(1); if (waits.length === 1) release(); await new Promise((r) => setTimeout(r, 5)); };
  const a = tokenSource({ teamId: 'T1', installations: installs, env, fetchImpl, wait });
  const b = tokenSource({ teamId: 'T1', installations: installs, env, fetchImpl, wait });
  const [ta, tb] = await Promise.all([a(), b()]);
  assert.equal(ta, 'new');
  assert.equal(tb, 'new');
  assert.equal(refreshes, 1);
});

test('a refused refresh marks Buffer signed out and says how to reconnect', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ buffer: { accessToken: 'old', refreshToken: 'rt-1', expiresAt: 0, status: 'ok' } }));
  const fetchImpl = async () => jsonRes({ error: 'invalid_grant' }, 400);
  const getToken = tokenSource({ teamId: 'T1', installations: installs, env, fetchImpl });
  await assert.rejects(getToken(), (e) => e.message === RECONNECT);
  assert.equal((await installs.get('T1')).buffer.status, 'revoked');
  await assert.rejects(getToken(), (e) => e.message === RECONNECT); // no second refresh attempt
});

test('Buffer client refreshes and retries once when a call comes back 401', async () => {
  const tokens = [];
  let n = 0;
  const getToken = async ({ refresh }) => { tokens.push(refresh); return refresh ? 'fresh' : 'stale'; };
  const fetchImpl = async (url, init) => {
    n++;
    if (init.headers.Authorization === 'Bearer stale') return new Response('{}', { status: 401 });
    return jsonRes({ data: { account: { organizations: [{ id: 'o1', name: 'Org' }] } } });
  };
  const b = createBufferClient({ getToken, fetchImpl, sleep: async () => {} });
  const orgs = await b.listOrganizations();
  assert.equal(orgs[0].id, 'o1');
  assert.deepEqual(tokens, [false, true]);
  assert.equal(n, 2);
});

// ---- Add to Slack -----------------------------------------------------------
const cookieFrom = (res) => res.headers.get('set-cookie').split(';')[0];

test('Add to Slack: install link carries signed state + cookie; callback saves the workspace and offers Buffer', async () => {
  const { installs } = installStore();
  const start = slackInstall({ req: new Request('https://bot.example/slack/install'), env });
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://slack.com/oauth/v2/authorize');
  assert.equal(loc.searchParams.get('redirect_uri'), 'https://bot.example/slack/oauth');
  assert.match(loc.searchParams.get('scope'), /reactions:read/);
  const state = loc.searchParams.get('state');
  const cookie = cookieFrom(start);

  // Wrong browser (no cookie) is refused.
  const noCookie = await slackOAuthCallback({ req: new Request(`https://bot.example/slack/oauth?code=c&state=${state}`), env, installations: installs });
  assert.equal(noCookie.status, 400);

  let sentBody;
  const fetchImpl = async (url, init) => {
    sentBody = Object.fromEntries(new URLSearchParams(init.body));
    return jsonRes({ ok: true, access_token: 'xoxb-new', bot_user_id: 'UBOT', app_id: 'A1', scope: 'commands', team: { id: 'T9', name: 'Riverside' }, authed_user: { id: 'U5' } });
  };
  const dms = [];
  const fakeSlack = () => ({ users: { async info() { return { user: { tz: 'America/New_York' } }; } }, chat: { async postMessage(m) { dms.push(m); } } });
  const res = await slackOAuthCallback({
    req: new Request(`https://bot.example/slack/oauth?code=c&state=${encodeURIComponent(state)}`, { headers: { cookie } }),
    env, installations: installs, fetchImpl, slackClient: fakeSlack, waitUntil: (p) => p,
  });
  assert.equal(res.status, 200);
  assert.equal(sentBody.code, 'c');
  assert.equal(sentBody.redirect_uri, 'https://bot.example/slack/oauth');
  const html = await res.text();
  assert.match(html, /Installed in Riverside/);
  assert.match(html, /\/buffer\/connect\?t=/);
  const inst = await installs.get('T9');
  assert.equal(inst.botToken, 'xoxb-new');
  assert.equal(inst.timezone, 'America/New_York');
  assert.equal(inst.clients.timezone, 'America/New_York');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(dms[0].channel, 'U5');
  assert.match(JSON.stringify(dms[0].blocks), /Connect Buffer/);
});

test('reinstalling keeps the Buffer connection and clients', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ teamId: 'T9', clients: { clients: { acme: { name: 'Acme' } } }, buffer: { accessToken: 'at', refreshToken: 'rt', expiresAt: 9e15, organizationName: 'Org' } }));
  const start = slackInstall({ req: new Request('https://bot.example/slack/install'), env });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const fetchImpl = async () => jsonRes({ ok: true, access_token: 'xoxb-2', app_id: 'A1', team: { id: 'T9', name: 'Riverside' }, authed_user: { id: 'U5' } });
  const res = await slackOAuthCallback({
    req: new Request(`https://bot.example/slack/oauth?code=c&state=${encodeURIComponent(state)}`, { headers: { cookie: cookieFrom(start) } }),
    env, installations: installs, fetchImpl, slackClient: () => ({ users: { async info() { return { user: {} }; } }, chat: { async postMessage() {} } }),
  });
  assert.match(await res.text(), /already connected/);
  const inst = await installs.get('T9');
  assert.equal(inst.botToken, 'xoxb-2');
  assert.equal(inst.buffer.accessToken, 'at');
  assert.ok(inst.clients.clients.acme);
});

// ---- Connect Buffer -----------------------------------------------------------
test('Connect Buffer: PKCE redirect, then the callback swaps the code with the verifier and picks the org', async () => {
  const { raw, installs } = installStore();
  await installs.save(baseInstall({ teamId: 'T3' }));
  const t = sign({ teamId: 'T3', userId: 'U1' }, KEY);
  const start = await bufferConnect({ req: new Request(`https://bot.example/buffer/connect?t=${encodeURIComponent(t)}`), env, pending: raw });
  const loc = new URL(start.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://auth.buffer.com/auth');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(loc.searchParams.get('scope'), BUFFER_SCOPES.join(' '));
  assert.ok(BUFFER_SCOPES.includes('offline_access'));
  assert.ok(!BUFFER_SCOPES.some((s) => s.startsWith('engagements')));
  const state = loc.searchParams.get('state');
  const challenge = loc.searchParams.get('code_challenge');

  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url === 'https://auth.buffer.com/token') return jsonRes({ access_token: 'bat', refresh_token: 'brt', expires_in: 3600 });
    return jsonRes({ data: { account: { organizations: [{ id: 'o1', name: 'Ben’s Org' }, { id: 'o2', name: 'Client Org' }] } } });
  };
  const dms = [];
  const res = await bufferCallback({
    req: new Request(`https://bot.example/buffer/callback?code=xyz&state=${state}`, { headers: { cookie: cookieFrom(start) } }),
    env, pending: raw, installations: installs, fetchImpl,
    slackClient: () => ({ chat: { async postMessage(m) { dms.push(m); } } }),
  });
  assert.equal(res.status, 200);
  const sent = Object.fromEntries(new URLSearchParams(calls[0].init.body));
  assert.equal(sent.grant_type, 'authorization_code');
  assert.equal(sent.redirect_uri, 'https://bot.example/buffer/callback');
  const { createHash } = await import('node:crypto');
  assert.equal(createHash('sha256').update(sent.code_verifier).digest('base64url'), challenge);
  const inst = await installs.get('T3');
  assert.equal(inst.buffer.accessToken, 'bat');
  assert.equal(inst.buffer.organizationId, 'o1');
  assert.equal(inst.buffer.organizations.length, 2);
  await new Promise((r) => setTimeout(r, 0));
  assert.match(dms[0].text, /\/buffer org/);

  // The same state can't be used twice.
  const again = await bufferCallback({
    req: new Request(`https://bot.example/buffer/callback?code=xyz&state=${state}`, { headers: { cookie: cookieFrom(start) } }),
    env, pending: raw, installations: installs, fetchImpl,
  });
  assert.equal(again.status, 400);
});

test('Connect Buffer: expired link and a different browser are refused', async () => {
  const { raw, installs } = installStore();
  const old = sign({ teamId: 'T3' }, KEY, { ttlSeconds: 1, now: Date.now() - 10_000 });
  const res = await bufferConnect({ req: new Request(`https://bot.example/buffer/connect?t=${encodeURIComponent(old)}`), env, pending: raw });
  assert.equal(res.status, 400);
  await installs.save(baseInstall({ teamId: 'T3' }));
  const start = await bufferConnect({ req: new Request(`https://bot.example/buffer/connect?t=${encodeURIComponent(sign({ teamId: 'T3' }, KEY))}`), env, pending: raw });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const other = await bufferCallback({ req: new Request(`https://bot.example/buffer/callback?code=x&state=${state}`), env, pending: raw, installations: installs, fetchImpl: async () => { throw new Error('should not call'); } });
  assert.equal(other.status, 400);
});

// ---- Slack requests, hosted -------------------------------------------------------
function teamStores() {
  const raw = memoryBlobStore();
  const events = memoryBlobStore();
  return {
    raw,
    open: (teamId) => {
      const s = prefixedStore(raw, teamId ? `t/${teamId}/` : '');
      return { settings: createSettings(s), commentState: createCommentState(s), eventLog: createEventLog(events), health: createHealthLog(s) };
    },
  };
}
const TS = () => String(Math.floor(Date.now() / 1000));
const signedHeaders = (rawBody) => {
  const ts = TS();
  return { 'x-slack-request-timestamp': ts, 'x-slack-signature': signForTest('shh', rawBody, ts) };
};
const command = (teamId, text, extra = {}) => new URLSearchParams({ command: '/buffer', team_id: teamId, user_id: 'U1', channel_id: 'C1', text, trigger_id: 'tr', response_url: '', ...extra }).toString();
const fakeSlack = (log = []) => () => ({
  users: { async info() { return { user: { id: 'U1', team_id: 'T1' } }; } },
  auth: { async test() { return { team_id: 'T1', user_id: 'UBOT' }; } },
  views: { async open(v) { log.push(['open', v]); return { view: { id: 'V1', hash: 'h' } }; }, async update(v) { log.push(['update', v]); } },
  chat: { async postMessage(m) { log.push(['post', m]); } },
});

async function hostedCall(rawBody, { installs, stores, makeSlack = fakeSlack(), headers = signedHeaders(rawBody), deleteTeamData } = {}) {
  return handleSlackHttp({
    rawBody, headers, env, origin: 'https://bot.example',
    openStores: stores.open, installations: installs, deleteTeamData, makeSlack,
    log: { error() {}, log() {} },
  });
}

test('hosted: unsigned requests are refused before any lookup', async () => {
  const { installs } = installStore();
  let looked = false;
  installs.get = async () => { looked = true; return null; };
  const res = await hostedCall(command('T1', 'help'), { installs, stores: teamStores(), headers: { 'x-slack-request-timestamp': TS(), 'x-slack-signature': 'v0=bad' } });
  assert.equal(res.status, 401);
  assert.equal(looked, false);
});

test('hosted: a workspace without an install gets a reinstall note', async () => {
  const { installs } = installStore();
  const res = await hostedCall(command('TX', 'help'), { installs, stores: teamStores() });
  assert.match(JSON.parse(res.body).text, /isn't fully installed/);
});

test('hosted: before Buffer is connected, /buffer offers the connect button (link scoped to this workspace)', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ teamId: 'TA', botToken: 'xoxb-a' }));
  const res = await hostedCall(command('TA', 'a quick idea'), { installs, stores: teamStores() });
  const body = JSON.parse(res.body);
  const url = body.blocks[1].elements[0].url;
  assert.ok(url.startsWith('https://bot.example/buffer/connect?t='));
  const payload = verify(decodeURIComponent(url.split('t=')[1]), KEY);
  assert.equal(payload.teamId, 'TA');
  assert.equal(payload.userId, 'U1');
});

test('hosted: /buffer clients and /buffer setup answer from this workspace only', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ teamId: 'TB', botToken: 'xoxb-b', clients: { timezone: 'America/Chicago', clients: { acme: { name: 'Acme Coffee', postsPerMonth: 12, slackChannels: ['CA'] } }, defaultClient: 'acme' } }));
  await installs.save(baseInstall({ teamId: 'TC', botToken: 'xoxb-c' }));
  const stores = teamStores();
  const b = JSON.parse((await hostedCall(command('TB', 'clients'), { installs, stores })).body).text;
  assert.match(b, /Acme Coffee/);
  assert.match(b, /12\/month/);
  const c = JSON.parse((await hostedCall(command('TC', 'clients'), { installs, stores })).body).text;
  assert.doesNotMatch(c, /Acme Coffee/);
  const setup = JSON.parse((await hostedCall(command('TC', 'setup'), { installs, stores })).body).text;
  assert.match(setup, /not connected/);
  assert.match(setup, /coming soon/);
});

test('hosted: the client form saves to the right workspace', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ teamId: 'TD', botToken: 'xoxb-d', buffer: { accessToken: 'at', refreshToken: 'rt', expiresAt: 9e15, status: 'ok', organizationId: 'o1' } }));
  const view = {
    callback_id: 'client_edit', private_metadata: JSON.stringify({ key: null }),
    state: { values: { name: { v: { value: 'Riverside Dental' } }, slack: { v: { selected_conversations: ['CRIV'] } }, buffer: { v: { selected_options: [{ value: 'b1' }] } }, tag: { v: { value: '' } }, ppm: { v: { value: '8' } } } },
  };
  const rawBody = new URLSearchParams({ payload: JSON.stringify({ type: 'view_submission', team: { id: 'TD' }, user: { id: 'U1' }, view }) }).toString();
  const log = [];
  const res = await hostedCall(rawBody, { installs, stores: teamStores(), makeSlack: fakeSlack(log) });
  assert.deepEqual(JSON.parse(res.body), { response_action: 'clear' });
  await res.background();
  const inst = await installs.get('TD');
  assert.deepEqual(inst.clients.clients['riverside-dental'], { name: 'Riverside Dental', slackChannels: ['CRIV'], bufferChannelIds: ['b1'], bufferTag: null, postsPerMonth: 8 });
  assert.match(log.find(([k]) => k === 'post')[1].text, /riverside-dental/);
});

test('hosted: uninstall deletes the workspace and its settings, nothing else', async () => {
  const { installs } = installStore();
  await installs.save(baseInstall({ teamId: 'TE', botToken: 'xoxb-e' }));
  await installs.save(baseInstall({ teamId: 'TF', botToken: 'xoxb-f' }));
  const stores = teamStores();
  await stores.open('TE').settings.save({ comments: { enabled: true, defaultChannel: 'C1', byBufferChannel: {} } });
  await stores.open('TF').settings.save({ comments: { enabled: true, defaultChannel: 'C2', byBufferChannel: {} } });
  const deleteTeamData = async (teamId, inst) => {
    const { blobs } = await stores.raw.list({ prefix: `t/${teamId}/` });
    await Promise.all(blobs.map((b) => stores.raw.delete(b.key)));
    await inst.remove(teamId);
  };
  const rawBody = JSON.stringify({ type: 'event_callback', team_id: 'TE', event_id: 'Ev1', event: { type: 'app_uninstalled' } });
  const res = await hostedCall(rawBody, { installs, stores, deleteTeamData });
  assert.equal(res.status, 200);
  await res.background();
  assert.equal(await installs.get('TE'), null);
  assert.ok(await installs.get('TF'));
  assert.equal((await stores.open('TE').settings.get()).comments.enabled, false);
  assert.equal((await stores.open('TF').settings.get()).comments.defaultChannel, 'C2');
  assert.equal(isUninstallEvent({ event: { type: 'tokens_revoked', tokens: { oauth: ['U1'] } } }), false);
});

test('hosted mode needs all three Slack/encryption settings', () => {
  assert.equal(isHosted(env), true);
  assert.equal(isHosted({ ...env, ENCRYPTION_KEY: '' }), false);
  assert.equal(isHosted({ SLACK_BOT_TOKEN: 'x' }), false);
});

test('workspace ID is found in every kind of Slack request', () => {
  assert.equal(teamIdFrom('team_id=T1&command=%2Fbuffer'), 'T1');
  assert.equal(teamIdFrom(JSON.stringify({ team_id: 'T2', type: 'event_callback' })), 'T2');
  assert.equal(teamIdFrom(new URLSearchParams({ payload: JSON.stringify({ team: { id: 'T3' } }) }).toString()), 'T3');
  assert.equal(teamIdFrom('nonsense'), null);
});

// ---- client editing -----------------------------------------------------------
test('clients: new keys come from the name, stay unique, and avoid command words', () => {
  let raw = defaultClients({ workspaceName: 'Me' });
  let r = applyClient(raw, { key: null, client: { name: 'Acme Coffee', slackChannels: ['C1'], bufferChannelIds: 'all', bufferTag: null, postsPerMonth: null } });
  assert.equal(r.key, 'acme-coffee');
  raw = r.raw;
  r = applyClient(raw, { key: null, client: { name: 'Acme Coffee!', slackChannels: [], bufferChannelIds: 'all', bufferTag: null, postsPerMonth: null } });
  assert.equal(r.key, 'acme-coffee-2');
  r = applyClient(raw, { key: null, client: { name: 'Last', slackChannels: [], bufferChannelIds: 'all', bufferTag: null, postsPerMonth: null } });
  assert.equal(r.key, 'last-co');
  r = applyClient(raw, { key: null, client: { name: 'Other', slackChannels: ['C1'], bufferChannelIds: 'all', bufferTag: null, postsPerMonth: null } });
  assert.match(r.errors.slack, /Acme Coffee/);
  assert.deepEqual(applyClient(raw, { key: null, client: { name: '' } }).errors, { name: 'Give the client a name.' });
  assert.equal(slugify('Café Ñ'), 'cafe-n');
});

test('clients: removing keeps at least one and moves the default', () => {
  const raw = { defaultClient: 'me', clients: { me: { name: 'Me' }, acme: { name: 'Acme' } } };
  const r = removeClient(raw, 'me');
  assert.equal(r.raw.defaultClient, 'acme');
  assert.match(removeClient(r.raw, 'acme').error, /only client/);
  assert.match(removeClient(raw, 'zzz').error, /no client/);
});

test('clients: empty Buffer picks mean all channels, unless a tag is set', () => {
  const v = (buffer, tag) => ({ private_metadata: '{"key":"acme"}', state: { values: { name: { v: { value: ' Acme ' } }, buffer: { v: { selected_options: buffer } }, tag: { v: { value: tag } }, ppm: { v: { value: null } } } } });
  assert.equal(parseClientModal(v([], '')).client.bufferChannelIds, 'all');
  assert.deepEqual(parseClientModal(v([], 'Acme')).client.bufferChannelIds, []);
  assert.equal(parseClientModal(v([], '')).key, 'acme');
  assert.equal(parseClientModal(v([], '')).client.name, 'Acme');
  assert.equal(rawClients({ teamName: 'X' }).clients.me.bufferChannelIds, 'all');
});

test('public pages escape settings and never show secrets', () => {
  const e = { ...env, APP_NAME: '<script>x</script>', CONTACT_EMAIL: 'a@b.co' };
  const pages = landingPage({ env: e }) + privacyPage({ env: e });
  assert.ok(!pages.includes('<script>x'));
  for (const secret of ['csec', 'bsec', KEY]) assert.ok(!pages.includes(secret));
  assert.match(landingPage({ env }), /href="\/slack\/install"/);
});
