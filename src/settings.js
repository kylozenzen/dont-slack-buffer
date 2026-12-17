// Settings people choose inside Slack (via /buffer setup), saved in Netlify's built-in storage.
// Nothing here is secret: channel IDs and on/off switches.

const KEY = 'settings-v1';

export const DEFAULT_SETTINGS = Object.freeze({
  comments: {
    enabled: false,
    defaultChannel: null, // Slack channel ID for comments from any Buffer channel
    byBufferChannel: {}, // { [bufferChannelId]: slackChannelId } overrides
  },
});

function normalize(raw) {
  const c = raw?.comments || {};
  return {
    comments: {
      enabled: c.enabled === true,
      defaultChannel: c.defaultChannel || null,
      byBufferChannel: c.byBufferChannel && typeof c.byBufferChannel === 'object' ? { ...c.byBufferChannel } : {},
    },
  };
}

export function createSettings(store) {
  return {
    async get() {
      try {
        return normalize(await store.get(KEY, { type: 'json' }));
      } catch {
        return normalize(null);
      }
    },
    async save(settings) {
      await store.setJSON(KEY, normalize(settings));
    },
  };
}

// Where should a comment from this Buffer channel go in Slack? null = nowhere.
export function routeFor(settings, bufferChannelId) {
  const c = settings.comments;
  if (!c.enabled) return null;
  return c.byBufferChannel[bufferChannelId] || c.defaultChannel || null;
}

// Every Slack channel that comments can land in (for test messages and summaries).
export function slackChannelsInUse(settings) {
  const c = settings.comments;
  return [...new Set([c.defaultChannel, ...Object.values(c.byBufferChannel)].filter(Boolean))];
}

// Settings when storage isn't available (tests, local runs).
export function memorySettings(initial) {
  let value = normalize(initial);
  return {
    async get() { return normalize(value); },
    async save(s) { value = normalize(s); },
  };
}
