// Client list: the CLIENTS_JSON environment variable wins if set, otherwise clients.json in the repo.
export function loadClients(fileContents, envValue = process.env.CLIENTS_JSON) {
  if (envValue && envValue.trim()) {
    let parsed;
    try {
      parsed = JSON.parse(envValue);
    } catch (e) {
      throw new Error(`The CLIENTS_JSON setting in Netlify isn't valid JSON: ${e.message}`);
    }
    return validateClients(parsed);
  }
  if (!fileContents) throw new Error('No clients found. Fill in clients.json in the repo.');
  return validateClients(structuredClone(fileContents));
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
    // "all" = every channel in the Buffer organization (handy for your own brand).
    if (c.bufferChannelIds == null) c.bufferChannelIds = [];
    else if (c.bufferChannelIds !== 'all' && !Array.isArray(c.bufferChannelIds)) throw new Error(`Client "${key}": bufferChannelIds should be a list of channel IDs or "all".`);
    c.bufferTag = c.bufferTag || null;
    c.postsPerMonth = c.postsPerMonth ?? null;
    if (c.postsPerMonth !== null && !(Number.isInteger(c.postsPerMonth) && c.postsPerMonth > 0)) {
      throw new Error(`Client "${key}": postsPerMonth should be a whole number above 0, or left out.`);
    }
  }
  // Emoji that sends a message to Buffer, e.g. "pushpin" (📌) or a custom ":buffer:".
  const reaction = String(parsed.reaction || 'pushpin').replace(/^:|:$/g, '').trim();
  // Client used when a channel isn't listed under any client (falls back to the only client).
  const defaultClient = parsed.defaultClient || (keys.length === 1 ? keys[0] : null);
  if (defaultClient && !clients[defaultClient]) {
    throw new Error(`defaultClient "${defaultClient}" isn't one of your clients.`);
  }
  // Optional: only these Slack user IDs can use the bot at all (📌, /buffer, /retainer).
  // "reactionUsers" is the older name and still works.
  const list = parsed.allowedUsers ?? parsed.reactionUsers;
  const allowedUsers = Array.isArray(list) ? list : [];
  // Guests (single- or multi-channel) are kept out unless this is true.
  const allowGuests = parsed.allowGuests === true;
  return { timezone, clients, reaction, defaultClient, allowedUsers, reactionUsers: allowedUsers, allowGuests };
}

export function requireEnv(names) {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) {
    throw new Error(`Missing Netlify environment variable(s): ${missing.join(', ')}. Add them under Site configuration → Environment variables, then redeploy.`);
  }
}

export function clientForSlackChannel(config, slackChannelId) {
  for (const [key, c] of Object.entries(config.clients)) {
    if (c.slackChannels.includes(slackChannelId)) return key;
  }
  return null;
}
