// One record per Slack workspace that installed the bot (hosted mode).
// Bot tokens and Buffer tokens are encrypted at rest with ENCRYPTION_KEY.
import { encrypt, decrypt } from './crypto.js';

const KEY = (teamId) => `install/${teamId}`;
const LOCK = (teamId) => `lock/buffer-refresh/${teamId}`;

export function createInstallations(store, secret) {
  const seal = (inst) => ({
    ...inst,
    botToken: encrypt(inst.botToken, secret),
    buffer: inst.buffer
      ? { ...inst.buffer, accessToken: encrypt(inst.buffer.accessToken, secret), refreshToken: encrypt(inst.buffer.refreshToken, secret) }
      : null,
  });
  const open = (raw) => (raw
    ? {
      ...raw,
      botToken: decrypt(raw.botToken, secret),
      buffer: raw.buffer
        ? { ...raw.buffer, accessToken: decrypt(raw.buffer.accessToken, secret), refreshToken: decrypt(raw.buffer.refreshToken, secret) }
        : null,
    }
    : null);

  const api = {
    async get(teamId) {
      if (!teamId) return null;
      return open(await store.get(KEY(teamId), { type: 'json' }));
    },
    async save(inst) {
      await store.setJSON(KEY(inst.teamId), seal(inst));
    },
    async update(teamId, change) {
      const current = await api.get(teamId);
      if (!current) return null;
      const next = typeof change === 'function' ? change(current) : { ...current, ...change };
      await api.save(next);
      return next;
    },
    async remove(teamId) {
      await store.delete(KEY(teamId));
    },
    async listTeamIds() {
      const { blobs } = await store.list({ prefix: 'install/' });
      return blobs.map((b) => b.key.slice('install/'.length));
    },
    // Only one refresh at a time per workspace: Buffer refresh tokens are single-use,
    // and reusing an old one signs the whole workspace out.
    async lockRefresh(teamId, now = Date.now()) {
      const res = await store.setJSON(LOCK(teamId), { at: now }, { onlyIfNew: true });
      if (res?.modified !== false) return true;
      const held = await store.get(LOCK(teamId), { type: 'json' });
      if (held && now - held.at > 20_000) { // a stuck lock from a crashed run
        await store.delete(LOCK(teamId));
        const retry = await store.setJSON(LOCK(teamId), { at: now }, { onlyIfNew: true });
        return retry?.modified !== false;
      }
      return false;
    },
    async unlockRefresh(teamId) {
      await store.delete(LOCK(teamId));
    },
  };
  return api;
}

// In-memory store with the same API as Netlify Blobs (tests and local runs).
export function memoryBlobStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; },
    async setJSON(k, v, opts = {}) {
      if (opts.onlyIfNew && m.has(k)) return { modified: false };
      m.set(k, JSON.stringify(v));
      return { modified: true };
    },
    async delete(k) { m.delete(k); },
    async list({ prefix = '' } = {}) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    _map: m,
  };
}

// Prefix every key, so each workspace's settings and state live apart.
export function prefixedStore(store, prefix) {
  if (!prefix) return store;
  return {
    get: (k, o) => store.get(prefix + k, o),
    setJSON: (k, v, o) => store.setJSON(prefix + k, v, o),
    delete: (k) => store.delete(prefix + k),
    list: (o = {}) => store.list({ ...o, prefix: prefix + (o.prefix || '') }),
  };
}
