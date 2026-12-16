import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBufferClient } from '../src/buffer.js';

const ORG = 'a'.repeat(24);

function recorder(responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body instanceof Uint8Array ? init.body : JSON.parse(init.body) });
    const r = responses.shift();
    return { ok: (r.status || 200) < 400, status: r.status || 200, async json() { return r.json; } };
  };
  return { calls, fetchImpl };
}

test('createIdea sends the org and content, and reads Idea or IdeaResponse', async () => {
  const { calls, fetchImpl } = recorder([
    { json: { data: { createIdea: { __typename: 'Idea', id: 'i1' } } } },
    { json: { data: { createIdea: { __typename: 'IdeaResponse', idea: { id: 'i2' } } } } },
    { json: { data: { createIdea: { __typename: 'LimitReachedError', message: 'Idea limit reached' } } } },
  ]);
  const b = createBufferClient({ apiKey: 'k', organizationId: ORG, fetchImpl });
  assert.deepEqual(await b.createIdea({ title: 'x' }), { id: 'i1' });
  assert.deepEqual(await b.createIdea({ title: 'y' }), { id: 'i2' });
  await assert.rejects(b.createIdea({ title: 'z' }), /Idea limit reached/);
  assert.equal(calls[0].url, 'https://api.buffer.com');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k');
  assert.deepEqual(calls[0].body.variables.input, { organizationId: ORG, content: { title: 'x' } });
});

test('GraphQL errors surface as messages', async () => {
  const { fetchImpl } = recorder([{ json: { errors: [{ message: 'Unauthorized' }] } }]);
  const b = createBufferClient({ apiKey: 'k', organizationId: ORG, fetchImpl });
  await assert.rejects(b.listTags(), /Unauthorized/);
});

test('findTag is case-insensitive and pages through tags', async () => {
  const { calls, fetchImpl } = recorder([
    { json: { data: { tagsV2: { edges: [{ node: { id: 't1', name: 'Personal', color: '#111' } }], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } } },
    { json: { data: { tagsV2: { edges: [{ node: { id: 't2', name: 'Acme ', color: '#222' } }], pageInfo: { hasNextPage: false, endCursor: null } } } } },
    // the miss below triggers one refresh
    { json: { data: { tagsV2: { edges: [{ node: { id: 't1', name: 'Personal', color: '#111' } }], pageInfo: { hasNextPage: false, endCursor: null } } } } },
  ]);
  const b = createBufferClient({ apiKey: 'k', organizationId: ORG, fetchImpl });
  assert.deepEqual(await b.findTag('acme'), { id: 't2', name: 'Acme ', color: '#222' });
  assert.equal(calls[1].body.variables.after, 'c1');
  assert.equal(await b.findTag('nobody'), null); // refreshes once, still missing
});

test('uploadFile sends tus headers and waits for processing assets', async () => {
  const { calls, fetchImpl } = recorder([
    { status: 201, json: { id: 'as1', status: 'processing', type: 'video' } },
    { json: { data: { assets: { edges: [{ node: { id: 'as1', status: 'processing', type: 'video' } }] } } } },
    { json: { data: { assets: { edges: [{ node: { id: 'as1', status: 'ready', type: 'video' } }] } } } },
  ]);
  const b = createBufferClient({ apiKey: 'k', organizationId: ORG, fetchImpl, sleep: async () => {} });
  const asset = await b.uploadFile({ bytes: new Uint8Array([1, 2, 3, 4]), filename: 'clip.mp4' });
  assert.equal(asset.status, 'ready');
  const h = calls[0].init.headers;
  assert.equal(calls[0].url, 'https://uploads.buffer.com/uploads');
  assert.equal(h['Tus-Resumable'], '1.0.0');
  assert.equal(h['Upload-Length'], '4');
  assert.equal(h['Upload-Metadata'], `filename ${Buffer.from('clip.mp4').toString('base64')},organizationId ${Buffer.from(ORG).toString('base64')}`);
});

test('uploadFile explains a refusal', async () => {
  const { fetchImpl } = recorder([{ status: 413, json: { message: 'File too large' } }]);
  const b = createBufferClient({ apiKey: 'k', organizationId: ORG, fetchImpl });
  await assert.rejects(b.uploadFile({ bytes: new Uint8Array([1]), filename: 'x.png' }), /x\.png is too large for Buffer/);
});

test('listPosts builds the filter and follows pages', async () => {
  const page = (ids, next) => ({ json: { data: { posts: { edges: ids.map((id) => ({ node: { id } })), pageInfo: { hasNextPage: !!next, endCursor: next } } } } });
  const { calls, fetchImpl } = recorder([page(['p1', 'p2'], 'c1'), page(['p3'], null)]);
  const b = createBufferClient({ apiKey: 'k', organizationId: ORG, fetchImpl });
  const posts = await b.listPosts({ tagIds: ['t'], channelIds: [], statuses: ['sent'], dueStart: 's', dueEnd: 'e' });
  assert.deepEqual(posts.map((p) => p.id), ['p1', 'p2', 'p3']);
  const input = calls[0].body.variables.input;
  assert.deepEqual(input.filter, { status: ['sent'], dueAt: { start: 's', end: 'e' }, tagIds: ['t'] });
  assert.equal(input.organizationId, ORG);
  assert.equal(calls[1].body.variables.after, 'c1');
});
