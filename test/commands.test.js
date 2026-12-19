import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClients } from '../src/config.js';
import { parseBufferCommand, buildUploadModal, saveTextIdea, findLastUpload } from '../src/commands.js';
import { parseSubmission, validateSubmission, MODAL_ID } from '../src/catcher.js';
import { handleSlack } from '../src/router.js';
import { signForTest } from '../src/slack-verify.js';
import { buildManifest, createAppLink } from '../src/manifest.js';
import { setupPage } from '../src/setup-page.js';
import { createBufferClient } from '../src/buffer.js';
import { clientFilter } from '../src/retainer.js';
import { readFileSync } from 'node:fs';

const config = validateClients({
  defaultClient: 'me',
  clients: {
    acme: { name: 'Acme Coffee', slackChannels: ['CACME'], bufferTag: 'Acme' },
    me: { name: 'My own brand', bufferChannelIds: 'all' },
  },
});

test('parse /buffer', () => {
  assert.deepEqual(parseBufferCommand('', config), { mode: 'form' });
  assert.deepEqual(parseBufferCommand('  help ', config), { mode: 'help' });
  assert.deepEqual(parseBufferCommand('LAST', config), { mode: 'last' });
  assert.deepEqual(parseBufferCommand('Holiday hours post', config), { mode: 'text', clientKey: null, text: 'Holiday hours post' });
  assert.deepEqual(parseBufferCommand('acme New latte drops Friday', config), { mode: 'text', clientKey: 'acme', text: 'New latte drops Friday' });
  assert.deepEqual(parseBufferCommand('acme', config), { mode: 'text', clientKey: null, text: 'acme' });
});

test('upload form has a file box and preselects the channel client', () => {
  const v = buildUploadModal({ config, channelId: 'CACME', metadata: { channelId: 'CACME' } });
  assert.equal(v.callback_id, MODAL_ID);
  const upload = v.blocks.find((b) => b.block_id === 'upload');
  assert.equal(upload.element.type, 'file_input');
  assert.equal(upload.element.max_files, 10);
  assert.equal(v.blocks.find((b) => b.block_id === 'client').element.initial_option.value, 'acme');
  const other = buildUploadModal({ config, channelId: 'CX', metadata: {} });
  assert.equal(other.blocks.find((b) => b.block_id === 'client').element.initial_option.value, 'me');
});

test('uploaded files come through the form submission', () => {
  const sub = parseSubmission({
    private_metadata: '{}',
    state: { values: { client: { client: { selected_option: { value: 'me' } } }, upload: { upload: { files: [{ id: 'F9' }, { id: 'F8' }] } } } },
  });
  assert.deepEqual(sub.fileIds, ['F9', 'F8']);
  assert.equal(validateSubmission(sub), null);
});

test('text idea gets title + tag', async () => {
  const ideas = [];
  const buffer = { async findTag() { return { id: 't', name: 'Acme', color: '#000' }; }, async createIdea(c) { ideas.push(c); return { id: 'i' }; } };
  const msg = await saveTextIdea({ config, buffer, clientKey: 'acme', text: 'New latte drops Friday' });
  assert.equal(ideas[0].title, 'New latte drops Friday');
  assert.deepEqual(ideas[0].tags, [{ id: 't', name: 'Acme', color: '#000' }]);
  assert.match(msg, /Acme Coffee/);
});

test('last upload = newest message from me with files', async () => {
  const slack = { conversations: { async history() { return { messages: [
    { ts: '3', user: 'UOTHER', files: [{ id: 'F3' }] },
    { ts: '2', user: 'UBEN', text: 'no files' },
    { ts: '1', user: 'UBEN', files: [{ id: 'F1' }] },
  ] }; } } };
  assert.equal((await findLastUpload(slack, 'C', 'UBEN')).ts, '1');
  assert.equal(await findLastUpload(slack, 'C', 'UNOBODY'), null);
});

// ---- through the router ----
const SECRET = 's';
const NOW = 1_800_000_000_000;
const TS = String(NOW / 1000);
const form = (fields) => {
  const rawBody = new URLSearchParams(fields).toString();
  return { rawBody, headers: { 'x-slack-request-timestamp': TS, 'x-slack-signature': signForTest(SECRET, rawBody, TS) } };
};
function deps() {
  const posted = [];
  const opened = [];
  const ideas = [];
  const slack = {
    views: { async open(a) { opened.push(a); } },
    conversations: { async history() { return { messages: [] }; } },
    auth: { async test() { return { user_id: 'UBOT' }; } },
    chat: { async postMessage() {}, async postEphemeral() {} },
  };
  const buffer = { async findTag() { return null; }, async createIdea(c) { ideas.push(c); return { id: 'i' }; } };
  const fetchImpl = async (url, init) => { posted.push(JSON.parse(init.body)); return { ok: true }; };
  return { posted, opened, ideas, d: { env: { SLACK_SIGNING_SECRET: SECRET, SLACK_BOT_TOKEN: 'x' }, getConfig: () => config, getBuffer: () => buffer, slack, fetchImpl, now: NOW, log: { error() {} } } };
}
const base = { command: '/buffer', response_url: 'https://hooks.slack.com/x', user_id: 'UBEN', channel_id: 'CGEN', trigger_id: 'T1' };

