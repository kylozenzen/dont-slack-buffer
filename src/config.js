import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Loads clients.json and checks it. Throws a readable error if something is off.
export function loadClients(path = process.env.CLIENTS_FILE || 'clients.json') {
  let raw;
  try {
    raw = readFileSync(resolve(path), 'utf8');
  } catch {
    throw new Error(`Couldn't read ${path}. Copy clients.example.json to clients.json and fill it in.`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`${path} isn't valid JSON: ${e.message}`);
  }
  return validateClients(parsed);
}

export function validateClients(parsed) {
  const timezone = parsed.timezone || 'America/Chicago';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new Error(`"${timezone}" isn't a valid time zone. Use an IANA name like America/Chicago.`);
  }
  const clients = parsed.clients || {};
  const keys = Object.keys(clients);
  if (keys.length === 0) throw new Error('clients.json has no clients.');
  for (const key of keys) {
    if (!/^[a-z0-9-]+$/.test(key)) {
      throw new Error(`Client key "${key}" should be lowercase letters, numbers or dashes (it's what you type after /retainer).`);
    }
    const c = clients[key];
    if (!c.name) throw new Error(`Client "${key}" needs a "name".`);
    c.slackChannels = c.slackChannels || [];
    c.bufferChannelIds = c.bufferChannelIds || [];
    c.bufferTag = c.bufferTag || null;
    c.postsPerMonth = c.postsPerMonth ?? null;
    if (c.postsPerMonth !== null && !(Number.isInteger(c.postsPerMonth) && c.postsPerMonth > 0)) {
      throw new Error(`Client "${key}": postsPerMonth should be a whole number above 0, or left out.`);
    }
  }
  return { timezone, clients };
}

export function requireEnv(names) {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) {
    throw new Error(`Missing in .env: ${missing.join(', ')}. See .env.example.`);
  }
}

export function clientForSlackChannel(config, slackChannelId) {
  for (const [key, c] of Object.entries(config.clients)) {
    if (c.slackChannels.includes(slackChannelId)) return key;
  }
  return null;
}
