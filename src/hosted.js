// Extra Slack commands and forms for the shared (hosted) bot:
//   /buffer connect · /buffer disconnect · /buffer org [n]
//   /buffer clients · /buffer client add · /buffer client edit <key> · /buffer client remove <key>
// Everything is saved on the workspace's own install record.
import { sign } from './crypto.js';
import { validateClients } from './config.js';
import { channelLabel } from './setup-modal.js';
import { defaultClients } from './tenant.js';

export const CLIENT_MODAL_ID = 'client_edit';
const RESERVED = new Set(['help', 'last', 'setup', 'settings', 'comments', 'connect', 'disconnect', 'org', 'clients', 'client', 'me-too']);

const json = (obj) => ({ status: 200, body: JSON.stringify(obj), contentType: 'application/json' });
const ephemeral = (text, blocks) => json({ response_type: 'ephemeral', text, ...(blocks ? { blocks } : {}) });
const ok = () => ({ status: 200, body: '', contentType: 'text/plain' });

export const HOSTED_HELP = [
  '*/buffer* — upload photos, a video or a PDF straight to Buffer Ideas',
  '*/buffer your idea here* — save a text idea right away (*/buffer acme your idea* for a client)',
  '*/buffer last* — save the newest file you posted in this channel',
  '*/buffer clients* — list clients · */buffer client add* — add one · */buffer client edit acme* — change one',
  '*/retainer* — posts delivered vs. promised this month',
  '*/buffer connect* — connect or reconnect Buffer · */buffer org* — pick a Buffer organization',
  'Or react :pushpin: to any message to save it.',
].join('\n');

export const slugify = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'client';

export function connectLink({ origin, env, teamId, userId }) {
  const t = sign({ teamId, userId }, env.ENCRYPTION_KEY, { ttlSeconds: 1800 });
  return `${origin}/buffer/connect?t=${encodeURIComponent(t)}`;
}

export function connectBlocks({ url, connected, orgName }) {
  const text = connected
    ? `:large_green_circle: Buffer is connected${orgName ? ` (*${orgName}*)` : ''}. Reconnect if you changed Buffer accounts or it stopped working.`
    : ':link: Connect Buffer so this bot can save ideas and read your posts. It opens Buffer in your browser; the link works for 30 minutes and only for you.';
  return [
    { type: 'section', text: { type: 'mrkdwn', text } },
    { type: 'actions', elements: [{ type: 'button', style: 'primary', text: { type: 'plain_text', text: connected ? 'Reconnect Buffer' : 'Connect Buffer' }, url, action_id: 'open_connect' }] },
  ];
}

// The raw (unvalidated) clients object for an install.
export const rawClients = (inst) => structuredClone(inst.clients || defaultClients({ workspaceName: inst.teamName, timezone: inst.timezone }));

export function clientsSummary(raw) {
  const lines = Object.entries(raw.clients).map(([key, c]) => {
    const bits = [];
    if (c.postsPerMonth) bits.push(`${c.postsPerMonth}/month`);
    if (c.bufferChannelIds === 'all') bits.push('all Buffer channels');
    else if (c.bufferChannelIds?.length) bits.push(`${c.bufferChannelIds.length} Buffer channel${c.bufferChannelIds.length === 1 ? '' : 's'}`);
    if (c.bufferTag) bits.push(`tag "${c.bufferTag}"`);
    if (c.slackChannels?.length) bits.push(c.slackChannels.map((id) => `<#${id}>`).join(' '));
    return `• *${c.name}* (\`${key}\`${key === raw.defaultClient ? ', default' : ''}) — ${bits.join(' · ') || 'no details yet'}`;
  });
  return `*Clients*\n${lines.join('\n')}\n\nAdd one with \`/buffer client add\`, change one with \`/buffer client edit KEY\`, remove with \`/buffer client remove KEY\`.`;
}

