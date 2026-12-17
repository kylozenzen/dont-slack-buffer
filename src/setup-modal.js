// /buffer setup — pick which Slack channel gets new comments, per Buffer account, inside Slack.
import { slackChannelsInUse } from './settings.js';

export const SETUP_ID = 'buffer_setup';

const SERVICE_LABEL = {
  instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', threads: 'Threads', bluesky: 'Bluesky',
  twitter: 'X', tiktok: 'TikTok', youtube: 'YouTube', pinterest: 'Pinterest', googlebusiness: 'Google Business',
  mastodon: 'Mastodon', startPage: 'Start Page', substack: 'Substack',
};
export const serviceName = (s) => SERVICE_LABEL[s] || s || 'Social';
export const channelLabel = (ch) => `${serviceName(ch.service)} · ${ch.displayName || ch.name}`.slice(0, 2000);

// Shown instantly (Slack only gives 3 seconds to open a form), then swapped for the real one.
export function loadingView() {
  return {
    type: 'modal',
    callback_id: SETUP_ID,
    title: { type: 'plain_text', text: 'Bot setup' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: ':hourglass_flowing_sand: Loading your Buffer channels…' } }],
  };
}

export function errorView(message) {
  return {
    type: 'modal',
    callback_id: SETUP_ID,
    title: { type: 'plain_text', text: 'Bot setup' },
    close: { type: 'plain_text', text: 'Close' },
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `:x: ${message}` } }],
  };
}

function picker(actionId, initial, placeholder) {
  const el = {
    type: 'conversations_select',
    action_id: actionId,
    placeholder: { type: 'plain_text', text: placeholder },
    filter: { include: ['public', 'private'], exclude_bot_users: true, exclude_external_shared_channels: false },
  };
  if (initial) el.initial_conversation = initial;
  return el;
}

export function setupView({ settings, bufferChannels }) {
  const c = settings.comments;
  const onOption = { text: { type: 'plain_text', text: 'Post new comments in Slack' }, value: 'on' };
  const toggle = { type: 'checkboxes', action_id: 'enabled', options: [onOption] };
  if (c.enabled) toggle.initial_options = [onOption];

  const usable = bufferChannels.filter((ch) => !ch.isDisconnected).slice(0, 40);
  const blocks = [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: '*Comments from your social posts*\nNew comments show up as a card in the Slack channel you pick. The bot checks Buffer every few minutes.' },
    },
    { type: 'input', block_id: 'enabled', optional: true, label: { type: 'plain_text', text: 'Comment alerts' }, element: toggle },
    {
      type: 'input',
      block_id: 'default',
      optional: true,
      label: { type: 'plain_text', text: 'Default channel' },
      hint: { type: 'plain_text', text: 'Comments from any account go here unless you pick a channel for it below.' },
      element: picker('default', c.defaultChannel, 'Pick a channel'),
    },
  ];
  if (usable.length) {
    blocks.push({ type: 'divider' });
    blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: '*Per account (optional).* Send a client\'s comments to their own channel.' }] });
    for (const ch of usable) {
      blocks.push({
        type: 'input',
        block_id: `ch_${ch.id}`,
        optional: true,
        label: { type: 'plain_text', text: channelLabel(ch).slice(0, 150) },
        element: picker('channel', c.byBufferChannel[ch.id], 'Use the default'),
      });
    }
  }
  blocks.push({
    type: 'context',
    elements: [{ type: 'mrkdwn', text: 'Private channel? Invite the bot there first with `/invite @Solo Kit`.' }],
  });

  return {
    type: 'modal',
    callback_id: SETUP_ID,
    title: { type: 'plain_text', text: 'Bot setup' },
    submit: { type: 'plain_text', text: 'Save' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks,
  };
}

// Modal state → settings. Only touches the comments section.
export function parseSetup(view, previous) {
  const v = view.state.values;
  const byBufferChannel = {};
  for (const [blockId, actions] of Object.entries(v)) {
    if (!blockId.startsWith('ch_')) continue;
    const picked = actions.channel?.selected_conversation;
    if (picked) byBufferChannel[blockId.slice(3)] = picked;
  }
  return {
    ...previous,
    comments: {
      enabled: (v.enabled?.enabled?.selected_options || []).some((o) => o.value === 'on'),
      defaultChannel: v.default?.default?.selected_conversation || null,
      byBufferChannel,
    },
  };
}

export function validateSetup(settings) {
  const c = settings.comments;
  if (c.enabled && slackChannelsInUse(settings).length === 0) {
    return { response_action: 'errors', errors: { default: 'Pick at least one channel for comments to go to.' } };
  }
  return null;
}

// Plain-text summary of where comments go.
export function describeRouting(settings, bufferChannels = []) {
  const c = settings.comments;
  if (!c.enabled) return 'Comment alerts are *off*. Run `/buffer setup` or `/buffer comments here` to turn them on.';
  const name = (id) => {
    const ch = bufferChannels.find((b) => b.id === id);
    return ch ? channelLabel(ch) : id;
  };
  const lines = [':speech_balloon: Comment alerts are *on*.'];
  if (c.defaultChannel) lines.push(`• Default: <#${c.defaultChannel}>`);
  for (const [bufId, slackId] of Object.entries(c.byBufferChannel)) lines.push(`• ${name(bufId)} → <#${slackId}>`);
  return lines.join('\n');
}
