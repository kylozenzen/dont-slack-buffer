// Plain-text health check: is every setting there, does the Buffer key work, does each client resolve?
import { monthRange } from './dates.js';
import { fetchMonth, summarize, statusLine } from './retainer.js';

const NEEDED = ['SLACK_BOT_TOKEN', 'SLACK_SIGNING_SECRET', 'BUFFER_API_KEY'];

export async function checkReport({ env, getConfig, getBuffer, now = new Date(), version = '', settings = null }) {
  const lines = version ? [`Version ${version}`, ''] : [];
  let problems = 0;

  for (const name of NEEDED) {
    const set = Boolean(env[name]);
    if (!set) problems++;
    lines.push(`${set ? '✓' : '✗'} ${name}${set ? '' : ' is missing'}`);
  }
  if (problems) {
    lines.push('', 'Add the missing settings in Netlify (Site configuration → Environment variables), then trigger a deploy.');
    return { ok: false, text: lines.join('\n') };
  }

  let config;
  try {
    config = getConfig();
    lines.push(`✓ ${Object.keys(config.clients).length} client(s) loaded · time zone ${config.timezone} · react :${config.reaction}: to save`);
    lines.push(config.allowedUsers.length
      ? `✓ Only ${config.allowedUsers.length} listed user(s) can use the bot`
      : `✓ Workspace members can use the bot${config.allowGuests ? ' (guests too)' : ' (not guests or people from other companies)'}`);
  } catch (e) {
    lines.push(`✗ Clients: ${e.message}`);
    return { ok: false, text: lines.join('\n') };
  }

  const buffer = getBuffer();
  try {
    const orgId = await buffer.org();
    const orgs = await buffer.listOrganizations().catch(() => []);
    const name = orgs.find((o) => o.id === orgId)?.name;
    lines.push(`✓ Buffer organization: ${name ? `${name} (${orgId})` : orgId}${env.BUFFER_ORG_ID ? '' : ' · found automatically'}`);
    const tags = await buffer.listTags();
    lines.push(`✓ Buffer key works · tags: ${tags.map((t) => t.name).join(', ') || 'none yet'}`);
  } catch (e) {
    lines.push(`✗ Buffer: ${e.message}`);
    return { ok: false, text: lines.join('\n') };
  }

  // Comment alerts (Buffer's engagement API is experimental and may depend on your plan)
  try {
    const recent = await buffer.listComments({ since: new Date(now.getTime() - 7 * 864e5).toISOString(), first: 10 });
    lines.push(`✓ Buffer comments readable · ${recent.length} in the last 7 days (first page)`);
  } catch (e) {
    lines.push(`! Comments: Buffer didn't return them (${e.message}). Comment alerts won't work until this does.`);
  }
  if (settings) {
    const st = await settings.get();
    const c = st.comments;
    const where = [c.defaultChannel, ...Object.values(c.byBufferChannel)].filter(Boolean).length;
    lines.push(c.enabled ? `✓ Comment alerts on · ${where} Slack channel(s)` : '· Comment alerts off (turn on with /buffer setup)');
  }

  const range = monthRange(now, config.timezone);
  lines.push('', `${range.label}:`);
  for (const [key, client] of Object.entries(config.clients)) {
    try {
      const { posts, warning } = await fetchMonth({ client, buffer, range });
      const s = summarize({ posts, target: client.postsPerMonth, range, now });
      lines.push(`  [${key}] ${statusLine(client.name, s).replace(/[*_]|:[a-z_]+:/g, '').replace(/\s+/g, ' ').trim()}`);
      if (warning) { problems++; lines.push(`     ! ${warning}`); }
    } catch (e) {
      problems++;
      lines.push(`  [${key}] ✗ ${e.message}`);
    }
  }
  lines.push('', problems ? `${problems} thing(s) to fix.` : 'All set.');
  return { ok: problems === 0, text: lines.join('\n') };
}
