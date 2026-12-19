// Netlify's built-in storage (Blobs) for settings, comment state, the event log and installs.
// Falls back to memory when it isn't available (local runs), so nothing crashes.
// In hosted mode each Slack workspace gets its own prefix ("t/T0123/"), so data never mixes.
import { getStore } from '@netlify/blobs';
import { createSettings, memorySettings } from './settings.js';
import { createCommentState, memoryCommentState } from './comments.js';
import { createEventLog, noEventLog } from './event-log.js';
import { createHealthLog, memoryHealthLog } from './health.js';
import { createInstallations, memoryBlobStore, prefixedStore } from './installations.js';

const memory = new Map();

export function blobStore(name) {
  try {
    return getStore({ name, consistency: 'strong' });
  } catch (e) {
    console.error(`Netlify Blobs unavailable (${name}); using memory only.`, e.message);
    if (!memory.has(name)) memory.set(name, memoryBlobStore());
    return memory.get(name);
  }
}

export const teamPrefix = (teamId) => (teamId ? `t/${teamId}/` : '');

export function openStores(teamId = null) {
  const app = prefixedStore(blobStore('bot-settings'), teamPrefix(teamId));
  const events = blobStore('slack-events');
  return {
    settings: app ? createSettings(app) : memorySettings(),
    commentState: app ? createCommentState(app) : memoryCommentState(),
    eventLog: events ? createEventLog(events) : noEventLog,
    health: app ? createHealthLog(app) : memoryHealthLog(),
  };
}

export function openInstallations(env = process.env) {
  return createInstallations(blobStore('installations'), env.ENCRYPTION_KEY);
}

// Everything kept for one workspace, gone (used on uninstall).
export async function deleteTeamData(teamId, installations) {
  const app = prefixedStore(blobStore('bot-settings'), teamPrefix(teamId));
  try {
    const { blobs } = await app.list();
    // list() returns full keys; delete through the raw store
    const raw = blobStore('bot-settings');
    await Promise.all(blobs.map((b) => raw.delete(b.key)));
  } catch (e) {
    console.error('cleanup: settings', e.message);
  }
  await installations.remove(teamId);
}
