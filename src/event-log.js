// Remembers which Slack events were handled, so a retry never loses or doubles a save.
//
// Slack resends an event if it didn't hear back fast enough (cold starts can do that).
// - first delivery → marked "started", then "done" or "failed"
// - a resend → handled only if the first try failed or stalled (no "done" after STALE_MS)
// If storage isn't available, it handles every delivery (the ✅ check still prevents doubles).
const STALE_MS = 60_000;

export function createEventLog(store, { now = () => Date.now(), log = console } = {}) {
  async function read(id) {
    try {
      return await store.get(id, { type: 'json' });
    } catch (e) {
      log.error?.('event log read failed', e);
      return undefined; // unknown → treat as new
    }
  }
  async function write(id, state) {
    try {
      await store.setJSON(id, { state, at: now() });
    } catch (e) {
      log.error?.('event log write failed', e);
    }
  }
  return {
    // true = go ahead and handle this delivery
    async claim(id) {
      if (!id) return true;
      const rec = await read(id);
      if (rec?.state === 'done') return false;
      if (rec?.state === 'started' && now() - rec.at < STALE_MS) return false;
      await write(id, 'started');
      return true;
    },
    async finish(id, ok) {
      if (id) await write(id, ok ? 'done' : 'failed');
    },
  };
}

// For tests and for when there's no storage: handle everything.
export const noEventLog = { async claim() { return true; }, async finish() {} };

export function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; },
    async setJSON(k, v) { m.set(k, JSON.stringify(v)); },
  };
}
