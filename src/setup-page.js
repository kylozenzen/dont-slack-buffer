// The home page of each person's deployed copy: a setup guide with their own links filled in.
import { buildManifest, createAppLink } from './manifest.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function setupPage({ origin, env, version = '' }) {
  const has = {
    buffer: Boolean(env.BUFFER_API_KEY),
    token: Boolean(env.SLACK_BOT_TOKEN),
    secret: Boolean(env.SLACK_SIGNING_SECRET),
    check: Boolean(env.CHECK_KEY),
  };
  const slackDone = has.token && has.secret;
  const allDone = has.buffer && slackDone;
  const pill = (okay, label) => `<span class="pill ${okay ? 'ok' : 'todo'}">${okay ? '✓' : '○'} ${esc(label)}</span>`;
  const manifest = JSON.stringify(buildManifest(origin), null, 2);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Set up your Slack → Buffer bot</title>
<style>
  :root { --ink:#231f20; --paper:#f6f1ea; --muted:#6b6460; --line:#e4ddd3; --accent:#e8543f; --ok:#2f7d4f; }
  * { box-sizing: border-box; }
  body { margin:0; font:16px/1.55 system-ui, -apple-system, Segoe UI, sans-serif; color:var(--ink); background:var(--paper); }
  main { max-width: 44rem; margin: 0 auto; padding: 3rem 1.25rem 5rem; }
  h1 { font-size: 2rem; line-height: 1.15; margin: 0 0 .5rem; }
  .lede { color: var(--muted); margin: 0 0 1.5rem; }
  .pills { display:flex; flex-wrap:wrap; gap:.5rem; margin-bottom: 2rem; }
  .pill { font-size:.85rem; padding:.25rem .65rem; border-radius:999px; border:1px solid var(--line); background:#fff; }
  .pill.ok { color: var(--ok); border-color: #bfdcc9; }
  .pill.todo { color: var(--muted); }
  ol.steps { list-style:none; padding:0; margin:0; counter-reset: s; display:grid; gap:1rem; }
  ol.steps > li { counter-increment: s; background:#fff; border:1px solid var(--line); border-radius:14px; padding:1.25rem 1.25rem 1.25rem 3.5rem; position:relative; }
  ol.steps > li::before { content: counter(s); position:absolute; left:1.1rem; top:1.15rem; width:1.6rem; height:1.6rem; border-radius:50%; background:var(--ink); color:#fff; font-weight:700; font-size:.85rem; display:grid; place-items:center; }
  ol.steps > li.done::before { content:'✓'; background: var(--ok); }
  h2 { font-size:1.1rem; margin:0 0 .4rem; }
  p { margin:.4rem 0; }
  code { background:#f3eee7; padding:.1em .35em; border-radius:5px; font-size:.92em; }
  .btn { display:inline-block; margin:.6rem 0 .2rem; padding:.65rem 1.1rem; border-radius:10px; background:var(--accent); color:#fff; font-weight:600; text-decoration:none; border:0; font-size:1rem; cursor:pointer; }
  .btn.secondary { background: var(--ink); }
  form.check { display:flex; gap:.5rem; flex-wrap:wrap; margin-top:.5rem; }
  form.check input { flex:1; min-width:12rem; padding:.6rem .75rem; border:1px solid var(--line); border-radius:10px; font-size:1rem; }
  ul { margin:.4rem 0; padding-left:1.2rem; }
  details { margin-top:2rem; background:#fff; border:1px solid var(--line); border-radius:14px; padding:1rem 1.25rem; }
  summary { cursor:pointer; font-weight:600; }
  textarea { width:100%; height:14rem; margin-top:.75rem; font:12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; border:1px solid var(--line); border-radius:10px; padding:.75rem; }
  .muted { color: var(--muted); font-size:.92rem; }
  .ready { background:#e9f4ed; border:1px solid #bfdcc9; color:#1f5a37; border-radius:14px; padding:1rem 1.25rem; margin-bottom:1.5rem; }
</style>
</head>
<body>
<main>
  <h1>Set up your Slack → Buffer bot</h1>
  <p class="muted" style="margin:0 0 .25rem">${version ? `v${esc(version)}` : ''}</p>
  <p class="lede">Your copy is deployed at <code>${esc(origin)}</code>. Four steps and you're done. This page updates as you go.</p>
  <div class="pills">
    ${pill(has.buffer, 'Buffer key')}
    ${pill(has.token, 'Slack bot token')}
    ${pill(has.secret, 'Slack signing secret')}
    ${pill(has.check, 'Check password (optional)')}
  </div>
  ${allDone ? '<div class="ready"><strong>All settings are in.</strong> Run the check in step 4, then try it in Slack.</div>' : ''}

  <ol class="steps">
    <li class="${has.buffer ? 'done' : ''}">
      <h2>Add your Buffer key</h2>
      <p>Create an API key at <a href="https://publish.buffer.com/settings/api" target="_blank" rel="noopener">publish.buffer.com/settings/api</a>.</p>
      <p>In Netlify, open this site → <strong>Site configuration → Environment variables</strong> and add <code>BUFFER_API_KEY</code>. Tick “Contains secret values”.</p>
      <p class="muted">If your Buffer login has more than one organization, also add <code>BUFFER_ORG_ID</code>. The check in step 4 lists your organizations and their IDs.</p>
    </li>

    <li class="${slackDone ? 'done' : ''}">
      <h2>Create your Slack app</h2>
      <p>This button opens Slack with everything filled in for this site.</p>
      <a class="btn" href="${esc(createAppLink(origin))}" target="_blank" rel="noopener">Create the Slack app</a>
      <ul>
        <li>Pick your workspace → <strong>Next</strong> → <strong>Create</strong>.</li>
        <li>Then <strong>Install to Workspace</strong> → <strong>Allow</strong>.</li>
      </ul>
    </li>

    <li class="${slackDone ? 'done' : ''}">
      <h2>Copy two Slack values into Netlify</h2>
      <ul>
        <li><strong>OAuth &amp; Permissions</strong> → <em>Bot User OAuth Token</em> (starts with <code>xoxb-</code>) → add as <code>SLACK_BOT_TOKEN</code></li>
        <li><strong>Basic Information</strong> → <em>Signing Secret</em> (click Show) → add as <code>SLACK_SIGNING_SECRET</code></li>
        <li>Optional: add <code>CHECK_KEY</code>, any password you make up, to unlock the check in step 4.</li>
      </ul>
      <p>Then in Netlify: <strong>Deploys → Trigger deploy → Deploy site</strong>. Settings only apply after a deploy. Refresh this page once it says Published.</p>
    </li>

    <li>
      <h2>Check everything works</h2>
      ${has.check ? `
      <form class="check" action="/check" method="get" target="_blank">
        <input name="key" type="password" placeholder="Your CHECK_KEY" autocomplete="off" required>
        <button class="btn secondary" type="submit">Run check</button>
      </form>
      <p class="muted">It reads your Buffer data and changes nothing.</p>` : '<p class="muted">Add a <code>CHECK_KEY</code> in Netlify (step 3) to turn this on.</p>'}
    </li>
  </ol>

  <details open>
    <summary>Using it in Slack</summary>
    <ul>
      <li>First, in each channel you'll use: <code>/invite @Solo Kit</code></li>
      <li><strong>React 📌</strong> to any message → it's saved to Buffer Ideas with its photos. ✅ means saved.</li>
      <li><code>/buffer</code> → a form where you upload files straight to Buffer (nothing gets posted in the channel).</li>
      <li><code>/buffer your idea here</code> → saves a text idea right away.</li>
      <li><code>/buffer last</code> → saves the newest file you posted in that channel.</li>
      <li><strong>⋯ → Send to Buffer</strong> on a message → edit the title, date and platforms first.</li>
      <li><code>/buffer setup</code> → choose which channel gets <strong>new comments</strong> on your social posts (or run <code>/buffer comments here</code> in a channel).</li>
      <li><code>/retainer</code> → posts delivered vs. promised this month per client. <code>/retainer acme recap</code> gives an invoice-ready list.</li>
    </ul>
    <p class="muted">Clients live in <code>clients.json</code> in your GitHub copy. Edit it on GitHub and Netlify redeploys on its own. Out of the box there's one client, “My own brand”, covering every channel in your Buffer.</p>
  </details>

  <details>
    <summary>Already made the Slack app? Update it with this manifest</summary>
    <p class="muted">Slack app → <strong>App Manifest</strong> → replace everything with this → Save. If Slack asks, reinstall the app.</p>
    <textarea id="m" readonly>${esc(manifest)}</textarea>
    <button class="btn secondary" type="button" onclick="navigator.clipboard.writeText(document.getElementById('m').value).then(()=>this.textContent='Copied')">Copy manifest</button>
  </details>
</main>
</body>
</html>`;
}