export function clientModal({ key = null, client = null, bufferChannels = [], loading = false, error = null }) {
  const base = {
    type: 'modal',
    callback_id: CLIENT_MODAL_ID,
    private_metadata: JSON.stringify({ key }),
    title: { type: 'plain_text', text: key ? 'Edit client' : 'Add a client' },
    close: { type: 'plain_text', text: 'Cancel' },
  };
  if (loading || error) {
    return { ...base, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: error ? `:x: ${error}` : ':hourglass_flowing_sand: Loading your Buffer channels…' } }] };
  }
  const options = bufferChannels.slice(0, 100).map((ch) => ({ text: { type: 'plain_text', text: channelLabel(ch).slice(0, 75) }, value: ch.id }));
  const chosen = Array.isArray(client?.bufferChannelIds) ? options.filter((o) => client.bufferChannelIds.includes(o.value)) : [];
  const blocks = [
    {
      type: 'input', block_id: 'name', label: { type: 'plain_text', text: 'Client name' },
      element: { type: 'plain_text_input', action_id: 'v', max_length: 60, ...(client?.name ? { initial_value: client.name } : {}), placeholder: { type: 'plain_text', text: 'Acme Coffee' } },
    },
    {
      type: 'input', block_id: 'slack', optional: true, label: { type: 'plain_text', text: 'Their Slack channels' },
      hint: { type: 'plain_text', text: 'Ideas saved from these channels go to this client.' },
      element: {
        type: 'multi_conversations_select', action_id: 'v', filter: { include: ['public', 'private'], exclude_bot_users: true },
        ...(client?.slackChannels?.length ? { initial_conversations: client.slackChannels } : {}),
      },
    },
  ];
  if (options.length) {
    blocks.push({
      type: 'input', block_id: 'buffer', optional: true, label: { type: 'plain_text', text: 'Their Buffer channels' },
      hint: { type: 'plain_text', text: 'Leave empty to count every channel (or use a tag below).' },
      element: { type: 'multi_static_select', action_id: 'v', options, ...(chosen.length ? { initial_options: chosen } : {}) },
    });
  }
  blocks.push(
    {
      type: 'input', block_id: 'tag', optional: true, label: { type: 'plain_text', text: 'Buffer tag (optional)' },
      hint: { type: 'plain_text', text: 'Counts posts with this tag, and tags new ideas with it.' },
      element: { type: 'plain_text_input', action_id: 'v', max_length: 60, ...(client?.bufferTag ? { initial_value: client.bufferTag } : {}) },
    },
    {
      type: 'input', block_id: 'ppm', optional: true, label: { type: 'plain_text', text: 'Posts promised per month' },
      element: { type: 'number_input', action_id: 'v', is_decimal_allowed: false, min_value: '1', max_value: '999', ...(client?.postsPerMonth ? { initial_value: String(client.postsPerMonth) } : {}) },
    },
  );
  return { ...base, submit: { type: 'plain_text', text: 'Save' }, blocks };
}

export function parseClientModal(view) {
  const v = view.state?.values || {};
  const meta = JSON.parse(view.private_metadata || '{}');
  const name = (v.name?.v?.value || '').trim();
  const bufferIds = (v.buffer?.v?.selected_options || []).map((o) => o.value);
  const tag = (v.tag?.v?.value || '').trim() || null;
  const ppm = v.ppm?.v?.value ? Number(v.ppm.v.value) : null;
  return {
    key: meta.key || null,
    client: {
      name,
      slackChannels: v.slack?.v?.selected_conversations || [],
      bufferChannelIds: bufferIds.length ? bufferIds : (tag ? [] : 'all'),
      bufferTag: tag,
      postsPerMonth: ppm,
    },
  };
}

