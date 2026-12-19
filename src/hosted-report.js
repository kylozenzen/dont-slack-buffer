// Owner's view of the shared bot: how many workspaces, which have Buffer connected.
// Shown at /check?key=CHECK_KEY. No tokens, ever.
export async function hostedReport({ env, installations, version }) {
  const lines = [`Hosted bot v${version}`, ''];
  const need = ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'SLACK_SIGNING_SECRET', 'ENCRYPTION_KEY', 'BUFFER_CLIENT_ID', 'BUFFER_CLIENT_SECRET'];
  const missing = need.filter((k) => !env[k]);
  lines.push(missing.length ? `✗ Missing settings: ${missing.join(', ')}` : '✓ All settings present');
  if (env.ENCRYPTION_KEY && env.ENCRYPTION_KEY.length < 32) lines.push('! ENCRYPTION_KEY is short. Use 32+ random characters (and never change it, or saved logins stop working).');
  let ids = [];
  try {
    ids = await installations.listTeamIds();
  } catch (e) {
    lines.push(`✗ Couldn't read installs: ${e.message}`);
    return { ok: false, text: lines.join('\n') };
  }
  const rows = [];
  let connected = 0;
  for (const id of ids) {
    let inst;
    try { inst = await installations.get(id); } catch (e) { rows.push(`  ✗ ${id}: unreadable (${e.message})`); continue; }
    if (!inst) continue;
    const b = inst.buffer;
    const state = !b ? 'Buffer not connected' : b.status === 'revoked' ? 'Buffer signed out (needs /buffer connect)' : `Buffer: ${b.organizationName}`;
    if (b && b.status !== 'revoked') connected++;
    rows.push(`  • ${inst.teamName} (${id}) — ${state} — ${Object.keys(inst.clients?.clients || {}).length} client(s) — installed ${String(inst.installedAt).slice(0, 10)}`);
  }
  lines.push(`✓ ${ids.length} workspace(s), ${connected} with Buffer connected`, '', ...rows);
  return { ok: missing.length === 0, text: lines.join('\n') };
}
