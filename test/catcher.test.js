import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClients } from '../src/config.js';
import {
  mediaTypeFor, fileProblem, slackToPlain, suggestTitle, buildModal, parseSubmission,
  validateSubmission, runCatch, receiptText, MODAL_ID,
} from '../src/catcher.js';

const config = validateClients({
  timezone: 'America/Chicago',
  clients: {
    acme: { name: 'Acme Coffee', slackChannels: ['CACME'], bufferTag: 'Acme', postsPerMonth: 12 },
    me: { name: 'My own brand', bufferTag: 'Personal' },
  },
});

const img = { id: 'F1', name: 'latte.jpg', mimetype: 'image/jpeg', size: 2_000_000, url_private_download: 'https://files.slack.com/F1' };
const gif = { id: 'F2', name: 'pour.gif', mimetype: 'image/gif', size: 1_000 };
const zip = { id: 'F3', name: 'assets.zip', mimetype: 'application/zip', size: 1_000 };
const huge = { id: 'F4', name: 'big.png', mimetype: 'image/png', size: 30 * 1024 * 1024 };

test('media types and problems', () => {
  assert.equal(mediaTypeFor(img), 'image');
  assert.equal(mediaTypeFor(gif), 'gif');
  assert.equal(mediaTypeFor({ mimetype: 'video/mp4' }), 'video');
  assert.equal(mediaTypeFor({ mimetype: 'application/pdf' }), 'document');
  assert.equal(mediaTypeFor(zip), null);
  assert.equal(fileProblem(img), null);
  assert.match(fileProblem(zip), /not an image/);
  assert.match(fileProblem(huge), /too big/);
  assert.match(fileProblem({ ...img, mode: 'external' }), /linked/);
});

test('slack text to plain text', () => {
  const s = 'Hey <@U1> launch is Friday! <https://acme.co/new|New menu> &amp; <https://acme.co> <!here> <#C1|general>';
  assert.equal(slackToPlain(s, { U1: 'Maya' }), 'Hey @Maya launch is Friday! New menu (https://acme.co/new) & https://acme.co @here #general');
  assert.equal(slackToPlain('<@U9>'), '@someone');
});

test('title suggestion', () => {
  assert.equal(suggestTitle('\n  New seasonal latte drops Friday\nmore'), 'New seasonal latte drops Friday');
  const long = 'x'.repeat(120);
  assert.equal(suggestTitle(long).length, 78);
});

test('modal preselects client from channel and lists only usable files', () => {
  const view = buildModal({
    config,
    slackChannelId: 'CACME',
    message: { text: 'New latte Friday', files: [img, zip, gif] },
    metadata: { channelId: 'CACME', messageTs: '1.2', responseUrl: 'https://hooks.slack.com/x', userId: 'U1' },
  });
  assert.equal(view.callback_id, MODAL_ID);
  const client = view.blocks.find((b) => b.block_id === 'client');
  assert.equal(client.element.initial_option.value, 'acme');
  const files = view.blocks.find((b) => b.block_id === 'files');
  assert.deepEqual(files.element.options.map((o) => o.value), ['F1', 'F2']);
  assert.ok(view.blocks.some((b) => b.type === 'context' && /assets\.zip/.test(b.elements[0].text)));
  assert.ok(JSON.stringify(view).length < 100_000);
  assert.ok(view.private_metadata.length < 3000);
});

test('modal with unknown channel has no default client', () => {
  const view = buildModal({ config, slackChannelId: 'COTHER', message: { text: '' }, metadata: {} });
  const client = view.blocks.find((b) => b.block_id === 'client');
  assert.equal(client.element.initial_option, undefined);
  assert.equal(view.blocks.find((b) => b.block_id === 'files'), undefined);
});

function fakeView({ client = 'acme', title = 'T', text = '', files = [], date = null, services = [] } = {}) {
  return {
    private_metadata: JSON.stringify({ channelId: 'CACME', messageTs: '1.2', userId: 'U1' }),
    state: {
      values: {
        client: { client: { selected_option: client ? { value: client } : null } },
        title: { title: { value: title } },
        text: { text: { value: text } },
        files: { files: { selected_options: files.map((value) => ({ value })) } },
        date: { date: { selected_date: date } },
        services: { services: { selected_options: services.map((value) => ({ value })) } },
      },
    },
  };
}