// → { raw, key } or { errors }
export function applyClient(raw, { key, client }) {
  if (!client.name) return { errors: { name: 'Give the client a name.' } };
  const next = structuredClone(raw);
  let k = key;
  if (!k) {
    const base = slugify(client.name);
    k = RESERVED.has(base) ? `${base}-co` : base;
    let n = 2;
    while (next.clients[k]) k = `${base}-${n++}`;
  }
  const taken = Object.entries(next.clients).find(([other, c]) => other !== k && (c.slackChannels || []).some((ch) => client.slackChannels.includes(ch)));
  if (taken) return { errors: { slack: `One of those channels already belongs to ${taken[1].name}.` } };
  next.clients[k] = client;
  try {
    validateClients(structuredClone(next));
  } catch (e) {
    return { errors: { name: e.message.slice(0, 150) } };
  }
  return { raw: next, key: k };
}

export function removeClient(raw, key) {
  if (!raw.clients[key]) return { error: `There's no client \`${key}\`. Run \`/buffer clients\` to see the list.` };
  if (Object.keys(raw.clients).length === 1) return { error: "That's your only client, so I kept it. Edit it instead with `/buffer client edit " + key + '`.' };
  const next = structuredClone(raw);
  const { name } = next.clients[key];
  delete next.clients[key];
  if (next.defaultClient === key) next.defaultClient = Object.keys(next.clients)[0];
  return { raw: next, name };
}

