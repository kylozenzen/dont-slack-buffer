// /buffer — three ways in:
//   /buffer              opens a form with an upload box (nothing gets posted in the channel)
//   /buffer some text    saves a text idea right away
//   /buffer last         saves the newest file you posted in this channel
import { clientForSlackChannel } from './config.js';
import { MODAL_ID, SERVICES, suggestTitle } from './catcher.js';

export const BUFFER_HELP = [
  '*/buffer* — open a form and upload photos, a video or a PDF straight to Buffer Ideas',
  '*/buffer your idea here* — save a text idea right away',
  '*/buffer acme your idea here* — same, for a specific client',
  '*/buffer last* — save the newest file you posted in this channel',
  '*/buffer setup* — choose where comments from your social posts show up',
  '*/buffer comments here* · */buffer comments off* · */buffer comments* — quick comment-alert controls',
  'Or react :pushpin: to any message.',
].join('\n');

export function parseBufferCommand(text, config) {
  const t = (text || '').trim();
  if (!t) return { mode: 'form' };
  const lower = t.toLowerCase();
  if (lower === 'help' || lower === '?') return { mode: 'help' };
  if (lower === 'last') return { mode: 'last' };
  if (lower === 'setup' || lower === 'settings') return { mode: 'setup' };
  if (lower === 'comments' || lower === 'comments status') return { mode: 'comments', action: 'status' };
  if (lower === 'comments here' || lower === 'comments on') return { mode: 'comments', action: 'here' };
  if (lower === 'comments off') return { mode: 'comments', action: 'off' };
  const [first, ...rest] = t.split(/\s+/);
  const key = first.toLowerCase();
  if (config.clients[key] && rest.length) return { mode: 'text', clientKey: key, text: t.slice(first.length).trim() };
  return { mode: 'text', clientKey: null, text: t };
}

export function clientFor(config, channelId, explicit) {
  return explicit || clientForSlackChannel(config, channelId) || config.defaultClient || null;
}

// Form with an upload box. Shares its submit handler with "Send to Buffer".
export function buildUploadModal({ config, channelId, metadata }) {
  const defaultClient = clientFor(config, channelId);
  const clientOptions = Object.entries(config.clients).map(([key, c]) => ({
    text: { type: 'plain_text', text: c.name.slice(0, 75) },
    value: key,
  }));
  const clientSelect = {
    type: 'static_select',
    action_id: 'client',
    placeholder: { type: 'plain_text', text: 'Pick a client' },
    options: clientOptions,
  };
  if (defaultClient) clientSelect.initial_option = clientOptions.find((o) => o.value === defaultClient);

  return {
    type: 'modal',
    callback_id: MODAL_ID,
    title: { type: 'plain_text', text: 'New Buffer idea' },
    submit: { type: 'plain_text', text: 'Save idea' },
    close: { type: 'plain_text', text: 'Cancel' },
    private_metadata: JSON.stringify(metadata),
    blocks: [
      { type: 'input', block_id: 'client', label: { type: 'plain_text', text: 'Client' }, element: clientSelect },
      {
        type: 'input',
        block_id: 'upload',
        optional: true,
        label: { type: 'plain_text', text: 'Photos, video or PDF' },
        hint: { type: 'plain_text', text: 'Up to 10 files, 10 MB each. Bigger video? Post it in a channel and react 📌.' },
        element: { type: 'file_input', action_id: 'upload', max_files: 10 },
      },
      {
        type: 'input',
        block_id: 'title',
        optional: true,
        label: { type: 'plain_text', text: 'Idea title' },
        element: { type: 'plain_text_input', action_id: 'title', max_length: 150 },
      },
      {
        type: 'input',
        block_id: 'text',
        optional: true,
        label: { type: 'plain_text', text: 'Notes' },
        element: { type: 'plain_text_input', action_id: 'text', multiline: true, max_length: 3000 },
      },
      {
        type: 'input',
        block_id: 'date',
        optional: true,
        label: { type: 'plain_text', text: 'Planned date' },
        element: { type: 'datepicker', action_id: 'date' },
      },
      {
        type: 'input',
        block_id: 'services',
        optional: true,
        label: { type: 'plain_text', text: 'Planned platforms' },
        element: {
          type: 'multi_static_select',
          action_id: 'services',
          placeholder: { type: 'plain_text', text: 'Optional' },
          options: SERVICES.map(([value, label]) => ({ text: { type: 'plain_text', text: label }, value })),
        },
      },
    ],
  };
}

// /buffer some text → idea with that text, no files.
export async function saveTextIdea({ config, buffer, clientKey, text }) {
  const client = config.clients[clientKey];
  const content = { title: suggestTitle(text), text };
  let tagNote = null;
  if (client.bufferTag) {
    const tag = await buffer.findTag(client.bufferTag);
    if (tag) content.tags = [{ id: tag.id, name: tag.name, color: tag.color }];
    else tagNote = `No Buffer tag named "${client.bufferTag}" yet, so the idea isn't tagged.`;
  }
  await buffer.createIdea(content);
  return [`:white_check_mark: Saved a text idea for *${client.name}*.`, tagNote && `:label: ${tagNote}`]
    .filter(Boolean).join('\n');
}

// /buffer last → newest message from this person in this channel that has files.
export async function findLastUpload(slack, channel, userId) {
  const res = await slack.conversations.history({ channel, limit: 50 });
  return (res.messages || []).find((m) => m.user === userId && (m.files || []).length) || null;
}