test('validation', () => {
  assert.equal(validateSubmission(parseSubmission(fakeView())), null);
  assert.deepEqual(validateSubmission(parseSubmission(fakeView({ client: null }))).errors, { client: 'Pick a client.' });
  assert.ok(validateSubmission(parseSubmission(fakeView({ title: '', text: '' }))).errors.text);
  assert.equal(validateSubmission(parseSubmission(fakeView({ title: '', files: ['F1'] }))), null);
});

function fakes({ tag = { id: 't1', name: 'Acme', color: '#F523F1' }, downloadType = 'image/jpeg' } = {}) {
  const calls = { uploads: [], ideas: [] };
  const buffer = {
    async findTag() { return tag; },
    async uploadFile({ bytes, filename }) { calls.uploads.push({ size: bytes.byteLength, filename }); return { id: `a-${filename}`, status: 'ready' }; },
    async createIdea(content) { calls.ideas.push(content); return { id: 'idea1' }; },
  };
  const files = { F1: img, F3: zip };
  const slack = {
    files: { async info({ file }) { return { file: files[file] }; } },
    chat: { async getPermalink() { return { permalink: 'https://x.slack.com/archives/CACME/p12' }; } },
  };
  const fetchImpl = async () => ({
    ok: true,
    headers: new Map([['content-type', downloadType]]),
    async arrayBuffer() { return new Uint8Array([1, 2, 3]).buffer; },
  });
  return { calls, buffer, slack, fetchImpl };
}

test('runCatch uploads files and creates a tagged idea with a permalink', async () => {
  const f = fakes();
  const sub = parseSubmission(fakeView({ title: 'Latte launch', text: 'Friday', files: ['F1', 'F3'], date: '2026-12-18', services: ['instagram'] }));
  const result = await runCatch({ sub, config, buffer: f.buffer, slack: f.slack, botToken: 'xoxb', fetchImpl: f.fetchImpl });
  assert.equal(result.ideaId, 'idea1');
  assert.equal(result.attached, 1);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /assets\.zip/);
  const idea = f.calls.ideas[0];
  assert.equal(idea.title, 'Latte launch');
  assert.equal(idea.text, 'Friday\n\nFrom Slack: https://x.slack.com/archives/CACME/p12');
  assert.deepEqual(idea.media, [{ id: 'a-latte.jpg', type: 'image', alt: undefined }]);
  assert.deepEqual(idea.tags, [{ id: 't1', name: 'Acme', color: '#F523F1' }]);
  assert.deepEqual(idea.services, ['instagram']);
  assert.equal(idea.date, '2026-12-18T18:00:00.000Z');
  assert.equal(JSON.parse(JSON.stringify(idea)).media[0].alt, undefined);
  const receipt = receiptText(result);
  assert.match(receipt, /Acme Coffee\* with 1 file\./);
  assert.match(receipt, /Left out assets\.zip/);
});

test('runCatch reports a login page instead of a file as a bot-access problem', async () => {
  const f = fakes({ downloadType: 'text/html' });
  const sub = parseSubmission(fakeView({ title: 'x', files: ['F1'] }));
  const result = await runCatch({ sub, config, buffer: f.buffer, slack: f.slack, botToken: 'xoxb', fetchImpl: f.fetchImpl });
  assert.equal(result.attached, 0);
  assert.match(result.failures[0], /Invite the bot/);
});

test('runCatch notes a missing tag but still saves', async () => {
  const f = fakes({ tag: null });
  const sub = parseSubmission(fakeView({ title: 'x' }));
  const result = await runCatch({ sub, config, buffer: f.buffer, slack: f.slack, botToken: 'xoxb', fetchImpl: f.fetchImpl });
  assert.equal(f.calls.ideas[0].tags, undefined);
  assert.match(receiptText(result), /No Buffer tag named "Acme"/);
});

test('runCatch with only files that all fail throws instead of saving an empty idea', async () => {
  const f = fakes();
  const sub = parseSubmission(fakeView({ title: '', text: '', files: ['F3'] }));
  // The link back to Slack is the only text, so it still saves; make the permalink fail too.
  f.slack.chat.getPermalink = async () => { throw new Error('not_in_channel'); };
  await assert.rejects(
    runCatch({ sub, config, buffer: f.buffer, slack: f.slack, botToken: 'xoxb', fetchImpl: f.fetchImpl }),
    /nothing to save/,
  );
});