export function createHostedExtensions({ tenant, installations, origin, env, log = console }) {
  const { teamId, slack } = tenant;

  async function saveClients(raw) {
    await installations.update(teamId, (cur) => ({ ...cur, clients: raw }));
  }

  async function openClientModal(triggerId, key) {
    const inst = await installations.get(teamId);
    const raw = rawClients(inst);
    if (key && !raw.clients[key]) return ephemeral(`There's no client \`${key}\`. Run \`/buffer clients\` to see the list.`);
    const opened = await slack.views.open({ trigger_id: triggerId, view: clientModal({ key, loading: true }) });
    return {
      ...ok(),
      background: async () => {
        let bufferChannels = [];
        try {
          bufferChannels = (await tenant.getBuffer().listChannels()).filter((c) => !c.isDisconnected);
        } catch (e) {
          log.error?.('client modal: channels', e.message);
        }
        try {
          await slack.views.update({ view_id: opened.view.id, hash: opened.view.hash, view: clientModal({ key, client: key ? raw.clients[key] : null, bufferChannels }) });
        } catch { /* closed already */ }
      },
    };
  }

  return {
    async bufferCommand({ text, params, quickCheck, config }) {
      const t = text.trim();
      const lower = t.toLowerCase();
      const userId = params.get('user_id');
      const allowed = async () => (await quickCheck(userId, config)).ok;

      if (lower === 'help' || lower === '?') return ephemeral(HOSTED_HELP);

      if (lower === 'connect' || lower === 'reconnect') {
        if (!(await allowed())) return ephemeral("You're not set up to use this bot here.");
        const url = connectLink({ origin, env, teamId, userId });
        const inst = await installations.get(teamId);
        return ephemeral('Connect Buffer', connectBlocks({ url, connected: tenant.bufferConnected, orgName: inst?.buffer?.organizationName }));
      }

      if (lower === 'disconnect') {
        if (!(await allowed())) return ephemeral("You're not set up to use this bot here.");
        await installations.update(teamId, (cur) => ({ ...cur, buffer: null }));
        return ephemeral(':wave: Buffer is disconnected from this workspace. Your clients are kept. Run `/buffer connect` any time.');
      }

      // Everything below needs Buffer connected (except the client list).
      if (/^org(\s+\d+)?$/.test(lower)) {
        const inst = await installations.get(teamId);
        const orgs = inst?.buffer?.organizations || [];
        if (!tenant.bufferConnected) return ephemeral('Connect Buffer first with `/buffer connect`.');
        const pick = Number(lower.split(/\s+/)[1]);
        if (!pick) {
          const list = orgs.map((o, i) => `${i + 1}. ${o.name}${o.id === inst.buffer.organizationId ? '  ← using this one' : ''}`).join('\n');
          return ephemeral(`*Buffer organizations*\n${list}\n\nSwitch with \`/buffer org 2\`.`);
        }
        const o = orgs[pick - 1];
        if (!o) return ephemeral(`Pick a number from 1 to ${orgs.length}.`);
        await installations.update(teamId, (cur) => ({ ...cur, buffer: { ...cur.buffer, organizationId: o.id, organizationName: o.name } }));
        return ephemeral(`:white_check_mark: Now using *${o.name}*.`);
      }

      if (lower === 'clients') {
        const inst = await installations.get(teamId);
        return ephemeral(clientsSummary(rawClients(inst)));
      }

      const clientCmd = lower.match(/^client\s+(add|new|edit|remove|delete)\b\s*(\S*)/);
      if (clientCmd || lower === 'client') {
        if (!(await allowed())) return ephemeral("You're not set up to use this bot here.");
        const [, action = 'add', keyArg = ''] = clientCmd || [];
        if (action === 'remove' || action === 'delete') {
          if (!keyArg) return ephemeral('Which one? `/buffer client remove KEY` (see `/buffer clients`).');
          const inst = await installations.get(teamId);
          const r = removeClient(rawClients(inst), keyArg);
          if (r.error) return ephemeral(r.error);
          await saveClients(r.raw);
          return ephemeral(`:wastebasket: Removed *${r.name}*. Posts in Buffer aren't touched.`);
        }
        if (action === 'edit' && !keyArg) return ephemeral('Which one? `/buffer client edit KEY` (see `/buffer clients`).');
        if (!tenant.bufferConnected) return ephemeral('Connect Buffer first with `/buffer connect`, so I can list your Buffer channels.');
        try {
          return await openClientModal(params.get('trigger_id'), action === 'edit' ? keyArg : null);
        } catch (e) {
          log.error?.(e);
          return ephemeral(`:x: Couldn't open the form. ${e.data?.error || e.message}`);
        }
      }

      if (lower === 'setup' || lower === 'settings' || lower.startsWith('comments')) {
        const inst = await installations.get(teamId);
        const lines = [
          tenant.bufferConnected
            ? `:large_green_circle: Buffer connected${inst?.buffer?.organizationName ? ` (*${inst.buffer.organizationName}*)` : ''}. \`/buffer connect\` to reconnect.`
            : ':red_circle: Buffer not connected yet. Run `/buffer connect`.',
          `:busts_in_silhouette: ${Object.keys(rawClients(inst).clients).length} client(s). \`/buffer clients\` to see or change them.`,
          ':speech_balloon: Comment alerts are coming soon. Buffer only lets personal API keys read comments for now, not shared apps like this one.',
        ];
        return ephemeral(lines.join('\n'));
      }

      // Saving anything needs Buffer.
      if (!tenant.bufferConnected) {
        const url = connectLink({ origin, env, teamId, userId });
        return ephemeral('Connect Buffer first', connectBlocks({ url, connected: false }));
      }
      return null; // the normal /buffer handling takes it from here
    },

    async interaction({ payload }) {
      if (payload.type === 'block_actions' && payload.actions?.[0]?.action_id === 'open_connect') return ok();
      if (payload.type !== 'view_submission' || payload.view?.callback_id !== CLIENT_MODAL_ID) return null;
      const parsed = parseClientModal(payload.view);
      const inst = await installations.get(teamId);
      const r = applyClient(rawClients(inst), parsed);
      if (r.errors) return json({ response_action: 'errors', errors: r.errors });
      await saveClients(r.raw);
      const userId = payload.user?.id;
      return {
        ...json({ response_action: 'clear' }),
        background: async () => {
          const c = r.raw.clients[r.key];
          const where = c.slackChannels.length ? ` Messages saved from ${c.slackChannels.map((id) => `<#${id}>`).join(' ')} will go to them.` : '';
          try {
            await slack.chat.postMessage({ channel: userId, text: `:white_check_mark: Saved *${c.name}* (\`${r.key}\`).${where} Try \`/retainer ${r.key}\`.` });
          } catch { /* fine */ }
        },
      };
    },
  };
}
