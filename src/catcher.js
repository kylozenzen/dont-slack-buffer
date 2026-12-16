// Asset Catcher: "Send to Buffer" message shortcut -> Buffer idea with media, tagged by client.
import { clientForSlackChannel } from './config.js';
import { dateStringToNoonIso } from './dates.js';

export const SHORTCUT_ID = 'send_to_buffer';
export const MODAL_ID = 'send_to_buffer_modal';

const MB = 1024 * 1024;
// Buffer's limits for uploaded files (single-request upload tops out at 100 MB).
const LIMITS = { image: 10 * MB, gif: 15 * MB, video: 100 * MB, document: 100 * MB };
// Netlify gives the bot ~30 seconds per request. Moving a file bigger than this from Slack to
// Buffer (download + upload + Buffer processing) can't reliably finish in that time.
export const MOVE_LIMIT = 50 * MB;
// Work budget after Slack has had its reply (leaves a margin under Netlify's 30s).
export const WORK_BUDGET_MS = 22_000;

export const SERVICES = [
  ['instagram', 'Instagram'], ['facebook', 'Facebook'], ['linkedin', 'LinkedIn'],
  ['threads', 'Threads'], ['bluesky', 'Bluesky'], ['twitter', 'X'], ['tiktok', 'TikTok'],
  ['youtube', 'YouTube'], ['pinterest', 'Pinterest'], ['googlebusiness', 'Google Business'],
  ['mastodon', 'Mastodon'], ['substack', 'Substack'],
];

// Which Buffer media type a Slack file becomes, or null if Buffer can't take it.
export function mediaTypeFor(file) {
  const mime = (file.mimetype || '').toLowerCase();
  if (mime === 'image/gif') return 'gif';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime === 'application/pdf') return 'document';
  return null;
}

// Why a file can't go to Buffer, or null if it can.
export function fileProblem(file) {
  const type = mediaTypeFor(file);
  if (!type) return 'not an image, video, GIF or PDF';
  if (file.mode === 'external' || file.is_external) return 'linked from another service, not uploaded to Slack';
  if (file.size && file.size > LIMITS[type]) {
    return `too big for Buffer (${Math.round(file.size / MB)} MB, limit ${LIMITS[type] / MB} MB)`;
  }
  if (file.size && file.size > MOVE_LIMIT) {
    return `too big for the bot to move in time (${Math.round(file.size / MB)} MB). Upload it to the idea in Buffer directly`;
  }
  return null;
}

