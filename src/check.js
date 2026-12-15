// `npm run check` — confirms the Buffer key works and every client's tag exists, before you open Slack.
import { loadClients, requireEnv } from './config.js';
import { createBufferClient } from './buffer.js';
import { monthRange } from './dates.js';
import { fetchMonth, summarize, statusLine } from './retainer.js';

requireEnv(['BUFFER_API_KEY', 'BUFFER_ORG_ID']);
const config = loadClients();
const buffer = createBufferClient({
  apiKey: process.env.BUFFER_API_KEY,
  organizationId: process.env.BUFFER_ORG_ID,
});

const tags = await buffer.listTags();
console.log(`Buffer key works. ${tags.length} tag(s) in this organization: ${tags.map((t) => t.name).join(', ') || 'none'}`);

const now = new Date();
const range = monthRange(now, config.timezone);
let problems = 0;
for (const [key, client] of Object.entries(config.clients)) {
  const { posts, warning } = await fetchMonth({ client, buffer, range });
  const s = summarize({ posts, target: client.postsPerMonth, range, now });
  console.log(`\n[${key}] ${statusLine(client.name, s).replace(/[*_]|:[a-z_]+:/g, '').trim()}`);
  if (warning) { problems++; console.log(`  ! ${warning}`); }
  if (!client.slackChannels.length) console.log('  · No slackChannels, so Send to Buffer won\'t pre-select this client.');
}
console.log(problems ? `\n${problems} thing(s) to fix in clients.json or Buffer.` : '\nAll set.');
