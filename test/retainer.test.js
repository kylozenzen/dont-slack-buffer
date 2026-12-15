import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateClients } from '../src/config.js';
import { monthRange } from '../src/dates.js';
import { parseCommand, matchClient, summarize, recapText, handleRetainer } from '../src/retainer.js';

const TZ = 'America/Chicago';
const config = validateClients({
  timezone: TZ,
  clients: {
    acme: { name: 'Acme Coffee', bufferTag: 'Acme', postsPerMonth: 12 },
    riverside: { name: 'Riverside Dental', bufferChannelIds: ['c'.repeat(24)], postsPerMonth: 8 },
    me: { name: 'My own brand', bufferTag: 'Personal' },
  },
});

const post = (status, day, service = 'instagram', text = 'A post') => ({
  id: `${status}-${day}-${Math.random()}`,
  status,
  text,
  dueAt: `2026-12-${String(day).padStart(2, '0')}T16:00:00Z`,
  sentAt: status === 'sent' ? `2026-12-${String(day).padStart(2, '0')}T16:00:01Z` : null,
  channelService: service,
});

test('parseCommand', () => {
  assert.deepEqual(parseCommand(''), { clientKey: null, recap: false, monthsBack: 0 });
  assert.deepEqual(parseCommand('Acme recap last'), { clientKey: 'acme', recap: true, monthsBack: 1 });
  assert.deepEqual(parseCommand('help'), { help: true });
});

test('matchClient by key, prefix or name', () => {
  assert.equal(matchClient(config, 'acme'), 'acme');
  assert.equal(matchClient(config, 'riv'), 'riverside');
  assert.equal(matchClient(config, 'my'), 'me');
  assert.equal(matchClient(config, 'zzz'), null);
});

const now = new Date('2026-12-16T18:00:00Z'); // about halfway through December
const range = monthRange(now, TZ);

test('states', () => {
  const sum = (posts, target = 12, at = now) => summarize({ posts, target, range, now: at });
  const sent = (n) => Array.from({ length: n }, (_, i) => post('sent', i + 1));
  const sched = (n) => Array.from({ length: n }, (_, i) => post('scheduled', 20 + i));

  assert.equal(sum(sent(12)).state, 'delivered');
  assert.equal(sum([...sent(6), ...sched(6)]).state, 'covered');
  const onPace = sum([...sent(5), ...sched(2)]);
  assert.equal(onPace.state, 'on-pace');
  assert.equal(onPace.toSchedule, 5);
  const behind = sum([...sent(2), ...sched(1)]);
  assert.equal(behind.state, 'behind');
  assert.equal(behind.expectedNow, 6);
  assert.equal(behind.behindBy, 4);
  assert.equal(sum(sent(7), 12, new Date('2027-01-03T18:00:00Z')).state, 'short');
  assert.equal(sum(sent(3), null).state, 'no-target');
  assert.equal(sum([...sent(1), post('error', 3)]).failed, 1);
});

test('recap text lists sent posts with date and platform', () => {
  const s = summarize({
    posts: [post('sent', 2, 'linkedin', 'Holiday hours are here'), post('sent', 9, 'instagram', 'x'.repeat(100)), post('scheduled', 22)],
    target: 12, range, now,
  });
  const text = recapText({ clientName: 'Acme Coffee', s, range, timeZone: TZ });
  assert.match(text, /^Acme Coffee — December 2026 social recap/);
  assert.match(text, /Delivered 2 of 12 posts \(1 more scheduled\)\./);
  assert.match(text, /LinkedIn 1 · Instagram 1/);
  assert.match(text, /• Dec 2 · LinkedIn · Holiday hours are here/);
  assert.match(text, /• Dec 9 · Instagram · x{69}…/);
});

function fakeBuffer(postsByTag) {
  const calls = [];
  return {
    calls,
    async findTag(name) { return name === 'Acme' ? { id: 'tagacme', name: 'Acme', color: '#000' } : null; },
    async listPosts(args) { calls.push(args); return postsByTag[args.tagIds[0] || args.channelIds[0]] || []; },
  };
}

test('handleRetainer for one client sends the right filter and month', async () => {
  const buffer = fakeBuffer({ tagacme: [post('sent', 1), post('scheduled', 20)] });
  const res = await handleRetainer({ text: 'acme', config, buffer, now });
  assert.equal(res.response_type, 'ephemeral');
  assert.deepEqual(buffer.calls[0].tagIds, ['tagacme']);
  assert.equal(buffer.calls[0].dueStart, '2026-12-01T06:00:00.000Z');
  assert.equal(buffer.calls[0].dueEnd, '2027-01-01T05:59:59.999Z');
  assert.deepEqual(buffer.calls[0].statuses, ['sent', 'sending', 'scheduled', 'error']);
  assert.match(JSON.stringify(res.blocks), /Behind/);
});

test('handleRetainer for everyone flags a missing tag without failing', async () => {
  const buffer = fakeBuffer({ ['c'.repeat(24)]: Array.from({ length: 8 }, (_, i) => post('sent', i + 1)) });
  const res = await handleRetainer({ text: '', config, buffer, now });
  const json = JSON.stringify(res.blocks);
  assert.match(json, /Riverside Dental\* · :white_check_mark: Delivered \(8 of 8\)/);
  assert.match(json, /No Buffer tag named \\"Personal\\"/);
  assert.equal(buffer.calls.length, 2); // "me" has no usable filter, so no query
});

test('handleRetainer recap last month and unknown client', async () => {
  const buffer = fakeBuffer({ tagacme: [] });
  const res = await handleRetainer({ text: 'acme recap last', config, buffer, now });
  assert.match(res.text, /November 2026 social recap/);
  assert.equal(buffer.calls[0].dueStart, '2026-11-01T05:00:00.000Z'); // CDT ends Nov 1 at 2am, so midnight is still CDT
  const unknown = await handleRetainer({ text: 'nope', config, buffer, now });
  assert.match(unknown.text, /don't know a client called "nope"/);
});
