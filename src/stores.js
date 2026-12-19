// Netlify's built-in storage (Blobs) for settings, comment state and the event log.
// Falls back to memory when it isn't available (local runs), so nothing crashes.
import { getStore } from '@netlify/blobs';
import { createSettings, memorySettings } from './settings.js';
import { createCommentState, memoryCommentState } from './comments.js';
import { createEventLog, noEventLog } from './event-log.js';
import { createHealthLog, memoryHealthLog } from './health.js';

function store(name) {
  try {
    return getStore({ name, consistency: 'strong' });
  } catch (e) {
    console.error(`Netlify Blobs unavailable (${name}); using memory only.`, e.message);
    return null;
  }
}

export function openStores() {
  const app = store('bot-settings');
  const events = store('slack-events');
  return {
    settings: app ? createSettings(app) : memorySettings(),
    commentState: app ? createCommentState(app) : memoryCommentState(),
    eventLog: events ? createEventLog(events) : noEventLog,
    health: app ? createHealthLog(app) : memoryHealthLog(),
  };
}