test('router /buffer: form opens, text saves, help answers inline, last explains when nothing found', async () => {
  let h = deps();
  let r = await handleSlack({ ...h.d, ...form({ ...base, text: '' }) });
  assert.equal(r.status, 200);
  assert.equal(h.opened[0].trigger_id, 'T1');

  h = deps();
  r = await handleSlack({ ...h.d, ...form({ ...base, text: 'Holiday hours post' }) });
  await r.background();
  assert.equal(h.ideas[0].text, 'Holiday hours post');
  assert.match(h.posted[0].text, /My own brand/);

  h = deps();
  r = await handleSlack({ ...h.d, ...form({ ...base, text: 'help' }) });
  assert.match(JSON.parse(r.body).text, /\/buffer last/);

  h = deps();
  r = await handleSlack({ ...h.d, ...form({ ...base, text: 'last' }) });
  await r.background();
  assert.match(h.posted[0].text, /couldn't find a recent file/);
});

test('Slack URL verification works before the signing secret is set', async () => {
  const h = deps();
  h.d.env = {};
  const r = await handleSlack({ ...h.d, rawBody: JSON.stringify({ type: 'url_verification', challenge: 'c1' }), headers: {} });
  assert.deepEqual(JSON.parse(r.body), { challenge: 'c1' });
  const other = await handleSlack({ ...h.d, rawBody: JSON.stringify({ type: 'event_callback', event: {} }), headers: {} });
  assert.equal(other.status, 401);
});

test('manifest: every command and request points at this site; manifest.json stays in sync', () => {
  const m = buildManifest('https://someone.netlify.app/');
  assert.deepEqual(m.features.slash_commands.map((c) => c.command), ['/buffer', '/retainer']);
  for (const u of [m.settings.interactivity.request_url, m.settings.event_subscriptions.request_url, ...m.features.slash_commands.map((c) => c.url)]) {
    assert.equal(u, 'https://someone.netlify.app/slack');
  }
  assert.ok(createAppLink('https://someone.netlify.app').startsWith('https://api.slack.com/apps?new_app=1&manifest_json='));
  const onDisk = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.deepEqual(onDisk, buildManifest('https://YOUR-SITE.netlify.app'));
});

test('setup page never includes secret values and escapes the address', () => {
  const env = { BUFFER_API_KEY: 'super-secret-key', SLACK_BOT_TOKEN: 'xoxb-secret', SLACK_SIGNING_SECRET: 'sig-secret', CHECK_KEY: 'pw' };
  const html = setupPage({ origin: 'https://a.netlify.app', env, version: '0.6.0' });
  for (const secret of Object.values(env)) assert.ok(!html.includes(secret), secret);
  assert.match(html, /manifest_json=/);
  const evil = setupPage({ origin: 'https://a"><script>x</script>', env: {} });
  assert.ok(!evil.includes('<script>x</script>'));
  assert.ok(!evil.includes('</script><script>'));
});

test('Buffer org: found automatically with one org, explained with several', async () => {
  const mk = (orgs) => createBufferClient({
    apiKey: 'k',
    fetchImpl: async () => ({ ok: true, status: 200, async json() { return { data: { account: { organizations: orgs } } }; } }),
  });
  assert.equal(await mk([{ id: 'o1', name: 'Ben' }]).org(), 'o1');
  await assert.rejects(mk([{ id: 'o1', name: 'A' }, { id: 'o2', name: 'B' }]).org(), /A = o1, B = o2/);
});

test('"all" channels counts the whole organization; a tag still narrows it', async () => {
  const f = await clientFilter({ bufferChannelIds: 'all' }, { async findTag() { return null; } });
  assert.equal(f.all, true);
  assert.equal(f.warning, null);
  const tagged = await clientFilter({ bufferChannelIds: 'all', bufferTag: 'Acme' }, { async findTag() { return { id: 't' }; } });
  assert.deepEqual(tagged.tagIds, ['t']);
});