// Slack mrkdwn -> plain text for Buffer.
export function slackToPlain(text, userNames = {}) {
  if (!text) return '';
  return text
    .replace(/<@([A-Z0-9]+)(?:\|([^>]+))?>/g, (_, id, label) => `@${label || userNames[id] || 'someone'}`)
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/<!(here|channel|everyone)>/g, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]+))?>/g, (_, label) => label || '@group')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, (_, url, label) => (label === url ? url : `${label} (${url})`))
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/<mailto:[^|>]+\|([^>]+)>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function suggestTitle(plain) {
  const firstLine = (plain || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  if (firstLine.length <= 80) return firstLine;
  return `${firstLine.slice(0, 77).trimEnd()}…`;
}

const truncate = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// The modal shown when someone picks "Send to Buffer" on a message.
export function buildModal({ config, slackChannelId, message, metadata, userNames = {} }) {
  const plain = slackToPlain(message.text || '', userNames);
  const defaultClient = clientForSlackChannel(config, slackChannelId);
  const clientOptions = Object.entries(config.clients).map(([key, c]) => ({
    text: { type: 'plain_text', text: truncate(c.name, 75) },
    value: key,
  }));
  const files = (message.files || []).slice(0, 10);
  const usable = files.filter((f) => !fileProblem(f));
  const skipped = files.filter((f) => fileProblem(f));

  const blocks = [];

  const clientSelect = {
    type: 'static_select',
    action_id: 'client',
    placeholder: { type: 'plain_text', text: 'Pick a client' },
    options: clientOptions,
  };
  if (defaultClient) {
    clientSelect.initial_option = clientOptions.find((o) => o.value === defaultClient);
  }
  blocks.push({
    type: 'input',
    block_id: 'client',
    label: { type: 'plain_text', text: 'Client' },
    element: clientSelect,
  });

  const titleInput = { type: 'plain_text_input', action_id: 'title', max_length: 150 };
  const title = suggestTitle(plain);
  if (title) titleInput.initial_value = title;
  blocks.push({
    type: 'input',
    block_id: 'title',
    optional: true,
    label: { type: 'plain_text', text: 'Idea title' },
    element: titleInput,
  });

  const textInput = { type: 'plain_text_input', action_id: 'text', multiline: true, max_length: 3000 };
  if (plain) textInput.initial_value = truncate(plain, 3000);
  blocks.push({
    type: 'input',
    block_id: 'text',
    optional: true,
    label: { type: 'plain_text', text: 'Notes' },
    hint: { type: 'plain_text', text: 'A link back to the Slack message is added for you.' },
    element: textInput,
  });

  if (usable.length) {
    const options = usable.map((f) => ({
      text: { type: 'plain_text', text: truncate(f.name || f.title || 'file', 75) },
      description: { type: 'plain_text', text: mediaTypeFor(f) },
      value: f.id,
    }));
    blocks.push({
      type: 'input',
      block_id: 'files',
      optional: true,
      label: { type: 'plain_text', text: 'Attach to the idea' },
      element: {
        type: 'checkboxes',
        action_id: 'files',
        options,
        initial_options: options,
      },
    });
  }
  if (skipped.length) {
    blocks.push({
      type: 'context',
      elements: [{
        type: 'mrkdwn',
        text: skipped.map((f) => `Skipping *${f.name || 'a file'}*: ${fileProblem(f)}.`).join('\n'),
      }],
    });
  }

  blocks.push({
    type: 'input',
    block_id: 'date',
    optional: true,
    label: { type: 'plain_text', text: 'Planned date' },
    element: { type: 'datepicker', action_id: 'date' },
  });
  blocks.push({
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
  });

  return {
    type: 'modal',
    callback_id: MODAL_ID,
    title: { type: 'plain_text', text: 'Send to Buffer' },
    submit: { type: 'plain_text', text: 'Save idea' },
    close: { type: 'plain_text', text: 'Cancel' },
    private_metadata: JSON.stringify(metadata),
    blocks,
  };
}

export function parseSubmission(view) {
  const v = view.state.values;
  return {
    clientKey: v.client?.client?.selected_option?.value || null,
    title: (v.title?.title?.value || '').trim(),
    text: (v.text?.text?.value || '').trim(),
    fileIds: [
      ...(v.files?.files?.selected_options || []).map((o) => o.value), // picked from a message
      ...(v.upload?.upload?.files || []).map((f) => f.id), // uploaded in the /buffer form
    ],
    date: v.date?.date?.selected_date || null,
    services: (v.services?.services?.selected_options || []).map((o) => o.value),
    metadata: JSON.parse(view.private_metadata || '{}'),
  };
}

// Returns Slack's {response_action: 'errors'} payload, or null if the form is fine.
export function validateSubmission(sub) {
  const errors = {};
  if (!sub.clientKey) errors.client = 'Pick a client.';
  if (!sub.title && !sub.text && sub.fileIds.length === 0) {
    errors.text = 'Add a title, some notes, or at least one file.';
  }
  return Object.keys(errors).length ? { response_action: 'errors', errors } : null;
}

// Downloads a Slack file with the bot token. Throws if Slack sends a login page instead.
export async function downloadSlackFile(file, botToken, fetchImpl = globalThis.fetch) {
  const url = file.url_private_download || file.url_private;
  if (!url) throw new Error(`${file.name}: Slack didn't give a download link.`);
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${botToken}` } });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || type.startsWith('text/html')) {
    throw new Error(`${file.name}: the bot can't open it. Invite the bot to that channel and try again.`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// Does the work after the modal is submitted. `slack` is a Bolt WebClient.
export async function runCatch({
  sub, config, buffer, slack, botToken, fetchImpl = globalThis.fetch, deadline = Date.now() + WORK_BUDGET_MS,
}) {
  const client = config.clients[sub.clientKey];
  const { channelId, messageTs } = sub.metadata;

  // 1. Files -> Buffer assets (stop early so the idea itself still gets saved in time)
  const media = [];
  const failures = [];
  for (const [i, fileId] of sub.fileIds.entries()) {
    if (deadline - Date.now() < 6000) {
      const left = sub.fileIds.length - i;
      failures.push(`${left} more file${left === 1 ? '' : 's'}: ran out of time. Add ${left === 1 ? 'it' : 'them'} to the idea in Buffer`);
      break;
    }
    let file;
    try {
      file = (await slack.files.info({ file: fileId })).file;
      const problem = fileProblem(file);
      if (problem) throw new Error(`${file.name}: ${problem}`);
      const bytes = await downloadSlackFile(file, botToken, fetchImpl);
      const asset = await buffer.uploadFile({ bytes, filename: file.name || `${fileId}.bin`, deadline });
      media.push({ id: asset.id, type: mediaTypeFor(file), alt: file.alt_txt || undefined });
    } catch (e) {
      failures.push(e.message || String(e));
    }
  }

  // 2. Link back to the Slack message
  let permalink = null;
  if (channelId && messageTs) {
    try {
      permalink = (await slack.chat.getPermalink({ channel: channelId, message_ts: messageTs })).permalink;
    } catch { /* bot not in channel; skip the link */ }
  }

  // 3. Client tag
  let tag = null;
  let tagNote = null;
  if (client.bufferTag) {
    tag = await buffer.findTag(client.bufferTag);
    if (!tag) tagNote = `No Buffer tag named "${client.bufferTag}" yet, so the idea isn't tagged.`;
  }

  // 4. The idea
  const parts = [sub.text];
  if (permalink) parts.push(`From Slack: ${permalink}`);
  const content = { text: parts.filter(Boolean).join('\n\n') };
  if (sub.title) content.title = sub.title;
  if (media.length) content.media = media;
  if (tag) content.tags = [{ id: tag.id, name: tag.name, color: tag.color }];
  if (sub.services.length) content.services = sub.services;
  const dateIso = dateStringToNoonIso(sub.date, config.timezone);
  if (dateIso) content.date = dateIso;

  if (!content.title && !content.text && !content.media) {
    throw new Error(`None of the files could be attached, so there was nothing to save. ${failures.join(' ')}`);
  }

  const idea = await buffer.createIdea(content);
  return { ideaId: idea.id, clientName: client.name, attached: media.length, failures, tagNote };
}

export function receiptText(result) {
  const lines = [];
  const what = result.attached
    ? `with ${result.attached} file${result.attached === 1 ? '' : 's'}`
    : 'as a text idea';
  lines.push(`:white_check_mark: Saved to Buffer Ideas for *${result.clientName}* ${what}.`);
  for (const f of result.failures) lines.push(`:warning: Left out ${f}`);
  if (result.tagNote) lines.push(`:label: ${result.tagNote}`);
  return lines.join('\n');
}
