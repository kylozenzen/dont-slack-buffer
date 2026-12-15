// Small Buffer API client: GraphQL at api.buffer.com, file uploads at uploads.buffer.com.

export class BufferError extends Error {}

const GQL_ENDPOINT = 'https://api.buffer.com';
const UPLOAD_ENDPOINT = 'https://uploads.buffer.com/uploads';

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

export function createBufferClient({
  apiKey,
  organizationId,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!apiKey) throw new BufferError('Missing Buffer API key.');

  async function gql(query, variables = {}) {
    const res = await fetchImpl(GQL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    let body;
    try {
      body = await res.json();
    } catch {
      throw new BufferError(`Buffer API returned ${res.status} with no JSON.`);
    }
    if (body.errors?.length) {
      throw new BufferError(`Buffer API: ${body.errors.map((e) => e.message).join('; ')}`);
    }
    if (!res.ok) throw new BufferError(`Buffer API returned ${res.status}.`);
    return body.data;
  }

  // ---- Organization -----------------------------------------------------
  // BUFFER_ORG_ID is optional: with one organization on the account, it's found automatically.
  let orgId = organizationId || null;

  async function listOrganizations() {
    const data = await gql('query Orgs { account { organizations { id name } } }');
    return data.account?.organizations || [];
  }

  async function org() {
    if (orgId) return orgId;
    const orgs = await listOrganizations();
    if (orgs.length === 1) {
      orgId = orgs[0].id;
      return orgId;
    }
    if (!orgs.length) throw new BufferError('This Buffer key has no organization.');
    throw new BufferError(
      `This Buffer login has ${orgs.length} organizations. Add BUFFER_ORG_ID in Netlify to pick one: `
      + orgs.map((o) => `${o.name} = ${o.id}`).join(', '),
    );
  }

  // ---- Tags -------------------------------------------------------------
  let tagCache = null;

  async function listTags() {
    const tags = [];
    let after = null;
    for (let page = 0; page < 20; page++) {
      const data = await gql(
        `query Tags($input: TagsInput!, $first: Int, $after: String) {
          tagsV2(input: $input, first: $first, after: $after) {
            edges { node { id name color } }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { input: { organizationId: await org() }, first: 100, after },
      );
      const conn = data.tagsV2;
      tags.push(...conn.edges.map((e) => e.node));
      if (!conn.pageInfo.hasNextPage) break;
      after = conn.pageInfo.endCursor;
    }
    tagCache = tags;
    return tags;
  }

  async function findTag(name, { refresh = false } = {}) {
    if (!name) return null;
    if (!tagCache || refresh) await listTags();
    const want = name.trim().toLowerCase();
    let tag = tagCache.find((t) => t.name.trim().toLowerCase() === want);
    if (!tag && !refresh) {
      await listTags();
      tag = tagCache.find((t) => t.name.trim().toLowerCase() === want);
    }
    return tag || null;
  }

  // ---- Ideas ------------------------------------------------------------
  async function createIdea(content) {
    const data = await gql(
      `mutation CreateIdea($input: CreateIdeaInput!) {
        createIdea(input: $input) {
          __typename
          ... on Idea { id }
          ... on IdeaResponse { idea { id } }
          ... on MutationError { message }
        }
      }`,
      { input: { organizationId: await org(), content } },
    );
    const r = data.createIdea;
    if (r.__typename === 'Idea') return { id: r.id };
    if (r.__typename === 'IdeaResponse' && r.idea) return { id: r.idea.id };
    throw new BufferError(r.message || `Buffer couldn't create the idea (${r.__typename}).`);
  }

  // ---- Uploads ----------------------------------------------------------
  // One-request tus upload (files up to 100 MB). Returns { id, type, status }.
  async function uploadFile({ bytes, filename }) {
    const res = await fetchImpl(UPLOAD_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Tus-Resumable': '1.0.0',
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Length': String(bytes.byteLength),
        'Upload-Metadata': `filename ${b64(filename)},organizationId ${b64(await org())}`,
      },
      body: bytes,
    });
    let body = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    if (res.status !== 201 && res.status !== 200) {
      const why = body?.message || body?.error || `status ${res.status}`;
      throw new BufferError(`Buffer refused ${filename}: ${why}`);
    }
    if (!body?.id) throw new BufferError(`Buffer didn't return an asset id for ${filename}.`);
    if (body.status === 'ready') return body;
    return waitForAsset(body.id, filename);
  }

  async function waitForAsset(id, filename, tries = 12) {
    for (let i = 0; i < tries; i++) {
      await sleep(1500);
      const data = await gql(
        `query Assets($input: AssetsInput!) {
          assets(input: $input) { edges { node { id status type } } }
        }`,
        { input: { organizationId: await org(), ids: [id] } },
      );
      const node = data.assets.edges[0]?.node;
      if (node?.status === 'ready') return node;
      if (node?.status === 'failed') throw new BufferError(`Buffer couldn't process ${filename}.`);
    }
    throw new BufferError(`${filename} is still processing in Buffer. Try again in a minute.`);
  }

  // ---- Posts ------------------------------------------------------------
  async function listPosts({ tagIds, channelIds, statuses, dueStart, dueEnd }) {
    const filter = { status: statuses, dueAt: { start: dueStart, end: dueEnd } };
    if (tagIds?.length) filter.tagIds = tagIds;
    if (channelIds?.length) filter.channelIds = channelIds;
    const posts = [];
    let after = null;
    for (let page = 0; page < 30; page++) {
      const data = await gql(
        `query Posts($input: PostsInput!, $first: Int, $after: String) {
          posts(input: $input, first: $first, after: $after) {
            edges { node { id status text dueAt sentAt channelId channelService } }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        {
          input: { organizationId: await org(), filter, sort: [{ field: 'dueAt', direction: 'asc' }] },
          first: 100,
          after,
        },
      );
      const conn = data.posts;
      posts.push(...(conn.edges || []).map((e) => e.node));
      if (!conn.pageInfo.hasNextPage) break;
      after = conn.pageInfo.endCursor;
    }
    return posts;
  }

  return { gql, org, listOrganizations, listTags, findTag, createIdea, uploadFile, listPosts };
}
