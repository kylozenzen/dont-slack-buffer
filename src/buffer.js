// Small Buffer API client: GraphQL at api.buffer.com, file uploads at uploads.buffer.com.

export class BufferError extends Error {}

const GQL_ENDPOINT = 'https://api.buffer.com';
const UPLOAD_ENDPOINT = 'https://uploads.buffer.com/uploads';

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

// No deadline = plenty of time.
const timeLeft = (deadline) => (deadline ? deadline - Date.now() : Infinity);

function retryAfterMs(res) {
  const v = res.headers?.get?.('retry-after');
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n * 1000 : null;
}

export const RECONNECT = 'Buffer signed this workspace out. Run /buffer connect in Slack to connect Buffer again.';

// Plain-English fixes for the errors people will actually hit.
export function friendlyStatus(status, what = 'request') {
  if (status === 401) {
    return 'Buffer rejected the API key. Create a new one at publish.buffer.com/settings/api, '
      + 'paste it into BUFFER_API_KEY in Netlify, then trigger a deploy.';
  }
  if (status === 403) {
    return what === 'upload'
      ? "This Buffer key isn't allowed to upload files. Make a new key that includes asset (file) access."
      : "This Buffer key doesn't have permission for that. Make a new key with access to posts, ideas and tags.";
  }
  if (status === 429) return 'Buffer is rate-limiting requests right now. Wait a minute and try again.';
  if (status >= 500) return 'Buffer is having trouble right now. Try again in a few minutes.';
  return null;
}

export function createBufferClient({
  apiKey,
  // For Buffer sign-in (OAuth): async ({ refresh }) => access token. Used instead of apiKey.
  getToken = null,
  organizationId,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!apiKey && !getToken) throw new BufferError("Buffer isn't connected yet. Run /buffer connect in Slack.");
  const token = async (refresh = false) => (getToken ? getToken({ refresh }) : apiKey);

  // Retries Buffer being busy (429) or briefly down (5xx), at most twice, without blowing
  // the function's time limit. Anything else comes back as a plain-English error.
  async function send(url, init, { deadline } = {}) {
    let refreshed = null;
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        const headers = { ...init.headers, Authorization: `Bearer ${refreshed || await token()}` };
        res = await fetchImpl(url, { ...init, headers });
      } catch (e) {
        if (attempt < 2 && timeLeft(deadline) > 4000) { await sleep(800 * (attempt + 1)); continue; }
        throw new BufferError(`Couldn't reach Buffer (${e.message}). Try again in a minute.`);
      }
      // Buffer sign-in tokens last about an hour: on a 401, refresh once and try again.
      if (res.status === 401 && getToken && !refreshed) {
        refreshed = await token(true);
        attempt--;
        continue;
      }
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < 2) {
        const wait = Math.min(3000, retryAfterMs(res) ?? 800 * (attempt + 1));
        if (timeLeft(deadline) > wait + 4000) { await sleep(wait); continue; }
      }
      return res;
    }
  }

  async function gql(query, variables = {}, opts = {}, retried = false) {
    const res = await send(GQL_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    }, opts);
    let body;
    try {
      body = await res.json();
    } catch {
      throw new BufferError(friendlyStatus(res.status) || `Buffer returned ${res.status} with no data.`);
    }
    if (body.errors?.length) {
      const codes = body.errors.map((e) => e.extensions?.code).filter(Boolean);
      if (codes.includes('UNAUTHENTICATED') && getToken && !retried) {
        await token(true);
        return gql(query, variables, opts, true);
      }
      if (codes.includes('UNAUTHENTICATED')) throw new BufferError(getToken ? RECONNECT : friendlyStatus(401));
      if (codes.includes('FORBIDDEN')) throw new BufferError(friendlyStatus(403));
      throw new BufferError(`Buffer API: ${body.errors.map((e) => e.message).join('; ')}`);
    }
    if (!res.ok) throw new BufferError(friendlyStatus(res.status) || `Buffer API returned ${res.status}.`);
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
  async function uploadFile({ bytes, filename, deadline }) {
    const res = await send(UPLOAD_ENDPOINT, {
      method: 'POST',
      headers: {
        'Tus-Resumable': '1.0.0',
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Length': String(bytes.byteLength),
        'Upload-Metadata': `filename ${b64(filename)},organizationId ${b64(await org())}`,
      },
      body: bytes,
    }, { deadline });
    let body = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    if (res.status !== 201 && res.status !== 200) {
      if (res.status === 401 || res.status === 403) throw new BufferError(friendlyStatus(res.status, 'upload'));
      if (res.status === 413) throw new BufferError(`${filename} is too large for Buffer.`);
      const why = body?.message || body?.error || friendlyStatus(res.status) || `status ${res.status}`;
      throw new BufferError(`Buffer refused ${filename}: ${why}`);
    }
    if (!body?.id) throw new BufferError(`Buffer didn't return an asset id for ${filename}.`);
    if (body.status === 'ready') return body;
    return waitForAsset(body.id, filename, deadline);
  }

  // Videos can take a while to process. Stops polling before the function runs out of time.
  async function waitForAsset(id, filename, deadline) {
    for (let i = 0; i < 20; i++) {
      if (timeLeft(deadline) < 4000) break;
      await sleep(1500);
      const data = await gql(
        `query Assets($input: AssetsInput!) {
          assets(input: $input) { edges { node { id status type } } }
        }`,
        { input: { organizationId: await org(), ids: [id] } },
        { deadline },
      );
      const node = data.assets.edges[0]?.node;
      if (node?.status === 'ready') return node;
      if (node?.status === 'failed') throw new BufferError(`Buffer couldn't process ${filename}.`);
    }
    throw new BufferError(`${filename} was still processing in Buffer, so it isn't attached. Upload it to the idea in Buffer instead.`);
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

  // ---- Channels ---------------------------------------------------------
  async function listChannels() {
    const data = await gql(
      `query Channels($input: ChannelsInput!) {
        channels(input: $input) { id name displayName service isDisconnected isLocked }
      }`,
      { input: { organizationId: await org() } },
    );
    return data.channels || [];
  }

  async function postText(id) {
    const data = await gql('query Post($input: PostInput!) { post(input: $input) { id text } }', { input: { id } });
    return data.post?.text || '';
  }

  // ---- Comments (Buffer's engagement API, experimental) ---------------------
  // Newest first. `since` = only comments published on the network at/after this time.
  async function listComments({ since, first = 50, deadline } = {}) {
    const input = { organizationId: await org(), engagementType: 'comment' };
    if (since) input.filters = { publishedAt: { from: since } };
    const out = [];
    let after = null;
    for (let page = 0; page < 3; page++) {
      const data = await gql(
        `query Comments($input: EngagementInboxByChannelIdsInput!, $first: Int, $after: String) {
          engagementInboxByChannelIds(input: $input, first: $first, after: $after) {
            edges { node {
              __typename id text status publishedAt publicUrl channelId serviceType isOwnEngagement parentId
              author { name username }
              suggestions { text }
              ... on Comment { postId }
            } }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { input, first, after },
        { deadline },
      );
      const conn = data.engagementInboxByChannelIds;
      out.push(...(conn.edges || []).map((e) => e.node));
      if (!conn.pageInfo?.hasNextPage) break;
      after = conn.pageInfo.endCursor;
    }
    return out;
  }

  return { gql, org, listOrganizations, listTags, findTag, createIdea, uploadFile, listPosts, listChannels, postText, listComments };
}
